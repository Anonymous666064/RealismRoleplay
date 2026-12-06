/*
 * RealismColorGrade.ts
 * --------------------
 * [AC] A cheap colour grade with no extra pass: a few ALU ops appended to three's `tonemapping_fragment`
 * chunk, so every built-in material (Lambert / Phong / Standard / Basic, CSM-patched or not) runs it right after
 * the ACES tone map, on both render paths (straight to screen on low / medium, into the FXAA composer target on
 * high / ultra: r113 tone maps in the material on both).
 *
 * The values are baked into the chunk as literals (built-in materials have no custom uniforms). r113 caches
 * built-in programs by shader id, not by chunk text, so the grade must be installed before the first frame
 * (RealismWorldBuilder does) and a change in the settings menu applies on the next load.
 *
 * Why no full sRGB output: this game's materials (and performance.brightness 0.55) were tuned for linear output.
 * Switching r113 to sRGBEncoding would wash every surface out. `srgbOutput` blends part of the way instead
 * (0 = as before, 1 = true sRGB), default a small step.
 *
 * Config (realism-config.js):  graphics: { colorGrade: true, gradeSaturation: 1.1, gradeContrast: 0.12,
 *                                          gradeSplit: 1, srgbOutput: 0.15, exposure: 1.0 }
 */

import * as THREE from 'three';

const T: any = THREE;

export interface GradeSettings
{
	enabled: boolean;
	/** 1 = unchanged. */
	saturation: number;
	/** 0..1 S-curve strength. */
	contrast: number;
	/** 0..2 cool shadows / warm highlights. */
	split: number;
	/** 0..1 blend towards true sRGB output. */
	srgb: number;
}

export const GRADE_DEFAULTS: GradeSettings = { enabled: true, saturation: 1.1, contrast: 0.12, split: 1, srgb: 0.15 };

export function gradeSettings(cfg: any): GradeSettings
{
	const g = cfg && cfg.graphics && typeof cfg.graphics === 'object' ? cfg.graphics : {};
	const out: GradeSettings = Object.assign({}, GRADE_DEFAULTS);
	const num = (v: any) => typeof v === 'number' && isFinite(v);
	if (typeof g.colorGrade === 'boolean') out.enabled = g.colorGrade;
	if (num(g.gradeSaturation)) out.saturation = Math.max(0, Math.min(2, g.gradeSaturation));
	if (num(g.gradeContrast)) out.contrast = Math.max(0, Math.min(1, g.gradeContrast));
	if (num(g.gradeSplit)) out.split = Math.max(0, Math.min(2, g.gradeSplit));
	if (num(g.srgbOutput)) out.srgb = Math.max(0, Math.min(1, g.srgbOutput));
	return out;
}

function lit(v: number): string
{
	const s = (Math.round(v * 10000) / 10000).toString();
	return s.indexOf('.') >= 0 || s.indexOf('e') >= 0 ? s : s + '.0';
}

/** GLSL `vec3 rrGrade( vec3 c )` for these settings (identity when off). */
export function gradeGLSL(s: GradeSettings): string
{
	if (!s.enabled) return 'vec3 rrGrade( vec3 c ) { return c; }';
	return [
		'vec3 rrGrade( vec3 c ) {',
		'	c = clamp( c, 0.0, 1.0 );',
		'	c = mix( c, pow( c, vec3( 0.4545 ) ), ' + lit(s.srgb) + ' );',
		'	float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );',
		'	c = mix( vec3( l ), c, ' + lit(s.saturation) + ' );',
		'	c = mix( c, c * c * ( 3.0 - 2.0 * c ), ' + lit(s.contrast) + ' );',
		'	c += vec3( 0.018, 0.004, -0.02 ) * ( l - 0.4 ) * ' + lit(s.split) + ';',
		'	return clamp( c, 0.0, 1.0 );',
		'}',
	].join('\n');
}

let ORIGINAL: string = null;
let PARS: string = null;
let CURRENT = '';

/** Installs (or removes) the grade in three's tone-mapping chunk. Returns true when the chunk changed. */
export function installGrade(s: GradeSettings): boolean
{
	const SC = T.ShaderChunk;
	if (!SC || typeof SC.tonemapping_fragment !== 'string') return false;
	if (ORIGINAL === null) ORIGINAL = SC.tonemapping_fragment;
	const key = s.enabled ? JSON.stringify(s) : 'off';
	if (key === CURRENT) return false;
	CURRENT = key;
	if (PARS === null) PARS = SC.tonemapping_pars_fragment;
	if (!s.enabled) { SC.tonemapping_fragment = ORIGINAL; SC.tonemapping_pars_fragment = PARS; return true; }
	// the function goes in through the pars chunk (shared by every material that tone maps)
	SC.tonemapping_pars_fragment = PARS + '\n' + gradeGLSL(s) + '\n';
	SC.tonemapping_fragment = ORIGINAL + '\n#if defined( TONE_MAPPING )\n\tgl_FragColor.rgb = rrGrade( gl_FragColor.rgb );\n#endif\n';
	return true;
}
