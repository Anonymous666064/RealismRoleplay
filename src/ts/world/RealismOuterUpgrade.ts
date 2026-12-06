/**
 * [v79] Outer-lands upgrade, part 1: the four outer cities get a downtown look (towers, mid-rises,
 * sidewalks and street lights) and two 24 m freeways tie them to each other and to the county roads.
 *
 * Everything here works through the OuterLands instance (passed as `any` so this file does not need the
 * class's private members made public). Geometry is merged per material per render chunk by the
 * OuterLands accumulators, so the added draw calls are a handful per chunk.
 */
import { Frame, box, cyl } from './RealismGeometry';

export interface GridSpec { xs: number[]; zs: number[] }

function rngOf(seed: number): () => number
{
	let a = ((seed | 0) % 2147483646 + 2147483646) % 2147483646 + 1;
	return () => { a = (a * 48271) % 2147483647; return (a - 1) / 2147483646; };
}

/** Point on road R nearest to (x, z), as [x, z, y]. */
function onRoad(o: any, R: any, x: number, z: number): number[]
{
	const p = o.along(R, o.nearestS(R, x, z));
	return [p.x, p.z, p.y];
}

/**
 * Two freeways (road kind 'highway', 24 m wide, so traffic runs them multi-lane):
 *  - Coast Freeway (I-5): Pacific Coast Highway near Port Calder, north past Millbrook to Redmond.
 *  - North Freeway (I-9): Route 9 just north of the county line, up to Northgate.
 * With the existing highways (Kessler Highway, Redmond Highway, Route 9 North, Northgate Road) every
 * outer city now reaches every other one and the county. Must run before reconcileJunctions().
 */
export function addFreeways(o: any, gPC: GridSpec, gRM: GridSpec, gKH: GridSpec, gNG: GridSpec): string[]
{
	const r9 = o.roads[0], pch = o.roads[1];
	const W = 24;
	const names: string[] = [];
	// Coast Freeway: from PCH (east of Port Calder's Calder Avenue) to Redmond's east edge
	const a0 = onRoad(o, pch, -1520, 500);
	const rmEnd = [gRM.xs[gRM.xs.length - 1] + 6, gRM.zs[1]];
	o.addRoad('Coast Freeway (I-5)', 'highway', W, [[a0[0], a0[1]], [-1600, 250], [-1680, -50], [-1780, -400], [-1950, -800], [-2200, -1150], [-2450, -1400], [rmEnd[0] + 60, rmEnd[1] + 4], rmEnd], a0[2]);
	names.push('Coast Freeway (I-5)');
	// North Freeway: Route 9 north of the county line to Northgate's south edge
	const b0 = onRoad(o, r9, 36, -1250);
	const ngEnd = [gNG.xs[1], gNG.zs[gNG.zs.length - 1] + 6];
	o.addRoad('North Freeway (I-9)', 'highway', W, [[b0[0], b0[1]], [120, -1450], [260, -1750], [380, -2050], [440, -2280], [ngEnd[0], ngEnd[1] + 40], ngEnd], b0[2]);
	names.push('North Freeway (I-9)');
	void gPC; void gKH;
	return names;
}

const CONCRETE = [[0.78, 0.76, 0.72], [0.7, 0.68, 0.64], [0.84, 0.8, 0.72], [0.62, 0.6, 0.58]];
const CURTAIN = [[0.26, 0.34, 0.44], [0.22, 0.3, 0.36], [0.3, 0.38, 0.42], [0.34, 0.36, 0.4]];
const BRICK = [[0.56, 0.32, 0.26], [0.62, 0.42, 0.32], [0.5, 0.36, 0.3]];

/**
 * Downtown core for a grid city: one tower or mid-rise per block (tallest in the middle blocks),
 * sidewalks along every street and street lights. Call BEFORE fillCity so the shops fill in around
 * the towers (fillCity's clearFor() keeps them off the tower pads).
 */
export function upgradeCityCore(o: any, city: string, g: GridSpec, seed: number, tall: number): number
{
	const rng = rngOf(seed);
	const low = !!o.low;
	const nx = g.xs.length - 1, nz = g.zs.length - 1;
	const cx = (g.xs[0] + g.xs[nx]) / 2, cz = (g.zs[0] + g.zs[nz]) / 2;
	const halfX = (g.xs[nx] - g.xs[0]) / 2 || 1, halfZ = (g.zs[nz] - g.zs[0]) / 2 || 1;
	let towers = 0;
	for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++)
	{
		const bx = (g.xs[i] + g.xs[i + 1]) / 2, bz = (g.zs[j] + g.zs[j + 1]) / 2;
		const B = Math.min(g.xs[i + 1] - g.xs[i], g.zs[j + 1] - g.zs[j]);
		const S = Math.max(14, Math.min(24, B - 40));
		const core = 1 - Math.max(Math.abs(bx - cx) / halfX, Math.abs(bz - cz) / halfZ);   // 1 centre .. 0 edge
		if (!o.clearFor(bx, bz, S, S)) continue;
		let H: number;
		if (core > 0.45) H = (42 + rng() * 55) * tall;
		else if (core > 0.15) H = (22 + rng() * 22) * tall;
		else H = 12 + rng() * 14;
		const L = o.freeLot(bx, bz, Math.floor(rng() * 4) * Math.PI / 2, S, S);
		tower(o, L, S, S, H, rng, low);
		towers++;
	}
	sidewalks(o, g, low);
	o.stats.buildings += towers;
	void city;
	return towers;
}

/** Solid tower: storefront podium, window bands per floor, optional setback crown, roof units. */
function tower(o: any, L: any, w: number, d: number, H: number, rng: () => number, low: boolean): void
{
	const fr = new Frame(L.x, 0, L.z, L.rot);
	const P = o.acc('plain', L.x, L.z);
	const y0 = L.floorY - 0.7;
	const kind = rng();
	const glassy = kind < 0.45, brick = !glassy && H < 30 && kind > 0.8;
	const wall = glassy ? CURTAIN[Math.floor(rng() * CURTAIN.length)] : brick ? BRICK[Math.floor(rng() * BRICK.length)] : CONCRETE[Math.floor(rng() * CONCRETE.length)];
	const band = glassy ? [Math.min(1, wall[0] + 0.28), Math.min(1, wall[1] + 0.3), Math.min(1, wall[2] + 0.32)] : [0.16, 0.2, 0.26];
	const hw = w / 2, hd = d / 2;
	// podium: dark shop glass, a canopy over the front
	const podH = 5;
	box(P, fr, -hw, y0, -hd, hw, y0 + podH + 0.7, hd, [0.14, 0.17, 0.2], 'b');
	box(P, fr, -hw - 0.05, y0 + podH + 0.7, -hd - 0.05, hw + 0.05, y0 + podH + 1.4, hd + 0.05, [0.85, 0.84, 0.8], 'b');
	box(P, fr, -hw + 1, y0 + podH - 0.4, hd, hw - 1, y0 + podH - 0.15, hd + 2.2, [0.3, 0.3, 0.32]);
	// shaft
	const crown = H > 45;
	const shaftTop = crown ? y0 + H * 0.82 : y0 + H;
	box(P, fr, -hw, y0 + podH + 1.4, -hd, hw, shaftTop, hd, wall, 'b');
	o.col(fr, -hw, y0, -hd, hw, shaftTop, hd);
	// window bands, one per floor (every other floor on low presets)
	const FL = 3.6, step = low ? 2 : 1;
	for (let y = y0 + podH + 2.4; y + 1.6 < shaftTop - 0.6; y += FL * step)
		box(P, fr, -hw - 0.08, y, -hd - 0.08, hw + 0.08, y + 1.6 * (low ? 1.4 : 1), hd + 0.08, band, 'tb');
	// vertical piers on concrete / brick towers so they read as gridded windows
	if (!glassy && !low)
	{
		const n = Math.max(2, Math.floor(w / 4));
		for (let k = 1; k < n; k++)
		{
			const x = -hw + (w * k) / n;
			box(P, fr, x - 0.3, y0 + podH + 1.4, -hd - 0.14, x + 0.3, shaftTop, -hd, wall, 'tb');
			box(P, fr, x - 0.3, y0 + podH + 1.4, hd, x + 0.3, shaftTop, hd + 0.14, wall, 'tb');
		}
	}
	let top = shaftTop;
	if (crown)
	{
		const cw = hw * 0.72, cd = hd * 0.72;
		box(P, fr, -cw, shaftTop, -cd, cw, y0 + H, cd, wall, 'b');
		for (let y = shaftTop + 1.2; y + 1.6 < y0 + H - 0.6; y += FL * step)
			box(P, fr, -cw - 0.08, y, -cd - 0.08, cw + 0.08, y + 1.6, cd + 0.08, band, 'tb');
		o.col(fr, -cw, shaftTop, -cd, cw, y0 + H, cd);
		top = y0 + H;
		cyl(P, fr, 0, top, 0, 9 + rng() * 8, 0.35, 0.12, 5, [0.7, 0.7, 0.72], false);
	}
	// parapet + roof units
	box(P, fr, -hw * (crown ? 0.72 : 1), top, -hd * (crown ? 0.72 : 1), hw * (crown ? 0.72 : 1), top + 0.9, hd * (crown ? 0.72 : 1), [0.5, 0.5, 0.5], 'b');
	if (!low) for (let k = 0; k < 2; k++)
	{
		const ux = (rng() - 0.5) * hw, uz = (rng() - 0.5) * hd;
		box(P, fr, ux - 1.2, top + 0.9, uz - 0.9, ux + 1.2, top + 2.2, uz + 0.9, [0.72, 0.72, 0.7], 'b');
	}
}

/** Sidewalks along every grid street and a street light every ~32 m. */
function sidewalks(o: any, g: GridSpec, low: boolean): void
{
	const F0 = new Frame(0, 0, 0, 0);
	const walk = [0.7, 0.69, 0.66], curb = [0.82, 0.81, 0.78];
	const pole = [0.3, 0.31, 0.33];
	const nx = g.xs.length - 1, nz = g.zs.length - 1;
	let lights = 0;
	const maxLights = low ? 6 : 14;
	const piece = (x0: number, z0: number, x1: number, z1: number) =>
	{
		const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
		const y = o.height(mx, mz);
		box(o.acc('plain', mx, mz), F0, x0, y - 0.25, z0, x1, y + 0.17, z1, walk, 'b');
	};
	const lamp = (x: number, z: number, ax: number, az: number, lit: boolean) =>
	{
		const y = o.height(x, z) + 0.15;
		const A = o.acc('plain', x, z);
		cyl(A, F0, x, y, z, 7.2, 0.13, 0.1, 5, pole, false);
		box(A, F0, Math.min(x, x + ax * 1.8) - 0.08, y + 7, Math.min(z, z + az * 1.8) - 0.08, Math.max(x, x + ax * 1.8) + 0.08, y + 7.18, Math.max(z, z + az * 1.8) + 0.08, pole);
		box(A, F0, x + ax * 1.8 - 0.3, y + 6.75, z + az * 1.8 - 0.3, x + ax * 1.8 + 0.3, y + 7.0, z + az * 1.8 + 0.3, [0.95, 0.92, 0.75]);
		if (lit && lights < maxLights) { o.ctx.lightSpots.push({ x: x + ax * 1.8, y: y + 6.6, z: z + az * 1.8, color: 0xffd9a0, range: 16, night: true }); lights++; }
	};
	const SEG = 9;
	// east-west streets: strips between cross streets on both sides
	for (let j = 0; j <= nz; j++)
	{
		const z = g.zs[j];
		for (let i = 0; i < nx; i++)
		{
			const xa = g.xs[i] + 5, xb = g.xs[i + 1] - 5;
			for (const sd of [-1, 1])
			{
				const z0 = sd > 0 ? z + 5.1 : z - 7.4, z1 = sd > 0 ? z + 7.4 : z - 5.1;
				for (let x = xa; x < xb - 0.5; x += SEG) piece(x, z0, Math.min(xb, x + SEG), z1);
				box(o.acc('plain', (xa + xb) / 2, z), F0, xa, o.height((xa + xb) / 2, z + sd * 5.1) - 0.2, sd > 0 ? z + 5.0 : z - 5.2, xb, o.height((xa + xb) / 2, z + sd * 5.1) + 0.19, sd > 0 ? z + 5.2 : z - 5.0, curb, 'b');
				for (let x = xa + 10 + (sd > 0 ? 0 : 16); x < xb - 4; x += 32) lamp(x, z + sd * 6.8, 0, -sd, ((i + j) & 1) === 0);
			}
		}
	}
	// north-south streets
	for (let i = 0; i <= nx; i++)
	{
		const x = g.xs[i];
		for (let j = 0; j < nz; j++)
		{
			const za = g.zs[j] + 7.4, zb = g.zs[j + 1] - 7.4;
			for (const sd of [-1, 1])
			{
				const x0 = sd > 0 ? x + 5.1 : x - 7.4, x1 = sd > 0 ? x + 7.4 : x - 5.1;
				for (let z = za; z < zb - 0.5; z += SEG) piece(x0, z, x1, Math.min(zb, z + SEG));
				for (let z = za + 14 + (sd > 0 ? 0 : 16); z < zb - 4; z += 32) lamp(x + sd * 6.8, z, -sd, 0, false);
			}
		}
	}
}
