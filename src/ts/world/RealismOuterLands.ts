/*
 * RealismOuterLands.ts
 * --------------------
 * The countryside past the old county line. San Verano's map stops at +-1024 m; this adds an L of new land
 * to the west (x -3584..-1024) and the north (z -3584..-1024), about 4.4x the old land area, with:
 *   [v55] four grid cities (Port Calder, Redmond, Northgate, Kessler Heights), more northern farm country,
 *         a run-down desert town in the far north (Dust Hollow) and a walled western border crossing
 *         (Westgate) with law-enforcement-only gates, a customs terminal and a border patrol station
 *   - rolling farmland near the county line rising into mountains on the far edges, sloping into the sea
 *     at the open ends (the existing sea plane covers the rest)
 *   - three roads carried on from the county: Route 9 north, Pacific Coast Highway and Lakeview Road west,
 *     plus a farm road linking the two western ones
 *   - three settlements: Harlan Ridge (north, end of Route 9), Sandy Flats (Sandy Shores-style desert
 *     town, end of PCH) and Millbrook (farm hamlet, end of Lakeview Road)
 *   - wheat / corn fields, farmsteads with enterable barns (rollup or hinged doors, hay, a loft with a ramp)
 *     and enterable grain silos, enterable stores, diners, bars, motel rooms, trailers and houses
 *   - low-poly tree clusters
 *
 * Built once at load: terrain as 512 m chunks (8 m cells, the inner county keeps its 4 m cells),
 * one cannon.js heightfield per strip, colliders merged per chunk through ctx.phys / ctx.bphys
 * (both committed by the world builder afterwards). Nothing runs per frame.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx, addMesh, chunkKey, RENDER_CHUNK } from './RealismContext';
import { GeoAccum, AccumSet, Frame, box, boxC, cyl, flatQuad } from './RealismGeometry';
import { HALF, decodeBakedGrid, BAKE_STATUS } from './RealismMapData';
import { addFreeways, upgradeCityCore } from './RealismOuterUpgrade';   // [v79]
import { planDistricts, buildDistricts } from './RealismOuterDistricts';   // [v79]

// --- extents -------------------------------------------------------------------

export const OUTER_WEST = -3584;   // [v55] was -2560
export const OUTER_NORTH = -3584;  // [v55] was -2560
const NORTH_STRIP_EAST = 1024;  // [v55] was 768: the north strip now runs the full width
const CELL8 = 8;

interface Rect { x0: number; x1: number; z0: number; z1: number; }

// [v55] new places (centres)
const DESERT = { x: -420, z: -3060, r: 330 };            // Dust Hollow
const BORDER = { x: -3080, z: 230, wallX: -3330 };       // Westgate border crossing
/** Areas where the outer mountain ring is flattened so towns fit. */
// [v79] where the rolling hills fade out (outer towns and their districts); the coast and FLAT_ZONES fade too
const HILL_CALM = [
	{ x: -1560, z: 760, r: 420 },     // Port Calder + Sunset Terrace
	{ x: -2830, z: -1380, r: 470 },   // Redmond + Dry Creek
	{ x: -1820, z: -2300, r: 280 },   // Kessler Heights
	{ x: 600, z: -2500, r: 420 },     // Northgate + Northgate Meadows
	{ x: DESERT.x, z: DESERT.z, r: 420 },
	{ x: BORDER.x - 60, z: BORDER.z, r: 520 },
];
const VISTA_HILL = { x: -1560, z: -2700, r: 300, h: 34 };

const FLAT_ZONES = [
	{ x: DESERT.x, z: DESERT.z, r: 420 },
	{ x: BORDER.x - 60, z: BORDER.z, r: 520 },
];
const WEST_RECT: Rect = { x0: OUTER_WEST, x1: -HALF, z0: OUTER_NORTH, z1: HALF };
const NORTH_RECT: Rect = { x0: -HALF, x1: NORTH_STRIP_EAST, z0: OUTER_NORTH, z1: -HALF };

function smooth(e0: number, e1: number, x: number): number
{
	const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
	return t * t * (3 - 2 * t);
}
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function clampN(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }

// --- noise ---------------------------------------------------------------------

function hash2(ix: number, iz: number, seed: number): number
{
	let h = (ix * 374761393 + iz * 668265263 + seed * 2147483647) | 0;
	h = (h ^ (h >>> 13)) * 1274126177 | 0;
	h = h ^ (h >>> 16);
	return (h >>> 0) / 4294967295;
}

function vnoise(x: number, z: number, seed: number): number
{
	const ix = Math.floor(x), iz = Math.floor(z);
	const fx = x - ix, fz = z - iz;
	const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
	const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
	return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

function fbm(x: number, z: number, seed: number, oct: number): number
{
	let s = 0, amp = 1, f = 1, norm = 0;
	for (let i = 0; i < oct; i++) { s += vnoise(x * f, z * f, seed + i * 31) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
	return s / norm;
}

function makeRng(seed: number): () => number
{
	let a = seed >>> 0;
	return () =>
	{
		a = (a + 0x6D2B79F5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// --- roads ---------------------------------------------------------------------

interface ORoad
{
	name: string; kind: string; width: number;
	x: number[]; z: number[]; y: number[]; s: number[];
	bb?: number[];   // [v55] x0, x1, z0, z1 for quick culling
}

interface Pad { x: number; z: number; r: number; y: number; }

interface Lot
{
	x: number; z: number; rot: number; floorY: number;
}

class OuterLands
{
	private ctx: RealismCtx;
	private seed: number;
	public roads: ORoad[] = [];
	public pads: Pad[] = [];
	public fields: { x0: number; x1: number; z0: number; z1: number; crop: number }[] = [];
	private set = new AccumSet();       // material|chunk -> geometry
	private stats = { buildings: 0, barns: 0, silos: 0, doors: 0, fields: 0, trees: 0 };
	private uid = 0;
	private low: boolean;
	/** [v55] map labels for the new places. */
	public extraTowns: { name: string; x: number; z: number }[] = [];

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.seed = ((ctx.data as any).seed || 1337) + 911;
		const pn = String(ctx.presetName || '').toLowerCase();
		this.low = pn.indexOf('low') >= 0 || pn.indexOf('potato') >= 0;
	}

	// ---- height ----------------------------------------------------------------

	/** Distance outside the old county square (0 inside). */
	private outDist(x: number, z: number): number
	{
		const dx = Math.max(0, -HALF - x, x - HALF), dz = Math.max(0, -HALF - z, z - HALF);
		return Math.sqrt(dx * dx + dz * dz);
	}

	/** Distance to the open (sea) ends of the new land. */
	private coastDist(x: number, z: number): number
	{
		let e = Math.min(x - OUTER_WEST, z - OUTER_NORTH);
		if (x < -HALF) e = Math.min(e, HALF - z);
		if (z < -HALF) e = Math.min(e, NORTH_STRIP_EAST - x);
		return e;
	}

	public natural(x: number, z: number): number
	{
		const data = this.ctx.data;
		const d = this.outDist(x, z);
		const base = data.heightAt(clampN(x, -HALF, HALF), clampN(z, -HALF, HALF));
		// lowland: gentle farmland around 10 m
		let own = 11 + fbm(x / 520, z / 520, this.seed, 3) * 7 + fbm(x / 140, z / 140, this.seed + 7, 2) * 1.6;
		// far ring: mountains
		let m = smooth(1950, 2400, d);   // [v55] pushed out with the bigger map (was 850..1350)
		for (let k = 0; k < FLAT_ZONES.length && m > 0; k++)
		{
			const Z = FLAT_ZONES[k], dx = x - Z.x, dz = z - Z.z;
			m *= smooth(Z.r, Z.r + 320, Math.sqrt(dx * dx + dz * dz));
		}
		if (m > 0)
		{
			const ridge = 1 - Math.abs(fbm(x / 420, z / 420, this.seed + 3, 4));
			own += m * (60 + ridge * ridge * 150 + fbm(x / 90, z / 90, this.seed + 5, 2) * 10);
		}
		// [v79] rolling hills across the outer lowland, calm around towns, districts and flat zones
		{
			let calm = 1;
			for (let k = 0; k < HILL_CALM.length && calm > 0; k++)
			{
				const Z = HILL_CALM[k], dx = x - Z.x, dz = z - Z.z;
				calm *= smooth(Z.r, Z.r + 260, Math.sqrt(dx * dx + dz * dz));
			}
			calm *= smooth(0, 420, d) * (1 - m);
			if (calm > 0) own += calm * (fbm(x / 360, z / 360, this.seed + 77, 3) * 11 + 4);
			// Vista Ridge: a broad hill north-east of Kessler Heights for the mansions
			const vx = x - VISTA_HILL.x, vz = z - VISTA_HILL.z;
			own += VISTA_HILL.h * (1 - smooth(0, VISTA_HILL.r, Math.sqrt(vx * vx + vz * vz)));
		}
		own = Math.max(own, 2);
		let h = lerp(base, own, smooth(0, 260, d));
		// slope into the sea at the open ends
		const e = this.coastDist(x, z);
		if (e < 180) h = lerp(-5, h, smooth(0, 180, e));
		return h;
	}

	/** Final terrain height: natural, flattened under roads and building pads. */
	public height(x: number, z: number): number
	{
		let h = this.natural(x, z);
		const d = this.outDist(x, z);
		const seam = smooth(0, 36, d);
		if (seam <= 0) return h;
		let cap = 1e9;   // [v55.1] terrain never rises through a road deck (pads, ridges)
		// roads
		for (let r = 0; r < this.roads.length; r++)
		{
			const R = this.roads[r];
			const hw = R.width / 2;
			const reach = hw + 22;
			const bb = R.bb;
			if (bb && (x < bb[0] - reach || x > bb[1] + reach || z < bb[2] - reach || z > bb[3] + reach)) continue;
			for (let i = 0; i < R.x.length - 1; i++)
			{
				const ax = R.x[i], az = R.z[i], bx = R.x[i + 1], bz = R.z[i + 1];
				if (x < Math.min(ax, bx) - reach || x > Math.max(ax, bx) + reach || z < Math.min(az, bz) - reach || z > Math.max(az, bz) + reach) continue;
				const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
				const t = clampN(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
				const px = ax + vx * t, pz = az + vz * t;
				const dd = Math.sqrt((x - px) * (x - px) + (z - pz) * (z - pz));
				if (dd > reach) continue;
				const ry = lerp(R.y[i], R.y[i + 1], t) - 0.12;
				const w = (1 - smooth(hw + 3, reach, dd)) * seam;
				h = lerp(h, ry, w);
				if (dd < hw + 7) { const c = ry + Math.max(0, dd - hw - 1.5) * 0.6; if (c < cap) cap = c; }
			}
		}
		// building pads (bucketed on a 128 m grid, [v55])
		if (this.padIdxN !== this.pads.length) this.indexPads();
		const bucket = this.padIdx[Math.floor(x / 128) + ',' + Math.floor(z / 128)];
		if (bucket) for (let q = 0; q < bucket.length; q++)
		{
			const P = this.pads[bucket[q]];
			const dx = x - P.x, dz = z - P.z;
			const reach = P.r + 24;
			if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
			const dd = Math.sqrt(dx * dx + dz * dz);
			if (dd > reach) continue;
			h = lerp(h, P.y - 0.1, (1 - smooth(P.r, reach, dd)) * seam);
		}
		return h < cap ? h : cap;
	}

	private padIdx: { [k: string]: number[] } = {};
	private padIdxN = -1;

	private indexPads(): void
	{
		this.padIdx = {};
		for (let p = 0; p < this.pads.length; p++)
		{
			const P = this.pads[p], reach = P.r + 24;
			for (let bx = Math.floor((P.x - reach) / 128); bx <= Math.floor((P.x + reach) / 128); bx++)
				for (let bz = Math.floor((P.z - reach) / 128); bz <= Math.floor((P.z + reach) / 128); bz++)
				{
					const k = bx + ',' + bz;
					(this.padIdx[k] || (this.padIdx[k] = [])).push(p);
				}
		}
		this.padIdxN = this.pads.length;
	}

	// ---- roads -----------------------------------------------------------------

	private addRoad(name: string, kind: string, width: number, ctrl: number[][], y0: number): ORoad
	{
		// densify the control polyline with a Catmull-Rom spline, ~8 m apart
		const xs: number[] = [], zs: number[] = [];
		const P = (i: number) => ctrl[clampN(i, 0, ctrl.length - 1)];
		for (let i = 0; i < ctrl.length - 1; i++)
		{
			const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
			const segLen = Math.sqrt((p2[0] - p1[0]) * (p2[0] - p1[0]) + (p2[1] - p1[1]) * (p2[1] - p1[1]));
			const n = Math.max(1, Math.round(segLen / 8));
			for (let k = 0; k < n; k++)
			{
				const t = k / n, t2 = t * t, t3 = t2 * t;
				const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
				xs.push(cr(p0[0], p1[0], p2[0], p3[0])); zs.push(cr(p0[1], p1[1], p2[1], p3[1]));
			}
		}
		const last = ctrl[ctrl.length - 1];
		xs.push(last[0]); zs.push(last[1]);
		// height profile: follow the land with a capped grade, then smooth
		const s: number[] = [0], y: number[] = [y0];
		// [v55.1] a road that leaves the county holds its starting height through the old edge ridge
		// and only then eases onto the land, so it never climbs the ridge the county used to end on
		const anchored = this.outDist(xs[0], zs[0]) <= 0;
		for (let i = 1; i < xs.length; i++)
		{
			const ds = Math.sqrt((xs[i] - xs[i - 1]) * (xs[i] - xs[i - 1]) + (zs[i] - zs[i - 1]) * (zs[i] - zs[i - 1]));
			s.push(s[i - 1] + ds);
			let target = Math.max(1.2, this.natural(xs[i], zs[i]));
			if (anchored) target = lerp(y0, target, smooth(30, 340, this.outDist(xs[i], zs[i])));
			const g = 0.065 * ds;
			y.push(clampN(target, y[i - 1] - g, y[i - 1] + g));
		}
		for (let pass = 0; pass < 3; pass++)
		{
			const c = y.slice();
			for (let i = 2; i < y.length; i++)
			{
				const a = c[Math.max(0, i - 2)], b = c[i - 1], d = c[Math.min(y.length - 1, i + 1)], e = c[Math.min(y.length - 1, i + 2)];
				y[i] = (a + b + c[i] + d + e) / 5;
			}
		}
		const R: ORoad = { name: name, kind: kind, width: width, x: xs, z: zs, y: y, s: s,
			bb: [Math.min.apply(null, xs), Math.max.apply(null, xs), Math.min.apply(null, zs), Math.max.apply(null, zs)] };
		this.roads.push(R);
		return R;
	}

	/** Point on a road by arc length, with tangent. */
	private along(R: ORoad, s: number): { x: number; z: number; y: number; tx: number; tz: number }
	{
		s = clampN(s, 0, R.s[R.s.length - 1]);
		let i = 0;
		while (i < R.s.length - 2 && R.s[i + 1] < s) i++;
		const t = (s - R.s[i]) / ((R.s[i + 1] - R.s[i]) || 1);
		let tx = R.x[i + 1] - R.x[i], tz = R.z[i + 1] - R.z[i];
		const tl = Math.sqrt(tx * tx + tz * tz) || 1;
		tx /= tl; tz /= tl;
		return { x: lerp(R.x[i], R.x[i + 1], t), z: lerp(R.z[i], R.z[i + 1], t), y: lerp(R.y[i], R.y[i + 1], t), tx: tx, tz: tz };
	}

	private roadDist(x: number, z: number): number
	{
		let best = 1e9;
		for (const R of this.roads)
		{
			const bb = R.bb, m = best + R.width / 2 + 1;
			if (bb && best < 1e8 && (x < bb[0] - m || x > bb[1] + m || z < bb[2] - m || z > bb[3] + m)) continue;   // [v55] cull
			for (let i = 0; i < R.x.length - 1; i++)
			{
				const ax = R.x[i], az = R.z[i], vx = R.x[i + 1] - ax, vz = R.z[i + 1] - az, l2 = vx * vx + vz * vz || 1;
				const t = clampN(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
				const dx = x - ax - vx * t, dz = z - az - vz * t;
				const d = Math.sqrt(dx * dx + dz * dz) - R.width / 2;
				if (d < best) best = d;
			}
		}
		return best;
	}

	/** Reserve a lot beside a road: `side` +1 left / -1 right, `off` from the centreline to the lot centre. */
	private lot(R: ORoad, s: number, side: number, off: number, w: number, d: number): Lot
	{
		const p = this.along(R, s);
		const nx = -p.tz * side, nz = p.tx * side;   // towards the lot
		const x = p.x + nx * off, z = p.z + nz * off;
		const rot = Math.atan2(-nx, -nz);              // front (+z local) faces the road
		const y = p.y + 0.25;
		this.pads.push({ x: x, z: z, r: Math.sqrt(w * w + d * d) / 2 + 3, y: y });
		return { x: x, z: z, rot: rot, floorY: y + 0.35 };
	}

	private freeLot(x: number, z: number, rot: number, w: number, d: number): Lot
	{
		const y = Math.max(1.5, this.natural(x, z));
		this.pads.push({ x: x, z: z, r: Math.sqrt(w * w + d * d) / 2 + 3, y: y });
		return { x: x, z: z, rot: rot, floorY: y + 0.35 };
	}

	// ---- geometry helpers ------------------------------------------------------

	private acc(mat: string, x: number, z: number): GeoAccum
	{
		return this.set.get(mat + '|' + chunkKey(x, z, RENDER_CHUNK));
	}

	private door(fr: Frame, lx: number, y: number, lz: number, kind: string, width: number, height: number, label: string, group: string, color: number[], leo?: boolean): void
	{
		const p = fr.p(lx, 0, lz);
		const spec: any = { kind: kind, x: p[0], y: y, z: p[2], rot: fr.rot, width: width, height: height, thickness: 0.05, group: group, locked: false, fixed: false, label: label, color: color };
		if (leo) spec.lawEnforcementOnly = true;   // [v55] police / border patrol only
		try { const d: any = (this.ctx as any).doors; if (d && typeof d.add === 'function') { d.add(spec); this.stats.doors++; } } catch (e) { /* doors optional */ }
	}

	/** Collider for a box given in frame-local coordinates. */
	private col(fr: Frame, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void
	{
		const c = fr.p((x0 + x1) / 2, 0, (z0 + z1) / 2);
		this.ctx.bphys.box(c[0], (y0 + y1) / 2, c[2], Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2, fr.rot);
	}

	/** Box with a collider. */
	private solid(acc: GeoAccum, fr: Frame, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, c: number[], skip?: string, uv?: number): void
	{
		box(acc, fr, x0, y0, z0, x1, y1, z1, c, skip, uv);
		this.col(fr, x0, y0, z0, x1, y1, z1);
	}

	/**
	 * Enterable one-room building: foundation, four walls with a door in the front (+z), windows, a flat or
	 * gable roof, a floor and a ceiling light. Returns the frame so callers can furnish it.
	 */
	private shell(L: Lot, o: {
		w: number; d: number; h: number; mat: string; wall: number[]; trim: number[];
		roof: 'flat' | 'gable'; roofCol: number[]; door: 'hinged' | 'rollup' | 'double';
		doorW?: number; doorH?: number; label: string; floor?: number[]; windows?: boolean; sign?: number[]; leo?: boolean;
	}): Frame
	{
		const fr = new Frame(L.x, 0, L.z, L.rot);
		const y0 = L.floorY, w2 = o.w / 2, d2 = o.d / 2, t = 0.25, H = o.h;
		const A = this.acc(o.mat, L.x, L.z);
		const P = this.acc('plain', L.x, L.z);
		const F = this.acc('floor', L.x, L.z);
		const G = this.acc('glass', L.x, L.z);
		const uv = o.mat === 'house' || o.mat === 'metal' ? 0.25 : 0;
		const group = 'outer' + (this.uid++);
		// foundation (solid, its top is the floor)
		this.solid(P, fr, -w2 - 0.15, y0 - 3, -d2 - 0.15, w2 + 0.15, y0, d2 + 0.15, [0.55, 0.54, 0.5], 'b');
		flatQuad(F, fr, -w2 + t, -d2 + t, w2 - t, d2 - t, y0 + 0.012, o.floor || [0.62, 0.5, 0.36]);
		// walls
		const dw = o.doorW || (o.door === 'rollup' ? Math.min(o.w - 2, 4.2) : o.door === 'double' ? 2.4 : 1.2);
		const dh = o.doorH || (o.door === 'rollup' ? Math.min(H - 0.6, 3.8) : 2.25);
		this.solid(A, fr, -w2, y0, -d2, w2, y0 + H, -d2 + t, o.wall, 'b', uv);           // back
		this.solid(A, fr, -w2, y0, -d2 + t, -w2 + t, y0 + H, d2 - t, o.wall, 'b', uv);   // left
		this.solid(A, fr, w2 - t, y0, -d2 + t, w2, y0 + H, d2 - t, o.wall, 'b', uv);     // right
		this.solid(A, fr, -w2, y0, d2 - t, -dw / 2, y0 + H, d2, o.wall, 'b', uv);        // front, left of door
		this.solid(A, fr, dw / 2, y0, d2 - t, w2, y0 + H, d2, o.wall, 'b', uv);          // front, right of door
		if (H - dh > 0.05) this.solid(A, fr, -dw / 2, y0 + dh, d2 - t, dw / 2, y0 + H, d2, o.wall, '', uv);   // lintel
		// door frame trim
		box(P, fr, -dw / 2 - 0.12, y0, d2, -dw / 2, y0 + dh + 0.12, d2 + 0.06, o.trim);
		box(P, fr, dw / 2, y0, d2, dw / 2 + 0.12, y0 + dh + 0.12, d2 + 0.06, o.trim);
		box(P, fr, -dw / 2 - 0.12, y0 + dh, d2, dw / 2 + 0.12, y0 + dh + 0.12, d2 + 0.06, o.trim);
		// doors
		if (o.door === 'rollup') this.door(fr, -dw / 2, y0 - 0.01, d2 - t / 2, 'rollup', dw, dh, o.label, group, [0.7, 0.7, 0.68], o.leo);
		else if (o.door === 'double')
		{
			this.door(fr, -dw / 2, y0 + 0.005, d2 - t / 2, 'hinged', dw / 2, dh, o.label, group, [0.36, 0.26, 0.18], o.leo);
			this.door(fr, 0, y0 + 0.005, d2 - t / 2, 'hinged', dw / 2, dh, o.label, group, [0.36, 0.26, 0.18], o.leo);
		}
		else this.door(fr, -dw / 2, y0 + 0.005, d2 - t / 2, 'hinged', dw, dh, o.label, group, [0.32, 0.22, 0.14], o.leo);
		// windows: dark panes just proud of the side and back walls, framed
		if (o.windows !== false && H > 2.6)
		{
			const wy0 = y0 + 1.0, wy1 = y0 + Math.min(H - 0.5, 2.3);
			const pane = (lx: number, lz: number, rot: number) =>
			{
				const wf = new Frame(fr.p(lx, 0, lz)[0], 0, fr.p(lx, 0, lz)[2], fr.rot + rot);
				box(G, wf, -0.6, wy0, 0, 0.6, wy1, 0.04, [0.35, 0.42, 0.48], 'kb');
				box(P, wf, -0.7, wy0 - 0.1, 0, 0.7, wy0, 0.12, o.trim, 'kb');
				box(G, wf, -0.6, wy0, -0.04 - t, 0.6, wy1, -t, [0.35, 0.42, 0.48], 'fb');
			};
			for (let x = -w2 + 2.2; x <= w2 - 2.2; x += 4.2) pane(x, -d2, Math.PI);
			for (let z = -d2 + 2.2; z <= d2 - 2.2; z += 4.2) { pane(z, w2, Math.PI / 2); pane(-z, -w2 + 0, -Math.PI / 2); }
			if (o.w > 6) { pane(-w2 + 1.6, d2, 0); pane(w2 - 1.6, d2, 0); }
		}
		// roof
		const R = this.acc('plain', L.x, L.z);
		if (o.roof === 'flat')
		{
			this.solid(R, fr, -w2 - 0.3, y0 + H, -d2 - 0.3, w2 + 0.3, y0 + H + 0.3, d2 + 0.3, o.roofCol);
			box(P, fr, -w2 - 0.35, y0 + H + 0.3, -d2 - 0.35, w2 + 0.35, y0 + H + 0.75, -d2 - 0.1, o.trim, 'b');
			box(P, fr, -w2 - 0.35, y0 + H + 0.3, d2 + 0.1, w2 + 0.35, y0 + H + 0.75, d2 + 0.35, o.trim, 'b');
			// interior ceiling
			flatQuad(F, fr, w2 - t, -d2 + t, -w2 + t, d2 - t, y0 + H - 0.01, [0.86, 0.85, 0.82]);
			F.idx.splice(F.idx.length - 6, 6, F.count - 4, F.count - 2, F.count - 3, F.count - 4, F.count - 1, F.count - 2);
		}
		else
		{
			const rise = Math.min(o.w * 0.35, 5.5), ov = 0.5, top = y0 + H + rise, eave = y0 + H;
			const slope = (sx: number) =>
			{
				const a = fr.p(sx * (w2 + ov), eave - ov * rise / w2, -d2 - ov), b = fr.p(sx * (w2 + ov), eave - ov * rise / w2, d2 + ov);
				const c = fr.p(0, top, d2 + ov), d = fr.p(0, top, -d2 - ov);
				const nl = Math.sqrt(rise * rise + w2 * w2);
				const n = fr.n(sx * rise / nl, w2 / nl, 0);
				R.face([a, b, c, d], n, [[0, 0], [0, 0], [0, 0], [0, 0]], o.roofCol);
				R.face([a, b, c, d], [-n[0], -n[1], -n[2]], [[0, 0], [0, 0], [0, 0], [0, 0]], [0.5, 0.45, 0.38]);
			};
			slope(1); slope(-1);
			for (const zz of [d2, -d2])
			{
				const sgn = zz > 0 ? 1 : -1;
				const tri = [fr.p(-w2, eave, zz), fr.p(w2, eave, zz), fr.p(0, top, zz)];
				A.face(tri, fr.n(0, 0, sgn), [[0, 0], [0, 0], [0, 0]], o.wall);
				const tri2 = [fr.p(-w2, eave, zz - sgn * t), fr.p(w2, eave, zz - sgn * t), fr.p(0, top - 0.2, zz - sgn * t)];
				A.face(tri2, fr.n(0, 0, -sgn), [[0, 0], [0, 0], [0, 0]], o.wall);
			}
			// roof colliders: a lid at the eaves keeps the inside closed, two tilted slabs on top
			this.col(fr, -w2, eave, -d2, w2, eave + 0.15, d2);
		}
		if (o.sign)
		{
			box(P, fr, -Math.min(w2 - 0.5, 3), y0 + H - 0.2 + (o.roof === 'flat' ? 0.8 : 0), d2 + 0.06, Math.min(w2 - 0.5, 3), y0 + H + 0.7 + (o.roof === 'flat' ? 0.8 : 0), d2 + 0.25, o.sign);
		}
		// lights: one inside, a porch light at night
		const ci = fr.p(0, 0, 0), po = fr.p(0, 0, d2 + 1.2);
		this.ctx.lightSpots.push({ x: ci[0], y: y0 + H - 0.4, z: ci[2], color: 0xffd08a, range: Math.max(7, o.w * 0.7), night: true });
		this.ctx.lightSpots.push({ x: po[0], y: y0 + dh + 0.4, z: po[2], color: 0xffc070, range: 6, night: true });
		this.stats.buildings++;
		return fr;
	}

	// ---- furnishing --------------------------------------------------------------

	private counter(fr: Frame, L: Lot, x0: number, z0: number, x1: number, z1: number, h: number, c: number[]): void
	{
		const D = this.acc('plain', L.x, L.z);
		this.solid(D, fr, x0, L.floorY, z0, x1, L.floorY + h, z1, c, 'b');
	}

	private table(fr: Frame, L: Lot, x: number, z: number): void
	{
		const D = this.acc('plain', L.x, L.z), y = L.floorY;
		box(D, fr, x - 0.6, y + 0.72, z - 0.45, x + 0.6, y + 0.78, z + 0.45, [0.45, 0.3, 0.2], '');
		box(D, fr, x - 0.06, y, z - 0.06, x + 0.06, y + 0.72, z + 0.06, [0.2, 0.2, 0.2], 'tb');
		for (const s of [-1, 1]) box(D, fr, x - 0.25, y, z + s * 0.75 - 0.22, x + 0.25, y + 0.46, z + s * 0.75 + 0.22, [0.55, 0.12, 0.1], 'b');
	}

	private shelves(fr: Frame, L: Lot, x0: number, x1: number, z: number): void
	{
		const D = this.acc('plain', L.x, L.z), y = L.floorY;
		this.solid(D, fr, x0, y, z - 0.35, x1, y + 1.8, z + 0.35, [0.5, 0.5, 0.52], 'b');
		const rng = makeRng(Math.floor(L.x * 13 + z * 7));
		for (let k = 0; k < 3; k++)
			for (let x = x0 + 0.2; x < x1 - 0.3; x += 0.5)
			{
				const c = [0.3 + rng() * 0.6, 0.3 + rng() * 0.6, 0.3 + rng() * 0.6];
				for (const sd of [-1, 1]) box(D, fr, x, y + 0.45 + k * 0.5, z + sd * 0.36, x + 0.35, y + 0.75 + k * 0.5, z + sd * 0.42, c, 'b');
			}
	}

	private bed(fr: Frame, L: Lot, x: number, z: number): void
	{
		const D = this.acc('plain', L.x, L.z), y = L.floorY;
		box(D, fr, x - 0.8, y, z - 1.0, x + 0.8, y + 0.5, z + 1.0, [0.92, 0.9, 0.86], 'b');
		box(D, fr, x - 0.85, y, z - 1.1, x + 0.85, y + 1.0, z - 0.98, [0.35, 0.24, 0.16], 'b');
		box(D, fr, x - 0.6, y + 0.5, z - 0.9, x + 0.6, y + 0.62, z - 0.5, [1, 1, 1], 'b');
		box(D, fr, x - 0.82, y + 0.5, z - 0.3, x + 0.82, y + 0.56, z + 1.02, [0.25, 0.35, 0.6], 'b');
	}

	private hay(fr: Frame, L: Lot, x: number, y: number, z: number): void
	{
		const D = this.acc('plain', L.x, L.z);
		this.solid(D, fr, x - 0.6, y, z - 0.45, x + 0.6, y + 0.5, z + 0.45, [0.82, 0.7, 0.36]);
	}

	// ---- building kinds ----------------------------------------------------------

	private house(L: Lot, wall: number[]): void
	{
		const fr = this.shell(L, { w: 10, d: 8, h: 3.0, mat: 'house', wall: wall, trim: [0.95, 0.95, 0.92], roof: 'gable', roofCol: [0.35, 0.22, 0.18], door: 'hinged', label: 'Front door', floor: [0.6, 0.45, 0.3] });
		this.bed(fr, L, -3.2, -2.4);
		this.counter(fr, L, 1.5, -3.75, 4.75, -3.0, 0.92, [0.85, 0.83, 0.78]);
		this.table(fr, L, 2.6, 0.6);
		const D = this.acc('plain', L.x, L.z);
		box(D, fr, -4.6, L.floorY, 0.5, -3.7, L.floorY + 0.45, 2.6, [0.4, 0.3, 0.5], 'b');   // couch
		box(D, fr, -4.75, L.floorY + 0.45, 0.5, -4.5, L.floorY + 0.9, 2.6, [0.4, 0.3, 0.5], 'b');
		// porch
		this.solid(D, this.frameOf(L), -3, L.floorY - 0.6, 4, 3, L.floorY - 0.05, 5.6, [0.55, 0.42, 0.3], 'b');
	}

	private frameOf(L: Lot): Frame { return new Frame(L.x, 0, L.z, L.rot); }

	private trailer(L: Lot, wall: number[]): void
	{
		const fr = this.shell(L, { w: 12, d: 4.2, h: 2.6, mat: 'metal', wall: wall, trim: [0.85, 0.85, 0.82], roof: 'flat', roofCol: [0.7, 0.7, 0.68], door: 'hinged', label: 'Trailer door', floor: [0.5, 0.42, 0.32], windows: true });
		this.bed(fr, L, -4.6, -0.2);
		this.counter(fr, L, 2.2, -1.85, 5.6, -1.25, 0.9, [0.8, 0.78, 0.7]);
		this.table(fr, L, 3.6, 0.6);
		// cinder-block steps
		this.solid(this.acc('plain', L.x, L.z), fr, -0.8, L.floorY - 0.5, 2.1, 0.8, L.floorY - 0.1, 3.0, [0.6, 0.6, 0.58], 'b');
	}

	private store(L: Lot, label: string, sign: number[]): void
	{
		const fr = this.shell(L, { w: 16, d: 12, h: 4.2, mat: 'brick', wall: [0.78, 0.66, 0.55], trim: [0.25, 0.25, 0.25], roof: 'flat', roofCol: [0.45, 0.45, 0.45], door: 'double', label: label, floor: [0.8, 0.8, 0.76], sign: sign });
		this.counter(fr, L, -7, 2.5, -3.5, 3.4, 1.0, [0.6, 0.15, 0.12]);
		this.shelves(fr, L, -2, 6, -1);
		this.shelves(fr, L, -2, 6, -3.8);
		this.shelves(fr, L, -6.5, -3.5, -4.5);
	}

	private diner(L: Lot, label: string): void
	{
		const fr = this.shell(L, { w: 18, d: 10, h: 3.8, mat: 'metal', wall: [0.86, 0.86, 0.84], trim: [0.75, 0.1, 0.1], roof: 'flat', roofCol: [0.6, 0.6, 0.6], door: 'double', label: label, floor: [0.9, 0.9, 0.9], sign: [0.85, 0.15, 0.12] });
		this.counter(fr, L, -8, -3.0, 4, -2.3, 1.05, [0.75, 0.1, 0.1]);
		for (let x = -7; x < 4; x += 1.4) { const D = this.acc('plain', L.x, L.z); box(D, fr, x - 0.22, L.floorY, -1.8, x + 0.22, L.floorY + 0.75, -1.36, [0.75, 0.1, 0.1], 'b'); }
		for (let x = -6; x <= 6; x += 3) this.table(fr, L, x, 2.6);
	}

	private bar(L: Lot, label: string): void
	{
		const fr = this.shell(L, { w: 14, d: 11, h: 3.8, mat: 'house', wall: [0.45, 0.32, 0.24], trim: [0.2, 0.15, 0.1], roof: 'gable', roofCol: [0.22, 0.2, 0.2], door: 'hinged', label: label, floor: [0.42, 0.3, 0.2], sign: [0.1, 0.5, 0.9] });
		this.counter(fr, L, -6.2, -4.5, 3, -3.6, 1.1, [0.3, 0.2, 0.12]);
		const D = this.acc('plain', L.x, L.z);
		box(D, fr, -6.5, L.floorY + 1.3, -5.25, 3, L.floorY + 2.4, -5.0, [0.25, 0.4, 0.3], 'b');   // bottle shelf
		for (let x = -5.5; x < 3; x += 1.2) box(D, fr, x - 0.2, L.floorY, -2.9, x + 0.2, L.floorY + 0.8, -2.5, [0.15, 0.15, 0.15], 'b');
		this.table(fr, L, -3.5, 1.5); this.table(fr, L, 1, 1.5); this.table(fr, L, 4.5, -1);
		box(D, fr, 4.0, L.floorY, 2.0, 6.0, L.floorY + 0.85, 3.4, [0.1, 0.4, 0.15], 'b');   // pool table
		this.ctx.lightSpots.push({ x: fr.p(0, 0, 0)[0], y: L.floorY + 3.2, z: fr.p(0, 0, 0)[2], color: 0x6aa8ff, range: 9, night: false });
	}

	private garage(L: Lot, label: string): void
	{
		const fr = this.shell(L, { w: 14, d: 12, h: 5, mat: 'metal', wall: [0.62, 0.6, 0.55], trim: [0.3, 0.3, 0.3], roof: 'flat', roofCol: [0.5, 0.5, 0.48], door: 'rollup', doorW: 5, doorH: 4.2, label: label, floor: [0.5, 0.5, 0.5], sign: [0.95, 0.7, 0.1] });
		this.counter(fr, L, -6.6, -5.6, 2, -4.8, 0.95, [0.6, 0.15, 0.12]);   // workbench
		this.shelves(fr, L, 3, 6.4, -5.2);
		const D = this.acc('plain', L.x, L.z);
		for (const x of [-4.5, 4.5]) box(D, fr, x - 0.15, L.floorY, -1, x + 0.15, L.floorY + 2.2, -0.7, [0.85, 0.1, 0.1], 'b');   // lift posts
	}

	private motel(L: Lot, rooms: number): void
	{
		// a row of rooms, each its own enterable shell
		const fr = this.frameOf(L);
		const W = 6;
		for (let i = 0; i < rooms; i++)
		{
			const lx = (i - (rooms - 1) / 2) * W;
			const p = fr.p(lx, 0, 0);
			const R: Lot = { x: p[0], z: p[2], rot: L.rot, floorY: L.floorY };
			const rf = this.shell(R, { w: W, d: 8, h: 3, mat: 'concrete', wall: [0.9, 0.82, 0.68], trim: [0.2, 0.45, 0.5], roof: 'flat', roofCol: [0.5, 0.5, 0.5], door: 'hinged', label: 'Room ' + (i + 1), floor: [0.45, 0.35, 0.5], windows: false });
			this.bed(rf, R, -1.2, -1.8);
			this.counter(rf, R, 1.2, -3.75, 2.75, -3.1, 0.8, [0.4, 0.3, 0.2]);
		}
		// walkway canopy
		const P = this.acc('plain', L.x, L.z);
		box(P, fr, -rooms * W / 2, L.floorY + 3, 4, rooms * W / 2, L.floorY + 3.15, 6, [0.85, 0.85, 0.82]);
		for (let i = 0; i <= rooms; i++) { const x = (i - rooms / 2) * W; box(P, fr, x - 0.1, L.floorY, 5.7, x + 0.1, L.floorY + 3, 5.9, [0.2, 0.45, 0.5], 'tb'); }
		box(P, fr, -3, L.floorY + 3.2, 5.8, 3, L.floorY + 4.4, 6.0, [0.95, 0.4, 0.1]);   // MOTEL sign board
	}

	private gasStation(L: Lot): void
	{
		const fr = this.frameOf(L);
		const P = this.acc('plain', L.x, L.z), M = this.acc('metal', L.x, L.z), y = L.floorY;
		box(P, fr, -9, y - 0.3, 4, 9, y, 16, [0.42, 0.42, 0.42], 'b');   // forecourt slab
		this.col(fr, -9, y - 0.3, 4, 9, y, 16);
		box(M, fr, -8, y + 5, 6, 8, y + 5.8, 14, [0.95, 0.95, 0.95]);   // canopy
		box(P, fr, -8, y + 5.5, 13.98, 8, y + 5.8, 14.05, [0.1, 0.45, 0.85]);
		for (const x of [-6, 6]) for (const z of [7, 13]) this.solid(P, fr, x - 0.25, y, z - 0.25, x + 0.25, y + 5, z + 0.25, [0.9, 0.9, 0.9], 'tb');
		for (const x of [-3, 3]) { this.solid(P, fr, x - 0.5, y, 9.5, x + 0.5, y + 1.6, 10.5, [0.85, 0.15, 0.1], 'b'); }
		const S: Lot = { x: L.x, z: L.z, rot: L.rot, floorY: L.floorY };
		const sf = this.shell(S, { w: 12, d: 8, h: 3.6, mat: 'concrete', wall: [0.92, 0.92, 0.9], trim: [0.1, 0.45, 0.85], roof: 'flat', roofCol: [0.6, 0.6, 0.6], door: 'double', label: 'Gas station', floor: [0.85, 0.85, 0.82], sign: [0.1, 0.45, 0.85] });
		this.counter(sf, S, -5.2, 0.5, -2.5, 1.3, 1.0, [0.2, 0.2, 0.25]);
		this.shelves(sf, S, -1, 4.5, -1.5);
		const lp = fr.p(0, 0, 10);
		this.ctx.lightSpots.push({ x: lp[0], y: y + 4.6, z: lp[2], color: 0xf4f8ff, range: 14, night: true });
	}

	private barn(L: Lot): void
	{
		const W = 16, D = 22, H = 6.5;
		const fr = this.shell(L, { w: W, d: D, h: H, mat: 'house', wall: [0.62, 0.14, 0.11], trim: [0.95, 0.95, 0.92], roof: 'gable', roofCol: [0.32, 0.3, 0.3], door: 'rollup', doorW: 5.5, doorH: 5, label: 'Barn door', floor: [0.5, 0.42, 0.3], windows: false });
		const y = L.floorY, P = this.acc('plain', L.x, L.z);
		// white X braces on the front, left and right of the door
		for (const sx of [-1, 1])
		{
			const x0 = sx * 3.2, x1 = sx * 7.6;
			box(P, fr, Math.min(x0, x1), y + 0.1, D / 2, Math.max(x0, x1), y + 0.35, D / 2 + 0.06, [0.95, 0.95, 0.92]);
			box(P, fr, Math.min(x0, x1), y + 4.6, D / 2, Math.max(x0, x1), y + 4.85, D / 2 + 0.06, [0.95, 0.95, 0.92]);
		}
		// stalls along the left wall
		for (let z = -D / 2 + 1.5; z < 2; z += 3.4)
		{
			this.solid(P, fr, -W / 2 + 0.25, y, z - 0.08, -W / 2 + 3.4, y + 1.4, z + 0.08, [0.5, 0.36, 0.22], 'b');
		}
		// hay
		for (let i = 0; i < 4; i++) for (let k = 0; k < (i < 2 ? 3 : 2); k++) this.hay(fr, L, 4.5 + (i % 2) * 1.3, y + k * 0.5, -D / 2 + 1.0 + Math.floor(i / 2) * 1.0);
		this.hay(fr, L, 2.2, y, 2.0); this.hay(fr, L, 3.6, y, 3.5);
		// hay loft over the back third, with a ramp up
		const ly = y + 3.2, lz0 = -D / 2 + 0.25, lz1 = -D / 2 + 6.5;
		this.solid(P, fr, -W / 2 + 0.25, ly - 0.2, lz0, W / 2 - 0.25, ly, lz1, [0.55, 0.42, 0.28]);
		box(P, fr, -W / 2 + 0.25, ly, lz1 - 0.08, W / 2 - 0.25, ly + 1.0, lz1, [0.5, 0.38, 0.25], 'b');
		for (let i = 0; i < 5; i++) this.hay(fr, L, -5 + i * 1.4, ly, lz0 + 1.2);
		// ramp along local z from the floor to the loft edge, at the right wall
		const rx0 = W / 2 - 2.0, rx1 = W / 2 - 0.3, rz0 = lz1 + 7.5, rz1 = lz1;
		const a = fr.p(rx0, y, rz0), b = fr.p(rx1, y, rz0), c = fr.p(rx1, ly, rz1), d = fr.p(rx0, ly, rz1);
		const run = rz0 - rz1, rise = ly - y, nl = Math.sqrt(run * run + rise * rise);
		P.face([a, b, c, d], fr.n(0, run / nl, rise / nl), [[0, 0], [0, 0], [0, 0], [0, 0]], [0.55, 0.42, 0.28]);
		P.face([a, b, c, d], fr.n(0, -run / nl, -rise / nl), [[0, 0], [0, 0], [0, 0], [0, 0]], [0.45, 0.35, 0.22]);
		// loft wall gap where the ramp arrives
		const mid = fr.p((rx0 + rx1) / 2, 0, (rz0 + rz1) / 2);
		const tilt = Math.atan2(rise, run);   // ramp rises towards -z: positive tilt about local X
		const T = 0.15;
		this.ctx.bphys.box(mid[0], (y + ly) / 2 - T * Math.cos(tilt), mid[2], (rx1 - rx0) / 2, T, nl / 2, L.rot, tilt);
		this.ctx.lightSpots.push({ x: fr.p(0, 0, -4)[0], y: y + H - 0.5, z: fr.p(0, 0, -4)[2], color: 0xffc47a, range: 12, night: true });
		this.stats.barns++;
	}

	private silo(x: number, z: number, floorY: number, r: number, H: number, doorDir: number): void
	{
		const N = 14, t = 0.2;
		const M = this.acc('metal', x, z), P = this.acc('plain', x, z);
		const pw = 2 * r * Math.tan(Math.PI / N) + 0.06;
		const group = 'outer' + (this.uid++);
		const fr0 = new Frame(x, 0, z, 0);
		this.pads.push({ x: x, z: z, r: r + 2, y: floorY - 0.35 });
		// pad + floor
		cyl(P, fr0, 0, floorY - 2.5, 0, 2.5, r + 0.4, r + 0.4, N, [0.6, 0.6, 0.57], true);
		this.ctx.bphys.box(x, floorY - 1.25, z, r * 0.95, 1.25, r * 0.95, 0);
		this.ctx.bphys.box(x, floorY - 1.25, z, r * 0.95, 1.25, r * 0.95, Math.PI / 4);
		for (let i = 0; i < N; i++)
		{
			const a = doorDir + (i / N) * Math.PI * 2;
			const fr = new Frame(x + Math.sin(a) * (r - t / 2), 0, z + Math.cos(a) * (r - t / 2), a);
			const shade = i % 2 ? [0.78, 0.8, 0.82] : [0.72, 0.74, 0.76];
			if (i === 0)
			{
				// door panel: opening up to 2.4 m, the rest of the panel above
				box(M, fr, -pw / 2, floorY + 2.4, -t / 2, pw / 2, floorY + H, t / 2, shade, 'b', 0.25);
				this.col(fr, -pw / 2, floorY + 2.4, -t / 2, pw / 2, floorY + H, t / 2);
				this.door(fr, -pw / 2 + 0.06, floorY + 0.005, 0, 'hinged', pw - 0.12, 2.3, 'Silo door', group, [0.55, 0.57, 0.6]);
			}
			else
			{
				box(M, fr, -pw / 2, floorY, -t / 2, pw / 2, floorY + H, t / 2, shade, 'b', 0.25);
				this.col(fr, -pw / 2, floorY, -t / 2, pw / 2, floorY + H, t / 2);
			}
			// ribs
			box(P, fr, -pw / 2, floorY + 3, t / 2, pw / 2, floorY + 3.15, t / 2 + 0.05, [0.6, 0.6, 0.62], 'b');
			box(P, fr, -pw / 2, floorY + H - 3, t / 2, pw / 2, floorY + H - 2.85, t / 2 + 0.05, [0.6, 0.6, 0.62], 'b');
		}
		// dome roof (outside + inside) and a grain pile
		cyl(M, fr0, 0, floorY + H, 0, r * 0.45, r + 0.2, 0.6, N, [0.82, 0.84, 0.86], false);
		cyl(M, fr0, 0, floorY + H + r * 0.45, 0, 0.6, 0.6, 0.0, 6, [0.82, 0.84, 0.86], false);
		this.ctx.bphys.box(x, floorY + H + 0.1, z, r * 0.8, 0.1, r * 0.8, 0);
		cyl(P, fr0, 0, floorY + 0.01, 0, 1.6, r * 0.75, 0, N, [0.8, 0.68, 0.38], false);
		flatQuad(P, fr0, -r + 0.3, -r + 0.3, r - 0.3, r - 0.3, floorY + 0.012, [0.45, 0.43, 0.4]);
		// outside ladder
		const lf = new Frame(x + Math.sin(doorDir + Math.PI / 2) * (r + 0.12), 0, z + Math.cos(doorDir + Math.PI / 2) * (r + 0.12), doorDir + Math.PI / 2);
		for (const sx of [-0.25, 0.25]) box(P, lf, sx - 0.03, floorY, 0, sx + 0.03, floorY + H, 0.06, [0.4, 0.4, 0.42], 'tb');
		for (let yy = floorY + 0.3; yy < floorY + H; yy += 0.35) box(P, lf, -0.25, yy, 0, 0.25, yy + 0.04, 0.06, [0.4, 0.4, 0.42], 'b');
		this.ctx.lightSpots.push({ x: x, y: floorY + 3, z: z, color: 0xffd08a, range: r * 2, night: true });
		this.stats.silos++;
	}

	private farmstead(R: ORoad, s: number, side: number, seed: number): void
	{
		const rng = makeRng(seed);
		const Lh = this.lot(R, s, side, R.width / 2 + 16, 10, 8);
		const pick = [[0.92, 0.9, 0.84], [0.85, 0.88, 0.9], [0.9, 0.82, 0.62]][Math.floor(rng() * 3)];
		this.house(Lh, pick);
		const Lb = this.lot(R, s + 34 + rng() * 10, side, R.width / 2 + 28, 16, 22);
		this.barn(Lb);
		const p = this.along(R, s + 70);
		const nx = -p.tz * side, nz = p.tx * side;
		for (let k = 0; k < 2 + Math.floor(rng() * 2); k++)
		{
			const off = R.width / 2 + 20 + k * 11;
			const sx = p.x + nx * off, sz = p.z + nz * off;
			const fy = p.y + 0.6;
			this.silo(sx, sz, fy, 3.8 + rng() * 0.8, 13 + rng() * 5, Math.atan2(-nx, -nz));
		}
	}

	// ---- build -----------------------------------------------------------------

	public layout(): void
	{
		// roads, continuing the county's ends along their tangents
		const r9 = this.addRoad('Route 9', 'highway', 16, [[39, -997], [40, -1000], [44, -1120], [30, -1350], [-15, -1580], [-55, -1780], [-60, -1980]], 63.79);
		const pch = this.addRoad('Pacific Coast Highway', 'highway', 16, [[-978, 600], [-980, 600], [-1120, 598], [-1330, 560], [-1580, 480], [-1830, 400], [-2020, 370], [-2150, 365]], 15.68);
		const lake = this.addRoad('Lakeview Road', 'rural', 8, [[-977, -160], [-980, -160], [-1150, -168], [-1420, -150], [-1700, -140], [-1900, -132], [-2080, -120]], 20.17);
		const pchFarm = this.along(pch, this.nearestS(pch, -1830, 400));
		const lakeFarm = this.along(lake, this.nearestS(lake, -1900, -132));
		const farm = this.addRoad('Millbrook Farm Road', 'rural', 8, [[pchFarm.x, pchFarm.z], [-1880, 250], [-1895, 60], [-1905, -60], [lakeFarm.x, lakeFarm.z]], pchFarm.y);

		this.towns = () =>
		{
			// Harlan Ridge: end of Route 9
			const L9 = r9.s[r9.s.length - 1];
			this.gasStation(this.lot(r9, L9 - 330, 1, 8 + 14, 18, 20));
			this.diner(this.lot(r9, L9 - 270, -1, 8 + 9, 18, 10), 'Ridge Diner');
			this.store(this.lot(r9, L9 - 225, 1, 8 + 10, 16, 12), 'Harlan General Store', [0.85, 0.7, 0.2]);
			this.bar(this.lot(r9, L9 - 185, -1, 8 + 10, 14, 11), 'Ridge Tavern');
			this.motel(this.lot(r9, L9 - 120, 1, 8 + 10, 30, 12), 5);
			this.garage(this.lot(r9, L9 - 140, -1, 8 + 10, 14, 12), 'Harlan Auto');
			for (let i = 0; i < 6; i++) this.house(this.lot(r9, L9 - 100 + i * 18 - (i % 2) * 9, i % 2 ? 1 : -1, 8 + 12 + (i > 3 ? 4 : 0), 10, 8), [[0.92, 0.9, 0.84], [0.82, 0.86, 0.9], [0.9, 0.84, 0.66]][i % 3]);
			// Sandy Flats: desert town at the end of PCH
			const LP = pch.s[pch.s.length - 1];
			this.gasStation(this.lot(pch, LP - 420, -1, 8 + 14, 18, 20));
			this.bar(this.lot(pch, LP - 360, 1, 8 + 10, 14, 11), 'Yellow Jack');
			this.store(this.lot(pch, LP - 300, -1, 8 + 10, 16, 12), 'Flats 24/7', [0.2, 0.6, 0.3]);
			this.diner(this.lot(pch, LP - 250, 1, 8 + 9, 18, 10), 'Sandy Flats Diner');
			this.garage(this.lot(pch, LP - 200, -1, 8 + 10, 14, 12), 'Flats Garage');
			this.motel(this.lot(pch, LP - 140, 1, 8 + 10, 24, 12), 4);
			for (let i = 0; i < 8; i++) this.trailer(this.lot(pch, LP - 110 + i * 14, i % 2 ? 1 : -1, 8 + 9 + (i % 4 < 2 ? 0 : 14), 12, 4.2), [[0.9, 0.88, 0.8], [0.75, 0.8, 0.85], [0.85, 0.75, 0.6], [0.7, 0.78, 0.7]][i % 4]);
			// Millbrook: farm hamlet at the end of Lakeview Road
			const LL = lake.s[lake.s.length - 1];
			this.store(this.lot(lake, LL - 140, 1, 4 + 10, 16, 12), 'Millbrook Feed & Seed', [0.3, 0.55, 0.2]);
			this.bar(this.lot(lake, LL - 95, -1, 4 + 10, 14, 11), 'The Grain Bin');
			this.house(this.lot(lake, LL - 55, 1, 4 + 10, 10, 8), [0.92, 0.9, 0.84]);
			this.house(this.lot(lake, LL - 35, -1, 4 + 10, 10, 8), [0.85, 0.88, 0.9]);
			// farmsteads along the country roads
			this.farmstead(lake, 160, 1, 11);
			this.farmstead(lake, 470, -1, 12);
			this.farmstead(lake, 760, 1, 13);
			this.farmstead(farm, 120, 1, 14);
			this.farmstead(farm, 330, -1, 15);
			this.farmstead(pch, 300, 1, 16);
			this.farmstead(pch, 640, -1, 17);
			this.farmstead(r9, 260, -1, 18);
			this.farmstead(r9, 520, 1, 19);
		};
	}

	public towns: () => void = () => { /* set by layout() */ };

	private nearestS(R: ORoad, x: number, z: number): number
	{
		let best = 1e9, bs = 0;
		for (let i = 0; i < R.x.length; i++) { const d = (R.x[i] - x) * (R.x[i] - x) + (R.z[i] - z) * (R.z[i] - z); if (d < best) { best = d; bs = R.s[i]; } }
		return bs;
	}

	// ---- [v55] new cities, Dust Hollow and the Westgate border ---------------------

	/** Street positions for a grid city. */
	private gridSpec(cx: number, cz: number, nx: number, nz: number, B: number): { xs: number[]; zs: number[] }
	{
		const xs: number[] = [], zs: number[] = [];
		for (let i = 0; i <= nx; i++) xs.push(Math.round(cx + (i - nx / 2) * B));
		for (let j = 0; j <= nz; j++) zs.push(Math.round(cz + (j - nz / 2) * B));
		return { xs: xs, zs: zs };
	}

	private gridStreets(name: string, g: { xs: number[]; zs: number[] }, streetNames: string[]): void
	{
		const x0 = g.xs[0], x1 = g.xs[g.xs.length - 1], z0 = g.zs[0], z1 = g.zs[g.zs.length - 1];
		let k = 0;
		const nm = () => name + ' ' + (streetNames[k++ % streetNames.length]);
		for (const z of g.zs) this.addRoad(nm(), 'rural', 10, [[x0 - 6, z], [x1 + 6, z]], Math.max(1.2, this.natural(x0 - 6, z)));
		for (const x of g.xs) this.addRoad(nm(), 'rural', 10, [[x, z0 - 6], [x, z1 + 6]], Math.max(1.2, this.natural(x, z0 - 6)));
	}

	/** True when a w x d footprint at (x, z) keeps clear of roads, pads and steep ground. */
	private clearFor(x: number, z: number, w: number, d: number): boolean
	{
		const rr = Math.sqrt(w * w + d * d) / 2;
		if (this.roadDist(x, z) < Math.min(w, d) / 2 + 1.5) return false;
		for (const P of this.pads)
		{
			const dx = P.x - x, dz = P.z - z, lim = P.r + rr - 2;
			if (dx * dx + dz * dz < lim * lim) return false;
		}
		const h = [this.natural(x - w / 2, z - d / 2), this.natural(x + w / 2, z - d / 2), this.natural(x - w / 2, z + d / 2), this.natural(x + w / 2, z + d / 2)];
		const lo = Math.min(h[0], h[1], h[2], h[3]), hi = Math.max(h[0], h[1], h[2], h[3]);
		return hi - lo < 4 && lo > 1.5 && this.coastDist(x, z) > 60;
	}

	/** Awning over the front door and AC units on a flat roof. */
	private dress(L: Lot, w: number, d: number, H: number, awning: number[] | null, ac: boolean): void
	{
		const fr = this.frameOf(L), P = this.acc('plain', L.x, L.z), y = L.floorY;
		if (awning)
		{
			box(P, fr, -Math.min(w / 2 - 0.4, 4), y + 2.7, d / 2, Math.min(w / 2 - 0.4, 4), y + 2.85, d / 2 + 1.8, awning);
			box(P, fr, -Math.min(w / 2 - 0.4, 4), y + 2.35, d / 2 + 1.7, Math.min(w / 2 - 0.4, 4), y + 2.85, d / 2 + 1.8, awning, 'b');
		}
		if (ac)
		{
			const n = w > 13 ? 2 : 1;
			for (let i = 0; i < n; i++)
			{
				const lx = (i - (n - 1) / 2) * 5, lz = -d / 4;
				box(P, fr, lx - 0.7, y + H + 0.3, lz - 0.6, lx + 0.7, y + H + 1.3, lz + 0.6, [0.72, 0.73, 0.74], 'b');
				box(P, fr, lx - 0.45, y + H + 1.3, lz - 0.45, lx + 0.45, y + H + 1.36, lz + 0.45, [0.3, 0.3, 0.32], 'b');
			}
		}
	}

	private office(L: Lot, label: string, wall: number[], sign: number[]): void
	{
		const fr = this.shell(L, { w: 14, d: 12, h: 7.2, mat: 'brick', wall: wall, trim: [0.22, 0.22, 0.24], roof: 'flat', roofCol: [0.4, 0.4, 0.42], door: 'double', label: label, floor: [0.7, 0.68, 0.64], sign: sign });
		this.counter(fr, L, -6, 3.0, -2.5, 3.8, 1.05, [0.35, 0.3, 0.28]);
		this.table(fr, L, 2, -2); this.table(fr, L, -2.5, -2.5); this.table(fr, L, 4.5, 1.5);
		this.dress(L, 14, 12, 7.2, null, true);
	}

	private shop(L: Lot, label: string, sign: number[]): void
	{
		const fr = this.shell(L, { w: 12, d: 10, h: 4, mat: 'concrete', wall: [0.88, 0.84, 0.76], trim: [0.2, 0.2, 0.22], roof: 'flat', roofCol: [0.5, 0.5, 0.5], door: 'double', label: label, floor: [0.78, 0.76, 0.72], sign: sign });
		this.counter(fr, L, -5.2, 1.8, -2.4, 2.6, 1.0, sign);
		this.shelves(fr, L, -1, 5, -2.5);
		this.dress(L, 12, 10, 4, sign, true);
	}

	/** Roofless broken walls for Dust Hollow. */
	private ruin(L: Lot, w: number, d: number, seed: number): void
	{
		const rng = makeRng(seed), fr = this.frameOf(L), A = this.acc('concrete', L.x, L.z), P = this.acc('plain', L.x, L.z), y = L.floorY;
		const c = [0.78, 0.7, 0.58], t = 0.3;
		this.solid(P, fr, -w / 2, y - 2, -d / 2, w / 2, y, d / 2, [0.6, 0.55, 0.48], 'b');
		const wall = (x0: number, z0: number, x1: number, z1: number) =>
		{
			const along = Math.abs(x1 - x0) > Math.abs(z1 - z0), len = along ? x1 - x0 : z1 - z0, n = Math.max(1, Math.round(Math.abs(len) / 2.5));
			for (let i = 0; i < n; i++)
			{
				if (rng() < 0.18) continue;   // holes
				const a = i / n, b = (i + 1) / n, hh = 0.8 + rng() * 2.6;
				if (along) this.solid(A, fr, x0 + len * a, y, z0, x0 + len * b, y + hh, z0 + t, c, 'b', 0.25);
				else this.solid(A, fr, x0, y, z0 + len * a, x0 + t, y + hh, z0 + len * b, c, 'b', 0.25);
			}
		};
		wall(-w / 2, -d / 2, w / 2, -d / 2); wall(-w / 2, d / 2 - t, -1, d / 2 - t); wall(1.4, d / 2 - t, w / 2, d / 2 - t);
		wall(-w / 2, -d / 2, -w / 2, d / 2); wall(w / 2 - t, -d / 2, w / 2 - t, d / 2);
		for (let i = 0; i < 4; i++) box(P, fr, -w / 2 + rng() * w, y, -d / 2 + rng() * d, -w / 2 + rng() * w + 0.8, y + 0.35, -d / 2 + rng() * d + 0.8, [0.55, 0.5, 0.42], 'b');   // rubble
		this.stats.buildings++;
	}

	/** Fills a grid city's blocks. Lots face their street. */
	private fillCity(city: string, g: { xs: number[]; zs: number[] }, max: number, seed: number, shops: string[]): number
	{
		const rng = makeRng(seed);
		const kinds = [
			{ k: 'store', w: 16, d: 12, p: 0.13 }, { k: 'diner', w: 18, d: 10, p: 0.08 }, { k: 'bar', w: 14, d: 11, p: 0.08 },
			{ k: 'garage', w: 14, d: 12, p: 0.09 }, { k: 'office', w: 14, d: 12, p: 0.2 }, { k: 'shop', w: 12, d: 10, p: 0.2 }, { k: 'house', w: 10, d: 8, p: 0.22 },
		];
		const pickKind = () => { let r = rng(); for (const K of kinds) { if (r < K.p) return K; r -= K.p; } return kinds[kinds.length - 1]; };
		const cand: { street: number; along: number; side: number; ew: boolean }[] = [];
		for (const z of g.zs) for (let x = g.xs[0] + 12; x < g.xs[g.xs.length - 1] - 8; x += 21) for (const sd of [-1, 1]) cand.push({ street: z, along: x, side: sd, ew: true });
		for (const x of g.xs) for (let z = g.zs[0] + 12; z < g.zs[g.zs.length - 1] - 8; z += 21) for (const sd of [-1, 1]) cand.push({ street: x, along: z, side: sd, ew: false });
		for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
		const walls = [[0.86, 0.8, 0.7], [0.74, 0.6, 0.5], [0.8, 0.82, 0.84], [0.62, 0.5, 0.42], [0.9, 0.88, 0.8]];
		const signs = [[0.85, 0.15, 0.12], [0.1, 0.45, 0.85], [0.2, 0.6, 0.3], [0.95, 0.7, 0.1], [0.55, 0.2, 0.6]];
		let built = 0, n = 0;
		for (const C of cand)
		{
			if (built >= max) break;
			const K = pickKind();
			const off = 5 + K.d / 2 + 2.5;
			// keep away from the cross streets
			const crosses = C.ew ? g.xs : g.zs;
			let nearCross = false;
			for (const q of crosses) if (Math.abs(C.along - q) < K.w / 2 + 7.5) { nearCross = true; break; }
			if (nearCross) continue;
			let x: number, z: number, rot: number;
			if (C.ew) { x = C.along; z = C.street + C.side * off; rot = C.side > 0 ? Math.PI : 0; }
			else { z = C.along; x = C.street + C.side * off; rot = C.side > 0 ? -Math.PI / 2 : Math.PI / 2; }
			if (!this.clearFor(x, z, K.w, K.d)) continue;
			const L = this.freeLot(x, z, rot, K.w, K.d);
			const label = shops[(n++) % shops.length];
			const sign = signs[Math.floor(rng() * signs.length)], wall = walls[Math.floor(rng() * walls.length)];
			switch (K.k)
			{
				case 'store': this.store(L, label, sign); this.dress(L, 16, 12, 4.2, sign, true); break;
				case 'diner': this.diner(L, city + ' Diner'); this.dress(L, 18, 10, 3.8, [0.85, 0.15, 0.12], true); break;
				case 'bar': this.bar(L, label); break;
				case 'garage': this.garage(L, city + ' Auto'); this.dress(L, 14, 12, 5, null, true); break;
				case 'office': this.office(L, label, wall, sign); break;
				case 'shop': this.shop(L, label, sign); break;
				default: this.house(L, wall);
			}
			built++;
		}
		return built;
	}

	private extraCities(): void
	{
		const low = this.low;
		const per = low ? 14 : 30;
		const streetNames = ['1st St', '2nd St', '3rd St', '4th St', 'Main St', 'Oak Ave', 'Pine Ave', 'Elm Ave', 'Market St', 'Bay St'];
		const r9 = this.roads[0], pch = this.roads[1], lake = this.roads[2];
		const onRoad = (R: ORoad, x: number, z: number) => { const p = this.along(R, this.nearestS(R, x, z)); return [p.x, p.z, p.y]; };

		// grids first, then the highways that reach them
		const gPC = this.gridSpec(-1460, 735, 3, 2, 64);     // Port Calder, on the south-west coast
		const gRM = this.gridSpec(-2760, -1500, 4, 3, 66);   // Redmond, far west
		const gKH = this.gridSpec(-1820, -2300, 3, 3, 66);   // Kessler Heights, north-west
		const gNG = this.gridSpec(480, -2500, 3, 3, 64);     // Northgate, north
		this.gridStreets('Calder', gPC, streetNames);
		this.gridStreets('Redmond', gRM, streetNames);
		this.gridStreets('Kessler', gKH, streetNames);
		this.gridStreets('Northgate', gNG, streetNames);

		// Calder Avenue: PCH south into Port Calder
		const pc0 = onRoad(pch, -1460, 520);
		this.addRoad('Calder Avenue', 'highway', 14, [[pc0[0], pc0[1]], [-1460, 600], [-1460, gPC.zs[0]]], pc0[2]);
		// Route 9 North: Harlan Ridge on to the desert
		const r9e = this.along(r9, r9.s[r9.s.length - 1]);
		const north = this.addRoad('Route 9 North', 'highway', 16, [[r9e.x, r9e.z], [-62, -2100], [-70, -2250], [-150, -2450], [-300, -2650], [-400, -2850], [-420, -3000]], r9e.y);
		// Northgate Road
		const ng0 = onRoad(north, -68, -2200);
		this.addRoad('Northgate Road', 'highway', 14, [[ng0[0], ng0[1]], [120, -2290], [280, -2370], [gNG.xs[0], gNG.zs[1]]], ng0[2]);
		// Kessler Highway
		const kh0 = onRoad(north, -62, -2100);
		const kess = this.addRoad('Kessler Highway', 'highway', 16, [[kh0[0], kh0[1]], [-400, -2150], [-900, -2200], [-1400, -2250], [gKH.xs[gKH.xs.length - 1], gKH.zs[1]]], kh0[2]);
		// Redmond Highway: Kessler Heights to Redmond
		const rmh = this.addRoad('Redmond Highway', 'highway', 16, [[gKH.xs[0], gKH.zs[2]], [-2150, -2150], [-2450, -1850], [-2650, -1680], [gRM.xs[2], gRM.zs[0]]], this.natural(gKH.xs[0], gKH.zs[2]));
		// Redmond Road: Lakeview Road's west end down to Redmond
		const le = this.along(lake, lake.s[lake.s.length - 1]);
		const rmr = this.addRoad('Redmond Road', 'rural', 8, [[le.x, le.z], [-2180, -200], [-2330, -500], [-2560, -950], [-2700, -1300], [gRM.xs[1], gRM.zs[gRM.zs.length - 1]]], le.y);
		// Dust Hollow street and the Westgate Highway
		const hollow = this.addRoad('Hollow Street', 'rural', 8, [[DESERT.x - 230, DESERT.z + 60], [DESERT.x, DESERT.z + 60], [DESERT.x + 230, DESERT.z + 60]], this.natural(DESERT.x - 230, DESERT.z + 60));
		const pe = this.along(pch, pch.s[pch.s.length - 1]);
		this.addRoad('Westgate Highway', 'highway', 16, [[pe.x, pe.z], [-2500, 320], [-2800, 262], [-3000, 236], [BORDER.x, BORDER.z], [BORDER.wallX, BORDER.z], [BORDER.wallX - 110, BORDER.z]], pe.y);
		// [v79] freeways and the new districts' streets, before the junctions are reconciled
		let freeways: string[] = [];
		try { freeways = addFreeways(this, gPC, gRM, gKH, gNG); } catch (e) { console.warn('[Realism] freeways failed', e); }
		const districtPlan = planDistricts(this, gPC, gRM, gKH, gNG);
		this.reconcileJunctions(3);   // [v55.1] flush crossings and joins (Route 9, PCH and Lakeview stay put)

		// [v79] downtown cores first (towers, sidewalks, street lights), then the shops fill in around them
		const cores: [string, { xs: number[]; zs: number[] }, number, number][] = [['Port Calder', gPC, 511, 0.8], ['Redmond', gRM, 512, 1.0], ['Kessler Heights', gKH, 513, 1.15], ['Northgate', gNG, 514, 0.9]];
		for (const c of cores) { try { upgradeCityCore(this, c[0], c[1], this.seed + c[2], c[3]); } catch (e) { console.warn('[Realism] city core failed: ' + c[0], e); } }

		// buildings
		this.fillCity('Port Calder', gPC, per, this.seed + 501, ['Calder Fish Market', 'Harbor Supply', 'Bayside Bar', 'Calder Pharmacy', 'Anchor Pawn', 'Port Calder Bank', 'Dockside Liquor', 'Sea Breeze Laundry', 'Calder Hardware', 'Tidewater Office']);
		this.fillCity('Redmond', gRM, per + (low ? 2 : 6), this.seed + 502, ['Redmond Market', 'Red Rock Bar', 'Redmond Bank', 'Cutz Barbershop', 'Redmond Pharmacy', 'Western Wear', 'Redmond Realty', 'Corner Deli', 'Pawn & Gold', 'Redmond Hardware']);
		this.fillCity('Kessler Heights', gKH, per, this.seed + 503, ['Heights Grocery', 'The Summit Lounge', 'Kessler Bank', 'Heights Pharmacy', 'Kessler Insurance', 'Uptown Nails', 'Kessler Liquor', 'Peak Fitness', 'Heights Hardware']);
		this.fillCity('Northgate', gNG, per, this.seed + 504, ['Northgate Market', 'North Star Bar', 'Northgate Bank', 'Frost Pharmacy', 'Northgate Outfitters', 'Gate City Pawn', 'Polar Laundry', 'Northgate Hardware']);
		// Port Calder pier
		{
			const F0 = new Frame(0, 0, 0, 0), P = this.acc('plain', -1460, 900);
			const z0 = gPC.zs[gPC.zs.length - 1] + 8, z1 = 1010, py = Math.max(2.2, this.natural(-1460, z0) + 0.2);
			this.solid(P, F0, -1466, py - 0.4, z0, -1454, py, z1, [0.5, 0.38, 0.26], 'b');
			for (let z = z0 + 6; z < z1; z += 12) for (const x of [-1465.5, -1454.5]) box(P, F0, x - 0.3, py - 9, z - 0.3, x + 0.3, py, z + 0.3, [0.35, 0.27, 0.2], 'tb');
			for (let z = z0 + 20; z < z1; z += 40) this.ctx.lightSpots.push({ x: -1460, y: py + 4, z: z, color: 0xffd9a0, range: 14, night: true });
		}

		// [v79] suburbs, Vista Ridge mansions and Dry Creek
		try { buildDistricts(this, districtPlan); } catch (e) { console.warn('[Realism] districts failed', e); }
		void freeways;

		// north farms
		this.farmstead(kess, 600, -1, 31);
		this.farmstead(kess, 1150, 1, 32);
		if (!low) { this.farmstead(rmr, 520, -1, 33); this.farmstead(rmh, 300, 1, 34); }

		// Dust Hollow: trailers and broken buildings in the desert
		{
			const rng = makeRng(this.seed + 600);
			const Lh = hollow.s[hollow.s.length - 1];
			const nT = low ? 6 : 12;
			let k = 0;
			for (let s = 20; s < Lh - 20 && k < nT; s += 34)
			{
				const side = k % 2 ? 1 : -1;
				const p = this.along(hollow, s), off = 4 + 9 + (k % 4 < 2 ? 0 : 12);
				const x = p.x - p.tz * side * off, z = p.z + p.tx * side * off;
				if (!this.clearFor(x, z, 12, 4.2)) { k++; continue; }
				this.trailer(this.lot(hollow, s, side, off, 12, 4.2), [[0.86, 0.8, 0.66], [0.75, 0.72, 0.62], [0.8, 0.7, 0.55]][k % 3]);
				k++;
			}
			const nR = low ? 3 : 6;
			for (let i = 0; i < nR; i++)
			{
				const a = rng() * Math.PI * 2, r = 70 + rng() * 120;
				const x = DESERT.x + Math.cos(a) * r, z = DESERT.z + Math.sin(a) * r;
				if (!this.clearFor(x, z, 12, 10)) continue;
				this.ruin(this.freeLot(x, z, rng() * Math.PI * 2, 12, 10), 10 + rng() * 4, 8 + rng() * 3, this.seed + 610 + i);
			}
			const gs = { x: DESERT.x + 40, z: DESERT.z + 60 - 30 };
			if (this.clearFor(gs.x, gs.z, 18, 20)) this.gasStation(this.freeLot(gs.x, gs.z, Math.PI, 18, 20));
			const bx = DESERT.x - 60, bz = DESERT.z + 60 + 19;
			if (this.clearFor(bx, bz, 14, 11)) this.bar(this.freeLot(bx, bz, Math.PI, 14, 11), 'The Dusty Spur');
		}

		this.westgate();

		// map labels
		const mid = (g: { xs: number[]; zs: number[] }) => ({ x: (g.xs[0] + g.xs[g.xs.length - 1]) / 2, z: (g.zs[0] + g.zs[g.zs.length - 1]) / 2 });
		this.extraTowns.push(
			{ name: 'Port Calder', x: mid(gPC).x, z: mid(gPC).z },
			{ name: 'Redmond', x: mid(gRM).x, z: mid(gRM).z },
			{ name: 'Kessler Heights', x: mid(gKH).x, z: mid(gKH).z },
			{ name: 'Northgate', x: mid(gNG).x, z: mid(gNG).z },
			{ name: 'Dust Hollow', x: DESERT.x, z: DESERT.z },
			{ name: 'Westgate Border', x: BORDER.x, z: BORDER.z },
		);
	}

	/** Westgate: a continuous wall along x = BORDER.wallX with a gated crossing, customs and border patrol. */
	private westgate(): void
	{
		const WX = BORDER.wallX, GZ = BORDER.z, T = 0.7, WH = 7;
		const F0 = new Frame(0, 0, 0, 0);
		const lane = 8, island = 1;
		const gapA = GZ - island - lane, gapB = GZ + island + lane;
		const zStart = OUTER_NORTH + 150, zEnd = HALF - 150, SEG = 12;
		const wallCol = [0.72, 0.7, 0.66], capCol = [0.55, 0.54, 0.52];
		const seg = (z0: number, z1: number) =>
		{
			if (z1 - z0 < 0.5) return;
			const h0 = this.height(WX, z0), h1 = this.height(WX, z1), hm = this.height(WX, (z0 + z1) / 2);
			const lo = Math.min(h0, h1, hm), hi = Math.max(h0, h1, hm);
			const A = this.acc('concrete', WX, (z0 + z1) / 2), P = this.acc('plain', WX, (z0 + z1) / 2);
			this.solid(A, F0, WX - T / 2, lo - 3, z0, WX + T / 2, hi + WH, z1, wallCol, 'b', 0.25);
			box(P, F0, WX - T / 2 - 0.15, hi + WH, z0, WX + T / 2 + 0.15, hi + WH + 0.35, z1, capCol, 'b');
		};
		for (let z = zStart; z < gapA; z += SEG) seg(z, Math.min(z + SEG, gapA));
		for (let z = gapB; z < zEnd; z += SEG) seg(z, Math.min(z + SEG, zEnd));
		// island between the lanes and gate posts
		const gy = this.height(WX, GZ) + 0.12;
		const P = this.acc('plain', WX, GZ);
		this.solid(P, F0, WX - 1.5, gy - 0.5, GZ - island, WX + 1.5, gy + 1.2, GZ + island, [0.85, 0.75, 0.2], 'b');
		for (const z of [gapA, GZ, gapB]) this.solid(P, F0, WX - 0.5, gy, z - 0.35, WX + 0.5, gy + WH + 1.5, z + 0.35, [0.4, 0.4, 0.42], 'b');
		// sign beam over the crossing
		box(P, F0, WX - 0.6, gy + WH + 1.5, gapA - 0.35, WX + 0.6, gy + WH + 3.2, gapB + 0.35, [0.1, 0.3, 0.6]);
		// rollup gates, police / border patrol only
		const gf = new Frame(WX, 0, 0, Math.PI / 2);   // local x runs along world -z
		const group = 'outer' + (this.uid++);
		for (const zc of [GZ - island - lane / 2, GZ + island + lane / 2])
		{
			const f = new Frame(WX, 0, zc, Math.PI / 2);
			this.door(f, -(lane - 0.4) / 2, gy - 0.01, 0, 'rollup', lane - 0.4, 4.6, 'Westgate border gate', group, [0.55, 0.57, 0.6], true);
		}
		void gf;
		// lights along the crossing
		for (const dz of [-14, 14]) for (const dx of [-20, 20]) this.ctx.lightSpots.push({ x: WX + dx, y: gy + 8, z: GZ + dz, color: 0xf4f8ff, range: 22, night: true });
		for (let z = zStart + 60; z < zEnd; z += 180) if (Math.abs(z - GZ) > 60) this.ctx.lightSpots.push({ x: WX + 3, y: this.height(WX, z) + WH + 1, z: z, color: 0xffe0b0, range: 18, night: true });
		// inspection canopy over the road, east of the gate
		const cx0 = WX + 36, cx1 = WX + 66, cy = this.height(WX + 50, GZ) + 0.12;
		const M = this.acc('metal', WX + 50, GZ);
		box(M, F0, cx0, cy + 6, GZ - 11, cx1, cy + 6.6, GZ + 11, [0.92, 0.92, 0.9]);
		box(P, F0, cx0, cy + 6.3, GZ + 10.98, cx1, cy + 6.6, GZ + 11.05, [0.1, 0.3, 0.6]);
		for (const x of [cx0 + 1, cx1 - 1]) for (const z of [GZ - 10.4, GZ + 10.4]) this.solid(P, F0, x - 0.3, cy, z - 0.3, x + 0.3, cy + 6, z + 0.3, [0.85, 0.85, 0.85], 'tb');
		this.ctx.lightSpots.push({ x: (cx0 + cx1) / 2, y: cy + 5.6, z: GZ, color: 0xf4f8ff, range: 18, night: true });
		// gate booths
		for (const sd of [-1, 1])
		{
			const L = this.freeLot(WX + 26, GZ + sd * 13, sd > 0 ? Math.PI : 0, 3.6, 3.6);
			this.shell(L, { w: 3.6, d: 3.6, h: 2.8, mat: 'concrete', wall: [0.9, 0.9, 0.88], trim: [0.1, 0.3, 0.6], roof: 'flat', roofCol: [0.5, 0.5, 0.5], door: 'hinged', label: 'Gate booth', floor: [0.6, 0.6, 0.6], leo: true });
		}
		// customs terminal (north of the road) and border patrol (south)
		const Lc = this.freeLot(WX + 90, GZ + 34, Math.PI, 24, 14);
		const cf = this.shell(Lc, { w: 24, d: 14, h: 5, mat: 'concrete', wall: [0.86, 0.86, 0.84], trim: [0.1, 0.3, 0.6], roof: 'flat', roofCol: [0.45, 0.45, 0.46], door: 'double', doorW: 3, label: 'Westgate Customs', floor: [0.8, 0.8, 0.78], sign: [0.1, 0.3, 0.6] });
		for (let x = -9; x <= 3; x += 4) this.counter(cf, Lc, x, -1.2, x + 2.6, -0.4, 1.1, [0.3, 0.32, 0.36]);
		this.table(cf, Lc, 7, 2.5); this.table(cf, Lc, 7, -3);
		this.dress(Lc, 24, 14, 5, [0.1, 0.3, 0.6], true);
		const Lp = this.freeLot(WX + 80, GZ - 34, 0, 18, 12);
		const pf = this.shell(Lp, { w: 18, d: 12, h: 4.5, mat: 'brick', wall: [0.78, 0.74, 0.66], trim: [0.1, 0.2, 0.15], roof: 'flat', roofCol: [0.4, 0.4, 0.4], door: 'hinged', label: 'Border Patrol', floor: [0.62, 0.62, 0.6], sign: [0.15, 0.4, 0.2], leo: true });
		this.counter(pf, Lp, -7.5, 1.5, -3.5, 2.3, 1.1, [0.25, 0.25, 0.28]);
		this.table(pf, Lp, 2, -2); this.table(pf, Lp, 5.5, -2); this.shelves(pf, Lp, 2, 8, 3.5);
		this.dress(Lp, 18, 12, 4.5, null, true);
		const Lg = this.freeLot(WX + 108, GZ - 36, 0, 14, 12);
		this.shell(Lg, { w: 14, d: 12, h: 5, mat: 'metal', wall: [0.6, 0.62, 0.58], trim: [0.15, 0.4, 0.2], roof: 'flat', roofCol: [0.5, 0.5, 0.48], door: 'rollup', doorW: 5, doorH: 4.2, label: 'Border Patrol garage', floor: [0.5, 0.5, 0.5], leo: true });
		// outbound booth on the far side
		const Lo = this.freeLot(WX - 30, GZ - 13, 0, 3.6, 3.6);
		this.shell(Lo, { w: 3.6, d: 3.6, h: 2.8, mat: 'concrete', wall: [0.9, 0.9, 0.88], trim: [0.6, 0.2, 0.1], roof: 'flat', roofCol: [0.5, 0.5, 0.5], door: 'hinged', label: 'Outbound booth', floor: [0.6, 0.6, 0.6], leo: true });
	}

	public planFields(): void
	{
		const rng = makeRng(this.seed + 5);
		const FW = 140, FD = 96;
		const zones: Rect[] = [
			{ x0: -2350, x1: -1100, z0: -700, z1: 820 },   // west farm belt
			{ x0: -1000, x1: 600, z0: -1600, z1: -1080 },  // north farm belt
			{ x0: -1000, x1: 560, z0: -2080, z1: -1640 },  // [v55] north countryside
			{ x0: -3300, x1: -2500, z0: -1100, z1: -100 }, // [v55] far west farms
		];
		const maxFields = this.low ? 20 : 34;
		for (const Z of zones)
		{
			for (let z = Z.z0; z + FD <= Z.z1; z += FD + 24)
			{
				for (let x = Z.x0; x + FW <= Z.x1; x += FW + 24)
				{
					if (this.fields.length >= maxFields) return;
					const cx = x + FW / 2, cz = z + FD / 2;
					if (this.outDist(cx, cz) < 110) continue;
					if (this.roadDist(cx, cz) < 95) continue;
					let clash = false;
					for (const P of this.pads) if (Math.abs(P.x - cx) < FW / 2 + P.r + 10 && Math.abs(P.z - cz) < FD / 2 + P.r + 10) { clash = true; break; }
					if (clash) continue;
					const hs = [this.natural(x, z), this.natural(x + FW, z), this.natural(x, z + FD), this.natural(x + FW, z + FD)];
					if (Math.max.apply(null, hs) - Math.min.apply(null, hs) > 9 || Math.min.apply(null, hs) < 2) continue;
					if (rng() < 0.2) continue;
					this.fields.push({ x0: x, x1: x + FW, z0: z, z1: z + FD, crop: rng() < 0.62 ? 0 : (rng() < 0.6 ? 1 : 2) });
				}
			}
		}
	}

	private fieldAt(x: number, z: number): number
	{
		for (let i = 0; i < this.fields.length; i++) { const f = this.fields[i]; if (x >= f.x0 - 2 && x <= f.x1 + 2 && z >= f.z0 - 2 && z <= f.z1 + 2) return i; }
		return -1;
	}

	// ---- terrain ---------------------------------------------------------------

	private grid(R: Rect): { nx: number; nz: number; h: Float32Array }
	{
		const nx = Math.round((R.x1 - R.x0) / CELL8), nz = Math.round((R.z1 - R.z0) / CELL8);
		const name = R === WEST_RECT ? 'west' : 'north';
		// [v80] baked terrain (build/assets/terrain/terrain-v80.js), spot-checked against the procedural height
		let h: Float32Array = null as any;
		try
		{
			const baked = decodeBakedGrid(name, (this.ctx.data as any).seed || 1337, nx + 1, nz + 1);
			if (baked)
			{
				const rng = makeRng(this.seed + 5150);
				let ok = true;
				for (let k = 0; k < 40 && ok; k++)
				{
					const i = Math.floor(rng() * (nx + 1)), j = Math.floor(rng() * (nz + 1));
					if (Math.abs(this.height(R.x0 + i * CELL8, R.z0 + j * CELL8) - baked[j * (nx + 1) + i]) > 0.03) ok = false;
				}
				if (ok) { h = baked; BAKE_STATUS.outer = 'baked'; }
				else { BAKE_STATUS.outer = 'stale-fallback'; console.warn('[Realism] baked outer terrain does not match; generating it'); }
			}
		}
		catch (e) { h = null as any; BAKE_STATUS.outer = 'error-fallback'; }
		if (!h)
		{
			h = new Float32Array((nx + 1) * (nz + 1));
			for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) h[j * (nx + 1) + i] = this.height(R.x0 + i * CELL8, R.z0 + j * CELL8);
		}
		this.grids.push({ R: R, nx: nx, nz: nz, h: h });
		return { nx: nx, nz: nz, h: h };
	}

	private grids: { R: Rect; nx: number; nz: number; h: Float32Array }[] = [];

	/** [v80] Cheap height for runtime callers (NPCs, minimap, props): bilinear read of the terrain grid
	 *  (the same grid the mesh and the collider are built from); exact height() outside the grids. */
	public heightFast(x: number, z: number): number
	{
		for (let g = 0; g < this.grids.length; g++)
		{
			const G = this.grids[g], R = G.R;
			if (x < R.x0 || x > R.x1 || z < R.z0 || z > R.z1) continue;
			const fx = clampN((x - R.x0) / CELL8, 0, G.nx - 1e-6), fz = clampN((z - R.z0) / CELL8, 0, G.nz - 1e-6);
			const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, row = G.nx + 1, k = j * row + i;
			const a = G.h[k], b = G.h[k + 1], c = G.h[k + row], d = G.h[k + row + 1];
			return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
		}
		return this.height(x, z);
	}

	private terrainColor(x: number, z: number, h: number, slope: number, out: number[]): void
	{
		const data = this.ctx.data;
		const n = fbm(x / 160, z / 160, this.seed + 21, 2) * 0.5 + 0.5;
		let r = lerp(0.34, 0.49, n), g = lerp(0.47, 0.52, n), b = lerp(0.21, 0.28, n);
		// Sandy Flats side (south-west): drier, sandier
		const dry = smooth(150, 450, z) * smooth(-1300, -1700, x);
		// [v55] Dust Hollow (far north): desert
		const ddx = x - DESERT.x, ddz = z - DESERT.z;
		const dry2 = 1 - smooth(DESERT.r, DESERT.r + 420, Math.sqrt(ddx * ddx + ddz * ddz));
		const dryAll = Math.max(dry, dry2);
		r = lerp(r, 0.68, dryAll * 0.8); g = lerp(g, 0.6, dryAll * 0.8); b = lerp(b, 0.4, dryAll * 0.8);
		const f = this.fieldAt(x, z);
		if (f >= 0)
		{
			const crop = this.fields[f].crop;
			if (crop === 0) { r = 0.62; g = 0.52; b = 0.3; } else if (crop === 1) { r = 0.42; g = 0.36; b = 0.24; } else { r = 0.36; g = 0.28; b = 0.2; }
		}
		const rock = Math.max(smooth(0.55, 0.9, slope), smooth(95, 150, h));
		r = lerp(r, 0.46, rock); g = lerp(g, 0.44, rock); b = lerp(b, 0.4, rock);
		const snow = smooth(175, 215, h);
		r = lerp(r, 0.93, snow); g = lerp(g, 0.94, snow); b = lerp(b, 0.96, snow);
		const beach = 1 - smooth(0.5, 3.5, h);
		r = lerp(r, 0.76, beach); g = lerp(g, 0.7, beach); b = lerp(b, 0.52, beach);
		// match the county's colours at the seam
		const w = 1 - smooth(0, 120, this.outDist(x, z));
		if (w > 0)
		{
			const gx = Math.round((clampN(x, -HALF, HALF) + HALF) / 4), gz = Math.round((clampN(z, -HALF, HALF) + HALF) / 4);
			const VERTS = Math.round(Math.sqrt(data.heights.length));
			const o = (clampN(gz, 0, VERTS - 1) * VERTS + clampN(gx, 0, VERTS - 1)) * 3;
			r = lerp(r, data.colors[o], w); g = lerp(g, data.colors[o + 1], w); b = lerp(b, data.colors[o + 2], w);
		}
		out[0] = r; out[1] = g; out[2] = b;
	}

	private buildTerrain(R: Rect, G: { nx: number; nz: number; h: Float32Array }, baker: any): void
	{
		const CH = 64, row0 = G.nx + 1;
		const H = (i: number, j: number) => G.h[clampN(j, 0, G.nz) * row0 + clampN(i, 0, G.nx)];
		const c3 = [0, 0, 0];
		for (let cz = 0; cz < G.nz; cz += CH)
		{
			for (let cx = 0; cx < G.nx; cx += CH)
			{
				const ni = Math.min(CH, G.nx - cx), nj = Math.min(CH, G.nz - cz);
				const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
				for (let j = 0; j <= nj; j++)
				{
					for (let i = 0; i <= ni; i++)
					{
						const gi = cx + i, gj = cz + j;
						const x = R.x0 + gi * CELL8, z = R.z0 + gj * CELL8, h = H(gi, gj);
						let nx = -(H(gi + 1, gj) - H(gi - 1, gj)) / (2 * CELL8), ny = 1, nz = -(H(gi, gj + 1) - H(gi, gj - 1)) / (2 * CELL8);
						const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
						nx /= nl; ny /= nl; nz /= nl;
						pos.push(x, h, z); nor.push(nx, ny, nz); uv.push(x / 6, z / 6);
						this.terrainColor(x, z, h, 1 - ny, c3);
						col.push(c3[0], c3[1], c3[2]);
					}
				}
				const row = ni + 1;
				for (let j = 0; j < nj; j++)
					for (let i = 0; i < ni; i++)
					{
						const a = j * row + i, b = a + 1, c = a + row + 1, d = a + row;
						idx.push(a, c, b, a, d, c);   // same diagonal as the cannon heightfield
					}
				const g = new THREE.BufferGeometry();
				g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
				g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
				g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
				g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
				g.setIndex(new THREE.Uint16BufferAttribute(idx, 1));
				g.computeBoundingSphere();
				if (baker) { try { baker.shade(g); } catch (e) { /* shading optional */ } }
				addMesh(this.ctx, g, this.ctx.mats.terrain, false, true);
			}
		}
	}

	private buildCollider(R: Rect, G: { nx: number; nz: number; h: Float32Array }): void
	{
		const C: any = CANNON;
		const row0 = G.nx + 1;
		let minH = 1e9;
		for (let k = 0; k < G.h.length; k++) if (G.h[k] < minH) minH = G.h[k];
		const shift = Math.max(0, 1 - minH);
		const matrix: number[][] = [];
		for (let i = 0; i <= G.nx; i++)
		{
			const col: number[] = [];
			for (let j = 0; j <= G.nz; j++) col.push(G.h[(G.nz - j) * row0 + i] + shift);   // data[i][j] -> x = x0 + i*CELL8, z = z1 - j*CELL8
			matrix.push(col);
		}
		const shape = new C.Heightfield(matrix, { elementSize: CELL8 });
		const mat = new CANNON.Material('terrainMat');
		mat.friction = 0.3;
		const body = new CANNON.Body({ mass: 0 });
		body.addShape(shape);
		body.position.set(R.x0, -shift, R.z1);
		body.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
		body.material = mat;
		this.ctx.world.physicsWorld.addBody(body);
	}

	// ---- roads -----------------------------------------------------------------

	private buildRoads(baker: any): void
	{
		const tileOf: { [k: string]: number } = { highway: 12, rural: 14 };
		const liftOf: { [k: string]: number } = { highway: 0.12, rural: 0.08 };
		const set = new AccumSet();
		for (const R of this.roads)
		{
			const hw = R.width / 2, lift = liftOf[R.kind] || 0.08, tile = tileOf[R.kind] || 12;
			const Lp: number[][] = [], Rp: number[][] = [];
			const n = R.x.length;
			for (let i = 0; i < n; i++)
			{
				const a = Math.max(i - 1, 0), b = Math.min(i + 1, n - 1);
				let tx = R.x[b] - R.x[a], tz = R.z[b] - R.z[a];
				const tl = Math.sqrt(tx * tx + tz * tz) || 1;
				tx /= tl; tz /= tl;
				const nx = -tz, nz = tx;
				const lx = R.x[i] + nx * hw, lz = R.z[i] + nz * hw, rx = R.x[i] - nx * hw, rz = R.z[i] - nz * hw;
				const inside = this.outDist(R.x[i], R.z[i]) <= 0;
				const ground = (x: number, z: number) => inside || this.outDist(x, z) <= 0 ? this.ctx.data.heightAt(x, z) : this.height(x, z);
				const cy = Math.max(R.y[i], ground(R.x[i], R.z[i])) + lift;
				Lp.push([lx, Math.max(Math.max(R.y[i], ground(lx, lz)) + lift, cy - 0.05), lz, R.s[i]]);
				Rp.push([rx, Math.max(Math.max(R.y[i], ground(rx, rz)) + lift, cy - 0.05), rz, R.s[i]]);
			}
			for (let i = 0; i < n - 1; i++)
			{
				const ax = (Lp[i][0] + Rp[i][0]) / 2, ay = (Lp[i][1] + Rp[i][1]) / 2, az = (Lp[i][2] + Rp[i][2]) / 2;
				const bx = (Lp[i + 1][0] + Rp[i + 1][0]) / 2, by = (Lp[i + 1][1] + Rp[i + 1][1]) / 2, bz = (Lp[i + 1][2] + Rp[i + 1][2]) / 2;
				const dx = bx - ax, dy = by - ay, dz = bz - az;
				const hl = Math.sqrt(dx * dx + dz * dz);
				if (hl > 0.05)
				{
					const len = Math.sqrt(hl * hl + dy * dy);
					const rot = Math.atan2(dx, dz), tilt = -Math.atan2(dy, hl);
					const T = 0.35;
					this.ctx.phys.box((ax + bx) / 2, (ay + by) / 2 - 0.02 - T * Math.cos(tilt), (az + bz) / 2, hw + 0.15, T, len / 2 + 0.35, rot, tilt);
				}
				const mx = (R.x[i] + R.x[i + 1]) / 2, mz = (R.z[i] + R.z[i + 1]) / 2;
				const acc = set.get(R.kind + '|' + chunkKey(mx, mz, RENDER_CHUNK));
				const v0 = Lp[i][3] / tile, v1 = Lp[i + 1][3] / tile;
				acc.face([[Lp[i][0], Lp[i][1], Lp[i][2]], [Rp[i][0], Rp[i][1], Rp[i][2]], [Rp[i + 1][0], Rp[i + 1][1], Rp[i + 1][2]], [Lp[i + 1][0], Lp[i + 1][1], Lp[i + 1][2]]],
					[0, 1, 0], [[0, v0], [1, v0], [1, v1], [0, v1]], [1, 1, 1]);
			}
			// street lights through the towns and every 120 m on the highways
			if (R.kind === 'highway')
			{
				for (let s = 60; s < R.s[R.s.length - 1]; s += 120)
				{
					const p = this.along(R, s);
					if (this.outDist(p.x, p.z) < 40) continue;
					this.ctx.lightSpots.push({ x: p.x - p.tz * (hw + 1.5), y: p.y + 7, z: p.z + p.tx * (hw + 1.5), color: 0xffd9a0, range: 16, night: true });
					const lf = new Frame(p.x - p.tz * (hw + 1.5), 0, p.z + p.tx * (hw + 1.5), Math.atan2(p.tx, p.tz));
					const P = this.acc('metal', p.x, p.z);
					box(P, lf, -0.1, p.y, -0.1, 0.1, p.y + 7.2, 0.1, [0.5, 0.5, 0.52], 'b');
					box(P, lf, 0, p.y + 7.0, -0.12, 1.8, p.y + 7.2, 0.12, [0.5, 0.5, 0.52]);
					this.ctx.phys.box(lf.x, p.y + 3.6, lf.z, 0.12, 3.6, 0.12, 0);
				}
			}
		}
		for (const key of set.keys)
		{
			const kind = key.split('|')[0];
			const g = set.get(key).toGeometry();
			if (baker) { try { baker.shade(g); } catch (e) { /* optional */ } }
			const mat = this.ctx.mats['road_' + kind] || this.ctx.mats.plain;
			addMesh(this.ctx, g, mat, false, true);
		}
	}

	// ---- crops and trees -----------------------------------------------------------

	private buildCrops(): void
	{
		const spacing = this.low ? 4.2 : 3.0;
		for (const f of this.fields)
		{
			const A = new GeoAccum();
			const tall = f.crop === 0 ? 1.05 : f.crop === 1 ? 2.3 : 0;
			if (tall <= 0) continue;   // ploughed / fallow
			const base = f.crop === 0 ? [0.86, 0.72, 0.34] : [0.3, 0.5, 0.18];
			const top = f.crop === 0 ? [0.98, 0.86, 0.48] : [0.52, 0.66, 0.26];
			for (let z = f.z0 + 2; z <= f.z1 - 2; z += spacing)
			{
				for (let x = f.x0 + 2; x < f.x1 - 2; x += 8)
				{
					const x1 = Math.min(x + 8, f.x1 - 2);
					const h0 = this.height(x, z), h1 = this.height(x1, z);
					const wob = (vnoise(x / 9, z / 9, this.seed + 77) + 1) * 0.12;
					const p = [[x, h0 - 0.05, z], [x1, h1 - 0.05, z], [x1, h1 + tall + wob, z], [x, h0 + tall + wob, z]];
					// two faces, colours fading up the stalk via two triangles strips
					for (const sd of [1, -1])
					{
						const n = [0, 0.45, 0.89 * sd];
						const i0 = A.vert(p[0][0], p[0][1], p[0][2], n[0], n[1], n[2], 0, 0, base);
						const i1 = A.vert(p[1][0], p[1][1], p[1][2], n[0], n[1], n[2], 1, 0, base);
						const i2 = A.vert(p[2][0], p[2][1], p[2][2], n[0], n[1], n[2], 1, 1, top);
						const i3 = A.vert(p[3][0], p[3][1], p[3][2], n[0], n[1], n[2], 0, 1, top);
						if (sd > 0) A.idx.push(i0, i1, i2, i0, i2, i3); else A.idx.push(i0, i2, i1, i0, i3, i2);
					}
					// a flat 'canopy' strip on top so rows read as a crop from above
					const ty = (h0 + h1) / 2 + tall + wob - 0.05;
					A.face([[x, ty, z - spacing * 0.32], [x1, ty, z - spacing * 0.32], [x1, ty, z + spacing * 0.32], [x, ty, z + spacing * 0.32]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]], top);
				}
			}
			if (A.empty) continue;
			addMesh(this.ctx, A.toGeometry(), this.ctx.mats.foliage || this.ctx.mats.plain, false, true, 'tree');
			// fence along the field edges
			const P = this.acc('plain', (f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2);
			const fr = new Frame(0, 0, 0, 0);
			const post = (x: number, z: number) => { const y = this.height(x, z); box(P, fr, x - 0.06, y, z - 0.06, x + 0.06, y + 1.2, z + 0.06, [0.45, 0.34, 0.22], 'b'); };
			for (let x = f.x0; x <= f.x1; x += 6) { post(x, f.z0 - 3); post(x, f.z1 + 3); }
			for (let z = f.z0; z <= f.z1; z += 6) { post(f.x0 - 3, z); post(f.x1 + 3, z); }
			this.stats.fields++;
		}
	}

	private buildTrees(): void
	{
		const rng = makeRng(this.seed + 99);
		const sets = new AccumSet();
		const target = this.low ? 420 : 900;
		let tries = 0;
		while (this.stats.trees < target && tries++ < target * 12)
		{
			// pick a point in either strip, weighted by area
			let x: number, z: number;
			if (rng() < 0.62) { x = lerp(WEST_RECT.x0 + 60, WEST_RECT.x1 - 20, rng()); z = lerp(WEST_RECT.z0 + 60, WEST_RECT.z1 - 160, rng()); }
			else { x = lerp(NORTH_RECT.x0 + 20, NORTH_RECT.x1 - 160, rng()); z = lerp(NORTH_RECT.z0 + 60, NORTH_RECT.z1 - 20, rng()); }
			// clusters: skip open ground where the cluster noise is low
			if (fbm(x / 220, z / 220, this.seed + 41, 2) < 0.05 && rng() < 0.85) continue;
			const h = this.height(x, z);
			if (h < 3 || h > 150) continue;
			if (this.roadDist(x, z) < 12) continue;
			if (this.fieldAt(x, z) >= 0) continue;
			let near = false;
			for (const P of this.pads) if (Math.abs(P.x - x) < P.r + 8 && Math.abs(P.z - z) < P.r + 8) { near = true; break; }
			if (near) continue;
			const A = sets.get(chunkKey(x, z, RENDER_CHUNK));
			const fr = new Frame(x, 0, z, rng() * 6.28);
			const pine = h > 60 || rng() < 0.35;
			const s = 0.8 + rng() * 0.7;
			cyl(A, fr, 0, h - 0.3, 0, 2.6 * s, 0.28 * s, 0.2 * s, 5, [0.36, 0.26, 0.18], false);
			if (pine)
			{
				const g = [0.16 + rng() * 0.05, 0.3 + rng() * 0.06, 0.16];
				cyl(A, fr, 0, h + 1.6 * s, 0, 5.5 * s, 2.6 * s, 0, 7, g, false);
				cyl(A, fr, 0, h + 4.4 * s, 0, 4.2 * s, 1.9 * s, 0, 7, [g[0] * 1.1, g[1] * 1.1, g[2]], false);
			}
			else
			{
				const g = [0.24 + rng() * 0.08, 0.38 + rng() * 0.08, 0.16];
				cyl(A, fr, 0, h + 2.0 * s, 0, 2.2 * s, 2.0 * s, 2.7 * s, 7, g, true);
				cyl(A, fr, 0, h + 4.2 * s, 0, 1.8 * s, 2.7 * s, 0.6 * s, 7, [g[0] * 1.1, g[1] * 1.1, g[2]], false);
			}
			this.ctx.phys.box(x, h + 1.2 * s, z, 0.3 * s, 1.3 * s, 0.3 * s, 0);
			this.stats.trees++;
		}
		for (const key of sets.keys) addMesh(this.ctx, sets.get(key).toGeometry(), this.ctx.mats.foliage || this.ctx.mats.plain, !this.low, true, 'tree');
	}

	// ---- flush -----------------------------------------------------------------

	private flush(baker: any): void
	{
		for (const key of this.set.keys)
		{
			const parts = key.split('|');
			const matName = parts[0];
			const mat = this.ctx.mats[matName] || this.ctx.mats.plain;
			const g = this.set.get(key).toGeometry();
			if (baker && matName !== 'floor') { try { baker.shade(g); } catch (e) { /* optional */ } }
			addMesh(this.ctx, g, mat, !this.low && matName !== 'floor', true, matName === 'floor' ? 'interior' : 'building');
		}
	}

	private prepared = false;

	/**
	 * [v55.1] Lays out the roads and carves the county heightmap under the parts of the new roads that run
	 * inside the old county square, so the county terrain mesh and collider (built from data.heights) meet
	 * the new roads flush. Must run before the county terrain is built.
	 */
	public prepare(): void
	{
		if (this.prepared) return;
		this.prepared = true;
		this.layout();
		try { this.carveCounty(); } catch (e) { console.warn('[Realism] outer road carve failed', e); }
	}

	private carveCounty(): void
	{
		const data: any = this.ctx.data;
		const H: Float32Array = data.heights;
		if (!H) return;
		const VERTS = Math.round(Math.sqrt(H.length)), CELL = (2 * HALF) / (VERTS - 1);
		const old = H.slice();
		const wBest = new Float32Array(H.length), tBest = new Float32Array(H.length);
		let gx0 = VERTS, gx1 = -1, gz0 = VERTS, gz1 = -1;
		for (const R of this.roads)
		{
			const hw = R.width / 2;
			for (let i = 0; i < R.x.length - 1; i++)
			{
				if (Math.min(this.outDist(R.x[i], R.z[i]), this.outDist(R.x[i + 1], R.z[i + 1])) > 70) continue;
				const ax = R.x[i], az = R.z[i], bx = R.x[i + 1], bz = R.z[i + 1];
				const reach = hw + 3 + 44;
				const ix0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + HALF) / CELL)), ix1 = Math.min(VERTS - 1, Math.ceil((Math.max(ax, bx) + reach + HALF) / CELL));
				const iz0 = Math.max(0, Math.floor((Math.min(az, bz) - reach + HALF) / CELL)), iz1 = Math.min(VERTS - 1, Math.ceil((Math.max(az, bz) + reach + HALF) / CELL));
				const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz || 1;
				for (let gz = iz0; gz <= iz1; gz++) for (let gx = ix0; gx <= ix1; gx++)
				{
					const x = -HALF + gx * CELL, z = -HALF + gz * CELL;
					const t = clampN(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
					const dx = x - ax - vx * t, dz = z - az - vz * t;
					const dd = Math.sqrt(dx * dx + dz * dz);
					if (dd > reach) continue;
					const k = gz * VERTS + gx;
					const ry = lerp(R.y[i], R.y[i + 1], t) - 0.12;
					const blend = clampN(Math.abs(ry - old[k]) * 1.7, 12, 44);
					const w = dd <= hw + 3 ? 1 : 1 - smooth(hw + 3, hw + 3 + blend, dd);
					if (w > wBest[k]) { wBest[k] = w; tBest[k] = ry; }
				}
			}
		}
		for (let k = 0; k < H.length; k++)
		{
			if (wBest[k] <= 0) continue;
			H[k] = lerp(old[k], tBest[k], wBest[k]);
			const gx = k % VERTS, gz = (k - gx) / VERTS;
			if (gx < gx0) gx0 = gx; if (gx > gx1) gx1 = gx; if (gz < gz0) gz0 = gz; if (gz > gz1) gz1 = gz;
		}
		if (gx1 < 0) return;
		// keep county trees, lamps and props on the ground; no trees on the new road decks
		const oldAt = (x: number, z: number) =>
		{
			const fx = clampN((x + HALF) / CELL, 0, VERTS - 1 - 1e-6), fz = clampN((z + HALF) / CELL, 0, VERTS - 1 - 1e-6);
			const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, k = iz * VERTS + ix;
			return lerp(lerp(old[k], old[k + 1], tx), lerp(old[k + VERTS], old[k + VERTS + 1], tx), tz);
		};
		const X0 = -HALF + gx0 * CELL - 4, X1 = -HALF + gx1 * CELL + 4, Z0 = -HALF + gz0 * CELL - 4, Z1 = -HALF + gz1 * CELL + 4;
		const lists = [data.trees, data.lamps, data.props];
		for (let li = 0; li < lists.length; li++)
		{
			const L = lists[li];
			if (!L || !L.length) continue;
			let n = 0;
			for (let i = 0; i < L.length; i++)
			{
				const it = L[i];
				if (it.x >= X0 && it.x <= X1 && it.z >= Z0 && it.z <= Z1)
				{
					if (li === 0 && this.roadDist(it.x, it.z) < 2.5) continue;   // tree on the new road
					if (typeof it.y === 'number' && it.y !== 0) it.y += data.heightAt(it.x, it.z) - oldAt(it.x, it.z);
				}
				L[n++] = it;
			}
			L.length = n;
		}
	}

	/**
	 * [v55.1] Makes every road meet the roads it joins or crosses at one height: crossings share the
	 * average, a road that ends on another takes that road's height. The change is eased in along each
	 * road so no step shows. Roads below `fixedBelow` (already carrying lots) are never moved.
	 */
	private reconcileJunctions(fixedBelow: number): void
	{
		const roads = this.roads;
		const J: { a: number; sa: number; b: number; sb: number; mode: number }[] = [];   // mode 0 avg, 1 a takes b, 2 b takes a
		const near = (R: ORoad, x: number, z: number) =>
		{
			let best = 1e9, bs = 0;
			for (let i = 0; i < R.x.length - 1; i++)
			{
				const ax = R.x[i], az = R.z[i], vx = R.x[i + 1] - ax, vz = R.z[i + 1] - az, l2 = vx * vx + vz * vz || 1;
				const t = clampN(((x - ax) * vx + (z - az) * vz) / l2, 0, 1);
				const dx = x - ax - vx * t, dz = z - az - vz * t, d = dx * dx + dz * dz;
				if (d < best) { best = d; bs = lerp(R.s[i], R.s[i + 1], t); }
			}
			return { d: Math.sqrt(best), s: bs };
		};
		const add = (a: number, sa: number, b: number, sb: number, mode: number) =>
		{
			const pa = this.along(roads[a], sa);
			for (const j of J) if (j.a === a && j.b === b) { const q = this.along(roads[a], j.sa); if (Math.abs(q.x - pa.x) + Math.abs(q.z - pa.z) < 10) return; }
			J.push({ a: a, sa: sa, b: b, sb: sb, mode: mode });
		};
		for (let a = 0; a < roads.length; a++) for (let b = a + 1; b < roads.length; b++)
		{
			if (b < fixedBelow) continue;
			const A = roads[a], B = roads[b], m = 12;
			if (A.bb && B.bb && (A.bb[1] + m < B.bb[0] || B.bb[1] + m < A.bb[0] || A.bb[3] + m < B.bb[2] || B.bb[3] + m < A.bb[2])) continue;
			const LA = A.s[A.s.length - 1], LB = B.s[B.s.length - 1];
			// crossings in the middle
			for (let i = 0; i < A.x.length - 1; i++)
			{
				const ax = A.x[i], az = A.z[i], ux = A.x[i + 1] - ax, uz = A.z[i + 1] - az;
				for (let j = 0; j < B.x.length - 1; j++)
				{
					const bx = B.x[j], bz = B.z[j], vx = B.x[j + 1] - bx, vz = B.z[j + 1] - bz;
					const den = ux * vz - uz * vx;
					if (Math.abs(den) < 1e-9) continue;
					const t = ((bx - ax) * vz - (bz - az) * vx) / den, u = ((bx - ax) * uz - (bz - az) * ux) / den;
					if (t < 0 || t > 1 || u < 0 || u > 1) continue;
					const sa = lerp(A.s[i], A.s[i + 1], t), sb = lerp(B.s[j], B.s[j + 1], u);
					let mode = 0;
					if (a < fixedBelow) mode = 2;
					add(a, sa, b, sb, mode);
				}
			}
			// ends of one road on the other
			const ends: [number, number, number][] = [];   // [road with the end, its s, other]
			for (const sa of [0, LA]) ends.push([a, sa, b]);
			for (const sb of [0, LB]) ends.push([b, sb, a]);
			const endJ: boolean[] = [false, false, false, false];
			for (let e = 0; e < 4; e++)
			{
				const [r, s0, o] = ends[e];
				const p = this.along(roads[r], s0), n = near(roads[o], p.x, p.z);
				if (n.d > roads[o].width / 2 + 3) continue;
				const LO = roads[o].s[roads[o].s.length - 1];
				const otherEnd = n.s < 1 || n.s > LO - 1;
				// the road whose end it is takes the other's height; end to end, the later road moves
				let mover = r;
				if (otherEnd && o > r) mover = o;
				if (mover < fixedBelow) mover = mover === r ? o : r;
				if (mover < fixedBelow) continue;
				endJ[e] = true;
				if (r === a) add(a, s0, b, n.s, mover === a ? 1 : 2);
				else add(a, n.s, b, s0, mover === a ? 1 : 2);
			}
		}
		const bump = (R: ORoad, s0: number, d: number) =>
		{
			for (let i = 0; i < R.y.length; i++)
			{
				const w = 1 - smooth(0, 40, Math.abs(R.s[i] - s0));
				if (w > 0) R.y[i] += d * w;
			}
		};
		for (let it = 0; it < 40; it++)
		{
			let worst = 0;
			for (const j of J)
			{
				const A = roads[j.a], B = roads[j.b];
				const ya = this.along(A, j.sa).y, yb = this.along(B, j.sb).y;
				const tgt = j.mode === 1 ? yb : j.mode === 2 ? ya : (ya + yb) / 2;
				worst = Math.max(worst, Math.abs(ya - yb));
				if (j.mode !== 2) bump(A, j.sa, tgt - ya);
				if (j.mode !== 1) bump(B, j.sb, tgt - yb);
			}
			if (worst < 0.005) break;
		}
	}

	public build(baker: any): void
	{
		this.prepare();
		// towns first: they reserve pads that flatten the terrain
		this.towns();
		this.extraCities();   // [v55]
		this.planFields();
		const GW = this.grid(WEST_RECT), GN = this.grid(NORTH_RECT);
		this.buildTerrain(WEST_RECT, GW, baker);
		this.buildTerrain(NORTH_RECT, GN, baker);
		this.buildCollider(WEST_RECT, GW);
		this.buildCollider(NORTH_RECT, GN);
		this.buildRoads(baker);
		this.buildCrops();
		this.buildTrees();
		this.flush(baker);
	}

	public statsLine(): any { return this.stats; }
}

/** [v55.1] Lays out the new roads and carves the county ground under them. Call before the county terrain is built. */
export function prepareOuterLands(ctx: RealismCtx): void
{
	const o = new OuterLands(ctx);
	o.prepare();
	(ctx as any).outerLandsPrep = o;
}

/** Builds the new west / north countryside. Call after the county's buildings, before ctx.doors.finalize(). */
export function buildOuterLands(ctx: RealismCtx, baker?: any): void
{
	const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
	const o: OuterLands = (ctx as any).outerLandsPrep || new OuterLands(ctx);
	(ctx as any).outerLandsPrep = null;
	o.build(baker || null);
	const w: any = ctx.world;
	// [v54] map data for the minimap / full map: road polylines, town labels, cheap height sampler
	const towns: { name: string; x: number; z: number }[] = [];
	try
	{
		const endOf = (i: number, back: number) => { const R = o.roads[i]; return (o as any).along(R, Math.max(0, R.s[R.s.length - 1] - back)); };
		const hr = endOf(0, 200), sf = endOf(1, 250), mb = endOf(2, 90);
		towns.push({ name: 'Harlan Ridge', x: hr.x, z: hr.z }, { name: 'Sandy Flats', x: sf.x, z: sf.z }, { name: 'Millbrook', x: mb.x, z: mb.z });
		for (const t of o.extraTowns) towns.push(t);   // [v55]
	}
	catch (e) { /* labels are optional */ }
	w.realismOuterLands = {
		west: OUTER_WEST, north: OUTER_NORTH,
		roads: o.roads.map((r) => r.name),
		roadPts: o.roads.map((r) => ({ name: r.name, kind: r.kind, width: r.width, x: r.x, z: r.z, y: r.y })),   // [v56] y for the border barriers
		towns: towns,
		heightAt: (x: number, z: number) => o.heightFast(x, z),   // [v80] grid read (was the full road/pad search per call)
		naturalAt: (x: number, z: number) => o.natural(x, z),
	};
	const t1 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
	console.log('[Realism] outer lands built in ' + Math.round(t1 - t0) + ' ms', o.statsLine());
}
