/*
 * RealismHoodClutter.ts  [K]
 * --------------------------
 * Second dressing pass for the gang neighbourhoods (The Flats, Hillcrest Projects, Harbor Row),
 * on top of what the map (chain-link front fences, wrecks, mattresses, trash bags, tyres, dumpsters
 * behind shops), RealismBuildings (wall graffiti, boarded / broken windows) and RealismHoodDetails
 * (utility poles + sagging lines, road potholes / cracks, weeds, wooden fences, carts, couches,
 * tyre piles) already place:
 *
 *  - sidewalk wear: cracked slabs, concrete patches, oil stains, litter, broken glass (ground decals)
 *  - burnt-out cars on the kerb or in yards (low poly, charred, sitting on their rims)
 *  - overflowing dumpsters with spray-painted sides
 *  - basketball hoops with torn nets beside driveways
 *  - green utility cabinets covered in tags
 *  - torn chain-link runs (missing and leaning panels) behind the apartment blocks
 *  - porch clutter beside the front steps: plastic chairs, coolers, buckets, crates, old grills
 *  - security bars over ground-floor windows (securityBars(), called by RealismBuildings)
 *
 * Budget: everything is merged, per 256 m chunk, into at most four meshes, one per material
 * (vertex-coloured solids, the shared graffiti atlas, one 512x256 ground-decal atlas, one 128x128
 * chain-link alpha texture), so a chunk adds <= 4 draw calls and each mesh is distance-culled as
 * 'detail'. Stats (meshes, triangles, worst chunk) go to the "Neighbourhood clutter" log line.
 * Deterministic: every placement is seeded from the building / road it belongs to (map seed 1337).
 * Never on a road (road clearance checked at every footprint corner), never in a doorway, porch
 * path, driveway or back door (ScatterSpace keep-outs, shared with every other dressing pass).
 * Off with city.hoodClutter = false; city.hoodClutterDensity (0..2, default 1) scales the counts.
 */

import * as THREE from 'three';
import { RealismCtx, chunkKey } from './RealismContext';
import { GeoAccum, Frame, box, cyl, cylX, seeded } from './RealismGeometry';
import { Building } from './RealismMapData';
import { phong, canvasTexture } from './RealismMaterials';
import { ScatterSpace, houseKeepOut, inKeepOut, local, roadAt, yawX } from './RealismScatter';
import { hullDistance } from './RealismRoadNet';   // [merge v38] keep clutter off the [I] junction pads

const BIG = 256;
const IRON = [0.11, 0.11, 0.12];
const Z4 = [[0, 0], [0, 0], [0, 0], [0, 0]];

// ---------------------------------------------------------------------------------- security bars

/**
 * Iron security bars over a window on a building side, in the building frame `f`: side origin
 * (ax, az), along-wall direction (dx, dz), outward normal (nx, nz), opening centred at u (along
 * the wall), from ya to yb, w wide. Sits 8 to 11 cm out from the wall face, clear of the window
 * frame (5 cm) and over the sill. About 130 triangles for a 1.2 m window.
 */
export function securityBars(f: Frame, ax: number, az: number, dx: number, dz: number, nx: number, nz: number, u: number, ya: number, yb: number, w: number, acc: GeoAccum): void
{
	const at = (uu: number, out: number) => [ax + dx * uu + nx * out, az + dz * uu + nz * out];
	const bx = (u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, skip: string) =>
	{
		const a = at(u0, o0), b = at(u1, o1);
		box(acc, f, Math.min(a[0], b[0]), y0, Math.min(a[1], b[1]), Math.max(a[0], b[0]), y1, Math.max(a[1], b[1]), IRON, skip);
	};
	const u0 = u - w / 2 - 0.1, u1 = u + w / 2 + 0.1, y0 = ya - 0.05, y1 = yb + 0.1;
	// frame: two flat rails and two stiles, then the bars between them
	bx(u0, u1, y0, y0 + 0.04, 0.08, 0.11, '');
	bx(u0, u1, y1 - 0.04, y1, 0.08, 0.11, '');
	bx(u0, u0 + 0.04, y0 + 0.04, y1 - 0.04, 0.08, 0.11, 'tb');
	bx(u1 - 0.04, u1, y0 + 0.04, y1 - 0.04, 0.08, 0.11, 'tb');
	const n = Math.max(3, Math.round((u1 - u0) / 0.13));
	for (let i = 1; i < n; i++)
	{
		const c = u0 + (u1 - u0) * i / n;
		bx(c - 0.011, c + 0.011, y0 + 0.04, y1 - 0.04, 0.085, 0.105, 'tb');
	}
	// one cross bar at mid height
	const ym = (y0 + y1) / 2;
	bx(u0 + 0.04, u1 - 0.04, ym - 0.015, ym + 0.015, 0.075, 0.115, '');
}

// ---------------------------------------------------------------------------------- materials

let groundMat: THREE.Material = null;
/** 4 x 2 atlas: 0 cracked slab, 1 concrete patch, 2 oil stain, 3 litter, 4 broken glass, 5 butts / gum, 6 dirt + leaves, 7 spilled trash. */
function groundMaterial(ctx: RealismCtx): THREE.Material
{
	if (groundMat) return groundMat;
	const tex = canvasTexture(512, (g, S) =>
	{
		g.clearRect(0, 0, S, S / 2);
		const C = 128, rnd = seeded(7331);
		const cell = (i: number, draw: (cx: number, cy: number) => void) => { g.save(); g.translate((i % 4) * C, Math.floor(i / 4) * C); draw(C / 2, C / 2); g.restore(); };
		const crack = (x: number, y: number, an: number, len: number, w: number) =>
		{
			g.lineWidth = w; g.beginPath(); g.moveTo(x, y);
			for (let s = 0; s < len; s++) { an += (rnd() - 0.5) * 0.8; x = Math.max(4, Math.min(C - 4, x + Math.cos(an) * 5)); y = Math.max(4, Math.min(C - 4, y + Math.sin(an) * 5)); g.lineTo(x, y); }
			g.stroke();
		};
		const blob = (cx: number, cy: number, r: number, jag: number) =>
		{
			g.beginPath();
			for (let i = 0; i <= 14; i++) { const a = i / 14 * Math.PI * 2, rr = r * (1 - jag / 2 + rnd() * jag); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
			g.closePath();
		};
		// 0: cracked sidewalk slab (joint lines + a broken corner)
		cell(0, () =>
		{
			g.strokeStyle = 'rgba(30,30,30,0.75)'; g.lineCap = 'round';
			g.lineWidth = 2; g.beginPath(); g.moveTo(6, C / 2); g.lineTo(C - 6, C / 2); g.moveTo(C / 2, 6); g.lineTo(C / 2, C - 6); g.stroke();
			crack(10, 20, 0.3, 18, 1.8); crack(C / 2, C / 2, 2.2, 10, 1.4); crack(90, 100, -1.2, 12, 1.2);
			g.fillStyle = 'rgba(60,58,54,0.45)'; blob(100, 26, 16, 0.5); g.fill();
		});
		// 1: concrete patch (lighter, hard edged)
		cell(1, () =>
		{
			g.fillStyle = 'rgba(170,168,160,0.8)'; g.fillRect(16, 22, 94, 80);
			g.strokeStyle = 'rgba(40,40,40,0.7)'; g.lineWidth = 2.5; g.strokeRect(16, 22, 94, 80);
			for (let i = 0; i < 90; i++) { g.fillStyle = 'rgba(120,118,112,0.6)'; g.fillRect(18 + rnd() * 90, 24 + rnd() * 76, 1.5, 1.5); }
			g.strokeStyle = 'rgba(30,30,30,0.6)'; crack(20, 60, 0.1, 10, 1.2);
		});
		// 2: oil stain
		cell(2, (cx, cy) =>
		{
			g.fillStyle = 'rgba(20,18,16,0.35)'; blob(cx, cy, 52, 0.35); g.fill();
			g.fillStyle = 'rgba(10,10,10,0.55)'; blob(cx + 4, cy - 3, 30, 0.45); g.fill();
			g.fillStyle = 'rgba(40,30,60,0.25)'; blob(cx - 8, cy + 6, 14, 0.4); g.fill();
		});
		// 3: litter (paper, wrappers, cans)
		cell(3, () =>
		{
			const cols = ['#e8e4d8', '#d33a2c', '#2c62c9', '#f0c419', '#ffffff', '#3c9b4a', '#b8b8b8'];
			for (let i = 0; i < 26; i++)
			{
				g.save(); g.translate(12 + rnd() * 104, 12 + rnd() * 104); g.rotate(rnd() * 6.28);
				g.fillStyle = cols[i % cols.length];
				if (i % 3 === 0) { g.fillRect(-6, -3, 12, 6); g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(-6, 1, 12, 2); }
				else if (i % 3 === 1) g.fillRect(-4, -5, 8 + rnd() * 6, 7 + rnd() * 5);
				else { g.beginPath(); g.moveTo(-5, -4); g.lineTo(6, -2); g.lineTo(3, 5); g.lineTo(-6, 3); g.closePath(); g.fill(); }
				g.restore();
			}
		});
		// 4: broken glass
		cell(4, (cx, cy) =>
		{
			for (let i = 0; i < 70; i++)
			{
				const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 48;
				g.fillStyle = rnd() < 0.5 ? 'rgba(200,225,230,0.85)' : 'rgba(90,140,110,0.8)';
				g.beginPath(); const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r; g.moveTo(x, y); g.lineTo(x + 3 + rnd() * 4, y + rnd() * 3); g.lineTo(x + rnd() * 3, y + 3 + rnd() * 4); g.closePath(); g.fill();
			}
		});
		// 5: cigarette butts, gum, stains
		cell(5, () =>
		{
			for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(25,25,25,0.6)'; g.beginPath(); g.arc(8 + rnd() * 112, 8 + rnd() * 112, 1.5 + rnd() * 2.5, 0, 6.28); g.fill(); }
			for (let i = 0; i < 18; i++) { g.save(); g.translate(10 + rnd() * 108, 10 + rnd() * 108); g.rotate(rnd() * 6.28); g.fillStyle = '#efe9da'; g.fillRect(-4, -1, 6, 2.2); g.fillStyle = '#c9893a'; g.fillRect(2, -1, 2.5, 2.2); g.restore(); }
		});
		// 6: dirt and dead leaves
		cell(6, (cx, cy) =>
		{
			g.fillStyle = 'rgba(90,70,45,0.45)'; blob(cx, cy, 50, 0.5); g.fill();
			for (let i = 0; i < 60; i++) { g.save(); g.translate(cx + (rnd() - 0.5) * 96, cy + (rnd() - 0.5) * 96); g.rotate(rnd() * 6.28); g.fillStyle = ['#7a5a2a', '#9b6d2c', '#5e4a26', '#a4823c'][i % 4]; g.beginPath(); g.ellipse(0, 0, 5, 2.5, 0, 0, 6.28); g.fill(); g.restore(); }
		});
		// 7: spilled trash (bag split open)
		cell(7, (cx, cy) =>
		{
			g.fillStyle = 'rgba(30,28,26,0.4)'; blob(cx, cy, 46, 0.5); g.fill();
			g.fillStyle = 'rgba(15,15,17,0.95)'; blob(cx - 18, cy - 10, 18, 0.5); g.fill();
			const cols = ['#d8d2c0', '#c8452f', '#e8c34a', '#6c9a4a', '#ffffff'];
			for (let i = 0; i < 22; i++) { g.fillStyle = cols[i % cols.length]; g.fillRect(cx - 40 + rnd() * 80, cy - 30 + rnd() * 70, 3 + rnd() * 7, 3 + rnd() * 6); }
		});
	}, 256);
	tex.wrapS = THREE.ClampToEdgeWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
	groundMat = phong(ctx.world, { map: tex, transparent: true, depthWrite: false, shininess: 0, specular: 0x000000, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
	groundMat.name = 'hoodGroundDecal';
	return groundMat;
}

let chainMat: THREE.Material = null;
function chainMaterial(ctx: RealismCtx): THREE.Material
{
	if (chainMat) return chainMat;
	const tex = canvasTexture(64, (g, S) =>
	{
		g.clearRect(0, 0, S, S);
		g.strokeStyle = 'rgba(165,170,172,1)'; g.lineWidth = 3;
		g.beginPath(); g.moveTo(0, S / 2); g.lineTo(S / 2, 0); g.lineTo(S, S / 2); g.lineTo(S / 2, S); g.closePath(); g.stroke();
	});
	tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
	chainMat = phong(ctx.world, { map: tex, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide, shininess: 20, specular: 0x333333 });
	chainMat.name = 'hoodChainLink';
	return chainMat;
}

// ---------------------------------------------------------------------------------- per-chunk merge

interface Bucket { plain: GeoAccum; graf: GeoAccum; ground: GeoAccum; chain: GeoAccum; }

class Clutter
{
	private ctx: RealismCtx;
	private sp: ScatterSpace;
	private buckets: { [k: string]: Bucket } = {};
	private keys: string[] = [];
	public counts: { [k: string]: number } = {};
	public colliders = 0;
	public meshes = 0;
	public tris = 0;
	public worstChunkTris = 0;
	public worstChunkMeshes = 0;
	private density: number;

	constructor(ctx: RealismCtx, sp: ScatterSpace, density: number)
	{
		this.ctx = ctx; this.sp = sp; this.density = density;
	}

	private bucket(x: number, z: number): Bucket
	{
		const k = chunkKey(x, z, BIG);
		let b = this.buckets[k];
		if (!b) { b = { plain: new GeoAccum(), graf: new GeoAccum(), ground: new GeoAccum(), chain: new GeoAccum() }; this.buckets[k] = b; this.keys.push(k); }
		return b;
	}

	/** A few placed spots per kind (x, z, yaw), kept for tests and screenshots. */
	public spots: { [k: string]: number[][] } = {};

	private count(name: string, x?: number, z?: number, ry?: number): void
	{
		this.counts[name] = (this.counts[name] || 0) + 1;
		if (x !== undefined) { const a = this.spots[name] || (this.spots[name] = []); if (a.length < 256) a.push([x, z, ry || 0]); }
	}

	private chance(p: number): number { return Math.min(1, p * this.density); }

	private hoodAt(x: number, z: number): boolean
	{
		const hs = this.ctx.data.hoods;
		for (let i = 0; i < hs.length; i++) { const h = hs[i]; if (x >= h.x0 && x <= h.x1 && z >= h.z0 && z <= h.z1) return true; }
		return false;
	}

	/** Every corner of an oriented footprint (hw x hd) is at least `gap` m off every road. */
	private offRoad(x: number, z: number, hw: number, hd: number, ry: number, gap: number): boolean
	{
		const c = Math.cos(ry), s = Math.sin(ry), rc = this.ctx.data.roadClearance;
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2)
		{
			const lx = i * hw, lz = j * hd;
			if (rc(x + lx * c + lz * s, z - lx * s + lz * c) < gap) return false;
		}
		// [merge v38] junction pads (RealismRoadNet) reach past the road ribbons at the corners
		const net: any = (this.ctx.data as any).roadNet, R = Math.hypot(hw, hd);
		if (net && net.junctions) for (let k = 0; k < net.junctions.length; k++)
		{
			const J = net.junctions[k];
			if (!J.hull || J.hull.length < 3 || Math.abs(J.x - x) > 60 || Math.abs(J.z - z) > 60) continue;
			if (hullDistance(J.hull, x, z) < gap + R) return false;
		}
		return rc(x, z) >= gap;
	}

	/** Corners and edge midpoints of an oriented footprint are clear of placed objects, buildings and doorways. */
	private footClear(x: number, z: number, hw: number, hd: number, ry: number): boolean
	{
		const c = Math.cos(ry), s = Math.sin(ry);
		for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++)
		{
			const px = x + i * hw * c + j * hd * s, pz = z - i * hw * s + j * hd * c;
			if (!this.sp.clearOfObjects(px, pz, 0.25) || this.sp.buildingAt(px, pz, 0.3) || this.sp.inDoorway(px, pz, 0.2) || !this.sp.ground(px, pz)) return false;
		}
		return true;
	}

	/** Graffiti tag quad on a vertical plane of frame f at local z = zf facing +z (or -z), cell of the shared 4 x 2 atlas. */
	private tag(G: GeoAccum, f: Frame, x0: number, x1: number, y0: number, y1: number, zf: number, facing: number, cellIx: number): void
	{
		const cu = (cellIx % 4) * 0.25, cv = cellIx < 4 ? 0.5 : 0;
		const uv = [[cu + 0.01, cv + 0.02], [cu + 0.24, cv + 0.02], [cu + 0.24, cv + 0.48], [cu + 0.01, cv + 0.48]];
		const p = facing > 0 ? [f.p(x0, y0, zf), f.p(x1, y0, zf), f.p(x1, y1, zf), f.p(x0, y1, zf)] : [f.p(x1, y0, zf), f.p(x0, y0, zf), f.p(x0, y1, zf), f.p(x1, y1, zf)];
		G.face(p, f.n(0, 0, facing), uv, [1, 1, 1]);
	}

	/** Flat ground decal, corners following the terrain. */
	private decal(x: number, z: number, size: number, ry: number, cellIx: number): void
	{
		const d = this.ctx.data, h = size / 2, c = Math.cos(ry), s = Math.sin(ry);
		const cu = (cellIx % 4) * 0.25, cv = 1 - Math.floor(cellIx / 4) * 0.5;
		const pts: number[][] = [], L = [[-h, h], [h, h], [h, -h], [-h, -h]];
		for (let i = 0; i < 4; i++) { const px = x + L[i][0] * c + L[i][1] * s, pz = z - L[i][0] * s + L[i][1] * c; pts.push([px, d.heightAt(px, pz) + 0.035, pz]); }
		const uv = [[cu + 0.005, cv - 0.495], [cu + 0.245, cv - 0.495], [cu + 0.245, cv - 0.005], [cu + 0.005, cv - 0.005]];
		this.bucket(x, z).ground.face(pts, [0, 1, 0], uv, [1, 1, 1]);
		this.count('groundDecals');
	}

	// ------------------------------------------------------------------------------ objects

	private burntCar(x: number, z: number, ry: number, rnd: () => number): void
	{
		const y = this.ctx.data.heightAt(x, z) - 0.02;
		const f = new Frame(x, y, z, ry), B = this.bucket(x, z), P = B.plain;
		const char = [0.09 + rnd() * 0.03, 0.08, 0.075], rust = [0.36, 0.2, 0.1], ash = [0.28, 0.27, 0.26];
		box(P, f, -0.88, 0.32, -2.15, 0.88, 0.82, 2.15, char, 'b');                 // body on its rims
		box(P, f, -0.86, 0.3, 1.2, 0.86, 0.36, 2.1, rust, 'b');                     // rusted sill / bumper
		box(P, f, -0.8, 0.82, 0.95, 0.8, 0.9, 2.0, mul(rust, 0.7), 'b');            // buckled hood
		// burnt-out cabin: four pillars and a sagging roof, no glass
		for (const px of [-0.76, 0.7]) for (const pz of [-1.0, 0.85]) box(P, f, px, 0.82, pz, px + 0.06, 1.3, pz + 0.08, char, 'tb');
		box(P, f, -0.8, 1.26, -1.05, 0.8, 1.33, 0.95, ash, 'b');
		box(P, f, -0.7, 0.55, -0.9, 0.7, 0.62, 0.8, [0.05, 0.05, 0.05], 't');      // gutted seat springs
		for (const wx of [-0.82, 0.82]) for (const wz of [-1.35, 1.35]) cylX(P, f, wx - 0.08, wx + 0.08, 0.3, wz, 0.3, 7, [0.2, 0.19, 0.18]);
		if (rnd() < 0.6) this.tag(B.graf, f.sub(0.885, 0, 0, Math.PI / 2), -1.1, 0.6, 0.38, 0.8, 0.002, 1, Math.floor(rnd() * 8));
		this.ctx.phys.box(x, y + 0.65, z, 0.88, 0.65, 2.15, ry);
		this.colliders++;
		this.sp.addRect(x, z, 1.1, 2.4, ry);
		this.count('burntCars', x, z, ry);
	}

	private dumpster(x: number, z: number, ry: number, rnd: () => number): void
	{
		const y = this.ctx.data.heightAt(x, z) - 0.02;
		const f = new Frame(x, y, z, ry), B = this.bucket(x, z), P = B.plain;
		const col = [[0.12, 0.3, 0.16], [0.13, 0.2, 0.36], [0.4, 0.22, 0.1]][Math.floor(rnd() * 3)];
		box(P, f, -0.95, 0.12, -0.6, 0.95, 1.15, 0.6, col, 'b');
		box(P, f, -1.0, 1.0, -0.66, 1.0, 1.08, 0.66, mul(col, 0.8), '');           // rim
		for (const wx of [-0.8, 0.7]) for (const wz of [-0.45, 0.35]) box(P, f, wx, 0, wz, wx + 0.1, 0.12, wz + 0.1, IRON, 'b');
		// lid flipped back against the rear, half open
		P.face([f.p(-0.95, 1.15, -0.62), f.p(0.95, 1.15, -0.62), f.p(0.95, 1.85, -0.85), f.p(-0.95, 1.85, -0.85)], f.n(0, 0.3, 1), Z4, mul(col, 0.7));
		P.face([f.p(0.95, 1.15, -0.64), f.p(-0.95, 1.15, -0.64), f.p(-0.95, 1.85, -0.87), f.p(0.95, 1.85, -0.87)], f.n(0, -0.3, -1), Z4, mul(col, 0.6));
		// overflowing: bags heaped above the rim and dumped beside it
		const bag = [0.06, 0.06, 0.07];
		box(P, f, -0.8, 1.08, -0.45, -0.1, 1.45, 0.3, bag, 'b');
		box(P, f, -0.2, 1.08, -0.3, 0.55, 1.38, 0.45, mul(bag, 1.3), 'b');
		box(P, f, 0.45, 1.08, -0.5, 0.85, 1.32, 0.1, [0.75, 0.72, 0.62], 'b');      // cardboard
		box(P, f, 1.05, 0, 0.0, 1.55, 0.42, 0.45, bag, 'b');
		box(P, f, -1.5, 0, -0.2, -1.1, 0.35, 0.3, mul(bag, 1.4), 'b');
		this.tag(B.graf, f, -0.85, 0.5, 0.25, 1.0, 0.603, 1, Math.floor(rnd() * 8));
		if (rnd() < 0.5) this.tag(B.graf, f.sub(0, 0, 0, Math.PI), -0.7, 0.6, 0.25, 0.95, 0.603, 1, Math.floor(rnd() * 8));
		this.ctx.phys.box(x, y + 0.58, z, 0.98, 0.58, 0.64, ry);
		this.colliders++;
		this.sp.addRect(x, z, 1.6, 0.9, ry);
		this.count('dumpsters', x, z, ry);
	}

	/** Pole beside a driveway, backboard facing +z of the frame (the street), rim with a torn net. */
	private hoop(x: number, z: number, ry: number, armX: number, rnd: () => number): void
	{
		const y = this.ctx.data.heightAt(x, z) - 0.05;
		const f = new Frame(x, y, z, ry), P = this.bucket(x, z).plain;
		const grey = [0.42, 0.43, 0.44], board = [0.82, 0.8, 0.74], orange = [0.85, 0.32, 0.08];
		cyl(P, f, 0, 0, 0, 3.35, 0.055, 0.05, 6, grey);
		box(P, f, Math.min(0, armX), 2.95, -0.04, Math.max(0, armX), 3.03, 0.04, grey, '');
		const bx = armX, bz = 0.06;
		box(P, f, bx - 0.6, 2.75, bz, bx + 0.6, 3.55, bz + 0.04, board, '');
		box(P, f, bx - 0.15, 2.95, bz + 0.04, bx + 0.15, 3.2, bz + 0.046, [0.75, 0.2, 0.15], 'k');   // faded square
		// rim: an octagon of short bars
		const cx = bx, cz = bz + 0.04 + 0.25, R = 0.23, ry2 = 3.05;
		box(P, f, cx - 0.04, ry2 - 0.02, bz + 0.04, cx + 0.04, ry2 + 0.02, cz - R, orange, '');
		for (let i = 0; i < 8; i++)
		{
			const a0 = i / 8 * Math.PI * 2, a1 = (i + 1) / 8 * Math.PI * 2;
			const x0 = cx + Math.cos(a0) * R, z0 = cz + Math.sin(a0) * R, x1 = cx + Math.cos(a1) * R, z1 = cz + Math.sin(a1) * R;
			box(P, f, Math.min(x0, x1) - 0.01, ry2 - 0.012, Math.min(z0, z1) - 0.01, Math.max(x0, x1) + 0.01, ry2 + 0.012, Math.max(z0, z1) + 0.01, orange, '');
		}
		// torn net: strands hanging from the rim, some short, some gone
		const net = [0.9, 0.9, 0.88];
		for (let i = 0; i < 10; i++)
		{
			if (rnd() < 0.35) continue;
			const a = i / 10 * Math.PI * 2, nx = cx + Math.cos(a) * R * 0.95, nz = cz + Math.sin(a) * R * 0.95;
			const len = 0.12 + rnd() * 0.33;
			box(P, f, nx - 0.008, ry2 - len, nz - 0.008, nx + 0.008, ry2, nz + 0.008, net, 'tb');
		}
		this.ctx.phys.box(x, y + 1.6, z, 0.07, 1.6, 0.07, ry);
		this.colliders++;
		this.sp.addCircle(x, z, 0.3);
		this.count('hoops', x, z, ry);
	}

	private cabinet(x: number, z: number, ry: number, rnd: () => number): void
	{
		const y = this.ctx.data.heightAt(x, z) - 0.03;
		const f = new Frame(x, y, z, ry), B = this.bucket(x, z), P = B.plain;
		const g = [0.24, 0.33, 0.24];
		box(P, f, -0.5, 0, -0.3, 0.5, 0.12, 0.3, [0.5, 0.5, 0.48], 'b');
		box(P, f, -0.45, 0.12, -0.25, 0.45, 1.35, 0.25, g, 'b');
		box(P, f, -0.47, 1.35, -0.27, 0.47, 1.4, 0.27, mul(g, 0.85), 'b');
		this.tag(B.graf, f, -0.42, 0.42, 0.2, 1.3, 0.252, 1, Math.floor(rnd() * 8));
		if (rnd() < 0.6) this.tag(B.graf, f.sub(0, 0, 0, Math.PI / 2), -0.22, 0.22, 0.3, 1.1, 0.452, 1, Math.floor(rnd() * 8));
		this.ctx.phys.box(x, y + 0.7, z, 0.47, 0.7, 0.27, ry);
		this.colliders++;
		this.sp.addRect(x, z, 0.6, 0.4, ry);
		this.count('utilityBoxes', x, z, ry);
	}

	/** Torn chain-link run from a to b: posts, top rail, mesh; one panel missing, some leaning. */
	private chainRun(a: number[], b: number[], rnd: () => number): void
	{
		const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.sqrt(dx * dx + dz * dz);
		const n = Math.floor(L / 2.5);
		if (n < 2) return;
		const ux = dx / L, uz = dz / L, ry = yawX(ux, uz), gap = Math.floor(rnd() * n);
		const H = 1.8, steel = [0.55, 0.57, 0.58];
		for (let k = 0; k < n; k++)
		{
			const t0 = k * 2.5, t1 = t0 + 2.5;
			const x0 = a[0] + ux * t0, z0 = a[1] + uz * t0, x1 = a[0] + ux * t1, z1 = a[1] + uz * t1;
			const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
			if (!this.sp.free(mx, mz, 0.2, 0.8, 0.2) || !this.sp.free(x0, z0, 0.1, 0.8, 0.2) || !this.sp.free(x1, z1, 0.1, 0.8, 0.2)) continue;
			const y0 = this.ctx.data.heightAt(x0, z0), y1 = this.ctx.data.heightAt(x1, z1);
			const B = this.bucket(mx, mz), f0 = new Frame(x0, y0 - 0.1, z0, ry);
			cyl(B.plain, f0, 0, 0, 0, H + 0.12, 0.035, 0.035, 5, steel);
			if (k === n - 1) cyl(B.plain, new Frame(x1, y1 - 0.1, z1, ry), 0, 0, 0, H + 0.12, 0.035, 0.035, 5, steel);
			if (k === gap || rnd() < 0.1) { this.count('chainGaps'); continue; }   // panel gone: a way through
			const lean = rnd() < 0.25 ? 0.25 + rnd() * 0.35 : 0;      // pushed over at the top
			const sag = rnd() < 0.4 ? 0.12 + rnd() * 0.2 : 0;
			const yt0 = y0 + H, yt1 = y1 + H, ox = -uz * lean, oz = ux * lean;
			const tm = (yt0 + yt1) / 2 - sag;
			// mesh in two halves so the middle can sag; the material is double sided
			const quad = (xa: number, za: number, ya: number, yta: number, xb: number, zb: number, yb: number, ytb: number, ua: number, ub: number) =>
				B.chain.face([[xa, ya, za], [xb, yb, zb], [xb + ox, ytb, zb + oz], [xa + ox, yta, za + oz]], [-uz, 0, ux], [[ua, 0], [ub, 0], [ub, H * 6], [ua, H * 6]], [1, 1, 1]);
			quad(x0, z0, y0 + 0.04, yt0, mx, mz, (y0 + y1) / 2 + 0.04, tm, 0, 7.5);
			quad(mx, mz, (y0 + y1) / 2 + 0.04, tm, x1, z1, y1 + 0.04, yt1, 7.5, 15);
			if (!lean) box(B.plain, new Frame(mx, (yt0 + yt1) / 2, mz, ry), -1.25, -0.02 - sag, -0.02, 1.25, 0.02 - sag, 0.02, steel, '');
			this.ctx.phys.box(mx, (y0 + y1) / 2 + H / 2, mz, 1.25, H / 2, 0.05, ry);
			this.colliders++;
			this.sp.addRect(mx, mz, 1.3, 0.25, ry);
			this.count('chainPanels');
		}
	}

	/** A couple of porch things beside the front steps (outside the porch / path keep-out). */
	private porchClutter(b: Building, rnd: () => number): void
	{
		const keep = houseKeepOut(b);
		const hw = b.w / 2, hd = b.d / 2;
		const doorU = Math.max(0.15 + 1.6, b.w * 0.3), dx = -hw + doorU, pw = Math.min(b.w * 0.45, 4.2);
		const n = 1 + Math.floor(rnd() * 3);
		for (let i = 0; i < n; i++)
		{
			const side = rnd() < 0.5 ? -1 : 1;
			const lx = dx + side * (pw / 2 + 0.6 + 0.45 + rnd() * 1.4), lz = hd + 0.5 + rnd() * 1.6;
			if (Math.abs(lx) > hw + 0.6) continue;
			const p = local(b, lx, lz);
			if (!this.sp.free(p[0], p[1], 0.4, 1.0, 0.1) || inKeepOut(b, keep, p[0], p[1], 0.35)) continue;
			const y = this.ctx.data.heightAt(p[0], p[1]) - 0.02, ry = b.rot + (rnd() - 0.5) * 1.2;
			const f = new Frame(p[0], y, p[1], ry), P = this.bucket(p[0], p[1]).plain;
			const kind = Math.floor(rnd() * 5);
			if (kind === 0)
			{
				// white plastic chair, grubby
				const c = [0.82, 0.8, 0.74];
				box(P, f, -0.24, 0.42, -0.24, 0.24, 0.46, 0.22, c, '');
				box(P, f, -0.24, 0.46, -0.26, 0.24, 0.9, -0.22, c, '');
				for (const lx2 of [-0.22, 0.18]) for (const lz2 of [-0.22, 0.18]) box(P, f, lx2, 0, lz2, lx2 + 0.04, 0.42, lz2 + 0.04, c, 'tb');
			}
			else if (kind === 1) { box(P, f, -0.32, 0, -0.2, 0.32, 0.38, 0.2, [0.15, 0.35, 0.65], 'b'); box(P, f, -0.33, 0.38, -0.21, 0.33, 0.43, 0.21, [0.9, 0.9, 0.88], 'b'); }   // cooler
			else if (kind === 2) { cyl(P, f, 0, 0, 0, 0.36, 0.13, 0.15, 7, [0.85, 0.5, 0.12]); cyl(P, f, 0.4, 0, 0.1, 0.36, 0.13, 0.15, 7, [0.9, 0.9, 0.88]); }     // buckets
			else if (kind === 3) { box(P, f, -0.25, 0, -0.2, 0.25, 0.3, 0.2, [0.15, 0.3, 0.6], 'b'); box(P, f, -0.22, 0.3, -0.18, 0.28, 0.6, 0.2, [0.7, 0.15, 0.12], 'b'); }  // milk crates
			else
			{
				// rusty kettle grill
				cyl(P, f, 0, 0.55, 0, 0.3, 0.2, 0.28, 8, [0.12, 0.12, 0.12], true);
				for (let k = 0; k < 3; k++) { const a = k * 2.09; box(P, f, Math.cos(a) * 0.2 - 0.015, 0, Math.sin(a) * 0.2 - 0.015, Math.cos(a) * 0.2 + 0.015, 0.6, Math.sin(a) * 0.2 + 0.015, [0.35, 0.2, 0.1], 'tb'); }
			}
			this.sp.addCircle(p[0], p[1], 0.4);
			this.count('porchClutter');
		}
	}

	// ------------------------------------------------------------------------------ passes

	public houses(): void
	{
		const bs = this.ctx.data.buildings;
		for (let i = 0; i < bs.length; i++)
		{
			const b = bs[i];
			if (b.district !== 'hood' || b.custom || (b.kind !== 'house' && b.kind !== 'apartment')) continue;
			const rnd = seeded(1337 + Math.round(b.x * 7.31) * 131 + Math.round(b.z * 3.17) * 17 + 99991);
			const hw = b.w / 2, hd = b.d / 2;
			if (b.kind === 'house')
			{
				if (rnd() < this.chance(0.55)) this.porchClutter(b, rnd);
				// torn chain-link along one side yard (wood fences from RealismHoodDetails win where they already stand)
				if (b.w < 20 && rnd() < this.chance(0.3)) { const sd = rnd() < 0.5 ? -1 : 1; this.chainRun(local(b, sd * (hw + 1.6), -hd - 2.4), local(b, sd * (hw + 1.6), hd + 3.4), rnd); }
				// hoop beside the driveway (driveway keep-out: x hw-3.8 .. hw-0.1), board leaning over it
				if (b.w >= 12.5 && rnd() < this.chance(0.3))
				{
					const p = local(b, hw - 4.25, hd + 1.4);
					if (this.sp.free(p[0], p[1], 0.25, 2.0, 0.3)) this.hoop(p[0], p[1], b.rot, 0.9, rnd);
				}
				// burnt car in the yard or on the kerb strip
				if (rnd() < this.chance(0.12))
				{
					for (let t = 0; t < 6; t++)
					{
						const lx = (rnd() - 0.5) * (b.w + 4), lz = hd + 5 + rnd() * 6, ry = b.rot + Math.PI / 2 + (rnd() - 0.5) * 0.5;
						const p = local(b, lx, lz);
						if (!this.sp.free(p[0], p[1], 1.3, 0, 0.5) || !this.offRoad(p[0], p[1], 1.0, 2.3, ry, 0.6) || inKeepOut(b, houseKeepOut(b), p[0], p[1], 1.4) || !this.footClear(p[0], p[1], 1.0, 2.3, ry)) continue;
						this.burntCar(p[0], p[1], ry, rnd);
						break;
					}
				}
			}
			else
			{
				// projects: an overflowing dumpster at the side, a torn fence along the back lot line
				if (rnd() < this.chance(0.85))
					for (let t = 0; t < 6; t++)
					{
						const side = rnd() < 0.5 ? -1 : 1;
						const p = local(b, side * (hw + 2.2), (rnd() - 0.5) * b.d * 0.7), ry = b.rot + Math.PI / 2;
						if (!this.sp.free(p[0], p[1], 0.9, 0, 0.4) || !this.offRoad(p[0], p[1], 1.0, 0.7, ry, 1.0) || !this.footClear(p[0], p[1], 1.0, 0.7, ry)) continue;
						this.dumpster(p[0], p[1], ry, rnd);
						break;
					}
				if (rnd() < this.chance(0.7)) this.chainRun(local(b, -hw - 2, -hd - 3.2), local(b, hw + 2, -hd - 3.2), rnd);
				if (rnd() < this.chance(0.3))
					for (let t = 0; t < 6; t++)
					{
						const p = local(b, (rnd() - 0.5) * b.w, hd + 6 + rnd() * 4), ry = b.rot + (rnd() - 0.5) * 0.6;
						if (!this.sp.free(p[0], p[1], 1.3, 0, 0.5) || !this.offRoad(p[0], p[1], 1.0, 2.3, ry, 0.6) || !this.footClear(p[0], p[1], 1.0, 2.3, ry)) continue;
						this.burntCar(p[0], p[1], ry, rnd);
						break;
					}
			}
			// litter in the yard
			const nl = Math.floor(rnd() * 3 * this.density);
			for (let k = 0; k < nl; k++)
			{
				const p = local(b, (rnd() - 0.5) * (b.w + 3), rnd() < 0.6 ? hd + 1 + rnd() * 5 : -hd - 1 - rnd() * 3);
				if (this.ctx.data.roadClearance(p[0], p[1]) < 0.9 || this.sp.buildingAt(p[0], p[1], 0.9)) continue;
				this.decal(p[0], p[1], 1.0 + rnd() * 0.8, rnd() * 6.28, [3, 5, 6, 7][Math.floor(rnd() * 4)]);
			}
		}
	}

	public streets(): void
	{
		const roads = this.ctx.data.roads;
		for (let r = 0; r < roads.length; r++)
		{
			const road = roads[r];
			if (road.kind !== 'street' && road.kind !== 'avenue') continue;
			const pts = road.pts, len = pts[pts.length - 1].s;
			const rnd = seeded(4241 + r * 977);
			let lastBox = -1e9;
			for (let s = 3; s < len - 3; s += 5)
			{
				const q = roadAt(road, s);
				if (!this.hoodAt(q.x, q.z)) continue;
				for (let side = -1; side <= 1; side += 2)
				{
					// sidewalk wear in the strip just off the asphalt
					if (rnd() < this.chance(0.55))
					{
						const off = road.width / 2 + 0.9 + rnd() * 1.2, size = 1.0 + rnd() * 1.1;
						const x = q.x + q.nx * off * side, z = q.z + q.nz * off * side, ry = yawX(q.tx, q.tz) + (rnd() < 0.5 ? 0 : Math.PI / 2);
						if (this.offRoad(x, z, size / 2, size / 2, ry, 0.15) && !this.sp.buildingAt(x, z, size * 0.5))
							this.decal(x, z, size, ry, [0, 0, 1, 2, 3, 4, 5, 6][Math.floor(rnd() * 8)]);
					}
				}
				// a tagged utility cabinet every so often at the back of the sidewalk
				if (s - lastBox > 70 && rnd() < this.chance(0.18))
				{
					const side = rnd() < 0.5 ? -1 : 1, off = road.width / 2 + 2.4;
					const x = q.x + q.nx * off * side, z = q.z + q.nz * off * side, ry = yawX(q.tx, q.tz) + (side > 0 ? Math.PI : 0);
					if (this.sp.free(x, z, 0.6, 1.6, 0.4) && this.offRoad(x, z, 0.5, 0.3, ry, 1.6)) { this.cabinet(x, z, ry, rnd); lastBox = s; }
				}
				// overflowing dumpster at the back of the sidewalk
				if (rnd() < this.chance(0.03))
				{
					const side = rnd() < 0.5 ? -1 : 1, off = road.width / 2 + 2.6;
					const x = q.x + q.nx * off * side, z = q.z + q.nz * off * side, ry = yawX(q.tx, q.tz) + (side > 0 ? Math.PI : 0);
					if (this.sp.free(x, z, 0.9, 0, 0.5) && this.offRoad(x, z, 1.6, 0.7, ry, 1.2) && this.footClear(x, z, 1.6, 0.7, ry)) this.dumpster(x, z, ry, rnd);
				}
				// burnt car parked on the kerb strip, nose along the road
				if (rnd() < this.chance(0.012))
				{
					const side = rnd() < 0.5 ? -1 : 1, off = road.width / 2 + 2.2;
					const x = q.x + q.nx * off * side, z = q.z + q.nz * off * side, ry = yawX(q.tx, q.tz) + Math.PI / 2;
					if (this.sp.free(x, z, 1.3, 0, 0.5) && this.offRoad(x, z, 1.0, 2.3, ry, 0.3) && this.footClear(x, z, 1.0, 2.3, ry)) this.burntCar(x, z, ry, rnd);
				}
			}
		}
	}

	public finish(): void
	{
		const ctx = this.ctx;
		const mats: [keyof Bucket, THREE.Material, boolean][] = [
			['plain', ctx.mats.plain, true], ['graf', ctx.mats.graffiti, false], ['ground', groundMaterial(ctx), false], ['chain', chainMaterial(ctx), false],
		];
		for (let i = 0; i < this.keys.length; i++)
		{
			const bk = this.buckets[this.keys[i]];
			let ct = 0, cm = 0;
			for (let m = 0; m < mats.length; m++)
			{
				const acc = bk[mats[m][0]];
				if (acc.empty) continue;
				const geom = acc.toGeometry();
				geom.computeBoundingSphere();
				const mesh = new THREE.Mesh(geom, mats[m][1]);
				mesh.castShadow = mats[m][2];
				mesh.receiveShadow = true;
				mesh.matrixAutoUpdate = false;
				mesh.updateMatrix();
				mesh.userData.realismAsset = 'hoodClutter';
				ctx.world.graphicsWorld.add(mesh);
				ctx.cull.add(mesh, 'detail', geom.boundingSphere.center, geom.boundingSphere.radius);
				const t = geom.index ? geom.index.count / 3 : geom.attributes.position.count / 3;
				ct += t; cm++;
			}
			this.tris += ct; this.meshes += cm;
			this.worstChunkTris = Math.max(this.worstChunkTris, ct);
			this.worstChunkMeshes = Math.max(this.worstChunkMeshes, cm);
		}
	}
}

function mul(c: number[], k: number): number[] { return [c[0] * k, c[1] * k, c[2] * k]; }

/** Second neighbourhood dressing pass. Call from buildHoodDetails (shares its ScatterSpace), before ctx.phys.commit(). */
export function buildHoodClutter(ctx: RealismCtx, sp: ScatterSpace): { [k: string]: number }
{
	const city: any = ctx.cfg.city;
	if (!city || city.hoodClutter === false || !ctx.data.hoods || ctx.data.hoods.length === 0) return {};
	const density = Math.max(0, Math.min(2, city.hoodClutterDensity === undefined ? 1 : +city.hoodClutterDensity));
	const c = new Clutter(ctx, sp, density);
	c.houses();
	c.streets();
	c.finish();
	(ctx as any).__hoodClutterSpots = c.spots;
	const out: { [k: string]: number } = Object.assign({}, c.counts, { colliders: c.colliders, meshes: c.meshes, triangles: c.tris, worstChunkTriangles: c.worstChunkTris, worstChunkDrawCalls: c.worstChunkMeshes });
	console.log('[Realism] Neighbourhood clutter', out);
	return out;
}
