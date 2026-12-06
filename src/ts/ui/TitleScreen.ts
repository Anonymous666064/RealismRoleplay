/*
 * TitleScreen.ts  [Z]
 * -------------------
 * GTA-style start flow that replaced the old `.rr-start` card (RealismUI.ts drives it):
 *
 *   boot (logo ~2 s, config ui.logoUrl / ui.bootSeconds, skipped on repeat visits this session)
 *   -> press ("Enter / click to start", 18+ line)
 *   -> loading (REAL progress: RealismUI.loadProgress(), never 100% before the world is loaded; rotating tips)
 *   -> display setup (brightness + text size, first time only: localStorage 'realism.display.v1')
 *   -> main menu: Story Mode | Free Roam | Online | Settings | Characters
 *
 * Main menu:
 *   Story Mode  world.realismStory.choose() inside the click (pointer lock needs the gesture). With a save
 *               (realismStory.hasSave()) a small "Continue / New Game" choice opens first; New Game asks to
 *               confirm, then realismStory.newGame().
 *   Free Roam   RealismUI.play()
 *   Online      clicks realism-multiplayer.js's own [data-act="online"] button, which it still injects into the
 *               hidden legacy `.rr-start .rr-menu` (RealismUI.legacyMenu); enabled exactly when that one is.
 *   Settings    the settings window (all RealismUI settings categories + Display + Controls)
 *   Characters  world.realismCharacters.openPicker('freeroam') (branch Y), else the multiplayer Character
 *               modal ([data-act="character"] in the legacy menu).
 * Keys: arrows move, Enter selects, Esc goes back. Nothing here runs per frame: RealismUI.update calls
 * tick() four times a second while the title is up, and never while you play.
 */

import { h, show, isShown, setCls, onClick, FocusList, ConfirmBox, Toast, readDisplay, writeDisplay, clampText } from './MenuKit';

export type TitlePhase = 'boot' | 'press' | 'loading' | 'config' | 'main';

export const LOADING_TIPS = [
	'Compiling world shaders...',
	'Checking save game data...',
	'Initializing the game engine...',
	'Loading San Verano County geometry...',
	'Allocating memory for San Verano...',
	'Streaming Ocean Drive assets...',
	'Populating the NPC traffic network...',
	'Calibrating neon signage systems...',
	'Loading radio stations...',
	'Synchronizing weather cycles...',
	'Preparing character animations...',
	'Mounting save data...',
	'Final integrity check...',
];

export const DISCLAIMER = 'May contain flashing lights, loud audio, fast movement, strong language, and mature themes. ' +
	'Rated M for Mature 18+. Fictional content: any resemblance to real persons or events is coincidental.';

const BOOT_SESSION_KEY = 'realism.boot.v1';

function uiCfg(): any
{
	try { const c: any = typeof window !== 'undefined' ? (window as any).REALISM_CONFIG : null; return c && c.ui && typeof c.ui === 'object' ? c.ui : {}; }
	catch (e) { return {}; }
}

function session(): any
{
	try { const w: any = typeof window !== 'undefined' ? window : null; const s = w && w.sessionStorage; return s && typeof s.getItem === 'function' ? s : null; }
	catch (e) { return null; }
}

export class TitleScreen
{
	public phase: TitlePhase = 'boot';
	public el: any;
	public settingsEl: any;
	public confirm: ConfirmBox;
	public toast: Toast;
	public buttons: { [act: string]: any } = {};
	public cfg: any;

	private ui: any;
	private boot: any; private press: any; private loading: any; private config: any; private main: any; private sub: any;
	private pctText: any; private barFill: any; private tipEl: any;
	private tips: string[];
	private tipIdx = 0; private tipAcc = 0;
	private loadedAt = -1;
	private bootTimer: any = null;
	private mainList: FocusList; private subList: FocusList; private configList: FocusList; private catList: FocusList;
	private subBtns: any[] = [];
	private brightIn: any = null; private brightVal: any = null; private textIn: any = null; private textVal: any = null; private applyBtn: any = null;
	private side: any = null; private content: any = null;
	private catBtns: any[] = [];
	public settingsCat: string = '';
	public pickerOpen = false;

	constructor(ui: any, root: any)
	{
		this.ui = ui;
		this.cfg = uiCfg();
		const tips = this.cfg.loadingTips;
		this.tips = Array.isArray(tips) && tips.length ? tips.map(String) : LOADING_TIPS;

		const el = h('div', 'rrz-screen rrz-title');
		this.el = el;
		this.buildBoot();
		this.buildPress();
		this.buildLoading();
		this.buildConfig();
		this.buildMain();
		this.confirm = new ConfirmBox(el);
		this.toast = new Toast(el);
		root.appendChild(el);
		this.buildSettings(root);

		const skip = this.cfg.skipBootRepeat !== false && !!(session() && session().getItem(BOOT_SESSION_KEY));
		if (skip) this.setPhase('press');
		else
		{
			this.setPhase('boot');
			const sec = Number(this.cfg.bootSeconds);
			const ms = Math.max(0, isFinite(sec) ? sec * 1000 : 2000);
			this.bootTimer = setTimeout(() => { this.bootTimer = null; if (this.phase === 'boot') this.endBoot(); }, ms);
		}
	}

	// ------------------------------------------------------------------ build

	private logo(parent: any): void
	{
		const logo = h('div', 'rrz-logo');
		const url = String(this.cfg.logoUrl || '');
		if (url) { const img = h('img', 'rrz-logo-img'); img.src = url; img.alt = 'Realism Roleplay'; logo.appendChild(img); }
		logo.appendChild(h('span', 'rrz-small', 'Realism Roleplay'));
		logo.appendChild(h('span', 'rrz-big', 'I'));
		logo.appendChild(h('span', 'rrz-sub', 'San Verano County'));
		parent.appendChild(logo);
	}

	private backdrop(parent: any, menu: boolean): any
	{
		const bg = h('div', 'rrz-bg rrz-ken' + (menu ? ' rrz-bg-menu' : ''));
		if (!menu) { bg.appendChild(h('div', 'rrz-sun')); bg.appendChild(h('div', 'rrz-skyline')); }
		parent.appendChild(bg);
		return bg;
	}

	private buildBoot(): void
	{
		const b = h('div', 'rrz-fill rrz-boot');
		const url = String(this.cfg.logoUrl || '');
		if (url) { const img = h('img', 'rrz-boot-img'); img.src = url; img.alt = 'Realism Roleplay'; b.appendChild(img); }
		else b.appendChild(h('div', 'rrz-boot-logo', 'REALISM ROLEPLAY'));
		b.appendChild(h('div', 'rrz-boot-sub', 'San Verano County'));
		onClick(b, () => this.endBoot());
		this.el.appendChild(b);
		this.boot = b;
	}

	private buildPress(): void
	{
		const p = h('div', 'rrz-fill rrz-press');
		this.backdrop(p, false);
		p.appendChild(h('div', 'rrz-corner', 'SAN VERANO COUNTY'));
		this.logo(p);
		const prompt = h('div', 'rrz-prompt');
		prompt.appendChild(h('span', 'rrz-key', 'ENTER \u21B5'));
		prompt.appendChild(h('span', '', 'or click to start'));
		p.appendChild(prompt);
		p.appendChild(h('div', 'rrz-disclaimer', DISCLAIMER));
		onClick(p, () => this.startLoading());
		this.el.appendChild(p);
		this.press = p;
	}

	private buildLoading(): void
	{
		const l = h('div', 'rrz-fill rrz-loading');
		this.backdrop(l, false);
		l.appendChild(h('div', 'rrz-load-tl', 'REALISM ROLEPLAY'));
		const tr = h('div', 'rrz-load-tr');
		tr.appendChild(h('div', '', 'SAN VERANO COUNTY'));
		tr.appendChild(h('div', '', 'BUILDING THE WORLD'));
		l.appendChild(tr);
		const bottom = h('div', 'rrz-load-bottom');
		const row = h('div', 'rrz-load-row');
		const pct = h('div', 'rrz-pct');
		this.pctText = h('span', '', '0');
		pct.appendChild(this.pctText);
		pct.appendChild(h('span', 'rrz-pct-sign', '%'));
		const bar = h('div', 'rrz-bar');
		this.barFill = h('div', 'rrz-bar-fill');
		bar.appendChild(this.barFill);
		row.appendChild(pct);
		row.appendChild(bar);
		bottom.appendChild(row);
		this.tipEl = h('div', 'rrz-tip', this.tips[0]);
		bottom.appendChild(this.tipEl);
		l.appendChild(bottom);
		this.el.appendChild(l);
		this.loading = l;
	}

	private buildConfig(): void
	{
		const c = h('div', 'rrz-fill rrz-config');
		this.backdrop(c, false);
		const panel = h('div', 'rrz-panel');
		panel.appendChild(h('div', 'rrz-h', 'DISPLAY SETUP'));
		panel.appendChild(h('div', 'rrz-hsub', 'Set up your screen before you enter San Verano'));
		const b = this.sliderGroup(panel, 'Brightness', 'Dark', 'Bright');
		this.brightIn = b.input; this.brightVal = b.value;
		b.input.min = '20'; b.input.max = '200'; b.input.step = '5';
		b.input.addEventListener('input', () => this.onBright(parseFloat(b.input.value)));
		const t = this.sliderGroup(panel, 'Text size', 'Small', 'Large');
		this.textIn = t.input; this.textVal = t.value;
		t.input.min = '0.8'; t.input.max = '1.5'; t.input.step = '0.1';
		t.input.addEventListener('input', () => this.onText(parseFloat(t.input.value)));
		const apply = h('button', 'rrz-apply', 'APPLY & CONTINUE');
		apply.setAttribute('data-act', 'applyDisplay');
		onClick(apply, () => this.applyDisplay());
		panel.appendChild(apply);
		this.applyBtn = apply;
		c.appendChild(panel);
		this.el.appendChild(c);
		this.config = c;
		this.configList = new FocusList(() => [this.brightIn, this.textIn, this.applyBtn]);
	}

	private sliderGroup(parent: any, label: string, lo: string, hi: string): { input: any, value: any }
	{
		const g = h('div', 'rrz-set');
		const lab = h('div', 'rrz-set-label');
		lab.appendChild(h('span', '', label));
		const value = h('span', 'rrz-set-val', '');
		lab.appendChild(value);
		const row = h('div', 'rrz-slider-row');
		row.appendChild(h('span', '', lo));
		const input = h('input', '');
		input.type = 'range';
		row.appendChild(input);
		row.appendChild(h('span', '', hi));
		g.appendChild(lab);
		g.appendChild(row);
		parent.appendChild(g);
		return { input: input, value: value };
	}

	private buildMain(): void
	{
		const m = h('div', 'rrz-fill rrz-main');
		this.backdrop(m, true);
		this.logo(m);
		const grid = h('div', 'rrz-grid');
		const add = (act: string, label: string, fn: () => void, wide?: boolean) =>
		{
			const b = h('button', 'rrz-mbtn' + (wide ? ' rrz-wide' : ''), label);
			b.setAttribute('data-act', act);
			onClick(b, () => { if (!b.disabled) { this.mainList.focusEl(b); fn(); } });
			grid.appendChild(b);
			this.buttons[act] = b;
		};
		add('story', 'Story Mode', () => this.storyClick());
		add('freeroam', 'Free Roam', () => this.ui.play());
		add('online', 'Online', () => this.onlineClick());
		add('settings', 'Settings', () => this.ui.openSettings('start'));
		add('characters', 'Characters', () => this.charactersClick(), true);
		m.appendChild(grid);
		const hints = h('div', 'rrz-hintbar');
		hints.appendChild(h('b', '', '\u2191\u2193'));
		hints.appendChild(h('span', '', 'Select'));
		hints.appendChild(h('b', '', 'Enter'));
		hints.appendChild(h('span', '', 'Confirm'));
		hints.appendChild(h('b', '', 'Esc'));
		hints.appendChild(h('span', '', 'Back'));
		m.appendChild(hints);
		this.mainList = new FocusList(() => [this.buttons.story, this.buttons.freeroam, this.buttons.online, this.buttons.settings, this.buttons.characters]);

		// Story Mode: Continue / New Game
		const sub = h('div', 'rrz-sub-choice');
		sub.style.display = 'none';
		const card = h('div', 'rrz-sub-card');
		card.appendChild(h('div', 'rrz-h', 'STORY MODE'));
		const cont = h('button', 'rrz-btn rrz-primary', 'Continue');
		cont.setAttribute('data-act', 'storyContinue');
		const ng = h('button', 'rrz-btn', 'New Game');
		ng.setAttribute('data-act', 'storyNew');
		const back = h('button', 'rrz-btn', 'Back');
		back.setAttribute('data-act', 'storyBack');
		card.appendChild(cont); card.appendChild(ng); card.appendChild(back);
		sub.appendChild(card);
		m.appendChild(sub);
		this.sub = sub;
		this.subBtns = [cont, ng, back];
		this.subList = new FocusList(() => this.subBtns);
		onClick(cont, () => { this.closeSub(); this.chooseStory(); });
		onClick(ng, () => this.askNewGame());
		onClick(back, () => this.closeSub());
		onClick(sub, () => this.closeSub());
		onClick(card, () => { /* keep the box open */ });

		this.el.appendChild(m);
		this.main = m;
	}

	/** Settings window (title): one sidebar entry per RealismUI settings category. */
	private buildSettings(root: any): void
	{
		const s = h('div', 'rrz-screen rrz-settings-screen');
		s.style.display = 'none';
		const win = h('div', 'rrz-window');
		const head = h('div', 'rrz-win-head');
		head.appendChild(h('div', 'rrz-win-title', 'SETTINGS'));
		const back = h('button', 'rrz-btn', 'Back');
		back.setAttribute('data-act', 'back');
		onClick(back, () => this.ui.closeSettings());
		head.appendChild(back);
		const body = h('div', 'rrz-win-body');
		this.side = h('div', 'rrz-side');
		this.content = h('div', 'rrz-content');
		body.appendChild(this.side);
		body.appendChild(this.content);
		win.appendChild(head);
		win.appendChild(body);
		s.appendChild(win);
		root.appendChild(s);
		this.settingsEl = s;
		this.catList = new FocusList(() => this.catBtns);
	}

	// ------------------------------------------------------------------ phases

	public setPhase(p: TitlePhase): void
	{
		this.phase = p;
		show(this.boot, p === 'boot');
		show(this.press, p === 'press');
		show(this.loading, p === 'loading');
		show(this.config, p === 'config');
		show(this.main, p === 'main');
		const cur: any = { boot: this.boot, press: this.press, loading: this.loading, config: this.config, main: this.main }[p];
		if (cur) { setCls(cur, 'rrz-in', false); setCls(cur, 'rrz-in', true); }
		if (p === 'loading') { this.loadedAt = -1; this.tick(0); }
		if (p === 'config') { this.syncConfig(); this.configList.reset(); }
		if (p === 'main') { this.closeSub(); this.refreshMain(); this.mainList.reset(); }
	}

	public endBoot(): void
	{
		if (this.bootTimer) { clearTimeout(this.bootTimer); this.bootTimer = null; }
		try { const s = session(); if (s) s.setItem(BOOT_SESSION_KEY, '1'); } catch (e) { /* ignore */ }
		if (this.phase === 'boot') this.setPhase('press');
	}

	public startLoading(): void { if (this.phase === 'press') this.setPhase('loading'); }

	/** Back on the title (start, Quit to title): straight to the main menu once loaded. */
	public showTitle(): void
	{
		show(this.el, true);
		if (this.ui.loaded && (this.phase === 'loading' || this.phase === 'config' || this.phase === 'main')) this.setPhase('main');
	}

	public hide(): void
	{
		this.closeSub();
		this.confirm.close();
		show(this.el, false);
	}

	public get visible(): boolean { return isShown(this.el); }

	// ------------------------------------------------------------------ loading + periodic refresh

	/** Called by RealismUI.update ~4x a second while the title is visible (never while playing). */
	public tick(dt: number): void
	{
		if (this.phase === 'loading')
		{
			const p = this.ui.loadProgress();
			const pct = Math.max(0, Math.min(100, Math.floor(p * 100)));
			this.pctText.textContent = String(pct);
			this.barFill.style.width = pct + '%';
			this.tipAcc += dt;
			if (this.ui.loaded)
			{
				this.tipEl.textContent = 'Ready';
				if (this.loadedAt < 0) this.loadedAt = 0;
				else
				{
					this.loadedAt += dt;
					if (this.loadedAt >= 0.5) this.setPhase(readDisplay().configured ? 'main' : 'config');
				}
			}
			else if (this.tipAcc >= 2.2)
			{
				this.tipAcc = 0;
				this.tipIdx = (this.tipIdx + 1) % this.tips.length;
				this.tipEl.textContent = this.tips[this.tipIdx];
			}
		}
		else if (this.phase === 'main') this.refreshMain();
	}

	public refreshMain(): void
	{
		const b = this.buttons;
		const st = this.ui.world.realismStory;
		const loaded = !!this.ui.loaded;
		b.story.disabled = !loaded || !(st && typeof st.choose === 'function');
		b.freeroam.disabled = !loaded;
		const on = this.legacy('online');
		b.online.disabled = !on || !!on.disabled;   // exactly what realism-multiplayer.js says
		b.settings.disabled = !this.ui.hasSettings();
		const rc = this.ui.world.realismCharacters;
		b.characters.disabled = !((rc && typeof rc.openPicker === 'function') || this.legacy('character'));
	}

	private legacy(act: string): any
	{
		const m = this.ui.legacyMenu;
		return m && m.querySelector ? m.querySelector('[data-act="' + act + '"]') : null;
	}

	// ------------------------------------------------------------------ main menu actions

	public hasSave(): boolean
	{
		const st = this.ui.world.realismStory;
		if (!st) return false;
		if (typeof st.hasSave === 'function') { try { return !!st.hasSave(); } catch (e) { return false; } }
		const s = st.saveData;
		return !!(s && ((s.completed && s.completed.length) || s.current));
	}

	public storyClick(): void
	{
		const st = this.ui.world.realismStory;
		if (!st || typeof st.choose !== 'function') { this.toast.show('Story Mode is not available'); return; }
		if (this.hasSave()) this.openSub();
		else this.chooseStory();
	}

	/** Inside the user's click / key: choose() calls play(), which grabs the pointer lock. */
	public chooseStory(): void
	{
		const st = this.ui.world.realismStory;
		if (st && typeof st.choose === 'function') st.choose();
	}

	private askNewGame(): void
	{
		this.closeSub();
		this.confirm.open('Start a new story? Your Story Mode progress will be lost.', 'New Game', () => this.newGame());
	}

	public newGame(): void
	{
		const st = this.ui.world.realismStory;
		if (!st) return;
		if (typeof st.newGame === 'function') st.newGame();
		else if (typeof st.restartStory === 'function') st.restartStory();
		else { if (typeof st.resetProgress === 'function') st.resetProgress(); this.chooseStory(); }   // before branch Y's API
	}

	private openSub(): void { show(this.sub, true); this.subList.reset(); }
	private closeSub(): void { show(this.sub, false); }
	public get subOpen(): boolean { return isShown(this.sub); }

	public onlineClick(): void
	{
		const b = this.legacy('online');
		if (b && !b.disabled && typeof b.click === 'function') b.click();
		else this.toast.show('Online is not available');
	}

	public charactersClick(): void { this.ui.openCharacters('freeroam'); }

	// ------------------------------------------------------------------ display setup

	private syncConfig(): void
	{
		const pct = this.ui.brightnessPct();
		this.brightIn.value = String(pct);
		this.brightVal.textContent = pct + '%';
		const t = clampText(Number(readDisplay().textScale) || 1);
		this.textIn.value = String(t);
		this.textVal.textContent = t.toFixed(1) + 'x';
	}

	private onBright(pct: number): void
	{
		if (!isFinite(pct)) return;
		this.brightVal.textContent = Math.round(pct) + '%';
		this.ui.setBrightnessPct(pct);
	}

	private onText(v: number): void
	{
		const t = clampText(v);
		this.textVal.textContent = t.toFixed(1) + 'x';
		this.ui.setTextScale(t);
	}

	public applyDisplay(): void
	{
		const d = readDisplay();
		d.configured = true;
		d.textScale = clampText(parseFloat(this.textIn.value));
		writeDisplay(d);
		this.ui.saveSettingsNow();
		this.setPhase('main');
	}

	// ------------------------------------------------------------------ settings window

	public openSettings(cat?: string): void
	{
		this.catBtns = [];
		while (this.side.children && this.side.children.length) this.side.removeChild(this.side.children[this.side.children.length - 1]);
		const cats = this.ui.settingsCategories();
		for (const c of cats)
		{
			const b = h('button', 'rrz-cat', c.label);
			b.setAttribute('data-cat', c.id);
			onClick(b, () => this.selectCat(c.id));
			this.side.appendChild(b);
			this.catBtns.push(b);
		}
		show(this.el, false);
		show(this.settingsEl, true);
		this.selectCat(cat && cats.some((c: any) => c.id === cat) ? cat : (cats.length ? cats[0].id : ''));
	}

	public selectCat(id: string): void
	{
		this.settingsCat = id;
		for (const b of this.catBtns) setCls(b, 'rrz-on', b.getAttribute('data-cat') === id);
		const target = this.catBtns.filter((b) => b.getAttribute('data-cat') === id)[0];
		if (target) this.catList.focusEl(target);
		this.ui.mountCategory(id, this.content);
	}

	public closeSettings(): void
	{
		show(this.settingsEl, false);
		show(this.el, true);
		if (this.phase === 'main') this.mainList.paint();
	}

	public get settingsOpen(): boolean { return isShown(this.settingsEl); }

	// ------------------------------------------------------------------ keys

	/** Returns true when the key was used (RealismUI then stops it). */
	public key(e: any): boolean
	{
		const code = e.code;
		const enter = code === 'Enter' || code === 'NumpadEnter';
		const t: any = e.target;
		const formField = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT');
		if (this.confirm.isOpen) return this.confirm.key(code);
		if (this.settingsOpen)
		{
			if (code === 'Escape') { this.ui.closeSettings(); return true; }
			if (formField) return false;   // sliders / selects keep their arrows
			if (code === 'ArrowUp') { this.catList.move(-1); this.selectCat(this.catList.current().getAttribute('data-cat')); return true; }
			if (code === 'ArrowDown') { this.catList.move(1); this.selectCat(this.catList.current().getAttribute('data-cat')); return true; }
			return false;
		}
		switch (this.phase)
		{
			case 'boot':
				if (enter || code === 'Space' || code === 'Escape') { this.endBoot(); return true; }
				return false;
			case 'press':
				if (enter || code === 'Space') { this.startLoading(); return true; }
				return code === 'Escape';
			case 'loading':
				return code === 'Escape';
			case 'config':
			{
				const cur = this.configList.current();
				if (code === 'ArrowUp') { this.configList.move(-1); return true; }
				if (code === 'ArrowDown' || code === 'Tab') { this.configList.move(1); return true; }
				if ((code === 'ArrowLeft' || code === 'ArrowRight') && cur && cur.type === 'range')
				{
					const step = parseFloat(cur.step) || 1, d = code === 'ArrowLeft' ? -step : step;
					const v = Math.max(parseFloat(cur.min), Math.min(parseFloat(cur.max), (parseFloat(cur.value) || 0) + d));
					cur.value = String(Math.round(v * 100) / 100);
					if (cur === this.brightIn) this.onBright(v); else this.onText(v);
					return true;
				}
				if (enter) { this.applyDisplay(); return true; }
				return code === 'Escape';
			}
			case 'main':
				if (this.subOpen)
				{
					if (code === 'Escape') { this.closeSub(); return true; }
					if (code === 'ArrowUp' || code === 'ArrowLeft') { this.subList.move(-1); return true; }
					if (code === 'ArrowDown' || code === 'ArrowRight' || code === 'Tab') { this.subList.move(1); return true; }
					if (enter || code === 'Space') { this.subList.activate(); return true; }
					return true;
				}
				if (code === 'ArrowUp' || code === 'ArrowLeft') { this.mainList.move(-1); return true; }
				if (code === 'ArrowDown' || code === 'ArrowRight' || code === 'Tab') { this.mainList.move(1); return true; }
				if (enter) { this.mainList.activate(); return true; }
				return code === 'Escape';
		}
		return false;
	}
}
