/*
 * RealismClubSites.ts  [A]
 * ------------------------
 * Permanent nightclub lots. Pure data code (no three.js / cannon.js), so it runs headless.
 *
 * One club near every neighbourhood plus one by the beach. The lots are a hard-coded table
 * (CLUB_SITES), found once with searchClubLot() on the county map and frozen, so the clubs
 * never move between loads or seeds. At load every table lot is validated against the live
 * map (checkClubLot); a lot that no longer fits (a different seed / map change) falls back
 * to a deterministic search around that neighbourhood's anchor. The final placements are
 * logged ('[Realism] Club placements ...').
 *
 * A valid lot:
 *  - the 30 x 24 m footprint (+ 2 m margin) keeps off roads and the sidewalk strip
 *    (road clearance >= SIDEWALK) and does not overlap any building (oriented box test);
 *  - the front (local +Z) faces a road: the red carpet runs from the doors (local x = entryX)
 *    straight out and its end lands on the sidewalk (road clearance 0.2 .. SIDEWALK m);
 *  - the ground is near flat (the lot is levelled afterwards by levelClubLot);
 *  - trees, lamps and props on the lot are counted (penalty) and cleared by the caller.
 */

import { HALF, CELL, VERTS, GRID_RES, reserveLot } from './RealismMapData';

export interface ClubSite
{
	key: string;          // stable id
	name: string;         // sign / map name
	color: string;        // neon colour
	area: string;         // neighbourhood it serves
	anchor: { x: number; z: number };
	beach?: boolean;      // beach lot: allows a steeper / lower lot (it is levelled onto a pad)
	// frozen lot (seed 1337 map); rot: local +Z (the front) faces the street
	x: number; z: number; rot: number; carpet: number;
}

export interface ResolvedClubSite extends ClubSite
{
	source: string;       // 'table' | 'search' ('none' = dropped, never built)
	score: number;
}

export const SIDEWALK = 3.2;       // m from the road edge kept free (sidewalk strip)
export const CLUB_LOT_W = 30;      // = CLUB_W (RealismClubBuilding)
export const CLUB_LOT_D = 24;      // = CLUB_D
export const CLUB_ENTRY_X = 1.42;  // local x of the doors / carpet (= (SW + HT) / 2)
export const TABLE_MAX_SLOPE = 3.5; // a frozen lot is kept (and levelled) up to this rise across it (v36: was 8)

/**
 * The permanent lots. x / z / rot / carpet were found with searchClubLot() on the
 * seed 1337 county (see .tools / the dev notes) and must not be edited by hand unless the
 * map changes; checkClubLot() re-validates them every load.
 */
export const CLUB_SITES: ClubSite[] = [
	{ key: 'downtown', name: 'CRIMSON VELVET', color: '#ff2a8e', area: 'Downtown', anchor: { x: 150, z: 650 }, x: 347.81, z: 663.00, rot: 3.14159, carpet: 3.5 },
	{ key: 'westSuburbs', name: 'MIDNIGHT ROSE', color: '#ff3fae', area: 'West Suburbs (Willow Park)', anchor: { x: -350, z: 450 }, x: -249.79, z: 554.50, rot: 3.14159, carpet: 5.5 },
	{ key: 'flats', name: 'SCARLET LACE', color: '#ff2a6a', area: 'The Flats', anchor: { x: -515, z: 666 }, x: -395.50, z: 714.58, rot: -1.57080, carpet: 5.5 },
	{ key: 'northSuburbs', name: 'PURPLE ORCHID', color: '#d02cff', area: 'North Suburbs (Hillcrest)', anchor: { x: 100, z: 100 }, x: 100.00, z: 95.03, rot: 1.57080, carpet: 5.5 },
	{ key: 'projects', name: 'NEON SIREN', color: '#ff4fc8', area: 'Hillcrest Projects', anchor: { x: 364, z: 95 }, x: 487.77, z: 176.41, rot: -1.43971, carpet: 3.5 },
	{ key: 'harborRow', name: 'RUBY DOCKS', color: '#e0115f', area: 'Harbor Row', anchor: { x: 670, z: 347 }, x: 600.23, z: 334.00, rot: 0.00000, carpet: 5.5 },
	{ key: 'beach', name: 'PINK TIDE', color: '#ff6ec7', area: 'Verano Beach', anchor: { x: 250, z: 800 }, beach: true, x: 236.50, z: 796.00, rot: 3.14159, carpet: 5.5 },
	// [W] four more clubs (lots found with searchClubLot on the seed 1337 map, then frozen)
	{ key: 'lakeview', name: 'VELVET LAGOON', color: '#3fd8ff', area: 'Lakeview', anchor: { x: -560, z: -150 }, x: -533.16, z: -208.21, rot: -0.31394, carpet: 5.5 },
	{ key: 'airport', name: 'AFTERBURNER', color: '#ff8a1f', area: 'Airport District', anchor: { x: -590, z: -480 }, x: -508.92, z: -452.00, rot: 0.00000, carpet: 3.5 },
	{ key: 'farmland', name: 'GOLDEN SPUR', color: '#ffc83a', area: 'Farmland', anchor: { x: -800, z: 250 }, x: -805.00, z: 268.39, rot: 1.46515, carpet: 5.5 },
	{ key: 'port', name: 'BLUE ANCHOR', color: '#2a7bff', area: 'Port of San Verano', anchor: { x: 700, z: 620 }, x: 718.67, z: 444.00, rot: 0.00000, carpet: 5.5 },
	// [W] three more on the spare lots (searchClubLot, seed 1337)
	{ key: 'eastside', name: 'MIDNIGHT MINT', color: '#2affb0', area: 'Eastside', anchor: { x: 640, z: 430 }, x: 654.00, z: 443.05, rot: 1.57080, carpet: 5.5 },
	{ key: 'courthouse', name: 'GAVEL ROOM', color: '#c86bff', area: 'Civic Center', anchor: { x: 90, z: 300 }, x: 87.81, z: 295.00, rot: 0.00000, carpet: 5.5 },
	{ key: 'sheriff', name: 'RED SIREN', color: '#ff3b3b', area: 'Downtown', anchor: { x: 30, z: 50 }, x: 26.08, z: 45.50, rot: 0.00000, carpet: 5.5 },
];

/** Reserves every table lot in the map generator, so no ordinary building is ever generated on one (any seed). */
export function reserveClubLots(sites?: ClubSite[]): void
{
	const list = sites || CLUB_SITES;
	for (let i = 0; i < list.length; i++)
	{
		const s = list[i];
		reserveLot({ x: s.x, z: s.z, w: CLUB_LOT_W + 3, d: CLUB_LOT_D + 3, rot: s.rot, tag: 'club:' + s.key });
		const c = Math.cos(s.rot), sn = Math.sin(s.rot), lz = CLUB_LOT_D / 2 + s.carpet / 2;
		reserveLot({ x: s.x + CLUB_ENTRY_X * c + lz * sn, z: s.z - CLUB_ENTRY_X * sn + lz * c, w: 3, d: s.carpet, rot: s.rot, tag: 'club:' + s.key + ':carpet' });
	}
}
reserveClubLots();

// ---------------------------------------------------------------------------------- geometry

function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }

/** World point of local (lx, lz) for a lot at (x, z, rot). Same convention as Frame.p. */
function wp(x: number, z: number, rot: number, lx: number, lz: number): number[]
{
	const c = Math.cos(rot), s = Math.sin(rot);
	return [x + lx * c + lz * s, z - lx * s + lz * c];
}

/** Oriented boxes overlap (separating axis test), with margin m added to box A. */
export function obbOverlap(ax: number, az: number, aw: number, ad: number, arot: number, bx: number, bz: number, bw: number, bd: number, brot: number, m: number): boolean
{
	const axes: number[][] = [];
	const ca = Math.cos(arot), sa = Math.sin(arot), cb = Math.cos(brot || 0), sb = Math.sin(brot || 0);
	// local x / z axes in world space: x -> (c, -s), z -> (s, c)
	axes.push([ca, -sa], [sa, ca], [cb, -sb], [sb, cb]);
	const ahw = aw / 2 + m, ahd = ad / 2 + m, bhw = bw / 2, bhd = bd / 2;
	const dx = bx - ax, dz = bz - az;
	for (let i = 0; i < 4; i++)
	{
		const n = axes[i];
		const ra = ahw * Math.abs(ca * n[0] - sa * n[1]) + ahd * Math.abs(sa * n[0] + ca * n[1]);
		const rb = bhw * Math.abs(cb * n[0] - sb * n[1]) + bhd * Math.abs(sb * n[0] + cb * n[1]);
		if (Math.abs(dx * n[0] + dz * n[1]) > ra + rb) return false;
	}
	return true;
}

function inLot(x: number, z: number, rot: number, w: number, d: number, px: number, pz: number, m: number, front: number): boolean
{
	const c = Math.cos(rot), s = Math.sin(rot);
	const dx = px - x, dz = pz - z;
	const lx = dx * c - dz * s, lz = dx * s + dz * c;
	return Math.abs(lx) < w / 2 + m && lz > -d / 2 - m && lz < d / 2 + m + front;
}

// ------------------------------------------------------------------------------ exact road test
//
// v36: the lot is tested against the SAME polylines the road mesh is built from (data.roads,
// RealismWorldBuilder.buildRoads: ribbon of half width road.width / 2 along road.pts), segment by
// segment, as capsules against the oriented footprint. A sampled roadClearance() grid could miss
// a road END poking between two samples (the "club at the end of a road" case); this cannot.

export const ROAD_GAP = 2.0;          // min metres from any road edge to the building footprint
export const DEAD_END_GAP = 10.0;     // min metres from a dead-end road's last point to the footprint
export const JUNCTION_GAP = 6.0;      // min metres from a junction box to the footprint

function segRectDist(ax: number, az: number, bx: number, bz: number, hw: number, hd: number): number
{
	const inside = (px: number, pz: number) => Math.abs(px) <= hw && Math.abs(pz) <= hd;
	if (inside(ax, az) || inside(bx, bz)) return 0;
	const cs = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
	const orient = (p: number[], q: number[], r: number[]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
	const ps = (px: number, pz: number) =>
	{
		const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
		const t = l > 0 ? clamp(((px - ax) * dx + (pz - az) * dz) / l, 0, 1) : 0;
		return Math.hypot(px - ax - dx * t, pz - az - dz * t);
	};
	const rp = (px: number, pz: number) => Math.hypot(px - clamp(px, -hw, hw), pz - clamp(pz, -hd, hd));
	let d = Math.min(rp(ax, az), rp(bx, bz));
	for (let i = 0; i < 4; i++)
	{
		const c0 = cs[i], c1 = cs[(i + 1) % 4];
		if (orient([ax, az], [bx, bz], c0) !== orient([ax, az], [bx, bz], c1) && orient(c0, c1, [ax, az]) !== orient(c0, c1, [bx, bz])) return 0;
		d = Math.min(d, ps(c0[0], c0[1]));
	}
	return d;
}

export interface RoadGap { gap: number; road: string; deadEnd: number; junction: number; }

/**
 * Exact clearance of a local rectangle [lx0..lx1] x [lz0..lz1] of the lot (x, z, rot) to the road
 * network: gap = metres from the nearest road EDGE (negative = overlapping), deadEnd = metres
 * to the nearest dead-end road tip, junction = metres to the nearest junction box.
 */
export function lotRoadGap(data: any, x: number, z: number, rot: number, lx0: number, lz0: number, lx1: number, lz1: number): RoadGap
{
	const out: RoadGap = { gap: 1e9, road: '', deadEnd: 1e9, junction: 1e9 };
	const c = Math.cos(rot), s = Math.sin(rot);
	const mx = (lx0 + lx1) / 2, mz = (lz0 + lz1) / 2, hw = (lx1 - lx0) / 2, hd = (lz1 - lz0) / 2;
	// world -> lot local (inverse of wp), relative to the rectangle centre
	const loc = (px: number, pz: number): number[] => { const dx = px - x, dz = pz - z; return [dx * c - dz * s - mx, dx * s + dz * c - mz]; };
	const roads: any[] = data.roads || [];
	const R = Math.hypot(hw, hd) + 60;
	const ends: number[][] = [];
	for (let r = 0; r < roads.length; r++)
	{
		const P = roads[r].pts;
		if (!P || P.length < 2) continue;
		const rhw = (roads[r].width || 8) / 2;
		ends.push([P[0].x, P[0].z, r], [P[P.length - 1].x, P[P.length - 1].z, r]);
		for (let i = 0; i < P.length - 1; i++)
		{
			const a = loc(P[i].x, P[i].z), b = loc(P[i + 1].x, P[i + 1].z);
			const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
			if (Math.min(Math.hypot(a[0], a[1]), Math.hypot(b[0], b[1])) > R + segL) continue;
			const g = segRectDist(a[0], a[1], b[0], b[1], hw, hd) - rhw;
			if (g < out.gap) { out.gap = g; out.road = roads[r].name || ('road ' + r); }
		}
	}
	// dead ends: a road tip that is not on another road (no junction there)
	for (let i = 0; i < ends.length; i++)
	{
		const e = ends[i];
		const l = loc(e[0], e[1]);
		const dr = segRectDist(l[0], l[1], l[0], l[1], hw, hd);
		if (dr > 80) continue;
		let joined = false;
		for (let r = 0; r < roads.length && !joined; r++)
		{
			if (r === e[2]) continue;
			const P = roads[r].pts;
			if (!P) continue;
			for (let k = 0; k < P.length - 1 && !joined; k++)
			{
				const dx = P[k + 1].x - P[k].x, dz = P[k + 1].z - P[k].z, ll = dx * dx + dz * dz;
				const t = ll > 0 ? clamp(((e[0] - P[k].x) * dx + (e[1] - P[k].z) * dz) / ll, 0, 1) : 0;
				if (Math.hypot(e[0] - P[k].x - dx * t, e[1] - P[k].z - dz * t) < (roads[r].width || 8) / 2 + 3) joined = true;
			}
		}
		if (!joined) out.deadEnd = Math.min(out.deadEnd, dr);
	}
	const js: any[] = data.intersections || [];
	for (let i = 0; i < js.length; i++)
	{
		const l = loc(js[i].x, js[i].z);
		const dj = segRectDist(l[0], l[1], l[0], l[1], hw, hd) - (js[i].crossHW || 5) - 1.5;
		if (dj < out.junction) out.junction = dj;
	}
	return out;
}

export interface LotCheck { ok: boolean; reason: string; score: number; carpet: number; clutter: number; slope: number; roadGap?: number; }

/**
 * Validates one lot. `others` are lots already taken by other clubs (same shape).
 * Returns ok / reason and a score (higher is better).
 */
export function checkClubLot(data: any, x: number, z: number, rot: number, W: number, D: number, entryX: number, others: { x: number; z: number; rot: number }[], nearB?: any[], beach?: boolean, maxSlopeOverride?: number): LotCheck
{
	const maxSlope = maxSlopeOverride > 0 ? maxSlopeOverride : (beach ? 4.5 : 2.0), minH = beach ? 0.45 : 0.8;
	const out: LotCheck = { ok: false, reason: '', score: -1, carpet: 0, clutter: 0, slope: 0 };
	const rc = (px: number, pz: number): number => { try { return data.roadClearance ? data.roadClearance(px, pz) : 99; } catch (e) { return 99; } };
	if (!isFinite(x) || !isFinite(z) || Math.abs(x) > HALF - 40 || Math.abs(z) > HALF - 40) { out.reason = 'edge'; return out; }
	const M = 2;
	// footprint + margin: off roads and sidewalks, on land, near flat
	let hmin = 1e9, hmax = -1e9;
	for (let lx = -W / 2 - M; lx <= W / 2 + M + 1e-6; lx += (W + 2 * M) / 12)
		for (let lz = -D / 2 - M; lz <= D / 2 + M + 1e-6; lz += (D + 2 * M) / 10)
		{
			const p = wp(x, z, rot, lx, lz);
			if (rc(p[0], p[1]) < SIDEWALK) { out.reason = 'road'; return out; }
			const h = data.heightAt(p[0], p[1]);
			if (h < minH) { out.reason = 'water'; return out; }
			hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
		}
	out.slope = hmax - hmin;
	if (out.slope > maxSlope) { out.reason = 'slope'; return out; }
	// exact road geometry (v36): footprint keeps the sidewalk + ROAD_GAP, the canopy keeps 1 m,
	// no dead-end road tip or junction box close to the building
	const rg = lotRoadGap(data, x, z, rot, -W / 2, -D / 2, W / 2, D / 2);
	if (rg.gap < Math.max(SIDEWALK, ROAD_GAP)) { out.reason = 'road:' + rg.road + ' ' + rg.gap.toFixed(2); return out; }
	if (rg.deadEnd < DEAD_END_GAP) { out.reason = 'roadEnd ' + rg.deadEnd.toFixed(1); return out; }
	if (rg.junction < JUNCTION_GAP) { out.reason = 'junction ' + rg.junction.toFixed(1); return out; }
	const cg = lotRoadGap(data, x, z, rot, entryX - 2.7, D / 2, entryX + 2.7, D / 2 + 3.6);
	if (cg.gap < 1.0) { out.reason = 'canopyRoad'; return out; }
	out.roadGap = rg.gap;
	// buildings (oriented box test, 2.5 m gap)
	const bs: any[] = nearB || data.buildings;
	for (let i = 0; i < bs.length; i++)
	{
		const o = bs[i];
		if (o.custom === 'club') continue;
		if (Math.abs(o.x - x) > 80 || Math.abs(o.z - z) > 80) continue;
		if (obbOverlap(x, z, W, D, rot, o.x, o.z, o.w, o.d, o.rot || 0, 2.5)) { out.reason = 'building'; return out; }
	}
	for (let i = 0; i < others.length; i++)
	{
		const o = others[i];
		if (obbOverlap(x, z, W, D, rot, o.x, o.z, W + 16, D + 16, o.rot, 0)) { out.reason = 'club'; return out; }
	}
	// carpet: straight out of the doors until it reaches the sidewalk
	let carpet = -1;
	for (let len = 3; len <= 14; len += 0.5)
	{
		const p = wp(x, z, rot, entryX, D / 2 + len);
		const r = rc(p[0], p[1]);
		if (r <= SIDEWALK - 0.4) { carpet = len; break; }
	}
	if (carpet < 0) { out.reason = 'noStreet'; return out; }
	// the carpet end must be on the sidewalk, not in the road; the strip itself free of buildings
	const pe = wp(x, z, rot, entryX, D / 2 + carpet);
	if (rc(pe[0], pe[1]) < 0.2) { out.reason = 'carpetInRoad'; return out; }
	{ const kg = lotRoadGap(data, x, z, rot, entryX - 1.1, D / 2, entryX + 1.1, D / 2 + carpet); if (kg.gap < 0.2) { out.reason = 'carpetInRoad'; return out; } }
	for (let len = 0.5; len <= carpet; len += 0.5)
	{
		const p = wp(x, z, rot, entryX, D / 2 + len);
		for (let i = 0; i < bs.length; i++)
		{
			const o = bs[i];
			if (o.custom === 'club' || Math.abs(o.x - p[0]) > 40 || Math.abs(o.z - p[1]) > 40) continue;
			if (obbOverlap(p[0], p[1], 3, 0.5, rot, o.x, o.z, o.w, o.d, o.rot || 0, 0.3)) { out.reason = 'carpetBlocked'; return out; }
		}
	}
	// the street in front should run across the front (not a corner / junction): both front corners near a road too
	const cl = wp(x, z, rot, -W / 2, D / 2 + carpet + 1), cr = wp(x, z, rot, W / 2, D / 2 + carpet + 1);
	const frontRun = (rc(cl[0], cl[1]) < SIDEWALK + 3 ? 1 : 0) + (rc(cr[0], cr[1]) < SIDEWALK + 3 ? 1 : 0);
	// clutter on the lot (cleared by the caller, but a clean lot is preferred)
	let clutter = 0;
	const lists = [data.trees || [], data.lamps || [], data.props || []];
	for (let k = 0; k < lists.length; k++)
	{
		const L = lists[k];
		for (let i = 0; i < L.length; i++)
		{
			const t = L[i];
			if (Math.abs(t.x - x) > 40 || Math.abs(t.z - z) > 40) continue;
			if (inLot(x, z, rot, W, D, t.x, t.z, 1.5, carpet)) clutter++;
		}
	}
	out.clutter = clutter;
	out.carpet = carpet;
	out.ok = true;
	out.score = 100 - out.slope * (beach ? 3 : 8) - clutter * 1.5 - Math.abs(carpet - 6) * 1.2 + frontRun * 6;
	return out;
}

// ---------------------------------------------------------------------------------- search

/**
 * Deterministic search for a lot near `anchor`: walks every road near the anchor, puts the
 * building beside it with its front to the road at several setbacks, both sides, and keeps
 * the best scoring valid lot (score minus distance to the anchor).
 */
export function searchClubLot(data: any, anchor: { x: number; z: number }, W: number, D: number, entryX: number, others: { x: number; z: number; rot: number }[], radius: number = 260, beach?: boolean): { x: number; z: number; rot: number; carpet: number; score: number } | null
{
	const roads: any[] = data.roads || [];
	const nearB = (data.buildings || []).filter((o: any) => Math.abs(o.x - anchor.x) < radius + 100 && Math.abs(o.z - anchor.z) < radius + 100);
	let best: { x: number; z: number; rot: number; carpet: number; score: number } = null;
	for (let r = 0; r < roads.length; r++)
	{
		const road = roads[r];
		if (!road.pts || road.pts.length < 2) continue;
		if (road.kind === 'runway' || road.kind === 'taxiway' || road.kind === 'apron') continue;
		const P = road.pts;
		for (let i = 0; i < P.length - 1; i++)
		{
			const a = P[i], b = P[i + 1];
			const tx = b.x - a.x, tz = b.z - a.z, tl = Math.sqrt(tx * tx + tz * tz);
			if (tl < 1e-3) continue;
			const steps = Math.max(1, Math.floor(tl / 6));
			for (let k = 0; k < steps; k++)
			{
				const t = (k + 0.5) / steps;
				const px = a.x + tx * t, pz = a.z + tz * t;
				const dA = Math.sqrt((px - anchor.x) * (px - anchor.x) + (pz - anchor.z) * (pz - anchor.z));
				if (dA > radius) continue;
				const nx = -tz / tl, nz = tx / tl;
				for (let side = -1; side <= 1; side += 2)
				{
					const sx = nx * side, sz = nz * side;          // from the road towards the lot
					const rot = Math.atan2(-sx, -sz);              // local +Z (front) faces the road
					for (let set = 4; set <= 10; set += 2)
					{
						const off = road.width / 2 + set + D / 2;
						// slide the doors (local x = entryX) onto the sample point
						const cx = px + sx * off - Math.cos(rot) * entryX, cz = pz + sz * off + Math.sin(rot) * entryX;
						const ck = checkClubLot(data, cx, cz, rot, W, D, entryX, others, nearB, beach);
						if (!ck.ok) continue;
						const dd = Math.sqrt((cx - anchor.x) * (cx - anchor.x) + (cz - anchor.z) * (cz - anchor.z));
						const sc = ck.score - dd * 0.12;
						if (!best || sc > best.score) best = { x: cx, z: cz, rot: rot, carpet: ck.carpet, score: sc };
					}
				}
			}
		}
	}
	return best;
}

/** Validates every table lot and falls back to the search where one no longer fits. */
export function resolveClubSites(data: any, W: number, D: number, entryX: number, sites?: ClubSite[]): ResolvedClubSite[]
{
	const list = sites || CLUB_SITES;
	const out: ResolvedClubSite[] = [];
	const taken: { x: number; z: number; rot: number }[] = [];
	for (let i = 0; i < list.length; i++)
	{
		const s = list[i];
		const r: ResolvedClubSite = { key: s.key, name: s.name, color: s.color, area: s.area, anchor: s.anchor, beach: s.beach, x: s.x, z: s.z, rot: s.rot, carpet: s.carpet, source: 'table', score: 0 };
		const ck = checkClubLot(data, s.x, s.z, s.rot, W, D, entryX, taken, null, !!s.beach, s.beach ? 4.5 : TABLE_MAX_SLOPE);   // table lots are levelled (levelClubLot)
		if (ck.ok) { r.carpet = ck.carpet; r.score = ck.score; }
		else
		{
			const f = searchClubLot(data, s.anchor, W, D, entryX, taken, 260, !!s.beach);
			if (f) { r.x = f.x; r.z = f.z; r.rot = f.rot; r.carpet = f.carpet; r.score = f.score; r.source = 'search'; }
			else { r.source = 'none'; r.score = -1; }   // v36: never build on an unchecked anchor (old cause of clubs in roads)
			if (typeof console !== 'undefined') console.warn('[Realism] club lot "' + s.name + '" (' + s.area + ') failed: ' + ck.reason + ' -> ' + r.source);
		}
		if (r.source === 'none') continue;
		taken.push({ x: r.x, z: r.z, rot: r.rot });
		out.push(r);
	}
	return out;
}

// ---------------------------------------------------------------------------------- terrain

/**
 * Levels the terrain under a club lot (footprint + carpet) to the sidewalk height in front of
 * the doors, blended back to the old slope over a few metres. Never moves ground that roads
 * or other buildings sit on. Returns the ground height of the lot.
 */
export function levelClubLot(data: any, x: number, z: number, rot: number, W: number, D: number, entryX: number, carpet: number): number
{
	const pe = wp(x, z, rot, entryX, D / 2 + carpet);
	let lo = 1e9, hi = -1e9;
	for (let lx = -W / 2; lx <= W / 2 + 1e-6; lx += W / 6)
		for (let lz = -D / 2; lz <= D / 2 + 1e-6; lz += D / 6)
		{
			const p = wp(x, z, rot, lx, lz);
			const h = data.heightAt(p[0], p[1]);
			lo = Math.min(lo, h); hi = Math.max(hi, h);
		}
	const target = clamp(data.heightAt(pe[0], pe[1]), lo - 1, hi);
	const H: Float32Array = data.heights;
	if (!H || H.length !== VERTS * VERTS) return target;
	const PAD = 1.5, SKIRT = 5;
	const c = Math.cos(rot), s = Math.sin(rot);
	const R = Math.sqrt(W * W + (D + 2 * carpet) * (D + 2 * carpet)) / 2 + PAD + SKIRT;
	const gx0 = clamp(Math.floor((x - R + HALF) / CELL), 0, GRID_RES), gx1 = clamp(Math.ceil((x + R + HALF) / CELL), 0, GRID_RES);
	const gz0 = clamp(Math.floor((z - R + HALF) / CELL), 0, GRID_RES), gz1 = clamp(Math.ceil((z + R + HALF) / CELL), 0, GRID_RES);
	const nearB = (data.buildings || []).filter((o: any) => o.custom !== 'club' && Math.abs(o.x - x) < R + 40 && Math.abs(o.z - z) < R + 40);
	const rc = (px: number, pz: number): number => { try { return data.roadClearance ? data.roadClearance(px, pz) : 99; } catch (e) { return 99; } };
	let moved = 0;
	for (let gz = gz0; gz <= gz1; gz++)
		for (let gx = gx0; gx <= gx1; gx++)
		{
			const vx = -HALF + gx * CELL, vz = -HALF + gz * CELL;
			const dx = vx - x, dz = vz - z;
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			// distance outside the lot (footprint + carpet strip in front)
			const ex = Math.max(Math.abs(lx) - W / 2, 0);
			const ez = lz > D / 2 + carpet ? lz - (D / 2 + carpet) : Math.max(-D / 2 - lz, 0);
			const dist = Math.sqrt(ex * ex + ez * ez);
			if (dist > PAD + SKIRT) continue;
			if (rc(vx, vz) < 0.8) continue;
			let underB = false;
			for (let i = 0; i < nearB.length && !underB; i++)
			{
				const o = nearB[i];
				if (inLot(o.x, o.z, o.rot || 0, o.w, o.d, vx, vz, 1.5, 0)) underB = true;
			}
			if (underB) continue;
			const t = dist <= PAD ? 1 : 1 - smooth(PAD, PAD + SKIRT, dist);
			const v = gz * VERTS + gx;
			H[v] = H[v] + (target - 0.03 - H[v]) * t;
			moved++;
		}
	// re-seat what stands near the lot
	const fix = (L: any[], dy: number) =>
	{
		if (!L) return;
		for (let i = 0; i < L.length; i++)
		{
			const t = L[i];
			if (Math.abs(t.x - x) > R || Math.abs(t.z - z) > R) continue;
			t.y = data.heightAt(t.x, t.z) + dy;
		}
	};
	if (moved > 0) { fix(data.trees, -0.15); fix(data.lamps, -0.1); fix(data.props, 0); }
	return target;
}

function smooth(a: number, b: number, v: number): number
{
	const t = clamp((v - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
}
