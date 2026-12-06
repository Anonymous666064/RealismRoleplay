/**
 * [v79] Outer-lands upgrade, part 2: residential districts.
 *  - Northgate Meadows (east of Northgate) and Sunset Terrace (west of Port Calder): suburban street grids
 *    of houses with yards, driveways, picket fences and front-yard trees.
 *  - Vista Ridge (on the hill north-east of Kessler Heights): mansions on big lots with gates, walls,
 *    wings, garages and pools, along Vista Ridge Drive.
 *  - Dry Creek (south-west of Redmond): a run-down hood of worn small houses, boarded windows,
 *    chain-link fences, junk cars, tyres and trash.
 *
 * Exteriors only (solid shells with colliders), merged into the OuterLands per-chunk accumulators.
 * planDistricts() adds the streets (call before reconcileJunctions); buildDistricts() places the houses
 * (call after the cities are filled).
 */
import { Frame, box, cyl } from './RealismGeometry';

export interface GridSpec { xs: number[]; zs: number[] }

interface District { name: string; kind: 'suburb' | 'hood'; g: GridSpec; roads: any[]; }
export interface DistrictPlan { districts: District[]; vista: any | null; names: string[] }

const Z4 = [[0, 0], [0, 0], [0, 0], [0, 0]];
const Z3 = [[0, 0], [0, 0], [0, 0]];

function rngOf(seed: number): () => number
{
	let a = ((seed | 0) % 2147483646 + 2147483646) % 2147483646 + 1;
	return () => { a = (a * 48271) % 2147483647; return (a - 1) / 2147483646; };
}

/** True when the rectangle (expanded by `pad`) keeps clear of every existing road. */
function areaClear(o: any, x0: number, x1: number, z0: number, z1: number, pad: number): boolean
{
	for (let x = x0; x <= x1 + 0.1; x += 30) for (let z = z0; z <= z1 + 0.1; z += 30)
		if (o.roadDist(x, z) < pad) return false;
	return true;
}

/** Street grid: east-west streets from xA to xB at each z, north-south streets from zA to zB at each x. */
function streets(o: any, name: string, xs: number[], zs: number[], xA: number, xB: number, zA: number, zB: number, w: number, names: string[]): any[]
{
	const out: any[] = [];
	let k = 0;
	const nm = () => name + ' ' + names[k++ % names.length];
	for (const z of zs) out.push(o.addRoad(nm(), 'rural', w, [[xA, z], [xB, z]], Math.max(1.2, o.natural(xA, z))));
	for (const x of xs) out.push(o.addRoad(nm(), 'rural', w, [[x, zA], [x, zB]], Math.max(1.2, o.natural(x, zA))));
	return out;
}

export function planDistricts(o: any, gPC: GridSpec, gRM: GridSpec, gKH: GridSpec, gNG: GridSpec): DistrictPlan
{
	const plan: DistrictPlan = { districts: [], vista: null, names: [] };
	const sub = ['Maple Ln', 'Birch Ln', 'Willow Way', 'Cedar Ct', 'Aspen Dr', 'Juniper Way', 'Hazel Ln', 'Laurel Dr'];
	const hood = ['Dry Creek Rd', 'Mesquite St', 'Gravel Ave', 'Rust St', 'Cinder Ave', 'Tumble St', 'Ash Ave'];
	try
	{
		// Northgate Meadows: east of Northgate, sharing its east-west streets
		{
			const zs = [gNG.zs[1], gNG.zs[2], gNG.zs[3]];
			const xs = [646, 706, 766, 826];
			const xA = gNG.xs[gNG.xs.length - 1] + 6, xB = 832;
			if (areaClear(o, xA + 30, xB, zs[0] - 6, zs[2] + 6, 14))
			{
				const r = streets(o, 'Meadows', xs, zs, xA, xB, zs[0] - 6, zs[2] + 6, 8, sub);
				plan.districts.push({ name: 'Northgate Meadows', kind: 'suburb', g: { xs: [xA].concat(xs), zs: zs }, roads: r });
			}
		}
		// Sunset Terrace: west of Port Calder, sharing its east-west streets
		{
			const zs = gPC.zs.slice();
			const xs = [gPC.xs[0] - 180, gPC.xs[0] - 120, gPC.xs[0] - 60];
			const xA = gPC.xs[0] - 186, xB = gPC.xs[0] - 6;
			if (areaClear(o, xA, xB - 30, zs[0] - 6, zs[zs.length - 1] + 6, 14))
			{
				const r = streets(o, 'Sunset', xs, zs, xA, xB, zs[0] - 6, zs[zs.length - 1] + 6, 8, sub.slice(3).concat(sub.slice(0, 3)));
				plan.districts.push({ name: 'Sunset Terrace', kind: 'suburb', g: { xs: xs.concat([gPC.xs[0]]), zs: zs }, roads: r });
			}
		}
		// Dry Creek: south-west of Redmond, continuing Redmond's west street
		{
			const x0 = gRM.xs[0];
			const xs = [x0 - 198, x0 - 132, x0 - 66, x0];
			const zEnd = gRM.zs[gRM.zs.length - 1] + 6;
			const zs = [zEnd + 60, zEnd + 120, zEnd + 180];
			if (areaClear(o, xs[0] - 6, xs[2], zs[0], zs[2] + 6, 14))
			{
				const r: any[] = [];
				let k = 0;
				for (const z of zs) r.push(o.addRoad('Dry Creek ' + hood[k++ % hood.length], 'rural', 8, [[xs[0] - 6, z], [x0 + 6, z]], Math.max(1.2, o.natural(xs[0] - 6, z))));
				for (const x of xs) r.push(o.addRoad('Dry Creek ' + hood[k++ % hood.length], 'rural', 8, [[x, zEnd], [x, zs[2] + 6]], Math.max(1.2, o.natural(x, zEnd))));
				plan.districts.push({ name: 'Dry Creek', kind: 'hood', g: { xs: xs, zs: [zEnd].concat(zs) }, roads: r });
			}
		}
		// Vista Ridge Drive: from Kessler Heights' north-east corner up the hill
		{
			const sx = gKH.xs[gKH.xs.length - 1], sz = gKH.zs[0] - 6;
			plan.vista = o.addRoad('Vista Ridge Drive', 'rural', 9, [[sx, sz], [sx + 70, sz - 80], [-1580, -2560], [-1520, -2650], [-1480, -2740], [-1500, -2830], [-1570, -2880]], Math.max(1.2, o.natural(sx, sz)));
		}
	}
	catch (e) { console.warn('[Realism] district roads failed', e); }
	for (const D of plan.districts) plan.names.push(D.name);
	if (plan.vista) plan.names.push('Vista Ridge');
	return plan;
}

export function buildDistricts(o: any, plan: DistrictPlan): number
{
	let n = 0;
	const low = !!o.low;
	for (let i = 0; i < plan.districts.length; i++)
	{
		const D = plan.districts[i];
		try
		{
			const cap = D.kind === 'hood' ? (low ? 14 : 30) : (low ? 22 : 48);
			n += fillGrid(o, D, cap, o.seed + 900 + i * 17);
			const g = D.g;
			o.extraTowns.push({ name: D.name, x: (g.xs[0] + g.xs[g.xs.length - 1]) / 2, z: (g.zs[0] + g.zs[g.zs.length - 1]) / 2 });
		}
		catch (e) { console.warn('[Realism] district failed: ' + D.name, e); }
	}
	if (plan.vista)
	{
		try
		{
			n += mansions(o, plan.vista, low ? 4 : 7, o.seed + 990);
			const R = plan.vista, m = Math.floor(R.x.length * 0.6);
			o.extraTowns.push({ name: 'Vista Ridge', x: R.x[m], z: R.z[m] });
		}
		catch (e) { console.warn('[Realism] Vista Ridge failed', e); }
	}
	o.stats.buildings += n;
	return n;
}

// ---- lots along a grid --------------------------------------------------------

function fillGrid(o: any, D: District, cap: number, seed: number): number
{
	const rng = rngOf(seed);
	const g = D.g, hood = D.kind === 'hood';
	const W = hood ? 10 : 12, Dp = hood ? 8 : 9;
	const yard = hood ? 5 : 7;
	const off = 4 + yard + Dp / 2;
	const cand: { x: number; z: number; nx: number; nz: number }[] = [];
	const x0 = g.xs[0], x1 = g.xs[g.xs.length - 1], z0 = g.zs[0], z1 = g.zs[g.zs.length - 1];
	for (const z of g.zs) for (let x = x0 + 14; x < x1 - 10; x += hood ? 17 : 20) for (const sd of [-1, 1])
	{
		let near = false;
		for (const q of g.xs) if (Math.abs(x - q) < W / 2 + 8) { near = true; break; }
		if (!near) cand.push({ x: x, z: z + sd * off, nx: 0, nz: sd });
	}
	for (const x of g.xs) for (let z = z0 + 14; z < z1 - 10; z += hood ? 17 : 20) for (const sd of [-1, 1])
	{
		let near = false;
		for (const q of g.zs) if (Math.abs(z - q) < W / 2 + 8) { near = true; break; }
		if (!near) cand.push({ x: x + sd * off, z: z, nx: sd, nz: 0 });
	}
	let built = 0;
	for (const C of cand)
	{
		if (built >= cap) break;
		if (!o.clearFor(C.x, C.z, W, Dp + 6)) continue;
		const rot = Math.atan2(-C.nx, -C.nz);   // front (+z local) faces the street
		const L = o.freeLot(C.x, C.z, rot, W, Dp);
		const streetY = o.height(C.x - C.nx * (off - 4.5), C.z - C.nz * (off - 4.5)) + 0.06;
		if (hood)
		{
			if (rng() < 0.14) { vacantLot(o, L, rng); built++; continue; }
			hoodHouse(o, L, rng, off, streetY);
		}
		else suburbHouse(o, L, rng, off, streetY);
		built++;
	}
	return built;
}

// ---- shared pieces ----------------------------------------------------------

/** Gable roof over local rect x0..x1, z0..z1, ridge along x. */
function gable(acc: any, fr: Frame, x0: number, x1: number, z0: number, z1: number, yb: number, rise: number, c: number[]): void
{
	const zm = (z0 + z1) / 2, yt = yb + rise;
	const half = (z1 - z0) / 2, l = Math.sqrt(half * half + rise * rise) || 1;
	const dark = [c[0] * 0.85, c[1] * 0.85, c[2] * 0.85];
	acc.face([fr.p(x0, yb, z1), fr.p(x1, yb, z1), fr.p(x1, yt, zm), fr.p(x0, yt, zm)], fr.n(0, half / l, rise / l), Z4, c);
	acc.face([fr.p(x1, yb, z0), fr.p(x0, yb, z0), fr.p(x0, yt, zm), fr.p(x1, yt, zm)], fr.n(0, half / l, -rise / l), Z4, dark);
	acc.face([fr.p(x0, yb, z0), fr.p(x0, yb, z1), fr.p(x0, yt, zm)], fr.n(-1, 0, 0), Z3, dark);
	acc.face([fr.p(x1, yb, z1), fr.p(x1, yb, z0), fr.p(x1, yt, zm)], fr.n(1, 0, 0), Z3, dark);
}

/** Sloped quad strip in local coords from z = za (height ya) to z = zb (height yb). */
function ramp(acc: any, fr: Frame, x0: number, x1: number, za: number, ya: number, zb: number, yb: number, c: number[]): void
{
	acc.face([fr.p(x0, ya, za), fr.p(x1, ya, za), fr.p(x1, yb, zb), fr.p(x0, yb, zb)], [0, 1, 0], Z4, c);
}

function tree(acc: any, fr: Frame, x: number, y: number, z: number, s: number, leaf: number[]): void
{
	cyl(acc, fr, x, y - 0.2, z, 2.2 * s, 0.22 * s, 0.16 * s, 5, [0.4, 0.3, 0.2], false);
	cyl(acc, fr, x, y + 1.8 * s, z, 3.6 * s, 2.1 * s, 0.3 * s, 6, leaf, true);
}

const SUB_WALLS = [[0.93, 0.91, 0.85], [0.82, 0.87, 0.9], [0.9, 0.84, 0.68], [0.78, 0.84, 0.74], [0.95, 0.88, 0.82], [0.72, 0.76, 0.8]];
const SUB_ROOFS = [[0.32, 0.22, 0.18], [0.3, 0.32, 0.36], [0.42, 0.3, 0.22], [0.24, 0.26, 0.28]];

/** Suburban house: walls, gable roof, door, windows, attached garage, driveway, back fence, tree. */
function suburbHouse(o: any, L: any, rng: () => number, off: number, streetY: number): void
{
	const fr = new Frame(L.x, 0, L.z, L.rot);
	const P = o.acc('plain', L.x, L.z);
	const y = L.floorY - 0.35, wall = SUB_WALLS[Math.floor(rng() * SUB_WALLS.length)];
	const roof = SUB_ROOFS[Math.floor(rng() * SUB_ROOFS.length)], trim = [0.96, 0.96, 0.94];
	const two = rng() < 0.3, H = two ? 5.8 : 3.1;
	// body
	box(P, fr, -5, y - 0.5, -4, 3, y + H, 4, wall, 'b');
	o.col(fr, -5, y - 0.5, -4, 3, y + H, 4);
	gable(P, fr, -5.4, 3.4, -4.5, 4.5, y + H, 1.7, roof);
	// garage on +x
	box(P, fr, 3, y - 0.5, -3, 6.6, y + 2.9, 4, wall, 'b');
	o.col(fr, 3, y - 0.5, -3, 6.6, y + 2.9, 4);
	box(P, fr, 2.9, y + 2.9, -3.2, 6.8, y + 3.15, 4.2, roof, 'b');
	box(P, fr, 3.4, y, 4, 6.2, y + 2.4, 4.08, [0.88, 0.88, 0.86]);
	// porch, door, windows
	box(P, fr, -3.2, y - 0.4, 4, -0.2, y + 0.08, 5.4, [0.6, 0.6, 0.58], 'b');
	box(P, fr, -2.2, y + 0.08, 4, -1.2, y + 2.2, 4.08, [0.42, 0.26, 0.18]);
	const win = [0.3, 0.4, 0.5];
	for (const wx of [-4.2, 0.4]) { box(P, fr, wx, y + 1, 4, wx + 1.6, y + 2.2, 4.08, win); box(P, fr, wx - 0.1, y + 0.9, 4, wx + 1.7, y + 1, 4.12, trim); }
	box(P, fr, -5.08, y + 1, -1.5, -5, y + 2.2, 0.5, win);
	box(P, fr, -2, y + 1, -4.08, 0, y + 2.2, -4, win);
	if (two) for (const wx of [-4.2, -1.8, 0.6]) box(P, fr, wx, y + 3.8, 4, wx + 1.3, y + 5, 4.08, win);
	// driveway down to the street, front walk
	const edge = off - 4;   // local z of the street edge
	ramp(P, fr, 3.4, 6.2, 4.05, y + 0.05, edge, streetY, [0.66, 0.65, 0.62]);
	ramp(P, fr, -2.1, -1.3, 5.4, y + 0.05, edge, streetY, [0.7, 0.69, 0.66]);
	// back yard: picket fence on three sides
	const fence = [0.94, 0.94, 0.9], fz = -4 - (5 + rng() * 3);
	box(P, fr, -6, y - 0.3, fz, -5.9, y + 1.1, -4, fence);
	box(P, fr, 6.5, y - 0.3, fz, 6.6, y + 1.1, -3, fence);
	box(P, fr, -6, y - 0.3, fz - 0.1, 6.6, y + 1.1, fz, fence);
	o.col(fr, -6, y - 0.3, fz, -5.9, y + 1.1, -4);
	o.col(fr, 6.5, y - 0.3, fz, 6.6, y + 1.1, -3);
	o.col(fr, -6, y - 0.3, fz - 0.1, 6.6, y + 1.1, fz);
	// mailbox + tree
	box(P, fr, -4.6, streetY, edge - 0.6, -4.5, streetY + 1.1, edge - 0.5, [0.3, 0.3, 0.3]);
	box(P, fr, -4.8, streetY + 1.1, edge - 0.85, -4.3, streetY + 1.45, edge - 0.25, [0.2, 0.25, 0.55]);
	if (!o.low && rng() < 0.75) tree(P, fr, -4 + rng() * 2, y, 6.2 + rng() * 1.5, 0.8 + rng() * 0.4, [0.26 + rng() * 0.1, 0.48 + rng() * 0.12, 0.22]);
}

const HOOD_WALLS = [[0.7, 0.66, 0.56], [0.62, 0.64, 0.6], [0.66, 0.56, 0.48], [0.58, 0.6, 0.62], [0.72, 0.7, 0.62], [0.55, 0.5, 0.44]];

/** Run-down house: worn walls, sagging roof, boarded windows, chain-link front fence, junk in the yard. */
function hoodHouse(o: any, L: any, rng: () => number, off: number, streetY: number): void
{
	const fr = new Frame(L.x, 0, L.z, L.rot);
	const P = o.acc('plain', L.x, L.z);
	const y = L.floorY - 0.35, wall = HOOD_WALLS[Math.floor(rng() * HOOD_WALLS.length)];
	const grime = [wall[0] * 0.78, wall[1] * 0.76, wall[2] * 0.72];
	box(P, fr, -4.5, y - 0.5, -3.5, 4.5, y + 2.9, 3.5, wall, 'b');
	box(P, fr, -4.52, y - 0.5, -3.52, 4.52, y + 0.5, 3.52, grime, 'tb');   // dirt line
	o.col(fr, -4.5, y - 0.5, -3.5, 4.5, y + 2.9, 3.5);
	if (rng() < 0.5) gable(P, fr, -4.8, 4.8, -3.9, 3.9, y + 2.9, 1.2, [0.28, 0.25, 0.22]);
	else { box(P, fr, -4.8, y + 2.9, -3.9, 4.8, y + 3.15, 3.9, [0.3, 0.28, 0.26], 'b'); box(P, fr, -1, y + 3.15, -2, 1.5, y + 3.3, 1, [0.22, 0.32, 0.5]); }   // flat roof + tarp
	// door, windows: some boarded with crossed planks
	box(P, fr, -0.6, y, 3.5, 0.5, y + 2.1, 3.58, [0.36, 0.3, 0.26]);
	box(P, fr, -1.4, y - 0.4, 3.5, 1.3, y + 0.0, 4.6, [0.5, 0.49, 0.46], 'b');   // cracked slab step
	const plank = [0.55, 0.42, 0.28];
	for (const wx of [-3.6, 1.6])
	{
		if (rng() < 0.55)
		{
			box(P, fr, wx, y + 0.9, 3.5, wx + 1.8, y + 2.1, 3.56, [0.48, 0.38, 0.26]);
			box(P, fr, wx - 0.1, y + 1.15, 3.56, wx + 1.9, y + 1.4, 3.62, plank);
			box(P, fr, wx - 0.1, y + 1.65, 3.56, wx + 1.9, y + 1.9, 3.62, plank);
		}
		else box(P, fr, wx, y + 0.9, 3.5, wx + 1.8, y + 2.1, 3.56, [0.16, 0.18, 0.2]);
	}
	// chain-link fence along the front and sides of the yard, with a gap at the walk
	const chain = [0.52, 0.54, 0.55], post = [0.4, 0.41, 0.42];
	const fzF = off - 4.7;
	const ys = Math.min(y, streetY);
	const seg = (xa: number, za: number, xb: number, zb: number) =>
	{
		box(P, fr, Math.min(xa, xb) - 0.03, ys - 0.2, Math.min(za, zb) - 0.03, Math.max(xa, xb) + 0.03, ys + 1.5, Math.max(za, zb) + 0.03, chain);
		box(P, fr, Math.min(xa, xb) - 0.06, ys + 1.45, Math.min(za, zb) - 0.06, Math.max(xa, xb) + 0.06, ys + 1.55, Math.max(za, zb) + 0.06, post, 'b');
		o.col(fr, Math.min(xa, xb) - 0.05, ys - 0.2, Math.min(za, zb) - 0.05, Math.max(xa, xb) + 0.05, ys + 1.5, Math.max(za, zb) + 0.05);
	};
	if (rng() < 0.8)
	{
		seg(-5.4, fzF, -1.4, fzF);
		seg(1.4, fzF, 5.4, fzF);
		seg(-5.4, -3.5, -5.4, fzF);
		if (rng() < 0.6) seg(5.4, -3.5, 5.4, fzF);
	}
	// yard junk
	const k = rng();
	if (k < 0.35) junkCar(o, P, fr, 2.6, ys, fzF - 3.2, rng);
	else if (k < 0.6) { cyl(P, fr, 2.5, ys, fzF - 1.6, 0.25, 0.38, 0.38, 6, [0.08, 0.08, 0.08], true); cyl(P, fr, 3.4, ys, fzF - 2.1, 0.25, 0.38, 0.38, 6, [0.08, 0.08, 0.08], true); cyl(P, fr, 2.9, ys + 0.25, fzF - 1.8, 0.25, 0.38, 0.38, 6, [0.08, 0.08, 0.08], true); }
	else if (k < 0.8) { box(P, fr, 1.6, ys, fzF - 2.6, 3.6, ys + 0.45, fzF - 1.8, [0.4, 0.3, 0.32]); box(P, fr, 1.6, ys + 0.45, fzF - 2.6, 3.6, ys + 0.9, fzF - 2.4, [0.4, 0.3, 0.32]); }   // dumped couch
	for (let i = 0; i < 2; i++) box(P, fr, -3.5 + rng() * 2, ys, fzF - 1 - rng() * 1.5, -3 + rng() * 2, ys + 0.55, fzF - 0.5 - rng() * 1.5, [0.08, 0.08, 0.09]);   // trash bags
	box(P, fr, -4.2, ys + 0.01, 3.7, 4.2, ys + 0.03, fzF - 0.2, [0.48, 0.44, 0.3], 'b');   // dead grass
}

function junkCar(o: any, P: any, fr: Frame, x: number, y: number, z: number, rng: () => number): void
{
	const rust = rng() < 0.5 ? [0.45, 0.26, 0.16] : [0.32, 0.34, 0.36];
	box(P, fr, x - 0.9, y + 0.15, z - 2.2, x + 0.9, y + 0.95, z + 2.2, rust);
	box(P, fr, x - 0.8, y + 0.95, z - 1.1, x + 0.8, y + 1.5, z + 0.8, [0.15, 0.16, 0.17]);
	o.col(fr, x - 0.9, y, z - 2.2, x + 0.9, y + 1.5, z + 2.2);
	for (const cz of [-1.5, 1.5]) box(P, fr, x - 1, y, z + cz - 0.3, x + 1, y + 0.3, z + cz + 0.3, [0.2, 0.2, 0.2]);   // cinder blocks
}

function vacantLot(o: any, L: any, rng: () => number): void
{
	const fr = new Frame(L.x, 0, L.z, L.rot);
	const P = o.acc('plain', L.x, L.z);
	const y = L.floorY - 0.35;
	box(P, fr, -5, y - 0.2, -4, 5, y + 0.03, 4, [0.5, 0.45, 0.33], 'b');
	for (let i = 0; i < 5; i++) { const x = (rng() - 0.5) * 8, z = (rng() - 0.5) * 6; box(P, fr, x, y, z, x + 0.6 + rng(), y + 0.3 + rng() * 0.3, z + 0.5 + rng(), [0.55, 0.52, 0.47], 'b'); }
	junkCar(o, P, fr, (rng() - 0.5) * 4, y, (rng() - 0.5) * 2, rng);
}

// ---- Vista Ridge mansions ---------------------------------------------------

const MANSION_WALLS = [[0.95, 0.93, 0.88], [0.9, 0.86, 0.78], [0.86, 0.88, 0.9], [0.8, 0.74, 0.66]];

function mansions(o: any, R: any, max: number, seed: number): number
{
	const rng = rngOf(seed);
	const Ls = R.s[R.s.length - 1];
	const W = 40, Dd = 34, off = R.width / 2 + 6 + Dd / 2;
	let built = 0, k = 0;
	for (let s = 70; s < Ls - 25 && built < max; s += 62, k++)
	{
		const side = k % 2 ? 1 : -1;
		const p = o.along(R, s);
		const nx = -p.tz * side, nz = p.tx * side;
		const x = p.x + nx * off, z = p.z + nz * off;
		if (o.roadDist(x, z) < Dd / 2 - 1) continue;
		let clash = false;
		for (const P of o.pads) { const dx = P.x - x, dz = P.z - z, lim = P.r + 22; if (dx * dx + dz * dz < lim * lim) { clash = true; break; } }
		if (clash) continue;
		const L = o.lot(R, s, side, off, W, Dd);
		mansion(o, L, rng, off - R.width / 2, p.y + 0.1);
		built++;
	}
	return built;
}

/** Two-storey main block with two wings, garage, pool, perimeter wall with an open gate. */
function mansion(o: any, L: any, rng: () => number, edge: number, roadY: number): void
{
	const fr = new Frame(L.x, 0, L.z, L.rot);
	const P = o.acc('plain', L.x, L.z);
	const y = L.floorY - 0.35;
	const wall = MANSION_WALLS[Math.floor(rng() * MANSION_WALLS.length)];
	const roof = rng() < 0.5 ? [0.55, 0.3, 0.22] : [0.26, 0.28, 0.3];
	const win = [0.24, 0.32, 0.42], trim = [0.98, 0.97, 0.94];
	// main block (centred slightly back), wings either side
	box(P, fr, -8, y - 0.6, -9, 8, y + 7.2, 1, wall, 'b'); o.col(fr, -8, y - 0.6, -9, 8, y + 7.2, 1);
	gable(P, fr, -8.6, 8.6, -9.6, 1.6, y + 7.2, 2.6, roof);
	box(P, fr, -15, y - 0.6, -8, -8, y + 3.8, 0, wall, 'b'); o.col(fr, -15, y - 0.6, -8, -8, y + 3.8, 0);
	gable(P, fr, -15.4, -8, -8.4, 0.4, y + 3.8, 1.6, roof);
	box(P, fr, 8, y - 0.6, -8, 16, y + 3.6, 0, wall, 'b'); o.col(fr, 8, y - 0.6, -8, 16, y + 3.6, 0);   // garage wing
	box(P, fr, 7.9, y + 3.6, -8.3, 16.2, y + 3.9, 0.3, roof, 'b');
	for (const gx of [8.8, 12.5]) box(P, fr, gx, y, 0, gx + 3, y + 2.5, 0.08, [0.9, 0.9, 0.88]);
	// columned entry portico
	box(P, fr, -3, y - 0.4, 1, 3, y + 0.1, 4, [0.85, 0.84, 0.8], 'b');
	box(P, fr, -3.2, y + 5.4, 1, 3.2, y + 5.8, 4.2, trim);
	for (const cx of [-2.6, 2.6]) cyl(P, fr, cx, y + 0.1, 3.6, 5.3, 0.28, 0.28, 6, trim, false);
	box(P, fr, -1, y + 0.1, 1, 1, y + 2.8, 1.08, [0.38, 0.24, 0.16]);
	for (const wx of [-6.8, -4.6, 3.2, 5.4]) { box(P, fr, wx, y + 1, 1, wx + 1.4, y + 2.8, 1.08, win); box(P, fr, wx, y + 4.4, 1, wx + 1.4, y + 6.2, 1.08, win); }
	for (const wx of [-13.6, -11.2]) box(P, fr, wx, y + 1, 0, wx + 1.6, y + 2.6, 0.08, win);
	// back terrace and pool
	box(P, fr, -12, y - 0.3, -16.5, 6, y + 0.05, -9, [0.86, 0.84, 0.78], 'b');
	box(P, fr, -9, y + 0.05, -15.5, 3, y + 0.35, -10.5, trim, 'b');
	P.face([fr.p(-8.5, y + 0.3, -15), fr.p(2.5, y + 0.3, -15), fr.p(2.5, y + 0.3, -11), fr.p(-8.5, y + 0.3, -11)], [0, 1, 0], Z4, [0.2, 0.62, 0.85]);
	// driveway to the gate
	ramp(P, fr, 9, 15.5, 0.1, y + 0.05, edge - 1, roadY, [0.62, 0.6, 0.56]);
	// perimeter wall with an open gate at the driveway, hedges at the sides
	const fw = [0.86, 0.82, 0.74], fz = edge - 1.5, ys = Math.min(y, roadY);
	box(P, fr, -19, ys - 0.3, fz - 0.4, 8, ys + 1.6, fz, fw); o.col(fr, -19, ys - 0.3, fz - 0.4, 8, ys + 1.6, fz);
	box(P, fr, 16.5, ys - 0.3, fz - 0.4, 19, ys + 1.6, fz, fw); o.col(fr, 16.5, ys - 0.3, fz - 0.4, 19, ys + 1.6, fz);
	for (const gx of [8, 16]) { box(P, fr, gx - 0.5, ys - 0.3, fz - 0.6, gx + 0.5, ys + 2.6, fz + 0.2, fw); o.col(fr, gx - 0.5, ys - 0.3, fz - 0.6, gx + 0.5, ys + 2.6, fz + 0.2); }
	const iron = [0.12, 0.12, 0.13];
	box(P, fr, 8.5, ys + 0.2, fz - 3.6, 8.6, ys + 2.1, fz - 0.4, iron);   // gate leaves swung open
	box(P, fr, 15.4, ys + 0.2, fz - 3.6, 15.5, ys + 2.1, fz - 0.4, iron);
	const hedge = [0.2, 0.38, 0.18];
	if (!o.low)
	{
		box(P, fr, -19.5, y - 0.3, -16.5, -18.3, y + 2, fz - 0.4, hedge); o.col(fr, -19.5, y - 0.3, -16.5, -18.3, y + 2, fz - 0.4);
		box(P, fr, 18.3, y - 0.3, -16.5, 19.5, y + 2, fz - 0.4, hedge); o.col(fr, 18.3, y - 0.3, -16.5, 19.5, y + 2, fz - 0.4);
		for (const tx of [-16, -4, 4]) tree(P, fr, tx, y, fz - 3, 1.1, [0.22, 0.44, 0.2]);
		o.ctx.lightSpots.push({ x: fr.p(0, 0, 3)[0], y: y + 5, z: fr.p(0, 0, 3)[2], color: 0xffe0b0, range: 10, night: true });
	}
}
