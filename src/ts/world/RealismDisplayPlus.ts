/*
 * RealismDisplayPlus.ts  [v80]
 * ----------------------------
 * The v80 display / graphics options that sit on top of RealismPerformance:
 *
 *   - FPS cap (30 / 45 / 60 / unlimited): World.render skips whole frames (logic + draw) until 1/cap has passed.
 *   - Render scale (50-100 %) and Auto pixel adjustment (dynamic resolution): world.realismRenderScale is
 *     scale x dynamic factor; RealismPerformance.apply multiplies the pixel ratio by it. The dynamic factor drops
 *     0.1 when FPS sits under the target for ~1.5 s and climbs back 0.05 when there is headroom for ~4 s.
 *   - Clarity, Vibrance and Look (Normal / Vibrant / Warm / Cool): a CSS filter on the game canvas. It is applied
 *     by the browser compositor, costs no shader recompile and changes live.
 *   - Shadow quality (Off / Low / Medium / High / Ultra): realtime shadows + shadow map size (512..2048).
 *   - Reflections: a 64-128 px environment cube map around the camera, one face rendered per frame
 *     (spread over 6 frames), refreshed every few seconds or after a big move, applied to vehicle paint and glass.
 *     These are environment-map reflections, not ray tracing.
 *   - Physics: solver iterations by preset (6 low, 8 medium, 10 high / ultra).
 *   - One renderer.compile() pass after load so materials compile behind the start screen, not mid-drive.
 *
 * Saved to localStorage 'realismRoleplay.display.v80'. Everything applies live.
 */

import * as THREE from 'three';
import { RealismCtx } from './RealismContext';
import { IUpdatable } from '../interfaces/IUpdatable';

const KEY = 'realismRoleplay.display.v80';

export interface DisplaySettings
{
	fpsCap: number;          // 0 = unlimited
	renderScale: number;     // 0.5..1
	autoRes: boolean;
	minScale: number;        // floor for auto pixel adjustment
	clarity: number;         // 0..1
	vibrance: number;        // 0..2 (1 = neutral)
	look: string;            // normal | vibrant | warm | cool
	reflections: boolean;
	shadowQuality: string;   // off | low | medium | high | ultra | preset
}

export const DISPLAY_DEFAULTS: DisplaySettings = {
	fpsCap: 60, renderScale: 1, autoRes: true, minScale: 0.6, clarity: 0.35, vibrance: 1.2, look: 'vibrant',
	reflections: true, shadowQuality: 'preset',
};

const SHADOW_SIZES: { [k: string]: number } = { low: 512, medium: 1024, high: 2048, ultra: 2048 };

function readSaved(): any
{
	try { const r = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null; return r ? JSON.parse(r) : {}; }
	catch (e) { return {}; }
}

export class RealismDisplayPlus implements IUpdatable
{
	public updateOrder = 8.5;
	public settings: DisplaySettings;
	public dynScale = 1;

	private ctx: RealismCtx;
	private w: any;
	private lowT = 0;
	private highT = 0;
	private fpsAvg = 60;
	private compiled = false;
	private frames = 0;

	// reflections
	private cube: any = null;
	private cubeFace = -1;
	private cubeT = 99;
	private cubeAt = new THREE.Vector3(1e9, 0, 0);
	private envMats: any[] = [];
	private scanT = 0;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.w = ctx.world as any;
		const cfgD: any = (ctx.cfg as any).display || {};
		this.settings = Object.assign({}, DISPLAY_DEFAULTS, cfgD, readSaved());
		this.w.realismDisplay = this;
		this.applyAll();
	}

	/** Changes one setting, saves, applies. */
	public set(key: string, v: any): void
	{
		(this.settings as any)[key] = v;
		this.save();
		this.applyAll();
	}

	public save(): void
	{
		try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(this.settings)); } catch (e) { /* private mode */ }
	}

	public reset(): void
	{
		this.settings = Object.assign({}, DISPLAY_DEFAULTS);
		try { if (typeof localStorage !== 'undefined') localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
		this.applyAll();
	}

	private presetName(): string { return String((this.ctx as any).presetName || ''); }

	/** High / Ultra only: on Low / Medium (the Chromebook auto presets) the extra cube faces aren't worth it. */
	public reflectionsOn(): boolean { const p = this.presetName(); return !!this.settings.reflections && (p === 'high' || p === 'ultra'); }

	public applyAll(): void
	{
		const s = this.settings, w = this.w;
		w.realismFpsCap = s.fpsCap > 0 ? s.fpsCap : 0;
		if (!s.autoRes) this.dynScale = 1;
		this.applyResolution();
		this.applyFilter();
		this.applyShadows();
		this.applyPhysics();
		if (!this.reflectionsOn()) this.clearEnv();
	}

	private applyResolution(): void
	{
		const s = this.settings;
		const rs = Math.max(0.5, Math.min(1, Number(s.renderScale) || 1)) * this.dynScale;
		this.w.realismRenderScale = rs;
		const perf = this.w.realismPerformance;
		if (perf && typeof perf.reapplyResolution === 'function') { try { perf.reapplyResolution(); } catch (e) { /* headless */ } }
	}

	/** CSS filter on the canvas: vibrance (saturate), clarity (contrast), look (tint). Free to change live. */
	public filterString(): string
	{
		const s = this.settings;
		let sat = Math.max(0, Math.min(2, Number(s.vibrance)));
		let con = 1 + Math.max(0, Math.min(1, Number(s.clarity))) * 0.12;
		let extra = '';
		if (s.look === 'vibrant') { sat *= 1.1; con += 0.03; }
		else if (s.look === 'warm') extra = ' sepia(0.14)';
		else if (s.look === 'cool') extra = ' hue-rotate(-6deg) brightness(1.02)';
		if (Math.abs(sat - 1) < 0.005 && Math.abs(con - 1) < 0.005 && !extra) return '';
		return 'saturate(' + sat.toFixed(3) + ') contrast(' + con.toFixed(3) + ')' + extra;
	}

	private applyFilter(): void
	{
		const r = this.w.renderer;
		const el: any = r && r.domElement;
		if (el && el.style) { try { el.style.filter = this.filterString(); } catch (e) { /* headless */ } }
	}

	private applyShadows(): void
	{
		const q = this.settings.shadowQuality;
		const perf = this.w.realismPerformance;
		if (!perf || typeof perf.setValues !== 'function' || !q || q === 'preset') return;
		try
		{
			if (q === 'off') perf.setValues({ shadows: false });
			else perf.setValues({ shadows: true, shadowMapSize: SHADOW_SIZES[q] || 1024 });
		}
		catch (e) { /* headless */ }
	}

	private applyPhysics(): void
	{
		const pw = this.w.physicsWorld;
		if (!pw || !pw.solver) return;
		const p = this.presetName();
		pw.solver.iterations = p === 'low' ? 6 : p === 'medium' ? 8 : 10;
	}

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const w = this.w;
		this.frames++;
		// precompile every material once, early (behind the start screen), so no mid-game shader hitches
		if (!this.compiled && this.frames > 2 && w.renderer && w.graphicsWorld && w.camera)
		{
			this.compiled = true;
			try { w.renderer.compile(w.graphicsWorld, w.camera); } catch (e) { /* headless */ }
			this.applyPhysics();
		}
		const dt = Math.max(0.0001, Math.min(0.5, unscaledTimeStep || timeStep || 0.016));
		this.fpsAvg += (1 / dt - this.fpsAvg) * Math.min(1, dt * 2);
		this.autoResolution(dt);
		if (this.reflectionsOn()) this.updateReflections(dt);
	}

	private autoResolution(dt: number): void
	{
		const s = this.settings;
		if (!s.autoRes || this.w.realismSkipRender) { this.lowT = this.highT = 0; return; }
		const perf = this.w.realismPerformance;
		const fps = perf && perf.fps > 0 ? perf.fps : this.fpsAvg;
		const target = Number((this.ctx.cfg.performance as any).targetFps) || 30;
		const minS = Math.max(0.4, Math.min(1, Number(s.minScale) || 0.6));
		if (fps < target - 2) { this.lowT += dt; this.highT = 0; }
		else if (fps > target * 1.35 || (s.fpsCap > 0 && fps >= s.fpsCap - 2)) { this.highT += dt; this.lowT = 0; }
		else { this.lowT = Math.max(0, this.lowT - dt); this.highT = Math.max(0, this.highT - dt); }
		if (this.lowT > 1.5 && this.dynScale > minS + 0.001)
		{
			this.dynScale = Math.max(minS, this.dynScale - 0.1); this.lowT = 0; this.applyResolution();
		}
		else if (this.highT > 4 && this.dynScale < 0.999)
		{
			this.dynScale = Math.min(1, this.dynScale + 0.05); this.highT = 0; this.applyResolution();
		}
	}

	// ------------------------------------------------------------------ reflections

	private ensureCube(): any
	{
		if (this.cube) return this.cube;
		const T: any = THREE;
		if (typeof T.CubeCamera !== 'function') return null;
		const res = this.presetName() === 'ultra' ? 128 : 64;
		this.cube = new T.CubeCamera(1, 160, res, { format: T.RGBFormat, magFilter: T.LinearFilter, minFilter: T.LinearFilter, generateMipmaps: false });
		this.cube.name = 'rrEnvCube';
		return this.cube;
	}

	private updateReflections(dt: number): void
	{
		const w = this.w;
		if (!w.renderer || !w.graphicsWorld || !w.camera || w.realismSkipRender) return;
		const cube = this.ensureCube();
		if (!cube) return;
		// patch new vehicles' paint / glass every 2 s
		this.scanT -= dt;
		if (this.scanT <= 0) { this.scanT = 2; this.scanVehicles(cube.renderTarget.texture); }
		if (this.cubeFace < 0)
		{
			this.cubeT += dt;
			const moved = this.cubeAt.distanceToSquared(w.camera.position) > 40 * 40;
			const every = this.presetName() === 'ultra' ? 2.5 : 4;
			if (this.cubeT < every && !moved) return;
			this.cubeT = 0;
			this.cubeAt.copy(w.camera.position);
			cube.position.copy(w.camera.position);
			cube.updateMatrixWorld(true);
			this.cubeFace = 0;
		}
		// one face per frame: 1/6 of the cost each frame instead of a 6x spike
		const r = w.renderer, scene = w.graphicsWorld;
		const cam = cube.children[this.cubeFace];
		const prevRT = r.getRenderTarget();
		const sm = r.shadowMap, need = sm.needsUpdate, au = sm.autoUpdate;
		sm.autoUpdate = false; sm.needsUpdate = false;
		try { r.setRenderTarget(cube.renderTarget, this.cubeFace); r.render(scene, cam); }
		catch (e) { this.settings.reflections = false; console.warn('[Realism] reflections off', e); }
		r.setRenderTarget(prevRT);
		sm.autoUpdate = au; sm.needsUpdate = need;
		this.cubeFace++;
		if (this.cubeFace >= 6) this.cubeFace = -1;
	}

	private scanVehicles(tex: any): void
	{
		const vs: any[] = this.w.vehicles || [];
		for (let i = 0; i < vs.length; i++)
		{
			const v = vs[i];
			if (!v || v.rrEnvDone) continue;
			v.rrEnvDone = true;
			v.traverse((o: any) =>
			{
				if (!o.isMesh || !o.material) return;
				const mats = Array.isArray(o.material) ? o.material : [o.material];
				for (const m of mats)
				{
					if (!m || m.userData.rrEnv || m.envMap || !('envMap' in m)) continue;
					const n = String(m.name || '').toLowerCase();
					const glass = /glass|window|windshield/.test(n) || (m.transparent && m.opacity < 0.9);
					const paint = /paint|body|car|chassis|livery|metal|chrome/.test(n);
					if (!glass && !paint) continue;
					m.userData.rrEnv = true;
					m.envMap = tex;
					if ('envMapIntensity' in m) m.envMapIntensity = glass ? 1.0 : 0.6;
					if ('reflectivity' in m && !('envMapIntensity' in m)) m.reflectivity = glass ? 0.5 : 0.25;
					m.needsUpdate = true;
					this.envMats.push(m);
				}
			});
		}
	}

	private clearEnv(): void
	{
		for (const m of this.envMats) { m.envMap = null; m.userData.rrEnv = false; m.needsUpdate = true; }
		this.envMats.length = 0;
		const vs: any[] = this.w.vehicles || [];
		for (const v of vs) if (v) v.rrEnvDone = false;
		this.cubeFace = -1;
		this.cubeT = 99;
	}
}
