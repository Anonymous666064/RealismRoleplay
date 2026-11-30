/*
 * RealismMountainLots.ts  [G]
 * ---------------------------
 * Fixed lots for the mountainside homes on Verano Peak (Summit Road). Pure data code (no three.js /
 * cannon.js), so it runs headless and in the map tools.
 *
 *  - MOUNTAIN_LOTS: the frozen table (seed 1337), found once with searchMountainLots() and re-validated
 *    every load with checkMountainLot() (exact road polylines via RealismClubSites.lotRoadGap, oriented
 *    building boxes via obbOverlap, slope / cut / fill limits). A table lot that no longer fits (another
 *    seed, a map change) is dropped and replaced by a deterministic search along the mountain roads.
 *  - Lot frame (same convention as Frame): local +Z (the front: entrance, garage, apron) faces the road;
 *    the rear (local -Z) looks down the slope and carries the cantilevered terraces.
 *      house footprint   x in [-W/2, W/2], z in [-D/2, D/2]
 *      rear deck         z in [-D/2 - back, -D/2]         (cantilevered, ground left natural below)
 *      front apron       z in [D/2, D/2 + apron]          (parking / turnaround, paved)
 *      driveway          x in [dx - 3, dx + 3], z in [D/2 + apron, D/2 + apron + drive + 1] (ends on the road)
 *  - levelMountainLot() benches the terrain grid (data.heights, so heightAt() follows) under the house,
 *    the apron and the driveway (graded from the pad down / up to the road) and blends back to the
 *    natural slope over a skirt; trees / lamps / props on the lot are removed, the rest re-seated.
 */

import { HALF, CELL, VERTS, GRID_RES } from './RealismMapData';
import { lotRoadGap, obbOverlap } from './RealismClubSites';
import { ROAD_LIFT, TERRAIN_GAP, ROAD_SHOULDER } from './RealismRoadNet';   // [merge v38] drive meets the [I] deck / verge

export type MountainKind = 'mansion' | 'home';

export interface LotSpec { W: number; D: number; back: number; apron: number; }

export const LOT_SPECS: { [k: string]: LotSpec } = {
	mansion: { W: 30, D: 20, back: 3.6, apron: 7 },
	home: { W: 16, D: 12, back: 2.6, apron: 5 },
};

export interface MountainLot
{
	key: string;           // stable id: 'mansion0'.., 'home0'..
	kind: MountainKind;
	x: number; z: number; rot: number;
	drive: number;         // driveway length from the apron front to the road edge
	dx: number;            // local x of the driveway centre line
	padY?: number;         // filled by levelMountainLot
	roadY?: number;
	source?: string;       // 'table' | 'search'
	clearance?: number;    // metres from the lot (house + deck + apron, + 2 m margin) to the nearest road edge
	road?: string;
	cut?: number; fill?: number;
}

/**
 * Frozen lots (seed 1337 county, Summit Road). Found with searchMountainLots(); do not edit by hand
 * unless the map changes. checkMountainLot() re-validates them every load.
 */
export const MOUNTAIN_LOTS: MountainLot[] = [
	{ key: 'mansion0', kind: 'mansion', x: 502.18, z: -443.05, rot: 3.12112, drive: 14, dx: 0 },   // v38: re-found for the [I] road net
	{ key: 'mansion1', kind: 'mansion', x: 549.04, z: -242.46, rot: 0.58745, drive: 14, dx: 0 },
	{ key: 'mansion2', kind: 'mansion', x: 591.51, z: -276.30, rot: 0.86200, drive: 14, dx: 0 },
	{ key: 'mansion3', kind: 'mansion', x: 358.78, z: -431.73, rot: -0.65023, drive: 7, dx: 0 },   // v38: re-found for the [I] road net
	{ key: 'home0', kind: 'home', x: 665.07, z: -315.20, rot: -1.48690, drive: 4, dx: 0 },
	{ key: 'home1', kind: 'home', x: 329.19, z: -496.25, rot: 0.18562, drive: 4, dx: 0 },
	{ key: 'home2', kind: 'home', x: 468.74, z: -352.01, rot: -3.08742, drive: 4, dx: 0 },
	{ key: 'home3', kind: 'home', x: 652.07, z: -348.43, rot: -0.96726, drive: 4, dx: 0 },
	{ key: 'home4', kind: 'home', x: 573.98, z: -350.74, rot: 2.89848, drive: 10, dx: 0 },
	{ key: 'home5', kind: 'home', x: 657.73, z: -272.17, rot: -2.05107, drive: 7, dx: 0 },   // v38: re-found for the [I] road net
	{ key: 'home6', kind: 'home', x: 538.19, z: -357.81, rot: -3.08096, drive: 4, dx: 0 },
	{ key: 'home7', kind: 'home', x: 504.27, z: -354.91, rot: -3.04639, drive: 4, dx: 0 },
];

export const DRIVE_W = 6;
export const MIN_ROAD_GAP = 2.5;      // lot rectangle (+ margin) to any road edge
export const MAX_CUT = 10;            // metres of terrain removed under the house at most (retaining walls up-slope)
export const MAX_FILL = 12;           // downhill drop under the house at most: carried by the stone plinth / lower storeys, not filled
export const MAX_DRIVE_GRADE = 0.16;

function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }
function smooth(a: number, b: number, v: number): number { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

export function lotWp(L: { x: number; z: number; rot: number }, lx: number, lz: number): number[]
{
	const c = Math.cos(L.rot), s = Math.sin(L.rot);
	return [L.x + lx * c + lz * s, L.z - lx * s + lz * c];
}

export function lotLocal(L: { x: number; z: number; rot: number }, px: number, pz: number): number[]
{
	const c = Math.cos(L.rot), s = Math.sin(L.rot);
	const dx = px - L.x, dz = pz - L.z;
	return [dx * c - dz * s, dx * s + dz * c];
}

/** Road point nearest to (x, z): { y, d, road }. */
function nearestRoad(data: any, x: number, z: number): { y: number; d: number; road: string; tx: number; tz: number; px: number; pz: number }
{
	let best = { y: 0, d: 1e18, road: '', tx: 1, tz: 0, px: x, pz: z };
	const roads: any[] = data.roads || [];
	for (let r = 0; r < roads.length; r++)
	{
		const P = roads[r].pts;
		if (!P || P.length < 2) continue;
		for (let i = 0; i < P.length - 1; i++)
		{
			const a = P[i], b = P[i + 1];
			if (Math.abs(a.x - x) > 200 && Math.abs(b.x - x) > 200) continue;
			if (Math.abs(a.z - z) > 200 && Math.abs(b.z - z) > 200) continue;
			const dx = b.x - a.x, dz = b.z - a.z, l = dx * dx + dz * dz;
			const t = l > 0 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / l, 0, 1) : 0;
			const px = a.x + dx * t, pz = a.z + dz * t;
			const d = Math.hypot(x - px, z - pz) - (roads[r].width || 8) / 2;
			if (d < best.d)
			{
				const ll = Math.sqrt(l) || 1;
				best = { y: a.y + (b.y - a.y) * t, d: d, road: roads[r].name || ('road ' + r), tx: dx / ll, tz: dz / ll, px: px, pz: pz };
			}
		}
	}
	return best;
}

export interface MountainCheck { ok: boolean; reason: string; score: number; padY: number; roadY: number; cut: number; fill: number; clearance: number; road: string; grade: number; }

/** Validates a lot against the live map. `others` are lots already accepted. */
export function checkMountainLot(data: any, L: MountainLot, others: MountainLot[], nearB?: any[]): MountainCheck
{
	const sp = LOT_SPECS[L.kind];
	const out: MountainCheck = { ok: false, reason: '', score: 1e9, padY: 0, roadY: 0, cut: 0, fill: 0, clearance: 0, road: '', grade: 0 };
	if (!sp) { out.reason = 'kind'; return out; }
	if (!isFinite(L.x) || !isFinite(L.z) || !isFinite(L.rot)) { out.reason = 'nan'; return out; }
	if (Math.abs(L.x) > HALF - 60 || Math.abs(L.z) > HALF - 60) { out.reason = 'edge'; return out; }
	const zf = sp.D / 2 + sp.apron;                 // apron front edge
	const zb = -sp.D / 2 - sp.back;
	// 1) lot rectangle (house + deck + apron) keeps off every road (exact polylines)
	const g = lotRoadGap(data, L.x, L.z, L.rot, -sp.W / 2 - 2, zb - 2, sp.W / 2 + 2, zf);
	if (g.gap < MIN_ROAD_GAP) { out.reason = 'road ' + g.gap.toFixed(1) + ' ' + g.road; return out; }
	if (g.deadEnd < 8) { out.reason = 'dead end'; return out; }
	if (g.junction < 4) { out.reason = 'junction'; return out; }
	out.clearance = g.gap; out.road = g.road;
	// 2) driveway: ends on a road, crosses nothing on the way
	const dg = lotRoadGap(data, L.x, L.z, L.rot, L.dx - DRIVE_W / 2, zf, L.dx + DRIVE_W / 2, zf + Math.max(0.5, L.drive - 1.2));
	if (dg.gap < 0.3) { out.reason = 'drive crosses road'; return out; }
	const end = lotWp(L, L.dx, zf + L.drive + 0.6);
	const nr = nearestRoad(data, end[0], end[1]);
	if (nr.d > 0.8) { out.reason = 'drive misses road ' + nr.d.toFixed(1); return out; }
	if (dg.junction < 1) { out.reason = 'drive junction'; return out; }
	// 3) buildings + other lots
	const bl: any[] = nearB || data.buildings || [];
	const R = Math.hypot(sp.W, sp.D + sp.back + sp.apron + L.drive) / 2 + 30;
	const cz = (zb + zf + L.drive) / 2;
	const cc = lotWp(L, 0, cz);
	const totalD = zf + L.drive - zb;
	for (let i = 0; i < bl.length; i++)
	{
		const o = bl[i];
		if (!o || o.custom === 'mhome' || Math.abs(o.x - L.x) > R + 40 || Math.abs(o.z - L.z) > R + 40) continue;
		if (obbOverlap(cc[0], cc[1], sp.W + 4, totalD + 4, L.rot, o.x, o.z, o.w, o.d, o.rot || 0, 4)) { out.reason = 'building'; return out; }
	}
	for (let i = 0; i < others.length; i++)
	{
		const o = others[i];
		if (o === L) continue;
		const os = LOT_SPECS[o.kind];
		const ozf = os.D / 2 + os.apron, ozb = -os.D / 2 - os.back;
		const oc = lotWp(o, 0, (ozb + ozf + o.drive) / 2);
		if (obbOverlap(cc[0], cc[1], sp.W + 4, totalD + 4, L.rot, oc[0], oc[1], os.W + 4, ozf + o.drive - ozb + 4, o.rot, 6)) { out.reason = 'lot ' + o.key; return out; }
	}
	// 4) heights: pad at the road height where the driveway meets it, cut / fill limits, drive grade
	const pe = lotWp(L, L.dx, zf + L.drive);
	const roadY = Math.max(nearestRoad(data, pe[0], pe[1]).y, data.heightAt(pe[0], pe[1]));
	let lo = 1e9, hi = -1e9, sum = 0, n = 0;
	for (let lx = -sp.W / 2; lx <= sp.W / 2 + 1e-6; lx += sp.W / 8)
		for (let lz = -sp.D / 2; lz <= zf + 1e-6; lz += (zf + sp.D / 2) / 8)
		{
			const p = lotWp(L, lx, lz);
			const h = data.heightAt(p[0], p[1]);
			lo = Math.min(lo, h); hi = Math.max(hi, h); sum += h; n++;
		}
	// the pad sits between the road height and the mean ground, within the drive grade
	const maxDelta = MAX_DRIVE_GRADE * Math.max(1, L.drive + sp.apron * 0.5);
	const mean = sum / n;
	const padY = clamp(mean, roadY - maxDelta, roadY + maxDelta);
	out.padY = padY; out.roadY = roadY;
	out.cut = Math.max(0, hi - padY); out.fill = Math.max(0, padY - lo);
	out.grade = Math.abs(padY - roadY) / Math.max(1, L.drive + sp.apron * 0.5);
	if (out.cut > MAX_CUT) { out.reason = 'cut ' + out.cut.toFixed(1); return out; }
	if (out.fill > MAX_FILL) { out.reason = 'fill ' + out.fill.toFixed(1); return out; }
	// rear: on the slope side (the view); lower ground behind = cantilever. Too deep a drop is fine for a deck.
	const rb = lotWp(L, 0, zb - 6);
	const rear = data.heightAt(rb[0], rb[1]);
	const view = clamp(padY - rear, -4, 12);
	// water
	const lake = data.lake;
	if (lake && Math.hypot((L.x - lake.x) / (lake.rx + 30), (L.z - lake.z) / (lake.rz + 30)) < 1) { out.reason = 'lake'; return out; }
	// clutter (trees are cleared, a few is fine)
	out.ok = true;
	out.score = out.cut * 1.4 + out.fill * 1.2 + out.grade * 30 - view * 0.6 + Math.max(0, 6 - g.gap) * 0.5 + L.drive * 0.08;
	return out;
}

/** Deterministic search along the mountain roads (Summit Road first). */
export function searchMountainLots(data: any, nMansion: number = 4, nHome: number = 8): MountainLot[]
{
	const roads: any[] = (data.roads || []).filter((r: any) => r && r.pts && r.pts.length > 2 && /rural|street|avenue/.test(r.kind || ''));
	const isMountain = (x: number, z: number) => Math.sqrt((x - 600) * (x - 600) + (z + 760) * (z + 760) * 1.3) < 640 && data.heightAt(x, z) > 30;
	const cands: { L: MountainLot; c: MountainCheck }[] = [];
	const nearB = (data.buildings || []).filter((o: any) => isMountain(o.x, o.z) || o.custom === 'lookout');
	for (const kind of ['mansion', 'home'] as MountainKind[])
	{
		const sp = LOT_SPECS[kind];
		for (let r = 0; r < roads.length; r++)
		{
			const road = roads[r];
			const P = road.pts;
			let acc = 0;
			for (let i = 1; i < P.length - 1; i++)
			{
				acc += Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
				if (acc < 7) continue;
				acc = 0;
				const p = P[i];
				if (!isMountain(p.x, p.z)) continue;
				const tx = P[i + 1].x - P[i - 1].x, tz = P[i + 1].z - P[i - 1].z, tl = Math.hypot(tx, tz) || 1;
				for (let side = -1; side <= 1; side += 2)
				{
					const nx = -tz / tl * side, nz = tx / tl * side;          // away from the road
					for (const drive of [4, 7, 10, 14])
					{
						const off = (road.width || 8) / 2 + drive + sp.apron + sp.D / 2;
						const x = p.x + nx * off, z = p.z + nz * off;
						const rot = Math.atan2(-nx, -nz);                          // local +z towards the road
						const L: MountainLot = { key: '', kind: kind, x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, rot: Math.round(rot * 1e5) / 1e5, drive: drive, dx: 0 };
						const c = checkMountainLot(data, L, [], nearB);
						if (c.ok) cands.push({ L: L, c: c });
					}
				}
			}
		}
	}
	cands.sort((a, b) => (a.L.kind === b.L.kind ? 0 : (a.L.kind === 'mansion' ? -1 : 1)) || a.c.score - b.c.score);
	const out: MountainLot[] = [];
	let nm = 0, nh = 0;
	for (let i = 0; i < cands.length; i++)
	{
		const L = cands[i].L;
		if (L.kind === 'mansion' && nm >= nMansion) continue;
		if (L.kind === 'home' && nh >= nHome) continue;
		const c = checkMountainLot(data, L, out, nearB);
		if (!c.ok) continue;
		// keep lots apart (privacy / views)
		let far = true;
		for (let k = 0; k < out.length && far; k++) if (Math.hypot(out[k].x - L.x, out[k].z - L.z) < (L.kind === 'mansion' || out[k].kind === 'mansion' ? 52 : 34)) far = false;
		if (!far) continue;
		L.key = L.kind + (L.kind === 'mansion' ? nm : nh);
		if (L.kind === 'mansion') nm++; else nh++;
		L.source = 'search';
		out.push(L);
	}
	return out;
}

/** Table lots that still fit, plus searched replacements for the rest. */
export function resolveMountainLots(data: any, table?: MountainLot[]): MountainLot[]
{
	const list = (table || MOUNTAIN_LOTS).map((l) => ({ key: l.key, kind: l.kind, x: l.x, z: l.z, rot: l.rot, drive: l.drive, dx: l.dx } as MountainLot));
	const out: MountainLot[] = [];
	for (let i = 0; i < list.length; i++)
	{
		const c = checkMountainLot(data, list[i], out);
		if (!c.ok) { console.warn('[Realism] mountain lot ' + list[i].key + ' dropped: ' + c.reason); continue; }
		list[i].source = 'table';
		out.push(list[i]);
	}
	const wantM = 4 - out.filter((l) => l.kind === 'mansion').length, wantH = 8 - out.filter((l) => l.kind === 'home').length;
	if (wantM > 0 || wantH > 0)
	{
		const found = searchMountainLots(data, 4, 8);
		let nm = out.filter((l) => l.kind === 'mansion').length, nh = out.filter((l) => l.kind === 'home').length;
		for (let i = 0; i < found.length; i++)
		{
			const L = found[i];
			if (L.kind === 'mansion' ? nm >= 4 : nh >= 8) continue;
			if (!checkMountainLot(data, L, out).ok) continue;
			let used = true;
			const base = L.kind;
			for (let k = 0; used; k++) { L.key = base + k; used = out.some((o) => o.key === L.key); }
			if (L.kind === 'mansion') nm++; else nh++;
			out.push(L);
		}
	}
	return out;
}

/**
 * Benches the terrain under a lot. Pad (house + apron) at padY - 0.05, rear deck strip cut down to
 * padY - 0.6 where the ground is higher (never filled: the deck cantilevers), driveway graded linearly
 * from the pad to the road, skirt blended back to the natural slope. Road surfaces and other buildings'
 * ground are never moved. Returns the number of grid points changed.
 */
export function levelMountainLot(data: any, L: MountainLot, padY: number, roadY: number): number
{
	const sp = LOT_SPECS[L.kind];
	const H: Float32Array = data.heights;
	if (!H || H.length !== VERTS * VERTS) return 0;
	const zf = sp.D / 2 + sp.apron, zb = -sp.D / 2 - sp.back, zEnd = zf + L.drive + 0.5;
	const SK = 7;
	const R = Math.hypot(sp.W / 2 + SK + 4, Math.max(zEnd, -zb) + SK + 4);
	const gx0 = clamp(Math.floor((L.x - R + HALF) / CELL), 0, GRID_RES), gx1 = clamp(Math.ceil((L.x + R + HALF) / CELL), 0, GRID_RES);
	const gz0 = clamp(Math.floor((L.z - R + HALF) / CELL), 0, GRID_RES), gz1 = clamp(Math.ceil((L.z + R + HALF) / CELL), 0, GRID_RES);
	const nearB = (data.buildings || []).filter((o: any) => Math.abs(o.x - L.x) < R + 40 && Math.abs(o.z - L.z) < R + 40);
	const rc = (px: number, pz: number): number => { try { return data.roadClearance ? data.roadClearance(px, pz) : 99; } catch (e) { return 99; } };
	const orig = new Float32Array(0);
	void orig;
	let moved = 0;
	for (let gz = gz0; gz <= gz1; gz++)
		for (let gx = gx0; gx <= gx1; gx++)
		{
			const vx = -HALF + gx * CELL, vz = -HALF + gz * CELL;
			const l = lotLocal(L, vx, vz);
			const lx = l[0], lz = l[1];
			// distance outside the pad (house + apron + 1.5 m)
			const ex = Math.max(Math.abs(lx) - sp.W / 2 - 1.5, 0);
			const ezPad = lz > zf + 1 ? lz - zf - 1 : Math.max(-sp.D / 2 - 1.5 - lz, 0);
			const dPad = Math.hypot(ex, ezPad);
			// driveway corridor
			const exD = Math.max(Math.abs(lx - L.dx) - DRIVE_W / 2 - 1, 0);
			const ezD = lz < zf ? zf - lz : Math.max(lz - zEnd, 0);
			const dDrive = Math.hypot(exD, ezD);
			// deck strip
			const inDeck = Math.abs(lx) < sp.W / 2 + 1.5 && lz < -sp.D / 2 && lz > zb - 1.5;
			if (dPad > SK && dDrive > SK && !inDeck) continue;
			const v = gz * VERTS + gx;
			const h0 = H[v];
			if (rc(vx, vz) < ROAD_SHOULDER) continue;   // [merge v38] keep the [I] verge (deck - gap) the drive runs onto
			let underB = false;
			for (let i = 0; i < nearB.length && !underB; i++)
			{
				const o = nearB[i];
				const c = Math.cos(o.rot || 0), s = Math.sin(o.rot || 0);
				const ddx = vx - o.x, ddz = vz - o.z;
				if (Math.abs(ddx * c - ddz * s) < o.w / 2 + 1.5 && Math.abs(ddx * s + ddz * c) < o.d / 2 + 1.5) underB = true;
			}
			if (underB) continue;
			let target = h0, w = 0;
			if (dPad <= 0) { target = padY - 0.05; w = 1; }
			else
			{
				const wp = 1 - smooth(0, SK, dPad);
				let tD = h0, wD = 0;
				if (dDrive <= SK)
				{
					const t = clamp((lz - zf) / Math.max(1, zEnd - zf), 0, 1);
					tD = padY + (roadY + ROAD_LIFT - TERRAIN_GAP - padY) * t - 0.06 * (1 - t);   // [merge v38] ends at verge height
					wD = dDrive <= 0 ? 1 : 1 - smooth(0, SK, dDrive);
				}
				if (wD >= wp) { target = tD; w = wD; } else { target = padY - 0.05; w = wp; }
				if (inDeck && h0 > padY - 0.6) { const td = padY - 0.6; if (w < 1) { target = td; w = 1; } }
			}
			if (inDeck && dPad > 0 && target > h0 && h0 < padY - 0.6) { target = h0; }   // never fill under the deck
			const h1 = h0 + (target - h0) * w;
			if (Math.abs(h1 - h0) > 0.002) { H[v] = h1; moved++; }
		}
	// clear the lot, re-seat what stands near it
	const inside = (x: number, z: number, m: number) =>
	{
		const l = lotLocal(L, x, z);
		if (Math.abs(l[0]) < sp.W / 2 + m && l[1] > zb - m && l[1] < zf + m) return true;
		return Math.abs(l[0] - L.dx) < DRIVE_W / 2 + m && l[1] >= zf - m && l[1] < zEnd + m;
	};
	const clear = (arr: any[], m: number, dy: number) =>
	{
		if (!arr) return;
		let j = 0;
		for (let i = 0; i < arr.length; i++)
		{
			const t = arr[i];
			if (Math.abs(t.x - L.x) < R + 4 && Math.abs(t.z - L.z) < R + 4)
			{
				if (inside(t.x, t.z, m)) continue;
				t.y = data.heightAt(t.x, t.z) + dy;
			}
			arr[j++] = t;
		}
		arr.length = j;
	};
	clear(data.trees, 3, -0.15);
	clear(data.lamps, 1, -0.1);
	clear(data.props, 1, 0);
	return moved;
}
