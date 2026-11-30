/*
 * RealismVipDance.ts  [N]
 * -----------------------
 * GTA V style private dances in the club VIP rooms (floor 2). Behind the "Mature content (18+)" gate
 * (RealismMature.ts, Settings menu). Deliberately NON-EXPLICIT: the dancer keeps her full club outfit on
 * (RealismVipDancer's painted outfit), there is no nudity, no sexual act and no touching of the player;
 * her hands only ever go to her own hips / waist / outer thighs / hair / knees, or the pole.
 *
 *  - Gate off: nothing changes (the VIP dancer grooves and can be tipped). No offers.
 *  - Gate on: sit on the VIP couch (the normal sit flow). While seated the prompt offers
 *      [J] Lap dance ($20)   [K] Pole dance ($20)
 *    paid with the economy (card, then cash) and logged to the club ledger as income ('dances').
 *    Standing next to the dancer, the tip prompt gets an info line: "Sit on the couch for a private dance".
 *  - Lap dance (about 75 s, loosely on the club BPM): she walks over, a standing sway-and-tease routine
 *    facing you (hip sway, hands on her own hips / waist / hair), turns, lowers to sit on your lap and
 *    bounces gently (pelvis level, moderate), rises, turns back, a finishing pose, and walks back.
 *    Two-bone IK keeps her feet planted and puts her hands on her own body; simple distance constraints
 *    against a capsule proxy of the seated player keep her out of the player's body.
 *  - Pole dance (about 60 s): walk around the pole holding it, spins, a slow climb and slide with the legs
 *    hugging the pole (simplified), a lean back; looped while you watch from the couch.
 *  - Stop any time: [E] Stop dance, Backspace or Esc, or stand up / move. No refund once started
 *    (refundOnStop: true refunds it). The dancer walks back to (is put back at) her spot.
 *  - Camera: [P] a free orbit camera inside the room (RealismVipCam: drag / right stick rotate, wheel / pinch
 *    zoom, WASD / arrows pan, C presets, R reset, clamped to the room + camera collision); Esc / E / Backspace
 *    end the dance and the normal camera comes back. With clubs.vipCam.enabled false: the v41 framing (a slightly
 *    raised side view once at the start, the target lifted towards the dancer). First person is left alone. The player's seated pose stays; their hands rest on the couch (arm IK after the mixer).
 *  - One private dance at a time; the other VIP dancers keep their LOD behaviour (RealismVipDancer).
 *  - Respects realismPaused (frozen), realismUIBlocking (no keys, no offers).
 *
 * config clubs.vipDance = { price: 20, lapSeconds: 75, poleSeconds: 60, refundOnStop: false,
 *   camera: true, cameraDistance: 2.4, cameraPitch: 16, playerHands: true }
 * Shared: (world as any).realismVipDance = { start('lap' | 'pole'), stop(), active, setMature(on) }
 */

import * as THREE from 'three';
import { solveTwoBone, setWorldQuat, worldQuat, findRig, freshWorld } from './RealismBoneIK';
import { DancerRig, VipDancers, RoomSlot } from './RealismVipDancer';
import { getMature, MatureGate } from './RealismMature';
import { VipOrbitCam } from './RealismVipCam';   // [P] free orbit camera + room presets during a dance

export const VIP_DANCE_DEFAULTS = {
	price: 20,
	lapSeconds: 75,
	poleSeconds: 60,
	refundOnStop: false,
	camera: true,
	cameraDistance: 2.4,
	cameraPitch: 16,
	playerHands: true,
};

const OWNER = 'vipDance';
const STOP_OFFER = [{ key: 'E', label: 'Stop dance' }];
const TAU = Math.PI * 2;
function num(v: any, d: number): number { const n = Number(v); return isFinite(n) ? n : d; }
function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
function smooth(x: number): number { x = clamp01(x); return x * x * (3 - 2 * x); }
function smoother(x: number): number { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); }
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function angLerp(a: number, b: number, t: number): number { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return a + d * t; }
/** 1 on the beat, 0 half way between (soft). */
function pulse(beat: number): number { return 0.5 + 0.5 * Math.cos(TAU * beat); }

// ===================================================================================== poser

type Side = 1 | -1;   // 1 = her left (model +x), -1 = her right

/** World-space helpers around one DancerRig (female.glb clone). Allocation free per frame. */
export class DancePoser
{
	public rig: DancerRig;
	public restPos: { [n: string]: THREE.Vector3 } = {};
	public restWQ: { [n: string]: THREE.Quaternion } = {};   // W (model space rest rotation)
	public targets: { [k: string]: THREE.Vector3 } = { handL: new THREE.Vector3(), handR: new THREE.Vector3(), footL: new THREE.Vector3(), footR: new THREE.Vector3() };
	public handOn = { L: false, R: false };
	public feetOn = false;
	public legsIK = false;      // [P] leg IK placed the feet this frame (stepBlend may step them)
	private q = new THREE.Quaternion();
	private q2 = new THREE.Quaternion();
	private mq = new THREE.Quaternion();
	private v = new THREE.Vector3();
	private v2 = new THREE.Vector3();
	private m3 = new THREE.Matrix3();
	private up = new THREE.Vector3(0, 1, 0);

	constructor(rig: DancerRig)
	{
		this.rig = rig;
		const model = rig.model;
		rig.resetRest();
		model.updateMatrixWorld(true);
		const inv = new THREE.Matrix4().getInverse(model.matrixWorld);
		for (const n in rig.bones) if (rig.bones.hasOwnProperty(n))
		{
			const p = new THREE.Vector3().setFromMatrixPosition(rig.bones[n].b.matrixWorld).applyMatrix4(inv);
			this.restPos[n] = p;
			this.restWQ[n] = rig.bones[n].W;
		}
	}

	public bone(n: string): THREE.Bone { const r = this.rig.bones[n]; return r ? r.b : null; }

	/** Model-space -> world rotation of the model object (fresh after root.updateMatrixWorld). */
	public modelQ(out: THREE.Quaternion): THREE.Quaternion { return worldQuat(this.rig.model, out); }

	/** Local-axis vector (model axes, metres) to world. */
	public dir(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3
	{
		this.modelQ(this.mq);
		return out.set(x, y, z).applyQuaternion(this.mq);
	}

	/**
	 * A point on her own body that follows bone n: the bone's world position plus the offset (model axes,
	 * metres) turned with the bone's current rotation away from its rest rotation.
	 */
	public bodyPt(n: string, ox: number, oy: number, oz: number, out: THREE.Vector3): THREE.Vector3
	{
		const r = this.rig.bones[n];
		if (!r) return out.set(0, 0, 0);
		this.modelQ(this.mq);
		worldQuat(r.b, this.q);                                       // current
		this.q2.copy(this.mq).multiply(r.W).inverse();                // (rest world)^-1
		this.q.multiply(this.q2);                                     // delta
		out.set(ox, oy, oz).applyQuaternion(this.mq).applyQuaternion(this.q);
		return out.add(this.v2.setFromMatrixPosition(r.b.matrixWorld));
	}

	/** Hips bone offset from its rest position, in model space metres (x left, y up, z forward). */
	public hips(dx: number, dy: number, dz: number): void
	{
		const R = this.rig;
		const H = R.bones.Hips;
		if (!H) return;
		H.b.position.copy(R.hipsRest).addScaledVector(R.hipsSide, dx).addScaledVector(R.hipsDown, -dy).addScaledVector(R.hipsBack, -dz);
	}

	/** Leg IK: ankle onto `target` (world), knee towards `kneeDir` (world direction from the hip joint). */
	public leg(side: Side, target: THREE.Vector3, kneeDir: THREE.Vector3, footPitch: number, footYaw: number): void
	{
		const s = side > 0 ? 'Left' : 'Right';
		const up = this.bone(s + 'UpLeg'), lo = this.bone(s + 'Leg'), ft = this.bone(s + 'Foot');
		if (!up || !lo || !ft) return;
		this.v.setFromMatrixPosition(up.matrixWorld).add(kneeDir);
		solveTwoBone(up, lo, ft, target, this.v, 1);
		this.footFlat(s + 'Foot', footPitch, footYaw * side);
		this.legsIK = true;
	}

	/** Foot rotation in world: the rest (flat) orientation, pitched (toe down +) and turned out. */
	public footFlat(n: string, pitch: number, yaw: number): void
	{
		const r = this.rig.bones[n];
		if (!r) return;
		this.modelQ(this.mq);
		this.q.copy(this.mq).multiply(r.W);                                    // flat, facing her way
		if (pitch || yaw)
		{
			this.dir(1, 0, 0, this.v);
			this.q2.setFromAxisAngle(this.v, pitch);
			this.q.premultiply(this.q2);
			this.q2.setFromAxisAngle(this.up, yaw);
			this.q.premultiply(this.q2);
		}
		setWorldQuat(r.b, this.q, 1);
	}

	/** Arm IK: wrist onto `target` (world), elbow towards `pole` (world point). */
	public arm(side: Side, target: THREE.Vector3, pole: THREE.Vector3): void
	{
		const s = side > 0 ? 'Left' : 'Right';
		const up = this.bone(s + 'Arm'), lo = this.bone(s + 'ForeArm'), h = this.bone(s + 'Hand');
		if (!up || !lo || !h) return;
		solveTwoBone(up, lo, h, target, pole, 1);
	}

	public worldOf(n: string, out: THREE.Vector3): THREE.Vector3 { const b = this.bone(n); return b ? out.setFromMatrixPosition(b.matrixWorld) : out.set(0, 0, 0); }

	private sv = new THREE.Vector3();
	private sp = new THREE.Vector3();
	private pathKind = 0;                       // 0 ring, 1 polyline
	private pathPole: THREE.Vector3 = null;
	private pathR = 0;
	private pathTh0 = 0;
	private pathPts: THREE.Vector3[] = null;

	/** Point of the current path at arc length d (floor plane) into out; returns the heading (yaw) there. */
	private pathAt(d: number, out: THREE.Vector3): number
	{
		if (this.pathKind === 0)
		{
			const th = this.pathTh0 + d / this.pathR, p = this.pathPole;
			out.set(p.x + this.pathR * Math.sin(th), 0, p.z + this.pathR * Math.cos(th));
			return Math.atan2(Math.cos(th), -Math.sin(th));
		}
		const pts = this.pathPts;
		let acc = 0;
		for (let i = 1; i < pts.length; i++)
		{
			const A = pts[i - 1], B = pts[i], l = Math.hypot(B.x - A.x, B.z - A.z);
			if (acc + l >= d || i === pts.length - 1)
			{
				const f = l > 1e-6 ? Math.max(0, Math.min(1, (d - acc) / l)) : 0;
				out.set(A.x + (B.x - A.x) * f, 0, A.z + (B.z - A.z) * f);
				return Math.atan2(B.x - A.x, B.z - A.z);
			}
			acc += l;
		}
		out.set(pts[0].x, 0, pts[0].z);
		return 0;
	}

	/**
	 * [P] Footsteps along the current path (no foot sliding): each foot is PLANTED in the world for 60% of its cycle
	 * and swings (eased, lifted) to its next plant for the rest; plants are spaced `stride` apart along the path
	 * (clamped to 0..len, so she stops with both feet down), offset +-spread to her sides. sweep 0..1 lifts the
	 * right (outer) foot back (spins). Call after the root / hips are set and root.updateMatrixWorld.
	 */
	private stepAlong(s: number, len: number, floorY: number, stride: number, spread: number, ankle: number, yaw: number, sweep: number): number
	{
		const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;
		const L = Math.max(0.15, stride);
		let liftL = 0;
		for (let k = -1; k <= 1; k += 2)
		{
			const o = k > 0 ? 0 : 0.5;
			const c = s / L + o, n = Math.floor(c), f = c - n;
			let plant = (n + 0.25 - o) * L, next = plant + L;
			if (len > 0) { plant = Math.max(0, Math.min(len, plant)); next = Math.max(0, Math.min(len, next)); }
			let sf = plant, lift = 0, pitch = 0;
			if (f >= 0.6 && next !== plant) { const w = (f - 0.6) / 0.4, e = w * w * (3 - 2 * w); sf = plant + (next - plant) * e; lift = 0.07 * Math.sin(Math.PI * w); pitch = 0.3 * Math.sin(Math.PI * w); }
			const hd = this.pathAt(sf, this.sp);
			const tg = k > 0 ? this.targets.footL : this.targets.footR;
			tg.set(this.sp.x + Math.cos(hd) * spread * k, floorY + ankle + lift, this.sp.z - Math.sin(hd) * spread * k);
			if (k < 0 && sweep > 0)
			{
				// spins: the outer leg leaves the stepping pattern and sweeps behind her in the air, carried smoothly
				// with her body (no fast swings), back to stepping as the spin slows
				const bh = this.pathAt(s, this.sp), bx = this.sp.x, bz = this.sp.z;
				const sx = bx - Math.sin(bh) * 0.28 - Math.cos(bh) * 0.16, sz = bz - Math.cos(bh) * 0.28 + Math.sin(bh) * 0.16;
				const e = sweep * sweep * (3 - 2 * sweep);
				tg.x += (sx - tg.x) * e; tg.z += (sz - tg.z) * e; tg.y += (floorY + ankle + 0.17 - tg.y) * e;
				pitch = pitch * (1 - e) + 0.6 * e;
			}
			if (k > 0) liftL = lift;
			this.sv.set(fx + lx * 0.12 * k, -0.15, fz + lz * 0.12 * k);
			this.leg(k as Side, tg, this.sv, pitch, 0.1);
		}
		this.feetOn = true;
		return liftL;
	}

	/**
	 * [P] Feet during a pose blend: instead of letting the bone blend drag planted feet across the floor, each foot
	 * steps (lifted, eased) from where it stood (fromL / fromR, world) to the new pose's target, left first, then
	 * right (u 0..1 over the blend). Only when the new pose plants its feet.
	 */
	public stepBlend(fromL: THREE.Vector3, fromR: THREE.Vector3, u: number, yaw: number): void
	{
		if (!(this.feetOn || this.legsIK) || u >= 1) return;
		const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;
		for (let k = -1; k <= 1; k += 2)
		{
			const from = k > 0 ? fromL : fromR, tg = k > 0 ? this.targets.footL : this.targets.footR;
			const uk = k > 0 ? Math.min(1, Math.max(0, u * 2)) : Math.min(1, Math.max(0, u * 2 - 1));
			const e = uk * uk * (3 - 2 * uk);
			const d = Math.hypot(tg.x - from.x, tg.z - from.z);
			this.sp.copy(from).lerp(tg, e);
			if (d > 0.012) this.sp.y += Math.min(0.08, 0.03 + 0.25 * d) * Math.sin(Math.PI * uk);
			this.sv.set(fx + lx * 0.12 * k, -0.15, fz + lz * 0.12 * k);
			// IK the leg but keep the foot's blended rotation (no orientation pop at either end of the blend)
			const nm = k > 0 ? 'Left' : 'Right';
			const up = this.bone(nm + 'UpLeg'), lo = this.bone(nm + 'Leg'), ft = this.bone(nm + 'Foot');
			if (!up || !lo || !ft) continue;
			worldQuat(ft, this.fq);
			this.v.setFromMatrixPosition(up.matrixWorld).add(this.sv);
			solveTwoBone(up, lo, ft, this.sp, this.v, 1);
			setWorldQuat(ft, this.fq, 1);
		}
	}
	private fq = new THREE.Quaternion();

	/** [P] Footsteps round a pole: circle of radius r round `pole`, angle th0 + s / r, the pole on her LEFT. */
	public ringStep(pole: THREE.Vector3, floorY: number, r: number, th0: number, s: number, stride: number, spread: number, ankle: number, yaw: number, sweep?: number): number
	{
		this.pathKind = 0; this.pathPole = pole; this.pathR = Math.max(0.05, r); this.pathTh0 = th0;
		return this.stepAlong(s, 0, floorY, stride, spread, ankle, yaw, sweep || 0);
	}

	/** [P] Footsteps along a polyline (floor plane), s metres walked of len. */
	public pathStep(pts: THREE.Vector3[], floorY: number, s: number, len: number, stride: number, spread: number, ankle: number, yaw: number): number
	{
		this.pathKind = 1; this.pathPts = pts;
		return this.stepAlong(s, len, floorY, stride, spread, ankle, yaw, 0);
	}
}

// ===================================================================================== timeline

interface Seg { name: string; t0: number; t1: number; blend: number; fn: (t: number, d: number, dur: number) => void; a?: number; b?: number; }

interface Active
{
	kind: string;
	slot: RoomSlot;
	seat: any;
	club: any;
	t: number;
	dur: number;
	paid: number;
	segs: Seg[];
	seg: string;
	ch: any;
	// frame (room) geometry, world
	S: THREE.Vector3;       // stand point in front of the seat (facing the player)
	F: THREE.Vector3;       // feet centre while on the lap
	L: THREE.Vector3;       // lap point (hips xz)
	W: THREE.Vector3;       // waypoint between the room and the seat
	home: THREE.Vector3;    // her idle spot
	homeYaw: number;
	fwd: THREE.Vector3;     // seat facing (player -> pole), horizontal unit
	side: THREE.Vector3;    // seat left (player's left)
	seatYaw: number;
	floorY: number;
	push: number;           // lap: extra forward shift that cleared the player proxy
	camDone: boolean;
	camR: number;
	standing?: boolean;     // [O] pole tease watched standing (from the walk-up menu): no seat needed
	variant?: string;       // [O] '' | 'long' (extended lap dance) | 'encore' (private encore pole routine)
}

/** [O] Options for start(): the walk-up menu (RealismVipLove). */
export interface DanceStartOpts { standing?: boolean; slot?: RoomSlot; variant?: string; }

interface Snap { q: THREE.Quaternion[]; hp: THREE.Vector3; rp: THREE.Vector3; ry: number; }

export class VipPrivateDance
{
	/** World updatable (order 3.5: after the input manager wrote the camera target, before the camera operator). */
	public camUpd: { updateOrder: number; update: (ts: number, us?: number) => void };
	public cfg: any;
	public mature: MatureGate;
	public active: Active = null;
	public stats = { started: 0, finished: 0, stopped: 0, refused: 0, offers: 0, frames: 0, lapClear: 1, ms: 0, maxMs: 0 };
	public lastStop = '';
	public api: any;
	private core: any;
	private clubs: any;
	private vd: VipDancers;
	private posers: { rig: DancerRig; p: DancePoser }[] = [];
	private promptSig = '';
	private keyFn: (e: KeyboardEvent) => void = null;
	private tmp = new THREE.Vector3();
	private t1 = new THREE.Vector3();
	private t2 = new THREE.Vector3();
	private t3 = new THREE.Vector3();
	private t4 = new THREE.Vector3();
	private snapA: Snap = null;
	private seatRes: { seat: any; slot: RoomSlot } = null;
	private promptItems: any[] = undefined;
	private offerCache: { list: any[]; seat: any; lapOk: boolean; vl: string; vp: string; price: number } = { list: null, seat: null, lapOk: false, vl: '', vp: '', price: 0 };
	private snapFL = new THREE.Vector3();   // [P] feet before a segment blend
	private snapFR = new THREE.Vector3();
	private boneNames: string[] = [];
	private offerSeat: any = null;
	private offerSlot: RoomSlot = null;
	/** [O] RealismVipLove hooks: session start / watch time / end, and the love-unlocked variant per kind. */
	/** [P] the orbit camera (RealismVipCam) */
	public cam: VipOrbitCam = null;
	public hooks: { onStart?: (a: Active) => void; onFrame?: (dt: number, a: Active) => void; onStop?: (a: Active, reason: string) => void; variant?: (slot: RoomSlot, kind: string) => string } = {};

	constructor(core: any, clubs: any, vd: VipDancers)
	{
		this.core = core;
		this.clubs = clubs;
		this.vd = vd;
		const user = (clubs && clubs.cfg && clubs.cfg.vipDance) || {};
		const c: any = {};
		for (const k in VIP_DANCE_DEFAULTS) if (VIP_DANCE_DEFAULTS.hasOwnProperty(k)) c[k] = (VIP_DANCE_DEFAULTS as any)[k];
		for (const k in user) if (user.hasOwnProperty(k)) c[k] = user[k];
		this.cfg = c;
		const w = core.w || {};
		this.mature = getMature(w, (core.ctx && core.ctx.cfg && core.ctx.cfg.mature) || undefined);
		this.mature.onChange((on) => { if (!on && this.active) this.stop('mature off'); this.promptSig = ''; });
		if (vd) vd.offerHint = (s: RoomSlot) => (this.mature.enabled && !this.active && s.rig && s.rig.rigged) ? 'Sit on the couch for a private dance' : null;
		const self = this;
		this.api = {
			start(kind: string, opts?: DanceStartOpts): boolean { return self.start(kind, opts); },
			stop(): boolean { return self.stop('api'); },
			get active(): any { const a = self.active; return a ? { kind: a.kind, t: a.t, duration: a.dur, segment: a.seg, club: a.club && a.club.name } : null; },
			setMature(on: boolean): string { return self.mature.request(!!on); },
			get mature(): boolean { return self.mature.enabled; },
			stats: this.stats,
		};
		w.realismVipDance = this.api;
		try { this.cam = new VipOrbitCam(core, (clubs && clubs.cfg && clubs.cfg.vipCam) || undefined); } catch (e) { this.cam = null; }   // [P]
		this.api.cam = this.cam;
		this.camUpd = { updateOrder: 3.5, update: (ts: number, us?: number) => this.updateCamera(us !== undefined ? us : ts) };
		try { if (typeof w.registerUpdatable === 'function') w.registerUpdatable(this.camUpd); } catch (e) { /* headless */ }
		this.bind();
	}

	// ------------------------------------------------------------------ seat / offer

	private ix(): any { const w = this.core.w; return w ? w.realismInteractions : null; }

	/** The VIP couch anchor the player sits on, and the room slot it belongs to. */
	public seated(): { seat: any; slot: RoomSlot }
	{
		const ix = this.ix();
		const s = ix && ix.active;
		if (!s || s.phase !== 'idle' || !s.a || s.a.name !== 'couch' || s.kind !== 'seat') return null;
		const a = s.a;
		if (!this.vd) return null;
		const slots = this.vd.slots;
		for (let i = 0; i < slots.length; i++)
		{
			const sl = slots[i], c = sl.room.couch;
			if (Math.abs(a.y - sl.room.pole.y) > 0.5) continue;
			if ((a.px - c.x) * (a.px - c.x) + (a.pz - c.z) * (a.pz - c.z) < 1.4 * 1.4)
			{
				// [P] cached per seat (called every frame: no per-frame allocation)
				if (!this.seatRes || this.seatRes.seat !== a || this.seatRes.slot !== sl) this.seatRes = { seat: a, slot: sl };
				return this.seatRes;
			}
		}
		return null;
	}

	private blocked(): boolean { const w = this.core.w || {}; return !!(w.realismPaused || w.realismUIBlocking); }

	private promptActive(): boolean
	{
		const p = this.core.w && this.core.w.realismPrompt;
		if (p && typeof p.isActive === 'function') return p.isActive(OWNER) === true;
		return true;
	}

	private setPrompt(items: any[]): void
	{
		if (items === this.promptItems && this.promptSig !== '') return;   // [P] same cached offer list: nothing to do
		this.promptItems = items;
		let sig = '';
		if (items) for (let i = 0; i < items.length; i++) sig += items[i].key + items[i].label + '|';
		if (sig === this.promptSig) return;
		this.promptSig = sig;
		const p = this.core.w && this.core.w.realismPrompt;
		if (p && typeof p.set === 'function') { try { p.set(OWNER, items && items.length ? items : null, { priority: 2 }); } catch (e) { /* ignore */ } }
	}

	/** The seated offers, or null. Public for tests. */
	public offers(): any[]
	{
		this.offerSeat = null; this.offerSlot = null;
		if (this.active) return STOP_OFFER;
		if (!this.mature.enabled || this.blocked()) return null;
		const st = this.seated();
		if (!st || !st.slot.root || !st.slot.rig || !st.slot.rig.rigged) return null;
		this.offerSeat = st.seat; this.offerSlot = st.slot;
		const price = Math.max(0, Math.round(num(this.cfg.price, 20)));
		const lapOk = VipPrivateDance.lapSeatOk(st.slot, st.seat);
		const vl = this.variantOf(st.slot, 'lap'), vp = this.variantOf(st.slot, 'pole');
		const C = this.offerCache;   // [P] rebuilt only when something it shows changed (no per-frame allocation)
		if (C.list && C.seat === st.seat && C.lapOk === lapOk && C.vl === vl && C.vp === vp && C.price === price) return C.list;
		const pr = '$' + price;
		C.seat = st.seat; C.lapOk = lapOk; C.vl = vl; C.vp = vp; C.price = price;
		return C.list = [lapOk ? { key: 'J', label: (vl === 'long' ? 'Extended lap dance (' : 'Lap dance (') + pr + ')' } : { key: '', label: 'Lap dance: sit at an end of the couch' }, { key: 'K', label: (vp === 'encore' ? 'Private encore pole dance (' : 'Pole dance (') + pr + ')' }];
	}

	/** [O] '' or the unlocked variant ('long' lap / 'encore' pole) for that dancer. */
	public variantOf(slot: RoomSlot, kind: string): string
	{
		try { return (this.hooks.variant && this.hooks.variant(slot, kind)) || ''; } catch (e) { return ''; }
	}

	/** [O] A seat-like frame for a dance watched standing: the couch centre facing the pole. */
	public static standSeat(slot: RoomSlot): any
	{
		const c = slot.room.couch, p = slot.room.pole;
		return { px: c.x, pz: c.z, y: p.y, top: p.y + 0.45, yaw: Math.atan2(p.x - c.x, p.z - c.z), name: 'stand', virtual: true };
	}

	// ------------------------------------------------------------------ input

	private bind(): void
	{
		try
		{
			if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
			this.keyFn = (e: KeyboardEvent) => { this.onKey(e); };
			window.addEventListener('keydown', this.keyFn, true);
		}
		catch (e) { /* headless */ }
	}

	/** Key handling (public for tests): e = { code, repeat?, preventDefault?, stopImmediatePropagation? }. */
	public onKey(e: any): boolean
	{
		if (!e || e.repeat) return false;
		const t: any = e.target;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return false;
		if (this.blocked()) return false;
		const code = e.code || '';
		const eat = () => { try { if (e.preventDefault) e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); else if (e.stopPropagation) e.stopPropagation(); } catch (x) { /* ignore */ } };
		if (this.active)
		{
			if (code === 'Backspace' || code === 'Escape' || (code === 'KeyE' && this.promptActive())) { eat(); this.stop('key'); return true; }
			return false;
		}
		if (code !== 'KeyJ' && code !== 'KeyK') return false;
		const it = this.offers();
		if (!it || !this.promptActive()) return false;
		eat();
		this.start(code === 'KeyJ' ? 'lap' : 'pole');
		return true;
	}

	// ------------------------------------------------------------------ start / stop

	public start(kind: string, opts?: DanceStartOpts): boolean
	{
		if (kind !== 'lap' && kind !== 'pole') return false;
		if (this.active) { this.core.toast('A private dance is already going.'); return false; }
		if (!this.mature.enabled) { this.stats.refused++; this.core.toast('Turn on Mature content (18+) in Settings first.'); return false; }
		const o = opts || {};
		let st = this.seated();
		// [O] the pole tease can be watched standing (walk-up menu): her room, the player within reach
		if (!st && o.standing && kind === 'pole' && o.slot)
		{
			const pp = this.tmp;
			const q = o.slot.room.pole;
			if (!this.core.playerPos(pp) || Math.hypot(pp.x - q.x, pp.z - q.z) > 4 || Math.abs(pp.y - q.y) > 1.6) { this.stats.refused++; this.core.toast('Stand in her VIP room to watch.'); return false; }
			st = { seat: VipPrivateDance.standSeat(o.slot), slot: o.slot };
		}
		if (!st) { this.stats.refused++; this.core.toast('Sit on the VIP couch first.'); return false; }
		if (o.slot && st.slot !== o.slot) { this.stats.refused++; this.core.toast('Sit in her VIP room first.'); return false; }
		const slot = st.slot;
		if (!slot.root || !slot.rig || !slot.rig.rigged) { this.stats.refused++; this.core.toast('The dancer is getting ready. Try again in a moment.'); return false; }
		if (kind === 'lap' && !VipPrivateDance.lapSeatOk(slot, st.seat)) { this.stats.refused++; this.core.toast('Sit at an end of the couch for a lap dance.'); return false; }
		const club = slot.club;
		const price = Math.max(0, Math.round(num(this.cfg.price, 20)));
		if (!this.core.pay(price, (kind === 'lap' ? 'Lap dance' : 'Pole dance') + ' at ' + club.name, club.name)) { this.stats.refused++; this.core.toast('Not enough money for a private dance ($' + price + ').'); return false; }
		try { if (typeof this.clubs.recordDance === 'function') this.clubs.recordDance(club, price); } catch (e) { /* ledger optional */ }
		const variant = o.variant !== undefined ? o.variant : this.variantOf(slot, kind);
		const a = this.build(kind, slot, st.seat, club, price, { standing: !!st.seat.virtual, variant: variant });
		this.active = a;
		slot.priv = true;
		this.stats.started++;
		this.snapA = null;
		this.promptSig = '';
		const nm = kind === 'lap' ? (variant === 'long' ? 'Extended lap dance' : 'Private lap dance') : (variant === 'encore' ? 'Private encore pole dance' : (a.standing ? 'Pole tease dance' : 'Private pole dance'));
		this.core.toast(nm + '. [E] / Backspace to stop.');
		try { if (this.hooks.onStart) this.hooks.onStart(a); } catch (e) { /* hook optional */ }
		try { if (this.cam && this.cfg.camera !== false) this.cam.start({ slot: slot, floorY: a.floorY, seat: st.seat && !st.seat.virtual && typeof st.seat.px === 'number' ? { x: st.seat.px, z: st.seat.pz } : null }); } catch (e) { /* camera optional */ }   // [P]
		this.frame(0);
		return true;
	}

	public stop(reason?: string): boolean
	{
		const a = this.active;
		if (!a) return false;
		const done = reason === 'done';
		this.active = null;
		this.lastStop = reason || 'stop';
		a.slot.priv = false;
		try { if (a.slot.rig && a.slot.rig.rigged) a.slot.rig.resetRest(); } catch (e) { /* ignore */ }   // drop the dance pose (IK-written bones)
		if (this.vd) this.vd.place(a.slot);                  // back on her spot; her groove takes over next frame
		try { if (this.cam) this.cam.stop(); } catch (e) { /* ignore */ }   // [P]
		this.restoreCamera(a);
		if (done) { this.stats.finished++; this.core.toast('She thanks you and heads back to her spot.'); }
		else
		{
			this.stats.stopped++;
			if (this.cfg.refundOnStop === true && a.paid > 0)
			{
				try { if (typeof this.core.earnCash === 'function') this.core.earnCash(a.paid, 'Private dance refund', a.club.name); } catch (e) { /* ignore */ }
				try { if (typeof this.clubs.recordDance === 'function') this.clubs.recordDance(a.club, -a.paid); } catch (e) { /* ignore */ }
				this.core.toast('Dance stopped. Refunded $' + a.paid + '.');
			}
			else this.core.toast('Dance stopped.');
		}
		this.promptSig = '';
		this.setPrompt(this.offers());
		try { if (this.hooks.onStop) this.hooks.onStop(a, this.lastStop); } catch (e) { /* hook optional */ }
		return true;
	}

	// ------------------------------------------------------------------ frame

	/** IllegalCore updater (order 8). */
	public update(dt: number): void
	{
		const w = this.core.w || {};
		if (w.realismPaused) return;
		dt = Math.min(0.1, Math.max(0, dt || 0));
		const a = this.active;
		if (a)
		{
			// standing up / moving / leaving ends it
			if (a.standing)
			{
				// [O] watched standing: walking away (> 4.5 m from her pole / other floor) ends it; sitting down is fine
				const pp = this.tmp, q = a.slot.room.pole, c = a.slot.room.couch;
				if (!this.core.playerPos(pp) || Math.min(Math.hypot(pp.x - q.x, pp.z - q.z), Math.hypot(pp.x - c.x, pp.z - c.z)) > 4.5 || Math.abs(pp.y - q.y) > 1.6) { this.stop('walked away'); return; }
			}
			else
			{
				const st = this.seated();
				if (!st || st.seat !== a.seat) { this.stop('stood up'); return; }
			}
			if (!this.mature.enabled) { this.stop('mature off'); return; }
			if (!a.slot.root || !a.slot.rig || !a.slot.rig.rigged) { this.stop('dancer gone'); return; }
			a.t += dt;
			if (a.t >= a.dur) { this.stop('done'); return; }
			this.frame(dt);
			try { if (this.hooks.onFrame) this.hooks.onFrame(dt, a); } catch (e) { /* hook optional */ }
		}
		this.setPrompt(this.offers());
		if (this.offerSeat) this.stats.offers++;
	}

	/** World updatable (order 3.5): camera framing + the player's hands on the couch. */
	public updateCamera(dt: number): void
	{
		const a = this.active;
		const w = this.core.w || {};
		if (!a || w.realismPaused || a.standing) return;   // [O] standing: the player keeps the camera
		const co = w.cameraOperator;
		const fp = w.realismFirstPerson === true;
		if (co && this.cfg.camera !== false && !fp && !(w.realismFreeCam && w.realismFreeCam.active) && !(this.cam && this.cam.active))   // [P] the orbit camera frames it
		{
			const tg = co.target;
			if (tg && typeof tg.x === 'number')
			{
				// the character wrote the target this frame (input manager, order 3): lift it towards the dancer
				const root = a.slot.root;
				if (root) { tg.x += (root.position.x - tg.x) * 0.3; tg.z += (root.position.z - tg.z) * 0.3; }
				tg.y += 0.15;
			}
			if (!a.camDone && a.t < 1.4)
			{
				// once, at the start: ease to a slightly raised side view (theta / phi are in degrees, see CameraOperator)
				const k = Math.min(1, dt * 3.5);
				const want = (a.seatYaw + Math.PI * 0.42) * 180 / Math.PI;
				let d = (want - co.theta) % 360; if (d > 180) d -= 360; if (d < -180) d += 360;
				co.theta += d * k;
				co.phi += (num(this.cfg.cameraPitch, 16) - co.phi) * k;
			}
			else a.camDone = true;
		}
		if (this.cfg.playerHands !== false) this.playerHands(a);
	}

	private restoreCamera(a: Active): void
	{
		const co = this.core.w && this.core.w.cameraOperator;
		try { if (co && a.camR > 0 && typeof co.setRadius === 'function' && this.core.w.realismFirstPerson !== true) co.setRadius(a.camR); } catch (e) { /* ignore */ }
	}

	/** The player's hands flat on the couch seat beside them (after the seated clip). */
	private playerHands(a: Active): void
	{
		const ch = a.ch;
		if (!ch || this.core.w.realismFirstPerson === true) return;
		let rig: any = null;
		try { rig = findRig(ch); } catch (e) { rig = null; }
		if (!rig || !rig.ok || !rig.upperArmL || !rig.handL) return;
		try
		{
			freshWorld(rig.hips);
			const sc = num(ch.playerScale, 1) || 1;
			for (let s = -1; s <= 1; s += 2)
			{
				const up = s > 0 ? rig.upperArmL : rig.upperArmR, lo = s > 0 ? rig.lowerArmL : rig.lowerArmR, h = s > 0 ? rig.handL : rig.handR;
				if (!up || !lo || !h) continue;
				freshWorld(up);
				// palm on the seat cushion, a hand's width out from the hip
				this.t1.set(a.seat.px, a.seat.top + 0.07 * sc, a.seat.pz).addScaledVector(a.side, s * 0.3 * sc).addScaledVector(a.fwd, 0.02 * sc);
				this.t2.setFromMatrixPosition(up.matrixWorld).addScaledVector(a.side, s * 0.5).addScaledVector(a.fwd, -0.4);
				solveTwoBone(up, lo, h, this.t1, this.t2, 1);
			}
		}
		catch (e) { /* rig without arms */ }
	}

	// ------------------------------------------------------------------ build

	private poserOf(rig: DancerRig): DancePoser
	{
		for (let i = 0; i < this.posers.length; i++) if (this.posers[i].rig === rig) return this.posers[i].p;
		const p = new DancePoser(rig);
		this.posers.push({ rig: rig, p: p });
		if (this.posers.length > 8) this.posers.shift();
		if (!this.boneNames.length) for (const n in rig.bones) if (rig.bones.hasOwnProperty(n)) this.boneNames.push(n);
		return p;
	}

	/** Builds the geometry + timeline for a dance (public for tests). */
	public build(kind: string, slot: RoomSlot, seat: any, club: any, paid: number, extra?: { standing?: boolean; variant?: string }): Active
	{
		const ex = extra || {};
		const fwd = new THREE.Vector3(Math.sin(seat.yaw), 0, Math.cos(seat.yaw));
		const side = new THREE.Vector3(fwd.z, 0, -fwd.x);          // seat's left (model +x when facing fwd)
		const floorY = seat.y;
		const at = (d: number, s: number) => new THREE.Vector3(seat.px, floorY, seat.pz).addScaledVector(fwd, d).addScaledVector(side, s);
		// keep her clear of the little side table in front of the middle of the couch: stand a little outwards
		const c = slot.room.couch;
		const off = (seat.px - c.x) * side.x + (seat.pz - c.z) * side.z;
		const out = VipPrivateDance.lapSeatOk(slot, seat) ? Math.sign(off) * 0.1 : 0;
		const co = this.core.w && this.core.w.cameraOperator;
		const a: Active = {
			kind: kind, slot: slot, seat: seat, club: club, t: 0, dur: 0, paid: paid, segs: [], seg: '', ch: this.core.player ? this.core.player() : null,
			S: at(0.86, out), F: at(0.68, out), L: at(0.46, out), W: at(1.75, out * 3),
			home: slot.pos.clone(), homeYaw: slot.root ? slot.root.rotation.y : slot.yaw,
			fwd: fwd, side: side, seatYaw: seat.yaw, floorY: floorY, push: 0, camDone: false, camR: co ? num(co.targetRadius, 0) : 0,
			standing: !!ex.standing, variant: ex.variant || '',
		};
		if (a.standing) a.camR = 0;
		if (co && !a.standing && this.cfg.camera !== false && this.core.w.realismFirstPerson !== true && typeof co.setRadius === 'function') { try { co.setRadius(num(this.cfg.cameraDistance, 2.4)); } catch (e) { /* ignore */ } }
		if (kind === 'lap') this.lapTimeline(a); else this.poleTimeline(a);
		return a;
	}

	private add(a: Active, name: string, dur: number, blend: number, fn: (t: number, d: number, dur: number) => void): Seg
	{
		const t0 = a.segs.length ? a.segs[a.segs.length - 1].t1 : 0;
		const s: Seg = { name: name, t0: t0, t1: t0 + dur, blend: blend, fn: fn };
		a.segs.push(s);
		a.dur = s.t1;
		return s;
	}

	private lapTimeline(a: Active): void
	{
		const L = Math.max(30, num(this.cfg.lapSeconds, 75)) * (a.variant === 'long' ? Math.max(1, num(this.cfg.longLapMul, 1.5)) : 1);   // [O] extended variant
		const vary = L - 20;
		const face = a.seatYaw + Math.PI;                        // facing the player
		const away = a.seatYaw;                                  // back to the player
		this.add(a, 'walkIn', 4, 0, (t, d) => this.walk(a, [a.home, a.W, a.S], t / d, d, a.homeYaw, face));
		this.add(a, 'tease', vary * 0.45, 0.6, (t) => this.tease(a, t, a.S, face));
		this.add(a, 'turn', 2, 0.5, (t, d) => this.turn(a, a.S, a.F, face, away, t / d, t));
		this.add(a, 'lower', 2.5, 0.4, (t, d) => this.lap(a, t, smooth(t / d), false));
		this.add(a, 'lap', vary * 0.55, 0.3, (t) => this.lap(a, t, 1, true));
		this.add(a, 'rise', 2.5, 0.3, (t, d) => this.lap(a, t, 1 - smooth(t / d), false));
		this.add(a, 'turnBack', 2, 0.4, (t, d) => this.turn(a, a.F, a.S, away, face + TAU, t / d, t));
		this.add(a, 'finish', 3, 0.5, (t, d) => this.finishPose(a, t, d, a.S, face));
		this.add(a, 'walkOut', 4, 0.5, (t, d) => this.walk(a, [a.S, a.W, a.home], t / d, d, face, a.homeYaw));
	}

	private poleTimeline(a: Active): void
	{
		const P = a.slot.room.pole;
		const pole = new THREE.Vector3(P.x, a.floorY, P.z);
		const encore = a.variant === 'encore';                  // [O] private encore: more spins and climbs
		const total = Math.max(24, num(this.cfg.poleSeconds, 60)) * (encore ? Math.max(1, num(this.cfg.encoreMul, 1.5)) : 1);
		const avail = total - 6;
		const per = encore ? 46 : 30;
		const loops = Math.max(1, Math.round(avail / per));
		const k = avail / (per * loops);
		const th0 = a.slot.yaw + Math.PI / 2;                    // side of the pole, seen side-on from the couch
		const ring = (r: number, th: number) => new THREE.Vector3(pole.x + r * Math.sin(th), a.floorY, pole.z + r * Math.cos(th));
		let th = th0;
		this.add(a, 'walkIn', 3, 0, (t, d) => this.walk(a, [a.home, ring(0.45, th0)], t / d, d, a.homeYaw, th0 + Math.PI / 2));
		for (let i = 0; i < loops; i++)
		{
			const t1 = th;
			this.add(a, 'around', 8 * k, 0.6, (t, d) => this.around(a, pole, t1, t, d));
			th += TAU;
			const t2 = th;
			this.add(a, 'spin', 6 * k, 0.6, (t, d) => this.spin(a, pole, t2, t, d));
			th += TAU * 2;
			const t3 = th;
			this.add(a, 'climb', 10 * k, 0.8, (t, d) => this.climb(a, pole, t3, t, d));
			if (encore)
			{
				const t4 = th;
				this.add(a, 'spin', 6 * k, 0.6, (t, d) => this.spin(a, pole, t4, t, d));
				th += TAU * 2;
				const t5 = th;
				this.add(a, 'climb', 10 * k, 0.8, (t, d) => this.climb(a, pole, t5, t, d, 0.6));
			}
			const t6 = th;
			this.add(a, 'leanBack', 6 * k, 0.8, (t, d) => this.leanBack(a, pole, t6, t, d));
		}
		const thEnd = th;
		this.add(a, 'walkOut', 3, 0.6, (t, d) => this.walk(a, [ring(0.4, thEnd), a.home], t / d, d, thEnd + Math.PI, a.homeYaw));
	}

	// ------------------------------------------------------------------ evaluation

	private beat(a: Active): number { return a.t * num(this.clubs && this.clubs.cfg && this.clubs.cfg.bpm, 124) / 60; }

	/** Poses the dancer for a.t (blends into each segment over its `blend` seconds). */
	public frame(dt: number): void
	{
		const a = this.active;
		if (!a) return;
		const t0 = Date.now();
		const slot = a.slot, rig = slot.rig;
		const P = this.poserOf(rig);
		let i = 0;
		while (i < a.segs.length - 1 && a.t >= a.segs[i].t1) i++;
		const s = a.segs[i];
		a.seg = s.name;
		const tl = a.t - s.t0;
		if (i > 0 && s.blend > 0 && tl < s.blend)
		{
			const p = a.segs[i - 1];
			this.evalSeg(a, P, p, p.t1 - p.t0);
			this.snapA = this.snap(slot, rig, this.snapA);
			const feetBefore = P.feetOn || P.legsIK;
			P.worldOf('LeftFoot', this.snapFL); P.worldOf('RightFoot', this.snapFR);
			this.evalSeg(a, P, s, tl);
			this.mix(slot, rig, this.snapA, 1 - smoother(tl / s.blend));
			if (feetBefore) { slot.root.updateMatrixWorld(true); P.stepBlend(this.snapFL, this.snapFR, smoother(tl / s.blend), slot.root.rotation.y); }   // [P] no sliding blend
		}
		else this.evalSeg(a, P, s, tl);
		slot.root.updateMatrixWorld(true);
		rig.frames++;
		this.stats.frames++;
		const ms = Date.now() - t0;
		this.stats.ms = ms; if (ms > this.stats.maxMs) this.stats.maxMs = ms;
	}

	private evalSeg(a: Active, P: DancePoser, s: Seg, tl: number): void
	{
		P.handOn.L = P.handOn.R = false;
		P.feetOn = false; P.legsIK = false;
		this.rigReset(a, P);
		s.fn(Math.max(0, Math.min(tl, s.t1 - s.t0)), s.t1 - s.t0, s.t1 - s.t0);
	}

	private rigReset(a: Active, P: DancePoser): void { P.rig.resetRest(); }

	private snap(slot: RoomSlot, rig: DancerRig, out: Snap): Snap
	{
		const o: Snap = out || { q: [], hp: new THREE.Vector3(), rp: new THREE.Vector3(), ry: 0 };
		for (let i = 0; i < this.boneNames.length; i++) { const b = rig.bones[this.boneNames[i]]; if (!o.q[i]) o.q[i] = new THREE.Quaternion(); if (b) o.q[i].copy(b.b.quaternion); }
		if (rig.bones.Hips) o.hp.copy(rig.bones.Hips.b.position);
		o.rp.copy(slot.root.position); o.ry = slot.root.rotation.y;
		return o;
	}

	/** Moves the current pose towards snapshot `s` by w (0 = current, 1 = snapshot). */
	private mix(slot: RoomSlot, rig: DancerRig, s: Snap, w: number): void
	{
		if (!s || w <= 0) return;
		for (let i = 0; i < this.boneNames.length; i++) { const b = rig.bones[this.boneNames[i]]; if (b) b.b.quaternion.slerp(s.q[i], w); }
		if (rig.bones.Hips) rig.bones.Hips.b.position.lerp(s.hp, w);
		slot.root.position.lerp(s.rp, w);
		slot.root.rotation.y = angLerp(slot.root.rotation.y, s.ry, w);
	}

	private setRoot(a: Active, p: THREE.Vector3, yaw: number, dy?: number): void
	{
		const r = a.slot.root;
		r.position.set(p.x, a.floorY + (dy || 0), p.z);
		r.rotation.y = yaw;
		r.updateMatrixWorld(true);
	}

	// ------------------------------------------------------------------ moves

	/** Procedural walk along a path (smooth start / stop), turning from yaw0 to the path and to yaw1 at the end. */
	private walk(a: Active, pts: THREE.Vector3[], u: number, dur: number, yaw0: number, yaw1: number): void
	{
		const P = this.poserOf(a.slot.rig);
		let len = 0;
		for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]);
		const s = smooth(u) * len;
		let acc = 0, k = 1;
		for (; k < pts.length - 1; k++) { const l = pts[k].distanceTo(pts[k - 1]); if (acc + l >= s) break; acc += l; }
		const A = pts[k - 1], B = pts[k];
		const l = Math.max(1e-4, A.distanceTo(B));
		const f = Math.min(1, (s - acc) / l);
		this.tmp.copy(A).lerp(B, f);
		const mv = Math.atan2(B.x - A.x, B.z - A.z);
		const turnIn = smooth(u / 0.18), turnOut = smooth((u - 0.82) / 0.18);
		let yaw = angLerp(yaw0, mv, turnIn);
		yaw = angLerp(yaw, yaw1, turnOut);
		this.setRoot(a, this.tmp, yaw);
		// gait: phase from the distance walked, amplitude from the speed
		const speed = len / Math.max(0.1, dur) * 6 * u * (1 - u) * 1.0;
		const amp = Math.min(1, speed / 0.9) * (1 - turnOut * 0.6);
		this.gait(P, s / 1.25, amp, 0.7);
		a.slot.root.updateMatrixWorld(true);
		P.pathStep(pts, a.floorY, s, len, 0.6, 0.11, 0.116 * this.scaleOf(P), yaw);   // [P] planted footsteps
	}

	/** Leg / arm swing for walking (FK only). */
	private gait(P: DancePoser, phase: number, amp: number, arms: number): void
	{
		const R = P.rig;
		const sw = Math.sin(TAU * phase), cw = Math.cos(TAU * phase);
		const swing = 0.38 * amp;
		const kL = amp * (0.12 + 0.55 * Math.max(0, cw)), kR = amp * (0.12 + 0.55 * Math.max(0, -cw));
		R.rot('LeftUpLeg', -swing * sw - 0.05 * amp, 0, 0.02);
		R.rot('RightUpLeg', swing * sw - 0.05 * amp, 0, -0.02);
		R.rot('LeftLeg', kL, 0, 0);
		R.rot('RightLeg', kR, 0, 0);
		R.rot('LeftFoot', swing * sw * 0.6 - kL * 0.8, 0, 0);
		R.rot('RightFoot', -swing * sw * 0.6 - kR * 0.8, 0, 0);
		P.hips(0.03 * amp * sw, -0.025 * amp * Math.abs(cw) - 0.01 * amp, 0);
		R.rot('Hips', 0, 0.12 * amp * sw, -0.05 * amp * sw);
		R.rot('Spine02', 0.03, -0.08 * amp * sw, 0.03 * amp * sw);
		R.rot('LeftArm', 0.28 * arms * amp * sw, 0, 0.12);
		R.rot('RightArm', -0.28 * arms * amp * sw, 0, -0.12);
		R.rot('LeftForeArm', -0.25, 0, 0);
		R.rot('RightForeArm', -0.25, 0, 0);
	}

	/** Turns in place (small steps) from p0 to p1, yaw0 to yaw1. */
	private turn(a: Active, p0: THREE.Vector3, p1: THREE.Vector3, yaw0: number, yaw1: number, u: number, t: number): void
	{
		const P = this.poserOf(a.slot.rig);
		const k = smooth(u);
		this.tmp.copy(p0).lerp(p1, k);
		const yaw = lerp(yaw0, yaw1, k);
		this.setRoot(a, this.tmp, yaw);
		const sw = Math.sin(Math.PI * clamp01(u));
		P.hips(0.03 * Math.sin(TAU * clamp01(u)), -0.02 - 0.015 * sw, 0);
		P.rig.rot('Hips', 0, 0.15 * sw, 0);
		a.slot.root.updateMatrixWorld(true);
		// two-step pivot: each foot steps from its start spot to its end spot in turn, the other stays planted
		const ankle = 0.116 * this.scaleOf(P);
		for (let sd = -1; sd <= 1; sd += 2)
		{
			const ph = sd > 0 ? clamp01(u * 2) : clamp01(u * 2 - 1);
			const e = smooth(ph);
			const fy = lerp(yaw0, yaw1, e);
			const c = this.t1.copy(p0).lerp(p1, e);
			const lx = Math.cos(fy), lz = -Math.sin(fy);
			const tg = sd > 0 ? P.targets.footL : P.targets.footR;
			tg.set(c.x + lx * 0.13 * sd, a.floorY + ankle + 0.05 * Math.sin(Math.PI * ph), c.z + lz * 0.13 * sd);
			this.t4.set(Math.sin(yaw) + lx * 0.15 * sd, -0.15, Math.cos(yaw) + lz * 0.15 * sd);
			P.leg(sd as Side, tg, this.t4, 0.25 * Math.sin(Math.PI * ph), 0.15);
		}
		P.feetOn = true;
		this.handsOnHips(a, P, 1, 1);
	}

	/** Both / one hand on the hips (blend weights per side, 0 = arm free). */
	private handsOnHips(a: Active, P: DancePoser, wl: number, wr: number): void
	{
		a.slot.root.updateMatrixWorld(true);
		if (wl > 0) this.hand(P, 1, 'hip', 0);
		if (wr > 0) this.hand(P, -1, 'hip', 0);
	}

	/**
	 * Puts one wrist on a spot of her own body. spot: 'hip' | 'waist' | 'thigh' | 'hair' | 'knee', or a blend
	 * `spot`->`spot2` by w. Records the target for the tests.
	 */
	private hand(P: DancePoser, side: Side, spot: string, w: number, spot2?: string): void
	{
		const tg = side > 0 ? P.targets.handL : P.targets.handR;
		this.spot(P, side, spot, tg, this.t3);
		if (spot2 && w > 0)
		{
			this.spot(P, side, spot2, this.t1, this.t2);
			tg.lerp(this.t1, w);
			this.t3.lerp(this.t2, w);
		}
		P.arm(side, tg, this.t3);
		if (side > 0) P.handOn.L = true; else P.handOn.R = true;
	}

	/** Wrist target + elbow pole (world) for a body spot. */
	private spot(P: DancePoser, side: Side, spot: string, out: THREE.Vector3, pole: THREE.Vector3): void
	{
		const x = side;
		const sh = side > 0 ? 'LeftArm' : 'RightArm';
		switch (spot)
		{
			case 'hair':  P.bodyPt('Head', 0.125 * x, 0.1, -0.035, out); P.bodyPt(sh, 0.45 * x, 0.3, 0.05, pole); break;
			case 'waist': P.bodyPt('Spine01', 0.165 * x, -0.02, 0.05, out); P.bodyPt(sh, 0.45 * x, -0.25, -0.3, pole); break;
			case 'thigh': P.bodyPt('Hips', 0.185 * x, -0.115, 0.035, out); P.bodyPt(sh, 0.4 * x, -0.1, -0.35, pole); break;
			case 'knee':  P.bodyPt(side > 0 ? 'LeftLeg' : 'RightLeg', 0.015 * x, 0.11, 0.06, out); P.bodyPt(sh, 0.45 * x, -0.1, -0.1, pole); break;
			default:      P.bodyPt('Hips', 0.195 * x, 0.06, 0.0, out); P.bodyPt(sh, 0.5 * x, -0.1, -0.35, pole); break;   // hip
		}
	}

	/** Feet planted at `c` +- side (her frame), toe-out `out`, knees forward. */
	private feet(a: Active, P: DancePoser, c: THREE.Vector3, yaw: number, spread: number, fwdOff: number, kneeOut: number, out: number): void
	{
		const fx = Math.sin(yaw), fz = Math.cos(yaw);
		const lx = fz, lz = -fx;                                         // her left
		const ankle = 0.116 * this.scaleOf(P);
		for (let s = -1; s <= 1; s += 2)
		{
			const tg = s > 0 ? P.targets.footL : P.targets.footR;
			tg.set(c.x + lx * spread * s + fx * fwdOff, a.floorY + ankle, c.z + lz * spread * s + fz * fwdOff);
			this.t4.set(fx + lx * kneeOut * s, -0.15, fz + lz * kneeOut * s);
			P.leg(s as Side, tg, this.t4, 0, out);
		}
		P.feetOn = true;
	}

	private scaleOf(P: DancePoser): number { const m = P.rig.model; return m ? m.scale.x * (P.restPos.Head ? P.restPos.Head.y / 1.444 : 1) : 1; }

	/** Standing sway-and-tease, facing the player, feet planted. */
	private tease(a: Active, t: number, at: THREE.Vector3, yaw: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		const b = this.beat(a);
		const sway = Math.sin(Math.PI * b * 0.5);                      // side to side every 2 beats
		const dip = pulse(b);
		const move = Math.floor(b / 8) % 6;
		const mu = (b / 8) - Math.floor(b / 8);
		const roll = move === 4 ? Math.sin(TAU * mu) : 0;               // slow body roll
		const twist = move === 5 ? 0.28 * Math.sin(Math.PI * mu) : 0;
		this.setRoot(a, at, yaw);
		P.hips(0.05 * sway, -0.02 - 0.025 * dip, 0.015 * roll);
		R.rot('Hips', 0.04 * roll, 0.1 * sway + twist * 0.6, -0.07 * sway);
		R.rot('Spine02', 0.04 - 0.05 * roll, -0.05 * sway + twist * 0.3, 0.05 * sway);
		R.rot('Spine01', 0.02 + 0.06 * roll, -0.03 * sway + twist * 0.2, 0.04 * sway);
		R.rot('Spine', 0.02 - 0.03 * roll, 0, 0.02 * sway);
		R.rot('neck', 0.02, 0.06 * Math.sin(b * 0.4), -0.03 * sway);
		R.rot('Head', 0.05 + 0.03 * dip, 0.1 * Math.sin(TAU * b / 8), 0.06 * sway);
		a.slot.root.updateMatrixWorld(true);
		this.feet(a, P, at, yaw, 0.13, -0.04, 0.15, 0.15);
		// hand routine (every 8 beats), gliding between spots over the first beat of each move
		const edge = smooth(mu * 8);
		const prev = (move + 5) % 6;
		const L = (m: number) => m === 1 ? 'hip' : m === 2 ? 'waist' : m === 3 ? 'hair' : m === 4 ? 'hair' : 'hip';
		const Rr = (m: number) => m === 1 ? 'hair' : m === 2 ? 'waist' : m === 3 ? 'hip' : m === 4 ? 'hair' : 'hip';
		if (move === 2)
		{
			// both hands glide waist -> hip -> outer thigh and back up
			const g = 0.5 - 0.5 * Math.cos(TAU * mu);
			const from = g < 0.5 ? 'waist' : 'hip', to = g < 0.5 ? 'hip' : 'thigh', w = g < 0.5 ? g * 2 : (g - 0.5) * 2;
			this.hand(P, 1, from, w, to);
			this.hand(P, -1, from, w, to);
		}
		else
		{
			this.hand(P, 1, L(prev), 1 - edge, L(move));
			this.hand(P, -1, Rr(prev), 1 - edge, Rr(move));
		}
	}

	/**
	 * Lap: facing away, feet planted in front of the player's knees, hips from standing (k = 0) down to the lap
	 * (k = 1). bounce: the rhythmic part. Keeps the player proxy clear (re-poses once pushed forward if needed).
	 */
	private lap(a: Active, t: number, k: number, bounce: boolean): void
	{
		const P = this.poserOf(a.slot.rig);
		let push = 0;
		for (let pass = 0; pass < 2; pass++)
		{
			this.lapPose(a, P, t, k, bounce, push);
			const c = this.clearance(a, P);
			this.stats.lapClear = Math.min(this.stats.lapClear, c);
			if (c >= 0.005 || pass === 1) break;
			push = 0.025 - c * 1.5;
			P.rig.resetRest();
		}
		a.push = push;
	}

	private lapPose(a: Active, P: DancePoser, t: number, k: number, bounce: boolean, push: number): void
	{
		const R = P.rig;
		const sc = this.scaleOf(P);
		const b = this.beat(a);
		const yaw = a.seatYaw;
		this.tmp.copy(a.F);
		this.setRoot(a, this.tmp, yaw);
		const hipsRestY = P.restPos.Hips ? P.restPos.Hips.y * (R.model ? R.model.scale.x : 1) + (R.model ? R.model.position.y : 0) : 0.95;
		const ch = a.ch, ps = ch ? num(ch.playerScale, 1) || 1 : 1;
		// lap height: on top of the player's thighs (seat top + thigh) + her seat-to-hip-bone height
		const lapY = (a.seat.top - a.floorY) + 0.155 * ps + 0.14 * sc;
		const back = this.t1.copy(a.F).sub(a.L).dot(a.fwd);              // feet centre -> lap point (along fwd)
		const bo = bounce ? 0.045 * (0.5 - 0.5 * Math.cos(TAU * b)) : 0;   // up from the contact height, moderate
		const swayS = bounce ? 0.025 * Math.sin(Math.PI * b * 0.5) : 0;
		const dy = lerp(-0.02, lapY - hipsRestY, k) + bo * k;
		const dz = lerp(0.02, -back, k);
		P.hips(swayS, dy, dz + push * k);                                  // constraint: shift forward, off the player
		const lean = lerp(0.05, 0.3, k) + (bounce ? 0.04 * pulse(b) : 0);
		R.rot('Hips', 0.1 * k, 0.05 * Math.sin(Math.PI * b * 0.5) * k, -0.04 * Math.sin(Math.PI * b * 0.5) * k);
		R.rot('Spine02', lean * 0.45, 0, 0.03 * Math.sin(Math.PI * b * 0.5));
		R.rot('Spine01', lean * 0.35, 0, 0.02 * Math.sin(Math.PI * b * 0.5));
		R.rot('Spine', lean * 0.2, 0, 0);
		R.rot('neck', -lean * 0.4, 0.08 * Math.sin(b * 0.37), 0);
		R.rot('Head', -0.05 + (bounce ? 0.06 * pulse(b + 0.25) : 0), 0.15 * Math.sin(TAU * b / 16), 0);
		a.slot.root.updateMatrixWorld(true);
		this.feet(a, P, this.tmp, yaw, 0.25, 0, lerp(0.4, 1.0, k), 0.3);
		// hands: on her knees while she sits; one hand in her hair now and then
		const bar = Math.floor(b / 8) % 4;
		const mu = (b / 8) - Math.floor(b / 8);
		const hairW = bounce && bar === 2 ? Math.sin(Math.PI * mu) : 0;
		// hands on her own hips; now and then one goes up into her hair
		this.hand(P, 1, 'hip', hairW, 'hair');
		this.hand(P, -1, 'hip', bounce && bar === 0 ? Math.sin(Math.PI * mu) : 0, 'hair');
	}

	/** Finishing pose: weight on one hip, hand on the hip, a little wave. */
	private finishPose(a: Active, t: number, d: number, at: THREE.Vector3, yaw: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		this.setRoot(a, at, yaw);
		const u = clamp01(t / d);
		P.hips(0.05, -0.02, 0);
		R.rot('Hips', 0, 0.1, -0.08);
		R.rot('Spine02', 0.02, -0.05, 0.06);
		R.rot('Head', 0.05, 0, 0.08);
		a.slot.root.updateMatrixWorld(true);
		this.feet(a, P, at, yaw, 0.12, -0.04, 0.15, 0.2);
		this.hand(P, 1, 'hip', 0);
		// right arm: a small wave at shoulder height (FK on top of the rest: forward + up)
		const wv = Math.sin(TAU * 1.5 * u) * Math.sin(Math.PI * u);
		R.rot('RightArm', -0.9 * Math.sin(Math.PI * u), 0, -0.5 * Math.sin(Math.PI * u));
		R.rot('RightForeArm', -1.1 * Math.sin(Math.PI * u), 0.4 * wv, 0);
	}

	// ---- pole

	private ringPos(pole: THREE.Vector3, r: number, th: number, out: THREE.Vector3): THREE.Vector3 { return out.set(pole.x + r * Math.sin(th), pole.y, pole.z + r * Math.cos(th)); }

	/** Wrist target on the pole surface facing her, at height h above the floor. */
	private poleGrip(a: Active, pole: THREE.Vector3, h: number, from: THREE.Vector3, out: THREE.Vector3): THREE.Vector3
	{
		const dx = from.x - pole.x, dz = from.z - pole.z, l = Math.max(1e-4, Math.hypot(dx, dz));
		return out.set(pole.x + dx / l * 0.065, a.floorY + h, pole.z + dz / l * 0.065);
	}

	/** Walks round the pole holding it with the inner (left) hand. */
	private around(a: Active, pole: THREE.Vector3, th0: number, t: number, d: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		const u = clamp01(t / d);
		const th = th0 + TAU * u;
		const r = 0.45;
		this.ringPos(pole, r, th, this.tmp);
		const yaw = Math.atan2(Math.cos(th), -Math.sin(th));           // tangent: the pole on her left
		this.setRoot(a, this.tmp, yaw);
		const dist = TAU * r * u;
		this.gait(P, dist / 1.1, 0.75, 0);
		R.rot('Spine02', 0.02, 0.1, 0.06);
		R.rot('Head', 0, 0.25, 0.05);
		R.rot('RightArm', 0, 0, -0.85 - 0.1 * Math.sin(TAU * u * 4));
		R.rot('RightForeArm', -0.3, 0, 0);
		a.slot.root.updateMatrixWorld(true);
		P.ringStep(pole, a.floorY, r, th0, dist, 0.55, 0.11, 0.116 * this.scaleOf(P), yaw);   // [P] planted feet
		this.poleGrip(a, pole, 1.32, this.tmp, P.targets.handL);
		P.bodyPt('LeftArm', 0.2, -0.4, -0.25, this.t3);
		P.arm(1, P.targets.handL, this.t3);
		P.handOn.L = true;
	}

	/** Spins: orbiting the pole faster, leaning out, the inner hand high on the pole, the outer arm open. */
	private spin(a: Active, pole: THREE.Vector3, th0: number, t: number, d: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		const u = clamp01(t / d);
		const ease = smooth(u / 0.25) * (1 - smooth((u - 0.75) / 0.25));
		// [P] eased orbit: speed ramps in and out (no snap at the segment ends), still always forwards
		const prog = u - Math.sin(TAU * u) / TAU;                       // 0..1, zero speed at both ends
		const th = th0 + TAU * 2 * prog;
		const r = 0.5;
		this.ringPos(pole, r, th, this.tmp);
		const yaw = Math.atan2(Math.cos(th), -Math.sin(th));
		this.setRoot(a, this.tmp, yaw);
		this.gait(P, TAU * r * 2 * prog / 0.9, 0.85, 0);
		R.rot('Hips', 0, 0.1, -0.1 * ease);
		R.rot('Spine02', 0, 0.12, -0.12 * ease);       // lean out, away from the pole
		R.rot('Spine01', 0, 0.06, -0.08 * ease);
		R.rot('Head', -0.1 * ease, 0.2, -0.12 * ease);
		R.rot('RightArm', -0.2 * ease, 0, -1.25 * ease - 0.5 * (1 - ease));
		R.rot('RightForeArm', -0.15, 0, 0);
		a.slot.root.updateMatrixWorld(true);
		P.ringStep(pole, a.floorY, r, th0, (th - th0) * r, 0.6, 0.11, 0.116 * this.scaleOf(P), yaw, ease);   // [P] planted inner foot, outer leg sweeps back
		this.poleGrip(a, pole, lerp(1.32, 1.55, ease), this.tmp, P.targets.handL);
		P.bodyPt('LeftArm', 0.2, -0.45, -0.2, this.t3);
		P.arm(1, P.targets.handL, this.t3);
		P.handOn.L = true;
	}

	/** Faces the pole, both hands on it, climbs slowly, holds with the legs hugging the pole, slides down. */
	private climb(a: Active, pole: THREE.Vector3, th: number, t: number, d: number, liftMax?: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		const u = clamp01(t / d);
		const up = smoother(u / 0.35) * (1 - smoother((u - 0.6) / 0.35));  // 0 -> 1 (hold) -> 0, zero velocity AND acceleration at the ends [P]
		const lift = (liftMax || 0.48) * up;
		const r = 0.27;
		this.ringPos(pole, r, th, this.tmp);
		const yaw = Math.atan2(pole.x - this.tmp.x, pole.z - this.tmp.z);   // facing the pole
		this.setRoot(a, this.tmp, yaw, lift);
		P.hips(0, -0.18 * up, -0.03 * up);
		R.rot('Spine02', -0.08 * up, 0, 0);
		R.rot('Spine01', -0.06 * up, 0, 0);
		R.rot('neck', 0.05, 0, 0);
		R.rot('Head', -0.12 * up, 0.15 * Math.sin(TAU * u), 0);
		a.slot.root.updateMatrixWorld(true);
		const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;
		// [P] one continuous rule from feet planted on the floor (up 0) to the legs hugging the pole (up 1): the knee
		// direction, foot pitch and spread blend with `up`, so the knees never flip when she leaves the floor
		const ankleY = a.floorY + lift + lerp(0.116 * this.scaleOf(P), 0.32, up);
		const sp = lerp(0.13, 0.095, up);
		for (let s = -1; s <= 1; s += 2)
		{
			const tg = s > 0 ? P.targets.footL : P.targets.footR;
			tg.set(pole.x + lx * sp * s, ankleY, pole.z + lz * sp * s);
			tg.lerp(this.t1.set(this.tmp.x + lx * 0.13 * s, ankleY, this.tmp.z + lz * 0.13 * s), 1 - smoother(up));
			this.t4.set(fx + lx * lerp(0.15, 0.6, up) * s, lerp(-0.15, 0.1, up), fz + lz * lerp(0.15, 0.6, up) * s);
			P.leg(s as Side, tg, this.t4, 0.5 * up, 0.1);
		}
		P.feetOn = up < 0.02;
		this.poleGrip(a, pole, 1.36 + lift * 0.85, this.tmp, P.targets.handL);
		this.poleGrip(a, pole, 1.5 + lift * 0.85, this.tmp, P.targets.handR);
		P.bodyPt('LeftArm', 0.45, -0.3, 0, this.t3); P.arm(1, P.targets.handL, this.t3);
		P.bodyPt('RightArm', -0.45, -0.3, 0, this.t3); P.arm(-1, P.targets.handR, this.t3);
		P.handOn.L = P.handOn.R = true;
	}

	/** Facing the pole, holding it with both hands, leaning back in a slow sway. Feet planted. */
	private leanBack(a: Active, pole: THREE.Vector3, th: number, t: number, d: number): void
	{
		const P = this.poserOf(a.slot.rig), R = P.rig;
		const b = this.beat(a);
		const u = clamp01(t / d);
		const env = smooth(u / 0.2) * (1 - smooth((u - 0.8) / 0.2));
		const lean = env * (0.55 + 0.45 * (0.5 - 0.5 * Math.cos(Math.PI * b / 4)));
		const r = 0.29;
		this.ringPos(pole, r, th, this.tmp);
		const yaw = Math.atan2(pole.x - this.tmp.x, pole.z - this.tmp.z);
		this.setRoot(a, this.tmp, yaw);
		P.hips(0.02 * Math.sin(Math.PI * b * 0.5), -0.05 * lean, -0.07 * lean);
		R.rot('Hips', -0.05 * lean, 0, -0.04 * Math.sin(Math.PI * b * 0.5));
		R.rot('Spine02', -0.12 * lean, 0, 0);
		R.rot('Spine01', -0.12 * lean, 0, 0);
		R.rot('Spine', -0.06 * lean, 0, 0);
		R.rot('Head', -0.22 * lean, 0, 0);
		a.slot.root.updateMatrixWorld(true);
		this.feet(a, P, this.tmp, yaw, 0.12, 0.06, 0.2, 0.15);
		this.poleGrip(a, pole, 1.12, this.tmp, P.targets.handL);
		this.poleGrip(a, pole, 1.26, this.tmp, P.targets.handR);
		P.bodyPt('LeftArm', 0.45, -0.35, 0, this.t3); P.arm(1, P.targets.handL, this.t3);
		P.bodyPt('RightArm', -0.45, -0.35, 0, this.t3); P.arm(-1, P.targets.handR, this.t3);
		P.handOn.L = P.handOn.R = true;
	}

	// ------------------------------------------------------------------ constraints

	/** Segment / point distance (helper). */
	private segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number
	{
		const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
		const l2 = abx * abx + aby * aby + abz * abz;
		let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2 : 0;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		const dx = a.x + abx * t - p.x, dy = a.y + aby * t - p.y, dz = a.z + abz * t - p.z;
		return Math.sqrt(dx * dx + dy * dy + dz * dz);
	}

	/**
	 * Capsules of the seated player (pelvis, torso, head, thighs, shins), world. Public for the tests.
	 * Each: [a, b, radius].
	 */
	public playerProxy(a: Active): [THREE.Vector3, THREE.Vector3, number][]
	{
		const ch = a.ch, s = ch ? num(ch.playerScale, 1) || 1 : 1;
		const base = new THREE.Vector3(a.seat.px, a.seat.top, a.seat.pz);
		const P = (f: number, sd: number, h: number) => base.clone().addScaledVector(a.fwd, f * s).addScaledVector(a.side, sd * s).add(new THREE.Vector3(0, h * s, 0));
		return [
			[P(-0.08, 0, 0.12), P(-0.14, 0, 0.62), 0.15],          // pelvis -> chest (leaning back a little)
			[P(-0.16, 0, 0.78), P(-0.16, 0, 0.8), 0.11],           // head
			[P(-0.02, 0.1, 0.08), P(0.43, 0.1, 0.08), 0.075],      // thighs
			[P(-0.02, -0.1, 0.08), P(0.43, -0.1, 0.08), 0.075],
			[P(0.45, 0.1, 0.05), P(0.5, 0.1, -0.4), 0.055],        // shins
			[P(0.45, -0.1, 0.05), P(0.5, -0.1, -0.4), 0.055],
		];
	}

	/** Her body as spheres along the bones (world): [bone a, bone b, radius]. */
	private static readonly BODY: [string, string, number][] = [
		['Hips', 'Spine02', 0.11], ['Spine02', 'Spine', 0.11], ['Spine', 'Head', 0.08], ['Head', 'Head', 0.1],
		['LeftUpLeg', 'LeftLeg', 0.07], ['RightUpLeg', 'RightLeg', 0.07], ['LeftLeg', 'LeftFoot', 0.055], ['RightLeg', 'RightFoot', 0.055],
	];

	/** Smallest gap (m) between her body spheres and the player proxy; < 0 = overlap. Public for the tests. */
	/**
	 * The little side table in front of the middle of every VIP couch (RealismClubBuilding floor 2: 0.9 x 0.6 x 0.4 m,
	 * 0.75 m in front of the couch anchor). The lap dance needs room in front of the seat, so it is offered on the two
	 * end seats only; the pole dance works from any seat.
	 */
	public static TABLE = { fwd: 0.75, halfW: 0.45, halfD: 0.3, h: 0.4 };
	public static lapSeatOk(slot: RoomSlot, seat: any): boolean
	{
		const c = slot.room.couch, fx = Math.sin(seat.yaw), fz = Math.cos(seat.yaw);
		const off = (seat.px - c.x) * fz - (seat.pz - c.z) * fx;           // along the seat's left
		return Math.abs(off) > 0.4;
	}
	/** Point (world) inside the side table box, grown by `m`? (tests) */
	public inTable(slot: RoomSlot, seat: any, p: THREE.Vector3, m: number): boolean
	{
		const c = slot.room.couch, T = VipPrivateDance.TABLE, fx = Math.sin(seat.yaw), fz = Math.cos(seat.yaw);
		const dx = p.x - c.x, dz = p.z - c.z;
		const f = dx * fx + dz * fz - T.fwd, l = dx * fz - dz * fx;
		return Math.abs(f) < T.halfD + m && Math.abs(l) < T.halfW + m && p.y - seat.y < T.h + m;
	}

	/** Allowed overlap (m) between her upper legs / seat and the player's thigh capsules while on the lap. */
	public static SEAT_CONTACT = 0.05;

	public clearance(a: Active, P: DancePoser): number
	{
		const prox = this.playerProxy(a);
		let best = 1;
		const A = this.t1, B = this.t2, X = this.t4;
		for (let i = 0; i < VipPrivateDance.BODY.length; i++)
		{
			const sp = VipPrivateDance.BODY[i];
			P.worldOf(sp[0], A); P.worldOf(sp[1], B);
			for (let k = 0; k <= 4; k++)
			{
				X.copy(A).lerp(B, k / 4);
				if (sp[0] === 'Head') X.y += 0.09;
				for (let j = 0; j < prox.length; j++)
				{
					// seated contact: her upper legs resting on the player's thighs is the lap itself; the capsules are
					// padded (clothing), so up to SEAT_CONTACT of overlap there counts as touching, not passing through
					const seat = (j === 2 || j === 3) && (sp[0] === 'LeftUpLeg' || sp[0] === 'RightUpLeg' || sp[0] === 'Hips') ? VipPrivateDance.SEAT_CONTACT : 0;
					const g = this.segDist(X, prox[j][0], prox[j][1]) - prox[j][2] - sp[2] + seat;
					if (g < best) best = g;
				}
			}
		}
		return best;
	}
}

/** Installs the private dances on the clubs (RealismClubs hook). */
export function installVipDance(core: any, clubs: any, vd: VipDancers): VipPrivateDance
{
	const d = new VipPrivateDance(core, clubs, vd);
	core.addUpdater(d);
	return d;
}
