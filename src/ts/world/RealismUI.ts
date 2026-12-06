/*
 * RealismUI.ts
 * ------------
 * Start / home screen, pause menu, Settings (shared by both), Controls help and the shared
 * UI flags other systems use.
 *
 *  - [Z] The GTA-style title flow (src/ts/ui/TitleScreen.ts) shows as soon as the page opens: boot logo,
 *    "press Enter", loading (real progress), display setup (first run), main menu (Story Mode, Free Roam,
 *    Online, Settings, Characters). The world is paused behind it (time scale 0) and not drawn.
 *  - [Z] Esc (or losing pointer lock while playing) opens the GTA IV-like pause menu (src/ts/ui/PauseMenu.ts):
 *    tabs MAP / STORY / STATS / GAME / AUDIO / DISPLAY / GRAPHICS / CONTROLS. Play / Resume grab the mouse again.
 *  - [Z] A hidden legacy `.rr-start .rr-menu` (Play / Settings / Controls) stays in the DOM: realism-multiplayer.js
 *    injects its Online / Character buttons there and StoryMode.ts its Story Mode button; the new main menu
 *    proxies them (no duplicates on screen).
 *  - [Z] addPauseButton(label, onClick, visibleFn) adds an entry to the pause menu's GAME tab.
 *  - Settings apply live through RealismPerformance / RealismDayNight and are saved to
 *    localStorage (RealismSettingsStore), re-applied on the next load.
 *  - P opens the phone (RealismPhone).
 *
 * Shared flags on the world (other developers rely on these, keep them):
 *   (world as any).realismPaused: boolean       start screen or pause menu open (time scale is 0 then)
 *   (world as any).realismUIBlocking: boolean   any UI owner is open: ignore gameplay input
 *   (world as any).realismSetUIBlocking(owner: string, on: boolean)
 *        adds / removes an owner; realismUIBlocking = at least one owner. Built-in owners:
 *        'startScreen', 'pauseMenu', 'settings', 'phone'. (The weapon wheel uses 'weaponWheel'.)
 *   (world as any).realismVolume: number        master volume 0..1
 *   (world as any).realismNPCDensity: number    NPC density 0..2 (also pushed to realismNPCs.setDensity)
 */

import { IUpdatable } from '../interfaces/IUpdatable';
import { UIManager } from '../core/UIManager';
import { RealismCtx } from './RealismContext';
import { RealismDayNight } from './RealismDayNight';
import { RealismPhone } from './RealismPhone';
import { SavedSettings, readSaved, writeSaved, clearSaved } from './RealismSettingsStore';
import { getMature } from './RealismMature';   // [N] Mature content (18+) gate
import { detectPreset } from './RealismConfig';
import { injectMenuStyles } from '../ui/MenuStyles';
import { TitleScreen } from '../ui/TitleScreen';
import { PauseMenu } from '../ui/PauseMenu';
import { h, clear, readDisplay, writeDisplay, clampText } from '../ui/MenuKit';
import { ensureRealismInput } from '../ui/RealismInput';   // [AF] touch controls + gamepad
import { CONTROLS_HELP } from '../ui/RealismInputCore';

type UIState = 'start' | 'playing' | 'paused';

interface Row { refresh: () => void; }

const STATIC_CONTROLS = [
	{ keys: ['W', 'A', 'S', 'D'], desc: 'Move' },
	{ keys: ['Shift'], desc: 'Sprint' },
	{ keys: ['Space'], desc: 'Jump' },
	{ keys: ['E'], desc: 'Use / interact' },
	{ keys: ['F', 'or', 'G'], desc: 'Enter vehicle (driver / passenger)' },
	{ keys: ['Mouse'], desc: 'Look around' },
	{ keys: ['Shift', '+', 'C'], desc: 'Free camera' },
	{ keys: ['Shift', '+', 'R'], desc: 'Respawn' },
];
const MENU_CONTROLS = [
	{ keys: ['P'], desc: 'Phone (open / close)' },
	{ keys: ['Esc'], desc: 'Pause menu' },
];

function now(): number { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }

function esc(s: any): string
{
	return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);
}

export function controlsHTML(list: any[]): string
{
	let html = '';
	for (const row of list || [])
	{
		html += '<div class="rr-ctrl-row">';
		for (const key of row.keys || [])
		{
			if (key === '+' || key === 'and' || key === 'or' || key === '&') html += '<span class="rr-ctrl-join">' + esc(key) + '</span>';
			else html += '<span class="rr-key">' + esc(key) + '</span>';
		}
		html += '<span class="rr-ctrl-desc">' + esc(row.desc) + '</span></div>';
	}
	return html;
}

export class RealismUI implements IUpdatable
{
	public updateOrder: number = 1;
	public state: UIState = 'start';
	public world: any;
	public ctx: RealismCtx = null;
	public dayNight: RealismDayNight = null;
	public phone: RealismPhone = null;
	public saved: SavedSettings;

	private owners: { [owner: string]: boolean } = {};
	public loaded = false;
	private loadingManager: any = null;
	private prevTimeScale = 1;
	private contextControls: any[] = [];
	private expectUnlockUntil = 0;
	private pauseOpenedAt = 0;
	private played = false;
	private settingsFrom: string = null;
	private controlsFrom: string = null;
	private rows: Row[] = [];
	private saveTimer: any = null;
	private treeCapacity = 0;
	private uiAcc = 0;

	private root: HTMLElement = null;
	private startEl: HTMLElement = null;
	public pauseEl: HTMLElement = null;
	private settingsEl: HTMLElement = null;
	private settingsBody: HTMLElement = null;
	private playBtn: HTMLElement = null;
	private settingsBtn: HTMLElement = null;
	// [Z] new menus
	public title: TitleScreen = null;
	public pauseMenu: PauseMenu = null;
	/** Hidden `.rr-start .rr-menu`: realism-multiplayer.js / StoryMode.ts inject their start buttons here. */
	public legacyMenu: HTMLElement = null;
	/** Seconds played this session (real time, only while playing). Shown in the pause menu's STATS. */
	public playSeconds = 0;
	/** Branch Y's character picker is open (opened from a menu, until its onClose). */
	public pickerOpen = false;
	/** [XYZ] StoryMode (branch Y) adds no Characters / Restart Mission / New Game pause buttons: the GAME tab has them. */
	public ownsStoryButtons = true;
	private cats: { id: string; label: string; el: HTMLElement }[] = [];
	private controlsBody: HTMLElement = null;
	private brightnessBase = 0.55;

	constructor(world: any)
	{
		this.world = world;
		this.saved = readSaved();
		world.realismUI = this;
		world.realismPaused = true;
		world.realismUIBlocking = false;
		world.realismSetUIBlocking = (owner: string, on: boolean) => this.setBlocking(owner, on);
		world.realismVolume = typeof this.saved.volume === 'number' ? Math.max(0, Math.min(1, this.saved.volume)) : 0.8;
		world.realismNPCDensity = typeof this.saved.npcDensity === 'number' ? Math.max(0, Math.min(2, this.saved.npcDensity)) : 1;
		world.realismSkipRender = true;   // nothing to draw behind the opaque start screen

		try
		{
			const pc: any = typeof window !== 'undefined' && (window as any).REALISM_CONFIG ? (window as any).REALISM_CONFIG.performance : null;
			if (pc && typeof pc.brightness === 'number' && pc.brightness > 0) this.brightnessBase = pc.brightness;
		}
		catch (e) { /* no config */ }
		try { injectMenuStyles(); this.buildDOM(); this.applyTextScale(clampText(Number(readDisplay().textScale) || 1)); }
		catch (e) { console.warn('[Realism] UI could not be built', e); }

		this.setBlocking('startScreen', true);
		this.refreshFlags();
		try { world.setTimeScale(0); } catch (e) { /* params not ready */ }

		try
		{
			window.addEventListener('keydown', (e: KeyboardEvent) => this.onKeyDown(e), true);
			document.addEventListener('pointerlockchange', () => this.onPointerLockChange(), false);
			document.addEventListener('visibilitychange', () =>
			{
				if ((document as any).hidden && this.state === 'playing') this.openPause();
			}, false);
		}
		catch (e) { /* headless */ }

		try { UIManager.setDevPanelVisible(this.saved.devPanel === true); } catch (e) { /* no dat.GUI */ }
		world.registerUpdatable(this);
		// [AF] touch controls (phones / tablets) and gamepads: up before the title screen so both work in the menus
		try { ensureRealismInput(world); } catch (e) { console.warn('[Realism] touch / gamepad input unavailable', e); }
	}

	// ------------------------------------------------------------------ flags

	public setBlocking(owner: string, on: boolean): void
	{
		const was = !!this.world.realismUIBlocking;
		if (on) this.owners[owner] = true;
		else delete this.owners[owner];
		const blocking = Object.keys(this.owners).length > 0;
		this.world.realismUIBlocking = blocking;
		if (blocking && !was && this.world.inputManager && this.world.inputManager.releaseAll) this.world.inputManager.releaseAll();
	}

	public isBlockedBy(owner: string): boolean { return !!this.owners[owner]; }

	/** True when an owner other than these is blocking (e.g. the weapon wheel). */
	public blockedByOthers(except: string[]): boolean
	{
		for (const k in this.owners) if (this.owners.hasOwnProperty(k) && except.indexOf(k) < 0) return true;
		return false;
	}

	private refreshFlags(): void
	{
		this.world.realismPaused = this.state !== 'playing';
	}

	// ------------------------------------------------------------------ hook from the world builder

	/** Called once the county is built (RealismWorldBuilder). Starts day / night and the phone,
	 *  applies the saved settings and takes over the loading-finished callback (no welcome popup). */
	public attach(ctx: RealismCtx, loadingManager: any): void
	{
		this.ctx = ctx;
		this.loadingManager = loadingManager;
		const w = this.world;
		if (loadingManager)
		{
			loadingManager.onFinishedCallback = () =>
			{
				try { w.update(1, 1); } catch (e) { console.warn('[Realism] first update failed', e); }
				w.setTimeScale(0);
				this.onLoaded();
			};
		}
		this.dayNight = new RealismDayNight(ctx);
		w.registerUpdatable(this.dayNight);

		// saved settings not handled by the config merge
		const sens = this.saved.mouseSensitivity;
		if (typeof sens === 'number' && w.cameraOperator)
		{
			w.params.Mouse_Sensitivity = sens;
			w.cameraOperator.setSensitivity(sens, sens * 0.8);
		}
		const lod = w.realismTreeLOD;
		this.treeCapacity = lod ? Math.max(1, (lod as any).nearCount || 1) : 0;
		this.applyNPCDensity(w.realismNPCDensity);

		try { this.phone = new RealismPhone(this, ctx); }
		catch (e) { console.warn('[Realism] Phone could not be built', e); }
		try { this.buildSettings(); } catch (e) { console.warn('[Realism] Settings could not be built', e); }
		if (this.settingsBtn) this.settingsBtn.removeAttribute('disabled');
	}

	private onLoaded(): void
	{
		this.loaded = true;
		if (this.playBtn)
		{
			this.playBtn.removeAttribute('disabled');
			this.playBtn.textContent = this.played ? 'Continue' : 'Play';
		}
		// draw a few frames hidden behind the start screen so shaders compile before Play
		this.world.realismSkipRender = false;
		setTimeout(() => { if (this.state === 'start') this.world.realismSkipRender = true; }, 600);
	}

	/** A scenario relaunch (Shift+R respawn, dev panel) finished loading: no welcome popup,
	 *  carry on playing (or stay paused if a menu is open). Set up by World.launchScenario. */
	public onScenarioLoaded(): void
	{
		try { this.world.update(1, 1); } catch (e) { /* ignore */ }
		if (this.state === 'playing') this.world.setTimeScale(this.prevTimeScale > 0 ? this.prevTimeScale : 1);
		else this.world.setTimeScale(0);
	}

	/** Polls the loading progress and keeps the phone clock ticking. */
	public update(timeStep: number, unscaledTimeStep: number): void
	{
		if (this.state === 'playing') this.playSeconds += unscaledTimeStep || 0;
		this.uiAcc += unscaledTimeStep || 0;
		if (this.uiAcc < 0.25) return;
		const dt = this.uiAcc;
		this.uiAcc = 0;
		// [Z] title screen: loading progress, tips, main menu buttons (Online state). Never while playing.
		if (this.state === 'start' && this.title && this.title.visible) this.title.tick(dt);
		if (this.phone) this.phone.tick();
	}

	/** [Z] Real world loading progress 0..1: 1 only once the loading manager finished (onLoaded). */
	public loadProgress(): number
	{
		if (this.loaded) return 1;
		if (!this.loadingManager) return 0.05;   // the county is being generated (one synchronous step)
		const list: any[] = this.loadingManager.loadingTracker || [];
		let f = 0;
		if (list.length > 0) { for (const e of list) f += e.progress || 0; f /= list.length; }
		return Math.min(0.99, 0.3 + 0.69 * f);
	}

	// ------------------------------------------------------------------ Sketchbook controls list

	/** World.updateControls lands here: the list is shown in Controls, not on the HUD. */
	public setContextControls(list: any[]): void
	{
		this.contextControls = list || [];
		if (this.controlsBody && (this.controlsBody as any).parentNode) this.renderControls();
	}

	// ------------------------------------------------------------------ states

	public play(): void
	{
		if (!this.loaded || this.state !== 'start') return;
		this.played = true;
		this.closeSubpages();
		if (this.title) this.title.hide();
		else this.show(this.startEl, false);
		this.setBlocking('startScreen', false);
		this.state = 'playing';
		this.refreshFlags();
		this.world.realismSkipRender = false;
		this.world.setTimeScale(this.prevTimeScale > 0 ? this.prevTimeScale : 1);
		this.requestLock();
	}

	public openPause(): void
	{
		if (this.state !== 'playing') return;
		if (this.phone && this.phone.isOpen) this.phone.close(false);
		this.state = 'paused';
		this.refreshFlags();
		this.pauseOpenedAt = now();
		this.prevTimeScale = this.world.timeScaleTarget > 0 ? this.world.timeScaleTarget : 1;
		this.world.setTimeScale(0);
		this.setBlocking('pauseMenu', true);
		if (this.pauseMenu) this.pauseMenu.open('game');
		else this.show(this.pauseEl, true);
		this.exitLock();
	}

	public resume(): void
	{
		if (this.state !== 'paused') return;
		this.closeSubpages();
		if (this.pauseMenu) this.pauseMenu.close();
		else this.show(this.pauseEl, false);
		this.setBlocking('pauseMenu', false);
		this.state = 'playing';
		this.refreshFlags();
		this.world.setTimeScale(this.prevTimeScale > 0 ? this.prevTimeScale : 1);
		this.requestLock();
	}

	/** Back to the title's main menu (Story Mode / Free Roam / Online ...). */
	public quitToTitle(): void
	{
		if (this.state !== 'paused') return;
		this.closeSubpages();
		if (this.pauseMenu) this.pauseMenu.close();
		else this.show(this.pauseEl, false);
		this.setBlocking('pauseMenu', false);
		this.state = 'start';
		this.refreshFlags();
		this.setBlocking('startScreen', true);
		if (this.playBtn) this.playBtn.textContent = 'Continue';
		if (this.title) this.title.showTitle();
		else this.show(this.startEl, true);
		this.world.realismSkipRender = true;
		this.exitLock();
	}

	/** Settings from the phone: pause the game and open the pause menu's GRAPHICS tab. */
	public openSettingsFromPhone(): void
	{
		if (this.state === 'playing') this.openPause();
		if (this.state === 'paused') this.openSettings('pause');
	}

	/** 'start': the title's settings window. 'pause': the pause menu's GRAPHICS tab. */
	public openSettings(from: string, cat?: string): void
	{
		if (!this.hasSettings()) return;
		this.settingsFrom = from;
		this.refreshSettings();
		if (from !== 'start' && this.state === 'paused' && this.pauseMenu) { this.pauseMenu.setTab(cat || 'graphics'); return; }
		if (!this.title) return;
		this.title.openSettings(cat);
		this.setBlocking('settings', true);
	}

	public closeSettings(): void
	{
		if (!this.title || !this.title.settingsOpen) return;
		this.title.closeSettings();
		this.unmountCategories();
		this.setBlocking('settings', false);
		this.flushSave();
		this.settingsFrom = null;
	}

	public openControls(from: string): void
	{
		this.controlsFrom = from;
		if (from !== 'start' && this.state === 'paused' && this.pauseMenu) { this.pauseMenu.setTab('controls'); return; }
		if (!this.title) return;
		this.title.openSettings('controls');
		this.setBlocking('settings', true);
	}

	public closeControls(): void { this.closeSettings(); this.controlsFrom = null; }

	private closeSubpages(): void
	{
		if (this.title && this.title.settingsOpen) { this.title.closeSettings(); this.flushSave(); }
		this.unmountCategories();
		this.setBlocking('settings', false);
		this.settingsFrom = null;
		this.controlsFrom = null;
	}

	// ------------------------------------------------------------------ [Z] menu helpers (title + pause)

	/** Branch Y's API: an extra entry in the pause menu's GAME tab, visible when visibleFn() (checked on open). */
	public addPauseButton(label: string, onClick: () => void, visibleFn?: () => boolean): HTMLElement
	{
		return this.pauseMenu ? this.pauseMenu.addButton(label, onClick, visibleFn) : null;
	}

	/** A button realism-multiplayer.js put into the hidden legacy start menu ('online' / 'character'). */
	public legacyAct(act: string): any
	{
		const m: any = this.legacyMenu;
		return m && m.querySelector ? m.querySelector('[data-act="' + act + '"]') : null;
	}

	/** In an online multiplayer session (realism-multiplayer.js). */
	public isOnline(): boolean
	{
		try { const mp: any = typeof window !== 'undefined' ? (window as any).RRMP : null; return !!(mp && mp.session && mp.session.connected); }
		catch (e) { return false; }
	}

	public characterMode(): string { return this.isOnline() ? 'online' : (this.world.realismStoryMode ? 'story' : 'freeroam'); }

	/** Characters: branch Y's picker (z-index 10050, above the menus), else the multiplayer Character modal. */
	public openCharacters(mode: string): void
	{
		const rc = this.world.realismCharacters;
		if (rc && typeof rc.openPicker === 'function')
		{
			this.pickerOpen = true;
			try { rc.openPicker(mode, () => { this.pickerOpen = false; }); }
			catch (e) { this.pickerOpen = false; console.warn('[Realism] character picker failed', e); }
			return;
		}
		const b = this.legacyAct('character');
		if (b && !b.disabled && typeof b.click === 'function') { b.click(); return; }
		if (this.title) this.title.toast.show('Characters are not available');
	}

	public hasSettings(): boolean { return !!this.ctx && this.cats.length > 0; }

	public settingsCategories(): { id: string; label: string }[] { return this.cats.map((c) => ({ id: c.id, label: c.label })); }

	/** Moves one settings category into `parent` (title window content / pause detail panel). */
	public mountCategory(id: string, parent: any): void
	{
		const c = this.cats.filter((x) => x.id === id)[0];
		if (!c || !parent) return;
		clear(parent);
		if (id === 'controls') this.renderControls();
		this.refreshSettings();
		parent.appendChild(c.el);
	}

	public unmountCategories(): void
	{
		for (const c of this.cats) { const p: any = (c.el as any).parentNode; if (p && typeof p.removeChild === 'function') p.removeChild(c.el); }
	}

	/** Display brightness in % of realism-config.js's performance.brightness (same value as the Graphics setting before). */
	public brightnessPct(): number
	{
		const cur = this.ctx ? Number((this.ctx.cfg as any).performance.brightness) : Number(this.saved.brightness);
		const v = isFinite(cur) && cur > 0 ? cur : this.brightnessBase;
		return Math.round(v / this.brightnessBase * 100);
	}

	/** Scene brightness (material colour, set once: no per-frame cost). */
	public setBrightnessPct(pct: number): void
	{
		if (!isFinite(pct)) return;
		const v = Math.max(0.1, Math.min(1.5, this.brightnessBase * pct / 100));
		const perf = this.world.realismPerformance;
		if (perf && typeof perf.setBrightness === 'function') { try { perf.setBrightness(v); } catch (e) { /* not built yet */ } }
		else if (this.ctx) (this.ctx.cfg as any).performance.brightness = v;
		this.saved.brightness = v;
		this.scheduleSave();
	}

	public applyTextScale(t: number): void
	{
		const st: any = this.root ? this.root.style : null;
		if (st && typeof st.setProperty === 'function') st.setProperty('--rrz-text', String(t));
	}

	/** Menu text size 0.8..1.5 (localStorage 'realism.display.v1'). */
	public setTextScale(t: number): void
	{
		const v = clampText(t);
		this.applyTextScale(v);
		const d = readDisplay();
		d.textScale = v;
		writeDisplay(d);
	}

	public saveSettingsNow(): void { this.flushSave(); }

	// ------------------------------------------------------------------ pointer lock / keys

	public requestLock(): void
	{
		try
		{
			const canvas: any = this.world.renderer ? this.world.renderer.domElement : null;
			if (canvas && this.world.params.Pointer_Lock && canvas.requestPointerLock) canvas.requestPointerLock();
		}
		catch (e) { /* the next click on the game grabs the mouse */ }
	}

	public exitLock(): void
	{
		try
		{
			if (document.pointerLockElement)
			{
				this.expectUnlockUntil = now() + 1000;
				document.exitPointerLock();
			}
		}
		catch (e) { /* headless */ }
	}

	private onPointerLockChange(): void
	{
		if (document.pointerLockElement) return;
		// the browser released the mouse (Esc) while playing: pause, unless we released it ourselves
		// (phone) or another UI owner (e.g. the weapon wheel) did
		if (this.state !== 'playing' || now() < this.expectUnlockUntil) return;
		if (this.world.realismUIBlocking) return;
		this.openPause();
	}

	private onKeyDown(e: KeyboardEvent): void
	{
		const t: any = e.target;
		if (t && (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text'))) return;
		const consume = () => { e.preventDefault(); e.stopPropagation(); };
		if ((this.world as any).realismModalOpen === true) return;   // [Y] a modal above the menus (Characters picker) owns the keys
		if (this.state !== 'playing')
		{
			// [Z] title / pause menus. Branch Y's picker, the multiplayer modals etc. keep their own keys.
			if (this.pickerOpen)
			{
				const rc = this.world.realismCharacters;
				const open = rc && typeof rc.isOpen === 'function' ? rc.isOpen() : (rc && typeof rc.isPickerOpen === 'function' ? rc.isPickerOpen() : true);
				if (!open) this.pickerOpen = false;
			}
			if (this.pickerOpen || this.blockedByOthers(['startScreen', 'pauseMenu', 'settings'])) return;
			if (e.code === 'Escape')
			{
				consume();
				if (this.state === 'paused')
				{
					if (now() - this.pauseOpenedAt < 350) return;   // the same Esc that released the mouse
					if (this.pauseMenu && this.pauseMenu.confirm.isOpen) { this.pauseMenu.confirm.close(); return; }
					this.resume();
					return;
				}
				if (this.title) this.title.key(e);
				return;
			}
			const used = this.state === 'paused' ? !!(this.pauseMenu && this.pauseMenu.key(e)) : !!(this.title && this.title.key(e));
			if (used) consume();
			return;
		}
		if (e.code === 'Escape')
		{
			consume();
			if (now() - this.pauseOpenedAt < 350) return;
			if (this.phone && this.phone.isOpen) this.phone.close(true);
			else if (!this.blockedByOthers([])) this.openPause();
			return;
		}
		if (e.code === 'KeyP' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey)
		{
			if (!this.phone || this.blockedByOthers(['phone'])) return;
			consume();
			this.phone.toggle();
			return;
		}
		if (this.phone && this.phone.isOpen && this.phone.handleKey(e)) consume();
	}

	// ------------------------------------------------------------------ DOM

	private show(el: HTMLElement, on: boolean): void
	{
		if (el) el.style.display = on ? '' : 'none';
	}

	private buildDOM(): void
	{
		const root = document.createElement('div');
		root.id = 'rr-ui';
		this.root = root;

		// [Z] Hidden legacy start menu, FIRST in #rr-ui: realism-multiplayer.js looks up the first `.rr-menu` and
		// injects Online / Character there, StoryMode.ts injects Story Mode into `.rr-start .rr-menu`. The new main
		// menu proxies those buttons, so nothing shows twice.
		const legacy = document.createElement('div');
		legacy.className = 'rr-screen rr-start rrz-legacy';
		legacy.style.display = 'none';
		legacy.setAttribute('aria-hidden', 'true');
		const lmenu = h('div', 'rr-menu');
		const lb = (act: string, text: string) => { const b = h('button', 'rr-btn', text); b.setAttribute('data-act', act); lmenu.appendChild(b); return b; };
		this.playBtn = lb('play', 'Loading...');
		this.playBtn.setAttribute('disabled', '');
		this.settingsBtn = lb('settings', 'Settings');
		this.settingsBtn.setAttribute('disabled', '');
		const lc = lb('controls', 'Controls');
		legacy.appendChild(lmenu);
		root.appendChild(legacy);
		this.legacyMenu = lmenu;
		const on = (b: any, fn: () => void) => { if (b) b.addEventListener('click', (ev: Event) => { if (ev && ev.preventDefault) ev.preventDefault(); fn(); }); };
		on(this.playBtn, () => this.play());
		on(this.settingsBtn, () => this.openSettings('start'));
		on(lc, () => this.openControls('start'));

		// [Z] title flow + settings window
		this.title = new TitleScreen(this, root);
		this.startEl = this.title.el;
		this.settingsEl = this.title.settingsEl;

		// [Z] pause menu (pauseEl keeps class rr-pause and a .rr-menu with [data-act="quit"] for StoryMode)
		const pause = document.createElement('div');
		pause.style.display = 'none';
		root.appendChild(pause);
		this.pauseEl = pause;
		this.pauseMenu = new PauseMenu(this, pause);

		document.body.appendChild(root);
	}

	private renderControls(): void
	{
		const body: any = this.controlsBody;
		if (!body) return;
		const ctx = this.contextControls && this.contextControls.length ? this.contextControls : STATIC_CONTROLS;
		let extra = '';
		// [AF] controller / touch layouts (shown when a controller is connected / on a touch device)
		const inp = this.world.realismInput;
		if (inp && (inp.padConnected || inp.mode === 'gamepad'))
			extra += '<h3 class="rr-section">Controller (Xbox / PlayStation)</h3>' + controlsHTML(CONTROLS_HELP.map((r) => ({ keys: [r[2]], desc: r[0] + '   (PlayStation: ' + r[3] + ')' })));
		if (inp && typeof inp.touchAllowed === 'function' && inp.touchAllowed())
			extra += '<h3 class="rr-section">Touch</h3>' + controlsHTML(CONTROLS_HELP.map((r) => ({ keys: [r[4]], desc: r[0] })));
		body.innerHTML =
			'<h3 class="rr-section">On foot / current vehicle</h3>' + controlsHTML(ctx) +
			'<h3 class="rr-section">Menus</h3>' + controlsHTML(MENU_CONTROLS) + extra;
	}

	// ------------------------------------------------------------------ settings

	/** [Z] Starts a settings category (a sidebar entry in the title's settings window, a list entry in the pause tabs). */
	private category(id: string, label: string): HTMLElement
	{
		const el: HTMLElement = h('div', 'rrz-catbody');
		el.setAttribute('data-cat', id);
		this.cats.push({ id: id, label: label, el: el });
		this.settingsBody = el;
		return el;
	}

	private section(title: string): void
	{
		const h = document.createElement('h3');
		h.className = 'rr-section';
		h.textContent = title;
		this.settingsBody.appendChild(h);
	}

	private rowEl(label: string): { row: HTMLElement, value: HTMLElement }
	{
		const row = document.createElement('div');
		row.className = 'rr-row';
		const l = document.createElement('label');
		l.className = 'rr-label';
		l.textContent = label;
		const v = document.createElement('span');
		v.className = 'rr-value';
		row.appendChild(l);
		row.appendChild(v);
		this.settingsBody.appendChild(row);
		return { row: row, value: v };
	}

	private slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt?: (v: number) => string): void
	{
		const r = this.rowEl(label);
		const input: any = document.createElement('input');
		input.type = 'range';
		input.min = String(min); input.max = String(max); input.step = String(step);
		input.className = 'rr-range';
		r.row.insertBefore(input, r.value);
		const show = (v: number) => { r.value.textContent = fmt ? fmt(v) : String(Math.round(v * 100) / 100); };
		input.addEventListener('input', () =>
		{
			const v = parseFloat(input.value);
			if (isNaN(v)) return;
			show(v);
			set(v);
			this.scheduleSave();
		});
		this.rows.push({ refresh: () => { const v = get(); input.value = String(v); show(v); } });
	}

	private toggle(label: string, get: () => boolean, set: (v: boolean) => void): void
	{
		const r = this.rowEl(label);
		const input: any = document.createElement('input');
		input.type = 'checkbox';
		input.className = 'rr-check';
		r.row.insertBefore(input, r.value);
		input.addEventListener('change', () => { set(!!input.checked); this.scheduleSave(); this.refreshSettings(); });
		this.rows.push({ refresh: () => { input.checked = !!get(); } });
	}

	private select(label: string, options: string[][], get: () => string, set: (v: string) => void): void
	{
		const r = this.rowEl(label);
		const sel: any = document.createElement('select');
		sel.className = 'rr-select';
		for (const o of options)
		{
			const opt: any = document.createElement('option');
			opt.value = o[0];
			opt.textContent = o[1];
			sel.appendChild(opt);
		}
		r.row.insertBefore(sel, r.value);
		sel.addEventListener('change', () => { set(sel.value); this.scheduleSave(); this.refreshSettings(); });
		this.rows.push({ refresh: () => { sel.value = get(); } });
	}

	private button(label: string, text: string, fn: (b: HTMLElement) => void): void
	{
		const r = this.rowEl(label);
		const b = document.createElement('button');
		b.className = 'rr-btn rr-small';
		b.textContent = text;
		b.addEventListener('click', (ev: Event) => { ev.preventDefault(); fn(b); });
		r.row.insertBefore(b, r.value);
	}

	public refreshSettings(): void
	{
		for (const r of this.rows) { try { r.refresh(); } catch (e) { /* headless */ } }
	}

	private perfValue(key: string): any
	{
		const perf = this.world.realismPerformance;
		return perf ? (perf.getBase() as any)[key] : undefined;
	}

	private setPerf(key: string, v: any): void
	{
		const perf = this.world.realismPerformance;
		if (!perf) return;
		const o: any = {};
		o[key] = v;
		perf.setValues(o);
		if (!this.saved.perf) this.saved.perf = {};
		this.saved.perf[key] = v;
	}

	private applyNPCDensity(v: number): void
	{
		this.world.realismNPCDensity = v;
		const npcs = this.world.realismNPCs;
		if (npcs && typeof npcs.setDensity === 'function')
		{
			try { npcs.setDensity(v); } catch (e) { console.warn('[Realism] realismNPCs.setDensity failed', e); }
		}
	}

	private buildSettings(): void
	{
		if (typeof document === 'undefined' || !document.createElement) return;
		const w = this.world, cfg: any = this.ctx.cfg, sv = this.saved;
		const perf = () => w.realismPerformance;
		const disp = (): any => (w as any).realismDisplay;   // [v80]
		const m = (v: number) => Math.round(v) + ' m';
		this.rows = [];
		this.unmountCategories();
		this.cats = [];

		// [Z] Display: brightness (the scene brightness, in % of realism-config.js) + menu text size
		this.category('display', 'Display');
		this.section('Display');
		this.slider('Brightness', 20, 200, 5, () => this.brightnessPct(), (v) => this.setBrightnessPct(v), (v) => Math.round(v) + '%');
		// [v80] live vibrance / lighting look (CSS filter on the canvas: no shader recompile)
		this.slider('Vibrance', 0, 2, 0.05, () => disp() ? disp().settings.vibrance : 1.2, (v) => { if (disp()) disp().set('vibrance', v); }, (v) => Math.round(v * 100) + '%');
		this.select('Lighting look', [['normal', 'Normal'], ['vibrant', 'Vibrant'], ['warm', 'Warm'], ['cool', 'Cool']], () => disp() ? disp().settings.look : 'vibrant', (v) => { if (disp()) disp().set('look', v); });
		this.slider('Text size', 0.8, 1.5, 0.1, () => clampText(Number(readDisplay().textScale) || 1), (v) => this.setTextScale(v), (v) => clampText(v).toFixed(1) + 'x');

		this.category('graphics', 'Graphics');
		this.section('Graphics');
		const auto = detectPreset();
		this.select('Quality preset', [['auto', 'Auto (' + auto + ')'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']],
			() => cfg.performance.preset || 'auto',
			(v) => { if (perf()) perf().setPreset(v); sv.preset = v; sv.perf = {}; if (disp()) disp().applyAll(); this.refreshSettings(); });
		this.toggle('Auto-adjust to hold target FPS', () => cfg.performance.adaptive !== false, (v) => { if (perf()) perf().setAdaptive(v); sv.adaptive = v; });
		this.slider('Target FPS', 20, 60, 5, () => cfg.performance.targetFps || 30, (v) => { if (perf()) perf().setTargetFps(v); sv.targetFps = v; }, (v) => v + ' fps');
		// [v80] FPS cap, resolution, clarity, auto pixel adjustment, shadows quality, reflections, vibrance (RealismDisplayPlus)
		const ds = (): any => disp() ? disp().settings : {};
		const dset = (k: string, v: any) => { if (disp()) disp().set(k, v); };
		this.select('FPS cap', [['30', '30 fps'], ['45', '45 fps'], ['60', '60 fps'], ['0', 'Unlimited']], () => String(ds().fpsCap === undefined ? 60 : ds().fpsCap), (v) => dset('fpsCap', parseInt(v, 10) || 0));
		this.slider('Resolution scale', 0.5, 1, 0.05, () => ds().renderScale || 1, (v) => dset('renderScale', v), (v) => Math.round(v * 100) + '%');
		this.toggle('Auto pixel adjustment (dynamic resolution)', () => ds().autoRes !== false, (v) => dset('autoRes', v));
		this.slider('Auto pixel adjustment: lowest', 0.4, 1, 0.05, () => ds().minScale || 0.6, (v) => dset('minScale', v), (v) => Math.round(v * 100) + '%');
		this.slider('Clarity', 0, 1, 0.05, () => ds().clarity !== undefined ? ds().clarity : 0.35, (v) => dset('clarity', v), (v) => Math.round(v * 100) + '%');
		this.slider('Pixel ratio (base, before scale)', 0.5, 2, 0.05, () => this.perfValue('pixelRatio'), (v) => this.setPerf('pixelRatio', v), (v) => v.toFixed(2) + 'x');
		this.select('Shadow quality', [['preset', 'From preset'], ['off', 'Off'], ['low', 'Low (512)'], ['medium', 'Medium (1024)'], ['high', 'High (2048)']],
			() => ds().shadowQuality || 'preset', (v) => { dset('shadowQuality', v); if (v === 'preset' && perf()) { perf().setPreset(cfg.performance.preset || 'auto'); if (sv.perf) perf().setValues(sv.perf); } this.refreshSettings(); });
		this.toggle('Reflections (environment map, High / Ultra)', () => ds().reflections !== false, (v) => dset('reflections', v));
		this.toggle('Realtime shadows', () => !!this.perfValue('shadows'), (v) => this.setPerf('shadows', v));
		this.toggle('Baked shadows (next load)', () => !!this.perfValue('bakedShadows'), (v) => this.setPerf('bakedShadows', v));
		this.toggle('Anti-aliasing (FXAA)', () => !!this.perfValue('fxaa'), (v) => this.setPerf('fxaa', v));
		this.toggle('Simple water (faster)', () => this.perfValue('water') === 'simple', (v) => this.setPerf('water', v ? 'simple' : 'shader'));
		this.slider('Point lights', 0, 16, 1, () => this.perfValue('pointLights'), (v) => this.setPerf('pointLights', v));
		this.toggle('Show FPS', () => cfg.performance.showFps !== false, (v) => { if (perf()) perf().setShowFps(v); sv.showFps = v; });

		this.category('view', 'View distance');
		this.section('View distance / LOD');
		this.slider('View distance', 250, 1000, 25, () => this.perfValue('viewDistance'), (v) => this.setPerf('viewDistance', v), m);
		this.slider('Building distance', 100, 1000, 25, () => this.perfValue('buildingDistance'), (v) => this.setPerf('buildingDistance', v), m);
		this.slider('Tree distance', 80, 1000, 20, () => this.perfValue('treeDistance'), (v) => this.setPerf('treeDistance', v), m);
		this.slider('Detail distance (props)', 30, 400, 10, () => this.perfValue('detailDistance'), (v) => this.setPerf('detailDistance', v), m);
		this.toggle('Interiors', () => !!this.perfValue('interiors'), (v) => this.setPerf('interiors', v));
		this.slider('Interior distance', 10, 80, 2, () => this.perfValue('interiorDistance'), (v) => this.setPerf('interiorDistance', v), m);
		// [AB] ez-tree procedural trees (realism-config.js graphics.proceduralTrees sets the start value)
		const pt = (): any => (this.world as any).realismTrees;
		if (pt()) this.toggle('Procedural trees (ez-tree)', () => !!pt() && pt().active, (v) => { if (pt()) { if (v) pt().enable(); else pt().disable(); } });
		this.slider('Detailed tree models nearby', 0, 40, 1, () => cfg.vegetation.nearModels, (v) => this.setTreeLOD(v, undefined));
		this.slider('Detailed tree distance', 20, 300, 10, () => cfg.vegetation.nearDistance, (v) => this.setTreeLOD(undefined, v), m);

		this.category('world', 'World');
		this.section('World');
		this.slider('NPC density', 0, 2, 0.1, () => w.realismNPCDensity, (v) => { this.applyNPCDensity(v); sv.npcDensity = v; }, (v) => Math.round(v * 100) + '%');
		const dn = () => this.dayNight;
		const dnSaved = () => (sv.dayNight || (sv.dayNight = {}));
		this.toggle('Day / night cycle', () => dn() ? dn().settings.enabled : true, (v) => { if (dn()) dn().setEnabled(v); dnSaved().enabled = v; });
		this.slider('Day length', 2, 120, 1, () => dn() ? dn().settings.cycleMinutes : 24, (v) => { if (dn()) dn().setCycleMinutes(v); dnSaved().cycleMinutes = v; }, (v) => v + ' min');
		this.slider('Time of day', 0, 23.75, 0.25, () => dn() ? Math.round(dn().hour * 4) / 4 % 24 : 12, (v) => { if (dn()) dn().setHour(v); dnSaved().hour = v; }, (v) => RealismDayNight.format(v));
		// [AC] stylised sky (live) and the colour grade (baked into the shaders: next load)
		const gSaved = () => ((sv as any).graphics || ((sv as any).graphics = {}));
		this.toggle('Stylised sky & clouds', () => dn() ? dn().sky.stylisedSky : true, (v) => { if (dn()) dn().setStylisedSky(v); gSaved().stylisedSky = v; });

		this.category('audio', 'Audio & mouse');
		this.section('Audio & controls');
		this.slider('Master volume', 0, 1, 0.05, () => w.realismVolume, (v) => { w.realismVolume = v; sv.volume = v; }, (v) => Math.round(v * 100) + '%');
		this.slider('Mouse sensitivity', 0.05, 1, 0.05, () => w.params.Mouse_Sensitivity, (v) =>
		{
			w.params.Mouse_Sensitivity = v;
			if (w.cameraOperator) w.cameraOperator.setSensitivity(v, v * 0.8);
			sv.mouseSensitivity = v;
		});
		this.toggle('Developer panel (top right)', () => sv.devPanel === true, (v) => { sv.devPanel = v; UIManager.setDevPanelVisible(v); });
		// [N] Mature content (18+): off by default, asks once for an 18+ confirm, kept in localStorage 'realism.mature.v1'
		this.category('content', 'Content');
		this.section('Content');
		const mature = getMature(w, cfg.mature);
		this.toggle('Mature content (18+)', () => mature.enabled, (v) => { mature.request(v, () => this.refreshSettings()); });
		let armed = false;
		this.button('All settings', 'Reset to defaults', (b) =>
		{
			if (!armed) { armed = true; b.textContent = 'Click again to reset + reload'; return; }
			clearSaved();
			try { if ((w as any).realismDisplay) (w as any).realismDisplay.reset(); } catch (e) { /* ignore */ }
			try { window.location.reload(); } catch (e) { /* headless */ }
		});
		// [AF] touch controls + controller (RealismInput.ts; saved in localStorage 'realism.controls.v1')
		const inp = (): any => w.realismInput;
		if (inp())
		{
			const ts = (): any => inp().settings, gs = (): any => inp().settings.gamepad;
			this.category('touchpad', 'Touch & controller');
			this.section('Touch controls (phones / tablets)');
			this.select('Show touch controls', [['auto', 'Auto (touch screens)'], ['on', 'Always'], ['off', 'Never']], () => ts().touch, (v) => inp().set('touch', v));
			this.slider('Button size', 0.7, 1.6, 0.05, () => ts().buttonSize, (v) => inp().set('buttonSize', v), (v) => Math.round(v * 100) + '%');
			this.slider('Button opacity', 0.15, 1, 0.05, () => ts().opacity, (v) => inp().set('opacity', v), (v) => Math.round(v * 100) + '%');
			this.slider('Look sensitivity (touch)', 0.2, 3, 0.1, () => ts().lookSensitivity, (v) => inp().set('lookSensitivity', v), (v) => v.toFixed(1) + 'x');
			this.toggle('Left-handed (swap sides)', () => !!ts().leftHanded, (v) => inp().set('leftHanded', v));
			this.select('Steering', [['stick', 'Left stick'], ['buttons', 'Left / right buttons']], () => ts().steering, (v) => inp().set('steering', v));
			this.section('Controller (Xbox / PlayStation)');
			this.toggle('Use a controller', () => !!gs().enabled, (v) => inp().set('enabled', v, true));
			this.slider('Look sensitivity (controller)', 0.2, 3, 0.1, () => gs().lookSensitivity, (v) => inp().set('lookSensitivity', v, true), (v) => v.toFixed(1) + 'x');
			this.toggle('Invert look up / down', () => !!gs().invertY, (v) => inp().set('invertY', v, true));
			this.slider('Stick dead zone', 0.05, 0.4, 0.01, () => gs().deadZone, (v) => inp().set('deadZone', v, true), (v) => Math.round(v * 100) + '%');
			this.toggle('Vibration', () => !!gs().vibration, (v) => inp().set('vibration', v, true));
			this.select('Button prompts', [['auto', 'Auto'], ['xbox', 'Xbox (A B X Y)'], ['playstation', 'PlayStation (\u2715 \u25CB \u25A1 \u25B3)']], () => gs().prompts, (v) => inp().set('prompts', v, true));
		}
		// [Z] Controls (rendered when shown: the context list changes with the vehicle)
		this.controlsBody = this.category('controls', 'Controls');
		this.settingsBody = null;
		this.refreshSettings();
	}

	/** Detailed tree models: fewer works live; more than at load needs a reload (the pools are sized at load). */
	private setTreeLOD(count?: number, dist?: number): void
	{
		const cfg: any = this.ctx.cfg;
		if (count !== undefined) { cfg.vegetation.nearModels = count; this.saved.treeNearModels = count; }
		if (dist !== undefined) { cfg.vegetation.nearDistance = dist; this.saved.treeNearDistance = dist; }
		const lod: any = this.world.realismTreeLOD;
		if (!lod) return;
		const n = cfg.vegetation.nearModels;
		lod.nearCount = Math.max(1, Math.min(n, this.treeCapacity));
		lod.nearDist = n <= 0 ? 0 : cfg.vegetation.nearDistance;
		lod.acc = 1;
	}

	private scheduleSave(): void
	{
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => this.flushSave(), 400);
	}

	private flushSave(): void
	{
		if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
		writeSaved(this.saved);
	}
}

/** RealismWorldBuilder hook: one call once the county is built. */
export function attachRealismUI(world: any, ctx: RealismCtx, loadingManager: any): void
{
	const ui: RealismUI = world.realismUI;
	if (ui) ui.attach(ctx, loadingManager);
}
