/*
 * RealismPoliceStation.ts  [D]
 * ----------------------------
 * Renovated San Verano police department (Mission Precinct, GTA V "Mission Row" style) and the
 * County Sheriff station, built the same structural way as RealismHotels / RealismClubBuilding:
 * Frame + AccumSet merged geometry (one mesh per material per layer), slabs, a stairwell with ramp
 * colliders, DoorSystem doors, ctx.lightSpots (no real lights) and lazy floor activation
 * (StationRuntime, like HotelRuntime / ClubRuntime).
 *
 * POLICE (data building custom 'police', role 'station', 50 x 44, faces west):
 *   - classic stone facade with rusticated base, cornice, tall windows, entrance steps, a portico
 *     with columns, flag poles and the department sign; the roof keeps the helipad.
 *   - F0  lobby + front desk (bullet-proof glass, staff gate), watch commander, report room,
 *         break room, bullpen (desks + computers), interrogation rooms with a ONE-WAY MIRROR
 *         (mirror face only drawn on the interrogation side, see-through from observation),
 *         booking (counter, mug-shot wall, fingerprint scanner) and four holding cells,
 *         rear sally door to the apron.
 *   - F1  detective bureau, briefing room, captain's office, men's locker room, records.
 *   - F2  armory (racks + cage), evidence room (shelving), training room, women's locker room,
 *         dispatch room, chief's office, conference room.
 *   - G   underground parking garage below the whole building + the side lot, reached by a car
 *         ramp from the street (proper tilted ramp collider), 30 patrol stalls (patrol car spawns).
 *   - impound lot (fenced, wrecks, booth) on the south side.
 *   The garage sits below the terrain: preparePoliceStations() plans a pit in the terrain grid under
 *   the garage + ramp, and policeTerrainPit(data, true / false) applies / removes it only around
 *   buildTerrain() and buildTerrainCollider(), so heightAt() (roads, props, NPCs) keeps street level.
 *   Every lowered cell is covered by the building slab, the plaza, the lot or the driveway slab.
 *
 * SHERIFF (custom 'sheriff', role 'station', 40 x 26, faces south): same construction, smaller:
 *   2 floors, lobby + counter, sheriff's office, bullpen, interrogation + mirror, booking + 3 cells,
 *   break room; upstairs briefing, undersheriff office, locker room, armory, evidence; paved
 *   front parking with patrol stalls, side impound yard.
 *
 * Hooks (RealismWorldBuilder.ts, tagged // [D]):
 *   after assignClubs(data):                 preparePoliceStations(data);
 *   around buildTerrain(ctx, baker):         policeTerrainPit(data, true) ... policeTerrainPit(data, false);
 *   around buildTerrainCollider(ctx):        policeTerrainPit(data, true) ... policeTerrainPit(data, false);
 *   before ctx.doors.finalize():             buildPoliceStations(ctx);
 * RealismBuildings skips the old shell and RealismLandmarks the old station details for every
 * building with b.rrStation === true (set here).
 *
 * API: (world as any).realismPoliceStations = {
 *   stations, runtime, stats,
 *   station(dept), reportSpot(dept), parkingSpots(dept), bookingSpot(dept), sallyPort(dept),
 *   cellSpot(dept, i), impoundSpots(dept), nearest(x, z), floorAt(x, y, z), inside(x, y, z),
 *   anchor(dept, name), garageSpawns
 * }
 * Config (optional, realism-config.js): policeStations: { enabled: true, garageSpawns: true }
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { JOINT } from './RealismInteriorKit';   // [K]
import { RealismCtx, addMesh } from './RealismContext';
import { MapData, HALF, CELL, VERTS } from './RealismMapData';
import { AccumSet, GeoAccum, Frame, box, cyl, wallPieces, Opening, wallBand, wallJambs, flatRect } from './RealismGeometry';
import { canvasTexture } from './RealismMaterials';
import { ShapeList, CPoint } from './RealismClubBuilding';
import { IUpdatable } from '../interfaces/IUpdatable';
import { stationDeskSeat, stationBench, stationTableChairs, stationToilet } from './RealismSeating';   // [M] interaction anchors

// ------------------------------------------------------------------------------------- dimensions

const T = 0.35;              // outer wall
const PT = 0.14;             // partition wall
const SLAB = 0.3;
const DOOR_H = 2.2;
const LANE = 1.4;            // stair flight width
const CWALL = 0.2;           // centre wall between the flights
const SW = LANE * 2 + CWALL; // stairwell inner width
const LANDM = 1.6;           // mid landing depth
const LANDF = 1.6;           // floor landing depth
const PARAPET = 1.1;
const Z4 = [[0, 0], [0, 0], [0, 0], [0, 0]];

// police layout (local frame of the data building: +z = front / street, x across)
const PD_MAIN_W = 36;        // main block width; the rest of the lot width is the side yard
const PD_LOT_W = 26;         // side lot / impound strip beyond the main block (x)
const PD_YARD = 8;           // plaza in front, apron behind
const PD_RAMP_TOP = 8;       // the car ramp starts this far in front of the facade line
const PD_RAMP_BOTTOM = 2;    // and lands at local z = 2 in the garage

// ----------------------------------------------------------------------------------------- colours

const STONE = [0.8, 0.74, 0.62], STONE_D = [0.64, 0.58, 0.48], STONE_L = [0.88, 0.84, 0.74];
const FRAME_C = [0.1, 0.13, 0.12], GLASS_C = [0.36, 0.46, 0.55], DARK = [0.08, 0.08, 0.09];
const WALL_W = [0.86, 0.86, 0.84], WALL_B = [0.62, 0.7, 0.8], WALL_G = [0.7, 0.72, 0.68], CEIL = [0.92, 0.92, 0.9];
const FLOOR_T = [0.62, 0.62, 0.6], FLOOR_B = [0.3, 0.34, 0.42], FLOOR_W = [0.46, 0.32, 0.2], CONC = [0.5, 0.5, 0.49];
const NAVY = [0.08, 0.13, 0.3], NAVY_L = [0.16, 0.26, 0.52], STEEL = [0.62, 0.64, 0.68], STEEL_D = [0.3, 0.31, 0.34];
const WOOD = [0.42, 0.27, 0.15], WOOD_D = [0.26, 0.16, 0.09], BLACK = [0.04, 0.04, 0.05], WHITE = [0.94, 0.94, 0.92];
const ASPH = [0.16, 0.16, 0.17], LINE_W = [0.9, 0.9, 0.86], LINE_Y = [0.95, 0.78, 0.12], GREEN = [0.2, 0.4, 0.2];
const TAN = [0.84, 0.76, 0.6], TAN_D = [0.62, 0.54, 0.42], BROWN = [0.36, 0.25, 0.14], SCREEN = [0.35, 0.65, 1.0];
const LEATHER = [0.14, 0.12, 0.12], RED = [0.7, 0.08, 0.08], ORANGE = [0.9, 0.42, 0.1];

function mul(c: number[], k: number): number[] { return [c[0] * k, c[1] * k, c[2] * k]; }
function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }

// ------------------------------------------------------------------------------------------ types

export interface StationLayout
{
	dept: string;
	F0: number;                 // ground floor level
	roofY: number;
	GY: number;                 // garage floor (police), NaN without garage
	P: number;                  // plaza level (front)
	Lv: number;                 // side lot / apron / driveway level
	garage: boolean;            // terrain pit applied: the garage may be built
	gx0: number; gx1: number; gz0: number; gz1: number;   // garage inner rect (local)
	rx0: number; rx1: number; rzTop: number; rzBot: number; // ramp lane (local)
}

export interface Station
{
	dept: string;
	name: string;
	bi: number;
	b: any;
	f: Frame;
	L: StationLayout;
	mx0: number; mx1: number; mz0: number; mz1: number;   // main block outer rect (local)
	ix0: number; ix1: number; iz0: number; iz1: number;   // main block inner rect
	Y: number[];                // level floor heights (police: [garage, F0, F1, F2]; sheriff [F0, F1]), roof last
	ground: number;             // index of F0 in Y
	levels: number;             // Y.length - 1
	groups: THREE.Group[];
	shapes: ShapeList[];
	bodies: CANNON.Body[];
	bodyOn: boolean[];
	shellBody: CANNON.Body;
	doors: { [name: string]: number };
	a: any;                     // anchors (world points)
	visible: boolean[];
}

// --------------------------------------------------------------------------------- terrain pit

interface PitSave { i: number; h0: number; h1: number; }

function settings(cfg: any): { enabled: boolean; garageSpawns: boolean }
{
	const w: any = typeof window !== 'undefined' ? window : {};
	const raw: any = (cfg && cfg.policeStations) || (w.REALISM_CONFIG && w.REALISM_CONFIG.policeStations) || {};
	return { enabled: raw.enabled !== false, garageSpawns: raw.garageSpawns !== false };
}

function maxH(data: MapData, f: Frame, x0: number, z0: number, x1: number, z1: number): number
{
	let m = -1e9;
	for (let x = x0; x <= x1 + 0.01; x += Math.max(0.5, (x1 - x0) / 12))
		for (let z = z0; z <= z1 + 0.01; z += Math.max(0.5, (z1 - z0) / 12))
		{
			const p = f.p(x, 0, z);
			const h = data.heightAt(p[0], p[2]);
			if (h > m) m = h;
		}
	return m;
}

function minH(data: MapData, f: Frame, x0: number, z0: number, x1: number, z1: number): number
{
	let m = 1e9;
	for (let x = x0; x <= x1 + 0.01; x += Math.max(0.5, (x1 - x0) / 12))
		for (let z = z0; z <= z1 + 0.01; z += Math.max(0.5, (z1 - z0) / 12))
		{
			const p = f.p(x, 0, z);
			const h = data.heightAt(p[0], p[2]);
			if (h < m) m = h;
		}
	return m;
}

/** Police layout numbers (needs the ORIGINAL terrain). */
export function policeLayout(data: MapData, b: any): StationLayout
{
	const f = new Frame(b.x, 0, b.z, b.rot || 0);
	const w = b.w, d = b.d;
	const mx0 = -w / 2, mx1 = mx0 + Math.min(PD_MAIN_W, w), mz0 = -d / 2, mz1 = d / 2;
	const gY = b.groundY !== undefined ? b.groundY : b.baseY + 0.8;
	const P = maxH(data, f, mx0, mz1, mx1, mz1 + PD_YARD) + 0.06;
	const Lv = Math.max(
		maxH(data, f, mx1, mz0 - PD_YARD, mx1 + PD_LOT_W, mz1 + PD_YARD),
		maxH(data, f, mx0, mz0 - PD_YARD, mx1, mz0),
		maxH(data, f, mx1 - 8, mz1 + PD_YARD, mx1 + 18, mz1 + PD_YARD + 9)) + 0.06;
	const roofY = b.baseY + b.h;
	const F0 = Math.min(roofY - 11, Math.max(gY, P, Lv - 0.4) + 0.9);
	const GY = Math.min(F0 - 4.8, Lv - 3.7);
	return {
		dept: 'police', F0: F0, roofY: roofY, GY: GY, P: P, Lv: Lv, garage: false,
		gx0: mx0 + 8, gx1: mx1 + 8.8, gz0: mz0 + 0.7, gz1: mz1 - 0.7,
		rx0: mx1 + 1.0, rx1: mx1 + 8.5, rzTop: mz1 + PD_RAMP_TOP, rzBot: PD_RAMP_BOTTOM,
	};
}

/** Drive surface height (garage floor or ramp) at local (x, z), or NaN outside the garage + ramp. */
function driveSurface(L: StationLayout, x: number, z: number): number
{
	const inRamp = x >= L.rx0 - 0.3 && x <= L.rx1 + 0.3 && z >= L.rzBot && z <= L.rzTop;
	const inGarage = x >= L.gx0 - 0.3 && x <= L.gx1 + 0.3 && z >= L.gz0 - 0.3 && z <= L.gz1 + 0.3;
	let s = NaN;
	if (inGarage) s = L.GY;
	if (inRamp)
	{
		const t = (z - L.rzBot) / (L.rzTop - L.rzBot);
		const r = L.GY + (L.Lv - L.GY) * t;
		s = isNaN(s) ? r : Math.min(s, r);
	}
	return s;
}

/**
 * RealismWorldBuilder hook, right after assignClubs(data) (before the terrain is built):
 * marks the station buildings (b.rrStation) and plans the terrain pit under the police garage
 * and its ramp (applied by policeTerrainPit around the terrain mesh / collider builds).
 */
export function preparePoliceStations(data: MapData): void
{
	const d: any = data;
	if (d.rrStationPit) return;
	const st = settings(null);
	d.rrStationPit = [];
	if (!st.enabled) return;
	const saves: PitSave[] = [];
	for (let bi = 0; bi < data.buildings.length; bi++)
	{
		const b: any = data.buildings[bi];
		if ((b.custom !== 'police' && b.custom !== 'sheriff') || b.role !== 'station') continue;
		// only the footprints this layout was designed for (data v14: police 50 x 44, sheriff 40 x 26)
		if (b.custom === 'police' && !(b.w >= 48 && b.w <= 54 && b.d >= 42 && b.d <= 46 && b.h >= 13)) continue;
		if (b.custom === 'sheriff' && !(b.w >= 36 && b.w <= 44 && b.d >= 24 && b.d <= 30)) continue;
		b.rrStation = true;
		if (b.custom !== 'police') continue;
		const L = policeLayout(data, b);
		b.rrLayout = L;
		// a garage only on a sensible site (flat enough, numbers in range)
		if (!(L.Lv - L.GY > 2.8 && L.Lv - L.GY < 9 && L.F0 - L.GY > 4.2)) continue;
		const f = new Frame(b.x, 0, b.z, b.rot || 0);
		const co = Math.cos(b.rot || 0), si = Math.sin(b.rot || 0);
		// world bounding box of garage + ramp, expanded by one cell
		const pts = [[L.gx0, L.gz0], [L.gx1, L.gz0], [L.gx1, L.gz1], [L.gx0, L.gz1], [L.rx0, L.rzTop], [L.rx1, L.rzTop]];
		let wx0 = 1e9, wx1 = -1e9, wz0 = 1e9, wz1 = -1e9;
		for (let i = 0; i < pts.length; i++)
		{
			const p = f.p(pts[i][0], 0, pts[i][1]);
			wx0 = Math.min(wx0, p[0]); wx1 = Math.max(wx1, p[0]); wz0 = Math.min(wz0, p[2]); wz1 = Math.max(wz1, p[2]);
		}
		const gx0 = Math.max(0, Math.floor((wx0 - CELL + HALF) / CELL)), gx1 = Math.min(VERTS - 1, Math.ceil((wx1 + CELL + HALF) / CELL));
		const gz0 = Math.max(0, Math.floor((wz0 - CELL + HALF) / CELL)), gz1 = Math.min(VERTS - 1, Math.ceil((wz1 + CELL + HALF) / CELL));
		for (let gz = gz0; gz <= gz1; gz++)
			for (let gx = gx0; gx <= gx1; gx++)
			{
				const vx = -HALF + gx * CELL, vz = -HALF + gz * CELL;
				// lowest drive surface within the four cells around this vertex
				let lo = 1e9;
				for (let sx = -CELL; sx <= CELL + 0.01; sx += 1)
					for (let sz = -CELL; sz <= CELL + 0.01; sz += 1)
					{
						const dx = vx + sx - b.x, dz = vz + sz - b.z;
						const lx = dx * co - dz * si, lz = dx * si + dz * co;
						const s = driveSurface(L, lx, lz);
						if (!isNaN(s) && s < lo) lo = s;
					}
				if (lo > 1e8) continue;
				const i = gz * VERTS + gx;
				const h0 = data.heights[i];
				const h1 = Math.min(h0, lo - 0.35);
				if (h1 < h0 - 0.001) saves.push({ i: i, h0: h0, h1: h1 });
			}
		L.garage = true;
	}
	d.rrStationPit = saves;
	if (saves.length) console.log('[Realism] police garage: terrain pit at ' + saves.length + ' grid points');
}

/**
 * Lowers (on = true) or restores (on = false) the terrain grid under the police garage + ramp.
 * RealismWorldBuilder wraps buildTerrain() and buildTerrainCollider() with it, so the terrain mesh
 * and the cannon heightfield have the pit while heightAt() (roads, props, NPCs) keeps street level.
 */
export function policeTerrainPit(data: MapData, on: boolean): void
{
	const saves: PitSave[] = ((data as any).rrStationPit || []);
	for (let k = 0; k < saves.length; k++) data.heights[saves[k].i] = on ? saves[k].h1 : saves[k].h0;
}

// ------------------------------------------------------------------------------------- builder

interface DoorDef { u: number; w?: number; h?: number; v0?: number; open?: boolean; into?: string; locked?: boolean; leo?: boolean; label?: string; name?: string; color?: number[]; }
interface Rect { x0: number; z0: number; x1: number; z1: number; }

function rectMinus(r: Rect, h: Rect | null): Rect[]
{
	if (!h || h.x1 <= r.x0 || h.x0 >= r.x1 || h.z1 <= r.z0 || h.z0 >= r.z1) return [r];
	const hx0 = Math.max(r.x0, h.x0), hx1 = Math.min(r.x1, h.x1), hz0 = Math.max(r.z0, h.z0), hz1 = Math.min(r.z1, h.z1);
	const out: Rect[] = [];
	if (hz0 > r.z0 + 0.01) out.push({ x0: r.x0, z0: r.z0, x1: r.x1, z1: hz0 });
	if (hz1 < r.z1 - 0.01) out.push({ x0: r.x0, z0: hz1, x1: r.x1, z1: r.z1 });
	if (hx0 > r.x0 + 0.01) out.push({ x0: r.x0, z0: hz0, x1: hx0, z1: hz1 });
	if (hx1 < r.x1 - 0.01) out.push({ x0: hx1, z0: hz0, x1: r.x1, z1: hz1 });
	return out;
}

export class StationBuilder
{
	public stats = { stations: 0, tris: 0, drawCalls: 0, shellShapes: 0, floorShapes: 0, doors: 0, lightSpots: 0, garageSpots: 0 };
	private ctx: RealismCtx;
	private S = new AccumSet();
	private st: Station = null;
	private F: Frame[] = [];
	private shell = new ShapeList();
	private bodyMat = new CANNON.Material('stationMat');
	private signAcc: GeoAccum = null;
	public stations: Station[] = [];

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.bodyMat.friction = 0.3;
		this.ensureMaterials();
	}

	private ensureMaterials(): void
	{
		const mats: any = this.ctx.mats;
		if (!mats.stationGlow)
		{
			const m = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors });
			m.name = 'stationGlow';
			mats.stationGlow = m;
		}
		if (!mats.glassPane)
		{
			const m = new THREE.MeshPhongMaterial({ vertexColors: THREE.VertexColors, transparent: true, opacity: 0.32, shininess: 90, specular: 0x999999, side: THREE.FrontSide, depthWrite: false });
			const w: any = this.ctx.world;
			if (w.sky && w.sky.csm) w.sky.csm.setupMaterial(m);
			mats.glassPane = m;
		}
	}

	public build(): Station[]
	{
		const data = this.ctx.data;
		const lights0 = this.ctx.lightSpots.length;
		for (let bi = 0; bi < data.buildings.length; bi++)
		{
			const b: any = data.buildings[bi];
			if (!b.rrStation) continue;
			try
			{
				if (b.custom === 'police') this.buildPolice(bi, b);
				else if (b.custom === 'sheriff') this.buildSheriff(bi, b);
			}
			catch (e) { console.warn('[Realism] station failed', b.custom, e); this.S = new AccumSet(); this.shell = new ShapeList(); }
		}
		this.stats.lightSpots = this.ctx.lightSpots.length - lights0;
		console.log('[Realism] stations', this.stations.map((s) => s.dept).join(', '), this.stats);
		return this.stations;
	}

	// ----------------------------------------------------------------------------- small helpers

	private B(mat: string): GeoAccum { return this.S.get(mat + '|building'); }
	private L(k: number, mat: string): GeoAccum { return this.S.get(mat + '|F' + k); }
	private clear(k: number): number { return this.st.Y[k + 1] - this.st.Y[k] - SLAB; }
	private wp(k: number, x: number, y: number, z: number): any { const p = this.F[k].p(x, y, z); return { x: p[0], y: p[1], z: p[2], rot: this.st.f.rot }; }
	private light(k: number, x: number, z: number, color: number, range: number, night: boolean, yOff?: number): void
	{
		const y = k >= 0 ? this.st.Y[k] + (yOff !== undefined ? yOff : this.clear(k) - 0.2) : (yOff || 0);
		const p = this.st.f.p(x, y, z);
		this.ctx.lightSpots.push({ x: p[0], y: p[1], z: p[2], color: color, range: range, night: night });
	}

	private addDoor(spec: any, name?: string): number
	{
		const ds: any = this.ctx.doors;
		if (!ds) return -1;
		const i = ds.add(spec);
		if (i >= 0) { this.stats.doors++; if (name) this.st.doors[name] = i; }
		return i;
	}

	/** Partition wall on level k (same conventions as ClubShellBuilder.wall). */
	private wall(k: number, axis: string, c: number, a0: number, a1: number, colA: number[], colB: number[], doors?: DoorDef[], t?: number, h?: number, mat?: string): number[]
	{
		const th = t || PT;
		const F = this.F[k];
		const H = h || this.clear(k);
		const A = this.L(k, mat || 'plain');
		let fr: Frame, colPos: number[], colNeg: number[];
		if (axis === 'x') { fr = F.sub(0, 0, c, 0); colPos = colA; colNeg = colB; }
		else { fr = F.sub(c, 0, 0, -Math.PI / 2); colPos = colB; colNeg = colA; }
		const ds = doors || [];
		const ops: Opening[] = [];
		for (let i = 0; i < ds.length; i++)
		{
			const dw = ds[i].w || 0.95, dh = ds[i].h || DOOR_H;
			const v0 = ds[i].v0 || 0;
			ops.push({ u0: ds[i].u - dw / 2, u1: ds[i].u + dw / 2, v0: v0, v1: Math.min(v0 + dh, H - 0.05) });
		}
		// [K] faces run JOINT into the walls / floor / ceiling they butt against (sealed joints); colliders keep true extents
		wallBand(A, fr, a0 - JOINT, a1 + JOINT, -0.005, H + JOINT, ops, th / 2, 1, colPos);
		wallBand(A, fr, a0 - JOINT, a1 + JOINT, -0.005, H + JOINT, ops, -th / 2, -1, colNeg);
		for (let i = 0; i < ops.length; i++) wallJambs(A, fr, ops[i], -th / 2, th / 2, mul(colA, 0.7), ops[i].v0 > 0);
		box(A, fr, a0, H - 0.02, -th / 2 - 0.004, a1, H, th / 2 + 0.004, CEIL, 'b');   // [K] trim 4 mm proud (it was coplanar with the wall faces)
		(this.st.a._walls || (this.st.a._walls = [])).push([k, axis, c, a0, a1]);
		const pieces = wallPieces(a1 - a0, H, ops.map((o) => ({ u0: o.u0 - a0, u1: o.u1 - a0, v0: o.v0, v1: o.v1 })));
		for (let i = 0; i < pieces.length; i++)
		{
			const p = pieces[i];
			this.st.shapes[k].box(fr, a0 + (p.u0 + p.u1) / 2, (p.v0 + p.v1) / 2, 0, (p.u1 - p.u0) / 2, (p.v1 - p.v0) / 2, th / 2);
		}
		const out: number[] = [];
		for (let i = 0; i < ds.length; i++)
		{
			const d = ds[i], o = ops[i];
			if (d.open) { out.push(-1); continue; }
			const into = d.into === 'A' ? 'A' : 'B';
			const sign = axis === 'x' ? (into === 'A' ? -1 : 1) : (into === 'A' ? 1 : -1);
			const hp = fr.p(o.u0, 0, 0);
			out.push(this.addDoor({
				kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: fr.rot, width: o.u1 - o.u0, height: o.v1, thickness: 0.05,
				color: d.color || [0.32, 0.36, 0.42], locked: !!d.locked, openAngle: sign * Math.PI / 2,
				group: 'station:' + this.st.dept, interior: true, label: d.label || 'Door', lawEnforcementOnly: !!d.leo,
			}, d.name));
		}
		return out;
	}

	/** Glazed partition (offices, front desk screen, one-way mirror) between y0 and y1 on level k. */
	private glass(k: number, axis: string, c: number, a0: number, a1: number, y0: number, y1: number, mirrorSide?: number): void
	{
		const F = this.F[k];
		const fr = axis === 'x' ? F.sub(0, 0, c, 0) : F.sub(c, 0, 0, -Math.PI / 2);
		const G = this.L(k, 'glassPane'), M = this.L(k, 'shiny'), P = this.L(k, 'plain');
		// mirrorSide: +1 / -1 = which side (in wall frame) sees a mirror; the other side looks through
		if (mirrorSide)
		{
			const z = 0.02 * mirrorSide;
			const pts = mirrorSide > 0
				? [fr.p(a0, y0, z), fr.p(a1, y0, z), fr.p(a1, y1, z), fr.p(a0, y1, z)]
				: [fr.p(a1, y0, z), fr.p(a0, y0, z), fr.p(a0, y1, z), fr.p(a1, y1, z)];
			M.face(pts, fr.n(0, 0, mirrorSide), Z4, [0.55, 0.6, 0.64]);
			const back = mirrorSide > 0
				? [fr.p(a1, y0, -0.01), fr.p(a0, y0, -0.01), fr.p(a0, y1, -0.01), fr.p(a1, y1, -0.01)]
				: [fr.p(a0, y0, 0.01), fr.p(a1, y0, 0.01), fr.p(a1, y1, 0.01), fr.p(a0, y1, 0.01)];
			G.face(back, fr.n(0, 0, -mirrorSide), Z4, [0.2, 0.22, 0.25]);
		}
		else
		{
			G.face([fr.p(a0, y0, 0.01), fr.p(a1, y0, 0.01), fr.p(a1, y1, 0.01), fr.p(a0, y1, 0.01)], fr.n(0, 0, 1), Z4, GLASS_C);
			G.face([fr.p(a1, y0, -0.01), fr.p(a0, y0, -0.01), fr.p(a0, y1, -0.01), fr.p(a1, y1, -0.01)], fr.n(0, 0, -1), Z4, GLASS_C);
		}
		box(P, fr, a0 - 0.04, y0 - 0.05, -0.05, a1 + 0.04, y0 + 0.012, 0.05, FRAME_C);   // [K] rails stand 12 mm proud of the counter / header
		box(P, fr, a0 - 0.04, y1 - 0.012, -0.05, a1 + 0.04, y1 + 0.05, 0.05, FRAME_C);
		const n = Math.max(1, Math.round((a1 - a0) / 1.6));
		for (let i = 0; i <= n; i++) { const u = a0 + (a1 - a0) * i / n; box(P, fr, u - 0.03, y0, -0.04, u + 0.03, y1, 0.04, FRAME_C); }
		this.st.shapes[k].box(fr, (a0 + a1) / 2, (y0 + y1) / 2, 0, (a1 - a0) / 2, (y1 - y0) / 2, 0.05);
	}

	/** Solid furniture box on level k (local coords) with a collider. */
	private solid(k: number, mat: string, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: number[], collide?: boolean): void
	{
		box(this.L(k, mat), this.F[k], x0, y0, z0, x1, y1, z1, col);
		if (collide !== false && y1 - y0 > 0.25) this.st.shapes[k].mm(this.F[k], x0, y0, z0, x1, y1, z1);
	}

	private floorPatch(k: number, x0: number, z0: number, x1: number, z1: number, col: number[]): void
	{
		flatRect(this.L(k, 'floor'), this.F[k], x0, z0, x1, z1, 0.012, true, col, 0.5);
	}

	// ----------------------------------------------------------------------------- furniture

	/** Desk + chair + computer facing local +z (rot turns it) at (x, z). */
	private desk(k: number, x: number, z: number, rot: number, monitors?: number): void
	{
		const f = this.F[k].sub(x, 0, z, rot), A = this.L(k, 'plain'), G = this.L(k, 'stationGlow');
		box(A, f, -0.8, 0.72, -0.4, 0.8, 0.76, 0.4, WOOD);
		box(A, f, -0.78, 0, -0.38, -0.7, 0.72, 0.38, STEEL_D);
		box(A, f, 0.3, 0, -0.38, 0.78, 0.72, 0.36, STEEL_D);
		const n = monitors || 1;
		for (let i = 0; i < n; i++)
		{
			const mx = n === 1 ? 0 : (i - (n - 1) / 2) * 0.56;
			box(A, f, mx - 0.26, 0.86, -0.3, mx + 0.26, 1.18, -0.26, BLACK);
			box(A, f, mx - 0.03, 0.76, -0.3, mx + 0.03, 0.86, -0.27, BLACK);
			box(G, f, mx - 0.23, 0.89, -0.259, mx + 0.23, 1.15, -0.255, SCREEN);
		}
		box(A, f, -0.24, 0.76, -0.1, 0.18, 0.78, 0.06, DARK);
		// chair
		box(A, f, -0.24, 0.44, 0.45, 0.24, 0.5, 0.9, LEATHER);
		box(A, f, -0.24, 0.5, 0.86, 0.24, 1.0, 0.92, LEATHER);
		box(A, f, -0.03, 0, 0.64, 0.03, 0.44, 0.7, STEEL_D);
		stationDeskSeat(this.ctx, f);   // [M]
		const p = f.p(0, 0, 0);
		const sh = this.st.shapes[k];
		sh.box(new Frame(p[0], p[1], p[2], f.rot), 0, 0.38, 0, 0.8, 0.38, 0.4);
	}

	private lockers(k: number, x0: number, z: number, n: number, rot: number, col: number[]): void
	{
		const f = this.F[k].sub(x0, 0, z, rot), A = this.L(k, 'metal');
		for (let i = 0; i < n; i++)
		{
			const x = i * 0.5;
			box(A, f, x + 0.01, 0.1, -0.5, x + 0.49, 1.95, 0, col, '', 0.5);
			box(this.L(k, 'plain'), f, x + 0.38, 1.0, 0.0, x + 0.42, 1.12, 0.02, STEEL);
			box(this.L(k, 'plain'), f, x + 0.12, 1.6, 0.0, x + 0.38, 1.66, 0.01, DARK);
		}
		box(this.L(k, 'plain'), f, 0, 0, -0.5, n * 0.5, 0.1, 0, DARK);
		const p = f.p(n * 0.25, 0, -0.25);
		this.st.shapes[k].box(new Frame(p[0], p[1], p[2], f.rot), 0, 1.0, 0, n * 0.25, 1.0, 0.25);
	}

	private bench(k: number, x0: number, z0: number, x1: number, z1: number, col: number[]): void
	{
		this.solid(k, 'plain', x0, 0.42, z0, x1, 0.47, z1, col, false);
		box(this.L(k, 'plain'), this.F[k], x0 + 0.05, 0, z0 + 0.05, x1 - 0.05, 0.42, z1 - 0.05, STEEL_D);
		this.st.shapes[k].mm(this.F[k], x0, 0, z0, x1, 0.47, z1);
		stationBench(this.ctx, this.F[k], x0, z0, x1, z1);   // [M]
	}

	private shelves(k: number, x0: number, z0: number, x1: number, z1: number, rnd: () => number): void
	{
		const A = this.L(k, 'metal'), f = this.F[k];
		box(A, f, x0, 0, z0, x0 + 0.05, 2.2, z1, STEEL_D, '', 0.5);
		box(A, f, x1 - 0.05, 0, z0, x1, 2.2, z1, STEEL_D, '', 0.5);
		const along = x1 - x0 > z1 - z0;
		for (let s = 0; s < 5; s++)
		{
			const y = 0.15 + s * 0.48;
			box(A, f, x0 + 0.05, y, z0, x1 - 0.05, y + 0.03, z1, STEEL, '', 0.5);   // [K] between the side panels (was coplanar with them)
			// boxes on the shelf
			const len = along ? x1 - x0 : z1 - z0;
			let u = 0.08;
			while (u < len - 0.4)
			{
				const bw = 0.3 + rnd() * 0.35, bh = 0.18 + rnd() * 0.22;
				const c = rnd() < 0.5 ? TAN : (rnd() < 0.5 ? TAN_D : WHITE);
				if (along) box(this.L(k, 'plain'), f, x0 + u, y + 0.03, z0 + 0.04, x0 + u + bw, y + 0.03 + bh, z1 - 0.04, c);
				else box(this.L(k, 'plain'), f, x0 + 0.04, y + 0.03, z0 + u, x1 - 0.04, y + 0.03 + bh, z0 + u + bw, c);
				u += bw + 0.06 + rnd() * 0.2;
			}
		}
		this.st.shapes[k].mm(f, x0, 0, z0, x1, 2.2, z1);
	}

	private table(k: number, x0: number, z0: number, x1: number, z1: number, col: number[], chairs: boolean): void
	{
		const A = this.L(k, 'plain'), f = this.F[k];
		box(A, f, x0, 0.72, z0, x1, 0.77, z1, col);
		box(A, f, (x0 + x1) / 2 - 0.1, 0, z0 + 0.2, (x0 + x1) / 2 + 0.1, 0.72, z1 - 0.2, STEEL_D);
		this.st.shapes[k].mm(f, x0, 0, z0, x1, 0.77, z1);
		if (!chairs) return;
		stationTableChairs(this.ctx, f, x0, z0, x1, z1);   // [M]
		const along = x1 - x0 >= z1 - z0;
		const len = along ? x1 - x0 : z1 - z0;
		const n = Math.max(1, Math.floor(len / 0.8));
		for (let i = 0; i < n; i++)
		{
			const u = (i + 0.5) * len / n;
			if (along)
			{
				box(A, f, x0 + u - 0.22, 0.44, z0 - 0.62, x0 + u + 0.22, 0.49, z0 - 0.18, LEATHER);
				box(A, f, x0 + u - 0.22, 0.49, z0 - 0.66, x0 + u + 0.22, 0.95, z0 - 0.6, LEATHER);
				box(A, f, x0 + u - 0.22, 0.44, z1 + 0.18, x0 + u + 0.22, 0.49, z1 + 0.62, LEATHER);
				box(A, f, x0 + u - 0.22, 0.49, z1 + 0.6, x0 + u + 0.22, 0.95, z1 + 0.66, LEATHER);
			}
			else
			{
				box(A, f, x0 - 0.62, 0.44, z0 + u - 0.22, x0 - 0.18, 0.49, z0 + u + 0.22, LEATHER);
				box(A, f, x1 + 0.18, 0.44, z0 + u - 0.22, x1 + 0.62, 0.49, z0 + u + 0.22, LEATHER);
			}
		}
	}

	private board(k: number, axis: string, c: number, a0: number, a1: number, facing: number, col: number[], glow?: boolean): void
	{
		const F = this.F[k];
		const fr = axis === 'x' ? F.sub(0, 0, c, 0) : F.sub(c, 0, 0, -Math.PI / 2);
		const z = (PT / 2 + 0.03) * facing;
		const acc = glow ? this.L(k, 'stationGlow') : this.L(k, 'plain');
		const y0 = 1.0, y1 = 2.1;
		const pts = facing > 0
			? [fr.p(a0, y0, z), fr.p(a1, y0, z), fr.p(a1, y1, z), fr.p(a0, y1, z)]
			: [fr.p(a1, y0, z), fr.p(a0, y0, z), fr.p(a0, y1, z), fr.p(a1, y1, z)];
		acc.face(pts, fr.n(0, 0, facing), Z4, col);
	}

	private toilet(k: number, x: number, z: number, rot: number): void
	{
		const f = this.F[k].sub(x, 0, z, rot), A = this.L(k, 'shiny');
		box(A, f, -0.2, 0, -0.3, 0.2, 0.42, 0.2, STEEL);
		box(A, f, -0.22, 0.42, -0.3, 0.22, 0.75, -0.18, STEEL);
		stationToilet(this.ctx, f);   // [M]
		box(this.L(k, 'shiny'), f, 0.5, 0.7, -0.3, 0.9, 0.86, 0.0, STEEL);
	}

	/** Cell bars along a wall line (axis like wall()), from a0 to a1, with a gap (door) [g0, g1]. */
	private bars(k: number, axis: string, c: number, a0: number, a1: number, g0: number, g1: number): void
	{
		const F = this.F[k];
		const fr = axis === 'x' ? F.sub(0, 0, c, 0) : F.sub(c, 0, 0, -Math.PI / 2);
		const A = this.L(k, 'shiny'), H = Math.min(2.9, this.clear(k));
		box(A, fr, a0, H - 0.12, -0.06, a1, H, 0.06, STEEL_D);
		box(A, fr, a0, 0, -0.06, a1, 0.08, 0.06, STEEL_D);
		box(A, fr, a0, 1.1, -0.04, g0, 1.16, 0.04, STEEL_D);
		box(A, fr, g1, 1.1, -0.04, a1, 1.16, 0.04, STEEL_D);
		for (let u = a0 + 0.06; u < a1; u += 0.16)
		{
			if (u > g0 - 0.02 && u < g1 + 0.02) continue;
			box(A, fr, u - 0.018, 0.08, -0.018, u + 0.018, H - 0.12, 0.018, STEEL);
		}
		box(this.L(k, 'shiny'), fr, g0, DOOR_H, -0.05, g1, H, 0.05, STEEL_D);
		const s = this.st.shapes[k];
		if (g0 > a0) s.box(fr, (a0 + g0) / 2, H / 2, 0, (g0 - a0) / 2, H / 2, 0.06);
		if (g1 < a1) s.box(fr, (g1 + a1) / 2, H / 2, 0, (a1 - g1) / 2, H / 2, 0.06);
		s.box(fr, (g0 + g1) / 2, (DOOR_H + H) / 2, 0, (g1 - g0) / 2, (H - DOOR_H) / 2, 0.06);
	}

	/** Barred cell door (locked, law enforcement only) in the bars gap. */
	private cellDoor(k: number, axis: string, c: number, g0: number, g1: number, into: number, name: string): number
	{
		const F = this.F[k];
		const fr = axis === 'x' ? F.sub(0, 0, c, 0) : F.sub(c, 0, 0, -Math.PI / 2);
		const hp = fr.p(g0, 0, 0);
		return this.addDoor({
			kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: fr.rot, width: g1 - g0, height: DOOR_H, thickness: 0.04,
			color: STEEL, locked: true, openAngle: into * Math.PI / 2, group: 'station:' + this.st.dept, interior: true,
			label: 'Cell door', lawEnforcementOnly: true,
		}, name);
	}

	// ----------------------------------------------------------------------------- skeleton

	private begin(bi: number, b: any, dept: string, name: string, L: StationLayout, Y: number[], ground: number, mainW: number): Station
	{
		const ctx = this.ctx;
		const f = new Frame(b.x, 0, b.z, b.rot || 0);
		const mx0 = -b.w / 2, mx1 = mx0 + mainW, mz0 = -b.d / 2, mz1 = b.d / 2;
		const levels = Y.length - 1;
		const groups: THREE.Group[] = [], shapes: ShapeList[] = [];
		for (let k = 0; k < levels; k++)
		{
			const g = new THREE.Group();
			g.name = 'station:' + dept + ':level' + k;
			g.visible = false;
			ctx.world.graphicsWorld.add(g);
			groups.push(g);
			shapes.push(new ShapeList());
		}
		this.F = [];
		for (let k = 0; k <= levels; k++) this.F.push(new Frame(b.x, Y[k], b.z, b.rot || 0));
		this.shell = new ShapeList();
		this.S = new AccumSet();
		this.signAcc = new GeoAccum();
		this.st = {
			dept: dept, name: name, bi: bi, b: b, f: f, L: L,
			mx0: mx0, mx1: mx1, mz0: mz0, mz1: mz1, ix0: mx0 + T, ix1: mx1 - T, iz0: mz0 + T, iz1: mz1 - T,
			Y: Y, ground: ground, levels: levels, groups: groups, shapes: shapes, bodies: [], bodyOn: [], shellBody: null,
			doors: {}, a: { cells: [], parking: [], impound: [], desks: [] }, visible: [],
		};
		return this.st;
	}

	private finish(signText: string[], signColor: string): void
	{
		const ctx = this.ctx, st = this.st;
		// signs
		if (!this.signAcc.empty)
		{
			const tex = stationSignTexture(signText, signColor);
			const sm = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.05 });
			const mesh = addMesh(ctx, this.signAcc.toGeometry(), sm, false, false, 'building');
			mesh.name = 'stationSign:' + st.dept;
		}
		// meshes
		const r = Math.sqrt(st.b.w * st.b.w + st.b.d * st.b.d) / 2 + 30;
		const center = new THREE.Vector3(st.b.x, st.Y[st.ground], st.b.z);
		for (let i = 0; i < this.S.keys.length; i++)
		{
			const key = this.S.keys[i];
			const a = this.S.get(key);
			if (a.empty) continue;
			const parts = key.split('|');
			const mat = ctx.mats[parts[0]];
			if (!mat) continue;
			this.stats.tris += a.idx.length / 3;
			this.stats.drawCalls++;
			if (parts[1] === 'building') addMesh(ctx, a.toGeometry(), mat, false, true, 'building');
			else
			{
				const k = parseInt(parts[1].substring(1), 10);
				const mesh = addMesh(ctx, a.toGeometry(), mat, false, true);
				st.groups[k].add(mesh);
			}
		}
		void center; void r;
		this.S = new AccumSet();
		// bodies
		st.shellBody = this.shell.body(st.b.x, st.b.z, this.bodyMat);
		ctx.world.physicsWorld.addBody(st.shellBody);
		this.stats.shellShapes += this.shell.list.length;
		for (let k = 0; k < st.levels; k++)
		{
			st.bodies.push(st.shapes[k].body(st.b.x, st.b.z, this.bodyMat));
			st.bodyOn.push(false);
			st.visible.push(false);
			this.stats.floorShapes += st.shapes[k].list.length;
		}
		this.stations.push(st);
		this.stats.stations++;
	}

	/** Floor slabs (top face = floor, bottom = ceiling of the level below) for levels from..levels (roof last). */
	private slabs(from: number, rect: Rect, hole: Rect, roofHole: Rect, floorCol: (k: number) => number[], skipFirstFloor?: boolean): void
	{
		const st = this.st, f = st.f;
		for (let k = from; k <= st.levels; k++)
		{
			if (k === from && skipFirstFloor) continue;
			const y = st.Y[k];
			const isRoof = k === st.levels;
			const h = isRoof ? roofHole : (k > 0 ? hole : null);
			const pieces = rectMinus(rect, k === from && !isRoof ? null : h);
			for (let i = 0; i < pieces.length; i++)
			{
				const p = pieces[i];
				flatRect(this.B(isRoof ? 'plain' : 'floor'), f, p.x0, p.z0, p.x1, p.z1, y, true, isRoof ? [0.42, 0.42, 0.42] : floorCol(k), isRoof ? 0 : 0.5);
				if (k > from) flatRect(this.B('plain'), f, p.x0, p.z0, p.x1, p.z1, y - SLAB, false, CEIL);
				this.shell.mm(f, p.x0, y - SLAB, p.z0, p.x1, y, p.z1);
			}
			if (k > from && h)
			{
				// hole edges
				const A = this.B('plain');
				box(A, f, h.x0, y - SLAB, h.z0, h.x1, y, h.z0 + 0.001, CEIL, 'tbrlk');
				box(A, f, h.x0 - 0.001, y - SLAB, h.z0, h.x0, y, h.z1, CEIL, 'tbfkl');
				box(A, f, h.x1, y - SLAB, h.z0, h.x1 + 0.001, y, h.z1, CEIL, 'tbfkr');
			}
			// ceiling lights grid
			if (k > from && !isRoof)
			{
				const G = this.L(k - 1, 'stationGlow');
				for (let x = rect.x0 + 3; x < rect.x1 - 2; x += 6)
					for (let z = rect.z0 + 3; z < rect.z1 - 2; z += 6)
					{
						if (h && x > h.x0 - 1 && x < h.x1 + 1 && z > h.z0 - 1 && z < h.z1 + 1) continue;
						box(G, f, x - 0.6, y - SLAB - 0.03, z - 0.15, x + 0.6, y - SLAB, z + 0.15, [0.95, 0.97, 1.0], 't');
					}
			}
		}
	}

	/** Switchback stair core spanning levels lo..levels-1 (top flight ends at the roof bulkhead). */
	private core(sx0: number, zr: number, lo: number, toRoof: boolean): Rect
	{
		const st = this.st;
		const sx1 = sx0 + SW, xc = (sx0 + sx1) / 2;
		let maxH = 0;
		for (let k = lo; k < st.levels; k++) maxH = Math.max(maxH, st.Y[k + 1] - st.Y[k]);
		const run = clamp(maxH / 2 / 0.6, 3.0, 4.6);
		const zm = zr + LANDM, zf = zm + run, zS = zf + LANDF;
		const top = toRoof ? st.levels : st.levels - 1;
		for (let k = lo; k < top; k++)
		{
			const h = st.Y[k + 1] - st.Y[k];
			const F = this.F[k], A = this.L(k, 'plain'), s = st.shapes[k];
			const xA = sx0 + LANE / 2, xB = sx1 - LANE / 2;
			// flight A: zf (y 0) -> zm (y h/2), flight B: zm (h/2) -> zf (h)
			const ns = Math.max(8, Math.ceil(h / 2 / 0.18));
			const rise = h / 2 / ns, tr = run / ns;
			for (let i = 0; i < ns; i++)
			{
				const ya = rise * (i + 1), za = zf - tr * (i + 1);
				box(A, F, sx0, 0, za, sx0 + LANE, ya, za + tr, i % 2 ? [0.55, 0.55, 0.56] : [0.6, 0.6, 0.6], 'b');
				const yb = h / 2 + rise * (i + 1), zb = zm + tr * i;
				box(A, F, sx1 - LANE, h / 2 + rise * i - 0.25, zb, sx1, yb, zb + tr, i % 2 ? [0.55, 0.55, 0.56] : [0.6, 0.6, 0.6], '');
			}
			s.ramp(F, xA, LANE / 2, zf, 0, zm, h / 2);
			s.ramp(F, xB, LANE / 2, zm, h / 2, zf, h);
			// mid landing
			box(A, F, sx0, h / 2 - 0.25, zr, sx1, h / 2, zm, [0.55, 0.55, 0.56]);
			s.mm(F, sx0, h / 2 - 0.25, zr, sx1, h / 2, zm);
			// centre wall + rail
			box(A, F, sx0 + LANE, 0, zm, sx0 + LANE + CWALL, h - 0.05, zf, WALL_W);
			s.mm(F, sx0 + LANE, 0, zm, sx0 + LANE + CWALL, h - 0.05, zf);
			// side walls (full level height)
			box(A, F, sx0 - PT, 0, zr, sx0, h - SLAB, zS, WALL_G);
			box(A, F, sx1, 0, zr, sx1 + PT, h - SLAB, zS, WALL_G);
			s.mm(F, sx0 - PT, 0, zr, sx0, h - SLAB, zS);
			s.mm(F, sx1, 0, zr, sx1 + PT, h - SLAB, zS);
			this.light(k, xc, zr + 0.8, 0xf2f4ff, 6, false, h / 2 + 2.2);
		}
		// front wall with a door on every level (and the roof bulkhead)
		for (let k = lo; k <= top; k++)
		{
			const isRoof = k === st.levels;
			if (isRoof)
			{
				// bulkhead on the roof
				const F = this.F[k], A = this.B('plain'), hB = 3.0;
				box(A, F, sx0 - PT, 0, zr, sx0, hB, zS, STONE);
				box(A, F, sx1, 0, zr, sx1 + PT, hB, zS, STONE);
				box(A, F, sx0 - PT, hB, zr - 0.1, sx1 + PT, hB + 0.25, zS + PT + 0.1, STONE_D);
				const fr = F.sub(0, 0, zS + PT / 2, 0);
				const ops = [{ u0: xc - 0.55, u1: xc + 0.55, v0: 0, v1: DOOR_H }];
				wallBand(A, fr, sx0 - PT, sx1 + PT, 0, hB, ops, PT / 2, 1, STONE);
				wallBand(A, fr, sx0 - PT, sx1 + PT, 0, hB, ops, -PT / 2, -1, WALL_G);
				this.shell.mm(F, sx0 - PT, 0, zr, sx0, hB, zS);
				this.shell.mm(F, sx1, 0, zr, sx1 + PT, hB, zS);
				this.shell.mm(F, sx0 - PT, hB, zr, sx1 + PT, hB + 0.25, zS + PT);
				this.shell.mm(F, sx0 - PT, 0, zS, xc - 0.55, hB, zS + PT);
				this.shell.mm(F, xc + 0.55, 0, zS, sx1 + PT, hB, zS + PT);
				this.shell.mm(F, xc - 0.55, DOOR_H, zS, xc + 0.55, hB, zS + PT);
				const hp = fr.p(xc - 0.55, 0, 0);
				this.addDoor({ kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: fr.rot, width: 1.1, height: DOOR_H, thickness: 0.05, color: STEEL_D, locked: true, openAngle: -Math.PI / 2, group: 'station:' + st.dept, interior: false, label: 'Roof access', lawEnforcementOnly: true });
				continue;
			}
			this.wall(k, 'x', zS + PT / 2, sx0 - PT, sx1 + PT, WALL_G, WALL_G, [{ u: xc, w: 1.2, into: 'A', label: 'Stairs', open: true }]);
		}
		st.a.stairs = this.wp(st.ground, xc, 0, zS + 1.2);
		return { x0: sx0, z0: zr, x1: sx1, z1: zf };
	}

	// ----------------------------------------------------------------------------- facade

	/**
	 * Outer walls of the main block: stone outside, painted inside, window bands per level, doors.
	 * doors: { side 0 front / 1 right (+x) / 2 back / 3 left (-x), u (centre along the side), w, h, k, label, name, leo, double }
	 */
	private facade(yb: number, winLevels: number[], winW: number, step: number, doors: any[], tall: number): void
	{
		const st = this.st, f = st.f, Y = st.Y;
		const cx = (st.mx0 + st.mx1) / 2, cz = (st.mz0 + st.mz1) / 2;
		const W = st.mx1 - st.mx0, D = st.mz1 - st.mz0;
		const sides = [
			{ fr: f.sub(cx, 0, st.mz1, 0), len: W, toU: (x: number, z: number) => x - cx },
			{ fr: f.sub(st.mx1, 0, cz, Math.PI / 2), len: D, toU: (x: number, z: number) => -(z - cz) },
			{ fr: f.sub(cx, 0, st.mz0, Math.PI), len: W, toU: (x: number, z: number) => -(x - cx) },
			{ fr: f.sub(st.mx0, 0, cz, -Math.PI / 2), len: D, toU: (x: number, z: number) => z - cz },
		];
		const walls: any[] = st.a._walls || [];
		const top = st.Y[st.levels] + PARAPET;
		const A = this.B('plain'), G = this.B('glassPane');
		for (let si = 0; si < 4; si++)
		{
			const s = sides[si], fr = s.fr, half = s.len / 2;
			const ops: Opening[] = [];
			const doorOps: Opening[] = [];
			for (let i = 0; i < doors.length; i++)
			{
				const d = doors[i];
				if (d.side !== si) continue;
				const y0 = Y[d.k];
				const o = { u0: d.u - d.w / 2, u1: d.u + d.w / 2, v0: y0, v1: y0 + d.h };
				ops.push(o); doorOps.push(o);
			}
			// windows
			for (let li = 0; li < winLevels.length; li++)
			{
				const k = winLevels[li];
				const v0 = Y[k] + 0.95, v1 = Y[k] + Math.min(this.clear(k) - 0.5, k === st.ground ? tall : 2.6);
				const avoid: number[] = [];
				for (let w = 0; w < walls.length; w++)
				{
					const wl = walls[w];
					if (wl[0] !== k) continue;
					if (wl[1] === 'z')
					{
						if (si === 0 && wl[4] >= st.iz1 - 0.3) avoid.push(s.toU(wl[2], 0));
						if (si === 2 && wl[3] <= st.iz0 + 0.3) avoid.push(s.toU(wl[2], 0));
					}
					else
					{
						if (si === 3 && wl[3] <= st.ix0 + 0.3) avoid.push(s.toU(0, wl[2]));
						if (si === 1 && wl[4] >= st.ix1 - 0.3) avoid.push(s.toU(0, wl[2]));
					}
				}
				const n = Math.floor((s.len - 3) / step);
				for (let i = 0; i <= n; i++)
				{
					const u = -n * step / 2 + i * step;
					if (Math.abs(u) > half - 1.4) continue;
					let bad = false;
					for (let a = 0; a < avoid.length; a++) if (Math.abs(u - avoid[a]) < winW / 2 + 0.3) bad = true;
					for (let d = 0; d < doorOps.length; d++) if (u + winW / 2 > doorOps[d].u0 - 0.6 && u - winW / 2 < doorOps[d].u1 + 0.6 && v0 < doorOps[d].v1 + 0.5) bad = true;
					if (bad) continue;
					ops.push({ u0: u - winW / 2, u1: u + winW / 2, v0: v0, v1: v1 });
				}
			}
			// outer stone (rusticated base below the first floor), inner paint per level
			const baseTop = Y[st.ground + 1 <= st.levels ? st.ground + 1 : st.ground] - SLAB;
			wallBand(A, fr, -half, half, yb, baseTop, ops, 0, 1, STONE_D);
			wallBand(A, fr, -half, half, baseTop, top, ops, 0, 1, STONE);
			for (let k = st.ground; k < st.levels; k++)
				wallBand(A, fr, -half + T, half - T, Y[k], Y[k + 1] - SLAB, ops, -T, -1, k === st.ground ? WALL_B : WALL_W);
			wallBand(A, fr, -half, half, Y[st.levels], top, [], -T, -1, STONE_D);
			box(A, fr, -half, top, -T, half, top + 0.08, 0, STONE_L, 'b');
			// rustication joints on the base, belt courses, cornice
			for (let y = yb + 0.65; y < baseTop - 0.2; y += 0.6) box(A, fr, -half - 0.03, y, 0, half + 0.03, y + 0.05, 0.04, mul(STONE_D, 0.8), 'b');
			for (let k = st.ground + 1; k < st.levels; k++) box(A, fr, -half - 0.12, Y[k] - SLAB - 0.1, 0, half + 0.12, Y[k] + 0.05, 0.16, STONE_L);
			box(A, fr, -half - 0.35, Y[st.levels] - 0.55, 0, half + 0.35, Y[st.levels] - 0.25, 0.25, STONE_L);
			box(A, fr, -half - 0.5, Y[st.levels] - 0.25, 0, half + 0.5, Y[st.levels] + 0.1, 0.42, STONE_L);
			// openings: reveals, glass, frames, sills
			for (let i = 0; i < ops.length; i++)
			{
				const o = ops[i];
				const isDoor = doorOps.indexOf(o) >= 0;
				wallJambs(A, fr, o, -T, 0, STONE_L, !isDoor);
				if (isDoor) continue;
				G.face([fr.p(o.u0, o.v0, -T * 0.4), fr.p(o.u1, o.v0, -T * 0.4), fr.p(o.u1, o.v1, -T * 0.4), fr.p(o.u0, o.v1, -T * 0.4)], fr.n(0, 0, 1), Z4, GLASS_C);
				G.face([fr.p(o.u1, o.v0, -T * 0.42), fr.p(o.u0, o.v0, -T * 0.42), fr.p(o.u0, o.v1, -T * 0.42), fr.p(o.u1, o.v1, -T * 0.42)], fr.n(0, 0, -1), Z4, GLASS_C);
				const um = (o.u0 + o.u1) / 2, vm = o.v0 + (o.v1 - o.v0) * 0.62;
				box(A, fr, um - 0.035, o.v0, -T * 0.45, um + 0.035, o.v1, -T * 0.35, FRAME_C);
				box(A, fr, o.u0, vm - 0.035, -T * 0.45, o.u1, vm + 0.035, -T * 0.35, FRAME_C);
				box(A, fr, o.u0 - 0.12, o.v0 - 0.12, 0, o.u1 + 0.12, o.v0, 0.12, STONE_L);
				box(A, fr, o.u0 - 0.15, o.v1, 0, o.u1 + 0.15, o.v1 + 0.22, 0.1, STONE_L);
			}
			// colliders
			const pieces = wallPieces(s.len, top - yb, ops.map((o) => ({ u0: o.u0 + half, u1: o.u1 + half, v0: o.v0 - yb, v1: o.v1 - yb })));
			for (let i = 0; i < pieces.length; i++)
			{
				const p = pieces[i];
				this.shell.box(fr, -half + (p.u0 + p.u1) / 2, yb + (p.v0 + p.v1) / 2, -T / 2, (p.u1 - p.u0) / 2, (p.v1 - p.v0) / 2, T / 2);
			}
			// doors
			for (let i = 0; i < doors.length; i++)
			{
				const d = doors[i];
				if (d.side !== si) continue;
				const y0 = Y[d.k];
				const color = d.color || [0.1, 0.12, 0.14];
				if (d.double)
				{
					const hw = d.w / 2;
					const pa = fr.p(d.u - hw, y0, -T / 2), pb = fr.p(d.u + hw, y0, -T / 2);
					const a = this.addDoor({ kind: 'hinged', x: pa[0], y: pa[1], z: pa[2], rot: fr.rot, width: hw, height: d.h, thickness: 0.06, color: color, locked: !!d.locked, openAngle: Math.PI / 2, group: 'station:' + st.dept, interior: false, label: d.label, lawEnforcementOnly: !!d.leo }, d.name);
					const bb = this.addDoor({ kind: 'hinged', x: pb[0], y: pb[1], z: pb[2], rot: fr.rot + Math.PI, width: hw, height: d.h, thickness: 0.06, color: color, locked: !!d.locked, openAngle: -Math.PI / 2, group: 'station:' + st.dept, interior: false, label: d.label, lawEnforcementOnly: !!d.leo }, d.name ? d.name + 'B' : undefined);
					const ds: any = this.ctx.doors;
					if (a >= 0 && bb >= 0 && ds && ds.link) ds.link(a, bb);
				}
				else
				{
					const pa = fr.p(d.u - d.w / 2, y0, -T / 2);
					this.addDoor({ kind: d.kind || 'hinged', x: pa[0], y: pa[1], z: pa[2], rot: fr.rot, width: d.w, height: d.h, thickness: 0.06, color: color, locked: !!d.locked, openAngle: Math.PI / 2, group: 'station:' + st.dept, interior: false, label: d.label, lawEnforcementOnly: !!d.leo }, d.name);
				}
				// glass transom / canopy over the door
				box(A, fr, d.u - d.w / 2 - 0.3, y0 + d.h + 0.05, 0, d.u + d.w / 2 + 0.3, y0 + d.h + 0.3, 0.9, STONE_L);
			}
		}
		// parapet top colliders
		this.shell.mm(f, st.mx0, Y[st.levels], st.mz0, st.mx1, top, st.mz0 + T);
		void G;
	}

	/** Text panel (sign texture) on a facade: quad in frame fr at local z, centred at (cx, cy), facing +z. */
	private sign(fr: Frame, cx: number, cy: number, z: number, wd: number, hgt: number, v0: number, v1: number): void
	{
		const x0 = cx - wd / 2, x1 = cx + wd / 2;
		this.signAcc.face([fr.p(x0, cy - hgt / 2, z), fr.p(x1, cy - hgt / 2, z), fr.p(x1, cy + hgt / 2, z), fr.p(x0, cy + hgt / 2, z)], fr.n(0, 0, 1), [[0, v0], [1, v0], [1, v1], [0, v1]], [1, 1, 1]);
	}

	/** Flag pole with a flag (simple quads). */
	private flagPole(x: number, y: number, z: number, col: number[]): void
	{
		const f = this.st.f, A = this.B('shiny');
		cyl(A, f, x, y, z, 9, 0.07, 0.05, 6, STEEL, true);
		box(this.B('plain'), f, x + 0.05, y + 7.4, z - 0.01, x + 1.9, y + 8.6, z + 0.01, col);
		this.shell.box(f, x, y + 4.5, z, 0.08, 4.5, 0.08);
	}

	/** Paved slab (top at y) with an outer skirt down to the terrain; collider. */
	private pad(mat: string, x0: number, z0: number, x1: number, z1: number, y: number, col: number[], skirt: number): void
	{
		const f = this.st.f;
		box(this.B(mat), f, x0, y - skirt, z0, x1, y, z1, col, 'b', 0.25);
		this.shell.mm(f, x0, y - Math.min(skirt, 1.5), z0, x1, y, z1);
	}

	/** Parking stall lines for a car facing local `rot`, centre (x, z); pushes a spawn point. */
	private stall(k: number, x: number, z: number, rot: number, list: any[], col: number[], yAbs?: number): void
	{
		const st = this.st;
		const y = k >= 0 ? st.Y[k] : (yAbs || 0);
		const fr = (k >= 0 ? this.F[k] : st.f).sub(x, 0, z, rot);
		const A = k >= 0 ? this.L(k, 'plain') : this.B('plain');
		const yy = k >= 0 ? 0.015 : y + 0.015;
		flatRect(A, fr, -1.35, -2.6, -1.25, 2.6, yy, true, col);
		flatRect(A, fr, 1.25, -2.6, 1.35, 2.6, yy, true, col);
		const p = fr.p(0, k >= 0 ? 0 : y, 0);
		list.push({ x: p[0], y: p[1] + 0.6, z: p[2], rot: fr.rot });
	}

	// ============================================================================ POLICE

	private buildPolice(bi: number, b: any): void
	{
		const data = this.ctx.data;
		const pit: PitSave[] = (data as any).rrStationPit || [];
		const L: StationLayout = b.rrLayout || policeLayout(data, b);
		const garage = !!L.garage && pit.length > 0;
		L.garage = garage;
		const F0 = L.F0;
		let h1 = 5.0, h2 = 4.6;
		if (L.roofY - F0 - h1 - h2 < 3.6) { const hh = (L.roofY - F0) / 3; h1 = hh; h2 = hh; }
		const Y = garage ? [L.GY, F0, F0 + h1, F0 + h1 + h2, L.roofY] : [F0, F0 + h1, F0 + h1 + h2, L.roofY];
		const g = garage ? 1 : 0;
		const st = this.begin(bi, b, 'police', 'Mission Precinct', L, Y, g, Math.min(PD_MAIN_W, b.w));
		const f = st.f;
		const sh = st.mx0 + 25;                       // x shift when the lot is wider than 50 m
		const X = (v: number) => v + sh;
		const ix0 = st.ix0, ix1 = st.ix1, iz0 = st.iz0, iz1 = st.iz1;
		const rnd = seededRnd(b.x * 7 + b.z * 13);

		// ---------------------------------------------------------------- structure
		const sx0 = X(0.86);
		const hole = this.core(sx0, iz0, 0, true);
		const zS = hole.z1 + LANDF;
		const roofHole = hole;
		this.slabs(0, { x0: ix0, z0: iz0, x1: ix1, z1: iz1 }, hole, roofHole, (k) => k === g ? FLOOR_T : (k === g + 1 ? FLOOR_B : [0.5, 0.42, 0.34]), garage);
		if (!garage) this.shell.mm(f, st.mx0, b.baseY, st.mz0, st.mx1, F0 - SLAB, st.mz1);   // solid plinth

		// ---------------------------------------------------------------- F0
		const k0 = g;
		const pa = (v: number) => v;
		void pa;
		// front rooms
		const dz12 = 12;
		this.wall(k0, 'x', dz12, ix0, ix1, WALL_B, WALL_W, [
			{ u: X(-22), leo: true, label: 'Watch commander', into: 'A' },
			{ u: X(-7), leo: true, label: 'Staff only', into: 'B', name: 'staff' },
			{ u: X(5), leo: true, label: 'Break room', into: 'A' },
		]);
		this.wall(k0, 'z', X(-14), dz12, iz1, WALL_B, WALL_B, [{ u: 16, label: 'Report room', into: 'B' }]);
		this.wall(k0, 'z', X(-19.5), dz12, iz1, WALL_W, WALL_B);
		this.wall(k0, 'z', X(0), dz12, iz1, WALL_W, WALL_B);
		// front desk: counter, bullet-proof glass, staff gate
		this.solid(k0, 'plain', X(-13.4), 0, 14.2, X(-1.0), 1.1, 14.9, WOOD_D);
		box(this.L(k0, 'plain'), this.F[k0], X(-13.5), 1.1, 14.15, X(-0.95), 1.16, 14.95, [0.85, 0.82, 0.76]);
		this.glass(k0, 'x', 14.55, X(-13.4), X(-1.0), 1.16, 2.6);
		this.solid(k0, 'plain', X(-13.4), 2.6, 14.2, X(-1.0), this.clear(k0), 14.9, WALL_B, true);
		{
			const fr = this.F[k0].sub(0, 0, 14.55, 0);
			const hp = fr.p(X(-0.98), 0, 0);
			this.addDoor({ kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: fr.rot, width: X(-0.08) - X(-0.98), height: 1.1, thickness: 0.05, color: WOOD_D, locked: true, openAngle: Math.PI / 2, group: 'station:police', interior: true, label: 'Staff gate', lawEnforcementOnly: true }, 'gate');
		}
		this.desk(k0, X(-10.5), 13.2, Math.PI, 1);
		this.desk(k0, X(-5), 13.2, Math.PI, 2);
		// lobby: benches, plants, seal, flags
		this.bench(k0, X(-13.4), 18.5, X(-12.9), 21.2, LEATHER);
		this.bench(k0, X(-1.1), 18.5, X(-0.6), 21.2, LEATHER);
		this.floorPatch(k0, X(-9.4), 15.4, X(-4.6), 21.3, [0.22, 0.26, 0.4]);
		this.board(k0, 'z', X(-14), 17.4, 20.8, -1, [0.86, 0.72, 0.24]);
		this.solid(k0, 'plain', X(-13.5), 0, 15.2, X(-13.0), 0.9, 15.7, [0.3, 0.22, 0.14]);
		cyl(this.L(k0, 'plain'), this.F[k0], X(-13.25), 0.9, 15.45, 0.9, 0.35, 0.2, 6, GREEN, true);
		st.a.report = this.wp(k0, X(-7), 0, 16.2);
		st.a.report.rot = f.rot + Math.PI;
		st.a.frontDesk = this.wp(k0, X(-7), 0, 13.2);
		this.light(k0, X(-7), 18, 0xfff4e0, 10, false);
		// report room + watch commander
		this.table(k0, X(-18.5), 16, X(-15.5), 17.6, WOOD, true);
		this.desk(k0, X(-22), 18, 0, 2);
		this.shelves(k0, X(-24.5), 13, X(-24.1), 16.5, rnd);
		this.light(k0, X(-17), 17, 0xfff4e0, 7, false);
		this.light(k0, X(-22), 17, 0xfff4e0, 7, false);
		// break room
		this.table(k0, X(3.5), 16, X(6.5), 17.4, WOOD, true);
		this.solid(k0, 'plain', X(0.2), 0, 20.6, X(6), 0.92, 21.5, [0.85, 0.85, 0.83]);
		this.solid(k0, 'shiny', X(7), 0, 20.8, X(8), 2.0, 21.5, STEEL);
		this.solid(k0, 'plain', X(8.6), 0, 20.6, X(10.4), 1.95, 21.5, [0.15, 0.25, 0.6]);
		box(this.L(k0, 'stationGlow'), this.F[k0], X(8.8), 1.1, 20.58, X(10.2), 1.8, 20.6, [0.6, 0.85, 1.0]);
		this.light(k0, X(5), 17, 0xfff4e0, 8, false);
		// bullpen desks
		const dxs = [-11.5, -3.6, -0.6, 3.6, 6.6, 9.4];
		const dzs = [0.2, 4.2, 8.2];
		for (let i = 0; i < dxs.length; i++)
			for (let j = 0; j < dzs.length; j++)
			{
				this.desk(k0, X(dxs[i]), dzs[j], (i + j) % 2 ? 0 : Math.PI, 1 + ((i * 3 + j) % 2));
				st.a.desks.push(this.wp(k0, X(dxs[i]), 0, dzs[j]));
			}
		this.board(k0, 'z', X(-14), -2.5, 6.2, -1, [0.12, 0.3, 0.55], true);
		this.light(k0, X(-6), 2, 0xf4f6ff, 12, false);
		this.light(k0, X(4), 6, 0xf4f6ff, 12, false);
		// observation + interrogation (one-way mirrors face the interrogation rooms)
		this.wall(k0, 'z', X(-14), -4, dz12, WALL_W, WALL_G, [{ u: 8, leo: true, label: 'Observation', into: 'B' }]);
		this.wall(k0, 'z', X(-19), -4, dz12, WALL_G, [0.5, 0.5, 0.52], [
			{ u: 10.6, leo: true, label: 'Interrogation 1', into: 'B', name: 'int1' },
			{ u: 2.8, leo: true, label: 'Interrogation 2', into: 'B', name: 'int2' },
			{ u: 6.8, w: 3.2, h: 1.2, v0: 1.0, open: true },
			{ u: -1.0, w: 3.2, h: 1.2, v0: 1.0, open: true },
		]);
		this.glass(k0, 'z', X(-19), 5.2, 8.4, 1.0, 2.2, 1);
		this.glass(k0, 'z', X(-19), -2.6, 0.6, 1.0, 2.2, 1);
		this.wall(k0, 'x', 4, ix0, X(-19), [0.5, 0.5, 0.52], [0.5, 0.5, 0.52]);
		for (let r = 0; r < 2; r++)
		{
			const zc = r === 0 ? 8 : 0;
			this.table(k0, X(-23.3), zc - 0.9, X(-21.9), zc + 0.9, STEEL_D, false);
			box(this.L(k0, 'plain'), this.F[k0], X(-24.3), 0.44, zc - 0.25, X(-23.85), 0.49, zc + 0.25, STEEL_D);
			box(this.L(k0, 'plain'), this.F[k0], X(-21.35), 0.44, zc - 0.6, X(-20.9), 0.49, zc - 0.1, STEEL_D);
			box(this.L(k0, 'plain'), this.F[k0], X(-21.35), 0.44, zc + 0.1, X(-20.9), 0.49, zc + 0.6, STEEL_D);
			this.light(k0, X(-22.5), zc, 0xf0f0e8, 5, false);
			st.a['interrogation' + (r + 1)] = this.wp(k0, X(-23.9), 0, zc);
		}
		this.desk(k0, X(-16.5), 6.5, Math.PI / 2, 3);
		this.desk(k0, X(-16.5), -1.0, Math.PI / 2, 2);
		this.light(k0, X(-16.5), 3, 0xd0d8ff, 5, false);

		// rear zone: holding cells, booking, stair hall, locker room
		this.wall(k0, 'x', -4, ix0, X(0.72), WALL_G, WALL_W, [
			{ u: X(-17), leo: true, label: 'Holding', into: 'B', name: 'holding' },
			{ u: X(-9), w: 1.4, leo: true, label: 'Booking', into: 'B', name: 'booking' },
		]);
		this.wall(k0, 'x', -4, X(4), ix1, WALL_G, WALL_W, [{ u: X(7), leo: true, label: 'Locker room', into: 'B' }]);
		this.wall(k0, 'z', X(-14), iz0, -4, WALL_G, WALL_G, [{ u: -10, leo: true, label: 'Holding cells', into: 'B' }]);
		this.wall(k0, 'z', X(0.72), zS, -4, WALL_W, WALL_G);
		this.wall(k0, 'z', X(4), zS, -4, WALL_G, WALL_W);
		// four cells behind bars at x = -20
		const cz = [iz0, -17.25, -12.85, -8.45, -4.07];
		const barX = X(-20);
		for (let i = 0; i < 4; i++)
		{
			const z0 = cz[i], z1 = cz[i + 1];
			if (i > 0) this.wall(k0, 'x', z0, ix0, barX, [0.72, 0.72, 0.7], [0.72, 0.72, 0.7], [], 0.2, Math.min(2.9, this.clear(k0)));
			this.bench(k0, X(-24.6), z0 + 0.4, X(-23.9), z1 - 1.2, STEEL);
			this.toilet(k0, X(-24.2), z1 - 0.55, Math.PI / 2);
			const zm = (z0 + z1) / 2;
			this.cellDoor(k0, 'z', barX, zm - 0.5, zm + 0.5, 1, 'cell' + (i + 1));
			st.a.cells.push(this.wp(k0, X(-22.2), 0, zm));
			this.light(k0, X(-22.2), zm, 0xe8eef0, 4, false);
		}
		// bars as one strip with four gaps
		for (let i = 0; i < 4; i++)
		{
			const z0 = cz[i], z1 = cz[i + 1], zm = (z0 + z1) / 2;
			this.bars(k0, 'z', barX, z0 + (i === 0 ? 0 : 0.1), z1 - 0.1, zm - 0.5, zm + 0.5);
		}
		this.bench(k0, X(-14.6), -16, X(-14.1), -12, LEATHER);
		this.light(k0, X(-17), -12, 0xe8eef0, 8, false);
		// booking: counter, mug shot wall, fingerprint scanner, property shelves
		this.solid(k0, 'plain', X(-12), 0, -12.2, X(-6), 1.05, -11.5, [0.55, 0.57, 0.6]);
		this.solid(k0, 'plain', X(-6.7), 0, -15.5, X(-6), 1.05, -12.2, [0.55, 0.57, 0.6]);
		this.desk(k0, X(-9), -13.6, 0, 2);
		this.board(k0, 'z', X(-14), -20.5, -17.5, 1, [0.82, 0.84, 0.86]);
		for (let i = 0; i < 6; i++) box(this.L(k0, 'plain'), this.F[k0], X(-13.86), 1.0 + i * 0.25, -20.4, X(-13.84), 1.02 + i * 0.25, -17.6, DARK);
		this.solid(k0, 'shiny', X(-4.5), 0, -11.5, X(-3.7), 1.1, -10.9, STEEL_D);
		box(this.L(k0, 'stationGlow'), this.F[k0], X(-4.4), 1.1, -11.4, X(-3.8), 1.12, -11.0, [0.3, 1.0, 0.5]);
		this.shelves(k0, X(-2.0), iz0 + 0.2, X(0.3), iz0 + 0.8, rnd);
		this.bench(k0, X(-13.6), -9, X(-13.1), -5, LEATHER);
		st.a.booking = this.wp(k0, X(-9), 0, -10.6);
		st.a.booking.rot = f.rot + Math.PI;
		st.a.mugshot = this.wp(k0, X(-13.2), 0, -19);
		this.light(k0, X(-9), -12, 0xf4f6ff, 9, false);
		// locker room
		this.lockers(k0, X(5), iz0 + 0.5, 11, 0, NAVY_L);
		this.lockers(k0, X(10.15), -9, 8, -Math.PI / 2, NAVY_L);
		this.bench(k0, X(5.5), -15, X(9), -14.6, WOOD);
		st.a.lockers = this.wp(k0, X(7), 0, -13);
		this.light(k0, X(7), -12, 0xf4f6ff, 7, false);

		// ---------------------------------------------------------------- F1
		const k1 = g + 1;
		this.wall(k1, 'x', 4, ix0, ix1, WALL_W, WALL_B, [
			{ u: X(-17), leo: true, label: "Captain's office", into: 'A' },
			{ u: X(-6), w: 1.6, leo: true, label: 'Detective bureau', into: 'A' },
			{ u: X(6), w: 1.6, leo: true, label: 'Detective bureau', into: 'A' },
		]);
		this.wall(k1, 'x', 0, ix0, X(0.72), WALL_B, WALL_W, [
			{ u: X(-14), w: 1.6, leo: true, label: 'Briefing room', into: 'B' },
			{ u: X(-4), leo: true, label: 'Records', into: 'B' },
		]);
		this.wall(k1, 'x', 0, X(4), ix1, WALL_B, WALL_W, [{ u: X(7), leo: true, label: 'Locker room', into: 'B' }]);
		this.wall(k1, 'z', X(-14), 4, iz1, WALL_W, [0.8, 0.76, 0.66]);
		this.wall(k1, 'z', X(-8), iz0, 0, WALL_W, WALL_W);
		this.wall(k1, 'z', X(0.72), zS, 0, WALL_W, WALL_W);
		this.wall(k1, 'z', X(4), zS, 0, WALL_W, WALL_W);
		// detective bureau
		for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) this.desk(k1, X(-11 + i * 5.4), 7.5 + j * 4.5, j % 2 ? Math.PI : 0, 2);
		this.board(k1, 'z', X(-14), 8, 16, -1, [0.9, 0.9, 0.86]);
		this.light(k1, X(-2), 12, 0xf4f6ff, 13, false);
		// captain
		this.desk(k1, X(-19.5), 15, Math.PI, 2);
		this.shelves(k1, X(-24.5), 6, X(-24.1), 11, rnd);
		this.floorPatch(k1, X(-23), 12.5, X(-16), 18.5, [0.45, 0.12, 0.1]);
		this.light(k1, X(-19.5), 13, 0xfff0d8, 8, false);
		// briefing room: podium, screen, rows of seats
		this.solid(k1, 'plain', X(-23.5), 0, -9.5, X(-22.8), 1.15, -8.6, WOOD_D);
		box(this.L(k1, 'stationGlow'), this.F[k1], ix0, 1.0, -13.5, ix0 + 0.03, 2.8, -5.5, [0.18, 0.4, 0.85]);
		for (let r = 0; r < 5; r++) this.table(k1, X(-20.5 + r * 2.4), -18, X(-20.0 + r * 2.4), -2.5, WOOD, false);
		for (let r = 0; r < 5; r++) for (let s = 0; s < 6; s++)
		{
			const x = X(-19.7 + r * 2.4), z = -17 + s * 2.4;
			box(this.L(k1, 'plain'), this.F[k1], x, 0.44, z - 0.22, x + 0.44, 0.49, z + 0.22, NAVY);
			box(this.L(k1, 'plain'), this.F[k1], x + 0.4, 0.49, z - 0.22, x + 0.46, 0.95, z + 0.22, NAVY);
		}
		st.a.briefing = this.wp(k1, X(-15), 0, -9);
		this.light(k1, X(-16), -10, 0xf4f6ff, 12, false);
		// records
		for (let i = 0; i < 4; i++) this.shelves(k1, X(-7) + i * 1.8, -18, X(-6.5) + i * 1.8, -4, rnd);
		this.light(k1, X(-4), -11, 0xf4f6ff, 8, false);
		// men's locker room
		this.lockers(k1, X(5), iz0 + 0.5, 11, 0, STEEL);
		this.lockers(k1, X(10.15), -8, 8, -Math.PI / 2, STEEL);
		this.bench(k1, X(5.5), -12, X(9.5), -11.6, WOOD);
		this.light(k1, X(7), -10, 0xf4f6ff, 7, false);
		this.light(k1, X(-6), 2, 0xf4f6ff, 10, false);

		// ---------------------------------------------------------------- F2
		const k2 = g + 2;
		this.wall(k2, 'x', 4, ix0, ix1, WALL_W, WALL_G, [
			{ u: X(-18), leo: true, label: "Chief's office", into: 'A' },
			{ u: X(-8), leo: true, label: 'Conference', into: 'A' },
			{ u: X(4), leo: true, label: 'Dispatch', into: 'A' },
		]);
		this.wall(k2, 'x', 0, ix0, X(0.72), WALL_G, WALL_W, [
			{ u: X(-18), leo: true, locked: true, label: 'Armory', into: 'B', name: 'armory', color: STEEL_D },
			{ u: X(-6), leo: true, locked: true, label: 'Evidence', into: 'B', name: 'evidence', color: STEEL_D },
		]);
		this.wall(k2, 'x', 0, X(4), ix1, WALL_G, WALL_W, [{ u: X(7), leo: true, label: 'Locker room', into: 'B' }]);
		this.wall(k2, 'z', X(-14), 4, iz1, WALL_W, WALL_W);
		this.wall(k2, 'z', X(-2), 4, iz1, WALL_W, WALL_B);
		this.wall(k2, 'z', X(-12), iz0, 0, WALL_G, WALL_G);
		this.wall(k2, 'z', X(0.72), zS, 0, WALL_W, WALL_W);
		this.wall(k2, 'z', X(4), zS, 0, WALL_W, WALL_W);
		// chief
		this.desk(k2, X(-19.5), 15, Math.PI, 2);
		this.table(k2, X(-23.8), 7, X(-22), 10, WOOD_D, true);
		this.floorPatch(k2, X(-23), 12.5, X(-16), 19, [0.12, 0.16, 0.36]);
		this.light(k2, X(-19), 12, 0xfff0d8, 8, false);
		// conference
		this.table(k2, X(-11), 9, X(-5), 16, WOOD_D, true);
		this.board(k2, 'z', X(-2), 9, 16, -1, [0.18, 0.4, 0.85], true);
		this.light(k2, X(-8), 12, 0xfff0d8, 8, false);
		// dispatch: consoles in a U
		for (let i = 0; i < 4; i++) this.desk(k2, X(0.5 + i * 2.4), 18.5, Math.PI, 3);
		for (let i = 0; i < 3; i++) this.desk(k2, X(1 + i * 3), 10, 0, 3);
		this.board(k2, 'x', 4, X(-1.5), X(10), 1, [0.1, 0.35, 0.7], true);
		st.a.dispatch = this.wp(k2, X(4), 0, 14);
		this.light(k2, X(5), 14, 0xc8d8ff, 10, false);
		// armory: weapon racks, ammo shelves, cage counter
		for (let i = 0; i < 4; i++)
		{
			const zr = -20.8 + i * 4.6;
			this.solid(k2, 'metal', X(-24.5), 0, zr, X(-24.0), 2.0, zr + 3.4, STEEL_D);
			for (let n = 0; n < 9; n++) box(this.L(k2, 'plain'), this.F[k2], X(-24.0), 0.8, zr + 0.2 + n * 0.36, X(-23.9), 1.85, zr + 0.26 + n * 0.36, BLACK);
		}
		this.shelves(k2, X(-17), iz0 + 0.2, X(-12.6), iz0 + 0.8, rnd);
		this.bars(k2, 'x', -6, X(-20), X(-12.07), X(-16.6), X(-15.6));
		this.solid(k2, 'plain', X(-15.5), 0, -5.3, X(-12.3), 1.05, -4.6, STEEL_D);
		this.cellDoor(k2, 'x', -6, X(-16.6), X(-15.6), -1, 'armoryCage');
		st.a.armory = this.wp(k2, X(-16), 0, -3);
		this.light(k2, X(-18), -12, 0xf4f6ff, 9, false);
		// evidence
		for (let i = 0; i < 5; i++) this.shelves(k2, X(-10.5) + i * 2.1, -19, X(-9.9) + i * 2.1, -6, rnd);
		this.solid(k2, 'plain', X(-11), 0, -3.2, X(-7), 1.05, -2.6, [0.55, 0.57, 0.6]);
		st.a.evidence = this.wp(k2, X(-9), 0, -1.6);
		this.light(k2, X(-6), -12, 0xf4f6ff, 9, false);
		// women's locker room
		this.lockers(k2, X(5), iz0 + 0.5, 11, 0, [0.5, 0.2, 0.25]);
		this.bench(k2, X(5.5), -12, X(9.5), -11.6, WOOD);
		this.light(k2, X(7), -10, 0xf4f6ff, 7, false);
		this.light(k2, X(-6), 2, 0xf4f6ff, 10, false);

		// ---------------------------------------------------------------- facade + exterior
		const yb = Math.min(L.P, L.Lv) - 0.5;
		const cx = (st.mx0 + st.mx1) / 2;
		this.facade(yb, [g, g + 1, g + 2], 1.5, 3.0, [
			{ side: 0, u: 0, w: 2.4, h: 3.0, k: g, label: 'Police Department', double: true, name: 'entrance' },
			{ side: 2, u: -(X(-9) - cx), w: 1.4, h: DOOR_H, k: g, label: 'Sally port', leo: true, name: 'sally' },
			{ side: 1, u: -(-16 - (st.mz0 + st.mz1) / 2), w: 1.2, h: DOOR_H, k: g, label: 'Staff entrance', leo: true },
		], 3.4);
		this.policeExterior(st, rnd);
		this.policeLot(st, rnd);
		if (garage) this.policeGarage(st);
		else st.a.parking = st.a.visitor.slice();
		this.finish(['SAN VERANO POLICE', 'MISSION PRECINCT'], '#e9e2cf');
	}

	private policeExterior(st: Station, rnd: () => number): void
	{
		const f = st.f, L = st.L, F0 = L.F0, P = L.P, Lv = L.Lv;
		const cx = (st.mx0 + st.mx1) / 2;
		const A = this.B('plain');
		const mz1 = st.mz1, mz0 = st.mz0, mx0 = st.mx0, mx1 = st.mx1;
		// plaza
		this.pad('plain', mx0, mz1, mx1, mz1 + PD_YARD, P, [0.66, 0.64, 0.6], 1.2);
		for (let z = mz1 + 1; z < mz1 + PD_YARD; z += 1.5) flatRect(A, f, mx0, z, mx1, z + 0.04, P + 0.004, true, [0.55, 0.53, 0.5]);
		// portico platform + steps
		const pw = 9, pz1 = mz1 + 3.2;
		box(A, f, cx - pw, P - 0.3, mz1, cx + pw, F0, pz1, STONE_L);
		this.shell.mm(f, cx - pw, P - 0.3, mz1, cx + pw, F0, pz1);
		const rise = F0 - P;
		if (rise > 0.08)
		{
			const ns = Math.ceil(rise / 0.16), tr = 0.32;
			for (let i = 0; i < ns; i++)
			{
				const y = F0 - rise * (i + 1) / ns;
				if (y <= P + 0.01) continue;
				box(A, f, cx - 6, P - 0.3, pz1 + i * tr, cx + 6, y, pz1 + (i + 1) * tr, i % 2 ? STONE_L : mul(STONE_L, 0.94), 'b');
			}
			this.shell.ramp(f, cx, 6, pz1, F0, pz1 + ns * tr, P);
			box(A, f, cx - 6.5, P - 0.3, pz1, cx - 6, F0 + 0.5, pz1 + ns * tr, STONE_D);
			box(A, f, cx + 6, P - 0.3, pz1, cx + 6.5, F0 + 0.5, pz1 + ns * tr, STONE_D);
			this.shell.mm(f, cx - 6.5, P - 0.3, pz1, cx - 6, F0 + 0.5, pz1 + ns * tr);
			this.shell.mm(f, cx + 6, P - 0.3, pz1, cx + 6.5, F0 + 0.5, pz1 + ns * tr);
		}
		// columns + entablature + sign
		const cTop = F0 + 6.4;
		for (let i = 0; i < 6; i++)
		{
			const x = cx - 7.5 + i * 3;
			if (Math.abs(x - cx) < 1.6) continue;
			box(A, f, x - 0.45, F0, pz1 - 1.05, x + 0.45, F0 + 0.4, pz1 - 0.15, STONE_D);
			cyl(A, f, x, F0 + 0.4, pz1 - 0.6, cTop - F0 - 0.8, 0.36, 0.3, 10, STONE_L, false);
			box(A, f, x - 0.45, cTop - 0.4, pz1 - 1.05, x + 0.45, cTop, pz1 - 0.15, STONE_D);
			this.shell.box(f, x, (F0 + cTop) / 2, pz1 - 0.6, 0.36, (cTop - F0) / 2, 0.36);
		}
		box(A, f, cx - pw, cTop, mz1, cx + pw, cTop + 1.6, pz1, STONE_L);
		box(A, f, cx - pw - 0.25, cTop + 1.6, mz1, cx + pw + 0.25, cTop + 1.9, pz1 + 0.25, STONE);
		this.shell.mm(f, cx - pw, cTop, mz1, cx + pw, cTop + 1.9, pz1);
		this.sign(f, cx, cTop + 0.8, pz1 + 0.02, 12, 1.4, 0.5, 1.0);
		this.sign(f, cx, st.Y[st.levels] - 1.1, mz1 + 0.03, 9, 1.05, 0.0, 0.5);
		box(this.B('stationGlow'), f, cx - 1.4, F0 + 3.2, mz1 + 0.02, cx + 1.4, F0 + 3.5, mz1 + 0.05, [0.3, 0.5, 1.0]);
		for (let i = -1; i <= 1; i += 2)
		{
			this.light(-1, cx + i * 4, pz1 - 1.5, 0xfff0cc, 10, true, cTop - 0.3);
			box(this.B('stationGlow'), f, cx + i * 3.2 - 0.25, F0 + 2.4, mz1 + 0.05, cx + i * 3.2 + 0.25, F0 + 3.0, mz1 + 0.25, [1.0, 0.92, 0.7]);
		}
		// flag poles + planters
		this.flagPole(cx - 11, P, mz1 + 6.5, [0.15, 0.25, 0.65]);
		this.flagPole(cx + 11, P, mz1 + 6.5, [0.8, 0.12, 0.12]);
		this.flagPole(cx + 12.3, P, mz1 + 6.56, [0.95, 0.95, 0.95]);   // [K] flags no longer coplanar
		for (let i = 0; i < 4; i++)
		{
			const x = i < 2 ? cx - 15 + i * 2.6 : cx + 13.5 + (i - 2) * 2.6;
			if (x > mx1 - 1) continue;
			box(A, f, x - 0.9, P, mz1 + 1.2, x + 0.9, P + 0.7, mz1 + 2.4, STONE_D);
			box(this.B('plain'), f, x - 0.8, P + 0.7, mz1 + 1.3, x + 0.8, P + 1.2, mz1 + 2.3, GREEN);
			this.shell.mm(f, x - 0.9, P, mz1 + 1.2, x + 0.9, P + 0.7, mz1 + 2.4);
		}
		// rear apron + sally landing
		this.pad('plain', mx0, mz0 - PD_YARD, mx1, mz0, Lv, CONC, 1.2);
		const sx = -9 + (mx0 + 25);
		const lift = F0 - Lv;
		if (lift > 0.05)
		{
			box(A, f, sx - 2, Lv - 0.3, mz0 - 2, sx + 2, F0, mz0, CONC);
			this.shell.mm(f, sx - 2, Lv - 0.3, mz0 - 2, sx + 2, F0, mz0);
			const len = Math.max(1.2, lift * 8);
			this.shell.ramp(f, sx, 2, mz0 - 2, F0, mz0 - 2 - len, Lv);
			const ra = this.B('plain');
			ra.face([f.p(sx - 2, F0, mz0 - 2), f.p(sx + 2, F0, mz0 - 2), f.p(sx + 2, Lv, mz0 - 2 - len), f.p(sx - 2, Lv, mz0 - 2 - len)].reverse(), [0, 1, 0], Z4, CONC);
		}
		for (let i = 0; i < 2; i++) flatRect(A, f, sx - 3 + i * 5.8, mz0 - 8, sx - 2.88 + i * 5.8, mz0 - 3, Lv + 0.01, true, LINE_Y);
		st.a.sally = { x: 0, y: 0, z: 0, rot: 0 };
		{
			const p = f.p(sx, Lv + 0.6, mz0 - 5.5);
			st.a.sally = { x: p[0], y: p[1], z: p[2], rot: f.rot + Math.PI / 2 };
			st.a.sallyDoor = this.wp(st.ground, sx, 0, mz0 - 1.0);
		}
		this.light(-1, sx, mz0 - 0.6, 0xfff0d8, 8, true, F0 + 3);
		// staff entrance landing on the lot side
		const zs = -16;
		if (lift > 0.05)
		{
			box(A, f, mx1, Lv - 0.3, zs - 1.2, mx1 + 1.6, F0, zs + 1.2, CONC);
			this.shell.mm(f, mx1, Lv - 0.3, zs - 1.2, mx1 + 1.6, F0, zs + 1.2);
			const fr = f.sub(mx1 + 1.6, 0, zs, Math.PI / 2);
			const len = Math.max(1.2, lift * 6);
			this.shell.ramp(fr, 0, 1.2, 0, F0, len, Lv);
			const ra = this.B('plain');
			ra.face([fr.p(-1.2, F0, 0), fr.p(1.2, F0, 0), fr.p(1.2, Lv, len), fr.p(-1.2, Lv, len)], [0, 1, 0], Z4, CONC);
		}
		void rnd;
	}

	/** Lot / impound / driveway; with a garage the lot is a thin deck over the garage + an open ramp well. */
	private policeLot(st: Station, rnd: () => number): void
	{
		const f = st.f, L = st.L, Lv = L.Lv;
		const A = this.B('plain');
		const mx1 = st.mx1, lx1 = mx1 + PD_LOT_W, lz0 = st.mz0 - PD_YARD, lz1 = st.mz1 + PD_YARD;
		const R: Rect = { x0: mx1, z0: lz0, x1: lx1, z1: lz1 };
		const well: Rect = L.garage ? { x0: L.rx0 - 0.3, z0: 9.6, x1: L.rx1 + 0.3, z1: L.rzTop } : null;
		const cover: Rect = L.garage ? { x0: mx1, z0: L.gz0 - T, x1: L.gx1 + T, z1: L.gz1 + T } : null;
		const pieces = rectMinus(R, well);
		for (let i = 0; i < pieces.length; i++)
		{
			const p = pieces[i];
			const out = rectMinus(p, cover);
			for (let j = 0; j < out.length; j++) this.pad('plain', out[j].x0, out[j].z0, out[j].x1, out[j].z1, Lv, ASPH, 1.2);
			if (cover)
			{
				const x0 = Math.max(p.x0, cover.x0), x1 = Math.min(p.x1, cover.x1), z0 = Math.max(p.z0, cover.z0), z1 = Math.min(p.z1, cover.z1);
				if (x1 > x0 + 0.01 && z1 > z0 + 0.01)
				{
					box(A, f, x0, Lv - SLAB, z0, x1, Lv, z1, ASPH, '', 0);
					flatRect(this.L(0, 'plain'), f, x0, z0, x1, z1, Lv - SLAB - 0.005, false, [0.62, 0.62, 0.6]);
					this.shell.mm(f, x0, Lv - SLAB, z0, x1, Lv, z1);
				}
			}
		}
		// driveway to the street
		const dx0 = mx1 - 8, dx1 = mx1 + 18, dz0 = lz1, dz1 = lz1 + 7;
		this.pad('plain', dx0, dz0, dx1, dz1, Lv, ASPH, 1.2);
		const pe = f.p((dx0 + dx1) / 2, 0, dz1 + 2.5);
		const hEdge = this.ctx.data.heightAt(pe[0], pe[2]);
		if (Lv - hEdge > 0.05 && Lv - hEdge < 2.5)
		{
			this.shell.ramp(f, (dx0 + dx1) / 2, (dx1 - dx0) / 2, dz1, Lv, dz1 + 2.5, hEdge + 0.02);
			A.face([f.p(dx0, Lv, dz1), f.p(dx1, Lv, dz1), f.p(dx1, hEdge + 0.02, dz1 + 2.5), f.p(dx0, hEdge + 0.02, dz1 + 2.5)], [0, 1, 0], Z4, ASPH);
		}
		flatRect(A, f, (dx0 + dx1) / 2 - 0.08, dz0, (dx0 + dx1) / 2 + 0.08, dz1, Lv + 0.01, true, LINE_Y);
		// public parking rows in the lot (beyond the ramp)
		const pubX0 = (L.garage ? L.rx1 + 2.0 : mx1 + 2.0), pubX1 = lx1 - 1;
		st.a.visitor = [];
		for (let x = pubX0 + 1.3; x < pubX1 - 1.2; x += 2.8)
		{
			this.stall(-1, x, lz1 - 3.2, Math.PI, st.a.visitor, LINE_W, Lv);
			this.stall(-1, x, 6.5, 0, st.a.visitor, LINE_W, Lv);
		}
		// impound yard (fenced) in the rear part of the lot
		const ix0 = Math.max(mx1 + 9.5, pubX0), ix1 = lx1 - 0.5, iz0 = lz0 + 0.5, iz1 = -1;
		const gate0 = (ix0 + ix1) / 2 - 3, gate1 = gate0 + 6;
		this.fence(ix0, iz0, ix1, iz1, Lv, gate0, gate1);
		flatRect(A, f, ix0 + 0.3, iz0 + 0.3, ix1 - 0.3, iz1 - 0.3, Lv + 0.006, true, [0.22, 0.21, 0.2]);
		const wreckCols = [[0.5, 0.1, 0.08], [0.2, 0.25, 0.3], [0.85, 0.85, 0.8], [0.1, 0.1, 0.12], [0.6, 0.5, 0.2], [0.15, 0.3, 0.2]];
		let n = 0;
		for (let z = iz0 + 3.5; z < iz1 - 3; z += 6.2)
			for (let x = ix0 + 2.2; x < ix1 - 1.6; x += 3.2)
			{
				const slot = f.p(x, Lv + 0.6, z);
				const free = { x: slot[0], y: slot[1], z: slot[2], rot: f.rot };
				if (rnd() < 0.45 && n < 10) { this.wreck(x, z, Lv, wreckCols[n % wreckCols.length], rnd); n++; }
				else st.a.impound.push(free);
			}
		// booth by the gate
		const bx = gate1 + 1.2;
		if (bx + 2.4 < ix1 + 4)
		{
			box(A, f, bx, Lv, iz1 + 0.6, bx + 2.4, Lv + 2.6, iz1 + 3.0, [0.82, 0.82, 0.8]);
			box(A, f, bx - 0.2, Lv + 2.6, iz1 + 0.4, bx + 2.6, Lv + 2.8, iz1 + 3.2, NAVY);
			box(this.B('glassPane'), f, bx - 0.01, Lv + 1.1, iz1 + 1.0, bx + 0.01, Lv + 2.2, iz1 + 2.6, GLASS_C);
			this.shell.mm(f, bx, Lv, iz1 + 0.6, bx + 2.4, Lv + 2.8, iz1 + 3.0);
		}
		st.a.impoundGate = (() => { const p = f.p((gate0 + gate1) / 2, Lv + 0.6, iz1 + 3); return { x: p[0], y: p[1], z: p[2], rot: f.rot + Math.PI }; })();
		for (let i = 0; i < 3; i++) this.lampPost(mx1 + 4 + i * 10, 0, Lv);
		this.lampPost(mx1 + 4, -18, Lv);
		this.lampPost(lx1 - 3, -18, Lv);
	}

	private lampPost(x: number, z: number, y: number): void
	{
		const f = this.st.f;
		cyl(this.B('shiny'), f, x, y, z, 6.5, 0.1, 0.07, 6, STEEL_D, true);
		box(this.B('plain'), f, x - 0.25, y + 6.4, z - 0.6, x + 0.25, y + 6.6, z + 0.6, STEEL_D);
		box(this.B('stationGlow'), f, x - 0.2, y + 6.36, z - 0.5, x + 0.2, y + 6.4, z + 0.5, [1.0, 0.95, 0.8]);
		this.shell.box(f, x, y + 3.2, z, 0.12, 3.2, 0.12);
		const p = f.p(x, y + 6.2, z);
		this.ctx.lightSpots.push({ x: p[0], y: p[1], z: p[2], color: 0xffe8c0, range: 14, night: true });
	}

	/** Chain-link style fence around a rect with a gap on the +z side. */
	private fence(x0: number, z0: number, x1: number, z1: number, y: number, g0: number, g1: number, gateOnX0?: boolean): void
	{
		const f = this.st.f, A = this.B('plain'), H = 2.4;
		const run = (ax: number, az: number, bx: number, bz: number) =>
		{
			const len = Math.hypot(bx - ax, bz - az);
			if (len < 0.2) return;
			const n = Math.max(1, Math.round(len / 2.5));
			for (let i = 0; i <= n; i++)
			{
				const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
				box(A, f, x - 0.05, y, z - 0.05, x + 0.05, y + H + 0.3, z + 0.05, STEEL_D);
			}
			const alongX = Math.abs(bz - az) < 0.01;
			for (let r = 0; r < 5; r++)
			{
				const yy = y + 0.15 + r * (H / 4.2);
				if (alongX) box(A, f, Math.min(ax, bx), yy, az - 0.02, Math.max(ax, bx), yy + 0.04, az + 0.02, STEEL);
				else box(A, f, ax - 0.02, yy, Math.min(az, bz), ax + 0.02, yy + 0.04, Math.max(az, bz), STEEL);
			}
			// mesh: dark panel, both faces
			if (alongX)
			{
				const xa = Math.min(ax, bx), xb = Math.max(ax, bx);
				this.B('glassPane').face([f.p(xa, y, az), f.p(xb, y, az), f.p(xb, y + H, az), f.p(xa, y + H, az)], f.n(0, 0, 1), Z4, [0.15, 0.16, 0.17]);
				this.B('glassPane').face([f.p(xb, y, az), f.p(xa, y, az), f.p(xa, y + H, az), f.p(xb, y + H, az)], f.n(0, 0, -1), Z4, [0.15, 0.16, 0.17]);
				this.shell.box(f, (xa + xb) / 2, y + H / 2, az, (xb - xa) / 2, H / 2, 0.05);
			}
			else
			{
				const za = Math.min(az, bz), zb = Math.max(az, bz);
				this.B('glassPane').face([f.p(ax, y, zb), f.p(ax, y, za), f.p(ax, y + H, za), f.p(ax, y + H, zb)], f.n(1, 0, 0), Z4, [0.15, 0.16, 0.17]);
				this.B('glassPane').face([f.p(ax, y, za), f.p(ax, y, zb), f.p(ax, y + H, zb), f.p(ax, y + H, za)], f.n(-1, 0, 0), Z4, [0.15, 0.16, 0.17]);
				this.shell.box(f, ax, y + H / 2, (za + zb) / 2, 0.05, H / 2, (zb - za) / 2);
			}
		};
		run(x0, z0, x1, z0);
		run(x1, z0, x1, z1);
		if (gateOnX0)
		{
			run(x0, z1, x1, z1);
			run(x0, z0, x0, g0);
			run(x0, g1, x0, z1);
		}
		else
		{
			run(x0, z0, x0, z1);
			run(x0, z1, g0, z1);
			run(g1, z1, x1, z1);
		}
	}

	/** A low-poly wrecked car (static, with a collider). */
	private wreck(x: number, z: number, y: number, col: number[], rnd: () => number): void
	{
		const fr = this.st.f.sub(x, 0, z, (rnd() - 0.5) * 0.2), A = this.B('plain');
		const c = mul(col, 0.7 + rnd() * 0.3);
		box(A, fr, -0.9, y + 0.3, -2.2, 0.9, y + 0.95, 2.2, c);
		box(A, fr, -0.8, y + 0.95, -1.1, 0.8, y + 1.45 - rnd() * 0.25, 0.9, mul(c, 0.9));
		box(this.B('glassPane'), fr, -0.78, y + 1.0, 0.9, 0.78, y + 1.38, 0.93, [0.2, 0.22, 0.25]);
		for (let i = 0; i < 4; i++)
		{
			const wx = i % 2 ? 0.75 : -0.95, wz = i < 2 ? -1.4 : 1.4;
			box(A, fr, wx, y, wz - 0.33, wx + 0.2, y + 0.66, wz + 0.33, BLACK);
		}
		const p = fr.p(0, 0, 0);
		this.shell.box(new Frame(p[0], 0, p[2], fr.rot), 0, y + 0.75, 0, 0.9, 0.7, 2.2);
	}

	/** Underground garage (level 0): perimeter walls, columns, stalls, car ramp with colliders. */
	private policeGarage(st: Station): void
	{
		const L = st.L, f = st.f, k = 0, F = this.F[0];
		const GY = L.GY, F0 = L.F0, Lv = L.Lv;
		const A = this.L(k, 'plain'), G = this.L(k, 'stationGlow');
		const gx0 = L.gx0, gx1 = L.gx1, gz0 = L.gz0, gz1 = L.gz1, mx1 = st.mx1;
		const hMain = F0 - SLAB - GY, hLot = Lv - SLAB - GY;
		// floor
		flatRect(this.L(k, 'floor'), F, gx0, gz0, gx1, gz1, 0, true, [0.42, 0.42, 0.42], 0.25);
		this.shell.mm(f, gx0 - T, GY - 0.5, gz0 - T, gx1 + T, GY, gz1 + T);
		// perimeter walls (to the slab above)
		const W = (x0: number, z0: number, x1: number, z1: number, h: number) =>
		{
			box(A, F, x0, 0, z0, x1, h, z1, [0.74, 0.74, 0.72]);
			box(A, F, x0 - 0.01, 0.0, z0 - 0.01, x1 + 0.01, 1.0, z1 + 0.01, [0.95, 0.78, 0.12], 'tb');
			this.shell.mm(f, x0, GY, z0, x1, GY + h, z1);
		};
		W(gx0 - T, gz0 - T, gx0, gz1 + T, hMain);                 // left
		W(gx1, gz0 - T, gx1 + T, gz1 + T, hLot);                  // right
		W(gx0, gz0 - T, mx1, gz0, hMain);                         // rear (under the building)
		W(mx1, gz0 - T, gx1, gz0, hLot);                          // rear (under the lot)
		W(gx0, gz1, mx1, gz1 + T, hMain);                         // front (under the building / plaza)
		W(mx1, gz1, L.rx0 - 0.3, gz1 + T, hLot);                  // front, left of the ramp
		// step between the building slab and the lot deck
		box(A, F, mx1 - 0.3, hLot, gz0, mx1 + 0.3, hMain, gz1, [0.62, 0.62, 0.6]);
		// columns
		const cols: number[][] = [];
		for (const x of [-11.2, -2.8, 5.6]) { cols.push([x + (st.mx0 + 25), -3.9]); cols.push([x + (st.mx0 + 25), 8.6]); }
		cols.push([mx1 + 0.35, -12]); cols.push([mx1 + 0.35, -1]);
		for (let i = 0; i < cols.length; i++)
		{
			const c = cols[i];
			const h = c[0] > mx1 ? hLot : hMain;
			box(A, F, c[0] - 0.3, 0, c[1] - 0.3, c[0] + 0.3, h, c[1] + 0.3, [0.78, 0.78, 0.76]);
			box(A, F, c[0] - 0.31, 0.3, c[1] - 0.31, c[0] + 0.31, 1.3, c[1] + 0.31, [0.95, 0.78, 0.12], 'tb');
			this.shell.mm(f, c[0] - 0.3, GY, c[1] - 0.3, c[0] + 0.3, GY + h, c[1] + 0.3);
		}
		// stalls: patrol cars back in, noses to the aisle
		const parking: any[] = [];
		const xs: number[] = [];
		for (let x = gx0 + 1.6; x <= mx1 - 1.0; x += 2.8) xs.push(x);
		for (let i = 0; i < xs.length; i++)
		{
			if (xs[i] + 1.4 < 0.72 + (st.mx0 + 25)) this.stall(k, xs[i], gz0 + 2.9, 0, parking, LINE_W);
			this.stall(k, xs[i], -6.6, Math.PI, parking, LINE_W);
			this.stall(k, xs[i], -1.2, 0, parking, LINE_W);
			this.stall(k, xs[i], gz1 - 2.9, Math.PI, parking, LINE_W);
		}
		// aisle arrows + "POLICE ONLY" floor text bars
		for (let z = -14; z < 14; z += 6) flatRect(A, F, L.rx0 + 1.5, z, L.rx0 + 1.8, z + 2, 0.015, true, LINE_W);
		// ramp: solid wedge from the street level down to the garage floor
		const rx0 = L.rx0, rx1 = L.rx1, zt = L.rzTop, zb = L.rzBot;
		const R = this.B('plain');
		R.face([f.p(rx0, Lv, zt), f.p(rx1, Lv, zt), f.p(rx1, GY, zb), f.p(rx0, GY, zb)].reverse(), [0, 1, 0], Z4, [0.34, 0.34, 0.35]);
		R.face([f.p(rx0, GY, zb), f.p(rx0, GY, zt), f.p(rx0, Lv, zt)], f.n(-1, 0, 0), Z4, [0.5, 0.5, 0.5]);
		R.face([f.p(rx1, GY, zt), f.p(rx1, GY, zb), f.p(rx1, Lv, zt)], f.n(1, 0, 0), Z4, [0.5, 0.5, 0.5]);
		for (let z = zb + 1; z < zt - 0.5; z += 1.2)
		{
			const y = GY + (Lv - GY) * (z - zb) / (zt - zb);
			flatRect(R, f, rx0 + 0.3, z, rx1 - 0.3, z + 0.12, y + 0.02, true, [0.42, 0.42, 0.43]);
		}
		this.shell.ramp(f, (rx0 + rx1) / 2, (rx1 - rx0) / 2, zt, Lv, zb, GY);
		// low curb wall on the open (left) side inside the garage, retaining walls + rails in the well
		const wallY = (z: number) => GY + (Lv - GY) * clamp((z - zb) / (zt - zb), 0, 1);
		for (let z = zb; z < 9.6 - 0.01; z += 2.6)
		{
			const z1 = Math.min(9.6, z + 2.6);
			const y1 = wallY(z1) + 0.9;
			box(A, F, rx0 - 0.3, 0, z, rx0, y1 - GY, z1, [0.7, 0.7, 0.68]);
			this.shell.mm(f, rx0 - 0.3, GY, z, rx0, y1, z1);
		}
		const wellTop = Lv + 1.0;
		const sideWall = (x0: number, x1: number) =>
		{
			box(R, f, x0, GY, 9.6, x1, wellTop, zt, [0.7, 0.7, 0.68]);
			this.shell.mm(f, x0, GY, 9.6, x1, wellTop, zt);
		};
		sideWall(rx0 - 0.3, rx0);
		sideWall(rx1, rx1 + 0.3);
		box(R, f, rx0 - 0.3, Lv, 9.3, rx1 + 0.3, wellTop, 9.6, [0.7, 0.7, 0.68]);
		this.shell.mm(f, rx0 - 0.3, Lv, 9.3, rx1 + 0.3, wellTop, 9.6);
		box(R, f, rx0 - 0.3, Lv - SLAB, 9.3, rx1 + 0.3, Lv, 9.6, [0.62, 0.62, 0.6]);
		// entrance header sign + barrier arm post
		box(R, f, rx0 - 0.3, Lv + 3.4, zt - 0.4, rx1 + 0.3, Lv + 4.0, zt, NAVY);
		box(this.B('stationGlow'), f, rx0 + 0.6, Lv + 3.5, zt + 0.005, rx1 - 0.6, Lv + 3.9, zt + 0.01, [0.92, 0.95, 1.0]);
		cyl(R, f, rx0 - 0.15, Lv + 1.0, zt - 0.2, 2.4, 0.12, 0.12, 6, STEEL_D, true);
		cyl(R, f, rx1 + 0.15, Lv + 1.0, zt - 0.2, 2.4, 0.12, 0.12, 6, STEEL_D, true);
		// lights (fake spots; no real lights)
		for (let x = gx0 + 3; x < gx1 - 1; x += 8)
			for (let z = gz0 + 4; z < gz1 - 2; z += 9)
			{
				const h = x > mx1 ? hLot : hMain;
				box(G, F, x - 0.7, h - 0.06, z - 0.1, x + 0.7, h - 0.02, z + 0.1, [0.92, 0.96, 1.0], 't');
				this.light(k, x, z, 0xe8f0ff, 9, false, h - 0.2);
			}
		// garage sign by the stairs
		box(this.L(k, 'stationGlow'), F, 0.72 + (st.mx0 + 25) - 0.2, 1.8, -12, 0.72 + (st.mx0 + 25) - 0.18, 2.4, -10.5, [0.3, 0.55, 1.0]);
		this.stats.garageSpots += parking.length;
		st.a.parking = parking;
		st.a.garageEntry = (() => { const p = f.p((rx0 + rx1) / 2, Lv + 0.6, zt + 3); return { x: p[0], y: p[1], z: p[2], rot: f.rot + Math.PI }; })();
	}

	// ============================================================================ SHERIFF

	private buildSheriff(bi: number, b: any): void
	{
		const data = this.ctx.data;
		const f0 = new Frame(b.x, 0, b.z, b.rot || 0);
		const mz1 = b.d / 2;
		const gY = b.groundY !== undefined ? b.groundY : b.baseY + 0.8;
		const P = maxH(data, f0, -b.w / 2 - 8, mz1, b.w / 2 + 8, mz1 + 13) + 0.06;
		const Lv = maxH(data, f0, -b.w / 2, -mz1 - 6, b.w / 2 + 13, mz1) + 0.06;
		const roofY = Math.max(b.baseY + b.h, gY + 8.4);
		const F0 = Math.min(roofY - 7.6, Math.max(gY, P, Lv - 0.3) + 0.6);
		const L: StationLayout = { dept: 'sheriff', F0: F0, roofY: roofY, GY: NaN, P: P, Lv: Lv, garage: false, gx0: 0, gx1: 0, gz0: 0, gz1: 0, rx0: 0, rx1: 0, rzTop: 0, rzBot: 0 };
		const h1 = Math.min(4.2, (roofY - F0) / 2);
		const Y = [F0, F0 + h1, roofY];
		const st = this.begin(bi, b, 'sheriff', 'San Verano County Sheriff', L, Y, 0, b.w);
		const f = st.f;
		const ix0 = st.ix0, ix1 = st.ix1, iz0 = st.iz0, iz1 = st.iz1;
		const rnd = seededRnd(b.x * 11 + b.z * 5);
		const sx0 = ix1 - 8.1;
		const hole = this.core(sx0, iz0, 0, true);
		const zS = hole.z1 + LANDF;
		const sxa = sx0 - PT, sxb = sx0 + SW + PT;
		this.slabs(0, { x0: ix0, z0: iz0, x1: ix1, z1: iz1 }, hole, hole, (k) => k === 0 ? FLOOR_T : FLOOR_W);
		this.shell.mm(f, st.mx0, b.baseY, st.mz0, st.mx1, F0 - SLAB, st.mz1);
		const TAN_W = [0.86, 0.8, 0.68];
		// ---------------------------------------------------------------- F0
		const k0 = 0;
		this.wall(k0, 'x', 5, ix0, ix1, TAN_W, WALL_W, [
			{ u: -9, leo: true, label: "Sheriff's office", into: 'A' },
			{ u: 0, leo: true, label: 'Staff only', into: 'B', name: 'staff' },
			{ u: 10, leo: true, label: 'Break room', into: 'A' },
		]);
		this.wall(k0, 'z', -6, 5, iz1, TAN_W, TAN_W);
		this.wall(k0, 'z', 6, 5, iz1, WALL_W, TAN_W);
		// lobby counter + glass + gate
		this.solid(k0, 'plain', -5.8, 0, 6.6, 3.8, 1.1, 7.3, WOOD);
		this.glass(k0, 'x', 6.95, -5.8, 3.8, 1.1, 2.5);
		this.solid(k0, 'plain', -5.8, 2.5, 6.6, 3.8, this.clear(k0), 7.3, TAN_W, true);
		{
			const fr = this.F[k0].sub(0, 0, 6.95, 0);
			const hp = fr.p(3.82, 0, 0);
			this.addDoor({ kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: fr.rot, width: 5.92 - 3.82, height: 1.1, thickness: 0.05, color: WOOD, locked: true, openAngle: Math.PI / 2, group: 'station:sheriff', interior: true, label: 'Staff gate', lawEnforcementOnly: true }, 'gate');
		}
		this.desk(k0, -2.5, 5.9, Math.PI, 2);
		this.bench(k0, -5.6, 9, -5.1, 11.8, LEATHER);
		this.bench(k0, 5.1, 9, 5.6, 11.8, LEATHER);
		this.floorPatch(k0, -2.5, 8, 2.5, 12.6, [0.4, 0.28, 0.14]);
		this.board(k0, 'z', -6, 8.5, 11.5, -1, [0.86, 0.72, 0.24]);
		st.a.report = this.wp(k0, -1, 0, 8.4); st.a.report.rot = f.rot + Math.PI;
		st.a.frontDesk = this.wp(k0, -1, 0, 5.9);
		this.light(k0, 0, 9.5, 0xfff0d8, 8, false);
		// sheriff office + break room
		this.desk(k0, -13, 9.5, Math.PI, 2);
		this.shelves(k0, ix0 + 0.2, 6, ix0 + 0.6, 10.5, rnd);
		this.floorPatch(k0, -16, 7.5, -9, 12, [0.36, 0.18, 0.1]);
		this.light(k0, -13, 9, 0xfff0d8, 7, false);
		this.table(k0, 10, 8.5, 13, 10, WOOD, true);
		this.solid(k0, 'plain', 14, 0, 11.6, 19.4, 0.92, 12.5, [0.85, 0.85, 0.83]);
		this.solid(k0, 'shiny', 17.5, 0, 6, 18.5, 1.9, 6.7, STEEL);
		this.light(k0, 13, 9, 0xfff0d8, 7, false);
		// bullpen
		this.wall(k0, 'x', -3, ix0, sxa, WALL_G, WALL_W, [
			{ u: -16, leo: true, label: 'Holding', into: 'B', name: 'holding' },
			{ u: 1, w: 1.4, leo: true, label: 'Booking', into: 'B', name: 'booking' },
		]);
		this.wall(k0, 'x', -3, sxb, ix1, WALL_G, WALL_W);
		this.wall(k0, 'z', sxa + PT / 2, zS, -3, WALL_W, WALL_W);
		this.wall(k0, 'x', zS + PT / 2 + 0.01, sxb, ix1, WALL_G, WALL_G, [{ u: 17, label: 'Storage', leo: true, into: 'B' }]);
		for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) this.desk(k0, -1 + i * 3.6 + (i > 1 ? 3 : 0), -0.6 + j * 3.4, j ? Math.PI : 0, 2);
		this.light(k0, 4, 1, 0xf4f6ff, 11, false);
		// interrogation + observation
		this.wall(k0, 'z', -6, -3, 5, WALL_W, WALL_G, [{ u: 3.5, leo: true, label: 'Observation', into: 'B' }]);
		this.wall(k0, 'z', -12, -3, 5, WALL_G, [0.5, 0.5, 0.52], [
			{ u: 3.6, leo: true, label: 'Interrogation', into: 'B', name: 'int1' },
			{ u: 0.4, w: 3.0, h: 1.2, v0: 1.0, open: true },
		]);
		this.glass(k0, 'z', -12, -1.1, 1.9, 1.0, 2.2, 1);
		this.table(k0, -17.8, -0.4, -16.4, 1.4, STEEL_D, false);
		st.a.interrogation1 = this.wp(k0, -18.6, 0, 0.5);
		this.desk(k0, -9.5, 0.5, Math.PI / 2, 2);
		this.light(k0, -16.5, 1, 0xf0f0e8, 5, false);
		this.light(k0, -9, 1, 0xd0d8ff, 4, false);
		// three holding cells along the rear wall (bars at z = -7.9)
		const barZ = -7.9;
		const cxs = [ix0, -15.1, -10.55, -6.07];
		for (let i = 0; i < 3; i++)
		{
			const x0 = cxs[i], x1 = cxs[i + 1];
			if (i > 0) this.wall(k0, 'z', x0, iz0, barZ, [0.72, 0.72, 0.7], [0.72, 0.72, 0.7], [], 0.2, Math.min(2.9, this.clear(k0)));
			this.bench(k0, x0 + 0.3, iz0 + 0.1, x1 - 1.2, iz0 + 0.8, STEEL);
			this.toilet(k0, x1 - 0.6, iz0 + 0.45, 0);
			const xm = (x0 + x1) / 2;
			this.cellDoor(k0, 'x', barZ, xm - 0.5, xm + 0.5, 1, 'cell' + (i + 1));
			this.bars(k0, 'x', barZ, x0 + (i === 0 ? 0 : 0.1), x1 - 0.1, xm - 0.5, xm + 0.5);
			st.a.cells.push(this.wp(k0, xm, 0, (iz0 + barZ) / 2));
			this.light(k0, xm, (iz0 + barZ) / 2, 0xe8eef0, 4, false);
		}
		this.wall(k0, 'z', -6, iz0, -3, WALL_G, WALL_G, [{ u: -5.5, leo: true, label: 'Holding cells', into: 'A' }]);
		// booking
		this.solid(k0, 'plain', -2, 0, -7.4, 4, 1.05, -6.7, [0.55, 0.57, 0.6]);
		this.desk(k0, 1, -8.8, 0, 2);
		this.board(k0, 'z', sxa + PT / 2, -11.5, -8.5, 1, [0.82, 0.84, 0.86]);
		this.solid(k0, 'shiny', -5.4, 0, -5.4, -4.6, 1.1, -4.8, STEEL_D);
		st.a.booking = this.wp(k0, 1, 0, -5.8); st.a.booking.rot = f.rot + Math.PI;
		this.light(k0, 1, -8, 0xf4f6ff, 7, false);
		// ---------------------------------------------------------------- F1
		const k1 = 1;
		this.wall(k1, 'x', 2, ix0, ix1, WALL_W, TAN_W, [
			{ u: -12, w: 1.6, leo: true, label: 'Briefing room', into: 'A' },
			{ u: 0, leo: true, label: 'Undersheriff', into: 'A' },
			{ u: 12, leo: true, label: 'Locker room', into: 'A' },
		]);
		this.wall(k1, 'x', -1, ix0, sxa, TAN_W, WALL_G, [
			{ u: -14, leo: true, locked: true, label: 'Armory', into: 'B', name: 'armory', color: STEEL_D },
			{ u: -2, leo: true, locked: true, label: 'Evidence', into: 'B', name: 'evidence', color: STEEL_D },
		]);
		this.wall(k1, 'x', -1, sxb, ix1, TAN_W, WALL_G);
		this.wall(k1, 'z', sxa + PT / 2, zS, -1, WALL_W, WALL_W);
		this.wall(k1, 'x', zS + PT / 2 + 0.01, sxb, ix1, WALL_G, WALL_G);
		this.wall(k1, 'z', -5, 2, iz1, WALL_W, WALL_W);
		this.wall(k1, 'z', 5, 2, iz1, WALL_W, WALL_W);
		this.wall(k1, 'z', -8, iz0, -1, WALL_G, WALL_G);
		// briefing
		box(this.L(k1, 'stationGlow'), this.F[k1], ix0, 1.0, 6, ix0 + 0.03, 2.6, 10.5, [0.18, 0.4, 0.85]);
		for (let r = 0; r < 4; r++) this.table(k1, -16.5 + r * 2.6, 4, -16 + r * 2.6, 11.5, WOOD, false);
		st.a.briefing = this.wp(k1, -12, 0, 8);
		this.light(k1, -12, 8, 0xf4f6ff, 9, false);
		// undersheriff
		this.desk(k1, 0, 9, Math.PI, 2);
		this.light(k1, 0, 8, 0xfff0d8, 6, false);
		// locker room
		this.lockers(k1, 18, iz1 - 0.6, 12, Math.PI, [0.5, 0.4, 0.22]);
		this.bench(k1, 8, 7, 16, 7.4, WOOD);
		this.light(k1, 12, 8, 0xf4f6ff, 7, false);
		// armory
		for (let i = 0; i < 3; i++)
		{
			const xr = ix0 + 0.4 + i * 2.4;
			this.solid(k1, 'metal', xr, 0, iz0 + 0.1, xr + 2.0, 2.0, iz0 + 0.6, STEEL_D);
			for (let n = 0; n < 5; n++) box(this.L(k1, 'plain'), this.F[k1], xr + 0.2 + n * 0.36, 0.8, iz0 + 0.6, xr + 0.26 + n * 0.36, 1.85, iz0 + 0.7, BLACK);
		}
		this.shelves(k1, -9.8, -10, -8.4, -3, rnd);
		st.a.armory = this.wp(k1, -14, 0, -2.5);
		this.light(k1, -14, -7, 0xf4f6ff, 7, false);
		// evidence
		for (let i = 0; i < 4; i++) this.shelves(k1, -6.5 + i * 2.6, -11, -5.9 + i * 2.6, -3.5, rnd);
		st.a.evidence = this.wp(k1, -2, 0, -2);
		this.light(k1, 0, -7, 0xf4f6ff, 8, false);
		this.light(k1, 0, 0.5, 0xf4f6ff, 9, false);
		// ---------------------------------------------------------------- facade + exterior
		const yb = b.baseY;
		this.facade(yb, [0, 1], 1.4, 3.2, [
			{ side: 0, u: -1, w: 2.2, h: 2.7, k: 0, label: 'Sheriff', double: true, name: 'entrance' },
			{ side: 2, u: -1, w: 1.4, h: DOOR_H, k: 0, label: 'Sally port', leo: true, name: 'sally' },
		], 2.8);
		this.sheriffExterior(st, rnd);
		this.finish(['COUNTY SHERIFF', 'SAN VERANO COUNTY'], '#f2d48a');
	}

	private sheriffExterior(st: Station, rnd: () => number): void
	{
		const f = st.f, L = st.L, F0 = L.F0, P = L.P, Lv = L.Lv;
		const A = this.B('plain');
		const mx0 = st.mx0, mx1 = st.mx1, mz0 = st.mz0, mz1 = st.mz1;
		// front parking + walkway
		this.pad('plain', mx0 - 8, mz1, mx1 + 8, mz1 + 13, P, ASPH, 1.2);
		box(A, f, -4, P, mz1, 2, P + 0.12, mz1 + 13, [0.66, 0.64, 0.6], 'b');
		const parking: any[] = [];
		for (let x = mx0 - 6; x <= mx1 + 6; x += 2.8)
		{
			if (x > -6 && x < 4) continue;
			this.stall(-1, x, mz1 + 9.6, Math.PI, parking, LINE_W, P);
		}
		st.a.parking = parking;
		// entrance porch + steps + canopy + sign
		const rise = F0 - P;
		box(A, f, -5, P - 0.3, mz1, 3, F0, mz1 + 2.2, STONE_L);
		this.shell.mm(f, -5, P - 0.3, mz1, 3, F0, mz1 + 2.2);
		if (rise > 0.08)
		{
			const ns = Math.ceil(rise / 0.16), tr = 0.32;
			for (let i = 0; i < ns; i++)
			{
				const y = F0 - rise * (i + 1) / ns;
				if (y <= P + 0.01) continue;
				box(A, f, -4, P - 0.3, mz1 + 2.2 + i * tr, 2, y, mz1 + 2.2 + (i + 1) * tr, i % 2 ? STONE_L : mul(STONE_L, 0.94), 'b');
			}
			this.shell.ramp(f, -1, 3, mz1 + 2.2, F0, mz1 + 2.2 + ns * tr, P);
		}
		box(A, f, -5.4, F0 + 3.1, mz1, 3.4, F0 + 3.4, mz1 + 2.6, [0.3, 0.22, 0.14]);
		for (const x of [-5.1, 3.1]) { box(A, f, x - 0.15, F0, mz1 + 2.2, x + 0.15, F0 + 3.1, mz1 + 2.5, [0.3, 0.22, 0.14]); this.shell.mm(f, x - 0.15, F0, mz1 + 2.2, x + 0.15, F0 + 3.1, mz1 + 2.5); }
		this.sign(f, -1, F0 + 3.75, mz1 + 0.04, 7, 0.875, 0.5, 1.0);
		this.sign(f, -1, st.Y[st.levels] - 0.7, mz1 + 0.04, 6, 0.75, 0.0, 0.5);
		this.light(-1, -1, mz1 + 1.6, 0xfff0cc, 9, true, F0 + 3.0);
		this.flagPole(mx0 - 4, P, mz1 + 3, [0.15, 0.25, 0.65]);
		this.flagPole(mx1 + 4, P, mz1 + 3, [0.6, 0.45, 0.15]);
		// rear apron + sally landing
		this.pad('plain', mx0, mz0 - 6, mx1, mz0, Lv, CONC, 1.2);
		const sx = 1;
		const lift = F0 - Lv;
		if (lift > 0.05)
		{
			box(A, f, sx - 1.8, Lv - 0.3, mz0 - 1.6, sx + 1.8, F0, mz0, CONC);
			this.shell.mm(f, sx - 1.8, Lv - 0.3, mz0 - 1.6, sx + 1.8, F0, mz0);
			const len = Math.max(1.2, lift * 8);
			this.shell.ramp(f, sx, 1.8, mz0 - 1.6, F0, mz0 - 1.6 - len, Lv);
			A.face([f.p(sx - 1.8, F0, mz0 - 1.6), f.p(sx + 1.8, F0, mz0 - 1.6), f.p(sx + 1.8, Lv, mz0 - 1.6 - len), f.p(sx - 1.8, Lv, mz0 - 1.6 - len)], [0, 1, 0], Z4, CONC);
		}
		{
			const p = f.p(sx + 5, Lv + 0.6, mz0 - 3.6);
			st.a.sally = { x: p[0], y: p[1], z: p[2], rot: f.rot + Math.PI / 2 };
			st.a.sallyDoor = this.wp(0, sx, 0, mz0 - 0.8);
		}
		// side impound yard
		this.pad('plain', mx1, mz0 - 6, mx1 + 13, mz1, Lv, ASPH, 1.2);
		const ix0 = mx1 + 0.6, ix1 = mx1 + 12.5, iz0 = mz0 - 5.5, iz1 = mz1 - 0.5;
		this.fence(ix0, iz0, ix1, iz1, Lv, (ix0 + ix1) / 2 - 3, (ix0 + ix1) / 2 + 3);
		let n = 0;
		for (let z = iz0 + 3.2; z < iz1 - 2.6; z += 5.6)
			for (let x = ix0 + 2.0; x < ix1 - 1.5; x += 3.2)
			{
				const p = f.p(x, Lv + 0.6, z);
				if (rnd() < 0.4 && n < 4) { this.wreck(x, z, Lv, [[0.3, 0.3, 0.32], [0.6, 0.15, 0.1], [0.85, 0.85, 0.8], [0.2, 0.3, 0.5]][n], rnd); n++; }
				else st.a.impound.push({ x: p[0], y: p[1], z: p[2], rot: f.rot });
			}
		{
			const p = f.p((ix0 + ix1) / 2, Lv + 0.6, iz1 + 3);
			st.a.impoundGate = { x: p[0], y: p[1], z: p[2], rot: f.rot + Math.PI };
		}
		this.lampPost(mx0 - 7, mz1 + 6, P);
		this.lampPost(mx1 + 7, mz1 + 6, P);
	}
}

// --------------------------------------------------------------------------------- helpers

function seededRnd(seed: number): () => number
{
	let s = (Math.floor(Math.abs(seed)) % 2147483646) + 1;
	return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

/** Two sign bands: top half = big name (line 0), bottom half = second line. */
function stationSignTexture(lines: string[], color: string): THREE.Texture
{
	return canvasTexture(2048, (g, s) =>
	{
		g.clearRect(0, 0, s, 512);
		g.textAlign = 'center'; g.textBaseline = 'middle';
		g.fillStyle = color;
		g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 8;
		const fit = (text: string, size: number, y: number) =>
		{
			let fs = size;
			g.font = 'bold ' + fs + 'px Georgia, "Times New Roman", serif';
			while (g.measureText(text).width > s * 0.92 && fs > 40) { fs -= 8; g.font = 'bold ' + fs + 'px Georgia, "Times New Roman", serif'; }
			g.strokeText(text, s / 2, y);
			g.fillText(text, s / 2, y);
		};
		fit(lines[0] || '', 190, 128);
		fit(lines[1] || '', 170, 384);
	}, 512);
}

// ------------------------------------------------------------------------------------ runtime

/** Lazy floor visibility + floor colliders, like HotelRuntime / ClubRuntime (0.15 s cadence). */
export class StationRuntime implements IUpdatable
{
	public updateOrder: number = 9;
	public stats = { visibleLevels: 0, activeBodies: 0 };
	private ctx: RealismCtx;
	private stations: Station[];
	private acc = 1;
	private cam = new THREE.Vector3();

	constructor(ctx: RealismCtx, stations: Station[])
	{
		this.ctx = ctx;
		this.stations = stations;
	}

	public update(timestep: number, unscaledTimeStep: number): void
	{
		this.acc += unscaledTimeStep || timestep || 0.016;
		if (this.acc < 0.15) return;
		this.acc = 0;
		this.tick();
	}

	public tick(): void
	{
		const world: any = this.ctx.world;
		const pw = world.physicsWorld;
		if (world.camera && world.camera.getWorldPosition) world.camera.getWorldPosition(this.cam);
		const pts: number[][] = [[this.cam.x, this.cam.y, this.cam.z, 1]];
		const chars: any[] = world.characters || [];
		for (let i = 0; i < chars.length; i++) { const p = chars[i] && chars[i].position; if (p) pts.push([p.x, p.y, p.z, 0]); }
		const vehs: any[] = world.vehicles || [];
		for (let i = 0; i < vehs.length; i++)
		{
			const v = vehs[i];
			const p = v && v.collision ? v.collision.position : (v && v.position);
			if (p) pts.push([p.x, p.y, p.z, 2]);
		}
		const interiors = this.ctx.preset.interiors !== false;
		const near = Math.max(30, ((this.ctx.preset as any).interiorDistance || 30) + 10);
		let vis = 0, bodies = 0;
		for (let si = 0; si < this.stations.length; si++)
		{
			const st = this.stations[si];
			const want: boolean[] = [], coll: boolean[] = [];
			for (let k = 0; k < st.levels; k++) { want.push(false); coll.push(false); }
			const co = Math.cos(st.f.rot), sn = Math.sin(st.f.rot);
			for (let i = 0; i < pts.length; i++)
			{
				const p = pts[i];
				const dx = p[0] - st.b.x, dz = p[2] - st.b.z;
				const lx = dx * co - dz * sn, lz = dx * sn + dz * co;
				const inMain = lx > st.mx0 - 0.6 && lx < st.mx1 + 0.6 && lz > st.mz0 - 0.6 && lz < st.mz1 + 0.6;
				const inGarage = st.L.garage && lx > st.L.gx0 - 1 && lx < st.L.rx1 + 2 && lz > st.L.gz0 - 1 && lz < st.L.rzTop + 4 && p[1] < st.L.F0 + 0.5;
				if (inMain && p[1] > st.Y[0] - 3 && p[1] < st.Y[st.levels] + 3)
				{
					const k = floorIndex(st, p[1]);
					for (let j = k - 1; j <= k + 1; j++) if (j >= 0 && j < st.levels) { want[j] = true; coll[j] = true; }
				}
				else if (inGarage)
				{
					want[0] = true; coll[0] = true;
				}
				else
				{
					const dist = Math.sqrt(lx * lx + lz * lz) - Math.max(st.b.w, st.b.d) / 2;
					if (p[3] === 1 && interiors && dist < near && p[1] < st.Y[st.ground] + 8) want[st.ground] = true;
					if (dist < 10 && p[1] < st.Y[st.ground] + 3) coll[st.ground] = true;
				}
			}
			for (let k = 0; k < st.levels; k++)
			{
				if (st.groups[k].visible !== want[k]) st.groups[k].visible = want[k];
				st.visible[k] = want[k];
				if (want[k]) vis++;
				if (coll[k] !== st.bodyOn[k])
				{
					if (coll[k]) pw.addBody(st.bodies[k]); else pw.remove(st.bodies[k]);
					st.bodyOn[k] = coll[k];
				}
				if (st.bodyOn[k]) bodies++;
			}
		}
		this.stats.visibleLevels = vis;
		this.stats.activeBodies = bodies;
	}
}

function floorIndex(st: Station, y: number): number
{
	let k = 0;
	while (k < st.levels - 1 && st.Y[k + 1] <= y + 0.5) k++;
	return k;
}

// ----------------------------------------------------------------------------------------- API

function localOf(st: Station, x: number, z: number): number[]
{
	const co = Math.cos(st.f.rot), sn = Math.sin(st.f.rot);
	const dx = x - st.b.x, dz = z - st.b.z;
	return [dx * co - dz * sn, dx * sn + dz * co];
}

export interface StationsApi
{
	stations: Station[];
	runtime: StationRuntime;
	stats: any;
	station(dept: string): Station;
	reportSpot(dept: string): CPoint;
	parkingSpots(dept: string): CPoint[];
	bookingSpot(dept: string): CPoint;
	sallyPort(dept: string): CPoint;
	cellSpot(dept: string, i: number): CPoint;
	impoundSpots(dept: string): CPoint[];
	nearest(x: number, z: number): Station;
	floorAt(x: number, y: number, z: number): number;
	inside(x: number, y: number, z: number): Station;
	anchor(dept: string, name: string): any;
	garageSpawns: boolean;
}

function makeApi(stations: Station[], runtime: StationRuntime, stats: any, garageSpawns: boolean): StationsApi
{
	const by = (dept: string) =>
	{
		const d = dept === 'sheriff' ? 'sheriff' : 'police';
		for (let i = 0; i < stations.length; i++) if (stations[i].dept === d) return stations[i];
		return null;
	};
	const copy = (p: any): CPoint => p ? { x: p.x, y: p.y, z: p.z, rot: p.rot || 0 } : null;
	const api: StationsApi = {
		stations: stations, runtime: runtime, stats: stats, garageSpawns: garageSpawns,
		station: by,
		reportSpot: (dept) => { const s = by(dept); return s ? copy(s.a.report) : null; },
		parkingSpots: (dept) => { const s = by(dept); return s ? (s.a.parking || []).map(copy) : []; },
		bookingSpot: (dept) => { const s = by(dept); return s ? copy(s.a.booking) : null; },
		sallyPort: (dept) => { const s = by(dept); return s ? copy(s.a.sally) : null; },
		cellSpot: (dept, i) => { const s = by(dept); if (!s || !s.a.cells.length) return null; return copy(s.a.cells[((i % s.a.cells.length) + s.a.cells.length) % s.a.cells.length]); },
		impoundSpots: (dept) => { const s = by(dept); return s ? (s.a.impound || []).map(copy) : []; },
		anchor: (dept, name) => { const s = by(dept); return s && s.a[name] ? s.a[name] : null; },
		nearest: (x, z) =>
		{
			let best: Station = null, bd = 1e18;
			for (let i = 0; i < stations.length; i++) { const s = stations[i]; const d = (s.b.x - x) * (s.b.x - x) + (s.b.z - z) * (s.b.z - z); if (d < bd) { bd = d; best = s; } }
			return best;
		},
		inside: (x, y, z) =>
		{
			for (let i = 0; i < stations.length; i++)
			{
				const s = stations[i];
				const l = localOf(s, x, z);
				if (l[0] > s.mx0 && l[0] < s.mx1 && l[1] > s.mz0 && l[1] < s.mz1 && y > s.Y[0] - 1.5 && y < s.Y[s.levels] + 0.5) return s;
				if (s.L.garage && l[0] > s.L.gx0 && l[0] < s.L.gx1 && l[1] > s.L.gz0 && l[1] < s.L.gz1 && y > s.L.GY - 1 && y < s.L.F0 - 0.2) return s;
			}
			return null;
		},
		floorAt: (x, y, z) =>
		{
			const s = api.inside(x, y, z);
			if (!s) return NaN;
			let best = s.Y[0];
			for (let k = 0; k < s.levels; k++) if (s.Y[k] <= y + 0.3) best = s.Y[k];
			return best;
		},
	};
	return api;
}

/**
 * RealismWorldBuilder hook: builds the renovated police + sheriff stations. Call after the hotels
 * and clubs and before ctx.doors.finalize(). Idempotent. Sets (world as any).realismPoliceStations.
 */
export function buildPoliceStations(ctx: RealismCtx): StationsApi
{
	const w: any = ctx.world;
	if (w.realismPoliceStations) return w.realismPoliceStations;
	const cfg = settings(ctx.cfg);
	let api: StationsApi = null;
	try
	{
		if (!cfg.enabled) throw new Error('disabled');
		const builder = new StationBuilder(ctx);
		const stations = builder.build();
		const runtime = new StationRuntime(ctx, stations);
		if (typeof w.registerUpdatable === 'function') w.registerUpdatable(runtime);
		api = makeApi(stations, runtime, builder.stats, cfg.garageSpawns);
		// map markers (developer A's map; optional)
		const map = w.realismMap;
		if (map && typeof map.addMarker === 'function')
		{
			for (let i = 0; i < stations.length; i++)
			{
				const s = stations[i];
				try { map.addMarker({ id: 'station:' + s.dept, x: s.b.x, z: s.b.z, kind: s.dept, label: s.dept === 'police' ? 'Police Department' : 'County Sheriff' }); } catch (e) { /* map optional */ }
				// [merge] developer A's auto marker for the old landmark station ('police:<landmark index>') is replaced by this one
				if (typeof map.removeMarker === 'function') { const lm = map.landmarks || []; for (let li = 0; li < lm.length; li++) if (lm[li] && lm[li].kind === 'police' && (lm[li].x - s.b.x) * (lm[li].x - s.b.x) + (lm[li].z - s.b.z) * (lm[li].z - s.b.z) < 150 * 150) try { map.removeMarker('police:' + li); } catch (e) { /* */ } }
				if (s.a.impoundGate) try { map.addMarker({ id: 'impound:' + s.dept, x: s.a.impoundGate.x, z: s.a.impoundGate.z, kind: 'impound', label: 'Impound lot' }); } catch (e) { /* */ }
			}
		}
	}
	catch (e)
	{
		if ((e as any).message !== 'disabled') console.warn('[Realism] police stations failed', e);
		api = makeApi([], null, null, false);
	}
	w.realismPoliceStations = api;
	return api;
}
