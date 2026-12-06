/*
 * RealismMountainHomes.ts  [G]
 * ----------------------------
 * Buyable mountainside homes on Verano Peak (Summit Road): 4 three-storey mansions (30 x 20 m, the
 * police department's scale) and 8 two-storey mountain homes (16 x 12 m), on the fixed lots of
 * RealismMountainLots.ts.
 *
 *  - prepareMountainHomes(data)   data phase, after assignClubs / preparePoliceStations: validates the
 *    lots, benches the terrain (pad + driveway, blended skirt) and appends one data building per home
 *    (kind 'house', custom 'mhome', rrMountainHome = { key, kind, padY, roadY, lot, ... }). Appended
 *    LAST, so no older building index moves; RealismProperties lists them ('b' + index).
 *  - buildMountainHomes(ctx)      build phase, before ctx.doors.finalize(): exterior shell per home
 *    (stone plinth down to the slope, cantilevered decks on steel posts, glass rear walls, roof terrace
 *    on the mansions, garage with a roll-up door, paved apron + driveway), one merged geometry per
 *    material; interiors per storey (walls, furniture the hotel way + interaction anchors incl.
 *    wardrobes, stairs with ramp colliders, ceiling lights as ctx.lightSpots) in lazy groups/bodies
 *    toggled by MountainHomesRuntime (like StationRuntime). Doors through the DoorSystem API only:
 *    front door + garage in group 'b<index>' (locked until bought, then yours to lock with L),
 *    room doors interior.
 *
 * (world as any).realismMountainHomes = { homes: [...], stats, runtime, spawnFor(buildingIndex) }
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx, addMesh } from './RealismContext';
import { AccumSet, GeoAccum, Frame, box, cyl, wallPieces, Opening, wallBand, wallJambs, flatRect, GEO_AUDIT } from './RealismGeometry';
import { fixRect, JOINT } from './RealismInteriorKit';   // [K] bathroom audit
import { ShapeList } from './RealismClubBuilding';
import { IUpdatable } from '../interfaces/IUpdatable';
import { MountainLot, LOT_SPECS, resolveMountainLots, checkMountainLot, levelMountainLot, lotWp, DRIVE_W } from './RealismMountainLots';

// ------------------------------------------------------------------------------------------ data phase

const NAMES_M = ['Summit Ridge Estate', 'Eagle Crest Manor', 'Cloudview Villa', 'Granite Point Residence'];
const NAMES_H = ['Pinecrest Cabin', 'Hawk Hollow', 'Aspen Lookout', 'Cedar Bluff', 'Juniper Rise', 'Timberline House', 'Stonepine Retreat', 'Foxglove Chalet'];

export interface KindPlan { W: number; D: number; levels: number; FH: number; hx0: number; hx1: number; }
export const KIND_PLAN: { [k: string]: KindPlan } = {
	mansion: { W: 30, D: 20, levels: 3, FH: 3.6, hx0: -3, hx1: 4.2 },
	home: { W: 16, D: 12, levels: 2, FH: 3.2, hx0: -1.6, hx1: 1.6 },
};

/** Garage / driveway centre line per kind (local x). */
const DRIVE_X: { [k: string]: number } = { mansion: 9.6, home: 4.4 };

export function prepareMountainHomes(data: any): any[]
{
	if (data.mountainHomes) return data.mountainHomes;
	const out: any[] = [];
	let lots: MountainLot[] = [];
	try { lots = resolveMountainLots(data).map((l) => { l.dx = DRIVE_X[l.kind] || 0; return l; }); }
	catch (e) { console.warn('[Realism] mountain lots failed', e); }
	// the garage offset must still fit: re-check, fall back to a centred drive
	const ok: MountainLot[] = [];
	for (const L of lots)
	{
		let c = checkMountainLot(data, L, ok);
		if (!c.ok) { L.dx = 0; c = checkMountainLot(data, L, ok); }
		if (!c.ok) { console.warn('[Realism] mountain lot ' + L.key + ' skipped: ' + c.reason); continue; }
		L.padY = c.padY; L.roadY = c.roadY; L.clearance = c.clearance; L.road = c.road; L.cut = c.cut; L.fill = c.fill;
		ok.push(L);
	}
	let im = 0, ih = 0;
	for (const L of ok)
	{
		const P = KIND_PLAN[L.kind];
		try { levelMountainLot(data, L, L.padY, L.roadY); } catch (e) { console.warn('[Realism] leveling ' + L.key + ' failed', e); }
		const name = L.kind === 'mansion' ? NAMES_M[im++ % NAMES_M.length] : NAMES_H[ih++ % NAMES_H.length];
		const b: any = {
			x: L.x, z: L.z, w: P.W, d: P.D, h: P.levels * P.FH + 0.9, rot: L.rot,
			baseY: L.padY - 0.3, groundY: L.padY,
			style: 'plain', tint: L.kind === 'mansion' ? [0.86, 0.85, 0.82] : [0.62, 0.48, 0.34],
			roof: 'flat', roofTint: [0.2, 0.2, 0.22],
			collide: true, kind: 'house', sub: 'living', floors: P.levels, enterable: true,
			id: data.buildings.length, custom: 'mhome', role: 'mhome', label: name,
			closed: false, boarded: false, condition: 1, district: undefined,
		};
		b.fixedBase = true;
		b.rrMountainHome = { key: L.key, kind: L.kind, padY: L.padY, roadY: L.roadY, lot: L, name: name, counts: homeCounts(L.kind) };
		data.buildings.push(b);
		out.push(b);
	}
	data.mountainHomes = out;
	data.mountainLots = ok;
	return out;
}

// ------------------------------------------------------------------------------------------ build phase

type RoomType = 'living' | 'kitchen' | 'den' | 'garage' | 'bed' | 'master' | 'bath' | 'lounge';
interface RoomDef { side: number; part: string; type: RoomType; ensuite?: boolean; open?: boolean; }
interface Room extends RoomDef { x0: number; z0: number; x1: number; z1: number; k: number; id: number; bath?: number[]; door?: number; }

const LAYOUT: { [k: string]: RoomDef[][] } = {
	mansion: [
		[{ side: -1, part: 'rear', type: 'living', open: true }, { side: 1, part: 'rear', type: 'kitchen', open: true }, { side: -1, part: 'front', type: 'den', ensuite: true }, { side: 1, part: 'front', type: 'garage' }],
		[{ side: -1, part: 'rear', type: 'bed', ensuite: true }, { side: 1, part: 'rear', type: 'bed', ensuite: true }, { side: -1, part: 'front', type: 'bed', ensuite: true }, { side: 1, part: 'front', type: 'bed', ensuite: true }],
		[{ side: -1, part: 'all', type: 'master', ensuite: true }, { side: 1, part: 'all', type: 'lounge' }],
	],
	home: [
		[{ side: -1, part: 'rear', type: 'living', open: true }, { side: 1, part: 'rear', type: 'kitchen', open: true }, { side: -1, part: 'front', type: 'bed' }, { side: 1, part: 'front', type: 'bath' }],
		[{ side: -1, part: 'rear', type: 'bed', ensuite: true }, { side: 1, part: 'rear', type: 'bed', ensuite: true }, { side: -1, part: 'front', type: 'bed' }, { side: 1, part: 'front', type: 'bath' }],
	],
};

/** Beds / baths per kind (from LAYOUT), for the listings. */
export function homeCounts(kind: string): { beds: number; baths: number }
{
	let beds = 0, baths = 0;
	for (const lv of LAYOUT[kind] || []) for (const r of lv)
	{
		if (r.type === 'bed' || r.type === 'master') beds++;
		if (r.type === 'bath') baths++;
		if (r.ensuite) baths++;
	}
	return { beds: beds, baths: baths };
}

const T = 0.25, TI = 0.12, SLAB = 0.25, DOOR_W = 0.9, DOOR_H = 2.1;
const C = {
	stucco: [0.9, 0.89, 0.86], wood: [0.55, 0.38, 0.24], woodDark: [0.36, 0.25, 0.16], stone: [0.47, 0.45, 0.42], stoneDark: [0.36, 0.35, 0.33],
	roof: [0.22, 0.22, 0.24], steel: [0.18, 0.19, 0.2], glassTint: [0.55, 0.68, 0.74], wallIn: [0.93, 0.92, 0.89], wallBath: [0.82, 0.88, 0.9],
	ceil: [0.96, 0.96, 0.95], floorWood: [0.62, 0.46, 0.3], floorTile: [0.78, 0.78, 0.76], floorGarage: [0.5, 0.5, 0.5], deck: [0.5, 0.36, 0.24],
	paving: [0.42, 0.42, 0.43], trim: [0.25, 0.25, 0.26], white: [0.95, 0.95, 0.94], fabric: [0.32, 0.38, 0.46], fabric2: [0.62, 0.55, 0.45],
	counter: [0.2, 0.2, 0.22], cab: [0.88, 0.87, 0.84], chrome: [0.75, 0.77, 0.8], black: [0.08, 0.08, 0.09], bedding: [0.88, 0.86, 0.8], rug: [0.55, 0.45, 0.4],
	glow: [1, 0.95, 0.85], green: [0.3, 0.45, 0.28],
};

function mul(c: number[], k: number): number[] { return [c[0] * k, c[1] * k, c[2] * k]; }
function clamp(v: number, a: number, b: number): number { return v < a ? a : (v > b ? b : v); }

interface WOp extends Opening { glass?: boolean; door?: string; label?: string; }

export interface MountainHome
{
	b: any; bi: number; key: string; kind: string; name: string;
	f: Frame; F: Frame[]; Y: number[]; P: KindPlan; L: MountainLot;
	groups: THREE.Group[]; bodies: CANNON.Body[]; bodyOn: boolean[]; shell: CANNON.Body;
	rooms: Room[]; spawn: { x: number; y: number; z: number; ry: number }; sign: { x: number; y: number; z: number; ry: number };
	front: { x: number; y: number; z: number };
	stats: { trisExterior: number; trisInterior: number; drawsExterior: number; drawsInterior: number; shellShapes: number; levelShapes: number; doors: number; anchors: number; lights: number };
	l2z0: number;
}

export class MountainHomesBuilder
{
	public homes: MountainHome[] = [];
	public stats = { homes: 0, mansions: 0, small: 0, doors: 0, anchors: 0, lightSpots: 0, trisMax: { mansion: 0, home: 0 }, drawsMax: { mansion: 0, home: 0 } };
	private ctx: RealismCtx;
	private bodyMat = new CANNON.Material('mountainHomeMat');
	private h: MountainHome;
	private X: AccumSet;          // exterior
	private I: AccumSet[];        // interior per level
	private shell: ShapeList;
	private lv: ShapeList[];

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.bodyMat.friction = 0.3;
		const mats: any = ctx.mats;
		if (!mats.glassPane)
		{
			const m = new THREE.MeshPhongMaterial({ vertexColors: THREE.VertexColors, transparent: true, opacity: 0.32, shininess: 90, specular: 0x999999, side: THREE.FrontSide, depthWrite: false } as any);
			try { const w: any = ctx.world; if (w.sky && w.sky.csm) w.sky.csm.setupMaterial(m); } catch (e) { /* unlit */ }
			mats.glassPane = m;
		}
		if (!mats.stationGlow) { const m = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors } as any); m.name = 'stationGlow'; mats.stationGlow = m; }
	}

	public build(): MountainHome[]
	{
		const data: any = this.ctx.data;
		const list: any[] = data.mountainHomes || [];
		for (let i = 0; i < list.length; i++)
		{
			const b = list[i];
			try { this.home(b, data.buildings.indexOf(b)); }
			catch (e) { console.warn('[Realism] mountain home ' + (b.label || i) + ' failed', e); }
		}
		return this.homes;
	}

	// -------------------------------------------------------------------- one home

	private home(b: any, bi: number): void
	{
		const mh = b.rrMountainHome, P = KIND_PLAN[mh.kind], L: MountainLot = mh.lot;
		const F0 = mh.padY + 0.12;
		const Y: number[] = [];
		for (let k = 0; k <= P.levels; k++) Y.push(F0 + k * P.FH);
		const f = new Frame(b.x, 0, b.z, b.rot);
		const F: Frame[] = Y.map((y) => new Frame(b.x, y, b.z, b.rot));
		const groups: THREE.Group[] = [];
		for (let k = 0; k < P.levels; k++) { const g = new THREE.Group(); g.name = 'mhome:' + mh.key + ':L' + k; g.visible = false; g.matrixAutoUpdate = false; this.ctx.world.graphicsWorld.add(g); groups.push(g); }
		this.h = {
			b: b, bi: bi, key: mh.key, kind: mh.kind, name: mh.name, f: f, F: F, Y: Y, P: P, L: L,
			groups: groups, bodies: [], bodyOn: [], shell: null, rooms: [], spawn: null, sign: null, front: null,
			stats: { trisExterior: 0, trisInterior: 0, drawsExterior: 0, drawsInterior: 0, shellShapes: 0, levelShapes: 0, doors: 0, anchors: 0, lights: 0 },
			l2z0: mh.kind === 'mansion' ? -2 : -P.D / 2,
		};
		this.X = new AccumSet();
		this.I = [];
		this.lv = [];
		for (let k = 0; k < P.levels; k++) { this.I.push(new AccumSet()); this.lv.push(new ShapeList()); }
		this.shell = new ShapeList();
		this.site();
		this.plinth();
		this.slabs();
		this.exteriorWalls();
		this.decks();
		this.roof();
		this.layoutRooms();
		this.interiorWalls();
		this.stairs();
		for (const r of this.h.rooms) this.furnish(r);
		this.finish();
	}

	/** Footprint of level k in house-local coords. */
	private levelRect(k: number): number[]
	{
		const P = this.h.P;
		const z0 = k === 2 && this.h.kind === 'mansion' ? this.h.l2z0 : -P.D / 2;
		return [-P.W / 2, z0, P.W / 2, P.D / 2];
	}

	private ceilH(k: number): number { return this.h.P.FH - SLAB; }

	private hole(k: number): number[] | null
	{
		// stair hole in the slab at Y[k] (k >= 1)
		if (this.h.kind === 'mansion')
		{
			if (k === 1) return [2.75, -2.35, 4.14, 3.95];
			if (k === 2) return [1.45, -1.75, 2.85, 3.95];
			return null;
		}
		return k === 1 ? [0.2, -2.35, 1.54, 3.15] : null;
	}

	// -------------------------------------------------------------------- site: apron, driveway, path

	private site(): void
	{
		const h = this.h, data: any = this.ctx.data, sp = LOT_SPECS[h.kind], L = h.L;
		const pave = this.X.get('plain');
		const zf = sp.D / 2 + sp.apron;
		// apron: from the front wall to the apron edge, full width (follows the leveled terrain)
		const strip = (x0: number, x1: number, z0: number, z1: number, col: number[]) =>
		{
			const nx = Math.max(1, Math.ceil((x1 - x0) / 3)), nz = Math.max(1, Math.ceil((z1 - z0) / 3));
			for (let i = 0; i < nx; i++)
				for (let j = 0; j < nz; j++)
				{
					const xa = x0 + (x1 - x0) * i / nx, xb = x0 + (x1 - x0) * (i + 1) / nx;
					const za = z0 + (z1 - z0) * j / nz, zb = z0 + (z1 - z0) * (j + 1) / nz;
					const pts = [[xa, za], [xb, za], [xb, zb], [xa, zb]].map((q) => { const w = lotWp(L, q[0], q[1]); return [w[0], data.heightAt(w[0], w[1]) + 0.045, w[1]]; });
					pave.face(pts, [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], col);
				}
		};
		strip(-sp.W / 2 + 0.5, sp.W / 2 - 0.5, sp.D / 2 + 0.02, zf, C.paving);
		strip(L.dx - DRIVE_W / 2, L.dx + DRIVE_W / 2, zf, zf + L.drive + 0.5, mul(C.paving, 0.92));
		// spawn (on the apron in front of the door) and the For Sale sign spot (apron corner by the drive)
		const dz = sp.D / 2 + 2.2;
		const sx = h.kind === 'mansion' ? 0.6 : -0.2;
		const s = lotWp(L, sx, dz);
		h.spawn = { x: s[0], y: data.heightAt(s[0], s[1]) + 0.9, z: s[1], ry: L.rot + Math.PI };
		const sg = lotWp(L, L.dx + (L.dx > 0 ? -1 : 1) * (DRIVE_W / 2 + 1.4), zf + Math.min(2.5, L.drive * 0.6));
		h.sign = { x: sg[0], y: data.heightAt(sg[0], sg[1]), z: sg[1], ry: L.rot };
		const fr = lotWp(L, sx, sp.D / 2 + 0.6);
		h.front = { x: fr[0], y: h.Y[0], z: fr[1] };
	}

	// -------------------------------------------------------------------- stone plinth down to the slope

	private plinth(): void
	{
		const h = this.h, data: any = this.ctx.data, P = h.P, f = h.f;
		const top = h.Y[0] - SLAB;
		const A = this.X.get('plain');
		const W2 = P.W / 2, D2 = P.D / 2;
		const sides = [[-W2, -D2, W2, -D2, 0, -1], [W2, -D2, W2, D2, 1, 0], [W2, D2, -W2, D2, 0, 1], [-W2, D2, -W2, -D2, -1, 0]];
		let lowest = top;
		for (const s of sides)
		{
			const len = Math.hypot(s[2] - s[0], s[3] - s[1]);
			const n = Math.max(1, Math.ceil(len / 2));
			for (let i = 0; i < n; i++)
			{
				const t0 = i / n, t1 = (i + 1) / n;
				const xa = s[0] + (s[2] - s[0]) * t0, za = s[1] + (s[3] - s[1]) * t0;
				const xb = s[0] + (s[2] - s[0]) * t1, zb = s[1] + (s[3] - s[1]) * t1;
				const wa = f.p(xa, 0, za), wb = f.p(xb, 0, zb);
				const ga = Math.min(top - 0.05, data.heightAt(wa[0], wa[2]) - 0.35), gb = Math.min(top - 0.05, data.heightAt(wb[0], wb[2]) - 0.35);
				lowest = Math.min(lowest, ga, gb);
				const nn = f.n(s[4], 0, s[5]);
				const o = 0.05;
				A.face([f.p(xa + s[4] * o, ga, za + s[5] * o), f.p(xb + s[4] * o, gb, zb + s[5] * o), f.p(xb + s[4] * o, top, zb + s[5] * o), f.p(xa + s[4] * o, top, za + s[5] * o)], nn, [[0, 0], [0, 0], [0, 0], [0, 0]], (i % 2) ? C.stone : mul(C.stone, 0.94));
			}
		}
		// stone band courses (visual)
		for (let y = top - 0.6; y > lowest + 0.3; y -= 1.2) box(A, f, -W2 - 0.08, y - 0.05, -D2 - 0.08, W2 + 0.08, y + 0.05, -D2 - 0.02, C.stoneDark, 'b');
		// colliders: plinth walls from the lowest ground to the slab
		const hy = (top - lowest) / 2, cy = (top + lowest) / 2;
		this.shell.box(f, 0, cy, -D2, W2, hy, T / 2);
		this.shell.box(f, 0, cy, D2, W2, hy, T / 2);
		this.shell.box(f, -W2, cy, 0, T / 2, hy, D2);
		this.shell.box(f, W2, cy, 0, T / 2, hy, D2);
		// garage threshold ramp: apron -> slab top
		const sp = LOT_SPECS[h.kind];
		void sp;
		const gx = h.L.dx;
		const z1 = P.D / 2 + 1.4;
		const gw = f.p(gx, 0, z1);
		const ay = data.heightAt(gw[0], gw[2]) + 0.04;
		this.shell.ramp(new Frame(f.x, 0, f.z, f.rot + Math.PI), -gx, h.kind === 'mansion' ? 3.6 : 1.4, -z1, ay, -P.D / 2, h.Y[0]);
		box(A, f, gx - (h.kind === 'mansion' ? 3.6 : 1.4), ay - 0.05, P.D / 2, gx + (h.kind === 'mansion' ? 3.6 : 1.4), h.Y[0] - 0.01, z1, C.paving, 'b');
		// front steps to the door
		const sx = h.kind === 'mansion' ? 0.6 : -0.2;
		this.shell.ramp(new Frame(f.x, 0, f.z, f.rot + Math.PI), -sx, 0.9, -z1, ay, -P.D / 2, h.Y[0]);
		for (let s = 0; s < 2; s++) box(A, f, sx - 1, ay + (h.Y[0] - ay) * s / 2 - 0.05, P.D / 2 + (z1 - P.D / 2) * (1 - (s + 1) / 2), sx + 1, ay + (h.Y[0] - ay) * (s + 1) / 2, z1 - (z1 - P.D / 2) * s / 2, C.stoneDark, 'b');
	}

	// -------------------------------------------------------------------- slabs

	private slabs(): void
	{
		const h = this.h, f = h.f, P = h.P;
		const X = this.X.get('plain'), FL = this.X.get('floor');
		for (let k = 0; k <= P.levels; k++)
		{
			const y = h.Y[k];
			const isRoof = k === P.levels;
			const r = isRoof ? this.levelRect(P.levels - 1) : (k === 2 && h.kind === 'mansion' ? [-P.W / 2, -P.D / 2, P.W / 2, P.D / 2] : this.levelRect(k));
			const ho = isRoof ? null : this.hole(k);
			const pieces = rectMinus(r, ho);
			for (const p of pieces)
			{
				// top: floor (inside) / roof / terrace
				const terrace = k === 2 && h.kind === 'mansion';
				const ins = (x0: number, z0: number, x1: number, z1: number) => { flatRect(FL, f, x0, z0, x1, z1, y, true, k === 0 ? C.floorWood : mul(C.floorWood, 0.96 + 0.02 * k), 0.5); };
				if (isRoof) flatRect(X, f, p[0], p[1], p[2], p[3], y + 0.3, true, C.roof);
				else if (terrace)
				{
					// inside part (z >= l2z0) wood, terrace part deck boards
					if (p[3] > h.l2z0) ins(p[0], Math.max(p[1], h.l2z0), p[2], p[3]);
					if (p[1] < h.l2z0) flatRect(FL, f, p[0], p[1], p[2], Math.min(p[3], h.l2z0), y, true, C.deck, 0.5);
				}
				else ins(p[0], p[1], p[2], p[3]);
				if (k > 0) flatRect(X, f, p[0], p[1], p[2], p[3], y - SLAB, false, C.ceil);
				this.shell.mm(f, p[0], y - SLAB, p[1], p[2], isRoof ? y + 0.3 : y, p[3]);
			}
			// slab edge band outside
			if (k > 0)
			{
				const r2 = r;
				box(X, f, r2[0] - 0.06, y - SLAB - 0.02, r2[1] - 0.06, r2[2] + 0.06, y + (isRoof ? 0.3 : 0.02), r2[3] + 0.06, isRoof ? C.trim : C.white, 'tb');
			}
			if (ho && k > 0)
			{
				box(X, f, ho[0], y - SLAB, ho[1], ho[2], y, ho[1] + 0.001, C.ceil, 'tbrlk');
				box(X, f, ho[0], y - SLAB, ho[3] - 0.001, ho[2], y, ho[3], C.ceil, 'tbrlf');
				box(X, f, ho[0] - 0.001, y - SLAB, ho[1], ho[0], y, ho[3], C.ceil, 'tbfkl');
				box(X, f, ho[2], y - SLAB, ho[1], ho[2] + 0.001, y, ho[3], C.ceil, 'tbfkr');
			}
		}
		// ground slab edge (visible over the plinth)
		box(X, f, -P.W / 2 - 0.04, h.Y[0] - SLAB, -P.D / 2 - 0.04, P.W / 2 + 0.04, h.Y[0], P.D / 2 + 0.04, C.stoneDark, 'tb');
		// roof parapet + overhang
		const r = this.levelRect(P.levels - 1), yr = h.Y[P.levels] + 0.3;
		box(X, f, r[0] - 0.5, yr - 0.32, r[3] - 0.01, r[2] + 0.5, yr + 0.35, r[3] + 0.7, C.woodDark, '');
		box(X, f, r[0] - 0.1, yr, r[1] - 0.1, r[0] + 0.1, yr + 0.35, r[3], C.trim, 'b');
		box(X, f, r[2] - 0.1, yr, r[1] - 0.1, r[2] + 0.1, yr + 0.35, r[3], C.trim, 'b');
		box(X, f, r[0], yr, r[1] - 0.1, r[2], yr + 0.35, r[1] + 0.1, C.trim, 'b');
		// solar panels / skylight on the roof
		const G = this.X.get('glassPane');
		for (let x = r[0] + 2; x < r[2] - 3; x += 3.4) box(G, f, x, yr + 0.05, (r[1] + r[3]) / 2 - 1, x + 2.8, yr + 0.2, (r[1] + r[3]) / 2 + 1, [0.1, 0.14, 0.24], 'b');
	}

	// -------------------------------------------------------------------- walls

	/**
	 * A straight wall in house-local coords on level k. ax 'x': runs along x at z = c from a0 to a1;
	 * ax 'z': runs along z at x = c. `out` = +1 / -1: which local side of the wall is outside (exterior walls),
	 * 0 for interior walls. Openings u are along the wall's axis (x or z), v from the floor.
	 */
	private wall(k: number, ax: string, c: number, a0: number, a1: number, ops: WOp[], ext: boolean, colOut: number[], colIn: number[], y0?: number, y1?: number): void
	{
		const h = this.h;
		const base = h.F[k];
		const fr = ax === 'x' ? base.sub(0, 0, c, 0) : base.sub(c, 0, 0, -Math.PI / 2);
		// in fr: local x runs along the wall (x or z), local +z is house +z (ax x) or house -x (ax z)
		const H0 = y0 === undefined ? 0 : y0, H1 = y1 === undefined ? this.ceilH(k) : y1;
		const t = (ext ? T : TI) / 2;
		const acc = ext ? this.X.get('plain') : this.I[k].get('plain');
		// [K] interior walls run JOINT into what they butt against (sealed joints); the shell keeps its corners
		const e = ext ? 0 : JOINT;
		wallBand(acc, fr, a0 - e, a1 + e, H0 - (ext ? 0 : 0.005), H1 + e, ops, t, 1, colOut);
		wallBand(acc, fr, a0 - e, a1 + e, H0 - (ext ? 0 : 0.005), H1 + e, ops, -t, -1, colIn);
		// ends
		box(acc, fr, a0 - e - 0.001, H0, -t, a0 - e, H1, t, colIn, 'tbfkr');
		box(acc, fr, a1 + e, H0, -t, a1 + e + 0.001, H1, t, colIn, 'tbfkl');
		const G = ext ? this.X.get('glassPane') : this.I[k].get('glassPane');
		for (const o of ops)
		{
			if (o.u1 <= a0 || o.u0 >= a1) continue;
			wallJambs(acc, fr, o, -t, t, ext ? C.white : colIn, o.v0 > 0.05 && !o.glass);   // [K] glazed openings get the sill box instead
			if (o.glass)
			{
				const gp = (z: number, n: number) => G.face([fr.p(o.u0, o.v0, z), fr.p(o.u1, o.v0, z), fr.p(o.u1, o.v1, z), fr.p(o.u0, o.v1, z)], fr.n(0, 0, n), [[0, 0], [0, 0], [0, 0], [0, 0]], C.glassTint);
				gp(0.01, 1); gp(-0.01, -1);
				// mullions
				const n = Math.max(1, Math.round((o.u1 - o.u0) / 1.6));
				for (let i = 1; i < n; i++) { const u = o.u0 + (o.u1 - o.u0) * i / n; box(acc, fr, u - 0.03, o.v0, -0.04, u + 0.03, o.v1, 0.04, C.steel, 'tb'); }
				if (o.v0 > 0.05) box(acc, fr, o.u0 - 0.03, o.v0 - 0.05, -t - 0.06, o.u1 + 0.03, o.v0, t + 0.06, C.white, 'b');
			}
			if (o.door)
			{
				const p = fr.p(o.u0, 0, 0);
				const spec: any = { kind: o.door === 'rollup' ? 'rollup' : 'hinged', x: p[0], y: p[1], z: p[2], rot: fr.rot, width: o.u1 - o.u0, height: o.v1 - o.v0, thickness: 0.05 };
				if (ext)
				{
					spec.group = 'b' + h.bi; spec.locked = true; spec.fixed = true; spec.label = o.label || 'Front door';
					spec.color = o.door === 'rollup' ? [0.82, 0.82, 0.8] : [0.32, 0.22, 0.14];
				}
				else { spec.interior = true; spec.label = o.label || 'Door'; spec.color = [0.9, 0.88, 0.84]; }
				try { const d: any = (this.ctx as any).doors; if (d && typeof d.add === 'function') { d.add(spec); h.stats.doors++; } } catch (e) { /* doors optional */ }
			}
		}
		// colliders
		const L = a1 - a0;
		const local = ops.filter((o) => !(o.u1 <= a0 || o.u0 >= a1)).map((o) => ({ u0: o.u0 - a0, u1: o.u1 - a0, v0: o.v0 < 0.3 ? -1 : o.v0 - H0, v1: o.v1 - H0 }));
		// glass openings are solid for physics (only door / walk-through openings are open)
		const phys = local.filter((o, i) => { const src = ops.filter((q) => !(q.u1 <= a0 || q.u0 >= a1))[i]; return !(src.glass && !src.door && src.v0 >= 0.05) && !(src.glass && src.v0 < 0.05 && !(src as any).walk); });
		const pieces = phys.length ? wallPieces(L, H1 - H0, phys) : [{ u0: 0, u1: L, v0: 0, v1: H1 - H0 }];
		const S = ext ? this.shell : this.lv[k];
		for (const pc of pieces)
		{
			if (pc.v0 > 1.95) continue;
			S.box(fr, a0 + (pc.u0 + pc.u1) / 2, H0 + (pc.v0 + pc.v1) / 2, 0, (pc.u1 - pc.u0) / 2, (pc.v1 - pc.v0) / 2, t);
		}
	}

	private exteriorWalls(): void
	{
		const h = this.h, P = h.P, W2 = P.W / 2, D2 = P.D / 2, M = h.kind === 'mansion';
		for (let k = 0; k < P.levels; k++)
		{
			const r = this.levelRect(k);
			const CH = this.ceilH(k);
			const outCol = M ? (k === 0 ? C.stone : (k === 2 ? C.wood : C.stucco)) : (k === 0 ? C.stucco : C.wood);
			const inCol = C.wallIn;
			const win = (u0: number, u1: number, bath?: boolean): WOp => bath ? { u0: u0, u1: u1, v0: 1.5, v1: 2.2, glass: true } : { u0: u0, u1: u1, v0: 0.85, v1: CH - 0.45, glass: true };
			// FRONT (z = r[3], outside +z)
			const fops: WOp[] = [];
			const hx0 = P.hx0, hx1 = P.hx1;
			if (k === 0)
			{
				const sx = M ? 0.6 : -0.2;
				fops.push({ u0: sx - 0.55, u1: sx + 0.55, v0: 0, v1: DOOR_H + 0.1, door: 'hinged', label: 'Front door' });
				fops.push({ u0: sx - 1.6, u1: sx - 0.75, v0: 0.3, v1: DOOR_H + 0.1, glass: true });
				if (M) fops.push({ u0: 6.1, u1: 13.1, v0: 0, v1: 2.8, door: 'rollup', label: 'Garage' });
				else fops.push({ u0: hx1 + 1.2, u1: W2 - 1.4, v0: 1.5, v1: 2.2, glass: true });
				fops.push(win(-W2 + 1.6, hx0 - 1.4));
			}
			else
			{
				fops.push(win(-W2 + 1.4, hx0 - 1.2, false));
				fops.push(win(hx1 + 1.2, W2 - 1.4, !M && k === 1));
				fops.push({ u0: hx0 + 0.8, u1: hx1 - 0.8, v0: 0.85, v1: CH - 0.3, glass: true });
			}
			this.wall(k, 'x', r[3] - T / 2, r[0], r[2], fops, true, outCol, inCol);
			// REAR (z = r[1], outside -z): floor-to-ceiling glass with openings onto the deck / terrace
			const rops: WOp[] = [];
			const walk = (u0: number, u1: number): WOp => ({ u0: u0, u1: u1, v0: 0, v1: DOOR_H + 0.1, glass: false } as any);
			const bigGlass = (u0: number, u1: number) => rops.push({ u0: u0, u1: u1, v0: 0.08, v1: CH - 0.12, glass: true });
			const segL = [r[0] + 0.5, hx0 - 0.3], segR = [hx1 + 0.3, r[2] - 0.5];
			for (const s of [segL, segR])
			{
				const mid = (s[0] + s[1]) / 2;
				rops.push(walk(mid - 0.9, mid + 0.9));
				bigGlass(s[0], mid - 1.0);
				bigGlass(mid + 1.0, s[1]);
			}
			rops.push({ u0: hx0 + 0.5, u1: hx1 - 0.5, v0: 0.08, v1: CH - 0.12, glass: true });
			this.wall(k, 'x', r[1] + T / 2, r[0], r[2], rops, true, mul(outCol, 0.97), inCol);
			// SIDES (x = ±W/2) along z from r[1] to r[3]
			for (const s of [-1, 1])
			{
				const sops: WOp[] = [];
				const zA = r[1] + 0.9, zB = r[3] - 0.9;
				if (k === 2 && M) sops.push(win(zA + 0.6, zB - 0.6));
				else
				{
					sops.push(win(zA + 0.4, -1.0));
					if (!(k === 0 && M && s > 0)) sops.push(win(1.0, zB - 0.4, (!M && s > 0)));
					else sops.push({ u0: 3, u1: 7, v0: 1.7, v1: 2.4, glass: true });   // garage
				}
				this.wall(k, 'z', s * (W2 - T / 2), r[1] + T, r[3] - T, sops.map((o) => s > 0 ? o : o), true, outCol, inCol);
			}
			// wood cladding accent between storeys (fascia)
			if (k > 0) box(this.X.get('plain'), h.f, -W2 - 0.04, h.Y[k] - 0.5, D2 - 0.02, W2 + 0.04, h.Y[k] - 0.3, D2 + 0.08, C.woodDark, 'b');
		}
		// porch canopy over the front door + porch light
		const sx = M ? 0.6 : -0.2;
		box(this.X.get('plain'), h.f, sx - 2.4, h.Y[0] + 2.75, D2, sx + 2.4, h.Y[0] + 2.95, D2 + 2.0, C.woodDark, '');
		const lp = h.f.p(sx, h.Y[0] + 2.6, D2 + 1.4);
		this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xffe0b0, range: 9, night: true });
		box(this.X.get('stationGlow'), h.f, sx - 0.3, h.Y[0] + 2.72, D2 + 1.2, sx + 0.3, h.Y[0] + 2.75, D2 + 1.6, C.glow, 't');
		h.stats.lights++;
		if (M)
		{
			// garage canopy beam + light
			box(this.X.get('plain'), h.f, 5.6, h.Y[0] + 2.95, D2, 13.6, h.Y[0] + 3.15, D2 + 0.8, C.woodDark, '');
			const gl = h.f.p(9.6, h.Y[0] + 3.0, D2 + 0.6);
			this.ctx.lightSpots.push({ x: gl[0], y: gl[1], z: gl[2], color: 0xffe8c8, range: 10, night: true });
			h.stats.lights++;
		}
	}

	// -------------------------------------------------------------------- decks, railings, posts

	private decks(): void
	{
		const h = this.h, P = h.P, f = h.f, data: any = this.ctx.data, sp = LOT_SPECS[h.kind];
		const X = this.X.get('plain'), G = this.X.get('glassPane'), FL = this.X.get('floor');
		const W2 = P.W / 2, D2 = P.D / 2, zb = -D2 - sp.back;
		const rail = (y: number, x0: number, z0: number, x1: number, z1: number) =>
		{
			const ax = Math.abs(z1 - z0) < 1e-3;
			if (ax) { box(G, f, x0, y + 0.08, z0 - 0.015, x1, y + 1.0, z0 + 0.015, C.glassTint, 'tb'); box(X, f, x0, y + 1.0, z0 - 0.04, x1, y + 1.07, z0 + 0.04, C.steel); this.shell.mm(f, x0, y, z0 - 0.06, x1, y + 1.07, z0 + 0.06); }
			else { box(G, f, x0 - 0.015, y + 0.08, z0, x0 + 0.015, y + 1.0, z1, C.glassTint, 'tb'); box(X, f, x0 - 0.04, y + 1.0, z0, x0 + 0.04, y + 1.07, z1, C.steel); this.shell.mm(f, x0 - 0.06, y, z0, x0 + 0.06, y + 1.07, z1); }
		};
		const levelsWithDeck = h.kind === 'mansion' ? [0, 1] : [0, 1];
		for (const k of levelsWithDeck)
		{
			const y = h.Y[k];
			const x0 = k === 0 ? -W2 : -W2 + 1.5, x1 = k === 0 ? W2 : W2 - 1.5;
			const zz = k === 0 ? zb : zb + 0.6;
			// deck slab (boards on top, steel edge)
			flatRect(FL, f, x0, zz, x1, -D2, y, true, C.deck, 0.5);
			box(X, f, x0, y - 0.3, zz, x1, y - 0.001, -D2, C.steel, 't');
			this.shell.mm(f, x0, y - 0.3, zz, x1, y, -D2);
			rail(y, x0, zz, x1, zz);
			rail(y, x0, zz, x0, -D2);
			rail(y, x1, zz, x1, -D2);
		}
		// mansion: roof terrace railing on the L1 roof (z from -D/2 to l2z0) + level-2 rear deck light
		if (h.kind === 'mansion')
		{
			const y = h.Y[2];
			rail(y, -W2, -D2, W2, -D2);
			rail(y, -W2, -D2, -W2, h.l2z0);
			rail(y, W2, -D2, W2, h.l2z0);
			// planters + loungers on the terrace
			for (let x = -12; x <= 12; x += 8) { box(X, f, x - 0.9, y, -D2 + 0.4, x + 0.9, y + 0.5, -D2 + 1.0, C.stoneDark); box(this.X.get('plain'), f, x - 0.8, y + 0.5, -D2 + 0.45, x + 0.8, y + 0.85, -D2 + 0.95, C.green, 'b'); }
			for (let x = -8; x <= 8; x += 4.5) { box(X, f, x - 0.35, y, -6.4, x + 0.35, y + 0.35, -4.4, C.white); this.shell.mm(f, x - 0.35, y, -6.4, x + 0.35, y + 0.35, -4.4); }
		}
		// steel posts under the ground deck, down to the (natural) slope
		const y0 = h.Y[0] - 0.3;
		const posts: number[][] = [];
		for (let x = -W2 + 0.3; x <= W2 - 0.3 + 1e-6; x += (P.W - 0.6) / Math.max(1, Math.round(P.W / 6))) posts.push([x, zb + 0.3]);
		posts.push([-W2 + 0.3, (zb - D2) / 2], [W2 - 0.3, (zb - D2) / 2]);
		for (const p of posts)
		{
			const w = f.p(p[0], 0, p[1]);
			const g = data.heightAt(w[0], w[2]) - 0.3;
			if (g >= y0 - 0.1) continue;
			cyl(X, f, p[0], g, p[1], y0 - g, 0.14, 0.14, 6, C.steel, false);
			box(X, f, p[0] - 0.3, g, p[1] - 0.3, p[0] + 0.3, g + 0.35, p[1] + 0.3, C.stoneDark, 'b');
			this.shell.box(f, p[0], (g + y0) / 2, p[1], 0.14, (y0 - g) / 2, 0.14);
			// diagonal brace to the plinth
			const yb = Math.max(g + 0.5, y0 - 2.2);
			const fr = f.sub(p[0], 0, p[1], 0);
			void fr; void yb;
		}
		// deck lights (night)
		for (const x of [-W2 * 0.5, W2 * 0.5])
		{
			const lp = f.p(x, h.Y[0] + 2.4, -D2 - 0.8);
			this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xffd9a0, range: 8, night: true });
			h.stats.lights++;
		}
	}

	private roof(): void
	{
		// chimney / mechanical box
		const h = this.h, f = h.f, P = h.P, r = this.levelRect(P.levels - 1), yr = h.Y[P.levels] + 0.3;
		box(this.X.get('plain'), f, r[0] + 1.5, yr, r[3] - 3.5, r[0] + 2.7, yr + 1.6, r[3] - 2.3, C.stoneDark, 'b');
	}

	// -------------------------------------------------------------------- rooms

	private layoutRooms(): void
	{
		const h = this.h, P = h.P, W2 = P.W / 2, D2 = P.D / 2;
		const L = LAYOUT[h.kind];
		let id = 0;
		for (let k = 0; k < L.length; k++)
		{
			const r = this.levelRect(k);
			for (const d of L[k])
			{
				const x0 = d.side < 0 ? -W2 + T : P.hx1 + TI / 2, x1 = d.side < 0 ? P.hx0 - TI / 2 : W2 - T;
				let z0 = r[1] + T, z1 = r[3] - T;
				if (d.part === 'rear') z1 = -TI / 2;
				else if (d.part === 'front') z0 = TI / 2;
				const room: Room = Object.assign({}, d, { x0: x0, z0: z0, x1: x1, z1: z1, k: k, id: 3e7 + this.homes.length * 1000 + k * 100 + (id++) }) as Room;
				if (d.ensuite)
				{
					const bw = h.kind === 'mansion' ? 3.4 : 2.6, bd = h.kind === 'mansion' ? 3.0 : 2.4;
					const hallX = d.side < 0 ? x1 : x0;
					const bx0 = d.side < 0 ? hallX - bw : hallX, bx1 = d.side < 0 ? hallX : hallX + bw;
					// rear rooms: bath against the split wall; front rooms and full-depth rooms: against the front wall
					const bz0 = d.part === 'rear' ? z1 - bd : (d.part === 'front' ? z0 : z1 - bd);
					room.bath = [bx0, bz0, bx1, bz0 + bd];
				}
				h.rooms.push(room);
			}
		}
	}

	private interiorWalls(): void
	{
		const h = this.h, P = h.P;
		for (let k = 0; k < P.levels; k++)
		{
			const rooms = h.rooms.filter((r) => r.k === k);
			const CH = this.ceilH(k);
			const wallCol = C.wallIn;
			// split walls (z = 0) per side, for levels with front / rear rooms
			for (const side of [-1, 1])
			{
				const rs = rooms.filter((r) => r.side === side);
				if (rs.length < 2) continue;
				const x0 = side < 0 ? -P.W / 2 + T : P.hx1 + TI / 2, x1 = side < 0 ? P.hx0 - TI / 2 : P.W / 2 - T;
				this.wall(k, 'x', 0, x0, x1, [], false, wallCol, wallCol);
			}
			// hallway walls (x = hx0 / hx1) per room with its door / wide opening
			for (const r of rooms)
			{
				const xw = r.side < 0 ? P.hx0 : P.hx1;
				const ops: WOp[] = [];
				let dz: number;
				if (r.open)
				{
					// wide opening, leaving stubs (and the stair zone on the right side solid)
					let a = r.z0 + 0.6, b = r.z1 - 0.6;
					if (r.side > 0 && b > -2.4 && a < 4) b = Math.min(b, -2.6);
					ops.push({ u0: a, u1: b, v0: 0, v1: CH - 0.35 });
				}
				else
				{
					if (r.type === 'garage') dz = h.kind === 'mansion' ? 7.4 : r.z1 - 1.2;
					else if (r.bath && r.part === 'rear') dz = r.bath[1] - 1.2;
					else if (r.bath) dz = r.bath[3] + 1.0;
					else dz = r.part === 'rear' ? r.z1 - 1.4 : (r.part === 'front' ? Math.max(r.z0 + 1.0, Math.min(r.z1 - 1.0, 4.4)) : r.z0 + 3);
					// keep doors clear of the stair flights (right side) and inside the room
					if (r.side > 0 && dz > -2.6 && dz < 4.2) dz = r.part === 'rear' ? -3.4 : 4.6;
					dz = clamp(dz, r.z0 + 0.7, r.z1 - 0.7);
					ops.push({ u0: dz - DOOR_W / 2, u1: dz + DOOR_W / 2, v0: 0, v1: DOOR_H, door: 'hinged', label: r.type === 'bath' ? 'Bathroom' : (r.type === 'garage' ? 'Garage door' : 'Door') });
					r.door = dz;
				}
				this.wall(k, 'z', xw, r.z0 - TI / 2, r.z1 + TI / 2, ops, false, wallCol, wallCol);
				// ensuite partitions
				if (r.bath)
				{
					const b = r.bath;
					const outerX = r.side < 0 ? b[0] : b[2];          // the bath's wall facing the bedroom (x)
					const zFace = r.part === 'rear' ? b[1] : b[3];     // the bath's wall facing the bedroom (z)
					const zMid = (b[1] + b[3]) / 2;
					this.wall(k, 'z', outerX, b[1], b[3], [{ u0: zMid - 0.42, u1: zMid + 0.42, v0: 0, v1: DOOR_H, door: 'hinged', label: 'Bathroom' }], false, C.wallBath, wallCol);
					this.wall(k, 'x', zFace, b[0], b[2], [], false, wallCol, C.wallBath);
				}
			}
			// stair hole railings on this level
			const ho = k > 0 ? this.hole(k) : null;
			if (ho)
			{
				const A = this.I[k].get('plain'), f = h.F[k];
				const arriveRear = h.kind === 'mansion' ? k === 1 : true;   // flight arrives at the rear edge (z min)
				const rl = (x0: number, z0: number, x1: number, z1: number) =>
				{
					box(A, f, x0, 0, z0, x1, 1.0, z1, C.steel, 'b');
					this.lv[k].mm(f, x0, 0, z0, x1, 1.05, z1);
				};
				if (arriveRear) rl(ho[0], ho[3] - 0.04, ho[2], ho[3] + 0.02);
				else rl(ho[0], ho[1] - 0.02, ho[2], ho[1] + 0.04);
				if (h.kind === 'mansion' && k === 1) rl(ho[0] - 0.02, ho[1] + 1.2, ho[0] + 0.04, ho[3]);      // between flight A's hole and flight B
				else rl(ho[0] - 0.02, ho[1], ho[0] + 0.04, ho[3]);
				if (!(h.kind === 'mansion' && k === 1)) rl(ho[2] - 0.04, ho[1], ho[2] + 0.02, ho[3]);
			}
		}
	}

	// -------------------------------------------------------------------- stairs (straight flights, ramp colliders)

	private stairs(): void
	{
		const h = this.h;
		const flights: { k: number; x0: number; x1: number; zS: number; zE: number }[] = h.kind === 'mansion'
			? [{ k: 0, x0: 2.85, x1: 4.05, zS: 3.8, zE: -2.2 }, { k: 1, x0: 1.55, x1: 2.75, zS: -2.2, zE: 3.8 }]
			: [{ k: 0, x0: 0.28, x1: 1.48, zS: 3.0, zE: -2.2 }];
		for (const fl of flights)
		{
			const f = h.F[fl.k], A = this.I[fl.k].get('plain');
			const rise = h.P.FH;
			const n = Math.round(rise / 0.18);
			const dir = fl.zE > fl.zS ? 1 : -1, run = Math.abs(fl.zE - fl.zS), step = run / n;
			for (let i = 0; i < n; i++)
			{
				const za = fl.zS + dir * i * step, zb = za + dir * step;
				box(A, f, fl.x0, 0, Math.min(za, zb), fl.x1, (i + 1) * rise / n, Math.max(za, zb), i % 2 ? C.woodDark : mul(C.woodDark, 1.08), 'b');
			}
			// stringer + handrail
			const xr = fl.x0 + 0.02;
			const fr = f;
			const hr = (x: number) =>
			{
				const p0 = [x, 0.95, fl.zS], p1 = [x, rise + 0.95, fl.zE];
				A.face([fr.p(x - 0.03, p0[1], p0[2]), fr.p(x - 0.03, p1[1], p1[2]), fr.p(x - 0.03, p1[1] + 0.06, p1[2]), fr.p(x - 0.03, p0[1] + 0.06, p0[2])], fr.n(-1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], C.steel);
				A.face([fr.p(x + 0.03, p1[1], p1[2]), fr.p(x + 0.03, p0[1], p0[2]), fr.p(x + 0.03, p0[1] + 0.06, p0[2]), fr.p(x + 0.03, p1[1] + 0.06, p1[2])], fr.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], C.steel);
			};
			hr(xr);
			// ramp collider (walkable) + side blocker under the flight
			this.lv[fl.k].ramp(f, (fl.x0 + fl.x1) / 2, (fl.x1 - fl.x0) / 2, fl.zS, 0, fl.zE, rise);
			// the upper level also needs the top of the flight (players arriving)
			this.lv[fl.k + 1].ramp(h.F[fl.k], (fl.x0 + fl.x1) / 2, (fl.x1 - fl.x0) / 2, fl.zS, 0, fl.zE, rise);
		}
	}

	// -------------------------------------------------------------------- furniture (hotel way: merged boxes + anchors)

	private sinkAnchor(name: string, fr: Frame, room: number, dims: any, ly?: number): void
	{
		const sink = (this.ctx as any).interactionSink;
		if (!sink) return;
		const c = fr.p(0, ly || 0, 0);
		try { sink(name, { x: c[0], y: c[1], z: c[2], ry: fr.rot, room: room }, 0, dims); this.h.stats.anchors++; } catch (e) { /* never break the build */ }
	}

	private furnish(r: Room): void
	{
		const h = this.h, k = r.k, F = h.F[k];
		const S = this.lv[k];
		const A = this.I[k].get('plain'), FLx = this.I[k].get('floor'), GL = this.I[k].get('stationGlow');
		const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
		const outerX = r.side < 0 ? r.x0 : r.x1;      // exterior side wall
		const inSide = -r.side;                         // direction from the outer wall into the room (x)
		const at = (x: number, z: number, rot: number) => F.sub(x, 0, z, rot);
		const solid = (fr: Frame, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => S.box(fr, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2);
		// rotation that makes local +z point into the room from the outer side wall
		const faceIn = r.side < 0 ? Math.PI / 2 : -Math.PI / 2;
		// floor finish
		const tile = r.type === 'bath' || r.type === 'garage' || r.type === 'kitchen';
		if (tile) flatRect(FLx, F, r.x0, r.z0, r.x1, r.z1, 0.012, true, r.type === 'garage' ? C.floorGarage : C.floorTile, 0.5);
		if (r.bath) flatRect(FLx, F, r.bath[0], r.bath[1], r.bath[2], r.bath[3], 0.014, true, C.floorTile, 0.5);
		// ceiling light + spot + switch
		const lights = (x: number, z: number, room: number) =>
		{
			box(GL, F, x - 0.35, this.ceilH(k) - 0.04, z - 0.35, x + 0.35, this.ceilH(k), z + 0.35, C.glow, 't');
			const lp = F.p(x, this.ceilH(k) - 0.3, z);
			this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xfff0d8, range: r.type === 'living' || r.type === 'kitchen' || r.type === 'garage' ? 9 : 6.5, night: false });
			h.stats.lights++;
			this.sinkAnchor('ceilingLight', at(x, z, 0), room, null, this.ceilH(k) - 0.05);
			this.sinkAnchor('roomSpot', at(x, z, 0), room, { spot: this.ctx.lightSpots.length - 1 });
		};
		lights(r.bath ? (r.side < 0 ? (r.x0 + r.bath[0]) / 2 : (r.bath[2] + r.x1) / 2) : cx, cz, r.id);
		if (r.door !== undefined) this.sinkAnchor('lightSwitch', at(r.side < 0 ? r.x1 - 0.08 : r.x0 + 0.08, r.door + (r.door > cz ? -0.75 : 0.75), r.side < 0 ? -Math.PI / 2 : Math.PI / 2), r.id, null);
		const W = Math.abs(r.x1 - r.x0), D = r.z1 - r.z0;
		switch (r.type)
		{
			case 'bed':
			case 'master':
			{
				const king = r.type === 'master' || h.kind === 'mansion';
				const bw = king ? 1.9 : 1.6, BL = 2.1;
				// usable z range (skip the ensuite strip on the hallway side only for x; bed sits against the outer wall)
				let bz = cz;
				if (r.bath && r.type === 'bed') bz = r.part === 'rear' ? (r.z0 + r.bath[1]) / 2 + 0.3 : (r.bath[3] + r.z1) / 2 - 0.3;
				if (r.type === 'master') bz = (r.z0 + r.z1) / 2 - 1;
				const bx = outerX + inSide * (BL / 2 + 0.06);
				const bf = at(bx, bz, faceIn);
				this.bed(A, bf, bw, BL);
				solid(bf, -bw / 2 - 0.15, 0, -BL / 2 - 0.08, bw / 2 + 0.15, 0.6, BL / 2);
				// anchors: bed (hotel convention: frame rot = bed front +z)
				this.sinkAnchor('bed', bf, r.id, { w: bw, d: BL, top: 0.62 });
				for (const q of [-1, 1])
				{
					const nf = at(outerX + inSide * 0.27, bz + q * (bw / 2 + 0.36), faceIn);
					box(A, nf, -0.25, 0.04, -0.21, 0.25, 0.55, 0.21, C.woodDark, 'b');
					box(A, nf, -0.08, 0.55, -0.08, 0.08, 0.85, 0.08, C.fabric2, 'b');
					this.sinkAnchor('nightstand', nf, r.id, { w: 0.5, d: 0.42 }, 0);
				}
				// wardrobes (closet): bedrooms against the split wall on the outer side, the master along the hallway wall
				if (r.type === 'master')
				{
					for (const wz of [3.25, 5.25])
					{
						const wf = at((r.side < 0 ? r.x1 : r.x0) + r.side * 0.34, wz, faceIn + Math.PI);
						this.wardrobe(A, wf);
						solid(wf, -0.95, 0, -0.32, 0.95, 2.2, 0.32);
						this.sinkAnchor('wardrobe', wf, r.id, { w: 1.9, d: 0.64 }, 0);
					}
				}
				else
				{
					const wf = at(outerX + inSide * 1.3, r.part === 'rear' ? r.z1 - 0.34 : r.z0 + 0.34, r.part === 'rear' ? Math.PI : 0);
					this.wardrobe(A, wf);
					solid(wf, -0.95, 0, -0.32, 0.95, 2.2, 0.32);
					this.sinkAnchor('wardrobe', wf, r.id, { w: 1.9, d: 0.64 }, 0);
				}
				// desk + laptop (master, and every mansion bedroom) near the window wall
				if (r.type === 'master' || (h.kind === 'mansion' && W > 9))
				{
					const bwid = r.bath ? r.bath[2] - r.bath[0] : 0;
					const dxx = r.side < 0 ? r.x1 - bwid - 0.8 : r.x0 + bwid + 0.8;
					const dzz = r.type === 'master' ? r.z0 + 0.45 : (r.part === 'rear' ? r.z0 + 0.45 : r.z1 - 0.45);
					const df = at(r.type === 'master' ? cx + r.side * -1 * 0 + (r.side < 0 ? 2.2 : -2.2) : dxx, dzz, (r.type === 'master' || r.part === 'rear') ? 0 : Math.PI);
					this.desk(A, df);
					solid(df, -0.7, 0, -0.35, 0.7, 0.76, 0.35);
					this.sinkAnchor('laptop', df.sub(0, 0, 0.0, 0), r.id, { deskH: 0.76 }, 0.76);
					const cf = df.sub(0, 0, 0.75, Math.PI);
					this.chair(A, cf);
					this.sinkAnchor('chair', cf, r.id, { top: 0.48 });
				}
				// rug + armchair
				flatRect(FLx, F, bx - (BL / 2 + 0.6) * Math.sign(inSide) * -1 - 0.01, bz - bw / 2 - 0.5, bx + (BL / 2 + 0.9) * Math.sign(inSide), bz + bw / 2 + 0.5, 0.018, true, C.rug);
				if (r.type === 'master' || W > 7)
				{
					const af = at(outerX + inSide * (BL + 1.9), bz + (bw / 2 + 0.9), faceIn + Math.PI);
					this.armchair(A, af);
					solid(af, -0.42, 0, -0.38, 0.42, 0.5, 0.38);
					this.sinkAnchor('armchair', af, r.id, { w: 0.84, d: 0.76, top: 0.5 });
				}
				if (r.bath) this.bathroom(r, r.bath, false);
				break;
			}
			case 'bath':
				this.bathroom(r, [r.x0, r.z0, r.x1, r.z1], true);
				break;
			case 'living':
			{
				// TV wall on the split side, sofa facing it, armchairs, coffee table, rug
				const tvz = r.part === 'rear' ? r.z1 - 0.3 : r.z0 + 0.3;
				const tf = at(cx, tvz, r.part === 'rear' ? Math.PI : 0);
				box(A, tf, -1.3, 0, -0.25, 1.3, 0.5, 0.2, C.woodDark, 'b');
				box(A, tf, -0.95, 0.75, -0.12, 0.95, 1.85, -0.06, C.black);
				solid(tf, -1.3, 0, -0.25, 1.3, 0.5, 0.2);
				const sz = r.part === 'rear' ? tvz - 3.6 : tvz + 3.6;
				const sf = at(cx, sz, r.part === 'rear' ? 0 : Math.PI);
				this.couch(A, sf, 2.4);
				solid(sf, -1.2, 0, -0.45, 1.2, 0.85, 0.45);
				this.sinkAnchor('couch', sf, r.id, { w: 2.4, d: 0.9, top: 0.49 });
				const ctf = at(cx, (sz + tvz) / 2, 0);
				box(A, ctf, -0.6, 0, -0.35, 0.6, 0.42, 0.35, C.woodDark, 'b');
				solid(ctf, -0.6, 0, -0.35, 0.6, 0.42, 0.35);
				flatRect(FLx, F, cx - 2, Math.min(sz, tvz) + 0.6, cx + 2, Math.max(sz, tvz) - 0.4, 0.018, true, C.rug);
				for (const q of [-1, 1])
				{
					const af = at(cx + q * 2.1, (sz + tvz) / 2, q < 0 ? Math.PI / 2 : -Math.PI / 2);
					this.armchair(A, af);
					solid(af, -0.42, 0, -0.38, 0.42, 0.5, 0.38);
					this.sinkAnchor('armchair', af, r.id, { w: 0.84, d: 0.76, top: 0.5 });
				}
				// fireplace (mansion) / plant
				if (h.kind === 'mansion')
				{
					const ff = at(outerX + inSide * 0.4, cz, faceIn);
					box(A, ff, -1.2, 0, -0.35, 1.2, 1.2, 0.3, C.stoneDark, 'b');
					box(GL, ff, -0.6, 0.25, 0.31, 0.6, 0.75, 0.32, [1, 0.55, 0.2]);
					solid(ff, -1.2, 0, -0.35, 1.2, 1.2, 0.3);
				}
				const pf = at(outerX + inSide * 0.5, r.part === 'rear' ? r.z0 + 0.5 : r.z1 - 0.5, 0);
				cyl(A, pf, 0, 0, 0, 0.45, 0.22, 0.18, 6, C.stoneDark, true);
				box(A, pf, -0.35, 0.45, -0.35, 0.35, 1.3, 0.35, C.green, 'b');
				break;
			}
			case 'kitchen':
			{
				// counter run along the outer wall: fridge, counter + sink, stove, counter
				const run = D - 1.2;
				const z0 = r.z0 + 0.6;
				const kf = (z: number) => at(outerX + inSide * 0.32, z, faceIn);
				const fz = z0 + 0.45;
				const ff = kf(fz);
				box(A, ff, -0.45, 0, -0.33, 0.45, 2.0, 0.33, C.chrome, 'b');
				solid(ff, -0.45, 0, -0.33, 0.45, 2.0, 0.33);
				this.sinkAnchor('fridge', ff, r.id, { w: 0.9, d: 0.66 });
				const cz0 = z0 + 1.0, cz1 = z0 + run;
				const cf = at(outerX + inSide * 0.32, (cz0 + cz1) / 2, faceIn);
				const half = (cz1 - cz0) / 2;
				box(A, cf, -half, 0, -0.32, half, 0.86, 0.3, C.cab, 'b');
				box(A, cf, -half - 0.02, 0.86, -0.33, half + 0.02, 0.92, 0.33, C.counter, 'b');
				box(A, cf, -half, 1.45, -0.32, half, 2.2, -0.0, C.cab, 'b');
				solid(cf, -half, 0, -0.32, half, 0.92, 0.33);
				const skf = cf.sub(-half * 0.35, 0, 0, 0);
				box(A, skf, -0.4, 0.88, -0.2, 0.4, 0.93, 0.2, C.chrome, 'b');
				this.sinkAnchor('sink', skf, r.id, { w: 0.8, d: 0.6 });
				const stf = cf.sub(half * 0.4, 0, 0, 0);
				box(A, stf, -0.38, 0.92, -0.28, 0.38, 0.94, 0.28, C.black, 'b');
				this.sinkAnchor('stove', stf, r.id, { w: 0.76, d: 0.6 });
				// island with bar stools (mansion) or a breakfast bar
				const ix = cx + inSide * -0.4, iz = cz + (h.kind === 'mansion' ? -0.5 : 0.2);
				const isf = at(ix, iz, faceIn);
				const iw = h.kind === 'mansion' ? 1.4 : 0.9;
				box(A, isf, -iw, 0, -0.45, iw, 0.9, 0.45, C.cab, 'b');
				box(A, isf, -iw - 0.05, 0.9, -0.5, iw + 0.05, 0.95, 0.6, C.counter, 'b');
				solid(isf, -iw, 0, -0.45, iw, 0.95, 0.6);
				for (let q = -1; q <= 1; q += h.kind === 'mansion' ? 1 : 2)
				{
					const bf = isf.sub(q * iw * 0.6, 0, 1.0, Math.PI);
					cyl(A, bf, 0, 0, 0, 0.75, 0.18, 0.18, 6, C.steel, true);
					this.sinkAnchor('barStool', bf, r.id, { top: 0.77 });
				}
				// dining table near the rear glass
				const tz = r.part === 'rear' ? r.z0 + 1.7 : r.z1 - 1.7;
				const tx = cx - inSide * (W * 0.12);
				const tf = at(tx, tz, 0);
				const tw = h.kind === 'mansion' ? 1.2 : 0.8;
				box(A, tf, -tw, 0.72, -0.5, tw, 0.77, 0.5, C.woodDark, 'b');
				box(A, tf, -0.1, 0, -0.1, 0.1, 0.72, 0.1, C.steel, 'b');
				solid(tf, -tw, 0, -0.5, tw, 0.77, 0.5);
				const n = h.kind === 'mansion' ? 3 : 2;
				for (let i = 0; i < n; i++)
					for (const q of [-1, 1])
					{
						const u = -tw * 0.7 + (tw * 1.4) * i / (n - 1);
						const chf = tf.sub(u, 0, q * 0.85, q > 0 ? Math.PI : 0);
						this.chair(A, chf);
						this.sinkAnchor('chair', chf, r.id, { top: 0.48 });
					}
				// pendant lights over the island
				for (let q = -1; q <= 1; q += 2) box(GL, isf, q * iw * 0.5 - 0.12, this.ceilH(k) - 0.9, -0.12, q * iw * 0.5 + 0.12, this.ceilH(k) - 0.7, 0.12, C.glow);
				break;
			}
			case 'den':
			{
				const df = at(cx, r.z1 - 0.55, Math.PI);
				this.desk(A, df);
				solid(df, -0.7, 0, -0.35, 0.7, 0.76, 0.35);
				this.sinkAnchor('laptop', df, r.id, { deskH: 0.76 }, 0.76);
				const of = df.sub(0, 0, 0.8, Math.PI);
				this.chair(A, of);
				this.sinkAnchor('officeChair', of, r.id, { top: 0.52 });
				// bookshelves on the outer wall
				const bf = at(outerX + inSide * 0.2, cz - 1, faceIn);
				box(A, bf, -1.6, 0, -0.18, 1.6, 2.2, 0.18, C.woodDark, 'b');
				for (let y = 0.4; y < 2.1; y += 0.42) box(A, bf, -1.5, y, 0.0, 1.5, y + 0.28, 0.17, [0.5 + 0.1 * Math.sin(y * 9), 0.3, 0.25], 'b');
				solid(bf, -1.6, 0, -0.18, 1.6, 2.2, 0.18);
				const sf = at(cx + inSide * 1.2, r.z0 + 0.7, 0);
				this.couch(A, sf, 2.0);
				solid(sf, -1.0, 0, -0.45, 1.0, 0.85, 0.45);
				this.sinkAnchor('couch', sf, r.id, { w: 2.0, d: 0.9, top: 0.49 });
				if (r.bath) this.bathroom(r, r.bath, false, true);
				break;
			}
			case 'lounge':
			{
				// bar along the outer wall, stools, couch + TV, pool-table-sized games table
				const bf = at(outerX + inSide * 1.2, cz + 1, faceIn + Math.PI);
				box(A, bf, -1.8, 0, -0.3, 1.8, 1.05, 0.3, C.woodDark, 'b');
				box(A, bf, -1.85, 1.05, -0.35, 1.85, 1.1, 0.4, C.counter, 'b');
				solid(bf, -1.8, 0, -0.3, 1.8, 1.1, 0.4);
				const shelf = at(outerX + inSide * 0.2, cz + 1, faceIn);
				box(A, shelf, -1.6, 0, -0.15, 1.6, 2.3, 0.15, C.woodDark, 'b');
				for (let i = -1; i <= 1; i++) { const sf = bf.sub(i * 1.1, 0, -0.75, Math.PI); cyl(A, sf, 0, 0, 0, 0.75, 0.18, 0.18, 6, C.steel, true); this.sinkAnchor('barStool', bf.sub(i * 1.1, 0, 0.75, Math.PI), r.id, { top: 0.77 }); }
				const tf = at(cx, r.z1 - 0.3, Math.PI);
				box(A, tf, -1.3, 0, -0.25, 1.3, 0.5, 0.2, C.woodDark, 'b');
				box(A, tf, -1.2, 0.75, -0.12, 1.2, 2.0, -0.06, C.black);
				solid(tf, -1.3, 0, -0.25, 1.3, 0.5, 0.2);
				const sf = at(cx, r.z1 - 3.6, 0);
				this.couch(A, sf, 2.6);
				solid(sf, -1.3, 0, -0.45, 1.3, 0.85, 0.45);
				this.sinkAnchor('couch', sf, r.id, { w: 2.6, d: 0.9, top: 0.49 });
				const gt = at(cx - inSide * 0.5, r.z0 + 2.6, 0);
				box(A, gt, -1.2, 0.7, -0.65, 1.2, 0.85, 0.65, [0.1, 0.4, 0.2], 'b');
				box(A, gt, -1.1, 0, -0.55, 1.1, 0.7, 0.55, C.woodDark, 'tb');
				solid(gt, -1.2, 0, -0.65, 1.2, 0.85, 0.65);
				break;
			}
			case 'garage':
			{
				const wf = at(cx, r.z0 + 0.35, 0);
				box(A, wf, -2.0, 0, -0.3, 2.0, 0.9, 0.3, C.steel, 'b');
				box(A, wf, -2.0, 1.2, -0.3, 2.0, 2.4, -0.05, mul(C.cab, 0.8), 'b');
				solid(wf, -2.0, 0, -0.3, 2.0, 0.9, 0.3);
				const sf = at(outerX + inSide * 0.3, cz, faceIn);
				box(A, sf, -1.5, 0, -0.25, 1.5, 2.0, 0.25, C.steel, 'b');
				solid(sf, -1.5, 0, -0.25, 1.5, 2.0, 0.25);
				break;
			}
		}
	}

	/** Toilet, vanity + sink, tub/shower inside rect b = [x0,z0,x1,z1]. */
	private bathroom(r: Room, b: number[], full: boolean, powder?: boolean): void
	{
		if (GEO_AUDIT.bath) this.auditBath(r, b, full, powder);   // [K] bathroom validator (tests only)
		const h = this.h, k = r.k, F = h.F[k], A = this.I[k].get('plain'), S = this.lv[k];
		const at = (x: number, z: number, rot: number) => F.sub(x, 0, z, rot);
		const room = r.id + 50;
		const inS = -r.side;
		// [K] an ensuite's bedroom-facing partition is centred on b[0]/b[2]: keep fixtures off it (they stood 6 cm inside it)
		const ens = r.bath === b;
		const outer = (r.side < 0 ? b[0] : b[2]) + (ens ? inS * (TI / 2 + 0.01) : 0);
		const faceIn = r.side < 0 ? Math.PI / 2 : -Math.PI / 2;
		const cz = (b[1] + b[3]) / 2, D = b[3] - b[1];
		// toilet on the outer side
		const tz = r.part === 'rear' ? b[1] + 0.45 : b[3] - 0.45;
		const toil = at(outer + inS * 0.36, full ? b[1] + 0.5 : tz, faceIn);
		box(A, toil, -0.2, 0, -0.34, 0.2, 0.42, 0.25, C.white, 'b');
		box(A, toil, -0.22, 0.42, -0.36, 0.22, 0.8, -0.18, C.white, 'b');
		S.box(toil, 0, 0.21, -0.05, 0.2, 0.21, 0.3);
		this.sinkAnchor('toilet', toil, room, { w: 0.42, d: 0.64, top: 0.44, z: 0.08 }, 0);
		// vanity
		let vz = full ? cz : (r.part === 'rear' ? b[3] - 0.5 : b[1] + 0.5);
		// [K] ensuite: the vanity stays out of the door swing (door centred on the partition); narrower when it must
		let vw = 0.5;
		if (ens)
		{
			const zMid = (b[1] + b[3]) / 2, sw = DOOR_W / 2 + 0.02;
			const lo = r.part === 'rear' ? zMid + sw : b[1] + 0.02, hi = r.part === 'rear' ? b[3] - 0.02 : zMid - sw;
			vw = Math.min(0.5, (hi - lo) / 2 - 0.02);
			vz = r.part === 'rear' ? hi - vw - 0.02 : lo + vw + 0.02;
		}
		const vf = at(outer + inS * 0.27, vz, faceIn);
		box(A, vf, -vw, 0, -0.27, vw, 0.82, 0.25, C.cab, 'b');
		box(A, vf, -vw - 0.02, 0.82, -0.28, vw + 0.02, 0.87, 0.27, C.counter, 'b');
		box(A, vf, -vw + 0.05, 1.1, -0.27, vw - 0.05, 1.9, -0.25, [0.75, 0.82, 0.86]);   // [K] mirror proud of the wall (was coplanar)
		S.box(vf, 0, 0.43, 0, vw, 0.43, 0.27);
		this.sinkAnchor('bathSink', vf, room, { w: 0.9, d: 0.5 }, 0);
		if (powder) { this.lightIn(r, b, room); return; }
		// tub / shower along the far side
		const tw = ens && b[2] - b[0] < 2.8 ? 1.6 : 1.7, td = 0.76;   // [K] a 1.6 m tub in the small ensuites keeps the door swing clear
		const tx = (b[0] + b[2]) / 2 + inS * 0.25;
		const tzc = r.part === 'rear' ? b[1] + td / 2 + 0.05 : b[3] - td / 2 - 0.05;
		const tubZ = full ? b[3] - td / 2 - 0.05 : (r.part === 'rear' ? b[3] - td / 2 - 0.05 : b[1] + td / 2 + 0.05);
		void tzc;
		// [K] ensuite tub against the hall-side wall (it ran 13 cm through it in the smaller homes)
		const tubX = full ? (b[0] + b[2]) / 2 : (ens ? (inS > 0 ? b[2] - tw / 2 - 0.02 : b[0] + tw / 2 + 0.02) : tx + inS * 0.3);
		const tf = at(tubX, tubZ, 0);
		box(A, tf, -tw / 2, 0, -td / 2, tw / 2, 0.56, td / 2, C.white, 't');
		box(A, tf, -tw / 2 + 0.08, 0.12, -td / 2 + 0.08, tw / 2 - 0.08, 0.13, td / 2 - 0.08, [0.85, 0.9, 0.95], 'b');
		box(this.I[k].get('glassPane'), tf, -tw / 2 + 0.6, 0.56, -td / 2, -tw / 2 + 0.62, 2.0, td / 2, C.glassTint, 'b');
		S.box(tf, 0, 0.28, 0, tw / 2, 0.28, td / 2);
		this.sinkAnchor('bathtub', tf, room, { w: tw, d: td, floor: 0.13, head: [-tw / 2 + 0.15, 1.95, 0] }, 0);
		if (full)
		{
			// washer + dryer
			for (let i = 0; i < 2; i++)
			{
				const wf = at(r.side < 0 ? b[2] - 0.4 : b[0] + 0.4, b[1] + 0.5 + i * 0.75, r.side < 0 ? -Math.PI / 2 : Math.PI / 2);
				box(A, wf, -0.33, 0, -0.3, 0.33, 0.88, 0.3, C.white, 'b');
				S.box(wf, 0, 0.44, 0, 0.33, 0.44, 0.3);
			}
		}
		void D;
		this.lightIn(r, b, room);
	}

	/** [K] test hook: the bathroom() fixture rects (same formulas, no side effects) for the bathroom validator. */
	private auditBath(r: Room, b: number[], full: boolean, powder?: boolean): void
	{
		const inS = -r.side, faceIn = r.side < 0 ? Math.PI / 2 : -Math.PI / 2, ens = r.bath === b;
		const outer = (r.side < 0 ? b[0] : b[2]) + (ens ? inS * (TI / 2 + 0.01) : 0);
		const cz = (b[1] + b[3]) / 2;
		const tz = r.part === 'rear' ? b[1] + 0.45 : b[3] - 0.45;
		const fx = [fixRect('toilet', outer + inS * 0.36, full ? b[1] + 0.5 : tz, faceIn, -0.22, 0.22, -0.36, 0.25)];
		let vz = full ? cz : (r.part === 'rear' ? b[3] - 0.5 : b[1] + 0.5), vw = 0.5;
		if (ens) { const zMid = (b[1] + b[3]) / 2, sw = DOOR_W / 2 + 0.02; const lo = r.part === 'rear' ? zMid + sw : b[1] + 0.02, hi = r.part === 'rear' ? b[3] - 0.02 : zMid - sw; vw = Math.min(0.5, (hi - lo) / 2 - 0.02); vz = r.part === 'rear' ? hi - vw - 0.02 : lo + vw + 0.02; }
		fx.push(fixRect('bathSink', outer + inS * 0.27, vz, faceIn, -vw - 0.02, vw + 0.02, -0.28, 0.27));
		if (!powder)
		{
			const tx = (b[0] + b[2]) / 2 + inS * 0.25, htw = (ens && b[2] - b[0] < 2.8 ? 1.6 : 1.7) / 2;
			const tubZ = full ? b[3] - 0.38 - 0.05 : (r.part === 'rear' ? b[3] - 0.38 - 0.05 : b[1] + 0.38 + 0.05);
			const tubX = full ? (b[0] + b[2]) / 2 : (ens ? (inS > 0 ? b[2] - htw - 0.02 : b[0] + htw + 0.02) : tx + inS * 0.3);
			fx.push(fixRect('bathtub', tubX, tubZ, 0, -htw, htw, -0.38, 0.38));
			if (full) for (let i = 0; i < 2; i++) fx.push(fixRect('washer', r.side < 0 ? b[2] - 0.4 : b[0] + 0.4, b[1] + 0.5 + i * 0.75, r.side < 0 ? -Math.PI / 2 : Math.PI / 2, -0.33, 0.33, -0.3, 0.3));
		}
		// clear room: ensuite partitions (TI) stand on the bath's bedroom-facing edges; a full bathroom is its room
		const P = this.h.P, room = { x0: b[0], x1: b[2], z0: b[1], z1: b[3], doors: [] as number[][], tiled: true };
		if (r.bath === b)
		{
			if (r.side < 0) room.x0 += TI / 2; else room.x1 -= TI / 2;
			if (r.part === 'rear') room.z0 += TI / 2; else room.z1 -= TI / 2;
			room.doors.push([r.side < 0 ? room.x0 : room.x1, (b[1] + b[3]) / 2]);
		}
		else if (r.door !== undefined) room.doors.push([r.side < 0 ? P.hx0 - TI / 2 : P.hx1 + TI / 2, r.door]);
		GEO_AUDIT.bath('mountain home' + (r.bath === b ? ' ensuite' : ''), room, fx, true);
	}

	private lightIn(r: Room, b: number[], room: number): void
	{
		const h = this.h, k = r.k, F = h.F[k];
		const x = (b[0] + b[2]) / 2, z = (b[1] + b[3]) / 2;
		box(this.I[k].get('stationGlow'), F, x - 0.25, this.ceilH(k) - 0.04, z - 0.25, x + 0.25, this.ceilH(k), z + 0.25, C.glow, 't');
		const lp = F.p(x, this.ceilH(k) - 0.3, z);
		this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xf2f4ff, range: 5, night: false });
		h.stats.lights++;
		this.sinkAnchor('ceilingLight', F.sub(x, 0, z, 0), room, null, this.ceilH(k) - 0.05);
		this.sinkAnchor('roomSpot', F.sub(x, 0, z, 0), room, { spot: this.ctx.lightSpots.length - 1 });
	}

	// furniture pieces (local: front +z, origin on the floor)
	private bed(A: GeoAccum, f: Frame, bw: number, L: number): void
	{
		box(A, f, -bw / 2, 0.05, -L / 2, bw / 2, 0.34, L / 2, C.woodDark, 'b');
		box(A, f, -bw / 2 + 0.02, 0.34, -L / 2 + 0.02, bw / 2 - 0.02, 0.56, L / 2 - 0.02, C.white, 'b');
		box(A, f, -bw / 2 - 0.02, 0.4, -L / 2 + 0.6, bw / 2 + 0.02, 0.62, L / 2 + 0.02, C.bedding, 'b');
		box(A, f, -bw / 2 - 0.03, 0.42, L / 2 - 0.55, bw / 2 + 0.03, 0.635, L / 2 - 0.2, C.fabric, 'b');
		for (let i = 0; i < 2; i++) { const px = -bw / 4 + i * bw / 2; box(A, f, px - bw / 4 + 0.06, 0.56, -L / 2 + 0.08, px + bw / 4 - 0.06, 0.72, -L / 2 + 0.48, C.white, 'b'); }
		box(A, f, -bw / 2 - 0.15, 0, -L / 2 - 0.08, bw / 2 + 0.15, 1.3, -L / 2, C.woodDark, 'b');
	}

	private wardrobe(A: GeoAccum, f: Frame): void
	{
		box(A, f, -0.95, 0, -0.32, 0.95, 2.2, 0.3, C.wood, 'b');
		box(A, f, -0.005, 0.1, 0.3, 0.005, 2.1, 0.31, C.woodDark, 'b');
		for (const q of [-1, 1]) box(A, f, q * 0.08 - 0.015, 1.0, 0.3, q * 0.08 + 0.015, 1.3, 0.34, C.chrome, 'b');
	}

	private desk(A: GeoAccum, f: Frame): void
	{
		box(A, f, -0.7, 0.72, -0.35, 0.7, 0.76, 0.35, C.woodDark, 'b');
		for (const q of [-1, 1]) box(A, f, q * 0.66 - 0.03, 0, -0.32, q * 0.66 + 0.03, 0.72, 0.32, C.steel, 'b');
		box(A, f, -0.17, 0.76, -0.12, 0.17, 0.78, 0.1, C.black, 'b');
	}

	private chair(A: GeoAccum, f: Frame): void
	{
		box(A, f, -0.22, 0.44, -0.22, 0.22, 0.49, 0.22, C.fabric, 'b');
		box(A, f, -0.22, 0.49, -0.24, 0.22, 0.95, -0.2, C.fabric, 'b');
		for (const a of [-1, 1]) for (const b of [-1, 1]) box(A, f, a * 0.19 - 0.02, 0, b * 0.19 - 0.02, a * 0.19 + 0.02, 0.44, b * 0.19 + 0.02, C.steel, 'tb');
	}

	private armchair(A: GeoAccum, f: Frame): void
	{
		box(A, f, -0.42, 0.1, -0.38, 0.42, 0.5, 0.38, C.fabric2, 'b');
		box(A, f, -0.42, 0.5, -0.38, 0.42, 0.95, -0.22, C.fabric2, 'b');
		for (const q of [-1, 1]) box(A, f, q * 0.42 - (q > 0 ? 0.14 : 0), 0.5, -0.38, q * 0.42 + (q < 0 ? 0.14 : 0), 0.68, 0.4, mul(C.fabric2, 0.9), 'b');   // [K] arms 2 cm proud of the seat front
	}

	private couch(A: GeoAccum, f: Frame, w: number): void
	{
		box(A, f, -w / 2, 0.1, -0.45, w / 2, 0.45, 0.45, C.fabric, 'b');
		box(A, f, -w / 2, 0.45, -0.45, w / 2, 0.9, -0.22, C.fabric, 'b');
		for (const q of [-1, 1]) box(A, f, q * w / 2 - (q > 0 ? 0.18 : 0), 0.45, -0.45, q * w / 2 + (q < 0 ? 0.18 : 0), 0.65, 0.45, mul(C.fabric, 0.9), 'b');
		for (let i = 0; i < 3; i++) box(A, f, -w / 2 + 0.2 + i * (w - 0.4) / 3 + 0.02, 0.45, -0.2, -w / 2 + 0.2 + (i + 1) * (w - 0.4) / 3 - 0.02, 0.52, 0.42, mul(C.fabric, 1.08), 'b');
	}

	// -------------------------------------------------------------------- meshes, bodies

	private finish(): void
	{
		const ctx = this.ctx, h = this.h;
		const mats: any = ctx.mats;
		const mesh = (acc: GeoAccum, key: string, parent: THREE.Group | null): number =>
		{
			if (acc.empty) return 0;
			const mat = mats[key] || mats.plain;
			const tris = acc.idx.length / 3;
			const m = addMesh(ctx, acc.toGeometry(), mat, parent === null, true, parent === null ? 'building' : undefined);
			m.name = 'mhome:' + h.key + ':' + key;
			if (parent) { ctx.world.graphicsWorld.remove(m); parent.add(m); }
			return tris;
		};
		for (const key of this.X.keys) { const t = mesh(this.X.get(key), key, null); if (t) { h.stats.trisExterior += t; h.stats.drawsExterior++; } }
		for (let k = 0; k < this.I.length; k++)
			for (const key of this.I[k].keys) { const t = mesh(this.I[k].get(key), key, h.groups[k]); if (t) { h.stats.trisInterior += t; h.stats.drawsInterior++; } }
		h.shell = this.shell.body(h.b.x, h.b.z, this.bodyMat);
		(h.shell as any).rrMountainHome = h.key;
		ctx.world.physicsWorld.addBody(h.shell);
		h.stats.shellShapes = this.shell.list.length;
		for (let k = 0; k < this.lv.length; k++)
		{
			const bd = this.lv[k].body(h.b.x, h.b.z, this.bodyMat);
			(bd as any).rrMountainHome = h.key + ':L' + k;
			h.bodies.push(bd);
			h.bodyOn.push(false);
			h.stats.levelShapes += this.lv[k].list.length;
		}
		this.homes.push(h);
		this.stats.homes++;
		if (h.kind === 'mansion') this.stats.mansions++; else this.stats.small++;
		this.stats.doors += h.stats.doors;
		this.stats.anchors += h.stats.anchors;
		this.stats.lightSpots += h.stats.lights;
		const kk = h.kind as 'mansion' | 'home';
		this.stats.trisMax[kk] = Math.max(this.stats.trisMax[kk], h.stats.trisExterior + h.stats.trisInterior);
		this.stats.drawsMax[kk] = Math.max(this.stats.drawsMax[kk], h.stats.drawsExterior + h.stats.drawsInterior);
		(h.b.rrMountainHome as any).spawn = h.spawn;
		(h.b.rrMountainHome as any).sign = h.sign;
	}
}

function rectMinus(r: number[], h: number[] | null): number[][]
{
	if (!h) return [r];
	const out: number[][] = [];
	const hx0 = Math.max(r[0], h[0]), hx1 = Math.min(r[2], h[2]), hz0 = Math.max(r[1], h[1]), hz1 = Math.min(r[3], h[3]);
	if (hx0 >= hx1 || hz0 >= hz1) return [r];
	if (hz0 > r[1]) out.push([r[0], r[1], r[2], hz0]);
	if (hz1 < r[3]) out.push([r[0], hz1, r[2], r[3]]);
	if (hx0 > r[0]) out.push([r[0], hz0, hx0, hz1]);
	if (hx1 < r[2]) out.push([hx1, hz0, r[2], hz1]);
	return out;
}

// ------------------------------------------------------------------------------------------ runtime

/** Shows / hides each home's storeys and switches their colliders (like StationRuntime). */
export class MountainHomesRuntime implements IUpdatable
{
	public updateOrder: number = 9;
	public stats = { visibleLevels: 0, activeBodies: 0 };
	private ctx: RealismCtx;
	private homes: MountainHome[];
	private acc = 1;
	private cam = new THREE.Vector3();

	constructor(ctx: RealismCtx, homes: MountainHome[]) { this.ctx = ctx; this.homes = homes; }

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
		for (let i = 0; i < vehs.length; i++) { const v = vehs[i]; const p = v && v.collision ? v.collision.position : (v && v.position); if (p) pts.push([p.x, p.y, p.z, 2]); }
		const interiors = !this.ctx.preset || (this.ctx.preset as any).interiors !== false;
		const near = Math.max(30, ((this.ctx.preset as any) && (this.ctx.preset as any).interiorDistance || 30) + 10);
		let vis = 0, bodies = 0;
		for (let hi = 0; hi < this.homes.length; hi++)
		{
			const h = this.homes[hi];
			const n = h.P.levels;
			const want: boolean[] = [], coll: boolean[] = [];
			for (let k = 0; k < n; k++) { want.push(false); coll.push(false); }
			const co = Math.cos(h.f.rot), sn = Math.sin(h.f.rot);
			for (let i = 0; i < pts.length; i++)
			{
				const p = pts[i];
				const dx = p[0] - h.b.x, dz = p[2] - h.b.z;
				const lx = dx * co - dz * sn, lz = dx * sn + dz * co;
				const inside = Math.abs(lx) < h.P.W / 2 + 0.8 && lz > -h.P.D / 2 - 5 && lz < h.P.D / 2 + 3;
				if (inside && p[1] > h.Y[0] - 3 && p[1] < h.Y[n] + 3)
				{
					let k = 0;
					while (k < n - 1 && p[1] > h.Y[k + 1] - 0.4) k++;
					for (let j = k - 1; j <= k + 1; j++) if (j >= 0 && j < n) { want[j] = true; coll[j] = true; }
				}
				else
				{
					const dist = Math.sqrt(lx * lx + lz * lz) - Math.max(h.P.W, h.P.D) / 2;
					if (p[3] === 1 && interiors && dist < near) { want[0] = true; if (n > 1 && dist < near * 0.6) want[1] = true; }
					if (dist < 12) { coll[0] = true; if (n > 1) coll[1] = true; }
				}
			}
			for (let k = 0; k < n; k++)
			{
				if (h.groups[k].visible !== want[k]) h.groups[k].visible = want[k];
				if (want[k]) vis++;
				if (coll[k] !== h.bodyOn[k])
				{
					if (coll[k]) pw.addBody(h.bodies[k]); else if (typeof pw.remove === 'function') pw.remove(h.bodies[k]); else pw.removeBody(h.bodies[k]);
					h.bodyOn[k] = coll[k];
				}
				if (h.bodyOn[k]) bodies++;
			}
		}
		this.stats.visibleLevels = vis;
		this.stats.activeBodies = bodies;
	}
}

/**
 * RealismWorldBuilder hook: builds the mountain homes. Call after the police stations and before
 * ctx.doors.finalize(). Idempotent. Sets (world as any).realismMountainHomes.
 */
export function buildMountainHomes(ctx: RealismCtx): any
{
	const w: any = ctx.world;
	if (w.realismMountainHomes) return w.realismMountainHomes;
	let api: any = { homes: [], stats: null, runtime: null, spawnFor: (): any => null, byIndex: (): any => null };
	try
	{
		const builder = new MountainHomesBuilder(ctx);
		const homes = builder.build();
		const runtime = new MountainHomesRuntime(ctx, homes);
		if (typeof w.registerUpdatable === 'function') w.registerUpdatable(runtime);
		const byBi: { [i: number]: MountainHome } = {};
		for (const h of homes) byBi[h.bi] = h;
		api = {
			homes: homes, stats: builder.stats, runtime: runtime,
			byIndex: (bi: number): MountainHome => byBi[bi] || null,
			spawnFor: (bi: number): any => { const h = byBi[bi]; return h ? { x: h.spawn.x, y: h.spawn.y, z: h.spawn.z, ry: h.spawn.ry } : null; },
		};
		console.log('[Realism] Mountain homes', homes.map((h) => h.name + ' (' + h.kind + ', ' + (h.stats.trisExterior + h.stats.trisInterior) + ' tris)').join(', '), builder.stats);
	}
	catch (e) { console.warn('[Realism] mountain homes failed', e); }
	w.realismMountainHomes = api;
	return api;
}
