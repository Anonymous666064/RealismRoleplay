/*
 * RealismOptimizer.ts  [E]  OptimizationManager
 * ----------------------------------------------
 * Keeps San Verano County at a steady 30 fps on Chromebooks and phones without changing gameplay.
 * Works next to RealismPerformance.ts (light pool, presets, distance culling + GPU unloading), which
 * creates it and asks it for hysteresis / interior limits / quality-step extras.
 *
 *  - Distance culling hysteresis + interior rules (inside a building, driving) for ctx.cull entries.
 *  - Actors: characters and pedestrian bodies use skinned meshes that never frustum-cull (and update
 *    their skeleton every frame). Off-screen actors farther than actorCullMinDist are hidden by moving
 *    their meshes to a layer the camera never draws (layer 29; .visible is left to game code) and their
 *    animation mixers pause. Raycasts on the default layer skip them while they are hidden.
 *  - LOD ticks: characters other than the player update every 1/2/4/8 frames by distance (the skipped
 *    time is handed over, so timers / bleed-out / AI run at the same speed). Empty vehicles far away
 *    that did not move skip their update; empty rolling ones far away update every few frames.
 *    Anything with someone in a seat always updates every frame.
 *  - Animation mixers (characters + pedestrian bodies): every 1/2/4 frames by distance, paused off screen.
 *  - Physics: static collider chunks (ctx.phys, ctx.bphys, road colliders) leave the cannon world when
 *    no awake body (player, AI, cars, the camera) is within keepRadius, and come back before anything
 *    gets close. Far dynamic bodies that have come to rest are put to sleep.
 *  - Shadows: the realtime shadow map is redrawn every frame while the camera moves / turns, else every
 *    `shadows.every` frames.
 *  - Memory: geometries / textures that left the scene more than `memory.grace` seconds ago are
 *    disposed (three.js uploads them again if they come back); renderer.info + the JS heap are watched,
 *    and under pressure the sweep runs at once and far meshes unload sooner.
 *  - Frame budget: queued work (realismPerf.schedule) runs only as long as the frame allows.
 *  - (world as any).realismPerf = { stats(), setPreset(name), debug(on), schedule(fn, prio, label),
 *    budgetLeft(), level(), settings(), setEnabled(on) }. F3 toggles a small debug overlay.
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx, gpuOnly } from './RealismContext';
import {
	OptimizerSettings, readOptimizerSettings, cullVisible, tickStride, animStride, Ticker,
	FrameBudget, StepExtras,
} from './RealismOptimizerCore';

const DEBUG_KEY = 'realism.perf.debug';
const BODY_DYNAMIC = 1;      // CANNON.Body.DYNAMIC
const BODY_SLEEPING = 2;     // CANNON.Body.SLEEPING
const HIDDEN_LAYER_MASK = 1 << 29;   // a layer no camera draws: off-screen actors go here

function nowMs(): number { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }

interface ActorState
{
	root: THREE.Object3D;
	kind: 'char' | 'npc';
	culled: boolean;
	hidden: THREE.Object3D[];   // meshes we hid (only these are shown again)
	seen: number;               // last scan that found it
}

interface MixerState { acc: number; frame: number; phase: number; stride: number; culled: boolean; }

interface ChunkState { body: any; x: number; z: number; r: number; inWorld: boolean; queued: boolean; }

export class OptimizationManager implements IUpdatable
{
	public updateOrder: number = 9;   // after characters (1), vehicles (2), camera, NPCs (8)
	public settings: OptimizerSettings;
	public extras: StepExtras = { npcFactor: 1, lodScale: 1, shadowEveryAdd: 0 };
	public budget: FrameBudget;
	public pressure = false;                    // memory watchdog says we are tight
	public stats = {
		actorsCulled: 0, actors: 0, charsThrottled: 0, vehiclesSkipped: 0, vehiclesThrottled: 0,
		mixersThrottled: 0, chunks: 0, chunksActive: 0, chunkOps: 0, bodiesSlept: 0,
		shadowRedraws: 0, disposedGeometries: 0, disposedTextures: 0, sweeps: 0,
		geometries: 0, textures: 0, programs: 0, heapMB: 0, heapLimitMB: 0,
		insideInterior: false, inVehicle: false,
	};

	private ctx: RealismCtx;
	private enabled = true;
	private frame = 0;
	private scanAcc = 1;
	private physAcc = 1;
	private memAcc = 0;
	private sweepAcc = 0;
	private camPos = new THREE.Vector3();
	private camDir = new THREE.Vector3();
	private lastShadowPos = new THREE.Vector3(1e9, 0, 0);
	private lastShadowDir = new THREE.Vector3();
	private shadowFrame = 0;
	private shadowManaged = false;
	private playerPos = new THREE.Vector3();
	private player: any = null;
	private playerVehicle: any = null;
	private frustum = new THREE.Frustum();
	private projScreen = new THREE.Matrix4();
	private sphere = new THREE.Sphere();
	private camMask = 1;
	private lastPlayerPos = new THREE.Vector3(1e9, 0, 1e9);
	private tmp = new THREE.Vector3();
	private actors: ActorState[] = [];
	private actorByRoot = new Map<THREE.Object3D, ActorState>();
	private scanNo = 0;
	private chunks: ChunkState[] = [];
	private chunksRegistered = false;
	private seenGeom = new Map<any, number>();
	private seenTex = new Map<any, number>();
	private npcDensityBase = -1;
	private npcDensityApplied = -1;
	private overlay: HTMLElement = null;
	private overlayAcc = 0;
	private debugOn = false;
	private slowFrame = false;
	private frameOps = 0;
	private lastFrameMs = 16;
	private keyHandler: (e: KeyboardEvent) => void = null;
	/** Set by RealismPerformance: () => object with fps / draws / level etc. for stats() and the overlay. */
	public perfInfo: () => any = null;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.settings = readOptimizerSettings(ctx.cfg.performance, ctx.presetName);
		this.enabled = this.settings.enabled !== false;
		this.budget = new FrameBudget(nowMs);
		this.installKey();
		let dbg = false;
		try { dbg = typeof localStorage !== 'undefined' && localStorage.getItem(DEBUG_KEY) === '1'; } catch (e) { dbg = false; }
		if (dbg) this.debug(true);
	}

	/** Re-read realism-config.js performance.optimizer for the current preset (after a preset change). */
	public reloadSettings(): void
	{
		const was = this.settings.physics.manageChunks;
		this.settings = readOptimizerSettings(this.ctx.cfg.performance, this.ctx.presetName);
		if (was && !this.settings.physics.manageChunks) this.restoreAllChunks();
		this.scanAcc = 1; this.physAcc = 1;
	}

	public setEnabled(on: boolean): void
	{
		this.enabled = on;
		if (!on)
		{
			for (let i = 0; i < this.actors.length; i++) this.unhideActor(this.actors[i]);
			this.restoreAllChunks();
			const r: any = this.ctx.world.renderer;
			if (r && r.shadowMap) r.shadowMap.autoUpdate = true;
			this.shadowManaged = false;
		}
		this.scanAcc = 1;
	}

	public isEnabled(): boolean { return this.enabled; }

	/** Quality-step extras from the governor (RealismPerformance.apply). */
	public setExtras(x: StepExtras): void
	{
		this.extras = x;
		this.scanAcc = 1;
		this.applyNpcDensity();
	}

	// ------------------------------------------------------------------ culling helpers (used by RealismPerformance.cull)

	/** Distance culling with hysteresis: shows at d < limit, hides past limit + band. */
	public visible(wasVisible: boolean, d: number, limit: number): boolean
	{
		if (!this.enabled) return limit >= 0 && d < limit;
		return cullVisible(wasVisible, d, limit, this.settings);
	}

	/**
	 * The interior distance to use right now: shorter while driving; while you are inside one building the
	 * other buildings' interiors only show close by (you see them through windows at most).
	 */
	public interiorLimit(base: number): number
	{
		if (base < 0 || !this.enabled) return base;
		let L = base;
		if (this.stats.inVehicle) L *= this.settings.interiorVehicleFactor;
		return L;
	}

	/** Per entry: interiors you are inside (or right next to) always show; others use interiorLimit, halved while you are indoors. */
	public interiorVisible(wasVisible: boolean, d: number, limit: number): boolean
	{
		if (limit < 0) return false;
		if (!this.enabled) return d < limit;
		if (d < this.settings.interiorInsidePad) return true;
		const L = this.stats.insideInterior ? limit * 0.5 : limit;
		return cullVisible(wasVisible, d, L, this.settings);
	}

	/** Extra metres past the view distance before GPU unloading (smaller under memory pressure). */
	public unloadMargin(base: number): number { return this.pressure ? base * 0.25 : base; }

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const dt = unscaledTimeStep || timeStep || 0.016;
		this.frame++;
		this.frameOps = 0;
		if (!this.enabled) { this.budget.run(this.settings.budgetMs, false); this.updateOverlay(dt); return; }
		const world: any = this.ctx.world;
		const cam = world.camera as THREE.PerspectiveCamera;
		cam.updateMatrixWorld();
		cam.getWorldPosition(this.camPos);
		cam.getWorldDirection(this.camDir);
		this.findPlayer();

		this.scanAcc += dt;
		if (this.scanAcc >= 0.25) { this.scanAcc = 0; this.scan(); }

		this.cullActors(cam);
		this.shadows();

		// a teleport (respawn, garage, taxi, interior door) must find its colliders this frame, not 0.5 s later
		const jumped = this.playerPos.distanceToSquared(this.lastPlayerPos) > 30 * 30;
		this.lastPlayerPos.copy(this.playerPos);
		this.physAcc += dt;
		if (this.physAcc >= 0.5 || jumped) { this.physAcc = 0; this.physics(); }

		this.memAcc += dt;
		if (this.memAcc >= 2) { this.memAcc = 0; this.watchMemory(); }
		this.sweepAcc += dt;
		if (this.sweepAcc >= (this.pressure ? Math.max(5, this.settings.memory.sweepEvery / 3) : this.settings.memory.sweepEvery))
		{
			this.sweepAcc = 0;
			this.budget.add(() => this.sweep(), -1, 'memory sweep');
		}

		this.budget.run(this.settings.budgetMs, this.slowFrame);
		this.updateOverlay(dt);
	}

	/** Called by RealismPerformance with the last frame interval so the budget shrinks on slow frames. */
	public noteFrame(ms: number, targetFps: number): void
	{
		this.lastFrameMs = ms;
		this.slowFrame = ms > 1000 / (targetFps || 30) * 1.1;
	}

	private findPlayer(): void
	{
		const im: any = this.ctx.world.inputManager;
		const r: any = im ? im.inputReceiver : null;
		let ch: any = null;
		if (r && r.characterCapsule !== undefined) ch = r;
		else if (r && r.controllingCharacter) ch = r.controllingCharacter;
		this.player = ch;
		this.playerVehicle = ch && ch.occupyingSeat ? ch.occupyingSeat.vehicle : (r && r.rayCastVehicle ? r : null);
		this.stats.inVehicle = !!this.playerVehicle;
		if (this.playerVehicle && this.playerVehicle.position) this.playerPos.copy(this.playerVehicle.position);
		else if (ch) { ch.getWorldPosition(this.playerPos); }
		else this.playerPos.copy(this.camPos);
	}

	// ------------------------------------------------------------------ scan (4x / s): strides, wrappers, actors

	private scan(): void
	{
		const world: any = this.ctx.world;
		const s = this.settings, ls = this.extras.lodScale;
		const px = this.playerPos.x, pz = this.playerPos.z;
		this.scanNo++;
		let thr = 0, mixThr = 0;
		// characters
		const chars: any[] = world.characters || [];
		for (let i = 0; i < chars.length; i++)
		{
			const c = chars[i];
			if (!c) continue;
			c.getWorldPosition(this.tmp);
			const d = Math.sqrt((this.tmp.x - px) * (this.tmp.x - px) + (this.tmp.z - pz) * (this.tmp.z - pz));
			const isPlayer = c === this.player;
			const inPlayerCar = this.playerVehicle && c.occupyingSeat && c.occupyingSeat.vehicle === this.playerVehicle;
			const st = this.wrapCharacter(c);
			const stride = isPlayer || inPlayerCar ? 1 : tickStride(d, s.lod, ls);
			if (stride !== st.stride) { st.stride = stride; if (stride === 1) st.force(); }
			if (stride > 1) thr++;
			// animation
			if (c.mixer)
			{
				const ms = this.wrapMixer(c.mixer, i * 13 + 7);
				ms.stride = isPlayer || inPlayerCar ? 1 : animStride(d, s.anim, ls);
				if (ms.stride > 1) mixThr++;
			}
			if (!isPlayer && !inPlayerCar) this.trackActor(c, 'char');
		}
		// pedestrian bodies (RealismNPCs)
		const npcs: any = world.realismNPCs;
		const bodies: any[] = npcs && npcs.bodies ? npcs.bodies : [];
		for (let i = 0; i < bodies.length; i++)
		{
			const b = bodies[i];
			if (!b || !b.root) continue;
			if (b.mixer)
			{
				const ms = this.wrapMixer(b.mixer, i * 31 + 3);
				const p = b.root.position;
				const d = Math.sqrt((p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz));
				// RealismNPCs already updates far bodies every 2nd / 4th frame; we only pause off-screen ones
				ms.stride = d < s.anim.mid * ls ? 1 : 2;
				if (ms.stride > 1) mixThr++;
			}
			this.trackActor(b.root, 'npc');
		}
		// forget actors that are gone
		for (let i = this.actors.length - 1; i >= 0; i--)
		{
			const a = this.actors[i];
			if (a.seen !== this.scanNo || !a.root.parent)
			{
				this.unhideActor(a);
				this.actorByRoot.delete(a.root);
				this.actors.splice(i, 1);
			}
		}
		// vehicles
		let vSkip = 0, vThr = 0;
		const vehicles: any[] = world.vehicles || [];
		for (let i = 0; i < vehicles.length; i++)
		{
			const v = vehicles[i];
			if (!v || !v.collision) continue;
			const st = this.wrapVehicle(v);
			const occupied = !!v.controllingCharacter || this.seatsOccupied(v) || v === this.playerVehicle;
			const p = v.collision.position;
			const d = Math.sqrt((p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz));
			st.mode = occupied || d < s.vehicles.skipStillBeyond ? 0 : (d > s.vehicles.far * ls ? 2 : 1);
			st.t.stride = st.mode === 2 ? Math.max(1, s.vehicles.farStride) : 1;
			if (st.skipped) vSkip++;
			if (st.mode === 2) vThr++;
		}
		this.stats.charsThrottled = thr;
		this.stats.mixersThrottled = mixThr;
		this.stats.vehiclesSkipped = vSkip;
		this.stats.vehiclesThrottled = vThr;
		this.stats.actors = this.actors.length;
		// am I inside an interior? (used by interiorVisible)
		this.stats.insideInterior = this.insideInterior();
		this.applyNpcDensity();
	}

	private seatsOccupied(v: any): boolean
	{
		const seats: any[] = v.seats || [];
		for (let i = 0; i < seats.length; i++) if (seats[i] && seats[i].occupiedBy) return true;
		return false;
	}

	private insideInterior(): boolean
	{
		const list = this.ctx.cull.entries;
		const x = this.camPos.x, z = this.camPos.z;
		for (let i = 0; i < list.length; i++)
		{
			const e = list[i];
			if (e.cat !== 'interior') continue;
			const dx = e.x - x, dz = e.z - z;
			if (dx * dx + dz * dz < e.r * e.r * 0.5) return true;   // well inside the bounds, not at the edge
		}
		return false;
	}

	// ------------------------------------------------------------------ wrappers (instance-level, reversible)

	private wrapCharacter(c: any): Ticker
	{
		let t: Ticker = c.__realismOptTick;
		if (t) return t;
		t = new Ticker(this.frame + (c.id || 0) * 7);
		c.__realismOptTick = t;
		const orig = c.update;
		c.__realismOptOrigUpdate = orig;
		const self = this;
		c.update = function(timeStep: number, unscaled?: number): void
		{
			if (!self.enabled || t.stride <= 1) { t.acc = 0; orig.call(c, timeStep, unscaled); return; }
			const step = t.tick(timeStep, self.settings.lod.maxDt);
			if (step >= 0) orig.call(c, step, unscaled);
		};
		return t;
	}

	private wrapVehicle(v: any): { t: Ticker; mode: number; skipped: boolean; lx: number; ly: number; lz: number; lq: number }
	{
		let st = v.__realismOptVeh;
		if (st) return st;
		st = { t: new Ticker(this.frame + (v.id || 0) * 5), mode: 0, skipped: false, lx: NaN, ly: NaN, lz: NaN, lq: NaN };
		v.__realismOptVeh = st;
		const orig = v.update;
		v.__realismOptOrigUpdate = orig;
		const self = this;
		v.update = function(timeStep: number, unscaled?: number): void
		{
			const b = v.collision;
			if (!self.enabled || st.mode === 0 || !b) { st.skipped = false; st.t.acc = 0; orig.call(v, timeStep, unscaled); return; }
			const p = b.position, q = b.quaternion;
			const qs = q.x * 3.1 + q.y * 5.7 + q.z * 7.3 + q.w * 11.9;
			// far, empty and not moved since the last update: nothing to sync
			if (p.x === st.lx && p.y === st.ly && p.z === st.lz && qs === st.lq) { st.skipped = true; st.t.acc += timeStep; return; }
			st.skipped = false;
			const step = st.t.tick(timeStep, self.settings.lod.maxDt);
			if (step < 0) return;
			orig.call(v, step, unscaled);
			st.lx = p.x; st.ly = p.y; st.lz = p.z; st.lq = qs;
		};
		return st;
	}

	private wrapMixer(m: any, seed: number): MixerState
	{
		let st: MixerState = m.__realismOptMix;
		if (st) return st;
		st = { acc: 0, frame: 0, phase: Math.abs(seed) % 97, stride: 1, culled: false };
		m.__realismOptMix = st;
		const orig = m.update;
		const self = this;
		m.update = function(delta: number): any
		{
			if (!self.enabled) { st.acc = 0; return orig.call(m, delta); }
			st.acc += delta;
			st.frame++;
			if (st.culled) { if (st.acc > self.settings.anim.maxCatchUp) st.acc = self.settings.anim.maxCatchUp; return m; }
			if (st.stride > 1 && (st.frame + st.phase) % st.stride !== 0) return m;
			const t = st.acc;
			st.acc = 0;
			return orig.call(m, t);
		};
		return st;
	}

	/** Puts every wrapped update / mixer back to the original (realismPerf.setEnabled(false) keeps wrappers but bypasses them). */
	public unwrapAll(): void
	{
		const world: any = this.ctx.world;
		const all: any[] = (world.characters || []).concat(world.vehicles || []);
		for (let i = 0; i < all.length; i++)
		{
			const o = all[i];
			if (o && o.__realismOptOrigUpdate) { o.update = o.__realismOptOrigUpdate; delete o.__realismOptOrigUpdate; delete o.__realismOptTick; delete o.__realismOptVeh; }
		}
	}

	// ------------------------------------------------------------------ actor frustum culling

	private trackActor(root: THREE.Object3D, kind: 'char' | 'npc'): void
	{
		let a = this.actorByRoot.get(root);
		if (!a)
		{
			a = { root: root, kind: kind, culled: false, hidden: [], seen: this.scanNo };
			this.actorByRoot.set(root, a);
			this.actors.push(a);
		}
		a.seen = this.scanNo;
	}

	private cullActors(cam: THREE.PerspectiveCamera): void
	{
		const s = this.settings;
		if (!s.actorCull)
		{
			for (let i = 0; i < this.actors.length; i++) if (this.actors[i].culled) this.unhideActor(this.actors[i]);
			this.stats.actorsCulled = 0;
			return;
		}
		cam.matrixWorldInverse.getInverse(cam.matrixWorld);
		this.projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
		const fr: any = this.frustum;
		if (fr.setFromProjectionMatrix) fr.setFromProjectionMatrix(this.projScreen); else fr.setFromMatrix(this.projScreen);   // r113 name
		this.camMask = cam.layers.mask;
		const minD2 = s.actorCullMinDist * s.actorCullMinDist;
		let culled = 0;
		for (let i = 0; i < this.actors.length; i++)
		{
			const a = this.actors[i];
			const r: any = a.root;
			this.tmp.setFromMatrixPosition(r.matrixWorld);
			const dx = this.tmp.x - this.camPos.x, dy = this.tmp.y - this.camPos.y, dz = this.tmp.z - this.camPos.z;
			let off = false;
			if (dx * dx + dy * dy + dz * dz > minD2)
			{
				const sc = Math.max(0.5, Math.abs(r.scale ? r.scale.y : 1) || 1);
				this.sphere.center.set(this.tmp.x, this.tmp.y + 0.9 * sc, this.tmp.z);
				this.sphere.radius = 1.4 * sc + s.actorFrustumMargin;
				off = !this.frustum.intersectsSphere(this.sphere);
			}
			if (off && !a.culled) this.hideActor(a);
			else if (!off && a.culled) this.unhideActor(a);
			this.setMixerCulled(a, a.culled);
			if (a.culled) culled++;
		}
		this.stats.actorsCulled = culled;
	}

	/**
	 * Hidden by moving the meshes to a layer the camera does not draw (not .visible: game code shows / hides
	 * weapons and models with .visible, and we must never undo that). three.js skips the skeleton update of a
	 * mesh the camera does not draw. Raycasters (layer 0) skip it too, but only off-screen actors are hidden.
	 */
	private hideActor(a: ActorState): void
	{
		a.hidden.length = 0;
		const camMask = this.camMask;
		a.root.traverse((o: any) =>
		{
			if (!o.isMesh || !o.layers || (o.layers.mask & camMask) === 0) return;
			o.userData.__realismOptMask = o.layers.mask;
			o.layers.mask = HIDDEN_LAYER_MASK;
			a.hidden.push(o);
		});
		a.culled = true;
	}

	private unhideActor(a: ActorState): void
	{
		for (let i = 0; i < a.hidden.length; i++)
		{
			const o: any = a.hidden[i];
			if (o.layers.mask === HIDDEN_LAYER_MASK && o.userData.__realismOptMask !== undefined) o.layers.mask = o.userData.__realismOptMask;
			delete o.userData.__realismOptMask;
		}
		a.hidden.length = 0;
		a.culled = false;
		this.setMixerCulled(a, false);
	}

	private setMixerCulled(a: ActorState, culled: boolean): void
	{
		const r: any = a.root;
		const m: any = a.kind === 'char' ? r.mixer : null;
		if (m && m.__realismOptMix) { m.__realismOptMix.culled = culled; return; }
		if (a.kind === 'npc')
		{
			const b = r.__realismNpcBody;
			if (b && b.mixer && b.mixer.__realismOptMix) { b.mixer.__realismOptMix.culled = culled; return; }
			// find the body that owns this root once
			const npcs: any = (this.ctx.world as any).realismNPCs;
			const list: any[] = npcs && npcs.bodies ? npcs.bodies : [];
			for (let i = 0; i < list.length; i++) if (list[i] && list[i].root === r) { r.__realismNpcBody = list[i]; if (list[i].mixer && list[i].mixer.__realismOptMix) list[i].mixer.__realismOptMix.culled = culled; break; }
		}
	}

	// ------------------------------------------------------------------ shadows

	private shadows(): void
	{
		const r: any = this.ctx.world.renderer;
		if (!r || !r.shadowMap) return;
		const on = !!this.ctx.preset.shadows;
		if (!on)
		{
			if (this.shadowManaged) { r.shadowMap.autoUpdate = true; this.shadowManaged = false; }
			return;
		}
		this.shadowManaged = true;
		r.shadowMap.autoUpdate = false;
		const s = this.settings.shadows;
		const every = Math.max(1, s.every + this.extras.shadowEveryAdd);
		const moved = this.camPos.distanceToSquared(this.lastShadowPos) > s.moveThreshold * s.moveThreshold;
		const turned = 1 - this.camDir.dot(this.lastShadowDir) > s.turnThreshold * s.turnThreshold * 0.5;
		this.shadowFrame++;
		if (moved || turned || this.shadowFrame >= every)
		{
			r.shadowMap.needsUpdate = true;
			this.shadowFrame = 0;
			this.lastShadowPos.copy(this.camPos);
			this.lastShadowDir.copy(this.camDir);
			this.stats.shadowRedraws++;
		}
	}

	// ------------------------------------------------------------------ physics

	private registerChunks(): void
	{
		if (this.chunksRegistered) return;
		const pw: any = this.ctx.world.physicsWorld;
		const stamp = {};   // marks the bodies in the world right now (no Set: es5 target)
		for (let i = 0; i < pw.bodies.length; i++) pw.bodies[i].__realismOptInWorld = stamp;
		const sets: any[] = [this.ctx.phys, this.ctx.bphys, (this.ctx as any).roadPhys];
		for (let k = 0; k < sets.length; k++)
		{
			const pc: any = sets[k];
			if (!pc || !pc.bodies) continue;
			for (const key in pc.bodies)
			{
				if (!pc.bodies.hasOwnProperty(key)) continue;
				const b = pc.bodies[key];
				if (!b || b.__realismOptInWorld !== stamp) continue;     // never committed: not ours to manage
				try { b.updateBoundingRadius(); } catch (e) { /* keep what addShape computed */ }
				this.chunks.push({ body: b, x: b.position.x, z: b.position.z, r: b.boundingRadius || 64, inWorld: true, queued: false });
			}
		}
		this.chunksRegistered = true;
		this.stats.chunks = this.chunks.length;
	}

	private physics(): void
	{
		const s = this.settings.physics;
		const pw: any = this.ctx.world.physicsWorld;
		if (!pw) return;
		// keep points: player, camera and every awake dynamic body (AI drivers, cars someone pushes, ...)
		const pts: number[] = [this.playerPos.x, this.playerPos.z, this.camPos.x, this.camPos.z];
		const px = this.playerPos.x, pz = this.playerPos.z;
		let slept = 0;
		// never sleep a vehicle someone sits in: AI drivers push it with forces, which do not wake cannon bodies
		const occupied = {};
		const vehicles: any[] = (this.ctx.world as any).vehicles || [];
		for (let i = 0; i < vehicles.length; i++)
		{
			const v = vehicles[i];
			if (!v || !v.collision) continue;
			const seats: any[] = v.seats || [];
			let busy = !!v.controllingCharacter;
			for (let k = 0; !busy && k < seats.length; k++) if (seats[k] && seats[k].occupiedBy) busy = true;
			if (busy) v.collision.__realismOptOccupied = occupied;
		}
		const bodies: any[] = pw.bodies;
		for (let i = 0; i < bodies.length; i++)
		{
			const b = bodies[i];
			if (b.type !== BODY_DYNAMIC || !(b.mass > 0)) continue;
			if (b.sleepState === BODY_SLEEPING) continue;
			const p = b.position;
			// far, at rest, allowed to sleep: sleep now instead of waiting for cannon's timer
			if (s.sleepFarBodies && b.allowSleep !== false && b.__realismOptOccupied !== occupied && this.enabled)
			{
				const dx = p.x - px, dz = p.z - pz;
				const v2 = b.velocity.lengthSquared(), w2 = b.angularVelocity.lengthSquared();
				if (dx * dx + dz * dz > s.sleepDistance * s.sleepDistance && v2 < s.sleepSpeed * s.sleepSpeed && w2 < s.sleepSpeed * s.sleepSpeed)
				{
					b.sleep(); slept++;
					continue;
				}
			}
			pts.push(p.x, p.z);
		}
		this.stats.bodiesSlept += slept;
		if (!s.manageChunks || !this.enabled) { this.stats.chunksActive = this.chunks.length; return; }
		this.registerChunks();
		const keep = s.keepRadius, drop = s.keepRadius + s.margin;
		let active = 0;
		for (let i = 0; i < this.chunks.length; i++)
		{
			const c = this.chunks[i];
			let dmin = 1e9;
			for (let k = 0; k < pts.length; k += 2)
			{
				const dx = pts[k] - c.x, dz = pts[k + 1] - c.z;
				const d = Math.sqrt(dx * dx + dz * dz) - c.r;
				if (d < dmin) dmin = d;
			}
			if (!c.inWorld && dmin < keep)
			{
				// something is close: add now if it is really close, else within the frame budget
				if (dmin < keep * 0.5) this.addChunk(c);
				else if (!c.queued)
				{
					c.queued = true;
					this.budget.add(() =>
					{
						if (this.frameOps >= s.opsPerFrame) return false;   // next frame
						c.queued = false; this.addChunk(c);
					}, 5, 'chunk add');
				}
			}
			else if (c.inWorld && dmin > drop && !c.queued)
			{
				c.queued = true;
				this.budget.add(() =>
				{
					if (this.frameOps >= s.opsPerFrame) return false;
					c.queued = false;
					// re-check at run time: a body may have come close since
					if (this.chunkNeeded(c)) return;
					this.removeChunk(c);
				}, 1, 'chunk remove');
			}
			if (c.inWorld) active++;
		}
		this.stats.chunksActive = active;
	}

	/** For spawners (garage, dealership, police units): make sure the colliders around (x, z) are in the physics world now. */
	public ensureColliders(x: number, z: number, radius: number = 60): number
	{
		this.registerChunks();
		let added = 0;
		for (let i = 0; i < this.chunks.length; i++)
		{
			const c = this.chunks[i];
			if (c.inWorld) continue;
			const dx = x - c.x, dz = z - c.z;
			if (Math.sqrt(dx * dx + dz * dz) - c.r < radius) { this.addChunk(c); added++; }
		}
		return added;
	}

	private chunkNeeded(c: ChunkState): boolean
	{
		const keep = this.settings.physics.keepRadius + this.settings.physics.margin;
		const test = (x: number, z: number) => { const dx = x - c.x, dz = z - c.z; return Math.sqrt(dx * dx + dz * dz) - c.r < keep; };
		if (test(this.playerPos.x, this.playerPos.z) || test(this.camPos.x, this.camPos.z)) return true;
		const bodies: any[] = (this.ctx.world.physicsWorld as any).bodies;
		for (let i = 0; i < bodies.length; i++)
		{
			const b = bodies[i];
			if (b.type === BODY_DYNAMIC && b.mass > 0 && b.sleepState !== BODY_SLEEPING && test(b.position.x, b.position.z)) return true;
		}
		return false;
	}

	private addChunk(c: ChunkState): void
	{
		if (c.inWorld) return;
		const pw: any = this.ctx.world.physicsWorld;
		if (pw.bodies.indexOf(c.body) < 0) pw.addBody(c.body);
		c.body.aabbNeedsUpdate = true;
		c.inWorld = true;
		this.stats.chunkOps++;
		this.frameOps++;
	}

	private removeChunk(c: ChunkState): void
	{
		if (!c.inWorld) return;
		const pw: any = this.ctx.world.physicsWorld;
		if (pw.bodies.indexOf(c.body) >= 0) pw.removeBody(c.body);
		c.inWorld = false;
		this.stats.chunkOps++;
		this.frameOps++;
	}

	private restoreAllChunks(): void
	{
		for (let i = 0; i < this.chunks.length; i++) this.addChunk(this.chunks[i]);
	}

	// ------------------------------------------------------------------ NPC density (governor)

	private applyNpcDensity(): void
	{
		const npcs: any = (this.ctx.world as any).realismNPCs;
		if (!npcs || typeof npcs.getDensity !== 'function' || typeof npcs.setDensity !== 'function') return;
		const f = this.enabled ? this.extras.npcFactor : 1;
		const cur = npcs.getDensity();
		// the player moved the slider (or nobody has touched it yet): that is the new base
		if (this.npcDensityBase < 0 || Math.abs(cur - this.npcDensityApplied) > 1e-6) this.npcDensityBase = cur;
		const want = Math.round(this.npcDensityBase * f * 1000) / 1000;
		if (Math.abs(want - cur) > 1e-6) npcs.setDensity(want);
		this.npcDensityApplied = npcs.getDensity();
	}

	// ------------------------------------------------------------------ memory

	private watchMemory(): void
	{
		const r: any = this.ctx.world.renderer;
		const m = this.settings.memory;
		let tight = false;
		if (r && r.info)
		{
			this.stats.geometries = r.info.memory.geometries;
			this.stats.textures = r.info.memory.textures;
			this.stats.programs = r.info.programs ? r.info.programs.length : 0;
			if (this.stats.geometries > m.maxGeometries || this.stats.textures > m.maxTextures) tight = true;
		}
		const pm: any = typeof performance !== 'undefined' ? (performance as any).memory : null;
		if (pm && pm.jsHeapSizeLimit)
		{
			this.stats.heapMB = Math.round(pm.usedJSHeapSize / 1048576);
			this.stats.heapLimitMB = Math.round(pm.jsHeapSizeLimit / 1048576);
			if (pm.usedJSHeapSize > pm.jsHeapSizeLimit * m.heapFraction) tight = true;
		}
		if (tight && !this.pressure) { this.sweepAcc = 1e9; console.warn('[Realism] memory pressure: sweeping and unloading sooner', this.stats); }
		this.pressure = tight;
	}

	/**
	 * Disposes geometries / textures that have not been in the scene for memory.grace seconds.
	 * Never: geometry whose JavaScript copy was dropped after upload (gpuOnly), render-target textures,
	 * anything with userData.realismKeep, materials / shader programs (recompiling stutters).
	 */
	private sweep(): void
	{
		const now = nowMs() / 1000;
		const grace = this.pressure ? this.settings.memory.grace / 3 : this.settings.memory.grace;
		const g = this.seenGeom, t = this.seenTex;
		const seeTex = (mat: any) =>
		{
			if (!mat) return;
			for (const k in mat)
			{
				const v = mat[k];
				if (v && v.isTexture) t.set(v, now);
			}
			if (mat.uniforms) for (const k in mat.uniforms) { const u = mat.uniforms[k]; if (u && u.value && u.value.isTexture) t.set(u.value, now); }
		};
		this.ctx.world.graphicsWorld.traverse((o: any) =>
		{
			if (o.geometry && o.geometry.isBufferGeometry) g.set(o.geometry, now);
			const mat = o.material;
			if (mat) { if (mat instanceof Array) for (let i = 0; i < mat.length; i++) seeTex(mat[i]); else seeTex(mat); }
		});
		const bg: any = this.ctx.world.graphicsWorld.background;
		if (bg && bg.isTexture) t.set(bg, now);
		let dg = 0, dt = 0;
		const deadG: any[] = [], deadT: any[] = [];
		g.forEach((seen, geom) => { if (now - seen > grace) deadG.push(geom); });
		t.forEach((seen, tex) => { if (now - seen > grace) deadT.push(tex); });
		for (let i = 0; i < deadG.length; i++)
		{
			const geom = deadG[i];
			g.delete(geom);
			if ((geom.userData && geom.userData.realismKeep) || gpuOnly(geom)) continue;
			geom.dispose(); dg++;
		}
		for (let i = 0; i < deadT.length; i++)
		{
			const tex = deadT[i];
			t.delete(tex);
			if ((tex.userData && tex.userData.realismKeep) || tex.isRenderTargetTexture || !this.reuploadable(tex)) continue;
			tex.dispose(); dt++;
		}
		this.stats.disposedGeometries += dg;
		this.stats.disposedTextures += dt;
		this.stats.sweeps++;
	}

	/** A texture three.js can upload again after dispose (it still has its pixels). Render targets do not. */
	private reuploadable(tex: any): boolean
	{
		const img = tex.image;
		if (!img) return false;
		if (img.data) return true;   // DataTexture
		const g: any = typeof window !== 'undefined' ? window : {};
		return (g.HTMLImageElement && img instanceof g.HTMLImageElement) || (g.HTMLCanvasElement && img instanceof g.HTMLCanvasElement) || (g.ImageBitmap && img instanceof g.ImageBitmap);
	}

	// ------------------------------------------------------------------ debug overlay (F3)

	private installKey(): void
	{
		if (typeof window === 'undefined' || !window.addEventListener) return;
		this.keyHandler = (e: KeyboardEvent) =>
		{
			if (e.code !== 'F3' && e.key !== 'F3') return;
			const t: any = e.target;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
			e.preventDefault();
			this.debug(!this.debugOn);
		};
		window.addEventListener('keydown', this.keyHandler);
	}

	public debug(on?: boolean): boolean
	{
		if (on === undefined) return this.debugOn;
		this.debugOn = !!on;
		try { if (typeof localStorage !== 'undefined') localStorage.setItem(DEBUG_KEY, on ? '1' : '0'); } catch (e) { /* private mode */ }
		if (on && !this.overlay && typeof document !== 'undefined' && document.body && document.createElement)
		{
			const el = document.createElement('div');
			// passive readout: never takes input, so it needs no realismSetUIBlocking
			el.style.cssText = 'position:fixed;left:8px;top:32px;z-index:9999;font:11px/1.35 monospace;color:#cfe;background:rgba(0,0,0,0.6);padding:6px 8px;border-radius:4px;pointer-events:none;white-space:pre';
			document.body.appendChild(el);
			this.overlay = el;
		}
		if (this.overlay) this.overlay.style.display = on ? 'block' : 'none';
		this.overlayAcc = 1;
		return this.debugOn;
	}

	private updateOverlay(dt: number): void
	{
		if (!this.debugOn || !this.overlay) return;
		this.overlayAcc += dt;
		if (this.overlayAcc < 0.5) return;
		this.overlayAcc = 0;
		const s = this.stats, p = this.perfInfo ? this.perfInfo() : {};
		const lines = [
			'REALISM PERF (F3)' + (this.enabled ? '' : '  [optimizer OFF]'),
			'fps ' + Math.round(p.fps || 0) + '  frame ' + (p.avgMs || 0).toFixed(1) + ' ms  p90 ' + (p.p90Ms || 0).toFixed(1) + '  cpu ' + (p.workMs || 0).toFixed(1),
			'preset ' + (p.preset || '?') + '  level -' + (p.level || 0) + (p.lockedFor > 0 ? '  (up locked ' + Math.round(p.lockedFor) + 's)' : '') + '  px ' + (p.pixelRatio || 0).toFixed(2),
			'draws ' + (p.drawCalls || 0) + '  tris ' + Math.round((p.triangles || 0) / 1000) + 'k  geo ' + s.geometries + '  tex ' + s.textures + '  prog ' + s.programs,
			'meshes vis ' + (p.visibleMeshes || 0) + ' hid ' + (p.hiddenMeshes || 0) + ' unloaded ' + (p.unloadedMeshes || 0) + '  lights ' + (p.lightsUsed || 0),
			'actors ' + s.actors + ' culled ' + s.actorsCulled + '  chars lod ' + s.charsThrottled + '  mixers lod ' + s.mixersThrottled,
			'vehicles skip ' + s.vehiclesSkipped + ' lod ' + s.vehiclesThrottled + '  npc x' + this.extras.npcFactor.toFixed(2),
			'phys chunks ' + s.chunksActive + '/' + s.chunks + '  bodies ' + ((this.ctx.world.physicsWorld as any).bodies.length) + '  slept ' + s.bodiesSlept,
			'shadows ' + (this.ctx.preset.shadows ? 'every ' + (this.settings.shadows.every + this.extras.shadowEveryAdd) + ' (' + s.shadowRedraws + ')' : 'off') + '  inside ' + (s.insideInterior ? 'y' : 'n') + '  car ' + (s.inVehicle ? 'y' : 'n'),
			'budget ' + this.budget.stats.spentMs + ' ms  queue ' + this.budget.stats.pending + '  swept ' + s.disposedGeometries + 'g/' + s.disposedTextures + 't',
			s.heapLimitMB ? 'heap ' + s.heapMB + ' / ' + s.heapLimitMB + ' MB' + (this.pressure ? '  PRESSURE' : '') : (this.pressure ? 'memory PRESSURE' : ''),
		];
		this.overlay.textContent = lines.join('\n');
	}

	public dispose(): void
	{
		this.setEnabled(false);
		this.unwrapAll();
		if (this.keyHandler && typeof window !== 'undefined') window.removeEventListener('keydown', this.keyHandler);
		if (this.overlay && this.overlay.parentNode) this.overlay.parentNode.removeChild(this.overlay);
	}
}
