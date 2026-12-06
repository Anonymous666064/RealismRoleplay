/*
 * StorySets.ts  [Q]
 * -----------------
 * Cheap, self-contained interior sets and props for story scenes, built on demand and fully removed when
 * the mission ends (geometry + materials disposed, collision body removed).
 *
 *  - A SET is an enclosed room (floor, walls, ceiling, furniture) for places the map has no fitting interior:
 *    valeKitchen (Adrian's family home), interviewRoom, courtroom, cell, counselingRoom, office.
 *    It is built SET_LIFT m above its location's anchor (StoryLocations.setAnchor) and the player is moved
 *    in with a fade (teleportPlayer). Points inside are the location's `set: true` points.
 *  - A PROP is a small object placed in the world: sedan, memorialPhoto, sideTable, photoFrame, curtains,
 *    sheetFurniture, belongings, chair, table, flowers.
 *
 * Cost: every set / prop is merged into one mesh per colour (typically 4 to 8 draw calls), Lambert materials
 * with a little emissive so rooms read at night without adding lights (a new light recompiles every shader).
 * One static CANNON body per set / prop with box shapes for walls and big furniture.
 *
 * Add a set: write a function (k: Kit) => void below that calls k.room(...) / k.box(...) and list it in SETS.
 * Coordinates are metres in the set's frame: x right, z forward (the "front door" side), y up from the floor.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';

export class Kit
{
	private parts: { [color: string]: number[] } = {};
	public solids: number[][] = [];       // [x, y, z, hx, hy, hz, rot] centre / half extents (set frame)

	/** Axis-aligned (or yawed by rot) box: x, z = centre, y = bottom. solid = adds a collider. */
	public box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, solid?: boolean, rot?: number): void
	{
		const r = rot || 0, c = Math.cos(r), s = Math.sin(r);
		const hx = w / 2, hy = h / 2, hz = d / 2, cy = y + hy;
		let arr = this.parts[color];
		if (!arr) { arr = []; this.parts[color] = arr; }
		// 6 faces, 2 triangles each; vertices (pos + normal), non-indexed
		const F = [
			[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
		];
		for (let f = 0; f < 6; f++)
		{
			const n = F[f];
			// two tangent axes
			const u = n[0] !== 0 ? [0, 1, 0] : [1, 0, 0];
			const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
			const corner = (a: number, b: number) =>
			{
				const lx = (n[0] + u[0] * a + v[0] * b) * hx, ly = (n[1] + u[1] * a + v[1] * b) * hy, lz = (n[2] + u[2] * a + v[2] * b) * hz;
				arr.push(x + lx * c + lz * s, cy + ly, z - lx * s + lz * c);
				arr.push(n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c);
			};
			corner(-1, -1); corner(1, -1); corner(1, 1);
			corner(-1, -1); corner(1, 1); corner(-1, 1);
		}
		if (solid) this.solids.push([x, cy, z, hx, hy, hz, r]);
	}

	/** Collider only. */
	public solid(x: number, y: number, z: number, w: number, h: number, d: number, rot?: number): void
	{
		this.solids.push([x, y + h / 2, z, w / 2, h / 2, d / 2, rot || 0]);
	}

	/** Enclosed room x0..x1, z0..z1, height h. doors: [{ wall: 'n'|'s'|'e'|'w', at, w }] openings (2.1 m tall). */
	public room(x0: number, x1: number, z0: number, z1: number, h: number, wallColor: string, floorColor: string, doors?: { wall: string; at: number; w: number }[], ceiling?: string): void
	{
		const t = 0.12;
		this.box((x0 + x1) / 2, -0.2, (z0 + z1) / 2, x1 - x0 + 2 * t, 0.2, z1 - z0 + 2 * t, floorColor, true);
		this.box((x0 + x1) / 2, h, (z0 + z1) / 2, x1 - x0 + 2 * t, 0.15, z1 - z0 + 2 * t, ceiling || '#e9e6df', true);
		const walls = [
			{ id: 's', a0: x0, a1: x1, fixed: z0 - t / 2, alongX: true },
			{ id: 'n', a0: x0, a1: x1, fixed: z1 + t / 2, alongX: true },
			{ id: 'w', a0: z0, a1: z1, fixed: x0 - t / 2, alongX: false },
			{ id: 'e', a0: z0, a1: z1, fixed: x1 + t / 2, alongX: false },
		];
		for (const W of walls)
		{
			const cuts = (doors || []).filter((d) => d.wall === W.id).sort((a, b) => a.at - b.at);
			let a = W.a0;
			const seg = (s0: number, s1: number, y0: number, hh: number) =>
			{
				if (s1 - s0 < 0.02) return;
				const m = (s0 + s1) / 2, L = s1 - s0;
				if (W.alongX) this.box(m, y0, W.fixed, L, hh, t, wallColor, true);
				else this.box(W.fixed, y0, m, t, hh, L, wallColor, true);
			};
			for (const d of cuts)
			{
				seg(a, d.at - d.w / 2, 0, h);
				seg(d.at - d.w / 2, d.at + d.w / 2, 2.1, h - 2.1);   // lintel
				a = d.at + d.w / 2;
			}
			seg(a, W.a1, 0, h);
		}
	}

	public table(x: number, z: number, w: number, d: number, color: string, rot?: number): void
	{
		this.box(x, 0.72, z, w, 0.05, d, color, false, rot);
		const r = rot || 0, c = Math.cos(r), s = Math.sin(r);
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2)
		{
			const lx = i * (w / 2 - 0.06), lz = j * (d / 2 - 0.06);
			this.box(x + lx * c + lz * s, 0, z - lx * s + lz * c, 0.06, 0.72, 0.06, color, false, rot);
		}
		this.solid(x, 0, z, w, 0.77, d, rot);
	}

	/** A chair facing +z rotated by rot (you sit looking along its +z). */
	public chair(x: number, z: number, rot: number, color: string): void
	{
		const c = Math.cos(rot), s = Math.sin(rot);
		const p = (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c];
		this.box(x, 0.44, z, 0.44, 0.05, 0.44, color, false, rot);
		const b = p(0, -0.2);
		this.box(b[0], 0.49, b[1], 0.44, 0.45, 0.05, color, false, rot);
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2)
		{
			const q = p(i * 0.19, j * 0.19);
			this.box(q[0], 0, q[1], 0.04, 0.44, 0.04, color, false, rot);
		}
		this.solid(x, 0, z, 0.44, 0.5, 0.44, rot);
	}

	public colors(): string[] { return Object.keys(this.parts); }

	/** Builds the meshes (one per colour) under `group`, and the collider shapes on `body`. */
	public finish(group: THREE.Group, body: CANNON.Body, emissive: number): void
	{
		for (const col in this.parts)
		{
			if (!this.parts.hasOwnProperty(col)) continue;
			const arr = this.parts[col];
			const n = arr.length / 6;
			const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3);
			for (let i = 0; i < n; i++)
			{
				pos[i * 3] = arr[i * 6]; pos[i * 3 + 1] = arr[i * 6 + 1]; pos[i * 3 + 2] = arr[i * 6 + 2];
				nrm[i * 3] = arr[i * 6 + 3]; nrm[i * 3 + 1] = arr[i * 6 + 4]; nrm[i * 3 + 2] = arr[i * 6 + 5];
			}
			const g = new THREE.BufferGeometry();
			g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
			g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
			g.computeBoundingSphere();
			const color = new THREE.Color(col);
			const m = new THREE.MeshLambertMaterial({ color: color, emissive: color.clone().multiplyScalar(emissive), side: THREE.DoubleSide });
			const mesh = new THREE.Mesh(g, m);
			mesh.name = 'storySetPart';
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			group.add(mesh);
		}
		if (body)
		{
			for (const S of this.solids)
			{
				const q = new CANNON.Quaternion();
				q.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), S[6]);
				body.addShape(new CANNON.Box(new CANNON.Vec3(S[3], S[4], S[5])), new CANNON.Vec3(S[0], S[1], S[2]), q);
			}
		}
		this.parts = {};
	}
}

// =====================================================================================================
// sets (enclosed rooms). Frame: floor at y = 0, front door towards +z.
// =====================================================================================================

const WOOD = '#7a5a3c', WOOD_D = '#4f3a28', WHITE = '#e8e4da', GREY = '#8d9196', DARK = '#2b2d31';

export const SETS: { [id: string]: (k: Kit) => void } = {
	/** Adrian's family home: kitchen (table, counter, fridge, window), hallway, front door, porch + yard backdrop. */
	valeKitchen(k: Kit): void
	{
		k.room(-3, 3, -2.6, 2.6, 2.6, '#d9cdb4', '#a88a63', [{ wall: 'n', at: 0, w: 1.4 }]);
		k.room(-0.8, 0.8, 2.72, 6.6, 2.6, '#cfc3aa', '#8e7352', [{ wall: 's', at: 0, w: 1.4 }, { wall: 'n', at: 0, w: 1.0 }]);
		// porch (open front, backdrop of the street beyond)
		k.box(0, -0.25, 7.9, 3.4, 0.25, 2.4, '#9b9387', true);
		k.box(0, 2.6, 7.9, 3.6, 0.14, 2.6, '#6d6a66');
		k.box(-1.75, 0, 7.9, 0.1, 2.6, 2.4, '#c9c1b3', true);
		k.box(1.75, 0, 7.9, 0.1, 2.6, 2.4, '#c9c1b3', true);
		k.box(0, -0.5, 12.5, 18, 0.3, 7, '#5f7d45');                    // lawn
		k.box(0, 0, 15.8, 18, 6, 0.3, '#9fb8cf');                        // morning sky backdrop
		k.box(0, 0, 15.4, 18, 1.4, 0.4, '#3f5f34');                      // hedge
		k.box(-5.5, 0, 14.6, 5, 3.4, 2, '#b9a98f');                      // house across the street
		k.box(5.8, 0, 14.6, 5, 3.0, 2, '#a7b2ae');
		k.solid(0, 0, 9.15, 3.4, 2, 0.1);                                // porch edge (keeps the player on the porch)
		// kitchen furniture
		k.table(0, 0.3, 1.5, 0.95, WOOD);
		k.chair(-1.0, 0.3, Math.PI / 2, WOOD_D);
		k.chair(1.0, 0.3, -Math.PI / 2, WOOD_D);
		k.chair(0.05, 1.05, Math.PI, WOOD_D);
		k.chair(0.05, -0.45, 0, WOOD_D);
		k.box(0.3, 0, -2.3, 4.4, 0.9, 0.6, '#efeae0', true);             // counter
		k.box(0.3, 0.9, -2.3, 4.5, 0.05, 0.64, '#5b5f63');                // worktop
		k.box(0.3, 1.5, -2.45, 4.4, 0.7, 0.32, '#efeae0');                // upper cabinets
		k.box(2.55, 0, -2.25, 0.8, 1.85, 0.7, '#cfd3d6', true);           // fridge
		k.box(-1.6, 1.15, -2.58, 1.1, 0.8, 0.04, '#bfe0f2');              // window
		k.box(0.6, 0.95, -2.2, 0.32, 0.22, 0.32, '#3a3a3a');              // coffee maker
		k.box(-2.85, 0, 1.3, 0.3, 1.9, 0.9, WOOD_D, true);               // shelf
		k.box(0, 0, 6.62, 0.95, 2.05, 0.05, '#6f4b31');                   // front door leaf (opened inward look)
	},

	/** County interview center: small room, table, three chairs, one-way glass, door. */
	interviewRoom(k: Kit): void
	{
		k.room(-2.2, 2.2, -2.0, 2.0, 2.7, '#b8bcbf', '#5d6166', [{ wall: 'n', at: 1.4, w: 0.95 }]);
		k.box(-2.17, 0.9, 0, 0.04, 1.2, 2.6, '#1d2430');                  // mirror glass
		k.table(0, 0.1, 1.6, 0.9, '#9aa0a6');
		k.chair(0, -0.7, 0, '#3b3f45');
		k.chair(0.9, -0.7, 0, '#3b3f45');
		k.chair(0, 0.9, Math.PI, '#3b3f45');
		k.box(1.9, 2.2, -1.7, 0.18, 0.18, 0.18, DARK);                    // camera
	},

	/** Courtroom: judge's bench, witness stand, two tables, gallery. */
	courtroom(k: Kit): void
	{
		k.room(-5, 5, -6, 6.4, 4.2, '#d8cfbf', '#6b4c35', [{ wall: 's', at: 0, w: 1.6 }]);
		k.box(0, 0, 5.4, 4.2, 1.2, 1.4, WOOD_D, true);                    // bench
		k.box(0, 0, 6.0, 4.6, 0.3, 0.8, WOOD_D, true);                    // raised floor behind it
		k.box(2.4, 0, 4.4, 1.2, 1.05, 1.2, WOOD_D, true);                 // witness stand
		k.table(-1.6, 1.8, 2.2, 0.9, WOOD);
		k.table(1.6, 1.8, 2.2, 0.9, WOOD);
		for (let i = -1; i <= 1; i += 2) { k.chair(i * 1.6 - 0.5, 1.2, 0, WOOD_D); k.chair(i * 1.6 + 0.5, 1.2, 0, WOOD_D); }
		k.box(0, 0, 0.2, 9.6, 0.9, 0.08, WOOD);                           // bar
		for (let r = 0; r < 3; r++) for (let i = -1; i <= 1; i += 2) k.box(i * 2.6, 0, -1.5 - r * 1.3, 3.6, 0.9, 0.5, WOOD, true);
		k.box(0, 2.4, 6.37, 1.4, 1.0, 0.05, '#c9a227');                   // seal
	},

	/** Cell: bunk, toilet, sink, bars on the front. */
	cell(k: Kit): void
	{
		k.room(-1.3, 1.3, -1.7, 1.6, 2.6, '#a9aba3', '#6e706c', [{ wall: 'n', at: 0, w: 2.6 }]);
		k.box(-0.85, 0, -0.3, 0.8, 0.45, 2.0, '#5b6168', true);
		k.box(-0.85, 0.45, -0.3, 0.78, 0.12, 1.95, '#8a96a6');
		k.box(0.95, 0, -1.35, 0.4, 0.42, 0.5, '#d9d9d9', true);
		k.box(1.05, 0.75, -0.6, 0.35, 0.2, 0.4, '#d9d9d9');
		for (let i = 0; i < 12; i++) k.box(-1.25 + i * 0.227, 0, 1.62, 0.04, 2.5, 0.04, '#3c4046', true);
		k.box(0, 2.45, 1.62, 2.6, 0.08, 0.06, '#3c4046');
		k.room(-3, 3, 1.75, 3.2, 2.6, '#9b9d95', '#5f615d');               // corridor
	},

	/** Counseling room: two armchairs, low table, plant, bookshelf. */
	counselingRoom(k: Kit): void
	{
		k.room(-2.6, 2.6, -2.4, 2.4, 2.7, '#d6dccf', '#8c7a63', [{ wall: 'n', at: -1.6, w: 0.95 }]);
		k.box(-0.9, 0, 0, 0.8, 0.45, 0.8, '#6f7f66', true); k.box(-0.9, 0.45, -0.32, 0.8, 0.5, 0.16, '#6f7f66');
		k.box(0.9, 0, 0, 0.8, 0.45, 0.8, '#6f7f66', true); k.box(0.9, 0.45, 0.32, 0.8, 0.5, 0.16, '#6f7f66');
		k.box(0, 0, 0, 0.6, 0.4, 0.6, WOOD, true);
		k.box(2.2, 0, -2.0, 0.4, 0.5, 0.4, '#7a4a32'); k.box(2.2, 0.5, -2.0, 0.6, 0.8, 0.6, '#3f6b3a');
		k.box(-2.4, 0, -1.4, 0.35, 2.0, 1.6, WOOD_D, true);
		k.box(0, 1.1, -2.38, 1.4, 0.9, 0.04, '#bfe0f2');
	},

	/** Office: desk, chairs, bookshelf, window wall. */
	office(k: Kit): void
	{
		k.room(-3, 3, -2.6, 3.2, 3.0, '#cfc8bb', '#4c3b2e', [{ wall: 's', at: 0, w: 1.0 }]);
		k.box(0, 0, 1.6, 2.0, 0.76, 0.9, WOOD_D, true);
		k.chair(0, 2.3, Math.PI, '#222222');
		k.chair(-0.5, -0.4, 0, '#5a4636'); k.chair(0.5, -0.4, 0, '#5a4636');
		k.box(-2.8, 0, 1.0, 0.35, 2.2, 2.4, WOOD_D, true);
		k.box(0, 0.9, 3.18, 4.0, 1.6, 0.04, '#28354a');
		k.box(2.4, 0, -1.6, 1.0, 0.45, 2.0, '#2f2f33', true);
	},
};

// =====================================================================================================
// props (world objects). Frame: y = 0 at the ground, front = +z (rotated by heading).
// =====================================================================================================

export const PROPS: { [kind: string]: (k: Kit, o: any) => void } = {
	/** Old sedan Ethan sits on (Mission 01). Front (hood) towards +z. */
	sedan(k: Kit, o: any): void
	{
		const c = o.color || '#5b6a74';
		k.box(0, 0.32, 0, 1.78, 0.62, 4.5, c, true);
		k.box(0, 0.94, -0.35, 1.6, 0.55, 2.1, c, true);
		k.box(0, 1.0, 0.72, 1.5, 0.42, 0.06, '#28323a', false, 0);
		k.box(0, 1.0, -1.42, 1.5, 0.4, 0.06, '#28323a');
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) k.box(i * 0.82, 0, j * 1.42, 0.24, 0.62, 0.62, '#1a1a1a');
		k.box(0, 0.45, 2.26, 1.6, 0.18, 0.06, '#c7c7c7');
		k.box(0, 0.45, -2.26, 1.6, 0.18, 0.06, '#a33a2a');
	},
	/** Small memorial: framed photograph of Ethan on a stand, candles, flowers. */
	memorialPhoto(k: Kit): void
	{
		k.box(0, 0, 0, 0.7, 0.75, 0.45, '#3d2e22', true);
		k.box(0, 0.75, 0.02, 0.32, 0.4, 0.04, '#d8c38a', false, 0);
		k.box(0, 0.79, 0.045, 0.24, 0.3, 0.01, '#8b9aa8');
		for (let i = -1; i <= 1; i += 2) { k.box(i * 0.26, 0.75, 0.12, 0.05, 0.12, 0.05, '#f2ead6'); k.box(i * 0.26, 0.87, 0.12, 0.012, 0.03, 0.012, '#ffb347'); }
		k.box(-0.2, 0, 0.36, 0.2, 0.35, 0.2, '#b23a48'); k.box(0.2, 0, 0.36, 0.2, 0.32, 0.2, '#f3f0e6');
		k.box(0, 0, 0.42, 0.18, 0.28, 0.18, '#e7c34b');
	},
	sideTable(k: Kit): void { k.table(0, 0, 0.9, 0.55, '#6b5440'); },
	/** A family photograph lying face-down. */
	photoFrame(k: Kit): void { k.box(0, 0.775, 0, 0.26, 0.02, 0.2, '#3b2b1f'); },
	sideTableWithPhoto(k: Kit): void { k.table(0, 0, 0.9, 0.55, '#6b5440'); k.box(0.1, 0.775, 0, 0.26, 0.02, 0.2, '#3b2b1f'); k.box(-0.25, 0.775, 0.05, 0.12, 0.25, 0.12, '#8a7f6e'); },
	/** Old curtains hanging at a window. */
	curtains(k: Kit): void
	{
		k.box(0, 2.25, 0, 1.8, 0.04, 0.06, '#5a4a3a');
		k.box(-0.62, 0.3, 0, 0.5, 1.95, 0.05, '#8c7c62'); k.box(0.62, 0.3, 0, 0.5, 1.95, 0.05, '#8c7c62');
	},
	/** Furniture under dust sheets. */
	sheetFurniture(k: Kit): void
	{
		k.box(0, 0, 0, 1.9, 0.85, 0.85, '#d9d3c4', true); k.box(0, 0.85, -0.3, 1.9, 0.45, 0.25, '#d1cab9');
		k.box(1.5, 0, 0.2, 0.7, 0.95, 0.7, '#ccc5b4', true);
	},
	/** Abandoned belongings: boxes and a bundle (the old firearm is not modelled, only implied). */
	belongings(k: Kit): void
	{
		k.box(0, 0, 0, 0.6, 0.45, 0.45, '#8a6b47', true); k.box(0.05, 0.45, 0.02, 0.5, 0.3, 0.4, '#a3825a');
		k.box(-0.6, 0, 0.1, 0.45, 0.3, 0.35, '#6e5a44');
		k.box(0.0, 0.76, 0.0, 0.34, 0.06, 0.16, '#3d3a36');
	},
	table(k: Kit): void { k.table(0, 0, 1.4, 0.9, WOOD); },
	chair(k: Kit, o: any): void { k.chair(0, 0, 0, o.color || WOOD_D); },
	flowers(k: Kit): void { k.box(0, 0, 0, 0.22, 0.3, 0.22, '#b23a48'); k.box(0.12, 0, 0.1, 0.2, 0.26, 0.2, '#f3f0e6'); },
};

// ==== ch02-ch04 (branch R) BEGIN ====
// Sets and props of chapters 2 to 4 (missions 05 to 16). Same rules as above: Kit boxes, merged per colour,
// built on demand and disposed after the mission.
Object.assign(SETS, {
	/** M10: a modest weekly room (Harbor Row Homes): bed, chair, small table, sink, bare bulb, one window. */
	rentalRoom(k: Kit): void
	{
		k.room(-1.8, 1.8, -2.2, 2.2, 2.5, '#b9b096', '#6d5f4e', [], '#cfc9b8');   // closed room: you come and go with a fade
		k.box(0.9, 0, 2.17, 0.9, 2.05, 0.05, '#6f5a42');                    // door leaf (closed)
		k.box(-1.1, 0, -0.9, 0.95, 0.35, 1.95, '#5a5048', true);           // bed frame
		k.box(-1.1, 0.35, -0.9, 0.9, 0.14, 1.9, '#c9c3b4');                 // mattress
		k.box(-1.1, 0.49, -1.7, 0.6, 0.1, 0.32, '#e6e2d6');                 // pillow
		k.table(1.15, -1.5, 0.8, 0.6, '#6b5a45');
		k.chair(1.15, -0.9, Math.PI, '#4f4337');
		k.box(1.55, 0, 0.5, 0.45, 0.85, 0.5, '#d9d9d6', true);              // sink unit
		k.box(0.6, 1.1, -2.18, 0.9, 0.9, 0.04, '#8fa7b8');                  // window (grey sky)
		k.box(0.6, 1.08, -2.15, 1.0, 0.04, 0.08, '#d0cbbd');                // sill
		k.box(0, 2.25, 0, 0.12, 0.12, 0.12, '#fff3c4');                     // bare bulb
		k.box(-1.75, 0, 1.4, 0.06, 1.6, 0.7, '#7d6b55');                    // wardrobe door
	},

	/** M10: community employment center: a desk with two chairs, filing cabinets, job posters, a plant. */
	employmentOffice(k: Kit): void
	{
		k.room(-3, 3, -2.6, 2.6, 2.7, '#d4d7cf', '#7d7a72');
		k.box(2.0, 0, 2.57, 1.0, 2.05, 0.05, '#8a7b66');                    // door leaf (closed)
		k.box(0, 0, -0.8, 1.6, 0.74, 0.8, '#8a7b66', true);                 // desk
		k.box(0, 0.74, -0.8, 1.7, 0.04, 0.86, '#a99a83');
		k.box(-0.45, 0.78, -1.0, 0.5, 0.36, 0.06, '#2b2d31');                // monitor
		k.box(0.45, 0.78, -0.7, 0.32, 0.04, 0.24, '#f2f0e8');                // forms
		k.chair(0, -1.45, 0, '#33373d');
		k.chair(0, -0.05, Math.PI, '#5b6470');
		k.box(-2.7, 0, -2.1, 0.5, 1.3, 0.6, '#9da3a8', true);               // filing cabinets
		k.box(-2.7, 0, -1.4, 0.5, 1.3, 0.6, '#9da3a8', true);
		k.box(-1.6, 1.2, -2.58, 0.7, 0.9, 0.03, '#e5d38a');                 // posters
		k.box(-0.6, 1.3, -2.58, 0.6, 0.8, 0.03, '#a9cfe8');
		k.box(1.6, 1.1, -2.58, 1.2, 0.8, 0.03, '#c9b28f');                  // cork board
		k.box(2.6, 0, -2.2, 0.4, 0.45, 0.4, '#7a4a32'); k.box(2.6, 0.45, -2.2, 0.55, 0.75, 0.55, '#3f6b3a');
		k.box(2.97, 0, 0.6, 0.06, 0.45, 2.4, '#5b6470', true);              // waiting bench
		k.box(2.75, 0.45, 0.6, 0.45, 0.05, 2.4, '#5b6470');
	},

	/** M11 / M13: Tomas Vega's auto repair shop: open bay, car on a lift, workbench, parts shelf, customer counter. */
	autoShop(k: Kit): void
	{
		k.room(-6, 6, -5, 5, 4.2, '#9a9a94', '#6b6b68', [{ wall: 'n', at: -0.5, w: 4.2 }], '#77776f');
		k.box(4.6, 0, 4.97, 1.0, 2.05, 0.05, '#5b4a38');                     // side door (closed)
		// the bay beyond the roll-up door (yard, fence, sky) so the opening never shows the void
		k.box(0, -0.25, 8.0, 14, 0.25, 6, '#5e5e5a', true);
		k.box(0, 0, 11.0, 16, 5, 0.3, '#9fb0c0');
		k.box(0, 0, 10.6, 16, 1.6, 0.1, '#6f6a5f');
		k.solid(0, 0, 10.4, 14, 3, 0.2);
		k.box(-7.0, 0, 8.0, 0.1, 1.6, 6, '#6f6a5f', true); k.box(7.0, 0, 8.0, 0.1, 1.6, 6, '#6f6a5f', true);
		k.solid(-7.0, 0, 8.0, 0.2, 3, 6); k.solid(7.0, 0, 8.0, 0.2, 3, 6);
		k.box(-0.5, 3.0, 5.05, 4.4, 1.2, 0.08, '#8c8f92');                   // roll-up door (up)
		// car on a lift
		k.box(-1.0, 0, -1.4, 0.25, 1.1, 0.25, '#c9a227', true); k.box(-1.0, 0, 1.2, 0.25, 1.1, 0.25, '#c9a227', true);
		k.box(-1.0, 1.1, -0.1, 2.2, 0.1, 3.4, '#a3871f');
		k.box(-1.0, 1.2, -0.1, 1.8, 0.6, 4.3, '#3f5a73');
		k.box(-1.0, 1.8, -0.4, 1.6, 0.5, 2.1, '#3f5a73');
		k.box(-1.0, 1.85, 0.68, 1.5, 0.4, 0.05, '#28323a');
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) k.box(-1.0 + i * 0.82, 1.08, -0.1 + j * 1.35, 0.24, 0.6, 0.6, '#1a1a1a');
		// workbench + pegboard (west wall)
		k.box(-5.55, 0, 0.4, 0.8, 0.9, 3.2, '#6e5236', true);
		k.box(-5.55, 0.9, 0.4, 0.85, 0.05, 3.3, '#4d3b29');
		k.box(-5.95, 1.2, 0.4, 0.04, 1.2, 3.0, '#b39b74');
		for (let i = 0; i < 7; i++) k.box(-5.9, 1.5 + (i % 2) * 0.4, -0.8 + i * 0.4, 0.05, 0.28, 0.05, '#6d7378');
		k.box(-5.4, 0.95, -0.4, 0.5, 0.12, 0.3, '#b0261e');                  // toolbox
		k.box(-5.3, 0, -2.6, 0.7, 1.0, 0.5, '#b0261e', true);               // tool chest
		// parts shelf (east wall) + crates by the back wall
		k.box(5.6, 0, -0.6, 0.7, 2.2, 2.6, '#55606b', true);
		for (let s = 0; s < 4; s++) k.box(5.55, 0.3 + s * 0.5, -0.6, 0.6, 0.04, 2.5, '#3c444c');
		k.box(3.6, 0, -4.4, 0.7, 0.5, 0.6, '#8a6b47', true); k.box(4.4, 0, -4.4, 0.6, 0.45, 0.6, '#9c7b52', true);
		k.box(3.6, 0.5, -4.4, 0.5, 0.35, 0.5, '#a3825a');
		k.box(-3.6, 0, -4.5, 1.4, 0.9, 0.5, '#2f3238', true);               // compressor
		for (let i = 0; i < 3; i++) k.box(2.2 + i * 0.7, 0, -4.6, 0.62, 0.62, 0.25, '#1a1a1a');   // tyres
		// customer counter by the side door
		k.box(4.0, 0, 2.5, 2.4, 1.0, 0.6, '#7b6a55', true);
		k.box(4.0, 1.0, 2.5, 2.5, 0.05, 0.7, '#4c4f54');
		k.box(4.6, 1.05, 2.4, 0.4, 0.3, 0.06, '#2b2d31');                    // register screen
		k.box(1.4, 0.003, 2.6, 1.8, 0.01, 1.1, '#3d3d3a');                    // oil stain
		k.box(3.0, 1.4, 4.97, 1.4, 0.8, 0.03, '#d8c26a');                    // 'shop rates' sign
	},

	/** M14: the diner on Route 8: booths along the west wall, counter with stools, door on the north side. */
	dinerBooth(k: Kit): void
	{
		k.room(-4, 4, -3, 3, 3.0, '#d9cbb0', '#3b3b3b', [], '#e8e1d2');
		for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2 === 0) k.box(-3.5 + i * 1.4, 0.001, -2.6 + j * 1.6, 1.4, 0.005, 1.6, '#e8e4da');   // checker floor
		const booth = (z: number) =>
		{
			k.table(-3.1, z, 1.0, 0.7, '#c8c3b8');
			for (let s = -1; s <= 1; s += 2)
			{
				k.box(-3.1, 0, z + s * 0.72, 1.6, 0.45, 0.5, '#9e1b25', true);
				k.box(-3.1, 0.45, z + s * 1.0, 1.6, 0.65, 0.14, '#b3222c');
			}
		};
		booth(0); booth(-2.3);
		k.box(-3.98, 1.0, 0, 0.03, 0.9, 1.6, '#a9c9de');                     // window by the booth
		k.box(-3.98, 1.0, -2.3, 0.03, 0.9, 1.4, '#a9c9de');
		k.box(1.6, 0, -2.4, 4.4, 1.05, 0.6, '#9e1b25', true);                // counter
		k.box(1.6, 1.05, -2.4, 4.5, 0.05, 0.7, '#cfd2d4');
		for (let i = 0; i < 5; i++) { k.box(-0.2 + i * 0.9, 0, -1.7, 0.08, 0.7, 0.08, '#9a9ea3'); k.box(-0.2 + i * 0.9, 0.7, -1.7, 0.36, 0.08, 0.36, '#b3222c'); }
		k.box(1.6, 1.3, -2.95, 4.0, 0.8, 0.06, '#cdbb90');                    // menu board
		k.box(3.4, 1.1, -2.6, 0.4, 0.5, 0.4, '#2b2b2b');                     // coffee machine
		k.box(3.97, 1.0, 1.0, 0.03, 1.0, 2.6, '#a9c9de');
		k.box(2.5, 0, 2.95, 1.0, 2.05, 0.05, '#8a6a46');                     // door leaf
	},

	/** M16: Lucia's apartment: small living room, couch, kitchenette, unpacked boxes, lamp, window. */
	luciaApartment(k: Kit): void
	{
		k.room(-3, 3, -2.4, 2.4, 2.6, '#d8cfc4', '#8a6e54');
		k.box(0.4, 0, -1.95, 2.2, 0.42, 0.85, '#55657a', true);              // couch
		k.box(0.4, 0.42, -2.3, 2.2, 0.5, 0.18, '#55657a');
		k.box(-0.75, 0.42, -1.95, 0.18, 0.25, 0.85, '#55657a'); k.box(1.55, 0.42, -1.95, 0.18, 0.25, 0.85, '#55657a');
		k.box(0.4, 0, -0.75, 1.0, 0.4, 0.55, '#6b5440', true);               // coffee table
		k.box(-2.65, 0, -1.0, 0.65, 0.9, 2.4, '#e7e2d8', true);              // kitchenette
		k.box(-2.65, 0.9, -1.0, 0.7, 0.05, 2.5, '#4f5357');
		k.box(-2.75, 1.5, -1.0, 0.45, 0.65, 2.2, '#e7e2d8');
		k.box(2.4, 0, 1.4, 0.55, 0.45, 0.45, '#a3825a', true);               // boxes (she just moved in)
		k.box(2.4, 0.45, 1.4, 0.45, 0.35, 0.4, '#8a6b47');
		k.box(1.7, 0, 1.9, 0.5, 0.4, 0.4, '#a3825a', true);
		k.box(2.5, 0, -1.9, 0.28, 1.5, 0.28, '#3b3b3b'); k.box(2.5, 1.5, -1.9, 0.45, 0.35, 0.45, '#f4e3b5');   // lamp
		k.box(0.4, 1.0, -2.38, 1.4, 1.0, 0.04, '#26344a');                    // window (night)
		k.box(2.97, 0.9, 0, 0.03, 0.6, 0.8, '#c48b6b');                       // picture
		k.box(-1.8, 0, 2.38, 1.0, 2.05, 0.05, '#6f4b31');                     // door leaf
	},
});

Object.assign(PROPS, {
	/** M09: the gate in the prison's east wall, slid open, with a guard's sign-out stand. Front = outside. */
	prisonGate(k: Kit): void
	{
		k.box(-6.1, 0, 0, 0.5, 4.2, 0.5, '#6d7177', true); k.box(6.1, 0, 0, 0.5, 4.2, 0.5, '#6d7177', true);
		k.box(0, 4.0, 0, 12.6, 0.3, 0.4, '#5a5e63');
		for (let i = 0; i < 10; i++) k.box(6.9 + i * 0.55, 0.1, -0.7, 0.06, 3.6, 0.06, '#7c8087');   // leaf, slid aside
		k.box(9.4, 0.1, -0.7, 5.4, 0.08, 0.08, '#7c8087'); k.box(9.4, 3.6, -0.7, 5.4, 0.08, 0.08, '#7c8087');
		k.box(1.2, 0, 1.6, 0.6, 1.05, 0.45, '#4b4f55', true);                // sign-out stand
		k.box(1.2, 1.05, 1.6, 0.34, 0.03, 0.26, '#e9e4d6');                  // clipboard
	},
	/** M09: release bag on the ground. */
	duffel(k: Kit): void { k.box(0, 0, 0, 0.55, 0.3, 0.28, '#3e4a3c'); k.box(0, 0.3, 0, 0.3, 0.05, 0.04, '#2a2a2a'); },
	/** M09 / M12: bus shelter (back panel, roof, one side panel, bench, route sign). Front = the curb. */
	busShelter(k: Kit): void
	{
		k.box(0, 0, -0.75, 3.6, 2.3, 0.06, '#9fb5c4', true);
		k.box(0, 2.3, -0.2, 3.9, 0.1, 1.5, '#4a5560');
		k.box(-1.8, 0, -0.2, 0.06, 2.3, 1.1, '#9fb5c4', true);
		k.box(1.85, 0, -0.75, 0.1, 2.35, 0.1, '#4a5560'); k.box(1.85, 0, 0.45, 0.1, 2.35, 0.1, '#4a5560');
		k.box(0.3, 0.45, -0.45, 2.2, 0.06, 0.4, '#6a5038');
		k.box(-0.6, 0, -0.45, 0.06, 0.45, 0.3, '#3b3b3b'); k.box(1.2, 0, -0.45, 0.06, 0.45, 0.3, '#3b3b3b');
		k.box(2.4, 0, 0.5, 0.08, 2.6, 0.08, '#5a5e63');
		k.box(2.4, 2.3, 0.5, 0.5, 0.5, 0.04, '#1f6fb2');
	},
	/** M09 / M10: vending machine. Front = +z. */
	vendingMachine(k: Kit): void
	{
		k.box(0, 0, 0, 0.95, 1.85, 0.8, '#b3262e', true);
		k.box(-0.12, 0.6, 0.41, 0.55, 1.0, 0.02, '#cfe3ef');
		k.box(0.33, 0.9, 0.41, 0.16, 0.5, 0.02, '#2b2b2b');
	},
	/** M09 / M10 / M12: a city bus (11 m). Front = +z. Not solid: it only ever stands for a moment. */
	bus(k: Kit): void
	{
		k.box(0, 0.35, 0, 2.5, 2.6, 11, '#e3e1d6');
		k.box(0, 1.55, 0, 2.54, 0.9, 10.2, '#2c3e50');
		k.box(0, 0.75, 0, 2.54, 0.28, 11.04, '#1f6fb2');
		k.box(0, 1.2, 5.51, 2.2, 1.5, 0.02, '#2c3e50');
		for (let i = -1; i <= 1; i += 2) for (const z of [-3.6, 3.8]) k.box(i * 1.12, 0, z, 0.3, 0.9, 0.9, '#1a1a1a');
		k.box(0, 2.7, 5.4, 1.6, 0.25, 0.05, '#f39c12');                      // destination sign
	},
	/** M09 / M10: the bus terminal bays: a long canopy on posts, benches, a timetable board. Front = the road. */
	terminalCanopy(k: Kit): void
	{
		k.box(0, 3.2, 0, 26, 0.25, 6.4, '#5d6d7e');
		for (let x = -12; x <= 12; x += 6) { k.box(x, 0, -2.8, 0.25, 3.2, 0.25, '#4a5560', true); k.box(x, 0, 2.6, 0.2, 3.2, 0.2, '#4a5560', true); }
		for (const x of [-7, 3.5, 9]) { k.box(x, 0.45, -1.9, 2.4, 0.06, 0.45, '#6a5038'); k.box(x, 0, -1.9, 2.2, 0.45, 0.06, '#3b3b3b'); }
		k.box(0, 0, -3.1, 26, 2.5, 0.12, '#9fb5c4', true);                   // back glass
		k.box(-3, 1.2, -3.0, 2.4, 1.2, 0.06, '#f1efe6');                     // timetable
		k.box(0, 3.45, 3.0, 9, 0.7, 0.12, '#1f6fb2');                         // terminal sign band
		k.box(0, 0, 3.1, 26, 0.15, 0.4, '#b5b2a8');                           // curb edge
	},
	/** M10: community job-listings board. */
	jobBoard(k: Kit): void
	{
		k.box(-0.9, 0, 0, 0.08, 1.9, 0.08, '#4d3b29', true); k.box(0.9, 0, 0, 0.08, 1.9, 0.08, '#4d3b29', true);
		k.box(0, 0.9, 0, 1.9, 1.0, 0.06, '#b39b74');
		const notes = [[-0.6, 1.15, '#f4f1e6'], [-0.2, 1.35, '#f7e9a0'], [0.25, 1.1, '#f4f1e6'], [0.6, 1.4, '#cfe3ef'], [-0.45, 1.6, '#f4f1e6'], [0.35, 1.6, '#f7e9a0']];
		for (const n of notes) k.box(n[0] as number, n[1] as number, 0.04, 0.26, 0.32, 0.01, n[2] as string);
		k.box(0, 1.9, 0, 2.0, 0.08, 0.14, '#4d3b29');
	},
	/** M15: a railing along the pier's edge (along +z, o.len m). */
	railing(k: Kit, o: any): void
	{
		const len = o.len || 36;
		for (let z = -len / 2; z <= len / 2 + 0.01; z += 2) k.box(0, 0, z, 0.1, 1.05, 0.1, '#e8e4da');
		k.box(0, 1.0, 0, 0.12, 0.08, len, '#f2efe6', true);
		k.box(0, 0.55, 0, 0.06, 0.05, len, '#e8e4da');
		k.solid(0, 0, 0, 0.12, 1.05, len);
	},
	/** M06: a small handwritten note, folded, on the memorial (place it at the memorialPhoto prop's point). */
	handwrittenNote(k: Kit): void { k.box(0.2, 0.75, 0.14, 0.15, 0.1, 0.012, '#f7f3e6', false, 0.25); k.box(0.2, 0.75, 0.2, 0.15, 0.01, 0.1, '#f7f3e6', false, 0.25); },
	/** M05 / M07 / M08: a closed door leaf that fills an existing set's doorway (people come and go with a fade). */
	doorLeaf(k: Kit): void { k.box(0, 0, 0, 1.0, 2.1, 0.06, '#6f5a42', true); k.box(0.36, 1.0, 0.05, 0.1, 0.04, 0.06, '#c9c3b4'); },
	/** M11: a cardboard box of parts. */
	partsBox(k: Kit): void { k.box(0, 0, 0, 0.55, 0.38, 0.42, '#a3825a'); k.box(0, 0.38, 0, 0.56, 0.01, 0.08, '#c9b28f'); },
	/** M05: a paper cup of water. */
	paperCup(k: Kit): void { k.box(0, 0.77, 0, 0.08, 0.11, 0.08, '#f3f3f0'); },
	/** M08: letters returned unopened, on the bunk. */
	letters(k: Kit): void
	{
		for (let i = 0; i < 4; i++) k.box(0.02 * i, 0.012 * i, -0.01 * i, 0.24, 0.012, 0.12, '#efe9d8', false, 0.15 * i);
		k.box(0.03, 0.05, 0.0, 0.12, 0.002, 0.04, '#b0261e', false, 0.45);
	},
	/** M08: the yard: two benches, a basketball post, a table. */
	prisonYard(k: Kit): void
	{
		k.box(-3, 0, 0, 2.4, 0.45, 0.45, '#7d8188', true); k.box(3, 0, 0, 2.4, 0.45, 0.45, '#7d8188', true);
		k.box(0, 0, -6, 0.2, 3.0, 0.2, '#5a5e63', true); k.box(0, 2.9, -5.85, 1.2, 0.9, 0.06, '#e8e4da'); k.box(0, 2.95, -5.5, 0.46, 0.04, 0.46, '#d35400');
		k.table(0, 4, 1.8, 0.8, '#7d8188');
	},
	/** M13: Lucia's damaged side mirror, on the counter. */
	sideMirror(k: Kit): void { k.box(0, 0, 0, 0.26, 0.16, 0.12, '#2c3e50'); k.box(0.02, 0.02, 0.065, 0.2, 0.12, 0.01, '#9fb0bd'); k.box(0.06, 0.03, 0.072, 0.012, 0.1, 0.004, '#e8e8e8', false, 0.7); },
	/** M14: coffee (and fries) on the booth table. */
	coffeeCup(k: Kit): void { k.box(0, 0, 0, 0.09, 0.1, 0.09, '#f5f5f2'); k.box(0, 0.085, 0, 0.07, 0.01, 0.07, '#3b2412'); },
	fries(k: Kit): void { k.box(0, 0, 0, 0.24, 0.02, 0.18, '#f5f5f2'); k.box(0, 0.02, 0, 0.16, 0.05, 0.11, '#e8b84a'); },
});
// ==== ch05-ch07 (branch S) BEGIN ====
// Sets and props of chapters 5 to 7 (missions 17 to 28). Same rules as above: Kit boxes, merged per colour.
//   sets:  privateDining (M18), parkingDeck (M27), adrianFlat (M25), luciaFlat (M28)
//   props: openSedan, vacancySign, iceMachine, motelDoor, wallLamp, deskComputer, sealedFolder, phone,
//          phoneLit, crates, coffeeTray
// (Riaz's office uses the existing 'office' set; the motel and the diner use the map's own interiors.)

/** A parked car seen from outside, low body and open windows so seated actors show (front = +z). */
function carShape(k: Kit, x: number, z: number, rot: number, color: string, open?: boolean): void
{
	const c = Math.cos(rot), s = Math.sin(rot);
	const P = (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c];
	const at = (lx: number, y: number, lz: number, w: number, h: number, d: number, col: string, solid?: boolean) =>
	{
		const q = P(lx, lz);
		k.box(q[0], y, q[1], w, h, d, col, solid, rot);
	};
	at(0, 0.3, 0, 1.8, 0.5, 4.4, color, true);                       // body
	at(0, 0.8, 1.45, 1.76, 0.16, 1.4, color);                         // hood
	at(0, 0.8, -1.75, 1.76, 0.16, 0.9, color);                        // trunk
	if (open)
	{
		at(0.86, 0.8, -0.25, 0.06, 0.18, 2.1, color); at(-0.86, 0.8, -0.25, 0.06, 0.18, 2.1, color);   // door tops
		for (const lx of [-0.8, 0.8]) for (const lz of [0.75, -1.25]) at(lx, 0.96, lz, 0.07, 0.5, 0.07, '#222428');   // pillars
		at(0, 1.44, -0.25, 1.7, 0.07, 2.1, color);                     // roof
		at(-0.35, 0.3, -0.25, 0.5, 0.18, 0.55, '#2a2a2e'); at(0.35, 0.3, -0.25, 0.5, 0.18, 0.55, '#2a2a2e');   // seats
	}
	else
	{
		at(0, 0.96, -0.25, 1.6, 0.48, 2.1, color, true);
		at(0, 0.98, 0.82, 1.5, 0.4, 0.05, '#1e2730'); at(0, 0.98, -1.32, 1.5, 0.38, 0.05, '#1e2730');
	}
	for (const lx of [-0.84, 0.84]) for (const lz of [1.38, -1.38]) at(lx, 0, lz, 0.24, 0.6, 0.6, '#151515');
	at(0, 0.42, 2.21, 1.5, 0.14, 0.04, '#e8e4c8'); at(0, 0.42, -2.21, 1.5, 0.14, 0.04, '#9a2b22');
}

SETS.privateDining = function (k: Kit): void
{
	// nearly empty private room: one corner table set for four, empty tables, double doors to a short corridor
	k.room(-4.5, 4.5, -3.5, 3.5, 3.1, '#5b3a33', '#3a2a22', [{ wall: 'n', at: 0, w: 1.8 }], '#2e211c');
	k.room(-1.2, 1.2, 3.62, 6.6, 3.1, '#4d332d', '#3a2a22', [{ wall: 's', at: 0, w: 1.8 }], '#2e211c');
	k.box(0, 0, 0, 7.6, 0.01, 5.6, '#5e1d22');                        // carpet
	k.box(-0.95, 0, 3.55, 0.08, 2.1, 0.9, WOOD_D); k.box(0.95, 0, 3.55, 0.08, 2.1, 0.9, WOOD_D);   // open door leaves
	// the corner table (white cloth) with four chairs
	k.table(-3.0, -2.1, 1.2, 1.0, '#efe9dc');
	k.box(-3.0, 0.3, -2.1, 1.24, 0.47, 1.04, '#e6dfd0');             // cloth drop
	k.chair(-3.0, -2.85, 0, '#2a1d17'); k.chair(-3.0, -1.35, Math.PI, '#2a1d17');
	k.chair(-3.85, -2.1, Math.PI / 2, '#2a1d17'); k.chair(-2.15, -2.1, -Math.PI / 2, '#2a1d17');
	k.box(-3.1, 0.77, -2.1, 0.08, 0.2, 0.08, '#d8c38a'); k.box(-3.1, 0.97, -2.1, 0.02, 0.04, 0.02, '#ffcf6b');   // candle
	// empty tables
	for (const t of [[1.6, -2.0], [1.6, 0.9], [-1.4, 1.4], [3.4, 2.2]])
	{
		k.table(t[0], t[1], 0.9, 0.9, '#efe9dc');
		k.chair(t[0], t[1] - 0.7, 0, '#2a1d17'); k.chair(t[0], t[1] + 0.7, Math.PI, '#2a1d17');
	}
	// sideboard, bottles, wall sconces, a painting
	k.box(4.2, 0, -1.0, 0.5, 0.95, 2.4, WOOD_D, true);
	for (let i = 0; i < 6; i++) k.box(4.2, 0.95, -1.9 + i * 0.36, 0.08, 0.3, 0.08, i % 2 ? '#3d5a2a' : '#6e1f2a');
	for (const x of [-3.2, 0, 3.2]) k.box(x, 2.1, -3.45, 0.3, 0.3, 0.08, '#f2c46d');
	k.box(-4.45, 1.2, 0.5, 0.05, 1.0, 1.6, '#3b4a5c');
	k.box(0, 2.6, 6.55, 0.9, 0.25, 0.05, '#c9a227');
};

SETS.parkingDeck = function (k: Kit): void
{
	// one level of a concrete parking structure at night: open sides with a parapet, columns, lines, a few cars
	const CON = '#8a8c8c', CON_D = '#6c6f71';
	k.box(0, -0.25, 0, 30, 0.25, 22, '#5d6062', true);               // deck
	k.box(0, 2.9, 0, 30, 0.3, 22, CON_D, true);                       // deck above
	for (const z of [-11, 11]) k.box(0, 0, z, 30, 1.05, 0.25, CON, true);
	for (const x of [-15, 15]) k.box(x, 0, 0, 0.25, 1.05, 22, CON, true);
	k.solid(0, 0, -11.2, 30, 2.9, 0.2); k.solid(0, 0, 11.2, 30, 2.9, 0.2); k.solid(-15.2, 0, 0, 0.2, 2.9, 22); k.solid(15.2, 0, 0, 0.2, 2.9, 22);
	for (const x of [-10, -3.3, 3.3, 10]) for (const z of [-6, 0.5, 7]) k.box(x, 0, z, 0.6, 2.9, 0.6, CON, true);
	for (let x = -13; x <= 13; x += 2.6) { k.box(x, 0.01, -8.5, 0.1, 0.01, 4.4, '#e8e6dc'); k.box(x, 0.01, 8.5, 0.1, 0.01, 4.4, '#e8e6dc'); }
	k.box(0, 0.01, 0, 26, 0.01, 0.12, '#d8b83a');
	for (const x of [-9, -3, 3, 9]) for (const z of [-4, 4]) k.box(x, 2.82, z, 1.4, 0.06, 0.18, '#f4f6e8');   // strip lights
	// stair core with a lit exit sign
	k.box(-13.4, 0, 9.0, 2.8, 2.9, 3.6, '#7a7c7c', true);
	k.box(-12.0, 0, 7.18, 1.0, 2.05, 0.06, '#4c5458');
	k.box(-12.0, 2.2, 7.16, 0.5, 0.18, 0.04, '#3ddc84');
	// parked cars (Marcus's at x 4, z -4.6)
	carShape(k, 4.0, -8.6, 0, '#2f3b46');
	carShape(k, -6.4, -8.6, 0, '#7b7f84'); carShape(k, -9.0, 8.6, Math.PI, '#6a2c2c'); carShape(k, 9.2, 8.6, Math.PI, '#b9b6ad');
	// the city at night beyond the parapets
	k.box(0, -8, -16, 46, 14, 0.4, '#0d1420'); k.box(0, -8, 16, 46, 14, 0.4, '#0d1420');
	k.box(-21, -8, 0, 0.4, 14, 34, '#0d1420'); k.box(21, -8, 0, 0.4, 14, 34, '#0d1420');
	for (let i = 0; i < 26; i++)
	{
		const a = (i * 37) % 40 - 20, h = 1 + ((i * 13) % 7);
		k.box(a, -6, -15.7, 2.6, h, 0.3, '#1b2536');
		k.box(a + 0.6, -6 + h - 0.6, -15.5, 0.25, 0.25, 0.05, '#f3d27a');
		k.box(-a, -6, 15.7, 2.6, h, 0.3, '#1b2536');
	}
};

SETS.adrianFlat = function (k: Kit): void
{
	// a bare studio: bed, small table and chair, kitchenette, a dresser with a drawer, a window over the street
	k.room(-2.5, 2.5, -2.0, 2.2, 2.6, '#bdb8ac', '#6e5c48', [{ wall: 'n', at: 1.9, w: 0.9 }]);
	k.box(-1.6, 0, -1.2, 1.0, 0.42, 1.9, '#5d4b3b', true); k.box(-1.6, 0.42, -1.2, 0.96, 0.14, 1.86, '#8e98a4');
	k.box(-1.6, 0.56, -1.95, 0.7, 0.12, 0.35, '#e0ddd5');
	k.table(1.3, -1.35, 0.9, 0.6, WOOD);
	k.chair(1.3, -0.65, Math.PI, WOOD_D);
	k.box(2.15, 0, 0.6, 0.6, 0.9, 1.6, '#d9d6cc', true); k.box(2.15, 0.9, 0.6, 0.62, 0.04, 1.62, '#4f5357');   // kitchenette
	k.box(2.2, 0.94, 0.3, 0.3, 0.16, 0.25, '#2e2e2e');
	k.box(-2.15, 0, 1.3, 0.6, 0.9, 1.1, WOOD_D, true);               // dresser
	k.box(-1.84, 0.62, 1.3, 0.02, 0.18, 0.9, '#3a2a1e');               // drawer front
	k.box(0.2, 1.0, -1.98, 1.4, 1.0, 0.04, '#1b2a44');                 // window (night)
	k.box(0.2, 1.0, -1.97, 0.04, 1.0, 0.05, '#4a4a4a');
	k.box(1.9, 0, 2.21, 0.86, 2.02, 0.05, '#5b4636');                  // door
	k.box(-0.4, 2.45, 0, 0.3, 0.12, 0.3, '#f4e6c0');                   // ceiling lamp
};

SETS.luciaFlat = function (k: Kit): void
{
	// a small, lived-in apartment: couch, table with two chairs, kitchen counter, plants, the door to the hallway
	k.room(-3.0, 3.0, -2.5, 3.4, 2.7, '#d8c9b6', '#8a6a4e', [{ wall: 'n', at: 0.4, w: 0.95 }]);
	k.room(-0.4, 1.2, 3.52, 5.6, 2.7, '#c9bba6', '#6f5a48', [{ wall: 's', at: 0.4, w: 0.95 }]);   // hallway
	k.box(0, 0, 0.2, 3.2, 0.01, 2.2, '#7a3b4a');                       // rug
	k.box(1.8, 0, -1.9, 2.0, 0.45, 0.85, '#4b5f7a', true); k.box(1.8, 0.45, -2.25, 2.0, 0.45, 0.16, '#4b5f7a');   // couch
	k.box(1.8, 0, -0.8, 1.0, 0.38, 0.55, WOOD, true);                 // coffee table
	k.table(-1.4, -1.0, 1.0, 0.8, WOOD);
	k.chair(-1.4, -0.2, Math.PI, WOOD_D); k.chair(-1.4, -1.8, 0, WOOD_D);
	k.box(-2.65, 0, 1.4, 0.6, 0.9, 2.4, '#e9e3d6', true); k.box(-2.65, 0.9, 1.4, 0.62, 0.04, 2.42, '#55595d');   // kitchen
	k.box(-2.75, 1.5, 1.4, 0.36, 0.6, 2.2, '#e9e3d6');
	k.box(0.5, 1.0, -2.48, 1.6, 1.1, 0.04, '#24344e');                 // window
	k.box(-0.4, 0.95, -2.35, 0.3, 0.35, 0.3, '#7a4a32'); k.box(-0.4, 1.3, -2.35, 0.4, 0.4, 0.4, '#3f6b3a');   // plant
	k.box(2.75, 0, 1.6, 0.4, 0.5, 0.4, '#7a4a32'); k.box(2.75, 0.5, 1.6, 0.6, 0.9, 0.6, '#4f7a46');
	k.box(2.9, 1.3, 0.2, 0.05, 0.7, 1.0, '#c78d5b');                    // a print on the wall
	k.box(-0.95, 0, 3.4, 0.05, 2.05, 0.9, '#6d4c37');                   // door leaf (open)
	k.box(0, 2.5, 0, 0.35, 0.12, 0.35, '#f6e7c4');
};

PROPS.openSedan = function (k: Kit, o: any): void { carShape(k, 0, 0, 0, o.color || '#3c4a57', true); };
PROPS.parkedCar = function (k: Kit, o: any): void { carShape(k, 0, 0, 0, o.color || '#5b6a74', false); };
/** The Marlowe's faded VACANCY sign on its pole (faces +z). */
PROPS.vacancySign = function (k: Kit): void
{
	k.box(0, 0, 0, 0.25, 4.2, 0.25, '#4a4d50', true);
	k.box(0, 4.2, 0, 3.6, 1.5, 0.35, '#2a2224');
	k.box(0, 4.85, 0.19, 3.2, 0.62, 0.04, '#ff4f7a');                   // MARLOWE (pink neon)
	k.box(0, 4.35, 0.19, 2.2, 0.32, 0.04, '#ff8c3a');                   // VACANCY (orange, flickering in the script)
	k.box(-1.25, 4.35, 0.19, 0.18, 0.32, 0.04, '#5a3b33');               // the dead letter
};
PROPS.iceMachine = function (k: Kit): void
{
	k.box(0, 0, 0, 0.9, 1.7, 0.75, '#c8ccd0', true);
	k.box(0, 0.25, 0.38, 0.55, 0.5, 0.03, '#7a8085');
	k.box(0, 1.35, 0.38, 0.7, 0.22, 0.03, '#3a7bd5');                   // ICE panel
	k.box(0.3, 0.95, 0.38, 0.12, 0.12, 0.03, '#b33');                    // dead light
};
/** A room door with its number plate (faces +z). */
PROPS.motelDoor = function (k: Kit): void
{
	k.box(0, 0, 0, 1.0, 2.1, 0.08, '#6e2f2a');
	k.box(0, 1.6, 0.05, 0.26, 0.16, 0.02, '#d4b44a');                    // 12
	k.box(0.36, 1.0, 0.06, 0.06, 0.06, 0.04, '#c9c9c9');
	k.box(0, 0, 0.5, 1.4, 0.08, 1.0, '#7d7a75');                        // step
};
PROPS.wallLamp = function (k: Kit, o: any): void { k.box(0, 0, 0.05, 0.22, 0.28, 0.12, '#3b3b3b'); k.box(0, 0.04, 0.13, 0.14, 0.18, 0.06, o.color || '#6a6a60'); };
PROPS.deskComputer = function (k: Kit): void
{
	k.box(0, 0, 0, 0.42, 0.32, 0.36, '#d6d1c4'); k.box(0, 0.06, -0.185, 0.32, 0.22, 0.01, '#1e3b2a');
	k.box(0, 0, -0.45, 0.46, 0.03, 0.16, '#cfc9bb');
};
PROPS.sealedFolder = function (k: Kit): void
{
	k.box(0, 0, 0, 0.6, 0.75, 0.45, '#5b5f63', true);                   // filing cabinet
	k.box(0, 0.75, 0, 0.32, 0.03, 0.24, '#b8955a');                     // the folder
	k.box(0, 0.78, 0, 0.06, 0.005, 0.24, '#7a1f1f');                    // seal tape
};
PROPS.phone = function (k: Kit): void { k.box(0, 0, 0, 0.08, 0.012, 0.15, '#1c1c1e'); };
PROPS.phoneLit = function (k: Kit): void { k.box(0, 0, 0, 0.08, 0.012, 0.15, '#1c1c1e'); k.box(0, 0.012, 0, 0.068, 0.003, 0.13, '#9fd3ff'); };
PROPS.crates = function (k: Kit): void
{
	k.box(0, 0, 0, 1.1, 0.8, 1.1, '#8a6b47', true); k.box(0.1, 0.8, 0.05, 0.8, 0.6, 0.8, '#a3825a', true);
	k.box(-1.1, 0, 0.2, 0.9, 0.7, 0.9, '#6e5a44', true);
};
PROPS.coffeeTray = function (k: Kit): void
{
	k.box(0, 0, 0, 0.34, 0.03, 0.26, '#7a5a3c');
	for (const x of [-0.09, 0.09]) for (const z of [-0.06, 0.06]) k.box(x, 0.03, z, 0.07, 0.13, 0.07, '#f2efe6');
};
// ==== ch08-ch10 (branch T) BEGIN ====
// Sets and props for chapters 8 to 10. Same rules as above: one merged mesh per colour, box colliders only.
const T_SETS: { [id: string]: (k: Kit) => void } = {
	/** M30 federal field office: a secure briefing room. Evidence board on the back wall (photographs, dates, business
	 * records, witness statements in three columns joined by red string), a table with a folder, chairs, a screen. */
	t_evidenceRoom(k: Kit): void
	{
		k.room(-3.2, 3.2, -3.0, 3.2, 2.8, '#c4c8c9', '#4a4f55', [{ wall: 'n', at: 0, w: 1.0 }]);
		// the board: cork on a dark frame
		k.box(0, 0.75, -2.94, 5.2, 1.6, 0.06, '#2e3238');
		k.box(0, 0.8, -2.9, 5.0, 1.5, 0.03, '#b08a5a');
		// three columns: motel records | shipment records | witness statements (pinned sheets and photographs)
		const cols = [-1.6, 0, 1.6];
		const tones = [['#f1efe6', '#d9d3c0', '#8b9aa8'], ['#f1efe6', '#e8e0b8', '#6f7f8f'], ['#f1efe6', '#cfd8dc', '#9a8b7a']];
		for (let c = 0; c < 3; c++)
		{
			k.box(cols[c], 2.08, -2.88, 1.2, 0.12, 0.02, '#20242a');                      // column heading strip
			for (let r = 0; r < 3; r++) for (let i = 0; i < 2; i++)
			{
				const x = cols[c] - 0.3 + i * 0.6, y = 1.62 - r * 0.42;
				k.box(x, y, -2.87, r === 0 ? 0.36 : 0.3, r === 0 ? 0.26 : 0.34, 0.012, tones[c][(r + i) % 3]);
			}
		}
		// red string between the columns (thin bars), dates along the bottom
		k.box(-0.8, 1.5, -2.86, 1.6, 0.015, 0.01, '#b0242b', false, 0);
		k.box(0.8, 1.2, -2.86, 1.6, 0.015, 0.01, '#b0242b');
		k.box(0, 0.85, -2.86, 3.4, 0.015, 0.01, '#b0242b');
		for (let i = 0; i < 7; i++) k.box(-2.1 + i * 0.7, 0.88, -2.865, 0.42, 0.1, 0.012, '#fff6c4');
		// table, folder, chairs, screen, door
		k.table(0, 0.9, 2.0, 0.9, '#6d737a');
		k.box(-0.3, 0.77, 0.9, 0.34, 0.03, 0.25, '#c9a86a');
		k.chair(-0.6, 1.6, Math.PI, '#2f3338'); k.chair(0.6, 1.6, Math.PI, '#2f3338');
		k.chair(-1.4, 0.9, Math.PI / 2, '#2f3338'); k.chair(1.4, 0.9, -Math.PI / 2, '#2f3338');
		k.box(3.17, 1.0, 0.6, 0.05, 0.9, 1.5, '#15181d');
		k.box(-3.0, 0, 2.2, 0.35, 1.3, 1.0, '#7c8287', true);                             // filing cabinet
		k.box(0, 0, 3.22, 1.0, 2.05, 0.05, '#5d6a78');
	},

	/** M31 Riaz's private dining room: dark panelling, one table under a low light, three chairs, sideboard, curtains. */
	t_diningRoom(k: Kit): void
	{
		k.room(-3, 3, -2.8, 2.8, 2.7, '#3d2b22', '#2a1d16', [{ wall: 'n', at: 0, w: 1.1 }], '#2b211b');
		k.table(0, 0, 1.4, 1.4, '#5a3b26');
		k.box(0, 0.77, 0, 1.5, 0.01, 1.5, '#e9e2d0');                                    // tablecloth
		for (let i = -1; i <= 1; i += 2) k.box(i * 0.32, 0.78, 0.05, 0.26, 0.02, 0.26, '#f4f1ea');   // plates
		k.box(0, 0.78, -0.1, 0.07, 0.3, 0.07, '#3b5b3a');                               // bottle
		k.chair(0, 0.95, Math.PI, '#4a2f20'); k.chair(0, -0.95, 0, '#4a2f20'); k.chair(1.0, 0, -Math.PI / 2, '#4a2f20');
		k.box(0, 2.1, 0, 0.5, 0.16, 0.5, '#d8b46a');                                    // pendant light
		k.box(0, 2.26, 0, 0.03, 0.44, 0.03, '#1a1a1a');
		k.box(-2.75, 0, 0, 0.45, 0.95, 1.9, '#3b2618', true);                            // sideboard
		k.box(-2.75, 0.95, -0.5, 0.2, 0.32, 0.2, '#b79c6a');
		k.box(0, 0.5, -2.75, 2.4, 1.9, 0.06, '#5b1f24');                                 // curtains
		k.box(2.94, 1.1, 0.8, 0.04, 0.7, 0.9, '#7a6a4a');                                // painting
	},

	/** M35 federal interview facility: conference room, long table, recorder, seven chairs, a wall calendar. */
	t_statementRoom(k: Kit): void
	{
		k.room(-3.6, 3.6, -2.6, 2.8, 2.7, '#c9ccc8', '#56595e', [{ wall: 'n', at: 2.4, w: 0.95 }]);
		k.table(0, 0, 3.2, 1.1, '#8b8f94');
		k.box(0, 0.77, 0, 0.22, 0.05, 0.14, '#202226');                                  // recorder
		for (let i = 0; i < 4; i++) k.box(-1.2 + i * 0.8, 0.77, 0.3, 0.22, 0.01, 0.3, '#f1efe6');   // statements
		for (const x of [-1.2, -0.4, 0.4, 1.2]) k.chair(x, 0.85, Math.PI, '#33373d');
		for (const x of [-0.6, 0.6, 1.4]) k.chair(x, -0.85, 0, '#33373d');
		k.box(-3.57, 1.1, -1.0, 0.04, 0.6, 0.45, '#f4f2ea');                              // wall calendar
		k.box(-3.55, 1.6, -1.0, 0.03, 0.08, 0.45, '#a8322e');
		k.box(0, 1.6, -2.57, 1.4, 0.8, 0.04, '#26303b');                                  // seal / screen
		k.box(3.2, 0, -2.2, 0.6, 1.2, 0.5, '#7c8287', true);
		k.box(2.4, 0, 2.82, 0.95, 2.05, 0.05, '#5d6a78');
	},

	/** M37 a quiet, small apartment: bare walls, window with a sill, kitchenette, door. The furniture is props. */
	t_quietApartment(k: Kit): void
	{
		k.room(-3, 3, -2.6, 2.6, 2.6, '#e3dccd', '#9a7d5a', [{ wall: 'n', at: 1.6, w: 1.0 }]);
		k.box(-0.8, 1.0, -2.58, 1.3, 1.1, 0.04, '#bcdcf0');                              // window
		k.box(-0.8, 0.9, -2.47, 1.45, 0.06, 0.26, '#efeae0');                              // windowsill
		k.box(2.55, 0, -2.1, 0.75, 1.75, 0.7, '#d6d9db', true);                           // fridge (it works)
		k.box(2.6, 0, -0.9, 0.7, 0.9, 1.6, '#efeae0', true);                              // kitchenette
		k.box(2.6, 0.9, -0.9, 0.74, 0.04, 1.64, '#6b6e72');
		k.box(1.6, 0, 2.62, 0.95, 2.05, 0.05, '#7b5a3e');                                 // the door that locks
		k.box(2.0, 1.05, 2.55, 0.06, 0.06, 0.08, '#c7c7c7');
		k.box(-2.97, 1.3, 1.0, 0.03, 0.12, 0.12, '#f2f2f2');                              // light switch
	},
};

const T_PROPS: { [kind: string]: (k: Kit, o: any) => void } = {
	/** A dark federal SUV with a light bar (front +z). o.color overrides the body. */
	t_fedSuv(k: Kit, o: any): void
	{
		const c = o.color || '#1c2026';
		k.box(0, 0.38, 0, 1.95, 0.8, 4.8, c, true);
		k.box(0, 1.18, -0.3, 1.85, 0.66, 3.0, c, true);
		k.box(0, 1.24, 1.21, 1.7, 0.5, 0.05, '#2a3440');
		for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) k.box(i * 0.9, 0, j * 1.55, 0.28, 0.74, 0.74, '#111111');
		k.box(-0.35, 1.85, 0.2, 0.6, 0.1, 0.22, '#d62b2b'); k.box(0.35, 1.85, 0.2, 0.6, 0.1, 0.22, '#2b5fd6');
		k.box(0, 0.6, 2.41, 1.6, 0.15, 0.04, '#e8e8e8');
	},
	/** Moving boxes, some taped, one open. */
	t_movingBoxes(k: Kit): void
	{
		k.box(0, 0, 0, 0.6, 0.45, 0.45, '#a8845a', true); k.box(0.02, 0.45, 0, 0.55, 0.4, 0.42, '#b8946a');
		k.box(0.7, 0, 0.1, 0.5, 0.4, 0.4, '#9c7a52', true); k.box(0.7, 0.4, 0.1, 0.52, 0.02, 0.06, '#d8c9a0');
		k.box(-0.65, 0, 0.2, 0.55, 0.5, 0.5, '#b08a5e', true);
		k.box(-0.65, 0.5, 0.2, 0.58, 0.02, 0.12, '#cdbd94');
		k.box(0.1, 0, 0.75, 0.45, 0.35, 0.4, '#a07c55', true);
		k.box(0.1, 0.35, 0.95, 0.45, 0.25, 0.02, '#a07c55');                             // open flap
	},
	/** The secondhand table that leans: one leg short, the top sits a little lower at that corner. */
	t_leaningTable(k: Kit): void
	{
		const w = 1.0, d = 0.7, col = '#7b5f43';
		k.box(-0.25, 0.72, 0, w / 2, 0.04, d, col);
		k.box(0.25, 0.70, 0, w / 2, 0.04, d, col);                                       // the low half
		k.box(-0.44, 0, -0.29, 0.05, 0.72, 0.05, col); k.box(-0.44, 0, 0.29, 0.05, 0.72, 0.05, col);
		k.box(0.44, 0, -0.29, 0.05, 0.70, 0.05, col);
		k.box(0.44, 0.04, 0.29, 0.05, 0.66, 0.05, '#6b4f36');                            // the broken leg (short)
		k.solid(0, 0, 0, w, 0.74, d);
	},
	/** One of two mismatched chairs: o.color sets it apart. */
	t_oddChair(k: Kit, o: any): void { k.chair(0, 0, 0, o.color || '#55606b'); },
	/** A small potted plant (windowsill size). */
	t_plant(k: Kit): void
	{
		k.box(0, 0, 0, 0.14, 0.12, 0.14, '#b5653b');
		k.box(0, 0.12, 0, 0.2, 0.14, 0.2, '#4f8a3f'); k.box(0.04, 0.24, -0.02, 0.1, 0.1, 0.1, '#5fa04c');
	},
	/** A child's bicycle against the porch (front +z). */
	t_bicycle(k: Kit): void
	{
		for (const z of [-0.42, 0.42]) { k.box(0, 0, z, 0.05, 0.5, 0.5, '#222222'); k.box(0, 0.2, z, 0.06, 0.1, 0.1, '#bbbbbb'); }
		k.box(0, 0.36, 0, 0.05, 0.05, 0.8, '#d0342c');
		k.box(0, 0.36, -0.2, 0.04, 0.3, 0.05, '#d0342c'); k.box(0, 0.66, -0.24, 0.12, 0.04, 0.2, '#111111');
		k.box(0, 0.36, 0.36, 0.04, 0.34, 0.05, '#d0342c'); k.box(0, 0.7, 0.36, 0.42, 0.03, 0.03, '#999999');
	},
	/** A child's drawing taped to the inside of the front window (faces +z). */
	t_childDrawing(k: Kit): void
	{
		k.box(0, 0, 0, 0.42, 0.3, 0.01, '#fbfaf4');
		k.box(-0.08, 0.06, 0.006, 0.18, 0.12, 0.004, '#e0a030');                         // the house
		k.box(-0.08, 0.18, 0.006, 0.2, 0.04, 0.004, '#c0392b');                          // roof
		k.box(0.1, 0.04, 0.006, 0.03, 0.14, 0.004, '#2e86de'); k.box(0.15, 0.04, 0.006, 0.03, 0.16, 0.004, '#27ae60'); k.box(0.19, 0.04, 0.006, 0.025, 0.09, 0.004, '#8e44ad');
		k.box(0, 0.25, 0.006, 0.1, 0.03, 0.004, '#f6e58d');                              // tape
	},
	/** The blue shoes. */
	t_blueShoes(k: Kit): void { k.box(-0.07, 0, 0, 0.09, 0.07, 0.2, '#2e6fd6'); k.box(0.07, 0, 0.02, 0.09, 0.07, 0.2, '#2e6fd6'); },
	/** A small backpack (Lucia holds it, M38) set on a chair or the floor. */
	t_backpack(k: Kit): void { k.box(0, 0, 0, 0.3, 0.36, 0.16, '#f39c12'); k.box(0, 0.36, 0, 0.18, 0.04, 0.05, '#d35400'); },
	/** Breakfast on the counter: pan, two plates, juice. */
	t_breakfast(k: Kit): void
	{
		k.box(-0.2, 0, 0, 0.26, 0.04, 0.26, '#2b2b2b'); k.box(-0.2, 0.04, 0, 0.12, 0.01, 0.12, '#f3d36b');
		k.box(0.2, 0, 0, 0.22, 0.015, 0.22, '#f4f4f0'); k.box(0.45, 0, 0.05, 0.22, 0.015, 0.22, '#f4f4f0');
		k.box(0.25, 0, -0.18, 0.07, 0.16, 0.07, '#f5a623');
	},
	/** Two wooden back steps (front +z, away from the wall). */
	t_backSteps(k: Kit): void { k.box(0, 0, 0.15, 1.6, 0.18, 0.6, '#8a7560', true); k.box(0, 0, -0.15, 1.6, 0.36, 0.3, '#7d6955', true); },
	/** The porch light, switched on (a bright lamp under a little cap). */
	t_porchLight(k: Kit): void { k.box(0, 0, 0, 0.18, 0.24, 0.12, '#fff1b8'); k.box(0, 0.24, 0, 0.24, 0.04, 0.16, '#2f2f2f'); },
	/** A folder of records (motel office, M33: the surrendered evidence). */
	t_folder(k: Kit): void { k.box(0, 0, 0, 0.32, 0.04, 0.24, '#c9a86a'); k.box(0, 0.04, 0, 0.3, 0.005, 0.22, '#f1efe6'); },
};

for (const id in T_SETS) if (T_SETS.hasOwnProperty(id)) SETS[id] = T_SETS[id];
for (const id in T_PROPS) if (T_PROPS.hasOwnProperty(id)) PROPS[id] = T_PROPS[id];
// ==== END ====

export interface BuiltThing
{
	id: string;
	group: THREE.Group;
	body: CANNON.Body;
	origin: number[];
}

/** Builds a set or prop under the scene and the physics world. heading rotates the whole thing. */
export function buildThing(world: any, id: string, fill: (k: Kit) => void, x: number, y: number, z: number, heading: number, emissive: number): BuiltThing
{
	const k = new Kit();
	fill(k);
	const group = new THREE.Group();
	group.name = 'story:' + id;
	group.position.set(x, y, z);
	group.rotation.set(0, heading || 0, 0);
	const body = k.solids.length ? new CANNON.Body({ mass: 0 }) : null;
	k.finish(group, body, emissive);
	group.updateMatrixWorld(true);
	if (world && world.graphicsWorld) world.graphicsWorld.add(group);
	if (body)
	{
		body.position.set(x, y, z);
		body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), heading || 0);
		if (world && world.physicsWorld) world.physicsWorld.addBody(body);
	}
	return { id: id, group: group, body: body, origin: [x, y, z] };
}

export function disposeThing(world: any, t: BuiltThing): void
{
	if (!t) return;
	if (t.group.parent) t.group.parent.remove(t.group);
	// [U] a prop's model clone shares its geometry / materials with the model cache (and the traffic): never dispose those
	const own: any[] = [];
	const walk = (o: any) => { if (o.userData && o.userData.sharedModel) return; if (o.isMesh) own.push(o); for (const c of o.children) walk(c); };
	walk(t.group);
	for (const o of own) { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); }
	const extra: any[] = (t as any).disposeExtra;
	if (extra) for (const m of extra) { try { m.dispose(); } catch (e) { /* ignore */ } }
	if (t.body && world && world.physicsWorld) world.physicsWorld.removeBody(t.body);
}
