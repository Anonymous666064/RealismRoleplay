/**
 * RealismTrees.ts  [AB] procedural trees
 * -------------------------------------
 * Draws the game's trees with ez-tree procedural pines and aspens instead of the built-in
 * low-poly cones / blobs and the .glb tree models (vegetation.trees / pineTrees).
 *
 * Ported to three r113 from "realistic-car" by Patch (MIT), src/stage-forest.js, which draws
 * trees baked by tools/make-trees.mjs + tools/bake-trees-entry.mjs with ez-tree by
 * Dan Greenheck (MIT). Licences: third-party/LICENSE-realistic-car.txt,
 * third-party/LICENSE-ez-tree.txt.
 *
 *  - trees.bin / trees.json (build/assets/updates/trees/) are loaded once: two species
 *    (pine for the conifers, aspen for the broad-leaf trees), two levels of detail each.
 *  - Near the camera (graphics.treeNearDistance, ~60 m) a tree uses the full ez-tree,
 *    further out (graphics.treeDrawDistance) the thinner one, beyond that the game's
 *    built-in low-poly tree, which is the cheap far level (already chunk-culled).
 *  - Every tier of a species is one InstancedMesh for the bark and one for the leaves
 *    (8 draw calls in all). Instance counts are capped per preset, closest trees first.
 *  - Placement, rotation, scale and the trunk colliders are the built-in ones: nothing
 *    about where trees stand changes. A tree drawn here has its built-in instance scaled
 *    to zero, and gets it back when it leaves.
 *  - Leaves sway in the vertex shader (one uniform update per frame). Standard lit
 *    materials (the game's own lambert/phong + CSM), so day / night lighting applies.
 *  - If anything fails to load, nothing changes: the built-in trees (and your .glb tree
 *    models) stay. Per-frame work is allocation-free.
 */

import * as THREE from 'three';

/** One baked buffer slice in trees.bin. */
interface Slot { at: number; length: number; }
interface PartMeta { position: Slot; normal: Slot; uv: Slot; index: Slot; triangles: number; }
interface TierMeta { branches: PartMeta; leaves: PartMeta; height: number; }
export interface TreesMeta { [species: string]: { near: TierMeta; mid: TierMeta } }

export interface TreeSettings
{
	enabled: boolean;
	nearDistance: number;
	drawDistance: number;
	nearMax: number;     // per species
	midMax: number;      // per species
	wind: number;        // 0 = still
	tint: number;        // 0 = no per-tree colour variety
	shadows: boolean;
	pineHeight: number;  // metres at scale 1
	aspenHeight: number;
}

/** graphics.* keys with defaults; 0 / missing values pick the preset's own level. */
export function treeSettings(cfg: any, presetName: string, preset: any): TreeSettings
{
	const g: any = (cfg && cfg.graphics) || {};
	const low = presetName === 'low';
	const high = presetName === 'high' || presetName === 'ultra';
	const num = (v: any, def: number) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : def);
	let draw = num(g.treeDrawDistance, low ? 110 : presetName === 'ultra' ? 280 : high ? 220 : 160);
	if (preset && typeof preset.treeDistance === 'number' && preset.treeDistance > 0) draw = Math.min(draw, preset.treeDistance);
	const near = Math.min(num(g.treeNearDistance, low ? 40 : 60), draw);
	return {
		enabled: g.proceduralTrees !== false,
		nearDistance: near,
		drawDistance: draw,
		nearMax: Math.floor(num(g.treeNearMax, low ? 8 : high ? 32 : 16)),
		midMax: Math.floor(num(g.treeMidMax, low ? 70 : high ? 260 : 140)),
		wind: typeof g.treeWind === 'number' && isFinite(g.treeWind) ? Math.max(0, g.treeWind) : 1,
		tint: typeof g.treeTint === 'number' && isFinite(g.treeTint) ? Math.max(0, Math.min(1, g.treeTint)) : 1,
		shadows: !!(preset && preset.shadows) && g.treeShadows !== false,
		pineHeight: num(g.treePineHeight, 11),
		aspenHeight: num(g.treeAspenHeight, 10),
	};
}

const SPECIES = ['pine', 'aspen'];
const TIERS = ['near', 'mid'];
const CELL = 32;
const BINS = 64;

/** Same paths LoadingManager / loadSharedModel try: the path, /path, then assetFallbackUrl + path. */
export function assetCandidates(path: string): string[]
{
	const list = [path];
	if (/^(https?:)?\/\//.test(path)) return list;
	const clean = path.replace(/^\.?\//, '');
	if (list.indexOf('/' + clean) < 0) list.push('/' + clean);
	let cfg: any = {};
	try { cfg = (typeof window !== 'undefined' && (window as any).REALISM_CONFIG) || {}; } catch (e) { cfg = {}; }
	let fb: string = cfg.assetFallbackUrl === undefined ? 'https://cdn.jsdelivr.net/gh/Anonymous666064/RealismRoleplay@main/Sketchbook-master/' : cfg.assetFallbackUrl;
	if (fb) { if (fb.charAt(fb.length - 1) !== '/') fb += '/'; list.push(fb + clean); }
	return list;
}

export const TREE_ASSET_DIR = 'build/assets/updates/trees/';

/** Builds a BufferGeometry from one baked part (indices go to 16 bit when they fit, for WebGL1). */
export function geometryOf(bin: ArrayBuffer, part: PartMeta): THREE.BufferGeometry
{
	const g = new THREE.BufferGeometry();
	const pos = new Float32Array(bin, part.position.at, part.position.length);
	g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bin, part.normal.at, part.normal.length), 3));
	g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bin, part.uv.at, part.uv.length), 2));
	const idx32 = new Uint32Array(bin, part.index.at, part.index.length);
	const verts = part.position.length / 3;
	const idx: any = verts < 65536 ? new Uint16Array(idx32) : idx32;
	g.setIndex(new THREE.BufferAttribute(idx, 1));
	return g;
}

/** Shared by every tree material: one update per frame moves them all. */
interface WindUniforms { windTime: { value: number }; windStrength: { value: number }; }

/**
 * Adds wind sway + per-tree tint to a lit material, after whatever onBeforeCompile it
 * already has (the game's CSM shadows). Same function source for bark and leaves, so
 * three r113 (which keys programs on onBeforeCompile.toString()) shares one program.
 */
function addWind(mat: THREE.Material, u: WindUniforms): void
{
	const prev: any = (mat as any).onBeforeCompile;
	(mat as any).onBeforeCompile = function (shader: any, renderer: any): void
	{
		if (prev) prev.call(this, shader, renderer);
		shader.uniforms.windTime = u.windTime;
		shader.uniforms.windStrength = u.windStrength;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nuniform float windTime;\nuniform float windStrength;\nattribute float aTint;\nvarying float vTint;')
			.replace('#include <begin_vertex>', [
				'#include <begin_vertex>',
				'vTint = aTint;',
				'#ifdef USE_INSTANCING',
				'float windSeed = instanceMatrix[3][0] * 0.13 + instanceMatrix[3][2] * 0.17;',
				'#else',
				'float windSeed = 0.0;',
				'#endif',
				'float windHigh = position.y * position.y * 0.0004 * windStrength;',
				'transformed.x += sin(windTime * 1.3 + windSeed + position.y * 0.1) * windHigh;',
				'transformed.z += cos(windTime * 1.1 + windSeed * 1.3 + position.x * 0.2) * windHigh * 0.7;',
			].join('\n'));
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying float vTint;')
			.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(0.84, 0.97, 0.8), vec3(1.1, 1.03, 0.84), vTint);');
	};
}

/** One built-in instanced mesh a tree lives in. */
interface Host { mesh: THREE.InstancedMesh; }

interface SpeciesDraw
{
	meshes: THREE.InstancedMesh[][];      // [tier][0 bark, 1 leaves]
	matrix: THREE.InstancedBufferAttribute[]; // per tier, shared by bark + leaves
	tint: THREE.InstancedBufferAttribute[];   // per tier
	cap: number[];
	scale: number;                        // ez-tree units -> metres at tree scale 1 (pine / aspen height / near height)
}

export class ProceduralTrees
{
	public updateOrder = 8;
	public active = false;
	public failed = false;
	public stats = { trees: 0, near: 0, mid: 0, builtin: 0, triangles: 0, refreshes: 0 };
	public settings: TreeSettings;

	private parent: THREE.Object3D;
	private makeMaterial: (params: any) => THREE.Material;
	private camera: () => THREE.Object3D;
	// per tree (struct of arrays, filled by add(), frozen by finish())
	private xs: number[] = []; private ys: number[] = []; private zs: number[] = [];
	private rs: number[] = []; private ss: number[] = []; private sys: number[] = [];
	private kinds: number[] = []; private hostIx: number[] = []; private slots: number[] = [];
	private hosts: Host[] = [];
	private hostOf: { [uuid: string]: number } = {};
	private n = 0;
	private X: Float32Array; private Y: Float32Array; private Z: Float32Array;
	private R: Float32Array; private S: Float32Array; private SY: Float32Array; private T: Float32Array;
	private K: Uint8Array; private H: Int32Array; private SL: Int32Array;
	private orig: Float32Array;
	private state: Uint8Array;            // 0 built-in, 1 near, 2 mid
	private stamp: Int32Array;
	private stampNow = 0;
	private activeList: Int32Array; private activeCount = 0;
	private cand: Int32Array; private candD: Float32Array; private candBin: Uint8Array; private sorted: Int32Array;
	private binCount = new Int32Array(BINS + 1);
	private gridX0 = 0; private gridZ0 = 0; private gridW = 0; private gridH = 0;
	private cellStart: Int32Array; private cellItems: Int32Array;
	private draws: SpeciesDraw[] = [];
	private dirtyHosts: Uint8Array;
	private triPer: number[][] = [[0, 0], [0, 0]];
	private wind: WindUniforms = { windTime: { value: 0 }, windStrength: { value: 1 } };
	private lastX = 1e9; private lastZ = 1e9;
	private acc = 1;
	private camPos = new THREE.Vector3();
	private tmpM = new THREE.Matrix4();
	private tmpQ = new THREE.Quaternion();
	private tmpP = new THREE.Vector3();
	private tmpS = new THREE.Vector3();
	private yAxis = new THREE.Vector3(0, 1, 0);
	private zero = new Float32Array(16);

	constructor(parent: THREE.Object3D, settings: TreeSettings, makeMaterial: (params: any) => THREE.Material, camera: () => THREE.Object3D)
	{
		this.parent = parent;
		this.settings = settings;
		this.makeMaterial = makeMaterial;
		this.camera = camera;
		this.wind.windStrength.value = settings.wind;
	}

	/** Registers one built-in tree (type 0 = conifer -> pine, else broad-leaf -> aspen). */
	public add(x: number, y: number, z: number, r: number, s: number, sy: number, type: number, mesh: THREE.InstancedMesh, slot: number): void
	{
		let h = this.hostOf[mesh.uuid];
		if (h === undefined) { h = this.hosts.length; this.hosts.push({ mesh: mesh }); this.hostOf[mesh.uuid] = h; }
		this.xs.push(x); this.ys.push(y); this.zs.push(z); this.rs.push(r); this.ss.push(s); this.sys.push(sy);
		this.kinds.push(type === 0 ? 0 : 1); this.hostIx.push(h); this.slots.push(slot);
	}

	/** Freezes the tree list into typed arrays and a grid (call once after every add()). */
	public finish(): void
	{
		const n = this.n = this.xs.length;
		this.X = new Float32Array(this.xs); this.Y = new Float32Array(this.ys); this.Z = new Float32Array(this.zs);
		this.R = new Float32Array(this.rs); this.S = new Float32Array(this.ss); this.SY = new Float32Array(this.sys);
		this.K = new Uint8Array(this.kinds); this.H = new Int32Array(this.hostIx); this.SL = new Int32Array(this.slots);
		this.T = new Float32Array(n);
		for (let i = 0; i < n; i++)
		{
			// stable per-tree colour variety from its position
			let hh = (Math.floor(this.X[i] * 8) * 73856093) ^ (Math.floor(this.Z[i] * 8) * 19349663) ^ 0x5bd1e995;
			hh = Math.imul(hh ^ (hh >>> 13), 1274126177); hh ^= hh >>> 16;
			this.T[i] = 0.5 + ((hh >>> 0) / 4294967296 - 0.5) * this.settings.tint;
		}
		this.xs = this.ys = this.zs = this.rs = this.ss = this.sys = this.kinds = this.hostIx = this.slots = [];
		this.orig = new Float32Array(n * 16);
		this.state = new Uint8Array(n);
		this.stamp = new Int32Array(n);
		this.activeList = new Int32Array(n);
		this.cand = new Int32Array(n); this.candD = new Float32Array(n); this.candBin = new Uint8Array(n); this.sorted = new Int32Array(n);
		this.dirtyHosts = new Uint8Array(this.hosts.length);
		this.stats.trees = n;
		// grid (CSR)
		let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
		for (let i = 0; i < n; i++) { x0 = Math.min(x0, this.X[i]); z0 = Math.min(z0, this.Z[i]); x1 = Math.max(x1, this.X[i]); z1 = Math.max(z1, this.Z[i]); }
		if (n === 0) { x0 = z0 = 0; x1 = z1 = 1; }
		this.gridX0 = Math.floor(x0 / CELL); this.gridZ0 = Math.floor(z0 / CELL);
		this.gridW = Math.floor(x1 / CELL) - this.gridX0 + 1; this.gridH = Math.floor(z1 / CELL) - this.gridZ0 + 1;
		const cells = this.gridW * this.gridH;
		this.cellStart = new Int32Array(cells + 1);
		const cellOf = new Int32Array(n);
		for (let i = 0; i < n; i++) { const c = (Math.floor(this.Z[i] / CELL) - this.gridZ0) * this.gridW + (Math.floor(this.X[i] / CELL) - this.gridX0); cellOf[i] = c; this.cellStart[c + 1]++; }
		for (let c = 0; c < cells; c++) this.cellStart[c + 1] += this.cellStart[c];
		this.cellItems = new Int32Array(n);
		const fill = this.cellStart.slice(0, cells);
		for (let i = 0; i < n; i++) this.cellItems[fill[cellOf[i]]++] = i;
	}

	/** Loads trees.json / trees.bin / textures; on success the trees switch over, else onFail. */
	public load(onReady?: () => void, onFail?: () => void): void
	{
		const fail = (why: string) =>
		{
			if (this.failed || this.active) return;
			this.failed = true;
			console.warn('[Realism] procedural trees: ' + why + ' - the built-in trees stay.');
			if (onFail) onFail();
		};
		if (typeof fetch === 'undefined') { fail('no fetch'); return; }
		const fetchFirst = (path: string, kind: string, done: (v: any) => void) =>
		{
			const list = assetCandidates(path);
			const attempt = (i: number) =>
			{
				let p: any;
				try { p = fetch(list[i]); } catch (e) { fail('could not load ' + path); return; }
				p.then((r: any) => { if (!r.ok) throw new Error('HTTP ' + r.status); return kind === 'json' ? r.json() : r.arrayBuffer(); })
					.then(done, () => { if (i + 1 < list.length) attempt(i + 1); else fail('could not load ' + path); });
			};
			attempt(0);
		};
		const texFirst = (path: string, done: (t: THREE.Texture) => void) =>
		{
			const list = assetCandidates(path);
			const loader = new THREE.TextureLoader();
			const attempt = (i: number) =>
			{
				const next = () => { if (i + 1 < list.length) attempt(i + 1); else fail('could not load ' + path); };
				try { loader.load(list[i], done, undefined, next); } catch (e) { fail('could not load ' + path); }
			};
			attempt(0);
		};
		let meta: TreesMeta = null, bin: ArrayBuffer = null;
		const tex: { [name: string]: THREE.Texture } = {};
		const names = ['bark-pine', 'pine-leaf', 'bark-aspen', 'aspen-leaf'];
		let waiting = 2 + names.length;
		const step = () =>
		{
			if (--waiting > 0 || this.failed) return;
			try { this.build(meta, bin, tex); if (onReady) onReady(); }
			catch (e) { fail('build failed (' + (e && (e as any).message) + ')'); }
		};
		fetchFirst(TREE_ASSET_DIR + 'trees.json', 'json', (v) => { meta = v; step(); });
		fetchFirst(TREE_ASSET_DIR + 'trees.bin', 'bin', (v) => { bin = v; step(); });
		for (let k = 0; k < names.length; k++) { const nm = names[k]; texFirst(TREE_ASSET_DIR + nm + '.webp', (t) => { tex[nm] = t; step(); }); }
	}

	/** Builds the instanced meshes (also called directly by the headless test). */
	public build(meta: TreesMeta, bin: ArrayBuffer, tex: { [name: string]: THREE.Texture }): void
	{
		const st = this.settings;
		for (let s = 0; s < SPECIES.length; s++)
		{
			const sp = SPECIES[s];
			const m = meta[sp];
			if (!m || !m.near || !m.mid) throw new Error('trees.json has no ' + sp);
			const bark = tex['bark-' + sp] || null, leaf = tex[sp + '-leaf'] || null;
			if (bark) { bark.wrapS = bark.wrapT = THREE.RepeatWrapping; }
			const barkMat = this.makeMaterial({ map: bark, color: 0xffffff, shininess: 0, specular: 0x000000 });
			const leafMat = this.makeMaterial({ map: leaf, color: 0xffffff, alphaTest: 0.45, side: THREE.DoubleSide, shininess: 0, specular: 0x000000 });
			addWind(barkMat, this.wind);
			addWind(leafMat, this.wind);
			let depth: THREE.Material = null;
			if (st.shadows)
			{
				depth = new (THREE as any).MeshDepthMaterial({ depthPacking: (THREE as any).RGBADepthPacking, map: leaf, alphaTest: 0.45 });
			}
			const draw: SpeciesDraw = { meshes: [], matrix: [], tint: [], cap: [st.nearMax, st.midMax], scale: (s === 0 ? st.pineHeight : st.aspenHeight) / m.near.height };
			for (let t = 0; t < TIERS.length; t++)
			{
				const tier: TierMeta = (m as any)[TIERS[t]];
				const cap = Math.max(1, draw.cap[t]);
				const matrix = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
				const tint = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
				(matrix as any).setUsage(THREE.DynamicDrawUsage);
				(tint as any).setUsage(THREE.DynamicDrawUsage);
				const pair: THREE.InstancedMesh[] = [];
				const parts = [tier.branches, tier.leaves];
				for (let p = 0; p < 2; p++)
				{
					const g = geometryOf(bin, parts[p]);
					g.setAttribute('aTint', tint);
					const mesh = new THREE.InstancedMesh(g, p === 0 ? barkMat : leafMat, cap);
					mesh.instanceMatrix = matrix;   // bark + leaves share one upload
					mesh.count = 0;
					mesh.visible = false;
					mesh.frustumCulled = false;     // one draw for the whole ring around the camera
					mesh.castShadow = st.shadows && t === 0;
					mesh.receiveShadow = true;
					mesh.matrixAutoUpdate = false;
					mesh.updateMatrix();
					if (depth && p === 1) (mesh as any).customDepthMaterial = depth;
					mesh.name = 'proceduralTree_' + sp + '_' + TIERS[t] + (p === 0 ? '_bark' : '_leaves');
					mesh.userData.realismAsset = 'proceduralTree';
					this.parent.add(mesh);
					pair.push(mesh);
					this.triPer[s][t] += parts[p].triangles;
				}
				draw.meshes.push(pair);
				draw.matrix.push(matrix);
				draw.tint.push(tint);
			}
			this.draws.push(draw);
		}
		// remember every built-in instance matrix (restored when a tree leaves the ring)
		for (let i = 0; i < this.n; i++)
		{
			const arr = this.hostArray(i);
			if (arr) for (let k = 0; k < 16; k++) this.orig[i * 16 + k] = arr[this.SL[i] * 16 + k];
		}
		this.active = true;
		this.acc = 1;
		this.lastX = 1e9;
		console.log('[Realism] procedural trees ready: ' + this.n + ' trees, near ' + st.nearDistance + ' m, draw ' + st.drawDistance + ' m');
	}

	private hostArray(i: number): Float32Array
	{
		const host = this.hosts[this.H[i]];
		if (!host || !host.mesh || host.mesh.userData.realismRemoved) return null;
		const im: any = host.mesh.instanceMatrix;
		return im && im.array ? im.array as Float32Array : null;
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		if (!this.active) return;
		const dt = unscaledTimeStep > 0 && unscaledTimeStep < 1 ? unscaledTimeStep : 0;
		this.wind.windTime.value += dt;
		this.acc += dt;
		if (this.acc < 0.2) return;
		this.acc = 0;
		const cam = this.camera();
		if (!cam) return;
		cam.getWorldPosition(this.camPos);
		const dx = this.camPos.x - this.lastX, dz = this.camPos.z - this.lastZ;
		if (dx * dx + dz * dz < 9) return;   // moved less than 3 m
		this.refresh(this.camPos.x, this.camPos.z);
	}

	/** Re-picks which trees are drawn near / mid around (px, pz). Allocation-free. */
	public refresh(px: number, pz: number): void
	{
		if (!this.active) return;
		this.lastX = px; this.lastZ = pz;
		this.stats.refreshes++;
		const st = this.settings;
		const far = st.drawDistance, far2 = far * far, near = st.nearDistance;
		// 1. candidates within the draw distance, binned by distance (counting sort, closest first)
		let nc = 0;
		const binCount = this.binCount;
		for (let b = 0; b <= BINS; b++) binCount[b] = 0;
		const gx0 = Math.max(0, Math.floor((px - far) / CELL) - this.gridX0), gx1 = Math.min(this.gridW - 1, Math.floor((px + far) / CELL) - this.gridX0);
		const gz0 = Math.max(0, Math.floor((pz - far) / CELL) - this.gridZ0), gz1 = Math.min(this.gridH - 1, Math.floor((pz + far) / CELL) - this.gridZ0);
		for (let gz = gz0; gz <= gz1; gz++)
		{
			for (let gx = gx0; gx <= gx1; gx++)
			{
				const c = gz * this.gridW + gx;
				for (let k = this.cellStart[c]; k < this.cellStart[c + 1]; k++)
				{
					const i = this.cellItems[k];
					const ddx = this.X[i] - px, ddz = this.Z[i] - pz;
					const d2 = ddx * ddx + ddz * ddz;
					if (d2 >= far2) continue;
					if (this.hostArray(i) === null) continue;   // its built-in mesh was swapped / removed
					const d = Math.sqrt(d2);
					const b = Math.min(BINS - 1, Math.floor(d / far * BINS));
					this.cand[nc] = i; this.candD[nc] = d; this.candBin[nc] = b;
					binCount[b + 1]++;
					nc++;
				}
			}
		}
		for (let b = 0; b < BINS; b++) binCount[b + 1] += binCount[b];
		for (let k = 0; k < nc; k++) this.sorted[binCount[this.candBin[k]]++] = k;
		// 2. assign tiers, closest first, within each species' caps
		const stamp = ++this.stampNow;
		let nearP = 0, nearA = 0, midP = 0, midA = 0, tris = 0;
		for (let s = 0; s < this.dirtyHosts.length; s++) this.dirtyHosts[s] = 0;
		for (let o = 0; o < nc; o++)
		{
			const k = this.sorted[o];
			const i = this.cand[k];
			const sp = this.K[i];
			const draw = this.draws[sp];
			let tier = -1;
			if (this.candD[k] < near && (sp === 0 ? nearP : nearA) < draw.cap[0]) tier = 0;
			else if ((sp === 0 ? midP : midA) < draw.cap[1]) tier = 1;
			const old = this.state[i];
			if (tier < 0)
			{
				if (old !== 0) this.restore(i);
				continue;
			}
			const slot = tier === 0 ? (sp === 0 ? nearP++ : nearA++) : (sp === 0 ? midP++ : midA++);
			this.place(i, draw, tier, slot);
			tris += this.triPer[sp][tier];
			if (old === 0) this.hide(i);
			this.state[i] = tier + 1;
			this.stamp[i] = stamp;
		}
		// 3. trees that left the ring get their built-in model back
		let na = 0;
		for (let k = 0; k < this.activeCount; k++)
		{
			const i = this.activeList[k];
			if (this.stamp[i] !== stamp) { if (this.state[i] !== 0) this.restore(i); }
		}
		for (let o = 0; o < nc; o++) { const i = this.cand[o]; if (this.stamp[i] === stamp && this.state[i] !== 0) this.activeList[na++] = i; }
		this.activeCount = na;
		// 4. counts + uploads
		for (let s = 0; s < this.draws.length; s++)
		{
			const draw = this.draws[s];
			for (let t = 0; t < 2; t++)
			{
				const c = s === 0 ? (t === 0 ? nearP : midP) : (t === 0 ? nearA : midA);
				const pair = draw.meshes[t];
				pair[0].count = c; pair[1].count = c;
				pair[0].visible = c > 0; pair[1].visible = c > 0;
				if (c > 0) { draw.matrix[t].needsUpdate = true; draw.tint[t].needsUpdate = true; }
			}
		}
		for (let h = 0; h < this.dirtyHosts.length; h++) if (this.dirtyHosts[h]) (this.hosts[h].mesh.instanceMatrix as any).needsUpdate = true;
		this.stats.near = nearP + nearA;
		this.stats.mid = midP + midA;
		this.stats.builtin = this.n - na;
		this.stats.triangles = tris;
	}

	private place(i: number, draw: SpeciesDraw, tier: number, slot: number): void
	{
		const k = draw.scale * this.S[i];
		this.tmpP.set(this.X[i], this.Y[i], this.Z[i]);
		this.tmpQ.setFromAxisAngle(this.yAxis, this.R[i]);
		this.tmpS.set(k, k * this.SY[i], k);
		this.tmpM.compose(this.tmpP, this.tmpQ, this.tmpS);
		const arr = draw.matrix[tier].array as Float32Array;
		const e = this.tmpM.elements;
		for (let q = 0; q < 16; q++) arr[slot * 16 + q] = e[q];
		(draw.tint[tier].array as Float32Array)[slot] = this.T[i];
	}

	private hide(i: number): void
	{
		const arr = this.hostArray(i);
		if (arr) { arr.set(this.zero, this.SL[i] * 16); this.dirtyHosts[this.H[i]] = 1; }
	}

	private restore(i: number): void
	{
		this.state[i] = 0;
		const arr = this.hostArray(i);
		if (!arr) return;
		const o = this.SL[i] * 16, b = i * 16;
		for (let q = 0; q < 16; q++) arr[o + q] = this.orig[b + q];
		this.dirtyHosts[this.H[i]] = 1;
	}

	/** Gives every tree its built-in model back and hides the procedural ones (toggle off). */
	public disable(): void
	{
		if (!this.active) return;
		for (let h = 0; h < this.dirtyHosts.length; h++) this.dirtyHosts[h] = 0;
		for (let k = 0; k < this.activeCount; k++) this.restore(this.activeList[k]);
		this.activeCount = 0;
		for (let h = 0; h < this.dirtyHosts.length; h++) if (this.dirtyHosts[h]) (this.hosts[h].mesh.instanceMatrix as any).needsUpdate = true;
		for (let s = 0; s < this.draws.length; s++) for (let t = 0; t < 2; t++) for (let p = 0; p < 2; p++) { this.draws[s].meshes[t][p].count = 0; this.draws[s].meshes[t][p].visible = false; }
		this.active = false;
	}

	/** Turns them back on after disable(). */
	public enable(): void
	{
		if (this.active || this.draws.length === 0) return;
		this.active = true;
		this.lastX = 1e9;
		this.acc = 1;
	}
}
