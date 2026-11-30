/*
 * MenuKit.ts  [Z]
 * ---------------
 * Small DOM helpers shared by the title screen (TitleScreen.ts) and the pause menu (PauseMenu.ts):
 * element factory, class helpers, keyboard focus lists, a confirm dialog, a toast and the display
 * preferences (text size, first-run flag) kept in localStorage 'realism.display.v1'.
 * Everything is built with createElement (no innerHTML templates) so it runs on a tiny DOM stub
 * in the headless tests, and nothing here runs per frame.
 */

export const DISPLAY_KEY = 'realism.display.v1';

export interface DisplayPrefs
{
	/** The first-run display setup was applied (brightness + text size). */
	configured?: boolean;
	/** Menu text size multiplier 0.8 .. 1.5. */
	textScale?: number;
}

function storage(): any
{
	try
	{
		const w: any = typeof window !== 'undefined' ? window : null;
		const ls = w && w.localStorage ? w.localStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
		return ls && typeof ls.getItem === 'function' ? ls : null;
	}
	catch (e) { return null; }
}

export function readDisplay(): DisplayPrefs
{
	const ls = storage();
	if (!ls) return {};
	try { const s = JSON.parse(ls.getItem(DISPLAY_KEY) || 'null'); return s && typeof s === 'object' ? s : {}; }
	catch (e) { return {}; }
}

export function writeDisplay(p: DisplayPrefs): void
{
	const ls = storage();
	if (!ls) return;
	try { ls.setItem(DISPLAY_KEY, JSON.stringify(p)); } catch (e) { /* quota / privacy mode */ }
}

export function clampText(v: number): number { return isFinite(v) ? Math.max(0.8, Math.min(1.5, Math.round(v * 10) / 10)) : 1; }

/** createElement + class + text. */
export function h(tag: string, cls?: string, text?: string): any
{
	const e: any = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined && text !== null) e.textContent = text;
	return e;
}

export function hasCls(e: any, c: string): boolean { return !!e && (' ' + (e.className || '') + ' ').indexOf(' ' + c + ' ') >= 0; }
export function setCls(e: any, c: string, on: boolean): void
{
	if (!e || hasCls(e, c) === on) return;
	if (on) e.className = (e.className ? e.className + ' ' : '') + c;
	else e.className = (' ' + e.className + ' ').replace(' ' + c + ' ', ' ').replace(/^\s+|\s+$/g, '');
}

export function show(e: any, on: boolean): void { if (e && e.style) e.style.display = on ? '' : 'none'; }
export function isShown(e: any): boolean { return !!e && !!e.style && e.style.display !== 'none'; }

export function clear(e: any): void
{
	if (!e) return;
	if (e.children && typeof e.removeChild === 'function') while (e.children.length) e.removeChild(e.children[e.children.length - 1]);
	try { e.textContent = ''; } catch (err) { /* ignore */ }
}

/** Click handler that also stops the event (menus sit over the game canvas). */
export function onClick(e: any, fn: (ev?: any) => void): void
{
	if (!e) return;
	e.addEventListener('click', (ev: any) => { if (ev && ev.preventDefault) ev.preventDefault(); if (ev && ev.stopPropagation) ev.stopPropagation(); fn(ev); });
}

/** A vertical list of buttons with one highlighted entry: arrows move, Enter clicks. */
export class FocusList
{
	public idx = 0;
	constructor(public items: () => any[], public onMove?: (el: any) => void) {}

	public visible(): any[]
	{
		const out: any[] = [];
		const list = this.items() || [];
		for (let i = 0; i < list.length; i++) { const el = list[i]; if (el && isShown(el) && !el.disabled) out.push(el); }
		return out;
	}

	public current(): any { const v = this.visible(); if (!v.length) return null; if (this.idx >= v.length) this.idx = v.length - 1; if (this.idx < 0) this.idx = 0; return v[this.idx]; }

	public move(d: number): void
	{
		const v = this.visible();
		if (!v.length) return;
		this.idx = ((this.idx + d) % v.length + v.length) % v.length;
		this.paint();
	}

	public focusEl(el: any): void { const v = this.visible(); const i = v.indexOf(el); if (i >= 0) { this.idx = i; this.paint(); } }

	public reset(): void { this.idx = 0; this.paint(); }

	public paint(): void
	{
		const all = this.items() || [];
		const cur = this.current();
		for (let i = 0; i < all.length; i++) setCls(all[i], 'rrz-focus', all[i] === cur);
		if (cur && typeof cur.focus === 'function') { try { cur.focus({ preventScroll: true }); } catch (e) { /* old browsers */ } }
		if (cur && this.onMove) this.onMove(cur);
	}

	public activate(): boolean { const c = this.current(); if (!c) return false; if (typeof c.click === 'function') c.click(); return true; }
}

/** Modal yes / no box drawn inside `parent` (title or pause). One at a time. */
export class ConfirmBox
{
	public el: any = null;
	private text: any = null;
	private yesBtn: any = null;
	private noBtn: any = null;
	private onYes: () => void = null;
	public list: FocusList;

	constructor(parent: any)
	{
		const el = h('div', 'rrz-confirm');
		el.style.display = 'none';
		const card = h('div', 'rrz-confirm-card');
		this.text = h('div', 'rrz-confirm-text', '');
		const row = h('div', 'rrz-confirm-row');
		this.yesBtn = h('button', 'rrz-btn rrz-primary', 'Yes');
		this.yesBtn.setAttribute('data-act', 'confirmYes');
		this.noBtn = h('button', 'rrz-btn', 'No');
		this.noBtn.setAttribute('data-act', 'confirmNo');
		row.appendChild(this.noBtn);
		row.appendChild(this.yesBtn);
		card.appendChild(this.text);
		card.appendChild(row);
		el.appendChild(card);
		parent.appendChild(el);
		this.el = el;
		this.list = new FocusList(() => [this.noBtn, this.yesBtn]);
		onClick(this.yesBtn, () => { const f = this.onYes; this.close(); if (f) f(); });
		onClick(this.noBtn, () => this.close());
	}

	public get isOpen(): boolean { return isShown(this.el); }

	public open(text: string, yesLabel: string, onYes: () => void): void
	{
		this.text.textContent = text;
		this.yesBtn.textContent = yesLabel || 'Yes';
		this.onYes = onYes;
		show(this.el, true);
		this.list.idx = 0;   // "No" first: Enter on a stray key never wipes progress
		this.list.paint();
	}

	public close(): void { show(this.el, false); this.onYes = null; }

	/** Returns true when the key was used. */
	public key(code: string): boolean
	{
		if (!this.isOpen) return false;
		if (code === 'Escape') { this.close(); return true; }
		if (code === 'ArrowLeft' || code === 'ArrowUp') { this.list.move(-1); return true; }
		if (code === 'ArrowRight' || code === 'ArrowDown' || code === 'Tab') { this.list.move(1); return true; }
		if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') { this.list.activate(); return true; }
		return true;   // modal: swallow everything else
	}
}

/** One-line message at the bottom of the menus. */
export class Toast
{
	public el: any;
	private timer: any = null;
	constructor(parent: any) { this.el = h('div', 'rrz-toast', ''); this.el.style.display = 'none'; parent.appendChild(this.el); }
	public show(msg: string): void
	{
		this.el.textContent = msg;
		show(this.el, true);
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => { show(this.el, false); this.timer = null; }, 2400);
	}
}

export function money(n: number): string
{
	const v = Math.round(Number(n) || 0);
	const s = String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	return (v < 0 ? '-$' : '$') + s;
}
