/*
 * RealismCustomVehicles.ts
 * ------------------------
 * [V] Any .glb car (Sketchfab, Blender export, ...) as the visual body of the stock Sketchbook Car.
 *
 * The stock Car (car.glb: raycast suspension, RealismCarPhysics, seats, doors, enter / exit, camera) does ALL of the
 * driving; only what you see changes. So a custom vehicle drives exactly like the box car unless its config asks
 * for another physics preset or mass.
 *
 * Pure three.js (no world access) so it can be tested headless. The world glue is world/RealismVehicles.ts.
 *
 *   normalizeVehicles(rv, legacyTypes)   reads window.REALISM_VEHICLES + vehicles.types -> clean defs (never throws)
 *   measureStock(carScene)               the stock car's length / centre / ground / wheel corners (car.glb)
 *   buildTemplate(def, scene, stock, o)  ONE per model path+fit: auto-fit matrix, wheel detection, merged body
 *                                        per material, static (instancing) parts + LOD indices
 *   dressCar(car, tpl, o)                hides the stock body (and wheels), adds the shared meshes, wheel pivots
 *   CustomFleet                          InstancedMesh copies for traffic / parked cars (near + LOD sets)
 *
 * Car frame (Sketchbook): +Z forward, +Y up, +X = the car's LEFT (wheel_fl sits at x > 0, z > 0).
 */

import * as THREE from 'three';
import { clusterLod } from '../world/RealismCharLod';

// ---------------------------------------------------------------------------
// config
// ---------------------------------------------------------------------------

export const PHYSICS_PRESETS = ['sedan', 'suv', 'truck', 'sports', 'police'];

export interface CustomVehicleDef
{
	id: string;
	name: string;
	file: string;                 // as written
	path: string;                 // resolved (folder + file)
	base: string;                 // 'car' (only cars are supported for custom bodies)
	fit: 'auto' | 'none';         // auto: measure + fit to the stock car; none: raw model * scale / rotation / offset
	scale: number;                // multiplier on top of the fit ('auto' = 1)
	rotation: number[];           // degrees, on top of the fit
	offset: number[];             // metres, on top of the fit
	keepBaseWheels: boolean;
	hideBaseBody: boolean;
	wheels: { autoDetect: boolean; names: { fl?: string; fr?: string; rl?: string; rr?: string }; radius: number; offsetY: number };
	seatOffset: number[];
	cameraDistance: number;       // 0 = stock
	colorable: boolean;
	paintMaterial: string;        // material name to paint ('' = the largest body material)
	hideMeshes: string[];         // node / mesh names to leave out (ground planes, stands, extra props)
	physicsPreset: string;        // '' = same as the box car (sedan)
	mass: number;                 // 0 = stock
	handling: any;                // [AD] realistic drive model overrides (RealismDriveModel DRIVE_DEFAULTS keys + drive), null = none
	spawn: { dealer: boolean; traffic: boolean; parked: boolean; weight: number; price: number };
	enabled: boolean;
	source: string;               // 'realism-vehicles.js' | 'vehicles.types'
	status: string;               // 'new' | 'loading' | 'ready' | 'missing' | 'failed' | 'disabled'
}

export interface VehiclesSettings
{
	folder: string;
	maxCustomTraffic: number;     // custom-model traffic cars at once
	trafficShare: number;         // share of new traffic cars that use a custom model (when one is loaded)
	parkedShare: number;          // share of NPC parked cars that use a custom model
	lodDistance: number;          // metres: farther traffic / parked copies use the LOD
	lowMaterials: string;         // 'auto' (Lambert on the low preset) | 'keep'
}

const num = (v: any, d: number): number => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v !== '' && isFinite(+v) ? +v : d));
const vec3 = (v: any, d: number[]): number[] =>
{
	if (v instanceof Array && v.length >= 3) return [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])];
	if (typeof v === 'number' && isFinite(v)) return [v, v, v];
	return d.slice(0);
};

let warned: { [k: string]: boolean } = {};
export function warnOnce(key: string, ...args: any[]): void
{
	if (warned[key]) return;
	warned[key] = true;
	try { console.warn.apply(console, ['[Realism] vehicles:'].concat(args)); } catch (e) { /* no console */ }
}
export function resetWarnings(): void { warned = {}; }

function joinPath(folder: string, file: string): string
{
	if (!file) return '';
	if (/^(https?:|data:|blob:|\/)/.test(file) || /^build\//.test(file)) return file;
	let f = folder || '';
	if (f && f.charAt(f.length - 1) !== '/') f += '/';
	return f + file.replace(/^\.\//, '');
}

/** One def from a REALISM_VEHICLES entry or a legacy vehicles.types entry. Returns null when unusable (warns once). */
export function normalizeDef(id: string, raw: any, folder: string, source: string): CustomVehicleDef
{
	if (!raw || typeof raw !== 'object') { warnOnce('bad:' + id, 'entry "' + id + '" is not an object, skipped'); return null; }
	const legacy = source === 'vehicles.types';
	const file = String(raw.file || raw.model || '');
	// [v56] an empty slot (file: '') is skipped silently: fill in the path and it loads
	if (!file) { if (!legacy && raw.file === undefined && raw.model === undefined) warnOnce('nofile:' + id, 'entry "' + id + '" has no file, skipped'); return null; }
	const base = String(raw.base || 'car');
	if (base !== 'car') { warnOnce('base:' + id, 'entry "' + id + '": base "' + base + '" is not supported for custom bodies (only car), skipped'); return null; }
	const scaleAuto = raw.scale === undefined || raw.scale === null || raw.scale === 'auto';
	// legacy vehicles.types models keep their old meaning (raw model * scale / rotation / offset) unless fit: 'auto'
	const fit: 'auto' | 'none' = raw.fit === 'none' || raw.fit === false ? 'none' : (raw.fit === 'auto' || raw.fit === true ? 'auto' : (legacy ? 'none' : 'auto'));
	const scale = scaleAuto ? 1 : (raw.scale instanceof Array ? num(raw.scale[0], 1) : num(raw.scale, 1));
	const w = raw.wheels && typeof raw.wheels === 'object' ? raw.wheels : {};
	const names = w.names && typeof w.names === 'object' ? w.names : {};
	const sp = raw.spawn && typeof raw.spawn === 'object' ? raw.spawn : {};
	let preset = raw.physicsPreset ? String(raw.physicsPreset) : '';
	if (preset && PHYSICS_PRESETS.indexOf(preset) < 0) { warnOnce('preset:' + id, 'entry "' + id + '": physicsPreset "' + preset + '" unknown, using the box car\'s'); preset = ''; }
	return {
		id: id,
		name: String(raw.name || id),
		file: file,
		path: legacy ? file : joinPath(folder, file),
		base: 'car',
		fit: fit,
		scale: scale > 0 ? scale : 1,
		rotation: vec3(raw.rotation, [0, 0, 0]),
		offset: vec3(raw.offset, [0, 0, 0]),
		keepBaseWheels: legacy ? raw.keepBaseWheels !== false : raw.keepBaseWheels === true,
		hideBaseBody: raw.hideBaseBody !== false,
		wheels: {
			autoDetect: w.autoDetect !== false,
			names: { fl: names.fl ? String(names.fl) : undefined, fr: names.fr ? String(names.fr) : undefined, rl: names.rl ? String(names.rl) : undefined, rr: names.rr ? String(names.rr) : undefined },
			radius: Math.max(0, num(w.radius, 0)),
			offsetY: num(w.offsetY, 0),
		},
		seatOffset: vec3(raw.seatOffset, [0, 0, 0]),
		cameraDistance: Math.max(0, num(raw.cameraDistance, 0)),
		colorable: raw.colorable !== false,
		paintMaterial: raw.paintMaterial ? String(raw.paintMaterial) : '',
		hideMeshes: raw.hideMeshes instanceof Array ? raw.hideMeshes.map((x: any) => String(x).toLowerCase()) : [],
		physicsPreset: preset,
		mass: Math.max(0, num(raw.mass, 0)),
		handling: raw.handling && typeof raw.handling === 'object' && !(raw.handling instanceof Array) ? raw.handling : null,
		spawn: {
			dealer: legacy ? sp.dealer !== false : sp.dealer !== false,
			traffic: legacy ? sp.traffic === true : sp.traffic !== false,
			parked: legacy ? sp.parked === true : sp.parked !== false,
			weight: Math.max(0, num(sp.weight, 1)),
			price: Math.max(0, num(sp.price !== undefined ? sp.price : raw.price, 35000)),
		},
		enabled: raw.enabled !== false,
		source: source,
		status: raw.enabled === false ? 'disabled' : 'new',
	};
}

/** Reads window.REALISM_VEHICLES (rv) and the legacy vehicles.types; the new file wins on the same id. */
export function normalizeVehicles(rv: any, legacyTypes: any): { defs: { [id: string]: CustomVehicleDef }; settings: VehiclesSettings; order: string[] }
{
	const settings: VehiclesSettings = { folder: 'build/assets/vehicles/', maxCustomTraffic: 4, trafficShare: 0.3, parkedShare: 0.25, lodDistance: 45, lowMaterials: 'auto' };
	const defs: { [id: string]: CustomVehicleDef } = {};
	const order: string[] = [];
	try
	{
		if (legacyTypes && typeof legacyTypes === 'object')
		{
			for (const id in legacyTypes)
			{
				if (!legacyTypes.hasOwnProperty(id)) continue;
				const t = legacyTypes[id];
				if (!t || t.realismCustom || t.sketchbookFormat !== false || !t.model || String(t.base || 'car') !== 'car') continue;   // heli / airplane bodies keep the old overlay   // only "any .glb on the stock car" entries
				const d = normalizeDef(id, t, '', 'vehicles.types');
				if (d) { defs[id] = d; order.push(id); }
			}
		}
		if (rv && typeof rv === 'object')
		{
			if (typeof rv.folder === 'string') settings.folder = rv.folder;
			settings.maxCustomTraffic = Math.max(0, Math.min(12, Math.round(num(rv.maxCustomTraffic, settings.maxCustomTraffic))));
			settings.trafficShare = Math.max(0, Math.min(1, num(rv.trafficShare, settings.trafficShare)));
			settings.parkedShare = Math.max(0, Math.min(1, num(rv.parkedShare, settings.parkedShare)));
			settings.lodDistance = Math.max(10, num(rv.lodDistance, settings.lodDistance));
			if (rv.lowMaterials === 'keep') settings.lowMaterials = 'keep';
			const list = rv.vehicles && typeof rv.vehicles === 'object' ? rv.vehicles : {};
			for (const id in list)
			{
				if (!list.hasOwnProperty(id)) continue;
				const d = normalizeDef(id, list[id], settings.folder, 'realism-vehicles.js');
				if (!d) continue;
				if (!defs[id]) order.push(id);
				defs[id] = d;
			}
		}
		else if (rv !== undefined && rv !== null) warnOnce('rvtype', 'window.REALISM_VEHICLES is not an object, ignored');
	}
	catch (e) { warnOnce('parse', 'could not read the vehicle config', e); }
	return { defs: defs, settings: settings, order: order };
}

/** The vehicles.types entry the rest of the game (VehicleSpawnPoint, dealer, owned cars, scenarios) reads. */
export function typeEntryFor(def: CustomVehicleDef): any
{
	return {
		base: 'car', sketchbookFormat: false, model: def.path, keepBaseWheels: def.keepBaseWheels,
		name: def.name, price: def.spawn.price, realismCustom: def,
		dealer: def.spawn.dealer, enabled: def.enabled,
	};
}

// ---------------------------------------------------------------------------
// stock car reference
// ---------------------------------------------------------------------------

export interface StockRef
{
	length: number; width: number; height: number;
	cx: number; cz: number;          // body centre (x, z)
	minY: number;                    // body bottom
	groundY: number;                 // bottom of the stock wheels (design pose)
	wheelR: number;
	wheels: { x: number; y: number; z: number; front: boolean; left: boolean }[];
}

export function measureStock(scene: THREE.Object3D, physRadius: number = 0.25): StockRef
{
	scene.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().getInverse(scene.matrixWorld);
	const box = new THREE.Box3(), tmp = new THREE.Box3(), m = new THREE.Matrix4();
	const wheels: StockRef['wheels'] = [];
	let wheelR = 0;
	const isWheelNode = (o: any): boolean => { let p = o; while (p && p !== scene) { if (p.userData && p.userData.data === 'wheel') return true; p = p.parent; } return false; };
	scene.traverse((o: any) =>
	{
		const ud = o.userData || {};
		if (ud.data === 'wheel')
		{
			const p = new THREE.Vector3().setFromMatrixPosition(m.multiplyMatrices(inv, o.matrixWorld));
			wheels.push({ x: p.x, y: p.y, z: p.z, front: p.z > 0, left: p.x > 0 });
		}
		if (!o.isMesh || !o.geometry || ud.data === 'collision' || ud.data === 'navmesh') return;
		if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
		tmp.copy(o.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
		if (isWheelNode(o)) { wheelR = Math.max(wheelR, (tmp.max.y - tmp.min.y) / 2); return; }
		box.union(tmp);
	});
	if (box.isEmpty()) box.set(new THREE.Vector3(-0.9, -0.3, -2.1), new THREE.Vector3(0.9, 1.1, 2.1));
	if (!wheelR) wheelR = physRadius;
	let ground = box.min.y;
	if (wheels.length) { ground = Infinity; for (const w of wheels) ground = Math.min(ground, w.y - wheelR); }
	return {
		length: box.max.z - box.min.z, width: box.max.x - box.min.x, height: box.max.y - ground,
		cx: (box.max.x + box.min.x) / 2, cz: (box.max.z + box.min.z) / 2, minY: box.min.y, groundY: ground,
		wheelR: wheelR, wheels: wheels,
	};
}

// ---------------------------------------------------------------------------
// template
// ---------------------------------------------------------------------------

export interface TplPart { geom: THREE.BufferGeometry; mat: THREE.Material; paint: boolean; tris: number; far?: THREE.BufferGeometry; farTris?: number; }

export interface VehicleTemplate
{
	id: string; path: string; def: CustomVehicleDef;
	matrix: THREE.Matrix4;           // model -> car frame (fit * manual)
	fitInfo: { up: string; forward: string; scale: number; length: number; guessed: string };
	wheelMode: 'model' | 'base' | 'none';   // model: the GLB's wheels spin / steer; base: stock wheels shown; none: no wheels drawn
	wheelHow: string;                // 'names' | 'auto-name' | 'auto-material' | 'position' | 'position-loose' | reason of the fallback
	wheels: { corner: string; centre: THREE.Vector3; radius: number; parts: TplPart[] }[];
	body: TplPart[];                 // live cars: merged body per material
	statics: TplPart[];              // traffic / parked: body + wheels per material (with .far LOD)
	baseWheelScale: number;          // keepBaseWheels: stock wheel scale
	bounds: THREE.Box3;              // car frame
	tris: number; farTris: number;
	buildMs: number;
	log: string;
}

const WHEEL_RX = /(^|[^a-z])(wheel|wheels|whl|tire|tires|tyre|tyres|rim|rims|reifen|rad|felge|hub)([^a-z]|$)|wheel|tire|tyre/;
const WHEEL_NOT = /steer|spare|arch|well|cover|house|lug|nut|bolt|caliper|brake|disc|fender|mud|guard|cap|logo|badge/;
// Sketchfab scenes often ship a ground plane / stand / cloth with the car: left out unless it is all there is
const SCENERY_RX = /(^|[^a-z])(ground|floor|plane|shadow|shadowplane|platform|stand|backdrop|turntable|fabric|cloth|podium|base_?plate)([^a-z]|$)/;
const FRONT_RX = /(^|[^a-z])(f|fl|fr|front|head|hood|bonnet|grill|grille|windshield|windscreen|vorn|vorne)([^a-z]|$)|front|headlight|headlamp|grill/;
const REAR_RX = /(^|[^a-z])(r|rl|rr|b|bl|br|rear|back|tail|trunk|boot|hinten)([^a-z]|$)|rear|taillight|taillamp|trunk|exhaust/;

interface MeshRec { mesh: THREE.Mesh; geom: THREE.BufferGeometry; mats: THREE.Material[]; groups: { start: number; count: number; mi: number }[]; world: THREE.Matrix4; names: string; box: THREE.Box3; corner: string; }

function namesOf(o: THREE.Object3D, root: THREE.Object3D): string
{
	const out: string[] = [];
	let p: THREE.Object3D = o, k = 0;
	while (p && p !== root && k < 3) { if (p.name) out.push(p.name.toLowerCase()); p = p.parent; k++; }
	return out.join(' / ');
}

function basis(axis: number, sign: number): THREE.Vector3
{
	const v = new THREE.Vector3();
	v.setComponent(axis, sign);
	return v;
}
const AX = ['x', 'y', 'z'];

/** Detects up / forward of a model (model space) from its vertices and names. */
function detectAxes(recs: MeshRec[], box: THREE.Box3, root: THREE.Object3D): { up: THREE.Vector3; fwd: THREE.Vector3; upName: string; fwdName: string; guessed: string }
{
	const ext = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z];
	const ctr = [(box.max.x + box.min.x) / 2, (box.max.y + box.min.y) / 2, (box.max.z + box.min.z) / 2];
	let lenAxis = 0;
	for (let a = 1; a < 3; a++) if (ext[a] > ext[lenAxis]) lenAxis = a;
	const cand = [0, 1, 2].filter((a) => a !== lenAxis);
	// sample vertices (world model space)
	const v = new THREE.Vector3();
	const samples: number[] = [];
	for (const r of recs)
	{
		const pos: any = r.geom.getAttribute('position');
		const step = Math.max(1, Math.floor(pos.count / 4000));
		for (let i = 0; i < pos.count; i += step) { v.fromBufferAttribute(pos, i).applyMatrix4(r.world); samples.push(v.x, v.y, v.z); }
	}
	const n = samples.length / 3;
	// mirror symmetry: the car's width axis has its vertex mean on the bbox centre; up does not
	const asym = (a: number): number => { let s = 0; for (let i = 0; i < n; i++) s += samples[i * 3 + a]; return n ? Math.abs(s / n - ctr[a]) / Math.max(1e-6, ext[a]) : 0; };
	const a0 = asym(cand[0]), a1 = asym(cand[1]);
	let up = a0 > a1 ? cand[0] : cand[1];
	const other = up === cand[0] ? cand[1] : cand[0];
	const upA = Math.max(a0, a1), otA = Math.min(a0, a1);
	if (other === 1 && otA >= upA * 0.5) up = 1;     // glTF is Y-up: keep Y unless the model clearly says otherwise
	const width = up === cand[0] ? cand[1] : cand[0];
	// up sign: the top slab (greenhouse / roof) is narrower than the bottom slab (body + wheels)
	const slabW = (lo: number, hi: number): number =>
	{
		let mn = Infinity, mx = -Infinity;
		for (let i = 0; i < n; i++)
		{
			const t = (samples[i * 3 + up] - box.min.getComponent(up)) / Math.max(1e-6, ext[up]);
			if (t < lo || t > hi) continue;
			const w = samples[i * 3 + width]; if (w < mn) mn = w; if (w > mx) mx = w;
		}
		return mx > mn ? mx - mn : 0;
	};
	const bottomW = slabW(0, 0.3), topW = slabW(0.7, 1);
	let upSign = 1;
	if (up !== 1 || topW > bottomW * 1.08) upSign = topW <= bottomW ? 1 : -1;
	// forward: names first (front / head / hood ... vs rear / tail / trunk ...), else the cabin sits toward the rear
	let fscore = 0, named = 0;
	const L = lenAxis;
	for (const r of recs)
	{
		const isF = FRONT_RX.test(r.names), isR = REAR_RX.test(r.names);
		if (isF === isR) continue;
		const c = r.box.getCenter(v).getComponent(L) - ctr[L];
		fscore += (isF ? 1 : -1) * Math.sign(c); named++;
	}
	let fwdSign = 1, guessed = '';
	if (named && fscore !== 0) { fwdSign = fscore > 0 ? 1 : -1; guessed = 'names'; }
	else
	{
		let s = 0, k = 0;
		for (let i = 0; i < n; i++)
		{
			const t = (samples[i * 3 + up] - box.min.getComponent(up)) / Math.max(1e-6, ext[up]);
			if ((upSign > 0 && t > 0.75) || (upSign < 0 && t < 0.25)) { s += samples[i * 3 + L] - ctr[L]; k++; }
		}
		const cabin = k ? s / k / Math.max(1e-6, ext[L]) : 0;
		if (Math.abs(cabin) > 0.02) { fwdSign = cabin > 0 ? -1 : 1; guessed = 'cabin'; }
		else { fwdSign = L === 2 ? 1 : 1; guessed = 'default'; }
	}
	return { up: basis(up, upSign), fwd: basis(L, fwdSign), upName: (upSign > 0 ? '+' : '-') + AX[up], fwdName: (fwdSign > 0 ? '+' : '-') + AX[L], guessed: guessed };
}

function triArea(geom: THREE.BufferGeometry, M: THREE.Matrix4, start: number, count: number): number
{
	const pos: any = geom.getAttribute('position'), idx = geom.index;
	const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
	let s = 0;
	const n = idx ? idx.count : pos.count;
	const end = Math.min(n, start + count);
	const step = Math.max(3, Math.floor((end - start) / 3 / 2000) * 3);
	for (let t = start; t + 2 < end; t += step)
	{
		const i0 = idx ? idx.getX(t) : t, i1 = idx ? idx.getX(t + 1) : t + 1, i2 = idx ? idx.getX(t + 2) : t + 2;
		a.fromBufferAttribute(pos, i0).applyMatrix4(M); b.fromBufferAttribute(pos, i1).applyMatrix4(M); c.fromBufferAttribute(pos, i2).applyMatrix4(M);
		s += b.sub(a).cross(c.sub(a)).length() / 2 * (step / 3);
	}
	return s;
}

/** Merges geometry pieces (each with its own matrix and index range) into one indexed geometry: position, normal, uv (+ color). */
export function mergePieces(pieces: { geom: THREE.BufferGeometry; M: THREE.Matrix4; start: number; count: number; recentre?: THREE.Vector3 }[], withColor: boolean): THREE.BufferGeometry
{
	let nv = 0, ni = 0;
	for (const p of pieces) { const idx = p.geom.index; const n = idx ? Math.min(idx.count, p.start + p.count) - p.start : Math.min(p.geom.getAttribute('position').count, p.start + p.count) - p.start; ni += Math.max(0, n); nv += p.geom.getAttribute('position').count; }
	const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), C = withColor ? new Float32Array(nv * 3) : null;
	const I = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
	let vo = 0, io = 0;
	const v = new THREE.Vector3(), nm = new THREE.Matrix3();
	for (const p of pieces)
	{
		const g = p.geom;
		const pos: any = g.getAttribute('position'), nor: any = g.getAttribute('normal'), uv: any = g.getAttribute('uv'), col: any = g.getAttribute('color');
		nm.getNormalMatrix(p.M);
		const rc = p.recentre;
		for (let i = 0; i < pos.count; i++)
		{
			v.fromBufferAttribute(pos, i).applyMatrix4(p.M);
			if (rc) v.sub(rc);
			P[(vo + i) * 3] = v.x; P[(vo + i) * 3 + 1] = v.y; P[(vo + i) * 3 + 2] = v.z;
			if (nor) { v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize(); N[(vo + i) * 3] = v.x; N[(vo + i) * 3 + 1] = v.y; N[(vo + i) * 3 + 2] = v.z; }
			if (uv) { U[(vo + i) * 2] = uv.getX(i); U[(vo + i) * 2 + 1] = uv.getY(i); }
			if (C) { if (col) { C[(vo + i) * 3] = col.getX(i); C[(vo + i) * 3 + 1] = col.getY(i); C[(vo + i) * 3 + 2] = col.getZ(i); } else { C[(vo + i) * 3] = C[(vo + i) * 3 + 1] = C[(vo + i) * 3 + 2] = 1; } }
		}
		const idx = g.index;
		const end = idx ? Math.min(idx.count, p.start + p.count) : Math.min(pos.count, p.start + p.count);
		// mirrored matrix (negative determinant) flips the winding: swap two corners
		const flip = p.M.determinant() < 0;
		for (let t = p.start; t + 2 < end; t += 3)
		{
			const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
			I[io++] = vo + a; I[io++] = vo + (flip ? c : b); I[io++] = vo + (flip ? b : c);
		}
		vo += pos.count;
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute('position', new THREE.BufferAttribute(P, 3));
	out.setAttribute('normal', new THREE.BufferAttribute(N, 3));
	out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
	if (C) out.setAttribute('color', new THREE.BufferAttribute(C, 3));
	out.setIndex(new THREE.BufferAttribute(io === I.length ? I : I.slice(0, io), 1));
	// pieces without normals: compute once
	if (pieces.some((p) => !p.geom.getAttribute('normal'))) out.computeVertexNormals();
	out.computeBoundingBox(); out.computeBoundingSphere();
	return out;
}

export interface TemplateOpts
{
	cheap?: (m: THREE.Material) => THREE.Material;   // low preset material swap (null = keep)
	lodGrid?: number;                                // far LOD grid (cells along the longest side)
	nearBudget?: number;                             // traffic near copies above this many triangles get a finer LOD
}

export function buildTemplate(def: CustomVehicleDef, scene: THREE.Object3D, stock: StockRef, opts?: TemplateOpts): VehicleTemplate
{
	const t0 = Date.now();
	opts = opts || {};
	const log: string[] = [];
	scene.updateMatrixWorld(true);
	const rootInv = new THREE.Matrix4().getInverse(scene.matrixWorld);
	// ---- meshes in model space (nested transforms, scales, skinned meshes in bind pose)
	const recs: MeshRec[] = [];
	const dropped: THREE.Object3D[] = [];
	const modelBox = new THREE.Box3();
	scene.traverse((o: any) =>
	{
		if (!o.isMesh || !o.geometry || !o.geometry.getAttribute || !o.geometry.getAttribute('position')) return;
		if (o.visible === false) return;
		let p: any = o, drop = false;
		while (p && p !== scene) { const nm = (p.name || '').toLowerCase(); if (nm && (def.hideMeshes.indexOf(nm) >= 0 || SCENERY_RX.test(nm))) { drop = true; break; } p = p.parent; }
		if (drop) { dropped.push(o); return; }
		const world = new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld);
		const mats: THREE.Material[] = o.material instanceof Array ? o.material : [o.material];
		const g: THREE.BufferGeometry = o.geometry;
		const groups = g.groups && g.groups.length && o.material instanceof Array
			? g.groups.map((gr: any) => ({ start: gr.start, count: gr.count, mi: gr.materialIndex || 0 }))
			: [{ start: 0, count: Infinity, mi: 0 }];
		if (!g.boundingBox) g.computeBoundingBox();
		const box = g.boundingBox.clone().applyMatrix4(world);
		modelBox.union(box);
		recs.push({ mesh: o, geom: g, mats: mats, groups: groups, world: world, names: namesOf(o, scene), box: box, corner: '' });
	});
	if (!recs.length) throw new Error('no meshes in ' + def.path);
	if (dropped.length) log.push('left out: ' + dropped.map((o) => o.name || '?').slice(0, 6).join(', '));
	// ---- fit
	const fit = new THREE.Matrix4();
	let fitInfo = { up: '+y', forward: '+z', scale: 1, length: 0, guessed: 'none' };
	if (def.fit === 'auto')
	{
		const ax = detectAxes(recs, modelBox, scene);
		const left = new THREE.Vector3().crossVectors(ax.up, ax.fwd);
		const R = new THREE.Matrix4().set(
			left.x, left.y, left.z, 0,
			ax.up.x, ax.up.y, ax.up.z, 0,
			ax.fwd.x, ax.fwd.y, ax.fwd.z, 0,
			0, 0, 0, 1);
		const rb = modelBox.clone().applyMatrix4(R);
		const len = rb.max.z - rb.min.z;
		const s = len > 1e-6 ? stock.length / len : 1;
		const S = new THREE.Matrix4().makeScale(s, s, s);
		const sb = rb.clone().applyMatrix4(S);
		const T = new THREE.Matrix4().makeTranslation(stock.cx - (sb.max.x + sb.min.x) / 2, stock.groundY - sb.min.y, stock.cz - (sb.max.z + sb.min.z) / 2);
		fit.multiplyMatrices(T, S).multiply(R);
		fitInfo = { up: ax.upName, forward: ax.fwdName, scale: s, length: len, guessed: ax.guessed };
		log.push('fit: up ' + ax.upName + ', forward ' + ax.fwdName + ' (' + ax.guessed + '), model length ' + len.toFixed(3) + ' -> ' + stock.length.toFixed(2) + ' m (x' + s.toPrecision(4) + ')');
	}
	else log.push('fit: none (raw model * scale / rotation / offset)');
	const manual = new THREE.Matrix4().compose(
		new THREE.Vector3(def.offset[0], def.offset[1], def.offset[2]),
		new THREE.Quaternion().setFromEuler(new THREE.Euler(def.rotation[0] * Math.PI / 180, def.rotation[1] * Math.PI / 180, def.rotation[2] * Math.PI / 180, 'XYZ')),
		new THREE.Vector3(def.scale, def.scale, def.scale));
	let matrix: THREE.Matrix4;
	if (def.fit === 'auto')
	{
		// manual rotation / scale about the fitted car's ground centre, then the offset
		const c = new THREE.Vector3(stock.cx, stock.groundY, stock.cz);
		const toC = new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z), back = new THREE.Matrix4().makeTranslation(c.x, c.y, c.z);
		matrix = new THREE.Matrix4().multiplyMatrices(back, manual).multiply(toC).multiply(fit);
	}
	else matrix = manual.clone();
	// boxes in car frame
	const bounds = new THREE.Box3();
	const carBox: THREE.Box3[] = [];
	for (const r of recs) { const b = r.geom.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(matrix, r.world)); carBox.push(b); bounds.union(b); }
	const bc = bounds.getCenter(new THREE.Vector3()), bs = bounds.getSize(new THREE.Vector3());
	// ---- wheels
	const corner = (b: THREE.Box3): string => { const c = b.getCenter(new THREE.Vector3()); return (c.z >= bc.z ? 'f' : 'r') + (c.x >= bc.x ? 'l' : 'r'); };
	let how = '';
	let wheelIdx: { [corner: string]: number[] } = null;
	const names = def.wheels.names;
	const nameList = [names.fl, names.fr, names.rl, names.rr];
	const byNames = nameList.some((x) => !!x);
	const tryGroups = (pick: (i: number) => boolean): { [corner: string]: number[] } =>
	{
		const g: { [corner: string]: number[] } = { fl: [], fr: [], rl: [], rr: [] };
		for (let i = 0; i < recs.length; i++) if (pick(i)) g[corner(carBox[i])].push(i);
		// keep the extreme axle per corner (6-wheel trucks: the middle wheels stay on the body)
		for (const k in g)
		{
			const list = g[k];
			if (list.length < 2) continue;
			let ext = -Infinity;
			for (const i of list) ext = Math.max(ext, Math.abs(carBox[i].getCenter(new THREE.Vector3()).z - bc.z));
			const dia = carBox[list[0]].max.y - carBox[list[0]].min.y;
			g[k] = list.filter((i) => Math.abs(carBox[i].getCenter(new THREE.Vector3()).z - bc.z) > ext - Math.max(0.6 * dia, 0.05 * bs.z));
		}
		return g;
	};
	const valid = (g: { [corner: string]: number[] }): string =>
	{
		if (!g) return 'none';
		for (const k of ['fl', 'fr', 'rl', 'rr']) if (!g[k] || !g[k].length) return 'no ' + k + ' wheel';
		const u = (k: string) => { const b = new THREE.Box3(); for (const i of g[k]) b.union(carBox[i]); return b; };
		const fl = u('fl'), rl = u('rl');
		const r = (fl.max.y - fl.min.y) / 2;
		if (r < 0.04 * bs.z || r > 0.3 * bs.z) return 'wheel size ' + r.toFixed(2) + ' m is implausible';
		if (fl.min.y > bounds.min.y + 0.35 * bs.y) return 'front wheels not at the bottom';
		if (Math.abs(fl.getCenter(new THREE.Vector3()).z - rl.getCenter(new THREE.Vector3()).z) < 0.3 * bs.z) return 'axles too close';
		for (const k of ['fl', 'fr', 'rl', 'rr']) for (const i of g[k]) if (carBox[i].getSize(new THREE.Vector3()).z > 0.45 * bs.z) return 'a wheel mesh spans the body';
		return '';
	};
	if (!def.keepBaseWheels)
	{
		if (byNames)
		{
			const want: { [k: string]: string } = { fl: (names.fl || '').toLowerCase(), fr: (names.fr || '').toLowerCase(), rl: (names.rl || '').toLowerCase(), rr: (names.rr || '').toLowerCase() };
			const g: { [corner: string]: number[] } = { fl: [], fr: [], rl: [], rr: [] };
			for (let i = 0; i < recs.length; i++)
			{
				let p: THREE.Object3D = recs[i].mesh;
				while (p && p !== scene)
				{
					const nm = (p.name || '').toLowerCase();
					let hit = '';
					for (const k in want) if (want[k] && nm === want[k]) hit = k;
					if (hit) { g[hit].push(i); break; }
					p = p.parent;
				}
			}
			const why = valid(g);
			if (!why) { wheelIdx = g; how = 'names'; }
			else log.push('wheels.names: ' + why);
		}
		// [v56.2] fully automatic: with no wheels.names given, detection always runs (autoDetect: false is
		// only honoured together with names). Order: node names -> material names -> position (strict,
		// then loose) -> the stock wheels scaled to the car.
		if (!wheelIdx && (def.wheels.autoDetect || !byNames))
		{
			const low = (i: number) => carBox[i].getCenter(new THREE.Vector3()).y < bounds.min.y + 0.5 * bs.y;
			const tries: { how: string; pick: (i: number) => boolean }[] = [
				{ how: 'auto-name', pick: (i) => WHEEL_RX.test(recs[i].names) && !WHEEL_NOT.test(recs[i].names.split(' / ')[0]) && low(i) },
				{ how: 'auto-material', pick: (i) =>
				{
					const mn = recs[i].mats.map((m: any) => ((m && m.name) || '').toLowerCase()).join(' / ');
					return !!mn && WHEEL_RX.test(mn) && !WHEEL_NOT.test(mn) && !WHEEL_NOT.test(recs[i].names.split(' / ')[0]) && low(i);
				} },
				{ how: 'position', pick: (i) =>
				{
					// the low, round, outboard pieces
					const b = carBox[i], sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
					if (sz.y < 0.12 * bs.y || sz.y > 0.65 * bs.y) return false;
					if (b.min.y > bounds.min.y + 0.12 * bs.y) return false;
					const ratio = sz.z / Math.max(1e-6, sz.y);
					if (ratio < 0.6 || ratio > 1.6) return false;
					if (sz.x > 0.45 * bs.x || Math.abs(c.x - bc.x) < 0.18 * bs.x) return false;
					return sz.z < 0.4 * bs.z;
				} },
				{ how: 'position-loose', pick: (i) =>
				{
					// rims / tyres split into thin pieces, or sitting a little inside the body
					const b = carBox[i], sz = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
					if (sz.y < 0.08 * bs.y || sz.y > 0.7 * bs.y) return false;
					if (b.min.y > bounds.min.y + 0.2 * bs.y) return false;
					if (c.y > bounds.min.y + 0.45 * bs.y) return false;
					const ratio = sz.z / Math.max(1e-6, sz.y);
					if (ratio < 0.5 || ratio > 2) return false;
					if (sz.x > 0.5 * bs.x || Math.abs(c.x - bc.x) < 0.12 * bs.x) return false;
					return sz.z < 0.42 * bs.z;
				} },
			];
			for (const t of tries)
			{
				let g: { [corner: string]: number[] } = null;
				try { g = tryGroups(t.pick); } catch (e) { g = null; }
				const why = valid(g);
				if (!why) { wheelIdx = g; how = t.how; break; }
				log.push(t.how + ': ' + why);
			}
		}
	}
	// ---- parts
	const cheap = opts.cheap || ((m: THREE.Material) => m);
	const wheelOf: { [i: number]: string } = {};
	if (wheelIdx) for (const k in wheelIdx) for (const i of wheelIdx[k]) wheelOf[i] = k;
	// paint material: the largest-area opaque body material (or by name)
	const area: { [uuid: string]: number } = {};
	const matByUuid: { [uuid: string]: THREE.Material } = {};
	for (let i = 0; i < recs.length; i++)
	{
		if (wheelOf[i]) continue;
		const r = recs[i], M = new THREE.Matrix4().multiplyMatrices(matrix, r.world);
		for (const gr of r.groups)
		{
			const m: any = r.mats[gr.mi] || r.mats[0];
			if (!m) continue;
			matByUuid[m.uuid] = m;
			if (m.transparent && m.opacity < 0.95) continue;
			area[m.uuid] = (area[m.uuid] || 0) + triArea(r.geom, M, gr.start, gr.count);
		}
	}
	let paintUuid = '';
	if (def.colorable)
	{
		if (def.paintMaterial) { for (const u in matByUuid) if ((matByUuid[u] as any).name === def.paintMaterial) paintUuid = u; }
		if (!paintUuid) { let best = 0; for (const u in area) if (area[u] > best) { best = area[u]; paintUuid = u; } }
	}
	type Piece = { geom: THREE.BufferGeometry; M: THREE.Matrix4; start: number; count: number; recentre?: THREE.Vector3 };
	const bodyBy: { [uuid: string]: Piece[] } = {}, staticBy: { [uuid: string]: Piece[] } = {};
	const wheelBy: { [corner: string]: { [uuid: string]: Piece[] } } = { fl: {}, fr: {}, rl: {}, rr: {} };
	const centres: { [corner: string]: THREE.Vector3 } = {};
	const radii: { [corner: string]: number } = {};
	if (wheelIdx) for (const k in wheelIdx)
	{
		const b = new THREE.Box3();
		for (const i of wheelIdx[k]) b.union(carBox[i]);
		centres[k] = b.getCenter(new THREE.Vector3());
		radii[k] = (b.max.y - b.min.y) / 2;
	}
	for (let i = 0; i < recs.length; i++)
	{
		const r = recs[i], M = new THREE.Matrix4().multiplyMatrices(matrix, r.world);
		for (const gr of r.groups)
		{
			const m: any = r.mats[gr.mi] || r.mats[0];
			if (!m) continue;
			matByUuid[m.uuid] = m;
			const piece = { geom: r.geom, M: M, start: gr.start, count: gr.count === Infinity ? 1e12 : gr.count };
			(staticBy[m.uuid] || (staticBy[m.uuid] = [])).push(piece);
			const k = wheelOf[i];
			if (k) (wheelBy[k][m.uuid] || (wheelBy[k][m.uuid] = [])).push({ geom: r.geom, M: M, start: piece.start, count: piece.count, recentre: centres[k] });
			else (bodyBy[m.uuid] || (bodyBy[m.uuid] = [])).push(piece);
		}
	}
	const mk = (by: { [uuid: string]: Piece[] }): TplPart[] =>
	{
		const out: TplPart[] = [];
		for (const u in by)
		{
			const m: any = matByUuid[u];
			const geom = mergePieces(by[u], !!(m && m.vertexColors));
			out.push({ geom: geom, mat: cheap(m), paint: u === paintUuid, tris: geom.index.count / 3 });
		}
		return out;
	};
	const body = mk(bodyBy);
	const statics = mk(staticBy);
	const wheels: VehicleTemplate['wheels'] = [];
	if (wheelIdx) for (const k of ['fl', 'fr', 'rl', 'rr'])
	{
		const c = centres[k].clone();
		c.y += def.wheels.offsetY;
		wheels.push({ corner: k, centre: c, radius: radii[k], parts: mk(wheelBy[k]) });
	}
	// LOD for traffic / parked copies: index-only decimation sharing the merged buffers
	let tris = 0, farTris = 0;
	const lodGrid = opts.lodGrid || 40;
	for (const p of statics)
	{
		tris += p.tris;
		let far: THREE.BufferGeometry = null, ft = p.tris;
		try
		{
			const lod = p.tris > 200 ? clusterLod(p.geom, lodGrid, 16, false) : null;
			if (lod && lod.tris > 0 && lod.tris < p.tris)
			{
				far = new THREE.BufferGeometry();
				for (const name in p.geom.attributes) far.setAttribute(name, (p.geom.attributes as any)[name]);
				far.setIndex(lod.index);
				far.boundingBox = p.geom.boundingBox; far.boundingSphere = p.geom.boundingSphere;
				ft = lod.tris;
			}
		}
		catch (e) { /* keep full */ }
		p.far = far || p.geom; p.farTris = ft; farTris += ft;
	}
	const wheelMode: VehicleTemplate['wheelMode'] = wheelIdx ? 'model' : 'base';
	if (!wheelIdx && !how) how = def.keepBaseWheels ? 'keepBaseWheels: true' : 'not detected';
	const meanR = wheelIdx ? (radii.fl + radii.fr + radii.rl + radii.rr) / 4 : 0;
	// keepBaseWheels: stock wheels sized to the model (radius from config, else the model's height vs the stock car)
	let bws = def.wheels.radius > 0 ? def.wheels.radius / stock.wheelR : (bs.y / Math.max(0.3, stock.height));
	bws = Math.max(0.8, Math.min(1.35, bws));
	log.push('wheels: ' + (wheelIdx ? 'model wheels (' + how + '), radius ' + meanR.toFixed(2) + ' m' : 'stock wheels shown x' + bws.toFixed(2) + ' (' + how + ')'));
	log.push('triangles: ' + tris + ' (LOD ' + farTris + '), body draw calls ' + body.length + ', wheels ' + wheels.reduce((n, w) => n + w.parts.length, 0));
	return {
		id: def.id, path: def.path, def: def, matrix: matrix, fitInfo: fitInfo,
		wheelMode: wheelMode, wheelHow: how, wheels: wheels, body: body, statics: statics,
		baseWheelScale: bws, bounds: bounds, tris: tris, farTris: farTris, buildMs: Date.now() - t0, log: log.join('; '),
	};
}

// ---------------------------------------------------------------------------
// live cars
// ---------------------------------------------------------------------------

export interface DressOpts
{
	setupMaterial?: (m: THREE.Material) => void;
	shadows?: boolean;
	log?: boolean;
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _qi = new THREE.Quaternion();

/** Shows template tpl on a stock Car: hides the stock body (and wheels unless used), adds the shared meshes. Idempotent. */
export function dressCar(car: any, tpl: VehicleTemplate, opts?: DressOpts): void
{
	opts = opts || {};
	undressCar(car);
	const def = tpl.def;
	const wheelObjs: THREE.Object3D[] = (car.wheels || []).map((w: any) => w.wheelObject);
	const underWheel = (o: THREE.Object3D): THREE.Object3D => { let p = o; while (p) { if (wheelObjs.indexOf(p) >= 0) return p; p = p.parent; } return null; };
	const hidden: THREE.Object3D[] = [];
	const showStockWheels = tpl.wheelMode === 'base';
	const hide = (o: any) =>
	{
		if (!o.isMesh || o.userData && (o.userData.realismCustomPart || o.userData.data === 'collision')) return;
		const w = underWheel(o);
		if (w ? !showStockWheels : !def.hideBaseBody) return;
		if (o.visible) { o.visible = false; hidden.push(o); }
	};
	car.traverse(hide);
	for (const w of wheelObjs) w.traverse(hide);              // attached to the scene once the car is in the world
	// body (shared geometry; the paint material is the car's own copy)
	const group = new THREE.Group();
	group.name = 'realismCustomBody_' + tpl.id;
	group.userData.realismCustomPart = true;
	const own: THREE.Material[] = [];
	const meshFor = (p: TplPart): THREE.Mesh =>
	{
		let m = p.mat;
		if (p.paint) { m = (m as any).clone(); (m as any).name = 'Car'; own.push(m); }
		if (opts.setupMaterial) { try { opts.setupMaterial(m); } catch (e) { /* no csm */ } }
		const mesh = new THREE.Mesh(p.geom, m);
		mesh.castShadow = opts.shadows !== false; mesh.receiveShadow = true;
		mesh.userData.realismCustomPart = true;
		mesh.matrixAutoUpdate = false;
		return mesh;
	};
	for (const p of tpl.body) group.add(meshFor(p));
	car.add(group);
	const pivots: THREE.Object3D[] = [];
	const corners: number[] = [];
	if (tpl.wheelMode === 'model')
	{
		// physics wheel i -> template corner by the side of its connection point
		const wis = car.rayCastVehicle ? car.rayCastVehicle.wheelInfos : [];
		for (let i = 0; i < wis.length; i++)
		{
			const c = wis[i].chassisConnectionPointLocal;
			const key = (c.z >= 0 ? 'f' : 'r') + (c.x >= 0 ? 'l' : 'r');
			let k = -1;
			for (let j = 0; j < tpl.wheels.length; j++) if (tpl.wheels[j].corner === key) k = j;
			corners.push(k);
			const pv = new THREE.Group();
			pv.name = 'realismCustomWheel_' + key;
			pv.userData.realismCustomPart = true;
			if (k >= 0) for (const p of tpl.wheels[k].parts) { const m = meshFor(p); m.matrixAutoUpdate = false; pv.add(m); }
			pv.position.copy(k >= 0 ? tpl.wheels[k].centre : _v.set(c.x, c.y - 0.2, c.z));
			car.add(pv);
			pivots.push(pv);
		}
	}
	else if (tpl.wheelMode === 'base' && tpl.baseWheelScale !== 1)
	{
		for (const w of wheelObjs) w.scale.setScalar(tpl.baseWheelScale);
	}
	// seats
	const seatMoved: THREE.Object3D[] = [];
	const so = def.seatOffset;
	if (so[0] || so[1] || so[2]) for (const s of car.seats || [])
	{
		const o = s.seatPointObject;
		if (o) { o.position.x += so[0]; o.position.y += so[1]; o.position.z += so[2]; seatMoved.push(o); }
	}
	const state = {
		tpl: tpl, group: group, pivots: pivots, corners: corners, hidden: hidden, own: own, seatMoved: seatMoved,
		design: (car.rayCastVehicle ? car.rayCastVehicle.wheelInfos : []).map((wi: any) => new THREE.Vector3(wi.chassisConnectionPointLocal.x, wi.chassisConnectionPointLocal.y - 0.2, wi.chassisConnectionPointLocal.z)),
		origUpdate: null as any, origFP: null as any,
	};
	car.realismCustom = state;
	car.realismCustomId = tpl.id;
	// wheels follow the physics wheels after every Vehicle.update (instance override, prototype untouched)
	if (pivots.length)
	{
		state.origUpdate = car.update;
		const orig = state.origUpdate;
		car.update = function(dt: number): void { orig.call(this, dt); syncCustomWheels(this); };
	}
	if (def.cameraDistance > 0 && typeof car.setFirstPersonView === 'function')
	{
		state.origFP = car.setFirstPersonView;
		const origFP = state.origFP;
		car.setFirstPersonView = function(value: boolean): void
		{
			origFP.call(this, value);
			try { if (!value && this.world && this.world.cameraOperator) this.world.cameraOperator.setRadius(def.cameraDistance, true); } catch (e) { /* no camera */ }
		};
	}
	if (opts.log) console.log('[Realism] vehicles: ' + tpl.id + ' dressed: ' + tpl.log);
}

/** Puts the stock look back (used before re-dressing and by reload()). */
export function undressCar(car: any): void
{
	const st = car && car.realismCustom;
	if (!st) return;
	for (const o of st.hidden) o.visible = true;
	if (st.group.parent) st.group.parent.remove(st.group);
	for (const p of st.pivots) if (p.parent) p.parent.remove(p);
	for (const w of car.wheels || []) w.wheelObject.scale.setScalar(1);
	const so = st.tpl.def.seatOffset;
	for (const o of st.seatMoved) { o.position.x -= so[0]; o.position.y -= so[1]; o.position.z -= so[2]; }
	if (st.origUpdate) car.update = st.origUpdate;
	if (st.origFP) car.setFirstPersonView = st.origFP;
	for (const m of st.own) { try { (m as any).dispose(); } catch (e) { /* ignore */ } }
	car.realismCustom = null;
	car.realismCustomId = undefined;
}

/** Wheel pivots = the physics wheels' pose relative to the chassis (spin + steering + suspension travel). No allocation. */
export function syncCustomWheels(car: any): void
{
	const st = car.realismCustom;
	if (!st || !st.pivots.length) return;
	_qi.copy(car.quaternion).inverse();
	for (let i = 0; i < st.pivots.length; i++)
	{
		const k = st.corners[i];
		const wo = car.wheels[i] ? car.wheels[i].wheelObject : null;
		if (!wo || k < 0) continue;
		const pv = st.pivots[i];
		// local pose of the physics wheel in the car frame
		_v.copy(wo.position).sub(car.position).applyQuaternion(_qi);
		_v.sub(st.design[i]);                         // suspension travel from the design pose
		pv.position.copy(st.tpl.wheels[k].centre).add(_v);
		_q.multiplyQuaternions(_qi, wo.quaternion);
		pv.quaternion.copy(_q);
		pv.updateMatrix();
	}
}

/** Physics preset / mass from the config. Same physics object as the box car; default = untouched. */
export function applyPhysicsConfig(car: any, def: CustomVehicleDef): void
{
	const ph = car.realismPhysics;
	if (def.physicsPreset && ph && typeof ph.setPreset === 'function') ph.setPreset(def.physicsPreset);
	car.realismHandling = def.handling || null;   // [AD] read by RealismDriveModel
	if (def.mass > 0 && car.collision)
	{
		car.collision.mass = def.mass;
		car.collision.updateMassProperties();
		try { if (ph && typeof (ph as any).setupWheels === 'function') (ph as any).setupWheels(); } catch (e) { /* keep */ }
	}
}

// ---------------------------------------------------------------------------
// instanced copies (traffic / parked)
// ---------------------------------------------------------------------------

export class CustomFleet
{
	public readonly tpl: VehicleTemplate;
	public near: THREE.InstancedMesh[] = [];
	public far: THREE.InstancedMesh[] = [];
	public count = 0; public nearCount = 0; public farCount = 0;
	public readonly cap: number;
	private lod2: number;

	constructor(parent: THREE.Object3D, tpl: VehicleTemplate, cap: number, lodDistance: number, setupMaterial?: (m: THREE.Material) => void, shadows?: boolean, name?: string)
	{
		this.tpl = tpl; this.cap = Math.max(1, cap);
		this.lod2 = lodDistance * lodDistance;
		for (const p of tpl.statics)
		{
			let m: any = (p.mat as any).clone();
			m.userData = Object.assign({}, m.userData || {}, { instancedCopy: true });
			if (setupMaterial) { try { setupMaterial(m); } catch (e) { /* no csm */ } }
			const a = new THREE.InstancedMesh(p.geom, m, this.cap);
			const b = new THREE.InstancedMesh(p.far || p.geom, m, this.cap);
			for (const im of [a, b])
			{
				im.count = 0; im.visible = false; im.frustumCulled = false;
				im.castShadow = !!shadows; im.receiveShadow = true;
				im.name = (name || 'customCars') + '_' + tpl.id;
				parent.add(im);
			}
			this.near.push(a); this.far.push(b);
		}
	}

	public begin(): void { this.count = this.nearCount = this.farCount = 0; }

	/** Adds one copy at matrix M; d2 = squared distance to the viewer (picks the LOD). Returns false when full. */
	public add(M: THREE.Matrix4, d2: number): boolean
	{
		if (this.count >= this.cap) return false;
		this.count++;
		const useFar = d2 > this.lod2;
		const list = useFar ? this.far : this.near;
		const i = useFar ? this.farCount++ : this.nearCount++;
		for (let k = 0; k < list.length; k++) list[k].setMatrixAt(i, M);
		return true;
	}

	/** Returns the draw calls used. */
	public commit(): number
	{
		let calls = 0;
		for (let k = 0; k < this.near.length; k++)
		{
			const a = this.near[k], b = this.far[k];
			a.count = this.nearCount; a.visible = this.nearCount > 0; if (a.visible) { a.instanceMatrix.needsUpdate = true; calls++; }
			b.count = this.farCount; b.visible = this.farCount > 0; if (b.visible) { b.instanceMatrix.needsUpdate = true; calls++; }
		}
		return calls;
	}

	public dispose(): void
	{
		for (const im of this.near.concat(this.far)) { if (im.parent) im.parent.remove(im); }
		for (const im of this.near) { try { (im.material as any).dispose(); } catch (e) { /* ignore */ } }
		this.near = []; this.far = [];
	}
}
