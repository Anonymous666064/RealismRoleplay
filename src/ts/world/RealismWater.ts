/*
 * RealismWater.ts  [AE]
 * ---------------------
 * New water for the sea and Lake Verano (graphics.newWater, default on). Own implementation: the Patch
 * "ocean" source (blendi-remade) could not be fetched from the sandbox, so nothing here is ported.
 *
 * Drawing (one ShaderMaterial per quality, shared by both water bodies, 2 draw calls):
 *  - Gerstner waves in the vertex shader (RealismWaterWaves.ts: 4 waves, 2 on the 'simple' / low preset),
 *    short waves fade out with distance so the coarse far grid never shimmers.
 *  - The sea is a ~3k vertex polar grid that follows the camera (dense near you, 3 km out); the lake is
 *    a dense ellipse disc. Water level = the mesh's own y (sea 0, lake data.lake.level).
 *  - Terrain heights baked once into a 513x513 luminance texture: the shader knows the water depth, so
 *    the colour goes turquoise in the shallows, the waves calm down near the shore (same factor on the
 *    CPU), foam forms on the shore and the crests, and the edge fades out. That fade also hides the old
 *    flicker where the flat lake disc lay almost in the same plane as the shallow lake bed.
 *  - Fresnel reflection of the sky (horizon = the scene's fog colour, zenith derived from it), sun
 *    specular from the main DirectionalLight (CSM light direction, Sky.sunPosition as fallback); both
 *    read every frame, so a day/night cycle is followed. Night darkens the water through uFrame.y (light).
 *  - Scene fog applied (three's fog chunks).
 *
 * Physics (the old water had none: you walked on the sea / lake bed underwater and cars drove there):
 *  - Characters on foot: slowed in water (wading / swimming, water.swimSpeed), float with the head out
 *    in deep water, falls into water are softened (no fall damage on a water landing).
 *  - Vehicles: drag in water, partial buoyancy so they sink slowly, the engine stalls deeper than
 *    water.stallDepth (Car.engineOff), back on once out of the water (never on a wrecked car).
 *  - Same wave height on the CPU as on screen (waveHeight).
 *
 * API (world as any).realismWater = { surfaceAt(x, z) -> water surface y or NaN (no water),
 *   depthAt(x, z) -> metres of water (<= 0 = dry), levelAt(x, z), stats, setWaveHeight(m) }.
 * Config: graphics.newWater (true), water.waveHeight (0.6 m), water.lakeWaves (0.3), water.physics (true),
 *   water.swimSpeed (0.45), water.stallDepth (0.7).
 */

import * as THREE from 'three';
import { waveGLSL, WaveQuery, waveQuery, shallowFactor, SHALLOW_DEPTH, SHALLOW_MIN } from './RealismWaterWaves';

export interface WaterSettings
{
	enabled: boolean;
	waveHeight: number;
	lakeWaves: number;
	physics: boolean;
	swimSpeed: number;
	stallDepth: number;
}

export function waterSettings(cfg: any): WaterSettings
{
	const g = cfg && cfg.graphics ? cfg.graphics : {};
	const w = cfg && cfg.water ? cfg.water : {};
	const num = (v: any, d: number) => (typeof v === 'number' && isFinite(v) ? v : d);
	return {
		enabled: g.newWater !== false,
		waveHeight: Math.max(0, Math.min(3, num(w.waveHeight, 0.6))),
		lakeWaves: Math.max(0, Math.min(1, num(w.lakeWaves, 0.3))),
		physics: w.physics !== false,
		swimSpeed: Math.max(0.1, Math.min(1, num(w.swimSpeed, 0.45))),
		stallDepth: Math.max(0.2, num(w.stallDepth, 0.7)),
	};
}

/** Heights packed into the depth texture: H = H_MIN + byte / 255 * H_RANGE (0.24 m steps). */
const H_MIN = -16, H_RANGE = 60;

// ---------------------------------------------------------------------------- shaders

const COMMON = `
uniform vec2 uFrame;   // x = time, y = light (a vec2: writing its fields allocates nothing)
#define uTime uFrame.x
uniform float uAmp;
uniform sampler2D uTerrain;
uniform vec4 uMap;      // uv = p * uMap.zw + uMap.xy
uniform vec2 uHRange;   // H_MIN, H_RANGE
float terrainH(vec2 p) {
	vec2 uv = p * uMap.zw + uMap.xy;
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return -100.0;
	return uHRange.x + texture2D(uTerrain, uv).r * uHRange.y;
}
float shallowF(float d) { return mix(${SHALLOW_MIN.toFixed(3)}, 1.0, clamp(d / ${SHALLOW_DEPTH.toFixed(1)}, 0.0, 1.0)); }
`;

function vertexShader(waves: number): string
{
	return COMMON + waveGLSL(waves) + `
attribute float aAmp;
varying vec3 vW;
varying vec3 vN;
varying float vCrest;
varying float vLevel;
#include <fog_pars_vertex>
void main() {
	vec4 wp = modelMatrix * vec4(position, 1.0);
	float level = modelMatrix[3].y;
	float amp = uAmp * aAmp;
#ifdef VTF
	amp *= shallowF(level - terrainH(wp.xz));
#endif
	vec3 nrm = vec3(0.0, 1.0, 0.0);
	vec3 o = gerstner(wp.xz, uTime, amp, length(wp.xz - cameraPosition.xz), nrm);
	wp.xyz += o;
	vW = wp.xyz;
	vN = nrm;
	vCrest = o.y / max(amp, 0.001);
	vLevel = level;
	vec4 mvPosition = viewMatrix * wp;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`;
}

const FRAGMENT = COMMON + `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uDeep;
uniform vec3 uShallow;
#define uLight uFrame.y
varying vec3 vW;
varying vec3 vN;
varying float vCrest;
varying float vLevel;
#include <fog_pars_fragment>
void main() {
	float depth = vLevel - terrainH(vW.xz);
	vec3 toCam = cameraPosition - vW;
	float camDist = length(toCam);
	vec3 V = toCam / max(camDist, 0.001);
	vec3 N = normalize(vN);
#ifdef DETAIL
	vec2 q = vW.xz * 0.37 + uTime * vec2(0.61, 0.43);
	vec2 q2 = vW.xz * 0.89 - uTime * vec2(0.29, 0.71);
	float df = 0.09 * clamp(1.0 - camDist / 140.0, 0.0, 1.0);
	N = normalize(N + df * vec3(sin(q.x) + sin(q2.y * 1.3), 0.0, cos(q.y) + cos(q2.x * 1.1)));
#endif
	float nv = dot(N, V);
	if (nv < 0.02) { N = normalize(N + V * (0.02 - nv)); nv = 0.02; }
	float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
	vec3 R = reflect(-V, N);
	R.y = abs(R.y);
	vec3 sky = mix(uHorizon, uZenith, sqrt(clamp(R.y, 0.0, 1.0)));
	float deep = clamp(depth / 6.0, 0.0, 1.0);
	vec3 col = mix(uShallow, uDeep, deep) * uLight;
	col = mix(col, sky, F);
	float rs = max(dot(R, uSunDir), 0.0);
	col += uSunColor * (pow(rs, 220.0) * 3.0 + pow(rs, 20.0) * 0.12);
	float shore = 1.0 - smoothstep(0.0, 1.2, depth);
	float foam = shore * (0.55 + 0.45 * sin(depth * 8.0 - uTime * 2.1 + vW.x * 0.21 + vW.z * 0.17));
#ifdef FOAM
	float speck = 0.5 + 0.5 * sin(vW.x * 1.7 + sin(vW.z * 1.3 + uTime)) * sin(vW.z * 1.9 - uTime * 0.7);
	foam += smoothstep(0.6, 1.0, vCrest) * (0.35 + 0.65 * speck) * 0.8;
#endif
	col = mix(col, vec3(0.92, 0.96, 0.97) * max(uLight, 0.15), clamp(foam, 0.0, 1.0) * 0.75);
	float alpha = mix(0.74, 0.97, max(F, deep)) * smoothstep(-0.02, 0.8, depth);
	gl_FragColor = vec4(col, alpha);
	#include <fog_fragment>
}
`;

// ---------------------------------------------------------------------------- geometry

/** Polar grid for the sea: `rings` rings from r0 to r1 (exponential), `segs` around. Local XZ, y = 0. */
export function seaGrid(rings: number, segs: number, r0: number, r1: number): THREE.BufferGeometry
{
	const nv = 1 + rings * segs;
	const pos = new Float32Array(nv * 3);
	const g = Math.pow(r1 / r0, 1 / Math.max(1, rings - 1));
	let v = 1;
	for (let i = 0; i < rings; i++)
	{
		const r = r0 * Math.pow(g, i);
		for (let j = 0; j < segs; j++, v++)
		{
			const a = (j / segs) * Math.PI * 2;
			pos[v * 3] = Math.cos(a) * r;
			pos[v * 3 + 2] = Math.sin(a) * r;
		}
	}
	return discIndex(pos, rings, segs);
}

/** Ellipse disc for the lake: uniform rings out to (rx, rz). */
export function lakeGrid(rings: number, segs: number, rx: number, rz: number): THREE.BufferGeometry
{
	const nv = 1 + rings * segs;
	const pos = new Float32Array(nv * 3);
	let v = 1;
	for (let i = 0; i < rings; i++)
	{
		const t = (i + 1) / rings;
		for (let j = 0; j < segs; j++, v++)
		{
			const a = (j / segs) * Math.PI * 2;
			pos[v * 3] = Math.cos(a) * rx * t;
			pos[v * 3 + 2] = Math.sin(a) * rz * t;
		}
	}
	return discIndex(pos, rings, segs);
}

function discIndex(pos: Float32Array, rings: number, segs: number): THREE.BufferGeometry
{
	const idx: number[] = [];
	// centre fan (CCW seen from above so the face points up)
	for (let j = 0; j < segs; j++) idx.push(0, 1 + (j + 1) % segs, 1 + j);
	for (let i = 0; i < rings - 1; i++)
	{
		const a0 = 1 + i * segs, b0 = 1 + (i + 1) * segs;
		for (let j = 0; j < segs; j++)
		{
			const j1 = (j + 1) % segs;
			idx.push(a0 + j, a0 + j1, b0 + j);
			idx.push(a0 + j1, b0 + j1, b0 + j);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
	geo.setIndex(idx);
	const nv = pos.length / 3;
	const n = new Float32Array(nv * 3);
	for (let i = 0; i < nv; i++) n[i * 3 + 1] = 1;
	geo.setAttribute('normal', new THREE.BufferAttribute(n, 3));
	return geo;
}

function setAmp(geo: THREE.BufferGeometry, amp: number): void
{
	const nv = geo.getAttribute('position').count;
	const a = new Float32Array(nv);
	a.fill(amp);
	geo.setAttribute('aAmp', new THREE.BufferAttribute(a, 1));
}

/** Terrain heights -> luminance texture (one byte per sample). */
export function terrainTexture(heights: Float32Array): THREE.DataTexture
{
	const verts = Math.round(Math.sqrt(heights.length));
	const bytes = new Uint8Array(verts * verts);
	for (let i = 0; i < bytes.length; i++)
	{
		const v = (heights[i] - H_MIN) / H_RANGE;
		bytes[i] = Math.max(0, Math.min(255, Math.round(v * 255)));
	}
	const tex = new THREE.DataTexture(bytes, verts, verts, (THREE as any).LuminanceFormat, THREE.UnsignedByteType);
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearFilter;
	tex.wrapS = THREE.ClampToEdgeWrapping;
	tex.wrapT = THREE.ClampToEdgeWrapping;
	tex.generateMipmaps = false;
	tex.needsUpdate = true;
	return tex;
}

// ---------------------------------------------------------------------------- materials

export function makeWaterMaterial(uniforms: any, quality: 'full' | 'simple', vtf: boolean): THREE.ShaderMaterial
{
	const defines: any = {};
	if (vtf) defines.VTF = '';
	if (quality === 'full') { defines.DETAIL = ''; defines.FOAM = ''; }
	const m = new THREE.ShaderMaterial({
		uniforms: uniforms,
		vertexShader: vertexShader(quality === 'full' ? 4 : 2),
		fragmentShader: FRAGMENT,
		defines: defines,
		transparent: true,
		fog: true,
	});
	m.name = 'realismWater_' + quality;
	return m;
}

function makeUniforms(tex: THREE.Texture, half: number, cell: number, verts: number, amp: number): any
{
	const scale = 1 / (cell * verts);
	const off = half * scale + 0.5 / verts;
	const T: any = THREE;
	return T.UniformsUtils.merge([T.UniformsLib.fog, {
		uFrame: { value: new THREE.Vector2(0, 1) },
		uAmp: { value: amp },
		uTerrain: { value: null },
		uMap: { value: new THREE.Vector4(off, off, scale, scale) },
		uHRange: { value: new THREE.Vector2(H_MIN, H_RANGE) },
		uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.5).normalize() },
		uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
		uHorizon: { value: new THREE.Color(0.62, 0.74, 0.86) },
		uZenith: { value: new THREE.Color(0.25, 0.45, 0.75) },
		uDeep: { value: new THREE.Color(0.02, 0.10, 0.15) },
		uShallow: { value: new THREE.Color(0.10, 0.36, 0.38) },
	}]);
}

// ---------------------------------------------------------------------------- system

/** Builds the new water (meshes + materials + the updater). Returns the WaterSet RealismPerformance swaps. */
export function buildNewWater(ctx: any): { meshes: THREE.Mesh[]; shaderMats: THREE.Material[]; oceans: any[]; simple: THREE.Material; system: RealismWaterSystem }
{
	const world = ctx.world, data = ctx.data;
	const s = waterSettings(ctx.cfg);
	const verts = Math.round(Math.sqrt(data.heights.length));
	const cell = 4, half = (verts - 1) * cell / 2;   // RealismMapData: CELL 4 m, HALF = (VERTS - 1) * CELL / 2
	const tex = terrainTexture(data.heights);
	const uniforms = makeUniforms(tex, half, cell, verts, s.waveHeight);
	uniforms.uTerrain.value = tex;   // after merge (merge clones textures)
	let vtf = true;
	try { const r: any = world.renderer; if (r && r.capabilities && r.capabilities.vertexTextures === false) vtf = false; } catch (e) { /* keep */ }
	const full = makeWaterMaterial(uniforms, 'full', vtf);
	const simple = makeWaterMaterial(uniforms, 'simple', vtf);

	const seaGeo = seaGrid(44, 72, 1.5, 3000);
	setAmp(seaGeo, 1);
	const sea = new THREE.Mesh(seaGeo, full);
	sea.frustumCulled = false;
	sea.renderOrder = -1;          // under the other transparent things (fire, glass)
	sea.position.set(0, 0, 0);
	sea.name = 'realismSea';
	world.graphicsWorld.add(sea);

	const L = data.lake;
	const lakeGeo = lakeGrid(48, 72, L.rx * 1.12, L.rz * 1.12);
	setAmp(lakeGeo, s.lakeWaves);
	const lake = new THREE.Mesh(lakeGeo, full);
	lake.position.set(L.x, L.level, L.z);
	lake.renderOrder = -1;
	lake.name = 'realismLake';
	world.graphicsWorld.add(lake);

	const system = new RealismWaterSystem(ctx, s, uniforms, sea, [full, simple]);
	world.registerUpdatable(system);
	(world as any).realismWater = system.api;
	return { meshes: [sea, lake], shaderMats: [full, full], oceans: [], simple: simple, system: system };
}

interface CharWater { base: number; set: number; }
/** Scratch point (own class: unboxed double fields). */
class WP3 { public x = 0.5; public y = 0.5; public z = 0.5; }

export class RealismWaterSystem
{
	public updateOrder: number = 9.2;
	public time = 0.5;
	public stats = { swimming: 0, carsInWater: 0, stalled: 0 };
	private dt = 0.5;
	// query in / out (see query())
	private qx = 0.5; private qz = 0.5; private qLevel = 0.5; private qDepth = 0.5; private qSurf = 0.5;
	private wq = new WaveQuery();
	private heights: Float32Array;
	private verts: number;
	private cell = 4;
	private half: number;
	private lake: any;
	private sunSearches = 0;
	public api: any;

	private ctx: any;
	private s: WaterSettings;
	private u: any;
	private sea: THREE.Mesh;
	private mats: THREE.ShaderMaterial[];
	private sun: THREE.DirectionalLight = null;
	private sunSearchT = 0;
	private v1 = new WP3();
	private chars = new Map<any, CharWater>();
	private stalledCars = new Set<any>();

	constructor(ctx: any, s: WaterSettings, uniforms: any, sea: THREE.Mesh, mats: THREE.ShaderMaterial[])
	{
		this.ctx = ctx;
		this.time = 0;
		this.s = s;
		this.u = uniforms;
		this.heights = ctx.data.heights;
		this.verts = Math.round(Math.sqrt(this.heights.length));
		this.half = (this.verts - 1) * this.cell / 2;
		this.lake = ctx.data.lake;
		this.sea = sea;
		this.mats = mats;
		this.api = {
			surfaceAt: (x: number, z: number): number => this.surfaceAt(x, z),
			depthAt: (x: number, z: number): number => this.depthAt(x, z),
			levelAt: (x: number, z: number): number => this.levelAt(x, z),
			setWaveHeight: (m: number): void => { this.s.waveHeight = Math.max(0, Math.min(3, Number(m) || 0)); this.u.uAmp.value = this.s.waveHeight; },
			stats: this.stats,
			settings: this.s,
		};
	}

	/** Still-water level here: the lake's inside its ellipse, else the sea (0). */
	public levelAt(x: number, z: number): number
	{
		this.qx = x; this.qz = z; this.query();
		return this.qLevel;
	}

	/** Metres of still water above the terrain (<= 0: dry land). */
	public depthAt(x: number, z: number): number
	{
		this.qx = x; this.qz = z; this.query();
		return this.qDepth;
	}

	/** Moving water surface y at (x, z), or NaN where there is no water. Same waves as on screen. */
	public surfaceAt(x: number, z: number): number
	{
		this.qx = x; this.qz = z; this.query();
		return this.qSurf;
	}

	/**
	 * Water at (this.qx, this.qz) into qLevel / qDepth / qSurf (NaN = dry). The per-frame form of the
	 * API above: no float arguments or return values (V8 boxes those), no allocation.
	 */
	private query(): void
	{
		const x = this.qx, z = this.qz;
		const L = this.lake;
		const lx = (x - L.x) / (L.rx * 1.12), lz = (z - L.z) / (L.rz * 1.12);
		const inLake = lx * lx + lz * lz < 1;
		const level = inLake ? L.level : 0;
		// terrain height: same bilinear triangle split as RealismMapData.heightAt / the physics heightfield
		const H = this.heights, V = this.verts, res = V - 1;
		let fx = (x + this.half) / this.cell, fz = (z + this.half) / this.cell;
		fx = fx < 0 ? 0 : (fx > res - 1e-6 ? res - 1e-6 : fx);
		fz = fz < 0 ? 0 : (fz > res - 1e-6 ? res - 1e-6 : fz);
		const gx = Math.floor(fx), gz = Math.floor(fz), tx = fx - gx, tz = fz - gz;
		const h00 = H[gz * V + gx], h10 = H[gz * V + gx + 1], h01 = H[(gz + 1) * V + gx], h11 = H[(gz + 1) * V + gx + 1];
		const ground = tx >= tz ? h00 + (h10 - h00) * tx + (h11 - h10) * tz : h00 + (h11 - h01) * tx + (h01 - h00) * tz;
		const depth = level - ground;
		this.qLevel = level;
		this.qDepth = depth;
		if (!(depth > 0)) { this.qSurf = NaN; return; }
		const q = this.wq;
		q.x = x; q.z = z; q.t = this.time;
		const st = depth / SHALLOW_DEPTH;
		const shallow = st <= 0 ? SHALLOW_MIN : (st >= 1 ? 1 : SHALLOW_MIN + (1 - SHALLOW_MIN) * st);
		q.amp = this.s.waveHeight * (inLake ? this.s.lakeWaves : 1) * shallow;
		waveQuery(q);
		this.qSurf = level + q.y;
	}

	public update(timeStep: number): void
	{
		const ts = timeStep > 0 ? timeStep : 0;
		this.dt = ts < 0.1 ? ts : 0.1;
		this.time += this.dt;
		const u = this.u;
		u.uFrame.value.x = this.time;
		const world = this.ctx.world;
		const cam = world.camera;
		// sea follows the camera (1 m snap; the waves are in world space)
		if (cam)
		{
			const sp = this.sea.position, rx = Math.round(cam.position.x), rz = Math.round(cam.position.z);
			if (sp.x !== rx || sp.z !== rz) { sp.x = rx; sp.y = 0; sp.z = rz; }
		}
		// the CPU uses as many waves as the material drawing the sea (RealismPerformance may swap it)
		this.wq.count = this.sea.material === this.mats[1] ? 2 : 4;
		this.updateLighting();
		if (this.s.physics) { this.updateCharacters(); this.updateVehicles(); }
	}

	/** Sun direction + colour from the main DirectionalLight, sky colours from the fog. Allocation-free. */
	private updateLighting(): void
	{
		const world = this.ctx.world;
		const u = this.u;
		const dir = this.v1;
		let have = false, intensity = 1;
		const sky: any = world.sky;
		if (!this.sun && this.sunSearches < 30)
		{
			this.sunSearchT -= this.dt;
			if (this.sunSearchT <= 0) { this.sunSearchT = 2; this.sunSearches++; this.findSun(); }
		}
		const L: any = this.sun;
		if (L && L.target)
		{
			L.updateMatrixWorld();
			L.target.updateMatrixWorld();
			const a = L.matrixWorld.elements, b = L.target.matrixWorld.elements;
			dir.x = a[12] - b[12]; dir.y = a[13] - b[13]; dir.z = a[14] - b[14];
			if (dir.x * dir.x + dir.y * dir.y + dir.z * dir.z > 1e-8) { have = true; intensity = L.intensity; u.uSunColor.value.copy(L.color); }
		}
		if (!have && sky && sky.csm && sky.csm.lightDirection)
		{
			const d = sky.csm.lightDirection; dir.x = -d.x; dir.y = -d.y; dir.z = -d.z;
			have = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z > 1e-8;
		}
		if (!have && sky && sky.sunPosition)
		{
			const d = sky.sunPosition; dir.x = d.x; dir.y = d.y; dir.z = d.z;
			have = dir.x * dir.x + dir.y * dir.y + dir.z * dir.z > 1e-8;
		}
		if (!have) { dir.x = 0.3; dir.y = 0.8; dir.z = 0.5; }
		const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
		dir.x /= len; dir.y /= len; dir.z /= len;
		const sd = u.uSunDir.value; sd.x = dir.x; sd.y = dir.y; sd.z = dir.z;
		const up = dir.y;
		const d0 = up * 4 + 0.1, day = d0 < 0 ? 0 : (d0 > 1 ? 1 : d0);
		const sc = u.uSunColor.value;
		if (!have || !L) { sc.r = 1; sc.g = 0.93; sc.b = 0.82; }
		const k = day * (intensity < 0 ? 0 : (intensity > 1.5 ? 1.5 : intensity));
		sc.r *= k; sc.g *= k; sc.b *= k;
		const l0 = 0.22 + up * 1.3;
		u.uFrame.value.y = Math.max(0.1, Math.min(1, l0));
		const fog: any = world.graphicsWorld ? world.graphicsWorld.fog : null;
		const h = u.uHorizon.value;
		if (fog && fog.color) h.copy(fog.color);
		else { const lv = u.uFrame.value.y; h.r = 0.62 * lv; h.g = 0.74 * lv; h.b = 0.86 * lv; }
		const z = u.uZenith.value, zb = h.b * 0.95 + 0.04;
		z.r = h.r * 0.45; z.g = h.g * 0.62; z.b = zb > 1 ? 1 : zb;
		// three's fog uniforms follow the scene fog automatically (fog: true)
	}

	private findSun(): void
	{
		const scene = this.ctx.world.graphicsWorld;
		if (!scene || !scene.traverse) return;
		let best: any = null;
		scene.traverse((o: any) => { if (o.isDirectionalLight && (!best || o.intensity > best.intensity)) best = o; });
		this.sun = best;
	}

	private updateCharacters(): void
	{
		const dt = this.dt;
		const world = this.ctx.world;
		const list: any[] = world.characters || [];
		let swimming = 0;
		for (let i = 0; i < list.length; i++)
		{
			const ch = list[i];
			const cap = ch.characterCapsule;
			const body = cap ? cap.body : null;
			if (!body || ch.isDead || ch.occupyingSeat || ch.controlledObject !== undefined || ch.vehicleEntryInstance)
			{
				this.leaveWater(ch);
				continue;
			}
			const p = body.position;
			this.qx = p.x; this.qz = p.z; this.query();
			const surf = this.qSurf;
			const scale = ch.playerScale || 1;
			const feet = p.y - 0.57 * scale;          // capsule centre to the soles (rayCastLength)
			const sub = isNaN(surf) ? -1 : surf - feet;
			if (sub <= 0.25 * scale) { this.leaveWater(ch); continue; }
			swimming++;
			// slow down: wading (knee deep) to swimming (chest deep)
			const deepness = Math.min(1, (sub - 0.25 * scale) / (1.1 * scale));
			const f = 1 - (1 - this.s.swimSpeed) * deepness;
			let st = this.chars.get(ch);
			if (!st) { st = { base: ch.moveSpeed, set: -1 }; this.chars.set(ch, st); }
			else if (ch.moveSpeed !== st.set) st.base = ch.moveSpeed;   // someone else changed it (player scale)
			st.set = st.base * f;
			ch.moveSpeed = st.set;
			const v = body.velocity;
			// soften falls into water (no fall damage on a water landing)
			if (v.y < -3) v.y += (-3 - v.y) * Math.min(1, dt * 12);
			// float: keep the head out of deep water (chest at the surface)
			const floatY = surf - 1.15 * scale + 0.57 * scale;    // capsule centre when floating
			if (p.y < floatY)
			{
				const want = Math.min(2.5, (floatY - p.y) * 3);
				if (v.y < want) v.y += (want - v.y) * Math.min(1, dt * 6);
			}
			v.x *= 1 - Math.min(0.5, dt * 1.5 * deepness);
			v.z *= 1 - Math.min(0.5, dt * 1.5 * deepness);
		}
		this.stats.swimming = swimming;
	}

	private leaveWater(ch: any): void
	{
		if (this.chars.size === 0) return;
		const st = this.chars.get(ch);
		if (!st) return;
		if (ch.moveSpeed === st.set) ch.moveSpeed = st.base;
		this.chars.delete(ch);
	}

	private updateVehicles(): void
	{
		const dt = this.dt;
		const world = this.ctx.world;
		const list: any[] = world.vehicles || [];
		let n = 0;
		for (let i = 0; i < list.length; i++)
		{
			const car = list[i];
			const body = car.collision;
			if (!body || !(body.mass > 0)) continue;
			const p = body.position;
			this.qx = p.x; this.qz = p.z; this.query();
			const surf = this.qSurf;
			const sub = isNaN(surf) ? -1 : surf - (p.y - 0.45);
			if (sub <= 0.05)
			{
				if (this.stalledCars.size && this.stalledCars.has(car)) this.unstall(car);
				continue;
			}
			n++;
			const v = body.velocity;
			const s = Math.min(1, sub / 1.4);
			// drag (water is ~800x denser than air) and partial buoyancy: cars sink slowly
			const drag = Math.min(0.9, dt * (0.6 + 2.2 * s));
			v.x *= 1 - drag; v.z *= 1 - drag;
			if (v.y < 0) v.y *= 1 - Math.min(0.9, dt * 3 * s);
			v.y += 9.81 * 0.55 * s * dt;
			const av = body.angularVelocity;
			av.x *= 1 - drag * 0.5; av.y *= 1 - drag * 0.5; av.z *= 1 - drag * 0.5;
			if (sub > this.s.stallDepth && !this.stalledCars.has(car) && car.engineOff !== true)
			{
				this.stalledCars.add(car);
				car.engineOff = true;
				try { if (typeof car.applyEngineForce === 'function') car.applyEngineForce(0); } catch (e) { /* ignore */ }
			}
		}
		this.stats.carsInWater = n;
		this.stats.stalled = this.stalledCars.size;
	}

	private unstall(car: any): void
	{
		this.stalledCars.delete(car);
		if (!car.realismWrecked) car.engineOff = false;
	}
}
