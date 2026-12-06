/*
 * RealismBorder.ts  [v56]
 * -----------------------
 * Closes the original county off from the new west / north outer lands while they are still in development.
 *
 *  - Two invisible static walls (CANNON boxes) on the county edge: x = -HALF (west, z -HALF .. HALF) and
 *    z = -HALF (north, x -HALF .. HALF). Tall enough to stop cars, people and helicopters.
 *  - "ROAD CLOSED / UNDER CONSTRUCTION" barricades (striped boards, legs, sign) across every road that leaves the
 *    county (Route 9, Pacific Coast Highway, Lakeview Road), about 10 m inside the edge. One merged mesh with one
 *    canvas texture per barricade (3 draw calls in total), each with its own collider.
 *  - Safety clamp each frame: if the player (on foot or in any vehicle / aircraft) still ends up past the edge
 *    (tunnelling at speed, teleports), they are put back inside and told the area is closed.
 *
 * Config: realism-config.js -> outerLands: { locked: true }   (set false to open the outer lands again)
 * API: (world as any).realismBorder = { locked, setLocked(on), stats }
 * No per-frame allocations.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import { HALF } from './RealismMapData';
import { realismToast } from './RealismNeeds';

const WALL_T = 4;          // wall thickness (m)
const WALL_H = 900;        // wall height (m): from -300 to 600
const BARRIER_IN = 10;     // barricade distance inside the edge (m)
const PUSH_IN = 3;         // where the clamp puts you back (m inside the edge)
const TOAST_TEXT = 'Area closed: the outer lands are still under construction';

export function outerLandsLocked(ctx: RealismCtx): boolean
{
	try
	{
		const c: any = ctx.cfg as any;
		if (c && c.outerLands && c.outerLands.locked === false) return false;
		const g: any = (typeof window !== 'undefined') ? (window as any).REALISM_CONFIG : null;
		if (g && g.outerLands && g.outerLands.locked === false) return false;
	}
	catch (e) { /* default locked */ }
	return true;
}

let sharedTex: THREE.Texture = null;
function barrierTexture(): THREE.Texture
{
	if (sharedTex) return sharedTex;
	if (typeof document === 'undefined') { sharedTex = new THREE.Texture(); return sharedTex; }
	const cv = document.createElement('canvas');
	cv.width = 512; cv.height = 256;
	const g = cv.getContext('2d');
	// top half: the sign
	g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 512, 128);
	g.strokeStyle = '#c0120c'; g.lineWidth = 10; g.strokeRect(6, 6, 500, 116);
	g.fillStyle = '#c0120c'; g.font = 'bold 52px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
	g.fillText('ROAD CLOSED', 256, 52);
	g.fillStyle = '#111'; g.font = 'bold 26px Arial, sans-serif';
	g.fillText('UNDER CONSTRUCTION', 256, 98);
	// bottom half: orange / white stripes (u 0 .. 0.875) and dark grey for posts (u 0.875 .. 1)
	g.fillStyle = '#ffffff'; g.fillRect(0, 128, 448, 128);
	g.fillStyle = '#ff6a00';
	for (let i = -4; i < 16; i++)
	{
		g.beginPath();
		g.moveTo(i * 56, 256); g.lineTo(i * 56 + 28, 256); g.lineTo(i * 56 + 28 + 128, 128); g.lineTo(i * 56 + 128, 128);
		g.closePath(); g.fill();
	}
	g.fillStyle = '#3a3c40'; g.fillRect(448, 128, 64, 128);
	const t = new THREE.CanvasTexture(cv);
	t.anisotropy = 2;
	sharedTex = t;
	return t;
}

// uv rects in the atlas (v = 1 is the top of the canvas)
const UV_SIGN = [0.01, 0.51, 0.99, 0.99];
const UV_STRIPE = [0.0, 0.0, 0.87, 0.5];
const UV_POST = [0.9, 0.05, 0.98, 0.45];

/** Collects boxes into one indexed BufferGeometry. */
class BoxMerger
{
	public pos: number[] = [];
	public nor: number[] = [];
	public uv: number[] = [];
	public idx: number[] = [];
	private m = new THREE.Matrix4();
	private nm = new THREE.Matrix3();
	private v = new THREE.Vector3();

	public add(w: number, h: number, d: number, basis: THREE.Matrix4, lx: number, ly: number, lz: number, rect: number[]): void
	{
		const g: any = new THREE.BoxBufferGeometry(w, h, d);
		this.m.makeTranslation(lx, ly, lz).premultiply(basis);
		this.nm.getNormalMatrix(this.m);
		const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index;
		const base = this.pos.length / 3;
		for (let i = 0; i < P.count; i++)
		{
			this.v.set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(this.m);
			this.pos.push(this.v.x, this.v.y, this.v.z);
			this.v.set(N.getX(i), N.getY(i), N.getZ(i)).applyMatrix3(this.nm).normalize();
			this.nor.push(this.v.x, this.v.y, this.v.z);
			this.uv.push(rect[0] + U.getX(i) * (rect[2] - rect[0]), rect[1] + U.getY(i) * (rect[3] - rect[1]));
		}
		for (let i = 0; i < I.count; i++) this.idx.push(base + I.getX(i));
		g.dispose();
	}

	public build(): THREE.BufferGeometry
	{
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
		g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
		g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
		g.setIndex(this.idx);
		g.computeBoundingSphere();
		return g;
	}
}

export class RealismBorder implements IUpdatable
{
	public updateOrder: number = 4.9;
	public locked = true;
	public stats = { walls: 0, barriers: 0, clamps: 0 };
	private ctx: RealismCtx;
	private world: any;
	private bodies: CANNON.Body[] = [];
	private meshes: THREE.Object3D[] = [];
	private toastT = 0;
	private nearT = 0;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world as any;
		this.buildWalls();
		try { this.buildBarriers(); } catch (e) { console.warn('[Realism] border barricades failed', e); }
		this.setLocked(outerLandsLocked(ctx));
		const self = this;
		this.world.realismBorder = {
			get locked(): boolean { return self.locked; },
			setLocked(on: boolean): void { self.setLocked(on !== false); },
			get stats(): any { return self.stats; },
		};
	}

	private staticBox(hx: number, hy: number, hz: number, x: number, y: number, z: number, yaw: number): CANNON.Body
	{
		const b = new CANNON.Body({ mass: 0 });
		b.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)));
		b.position.set(x, y, z);
		if (yaw !== 0) b.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
		(b as any).realismBorder = true;
		this.bodies.push(b);
		return b;
	}

	private buildWalls(): void
	{
		const cy = WALL_H / 2 - 300, hh = WALL_H / 2;
		// west: x = -HALF, from z = -HALF - WALL_T to HALF + 64
		this.staticBox(WALL_T / 2, hh, HALF + 40, -HALF - WALL_T / 2, cy, 20, 0);
		// north: z = -HALF, from x = -HALF - WALL_T to HALF + 64
		this.staticBox(HALF + 40, hh, WALL_T / 2, 20, cy, -HALF - WALL_T / 2, 0);
		this.stats.walls = 2;
	}

	private buildBarriers(): void
	{
		const ol: any = this.world.realismOuterLands;
		if (!ol || !ol.roadPts) return;
		const mat = new THREE.MeshLambertMaterial({ map: barrierTexture() });
		const data: any = this.ctx.data;
		const out = (x: number, z: number) => x < -HALF || z < -HALF;
		for (let r = 0; r < ol.roadPts.length; r++)
		{
			const R = ol.roadPts[r];
			const X: number[] = R.x, Z: number[] = R.z, Y: number[] = R.y || [];
			if (!X || X.length < 2 || out(X[0], Z[0])) continue;   // only roads that start inside the county
			// first segment that leaves the county
			let cross = -1, ct = 0;
			for (let i = 0; i + 1 < X.length; i++)
			{
				if (out(X[i + 1], Z[i + 1]))
				{
					cross = i;
					const tx = (X[i + 1] < -HALF && X[i] !== X[i + 1]) ? (-HALF - X[i]) / (X[i + 1] - X[i]) : 1;
					const tz = (Z[i + 1] < -HALF && Z[i] !== Z[i + 1]) ? (-HALF - Z[i]) / (Z[i + 1] - Z[i]) : 1;
					ct = Math.max(0, Math.min(1, Math.min(tx, tz)));
					break;
				}
			}
			if (cross < 0) continue;
			// walk back BARRIER_IN metres from the crossing point
			let i = cross;
			let px = X[i] + (X[i + 1] - X[i]) * ct, pz = Z[i] + (Z[i + 1] - Z[i]) * ct;
			let back = BARRIER_IN;
			let bx = px, bz = pz, by = NaN;
			while (true)
			{
				const dx = px - X[i], dz = pz - Z[i];
				const L = Math.sqrt(dx * dx + dz * dz);
				if (L >= back || i === 0)
				{
					const f = L > 1e-6 ? Math.max(0, (L - back) / L) : 0;
					bx = X[i] + dx * f; bz = Z[i] + dz * f;
					if (Y.length > i + 1) { const sl = Math.sqrt((X[i + 1] - X[i]) ** 2 + (Z[i + 1] - Z[i]) ** 2) || 1; const ts = Math.sqrt((bx - X[i]) ** 2 + (bz - Z[i]) ** 2) / sl; by = Y[i] + (Y[i + 1] - Y[i]) * ts; }
					break;
				}
				back -= L; px = X[i]; pz = Z[i]; i--;
			}
			const gy = data && typeof data.heightAt === 'function' ? data.heightAt(bx, bz) : 0;
			const y0 = isFinite(by) ? Math.max(by, gy) : gy;
			// direction along the road, outward
			let dx = X[cross + 1] - X[cross], dz = Z[cross + 1] - Z[cross];
			const dl = Math.sqrt(dx * dx + dz * dz) || 1; dx /= dl; dz /= dl;
			this.placeBarrier(bx, y0, bz, dx, dz, Number(R.width) || 8, mat);
		}
	}

	/** Barricade across a road of width w at (x, y, z), road direction (dx, dz). */
	private placeBarrier(x: number, y: number, z: number, dx: number, dz: number, w: number, mat: THREE.Material): void
	{
		// basis: local x across the road (p), y up, local z along the road (d); p x up = d
		const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3(dz, 0, -dx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, 0, dz));
		basis.setPosition(new THREE.Vector3(x, y, z));
		const M = new BoxMerger();
		const span = w + 3;
		const n = Math.max(2, Math.ceil(span / 4.2));
		const bw = span / n;
		for (let k = 0; k < n; k++)
		{
			const cx = -span / 2 + bw * (k + 0.5);
			const stag = (k % 2) * 0.9;   // staggered rows
			M.add(bw - 0.25, 0.32, 0.06, basis, cx, 1.05, stag, UV_STRIPE);
			M.add(bw - 0.25, 0.32, 0.06, basis, cx, 0.55, stag, UV_STRIPE);
			M.add(0.08, 1.25, 0.08, basis, cx - bw / 2 + 0.25, 0.62, stag, UV_POST);
			M.add(0.08, 1.25, 0.08, basis, cx + bw / 2 - 0.25, 0.62, stag, UV_POST);
			M.add(0.5, 0.06, 0.5, basis, cx - bw / 2 + 0.25, 0.03, stag, UV_POST);
			M.add(0.5, 0.06, 0.5, basis, cx + bw / 2 - 0.25, 0.03, stag, UV_POST);
		}
		// sign in the middle, slightly in front (towards the county), on two posts
		M.add(3.4, 1.5, 0.06, basis, 0, 2.35, -0.6, UV_SIGN);
		M.add(0.1, 3.1, 0.1, basis, -1.3, 1.55, -0.55, UV_POST);
		M.add(0.1, 3.1, 0.1, basis, 1.3, 1.55, -0.55, UV_POST);
		const mesh = new THREE.Mesh(M.build(), mat);
		mesh.castShadow = false; mesh.receiveShadow = true;
		mesh.name = 'realismBorderBarrier';
		mesh.matrixAutoUpdate = false; mesh.updateMatrix();
		this.meshes.push(mesh);
		// collider across the road
		this.staticBox(span / 2, 1.5, 0.8, x + dx * 0.45, y + 1.2, z + dz * 0.45, Math.atan2(dx, dz));
		this.stats.barriers++;
	}

	public setLocked(on: boolean): void
	{
		this.locked = on;
		const pw = this.world.physicsWorld, gw = this.world.graphicsWorld;
		for (let i = 0; i < this.bodies.length; i++)
		{
			const b = this.bodies[i];
			const inWorld = pw.bodies.indexOf(b) >= 0;
			if (on && !inWorld) pw.addBody(b);
			else if (!on && inWorld) pw.remove(b);
		}
		for (let i = 0; i < this.meshes.length; i++)
		{
			const m = this.meshes[i];
			if (on && !m.parent && gw) gw.add(m);
			else if (!on && m.parent) m.parent.remove(m);
		}
	}

	/** Puts a body back inside the county. Returns true when it moved it. */
	private clampBody(b: any): boolean
	{
		if (!b || !b.position) return false;
		let moved = false;
		const lim = -HALF - 0.5, to = -HALF + PUSH_IN;
		if (b.position.x < lim) { b.position.x = to; if (b.velocity && b.velocity.x < 0) b.velocity.x = 0; moved = true; }
		if (b.position.z < lim) { b.position.z = to; if (b.velocity && b.velocity.z < 0) b.velocity.z = 0; moved = true; }
		if (moved)
		{
			if (b.previousPosition) b.previousPosition.copy(b.position);
			if (b.interpolatedPosition) b.interpolatedPosition.copy(b.position);
		}
		return moved;
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		if (!this.locked) return;
		const w = this.world;
		const dt = Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));
		if (this.toastT > 0) this.toastT -= dt;
		const r: any = w.inputManager && w.inputManager.inputReceiver;
		if (!r) return;
		let ch: any = null, veh: any = null;
		if (r.characterCapsule !== undefined)
		{
			ch = r;
			veh = r.controlledObject || (r.occupyingSeat && r.occupyingSeat.vehicle) || null;
		}
		else if (r.collision && r.seats) veh = r;
		else return;   // free camera etc.
		let moved = false;
		if (veh && veh.collision) moved = this.clampBody(veh.collision) || moved;
		if (ch && !veh)
		{
			const p = (ch as any).physicsEnabled !== false ? ch.characterCapsule.body.position : ch.position;
			if (p.x < -HALF - 0.5 || p.z < -HALF - 0.5)
			{
				const nx = p.x < -HALF - 0.5 ? -HALF + PUSH_IN : p.x, nz = p.z < -HALF - 0.5 ? -HALF + PUSH_IN : p.z;
				const gy = this.ctx.data.heightAt(nx, nz);
				ch.setPosition(nx, Math.max(p.y, gy + 1), nz);
				if (typeof ch.resetVelocity === 'function') ch.resetVelocity();
				moved = true;
			}
		}
		if (moved) { this.stats.clamps++; this.say(); return; }
		// friendly heads-up when you walk / drive right up to the edge
		const pos = veh && veh.collision ? veh.collision.position : (ch ? ch.position : null);
		if (pos && (pos.x < -HALF + 6 || pos.z < -HALF + 6))
		{
			this.nearT += dt;
			if (this.nearT > 0.4) this.say();
		}
		else this.nearT = 0;
	}

	private say(): void
	{
		if (this.toastT > 0) return;
		this.toastT = 6;
		realismToast(TOAST_TEXT, 3200);
	}
}

/** Builds the border (after the outer lands, so the barricades can follow their roads). */
export function buildBorder(ctx: RealismCtx): RealismBorder
{
	const b = new RealismBorder(ctx);
	ctx.world.registerUpdatable(b);
	return b;
}
