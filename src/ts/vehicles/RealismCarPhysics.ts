/**
 * [I] Realism car physics: raycast suspension + tire model that replaces CANNON.RaycastVehicle's
 * built-in updateVehicle for Sketchbook cars, while keeping the RaycastVehicle object and its API
 * (wheelInfos, setSteeringValue, applyEngineForce, setBrake, numWheelsOnGround, updateWheelTransform).
 *
 * Per wheel, per physics step: exactly ONE raycast (same as cannon), then
 *  - suspension: per-wheel spring rate from a natural frequency, progressive rate, preload (keeps the
 *    stock ride height), separate bump / rebound damping (damping ratios), bump stop, hard travel limit,
 *    droop travel, front / rear anti-roll bars;
 *  - wheel spin: wheel inertia, drive / brake torque, implicit (unconditionally stable) update;
 *  - tire: Pacejka-like combined-slip curve (slip ratio + slip angle on a friction ellipse) with load
 *    sensitivity, sliding grip, low-speed no-overshoot limit;
 *  - assists: ABS-lite, traction-control-lite (toggles), parking hold at standstill;
 *  - stability: tire forces applied toward the centre of mass (rollInfluence), chassis angular damping,
 *    so small bumps never flip the car but extreme input still can.
 * No downforce. Tuning (RealismVehicleTuning) keeps working: suspensionStiffness / dampingRelaxation /
 * frictionSlip / suspensionRestLength on the wheelInfos scale the preset (stock 20 / 2 / 0.8 / 0.35).
 *
 * Config: realism-config.js -> vehicles.physics { enabled, abs, tc, presets: { sedan, suv, truck, sports, police }, typeMap }.
 * localStorage 'realism.carPhysics' = JSON { enabled?: bool, abs?: bool, tc?: bool } (player choice, wins over config).
 * [AD] vehicles.abs / vehicles.tractionControl (new keys) win over vehicles.physics.abs / tc. A player-driven car runs the
 * realistic drive model (RealismDriveModel.ts: engine, gearbox, tyres at a fixed substep) after the suspension pass;
 * every other car keeps the cheap tyre pass below.
 * API: world.realismCarPhysics = { get(), setAssists({ abs?, tc? }), setEnabled(on), presets, presetOf(car), setPreset(car, name) }.
 */
import * as CANNON from 'cannon';
import { RealismDrive, readDriveSettings, reportImpact, velAtWorldPoint } from './RealismDriveModel';   // [AD]

export interface CarPhysPreset
{
	freqF: number; freqR: number;          // suspension natural frequency, Hz
	zetaBump: number; zetaRebound: number; // damping ratios
	progressive: number;                   // extra spring rate at full bump (1 = doubles)
	travelUp: number; travelDown: number;  // bump / droop travel from rest, m
	bumpStop: number; bumpStopRate: number;// bump stop length (m before full bump) and rate (x spring rate)
	antiRollF: number; antiRollR: number;  // anti-roll bar rate, fraction of the corner spring rate
	mu: number; muSlide: number;           // peak tire grip, sliding/peak ratio
	loadSens: number;                      // grip loss per unit of load over nominal
	slipAngle: number; slipRatio: number;  // peak slip angle (rad) and slip ratio
	wheelMass: number;                     // per wheel, fraction of chassis mass (inertia 0.5 m r^2)
	rollInfluence: number;                 // 0 = tire forces at the centre of mass height, 1 = at the contact
	angularDamping: number; linearDamping: number;
	brakeG: number; frontBias: number; handbrakeG: number;   // brake torque in g of the corner load
	steerFalloff: number;                  // steering lock / (1 + speed * steerFalloff)
	rolling: number; drag: number;         // rolling resistance coef, aero drag (1/m)
	driveScale: number;                    // engine force multiplier
	downforce: number;                     // [W] aero downforce, N per (m/s)^2 per kg of chassis (0 = none)
}

const BASE: CarPhysPreset = {
	// [W] next-gen feel: softer springs and bars so the body visibly pitches under braking / squats
	// under power and rolls into corners (weight transfer you can see), a progressive slide past the
	// grip peak, and light aero downforce so the car settles at speed instead of floating.
	freqF: 1.38, freqR: 1.52, zetaBump: 0.3, zetaRebound: 0.58, progressive: 0.9,
	travelUp: 0.11, travelDown: 0.13, bumpStop: 0.035, bumpStopRate: 6,
	antiRollF: 0.3, antiRollR: 0.2,
	mu: 1.06, muSlide: 0.8, loadSens: 0.12, slipAngle: 0.15, slipRatio: 0.12,
	wheelMass: 0.04, rollInfluence: 0.66, angularDamping: 0.12, linearDamping: 0.01,
	brakeG: 1.25, frontBias: 0.62, handbrakeG: 1.6, steerFalloff: 0.16,
	rolling: 0.012, drag: 0.0011, driveScale: 1, downforce: 0.00028,
};

export const DEFAULT_PRESETS: { [k: string]: Partial<CarPhysPreset> } = {
	sedan: {},
	suv: { freqF: 1.35, freqR: 1.5, travelUp: 0.13, travelDown: 0.15, antiRollF: 0.55, antiRollR: 0.38, mu: 0.98, rollInfluence: 0.56, angularDamping: 0.14, steerFalloff: 0.19, downforce: 0.00018 },
	truck: { freqF: 1.25, freqR: 1.45, zetaBump: 0.36, zetaRebound: 0.6, travelUp: 0.15, travelDown: 0.16, antiRollF: 0.6, antiRollR: 0.45, mu: 0.92, loadSens: 0.16, rollInfluence: 0.5, angularDamping: 0.16, brakeG: 1.05, steerFalloff: 0.22, driveScale: 0.9, downforce: 0.0001 },
	sports: { freqF: 2.0, freqR: 2.15, zetaBump: 0.38, zetaRebound: 0.62, progressive: 1.0, travelUp: 0.07, travelDown: 0.09, antiRollF: 0.5, antiRollR: 0.32, mu: 1.18, muSlide: 0.82, rollInfluence: 0.45, brakeG: 1.4, steerFalloff: 0.13, driveScale: 1.15, downforce: 0.0006 },
	police: { freqF: 1.75, freqR: 1.9, zetaBump: 0.36, zetaRebound: 0.6, travelUp: 0.09, antiRollF: 0.5, antiRollR: 0.34, mu: 1.12, rollInfluence: 0.46, brakeG: 1.35, steerFalloff: 0.14, driveScale: 1.1, downforce: 0.0004 },
};
const DEFAULT_TYPE_MAP: { [type: string]: string } = { police: 'police', sheriff: 'police', policeCruiser: 'police', suv: 'suv', truck: 'truck', pickup: 'truck', van: 'suv', sports: 'sports', supercar: 'sports', car: 'sedan' };

interface Settings { enabled: boolean; abs: boolean; tc: boolean; presets: { [k: string]: CarPhysPreset }; typeMap: { [k: string]: string }; }
let SETTINGS: Settings = null;
const LS_KEY = 'realism.carPhysics';

function readSettings(): Settings
{
	if (SETTINGS) return SETTINGS;
	let user: any = {};
	try { const w: any = typeof window !== 'undefined' ? window : {}; user = (w.REALISM_CONFIG && w.REALISM_CONFIG.vehicles && w.REALISM_CONFIG.vehicles.physics) || {}; } catch (e) { user = {}; }
	const s: Settings = { enabled: user.enabled !== false, abs: user.abs !== false, tc: user.tc !== false, presets: {}, typeMap: {} };
	try
	{
		const w: any = typeof window !== 'undefined' ? window : {};
		const v: any = (w.REALISM_CONFIG && w.REALISM_CONFIG.vehicles) || {};
		if (typeof v.abs === 'boolean') s.abs = v.abs;                       // [AD]
		if (typeof v.tractionControl === 'boolean') s.tc = v.tractionControl;
	}
	catch (e) { /* defaults */ }
	const up = user.presets || {};
	const names = Object.keys(DEFAULT_PRESETS).concat(Object.keys(up));
	for (let i = 0; i < names.length; i++)
	{
		const n = names[i];
		const p: any = {};
		const a: any = BASE, b: any = DEFAULT_PRESETS[n] || {}, c: any = up[n] || {};
		for (const k in a) if (a.hasOwnProperty(k)) p[k] = typeof c[k] === 'number' ? c[k] : (typeof b[k] === 'number' ? b[k] : a[k]);
		s.presets[n] = p;
	}
	const tm = user.typeMap || {};
	for (const k in DEFAULT_TYPE_MAP) s.typeMap[k] = DEFAULT_TYPE_MAP[k];
	for (const k in tm) if (typeof tm[k] === 'string') s.typeMap[k] = tm[k];
	try
	{
		const ls = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
		if (ls) { const o = JSON.parse(ls); if (typeof o.enabled === 'boolean') s.enabled = o.enabled; if (typeof o.abs === 'boolean') s.abs = o.abs; if (typeof o.tc === 'boolean') s.tc = o.tc; }
	}
	catch (e) { /* no storage */ }
	SETTINGS = s;
	return s;
}
function saveSettings(): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(LS_KEY, JSON.stringify({ enabled: SETTINGS.enabled, abs: SETTINGS.abs, tc: SETTINGS.tc })); } catch (e) { /* no storage */ }
}
/** For tests: replace the settings (null re-reads config + storage). */
export function setCarPhysicsSettings(s: Partial<Settings> | null): void
{
	if (s === null) { SETTINGS = null; return; }
	const cur = readSettings();
	for (const k in s) if (s.hasOwnProperty(k)) (cur as any)[k] = (s as any)[k];
}

const G = 9.81;
const STOCK_K = 20, STOCK_D = 2, STOCK_GRIP = 0.8, STOCK_REST = 0.35;
const SAG = 0.123;   // static compression of the stock Sketchbook car (keeps its ride height and wheel arches)

interface WheelState { omega: number; front: boolean; left: boolean; mc: number; comp: number; pair: number; fx: number; fy: number; slipR: number; slipA: number; absT: number; }

// temporaries (no allocation per step)
const tA = new CANNON.Vec3(), tB = new CANNON.Vec3(), tC = new CANNON.Vec3(), tV = new CANNON.Vec3(), tR = new CANNON.Vec3(), tUp = new CANNON.Vec3();
const tSide = new CANNON.Vec3(), tFwd = new CANNON.Vec3(), tImp = new CANNON.Vec3(), tQ = new CANNON.Quaternion(), tAx = new CANNON.Vec3();
const tFrom = new CANNON.Vec3(), tTo = new CANNON.Vec3();
const Y_AXIS = new CANNON.Vec3(0, 1, 0);
// [AD] allocation-free helpers: cannon's Body.getVelocityAtWorldPoint makes a new Vec3 per call, and World.rayTest builds an
// options object + an empty callback closure per ray. Same maths, no garbage.
function rayNoop(): void { /* reused ray callback */ }
const RAY_OPTS: any = { skipBackfaces: true, callback: rayNoop };
let curveC = 1.6, curveB = 1;
function tyreCurve(s: number): number { return Math.sin(curveC * Math.atan(curveB * s)); }
// Sketchbook's cannon build makes Body.pointToWorldFrame / vectorToWorldFrame use the INTERPOLATED pose
// (render pose, one step behind). Physics must use the real pose.
function vecToWorld(body: any, v: CANNON.Vec3, out: CANNON.Vec3): CANNON.Vec3 { body.quaternion.vmult(v, out); return out; }
function pointToWorld(body: any, v: CANNON.Vec3, out: CANNON.Vec3): CANNON.Vec3 { body.quaternion.vmult(v, out); out.vadd(body.position, out); return out; }

export class RealismCarPhysics
{
	public car: any;
	public rv: any;   // CANNON.RaycastVehicle
	public presetName: string = 'sedan';
	public p: CarPhysPreset;
	public enabled: boolean = true;
	public wheels: WheelState[] = [];
	public stats = { steps: 0, maxSuspForce: 0 };
	private origUpdate: any;
	private resolvedFor: string = '';
	private manualPreset: string = null;
	private sTime = 0;
	/** [AD] realistic drive model, created the first time a player drives this car. */
	public drive: RealismDrive = null;
	public wheelbase: number = 1.65;
	private lvx = 0; private lvy = 0; private lvz = 0; private lpx = 0; private lpy = 0; private lpz = 0; private lvSet = false;

	/** Attach to a Sketchbook Car (called from its constructor). Returns null when disabled in config. */
	public static attach(car: any): RealismCarPhysics
	{
		const s = readSettings();
		if (!car || !car.rayCastVehicle) return null;
		const ph = new RealismCarPhysics(car);
		ph.enabled = s.enabled;
		return ph;
	}

	constructor(car: any)
	{
		this.car = car;
		this.rv = car.rayCastVehicle;
		this.origUpdate = this.rv.updateVehicle;
		const self = this;
		this.rv.updateVehicle = function(dt: number): void { self.step(dt); };   // addToWorld's preStep calls this
		this.p = readSettings().presets.sedan;
		this.setupWheels();
	}

	private setupWheels(): void
	{
		const wis = this.rv.wheelInfos;
		this.wheels = [];
		let zf = 0, zr = 0, nf = 0, nr = 0;
		for (let i = 0; i < wis.length; i++)
		{
			const c = wis[i].chassisConnectionPointLocal;
			if (c.z >= 0) { zf += c.z; nf++; } else { zr += c.z; nr++; }
		}
		zf = nf ? zf / nf : 1; zr = nr ? zr / nr : -1;
		this.wheelbase = Math.max(0.5, zf - zr);
		const m = this.rv.chassisBody.mass || 1;
		const frontShare = Math.abs(zr) / Math.max(Math.abs(zf) + Math.abs(zr), 1e-3);
		for (let i = 0; i < wis.length; i++)
		{
			const c = wis[i].chassisConnectionPointLocal, front = c.z >= 0;
			const mc = m * (front ? frontShare : 1 - frontShare) / Math.max(front ? nf : nr, 1);
			this.wheels.push({ omega: 0, front: front, left: c.x > 0, mc: mc, comp: 0, pair: -1, fx: 0, fy: 0, slipR: 0, slipA: 0, absT: 0 });
		}
		for (let i = 0; i < this.wheels.length; i++)
			for (let j = 0; j < this.wheels.length; j++)
				if (i !== j && this.wheels[i].front === this.wheels[j].front && this.wheels[i].left !== this.wheels[j].left && this.wheels[i].pair < 0 && this.wheels[j].pair < 0) { this.wheels[i].pair = j; this.wheels[j].pair = i; }
	}

	/** Picks the preset from the car's type (realismType / police livery), unless one was set by hand. */
	private resolvePreset(): void
	{
		const car = this.car;
		const key = (this.manualPreset || '') + '|' + (car.realismType || '') + '|' + (car.realismPolice ? 'p' : '');
		if (key === this.resolvedFor) return;
		this.resolvedFor = key;
		const s = readSettings();
		let name = this.manualPreset;
		if (!name) name = car.realismPolice ? 'police' : (s.typeMap[car.realismType] || (s.presets[car.realismType] ? car.realismType : 'sedan'));
		if (!s.presets[name]) name = 'sedan';
		this.presetName = name;
		this.p = s.presets[name];
		const body = this.rv.chassisBody;
		body.angularDamping = this.p.angularDamping;
		body.linearDamping = this.p.linearDamping;
		for (let i = 0; i < this.rv.wheelInfos.length; i++) this.rv.wheelInfos[i].maxSuspensionTravel = SAG + this.p.travelUp;
	}

	public setPreset(name: string): void { this.manualPreset = name || null; this.resolvedFor = ''; }

	/** Steering lock factor for Car.physicsPreStep (speed-sensitive steering). */
	public steerFactor(speed: number): number { return 1 + Math.abs(speed) * this.p.steerFalloff; }

	public step(dt: number): void
	{
		if (!this.enabled || !readSettings().enabled) { this.origUpdate.call(this.rv, dt); return; }
		const rv = this.rv, body = rv.chassisBody;
		if (body.sleepState > 1) return;
		if (!(dt > 0)) return;
		this.resolvePreset();
		const p = this.p, S = readSettings();
		const wis = rv.wheelInfos, n = wis.length;
		this.stats.steps++;
		this.checkVelocityJump(dt);   // [AD] hits the collide event can't see
		this.sTime += dt;
		// chassis up
		vecToWorld(body, Y_AXIS, tUp);
		let onGround = 0;
		const kStock = Math.PI * 2;
		// --- pass 1: rays + suspension compression
		for (let i = 0; i < n; i++)
		{
			const w = wis[i], ws = this.wheels[i];
			w.isInContact = false;
			pointToWorld(body, w.chassisConnectionPointLocal, w.chassisConnectionPointWorld);
			vecToWorld(body, w.directionLocal, w.directionWorld);
			vecToWorld(body, w.axleLocal, w.axleWorld);
			const rest = w.suspensionRestLength;
			const restScale = rest / STOCK_REST;
			const up = (SAG + p.travelUp) * restScale, down = p.travelDown * restScale;   // bump travel counts from the static (stock) ride height
			const raylen = rest + down + w.radius;
			w.directionWorld.scale(raylen, tA);
			tFrom.copy(w.chassisConnectionPointWorld);
			tFrom.vadd(tA, tTo);
			const rr = w.raycastResult;
			rr.reset();
			const old = body.collisionResponse;
			body.collisionResponse = false;
			rv.world.raycastClosest(tFrom, tTo, RAY_OPTS, rr);
			body.collisionResponse = old;
			w.lastSuspensionLength = w.suspensionLength;
			if (rr.body)
			{
				w.isInContact = true;
				let len = rr.distance - w.radius;
				if (len < rest - up) len = rest - up;
				w.suspensionLength = len;
				const denom = rr.hitNormalWorld.dot(w.directionWorld);
				velAtWorldPoint(body, rr.hitPointWorld, tV);
				const projVel = rr.hitNormalWorld.dot(tV);
				if (denom >= -0.1) { w.suspensionRelativeVelocity = 0; w.clippedInvContactDotSuspension = 10; }
				else { const inv = -1 / denom; w.suspensionRelativeVelocity = projVel * inv; w.clippedInvContactDotSuspension = Math.min(inv, 1.6); }
				ws.comp = rest - len;     // + bump, - droop
				onGround++;
			}
			else
			{
				w.isInContact = false;
				w.suspensionLength = rest + down;
				w.suspensionRelativeVelocity = 0;
				w.directionWorld.scale(-1, rr.hitNormalWorld);
				w.clippedInvContactDotSuspension = 1;
				ws.comp = -down - 1;
			}
		}
		rv.numWheelsOnGround = onGround;
		// --- pass 2: suspension forces (spring + preload + progressive + bump stop + dampers + anti-roll)
		const fz: number[] = this.fzTmp(n);
		for (let i = 0; i < n; i++)
		{
			const w = wis[i], ws = this.wheels[i];
			fz[i] = 0;
			if (!w.isInContact) continue;
			const kScale = (w.suspensionStiffness || STOCK_K) / STOCK_K;
			const dScale = (w.dampingRelaxation || STOCK_D) / STOCK_D;
			const restScale = w.suspensionRestLength / STOCK_REST;
			const sag0 = SAG * restScale, up = sag0 + p.travelUp * restScale;
			const om = kStock * (ws.front ? p.freqF : p.freqR);
			const k0 = ws.mc * om * om, k = k0 * kScale;
			// preload: the stock static compression (Sketchbook ride height) whatever the frequency
			const pre = ws.mc * G / k0 - sag0;
			const x = ws.comp;
			let f = 0;
			if (x + pre > 0) { const q = Math.max(0, (x - sag0) / (up - sag0)); f = k * (x + pre) * (1 + p.progressive * q * q); }
			const bs = x - (up - p.bumpStop * restScale);
			if (bs > 0) f += k * p.bumpStopRate * bs * (1 + bs / (p.bumpStop * restScale));
			const vrel = w.suspensionRelativeVelocity;   // < 0 compressing
			const cc = 2 * Math.sqrt(k * ws.mc) * dScale;
			f -= (vrel < 0 ? p.zetaBump : p.zetaRebound) * cc * vrel;
			// hard travel limit: no closing speed left at full bump
			if (x >= up - 1e-4 && vrel < 0) f += -vrel * ws.mc / dt * 0.5;
			fz[i] = f;
		}
		for (let i = 0; i < n; i++)
		{
			const ws = this.wheels[i], j = ws.pair;
			if (j < i || j < 0) continue;
			const a = wis[i], b = wis[j];
			if (!a.isInContact && !b.isInContact) continue;
			const om = kStock * (ws.front ? p.freqF : p.freqR);
			const kbar = ws.mc * om * om * (ws.front ? p.antiRollF : p.antiRollR) * ((a.suspensionStiffness || STOCK_K) / STOCK_K);
			const ci = a.isInContact ? ws.comp : -a.suspensionRestLength * 0.3, cj = b.isInContact ? this.wheels[j].comp : -b.suspensionRestLength * 0.3;
			const fbar = kbar * (ci - cj);
			if (a.isInContact) fz[i] += fbar;
			if (b.isInContact) fz[j] -= fbar;
		}
		for (let i = 0; i < n; i++)
		{
			const w = wis[i];
			let f = fz[i];
			if (f < 0) f = 0;
			const cap = this.wheels[i].mc * G * 8;
			if (f > cap) f = cap;
			fz[i] = f;
			w.suspensionForce = f;
			if (f > this.stats.maxSuspForce) this.stats.maxSuspForce = f;
			if (!w.isInContact || f <= 0) continue;
			w.raycastResult.hitNormalWorld.scale(f * dt, tImp);
			w.raycastResult.hitPointWorld.vsub(body.position, tR);
			body.applyImpulse(tImp, tR);
			this.reaction(w, tImp);
		}
		// --- [W] aero downforce: pushes the chassis down and loads the tyres in contact (more grip at speed)
		if (p.downforce > 0 && onGround > 0)
		{
			const v2d = body.velocity.lengthSquared();
			if (v2d > 64)
			{
				const Fd = Math.min(p.downforce * v2d * body.mass, body.mass * G * 0.9);
				tImp.set(-tUp.x * Fd * dt, -tUp.y * Fd * dt, -tUp.z * Fd * dt);
				tR.set(0, 0, 0);
				body.applyImpulse(tImp, tR);
				const per = Fd / onGround;
				for (let i = 0; i < n; i++) if (wis[i].isInContact && fz[i] > 0) fz[i] += per;
			}
		}
		// --- [AD] player-driven: realistic drive model (engine, gearbox, tyres at a fixed substep)
		const wantDrive = this.car && this.car.controllingCharacter !== undefined && this.car.controllingCharacter !== null && readDriveSettings().realisticHandling && !this.car.realismNoDriveModel;
		if (wantDrive)
		{
			if (!this.drive) this.drive = new RealismDrive(this);
			this.drive.solve(dt, fz, S.abs, S.tc);
			this.rememberVelocity();
			return;
		}
		if (this.drive && this.drive.active) this.drive.end();
		// --- pass 3: tires + wheel spin
		const speedFwd = this.forwardSpeed();
		for (let i = 0; i < n; i++) this.tire(i, wis[i], this.wheels[i], fz[i], dt, S, speedFwd);
		// aero drag (no downforce)
		const v2 = body.velocity.lengthSquared();
		if (v2 > 1)
		{
			const sp = Math.sqrt(v2), d = p.drag * sp * body.mass * dt;
			tImp.set(-body.velocity.x * d, -body.velocity.y * d, -body.velocity.z * d);
			tR.set(0, 0, 0);
			body.applyImpulse(tImp, tR);
		}
		rv.currentVehicleSpeedKmHour = 3.6 * speedFwd;
		this.rememberVelocity();
	}

	/** [AD] the chassis velocity after this step's own impulses (next step: anything else that changed it was a hit). */
	private rememberVelocity(): void
	{
		const b = this.rv.chassisBody;
		this.lvx = b.velocity.x; this.lvy = b.velocity.y; this.lvz = b.velocity.z;
		this.lpx = b.position.x; this.lpy = b.position.y; this.lpz = b.position.z;
		this.lvSet = true;
	}

	/** [AD] A velocity jump bigger than impacts.minSpeed that gravity and our forces don't explain = an impact. */
	private checkVelocityJump(dt: number): void
	{
		if (!this.lvSet) return;
		this.lvSet = false;
		const b = this.rv.chassisBody, car = this.car;
		const g = this.rv.world && this.rv.world.gravity ? this.rv.world.gravity : null;
		const gx = g ? g.x * dt : 0, gy = g ? g.y * dt : -G * dt, gz = g ? g.z * dt : 0;
		const dx = b.velocity.x - this.lvx - gx, dy = b.velocity.y - this.lvy - gy, dz = b.velocity.z - this.lvz - gz;
		const dv = Math.sqrt(dx * dx + dy * dy + dz * dz);
		const DS = readDriveSettings();
		if (!(dv >= DS.impactMinSpeed) || !DS.impactsEnabled) return;
		// teleported / respawned (position not where the last velocity put it): not a hit
		const ex = this.lpx + this.lvx * dt - b.position.x, ey = this.lpy + this.lvy * dt - b.position.y, ez = this.lpz + this.lvz * dt - b.position.z;
		if (ex * ex + ey * ey + ez * ez > 1) return;
		if (this.drive && this.drive.righting > 0) return;
		const wt = b.world ? b.world.time : 0;
		if (car.realismImpactAt >= 0 && wt - car.realismImpactAt < 0.2) return;   // the collide event already told it
		car.realismImpactAt = wt; car.realismImpactV = dv;
		const k = 0.8 / dv;   // the hit is on the side the velocity was pushed away from
		reportImpact(car, dv * (b.mass || 1), b.position.x - dx * k, b.position.y - dy * k, b.position.z - dz * k, dv);
	}

	private fzBuf: number[] = [];
	private fzTmp(n: number): number[] { if (this.fzBuf.length !== n) this.fzBuf = new Array(n); return this.fzBuf; }

	private forwardSpeed(): number
	{
		const body = this.rv.chassisBody;
		tA.set(0, 0, 1);
		vecToWorld(body, tA, tB);
		return tB.dot(body.velocity);
	}

	/** Equal and opposite impulse on a dynamic body the wheel stands on. */
	public reaction(w: any, imp: CANNON.Vec3): void
	{
		const gb = w.raycastResult.body;
		if (!gb || !(gb.mass > 0) || gb.type !== 1) return;
		w.raycastResult.hitPointWorld.vsub(gb.position, tC);
		tB.set(-imp.x, -imp.y, -imp.z);
		gb.applyImpulse(tB, tC);
	}

	private curveC(): number { const ms = Math.min(0.97, Math.max(0.3, this.p.muSlide)); return 2 - 2 * Math.asin(ms) / Math.PI; }

	private tire(i: number, w: any, ws: WheelState, fzi: number, dt: number, S: Settings, speedFwd: number): void
	{
		const p = this.p, rv = this.rv, body = rv.chassisBody;
		const r = w.radius || 0.25;
		const I = Math.max(0.5 * p.wheelMass * body.mass * r * r, 1e-4);
		// drive / brake requests (Sketchbook: negative engineForce = forward)
		const drive = -(w.engineForce || 0) * p.driveScale;
		let Td = drive * r;
		const brakeReq = w.brake || 0;
		let Tb = 0;
		const corner = ws.mc * G * r;
		if (brakeReq > 0)
		{
			const hand = brakeReq >= 1000;    // handbrake / parking brake (Sketchbook passes 1e6)
			Tb = hand ? p.handbrakeG * corner * 2 : Math.min(1, brakeReq / 1000) * p.brakeG * corner * 2 * (ws.front ? p.frontBias : 1 - p.frontBias);
		}
		// reverse while rolling forward (Sketchbook's S = brake): treat as service brake
		const omegaRoll = ws.omega;
		if (Td !== 0 && omegaRoll * Td < 0 && Math.abs(omegaRoll * r) > 0.5)
		{
			Tb += Math.min(Math.abs(Td) * 4, p.brakeG * corner * 2 * (ws.front ? p.frontBias : 1 - p.frontBias));
			Td = 0;
		}
		if (!w.isInContact || fzi <= 0)
		{
			// free wheel: spins up with the engine, spins down with brake / bearing drag
			let om = ws.omega + (Td / I) * dt;
			const dec = (Tb / I + 2) * dt;
			om = Math.abs(om) <= dec ? 0 : om - Math.sign(om) * dec;
			ws.omega = Math.max(-200, Math.min(200, om));
			ws.fx = ws.fy = 0; w.sliding = false; w.skidInfo = 1;
			w.rotation += -ws.omega * dt; w.deltaRotation = -ws.omega * dt;
			return;
		}
		// contact frame
		const rr = w.raycastResult, nrm = rr.hitNormalWorld;
		tQ.setFromAxisAngle(Y_AXIS, w.steering || 0);
		tQ.vmult(w.axleLocal, tAx);
		vecToWorld(body, tAx, tA);           // axle in world (steered)
		const an = tA.dot(nrm);
		tSide.set(tA.x - nrm.x * an, tA.y - nrm.y * an, tA.z - nrm.z * an);
		const sl = tSide.length() || 1; tSide.scale(1 / sl, tSide);
		nrm.cross(tSide, tFwd);                     // forward along the ground
		velAtWorldPoint(body, rr.hitPointWorld, tV);
		const gb = rr.body;
		if (gb && gb.velocity) { tV.x -= gb.velocity.x; tV.y -= gb.velocity.y; tV.z -= gb.velocity.z; }
		const vL = tV.dot(tFwd), vT = tV.dot(tSide);
		// grip available
		const fz0 = ws.mc * G;
		const gripScale = (w.frictionSlip || STOCK_GRIP) / STOCK_GRIP;
		const mu = p.mu * gripScale * Math.max(0.6, Math.min(1.25, 1 - p.loadSens * (fzi / fz0 - 1)));
		const Fmax = mu * fzi;
		const C = this.curveC(), B = Math.tan(Math.PI / (2 * C));
		curveC = C; curveB = B;
		const vden = Math.max(Math.abs(vL), 2.0);
		const kp = p.slipRatio, ap = Math.tan(p.slipAngle);
		const ta = -vT / vden;                      // tan(slip angle), sign = force direction along side
		// longitudinal: 2 implicit sub-steps of the wheel spin
		const SUB = 2, h = dt / SUB;
		let fxAcc = 0, om = ws.omega;
		const slope0 = Fmax * C * B / kp;           // dFx/dkappa at the origin (upper bound)
		for (let k = 0; k < SUB; k++)
		{
			const kap = (om * r - vL) / vden;
			const sx = kap / kp, sy = ta / ap;
			const s = Math.sqrt(sx * sx + sy * sy);
			let fx = 0;
			if (s > 1e-6) fx = Fmax * tyreCurve(s) * sx / s;
			// traction control: cut drive torque when the driven wheel slips past the target
			let Tdk = Td;
			if (S.tc && Tdk !== 0 && kap * Tdk > 0 && Math.abs(kap) > kp * 1.1) Tdk *= Math.max(0, 1 - (Math.abs(kap) / kp - 1.1) * 2);
			// ABS: release brake torque when the slip passes the peak (pulses, never locks)
			let Tbk = Tb;
			const hand = (w.brake || 0) >= 1000;
			if (S.abs && !hand && Tbk > 0 && Math.abs(vL) > 1.5 && Math.abs(kap) > kp * 1.15) Tbk *= 0.25;
			// implicit spin update (stable for any slope)
			const dFdw = slope0 * r / vden;
			let omFree = om + h * (Tdk - fx * r) / (I + h * r * dFdw);
			// brake: friction torque toward zero spin, locks the wheel when strong enough
			const db = h * Tbk / (I + h * r * dFdw);
			if (db > 0)
			{
				const rel = omFree;   // brake acts on absolute spin
				omFree = Math.abs(rel) <= db ? 0 : rel - Math.sign(rel) * db;
			}
			om = omFree;
			const kap2 = (om * r - vL) / vden;
			const sx2 = kap2 / kp, s2 = Math.sqrt(sx2 * sx2 + sy * sy);
			fxAcc += s2 > 1e-6 ? Fmax * tyreCurve(s2) * sx2 / s2 : 0;
		}
		let fx = fxAcc / SUB;
		ws.omega = om;
		const kapF = (om * r - vL) / vden, sxF = kapF / kp, syF = ta / ap, sF = Math.sqrt(sxF * sxF + syF * syF);
		let fy = sF > 1e-6 ? Fmax * tyreCurve(sF) * syF / sF : 0;
		// rolling resistance
		fx -= Math.sign(vL) * Math.min(Math.abs(vL) * 4, 1) * p.rolling * fzi;
		// low speed: never more lateral force than it takes to stop the sideways slide this step
		const fyStop = Math.abs(vT) * ws.mc / dt;
		if (Math.abs(fy) > fyStop) fy = Math.sign(fy) * fyStop;
		// parking hold: no throttle, rolling slowly -> static friction holds the car (slopes)
		if (Td === 0 && Math.abs(vL) < 0.6 && Math.abs(speedFwd) < 0.6)
		{
			const hold = -vL * ws.mc / dt;
			const lim = Fmax * 0.9;
			fx = Math.max(-lim, Math.min(lim, hold));
			ws.omega = vL / r;
		}
		ws.fx = fx; ws.fy = fy; ws.slipR = kapF; ws.slipA = Math.atan(ta);
		w.sliding = sF > 1.25;
		w.skidInfo = sF > 1 ? Math.max(0, 1 - (sF - 1)) : 1;
		// apply at the contact, lifted toward the centre of mass (rollInfluence)
		tImp.set((tFwd.x * fx + tSide.x * fy) * dt, (tFwd.y * fx + tSide.y * fy) * dt, (tFwd.z * fx + tSide.z * fy) * dt);
		rr.hitPointWorld.vsub(body.position, tR);
		vecToWorld(body, Y_AXIS, tUp);
		const hgt = tR.dot(tUp) * (1 - p.rollInfluence);
		tR.set(tR.x - tUp.x * hgt, tR.y - tUp.y * hgt, tR.z - tUp.z * hgt);
		body.applyImpulse(tImp, tR);
		this.reaction(w, tImp);
		w.deltaRotation = -ws.omega * dt;
		w.rotation += w.deltaRotation;
	}
}

/** world.realismCarPhysics */
export function carPhysicsApi(): any
{
	return {
		get(): any { const s = readSettings(); return { enabled: s.enabled, abs: s.abs, tc: s.tc, presets: Object.keys(s.presets) }; },
		setAssists(o: any): void { const s = readSettings(); if (o && typeof o.abs === 'boolean') s.abs = o.abs; if (o && typeof o.tc === 'boolean') s.tc = o.tc; saveSettings(); },
		setEnabled(on: boolean): void { readSettings().enabled = !!on; saveSettings(); },
		get presets(): any { return readSettings().presets; },
		presetOf(car: any): string { return car && car.realismPhysics ? car.realismPhysics.presetName : null; },
		setPreset(car: any, name: string): void { if (car && car.realismPhysics) car.realismPhysics.setPreset(name); },
	};
}
