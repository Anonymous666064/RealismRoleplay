/*
 * RealismCharAnim.ts  [B, door + driving rework F]
 * -----------------------------------------------
 * Procedural character animation layered on top of the animation mixer (late pass, updateOrder 8.7: after the
 * characters' (1, where the mixer runs), vehicles' (2), weapons' (3.5), first person (4.5), doors' (7), NPCs'
 * (8) and ragdoll (8.6) updates, so nothing overwrites it before the frame is drawn, and every pose is computed
 * from fresh world matrices).
 *
 * Every bone this file poses goes through the pose guard (RealismBoneIK guardBegin / guardEnd): if no clip
 * track rewrote a bone since our last write, its animation pose is restored before we pose it again. So a pose
 * is always "animation pose + this frame's offset", never accumulated over frames.
 *
 *  - Doors, player (RealismDoors.toggle -> doorUsed(info, opening, 'player'), info.index = the door):
 *      align   the player slides / turns into a stand point beside the handle, facing it (first person: the
 *              view turns too); pull = stand a little towards the latch, out of the leaf's sweep
 *      reach   the hand on the latch side (a held gun keeps the right hand: left then) goes to the handle,
 *              palm on the knob (DoorSystem.gripPoint: the real knob of the leaf's CURRENT transform, on
 *              the player's face of the leaf); fingers curl when the rig has finger bones
 *      press   the handle is pressed down 2-3 cm
 *      swing   the anim system drives the leaf (DoorSystem.beginDrive / setOpenAmount): the leaf's open
 *              amount follows an eased curve and the hand target is the handle at that exact open amount,
 *              so the hand stays on the handle all the way; the body follows the handle at a fixed
 *              distance (a leash: steps forward when pushing, back when pulling, never into the leaf)
 *      release the hand lets go, the door finishes on its own (endDrive), the arm returns to the animation
 *    About 1.0-1.3 s. Movement input (W/A/S/D, jump) interrupts at once: the door is handed back and the arm
 *    blends out in 0.15 s. Closing is the same with the handle on whichever face the player is on. Double
 *    doors: the leaf next to the player is driven, the partner follows in sync. Roll-up and hangar doors
 *    have no handle: the palm pushes the panel (lifts it / slides the leaf) and follows it until out of reach.
 *    A locked door: the player tries the handle (doorLocked()).
 *  - Doors, NPCs (doorUsed(info, true, 'npc')): the cheap version, one IK chain, no align, no fingers: the hand
 *    follows the door's real handle for 0.6 s while the door animates itself. Only within 40 m of the player.
 *  - Vehicles (Sketchbook states): opening the door = hand on the handle, feet planted (the Mixamo models have
 *    no door clip and would walk in place); climbing in = crouch and legs fold into the seat; climbing out =
 *    the reverse; driving = both palms on the steering wheel rim, turning with it (no cross-over up to
 *    ~95 degrees of wheel), elbows down and out, at most a tiny head look into the turn. The spine, chest and
 *    hips are never touched while driving. Passengers (Sitting) are not posed.
 *
 * Root cause of the old driving torso twist: a spine "lean" (rotateWorld on the spine about the car's forward
 * axis, steer * 0.12 + lateral g * 0.08) applied on top of the bone's CURRENT rotation every frame. The
 * driving clip has no track for the torso bone on the models where it showed, so the mixer never put it back
 * and the lean was integrated frame after frame: the upper body kept rotating while you steered and stayed
 * twisted. Now there is no spine lean at all and the pose guard makes every procedural pose non-accumulating.
 *
 * Config (realism-config.js, optional): charAnim: { doors: true, npcDoors: true, vehicles: true,
 *   doorRealism: true, doorTime: 1, doorAlign: true, fingerCurl: true, fpDoorLook: true, driveHeadLook: 0.1 }.
 *   driveLean is ignored (kept readable for old configs).
 */

import * as THREE from 'three';
import { RealismCtx } from './RealismContext';
import { findRig, Rig, freshWorld, solveTwoBone, worldPos, rotateWorld, limbLength, guardBegin, guardEnd, guardRelease,
	reachPalm, palmPoint, curlFingers, fingerBones } from './RealismBoneIK';
import { OpenVehicleDoor } from '../characters/character_states/vehicles/OpenVehicleDoor';
import { EnteringVehicle } from '../characters/character_states/vehicles/EnteringVehicle';
import { ExitingVehicle } from '../characters/character_states/vehicles/ExitingVehicle';
import { Driving } from '../characters/character_states/vehicles/Driving';

const DEFAULTS = { doors: true, npcDoors: true, vehicles: true, doorRealism: true, doorTime: 1, doorAlign: true, fingerCurl: true,
	fpDoorLook: true, driveHeadLook: 0.1, driveLean: 0 };

/** NPC (and doorRealism: false) reach: the hand follows a door point for a short time. */
interface Reach
{
	ent: any;                 // Character or NPC body
	npc: boolean;
	handle: THREE.Vector3;    // world point the hand goes to (when idx < 0)
	push: THREE.Vector3;      // horizontal push direction (away from the character when opening)
	idx: number;              // door index (DoorSystem, hinged doors), -1 = use handle / push
	side: number;
	t: number;
	dur: number;
	bones: THREE.Object3D[];
}

/** The player's full door sequence. */
export interface DoorSeq
{
	ent: any;
	idx: number;
	kind: string;
	opening: boolean;
	locked: boolean;
	palmDoor: boolean;        // roll-up / hangar: no handle
	side: number;             // face of the leaf the player is on (DoorSystem.sideOf)
	along: number;            // palm doors: grip position along the door
	height: number;           // palm doors: grip height (rollup: above the panel edge, hangar: above the floor)
	left: boolean;            // gripping hand
	pull: boolean;
	s0: number; sRel: number;
	t: number;
	tAlign: number; tReach0: number; tReach1: number; tGrip: number; tSwing: number; tEnd: number;
	startX: number; startZ: number; standX: number; standZ: number;
	align: boolean;
	leash: number; swingX: number; swingZ: number; swingSet: boolean;
	maxStep: number;
	driving: boolean;
	released: boolean;
	relT: number;             // time the hand let go, -1 before
	relPoint: THREE.Vector3;
	relBlend: number;
	interrupted: boolean;
	reachable: boolean;
	armLen: number;
	palm: number;
	scale: number;
	bones: THREE.Object3D[];
	lastGrip: THREE.Vector3;
	contactErr: number;       // last palm-to-grip distance while in contact (tests / stats)
	contact: boolean;
	lastS: number;
	sideOff: number;          // signed lateral offset of the gripping shoulder (+ = left)
	reachH: number;           // horizontal shoulder -> grip distance wanted
}

const Y = new THREE.Vector3(0, 1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const g1 = new THREE.Vector3(), g2 = new THREE.Vector3(), vf = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const IDQ = new THREE.Quaternion();

export class CharacterAnimSystem
{
	public updateOrder: number = 8.7;
	public settings: any;
	public stats = { doorReaches: 0, npcDoorReaches: 0, doorDrives: 0, doorInterrupts: 0, lockedTries: 0, maxContactErr: 0 };
	/** the player's running door sequences (one per character) */
	public seqs: DoorSeq[] = [];

	private ctx: RealismCtx;
	private world: any;
	private reaches: Reach[] = [];
	private posed = new Map<any, THREE.Object3D[]>();     // vehicle-posed characters -> guarded bones

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		const user = ctx.cfg ? (ctx.cfg as any).charAnim : null;
		this.settings = {};
		for (const k in DEFAULTS) if (DEFAULTS.hasOwnProperty(k)) this.settings[k] = (DEFAULTS as any)[k];
		if (user && typeof user === 'object') for (const k in user) if (user.hasOwnProperty(k)) this.settings[k] = user[k];
		this.world.realismCharAnim = this;
	}

	// -----------------------------------------------------------------------
	// doors: entry points (RealismDoors.ts)
	// -----------------------------------------------------------------------

	/** RealismDoors.ts: a door was toggled. `who` = 'npc' for an NPC walking through, else the player. */
	public doorUsed(info: any, opening: boolean, who?: string): void
	{
		if (!info || typeof info.x !== 'number') return;
		if (who === 'npc') { if (this.settings.npcDoors !== false) this.npcDoor(info); return; }
		if (this.settings.doors === false) return;
		const p = this.player();
		if (p === null) return;
		const ds = this.doorSystem();
		if (this.settings.doorRealism !== false && ds && typeof info.index === 'number' && info.index >= 0 && typeof ds.beginDrive === 'function')
		{
			if (this.startSeq(p, ds, info.index, opening, false)) { this.stats.doorReaches++; return; }
		}
		// simple reach (doorRealism off, or no hand-driven door API): the door animates itself
		this.startReach(p, false, info, opening);
		if (p.aimDirection === null || p.aimDirection === undefined)
		{
			v1.set(info.x - p.position.x, 0, info.z - p.position.z);
			if (v1.lengthSq() > 1e-4 && typeof p.setOrientation === 'function') p.setOrientation(v1.normalize(), false);
		}
		this.stats.doorReaches++;
	}

	/** RealismDoors.ts: the player pressed E at a locked door: try the handle (press it, nothing opens). */
	public doorLocked(info: any): void
	{
		if (!info || this.settings.doors === false || this.settings.doorRealism === false) return;
		const p = this.player();
		const ds = this.doorSystem();
		if (p === null || !ds || typeof info.index !== 'number' || typeof ds.gripPoint !== 'function') return;
		if (this.startSeq(p, ds, info.index, false, true)) this.stats.lockedTries++;
	}

	/** True while the player is in a door sequence. */
	public get busy(): boolean { return this.seqs.length > 0; }

	private doorSystem(): any
	{
		return (this.ctx as any).doors || this.world.realismDoors || null;
	}

	// -----------------------------------------------------------------------
	// doors: the player's sequence
	// -----------------------------------------------------------------------

	private startSeq(ch: any, ds: any, idx: number, opening: boolean, locked: boolean): boolean
	{
		const pose = ds.doorPose(idx);
		if (!pose || !this.onFoot(ch)) return false;
		const rig = findRig(ch);
		if (!rig || !rig.ok) return false;
		// one sequence per character: hand the previous door back
		for (let i = this.seqs.length - 1; i >= 0; i--) if (this.seqs[i].ent === ch) { this.endSeq(this.seqs[i], true); this.seqs.splice(i, 1); }
		for (let i = this.reaches.length - 1; i >= 0; i--) if (this.reaches[i].ent === ch) { guardRelease(this.reaches[i].bones); this.reaches.splice(i, 1); }

		freshWorld(ch);
		ch.updateMatrixWorld(true);
		const armLen = limbLength(rig.upperArmR, rig.lowerArmR, rig.handR) || 0.55;
		const scale = Math.max(0.3, Math.min(3, armLen / 0.58));              // 1 = a normal adult
		const kind = pose.kind;
		const palmDoor = kind !== 'hinged';
		const side = ds.sideOf(idx, ch.position.x, ch.position.z);
		const tgt = locked ? pose.s : (opening ? 1 : 0);
		const s0 = pose.s;

		// palm doors: where along the door, how high
		let along = pose.w / 2, height = 0;
		if (palmDoor)
		{
			const c = Math.cos(pose.rot), s = Math.sin(pose.rot);
			const lx = (ch.position.x - pose.x) * c - (ch.position.z - pose.z) * s;
			along = Math.max(0.3, Math.min(pose.w - 0.3, lx));
			const hipY = rig.hips ? worldPos(rig.hips, v1).y : ch.position.y;
			if (kind === 'rollup')
			{
				const lift = smooth(s0) * (pose.h - 0.3);
				// opening: palm on the panel at hip height; closing: the bottom edge
				height = opening ? Math.max(0.05, hipY + 0.05 - pose.y - lift) : 0.05;
			}
			else height = Math.max(0.6, Math.min(1.6, hipY + 0.15 - pose.y));
		}

		// push or pull: does the grip move away from the player as the door goes to its target?
		ds.gripPoint(idx, s0, side, g1, along, height);
		const sp = Math.max(0, Math.min(1, s0 + (tgt >= s0 ? 0.08 : -0.08)));
		ds.gripPoint(idx, sp, side, g2, along, height);
		v1.set(g1.x - ch.position.x, 0, g1.z - ch.position.z);
		v2.set(g2.x - g1.x, 0, g2.z - g1.z);
		const pull = !locked && kind === 'hinged' && v1.dot(v2) < 0;

		// leaf normal towards the player, facing = into the leaf, and that facing's left
		const yawNow = kind === 'hinged' ? pose.yaw : pose.rot;
		const nX = Math.sin(yawNow) * side, nZ = Math.cos(yawNow) * side;
		const fX = -nX, fZ = -nZ;
		const lX = fZ, lZ = -fX;
		// hand: hinged = the one on the latch side; palm doors = the one nearer the grip; a held gun keeps the right hand
		let left: boolean;
		if (kind === 'hinged')
		{
			const ax = Math.cos(pose.yaw), az = -Math.sin(pose.yaw);           // hinge -> latch along the leaf
			left = ax * lX + az * lZ > 0;
		}
		else left = rig.upperArmL ? worldPos(rig.upperArmL, v3).distanceToSquared(g1) < worldPos(rig.upperArmR, v4).distanceToSquared(g1) : false;
		if (this.holdingGun(ch)) left = true;
		if (left && !(rig.upperArmL && rig.lowerArmL && rig.handL)) left = false;
		if (!left && !rig.handR) return false;

		// stand point: the grip in front of the gripping shoulder, at a comfortable reach
		const upper = left ? rig.upperArmL : rig.upperArmR;
		worldPos(upper, v5);
		ch.getWorldDirection(v4); v4.set(v4.z, 0, -v4.x);                     // the character's left now
		const so = Math.abs((v5.x - ch.position.x) * v4.x + (v5.z - ch.position.z) * v4.z);
		const sideOff = Math.max(0.08 * scale, Math.min(0.3 * scale, so || 0.18 * scale));
		const dy = v5.y - g1.y;
		const rch = armLen * 1.14 * 0.88;                                      // arm + palm, elbow a little bent
		let hz = Math.sqrt(Math.max(0, rch * rch - dy * dy - sideOff * sideOff * 0.1));
		hz = Math.max(0.28 * scale, Math.min(0.7 * scale, hz));
		const hs = left ? 1 : -1;
		let standX = g1.x - fX * hz - lX * sideOff * hs;
		let standZ = g1.z - fZ * hz - lZ * sideOff * hs;
		if (pull)
		{
			// out of the leaf's sweep: a little towards the latch
			const ax = Math.cos(pose.yaw), az = -Math.sin(pose.yaw);
			standX += ax * 0.14 * scale; standZ += az * 0.14 * scale;
		}
		const sdx = standX - ch.position.x, sdz = standZ - ch.position.z;
		let dist = Math.sqrt(sdx * sdx + sdz * sdz);
		const maxAlign = 1.1 * scale;
		if (dist > maxAlign) { standX = ch.position.x + sdx / dist * maxAlign; standZ = ch.position.z + sdz / dist * maxAlign; dist = maxAlign; }
		const align = this.settings.doorAlign !== false && dist > 0.02;

		// timeline (seconds)
		const k = Math.max(0.5, Math.min(2, Number(this.settings.doorTime) || 1));
		const tAlign = align ? Math.max(0.12, Math.min(0.4, dist / 2)) * k : 0;
		const tReach0 = tAlign * 0.4;
		const tReach1 = tAlign + 0.2 * k;
		const tGrip = tReach1 + (palmDoor ? 0.04 : 0.08) * k;
		const swing = locked ? 0.3 : (palmDoor ? 0.55 : 0.48);
		const tSwing = tGrip + swing * k;
		const tEnd = tSwing + 0.18 * k;

		let sRel = s0;
		if (!locked)
		{
			if (kind === 'hinged') sRel = opening ? Math.max(s0, pull ? 0.52 : 0.6) : Math.min(s0, pull ? 0.2 : 0.12);
			else sRel = Math.max(0, Math.min(1, s0 + (tgt - s0) * Math.min(1, pose.speed * swing * 1.2 + 0.02)));
		}

		const bones = rig.all.concat(fingerBones(rig));
		const seq: DoorSeq = {
			ent: ch, idx: idx, kind: kind, opening: opening, locked: locked, palmDoor: palmDoor, side: side, along: along, height: height,
			left: left, pull: pull, s0: s0, sRel: sRel, t: 0, tAlign: tAlign, tReach0: tReach0, tReach1: tReach1, tGrip: tGrip, tSwing: tSwing, tEnd: tEnd,
			startX: ch.position.x, startZ: ch.position.z, standX: standX, standZ: standZ, align: align,
			leash: hz, swingX: 0, swingZ: 0, swingSet: false, maxStep: 0.9 * scale,
			driving: false, released: false, relT: -1, relPoint: new THREE.Vector3(), relBlend: 1, interrupted: false, reachable: true,
			armLen: armLen, palm: armLen * 0.14, scale: scale, bones: bones, lastGrip: new THREE.Vector3().copy(g1), contactErr: 0, contact: false,
			lastS: s0, sideOff: sideOff * hs, reachH: hz,
		};
		if (!locked && sRel !== s0 && ds.beginDrive(idx, this)) { seq.driving = true; ds.setOpenAmount(idx, s0, this); this.stats.doorDrives++; }
		this.seqs.push(seq);
		return true;
	}

	/** Hands the door back and stops posing (finished, interrupted or replaced). */
	private endSeq(q: DoorSeq, restore: boolean): void
	{
		const ds = this.doorSystem();
		if (q.driving && ds) { try { ds.endDrive(q.idx, this); } catch (e) { /* ignore */ } }
		q.driving = false;
		if (restore) guardRelease(q.bones);
	}

	private letGo(q: DoorSeq, target: THREE.Vector3, blend: number): void
	{
		q.released = true; q.relT = q.t; q.relPoint.copy(target); q.relBlend = blend;
		if (q.driving) { const ds = this.doorSystem(); if (ds) ds.endDrive(q.idx, this); q.driving = false; }
	}

	private updateSeq(q: DoorSeq, dt: number): boolean
	{
		const ch = q.ent;
		const ds = this.doorSystem();
		const rs = this.world.realismStatus;
		if (!ds || !this.onFoot(ch) || (rs && (rs.isDown(ch) || rs.isCuffed(ch)))) { this.endSeq(q, true); return false; }
		const rig = findRig(ch);
		if (!rig || !rig.ok) { this.endSeq(q, true); return false; }
		q.t += dt;

		// movement input interrupts: hand the door back, blend the arm out quickly
		if (!q.interrupted && q.t > 0.1 && this.movePressed(ch))
		{
			q.interrupted = true;
			this.stats.doorInterrupts++;
			if (!q.released) this.letGo(q, q.lastGrip, this.reachBlend(q, q.t - dt));
			else if (q.driving) { ds.endDrive(q.idx, this); q.driving = false; }
			q.tEnd = Math.min(q.tEnd, q.t + 0.15);
		}
		if (q.t >= q.tEnd) { this.endSeq(q, true); return false; }

		guardBegin(q.bones);
		if (ch.parent) freshWorld(ch.parent);
		ch.updateMatrixWorld(true);

		// ---- door open amount (driven by the hand) and the grip point at exactly that amount
		const pose = ds.doorPose(q.idx);
		let s = pose ? pose.s : q.lastS;
		if (q.driving)
		{
			const u = q.t >= q.tGrip ? Math.min(1, (q.t - q.tGrip) / Math.max(1e-3, q.tSwing - q.tGrip)) : 0;
			s = q.s0 + (q.sRel - q.s0) * smoother(u);
			ds.setOpenAmount(q.idx, s, this);
		}
		q.lastS = s;
		const grip = ds.gripPoint(q.idx, s, q.side, g1, q.along, q.height);
		// press: the handle goes down a little, then springs back as the latch frees (locked: rattles twice)
		if (!q.palmDoor)
		{
			let press = 0;
			if (q.locked) press = q.t > q.tReach1 ? Math.abs(Math.sin((q.t - q.tReach1) / Math.max(0.05, q.tSwing - q.tReach1) * Math.PI * 2)) : 0;
			else if (q.t > q.tReach1 - 0.04) press = q.t < q.tGrip ? (q.t - q.tReach1 + 0.04) / (q.tGrip - q.tReach1 + 0.04) : Math.max(0, 1 - (q.t - q.tGrip) / 0.15);
			grip.y -= 0.025 * q.scale * Math.max(0, Math.min(1, press));
		}
		q.lastGrip.copy(grip);

		// ---- body: align to the stand point, then follow the grip on a leash, face the grip
		this.moveBody(q, ch, grip, dt);

		// ---- arm
		const upper = q.left ? rig.upperArmL : rig.upperArmR, lower = q.left ? rig.lowerArmL : rig.lowerArmR, hand = q.left ? rig.handL : rig.handR;
		worldPos(upper, v2);
		const reach = q.armLen + q.palm;
		if (!q.released)
		{
			const b = this.reachBlend(q, q.t);
			// contact lost (out of reach) or swing over: let go, the door finishes on its own
			if (q.t >= q.tReach1 && v2.distanceTo(grip) > reach * 0.995) { if (q.t < q.tGrip) q.reachable = false; this.letGo(q, grip, b); }
			else if (q.t >= q.tSwing) this.letGo(q, grip, b);
		}
		const blend = q.released ? q.relBlend * smooth(1 - (q.t - q.relT) / Math.max(0.05, q.tEnd - q.relT)) : this.reachBlend(q, q.t);
		const target = q.released ? q.relPoint : grip;
		q.contact = false;
		if (blend > 0.001)
		{
			const dS = v2.distanceTo(target);
			// clamp out-of-reach targets towards the shoulder (the reach gesture still reads)
			v3.copy(target);
			if (dS > reach * 0.98) v3.copy(v2).addScaledVector(v1.copy(target).sub(v2), reach * 0.98 / dS);
			// elbow: down and out to the hand's side
			this.side(ch, v4);
			v5.copy(v2).addScaledVector(Y, -q.armLen).addScaledVector(v4, (q.left ? 1 : -1) * q.armLen * 0.55);
			reachPalm(rig, q.left, v3, v5, blend, q.palm);
			if (this.settings.fingerCurl !== false)
			{
				const curl = q.released ? blend : Math.max(0, Math.min(1, (q.t - (q.tReach1 - 0.1)) / 0.14));
				curlFingers(rig, q.left, curl * (q.palmDoor ? 0.35 : 1));
			}
			// small head look at the hand target (third person; first person hides the head)
			if (rig.head && this.world.realismFirstPerson !== true) this.headLook(ch, rig, target, 0.45 * blend);
			q.contact = !q.released && q.t >= q.tGrip && q.t <= q.tSwing;
			if (q.contact)
			{
				palmPoint(lower, hand, q.palm, v1);
				q.contactErr = v1.distanceTo(grip);
				if (q.contactErr > this.stats.maxContactErr) this.stats.maxContactErr = q.contactErr;
			}
		}
		guardEnd(q.bones);
		return true;
	}

	/** Reach blend 0..1 over the timeline (before release). */
	private reachBlend(q: DoorSeq, t: number): number
	{
		if (t <= q.tReach0) return 0;
		return smooth((t - q.tReach0) / Math.max(1e-3, q.tReach1 - q.tReach0));
	}

	private moveBody(q: DoorSeq, ch: any, grip: THREE.Vector3, dt: number): void
	{
		let tx = ch.position.x, tz = ch.position.z;
		if (q.align && q.t <= q.tAlign)
		{
			const u = smooth(q.t / Math.max(1e-3, q.tAlign));
			tx = q.startX + (q.standX - q.startX) * u;
			tz = q.startZ + (q.standZ - q.startZ) * u;
		}
		else if (q.align && !q.swingSet && q.t - dt <= q.tAlign) { tx = q.standX; tz = q.standZ; }
		if (!q.released && q.t >= q.tGrip && !q.locked)
		{
			if (!q.swingSet) { q.swingSet = true; q.swingX = tx; q.swingZ = tz; q.leash = Math.max(0.3 * q.scale, Math.hypot(tx - grip.x, tz - grip.z)); }
			// leash: keep the grip at the same horizontal distance (steps forward pushing, back pulling)
			const dx = tx - grip.x, dz = tz - grip.z;
			const d = Math.sqrt(dx * dx + dz * dz);
			if (d > 1e-4)
			{
				let wx = grip.x + dx / d * q.leash, wz = grip.z + dz / d * q.leash;
				const ox = wx - q.swingX, oz = wz - q.swingZ;
				const ol = Math.sqrt(ox * ox + oz * oz);
				if (ol > q.maxStep) { wx = q.swingX + ox / ol * q.maxStep; wz = q.swingZ + oz / ol * q.maxStep; }
				tx = wx; tz = wz;
			}
		}
		if (dt > 0 && (Math.abs(tx - ch.position.x) > 1e-6 || Math.abs(tz - ch.position.z) > 1e-6)) this.placeBody(ch, tx, tz);
		// face so the grip is straight in front of the gripping shoulder (not while aiming: the weapon owns the facing)
		if (!q.released && (ch.aimDirection === null || ch.aimDirection === undefined))
		{
			v1.set(grip.x - ch.position.x, 0, grip.z - ch.position.z);
			const dl = v1.length();
			if (dl > 1e-3)
			{
				v1.multiplyScalar(1 / dl);
				const o = Math.max(-dl * 0.9, Math.min(dl * 0.9, q.sideOff));
				const phi = -Math.asin(o / dl);                       // f = D rotated by -atan(o / h)
				const c = Math.cos(phi), sn = Math.sin(phi);
				v1.set(v1.x * c + v1.z * sn, 0, -v1.x * sn + v1.z * c);
				if (q.align && q.t < q.tAlign)
				{
					if (typeof ch.setOrientation === 'function') ch.setOrientation(v1, false);      // the character's own turn spring
				}
				else
				{
					// from the reach on: turned here, applied this frame (the shoulder must not lag behind the grip)
					ch.getWorldDirection(v2);
					const a0 = Math.atan2(v2.x, v2.z), a1 = Math.atan2(v1.x, v1.z);
					let da = a1 - a0;
					while (da > Math.PI) da -= Math.PI * 2;
					while (da < -Math.PI) da += Math.PI * 2;
					const a = a0 + da * Math.min(1, dt * 16);
					v1.set(Math.sin(a), 0, Math.cos(a));
					if (typeof ch.setOrientation === 'function') ch.setOrientation(v1, true);
					if (Math.abs(da) > 1e-5 && dt > 0)
					{
						ch.lookAt(ch.position.x + v1.x, ch.position.y, ch.position.z + v1.z);
						ch.updateMatrixWorld(true);
					}
				}
				if (this.world.realismFirstPerson === true && this.settings.fpDoorLook !== false) this.turnView(v1, dt, q.t < q.tReach1, !(q.align && q.t < q.tAlign));
			}
		}
	}

	/** Moves the player's capsule (and model) to (x, z) without a jump in the interpolation. */
	private placeBody(ch: any, x: number, z: number): void
	{
		const cap = ch.characterCapsule;
		const body = cap && cap.body ? cap.body : null;
		if (body)
		{
			body.position.x = x; body.position.z = z;
			if (body.previousPosition) { body.previousPosition.x = x; body.previousPosition.z = z; }
			if (body.interpolatedPosition) { body.interpolatedPosition.x = x; body.interpolatedPosition.z = z; }
			if (body.velocity) { body.velocity.x = 0; body.velocity.z = 0; }
		}
		ch.position.x = x; ch.position.z = z;
		ch.updateMatrixWorld(true);
	}

	/** First person: turn the view towards a horizontal direction (and look down a little while reaching). */
	private turnView(dir: THREE.Vector3, dt: number, reaching: boolean, exact: boolean): void
	{
		const co = this.world.cameraOperator;
		if (!co || typeof co.theta !== 'number') return;
		const want = Math.atan2(-dir.x, -dir.z) * 180 / Math.PI;
		let d = want - co.theta;
		while (d > 180) d -= 360;
		while (d < -180) d += 360;
		co.theta += exact ? d : d * Math.min(1, dt * 10);   // exact: the body sets the facing (first person body = view)
		if (reaching && typeof co.phi === 'number' && co.phi < 16) co.phi += (16 - co.phi) * Math.min(1, dt * 6);
	}

	private headLook(ch: any, rig: Rig, target: THREE.Vector3, amount: number): void
	{
		if (amount <= 0.01) return;
		ch.getWorldDirection(v4); v4.y = 0;
		if (v4.lengthSq() < 1e-6) return;
		v4.normalize();
		worldPos(rig.head, v5);
		v1.copy(target).sub(v5);
		const len = v1.length();
		if (len < 1e-4) return;
		v1.multiplyScalar(1 / len);
		q1.setFromUnitVectors(v4, v1);
		const ang = 2 * Math.acos(Math.min(1, Math.abs(q1.w)));
		const f = ang > 0.6 ? 0.6 / ang : 1;                     // at most ~35 degrees
		q1.copy(IDQ).slerp(vq.setFromUnitVectors(v4, v1), f * amount);
		rotateWorld(rig.head, q1, 1);
	}

	// -----------------------------------------------------------------------
	// doors: NPCs (cheap) and the simple reach
	// -----------------------------------------------------------------------

	private npcDoor(info: any): void
	{
		const npcs = this.world.realismNPCs;
		if (!npcs || typeof npcs.visible !== 'function') return;
		let best: any = null, bd = 2.6 * 2.6;
		const list: any[] = npcs.visible();
		for (let i = 0; i < list.length; i++)
		{
			const b = list[i];
			if (!b.alive || !b.root) continue;
			const dx = b.root.position.x - info.x, dz = b.root.position.z - info.z;
			const d = dx * dx + dz * dz;
			if (d < bd) { bd = d; best = b; }
		}
		if (best === null) return;
		// only close to the player: nobody sees the others
		const p = this.player();
		if (p !== null && p.position.distanceToSquared(best.root.position) > 40 * 40) return;
		this.startReach(best, true, info, true);
		this.stats.npcDoorReaches++;
	}

	private startReach(ent: any, npc: boolean, info: any, opening: boolean): void
	{
		for (let i = 0; i < this.reaches.length; i++) if (this.reaches[i].ent === ent) { guardRelease(this.reaches[i].bones); this.reaches.splice(i, 1); break; }
		const root: THREE.Object3D = npc ? ent.root : ent;
		// the handle: on the door line, nearest the character, a little inside the frame
		const c = Math.cos(info.rot || 0), s = Math.sin(info.rot || 0);
		const ax = c, az = -s;                                  // along the door
		const half = Math.max(0.2, (Number(info.width) || 1) * 0.5);
		const px = root.position.x - info.x, pz = root.position.z - info.z;
		const along = Math.max(-half * 0.75, Math.min(half * 0.75, px * ax + pz * az));
		const hx = info.x + ax * along, hz = info.z + az * along;
		// normal pointing away from the character
		let nx = -az, nz = ax;
		if ((root.position.x - hx) * nx + (root.position.z - hz) * nz > 0) { nx = -nx; nz = -nz; }
		const rig = findRig(npc ? root : ent);
		let hy = (Number(info.y) || root.position.y) + 1.0;
		if (rig && rig.hips) { root.updateMatrixWorld(true); hy = worldPos(rig.hips, v1).y + 0.05; }
		const ds = this.doorSystem();
		const idx = typeof info.index === 'number' && ds && typeof ds.gripPoint === 'function' && info.kind === 'hinged' ? info.index : -1;
		const side = idx >= 0 ? ds.sideOf(idx, root.position.x, root.position.z) : 1;
		const r: Reach = { ent: ent, npc: npc, handle: new THREE.Vector3(hx - nx * 0.04, hy, hz - nz * 0.04),
			push: new THREE.Vector3(opening ? nx : -nx, 0, opening ? nz : -nz), idx: idx, side: side, t: 0, dur: npc ? 0.6 : 0.8,
			bones: rig && rig.all ? rig.all : [] };
		this.reaches.push(r);
	}

	private updateReach(r: Reach, dt: number): boolean
	{
		r.t += dt;
		if (r.t >= r.dur) { guardRelease(r.bones); return false; }
		const ent = r.ent;
		if (r.npc ? (!ent.alive || !ent.agent) : !this.onFoot(ent)) { guardRelease(r.bones); return false; }
		const rs = this.world.realismStatus;
		if (rs && (rs.isDown(ent) || rs.isCuffed(ent))) { guardRelease(r.bones); return false; }
		const root: THREE.Object3D = r.npc ? ent.root : ent;
		const rig = findRig(r.npc ? root : ent);
		if (!rig || !rig.ok) return false;
		const x = r.t / r.dur;
		const blend = Math.pow(Math.sin(Math.PI * Math.min(1, x * 1.15)), 0.6);
		guardBegin(r.bones);
		root.updateMatrixWorld(true);
		const armLen = limbLength(rig.upperArmR, rig.lowerArmR, rig.handR) || 0.55;
		if (r.idx >= 0)
		{
			// the real handle, following the leaf as the door animates itself
			const ds = this.doorSystem();
			const pose = ds ? ds.doorPose(r.idx) : null;
			if (pose) ds.gripPoint(r.idx, pose.s, r.side, v1); else v1.copy(r.handle);
		}
		else
		{
			// push / pull: the hand follows the door a little in the second half
			const travel = Math.max(0, (x - 0.35) / 0.65);
			v1.copy(r.handle).addScaledVector(r.push, travel * armLen * 0.35);
		}
		// which hand: the free one nearer the handle (a held gun keeps the right hand)
		const gun = !r.npc && this.holdingGun(ent);
		let left = gun;
		if (!gun && rig.upperArmL && rig.lowerArmL)
		{
			const dl = worldPos(rig.upperArmL, v2).distanceToSquared(v1);
			const dr = worldPos(rig.upperArmR, v3).distanceToSquared(v1);
			left = dl < dr;
		}
		const upper = left ? rig.upperArmL : rig.upperArmR, lower = left ? rig.lowerArmL : rig.lowerArmR, hand = left ? rig.handL : rig.handR;
		if (upper && lower && blend > 0.001)
		{
			// don't reach further than the arm: clamp the target towards the shoulder
			worldPos(upper, v2);
			v3.copy(v1).sub(v2);
			const d = v3.length();
			if (d > armLen * 0.98) v1.copy(v2).addScaledVector(v3, (armLen * 0.98) / d);
			// elbow down and out
			this.side(root, v4);
			v5.copy(v2).addScaledVector(Y, -armLen).addScaledVector(v4, (left ? 1 : -1) * armLen * 0.6);
			solveTwoBone(upper, lower, hand, v1, v5, blend);
		}
		guardEnd(r.bones);
		return true;
	}

	// -----------------------------------------------------------------------
	// vehicles
	// -----------------------------------------------------------------------

	private updateVehicleChar(ch: any, dt: number): boolean
	{
		const st: any = ch.charState;
		if (!st) return false;
		const isOpen = st instanceof OpenVehicleDoor, isEnter = st instanceof EnteringVehicle, isExit = st instanceof ExitingVehicle;
		const isDrive = st instanceof Driving;
		if (!isOpen && !isEnter && !isExit && !isDrive) return false;      // passengers (Sitting) etc.: not posed
		const sa: any = ch.charState;
		const rig = findRig(ch);
		if (!rig || !rig.ok) return false;
		const bones = this.posed.get(ch) || rig.all.concat(fingerBones(rig));
		guardBegin(bones);
		// the character is parented to the vehicle, which moved after Character.update(): refresh from the top
		if (ch.parent) freshWorld(ch.parent);
		ch.updateMatrixWorld(true);
		const fwd = ch.getWorldDirection(vf);
		fwd.y = 0;
		if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
		fwd.normalize();

		if (isOpen)
		{
			if (!hasClip(ch, 'open_door_standing_left')) this.plantFeet(rig, fwd, 1);   // fallback clip walks in place
			const seat = sa.seat;
			if (seat && seat.door && seat.door.doorObject)
			{
				const t = Number(sa.timer) || 0;
				let reach = 0;
				if (t < 0.3) reach = t / 0.3; else if (t < 0.75) reach = 1; else reach = Math.max(0, 1 - (t - 0.75) / 0.3);
				freshWorld(seat.door.doorObject);
				worldPos(seat.door.doorObject, v1);
				v1.y = worldPos(rig.hips, v2).y + 0.08;
				this.reachArm(rig, ch, v1, reach, false);
			}
		}
		else if (isEnter || isExit)
		{
			if (!hasClip(ch, isEnter ? 'sit_down_left' : 'stand_up_left'))
			{
				const len = Math.max(0.3, (Number(sa.animationLength) || 1) - (sa.animData && Number(sa.animData.end_early) || 0));
				let p = Math.max(0, Math.min(1, (Number(sa.timer) || 0) / len));
				if (isExit) p = 1 - p;
				// p: 0 standing outside .. 1 seated
				const sit = smooth((p - 0.25) / 0.6);
				this.seatLegs(rig, fwd, sit);
				// duck under the roof on the way in / out (guarded: never accumulates)
				const duck = Math.sin(Math.PI * Math.min(1, p * 1.1)) * 0.45;
				const chest = rig.chest || rig.spine;
				if (chest && duck > 0.01)
				{
					const axis = v5.crossVectors(Y, fwd).normalize();
					q1.setFromAxisAngle(axis, duck);
					rotateWorld(chest, q1, 1);
				}
			}
		}
		else this.drivePose(ch, rig, sa);
		guardEnd(bones);
		return true;
	}

	/**
	 * The rim point at local angle `want`; when the shoulder can't reach it (a big turn on a far wheel) the hand
	 * slides back along the rim towards `home` (its unturned spot) to the first point it reaches.
	 */
	private rimPoint(wheel: THREE.Object3D, R: number, want: number, home: number, shoulder: THREE.Object3D, reach: number, out: THREE.Vector3): void
	{
		if (shoulder) worldPos(shoulder, v4);
		let d = home - want;
		while (d > Math.PI) d -= Math.PI * 2;
		while (d < -Math.PI) d += Math.PI * 2;
		for (let k = 0; k <= 6; k++)
		{
			const th = want + d * k / 6;
			out.set(R * Math.cos(th), R * Math.sin(th), 0); wheel.localToWorld(out);
			if (!shoulder || out.distanceTo(v4) <= reach * 0.97) return;
		}
	}

	/** Driving: palms on the wheel rim, turning with it; a tiny head look. Spine / chest / hips untouched. */
	private drivePose(ch: any, rig: Rig, sa: any): void
	{
		const seat = sa.seat;
		const veh: any = seat ? seat.vehicle : null;
		const wheel: THREE.Object3D = veh ? veh.steeringWheel : null;
		const steer = veh && veh.steeringSimulator ? Number(veh.steeringSimulator.position) || 0 : 0;
		const look = Math.max(0, Math.min(0.2, Number(this.settings.driveHeadLook) || 0));
		if (rig.head && look > 0 && Math.abs(steer) > 0.01 && this.world.realismFirstPerson !== true)
		{
			// the character's up (follows the car's roll / pitch), yaw into the turn (left = + steer)
			v1.set(0, 1, 0).transformDirection(ch.matrixWorld);
			q1.setFromAxisAngle(v1, Math.max(-1, Math.min(1, steer / 0.8)) * look);
			rotateWorld(rig.head, q1, 1);
		}
		if (!wheel || !wheel.parent) return;
		freshWorld(wheel);
		const R = this.wheelRadius(wheel);
		const a = wheel.rotation.z;
		const ac = Math.max(-1.65, Math.min(1.65, a));             // hands follow the wheel up to ~95 degrees, then slide
		const palm = (limbLength(rig.upperArmR, rig.lowerArmR, rig.handR) || 0.55) * 0.14;
		// rim points at 9 and 3 o'clock, turned with the wheel (clamped angle): which point is the left hand's is decided
		// on the UNTURNED wheel, so the hands never swap mid-turn
		let leftBase = 0;
		if (rig.upperArmL)
		{
			g1.set(R * Math.cos(-a), R * Math.sin(-a), 0); wheel.localToWorld(g1);
			g2.set(-R * Math.cos(-a), -R * Math.sin(-a), 0); wheel.localToWorld(g2);
			worldPos(rig.upperArmL, v3);
			if (v3.distanceToSquared(g1) > v3.distanceToSquared(g2)) leftBase = Math.PI;
		}
		const reach = (limbLength(rig.upperArmR, rig.lowerArmR, rig.handR) || 0.55) + palm;
		this.rimPoint(wheel, R, leftBase + ac - a, leftBase - a, rig.upperArmL || rig.upperArmR, reach, v1);
		this.rimPoint(wheel, R, leftBase + Math.PI + ac - a, leftBase + Math.PI - a, rig.upperArmR, reach, v2);
		this.side(ch, v5);
		if (rig.upperArmL && rig.lowerArmL && rig.handL)
		{
			worldPos(rig.upperArmL, v3);
			v3.addScaledVector(Y, -0.4).addScaledVector(v5, 0.35);
			reachPalm(rig, true, v1, v3, 1, palm);
			if (this.settings.fingerCurl !== false) curlFingers(rig, true, 0.9);
		}
		worldPos(rig.upperArmR, v3);
		v3.addScaledVector(Y, -0.4).addScaledVector(v5, -0.35);
		reachPalm(rig, false, v2, v3, 1, palm);
		if (this.settings.fingerCurl !== false) curlFingers(rig, false, 0.9);
	}

	private wheelRadius(wheel: any): number
	{
		if (wheel.__realismRimR !== undefined) return wheel.__realismRimR;
		let r = 0.17;
		try
		{
			const g = wheel.geometry || (wheel.children && wheel.children[0] ? wheel.children[0].geometry : null);
			if (g)
			{
				if (!g.boundingSphere && g.computeBoundingSphere) g.computeBoundingSphere();
				if (g.boundingSphere && g.boundingSphere.radius > 0.05 && g.boundingSphere.radius < 0.5) r = g.boundingSphere.radius * 0.92;
			}
		}
		catch (e) { r = 0.17; }
		wheel.__realismRimR = r;
		return r;
	}

	/** Feet straight under the hips (cancels a walk cycle while standing still). */
	private plantFeet(rig: Rig, fwd: THREE.Vector3, blend: number): void
	{
		this.legTo(rig.thighL, rig.shinL, rig.footL, fwd, 0, blend);
		this.legTo(rig.thighR, rig.shinR, rig.footR, fwd, 0, blend);
	}

	/** Legs between standing (sit 0) and seated: thigh forward, shin down (sit 1). */
	private seatLegs(rig: Rig, fwd: THREE.Vector3, sit: number): void
	{
		this.legTo(rig.thighL, rig.shinL, rig.footL, fwd, sit, 1);
		this.legTo(rig.thighR, rig.shinR, rig.footR, fwd, sit, 1);
	}

	private legTo(thigh: THREE.Object3D, shin: THREE.Object3D, foot: THREE.Object3D, fwd: THREE.Vector3, sit: number, blend: number): void
	{
		if (!thigh || !shin) return;
		worldPos(thigh, v1);
		const a = worldPos(shin, v2).distanceTo(v1);
		const b = foot ? worldPos(foot, v3).distanceTo(v2) : a;
		// standing foot target and seated foot target
		v3.copy(v1).addScaledVector(Y, -(a + b) * 0.985).addScaledVector(fwd, (a + b) * 0.03);
		v2.copy(v1).addScaledVector(fwd, a * 0.95).addScaledVector(Y, -b * 0.95);
		v3.lerp(v2, sit);
		v2.copy(v1).addScaledVector(fwd, a * 2).addScaledVector(Y, -a * 0.3);          // knee forward
		solveTwoBone(thigh, shin, foot, v3, v2, blend);
	}

	private reachArm(rig: Rig, root: THREE.Object3D, target: THREE.Vector3, blend: number, preferLeft: boolean): void
	{
		if (blend <= 0.001) return;
		let left = preferLeft;
		if (rig.upperArmL && rig.lowerArmL)
		{
			const dl = worldPos(rig.upperArmL, v2).distanceToSquared(target);
			const dr = worldPos(rig.upperArmR, v3).distanceToSquared(target);
			left = dl < dr;
		}
		const upper = left ? rig.upperArmL : rig.upperArmR, lower = left ? rig.lowerArmL : rig.lowerArmR, hand = left ? rig.handL : rig.handR;
		const armLen = limbLength(upper, lower, hand) || 0.55;
		worldPos(upper, v2);
		this.side(root, v4);
		v5.copy(v2).addScaledVector(Y, -armLen).addScaledVector(v4, (left ? 1 : -1) * armLen * 0.6);
		solveTwoBone(upper, lower, hand, target, v5, blend);
	}

	/** The root's left direction (world, horizontal). */
	private side(root: THREE.Object3D, out: THREE.Vector3): THREE.Vector3
	{
		root.getWorldDirection(out);
		out.set(out.z, 0, -out.x);
		if (out.lengthSq() < 1e-8) out.set(1, 0, 0);
		return out.normalize();
	}

	// -----------------------------------------------------------------------
	// helpers
	// -----------------------------------------------------------------------

	private player(): any
	{
		const im = this.world.inputManager;
		const r: any = im ? im.inputReceiver : null;
		if (r && r.characterCapsule !== undefined) return r;
		if (this.world.cameraOperator && this.world.cameraOperator.characterCaller) return this.world.cameraOperator.characterCaller;
		return null;
	}

	private onFoot(ch: any): boolean
	{
		return !!ch && ch.characterCapsule !== undefined && !ch.occupyingSeat && ch.controlledObject === undefined && !ch.vehicleEntryInstance && !ch.isDead;
	}

	private movePressed(ch: any): boolean
	{
		const a = ch && ch.actions;
		if (!a) return false;
		return !!((a.up && a.up.isPressed) || (a.down && a.down.isPressed) || (a.left && a.left.isPressed) || (a.right && a.right.isPressed) || (a.jump && a.jump.isPressed));
	}

	private holdingGun(ch: any): boolean
	{
		const w = this.world.realismWeapons;
		if (!w) return false;
		try { return typeof w.holdsGun === 'function' ? w.holdsGun(ch) === true : false; }
		catch (e) { return false; }
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const paused = this.world.realismPaused === true;
		const dt = paused ? 0 : Math.min(0.1, Math.max(0, timeStep || 0));
		for (let i = this.seqs.length - 1; i >= 0; i--)
		{
			let keep = false;
			const q = this.seqs[i];
			try { keep = this.updateSeq(q, dt); }
			catch (e) { keep = false; try { this.endSeq(q, true); } catch (e2) { /* ignore */ } }
			if (!keep) { const j = this.seqs.indexOf(q); if (j >= 0) this.seqs.splice(j, 1); }
		}
		for (let i = this.reaches.length - 1; i >= 0; i--) if (!this.updateReach(this.reaches[i], dt)) this.reaches.splice(i, 1);
		if (this.settings.vehicles !== false)
		{
			const chars: any[] = this.world.characters || [];
			for (let i = 0; i < chars.length; i++)
			{
				const ch = chars[i];
				if (!ch || ch.isDead) continue;
				let posed = false;
				if (ch.occupyingSeat || ch.vehicleEntryInstance || ch.controlledObject !== undefined || (ch.charState && ch.parent !== this.world.graphicsWorld))
				{
					try { posed = this.updateVehicleChar(ch, dt); } catch (e) { posed = false; /* one bad frame never breaks the game */ }
				}
				if (posed) { if (!this.posed.has(ch)) { const r = findRig(ch); this.posed.set(ch, r && r.all ? r.all.concat(fingerBones(r)) : []); } }
				else if (this.posed.has(ch)) { guardRelease(this.posed.get(ch)); this.posed.delete(ch); }
			}
		}
	}
}

const vq = new THREE.Quaternion();

function smooth(x: number): number
{
	const t = Math.max(0, Math.min(1, x));
	return t * t * (3 - 2 * t);
}

function smoother(x: number): number
{
	const t = Math.max(0, Math.min(1, x));
	return t * t * t * (t * (t * 6 - 15) + 10);
}

/** True when the character's model has its own clip of that name (the boxman); the Mixamo models don't. */
function hasClip(ch: any, name: string): boolean
{
	const list: any = ch.animations || [];
	const cache = list.__realismClips || (list.__realismClips = {});
	if (cache[name] !== undefined) return cache[name];
	let ok = false;
	for (let i = 0; i < list.length; i++) if (list[i] && list[i].name === name) { ok = true; break; }
	cache[name] = ok;
	return ok;
}
