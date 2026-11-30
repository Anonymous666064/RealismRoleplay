/*
 * RealismDayNight.ts
 * ------------------
 * Day / night cycle for San Verano County.
 *
 *  - A game clock (0..24 h) runs at `cycleMinutes` real minutes per game day. It stops while the
 *    game is paused (it runs on the scaled time step, which is 0 in the menus).
 *  - The clock drives Sketchbook's sky (sun elevation), the sun / moon light (colour, strength,
 *    direction), the ambient (hemisphere) light and the fog colour, all smoothly.
 *  - Night = street lamp heads lit, facade windows glowing, and the point-light pool in
 *    RealismPerformance moved to street lamps / porch lights. Day = all of that off.
 *    Every switch is a material colour change: no extra draw calls, no shader recompiles.
 *  - Nights are never pitch black: a bluish moonlight + ambient floor (`nightBrightness`).
 *
 * [AC] Stylised sky + lighting upgrade (graphics.stylisedSky, default on):
 *  - Sketchbook's sky dome is hidden and RealismStylisedSky (a port of Patch "stylised-sky", MIT) drawn
 *    instead: time-of-day gradient, sun disc, drifting clouds, wisps, stars and a moon.
 *  - The sun follows an arc (rises at the old sunrise azimuth, peaks at `world.sunMaxElevation`, sets at the
 *    old sunset azimuth) so shadows lengthen and sweep through the day; the CSM shadows follow it as before.
 *  - Sun colour / strength, hemisphere colour / strength and the fog colour come from the sky's palette, the fog
 *    colour matched to the sky's horizon on screen, with warm sunrise / sunset tints. Fog closes in a little at
 *    dusk and at night.
 *  - Emissive materials (neon, signs, glow) brighten smoothly at night (`graphics.nightEmissiveBoost`).
 *  - window.RealismTime: getHour / setHour / pause / setSpeed / isNight / nightFactor / clockText / sky weather.
 *  - graphics.stylisedSky false = the previous behaviour, unchanged.
 *
 * realism-config.js:  dayNight: { enabled: true, cycleMinutes: 24, startHour: 12 }   (still read)
 *                     world: { dayNight: true, dayLengthMinutes: 48, startHour: 17.5 }   ([AC] win over dayNight.*)
 * Shared state:       (world as any).realismTime = { hour }   (same object, updated in place)
 *                     (world as any).realismDayNight          (this object)
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import { readSaved } from './RealismSettingsStore';
import { RealismStylisedSky } from './RealismStylisedSky';
import { gradeGLSL, gradeSettings, installGrade } from './RealismColorGrade';

export interface DayNightSettings
{
	/** false: the clock stands still at `startHour` (the time slider still works). */
	enabled: boolean;
	/** Real minutes for one full game day. */
	cycleMinutes: number;
	/** Game hour when the world starts, 0..24 (12 = noon). */
	startHour: number;
	/** 0..1, how bright the night is compared to the day (moonlight + ambient). */
	nightBrightness: number;
	/** Facade windows glow at night. */
	windowsAtNight: boolean;
}

export const DAY_NIGHT_DEFAULTS: DayNightSettings = {
	enabled: true,
	cycleMinutes: 48,
	startHour: 17.5,
	nightBrightness: 0.35,
	windowsAtNight: true,
};

/** [AC] graphics.* keys for the stylised sky (all optional). */
export interface SkySettings
{
	stylisedSky: boolean;
	/** 'auto' (from the performance preset) | 'low' | 'medium' | 'high' */
	skyQuality: string;
	/** 0..1 cloud cover. */
	skyCover: number;
	/** 'clear' | 'fair' | 'overcast' | 'rain' | 'storm' */
	skyWeather: string;
	/** m/s cloud drift. */
	skyWind: number;
	/** Highest sun elevation in degrees (noon). */
	sunMaxElevation: number;
	/** Emissive materials at night = base x (1 + boost). 0 = off. */
	nightEmissiveBoost: number;
	/** Fog closes in at dusk / night (0 = off, 1 = default amount). */
	fogByTime: number;
	/** renderer.toneMappingExposure (ACES). */
	exposure: number;
	/** Show the game clock in the minimap info strip. */
	showClock: boolean;
}

export const SKY_DEFAULTS: SkySettings = {
	stylisedSky: true, skyQuality: 'auto', skyCover: 0.35, skyWeather: 'fair', skyWind: 12,
	sunMaxElevation: 62, nightEmissiveBoost: 0.8, fogByTime: 1, exposure: 1.0, showClock: true,
};

function num(v: any): boolean { return typeof v === 'number' && isFinite(v); }

/** Settings from defaults <- cfg.dayNight (legacy) <- cfg.world (AC) <- the player's saved settings menu values. */
export function dayNightSettings(cfg: any, saved?: any): DayNightSettings
{
	const user = cfg && cfg.dayNight && typeof cfg.dayNight === 'object' ? cfg.dayNight : {};
	const out: DayNightSettings = Object.assign({}, DAY_NIGHT_DEFAULTS);
	if (typeof user.enabled === 'boolean') out.enabled = user.enabled;
	if (num(user.cycleMinutes) && user.cycleMinutes > 0) out.cycleMinutes = user.cycleMinutes;
	if (num(user.startHour)) out.startHour = ((user.startHour % 24) + 24) % 24;
	if (typeof user.nightBrightness === 'number') out.nightBrightness = Math.max(0.05, Math.min(1, user.nightBrightness));
	if (typeof user.windowsAtNight === 'boolean') out.windowsAtNight = user.windowsAtNight;
	const w = cfg && cfg.world && typeof cfg.world === 'object' ? cfg.world : {};
	if (typeof w.dayNight === 'boolean') out.enabled = w.dayNight;
	if (num(w.dayLengthMinutes) && w.dayLengthMinutes > 0) out.cycleMinutes = w.dayLengthMinutes;
	if (num(w.startHour)) out.startHour = ((w.startHour % 24) + 24) % 24;
	// the settings menu's saved values win (they were merged into cfg.dayNight, under cfg.world)
	const sv = saved && saved.dayNight && typeof saved.dayNight === 'object' ? saved.dayNight : null;
	if (sv)
	{
		if (typeof sv.enabled === 'boolean') out.enabled = sv.enabled;
		if (num(sv.cycleMinutes) && sv.cycleMinutes > 0) out.cycleMinutes = sv.cycleMinutes;
		if (num(sv.hour)) out.startHour = ((sv.hour % 24) + 24) % 24;
	}
	return out;
}

export function skySettings(cfg: any, saved?: any): SkySettings
{
	const g = cfg && cfg.graphics && typeof cfg.graphics === 'object' ? cfg.graphics : {};
	const w = cfg && cfg.world && typeof cfg.world === 'object' ? cfg.world : {};
	const out: SkySettings = Object.assign({}, SKY_DEFAULTS);
	if (typeof g.stylisedSky === 'boolean') out.stylisedSky = g.stylisedSky;
	if (typeof g.skyQuality === 'string') out.skyQuality = g.skyQuality;
	if (num(g.skyCover)) out.skyCover = Math.max(0, Math.min(1, g.skyCover));
	if (typeof g.skyWeather === 'string') out.skyWeather = g.skyWeather;
	if (num(g.skyWind)) out.skyWind = Math.max(0, g.skyWind);
	if (num(w.sunMaxElevation)) out.sunMaxElevation = Math.max(10, Math.min(90, w.sunMaxElevation));
	if (num(g.nightEmissiveBoost)) out.nightEmissiveBoost = Math.max(0, Math.min(4, g.nightEmissiveBoost));
	if (num(g.fogByTime)) out.fogByTime = Math.max(0, Math.min(2, g.fogByTime));
	if (num(g.exposure) && g.exposure > 0) out.exposure = Math.min(3, g.exposure);
	if (typeof w.showClock === 'boolean') out.showClock = w.showClock;
	const sg = saved && saved.graphics && typeof saved.graphics === 'object' ? saved.graphics : null;
	if (sg && typeof sg.stylisedSky === 'boolean') out.stylisedSky = sg.stylisedSky;
	return out;
}

function smooth(a: number, b: number, v: number): number
{
	const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
	return t * t * (3 - 2 * t);
}

const DAY_FOG = new THREE.Color(0xbccfe0);
const DUSK_FOG = new THREE.Color(0xc7a58e);
const NIGHT_FOG = new THREE.Color(0x0e1626);
const SUN_WHITE = new THREE.Color(0xffffff);
const SUN_LOW = new THREE.Color(0xffa860);
const MOON = new THREE.Color(0x9db2ff);
const HEMI_DAY = new THREE.Color().setHSL(0.59, 0.4, 0.6);
const HEMI_DAY_GROUND = new THREE.Color().setHSL(0.095, 0.2, 0.75);
const HEMI_NIGHT = new THREE.Color(0x6d80b0);
const HEMI_NIGHT_GROUND = new THREE.Color(0x2c3240);
const WINDOW_GLOW = new THREE.Color(0xffd890);
/** Old sunrise azimuth (Sketchbook's Sun_Rotation default): the sun rises here and sets opposite, as before. */
const SUN_THETA = 145;

export class RealismDayNight implements IUpdatable
{
	/** After Sky (5): overrides the light direction / ambient Sky just set. */
	public updateOrder: number = 6;
	public settings: DayNightSettings;
	/** [AC] graphics / sky settings. */
	public sky: SkySettings;
	/** Shared with other systems as (world as any).realismTime. */
	public time: { hour: number } = { hour: 12 };
	public night = false;
	/** [AC] 0 day .. 1 full night, smooth (for headlights, fire glow, ...). */
	public nightK = 0;
	/** [AC] RealismTime.pause(): the clock stands still (the world keeps running). */
	public paused = false;
	/** [AC] RealismTime.setSpeed(): clock speed multiplier on top of cycleMinutes. */
	public speed = 1;
	/** [AC] The stylised sky (null when graphics.stylisedSky is off or before it is made). */
	public stylised: RealismStylisedSky = null;
	/** [AC] Sun direction (unit, towards the sun) of the stylised arc. */
	public sunDir = new THREE.Vector3(0, 1, 0);
	public moonDir = new THREE.Vector3(0, -1, 0);

	private ctx: RealismCtx;
	private world: any;
	private sunBase = 2.5;
	private lamps: THREE.Material[] = [];
	private windows: THREE.Material[] = [];
	private emissives: any[] = [];
	private emissiveK = -1;
	private scanned = false;
	private applied = -1;           // last applied hour (skips work when the clock stands still)
	private tmpColor = new THREE.Color();
	private tmpDir = new THREE.Vector3();
	private fogFarSet = -1;
	private fogBaseNear = 380;
	private fogBaseFar = 1000;
	private presetRef: any = null;
	private lightVersion = -1;
	private legacySkyWasVisible = true;
	private api: any = null;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		let saved: any = null;
		try { saved = readSaved(); } catch (e) { saved = null; }
		this.settings = dayNightSettings(ctx.cfg, saved);
		this.sky = skySettings(ctx.cfg, saved);
		this.time.hour = this.settings.startHour;
		const csm: any = this.world.sky ? this.world.sky.csm : null;
		if (csm && typeof csm.lightIntensity === 'number') this.sunBase = csm.lightIntensity;
		this.world.realismTime = this.time;
		this.world.realismDayNight = this;
		if (this.world.renderer && num(this.sky.exposure)) this.world.renderer.toneMappingExposure = this.sky.exposure;
		this.setStylisedSky(this.sky.stylisedSky);
		this.installApi();
		this.applyNow();
	}

	public setEnabled(on: boolean): void { this.settings.enabled = on; }
	public setCycleMinutes(m: number): void { if (m > 0) this.settings.cycleMinutes = m; }
	public setHour(h: number): void { this.time.hour = ((h % 24) + 24) % 24; this.refreshSky(); this.applyNow(); }

	/** [AC] Pushes the current hour into the stylised sky's palette right away (setHour, toggles). */
	private refreshSky(): void
	{
		if (!this.stylised || !this.sky.stylisedSky) return;
		this.sunHour = -1;
		this.computeSun();
		this.stylised.invalidate();
		this.stylised.update(0, this.sunDir, this.moonDir);
	}
	public get hour(): number { return this.time.hour; }
	/** [AC] Lamps-on night (with hysteresis), for car headlights / fire glow. */
	public isNight(): boolean { return this.night; }

	/** "13:05" */
	public static format(h: number): string
	{
		const t = Math.floor(((h % 24) + 24) % 24 * 60);
		const hh = Math.floor(t / 60), mm = t % 60;
		return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		if (this.settings.enabled && !this.paused && timeStep > 0)
		{
			this.time.hour = (this.time.hour + timeStep * this.speed * 24 / (this.settings.cycleMinutes * 60)) % 24;
		}
		if (this.stylised && this.sky.stylisedSky)
		{
			this.computeSun();
			this.stylised.update(timeStep, this.sunDir, this.moonDir);
		}
		this.applyNow();
		// Sky.update re-sets the light direction from the sun every frame; at night use the moon.
		this.lightDirection();
	}

	// ---------------------------------------------------------------- [AC] stylised sky on / off

	/** Turns the stylised sky (and its lighting) on or off at runtime. */
	public setStylisedSky(on: boolean): void
	{
		this.sky.stylisedSky = on;
		const sk: any = this.world.sky;
		if (on && !this.stylised && sk)
		{
			try
			{
				const grade = gradeSettings(this.ctx.cfg);
				installGrade(grade);   // no-op when RealismWorldBuilder already did it
				this.stylised = new RealismStylisedSky({
					quality: this.skyQuality(), cover: this.sky.skyCover, weather: this.sky.skyWeather,
					wind: this.sky.skyWind, grade: gradeGLSL(grade),
				});
				if (typeof sk.add === 'function') sk.add(this.stylised.mesh); else this.world.graphicsWorld.add(this.stylised.mesh);
			}
			catch (e) { console.warn('[Realism] stylised sky failed, keeping the old sky', e); this.stylised = null; this.sky.stylisedSky = false; on = false; }
		}
		if (this.stylised) this.stylised.mesh.visible = on;
		const skyMesh: any = sk ? sk.skyMesh : null;
		if (skyMesh)
		{
			if (on) { this.legacySkyWasVisible = skyMesh.visible !== false; skyMesh.visible = false; }
			else skyMesh.visible = this.legacySkyWasVisible;
		}
		if (!on && sk)
		{
			// back to the old fixed rotation and fog distances
			const p: any = this.world.params;
			if (p) sk.theta = typeof p.Sun_Rotation === 'number' ? p.Sun_Rotation : SUN_THETA;
			this.restoreFog();
		}
		this.applied = -1;
		this.lightVersion = -1;
		this.refreshSky();
		this.applyNow();
	}

	private skyQuality(): string
	{
		const q = this.sky.skyQuality;
		if (q === 'low' || q === 'medium' || q === 'high') return q;
		const p: any = this.ctx.preset || {};
		if (!p.fxaa && (p.pixelRatio || 1) < 0.9) return 'low';
		return p.shadows ? 'high' : 'medium';
	}

	// ---------------------------------------------------------------- apply

	/** Pushes the current hour into the sky, lights, fog and lamps. */
	public applyNow(): void
	{
		const world = this.world;
		if (!world.sky) return;
		if (this.stylised && this.sky.stylisedSky) this.applyStylised();
		else this.applyLegacy();
	}

	private applyLegacy(): void
	{
		const world = this.world;
		const h = this.time.hour;
		const s = Math.sin(2 * Math.PI * (h - 6) / 24);         // sun height, -1 (midnight) .. 1 (noon)
		const phi = 180 * (h - 6) / 12;                          // Sketchbook sun elevation (0 east horizon .. 180 west)
		const sky: any = world.sky;
		if (Math.abs(this.applied - h) > 1e-4)
		{
			world.params.Sun_Elevation = phi;
			sky.phi = phi;                                        // moves the sun on the sky dome
			this.applied = h;
		}
		const nb = this.settings.nightBrightness;
		const day = smooth(-0.1, 0.25, s);                       // 0 night .. 1 day
		const sunUp = smooth(0, 0.45, s);                        // full sun from ~8:00 to ~16:00
		const moonUp = smooth(0, 0.22, -s);
		this.nightK = 1 - day;

		// sun / moon light (the CSM directional lights)
		const csm: any = sky.csm;
		if (csm && csm.lights)
		{
			let intensity: number;
			if (s >= 0)
			{
				intensity = this.sunBase * sunUp;
				this.tmpColor.copy(SUN_LOW).lerp(SUN_WHITE, smooth(0.05, 0.45, s));
			}
			else
			{
				intensity = this.sunBase * 0.6 * nb * moonUp;
				this.tmpColor.copy(MOON);
			}
			for (let i = 0; i < csm.lights.length; i++)
			{
				csm.lights[i].intensity = intensity;
				csm.lights[i].color.copy(this.tmpColor);
			}
		}

		// ambient (hemisphere light; Sky's own formula breaks below the horizon, so it is set here)
		const hemi: any = sky.hemiLight;
		if (hemi)
		{
			const p = Math.max(0, Math.min(180, phi));
			const dayHemi = 0.3 + Math.pow(Math.max(0, 1 - Math.abs(p - 90) / 90), 0.25) * 0.6;
			const nightHemi = 0.3 + 0.5 * nb;
			hemi.intensity = nightHemi + (dayHemi - nightHemi) * day;
			hemi.color.copy(HEMI_NIGHT).lerp(HEMI_DAY, day);
			hemi.groundColor.copy(HEMI_NIGHT_GROUND).lerp(HEMI_DAY_GROUND, day);
		}

		// fog follows the sky so the horizon never glows white at night
		const fog: any = world.graphicsWorld.fog;
		if (fog && fog.color)
		{
			const dusk = smooth(0.35, 0.0, Math.abs(s)) * day;   // warm band around sunrise / sunset
			fog.color.copy(NIGHT_FOG).lerp(DAY_FOG, day).lerp(DUSK_FOG, dusk * 0.6);
		}

		// lamps on / off (with a little hysteresis so they don't flicker at the threshold)
		const night = this.night ? s < 0.14 : s < 0.1;
		if (night !== this.night || !this.scanned) this.setNight(night);
		this.applyEmissive();
	}

	/** [AC] Sun on its arc, lights / fog from the stylised sky's palette. Allocation-free. */
	private applyStylised(): void
	{
		const world = this.world;
		const sky: any = world.sky;
		const st = this.stylised;
		const h = this.time.hour;
		this.computeSun();
		const s = this.sunH, elDeg = this.elDeg, theta = this.theta;
		// quality follows the performance preset (and the FPS governor)
		if (this.presetRef !== this.ctx.preset)
		{
			this.presetRef = this.ctx.preset;
			st.setQuality(this.skyQuality());
		}
		// lights and fog follow the sky's palette: only when it was re-applied (every few frames with the clock
		// running) or the optimizer moved the fog
		const fog: any = world.graphicsWorld.fog;
		const fogMoved = !!fog && typeof fog.far === 'number' && fog.far !== this.fogFarSet;
		if (st.version === this.lightVersion && !fogMoved)
		{
			if (!this.scanned) this.setNight(this.night);
			return;
		}
		this.lightVersion = st.version;
		// the sun on Sketchbook's sky (moves the CSM shadows; its phi setter also resets the hemisphere, set below)
		if (Math.abs(this.applied - h) > 1e-4)
		{
			world.params.Sun_Elevation = 180 * (h - 6) / 12;     // same meaning as before (isNight fallback, dev GUI)
			sky._theta = theta;                                    // set both, then one refresh
			sky.phi = elDeg;
			this.applied = h;
		}
		const pal = st.pal;
		const nightK = st.nightK;
		this.nightK = smooth(0, 1, (-elDeg + 4) / 12);
		const nb = this.settings.nightBrightness;
		const dim = st.sunDim;

		// sun / moon (CSM directional lights): palette colour, the old strengths
		const csm: any = sky.csm;
		if (csm && csm.lights)
		{
			const moonUp = smooth(0, 0.22, -s);
			const sunK = Math.min(1, pal.int / 2.6) * (1 - nightK) * dim;
			const intensity = this.sunBase * sunK + this.sunBase * 0.6 * nb * moonUp * nightK;
			for (let i = 0; i < csm.lights.length; i++)
			{
				csm.lights[i].intensity = intensity;
				csm.lights[i].color.copy(st.sunLightColor);
			}
		}

		// ambient: the old day / night colours, tinted by the sky's horizon at sunrise / sunset
		const hemi: any = sky.hemiLight;
		if (hemi)
		{
			const day = 1 - nightK;
			const noonK = Math.max(0, Math.min(1, elDeg / this.sky.sunMaxElevation));
			const dayHemi = 0.3 + Math.pow(noonK, 0.25) * 0.6;
			const nightHemi = 0.3 + 0.5 * nb;
			hemi.intensity = (nightHemi + (dayHemi - nightHemi) * day) * (0.75 + 0.25 * dim);
			const warm = smooth(18, 2, elDeg) * smooth(-8, 0, elDeg);
			const hz = st.uniforms.uHorizon.value;
			const hm = Math.max(hz.x, hz.y, hz.z, 1e-4);
			hemi.color.copy(HEMI_NIGHT).lerp(HEMI_DAY, day);
			this.tmpColor.setRGB(hz.x / hm, hz.y / hm, hz.z / hm);
			hemi.color.lerp(this.tmpColor, warm * 0.45);
			hemi.groundColor.copy(HEMI_NIGHT_GROUND).lerp(HEMI_DAY_GROUND, day);
			hemi.groundColor.lerp(this.tmpColor, warm * 0.25);
		}

		// fog: the sky's horizon colour as it lands on screen, and a little closer at dusk / night
		if (fog && fog.color)
		{
			const exp = world.renderer ? world.renderer.toneMappingExposure : 1;
			st.horizonFogColor(fog.color, exp);
			// floor so the night horizon never reads as a black wall
			const f = 0.05 + 0.08 * nb;
			if (fog.color.b < f) fog.color.setRGB(Math.max(fog.color.r, f * 0.45), Math.max(fog.color.g, f * 0.6), f);
			if (typeof fog.near === 'number' && typeof fog.far === 'number')
			{
				if (fog.far !== this.fogFarSet) { this.fogBaseNear = fog.near; this.fogBaseFar = fog.far; }   // the optimizer set new distances
				const k = this.sky.fogByTime;
				const dusk = smooth(14, 0, Math.abs(elDeg));
				const nearK = 1 - k * (0.25 * nightK + 0.2 * dusk * (1 - nightK));
				const farK = 1 - k * 0.08 * nightK;
				fog.near = this.fogBaseNear * Math.max(0.3, nearK);
				fog.far = this.fogBaseFar * Math.max(0.5, Math.min(1, farK));
				this.fogFarSet = fog.far;
			}
		}

		// lamps on / off at dusk (hysteresis), as before
		const night = this.night ? elDeg < 5 : elDeg < 3.5;
		if (night !== this.night || !this.scanned) this.setNight(night);
		this.applyEmissive();
	}

	private elDeg = 0;
	private theta = SUN_THETA;

	private sunH = 0;
	private sunHour = -1;

	/** [AC] Sun / moon directions for the current hour on the stylised arc (sunH = sun height -1..1). */
	private computeSun(): void
	{
		const h = this.time.hour;
		if (h === this.sunHour) return;
		this.sunHour = h;
		const s = Math.sin(2 * Math.PI * (h - 6) / 24);          // -1 midnight .. 1 noon
		const elDeg = this.sky.sunMaxElevation * s;
		const theta = SUN_THETA + 180 * (h - 6) / 12;              // rises at 145 deg, sets at 325 deg, as before
		const elR = elDeg * Math.PI / 180, thR = theta * Math.PI / 180;
		this.sunDir.set(Math.sin(thR) * Math.cos(elR), Math.sin(elR), Math.cos(thR) * Math.cos(elR));
		// the moon opposite the sun (the light at night comes from -sun as before); drawn a little off it for a phase
		this.moonDir.set(-this.sunDir.x + 0.28 * Math.cos(thR), -this.sunDir.y + 0.12, -this.sunDir.z - 0.28 * Math.sin(thR)).normalize();
		this.elDeg = elDeg;
		this.theta = theta;
		this.sunH = s;
	}

	private restoreFog(): void
	{
		const fog: any = this.world.graphicsWorld ? this.world.graphicsWorld.fog : null;
		if (fog && this.fogFarSet >= 0 && fog.far === this.fogFarSet) { fog.near = this.fogBaseNear; fog.far = this.fogBaseFar; }
		this.fogFarSet = -1;
	}

	/** At night the directional light comes from the moon (opposite the sun) instead of from below. */
	private lightDirection(): void
	{
		const sky: any = this.world.sky;
		if (!sky || !sky.csm || !sky.sunPosition) return;
		const sp: THREE.Vector3 = sky.sunPosition;
		if (sp.y >= 0) return;   // day: Sky already points it from the sun
		this.tmpDir.set(sp.x, sp.y, sp.z).normalize();   // moon at -sun: light travels along +sun
		sky.csm.lightDirection = this.tmpDir;
	}

	private scan(): void
	{
		this.scanned = true;
		const lamps = new Set<THREE.Material>(), windows = new Set<THREE.Material>(), emissives = new Set<any>();
		const add = (m: any) =>
		{
			if (!m || !m.userData) return;
			if (m.userData.realismNightLamp) lamps.add(m);
			if (m.userData.realismNightWindow) windows.add(m);
			else if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.02) emissives.add(m);   // [AC] neon / signs / glow
		};
		const mats: any = this.ctx.mats;
		for (const k in mats) if (mats.hasOwnProperty(k)) add(mats[k]);
		// instanced / chunk copies of those materials (instMat clones keep the userData flags)
		this.world.graphicsWorld.traverse((o: any) =>
		{
			if (!o.material) return;
			if (Array.isArray(o.material)) o.material.forEach(add); else add(o.material);
		});
		this.lamps = Array.from(lamps);
		this.windows = Array.from(windows);
		// [AC] remember each emissive's own strength once (a material seen again keeps its first base)
		const list = Array.from(emissives);
		for (let i = 0; i < list.length; i++)
		{
			const m = list[i];
			if (typeof m.userData.realismEmissiveBase !== 'number') m.userData.realismEmissiveBase = typeof m.emissiveIntensity === 'number' ? m.emissiveIntensity : 1;
		}
		this.emissives = list;
		this.emissiveK = -1;
	}

	/** [AC] Emissive materials brighten smoothly with the night (a uniform per material, no recompile). */
	private applyEmissive(): void
	{
		const boost = this.sky.nightEmissiveBoost;
		const k = this.sky.stylisedSky ? this.nightK : (this.night ? 1 : 0);
		if (Math.abs(k - this.emissiveK) < 0.01) return;
		this.emissiveK = k;
		const mul = 1 + boost * k;
		for (let i = 0; i < this.emissives.length; i++)
		{
			const m = this.emissives[i];
			m.emissiveIntensity = m.userData.realismEmissiveBase * mul;
		}
	}

	private setNight(on: boolean): void
	{
		this.night = on;
		this.scan();   // once per switch: catches materials created after the last one
		for (let i = 0; i < this.lamps.length; i++)
		{
			const m: any = this.lamps[i];
			if (m.color) m.color.setHex(on ? m.userData.onColor : m.userData.offColor);
		}
		const glow = on && this.settings.windowsAtNight;
		for (let i = 0; i < this.windows.length; i++)
		{
			const m: any = this.windows[i];
			if (!m.emissive) continue;
			if (glow) m.emissive.copy(WINDOW_GLOW).multiplyScalar(0.85);
			else m.emissive.setHex(0x000000);
		}
		const perf = this.world.realismPerformance;
		if (perf && typeof perf.setNight === 'function') perf.setNight(on);
	}

	/** Re-applies the window glow after windowsAtNight changed. */
	public refreshLamps(): void { this.setNight(this.night); }

	// ---------------------------------------------------------------- [AC] window.RealismTime

	/** The game clock for HUDs: "17:30". */
	public clockText(): string { return RealismDayNight.format(this.time.hour); }

	private installApi(): void
	{
		const self = this;
		const api = {
			getHour(): number { return self.time.hour; },
			setHour(h: number): void { if (num(h)) self.setHour(h); },
			/** pause(true / false), or pause() to stop the clock. */
			pause(on?: boolean): void { self.paused = on === undefined ? true : !!on; },
			resume(): void { self.paused = false; },
			isPaused(): boolean { return self.paused; },
			/** Clock speed multiplier (1 = dayLengthMinutes per game day). */
			setSpeed(k: number): void { if (num(k) && k >= 0) self.speed = k; },
			getSpeed(): number { return self.speed; },
			setDayLengthMinutes(m: number): void { self.setCycleMinutes(m); },
			getDayLengthMinutes(): number { return self.settings.cycleMinutes; },
			/** Lamps-on night (street lights lit), with hysteresis. */
			isNight(): boolean { return self.night; },
			/** 0 day .. 1 full night, smooth through dusk / dawn. */
			nightFactor(): number { return self.nightK; },
			/** Unit vector towards the sun (live object: read, don't keep or change). */
			sunDirection(): THREE.Vector3 { return self.sunDir; },
			clockText(): string { return self.clockText(); },
			setWeather(name: string, seconds?: number): void { if (self.stylised) self.stylised.setWeather(name, seconds); },
			getWeather(): string { return self.stylised ? self.stylised.weather : 'fair'; },
			setCloudCover(c: number): void { if (self.stylised && num(c)) self.stylised.setCover(c); },
			setWind(speed: number, degrees?: number): void { if (self.stylised && num(speed)) self.stylised.setWind(speed, degrees); },
			/** Rain the sky's weather asks for, 0..1. */
			rain(): number { return self.stylised ? self.stylised.rain : 0; },
			lightning(big?: number): void { if (self.stylised) self.stylised.flash(big); },
			setStylisedSky(on: boolean): void { self.setStylisedSky(!!on); },
			isStylisedSky(): boolean { return !!(self.stylised && self.sky.stylisedSky); },
			format(h: number): string { return RealismDayNight.format(h); },
			/** world.showClock: the minimap info strip shows clockText(). */
			get showClock(): boolean { return self.sky.showClock; },
			set showClock(on: boolean) { self.sky.showClock = !!on; },
		};
		this.api = api;
		this.world.realismTimeApi = api;
		try { if (typeof window !== 'undefined') (window as any).RealismTime = api; } catch (e) { /* headless */ }
	}

	public getApi(): any { return this.api; }
}
