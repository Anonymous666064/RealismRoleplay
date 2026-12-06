/*
 * StoryMode.ts  [H]
 * -----------------
 * Story Mode scaffold: start-menu entry, mission loader, runtime skeleton, save slot.
 * No mission content ships yet; choosing Story Mode with no missions starts the normal single player world
 * with a banner "Story Mode – no missions installed yet".
 *
 * ===================================== MISSION FORMAT =====================================
 *
 * 1) Code missions (src/ts/story/missions/*.ts, listed in missions/index.ts -> STORY_MISSIONS)
 *    A module exports a StoryMission (see StoryTypes.ts, example in missions/_template.ts):
 *
 *      {
 *        id: 'ch1_arrival',            unique + stable, stored in the save
 *        title: 'Arrival',
 *        chapter: 1,                   missions run chapter by chapter ...
 *        order: 0,                     ... then by order, then id
 *        requires?: ['ch0_intro'],     must be completed first
 *        objectives?: [{ id, text, optional? }],
 *        cutscenes?: { intro: { id, shots: [{ pos:[x,y,z], lookAt:[x,y,z], duration, blend?, fov?, caption? }],
 *                               letterbox?, skippable? } },
 *        start(ctx)                    once, when it begins
 *        update?(dt, ctx)              every frame while running (skipped while paused / a UI owner blocks input)
 *        end?(ctx, outcome)            'complete' | 'fail' | 'abort' -> remove what start() spawned
 *      }
 *
 *    ctx (StoryContext): world, story, mission, player(), setObjectives(list), objective(id, done),
 *    banner(text, seconds?), playCutscene(id | cutscene, onDone?), flags (saved), complete(), fail(reason?).
 *
 * 2) Data missions: missions/manifest.json next to index.html, fetched when Story Mode is chosen and
 *    story.manifestUrl is set ([W] off by default; missing / broken file = no data missions, never an error):
 *
 *      { "missions": [
 *          { "id": "ch1_intro", "title": "Intro", "chapter": 1, "order": 0,
 *            "objectives": ["Find Marco", { "id": "car", "text": "Steal a car" }],
 *            "cutscenes": [ { "id": "intro", "shots": [ { "pos": [0,40,0], "lookAt": [10,0,10], "duration": 3 } ] } ],
 *            "intro": "intro" },
 *          "ch1_second.json"            a string = another JSON file in missions/ holding one mission object
 *      ] }
 *
 *    Data missions have no code: they show their objectives and are finished through the API
 *    (world.realismStory.completeCurrent(), objective(id, true)) or by a code mission with the same id
 *    (code wins).
 *
 * Progression: next() = first mission (chapter, order, id) not completed whose `requires` are met.
 * completeCurrent() saves, then starts next() after `chainDelay` s (or shows "Story complete").
 *
 * Save slot: localStorage 'realism.story.v1' = { v: 1, chapter, current, completed: [ids], flags: {}, updatedAt }
 *
 * Cut-scenes / cinematic camera: ICutscenePlayer interface (StoryTypes.ts). The default NullCutscenePlayer ends
 * every cut-scene at once; plug a real one in with story.setCutscenePlayer(player).
 *
 * [Q] Scripted missions (missions/chNN/mNN_*.ts built with StoryScript.ts, see README-missions.md) run on the
 * StoryDirector: runScript() / stopScript() are called by defineMission()'s start / end. Phase 1 adds:
 * meters (save.meters), chapter cards (save.chaptersDone), the objectives panel (O), "Abort mission" in the Esc menu and the free-roam suppression while a mission runs
 * (world.realismStoryActive = true; friend pickup requests paused; flags / meters restored on abort / fail).
 *
 * [W] No mission select popup: "Story Mode" always starts the world at once. Every available mission (the next one
 * plus every completed one, as a replay) has an icon on the minimap / full map and a ring on the ground at its
 * marker; walk in + E starts it there. A replay pays no reward (story.reward.replayReward, default 0) and no scripted
 * money, never touches the completed list, and a finished replay puts the save's current / chapter back.
 *
 * Shared: (world as any).realismStory = this, (world as any).realismStoryMode = true once chosen.
 * Respects realismPaused / realismUIBlocking (missions don't tick while either is set).
 * ===========================================================================================
 */

import { StorySkyFollow } from './StorySkyFollow';
import { IUpdatable } from '../interfaces/IUpdatable';
import { STORY_MISSIONS } from './missions/index';
import { StoryMission, StoryContext, StoryObjective, StorySave, StoryJsonMission, Cutscene, ICutscenePlayer, StoryOutcome, StoryMeters, METER_KEYS, Mission } from './StoryTypes';
import { StoryDirector } from './StoryDirector';   // [Q] scripted missions
import { StoryMarkers, MarkerInfo } from './StoryMarkers';   // [U] free roam start markers
import { exteriorRef, locationOfSet } from './StoryLocations';

export const STORY_LS_KEY = 'realism.story.v1';
export const NO_MISSIONS_TEXT = 'Story Mode \u2013 no missions installed yet';

export interface StorySettings
{
	enabled: boolean;
	manifestUrl: string;     // relative to index.html
	fetchTimeoutMs: number;
	chainDelay: number;      // seconds between a completed mission and the next (only with autoChain)
	menuLabel: string;
	autoChain: boolean;      // [U] false (default): free roam after a mission, the next one starts from its marker
	reward: { min: number; max: number; account: string; replayReward: number };   // [U] mission payout
}

export const STORY_DEFAULTS: StorySettings = {
	enabled: true,
	manifestUrl: '',          // [W] off by default (it 404s on most hosts); set story.manifestUrl: 'missions/manifest.json' to load data missions
	fetchTimeoutMs: 3000,
	chainDelay: 3,
	menuLabel: 'Story Mode',
	autoChain: false,
	reward: { min: 500, max: 1000, account: 'bank', replayReward: 0 },
};

/** [U] Stable pseudo random 0..1 from a string (FNV-1a + a mulberry32 round). */
export function seededUnit(str: string): number
{
	let h = 2166136261 >>> 0;
	for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
	let t = (h + 0x6D2B79F5) >>> 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Ends every cut-scene immediately (placeholder until a cinematic camera exists). */
export class NullCutscenePlayer implements ICutscenePlayer
{
	public playing: boolean = false;
	public play(cutscene: Cutscene, onDone: (skipped: boolean) => void): void { if (onDone) onDone(false); }
	public stop(): void { /* nothing playing */ }
}

function defaultMeters(): StoryMeters { return { luciaTrust: 50, riazConfidence: 50, publicConsequence: 50, federalCooperation: 50 }; }

function emptySave(): StorySave
{
	return { v: 1, chapter: 1, current: null, completed: [], flags: {}, meters: defaultMeters(), chaptersDone: [], updatedAt: 0 };
}

function sortMissions(a: StoryMission, b: StoryMission): number
{
	if (a.chapter !== b.chapter) return a.chapter - b.chapter;
	const oa = a.order || 0, ob = b.order || 0;
	if (oa !== ob) return oa - ob;
	return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
}

/** Turns a manifest entry into a (code-less) StoryMission. Returns null when it is not valid. */
export function missionFromJson(j: StoryJsonMission): StoryMission
{
	if (!j || typeof j !== 'object' || typeof j.id !== 'string' || !j.id) return null;
	const objectives: StoryObjective[] = [];
	const raw: any[] = Array.isArray(j.objectives) ? j.objectives : [];
	for (let i = 0; i < raw.length; i++)
	{
		const o = raw[i];
		if (typeof o === 'string') objectives.push({ id: 'o' + i, text: o });
		else if (o && typeof o.text === 'string') objectives.push({ id: String(o.id || 'o' + i), text: o.text, optional: !!o.optional });
	}
	const cutscenes: { [id: string]: Cutscene } = {};
	if (Array.isArray(j.cutscenes)) for (const c of j.cutscenes) if (c && typeof c.id === 'string' && Array.isArray(c.shots)) cutscenes[c.id] = c;
	const intro = typeof j.intro === 'string' ? j.intro : '';
	return {
		id: j.id,
		title: typeof j.title === 'string' ? j.title : j.id,
		chapter: Number(j.chapter) > 0 ? Number(j.chapter) : 1,
		order: Number(j.order) || 0,
		description: typeof j.description === 'string' ? j.description : undefined,
		requires: Array.isArray(j.requires) ? j.requires.filter((r: any) => typeof r === 'string') : undefined,
		objectives: objectives,
		cutscenes: cutscenes,
		start: (ctx: StoryContext) =>
		{
			if (intro && cutscenes[intro]) ctx.playCutscene(intro);
		},
	};
}

export class StoryMode implements IUpdatable
{
	public updateOrder: number = 9.8;
	/** [U] keeps the sky dome / sun shadows on the rendered camera (installStoryMode sets it). */
	public skyFollow: StorySkyFollow = null;
	public world: any;
	public settings: StorySettings;
	public chosen: boolean = false;          // the player picked Story Mode on the start screen
	public loaded: boolean = false;          // missions loaded (code + manifest)
	public loading: Promise<number> = null;
	public current: StoryMission = null;
	public objectives: StoryObjective[] = [];
	public saveData: StorySave;
	public stats: any = { code: 0, json: 0, manifest: 'not loaded', started: 0, completed: 0, failed: 0, paid: 0 };

	private registry: { [id: string]: StoryMission } = {};
	private ctx: StoryContext = null;
	private cutscenes: ICutscenePlayer = new NullCutscenePlayer();
	private codeMissions: StoryMission[];
	private button: any = null;
	private bannerEl: any = null;
	private hudEl: any = null;
	private bannerTimer: any = null;
	private pollAcc: number = 1;
	private chainT: number = -1;
	private starting: boolean = false;
	// [Q]
	public director: StoryDirector = null;
	public rctx: any = null;
	private snapFlags: string = null;
	private snapMeters: StoryMeters = null;
	private suppressed: { pickups: any } = null;
	private abortBtn: any = null;
	private chapterCardT: number = -1;
	private chapterCardN: number = 0;

	constructor(world: any, settings?: Partial<StorySettings>, missions?: StoryMission[], rctx?: any)
	{
		this.world = world;
		this.rctx = rctx || null;
		const s: any = {};
		for (const k in STORY_DEFAULTS) if (STORY_DEFAULTS.hasOwnProperty(k)) s[k] = (STORY_DEFAULTS as any)[k];
		if (settings && typeof settings === 'object') for (const k in settings) if (settings.hasOwnProperty(k) && (settings as any)[k] !== undefined) s[k] = (settings as any)[k];
		const r: any = {}, rd: any = STORY_DEFAULTS.reward, rs: any = settings && (settings as any).reward;
		for (const k in rd) r[k] = rd[k];
		if (rs && typeof rs === 'object') for (const k in rs) if (rs[k] !== undefined) r[k] = rs[k];
		const rr = settings ? Number((settings as any).replayReward) : NaN;   // story.replayReward (top level) also works
		if (isFinite(rr)) r.replayReward = rr;
		s.reward = r;
		this.settings = s;
		this.codeMissions = missions || STORY_MISSIONS;
		this.saveData = this.readSave();
		world.realismStory = this;
		if (this.settings.enabled) this.injectButton();
	}

	// ------------------------------------------------------------------ registry / loading

	public register(m: StoryMission, fromJson?: boolean): boolean
	{
		if (!m || typeof m.id !== 'string' || !m.id || typeof m.start !== 'function') return false;
		if (fromJson && this.registry[m.id]) return false;   // a code mission with the same id wins
		this.registry[m.id] = m;
		return true;
	}

	public missions(): StoryMission[]
	{
		const list: StoryMission[] = [];
		for (const k in this.registry) if (this.registry.hasOwnProperty(k)) list.push(this.registry[k]);
		return list.sort(sortMissions);
	}

	public get(id: string): StoryMission { return this.registry.hasOwnProperty(id) ? this.registry[id] : null; }

	/** Registers the code missions and fetches missions/manifest.json once. Resolves with the mission count. */
	public load(): Promise<number>
	{
		if (this.loading) return this.loading;
		for (const m of this.codeMissions) if (this.register(m)) this.stats.code++;
		this.loading = this.fetchManifest().then((list) =>
		{
			for (const j of list) { const m = missionFromJson(j); if (m && this.register(m, true)) this.stats.json++; }
			this.loaded = true;
			return this.missions().length;
		}, () => { this.loaded = true; return this.missions().length; });
		return this.loading;
	}

	private fetchJson(url: string): Promise<any>
	{
		const f: any = typeof fetch === 'function' ? fetch : null;
		if (!f) return Promise.reject(new Error('no fetch'));
		const ms = Math.max(200, Number(this.settings.fetchTimeoutMs) || 3000);
		return new Promise((resolve, reject) =>
		{
			const timer = setTimeout(() => reject(new Error('timeout')), ms);
			f(url, { cache: 'no-cache' }).then((r: any) =>
			{
				if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
				return r.json();
			}).then((j: any) => { clearTimeout(timer); resolve(j); }, (e: any) => { clearTimeout(timer); reject(e); });
		});
	}

	private fetchManifest(): Promise<StoryJsonMission[]>
	{
		const url = String(this.settings.manifestUrl || '');
		if (!url) { this.stats.manifest = 'disabled'; return Promise.resolve([]); }
		const base = url.indexOf('/') >= 0 ? url.slice(0, url.lastIndexOf('/') + 1) : '';
		return this.fetchJson(url).then((j: any) =>
		{
			const raw: any[] = j && Array.isArray(j.missions) ? j.missions : (Array.isArray(j) ? j : []);
			const jobs: Promise<any>[] = raw.map((e: any) => typeof e === 'string'
				? this.fetchJson(base + e).catch((err: any) => { console.warn('[Realism] story mission file failed', e, err); return null; })
				: Promise.resolve(e));
			this.stats.manifest = 'ok';
			return Promise.all(jobs).then((list: any[]) => list.filter((x) => !!x));
		}, (e: any) =>
		{
			this.stats.manifest = 'missing';
			console.info('[Realism] Story Mode: no ' + url + ' (' + (e && e.message ? e.message : e) + ')');
			return [];
		});
	}

	// ------------------------------------------------------------------ start menu

	private injectButton(): void
	{
		if (typeof document === 'undefined' || !document.querySelector) return;
		const menu: any = document.querySelector('.rr-start .rr-menu');
		if (!menu || menu.querySelector('[data-act="story"]')) return;
		const b: any = document.createElement('button');
		b.className = 'rr-btn';
		b.setAttribute('data-act', 'story');
		b.setAttribute('data-story', '1');
		b.textContent = this.settings.menuLabel || 'Story Mode';
		b.disabled = true;
		// before Settings: realism-multiplayer.js inserts Online / Character right after Play, so both orders work
		const settingsBtn = menu.querySelector('[data-act="settings"]');
		if (settingsBtn) menu.insertBefore(b, settingsBtn);
		else menu.appendChild(b);
		b.addEventListener('click', (ev: any) => { if (ev && ev.preventDefault) ev.preventDefault(); this.choose(); });
		this.button = b;
	}

	/** [W] Story markers, blips, prompt and pending marker start off (back on the title screen). */
	private clearFreeRoam(): void
	{
		if (this.markers) this.markers.setMarkers(null);
		this.markerDirty = false;
		if (this.startFade >= 0) { this.startFade = -1; this.startFadeId = ''; if (this.director) this.director.ui.setFade(0); }
	}

	private refreshButton(): void
	{
		const ui = this.world.realismUI;
		const ready = !!(ui && ui.loaded) && ui.state === 'start';
		// back on the title screen (Quit to title) after a story session: Play / Online start a normal game again
		if (ready && this.chosen && !this.starting) { if (this.current) this.finish('abort'); this.chosen = false; this.chainT = -1; this.world.realismStoryMode = false; this.clearFreeRoam(); }
		// [W] no story popup ever leaks onto the title screen or into a normal Play session
		if (this.director && this.director.ui.menuOpen && (!this.chosen || (ui && ui.state === 'start'))) this.director.ui.closeMenu();
		if (!this.button) return;
		this.button.disabled = !ready || this.starting;
	}

	/** Start screen "Story Mode": starts the world at once (inside the click), then the story free roam. */
	public choose(): Promise<number>
	{
		const ui = this.world.realismUI;
		if (ui && (!ui.loaded || ui.state !== 'start')) return Promise.resolve(-1);
		if (this.starting) return Promise.resolve(-1);
		// [W] no mission select popup any more: it sat under the start screen (z-index) and only showed up after Play
		if (this.director) this.director.ui.closeMenu();
		this.chosen = true;
		this.starting = true;
		this.world.realismStoryMode = true;
		if (this.button) this.button.disabled = true;
		// play() first, inside the click: it grabs the pointer lock, which a browser only allows during the user's gesture
		try { if (ui && typeof ui.play === 'function') ui.play(); } catch (e) { console.warn('[Realism] story: play failed', e); }
		this.starting = false;
		return this.load().then((n) =>
		{
			if (!this.chosen) return n;   // quit to title while the manifest was loading
			if (n === 0) { this.banner(NO_MISSIONS_TEXT, 6); return 0; }
			this.banner('Story Mode', 2.5);
			const nx = this.next();
			// [U] a brand new story opens with mission 1 at once; after that the next mission waits at its marker
			if (nx && (this.settings.autoChain || (this.saveData.completed.length === 0 && !this.saveData.current) || !this.markerWhere(nx).ok)) { this.startMission(nx.id); return n; }
			// [W] with progress: free roam with every available mission on the map (replays included)
			this.markerDirty = true;
			this.refreshMarker();
			if (!nx) { this.banner('Story complete', 5); return n; }
			if (!this.hasPlayerWaypoint()) this.waypointToNext();
			this.banner('Next mission: ' + nx.title, 5);
			return n;
		});
	}

	/** [Q] Entries for the mission select: done (replay), next (continue), locked. */
	public menuEntries(): { chapter: number; chapterTitle: string; id: string; title: string; state: string }[]
	{
		const nx = this.next();
		return this.missions().map((m: any) => ({
			chapter: m.chapter, chapterTitle: m.chapterTitle || '', id: m.id, title: m.title,
			state: this.isCompleted(m.id) ? 'done' : (nx && nx.id === m.id ? 'next' : 'locked'),
		}));
	}

	/**
	 * [Q] [W] Mission list (API only: nothing in the game opens it any more; the map icons + rings replace it).
	 * Works only in story free roam (never on the start screen, never during a mission). Picking an available mission
	 * starts it like its ring would; '#waypoint' routes the GPS to the next mission. Returns false when refused.
	 */
	public openMissionMenu(): boolean
	{
		const ui = this.world.realismUI;
		if (!this.chosen || this.current || (ui && ui.state !== 'playing')) return false;
		const d = this.getDirector();
		d.ui.missionMenu(this.menuEntries(), (id: string) =>
		{
			d.ui.closeMenu();
			if (id === '#waypoint' || id === '') { this.waypointToNext(); return; }
			if (this.isAvailable(id)) this.startFromMarker(id);
		}, () => { /* closed */ }, [{ label: '\u2605 Set waypoint to next mission', id: '#waypoint' }]);
		return true;
	}

	/** [W] A mission the player may start now: the next one, a mission left mid-way, or a completed one (replay). */
	public isAvailable(id: string): boolean
	{
		const m = this.get(id);
		if (!m) return false;
		if (this.isCompleted(id)) return true;
		const nx = this.next();
		if (nx && nx.id === id) return true;
		return this.saveData.current === id && !(m.requires && m.requires.some((r) => !this.isCompleted(r)));
	}

	/** [W] Missions that get a map icon + ring: next (or the one left mid-way) first, then completed ones in story order. Locked: never. */
	public availableMissions(): { mission: StoryMission; replay: boolean }[]
	{
		const out: { mission: StoryMission; replay: boolean }[] = [];
		const nx = this.next();
		if (nx) out.push({ mission: nx, replay: false });
		const cur = this.saveData.current ? this.get(this.saveData.current) : null;
		if (cur && cur !== nx && !this.isCompleted(cur.id) && this.isAvailable(cur.id)) out.push({ mission: cur, replay: false });
		for (const m of this.missions()) if (this.isCompleted(m.id)) out.push({ mission: m, replay: true });
		return out;
	}

	// ------------------------------------------------------------------ progression

	public isCompleted(id: string): boolean { return this.saveData.completed.indexOf(id) >= 0; }

	/** First mission (chapter, order, id) not completed whose requirements are met, or null. */
	public next(): StoryMission
	{
		for (const m of this.missions())
		{
			if (this.isCompleted(m.id)) continue;
			if (m.requires && m.requires.some((r) => !this.isCompleted(r))) continue;
			return m;
		}
		return null;
	}

	public chapters(): number[]
	{
		const c: number[] = [];
		for (const m of this.missions()) if (c.indexOf(m.chapter) < 0) c.push(m.chapter);
		return c;
	}

	public startMission(id: string): boolean
	{
		const m = this.get(id);
		if (!m) return false;
		if (this.current) this.finish('abort');
		// [W] a replay must not move progression: remember the save's current / chapter to put them back afterwards
		this.replaying = this.isCompleted(m.id);
		this.preReplay = this.replaying ? { current: this.saveData.current, chapter: this.saveData.chapter } : null;
		if (this.markers) this.markers.setMarkers(null);
		this.current = m;
		this.objectives = (m.objectives || []).map((o) => ({ id: o.id, text: o.text, optional: !!o.optional, done: false }));
		this.snapFlags = JSON.stringify(this.saveData.flags || {});
		this.snapMeters = this.meters();
		this.suppress(true);
		this.ensureAbortButton();
		this.saveData.current = m.id;
		this.saveData.chapter = m.chapter;
		this.writeSave();
		this.ctx = this.makeCtx(m);
		this.stats.started++;
		this.chainT = -1;
		if (!(m as any).steps) this.banner('Chapter ' + m.chapter + ': ' + m.title, 4);
		this.renderHud();
		try { m.start(this.ctx); }
		catch (e) { console.warn('[Realism] story mission start failed', m.id, e); this.finish('fail'); return false; }
		return true;
	}

	public completeCurrent(): void
	{
		const m = this.current;
		if (!m) return;
		const first = !this.isCompleted(m.id);
		if (first) this.saveData.completed.push(m.id);
		this.stats.completed++;
		// [W] a replay pays no scripted money either (only story.reward.replayReward, default 0)
		const scripted = this.director && first ? this.director.pendingMoney : 0;
		const reward = this.rewardFor(m, first);
		const money = scripted + reward;
		if (reward > 0) { const rw = this.saveData.rewarded || (this.saveData.rewarded = {}); if (first) rw[m.id] = reward; }
		this.finish('complete');
		if (scripted > 0) this.payout(scripted, m.title);
		if (reward > 0) this.payout(reward, m.title, this.settings.reward.account);
		this.lastReward = reward;
		let delay = Math.max(0, Number(this.settings.chainDelay) || 0);
		this.markerDirty = true;
		this.markerHoldT = 1.5;
		if ((m as any).steps)
		{
			this.getDirector().ui.card(money > 0 ? 'Mission passed  +$' + money : 'Mission passed', m.title, '', 5);
			// chapter complete: every mission of the chapter is done (first time only)
			const ch = m.chapter;
			const all = this.missions().filter((x) => x.chapter === ch);
			const cd = this.saveData.chaptersDone || (this.saveData.chaptersDone = []);
			if (all.length && all.every((x) => this.isCompleted(x.id)) && cd.indexOf(ch) < 0)
			{
				cd.push(ch);
				this.writeSave();
				this.chapterCardN = ch;
				this.chapterCardT = 4.4;
				delay = Math.max(delay, 10);
			}
			else delay = Math.max(delay, 5);
		}
		else this.banner('Mission complete: ' + m.title + (money > 0 ? '  +$' + money : ''), 4);
		// [U] free roam: the next mission waits at its marker (autoChain: true restores the old chaining)
		const nxt = this.next();
		this.chainT = this.settings.autoChain || (nxt && !this.markerWhere(nxt).ok) ? delay : -1;   // no place in the world: starts by itself
		if (!this.settings.autoChain && !this.next()) this.storyDoneBanner = Math.max(delay, 5);
	}

	/** [U] Payout for completing m: per-mission `reward`, else a stable random story.reward.min..max (first time only). */
	public rewardFor(m: any, first: boolean): number
	{
		const r = this.settings.reward || STORY_DEFAULTS.reward;
		if (!first) return Math.max(0, Math.round(Number(r.replayReward) || 0));
		if (m && typeof m.reward === 'number' && isFinite(m.reward)) return Math.max(0, Math.round(m.reward));
		const rw = this.saveData.rewarded;
		if (rw && m && rw[m.id] > 0) return 0;   // paid before (save from an earlier attempt)
		const lo = Math.max(0, Math.round(Number(r.min) || 0)), hi = Math.max(lo, Math.round(Number(r.max) || lo));
		return lo + Math.floor(seededUnit('story:' + (m ? m.id : '')) * (hi - lo + 1));
	}

	public lastReward = 0;
	public markers: StoryMarkers = null;
	/** [W] the running mission is a replay of a completed one */
	public replaying = false;
	private preReplay: { current: string; chapter: number } = null;
	private markerPos: { [id: string]: { x: number; y: number; z: number; ok: boolean } } = {};
	private markerDirty = false;
	private markerHoldT = 0;
	private storyDoneBanner = -1;
	private startFade = -1;          // >= 0: fading out before a marker start
	private startFadeId = '';
	private fadeInT = -1;
	private markerW: any = { x: 0, y: 0, z: 0, heading: 0, ok: false };

	/** [U] Where mission m's start marker stands: mission.marker, else startAt / returnTo / the location's door, never inside a set. */
	public markerWhere(m: any, out?: any): any
	{
		const o = out || { x: 0, y: 0, z: 0, heading: 0, ok: false };
		o.ok = false;
		if (!m) return o;
		const d = this.getDirector();
		const tries: any[] = [];
		if (m.marker !== undefined) tries.push(m.marker);
		const refOf = (a: any) => typeof a === 'string' ? a : null;
		if (refOf(m.startAt)) tries.push(m.startAt);
		if (refOf(m.returnTo)) tries.push(m.returnTo);
		if (refOf(m.startAt)) tries.push(exteriorRef(m.startAt));
		if (refOf(m.returnTo)) tries.push(exteriorRef(m.returnTo));
		if (Array.isArray(m.sets)) for (const sid of m.sets) { const loc = locationOfSet(sid); if (loc) tries.push(exteriorRef(loc)); }
		for (const t of tries)
		{
			if (t === null || t === undefined) continue;
			const w = d.where(t, o);
			if (!w || !w.ok) continue;
			const g = d.heightAt(o.x, o.z);
			if (isFinite(g) && o.y > g + 40) { o.ok = false; continue; }   // inside an interior set
			return o;
		}
		o.ok = false;
		return o;
	}

	/** [U] [W] Shows a marker (map icon + ground ring) for every available mission; none while a mission runs. */
	public refreshMarker(): void
	{
		if (!this.chosen && !this.markers) return;
		if (!this.markers) { this.markers = new StoryMarkers(this.world); this.markers.onStart = (id: string) => this.startFromMarker(id); }
		this.markerDirty = false;
		if (this.current || !this.chosen) { this.markers.setMarkers(null); this.refreshAbortButton(); return; }
		const all = this.missions();
		const list: MarkerInfo[] = [];
		const avail = this.availableMissions();
		for (let i = 0; i < avail.length; i++)
		{
			const m = avail[i].mission;
			const p = this.markerPosOf(m);
			if (!p.ok) { if (!avail[i].replay) console.warn('[Realism] story: no marker position for', m.id); continue; }
			const info: MarkerInfo = { id: m.id, title: m.title, chapter: m.chapter, number: all.indexOf(m) + 1, x: p.x, y: p.y, z: p.z, replay: avail[i].replay };
			this.spreadMarker(info, list);
			list.push(info);
		}
		this.ensureAbortButton();
		this.markers.setMarkers(list);
		this.refreshAbortButton();
	}

	/** [W] Marker position of a mission (resolved once, cached: markerWhere walks the location tables). */
	private markerPosOf(m: StoryMission): { x: number; y: number; z: number; ok: boolean }
	{
		const have = this.markerPos[m.id];
		if (have) return have;
		const w = this.markerWhere(m, this.markerW);
		const p = { x: w.x, y: w.y, z: w.z, ok: !!w.ok };
		if (p.ok) this.markerPos[m.id] = p;   // unresolved ones are tried again (a location may load later)
		return p;
	}

	/** [W] Markers that share a spot are spread on a circle around it, so rings and map icons never stack. */
	private spreadMarker(info: MarkerInfo, placed: MarkerInfo[]): void
	{
		const minD = this.markers ? this.markers.radius * 2.6 : 4;
		const clash = (x: number, z: number) => { for (const o of placed) { const dx = o.x - x, dz = o.z - z; if (dx * dx + dz * dz < minD * minD) return true; } return false; };
		if (!clash(info.x, info.z)) return;
		const x0 = info.x, z0 = info.z;
		const d = this.director;
		for (let k = 1; k <= 48; k++)
		{
			const ring = 1 + Math.floor((k - 1) / 6), a = k * 2.39996;   // golden angle, 6 per ring
			const x = x0 + Math.cos(a) * minD * ring, z = z0 + Math.sin(a) * minD * ring;
			if (clash(x, z)) continue;
			info.x = x; info.z = z;
			const g = d ? d.heightAt(x, z) : NaN;
			if (isFinite(g) && Math.abs(g - info.y) < 3) info.y = g;
			return;
		}
	}

	/** [U] GPS route to the next mission's marker. */
	public waypointToNext(): boolean
	{
		if (!this.markers || !this.markers.active) this.refreshMarker();
		return !!(this.markers && this.markers.setWaypoint());
	}

	private hasPlayerWaypoint(): boolean
	{
		const gps = this.world.realismGPS;
		return !!(gps && typeof gps.current === 'function' && gps.current());
	}

	/** [U] Walking into the marker + E: fade out, then the mission places the player and starts. */
	public startFromMarker(id: string): void
	{
		if (this.current || this.startFade >= 0 || !this.isAvailable(id)) return;
		this.startFadeId = id;
		this.startFade = 0;
		if (this.markers) this.markers.setMarkers(null);
	}

	public failCurrent(reason?: string): void
	{
		const m = this.current;
		if (!m) return;
		this.stats.failed++;
		this.finish('fail');
		if ((m as any).steps) this.getDirector().ui.card('Mission failed', m.title, reason || '', 5);
		else this.banner('Mission failed' + (reason ? ': ' + reason : ''), 4);
	}

	public abortCurrent(): void { if (this.current) { this.finish('abort'); this.chainT = -1; } }

	private finish(outcome: StoryOutcome): void
	{
		const m = this.current, ctx = this.ctx;
		this.current = null;
		this.ctx = null;
		if (this.cutscenes.playing) this.cutscenes.stop();
		if (m && typeof m.end === 'function' && ctx) { try { m.end(ctx, outcome); } catch (e) { console.warn('[Realism] story mission end failed', m.id, e); } }
		if (this.director && this.director.running()) this.director.stop(outcome);
		// abort / fail: choices made during the attempt don't stick (a completed replay may re-decide its choices)
		const replay = this.replaying, pre = this.preReplay;
		this.replaying = false; this.preReplay = null;
		if (outcome !== 'complete' && this.snapFlags !== null)
		{
			const f = this.saveData.flags;
			for (const k in f) if (f.hasOwnProperty(k)) delete f[k];
			const old = JSON.parse(this.snapFlags);
			for (const k in old) if (old.hasOwnProperty(k)) f[k] = old[k];
			if (this.snapMeters) this.saveData.meters = this.snapMeters;
		}
		this.snapFlags = null; this.snapMeters = null;
		this.suppress(false);
		// [W] a finished replay puts the save's current / chapter back (a mission left mid-way stays resumable)
		if (replay && pre && outcome === 'complete') { this.saveData.current = pre.current; this.saveData.chapter = pre.chapter; }
		else this.saveData.current = outcome === 'complete' ? null : (m ? m.id : null);
		this.writeSave();
		this.markerDirty = true;
		this.objectives = [];
		this.renderHud();
	}

	public setObjective(id: string, done: boolean): void
	{
		for (const o of this.objectives) if (o.id === id) o.done = !!done;
		this.renderHud();
	}

	/** [Q] Adds an objective line (no-op when the id is already listed; text '' = keep). */
	public addObjective(id: string, text: string, optional?: boolean): void
	{
		for (const o of this.objectives) if (o.id === id) { if (text) o.text = text; this.renderHud(); return; }
		this.objectives.push({ id: id, text: text || id, optional: !!optional, done: false });
		this.renderHud();
	}

	// ------------------------------------------------------------------ [Q] meters / scripts

	/** Copy of the relationship meters (0..100). */
	public meters(): StoryMeters
	{
		const m = this.saveData.meters || (this.saveData.meters = defaultMeters());
		return { luciaTrust: m.luciaTrust, riazConfidence: m.riazConfidence, publicConsequence: m.publicConsequence, federalCooperation: m.federalCooperation };
	}

	public addMeter(key: string, delta: number): void
	{
		const m: any = this.saveData.meters || (this.saveData.meters = defaultMeters());
		if (METER_KEYS.indexOf(key as any) < 0) { console.warn('[Realism] story: unknown meter', key); return; }
		m[key] = Math.max(0, Math.min(100, (Number(m[key]) || 0) + (Number(delta) || 0)));
	}

	public getFlag(key: string): any { return this.saveData.flags[key]; }
	public setFlag(key: string, value: any): void { this.saveData.flags[key] = value; }

	public getDirector(): StoryDirector
	{
		if (!this.director) this.director = new StoryDirector(this, this.world, this.rctx || { world: this.world });
		return this.director;
	}

	/** Called by defineMission().start: runs a scripted mission. */
	public runScript(m: Mission, ctx: StoryContext): void { this.getDirector().start(m, ctx); }

	/** Called by defineMission().end. */
	public stopScript(m: Mission, outcome: StoryOutcome): void { if (this.director) this.director.stop(outcome); }

	/** The player character (also when no mission runs). */
	public playerCharacter(): any
	{
		const w = this.world, im = w.inputManager;
		const r: any = im ? im.inputReceiver : null;
		if (r && r.characterCapsule !== undefined) return r;
		if (r && r.controllingCharacter) return r.controllingCharacter;
		if (w.cameraOperator && w.cameraOperator.characterCaller) return w.cameraOperator.characterCaller;
		if (Array.isArray(w.characters)) for (const c of w.characters) if (c && c.isRealismPlayer) return c;
		return null;
	}

	private payout(amount: number, title: string, account?: string): void
	{
		const e = this.world.realismEconomy;
		this.stats.paid = (this.stats.paid || 0) + amount;
		try { if (e && typeof e.earn === 'function') e.earn(amount, 'Story: ' + title, 'story', account === 'cash' ? 'cash' : account ? 'bank' : 'cash'); }
		catch (err) { console.warn('[Realism] story payout failed', err); }
	}

	/** Free-roam systems that could interrupt a scene are paused while a mission runs. */
	private suppress(on: boolean): void
	{
		const w = this.world;
		if (on)
		{
			w.realismStoryActive = true;
			if (this.suppressed) return;
			const f = w.realismFriendsImpl;
			this.suppressed = { pickups: f && f.settings ? f.settings.pickupRequests : undefined };
			if (f && f.settings) f.settings.pickupRequests = false;
		}
		else
		{
			w.realismStoryActive = false;
			if (!this.suppressed) return;
			const f = w.realismFriendsImpl;
			if (f && f.settings && this.suppressed.pickups !== undefined) f.settings.pickupRequests = this.suppressed.pickups;
			this.suppressed = null;
		}
		this.refreshAbortButton();
	}

	/** "Abort mission" in the Esc menu (RealismUI pause screen), shown only while a mission runs. */
	private ensureAbortButton(): void
	{
		if (this.abortBtn || typeof document === 'undefined') return;
		const ui = this.world.realismUI;
		const pause: any = ui ? ui.pauseEl : null;
		const menu: any = pause && pause.querySelector ? pause.querySelector('.rr-menu') : null;
		if (!menu || typeof document.createElement !== 'function') return;
		const b: any = document.createElement('button');
		b.className = 'rr-btn rr-danger';
		b.setAttribute('data-act', 'storyAbort');
		b.textContent = 'Abort mission';
		const quit = menu.querySelector('[data-act="quit"]');
		if (quit) menu.insertBefore(b, quit); else menu.appendChild(b);
		b.addEventListener('click', (ev: any) =>
		{
			if (ev && ev.preventDefault) ev.preventDefault();
			const u = this.world.realismUI;
			if (u && typeof u.resume === 'function') u.resume();
			this.abortCurrent();
			this.banner('Mission aborted', 3);
		});
		this.abortBtn = b;
		// [U] free roam: GPS to the next mission's marker
		const wb: any = document.createElement('button');
		wb.className = 'rr-btn';
		wb.setAttribute('data-act', 'storyWaypoint');
		wb.textContent = 'Waypoint: next mission';
		menu.insertBefore(wb, b);
		wb.addEventListener('click', (ev: any) =>
		{
			if (ev && ev.preventDefault) ev.preventDefault();
			const u = this.world.realismUI;
			if (u && typeof u.resume === 'function') u.resume();
			if (this.waypointToNext()) this.banner('Waypoint set: ' + (this.markers && this.markers.active ? this.markers.active.title : 'next mission'), 3);
		});
		this.wpBtn = wb;
		this.refreshAbortButton();
	}
	private wpBtn: any = null;

	private refreshAbortButton(): void
	{
		if (this.abortBtn) this.abortBtn.style.display = this.current ? '' : 'none';
		if (this.wpBtn) this.wpBtn.style.display = !this.current && this.markers && this.markers.active ? '' : 'none';
	}

	public setCutscenePlayer(p: ICutscenePlayer): void { this.cutscenes = p || new NullCutscenePlayer(); }

	public resetProgress(): void
	{
		if (this.current) this.finish('abort');
		this.saveData = emptySave();
		this.writeSave();
	}

	private makeCtx(m: StoryMission): StoryContext
	{
		const self = this;
		return {
			world: this.world,
			story: this,
			mission: m,
			player(): any
			{
				const w = self.world, im = w.inputManager;
				const r: any = im ? im.inputReceiver : null;
				if (r && r.characterCapsule !== undefined) return r;
				if (r && r.controllingCharacter) return r.controllingCharacter;
				if (w.cameraOperator && w.cameraOperator.characterCaller) return w.cameraOperator.characterCaller;
				return null;
			},
			setObjectives(list: StoryObjective[]): void
			{
				self.objectives = (list || []).map((o) => ({ id: o.id, text: o.text, optional: !!o.optional, done: !!o.done }));
				self.renderHud();
			},
			objective(id: string, done: boolean): void { if (self.current === m) self.setObjective(id, done); },
			banner(text: string, seconds?: number): void { self.banner(text, seconds); },
			playCutscene(c: string | Cutscene, onDone?: (skipped: boolean) => void): void
			{
				const cs = typeof c === 'string' ? (m.cutscenes ? m.cutscenes[c] : null) : c;
				const done = (skipped: boolean) => { if (onDone) { try { onDone(skipped); } catch (e) { console.warn('[Realism] story cutscene callback failed', e); } } };
				if (!cs) { done(true); return; }
				self.cutscenes.play(cs, done);
			},
			flags: this.saveData.flags,
			complete(): void { if (self.current === m) self.completeCurrent(); },
			fail(reason?: string): void { if (self.current === m) self.failCurrent(reason); },
		};
	}

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const w = this.world;
		const dt = Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));
		this.pollAcc += dt;
		if (this.pollAcc >= 0.5) { this.pollAcc = 0; if (!this.button && this.settings.enabled && !this.chosen) this.injectButton(); this.refreshButton(); }
		const d = this.director;
		if (w.realismPaused === true) { if (d && d.running()) d.applyCamera(0); this.hideMarkers(); return; }
		if (w.realismUIBlocking === true && !(d && d.running() && !this.blockedByOthers())) { if (d && d.running()) d.applyCamera(0); this.hideMarkers(); return; }
		if (d && d.running()) { d.update(dt); d.applyCamera(dt); }
		if (this.chapterCardT >= 0)
		{
			this.chapterCardT -= dt;
			if (this.chapterCardT < 0) this.getDirector().ui.card('Chapter ' + this.chapterCardN + ' complete', this.chapterTitle(this.chapterCardN), '', 5);
		}
		if (this.cutscenes.playing && typeof this.cutscenes.update === 'function') this.cutscenes.update(dt);
		if (this.chainT >= 0)
		{
			this.chainT -= dt;
			if (this.chainT < 0)
			{
				const n = this.next();
				if (n) this.startMission(n.id);
				else this.banner('Story complete', 5);
			}
		}
		this.updateFreeRoam(dt);
		const m = this.current;
		if (m && typeof m.update === 'function' && this.ctx)
		{
			try { m.update(timeStep, this.ctx); }
			catch (e) { console.warn('[Realism] story mission update failed', m.id, e); this.failCurrent('error'); }
		}
	}

	/** [U] Free roam between missions: marker, fade into a marker start. */
	private updateFreeRoam(dt: number): void
	{
		if (this.storyDoneBanner >= 0) { this.storyDoneBanner -= dt; if (this.storyDoneBanner < 0) this.banner('Story complete', 5); }
		if (this.startFade >= 0)
		{
			const ui = this.getDirector().ui;
			this.startFade += dt;
			ui.setFade(Math.min(1, this.startFade / 0.45));
			if (this.startFade >= 0.5)
			{
				this.startFade = -1;
				const id = this.startFadeId; this.startFadeId = '';
				const gps = this.world.realismGPS;
				const cur = gps && typeof gps.current === 'function' ? gps.current() : null;
				if (cur && String(cur.color).toLowerCase() === '#f1c40f' && typeof gps.clear === 'function') gps.clear();
				this.startMission(id);
				this.fadeInT = 0;
			}
			return;
		}
		if (this.fadeInT >= 0)
		{
			const d = this.director;
			this.fadeInT += dt;
			// the mission's own fade step (if any) owns the screen from here
			if (d && (d as any).fading) { this.fadeInT = -1; }
			else if (this.fadeInT > 0.15) { const ui = this.getDirector().ui; const f = Math.max(0, 1 - (this.fadeInT - 0.15) / 0.6); ui.setFade(f); if (f <= 0) this.fadeInT = -1; }
		}
		if (!this.chosen) return;
		if (this.markerHoldT > 0) { this.markerHoldT -= dt; return; }
		if (this.markerDirty && !this.current) this.refreshMarker();
		if (!this.markers) return;
		const ch = this.playerCharacter();
		const p = ch && ch.position ? ch.position : null;
		const w = this.world;
		const d = this.director;
		// [W] rings / prompts hidden during a mission, a cut-scene, a scripted scene, while paused or UI-blocked,
		// and outside Story Mode; in a vehicle the rings show but E (exit vehicle) does not start a mission
		const enabled = !this.current && !!p && w.realismPaused !== true && w.realismUIBlocking !== true && w.realismStoryMode === true
			&& !this.cutscenes.playing && !(d && d.running());
		const onFoot = !!ch && !ch.occupyingSeat && !ch.controlledObject;
		this.markers.update(dt, p ? p.x : 0, p ? p.y : 0, p ? p.z : 0, enabled, onFoot);
	}

	/** [W] Paused / UI blocked: rings and the ring prompt off (allocation free). */
	private hideMarkers(): void { if (this.markers) this.markers.update(0, 0, 0, 0, false, false); }

	private blockedByOthers(): boolean
	{
		const ui = this.world.realismUI;
		if (ui && typeof ui.blockedByOthers === 'function') return ui.blockedByOthers(['story']);
		return !(this.director && this.director.running());
	}

	public chapterTitle(ch: number): string
	{
		for (const m of this.missions()) if (m.chapter === ch && (m as any).chapterTitle) return (m as any).chapterTitle;
		return '';
	}

	// ------------------------------------------------------------------ HUD

	public banner(text: string, seconds?: number): void
	{
		this.lastBanner = text;
		if (typeof document === 'undefined' || !document.createElement) return;
		if (!this.bannerEl)
		{
			const el = document.createElement('div');
			el.id = 'rr-story-banner';
			el.style.cssText = 'position:fixed;left:50%;top:14%;transform:translateX(-50%);z-index:58;pointer-events:none;' +
				'padding:8px 18px;border-radius:10px;background:rgba(8,10,16,0.66);color:#f3f0e6;font:600 15px/1.35 system-ui,sans-serif;' +
				'letter-spacing:0.4px;text-align:center;transition:opacity 0.6s;opacity:0';
			if (document.body) document.body.appendChild(el);
			this.bannerEl = el;
		}
		this.bannerEl.textContent = text;
		this.bannerEl.style.opacity = '1';
		if (this.bannerTimer) clearTimeout(this.bannerTimer);
		const ms = Math.max(0.5, seconds || 4) * 1000;
		this.bannerTimer = setTimeout(() => { if (this.bannerEl) this.bannerEl.style.opacity = '0'; this.bannerTimer = null; }, ms);
	}

	/** Text of the last banner (tests / debugging). */
	public lastBanner: string = '';

	public renderHud(): void
	{
		if (this.current && (this.current as any).steps)
		{
			if (this.hudEl) this.hudEl.style.display = 'none';
			this.getDirector().ui.renderObjectives(this.current.title, this.objectives, true);
			return;
		}
		if (this.director) this.director.ui.renderObjectives('', null, false);
		if (typeof document === 'undefined' || !document.createElement) return;
		const show = !!this.current && this.objectives.length > 0;
		if (!this.hudEl)
		{
			if (!show) return;
			const el = document.createElement('div');
			el.id = 'rr-story-objectives';
			el.style.cssText = 'position:fixed;right:16px;top:30%;z-index:57;pointer-events:none;max-width:280px;' +
				'padding:8px 12px;border-radius:10px;background:rgba(8,10,16,0.55);color:#eef2f8;font:13px/1.45 system-ui,sans-serif';
			if (document.body) document.body.appendChild(el);
			this.hudEl = el;
		}
		this.hudEl.style.display = show ? '' : 'none';
		if (!show) return;
		const lines = [this.current.title];
		for (const o of this.objectives) lines.push((o.done ? '[x] ' : '[ ] ') + o.text + (o.optional ? ' (optional)' : ''));
		this.hudEl.textContent = lines.join('\n');
		this.hudEl.style.whiteSpace = 'pre-line';
	}

	// ------------------------------------------------------------------ save slot

	private static readMeters(m: any): StoryMeters
	{
		const r = defaultMeters();
		if (m && typeof m === 'object') for (const k of METER_KEYS) { const v = Number(m[k]); if (isFinite(v)) r[k] = Math.max(0, Math.min(100, v)); }
		return r;
	}

	private readSave(): StorySave
	{
		try
		{
			const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORY_LS_KEY) : null;
			if (!raw) return emptySave();
			const j = JSON.parse(raw);
			if (!j || j.v !== 1) return emptySave();
			return {
				v: 1,
				chapter: Number(j.chapter) > 0 ? Number(j.chapter) : 1,
				current: typeof j.current === 'string' ? j.current : null,
				completed: Array.isArray(j.completed) ? j.completed.filter((x: any) => typeof x === 'string') : [],
				flags: j.flags && typeof j.flags === 'object' ? j.flags : {},
				meters: StoryMode.readMeters(j.meters),
				chaptersDone: Array.isArray(j.chaptersDone) ? j.chaptersDone.filter((x: any) => typeof x === 'number') : [],
				rewarded: j.rewarded && typeof j.rewarded === 'object' ? j.rewarded : {},
				updatedAt: Number(j.updatedAt) || 0,
			};
		}
		catch (e) { return emptySave(); }
	}

	public writeSave(): void
	{
		this.saveData.updatedAt = Date.now();
		try { if (typeof localStorage !== 'undefined') localStorage.setItem(STORY_LS_KEY, JSON.stringify(this.saveData)); }
		catch (e) { /* private mode / quota */ }
	}
}

/** RealismWorldBuilder hook: adds the Story Mode menu entry and the runtime. */
export function installStoryMode(ctx: any): StoryMode
{
	const world: any = ctx && ctx.world ? ctx.world : ctx;
	const cfg: any = ctx && ctx.cfg && typeof ctx.cfg.story === 'object' && ctx.cfg.story ? ctx.cfg.story : {};
	try
	{
		const story = new StoryMode(world, cfg, undefined, ctx && ctx.world ? ctx : null);
		// [U] the sky / fog / sun shadows follow the rendered camera (cutscene shots), not only the gameplay camera
		// (updateOrder 9.99 sorts it after the story whatever the registration order)
		try { story.skyFollow = new StorySkyFollow(world); world.registerUpdatable(story.skyFollow); } catch (e) { console.warn('[Realism] story sky follow failed', e); }
		world.registerUpdatable(story);
		return story;
	}
	catch (e) { console.warn('[Realism] story mode failed', e); return null; }
}
