/*
 * PauseMenu.ts  [Z]
 * -----------------
 * GTA IV-like pause menu (Esc), driven by RealismUI.openPause / resume / quitToTitle:
 * full-screen dark overlay, title + in-game clock / day / money top-right, a tab bar
 * (MAP, STORY or BRIEF, STATS, GAME, AUDIO, DISPLAY, GRAPHICS, CONTROLS), a left list and a right
 * detail panel, "Esc Back / Enter Select" hints at the bottom.
 *
 *  GAME      Resume, Characters, Restart Mission (story, mission running), Waypoint: next mission (story),
 *            New Game / Restart Story (story, confirm), buttons added with addPauseButton(), Quit to title.
 *            The list is a `.rr-menu` inside RealismUI.pauseEl with a [data-act="quit"] button, so StoryMode's own
 *            "Abort mission" / "Waypoint: next mission" buttons (ensureAbortButton) land in it unchanged.
 *  MAP       opens the existing full-screen map (world.realismMinimap.openBigMap).
 *  STORY     current mission title + objectives + the line on screen, else chapter progress (read-only, guarded).
 *  STATS     only what the game tracks: cash / bank, owned properties and cars, missions x / total, chapters,
 *            in-game day, time played this session.
 *  AUDIO / DISPLAY / GRAPHICS  the RealismUI settings categories, moved into the detail panel.
 *  CONTROLS  the context controls + menu keys (RealismUI.controlsHTML).
 * The clock / money refresh once a second while the menu is open only (setInterval, cleared on close).
 */

import { h, show, isShown, setCls, onClick, clear, FocusList, ConfirmBox, money } from './MenuKit';

export interface PauseTab { id: string; label: string; }

export interface PauseButtonEntry { el: any; visible: () => boolean; }

const GAME_DESC: { [act: string]: string } = {
	resume: 'Back to the game.',
	characters: 'Pick who you play as.',
	restartMission: 'Start the current mission again from its beginning.',
	storyWaypoint: 'Set the GPS to the next story mission.',
	zWaypoint: 'Set the GPS to the next story mission.',
	storyAbort: 'Leave the current mission. You can start it again from its marker.',
	newGame: 'Wipe your Story Mode progress and start again from mission 1.',
	quit: 'Back to the title screen. Your progress is saved as you play.',
};

function fmtDuration(sec: number): string
{
	const s = Math.max(0, Math.floor(sec));
	const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
	return (hh ? hh + 'h ' : '') + (hh || mm ? mm + 'm ' : '') + ss + 's';
}

function hhmm(hour: number): string
{
	const t = Math.floor(((hour % 24) + 24) % 24 * 60);
	const a = Math.floor(t / 60), b = t % 60;
	return (a < 10 ? '0' : '') + a + ':' + (b < 10 ? '0' : '') + b;
}

export class PauseMenu
{
	public el: any;
	public menu: any;                      // .rr-menu of the GAME tab (StoryMode injects into it)
	public tab: string = 'game';
	public tabs: PauseTab[] = [
		{ id: 'map', label: 'MAP' }, { id: 'brief', label: 'BRIEF' }, { id: 'stats', label: 'STATS' }, { id: 'game', label: 'GAME' },
		{ id: 'audio', label: 'AUDIO' }, { id: 'display', label: 'DISPLAY' }, { id: 'graphics', label: 'GRAPHICS' }, { id: 'controls', label: 'CONTROLS' },
	];
	public tabBtns: { [id: string]: any } = {};
	public confirm: ConfirmBox;
	public extra: PauseButtonEntry[] = [];
	public buttons: { [act: string]: any } = {};

	private ui: any;
	private clockEl: any; private dateEl: any; private moneyEl: any; private titleSub: any;
	private list: any; private detail: any;
	private items: any[] = [];             // left list entries of the active tab (non GAME)
	private focus: FocusList;
	private clockTimer: any = null;
	private gameSlot: any;
	private park: any;   // [XYZ]

	constructor(ui: any, pauseEl: any)
	{
		this.ui = ui;
		const el = pauseEl;
		this.el = el;
		el.className = 'rr-screen rr-pause rrz-screen rrz-pause';

		const head = h('div', 'rrz-phead');
		const title = h('div', 'rrz-ptitle');
		title.appendChild(h('span', '', 'REALISM '));
		title.appendChild(h('span', 'rrz-acc', 'ROLEPLAY'));
		this.titleSub = h('div', 'rrz-pdate', 'Paused');
		const left = h('div', '');
		left.appendChild(title);
		left.appendChild(this.titleSub);
		const info = h('div', 'rrz-pinfo');
		this.clockEl = h('div', 'rrz-pclock', '');
		this.dateEl = h('div', 'rrz-pdate', '');
		this.moneyEl = h('div', 'rrz-pmoney', '');
		info.appendChild(this.clockEl); info.appendChild(this.dateEl); info.appendChild(this.moneyEl);
		head.appendChild(left);
		head.appendChild(info);
		el.appendChild(head);

		const tabs = h('div', 'rrz-tabs');
		for (const t of this.tabs)
		{
			const b = h('button', 'rrz-tab', t.label);
			b.setAttribute('data-tab', t.id);
			onClick(b, () => this.setTab(t.id));
			tabs.appendChild(b);
			this.tabBtns[t.id] = b;
		}
		el.appendChild(tabs);

		const body = h('div', 'rrz-pbody');
		this.list = h('div', 'rrz-plist');
		this.detail = h('div', 'rrz-pdetail');
		body.appendChild(this.list);
		body.appendChild(this.detail);
		el.appendChild(body);

		// GAME list: kept alive (StoryMode and addPauseButton hold references into it)
		const slot = h('div', 'rrz-gameslot');
		const menu = h('div', 'rr-menu');
		slot.appendChild(menu);
		this.gameSlot = slot;
		this.menu = menu;
		// [XYZ] parked (hidden) inside the pause element while another tab shows, so StoryMode's ensureAbortButton
		// always finds pauseEl .rr-menu, even before the first open
		this.park = h('div', 'rrz-park');
		this.park.style.display = 'none';
		this.park.appendChild(slot);
		const add = (act: string, label: string, fn: () => void, danger?: boolean) =>
		{
			const b = h('button', 'rr-btn' + (danger ? ' rr-danger' : ''), label);
			b.setAttribute('data-act', act);
			onClick(b, () => fn());
			menu.appendChild(b);
			this.buttons[act] = b;
			return b;
		};
		add('resume', 'Resume', () => this.ui.resume());
		add('characters', 'Characters', () => this.ui.openCharacters(this.ui.characterMode()));
		add('restartMission', 'Restart Mission', () => this.restartMission());
		add('zWaypoint', 'Waypoint: next mission', () => this.waypoint());
		add('newGame', 'New Game / Restart Story', () => this.askNewGame());
		add('quit', 'Quit to title', () => this.ui.quitToTitle(), true);

		const hints = h('div', 'rrz-phints');
		const hint = (k: string, t: string) => { const s = h('span', ''); s.appendChild(h('b', '', k)); s.appendChild(h('span', '', t)); hints.appendChild(s); };
		hint('\u2190\u2192', 'Tabs');
		hint('Enter', 'Select');
		hint('Esc', 'Back');
		el.appendChild(hints);
		el.appendChild(this.park);   // [XYZ]

		this.confirm = new ConfirmBox(el);
		this.focus = new FocusList(() => this.tab === 'game' ? Array.prototype.slice.call(this.menu.children || []) : this.items, (cur) => this.describe(cur));
	}

	// ------------------------------------------------------------------ story helpers (all guarded)

	private story(): any { return this.ui.world.realismStory || null; }
	private storyMode(): boolean { return !!this.ui.world.realismStoryMode; }

	private restartMission(): void
	{
		const st = this.story();
		this.ui.resume();
		if (st && typeof st.restartMission === 'function') st.restartMission();
	}

	private waypoint(): void
	{
		const st = this.story();
		this.ui.resume();
		if (st && typeof st.waypointToNext === 'function') st.waypointToNext();
	}

	private askNewGame(): void
	{
		this.confirm.open('Restart the story from mission 1? Your Story Mode progress will be lost.', 'New Game', () =>
		{
			const st = this.story();
			if (!st) return;
			this.ui.resume();   // inside the click: the pointer lock comes back
			if (typeof st.newGame === 'function') st.newGame();
			else if (typeof st.restartStory === 'function') st.restartStory();
			else if (typeof st.resetProgress === 'function') st.resetProgress();
		});
	}

	// ------------------------------------------------------------------ API

	/** Branch Y (and others): an extra GAME tab entry, shown when visibleFn() is true (checked on open). */
	public addButton(label: string, onClick_: () => void, visibleFn?: () => boolean): any
	{
		const b = h('button', 'rr-btn', label);
		b.setAttribute('data-act', 'extra');
		b.setAttribute('data-extra', label);
		onClick(b, () => { try { onClick_(); } catch (e) { console.warn('[Realism] pause button failed', label, e); } });
		const quit = this.buttons.quit;
		this.menu.insertBefore(b, quit);
		this.extra.push({ el: b, visible: typeof visibleFn === 'function' ? visibleFn : () => true });
		if (this.isOpen) this.refreshGame();
		return b;
	}

	public get isOpen(): boolean { return isShown(this.el); }

	public open(tab?: string): void
	{
		show(this.el, true);
		this.confirm.close();
		this.tabBtns.brief.textContent = this.storyMode() ? 'STORY' : 'BRIEF';
		this.titleSub.textContent = this.storyMode() ? 'Story Mode \u00B7 Paused' : (this.ui.isOnline() ? 'Online \u00B7 Paused' : 'Free Roam \u00B7 Paused');
		this.setTab(tab || 'game');
		this.refreshClock();
		if (!this.clockTimer) this.clockTimer = setInterval(() => this.refreshClock(), 1000);
	}

	public close(): void
	{
		if (this.clockTimer) { clearInterval(this.clockTimer); this.clockTimer = null; }
		this.confirm.close();
		this.ui.unmountCategories();
		show(this.el, false);
	}

	public refreshClock(): void
	{
		const w = this.ui.world;
		const dn = w.realismDayNight || this.ui.dayNight;
		this.clockEl.textContent = dn && typeof dn.hour === 'number' ? hhmm(dn.hour) : '';
		const eco = w.realismEconomy;
		const day = eco && typeof eco.gameDay === 'number' ? eco.gameDay : 0;
		this.dateEl.textContent = day ? 'Day ' + day : '';
		if (eco && typeof eco.getCash === 'function') this.moneyEl.textContent = money(eco.getCash()) + '  \u00B7  Bank ' + money(eco.getBank());
		else this.moneyEl.textContent = '';
	}

	public setTab(id: string): void
	{
		if (!this.tabBtns[id]) id = 'game';
		this.tab = id;
		for (const k in this.tabBtns) if (this.tabBtns.hasOwnProperty(k)) setCls(this.tabBtns[k], 'rrz-on', k === id);
		this.ui.unmountCategories();
		if (this.gameSlot.parentNode === this.list) this.park.appendChild(this.gameSlot);   // [XYZ] keep it in the DOM
		clear(this.list);
		clear(this.detail);
		this.items = [];
		switch (id)
		{
			case 'game': this.list.appendChild(this.gameSlot); this.refreshGame(); break;
			case 'map': this.renderMap(); break;
			case 'brief': this.renderBrief(); break;
			case 'stats': this.renderStats(); break;
			case 'audio': this.renderCats([['audio', 'Audio & mouse']]); break;
			case 'display': this.renderCats([['display', 'Display']]); break;
			case 'graphics': this.renderCats([['graphics', 'Graphics'], ['view', 'View distance'], ['world', 'World'], ['content', 'Content']]); break;
			case 'controls': this.renderCats([['controls', 'Controls'], ['touchpad', 'Touch & controller']]); break;   // [AF]
		}
		this.focus.reset();
	}

	public nextTab(d: number): void
	{
		let i = 0;
		for (let k = 0; k < this.tabs.length; k++) if (this.tabs[k].id === this.tab) i = k;
		this.setTab(this.tabs[((i + d) % this.tabs.length + this.tabs.length) % this.tabs.length].id);
	}

	/** Shows / hides the GAME entries for the current mode. */
	public refreshGame(): void
	{
		const st = this.story(), story = this.storyMode() && !!st;
		const b = this.buttons;
		const rc = this.ui.world.realismCharacters;
		show(b.characters, !!((rc && typeof rc.openPicker === 'function') || this.ui.legacyAct('character')));
		show(b.restartMission, story && !!st.current && typeof st.restartMission === 'function');
		// StoryMode's own "Waypoint: next mission" button wins when it is there
		const own = this.menu.querySelector ? this.menu.querySelector('[data-act="storyWaypoint"]') : null;
		show(b.zWaypoint, story && !own && !st.current && typeof st.waypointToNext === 'function');
		show(b.newGame, story && (typeof st.newGame === 'function' || typeof st.restartStory === 'function' || typeof st.resetProgress === 'function'));
		for (const x of this.extra) { let v = true; try { v = !!x.visible(); } catch (e) { v = false; } show(x.el, v); }
	}

	// ------------------------------------------------------------------ tabs

	private item(label: string, fn: () => void, desc?: () => void): any
	{
		const b = h('button', 'rrz-item', label);
		onClick(b, () => { this.focus.focusEl(b); fn(); });
		(b as any).rrzDesc = desc || null;
		this.list.appendChild(b);
		this.items.push(b);
		return b;
	}

	private describe(cur: any): void
	{
		if (this.tab === 'game')
		{
			clear(this.detail);
			const act = cur.getAttribute ? cur.getAttribute('data-act') : '';
			this.detail.appendChild(h('div', 'rrz-dh', cur.textContent || ''));
			const d = act === 'extra' ? '' : (GAME_DESC[act] || '');
			if (d) this.detail.appendChild(h('div', 'rrz-dp', d));
			return;
		}
		if (cur && cur.rrzDesc) cur.rrzDesc();
	}

	private renderMap(): void
	{
		const mm = this.ui.world.realismMinimap;
		const ok = !!(mm && typeof mm.openBigMap === 'function');
		const b = this.item('Open map', () => { if (!ok) return; this.ui.resume(); mm.openBigMap(true); }, () =>
		{
			clear(this.detail);
			this.detail.appendChild(h('div', 'rrz-dh', 'San Verano County'));
			this.detail.appendChild(h('div', 'rrz-dp', ok ? 'Opens the full-screen map. Click a place to set a waypoint. M or Esc closes it.' : 'The map is not available.'));
		});
		b.setAttribute('data-act', 'map');
		b.disabled = !ok;
		if (!ok) { this.describeNow(b); }
	}

	private describeNow(b: any): void { if (b && b.rrzDesc) b.rrzDesc(); }

	private renderBrief(): void
	{
		const st = this.story();
		const w = this.ui.world;
		const story = !!(st && w.realismStoryMode);
		const b = this.item(story ? (st.current ? 'Current mission' : 'Progress') : 'Story', () => { /* read only */ }, () =>
		{
			clear(this.detail);
			if (story && st.current)
			{
				const m = st.current;
				this.detail.appendChild(h('div', 'rrz-dmuted', 'Chapter ' + (m.chapter || '?') + (m.chapterTitle ? ': ' + m.chapterTitle : '')));
				this.detail.appendChild(h('div', 'rrz-dh', String(m.title || m.id || 'Mission')));
				const objs: any[] = Array.isArray(st.objectives) ? st.objectives : [];
				if (objs.length)
				{
					this.detail.appendChild(h('div', 'rrz-dmuted', 'Objectives'));
					for (const o of objs) this.detail.appendChild(h('div', 'rrz-obj' + (o && o.done ? ' rrz-done' : ''), String(o && o.text || '') + (o && o.optional ? ' (optional)' : '')));
				}
				const d = st.director && st.director.ui ? st.director.ui.dialogue : null;
				if (d && d.text) this.detail.appendChild(h('div', 'rrz-quote', (d.name ? d.name + ': ' : '') + d.text));
				return;
			}
			this.detail.appendChild(h('div', 'rrz-dh', story ? 'Story Mode' : 'Free Roam'));
			if (st)
			{
				const s = st.saveData || {};
				const done = s.completed ? s.completed.length : 0;
				const total = typeof st.missions === 'function' ? st.missions().length : 0;
				this.detail.appendChild(h('div', 'rrz-dp', 'Missions completed: ' + done + (total ? ' / ' + total : '')));
				if (s.chapter) this.detail.appendChild(h('div', 'rrz-dp', 'Chapter ' + s.chapter));
				const nx = typeof st.next === 'function' ? st.next() : null;
				if (nx) this.detail.appendChild(h('div', 'rrz-dp', 'Next mission: ' + nx.title));
				if (!story) this.detail.appendChild(h('div', 'rrz-dmuted', 'Choose Story Mode on the title screen to play the story.'));
			}
			else this.detail.appendChild(h('div', 'rrz-dmuted', 'Story Mode is not available.'));
		});
		b.setAttribute('data-act', 'brief');
	}

	/** Only stats the game really tracks. */
	public statsList(): string[][]
	{
		const w = this.ui.world, out: string[][] = [];
		const eco = w.realismEconomy;
		if (eco && typeof eco.getCash === 'function') { out.push(['Cash', money(eco.getCash())]); out.push(['Bank', money(eco.getBank())]); }
		if (eco && typeof eco.gameDay === 'number') out.push(['In-game day', String(eco.gameDay)]);
		const props = w.realismProperties;
		if (props && typeof props.ownedList === 'function') { try { out.push(['Properties owned', String(props.ownedList().length)]); } catch (e) { /* ignore */ } }
		const veh = w.realismNPCs && w.realismNPCs.vehicles;
		if (veh && veh.stats && typeof veh.stats.ownedCars === 'number') out.push(['Cars owned', String(veh.stats.ownedCars)]);
		const st = w.realismStory;
		if (st && st.saveData)
		{
			const total = typeof st.missions === 'function' ? st.missions().length : 0;
			const done = st.saveData.completed ? st.saveData.completed.length : 0;
			out.push(['Story missions', done + (total ? ' / ' + total : '')]);
			if (st.saveData.chaptersDone) out.push(['Chapters completed', String(st.saveData.chaptersDone.length)]);
		}
		out.push(['Time played (this session)', fmtDuration(this.ui.playSeconds || 0)]);
		return out;
	}

	private renderStats(): void
	{
		const b = this.item('Statistics', () => { /* read only */ }, () =>
		{
			clear(this.detail);
			this.detail.appendChild(h('div', 'rrz-dh', 'Statistics'));
			for (const r of this.statsList())
			{
				const row = h('div', 'rrz-stat');
				row.appendChild(h('span', '', r[0]));
				row.appendChild(h('b', '', r[1]));
				this.detail.appendChild(row);
			}
		});
		b.setAttribute('data-act', 'stats');
	}

	private renderCats(cats: string[][]): void
	{
		for (const c of cats)
		{
			const id = c[0];
			const b = this.item(c[1], () => { /* shown on focus */ }, () => { clear(this.detail); this.ui.mountCategory(id, this.detail); });
			b.setAttribute('data-cat', id);
		}
	}

	// ------------------------------------------------------------------ keys

	public key(e: any): boolean
	{
		const code = e.code;
		if (this.confirm.isOpen) return this.confirm.key(code);
		const t: any = e.target;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && code !== 'Escape' && code !== 'Enter') return false;
		if (code === 'ArrowLeft' || code === 'KeyQ' || code === 'PageUp') { this.nextTab(-1); return true; }
		if (code === 'ArrowRight' || code === 'KeyE' || code === 'PageDown') { this.nextTab(1); return true; }
		if (code === 'ArrowUp') { this.focus.move(-1); return true; }
		if (code === 'ArrowDown') { this.focus.move(1); return true; }
		if (code === 'Enter' || code === 'NumpadEnter') { this.focus.activate(); return true; }
		return false;
	}
}
