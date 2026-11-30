/*
 * RealismInteriorKit.ts   [K]
 * -------------------------
 * Shared rules for clean building interiors:
 *
 *  - JOINT: how far a face runs past the face it butts into. Every concave joint (wall-wall corner,
 *    T-junction, wall-floor, wall-ceiling) has ONE of its two faces carried JOINT past the other's
 *    plane, hidden inside the wall / slab. Faces that merely meet on the joint line leave hairline
 *    cracks (float error at ~1 km world coordinates) that sparkle sky through the corners.
 *  - houseLayout(): the room plan of a house, worked out BEFORE windows and doors are cut, so no
 *    window or back door lands on an interior partition and every house gets a real, enclosed bathroom
 *    of at least BATH_MIN size.
 *  - bathFinish(): tiled floor + tiled wainscot for a bathroom (cut around doors and windows).
 *  - baseboard(): baseboards that stand proud of the wall (they were 1.5 cm inside it, so invisible).
 *  - checkBathroom(): the bathroom validator used by the headless tests (.tools/k/baths.js).
 */

import { GeoAccum, Frame, box, wallPieces, Opening } from './RealismGeometry';

/** Hidden overlap at concave joints (metres). */
export const JOINT = 0.02;

/** Minimum clear bathroom sizes (short side x long side, metres). */
export const BATH_MIN: { [kind: string]: number[] } = {
	half: [1.6, 2.0],      // toilet + basin
	shower: [1.8, 2.2],    // toilet + basin + 0.9 m shower stall
	full: [2.2, 2.4],      // toilet + basin + 1.7 m bathtub
};

/** Which bathroom fits a clear room size (null = too small for any). */
export function bathKindFor(w: number, d: number): string
{
	const a = Math.min(w, d), b = Math.max(w, d);
	if (a >= BATH_MIN.full[0] && b >= BATH_MIN.full[1]) return 'full';
	if (a >= BATH_MIN.shower[0] && b >= BATH_MIN.shower[1]) return 'shower';
	if (a >= BATH_MIN.half[0] && b >= BATH_MIN.half[1]) return 'half';
	return null;
}

export interface HouseLayout
{
	floors: number;
	ix0: number; ix1: number; iz0: number; iz1: number;
	zSplit: number;
	// one storey: kitchen | bath | bedroom along the back
	xa: number; xb: number; bathW: number;
	dK: number; dB: number; dR: number;
	// two storeys
	stairW: number; sx0: number; sx1: number; zBottom: number; zTop: number;
	hallX: number; xbUp: number; dBath: number; dBed2: number; dBedF: number;
	backDoorX: number;              // local x of the back door centre (NaN = keep the default)
	/** Partition lines touching each outer wall, per floor: [floor][side] -> list of u along the side. */
	touches: number[][][];
	/** Ranges along a side (per floor) where no window may go (stairs behind it): [floor][side] -> [u0,u1][]. */
	noWin: number[][][][];
}

/**
 * Room plan of a house (local frame, inside faces of the outer walls at ix0..ix1 / iz0..iz1).
 * The back rooms are at least 2.45 m deep when the house allows it (living room >= 3.0 m),
 * so the bathroom is never a sliver.
 */
export function houseLayout(w: number, d: number, T: number, floors: number, doorW: number, backDoorDefaultX: number): HouseLayout
{
	const ix0 = -w / 2 + T, ix1 = w / 2 - T, iz0 = -d / 2 + T, iz1 = d / 2 - T;
	const IW = ix1 - ix0, D = iz1 - iz0;
	let zSplit = iz1 - Math.max(3.6, D * 0.55);
	const back = () => zSplit - 0.06 - iz0;
	if (back() < 2.45) zSplit = Math.min(iz0 + 2.45 + 0.06, iz1 - 3.0 - 0.06);
	if (back() < 2.25) zSplit = Math.min(iz0 + 2.25 + 0.06, iz1 - 2.8 - 0.06);
	const L: HouseLayout = {
		floors, ix0, ix1, iz0, iz1, zSplit,
		xa: 0, xb: 0, bathW: 0, dK: 0, dB: 0, dR: 0,
		stairW: 1.0, sx0: ix0, sx1: ix0 + 1.0, zBottom: iz1 - 0.5, zTop: iz1 - 0.5 - 4.3,
		hallX: 0, xbUp: 0, dBath: 0, dBed2: 0, dBedF: 0, backDoorX: NaN,
		touches: [[[], [], [], []], [[], [], [], []]],
		noWin: [[[], [], [], []], [[], [], [], []]],
	};
	// side coordinates: front u = x + w/2, right u = d/2 - z, back u = w/2 - x, left u = z + d/2
	const uFront = (x: number) => x + w / 2, uRight = (z: number) => d / 2 - z, uBack = (x: number) => w / 2 - x, uLeft = (z: number) => z + d / 2;
	if (floors === 1)
	{
		// kitchen | bath | bedroom. Wide houses keep their old proportions; narrow ones (they had a toilet
		// standing in the bedroom) now get a separate shower room.
		const bw = IW >= 10.5 ? 2.4 : (IW >= 9.4 ? 2.34 : 1.94);
		const xa = IW >= 10.5 ? ix0 + IW * 0.42 : ix0 + Math.max(2.6, (IW - bw) * 0.45);
		L.xa = xa; L.xb = xa + bw; L.bathW = bw - 0.12;
		L.dK = (ix0 + xa) / 2; L.dB = (xa + L.xb) / 2; L.dR = (L.xb + ix1) / 2;
		for (const fl of [0]) { L.touches[fl][1].push(uRight(zSplit)); L.touches[fl][3].push(uLeft(zSplit)); L.touches[fl][2].push(uBack(xa), uBack(L.xb)); }
		// back door: keep it where it was unless it hits a partition or opens into the bathroom; then the kitchen
		const clear = (x: number) => x - 0.5 > ix0 + 0.35 && x + 0.5 < ix1 - 0.35 && Math.abs(x - xa) > 0.5 + 0.06 + 0.15 && Math.abs(x - L.xb) > 0.5 + 0.06 + 0.15 && !(x > xa && x < L.xb);
		if (!clear(backDoorDefaultX))
		{
			const cands = [L.dK, (L.xb + ix1) / 2, xa - 0.75, L.xb + 0.8];
			for (const c of cands) if (clear(c)) { L.backDoorX = c; break; }
		}
	}
	else
	{
		L.xbUp = Math.min(ix0 + 2.6, ix1 - 3);
		// the landing reaches past the bathroom so the back bedroom opens off it (it used to open into the front bedroom)
		L.hallX = Math.min(Math.max(L.sx1 + 1.1, L.xbUp + 1.15), ix1 - 3.0);
		L.dBath = Math.max(Math.min(L.sx1 + 0.12 + doorW / 2, L.xbUp - 0.06 - doorW / 2 - 0.05), ix0 + doorW / 2 + 0.1);   // clear of the stairwell
		L.dBed2 = L.hallX - L.xbUp >= doorW + 0.22 ? (L.xbUp + L.hallX) / 2 : (Math.max(L.xbUp, L.hallX) + ix1) / 2;
		L.dBedF = (zSplit + iz1) / 2;
		for (const fl of [0, 1]) { L.touches[fl][1].push(uRight(zSplit)); L.touches[fl][3].push(uLeft(zSplit)); }
		L.touches[1][0].push(uFront(L.hallX));
		L.touches[1][2].push(uBack(L.xbUp));
		// no ground-floor window behind the stair flight on the left wall
		L.noWin[0][3].push([uLeft(L.zTop) - 0.2, uLeft(L.zBottom) + 0.2]);
	}
	return L;
}

/** True when a window [u-ww/2, u+ww/2] on (floor, side) stays clear of partitions and no-window ranges. */
export function windowClear(L: HouseLayout, floor: number, side: number, u: number, ww: number): boolean
{
	if (!L) return true;
	const fl = Math.min(floor, 1);
	const t = L.touches[fl][side];
	for (let i = 0; i < t.length; i++) if (Math.abs(u - t[i]) < ww / 2 + 0.06 + 0.15) return false;
	const nw = L.noWin[fl][side];
	for (let i = 0; i < nw.length; i++) if (u + ww / 2 > nw[i][0] && u - ww / 2 < nw[i][1]) return false;
	return true;
}

/** Baseboard pieces along an outer wall's inner face (side frame given by two local points), cut at doorways. */
export function baseboard(acc: GeoAccum, f: Frame, ax: number, az: number, bx: number, bz: number, nx: number, nz: number, y: number, doorsU: number[][], col: number[]): void
{
	const len = Math.hypot(bx - ax, bz - az);
	if (len < 0.05) return;
	const dx = (bx - ax) / len, dz = (bz - az) / len;
	const ops: Opening[] = doorsU.map((u) => ({ u0: u[0], u1: u[1], v0: -1, v1: 1 }));
	const pieces = ops.length ? wallPieces(len, 0.09, ops.map((o) => ({ u0: o.u0, u1: o.u1, v0: 0, v1: 0.09 }))) : [{ u0: 0, u1: len, v0: 0, v1: 0.09 }];
	for (let i = 0; i < pieces.length; i++)
	{
		const p = pieces[i];
		if (p.v0 > 0.001 || p.u1 - p.u0 < 0.02) continue;
		const x0 = ax + dx * p.u0, z0 = az + dz * p.u0, x1 = ax + dx * p.u1, z1 = az + dz * p.u1;
		const x2 = x1 + nx * 0.012, z2 = z1 + nz * 0.012;
		box(acc, f, Math.min(x0, x2), y, Math.min(z0, z2), Math.max(x0, x2), y + 0.09, Math.max(z0, z2), col, 'b');
	}
}

const TILE_COLS = [[0.86, 0.88, 0.88], [0.78, 0.84, 0.86], [0.88, 0.85, 0.78], [0.74, 0.8, 0.76]];
const TILE_FLOOR = [[0.62, 0.64, 0.66], [0.32, 0.34, 0.37], [0.72, 0.68, 0.6], [0.55, 0.5, 0.45]];

/**
 * Bathroom finish in an axis-aligned room (local frame): tiled floor 3 mm up, tiled wainscot 8 mm proud of
 * the walls up to 1.2 m, cut around doorways and windows, with caps so the top edge is closed.
 * Corner pieces overlap by the wainscot thickness (sealed joints).
 */
export function bathFinish(acc: GeoAccum, f: Frame, x0: number, x1: number, z0: number, z1: number, y: number, doors: number[][], windows: number[][], pick: number, worn: number): void
{
	const tc = TILE_COLS[Math.floor(pick * TILE_COLS.length) % TILE_COLS.length].map((c) => c * worn);
	const fc = TILE_FLOOR[Math.floor(pick * 7.3 * TILE_FLOOR.length) % TILE_FLOOR.length].map((c) => c * worn);
	// floor: tile grid as two tones (no texture needed)
	const nT = Math.max(1, Math.round((x1 - x0) / 0.6)), mT = Math.max(1, Math.round((z1 - z0) / 0.6));
	for (let i = 0; i < nT; i++) for (let j = 0; j < mT; j++)
	{
		let a = x0 + (x1 - x0) * i / nT, b = x0 + (x1 - x0) * (i + 1) / nT, c = z0 + (z1 - z0) * j / mT, e = z0 + (z1 - z0) * (j + 1) / mT;
		// edge tiles run JOINT under the walls (sealed joint where the wainscot is cut for a doorway)
		if (i === 0) a -= JOINT; if (i === nT - 1) b += JOINT; if (j === 0) c -= JOINT; if (j === mT - 1) e += JOINT;
		const k = (i + j) % 2 ? 0.93 : 1;
		acc.face([f.p(a, y + 0.003, c), f.p(b, y + 0.003, c), f.p(b, y + 0.003, e), f.p(a, y + 0.003, e)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], [fc[0] * k, fc[1] * k, fc[2] * k]);
	}
	const H = 1.2, t = 0.008;
	const edges = [
		{ along: 'x', at: z0, n: 1, a: x0 - t, b: x1 + t },
		{ along: 'x', at: z1, n: -1, a: x0 - t, b: x1 + t },
		{ along: 'z', at: x0, n: 1, a: z0, b: z1 },
		{ along: 'z', at: x1, n: -1, a: z0, b: z1 },
	];
	for (const e of edges)
	{
		const ops: Opening[] = [];
		for (const dr of doors) { const on = e.along === 'x' ? Math.abs(dr[1] - e.at) < 0.2 : Math.abs(dr[0] - e.at) < 0.2; if (!on) continue; const u = (e.along === 'x' ? dr[0] : dr[1]) - e.a; ops.push({ u0: u - 0.56, u1: u + 0.56, v0: -1, v1: H + 1 }); }
		for (const wn of windows) { const on = e.along === 'x' ? Math.abs(wn[1] - e.at) < 0.45 : Math.abs(wn[0] - e.at) < 0.45; if (!on) continue; const u = (e.along === 'x' ? wn[0] : wn[1]) - e.a; ops.push({ u0: u - 0.78, u1: u + 0.78, v0: 0.86, v1: H + 1 }); }
		const len = e.b - e.a;
		const pieces = ops.length ? wallPieces(len, H, ops) : [{ u0: 0, u1: len, v0: 0, v1: H }];
		for (const p of pieces)
		{
			if (p.u1 - p.u0 < 0.03 || p.v1 - p.v0 < 0.03) continue;
			const ua = e.a + p.u0, ub = e.a + p.u1, w0 = e.at, w1 = e.at + e.n * t;
			if (e.along === 'x') box(acc, f, ua, y + p.v0, Math.min(w0, w1), ub, y + p.v1, Math.max(w0, w1), tc, 'b');
			else box(acc, f, Math.min(w0, w1), y + p.v0, ua, Math.max(w0, w1), y + p.v1, ub, tc, 'b');
		}
	}
}

// ------------------------------------------------------------------------------------------------
// Bathroom validator (tests)

/** Axis rect (local) of a fixture box [xa,xb]x[za,zb] placed at (cx,cz) with yaw rot (Frame convention). */
export function fixRect(name: string, cx: number, cz: number, rot: number, xa: number, xb: number, za: number, zb: number): BathFixture
{
	const c = Math.cos(rot), s = Math.sin(rot);
	let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
	for (const lx of [xa, xb]) for (const lz of [za, zb]) { const x = cx + lx * c + lz * s, z = cz - lx * s + lz * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
	return { name, x0, x1, z0, z1, cx, cz, rot };
}

export interface BathFixture { name: string; x0: number; x1: number; z0: number; z1: number; cx: number; cz: number; rot: number; }
export interface BathReport { ok: boolean; kind: string; w: number; d: number; problems: string[]; }

/**
 * Rules: an enclosed room with a door; clear size >= BATH_MIN for what is in it; a toilet against a wall with
 * >= 0.15 m each side and 0.5 m clear in front; a basin (with its mirror) against a wall; a tub or shower along a
 * wall; nothing inside the door swing (door width square inside the room); no fixture through a wall or
 * overlapping another; a ceiling light; a tiled finish.
 */
export function checkBathroom(room: { x0: number; x1: number; z0: number; z1: number; doors: number[][]; tiled?: boolean }, fx: BathFixture[], hasLight: boolean, doorW: number): BathReport
{
	const P: string[] = [];
	const w = room.x1 - room.x0, d = room.z1 - room.z0;
	const has = (n: string) => fx.filter((f) => f.name === n);
	const toilets = has('toilet'), sinks = has('bathSink'), tubs = has('bathtub'), showers = has('showerStall');
	const kind = tubs.length ? 'full' : showers.length ? 'shower' : 'half';
	const need = BATH_MIN[kind];
	if (Math.min(w, d) < need[0] - 0.005 || Math.max(w, d) < need[1] - 0.005) P.push('too small for ' + kind + ' (' + w.toFixed(2) + 'x' + d.toFixed(2) + ')');
	if (!room.doors || !room.doors.length) P.push('no door');
	if (!toilets.length) P.push('no toilet');
	if (!sinks.length) P.push('no basin');
	if (!hasLight) P.push('no light');
	if (!room.tiled) P.push('no tiles');
	const E = 0.012;
	const wallDist = (f: BathFixture) => Math.min(f.x0 - room.x0, room.x1 - f.x1, f.z0 - room.z0, room.z1 - f.z1);
	for (const f of fx)
	{
		if (f.x0 < room.x0 - E || f.x1 > room.x1 + E || f.z0 < room.z0 - E || f.z1 > room.z1 + E) P.push(f.name + ' through a wall');
		if ((f.name === 'toilet' || f.name === 'bathSink' || f.name === 'bathtub' || f.name === 'showerStall') && wallDist(f) > 0.08) P.push(f.name + ' not against a wall');
	}
	for (let i = 0; i < fx.length; i++) for (let j = i + 1; j < fx.length; j++)
	{
		const a = fx[i], b = fx[j];
		if (a.name === 'tubSurround' || b.name === 'tubSurround' || a.name === 'ceilingLight' || b.name === 'ceilingLight') continue;
		if (a.x0 < b.x1 - E && a.x1 > b.x0 + E && a.z0 < b.z1 - E && a.z1 > b.z0 + E) P.push(a.name + ' overlaps ' + b.name);
	}
	// toilet clearances: front 0.5 m, sides 0.15 m (to walls and to fixtures)
	for (const t of toilets)
	{
		const fxd = Math.sin(t.rot), fzd = Math.cos(t.rot);   // facing direction (local)
		const hw = 0.21 + 0.15, front = 0.34 + 0.5;
		const zone = Math.abs(fzd) > 0.5
			? { x0: t.cx - hw, x1: t.cx + hw, z0: fzd > 0 ? t.z0 : t.cz - front, z1: fzd > 0 ? t.cz + front : t.z1 }
			: { x0: fxd > 0 ? t.x0 : t.cx - front, x1: fxd > 0 ? t.cx + front : t.x1, z0: t.cz - hw, z1: t.cz + hw };
		if (zone.x0 < room.x0 - E || zone.x1 > room.x1 + E || zone.z0 < room.z0 - E || zone.z1 > room.z1 + E) P.push('toilet clearance');
		for (const o of fx) if (o !== t && o.name !== 'ceilingLight' && o.name !== 'tubSurround' && zone.x0 < o.x1 - E && zone.x1 > o.x0 + E && zone.z0 < o.z1 - E && zone.z1 > o.z0 + E) P.push('toilet clearance (' + o.name + ')');
	}
	// door swing: square of the door width inside the room at every door
	for (const dr of room.doors || [])
	{
		const onN = Math.abs(dr[1] - room.z0) < 0.2, onS = Math.abs(dr[1] - room.z1) < 0.2, onW = Math.abs(dr[0] - room.x0) < 0.2, onE = Math.abs(dr[0] - room.x1) < 0.2;
		if (!(onN || onS || onW || onE)) continue;
		const h = doorW / 2;
		const sw = onN ? { x0: dr[0] - h, x1: dr[0] + h, z0: room.z0, z1: room.z0 + doorW } : onS ? { x0: dr[0] - h, x1: dr[0] + h, z0: room.z1 - doorW, z1: room.z1 }
			: onW ? { x0: room.x0, x1: room.x0 + doorW, z0: dr[1] - h, z1: dr[1] + h } : { x0: room.x1 - doorW, x1: room.x1, z0: dr[1] - h, z1: dr[1] + h };
		for (const o of fx) if (o.name !== 'ceilingLight' && o.name !== 'tubSurround' && sw.x0 < o.x1 - E && sw.x1 > o.x0 + E && sw.z0 < o.z1 - E && sw.z1 > o.z0 + E) P.push('door swing hits ' + o.name);
	}
	return { ok: P.length === 0, kind, w, d, problems: P };
}
