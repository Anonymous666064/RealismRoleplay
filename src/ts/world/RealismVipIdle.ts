/*
 * RealismVipIdle.ts
 * -----------------
 * [O] What a VIP dancer does while nobody pays for a dance: she hangs around her pole.
 *
 *  - lean:   [P] her back against the pole, one arm reaching back holding it at waist height, the other hand
 *            relaxed on her hip, a slow weight shift from leg to leg (v41's arm-overhead + hand-in-hair read as
 *            "hands behind head").
 *  - sway:   beside the pole, one hand on it at shoulder height, a slow hip sway (8 beats a cycle).
 *  - walk:   a slow walk round the pole holding it with the inner hand (one lap, ~14 s, easing in and out).
 *  - groove: now and then the gentle squat-and-bounce dance loop (DancerRig.pose) on her spot.
 *  - step:   a short walk between those spots; every change blends from the previous pose (0.9 s, quintic ease).
 *  [P] Walking round the pole uses planted footsteps (DancePoser.ringStep: no foot sliding). The dancer in your
 *  room turns her head (and a little of her neck) towards you, eased and clamped (+-50 degrees).
 *  - farewell: blows a kiss and waves (RealismVipLove, max love meter).
 *  Hands on the pole are two-bone IK onto the pole surface (6.5 cm from its axis), feet are IK-planted on the
 *  floor except while walking. Fully clothed and non-explicit; nothing here touches anyone.
 *  Installed as VipDancers.driver; the dancer in the player's room is posed every frame, the others at the
 *  reduced rate with the accumulated time. Allocation free per frame.
 */

import * as THREE from 'three';
import { DancerRig, VipDancers, RoomSlot } from './RealismVipDancer';
import { DancePoser } from './RealismVipDance';

const TAU = Math.PI * 2;
function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
function smooth(x: number): number { x = clamp01(x); return x * x * (3 - 2 * x); }
function smoother(x: number): number { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); }
function hash01(x: number): number { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function angLerp(a: number, b: number, t: number): number { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return a + d * t; }

export type IdleState = 'lean' | 'sway' | 'walk' | 'groove' | 'step' | 'farewell';
type Side = 1 | -1;

export interface IdleData
{
	st: IdleState;
	t: number;
	dur: number;
	n: number;                    // states so far (drives the deterministic choice)
	next: IdleState;              // after a step
	from: THREE.Vector3; fromYaw: number;
	to: THREE.Vector3; toYaw: number;
	snapQ: THREE.Quaternion[]; snapHP: THREE.Vector3; snapRP: THREE.Vector3; snapRY: number; bt: number; snapOn: boolean;
	hand: THREE.Vector3;          // last pole grip target (world), for tests
	handSide: number;             // 1 left, -1 right, 0 none on the pole
	look: THREE.Vector3;          // farewell: who she faces
	lookYaw?: number;             // [P] eased head yaw towards the player (radians, her frame)
	lookW?: number;               // [P] eased look weight
	snapFL?: THREE.Vector3; snapFR?: THREE.Vector3; snapFeet?: boolean;   // [P] feet at the last snapshot
}

export const IDLE_BLEND = 0.9;
export const LOOK_MAX = 0.87;     // [P] head look-at clamp (50 degrees)
export const POLE_R = 0.065;      // grip point from the pole axis (pole radius + palm)

export class VipIdle
{
	public stats = { frames: 0, changes: 0, states: { lean: 0, sway: 0, walk: 0, groove: 0, step: 0, farewell: 0 } as { [k: string]: number } };
	private vd: VipDancers;
	private posers: { rig: DancerRig; p: DancePoser }[] = [];
	private names: string[] = [];
	private v1 = new THREE.Vector3();
	private v2 = new THREE.Vector3();
	private v3 = new THREE.Vector3();
	private v4 = new THREE.Vector3();
	private pole = new THREE.Vector3();
	private path: THREE.Vector3[] = [null, null];

	constructor(vd: VipDancers)
	{
		this.vd = vd;
	}

	public get poserCount(): number { return this.posers.length; }

	private poserOf(rig: DancerRig): DancePoser
	{
		for (let i = 0; i < this.posers.length; i++) if (this.posers[i].rig === rig) return this.posers[i].p;
		const p = new DancePoser(rig);
		this.posers.push({ rig: rig, p: p });
		if (this.posers.length > 12) this.posers.shift();
		if (!this.names.length) for (const n in rig.bones) if (rig.bones.hasOwnProperty(n)) this.names.push(n);
		return p;
	}

	private scaleOf(P: DancePoser): number { const m = P.rig.model; return m ? m.scale.x * (P.restPos.Head ? P.restPos.Head.y / 1.444 : 1) : 1; }
	private floorY(s: RoomSlot): number { return s.pos.y; }

	// ------------------------------------------------------------------ states

	/** Start spot + facing of a state (world). */
	private spotOf(s: RoomSlot, st: IdleState, out: THREE.Vector3): number
	{
		const p = s.room.pole, y = s.yaw, fx = Math.sin(y), fz = Math.cos(y), lx = fz, lz = -fx;
		switch (st)
		{
			case 'lean': out.set(p.x + fx * 0.27, this.floorY(s), p.z + fz * 0.27); return y;
			case 'sway': out.set(p.x - lx * 0.42, this.floorY(s), p.z - lz * 0.42); return y + 0.3;
			case 'walk': out.set(p.x - lx * 0.42, this.floorY(s), p.z - lz * 0.42); return y;
			default: out.copy(s.pos); return s.yaw + this.vd.placementOf(s).rotationDeg * Math.PI / 180;
		}
	}

	private durOf(s: RoomSlot, st: IdleState, n: number): number
	{
		const h = hash01(s.ci * 19 + s.ri * 5 + n * 3.7);
		switch (st)
		{
			case 'lean': return 7 + 4 * h;
			case 'sway': return 6 + 4 * h;
			case 'walk': return 14;
			case 'farewell': return 3.6;
			default: return n === 0 ? 3 + 2 * h : 8 + 4 * h;      // groove (short at spawn: she starts on her spot)
		}
	}

	/** Deterministic next state: the pole variations, with the groove now and then. */
	private choose(s: RoomSlot, cur: IdleState, n: number): IdleState
	{
		const h = hash01(s.ci * 7 + s.ri * 3 + n * 1.7);
		switch (cur)
		{
			case 'lean': return h < 0.45 ? 'sway' : h < 0.75 ? 'walk' : 'groove';
			case 'sway': return h < 0.45 ? 'walk' : h < 0.75 ? 'lean' : 'groove';
			case 'walk': return h < 0.65 ? 'sway' : 'groove';
			default: return h < 0.5 ? 'lean' : 'sway';           // after the groove / farewell / at spawn
		}
	}

	private init(s: RoomSlot): IdleData
	{
		const I: IdleData = {
			st: 'groove', t: 0, dur: this.durOf(s, 'groove', 0), n: 0, next: 'groove',
			from: new THREE.Vector3(), fromYaw: 0, to: new THREE.Vector3(), toYaw: 0,
			snapQ: [], snapHP: new THREE.Vector3(), snapRP: new THREE.Vector3(), snapRY: 0, bt: 0, snapOn: false,
			hand: new THREE.Vector3(), handSide: 0, look: new THREE.Vector3(), lookYaw: 0, lookW: 0,
		};
		s.idle = I;
		return I;
	}

	private snap(s: RoomSlot, I: IdleData): void
	{
		const rig = s.rig;
		for (let i = 0; i < this.names.length; i++) { const b = rig.bones[this.names[i]]; if (!I.snapQ[i]) I.snapQ[i] = new THREE.Quaternion(); if (b) I.snapQ[i].copy(b.b.quaternion); }
		if (rig.bones.Hips) I.snapHP.copy(rig.bones.Hips.b.position);
		I.snapRP.copy(s.root.position); I.snapRY = s.root.rotation.y;
		const lf = rig.bones.LeftFoot, rf = rig.bones.RightFoot;   // [P] where her feet stood
		if (!I.snapFL) { I.snapFL = new THREE.Vector3(); I.snapFR = new THREE.Vector3(); }
		if (lf && rf) { I.snapFL.setFromMatrixPosition(lf.b.matrixWorld); I.snapFR.setFromMatrixPosition(rf.b.matrixWorld); I.snapFeet = true; } else I.snapFeet = false;
		I.bt = 0; I.snapOn = true;
	}

	/** Switches to state st (through a step when her spot is elsewhere). */
	public go(s: RoomSlot, st: IdleState): void
	{
		const I = s.idle || this.init(s);
		if (s.root && s.rig && s.rig.rigged && this.names.length) this.snap(s, I);
		I.n++;
		this.stats.changes++;
		const yaw = this.spotOf(s, st, I.to);
		const here = s.root ? s.root.position : s.pos;
		const d = Math.hypot(I.to.x - here.x, I.to.z - here.z);
		if (st !== 'farewell' && d > 0.1)
		{
			I.from.set(here.x, this.floorY(s), here.z); I.fromYaw = s.root ? s.root.rotation.y : s.yaw;
			I.toYaw = yaw;
			I.st = 'step'; I.next = st; I.t = 0; I.dur = Math.max(1.0, d / 0.45);
		}
		else { I.st = st; I.t = 0; I.dur = this.durOf(s, st, I.n); }
		this.stats.states[I.st]++;
	}

	/** [O] Farewell (RealismVipLove at max love): blows a kiss towards `at` and waves. */
	public farewell(s: RoomSlot, at: THREE.Vector3): void
	{
		const I = s.idle || this.init(s);
		if (at) I.look.copy(at); else I.look.set(s.room.couch.x, s.pos.y, s.room.couch.z);
		this.go(s, 'farewell');
	}

	public stateOf(s: RoomSlot): IdleState { return s.idle ? (s.idle as IdleData).st : null; }

	// ------------------------------------------------------------------ frame

	/** VipDancers.driver: poses slot s for dt seconds. */
	public pose(s: RoomSlot, dt: number, full: boolean): boolean
	{
		const rig = s.rig;
		if (!rig || !rig.rigged || !rig.model || !s.root) return false;
		const P = this.poserOf(rig);
		const I: IdleData = (s.idle as IdleData) || this.init(s);
		I.t += Math.min(0.5, Math.max(0, dt));
		I.bt += Math.min(0.5, Math.max(0, dt));
		if (I.t >= I.dur)
		{
			if (I.st === 'step') { const nx = I.next; this.snap(s, I); I.st = nx; I.t = 0; I.dur = this.durOf(s, nx, I.n); this.stats.states[nx]++; }
			else this.go(s, this.choose(s, I.st, I.n));
		}
		P.handOn.L = P.handOn.R = false;
		P.feetOn = false; P.legsIK = false;
		I.handSide = 0;
		rig.resetRest();
		switch (I.st)
		{
			case 'lean': this.lean(s, P, I); break;
			case 'sway': this.sway(s, P, I); break;
			case 'walk': this.walk(s, P, I); break;
			case 'step': this.step(s, P, I); break;
			case 'farewell': this.farewellPose(s, P, I); break;
			default: this.groove(s, P, I); break;
		}
		this.lookAt(s, P, I, dt, full);
		if (I.snapOn)
		{
			const w = 1 - smoother(I.bt / IDLE_BLEND);
			if (w <= 0) I.snapOn = false;
			else
			{
				for (let i = 0; i < this.names.length; i++) { const b = rig.bones[this.names[i]]; if (b && I.snapQ[i]) b.b.quaternion.slerp(I.snapQ[i], w); }
				if (rig.bones.Hips) rig.bones.Hips.b.position.lerp(I.snapHP, w);
				if (I.st !== 'step') { s.root.position.lerp(I.snapRP, w); s.root.rotation.y = angLerp(s.root.rotation.y, I.snapRY, w); }
				if (I.snapFeet) { s.root.updateMatrixWorld(true); P.stepBlend(I.snapFL, I.snapFR, 1 - w, s.root.rotation.y); }   // [P] feet step, not slide
			}
		}
		s.root.updateMatrixWorld(true);
		rig.frames++;
		this.stats.frames++;
		return true;
	}

	/**
	 * [P] Small head look towards the player (only the dancer in your room, within 6 m, not while waving goodbye).
	 * Eased (no snap when you walk past her back: the target fades out behind her), split head 65% / neck 35%.
	 */
	private lookAt(s: RoomSlot, P: DancePoser, I: IdleData, dt: number, full: boolean): void
	{
		let want = 0, ww = 0;
		const pp = this.v4;
		if (full && I.st !== 'farewell' && this.vd.playerPos(pp))
		{
			const r = s.root.position, dx = pp.x - r.x, dz = pp.z - r.z, d = Math.hypot(dx, dz);
			if (d > 0.3 && d < 6 && Math.abs(pp.y - r.y) < 2)
			{
				let rel = Math.atan2(dx, dz) - s.root.rotation.y;
				rel = Math.atan2(Math.sin(rel), Math.cos(rel));
				const behind = Math.abs(rel) > 2.0;                    // behind her: let go rather than wrap round
				want = Math.max(-LOOK_MAX, Math.min(LOOK_MAX, rel));
				ww = behind ? 0 : (I.st === 'step' || I.st === 'walk' ? 0.5 : 1) * (1 - smooth((d - 4.5) / 1.5));
			}
		}
		const k = 1 - Math.exp(-Math.min(0.5, Math.max(0, dt)) * 3);
		I.lookYaw = (I.lookYaw || 0) + (want - (I.lookYaw || 0)) * k;
		I.lookW = (I.lookW || 0) + (ww - (I.lookW || 0)) * k;
		const y = (I.lookYaw || 0) * (I.lookW || 0);
		if (Math.abs(y) < 1e-4) return;
		P.rig.addRot('neck', 0, 0.35 * y, 0);
		P.rig.addRot('Head', 0, 0.65 * y, 0);
	}

	private setRoot(s: RoomSlot, p: THREE.Vector3, yaw: number): void
	{
		s.root.position.set(p.x, this.floorY(s), p.z);
		s.root.rotation.y = yaw;
		s.root.updateMatrixWorld(true);
	}

	/** Feet planted around c (her frame): per-foot forward offsets, toe-out, knees forward + out. */
	private feet(s: RoomSlot, P: DancePoser, c: THREE.Vector3, yaw: number, spread: number, fL: number, fR: number, kneeOut: number, out: number): void
	{
		const fx = Math.sin(yaw), fz = Math.cos(yaw), lx = fz, lz = -fx;
		const ankle = 0.116 * this.scaleOf(P);
		for (let k = -1; k <= 1; k += 2)
		{
			const fo = k > 0 ? fL : fR;
			const tg = k > 0 ? P.targets.footL : P.targets.footR;
			tg.set(c.x + lx * spread * k + fx * fo, this.floorY(s) + ankle, c.z + lz * spread * k + fz * fo);
			this.v4.set(fx + lx * kneeOut * k, -0.15, fz + lz * kneeOut * k);
			P.leg(k as Side, tg, this.v4, 0, out);
		}
		P.feetOn = true;
	}

	/** Grip point on the pole surface facing `from`, h metres above her floor. */
	private grip(s: RoomSlot, h: number, from: THREE.Vector3, out: THREE.Vector3): THREE.Vector3
	{
		const p = s.room.pole, dx = from.x - p.x, dz = from.z - p.z, l = Math.max(1e-4, Math.hypot(dx, dz));
		return out.set(p.x + dx / l * POLE_R, this.floorY(s) + h, p.z + dz / l * POLE_R);
	}

	private poleHand(s: RoomSlot, P: DancePoser, I: IdleData, side: Side, h: number, ex: number, ey: number, ez: number): void
	{
		const tg = side > 0 ? P.targets.handL : P.targets.handR;
		const sh = side > 0 ? 'LeftArm' : 'RightArm';
		P.worldOf(sh, this.v1);
		this.grip(s, h, this.v1, tg);
		P.bodyPt(sh, ex * side, ey, ez, this.v2);
		P.arm(side, tg, this.v2);
		if (side > 0) P.handOn.L = true; else P.handOn.R = true;
		I.hand.copy(tg); I.handSide = side;
	}

	/** One wrist on her own hip ('hip') or in her hair ('hair'), blended by w. */
	private bodyHand(P: DancePoser, side: Side, w: number): void
	{
		const tg = side > 0 ? P.targets.handL : P.targets.handR;
		const sh = side > 0 ? 'LeftArm' : 'RightArm';
		P.bodyPt('Hips', 0.195 * side, 0.06, 0.0, tg); P.bodyPt(sh, 0.5 * side, -0.1, -0.35, this.v3);
		if (w > 0)
		{
			P.bodyPt('Head', 0.125 * side, 0.1, -0.035, this.v1); P.bodyPt(sh, 0.45 * side, 0.3, 0.05, this.v2);
			tg.lerp(this.v1, w); this.v3.lerp(this.v2, w);
		}
		P.arm(side, tg, this.v3);
		if (side > 0) P.handOn.L = true; else P.handOn.R = true;
	}

	private beat(s: RoomSlot): number { return this.vd.beatOf(s); }

	/**
	 * [P] Her back against the pole: the left arm reaches back and holds the pole at about waist height (elbow out
	 * to the side and back), the right hand rests on her hip, the weight shifts slowly from one leg to the other
	 * (hips follow the standing leg, the free knee bends), shoulders settle back onto the pole.
	 */
	private lean(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const R = P.rig, hs = this.scaleOf(P);
		const yaw = this.spotOf(s, 'lean', this.v3);
		const at = this.pole.copy(this.v3);
		const slow = Math.sin(TAU * I.t / 5.5);
		// weight shift: eased 0..1 (0 = on her left leg, 1 = on her right), ~9 s a cycle
		const ws = smoother(0.5 + 0.5 * Math.sin(TAU * I.t / 9 + s.v * 4));
		const side = ws * 2 - 1;                                              // -1 left .. +1 right
		this.setRoot(s, at, yaw);
		P.hips(-0.035 * side, -0.03 - 0.012 * Math.abs(side), -0.06);
		R.rot('Hips', -0.03, 0.04 * slow, 0.05 * side);
		R.rot('Spine', -0.03, 0, -0.025 * side);
		R.rot('Spine01', -0.06, 0.02 * slow, -0.03 * side);
		R.rot('Spine02', -0.08, 0.06, -0.02 * side);                       // shoulders back onto the pole, chest turned a little to the free side
		R.rot('neck', 0.05, 0, 0.02 * side);
		R.rot('Head', 0.03, 0.08 * Math.sin(TAU * I.t / 11 + s.v * 6), 0.04 * slow);
		s.root.updateMatrixWorld(true);
		// standing leg straighter, the free knee bent forward a little (feet stay planted)
		this.feet(s, P, at, yaw, 0.12, 0.08 + 0.06 * (1 - ws), 0.08 + 0.06 * ws, 0.12, 0.18);
		this.poleHand(s, P, I, 1, 1.0 * hs, 0.5, -0.05, -0.35);
		this.bodyHand(P, -1, 0);
	}

	/** Beside the pole, left hand on it, a slow hip sway; right hand on the hip. */
	private sway(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const R = P.rig, hs = this.scaleOf(P);
		const yaw = this.spotOf(s, 'sway', this.v3);
		const at = this.pole.copy(this.v3);
		const b = this.beat(s);
		const sw = Math.sin(Math.PI * b / 4);                                  // one side and back every 8 beats
		const dip = 0.5 - 0.5 * Math.cos(TAU * b / 4);
		this.setRoot(s, at, yaw);
		P.hips(0.055 * sw, -0.025 - 0.015 * dip, 0.01);
		R.rot('Hips', 0, 0.09 * sw, -0.09 * sw);
		R.rot('Spine02', 0.02, -0.05 * sw, 0.06 * sw);
		R.rot('Spine01', 0.01, -0.03 * sw, 0.04 * sw);
		R.rot('neck', 0.02, 0, -0.03 * sw);
		R.rot('Head', 0.04, 0.15 * Math.sin(TAU * I.t / 9 + s.v * 5), 0.06 * sw);
		s.root.updateMatrixWorld(true);
		this.feet(s, P, at, yaw, 0.13, 0.0, 0.03, 0.15, 0.15);
		this.poleHand(s, P, I, 1, 1.3 * hs, 0.35, -0.4, -0.15);
		this.bodyHand(P, -1, 0);
	}

	/** One slow lap round the pole holding it with the left hand (speed eases in and out). */
	private walk(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const R = P.rig, hs = this.scaleOf(P);
		const p = s.room.pole, y = s.yaw;
		const th0 = Math.atan2(-Math.cos(y), Math.sin(y));
		const u = clamp01(I.t / I.dur);
		const prog = u - Math.sin(TAU * u) / TAU;                            // 0..1, zero speed at both ends
		const th = th0 + TAU * prog;
		const r = 0.42;
		this.pole.set(p.x + r * Math.sin(th), this.floorY(s), p.z + r * Math.cos(th));
		const yaw = Math.atan2(Math.cos(th), -Math.sin(th));                 // tangent, the pole on her left
		this.setRoot(s, this.pole, yaw);
		const speed = 1 - Math.cos(TAU * u);                                   // 0..2
		this.gait(P, TAU * r * prog / 1.05, Math.min(1, 0.35 * speed + 0.1), 0);
		R.rot('Spine02', 0.02, 0.08, 0.05);
		R.rot('Head', 0, 0.2 + 0.1 * Math.sin(I.t * 0.5), 0.04);
		R.rot('RightArm', 0.15 * Math.sin(TAU * u * 7), 0, 0.3 + 0.04 * Math.sin(TAU * u * 3));   // outer arm relaxed at her side, a light swing
		R.rot('RightForeArm', -0.3, 0, 0);
		s.root.updateMatrixWorld(true);
		P.ringStep(p, this.floorY(s), r, th0, TAU * r * prog, 0.5, 0.11, 0.116 * hs, yaw);   // [P] planted footsteps
		this.poleHand(s, P, I, 1, 1.3 * hs, 0.2, -0.4, -0.25);
	}

	/** Walks from one spot to the next (smooth start / stop, turning on the way). */
	private step(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const u = clamp01(I.t / I.dur);
		const k = smooth(u);
		this.pole.copy(I.from).lerp(I.to, k);
		const mv = Math.atan2(I.to.x - I.from.x, I.to.z - I.from.z);
		let yaw = angLerp(I.fromYaw, mv, smooth(u / 0.3));
		yaw = angLerp(yaw, I.toYaw, smooth((u - 0.7) / 0.3));
		this.setRoot(s, this.pole, yaw);
		const len = I.from.distanceTo(I.to);
		const amp = Math.min(1, len / Math.max(0.1, I.dur) * 6 * u * (1 - u) / 0.7) * (1 - 0.6 * smooth((u - 0.7) / 0.3));
		this.gait(P, k * len / 1.1, amp, 0.6);
		s.root.updateMatrixWorld(true);
		this.path[0] = I.from; this.path[1] = I.to;
		P.pathStep(this.path, this.floorY(s), k * len, len, 0.5, 0.11, 0.116 * this.scaleOf(P), yaw);   // [P] planted footsteps
	}

	/** The groove loop on her spot (DancerRig.pose). */
	private groove(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const yaw = this.spotOf(s, 'groove', this.v3);
		this.setRoot(s, this.v3, yaw);
		P.rig.frames--;                                                       // pose() counts its own frame
		P.rig.pose(this.beat(s), this.vd.t, s.v);
		// [P] feet IK-planted on her spot (the FK bounce loop let them skate a few cm)
		s.root.updateMatrixWorld(true);
		this.feet(s, P, this.v3, yaw, 0.13, 0.02, 0.02, 0.2, 0.12);
	}

	/** Blows a kiss (hand to her lips, then out towards the player), then a little wave. */
	private farewellPose(s: RoomSlot, P: DancePoser, I: IdleData): void
	{
		const R = P.rig;
		const here = s.root.position;
		const yaw = Math.atan2(I.look.x - here.x, I.look.z - here.z);
		this.pole.set(here.x, this.floorY(s), here.z);
		const k = smooth(I.t / 0.6);
		this.setRoot(s, this.pole, angLerp(I.snapRY, yaw, k));
		const t = I.t;
		P.hips(0.04, -0.02, 0);
		R.rot('Hips', 0, 0.08, -0.06);
		R.rot('Spine02', 0.02, -0.04, 0.05);
		R.rot('Head', 0.04 - 0.08 * smooth((t - 0.9) / 0.4) * (1 - smooth((t - 1.6) / 0.3)), 0, 0.08);
		s.root.updateMatrixWorld(true);
		this.feet(s, P, this.pole, s.root.rotation.y, 0.12, -0.03, 0.03, 0.15, 0.2);
		this.bodyHand(P, 1, 0);
		if (t < 1.7)
		{
			// right hand: to the lips (0..0.9 s), out towards the player (0.9..1.7 s)
			const tg = P.targets.handR;
			P.bodyPt('Head', -0.03, 0.03, 0.12, this.v1);
			P.bodyPt('RightArm', -0.12, 0.12, 0.45, this.v2);
			tg.copy(this.v1).lerp(this.v2, smooth((t - 0.9) / 0.8));
			P.bodyPt('RightArm', -0.4, -0.35, 0.1, this.v3);
			P.arm(-1, tg, this.v3);
			P.handOn.R = true;
		}
		else
		{
			const u = clamp01((t - 1.7) / 1.9);
			const wv = Math.sin(TAU * 2 * u) * Math.sin(Math.PI * u);
			R.rot('RightArm', -0.95 * Math.sin(Math.PI * Math.min(1, u * 1.4 + 0.3)), 0, -0.55);
			R.rot('RightForeArm', -1.1, 0.45 * wv, 0);
		}
	}

	/** Leg / arm swing for walking (FK only, as VipPrivateDance.gait). */
	private gait(P: DancePoser, phase: number, amp: number, arms: number): void
	{
		const R = P.rig;
		const sw = Math.sin(TAU * phase), cw = Math.cos(TAU * phase);
		const swing = 0.36 * amp;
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
}
