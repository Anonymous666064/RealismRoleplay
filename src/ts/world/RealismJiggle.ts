/*
 * RealismJiggle.ts  [J]
 * ---------------------
 * Soft-body secondary motion ("jiggle") for characters: the player, AI Characters, pedestrians (RealismNPCs
 * bodies) and remote players (realism-multiplayer.js). Regions: face (cheeks + jaw), belly, glutes, thighs
 * and calves. Subtle, damped, natural soft-tissue motion driven by how the body actually moves: walking,
 * running, landing, jumping, vehicle bumps, hits and ragdolls.
 *
 * How it works (approach (a): helper bones, no shaders):
 *  - Once per model, every skinned mesh gets small helper bones ("<parent>_jgl_<region>") parented to the
 *    bones that already carry that tissue (belly: Hips / Spine / Spine1, glute: Hips + UpLeg, thigh: UpLeg,
 *    calf: Leg, face: Head). A helper's bind inverse is T(-a) * inverse(parent), so at rest its skinning
 *    matrix is EXACTLY its parent's: moving weight from a parent to its helper changes nothing until the
 *    spring moves. Vertices near a region (ellipsoid falloff fitted to the model's own vertices, front / back
 *    half spaces) give a share f (<= 0.8) of their parent's weight to the helper; sums stay 1 (renormalised),
 *    max 4 influences (a tiny influence < 0.03 may be dropped to make room, otherwise that vertex is skipped).
 *  - The mesh geometry is copied first when it may be shared (player / remote models share the cached GLB),
 *    the new skinIndex / skinWeight are plain (non interleaved) attributes, the skeleton gets its own bone /
 *    inverse arrays and a new bone texture. Helper names keep the parent name, so the per-bone clothing
 *    colours (RealismClothing.regionOfBone, the NPC dress()) classify every vertex exactly as before.
 *  - One spring per region (a region may own several helper bones, all driven by the same world offset):
 *    translational spring (stiffness, damping ratio, mass, max offset, gravity sag when the body tilts) and
 *    a rotational spring driven by the parent's angular acceleration. The drive is the anchor point's own
 *    acceleration, measured from the final posed bones (after the mixer, B's ragdoll 8.6 and F's IK 8.7), so
 *    ragdoll bodies, IK poses, vehicle bumps and landings all feed it; Character.takeDamage adds an impulse.
 *    Implicit (backward Euler) integration on fixed substeps: unconditionally stable, dt clamped to 0.1 s.
 *  - LOD: full rate for the player and characters within `nearDistance` (15 m), every `farEvery` frame for
 *    15..`farDistance` (40 m), off beyond (relaxed to the rest pose), hard cap `maxCharacters` (12, player
 *    first), off-screen characters skipped. At most one model is prepared per frame.
 *
 * Config (realism-config.js, all optional):
 *   jiggle: { enabled: true, quality: 'auto' | 'off' | 'low' | 'high', maxCharacters: 12, nearDistance: 15,
 *             farDistance: 40, farEvery: 2,
 *             regions: { face, belly, glutes, thighs, calves } each { stiffness, damping, amount,
 *                        (optional) mass, maxOffset, gravity, rot, maxRot },
 *             bodyTypes: { male, female, femaleAthlete, boxman } each { face, belly, glutes, thighs, calves,
 *                        stiffness } multipliers }
 *   stiffness: spring constant per kg (N/m/kg; 500 ~ 3.6 Hz), damping: damping ratio (0..1), amount: how much
 *   the tissue lags the body (0 = off for that region), maxOffset: metres for a 1.8 m adult, rot: rotational
 *   gain, maxRot: radians. 'low' (auto on the low preset): belly + glutes only, 60 Hz substeps, 6 characters.
 * localStorage 'realism.jiggle.v1' = { quality: 'off' | 'low' | 'high' } (set by realismJiggle.setQuality).
 * API (world as any).realismJiggle = { register(root, opts?), unregister(root), impulse(entity, dir?, strength?),
 *   setQuality(q), quality(), setEnabled(on), settings, stats }
 */

import * as THREE from 'three';
import { findRig, Rig, normBoneName } from './RealismBoneIK';

// three r113's InterleavedBufferAttribute has no clone(): the GLBs use interleaved buffers, and the model's
// geometry is copied before re-weighting. Same guarded polyfill as sketchbook.ts / RealismNPCs.ts.
if ((THREE as any).InterleavedBufferAttribute && !(THREE as any).InterleavedBufferAttribute.prototype.clone)
{
	(THREE as any).InterleavedBufferAttribute.prototype.clone = function()
	{
		return new (THREE as any).InterleavedBufferAttribute(this.data, this.itemSize, this.offset, this.normalized);
	};
}

export const JIGGLE_KEY = 'realism.jiggle.v1';
export const REGION_KEYS = ['face', 'belly', 'glutes', 'thighs', 'calves'];
export const HELPER_TAG = '_jgl_';

export interface RegionParams
{
	stiffness: number;   // N/m per kg
	damping: number;     // damping ratio
	amount: number;      // drive gain (0 = region off)
	mass: number;        // kg (k_eff = stiffness / mass)
	maxOffset: number;   // metres (1.8 m adult)
	gravity: number;     // share of g that sags the tissue when the body tilts away from upright
	rot: number;         // rotational drive gain (times the parent's angular acceleration)
	maxRot: number;      // radians
}

export const REGION_DEFAULTS: { [k: string]: RegionParams } = {
	face:   { stiffness: 1600, damping: 0.5,  amount: 0.35, mass: 1, maxOffset: 0.004, gravity: 0.05, rot: 0.25, maxRot: 0.035 },
	belly:  { stiffness: 480,  damping: 0.32, amount: 0.6,  mass: 1, maxOffset: 0.016, gravity: 0.18, rot: 0.3,  maxRot: 0.05 },
	glutes: { stiffness: 540,  damping: 0.3,  amount: 0.65, mass: 1, maxOffset: 0.018, gravity: 0.15, rot: 0.35, maxRot: 0.06 },
	thighs: { stiffness: 900,  damping: 0.4,  amount: 0.45, mass: 1, maxOffset: 0.010, gravity: 0.08, rot: 0.2,  maxRot: 0.03 },
	calves: { stiffness: 1200, damping: 0.45, amount: 0.4,  mass: 1, maxOffset: 0.007, gravity: 0.06, rot: 0.15, maxRot: 0.025 },
};

/** Multipliers on amount per region (+ stiffness) per body type. */
export const BODY_TYPES: { [k: string]: any } = {
	male:          { face: 1,   belly: 1,    glutes: 0.75, thighs: 0.8,  calves: 0.9, stiffness: 1 },
	female:        { face: 1,   belly: 0.85, glutes: 1.15, thighs: 1.1,  calves: 0.9, stiffness: 0.95 },
	femaleAthlete: { face: 0.9, belly: 0.5,  glutes: 0.8,  thighs: 0.75, calves: 0.8, stiffness: 1.3 },
	boxman:        { face: 0.5, belly: 0.5,  glutes: 0.5,  thighs: 0.5,  calves: 0.5, stiffness: 1.2 },
};

export interface JiggleSettings
{
	enabled: boolean;
	quality: string;          // resolved: 'off' | 'low' | 'high'
	maxCharacters: number;
	nearDistance: number;
	farDistance: number;
	farEvery: number;
	substepHz: number;
	maxSubsteps: number;
	maxAccel: number;
	regions: { [k: string]: RegionParams };
	bodyTypes: { [k: string]: any };
	activeRegions: string[];
}

function num(v: any, d: number, a: number, b: number): number { return typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, v)) : d; }

function lsGetQ(): string
{
	try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(JIGGLE_KEY); const o = s ? JSON.parse(s) : null; return o && typeof o.quality === 'string' ? o.quality : null; }
	catch (e) { return null; }
}

/** Settings from realism-config.js `jiggle` (+ the localStorage quality) for a performance preset name. */
export function jiggleSettings(cfg: any, presetName: string, storedQuality?: string): JiggleSettings
{
	const raw: any = cfg && cfg.jiggle && typeof cfg.jiggle === 'object' ? cfg.jiggle : {};
	let q = String(storedQuality || raw.quality || 'auto');
	if (q === 'auto') q = presetName === 'low' ? 'low' : 'high';
	if (q !== 'off' && q !== 'low' && q !== 'high') q = 'high';
	const low = q === 'low';
	const regions: { [k: string]: RegionParams } = {};
	for (const k of REGION_KEYS)
	{
		const d: any = REGION_DEFAULTS[k], u: any = raw.regions && raw.regions[k] && typeof raw.regions[k] === 'object' ? raw.regions[k] : {};
		regions[k] = {
			stiffness: num(u.stiffness, d.stiffness, 20, 20000), damping: num(u.damping, d.damping, 0.02, 4), amount: num(u.amount, d.amount, 0, 3),
			mass: num(u.mass, d.mass, 0.05, 20), maxOffset: num(u.maxOffset, d.maxOffset, 0, 0.1), gravity: num(u.gravity, d.gravity, 0, 2),
			rot: num(u.rot, d.rot, 0, 5), maxRot: num(u.maxRot, d.maxRot, 0, 0.5),
		};
	}
	const bodyTypes: any = {};
	for (const k in BODY_TYPES) if (BODY_TYPES.hasOwnProperty(k)) bodyTypes[k] = Object.assign({}, BODY_TYPES[k], raw.bodyTypes && raw.bodyTypes[k] || {});
	if (raw.bodyTypes) for (const k in raw.bodyTypes) if (raw.bodyTypes.hasOwnProperty(k) && !bodyTypes[k]) bodyTypes[k] = Object.assign({}, BODY_TYPES.male, raw.bodyTypes[k]);
	const active = (low ? ['belly', 'glutes'] : REGION_KEYS).filter((k) => regions[k].amount > 0);
	return {
		enabled: raw.enabled !== false && q !== 'off',
		quality: q,
		maxCharacters: Math.round(num(raw.maxCharacters, low ? 6 : 12, 0, 32)),
		nearDistance: num(raw.nearDistance, low ? 10 : 15, 1, 100),
		farDistance: num(raw.farDistance, low ? 25 : 40, 1, 200),
		farEvery: Math.round(num(raw.farEvery, low ? 3 : 2, 1, 8)),
		substepHz: num(raw.substepHz, low ? 60 : 120, 30, 240),
		maxSubsteps: Math.round(num(raw.maxSubsteps, low ? 2 : 4, 1, 12)),
		maxAccel: num(raw.maxAccel, 60, 5, 500),
		regions: regions,
		bodyTypes: bodyTypes,
		activeRegions: active,
	};
}

// ------------------------------------------------------------------------------------------------ rig building

/** One region: a spring, its anchor (on the primary bone) and the helper bones it drives. */
export interface JiggleRegion
{
	key: string;                    // cfg key: face | belly | glutes | thighs | calves
	name: string;                   // e.g. glute.L, cheek.R, jaw
	primary: THREE.Object3D;        // bone whose motion drives the spring
	anchorLocal: THREE.Vector3;     // anchor in the primary bone's local space
	bindQ: THREE.Quaternion;        // primary bone's bind world rotation (bind-world frame)
	helpers: { bone: THREE.Object3D; parent: THREE.Object3D; rest: THREE.Vector3 }[];
	vertices: number;               // vertices that got a share
	// params (resolved per character)
	k: number; c: number; amount: number; maxOff: number; grav: number; rotK: number; rotC: number; rotGain: number; maxRot: number;
	// state (world space)
	x: THREE.Vector3; v: THREE.Vector3; th: THREE.Vector3; w: THREE.Vector3;
	prevA: THREE.Vector3; velS: THREE.Vector3; prevQ: THREE.Quaternion; omS: THREE.Vector3; hist: number;
	kick: THREE.Vector3;
}

export interface JiggleRig
{
	root: THREE.Object3D;
	meshes: any[];
	regions: JiggleRegion[];
	helpers: THREE.Object3D[];
	unit: number;                   // bind-world units per metre-equivalent of a 1.8 m adult (u)
	rested: boolean;
	acc: number;                    // accumulated dt (reduced rate LOD)
	stats: { vertices: number; changed: number; dropped: number; skipped: number; helpers: number; maxDropped: number };
}

export interface AttachOptions
{
	regions: string[];              // region keys to build
	ownGeometry?: boolean;          // the mesh geometry is already this model's own copy (NPC bodies)
	maxBones?: number;              // GPU bone limit (no float vertex textures); 0 = unlimited
	maxInfluence?: number;          // max share of a parent's weight a helper takes (0.8)
	maxDrop?: number;               // a vertex with 4 influences may drop its smallest one below this to make room (0.12)
}

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();

function isUnder(o: any, top: any): boolean { let p = o; while (p) { if (p === top) return true; p = p.parent; } return false; }

/** Skinned meshes of a model (not clothing accessories, not excluded ones). */
export function skinnedMeshes(root: THREE.Object3D): any[]
{
	const out: any[] = [];
	root.traverse((o: any) => { if (o.isSkinnedMesh && o.skeleton && o.geometry && !(o.userData && o.userData.rrNoJiggle)) out.push(o); });
	return out;
}

function readWeight(attr: any, i: number, k: number): number
{
	const v = k === 0 ? attr.getX(i) : k === 1 ? attr.getY(i) : k === 2 ? attr.getZ(i) : attr.getW(i);
	if (attr.normalized)
	{
		const arr = attr.array || (attr.data && attr.data.array);
		if (arr instanceof Uint8Array) return v / 255;
		if (arr instanceof Uint16Array) return v / 65535;
	}
	return v;
}
function readIndex(attr: any, i: number, k: number): number { return k === 0 ? attr.getX(i) : k === 1 ? attr.getY(i) : k === 2 ? attr.getZ(i) : attr.getW(i); }

/** Region shape in the bind-world frame: ellipsoid (centre, orthonormal axes, radii) times half space terms. */
interface Shape
{
	c: THREE.Vector3; ax: THREE.Vector3[]; r: number[];
	half: { o: THREE.Vector3; n: THREE.Vector3; a: number; b: number }[];   // smoothstep(a, b, (P - o).n)
	backBias?: { n: THREE.Vector3; base: number; span: number };            // base + (1 - base) * smoothstep(-span, span, (P - c).n)
}
interface RegionDef { key: string; name: string; primary: THREE.Object3D; sources: THREE.Object3D[]; shape: Shape; }

function smooth(a: number, b: number, x: number): number { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

function shapeWeight(sh: Shape, P: THREE.Vector3): number
{
	_v.copy(P).sub(sh.c);
	let q = 0;
	for (let i = 0; i < 3; i++) { const d = _v.dot(sh.ax[i]) / sh.r[i]; q += d * d; }
	if (q >= 1) return 0;
	let f = (1 - q) * (1 - q);
	for (const h of sh.half) { f *= smooth(h.a, h.b, _v2.copy(P).sub(h.o).dot(h.n)); if (f <= 0) return 0; }
	if (sh.backBias) f *= sh.backBias.base + (1 - sh.backBias.base) * smooth(-sh.backBias.span, sh.backBias.span, _v.dot(sh.backBias.n));
	return f;
}

/** Bind-world matrix of a bone (inverse of its bone inverse) from the first skeleton that has it. */
function bindWorld(meshes: any[], bone: any, out: THREE.Matrix4): boolean
{
	for (const m of meshes)
	{
		const i = m.skeleton.bones.indexOf(bone);
		if (i >= 0 && m.skeleton.boneInverses[i]) { out.getInverse(m.skeleton.boneInverses[i]); return true; }
	}
	return false;
}

/** Vertices (bind world) with their weight on a set of bones; the callback sees each. */
function eachVertex(meshes: any[], cb: (P: THREE.Vector3, wOn: (bones: any[]) => number) => void): void
{
	const P = new THREE.Vector3();
	for (const m of meshes)
	{
		const g = m.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
		if (!pos || !si || !sw) continue;
		const bones = m.skeleton.bones;
		for (let i = 0; i < pos.count; i++)
		{
			P.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m.bindMatrix);
			cb(P, (list: any[]) => { let w = 0; for (let k = 0; k < 4; k++) { const b = bones[readIndex(si, i, k)]; if (list.indexOf(b) >= 0) w += readWeight(sw, i, k); } return w; });
		}
	}
}

/** The regions for this rig in the bind-world frame (null when the rig lacks the needed bones). */
function defineRegions(rig: Rig, meshes: any[], keys: string[]): { defs: RegionDef[]; unit: number }
{
	const bp = (b: any, out: THREE.Vector3): THREE.Vector3 => { if (!b || !bindWorld(meshes, b, _m)) return null; return out.setFromMatrixPosition(_m); };
	const hips = bp(rig.hips, new THREE.Vector3()), head = bp(rig.head, new THREE.Vector3());
	const fL = bp(rig.footL || rig.shinL, new THREE.Vector3()), fR = bp(rig.footR || rig.shinR, new THREE.Vector3());
	if (!hips) return { defs: [], unit: 1 };
	const footY = Math.min(fL ? fL.y : hips.y * 0.08, fR ? fR.y : hips.y * 0.08);
	const span = head ? head.y - footY : (hips.y - footY) * 1.6;
	const u = span > 1e-6 ? span / 1.52 : 1;
	const up = new THREE.Vector3(0, 1, 0);
	// forward: from the foot to the toe when the rig has toes, else +Z (Sketchbook / Mixamo face +Z)
	const fwd = new THREE.Vector3(0, 0, 1);
	let toe: any = null;
	if (rig.footL) for (const c of rig.footL.children) if ((c as any).isBone && /toe/i.test(c.name)) toe = c;
	const tp = toe ? bp(toe, new THREE.Vector3()) : null, fp = rig.footL ? bp(rig.footL, new THREE.Vector3()) : null;
	if (tp && fp) { const d = tp.clone().sub(fp); d.y = 0; if (d.lengthSq() > 1e-10) fwd.copy(d.normalize()); }
	// left: towards the left thigh
	const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
	const tL = bp(rig.thighL, new THREE.Vector3());
	if (tL && tL.clone().sub(hips).dot(left) < 0) left.negate();
	const back = fwd.clone().negate();
	const defs: RegionDef[] = [];
	const has = (k: string) => keys.indexOf(k) >= 0;
	const pick = (list: any[]) => list.filter((b) => !!b).filter((b, i, a) => a.indexOf(b) === i);

	// extreme of vertices (bind world) along dir, among vertices weighted >= minW to `bones` in a filter
	const extreme = (bones: any[], dir: THREE.Vector3, filter: (P: THREE.Vector3) => boolean, minW: number): number =>
	{
		let best = -1e9;
		eachVertex(meshes, (P, wOn) => { if (!filter(P)) return; if (wOn(bones) < minW) return; const d = P.dot(dir); if (d > best) best = d; });
		return best;
	};

	if (has('belly') && (rig.spine || rig.hips))
	{
		let spine1: any = null;
		if (rig.spine) for (const c of rig.spine.children) if ((c as any).isBone && /spine/i.test(c.name)) spine1 = c;
		const src = pick([rig.hips, rig.spine, spine1, rig.chest]);
		const y0 = hips.y + 0.02 * u, y1 = hips.y + 0.24 * u;
		let front = extreme(src, fwd, (P) => P.y > y0 && P.y < y1 && Math.abs(P.clone().sub(hips).dot(left)) < 0.12 * u, 0.3);
		if (front < -1e8) front = hips.dot(fwd) + 0.12 * u;
		const c = hips.clone().addScaledVector(up, 0.11 * u);
		c.addScaledVector(fwd, front - c.dot(fwd) - 0.05 * u);
		defs.push({ key: 'belly', name: 'belly', primary: rig.spine || rig.hips, sources: src, shape: {
			c: c, ax: [left, up, fwd], r: [0.15 * u, 0.13 * u, 0.1 * u],
			half: [{ o: hips, n: fwd, a: 0.0 * u, b: 0.05 * u }],
		} });
	}
	if (has('glutes') && rig.hips)
	{
		for (const s of [1, -1])
		{
			const thigh = s > 0 ? rig.thighL : rig.thighR;
			const side = left.clone().multiplyScalar(s);
			const src = pick([rig.hips, thigh]);
			const y0 = hips.y - 0.2 * u, y1 = hips.y + 0.02 * u;
			let rear = extreme(src, back, (P) => P.y > y0 && P.y < y1 && P.clone().sub(hips).dot(side) > 0.02 * u, 0.3);
			if (rear < -1e8) rear = hips.dot(back) + 0.1 * u;
			const c = hips.clone().addScaledVector(side, 0.085 * u).addScaledVector(up, -0.08 * u);
			c.addScaledVector(back, rear - c.dot(back) - 0.05 * u);
			defs.push({ key: 'glutes', name: 'glute.' + (s > 0 ? 'L' : 'R'), primary: rig.hips, sources: src, shape: {
				c: c, ax: [left, up, fwd], r: [0.1 * u, 0.12 * u, 0.1 * u],
				half: [{ o: hips, n: back, a: -0.01 * u, b: 0.04 * u }, { o: hips, n: side, a: -0.01 * u, b: 0.025 * u }],
			} });
		}
	}
	for (const s of [1, -1])
	{
		const L = s > 0 ? 'L' : 'R';
		const thigh = s > 0 ? rig.thighL : rig.thighR, shin = s > 0 ? rig.shinL : rig.shinR, foot = s > 0 ? rig.footL : rig.footR;
		const A = bp(thigh, new THREE.Vector3()), B = bp(shin, new THREE.Vector3()), F = bp(foot, new THREE.Vector3());
		if (has('thighs') && A && B)
		{
			const along = B.clone().sub(A).normalize();
			const lat = new THREE.Vector3().crossVectors(along, fwd).normalize();
			const f2 = new THREE.Vector3().crossVectors(lat, along).normalize();
			const c = A.clone().lerp(B, 0.42).addScaledVector(back, 0.015 * u);
			defs.push({ key: 'thighs', name: 'thigh.' + L, primary: thigh, sources: [thigh], shape: {
				c: c, ax: [lat, along, f2], r: [0.12 * u, 0.2 * u, 0.12 * u], half: [],
				backBias: { n: f2.clone().negate(), base: 0.55, span: 0.05 * u },
			} });
		}
		if (has('calves') && B && F)
		{
			const along = F.clone().sub(B).normalize();
			const lat = new THREE.Vector3().crossVectors(along, fwd).normalize();
			const f2 = new THREE.Vector3().crossVectors(lat, along).normalize();
			const c = B.clone().lerp(F, 0.3).addScaledVector(f2, -0.035 * u);
			defs.push({ key: 'calves', name: 'calf.' + L, primary: shin, sources: [shin], shape: {
				c: c, ax: [lat, along, f2], r: [0.08 * u, 0.15 * u, 0.08 * u],
				half: [{ o: B.clone().lerp(F, 0.3), n: f2.clone().negate(), a: -0.02 * u, b: 0.03 * u }],
			} });
		}
	}
	if (has('face') && rig.head && head)
	{
		// face box from the head's own vertices: front, chin (lowest head vertex near the front), top
		let front = -1e9, minY = 1e9, maxY = -1e9;
		eachVertex(meshes, (P, wOn) =>
		{
			if (wOn([rig.head]) < 0.5) return;
			if (Math.abs(P.clone().sub(head).dot(left)) > 0.12 * u) return;
			const d = P.dot(fwd); if (d > front) front = d;
			if (P.y < minY) minY = P.y; if (P.y > maxY) maxY = P.y;
		});
		if (front < -1e8) { front = head.dot(fwd) + 0.1 * u; minY = head.y - 0.03 * u; maxY = head.y + 0.2 * u; }
		const H = Math.max(0.1 * u, maxY - minY);
		for (const s of [1, -1])
		{
			const c = head.clone(); c.y = minY + 0.4 * H;
			c.addScaledVector(fwd, front - c.dot(fwd) - 0.035 * u);
			c.addScaledVector(left, s * 0.045 * u - c.clone().sub(head).dot(left));
			defs.push({ key: 'face', name: 'cheek.' + (s > 0 ? 'L' : 'R'), primary: rig.head, sources: [rig.head], shape: {
				c: c, ax: [left, up, fwd], r: [0.04 * u, 0.04 * u, 0.04 * u],
				half: [{ o: c, n: fwd, a: -0.03 * u, b: 0.0 }],
			} });
		}
		const j = head.clone(); j.y = minY + 0.12 * H;
		j.addScaledVector(fwd, front - j.dot(fwd) - 0.035 * u);
		defs.push({ key: 'face', name: 'jaw', primary: rig.head, sources: [rig.head], shape: {
			c: j, ax: [left, up, fwd], r: [0.055 * u, 0.045 * u, 0.055 * u],
			half: [{ o: j, n: fwd, a: -0.045 * u, b: -0.01 * u }],
		} });
	}
	return { defs: defs, unit: u };
}

/** Helper bone name for a region and its parent: keeps the parent's name so name based lookups classify alike. */
export function helperName(parentName: string, region: string): string { return String(parentName) + HELPER_TAG + region; }
export function isHelper(o: any): boolean { return !!(o && typeof o.name === 'string' && o.name.indexOf(HELPER_TAG) >= 0); }

function newRegion(def: RegionDef, anchorLocal: THREE.Vector3, bindQ: THREE.Quaternion): JiggleRegion
{
	return {
		key: def.key, name: def.name, primary: def.primary, anchorLocal: anchorLocal, bindQ: bindQ, helpers: [], vertices: 0,
		k: 500, c: 10, amount: 0.5, maxOff: 0.01, grav: 0, rotK: 500, rotC: 10, rotGain: 0, maxRot: 0.03,
		x: new THREE.Vector3(), v: new THREE.Vector3(), th: new THREE.Vector3(), w: new THREE.Vector3(),
		prevA: new THREE.Vector3(), velS: new THREE.Vector3(), prevQ: new THREE.Quaternion(), omS: new THREE.Vector3(), hist: 0,
		kick: new THREE.Vector3(),
	};
}

/**
 * Builds the helper bones and re-weights the skinned meshes of `root` (a Character, an NPC model, a remote player
 * model). Returns null when the rig lacks hips or nothing could be built. Lossless at rest (see the header).
 */
export function attachJiggle(root: THREE.Object3D, opts: AttachOptions): JiggleRig
{
	const meshes = skinnedMeshes(root);
	if (!meshes.length) return null;
	root.updateMatrixWorld(true);
	const rig = findRig(root);
	if (!rig || !rig.hips) return null;
	const maxInf = opts.maxInfluence !== undefined ? opts.maxInfluence : 0.8;
	const maxDrop = opts.maxDrop !== undefined ? opts.maxDrop : 0.12;
	const stats = { vertices: 0, changed: 0, dropped: 0, skipped: 0, helpers: 0, maxDropped: 0 };

	// a model that already has helpers (cloned from a prepared model): adopt them, geometry is prepared too
	const existing: any[] = [];
	root.traverse((o: any) => { if ((o.isBone || o.type === 'Bone') && isHelper(o)) existing.push(o); });
	const { defs, unit } = defineRegions(rig, meshes, opts.regions);
	if (!defs.length) return null;
	const regions: JiggleRegion[] = [];
	const helpers: THREE.Object3D[] = [];

	const bindPrimary = (def: RegionDef): JiggleRegion =>
	{
		if (!bindWorld(meshes, def.primary, _m)) return null;
		const bq = new THREE.Quaternion(); _m.decompose(_v3, bq, _s);
		const inv = new THREE.Matrix4().getInverse(_m);
		const anchor = def.shape.c.clone().applyMatrix4(inv);
		return newRegion(def, anchor, bq);
	};

	if (existing.length)
	{
		for (const def of defs)
		{
			const reg = bindPrimary(def);
			if (!reg) continue;
			for (const h of existing)
			{
				if (h.name.slice(h.name.indexOf(HELPER_TAG) + HELPER_TAG.length) !== def.name) continue;
				reg.helpers.push({ bone: h, parent: h.parent, rest: h.position.clone() });
				helpers.push(h);
			}
			if (reg.helpers.length) regions.push(reg);
		}
		stats.helpers = helpers.length;
		return regions.length ? { root, meshes, regions, helpers, unit, rested: true, acc: 0, stats } : null;
	}

	// own geometry copies (the cached GLB geometry is shared by every clone)
	if (!opts.ownGeometry) for (const m of meshes) m.geometry = m.geometry.clone();

	// bone budget without float vertex textures
	const helperCount = defs.reduce((n, d) => n + d.sources.length, 0);
	if (opts.maxBones && opts.maxBones > 0) for (const m of meshes) if (m.skeleton.bones.length + helperCount > opts.maxBones) return null;

	// helper bones (one per region per source bone), anchors in the parent's bind local frame
	const helperOf: { reg: JiggleRegion; def: RegionDef; bones: any[] }[] = [];
	for (const def of defs)
	{
		const reg = bindPrimary(def);
		if (!reg) continue;
		const hb: any[] = [];
		for (const src of def.sources)
		{
			if (!bindWorld(meshes, src, _m)) { hb.push(null); continue; }
			const a = def.shape.c.clone().applyMatrix4(_m2.getInverse(_m));
			const b: any = new THREE.Bone();
			b.name = helperName(src.name, def.name);
			b.position.copy(a);
			b.userData.rrJiggle = true;
			src.add(b);
			reg.helpers.push({ bone: b, parent: src, rest: a.clone() });
			helpers.push(b);
			hb.push(b);
		}
		regions.push(reg);
		helperOf.push({ reg, def, bones: hb });
	}
	stats.helpers = helpers.length;

	// skeletons: own arrays, helper bones + inverses T(-a) * inverse(parent), new bone texture
	for (const m of meshes)
	{
		const sk = m.skeleton;
		sk.bones = sk.bones.slice(0);
		sk.boneInverses = sk.boneInverses.slice(0);
		for (const h of helperOf) for (let i = 0; i < h.def.sources.length; i++)
		{
			const b = h.bones[i];
			if (!b || sk.bones.indexOf(b) >= 0) continue;
			const pi = sk.bones.indexOf(h.def.sources[i]);
			if (pi < 0) continue;
			const inv = new THREE.Matrix4().makeTranslation(-b.position.x, -b.position.y, -b.position.z).multiply(sk.boneInverses[pi]);
			sk.bones.push(b); sk.boneInverses.push(inv);
		}
		sk.boneMatrices = new Float32Array(sk.bones.length * 16);
		if (sk.boneTexture) { try { sk.boneTexture.dispose(); } catch (e) { /* ignore */ } sk.boneTexture = undefined; sk.boneTextureSize = 0; }
		const mats: any[] = m.material instanceof Array ? m.material : [m.material];
		for (const mt of mats) if (mt) mt.needsUpdate = true;
	}

	// re-weight: each vertex gives a share f of a source bone's weight to that source's helper (best region per source)
	const P = new THREE.Vector3();
	const ent = { b: new Int32Array(8), w: new Float32Array(8) };
	for (const m of meshes)
	{
		const sk = m.skeleton, g = m.geometry;
		const pos = g.getAttribute('position'), si0 = g.getAttribute('skinIndex'), sw0 = g.getAttribute('skinWeight');
		if (!pos || !si0 || !sw0) continue;
		const n = pos.count;
		const SI = new Uint16Array(n * 4), SW = new Float32Array(n * 4);
		// per region: helper index in THIS skeleton for each source bone index
		const regHelp = helperOf.map((h) => h.def.sources.map((s, i) => ({ src: sk.bones.indexOf(s), hlp: h.bones[i] ? sk.bones.indexOf(h.bones[i]) : -1 })));
		const regF = new Float32Array(helperOf.length);
		// bind-pose bone heads: a dropped influence moves to its nearest remaining original bone (parent/child first)
		const heads = sk.boneInverses.map((bi: any) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().getInverse(bi)));
		const isHelper = sk.bones.map((b: any) => !!(b.userData && b.userData.rrJiggle));
		for (let i = 0; i < n; i++)
		{
			let cnt = 0, sum0 = 0;
			for (let k = 0; k < 4; k++)
			{
				const w = readWeight(sw0, i, k), b = readIndex(si0, i, k);
				SI[i * 4 + k] = b; SW[i * 4 + k] = w; sum0 += w;
				if (w > 0) { ent.b[cnt] = b; ent.w[cnt] = w; cnt++; }
			}
			stats.vertices++;
			P.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(m.bindMatrix);
			let any = false;
			for (let r = 0; r < helperOf.length; r++) { regF[r] = shapeWeight(helperOf[r].def.shape, P); if (regF[r] > 0.002) any = true; }
			if (!any) continue;
			// the dominant influence decides clothing colours (RealismClothing / NPC dress): keep its bone family on top
			let dom = 0;
			for (let e = 1; e < cnt; e++) if (ent.w[e] > ent.w[dom]) dom = e;
			let second = 0;
			const domW = ent.w[dom];
			for (let e = 0; e < cnt; e++) if (e !== dom && ent.w[e] > second) second = ent.w[e];
			// sources present on this vertex, strongest first; `used` = non-zero influences (max 4)
			let changed = false, used = cnt;
			const origCnt = cnt;
			const order: number[] = [];
			for (let e = 0; e < origCnt; e++) order.push(e);
			order.sort((a, b) => ent.w[b] - ent.w[a]);
			for (const e of order)
			{
				if (ent.w[e] <= 0) continue;
				const bi = ent.b[e];
				let best = -1, bf = 0.002, hi = -1;
				for (let r = 0; r < helperOf.length; r++)
				{
					if (regF[r] <= bf) continue;
					const rh = regHelp[r];
					for (let s = 0; s < rh.length; s++) if (rh[s].src === bi && rh[s].hlp >= 0) { best = r; bf = regF[r]; hi = rh[s].hlp; }
				}
				if (best < 0) continue;
				let f = Math.min(maxInf, bf * maxInf);
				if (e === dom && second > 0)
				{
					// both halves of the dominant weight must stay above the runner-up: pick the nearest f that keeps it
					const r2 = second / ent.w[e] + 1e-3;
					if (Math.max(f, 1 - f) <= r2)
					{
						const fHi = r2 + 1e-3, fLo = 1 - r2 - 1e-3;
						const okHi = fHi <= maxInf, okLo = fLo > 0.002;
						if (okHi && (!okLo || fHi - f < f - fLo)) f = fHi; else if (okLo) f = fLo; else { stats.skipped++; continue; }
					}
				}
				if (used >= 4)
				{
					// make room: drop the smallest other influence when it is small (< maxDrop, renormalised below), else skip
					let sm = -1;
					for (let q = 0; q < cnt; q++) if (q !== e && ent.w[q] > 0 && (sm < 0 || ent.w[q] < ent.w[sm])) sm = q;
					if (sm < 0 || ent.w[sm] >= maxDrop) { stats.skipped++; continue; }
					if (ent.w[sm] > stats.maxDropped) stats.maxDropped = ent.w[sm];
					const db = ent.b[sm], dBone = sk.bones[db];
					let to = -1, td = 1e9;
					for (let q = 0; q < cnt; q++)
					{
						if (q === sm || ent.w[q] <= 0 || isHelper[ent.b[q]]) continue;
						const qb = sk.bones[ent.b[q]];
						const d = (qb === dBone.parent || (qb && qb.parent === dBone)) ? -1 : heads[db].distanceTo(heads[ent.b[q]]);
						if (d < td) { td = d; to = q; }
					}
					// never let the receiver reach half the dominant weight (the dominant keeps >= half after its split: clothing colours stay)
					if (to >= 0 && to !== dom && ent.w[to] + ent.w[sm] < 0.5 * domW - 1e-3) ent.w[to] += ent.w[sm];
					ent.w[sm] = 0; used--;
					stats.dropped++;
				}
				const share = ent.w[e] * f;
				ent.w[e] -= share;
				ent.b[cnt] = hi; ent.w[cnt] = share; cnt++; used++;
				helperOf[best].reg.vertices++;
				changed = true;
			}
			if (!changed) continue;
			let sum = 0, o = 0;
			for (let q = 0; q < cnt; q++) sum += ent.w[q] > 0 ? ent.w[q] : 0;
			const norm = sum > 0 ? 1 / sum : 0;
			for (let k = 0; k < 4; k++) { SI[i * 4 + k] = 0; SW[i * 4 + k] = 0; }
			for (let q = 0; q < cnt && o < 4; q++) if (ent.w[q] > 0) { SI[i * 4 + o] = ent.b[q]; SW[i * 4 + o] = ent.w[q] * norm; o++; }
			stats.changed++;
			void sum0;
		}
		g.setAttribute('skinIndex', new THREE.BufferAttribute(SI, 4));
		g.setAttribute('skinWeight', new THREE.BufferAttribute(SW, 4));
	}
	// regions without any vertex do nothing: keep their bones (harmless), skip the spring
	const live = regions.filter((r) => r.vertices > 0);
	return { root, meshes, regions: live, helpers, unit, rested: true, acc: 0, stats };
}

// ------------------------------------------------------------------------------------------------ simulation

/** Spring constants for a region from settings, body type and a per-person variation (soft 0.85..1.15). */
export function applyParams(rig: JiggleRig, s: JiggleSettings, bodyType: string, soft: number, sizeScale: number): void
{
	const bt = s.bodyTypes[bodyType] || s.bodyTypes.male || {};
	const stiffMul = typeof bt.stiffness === 'number' ? bt.stiffness : 1;
	const size = Math.max(0.3, Math.min(3, sizeScale || 1));
	for (const r of rig.regions)
	{
		const p = s.regions[r.key];
		const mul = typeof bt[r.key] === 'number' ? bt[r.key] : 1;
		const kEff = p.stiffness * stiffMul / p.mass / Math.max(0.5, soft);
		r.k = kEff; r.c = 2 * p.damping * Math.sqrt(kEff);
		r.amount = p.amount * mul * soft;
		r.maxOff = p.maxOffset * Math.max(0.2, mul) * soft * size;
		r.grav = p.gravity * mul;
		r.rotK = kEff; r.rotC = r.c; r.rotGain = p.rot * mul * soft; r.maxRot = p.maxRot;
	}
}

const tA = new THREE.Vector3(), tV = new THREE.Vector3(), tAcc = new THREE.Vector3(), tF = new THREE.Vector3(), tG = new THREE.Vector3();
const tOm = new THREE.Vector3(), tAl = new THREE.Vector3(), tD = new THREE.Vector3(), tAx = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Integrates one region over dt in fixed substeps (backward Euler: stable for any step). */
export function integrate(r: JiggleRegion, F: THREE.Vector3, Fr: THREE.Vector3, dt: number, hz: number, maxSub: number): void
{
	const n = Math.max(1, Math.min(maxSub, Math.ceil(dt * hz - 1e-6)));
	const h = dt / n;
	const den = 1 + h * r.c + h * h * r.k, denR = 1 + h * r.rotC + h * h * r.rotK;
	for (let i = 0; i < n; i++)
	{
		// v' = (v + h (F - k x)) / (1 + h c + h^2 k), x' = x + h v'
		r.v.x = (r.v.x + h * (F.x - r.k * r.x.x)) / den; r.x.x += h * r.v.x;
		r.v.y = (r.v.y + h * (F.y - r.k * r.x.y)) / den; r.x.y += h * r.v.y;
		r.v.z = (r.v.z + h * (F.z - r.k * r.x.z)) / den; r.x.z += h * r.v.z;
		r.w.x = (r.w.x + h * (Fr.x - r.rotK * r.th.x)) / denR; r.th.x += h * r.w.x;
		r.w.y = (r.w.y + h * (Fr.y - r.rotK * r.th.y)) / denR; r.th.y += h * r.w.y;
		r.w.z = (r.w.z + h * (Fr.z - r.rotK * r.th.z)) / denR; r.th.z += h * r.w.z;
	}
	// hard limits (2x the visual max): no wind-up past them
	const lim = r.maxOff * 2, l = r.x.length();
	if (l > lim && l > 0) { r.x.multiplyScalar(lim / l); const out = r.v.dot(r.x) / (lim * lim); if (out > 0) r.v.addScaledVector(r.x, -out); }
	const limR = r.maxRot * 2, lr = r.th.length();
	if (lr > limR && lr > 0) { r.th.multiplyScalar(limR / lr); const out = r.w.dot(r.th) / (limR * limR); if (out > 0) r.w.addScaledVector(r.th, -out); }
}

function resetRegion(r: JiggleRegion): void { r.x.set(0, 0, 0); r.v.set(0, 0, 0); r.th.set(0, 0, 0); r.w.set(0, 0, 0); r.hist = 0; r.kick.set(0, 0, 0); }

/** Puts every helper back to its rest (zero offset). */
export function restRig(rig: JiggleRig): void
{
	for (const r of rig.regions) { resetRegion(r); for (const h of r.helpers) { h.bone.position.copy(h.rest); h.bone.quaternion.set(0, 0, 0, 1); } }
	rig.rested = true;
}

/** Recomputes the world matrix of o from its parents (frame-stamped: each object once per stamp). */
function fresh(o: any, stamp: number): void
{
	if (!o) return;
	if (o.__jglF === stamp) return;
	if (o.parent) fresh(o.parent, stamp);
	if (o.matrixAutoUpdate !== false) o.updateMatrix();
	if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); else o.matrixWorld.copy(o.matrix);
	o.__jglF = stamp;
}
let stampSeq = 1;

/**
 * Steps one character: measures each region's anchor motion over dt (from fresh bone matrices), drives and
 * integrates the springs, writes the helper bones. maxAccel clamps the measured acceleration.
 */
export function stepRig(rig: JiggleRig, dt: number, s: { substepHz: number; maxSubsteps: number; maxAccel: number }): void
{
	if (!(dt > 0)) return;
	dt = Math.min(0.1, dt);
	const stamp = stampSeq++;
	const alpha = 1 - Math.exp(-dt / 0.035);
	for (const r of rig.regions)
	{
		fresh(r.primary, stamp);
		tA.copy(r.anchorLocal).applyMatrix4(r.primary.matrixWorld);
		r.primary.matrixWorld.decompose(_v3, _q, _s);
		if (r.hist === 0 || tA.distanceToSquared(r.prevA) > 2.25)   // first frame / teleport (> 1.5 m): restart the history
		{
			r.prevA.copy(tA); r.velS.set(0, 0, 0); r.prevQ.copy(_q); r.omS.set(0, 0, 0); r.hist = 1;
			continue;
		}
		// smoothed velocity -> acceleration (NPC mixers tick at a reduced rate: smoothing removes the steps)
		tV.copy(tA).sub(r.prevA).multiplyScalar(1 / dt);
		if (r.hist < 2)   // second frame: start the filters at the measured velocities (no start-up kick)
		{
			r.velS.copy(tV);
			_q2.copy(r.prevQ).inverse(); _q3.copy(_q).multiply(_q2);
			if (_q3.w < 0) { _q3.x = -_q3.x; _q3.y = -_q3.y; _q3.z = -_q3.z; _q3.w = -_q3.w; }
			const sn0 = Math.sqrt(_q3.x * _q3.x + _q3.y * _q3.y + _q3.z * _q3.z);
			if (sn0 > 1e-9) r.omS.set(_q3.x / sn0, _q3.y / sn0, _q3.z / sn0).multiplyScalar(2 * Math.atan2(sn0, _q3.w) / dt); else r.omS.set(0, 0, 0);
			r.prevA.copy(tA); r.prevQ.copy(_q); r.hist = 2;
			continue;
		}
		tAcc.copy(r.velS);
		r.velS.lerp(tV, alpha);
		tAcc.subVectors(r.velS, tAcc).multiplyScalar(1 / dt);
		const al = tAcc.length(); if (al > s.maxAccel) tAcc.multiplyScalar(s.maxAccel / al);
		// angular velocity of the primary bone -> angular acceleration
		_q2.copy(r.prevQ).inverse(); _q3.copy(_q).multiply(_q2);   // world delta
		if (_q3.w < 0) { _q3.x = -_q3.x; _q3.y = -_q3.y; _q3.z = -_q3.z; _q3.w = -_q3.w; }
		const sn = Math.sqrt(_q3.x * _q3.x + _q3.y * _q3.y + _q3.z * _q3.z);
		const ang = 2 * Math.atan2(sn, _q3.w);
		if (sn > 1e-9) tOm.set(_q3.x / sn, _q3.y / sn, _q3.z / sn).multiplyScalar(ang / dt); else tOm.set(0, 0, 0);
		tAl.copy(r.omS);
		r.omS.lerp(tOm, alpha);
		tAl.subVectors(r.omS, tAl).multiplyScalar(1 / dt);
		const aal = tAl.length(); if (aal > 300) tAl.multiplyScalar(300 / aal);
		// gravity sag: down in the tissue frame vs down at bind (zero while upright)
		_q2.copy(r.bindQ).inverse(); _q3.copy(_q).multiply(_q2);
		tG.copy(DOWN).applyQuaternion(_q3);
		tG.subVectors(DOWN, tG).multiplyScalar(9.81 * r.grav);
		// drive: the tissue lags the anchor (pseudo force -a), sags, plus impulses (velocity kicks)
		tF.copy(tAcc).multiplyScalar(-r.amount).add(tG);
		tD.copy(tAl).multiplyScalar(-r.rotGain * r.amount);
		if (r.kick.lengthSq() > 0) { r.v.add(r.kick); r.kick.set(0, 0, 0); }
		integrate(r, tF, tD, dt, s.substepHz, s.maxSubsteps);
		r.prevA.copy(tA); r.prevQ.copy(_q);
	}
	writeHelpers(rig, stamp);
	rig.rested = false;
}

/** Writes the helpers from the region states (soft limited to maxOffset / maxRot). */
export function writeHelpers(rig: JiggleRig, stamp: number): void
{
	for (const r of rig.regions)
	{
		const mo = r.maxOff;
		const l = r.x.length();
		const k = l > 1e-9 && mo > 0 ? mo * Math.tanh(l / mo) / l : 0;
		tD.copy(r.x).multiplyScalar(k);
		const lr = r.th.length();
		const kr = lr > 1e-9 && r.maxRot > 0 ? r.maxRot * Math.tanh(lr / r.maxRot) / lr : 0;
		tAx.copy(r.th).multiplyScalar(kr);
		const ang = tAx.length();
		if (ang > 1e-9) _q3.setFromAxisAngle(tAx.multiplyScalar(1 / ang), ang); else _q3.set(0, 0, 0, 1);
		for (const h of r.helpers)
		{
			fresh(h.parent, stamp);
			h.parent.matrixWorld.decompose(_v3, _q, _s);
			// world offset -> parent local (rotation + uniform scale)
			_q2.copy(_q).inverse();
			_v.copy(tD).applyQuaternion(_q2).multiplyScalar(_s.x !== 0 ? 1 / _s.x : 1);
			h.bone.position.copy(h.rest).add(_v);
			// world rotation -> parent local: q_l = qp^-1 * q_w * qp
			h.bone.quaternion.copy(_q2).multiply(_q3).multiply(_q);
		}
	}
}

// ------------------------------------------------------------------------------------------------ the system

interface Entry
{
	key: any;                // Character / NPC body / remote player record / registered root
	kind: number;            // 0 character, 1 npc body, 2 remote player, 3 registered
	root: THREE.Object3D;    // model root to attach to
	pos: THREE.Object3D;     // object whose world position is the character's position
	rig: JiggleRig;
	failedFor: any;          // first skinned mesh an attach failed for (don't retry it)
	meshKey: any;            // first skinned mesh the rig was built for
	bodyType: string;
	soft: number;
	size: number;
	paramSig: string;
	seen: number;
	dist: number;
	frame: number;
	lod: number;             // 0 off, 1 reduced, 2 full
	ownGeometry: boolean;
}

function hash01(x: number): number { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function strHash(s: string): number { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0) / 4294967296; }

export class JiggleSystem
{
	public updateOrder: number = 8.95;   // after mixers (1, 8), ragdoll (8.6), door / vehicle IK (8.7): reads the final pose
	public settings: JiggleSettings;
	public stats = { tracked: 0, rigs: 0, simulated: 0, reduced: 0, off: 0, attached: 0, failed: 0, ms: 0, helpers: 0 };

	private world: any;
	private ctx: any;
	private entries = new Map<any, Entry>();
	private list: Entry[] = [];
	private scanT = 0;
	private frameNo = 0;
	private maxBones = 0;
	private frustum: any = null;
	private projM: any = null;
	private sphere: any = null;

	constructor(ctx: any)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = jiggleSettings(ctx.cfg, ctx.presetName, lsGetQ());
		try
		{
			const caps = this.world.renderer && this.world.renderer.capabilities;
			if (caps && !caps.floatVertexTextures && caps.maxVertexUniforms) this.maxBones = Math.floor((caps.maxVertexUniforms - 20) / 4);
		}
		catch (e) { this.maxBones = 0; }
		try { this.frustum = new (THREE as any).Frustum(); this.projM = new THREE.Matrix4(); this.sphere = new (THREE as any).Sphere(new THREE.Vector3(), 1.2); } catch (e) { this.frustum = null; }
		const self = this;
		this.world.realismJiggle = {
			register: (root: any, opts?: any) => self.register(root, opts),
			unregister: (root: any) => self.unregister(root),
			impulse: (e: any, dir?: any, strength?: number) => self.impulse(e, dir, strength),
			setQuality: (q: string) => self.setQuality(q, true),
			quality: () => self.settings.quality,
			setEnabled: (on: boolean) => { self.settings.enabled = on !== false && self.settings.quality !== 'off'; if (!self.settings.enabled) self.restAll(); },
			settings: this.settings,
			stats: this.stats,
		};
		console.log('[Realism] Jiggle ready (quality ' + this.settings.quality + ', regions ' + this.settings.activeRegions.join('/') + ', max ' + this.settings.maxCharacters + ')');
	}

	/** Any skinned model (opts: { pos, bodyType, soft, size, ownGeometry }). */
	public register(root: any, opts?: any): boolean
	{
		if (!root || typeof root.traverse !== 'function') return false;
		const o = opts || {};
		const e = this.ensure(root, 3, root, o.pos || root);
		if (o.bodyType) e.bodyType = String(o.bodyType);
		if (typeof o.soft === 'number') e.soft = o.soft;
		if (typeof o.size === 'number') e.size = o.size;
		e.ownGeometry = o.ownGeometry === true;
		return true;
	}

	public unregister(root: any): void
	{
		const e = this.entries.get(root);
		if (!e) return;
		if (e.rig) restRig(e.rig);
		this.entries.delete(root);
		this.list.splice(this.list.indexOf(e), 1);
	}

	/** A hit / bump: kicks the soft tissue of a character (dir: world direction of the push, strength ~ damage). */
	public impulse(ent: any, dir?: any, strength?: number): boolean
	{
		let e: Entry = this.entries.get(ent);
		if (!e) for (const x of this.list) if (x.root === ent || x.pos === ent) { e = x; break; }
		if (!e || !e.rig) return false;
		const st = Math.max(0, Math.min(1, (typeof strength === 'number' ? strength : 25) / 60));
		tV.set(dir && isFinite(dir.x) ? dir.x : 0, dir && isFinite(dir.y) ? dir.y : 0.3, dir && isFinite(dir.z) ? dir.z : 0);
		if (tV.lengthSq() < 1e-8) tV.set(0, 1, 0);
		tV.normalize();
		for (const r of e.rig.regions) r.kick.addScaledVector(tV, 0.35 * st * r.amount);
		return true;
	}

	public setQuality(q: string, store: boolean): void
	{
		const prev = this.settings.activeRegions.join(',');
		const s = jiggleSettings(this.ctx.cfg, this.ctx.presetName, q);
		this.settings = s;
		this.world.realismJiggle.settings = s;
		if (store) { try { if (typeof localStorage !== 'undefined') localStorage.setItem(JIGGLE_KEY, JSON.stringify({ quality: s.quality })); } catch (e) { /* ignore */ } }
		if (!s.enabled) this.restAll();
		// region set changed: rigs keep their helpers; regions that are no longer active just rest
		if (prev !== s.activeRegions.join(',')) for (const e of this.list) { if (e.rig) restRig(e.rig); e.paramSig = ''; }
	}

	private restAll(): void { for (const e of this.list) if (e.rig && !e.rig.rested) restRig(e.rig); }

	private ensure(key: any, kind: number, root: any, pos: any): Entry
	{
		let e = this.entries.get(key);
		if (!e)
		{
			e = { key, kind, root, pos, rig: null, failedFor: null, meshKey: null, bodyType: 'male', soft: 1, size: 1, paramSig: '', seen: 0, dist: 1e9, frame: this.list.length, lod: 0, ownGeometry: false };
			this.entries.set(key, e);
			this.list.push(e);
		}
		e.root = root; e.pos = pos; e.seen = this.frameNo;
		return e;
	}

	private player(): any
	{
		const im = this.world.inputManager, r = im ? im.inputReceiver : null;
		if (r && r.characterCapsule !== undefined && r.position) return r;
		if (r && r.controllingCharacter) return r.controllingCharacter;
		return null;
	}

	/** Finds characters, NPC bodies and remote players (every 0.5 s). */
	private scan(): void
	{
		const w = this.world;
		const chars: any[] = w.characters || [];
		for (const ch of chars)
		{
			if (!ch || !ch.modelContainer) continue;
			const e = this.ensure(ch, 0, ch, ch);
			e.bodyType = ch.realismGender === 'female' ? 'female' : 'male';
			e.size = typeof ch.playerScale === 'number' ? Math.max(0.5, Math.min(2, ch.playerScale / 1.7)) : 1;
			e.soft = 1;
		}
		const npcs = w.realismNPCs;
		if (npcs && npcs.bodies)
		{
			const variants: any[] = npcs.modelVariants || [];
			for (const b of npcs.bodies)
			{
				if (!b || !b.model || !b.mixer) continue;
				const e = this.ensure(b, 1, b.model, b.root);
				e.ownGeometry = true;   // newBody() gives every body its own geometry copy
				const v = b.variantIndex >= 0 ? variants[b.variantIndex] : null;
				e.bodyType = v && v.key ? String(v.key) : 'boxman';
				const a = b.agent;
				e.soft = a ? 0.85 + 0.3 * hash01(a.look || 0) : 1;
				e.size = a && typeof a.scale === 'number' ? a.scale : 1;
			}
		}
		const mp = typeof window !== 'undefined' ? (window as any).RRMP : null;
		if (mp && mp.remotePlayers)
		{
			for (const id in mp.remotePlayers)
			{
				const rp = mp.remotePlayers[id];
				if (!rp || !rp.model || !rp.group) continue;
				const e = this.ensure(rp, 2, rp.model, rp.group);
				e.bodyType = rp.gender === 'female' ? 'female' : 'male';
				e.soft = 0.9 + 0.2 * strHash(String(id));
				e.size = 1;
			}
		}
		// forget what is gone
		for (let i = this.list.length - 1; i >= 0; i--)
		{
			const e = this.list[i];
			let gone = false;
			if (e.kind === 0) gone = chars.indexOf(e.key) < 0;
			else if (e.kind === 1) gone = !npcs || !npcs.bodies || npcs.bodies.indexOf(e.key) < 0;
			else if (e.kind === 2) gone = !mp || !mp.remotePlayers || !Object.keys(mp.remotePlayers).some((k) => mp.remotePlayers[k] === e.key) || e.key.model !== e.root;
			if (e.kind === 2 && !gone && e.key.model !== e.root) gone = true;
			if (gone) { this.entries.delete(e.key); this.list.splice(i, 1); continue; }
			// model swapped (respawn, gender change): build again
			if (e.rig && (!isUnder(e.rig.meshes[0], e.root) || skinnedMeshes(e.root)[0] !== e.rig.meshes[0])) { e.rig = null; e.paramSig = ''; }
		}
	}

	private visible(e: Entry): boolean
	{
		let o: any = e.root;
		while (o) { if (o.visible === false) return false; o = o.parent; }
		return true;
	}

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		const w = this.world;
		if (w.realismPaused === true) return;
		const s = this.settings;
		if (!s.enabled) return;
		const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
		this.frameNo++;
		const dt = Math.min(0.1, Math.max(0, timeStep || 0));
		this.scanT -= dt;
		if (this.scanT <= 0 || this.list.length === 0) { this.scanT = 0.5; this.scan(); }
		const cam = w.camera;
		const player = this.player();
		const cp = tA;
		if (cam && cam.position) { if (cam.matrixWorld) cp.setFromMatrixPosition(cam.matrixWorld); else cp.copy(cam.position); }
		else if (player) cp.copy(player.position); else cp.set(0, 0, 0);
		if (this.frustum && cam && cam.projectionMatrix && cam.matrixWorldInverse)
		{
			this.projM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
			if (this.frustum.setFromProjectionMatrix) this.frustum.setFromProjectionMatrix(this.projM); else this.frustum.setFromMatrix(this.projM);
		}
		// distances; candidates sorted (player first)
		const far2 = s.farDistance * s.farDistance;
		const cand: Entry[] = [];
		for (const e of this.list)
		{
			e.pos.getWorldPosition(tV);
			e.dist = tV.distanceTo(cp);
			const isPlayer = e.key === player;
			if (isPlayer) e.dist = 0;
			let ok = e.dist * e.dist <= far2 && this.visible(e);
			if (ok && !isPlayer && this.frustum && this.sphere) { this.sphere.center.copy(tV); this.sphere.center.y += 0.9; this.sphere.radius = 1.2 * Math.max(0.5, e.size); ok = this.frustum.intersectsSphere(this.sphere); }
			if (ok) cand.push(e);
			else if (e.rig && !e.rig.rested) restRig(e.rig);
		}
		cand.sort((a, b) => a.dist - b.dist);
		let attachBudget = 1, sim = 0, red = 0, off = 0, helpers = 0;
		for (let i = 0; i < cand.length; i++)
		{
			const e = cand[i];
			if (i >= s.maxCharacters) { if (e.rig && !e.rig.rested) restRig(e.rig); off++; continue; }
			if (!e.rig)
			{
				const first = skinnedMeshes(e.root)[0];
				if (!first || e.failedFor === first || attachBudget <= 0) continue;
				attachBudget--;
				let rig: JiggleRig = null;
				try { rig = attachJiggle(e.root, { regions: s.activeRegions, ownGeometry: e.ownGeometry || this.ownsGeometry(first), maxBones: this.maxBones }); }
				catch (err) { console.warn('[Realism] Jiggle: could not prepare a model', err); rig = null; }
				if (!rig) { e.failedFor = first; this.stats.failed++; continue; }
				e.rig = rig; e.meshKey = first; e.paramSig = '';
				this.stats.attached++;
				restRig(rig);
			}
			const sig = s.quality + e.bodyType + e.soft.toFixed(3) + e.size.toFixed(3);
			if (e.paramSig !== sig) { applyParams(e.rig, s, e.bodyType, e.soft, e.size); e.paramSig = sig; this.filterRegions(e.rig); }
			helpers += e.rig.helpers.length;
			const near = e.dist <= s.nearDistance;
			e.rig.acc += dt;
			if (!near && (this.frameNo + e.frame) % s.farEvery !== 0) { red++; continue; }
			const step = Math.min(0.1, e.rig.acc);
			e.rig.acc = 0;
			stepRig(e.rig, step, s);
			if (near) sim++; else red++;
		}
		off += this.list.length - cand.length;
		const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
		this.stats.tracked = this.list.length; this.stats.rigs = this.list.filter((e) => !!e.rig).length;
		this.stats.simulated = sim; this.stats.reduced = red; this.stats.off = off; this.stats.helpers = helpers;
		this.stats.ms = this.stats.ms * 0.9 + (t1 - t0) * 0.1;
		void unscaledTimeStep;
	}

	/** Regions outside the active set (quality low) are parked at rest and not simulated. */
	private filterRegions(rig: any): void
	{
		const act = this.settings.activeRegions;
		if (!rig.allRegions) rig.allRegions = rig.regions.slice(0);
		for (const r of rig.allRegions) if (act.indexOf(r.key) < 0) { resetRegion(r); for (const h of r.helpers) { h.bone.position.copy(h.rest); h.bone.quaternion.set(0, 0, 0, 1); } }
		rig.regions = rig.allRegions.filter((r: JiggleRegion) => act.indexOf(r.key) >= 0);
	}

	/** Geometry that clothing already copied for this mesh is the mesh's own. */
	private ownsGeometry(mesh: any): boolean { return !!(mesh && mesh.userData && mesh.userData.rrCloth); }
}

/** Hook (RealismWorldBuilder): creates and registers the system (w.realismJiggle). */
export function buildJiggle(ctx: any): JiggleSystem
{
	try
	{
		const sys = new JiggleSystem(ctx);
		ctx.world.registerUpdatable(sys);
		return sys;
	}
	catch (e) { console.warn('[Realism] Jiggle failed to start', e); return null; }
}

export { normBoneName };
