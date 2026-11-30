/**
 * [AD] Realistic driving for the car the player drives: engine, clutch, gearbox, differentials, brakes, tyres.
 *
 * Ported to cannon.js from Patch "realistic-car" src/car.js (MIT, (c) 2026 Patch), which itself ports, all MIT:
 *  - the tyre (Pacejka curve set by its falloff, combined slip by normalised slip, load sensitivity, relaxation)
 *    from Godot Advanced Vehicle by Dechode (third-party/LICENSE-godot-advanced-vehicle.txt);
 *  - the gearbox logic, damping ratios, anti-roll bars, brake balance, ABS, traction control and steering assists
 *    from Godot Easy Vehicle Physics by David Shoemaker, Dechode and Baron Wittman
 *    (third-party/LICENSE-godot-easy-vehicle-physics.txt);
 *  - what counts as upside down and the hop that turns the car back over from folio-2025 by Bruno Simon
 *    (third-party/LICENSE-folio-2025.txt).
 * The Rapier body of the original is the Sketchbook cannon chassis here. The suspension (spring rate from a ride
 * frequency, damping ratios, bump / rebound, anti-roll bars, bump stop) stays in RealismCarPhysics, which already does
 * it per wheel per step; this file replaces its tyre pass for a player-driven car.
 *
 * How it runs: RealismCarPhysics.step (the RaycastVehicle preStep, 60 Hz) does the rays + suspension, then calls
 * RealismDrive.solve(dt). Wheel spin and tyre forces are integrated at a FIXED substep (vehicles.substepHz, 480 Hz by
 * default, 240 Hz on the low preset) with a linearised implicit update, so a wheel can lock or spin up without
 * blowing up; the averaged tyre forces go to the chassis once per physics step at the contacts.
 *
 * Units: the tune is in real units for a 1200 kg car with 0.33 m wheels. Torques, inertias and brakes are scaled to the
 * chassis' physics mass and wheel radius (the stock Sketchbook car is 50 kg with 0.25 m wheels), so accelerations and
 * speeds are the real car's. Gearing is worked out from topSpeedKmh, so any wheel size reaches the same top speed.
 *
 * Old per-car knobs keep working (RealismVehicleTuning): engineForce -> torque (x/500), topSpeedFactor -> top speed,
 * maxSteerVal -> lock, steeringMass -> steering rate, brakeFactor -> brake torque, wheel frictionSlip -> grip,
 * physics preset (sedan / suv / truck / sports / police) -> drive preset below, car.drive ('awd' | 'rwd' | 'fwd').
 * Per vehicle (realism-vehicles.js `handling: { ... }`, put on car.realismHandling): any DRIVE_DEFAULTS key, plus
 * drive: 'rwd' | 'fwd' | 'awd'.
 *
 * Config (realism-config.js -> vehicles): realisticHandling (true), assists ('normal' | 'off' | 'full'), abs (true),
 * tractionControl (true), gearbox ('auto' | 'manual': E up, Q down), substepHz (480), handling { ...DRIVE_DEFAULTS },
 * impacts { enabled, minSpeed }. localStorage 'realism.driving' = { realisticHandling?, assists?, gearbox? } wins.
 *
 * Damage hook: every significant collision of any car calls
 *   window.RealismVehicleDamage.onImpact(vehicle, impulseMagnitude, worldPoint)
 * when that exists. impulseMagnitude in N*s of the chassis' physics mass; worldPoint is a reused THREE.Vector3 (copy it).
 */
import * as CANNON from 'cannon';
import * as THREE from 'three';

/** Allocation-free Body.getVelocityAtWorldPoint (cannon's makes a new Vec3 per call). */
export function velAtWorldPoint(body: CANNON.Body, p: CANNON.Vec3, out: CANNON.Vec3): CANNON.Vec3
{
	const rx = p.x - body.position.x, ry = p.y - body.position.y, rz = p.z - body.position.z;
	const w = body.angularVelocity, v = body.velocity;
	out.set(v.x + w.y * rz - w.z * ry, v.y + w.z * rx - w.x * rz, v.z + w.x * ry - w.y * rx);
	return out;
}

const RPMK = 60 / (2 * Math.PI);
const G = 9.81;

export interface Surface { mu: number; alpha: number; kappa: number; falloff: number; scrub: number; rolling: number; }
/** 0 tarmac (roads, pavements, floors), 1 dirt (bare / sandy ground), 2 grass. */
export const SURFACE_NAMES = ['tarmac', 'dirt', 'grass'];
export const SURFACES: Surface[] = [
	{ mu: 1.2, alpha: 0.13, kappa: 0.11, falloff: 0.82, scrub: 0.3, rolling: 0.012 },
	{ mu: 0.86, alpha: 0.24, kappa: 0.2, falloff: 0.9, scrub: 0.4, rolling: 0.03 },
	{ mu: 0.66, alpha: 0.28, kappa: 0.24, falloff: 0.85, scrub: 0.45, rolling: 0.05 },
];
// Pacejka shape (C) and stiffness (B) per surface, from its falloff
const SURF_C: number[] = [], SURF_B: number[] = [];
for (let i = 0; i < SURFACES.length; i++)
{
	const C = (Math.PI - Math.asin(SURFACES[i].falloff)) / (Math.PI / 2);
	SURF_C.push(C); SURF_B.push(Math.tan(Math.PI / (2 * C)));
}

/** How much of a tyre's peak force it makes at normalised slip s (1 = the peak). */
export function slipCurve(s: number, C: number, B: number): number { return Math.sin(C * Math.atan(B * s)); }

export interface DriveTune
{
	mass: number; refRadius: number;
	torque: number; torqueCurve: number[][]; idle: number; redline: number; launch: number;
	engineInertia: number; engineBrake: number;
	gears: number[]; reverse: number; reverseMaxKmh: number; topSpeedKmh: number; shiftTime: number; efficiency: number;
	frontDrive: number; limitedSlip: number; diffLimit: number;
	brakeTorque: number; brakeFront: number; handbrakeTorque: number; handbrakeDrag: number; coastBrake: number; coastSpeed: number;
	dragArea: number;
	gripScale: number; loadSensitivity: number; relaxation: number; wheelInertia: number;
	lock: number; steerRate: number;
	flipWait: number; hop: number;
}

/** A sensible car in real units (1200 kg, 0.33 m wheels). */
export const DRIVE_DEFAULTS: DriveTune = {
	mass: 1200, refRadius: 0.33,
	torque: 340, torqueCurve: [[1000, 0.62], [2500, 0.86], [4500, 1], [6000, 0.97], [7200, 0.74]], idle: 1000, redline: 7000, launch: 3200,
	engineInertia: 0.16, engineBrake: 0.018,
	gears: [3.42, 2.26, 1.68, 1.29, 1.03], reverse: 3.3, reverseMaxKmh: 32, topSpeedKmh: 175, shiftTime: 0.16, efficiency: 0.9,
	frontDrive: 0.4, limitedSlip: 900, diffLimit: 500,
	brakeTorque: 4200, brakeFront: 0.62, handbrakeTorque: 3200, handbrakeDrag: 0.12, coastBrake: 0.08, coastSpeed: 5,
	dragArea: 0.72,
	gripScale: 1, loadSensitivity: 0.13, relaxation: 0.3, wheelInertia: 1.1,
	lock: 0.6, steerRate: 3.6,
	flipWait: 2.5, hop: 4.5,
};

/** Per physics preset (RealismCarPhysics presets). */
export const DRIVE_PRESETS: { [k: string]: Partial<DriveTune> } = {
	sedan: {},
	suv: { torque: 380, topSpeedKmh: 165, dragArea: 0.95, brakeTorque: 4400, frontDrive: 0.45 },
	truck: { torque: 450, topSpeedKmh: 150, redline: 5600, torqueCurve: [[1000, 0.75], [2000, 0.95], [3200, 1], [4600, 0.9], [5600, 0.7]], gears: [3.8, 2.4, 1.6, 1.2, 0.95], dragArea: 1.15, brakeTorque: 4100, frontDrive: 0 },
	sports: { torque: 470, topSpeedKmh: 215, redline: 7600, torqueCurve: [[1000, 0.6], [3000, 0.85], [5200, 1], [6800, 0.96], [7600, 0.8]], gears: [3.3, 2.2, 1.65, 1.3, 1.07], frontDrive: 0, brakeTorque: 4900, dragArea: 0.62, steerRate: 4 },
	police: { torque: 430, topSpeedKmh: 205, brakeTorque: 4800, frontDrive: 0, steerRate: 3.9 },
};

export interface DriveSettings
{
	realisticHandling: boolean; assists: string; gearbox: string; substepHz: number;
	handling: any; impactsEnabled: boolean; impactMinSpeed: number; version: number;
}
let DS: DriveSettings = null;
const DLS = 'realism.driving';

export function readDriveSettings(): DriveSettings
{
	if (DS) return DS;
	let v: any = {};
	try { const w: any = typeof window !== 'undefined' ? window : {}; v = (w.REALISM_CONFIG && w.REALISM_CONFIG.vehicles) || {}; } catch (e) { v = {}; }
	const imp = v.impacts && typeof v.impacts === 'object' ? v.impacts : {};
	const s: DriveSettings = {
		realisticHandling: v.realisticHandling !== false,
		assists: v.assists === 'off' || v.assists === 'full' ? v.assists : 'normal',
		gearbox: v.gearbox === 'manual' ? 'manual' : 'auto',
		substepHz: typeof v.substepHz === 'number' && v.substepHz >= 120 ? Math.min(2000, v.substepHz) : 480,
		handling: v.handling && typeof v.handling === 'object' ? v.handling : null,
		impactsEnabled: imp.enabled !== false,
		impactMinSpeed: typeof imp.minSpeed === 'number' ? imp.minSpeed : 3,
		version: 1,
	};
	try
	{
		const ls = typeof localStorage !== 'undefined' ? localStorage.getItem(DLS) : null;
		if (ls)
		{
			const o = JSON.parse(ls);
			if (typeof o.realisticHandling === 'boolean') s.realisticHandling = o.realisticHandling;
			if (o.assists === 'off' || o.assists === 'normal' || o.assists === 'full') s.assists = o.assists;
			if (o.gearbox === 'auto' || o.gearbox === 'manual') s.gearbox = o.gearbox;
		}
	}
	catch (e) { /* no storage */ }
	DS = s;
	return s;
}
export function saveDriveSettings(): void
{
	try { if (typeof localStorage !== 'undefined' && DS) localStorage.setItem(DLS, JSON.stringify({ realisticHandling: DS.realisticHandling, assists: DS.assists, gearbox: DS.gearbox })); } catch (e) { /* no storage */ }
}
/** For tests and the settings UI: patch the settings (null re-reads config + storage). */
export function setDriveSettings(patch: any): void
{
	if (patch === null) { DS = null; return; }
	const s = readDriveSettings();
	for (const k in patch) if (patch.hasOwnProperty(k)) (s as any)[k] = patch[k];
	s.version++;
}

function clamp(x: number, a: number, b: number): number { return x < a ? a : (x > b ? b : x); }

/** Low preset? (cheaper substeps). Read through the world's RealismPerformance, never throws. */
export function isLowPreset(world: any): boolean
{
	try { const p = world && world.realismPerformance; const c = p && (p as any).ctx; return !!(c && c.presetName === 'low'); } catch (e) { return false; }
}

interface DWheel
{
	idx: number; front: boolean; left: boolean; r: number; mc: number;
	spin: number; slipAngle: number; slipRatio: number; slip: number;
	surface: number; surfT: number; inContact: boolean; load: number;
	vx: number; vz: number; fx: number; fy: number; avgX: number; avgY: number;
	// steered forward / left axes on the ground, contact point (world)
	ax: number; ay: number; az: number; lx: number; ly: number; lz: number;
	cx: number; cy: number; cz: number;
	inertia: number; brakeMax: number; steerAngle: number; braking: number;
}

// scratch (no allocation per step)
const vF = new CANNON.Vec3(), vL = new CANNON.Vec3(), vU = new CANNON.Vec3(), vP = new CANNON.Vec3(), vR = new CANNON.Vec3(), vI = new CANNON.Vec3();
const AX_X = new CANNON.Vec3(1, 0, 0), AX_Y = new CANNON.Vec3(0, 1, 0), AX_Z = new CANNON.Vec3(0, 0, 1);

export class RealismDrive
{
	public car: any; public ph: any; public rv: any;
	public t: DriveTune = null;
	public wheels: DWheel[] = [];
	// state
	public gear = 1; public nextGear = 0; public shifting = 0; public sinceShift = 1;
	public rpm = 1000; public throttleOut = 0; public tractionCut = 0; public steer = 0;
	public speed = 0; public forwardSpeed = 0; public sideSpeed = 0; public yawRate = 0; public upY = 1;
	public wheelsOnGround = 0; public airborne = false;
	public upsideDown = false; public upWait = 0; public righting = 0; public flips = 0; public stuckFor = 0;
	public input = { throttle: 0, brake: 0, handbrake: 0, steer: 0 };
	public active = false;
	public shifts = 0;
	public stats = { steps: 0, substeps: 0 };
	// derived (resolveTune)
	private massScale = 1; private finalDrive = 3.9; private radius = 0.25; private engInertia = 0; private torqueScale = 1;
	private dragK = 0; private lsd = 0; private lsdMax = 0; private hbTorque = 0; private engBrake = 0;
	private driveWheelCount = 4;
	private forwardRequest = false; private reverseRequest = false;
	private gearUpWas = false; private gearDownWas = false;
	// change detection
	private kPreset = ''; private kEngine = NaN; private kTop = NaN; private kSteer = NaN; private kSteerMass = NaN; private kBrake = NaN;
	private kGrip = NaN; private kDrive = ''; private kMass = NaN; private kHandling: any = undefined; private kVersion = -1; private kRadius = NaN;
	private lowCheck = 0; private low = false;

	constructor(ph: any)
	{
		this.ph = ph; this.car = ph.car; this.rv = ph.rv;
		const wis = this.rv.wheelInfos;
		for (let i = 0; i < wis.length; i++)
		{
			const c = wis[i].chassisConnectionPointLocal;
			this.wheels.push({ idx: i, front: c.z >= 0, left: c.x > 0, r: wis[i].radius || 0.25, mc: 1,
				spin: 0, slipAngle: 0, slipRatio: 0, slip: 0, surface: 0, surfT: i * 0.04, inContact: false, load: 0,
				vx: 0, vz: 0, fx: 0, fy: 0, avgX: 0, avgY: 0, ax: 0, ay: 0, az: 1, lx: 1, ly: 0, lz: 0, cx: 0, cy: 0, cz: 0,
				inertia: 0.03, brakeMax: 1, steerAngle: 0, braking: 0 });
		}
	}

	/** True when this car is player-driven and the realistic model should run. */
	public wanted(): boolean
	{
		const car = this.car;
		if (!readDriveSettings().realisticHandling) return false;
		if (car.realismNoDriveModel) return false;
		return car.controllingCharacter !== undefined && car.controllingCharacter !== null;
	}

	/** Switching between the old tyre pass and this one: hand the wheel spin over. */
	public begin(): void
	{
		this.active = true;
		const ws = this.ph.wheels;
		for (let i = 0; i < this.wheels.length; i++) { const w = this.wheels[i]; w.spin = ws[i] ? ws[i].omega : 0; w.slipAngle = 0; }
		this.gear = this.forwardSpeedNow() < -0.5 ? -1 : 1; this.nextGear = 0; this.shifting = 0; this.sinceShift = 1;
		this.tractionCut = 0; this.upWait = 0; this.righting = 0; this.stuckFor = 0;
		this.steer = 0;
	}
	public end(): void
	{
		this.active = false;
		const ws = this.ph.wheels;
		for (let i = 0; i < this.wheels.length; i++) if (ws[i]) ws[i].omega = this.wheels[i].spin;
		this.throttleOut = 0;
	}

	private forwardSpeedNow(): number { const b = this.rv.chassisBody; b.quaternion.vmult(AX_Z, vF); return vF.dot(b.velocity); }

	/** The tune for this car: defaults <- preset <- config handling <- per vehicle <- tuning knobs. Only when something changed. */
	private resolveTune(): void
	{
		const car = this.car, ph = this.ph, S = readDriveSettings();
		const body = this.rv.chassisBody;
		const wi0 = this.rv.wheelInfos[0];
		const grip = wi0 ? (wi0.frictionSlip || 0.8) : 0.8;
		const radius = wi0 ? (wi0.radius || 0.25) : 0.25;
		const drive = typeof car.drive === 'string' ? car.drive : 'awd';
		if (this.t && this.kPreset === ph.presetName && this.kEngine === car.engineForce && this.kTop === car.topSpeedFactor && this.kSteer === car.maxSteerVal
			&& this.kSteerMass === car.steeringMass && this.kBrake === car.brakeFactor && this.kGrip === grip && this.kDrive === drive && this.kMass === body.mass
			&& this.kHandling === car.realismHandling && this.kVersion === S.version && this.kRadius === radius) return;
		this.kPreset = ph.presetName; this.kEngine = car.engineForce; this.kTop = car.topSpeedFactor; this.kSteer = car.maxSteerVal; this.kSteerMass = car.steeringMass;
		this.kBrake = car.brakeFactor; this.kGrip = grip; this.kDrive = drive; this.kMass = body.mass; this.kHandling = car.realismHandling; this.kVersion = S.version; this.kRadius = radius;
		const t: any = {};
		const D: any = DRIVE_DEFAULTS;
		for (const k in D) if (D.hasOwnProperty(k)) t[k] = D[k];
		const layers: any[] = [DRIVE_PRESETS[ph.presetName] || {}, S.handling || {}, car.realismHandling || {}];
		let driveStr = drive === 'rwd' ? 'rwd' : (drive === 'fwd' ? 'fwd' : '');
		for (let li = 0; li < layers.length; li++)
		{
			const L = layers[li];
			for (const k in L)
			{
				if (!L.hasOwnProperty(k) || !D.hasOwnProperty(k)) { if (k === 'drive' && typeof L[k] === 'string') driveStr = L[k]; continue; }
				if (typeof D[k] === 'number' && typeof L[k] === 'number' && isFinite(L[k])) t[k] = L[k];
				else if (k === 'gears' && L[k] instanceof Array && L[k].length > 0 && L[k].every((g: any) => typeof g === 'number' && g > 0)) t[k] = L[k].slice();
				else if (k === 'torqueCurve' && L[k] instanceof Array && L[k].length > 1) t[k] = L[k];
			}
			if (L.drive === 'rwd' || L.drive === 'fwd' || L.drive === 'awd') driveStr = L.drive;
		}
		if (driveStr === 'rwd') t.frontDrive = 0; else if (driveStr === 'fwd') t.frontDrive = 1; else if (driveStr === 'awd' && (t.frontDrive <= 0 || t.frontDrive >= 1)) t.frontDrive = 0.4;
		// the old knobs (stock values leave the tune as it is)
		if (typeof car.engineForce === 'number' && car.engineForce > 0) t.torque *= car.engineForce / 500;
		if (typeof car.topSpeedFactor === 'number' && car.topSpeedFactor > 0) t.topSpeedKmh *= car.topSpeedFactor;
		if (typeof car.maxSteerVal === 'number' && car.maxSteerVal > 0) t.lock = t.lock * car.maxSteerVal / 0.8;
		if (typeof car.steeringMass === 'number' && car.steeringMass > 0) t.steerRate = t.steerRate * 10 / car.steeringMass;
		if (typeof car.brakeFactor === 'number' && car.brakeFactor > 0) t.brakeTorque *= car.brakeFactor;
		t.gripScale *= (grip / 0.8) * ((ph.p && ph.p.mu > 0 ? ph.p.mu : 1.05) / 1.05);
		this.t = t as DriveTune;
		// derived: scale to the physics chassis
		const m = body.mass > 0 ? body.mass : 50;
		const s = m / t.mass, rs = radius / t.refRadius;
		this.massScale = s; this.radius = radius;
		this.torqueScale = s;
		const top = Math.max(5, t.topSpeedKmh / 3.6);
		this.finalDrive = (t.redline * 1.02 / RPMK) * radius / (t.gears[t.gears.length - 1] * top);
		this.engInertia = t.engineInertia * s;
		this.engBrake = t.engineBrake * s;
		this.dragK = 0.5 * 1.225 * t.dragArea / t.mass;
		this.lsd = t.limitedSlip * s * rs * rs; this.lsdMax = t.diffLimit * s * rs;
		this.hbTorque = t.handbrakeTorque * s * rs;
		this.driveWheelCount = (t.frontDrive > 0 ? 2 : 0) + (t.frontDrive < 1 ? 2 : 0);
		const pws = this.ph.wheels;
		for (let i = 0; i < this.wheels.length; i++)
		{
			const w = this.wheels[i];
			w.r = this.rv.wheelInfos[i].radius || radius;
			w.mc = pws[i] ? pws[i].mc : m / 4;
			const wr = w.r / t.refRadius;
			w.inertia = t.wheelInertia * s * wr * wr;
			w.brakeMax = t.brakeTorque * s * wr * (w.front ? t.brakeFront : 1 - t.brakeFront) / 2;
		}
		if (this.gear > t.gears.length) this.gear = t.gears.length;
	}

	private ratio(): number { const t = this.t; return this.gear < 0 ? -t.reverse * this.finalDrive : t.gears[this.gear - 1] * this.finalDrive; }

	private torqueAt(rpm: number): number
	{
		const c = this.t.torqueCurve;
		if (rpm <= c[0][0]) return c[0][1] * this.t.torque;
		for (let i = 1; i < c.length; i++)
			if (rpm <= c[i][0]) { const a = c[i - 1], b = c[i]; return (a[1] + (b[1] - a[1]) * (rpm - a[0]) / (b[0] - a[0])) * this.t.torque; }
		return c[c.length - 1][1] * this.t.torque;
	}

	private readInput(): void
	{
		const car = this.car, a = car.actions || {}, inp = this.input;
		const thr = a.throttle && a.throttle.isPressed ? 1 : 0;
		const rev = a.reverse && a.reverse.isPressed ? 1 : 0;
		const hb = a.brake && a.brake.isPressed ? 1 : 0;
		const l = a.left && a.left.isPressed ? 1 : 0, r = a.right && a.right.isPressed ? 1 : 0;
		inp.throttle = thr; inp.brake = rev; inp.handbrake = hb; inp.steer = l - r;
		// analog overrides (touch / gamepad layers may set these on the car)
		const an = car.realismAnalog;
		if (an)
		{
			if (typeof an.throttle === 'number') inp.throttle = clamp(an.throttle, 0, 1);
			if (typeof an.brake === 'number') inp.brake = clamp(an.brake, 0, 1);
			if (typeof an.steer === 'number') inp.steer = clamp(an.steer, -1, 1);
		}
		// engine off (hotwire) or parked with the parking brake (setBrake on the front wheels too)
		const wis = this.rv.wheelInfos;
		let parking = false;
		for (let i = 0; i < wis.length; i++) if (this.wheels[i].front && (wis[i].brake || 0) >= 1000) parking = true;
		if (car.engineOff || parking) { inp.throttle = 0; if (parking) { inp.brake = 0; inp.handbrake = 1; } }
	}

	// Keyboard steering: rate limit, a lock that shrinks with speed (assist), countersteer while sliding (assist).
	private updateSteering(dt: number): void
	{
		const t = this.t, S = readDriveSettings();
		const want = this.input.steer;
		const rate = want === 0 || (want > 0) !== (this.steer > 0) ? t.steerRate * 1.7 : t.steerRate;
		this.steer += clamp(want - this.steer, -rate * dt, rate * dt);
		let lock = t.lock, correction = 0;
		const v = Math.abs(this.forwardSpeed);
		if (S.assists !== 'off' && v > 2 && !this.input.handbrake)
		{
			const surf = SURFACES[this.wheels[0].surface];
			const grip = surf.mu * t.gripScale * G;
			// the base of the Sketchbook car is short: use its own wheelbase
			const steady = Math.atan(this.ph.wheelbase * grip / (v * v));
			lock = Math.min(t.lock, steady + surf.alpha * (S.assists === 'full' ? 0.8 : 0.95));
			if (this.forwardSpeed > 2 && !this.airborne)
			{
				const beta = Math.atan2(this.sideSpeed, Math.abs(this.forwardSpeed));
				const k = S.assists === 'full' ? 0.9 : 0.65;
				correction = clamp(beta * k * (1 - Math.abs(this.steer) * 0.6), -t.lock * 0.7, t.lock * 0.7);
			}
		}
		const angle = clamp(this.steer * lock + correction, -t.lock, t.lock);
		const wis = this.rv.wheelInfos;
		for (let i = 0; i < this.wheels.length; i++)
		{
			const w = this.wheels[i];
			if (!w.front) { w.steerAngle = 0; wis[i].steering = 0; continue; }
			const inside = (angle > 0) === w.left;   // Ackermann: the inside wheel turns a little more
			w.steerAngle = angle * (inside ? 1.06 : 0.94);
			wis[i].steering = w.steerAngle;
		}
	}

	private updateGearbox(dt: number): void
	{
		const t = this.t, S = readDriveSettings();
		this.sinceShift += dt;
		if (this.shifting > 0)
		{
			this.shifting -= dt;
			if (this.shifting <= 0 && this.nextGear !== 0) { this.gear = this.nextGear; this.nextGear = 0; this.sinceShift = 0; }
		}
		// forward / reverse only from nearly stopped, and only with a foot asking for it
		if (this.reverseRequest && Math.abs(this.forwardSpeed) < 1.2 && this.gear > 0) { this.gear = -1; this.shifting = 0; this.nextGear = 0; }
		if (this.forwardRequest && Math.abs(this.forwardSpeed) < 1.2 && this.gear < 0) { this.gear = 1; this.shifting = 0; this.nextGear = 0; }
		if (this.gear < 0 || this.shifting > 0) return;
		const a = this.car.actions || {};
		if (S.gearbox === 'manual')
		{
			const up = !!(a.gearUp && a.gearUp.isPressed), down = !!(a.gearDown && a.gearDown.isPressed);
			if (up && !this.gearUpWas && this.gear < t.gears.length) this.shift(this.gear + 1);
			else if (down && !this.gearDownWas && this.gear > 1) this.shift(this.gear - 1);
			this.gearUpWas = up; this.gearDownWas = down;
			return;
		}
		// up at the redline from road speed (so wheelspin doesn't shift it), down when there's room below
		const spin = Math.abs(this.forwardSpeed) / this.radius;
		const rpmHere = spin * this.ratio() * RPMK;
		if (this.sinceShift > 0.35)
		{
			if (rpmHere > t.redline * 0.96 && this.gear < t.gears.length) this.shift(this.gear + 1);
			else if (this.gear > 1)
			{
				const below = spin * t.gears[this.gear - 2] * this.finalDrive * RPMK;
				const low = this.input.throttle > 0.5 ? 0.82 : 0.62;
				if (below < t.redline * low) this.shift(this.gear - 1);
			}
		}
	}

	private shift(to: number): void
	{
		if (this.shifting > 0) return;
		this.nextGear = to; this.shifting = this.t.shiftTime; this.shifts++;
	}

	/** Which ground a wheel is on: roads (and anything not the terrain) are tarmac; terrain is grass or dirt by its colour. */
	private surfaceAt(x: number, z: number, body: any): number
	{
		if (!body || !body.shapes || !body.shapes.length) return 0;
		const HF = (CANNON as any).Shape && (CANNON as any).Shape.types ? (CANNON as any).Shape.types.HEIGHTFIELD : 32;
		if (body.shapes[0].type !== HF) return 0;
		const w: any = this.car.world;
		const map = w && w.realismMap;
		if (!map) return 2;
		try { if (typeof map.roadClearance === 'function' && map.roadClearance(x, z) < 0.6) return 0; } catch (e) { return 0; }
		const col = map.colors;
		if (col && col.length)
		{
			const V = Math.round(Math.sqrt(col.length / 3));
			const half = 1024, cell = 2048 / (V - 1);
			const gx = clamp(Math.round((x + half) / cell), 0, V - 1), gz = clamp(Math.round((z + half) / cell), 0, V - 1);
			const i = (gz * V + gx) * 3;
			const r = col[i], g = col[i + 1], b = col[i + 2];
			if (g > r * 1.08 && g > b) return 2;
			return 1;
		}
		return 2;
	}

	/** Lying on its roof or side (folio-2025): after flipWait it hops and is guided back onto its wheels. */
	private recover(dt: number): void
	{
		const body = this.rv.chassisBody;
		const down = this.upY < 0.4 && this.speed < 6;
		if (down !== this.upsideDown) { this.upsideDown = down; this.upWait = 0; }
		if (this.righting > 0)
		{
			this.righting -= dt;
			// axis that turns 'up' back to world up: up x Y
			let ax = -vU.z, az = vU.x;
			const len = Math.sqrt(ax * ax + az * az);
			if (len < 1e-3) { ax = vF.x; az = vF.z; } else { ax /= len; az /= len; }
			const angle = Math.acos(clamp(vU.y, -1, 1));
			const rate = Math.min(4.5, angle * 5);
			body.angularVelocity.set(ax * rate, body.angularVelocity.y * 0.5, az * rate);
			if (this.righting <= 0 || (angle < 0.05 && this.wheelsOnGround > 0)) { this.righting = 0; body.angularVelocity.scale(0.2, body.angularVelocity); }
			return;
		}
		if (this.upsideDown)
		{
			this.upWait += dt;
			if (this.upWait >= this.t.flipWait)
			{
				this.upWait = 0;
				body.velocity.set(body.velocity.x * 0.5, this.t.hop, body.velocity.z * 0.5);
				this.righting = 1.5; this.flips++;
			}
		}
	}

	/**
	 * One physics step: steering, gearbox, engine, wheel spin + tyres at a fixed substep, forces on the chassis.
	 * fz = suspension load per wheel (N, from RealismCarPhysics), already applied as impulses.
	 */
	public solve(dt: number, fz: number[], abs: boolean, tc: boolean): void
	{
		if (!this.active) this.begin();
		this.resolveTune();
		const t = this.t, rv = this.rv, body = rv.chassisBody, wis = rv.wheelInfos, n = this.wheels.length;
		const ph = this.ph, p = ph.p;
		this.stats.steps++;
		if ((this.lowCheck -= dt) <= 0) { this.lowCheck = 1; this.low = isLowPreset(this.car.world); }
		// frame
		body.quaternion.vmult(AX_Z, vF); body.quaternion.vmult(AX_X, vL); body.quaternion.vmult(AX_Y, vU);
		const v = body.velocity;
		this.speed = v.length(); this.forwardSpeed = vF.dot(v); this.sideSpeed = vL.dot(v); this.yawRate = vU.dot(body.angularVelocity); this.upY = vU.y;
		let contacts = 0;
		for (let i = 0; i < n; i++) if (wis[i].isInContact) contacts++;
		this.wheelsOnGround = contacts;
		if (contacts === 0) this.airborne = true; else if (contacts >= 3) this.airborne = false;
		this.readInput();
		this.recover(dt);
		this.updateSteering(dt);
		this.updateGearbox(dt);
		const input = this.input;

		// which pedal means what: S brakes while rolling forward and asks for reverse once stopped
		const movingBack = this.forwardSpeed < -0.5;
		this.forwardRequest = input.throttle > 0;
		this.reverseRequest = input.brake > 0 && !(input.throttle > 0);
		let throttle = 0, brake = 0;
		if (this.gear > 0) { throttle = input.throttle; brake = input.brake; }
		else { throttle = input.brake; brake = input.throttle; }
		if (movingBack && this.gear > 0 && input.throttle > 0) brake = Math.max(brake, input.throttle);
		if (this.shifting > 0) throttle = 0;
		// reverse is limited like a real rev limiter in R would be, but lower: backing up at 60 km/h is no fun
		if (this.gear < 0 && -this.forwardSpeed * 3.6 > t.reverseMaxKmh) throttle *= Math.max(0, 1 - (-this.forwardSpeed * 3.6 - t.reverseMaxKmh) / 4);
		const idle = !input.throttle && !input.brake;
		if (idle && Math.abs(this.forwardSpeed) < 0.6) brake = Math.max(brake, 0.25);
		if (idle && (Math.abs(this.forwardSpeed) < t.coastSpeed || this.forwardSpeed * this.gear < -0.5)) brake = Math.max(brake, t.coastBrake);
		const handbrake = input.handbrake > 0;
		if (handbrake) brake = Math.max(brake, t.handbrakeDrag);

		// contact frames, ground speed and slip angle (with tyre relaxation), surface
		for (let i = 0; i < n; i++)
		{
			const w = this.wheels[i], wi = wis[i];
			w.fx = 0; w.fy = 0; w.vx = 0; w.vz = 0;
			w.load = fz[i] || 0;
			w.inContact = !!wi.isInContact && w.load > 0;
			if (!w.inContact) continue;
			const rr = wi.raycastResult, nrm = rr.hitNormalWorld, hp = rr.hitPointWorld;
			w.cx = hp.x; w.cy = hp.y; w.cz = hp.z;
			if ((w.surfT -= dt) <= 0) { w.surfT = 0.15; w.surface = this.surfaceAt(hp.x, hp.z, rr.body); }
			const s = Math.sin(w.steerAngle), c = Math.cos(w.steerAngle);
			let fx = vF.x * c + vL.x * s, fy = vF.y * c + vL.y * s, fzz = vF.z * c + vL.z * s;
			const d = fx * nrm.x + fy * nrm.y + fzz * nrm.z;
			fx -= nrm.x * d; fy -= nrm.y * d; fzz -= nrm.z * d;
			const len = Math.sqrt(fx * fx + fy * fy + fzz * fzz) || 1;
			fx /= len; fy /= len; fzz /= len;
			w.ax = fx; w.ay = fy; w.az = fzz;
			w.lx = nrm.y * fzz - nrm.z * fy; w.ly = nrm.z * fx - nrm.x * fzz; w.lz = nrm.x * fy - nrm.y * fx;   // up x forward = left
			velAtWorldPoint(body, hp, vP);
			const gb = rr.body;
			if (gb && gb.velocity && gb.mass > 0) { vP.x -= gb.velocity.x; vP.y -= gb.velocity.y; vP.z -= gb.velocity.z; }
			w.vz = vP.x * fx + vP.y * fy + vP.z * fzz;
			w.vx = vP.x * w.lx + vP.y * w.ly + vP.z * w.lz;
			const rolling = Math.abs(w.vz) + Math.abs(w.vx) * 0.25;
			const wantA = Math.atan2(w.vx, Math.max(Math.abs(w.vz), 1.2));
			const blend = 1 - Math.exp(-(rolling + 2) * dt / t.relaxation);
			w.slipAngle += (wantA - w.slipAngle) * blend;
		}

		// engine at its current revs; pulling away the clutch slips at launch revs
		const ratio = this.ratio();
		const inGear = this.shifting <= 0;
		let spinSum = 0, nDriven = 0;
		for (let i = 0; i < n; i++) { const w = this.wheels[i]; if (w.front ? t.frontDrive > 0 : t.frontDrive < 1) { spinSum += w.spin; nDriven++; } }
		const wheelSpin = nDriven ? spinSum / nDriven : 0;
		const rpmFromWheels = Math.abs(wheelSpin * ratio) * RPMK;
		const launchRpm = t.idle + (t.launch - t.idle) * throttle;
		let rpm = Math.max(rpmFromWheels, launchRpm);
		if (!inGear) rpm = Math.max(t.idle, this.rpm + (rpmFromWheels - this.rpm) * Math.min(1, dt * 14));
		const overRev = rpm > t.redline * 1.02;
		this.rpm += (Math.min(rpm, t.redline * 1.03) - this.rpm) * Math.min(1, dt * 18);
		if (this.rpm < t.idle) this.rpm = t.idle;
		// traction control: eases the throttle as the driven tyres pass their peak (also when sliding sideways)
		if (tc)
		{
			let worst = 0;
			for (let i = 0; i < n; i++)
			{
				const w = this.wheels[i];
				if (!w.inContact || !(w.front ? t.frontDrive > 0 : t.frontDrive < 1)) continue;
				const sv = w.front ? Math.abs(w.slipRatio) / SURFACES[w.surface].kappa : w.slip;
				if (sv > worst) worst = sv;
			}
			const over = clamp((worst - 1.25) / 1.4, 0, 1);
			this.tractionCut += (over - this.tractionCut) * Math.min(1, dt * (over > this.tractionCut ? 30 : 7));
		}
		else this.tractionCut = 0;
		const applied = throttle * (1 - this.tractionCut * 0.92);
		this.throttleOut = applied;
		const engineTorque = overRev ? 0 : this.torqueAt(this.rpm) * this.torqueScale * applied;
		const signRatio = ratio < 0 ? -1 : 1;
		const withGear = wheelSpin * signRatio > 0;
		const engineDrag = inGear && withGear && rpmFromWheels > t.idle * 1.1 ? this.engBrake * this.rpm * (1 - applied) : 0;
		let driveTotal = inGear ? (engineTorque - engineDrag) * Math.abs(ratio) * t.efficiency * signRatio : 0;
		// handbrake: the rear is unclutched from the engine (rally style)
		if (handbrake && t.frontDrive === 0) driveTotal = 0;
		const frontShare = handbrake ? (t.frontDrive > 0 ? 1 : 0) : t.frontDrive;
		const engI = inGear ? this.engInertia * ratio * ratio / Math.max(1, this.driveWheelCount) : 0;

		// wheel spin + tyre forces at the fixed substep; forces averaged for the chassis
		const hz = this.low ? Math.min(240, readDriveSettings().substepHz) : readDriveSettings().substepHz;
		const N = Math.max(2, Math.min(24, Math.ceil(dt * hz)));
		const h = dt / N;
		for (let i = 0; i < n; i++) { this.wheels[i].avgX = 0; this.wheels[i].avgY = 0; }
		let fl = -1, fr = -1, rl = -1, rrI = -1;
		for (let i = 0; i < n; i++) { const w = this.wheels[i]; if (w.front) { if (w.left) fl = i; else fr = i; } else { if (w.left) rl = i; else rrI = i; } }
		const holding = idle && Math.abs(this.forwardSpeed) < 0.3;
		for (let k = 0; k < N; k++)
		{
			for (let axle = 0; axle < 2; axle++)
			{
				const ia = axle === 0 ? fl : rl, ib = axle === 0 ? fr : rrI;
				const share = axle === 0 ? frontShare : 1 - frontShare;
				const axleTorque = driveTotal * share;
				let lock = 0;
				if (share > 0 && ia >= 0 && ib >= 0) lock = clamp((this.wheels[ia].spin - this.wheels[ib].spin) * this.lsd, -this.lsdMax, this.lsdMax);
				const cnt = (ia >= 0 ? 1 : 0) + (ib >= 0 ? 1 : 0);
				if (ia >= 0) this.stepWheel(this.wheels[ia], axleTorque / cnt - lock * 0.5, brake, handbrake && axle === 1, share > 0 ? engI : 0, h, abs);
				if (ib >= 0) this.stepWheel(this.wheels[ib], axleTorque / cnt + lock * 0.5, brake, handbrake && axle === 1, share > 0 ? engI : 0, h, abs);
			}
			// any wheel not in the 2x2 layout (6-wheelers): undriven
			for (let i = 0; i < n; i++) if (i !== fl && i !== fr && i !== rl && i !== rrI) this.stepWheel(this.wheels[i], 0, brake, false, 0, h, abs);
		}
		this.stats.substeps += N;

		// all of that on the chassis at each contact, lifted toward the centre of mass (rollInfluence)
		const rollInf = p && typeof p.rollInfluence === 'number' ? p.rollInfluence : 0.6;
		let slideMax = 0;
		for (let i = 0; i < n; i++)
		{
			const w = this.wheels[i], wi = wis[i];
			if (!w.inContact)
			{
				w.fx = 0; w.fy = 0; wi.sliding = false; wi.skidInfo = 1;
				wi.deltaRotation = -w.spin * dt; wi.rotation += wi.deltaRotation;
				continue;
			}
			w.fx = w.avgX / N; w.fy = w.avgY / N;
			// a tyre only takes out the sideways speed it has, never pushes it back the other way
			const stop = w.mc * Math.abs(w.vx) / dt;
			if (Math.abs(w.fx) > stop) w.fx = w.fx > 0 ? stop : -stop;
			let ff = w.fy - SURFACES[w.surface].rolling * w.load * Math.tanh(w.vz);
			// parked: static friction holds the car still on a slope, no creep / jitter
			if (holding)
			{
				const hold = -w.vz * w.mc / dt, lim = SURFACES[w.surface].mu * t.gripScale * w.load * 0.9;
				ff = clamp(hold, -lim, lim);
				w.spin = w.vz / w.r;
			}
			vI.set((w.lx * w.fx + w.ax * ff) * dt, (w.ly * w.fx + w.ay * ff) * dt, (w.lz * w.fx + w.az * ff) * dt);
			vR.set(w.cx - body.position.x, w.cy - body.position.y, w.cz - body.position.z);
			const hgt = vR.dot(vU) * (1 - rollInf);
			vR.set(vR.x - vU.x * hgt, vR.y - vU.y * hgt, vR.z - vU.z * hgt);
			body.applyImpulse(vI, vR);
			if (typeof ph.reaction === 'function') ph.reaction(wi, vI);
			wi.sliding = w.slip > 1.25;
			wi.skidInfo = w.slip > 1 ? Math.max(0, 1 - (w.slip - 1)) : 1;
			wi.deltaRotation = -w.spin * dt; wi.rotation += wi.deltaRotation;
			if (w.slip > slideMax) slideMax = w.slip;
			// keep the old model's per-wheel state readable (HUD / other systems)
			const pw = ph.wheels[i];
			if (pw) { pw.omega = w.spin; pw.fx = ff; pw.fy = w.fx; pw.slipR = w.slipRatio; pw.slipA = w.slipAngle; }
		}
		// air drag (real drag per kg, the chassis' physics mass)
		if (this.speed > 0.5)
		{
			const k = this.dragK * this.speed * body.mass * dt;
			vI.set(-v.x * k, -v.y * k, -v.z * k);
			vR.set(0, 0, 0);
			body.applyImpulse(vI, vR);
		}
		rv.currentVehicleSpeedKmHour = 3.6 * this.forwardSpeed;
		// stuck: a foot down for a while and hardly moving
		if (input.throttle + input.brake > 0.5 && this.speed < 0.6) this.stuckFor += dt; else this.stuckFor = 0;
	}

	private stepWheel(w: DWheel, drive: number, brakePedal: number, handbrake: boolean, engI: number, h: number, abs: boolean): void
	{
		const t = this.t;
		const I = w.inertia + engI;
		const r = w.r;
		let lateral = 0, force = 0;
		let brakeTorque = brakePedal * w.brakeMax;
		if (w.inContact)
		{
			const si = w.surface, surf = SURFACES[si];
			const C = SURF_C[si], B = SURF_B[si];
			const ground = w.vz;
			const denom = Math.max(Math.abs(ground), Math.abs(w.spin * r) * 0.5, 4.5);
			const nominal = w.mc * G;
			const mu = surf.mu * t.gripScale * (1 - t.loadSensitivity * (w.load / nominal - 1));
			const peak = Math.max(0.2 * surf.mu, mu) * w.load;
			const sy = Math.tan(w.slipAngle) / Math.tan(surf.alpha);
			// ABS: eases the pedal as the tyre passes its peak under braking
			if (abs && brakePedal > 0 && !handbrake)
			{
				const k0 = (w.spin * r - ground) / denom;
				const over = (Math.abs(k0) - surf.kappa) / surf.kappa;
				if (k0 * ground < 0 && over > 0) brakeTorque *= Math.max(0.15, 1 - over * 1.6);
			}
			if (handbrake) brakeTorque += this.hbTorque / 2;
			// implicit spin update: d(force)/d(spin) bound from the curve's slope at the origin
			const dFdw = peak * C * B / surf.kappa * r / denom;
			const den = I + h * r * dFdw;
			const k1 = clamp((w.spin * r - ground) / denom, -1.2, 1.2);
			const sx1 = k1 / surf.kappa, rho1 = Math.sqrt(sx1 * sx1 + sy * sy);
			const f1 = rho1 > 1e-5 ? peak * slipCurve(rho1, C, B) * sx1 / rho1 : 0;
			let spin = w.spin + h * (drive - f1 * r) / den;
			const stop = h * brakeTorque / den;
			if (Math.abs(spin) <= stop) spin = 0; else spin -= (spin > 0 ? stop : -stop);
			w.spin = spin;
			// force at the new spin (what the chassis gets)
			const kap = clamp((spin * r - ground) / denom, -1.2, 1.2);
			w.slipRatio = kap;
			const sx = kap / surf.kappa, rho = Math.sqrt(sx * sx + sy * sy);
			w.slip = rho;
			if (rho > 1e-5)
			{
				const total = peak * slipCurve(rho, C, B);
				force = total * sx / rho;
				const absSy = sy < 0 ? -sy : sy;
				lateral = -total * sy * (1 + surf.scrub * clamp((absSy - 1) / 2, 0, 1)) / rho;   // past its peak sideways, it ploughs
			}
		}
		else
		{
			if (handbrake) brakeTorque += this.hbTorque / 2;
			let spin = w.spin + h * drive / I;
			const stop = h * brakeTorque / I + h * 0.3 * Math.abs(spin);
			if (Math.abs(spin) <= stop) spin = 0; else spin -= (spin > 0 ? stop : -stop);
			w.spin = clamp(spin, -400, 400);
			w.slip = 0; w.slipRatio = 0;
		}
		w.braking = brakeTorque;
		w.avgY += force;
		w.avgX += lateral;
	}

	/** For the HUD / console. */
	public info(): any
	{
		return { gear: this.gear < 0 ? 'R' : String(this.gear), rpm: Math.round(this.rpm), kmh: Math.round(Math.abs(this.forwardSpeed) * 3.6), throttle: this.throttleOut, tc: this.tractionCut, flips: this.flips, surfaces: this.wheels.map((w) => SURFACE_NAMES[w.surface]) };
	}
}

// ---------------------------------------------------------------------------
// impacts -> window.RealismVehicleDamage.onImpact(vehicle, impulseMagnitude, worldPoint)
// ---------------------------------------------------------------------------
const impactPoint = new THREE.Vector3();

/** Calls the damage hook (if any) and records the hit for the camera shake. */
export function reportImpact(car: any, impulse: number, x: number, y: number, z: number, speed: number): void
{
	if (!car) return;
	const S = readDriveSettings();
	if (!S.impactsEnabled) return;
	car.realismLastImpact = speed;
	car.realismImpactCount = (car.realismImpactCount || 0) + 1;
	// [AF] controller vibration when the player's own car hits something
	const ri = car.world ? car.world.realismInput : null;
	if (ri && typeof ri.rumbleImpact === 'function') { try { ri.rumbleImpact(car, speed); } catch (e) { /* ignore */ } }
	try
	{
		const w: any = typeof window !== 'undefined' ? window : null;
		const hook = w && w.RealismVehicleDamage;
		if (hook && typeof hook.onImpact === 'function') { impactPoint.set(x, y, z); hook.onImpact(car, impulse, impactPoint); }
	}
	catch (e) { /* a broken hook never stops the physics */ }
}

/**
 * Collision listener on the chassis: cannon reports the first contact of each body pair. Velocity jumps the car's own
 * forces don't explain (RealismCarPhysics.checkVelocityJump) cover hits against a body it was already touching.
 */
export function installImpactHook(car: any): void
{
	const body = car && car.collision;
	if (!body || typeof body.addEventListener !== 'function' || car.realismImpactHook) return;
	car.realismImpactHook = true;
	car.realismImpactAt = -1;
	body.addEventListener('collide', (e: any) => {
		const S = readDriveSettings();
		if (!S.impactsEnabled) return;
		const c = e && e.contact;
		if (!c || typeof c.getImpactVelocityAlongNormal !== 'function') return;
		const vn = Math.abs(c.getImpactVelocityAlongNormal());
		if (!(vn >= S.impactMinSpeed)) return;
		const wt = body.world ? body.world.time : 0;
		if (car.realismImpactAt >= 0 && wt - car.realismImpactAt < 0.2 && vn < (car.realismImpactV || 0) * 1.5) return;
		car.realismImpactAt = wt; car.realismImpactV = vn;
		const other = e.body;
		const m1 = body.mass || 1;
		const m2 = other && other.mass > 0 && other.type === 1 ? other.mass : 0;
		const meff = m2 > 0 ? m1 * m2 / (m1 + m2) : m1;
		const mine = c.bi === body;
		const bp = mine ? c.bi.position : c.bj.position, rp = mine ? c.ri : c.rj;
		reportImpact(car, vn * meff, bp.x + rp.x, bp.y + rp.y, bp.z + rp.z, vn);
	});
}
