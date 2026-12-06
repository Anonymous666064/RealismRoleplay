/*
 * RealismEMS.ts  [v56.1]
 * --------------------
 * Death -> WASTED -> EMS -> hospital bed.
 *
 *  - When the player dies: the screen goes grey, "WASTED" fades in, then "Waiting for EMS..." with an ETA.
 *  - An AI ambulance (white car, red / white lights + siren, MEDIC 1) leaves St. Mary Medical Center,
 *    drives the road graph (right-hand lane) to the body, picks the player up (fade), drives back to the
 *    ambulance bay with the camera following it, and the player wakes up in a free hospital bed
 *    (front door of the hospital when no bed is free). Optional hospital bill.
 *  - Space / Enter or the on-screen Skip button skips the drive (waiting or transport).
 *  - Shift+R (revive + restart) or anything else that revives the player cancels the call and removes the
 *    ambulance.
 *  - Online EMS hook (for the coming EMS job): setOnlineProvider(fn). fn(call) is called on every death;
 *    return true when an online EMS player takes the call. The AI then waits (onlineWaitSeconds) and is
 *    only dispatched when nobody finished the call. The online responder finishes it with
 *    reviveAtHospital() or reviveHere(). window event 'realism:ems' fires on every phase change
 *    (detail: { phase, call }).
 *
 * The ambulance is driven kinematically (no physics fight, no AI driver): cheap enough for Chromebooks.
 * No per-frame allocations while driving.
 *
 * API: (world as any).realismEMS = { state(), requestResponder(), cancel(), skip(), setOnlineProvider(fn),
 *      reviveAtHospital(), reviveHere(), settings }.
 * Config: realism-config.js -> ems (defaults in DEFAULT_EMS). Respects realismPaused.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import { realismToast } from './RealismNeeds';

export const DEFAULT_EMS = {
	enabled: true,
	wastedSeconds: 3,          // WASTED screen before the "waiting for EMS" text
	speed: 20,                 // m/s cruise (about 45 mph)
	cornerSpeed: 8,            // m/s through sharp turns
	maxEtaSeconds: 60,         // longer routes are driven faster so you never wait longer than this
	maxSpeed: 45,
	laneOffset: 2.0,           // metres right of the road centre line
	hospitalBill: 250,         // 0 = free
	grayscale: true,           // grey screen while dead
	onlineWaitSeconds: 60,     // how long an online EMS player has before the AI is sent anyway
	unit: 'MEDIC 1',
	colA: [1, 0.05, 0.03],     // red
	colB: [1, 1, 1],           // white
};

type Phase = 'idle' | 'wasted' | 'online' | 'enroute' | 'pickup' | 'transport' | 'deliver' | 'waking';

const UP = new THREE.Vector3(0, 1, 0);
const tmpE = new THREE.Euler(0, 0, 0, 'YXZ');
const tmpQ = new THREE.Quaternion();

/** Polyline the ambulance drives along (built once per leg). */
class Route
{
	public x: Float32Array = new Float32Array(0);
	public y: Float32Array = new Float32Array(0);
	public z: Float32Array = new Float32Array(0);
	public cum: Float32Array = new Float32Array(0);
	public n = 0;
	public len = 0;
	private cur = 0;

	public set(px: number[], py: number[], pz: number[]): void
	{
		const n = px.length;
		this.x = new Float32Array(px); this.y = new Float32Array(py); this.z = new Float32Array(pz);
		this.cum = new Float32Array(Math.max(1, n));
		let L = 0;
		for (let i = 1; i < n; i++)
		{
			const dx = px[i] - px[i - 1], dz = pz[i] - pz[i - 1];
			L += Math.sqrt(dx * dx + dz * dz);
			this.cum[i] = L;
		}
		this.n = n; this.len = L; this.cur = 0;
	}

	/** Segment index for distance s (cursor search, forward and back). */
	public seg(s: number): number
	{
		if (this.n < 2) return 0;
		let i = this.cur;
		if (i > this.n - 2) i = this.n - 2;
		while (i < this.n - 2 && this.cum[i + 1] < s) i++;
		while (i > 0 && this.cum[i] > s) i--;
		this.cur = i;
		return i;
	}

	/** Position at distance s into out (x, y = route height, z). Leaves the cursor where it was. */
	public at(s: number, out: THREE.Vector3): void
	{
		if (this.n === 0) { out.set(0, 0, 0); return; }
		if (this.n === 1) { out.set(this.x[0], this.y[0], this.z[0]); return; }
		const keep = this.cur;
		const i = this.seg(s);
		this.cur = keep;
		const a = this.cum[i], b = this.cum[i + 1];
		const t = b > a ? Math.min(1, Math.max(0, (s - a) / (b - a))) : 0;
		out.set(this.x[i] + (this.x[i + 1] - this.x[i]) * t, this.y[i] + (this.y[i + 1] - this.y[i]) * t, this.z[i] + (this.z[i + 1] - this.z[i]) * t);
	}
}

export class RealismEMS implements IUpdatable
{
	public updateOrder: number = 1.5;   // after the characters (1), before the vehicles (2) copy the body to the mesh
	public settings: any;
	public phase: Phase = 'idle';
	public stats = { calls: 0, delivered: 0, cancelled: 0, online: 0 };

	private ctx: RealismCtx;
	private world: any;
	private ch: any = null;              // the dead player
	private t = 0;                       // time in the current phase
	private body = new THREE.Vector3();  // where the body lies
	private hosp = new THREE.Vector3();  // hospital centre
	private bay = new THREE.Vector3();   // ambulance bay in front of the hospital
	private bayYaw = Math.PI;
	private car: any = null;
	private carToken = 0;
	private carSettle = 0;
	private ride = 0.9;                  // body centre above the ground
	private kinematic = false;
	private route = new Route();
	private s = 0;                       // distance along the route
	private v = 0;                       // current speed
	private legSpeed = 20;
	private fade = 0;                    // 0 clear .. 1 black
	private fadeTo = 0;
	private step = 0;                    // sub-step inside pickup / deliver / waking
	private onlineFn: any = null;
	private onlineTaken = false;
	private bill = 0;
	private ui: any = null;
	private grey = false;
	private skipReq = false;
	private camHook: any;
	private p0 = new THREE.Vector3();
	private p1 = new THREE.Vector3();
	private p2 = new THREE.Vector3();
	private p3 = new THREE.Vector3();
	private camPos = new THREE.Vector3();
	private camOn = false;
	private lastEtaTxt = '';
	private lastPlayer: any = null;      // [v56.1] last on-foot player character (kept when the receiver is a car / free cam)
	private spawnTries = 0;              // [v56.1] ambulance spawn attempts for this call
	private retryAt = 0;
	private logged = '';

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world as any;
		this.settings = Object.assign({}, DEFAULT_EMS, ((ctx.cfg as any) || {}).ems || {});
		this.findHospital();
		const self = this;
		// camera follows the ambulance during transport: after the character (1) wrote its target,
		// before the camera operator (4) uses it
		this.camHook = { updateOrder: 3.6, update: () => { if (self.camOn) self.world.cameraOperator.target.copy(self.camPos); } };
		this.world.registerUpdatable(this.camHook);
		this.world.realismEMS = {
			state(): any { return { phase: self.phase, eta: self.eta(), online: self.onlineTaken, car: self.car, body: self.body.clone(), hospital: self.hosp.clone() }; },
			requestResponder(): boolean { return self.requestResponder(); },
			cancel(): void { self.cancel('api'); },
			skip(): void { self.skipReq = true; },
			setOnlineProvider(fn: any): void { self.onlineFn = typeof fn === 'function' ? fn : null; },
			reviveAtHospital(): void { self.startDeliver(); },
			reviveHere(): void { self.reviveHere(); },
			get settings(): any { return self.settings; },
			get stats(): any { return self.stats; },
		};
		try
		{
			if (typeof window !== 'undefined') window.addEventListener('keydown', (e: KeyboardEvent) =>
			{
				if (self.phase !== 'enroute' && self.phase !== 'transport' && self.phase !== 'online') return;
				if (e.code === 'Space' || e.code === 'Enter') { self.skipReq = true; e.preventDefault(); }
			});
		}
		catch (e) { /* headless */ }
	}

	// ------------------------------------------------------------------ setup

	private findHospital(): void
	{
		const d: any = this.ctx.data;
		let h: any = null;
		const l: any[] = (d && d.landmarks) || [];
		for (let i = 0; i < l.length; i++) if (l[i] && l[i].kind === 'hospital') { h = l[i]; break; }
		if (!h && d && d.respawn) h = d.respawn;
		const x = h ? h.x : 0, z = h ? h.z : 0;
		this.hosp.set(x, this.ground(x, z), z);
		// the hospital faces north (door at z - 21); the scenario spawn / bay is 20 m west of the door
		const bx = x - 20, bz = z - 28;
		this.bay.set(bx, this.ground(bx, bz), bz);
		this.bayYaw = Math.PI;   // facing north (-z)
	}

	private ground(x: number, z: number): number
	{
		const d: any = this.ctx.data;
		try { const h = d && typeof d.heightAt === 'function' ? d.heightAt(x, z) : 0; return isFinite(h) ? h : 0; } catch (e) { return 0; }
	}

	/** [v56.1] The player's character: on foot, in a vehicle, in story mode, or the last one seen (free cam). */
	private player(): any
	{
		const w = this.world;
		const r: any = w.inputManager ? w.inputManager.inputReceiver : null;
		let c: any = null;
		if (isChar(r)) c = r;
		else if (r && isChar(r.controllingCharacter)) c = r.controllingCharacter;
		else if (w.cameraOperator && isChar(w.cameraOperator.characterCaller)) c = w.cameraOperator.characterCaller;
		if (c) { this.lastPlayer = c; return c; }
		const lp = this.lastPlayer;
		if (isChar(lp) && lp.parent) return lp;   // free cam / camera operator: still the same body
		const cs: any[] = w.characters;
		if (cs) for (let i = 0; i < cs.length; i++) if (cs[i] && cs[i].isRealismPlayer && isChar(cs[i])) { this.lastPlayer = cs[i]; return cs[i]; }
		return null;
	}

	private log(msg: string): void
	{
		if (msg === this.logged) return;
		this.logged = msg;
		try { console.log('[Realism] EMS: ' + msg); } catch (e) { /* ignore */ }
	}

	private emit(): void
	{
		try
		{
			if (typeof window === 'undefined' || typeof (window as any).CustomEvent !== 'function') return;
			window.dispatchEvent(new CustomEvent('realism:ems', { detail: { phase: this.phase, call: { x: this.body.x, y: this.body.y, z: this.body.z, eta: this.eta() } } }));
		}
		catch (e) { /* ignore */ }
	}

	private go(p: Phase): void { this.phase = p; this.t = 0; this.step = 0; this.log('phase ' + p); this.emit(); }

	// ------------------------------------------------------------------ routing

	/** Road route from (ax, az) to (bx, bz) on the GPS road graph, right-hand lane, smoothed. */
	private buildRoute(ax: number, az: number, bx: number, bz: number, endOnRoad: boolean): void
	{
		const X: number[] = [], Y: number[] = [], Z: number[] = [];
		X.push(ax); Y.push(this.ground(ax, az)); Z.push(az);
		const gps = this.world.realismGPS;
		const g: any = gps && gps.roadGraph;
		let ok = false;
		if (g && typeof g.nearest === 'function')
		{
			const s: any = { seg: 0, t: 0, x: 0, z: 0, y: 0, dist: 0 };
			const e: any = { seg: 0, t: 0, x: 0, z: 0, y: 0, dist: 0 };
			if (g.nearest(ax, az, 400, s) && g.nearest(bx, bz, 400, e))
			{
				const path: number[] = [];
				if (g.search(s, e, path) >= 0)
				{
					const RX: number[] = [s.x], RY: number[] = [s.y], RZ: number[] = [s.z];
					for (let i = 0; i < path.length; i++) { const k = path[i]; RX.push(g.xs[k]); RY.push(g.ys ? g.ys[k] : this.ground(g.xs[k], g.zs[k])); RZ.push(g.zs[k]); }
					RX.push(e.x); RY.push(e.y); RZ.push(e.z);
					this.laneShift(RX, RZ);
					for (let i = 0; i < RX.length; i++) { X.push(RX[i]); Y.push(RY[i]); Z.push(RZ[i]); }
					ok = true;
				}
			}
		}
		if (!ok || !endOnRoad) { X.push(bx); Y.push(this.ground(bx, bz)); Z.push(bz); }
		this.dedupe(X, Y, Z);
		this.chaikin(X, Y, Z);
		this.chaikin(X, Y, Z);
		this.route.set(X, Y, Z);
		this.s = 0;
	}

	/** Moves every road point laneOffset metres to the right of the direction of travel. */
	private laneShift(X: number[], Z: number[]): void
	{
		const n = X.length, off = +this.settings.laneOffset || 0;
		if (n < 2 || off === 0) return;
		const ox: number[] = new Array(n), oz: number[] = new Array(n);
		for (let i = 0; i < n; i++)
		{
			let dx = 0, dz = 0;
			if (i > 0) { const ax = X[i] - X[i - 1], az = Z[i] - Z[i - 1], l = Math.sqrt(ax * ax + az * az); if (l > 1e-3) { dx += ax / l; dz += az / l; } }
			if (i < n - 1) { const ax = X[i + 1] - X[i], az = Z[i + 1] - Z[i], l = Math.sqrt(ax * ax + az * az); if (l > 1e-3) { dx += ax / l; dz += az / l; } }
			const l = Math.sqrt(dx * dx + dz * dz);
			if (l < 1e-3) { ox[i] = 0; oz[i] = 0; continue; }
			dx /= l; dz /= l;
			ox[i] = -dz * off; oz[i] = dx * off;   // right of travel (forward -z -> right +x)
		}
		for (let i = 0; i < n; i++) { X[i] += ox[i]; Z[i] += oz[i]; }
	}

	private dedupe(X: number[], Y: number[], Z: number[]): void
	{
		for (let i = X.length - 1; i > 0; i--)
		{
			const dx = X[i] - X[i - 1], dz = Z[i] - Z[i - 1];
			if (dx * dx + dz * dz < 0.25) { X.splice(i, 1); Y.splice(i, 1); Z.splice(i, 1); }
		}
	}

	/** One round of corner cutting (keeps both end points). */
	private chaikin(X: number[], Y: number[], Z: number[]): void
	{
		const n = X.length;
		if (n < 3) return;
		const nx: number[] = [X[0]], ny: number[] = [Y[0]], nz: number[] = [Z[0]];
		for (let i = 0; i < n - 1; i++)
		{
			const dx = X[i + 1] - X[i], dz = Z[i + 1] - Z[i];
			if (dx * dx + dz * dz < 36) { if (i > 0) { nx.push(X[i]); ny.push(Y[i]); nz.push(Z[i]); } continue; }   // short pieces stay as they are
			nx.push(X[i] * 0.75 + X[i + 1] * 0.25); ny.push(Y[i] * 0.75 + Y[i + 1] * 0.25); nz.push(Z[i] * 0.75 + Z[i + 1] * 0.25);
			nx.push(X[i] * 0.25 + X[i + 1] * 0.75); ny.push(Y[i] * 0.25 + Y[i + 1] * 0.75); nz.push(Z[i] * 0.25 + Z[i + 1] * 0.75);
		}
		nx.push(X[n - 1]); ny.push(Y[n - 1]); nz.push(Z[n - 1]);
		X.length = 0; Y.length = 0; Z.length = 0;
		for (let i = 0; i < nx.length; i++) { X.push(nx[i]); Y.push(ny[i]); Z.push(nz[i]); }
	}

	private startLeg(): void
	{
		const st = this.settings;
		const base = Math.max(4, +st.speed || 20);
		const eta = this.route.len / (base * 0.8);
		const maxEta = Math.max(10, +st.maxEtaSeconds || 60);
		this.legSpeed = eta > maxEta ? Math.min(+st.maxSpeed || 45, base * eta / maxEta) : base;
		this.v = 0;
	}

	public eta(): number
	{
		if (this.phase !== 'enroute' && this.phase !== 'transport') return 0;
		const rem = Math.max(0, this.route.len - this.s);
		return rem / Math.max(4, this.legSpeed * 0.8) + (this.phase === 'enroute' && !this.kinematic ? 1 : 0);
	}

	/** Moves s along the route; returns true when the end is reached. */
	private drive(dt: number): boolean
	{
		const R = this.route;
		if (R.n < 2) return true;
		// slow down for the turn 20 m ahead
		R.at(this.s, this.p0); R.at(this.s + 6, this.p1); R.at(this.s + 26, this.p2);
		const ax = this.p1.x - this.p0.x, az = this.p1.z - this.p0.z, bx = this.p2.x - this.p1.x, bz = this.p2.z - this.p1.z;
		const la = Math.sqrt(ax * ax + az * az), lb = Math.sqrt(bx * bx + bz * bz);
		let turn = 0;
		if (la > 1e-3 && lb > 1e-3) turn = Math.acos(Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb))));
		const k = this.legSpeed / Math.max(1, +this.settings.speed || 20);
		const corner = Math.max(4, (+this.settings.cornerSpeed || 8) * Math.max(1, k * 0.7));
		let target = this.legSpeed - (this.legSpeed - corner) * Math.min(1, turn / 1.2);
		const rem = R.len - this.s;
		if (rem < 30) target = Math.min(target, Math.max(3, rem * 0.6));
		const acc = target > this.v ? 6 : 12;
		this.v += Math.max(-acc * dt, Math.min(acc * dt, target - this.v));
		this.s = Math.min(R.len, this.s + this.v * dt);
		return R.len - this.s < 0.5;
	}

	/** Writes the ambulance body (kinematic) at the current route position. */
	private placeCar(): void
	{
		const R = this.route;
		R.at(this.s, this.p0);
		R.at(Math.min(R.len, this.s + 3), this.p1);
		R.at(Math.max(0, this.s - 3), this.p2);
		let fx = this.p1.x - this.p2.x, fz = this.p1.z - this.p2.z;
		const fl = Math.sqrt(fx * fx + fz * fz);
		const x = this.p0.x, z = this.p0.z;
		const gy = Math.max(this.p0.y, this.ground(x, z));
		this.camPos.set(x, gy + this.ride + 0.5, z);
		const car = this.car;
		if (!car || !this.kinematic) return;
		const b: any = car.collision;
		let yaw = b ? this.yawOf(b) : 0;
		let pitch = 0;
		if (fl > 0.2)
		{
			fx /= fl; fz /= fl;
			yaw = Math.atan2(fx, fz);
			const yf = Math.max(this.p1.y, this.ground(this.p1.x, this.p1.z)), yr = Math.max(this.p2.y, this.ground(this.p2.x, this.p2.z));
			pitch = Math.atan2(yf - yr, fl);
		}
		tmpE.set(-pitch, yaw, 0, 'YXZ');
		tmpQ.setFromEuler(tmpE);
		if (!b) return;
		const y = gy + this.ride;
		b.position.set(x, y, z);
		b.quaternion.set(tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w);
		b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
		if (b.previousPosition) b.previousPosition.copy(b.position);
		if (b.interpolatedPosition) b.interpolatedPosition.copy(b.position);
		if (b.previousQuaternion) b.previousQuaternion.copy(b.quaternion);
		if (b.interpolatedQuaternion) b.interpolatedQuaternion.copy(b.quaternion);
		b.aabbNeedsUpdate = true;
	}

	private yawOf(b: any): number
	{
		const q = b.quaternion;
		tmpQ.set(q.x, q.y, q.z, q.w);
		this.p3.set(0, 0, 1).applyQuaternion(tmpQ);
		return Math.atan2(this.p3.x, this.p3.z);
	}

	// ------------------------------------------------------------------ ambulance

	private spawnCar(): void
	{
		const pol = this.world.realismPolice;
		this.spawnTries++;
		this.retryAt = this.t + 3;
		if (!pol || typeof pol.spawnAmbulance !== 'function') { this.log('no police / vehicle system, ambulance runs without a model'); return; }
		const token = ++this.carToken;
		const self = this;
		R0(this.route, this.p0, this.p1);
		let yaw = this.bayYaw;
		const dx = this.p1.x - this.p0.x, dz = this.p1.z - this.p0.z;
		if (dx * dx + dz * dz > 0.01) yaw = Math.atan2(dx, dz);
		const st = this.settings;
		try
		{
			const got = pol.spawnAmbulance({
				position: { x: this.p0.x, y: this.ground(this.p0.x, this.p0.z) + 0.6, z: this.p0.z },
				heading: yaw,
				unit: st.unit,
				ems: { colA: st.colA, colB: st.colB, unit: st.unit, rgb: [0.95, 0.95, 0.95] },
				onSpawn(car: any): void
				{
					if (token !== self.carToken || (self.phase !== 'enroute' && self.phase !== 'online' && self.phase !== 'wasted'))
					{ try { pol.removeEmergency(car); } catch (e) { /* ignore */ } return; }
					self.car = car;
					self.carSettle = 0;
					self.kinematic = false;
					car.realismEMSDriving = true;
					try { const els = pol.els; if (els) els.setStage(car, 3); } catch (e) { /* no ELS */ }
					self.log('ambulance ' + (st.unit || '') + ' spawned');
				},
			});
			if (!got && !this.car) this.log('ambulance model still loading (try ' + this.spawnTries + ')');
		}
		catch (e) { console.warn('[Realism] EMS: ambulance spawn failed', e); }
	}

	/** After a short settle on its wheels: measure the ride height, then switch to kinematic. */
	private makeKinematic(): void
	{
		const car = this.car;
		if (!car || this.kinematic) return;
		const b: any = car.collision;
		if (!b) return;
		const h = b.position.y - this.ground(b.position.x, b.position.z);
		this.ride = isFinite(h) && h > 0.3 && h < 1.8 ? h : 0.9;
		b.type = (CANNON.Body as any).KINEMATIC;
		b.mass = 0;
		b.updateMassProperties();
		b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
		this.kinematic = true;
	}

	private removeCar(): void
	{
		this.carToken++;
		const car = this.car;
		this.car = null;
		this.kinematic = false;
		if (!car) return;
		const pol = this.world.realismPolice;
		try { if (pol && pol.els) pol.els.setStage(car, 0); } catch (e) { /* ignore */ }
		try { if (pol && typeof pol.removeEmergency === 'function') pol.removeEmergency(car); else this.world.remove(car); }
		catch (e) { console.warn('[Realism] EMS: ambulance remove failed', e); }
	}

	// ------------------------------------------------------------------ flow

	private onDeath(ch: any): void
	{
		this.ch = ch;
		this.stats.calls++;
		this.onlineTaken = false;
		this.skipReq = false;
		this.spawnTries = 0;
		this.retryAt = 0;
		this.body.copy(ch.position);
		this.log('player died at ' + Math.round(this.body.x) + ', ' + Math.round(this.body.z));
		this.setGrey(true);
		this.showUI(true);
		this.uiText('WASTED', '');
		this.go('wasted');
	}

	public requestResponder(): boolean
	{
		const ch = this.player();
		if (!ch || !ch.isDead) return false;
		if (this.phase === 'idle') { this.onDeath(ch); this.t = 999; return true; }
		if (this.phase === 'online') { this.dispatchAI(); return true; }
		return false;
	}

	private dispatchAI(): void
	{
		if (this.ch) this.body.copy(this.ch.position);
		this.buildRoute(this.bay.x, this.bay.z, this.body.x, this.body.z, true);
		this.startLeg();
		this.go('enroute');
		this.spawnCar();
	}

	private startPickup(): void
	{
		this.go('pickup');
		this.fadeTo = 1;
	}

	private startDeliver(): void
	{
		if (!this.ch || this.phase === 'idle' || this.phase === 'deliver' || this.phase === 'waking') return;
		this.go('deliver');
		this.fadeTo = 1;
	}

	private reviveHere(): void
	{
		const ch = this.ch;
		if (!ch || this.phase === 'idle') return;
		this.removeCar();
		this.camOn = false;
		try { ch.visible = true; if (ch.isDead) ch.revive(); } catch (e) { /* ignore */ }
		this.finish('Revived by EMS');
	}

	public cancel(why: string): void
	{
		if (this.phase === 'idle') return;
		this.log('call cancelled (' + why + ')');
		this.stats.cancelled++;
		this.removeCar();
		this.camOn = false;
		try { if (this.ch) this.ch.visible = true; } catch (e) { /* ignore */ }
		this.fade = 0; this.fadeTo = 0;
		this.setGrey(false);
		this.showUI(false);
		this.ch = null;
		this.go('idle');
	}

	private finish(msg: string): void
	{
		this.camOn = false;
		this.setGrey(false);
		this.fadeTo = 0;
		this.uiText('', '');
		this.ch = null;
		this.stats.delivered++;
		this.go('waking');
		if (msg) realismToast(msg, 5000);
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const w = this.world;
		if (w.realismPaused === true) return;
		if (!this.settings.enabled) return;
		const dt = Math.min(0.1, unscaledTimeStep || timeStep || 0.016);
		this.t += dt;
		this.updateFade(dt);

		if (this.phase === 'idle')
		{
			const ch = this.player();
			if (ch && ch.isDead) this.onDeath(ch);
			return;
		}
		if (this.phase === 'waking')
		{
			if (this.t > 0.8) { this.showUI(false); this.go('idle'); }
			return;
		}

		const ch = this.ch;
		// revived by someone else (Shift+R) or a new player model: call off
		if (this.phase !== 'deliver' && (!ch || !ch.isDead)) { this.cancel('revived'); return; }

		const skip = this.skipReq;
		this.skipReq = false;

		switch (this.phase)
		{
			case 'wasted':
				if (this.t < 1.5) this.body.copy(ch.position);   // the body is still falling
				if (this.t >= (+this.settings.wastedSeconds || 3))
				{
					let taken = false;
					if (this.onlineFn)
					{
						try { taken = this.onlineFn({ x: this.body.x, y: this.body.y, z: this.body.z, hospital: { x: this.hosp.x, z: this.hosp.z } }) === true; }
						catch (e) { console.warn('[Realism] EMS online provider threw', e); }
					}
					if (taken) { this.onlineTaken = true; this.stats.online++; this.go('online'); this.uiText('', 'An EMS responder is on the way'); }
					else this.dispatchAI();
				}
				break;

			case 'online':
				if (skip || this.t > (+this.settings.onlineWaitSeconds || 60)) this.dispatchAI();
				break;

			case 'enroute':
			{
				if (this.car && !this.kinematic) { this.carSettle += dt; if (this.carSettle > 0.9) this.makeKinematic(); else break; }
				if (!this.car && this.spawnTries < 4 && this.t >= this.retryAt && this.carToken > 0) this.spawnCar();   // [v56.1] model was still loading: try again
				if (!this.car && this.t < 1) break;   // give the spawn a moment (car.glb may still be loading)
				let done = this.drive(dt);
				if (skip) { this.s = this.route.len; done = true; }
				this.placeCar();
				this.etaText('Waiting for EMS');
				if (done || this.t > this.route.len / 3 + 60) this.startPickup();
				break;
			}

			case 'pickup':
				if (this.step === 0 && this.fade >= 0.99)
				{
					this.step = 1;
					try { ch.visible = false; } catch (e) { /* ignore */ }
					const cx = this.car && this.car.collision ? this.car.collision.position.x : this.body.x;
					const cz = this.car && this.car.collision ? this.car.collision.position.z : this.body.z;
					this.buildRoute(cx, cz, this.bay.x, this.bay.z, false);
					this.startLeg();
					if (this.car && !this.kinematic) this.makeKinematic();
					this.placeCar();
					this.camOn = true;
					this.t = 0;
				}
				else if (this.step === 1 && this.t > 0.4) { this.fadeTo = 0; this.go('transport'); }
				break;

			case 'transport':
			{
				let done = this.drive(dt);
				if (skip) { this.s = this.route.len; done = true; }
				this.placeCar();
				this.camOn = true;
				this.etaText('Transport to St. Mary Medical Center');
				if (done || this.t > this.route.len / 3 + 60) this.startDeliver();
				break;
			}

			case 'deliver':
				this.deliverStep(ch);
				break;
		}
	}

	private deliverStep(ch: any): void
	{
		if (this.step === 0)
		{
			if (this.fade < 0.99) return;
			this.step = 1; this.t = 0;
			this.removeCar();
			this.camOn = false;
			try { if (ch.isDead) ch.revive(); } catch (e) { console.warn('[Realism] EMS revive failed', e); }
			return;
		}
		if (this.step === 1 && this.t > 0.25)
		{
			this.step = 2;
			let bed: any = null;
			try { const it = this.world.realismInteractions; if (it && typeof it.hospitalBeds === 'function') { const l = it.hospitalBeds(this.hosp.x, this.hosp.z); if (l.length) bed = l[0]; } } catch (e) { /* ignore */ }
			try
			{
				if (!ch.physicsEnabled) ch.setPhysicsEnabled(true);
				if (bed) ch.setPosition(bed.ex, bed.y + 1.0, bed.ez);
				else ch.setPosition(this.hosp.x, this.ground(this.hosp.x, this.hosp.z - 23) + 1.0, this.hosp.z - 23);
				if (typeof ch.resetVelocity === 'function') ch.resetVelocity();
				ch.visible = true;
			}
			catch (e) { console.warn('[Realism] EMS teleport failed', e); }
			let inBed = false;
			if (bed) { try { inBed = this.world.realismInteractions.lieIn(bed) === true; } catch (e) { /* ignore */ } }
			this.bill = 0;
			const amount = +this.settings.hospitalBill || 0;
			if (amount > 0)
			{
				try { const eco = this.world.realismEconomy; if (eco && typeof eco.spend === 'function' && eco.spend(amount, 'Emergency care', 'St. Mary Medical Center')) this.bill = amount; } catch (e) { /* ignore */ }
			}
			const msg = 'St. Mary Medical Center: you were treated' + (this.bill > 0 ? ' ($' + this.bill + ' hospital bill)' : '') + (inBed ? '. Press E to get up.' : '.');
			this.finish(msg);
		}
	}

	// ------------------------------------------------------------------ screen

	private updateFade(dt: number): void
	{
		if (this.fade === this.fadeTo) return;
		const k = dt / 0.6;
		this.fade = this.fadeTo > this.fade ? Math.min(this.fadeTo, this.fade + k) : Math.max(this.fadeTo, this.fade - k);
		if (this.ui) this.ui.fade.style.opacity = String(this.fade);
	}

	private setGrey(on: boolean): void
	{
		if (this.grey === on) return;
		this.grey = on;
		if (!this.settings.grayscale) return;
		try { const el = this.world.renderer && this.world.renderer.domElement; if (el) el.style.filter = on ? 'grayscale(0.9) brightness(0.85)' : ''; } catch (e) { /* headless */ }
	}

	private ensureUI(): any
	{
		if (this.ui) return this.ui;
		if (typeof document === 'undefined' || !document.body) return null;
		const root = document.createElement('div');
		root.id = 'rr-ems';
		root.className = 'rr-ems';
		let st = root.style;
		st.position = 'fixed'; st.left = '0'; st.top = '0'; st.right = '0'; st.bottom = '0'; st.pointerEvents = 'none'; st.zIndex = '10060'; st.display = 'none';
		const vig = document.createElement('div');
		vig.className = 'rr-ems-vignette';
		st = vig.style;
		st.position = 'absolute'; st.left = '0'; st.top = '0'; st.right = '0'; st.bottom = '0';
		st.background = 'radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(0,0,0,.65) 100%)';
		const fade = document.createElement('div');
		fade.className = 'rr-ems-fade';
		st = fade.style;
		st.position = 'absolute'; st.left = '0'; st.top = '0'; st.right = '0'; st.bottom = '0'; st.background = '#000'; st.opacity = '0';
		const big = document.createElement('div');
		big.className = 'rr-ems-wasted';
		st = big.style;
		st.position = 'absolute'; st.left = '0'; st.right = '0'; st.top = '38%'; st.textAlign = 'center';
		st.font = '900 clamp(48px, 11vw, 120px) Impact, "Arial Black", system-ui, sans-serif'; st.color = '#c0141b';
		st.letterSpacing = '0.06em'; st.textShadow = '0 3px 0 #000, 0 0 18px rgba(0,0,0,.8)'; st.opacity = '0'; st.transition = 'opacity 0.9s';
		const sub = document.createElement('div');
		sub.className = 'rr-ems-sub';
		st = sub.style;
		st.position = 'absolute'; st.left = '0'; st.right = '0'; st.top = '58%'; st.textAlign = 'center';
		st.font = '600 clamp(15px, 3.4vw, 22px) system-ui, sans-serif'; st.color = '#fff'; st.textShadow = '0 2px 4px #000';
		const btn = document.createElement('button');
		btn.textContent = 'Skip  (Space)';
		btn.className = 'rr-ems-skip';
		btn.type = 'button';
		st = btn.style;
		st.position = 'absolute'; st.left = '50%'; st.bottom = '12%'; st.transform = 'translateX(-50%)'; st.pointerEvents = 'auto';
		st.padding = '10px 22px'; st.borderRadius = '22px'; st.border = '2px solid rgba(255,255,255,.7)'; st.background = 'rgba(12,14,20,.7)';
		st.color = '#fff'; st.font = '600 15px system-ui, sans-serif'; st.display = 'none'; st.cursor = 'pointer';
		const self = this;
		const press = (e: any) => { self.skipReq = true; try { e.preventDefault(); e.stopPropagation(); } catch (x) { /* ignore */ } };
		btn.addEventListener('click', press);
		btn.addEventListener('touchstart', press, { passive: false } as any);
		root.appendChild(vig); root.appendChild(fade); root.appendChild(big); root.appendChild(sub); root.appendChild(btn);
		document.body.appendChild(root);
		this.ui = { root: root, fade: fade, big: big, sub: sub, btn: btn, vig: vig };
		this.log('death screen ready');
		return this.ui;
	}

	private showUI(on: boolean): void
	{
		const u = this.ensureUI();
		if (!u) return;
		try { if (on && !u.root.parentNode && document.body) document.body.appendChild(u.root); } catch (e) { /* ignore */ }
		u.root.style.display = on ? 'block' : 'none';
		if (on) addCls(u.root, 'rr-ems-on'); else { remCls(u.root, 'rr-ems-on'); remCls(u.big, 'rr-ems-show'); }
		if (!on) { u.big.style.opacity = '0'; u.sub.textContent = ''; u.btn.style.display = 'none'; u.fade.style.opacity = '0'; this.fade = 0; this.fadeTo = 0; }
	}

	private uiText(big: string, sub: string): void
	{
		const u = this.ui;
		this.lastEtaTxt = '';
		if (!u) return;
		if (big) u.big.textContent = big;
		u.big.style.opacity = big ? '1' : '0';
		if (big) addCls(u.big, 'rr-ems-show'); else remCls(u.big, 'rr-ems-show');
		u.sub.textContent = sub;
		u.btn.style.display = this.phase === 'online' ? 'block' : 'none';
	}

	private etaText(label: string): void
	{
		const u = this.ui;
		if (!u) return;
		const e = Math.ceil(this.eta());
		const txt = label + '...  ETA ' + Math.floor(e / 60) + ':' + (e % 60 < 10 ? '0' : '') + (e % 60);
		if (txt === this.lastEtaTxt) return;   // only touch the DOM once a second
		this.lastEtaTxt = txt;
		u.sub.textContent = txt;
		if (this.phase === 'transport' || this.t > 1.2) { u.big.style.opacity = '0'; remCls(u.big, 'rr-ems-show'); }
		u.btn.style.display = 'block';
	}
}

function isChar(c: any): boolean { return !!c && c.characterCapsule !== undefined && !!c.position; }
function addCls(el: any, c: string): void { try { if (el.classList) el.classList.add(c); } catch (e) { /* ignore */ } }
function remCls(el: any, c: string): void { try { if (el.classList) el.classList.remove(c); } catch (e) { /* ignore */ } }

/** First two points of a route (start, direction). */
function R0(r: Route, a: THREE.Vector3, b: THREE.Vector3): void
{
	r.at(0, a);
	r.at(Math.min(r.len, 4), b);
}

export function buildEMS(ctx: RealismCtx): RealismEMS
{
	const e = new RealismEMS(ctx);
	ctx.world.registerUpdatable(e);
	try { console.log('[Realism] EMS ready v56.1 (death screen + ambulance). Test: realismWorld.realismEMS.state()'); } catch (x) { /* ignore */ }
	return e;
}
