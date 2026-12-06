/**
 * RealismLocomotion.ts: procedural locomotion layer for the player (updateOrder 8.8).
 *
 * Sits on top of the Sketchbook clips, after the idle layer (8.65) and the door / vehicle poses (8.7), before
 * jiggle (8.95). Adds, with smoothed weights so nothing pops:
 *   - walk / run: forward lean from ground speed, bank into turns, a small vertical bob of the torso, the
 *     head counter-rotated so the view stays level
 *   - jump: knees tucked while rising, legs reaching for the ground while falling, arms out for balance
 *   - landing: a short knee / spine dip scaled by the impact speed
 *   - aiming: a braced, slightly forward chest, plus a recoil kick on every shot that settles back
 *   - entering / exiting vehicles: a crouch dip layered on the vehicle pose
 *
 * Non-accumulating: bones go through the RealismBoneIK pose guard. When another system already posed the
 * character this frame (vehicle poses) the layer goes on top of that pose and re-records the guard.
 * Player only, allocation-free per frame. Turn off with world.realismLocomotion.enabled = false.
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { findRig, Rig, freshWorld, rotateWorld, guardBegin, guardEnd, guardRelease } from './RealismBoneIK';
import { Idle } from '../characters/character_states/Idle';
import { EnteringVehicle } from '../characters/character_states/vehicles/EnteringVehicle';
import { ExitingVehicle } from '../characters/character_states/vehicles/ExitingVehicle';

const UP = new THREE.Vector3(0, 1, 0);
const fwd = new THREE.Vector3(), side = new THREE.Vector3(), tmpV = new THREE.Vector3();
const dq = new THREE.Quaternion();

function damp(cur: number, target: number, rate: number, dt: number): number
{
	return cur + (target - cur) * (1 - Math.exp(-rate * dt));
}

interface LocoState
{
	rig: Rig;
	bones: THREE.Object3D[];
	lean: number; bank: number; bob: number; phase: number;
	air: number; airVel: number; land: number;
	aim: number; kick: number; lastShot: number;
	veh: number; vehT: number;
	yaw: number; yawRate: number;
	grounded: boolean; lastVy: number;
	posing: boolean;
}

export class LocomotionSystem implements IUpdatable
{
	public updateOrder: number = 8.8;
	public enabled: boolean = true;
	private world: any;
	private st: LocoState = null;
	private ch: any = null;

	constructor(ctx: any)
	{
		this.world = ctx.world;
		this.world.realismLocomotion = this;
	}

	private player(): any
	{
		const ir = this.world.inputManager ? this.world.inputManager.inputReceiver : null;
		if (!ir) return null;
		if (ir.characterCapsule !== undefined) return ir;
		return ir.controllingCharacter || null;
	}

	private release(): void
	{
		if (this.st && this.st.posing) guardRelease(this.st.bones);
		if (this.st) this.st.posing = false;
	}

	private stateFor(ch: any): LocoState
	{
		if (this.ch === ch && this.st) return this.st;
		this.release();
		const rig = findRig(ch);
		if (!rig || !rig.ok) { this.ch = ch; this.st = null; return null; }
		const bones: THREE.Object3D[] = [];
		const add = (b: THREE.Object3D) => { if (b && bones.indexOf(b) < 0) bones.push(b); };
		add(rig.spine); add(rig.chest); add(rig.neck); add(rig.head);
		add(rig.thighL); add(rig.shinL); add(rig.thighR); add(rig.shinR);
		add(rig.upperArmL); add(rig.upperArmR);
		this.ch = ch;
		this.st = { rig, bones, lean: 0, bank: 0, bob: 0, phase: 0, air: 0, airVel: 0, land: 0, aim: 0, kick: 0, lastShot: -10,
			veh: 0, vehT: 0, yaw: Math.atan2(ch.orientation ? ch.orientation.x : 0, ch.orientation ? ch.orientation.z : 1), yawRate: 0,
			grounded: true, lastVy: 0, posing: false };
		return this.st;
	}

	public update(timeStep: number): void
	{
		const w = this.world;
		if (!this.enabled) { this.release(); return; }
		const ch = this.player();
		if (!ch || ch.isDead || !ch.charState) { this.release(); return; }
		const s = this.stateFor(ch);
		if (!s) return;
		const paused = w.realismPaused === true;
		const dt = paused ? 0 : Math.min(0.1, Math.max(0, timeStep || 0));

		// --- who else posed this character this frame
		const ca = w.realismCharAnim;
		if (ca && ca.seqs) for (let i = 0; i < ca.seqs.length; i++) if (ca.seqs[i] && ca.seqs[i].ent === ch) { this.release(); return; }
		const ia = w.realismIdle;
		const ia_a = ia && ia.actors && typeof ia.actors.get === 'function' ? ia.actors.get(ch) : null;
		if (ia_a && ia_a.posing && ia_a.w > 0.001) { this.release(); return; }
		const rs = w.realismStatus;
		try { if (rs && ((rs.isDown && rs.isDown(ch)) || (rs.isCuffed && rs.isCuffed(ch)))) { this.release(); return; } } catch (e) { /* ignore */ }
		const vehiclePosed = !!(ca && ca.posed && typeof ca.posed.has === 'function' && ca.posed.has(ch));
		const inVehicleState = !!(ch.occupyingSeat || ch.controlledObject !== undefined || ch.vehicleEntryInstance);
		if (inVehicleState && !vehiclePosed) { this.release(); return; }

		// --- inputs
		const body = ch.characterCapsule && ch.characterCapsule.body;
		const vx = body ? body.velocity.x : 0, vy = body ? body.velocity.y : 0, vz = body ? body.velocity.z : 0;
		const speed = inVehicleState ? 0 : Math.sqrt(vx * vx + vz * vz);
		const grounded = inVehicleState || ch.rayHasHit !== false;
		const o = ch.orientation;
		const yaw = o ? Math.atan2(o.x, o.z) : s.yaw;
		let dy = yaw - s.yaw;
		while (dy > Math.PI) dy -= 2 * Math.PI;
		while (dy < -Math.PI) dy += 2 * Math.PI;
		s.yaw = yaw;
		if (dt > 0) s.yawRate = damp(s.yawRate, dy / dt, 8, dt);

		// landing impact
		if (grounded && !s.grounded && s.lastVy < -3) s.land = Math.min(1, (-s.lastVy - 3) / 9 + 0.35);
		s.grounded = grounded;
		s.lastVy = vy;
		s.land = damp(s.land, 0, 7, dt);

		// targets
		const sprint = speed > 4.2 ? 1 : 0;
		const idle = ch.charState instanceof Idle;
		const leanT = grounded && !idle ? Math.min(1, speed / 6) * (sprint ? 0.16 : 0.07) : 0;
		const bankT = grounded && speed > 1 ? Math.max(-0.14, Math.min(0.14, -s.yawRate * 0.035 * Math.min(1, speed / 5))) : 0;
		s.lean = damp(s.lean, leanT, 6, dt);
		s.bank = damp(s.bank, bankT, 6, dt);
		if (grounded && speed > 0.5) s.phase += dt * (2.2 + speed * 0.55) * Math.PI;
		s.bob = damp(s.bob, grounded ? Math.min(1, speed / 5) : 0, 6, dt);
		s.air = damp(s.air, grounded ? 0 : 1, grounded ? 12 : 7, dt);
		s.airVel = damp(s.airVel, vy, 10, dt);

		let gun = false;
		const wp = w.realismWeapons;
		try { gun = !!(wp && typeof wp.holdsGun === 'function' && wp.holdsGun(ch) === true); } catch (e) { gun = false; }
		const aiming = gun && ch.aimDirection !== null && ch.aimDirection !== undefined;
		s.aim = damp(s.aim, aiming ? 1 : gun ? 0.4 : 0, 9, dt);
		const ls = wp ? Number((wp as any).lastShot) : -10;
		if (gun && isFinite(ls) && ls !== s.lastShot) { if (s.lastShot > -10) s.kick = Math.min(1.4, s.kick + 0.8); s.lastShot = ls; }
		s.kick = damp(s.kick, 0, 14, dt);

		const st = ch.charState;
		const entering = st instanceof EnteringVehicle, exiting = st instanceof ExitingVehicle;
		if (entering || exiting) s.vehT += dt; else s.vehT = 0;
		const vehT = entering || exiting ? Math.sin(Math.min(1, s.vehT / 0.9) * Math.PI) : 0;
		s.veh = damp(s.veh, vehT, 10, dt);

		const total = Math.abs(s.lean) + Math.abs(s.bank) + s.bob + s.air + s.land + s.aim + s.kick + s.veh;
		if (total < 0.002 && !vehiclePosed) { this.release(); return; }

		// --- pose
		if (!vehiclePosed) guardBegin(s.bones);
		s.posing = true;
		const rig = s.rig;
		freshWorld(rig.spine || rig.hips);
		ch.updateMatrixWorld(true);
		ch.getWorldDirection(fwd); fwd.y = 0;
		if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1);
		fwd.normalize();
		side.crossVectors(UP, fwd).normalize();   // rotating about `side` by +a tips the top towards `fwd`

		const bob = Math.sin(s.phase * 2) * 0.025 * s.bob;
		const spinePitch = s.lean + bob + s.land * 0.22 + s.aim * 0.05 + s.veh * 0.18 - s.air * 0.05;
		const chestPitch = s.lean * 0.5 - s.kick * 0.09 + s.aim * 0.03;
		rot(rig.spine, side, spinePitch);
		rot(rig.spine, fwd, s.bank);
		rot(rig.chest, side, chestPitch);
		rot(rig.chest, fwd, s.bank * 0.5 + Math.sin(s.phase) * 0.02 * s.bob);
		// head keeps the gaze level
		rot(rig.neck || rig.head, side, -(spinePitch + chestPitch) * 0.65 + s.kick * 0.04);
		rot(rig.neck || rig.head, fwd, -s.bank * 0.8);

		// legs: tuck rising, reach falling, dip on landing / vehicle crouch
		const rising = s.airVel > 0 ? 1 : 0;
		const tuck = s.air * (rising ? 0.55 : 0.25) + s.land * 0.35 + s.veh * 0.3;
		const reach = s.air * (rising ? 0 : Math.min(0.3, -s.airVel * 0.03));
		rot(rig.thighL, side, -(tuck - reach));
		rot(rig.thighR, side, -(tuck * 0.8 - reach));
		rot(rig.shinL, side, tuck * 1.3);
		rot(rig.shinR, side, tuck * 1.1);
		// arms out for balance in the air
		if (!gun)
		{
			rot(rig.upperArmL, fwd, -s.air * 0.35);
			rot(rig.upperArmR, fwd, s.air * 0.35);
		}
		guardEnd(s.bones);
	}
}

function rot(bone: THREE.Object3D, axis: THREE.Vector3, angle: number): void
{
	if (!bone || Math.abs(angle) < 1e-4) return;
	dq.setFromAxisAngle(axis, angle);
	rotateWorld(bone, dq, 1);
}

/** RealismWorldBuilder: registers the layer (sets world.realismLocomotion). */
export function buildLocomotion(ctx: any): LocomotionSystem
{
	const sys = new LocomotionSystem(ctx);
	ctx.world.registerUpdatable(sys);
	return sys;
}
