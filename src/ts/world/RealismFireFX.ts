/*
 * RealismFireFX.ts  [AE]
 * ----------------------
 * Pooled camera-facing particles for vehicle smoke, fire and explosions. Own implementation (the Patch
 * "fire" source could not be fetched from the sandbox).
 *
 *  - Two pools, one draw call each: additive (flames, fireballs, embers, the flash) and alpha-blended
 *    (grey smoke, black smoke, dark debris). Instanced quads (InstancedBufferGeometry) billboarded in
 *    the vertex shader; one shared animated flame shader (soft value noise scrolling upwards).
 *  - Struct-of-arrays in Float32Arrays sized once; push() fills a free slot from a reusable template,
 *    step() integrates and compacts (swap with the last live particle). A full pool drops new particles.
 *  - No per-frame allocation, and no floating point arguments or return values on the hot path (V8 boxes
 *    those when a call is not inlined): frame values and emitter positions are passed in fields.
 *  - quality (0..1) scales emission (the low preset uses 0.5).
 */

import * as THREE from 'three';

export const K_FLAME = 0, K_FIREBALL = 1, K_EMBER = 2, K_FLASH = 3;     // additive pool
export const K_SMOKE = 4, K_BLACK = 5, K_DEBRIS = 6;                     // alpha pool

const VERT = `
uniform vec2 uFrame;   // x = time, y = light (a vec2: writing its fields allocates nothing)
#define uTime uFrame.x
attribute vec3 iPos;
attribute vec4 iData;   // size, age 0..1, kind, seed
varying vec2 vUv;
varying float vAge;
varying float vKind;
varying float vSeed;
void main() {
	vUv = uv;
	vAge = iData.y; vKind = iData.z; vSeed = iData.w;
	vec2 q;
	if (iData.z < 0.5) {
		q = position.xy * iData.x * vec2(0.75, 1.3);          // flames stand upright
	} else {
		float ang = iData.w * 6.2831 + iData.y * (fract(iData.w * 7.31) - 0.5) * 3.0;
		float c = cos(ang), s = sin(ang);
		q = vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iData.x;
	}
	vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
	vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
	vec3 wp = iPos + right * q.x + up * q.y;
	gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const NOISE = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

const FRAG_ADD = `
uniform vec2 uFrame;   // x = time, y = light (a vec2: writing its fields allocates nothing)
#define uTime uFrame.x
varying vec2 vUv;
varying float vAge;
varying float vKind;
varying float vSeed;
` + NOISE + `
void main() {
	vec2 p = vUv * 2.0 - 1.0;
	float r = length(p);
	vec3 col; float a;
	if (vKind < 0.5) {
		float h = p.y * 0.5 + 0.5;                                   // 0 bottom .. 1 top
		vec2 fp = vec2(p.x * (1.0 + 0.9 * h), p.y * 0.8 + 0.1);
		float n = vnoise(vec2(p.x * 2.6 + vSeed * 13.0, p.y * 2.1 - uTime * 3.6 + vSeed * 7.0));
		float shape = 1.0 - smoothstep(0.2, 1.0, length(fp) + (n - 0.5) * 0.75);
		float hot = clamp(1.0 - vAge * 1.3 - h * 0.55, 0.0, 1.0);
		col = mix(vec3(0.75, 0.1, 0.02), mix(vec3(1.0, 0.5, 0.1), vec3(1.0, 0.9, 0.55), hot), clamp(hot * 1.4 + 0.15, 0.0, 1.0));
		a = shape * (1.0 - vAge) * smoothstep(0.0, 0.1, vAge);
	} else if (vKind < 1.5) {
		float n = vnoise(p * 2.3 + vSeed * 11.0 + uTime * 0.9);
		float shape = 1.0 - smoothstep(0.3, 1.0, r + (n - 0.5) * 0.65);
		float hot = clamp(1.0 - vAge * 1.7, 0.0, 1.0);
		col = mix(vec3(0.45, 0.07, 0.02), mix(vec3(1.0, 0.42, 0.07), vec3(1.0, 0.95, 0.75), hot), clamp(hot * 1.3, 0.0, 1.0));
		a = shape * (1.0 - vAge * vAge);
	} else if (vKind < 2.5) {
		a = (1.0 - smoothstep(0.0, 1.0, r)) * (1.0 - vAge);
		col = vec3(1.0, 0.62, 0.22) * 1.6;
	} else {
		float f = 1.0 - smoothstep(0.0, 1.0, r);
		a = f * f * (1.0 - vAge);
		col = vec3(1.0, 0.86, 0.6) * 2.0;
	}
	if (a < 0.004) discard;
	gl_FragColor = vec4(col, a);
}
`;

const FRAG_SMOKE = `
uniform vec2 uFrame;
#define uTime uFrame.x
#define uLight uFrame.y
varying vec2 vUv;
varying float vAge;
varying float vKind;
varying float vSeed;
` + NOISE + `
void main() {
	vec2 p = vUv * 2.0 - 1.0;
	float r = length(p);
	vec3 col; float a;
	if (vKind < 6.5 && vKind > 5.5) {
		a = step(max(abs(p.x), abs(p.y * 1.4)), 0.75) * (1.0 - smoothstep(0.7, 1.0, vAge));
		col = vec3(0.05, 0.045, 0.04);
	} else {
		float n = vnoise(p * 2.0 + vSeed * 17.0 + vec2(0.0, -uTime * 0.35));
		float shape = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.55);
		float fade = smoothstep(0.0, 0.12, vAge) * (1.0 - vAge);
		bool black = vKind > 4.5;
		col = black ? vec3(0.07, 0.065, 0.06) : vec3(0.5, 0.5, 0.52);
		a = shape * fade * (black ? 0.8 : 0.5);
	}
	col *= max(uLight, 0.18);
	if (a < 0.004) discard;
	gl_FragColor = vec4(col, a);
}
`;

const _rs = new Int32Array([0x2545f491]);
/**
 * Uniform random in [0, 1): xorshift32 on an Int32Array. Used on the per-frame path in place of
 * Math.random, which costs a heap number per call in current V8 (this one allocates nothing).
 */
export function rand(): number
{
	let s = _rs[0];
	s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
	_rs[0] = s;
	return (s >>> 0) * 2.3283064365386963e-10;
}

/** 16 random numbers refilled by fillRand(): a call that returns nothing boxes nothing. */
export const RND = new Float64Array(16);
export function fillRand(): void
{
	let s = _rs[0];
	for (let i = 0; i < 16; i++)
	{
		s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
		RND[i] = (s >>> 0) * 2.3283064365386963e-10;
	}
	_rs[0] = s;
}

/** One particle's start values. Fields start as non-integers so V8 keeps them as unboxed doubles. */
export class ParticleTemplate
{
	public kind = 0.5; public x = 0.5; public y = 0.5; public z = 0.5;
	public vx = 0.5; public vy = 0.5; public vz = 0.5;
	public life = 0.5; public s0 = 0.5; public s1 = 0.5; public grav = 0.5; public drag = 0.5;
}

export class ParticlePool
{
	public cap: number;
	public n = 0;
	public mesh: THREE.Mesh;
	public geo: any;
	public dropped = 0;
	/** seconds this step (set before step()) */
	public dt = 0.5;
	private nextSeed = 0.5;
	public px: Float32Array; public py: Float32Array; public pz: Float32Array;
	public vx: Float32Array; public vy: Float32Array; public vz: Float32Array;
	public age: Float32Array; public life: Float32Array;
	public s0: Float32Array; public s1: Float32Array;
	public kind: Float32Array; public seed: Float32Array;
	public grav: Float32Array; public drag: Float32Array;
	private iPos: THREE.InstancedBufferAttribute;
	private iData: THREE.InstancedBufferAttribute;

	constructor(cap: number, material: THREE.ShaderMaterial, name: string)
	{
		this.cap = cap;
		const F = () => new Float32Array(cap);
		this.px = F(); this.py = F(); this.pz = F();
		this.vx = F(); this.vy = F(); this.vz = F();
		this.age = F(); this.life = F(); this.s0 = F(); this.s1 = F();
		this.kind = F(); this.seed = F(); this.grav = F(); this.drag = F();
		const geo: any = new (THREE as any).InstancedBufferGeometry();
		const quad = new THREE.PlaneBufferGeometry(1, 1);
		geo.setIndex(quad.index);
		geo.setAttribute('position', quad.getAttribute('position'));
		geo.setAttribute('uv', quad.getAttribute('uv'));
		this.iPos = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
		this.iData = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
		dynamic(this.iPos); dynamic(this.iData);
		geo.setAttribute('iPos', this.iPos);
		geo.setAttribute('iData', this.iData);
		setCount(geo, 0);
		this.geo = geo;
		this.mesh = new THREE.Mesh(geo, material);
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.name = name;
	}

	/** Adds a particle from the template. Returns false (and counts a drop) when the pool is full. */
	public push(t: ParticleTemplate): boolean
	{
		if (this.n >= this.cap) { this.dropped++; return false; }
		const i = this.n++;
		this.px[i] = t.x; this.py[i] = t.y; this.pz[i] = t.z;
		this.vx[i] = t.vx; this.vy[i] = t.vy; this.vz[i] = t.vz;
		this.age[i] = 0; this.life[i] = t.life > 0.02 ? t.life : 0.02;
		this.s0[i] = t.s0; this.s1[i] = t.s1;
		this.kind[i] = t.kind; const sd = this.nextSeed + 0.6180339887; this.nextSeed = sd >= 1 ? sd - 1 : sd; this.seed[i] = this.nextSeed;   // golden-ratio sequence: well spread, no random call
		this.grav[i] = t.grav; this.drag[i] = t.drag;
		return true;
	}

	public clear(): void { this.n = 0; setCount(this.geo, 0); this.mesh.visible = false; }

	/** Integrates this.dt seconds, removes dead particles, uploads the live ones. */
	public step(): void
	{
		const dt = this.dt;
		let i = 0;
		while (i < this.n)
		{
			const a = this.age[i] + dt / this.life[i];
			if (a >= 1) { this.n--; this.move(this.n, i); continue; }
			this.age[i] = a;
			const d0 = 1 - this.drag[i] * dt, d = d0 > 0 ? d0 : 0;
			this.vy[i] += this.grav[i] * dt;
			this.vx[i] *= d; this.vy[i] *= d; this.vz[i] *= d;
			this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
			i++;
		}
		const P = this.iPos.array as Float32Array, D = this.iData.array as Float32Array;
		for (let k = 0; k < this.n; k++)
		{
			P[k * 3] = this.px[k]; P[k * 3 + 1] = this.py[k]; P[k * 3 + 2] = this.pz[k];
			const t = this.age[k];
			D[k * 4] = this.s0[k] + (this.s1[k] - this.s0[k]) * t;
			D[k * 4 + 1] = t; D[k * 4 + 2] = this.kind[k]; D[k * 4 + 3] = this.seed[k];
		}
		if (this.n > 0) { this.iPos.needsUpdate = true; this.iData.needsUpdate = true; }
		this.geo.maxInstancedCount = this.n;
		this.geo.instanceCount = this.n;
		this.mesh.visible = this.n > 0;
	}

	/** Copies particle `from` into slot `to` (compaction). */
	private move(from: number, to: number): void
	{
		if (from === to) return;
		this.px[to] = this.px[from]; this.py[to] = this.py[from]; this.pz[to] = this.pz[from];
		this.vx[to] = this.vx[from]; this.vy[to] = this.vy[from]; this.vz[to] = this.vz[from];
		this.age[to] = this.age[from]; this.life[to] = this.life[from];
		this.s0[to] = this.s0[from]; this.s1[to] = this.s1[from];
		this.kind[to] = this.kind[from]; this.seed[to] = this.seed[from];
		this.grav[to] = this.grav[from]; this.drag[to] = this.drag[from];
	}
}

function dynamic(a: any): void
{
	if (typeof a.setUsage === 'function' && (THREE as any).DynamicDrawUsage !== undefined) a.setUsage((THREE as any).DynamicDrawUsage);
	else a.dynamic = true;
}

/** r113 calls it maxInstancedCount, newer three instanceCount: set both. */
function setCount(geo: any, n: number): void
{
	geo.maxInstancedCount = n;
	geo.instanceCount = n;
}

export class FireFX
{
	public add: ParticlePool;
	public smoke: ParticlePool;
	public uniforms = { uFrame: { value: new THREE.Vector2(0, 1) } };
	public quality = 1;
	/** frame values, set before step() */
	public dt = 0.5; public time = 0.5; public light = 0.5;
	/** emitter position + size, set before flame() / smokePuff() / explosion() */
	public x = 0.5; public y = 0.5; public z = 0.5; public size = 0.5;
	private t = new ParticleTemplate();

	constructor(scene: THREE.Object3D, addCap: number = 256, smokeCap: number = 192)
	{
		const addMat = new THREE.ShaderMaterial({
			uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG_ADD,
			transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
		});
		addMat.name = 'realismFireAdd';
		const smokeMat = new THREE.ShaderMaterial({
			uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG_SMOKE,
			transparent: true, depthWrite: false,
		});
		smokeMat.name = 'realismFireSmoke';
		this.add = new ParticlePool(addCap, addMat, 'realismFireAdd');
		this.smoke = new ParticlePool(smokeCap, smokeMat, 'realismFireSmoke');
		this.smoke.mesh.renderOrder = 2;
		this.add.mesh.renderOrder = 3;      // fire glows over its own smoke
		if (scene) { scene.add(this.smoke.mesh); scene.add(this.add.mesh); }
	}

	/** Steps both pools by this.dt; this.time / this.light feed the shaders. */
	public step(): void
	{
		const f = this.uniforms.uFrame.value;
		f.x = this.time;
		f.y = this.light;
		this.add.dt = this.dt;
		this.smoke.dt = this.dt;
		this.add.step();
		this.smoke.step();
	}

	/** Convenience (tests / one-off use): step by dt. */
	public update(dt: number, time: number, light: number): void
	{
		this.dt = dt; this.time = time; this.light = light;
		this.step();
	}

	public get live(): number { return this.add.n + this.smoke.n; }

	// ------------------------------------------------------------------ emitters at (this.x, y, z), this.size

	public flame(): void
	{
		fillRand();
		const R = RND, t = this.t, size = this.size, s = size * (0.7 + R[0] * 0.6);
		t.kind = K_FLAME;
		t.x = this.x + (R[1] - 0.5) * size * 0.6; t.y = this.y; t.z = this.z + (R[2] - 0.5) * size * 0.6;
		t.vx = (R[3] - 0.5) * 0.4; t.vy = 1.4 + R[4] * 1.2; t.vz = (R[5] - 0.5) * 0.4;
		t.life = 0.55 + R[6] * 0.35; t.s0 = s; t.s1 = s * 0.45; t.grav = 0.8; t.drag = 0.6;
		this.add.push(t);
	}

	public smokePuff(black: boolean): void
	{
		fillRand();
		const R = RND, t = this.t, size = this.size;
		t.kind = black ? K_BLACK : K_SMOKE;
		t.x = this.x + (R[0] - 0.5) * 0.4; t.y = this.y; t.z = this.z + (R[1] - 0.5) * 0.4;
		t.vx = (R[2] - 0.5) * 0.6; t.vy = 1.2 + R[3] * 0.8; t.vz = (R[4] - 0.5) * 0.6;
		t.life = black ? 3.2 + R[5] * 1.5 : 2.4 + R[6] * 1.2;
		t.s0 = size * (0.6 + R[7] * 0.3); t.s1 = size * (2.6 + R[8] * 1.2); t.grav = 0.25; t.drag = 0.35;
		this.smoke.push(t);
	}

	/** The blast at (x, y, z) with radius this.size: flash, fireball, embers, debris, a smoke column. */
	public explosion(): void
	{
		const r = rand, q = Math.max(0.25, this.quality), t = this.t;
		const x = this.x, y = this.y, z = this.z, radius = this.size;
		t.kind = K_FLASH; t.x = x; t.y = y + 0.6; t.z = z; t.vx = 0; t.vy = 0; t.vz = 0;
		t.life = 0.22; t.s0 = radius * 1.6; t.s1 = radius * 2.6; t.grav = 0; t.drag = 0;
		this.add.push(t);
		const nBall = Math.round(16 * q);
		for (let i = 0; i < nBall; i++)
		{
			const a = r() * Math.PI * 2, e = r() * 0.9 + 0.1, sp = 2 + r() * 5;
			t.kind = K_FIREBALL; t.x = x + (r() - 0.5); t.y = y + 0.5 + r(); t.z = z + (r() - 0.5);
			t.vx = Math.cos(a) * sp * (1 - e * 0.5); t.vy = e * sp + 1.5; t.vz = Math.sin(a) * sp * (1 - e * 0.5);
			t.life = 0.7 + r() * 0.6; t.s0 = radius * 0.25; t.s1 = radius * (0.55 + r() * 0.35); t.grav = 1.2; t.drag = 2.2;
			this.add.push(t);
		}
		const nEmber = Math.round(18 * q);
		for (let i = 0; i < nEmber; i++)
		{
			const a = r() * Math.PI * 2, sp = 5 + r() * 10;
			t.kind = K_EMBER; t.x = x; t.y = y + 0.8; t.z = z;
			t.vx = Math.cos(a) * sp; t.vy = 4 + r() * 9; t.vz = Math.sin(a) * sp;
			t.life = 0.9 + r() * 1.1; t.s0 = 0.18; t.s1 = 0.08; t.grav = -9.81; t.drag = 0.3;
			this.add.push(t);
		}
		const nDebris = Math.round(12 * q);
		for (let i = 0; i < nDebris; i++)
		{
			const a = r() * Math.PI * 2, sp = 4 + r() * 9;
			t.kind = K_DEBRIS; t.x = x; t.y = y + 0.7; t.z = z;
			t.vx = Math.cos(a) * sp; t.vy = 5 + r() * 8; t.vz = Math.sin(a) * sp;
			t.life = 1.2 + r() * 1.0; t.s0 = 0.22 + r() * 0.25; t.s1 = 0.2; t.grav = -9.81; t.drag = 0.1;
			this.smoke.push(t);
		}
		const nSmoke = Math.round(12 * q);
		for (let i = 0; i < nSmoke; i++)
		{
			const a = r() * Math.PI * 2, sp = 1 + r() * 3;
			t.kind = K_BLACK; t.x = x + Math.cos(a); t.y = y + 1 + r() * 2; t.z = z + Math.sin(a);
			t.vx = Math.cos(a) * sp; t.vy = 2 + r() * 3; t.vz = Math.sin(a) * sp;
			t.life = 3 + r() * 2.5; t.s0 = radius * 0.3; t.s1 = radius * (0.9 + r() * 0.5); t.grav = 0.3; t.drag = 0.8;
			this.smoke.push(t);
		}
	}
}
