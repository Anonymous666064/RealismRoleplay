/*
 * RealismStylisedSky.ts
 * ---------------------
 * [AC] A stylised sky dome for three r113 (classic GLSL ShaderMaterial, WebGL1 safe): a time-of-day gradient,
 * a sun disc with glow, painted-looking clouds that drift with the wind, a high wispy layer, stars and a moon
 * with its phase at night.
 *
 * Ported from Patch "stylised-sky" (MIT, Copyright (c) 2026 Patch), src/stylised-sky.js, src/moods.js and src/app.js,
 * whose sky model is derived from Eanpa Sky by SkyeShark (MIT). See third-party/stylised-sky/.
 * Kept from the source: the time-of-day palette keyed on sun elevation (TOD), the weather table, the cloud
 * coverage maths (1/f weather map: macro coverage .r, puffs .g, streaks .b), the Mie phase fit, Beer + powder
 * lighting with a few taps towards the sun, the star cells, the moon disc lit by the sun, the sun / moon light
 * colours and the fog / hemisphere mapping (applyToLights).
 * Changed for a Chromebook and r113: no TSL / WebGPU, no 3D erosion texture, no ray march and no history
 * targets. The cloud layer is a single slab evaluated once per sky pixel (2 to 8 texture reads by quality),
 * at full resolution, in the dome's own fragment shader: no extra pass and no render target. The noise is
 * baked once in JS at 256 x 256 (no asset files).
 *
 * Per-frame work (update) is allocation-free: palette and weather blend into preallocated objects.
 */

import * as THREE from 'three';

const T: any = THREE;

// ---------------------------------------------------------------- palette (Eanpa's table, via Patch)
interface Pal { el: number; zen: number[]; hor: number[]; sun: number[]; int: number; star: number; }
/** The live palette (a class, so its numbers are written without boxing). */
export class Palette implements Pal
{
	public el = 0; public int = 0; public star = 0;
	public zen = [0.5, 0.5, 0.5]; public hor = [0.5, 0.5, 0.5]; public sun = [0.5, 0.5, 0.5];
}
export const TOD: Pal[] = [
	{ el: -18, zen: [0.01, 0.016, 0.055], hor: [0.03, 0.042, 0.1], sun: [0.55, 0.65, 0.95], int: 0.0, star: 1.0 },
	{ el: -6, zen: [0.022, 0.045, 0.115], hor: [0.19, 0.12, 0.19], sun: [1.0, 0.42, 0.22], int: 0.1, star: 0.85 },
	{ el: 0, zen: [0.07, 0.13, 0.3], hor: [0.92, 0.42, 0.2], sun: [1.0, 0.48, 0.23], int: 0.55, star: 0.25 },
	{ el: 8, zen: [0.14, 0.3, 0.66], hor: [1.0, 0.62, 0.36], sun: [1.0, 0.69, 0.41], int: 1.6, star: 0.0 },
	{ el: 30, zen: [0.15, 0.38, 0.82], hor: [0.62, 0.78, 0.92], sun: [1.0, 0.94, 0.86], int: 2.6, star: 0.0 },
	{ el: 70, zen: [0.11, 0.35, 0.8], hor: [0.6, 0.76, 0.9], sun: [1.0, 1.0, 1.0], int: 3.0, star: 0.0 },
];

/** Writes the palette at sun elevation `el` (degrees) into `out` (no allocation). */
export function paletteAt(el: number, out: Pal): Pal
{
	let a = TOD[0], b = TOD[0], k = 0;
	if (el <= TOD[0].el) { a = b = TOD[0]; }
	else if (el >= TOD[TOD.length - 1].el) { a = b = TOD[TOD.length - 1]; }
	else
	{
		for (let i = 0; i < TOD.length - 1; i++)
		{
			if (el >= TOD[i].el && el <= TOD[i + 1].el) { a = TOD[i]; b = TOD[i + 1]; k = (el - a.el) / (b.el - a.el); break; }
		}
	}
	for (let i = 0; i < 3; i++)
	{
		out.zen[i] = a.zen[i] + (b.zen[i] - a.zen[i]) * k;
		out.hor[i] = a.hor[i] + (b.hor[i] - a.hor[i]) * k;
		out.sun[i] = a.sun[i] + (b.sun[i] - a.sun[i]) * k;
	}
	out.int = a.int + (b.int - a.int) * k;
	out.star = a.star + (b.star - a.star) * k;
	out.el = el;
	return out;
}

// ---------------------------------------------------------------- weather (Patch's table, cut to what shows here)
interface Weather { weatherFloor: number; largeA: number; finalMul: number; wispOn: number; wispThreshold: number; wispStrength: number; wispOpacity: number; wispFilament: number; sunDim: number; cloudRadiance: number; grey: number; dark: number; horMul: number; celestial: number; rain: number; tr: number; tg: number; tb: number; }
export const WEATHER: { [name: string]: Weather } = {
	clear: { weatherFloor: 0, largeA: 3.0, finalMul: 0.2, wispOn: 0.3, wispThreshold: 0.5, wispStrength: 0.85, wispOpacity: 1.1, wispFilament: 0.92, sunDim: 1, cloudRadiance: 1, grey: 0, dark: 1, horMul: 1, celestial: 1, rain: 0, tr: 1.02, tg: 0.99, tb: 0.94 },
	fair: { weatherFloor: 0, largeA: 3.0, finalMul: 0.2, wispOn: 0.2, wispThreshold: 0.5, wispStrength: 0.7, wispOpacity: 1.45, wispFilament: 0.18, sunDim: 1, cloudRadiance: 1, grey: 0, dark: 1, horMul: 1, celestial: 1, rain: 0, tr: 1, tg: 0.98, tb: 0.94 },
	overcast: { weatherFloor: 0.04, largeA: 2.0, finalMul: 0.2, wispOn: 0.9, wispThreshold: 0.3, wispStrength: 0.9, wispOpacity: 0.96, wispFilament: 0.05, sunDim: 0.45, cloudRadiance: 0.5, grey: 0.6, dark: 0.62, horMul: 0.85, celestial: 0.3, rain: 0, tr: 0.66, tg: 0.74, tb: 0.84 },
	rain: { weatherFloor: 0.08, largeA: 2.0, finalMul: 0.26, wispOn: 0.94, wispThreshold: 0.27, wispStrength: 0.96, wispOpacity: 1.0, wispFilament: 0.12, sunDim: 0.3, cloudRadiance: 0.65, grey: 0.75, dark: 0.55, horMul: 0.75, celestial: 0.15, rain: 0.7, tr: 0.57, tg: 0.66, tb: 0.78 },
	storm: { weatherFloor: 0.24, largeA: 4.0, finalMul: 0.34, wispOn: 0.52, wispThreshold: 0.36, wispStrength: 0.88, wispOpacity: 1.05, wispFilament: 0.32, sunDim: 0.18, cloudRadiance: 0.45, grey: 0.8, dark: 0.42, horMul: 0.6, celestial: 0.1, rain: 1, tr: 0.53, tg: 0.6, tb: 0.7 },
};
const WKEYS = Object.keys(WEATHER.fair);
/** Index of each weather number in the Float64Array state (allocation-free blending). */
const WI: { [k: string]: number } = {};
for (let i = 0; i < WKEYS.length; i++) WI[WKEYS[i]] = i;
const I_FLOOR = WI.weatherFloor, I_LARGEA = WI.largeA, I_FINAL = WI.finalMul, I_WON = WI.wispOn, I_WTH = WI.wispThreshold,
	I_WST = WI.wispStrength, I_WOP = WI.wispOpacity, I_WFIL = WI.wispFilament, I_DIM = WI.sunDim, I_RAD = WI.cloudRadiance,
	I_GREY = WI.grey, I_DARK = WI.dark, I_HOR = WI.horMul, I_CEL = WI.celestial, I_RAIN = WI.rain, I_TR = WI.tr, I_TG = WI.tg, I_TB = WI.tb;
function weatherInto(w: Weather, out: Float64Array): void { for (let i = 0; i < WKEYS.length; i++) out[i] = (w as any)[WKEYS[i]]; }

/** Light taps towards the sun / wisp layer per quality. Uniforms only: changing quality compiles nothing. */
export const SKY_QUALITY: { [name: string]: { lightSteps: number; wisps: number; detail: number } } = {
	low: { lightSteps: 1, wisps: 0, detail: 0 },
	medium: { lightSteps: 2, wisps: 1, detail: 1 },
	high: { lightSteps: 3, wisps: 1, detail: 1 },
};

// ---------------------------------------------------------------- noise, baked once (Patch's bakeWeather, sync + smaller)
function hash(i: number, j: number, s: number): number
{
	let n = (i * 374761393 + j * 668265263 + s * 2246822519) >>> 0;
	n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
	return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function fbm(u: number, v: number, seed: number, cellsU: number, cellsV: number, octaves: number): number
{
	let val = 0, amp = 0.5, norm = 0, cu = cellsU, cv = cellsV;
	for (let o = 0; o < octaves; o++)
	{
		const x = u * cu, y = v * cv;
		const xi = Math.floor(x), yi = Math.floor(y);
		const xf = x - xi, yf = y - yi;
		const sx = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
		const sy = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
		const x0 = ((xi % cu) + cu) % cu, y0 = ((yi % cv) + cv) % cv;
		const x1 = (x0 + 1) % cu, y1 = (y0 + 1) % cv;
		const a = hash(x0, y0, seed + o), b = hash(x1, y0, seed + o), c = hash(x0, y1, seed + o), d = hash(x1, y1, seed + o);
		const n0 = a + (b - a) * sx, n1 = c + (d - c) * sx;
		val += amp * (n0 + (n1 - n0) * sy);
		norm += amp; amp *= 0.55; cu *= 2; cv *= 2;
	}
	return Math.min(1, Math.max(0, (val / norm - 0.5) * 1.9 + 0.5));
}

/** RGBA bytes: .r macro coverage, .g puffs, .b long streaks, .a fine detail (used instead of the 3D erosion). */
export function bakeSkyNoise(size: number): Uint8Array
{
	const data = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++)
		{
			const k = (y * size + x) * 4, u = x / size, v = y / size;
			data[k] = fbm(u, v, 11, 4, 4, 4) * 255;
			data[k + 1] = fbm(u, v, 137, 16, 16, 4) * 255;
			data[k + 2] = fbm(u, v, 311, 2, 24, 4) * 255;
			data[k + 3] = fbm(u, v, 577, 32, 32, 3) * 255;
		}
	return data;
}

// ---------------------------------------------------------------- shaders
const VERT = [
	'varying vec3 vDir;',
	'void main() {',
	'	vec4 wp = modelMatrix * vec4( position, 1.0 );',
	'	vDir = wp.xyz - cameraPosition;',
	'	gl_Position = projectionMatrix * viewMatrix * wp;',
	'	gl_Position.z = gl_Position.w * 0.99999;',   // never clipped by the far plane, whatever the dome size
	'}',
].join('\n');

/** The fragment shader. `grade` is RealismColorGrade's GLSL (a `vec3 rrGrade(vec3)` function), so sky and world share it. */
export function skyFragment(grade: string): string
{
	return [
		'#ifdef GL_FRAGMENT_PRECISION_HIGH',
		'precision highp float;',
		'#endif',
		'uniform sampler2D tNoise;',
		'uniform vec3 uSunDir; uniform vec3 uMoonDir; uniform vec3 uLightDir;',
		'uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uSunColor; uniform vec3 uLightColor;',
		'uniform vec3 uAmbSky; uniform vec3 uAmbGround; uniform vec3 uWispColor; uniform vec3 uTint;',
		'uniform float uSunDiscI; uniform float uStarFade; uniform float uMoonK; uniform float uCelestial;',
		'uniform float uLargeT; uniform float uLargeA; uniform float uWeatherT; uniform float uFinalMul;',
		'uniform float uRadiance; uniform float uGrey; uniform float uLightMass;',
		'uniform float uWispOn; uniform float uWispThreshold; uniform float uWispStrength; uniform float uWispOpacity; uniform float uWispFilament;',
		'uniform float uLightSteps; uniform float uDetail; uniform float uEvolve; uniform vec2 uWind; uniform float uFlash;',
		'uniform float uExposure; uniform float uGamma;',
		'varying vec3 vDir;',
		'#define CLOUD_H 700.0',
		'#define CLOUD_T 520.0',
		grade,
		'float coverL( vec2 p ) { return clamp( ( texture2D( tNoise, p.yx * -0.00005 ).r - uLargeT ) * uLargeA, 0.0, 2.0 ); }',
		'float massAt( vec2 p ) {',
		'	float lw = coverL( p );',
		'	if ( lw <= 0.0 ) return 0.0;',
		'	vec2 p2 = p + vec2( -uWind.y, uWind.x ) * 0.4;',
		'	float w2 = max( texture2D( tNoise, p2.yx * 0.00005 + vec2( 0.37, 0.11 ) ).g - uWeatherT, 0.0 ) / 0.72;',
		'	float shape = pow( max( lw * w2, 1e-6 ), 0.75 );',
		'	return lw * uFinalMul * min( shape * 3.5, 1.0 );',
		'}',
		// Patch's fit of the Mie phase
		'float phaseMie( float c ) {',
		'	float p1 = c + 0.8194068;',
		'	return exp( c * -65.0 - 55.0 ) * 9.805233e-6 + exp( p1 * p1 * -83.70334 ) * 0.1388198 + exp( c * 7.810083 ) * 2.054747e-3 + exp( c * -4.552125e-12 ) * 2.600563e-2;',
		'}',
		'vec3 aces( vec3 x ) { return clamp( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 ); }',
		'void main() {',
		'	vec3 dir = normalize( vDir );',
		// gradient + low sun glow
		'	float upK = pow( clamp( dir.y * 1.35 + 0.02, 0.0, 1.0 ), 0.82 );',
		'	vec3 col = mix( uHorizon, uZenith, upK );',
		'	float mu = dot( dir, uSunDir );',
		'	col += uSunColor * pow( max( mu, 0.0 ), 6.0 ) * 0.35 * ( 1.0 - upK );',
		// stars: one random point per cell, by night
		'	if ( uStarFade > 0.002 && dir.y > 0.0 ) {',
		'		float ra = uEvolve * 0.004;',
		'		vec3 d = vec3( dir.x * cos( ra ) - dir.z * sin( ra ), dir.y, dir.x * sin( ra ) + dir.z * cos( ra ) ) * 190.0;',
		'		vec3 cell = floor( d ); vec3 f = fract( d ) - 0.5;',
		'		vec3 hv = fract( cell * vec3( 0.1031, 0.103, 0.0973 ) );',
		'		hv += dot( hv, hv.yzx + 33.33 );',
		'		float rnd = fract( ( hv.x + hv.y ) * hv.z );',
		'		float bright = smoothstep( 0.93, 1.0, rnd ) * ( 1.0 - smoothstep( 0.0, 0.42, length( f ) ) );',
		'		col += vec3( 0.85, 0.92, 1.0 ) * bright * bright * uStarFade * 1.8 * smoothstep( 0.0, 0.12, dir.y );',
		'	}',
		// moon: a disc lit by the sun (its phase), the noise for its seas
		'	if ( uMoonDir.y > -0.05 ) {',
		'		float cosA = dot( dir, uMoonDir );',
		'		if ( cosA > 0.9985 ) {',
		'			float disc = smoothstep( 0.99865, 0.99885, cosA );',
		'			vec3 right = normalize( vec3( uMoonDir.z, 0.0, -uMoonDir.x ) );',
		'			vec3 up = cross( right, uMoonDir );',
		'			float lx = dot( dir, right ) / 0.0505; float ly = dot( dir, up ) / 0.0505;',
		'			float nz = sqrt( max( 1.0 - lx * lx - ly * ly, 0.0 ) );',
		'			float seas = texture2D( tNoise, vec2( lx, ly ) * 0.07 + vec2( 0.2, 0.6 ) ).r;',
		'			vec3 n = right * lx + up * ly - uMoonDir * nz;',
		'			float lit = max( dot( n, uSunDir ), 0.04 );',
		'			col += vec3( 0.82, 0.86, 0.95 ) * mix( 0.55, 1.1, seas ) * lit * disc * mix( 0.5, 1.15, uMoonK ) * uCelestial;',
		'		}',
		'	}',
		// sun disc + glow
		'	col += uSunColor * smoothstep( 0.99988, 0.99994, mu ) * uSunDiscI * uCelestial;',
		'	col += uSunColor * pow( max( mu, 0.0 ), 900.0 ) * 3.0 * uCelestial;',
		'	col += uSunColor * pow( max( mu, 0.0 ), 60.0 ) * 0.22 * uCelestial;',
		// clouds: one slab, Beer + powder + Mie, a few taps towards the light
		'	if ( dir.y > 0.008 && uFinalMul > 0.0001 ) {',
		'		float t = CLOUD_H / ( dir.y + 0.035 );',
		'		vec2 p = dir.xz * t - uWind;',
		'		float dens = massAt( p );',
		'		vec3 ccol = vec3( 0.0 ); float alpha = 0.0;',
		'		if ( dens > 0.0 ) {',
		'			if ( uDetail > 0.5 ) {',
		'				float fine = texture2D( tNoise, p * 0.0011 + vec2( uEvolve * 0.002, 0.0 ) ).a;',
		'				fine = mix( 0.4375, fine, 1.0 - smoothstep( 5000.0, 16000.0, t ) );',
		'				dens = max( dens - fine * uFinalMul * 0.35, 0.0 );',
		'			}',
		'			float path = CLOUD_T / max( dir.y, 0.12 );',
		'			alpha = 1.0 - exp( -dens * path * 0.06 );',
		'			vec3 ld = uLightDir;',
		'			vec2 lstep = ld.xz * 175.0;',   // Patch's light step along the sun ray, horizontal part
		'			float od = 0.0;',
		'			for ( int i = 0; i < 3; i++ ) {',
		'				if ( float( i ) >= uLightSteps ) break;',
		'				od += massAt( p + lstep * ( float( i ) + 0.5 ) );',
		'			}',
		'			od = od / max( uLightSteps, 1.0 ) * 4.0;',   // as if Patch's 4 taps
		'			float ch = 0.5;',
		'			float mu2 = dot( uLightDir, dir );',
		'			float scatter = mix( 0.09, 1.0, 1.0 - smoothstep( 0.0, 0.96, mu2 ) );',
		'			float tau = 175.0 * od * uLightMass;',   // Patch: stepL (700 m / 4 taps) * od * lightMass
		'			float beers = exp( -tau ) + exp( -tau * 0.1 ) * scatter * 0.5 + exp( -tau * 0.02 ) * scatter * 0.4;',
		'			float powdered = 0.05 + pow( max( min( dens * 8.5, 1.0 ), 1e-6 ), 0.3 + ch * 5.5 ) * 1.5;',
		'			float lit = mix( powdered, 1.0, clamp( od * uLightMass * 0.4, 0.0, 1.0 ) );',
		'			float intensity = beers * phaseMie( mu2 ) * lit;',
		'			vec3 keyChroma = uLightColor / max( max( max( uLightColor.x, uLightColor.y ), uLightColor.z ), 0.0001 );',
		'			vec3 clearAmb = uAmbSky * ( 0.5 + ch * 0.6 ) + uAmbGround * 0.2;',
		'			vec3 amb = mix( clearAmb, vec3( dot( clearAmb, vec3( 0.2126, 0.7152, 0.0722 ) ) ) * keyChroma, uGrey );',
		'			amb *= mix( 1.0, exp( -od * uLightMass * CLOUD_T * 0.0042 ) * 3.4 + 0.3, uGrey );',
		'			ccol = ( amb + uLightColor * intensity * uCelestial ) * uRadiance + vec3( 0.75, 0.82, 1.0 ) * uFlash;',
		'		}',
		// the high wisps, from the streak channel
		'		float wispA = 0.0;',
		'		if ( uWispOn > 0.0001 ) {',
		'			float hitT = ( CLOUD_H + CLOUD_T + 1000.0 ) / ( dir.y + 0.035 );',
		'			vec2 w = dir.xz * hitT - uWind;',
		'			vec4 sheetN = texture2D( tNoise, w * 0.00011 );',
		'			float patchN = texture2D( tNoise, w.yx * 0.000023 + vec2( 0.31, 0.77 ) ).r;',
		'			float sheet = smoothstep( uWispThreshold, uWispThreshold + 0.34, sheetN.r * 0.6 + sheetN.g * 0.4 ) * smoothstep( 0.3, 0.62, patchN );',
		'			float fibres = smoothstep( 0.36, 0.92, sheetN.b ) * smoothstep( 0.26, 0.6, patchN );',
		'			float shapeW = mix( sheet, fibres, smoothstep( 0.35, 0.85, uWispFilament ) );',
		'			wispA = min( shapeW * uWispOn * uWispStrength * uWispOpacity, 0.88 ) * ( 1.0 - smoothstep( 14000.0, 32000.0, hitT ) );',
		'		}',
		'		float fade = smoothstep( 0.008, 0.08, dir.y ) * ( 1.0 - smoothstep( 9000.0, 20000.0, t ) );',
		'		vec3 cloudRgb = ( ccol * alpha + uWispColor * wispA * ( 1.0 - alpha ) * uRadiance ) * uTint;',
		'		float cover = 1.0 - ( 1.0 - alpha ) * ( 1.0 - wispA );',
		'		col = mix( col, cloudRgb / max( cover, 1e-4 ), cover * fade );',
		'	}',
		// tone map like Patch (ACES + sRGB), then the shared grade
		'	vec3 o = aces( col * uExposure );',
		'	o = mix( o, pow( o, vec3( 0.4545 ) ), uGamma );',
		'	gl_FragColor = vec4( rrGrade( o ), 1.0 );',
		'}',
	].join('\n');
}

// ---------------------------------------------------------------- ACES (r113) inverse, for matching the fog to the sky
/** r113's ACESFilmicToneMapping for one channel (exposure already applied). */
export function acesFwd(x: number): number
{
	const y = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
	return y < 0 ? 0 : y > 1 ? 1 : y;
}
/** The x with acesFwd(x) = y (0 <= y < ~1). */
export function acesInv(y: number): number
{
	y = Math.max(0, Math.min(0.985, y));
	const a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y, c = -0.14 * y;
	const d = Math.max(0, b * b - 4 * a * c);
	return (-b + Math.sqrt(d)) / (2 * a);
}

// ---------------------------------------------------------------- the sky
function sat(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
/** A number uniform as a class instance: V8 boxes every double written to an object-literal field (16 bytes a
 *  write, measured), but keeps a class field a plain double. */
class NumUniform { public value: number; constructor(v: number) { this.value = v; } }
function num(v: number): NumUniform { return new NumUniform(v); }

export interface StylisedSkyOptions { quality?: string; cover?: number; weather?: string; wind?: number; windDir?: number; grade?: string; noiseSize?: number; }

export class RealismStylisedSky
{
	public mesh: any;
	public material: any;
	public uniforms: any;
	public quality = 'medium';
	/** Elevation of the sun in degrees after the last update. */
	public elDeg = 0;
	/** 0 day .. 1 full night (Patch's nightK). */
	public nightK = 0;
	/** Light colour for the scene's sun light (normalised, no intensity). */
	public sunLightColor: THREE.Color = new THREE.Color(1, 1, 1);
	/** The palette at the current sun elevation (live object, do not keep). */
	public pal: Palette = new Palette();
	/** Current (morphing) weather values, indexed like WKEYS. */
	public now: Float64Array = new Float64Array(WKEYS.length);
	private goal: Float64Array = new Float64Array(WKEYS.length);
	/** Bumped whenever the palette / cloud uniforms were re-applied (lights and fog follow it). */
	public version = 0;
	private lastEl = -999;
	private dirty = true;
	private morph = 1.5;
	public weather = 'fair';
	private cover = 0.35;
	private goalCover = 0.35;
	public wind = 12;
	public windDir = 40;
	private flashLeft = 0;
	private flashBig = 1;
	private noise: any;

	constructor(opts?: StylisedSkyOptions)
	{
		const o = opts || {};
		this.quality = SKY_QUALITY[o.quality] ? o.quality : 'medium';
		const w = WEATHER[o.weather] ? o.weather : 'fair';
		this.weather = w;
		weatherInto(WEATHER[w], this.now);
		weatherInto(WEATHER[w], this.goal);
		if (typeof o.cover === 'number') this.cover = this.goalCover = sat(o.cover);
		if (typeof o.wind === 'number') this.wind = Math.max(0, o.wind);
		if (typeof o.windDir === 'number') this.windDir = o.windDir;
		const size = o.noiseSize || 256;
		const data = bakeSkyNoise(size);
		const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
		tex.wrapS = tex.wrapT = T.RepeatWrapping;
		tex.magFilter = T.LinearFilter;
		tex.minFilter = T.LinearMipMapLinearFilter !== undefined ? T.LinearMipMapLinearFilter : T.LinearFilter;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;
		this.noise = tex;
		const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
		this.uniforms = {
			tNoise: { value: tex },
			uSunDir: { value: V(0, 0.3, 1).normalize() }, uMoonDir: { value: V(0, -1, 0) }, uLightDir: { value: V(0, 0.3, 1).normalize() },
			uZenith: { value: V(0.15, 0.38, 0.82) }, uHorizon: { value: V(0.62, 0.78, 0.92) }, uSunColor: { value: V(1, 0.95, 0.9) },
			uLightColor: { value: V(1, 0.9, 0.8) }, uAmbSky: { value: V(0.2, 0.5, 1) }, uAmbGround: { value: V(0.8, 0.8, 0.8) },
			uWispColor: { value: V(0.8, 0.8, 0.8) }, uTint: { value: V(1, 1, 1) },
			uSunDiscI: num(48), uStarFade: num(0), uMoonK: num(0), uCelestial: num(1),
			uLargeT: num(0.42), uLargeA: num(3), uWeatherT: num(0.3), uFinalMul: num(0.2),
			uRadiance: num(1), uGrey: num(0), uLightMass: num(0.4),
			uWispOn: num(0.2), uWispThreshold: num(0.5), uWispStrength: num(0.7), uWispOpacity: num(1.45), uWispFilament: num(0.18),
			uLightSteps: num(2), uDetail: num(1), uEvolve: num(0), uWind: { value: new T.Vector2(0, 0) }, uFlash: num(0),
			uExposure: num(0.88), uGamma: num(1),
		};
		this.material = new T.ShaderMaterial({
			uniforms: this.uniforms,
			vertexShader: VERT,
			fragmentShader: skyFragment(o.grade || 'vec3 rrGrade( vec3 c ) { return c; }'),
			side: T.BackSide,
			depthWrite: false,
			depthTest: false,
			fog: false,
		});
		this.material.toneMapped = false;
		this.material.name = 'RealismStylisedSky';
		this.mesh = new T.Mesh(new T.SphereBufferGeometry(10, 32, 16), this.material);
		this.mesh.name = 'RealismStylisedSky';
		this.mesh.renderOrder = -1000;
		this.mesh.frustumCulled = false;
		this.mesh.matrixAutoUpdate = true;
		this.setQuality(this.quality);
	}

	/** Swaps the shared colour-grade GLSL (recompiles the sky once). */
	public setGrade(grade: string): void
	{
		this.material.fragmentShader = skyFragment(grade);
		this.material.needsUpdate = true;
	}

	public setQuality(name: string): void
	{
		const q = SKY_QUALITY[name] || SKY_QUALITY.medium;
		this.quality = SKY_QUALITY[name] ? name : 'medium';
		this.uniforms.uLightSteps.value = q.lightSteps;
		this.uniforms.uDetail.value = q.detail;
		this.wispQ = q.wisps;
	}
	private wispQ = 1;

	/** 0..1 how much of the sky is cloud (0.35 scattered cumulus, 1 a closed deck). Fades in. */
	public setCover(c: number, snap?: boolean): void { this.goalCover = sat(c); if (snap) this.cover = this.goalCover; this.dirty = true; }
	public getCover(): number { return this.goalCover; }
	/** 'clear' | 'fair' | 'overcast' | 'rain' | 'storm', morphing over `seconds`. */
	public setWeather(name: string, seconds?: number, snap?: boolean): void
	{
		const w = WEATHER[name];
		if (!w) return;
		this.weather = name;
		weatherInto(w, this.goal);
		this.morph = Math.max(0.05, typeof seconds === 'number' ? seconds : 1.5);
		if (snap) weatherInto(w, this.now);
		this.dirty = true;
	}
	public setWind(speed: number, degrees?: number): void { this.wind = Math.max(0, speed); if (typeof degrees === 'number') this.windDir = degrees; }
	/** Lights the clouds from inside for a moment (lightning). */
	public flash(big?: number): void { this.flashLeft = 0.45; this.flashBig = typeof big === 'number' ? big : 1; }
	/** Rain amount the current weather asks for, 0..1, for a rain effect elsewhere. */
	public get rain(): number { return this.now[I_RAIN]; }
	/** Sun dimming by the current weather (1 clear .. 0.18 storm). */
	public get sunDim(): number { return this.now[I_DIM]; }

	/**
	 * Per frame. `sunDir` / `moonDir` are unit vectors (world space). `dt` in seconds (game time, 0 when paused:
	 * the clouds then hold still). Allocation-free.
	 */
	public update(dt: number, sunDir: THREE.Vector3, moonDir: THREE.Vector3): void
	{
		const u = this.uniforms, now = this.now, goal = this.goal;
		const step = Math.min(0.1, Math.max(0, dt));
		const k = 1 - Math.exp(-step * (3 / this.morph));
		let moving = false;
		for (let i = 0; i < now.length; i++)
		{
			const d = goal[i] - now[i];
			if (d > 1e-4 || d < -1e-4) { now[i] += d * k; moving = true; }
			else now[i] = goal[i];
		}
		const dc = this.goalCover - this.cover;
		if (dc > 1e-4 || dc < -1e-4) { this.cover += dc * k; moving = true; }
		else this.cover = this.goalCover;
		const r = this.windDir * Math.PI / 180;
		const wv = u.uWind.value;
		wv.x += Math.sin(r) * this.wind * step;
		wv.y += Math.cos(r) * this.wind * step;
		if (wv.x > 1e5 || wv.x < -1e5) wv.x = 0;    // keep float precision (the noise tiles every 20 km)
		if (wv.y > 1e5 || wv.y < -1e5) wv.y = 0;
		u.uEvolve.value = (u.uEvolve.value + step * (this.wind / 10.3)) % 10000;
		if (this.flashLeft > 0)
		{
			this.flashLeft -= step;
			const s = sat(this.flashLeft / 0.45);
			u.uFlash.value = this.flashBig * 5 * s * s * (0.6 + 0.4 * Math.sin(s * 34));
		}
		else u.uFlash.value = 0;
		// palette / clouds only when something changed: the sun moved 0.01 deg, the weather morphs, ... (a running
		// clock moves the sun ~0.002 deg a frame, so this re-applies every few frames)
		const el = Math.asin(Math.max(-1, Math.min(1, sunDir.y))) * 180 / Math.PI;
		if (moving || this.dirty || el - this.lastEl > 0.01 || this.lastEl - el > 0.01)
		{
			this.lastEl = el;
			this.dirty = moving;   // one more pass after the morph settles
			this.applyPalette(sunDir, moonDir);
			this.applyCloudState();
			this.version++;
		}
		else if (sunDir.x !== u.uSunDir.value.x || sunDir.z !== u.uSunDir.value.z) { u.uSunDir.value.copy(sunDir); u.uMoonDir.value.copy(moonDir); }
	}

	/** Re-applies palette and clouds on the next update (after a setHour jump, a setting change). */
	public invalidate(): void { this.dirty = true; }

	private greyInto(v: any, rgb: number[], s: number, g: number, d: number): void
	{
		const l = (rgb[0] * 0.35 + rgb[1] * 0.5 + rgb[2] * 0.15) * s;
		v.set((rgb[0] + (l - rgb[0]) * g) * d * s, (rgb[1] + (l - rgb[1]) * g) * d * s, (rgb[2] + (l - rgb[2]) * g) * d * s);
	}

	private applyPalette(sunDir: THREE.Vector3, moonDir: THREE.Vector3): void
	{
		const u = this.uniforms, now = this.now;
		u.uSunDir.value.copy(sunDir);
		u.uMoonDir.value.copy(moonDir);
		const el = Math.asin(Math.max(-1, Math.min(1, sunDir.y))) * 180 / Math.PI;
		this.elDeg = el;
		const pal = paletteAt(el, this.pal);
		const nightK = sat((-el - 2) / 8);
		this.nightK = nightK;
		u.uMoonK.value = nightK;
		const g = now[I_GREY], d = now[I_DARK];
		this.greyInto(u.uZenith.value, pal.zen, 1, g, d);
		// low sun runs warmer than Eanpa's table (Patch): tone mapping washes its colours pale otherwise
		const warm = sat(1 - (el - 2) / 14) * sat((el + 8) / 8);
		const h0 = pal.hor[0], h1 = pal.hor[1] * (1 - warm * 0.2), h2 = pal.hor[2] * (1 - warm * 0.42);
		const hl = (h0 * 0.35 + h1 * 0.5 + h2 * 0.15) * now[I_HOR];
		u.uHorizon.value.set((h0 + (hl - h0) * g) * d * now[I_HOR], (h1 + (hl - h1) * g) * d * now[I_HOR], (h2 + (hl - h2) * g) * d * now[I_HOR]);
		u.uSunColor.value.set(pal.sun[0], pal.sun[1], pal.sun[2]);
		u.uStarFade.value = pal.star * (1 - sat(this.cover * 1.1 - 0.5)) * (1 - g);
		u.uCelestial.value = now[I_CEL];
		u.uSunDiscI.value = 48 * Math.max(0.02, 1 - g * 0.98);
		// the clouds' key: the sun by day, the moon by night
		const moonUp = sat(moonDir.y / 0.12);
		const moonGain = 0.8 * nightK * moonUp * moonUp * (3 - 2 * moonUp);
		const sunGain = pal.int * 5.4 * (1 - nightK);
		const warmKey = 1 + warm * 0.9;
		u.uLightColor.value.set(
			Math.pow(pal.sun[0], warmKey) * sunGain + 0.45 * moonGain,
			Math.pow(pal.sun[1], warmKey) * sunGain + 0.55 * moonGain,
			Math.pow(pal.sun[2], warmKey) * sunGain + 0.85 * moonGain);
		u.uLightDir.value.copy(nightK > 0.5 ? moonDir : sunDir);
		const ambK = 0.34 * (0.25 + pal.int * 0.55);
		const a = u.uAmbSky.value;
		a.set(pal.zen[0] * ambK, pal.zen[1] * ambK, pal.zen[2] * ambK);
		a.x += (0.04 - a.x) * nightK; a.y += (0.05 - a.y) * nightK; a.z += (0.09 - a.z) * nightK;
		const gk = Math.max(0.008, pal.int * 0.05 * (1 - nightK));
		u.uAmbGround.value.set(pal.hor[0] * gk, pal.hor[1] * gk, pal.hor[2] * gk);
		const pk = Math.max(pal.sun[0], pal.sun[1], pal.sun[2], 1e-4);
		const wk = 0.22 + pal.int * 0.34;
		u.uWispColor.value.set(
			(pal.sun[0] + (pal.sun[0] / pk - pal.sun[0]) * 0.62) * wk * now[I_TR],
			(pal.sun[1] + (pal.sun[1] / pk - pal.sun[1]) * 0.62) * wk * now[I_TG],
			(pal.sun[2] + (pal.sun[2] / pk - pal.sun[2]) * 0.62) * wk * now[I_TB]);
		// the scene light colour: the sun's, warmed at a low sun, the moon's at night (Patch's applyToLights)
		const sx = Math.pow(pal.sun[0], warmKey), sy = Math.pow(pal.sun[1], warmKey), sz = Math.pow(pal.sun[2], warmKey);
		const sm = Math.max(sx, sy, sz, 1e-4);
		this.sunLightColor.setRGB(sx / sm + (0.5 - sx / sm) * nightK, sy / sm + (0.6 - sy / sm) * nightK, sz / sm + (0.95 - sz / sm) * nightK);
	}

	private applyCloudState(): void
	{
		const u = this.uniforms, now = this.now;
		const c = sat(this.cover);
		u.uLargeT.value = 0.82 * (1 - c);
		u.uWeatherT.value = Math.max(now[I_FLOOR], 0.36 * (1 - Math.pow(c, 2.5)));
		const some = sat(c / 0.08);
		u.uFinalMul.value = now[I_FINAL] * some;
		u.uLargeA.value = now[I_LARGEA];
		u.uRadiance.value = Math.max(0.1, now[I_RAD]);
		u.uGrey.value = now[I_GREY];
		u.uWispOn.value = now[I_WON] * some * this.wispQ;
		u.uWispThreshold.value = now[I_WTH];
		u.uWispStrength.value = now[I_WST];
		u.uWispOpacity.value = now[I_WOP];
		u.uWispFilament.value = now[I_WFIL];
	}

	/**
	 * The colour the sky shows at the horizon on screen, turned back into the scene-linear colour a fogged
	 * material needs to land on that same screen colour (world materials: ACES, no sRGB; the sky: ACES + sRGB).
	 */
	public horizonFogColor(out: THREE.Color, worldExposure: number): THREE.Color
	{
		const h = this.uniforms.uHorizon.value;
		const we = worldExposure > 0 ? worldExposure : 1;
		out.r = this.toFog(h.x, we); out.g = this.toFog(h.y, we); out.b = this.toFog(h.z, we);
		return out;
	}

	private toFog(x: number, we: number): number
	{
		let y = acesFwd(x * this.uniforms.uExposure.value);
		y = y + (Math.pow(y, 0.4545) - y) * this.uniforms.uGamma.value;
		return acesInv(y) / we;
	}

	public dispose(): void
	{
		if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
		this.mesh.geometry.dispose();
		this.material.dispose();
		this.noise.dispose();
	}
}
