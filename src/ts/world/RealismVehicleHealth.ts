/*
 * RealismVehicleHealth.ts  [AE]
 * -----------------------------
 * Pure vehicle damage logic (no three / cannon): health, the damage stages and their timers. The
 * fire / explosion visuals and the world effects live in RealismVehicleFire.ts.
 *
 * Stages:  OK -> SMOKE (health < smokeAt) -> FIRE (health < fireAt, engine burning, health drains)
 *          -> after `fuse` seconds (or right away at 0 health + a short fuse) EXPLODE
 *          -> BURNING (wreck, burnTime s) -> SMOULDER (smoulderTime s) -> OUT (charred wreck stays).
 * Damage: collisions (impact speed change above impactThreshold m/s, impactDamage hp per m/s, one hit
 * per impactWindow s however many listeners report it), bullets (weapon damage x bulletDamage, x1.5 on
 * the engine half), explosions (radius falloff), fire drain.
 */

export const ST_OK = 0, ST_SMOKE = 1, ST_FIRE = 2, ST_BURNING = 3, ST_SMOULDER = 4, ST_OUT = 5;
export const STAGE_NAMES = ['ok', 'smoke', 'fire', 'burning', 'smoulder', 'out'];

/** update() results */
export const EV_NONE = 0, EV_EXPLODE = 1, EV_STAGE = 2;

export interface HealthSettings
{
	enabled: boolean;
	max: number;
	bulletDamage: number;        // multiplier on weapon damage
	smokeAt: number;             // fraction of max
	fireAt: number;              // fraction of max
	fuse: number;                // seconds burning before it blows
	zeroFuse: number;            // seconds from 0 health to the blast
	fireDrain: number;           // hp per second while the engine burns
	burnTime: number;            // seconds the wreck burns
	smoulderTime: number;        // seconds of smoke after that
	impactThreshold: number;     // m/s of speed change before a collision hurts
	impactDamage: number;        // hp per m/s above the threshold
	impactWindow: number;        // seconds: reports of the same crash inside this window count once
	explosionRadius: number;     // metres
	explosionDamage: number;     // hp to people at the centre (100 = full health)
	explosionVehicleDamage: number;   // hp to vehicles at the centre
	explosionImpulse: number;    // m/s kick at the centre
	maxFires: number;            // burning vehicles drawn at once
	maxChain: number;            // explosions in a burst (more wait)
	chainRefill: number;         // seconds per explosion token
	wreckCleanup: number;        // seconds before a far traffic wreck is removed (0 = never)
}

export function healthSettings(cfg: any): HealthSettings
{
	const v = cfg && cfg.vehicles ? cfg.vehicles : {};
	const fx = cfg && cfg.fx ? cfg.fx : {};
	const num = (x: any, d: number, lo: number, hi: number) => (typeof x === 'number' && isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
	return {
		enabled: fx.vehicleFire !== false,
		max: num(v.health, 1000, 1, 1e6),
		bulletDamage: num(v.bulletDamage, 1.5, 0, 100),
		smokeAt: 0.45,
		fireAt: 0.15,
		fuse: num(v.fireFuse, 5, 0.5, 60),
		zeroFuse: 1.2,
		fireDrain: 18,
		burnTime: num(v.burnTime, 25, 2, 300),
		smoulderTime: 40,
		impactThreshold: num(v.impactThreshold, 5, 0, 100),
		impactDamage: num(v.impactDamage, 30, 0, 10000),
		impactWindow: 0.3,
		explosionRadius: num(v.explosionRadius, 9, 1, 60),
		explosionDamage: num(v.explosionDamage, 140, 0, 10000),
		explosionVehicleDamage: num(v.explosionVehicleDamage, 700, 0, 1e6),
		explosionImpulse: 9,
		maxFires: Math.round(num(fx.maxFires, 4, 0, 32)),
		maxChain: Math.round(num(fx.maxChain, 3, 1, 32)),
		chainRefill: 0.8,
		wreckCleanup: num(v.wreckCleanup, 180, 0, 1e6),
	};
}

/**
 * The per-frame step passed by reference (a float argument would be boxed by V8 when the call is not
 * inlined). A class, not an object literal, so its map (and unboxed double field) is its own.
 */
export class FrameStep { public dt = 0.5; }
const _frame = new FrameStep();

export class VehicleHealth
{
	public hp = 0.5;
	public max = 0.5;
	public stage = ST_OK;
	/** seconds in the current stage */
	public t = 0.5;
	/** last damage came from the player (for the 'crime' event) */
	public byPlayer = false;
	public exploded = false;
	private lastImpactAt = -1e9;
	private lastImpactDmg = 0.5;
	private s: HealthSettings;

	constructor(s: HealthSettings, hp?: number)
	{
		this.s = s;
		this.t = 0;
		this.max = s.max;
		this.hp = typeof hp === 'number' ? Math.max(0, Math.min(s.max, hp)) : s.max;
		this.stage = this.stageFor(this.hp);
	}

	public get fraction(): number { return this.max > 0 ? this.hp / this.max : 0; }
	public get alive(): boolean { return this.stage < ST_BURNING; }

	public stageFor(hp: number): number
	{
		if (hp < this.s.fireAt * this.max) return ST_FIRE;
		if (hp < this.s.smokeAt * this.max) return ST_SMOKE;
		return ST_OK;
	}

	/** Takes damage. Returns true when the stage changed. Wrecks take no more damage. */
	public damage(amount: number, byPlayer: boolean = false): boolean
	{
		if (!(amount > 0) || this.stage >= ST_BURNING) return false;
		const before = this.stage;
		this.hp = Math.max(0, this.hp - amount);
		if (byPlayer) this.byPlayer = true;
		const st = this.stageFor(this.hp);
		if (st > this.stage) { this.stage = st; this.t = 0; }
		if (this.hp <= 0 && this.stage === ST_FIRE)
		{
			// at zero the fuse is short: never longer than zeroFuse from now
			const left = this.s.fuse - this.t;
			if (left > this.s.zeroFuse) this.t = this.s.fuse - this.s.zeroFuse;
		}
		return this.stage !== before;
	}

	/** Collision: speed change dv (m/s) at time `now` (s). Several reports of one crash count once. Returns hp taken. */
	public impact(dv: number, now: number, byPlayer: boolean = false): number
	{
		const dmg = Math.max(0, dv - this.s.impactThreshold) * this.s.impactDamage;
		if (dmg <= 0) return 0;
		let take = dmg;
		if (now - this.lastImpactAt < this.s.impactWindow)
		{
			take = dmg - this.lastImpactDmg;
			if (take <= 0) return 0;
			this.lastImpactDmg = dmg;
		}
		else { this.lastImpactAt = now; this.lastImpactDmg = dmg; }
		this.damage(take, byPlayer);
		return take;
	}

	/** Bullet hit: weapon damage, onEngine = hit the engine half. Returns hp taken. */
	public bullet(weaponDamage: number, onEngine: boolean, byPlayer: boolean = true): number
	{
		const d = Math.max(0, weaponDamage) * this.s.bulletDamage * (onEngine ? 1.5 : 1);
		this.damage(d, byPlayer);
		return d;
	}

	/** Advances timers by dt s. `canExplode` false holds the fuse (the chain limiter is out of tokens). */
	public update(dt: number, canExplode: boolean = true): number
	{
		_frame.dt = dt;
		return this.advance(_frame, canExplode);
	}

	/** Same as update(), with the step in frame.dt (no float argument to box on the per-frame path). */
	public advance(frame: { dt: number }, canExplode: boolean): number
	{
		const dt = frame.dt;
		this.t += dt;
		switch (this.stage)
		{
			case ST_FIRE:
				this.hp = Math.max(0, this.hp - this.s.fireDrain * dt);
				if (this.t >= this.s.fuse)
				{
					if (!canExplode) { this.t = this.s.fuse; return EV_NONE; }
					this.stage = ST_BURNING; this.t = 0; this.hp = 0; this.exploded = true;
					return EV_EXPLODE;
				}
				return EV_NONE;
			case ST_BURNING:
				if (this.t >= this.s.burnTime) { this.stage = ST_SMOULDER; this.t = 0; return EV_STAGE; }
				return EV_NONE;
			case ST_SMOULDER:
				if (this.t >= this.s.smoulderTime) { this.stage = ST_OUT; this.t = 0; return EV_STAGE; }
				return EV_NONE;
			default:
				return EV_NONE;
		}
	}

	/** Puts the fire out early (too many fires): straight to smouldering. */
	public extinguish(): void
	{
		if (this.stage === ST_BURNING) { this.stage = ST_SMOULDER; this.t = 0; }
	}
}

/** Explosion tokens: at most maxChain blasts in a burst, one more every chainRefill seconds. */
export class ChainLimiter
{
	public tokens: number;
	private max: number;
	private refill: number;
	private acc = 0.5;

	constructor(max: number, refill: number) { this.max = max; this.tokens = max; this.refill = refill; this.acc = 0; }

	public update(dt: number): void
	{
		_frame.dt = dt;
		this.advance(_frame);
	}

	/** update() with the step in frame.dt (no float argument on the per-frame path). */
	public advance(frame: { dt: number }): void
	{
		if (this.tokens >= this.max) { this.acc = 0; return; }
		this.acc += frame.dt;
		while (this.acc >= this.refill && this.tokens < this.max) { this.acc -= this.refill; this.tokens++; }
	}

	public take(): boolean
	{
		if (this.tokens <= 0) return false;
		this.tokens--;
		return true;
	}
}
