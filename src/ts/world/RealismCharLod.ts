/*
 * RealismCharLod.ts  [P]
 * ----------------------
 * Cheap level-of-detail for the 300k-triangle character glbs (female.glb / female-athlete.glb / male.glb).
 *
 * Vertex clustering on the INDEX only: every vertex is snapped to the first vertex of its grid cell (position
 * grid `grid` cells along the longest side of the bind-pose bounds, and a coarse UV grid), triangles that collapse
 * are dropped. Vertices on a UV-island / mesh border (an edge used by one triangle) never move, so texture seams
 * and island outlines stay exact and no triangle samples the atlas between islands. The vertex buffers (position / normal / uv / skin,
 * interleaved or not) are untouched and shared, so a LOD costs one Uint32 index buffer and no new vertex data;
 * skinning, the texture and the materials work exactly as on the full mesh.
 *
 * Built once per model at load (a few tens of ms). Allocation free afterwards.
 */

import * as THREE from 'three';

export interface LodIndex { index: THREE.BufferAttribute; tris: number; grid: number; ms: number; }


/**
 * Decimated index for geometry g at `grid` cells along its longest side (16..1000). uvGrid: UV cells per unit
 * (32 default). Returns null when the geometry has no position attribute.
 */
export function clusterLod(g: THREE.BufferGeometry, grid: number, uvGrid?: number, keepBorders?: boolean, borders?: Uint8Array): LodIndex
{
	const t0 = Date.now();
	const pos: any = g.getAttribute('position');
	if (!pos) return null;
	const uv: any = g.getAttribute('uv');
	const n = pos.count;
	let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
	for (let i = 0; i < n; i++)
	{
		const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
		if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z;
		if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
	}
	const G = Math.max(16, Math.min(1000, Math.floor(grid)));
	const ext = Math.max(x1 - x0, y1 - y0, z1 - z0, 1e-9);
	const inv = G / ext;
	const UG = Math.max(4, Math.min(1000, Math.floor(uvGrid || 32)));
	const src: any = g.getIndex();
	const m = src ? src.count : n;
	// UV-island / mesh borders stay exactly where they are: an edge used by one triangle only is a border
	// (texture seams split vertices, so every island outline is one). Border vertices are never merged.
	const fixed = keepBorders === false ? new Uint8Array(n) : (borders && borders.length === n ? borders : lodBorders(g));
	const rep = new Uint32Array(n);
	const cells = new Map<number, number>();
	for (let i = 0; i < n; i++)
	{
		if (fixed[i]) { rep[i] = i; continue; }
		const cx = Math.min(1023, Math.floor((pos.getX(i) - x0) * inv));
		const cy = Math.min(1023, Math.floor((pos.getY(i) - y0) * inv));
		const cz = Math.min(1023, Math.floor((pos.getZ(i) - z0) * inv));
		let cu = 0, cv = 0;
		if (uv) { cu = Math.floor((uv.getX(i) % 1 + 1) % 1 * UG) & 1023; cv = Math.floor((uv.getY(i) % 1 + 1) % 1 * UG) & 1023; }
		// 50-bit exact key: 10 bits each (x, y, z, u, v)
		const key = ((((cx * 1024 + cy) * 1024 + cz) * 1024 + cu) * 1024) + cv;
		const r = cells.get(key);
		if (r === undefined) { cells.set(key, i); rep[i] = i; }
		else rep[i] = r;
	}
	const out = new Uint32Array(m);
	let k = 0;
	for (let t = 0; t + 2 < m; t += 3)
	{
		const a = rep[src ? src.getX(t) : t], b = rep[src ? src.getX(t + 1) : t + 1], c = rep[src ? src.getX(t + 2) : t + 2];
		if (a === b || b === c || a === c) continue;
		out[k++] = a; out[k++] = b; out[k++] = c;
	}
	const index = new THREE.BufferAttribute(out.slice(0, k), 1);
	return { index: index, tris: k / 3, grid: G, ms: Date.now() - t0 };
}

/**
 * Border vertices of an indexed mesh (1 = on an edge used by exactly one triangle). Open-addressing edge table
 * (typed arrays, no per-edge objects): ~20-40 ms for the 300k-triangle character glbs.
 */
export function lodBorders(g: THREE.BufferGeometry): Uint8Array
{
	const pos: any = g.getAttribute('position');
	const n = pos ? pos.count : 0;
	const src: any = g.getIndex();
	const m = src ? src.count : n;
	const fixed = new Uint8Array(n);
	let cap = 1; while (cap < m * 2) cap <<= 1;
	const keys = new Float64Array(cap).fill(-1), cnt = new Uint8Array(cap);
	const mask = cap - 1;
	const add = (a: number, b: number) =>
	{
		const k = a < b ? a * n + b : b * n + a;
		let h = (Math.imul((k % 4294967296) | 0, 0x9e3779b1) ^ Math.imul(Math.floor(k / 4294967296) | 0, 0x85ebca6b)) & mask;
		while (keys[h] !== -1 && keys[h] !== k) h = (h + 1) & mask;
		keys[h] = k; if (cnt[h] < 2) cnt[h]++;
	};
	for (let t = 0; t + 2 < m; t += 3)
	{
		const a = src ? src.getX(t) : t, b = src ? src.getX(t + 1) : t + 1, c = src ? src.getX(t + 2) : t + 2;
		add(a, b); add(b, c); add(c, a);
	}
	for (let h = 0; h < cap; h++) if (cnt[h] === 1) { const k = keys[h], a = Math.floor(k / n); fixed[a] = 1; fixed[k - a * n] = 1; }
	return fixed;
}

/** Triangles drawn by a geometry (index / position count, clipped by its draw range). */
export function trisOf(g: THREE.BufferGeometry): number
{
	if (!g) return 0;
	const idx: any = g.getIndex(), pos: any = g.getAttribute('position');
	const n = idx ? idx.count : pos ? pos.count : 0;
	const dr: any = (g as any).drawRange;
	return Math.floor((dr && isFinite(dr.count) ? Math.min(n, dr.count) : n) / 3);
}

