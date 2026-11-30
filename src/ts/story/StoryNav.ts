/*
 * StoryNav.ts  [U]
 * ----------------
 * Collision and walking for the handful of story actors (followers, people walking to a point).
 *
 * Static colliders: every static CANNON body's Box shapes (map chunks, buildings, interior sets, props) are read
 * into a flat OBB table around the actors: centre, half extents, yaw and a vertical range. It is rebuilt only when
 * the actors move far from the cached area, the physics world's static body count changes, or a set is built / removed
 * (invalidate()). Trimesh / heightfield colliders are covered by an occasional physics ray probe and the floor snap.
 *
 * Per actor per frame (no allocations):
 *  - steer: the straight direction to the goal, else the first free one of +-30 / 60 / 90 / 120 deg (preferring the
 *    side that last worked), then push out of every overlapping box and the player = slide along walls
 *  - stuck (no progress for stuckSec): A* on a 0.5 m occupancy grid (64 x 64, cached per area + version) around the
 *    actor and the goal, string-pulled into waypoints; if that fails too, the actor is moved next to the goal where
 *    the camera can't see it
 *  - floor: highest box top under the feet (within a step), else the terrain, else a physics ray down
 *
 * Followers keep 1.5..2.5 m from the player, step out of door openings, and use the set's door when the player
 * goes in or out of an interior set.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';

const MAX_BOX = 6000;
const GRID = 64;
const CELL = 0.5;
const NEAR_MAX = 256;

export interface NavAgent
{
	x: number; y: number; z: number;
	radius: number;
	stuckT: number; bestD: number; side: number;
	path: Float32Array; pathN: number; pathI: number;
	near: Int32Array; nearN: number; nearX: number; nearZ: number; nearT: number;
	floorT: number; floorY: number;
	gx: number; gz: number;          // final goal of the current path
}

export function makeAgent(radius?: number): NavAgent
{
	return { x: 0, y: 0, z: 0, radius: radius || 0.3, stuckT: 0, bestD: 1e9, side: 1, path: new Float32Array(128), pathN: 0, pathI: 0,
		near: new Int32Array(NEAR_MAX), nearN: 0, nearX: 1e9, nearZ: 1e9, nearT: 0, floorT: 0, floorY: NaN, gx: 0, gz: 0 };
}

export class StoryNav
{
	public world: any;
	public heightOf: (x: number, z: number) => number;
	/** OBBs: cx, cz, hx, hz, cos, sin, minY, maxY (8 floats each). */
	public box = new Float32Array(MAX_BOX * 8);
	public count = 0;
	public version = 0;
	public cx = 1e9; public cz = 1e9; public range = 70;
	public stuckSec = 3;
	public stats = { rebuilds: 0, paths: 0, pathFails: 0, rescues: 0, lastMs: 0, maxMs: 0, boxes: 0 };
	/** Player as a moving obstacle (set each frame by the director). */
	public px = 1e9; public py = 0; public pz = 1e9; public pr = 0.35;
	/** Door points (x, y, z) followers keep clear of. */
	public doors: number[] = [];
	private bodyCount = -1;
	private dirty = true;
	private occ = new Uint8Array(GRID * GRID);
	private occOx = 1e9; private occOz = 1e9; private occY = 1e9; private occVer = -1;
	private gScore = new Float32Array(GRID * GRID);
	private parent = new Int32Array(GRID * GRID);
	private heap = new Int32Array(GRID * GRID * 4);
	private heapF = new Float32Array(GRID * GRID * 4);
	private closed = new Uint8Array(GRID * GRID);
	private tmpPath = new Float32Array(GRID * GRID * 2);
	private ray: any = null; private rayRes: any = null; private rayFrom: any = null; private rayTo: any = null;

	constructor(world: any, heightOf: (x: number, z: number) => number)
	{
		this.world = world;
		this.heightOf = heightOf;
	}

	/** Static geometry changed (a set / prop built or removed). */
	public invalidate(): void { this.dirty = true; this.version++; }

	/** Adds one oriented box (used for colliders without a physics body, and by the tests). */
	public addBox(cx: number, cz: number, hx: number, hz: number, yaw: number, minY: number, maxY: number): void
	{
		if (this.count >= MAX_BOX) return;
		const o = this.count * 8, b = this.box;
		b[o] = cx; b[o + 1] = cz; b[o + 2] = hx; b[o + 3] = hz; b[o + 4] = Math.cos(yaw); b[o + 5] = Math.sin(yaw); b[o + 6] = minY; b[o + 7] = maxY;
		this.count++;
	}

	/** Makes sure the OBB table covers (x, z). */
	public ensure(x: number, z: number): void
	{
		const pw = this.world ? this.world.physicsWorld : null;
		const n = pw && pw.bodies ? pw.bodies.length : 0;
		const far = Math.abs(x - this.cx) > this.range * 0.45 || Math.abs(z - this.cz) > this.range * 0.45;
		if (!this.dirty && !far && n === this.bodyCount) return;
		this.rebuild(x, z);
	}

	private q = new THREE.Quaternion();
	private v = new THREE.Vector3();
	private q2 = new THREE.Quaternion();

	public rebuild(x: number, z: number): void
	{
		const t0 = now();
		this.cx = x; this.cz = z;
		this.dirty = false;
		this.version++;
		this.count = 0;
		const pw = this.world ? this.world.physicsWorld : null;
		const bodies: any[] = pw && pw.bodies ? pw.bodies : [];
		this.bodyCount = bodies.length;
		const R = this.range;
		for (let i = 0; i < bodies.length; i++)
		{
			const bd = bodies[i];
			if (!bd || bd.mass > 0 || bd.type === 1 && bd.mass > 0) continue;   // static only
			if (bd.collisionResponse === false) continue;
			if (bd.aabbNeedsUpdate && typeof bd.updateAABB === 'function') { try { bd.updateAABB(); } catch (e) { /* ignore */ } }
			const ab = bd.aabb;
			if (ab && ab.lowerBound && (ab.upperBound.x < x - R || ab.lowerBound.x > x + R || ab.upperBound.z < z - R || ab.lowerBound.z > z + R)) continue;
			const shapes: any[] = bd.shapes || [];
			for (let k = 0; k < shapes.length; k++)
			{
				const sh = shapes[k];
				if (!sh || !sh.halfExtents || sh.collisionResponse === false) continue;   // Box shapes only
				const off = bd.shapeOffsets ? bd.shapeOffsets[k] : null, so = bd.shapeOrientations ? bd.shapeOrientations[k] : null;
				const bq = bd.quaternion;
				this.q.set(bq.x, bq.y, bq.z, bq.w);
				this.v.set(off ? off.x : 0, off ? off.y : 0, off ? off.z : 0).applyQuaternion(this.q);
				const wx = bd.position.x + this.v.x, wy = bd.position.y + this.v.y, wz = bd.position.z + this.v.z;
				if (Math.abs(wx - x) > R + 30 || Math.abs(wz - z) > R + 30) continue;
				if (so) this.q.multiply(this.q2.set(so.x, so.y, so.z, so.w));
				const he = sh.halfExtents;
				// local axes in world: X, Y, Z columns of the rotation
				this.v.set(1, 0, 0).applyQuaternion(this.q); const ax = this.v.x, ay = this.v.y, az = this.v.z;
				this.v.set(0, 1, 0).applyQuaternion(this.q); const bx = this.v.x, by = this.v.y, bz = this.v.z;
				this.v.set(0, 0, 1).applyQuaternion(this.q); const cx = this.v.x, cy = this.v.y, cz = this.v.z;
				const ey = Math.abs(ay) * he.x + Math.abs(by) * he.y + Math.abs(cy) * he.z;
				if (Math.abs(by) > 0.97)
				{
					// upright: an exact OBB in xz (yaw from the box's X axis)
					this.addBox(wx, wz, he.x, he.z, Math.atan2(-az, ax), wy - ey, wy + ey);
				}
				else
				{
					// tilted (ramps, roofs): its xz bounding rectangle
					const ex = Math.abs(ax) * he.x + Math.abs(bx) * he.y + Math.abs(cx) * he.z;
					const ez = Math.abs(az) * he.x + Math.abs(bz) * he.y + Math.abs(cz) * he.z;
					this.addBox(wx, wz, ex, ez, 0, wy - ey, wy + ey);
				}
			}
		}
		this.stats.rebuilds++;
		this.stats.boxes = this.count;
		const ms = now() - t0; this.stats.lastMs = ms; if (ms > this.stats.maxMs) this.stats.maxMs = ms;
	}

	/** Boxes near (x, z) into the agent's list (refreshed when it moved 2 m or every 0.5 s). */
	public gather(a: NavAgent, dt: number): void
	{
		a.nearT -= dt;
		if (a.nearT > 0 && Math.abs(a.x - a.nearX) < 2 && Math.abs(a.z - a.nearZ) < 2) return;
		a.nearT = 0.5; a.nearX = a.x; a.nearZ = a.z;
		this.ensure(a.x, a.z);
		const b = this.box, r = 6;
		let n = 0;
		for (let i = 0; i < this.count && n < NEAR_MAX; i++)
		{
			const o = i * 8;
			const ext = b[o + 2] + b[o + 3];
			if (Math.abs(b[o] - a.x) > r + ext || Math.abs(b[o + 1] - a.z) > r + ext) continue;
			if (b[o + 7] < a.y - 1 || b[o + 6] > a.y + 2.5) continue;
			a.near[n++] = i;
		}
		a.nearN = n;
	}

	/** True when a circle (x, z, r) at feet height y overlaps a wall-height box (or the player when withPlayer). */
	public blockedAt(a: NavAgent, x: number, z: number, y: number, r: number, withPlayer: boolean): boolean
	{
		const b = this.box;
		for (let k = 0; k < a.nearN; k++)
		{
			const o = a.near[k] * 8;
			if (b[o + 7] < y + 0.42 || b[o + 6] > y + 1.7) continue;   // steps / floors under the knee, ceilings above the head
			const dx = x - b[o], dz = z - b[o + 1];
			const c = b[o + 4], s = b[o + 5];
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			const qx = Math.max(-b[o + 2], Math.min(b[o + 2], lx)), qz = Math.max(-b[o + 3], Math.min(b[o + 3], lz));
			const ex = lx - qx, ez = lz - qz;
			if (ex * ex + ez * ez < r * r) return true;
		}
		if (withPlayer)
		{
			const dx = x - this.px, dz = z - this.pz, rr = r + this.pr;
			if (dx * dx + dz * dz < rr * rr && Math.abs(y - this.py) < 1.6) return true;
		}
		return false;
	}

	/** Same test against the whole table (grid building, tests). */
	public blockedAll(x: number, z: number, y: number, r: number): boolean
	{
		const b = this.box;
		for (let i = 0; i < this.count; i++)
		{
			const o = i * 8;
			if (b[o + 7] < y + 0.42 || b[o + 6] > y + 1.7) continue;
			const ext = b[o + 2] + b[o + 3] + r;
			const dx = x - b[o], dz = z - b[o + 1];
			if (dx > ext || dx < -ext || dz > ext || dz < -ext) continue;
			const c = b[o + 4], s = b[o + 5];
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			const qx = Math.max(-b[o + 2], Math.min(b[o + 2], lx)), qz = Math.max(-b[o + 3], Math.min(b[o + 3], lz));
			const ex = lx - qx, ez = lz - qz;
			if (ex * ex + ez * ez < r * r) return true;
		}
		return false;
	}

	/** Pushes the agent out of overlapping boxes and the player (= sliding along walls). */
	public resolve(a: NavAgent, withPlayer: boolean): void
	{
		const b = this.box, r = a.radius;
		for (let it = 0; it < 3; it++)
		{
			let moved = false;
			for (let k = 0; k < a.nearN; k++)
			{
				const o = a.near[k] * 8;
				if (b[o + 7] < a.y + 0.42 || b[o + 6] > a.y + 1.7) continue;
				const dx = a.x - b[o], dz = a.z - b[o + 1];
				const c = b[o + 4], s = b[o + 5];
				const lx = dx * c - dz * s, lz = dx * s + dz * c;
				const hx = b[o + 2], hz = b[o + 3];
				const qx = Math.max(-hx, Math.min(hx, lx)), qz = Math.max(-hz, Math.min(hz, lz));
				let ex = lx - qx, ez = lz - qz;
				let d2 = ex * ex + ez * ez;
				if (d2 >= r * r) continue;
				let nx: number, nz: number, push: number;
				if (d2 > 1e-10) { const d = Math.sqrt(d2); nx = ex / d; nz = ez / d; push = r - d; }
				else
				{
					// centre inside the box: out through the nearest face
					const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
					if (px < pz) { nx = lx >= 0 ? 1 : -1; nz = 0; push = px + r; } else { nx = 0; nz = lz >= 0 ? 1 : -1; push = pz + r; }
				}
				// back to world (inverse rotation)
				const wx = nx * c + nz * s, wz = -nx * s + nz * c;
				a.x += wx * (push + 0.001); a.z += wz * (push + 0.001);
				moved = true;
			}
			if (withPlayer)
			{
				const dx = a.x - this.px, dz = a.z - this.pz, rr = r + this.pr;
				const d2 = dx * dx + dz * dz;
				if (d2 < rr * rr && d2 > 1e-8 && Math.abs(a.y - this.py) < 1.6) { const d = Math.sqrt(d2); a.x += dx / d * (rr - d); a.z += dz / d * (rr - d); moved = true; }
			}
			if (!moved) break;
		}
	}

	/** Floor height under (x, z) near feet height y: highest box top within a step, else the terrain / a ray. */
	public floorAt(a: NavAgent, x: number, z: number, y: number): number
	{
		const b = this.box;
		let best = -1e9;
		for (let k = 0; k < a.nearN; k++)
		{
			const o = a.near[k] * 8;
			const top = b[o + 7];
			if (top > y + 0.45 || top < y - 1.6) continue;
			const dx = x - b[o], dz = z - b[o + 1];
			const c = b[o + 4], s = b[o + 5];
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			if (Math.abs(lx) <= b[o + 2] && Math.abs(lz) <= b[o + 3] && top > best) best = top;
		}
		const g = this.heightOf ? this.heightOf(x, z) : NaN;
		if (isFinite(g) && g <= y + 0.45 && g > best) best = g;
		if (best > -1e8) return best;
		const r = this.rayDown(x, y + 1.0, z, 3.5);
		if (isFinite(r)) return r;
		return isFinite(g) ? g : y;
	}

	/** Physics ray straight down (Trimesh floors); NaN when nothing is hit. */
	public rayDown(x: number, y: number, z: number, len: number): number
	{
		const pw = this.world ? this.world.physicsWorld : null;
		if (!pw || typeof pw.raycastClosest !== 'function') return NaN;
		try
		{
			const C: any = CANNON;
			if (!this.rayRes)
			{
				if (!C || !C.RaycastResult) return NaN;
				this.rayRes = new C.RaycastResult(); this.rayFrom = new C.Vec3(); this.rayTo = new C.Vec3();
			}
			this.rayFrom.set(x, y, z); this.rayTo.set(x, y - len, z);
			this.rayRes.reset();
			pw.raycastClosest(this.rayFrom, this.rayTo, { skipBackfaces: true, collisionFilterMask: ~2 }, this.rayRes);
			return this.rayRes.hasHit ? this.rayRes.hitPointWorld.y : NaN;
		}
		catch (e) { return NaN; }
	}

	/** Free straight line (sampled every 0.25 m)? */
	public lineFree(a: NavAgent, x0: number, z0: number, x1: number, z1: number, y: number, r: number): boolean
	{
		const dx = x1 - x0, dz = z1 - z0;
		const d = Math.sqrt(dx * dx + dz * dz);
		const n = Math.max(1, Math.ceil(d / 0.25));
		for (let i = 1; i <= n; i++) { const t = i / n; if (this.blockedAll(x0 + dx * t, z0 + dz * t, y, r)) return false; }
		return true;
	}

	/**
	 * A* from the agent to (tx, tz) on the cached occupancy grid; fills a.path. False when there is no way.
	 * The grid (32 x 32 m) is centred between the two; a goal outside it is clamped to its edge.
	 */
	public findPath(a: NavAgent, tx: number, tz: number): boolean
	{
		const t0 = now();
		this.stats.paths++;
		// the grid needs every box around, not only the agent's near list
		this.ensure((a.x + tx) / 2, (a.z + tz) / 2);
		const half = GRID * CELL / 2;
		let ox = Math.round(((a.x + tx) / 2 - half) / CELL) * CELL, oz = Math.round(((a.z + tz) / 2 - half) / CELL) * CELL;
		// keep the agent inside the grid
		ox = Math.min(Math.max(ox, a.x - GRID * CELL + 1), a.x - 1); oz = Math.min(Math.max(oz, a.z - GRID * CELL + 1), a.z - 1);
		const y = a.y;
		if (ox !== this.occOx || oz !== this.occOz || Math.abs(y - this.occY) > 1 || this.occVer !== this.version)
		{
			this.occOx = ox; this.occOz = oz; this.occY = y; this.occVer = this.version;
			const r = a.radius + 0.05;
			for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++)
				this.occ[j * GRID + i] = this.blockedAll(ox + (i + 0.5) * CELL, oz + (j + 0.5) * CELL, y, r) ? 1 : 0;
		}
		const si = clampCell(Math.floor((a.x - ox) / CELL)), sj = clampCell(Math.floor((a.z - oz) / CELL));
		let gi = clampCell(Math.floor((tx - ox) / CELL)), gj = clampCell(Math.floor((tz - oz) / CELL));
		// goal inside an obstacle (a chair, a counter): the nearest free cell
		if (this.occ[gj * GRID + gi])
		{
			let found = false;
			for (let rr = 1; rr < 6 && !found; rr++)
				for (let dj = -rr; dj <= rr && !found; dj++) for (let di = -rr; di <= rr && !found; di++)
				{
					const ii = gi + di, jj = gj + dj;
					if (ii < 0 || jj < 0 || ii >= GRID || jj >= GRID || this.occ[jj * GRID + ii]) continue;
					gi = ii; gj = jj; found = true;
				}
			if (!found) { this.stats.pathFails++; return false; }
		}
		const N = GRID * GRID, start = sj * GRID + si, goal = gj * GRID + gi;
		this.closed.fill(0);
		this.gScore.fill(1e9);
		this.gScore[start] = 0; this.parent[start] = -1;
		this.hn = 0; this.hgi = gi; this.hgj = gj;
		this.hpush(start, this.hEst(start));
		let reached = false, iter = 0;
		while (this.hn > 0 && iter++ < N * 2)
		{
			if (this.hn >= this.heap.length - 8) break;
			const cur = this.hpop();
			if (this.closed[cur]) continue;
			this.closed[cur] = 1;
			if (cur === goal) { reached = true; break; }
			const ci = cur % GRID, cj = (cur / GRID) | 0;
			for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++)
			{
				if (!di && !dj) continue;
				const ni = ci + di, nj = cj + dj;
				if (ni < 0 || nj < 0 || ni >= GRID || nj >= GRID) continue;
				const nid = nj * GRID + ni;
				if (this.occ[nid] || this.closed[nid]) continue;
				if (di && dj && (this.occ[cj * GRID + ni] || this.occ[nj * GRID + ci])) continue;   // no corner cutting
				const g = this.gScore[cur] + (di && dj ? 1.414 : 1);
				if (g >= this.gScore[nid]) continue;
				this.gScore[nid] = g; this.parent[nid] = cur;
				this.hpush(nid, g + this.hEst(nid));
			}
		}
		if (!reached) { this.stats.pathFails++; this.note(t0); return false; }
		// back-trace, then string-pull
		let n = 0;
		for (let c = goal; c >= 0 && n < N; c = this.parent[c]) { this.tmpPath[n * 2] = ox + ((c % GRID) + 0.5) * CELL; this.tmpPath[n * 2 + 1] = oz + (((c / GRID) | 0) + 0.5) * CELL; n++; if (c === start) break; }
		// tmpPath is goal..start; pull from the start
		let out = 0, ax = a.x, az = a.z, k = n - 1;
		while (k > 0 && out < a.path.length / 2 - 1)
		{
			let far = k - 1;
			for (let m = 0; m < k; m++) if (this.lineFree(a, ax, az, this.tmpPath[m * 2], this.tmpPath[m * 2 + 1], y, a.radius)) { far = m; break; }
			ax = this.tmpPath[far * 2]; az = this.tmpPath[far * 2 + 1];
			a.path[out * 2] = ax; a.path[out * 2 + 1] = az; out++;
			k = far;
		}
		// end exactly at the goal when it is free
		if (!this.blockedAll(tx, tz, y, a.radius) && out < a.path.length / 2) { a.path[out * 2] = tx; a.path[out * 2 + 1] = tz; out++; }
		a.pathN = out; a.pathI = 0; a.gx = tx; a.gz = tz;
		this.note(t0);
		return out > 0;
	}

	// A* open list (binary heap on heap / heapF) and heuristic: methods, not closures, so a path search allocates nothing
	private hn = 0; private hgi = 0; private hgj = 0;
	private hpush(id: number, f: number): void
	{
		let i = this.hn++;
		while (i > 0) { const p = (i - 1) >> 1; if (this.heapF[p] <= f) break; this.heap[i] = this.heap[p]; this.heapF[i] = this.heapF[p]; i = p; }
		this.heap[i] = id; this.heapF[i] = f;
	}
	private hpop(): number
	{
		const top = this.heap[0];
		const hn = --this.hn;
		const id = this.heap[hn], f = this.heapF[hn];
		let i = 0;
		for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && this.heapF[c + 1] < this.heapF[c]) c++; if (this.heapF[c] >= f) break; this.heap[i] = this.heap[c]; this.heapF[i] = this.heapF[c]; i = c; }
		this.heap[i] = id; this.heapF[i] = f;
		return top;
	}
	private hEst(id: number): number { const dx = Math.abs((id % GRID) - this.hgi), dz = Math.abs(((id / GRID) | 0) - this.hgj); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); }

	private note(t0: number): void { const ms = now() - t0; this.stats.lastMs = ms; if (ms > this.stats.maxMs) this.stats.maxMs = ms; }

	/**
	 * One frame of walking toward (tx, tz), stopping within stopAt. Returns 0 walking, 1 arrived, 2 gave up (caller rescues).
	 * moved: out[0] = step length actually walked, out[1] = heading.
	 */
	public step(a: NavAgent, tx: number, tz: number, speed: number, stopAt: number, dt: number, withPlayer: boolean, out: Float32Array): number
	{
		out[0] = 0;
		this.gather(a, dt);
		// current goal: the next path waypoint, else the target
		let gx = tx, gz = tz;
		if (a.pathN > 0)
		{
			if (Math.abs(a.gx - tx) + Math.abs(a.gz - tz) > 2) a.pathN = 0;   // the target moved: drop the old path
			else
			{
				while (a.pathI < a.pathN) { const wx = a.path[a.pathI * 2], wz = a.path[a.pathI * 2 + 1]; if ((wx - a.x) * (wx - a.x) + (wz - a.z) * (wz - a.z) < 0.16 && a.pathI < a.pathN - 1) a.pathI++; else break; }
				if (a.pathI < a.pathN) { gx = a.path[a.pathI * 2]; gz = a.path[a.pathI * 2 + 1]; }
			}
		}
		const fdx = tx - a.x, fdz = tz - a.z;
		const fd = Math.sqrt(fdx * fdx + fdz * fdz);
		if (fd <= stopAt) { a.pathN = 0; a.stuckT = 0; a.bestD = 1e9; return 1; }
		const dx = gx - a.x, dz = gz - a.z;
		const d = Math.max(1e-6, Math.sqrt(dx * dx + dz * dz));
		const base = Math.atan2(dx, dz);
		const st = Math.min(speed * dt, Math.max(0, fd - stopAt * 0.5));
		const probe = Math.max(0.45, st);
		let chosen = NaN;
		for (let k = 0; k < 9; k++)
		{
			const off = k === 0 ? 0 : (((k + 1) >> 1) * 0.5236) * ((k & 1) ? a.side : -a.side);
			const h = base + off;
			const px = a.x + Math.sin(h) * probe, pz = a.z + Math.cos(h) * probe;
			if (!this.blockedAt(a, px, pz, a.y, a.radius, withPlayer)) { chosen = h; if (k > 0) a.side = (k & 1) ? a.side : -a.side; break; }
		}
		const ox = a.x, oz = a.z;
		if (isFinite(chosen)) { a.x += Math.sin(chosen) * st; a.z += Math.cos(chosen) * st; }
		this.resolve(a, withPlayer);
		const mx = a.x - ox, mz = a.z - oz;
		out[0] = Math.sqrt(mx * mx + mz * mz);
		out[1] = isFinite(chosen) ? chosen : base;
		// floor (10 Hz)
		a.floorT -= dt;
		if (a.floorT <= 0 || out[0] > 0.3) { a.floorT = 0.1; const f = this.floorAt(a, a.x, a.z, a.y); if (isFinite(f)) a.floorY = f; }
		// progress
		const nd = Math.sqrt((tx - a.x) * (tx - a.x) + (tz - a.z) * (tz - a.z));
		if (nd < a.bestD - 0.25) { a.bestD = nd; a.stuckT = 0; }
		else a.stuckT += dt;
		if (a.stuckT > this.stuckSec)
		{
			a.stuckT = 0; a.bestD = nd;
			if (a.pathN > 0 && a.pathI > 0) { a.pathN = 0; return 2; }   // a path was already tried
			if (!this.findPath(a, tx, tz)) return 2;
		}
		return 0;
	}

	/** A free point near (x, z) at height y, preferably where the camera can't see it. */
	public rescuePoint(a: NavAgent, x: number, z: number, y: number, cam: any, out: Float32Array): void
	{
		this.stats.rescues++;
		this.ensure(x, z);
		let bx = x, bz = z, bestScore = -1e9;
		for (let k = 0; k < 16; k++)
		{
			const ang = k * Math.PI / 8, r = 1.5 + (k & 3) * 0.75;
			const px = x + Math.sin(ang) * r, pz = z + Math.cos(ang) * r;
			if (this.blockedAll(px, pz, y, a.radius)) continue;
			let score = -r;
			if (cam && cam.position)
			{
				// behind the camera's view direction scores higher (out of view)
				const e = cam.matrixWorld ? cam.matrixWorld.elements : null;
				if (e) { const fx = -e[8], fz = -e[10]; const vx = px - cam.position.x, vz = pz - cam.position.z; const dot = (vx * fx + vz * fz) / Math.max(1e-6, Math.sqrt(vx * vx + vz * vz)); if (dot < 0.5) score += 10; }
			}
			if (score > bestScore) { bestScore = score; bx = px; bz = pz; }
		}
		out[0] = bx; out[1] = bz;
	}

	/** Nearest door point within r of (x, z), or -1. */
	public nearDoor(x: number, y: number, z: number, r: number): number
	{
		const d = this.doors;
		for (let i = 0; i + 2 < d.length; i += 3) { const dx = x - d[i], dz = z - d[i + 2]; if (dx * dx + dz * dz < r * r && Math.abs(y - d[i + 1]) < 3) return i; }
		return -1;
	}
}

function clampCell(v: number): number { return v < 0 ? 0 : v > GRID - 1 ? GRID - 1 : v; }
function now(): number { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
