/*
 * RealismClubBuilding.ts
 * ----------------------
 * Four storey neon-pink nightclubs, built the same way as the hotels (RealismHotels.ts):
 * Frame / AccumSet geometry merged per material, slabs, a scissor stairwell with walkable
 * ramp colliders, hallway + room layouts, DoorSystem doors and ctx.lightSpots (no real lights,
 * nothing casts shadows). The exterior is windowless (solid blacked-out facade with neon strips).
 *
 *  Floor 1  main floor: entrance lobby, 3 stages in a triangle (each with a pole) joined by raised
 *           walkable bridges, a ramp bridge from the rear stage to the backstage room (door),
 *           bar with stools, tables with chairs, 4 VIP booths (couches + rope stanchions), DJ booth,
 *           light-up dance floor.
 *  Floor 2  hallway of 12 identical private VIP rooms (couch, pole, candy-red walls, one light, door).
 *  Floor 3  boss office (boss laptop), 2 offices, break room, storage, security room (monitors),
 *           boss quarters (bed, nightstands, TV, desk, wardrobe, sofa) with a bathroom,
 *           a walk-in closet and a storage room, each behind its own door.
 *  Floor 4  one giant vault: 4 freestanding racks + wall racks (rack slots exported for loot),
 *           a security camera, and a heavy vault door (own pivot + collider, PIN logic lives in
 *           RealismClubs.ts).
 *  Outside  red carpet to the sidewalk, brass stanchions with red velvet ropes on both sides,
 *           canopy with the pink neon club name, neon name sign on the facade.
 *
 * Performance: one merged mesh per material per layer: 'building' (facade + roof, building
 * distance), 'core' (stairwell, interior distance) and one THREE.Group per floor whose
 * visibility AND colliders are switched by ClubRuntime (like HotelRuntime): upper floors only
 * exist while the player / camera is inside the building near them, floor 1 while close.
 *
 * Hook (RealismWorldBuilder.ts), right after `new HotelBuilder(ctx).build();` and BEFORE
 * `ctx.doors.finalize();`:
 *     buildClubShells(ctx);
 * If it was not called, Clubs (RealismClubs.ts) calls it itself later (doors are then left out,
 * since the door system is already finalized).
 *
 * Sets (world as any).realismClubShells = { shells, runtime, stats }.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx, addMesh } from './RealismContext';
import { JOINT } from './RealismInteriorKit';   // [K]
import { AccumSet, GeoAccum, Frame, box, boxC, cyl, cylZ, wallPieces, Opening, wallBand, wallJambs, flatRect, GEO_AUDIT } from './RealismGeometry';
import { canvasTexture } from './RealismMaterials';
import { HOTEL_DIMS } from './RealismHotels';
import { IUpdatable } from '../interfaces/IUpdatable';
import { frameAnchor } from './RealismSeating';   // [M] interaction anchors for the merged club furniture

// ------------------------------------------------------------------------------------- dimensions

const T = HOTEL_DIMS.T;            // outer wall
const SLAB = HOTEL_DIMS.SLAB;
const FLOOR_H = HOTEL_DIMS.FLOOR_H;
const HT = HOTEL_DIMS.HT;          // hallway / core wall thickness
const SW = HOTEL_DIMS.SW;          // stairwell inner width
const LANE = HOTEL_DIMS.LANE;
const CWALL = HOTEL_DIMS.CWALL;
const LAND = HOTEL_DIMS.LAND;
const PARAPET = HOTEL_DIMS.PARAPET;
const DOOR_H = HOTEL_DIMS.DOOR_H;
const G_H = 4.6;                   // club main floor, floor to floor
const HH = 1.0;                    // half width of the upper hallways
const RUN = 5.0;                   // stair flight run (longer than hotels: gentler with the tall main floor)
export const CLUB_FLOORS = 4;
export const CLUB_W = 30;
export const CLUB_D = 24;
const PT = 0.16;                   // partition wall thickness

// ----------------------------------------------------------------------------------------- colours

const PINK = [1.0, 0.16, 0.62], MAGENTA = [0.92, 0.1, 0.9], HOTPINK = [1.0, 0.42, 0.78], NEON_RED = [1, 0.12, 0.2];
const FACADE = [0.09, 0.06, 0.09], FACADE2 = [0.05, 0.035, 0.05];
const PLUM = [0.13, 0.05, 0.11], PLUM_D = [0.07, 0.03, 0.06], CEIL = [0.05, 0.03, 0.045];
const CANDY = [0.4, 0.02, 0.07], CANDY_D = [0.22, 0.01, 0.04], CARPET_R = [0.16, 0.02, 0.05];
const BLACK = [0.04, 0.035, 0.04], DARK = [0.1, 0.1, 0.11], STEEL = [0.6, 0.62, 0.66], STEEL_D = [0.32, 0.33, 0.36];
const CHROME = [0.85, 0.86, 0.9], BRASS = [0.86, 0.64, 0.24], VELVET = [0.55, 0.02, 0.09], LEATHER = [0.32, 0.03, 0.12];
const WOOD = [0.28, 0.16, 0.1], WOOD_D = [0.16, 0.09, 0.06], WHITE = [0.92, 0.9, 0.9], OFFICE = [0.24, 0.16, 0.2];
const OFFICE_F = [0.2, 0.18, 0.2], TILE = [0.82, 0.8, 0.84], CONCRETE = [0.4, 0.38, 0.4], SCREEN = [0.25, 0.55, 1.0];
const GOLD = [1, 0.8, 0.3];
const FACADE_P = [0.13, 0.09, 0.13], STONE = [0.16, 0.14, 0.16], GLASS = [0.035, 0.03, 0.06], MULLION = [0.2, 0.19, 0.23];

function mul(c: number[], k: number): number[] { return [c[0] * k, c[1] * k, c[2] * k]; }

// ------------------------------------------------------------------------------------------ types

export interface CPoint { x: number; y: number; z: number; rot: number; }
interface CShape { x: number; y: number; z: number; hx: number; hy: number; hz: number; rot: number; tilt: number; }

/** Collider list in world space; becomes one static compound body. */
export class ShapeList
{
	public list: CShape[] = [];

	public box(fr: Frame, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, extraRot?: number, tilt?: number): void
	{
		if (hx <= 0.001 || hy <= 0.001 || hz <= 0.001) return;
		const p = fr.p(cx, cy, cz);
		this.list.push({ x: p[0], y: p[1], z: p[2], hx: hx, hy: hy, hz: hz, rot: fr.rot + (extraRot || 0), tilt: tilt || 0 });
	}

	public mm(fr: Frame, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void
	{
		this.box(fr, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2);
	}

	/** Walkable ramp whose top face runs from (zS, yS) to (zE, yE) in frame fr (same maths as the hotel ramps). */
	public ramp(fr: Frame, x: number, hw: number, zS: number, yS: number, zE: number, yE: number): void
	{
		const dz = zE - zS, dy = yE - yS;
		const tilt = -Math.atan(dy / dz);
		const L = Math.sqrt(dz * dz + dy * dy);
		const th = 0.1;
		const cy = (yS + yE) / 2 - th * Math.cos(tilt);
		const cz = (zS + zE) / 2 - th * Math.sin(tilt);
		this.box(fr, x, cy, cz, hw, th, L / 2, 0, tilt);
	}

	public body(ox: number, oz: number, mat: CANNON.Material): CANNON.Body
	{
		const body = new CANNON.Body({ mass: 0 });
		body.material = mat;
		const yAxis = new CANNON.Vec3(0, 1, 0), xAxis = new CANNON.Vec3(1, 0, 0);
		for (let i = 0; i < this.list.length; i++)
		{
			const s = this.list[i];
			const q = new CANNON.Quaternion();
			q.setFromAxisAngle(yAxis, s.rot);
			if (s.tilt)
			{
				const qt = new CANNON.Quaternion();
				qt.setFromAxisAngle(xAxis, s.tilt);
				q.copy(q.mult(qt));
			}
			body.addShape(new CANNON.Box(new CANNON.Vec3(s.hx, s.hy, s.hz)), new CANNON.Vec3(s.x - ox, s.y, s.z - oz), q);
		}
		body.position.set(ox, 0, oz);
		body.updateMassProperties();
		body.aabbNeedsUpdate = true;
		return body;
	}
}

/** Heavy vault door: own pivot, own collider, opened by RealismClubs (PIN). */
export class VaultDoor
{
	public pivot: THREE.Group;
	public angle = 0;
	public target = 0;
	public openAngle = -1.75;
	public body: CANNON.Body;
	public bodyOn = false;
	public locked = true;
	public pos: CPoint;          // centre of the opening, antechamber side (for prompts)

	public get isOpen(): boolean { return this.target !== 0; }
	public open(): void { this.target = this.openAngle; }
	public close(): void { this.target = 0; }

	public update(dt: number, pw: any): void
	{
		if (this.angle !== this.target)
		{
			const sp = 1.1 * dt;
			const d = this.target - this.angle;
			this.angle = Math.abs(d) <= sp ? this.target : this.angle + Math.sign(d) * sp;
			this.pivot.rotation.y = this.pivotRot + this.angle;
			this.pivot.updateMatrix();
			this.pivot.updateMatrixWorld(true);
		}
		const want = this.angle > -0.35;   // closed or nearly closed blocks the opening
		if (pw && want !== this.bodyOn)
		{
			if (want) pw.addBody(this.body); else pw.remove(this.body);
			this.bodyOn = want;
		}
	}

	public pivotRot = 0;
}

export interface VaultSlot { x: number; y: number; z: number; rot: number; rack: number; shelf: number; kind: string; }

export interface ClubShell
{
	index: number;
	name: string;
	color: string;
	bi: number;
	b: any;
	f: Frame;
	w: number; d: number;
	ix0: number; ix1: number; iz0: number; iz1: number; sx1: number; rx0: number; xe: number;
	Y: number[];
	floorY: number;
	top: number;
	zA: number; zB: number;
	groups: THREE.Group[];
	shapes: ShapeList[];
	bodies: CANNON.Body[];
	bodyOn: boolean[];
	shellBody: CANNON.Body;
	doors: { [name: string]: number };
	a: any;                       // anchors (world points), see anchors section
	vault: VaultDoor;
	vaultContent: THREE.Group;
	gate: { body: CANNON.Body; on: boolean; x: number; y: number; z: number };
	tileMats: THREE.MeshLambertMaterial[];
	sign: THREE.Mesh;
	floorVisible: boolean[];
	feedForce: number;            // >0: floor 4 forced visible (camera feed render)
	anchors?: number;             // [M] interaction anchors registered for this club
}

// ---------------------------------------------------------------------------------------- builder

export class ClubShellBuilder
{
	private ctx: RealismCtx;
	private S: AccumSet;
	private c: ClubShell;
	private F: Frame[] = [];
	private shell: ShapeList;
	private doorsOk = false;
	public shells: ClubShell[] = [];
	public stats = { clubs: 0, doors: 0, lightSpots: 0, shellShapes: 0, floorShapes: [0, 0, 0, 0], tris: 0, drawCalls: 0 };
	private bodyMat = new CANNON.Material('clubMat');

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.bodyMat.friction = 0.3;
	}

	public build(names: { name: string; color: string }[]): ClubShell[]
	{
		const ctx = this.ctx;
		const doors: any = (ctx as any).doors;
		this.doorsOk = !!(doors && typeof doors.add === 'function' && doors.finalized !== true);
		this.ensureMaterials();
		const lights0 = ctx.lightSpots.length;
		const bs: any[] = ctx.data.buildings;
		for (let bi = 0; bi < bs.length; bi++)
		{
			const b = bs[bi];
			if (b.custom !== 'club') continue;
			const idx = this.shells.length;
			const nm = names[idx % names.length];
			const cn = b.club && b.club.name ? b.club.name : nm.name, cc = b.club && b.club.color ? b.club.color : nm.color;   // [A] permanent lot names
			try { this.buildOne(bi, b, idx, cn, cc); }
			catch (e) { console.warn('[Realism] club shell failed', bi, e); }
		}
		this.stats.lightSpots = ctx.lightSpots.length - lights0;
		console.log('[Realism] Club shells', this.shells.map((s) => s.name).join(', '), this.stats);
		return this.shells;
	}

	// ------------------------------------------------------------------------------- materials

	private ensureMaterials(): void
	{
		const mats = this.ctx.mats;
		if (!mats.clubNeon)
		{
			const m = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors });
			m.name = 'clubNeon';
			mats.clubNeon = m;
		}
	}

	// ------------------------------------------------------------------------------- accumulators

	private X(mat: string): GeoAccum { return this.S.get(mat + '|building'); }
	private C(mat: string): GeoAccum { return this.S.get(mat + '|core'); }
	private L(k: number, mat: string): GeoAccum { return this.S.get(mat + '|f' + k); }
	private clear(k: number): number { return (k === 0 ? G_H : FLOOR_H) - SLAB; }
	private pt(k: number, lx: number, ly: number, lz: number, lrot?: number): CPoint
	{
		const p = this.F[k].p(lx, ly, lz);
		return { x: p[0], y: p[1], z: p[2], rot: this.F[k].rot + (lrot || 0) };
	}
	private spot(k: number, lx: number, ly: number, lz: number, color: number, range: number, night?: boolean): void
	{
		const p = this.F[k].p(lx, ly, lz);
		this.ctx.lightSpots.push({ x: p[0], y: p[1], z: p[2], color: color, range: range, night: !!night });
	}

	private addDoor(spec: any, name?: string): number
	{
		if (!this.doorsOk) return -1;
		let i = -1;
		try { i = (this.ctx as any).doors.add(spec); } catch (e) { i = -1; }
		if (i >= 0) { this.stats.doors++; if (name) this.c.doors[name] = i; }
		return i;
	}

	/**
	 * Straight wall on floor k. axis 'x': runs along local x at local z = c; colA = +z side, colB = -z side.
	 * axis 'z': runs along local z at local x = c; colA = +x side, colB = -x side.
	 * Each door: u = centre along the wall; open = hole only; into = 'A' | 'B' (side the leaf swings into).
	 * Returns the DoorSystem indices (or -1) in the order given.
	 */
	private wall(k: number, axis: string, c: number, a0: number, a1: number, t: number, colA: number[], colB: number[], doors?: any[], h?: number): number[]
	{
		const F = this.F[k];
		const H = h || this.clear(k);
		const A = this.L(k, 'plain');
		let fr: Frame, colPos: number[], colNeg: number[];
		if (axis === 'x') { fr = F.sub(0, 0, c, 0); colPos = colA; colNeg = colB; }
		else { fr = F.sub(c, 0, 0, -Math.PI / 2); colPos = colB; colNeg = colA; }   // w+ = parent -x
		const ds = doors || [];
		const ops: Opening[] = [];
		for (let i = 0; i < ds.length; i++)
		{
			const dw = ds[i].w || 0.95, dh = ds[i].h || DOOR_H;
			ops.push({ u0: ds[i].u - dw / 2, u1: ds[i].u + dw / 2, v0: 0, v1: Math.min(dh, H - 0.05) });
		}
		// [K] faces run JOINT into the walls / floor / ceiling they butt against (sealed joints); colliders keep true extents
		wallBand(A, fr, a0 - JOINT, a1 + JOINT, -0.005, H + JOINT, ops, t / 2, 1, colPos);
		wallBand(A, fr, a0 - JOINT, a1 + JOINT, -0.005, H + JOINT, ops, -t / 2, -1, colNeg);
		for (let i = 0; i < ops.length; i++) wallJambs(A, fr, ops[i], -t / 2, t / 2, BLACK, false);
		// colliders
		const pieces = wallPieces(a1 - a0, H, ops.map((o) => ({ u0: o.u0 - a0, u1: o.u1 - a0, v0: o.v0, v1: o.v1 })));
		for (let i = 0; i < pieces.length; i++)
		{
			const p = pieces[i];
			this.c.shapes[k].box(fr, a0 + (p.u0 + p.u1) / 2, (p.v0 + p.v1) / 2, 0, (p.u1 - p.u0) / 2, (p.v1 - p.v0) / 2, t / 2);
		}
		// doors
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
				color: d.color || [0.12, 0.05, 0.1], locked: !!d.locked, openAngle: sign * Math.PI / 2,
				group: 'club:' + this.c.index, interior: true, label: d.label || 'Door',
			}, d.name));
		}
		return out;
	}

	/** Neon strip (thin glowing box) on floor k in local coords. */
	private neon(k: number, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col?: number[]): void
	{
		box(this.L(k, 'clubNeon'), this.F[k], x0, y0, z0, x1, y1, z1, col || PINK);
	}

	// ------------------------------------------------------------------------------------- one club

	private buildOne(bi: number, b: any, idx: number, name: string, color: string): void
	{
		const ctx = this.ctx;
		this.S = new AccumSet();
		this.shell = new ShapeList();
		const w = b.w, d = b.d;
		const f = new Frame(b.x, 0, b.z, b.rot || 0);
		const ix0 = -w / 2 + T, ix1 = w / 2 - T, iz0 = -d / 2 + T, iz1 = d / 2 - T;
		const sx1 = ix0 + SW, rx0 = sx1 + HT;
		const gY = b.groundY !== undefined ? b.groundY : b.baseY + 0.8;
		const floorY = gY + 0.18;
		const Y: number[] = [floorY, floorY + G_H];
		for (let k = 2; k <= CLUB_FLOORS; k++) Y.push(Y[k - 1] + FLOOR_H);
		const zA = -(HH + HT) - LAND, zB = zA - RUN;
		const groups: THREE.Group[] = [], shapes: ShapeList[] = [];
		for (let k = 0; k < CLUB_FLOORS; k++)
		{
			const g = new THREE.Group();
			g.name = 'club' + idx + ':floor' + (k + 1);
			g.visible = false;
			ctx.world.graphicsWorld.add(g);
			groups.push(g);
			shapes.push(new ShapeList());
		}
		this.F = [];
		for (let k = 0; k < CLUB_FLOORS; k++) this.F.push(new Frame(b.x, Y[k], b.z, b.rot || 0));
		this.c = {
			index: idx, name: name, color: color, bi: bi, b: b, f: f, w: w, d: d,
			ix0: ix0, ix1: ix1, iz0: iz0, iz1: iz1, sx1: sx1, rx0: rx0, xe: (rx0 + ix1) / 2,
			Y: Y, floorY: floorY, top: Y[CLUB_FLOORS] + PARAPET, zA: zA, zB: zB,
			groups: groups, shapes: shapes, bodies: [], bodyOn: [], shellBody: null, doors: {}, a: { tables: [], stools: [], booths: [], vipRooms: [] },
			vault: null, vaultContent: null, gate: null, tileMats: [], sign: null, floorVisible: [false, false, false, false], feedForce: 0,
		};
		this.exterior();
		this.slabs();
		this.core();
		this.floor1();
		this.floor2();
		this.floor3();
		this.floor4();
		this.flush();
		// bodies
		const c = this.c;
		c.shellBody = this.shell.body(b.x, b.z, this.bodyMat);
		ctx.world.physicsWorld.addBody(c.shellBody);
		this.stats.shellShapes += this.shell.list.length;
		for (let k = 0; k < CLUB_FLOORS; k++)
		{
			c.bodies.push(c.shapes[k].body(b.x, b.z, this.bodyMat));
			c.bodyOn.push(false);
			this.stats.floorShapes[k] += c.shapes[k].list.length;
		}
		this.shells.push(c);
		this.stats.clubs++;
	}

	// ------------------------------------------------------------------------------------- exterior
	//
	// v36 exterior, built ONLY with the Frame helpers in each face's own frame: u along the face,
	// v = world height, z = metres OUT of the face (z = 0 is the outer wall plane). Nothing is placed
	// with Object3D rotations, so a face can never be turned onto the wrong axis (the cause of the
	// old floating canopy / slab-like walls), and everything decorative sits at z > 0 with its
	// back face ('k') skipped, so nothing is ever coplanar with the wall it is mounted on.

	private exterior(): void
	{
		const c = this.c, b = c.b, f = c.f, w = c.w, d = c.d, Y = c.Y;
		const y0 = b.baseY - 0.3, top = c.top, xe = c.xe, fy = c.floorY;
		const W = this.X('plain'), N = this.X('clubNeon'), S = this.X('shiny');
		const sides = [
			{ fr: f.sub(0, 0, d / 2, 0), len: w, front: true, ends: true },
			{ fr: f.sub(w / 2, 0, 0, Math.PI / 2), len: d, front: false, ends: false },
			{ fr: f.sub(0, 0, -d / 2, Math.PI), len: w, front: false, ends: true },
			{ fr: f.sub(-w / 2, 0, 0, -Math.PI / 2), len: d, front: false, ends: false },
		];
		const entrance: Opening = { u0: xe - 1.3, u1: xe + 1.3, v0: fy - 0.02, v1: fy + 2.9 };
		const PX0 = xe - 2.2, PX1 = xe + 2.2;            // entrance portal (front face)
		const PIER = 0.22, CORNER = 0.8;
		for (let si = 0; si < 4; si++)
		{
			const s = sides[si], fr = s.fr, L = s.len, h2 = L / 2;
			const holes = s.front ? [entrance] : [];
			// wall plane: solid, blacked out (no real windows anywhere)
			wallBand(W, fr, -h2, h2, y0, top, holes, 0, 1, FACADE);
			// parapet inner face above the roof
			wallBand(W, fr, -h2 + T, h2 - T, Y[CLUB_FLOORS], top, [], -T, -1, mul(FACADE, 0.8));
			// corner piers: the front/back ones wrap the corner (extend PIER past the end), the side
			// ones stop at the corner, so no two faces ever overlap in the same plane
			const ce = s.ends ? PIER : 0;
			box(W, fr, -h2 - ce, y0, 0, -h2 + CORNER, top, PIER, FACADE_P, 'k');
			box(W, fr, h2 - CORNER, y0, 0, h2 + ce, top, PIER, FACADE_P, 'k');
			// intermediate piers (front: only outside the portal)
			const piers: number[] = [];
			for (let q = 1; q < 4; q++)
			{
				const u = -h2 + L * q / 4;
				if (s.front && u > PX0 - 1.2 && u < PX1 + 1.2) continue;
				piers.push(u);
				box(W, fr, u - 0.28, y0, 0, u + 0.28, top - 0.5, 0.14, FACADE_P, 'k');
			}
			// cornice (front/back wrap the corners, sides stop short of them)
			const cu = s.ends ? h2 + PIER + 0.12 : h2 - T;
			box(W, fr, -cu, top - 0.45, -T, cu, top + 0.1, s.ends ? 0.34 : 0.34, FACADE2);
			// plinth (dark stone base course), split around the portal
			const plinth = s.front ? [[-h2 + CORNER, PX0], [PX1, h2 - CORNER]] : [[-h2 + CORNER, h2 - CORNER]];
			for (let q = 0; q < plinth.length; q++) box(W, fr, plinth[q][0], y0, 0, plinth[q][1], fy + 0.55, 0.09, STONE, 'k');
			// neon outline: under the cornice, along the plinth, both corners (all faces)
			box(N, fr, -h2 + CORNER, top - 0.62, 0, h2 - CORNER, top - 0.54, 0.06, PINK, 'k');
			for (let q = 0; q < plinth.length; q++) box(N, fr, plinth[q][0], fy + 0.55, 0.09, plinth[q][1], fy + 0.6, 0.14, MAGENTA, 'k');
			box(N, fr, -h2 + CORNER, fy + 0.6, 0, -h2 + CORNER + 0.07, top - 0.54, 0.06, PINK, 'k');
			box(N, fr, h2 - CORNER - 0.07, fy + 0.6, 0, h2 - CORNER, top - 0.54, 0.06, PINK, 'k');
			// blacked-out window band on floors 2-4: smoked glass between the piers, mullions, sill
			const bayList: number[][] = [];
			let a = -h2 + CORNER;
			for (let q = 0; q < piers.length; q++) { bayList.push([a, piers[q] - 0.28]); a = piers[q] + 0.28; }
			bayList.push([a, h2 - CORNER]);
			for (let k = 1; k < CLUB_FLOORS; k++)
			{
				const vb = Y[k] + 0.85, vt = Y[k] + 2.45;
				for (let q = 0; q < bayList.length; q++)
				{
					const u0 = bayList[q][0] + 0.35, u1 = bayList[q][1] - 0.35;
					if (u1 - u0 < 0.8) continue;
					box(S, fr, u0, vb, 0, u1, vt, 0.05, GLASS, 'k');
					box(W, fr, u0 - 0.08, vb - 0.14, 0, u1 + 0.08, vb, 0.13, FACADE_P, 'k');      // sill
					box(W, fr, u0 - 0.08, vt, 0, u1 + 0.08, vt + 0.08, 0.08, FACADE2, 'k');      // head
					const n = Math.max(1, Math.round((u1 - u0) / 1.6));
					for (let m = 0; m <= n; m++)
					{
						const u = u0 + (u1 - u0) * m / n;
						box(S, fr, u - 0.04, vb, 0.05, u + 0.04, vt, 0.09, MULLION, 'k');
					}
					if (s.front) box(N, fr, u0, vb - 0.2, 0.13, u1, vb - 0.16, 0.16, MAGENTA, 'k');
				}
			}
			// colliders: the wall (entrance open) + the piers are thin enough to ignore
			const H = top - y0;
			const pieces = wallPieces(L, H, holes.map((o) => ({ u0: o.u0 + h2, u1: o.u1 + h2, v0: o.v0 - y0, v1: o.v1 - y0 })));
			for (let k = 0; k < pieces.length; k++)
			{
				const pc = pieces[k];
				this.shell.box(fr, -h2 + (pc.u0 + pc.u1) / 2, y0 + (pc.v0 + pc.v1) / 2, -T / 2, (pc.u1 - pc.u0) / 2, (pc.v1 - pc.v0) / 2, T / 2);
			}
		}
		// ---- entrance portal: stone surround, neon frame, double doors
		const fs = sides[0].fr;
		wallJambs(W, fs, entrance, 0, -T, BLACK, true);
		box(W, fs, PX0, y0, 0, entrance.u0, fy + 3.3, 0.3, FACADE_P, 'k');
		box(W, fs, entrance.u1, y0, 0, PX1, fy + 3.3, 0.3, FACADE_P, 'k');
		box(W, fs, entrance.u0, entrance.v1, 0, entrance.u1, fy + 3.3, 0.3, FACADE_P, 'k');
		box(N, fs, entrance.u0 - 0.1, fy + 0.02, 0.3, entrance.u0 - 0.02, entrance.v1 + 0.1, 0.35, PINK, 'k');
		box(N, fs, entrance.u1 + 0.02, fy + 0.02, 0.3, entrance.u1 + 0.1, entrance.v1 + 0.1, 0.35, PINK, 'k');
		box(N, fs, entrance.u0 - 0.1, entrance.v1 + 0.02, 0.3, entrance.u1 + 0.1, entrance.v1 + 0.1, 0.35, PINK, 'k');
		const hl = fs.p(xe - 1.3, fy, -T / 2), hr = fs.p(xe + 1.3, fy, -T / 2);
		const dl = this.addDoor({ kind: 'hinged', x: hl[0], y: hl[1], z: hl[2], rot: fs.rot, width: 1.3, height: 2.85, thickness: 0.06, color: [0.08, 0.03, 0.07], locked: false, openAngle: Math.PI / 2, group: 'club:' + c.index, label: 'Entrance' }, 'entranceL');
		const dr = this.addDoor({ kind: 'hinged', x: hr[0], y: hr[1], z: hr[2], rot: fs.rot + Math.PI, width: 1.3, height: 2.85, thickness: 0.06, color: [0.08, 0.03, 0.07], locked: false, openAngle: -Math.PI / 2, group: 'club:' + c.index, label: 'Entrance' }, 'entranceR');
		if (dl >= 0 && dr >= 0) { try { (this.ctx as any).doors.link(dl, dr); } catch (e) { /* ignore */ } }
		// ---- roof: membrane, stair bulkhead over the stair core, HVAC, beacon mast
		const roofY = Y[CLUB_FLOORS];
		flatRect(W, f, c.ix0, c.iz0, c.ix1, c.iz1, roofY, true, [0.17, 0.15, 0.17]);
		this.shell.box(f, 0, roofY - SLAB / 2, 0, w / 2, SLAB / 2, d / 2);
		box(W, f, c.ix0, roofY, c.iz0, c.sx1 + 0.4, roofY + 2.6, c.zA + 0.2, mul(FACADE, 1.4), 'b');
		box(W, f, c.ix0 - 0.05, roofY + 2.6, c.iz0 - 0.05, c.sx1 + 0.45, roofY + 2.75, c.zA + 0.25, FACADE2, 'b');
		for (let k = 0; k < 3; k++)
		{
			const hx = -2 + k * 4.2;
			box(W, f, hx, roofY, c.iz0 + 1.2, hx + 2.6, roofY + 1.25, c.iz0 + 3.4, STEEL_D, 'b');
			box(W, f, hx + 0.4, roofY + 1.25, c.iz0 + 1.6, hx + 2.2, roofY + 1.35, c.iz0 + 3.0, DARK, 'b');
		}
		cyl(S, f, c.ix1 - 1.2, roofY, c.iz0 + 1.2, 3.4, 0.05, 0.03, 4, STEEL);
		box(this.X('signalRed'), f, c.ix1 - 1.3, roofY + 3.4, c.iz0 + 1.1, c.ix1 - 1.1, roofY + 3.6, c.iz0 + 1.3, [1, 1, 1]);
		// ---- canopy: cantilevered from the facade over the doors, held by two tie rods to the wall
		const cy = fy + 3.3, cd = 3.2, cx0 = xe - 2.6, cx1 = xe + 2.6, cz0 = d / 2 + 0.3, cz1 = d / 2 + 0.3 + cd;
		box(W, f, cx0, cy, d / 2, cx1, cy + 0.34, cz1, BLACK);
		box(N, f, cx0 - 0.03, cy - 0.03, cz1, cx1 + 0.03, cy + 0.03, cz1 + 0.03, PINK);
		box(N, f, cx0 - 0.03, cy + 0.31, cz1, cx1 + 0.03, cy + 0.37, cz1 + 0.03, MAGENTA);
		box(N, f, cx0 - 0.03, cy - 0.03, cz0, cx0, cy + 0.03, cz1, PINK);
		box(N, f, cx1, cy - 0.03, cz0, cx1 + 0.03, cy + 0.03, cz1, PINK);
		for (let k = 0; k < 5; k++) boxC(N, f, xe - 2 + k, cy - 0.015, cz0 + cd * 0.5, 0.18, 0.03, 0.18, HOTPINK, 't');
		for (let s = -1; s <= 1; s += 2)
		{
			const x = xe + s * 2.35;
			rope(S, f, x, cz1 - 0.25, cy + 0.34, d / 2 + 0.05, cy + 2.4, 0.035, STEEL);
			box(S, f, x - 0.12, cy + 2.25, d / 2, x + 0.12, cy + 2.55, d / 2 + 0.08, STEEL, 'k');
		}
		this.shell.mm(f, cx0, cy, d / 2, cx1, cy + 0.34, cz1);
		const lp = f.p(xe, cy - 0.3, d / 2 + 1.8);
		this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xff3fa8, range: 11, night: true });
		// ---- signs: canopy fascia + rooftop sign on a steel frame at the front edge of the roof
		const signAcc = new GeoAccum();
		const signQuad = (cx: number, cyy: number, cz: number, wd: number) =>
		{
			const h = wd / 4;
			signAcc.face([f.p(cx - wd / 2, cyy - h / 2, cz), f.p(cx + wd / 2, cyy - h / 2, cz), f.p(cx + wd / 2, cyy + h / 2, cz), f.p(cx - wd / 2, cyy + h / 2, cz)], f.n(0, 0, 1), [[0, 0], [1, 0], [1, 1], [0, 1]], [1, 1, 1]);
		};
		box(W, f, cx0 + 0.1, cy + 0.34, cz1 - 0.12, cx1 - 0.1, cy + 1.5, cz1 - 0.02, BLACK);
		signQuad(xe, cy + 0.92, cz1 + 0.01, 4.6);
		const sw = Math.min(15, w * 0.52), sh = sw / 4, sz = c.iz1 - 1.0, sb = top + 0.35;
		box(W, f, xe - sw / 2 - 0.25, sb - 0.25, sz - 0.18, xe + sw / 2 + 0.25, sb + sh + 0.25, sz, BLACK);
		box(N, f, xe - sw / 2 - 0.3, sb - 0.3, sz, xe + sw / 2 + 0.3, sb - 0.22, sz + 0.05, PINK);
		box(N, f, xe - sw / 2 - 0.3, sb + sh + 0.22, sz, xe + sw / 2 + 0.3, sb + sh + 0.3, sz + 0.05, PINK);
		signQuad(xe, sb + sh / 2, sz + 0.02, sw);
		for (let q = -1; q <= 1; q++)
		{
			const x = xe + q * (sw / 2 - 0.6);
			box(S, f, x - 0.1, roofY, sz - 0.4, x + 0.1, sb + sh, sz - 0.18, STEEL_D, 'b');
			rope(S, f, x, sz - 3.2, roofY + 0.05, sz - 0.4, sb + sh * 0.7, 0.05, STEEL_D);
		}
		const sm = new THREE.MeshBasicMaterial({ map: clubSignTexture(c.name), transparent: true, alphaTest: 0.05, vertexColors: THREE.VertexColors });
		c.sign = addMesh(this.ctx, signAcc.toGeometry(), sm, false, false, 'building');
		c.sign.name = 'clubSign:' + c.name;
		const lp2 = f.p(xe, sb + sh / 2, d / 2 + 1.5);
		this.ctx.lightSpots.push({ x: lp2[0], y: lp2[1], z: lp2[2], color: 0xff2a90, range: 14, night: true });
		const gF = f.p(xe, 0, cz1);
		this.carpet(this.ctx.data.heightAt(gF[0], gF[2]));
	}

	/** Red carpet from the doors to the sidewalk, ramp steps, brass stanchions with velvet ropes. */
	private carpet(ygCanopy: number): void
	{
		const c = this.c, f = c.f, d = c.d, xe = c.xe, fy = c.floorY;
		const W = this.X('plain'), S = this.X('shiny');
		const len = Math.max(3, Math.min(14, (c.b.club && c.b.club.carpet) || 7));
		const gp0 = f.p(xe, 0, d / 2 + 1);
		const g0 = this.ctx.data.heightAt(gp0[0], gp0[2]);
		const rise = fy - g0;
		const run = rise > 0.04 ? Math.max(1.6, rise / 0.3) : 0;
		const surf = (z: number): number =>
		{
			const lz = z - d / 2;
			const p = f.p(xe, 0, z);
			const g = this.ctx.data.heightAt(p[0], p[2]);
			if (run > 0 && lz < run) return Math.max(g, fy - rise * (lz / run));
			return g;
		};
		if (run > 0)
		{
			const sx0 = xe - 2.4, sx1 = xe + 2.4;
			const ns = Math.max(1, Math.ceil(rise / 0.16));
			for (let k = 0; k < ns; k++)
			{
				const zt0 = d / 2 + run * k / ns, ztop = fy - rise * k / ns;
				box(W, f, sx0, g0 - 0.3, zt0, sx1, ztop, d / 2 + run * (k + 1) / ns, k % 2 ? [0.16, 0.14, 0.16] : [0.12, 0.1, 0.12], 'b');
			}
			this.shell.ramp(f, xe, 2.4, d / 2 + run, g0, d / 2, fy);
		}
		// carpet: 1 m strips following the ground / steps
		const cw = 1.0;
		const step = 0.5;
		for (let z = d / 2; z < d / 2 + len - 0.01; z += step)
		{
			const z1 = Math.min(d / 2 + len, z + step);
			const ya = surf(z) + 0.035, yb = surf(z1) + 0.035;
			W.face([f.p(xe - cw, ya, z), f.p(xe + cw, ya, z), f.p(xe + cw, yb, z1), f.p(xe - cw, yb, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], [0.5, 0.02, 0.06]);
			W.face([f.p(xe - cw - 0.06, ya - 0.002, z), f.p(xe - cw, ya - 0.002, z), f.p(xe - cw, yb - 0.002, z1), f.p(xe - cw - 0.06, yb - 0.002, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], GOLD);
			W.face([f.p(xe + cw, ya - 0.002, z), f.p(xe + cw + 0.06, ya - 0.002, z), f.p(xe + cw + 0.06, yb - 0.002, z1), f.p(xe + cw, yb - 0.002, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], GOLD);
		}
		// carpet inside the doorway (to the lobby)
		flatRect(W, f, xe - cw, d / 2 - T, xe + cw, d / 2, fy + 0.03, true, [0.5, 0.02, 0.06]);
		// stanchions: brass posts every 1.4 m on both sides, ropes between them
		const posts: number[] = [];
		for (let z = d / 2 + 0.9; z <= d / 2 + len - 0.2; z += 1.4) posts.push(z);
		for (let s = -1; s <= 1; s += 2)
		{
			const x = xe + s * 1.35;
			for (let i = 0; i < posts.length; i++)
			{
				const z = posts[i], y = surf(z);
				cyl(S, f, x, y, z, 0.03, 0.16, 0.16, 10, BRASS, true);
				cyl(S, f, x, y + 0.03, z, 0.95, 0.03, 0.03, 8, BRASS);
				cyl(S, f, x, y + 0.98, z, 0.06, 0.05, 0.03, 8, BRASS, true);
				if (i > 0)
				{
					const za = posts[i - 1], ya = surf(za) + 0.9, yb = y + 0.9;
					const segs = 4;
					for (let q = 0; q < segs; q++)
					{
						const t0 = q / segs, t1 = (q + 1) / segs;
						const sag = (t: number) => -0.14 * 4 * t * (1 - t);
						rope(W, f, x, za + (z - za) * t0, ya + (yb - ya) * t0 + sag(t0), za + (z - za) * t1, ya + (yb - ya) * t1 + sag(t1), 0.025, VELVET);
					}
				}
			}
		}
		const lp = f.p(xe, (posts.length ? surf(posts[posts.length - 1]) : ygCanopy) + 3, d / 2 + len * 0.6);
		this.ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xff4fb0, range: 9, night: true });
		c.a.carpetEnd = { x: f.p(xe, 0, d / 2 + len)[0], y: surf(d / 2 + len), z: f.p(xe, 0, d / 2 + len)[2], rot: f.rot };
		c.a.bouncer = (() => { const p = f.p(xe + 1.9, 0, d / 2 + 1.2); return { x: p[0], y: surf(d / 2 + 1.2), z: p[2], rot: f.rot }; })();
	}

	// ---------------------------------------------------------------------------------------- slabs

	private slabs(): void
	{
		const c = this.c, f = c.f, b = c.b, Y = c.Y;
		const { ix0, ix1, iz0, iz1, sx1, zA } = c;
		// ground floor (drawn with floor 1), collider in the shell
		this.shell.box(f, 0, (b.baseY + c.floorY) / 2, 0, c.w / 2, Math.max(0.05, (c.floorY - b.baseY) / 2), c.d / 2);
		flatRect(this.L(0, 'floor'), f, ix0, iz0, ix1, iz1, c.floorY, true, [0.13, 0.09, 0.12], 0.25);
		const floorCols = [null, [0.12, 0.05, 0.08], OFFICE_F, [0.42, 0.43, 0.46]];
		for (let k = 1; k <= CLUB_FLOORS; k++)
		{
			const y = Y[k], yb = y - SLAB;
			if (k < CLUB_FLOORS)
			{
				const A = this.L(k, 'floor');
				flatRect(A, f, sx1, iz0, ix1, iz1, y, true, floorCols[k], 0.25);
				flatRect(A, f, ix0, zA, sx1, iz1, y, true, floorCols[k], 0.25);
				const E = this.L(k, 'plain');
				E.face([f.p(ix0, yb, zA), f.p(sx1, yb, zA), f.p(sx1, y, zA), f.p(ix0, y, zA)], f.n(0, 0, -1), [[0, 0], [0, 0], [0, 0], [0, 0]], CONCRETE);
				this.shell.mm(f, sx1, yb, iz0, ix1, y, iz1);
				this.shell.mm(f, ix0, yb, zA, sx1, y, iz1);
			}
			// ceiling of the floor below
			const Cb = this.L(k - 1, 'plain');
			flatRect(Cb, f, sx1, iz0, ix1, iz1, yb, false, CEIL);
			flatRect(Cb, f, ix0, zA, sx1, iz1, yb, false, CEIL);
			if (k === CLUB_FLOORS) flatRect(this.C('plain'), f, ix0, iz0, sx1, zA, yb, false, CEIL);
		}
		// exterior inner faces, per floor (each floor has its own colour)
		const inner = [PLUM, CANDY, OFFICE, STEEL_D];
		const w = c.w, d = c.d;
		const sides = [
			{ fr: f.sub(0, 0, d / 2, 0), len: w },
			{ fr: f.sub(w / 2, 0, 0, Math.PI / 2), len: d },
			{ fr: f.sub(0, 0, -d / 2, Math.PI), len: w },
			{ fr: f.sub(-w / 2, 0, 0, -Math.PI / 2), len: d },
		];
		const entrance: Opening = { u0: c.xe - 1.3, u1: c.xe + 1.3, v0: c.floorY - 0.02, v1: c.floorY + 2.9 };
		for (let k = 0; k < CLUB_FLOORS; k++)
		{
			const A = this.L(k, 'plain'), N = this.L(k, 'clubNeon');
			for (let si = 0; si < 4; si++)
			{
				const s = sides[si];
				wallBand(A, s.fr, -s.len / 2 + T, s.len / 2 - T, Y[k], k < CLUB_FLOORS - 1 ? Y[k + 1] : Y[k] + this.clear(k), si   /* [K] up through the slab: seals the open stair core */ === 0 && k === 0 ? [entrance] : [], -T, -1, inner[k]);
				if (k !== 3)
				{
					// ceiling neon cove on every outer wall (pink), skirting glow on floor 1
					box(N, s.fr, -s.len / 2 + T + 0.05, Y[k] + this.clear(k) - 0.22, -T - 0.06, s.len / 2 - T - 0.05, Y[k] + this.clear(k) - 0.16, -T, k === 0 ? PINK : MAGENTA, 'f');
					if (k === 0)
					{
						const segs = si === 0 ? [[-s.len / 2 + T + 0.05, entrance.u0 - 0.1], [entrance.u1 + 0.1, s.len / 2 - T - 0.05]] : [[-s.len / 2 + T + 0.05, s.len / 2 - T - 0.05]];
						for (let q = 0; q < segs.length; q++) box(N, s.fr, segs[q][0], Y[k] + 0.08, -T - 0.05, segs[q][1], Y[k] + 0.13, -T, HOTPINK, 'f');
					}
				}
			}
		}
	}

	// ----------------------------------------------------------------------------------------- core

	private core(): void
	{
		const ctx = this.ctx, c = this.c, f = c.f, Y = c.Y;
		const A = this.C('plain'), N = this.C('clubNeon');
		const { ix0, iz0, iz1, sx1, rx0, zA, zB } = c;
		const yTop = Y[CLUB_FLOORS] - SLAB;
		const zw = -(HH + HT);
		// stair side wall (x sx1..rx0, z iz0..zw)
		A.face([f.p(sx1, c.floorY, zw), f.p(sx1, c.floorY, iz0), f.p(sx1, yTop, iz0), f.p(sx1, yTop, zw)], f.n(-1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], PLUM_D);
		A.face([f.p(rx0, c.floorY, iz0), f.p(rx0, c.floorY, zw), f.p(rx0, yTop, zw), f.p(rx0, yTop, iz0)], f.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], PLUM);
		this.shell.mm(f, sx1, c.floorY, iz0, rx0, yTop, zw);
		// stair hall wall with a door on every level
		const dxc = ix0 + SW / 2, dw = 0.95;
		const ops: Opening[] = [];
		for (let k = 0; k < CLUB_FLOORS; k++) ops.push({ u0: dxc - dw / 2, u1: dxc + dw / 2, v0: Y[k], v1: Y[k] + DOOR_H });
		wallBand(A, f, ix0, rx0, c.floorY, yTop, ops, -HH, 1, PLUM);
		wallBand(A, f, ix0, rx0, c.floorY, yTop, ops, zw, -1, PLUM_D);
		for (let k = 0; k < CLUB_FLOORS; k++)
		{
			const o = ops[k];
			wallJambs(A, f, o, zw, -HH, BLACK, false);
			box(N, f, o.u0 - 0.06, o.v0, -HH, o.u0, o.v1 + 0.06, -HH + 0.03, PINK, 'b');
			box(N, f, o.u1, o.v0, -HH, o.u1 + 0.06, o.v1 + 0.06, -HH + 0.03, PINK, 'b');
			box(N, f, o.u0, o.v1, -HH, o.u1, o.v1 + 0.06, -HH + 0.03, PINK);
			box(this.C('signalGreen'), f, dxc - 0.18, o.v1 + 0.18, -HH, dxc + 0.18, o.v1 + 0.32, -HH + 0.05, [1, 1, 1]);
			const ch = this.clear(k);
			this.shell.mm(f, ix0, Y[k], zw, o.u0, Y[k] + ch, -HH);
			this.shell.mm(f, o.u1, Y[k], zw, rx0, Y[k] + ch, -HH);
			const hp = f.p(o.u0, Y[k], -(HH + HT / 2));
			this.addDoor({ kind: 'hinged', x: hp[0], y: hp[1], z: hp[2], rot: f.rot, width: dw, height: DOOR_H, thickness: 0.05, color: [0.1, 0.06, 0.1], locked: false, openAngle: Math.PI / 2, group: 'club:' + c.index + ':stairs', interior: true, label: k === 0 ? 'Staff stairs' : 'Stairs' }, 'stairs' + k);
		}
		// closet / riser block on the upper floors (x ix0..rx0, z HH..iz1)
		A.face([f.p(rx0, Y[1], HH), f.p(ix0, Y[1], HH), f.p(ix0, yTop, HH), f.p(rx0, yTop, HH)], f.n(0, 0, -1), [[0, 0], [0, 0], [0, 0], [0, 0]], BLACK);
		A.face([f.p(rx0, Y[1], iz1), f.p(rx0, Y[1], HH), f.p(rx0, yTop, HH), f.p(rx0, yTop, iz1)], f.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], PLUM);
		A.face([f.p(ix0, Y[1] - SLAB, HH), f.p(rx0, Y[1] - SLAB, HH), f.p(rx0, Y[1] - SLAB, iz1), f.p(ix0, Y[1] - SLAB, iz1)], [0, -1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], CEIL);
		this.shell.mm(f, ix0, Y[1] - SLAB, HH, rx0, yTop, iz1);
		// centre wall + flights + mid landings
		box(A, f, ix0 + LANE, c.floorY, zB, ix0 + LANE + CWALL, yTop, zA, PLUM_D);
		this.shell.mm(f, ix0 + LANE, c.floorY, zB, ix0 + LANE + CWALL, yTop, zA);
		const xL0 = ix0, xL1 = ix0 + LANE, xR0 = ix0 + LANE + CWALL, xR1 = sx1;
		for (let k = 0; k < CLUB_FLOORS - 1; k++)
		{
			const y = Y[k], H = Y[k + 1] - Y[k], rise = H / 2;
			this.flight(A, 'A', xL0, xL1, zA, y, zB, y + rise);
			this.flight(A, 'B', xR0, xR1, zB, y + rise, zA, Y[k + 1]);
			box(A, f, ix0, y + rise - 0.2, iz0, sx1, y + rise, zB, [0.2, 0.18, 0.2]);
			this.shell.mm(f, ix0, y + rise - 0.2, iz0, sx1, y + rise, zB);
			box(N, f, ix0 + 0.05, y + rise + 2.5, iz0, sx1 - 0.05, y + rise + 2.56, iz0 + 0.06, PINK);
			const lp = f.p((ix0 + sx1) / 2, y + rise + 2.3, (iz0 + zB) / 2);
			ctx.lightSpots.push({ x: lp[0], y: lp[1], z: lp[2], color: 0xff6ac0, range: 6, night: false });
		}
		box(A, f, xR0, c.floorY, zA - 0.12, xR1, c.floorY + 2.0, zA, PLUM_D);
		this.shell.mm(f, xR0, c.floorY, zA - 0.12, xR1, c.floorY + 2.0, zA);
		const yt = Y[CLUB_FLOORS - 1];
		box(A, f, xL0, yt, zA - 0.08, xL1, yt + 1.1, zA, STEEL);
		this.shell.mm(f, xL0, yt, zA - 0.08, xL1, yt + 1.1, zA);
	}

	private flight(A: GeoAccum, lane: string, x0: number, x1: number, zS: number, yS: number, zE: number, yE: number): void
	{
		const f = this.c.f;
		const rise = yE - yS;
		const n = Math.max(6, Math.round(rise / 0.175));
		const sh = rise / n;
		for (let i = 0; i < n; i++)
		{
			const za = zS + (zE - zS) * i / n, zb = zS + (zE - zS) * (i + 1) / n;
			const yt = yS + sh * (i + 1);
			box(A, f, x0, yt - sh - 0.16, Math.min(za, zb), x1, yt, Math.max(za, zb), i % 2 ? [0.16, 0.13, 0.16] : [0.2, 0.17, 0.2], 'b');
		}
		A.face([f.p(x0, yS - 0.18, zS), f.p(x1, yS - 0.18, zS), f.p(x1, yE - 0.18, zE), f.p(x0, yE - 0.18, zE)], [0, -1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], PLUM_D);
		// neon handrail
		const rx = lane === 'A' ? x0 + 0.05 : x1 - 0.05;
		const r0 = rx - 0.03, r1 = rx + 0.03, hr = 0.9;
		const N = this.C('clubNeon');
		N.face([f.p(r0, yS + hr + 0.05, zS), f.p(r1, yS + hr + 0.05, zS), f.p(r1, yE + hr + 0.05, zE), f.p(r0, yE + hr + 0.05, zE)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], PINK);
		N.face([f.p(r0, yS + hr, zS), f.p(r0, yS + hr + 0.05, zS), f.p(r0, yE + hr + 0.05, zE), f.p(r0, yE + hr, zE)], f.n(-1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], PINK);
		N.face([f.p(r1, yS + hr + 0.05, zS), f.p(r1, yS + hr, zS), f.p(r1, yE + hr, zE), f.p(r1, yE + hr + 0.05, zE)], f.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], PINK);
		this.shell.ramp(f, (x0 + x1) / 2, (x1 - x0) / 2, zS, yS, zE, yE);
	}

	// ------------------------------------------------------------------------------- furniture kit

	/** [M] Interaction anchor (RealismInteractions) for a piece of club furniture on floor k (local coords). */
	private anchor(k: number, name: string, x: number, z: number, rot: number, dims?: any): void
	{
		frameAnchor(this.ctx, this.F[k], name, x, z, rot, dims, -1, 'club:' + this.c.index + ':f' + k);
		this.c.anchors = (this.c.anchors || 0) + 1;
	}

	private chair(k: number, x: number, z: number, rot: number, col: number[]): void
	{
		this.anchor(k, 'chair', x, z, rot, { top: 0.5 });   // [M]
		const fr = this.F[k].sub(x, 0, z, rot);
		const A = this.L(k, 'plain'), S = this.L(k, 'shiny');
		box(A, fr, -0.22, 0.42, -0.22, 0.22, 0.5, 0.22, col);
		box(A, fr, -0.22, 0.5, -0.24, 0.22, 0.95, -0.18, col);
		cyl(S, fr, 0, 0, 0, 0.42, 0.025, 0.025, 6, CHROME);
		cyl(S, fr, 0, 0, 0, 0.03, 0.2, 0.2, 8, CHROME, true);
	}

	private stool(k: number, x: number, z: number, faceRot?: number): void
	{
		this.anchor(k, 'barStool', x, z, faceRot || 0, { top: 0.81, exitZ: -0.6 });   // [M] faces the bar, get up away from it
		const F = this.F[k];
		const S = this.L(k, 'shiny'), A = this.L(k, 'plain');
		cyl(S, F, x, 0, z, 0.03, 0.2, 0.2, 8, CHROME, true);
		cyl(S, F, x, 0.03, z, 0.68, 0.03, 0.03, 6, CHROME);
		cyl(A, F, x, 0.71, z, 0.1, 0.2, 0.2, 10, LEATHER, true);
		cyl(S, F, x, 0.28, z, 0.03, 0.16, 0.16, 8, CHROME, true);
	}

	private roundTable(k: number, x: number, z: number, r: number, h: number, top: number[]): void
	{
		const F = this.F[k];
		const A = this.L(k, 'shiny');
		cyl(A, F, x, 0, z, 0.03, 0.28, 0.28, 10, BLACK, true);
		cyl(A, F, x, 0.03, z, h - 0.07, 0.05, 0.05, 6, CHROME);
		cyl(A, F, x, h - 0.04, z, 0.04, r, r, 14, top, true);
		this.c.shapes[k].box(F, x, h / 2, z, r * 0.7, h / 2, r * 0.7);
	}

	/** Couch facing local +z of its own frame (centre x, back at z - depth/2). */
	private couch(k: number, x: number, z: number, rot: number, len: number, col: number[], collide: boolean): void
	{
		this.anchor(k, 'couch', x, z, rot, { w: len, d: 0.9, top: 0.52, z: 0.04 });   // [M] one seat per ~0.6 m
		const fr = this.F[k].sub(x, 0, z, rot);
		const A = this.L(k, 'plain');
		box(A, fr, -len / 2, 0, -0.45, len / 2, 0.42, 0.45, mul(col, 0.8));
		box(A, fr, -len / 2 + 0.1, 0.42, -0.35, len / 2 - 0.1, 0.52, 0.42, col);
		box(A, fr, -len / 2, 0.42, -0.45, len / 2, 1.0, -0.22, col);
		box(A, fr, -len / 2, 0.42, -0.45, -len / 2 + 0.18, 0.7, 0.45, mul(col, 0.9));
		box(A, fr, len / 2 - 0.18, 0.42, -0.45, len / 2, 0.7, 0.45, mul(col, 0.9));
		if (collide) this.c.shapes[k].box(fr, 0, 0.35, -0.05, len / 2, 0.35, 0.42);
	}

	private pole(k: number, x: number, z: number, y0: number): void
	{
		const F = this.F[k];
		const h = this.clear(k) - y0;
		cyl(this.L(k, 'shiny'), F, x, y0, z, h, 0.045, 0.045, 10, CHROME);
		cyl(this.L(k, 'shiny'), F, x, y0, z, 0.03, 0.16, 0.16, 10, CHROME, true);
		this.c.shapes[k].box(F, x, y0 + h / 2, z, 0.05, h / 2, 0.05);
	}

	private stanchionRope(k: number, x0: number, z0: number, x1: number, z1: number): void
	{
		const F = this.F[k];
		const S = this.L(k, 'shiny'), A = this.L(k, 'plain');
		const pts = [[x0, z0], [x1, z1]];
		for (let i = 0; i < 2; i++)
		{
			cyl(S, F, pts[i][0], 0, pts[i][1], 0.03, 0.14, 0.14, 8, BRASS, true);
			cyl(S, F, pts[i][0], 0.03, pts[i][1], 0.92, 0.025, 0.025, 6, BRASS);
			cyl(S, F, pts[i][0], 0.95, pts[i][1], 0.05, 0.045, 0.03, 6, BRASS, true);
		}
		const ang = Math.atan2(x1 - x0, z1 - z0);
		const len = Math.sqrt((x1 - x0) * (x1 - x0) + (z1 - z0) * (z1 - z0));
		const fr = F.sub(x0, 0, z0, ang);
		for (let q = 0; q < 4; q++)
		{
			const t0 = q / 4, t1 = (q + 1) / 4;
			const sag = (t: number) => -0.12 * 4 * t * (1 - t);
			rope(A, fr, 0, len * t0, 0.88 + sag(t0), len * t1, 0.88 + sag(t1), 0.022, VELVET);
		}
	}

	private shelfUnit(k: number, x: number, z: number, rot: number, len: number, depth: number, h: number, shelves: number, col: number[], boxes: boolean): void
	{
		const fr = this.F[k].sub(x, 0, z, rot);
		const A = this.L(k, 'plain');
		for (let s = -1; s <= 1; s += 2) box(A, fr, s * len / 2 - (s > 0 ? 0.05 : 0), 0, -depth / 2, s * len / 2 + (s < 0 ? 0.05 : 0), h, depth / 2, col);
		for (let i = 0; i <= shelves; i++)
		{
			const y = 0.08 + i * (h - 0.12) / shelves;
			box(A, fr, -len / 2, y, -depth / 2, len / 2, y + 0.04, depth / 2, col);
			if (boxes && i < shelves)
				for (let u = -len / 2 + 0.15; u < len / 2 - 0.35; u += 0.45)
					if (((u * 7 + i * 3 + x) | 0) % 3 !== 0) box(A, fr, u, y + 0.04, -depth / 2 + 0.05, u + 0.36, y + 0.32, depth / 2 - 0.05, [0.45, 0.33, 0.2]);
		}
		this.c.shapes[k].box(fr, 0, h / 2, 0, len / 2, h / 2, depth / 2);
	}

	private desk(k: number, x: number, z: number, rot: number, len: number, col: number[]): void
	{
		const fr = this.F[k].sub(x, 0, z, rot);
		const A = this.L(k, 'plain');
		box(A, fr, -len / 2, 0.72, -0.4, len / 2, 0.77, 0.4, col);
		box(A, fr, -len / 2, 0, -0.4, -len / 2 + 0.06, 0.72, 0.4, mul(col, 0.8));
		box(A, fr, len / 2 - 0.06, 0, -0.4, len / 2, 0.72, 0.4, mul(col, 0.8));
		box(A, fr, -len / 2 + 0.06, 0.3, -0.4, len / 2 - 0.06, 0.72, -0.36, mul(col, 0.7));
		this.c.shapes[k].box(fr, 0, 0.385, 0, len / 2, 0.385, 0.4);
	}

	private monitor(k: number, fr: Frame, x: number, y: number, z: number, wd: number, ht: number, screen: number[]): void
	{
		box(this.L(k, 'plain'), fr, x - wd / 2 - 0.02, y - 0.02, z - 0.04, x + wd / 2 + 0.02, y + ht + 0.02, z, BLACK);
		box(this.L(k, 'clubNeon'), fr, x - wd / 2, y, z, x + wd / 2, y + ht, z + 0.005, screen, 'k');
	}

	private ceilingLamp(k: number, x: number, z: number, col: number[], color: number, range: number, size?: number): void
	{
		const F = this.F[k], h = this.clear(k), s = size || 0.5;
		box(this.L(k, 'plain'), F, x - s / 2 - 0.04, h - 0.06, z - s / 2 - 0.04, x + s / 2 + 0.04, h, z + s / 2 + 0.04, BLACK, 't');
		box(this.L(k, 'clubNeon'), F, x - s / 2, h - 0.08, z - s / 2, x + s / 2, h - 0.06, z + s / 2, col, 't');
		this.spot(k, x, h - 0.4, z, color, range);
	}

	// --------------------------------------------------------------------------------------- floor 1

	private floor1(): void
	{
		const c = this.c, k = 0, F = this.F[0];
		const A = this.L(k, 'plain'), S = this.L(k, 'shiny'), N = this.L(k, 'clubNeon');
		const { ix0, ix1, iz0, iz1, rx0, xe } = c;
		const H = this.clear(0);
		const SH = 0.6, SR = 1.6;
		// ---- lobby (front, around the entrance)
		const LZ = 7.4, lx0 = xe - 4.5, lx1 = xe + 4.5;
		this.wall(k, 'x', LZ, lx0, lx1, PT, PLUM, PLUM_D, [{ u: xe, w: 2.4, h: 2.8, open: true }]);
		this.wall(k, 'z', lx0, LZ + PT / 2, iz1, PT, PLUM, PLUM_D, []);
		this.wall(k, 'z', lx1, LZ + PT / 2, iz1, PT, PLUM_D, PLUM, []);
		box(N, F, xe - 1.3, 2.85, LZ - PT / 2 - 0.05, xe + 1.3, 2.92, LZ + PT / 2 + 0.05, PINK);
		flatRect(A, F, lx0 + 0.1, LZ + 0.1, lx1 - 0.1, iz1, 0.012, true, [0.3, 0.02, 0.08]);
		// cashier counter + coat check
		box(A, F, xe + 2.4, 0, 8.6, xe + 4.3, 1.1, 9.2, BLACK);
		box(S, F, xe + 2.35, 1.1, 8.55, xe + 4.35, 1.15, 9.25, CHROME);
		box(N, F, xe + 2.4, 0.05, 8.53, xe + 4.3, 0.1, 8.56, PINK);
		c.shapes[k].mm(F, xe + 2.4, 0, 8.6, xe + 4.3, 1.1, 9.2);
		this.monitor(k, F, xe + 3.3, 1.15, 8.95, 0.35, 0.25, SCREEN);
		box(A, F, lx0 + 0.1, 0, 8.4, lx0 + 0.6, 2.0, 10.6, WOOD_D);
		for (let z = 8.6; z < 10.5; z += 0.35) box(A, F, lx0 + 0.6, 1.2, z, lx0 + 0.66, 1.9, z + 0.25, [0.1 + (z * 3 % 1) * 0.3, 0.05, 0.1]);
		c.shapes[k].mm(F, lx0 + 0.1, 0, 8.4, lx0 + 0.6, 2.0, 10.6);
		c.a.cashier = this.pt(k, xe + 3.3, 0, 9.7, Math.PI);
		c.a.entry = this.pt(k, xe + 2.0, 0, 9.2);
		c.a.cashierWorker = this.pt(k, xe + 3.3, 0, 8.25, 0);
		this.spot(k, xe, H - 0.4, 9.6, 0xff4fae, 8);
		// gate rope (body toggled by Clubs: open once paid)
		this.stanchionRope(k, xe - 1.2, LZ + 0.35, xe + 1.2, LZ + 0.35);
		{
			const gp = F.p(xe, 0.55, LZ + 0.35);
			const gb = new CANNON.Body({ mass: 0 });
			gb.material = this.bodyMat;
			const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), F.rot);
			gb.addShape(new CANNON.Box(new CANNON.Vec3(1.15, 0.55, 0.08)), new CANNON.Vec3(0, 0, 0), q);
			gb.position.set(gp[0], gp[1], gp[2]);
			gb.updateMassProperties(); gb.aabbNeedsUpdate = true;
			c.gate = { body: gb, on: false, x: gp[0], y: gp[1], z: gp[2] };
		}
		// "WELCOME" neon on the lobby back wall (abstract strokes)
		box(N, F, xe - 1.6, 3.4, LZ + PT / 2, xe + 1.6, 3.46, LZ + PT / 2 + 0.03, MAGENTA);
		box(N, F, xe - 1.6, 3.9, LZ + PT / 2, xe + 1.6, 3.96, LZ + PT / 2 + 0.03, MAGENTA);
		// ---- backstage room (rear, behind a door)
		const BZ = -7.6;
		const bd = this.wall(k, 'x', BZ, -4.5, 4.5, PT, PLUM, PLUM_D, [{ u: 0, w: 1.0, into: 'B', label: 'Backstage', color: [0.3, 0.03, 0.12], name: 'backstage' }]);
		this.wall(k, 'z', -4.5, iz0, BZ - PT / 2, PT, PLUM_D, PLUM, []);
		this.wall(k, 'z', 4.5, iz0, BZ - PT / 2, PT, PLUM, PLUM_D, []);
		c.a.backDoor = bd[0];
		box(N, F, -0.7, 2.25, BZ + PT / 2, 0.7, 2.31, BZ + PT / 2 + 0.03, PINK);
		// vanity counters with mirrors and bulbs along the back wall
		for (let s = -1; s <= 1; s += 2)
		{
			const x0 = s < 0 ? -4.3 : 0.9, x1 = s < 0 ? -0.9 : 4.3;
			box(A, F, x0, 0, iz0, x1, 0.78, iz0 + 0.55, WHITE);
			c.shapes[k].mm(F, x0, 0, iz0, x1, 0.78, iz0 + 0.55);
			box(S, F, x0 + 0.1, 1.0, iz0, x1 - 0.1, 1.9, iz0 + 0.03, [0.7, 0.72, 0.78]);
			for (let x = x0 + 0.2; x < x1 - 0.1; x += 0.35) box(N, F, x - 0.04, 1.95, iz0, x + 0.04, 2.03, iz0 + 0.08, [1, 0.85, 0.7]);
			for (let x = x0 + 0.6; x < x1; x += 1.2) this.chair(k, x, iz0 + 1.0, Math.PI, LEATHER);
		}
		this.couch(k, -3.4, -8.6, Math.PI / 2, 2.0, LEATHER, true);
		for (let x = 2.4; x <= 4.0; x += 0.5) box(A, F, x, 0, -8.6, x + 0.45, 1.9, -8.1, [0.35, 0.36, 0.4]);
		c.shapes[k].mm(F, 2.4, 0, -8.6, 4.35, 1.9, -8.1);
		cyl(S, F, 3.0, 0, -9.6, 1.6, 0.02, 0.02, 4, CHROME);
		box(S, F, 2.0, 1.6, -9.65, 4.0, 1.63, -9.55, CHROME);
		this.spot(k, 0, H - 0.5, -9.6, 0xffb0d8, 7);
		c.a.rest = [this.pt(k, -2.6, 0, iz0 + 1.0, Math.PI), this.pt(k, 2.6, 0, iz0 + 1.0, Math.PI), this.pt(k, 0.0, 0, -9.0, Math.PI)];
		// ---- stages in a triangle, bridges, back ramp
		const stg = [{ x: 0, z: -3.9 }, { x: -4.6, z: 1.6 }, { x: 4.6, z: 1.6 }];
		c.a.stageLocal = stg;
		c.a.stages = [];
		for (let i = 0; i < 3; i++)
		{
			const s = stg[i];
			cyl(A, F, s.x, 0, s.z, SH, SR, SR, 20, BLACK, true);
			cyl(A, F, s.x, SH, s.z, 0.005, SR - 0.04, SR - 0.04, 20, [0.25, 0.02, 0.1], true);
			cyl(N, F, s.x, 0.05, s.z, 0.05, SR + 0.01, SR + 0.01, 20, i === 0 ? PINK : (i === 1 ? MAGENTA : HOTPINK));
			cyl(N, F, s.x, SH - 0.04, s.z, 0.04, SR + 0.01, SR + 0.01, 20, PINK);
			const hs = SR * 0.92;
			c.shapes[k].box(F, s.x, SH / 2, s.z, hs * 0.72, SH / 2, hs * 0.72);
			c.shapes[k].box(F, s.x, SH / 2, s.z, hs * 0.72, SH / 2, hs * 0.72, Math.PI / 4);
			this.pole(k, s.x, s.z, SH);
			box(N, F, s.x - 0.35, H - 0.1, s.z - 0.35, s.x + 0.35, H - 0.06, s.z + 0.35, PINK, 't');
			this.spot(k, s.x, H - 0.6, s.z, i === 1 ? 0xd02cff : 0xff2a8e, 6.5);
			c.a.stages.push(this.pt(k, s.x, SH, s.z));
		}
		const bridge = (ax: number, az: number, bx: number, bz: number) =>
		{
			const ang = Math.atan2(bx - ax, bz - az);
			const len = Math.sqrt((bx - ax) * (bx - ax) + (bz - az) * (bz - az));
			const fr = F.sub(ax, 0, az, ang);
			const hw = 0.55;
			box(A, fr, -hw, SH - 0.12, 0, hw, SH, len, [0.2, 0.02, 0.08]);
			box(A, fr, -hw + 0.08, 0, 0, hw - 0.08, SH - 0.12, len, BLACK, 'tb');
			box(N, fr, -hw - 0.02, SH - 0.1, SR * 0.7, -hw + 0.02, SH - 0.03, len - SR * 0.7, PINK);
			box(N, fr, hw - 0.02, SH - 0.1, SR * 0.7, hw + 0.02, SH - 0.03, len - SR * 0.7, PINK);
			box(N, fr, -hw + 0.1, 0.04, SR * 0.7, -hw + 0.12, 0.08, len - SR * 0.7, MAGENTA);
			box(N, fr, hw - 0.12, 0.04, SR * 0.7, hw - 0.1, 0.08, len - SR * 0.7, MAGENTA);
			c.shapes[k].box(fr, 0, SH / 2, len / 2, hw, SH / 2, len / 2);
		};
		bridge(stg[0].x, stg[0].z, stg[1].x, stg[1].z);
		bridge(stg[0].x, stg[0].z, stg[2].x, stg[2].z);
		bridge(stg[1].x, stg[1].z, stg[2].x, stg[2].z);
		// the enclosed triangle between the bridges: glowing centrepiece (decor)
		cyl(A, F, 0, 0, -0.25, 0.25, 1.0, 1.0, 16, BLACK, true);
		cyl(N, F, 0, 0.25, -0.25, 0.02, 0.95, 0.95, 16, MAGENTA, true);
		cyl(N, F, 0, 0.27, -0.25, 1.4, 0.06, 0.06, 6, PINK);
		c.shapes[k].box(F, 0, 0.125, -0.25, 0.7, 0.125, 0.7);
		// back ramp bridge: rear stage -> backstage door
		{
			const z0 = stg[0].z - SR + 0.15, z1 = BZ + PT / 2 + 0.02;
			const hw = 0.6;
			A.face([F.p(-hw, SH, z0), F.p(hw, SH, z0), F.p(hw, 0.01, z1), F.p(-hw, 0.01, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], [0.2, 0.02, 0.08]);
			A.face([F.p(-hw, 0, z0), F.p(-hw, SH, z0), F.p(-hw, 0.01, z1), F.p(-hw, 0, z1)], F.n(-1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], BLACK);
			A.face([F.p(hw, SH, z0), F.p(hw, 0, z0), F.p(hw, 0, z1), F.p(hw, 0.01, z1)], F.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], BLACK);
			N.face([F.p(-hw - 0.02, SH + 0.01, z0), F.p(-hw + 0.03, SH + 0.01, z0), F.p(-hw + 0.03, 0.03, z1), F.p(-hw - 0.02, 0.03, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], PINK);
			N.face([F.p(hw - 0.03, SH + 0.01, z0), F.p(hw + 0.02, SH + 0.01, z0), F.p(hw + 0.02, 0.03, z1), F.p(hw - 0.03, 0.03, z1)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], PINK);
			c.shapes[k].ramp(F, 0, hw, z1, 0, z0, SH);
		}
		// public access ramps onto the side stages (front)
		for (let i = 1; i < 3; i++)
		{
			const s = stg[i];
			const zf = s.z + SR - 0.15, zr = zf + 1.8, hw = 0.55;
			const sx = s.x + (i === 1 ? -0.9 : 0.9);
			A.face([F.p(sx - hw, SH, zf), F.p(sx + hw, SH, zf), F.p(sx + hw, 0.01, zr), F.p(sx - hw, 0.01, zr)], [0, 1, 0], [[0, 0], [0, 0], [0, 0], [0, 0]], [0.2, 0.02, 0.08]);
			A.face([F.p(sx - hw, 0, zf), F.p(sx - hw, SH, zf), F.p(sx - hw, 0.01, zr), F.p(sx - hw, 0, zr)], F.n(-1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], BLACK);
			A.face([F.p(sx + hw, SH, zf), F.p(sx + hw, 0, zf), F.p(sx + hw, 0, zr), F.p(sx + hw, 0.01, zr)], F.n(1, 0, 0), [[0, 0], [0, 0], [0, 0], [0, 0]], BLACK);
			c.shapes[k].ramp(F, sx, hw, zr, 0, zf, SH);
		}
		// dancer paths (local), stage -> backstage rest spot; Clubs walks figures along them
		const rearOut = (sx: number) => [{ x: sx * 0.8, y: SH, z: stg[0].z - 0.7 }, { x: 0, y: SH, z: stg[0].z - SR + 0.2 }, { x: 0, y: 0.02, z: BZ + 0.5 }, { x: 0, y: 0, z: BZ - 0.7 }];
		const toLocal = [
			[{ x: stg[0].x - 0.7, y: SH, z: stg[0].z + 0.3 }].concat(rearOut(-1)),
			[{ x: stg[1].x + 0.7, y: SH, z: stg[1].z - 0.3 }, { x: stg[0].x - 0.9, y: SH, z: stg[0].z + 0.9 }].concat(rearOut(-1)),
			[{ x: stg[2].x - 0.7, y: SH, z: stg[2].z - 0.3 }, { x: stg[0].x + 0.9, y: SH, z: stg[0].z + 0.9 }].concat(rearOut(1)),
		];
		c.a.paths = toLocal.map((pl) => pl.map((p) => this.pt(k, p.x, p.y, p.z)));
		c.a.backDoorPt = this.pt(k, 0, 0, BZ);
		// ---- dance floor (4 tile groups, separate materials swapped on the beat)
		const tileAcc = [new GeoAccum(), new GeoAccum(), new GeoAccum(), new GeoAccum()];
		const dfx0 = -2.6, dfx1 = 2.6, dfz0 = 3.6, dfz1 = 6.9, ts = 0.65;
		box(N, F, dfx0 - 0.08, 0, dfz0 - 0.08, dfx1 + 0.08, 0.03, dfz1 + 0.08, PINK, 'b');
		let ti = 0;
		for (let x = dfx0; x < dfx1 - 0.01; x += ts)
			for (let z = dfz0; z < dfz1 - 0.01; z += ts * 1.0)
			{
				const g = tileAcc[(ti + ((z * 10) | 0)) % 4];
				box(g, F, x + 0.02, 0.03, z + 0.02, Math.min(dfx1, x + ts) - 0.02, 0.045, Math.min(dfz1, z + ts) - 0.02, [1, 1, 1], 'b');
				ti++;
			}
		const tileColors = [0xff2a8e, 0xc020ff, 0xff4fae, 0xd0105a];
		for (let i = 0; i < 4; i++)
		{
			if (tileAcc[i].empty) continue;
			const m = new THREE.MeshLambertMaterial({ color: 0x140810, emissive: new THREE.Color(tileColors[i]) });
			try { this.ctx.world.sky.csm.setupMaterial(m); } catch (e) { /* headless */ }
			const mesh = new THREE.Mesh(tileAcc[i].toGeometry(), m);
			mesh.matrixAutoUpdate = false; mesh.updateMatrix();
			c.groups[0].add(mesh);
			c.tileMats.push(m);
		}
		c.a.danceFloor = { center: this.pt(k, 0, 0, (dfz0 + dfz1) / 2), r: 1.4 };
		c.a.danceLocal = { x0: dfx0, x1: dfx1, z0: dfz0, z1: dfz1 };
		this.spot(k, 0, H - 0.5, (dfz0 + dfz1) / 2, 0xff3cc8, 8);
		// mirror ball
		cyl(S, F, 0, H - 0.9, (dfz0 + dfz1) / 2, 0.5, 0.25, 0.25, 10, CHROME, true);
		cyl(S, F, 0, H - 0.4, (dfz0 + dfz1) / 2, 0.4, 0.01, 0.01, 4, DARK);
		// ---- bar along the left wall
		const bz0 = 0.2, bz1 = 7.0;
		box(A, F, ix0, 0, bz0, ix0 + 0.45, 2.6, bz1, WOOD_D);
		c.shapes[k].mm(F, ix0, 0, bz0, ix0 + 0.45, 2.6, bz1);
		for (let sh = 0; sh < 3; sh++)
		{
			const y = 1.2 + sh * 0.45;
			box(S, F, ix0 + 0.45, y, bz0, ix0 + 0.75, y + 0.03, bz1, [0.75, 0.75, 0.8]);
			box(N, F, ix0 + 0.45, y - 0.03, bz0, ix0 + 0.47, y, bz1, sh % 2 ? MAGENTA : PINK);
			for (let z = bz0 + 0.15; z < bz1 - 0.1; z += 0.22)
			{
				const hue = ((z * 13 + sh * 5) | 0) % 4;
				const bc = hue === 0 ? [0.2, 0.5, 0.2] : (hue === 1 ? [0.5, 0.3, 0.1] : (hue === 2 ? [0.7, 0.7, 0.75] : [0.4, 0.05, 0.15]));
				cyl(S, F, ix0 + 0.6, y + 0.03, z, 0.28, 0.04, 0.03, 6, bc);
			}
		}
		const cx0 = ix0 + 1.55, cx1 = ix0 + 2.2;
		box(A, F, cx0, 0, bz0, cx1, 1.05, bz1, BLACK);
		box(S, F, cx0 - 0.08, 1.05, bz0 - 0.05, cx1 + 0.12, 1.12, bz1 + 0.05, [0.85, 0.85, 0.9]);
		box(N, F, cx1 + 0.0, 0.1, bz0, cx1 + 0.03, 0.16, bz1, PINK, 'b');
		box(N, F, cx1 + 0.0, 0.9, bz0, cx1 + 0.03, 0.96, bz1, MAGENTA, 'b');
		c.shapes[k].mm(F, cx0, 0, bz0, cx1, 1.12, bz1);
		box(A, F, ix0 + 0.45, 0, bz1 - 0.3, cx0, 1.05, bz1, BLACK);   // closes the bar at the lobby end
		c.shapes[k].mm(F, ix0 + 0.45, 0, bz1 - 0.3, cx0, 1.05, bz1);
		for (let z = bz0 + 0.45; z < bz1 - 0.2; z += 0.74)
		{
			this.stool(k, cx1 + 0.55, z, -Math.PI / 2);
			c.a.stools.push(this.pt(k, cx1 + 0.55, 0.62, z, -Math.PI / 2));
		}
		c.a.bar = this.pt(k, cx1 + 0.9, 0, (bz0 + bz1) / 2);
		{
			// [M] beer / soda tap tower on the bar (used from behind the bar)
			const tx = (cx0 + cx1) / 2, tz = bz0 + 0.6;
			box(S, F, tx - 0.05, 1.12, tz - 0.25, tx + 0.05, 1.45, tz + 0.25, CHROME);
			for (let q = -1; q <= 1; q++) { box(S, F, tx - 0.12, 1.3, tz + q * 0.16 - 0.015, tx - 0.05, 1.33, tz + q * 0.16 + 0.015, CHROME); box(A, F, tx - 0.02, 1.45, tz + q * 0.16 - 0.025, tx + 0.02, 1.6, tz + q * 0.16 + 0.025, q === 0 ? GOLD : BLACK); }
			this.anchor(k, 'barTaps', tx, tz, -Math.PI / 2, { w: 0.6, d: cx1 - cx0 });
		}
		c.a.bartender = this.pt(k, ix0 + 1.0, 0, (bz0 + bz1) / 2, Math.PI / 2);
		box(N, F, ix0 + 0.05, H - 0.9, 1.5, ix0 + 0.1, H - 0.4, 5.7, HOTPINK);   // "BAR" neon panel
		this.spot(k, ix0 + 2.2, H - 0.5, 3.6, 0xff4fa0, 8);
		// ---- tables + chairs (right side, plus a pair on the left)
		const tbls: number[][] = [];
		for (let cx = 0; cx < 3; cx++) for (let rz = 0; rz < 3; rz++) tbls.push([7.9 + cx * 2.35, -1.5 + rz * 2.75]);
		tbls.push([-9.0, 4.0], [-7.2, 6.2]);
		for (let i = 0; i < tbls.length; i++)
		{
			const tx = tbls[i][0], tz = tbls[i][1];
			this.roundTable(k, tx, tz, 0.45, 0.75, [0.3, 0.02, 0.1]);
			box(N, F, tx - 0.04, 0.76, tz - 0.04, tx + 0.04, 0.84, tz + 0.04, PINK);
			for (let a = 0; a < 4; a++)
			{
				const ang = a * Math.PI / 2 + 0.3;
				const sx = tx + Math.sin(ang) * 0.78, sz = tz + Math.cos(ang) * 0.78;
				this.chair(k, sx, sz, ang + Math.PI, a % 2 ? LEATHER : BLACK);
				c.a.tables.push(this.pt(k, sx, 0.45, sz, ang + Math.PI));
			}
		}
		this.spot(k, 10.2, H - 0.5, 1.2, 0xff2a8e, 9);
		// ---- DJ booth (back right)
		const djx0 = 9.0, djx1 = 13.4, djz0 = -6.2, djz1 = -3.8;
		box(A, F, djx0, 0, djz0, djx1, 0.35, djz1, BLACK);
		c.shapes[k].mm(F, djx0, 0, djz0, djx1, 0.35, djz1);
		box(A, F, djx0 + 0.6, 0.35, djz1 - 0.75, djx1 - 0.6, 1.25, djz1 - 0.2, [0.08, 0.06, 0.08]);
		c.shapes[k].mm(F, djx0 + 0.6, 0.35, djz1 - 0.75, djx1 - 0.6, 1.25, djz1 - 0.2);
		box(S, F, djx0 + 0.8, 1.25, djz1 - 0.7, djx1 - 0.8, 1.29, djz1 - 0.25, DARK);
		for (let i = 0; i < 2; i++) cyl(S, F, djx0 + 1.5 + i * 1.4, 1.29, djz1 - 0.47, 0.02, 0.17, 0.17, 12, [0.2, 0.2, 0.22], true);
		box(N, F, djx0 + 0.6, 0.45, djz1 - 0.21, djx1 - 0.6, 0.5, djz1 - 0.18, PINK);
		box(N, F, djx0 + 0.6, 1.1, djz1 - 0.21, djx1 - 0.6, 1.15, djz1 - 0.18, MAGENTA);
		box(N, F, djx0, 0.3, djz1, djx1, 0.35, djz1 + 0.03, PINK);
		for (let s = 0; s < 2; s++)
		{
			const sx = s ? djx1 - 0.4 : djx0 + 0.4;
			box(A, F, sx - 0.35, 0.35, djz0 + 0.2, sx + 0.35, 2.1, djz0 + 0.9, BLACK);
			cylZ(S, F, djz0 + 0.9, djz0 + 0.92, sx, 0.9, 0.22, 10, DARK);
			cylZ(S, F, djz0 + 0.9, djz0 + 0.92, sx, 1.6, 0.12, 8, DARK);
			c.shapes[k].mm(F, sx - 0.35, 0.35, djz0 + 0.2, sx + 0.35, 2.1, djz0 + 0.9);
		}
		c.a.dj = this.pt(k, (djx0 + djx1) / 2, 0.35, djz1 - 1.2, 0);
		this.spot(k, (djx0 + djx1) / 2, H - 0.5, (djz0 + djz1) / 2, 0xc030ff, 7);
		// ---- VIP booths (front corners): U couch, table, rope stanchions, partitions
		const boothX = [-9.6, -5.5, 8.4, 12.4];
		for (let i = 0; i < boothX.length; i++)
		{
			const bx = boothX[i];
			this.couch(k, bx, iz1 - 0.5, Math.PI, 3.0, LEATHER, true);
			this.couch(k, bx - 1.25, 9.6, Math.PI / 2, 1.6, LEATHER, true);
			this.couch(k, bx + 1.25, 9.6, -Math.PI / 2, 1.6, LEATHER, true);
			this.roundTable(k, bx, 9.7, 0.5, 0.5, [0.25, 0.02, 0.08]);
			this.stanchionRope(k, bx - 1.75, 8.0, bx - 0.6, 8.0);
			this.stanchionRope(k, bx + 0.6, 8.0, bx + 1.75, 8.0);
			for (let s = -1; s <= 1; s += 2)
			{
				const px = bx + s * 1.95;
				if ((i === 1 && s > 0) || (i === 2 && s < 0)) continue;   // the lobby walls are there
				box(A, F, px - 0.05, 0, 8.3, px + 0.05, 1.6, iz1, BLACK);
				box(N, F, px - 0.06, 1.6, 8.3, px + 0.06, 1.65, iz1, PINK);
				box(N, F, px - 0.06, 0, 8.25, px + 0.06, 1.65, 8.3, MAGENTA);
				c.shapes[k].mm(F, px - 0.05, 0, 8.3, px + 0.05, 1.6, iz1);
			}
			c.a.booths.push(this.pt(k, bx, 0.45, iz1 - 0.65, Math.PI), this.pt(k, bx - 1.35, 0.45, 9.6, Math.PI / 2), this.pt(k, bx + 1.35, 0.45, 9.6, -Math.PI / 2));
			box(N, F, bx - 0.6, H - 1.2, iz1 - 0.02, bx + 0.6, H - 0.9, iz1, HOTPINK, 'f');
			this.spot(k, bx, H - 0.6, 9.7, 0xff3c9e, 5.5);
		}
	}

	// --------------------------------------------------------------------------------------- floor 2

	private floor2(): void
	{
		const c = this.c, k = 1, F = this.F[1];
		const N = this.L(k, 'clubNeon'), A = this.L(k, 'plain');
		const { ix1, iz0, iz1, rx0 } = c;
		const H = this.clear(k);
		const n = 6, RW = (ix1 - rx0) / n;
		const hz = HH + HT / 2;
		const doorU: number[] = [];
		for (let i = 0; i < n; i++) doorU.push(rx0 + (i + 1) * RW - 0.85);
		const roomDoor = (side: number, i: number) => ({ u: doorU[i], w: 0.95, into: side > 0 ? 'A' : 'B', label: 'VIP room ' + (side > 0 ? i + 1 : n + i + 1), color: [0.35, 0.02, 0.08], name: 'vip' + (side > 0 ? i + 1 : n + i + 1) });
		// hall walls (black / neon on the hall side, candy red in the rooms)
		this.wall(k, 'x', hz, rx0, ix1, HT, CANDY, BLACK, doorU.map((u, i) => roomDoor(1, i)));
		this.wall(k, 'x', -hz, rx0, ix1, HT, BLACK, CANDY, doorU.map((u, i) => roomDoor(-1, i)));
		for (let i = 1; i < n; i++)
		{
			const x = rx0 + i * RW;
			this.wall(k, 'z', x, HH + HT, iz1, PT, CANDY_D, CANDY, []);
			this.wall(k, 'z', x, iz0, -(HH + HT), PT, CANDY_D, CANDY, []);
		}
		// hallway neon + lights
		for (let s = -1; s <= 1; s += 2)
		{
			box(N, F, rx0, H - 0.18, s * (HH - 0.03), ix1, H - 0.12, s * HH, s > 0 ? PINK : MAGENTA);
			box(N, F, rx0, 0.06, s * (HH - 0.03), ix1, 0.11, s * HH, HOTPINK);
		}
		box(A, F, ix1 - 0.02, 0, -HH, ix1, H, HH, BLACK);
		for (let x = rx0 + 3; x < ix1; x += 8) this.spot(k, x, H - 0.4, 0, 0xff3aa8, 6);
		flatRect(A, F, c.ix0, -HH, ix1, HH, 0.012, true, [0.06, 0.02, 0.05]);
		// rooms: identical (couch on the outer wall, pole in the middle, one light)
		for (let side = -1; side <= 1; side += 2)
		{
			for (let i = 0; i < n; i++)
			{
				const x = rx0 + (i + 0.5) * RW;
				const zo = side > 0 ? iz1 : iz0;                       // outer wall
				const zm = side > 0 ? (HH + HT + iz1) / 2 : (iz0 - (HH + HT)) / 2;
				const rot = side > 0 ? Math.PI : 0;                     // couch faces the hall
				this.couch(k, x, zo - side * 0.55, rot, 2.4, VELVET, true);
				this.pole(k, x, zm, 0);
				cyl(N, F, x, 0.01, zm, 0.02, 0.6, 0.6, 16, PINK);
				flatRect(A, F, x - 1.2, zm - 1.5, x + 1.2, zm + 1.5, 0.012, true, CARPET_R);
				box(A, F, x - 0.45, 0, zo - side * 1.35 - 0.3, x + 0.45, 0.4, zo - side * 1.35 + 0.3, BLACK);   // little side table
				this.ceilingLamp(k, x, zm, [1, 0.25, 0.45], 0xff2a5a, 5.5, 0.6);
				c.a.vipRooms.push({ pole: this.pt(k, x, 0, zm), couch: this.pt(k, x, 0.45, zo - side * 0.6, rot), door: this.pt(k, doorU[i], 0, side * hz) });
			}
		}
	}

	// --------------------------------------------------------------------------------------- floor 3

	private floor3(): void
	{
		const c = this.c, k = 2, F = this.F[2];
		const N = this.L(k, 'clubNeon'), A = this.L(k, 'plain'), S = this.L(k, 'shiny');
		const { ix1, iz0, iz1, rx0 } = c;
		const H = this.clear(k);
		const hz = HH + HT / 2;
		// front rooms: boss office | office 2 | office 3 | break room | storage
		const fx = [rx0, rx0 + 6.0, rx0 + 10.5, rx0 + 15.0, rx0 + 21.0, ix1];
		const fnames = ['Boss office', 'Office', 'Office', 'Break room', 'Storage'];
		const fdoors: any[] = [];
		for (let i = 0; i < 5; i++) fdoors.push({ u: fx[i] + 0.9, w: 0.95, into: 'A', label: fnames[i], color: [0.2, 0.12, 0.16], name: ['bossOffice', 'office2', 'office3', 'breakRoom', 'storage'][i] });
		this.wall(k, 'x', hz, rx0, ix1, HT, OFFICE, PLUM, fdoors);
		for (let i = 1; i < 5; i++) this.wall(k, 'z', fx[i], HH + HT, iz1, PT, OFFICE, OFFICE, []);
		// back rooms: security | boss quarters
		const qx0 = rx0 + 5.0;
		this.wall(k, 'x', -hz, rx0, ix1, HT, PLUM, OFFICE, [
			{ u: rx0 + 1.0, w: 0.95, into: 'B', label: 'Security', color: [0.2, 0.12, 0.16], name: 'security' },
			{ u: qx0 + 1.2, w: 1.0, into: 'B', label: 'Boss quarters', color: [0.3, 0.05, 0.12], name: 'quarters', locked: false },
		]);
		this.wall(k, 'z', qx0, iz0, -(HH + HT), PT, [0.3, 0.12, 0.18], OFFICE, []);
		// hallway
		box(N, F, rx0, H - 0.16, HH - 0.03, ix1, H - 0.1, HH, PINK);
		box(N, F, rx0, H - 0.16, -HH, ix1, H - 0.1, -HH + 0.03, PINK);
		box(A, F, ix1 - 0.02, 0, -HH, ix1, H, HH, PLUM);
		for (let x = rx0 + 3; x < ix1; x += 8) this.spot(k, x, H - 0.4, 0, 0xff8ccc, 6);
		flatRect(A, F, c.ix0, -HH, ix1, HH, 0.012, true, [0.1, 0.05, 0.08]);
		const zr0 = HH + HT, zrM = (zr0 + iz1) / 2;
		// ---- boss office (laptop)
		{
			const x0 = fx[0], x1 = fx[1], xm = (x0 + x1) / 2;
			this.desk(k, xm, iz1 - 2.0, Math.PI, 2.4, WOOD);
			box(N, F, xm - 1.2, 0.7, iz1 - 2.42, xm + 1.2, 0.73, iz1 - 2.4, PINK);
			this.chair(k, xm, iz1 - 1.2, Math.PI, LEATHER);
			this.chair(k, xm - 0.6, iz1 - 3.2, 0, BLACK);
			this.chair(k, xm + 0.6, iz1 - 3.2, 0, BLACK);
			// laptop on the desk (open)
			const lf = F.sub(xm, 0.77, iz1 - 2.0, Math.PI);
			box(A, lf, -0.18, 0, -0.12, 0.18, 0.02, 0.12, DARK);
			const sf = F.sub(xm, 0.79, iz1 - 2.0 + 0.12, Math.PI);
			box(A, sf, -0.18, 0, -0.01, 0.18, 0.24, 0.01, DARK);
			box(N, sf, -0.16, 0.02, -0.013, 0.16, 0.22, -0.011, PINK);
			c.a.laptop = this.pt(k, xm, 0, iz1 - 2.0 - 0.9, 0);
			c.a.laptopDesk = this.pt(k, xm, 0.8, iz1 - 2.0, Math.PI);
			c.a.boss = this.pt(k, xm, 0.45, iz1 - 1.2, Math.PI);
			this.shelfUnit(k, x0 + 0.3, zrM, Math.PI / 2, 3.2, 0.4, 2.2, 5, WOOD_D, true);
			this.couch(k, x1 - 0.55, zrM + 0.5, -Math.PI / 2, 2.2, LEATHER, true);
			box(A, F, x1 - 1.5, 0, zr0 + 0.3, x1 - 0.5, 1.0, zr0 + 1.0, [0.2, 0.2, 0.22]);   // safe
			box(N, F, xm - 1.0, H - 0.9, iz1 - 0.02, xm + 1.0, H - 0.5, iz1, HOTPINK, 'f');
			this.ceilingLamp(k, xm, zrM, [1, 0.6, 0.85], 0xffa8dc, 7, 0.8);
		}
		// ---- offices 2 + 3
		for (let o = 1; o <= 2; o++)
		{
			const x0 = fx[o], x1 = fx[o + 1], xm = (x0 + x1) / 2;
			this.desk(k, xm, iz1 - 1.8, Math.PI, 1.8, WOOD_D);
			this.chair(k, xm, iz1 - 1.1, Math.PI, BLACK);
			this.chair(k, xm, iz1 - 2.8, 0, BLACK);
			this.monitor(k, F.sub(xm, 0.77, iz1 - 1.5, Math.PI), 0, 0.05, 0, 0.5, 0.3, SCREEN);
			box(A, F, x1 - 0.7, 0, zr0 + 0.3, x1 - 0.2, 1.3, zr0 + 0.9, [0.4, 0.4, 0.42]);   // filing cabinet
			c.shapes[k].mm(F, x1 - 0.7, 0, zr0 + 0.3, x1 - 0.2, 1.3, zr0 + 0.9);
			cyl(A, F, x0 + 0.5, 0, iz1 - 0.5, 0.4, 0.18, 0.15, 8, [0.3, 0.3, 0.3], true);
			cyl(A, F, x0 + 0.5, 0.4, iz1 - 0.5, 0.7, 0.3, 0.05, 6, [0.15, 0.4, 0.15]);
			this.ceilingLamp(k, xm, zrM, [1, 0.85, 0.9], 0xffd6ea, 6, 0.6);
		}
		// ---- break room
		{
			const x0 = fx[3], x1 = fx[4], xm = (x0 + x1) / 2;
			this.roundTable(k, xm, zrM, 0.6, 0.75, WHITE);
			for (let a = 0; a < 4; a++) { const ang = a * Math.PI / 2; this.chair(k, xm + Math.sin(ang) * 0.85, zrM + Math.cos(ang) * 0.85, ang + Math.PI, PLUM); }
			box(A, F, x0 + 0.5, 0, iz1 - 0.65, x1 - 1.4, 0.9, iz1, WHITE);       // counter
			box(S, F, x0 + 0.5, 0.9, iz1 - 0.65, x1 - 1.4, 0.94, iz1, [0.2, 0.2, 0.22]);
			c.shapes[k].mm(F, x0 + 0.5, 0, iz1 - 0.65, x1 - 1.4, 0.94, iz1);
			box(S, F, x0 + 1.4, 0.94, iz1 - 0.55, x0 + 1.9, 1.22, iz1 - 0.15, DARK);   // microwave
			box(S, F, x1 - 1.3, 0, iz1 - 0.75, x1 - 0.4, 1.9, iz1, [0.8, 0.8, 0.82]);   // fridge
			// [M] coffee machine + anchors: counter, microwave, coffee machine, fridge, vending machine
			box(S, F, x1 - 2.15, 0.94, iz1 - 0.5, x1 - 1.8, 1.36, iz1 - 0.12, BLACK);
			box(N, F, x1 - 2.1, 1.2, iz1 - 0.505, x1 - 1.85, 1.26, iz1 - 0.5, HOTPINK);
			box(S, F, x1 - 2.04, 0.94, iz1 - 0.42, x1 - 1.91, 1.02, iz1 - 0.3, WHITE);
			this.anchor(k, 'microwave', x0 + 1.65, iz1 - 0.33, Math.PI, { w: 0.6, d: 0.65 });
			this.anchor(k, 'counter', (x0 + 1.9 + x1 - 2.15) / 2, iz1 - 0.33, Math.PI, { w: Math.max(0.6, x1 - 2.15 - x0 - 1.9), d: 0.65 });
			this.anchor(k, 'coffeeMachine', x1 - 1.97, iz1 - 0.33, Math.PI, { w: 0.5, d: 0.65 });
			this.anchor(k, 'fridge', x1 - 0.85, iz1 - 0.375, Math.PI, { w: 0.9, d: 0.75 });
			this.anchor(k, 'vending', x1 - 0.6, zr0 + 0.8, -Math.PI / 2, { w: 0.8, d: 0.8 });
			c.shapes[k].mm(F, x1 - 1.3, 0, iz1 - 0.75, x1 - 0.4, 1.9, iz1);
			box(A, F, x1 - 1.0, 0, zr0 + 0.4, x1 - 0.2, 1.9, zr0 + 1.2, [0.5, 0.05, 0.2]);   // vending machine
			box(N, F, x1 - 1.01, 0.8, zr0 + 0.5, x1 - 1.0, 1.8, zr0 + 1.1, HOTPINK);
			c.shapes[k].mm(F, x1 - 1.0, 0, zr0 + 0.4, x1 - 0.2, 1.9, zr0 + 1.2);
			this.couch(k, x0 + 0.55, zrM + 0.8, Math.PI / 2, 2.0, PLUM, true);
			this.ceilingLamp(k, xm, zrM, [1, 0.85, 0.9], 0xffd6ea, 7, 0.7);
		}
		// ---- storage
		{
			const x0 = fx[4], x1 = fx[5];
			for (let i = 0; i < 3; i++) this.shelfUnit(k, x0 + 1.0 + i * 1.6, zrM + 0.6, Math.PI / 2, 4.0, 0.6, 2.2, 4, [0.35, 0.36, 0.4], true);
			box(A, F, x1 - 1.4, 0, zr0 + 0.4, x1 - 0.4, 0.8, zr0 + 1.2, [0.45, 0.33, 0.2]);
			c.shapes[k].mm(F, x1 - 1.4, 0, zr0 + 0.4, x1 - 0.4, 0.8, zr0 + 1.2);
			this.ceilingLamp(k, (x0 + x1) / 2, zrM, [1, 0.9, 0.95], 0xffe0f0, 6, 0.5);
		}
		// ---- security room (monitor wall)
		{
			const x0 = rx0, x1 = qx0, xm = (x0 + x1) / 2;
			const zb = iz0;
			this.desk(k, xm, zb + 1.3, 0, 3.4, [0.15, 0.15, 0.17]);
			const mf = F.sub(xm, 0, zb + 0.02, 0);
			for (let r = 0; r < 2; r++) for (let q = 0; q < 3; q++) this.monitor(k, mf, -1.1 + q * 1.1, 1.2 + r * 0.7, 0.06, 0.95, 0.58, r ? [0.3, 0.6, 1] : [0.45, 0.7, 1]);
			box(A, F, x0 + 0.3, 0.9, zb, x1 - 0.3, 2.6, zb + 0.04, BLACK);
			this.chair(k, xm - 0.6, zb + 2.1, 0, BLACK);
			this.chair(k, xm + 0.6, zb + 2.1, 0, BLACK);
			box(A, F, x1 - 0.6, 0, -(HH + HT) - 1.6, x1 - 0.1, 1.9, -(HH + HT) - 0.4, [0.35, 0.36, 0.4]);   // lockers
			c.shapes[k].mm(F, x1 - 0.6, 0, -(HH + HT) - 1.6, x1 - 0.1, 1.9, -(HH + HT) - 0.4);
			c.a.securitySeat = this.pt(k, xm, 0.45, zb + 2.1, Math.PI);
			this.ceilingLamp(k, xm, (zb - HH) / 2, [0.7, 0.8, 1], 0xc0d8ff, 6, 0.5);
		}
		// ---- boss quarters: bedroom + bathroom / walk-in closet / storage (each with a door)
		{
			const QX0 = qx0, QZ1 = -(HH + HT), SZ = -7.6;
			const xs = [2.0, 5.8, 10.4, ix1];        // storage | closet | bathroom
			this.wall(k, 'x', SZ, xs[0], ix1, PT, [0.3, 0.12, 0.18], [0.3, 0.12, 0.18], [
				{ u: (xs[0] + xs[1]) / 2, w: 0.9, into: 'B', label: 'Storage', color: [0.25, 0.1, 0.14], name: 'qStorage' },
				{ u: (xs[1] + xs[2]) / 2, w: 0.9, into: 'B', label: 'Walk-in closet', color: [0.25, 0.1, 0.14], name: 'qCloset' },
				{ u: xs[2] + 1.0, w: 0.9, into: 'B', label: 'Bathroom', color: [0.25, 0.1, 0.14], name: 'qBath' },
			]);
			for (let i = 0; i < 3; i++) this.wall(k, 'z', xs[i], iz0, SZ - PT / 2, PT, i === 2 ? TILE : [0.3, 0.12, 0.18], i === 0 ? [0.3, 0.12, 0.18] : [0.3, 0.12, 0.18], []);
			// bedroom: king bed against the security wall, nightstands, TV on the storage wall, wardrobe, desk, sofa
			const bz = -8.6, bx0 = QX0 + PT / 2;
			box(A, F, bx0, 0, bz - 1.1, bx0 + 0.12, 1.4, bz + 1.1, LEATHER);                 // headboard
			box(N, F, bx0 + 0.12, 1.38, bz - 1.1, bx0 + 0.15, 1.42, bz + 1.1, PINK);
			box(A, F, bx0 + 0.12, 0, bz - 1.0, bx0 + 2.3, 0.35, bz + 1.0, WOOD_D);
			box(A, F, bx0 + 0.15, 0.35, bz - 0.97, bx0 + 2.27, 0.6, bz + 0.97, WHITE);
			box(A, F, bx0 + 1.0, 0.6, bz - 0.98, bx0 + 2.29, 0.64, bz + 0.98, VELVET);
			for (let s = -1; s <= 1; s += 2) box(A, F, bx0 + 0.2, 0.6, bz + s * 0.45 - 0.3, bx0 + 0.6, 0.75, bz + s * 0.45 + 0.3, WHITE);
			c.shapes[k].mm(F, bx0, 0, bz - 1.0, bx0 + 2.3, 0.6, bz + 1.0);
			for (let s = -1; s <= 1; s += 2)
			{
				const nz = bz + s * 1.35;
				box(A, F, bx0 + 0.05, 0, nz - 0.25, bx0 + 0.55, 0.55, nz + 0.25, WOOD);
				cyl(A, F, bx0 + 0.3, 0.55, nz, 0.3, 0.1, 0.06, 8, BRASS);
				box(N, F, bx0 + 0.18, 0.85, nz - 0.12, bx0 + 0.42, 1.0, nz + 0.12, [1, 0.8, 0.85]);
				c.shapes[k].mm(F, bx0 + 0.05, 0, nz - 0.25, bx0 + 0.55, 0.55, nz + 0.25);
			}
			const tvx = xs[0] - PT / 2;
			box(A, F, tvx - 0.05, 1.0, bz - 0.9, tvx, 1.95, bz + 0.9, BLACK);
			box(N, F, tvx - 0.055, 1.05, bz - 0.85, tvx - 0.05, 1.9, bz + 0.85, [0.2, 0.25, 0.45]);
			box(A, F, tvx - 0.45, 0, bz - 1.0, tvx, 0.5, bz + 1.0, WOOD_D);
			c.shapes[k].mm(F, tvx - 0.45, 0, bz - 1.0, tvx, 0.5, bz + 1.0);
			box(A, F, -3.6, 0, iz0, -1.4, 2.3, iz0 + 0.65, WOOD);                              // wardrobe
			box(A, F, -2.52, 0.1, iz0 + 0.65, -2.48, 2.2, iz0 + 0.67, WOOD_D);
			c.shapes[k].mm(F, -3.6, 0, iz0, -1.4, 2.3, iz0 + 0.65);
			this.desk(k, 4.2, QZ1 - 0.55, Math.PI, 1.8, WOOD);
			this.chair(k, 4.2, QZ1 - 1.3, 0, LEATHER);
			this.couch(k, 9.0, -6.6, 0, 2.6, LEATHER, true);
			box(A, F, 8.3, 0, -5.4, 9.7, 0.4, -4.8, WOOD);
			c.shapes[k].mm(F, 8.3, 0, -5.4, 9.7, 0.4, -4.8);
			flatRect(A, F, QX0 + 2.6, -6.8, QX0 + 6.4, -2.4, 0.012, true, [0.3, 0.05, 0.12]);
			box(N, F, QX0 + PT / 2, H - 0.18, QZ1 - 0.02, ix1, H - 0.12, QZ1, MAGENTA);
			c.a.bed = this.pt(k, bx0 + 1.3, 0.6, bz, Math.PI / 2);
			this.anchor(k, 'bed', bx0 + 1.21, bz, Math.PI / 2, { w: 1.94, d: 2.18, top: 0.64 });   // [M] king bed (head at the security wall)
			this.spot(k, QX0 + 2.5, H - 0.4, bz, 0xff9ad0, 7);
			this.spot(k, 8.0, H - 0.4, -4.4, 0xffb8de, 8);
			// bathroom
			const bxa = xs[2] + PT / 2, bxb = ix1;
			flatRect(A, F, bxa, iz0, bxb, SZ - PT / 2, 0.013, true, TILE);
			box(A, F, bxb - 0.7, 0, iz0, bxb, 0.45, iz0 + 0.55, WHITE);                            // toilet
			box(A, F, bxb - 0.6, 0.45, iz0, bxb - 0.1, 0.85, iz0 + 0.18, WHITE);
			box(A, F, bxa, 0, iz0 + 0.1, bxa + 1.7, 0.55, iz0 + 0.9, WHITE);                       // tub
			c.shapes[k].mm(F, bxa, 0, iz0 + 0.1, bxa + 1.7, 0.55, iz0 + 0.9);
			box(A, F, bxb - 0.55, 0, SZ - 1.9, bxb, 0.85, SZ - 0.9, WHITE);                        // sink
			box(S, F, bxb - 0.04, 1.1, SZ - 1.8, bxb, 1.9, SZ - 1.0, [0.7, 0.72, 0.78]);
			c.shapes[k].mm(F, bxb - 0.55, 0, SZ - 1.9, bxb, 0.85, SZ - 0.9);
			this.ceilingLamp(k, (bxa + bxb) / 2, (iz0 + SZ) / 2, [1, 0.9, 0.95], 0xfff0f6, 5, 0.4);
			this.anchor(k, 'toilet', bxb - 0.35, iz0 + 0.275, 0, { w: 0.5, d: 0.55, top: 0.45, z: 0.05 });   // [M] bathroom anchors
			this.anchor(k, 'bathtub', bxa + 0.85, iz0 + 0.5, 0, { w: 1.7, d: 0.8, floor: 0.12, head: [-0.73, 1.9, -0.3] });
			this.anchor(k, 'bathSink', bxb - 0.275, SZ - 1.4, -Math.PI / 2, { w: 1.0, d: 0.55 });
			if (GEO_AUDIT.bath) GEO_AUDIT.bath('club', { x0: bxa, x1: bxb, z0: iz0, z1: SZ - PT / 2, doors: [[xs[2] + 1.0, SZ - PT / 2]], tiled: true }, [   // [K] bathroom validator (tests only)
				{ name: 'toilet', x0: bxb - 0.7, x1: bxb, z0: iz0, z1: iz0 + 0.55, cx: bxb - 0.35, cz: iz0 + 0.275, rot: 0 },
				{ name: 'bathtub', x0: bxa, x1: bxa + 1.7, z0: iz0 + 0.1, z1: iz0 + 0.9, cx: bxa + 0.85, cz: iz0 + 0.5, rot: 0 },
				{ name: 'bathSink', x0: bxb - 0.55, x1: bxb, z0: SZ - 1.9, z1: SZ - 0.9, cx: bxb - 0.275, cz: SZ - 1.4, rot: -Math.PI / 2 }], true);
			// walk-in closet
			const cxa = xs[1] + PT / 2, cxb = xs[2] - PT / 2;
			for (let s = 0; s < 2; s++)
			{
				const x = s ? cxb - 0.3 : cxa + 0.3;
				box(A, F, x - 0.3, 0, iz0 + 0.2, x + 0.3, 0.3, SZ - 0.7, WOOD);
				box(S, F, x - 0.02, 1.72, iz0 + 0.2, x + 0.02, 1.76, SZ - 0.7, CHROME);
				for (let z = iz0 + 0.4; z < SZ - 0.9; z += 0.22) box(A, F, x - 0.25, 0.85, z, x + 0.25, 1.72, z + 0.05, [0.15 + ((z * 7) % 1) * 0.5, 0.05, 0.12 + ((z * 3) % 1) * 0.3]);
				c.shapes[k].mm(F, x - 0.3, 0, iz0 + 0.2, x + 0.3, 1.8, SZ - 0.7);
			}
			box(A, F, (cxa + cxb) / 2 - 0.6, 0, -10.3, (cxa + cxb) / 2 + 0.6, 0.9, -9.5, WOOD_D);   // island
			c.shapes[k].mm(F, (cxa + cxb) / 2 - 0.6, 0, -10.3, (cxa + cxb) / 2 + 0.6, 0.9, -9.5);
			this.ceilingLamp(k, (cxa + cxb) / 2, (iz0 + SZ) / 2, [1, 0.7, 0.85], 0xffc0e0, 5, 0.4);
			// quarters storage
			const sxa = xs[0] + PT / 2, sxb = xs[1] - PT / 2;
			this.shelfUnit(k, (sxa + sxb) / 2, iz0 + 0.35, 0, sxb - sxa - 0.2, 0.55, 2.2, 4, [0.35, 0.36, 0.4], true);
			box(A, F, sxa + 0.2, 0, SZ - 1.4, sxa + 1.0, 0.9, SZ - 0.6, [0.2, 0.2, 0.22]);       // floor safe
			c.shapes[k].mm(F, sxa + 0.2, 0, SZ - 1.4, sxa + 1.0, 0.9, SZ - 0.6);
			this.ceilingLamp(k, (sxa + sxb) / 2, (iz0 + SZ) / 2, [1, 0.9, 0.95], 0xffe6f2, 4.5, 0.4);
		}
	}

	// --------------------------------------------------------------------------------------- floor 4

	private floor4(): void
	{
		const c = this.c, k = 3, F = this.F[3];
		const N = this.L(k, 'clubNeon'), A = this.L(k, 'plain'), S = this.L(k, 'shiny');
		const { ix1, iz0, iz1, rx0 } = c;
		const H = this.clear(k);
		const VX = -6.0, VT = 0.5, DW = 1.6, DH = 2.4;
		// vault wall with the door opening (no DoorSystem door: own pivot, PIN in RealismClubs)
		this.wall(k, 'z', VX, iz0, iz1, VT, STEEL, [0.22, 0.2, 0.24], [{ u: 0, w: DW, h: DH, open: true }]);
		// heavy frame around the opening (antechamber side)
		const fr = F.sub(VX, 0, 0, -Math.PI / 2);
		box(S, fr, -DW / 2 - 0.25, 0, VT / 2, -DW / 2, DH + 0.25, VT / 2 + 0.08, STEEL_D);
		box(S, fr, DW / 2, 0, VT / 2, DW / 2 + 0.25, DH + 0.25, VT / 2 + 0.08, STEEL_D);
		box(S, fr, -DW / 2, DH, VT / 2, DW / 2, DH + 0.25, VT / 2 + 0.08, STEEL_D);
		box(N, fr, -DW / 2 - 0.28, DH + 0.28, VT / 2, DW / 2 + 0.28, DH + 0.33, VT / 2 + 0.09, PINK);
		// keypad panel next to the door
		box(A, fr, DW / 2 + 0.4, 1.15, VT / 2, DW / 2 + 0.7, 1.55, VT / 2 + 0.06, DARK);
		box(N, fr, DW / 2 + 0.45, 1.45, VT / 2 + 0.06, DW / 2 + 0.65, 1.5, VT / 2 + 0.065, NEON_RED);
		const pp = fr.p(0, 0, VT / 2 + 0.9);
		const kp = fr.p(DW / 2 + 0.55, 1.35, VT / 2 + 0.07);
		// antechamber
		flatRect(A, F, rx0, iz0, VX - VT / 2, iz1, 0.012, true, [0.08, 0.05, 0.08]);
		box(N, F, rx0, H - 0.16, iz1 - 0.03, VX - VT / 2, H - 0.1, iz1, PINK);
		box(N, F, rx0, H - 0.16, iz0, VX - VT / 2, H - 0.1, iz0 + 0.03, PINK);
		this.spot(k, (rx0 + VX) / 2, H - 0.4, 0, 0xff6ab8, 7);
		// vault room
		const vx0 = VX + VT / 2;
		flatRect(A, F, vx0, iz0, ix1, iz1, 0.013, true, [0.36, 0.37, 0.4], 0.5);
		for (let x = vx0 + 2; x < ix1; x += 2) box(A, F, x - 0.02, 0.013, iz0, x + 0.02, 0.016, iz1, STEEL_D, 'b');
		// floor-level neon perimeter
		box(N, F, vx0, 0.05, iz0, ix1, 0.1, iz0 + 0.03, PINK);
		box(N, F, vx0, 0.05, iz1 - 0.03, ix1, 0.1, iz1, PINK);
		box(N, F, ix1 - 0.03, 0.05, iz0, ix1, 0.1, iz1, PINK);
		const slots: VaultSlot[] = [];
		// freestanding racks (double sided, 4 shelves, 4 slots per side per shelf)
		const racks = [[2.5, -4.5], [2.5, 4.5], [8.8, -4.5], [8.8, 4.5]];
		for (let r = 0; r < racks.length; r++)
		{
			const rx = racks[r][0], rz = racks[r][1];
			const len = 3.4, dep = 0.9, rh = 2.2;
			const rf = F.sub(rx, 0, rz, 0);
			for (let s = -1; s <= 1; s += 2) box(S, rf, s * len / 2 - (s > 0 ? 0.06 : 0), 0, -dep / 2, s * len / 2 + (s < 0 ? 0.06 : 0), rh, dep / 2, STEEL_D);
			box(S, rf, -len / 2, 0, -0.02, len / 2, rh, 0.02, STEEL_D);
			for (let sh = 0; sh < 4; sh++)
			{
				const y = 0.15 + sh * 0.55;
				box(S, rf, -len / 2, y, -dep / 2, len / 2, y + 0.04, dep / 2, STEEL);
				for (let side = -1; side <= 1; side += 2)
					for (let q = 0; q < 4; q++)
					{
						const p = rf.p(-len / 2 + 0.425 + q * 0.85, y + 0.04, side * dep / 4);
						slots.push({ x: p[0], y: p[1], z: p[2], rot: rf.rot + (side > 0 ? 0 : Math.PI), rack: r, shelf: sh, kind: 'rack' });
					}
			}
			box(N, rf, -len / 2, rh, -dep / 2, len / 2, rh + 0.04, dep / 2, MAGENTA);
			c.shapes[k].box(rf, 0, rh / 2, 0, len / 2, rh / 2, dep / 2);
		}
		// wall racks: back, front and right walls
		const wallRack = (wf: Frame, len: number, rackId: number) =>
		{
			const dep = 0.55, rh = 2.4;
			for (let u = -len / 2; u <= len / 2 + 0.01; u += len / Math.max(1, Math.round(len / 2.5))) box(S, wf, u - 0.04, 0, 0, u + 0.04, rh, dep, STEEL_D);
			for (let sh = 0; sh < 5; sh++)
			{
				const y = 0.15 + sh * 0.5;
				box(S, wf, -len / 2, y, 0, len / 2, y + 0.04, dep, STEEL);
				for (let u = -len / 2 + 0.5; u < len / 2 - 0.2; u += 1.0)
				{
					const p = wf.p(u, y + 0.04, dep / 2);
					slots.push({ x: p[0], y: p[1], z: p[2], rot: wf.rot, rack: rackId, shelf: sh, kind: 'wall' });
				}
			}
			c.shapes[k].box(wf, 0, rh / 2, dep / 2, len / 2, rh / 2, dep / 2);
		};
		const backLen = ix1 - vx0 - 2.2, backC = (vx0 + 1.0 + ix1 - 1.2) / 2;
		wallRack(F.sub(backC, 0, iz0, 0), backLen, 4);
		wallRack(F.sub(backC, 0, iz1, Math.PI), backLen, 5);
		wallRack(F.sub(ix1, 0, 0, -Math.PI / 2), iz1 - iz0 - 2.6, 6);
		// security camera: wall mount on the vault wall, high in the corner, looking into the room
		const camL = { x: vx0 + 0.35, y: H - 0.35, z: iz0 + 1.0 };
		const tgtL = { x: 9.0, y: 0.6, z: 3.0 };
		{
			const yaw = Math.atan2(tgtL.x - camL.x, tgtL.z - camL.z);
			const cf = F.sub(camL.x, camL.y, camL.z, yaw);
			box(S, F, vx0, camL.y - 0.08, camL.z - 0.08, vx0 + 0.05, camL.y + 0.12, camL.z + 0.08, [0.85, 0.85, 0.88]);
			box(S, F, vx0 + 0.05, camL.y + 0.02, camL.z - 0.03, camL.x, camL.y + 0.06, camL.z + 0.03, [0.85, 0.85, 0.88]);
			box(S, cf, -0.08, -0.08, -0.18, 0.08, 0.08, 0.16, [0.9, 0.9, 0.92]);
			box(S, cf, -0.1, 0.08, -0.22, 0.1, 0.1, 0.2, [0.9, 0.9, 0.92]);
			cylZ(S, cf, 0.16, 0.22, 0, 0, 0.05, 10, DARK);
			box(N, cf, 0.05, 0.03, 0.16, 0.07, 0.05, 0.17, NEON_RED);
		}
		c.a.camPos = this.pt(k, camL.x + 0.15, camL.y - 0.05, camL.z + 0.15);
		c.a.camTarget = this.pt(k, tgtL.x, tgtL.y, tgtL.z);
		c.a.slots = slots;
		c.a.vaultLocal = { x0: vx0, x1: ix1, z0: iz0, z1: iz1 };
		this.spot(k, 3, H - 0.4, 0, 0xffd0ec, 9);
		this.spot(k, 10, H - 0.4, -6, 0xffc0e4, 8);
		this.spot(k, 10, H - 0.4, 6, 0xffc0e4, 8);
		for (let x = vx0 + 3; x < ix1 - 1; x += 4) box(N, F, x - 0.8, H - 0.05, -0.15, x + 0.8, H - 0.02, 0.15, [1, 0.85, 0.95], 't');
		// vault content group (item meshes are built by Clubs from the saved contents)
		const vg = new THREE.Group();
		vg.name = 'club' + c.index + ':vaultContent';
		c.groups[3].add(vg);
		c.vaultContent = vg;
		// the vault door
		const vd = new VaultDoor();
		const hinge = fr.p(-DW / 2, 0, VT / 2);
		const pivot = new THREE.Group();
		pivot.position.set(hinge[0], hinge[1], hinge[2]);
		pivot.rotation.y = fr.rot;
		vd.pivotRot = fr.rot;
		const dacc = new GeoAccum(), nacc = new GeoAccum();
		const df = new Frame(0, 0, 0, 0);
		box(dacc, df, 0.02, 0.02, -0.34, DW - 0.02, DH - 0.02, 0, [0.62, 0.64, 0.68]);
		box(dacc, df, 0.15, 0.15, 0, DW - 0.15, DH - 0.15, 0.04, [0.55, 0.57, 0.6]);
		cylZ(dacc, df, 0.04, 0.1, DW / 2, DH / 2, 0.38, 16, [0.75, 0.76, 0.8]);
		cylZ(dacc, df, 0.04, 0.1, DW / 2, DH / 2, 0.08, 8, [0.4, 0.4, 0.44]);
		for (let i = 0; i < 6; i++)
		{
			const a = i * Math.PI / 3;
			const sf = new Frame(DW / 2, DH / 2, 0.12, 0);
			box(dacc, sf, -0.02 + Math.cos(a) * 0.05, -0.02 + Math.sin(a) * 0.05, -0.02, 0.02 + Math.cos(a) * 0.4, 0.02 + Math.sin(a) * 0.4, 0.02, [0.8, 0.8, 0.84]);
		}
		for (let i = 0; i < 4; i++) cylZ(dacc, df, 0.0, 0.04, DW - 0.12, 0.35 + i * 0.55, 0.05, 6, [0.5, 0.5, 0.55]);
		box(nacc, df, 0.15, DH - 0.2, 0.04, DW - 0.15, DH - 0.17, 0.05, PINK);
		const dm = new THREE.Mesh(dacc.toGeometry(), this.ctx.mats.shiny);
		const nm = new THREE.Mesh(nacc.toGeometry(), this.ctx.mats.clubNeon);
		pivot.add(dm); pivot.add(nm);
		c.groups[3].add(pivot);
		vd.pivot = pivot;
		vd.pos = { x: pp[0], y: pp[1], z: pp[2], rot: fr.rot };
		const body = new CANNON.Body({ mass: 0 });
		body.material = this.bodyMat;
		const bc = fr.p(0, DH / 2, 0);
		const q = new CANNON.Quaternion(); q.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), fr.rot);
		body.addShape(new CANNON.Box(new CANNON.Vec3(DW / 2, DH / 2, VT / 2)), new CANNON.Vec3(0, 0, 0), q);
		body.position.set(bc[0], bc[1], bc[2]);
		body.updateMassProperties(); body.aabbNeedsUpdate = true;
		vd.body = body;
		c.vault = vd;
		c.a.keypad = { x: kp[0], y: kp[1], z: kp[2], rot: fr.rot };
		c.a.vaultDoor = vd.pos;
	}

	// ---------------------------------------------------------------------------------------- flush

	private flush(): void
	{
		const ctx = this.ctx, c = this.c;
		const r = Math.sqrt(c.w * c.w + c.d * c.d) / 2 + 2;
		const center = new THREE.Vector3(c.b.x, c.floorY, c.b.z);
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
			else if (parts[1] === 'core')
			{
				const mesh = addMesh(ctx, a.toGeometry(), mat, false, true);
				ctx.cull.add(mesh, 'interior', center, r);
			}
			else
			{
				const k = parseInt(parts[1].substring(1), 10);
				const mesh = addMesh(ctx, a.toGeometry(), mat, false, true);
				c.groups[k].add(mesh);    // re-parented: visibility follows the floor group
			}
		}
		this.S = new AccumSet();
	}
}

/** Square-section rope segment along local z at local x (for stanchion ropes). */
function rope(acc: GeoAccum, f: Frame, x: number, z0: number, y0: number, z1: number, y1: number, r: number, col: number[]): void
{
	const Z = [[0, 0], [0, 0], [0, 0], [0, 0]];
	acc.face([f.p(x - r, y0 + r, z0), f.p(x + r, y0 + r, z0), f.p(x + r, y1 + r, z1), f.p(x - r, y1 + r, z1)], [0, 1, 0], Z, col);
	acc.face([f.p(x - r, y0 - r, z0), f.p(x - r, y1 - r, z1), f.p(x + r, y1 - r, z1), f.p(x + r, y0 - r, z0)], [0, -1, 0], Z, col);
	acc.face([f.p(x + r, y0 - r, z0), f.p(x + r, y1 - r, z1), f.p(x + r, y1 + r, z1), f.p(x + r, y0 + r, z0)], f.n(1, 0, 0), Z, col);
	acc.face([f.p(x - r, y0 - r, z0), f.p(x - r, y0 + r, z0), f.p(x - r, y1 + r, z1), f.p(x - r, y1 - r, z1)], f.n(-1, 0, 0), Z, col);
}

/** Pink neon name on a transparent background (canopy + facade). */
function clubSignTexture(name: string): THREE.Texture
{
	return canvasTexture(1024, (g, s) =>
	{
		g.clearRect(0, 0, s, 256);
		g.textAlign = 'center'; g.textBaseline = 'middle';
		g.font = 'bold ' + (name.length > 12 ? 120 : 150) + 'px Arial, Helvetica, sans-serif';
		g.shadowColor = '#ff2a9a'; g.shadowBlur = 40;
		g.strokeStyle = '#ff3fae'; g.lineWidth = 10;
		g.strokeText(name, s / 2, 132);
		g.shadowBlur = 18;
		g.fillStyle = '#ffd6f0';
		g.fillText(name, s / 2, 132);
		g.shadowBlur = 0;
		g.strokeStyle = '#ff2a9a'; g.lineWidth = 6;
		g.strokeRect(14, 14, s - 28, 228);
	}, 256);
}

// ---------------------------------------------------------------------------------------- runtime

/** Switches floor visibility and floor colliders like HotelRuntime (cheap, 0.15 s cadence). */
export class ClubRuntime implements IUpdatable
{
	public updateOrder: number = 9;
	private ctx: RealismCtx;
	public shells: ClubShell[];
	private acc = 1;
	private cam = new THREE.Vector3();
	public stats = { visibleFloors: 0, activeBodies: 0 };
	/** Set by Clubs: the gate rope is open (paid) for club i. */
	public gateOpen: (i: number) => boolean = null;

	constructor(ctx: RealismCtx, shells: ClubShell[])
	{
		this.ctx = ctx;
		this.shells = shells;
	}

	public update(timestep: number, unscaledTimeStep: number): void
	{
		const dt = unscaledTimeStep || timestep || 0.016;
		const pw = this.ctx.world.physicsWorld;
		for (let i = 0; i < this.shells.length; i++) if (this.shells[i].vault) this.shells[i].vault.update(dt, pw);
		this.acc += dt;
		if (this.acc < 0.15) return;
		this.acc = 0;
		this.tick();
	}

	/** Local (x, z) of a world point in club c. */
	private local(c: ClubShell, x: number, z: number): number[]
	{
		const b = c.b, co = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
		const dx = x - b.x, dz = z - b.z;
		return [dx * co - dz * s, dx * s + dz * co];
	}

	private floorOf(c: ClubShell, y: number): number
	{
		let k = 0;
		while (k < CLUB_FLOORS - 1 && c.Y[k + 1] <= y + 0.4) k++;
		return k;
	}

	public tick(): void
	{
		const world: any = this.ctx.world;
		const pw = world.physicsWorld;
		const chars: any[] = world && world.characters ? world.characters : [];
		if (world && world.camera && world.camera.getWorldPosition) world.camera.getWorldPosition(this.cam);
		const interiors = this.ctx.preset.interiors !== false;
		const near = Math.max(30, (this.ctx.preset.interiorDistance || 30) + 10);
		let vis = 0, bodies = 0;
		for (let ci = 0; ci < this.shells.length; ci++)
		{
			const c = this.shells[ci];
			const want = [false, false, false, false];
			const coll = [false, false, false, false];
			// camera + characters
			const pts: number[][] = [[this.cam.x, this.cam.y, this.cam.z, 1]];
			for (let i = 0; i < chars.length; i++) { const p = chars[i] && chars[i].position; if (p) pts.push([p.x, p.y, p.z, 0]); }
			for (let i = 0; i < pts.length; i++)
			{
				const p = pts[i];
				const l = this.local(c, p[0], p[2]);
				const inFoot = Math.abs(l[0]) < c.w / 2 + 0.6 && Math.abs(l[1]) < c.d / 2 + 0.6 && p[1] > c.floorY - 3 && p[1] < c.Y[CLUB_FLOORS] + 2;
				if (inFoot)
				{
					const k = this.floorOf(c, p[1]);
					for (let j = k - 1; j <= k + 1; j++) if (j >= 0 && j < CLUB_FLOORS) { want[j] = true; coll[j] = true; }
				}
				else
				{
					const dist = Math.sqrt(l[0] * l[0] + l[1] * l[1]) - Math.max(c.w, c.d) / 2;
					if (p[3] === 1 && interiors && dist < near && p[1] < c.Y[1] + 6) want[0] = true;
					if (dist < 8 && p[1] < c.Y[1]) coll[0] = true;
				}
			}
			if (c.feedForce > 0) want[3] = true;
			for (let k = 0; k < CLUB_FLOORS; k++)
			{
				if (c.groups[k].visible !== want[k]) c.groups[k].visible = want[k];
				c.floorVisible[k] = want[k];
				if (want[k]) vis++;
				if (coll[k] !== c.bodyOn[k])
				{
					if (coll[k]) pw.addBody(c.bodies[k]); else pw.remove(c.bodies[k]);
					c.bodyOn[k] = coll[k];
				}
				if (c.bodyOn[k]) bodies++;
			}
			// gate rope: closed until paid (or while someone is already past it)
			if (c.gate)
			{
				const open = !coll[0] || (this.gateOpen ? this.gateOpen(ci) : true);
				const on = !open;
				if (on !== c.gate.on)
				{
					if (on) pw.addBody(c.gate.body); else pw.remove(c.gate.body);
					c.gate.on = on;
				}
			}
		}
		this.stats.visibleFloors = vis;
		this.stats.activeBodies = bodies;
	}
}

// ------------------------------------------------------------------------------------------- hook

export const CLUB_NAMES = [
	{ name: 'CRIMSON VELVET', color: '#ff2a8e' },
	{ name: 'MIDNIGHT ROSE', color: '#ff3fae' },
	{ name: 'PURPLE ORCHID', color: '#d02cff' },
	{ name: 'SCARLET LACE', color: '#ff2a6a' },
	{ name: 'NEON SIREN', color: '#ff4fc8' },
	{ name: 'RUBY DOCKS', color: '#e0115f' },   // [A]
	{ name: 'PINK TIDE', color: '#ff6ec7' },    // [A]
];

/**
 * RealismWorldBuilder hook: builds every club shell (buildings with custom === 'club').
 * Call after the hotels and before ctx.doors.finalize(). Safe to call twice (second call is a no-op).
 */
export const REALISM_BUILD = 'v52';

export function buildClubShells(ctx: RealismCtx): any
{
	const w: any = ctx.world;
	if (w.realismClubShells) return w.realismClubShells;
	const out: any = { shells: [], runtime: null, stats: null };
	try
	{
		const builder = new ClubShellBuilder(ctx);
		out.shells = builder.build(CLUB_NAMES);
		out.stats = builder.stats;
		out.runtime = new ClubRuntime(ctx, out.shells);
		if (w && typeof w.registerUpdatable === 'function') w.registerUpdatable(out.runtime);
	}
	catch (e) { console.warn('[Realism] club shells failed to build', e); }
	w.realismClubShells = out;
	return out;
}
