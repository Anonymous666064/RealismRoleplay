/*
 * RealismRoadNet.ts  [I]
 * ----------------------
 * Pure road-network geometry for San Verano County (no three.js / cannon imports, unit-testable):
 *
 *  - findRoadJunctions(): every place two road ribbons meet (crossings, T-ends, airport surfaces), with
 *    per-road cut stations: each road ribbon stops at its cut and a junction pad fills the inside, so the
 *    drivable surface is ONE surface (no overlapping coplanar ribbons, no step where a pad sits on top).
 *  - reconcileRoadHeights(): all roads meeting at a junction share one height there (flat zone out to the
 *    cut, then a smooth ramp back to the road's own profile), so edges are shared at every join.
 *  - the deck: ROAD_LIFT above the profile for every road kind (no 2-4 cm steps where kinds meet),
 *    terrain held TERRAIN_GAP under the deck and its shoulder, so it never pokes through and there is no
 *    tall lip at the road edge.
 *  - RoadIndex: fast clearance queries against the exact ribbons + pads (pole validator, audits).
 *  - junction pole placement (signals / stop signs) on the corner outside the carriageway + validator.
 */

export const ROAD_LIFT = 0.06;        // deck above the road profile, all kinds
export const TERRAIN_GAP = 0.06;      // terrain under the deck (and its shoulder) sits this far below it
export const ROAD_SHOULDER = 2.5;     // terrain held at deck - gap this far past the road edge (verge)
export const POLE_CLEAR = 0.9;        // min distance from a pole centre to any road / pad edge (pole r 0.25 + curb gap)

export interface NetPt { x: number; z: number; y: number; s: number; }
export interface NetRoad { name: string; kind: string; width: number; pts: NetPt[]; }

export interface JunctionArm
{
	road: number;
	dir: number;          // +1: the arm runs toward increasing s, -1 toward decreasing s
	sCut: number;         // station where the road ribbon resumes (pad boundary)
	x: number; z: number; // centreline point at the cut
	tx: number; tz: number; // unit direction pointing OUT of the junction at the cut
	hw: number;
}

export interface RoadJunction
{
	x: number; z: number; y: number;
	roads: { road: number; s: number; s0: number; s1: number }[];   // [s0, s1]: station range covered by the pad
	arms: JunctionArm[];
	hull: number[][];      // convex pad outline [x, z], counter-clockwise seen from above (+y)
	padY: number;          // deck height of the pad (all cut edges sit at this height)
}

export interface RoadNet
{
	junctions: RoadJunction[];
	cuts: { [road: number]: number[][] };   // per road: sorted [s0, s1] ranges drawn by pads
	stats: { [k: string]: number };
}

const RANK: { [k: string]: number } = { highway: 4, runway: 4, avenue: 3, taxiway: 2, apron: 2, rural: 2, street: 1 };

function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }
function smoothstep(a: number, b: number, v: number): number { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

// ---------------------------------------------------------------------------------------------
// Frames along a road polyline
// ---------------------------------------------------------------------------------------------

/** Index i with pts[i].s <= s < pts[i+1].s (clamped). */
export function segAt(pts: NetPt[], s: number): number
{
	let lo = 0, hi = pts.length - 2;
	if (hi < 0) return 0;
	if (s <= pts[0].s) return 0;
	if (s >= pts[hi].s) return hi;
	while (lo < hi)
	{
		const mid = (lo + hi + 1) >> 1;
		if (pts[mid].s <= s) lo = mid; else hi = mid - 1;
	}
	return lo;
}

/** Unit tangent at vertex i (central difference, as the ribbon builder has always used). */
export function vertexTangent(pts: NetPt[], i: number): number[]
{
	const n = pts.length;
	const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)];
	let tx = b.x - a.x, tz = b.z - a.z;
	const l = Math.sqrt(tx * tx + tz * tz) || 1;
	return [tx / l, tz / l];
}

export interface Frame { x: number; y: number; z: number; tx: number; tz: number; nx: number; nz: number; }

/** Centreline point, profile height and unit tangent / left normal at station s. Vertices give exactly the vertex values. */
export function frameAt(road: NetRoad, s: number): Frame
{
	const P = road.pts;
	const i = segAt(P, s);
	const a = P[i], b = P[Math.min(i + 1, P.length - 1)];
	const t = b.s > a.s ? clamp((s - a.s) / (b.s - a.s), 0, 1) : 0;
	const ta = vertexTangent(P, i), tb = vertexTangent(P, Math.min(i + 1, P.length - 1));
	let tx = ta[0] + (tb[0] - ta[0]) * t, tz = ta[1] + (tb[1] - ta[1]) * t;
	const l = Math.sqrt(tx * tx + tz * tz) || 1;
	tx /= l; tz /= l;
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, tx: tx, tz: tz, nx: -tz, nz: tx };
}

/** Deck (drivable surface) height at station s. */
export function deckY(road: NetRoad, s: number): number { return frameAt(road, s).y + ROAD_LIFT; }

/** Nearest station on a road to (x, z) and the planar distance. */
export function nearestStation(road: NetRoad, x: number, z: number): { s: number; d: number }
{
	const P = road.pts;
	let best = 1e18, bs = 0;
	for (let j = 0; j < P.length - 1; j++)
	{
		const dx = P[j + 1].x - P[j].x, dz = P[j + 1].z - P[j].z;
		const l2 = dx * dx + dz * dz;
		let t = l2 > 0 ? ((x - P[j].x) * dx + (z - P[j].z) * dz) / l2 : 0;
		t = clamp(t, 0, 1);
		const px = P[j].x + dx * t, pz = P[j].z + dz * t;
		const d = (px - x) * (px - x) + (pz - z) * (pz - z);
		if (d < best) { best = d; bs = P[j].s + (P[j + 1].s - P[j].s) * t; }
	}
	return { s: bs, d: Math.sqrt(best) };
}

/** Insert a vertex at station s (no geometric change: the polyline stays the same). Returns its index. */
export function insertStation(road: NetRoad, s: number): number
{
	const P = road.pts;
	const total = P[P.length - 1].s;
	if (s <= 0.02) return 0;
	if (s >= total - 0.02) return P.length - 1;
	const i = segAt(P, s);
	if (Math.abs(P[i].s - s) < 0.05) return i;
	if (Math.abs(P[i + 1].s - s) < 0.05) return i + 1;
	const a = P[i], b = P[i + 1];
	const t = (s - a.s) / (b.s - a.s);
	P.splice(i + 1, 0, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, y: a.y + (b.y - a.y) * t, s: s });
	return i + 1;
}

// ---------------------------------------------------------------------------------------------
// Junction detection (plan only: run before road heights are computed)
// ---------------------------------------------------------------------------------------------

function convexHull(points: number[][]): number[][]
{
	const p = points.slice().sort((a, b) => a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]);
	if (p.length < 3) return p;
	const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	const lower: number[][] = [], upper: number[][] = [];
	for (let i = 0; i < p.length; i++)
	{
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p[i]) <= 1e-9) lower.pop();
		lower.push(p[i]);
	}
	for (let i = p.length - 1; i >= 0; i--)
	{
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p[i]) <= 1e-9) upper.pop();
		upper.push(p[i]);
	}
	upper.pop(); lower.pop();
	return lower.concat(upper);   // counter-clockwise in (x, z)
}

/** Signed distance from (x, z) to a convex polygon (negative inside). */
export function hullDistance(hull: number[][], x: number, z: number): number
{
	let inside = true, best = 1e18;
	const n = hull.length;
	// orientation of the hull in the x/z plane
	let area = 0;
	for (let i = 0; i < n; i++) { const a = hull[i], b = hull[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
	const sgn = area >= 0 ? 1 : -1;
	for (let i = 0; i < n; i++)
	{
		const a = hull[i], b = hull[(i + 1) % n];
		const ex = b[0] - a[0], ez = b[1] - a[1];
		const c = (ex * (z - a[1]) - ez * (x - a[0])) * sgn;
		if (c < 0) inside = false;
		const l2 = ex * ex + ez * ez;
		let t = l2 > 0 ? ((x - a[0]) * ex + (z - a[1]) * ez) / l2 : 0;
		t = clamp(t, 0, 1);
		const dx = a[0] + ex * t - x, dz = a[1] + ez * t - z;
		best = Math.min(best, Math.sqrt(dx * dx + dz * dz));
	}
	return inside ? -best : best;
}

interface Cand { x: number; z: number; n: number; roads: number[]; }

/**
 * Finds every junction, cuts each road at the pad boundary (vertices inserted at the cut stations and along
 * the height ramp so the flat zone is represented exactly). Run on the plan before heights are computed.
 */
export function findRoadJunctions(roads: NetRoad[]): RoadNet
{
	const cands: Cand[] = [];
	const add = (x: number, z: number, r1: number, r2: number) =>
	{
		for (let k = 0; k < cands.length; k++)
		{
			const c = cands[k];
			if ((c.x - x) * (c.x - x) + (c.z - z) * (c.z - z) < 14 * 14)
			{
				if (c.roads.indexOf(r1) < 0) c.roads.push(r1);
				if (c.roads.indexOf(r2) < 0) c.roads.push(r2);
				return;
			}
		}
		cands.push({ x: x, z: z, n: 1, roads: [r1, r2] });
	};
	// crossings
	for (let r1 = 0; r1 < roads.length; r1++)
	{
		for (let r2 = r1 + 1; r2 < roads.length; r2++)
		{
			const A = roads[r1].pts, B = roads[r2].pts;
			for (let i = 0; i < A.length - 1; i++)
			{
				const ax = A[i].x, az = A[i].z, bx = A[i + 1].x, bz = A[i + 1].z;
				const minx = Math.min(ax, bx) - 1, maxx = Math.max(ax, bx) + 1, minz = Math.min(az, bz) - 1, maxz = Math.max(az, bz) + 1;
				for (let j = 0; j < B.length - 1; j++)
				{
					const cx = B[j].x, cz = B[j].z, dx = B[j + 1].x, dz = B[j + 1].z;
					if (Math.max(cx, dx) < minx || Math.min(cx, dx) > maxx || Math.max(cz, dz) < minz || Math.min(cz, dz) > maxz) continue;
					const ex = bx - ax, ez = bz - az, fx = dx - cx, fz = dz - cz;
					const den = ex * fz - ez * fx;
					if (Math.abs(den) < 1e-9) continue;
					const t = ((cx - ax) * fz - (cz - az) * fx) / den;
					const u = ((cx - ax) * ez - (cz - az) * ex) / den;
					if (t >= -0.001 && t <= 1.001 && u >= -0.001 && u <= 1.001) add(ax + ex * t, az + ez * t, r1, r2);
				}
			}
		}
	}
	// ends that stop on (or overlap) another road
	for (let r1 = 0; r1 < roads.length; r1++)
	{
		const P = roads[r1].pts;
		const ends = [P[0], P[P.length - 1]];
		for (let e = 0; e < 2; e++)
		{
			for (let r2 = 0; r2 < roads.length; r2++)
			{
				if (r2 === r1) continue;
				const ns = nearestStation(roads[r2], ends[e].x, ends[e].z);
				if (ns.d < roads[r2].width / 2 + roads[r1].width / 2 + 1)
				{
					const f = frameAt(roads[r2], ns.s);
					add(f.x, f.z, r1, r2);
				}
			}
		}
	}

	interface J0 { x: number; z: number; roads: { road: number; s: number; tx: number; tz: number }[]; }
	let js: J0[] = cands.map((c) => ({ x: c.x, z: c.z, roads: c.roads.map((r) => { const ns = nearestStation(roads[r], c.x, c.z); const f = frameAt(roads[r], ns.s); return { road: r, s: ns.s, tx: f.tx, tz: f.tz }; }) }));

	const radiusOf = (j: J0, k: number): number =>
	{
		const a = j.roads[k], hwA = roads[a.road].width / 2;
		let R = Math.max(1.5, hwA * 0.25);
		for (let m = 0; m < j.roads.length; m++)
		{
			if (m === k) continue;
			const b = j.roads[m], hwB = roads[b.road].width / 2;
			const sn0 = Math.abs(a.tx * b.tz - a.tz * b.tx);
			if (sn0 < 0.3) continue;   // (nearly) collinear: a road continuing on the far side, or a parallel apron: no crossing overlap
			const sn = sn0;
			const cs = Math.abs(a.tx * b.tx + a.tz * b.tz);
			R = Math.max(R, hwB / sn + hwA * cs / sn + 0.75);
		}
		return Math.min(R, 45);
	};

	// merge junctions whose zones touch on a shared road
	let merged = true, guard = 0;
	while (merged && guard++ < 50)
	{
		merged = false;
		for (let p = 0; p < js.length && !merged; p++)
		{
			for (let q = p + 1; q < js.length && !merged; q++)
			{
				for (let a = 0; a < js[p].roads.length && !merged; a++)
				{
					for (let b = 0; b < js[q].roads.length && !merged; b++)
					{
						if (js[p].roads[a].road !== js[q].roads[b].road) continue;
						const gap = Math.abs(js[p].roads[a].s - js[q].roads[b].s);
						if (gap < radiusOf(js[p], a) + radiusOf(js[q], b) + 2)
						{
							const all = js[p].roads.map((r) => r.road);
							for (let k = 0; k < js[q].roads.length; k++) if (all.indexOf(js[q].roads[k].road) < 0) all.push(js[q].roads[k].road);
							const x = (js[p].x + js[q].x) / 2, z = (js[p].z + js[q].z) / 2;
							js[p] = { x: x, z: z, roads: all.map((r) => { const ns = nearestStation(roads[r], x, z); const f = frameAt(roads[r], ns.s); return { road: r, s: ns.s, tx: f.tx, tz: f.tz }; }) };
							js.splice(q, 1);
							merged = true;
						}
					}
				}
			}
		}
	}

	const net: RoadNet = { junctions: [], cuts: {}, stats: { junctions: 0, arms: 0, stubs: 0, maxRadius: 0, inserted: 0 } };
	const n0 = roads.reduce((a, r) => a + r.pts.length, 0);
	for (let k = 0; k < js.length; k++)
	{
		const j = js[k];
		const J: RoadJunction = { x: j.x, z: j.z, y: 0, roads: [], arms: [], hull: [], padY: 0 };
		for (let m = 0; m < j.roads.length; m++)
		{
			const e = j.roads[m], road = roads[e.road], total = road.pts[road.pts.length - 1].s;
			const R = radiusOf(j, m);
			net.stats.maxRadius = Math.max(net.stats.maxRadius, R);
			let s0 = e.s - R, s1 = e.s + R;
			if (s0 < 0.75) s0 = 0;
			if (s1 > total - 0.75) s1 = total;
			J.roads.push({ road: e.road, s: e.s, s0: s0, s1: s1 });
			(net.cuts[e.road] = net.cuts[e.road] || []).push([s0, s1]);
		}
		net.junctions.push(J);
	}
	// merge overlapping cut ranges on each road
	for (const key in net.cuts)
	{
		if (!net.cuts.hasOwnProperty(key)) continue;
		const list = net.cuts[key].sort((a, b) => a[0] - b[0]);
		const out: number[][] = [];
		for (let i = 0; i < list.length; i++)
		{
			if (out.length && list[i][0] <= out[out.length - 1][1] + 0.5) out[out.length - 1][1] = Math.max(out[out.length - 1][1], list[i][1]);
			else out.push([list[i][0], list[i][1]]);
		}
		net.cuts[key] = out;
	}
	// vertices exactly at every cut, plus a 4 m comb through the following ramps (the flat zone is exact)
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		for (let m = 0; m < J.roads.length; m++)
		{
			const e = J.roads[m], road = roads[e.road];
			insertStation(road, e.s0); insertStation(road, e.s1); insertStation(road, e.s);
			for (let d = 4; d <= 40; d += 4) { insertStation(road, e.s0 - d); insertStation(road, e.s1 + d); }
		}
	}
	net.stats.inserted = roads.reduce((a, r) => a + r.pts.length, 0) - n0;
	net.stats.junctions = net.junctions.length;
	return net;
}

// ---------------------------------------------------------------------------------------------
// Heights: one height per junction, flat out to the cuts, smooth ramps back to each road's profile
// ---------------------------------------------------------------------------------------------

export function reconcileRoadHeights(roads: NetRoad[], net: RoadNet, grades: { [k: string]: number }): void
{
	const prof = (r: number, s: number) => frameAt(roads[r], s).y;
	// junction height: rank-weighted mean (a highway barely moves, a side street meets it)
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		let sw = 0, sy = 0, lo = 1e9, hi = -1e9;
		for (let m = 0; m < J.roads.length; m++)
		{
			const e = J.roads[m];
			const w = Math.pow(RANK[roads[e.road].kind] || 1, 2);
			const y = prof(e.road, e.s);
			sw += w; sy += w * y; lo = Math.min(lo, y); hi = Math.max(hi, y);
		}
		J.y = sy / sw;
		net.stats.maxJunctionSpread = Math.max(net.stats.maxJunctionSpread || 0, hi - lo);
	}
	// feasibility: consecutive junctions along one road must be reachable within that road's grade
	// limit (otherwise the pinned grade pass below has no solution and leaves a step); move the
	// pair toward each other, the lighter junction (fewer / lower-rank roads) moving more
	const mass = net.junctions.map((J) => J.roads.reduce((a, e) => a + Math.pow(RANK[roads[e.road].kind] || 1, 2), 0));
	const chains: { k: number; s0: number; s1: number }[][] = roads.map(() => []);
	for (let k = 0; k < net.junctions.length; k++) net.junctions[k].roads.forEach((e) => chains[e.road].push({ k: k, s0: e.s0, s1: e.s1 }));
	chains.forEach((c) => c.sort((a, b) => a.s0 - b.s0));
	for (let it = 0; it < 40; it++)
	{
		let worst = 0;
		for (let r = 0; r < roads.length; r++)
		{
			const g = grades[roads[r].kind] || 0.1, c = chains[r];
			for (let i = 0; i + 1 < c.length; i++)
			{
				const A = net.junctions[c[i].k], B = net.junctions[c[i + 1].k];
				if (A === B) continue;
				const allow = 0.85 * g * Math.max(0.5, c[i + 1].s0 - c[i].s1);
				const dy = B.y - A.y, ex = Math.abs(dy) - allow;
				if (ex <= 0) continue;
				worst = Math.max(worst, ex);
				const ma = mass[c[i].k], mb = mass[c[i + 1].k], fa = mb / (ma + mb);
				const corr = ex * Math.sign(dy) * 1.01;
				A.y += corr * fa; B.y -= corr * (1 - fa);
			}
		}
		if (worst < 1e-3) break;
	}
	// per road constraints
	const per: { [r: number]: { s0: number; s1: number; y: number; ramp0: number; ramp1: number }[] } = {};
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		for (let m = 0; m < J.roads.length; m++)
		{
			const e = J.roads[m];
			(per[e.road] = per[e.road] || []).push({ s0: e.s0, s1: e.s1, y: J.y, ramp0: 0, ramp1: 0 });
		}
	}
	for (const key in per)
	{
		if (!per.hasOwnProperty(key)) continue;
		const r = +key, road = roads[r], g = grades[road.kind] || 0.1, total = road.pts[road.pts.length - 1].s;
		const list = per[key].sort((a, b) => a.s0 - b.s0);
		for (let i = 0; i < list.length; i++)
		{
			const c = list[i];
			const d0 = Math.abs(c.y - prof(r, c.s0)), d1 = Math.abs(c.y - prof(r, c.s1));
			c.ramp0 = clamp(d0 * 1.5 / (0.6 * g), 12, 80);
			c.ramp1 = clamp(d1 * 1.5 / (0.6 * g), 12, 80);
			const prevEnd = i > 0 ? list[i - 1].s1 : -1e9, nextStart = i < list.length - 1 ? list[i + 1].s0 : 1e9;
			c.ramp0 = Math.max(2, Math.min(c.ramp0, (c.s0 - prevEnd) / 2));
			c.ramp1 = Math.max(2, Math.min(c.ramp1, (nextStart - c.s1) / 2));
			if (c.s0 <= 0) c.ramp0 = 0;
			if (c.s1 >= total) c.ramp1 = 0;
		}
		const P = road.pts;
		const orig = P.map((p) => p.y);
		for (let i = 0; i < P.length; i++)
		{
			const s = P[i].s;
			let W = 0, WY = 0;
			for (let k = 0; k < list.length; k++)
			{
				const c = list[k];
				let w = 0;
				if (s >= c.s0 - 1e-6 && s <= c.s1 + 1e-6) w = 1;
				else if (s < c.s0 && c.ramp0 > 0) w = 1 - smoothstep(0, c.ramp0, c.s0 - s);
				else if (s > c.s1 && c.ramp1 > 0) w = 1 - smoothstep(0, c.ramp1, s - c.s1);
				if (w > 0) { W += w; WY += w * c.y; }
			}
			if (W > 0) P[i].y = W >= 1 ? WY / W : orig[i] * (1 - W) + WY;
		}
		// grade limit again, junction flat zones pinned: ramps lengthen instead of steepening
		const fixed: boolean[] = P.map((p) => list.some((c) => p.s >= c.s0 - 1e-6 && p.s <= c.s1 + 1e-6));
		const gl = g * 1.02;
		for (let it = 0; it < 8; it++)
		{
			for (let i = 1; i < P.length; i++) if (!fixed[i]) { const ds = P[i].s - P[i - 1].s; P[i].y = clamp(P[i].y, P[i - 1].y - gl * ds, P[i - 1].y + gl * ds); }
			for (let i = P.length - 2; i >= 0; i--) if (!fixed[i]) { const ds = P[i + 1].s - P[i].s; P[i].y = clamp(P[i].y, P[i + 1].y - gl * ds, P[i + 1].y + gl * ds); }
		}
		// distance-weighted smoothing (stations are irregular: cut points sit 0.5 m from profile
		// points, an index kernel would leave a staircase), zones untouched, then re-limit
		for (let pass = 0; pass < 3; pass++)
		{
			const y0 = P.map((p) => p.y), R = 5;
			for (let i = 1; i < P.length - 1; i++)
			{
				if (fixed[i]) continue;
				let w = 0, wy = 0;
				for (let j = i; j >= 0 && P[i].s - P[j].s <= R; j--) { const t = 1 - (P[i].s - P[j].s) / R, q = t * t; w += q; wy += q * y0[j]; }
				for (let j = i + 1; j < P.length && P[j].s - P[i].s <= R; j++) { const t = 1 - (P[j].s - P[i].s) / R, q = t * t; w += q; wy += q * y0[j]; }
				P[i].y = wy / w;
			}
			for (let i = 1; i < P.length; i++) if (!fixed[i]) { const ds = P[i].s - P[i - 1].s; P[i].y = clamp(P[i].y, P[i - 1].y - gl * ds, P[i - 1].y + gl * ds); }
			for (let i = P.length - 2; i >= 0; i--) if (!fixed[i]) { const ds = P[i + 1].s - P[i].s; P[i].y = clamp(P[i].y, P[i + 1].y - gl * ds, P[i + 1].y + gl * ds); }
		}
	}
	// pad heights + arms (frames now carry the final heights)
	let maxGrade = 0;
	for (let r = 0; r < roads.length; r++)
	{
		const P = roads[r].pts;
		for (let i = 0; i < P.length - 1; i++) { const ds = P[i + 1].s - P[i].s; if (ds > 0.5) maxGrade = Math.max(maxGrade, Math.abs(P[i + 1].y - P[i].y) / ds); }
	}
	net.stats.maxGradeAfter = +maxGrade.toFixed(3);
	finishJunctions(roads, net);
}

/** Arms, pad outline and pad height (call once the road heights are final). */
export function finishJunctions(roads: NetRoad[], net: RoadNet): void
{
	let arms = 0, stubs = 0;
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		J.arms = [];
		const pts: number[][] = [];
		let ySum = 0, yN = 0;
		for (let m = 0; m < J.roads.length; m++)
		{
			const e = J.roads[m], road = roads[e.road], hw = road.width / 2, total = road.pts[road.pts.length - 1].s;
			const ends = [[e.s0, -1], [e.s1, 1]];
			for (let q = 0; q < 2; q++)
			{
				const s = ends[q][0], dir = ends[q][1];
				const f = frameAt(road, s);
				pts.push([f.x + f.nx * hw, f.z + f.nz * hw], [f.x - f.nx * hw, f.z - f.nz * hw]);
				ySum += f.y; yN++;
				const isArm = dir > 0 ? s < total - 0.01 : s > 0.01;
				if (isArm) { J.arms.push({ road: e.road, dir: dir, sCut: s, x: f.x, z: f.z, tx: f.tx * dir, tz: f.tz * dir, hw: hw }); arms++; }
				else stubs++;
			}
		}
		J.hull = convexHull(pts);
		J.padY = ySum / Math.max(yN, 1) + ROAD_LIFT;
	}
	net.stats.arms = arms; net.stats.stubs = stubs;
}

// ---------------------------------------------------------------------------------------------
// Spatial index over the exact ribbons + pads
// ---------------------------------------------------------------------------------------------

export class RoadIndex
{
	private cell = 32;
	private grid: { [k: string]: number[] } = {};
	private segR: number[] = [];
	private segI: number[] = [];
	private padGrid: { [k: string]: number[] } = {};
	constructor(private roads: NetRoad[], private net: RoadNet | null)
	{
		for (let r = 0; r < roads.length; r++)
		{
			const P = roads[r].pts, m = roads[r].width / 2 + 2;
			for (let i = 0; i < P.length - 1; i++)
			{
				const id = this.segR.length;
				this.segR.push(r); this.segI.push(i);
				this.cover(Math.min(P[i].x, P[i + 1].x) - m, Math.max(P[i].x, P[i + 1].x) + m, Math.min(P[i].z, P[i + 1].z) - m, Math.max(P[i].z, P[i + 1].z) + m, this.grid, id);
			}
		}
		if (net)
		{
			for (let k = 0; k < net.junctions.length; k++)
			{
				const h = net.junctions[k].hull;
				let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
				for (let i = 0; i < h.length; i++) { x0 = Math.min(x0, h[i][0]); x1 = Math.max(x1, h[i][0]); z0 = Math.min(z0, h[i][1]); z1 = Math.max(z1, h[i][1]); }
				this.cover(x0 - 2, x1 + 2, z0 - 2, z1 + 2, this.padGrid, k);
			}
		}
	}
	private cover(x0: number, x1: number, z0: number, z1: number, g: { [k: string]: number[] }, id: number): void
	{
		const c = this.cell;
		for (let gx = Math.floor(x0 / c); gx <= Math.floor(x1 / c); gx++)
			for (let gz = Math.floor(z0 / c); gz <= Math.floor(z1 / c); gz++)
			{
				const key = gx + '_' + gz;
				(g[key] || (g[key] = [])).push(id);
			}
	}
	/** Signed distance to the nearest road edge or pad outline (negative = on the carriageway). */
	public clearance(x: number, z: number, info?: { road: number; s: number; pad: number }): number
	{
		const key = Math.floor(x / this.cell) + '_' + Math.floor(z / this.cell);
		let best = 1e9;
		const list = this.grid[key];
		if (list)
		{
			for (let n = 0; n < list.length; n++)
			{
				const id = list[n], road = this.roads[this.segR[id]], P = road.pts, i = this.segI[id];
				const a = P[i], b = P[i + 1];
				const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
				let t = l2 > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / l2 : 0;
				t = clamp(t, 0, 1);
				const px = a.x + dx * t - x, pz = a.z + dz * t - z;
				const d = Math.sqrt(px * px + pz * pz) - road.width / 2;
				if (d < best) { best = d; if (info) { info.road = this.segR[id]; info.s = a.s + (b.s - a.s) * t; info.pad = -1; } }
			}
		}
		const pl = this.padGrid[key];
		if (pl && this.net)
		{
			for (let n = 0; n < pl.length; n++)
			{
				const d = hullDistance(this.net.junctions[pl[n]].hull, x, z);
				if (d < best) { best = d; if (info) { info.road = -1; info.s = 0; info.pad = pl[n]; } }
			}
		}
		return best;
	}
}

// ---------------------------------------------------------------------------------------------
// Junction poles (traffic signals / stop signs)
// ---------------------------------------------------------------------------------------------

export interface PolePlacement { x: number; z: number; ry: number; arm: JunctionArm | null; moved: number; ok: boolean; clearance: number; }

/** The road-net junction that matches a map intersection (within 14 m), or null. */
export function matchJunction(net: RoadNet, x: number, z: number): RoadJunction | null
{
	let best: RoadJunction = null, bd = 14 * 14;
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		const d = (J.x - x) * (J.x - x) + (J.z - z) * (J.z - z);
		if (d < bd) { bd = d; best = J; }
	}
	return best;
}

/** The junction arm closest in direction to the unit vector (dx, dz). */
export function matchArm(J: RoadJunction, dx: number, dz: number): JunctionArm | null
{
	let best: JunctionArm = null, bd = 0.5;
	for (let k = 0; k < J.arms.length; k++)
	{
		const a = J.arms[k];
		const ux = a.x - J.x, uz = a.z - J.z, ul = Math.sqrt(ux * ux + uz * uz) || 1;
		const d = (ux / ul) * dx + (uz / ul) * dz;
		if (d > bd) { bd = d; best = a; }
	}
	return best;
}

/**
 * Pole on the corner at the driver's right of traffic coming in on `arm`: just behind the pad boundary,
 * `curb` metres outside the arm's road edge, facing the approaching traffic. The validator then pushes it
 * away from any carriageway / pad (along the arm first, then sideways) until it clears POLE_CLEAR.
 */
export function placeArmPole(index: RoadIndex, arm: JunctionArm, back: number, curb: number): PolePlacement
{
	const rx = arm.tz, rz = -arm.tx;                 // driver's right for incoming traffic
	const ry = Math.atan2(arm.tx, arm.tz);           // local +z faces the approaching traffic
	const x0 = arm.x + arm.tx * back + rx * (arm.hw + curb), z0 = arm.z + arm.tz * back + rz * (arm.hw + curb);
	return validatePole(index, x0, z0, ry, arm.tx, arm.tz, rx, rz, arm);
}

export function validatePole(index: RoadIndex, x0: number, z0: number, ry: number, ax: number, az: number, sx: number, sz: number, arm: JunctionArm | null): PolePlacement
{
	let c0 = index.clearance(x0, z0);
	if (c0 >= POLE_CLEAR) return { x: x0, z: z0, ry: ry, arm: arm, moved: 0, ok: true, clearance: c0 };
	// search outward along the arm and sideways, nearest clear spot wins
	let best: PolePlacement = null;
	for (let along = 0; along <= 40; along += 0.5)
	{
		for (let side = -16; side <= 10; side += 0.5)
		{
			const x = x0 + ax * along + sx * side, z = z0 + az * along + sz * side;
			const c = index.clearance(x, z);
			if (c >= POLE_CLEAR)
			{
				// the driver's right is preferred; the far side only where the right is all road (parallel aprons)
				const moved = Math.sqrt(along * along + side * side) + (side < 0 ? 6 : 0);
				if (!best || moved < best.moved) best = { x: x, z: z, ry: ry, arm: arm, moved: moved, ok: true, clearance: c };
			}
		}
		if (best && best.moved <= along) break;
	}
	return best || { x: x0, z: z0, ry: ry, arm: arm, moved: 0, ok: false, clearance: c0 };
}

// ---------------------------------------------------------------------------------------------
// Deck model: the exact drivable surface (visual) + its colliders, shared by the builder and the audits
// ---------------------------------------------------------------------------------------------

export interface DeckQuad { road: number; kind: string; p: number[][]; v0: number; v1: number; }
export interface DeckBox { x: number; y: number; z: number; hx: number; hy: number; hz: number; rot: number; tilt: number; }
export interface DeckPad { j: number; y: number; hull: number[][]; }
export interface DeckModel { quads: DeckQuad[]; pads: DeckPad[]; boxes: DeckBox[]; stats: { [k: string]: number }; }

export const COLLIDER_DEPTH = 0.35;   // half thickness of a road collider box

/** Kept (drawn as ribbon) station ranges of a road: its length minus the junction pad ranges. */
export function keptRanges(road: NetRoad, cuts: number[][]): number[][]
{
	const total = road.pts[road.pts.length - 1].s;
	const out: number[][] = [];
	let s = 0;
	const list = (cuts || []).slice().sort((a, b) => a[0] - b[0]);
	for (let i = 0; i < list.length; i++)
	{
		if (list[i][0] > s + 0.05) out.push([s, list[i][0]]);
		s = Math.max(s, list[i][1]);
	}
	if (total > s + 0.05) out.push([s, total]);
	return out;
}

export function buildDeckModel(roads: NetRoad[], net: RoadNet): DeckModel
{
	const model: DeckModel = { quads: [], pads: [], boxes: [], stats: { quads: 0, boxes: 0, pads: 0 } };
	for (let r = 0; r < roads.length; r++)
	{
		const road = roads[r], hw = road.width / 2, P = road.pts;
		const ranges = keptRanges(road, net.cuts[r]);
		for (let k = 0; k < ranges.length; k++)
		{
			const a = ranges[k][0], b = ranges[k][1];
			const st: number[] = [a];
			for (let i = 0; i < P.length; i++) if (P[i].s > a + 0.05 && P[i].s < b - 0.05) st.push(P[i].s);
			st.push(b);
			const F = st.map((s) => frameAt(road, s));
			const L = F.map((f) => [f.x + f.nx * hw, f.y + ROAD_LIFT, f.z + f.nz * hw]);
			const R = F.map((f) => [f.x - f.nx * hw, f.y + ROAD_LIFT, f.z - f.nz * hw]);
			for (let i = 0; i < st.length - 1; i++)
			{
				model.quads.push({ road: r, kind: road.kind, p: [L[i], R[i], R[i + 1], L[i + 1]], v0: st[i], v1: st[i + 1] });
				// collider: box under the segment, top face exactly on the deck centreline, mitred at the joints
				const ax = F[i].x, ay = F[i].y + ROAD_LIFT, az = F[i].z, bx = F[i + 1].x, by = F[i + 1].y + ROAD_LIFT, bz = F[i + 1].z;
				const dx = bx - ax, dy = by - ay, dz = bz - az;
				const hl = Math.sqrt(dx * dx + dz * dz);
				if (hl < 0.02) continue;
				const ux = dx / hl, uz = dz / hl;
				const miter = (j: number) =>
				{
					if (j < 0 || j >= st.length - 1) return 0.02;
					const ex = F[j + 1].x - F[j].x, ez = F[j + 1].z - F[j].z, el = Math.sqrt(ex * ex + ez * ez) || 1;
					const c = clamp((ex * ux + ez * uz) / el, -1, 1);
					const half = Math.acos(c) / 2;
					return Math.min(hw * Math.tan(half), 2) + 0.03;
				};
				const e0 = miter(i - 1), e1 = miter(i + 1);
				const len = Math.sqrt(hl * hl + dy * dy);
				const tilt = -Math.atan2(dy, hl), rot = Math.atan2(dx, dz);
				const gx = dx / len, gy = dy / len, gz = dz / len;   // unit along the box (3D)
				// centre of the extended top face, then down by the half thickness along the box's up vector
				const shift = (e1 - e0) / 2;
				const cx = (ax + bx) / 2 + gx * shift, cy = (ay + by) / 2 + gy * shift, cz = (az + bz) / 2 + gz * shift;
				const upx = -gx * gy / Math.max(Math.sqrt(gx * gx + gz * gz), 1e-6), upy = Math.sqrt(gx * gx + gz * gz), upz = -gz * gy / Math.max(Math.sqrt(gx * gx + gz * gz), 1e-6);
				const T = COLLIDER_DEPTH;
				model.boxes.push({ x: cx - upx * T, y: cy - upy * T, z: cz - upz * T, hx: hw + 0.05, hy: T, hz: len / 2 + (e0 + e1) / 2, rot: rot, tilt: tilt });
			}
		}
	}
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		if (J.hull.length >= 3) model.pads.push({ j: k, y: J.padY, hull: J.hull });
	}
	model.stats.quads = model.quads.length; model.stats.boxes = model.boxes.length; model.stats.pads = model.pads.length;
	return model;
}

/**
 * Junction pad collider: a convex prism of the pad outline, top face exactly at the pad deck height.
 * CANNON is passed in so this file stays free of engine imports. Returns the shape and its world offset.
 */
export function padConvex(pad: DeckPad, C: any, depth?: number): { shape: any; cx: number; cy: number; cz: number }
{
	const d = depth || 0.5;
	const h = pad.hull;
	let cx = 0, cz = 0;
	for (let i = 0; i < h.length; i++) { cx += h[i][0]; cz += h[i][1]; }
	cx /= h.length; cz /= h.length;
	const cy = pad.y - d / 2;
	const n = h.length;
	const verts: any[] = [];
	for (let i = 0; i < n; i++) verts.push(new C.Vec3(h[i][0] - cx, d / 2, h[i][1] - cz));
	for (let i = 0; i < n; i++) verts.push(new C.Vec3(h[i][0] - cx, -d / 2, h[i][1] - cz));
	// the outline is counter-clockwise in the (x, z) plane, i.e. its right-hand normal points DOWN
	const faces: number[][] = [];
	const top: number[] = []; for (let i = n - 1; i >= 0; i--) top.push(i);
	const bot: number[] = []; for (let i = 0; i < n; i++) bot.push(n + i);
	faces.push(top, bot);
	for (let i = 0; i < n; i++) { const j = (i + 1) % n; faces.push([i, j, n + j, n + i]); }
	const shape = new C.ConvexPolyhedron(verts, faces);
	return { shape: shape, cx: cx, cy: cy, cz: cz };
}

/** Stop bars (decals: drawn on top of the deck, never colliders). */
export const DECAL_LIFT = 0.012;
export function buildDeckDecals(roads: NetRoad[], net: RoadNet): DeckQuad[]
{
	const out: DeckQuad[] = [];
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k];
		if (J.arms.length < 2) continue;
		for (let m = 0; m < J.arms.length; m++)
		{
			const a = J.arms[m];
			const road = roads[a.road];
			if (road.kind === 'runway' || road.kind === 'taxiway' || road.kind === 'apron') continue;
			const rx = a.tz, rz = -a.tx;      // right of incoming traffic: the inbound half
			const y = deckY(road, a.sCut) + DECAL_LIFT;
			const d0 = 0.15, d1 = 0.55, w0 = 0.15, w1 = a.hw - 0.3;
			if (w1 <= w0) continue;
			out.push({ road: a.road, kind: 'bar', v0: 0, v1: 0, p: [
				[a.x + a.tx * d0 + rx * w0, y, a.z + a.tz * d0 + rz * w0], [a.x + a.tx * d0 + rx * w1, y, a.z + a.tz * d0 + rz * w1],
				[a.x + a.tx * d1 + rx * w1, y, a.z + a.tz * d1 + rz * w1], [a.x + a.tx * d1 + rx * w0, y, a.z + a.tz * d1 + rz * w0]] });
		}
	}
	return out;
}

/** Terrain samples under a junction pad (and 1 m around it) are held TERRAIN_GAP under the pad deck. */
export function flattenUnderPads(heights: Float32Array, net: RoadNet, verts: number, cell: number, half: number): number
{
	let n = 0;
	for (let k = 0; k < net.junctions.length; k++)
	{
		const J = net.junctions[k], h = J.hull;
		if (h.length < 3) continue;
		let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
		for (let i = 0; i < h.length; i++) { x0 = Math.min(x0, h[i][0]); x1 = Math.max(x1, h[i][0]); z0 = Math.min(z0, h[i][1]); z1 = Math.max(z1, h[i][1]); }
		const target = J.padY - TERRAIN_GAP;
		for (let gz = Math.max(0, Math.floor((z0 - 1 + half) / cell)); gz <= Math.min(verts - 1, Math.ceil((z1 + 1 + half) / cell)); gz++)
		{
			for (let gx = Math.max(0, Math.floor((x0 - 1 + half) / cell)); gx <= Math.min(verts - 1, Math.ceil((x1 + 1 + half) / cell)); gx++)
			{
				const x = -half + gx * cell, z = -half + gz * cell;
				if (hullDistance(h, x, z) > 1) continue;
				heights[gz * verts + gx] = target;
				n++;
			}
		}
	}
	return n;
}
