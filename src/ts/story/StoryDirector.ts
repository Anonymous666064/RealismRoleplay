/*
 * StoryDirector.ts  [Q]
 * ---------------------
 * Runs a scripted mission (a Mission from missions/chNN/*.ts): the step runner and every service the steps use.
 *
 *  - Step runner: one main lane plus background lanes (background(), goTo({ during })). A lane is a stack of
 *    step lists (choices / when() / phone calls push their steps). Each frame every lane advances until a step
 *    has to wait. No allocations per frame: steps keep their state in the lane's fixed fields.
 *  - Dialogue / choices / captions / titles / letterbox / fade / phone / objectives: StoryUI (DOM).
 *  - Cut-scene camera: camShot() drives world.camera after the gameplay camera has run (StoryMode is
 *    updateOrder 9.8, after CameraOperator 4 / collision 4.2 / first person 4.5), blends in and back out.
 *  - Guidance: yellow GPS waypoint + route (RealismGPS, drawn by the minimap with an edge arrow when off map),
 *    blips for mission actors in their cast colour, a floating 3D marker over the destination and a distance
 *    line at the top of the screen.
 *  - Actors (StoryActors.ts), sets and props (StorySets.ts), locations (StoryLocations.ts), rain, sounds.
 *  - Input: one capturing keydown listener (E / Space / Enter advance, 1..9 + arrows pick, O toggles the
 *    objectives); keys it uses are stopped so the player doesn't jump / interact at the same time.
 *    While a line / choice / cut-scene / phone call is up, realismSetUIBlocking('story', true).
 *
 * Everything a mission creates is owned here and removed by stop(): actors, sets, props, markers, blips,
 * waypoint, prompt, rain, volume, clock, player visibility / scale, camera.
 */

import * as THREE from 'three';
import { Mission, Step, ScriptApi, StoryContext, StoryOutcome, StoryMeters, METER_KEYS, At } from './StoryTypes';
import { StoryUI } from './StoryUI';
import { StoryActor, castEntry, storyCast } from './StoryActors';
import { resolveAt, Where, LocationEnv, setAnchor, locationOfSet, applyLocationOverrides, exteriorRef, STORY_LOCATIONS } from './StoryLocations';
import { SETS, PROPS, buildThing, disposeThing, BuiltThing } from './StorySets';
import { StoryNav } from './StoryNav';
import { propModelCfg, upgradeProp } from './StoryProps';
import { sfxFor } from '../world/RealismSfx';
import { loadSharedModel } from '../world/RealismNPCs';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';

const YELLOW = '#f1c40f';

interface Frame { list: Step[]; i: number; }

class Lane
{
	public stack: Frame[] = [];
	public step: Step = null;
	public t = 0;
	public phase = 0;
	public n = 0;
	public x = 0; public y = 0; public z = 0;
	public ref: any = null;
	public done = false;
	public bg: Lane = null;      // goTo({ during }) lane
	constructor(steps: Step[]) { this.stack.push({ list: steps, i: 0 }); }
}

export interface AutoPlay
{
	on: boolean;
	/** Picks a choice (index into labels). Default 0. */
	choose?: (missionId: string, labels: string[], count: number) => number;
	/** Seconds multiplier for waits / camera shots / fades (default 0.01). */
	scale?: number;
}

function ease(k: number, e: string): number
{
	if (e === 'linear') return k;
	if (e === 'in') return k * k;
	if (e === 'out') return 1 - (1 - k) * (1 - k);
	return k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
}

function fmtDist(m: number): string { return m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' m'; }

export class StoryDirector
{
	public world: any;
	public rctx: any;
	public story: any;
	public ui: StoryUI;
	public mission: Mission = null;
	public auto: AutoPlay = { on: false };
	public lanes: Lane[] = [];
	public actors: { [id: string]: StoryActor } = {};
	public things: { [id: string]: BuiltThing } = {};
	public setOrigins: { [id: string]: number[] } = {};
	public pendingMoney = 0;
	/** [U] collision + walking for story actors */
	public nav: StoryNav;
	public actorMs = 0; public actorMsMax = 0;
	public stats: any = { steps: 0, actorsMade: 0, actorsDisposed: 0, thingsMade: 0, thingsDisposed: 0, errors: 0, propModels: 0 };
	public waypoint: { x: number; z: number; label: string } = null;   // also mirrored to RealismGPS
	public lastError = '';

	private sctx: StoryContext = null;
	private api: ScriptApi = null;
	private env: LocationEnv;
	private W: Where = { x: 0, y: 0, z: 0, heading: 0, ok: false };
	private W2: Where = { x: 0, y: 0, z: 0, heading: 0, ok: false };
	private tmpV = new THREE.Vector3();
	private tmpQ = new THREE.Quaternion();
	private choiceCount = 0;
	// input
	private advance = false;
	private ePress = false;
	private pick = -1;
	private keyFn: any = null;
	// blocking
	private blocks = { say: false, lb: false, cam: false, choice: false, phone: false };
	private blocking = false;
	// camera
	private camOn = false;
	private camT = 0; private camDur = 1; private camEase = 'inOut';
	private camFrom = new THREE.Vector3(); private camTo = new THREE.Vector3(); private camLook = new THREE.Vector3();
	private camBlend = 0; private camBlendT = 0;
	private camStartPos = new THREE.Vector3(); private camStartQ = new THREE.Quaternion();
	private camRelT = -1; private camRelDur = 0.6;
	private camFov = 0; private baseFov = 0;
	private camLookActor: StoryActor = null; private camLookH = 1.5;
	// fade
	private fadeFrom = 0; private fadeTo = 0; private fadeT = 0; private fadeDur = 0; private fading = false;
	// guide
	private marker: THREE.Group = null;
	private markerOn = false;
	private guideAcc = 0;
	private guideRadius = 3;
	private guideActor: StoryActor = null;
	private blipAcc = 0;
	private blipIds: string[] = [];
	// rain
	private rain: THREE.Group = null;
	private rainT = 0;
	// phone
	private phoneVibT = 0;
	// restore
	private savedVolume: number = NaN;
	private savedHour: number = NaN; private savedClock: boolean = null;
	private savedPlayerScale: number = NaN;
	private hiddenPlayer: any = null;
	private startPos: number[] = null;
	private promptOn = false;
	private stepBudget = 0;

	constructor(story: any, world: any, rctx: any)
	{
		this.story = story;
		this.world = world;
		this.rctx = rctx || { world: world };
		this.ui = new StoryUI();
		this.nav = new StoryNav(world, (x: number, z: number) => this.heightAt(x, z));
		this.ui.onDialogueClick = () => { this.advance = true; };
		this.ui.onChoiceClick = (i: number) => { this.pick = i; };
		this.ui.onPhoneButton = () => { this.ePress = true; };
		const self = this;
		this.env = {
			get data(): any { return self.mapData(); },
			plans(): any[] { const c = self.rctx; return c && c.buildingsPlans ? c.buildingsPlans : []; },
			setOrigin(id: string): number[] { return self.setOrigins[id] || null; },
			actorPos(id: string, out: Where): boolean
			{
				const a = self.actors[id];
				if (!a) return false;
				out.x = a.root.position.x; out.y = a.root.position.y; out.z = a.root.position.z; out.heading = a.root.rotation.y; out.ok = true;
				return true;
			},
			playerPos(out: Where): boolean { return self.playerPos(out); },
			propPos(ref: string, out: Where): boolean { return self.propPos(ref, out); },
		} as any;
		const cfg = this.storyCfg();
		applyLocationOverrides(cfg.locations);
		this.bindKeys();
	}

	// ------------------------------------------------------------------ helpers

	private storyCfg(): any
	{
		const c = this.rctx && this.rctx.cfg ? this.rctx.cfg : (typeof window !== 'undefined' && (window as any).REALISM_CONFIG ? (window as any).REALISM_CONFIG : {});
		return c && c.story && typeof c.story === 'object' ? c.story : {};
	}

	public mapData(): any { const c = this.rctx; return c && c.data ? c.data : (this.world.realismMapData || null); }

	public heightAt(x: number, z: number): number
	{
		const d = this.mapData();
		try { const y = d ? d.heightAt(x, z) : 0; return isFinite(y) ? y : 0; } catch (e) { return 0; }
	}

	public player(): any { return this.sctx ? this.sctx.player() : (this.story && this.story.playerCharacter ? this.story.playerCharacter() : null); }

	public playerPos(out: Where): boolean
	{
		const ch = this.player();
		if (!ch) return false;
		const v = ch.occupyingSeat && ch.occupyingSeat.vehicle ? ch.occupyingSeat.vehicle : ch;
		const p = v.position;
		if (!p) return false;
		out.x = p.x; out.y = p.y - (v === ch ? 0.57 : 0.5); out.z = p.z; out.heading = 0; out.ok = true;
		return true;
	}

	/** Resolves an At (StoryLocations); returns a shared object, copy what you keep. */
	public where(at: At, out?: Where): Where
	{
		const o = out || this.W;
		if (!resolveAt(at, this.env, o))
		{
			o.ok = false;
			if (at !== 'player') console.warn('[Realism] story: unknown place', JSON.stringify(at), this.mission ? 'in ' + this.mission.id : '');
		}
		return o;
	}

	private sec(s: number): number { return this.auto.on ? s * (this.auto.scale === undefined ? 0.01 : this.auto.scale) : s; }

	private setBlock(k: string, on: boolean): void
	{
		(this.blocks as any)[k] = on;
		const b = this.blocks;
		const any = b.say || b.lb || b.cam || b.choice || b.phone;
		if (any === this.blocking) return;
		this.blocking = any;
		const f = this.world.realismSetUIBlocking;
		if (typeof f === 'function') f('story', any);
		else this.world.realismUIBlocking = any;
	}

	private cast(id: string): any { return castEntry(id, storyCast(this.storyCfg())); }

	/** [U] story.dialogue settings with defaults. */
	public dialogueCfg(): { baseSec: number; perCharSec: number; minSec: number; maxSec: number; autoAdvance: boolean; choiceTimeoutSec: number; fastForward: number }
	{
		const d: any = this.storyCfg().dialogue || {};
		const n = (v: any, def: number) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : def);
		return { baseSec: n(d.baseSec, 0.9), perCharSec: n(d.perCharSec, 0.055), minSec: n(d.minSec, 2), maxSec: n(d.maxSec, 7),
			autoAdvance: d.autoAdvance !== false, choiceTimeoutSec: n(d.choiceTimeoutSec, 0), fastForward: n(d.fastForward, 4) || 4 };
	}

	/** [U] How long a line stays up before it advances by itself: base + perChar x length, clamped. */
	public lineSec(text: string): number
	{
		const c = this.dialogueCfg();
		const t = c.baseSec + c.perCharSec * String(text || '').length;
		return Math.max(c.minSec, Math.min(Math.max(c.minSec, c.maxSec), t));
	}

	/** [U] Hold Tab: scripted timers run this much faster (only while the story holds the screen). */
	public ff = false;
	private ffRate = 4;

	public displayName(who: string): string
	{
		const a = this.actors[who];
		if (a && a.cast && a.cast.displayName) return a.cast.displayName;
		if (who === 'adrian') return this.cast('adrian').displayName;
		return this.cast(who).displayName;
	}

	// ------------------------------------------------------------------ lifecycle

	/** Starts a mission script (called by Mission.start through StoryMode.runScript). */
	public start(m: Mission, ctx: StoryContext): void
	{
		if (this.mission) this.stop('abort');
		this.mission = m;
		this.sctx = ctx;
		this.pendingMoney = 0;
		this.choiceCount = 0;
		this.lastError = '';
		const self = this;
		this.api = {
			world: this.world,
			story: this.story,
			mission: m,
			get flags(): any { return self.story.saveData.flags; },
			get meters(): StoryMeters { return self.story.meters(); },
			player(): any { return self.player(); },
			actor(id: string): any { return self.actors[id] || null; },
			where(at: At, out?: any): any { return self.where(at, out); },
			objective(id: string, done: boolean): void { self.story.setObjective(id, done); },
			banner(text: string, seconds?: number): void { self.story.banner(text, seconds); },
		};
		const p = this.where('player', this.W2);
		this.startPos = p.ok ? [p.x, p.y, p.z] : null;
		const gps = this.world.realismGPS;
		const cur = gps && typeof gps.current === 'function' ? gps.current() : null;
		this.playerWaypoint = cur && cur.color !== YELLOW ? { x: cur.x, z: cur.z, label: cur.label } : null;   // the player's own, put back after
		this.saveRestore();
		if (m.youngAdrian) this.setYoung(true);
		this.adrianModel(true, m);
		if (m.sets) for (const id of m.sets) this.buildSet(id);   // before startAt, so the floor is there
		if (m.startAt)
		{
			const st = this.where(m.startAt, this.W2);
			if (st.ok) this.teleport(st.x, st.y, st.z, typeof m.startHeading === 'number' ? m.startHeading : st.heading);
		}
		let steps: Step[] = [];
		steps = m.steps(this.api) || [];
		this.lanes.length = 0;
		this.lanes.push(new Lane(steps));
	}

	/** Ends the running script and removes everything it made. */
	public stop(outcome: StoryOutcome): void
	{
		const m = this.mission;
		if (!m) return;
		this.mission = null;
		this.lanes.length = 0;
		for (const id in this.actors) if (this.actors.hasOwnProperty(id)) { this.actors[id].dispose(); this.stats.actorsDisposed++; }
		this.actors = {};
		for (const id in this.things) if (this.things.hasOwnProperty(id)) { disposeThing(this.world, this.things[id]); this.stats.thingsDisposed++; }
		this.things = {};
		this.clearGuide();
		this.removeMarker();
		for (const id of this.blipIds) { const g = this.world.realismGPS; if (g) g.removeBlip(id); }
		this.blipIds.length = 0;
		this.setRain(false, 0);
		this.ff = false;
		this.camOn = false; this.camRelT = -1; this.camLookActor = null;
		if (this.baseFov && this.world.camera) { this.world.camera.fov = this.baseFov; this.world.camera.updateProjectionMatrix(); }
		this.camFov = 0;
		this.fading = false;
		this.ui.reset();
		this.setPrompt(null, null);
		this.blocks.say = this.blocks.lb = this.blocks.cam = this.blocks.choice = this.blocks.phone = false;
		this.blocking = true; this.setBlock('say', false);
		this.restore();
		this.adrianModel(false, m);
		if (m.youngAdrian) this.setYoung(false);
		// never leave the player in mid air where a set was, nor inside a mission-only place after an abort
		const p = this.where('player', this.W2);
		const ground = p.ok ? this.heightAt(p.x, p.z) : 0;
		const inSet = p.ok && p.y > ground + 40;
		// [U] free roam: the player stays where the mission ended. Only a mission that ends inside an interior set
		// puts the player outside: returnTo when that is on the map, else the set location's real exterior door.
		if (inSet)
		{
			let back: Where = null;
			const cands: any[] = [m.returnTo, typeof m.returnTo === 'string' ? exteriorRef(m.returnTo) : null];
			if (typeof m.startAt === 'string') cands.push(exteriorRef(m.startAt));
			if (m.sets) for (const sid of m.sets) { const loc = locationOfSet(sid); if (loc) cands.push(exteriorRef(loc)); }
			for (const c of cands)
			{
				if (c === null || c === undefined) continue;
				const w = this.where(c, this.W2);
				if (w.ok && !(w.y > this.heightAt(w.x, w.z) + 40)) { back = w; break; }
			}
			if (back) this.teleport(back.x, back.y, back.z, back.heading);
			else if (this.startPos) this.teleport(this.startPos[0], this.startPos[1], this.startPos[2], 0);
		}
		else if (outcome !== 'complete' && m.returnTo)
		{
			// an aborted / failed attempt still goes back to the mission's return point (as before)
			const back = this.where(m.returnTo, this.W2);
			if (back.ok) this.teleport(back.x, back.y, back.z, back.heading);
		}
		const gps = this.world.realismGPS;
		if (this.playerWaypoint && gps && typeof gps.setWaypoint === 'function') gps.setWaypoint({ x: this.playerWaypoint.x, z: this.playerWaypoint.z }, this.playerWaypoint.label);
		this.playerWaypoint = null;
		this.sctx = null;
		this.api = null;
	}

	private playerWaypoint: { x: number; z: number; label: string } = null;

	public running(): boolean { return !!this.mission; }

	private saveRestore(): void
	{
		const w = this.world;
		this.savedVolume = NaN;
		const dn = w.realismDayNight;
		this.savedHour = dn && dn.time ? dn.time.hour : (w.realismTime ? w.realismTime.hour : NaN);
		this.savedClock = dn && dn.settings ? dn.settings.enabled !== false : null;
		if (dn && typeof dn.setEnabled === 'function') dn.setEnabled(false);   // the clock stands still during a mission
	}

	private restore(): void
	{
		const w = this.world;
		if (isFinite(this.savedVolume)) { w.realismVolume = this.savedVolume; this.savedVolume = NaN; }
		const dn = w.realismDayNight;
		if (dn)
		{
			if (isFinite(this.savedHour) && typeof dn.setHour === 'function') dn.setHour(this.savedHour);
			if (this.savedClock !== null && typeof dn.setEnabled === 'function') dn.setEnabled(this.savedClock);
		}
		this.savedHour = NaN; this.savedClock = null;
		if (this.hiddenPlayer) { this.hiddenPlayer.visible = true; this.hiddenPlayer = null; }
		if (this.phoneVibT !== 0) this.phoneVibT = 0;
		try { sfxFor(w).loop('storyRain', false); } catch (e) { /* audio optional */ }
	}

	private setYoung(on: boolean): void
	{
		const ch = this.player();
		if (!ch || typeof ch.updateModelScale !== 'function') return;
		const c = this.cast('adrian');
		const k = c.youngHeightM > 0 && c.heightM > 0 ? c.youngHeightM / c.heightM : 0.97;
		if (on && !isFinite(this.savedPlayerScale)) { this.savedPlayerScale = ch.modelBaseScale; ch.modelBaseScale = ch.modelBaseScale * k; ch.updateModelScale(); }
		else if (!on && isFinite(this.savedPlayerScale)) { ch.modelBaseScale = this.savedPlayerScale; this.savedPlayerScale = NaN; ch.updateModelScale(); }
	}

	private savedModel: any = null;

	/** story.cast.adrian.model: the player wears that model during missions (the player's own model when ''). */
	private adrianModel(on: boolean, m: Mission): void
	{
		const ch = this.player();
		if (!on)
		{
			const sv = this.savedModel;
			this.savedModel = null;
			if (!sv || !ch || sv.ch !== ch) return;
			try
			{
				ch.replaceModel({ scene: sv.scene, animations: sv.anims });
				ch.modelBaseScale = sv.base; ch.modelFitScale = sv.fitScale; ch.modelFitY = sv.fitY;
				ch.updateModelScale();
			}
			catch (e) { console.warn('[Realism] story: could not restore the player model', e); }
			return;
		}
		const c: any = this.cast('adrian');
		const path = c.model ? String(c.model) : '';
		if (!path || !ch || typeof ch.replaceModel !== 'function' || !ch.modelContainer) return;
		loadSharedModel(path, (gltf: any) =>
		{
			if (this.mission !== m || this.savedModel || this.player() !== ch) return;
			try
			{
				this.savedModel = { ch: ch, scene: ch.modelContainer.children[0], anims: ch.animations, base: ch.modelBaseScale, fitScale: ch.modelFitScale, fitY: ch.modelFitY };
				ch.replaceModel({ scene: SkeletonUtils.clone(gltf.scene), animations: gltf.animations });
				const h = m.youngAdrian && c.youngHeightM > 0 ? c.youngHeightM : c.heightM;
				ch.setModelFit({ height: h, scale: c.sizeMul || 1 });
			}
			catch (e) { console.warn('[Realism] story: adrian model ' + path + ' failed, keeping the player model', e); this.adrianModel(false, m); }
		}, () => { console.warn('[Realism] story: adrian model ' + path + ' could not be loaded, keeping the player model'); });
	}

	// ------------------------------------------------------------------ per frame

	public update(dt: number): void
	{
		if (!this.mission) return;
		this.stepBudget = 400;
		for (let i = 0; i < this.lanes.length && this.mission; i++)
		{
			const L = this.lanes[i];
			if (!L.done) this.tickLane(L, dt);
		}
		if (!this.mission) return;
		// drop finished background lanes (main lane 0 stays)
		for (let i = this.lanes.length - 1; i >= 1; i--) if (this.lanes[i].done) this.lanes.splice(i, 1);
		if (this.lanes.length && this.lanes[0].done && this.mission)
		{
			// the script ran out without completeMission(): complete it
			if (this.sctx) this.sctx.complete();
			return;
		}
		const cam = this.world.camera;
		const camPos = cam ? cam.position : null;
		// [U] the player is an obstacle for walking actors
		const pp = this.where('player', this.W2);
		if (pp.ok) { this.nav.px = pp.x; this.nav.py = pp.y; this.nav.pz = pp.z; } else this.nav.px = 1e9;
		const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
		for (const id in this.actors) if (this.actors.hasOwnProperty(id)) this.actors[id].update(dt, camPos);
		const t1 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
		this.actorMs = t1 - t0; if (this.actorMs > this.actorMsMax && this.nav.stats.rebuilds > 1) this.actorMsMax = this.actorMs;
		this.updateFade(dt);
		this.updateGuide(dt);
		this.updateRain(dt);
		this.updateBlips(dt);
		this.advance = false; this.ePress = false; this.pick = -1;
	}

	/** Camera override, after every gameplay camera (StoryMode calls it at updateOrder 9.8). */
	public applyCamera(dt: number): void
	{
		const cam = this.world.camera;
		if (!cam) return;
		if (this.camOn)
		{
			this.camT += dt;
			const k = ease(Math.min(1, this.camDur > 0 ? this.camT / this.camDur : 1), this.camEase);
			const px = this.camFrom.x + (this.camTo.x - this.camFrom.x) * k;
			const py = this.camFrom.y + (this.camTo.y - this.camFrom.y) * k;
			const pz = this.camFrom.z + (this.camTo.z - this.camFrom.z) * k;
			if (this.camLookActor) { const r = this.camLookActor.root.position; this.camLook.set(r.x, r.y + this.camLookH, r.z); }
			this.camBlendT += dt;
			const b = this.camBlend > 0 ? ease(Math.min(1, this.camBlendT / this.camBlend), 'inOut') : 1;
			cam.position.set(px, py, pz);
			cam.lookAt(this.camLook);
			if (b < 1)
			{
				this.tmpQ.copy(cam.quaternion);
				cam.position.set(this.camStartPos.x + (px - this.camStartPos.x) * b, this.camStartPos.y + (py - this.camStartPos.y) * b, this.camStartPos.z + (pz - this.camStartPos.z) * b);
				cam.quaternion.copy(this.camStartQ).slerp(this.tmpQ, b);
			}
			if (this.camFov > 0 && cam.fov !== this.camFov) { if (!this.baseFov) this.baseFov = cam.fov; cam.fov = this.camFov; cam.updateProjectionMatrix(); }
			cam.updateMatrixWorld(true);
		}
		else if (this.camRelT >= 0)
		{
			this.camRelT += dt;
			const b = ease(Math.min(1, this.camRelT / Math.max(0.01, this.camRelDur)), 'inOut');
			// the camera holds the gameplay pose here (the operator ran this frame): blend from the last shot to it
			this.tmpV.copy(cam.position);
			this.tmpQ.copy(cam.quaternion);
			cam.position.copy(this.camStartPos).lerp(this.tmpV, b);
			cam.quaternion.copy(this.camStartQ).slerp(this.tmpQ, b);
			cam.updateMatrixWorld(true);
			if (b >= 1) this.camRelT = -1;
		}
		if (!this.camOn && this.baseFov && cam.fov !== this.baseFov) { cam.fov = this.baseFov; cam.updateProjectionMatrix(); this.baseFov = 0; }
	}

	private tickLane(L: Lane, dt: number): void
	{
		while (this.mission && !L.done)
		{
			if (--this.stepBudget < 0) return;
			if (L.step)
			{
				let fin = false;
				try { fin = this.updateStep(L, L.step, dt); }
				catch (e) { this.stepError(L.step, e); fin = true; }
				if (!fin) return;
				L.step = null;
				dt = 0;
				continue;
			}
			const top = L.stack.length ? L.stack[L.stack.length - 1] : null;
			if (!top) { L.done = true; if (L.bg) L.bg.done = true; return; }
			if (top.i >= top.list.length) { L.stack.pop(); continue; }
			const s = top.list[top.i++];
			if (!s || typeof s.k !== 'string') continue;
			L.step = s; L.t = 0; L.phase = 0; L.n = 0; L.ref = null;
			this.stats.steps++;
			let instant = false;
			try { instant = this.startStep(L, s); }
			catch (e) { this.stepError(s, e); instant = true; }
			if (instant) L.step = null;
			else dt = 0;
		}
	}

	private stepError(s: Step, e: any): void
	{
		this.stats.errors++;
		this.lastError = (s ? s.k : '?') + ': ' + (e && e.message ? e.message : String(e));
		console.warn('[Realism] story step failed (' + (this.mission ? this.mission.id : '') + ')', s, e);
	}

	private push(L: Lane, steps: Step[]): void { if (steps && steps.length) L.stack.push({ list: steps, i: 0 }); }

	// ------------------------------------------------------------------ steps: start (true = finished at once)

	private startStep(L: Lane, s: Step): boolean
	{
		const o: any = s.o || {};
		switch (s.k)
		{
			case 'say':
			{
				const name = o.name || this.displayName(s.who);
				const walk = !!o.walk;
				this.ui.showLine(s.who, name, s.text, walk);
				if (!walk) this.setBlock('say', true);
				const a = this.actors[o.actor || s.who];
				if (a) a.setAnim('talk');
				const dc = this.dialogueCfg();
				this.ffRate = dc.fastForward;
				L.x = o.auto > 0 ? o.auto : (dc.autoAdvance ? this.lineSec(s.text) : (walk ? 2.4 + 0.055 * String(s.text).length : 0));
				return false;
			}
			case 'caption':
				this.ui.caption(s.text, 0);
				L.x = s.sec > 0 ? s.sec : 2.2 + 0.035 * String(s.text).length;
				return false;
			case 'choice':
			{
				const opts: any[] = [];
				for (const c of s.options) if (!c.when || c.when(this.api)) opts.push(c);
				L.ref = opts;
				if (!opts.length) return true;
				this.ui.showChoices(opts.map((c: any) => c.label), o.prompt || '');
				if (!o.walk) this.setBlock('choice', true);
				return false;
			}
			case 'cam': return this.startCam(s.shot) || this.sec(s.shot.duration === undefined ? 3 : s.shot.duration) <= 0;
			case 'camRelease':
				if (this.camOn) { const cam = this.world.camera; if (cam) { this.camStartPos.copy(cam.position); this.camStartQ.copy(cam.quaternion); } this.camRelT = s.blend > 0 ? 0 : -1; this.camRelDur = this.sec(s.blend); }
				this.camOn = false; this.camLookActor = null;
				this.setBlock('cam', false);
				return true;
			case 'letterbox': this.ui.letterbox(!!s.on); this.setBlock('lb', !!s.on); return true;
			case 'fade':
				this.fadeFrom = this.ui.fadeLevel; this.fadeTo = s.to; this.fadeT = 0; this.fadeDur = this.sec(s.sec || 0);
				if (s.color) this.ui.setFade(this.ui.fadeLevel, s.color);
				this.fading = true;
				if (this.fadeDur <= 0) { this.ui.setFade(s.to); this.fading = false; return true; }
				return false;
			case 'title': this.ui.title(s.text, s.sub, 0); L.x = s.sec; return false;
			case 'silence':
				if (s.on) { if (!isFinite(this.savedVolume)) this.savedVolume = typeof this.world.realismVolume === 'number' ? this.world.realismVolume : 1; this.world.realismVolume = this.savedVolume * s.level; }
				else if (isFinite(this.savedVolume)) { this.world.realismVolume = this.savedVolume; this.savedVolume = NaN; }
				return true;
			case 'sfx': this.playSfx(s.name); return true;
			case 'spawn': this.spawn(s.id, s.at, o); return true;
			case 'despawn': { const a = this.actors[s.id]; if (a) { a.dispose(); this.stats.actorsDisposed++; delete this.actors[s.id]; this.dropBlip('story:actor:' + s.id); } return true; }
			case 'walkTo':
			{
				const a = this.actors[s.id];
				const w = this.where(s.at);
				if (!a || !w.ok) return true;
				const speed = o.speed || (o.run ? 3.6 : 1.45);
				if (this.auto.on) { a.place(w.x, w.y, w.z, a.root.rotation.y); return true; }
				L.n = 0;
				a.walkTo(w.x, w.z, speed, () => { L.n = 1; });
				return o.wait === false;
			}
			case 'follow': { const a = this.actors[s.id]; if (a) a.follow(s.on ? this.player() : null); return true; }
			case 'face':
			{
				const a = this.actors[s.id];
				if (!a) return true;
				if (typeof s.target === 'number') a.face(s.target);
				else { const w = this.where(s.target); if (w.ok) a.faceTo(w.x, w.z); }
				return true;
			}
			case 'anim': { const a = this.actors[s.id]; if (a) a.setAnim(s.anim); return true; }
			case 'show': { const a = this.actors[s.id]; if (a) a.show(!!s.on); return true; }
			case 'place': { const a = this.actors[s.id]; const w = this.where(s.at); if (a && w.ok) a.place(w.x, w.y, w.z, typeof s.heading === 'number' ? s.heading : w.heading); return true; }
			case 'objective': this.story.addObjective(s.id, s.text, s.optional); return true;
			case 'done': this.story.setObjective(s.id, true); return true;
			case 'goTo':
			{
				const w = this.where(s.at);
				if (!w.ok) return true;
				L.x = w.x; L.y = w.y; L.z = w.z;
				this.guideActor = typeof s.at === 'string' && s.at.indexOf('actor:') === 0 ? this.actors[s.at.slice(6)] || null : null;
				this.setGuide(w.x, w.y, w.z, o.label || 'Destination', s.r, o.marker !== false, o.route !== false);
				if (o.objective) this.story.addObjective(o.objective, '', false);
				if (o.during && o.during.length) { const b = new Lane(o.during); L.bg = b; this.lanes.push(b); }
				return false;
			}
			case 'interact':
			{
				const w = this.where(s.at);
				if (!w.ok) return true;
				L.x = w.x; L.y = w.y; L.z = w.z;
				if (o.marker !== false) this.setGuide(w.x, w.y, w.z, o.label || s.prompt, o.radius || 2.2, true, !!o.label);
				return false;
			}
			case 'vehicle': return false;
			case 'phone':
				L.ref = s;
				this.setBlock('phone', true);
				if (o.dial || o.incoming)
				{
					this.ui.phone(o.dial ? 'dial' : 'ringing', this.displayName(s.caller), o.dial ? 'Tap to call' : 'Incoming call', o.number || o.dial || '', o.buttonLabel || (o.dial ? 'Call' : 'Answer'), true);
					this.phoneVibT = 0.01;
					return false;
				}
				this.connectPhone(L, s);
				return true;
			case 'phoneEnd': this.ui.phone('', '', '', '', '', false); this.setBlock('phone', false); return true;
			case 'wait': L.x = s.sec; return false;
			case 'time': { const dn = this.world.realismDayNight; if (dn && typeof dn.setHour === 'function') dn.setHour(s.hour); else this.world.realismTime = { hour: s.hour }; return true; }
			case 'weather': this.setRain(s.kind === 'rain', s.amount); return true;
			case 'teleport': { const w = this.where(s.at); if (w.ok) this.teleport(w.x, w.y, w.z, typeof s.heading === 'number' ? s.heading : w.heading); return true; }
			case 'money': this.pendingMoney += Number(s.amount) || 0; return true;
			case 'flag': this.story.saveData.flags[s.key] = s.value; return true;
			case 'meter': this.story.addMeter(s.key, s.delta); return true;
			case 'set': if (s.on) this.buildSet(s.id); else this.removeThing('set:' + s.id); return true;
			case 'prop': this.spawnProp(s.id, s.kind, s.at, o); return true;
			case 'unprop': this.removeThing('prop:' + s.id); return true;
			case 'run': { const r = s.fn(this.api); if (Array.isArray(r)) this.push(L, r); return true; }
			case 'if': this.push(L, s.cond(this.api) ? s.then : s.else); return true;
			case 'bg': this.lanes.push(new Lane(s.steps || [])); return true;
			case 'until': return !!s.cond(this.api);
			case 'playerVisible': { const ch = this.player(); if (ch) { ch.visible = !!s.on; this.hiddenPlayer = s.on ? null : ch; } return true; }
			case 'complete': if (this.sctx) this.sctx.complete(); return true;
			case 'fail': if (this.sctx) this.sctx.fail(s.reason); return true;
		}
		console.warn('[Realism] story: unknown step', s.k);
		return true;
	}

	// ------------------------------------------------------------------ steps: update (true = finished)

	private updateStep(L: Lane, s: Step, dt: number): boolean
	{
		L.t += this.ff && this.blocking && !this.blocks.choice ? dt * this.ffRate : dt;
		const o: any = s.o || {};
		switch (s.k)
		{
			case 'say':
			{
				const walk = !!o.walk;
				let fin = false;
				if (this.auto.on) fin = L.t >= this.sec(walk ? 1 : 2) || L.t > 0;
				else if (L.x > 0 && L.t >= L.x) fin = true;
				else if (!walk && this.advance && L.t > 0.15) { fin = true; this.advance = false; }
				if (fin)
				{
					if (this.ui.dialogue && this.ui.dialogue.text === s.text) this.ui.hideLine();
					if (!walk) this.setBlock('say', false);
				}
				return fin;
			}
			case 'caption':
			{
				let fin = this.auto.on ? L.t > 0 : L.t >= L.x;
				if (!fin && this.advance && L.t > 0.3) { fin = true; this.advance = false; }
				if (fin && this.ui.captionText === s.text) this.ui.caption('', 0);
				return fin;
			}
			case 'choice':
			{
				const opts: any[] = L.ref;
				let idx = -1;
				if (this.auto.on) { const f = this.auto.choose; idx = f ? f(this.mission ? this.mission.id : '', opts.map((c: any) => c.label), this.choiceCount) : 0; }
				else if (this.pick >= 0) idx = this.pick;
				else
				{
					// [U] optional timeout (story.dialogue.choiceTimeoutSec or the step's own timeout; 0 = wait for the player)
					const to = o.timeout > 0 ? o.timeout : this.dialogueCfg().choiceTimeoutSec;
					if (to > 0 && L.t >= to) idx = typeof o.defaultIndex === 'number' ? o.defaultIndex : 0;
				}
				if (idx < 0 || idx >= opts.length) return false;
				this.pick = -1;
				this.choiceCount++;
				const c = opts[idx];
				this.ui.hideChoices();
				this.setBlock('choice', false);
				if (o.flag) this.story.saveData.flags[o.flag] = c.value !== undefined ? c.value : c.label;
				if (o.objective) this.story.setObjective(o.objective, true);
				L.step = null;           // push after clearing so the branch runs next
				this.push(L, c.then || []);
				return true;
			}
			case 'cam': return L.t >= this.sec(s.shot.duration === undefined ? 3 : s.shot.duration);
			case 'fade': return !this.fading;
			case 'title': if (L.t >= this.sec(L.x)) { if (this.ui.titleText === s.text) this.ui.title('', '', 0); return true; } return false;
			case 'walkTo': return L.n === 1 || !this.actors[s.id];
			case 'wait': return L.t >= this.sec(L.x);
			case 'until': return !!s.cond(this.api);
			case 'goTo':
			{
				if (L.phase === 1) return !L.bg || L.bg.done;   // arrived: let the walk-and-talk lines finish
				if (this.guideActor) { const r = this.guideActor.root.position; L.x = r.x; L.y = r.y; L.z = r.z; }
				if (this.auto.on && L.t > 0) this.teleport(L.x, L.y, L.z, 0);
				const p = this.where('player', this.W2);
				if (!p.ok) return false;
				const dx = p.x - L.x, dz = p.z - L.z;
				if (dx * dx + dz * dz > s.r * s.r || Math.abs(p.y - L.y) > 6) return false;
				this.clearGuide();
				if (o.objective) this.story.setObjective(o.objective, true);
				L.phase = 1;
				if (o.cutDuring && L.bg) { L.bg.done = true; this.ui.hideLine(); }
				return !L.bg || L.bg.done;
			}
			case 'interact':
			{
				if (this.auto.on && L.t > 0) { this.teleport(L.x, L.y, L.z, 0); this.ePress = true; }
				const p = this.where('player', this.W2);
				const r = o.radius || 2.2;
				const near = p.ok && (p.x - L.x) * (p.x - L.x) + (p.z - L.z) * (p.z - L.z) <= r * r && Math.abs(p.y - L.y) < 3;
				if (!near) { if (L.phase === 1) { this.setPrompt(null, null); L.phase = 0; } return false; }
				if (L.phase === 0) { this.tmpV.set(L.x, L.y + 1.2, L.z); this.setPrompt(s.prompt, this.tmpV); L.phase = 1; }
				if (!this.ePress || this.blocking) return false;
				const pr = this.world.realismPrompt;
				if (!this.auto.on && pr && typeof pr.isActive === 'function' && !pr.isActive('story')) return false;
				this.ePress = false;
				this.setPrompt(null, null);
				this.clearGuide();
				if (o.objective) this.story.setObjective(o.objective, true);
				return true;
			}
			case 'vehicle':
			{
				if (this.auto.on) return true;
				const ch = this.player();
				const seat = ch ? ch.occupyingSeat : null;
				if (!seat) return false;
				if (o.driver && !(seat.vehicle && seat.vehicle.controllingCharacter === ch)) return false;
				if (o.objective) this.story.setObjective(o.objective, true);
				return true;
			}
			case 'phone':
			{
				const p: any = L.ref;
				this.phoneVibT -= dt;
				if (this.phoneVibT <= 0) { this.phoneVibT = 1.8; this.playSfx('vibrate'); }
				if (this.auto.on && L.t > 0) this.ePress = true;
				if (!this.ePress) return false;
				this.ePress = false;
				this.phoneVibT = 0;
				L.step = null;
				this.connectPhone(L, p);
				return true;
			}
		}
		return true;
	}

	private connectPhone(L: Lane, s: Step): void
	{
		const o: any = s.o || {};
		this.ui.phone('connected', this.displayName(s.caller), o.dial ? 'Connected' : 'On call', o.number || o.dial || '', '', false);
		if (o.objective) this.story.setObjective(o.objective, true);
		const steps: Step[] = [];
		const lines: string[][] = s.lines || [];
		for (const ln of lines) steps.push({ k: 'say', who: ln[0], text: ln[1], o: {} });
		steps.push({ k: 'phoneEnd' });
		this.push(L, steps);
	}

	// ------------------------------------------------------------------ input

	private bindKeys(): void
	{
		if (typeof window === 'undefined' || !(window as any).addEventListener) return;
		this.keyFn = (e: any) =>
		{
			// [U] hold Tab to fast-forward a cut-scene / dialogue (only while the story holds the screen, so the
			// weapon wheel, which ignores Tab while another system blocks the UI, never opens at the same time)
			if (e.code === 'Tab' && this.mission && (this.ff || (this.blocking && !this.blocks.choice && !this.blocks.phone)) && this.world.realismPaused !== true)
			{
				this.ff = true;
				if (e.preventDefault) e.preventDefault();
				if (e.stopImmediatePropagation) e.stopImmediatePropagation();
				return;
			}
			if (!this.mission || e.repeat) return;
			const t: any = e.target;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
			if (this.world.realismPaused === true) return;
			const rui = this.world.realismUI;
			if (rui && typeof rui.blockedByOthers === 'function' && rui.blockedByOthers(['story'])) return;   // e.g. the weapon wheel is open
			const code = e.code;
			const ui = this.ui;
			let used = false;
			if (code === 'KeyO' && !ui.choices) { ui.toggleObjectives(); this.story.renderHud(); used = true; }
			else if (ui.choices && ui.choices.length)
			{
				const m = /^(Digit|Numpad)([1-9])$/.exec(code || '');
				if (m) { const i = parseInt(m[2], 10) - 1; if (i < ui.choices.length) { this.pick = i; used = true; } }
				else if (code === 'ArrowDown' || code === 'KeyS' && this.blocks.choice) { ui.moveChoice(1); used = true; }
				else if (code === 'ArrowUp' || code === 'KeyW' && this.blocks.choice) { ui.moveChoice(-1); used = true; }
				else if ((code === 'KeyE' || code === 'Enter' || code === 'Space') && this.blocks.choice) { this.pick = ui.choiceSel; used = true; }
			}
			else if ((code === 'KeyE' || code === 'Space' || code === 'Enter') && (this.blocks.say || (ui.captionText && this.blocking)))
			{ this.advance = true; used = true; }
			else if (code === 'KeyE' || (code === 'Enter' && ui.phoneState))
			{
				this.ePress = true;
				const pr = this.world.realismPrompt;
				const mine = this.promptOn && (!pr || typeof pr.isActive !== 'function' || pr.isActive('story'));
				if (mine || ui.phoneState === 'dial' || ui.phoneState === 'ringing') used = true;
			}
			if (used) { if (e.preventDefault) e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
		};
		(window as any).addEventListener('keydown', this.keyFn, true);
		this.keyUpFn = (e: any) =>
		{
			if (e.code !== 'Tab' || !this.ff) return;
			this.ff = false;
			if (e.preventDefault) e.preventDefault();
			if (e.stopImmediatePropagation) e.stopImmediatePropagation();
		};
		(window as any).addEventListener('keyup', this.keyUpFn, true);
		this.blurFn = () => { this.ff = false; };
		(window as any).addEventListener('blur', this.blurFn);
	}
	private keyUpFn: any = null;
	private blurFn: any = null;

	/** Test / UI hooks for simulated input. */
	public press(what: 'advance' | 'e' | number): void
	{
		if (what === 'advance') this.advance = true;
		else if (what === 'e') this.ePress = true;
		else this.pick = what;
	}

	public dispose(): void
	{
		if (this.mission) this.stop('abort');
		if (this.keyFn && typeof window !== 'undefined' && (window as any).removeEventListener) (window as any).removeEventListener('keydown', this.keyFn, true);
		if (this.keyUpFn && typeof window !== 'undefined' && (window as any).removeEventListener) { (window as any).removeEventListener('keyup', this.keyUpFn, true); (window as any).removeEventListener('blur', this.blurFn); }
		this.keyFn = null;
	}

	private setPrompt(label: string, anchor: THREE.Vector3): void
	{
		const pr = this.world.realismPrompt;
		this.promptOn = !!label;
		if (!pr || typeof pr.set !== 'function') return;
		pr.set('story', label ? [{ key: 'E', label: label }] : null, label ? { priority: 90, anchor: anchor } : undefined);
	}

	// ------------------------------------------------------------------ camera

	private camPoint(at: At, h: number, out: THREE.Vector3): StoryActor
	{
		let actor: StoryActor = null;
		if (typeof at === 'string' && at.indexOf('actor:') === 0) actor = this.actors[at.slice(6)] || null;
		const w = this.where(at);
		const add = actor ? (h === 1.5 || h === 1.6 ? actor.headHeight() : h) : h;
		out.set(w.x, w.y + add, w.z);
		return actor;
	}

	private startCam(shot: any): boolean
	{
		const cam = this.world.camera;
		const h = shot.height === undefined ? 1.6 : shot.height;
		const lh = shot.lookHeight === undefined ? 1.5 : shot.lookHeight;
		if (cam) { this.camStartPos.copy(cam.position); this.camStartQ.copy(cam.quaternion); }
		const wasOn = this.camOn;
		this.camPoint(shot.from, h, this.camFrom);
		if (shot.to) this.camPoint(shot.to, h, this.camTo); else this.camTo.copy(this.camFrom);
		this.camLookActor = this.camPoint(shot.lookAt, lh, this.camLook);
		this.camLookH = this.camLookActor ? this.camLook.y - this.camLookActor.root.position.y : lh;
		this.camT = 0;
		this.camDur = this.sec(shot.duration === undefined ? 3 : shot.duration);
		this.camEase = shot.ease || 'inOut';
		this.camBlend = this.sec(shot.blend || 0);
		this.camBlendT = 0;
		this.camFov = shot.fov || 0;
		this.camRelT = -1;
		this.camOn = true;
		if (!wasOn) this.setBlock('cam', true);
		this.applyCamera(0);
		return false;
	}

	// ------------------------------------------------------------------ fade

	private updateFade(dt: number): void
	{
		if (!this.fading) return;
		this.fadeT += dt;
		const k = this.fadeDur > 0 ? Math.min(1, this.fadeT / this.fadeDur) : 1;
		this.ui.setFade(this.fadeFrom + (this.fadeTo - this.fadeFrom) * k);
		if (k >= 1) this.fading = false;
	}

	// ------------------------------------------------------------------ guide (waypoint, route, marker, distance)

	private setGuide(x: number, y: number, z: number, label: string, radius: number, marker: boolean, route: boolean): void
	{
		this.waypoint = { x: x, z: z, label: label };
		this.guideRadius = radius;
		const g = this.world.realismGPS;
		if (route && g && typeof g.setWaypoint === 'function') g.setWaypoint({ x: x, z: z }, label, YELLOW);
		if (marker) { this.ensureMarker(); this.marker.position.set(x, y, z); this.marker.visible = true; this.markerOn = true; }
		this.guideAcc = 1;
	}

	private clearGuide(): void
	{
		const had = !!this.waypoint;
		this.waypoint = null;
		this.guideActor = null;
		if (this.marker) this.marker.visible = false;
		this.markerOn = false;
		this.ui.distance('');
		const g = this.world.realismGPS;
		if (had && g && typeof g.clear === 'function')
		{
			g.clear();
		}
	}

	private ensureMarker(): void
	{
		if (this.marker) return;
		const grp = new THREE.Group();
		grp.name = 'storyMarker';
		const mat = new THREE.MeshBasicMaterial({ color: YELLOW, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
		const cone = new THREE.Mesh(new THREE.ConeBufferGeometry(0.32, 0.7, 10), mat);
		cone.rotation.x = Math.PI;
		cone.position.y = 2.9;
		cone.name = 'storyMarkerCone';
		grp.add(cone);
		const ring = new THREE.Mesh(new THREE.RingBufferGeometry(0.75, 0.95, 28), mat);
		ring.rotation.x = -Math.PI / 2;
		ring.position.y = 0.06;
		grp.add(ring);
		grp.renderOrder = 6;
		grp.visible = false;
		if (this.world.graphicsWorld) this.world.graphicsWorld.add(grp);
		this.marker = grp;
	}

	private removeMarker(): void
	{
		const m = this.marker;
		if (!m) return;
		if (m.parent) m.parent.remove(m);
		const mats: any[] = [];
		m.traverse((o: any) => { if (o.isMesh) { o.geometry.dispose(); if (mats.indexOf(o.material) < 0) mats.push(o.material); } });
		for (const mm of mats) mm.dispose();
		this.marker = null;
	}

	private updateGuide(dt: number): void
	{
		if (!this.waypoint) return;
		if (this.marker && this.markerOn)
		{
			const t = (this.world.__storyT = (this.world.__storyT || 0) + dt);
			const c = this.marker.children[0];
			if (c) { c.position.y = 2.7 + Math.sin(t * 2.4) * 0.18; c.rotation.y = t * 1.5; }
			if (this.guideActor) { const r = this.guideActor.root.position; this.marker.position.set(r.x, r.y, r.z); }
		}
		this.guideAcc += dt;
		if (this.guideAcc < 0.25) return;
		this.guideAcc = 0;
		if (this.guideActor)
		{
			const r = this.guideActor.root.position;
			this.waypoint.x = r.x; this.waypoint.z = r.z;
			const g = this.world.realismGPS;
			if (g && typeof g.current === 'function') { const cur = g.current(); if (cur && (Math.abs(cur.x - r.x) + Math.abs(cur.z - r.z) > 12)) g.setWaypoint({ x: r.x, z: r.z }, this.waypoint.label, YELLOW); }
		}
		const p = this.where('player', this.W2);
		if (!p.ok) return;
		const dx = p.x - this.waypoint.x, dz = p.z - this.waypoint.z;
		const d = Math.sqrt(dx * dx + dz * dz);
		this.ui.distance(d <= this.guideRadius + 1 ? '' : this.waypoint.label + ' \u00B7 ' + fmtDist(d));
	}

	private updateBlips(dt: number): void
	{
		this.blipAcc += dt;
		if (this.blipAcc < 0.5) return;
		this.blipAcc = 0;
		const g = this.world.realismGPS;
		if (!g || typeof g.addBlip !== 'function') return;
		for (const id in this.actors)
		{
			if (!this.actors.hasOwnProperty(id)) continue;
			const a = this.actors[id];
			const bid = 'story:actor:' + id;
			if (this.blipIds.indexOf(bid) < 0) continue;
			const r = a.root.position;
			g.addBlip(bid, { x: r.x, z: r.z, icon: 'marker', color: a.cast.tint || YELLOW, label: a.cast.displayName, shortRange: false });
		}
	}

	private dropBlip(bid: string): void
	{
		const i = this.blipIds.indexOf(bid);
		if (i < 0) return;
		this.blipIds.splice(i, 1);
		const g = this.world.realismGPS;
		if (g && typeof g.removeBlip === 'function') g.removeBlip(bid);
	}

	// ------------------------------------------------------------------ actors / sets / props

	private spawn(id: string, at: At, o: any): void
	{
		const old = this.actors[id];
		if (old) { old.dispose(); this.stats.actorsDisposed++; }
		const w = this.where(at);
		const ce: any = this.cast(o.cast || id);
		for (let i = this.perched.length - 1; i >= 0; i--) if (this.perched[i].id === id) this.perched.splice(i, 1);
		const atRef = typeof at === 'string' ? at : (at && (at as any).at);
		if (typeof atRef === 'string' && atRef.indexOf('prop:') === 0) this.perched.push({ id: id, at: at });
		const a = new StoryActor(this.world, id, ce, (x: number, z: number) => this.heightAt(x, z),
			{ nav: o.collide === false ? null : this.nav, camera: this.world.camera, playerModel: (o.cast || id) === 'adrian' && !ce.model ? this.playerModelSource() : null });
		this.stats.actorsMade++;
		this.actors[id] = a;
		a.place(w.x, w.y, w.z, typeof o.heading === 'number' ? o.heading : w.heading);
		if (o.face !== undefined) { const f = this.where(o.face, this.W2); if (f.ok) { a.faceTo(f.x, f.z); a.root.rotation.y = Math.atan2(f.x - w.x, f.z - w.z); } }
		if (o.perch) a.perch = true;
		if (o.anim) a.setAnim(o.anim);
		if (o.hidden) a.show(false);
		if (o.blip !== false)
		{
			const bid = 'story:actor:' + id;
			if (this.blipIds.indexOf(bid) < 0) this.blipIds.push(bid);
			this.blipAcc = 1;
		}
	}

	/** [U] The player's current model (Adrian's seated stand-in looks like the player), or null. */
	private playerModelSource(): any
	{
		const ch = this.player();
		const sc = ch && ch.modelContainer && ch.modelContainer.children ? ch.modelContainer.children[0] : null;
		let skinned = false;
		if (sc && typeof sc.traverse === 'function') sc.traverse((n: any) => { if (n.isSkinnedMesh) skinned = true; });
		return skinned ? { scene: sc, animations: ch.animations || [] } : null;
	}

	/** [U] Door points followers keep clear of: each built set's outside door and its inside door / entry points. */
	private refreshDoors(): void
	{
		const d = this.nav.doors;
		d.length = 0;
		for (const sid in this.setOrigins)
		{
			if (!this.setOrigins.hasOwnProperty(sid)) continue;
			const loc = locationOfSet(sid);
			if (!loc) continue;
			const ext = exteriorRef(loc);
			const w = ext ? this.where(ext, this.W2) : null;
			if (w && w.ok) d.push(w.x, w.y, w.z);
			const L: any = STORY_LOCATIONS[loc];
			const pts = L && L.points ? L.points : {};
			for (const n in pts) if (pts.hasOwnProperty(n) && pts[n].set && /door|entry|entrance/i.test(n)) { const iw = this.where(loc + '.' + n, this.W2); if (iw.ok) d.push(iw.x, iw.y, iw.z); }
		}
	}

	private buildSet(id: string): void
	{
		const fill = SETS[id];
		if (!fill) { console.warn('[Realism] story: unknown set', id); return; }
		if (this.things['set:' + id]) return;
		const loc = locationOfSet(id);
		const origin = setAnchor(loc, this.env);
		this.setOrigins[id] = origin;
		this.things['set:' + id] = buildThing(this.world, 'set:' + id, fill, origin[0], origin[1], origin[2], 0, 0.42);
		this.stats.thingsMade++;
		this.nav.invalidate();
		this.refreshDoors();
	}

	/** [U] 'sedan.hood' -> world position of that anchor of prop 'sedan' (heading = the prop's). */
	public propPos(ref: string, out: Where): boolean
	{
		const dot = ref.indexOf('.');
		const t: any = this.things['prop:' + (dot < 0 ? ref : ref.slice(0, dot))];
		if (!t) { out.ok = false; return false; }
		const name = dot < 0 ? '' : ref.slice(dot + 1);
		const an: any = t.anchors || {};
		const loc = name && an[name] ? an[name] : [0, 0, 0];
		this.tmpV.set(loc[0], loc[1], loc[2]);
		t.group.updateMatrixWorld(true);
		t.group.localToWorld(this.tmpV);
		out.x = this.tmpV.x; out.y = this.tmpV.y; out.z = this.tmpV.z; out.heading = t.group.rotation.y; out.ok = true;
		return true;
	}

	/** [U] Actors placed on a prop anchor ('prop:sedan.hood') follow it when the prop's model arrives. */
	private perched: { id: string; at: any }[] = [];

	private reperch(propId: string): void
	{
		for (const p of this.perched)
		{
			const a = this.actors[p.id];
			const ref = typeof p.at === 'string' ? p.at : (p.at && p.at.at);
			if (!a || typeof ref !== 'string' || ref.indexOf('prop:' + propId + '.') !== 0) continue;
			const r = a.root.position;
			if (a.state !== 'stand') continue;
			const w = this.where(p.at, this.W2);
			if (w.ok) { r.set(w.x, w.y, w.z); a.agent.x = w.x; a.agent.y = w.y; a.agent.z = w.z; }
		}
	}

	private spawnProp(id: string, kind: string, at: At, o: any): void
	{
		const fill = PROPS[kind];
		if (!fill) { console.warn('[Realism] story: unknown prop', kind); return; }
		const w = this.where(at);
		if (!w.ok) return;
		this.removeThing('prop:' + id);
		const t: any = this.things['prop:' + id] = buildThing(this.world, 'prop:' + id, (k) => fill(k, o), w.x, w.y, w.z, typeof o.heading === 'number' ? o.heading : w.heading, 0.12);
		this.stats.thingsMade++;
		this.nav.invalidate();
		if (kind === 'sedan') t.anchors = { hood: [0, 0.94, 1.85] };    // the box sedan, until the model is in
		// [U] real model (story.props.<kind>), the box shape stays when there is none
		const pc = propModelCfg(kind, this.storyCfg().props);
		if (pc) { this.stats.propModels = (this.stats.propModels || 0) + 1; upgradeProp(this.world, t, kind, pc, o, () => { if (this.things['prop:' + id] === t) { this.nav.invalidate(); this.reperch(id); } }); }
	}

	private removeThing(key: string): void
	{
		const t = this.things[key];
		if (!t) return;
		disposeThing(this.world, t);
		this.stats.thingsDisposed++;
		delete this.things[key];
		if (key.indexOf('set:') === 0) { delete this.setOrigins[key.slice(4)]; this.refreshDoors(); }
		this.nav.invalidate();
	}

	public liveCounts(): { actors: number; things: number; blips: number; marker: boolean } 
	{
		return { actors: Object.keys(this.actors).length, things: Object.keys(this.things).length, blips: this.blipIds.length, marker: !!this.marker };
	}

	// ------------------------------------------------------------------ player

	public teleport(x: number, y: number, z: number, heading: number): void
	{
		const ch = this.player();
		if (!ch) return;
		try
		{
			const seat = ch.occupyingSeat;
			if (seat && seat.vehicle && seat.vehicle.collision)
			{
				const b = seat.vehicle.collision;
				b.position.set(x, y + 1, z); b.velocity.set(0, 0, 0); b.angularVelocity.set(0, 0, 0);
				return;
			}
			if (typeof ch.setPosition === 'function') ch.setPosition(x, y + 0.62, z);
			else if (ch.position) ch.position.set(x, y, z);
			if (typeof ch.resetVelocity === 'function') ch.resetVelocity();
			if (typeof ch.setOrientation === 'function' && isFinite(heading)) { this.tmpV.set(Math.sin(heading), 0, Math.cos(heading)); ch.setOrientation(this.tmpV, true); }
		}
		catch (e) { console.warn('[Realism] story teleport failed', e); }
	}

	// ------------------------------------------------------------------ rain

	private setRain(on: boolean, amount: number): void
	{
		if (!on)
		{
			if (this.rain) { if (this.rain.parent) this.rain.parent.remove(this.rain); this.rain.traverse((o: any) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); this.rain = null; }
			try { sfxFor(this.world).loop('storyRain', false); } catch (e) { /* audio optional */ }
			return;
		}
		if (this.rain) return;
		const N = Math.round(500 + 900 * Math.max(0, Math.min(1, amount)));
		const H = 22, R = 26;
		const pos = new Float32Array(N * 6);
		let seed = 7;
		const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
		for (let i = 0; i < N; i++)
		{
			const x = (rnd() * 2 - 1) * R, y = rnd() * H, z = (rnd() * 2 - 1) * R;
			pos[i * 6] = x; pos[i * 6 + 1] = y; pos[i * 6 + 2] = z;
			pos[i * 6 + 3] = x + 0.03; pos[i * 6 + 4] = y - 0.55; pos[i * 6 + 5] = z;
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		const m = new THREE.LineBasicMaterial({ color: 0xaab8c8, transparent: true, opacity: 0.35, depthWrite: false });
		const grp = new THREE.Group();
		grp.name = 'storyRain';
		for (let i = 0; i < 2; i++) { const l = new THREE.LineSegments(i === 0 ? g : g.clone(), i === 0 ? m : m.clone()); l.frustumCulled = false; grp.add(l); }
		if (this.world.graphicsWorld) this.world.graphicsWorld.add(grp);
		this.rain = grp;
		try { sfxFor(this.world).loop('storyRain', true); } catch (e) { /* audio optional */ }
	}

	private updateRain(dt: number): void
	{
		if (!this.rain) return;
		const cam = this.world.camera;
		if (!cam) return;
		this.rainT += dt;
		const H = 22;
		const off = (this.rainT * 16) % H;
		this.rain.position.set(Math.round(cam.position.x / 4) * 4, cam.position.y - 6, Math.round(cam.position.z / 4) * 4);
		this.rain.children[0].position.y = H - off;
		this.rain.children[1].position.y = -off;
	}

	// ------------------------------------------------------------------ sound

	public playSfx(name: string): void
	{
		const w = this.world;
		let s: any = null;
		try { s = sfxFor(w); } catch (e) { s = null; }
		if (!s) return;
		const later = (ms: number, fn: () => void) => { if (this.auto.on) fn(); else setTimeout(fn, ms); };
		try
		{
			switch (name)
			{
				case 'knock3': s.fridge(); later(420, () => s.fridge()); later(840, () => s.fridge()); break;
				case 'shutter': s.click(); later(900, () => s.click()); break;
				case 'discharge':
				{
					const wa = w.realismWeapons && w.realismWeapons.audio;
					if (wa && typeof wa.shot === 'function') wa.shot('pistol', undefined, 6);
					else s.fridge();
					break;
				}
				case 'vibrate': s.stroke(); later(180, () => s.stroke()); break;
				case 'wind': s.flush(); break;
				case 'door': s.fridge(); break;
				default: s.click();
			}
		}
		catch (e) { /* audio optional */ }
	}
}
