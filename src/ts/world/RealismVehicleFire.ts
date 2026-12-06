/*
 * RealismVehicleFire.ts  [AE]
 * ---------------------------
 * Vehicle health, fire and explosions for every vehicle: the player's, parked / owned, police and custom
 * cars (all Sketchbook Vehicles in world.vehicles) and NPC traffic (a damaged traffic car is turned into
 * a real Car through RealismTraffic.realize, its driver bails out).
 *
 *  - Damage from collisions (Vehicle.ts reports every first contact; other code can call
 *    window.RealismVehicleDamage.onImpact too, the same crash counts once), gunshots (RealismWeapons.ts
 *    calls onBullet when a bullet hits a vehicle body) and explosions nearby (chain reactions, capped).
 *  - Stages (RealismVehicleHealth.ts): engine smoke -> engine fire -> explosion -> wreck burns ~25 s
 *    -> smoulders -> charred wreck. The wreck's materials are swapped for a charred black one.
 *  - Explosion: flash (one light borrowed from RealismPerformance's point-light pool for 0.4 s, so the
 *    light count and the shaders never change; none on the low preset, which has no pool), fireball,
 *    embers, debris, black smoke, a boom (the weapons' WebAudio), a kick to the car and every dynamic
 *    body / character / NPC in explosionRadius, damage to people (characters: takeDamage + ragdoll,
 *    NPCs: realismNPCs.damage), vehicles (chain), panic, and a 'crime' event (realismEvents) when the
 *    player caused it. There is no wanted-level system in this build ([A] removed heat), so that event
 *    is the only police-side reaction.
 *  - At most fx.maxFires vehicles draw flames at once: the newest win, an older burning wreck goes
 *    straight to smouldering. Emission is halved on the low preset and skipped past 220 m.
 *  - Online: realism-multiplayer.js does not sync vehicle health. TODO(multiplayer): send explosions.
 *
 * API: window.RealismVehicleDamage = (world as any).realismVehicleDamage = {
 *   onImpact(vehicle, impulse, point?)   impulse in N*s (number or {x,y,z}); vehicle = Vehicle or its body
 *   onBullet(body, damage, point?, dir?) -> true when the body was a vehicle
 *   damage(vehicle, hp, byPlayer?), health(vehicle) -> { hp, max, stage }, explode(vehicle), repair(vehicle),
 *   stats, settings }
 * Config: fx.vehicleFire (true), fx.maxFires (4), fx.maxChain (3), vehicles.health (1000),
 *   vehicles.bulletDamage (1.5), vehicles.explosionRadius (9), vehicles.explosionDamage (140).
 */

import * as THREE from 'three';
import { FireFX, RND, fillRand } from './RealismFireFX';
import { VehicleHealth, ChainLimiter, HealthSettings, healthSettings, ST_OK, ST_SMOKE, ST_FIRE, ST_BURNING, ST_SMOULDER, ST_OUT, EV_EXPLODE, STAGE_NAMES, FrameStep } from './RealismVehicleHealth';

/** Scratch point (own class: unboxed double fields, see FrameStep). */
class P3 { public x = 0.5; public y = 0.5; public z = 0.5; }

interface VehState
{
	veh: any;
	h: VehicleHealth;
	accA: number;     // flame emission accumulator
	accS: number;     // smoke emission accumulator
	charred: boolean;
	hx: number; hy: number; hz: number;     // chassis half extents (local)
	oy: number;                              // chassis centre offset (local y)
}

/** A big low boom for WeaponAudio.shot (no sound file needed). */
const BOOM = { crack: 0.35, crackFreq: 900, body: 1.0, bodyFreq: 600, bodyDecay: 0.6, thump: 1.0, thumpFreq: 55, thumpDecay: 0.7, tail: 0.6, tailDecay: 1.6, gain: 1.0 };

export class VehicleFireSystem
{
	public updateOrder: number = 9.3;      // after RealismPerformance (8) places its lights
	public settings: HealthSettings;
	public fx: FireFX;
	public states: VehState[] = [];
	public stats = { damaged: 0, fires: 0, explosions: 0, held: 0, realized: 0, bullets: 0, impacts: 0 };
	public api: any;
	public time = 0.5;

	private ctx: any;
	private byVeh = new Map<any, VehState>();
	private limiter: ChainLimiter;
	private charredMat: THREE.Material;
	private flashT = 0;
	private flashPos = new THREE.Vector3();
	private v1 = new THREE.Vector3();
	private camPos = new P3();
	private emitScale = 1;
	private impScratch = new THREE.Vector3();
	private frame = new FrameStep();
	private loc = new P3();
	private light = 0.5;

	constructor(ctx: any, settings?: HealthSettings)
	{
		this.ctx = ctx;
		this.time = 0;
		this.settings = settings || healthSettings(ctx.cfg);
		this.limiter = new ChainLimiter(this.settings.maxChain, this.settings.chainRefill);
		this.fx = new FireFX(ctx.world.graphicsWorld);
		const low = ctx.presetName === 'low' || (ctx.preset && ctx.preset.pointLights === 0);
		this.emitScale = low ? 0.5 : 1;
		this.fx.quality = this.emitScale;
		const m = new THREE.MeshLambertMaterial({ color: 0x15130f });
		m.name = 'realismCharred';
		try { if (ctx.world.sky && ctx.world.sky.csm) ctx.world.sky.csm.setupMaterial(m); } catch (e) { /* headless */ }
		this.charredMat = m;
		const self = this;
		this.api = {
			onImpact: (vehicle: any, impulse: any, point?: any): number => self.onImpact(vehicle, impulse, point),
			onBullet: (body: any, damage: number, point?: any, dir?: any): boolean => self.onBullet(body, damage, point, dir),
			damage: (vehicle: any, hp: number, byPlayer?: boolean): boolean => { const st = self.ensure(self.resolve(vehicle)); if (!st) return false; st.h.damage(hp, !!byPlayer); return true; },
			health: (vehicle: any): any => { const v = self.resolve(vehicle); const st = v ? self.byVeh.get(v) : null; return st ? { hp: st.h.hp, max: st.h.max, stage: STAGE_NAMES[st.h.stage] } : (v ? { hp: self.settings.max, max: self.settings.max, stage: 'ok' } : null); },
			explode: (vehicle: any): boolean => { const st = self.ensure(self.resolve(vehicle)); if (!st || st.h.stage >= ST_BURNING) return false; st.h.damage(st.h.hp + 1, true); st.h.t = self.settings.fuse; return true; },
			repair: (vehicle: any): boolean => self.repair(self.resolve(vehicle)),
			explodeAt: (x: number, y: number, z: number, opts?: any): void => self.explodeAt(x, y, z, opts),   // v58
			stats: this.stats,
			settings: this.settings,
		};
	}

	// ------------------------------------------------------------------ lookups

	private player(): any
	{
		const w: any = this.ctx.world;
		return w.realismNPCs && w.realismNPCs.player ? w.realismNPCs.player : null;
	}

	/** A Vehicle from a Vehicle or its cannon body (null for anything else). */
	public resolve(x: any): any
	{
		if (!x) return null;
		if (x.collision && x.rayCastVehicle) return x;
		if (x.realismVehicle && x.realismVehicle.collision === x) return x.realismVehicle;   // tagged in Vehicle.ts
		const list: any[] = this.ctx.world.vehicles || [];
		for (let i = 0; i < list.length; i++) if (list[i].collision === x) return list[i];
		return null;
	}

	private ensure(v: any): VehState
	{
		if (!v) return null;
		let st = this.byVeh.get(v);
		if (st) return st;
		st = { veh: v, h: new VehicleHealth(this.settings), accA: 0, accS: 0, charred: false, hx: 0.9, hy: 0.6, hz: 2.1, oy: 0 };
		this.measure(st);
		this.byVeh.set(v, st);
		this.states.push(st);
		this.stats.damaged = this.states.length;
		return st;
	}

	/** Chassis box from the collision shapes (local space). */
	private measure(st: VehState): void
	{
		const b: any = st.veh.collision;
		if (!b || !b.shapes) return;
		let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (let i = 0; i < b.shapes.length; i++)
		{
			const s = b.shapes[i], o = b.shapeOffsets ? b.shapeOffsets[i] : null;
			const he = s.halfExtents;
			const r = he ? 0 : (s.radius || 0);
			const hx = he ? he.x : r, hy = he ? he.y : r, hz = he ? he.z : r;
			const ox = o ? o.x : 0, oy = o ? o.y : 0, oz = o ? o.z : 0;
			x0 = Math.min(x0, ox - hx); x1 = Math.max(x1, ox + hx);
			y0 = Math.min(y0, oy - hy); y1 = Math.max(y1, oy + hy);
			z0 = Math.min(z0, oz - hz); z1 = Math.max(z1, oz + hz);
		}
		if (!isFinite(x0) || x1 - x0 < 0.5 || z1 - z0 < 0.5) return;
		st.hx = (x1 - x0) / 2; st.hy = Math.max(0.3, (y1 - y0) / 2); st.hz = (z1 - z0) / 2; st.oy = (y0 + y1) / 2;
	}

	// ------------------------------------------------------------------ damage in

	/** Collision report. impulse N*s (number or vector). Returns hp taken. */
	public onImpact(vehicle: any, impulse: any, point?: any): number
	{
		if (!this.settings.enabled || !vehicle) return 0;
		let j = 0;
		if (typeof impulse === 'number') j = Math.abs(impulse);
		else if (impulse && typeof impulse.x === 'number') j = Math.sqrt(impulse.x * impulse.x + impulse.y * impulse.y + impulse.z * impulse.z);
		if (vehicle.realismTraffic)
		{
			// a traffic car's kinematic body: same maths with a stock car's mass
			const tdv = j / 50, hp = Math.max(0, tdv - this.settings.impactThreshold) * this.settings.impactDamage;
			if (hp > 0) { this.stats.impacts++; this.damageTraffic(vehicle.realismTraffic, hp, false); }
			return hp;
		}
		const v = this.resolve(vehicle);
		if (!v) return 0;
		const mass = v.collision && v.collision.mass > 0 ? v.collision.mass : 50;
		const dv = j / mass;
		if (dv <= this.settings.impactThreshold) return 0;
		const pl = this.player();
		const byPlayer = !!pl && (v.controllingCharacter === pl);
		const st = this.ensure(v);
		this.stats.impacts++;
		return st.h.impact(dv, this.time, byPlayer);
	}

	/** A bullet hit a physics body. Returns true when it was a vehicle (or a traffic car). */
	public onBullet(body: any, damage: number, point?: any, dir?: any): boolean
	{
		if (!this.settings.enabled || !body) return false;
		const tc = body.realismTraffic;
		if (tc) { this.stats.bullets++; this.damageTraffic(tc, damage * this.settings.bulletDamage, true); return true; }
		const v = this.resolve(body);
		if (!v) return false;
		this.stats.bullets++;
		const st = this.ensure(v);
		let onEngine = false;
		if (point && typeof point.x === 'number' && v.matrixWorld)
		{
			this.v1.set(point.x, point.y, point.z);
			v.worldToLocal(this.v1);
			onEngine = this.v1.z > st.hz * 0.25;
		}
		st.h.bullet(damage, onEngine, true);
		return true;
	}

	/** Damage to a traffic car (kept on the traffic record); from smoke on it becomes a real Car. */
	private damageTraffic(tc: any, hp: number, byPlayer: boolean): void
	{
		if (!tc.realismHealth) tc.realismHealth = new VehicleHealth(this.settings);
		const h: VehicleHealth = tc.realismHealth;
		h.damage(hp, byPlayer);
		if (h.stage < ST_SMOKE) return;
		const traffic: any = (this.ctx.world as any).realismTraffic;
		if (!traffic || typeof traffic.realize !== 'function') return;
		let car: any = null;
		try { car = traffic.realize(tc); } catch (e) { console.warn('[Realism] traffic realize failed', e); }
		tc.realismHealth = null;
		if (!car) return;
		this.stats.realized++;
		const st = this.ensure(car);
		st.h = h;
	}

	public repair(v: any): boolean
	{
		const st = v ? this.byVeh.get(v) : null;
		if (!st || st.charred) return false;
		st.h = new VehicleHealth(this.settings);
		return true;
	}

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number): void
	{
		if (!this.settings.enabled) return;
		const f = this.frame;
		const ts = timeStep > 0 ? timeStep : 0;
		f.dt = ts < 0.1 ? ts : 0.1;
		this.time += f.dt;
		this.limiter.advance(f);
		const world: any = this.ctx.world;
		const cam = world.camera;
		if (cam) { const cp = cam.position; this.camPos.x = cp.x; this.camPos.y = cp.y; this.camPos.z = cp.z; }
		let flames = 0, fires = 0;
		const maxFires = this.settings.maxFires;
		for (let i = this.states.length - 1; i >= 0; i--)
		{
			const st = this.states[i];
			const v = st.veh;
			if (!v.world)
			{
				this.byVeh.delete(v);
				this.states[i] = this.states[this.states.length - 1];
				this.states.pop();
				continue;
			}
			const h = st.h;
			const ev = h.advance(f, this.limiter.tokens > 0);
			if (ev === EV_EXPLODE) { this.limiter.take(); this.explode(st); }
			else if (h.stage === ST_FIRE && h.t >= this.settings.fuse) this.stats.held++;
			const burning = h.stage === ST_FIRE || h.stage === ST_BURNING;
			const flamesOn = burning && flames < maxFires;
			if (burning)
			{
				fires++;
				if (flamesOn) flames++;
				else if (h.stage === ST_BURNING) h.extinguish();
			}
			this.emit(st, flamesOn);
		}
		this.stats.fires = fires;
		this.stats.damaged = this.states.length;
		this.updateLightLevel();
		const fx = this.fx;
		fx.dt = f.dt; fx.time = this.time; fx.light = this.light;
		fx.step();
		this.updateFlash();
	}

	/** World point of local (lx, ly, lz) on the vehicle into fx.x / y / z (inlined matrix maths, no allocation). */
	private toFx(st: VehState): void
	{
		const e = st.veh.matrixWorld.elements, l = this.loc, fx = this.fx;
		fx.x = e[0] * l.x + e[4] * l.y + e[8] * l.z + e[12];
		fx.y = e[1] * l.x + e[5] * l.y + e[9] * l.z + e[13];
		fx.z = e[2] * l.x + e[6] * l.y + e[10] * l.z + e[14];
	}

	private emit(st: VehState, flamesOn: boolean): void
	{
		const h = st.h;
		if (h.stage === ST_OK || h.stage === ST_OUT) return;
		const v = st.veh;
		const dx = v.position.x - this.camPos.x, dy = v.position.y - this.camPos.y, dz = v.position.z - this.camPos.z;
		if (dx * dx + dy * dy + dz * dz > 220 * 220) return;
		const dt = this.frame.dt;
		const q = this.emitScale;
		const R = RND;
		const s = this.settings, fx = this.fx, l = this.loc;
		const top = st.oy + st.hy;
		let smokeRate = 0, flameRate = 0, black = false, smokeSize = 0.6;
		if (h.stage === ST_SMOKE) { smokeRate = 3 + 6 * (1 - (h.hp / h.max - s.fireAt) / (s.smokeAt - s.fireAt)); smokeSize = 0.5; }
		else if (h.stage === ST_FIRE) { smokeRate = 7; black = true; flameRate = flamesOn ? 20 : 0; smokeSize = 0.8; }
		else if (h.stage === ST_BURNING) { smokeRate = 7; black = true; flameRate = flamesOn ? 30 : 0; smokeSize = 1.1; }
		else if (h.stage === ST_SMOULDER) { const k = 1 - h.t / s.smoulderTime; smokeRate = 2.5 * (k > 0.2 ? k : 0.2); smokeSize = 0.8; }
		const wreck = h.stage >= ST_BURNING;
		st.accS += smokeRate * q * dt;
		while (st.accS >= 1)
		{
			st.accS -= 1;
			fillRand();
			if (wreck) { l.x = (R[0] - 0.5) * st.hx * 1.4; l.y = top; l.z = (R[1] - 0.5) * st.hz * 1.6; }
			else { l.x = (R[0] - 0.5) * st.hx * 0.6; l.y = top; l.z = st.hz * 0.6; }
			this.toFx(st);
			fx.size = smokeSize;
			fx.smokePuff(black);
		}
		st.accA += flameRate * q * dt;
		while (st.accA >= 1)
		{
			st.accA -= 1;
			fillRand();
			if (wreck) { l.x = (R[0] - 0.5) * st.hx * 1.6; l.y = top - 0.15; l.z = (R[1] - 0.5) * st.hz * 1.7; fx.size = 1.1; }
			else { l.x = (R[0] - 0.5) * st.hx * 0.8; l.y = top - 0.1; l.z = st.hz * 0.6; fx.size = 0.7; }
			this.toFx(st);
			fx.flame();
		}
	}

	/** Daylight factor (this.light) for the smoke shading, from the sun direction. */
	private updateLightLevel(): void
	{
		const world: any = this.ctx.world;
		const sky: any = world.sky;
		let up = 0.7;
		if (sky && sky.csm && sky.csm.lightDirection) up = -sky.csm.lightDirection.y;
		else if (sky && sky.sunPosition)
		{
			const p = sky.sunPosition, len = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
			if (len > 0) up = p.y / len;
		}
		const lv = 0.25 + up * 1.2;
		this.light = Math.max(0.15, Math.min(1, lv));
	}

	// ------------------------------------------------------------------ explosion

	private explode(st: VehState): void
	{
		this.stats.explosions++;
		const world: any = this.ctx.world;
		const v = st.veh;
		const s = this.settings;
		this.loc.x = 0; this.loc.y = st.oy; this.loc.z = 0;
		this.toFx(st);
		const cx = this.fx.x, cy = this.fx.y, cz = this.fx.z;
		this.fx.size = s.explosionRadius * 0.55;
		this.fx.explosion();
		if (world && world.realismInput && typeof world.realismInput.rumbleAt === 'function') world.realismInput.rumbleAt(cx, cy, cz, s.explosionRadius);   // [AF] controller vibration
		this.flashT = 0.45;
		this.flashPos.set(cx, cy + 1.2, cz);
		// the car: dead engine, kicked up and spun, charred
		v.realismWrecked = true;
		v.engineOff = true;
		try { if (typeof v.applyEngineForce === 'function') v.applyEngineForce(0); } catch (e) { /* ignore */ }
		const b = v.collision;
		if (b && b.mass > 0)
		{
			b.velocity.y += 5 + Math.random() * 2.5;
			b.angularVelocity.x += (Math.random() - 0.5) * 3;
			b.angularVelocity.z += (Math.random() - 0.5) * 3;
			if (b.wakeUp) b.wakeUp();
		}
		this.char(st);
		this.blast(cx, cy, cz, v, st.h.byPlayer, s.explosionRadius, s.explosionDamage, s.explosionVehicleDamage, s.explosionImpulse);
		this.boom(cx, cy, cz);
		const ev = world.realismEvents;
		if (st.h.byPlayer && ev && typeof ev.emit === 'function')
		{
			try { ev.emit('crime', { kind: 'vehicleExplosion', position: new THREE.Vector3(cx, cy, cz) }); } catch (e) { /* ignore */ }
		}
	}

	/** Damage + kick to everything around the blast (event-time only, not per frame). */
	/** v58: a free-standing explosion (grenade, C4, explosive rifle round) at (x, y, z). Same fireball, flash,
	 *  sound and blast as a car explosion. opts: radius (m), damage (hp to people at the centre), vehicleDamage
	 *  (hp to cars at the centre), impulse, byPlayer. Event-time only. */
	public explodeAt(x: number, y: number, z: number, opts?: any): void
	{
		const s = this.settings, o = opts || {};
		const R = Number(o.radius) > 0 ? Number(o.radius) : s.explosionRadius;
		const dmg = Number(o.damage) >= 0 ? Number(o.damage) : s.explosionDamage;
		const vdmg = Number(o.vehicleDamage) >= 0 ? Number(o.vehicleDamage) : s.explosionVehicleDamage;
		const imp = Number(o.impulse) >= 0 ? Number(o.impulse) : s.explosionImpulse;
		this.stats.explosions++;
		const fx = this.fx;
		fx.x = x; fx.y = y; fx.z = z;
		fx.size = R * 0.55;
		try { fx.explosion(); } catch (e) { /* headless */ }
		const world: any = this.ctx.world;
		if (world && world.realismInput && typeof world.realismInput.rumbleAt === 'function') world.realismInput.rumbleAt(x, y, z, R);
		this.flashT = 0.45;
		this.flashPos.set(x, y + 1.2, z);
		this.blast(x, y, z, null, o.byPlayer !== false, R, dmg, vdmg, imp);
		this.boom(x, y, z);
		const ev = world.realismEvents;
		if (o.byPlayer !== false && ev && typeof ev.emit === 'function')
		{
			try { ev.emit('crime', { kind: 'explosion', position: new THREE.Vector3(x, y, z) }); } catch (e) { /* ignore */ }
		}
	}

	private blast(cx: number, cy: number, cz: number, source: any, byPlayer: boolean, R: number, peopleDmg: number, vehDmg: number, impulse: number): void
	{
		const world: any = this.ctx.world;
		const R2 = R * R;
		const dir = this.impScratch;
		// characters (player + AI): damage, ragdoll / push
		const chars: any[] = world.characters || [];
		const rs = world.realismStatus;
		for (let i = 0; i < chars.length; i++)
		{
			const ch = chars[i];
			const p = ch.characterCapsule && ch.characterCapsule.body ? ch.characterCapsule.body.position : ch.position;
			if (!p) continue;
			const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, d2 = dx * dx + dy * dy + dz * dz;
			if (d2 > R2) continue;
			const d = Math.sqrt(d2), f = 1 - d / R;
			dir.set(dx, 0, dz);
			if (dir.lengthSq() < 1e-6) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
			dir.normalize();
			const wasDead = !!ch.isDead;
			try { if (typeof ch.takeDamage === 'function') ch.takeDamage(peopleDmg * f, dir); } catch (e) { /* ignore */ }
			if (!wasDead && !ch.isDead && f > 0.35 && rs && typeof rs.ragdoll === 'function')
			{
				try { rs.ragdoll(ch, { x: dir.x * 7 * f, y: 3 + 3 * f, z: dir.z * 7 * f }); } catch (e) { /* ignore */ }
			}
		}
		// NPCs
		const npcs: any = world.realismNPCs;
		if (npcs && Array.isArray(npcs.bodies) && typeof npcs.damage === 'function')
		{
			for (let i = 0; i < npcs.bodies.length; i++)
			{
				const nb = npcs.bodies[i];
				if (!nb || !nb.alive || !nb.agent || !nb.root) continue;
				const p = nb.root.position;
				const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, d2 = dx * dx + dy * dy + dz * dz;
				if (d2 > R2) continue;
				const f = 1 - Math.sqrt(d2) / R;
				dir.set(dx, 0, dz);
				if (dir.lengthSq() < 1e-6) dir.set(1, 0, 0);
				dir.normalize();
				try { npcs.damage(nb, peopleDmg * f, dir); } catch (e) { /* ignore */ }
			}
		}
		try { if (npcs && typeof npcs.panic === 'function') { this.v1.set(cx, cy, cz); npcs.panic(this.v1, 45); } } catch (e) { /* ignore */ }
		// other vehicles: damage (chain reactions, capped by the limiter) + kick
		const vehs: any[] = world.vehicles || [];
		for (let i = 0; i < vehs.length; i++)
		{
			const o = vehs[i];
			if (o === source || !o.collision) continue;
			const p = o.collision.position;
			const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, d2 = dx * dx + dy * dy + dz * dz;
			if (d2 > R2 * 1.44) continue;
			const d = Math.sqrt(d2), f = Math.max(0, 1 - d / (R * 1.2));
			const st = this.ensure(o);
			st.h.damage(vehDmg * f * f, byPlayer);
			if (o.collision.mass > 0 && d > 1e-3)
			{
				const k = impulse * f / d;
				o.collision.velocity.x += dx * k; o.collision.velocity.y += 2.5 * f; o.collision.velocity.z += dz * k;
				if (o.collision.wakeUp) o.collision.wakeUp();
			}
		}
		// traffic cars in range
		const traffic: any = world.realismTraffic;
		if (traffic && Array.isArray(traffic.cars))
		{
			for (let i = traffic.cars.length - 1; i >= 0; i--)
			{
				const tc = traffic.cars[i];
				const dx = tc.x - cx, dz = tc.z - cz, d2 = dx * dx + dz * dz;
				if (d2 > R2 * 1.44) continue;
				const f = Math.max(0, 1 - Math.sqrt(d2) / (R * 1.2));
				this.damageTraffic(tc, vehDmg * f * f, byPlayer);
			}
		}
		// loose dynamic bodies (props, ragdoll parts): a kick
		const pw: any = world.physicsWorld;
		const bodies: any[] = pw && pw.bodies ? pw.bodies : [];
		for (let i = 0; i < bodies.length; i++)
		{
			const bd = bodies[i];
			if (!(bd.mass > 0) || bd.type === 4) continue;
			if (source && bd === source.collision) continue;
			const p = bd.position;
			const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz, d2 = dx * dx + dy * dy + dz * dz;
			if (d2 > R2 || d2 < 1e-6) continue;
			if (bd.realismVehicle || bd.collisionFilterGroup === 2) continue;   // vehicles / characters were handled above
			const d = Math.sqrt(d2), f = 1 - d / R, k = impulse * f / d;
			bd.velocity.x += dx * k; bd.velocity.y += dy * k + 2 * f; bd.velocity.z += dz * k;
			if (bd.wakeUp) bd.wakeUp();
		}
	}

	/** Charred black wreck: every mesh of the car and its wheels uses one shared dark material. */
	private char(st: VehState): void
	{
		if (st.charred) return;
		st.charred = true;
		const mat = this.charredMat;
		const swap = (o: any) =>
		{
			if (!o || !o.isMesh || !o.material) return;
			if (o.userData && o.userData.realismPreChar === undefined) o.userData.realismPreChar = o.material;
			o.material = Array.isArray(o.material) ? o.material.map(() => mat) : mat;
		};
		try { st.veh.traverse(swap); } catch (e) { /* ignore */ }
		const wheels: any[] = st.veh.wheels || [];
		for (let i = 0; i < wheels.length; i++) { const wo = wheels[i] && wheels[i].wheelObject; if (wo && wo.traverse) wo.traverse(swap); }
	}

	private boom(x: number, y: number, z: number): void
	{
		const w: any = this.ctx.world;
		const audio = w.realismWeapons && w.realismWeapons.audio;
		if (!audio || typeof audio.shot !== 'function') return;
		const d = Math.sqrt((x - this.camPos.x) * (x - this.camPos.x) + (y - this.camPos.y) * (y - this.camPos.y) + (z - this.camPos.z) * (z - this.camPos.z));
		try { audio.shot(BOOM, undefined, Math.max(0, d - 15)); } catch (e) { /* ignore */ }
	}

	/** Borrows the farthest light of RealismPerformance's pool for the flash (no new light, no recompile). */
	private updateFlash(): void
	{
		if (this.flashT <= 0) return;
		const t = this.flashT - this.frame.dt;
		this.flashT = t > 0 ? t : 0;
		const perf: any = (this.ctx.world as any).realismPerformance;
		const lights: any[] = perf && perf.lights;
		if (!lights || lights.length === 0) return;
		const l = lights[lights.length - 1];
		l.position.copy(this.flashPos);
		l.color.setRGB(1, 0.6, 0.25);
		l.distance = this.settings.explosionRadius * 4;
		l.intensity = 7 * (this.flashT / 0.45);
	}
}

let installed: VehicleFireSystem = null;

/** Builds the system once and publishes the API (window.RealismVehicleDamage, world.realismVehicleDamage). */
export function installVehicleFire(ctx: any): VehicleFireSystem
{
	const s = healthSettings(ctx.cfg);
	if (!s.enabled) return null;
	const sys = new VehicleFireSystem(ctx, s);
	ctx.world.registerUpdatable(sys);
	(ctx.world as any).realismVehicleDamage = sys.api;
	if (typeof window !== 'undefined') (window as any).RealismVehicleDamage = sys.api;
	installed = sys;
	return sys;
}

export function vehicleFireSystem(): VehicleFireSystem { return installed; }
