/*
 * RealismCharacters.ts  [Y]
 * -------------------------
 * "Play as any character": the roster (RealismCharacterRoster.ts), the picker panel and the player model swap.
 *
 * world.realismCharacters:
 *   openPicker(mode, onClose?)   GTA-style overlay (z-index 10050): card grid, name + role, selected highlight,
 *                                mode label. Mouse / touch: tap a card. Keyboard: arrows move, Enter / Space pick,
 *                                Esc / Done close. Locked story characters show greyed out as "???" + a lock.
 *   closePicker()
 *   list(mode)                   [{ id, name, role, unlocked, current }] (locked: name '???', role 'Unlocks in story')
 *   select(id, mode): boolean    saves the choice for that mode (false: unknown, excluded or locked)
 *   currentId(mode)              the saved choice (story falls back to the protagonist when the choice is locked)
 *   activeMode()                 'online' in a multiplayer session, 'story' in Story Mode, else 'freeroam'
 *   unlockedIds()                story characters the story save has unlocked
 *   entry(id) / buildModel(id, done, failed)   for realism-multiplayer.js (remote players by charId)
 *   rigReport(id)                [AA] console: which of the model's bones matched the game rig (matched / missing /
 *                                unmatched); fewer than 12 matched = it can't borrow the game's walk / run.
 *
 * [AA] Clips: a model's own clips are used (also under export names like 'Walking', 'Idle_01'; a lone
 * 'Armature|mixamo.com|Layer0' = idle). The ones it lacks ('walk', 'run') are borrowed from the game's male / female
 * GLB and retargeted onto its skeleton (RealismRetarget, cached per rig), so a Sketchfab rig walks instead of
 * sliding in its A-pose. The player (Character), the story protagonist and remote players all get this list.
 *
 * When the swap happens: polled 4x a second (string compare, no allocation). The player's model is replaced
 * when the choice for the active mode differs from what the player wears, the player is on foot (not in /
 * entering a vehicle, not dead), the game is not on the title screen and no story mission runs.
 * Story Mode decision: during a mission the player always plays the protagonist (missions, cut-scenes and
 * dialogue are written for him). A choice made in the picker during a mission is saved and applied when the
 * mission ends; StoryMode calls beforeMission() (protagonist, synchronously: male / female.glb are cached by
 * then) and the poll restores the choice after it.
 *
 * The swap: Character.replaceModel() with a SkeletonUtils clone of the cached GLB (loadSharedModel: no reload
 * per swap), so the Sketchbook states (idle / walk / run / sit / drive) use the new model's clips plus the
 * synthetic ones replaceModel builds. The physics capsule is the same (RealismPlayer re-applies player.scale);
 * the visual is fitted to the character's heightM (ch.realismModelFit, read by RealismPlayer) and the camera
 * target follows the height (ch.cameraHeightOffset). Old model: geometries / materials this module or
 * realism-multiplayer.js cloned are disposed; the shared GLB geometry / textures never are.
 */

import * as THREE from 'three';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { loadSharedModel } from '../world/RealismNPCs';
import
{
	RosterEntry, RosterItem, CharMode, CHAR_MODES, PLAYER_ID, MODEL_DIR, buildRoster, entriesFor, defaultSelection,
	unlockedStoryIds, protagonistId, readSelections, writeSelections, CharSave,
} from '../characters/RealismCharacterRoster';   // (not './': the headless k/env.js redirects './Realism*')
import { borrowClips, canonicalClips, isGameRig, rigReport, hasClip } from '../characters/RealismRetarget';   // [AA]

const SHOES = [0.16, 0.14, 0.13];
const SKIN_WHITE = [1, 1, 1];
const MODES_LABEL: { [m: string]: string } = { story: 'Story Mode', freeroam: 'Free Roam', online: 'Online' };

/** Model asset handed to replaceModel / the multiplayer remote players. dispose() frees what was cloned. */
export interface CharModel { scene: any; animations: any[]; entry: RosterEntry; owned: any[]; dispose: () => void }

function disposeList(list: any[]): void
{
	for (let i = 0; i < list.length; i++) { try { if (list[i] && typeof list[i].dispose === 'function') list[i].dispose(); } catch (e) { /* ignore */ } }
	list.length = 0;
}

/**
 * [AA] A model's clip list: its own (canonical names added) plus the game's walk / run retargeted onto its skeleton
 * when it lacks them. The game's own rigs (male / female / female-athlete) pass through untouched. done() is
 * synchronous when the game GLB is cached (it is once the world has loaded).
 */
export function withGameClips(gltf: any, gender: string, label: string, done: (anims: any[]) => void): void
{
	const own: any[] = gltf && gltf.animations ? gltf.animations : [];
	let rigGame = true;
	try { rigGame = isGameRig(gltf.scene); } catch (e) { rigGame = true; }
	if (rigGame) { done(own); return; }
	let list: any[] = own;
	try { list = canonicalClips(own); } catch (e) { list = own; }
	if (hasClip(list, 'walk') && hasClip(list, 'run')) { done(list); return; }
	let sent = false;
	const finish = (src: any) =>
	{
		if (sent) return;
		sent = true;
		let out = list;
		try { out = borrowClips(gltf.scene, own, src, label); }
		catch (e) { console.warn('[Realism] characters: retarget failed for ' + label, e); }
		done(out);
	};
	loadSharedModel(MODEL_DIR + (gender === 'female' ? 'female' : 'male') + '.glb', finish, () => finish(null));
}

/** Vertex-colour outfit by the dominant bone of each vertex (same rules as the story actors). */
export function dressGeometry(geom: any, skinned: any, e: RosterEntry): void
{
	if (!geom || typeof geom.getAttribute !== 'function') return;
	const shirt = e.shirt || [0.5, 0.5, 0.5], pants = e.pants || [0.2, 0.25, 0.4], shoes = e.shoes || SHOES;
	const pos = geom.getAttribute('position'), si = geom.getAttribute('skinIndex'), sw = geom.getAttribute('skinWeight');
	if (!pos) return;
	const n = pos.count;
	let colA = geom.getAttribute('color');
	if (!colA) { colA = new THREE.BufferAttribute(new Float32Array(n * 3), 3); geom.setAttribute('color', colA); }
	const bones = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
	const names: string[] = [];
	for (let i = 0; i < bones.length; i++) names.push(String(bones[i].name).toLowerCase());
	const a = colA.array;
	for (let i = 0; i < n; i++)
	{
		let bi = 0, bw = -1;
		for (let k = 0; k < 4; k++) { const wv = sw ? sw.array[i * sw.itemSize + k] : 0; if (wv > bw) { bw = wv; bi = si ? si.array[i * si.itemSize + k] : 0; } }
		const name = names[bi] || '';
		let col = shirt;
		if (name.indexOf('head') >= 0 || name.indexOf('neck') >= 0 || name.indexOf('hand') >= 0) col = SKIN_WHITE;
		else if (name.indexOf('foot') >= 0 || name.indexOf('toe') >= 0) col = shoes;
		else if (name.indexOf('leg') >= 0 || name.indexOf('hips') >= 0) col = pants;
		a[i * 3] = col[0]; a[i * 3 + 1] = col[1]; a[i * 3 + 2] = col[2];
	}
	colA.needsUpdate = true;
}

export class RealismCharacters
{
	public updateOrder: number = 0.45;   // before RealismPlayer (0.5): a swapped model is scaled the same frame
	public world: any;
	public storyCfg: any;
	public stats = { swaps: 0, disposed: 0, deferred: 0, failed: 0 };
	public lastError: any = null;

	private rosterCache: RosterEntry[] = null;
	private rosterMissions = -1;
	private sel: CharSave;
	private pollAcc = 0;
	private loadingId = '';
	private token = 0;
	private owned: any[] = [];           // resources of the model the player wears now (ours)
	private pickerEl: any = null;
	private gridEl: any = null;
	private noteEl: any = null;
	private pickerMode: CharMode = 'freeroam';
	private pickerClose: () => void = null;
	private focusIdx = 0;
	private keyFn: any = null;

	constructor(world: any, storyCfg?: any)
	{
		this.world = world;
		this.storyCfg = storyCfg && typeof storyCfg === 'object' ? storyCfg : {};
		this.sel = readSelections();
		world.realismCharacters = this;
	}

	// ------------------------------------------------------------------ roster / selection API

	private story(): any { return this.world.realismStory || null; }

	private missions(): any[]
	{
		const s = this.story();
		if (!s || typeof s.missions !== 'function') return [];
		if (!s.loaded && typeof s.load === 'function') { try { s.load(); } catch (e) { /* ignore */ } }
		return s.missions();
	}

	/** Registered mission count without building a list (the poll must not allocate). */
	private missionCount(): number
	{
		const s = this.story();
		if (!s) return 0;
		if (!s.loaded && typeof s.load === 'function') { try { s.load(); } catch (e) { /* ignore */ } }
		return s.stats ? (Number(s.stats.code) || 0) + (Number(s.stats.json) || 0) : 0;
	}

	public roster(): RosterEntry[]
	{
		const n = this.missionCount();
		if (!this.rosterCache || this.rosterMissions !== n)
		{
			this.rosterCache = buildRoster(this.storyCfg, this.missions());
			this.rosterMissions = n;
			this.unlockCache = null;
		}
		return this.rosterCache;
	}
	private unlockCache: string[] = null;
	private unlockKeyArr: any = null;
	private unlockKeyLen = -1;
	private unlockKeyN = -1;

	public entry(id: string): RosterEntry
	{
		const r = this.roster();
		for (let i = 0; i < r.length; i++) if (r[i].id === id) return r[i];
		return null;
	}

	public protagonist(): string { return protagonistId(this.storyCfg); }

	/** Story characters the story save has unlocked (protagonist + people of completed missions). */
	public unlockedIds(): string[]
	{
		const s = this.story();
		const done = s && s.saveData && Array.isArray(s.saveData.completed) ? s.saveData.completed : null;
		const n = this.missionCount();
		const len = done ? done.length : 0;
		if (this.unlockCache && this.unlockKeyArr === done && this.unlockKeyLen === len && this.unlockKeyN === n) return this.unlockCache;
		this.unlockCache = unlockedStoryIds(this.missions(), done || [], this.protagonist());
		this.unlockKeyArr = done; this.unlockKeyLen = len; this.unlockKeyN = n;
		return this.unlockCache;
	}

	public isUnlocked(id: string, mode: CharMode): boolean
	{
		const e = this.entry(id);
		if (!e || (mode === 'story' && e.source !== 'story')) return false;   // same rule as entriesFor, without an array
		if (mode !== 'story') return true;
		return this.unlockedIds().indexOf(id) >= 0;
	}

	public currentId(mode: CharMode): string
	{
		const m = this.normMode(mode);
		const id = this.sel.sel[m];
		if (id && this.isUnlocked(id, m)) return id;
		return defaultSelection(m, this.storyCfg);
	}

	public list(mode: CharMode): RosterItem[]
	{
		const m = this.normMode(mode);
		const cur = this.currentId(m);
		const un = m === 'story' ? this.unlockedIds() : null;
		return entriesFor(this.roster(), m).map((e) =>
		{
			const unlocked = !un || un.indexOf(e.id) >= 0;
			return { id: e.id, name: unlocked ? e.name : '???', role: unlocked ? e.role : 'Unlocks in story', unlocked: unlocked, current: e.id === cur };
		});
	}

	public select(id: string, mode: CharMode): boolean
	{
		const m = this.normMode(mode);
		if (!this.isUnlocked(id, m)) return false;
		this.sel.sel[m] = id;
		writeSelections(this.sel);
		this.failedId = '';
		this.pollAcc = 1;   // apply at the next frame (if it is the active mode)
		const w = this.world;
		if (m === 'online')
		{
			// realism-multiplayer.js: remembered with the identity (additive field) and sent as charId
			const mp: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
			if (mp && mp.identity && typeof mp.identity.setCharId === 'function') { try { mp.identity.setCharId(id === PLAYER_ID ? '' : id); } catch (e) { /* ignore */ } }
		}
		if (w && typeof w.realismOnCharacterSelect === 'function') { try { w.realismOnCharacterSelect(id, m); } catch (e) { /* ignore */ } }
		return true;
	}

	/** New story: the story choice goes back to the protagonist (Free Roam / Online choices stay). */
	public resetStory(): void
	{
		delete this.sel.sel.story;
		writeSelections(this.sel);
		this.pollAcc = 1;
	}

	public activeMode(): CharMode
	{
		const mp: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		if (mp && mp.session && mp.session.server) return 'online';
		if (this.world.realismStoryMode === true) return 'story';
		return 'freeroam';
	}

	private normMode(mode: any): CharMode { return CHAR_MODES.indexOf(mode) >= 0 ? mode : 'freeroam'; }

	// ------------------------------------------------------------------ the player model

	public player(): any
	{
		const s = this.story();
		if (s && typeof s.playerCharacter === 'function') { const p = s.playerCharacter(); if (p) return p; }
		const w = this.world, r: any = w.inputManager ? w.inputManager.inputReceiver : null;
		if (r && r.characterCapsule !== undefined) return r;
		if (r && r.controllingCharacter) return r.controllingCharacter;
		return null;
	}

	/** Id of the character the player wears ('player' until the first swap). */
	public wornId(ch?: any): string
	{
		const c = ch || this.player();
		return c && typeof c.realismCharacterId === 'string' ? c.realismCharacterId : PLAYER_ID;
	}

	private canSwap(ch: any): boolean
	{
		if (!ch || typeof ch.replaceModel !== 'function' || !ch.modelContainer) return false;
		if (ch.occupyingSeat || ch.controlledObject || ch.vehicleEntryInstance || ch.isDead) return false;
		return true;
	}

	private identityGender(): string
	{
		const mp: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		const g = mp && mp.identity ? mp.identity.gender : this.world.realismPlayerGender;
		return g === 'female' ? 'female' : 'male';
	}

	private pathOf(e: RosterEntry): string { return e.source === 'player' ? MODEL_DIR + this.identityGender() + '.glb' : e.model; }

	/** A ready-to-use clone of a roster entry's model (cached GLB). done(null) never happens: failed() instead. */
	public buildModel(id: string, done: (m: CharModel) => void, failed?: () => void): void
	{
		const e = this.entry(id);
		if (!e) { if (failed) failed(); return; }
		const path = this.pathOf(e);
		loadSharedModel(path, (gltf: any) =>
		{
			let m: CharModel = null;
			try { m = this.cloneFor(e, gltf); }
			catch (err) { this.lastError = err; console.warn('[Realism] characters: model for ' + id + ' failed', err); if (failed) failed(); return; }
			withGameClips(gltf, e.gender, path, (anims) => { m.animations = anims; done(m); });
		}, () => { console.warn('[Realism] characters: could not load ' + path); if (failed) failed(); });
	}

	/** [AA] Console: which bones of a character's model match the game rig. Prints a table; returns the report. */
	public rigReport(id: string): any
	{
		const e = this.entry(id);
		if (!e) { console.log('[Realism] rigReport: no character "' + id + '" (ids: ' + this.list('freeroam').map((x) => x.id).join(', ') + ')'); return null; }
		let out: any = null;
		const path = this.pathOf(e);
		loadSharedModel(path, (gltf: any) =>
		{
			out = rigReport(gltf.scene);
			out.model = path;
			out.clips = (gltf.animations || []).map((c: any) => c.name);
			console.log('[Realism] rig ' + id + ' (' + path + '): ' + out.count + ' / 22 joints matched (' + out.byName + ' by name), ' + (out.ok ? 'borrowed walk / run are retargeted' : 'TOO FEW: only its own clips are used'));
			const rows: any = {};
			for (const k in out.matched) rows[k] = out.matched[k];
			for (const k of out.missing) rows[k] = '(missing)';
			try { (console as any).table ? (console as any).table(rows) : console.log(rows); } catch (er) { console.log(rows); }
			if (out.unmatched.length) console.log('unmatched bones: ' + out.unmatched.join(', '));
			console.log('own clips: ' + (out.clips.length ? out.clips.join(', ') : '(none)'));
		}, () => console.log('[Realism] rigReport: could not load ' + path));
		return out;   // null while the file is still loading: the table prints when it arrives
	}

	private cloneFor(e: RosterEntry, gltf: any): CharModel
	{
		const scene: any = SkeletonUtils.clone(gltf.scene);
		const owned: any[] = [];
		if (e.dress)
		{
			let geom: any = null, skinned: any = null;
			scene.traverse((n: any) =>
			{
				if (!n.isMesh) return;
				if (n.geometry && typeof n.geometry.clone === 'function') { n.geometry = n.geometry.clone(); owned.push(n.geometry); }
				const src = n.material;
				if (src && typeof src.clone === 'function' && !Array.isArray(src))
				{
					const mat = src.clone();
					mat.vertexColors = (THREE as any).VertexColors !== undefined ? (THREE as any).VertexColors : true;
					if (n.isSkinnedMesh) mat.skinning = true;
					mat.needsUpdate = true;
					n.material = mat; owned.push(mat);
				}
				if (!geom && n.geometry) { geom = n.geometry; skinned = n; }
				if (n.geometry !== geom) dressGeometry(n.geometry, n, e);
			});
			dressGeometry(geom, skinned, e);
		}
		const rot = e.rotation;
		if (rot) scene.rotation.set(rot[0] * Math.PI / 180, rot[1] * Math.PI / 180, rot[2] * Math.PI / 180);
		const m: CharModel = { scene: scene, animations: gltf.animations || [], entry: e, owned: owned, dispose: () => disposeList(owned) };
		return m;
	}

	/** Puts entry `id` on the player now if its GLB is cached (else when it arrives). false = nothing to do / refused. */
	public applyNow(id: string): boolean
	{
		const ch = this.player();
		const e = this.entry(id);
		if (!e || !this.canSwap(ch)) return false;
		const tok = ++this.token;
		this.loadingId = id;
		let sync = true, applied = false;
		this.buildModel(id, (m) =>
		{
			if (tok !== this.token || this.player() !== ch) { m.dispose(); return; }
			this.loadingId = '';
			// a mission started while the file was loading: only the mission's own swap may land now
			if (!sync && this.world.realismStoryActive === true && id !== this.protagonist()) { m.dispose(); return; }
			if (!this.canSwap(ch)) { m.dispose(); this.stats.deferred++; return; }
			applied = this.wear(ch, m);
		}, () => { if (tok === this.token) { this.loadingId = ''; this.stats.failed++; this.failedId = id; } });
		sync = false;
		return applied || this.loadingId === id;
	}
	private failedId = '';

	private wear(ch: any, m: CharModel): boolean
	{
		const e = m.entry;
		const old = ch.modelContainer.children.length ? ch.modelContainer.children[0] : null;
		try { ch.replaceModel({ scene: m.scene, animations: m.animations }); }
		catch (err) { this.lastError = err; m.dispose(); console.warn('[Realism] characters: swap failed', err); return false; }
		// free the old model: our clones + the materials realism-multiplayer.js cloned for the skin tint
		this.stats.disposed += this.owned.length;
		disposeList(this.owned);
		if (old && old !== m.scene && typeof old.traverse === 'function')
		{
			old.traverse((n: any) =>
			{
				if (!n.isMesh || !n.__rrmpOwned || !n.material) return;
				const mats = Array.isArray(n.material) ? n.material : [n.material];
				for (const mt of mats) { try { mt.dispose(); this.stats.disposed++; } catch (er) { /* ignore */ } }
			});
		}
		this.owned = m.owned;
		this.stats.swaps++;
		const gender = e.source === 'player' ? this.identityGender() : e.gender;
		ch.realismGender = gender;
		ch.realismCharacterId = e.id;
		ch.__rrCharScene = m.scene;
		ch.__rrNoSkin = e.source !== 'player';   // realism-multiplayer.js keeps its skin tint off dressed / NPC models
		const ps: any = this.world.realismPlayerModelSettings && this.world.realismPlayerModelSettings[gender] || {};
		const refH = Number(ps.height) > 0 ? Number(ps.height) : 1.7;
		const h = e.heightM > 0 ? e.heightM : refH;
		const off = e.offset;
		const fit: any = { scene: m.scene, height: h, scale: e.sizeMul || 1, y: off ? off[1] : (ps.y || 0), seatedScale: ps.seatedScale, seatedY: ps.seatedY };
		ch.realismModelFit = fit;
		if (typeof ch.setModelFit === 'function') ch.setModelFit(fit);
		// camera target (capsule centre) follows the character's height
		ch.cameraHeightOffset = (h * (e.sizeMul || 1) - refH) * 0.55;
		return true;
	}

	/** StoryMode.startMission: the protagonist plays every mission (synchronous when his GLB is cached). */
	public beforeMission(): void
	{
		if (this.world.realismStoryMode !== true) return;
		const p = this.protagonist();
		if (this.wornId() !== p) this.applyNow(p);
	}

	/** StoryMode.finish: the saved choice comes back at the next poll. */
	public afterMission(): void { this.pollAcc = 1; }

	// ------------------------------------------------------------------ per frame (polled)

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		this.pollAcc += unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep;
		if (this.pollAcc < 0.25) return;
		this.pollAcc = 0;
		const w = this.world;
		if (w.realismStoryActive === true) return;
		const ui = w.realismUI;
		if (ui && ui.state === 'start') return;
		const ch = this.player();
		if (!ch || !ch.modelContainer) return;
		const want = this.currentId(this.activeMode());
		// someone else changed the model (e.g. the multiplayer gender option): that is the identity model
		const shown = ch.modelContainer.children.length ? ch.modelContainer.children[0] : null;
		if (ch.__rrCharScene && shown !== ch.__rrCharScene && typeof ch.realismCharacterId === 'string')
		{
			ch.realismCharacterId = PLAYER_ID; ch.__rrCharScene = shown; ch.__rrNoSkin = false; ch.realismModelFit = null; ch.cameraHeightOffset = 0;
			disposeList(this.owned);
		}
		if (this.wornId(ch) === want || this.loadingId === want || this.failedId === want) return;
		if (!this.canSwap(ch)) { this.stats.deferred++; return; }
		this.applyNow(want);
	}

	// ------------------------------------------------------------------ picker panel

	public isPickerOpen(): boolean { return !!this.pickerEl && this.pickerEl.style.display !== 'none'; }

	/** [XYZ] Alias of isPickerOpen() (branch Z's menus check isOpen()). */
	public isOpen(): boolean { return this.isPickerOpen(); }

	/** [XYZ] realism-multiplayer.js's own "Your Character" button (name / gender / skin), hidden in Z's legacy menu. */
	private identityBtn(): any
	{
		try
		{
			const b: any = typeof document !== 'undefined' && document.querySelector ? document.querySelector('[data-act="character"]') : null;
			return b && b.getAttribute && b.getAttribute('data-rrmp') !== null ? b : null;
		}
		catch (e) { return null; }
	}

	/** [XYZ] "Name & look": closes the picker and opens the multiplayer identity window. */
	public openIdentity(): boolean
	{
		const b = this.identityBtn();
		if (!b || b.disabled || typeof b.click !== 'function') return false;
		this.closePicker();
		b.click();
		return true;
	}

	public openPicker(mode: CharMode, onClose?: () => void): void
	{
		if (typeof document === 'undefined' || !document.createElement) { this.pickerMode = this.normMode(mode); this.pickerClose = onClose || null; return; }
		this.ensurePicker();
		this.pickerMode = this.normMode(mode);
		this.pickerClose = onClose || null;
		this.render();
		this.pickerEl.style.display = '';
		this.world.realismModalOpen = true;
		if (typeof this.world.realismSetUIBlocking === 'function') this.world.realismSetUIBlocking('characters', true);
		try { if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock(); } catch (e) { /* ignore */ }
		const items = this.list(this.pickerMode);
		this.focusIdx = Math.max(0, items.findIndex((x) => x.current));
		this.focusCard();
	}

	public closePicker(): void
	{
		if (this.pickerEl) this.pickerEl.style.display = 'none';
		this.world.realismModalOpen = false;
		if (typeof this.world.realismSetUIBlocking === 'function') this.world.realismSetUIBlocking('characters', false);
		const cb = this.pickerClose; this.pickerClose = null;
		if (cb) { try { cb(); } catch (e) { console.warn('[Realism] characters: onClose failed', e); } }
	}

	private ensurePicker(): void
	{
		if (this.pickerEl) return;
		const css = document.createElement('style');
		css.textContent =
			'.rrc-ov{position:fixed;inset:0;z-index:10050;background:rgba(4,6,10,0.86);display:flex;align-items:center;justify-content:center;font:14px/1.35 system-ui,sans-serif;color:#eef2f8}' +
			'.rrc-card{width:min(960px,94vw);max-height:90vh;display:flex;flex-direction:column;background:#11151d;border:1px solid #2a3140;border-radius:14px;box-shadow:0 20px 60px rgba(0,0,0,.6)}' +
			'.rrc-head{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid #232a37}' +
			'.rrc-head h2{margin:0;font-size:20px;letter-spacing:.5px;flex:1}' +
			'.rrc-mode{padding:3px 10px;border-radius:999px;background:#f1c40f;color:#111;font-weight:700;font-size:12px;text-transform:uppercase}' +
			'.rrc-note{padding:8px 18px;color:#aab4c4;font-size:13px}' +
			'.rrc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;padding:12px 18px 18px;overflow:auto;-webkit-overflow-scrolling:touch}' +
			'.rrc-c{position:relative;min-height:96px;padding:12px;border-radius:10px;border:2px solid #263042;background:#18202c;color:inherit;text-align:left;cursor:pointer;font:inherit;touch-action:manipulation}' +
			'.rrc-c:hover,.rrc-c:focus{border-color:#5d7cb0;outline:none}' +
			'.rrc-c.sel{border-color:#f1c40f;background:#2a2512}' +
			'.rrc-c.lock{opacity:.45;cursor:not-allowed;filter:grayscale(1)}' +
			'.rrc-sw{width:26px;height:26px;border-radius:50%;margin-bottom:8px;border:2px solid rgba(255,255,255,.25)}' +
			'.rrc-n{font-weight:700;font-size:15px}.rrc-r{color:#9aa6b8;font-size:12px;margin-top:2px}' +
			'.rrc-tag{position:absolute;top:8px;right:10px;font-size:12px;color:#f1c40f}' +
			'.rrc-btn{padding:8px 16px;border-radius:8px;border:0;background:#f1c40f;color:#111;font-weight:700;cursor:pointer;font:inherit}';
		document.head ? document.head.appendChild(css) : document.body.appendChild(css);
		const ov: any = document.createElement('div');
		ov.className = 'rrc-ov';
		ov.style.display = 'none';
		ov.innerHTML = '<div class="rrc-card" role="dialog" aria-label="Characters"><div class="rrc-head"><h2>Characters</h2><span class="rrc-mode"></span>' +
			'<button class="rrc-btn" data-act="identity" style="background:#2a3140;color:#eef2f8">Name &amp; look\u2026</button><button class="rrc-btn" data-act="done">Done</button></div><div class="rrc-note"></div><div class="rrc-grid" role="listbox"></div></div>';
		document.body.appendChild(ov);
		this.pickerEl = ov;
		this.gridEl = ov.querySelector('.rrc-grid');
		this.noteEl = ov.querySelector('.rrc-note');
		ov.querySelector('[data-act="done"]').addEventListener('click', (ev: any) => { ev.preventDefault(); this.closePicker(); });
		ov.querySelector('[data-act="identity"]').addEventListener('click', (ev: any) => { ev.preventDefault(); this.openIdentity(); });   // [XYZ]
		ov.addEventListener('click', (ev: any) => { if (ev.target === ov) this.closePicker(); });
		this.gridEl.addEventListener('click', (ev: any) =>
		{
			let t: any = ev.target;
			while (t && t !== this.gridEl && !(t.getAttribute && t.getAttribute('data-id'))) t = t.parentNode;
			if (!t || t === this.gridEl) return;
			ev.preventDefault();
			this.pick(t.getAttribute('data-id'));
		});
		this.keyFn = (ev: any) =>
		{
			if (!this.isPickerOpen()) return;
			const code = ev.code;
			const cols = Math.max(1, Math.floor((this.gridEl.clientWidth || 600) / 160));
			const n = this.gridEl.children.length;
			let handled = true;
			if (code === 'Escape') this.closePicker();
			else if (code === 'ArrowRight') this.focusIdx = Math.min(n - 1, this.focusIdx + 1);
			else if (code === 'ArrowLeft') this.focusIdx = Math.max(0, this.focusIdx - 1);
			else if (code === 'ArrowDown') this.focusIdx = Math.min(n - 1, this.focusIdx + cols);
			else if (code === 'ArrowUp') this.focusIdx = Math.max(0, this.focusIdx - cols);
			else if (code === 'Enter' || code === 'Space') { const c = this.gridEl.children[this.focusIdx]; if (c) this.pick(c.getAttribute('data-id')); }
			else handled = false;
			if (!handled) return;
			if (ev.preventDefault) ev.preventDefault();
			if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
			this.focusCard();
		};
		window.addEventListener('keydown', this.keyFn, true);
	}

	private focusCard(): void
	{
		const c = this.gridEl && this.gridEl.children[this.focusIdx];
		if (c && typeof c.focus === 'function') { try { c.focus(); } catch (e) { /* ignore */ } }
	}

	/** Picker click / Enter on a card. */
	public pick(id: string): boolean
	{
		const okSel = this.select(id, this.pickerMode);
		if (okSel) this.render();
		return okSel;
	}

	private render(): void
	{
		if (!this.gridEl) return;
		const mode = this.pickerMode;
		(this.pickerEl.querySelector('.rrc-mode') as any).textContent = MODES_LABEL[mode];
		let note = mode === 'story' ? 'Meet people in the story to unlock them.' : 'Every character is available.';
		if (mode === 'story' && this.world.realismStoryActive === true) note = 'You play ' + (this.entry(this.protagonist()) || { name: 'the protagonist' }).name + ' during missions: your choice applies when this mission ends.';
		else if (mode !== this.activeMode()) note += ' Your choice applies in ' + MODES_LABEL[mode] + '.';
		this.noteEl.textContent = note;
		const idb: any = this.pickerEl.querySelector('[data-act="identity"]');   // [XYZ] name / skin editor (Free Roam, Online)
		if (idb) idb.style.display = mode !== 'story' && this.identityBtn() ? '' : 'none';
		const items = this.list(mode);
		const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
		let html = '';
		for (const it of items)
		{
			const e = this.entry(it.id);
			const sw = it.unlocked && e && e.tint ? e.tint : (it.unlocked && e && e.shirt ? 'rgb(' + e.shirt.map((v) => Math.round(v * 255)).join(',') + ')' : '#3a4352');
			html += '<button class="rrc-c' + (it.current ? ' sel' : '') + (it.unlocked ? '' : ' lock') + '" data-id="' + esc(it.id) + '" role="option" aria-selected="' + it.current + '"' + (it.unlocked ? '' : ' aria-disabled="true"') + '>' +
				'<div class="rrc-sw" style="background:' + esc(sw) + '"></div><div class="rrc-n">' + esc(it.name) + '</div><div class="rrc-r">' + esc(it.role) + '</div>' +
				(it.current ? '<span class="rrc-tag">\u2714 Selected</span>' : (it.unlocked ? '' : '<span class="rrc-tag">\uD83D\uDD12</span>')) + '</button>';
		}
		this.gridEl.innerHTML = html;
	}
}

/** Called from installStoryMode: world.realismCharacters + its updatable. */
export function installCharacters(world: any, storyCfg: any): RealismCharacters
{
	try
	{
		const c = new RealismCharacters(world, storyCfg);
		if (typeof world.registerUpdatable === 'function') world.registerUpdatable(c);
		return c;
	}
	catch (e) { console.warn('[Realism] characters failed', e); return null; }
}
