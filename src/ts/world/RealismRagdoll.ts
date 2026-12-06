/*
 * RealismRagdoll.ts  [B]
 * ----------------------
 * Bone ragdolls + the shared status API for players and NPCs:
 *
 *   (world as any).realismStatus = {
 *     tase(entity, seconds = 7)  -> boolean   ragdoll + electric shaking for exactly `seconds`, then they get up
 *     cuff(entity, on)           -> boolean   hands behind the back, can't run or fight (NPCs: detained)
 *     isCuffed(entity)           -> boolean
 *     isDown(entity)             -> boolean   lying (tased, knocked down, dead) or getting up
 *     ragdoll(entity, impulse?)  -> boolean   alive: knocked down, gets up after it settles; dead: stays down
 *     // extras
 *     isTased(entity), isCompliant(entity), setCompliant(entity, on), owns(npcBody), release(entity), stats
 *   }
 *   `entity` = a player / AI Character, an NPC body (what realismNPCs.hitTest returns as `npc`) or an NPC agent.
 *
 * Ragdoll: 11 cannon boxes (pelvis, chest, head, 2 upper arms, 2 forearms, 2 thighs, 2 shins) joined with
 * point joints with v58 angle limits (swing / twist; knees and elbows bend one way). Collision group 8, mask 1;
 * v73: every limb part (upper arms, forearms, thighs, shins) is group 16 and collides with the rest of the body
 * (and the other limbs) once its capsule is clear of them, so legs can't scissor through each other and arms
 * can't sink into the chest. A part never collides with the bone it hangs from.
 * At most `ragdoll.maxActive` (4) simulate at once: a new one freezes the oldest. A ragdoll freezes when it
 * has settled (or after `ragdoll.maxTime` s): its bodies leave the physics world and the pose is kept.
 * Bones are posed in a late pass (updateOrder 8.6, after the characters' (1) and NPCs' (8) animation mixers),
 * from fresh world matrices, so nothing fights the mixer.
 *
 * Config (realism-config.js, all optional): ragdoll: { enabled: true, maxActive: 4, maxTime: 6, knockdownTime: 2.5,
 * getUpTime: 0.9, shake: 1 }.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx } from './RealismContext';
import { findRig, Rig, freshWorld, setWorldQuat, worldPos, worldQuat, solveTwoBone } from './RealismBoneIK';
import { Idle } from '../characters/character_states/Idle';

const RAG_GROUP = 8;
const RAG_LIMB = 16;                // v58: forearms / shins, which collide with the pelvis and chest (no more arms through the body)
const DEFAULTS = { enabled: true, maxActive: 4, maxTime: 6, knockdownTime: 2.5, getUpTime: 0.9, shake: 1 };

interface Part
{
	bone: THREE.Object3D;
	body: CANNON.Body;
	off: THREE.Quaternion;          // bone world rotation = body rotation * off
	posOff: CANNON.Vec3;            // bone origin in body space (used for the pelvis position)
	mass: number;
	startQ: THREE.Quaternion;       // get-up blend start (world)
	rad: number;                    // v73: capsule radius used by the self-collision overlap test
	half: number;                   // v73: half length along the body's +Y
}

interface Ragdoll
{
	parts: Part[];
	joints: any[];
	active: boolean;                // bodies are in the physics world
	age: number;
	still: number;
	u: number;                      // size unit (1 = a 1.8 m person)
	hipsStart: THREE.Vector3;       // get-up blend start
	lims: Lim[];                    // v58: joint angle limits (applied after every physics sub-step)
	selfColl: number;               // v58: 0 = forearms / shins not yet colliding with the torso, 1 = on
}

/** v58: one joint's angle limit. The child's rotation relative to its parent is split into swing (bending the
 *  limb axis, local +Y) and twist (about it), and both are clamped. Knees / elbows are hinges: they bend one way. */
interface Lim
{
	a: CANNON.Body;                 // parent
	b: CANNON.Body;                 // child
	rest: THREE.Quaternion;         // inverse(parent) * child at spawn
	swing: number;                  // max swing (rad); hinge: max sideways swing
	twist: number;                  // max twist (rad)
	hinge: THREE.Vector3;           // null, or the bend axis in the child's rest frame (positive = the natural way)
	hMin: number;                   // hinge range (rad)
	hMax: number;
}

interface Status
{
	key: any;                       // Character, or NPC agent
	kind: number;                   // 0 character, 1 npc
	ent: any;                       // Character, or NPC body
	cuffed: boolean;
	compliant: boolean;
	tased: number;                  // shaking seconds left
	down: boolean;
	dead: boolean;
	downT: number;                  // seconds lying
	getup: number;                  // > 0: getting up (seconds left)
	rag: Ragdoll;
	tilt: number;                   // fallback (no bones): tip-over blend
	shakeAcc: number;
	feetOff: number;                // root height above the ground when standing (Character: capsule centre)
}

const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpV3 = new THREE.Vector3(), tmpV4 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion(), tmpQ2 = new THREE.Quaternion(), tmpE = new THREE.Euler();
const Y = new THREE.Vector3(0, 1, 0);
const cv = new CANNON.Vec3(), cv2 = new CANNON.Vec3();
// v58 joint limits (preallocated: they run after every physics sub-step)
const lqA = new THREE.Quaternion(), lqB = new THREE.Quaternion(), lqD = new THREE.Quaternion(), lqT = new THREE.Quaternion(), lqS = new THREE.Quaternion();
const lAx = new THREE.Vector3(), lV = new THREE.Vector3();
const lqC = new THREE.Quaternion();
// v73 capsule overlap test
const capA0 = new THREE.Vector3(), capA1 = new THREE.Vector3(), capB0 = new THREE.Vector3(), capB1 = new THREE.Vector3();
/** Closest distance between segments p1..q1 and p2..q2 (Ericson). */
function segSegDist(p1: THREE.Vector3, q1: THREE.Vector3, p2: THREE.Vector3, q2: THREE.Vector3): number
{
	const d1x = q1.x - p1.x, d1y = q1.y - p1.y, d1z = q1.z - p1.z;
	const d2x = q2.x - p2.x, d2y = q2.y - p2.y, d2z = q2.z - p2.z;
	const rx = p1.x - p2.x, ry = p1.y - p2.y, rz = p1.z - p2.z;
	const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z;
	const f = d2x * rx + d2y * ry + d2z * rz;
	let s = 0, t = 0;
	if (a < 1e-9 && e < 1e-9) { s = 0; t = 0; }
	else if (a < 1e-9) { s = 0; t = Math.max(0, Math.min(1, f / e)); }
	else
	{
		const c = d1x * rx + d1y * ry + d1z * rz;
		if (e < 1e-9) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
		else
		{
			const b = d1x * d2x + d1y * d2y + d1z * d2z;
			const den = a * e - b * b;
			s = den > 1e-9 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0;
			t = (b * s + f) / e;
			if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
			else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
		}
	}
	const cx = p1.x + d1x * s - (p2.x + d2x * t), cy = p1.y + d1y * s - (p2.y + d2y * t), cz = p1.z + d1z * s - (p2.z + d2z * t);
	return Math.sqrt(cx * cx + cy * cy + cz * cz);
}
// per part index: [swing, twist, hinge (0 none, 1 elbow bends forward, 2 knee bends backward)]
const LIMITS: number[][] = [
	[0, 0, 0],            // pelvis (root)
	[0.55, 0.45, 0],      // chest
	[0.75, 0.9, 0],       // head
	[1.7, 1.1, 0],        // upper arm L
	[0.2, 0.7, 1],        // forearm L
	[1.7, 1.1, 0],        // upper arm R
	[0.2, 0.7, 1],        // forearm R
	[1.25, 0.45, 0],      // thigh L
	[0.12, 0.2, 2],       // shin L
	[1.25, 0.45, 0],      // thigh R
	[0.12, 0.2, 2],       // shin R
];

export class RealismStatusSystem
{
	public updateOrder: number = 8.6;       // after Character (1) and NPC (8) mixers, before the door / vehicle poses (8.7)
	public settings: any;
	public stats = { tased: 0, cuffed: 0, ragdolls: 0, active: 0, frozen: 0 };

	private ctx: RealismCtx;
	private world: any;
	private list: Status[] = [];
	private byKey = new Map<any, Status>();
	private active: Ragdoll[] = [];

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		const user = (ctx.cfg as any).ragdoll;
		this.settings = {};
		for (const k in DEFAULTS) if (DEFAULTS.hasOwnProperty(k)) this.settings[k] = (DEFAULTS as any)[k];
		if (user && typeof user === 'object') for (const k in user) if (user.hasOwnProperty(k)) this.settings[k] = user[k];

		const self = this;
		this.world.realismStatus = {
			tase: (e: any, seconds: number = 7) => self.tase(e, seconds),
			cuff: (e: any, on: boolean) => self.cuff(e, on),
			isCuffed: (e: any) => self.isCuffed(e),
			isDown: (e: any) => self.isDown(e),
			ragdoll: (e: any, impulse?: any) => self.ragdoll(e, impulse),
			cut: (bone: any) => self.cut(bone),          // v76: a limb was blown off (RealismGore): its parts stop colliding
			isTased: (e: any) => { const s = self.get(e); return !!(s && s.tased > 0); },
			isCompliant: (e: any) => self.isCompliant(e),
			setCompliant: (e: any, on: boolean) => { const s = self.ensure(e); if (s) s.compliant = on === true; return !!s; },
			owns: (b: any) => self.owns(b),
			release: (e: any) => { const s = self.get(e); if (s) self.drop(s); },
			stats: this.stats,
		};
		// before the characters (1): a cuffed / downed player can't run (or move at all while down)
		const pre = { updateOrder: 0.9, update: () => self.preUpdate() };
		// v58: joint limits after every physics sub-step (point joints alone let limbs fold through the body)
		try { this.world.physicsWorld.addEventListener('postStep', () => self.limitJoints()); } catch (er) { /* ignore */ }
		this.world.registerUpdatable(pre);
		console.log('[Realism] Status / ragdoll ready (world.realismStatus: tase, cuff, isCuffed, isDown, ragdoll)');
	}

	// -----------------------------------------------------------------------
	// API
	// -----------------------------------------------------------------------

	private resolve(e: any): { key: any; kind: number; ent: any }
	{
		if (!e) return null;
		if (e.characterCapsule !== undefined) return { key: e, kind: 0, ent: e };
		if (e.root && e.agent !== undefined) return e.agent ? { key: e.agent, kind: 1, ent: e } : null;     // NPC body
		if (e.vis !== undefined && e.health !== undefined) return e.vis ? { key: e, kind: 1, ent: e.vis } : null;   // NPC agent
		if (e.npc) return this.resolve(e.npc);                                                             // a hitTest result
		return null;
	}

	private get(e: any): Status
	{
		const r = this.resolve(e);
		if (r === null) return null;
		const s = this.byKey.get(r.key);
		if (s && s.kind === 1 && s.ent !== r.ent) { this.drop(s); return null; }   // the agent got another body
		return s || null;
	}

	private ensure(e: any): Status
	{
		const r = this.resolve(e);
		if (r === null) return null;
		let s = this.get(e);
		if (s) return s;
		s = { key: r.key, kind: r.kind, ent: r.ent, cuffed: false, compliant: false, tased: 0, down: false, dead: false,
			downT: 0, getup: 0, rag: null, tilt: 0, shakeAcc: 0, feetOff: 0 };
		this.byKey.set(r.key, s);
		this.list.push(s);
		return s;
	}

	private alive(s: Status): boolean
	{
		return s.kind === 0 ? !s.ent.isDead : !!(s.ent.alive && s.ent.agent === s.key);
	}

	public tase(e: any, seconds: number = 7): boolean
	{
		const s = this.ensure(e);
		if (s === null || !this.alive(s)) return false;
		const t = Math.max(0.5, Math.min(30, Number(seconds) || 7));
		this.stats.tased++;
		s.tased = t;
		s.shakeAcc = 0;
		s.getup = 0;
		if (s.kind === 1)
		{
			const npcs = this.world.realismNPCs;
			try { if (npcs && typeof npcs.stun === 'function' && !s.key.detained) npcs.stun(s.ent, t + this.settings.getUpTime + 1.5); } catch (er) { /* ignore */ }
		}
		const dir = this.facing(s, tmpV4).multiplyScalar(-1.2);    // falls backwards
		this.knockDown(s, dir, true);
		const tc = this.world.realismTaserCuffs;                   // sparks + crackle (RealismTaserCuffs.ts)
		try { if (tc && typeof tc.onTased === 'function') tc.onTased(s.ent, t); } catch (er) { /* effects only */ }
		return true;
	}

	public ragdoll(e: any, impulse?: any): boolean
	{
		const s = this.ensure(e);
		if (s === null) return false;
		if (s.kind === 0 && s.ent.parent !== this.world.graphicsWorld) return false;     // in a vehicle: not here
		const imp = impulse && typeof impulse.x === 'number' ? tmpV4.set(impulse.x, impulse.y || 0, impulse.z) : tmpV4.set(0, 0, 0);
		if (!this.alive(s)) s.dead = true;
		if (s.kind === 0 && s.dead && (this.settings.enabled === false || !this.rigUsable(s.ent)) && s.rag === null)
		{
			this.maybeForget(s);
			return false;          // Character.die() keeps its tipping capsule
		}
		const ok = this.knockDown(s, imp, s.rag === null || !s.rag.active);
		return ok;
	}

	public cuff(e: any, on: boolean): boolean
	{
		const s = on ? this.ensure(e) : this.get(e);
		if (s === null) return !on;
		if (on && s.dead) return false;
		s.cuffed = on === true;
		if (s.cuffed) this.stats.cuffed++;
		if (s.kind === 1)
		{
			const npcs = this.world.realismNPCs;
			try { if (npcs && typeof npcs.setDetained === 'function') npcs.setDetained(s.ent, s.cuffed); } catch (er) { /* ignore */ }
			if (s.cuffed) s.key.speed = 0;
		}
		else
		{
			s.ent.realismCuffed = s.cuffed;
			if (s.cuffed && s.ent.aimDirection !== undefined) s.ent.aimDirection = null;
		}
		if (!s.cuffed) this.maybeForget(s);
		return true;
	}

	public isCuffed(e: any): boolean { const s = this.get(e); return !!(s && s.cuffed); }

	public isDown(e: any): boolean
	{
		const s = this.get(e);
		if (s && (s.down || s.getup > 0)) return true;
		const r = this.resolve(e);
		if (r === null) return false;
		return r.kind === 0 ? r.ent.isDead === true : !r.ent.alive;
	}

	public isCompliant(e: any): boolean
	{
		const s = this.get(e);
		if (s && (s.compliant || s.cuffed || s.down || s.tased > 0)) return true;
		const r = this.resolve(e);
		if (r === null) return false;
		if (r.kind === 1) return !!(r.key.detained || r.key.stunTimer > 0);
		return r.ent.realismHandsUp === true;
	}

	/** True while this system poses the NPC body (RealismNPCs skips moving / animating it). */
	public owns(b: any): boolean
	{
		if (!b || !b.agent) return false;
		const s = this.byKey.get(b.agent);
		return !!(s && s.ent === b && (s.down || s.getup > 0));
	}

	// -----------------------------------------------------------------------
	// knock down / ragdoll build
	// -----------------------------------------------------------------------

	private facing(s: Status, out: THREE.Vector3): THREE.Vector3
	{
		const root: THREE.Object3D = s.kind === 0 ? s.ent : s.ent.root;
		if (s.kind === 0 && s.ent.orientation) out.set(s.ent.orientation.x, 0, s.ent.orientation.z);
		else out.set(Math.sin(root.rotation.y), 0, Math.cos(root.rotation.y));
		if (out.lengthSq() < 1e-6) out.set(0, 0, 1);
		return out.normalize();
	}

	private knockDown(s: Status, impulse: THREE.Vector3, rebuild: boolean): boolean
	{
		if (!s.down && s.getup <= 0)
		{
			const r0 = this.rootOf(s);
			s.feetOff = s.kind === 0 ? Math.max(0, Math.min(3, r0.position.y - this.groundY(r0.position.x, r0.position.z, r0.position.y))) : 0;
		}
		s.down = true;
		s.downT = 0;
		s.getup = 0;
		if (s.kind === 0) this.disableCharacter(s.ent);
		else if (s.ent.body)
		{
			// the NPC's own collider would hold the limbs up
			try { this.world.physicsWorld.remove(s.ent.body); } catch (er) { /* ignore */ }
		}
		if (this.settings.enabled === false) { s.rag = null; return true; }
		if (s.rag !== null && s.rag.active && !rebuild) { this.push(s.rag, impulse); return true; }
		if (s.rag !== null) this.freeRag(s.rag);
		s.rag = this.build(s, impulse);
		return true;
	}

	private disableCharacter(ch: any): void
	{
		try
		{
			ch.aimDirection = null;
			if (typeof ch.resetControls === 'function') ch.resetControls();
			if (ch.physicsEnabled !== false && !ch.isDead) ch.setPhysicsEnabled(false);
			else if (ch.isDead) { try { this.world.physicsWorld.remove(ch.characterCapsule.body); } catch (er) { /* ignore */ } (ch as any).physicsEnabled = false; }
			if (!ch.isDead) ch.setState(downedState(ch));
			if (typeof ch.setAnimation === 'function') ch.setAnimation('idle', 0.1);
		}
		catch (er) { console.warn('[Realism] status: could not disable the character', er); }
	}

	private rigUsable(obj: any): boolean
	{
		const rig = findRig(obj);
		return !!(rig && rig.hips && rig.thighL && rig.thighR);
	}

	private rootOf(s: Status): THREE.Object3D { return s.kind === 0 ? s.ent : s.ent.root; }

	private build(s: Status, impulse: THREE.Vector3): Ragdoll
	{
		const root = this.rootOf(s);
		const rig: Rig = findRig(s.kind === 0 ? s.ent : root);
		if (!rig || !rig.hips || !(rig.thighL && rig.thighR)) return null;
		const pw: any = this.world.physicsWorld;
		if (!pw) return null;
		root.updateMatrixWorld(true);
		const body0 = rig.spine || rig.chest;
		const upTop = rig.neck || rig.head;
		worldPos(rig.hips, tmpV);
		const u = Math.max(0.2, (rig.head ? tmpV.distanceTo(worldPos(rig.head, tmpV2)) / 0.62 : tmpV.distanceTo(worldPos(rig.upperArmR, tmpV2)) / 0.5));
		const defs: any[] = [
			// bone, end bone, parent index, radius (u), mass, cone angle, twist
			[rig.hips, body0 || upTop, -1, 0.14, 12, 0, 0],
			[body0, upTop, 0, 0.15, 14, 0.45, 0.3],
			[rig.head, null, 1, 0.1, 4, 0.7, 0.6],
			[rig.upperArmL, rig.lowerArmL, 1, 0.055, 2.5, 1.5, 0.6],
			[rig.lowerArmL, rig.handL, 3, 0.045, 1.8, 1.4, 0.3],
			[rig.upperArmR, rig.lowerArmR, 1, 0.055, 2.5, 1.5, 0.6],
			[rig.lowerArmR, rig.handR, 5, 0.045, 1.8, 1.4, 0.3],
			[rig.thighL, rig.shinL, 0, 0.075, 7, 1.1, 0.3],
			[rig.shinL, rig.footL, 7, 0.06, 4, 1.3, 0.2],
			[rig.thighR, rig.shinR, 0, 0.075, 7, 1.1, 0.3],
			[rig.shinR, rig.footR, 9, 0.06, 4, 1.3, 0.2],
		];
		// start velocity: the character's own movement, plus the push
		const v0 = tmpV3.set(0, 0, 0);
		if (s.kind === 0 && s.ent.characterCapsule) { const bv = s.ent.characterCapsule.body.velocity; v0.set(bv.x, Math.max(-3, Math.min(3, bv.y)), bv.z); }
		else if (s.kind === 1) { const a = s.key; v0.set(a.hx * a.speed, 0, a.hz * a.speed); }
		const rag: Ragdoll = { parts: [], joints: [], active: true, age: 0, still: 0, u: u, hipsStart: new THREE.Vector3(), lims: [], selfColl: 0 };
		// facing, for which way knees and elbows bend
		const fwd = new THREE.Vector3(0, 0, 1);
		try
		{
			if (s.kind === 0 && s.ent.orientation) fwd.copy(s.ent.orientation);
			else if (s.ent.root && s.ent.root.getWorldDirection) s.ent.root.getWorldDirection(fwd);
			fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1); fwd.normalize();
		}
		catch (er) { fwd.set(0, 0, 1); }
		const idx: number[] = [];
		const P0 = new THREE.Vector3(), P1 = new THREE.Vector3(), dir = new THREE.Vector3(), bq = new THREE.Quaternion();
		for (let i = 0; i < defs.length; i++)
		{
			const d = defs[i];
			const bone: THREE.Object3D = d[0];
			let parent = d[2];
			while (parent >= 0 && idx[parent] === undefined) parent = defs[parent][2];
			if (!bone) { idx.push(undefined); continue; }
			worldPos(bone, P0);
			if (d[1]) worldPos(d[1], P1);
			else if (parent >= 0)
			{
				const pb = rag.parts[idx[parent]];
				worldPos(pb.bone, P1);
				P1.subVectors(P0, P1).normalize().multiplyScalar(0.24 * u).add(P0);
				if (i === 2) P1.copy(P0).addScaledVector(Y, 0.24 * u);      // head: straight up from the neck
				else if (i === 4 || i === 6 || i === 8 || i === 10)
				{
					// no hand / foot bone: as long as the parent limb
					const pl = P0.distanceTo(worldPos(pb.bone, tmpV2));
					P1.subVectors(P0, tmpV2).normalize().multiplyScalar(pl).add(P0);
				}
			}
			else P1.copy(P0).addScaledVector(Y, 0.2 * u);
			let len = P0.distanceTo(P1);
			if (len < 1e-4) { P1.copy(P0).addScaledVector(Y, 0.1 * u); len = 0.1 * u; }
			dir.subVectors(P1, P0).multiplyScalar(1 / len);
			const r = d[3] * u;
			len = Math.max(len, r * 2);
			// body rotation: the bone's own rotation, turned so its +Y runs along the limb
			worldQuat(bone, bq);
			tmpV2.copy(Y).applyQuaternion(bq);
			tmpQ.setFromUnitVectors(tmpV2, dir);
			const bodyQ = tmpQ2.copy(tmpQ).multiply(bq);
			const body = new CANNON.Body({ mass: d[4] });
			const wide = i === 0 ? 1.25 : (i === 1 ? 1.3 : 1);
			body.addShape(new CANNON.Box(new CANNON.Vec3(r * wide, len / 2, r * (i <= 1 ? 0.75 : 1))));
			tmpV.copy(P0).addScaledVector(dir, len / 2);
			body.position.set(tmpV.x, tmpV.y, tmpV.z);
			body.quaternion.set(bodyQ.x, bodyQ.y, bodyQ.z, bodyQ.w);
			body.velocity.set(v0.x, v0.y, v0.z);
			body.linearDamping = 0.08;
			body.angularDamping = 0.6;
			// v73: every limb part (upper arms, forearms, thighs, shins) is gated: legs no longer pass through each other
			// and arms no longer sink into the chest / pelvis once they are clear of them
			const limb = i >= 3;
			body.collisionFilterGroup = limb ? RAG_LIMB : RAG_GROUP;
			// the rest of the body accepts forearms / shins; those only switch theirs on once clear of it (see selfCollide)
			body.collisionFilterMask = limb ? 1 : (1 | RAG_LIMB);
			body.allowSleep = false;
			(body as any).realismRagdoll = true;
			const off = new THREE.Quaternion().copy(bodyQ).inverse().multiply(bq);
			const posOff = new CANNON.Vec3();
			body.pointToLocalFrame(cv.set(P0.x, P0.y, P0.z), posOff);
			const part: Part = { bone: bone, body: body, off: off, posOff: posOff, mass: d[4], startQ: new THREE.Quaternion(), rad: r * wide, half: len / 2 };
			idx.push(rag.parts.length);
			rag.parts.push(part);
			if (parent >= 0)
			{
				const pb = rag.parts[idx[parent]].body;
				const pivotA = new CANNON.Vec3(), pivotB = new CANNON.Vec3(), axisA = new CANNON.Vec3();
				pb.pointToLocalFrame(cv.set(P0.x, P0.y, P0.z), pivotA);
				body.pointToLocalFrame(cv.set(P0.x, P0.y, P0.z), pivotB);
				(pb as any).vectorToLocalFrame(cv2.set(dir.x, dir.y, dir.z), axisA);
				let j: any = null;
				const C: any = CANNON as any;
				try
				{
					// ConeTwist keeps a ragdoll twitching forever in Sketchbook's cannon (headless test: never settles); point joints
					// settle in about 1.5 s. ragdoll.coneJoints: true brings the cone limits back.
					if (C.ConeTwistConstraint && this.settings.coneJoints === true) j = new C.ConeTwistConstraint(pb, body, { pivotA: pivotA, pivotB: pivotB, axisA: axisA, axisB: new CANNON.Vec3(0, 1, 0),
						angle: d[5], twistAngle: d[6], maxForce: 1e6, collideConnected: false });
				}
				catch (er) { j = null; }
				if (j === null && C.PointToPointConstraint) j = new C.PointToPointConstraint(pb, pivotA, body, pivotB, 1e6);
				if (j !== null)
				{
					j.collideConnected = false;
					rag.joints.push(j);
				}
				// v58 angle limit
				const L = LIMITS[i];
				if (L && L[0] > 0)
				{
					const qa = new THREE.Quaternion(pb.quaternion.x, pb.quaternion.y, pb.quaternion.z, pb.quaternion.w);
					const qb = new THREE.Quaternion(bodyQ.x, bodyQ.y, bodyQ.z, bodyQ.w);
					const rest = qa.clone().inverse().multiply(qb);
					let hinge: THREE.Vector3 = null;
					if (L[2] > 0)
					{
						// rotating the limb direction d about a = d x w moves it toward w: w = forward (elbow) / back (knee)
						const w = tmpV4.copy(fwd).multiplyScalar(L[2] === 1 ? 1 : -1);
						hinge = new THREE.Vector3().crossVectors(dir, w);
						if (hinge.lengthSq() < 1e-6) hinge = null;
						else hinge.normalize().applyQuaternion(qb.clone().inverse());
					}
					rag.lims.push({ a: pb, b: body, rest: rest, swing: (hinge !== null || L[2] === 0) ? L[0] : 1.2, twist: L[1], hinge: hinge, hMin: -0.1, hMax: 2.4 });
				}
			}
		}
		if (rag.parts.length < 3) return null;
		for (let i = 0; i < rag.parts.length; i++) pw.addBody(rag.parts[i].body);
		for (let i = 0; i < rag.joints.length; i++) pw.addConstraint(rag.joints[i]);
		this.push(rag, impulse);
		// keep the number of simulated ragdolls bounded
		this.active.push(rag);
		const max = Math.max(1, Math.floor(Number(this.settings.maxActive) || 4));
		while (this.active.length > max) this.freeze(this.active[0]);
		this.stats.ragdolls++;
		return rag;
	}

	/** v58: clamps every active ragdoll's joints (swing / twist, knees and elbows one way). Runs after each physics
	 *  sub-step; allocation-free. At most maxActive (4) ragdolls x 10 joints. */
	private limitJoints(): void
	{
		for (let r = 0; r < this.active.length; r++)
		{
			const rag = this.active[r];
			if (!rag.active || !rag.lims) continue;
			for (let i = 0; i < rag.lims.length; i++)
			{
				const L = rag.lims[i];
				const a = L.a, b = L.b;
				lqA.set(a.quaternion.x, a.quaternion.y, a.quaternion.z, a.quaternion.w);
				lqB.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
				// deviation from the rest pose, in the child's rest frame
				lqD.copy(L.rest).conjugate().multiply(lqC.copy(lqA).conjugate()).multiply(lqB);
				if (lqD.w < 0) lqD.set(-lqD.x, -lqD.y, -lqD.z, -lqD.w);
				// twist about the limb axis (+Y), swing = the rest
				const tl = Math.sqrt(lqD.y * lqD.y + lqD.w * lqD.w);
				if (tl < 1e-6) lqT.set(0, 0, 0, 1); else lqT.set(0, lqD.y / tl, 0, lqD.w / tl);
				lqS.copy(lqD).multiply(lqC.copy(lqT).conjugate());
				let tw = 2 * Math.atan2(lqT.y, lqT.w);
				if (tw > Math.PI) tw -= 2 * Math.PI; else if (tw < -Math.PI) tw += 2 * Math.PI;
				let changed = false;
				if (tw > L.twist) { tw = L.twist; changed = true; } else if (tw < -L.twist) { tw = -L.twist; changed = true; }
				const vl = Math.sqrt(lqS.x * lqS.x + lqS.y * lqS.y + lqS.z * lqS.z);
				let sa = 2 * Math.atan2(vl, lqS.w);
				if (vl > 1e-6) lAx.set(lqS.x / vl, lqS.y / vl, lqS.z / vl); else { lAx.set(1, 0, 0); sa = 0; }
				if (L.hinge !== null)
				{
					// rotation vector = hinge part (bend) + sideways part
					lV.copy(lAx).multiplyScalar(sa);
					let bend = lV.dot(L.hinge);
					lV.addScaledVector(L.hinge, -bend);
					let side = lV.length();
					if (bend < L.hMin) { bend = L.hMin; changed = true; } else if (bend > L.hMax) { bend = L.hMax; changed = true; }
					if (side > L.swing) { lV.multiplyScalar(L.swing / side); side = L.swing; changed = true; }
					if (changed)
					{
						lV.addScaledVector(L.hinge, bend);
						sa = lV.length();
						if (sa > 1e-6) lAx.copy(lV).multiplyScalar(1 / sa); else sa = 0;
					}
				}
				else if (sa > L.swing) { sa = L.swing; changed = true; }
				if (!changed) continue;
				lqS.setFromAxisAngle(lAx, sa);
				lqT.set(0, Math.sin(tw / 2), 0, Math.cos(tw / 2));
				lqD.copy(lqS).multiply(lqT);
				lqB.copy(lqA).multiply(L.rest).multiply(lqD).normalize();
				b.quaternion.set(lqB.x, lqB.y, lqB.z, lqB.w);
				// take out most of the spin that pushed past the limit
				const aw = a.angularVelocity, bw = b.angularVelocity;
				bw.x = aw.x + (bw.x - aw.x) * 0.4; bw.y = aw.y + (bw.y - aw.y) * 0.4; bw.z = aw.z + (bw.z - aw.z) * 0.4;
			}
		}
	}

	/** v58: forearms and shins start colliding with the rest of the body (pelvis, chest, thighs, upper arms, and each
	 *  other) once they are clear of it: never at spawn, where overlapping boxes would explode the ragdoll. A body
	 *  never collides with the bone it hangs from (collideConnected: false). */
	/** v76: a dismembered bone (and every part below it) stops colliding, so the invisible limb can't prop the body up. */
	public cut(bone: THREE.Object3D): boolean
	{
		if (!bone) return false;
		let any = false;
		for (let r = 0; r < this.active.length; r++)
		{
			const parts = this.active[r].parts;
			for (let i = 0; i < parts.length; i++)
			{
				let o: THREE.Object3D = parts[i].bone, under = false;
				while (o) { if (o === bone) { under = true; break; } o = o.parent; }
				if (!under) continue;
				const b: any = parts[i].body;
				b.collisionFilterMask = 0;
				b.collisionResponse = false;
				any = true;
			}
		}
		return any;
	}

	private selfCollide(rag: Ragdoll): void
	{
		if (rag.selfColl !== 0 || rag.age < 0.12 || rag.parts.length < 2) return;
		const parts = rag.parts;
		for (let i = 0; i < parts.length; i++) { const b: any = parts[i].body; if (b.aabbNeedsUpdate) b.computeAABB(); }
		let pending = 0;
		const late = rag.age > 2;
		for (let i = 2; i < parts.length; i++)
		{
			const b: any = parts[i].body;
			if (b.collisionFilterGroup !== RAG_LIMB || b.collisionFilterMask !== 1) continue;
			let clear = true;
			for (let k = 0; k < parts.length && clear; k++)
			{
				if (k === i) continue;
				const o: any = parts[k].body;
				if (this.joined(rag, b, o)) continue;
				// v73: AABBs first (cheap), then the real capsule test (AABBs of limbs side by side always overlap)
				if (b.aabb.overlaps(o.aabb) && this.capsOverlap(parts[i], parts[k])) clear = false;
			}
			if (!clear && !late) { pending++; continue; }
			// late (2 s) and still touching: only the torso, never a box it is stuck in
			b.collisionFilterMask = clear ? (1 | RAG_GROUP | RAG_LIMB) : 1;
		}
		if (pending === 0) rag.selfColl = 1;
	}

	/** v73: true when two parts' capsules (axis = body +Y, radius = box half width) overlap. Allocation-free. */
	private capsOverlap(pa: Part, pb: Part): boolean
	{
		const A: any = pa.body, B: any = pb.body;
		A.quaternion.vmult(cv.set(0, 1, 0), cv2);
		const ha = Math.max(0, pa.half - pa.rad);
		capA0.set(A.position.x - cv2.x * ha, A.position.y - cv2.y * ha, A.position.z - cv2.z * ha);
		capA1.set(A.position.x + cv2.x * ha, A.position.y + cv2.y * ha, A.position.z + cv2.z * ha);
		B.quaternion.vmult(cv.set(0, 1, 0), cv2);
		const hb = Math.max(0, pb.half - pb.rad);
		capB0.set(B.position.x - cv2.x * hb, B.position.y - cv2.y * hb, B.position.z - cv2.z * hb);
		capB1.set(B.position.x + cv2.x * hb, B.position.y + cv2.y * hb, B.position.z + cv2.z * hb);
		const lim = (pa.rad + pb.rad) * 0.92;
		return segSegDist(capA0, capA1, capB0, capB1) < lim;
	}

	/** True when a joint connects bodies a and b (they never collide). */
	private joined(rag: Ragdoll, a: any, b: any): boolean
	{
		for (let i = 0; i < rag.joints.length; i++)
		{
			const j = rag.joints[i];
			if ((j.bodyA === a && j.bodyB === b) || (j.bodyA === b && j.bodyB === a)) return true;
		}
		return false;
	}

	private push(rag: Ragdoll, imp: THREE.Vector3): void
	{
		if (!rag || !imp || imp.lengthSq() < 1e-8) return;
		for (let i = 0; i < rag.parts.length && i < 3; i++)
		{
			const b = rag.parts[i].body;
			const k = i === 1 ? 1.2 : (i === 2 ? 1.4 : 0.8);
			b.velocity.x += imp.x * k; b.velocity.y += imp.y * k; b.velocity.z += imp.z * k;
		}
	}

	/** Takes the bodies out of the physics world; the pose stays where it is. */
	private freeze(rag: Ragdoll): void
	{
		if (!rag || !rag.active) return;
		const pw: any = this.world.physicsWorld;
		for (let i = 0; i < rag.joints.length; i++) { try { pw.removeConstraint(rag.joints[i]); } catch (er) { /* ignore */ } }
		for (let i = 0; i < rag.parts.length; i++)
		{
			const b = rag.parts[i].body;
			try { pw.remove(b); } catch (er) { /* ignore */ }
			b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
		}
		rag.active = false;
		const k = this.active.indexOf(rag);
		if (k >= 0) this.active.splice(k, 1);
	}

	private freeRag(rag: Ragdoll): void { this.freeze(rag); }

	// -----------------------------------------------------------------------
	// per frame
	// -----------------------------------------------------------------------

	private preUpdate(): void
	{
		for (let i = 0; i < this.list.length; i++)
		{
			const s = this.list[i];
			if (s.kind !== 0) continue;
			const acts = s.ent.actions;
			if (!acts) continue;
			if (s.cuffed && acts.run) { acts.run.isPressed = false; acts.run.justPressed = false; }
			if (s.down || s.getup > 0)
			{
				for (const a in acts) if (acts.hasOwnProperty(a)) { acts[a].isPressed = false; acts[a].justPressed = false; }
			}
		}
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const paused = this.world.realismPaused === true;
		const dt = paused ? 0 : Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));
		let nActive = 0, nFrozen = 0;
		for (let i = this.list.length - 1; i >= 0; i--)
		{
			const s = this.list[i];
			if (!this.validate(s)) continue;
			if (s.rag) { if (s.rag.active) nActive++; else nFrozen++; }
			if (s.down || s.getup > 0) this.stepDown(s, dt);
			if (s.cuffed && !s.down && s.getup <= 0) this.cuffPose(s, 1);
		}
		this.stats.active = nActive;
		this.stats.frozen = nFrozen;
	}

	/** Drops records that no longer point at a live entity. Returns false when `s` was dropped. */
	private validate(s: Status): boolean
	{
		if (s.kind === 1)
		{
			const b = s.ent;
			if (!b || b.agent !== s.key || !b.root.visible) { this.drop(s); return false; }
			if (!b.alive) s.dead = true;
			return true;
		}
		const ch = s.ent;
		if (!ch.parent) { this.drop(s); return false; }          // removed (scenario restart)
		if (s.dead && !ch.isDead)
		{
			// revived (Shift+R / respawn): stand up at once
			s.dead = false;
			this.standUp(s);
			this.maybeForget(s);
			return this.byKey.get(s.key) === s;
		}
		if (ch.isDead) s.dead = true;
		return true;
	}

	private stepDown(s: Status, dt: number): void
	{
		const rag = s.rag;
		s.downT += dt;
		if (s.getup > 0)
		{
			s.getup = Math.max(0, s.getup - dt);
			this.applyGetUp(s, 1 - s.getup / Math.max(0.05, Number(this.settings.getUpTime) || 0.9));
			if (s.getup <= 0) this.finishGetUp(s);
			return;
		}
		if (rag !== null)
		{
			rag.age += dt;
			if (rag.active && dt > 0)
			{
				this.selfCollide(rag);
				// settle check (and electric shaking while tased)
				let maxV = 0;
				for (let i = 0; i < rag.parts.length; i++)
				{
					const b = rag.parts[i].body;
					const v = b.velocity.x * b.velocity.x + b.velocity.y * b.velocity.y + b.velocity.z * b.velocity.z;
					if (v > maxV) maxV = v;
				}
				if (s.tased > 0) this.shakeBodies(s, dt);
				else
				{
					rag.still = maxV < 0.09 * rag.u ? rag.still + dt : 0;
					if ((rag.still > 0.5 && rag.age > 1.2) || rag.age > (Number(this.settings.maxTime) || 6)) this.freeze(rag);
				}
			}
			this.applyRag(s);
			if (s.tased > 0 && !rag.active) this.shakeBones(s);
		}
		else this.fallbackLie(s, dt);

		if (s.tased > 0)
		{
			s.tased = s.tased - dt > 1e-4 ? s.tased - dt : 0;     // (float steps: 420 x 1/60 must end at 7 s, not one frame late)
			if (s.tased <= 0 && !s.dead) this.beginGetUp(s);
			return;
		}
		// knocked down (not tased, alive): up again once settled
		if (!s.dead && (rag === null || !rag.active) && s.downT > (Number(this.settings.knockdownTime) || 2.5)) this.beginGetUp(s);
	}

	private shakeBodies(s: Status, dt: number): void
	{
		const rag = s.rag;
		const k = Math.max(0, Number(this.settings.shake) || 1);
		s.shakeAcc += dt;
		if (s.shakeAcc < 0.045) return;
		s.shakeAcc = 0;
		for (let i = 0; i < rag.parts.length; i++)
		{
			const b = rag.parts[i].body;
			const m = (i < 2 ? 0.5 : 1.1) * k * rag.u;
			b.velocity.x += (Math.random() - 0.5) * m;
			b.velocity.y += (Math.random() - 0.2) * m * 0.6;
			b.velocity.z += (Math.random() - 0.5) * m;
			b.angularVelocity.x += (Math.random() - 0.5) * 6 * k;
			b.angularVelocity.z += (Math.random() - 0.5) * 6 * k;
		}
		rag.still = 0;
	}

	/** Small random bone twitches on top of a frozen pose (taser shaking without physics). */
	private shakeBones(s: Status): void
	{
		const k = 0.12 * Math.max(0, Number(this.settings.shake) || 1);
		const parts = s.rag.parts;
		for (let i = 1; i < parts.length; i++)
		{
			tmpE.set((Math.random() - 0.5) * k, (Math.random() - 0.5) * k, (Math.random() - 0.5) * k);
			tmpQ.setFromEuler(tmpE);
			parts[i].bone.quaternion.multiply(tmpQ);
			parts[i].bone.updateMatrixWorld(true);
		}
	}

	/** Poses the bones from the ragdoll bodies; keeps the root (camera, NPC agent) at the pelvis. */
	private applyRag(s: Status): void
	{
		const rag = s.rag;
		const root = this.rootOf(s);
		const pel = rag.parts[0].body;
		// root follows the pelvis on the ground
		const gy = this.groundY(pel.position.x, pel.position.z, root.position.y);
		root.position.set(pel.position.x, Math.min(pel.position.y, gy + 0.05) + s.feetOff, pel.position.z);
		if (s.kind === 0)
		{
			const cb = s.ent.characterCapsule ? s.ent.characterCapsule.body : null;
			if (cb) { cb.position.set(root.position.x, root.position.y, root.position.z); cb.interpolatedPosition.copy(cb.position); cb.velocity.set(0, 0, 0); }
		}
		else { const a = s.key; a.x = root.position.x; a.z = root.position.z; a.y = root.position.y; }
		root.updateMatrixWorld(true);
		for (let i = 0; i < rag.parts.length; i++)
		{
			const p = rag.parts[i];
			const b = p.body;
			tmpQ.set(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w).multiply(p.off);
			if (i === 0 && p.bone.parent)
			{
				b.quaternion.vmult(p.posOff, cv); cv.vadd(b.position, cv);   // not pointToWorldFrame: Sketchbook's cannon uses the interpolated pose there (zero on a new body)
				tmpV.set(cv.x, cv.y, cv.z);
				freshWorld(p.bone.parent);
				p.bone.parent.worldToLocal(tmpV);
				p.bone.position.copy(tmpV);
			}
			setWorldQuat(p.bone, tmpQ, 1);
		}
	}

	private groundY(x: number, z: number, fallback: number): number
	{
		try { const h = this.ctx.data.heightAt(x, z); if (typeof h === 'number' && isFinite(h)) return h; } catch (er) { /* ignore */ }
		return fallback;
	}

	/** No bones (stand-in model): tip the whole model over. */
	private fallbackLie(s: Status, dt: number): void
	{
		s.tilt = Math.min(1, s.tilt + dt / 0.45);
		const t: THREE.Object3D = s.kind === 0 ? s.ent.tiltContainer : s.ent.tilt;
		if (!t) return;
		t.rotation.x = -(Math.PI / 2) * s.tilt * s.tilt;
		if (s.tased > 0) t.rotation.z = (Math.random() - 0.5) * 0.08;
	}

	private beginGetUp(s: Status): void
	{
		const rag = s.rag;
		const root = this.rootOf(s);
		if (rag !== null)
		{
			this.freeze(rag);
			// face the way the body lies (head end), so standing up turns naturally
			const pel = rag.parts[0].body.position, top = rag.parts[1] ? rag.parts[1].body.position : pel;
			tmpV.set(top.x - pel.x, 0, top.z - pel.z);
			// remember the lying pose in world space (blend start)
			for (let i = 0; i < rag.parts.length; i++) worldQuat(rag.parts[i].bone, rag.parts[i].startQ);
			worldPos(rag.parts[0].bone, rag.hipsStart);
			if (tmpV.lengthSq() > 1e-6)
			{
				tmpV.normalize();
				if (s.kind === 0 && typeof s.ent.setOrientation === 'function') s.ent.setOrientation(tmpV, true);
				root.rotation.set(0, Math.atan2(tmpV.x, tmpV.z), 0);
				if (s.kind === 1) { s.key.hx = tmpV.x; s.key.hz = tmpV.z; }
			}
			root.position.y = this.groundY(root.position.x, root.position.z, root.position.y) + s.feetOff;
		}
		s.down = false;
		s.getup = Math.max(0.05, Number(this.settings.getUpTime) || 0.9);
		if (s.kind === 0)
		{
			s.ent.setPosition(root.position.x, root.position.y, root.position.z);
			if (typeof s.ent.setAnimation === 'function') s.ent.setAnimation('idle', 0.05);
		}
	}

	/** Blends from the lying pose to the animation pose (t 0..1). */
	private applyGetUp(s: Status, t: number): void
	{
		const rag = s.rag;
		if (rag === null)
		{
			const tl: THREE.Object3D = s.kind === 0 ? s.ent.tiltContainer : s.ent.tilt;
			if (tl) { tl.rotation.x = -(Math.PI / 2) * (1 - t) * (1 - t); tl.rotation.z = 0; }
			return;
		}
		const k = 1 - t * t * (3 - 2 * t);                 // 1 = lying pose, 0 = animation
		const root = this.rootOf(s);
		root.updateMatrixWorld(true);
		const hips = rag.parts[0].bone;
		if (hips.parent)
		{
			worldPos(hips, tmpV);
			tmpV.lerp(rag.hipsStart, k);
			hips.parent.worldToLocal(tmpV);
			hips.position.copy(tmpV);
		}
		for (let i = 0; i < rag.parts.length; i++)
		{
			const p = rag.parts[i];
			p.bone.updateMatrixWorld(true);
			worldQuat(p.bone, tmpQ);
			tmpQ.slerp(p.startQ, k);
			setWorldQuat(p.bone, tmpQ, 1);
		}
		if (s.cuffed) this.cuffPose(s, t);
	}

	private finishGetUp(s: Status): void
	{
		this.standUp(s);
		if (s.kind === 1 && s.key && !s.cuffed && !s.key.detained)
		{
			// up again: away from here
			const npcs = this.world.realismNPCs;
			try { if (npcs && typeof npcs.panic === 'function') npcs.panic(this.rootOf(s).position, 10); } catch (er) { /* ignore */ }
		}
		this.maybeForget(s);
	}

	/** Back to normal control (character physics on, Idle state; NPC collider handled by RealismNPCs). */
	private standUp(s: Status): void
	{
		if (s.rag) this.freeze(s.rag);
		const rig = findRig(s.kind === 0 ? s.ent : this.rootOf(s));
		if (rig && rig.hips && rig.bindPos[rig.hips.uuid]) rig.hips.position.copy(rig.bindPos[rig.hips.uuid]);
		s.rag = null;
		s.down = false; s.getup = 0; s.tased = 0; s.tilt = 0;
		const tl: THREE.Object3D = s.kind === 0 ? s.ent.tiltContainer : s.ent.tilt;
		if (tl) tl.rotation.set(0, 0, 0);
		if (s.kind === 0)
		{
			const ch = s.ent;
			if (ch.isDead) return;
			try
			{
				if (ch.physicsEnabled === false)
				{
					const p = ch.position;
					ch.setPhysicsEnabled(true);
					ch.setPosition(p.x, p.y + 0.1, p.z);
				}
				ch.setState(new Idle(ch));
			}
			catch (er) { console.warn('[Realism] status: stand up failed', er); }
		}
	}

	/** Forget a record that carries no state any more. */
	private maybeForget(s: Status): void
	{
		if (s.cuffed || s.compliant || s.down || s.getup > 0 || s.tased > 0 || (s.dead && s.rag)) return;
		this.byKey.delete(s.key);
		const i = this.list.indexOf(s);
		if (i >= 0) this.list.splice(i, 1);
	}

	private drop(s: Status): void
	{
		if (s.rag) this.freeze(s.rag);
		const rig = s.kind === 1 && s.ent ? findRig(s.ent.root) : null;
		if (rig && rig.hips && rig.bindPos[rig.hips.uuid]) rig.hips.position.copy(rig.bindPos[rig.hips.uuid]);
		s.rag = null;
		this.byKey.delete(s.key);
		const i = this.list.indexOf(s);
		if (i >= 0) this.list.splice(i, 1);
	}

	/** Hands behind the back (two bone IK to the lower back). */
	public cuffPose(s: Status, blend: number): void
	{
		const root = this.rootOf(s);
		const rig = findRig(s.kind === 0 ? s.ent : root);
		if (!rig || !rig.ok || !rig.hips || !rig.upperArmL || !rig.lowerArmL) return;
		root.updateMatrixWorld(true);
		const fwd = this.facing(s, tmpV4);
		const side = tmpV3.crossVectors(Y, fwd).normalize();      // character's left
		worldPos(rig.hips, tmpV);
		const sh = worldPos(rig.upperArmR, tmpV2).distanceTo(tmpV);
		const back = sh * 0.38, up = sh * 0.12, gap = sh * 0.05;
		cuffSide(rig.upperArmR, rig.lowerArmR, rig.handR, tmpV, fwd, side, -1, back, up, gap, sh, blend);
		cuffSide(rig.upperArmL, rig.lowerArmL, rig.handL, tmpV, fwd, side, 1, back, up, gap, sh, blend);
	}
}

const ct = new THREE.Vector3(), cp = new THREE.Vector3();

function cuffSide(upper: THREE.Object3D, lower: THREE.Object3D, hand: THREE.Object3D, hips: THREE.Vector3, fwd: THREE.Vector3,
	side: THREE.Vector3, sign: number, back: number, up: number, gap: number, sh: number, blend: number): void
{
	if (!upper || !lower) return;
	ct.copy(hips).addScaledVector(fwd, -back).addScaledVector(Y, up).addScaledVector(side, sign * gap);
	upper.updateMatrixWorld(true);
	worldPos(upper, cp);
	cp.addScaledVector(side, sign * sh * 0.5).addScaledVector(fwd, -sh * 0.6).addScaledVector(Y, -sh * 0.4);   // elbows out and back
	solveTwoBone(upper, lower, hand, ct, cp, blend);
}

/** A character state that ignores input (lying on the ground). */
function downedState(ch: any): any
{
	return {
		character: ch, timer: 0, animationLength: 0,
		canFindVehiclesToEnter: false, canEnterVehicles: false, canLeaveVehicles: false,
		realismDowned: true,
		update: (): void => { /* nothing: RealismRagdoll poses the body */ },
		onInputChange: (): void => { /* ignored while down */ },
	};
}
