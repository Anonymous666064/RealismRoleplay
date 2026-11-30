/*
 * RealismWaterWaves.ts  [AE]
 * --------------------------
 * The one wave function shared by the water shader (GPU) and the physics (CPU), so what you see is
 * what floats. Own implementation (the Patch "ocean" source could not be fetched from the sandbox).
 *
 *  - 4 Gerstner waves (direction, wavelength, relative amplitude). Deep-water speed c = sqrt(g / k).
 *  - amp = water.waveHeight (metres, default 0.6) times the per-body scale (sea 1, lake 0.3) times the
 *    shallow-water factor: waves calm down where the water is under SHALLOW_DEPTH metres deep, so they
 *    never poke through a beach or the lake shore.
 *  - The GLSL is generated from WAVES below (waveGLSL), so CPU and GPU always use the same numbers.
 *  - waveHeight / waveSample allocate nothing (scratch object passed in). waveQuery is the per-frame
 *    form: inputs and result travel in one object, so V8 never boxes a float argument or return value.
 */

export interface WaveDef { dx: number; dz: number; len: number; amp: number; }

/** Wave set: relative amplitudes sum to ~1, so waveHeight is roughly the crest height. */
export const WAVES: WaveDef[] = [
	{ dx: 0.958, dz: 0.287, len: 60, amp: 0.50 },
	{ dx: 0.196, dz: 0.981, len: 31, amp: 0.28 },
	{ dx: -0.600, dz: 0.800, len: 17, amp: 0.14 },
	{ dx: 0.894, dz: -0.447, len: 9, amp: 0.08 },
];
export const GRAVITY = 9.81;
/** Below this depth (m) the waves shrink towards SHALLOW_MIN of their height. */
export const SHALLOW_DEPTH = 4;
export const SHALLOW_MIN = 0.15;
/** Gerstner steepness (0 = sine waves, 1 = sharp crests). */
export const STEEPNESS = 0.85;

/** Wave height multiplier for a water depth in metres (same as the shader). */
export function shallowFactor(depth: number): number
{
	const t = depth / SHALLOW_DEPTH;
	return t <= 0 ? SHALLOW_MIN : (t >= 1 ? 1 : SHALLOW_MIN + (1 - SHALLOW_MIN) * t);
}

export interface WaveOut { y: number; dx: number; dz: number; }

/**
 * Surface offset at world (x, z) and time t for amplitude amp (metres): y = height above the still
 * water level, dx / dz = Gerstner sideways shift. `count` = how many waves (the low preset draws 2).
 */
export function waveSample(x: number, z: number, t: number, amp: number, out: WaveOut, count: number = 4): WaveOut
{
	let y = 0, sx = 0, sz = 0;
	const n = Math.min(count, WAVES.length);
	for (let i = 0; i < n; i++)
	{
		const w = WAVES[i];
		const k = 6.283185307 / w.len;
		const c = Math.sqrt(GRAVITY / k);
		const f = k * (w.dx * x + w.dz * z - c * t);
		const a = w.amp * amp;
		const cf = Math.cos(f);
		y += a * Math.sin(f);
		sx += STEEPNESS * a * w.dx * cf;
		sz += STEEPNESS * a * w.dz * cf;
	}
	out.y = y; out.dx = sx; out.dz = sz;
	return out;
}

const _w: WaveOut = { y: 0, dx: 0, dz: 0 };

/**
 * Height of the moving surface above the still level at world (x, z): one fixed-point step undoes the
 * Gerstner sideways shift, so the answer matches the drawn surface to a few centimetres.
 */
export function waveHeight(x: number, z: number, t: number, amp: number, count: number = 4): number
{
	if (!(amp > 0)) return 0;
	waveSample(x, z, t, amp, _w, count);
	waveSample(x - _w.dx, z - _w.dz, t, amp, _w, count);
	return _w.y;
}

/** Inputs (x, z, t, amp, count) and result (y) of waveQuery. Fields start as non-integers (unboxed doubles). */
export class WaveQuery
{
	public x = 0.5; public z = 0.5; public t = 0.5; public amp = 0.5; public count = 4;
	/** result: height above the still level */
	public y = 0.5;
	// scratch
	public sx = 0.5; public sz = 0.5; public ox = 0.5; public oz = 0.5;
}

/** waveHeight(q.x, q.z, q.t, q.amp, q.count) into q.y; no float arguments, no allocation. */
export function waveQuery(q: WaveQuery): void
{
	if (!(q.amp > 0)) { q.y = 0; return; }
	q.sx = q.x; q.sz = q.z;
	sampleQ(q);
	q.sx = q.x - q.ox; q.sz = q.z - q.oz;
	sampleQ(q);
}

function sampleQ(q: WaveQuery): void
{
	let y = 0, ox = 0, oz = 0;
	const n = q.count < WAVES.length ? q.count : WAVES.length;
	const x = q.sx, z = q.sz, t = q.t, amp = q.amp;
	for (let i = 0; i < n; i++)
	{
		const w = WAVES[i];
		const k = 6.283185307 / w.len;
		const c = Math.sqrt(GRAVITY / k);
		const f = k * (w.dx * x + w.dz * z - c * t);
		const a = w.amp * amp;
		const cf = Math.cos(f);
		y += a * Math.sin(f);
		ox += STEEPNESS * a * w.dx * cf;
		oz += STEEPNESS * a * w.dz * cf;
	}
	q.y = y; q.ox = ox; q.oz = oz;
}

/** GLSL for the same waves: `vec3 gerstner(vec2 p, float t, float amp, inout vec3 n)` (n starts as (0,1,0)). */
export function waveGLSL(count: number): string
{
	const n = Math.max(1, Math.min(count, WAVES.length));
	let s = 'vec3 gerstner(vec2 p, float t, float amp, float fadeDist, inout vec3 nrm) {\n\tvec3 o = vec3(0.0);\n\tfloat k, c, f, a, cf, sf;\n';
	for (let i = 0; i < n; i++)
	{
		const w = WAVES[i];
		const k = 6.283185307 / w.len;
		const c = Math.sqrt(GRAVITY / k);
		const d = 'vec2(' + w.dx.toFixed(4) + ', ' + w.dz.toFixed(4) + ')';
		// short waves fade out with distance from the camera (the far grid is too coarse to draw them)
		s += '\tk = ' + k.toFixed(6) + '; c = ' + c.toFixed(6) + ';\n';
		s += '\ta = ' + w.amp.toFixed(4) + ' * amp * clamp(1.0 - fadeDist / ' + (w.len * 8).toFixed(1) + ', 0.0, 1.0);\n';
		s += '\tf = k * (dot(' + d + ', p) - c * t); cf = cos(f); sf = sin(f);\n';
		s += '\to += vec3(' + d + '.x * ' + STEEPNESS.toFixed(3) + ' * a * cf, a * sf, ' + d + '.y * ' + STEEPNESS.toFixed(3) + ' * a * cf);\n';
		s += '\tnrm.xz -= ' + d + ' * (k * a * cf); nrm.y -= ' + STEEPNESS.toFixed(3) + ' * k * a * sf;\n';
	}
	s += '\treturn o;\n}\n';
	return s;
}
