/*
 * RealismIdleAnim.ts  [L]
 * ----------------------
 * Procedural idle animation for the player (and pedestrians near the player): a base idle layer whenever the
 * character stands still on the ground, and now and then a random "fidget".
 *
 * Root cause of the A-pose: the player models (build/assets/characters/male.glb / female.glb) only have the
 * clips 'run' and 'walk'. Character.setAnimations() then builds a synthetic 'idle' clip that holds EVERY bone
 * at its bind pose (only Spine / Head sway), and the Mixamo bind pose is an A-pose (hands ~0.26 m out from the
 * thighs, upper arm ~25-30 degrees and forearm ~40-45 degrees off vertical). The pedestrians' idle clip
 * (RealismNPCs.createPoseClip) keys only Spine / Head, so the mixer blends their arms back to the same bind
 * pose. Fixes:
 *   1. relaxIdleClip(): the synthetic idle clips (player + pedestrians) key the arms hanging down (computed
 *      from the bone directions, rig independent), so even with this system off nobody stands in an A-pose.
 *   2. IdleAnimSystem (updateOrder 8.65): the live idle layer below.
 *
 * Base layer (always on while standing idle): breathing (chest), slow sway, weight shift from leg to leg
 * (pelvis shift + roll, the unloaded knee bends, feet stay planted by two bone leg IK), head looking around a
 * little, arms relaxed at the sides (two bone arm IK: hands hang beside the thighs, elbows soft and back).
 * Fidgets (after minDelay..maxDelay s of idling, one at random from `list`, blended in / out over 0.4 s):
 *   kick     look down, wind up and kick a small rock (one shared mesh) that rolls away and fades out
 *   smoke    cigarette in the right hand (glowing tip), 3 puffs to the mouth, smoke from the mouth / tip
 *            (one THREE.Points, 24 points), cigarette hidden afterwards (~11 s)
 *   itch     bend, scratch the outside of the right thigh
 *   fingers  hands together in front of the belly, picking at the fingers, head down
 *   stretch  quad stretch: right foot up behind, held by the right hand, then the left (other arm out)
 *   bounce   rhythmic bouncing on the toes (heels up, pelvis up), arms loose
 * The layer is non-accumulating: every bone goes through F's pose guard (RealismBoneIK guardBegin / guardEnd)
 * and the pelvis position through the same kind of guard here; the result is slerped from the animation pose
 * by the layer weight. Runs after the mixers (characters 1, pedestrians 8) and the ragdoll (8.6), before F's
 * door / vehicle poses (8.7) and J's jiggle (8.95).
 *
 * Interrupts: a fidget and the layer stop in the same frame on any movement / jump / sprint / fire / aim / E / F / G
 * input; the layer fades out in `moveOut` s (0.1) when the character starts moving or leaves the Idle state. It drops to
 * zero in the same frame (no pose written) when the character is in or entering a vehicle, holds a weapon
 * model or aims, is in a door sequence (realismCharAnim), uses an interaction (sit / sleep / laptop),
 * is ragdolled / down / tased / cuffed / hands up, dead or in the air. realismPaused: time stops, the pose is
 * held (no A-pose under the pause menu). realismUIBlocking: no new fidget starts.
 * First person: body motion (pelvis height, bends, head) is damped by `fpDamp` so the eye stays steady.
 * Pedestrians (npc: true): RealismNPCs bodies standing within npcDistance m (15), at most npcMax (4), on screen;
 * base layer + itch / fingers / stretch / bounce (no props).
 *
 * Config (realism-config.js, optional): idle: { enabled: true, fidgets: true, minDelay: 6, maxDelay: 12,
 *   list: ['kick', 'smoke', 'itch', 'fingers', 'stretch', 'bounce'], npc: true, npcDistance: 15, npcMax: 4,
 *   blendIn: 0.35, fidgetBlend: 0.4, moveOut: 0.1, fpDamp: 0.35 }
 * localStorage 'realism.idle.v1' = { enabled, fidgets } (written by setEnabled / setFidgets).
 * API (world as any).realismIdle = { play(name) -> boolean, stop(), setEnabled(on), setFidgets(on), current,
 *   list, settings, stats, weight }
 */

import * as THREE from 'three';
import { findRig, Rig, freshWorld, worldPos, worldQuat, setWorldQuat, rotateWorld, solveTwoBone, reachPalm,
	guardBegin, guardEnd, guardRelease, normBoneName } from './RealismBoneIK';
import { Idle } from '../characters/character_states/Idle';

export const IDLE_KEY = 'realism.idle.v1';
export const FIDGETS = ['kick', 'smoke', 'itch', 'fingers', 'stretch', 'bounce'];
const NPC_FIDGETS = ['itch', 'fingers', 'stretch', 'bounce'];

export const IDLE_DEFAULTS = {
	enabled: true, fidgets: true, minDelay: 6, maxDelay: 12, list: FIDGETS.slice(), npc: true, npcDistance: 15, npcMax: 4,
	blendIn: 0.35, fidgetBlend: 0.4, moveOut: 0.1, fpDamp: 0.35,
};

const FID_DUR: { [k: string]: number } = { kick: 3.4, smoke: 11, itch: 4.2, fingers: 5.5, stretch: 7.4, bounce: 4.6 };

// ---------------------------------------------------------------------------
// 1. synthetic idle clip: arms down (Character.setAnimations, RealismNPCs.createPoseClip)
// ---------------------------------------------------------------------------

/**
 * Makes the idle clip key the arms relaxed at the sides instead of the bind (A) pose. `root` is the model scene
 * with fresh world matrices in the bind pose (+Y up, +Z forward, +X = the model's left). The arm tracks of `clip`
 * are replaced (or added when the clip has none). Returns the clip.
 */
export function relaxIdleClip(clip: THREE.AnimationClip, root: THREE.Object3D): THREE.AnimationClip
{
	if (!clip || !root) return clip;
	try
	{
		root.updateMatrixWorld(true);
		const rig = findRig(root);
		if (!rig || !rig.upperArmL || !rig.upperArmR || !rig.lowerArmL || !rig.lowerArmR) return clip;
		const rq = new THREE.Quaternion();
		root.matrixWorld.decompose(new THREE.Vector3(), rq, new THREE.Vector3());
		const inv = rq.clone().inverse();
		const out: { bone: THREE.Object3D; q: THREE.Quaternion }[] = [];
		for (const left of [true, false])
		{
			const up = left ? rig.upperArmL : rig.upperArmR, lo = left ? rig.lowerArmL : rig.lowerArmR, hand = left ? rig.handL : rig.handR;
			const sx = left ? 1 : -1;
			// directions in the model frame
			const wantUpper = new THREE.Vector3(0.11 * sx, -1, 0.0).normalize();
			const wantLower = new THREE.Vector3(0.05 * sx, -1, 0.16).normalize();
			const S = worldPos(up, new THREE.Vector3()), E = worldPos(lo, new THREE.Vector3());
			const Hn = hand ? worldPos(hand, new THREE.Vector3()) : new THREE.Vector3(0, lo.position.length(), 0).applyMatrix4(lo.matrixWorld);
			const d1 = E.clone().sub(S).applyQuaternion(inv).normalize();
			const d2 = Hn.clone().sub(E).applyQuaternion(inv).normalize();
			// upper: model-frame rotation d1 -> wantUpper, expressed in world, applied to the bone's world rotation
			const qm = new THREE.Quaternion().setFromUnitVectors(d1, wantUpper);
			const qw = rq.clone().multiply(qm).multiply(inv);
			const upW = worldQuat(up, new THREE.Quaternion()).premultiply(qw);
			const pW = worldQuat(up.parent, new THREE.Quaternion());
			const upL = pW.clone().inverse().multiply(upW);
			// lower: its world rotation after the upper turned, then d2 (turned with it) -> wantLower
			const loW0 = worldQuat(lo, new THREE.Quaternion()).premultiply(qw);
			const d2r = d2.clone().applyQuaternion(qm);
			const qm2 = new THREE.Quaternion().setFromUnitVectors(d2r, wantLower);
			const loW = loW0.clone().premultiply(rq.clone().multiply(qm2).multiply(inv));
			const loL = upW.clone().inverse().multiply(loW);
			out.push({ bone: up, q: upL }, { bone: lo, q: loL });
		}
		const tracks = clip.tracks;
		for (const o of out)
		{
			const name = o.bone.name + '.quaternion';
			const v = [o.q.x, o.q.y, o.q.z, o.q.w];
			let found = false;
			for (let i = 0; i < tracks.length; i++)
			{
				if (tracks[i].name !== name) continue;
				const vals = tracks[i].values;
				for (let k = 0; k + 3 < vals.length; k += 4) { vals[k] = v[0]; vals[k + 1] = v[1]; vals[k + 2] = v[2]; vals[k + 3] = v[3]; }
				found = true;
			}
			if (!found) tracks.push(new THREE.QuaternionKeyframeTrack(name, [0, Math.max(0.001, clip.duration || 1)], v.concat(v)));
		}
		(clip as any).__realismRelaxed = true;
	}
	catch (e) { /* keep the clip as it was */ }
	return clip;
}

// ---------------------------------------------------------------------------
// 2. live idle layer
// ---------------------------------------------------------------------------

/** Rig extras for the idle layer (cached on the rig). Lengths in the frame's local units. */
interface IdleRig
{
	rig: Rig;
	pelvis: THREE.Object3D;          // common parent of the legs and the torso (Hips / body_IK)
	torso: THREE.Object3D[];         // pelvis -> head chain without neck / head, parent first
	bones: THREE.Object3D[];         // every bone posed here (guard list), parents first
	boxman: boolean;
	H: number;                       // height (feet -> head top) in frame units
	upperLen: number; foreLen: number;
	hipW: number;                    // lateral distance hip joint -> body centre, frame units
	headTop: number;                 // head top above the head bone, frame units
}

interface Actor
{
	key: any;
	npc: boolean;
	ent: any;                        // Character or NPC body
	model: THREE.Object3D;           // the object findRig reads
	frame: THREE.Object3D;           // model frame: +Z forward, +Y up, +X left
	ir: IdleRig;
	w: number;                       // layer weight
	fid: string;                     // current fidget ('' = none)
	fidT: number; fidDur: number; fidW: number; fidStop: boolean;
	timer: number;                   // s until the next fidget
	t: number;                       // base clock
	ws: number; wsTarget: number; wsTimer: number;   // weight shift
	look: number; lookTarget: number; lookTimer: number;
	animQ: THREE.Quaternion[]; procQ: THREE.Quaternion[];
	posBase: THREE.Vector3; posWrote: THREE.Vector3; posHas: boolean;
	seen: number;
	stretchSide: number;
	posing: boolean;
	kicked: boolean;
}

/** Pose parameters (character frame; distances in units of the height H). */
interface Params
{
	hx: number; hy: number; hz: number; hroll: number; hyaw: number;
	tp: number; tr: number; ty: number;
	np: number; ny: number; nr: number;
}

const V = () => new THREE.Vector3();
const vF = V(), vU = V(), vL = V();
const fq = new THREE.Quaternion(), fs = V(), fp = V();
const t1 = V(), t2 = V(), t3 = V(), t4 = V(), t5 = V(), t6 = V();
const S = V(), E = V(), Hh = V(), mouth = V(), pel = V(), thighP = V(), kneeP = V();
const footA = [V(), V()], footQ = [new THREE.Quaternion(), new THREE.Quaternion()];
const tgt = [V(), V()], pole = [V(), V()];
const relT = V(), relP = V();
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), t1q = new THREE.Quaternion();
const P: Params = { hx: 0, hy: 0, hz: 0, hroll: 0, hyaw: 0, tp: 0, tr: 0, ty: 0, np: 0, ny: 0, nr: 0 };

function clamp01(x: number): number { return x < 0 ? 0 : (x > 1 ? 1 : x); }
function smooth(x: number): number { const t = clamp01(x); return t * t * (3 - 2 * t); }
/** 0 before a, up to 1 at b, 1 until c, down to 0 at d (smoothstep ramps). */
function env(t: number, a: number, b: number, c: number, d: number): number
{
	if (t <= a || t >= d) return 0;
	if (t < b) return smooth((t - a) / Math.max(1e-4, b - a));
	if (t <= c) return 1;
	return 1 - smooth((t - c) / Math.max(1e-4, d - c));
}
function wrap(x: number): number { return x - Math.floor(x); }

export class IdleAnimSystem
{
	public updateOrder: number = 8.65;
	public settings: any;
	public stats = { fidgets: 0, interrupts: 0, posed: 0, npcsPosed: 0, played: {} as { [k: string]: number }, maxMs: 0 };

	private ctx: any;
	private world: any;
	private actors = new Map<any, Actor>();
	private list: Actor[] = [];
	private frameNo = 0;
	private scanT = 0;
	private forced = '';
	// props
	private cig: THREE.Group = null;
	private cigTip: THREE.Mesh = null;
	private cigTipMat: THREE.MeshBasicMaterial = null;
	private rock: THREE.Mesh = null;
	private rockV = V();
	private rockLife = 0;
	private rockR = 0.05;
	private smoke: THREE.Points = null;
	private smokePos: Float32Array = null;
	private smokeVel: Float32Array = null;
	private smokeLife: Float32Array = null;
	private smokeNext = 0;
	private propsOwner: Actor = null;

	constructor(ctx: any)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		const user = ctx.cfg ? (ctx.cfg as any).idle : null;
		this.settings = {};
		for (const k in IDLE_DEFAULTS) if (IDLE_DEFAULTS.hasOwnProperty(k)) this.settings[k] = (IDLE_DEFAULTS as any)[k];
		if (user && typeof user === 'object') for (const k in user) if (user.hasOwnProperty(k)) this.settings[k] = user[k];
		this.settings.list = (Array.isArray(this.settings.list) ? this.settings.list : FIDGETS).filter((n: string) => FIDGETS.indexOf(n) >= 0);
		try
		{
			const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(IDLE_KEY) : null;
			const saved = raw ? JSON.parse(raw) : null;
			if (saved && typeof saved.enabled === 'boolean') this.settings.enabled = saved.enabled;
			if (saved && typeof saved.fidgets === 'boolean') this.settings.fidgets = saved.fidgets;
		}
		catch (e) { /* no storage */ }
		const self = this;
		this.world.realismIdle = {
			play: (name: string) => self.play(name),
			stop: () => self.stop(),
			setEnabled: (on: boolean) => self.setEnabled(on),
			setFidgets: (on: boolean) => self.setFidgets(on),
			get current(): string { const a = self.playerActor(); return a ? a.fid : ''; },
			get weight(): number { const a = self.playerActor(); return a ? a.w : 0; },
			list: FIDGETS.slice(),
			settings: this.settings,
			stats: this.stats,
			system: this,
		};
	}

	// -----------------------------------------------------------------------
	// API
	// -----------------------------------------------------------------------

	/** Plays a fidget on the player now (console test). False when the name is unknown or the player can't idle. */
	public play(name: string): boolean
	{
		const n = String(name || '').toLowerCase();
		if (FIDGETS.indexOf(n) < 0) return false;
		const p = this.player();
		if (!p || this.hardBlock(p) || !this.idleState(p) || this.inputPressed(p)) return false;
		const a = this.actorFor(p, false);
		if (!a) return false;
		this.forced = n;
		return true;
	}

	public stop(): void
	{
		const a = this.playerActor();
		if (a && a.fid) { a.fidStop = true; }
		this.forced = '';
	}

	public setEnabled(on: boolean): void { this.settings.enabled = on !== false; this.save(); }
	public setFidgets(on: boolean): void { this.settings.fidgets = on !== false; this.save(); }

	private save(): void
	{
		try { if (typeof localStorage !== 'undefined') localStorage.setItem(IDLE_KEY, JSON.stringify({ enabled: !!this.settings.enabled, fidgets: !!this.settings.fidgets })); }
		catch (e) { /* ignore */ }
	}

	private player(): any
	{
		const im = this.world.inputManager, r = im ? im.inputReceiver : null;
		if (r && r.characterCapsule !== undefined && r.position) return r;
		if (r && r.controllingCharacter) return r.controllingCharacter;
		return null;
	}

	private playerActor(): Actor
	{
		const p = this.player();
		return p ? this.actors.get(p) || null : null;
	}

	// -----------------------------------------------------------------------
	// state checks
	// -----------------------------------------------------------------------

	/** The pose must not be touched this frame at all (another system poses the body or it is not on foot). */
	private hardBlock(ch: any): boolean
	{
		if (!ch || ch.isDead || ch.characterCapsule === undefined) return true;
		if (ch.occupyingSeat || ch.controlledObject !== undefined || ch.vehicleEntryInstance) return true;
		if (ch.aimDirection !== null && ch.aimDirection !== undefined) return true;
		const w = this.world;
		const rs = w.realismStatus;
		try { if (rs && ((rs.isDown && rs.isDown(ch)) || (rs.isCuffed && rs.isCuffed(ch)) || (rs.isCompliant && rs.isCompliant(ch)))) return true; }
		catch (e) { /* ignore */ }
		if (ch.realismCuffed === true || ch.realismHandsUp === true) return true;
		const wp = w.realismWeapons;
		try { if (wp && typeof wp.holdsGun === 'function' && wp.holdsGun(ch) === true) return true; } catch (e) { /* ignore */ }
		const ca = w.realismCharAnim;
		if (ca && ca.seqs) for (let i = 0; i < ca.seqs.length; i++) if (ca.seqs[i] && ca.seqs[i].ent === ch) return true;
		const ia = w.realismInteractions;
		if (ia && ia.active && this.player() === ch) return true;
		if (ch.charState && ch.parent && w.graphicsWorld && ch.parent !== w.graphicsWorld) return true;   // parented to a seat
		return false;
	}

	/** Standing idle on the ground (the base layer may show). */
	private idleState(ch: any): boolean
	{
		const st = ch.charState;
		if (!st) return false;
		if (!(st instanceof Idle)) return false;
		if (ch.rayHasHit === false) return false;
		const v = ch.velocity;
		if (v && (v.x * v.x + v.z * v.z) > 0.09) return false;
		return true;
	}

	private inputPressed(ch: any): boolean
	{
		const a = ch && ch.actions;
		if (!a) return false;
		const k = ['up', 'down', 'left', 'right', 'jump', 'run', 'primary', 'secondary', 'use', 'enter', 'enter_passenger'];
		for (let i = 0; i < k.length; i++) if (a[k[i]] && a[k[i]].isPressed) return true;
		return false;
	}

	// -----------------------------------------------------------------------
	// actors
	// -----------------------------------------------------------------------

	private actorFor(key: any, npc: boolean): Actor
	{
		let a = this.actors.get(key);
		const model: THREE.Object3D = npc ? key.model : key;
		const frame: THREE.Object3D = npc ? (key.model && key.model.parent) || key.root : key.modelContainer;
		if (!model || !frame) return null;
		if (a && a.model === model && a.ir && a.ir.rig === findRig(model) && a.frame === frame) { a.seen = this.frameNo; return a; }
		const ir = buildIdleRig(model, frame);
		if (!ir) return null;
		if (a) { guardRelease(a.ir.bones); }
		const n = ir.bones.length;
		a = {
			key, npc, ent: key, model, frame, ir, w: 0, fid: '', fidT: 0, fidDur: 0, fidW: 0, fidStop: false,
			timer: this.nextDelay(npc), t: Math.random() * 20, ws: 0, wsTarget: 0, wsTimer: 2 + Math.random() * 3,
			look: 0, lookTarget: 0, lookTimer: 3, animQ: [], procQ: [], posBase: V(), posWrote: V(), posHas: false, seen: this.frameNo,
			stretchSide: 1, posing: false, kicked: false,
		};
		for (let i = 0; i < n; i++) { a.animQ.push(new THREE.Quaternion()); a.procQ.push(new THREE.Quaternion()); }
		if (this.actors.has(key)) { const old = this.actors.get(key); const j = this.list.indexOf(old); if (j >= 0) this.list.splice(j, 1); }
		this.actors.set(key, a);
		this.list.push(a);
		return a;
	}

	private nextDelay(npc: boolean): number
	{
		const lo = Math.max(1, Number(this.settings.minDelay) || 6), hi = Math.max(lo, Number(this.settings.maxDelay) || 12);
		return (lo + Math.random() * (hi - lo)) * (npc ? 1.6 : 1);
	}

	private drop(a: Actor): void
	{
		this.release(a);
		this.actors.delete(a.key);
		const j = this.list.indexOf(a);
		if (j >= 0) this.list.splice(j, 1);
		if (this.propsOwner === a) this.hideProps(true);
	}

	/** Puts the animation pose back where our last write is still in place. */
	private release(a: Actor): void
	{
		if (a.posing) guardRelease(a.ir.bones);
		if (a.posHas && a.ir.pelvis && a.ir.pelvis.position.equals(a.posWrote)) a.ir.pelvis.position.copy(a.posBase);
		a.posHas = false;
		a.posing = false;
	}

	// -----------------------------------------------------------------------
	// update
	// -----------------------------------------------------------------------

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		const w = this.world;
		const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const paused = w.realismPaused === true;
		const dt = paused ? 0 : Math.min(0.1, Math.max(0, timeStep || 0));
		this.frameNo++;
		const s = this.settings;
		const p = this.player();
		if (!s.enabled)
		{
			for (let i = this.list.length - 1; i >= 0; i--) this.drop(this.list[i]);
			this.hideProps(true);
			return;
		}
		// player
		if (p && p.modelContainer)
		{
			const a = this.actorFor(p, false);
			if (a)
			{
				try { this.step(a, dt, paused); } catch (e) { this.release(a); a.w = 0; a.fid = ''; }
			}
		}
		// pedestrians
		let npcsPosed = 0;
		if (s.npc !== false && p)
		{
			this.scanT -= dt;
			const npcs = w.realismNPCs;
			const bodies: any[] = npcs && npcs.bodies ? npcs.bodies : [];
			const R = Math.max(1, Number(s.npcDistance) || 15), max = Math.max(0, Number(s.npcMax) || 4);
			const px = p.position.x, pz = p.position.z;
			for (let i = 0; i < bodies.length; i++)
			{
				const b = bodies[i];
				if (!b || !b.model || !b.mixer || !b.root) continue;
				const dx = b.root.position.x - px, dz = b.root.position.z - pz;
				const near = dx * dx + dz * dz < R * R && npcsPosed < max;
				const want = near && this.npcIdle(b);
				let a = this.actors.get(b);
				if (!want && !a) continue;
				if (!a) a = this.actorFor(b, true);
				if (!a) continue;
				if (!near) { this.drop(a); continue; }
				try { this.step(a, dt, paused, !want); } catch (e) { this.release(a); a.w = 0; }
				if (a.w > 0) npcsPosed++;
			}
			// forget bodies gone from the pool / models swapped
			for (let i = this.list.length - 1; i >= 0; i--)
			{
				const a = this.list[i];
				if (!a.npc) { if (a.key !== p) this.drop(a); continue; }
				if (bodies.indexOf(a.key) < 0 || a.key.model !== a.model || this.frameNo - a.seen > 2) this.drop(a);
			}
		}
		else
		{
			for (let i = this.list.length - 1; i >= 0; i--) if (this.list[i].npc || this.list[i].key !== p) this.drop(this.list[i]);
		}
		this.stats.npcsPosed = npcsPosed;
		this.updateProps(dt);
		const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
		if (ms > this.stats.maxMs) this.stats.maxMs = ms;
	}

	private npcIdle(b: any): boolean
	{
		if (!b.agent || b.alive === false || b.deadT > 0) return false;
		const rs = this.world.realismStatus;
		try { if (rs && typeof rs.owns === 'function' && rs.owns(b)) return false; } catch (e) { return false; }
		const ag = b.agent;
		if (ag.detained || ag.stunTimer > 0) return false;
		if (b.idle && typeof b.idle.getEffectiveWeight === 'function' && b.idle.getEffectiveWeight() < 0.9) return false;
		if (b.wWalk > 0.05 || b.wRun > 0.05 || b.wSit > 0.05) return false;
		const om = b.mixer && b.mixer.__realismOptMix;
		if (om && om.culled) return false;
		let o: any = b.root;
		while (o) { if (o.visible === false) return false; o = o.parent; }
		return true;
	}

	/** One actor, one frame. `out` = fade the layer out (npc no longer idle). */
	private step(a: Actor, dt: number, paused: boolean, out?: boolean): void
	{
		const ch = a.ent, s = this.settings;
		a.seen = this.frameNo;
		// --- hard block: no pose at all this frame
		if (!a.npc && this.hardBlock(ch))
		{
			if (a.fid) { this.endFidget(a, true); }
			a.w = 0; a.fidW = 0;
			this.release(a);
			return;
		}
		const idle = a.npc ? !out : this.idleState(ch);
		const input = !a.npc && this.inputPressed(ch);
		const ui = !a.npc && !!this.world.realismUIBlocking;
		// --- fidget interrupt
		if (a.fid && (input || !idle)) { this.endFidget(a, true); a.fidW = 0; }
		if (a.fid && a.fidStop) this.endFidget(a, false);
		// --- layer weight
		if (idle && !input) a.w = Math.min(1, a.w + dt / Math.max(0.01, Number(s.blendIn) || 0.35));
		else a.w = Math.max(0, a.w - dt / Math.max(0.01, Number(s.moveOut) || 0.1));
		if (input && !paused) a.w = 0;   // movement / action input: off in this frame (the mixer's own walk cross-fade covers it)
		// --- clocks
		a.t += dt;
		a.wsTimer -= dt;
		if (a.wsTimer <= 0) { a.wsTimer = 3.5 + Math.random() * 4; const r = Math.random(); a.wsTarget = r < 0.4 ? 1 : (r < 0.8 ? -1 : 0); }
		a.ws += (a.wsTarget - a.ws) * Math.min(1, dt * 0.9);
		a.lookTimer -= dt;
		if (a.lookTimer <= 0) { a.lookTimer = 2.5 + Math.random() * 5; a.lookTarget = (Math.random() * 2 - 1) * 0.35; }
		a.look += (a.lookTarget - a.look) * Math.min(1, dt * 1.5);
		// --- fidgets
		if (a.fid)
		{
			a.fidT += dt;
			const fb = Math.max(0.05, Number(s.fidgetBlend) || 0.4);
			a.fidW = Math.min(smooth(a.fidT / fb), smooth((a.fidDur - a.fidT) / fb));
			if (a.fidT >= a.fidDur) this.endFidget(a, false);
		}
		else if (idle && !input && a.w > 0.9)
		{
			const forced = !a.npc && this.forced ? this.forced : '';
			if (forced) { this.forced = ''; this.startFidget(a, forced); }
			else if (s.fidgets !== false && !ui && dt > 0)
			{
				a.timer -= dt;
				if (a.timer <= 0)
				{
					const pool: string[] = (s.list as string[]).filter((n) => !a.npc || NPC_FIDGETS.indexOf(n) >= 0);
					if (pool.length) this.startFidget(a, pool[Math.floor(Math.random() * pool.length)]);
					a.timer = this.nextDelay(a.npc);
				}
			}
		}
		else if (!a.npc && this.forced && !idle) this.forced = '';
		if (a.w <= 0.0001) { this.release(a); return; }
		this.pose(a);
		this.stats.posed++;
	}

	private startFidget(a: Actor, name: string): void
	{
		if (a.fid) this.endFidget(a, true);
		a.fid = name; a.fidT = 0; a.fidDur = FID_DUR[name] || 4; a.fidW = 0; a.fidStop = false; a.kicked = false;
		a.stretchSide = 1;
		this.stats.fidgets++;
		this.stats.played[name] = (this.stats.played[name] || 0) + 1;
		if (!a.npc && (name === 'smoke' || name === 'kick'))
		{
			this.ensureProps();
			if (this.propsOwner && this.propsOwner !== a) this.hideProps(true);
			this.propsOwner = a;
			if (name === 'kick') this.placeRock(a);
		}
	}

	private endFidget(a: Actor, interrupted: boolean): void
	{
		if (!a.fid) return;
		if (interrupted) this.stats.interrupts++;
		if (this.propsOwner === a)
		{
			if (this.cig) this.cig.visible = false;
			if (a.fid === 'kick' && !a.kicked && this.rock) this.rockLife = Math.min(this.rockLife, 0.3);
		}
		a.fid = ''; a.fidT = 0; a.fidW = 0; a.fidStop = false;
		a.timer = this.nextDelay(a.npc);
	}

	// -----------------------------------------------------------------------
	// the pose
	// -----------------------------------------------------------------------

	private pose(a: Actor): void
	{
		const ir = a.ir, rig = ir.rig, bones = ir.bones, pelvis = ir.pelvis;
		// non-accumulating start: the animation pose of this frame
		guardBegin(bones);
		if (a.posHas && pelvis.position.equals(a.posWrote)) pelvis.position.copy(a.posBase);
		a.posBase.copy(pelvis.position);
		for (let i = 0; i < bones.length; i++) a.animQ[i].copy(bones[i].quaternion);
		freshWorld(pelvis.parent);
		pelvis.updateMatrixWorld(true);
		// model frame
		a.frame.matrixWorld.decompose(fp, fq, fs);
		vF.set(0, 0, 1).applyQuaternion(fq); vU.set(0, 1, 0).applyQuaternion(fq); vL.set(1, 0, 0).applyQuaternion(fq);
		const u = ir.H * Math.abs(fs.y || 1);
		const fpv = !a.npc && this.world.realismFirstPerson === true;
		const damp = fpv ? Math.max(0, Math.min(1, Number(this.settings.fpDamp))) : 1;
		// feet where the animation has them (planted)
		const legs = [[rig.thighL, rig.shinL, rig.footL], [rig.thighR, rig.shinR, rig.footR]];
		for (let k = 0; k < 2; k++)
		{
			const lg = legs[k];
			if (!lg[0] || !lg[1]) continue;
			endPoint(lg[1], lg[2], footA[k]);
			if (lg[2]) worldQuat(lg[2], footQ[k]);
		}
		// ---- parameters: base + fidget
		const fw = a.fid ? a.fidW : 0;
		this.baseParams(a);
		if (a.fid && fw > 0) this.fidgetBody(a, fw);
		// first person: steady eye
		P.hy *= damp; P.tp *= damp; P.np *= damp; P.nr *= damp; P.tr *= damp;
		// ---- pelvis
		worldPos(pelvis, pel);
		t1.copy(pel).addScaledVector(vL, P.hx * u).addScaledVector(vU, P.hy * u).addScaledVector(vF, P.hz * u);
		pelvis.parent.worldToLocal(t1);
		pelvis.position.copy(t1);
		pelvis.updateMatrixWorld(true);
		if (P.hroll !== 0 || P.hyaw !== 0)
		{
			qa.setFromAxisAngle(vF, P.hroll); qb.setFromAxisAngle(vU, P.hyaw); qa.premultiply(qb);
			rotateWorld(pelvis, qa, 1);
		}
		// ---- torso (bend spread over the chain), neck / head
		const nT = ir.torso.length;
		if (nT > 0 && (P.tp !== 0 || P.tr !== 0 || P.ty !== 0))
		{
			qa.setFromAxisAngle(vL, P.tp / nT); qb.setFromAxisAngle(vF, -P.tr / nT); qa.premultiply(qb); qb.setFromAxisAngle(vU, P.ty / nT); qa.premultiply(qb);
			for (let i = 0; i < nT; i++) rotateWorld(ir.torso[i], qa, 1);
		}
		const nb = rig.neck && rig.neck !== rig.head ? 2 : 1;
		qa.setFromAxisAngle(vL, P.np / nb); qb.setFromAxisAngle(vF, -P.nr / nb); qa.premultiply(qb); qb.setFromAxisAngle(vU, P.ny / nb); qa.premultiply(qb);
		if (nb === 2) rotateWorld(rig.neck, qa, 1);
		if (rig.head) rotateWorld(rig.head, qa, 1);
		// ---- legs: feet planted (or where the fidget puts them)
		for (let k = 0; k < 2; k++)
		{
			const lg = legs[k];
			if (!lg[0] || !lg[1]) continue;
			const side = k === 0 ? 1 : -1;
			tgt[k].copy(footA[k]);
			qa.copy(footQ[k]);
			worldPos(lg[0], thighP);
			pole[k].copy(thighP).addScaledVector(vU, -0.27 * u).addScaledVector(vF, 0.6 * u).addScaledVector(vL, side * 0.04 * u);
			this.footFollow = 0;
			if (a.fid && fw > 0) this.fidgetFoot(a, k, fw, u, thighP);
			solveTwoBone(lg[0], lg[1], lg[2], tgt[k], pole[k], 1, lg[2] ? 0 : lg[1].position.length());
			if (lg[2])
			{
				// planted: keep the animation's world rotation (flat on the ground); lifted (stretch): follow the
				// shin, pointed (plantar flexed) a little
				if (this.footFollow > 0)
				{
					worldQuat(lg[2], qb);
					qb.premultiply(t1q.setFromAxisAngle(vL, -0.5 * this.footFollow));
					qa.slerp(qb, this.footFollow);
				}
				setWorldQuat(lg[2], qa, 1);
			}
		}
		// ---- arms
		const arms = [[rig.upperArmL, rig.lowerArmL, rig.handL], [rig.upperArmR, rig.lowerArmR, rig.handR]];
		for (let k = 0; k < 2; k++)
		{
			const ar = arms[k];
			if (!ar[0] || !ar[1]) continue;
			const side = k === 0 ? 1 : -1;
			freshWorld(ar[0]);
			worldPos(ar[0], S);
			const len = (ir.upperLen + ir.foreLen) * Math.abs(fs.y || 1);
			// relaxed: hanging beside the thigh, elbow soft and back
			worldPos(pelvis, pel);
			const lat = (S.x - pel.x) * vL.x + (S.y - pel.y) * vL.y + (S.z - pel.z) * vL.z;   // shoulder lateral (+ left)
			const want = Math.max(Math.abs(lat) + 0.015 * u, (ir.hipW + 0.085 * ir.H) * Math.abs(fs.y || 1));
			const sw = Math.sin(a.t * 1.9 + k * 1.3) * 0.006 + (a.ws * side) * 0.004;
			relT.copy(S).addScaledVector(vU, -len * 0.955).addScaledVector(vL, side * (want - Math.abs(lat))).addScaledVector(vF, (0.03 + sw) * u);
			relP.copy(S).addScaledVector(vU, -len * 0.45).addScaledVector(vF, -0.25 * u).addScaledVector(vL, side * 0.1 * u);
			let aw = 0;
			if (a.fid && fw > 0) aw = this.fidgetArm(a, k, fw, u, len, S, tgt[k], pole[k]);
			if (aw > 0) { tgt[k].lerpVectors(relT, tgt[k], aw); pole[k].lerpVectors(relP, pole[k], aw); }
			else { tgt[k].copy(relT); pole[k].copy(relP); }
			const palm = this.fidPalm(a, k, aw) * u;
			if (ar[2]) reachPalm(rig, k === 0, tgt[k], pole[k], 1, palm);
			else solveTwoBone(ar[0], ar[1], null, tgt[k], pole[k], 1, ar[1].position.length());
		}
		// ---- blend with the animation pose by the layer weight
		const w = smooth(a.w);
		for (let i = 0; i < bones.length; i++)
		{
			const b = bones[i];
			if (w < 1) { a.procQ[i].copy(b.quaternion); b.quaternion.copy(a.animQ[i]).slerp(a.procQ[i], w); }
		}
		if (w < 1) pelvis.position.lerpVectors(a.posBase, pelvis.position, w);
		guardEnd(bones);
		a.posWrote.copy(pelvis.position); a.posHas = true;
		a.posing = true;
		freshWorld(pelvis.parent);
		pelvis.updateMatrixWorld(true);
		if (this.propsOwner === a) this.poseProps(a, u, fw * w);
	}

	private baseParams(a: Actor): void
	{
		const t = a.t;
		const br = Math.sin(t * Math.PI * 2 / 4.2);
		P.hx = 0.004 * Math.sin(t * Math.PI * 2 / 7.3) + 0.02 * a.ws;
		P.hy = -0.006 - 0.004 * Math.abs(a.ws);
		P.hz = 0.003 * Math.sin(t * Math.PI * 2 / 5.1);
		P.hroll = 0.045 * a.ws;
		P.hyaw = 0.03 * a.ws;
		P.tp = -0.014 * br;
		P.tr = -0.035 * a.ws;
		P.ty = -0.02 * a.ws;
		P.np = 0.03 + 0.01 * br;
		P.ny = a.look + 0.03 * Math.sin(t * 0.7);
		P.nr = 0.02 * a.ws;
	}

	/** Fidget body parameters, blended in by fw. */
	private fidgetBody(a: Actor, fw: number): void
	{
		const t = a.fidT;
		const lerpP = (k: keyof Params, v: number, wgt: number) => { P[k] = P[k] + (v - P[k]) * wgt; };
		switch (a.fid)
		{
			case 'kick':
			{
				lerpP('np', 0.42, fw); lerpP('ny', -0.05, fw);
				lerpP('hx', 0.03, fw * env(t, 0.2, 0.7, 1.9, 2.5)); lerpP('hroll', 0.03, fw); lerpP('tr', -0.04, fw);
				lerpP('tp', 0.08 - 0.12 * env(t, 0.65, 1.0, 1.05, 1.3), fw);
				break;
			}
			case 'smoke':
			{
				const inh = this.smokePhase(t);
				lerpP('np', 0.05 - 0.14 * inh.exhale, fw);
				lerpP('ny', -0.08 * inh.mouth, fw);
				break;
			}
			case 'itch':
			{
				const e = env(t, 0.0, 0.7, 3.3, 4.0);
				lerpP('tp', 0.32, fw * e); lerpP('tr', -0.14, fw * e); lerpP('hy', -0.022, fw * e); lerpP('hx', 0.015, fw * e);
				lerpP('np', 0.35, fw); lerpP('ny', -0.25, fw * e); lerpP('hyaw', -0.08, fw * e); lerpP('ty', -0.1, fw * e);
				break;
			}
			case 'fingers':
			{
				lerpP('np', 0.5, fw); lerpP('tp', 0.07, fw); lerpP('ny', 0.04 * Math.sin(t * 0.9), fw);
				break;
			}
			case 'stretch':
			{
				const r = env(t, 0.2, 0.9, 2.9, 3.5), l = env(t, 3.7, 4.4, 6.4, 7.1);
				const sd = r - l;                                 // + right leg up (weight on the left)
				lerpP('hx', 0.035 * sd, fw); lerpP('hroll', 0.02 * sd, fw); lerpP('tp', 0.1, fw * (r + l)); lerpP('tr', -0.03 * sd, fw);
				lerpP('np', 0.12, fw * (r + l));
				break;
			}
			case 'bounce':
			{
				const b = this.bounce(t);
				lerpP('hy', 0.028 * b - 0.012 * (1 - b), fw); lerpP('hx', 0, fw); lerpP('hroll', 0, fw); lerpP('tr', 0, fw);
				lerpP('tp', 0.02 * (1 - b), fw); lerpP('np', 0.02, fw);
				break;
			}
		}
	}

	private bounce(t: number): number
	{
		const e = env(t, 0.1, 0.6, 3.9, 4.5);
		return e * (0.5 - 0.5 * Math.cos(t * Math.PI * 2 * 2.1));
	}

	/** Foot target / rotation (tgt[k], qa) of leg k (0 left, 1 right) for the fidget. */
	private fidgetFoot(a: Actor, k: number, fw: number, u: number, thigh: THREE.Vector3): void
	{
		const t = a.fidT;
		switch (a.fid)
		{
			case 'kick':
			{
				if (k !== 1) return;
				// wind up (back + up), swing through (forward, contact ~1.12 s), back down
				const back = env(t, 0.55, 0.95, 0.95, 1.12), fwd = env(t, 0.95, 1.14, 1.2, 1.75);
				const lift = Math.max(back * 0.06, fwd * 0.07);
				t1.copy(footA[1]).addScaledVector(vF, (-0.12 * back + 0.2 * fwd) * u).addScaledVector(vU, lift * u);
				tgt[1].lerp(t1, fw);
				qb.setFromAxisAngle(vL, 0.35 * fwd - 0.25 * back);   // toes point down on the swing
				qa.premultiply(qb);
				if (!a.kicked && t >= 1.12 && this.propsOwner === a) { a.kicked = true; this.kickRock(a, u); }
				return;
			}
			case 'stretch':
			{
				const r = env(a.fidT, 0.2, 0.9, 2.9, 3.5), l = env(a.fidT, 3.7, 4.4, 6.4, 7.1);
				const e = k === 1 ? r : l;
				if (e <= 0) return;
				// heel up behind to the buttock, knee straight down under the hip; the foot follows the shin
				t1.copy(thigh).addScaledVector(vU, -0.045 * u).addScaledVector(vF, -0.085 * u).addScaledVector(vL, (k === 0 ? 1 : -1) * 0.01 * u);
				tgt[k].lerp(t1, e * fw);
				pole[k].lerp(t2.copy(thigh).addScaledVector(vU, -1.0 * u).addScaledVector(vF, 0.03 * u), e * fw);
				this.footFollow = e * fw;
				return;
			}
			case 'bounce':
			{
				const b = this.bounce(t);
				const rise = 0.026 * b + 0.012 * b;     // ankle up (heel off the ground, toes down)
				tgt[k].addScaledVector(vU, rise * u * fw);
				qb.setFromAxisAngle(vL, Math.atan2(rise, 0.075) * fw);
				qa.premultiply(qb);
				return;
			}
		}
	}

	/**
	 * Arm target (palm point) and elbow pole for arm k (0 left, 1 right) in tgt[k] / pole[k]. Returns the blend
	 * weight against the relaxed arm (0 = relaxed). S = shoulder (world), len = arm length (world).
	 */
	private fidgetArm(a: Actor, k: number, fw: number, u: number, len: number, Sh: THREE.Vector3, T: THREE.Vector3, Pl: THREE.Vector3): number
	{
		const t = a.fidT, side = k === 0 ? 1 : -1, rig = a.ir.rig;
		switch (a.fid)
		{
			case 'kick':
			{
				// counter swing: the left arm forward, the right back while winding up, then the other way
				const back = env(t, 0.55, 0.95, 0.95, 1.12), fwd = env(t, 0.95, 1.14, 1.2, 1.75);
				const sw = (k === 1 ? 1 : -1) * (fwd - back) * -0.1;
				T.copy(relT).addScaledVector(vF, sw * u).addScaledVector(vL, side * 0.03 * u * (fwd + back));
				Pl.copy(relP);
				return fw;
			}
			case 'smoke':
			{
				if (k !== 1) return 0;
				const ph = this.smokePhase(t);
				this.mouthPoint(a, u, mouth);
				// hold: upper arm down, forearm forward (palm at the waist, in front of the hip)
				const ul = a.ir.upperLen * (len / (a.ir.upperLen + a.ir.foreLen));
				t1.copy(Sh).addScaledVector(vU, -ul * 0.93).addScaledVector(vF, 0.13 * u).addScaledVector(vL, side * -0.01 * u);
				t2.copy(Sh).addScaledVector(vU, -ul).addScaledVector(vF, -0.12 * u).addScaledVector(vL, side * 0.08 * u);
				// mouth: palm just in front of the lips, elbow down and out
				t3.copy(mouth).addScaledVector(vF, 0.035 * u).addScaledVector(vL, side * 0.012 * u).addScaledVector(vU, -0.012 * u);
				t4.copy(Sh).addScaledVector(vU, -0.2 * u).addScaledVector(vF, 0.12 * u).addScaledVector(vL, side * 0.22 * u);
				T.lerpVectors(t1, t3, ph.mouth); Pl.lerpVectors(t2, t4, ph.mouth);
				return fw;
			}
			case 'itch':
			{
				if (k !== 1)
				{
					// the free hand rests on the left thigh front
					worldPos(rig.thighL, thighP); worldPos(rig.shinL, kneeP);
					T.lerpVectors(thighP, kneeP, 0.42).addScaledVector(vF, 0.06 * u).addScaledVector(vL, 0.015 * u);
					Pl.copy(Sh).addScaledVector(vU, -0.2 * u).addScaledVector(vL, 0.25 * u).addScaledVector(vF, -0.05 * u);
					return fw * 0.6 * env(t, 0.1, 0.8, 3.2, 4.0);
				}
				worldPos(rig.thighR, thighP); worldPos(rig.shinR, kneeP);
				const sc = env(t, 0.7, 0.9, 3.1, 3.3) * Math.sin(t * Math.PI * 2 * 3.4);
				T.lerpVectors(thighP, kneeP, 0.55 + 0.07 * sc).addScaledVector(vL, -0.045 * u).addScaledVector(vF, 0.035 * u);
				Pl.copy(Sh).addScaledVector(vU, -0.1 * u).addScaledVector(vL, -0.3 * u).addScaledVector(vF, -0.1 * u);
				return fw * env(t, 0.05, 0.7, 3.3, 4.1);
			}
			case 'fingers':
			{
				worldPos(a.ir.pelvis, pel);
				const j = k === 1 ? 1 : 0;
				const pick = Math.sin(t * Math.PI * 2 * 1.7) * 0.006 * j, pick2 = Math.cos(t * Math.PI * 2 * 2.3) * 0.005 * j;
				T.copy(pel).addScaledVector(vU, 0.13 * u + pick2 * u).addScaledVector(vF, 0.13 * u + pick * u).addScaledVector(vL, side * (0.022 - 0.01 * j) * u);
				Pl.copy(Sh).addScaledVector(vU, -0.3 * u).addScaledVector(vL, side * 0.22 * u).addScaledVector(vF, -0.12 * u);
				return fw;
			}
			case 'stretch':
			{
				const r = env(t, 0.2, 0.9, 2.9, 3.5), l = env(t, 3.7, 4.4, 6.4, 7.1);
				const holdingLeg = k === 1 ? r : l, balance = k === 1 ? l : r;
				const lg = k === 1 ? rig.shinR : rig.shinL, ft = k === 1 ? rig.footR : rig.footL;
				if (holdingLeg > 0.001)
				{
					endPoint(lg, ft, t5);   // the ankle (legs are posed already)
					T.copy(t5).addScaledVector(vF, -0.025 * u).addScaledVector(vL, side * 0.03 * u);
					Pl.copy(Sh).addScaledVector(vF, -0.35 * u).addScaledVector(vU, -0.15 * u).addScaledVector(vL, side * 0.12 * u);
					return fw * holdingLeg;
				}
				if (balance > 0.001)
				{
					T.copy(Sh).addScaledVector(vU, -len * 0.6).addScaledVector(vL, side * len * 0.72).addScaledVector(vF, 0.05 * u);
					Pl.copy(Sh).addScaledVector(vU, -0.3 * u).addScaledVector(vF, -0.2 * u).addScaledVector(vL, side * 0.1 * u);
					return fw * balance;
				}
				return 0;
			}
			case 'bounce':
			{
				const b = this.bounce(t);
				T.copy(relT).addScaledVector(vU, (0.02 * b) * u).addScaledVector(vL, side * 0.025 * b * u).addScaledVector(vF, 0.03 * u);
				Pl.copy(relP);
				return fw;
			}
		}
		return 0;
	}

	/** Palm offset (fraction of H) used for the reach of arm k: palm-centred grips for the fidgets that touch. */
	private fidPalm(a: Actor, k: number, aw: number): number
	{
		if (aw <= 0) return 0;
		if (a.fid === 'smoke' && k === 1) return 0.03;
		if (a.fid === 'itch' || a.fid === 'fingers' || a.fid === 'stretch') return 0.035;
		return 0;
	}

	/** Smoking timeline: 3 puffs. mouth = hand-at-mouth blend, inhale (tip glow), exhale (smoke from the mouth). */
	private smokePhase(t: number): { mouth: number; inhale: number; exhale: number }
	{
		const starts = [1.0, 4.2, 7.4];
		let m = 0, inh = 0, ex = 0;
		for (let i = 0; i < starts.length; i++)
		{
			const s0 = starts[i];
			m = Math.max(m, env(t, s0, s0 + 0.65, s0 + 1.55, s0 + 2.2));
			inh = Math.max(inh, env(t, s0 + 0.6, s0 + 0.8, s0 + 1.4, s0 + 1.6));
			ex = Math.max(ex, env(t, s0 + 1.7, s0 + 1.9, s0 + 2.7, s0 + 3.1));
		}
		this.phaseOut.mouth = m; this.phaseOut.inhale = inh; this.phaseOut.exhale = ex;
		return this.phaseOut;
	}
	private phaseOut = { mouth: 0, inhale: 0, exhale: 0 };
	private footFollow = 0;

	private mouthPoint(a: Actor, u: number, out: THREE.Vector3): THREE.Vector3
	{
		const rig = a.ir.rig;
		worldPos(rig.head || rig.neck || a.ir.pelvis, out);
		if (a.ir.boxman) return out.addScaledVector(vU, 0.06 * u).addScaledVector(vF, 0.075 * u);
		return out.addScaledVector(vU, 0.043 * u).addScaledVector(vF, 0.062 * u);
	}

	// -----------------------------------------------------------------------
	// props: cigarette + smoke, rock
	// -----------------------------------------------------------------------

	private ensureProps(): void
	{
		if (this.cig) return;
		const gw = this.world.graphicsWorld;
		if (!gw) return;
		// cigarette: one paper cylinder + filter + glowing tip (3 tiny meshes, 1 group), length 1 along +Z
		this.cig = new THREE.Group();
		this.cig.name = 'realismIdleCigarette';
		const paper = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.5, 0.5, 1, 6, 1, true), new THREE.MeshLambertMaterial({ color: 0xf2efe8 }));
		paper.rotation.x = Math.PI / 2; paper.position.z = 0.6; paper.scale.set(1, 0.8, 1);
		const filt = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.5, 0.5, 1, 6, 1, false), new THREE.MeshLambertMaterial({ color: 0xc98a3d }));
		filt.rotation.x = Math.PI / 2; filt.position.z = 0.1; filt.scale.set(1, 0.2, 1);
		this.cigTipMat = new THREE.MeshBasicMaterial({ color: 0xff5a14 });
		this.cigTip = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.5, 0.5, 1, 6, 1, false), this.cigTipMat);
		this.cigTip.rotation.x = Math.PI / 2; this.cigTip.position.z = 1.02; this.cigTip.scale.set(1.02, 0.04, 1.02);
		this.cig.add(paper); this.cig.add(filt); this.cig.add(this.cigTip);
		this.cig.visible = false;
		gw.add(this.cig);
		// smoke: one Points object, soft round texture (procedural), parked particles far below
		const N = 24;
		this.smokePos = new Float32Array(N * 3); this.smokeVel = new Float32Array(N * 3); this.smokeLife = new Float32Array(N);
		for (let i = 0; i < N; i++) this.smokePos[i * 3 + 1] = -1e4;
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(this.smokePos, 3));
		const tex = softDot();
		const m = new THREE.PointsMaterial({ color: 0xd8d8d8, size: 0.09, transparent: true, opacity: 0.32, depthWrite: false, map: tex, sizeAttenuation: true });
		this.smoke = new THREE.Points(g, m);
		this.smoke.frustumCulled = false;
		this.smoke.visible = false;
		this.smoke.name = 'realismIdleSmoke';
		gw.add(this.smoke);
		// rock: low poly, flat shaded, grey
		const rg: THREE.BufferGeometry = new (THREE as any).DodecahedronBufferGeometry(1, 0);
		this.rock = new THREE.Mesh(rg, new THREE.MeshLambertMaterial({ color: 0x77736c, flatShading: true }));
		this.rock.name = 'realismIdleRock';
		this.rock.visible = false;
		this.rock.castShadow = false;
		gw.add(this.rock);
	}

	private hideProps(all: boolean): void
	{
		if (this.cig) this.cig.visible = false;
		if (all && this.rock) { this.rock.visible = false; this.rockLife = 0; }
		if (all && this.smoke && this.smokeLife)
		{
			for (let i = 0; i < this.smokeLife.length; i++) { this.smokeLife[i] = 0; this.smokePos[i * 3 + 1] = -1e4; }
			((this.smoke.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute).needsUpdate = true;
			this.smoke.visible = false;
		}
		if (all) this.propsOwner = null;
	}

	private placeRock(a: Actor): void
	{
		if (!this.rock) return;
		a.frame.matrixWorld.decompose(fp, fq, fs);
		vF.set(0, 0, 1).applyQuaternion(fq); vL.set(1, 0, 0).applyQuaternion(fq);
		const rig = a.ir.rig, u = a.ir.H * Math.abs(fs.y || 1);
		freshWorld(a.ir.pelvis.parent); a.ir.pelvis.updateMatrixWorld(true);
		endPoint(rig.shinR, rig.footR, t1);
		const gy = this.groundY(a, t1);
		this.rockR = 0.028 * u;
		this.rock.scale.setScalar(this.rockR);
		this.rock.position.copy(t1).addScaledVector(vF, 0.24 * u).addScaledVector(vL, 0.01 * u);
		this.rock.position.y = gy + this.rockR * 0.8;
		this.rock.rotation.set(Math.random() * 3, Math.random() * 3, 0);
		this.rock.visible = true;
		this.rockV.set(0, 0, 0);
		this.rockLife = 1e9;
	}

	private kickRock(a: Actor, u: number): void
	{
		if (!this.rock || !this.rock.visible) return;
		this.rockV.copy(vF).multiplyScalar(2.6 * u / 1.75).addScaledVector(vL, (Math.random() - 0.5) * 0.6);
		this.rockLife = 4.5;
	}

	private groundY(a: Actor, foot: THREE.Vector3): number
	{
		const ch = a.ent;
		if (ch && ch.characterCapsule && ch.position && typeof ch.rayResult !== 'undefined' && ch.rayHasHit && ch.rayResult && ch.rayResult.hitPointWorld)
			return ch.rayResult.hitPointWorld.y;
		return foot.y - 0.01 * a.ir.H * Math.abs(fs.y || 1);
	}

	private poseProps(a: Actor, u: number, w: number): void
	{
		// cigarette in the right hand while smoking
		if (this.cig)
		{
			const on = a.fid === 'smoke' && w > 0.05;
			this.cig.visible = on;
			if (on)
			{
				const rig = a.ir.rig;
				const lo = rig.lowerArmR, hand = rig.handR;
				const ph = this.smokePhase(a.fidT);
				// between the fingers: palm point, along the body forward (tilted up a little at the mouth)
				worldPos(lo, t1);
				if (hand) worldPos(hand, t2); else endPoint(lo, null, t2);
				t3.copy(t2).sub(t1); const l = t3.length(); if (l > 1e-6) t3.multiplyScalar(1 / l);
				t2.addScaledVector(t3, 0.045 * u);                 // fingers
				t4.copy(vF).addScaledVector(vU, -0.15 + 0.2 * ph.mouth).addScaledVector(vL, 0.25 * (1 - ph.mouth)).normalize();
				const len = 0.048 * u, rad = 0.0045 * u;
				this.cig.position.copy(t2).addScaledVector(t4, -len * (0.35 + 0.1 * ph.mouth));
				t5.copy(this.cig.position).add(t4);
				this.cig.up.copy(vU);
				this.cig.lookAt(t5);
				this.cig.scale.set(rad * 2, rad * 2, len);
				this.cig.updateMatrixWorld(true);
				// tip glow: brighter while inhaling
				const g = 0.55 + 0.45 * ph.inhale + 0.08 * Math.sin(a.fidT * 13);
				if (this.cigTipMat) this.cigTipMat.color.setRGB(1 * g + 0.2, 0.32 * g, 0.06 * g);
				// smoke: puffs from the mouth while exhaling, a thin wisp from the tip otherwise
				if (this.smoke)
				{
					const now = a.fidT;
					if (ph.exhale > 0.3 && now >= this.smokeNext)
					{
						this.mouthPoint(a, u, mouth);
						t6.copy(vF).multiplyScalar(0.35).addScaledVector(vU, -0.05).addScaledVector(vL, (Math.random() - 0.5) * 0.12);
						this.emitSmoke(mouth.addScaledVector(vF, 0.03 * u), t6, 1.6);
						this.smokeNext = now + 0.07;
					}
					else if (ph.mouth < 0.2 && now >= this.smokeNext)
					{
						t5.copy(this.cig.position).addScaledVector(t4, len);
						t6.set(0, 0.12, 0).addScaledVector(vL, (Math.random() - 0.5) * 0.04);
						this.emitSmoke(t5, t6, 1.8);
						this.smokeNext = now + 0.45;
					}
				}
			}
		}
	}

	private emitSmoke(p: THREE.Vector3, v: THREE.Vector3, life: number): void
	{
		const L = this.smokeLife;
		let best = 0, bl = 1e9;
		for (let i = 0; i < L.length; i++) if (L[i] < bl) { bl = L[i]; best = i; }
		const j = best * 3;
		this.smokePos[j] = p.x; this.smokePos[j + 1] = p.y; this.smokePos[j + 2] = p.z;
		this.smokeVel[j] = v.x; this.smokeVel[j + 1] = v.y; this.smokeVel[j + 2] = v.z;
		L[best] = life;
		this.smoke.visible = true;
	}

	private updateProps(dt: number): void
	{
		// smoke drift
		if (this.smoke && this.smoke.visible)
		{
			const L = this.smokeLife, Pp = this.smokePos, Vv = this.smokeVel;
			let alive = 0;
			const damp = Math.exp(-dt * 1.6);
			for (let i = 0; i < L.length; i++)
			{
				if (L[i] <= 0) continue;
				L[i] -= dt;
				const j = i * 3;
				if (L[i] <= 0) { Pp[j + 1] = -1e4; continue; }
				alive++;
				Vv[j] *= damp; Vv[j + 2] *= damp; Vv[j + 1] = Vv[j + 1] * damp + 0.18 * dt;
				Pp[j] += Vv[j] * dt; Pp[j + 1] += Vv[j + 1] * dt; Pp[j + 2] += Vv[j + 2] * dt;
			}
			((this.smoke.geometry as THREE.BufferGeometry).attributes.position as THREE.BufferAttribute).needsUpdate = true;
			if (alive === 0) this.smoke.visible = false;
		}
		// rock roll
		if (this.rock && this.rock.visible)
		{
			const sp = this.rockV.length();
			if (sp > 1e-3)
			{
				this.rock.position.addScaledVector(this.rockV, dt);
				t1.set(this.rockV.z, 0, -this.rockV.x).normalize();
				qa.setFromAxisAngle(t1, sp * dt / Math.max(0.005, this.rockR));
				this.rock.quaternion.premultiply(qa);
				this.rockV.multiplyScalar(Math.exp(-dt * 1.7));
				if (sp < 0.03) this.rockV.set(0, 0, 0);
			}
			this.rockLife -= dt;
			if (this.rockLife < 0.6) this.rock.scale.setScalar(this.rockR * Math.max(0.001, this.rockLife / 0.6));
			if (this.rockLife <= 0) this.rock.visible = false;
		}
	}
}

// ---------------------------------------------------------------------------
// rig helpers
// ---------------------------------------------------------------------------

/** End point of a limb: the end bone, or `lower.position.length()` along the lower bone (boxman: no hand / foot). */
function endPoint(lower: THREE.Object3D, end: THREE.Object3D, out: THREE.Vector3): THREE.Vector3
{
	if (end) return worldPos(end, out);
	out.set(0, lower.position.length(), 0);
	return out.applyMatrix4(lower.matrixWorld);
}

function ancestors(o: THREE.Object3D): THREE.Object3D[]
{
	const out: THREE.Object3D[] = [];
	let p = o ? o.parent : null;
	while (p) { out.push(p); p = p.parent; }
	return out;
}

const RIG_TMP = V(), RIG_TMP2 = V();

/** The idle rig of a model (cached on the Rig): pelvis, torso chain, guard list, proportions. */
function buildIdleRig(model: THREE.Object3D, frame: THREE.Object3D): IdleRig
{
	const rig = findRig(model);
	if (!rig || !rig.ok || !rig.thighL || !rig.thighR || !rig.shinL || !rig.shinR || !rig.head || !rig.upperArmL || !rig.lowerArmL) return null;
	const cached: IdleRig = (rig as any).__idleRig;
	if (cached && cached.rig === rig) return cached;
	// pelvis: lowest common ancestor of the left thigh and the head
	const up = ancestors(rig.thighL), hp = ancestors(rig.head);
	let pelvis: THREE.Object3D = null;
	for (let i = 0; i < up.length; i++) if (hp.indexOf(up[i]) >= 0) { pelvis = up[i]; break; }
	if (!pelvis || !(pelvis as any).isBone || !pelvis.parent) return null;
	const torso: THREE.Object3D[] = [];
	for (let i = 0; i < hp.length && hp[i] !== pelvis; i++) if (hp[i] !== rig.neck) torso.unshift(hp[i]);
	const bones: THREE.Object3D[] = [];
	const add = (b: THREE.Object3D) => { if (b && bones.indexOf(b) < 0) bones.push(b); };
	add(pelvis); for (const b of torso) add(b);
	for (const b of [rig.neck, rig.head, rig.thighL, rig.shinL, rig.footL, rig.thighR, rig.shinR, rig.footR,
		rig.upperArmL, rig.lowerArmL, rig.handL, rig.upperArmR, rig.lowerArmR, rig.handR]) add(b);
	// proportions in the frame's local units, from the bind pose
	const saved: THREE.Quaternion[] = [];
	for (const b of bones) { saved.push(b.quaternion.clone()); const bq = rig.bind[b.uuid] || (b as any).__bindQuaternion; if (bq) b.quaternion.copy(bq); }
	freshWorld(pelvis.parent); pelvis.updateMatrixWorld(true);
	frame.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().getInverse(frame.matrixWorld);
	const loc = (o: THREE.Object3D, out: THREE.Vector3) => worldPos(o, out).applyMatrix4(inv);
	const footY = Math.min(endPoint(rig.shinL, rig.footL, RIG_TMP).applyMatrix4(inv).y, 1e9);
	const headY = loc(rig.head, RIG_TMP2).y;
	const names: string[] = [];
	model.traverse((o: any) => { names.push(normBoneName(o.name)); });
	const boxman = !rig.neck && names.indexOf('bodyupper') >= 0;
	// head top: a head_end bone when the rig has one, else ~ a head (0.13 H) above the head bone
	let top = -1e9;
	rig.head.traverse((o: any) => { if (o !== rig.head && /end|top/.test(normBoneName(o.name))) top = Math.max(top, loc(o, RIG_TMP).y); });
	let H = top > headY ? top - footY : (headY - footY) * (boxman ? 1.22 : 1.17);
	if (!(H > 1e-6)) H = 1;
	const sA = loc(rig.upperArmL, V()), eA = loc(rig.lowerArmL, V());
	const hA = rig.handL ? loc(rig.handL, V()) : endPoint(rig.lowerArmL, null, V()).applyMatrix4(inv);
	const pv = loc(pelvis, V()), th = loc(rig.thighL, V());
	for (let i = 0; i < bones.length; i++) bones[i].quaternion.copy(saved[i]);
	freshWorld(pelvis.parent); pelvis.updateMatrixWorld(true);
	const ir: IdleRig = {
		rig, pelvis, torso, bones, boxman, H,
		upperLen: sA.distanceTo(eA), foreLen: eA.distanceTo(hA),
		hipW: Math.abs(th.x - pv.x), headTop: top > headY ? top - headY : 0.13 * H,
	};
	(rig as any).__idleRig = ir;
	return ir;
}

/** 32 x 32 soft round dot (alpha), no canvas needed. */
function softDot(): THREE.Texture
{
	const n = 32, d = new Uint8Array(n * n * 4);
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++)
	{
		const dx = (x + 0.5) / n * 2 - 1, dy = (y + 0.5) / n * 2 - 1;
		const r = Math.sqrt(dx * dx + dy * dy);
		const a = r >= 1 ? 0 : Math.pow(1 - r, 1.6);
		const i = (y * n + x) * 4;
		d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(a * 255);
	}
	const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
	t.needsUpdate = true;
	return t;
}

/** RealismWorldBuilder: registers the system (sets world.realismIdle). */
export function buildIdleAnim(ctx: any): IdleAnimSystem
{
	const sys = new IdleAnimSystem(ctx);
	ctx.world.registerUpdatable(sys);
	return sys;
}
