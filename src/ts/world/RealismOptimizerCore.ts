/*
 * RealismOptimizerCore.ts  [E]
 * ----------------------------
 * The pure logic behind the OptimizationManager (RealismOptimizer.ts): settings, hysteresis,
 * LOD tick strides, the quality-step table, the frame-time governor and the per-frame work budget.
 *
 * No three.js / cannon / DOM in here, so it can be tested headless with node
 * (tools/perf-core-test.mjs). Everything is plain data in, plain data out.
 */

// ---------------------------------------------------------------------------
// settings (realism-config.js -> performance.optimizer)
// ---------------------------------------------------------------------------

export interface OptimizerSettings
{
	enabled: boolean;
	/** Distance culling: an object hides at limit + max(hysteresisMin, limit * hysteresis), shows again at limit. */
	hysteresis: number;
	hysteresisMin: number;
	/** Interiors: always drawn while you are inside their bounds (+ this many metres). */
	interiorInsidePad: number;
	/** Interiors: their distance is multiplied by this while you drive (you see less through windows at speed). */
	interiorVehicleFactor: number;
	/** Characters / NPC bodies whose meshes never frustum-cull (skinned): hidden when off screen and farther than actorCullMinDist. */
	actorCull: boolean;
	actorCullMinDist: number;
	actorFrustumMargin: number;
	/** Update LOD for characters other than the player (metres from the player; strides in frames). */
	lod: { near: number; mid: number; far: number; midStride: number; farStride: number; beyondStride: number; maxDt: number };
	/** Animation mixer LOD (characters + pedestrians), on top of the update LOD. Off-screen mixers do not run at all. */
	anim: { near: number; mid: number; midStride: number; farStride: number; maxCatchUp: number };
	/** Empty vehicles farther than this whose body did not move skip their update entirely. */
	vehicles: { skipStillBeyond: number; farStride: number; far: number };
	/** Static collider chunks (ctx.phys / ctx.bphys / roads) leave the physics world when no awake body is near. */
	physics: { manageChunks: boolean; keepRadius: number; margin: number; opsPerFrame: number; sleepFarBodies: boolean; sleepDistance: number; sleepSpeed: number };
	/** Realtime shadow map is redrawn every `every` frames while the camera is still (every frame while it moves). */
	shadows: { every: number; moveThreshold: number; turnThreshold: number };
	governor: { downAfter: number; upAfter: number; downCooldown: number; upCooldown: number; lockout: number; maxLockout: number; maxLevel: number; fastFactor: number };
	memory: { sweepEvery: number; grace: number; maxGeometries: number; maxTextures: number; heapFraction: number };
	/** Milliseconds per frame for queued spawn / build / unload work (halved while the frame is slow). */
	budgetMs: number;
	/** Per-preset overrides of any of the above (low / medium / high / ultra). */
	presets: { [name: string]: any };
}

export const OPTIMIZER_DEFAULTS: OptimizerSettings = {
	enabled: true,
	hysteresis: 0.08,
	hysteresisMin: 6,
	interiorInsidePad: 4,
	interiorVehicleFactor: 0.6,
	actorCull: true,
	actorCullMinDist: 12,
	actorFrustumMargin: 1.5,
	lod: { near: 45, mid: 100, far: 180, midStride: 2, farStride: 4, beyondStride: 8, maxDt: 0.25 },
	anim: { near: 30, mid: 70, midStride: 2, farStride: 4, maxCatchUp: 1 },
	vehicles: { skipStillBeyond: 30, farStride: 3, far: 120 },
	physics: { manageChunks: true, keepRadius: 260, margin: 64, opsPerFrame: 6, sleepFarBodies: true, sleepDistance: 150, sleepSpeed: 0.3 },
	shadows: { every: 2, moveThreshold: 0.75, turnThreshold: 0.035 },
	governor: { downAfter: 2, upAfter: 8, downCooldown: 3, upCooldown: 10, lockout: 60, maxLockout: 240, maxLevel: 9, fastFactor: 1.6 },
	memory: { sweepEvery: 20, grace: 45, maxGeometries: 6000, maxTextures: 600, heapFraction: 0.8 },
	budgetMs: 2,
	presets: {
		low: {
			actorCullMinDist: 8,
			lod: { near: 30, mid: 70, far: 130, farStride: 5, beyondStride: 10 },
			anim: { near: 20, mid: 50, farStride: 5 },
			physics: { keepRadius: 200 },
			shadows: { every: 3 },
			budgetMs: 1.5,
		},
		medium: {
			lod: { near: 40, mid: 90, far: 160 },
			physics: { keepRadius: 230 },
		},
		high: {
			lod: { near: 60, mid: 130, far: 220, beyondStride: 6 },
			anim: { near: 45, mid: 100 },
			shadows: { every: 1 },
			budgetMs: 3,
		},
		ultra: {
			lod: { near: 80, mid: 160, far: 260, farStride: 3, beyondStride: 5 },
			anim: { near: 60, mid: 130, farStride: 3 },
			physics: { keepRadius: 320 },
			shadows: { every: 1 },
			budgetMs: 4,
		},
	},
};

function isObj(v: any): boolean { return v !== null && typeof v === 'object' && !(v instanceof Array); }

export function mergeDeep(base: any, over: any): any
{
	if (!isObj(over)) return over === undefined ? base : over;
	const out: any = {};
	if (isObj(base)) for (const k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
	for (const k in over)
	{
		if (!Object.prototype.hasOwnProperty.call(over, k)) continue;
		out[k] = isObj(over[k]) && isObj(out[k]) ? mergeDeep(out[k], over[k]) : over[k];
	}
	return out;
}

/** Defaults <- performance.optimizer from realism-config.js <- built-in tuning for the preset <- the config's presets[preset]. */
export function readOptimizerSettings(perfCfg: any, presetName: string): OptimizerSettings
{
	const user = perfCfg && isObj(perfCfg.optimizer) ? perfCfg.optimizer : {};
	const userNoPresets: any = {};
	for (const k in user) if (Object.prototype.hasOwnProperty.call(user, k) && k !== 'presets') userNoPresets[k] = user[k];
	// the preset's own tuning wins over the top-level values (they are the medium baseline)
	let s: any = mergeDeep(OPTIMIZER_DEFAULTS, userNoPresets);
	s = mergeDeep(s, OPTIMIZER_DEFAULTS.presets[presetName] || {});
	if (user.presets && isObj(user.presets[presetName])) s = mergeDeep(s, user.presets[presetName]);
	s.presets = mergeDeep(OPTIMIZER_DEFAULTS.presets, user.presets || {});
	// sanity
	s.hysteresis = clamp(num(s.hysteresis, 0.08), 0, 0.5);
	s.hysteresisMin = clamp(num(s.hysteresisMin, 6), 0, 100);
	s.budgetMs = clamp(num(s.budgetMs, 2), 0.25, 16);
	s.governor.maxLevel = Math.round(clamp(num(s.governor.maxLevel, 9), 0, MAX_STEP));
	s.shadows.every = Math.max(1, Math.round(num(s.shadows.every, 2)));
	return s as OptimizerSettings;
}

function num(v: any, d: number): number { return typeof v === 'number' && isFinite(v) ? v : d; }
export function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }

// ---------------------------------------------------------------------------
// distance culling with hysteresis
// ---------------------------------------------------------------------------

/**
 * Should something at distance d (metres past its bounding sphere) be drawn?
 * Shows at d < limit, hides at d > limit + band: in between it keeps its current state, so walking
 * back and forth across the edge never makes it pop. limit < 0 = never drawn.
 */
export function cullVisible(wasVisible: boolean, d: number, limit: number, s: { hysteresis: number; hysteresisMin: number }): boolean
{
	if (limit < 0) return false;
	if (d < limit) return true;
	const band = Math.max(s.hysteresisMin, limit * s.hysteresis);
	if (d > limit + band) return false;
	return wasVisible;
}

// ---------------------------------------------------------------------------
// LOD ticks
// ---------------------------------------------------------------------------

/** Frames between two updates of something d metres from the player (1 = every frame). `scale` < 1 tightens the rings. */
export function tickStride(d: number, lod: { near: number; mid: number; far: number; midStride: number; farStride: number; beyondStride: number }, scale: number = 1): number
{
	if (d < lod.near * scale) return 1;
	if (d < lod.mid * scale) return Math.max(1, lod.midStride);
	if (d < lod.far * scale) return Math.max(1, lod.farStride);
	return Math.max(1, lod.beyondStride);
}

export function animStride(d: number, anim: { near: number; mid: number; midStride: number; farStride: number }, scale: number = 1): number
{
	if (d < anim.near * scale) return 1;
	if (d < anim.mid * scale) return Math.max(1, anim.midStride);
	return Math.max(1, anim.farStride);
}

/**
 * Accumulates the time of skipped frames. tick() returns the timestep to run with this frame, or -1 to skip.
 * The phase is staggered per object (seed) so not every far object updates on the same frame.
 */
export class Ticker
{
	public acc = 0;
	public frame = 0;
	public stride = 1;
	private phase: number;

	constructor(seed: number) { this.phase = Math.abs(Math.floor(seed)) % 997; }

	public tick(dt: number, maxDt: number): number
	{
		this.acc += dt;
		this.frame++;
		if (this.stride > 1 && (this.frame + this.phase) % this.stride !== 0) return -1;
		const out = Math.min(this.acc, maxDt);
		this.acc = 0;
		return out;
	}

	/** Run on the next tick no matter the stride (a teleport, a change of stride). */
	public force(): void { this.frame = this.stride - 1 - (this.phase % Math.max(1, this.stride)); }
}

// ---------------------------------------------------------------------------
// quality steps (the adaptive governor walks this table)
// ---------------------------------------------------------------------------

export const MAX_STEP = 9;

export interface StepExtras
{
	/** Multiplies the pedestrian / traffic density the player chose. */
	npcFactor: number;
	/** Multiplies the LOD / anim ring distances. */
	lodScale: number;
	/** Extra frames between shadow-map redraws. */
	shadowEveryAdd: number;
}

/**
 * The preset as chosen, lowered `level` steps. Levels 1..8 match the old RealismPerformance governor
 * (so the Settings menu reads the same), 3+ also thin out pedestrians / traffic and tighten LOD rings,
 * 9 is a last-resort draw distance.
 */
export function steppedPreset(base: any, level: number): { p: any; x: StepExtras }
{
	const p: any = {};
	for (const k in base) if (Object.prototype.hasOwnProperty.call(base, k)) p[k] = base[k];
	const x: StepExtras = { npcFactor: 1, lodScale: 1, shadowEveryAdd: 0 };
	const L = level;
	// [v80] No step changes the number of lights or shadow casters any more: in three.js r113 that
	// recompiles every material's shader at once (the 1-2 s freezes that showed as 5 FPS). Shadows get
	// cheaper (redrawn less often, smaller map) and the light pool keeps its size (fewer lamps lit).
	if (L >= 1) { p.fxaa = false; x.shadowEveryAdd = 2; }
	if (L >= 2) { p.water = 'simple'; p.pointLights = Math.min(p.pointLights, 2); p.shadowMapSize = Math.min(p.shadowMapSize || 1024, 1024); x.shadowEveryAdd = 3; }
	if (L >= 3) { p.pixelRatio = Math.min(p.pixelRatio, 0.85); x.npcFactor = 0.85; p.shadowMapSize = Math.min(p.shadowMapSize || 1024, 512); x.shadowEveryAdd = 5; }
	if (L >= 4) { p.viewDistance = Math.min(p.viewDistance, 600); p.buildingDistance = Math.min(p.buildingDistance, 600); p.treeDistance = Math.min(p.treeDistance, 320); x.lodScale = 0.8; }
	if (L >= 5) { p.detailDistance = Math.min(p.detailDistance, 80); p.interiorDistance = Math.min(p.interiorDistance, 24); p.pointLights = 0; x.npcFactor = 0.7; }
	if (L >= 6) p.pixelRatio = Math.min(p.pixelRatio, 0.7);
	if (L >= 7) { p.viewDistance = Math.min(p.viewDistance, 450); p.buildingDistance = Math.min(p.buildingDistance, 450); p.treeDistance = Math.min(p.treeDistance, 220); x.npcFactor = 0.55; x.lodScale = 0.65; }
	if (L >= 8) p.pixelRatio = Math.min(p.pixelRatio, 0.55);
	if (L >= 9) { p.viewDistance = Math.min(p.viewDistance, 380); p.buildingDistance = Math.min(p.buildingDistance, 380); p.treeDistance = Math.min(p.treeDistance, 180); p.detailDistance = Math.min(p.detailDistance, 60); x.npcFactor = 0.4; x.lodScale = 0.5; }
	return { p: p, x: x };
}

// ---------------------------------------------------------------------------
// frame-time governor
// ---------------------------------------------------------------------------

export interface GovernorWindow
{
	fps: number;          // frames / second over the window
	avgMs: number;        // mean frame interval
	p90Ms: number;        // 90th percentile frame interval
	workMs: number;       // mean CPU time of logic + render submit
}

/**
 * Feed it every frame interval (ms) + CPU work time (ms). Every second it closes a window and
 * decides: -1 step down (lower quality), +1 step up, 0 stay. Cooldowns keep it from stepping every
 * second; an up-step that has to be undone soon after locks further up-steps for a while
 * (60 s, doubling up to 240 s) so it never ping-pongs between two levels.
 */
export class FrameGovernor
{
	public level = 0;
	public last: GovernorWindow = { fps: 60, avgMs: 16.7, p90Ms: 16.7, workMs: 0 };
	public lockedUntil = 0;
	private samples: number[] = [];
	private work = 0;
	private windowMs = 0;
	private lowFor = 0;
	private highFor = 0;
	private lastChange = -1e9;
	private lastUp = -1e9;
	private lockout: number;

	public cfg: { downAfter: number; upAfter: number; downCooldown: number; upCooldown: number; lockout: number; maxLockout: number; maxLevel: number; fastFactor: number };

	constructor(cfg: { downAfter: number; upAfter: number; downCooldown: number; upCooldown: number; lockout: number; maxLockout: number; maxLevel: number; fastFactor: number })
	{
		this.cfg = cfg;
		this.lockout = cfg.lockout;
	}

	public reset(level: number = 0): void
	{
		this.level = level; this.lowFor = 0; this.highFor = 0; this.samples.length = 0; this.windowMs = 0; this.work = 0;
	}

	/** Drop the current window (paused, tab hidden, loading screen). */
	public discard(): void { this.samples.length = 0; this.windowMs = 0; this.work = 0; this.lowFor = 0; this.highFor = 0; }

	/** Returns the step for this frame: 0 nothing, -1 lower quality (level+1), +1 raise quality (level-1). */
	public frame(ms: number, workMs: number, nowSec: number, targetFps: number, adaptive: boolean): number
	{
		if (!(ms > 0) || ms > 1000) return 0;   // tab was hidden / a load hitch: not a real frame
		this.samples.push(ms);
		this.work += workMs > 0 ? workMs : 0;
		this.windowMs += ms;
		if (this.windowMs < 1000) return 0;
		const n = this.samples.length;
		const sorted = this.samples.slice().sort((a, b) => a - b);
		this.last = {
			fps: n * 1000 / this.windowMs,
			avgMs: this.windowMs / n,
			p90Ms: sorted[Math.min(n - 1, Math.floor(n * 0.9))],
			workMs: this.work / n,
		};
		this.samples.length = 0; this.windowMs = 0; this.work = 0;
		if (!adaptive) { this.lowFor = 0; this.highFor = 0; return 0; }
		return this.decide(nowSec, targetFps || 30);
	}

	private decide(now: number, target: number): number
	{
		const c = this.cfg, fps = this.last.fps;
		const severe = fps < target * 0.5;
		if (fps < target - 2) { this.lowFor++; this.highFor = 0; }
		else if (fps > target * c.fastFactor) { this.highFor++; this.lowFor = 0; }
		else { this.lowFor = 0; this.highFor = 0; }
		if ((this.lowFor >= c.downAfter || (severe && this.lowFor >= 1)) && this.level < c.maxLevel && now - this.lastChange >= c.downCooldown)
		{
			// the last up-step did not hold: stop trying to go up for a while
			if (now - this.lastUp < 20) { this.lockedUntil = now + this.lockout; this.lockout = Math.min(c.maxLockout, this.lockout * 2); }
			this.level++; this.lowFor = 0; this.lastChange = now;
			return -1;
		}
		if (this.highFor >= c.upAfter && this.level > 0 && now - this.lastChange >= c.upCooldown && now >= this.lockedUntil)
		{
			this.level--; this.highFor = 0; this.lastChange = now; this.lastUp = now;
			return 1;
		}
		// long stable stretch: forgive old oscillation
		if (now - this.lastChange > 300) this.lockout = c.lockout;
		return 0;
	}
}

// ---------------------------------------------------------------------------
// per-frame work budget
// ---------------------------------------------------------------------------

export interface BudgetJob
{
	/** Return false to be called again next frame (work left), anything else = done. */
	fn: () => boolean | void;
	priority: number;
	added: number;
	label: string;
}

/**
 * A queue of small jobs (spawning, building, re-adding colliders, unloading) that runs only as long as
 * the frame's budget allows. Higher priority first, then oldest. A job waiting longer than
 * `starveSec` runs even on a slow frame, so nothing waits forever.
 */
export class FrameBudget
{
	public queue: BudgetJob[] = [];
	public stats = { ran: 0, spentMs: 0, pending: 0, dropped: 0 };
	public starveSec = 1;
	private spent = 0;
	private limit = 2;
	private frameStart = 0;

	private clock: () => number;

	constructor(clock: () => number) { this.clock = clock; }

	public add(fn: () => boolean | void, priority: number = 0, label: string = ''): void
	{
		const job: BudgetJob = { fn: fn, priority: priority, added: this.clock(), label: label };
		// insertion keeps the queue sorted by priority (desc), FIFO inside a priority
		let i = this.queue.length;
		while (i > 0 && this.queue[i - 1].priority < priority) i--;
		this.queue.splice(i, 0, job);
		this.stats.pending = this.queue.length;
	}

	/** Milliseconds left in this frame's budget. */
	public left(): number { return Math.max(0, this.limit - (this.clock() - this.frameStart)); }

	/** Runs queued jobs for up to budgetMs. `slow` (the last frame was over target) halves the budget. */
	public run(budgetMs: number, slow: boolean): void
	{
		this.frameStart = this.clock();
		this.limit = slow ? budgetMs * 0.5 : budgetMs;
		this.spent = 0;
		let ran = 0;
		const later: BudgetJob[] = [];   // jobs that asked to run again: next frame, not now
		while (this.queue.length)
		{
			const now = this.clock();
			const job = this.queue[0];
			const starving = (now - job.added) / 1000 > this.starveSec;
			if (now - this.frameStart >= this.limit && !(starving && ran === 0)) break;
			this.queue.shift();
			let again = false;
			try { again = job.fn() === false; }
			catch (e) { this.stats.dropped++; try { console.warn('[Realism] perf job failed', job.label, e); } catch (e2) { /* no console */ } }
			ran++;
			if (again) later.push(job);
		}
		for (let i = 0; i < later.length; i++)
		{
			// keep its age (so it can starve-run), re-insert by priority
			const job = later[i];
			let k = this.queue.length;
			while (k > 0 && (this.queue[k - 1].priority < job.priority || (this.queue[k - 1].priority === job.priority && this.queue[k - 1].added > job.added))) k--;
			this.queue.splice(k, 0, job);
		}
		this.spent = this.clock() - this.frameStart;
		this.stats.ran = ran;
		this.stats.spentMs = Math.round(this.spent * 100) / 100;
		this.stats.pending = this.queue.length;
	}
}
