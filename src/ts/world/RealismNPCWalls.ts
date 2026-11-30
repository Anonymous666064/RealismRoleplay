/*
 * RealismNPCWalls.ts
 * ------------------
 * [V] Cheap wall collision for free-roam pedestrians (RealismNPCs).
 *
 * Every building footprint (an oriented box: centre, half sizes, rotation) is stored once in typed arrays and
 * bucketed into a uniform grid (CSR: cellStart / cellItems), with each building added to every cell its box
 * (plus the margin) touches, so a query reads exactly one cell. A pedestrian is a circle of radius r:
 *   push(x, z, r, skip)       moves the circle out of every box it overlaps along the shallowest axis (= sliding
 *                             along the wall when the walk line runs into it); result in .ox / .oz / .depth.
 *   inside(x, z, margin, skip) point-in-any-building test (spawn checks).
 *   clear(x0, z0, x1, z1, r, skip) is the straight line free of buildings? (sampled; used for re-paths).
 * `skip` is a building index ignored by the test: the building whose door the person is walking through.
 * No allocation after construction.
 */

export interface WallBox { x: number; z: number; w: number; d: number; h: number; rot: number; }

export class NPCWalls
{
	public readonly count: number;
	public ox = 0; public oz = 0; public depth = 0; public hit = -1;
	public tests = 0;                       // box tests since the last resetStats() (perf counter)
	private cx: Float32Array; private cz: Float32Array; private hw: Float32Array; private hd: Float32Array;
	private c: Float32Array; private s: Float32Array;
	private cellStart: Int32Array; private cellItems: Int32Array;
	private gx0 = 0; private gz0 = 0; private nx = 1; private nz = 1;
	private readonly cell: number;
	private readonly margin: number;

	constructor(bs: WallBox[], cell: number = 8, margin: number = 1.0, minHeight: number = 0.8)
	{
		this.cell = cell; this.margin = margin;
		const keep: number[] = [];
		for (let i = 0; i < bs.length; i++) { const b = bs[i]; if (b && b.h >= minHeight && b.w > 0.2 && b.d > 0.2) keep.push(i); }
		const n = bs.length;
		this.count = keep.length;
		this.cx = new Float32Array(n); this.cz = new Float32Array(n); this.hw = new Float32Array(n); this.hd = new Float32Array(n);
		this.c = new Float32Array(n); this.s = new Float32Array(n);
		let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
		for (let k = 0; k < keep.length; k++)
		{
			const i = keep[k], b = bs[i];
			this.cx[i] = b.x; this.cz[i] = b.z; this.hw[i] = b.w / 2; this.hd[i] = b.d / 2;
			this.c[i] = Math.cos(b.rot || 0); this.s[i] = Math.sin(b.rot || 0);
			const r = Math.sqrt(b.w * b.w + b.d * b.d) / 2 + margin;
			minX = Math.min(minX, b.x - r); maxX = Math.max(maxX, b.x + r);
			minZ = Math.min(minZ, b.z - r); maxZ = Math.max(maxZ, b.z + r);
		}
		if (!keep.length) { minX = minZ = 0; maxX = maxZ = 1; }
		this.gx0 = Math.floor(minX / cell); this.gz0 = Math.floor(minZ / cell);
		this.nx = Math.floor(maxX / cell) - this.gx0 + 1; this.nz = Math.floor(maxZ / cell) - this.gz0 + 1;
		const cells = this.nx * this.nz;
		const counts = new Int32Array(cells + 1);
		const each = (i: number, fn: (ci: number) => void): void =>
		{
			// cells touched by the box's own (oriented) extent + margin
			const ex = Math.abs(this.c[i]) * this.hw[i] + Math.abs(this.s[i]) * this.hd[i] + margin;
			const ez = Math.abs(this.s[i]) * this.hw[i] + Math.abs(this.c[i]) * this.hd[i] + margin;
			const ax = Math.floor((this.cx[i] - ex) / cell) - this.gx0, bx = Math.floor((this.cx[i] + ex) / cell) - this.gx0;
			const az = Math.floor((this.cz[i] - ez) / cell) - this.gz0, bz = Math.floor((this.cz[i] + ez) / cell) - this.gz0;
			for (let x = ax; x <= bx; x++) for (let z = az; z <= bz; z++) fn(x * this.nz + z);
		};
		for (let k = 0; k < keep.length; k++) each(keep[k], (ci) => { counts[ci + 1]++; });
		for (let k = 0; k < cells; k++) counts[k + 1] += counts[k];
		this.cellStart = counts;
		this.cellItems = new Int32Array(counts[cells]);
		const fill = new Int32Array(cells);
		for (let k = 0; k < keep.length; k++) { const i = keep[k]; each(i, (ci) => { this.cellItems[counts[ci] + fill[ci]++] = i; }); }
	}

	private cellOf(x: number, z: number): number
	{
		const ix = Math.floor(x / this.cell) - this.gx0, iz = Math.floor(z / this.cell) - this.gz0;
		if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return -1;
		return ix * this.nz + iz;
	}

	/** Pushes a circle out of the buildings. Returns true when it moved; the new point is (ox, oz). */
	public push(x: number, z: number, r: number, skip: number = -1, skip2: number = -1): boolean
	{
		this.ox = x; this.oz = z; this.depth = 0; this.hit = -1;
		if (r > this.margin) r = this.margin;
		let moved = false;
		for (let pass = 0; pass < 2; pass++)
		{
			const ci = this.cellOf(this.ox, this.oz);
			if (ci < 0) return moved;
			let any = false;
			for (let k = this.cellStart[ci], e = this.cellStart[ci + 1]; k < e; k++)
			{
				const i = this.cellItems[k];
				if (i === skip || i === skip2) continue;
				this.tests++;
				const dx = this.ox - this.cx[i], dz = this.oz - this.cz[i], c = this.c[i], s = this.s[i];
				// same convention as RealismNPCs Footprints: local = R(rot) * d
				const lx = dx * c - dz * s, lz = dx * s + dz * c;
				const px = this.hw[i] + r - Math.abs(lx), pz = this.hd[i] + r - Math.abs(lz);
				if (px <= 0 || pz <= 0) continue;
				let nlx = lx, nlz = lz, d: number;
				if (px < pz) { nlx = (lx < 0 ? -1 : 1) * (this.hw[i] + r + 0.01); d = px; }
				else { nlz = (lz < 0 ? -1 : 1) * (this.hd[i] + r + 0.01); d = pz; }
				// back to world: d = R^-1 * local
				this.ox = this.cx[i] + nlx * c + nlz * s;
				this.oz = this.cz[i] - nlx * s + nlz * c;
				if (d > this.depth) { this.depth = d; this.hit = i; }
				moved = any = true;
			}
			if (!any) break;
		}
		return moved;
	}

	/** Is the point inside any building (grown by margin)? */
	public inside(x: number, z: number, margin: number = 0, skip: number = -1): boolean
	{
		const ci = this.cellOf(x, z);
		if (ci < 0) return false;
		for (let k = this.cellStart[ci], e = this.cellStart[ci + 1]; k < e; k++)
		{
			const i = this.cellItems[k];
			if (i === skip) continue;
			const dx = x - this.cx[i], dz = z - this.cz[i], c = this.c[i], s = this.s[i];
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			if (Math.abs(lx) < this.hw[i] + margin && Math.abs(lz) < this.hd[i] + margin) return true;
		}
		return false;
	}

	/** Index of the building containing the point (grown by margin), or -1. */
	public which(x: number, z: number, margin: number = 0): number
	{
		const ci = this.cellOf(x, z);
		if (ci < 0) return -1;
		for (let k = this.cellStart[ci], e = this.cellStart[ci + 1]; k < e; k++)
		{
			const i = this.cellItems[k];
			const dx = x - this.cx[i], dz = z - this.cz[i], c = this.c[i], s = this.s[i];
			const lx = dx * c - dz * s, lz = dx * s + dz * c;
			if (Math.abs(lx) < this.hw[i] + margin && Math.abs(lz) < this.hd[i] + margin) return i;
		}
		return -1;
	}

	/** Straight line free of buildings (sampled every `step` metres, circle radius r)? */
	public clear(x0: number, z0: number, x1: number, z1: number, r: number, skip: number = -1, step: number = 0.75): boolean
	{
		const dx = x1 - x0, dz = z1 - z0, l = Math.sqrt(dx * dx + dz * dz);
		const n = Math.max(1, Math.ceil(l / step));
		for (let k = 0; k <= n; k++) { const t = k / n; if (this.inside(x0 + dx * t, z0 + dz * t, r, skip)) return false; }
		return true;
	}

	public resetStats(): void { this.tests = 0; }
}
