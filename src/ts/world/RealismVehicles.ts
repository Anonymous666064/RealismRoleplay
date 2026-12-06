/*
 * RealismVehicles.ts
 * ------------------
 * Lets realism-config.js add your own vehicles.
 *
 *  - sketchbookFormat: true   your .glb was made with Sketchbook's Blender add-on (seats, wheels,
 *                             collision are inside it). It is loaded as-is.
 *  - sketchbookFormat: false  any .glb (Sketchfab, Blender export, ...). The stock Sketchbook vehicle
 *                             of the same base (car / heli / airplane) does the physics, seats and
 *                             wheels; its body is hidden and your model is shown on top.
 */

import * as THREE from 'three';
import { World } from './World';
import { loadGLB, overrideMatrix } from './RealismAssets';
import { loadSharedModel } from './RealismNPCs';
import { Car } from '../vehicles/Car';
import * as CV from '../vehicles/RealismCustomVehicles';

/*
 * Custom vehicles (realism-vehicles.js -> window.REALISM_VEHICLES, merged with vehicles.types)
 * ----------------------------------------------------------------------------------------------
 * Every custom vehicle IS the stock box car (vehicles/Car.ts: same raycast vehicle, suspension,
 * RealismCarPhysics preset, seats, doors, camera). Only the look changes: the GLB is fitted once
 * per path into a template (RealismCustomVehicles.buildTemplate) and shared by every copy.
 *
 * world.realismVehicles (also window.realismWorld.realismVehicles):
 *   spawn(id)  a drivable copy 6 m in front of the player     list()  ids + status + fit log
 *   reload()   re-reads window.REALISM_VEHICLES and refits everything (live cars are re-dressed)
 */

/** Stock car look + any .glb on top. Custom entries (realism-vehicles.js, or vehicles.types with sketchbookFormat:false on a car) use the fitted template. */
export function dressVehicle(world: World, vehicle: any, gltf: any, vt: any): void
{
	const mgr: RealismVehicleManager = (world as any).realismVehicles;
	if (vt && vt.realismCustom && mgr) { mgr.dress(vehicle, vt.realismCustom.id); return; }
	legacyDress(world, vehicle, gltf, vt);
}

function legacyDress(world: World, vehicle: any, gltf: any, vt: any): void
{
	// hide the stock body (keep wheels when asked)
	const wheelObjs: THREE.Object3D[] = (vehicle.wheels || []).map((w: any) => w.wheelObject);
	const underWheel = (o: THREE.Object3D): boolean =>
	{
		let p = o;
		while (p) { if (wheelObjs.indexOf(p) >= 0) return true; p = p.parent; }
		return false;
	};
	gltf.scene.traverse((o: any) =>
	{
		if (!o.isMesh) return;
		if (vt.keepBaseWheels !== false && underWheel(o)) return;
		o.visible = false;
	});
	loadGLB(vt.model, (scene) =>
	{
		const body = scene.clone();
		const wrap = new THREE.Group();
		wrap.applyMatrix4(overrideMatrix(vt));
		wrap.add(body);
		body.traverse((o: any) =>
		{
			if (!o.isMesh) return;
			o.castShadow = true;
			o.receiveShadow = true;
			const mats = o.material instanceof Array ? o.material : [o.material];
			mats.forEach((m: THREE.Material) => world.sky.csm.setupMaterial(m));
		});
		vehicle.add(wrap);
		console.log('[Realism] Vehicle model loaded: ' + vt.model);
	});
}

/**
 * Called by VehicleSpawnPoint after a scenario / config vehicle is added to the world.
 * Police types ('police', 'sheriff', or 'policeCruiser' without its own model, or any type with
 * livery: 'police' | 'sheriff') get the police livery + ELS (RealismPolice.ts).
 */
export function realismVehicleSpawned(world: World, vehicle: any, type: string, vt: any): void
{
	const w: any = world;
	try { if (w.realismPoliceSystem) w.realismPoliceSystem.onSpawned(vehicle, type, vt); }
	catch (e) { console.warn('[Realism] vehicle spawn hook failed', e); }
}

// ===========================================================================
// custom vehicle manager
// ===========================================================================

type Loader = (path: string, done: (scene: THREE.Object3D) => void, failed: () => void) => void;
type GltfLoader = (path: string, done: (gltf: any) => void, failed: () => void) => void;

const STOCK_CAR = 'build/assets/car.glb';

interface Entry { state: 'loading' | 'ready' | 'failed'; tpl: CV.VehicleTemplate; waiting: ((t: CV.VehicleTemplate) => void)[]; }

export class RealismVehicleManager
{
	public defs: { [id: string]: CV.CustomVehicleDef } = {};
	public order: string[] = [];
	public settings: CV.VehiclesSettings;
	/** GLB parses per path (tests: one per path, however many copies) */
	public parses: { [path: string]: number } = {};
	public stock: CV.StockRef = null;
	public stockGltf: any = null;
	public readonly low: boolean;
	/** live dressed cars (for reload) */
	public live: any[] = [];
	/** traffic / parked instanced copies */
	public trafficFleets: { [id: string]: CV.CustomFleet } = {};
	public parkedFleets: { [id: string]: CV.CustomFleet } = {};
	public trafficLive = 0;
	public trafficList: CV.CustomFleet[] = [];
	public parkedList: CV.CustomFleet[] = [];
	public version = 0;

	private world: World;
	private cfg: any;
	private entries: { [id: string]: Entry } = {};
	private added: string[] = [];
	private stockWaiting: (() => void)[] = [];
	private stockFailed = false;
	private loadScene: Loader;
	private loadGltf: GltfLoader;
	private ready: string[] = [];          // ids with a template, config order

	constructor(world: World, cfg: any, presetName?: string, loaders?: { scene?: Loader; gltf?: GltfLoader })
	{
		this.world = world;
		this.cfg = cfg || {};
		this.low = /low|potato|chromebook/i.test(presetName || '');
		this.loadScene = loaders && loaders.scene ? loaders.scene : (path, done, failed) => loadGLB(path, done, failed);
		this.loadGltf = loaders && loaders.gltf ? loaders.gltf : (path, done, failed) => loadSharedModel(path, done, failed);
		this.readConfig();
	}

	// ------------------------------------------------------------------ config

	private readConfig(): void
	{
		const vc = this.cfg.vehicles || (this.cfg.vehicles = {});
		if (!vc.types || typeof vc.types !== 'object') vc.types = {};
		const win: any = typeof window !== 'undefined' ? window : {};
		let rv = win.REALISM_VEHICLES;
		// realism-config.js vehicles.maxCustomTraffic & co. are defaults; realism-vehicles.js wins
		const keys = ['maxCustomTraffic', 'trafficShare', 'parkedShare', 'lodDistance', 'lowMaterials'];
		if (rv && typeof rv === 'object')
		{
			const merged: any = {};
			for (const k of keys) if (vc[k] !== undefined) merged[k] = vc[k];
			for (const k in rv) if (rv.hasOwnProperty(k)) merged[k] = rv[k];
			rv = merged;
		}
		else if (rv === undefined || rv === null)
		{
			const merged: any = {}; let any = false;
			for (const k of keys) if (vc[k] !== undefined) { merged[k] = vc[k]; any = true; }
			if (any) rv = merged;
		}
		// legacy entries this manager wrote last time are not "legacy" input
		const legacy: any = {};
		for (const k in vc.types)
		{
			if (!vc.types.hasOwnProperty(k)) continue;
			const t = vc.types[k];
			if (t && t.realismCustom) { if (t.realismCustomRaw) legacy[k] = t.realismCustomRaw; }
			else legacy[k] = t;
		}
		const n = CV.normalizeVehicles(rv, legacy);
		this.defs = n.defs; this.order = n.order; this.settings = n.settings;
		if (this.low)
		{
			// [v56.2] low preset (Chromebooks / phones): fewer full-detail custom cars, simple copies sooner
			const st: any = this.settings;
			st.maxCustomTraffic = Math.min(st.maxCustomTraffic, 2);
			st.lodDistance = Math.min(st.lodDistance, 30);
			st.parkedShare = Math.min(st.parkedShare, 0.15);
		}
		// merge into vehicles.types (the object the dealer, spawns, owned cars and scenarios read)
		for (const id of this.added) { const t = vc.types[id]; if (t && t.realismCustomRaw) vc.types[id] = t.realismCustomRaw; else delete vc.types[id]; }
		this.added = [];
		for (const id of this.order)
		{
			const d = this.defs[id];
			if (!d.enabled) continue;
			const raw = legacy[id];
			const e = CV.typeEntryFor(d);
			if (raw) e.realismCustomRaw = raw;          // the vehicles.types entry it replaced (back on reload)
			vc.types[id] = e;
			this.added.push(id);
		}
		(this.world as any).realismVehicleTypes = vc.types;
	}

	/** Starts loading every enabled vehicle (templates are built once per path). */
	public preload(): void
	{
		for (const id of this.order) if (this.defs[id].enabled) this.ensure(id, null);
	}

	// ------------------------------------------------------------------ templates

	private withStock(cb: () => void): void
	{
		if (this.stock) { cb(); return; }
		if (this.stockFailed) return;
		this.stockWaiting.push(cb);
		if (this.stockWaiting.length > 1) return;
		this.loadGltf(STOCK_CAR, (gltf) =>
		{
			try { this.stockGltf = gltf; this.stock = CV.measureStock(gltf.scene); }
			catch (e) { this.stockFailed = true; CV.warnOnce('stock', 'could not measure the stock car', e); return; }
			const w = this.stockWaiting; this.stockWaiting = [];
			for (const f of w) f();
		}, () => { this.stockFailed = true; CV.warnOnce('stock', 'stock car ' + STOCK_CAR + ' did not load: custom vehicles are off'); });
	}

	private cheap = (m: THREE.Material): THREE.Material =>
	{
		const s: any = m;
		if (!this.low || this.settings.lowMaterials === 'keep' || !s.isMeshStandardMaterial) return null;
		const l: any = new THREE.MeshLambertMaterial({ color: s.color ? s.color.clone() : 0xffffff, map: s.map || null, transparent: !!s.transparent, opacity: s.opacity, side: s.side, alphaTest: s.alphaTest || 0 });
		l.name = s.name;
		if (s.emissiveMap || (s.emissive && (s.emissive.r + s.emissive.g + s.emissive.b) > 0)) { l.emissive = s.emissive.clone(); l.emissiveMap = s.emissiveMap || null; }
		return l;
	}

	/** Template of id; cb(null) when it can't be loaded (warned once, vehicle skipped). */
	public ensure(id: string, cb: (t: CV.VehicleTemplate) => void): CV.VehicleTemplate
	{
		const d = this.defs[id];
		if (!d || !d.enabled) { if (cb) cb(null); return null; }
		let e = this.entries[id];
		if (e && e.state === 'ready') { if (cb) cb(e.tpl); return e.tpl; }
		if (e && e.state === 'failed') { if (cb) cb(null); return null; }
		if (!e)
		{
			e = { state: 'loading', tpl: null, waiting: [] };
			this.entries[id] = e;
			const entry = e;
			d.status = 'loading';
			const fail = (why: string) =>
			{
				entry.state = 'failed';
				d.status = why;
				CV.warnOnce('missing:' + id + ':' + d.path, 'vehicle "' + id + '" skipped: ' + (why === 'missing' ? d.path + ' was not found (put the file in ' + this.settings.folder + ' or fix "file")' : 'its model could not be used'));
				const vc = this.cfg.vehicles;
				if (vc && vc.types && vc.types[id] && vc.types[id].realismCustom === d) delete vc.types[id];   // dealer / spawns / traffic skip it
				const w = entry.waiting; entry.waiting = [];
				for (const f of w) { try { f(null); } catch (err) { /* ignore */ } }
			};
			this.withStock(() =>
			{
				this.loadScene(d.path, (scene) =>
				{
					this.parses[d.path] = (this.parses[d.path] || 0) + (scene && (scene as any).__realismCounted ? 0 : 1);
					if (scene) (scene as any).__realismCounted = true;
					let tpl: CV.VehicleTemplate = null;
					try { tpl = CV.buildTemplate(d, scene, this.stock, { cheap: this.cheap }); }
					catch (err) { console.warn('[Realism] vehicles: "' + id + '"', err); fail('failed'); return; }
					entry.tpl = tpl; entry.state = 'ready'; d.status = 'ready';
					this.rebuildReady();
					console.log('[Realism] vehicles: ' + id + ' ready (' + d.path + '): ' + tpl.log);
					const w = entry.waiting; entry.waiting = [];
					for (const f of w) { try { f(tpl); } catch (err) { console.warn('[Realism] vehicles: dress failed', err); } }
				}, () => fail('missing'));
			});
		}
		if (cb) e.waiting.push(cb);
		return null;
	}

	private rebuildReady(): void
	{
		this.ready = this.order.filter((id) => this.entries[id] && this.entries[id].state === 'ready');
		this.version++;
	}

	public template(id: string): CV.VehicleTemplate { const e = this.entries[id]; return e && e.state === 'ready' ? e.tpl : null; }

	// ------------------------------------------------------------------ live cars

	/** Dress a stock Car as id (now if the template is ready, else once it is). */
	public dress(car: any, id: string): void
	{
		if (!car) return;
		car.realismType = car.realismType || id;
		car.realismCustomWant = id;
		this.ensure(id, (tpl) =>
		{
			if (!tpl || car.realismCustomWant !== id) return;
			this.dressNow(car, tpl);
		});
	}

	private dressNow(car: any, tpl: CV.VehicleTemplate): void
	{
		// keep the paint the car already got (paintVehicle runs on the stock 'Car' material)
		let rgb: number[] = null;
		car.traverse((o: any) => { if (!rgb && o.isMesh && o.material && o.material.name === 'Car' && o.material.color && !(o.userData && o.userData.realismCustomPart)) rgb = [o.material.color.r, o.material.color.g, o.material.color.b]; });
		const w: any = this.world;
		CV.dressCar(car, tpl, { setupMaterial: (m) => { if (w.sky && w.sky.csm) w.sky.csm.setupMaterial(m); }, shadows: true });
		if (tpl.def.colorable && rgb) for (const m of car.realismCustom.own) { const c: any = (m as any).color; if (c) c.setRGB(rgb[0], rgb[1], rgb[2]); }
		if (!car.realismCustomPhys)
		{
			car.realismCustomPhys = true;
			try { CV.applyPhysicsConfig(car, tpl.def); } catch (e) { console.warn('[Realism] vehicles: physics config failed', e); }
		}
		if (this.live.indexOf(car) < 0) this.live.push(car);
	}

	/** Puts a pooled car back to the stock look (NPC car pool). */
	public undress(car: any): void
	{
		if (!car) return;
		car.realismCustomWant = undefined;
		CV.undressCar(car);
		const i = this.live.indexOf(car);
		if (i >= 0) this.live.splice(i, 1);
	}

	// ------------------------------------------------------------------ traffic / parked picks

	/** Weighted pick among loaded vehicles allowed for kind; r in [0,1). null = stock car. */
	public pick(kind: 'traffic' | 'parked' | 'dealer', r: number): string
	{
		let total = 0;
		for (const id of this.ready) { const d = this.defs[id]; if ((d.spawn as any)[kind]) total += d.spawn.weight; }
		if (total <= 0) return null;
		let x = r * total;
		for (const id of this.ready)
		{
			const d = this.defs[id];
			if (!(d.spawn as any)[kind] || d.spawn.weight <= 0) continue;
			x -= d.spawn.weight;
			if (x < 0) return id;
		}
		return null;
	}

	/** A new traffic car: a custom id (counted against maxCustomTraffic) or null for the stock look. */
	public pickTraffic(): string
	{
		if (this.trafficLive >= this.settings.maxCustomTraffic) return null;
		if (Math.random() >= this.settings.trafficShare) return null;
		const id = this.pick('traffic', Math.random());
		if (id) this.trafficLive++;
		return id;
	}

	public releaseTraffic(id: string): void { if (id && this.trafficLive > 0) this.trafficLive--; }

	/** NPC parked spot look, stable per spot (h1, h2 in [0,1)). */
	public pickParked(h1: number, h2: number): string
	{
		if (h1 >= this.settings.parkedShare) return null;
		return this.pick('parked', h2);
	}

	public fleet(kind: 'traffic' | 'parked', id: string, cap: number): CV.CustomFleet
	{
		const map = kind === 'traffic' ? this.trafficFleets : this.parkedFleets;
		let f = map[id];
		if (f) return f;
		const tpl = this.template(id);
		if (!tpl) return null;
		const w: any = this.world;
		const parent: THREE.Object3D = w.graphicsWorld;
		if (!parent) return null;
		f = new CV.CustomFleet(parent, tpl, cap, this.settings.lodDistance, (m) => { if (w.sky && w.sky.csm) w.sky.csm.setupMaterial(m); }, !this.low, kind + 'Custom');
		map[id] = f;
		(kind === 'traffic' ? this.trafficList : this.parkedList).push(f);
		return f;
	}

	/** Per draw pass: begin(kind), fleet(...).add(M, d2) per copy, commit(kind) -> draw calls. No allocation. */
	public begin(kind: 'traffic' | 'parked'): void
	{
		const l = kind === 'traffic' ? this.trafficList : this.parkedList;
		for (let i = 0; i < l.length; i++) l[i].begin();
	}

	public commit(kind: 'traffic' | 'parked'): number
	{
		const l = kind === 'traffic' ? this.trafficList : this.parkedList;
		let calls = 0;
		for (let i = 0; i < l.length; i++) calls += l[i].commit();
		return calls;
	}

	// ------------------------------------------------------------------ console

	/** Drivable copy of id 6 m in front of the player. */
	public spawn(id: string): string
	{
		const d = this.defs[id];
		if (!d) return 'unknown vehicle "' + id + '". Try realismWorld.realismVehicles.list()';
		if (!d.enabled) return '"' + id + '" is disabled (enabled: false)';
		const w: any = this.world;
		const npcs = w.realismNPCs;
		let ch: any = npcs && npcs.player ? npcs.player : null;
		if (!ch && w.characters) for (const c of w.characters) if (c.controlledObject !== undefined || c.behaviour === undefined) { ch = c; break; }
		const at = new THREE.Vector3(0, 2, 0), fwd = new THREE.Vector3(0, 0, 1);
		if (ch)
		{
			at.copy(ch.position);
			ch.getWorldDirection ? ch.getWorldDirection(fwd) : fwd.set(0, 0, 1);
			fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1); fwd.normalize();
			at.addScaledVector(fwd, 6);
		}
		const heading = Math.atan2(fwd.x, fwd.z) + Math.PI / 2;    // side-on, easy to walk up to
		this.withStock(() =>
		{
			this.ensure(id, (tpl) =>
			{
				if (!tpl) { console.warn('[Realism] vehicles: "' + id + '" could not be spawned (' + d.status + ')'); return; }
				const car: any = new Car({ scene: this.stockGltf.scene.clone(true), animations: [] as any[] });
				car.realismType = id;
				this.dressNow(car, tpl);
				car.setPosition(at.x, at.y + 1, at.z);
				const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
				car.collision.quaternion.set(q.x, q.y, q.z, q.w);
				const marker = new THREE.Object3D(); marker.position.set(at.x, at.y + 1, at.z); marker.quaternion.copy(q); marker.updateMatrixWorld(true);
				car.spawnPoint = marker;
				w.add(car);
				try { realismVehicleSpawned(this.world, car, id, w.realismVehicleTypes ? w.realismVehicleTypes[id] : null); } catch (e) { /* ignore */ }
				console.log('[Realism] vehicles: spawned ' + id);
			});
		});
		return d.status === 'ready' ? 'spawning ' + id : 'loading ' + id + ' (' + d.path + ')...';
	}

	public list(): { id: string; name: string; file: string; status: string; source: string; fit: string }[]
	{
		const out = this.order.map((id) =>
		{
			const d = this.defs[id], t = this.template(id);
			return { id: id, name: d.name, file: d.path, status: d.status, source: d.source, fit: t ? t.log : '' };
		});
		try { if ((console as any).table) (console as any).table(out); } catch (e) { /* ignore */ }
		return out;
	}

	/** Re-reads window.REALISM_VEHICLES (edit it in the console or re-run the file) and refits every vehicle. */
	public reload(): string
	{
		const cars = this.live.slice(0);
		const ids = cars.map((c) => c.realismCustomId || c.realismCustomWant);
		for (const c of cars) CV.undressCar(c);
		this.live = [];
		for (const k in this.trafficFleets) this.trafficFleets[k].dispose();
		for (const k in this.parkedFleets) this.parkedFleets[k].dispose();
		this.trafficFleets = {}; this.parkedFleets = {};
		this.trafficList = []; this.parkedList = [];
		this.entries = {}; this.ready = [];
		CV.resetWarnings();
		this.readConfig();
		this.version++;
		this.preload();
		for (let i = 0; i < cars.length; i++) if (ids[i] && this.defs[ids[i]]) { cars[i].realismCustomPhys = false; this.dress(cars[i], ids[i]); }
		return 'reloaded ' + this.order.length + ' vehicle(s); ' + cars.length + ' live car(s) re-dressed';
	}
}

/** Called once by RealismWorldBuilder after vehicles.types is set. Never throws. */
export function installCustomVehicles(world: World, cfg: any, presetName?: string): RealismVehicleManager
{
	const w: any = world;
	let mgr: RealismVehicleManager = null;
	try
	{
		mgr = new RealismVehicleManager(world, cfg, presetName);
		w.realismVehicles = mgr;
		if (typeof window !== 'undefined')
		{
			const win: any = window;
			if (!win.realismWorld) win.realismWorld = world;
		}
		mgr.preload();
		// realismLoadVehicleModel (display copies): the fitted body for custom types
		const orig = w.realismLoadVehicleModel;
		if (typeof orig === 'function')
		{
			w.realismLoadVehicleModel = (type: string, done: (model: THREE.Object3D) => void, failed?: () => void): void =>
			{
				const vt = w.realismVehicleTypes ? w.realismVehicleTypes[type] : null;
				if (!vt || !vt.realismCustom) { orig(type, done, failed); return; }
				orig('car', (model: THREE.Object3D) =>
				{
					mgr.ensure(type, (tpl) =>
					{
						if (!tpl) { done(model); return; }
						model.traverse((o: any) => { if (o.isMesh) o.visible = false; });
						const g = new THREE.Group();
						for (const p of tpl.statics) g.add(new THREE.Mesh(p.geom, p.mat));
						model.add(g);
						done(model);
					});
				}, failed);
			};
		}
	}
	catch (e) { console.warn('[Realism] vehicles: custom vehicles are off', e); }
	return mgr;
}
