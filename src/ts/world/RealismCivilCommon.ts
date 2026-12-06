/*
 * RealismCivilCommon.ts
 * ---------------------
 * Developer C (roleplay systems): small shared helpers for the shops, clothing, social, rideshare and
 * courier files. Nothing here builds geometry.
 *
 *  - CivilSink: wraps ctx.interactionSink (RealismInteractions) while the interiors / hotels / clubs
 *    build, so C's systems can collect their own anchors (shop counters, wardrobes) without touching
 *    the furniture builders. Every item is still passed on to the original sink unchanged.
 *  - AnchorGrid: 8 m buckets for "nearest anchor within r" queries a few times a second.
 *  - CivilMenu: one DOM overlay (title, rows of buttons, footer) used by the shop / wardrobe / talk /
 *    ride menus. It takes input through realismSetUIBlocking('civilMenu', true) and frees the mouse.
 *  - phone extension: registerPhoneApp(world, app) adds an icon + view to the phone (RealismPhone)
 *    once it exists; RealismPhone calls open / tick through its `extApps` map ([C] hook lines).
 *  - markers: addMarker / removeMarker go to Developer A's (world).realismMap.addMarker when present,
 *    else to the GPS blips (RealismGPS).
 */

import * as THREE from 'three';
import { RealismCtx } from './RealismContext';
import { RealismJobs, rrToast } from './RealismJobs';

export { rrToast };

export function esc(s: any): string
{
	return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);
}

export function money(v: number): string
{
	const n = Math.round((+v || 0) * 100) / 100;
	const s = Math.abs(n) % 1 === 0 ? Math.abs(n).toLocaleString('en-US') : Math.abs(n).toFixed(2);
	return (n < 0 ? '-$' : '$') + s;
}

/** Deterministic 0..1 hash of a number or string. */
export function hash01(v: any): number
{
	const s = String(v);
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul ? Math.imul(h, 16777619) : (h * 16777619) | 0; }
	h ^= h >>> 13; h = Math.imul ? Math.imul(h, 0x5bd1e995) : (h * 0x5bd1e995) | 0; h ^= h >>> 15;
	return ((h >>> 0) % 100000) / 100000;
}

/** RealismNPCs' own hash (fract(sin)), so look-based picks match the pedestrians. */
export function npcHash01(n: number): number
{
	const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
	return x - Math.floor(x);
}

export function lsGet(key: string): any
{
	try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
	catch (e) { return null; }
}

export function lsSet(key: string, v: any): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(v)); }
	catch (e) { /* storage full / blocked */ }
}

/** Section of realism-config.js (cfg[name]) merged over defaults (one level deep). */
export function cfgSection(ctx: RealismCtx, name: string, defaults: any): any
{
	const user: any = ctx && ctx.cfg ? (ctx.cfg as any)[name] : null;
	const out: any = {};
	for (const k in defaults) if (defaults.hasOwnProperty(k)) out[k] = defaults[k];
	if (user && typeof user === 'object')
		for (const k in user)
		{
			if (!user.hasOwnProperty(k)) continue;
			if (out[k] && typeof out[k] === 'object' && !(out[k] instanceof Array) && user[k] && typeof user[k] === 'object' && !(user[k] instanceof Array))
			{
				const m: any = {};
				for (const j in out[k]) if (out[k].hasOwnProperty(j)) m[j] = out[k][j];
				for (const j in user[k]) if (user[k].hasOwnProperty(j)) m[j] = user[k][j];
				out[k] = m;
			}
			else out[k] = user[k];
		}
	return out;
}

// ------------------------------------------------------------------------------------- player

export function playerChar(world: any): any
{
	try { return RealismJobs.playerCharacter(world); } catch (e) { return null; }
}

/** The player's vehicle when the player sits in it (any seat). */
export function playerVehicle(world: any): any
{
	const ch = playerChar(world);
	return ch && ch.occupyingSeat && ch.occupyingSeat.vehicle ? ch.occupyingSeat.vehicle : null;
}

/** The car the player drives (driver seat / controlling). */
export function playerDrives(world: any): any
{
	const ch = playerChar(world);
	if (!ch) return null;
	const co = ch.controlledObject;
	if (co && co.seats) return co;
	const s = ch.occupyingSeat;
	if (s && s.vehicle && (s.vehicle.controllingCharacter === ch || s.type === 'driver')) return s.vehicle;
	return null;
}

export function playerPos(world: any, out: THREE.Vector3): boolean
{
	const ch = playerChar(world);
	if (!ch) return false;
	const v = ch.occupyingSeat && ch.occupyingSeat.vehicle ? ch.occupyingSeat.vehicle : ch;
	if (!v.position) return false;
	out.set(v.position.x, v.position.y, v.position.z);
	return true;
}

export function vehicleSpeed(v: any): number
{
	try { const b = v.collision; return b && b.velocity ? Math.sqrt(b.velocity.x * b.velocity.x + b.velocity.z * b.velocity.z) : 0; }
	catch (e) { return 0; }
}

/** True while gameplay input should be ignored. */
export function inputBlocked(world: any): boolean
{
	return !!(world && (world.realismPaused === true || world.realismUIBlocking));
}

// ------------------------------------------------------------------------------------- anchors

export interface CivilAnchor
{
	kind: string;          // shop | food | clothing | wardrobe | rack ...
	name: string;          // furniture name it came from
	x: number; y: number; z: number; ry: number;
	room: number;
	b?: any;               // building it sits in (resolved lazily)
	data?: any;
}

/** 8 m buckets of anchors. */
export class AnchorGrid
{
	public list: CivilAnchor[] = [];
	private cells: { [k: string]: CivilAnchor[] } = {};
	private static S = 8;

	public add(a: CivilAnchor): void
	{
		this.list.push(a);
		const k = Math.floor(a.x / AnchorGrid.S) + ',' + Math.floor(a.z / AnchorGrid.S);
		(this.cells[k] || (this.cells[k] = [])).push(a);
	}

	/** Nearest anchor within r (horizontal) and |dy| < dy, optionally filtered. */
	public nearest(x: number, y: number, z: number, r: number, dy: number, filter?: (a: CivilAnchor) => boolean): CivilAnchor
	{
		const S = AnchorGrid.S;
		const x0 = Math.floor((x - r) / S), x1 = Math.floor((x + r) / S), z0 = Math.floor((z - r) / S), z1 = Math.floor((z + r) / S);
		let best: CivilAnchor = null, bd = r * r;
		for (let cx = x0; cx <= x1; cx++)
			for (let cz = z0; cz <= z1; cz++)
			{
				const c = this.cells[cx + ',' + cz];
				if (!c) continue;
				for (let i = 0; i < c.length; i++)
				{
					const a = c[i];
					if (Math.abs(a.y - y) > dy) continue;
					const d2 = (a.x - x) * (a.x - x) + (a.z - z) * (a.z - z);
					if (d2 > bd) continue;
					if (filter && !filter(a)) continue;
					bd = d2; best = a;
				}
			}
		return best;
	}
}

type SinkListener = (name: string, p: any, variant: number, dims?: any) => void;

/**
 * Wraps ctx.interactionSink once. Hook (RealismWorldBuilder.ts), right after installInteractionSink(ctx):
 *     installCivilSink(ctx);   // [C]
 * Listeners added later (shops, clothing) see every furniture item built after that point.
 */
export function installCivilSink(ctx: RealismCtx): void
{
	const c: any = ctx;
	if (c.civilSinkListeners) return;
	const listeners: SinkListener[] = [];
	c.civilSinkListeners = listeners;
	c.civilSinkBuffer = [] as any[];
	const prev = c.interactionSink;
	c.interactionSink = (name: string, p: any, variant: number, dims?: any) =>
	{
		if (prev) { try { prev(name, p, variant, dims); } catch (e) { /* never break the build */ } }
		if (!p || typeof name !== 'string') return;
		if (!CIVIL_NAMES[name] && !/wardrobe|dresser|closet|armoire/i.test(name)) return;
		const item = { name: name, p: { x: p.x, y: p.y, z: p.z, ry: p.ry || 0, room: typeof p.room === 'number' ? p.room : -1 }, variant: variant || 0, dims: dims };
		c.civilSinkBuffer.push(item);
		for (let i = 0; i < listeners.length; i++) { try { listeners[i](item.name, item.p, item.variant, item.dims); } catch (e) { /* ignore */ } }
	};
}

/** Furniture names C listens for (besides anything named like a wardrobe). */
export const CIVIL_NAMES: { [n: string]: boolean } = { checkout: true, receptionDesk: true, cooler: true, clothesRack: true, wardrobe: true, dresser: true };

/** Replays the items already built, then follows new ones. */
export function onCivilItem(ctx: RealismCtx, cb: SinkListener): void
{
	const c: any = ctx;
	if (!c.civilSinkListeners) installCivilSink(ctx);
	const buf: any[] = c.civilSinkBuffer || [];
	for (let i = 0; i < buf.length; i++) { try { cb(buf[i].name, buf[i].p, buf[i].variant, buf[i].dims); } catch (e) { /* ignore */ } }
	c.civilSinkListeners.push(cb);
}

/** The building whose footprint contains (x, z), from ctx.data.buildings (8 m grid built once). */
export class BuildingLookup
{
	private cells: { [k: string]: any[] } = {};
	private static S = 24;

	constructor(buildings: any[])
	{
		const S = BuildingLookup.S;
		for (let i = 0; i < buildings.length; i++)
		{
			const b = buildings[i];
			if (!b || b.kind === 'prop') continue;
			const r = Math.sqrt(b.w * b.w + b.d * b.d) / 2;
			for (let cx = Math.floor((b.x - r) / S); cx <= Math.floor((b.x + r) / S); cx++)
				for (let cz = Math.floor((b.z - r) / S); cz <= Math.floor((b.z + r) / S); cz++)
					(this.cells[cx + ',' + cz] || (this.cells[cx + ',' + cz] = [])).push(b);
		}
	}

	public at(x: number, z: number, margin: number = 0.5): any
	{
		const S = BuildingLookup.S;
		const c = this.cells[Math.floor(x / S) + ',' + Math.floor(z / S)];
		if (!c) return null;
		let best: any = null, ba = 1e18;
		for (let i = 0; i < c.length; i++)
		{
			const b = c[i];
			const dx = x - b.x, dz = z - b.z;
			const cs = Math.cos(b.rot), sn = Math.sin(b.rot);
			const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
			if (Math.abs(lx) > b.w / 2 + margin || Math.abs(lz) > b.d / 2 + margin) continue;
			const area = b.w * b.d;
			if (area < ba) { ba = area; best = b; }
		}
		return best;
	}
}

// ------------------------------------------------------------------------------------- markers

export function addMarker(world: any, m: { id: string; x: number; z: number; kind: string; label: string }, gpsIcon?: string, color?: string): void
{
	const map = world.realismMap;
	if (map && typeof map.addMarker === 'function') { try { map.addMarker(color ? { id: m.id, x: m.x, z: m.z, kind: m.kind, label: m.label, color: color } : m); return; } catch (e) { /* fall back */ } }   // [merge] keep C's colour on A's map
	const gps = world.realismGPS;
	if (gps && typeof gps.addBlip === 'function') { try { gps.addBlip(m.id, { x: m.x, z: m.z, icon: gpsIcon || 'pin', color: color || '#f2c230', label: m.label }); } catch (e) { /* ignore */ } }
}

export function removeMarker(world: any, id: string): void
{
	const map = world.realismMap;
	if (map && typeof map.removeMarker === 'function') { try { map.removeMarker(id); } catch (e) { /* ignore */ } }
	const gps = world.realismGPS;
	if (gps && typeof gps.removeBlip === 'function') { try { gps.removeBlip(id); } catch (e) { /* ignore */ } }
}

export function setWaypoint(world: any, x: number, z: number, label: string): void
{
	const gps = world.realismGPS;
	if (gps && typeof gps.setWaypoint === 'function') { try { gps.setWaypoint({ x: x, z: z }, label); } catch (e) { /* ignore */ } }
}

export function clearWaypoint(world: any, label?: string): void
{
	const gps = world.realismGPS;
	if (!gps || typeof gps.clear !== 'function') return;
	try
	{
		const cur = typeof gps.current === 'function' ? gps.current() : null;
		if (!label || !cur || cur.label === label) gps.clear();
	}
	catch (e) { /* ignore */ }
}

// ------------------------------------------------------------------------------------- menu overlay

export interface MenuRow
{
	label: string;         // HTML allowed (escape yourself)
	sub?: string;          // HTML
	right?: string;        // HTML on the right (price)
	disabled?: boolean;
	act?: () => void;      // click / number key
	keep?: boolean;        // keep the menu open after act (re-render via refresh)
}

export interface MenuSpec
{
	title: string;
	subtitle?: string;     // HTML
	rows: MenuRow[];
	footer?: string;       // HTML
	tabs?: { id: string; label: string; on: boolean; act: () => void }[];
}

const MENU_CSS = '#rr-civil-menu{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(420px,92vw);max-height:82vh;display:none;' +
	'flex-direction:column;z-index:10050;background:rgba(14,16,22,0.94);color:#f2f2f2;font:14px/1.35 system-ui,sans-serif;border-radius:14px;' +
	'box-shadow:0 10px 40px rgba(0,0,0,0.6);border:1px solid rgba(255,255,255,0.08);overflow:hidden}' +
	'#rr-civil-menu .cm-head{padding:12px 16px 8px;border-bottom:1px solid rgba(255,255,255,0.08)}#rr-civil-menu .cm-title{font-weight:700;font-size:17px}' +
	'#rr-civil-menu .cm-sub{opacity:.75;font-size:12.5px;margin-top:2px}#rr-civil-menu .cm-body{overflow-y:auto;padding:6px 8px;flex:1}' +
	'#rr-civil-menu .cm-row{display:flex;align-items:center;width:100%;text-align:left;background:rgba(255,255,255,0.04);border:0;color:inherit;' +
	'font:inherit;padding:8px 10px;margin:3px 0;border-radius:9px;cursor:pointer;gap:8px}#rr-civil-menu .cm-row:hover{background:rgba(255,255,255,0.12)}' +
	'#rr-civil-menu .cm-row[disabled]{opacity:.4;cursor:default}#rr-civil-menu .cm-k{display:inline-block;min-width:20px;height:20px;line-height:20px;' +
	'text-align:center;border-radius:5px;background:rgba(255,255,255,0.14);font-size:11px;font-weight:700}#rr-civil-menu .cm-l{flex:1}' +
	'#rr-civil-menu .cm-l small{display:block;opacity:.65;font-size:11.5px}#rr-civil-menu .cm-r{font-weight:700;white-space:nowrap}' +
	'#rr-civil-menu .cm-foot{padding:8px 16px 12px;border-top:1px solid rgba(255,255,255,0.08);font-size:12px;opacity:.85}' +
	'#rr-civil-menu .cm-tabs{display:flex;gap:4px;margin-top:8px;flex-wrap:wrap}#rr-civil-menu .cm-tab{background:rgba(255,255,255,0.06);border:0;color:inherit;' +
	'font:inherit;font-size:12px;padding:4px 9px;border-radius:12px;cursor:pointer}#rr-civil-menu .cm-tab.on{background:#f2c230;color:#111;font-weight:700}' +
	'#rr-civil-menu .cm-sw{display:inline-block;width:14px;height:14px;border-radius:4px;vertical-align:-2px;border:1px solid rgba(255,255,255,.35)}' +
	'#rr-civil-fx{position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:9996;pointer-events:none;font:700 15px system-ui,sans-serif;color:#fff;' +
	'text-shadow:0 1px 3px #000;opacity:0;transition:opacity .25s,transform .25s}';

/** One shared modal menu. open(spec) / refresh() / close(). */
export class CivilMenu
{
	private static inst: CivilMenu = null;
	public static get(world: any): CivilMenu { if (!CivilMenu.inst) CivilMenu.inst = new CivilMenu(world); CivilMenu.inst.world = world; return CivilMenu.inst; }

	public world: any;
	public isOpen = false;
	private el: HTMLElement = null;
	private spec: MenuSpec = null;
	private builder: () => MenuSpec = null;
	private onClose: () => void = null;

	constructor(world: any)
	{
		this.world = world;
		try
		{
			if (typeof window !== 'undefined' && (window as any).addEventListener)
				(window as any).addEventListener('keydown', (e: KeyboardEvent) => this.key(e), true);
		}
		catch (e) { /* headless */ }
	}

	/** Opens with a builder that is called again on refresh() (state changes inside acts). */
	public open(builder: () => MenuSpec, onClose?: () => void): void
	{
		if (this.isOpen) this.close(false);
		this.builder = builder;
		this.onClose = onClose || null;
		this.spec = builder();
		this.isOpen = true;
		const w = this.world;
		try { if (typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking('civilMenu', true); else w.realismUIBlocking = true; } catch (e) { /* ignore */ }
		try { if (w.realismUI && typeof w.realismUI.exitLock === 'function') w.realismUI.exitLock(); } catch (e) { /* ignore */ }
		this.render();
	}

	public refresh(): void { if (this.isOpen && this.builder) { this.spec = this.builder(); this.render(); } }

	public close(relock: boolean = true): void
	{
		if (!this.isOpen) return;
		this.isOpen = false;
		if (this.el) this.el.style.display = 'none';
		const w = this.world;
		try { if (typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking('civilMenu', false); else w.realismUIBlocking = false; } catch (e) { /* ignore */ }
		try { if (relock && w.realismUI && w.realismUI.state === 'playing' && typeof w.realismUI.requestLock === 'function') w.realismUI.requestLock(); } catch (e) { /* ignore */ }
		const cb = this.onClose; this.onClose = null;
		if (cb) { try { cb(); } catch (e) { /* ignore */ } }
	}

	/** Runs row i (also used by tests). */
	public choose(i: number): boolean
	{
		if (!this.isOpen || !this.spec) return false;
		const r = this.spec.rows[i];
		if (!r || r.disabled || !r.act) return false;
		try { r.act(); } catch (e) { console.warn('[Realism] menu action failed', e); }
		if (!this.isOpen) return true;
		if (r.keep) this.refresh(); else this.close(true);
		return true;
	}

	public get rows(): MenuRow[] { return this.spec ? this.spec.rows : []; }

	private key(e: KeyboardEvent): void
	{
		if (!this.isOpen) return;
		const t: any = e.target;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
		if (e.code === 'Escape' || e.code === 'Backspace') { e.preventDefault(); e.stopPropagation(); this.close(true); return; }
		const m = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
		if (m) { e.preventDefault(); e.stopPropagation(); const n = parseInt(m[1], 10); this.choose(n === 0 ? 9 : n - 1); return; }
		if (e.code === 'KeyE' || e.code === 'KeyF') { e.stopPropagation(); }
	}

	private render(): void
	{
		try
		{
			if (typeof document === 'undefined' || !document.body) return;
			if (!this.el)
			{
				const st = document.createElement('style'); st.textContent = MENU_CSS; document.head.appendChild(st);
				const el = document.createElement('div'); el.id = 'rr-civil-menu';
				el.addEventListener('mousedown', (ev: Event) => ev.stopPropagation(), false);
				el.addEventListener('click', (ev: any) =>
				{
					let n: any = ev.target;
					while (n && n !== el && !(n.getAttribute && (n.getAttribute('data-i') !== null || n.getAttribute('data-tab') !== null || n.getAttribute('data-x') !== null))) n = n.parentNode;
					if (!n || n === el) return;
					ev.preventDefault();
					if (n.getAttribute('data-x') !== null) { this.close(true); return; }
					if (n.getAttribute('data-tab') !== null)
					{
						const tb = this.spec && this.spec.tabs ? this.spec.tabs[parseInt(n.getAttribute('data-tab'), 10)] : null;
						if (tb) { try { tb.act(); } catch (e) { /* ignore */ } this.refresh(); }
						return;
					}
					this.choose(parseInt(n.getAttribute('data-i'), 10));
				}, false);
				document.body.appendChild(el);
				this.el = el;
			}
			const s = this.spec;
			let h = '<div class="cm-head"><div class="cm-title">' + esc(s.title) + '</div>' + (s.subtitle ? '<div class="cm-sub">' + s.subtitle + '</div>' : '');
			if (s.tabs && s.tabs.length) h += '<div class="cm-tabs">' + s.tabs.map((t, i) => '<button class="cm-tab' + (t.on ? ' on' : '') + '" data-tab="' + i + '">' + esc(t.label) + '</button>').join('') + '</div>';
			h += '</div><div class="cm-body">';
			for (let i = 0; i < s.rows.length; i++)
			{
				const r = s.rows[i];
				h += '<button class="cm-row" data-i="' + i + '"' + (r.disabled || !r.act ? ' disabled' : '') + '><span class="cm-k">' + (i < 10 ? (i === 9 ? 0 : i + 1) : '') + '</span>' +
					'<span class="cm-l">' + r.label + (r.sub ? '<small>' + r.sub + '</small>' : '') + '</span>' + (r.right ? '<span class="cm-r">' + r.right + '</span>' : '') + '</button>';
			}
			if (!s.rows.length) h += '<div style="opacity:.6;padding:14px;text-align:center">Nothing here.</div>';
			h += '</div><div class="cm-foot">' + (s.footer ? s.footer + ' &middot; ' : '') + '<a href="#" data-x="1" style="color:#f2c230">Esc</a> to close</div>';
			this.el.innerHTML = h;
			this.el.style.display = 'flex';
		}
		catch (e) { /* headless */ }
	}
}

/** Short floating text over the HUD (eating, drinking, outfit changed). */
let fxEl: any = null, fxTimer: any = 0;
export function civilFx(text: string, ms: number = 1600): void
{
	try
	{
		if (typeof document === 'undefined' || !document.body) return;
		if (!fxEl) { fxEl = document.createElement('div'); fxEl.id = 'rr-civil-fx'; document.body.appendChild(fxEl); if (!document.getElementById('rr-civil-menu-css')) { const st = document.createElement('style'); st.id = 'rr-civil-menu-css'; st.textContent = MENU_CSS; document.head.appendChild(st); } }
		fxEl.textContent = text;
		fxEl.style.opacity = '1'; fxEl.style.transform = 'translateX(-50%) translateY(-8px)';
		clearTimeout(fxTimer);
		fxTimer = setTimeout(() => { fxEl.style.opacity = '0'; fxEl.style.transform = 'translateX(-50%)'; }, ms);
	}
	catch (e) { /* headless */ }
}

// ------------------------------------------------------------------------------------- E key

/** One window listener for E; handlers are tried in order of priority (highest first). */
export class EKey
{
	private static handlers: { pri: number; fn: () => boolean }[] = [];
	private static bound = false;

	public static on(pri: number, fn: () => boolean): void
	{
		EKey.handlers.push({ pri: pri, fn: fn });
		EKey.handlers.sort((a, b) => b.pri - a.pri);
		if (EKey.bound) return;
		EKey.bound = true;
		try
		{
			if (typeof window === 'undefined' || !(window as any).addEventListener) return;
			(window as any).addEventListener('keydown', (e: KeyboardEvent) =>
			{
				if (e.code !== 'KeyE' || e.repeat) return;
				const t: any = e.target;
				if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
				EKey.press();
			}, false);
		}
		catch (e) { /* headless */ }
	}

	/** Public for tests. */
	public static press(): boolean
	{
		for (let i = 0; i < EKey.handlers.length; i++) { try { if (EKey.handlers[i].fn()) return true; } catch (e) { console.warn('[Realism] E handler failed', e); } }
		return false;
	}
}

// ------------------------------------------------------------------------------------- phone apps

export interface PhoneExtApp
{
	id: string;
	name: string;
	icon: string;          // HTML entity
	color: string;
	render(el: HTMLElement): void;   // when opened and on refresh
	tick?(el: HTMLElement, n: number): void;   // ~4x / s while open
}

const pendingApps: { world: any; app: PhoneExtApp }[] = [];
let phoneTimer: any = 0;

/** Adds an app to the phone. Works before the phone exists (attaches when it appears). */
export function registerPhoneApp(world: any, app: PhoneExtApp): void
{
	pendingApps.push({ world: world, app: app });
	tryAttachApps();
	if (!phoneTimer && typeof setInterval !== 'undefined') phoneTimer = setInterval(tryAttachApps, 1000);
}

function tryAttachApps(): void
{
	for (let i = pendingApps.length - 1; i >= 0; i--)
	{
		const it = pendingApps[i];
		const ph: any = it.world.realismPhone || (it.world.realismUI ? it.world.realismUI.phone : null);
		if (!ph || !ph.el && !(ph as any)['el']) continue;
		if (attachApp(ph, it.app)) pendingApps.splice(i, 1);
	}
	if (!pendingApps.length && phoneTimer) { clearInterval(phoneTimer); phoneTimer = 0; }
}

function attachApp(ph: any, app: PhoneExtApp): boolean
{
	try
	{
		const root: HTMLElement = ph.el;
		if (!root || !root.querySelector) return false;
		if (!ph.extApps) ph.extApps = {};
		const views: any = ph.views;
		let view: HTMLElement = root.querySelector('[data-view="' + app.id + '"]') as HTMLElement;
		const body = () => view ? view.querySelector('.rr-phone-app-body') as HTMLElement : null;
		if (!view)
		{
			const screen = root.querySelector('.rr-phone-screen');
			const grid = root.querySelector('.rr-app-grid');
			if (!screen || !grid) return false;
			view = document.createElement('div');
			view.className = 'rr-phone-app';
			view.setAttribute('data-view', app.id);
			view.style.display = 'none';
			view.innerHTML = '<div class="rr-phone-app-head"><button class="rr-phone-back" data-home="1">&#x2039;</button><span>' + esc(app.name) + '</span></div><div class="rr-phone-app-body"></div>';
			screen.appendChild(view);
			const back = view.querySelector('[data-home]');
			if (back) back.addEventListener('click', (ev: Event) => { ev.preventDefault(); ph.showApp('home'); });
			const btn = document.createElement('button');
			btn.className = 'rr-app-icon';
			btn.setAttribute('data-app', app.id);
			btn.title = app.name;
			btn.innerHTML = '<span class="rr-app-glyph" style="background:' + app.color + '">' + app.icon + '</span><span class="rr-app-name">' + esc(app.name) + '</span>';
			btn.addEventListener('click', (ev: Event) => { ev.preventDefault(); ph.showApp(app.id); });
			grid.appendChild(btn);
		}
		if (views) views[app.id] = view;
		ph.extApps[app.id] = {
			open: () => { const b = body(); if (b) app.render(b); },
			tick: (n: number) => { const b = body(); if (b && app.tick) app.tick(b, n); },
			refresh: () => { if (ph.isOpen && ph.app === app.id) { const b = body(); if (b) app.render(b); } },
		};
		return true;
	}
	catch (e) { return false; }
}

/** Re-renders an ext app if it is on screen. */
export function refreshPhoneApp(world: any, id: string): void
{
	const ph: any = world.realismPhone || (world.realismUI ? world.realismUI.phone : null);
	if (ph && ph.extApps && ph.extApps[id]) ph.extApps[id].refresh();
}

/** Delegated clicks inside an app body: elements with data-c="action" data-a="arg". */
export function bindClicks(el: HTMLElement, fn: (act: string, arg: string, node: HTMLElement) => void): void
{
	if ((el as any).__civilBound) { (el as any).__civilFn = fn; return; }
	(el as any).__civilBound = true;
	(el as any).__civilFn = fn;
	el.addEventListener('click', (ev: any) =>
	{
		let n: any = ev.target;
		while (n && n !== el && !(n.getAttribute && n.getAttribute('data-c'))) n = n.parentNode;
		if (!n || n === el) return;
		ev.preventDefault();
		try { (el as any).__civilFn(n.getAttribute('data-c'), n.getAttribute('data-a') || '', n); } catch (e) { console.warn('[Realism] phone app action failed', e); }
	}, false);
}
