/*
 * RealismClothing.ts
 * ------------------
 * Developer C: clothes for the player.
 *
 *  - Catalog: tops (tee, long sleeve, hoodie, jacket, tank), pants (jeans, joggers, cargo, shorts),
 *    shoes (sneakers, boots, slides), hats (cap, beanie, bucket hat, cowboy hat), glasses and a chain,
 *    each in a set of colours.
 *  - Clothing stores ([E] at the counter or a rack, via RealismShops) and the phone Clothes app
 *    (VeranoThreads, small shipping fee) sell them into your wardrobe.
 *  - [E] "Wardrobe" at every wardrobe / dresser / closet in houses and apartments, hotel guest rooms
 *    and the club boss walk-in closet changes your outfit from owned clothes; up to 6 saved outfits.
 *  - Applied to the player model like the pedestrians are dressed: the player's skinned geometry gets
 *    its own copy with a per-vertex colour by bone (torso / arms / hips / legs / feet; head and hands
 *    keep the texture) multiplied into the existing material; no new textures, no shaders. Hats,
 *    glasses and the chain are tiny low-poly meshes parented to the head / neck bone.
 *  - On duty (RealismJobs uniform) the clothes colours switch off so the uniform shows; they come back
 *    off duty. A new player model (respawn, gender change) gets the outfit again automatically.
 *
 * localStorage 'realism.wardrobe.v1' = { v: 1, owned: ['top.tee:white', ...], outfit: { top, pants, shoes, hat, glasses, chain }
 *     (each 'type:color' or null), saved: [{ name, outfit }] }
 * API (world as any).realismClothing = { openStore(name?), openWardrobe(), wear(key), buy(key, method?), owned(), outfit(),
 *     catalog, colors, saveOutfit(name), apply() }
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import {
	AnchorGrid, CivilAnchor, BuildingLookup, CivilMenu, MenuRow, EKey, onCivilItem, cfgSection, lsGet, lsSet, esc, money, civilFx, rrToast,
	playerChar, playerPos, inputBlocked, registerPhoneApp, bindClicks,
} from './RealismCivilCommon';
import { JobPrompt } from './RealismWorkTasks';

export const WARDROBE_KEY = 'realism.wardrobe.v1';

export const SLOTS = ['top', 'pants', 'shoes', 'hat', 'glasses', 'chain'];
const SLOT_NAMES: { [s: string]: string } = { top: 'Tops', pants: 'Pants', shoes: 'Shoes', hat: 'Hats', glasses: 'Glasses', chain: 'Jewelry' };
const OPTIONAL: { [s: string]: boolean } = { hat: true, glasses: true, chain: true };

export interface ClothType { id: string; slot: string; name: string; price: number; icon: string; sleeves?: string; legs?: string; colors?: string[]; }

export const COLORS: { [id: string]: { name: string; rgb: number[] } } = {
	white: { name: 'White', rgb: [0.95, 0.95, 0.94] }, black: { name: 'Black', rgb: [0.1, 0.1, 0.11] }, grey: { name: 'Grey', rgb: [0.5, 0.5, 0.52] },
	red: { name: 'Red', rgb: [0.8, 0.13, 0.13] }, navy: { name: 'Navy', rgb: [0.12, 0.17, 0.38] }, blue: { name: 'Denim blue', rgb: [0.25, 0.38, 0.62] },
	green: { name: 'Olive', rgb: [0.35, 0.42, 0.22] }, khaki: { name: 'Khaki', rgb: [0.68, 0.6, 0.42] }, brown: { name: 'Brown', rgb: [0.4, 0.27, 0.16] },
	yellow: { name: 'Yellow', rgb: [0.95, 0.78, 0.15] }, pink: { name: 'Pink', rgb: [0.93, 0.52, 0.66] }, purple: { name: 'Purple', rgb: [0.45, 0.25, 0.6] },
	orange: { name: 'Orange', rgb: [0.95, 0.5, 0.12] }, teal: { name: 'Teal', rgb: [0.12, 0.55, 0.55] }, gold: { name: 'Gold', rgb: [0.95, 0.75, 0.25] },
	silver: { name: 'Silver', rgb: [0.78, 0.8, 0.84] },
};

const BASIC = ['white', 'black', 'grey', 'red', 'navy', 'green', 'yellow', 'pink', 'purple', 'orange', 'teal'];
export const CLOTHES: ClothType[] = [
	{ id: 'top.tee', slot: 'top', name: 'T-shirt', price: 20, icon: '\uD83D\uDC55', sleeves: 'short', colors: BASIC },
	{ id: 'top.longsleeve', slot: 'top', name: 'Long sleeve', price: 28, icon: '\uD83D\uDC55', sleeves: 'long', colors: BASIC },
	{ id: 'top.hoodie', slot: 'top', name: 'Hoodie', price: 45, icon: '\uD83E\uDDE5', sleeves: 'long', colors: BASIC },
	{ id: 'top.jacket', slot: 'top', name: 'Jacket', price: 85, icon: '\uD83E\uDDE5', sleeves: 'long', colors: ['black', 'brown', 'navy', 'green', 'khaki', 'red'] },
	{ id: 'top.tank', slot: 'top', name: 'Tank top', price: 15, icon: '\uD83C\uDFBD', sleeves: 'none', colors: BASIC },
	{ id: 'pants.jeans', slot: 'pants', name: 'Jeans', price: 40, icon: '\uD83D\uDC56', legs: 'long', colors: ['blue', 'black', 'grey', 'navy', 'white'] },
	{ id: 'pants.joggers', slot: 'pants', name: 'Joggers', price: 32, icon: '\uD83D\uDC56', legs: 'long', colors: ['grey', 'black', 'navy', 'red', 'green', 'pink'] },
	{ id: 'pants.cargo', slot: 'pants', name: 'Cargo pants', price: 38, icon: '\uD83D\uDC56', legs: 'long', colors: ['khaki', 'green', 'black', 'brown', 'grey'] },
	{ id: 'pants.shorts', slot: 'pants', name: 'Shorts', price: 22, icon: '\uD83E\uDE73', legs: 'short', colors: ['khaki', 'blue', 'black', 'grey', 'navy', 'red'] },
	{ id: 'shoes.sneakers', slot: 'shoes', name: 'Sneakers', price: 70, icon: '\uD83D\uDC5F', colors: ['white', 'black', 'red', 'grey', 'navy', 'pink'] },
	{ id: 'shoes.boots', slot: 'shoes', name: 'Boots', price: 95, icon: '\uD83E\uDD7E', colors: ['brown', 'black', 'khaki'] },
	{ id: 'shoes.slides', slot: 'shoes', name: 'Slides', price: 18, icon: '\uD83E\uDE74', colors: ['black', 'white', 'red', 'navy'] },
	{ id: 'hat.cap', slot: 'hat', name: 'Baseball cap', price: 22, icon: '\uD83E\uDDE2', colors: BASIC },
	{ id: 'hat.beanie', slot: 'hat', name: 'Beanie', price: 16, icon: '\uD83E\uDDE3', colors: BASIC },
	{ id: 'hat.bucket', slot: 'hat', name: 'Bucket hat', price: 25, icon: '\uD83D\uDC52', colors: ['white', 'black', 'khaki', 'green', 'pink'] },
	{ id: 'hat.cowboy', slot: 'hat', name: 'Cowboy hat', price: 60, icon: '\uD83E\uDD20', colors: ['brown', 'black', 'khaki', 'white'] },
	{ id: 'glasses.shades', slot: 'glasses', name: 'Sunglasses', price: 35, icon: '\uD83D\uDD76\uFE0F', colors: ['black', 'brown', 'gold', 'silver'] },
	{ id: 'chain.gold', slot: 'chain', name: 'Chain', price: 450, icon: '\uD83D\uDCFF', colors: ['gold', 'silver'] },
];
const TYPE: { [id: string]: ClothType } = {};
for (const c of CLOTHES) TYPE[c.id] = c;

const STARTER = ['top.tee:white', 'pants.jeans:blue', 'shoes.sneakers:white'];

export function parseKey(key: string): { type: ClothType; color: string } | null
{
	if (!key || typeof key !== 'string') return null;
	const i = key.indexOf(':');
	const t = TYPE[i > 0 ? key.slice(0, i) : key];
	const c = i > 0 ? key.slice(i + 1) : '';
	if (!t || !COLORS[c]) return null;
	return { type: t, color: c };
}

export function keyName(key: string): string
{
	const p = parseKey(key);
	return p ? COLORS[p.color].name + ' ' + p.type.name.toLowerCase() : key;
}

/** Vertex regions: 0 keep (head, hands), 1 torso, 2 upper arm, 3 forearm, 4 hips, 5 thigh, 6 shin, 7 foot. */
export function regionOfBone(name: string): number
{
	const n = String(name || '').toLowerCase();
	if (n.indexOf('head') >= 0 || n.indexOf('neck') >= 0 || n.indexOf('eye') >= 0 || n.indexOf('jaw') >= 0) return 0;
	if (n.indexOf('hand') >= 0 || n.indexOf('finger') >= 0 || n.indexOf('thumb') >= 0 || n.indexOf('index') >= 0 || n.indexOf('middle') >= 0 || n.indexOf('ring') >= 0 || n.indexOf('pinky') >= 0) return 0;
	if (n.indexOf('forearm') >= 0 || n.indexOf('arm_lower') >= 0 || n.indexOf('lowerarm') >= 0 || n.indexOf('elbow') >= 0) return 3;
	if (n.indexOf('arm') >= 0 || n.indexOf('shoulder') >= 0 || n.indexOf('clavicle') >= 0) return 2;
	if (n.indexOf('foot') >= 0 || n.indexOf('toe') >= 0) return 7;
	if (n.indexOf('upleg') >= 0 || n.indexOf('thigh') >= 0 || n.indexOf('leg_upper') >= 0 || n.indexOf('upperleg') >= 0) return 5;
	if (n.indexOf('leg') >= 0 || n.indexOf('calf') >= 0 || n.indexOf('shin') >= 0 || n.indexOf('knee') >= 0) return 6;
	if (n.indexOf('hip') >= 0 || n.indexOf('pelvis') >= 0 || n.indexOf('body_lower') >= 0 || n.indexOf('butt') >= 0 || n === 'root') return 4;
	return 1;
}

/** Colour of every region for an outfit (white = keep the texture). */
export function regionColors(outfit: { [slot: string]: string }): number[][]
{
	const W = [1, 1, 1];
	const top = parseKey(outfit.top), pants = parseKey(outfit.pants), shoes = parseKey(outfit.shoes);
	const tc = top ? COLORS[top.color].rgb : W, pc = pants ? COLORS[pants.color].rgb : W, sc = shoes ? COLORS[shoes.color].rgb : W;
	const sleeves = top ? top.type.sleeves : 'short', legs = pants ? pants.type.legs : 'long';
	const slides = shoes && shoes.type.id === 'shoes.slides';
	return [
		W, tc, sleeves === 'none' ? W : tc, sleeves === 'long' ? tc : W, pc, pc, legs === 'short' ? W : pc,
		slides ? [(sc[0] + 1) / 2, (sc[1] + 1) / 2, (sc[2] + 1) / 2] : sc,
	];
}

interface WardrobeState { v: number; owned: string[]; outfit: { [slot: string]: string }; saved: { name: string; outfit: { [slot: string]: string } }[]; }

export class RealismClothing implements IUpdatable
{
	public updateOrder = 5.2;
	public grid = new AnchorGrid();
	public state: WardrobeState;
	public settings: any;
	private ctx: RealismCtx;
	private world: any;
	private lookup: BuildingLookup = null;
	private prompt: JobPrompt;
	private cur: CivilAnchor = null;
	private acc = 0;
	private tmp = new THREE.Vector3();
	private anchorV = new THREE.Vector3();
	private applied: { ch: any; mesh: any; duty: boolean; sig: string } = { ch: null, mesh: null, duty: false, sig: '' };
	private attach: THREE.Object3D[] = [];
	private matCache: { [k: string]: THREE.Material } = {};

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = cfgSection(ctx, 'clothing', { enabled: true, shipping: 5, starter: STARTER });
		this.load();
		this.prompt = new JobPrompt(this.world, 'rrWardrobe');
		onCivilItem(ctx, (name, p) =>
		{
			if (!/wardrobe|dresser|closet|armoire/i.test(name)) return;
			this.grid.add({ kind: 'wardrobe', name: name, x: p.x, y: p.y, z: p.z, ry: p.ry, room: p.room });
		});
		const self = this;
		this.world.realismClothing = {
			openStore(name?: string): void { self.openStore(name || 'Clothing store'); },
			openWardrobe(): void { self.openWardrobe(); },
			wear(key: string): boolean { return self.wear(key); },
			takeOff(slot: string): boolean { return self.takeOff(slot); },
			buy(key: string, method?: string): boolean { return self.buy(key, method || 'card', 'Clothing store'); },
			owned(): string[] { return self.state.owned.slice(0); },
			outfit(): { [slot: string]: string } { return JSON.parse(JSON.stringify(self.state.outfit)); },
			saveOutfit(name: string): boolean { return self.saveOutfit(name); },
			apply(): void { self.applied.sig = ''; self.apply(true); },
			catalog: CLOTHES,
			colors: COLORS,
			system: this,
		};
		EKey.on(19, () => this.press());
		registerPhoneApp(this.world, { id: 'clothes', name: 'Clothes', icon: '&#x1F45A;', color: '#8e44ad', render: (el) => this.renderApp(el) });
	}

	// ------------------------------------------------------------------ state

	private load(): void
	{
		const s = lsGet(WARDROBE_KEY);
		const owned: string[] = [];
		const add = (k: string) => { if (parseKey(k) && owned.indexOf(k) < 0) owned.push(k); };
		const starter: string[] = this.settings.starter instanceof Array ? this.settings.starter : STARTER;
		for (const k of starter) add(k);
		if (s && s.owned instanceof Array) for (const k of s.owned) add(k);
		const outfit: { [slot: string]: string } = { top: starter[0] || null, pants: starter[1] || null, shoes: starter[2] || null, hat: null, glasses: null, chain: null };
		if (s && s.outfit && typeof s.outfit === 'object')
			for (const sl of SLOTS)
			{
				const k = s.outfit[sl];
				if (k === null && OPTIONAL[sl]) outfit[sl] = null;
				else if (owned.indexOf(k) >= 0 && parseKey(k).type.slot === sl) outfit[sl] = k;
			}
		const saved: any[] = [];
		if (s && s.saved instanceof Array) for (const o of s.saved.slice(0, 6)) if (o && typeof o.name === 'string' && o.outfit) saved.push({ name: o.name.slice(0, 24), outfit: o.outfit });
		this.state = { v: 1, owned: owned, outfit: outfit, saved: saved };
	}

	private save(): void { lsSet(WARDROBE_KEY, this.state); }

	public wear(key: string): boolean
	{
		const p = parseKey(key);
		if (!p || this.state.owned.indexOf(key) < 0) return false;
		this.state.outfit[p.type.slot] = key;
		this.save();
		this.apply(true);
		return true;
	}

	public takeOff(slot: string): boolean
	{
		if (!OPTIONAL[slot]) return false;
		this.state.outfit[slot] = null;
		this.save();
		this.apply(true);
		return true;
	}

	public buy(key: string, method: string, merchant: string, extraFee?: number): boolean
	{
		const p = parseKey(key);
		if (!p) return false;
		if (this.state.owned.indexOf(key) >= 0) return this.wear(key);
		const eco = this.world.realismEconomy;
		const price = p.type.price + (extraFee || 0);
		if (!eco || !eco.spend(price, keyName(key), merchant, method === 'cash' ? 'cash' : 'card'))
		{
			rrToast(method === 'cash' ? 'Not enough cash.' : 'Card declined.');
			return false;
		}
		this.state.owned.push(key);
		this.state.outfit[p.type.slot] = key;
		this.save();
		this.apply(true);
		civilFx(p.type.icon + ' ' + keyName(key) + ' bought and put on');
		return true;
	}

	public saveOutfit(name: string): boolean
	{
		const nm = String(name || 'Outfit ' + (this.state.saved.length + 1)).slice(0, 24);
		const o = JSON.parse(JSON.stringify(this.state.outfit));
		const i = this.state.saved.findIndex ? this.state.saved.findIndex((s) => s.name === nm) : -1;
		if (i >= 0) this.state.saved[i].outfit = o;
		else { if (this.state.saved.length >= 6) this.state.saved.shift(); this.state.saved.push({ name: nm, outfit: o }); }
		this.save();
		return true;
	}

	private wearSaved(o: { [slot: string]: string }): void
	{
		for (const sl of SLOTS)
		{
			const k = o[sl];
			if (k === null && OPTIONAL[sl]) this.state.outfit[sl] = null;
			else if (k && this.state.owned.indexOf(k) >= 0) this.state.outfit[sl] = k;
		}
		this.save();
		this.apply(true);
	}

	// ------------------------------------------------------------------ anchors

	private allowed(a: CivilAnchor): boolean
	{
		if (a.data) return a.data.ok;
		let ok = true;
		if (a.room === -7 || a.room >= 1e7) ok = true;   // club boss closet / hotel guest room
		else
		{
			if (!this.lookup) this.lookup = new BuildingLookup(this.ctx.data.buildings || []);
			const b = this.lookup.at(a.x, a.z, 0.6);
			ok = !b || (b.kind !== 'shop' && b.kind !== 'office' && b.kind !== 'civic' && b.kind !== 'warehouse') || b.sub === 'motel';
		}
		a.data = { ok: ok };
		return ok;
	}

	public update(timeStep: number, unscaled: number): void
	{
		const dt = unscaled || timeStep || 0;
		this.acc += dt;
		if (this.acc < 0.1) return;
		this.acc = 0;
		this.apply(false);
		if (this.settings.enabled === false || inputBlocked(this.world)) { this.cur = null; this.prompt.set(null); return; }
		const ch = playerChar(this.world);
		if (!ch || ch.occupyingSeat || !playerPos(this.world, this.tmp)) { this.cur = null; this.prompt.set(null); return; }
		const p = this.tmp;
		const a = this.grid.nearest(p.x, p.y, p.z, 1.8, 1.8, (q) => this.allowed(q));
		this.cur = a;
		if (!a) { this.prompt.set(null); return; }
		this.anchorV.set(a.x, a.y + 1, a.z);
		this.prompt.set([{ key: 'E', label: 'Wardrobe' }], { priority: 2, anchor: this.anchorV });
	}

	private press(): boolean
	{
		if (!this.cur || inputBlocked(this.world) || !this.prompt.active()) return false;
		this.openWardrobe();
		return true;
	}

	// ------------------------------------------------------------------ menus

	private storeSlot = 'top';
	private wardSlot = 'top';
	private pay = 'card';

	public openStore(name: string): void
	{
		const menu = CivilMenu.get(this.world);
		menu.open(() =>
		{
			const eco = this.world.realismEconomy;
			const rows: MenuRow[] = [{
				label: 'Pay with: <b>' + (this.pay === 'cash' ? '&#x1F4B5; Cash' : '&#x1F4B3; Debit card') + '</b>',
				sub: eco ? 'Cash ' + money(eco.getCash()) + ' &middot; Bank ' + money(eco.getBank()) : '', act: () => { this.pay = this.pay === 'cash' ? 'card' : 'cash'; }, keep: true,
			}];
			for (const t of CLOTHES.filter((c) => c.slot === this.storeSlot))
			{
				const have = this.state.owned.filter((k) => k.indexOf(t.id + ':') === 0).length;
				rows.push({ label: t.icon + ' ' + esc(t.name), sub: (t.colors || []).length + ' colours' + (have ? ' &middot; you own ' + have : ''), right: money(t.price), act: () => this.openColors(t, name), keep: true });
			}
			return {
				title: name, subtitle: 'Wearing: ' + esc(this.outfitLine()), rows: rows, footer: 'Bought clothes go to your wardrobe',
				tabs: SLOTS.map((s) => ({ id: s, label: SLOT_NAMES[s], on: this.storeSlot === s, act: () => { this.storeSlot = s; } })),
			};
		});
	}

	private openColors(t: ClothType, store: string): void
	{
		CivilMenu.get(this.world).open(() =>
		{
			const eco = this.world.realismEconomy;
			const rows: MenuRow[] = (t.colors || []).map((c) =>
			{
				const key = t.id + ':' + c, own = this.state.owned.indexOf(key) >= 0, rgb = COLORS[c].rgb;
				const sw = '<span class="cm-sw" style="background:rgb(' + rgb.map((v) => Math.round(v * 255)).join(',') + ')"></span> ';
				const worn = this.state.outfit[t.slot] === key;
				return {
					label: sw + esc(COLORS[c].name) + (worn ? ' <small style="display:inline;opacity:.7">(wearing)</small>' : ''),
					right: own ? 'Owned' : money(t.price), disabled: !own && !(eco && eco.canAfford(t.price, this.pay)),
					act: () => { if (own) this.wear(key); else this.buy(key, this.pay, store); }, keep: true,
				};
			});
			rows.push({ label: '&#x2039; Back to the store', act: () => this.openStore(store), keep: true });
			return { title: t.name, subtitle: money(t.price) + ' &middot; pick a colour (owned ones are free to put on)', rows: rows };
		});
	}

	public openWardrobe(): void
	{
		CivilMenu.get(this.world).open(() =>
		{
			const rows: MenuRow[] = [];
			if (this.wardSlot === 'saved')
			{
				rows.push({ label: '&#x1F4BE; Save current outfit', sub: esc(this.outfitLine()), act: () => this.saveOutfit('Outfit ' + (this.state.saved.length + 1)), keep: true });
				for (const s of this.state.saved) rows.push({ label: '&#x1F45A; ' + esc(s.name), sub: esc(SLOTS.map((sl) => s.outfit[sl] ? keyName(s.outfit[sl]) : '').filter((x) => !!x).join(', ')), act: () => this.wearSaved(s.outfit), keep: true });
			}
			else
			{
				const sl = this.wardSlot;
				if (OPTIONAL[sl]) rows.push({ label: '&#x274C; None', right: this.state.outfit[sl] ? '' : 'Wearing', act: () => this.takeOff(sl), keep: true });
				for (const k of this.state.owned)
				{
					const p = parseKey(k);
					if (!p || p.type.slot !== sl) continue;
					const rgb = COLORS[p.color].rgb;
					rows.push({
						label: '<span class="cm-sw" style="background:rgb(' + rgb.map((v) => Math.round(v * 255)).join(',') + ')"></span> ' + p.type.icon + ' ' + esc(keyName(k)),
						right: this.state.outfit[sl] === k ? 'Wearing' : '', act: () => this.wear(k), keep: true,
					});
				}
				if (rows.length === (OPTIONAL[sl] ? 1 : 0)) rows.push({ label: 'Nothing yet. Buy some at a clothing store or in the Clothes app.' });
			}
			const tabs = SLOTS.map((s) => ({ id: s, label: SLOT_NAMES[s], on: this.wardSlot === s, act: () => { this.wardSlot = s; } }));
			tabs.push({ id: 'saved', label: 'Outfits', on: this.wardSlot === 'saved', act: () => { this.wardSlot = 'saved'; } });
			const duty = this.onDuty() ? ' &middot; <b>on duty: uniform shows until you clock out</b>' : '';
			return { title: 'Wardrobe', subtitle: 'Wearing: ' + esc(this.outfitLine()) + duty, rows: rows, tabs: tabs };
		});
	}

	public outfitLine(): string
	{
		return SLOTS.map((s) => this.state.outfit[s] ? keyName(this.state.outfit[s]) : '').filter((x) => !!x).join(', ') || 'nothing special';
	}

	// ------------------------------------------------------------------ phone app (VeranoThreads)

	private appSlot = 'top';
	private appMsg = '';
	private appColor: { [id: string]: string } = {};

	private renderApp(el: HTMLElement): void
	{
		const ship = Math.max(0, +this.settings.shipping || 0);
		let h = '<div class="rr-pa"><div class="rr-dim">VeranoThreads &middot; shipping ' + money(ship) + ' &middot; delivered to your wardrobe</div>';
		h += '<div class="rr-pa-btns" style="flex-wrap:wrap">' + SLOTS.map((s) => '<button class="rr-pa-btn' + (this.appSlot === s ? ' rr-on' : '') + '" data-c="slot" data-a="' + s + '">' + SLOT_NAMES[s] + '</button>').join('') + '</div>';
		if (this.appMsg) h += '<div class="rr-dim" style="margin:5px 0">' + esc(this.appMsg) + '</div>';
		for (const t of CLOTHES.filter((c) => c.slot === this.appSlot))
		{
			const cols = t.colors || [];
			const sel = this.appColor[t.id] && cols.indexOf(this.appColor[t.id]) >= 0 ? this.appColor[t.id] : cols[0];
			const key = t.id + ':' + sel, own = this.state.owned.indexOf(key) >= 0;
			h += '<div style="padding:6px 2px;border-bottom:1px solid rgba(255,255,255,0.08)"><div class="rr-pa-row"><span>' + t.icon + ' ' + esc(t.name) + '</span><b>' + money(t.price) + '</b></div><div style="margin:4px 0">';
			for (const c of cols)
			{
				const rgb = COLORS[c].rgb;
				h += '<button data-c="color" data-a="' + t.id + ':' + c + '" title="' + esc(COLORS[c].name) + '" style="width:20px;height:20px;border-radius:5px;margin:1px;cursor:pointer;border:' +
					(c === sel ? '2px solid #f2c230' : '1px solid rgba(255,255,255,.3)') + ';background:rgb(' + rgb.map((v) => Math.round(v * 255)).join(',') + ')"></button>';
			}
			h += '</div><button class="rr-pa-btn' + (own ? '' : ' rr-go') + '" data-c="' + (own ? 'wear' : 'buy') + '" data-a="' + key + '">' + (own ? 'Owned &middot; put on' : 'Buy ' + esc(COLORS[sel].name)) + '</button></div>';
		}
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			this.appMsg = '';
			if (act === 'slot') this.appSlot = arg;
			else if (act === 'color') { const p = parseKey(arg); if (p) this.appColor[p.type.id] = p.color; }
			else if (act === 'wear') { this.wear(arg); this.appMsg = 'Wearing ' + keyName(arg) + '.'; }
			else if (act === 'buy') { this.appMsg = this.buy(arg, 'card', 'VeranoThreads', ship) ? keyName(arg) + ' delivered and put on.' : 'Card declined.'; }
			this.renderApp(el);
		});
	}

	// ------------------------------------------------------------------ applying to the model

	private onDuty(): boolean
	{
		const j = this.world.realismJobs;
		try { return !!(j && j.state && j.state.onDuty && j.department && j.department()); } catch (e) { return false; }
	}

	private skinned(ch: any): any[]
	{
		const out: any[] = [];
		try { ch.traverse((o: any) => { if (o.isSkinnedMesh && o.geometry && !o.userData.rrNoClothes) out.push(o); }); } catch (e) { /* ignore */ }
		return out;
	}

	/** Puts the outfit on the current player model (force: outfit changed). Cheap when nothing changed. */
	public apply(force: boolean): void
	{
		if (this.settings.enabled === false) return;
		const ch = playerChar(this.world);
		if (!ch) return;
		const meshes = this.skinned(ch);
		if (!meshes.length) return;
		const duty = this.onDuty();
		const sig = JSON.stringify(this.state.outfit) + duty;
		if (!force && this.applied.ch === ch && this.applied.mesh === meshes[0] && this.applied.sig === sig) return;
		const cols = duty ? [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]] : regionColors(this.state.outfit);
		for (const m of meshes) this.paint(m, cols);
		this.applied = { ch: ch, mesh: meshes[0], duty: duty, sig: sig };
		this.attachments(ch, meshes[0], duty);
	}

	private paint(mesh: any, cols: number[][]): void
	{
		let ud = mesh.userData.rrCloth;
		if (!ud)
		{
			mesh.geometry = mesh.geometry.clone();   // own copy (the model's geometry is shared with other characters)
			ud = mesh.userData.rrCloth = { regions: this.regions(mesh) };
		}
		const g = mesh.geometry;
		const n = ud.regions.length;
		let col = g.getAttribute('color');
		if (!col || col.count !== n) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); g.setAttribute('color', col); }
		const arr = col.array;
		for (let i = 0; i < n; i++) { const c = cols[ud.regions[i]]; arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2]; }
		col.needsUpdate = true;
		const mats: any[] = mesh.material instanceof Array ? mesh.material : [mesh.material];
		for (const m of mats)
		{
			if (!m || m.userData && m.userData.rrVC) continue;
			m.vertexColors = (THREE as any).VertexColors !== undefined ? (THREE as any).VertexColors : true;
			m.needsUpdate = true;
			if (m.userData) m.userData.rrVC = true;
		}
	}

	private regions(mesh: any): Uint8Array
	{
		const g = mesh.geometry;
		const pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
		const n = pos ? pos.count : 0;
		const out = new Uint8Array(n);
		const bones: any[] = mesh.skeleton ? mesh.skeleton.bones : [];
		let minY = 1e9, maxY = -1e9;
		for (let i = 0; i < n; i++) { const y = pos.getY(i); if (y < minY) minY = y; if (y > maxY) maxY = y; }
		const H = Math.max(1e-4, maxY - minY);
		const boneRegion: number[] = bones.map((b: any) => regionOfBone(b.name));
		const named = bones.length > 0 && bones.some((b: any) => /head|leg|arm|spine|hip/i.test(b.name));
		for (let i = 0; i < n; i++)
		{
			const fy = (pos.getY(i) - minY) / H;
			let r: number;
			if (named && si && sw)
			{
				let bi = 0, bw = -1;
				for (let k = 0; k < 4; k++) { const wv = sw.array[i * sw.itemSize + k]; if (wv > bw) { bw = wv; bi = si.array[i * si.itemSize + k]; } }
				r = boneRegion[bi] !== undefined ? boneRegion[bi] : 1;
				if (r === 6 && fy < 0.07) r = 7;   // boxman: feet are the bottom of the lower leg
			}
			else r = fy < 0.06 ? 7 : fy < 0.28 ? 6 : fy < 0.45 ? 5 : fy < 0.52 ? 4 : fy < 0.83 ? 1 : 0;
			out[i] = r;
		}
		return out;
	}

	private mat(rgb: number[]): THREE.Material
	{
		const k = rgb.join(',');
		if (!this.matCache[k])
		{
			const m: any = new THREE.MeshLambertMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]) });
			m.name = 'rrClothAcc';
			try { this.world.sky.csm.setupMaterial(m); } catch (e) { /* no csm */ }
			this.matCache[k] = m;
		}
		return this.matCache[k];
	}

	private findBone(mesh: any, re: RegExp): any
	{
		const bones: any[] = mesh && mesh.skeleton ? mesh.skeleton.bones : [];
		for (const b of bones) if (re.test(b.name)) return b;
		return null;
	}

	/** Hat / glasses / chain meshes on the head / neck bone. */
	private attachments(ch: any, mesh: any, duty: boolean): void
	{
		for (const o of this.attach) if (o.parent) o.parent.remove(o);
		this.attach = [];
		if (duty) return;
		const head = this.findBone(mesh, /head(?!top|_end)/i) || this.findBone(mesh, /head/i);
		if (!head) return;
		const neck = this.findBone(mesh, /neck/i) || head;
		try
		{
			ch.updateMatrixWorld(true);
			const box = new THREE.Box3().setFromObject(ch.modelContainer || ch);
			const height = Math.max(0.5, Math.min(3, box.max.y - box.min.y || 1.75));
			const k = height / 1.75;
			const hp = new THREE.Vector3(); head.getWorldPosition(hp);
			const cq = new THREE.Quaternion(); (ch.modelContainer || ch).getWorldQuaternion(cq);
			const up = new THREE.Vector3(0, 1, 0), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(cq);
			fwd.y = 0; if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, 1); fwd.normalize();
			// top of the head: the model's bounding box top when the head bone is near it, else bone + 0.2 m
			const top = Math.min(box.max.y, hp.y + 0.26 * k) > hp.y + 0.08 * k ? Math.min(box.max.y, hp.y + 0.26 * k) : hp.y + 0.2 * k;
			const place = (obj: THREE.Object3D, bone: any, wp: THREE.Vector3) =>
			{
				const bq = new THREE.Quaternion(); bone.getWorldQuaternion(bq);
				const bs = new THREE.Vector3(); bone.getWorldScale(bs);
				const local = wp.clone(); bone.worldToLocal(local);
				obj.position.copy(local);
				obj.quaternion.copy(bq.clone().inverse().multiply(cq));
				obj.scale.set(k / (bs.x || 1), k / (bs.y || 1), k / (bs.z || 1));
				bone.add(obj);
				obj.traverse((o: any) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
				this.attach.push(obj);
			};
			const hat = parseKey(this.state.outfit.hat);
			if (hat) place(this.hatMesh(hat.type.id, COLORS[hat.color].rgb), head, new THREE.Vector3(hp.x, top - 0.07 * k, hp.z).addScaledVector(fwd, 0.005 * k));
			const gl = parseKey(this.state.outfit.glasses);
			if (gl) place(this.glassesMesh(COLORS[gl.color].rgb), head, new THREE.Vector3(hp.x, top - 0.115 * k, hp.z).addScaledVector(fwd, 0.095 * k));
			const chn = parseKey(this.state.outfit.chain);
			if (chn)
			{
				const np = new THREE.Vector3(); neck.getWorldPosition(np);
				place(this.chainMesh(COLORS[chn.color].rgb), neck, np.addScaledVector(up, -0.05 * k).addScaledVector(fwd, 0.035 * k));
			}
		}
		catch (e) { console.warn('[Realism] clothing accessories failed', e); }
	}

	/** Low-poly hats, ~1.75 m person scale, origin at the hat's inner rim centre, +z forward. */
	private hatMesh(id: string, rgb: number[]): THREE.Object3D
	{
		const g = new THREE.Group();
		const m = this.mat(rgb), dark = this.mat([rgb[0] * 0.7, rgb[1] * 0.7, rgb[2] * 0.7]);
		const dome = (r: number, hScale: number, mat: THREE.Material) =>
		{
			const d = new THREE.Mesh(new THREE.SphereBufferGeometry(r, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), mat);
			d.scale.set(1, hScale, 1.08);
			return d;
		};
		if (id === 'hat.cap')
		{
			g.add(dome(0.105, 0.85, m));
			const brim = new THREE.Mesh(new THREE.BoxBufferGeometry(0.17, 0.012, 0.1), dark); brim.position.set(0, 0.006, 0.12); brim.rotation.x = 0.12; g.add(brim);
		}
		else if (id === 'hat.beanie')
		{
			const d = dome(0.108, 1.15, m); d.position.y = -0.01; g.add(d);
			const cuff = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.11, 0.112, 0.04, 12, 1, true), dark); cuff.position.y = 0.005; cuff.scale.z = 1.08; g.add(cuff);
		}
		else if (id === 'hat.bucket')
		{
			const crown = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.085, 0.11, 0.1, 12), m); crown.position.y = 0.04; g.add(crown);
			const brim = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.16, 0.17, 0.012, 14), dark); brim.position.y = -0.005; g.add(brim);
		}
		else
		{
			const crown = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.075, 0.1, 0.12, 10), m); crown.position.y = 0.055; g.add(crown);
			const brim = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.22, 0.22, 0.012, 16), m); brim.scale.set(1, 1, 0.8); g.add(brim);
			const band = new THREE.Mesh(new THREE.CylinderBufferGeometry(0.098, 0.1, 0.02, 10, 1, true), dark); band.position.y = 0.01; g.add(band);
		}
		return g;
	}

	private glassesMesh(rgb: number[]): THREE.Object3D
	{
		const g = new THREE.Group();
		const frame = this.mat(rgb), lens = this.mat([0.04, 0.05, 0.07]);
		for (let s = -1; s <= 1; s += 2)
		{
			const l = new THREE.Mesh(new THREE.BoxBufferGeometry(0.055, 0.035, 0.006), lens); l.position.set(0.035 * s, 0, 0); g.add(l);
			const arm = new THREE.Mesh(new THREE.BoxBufferGeometry(0.004, 0.006, 0.1), frame); arm.position.set(0.066 * s, 0.008, -0.05); g.add(arm);
		}
		const bridge = new THREE.Mesh(new THREE.BoxBufferGeometry(0.03, 0.006, 0.006), frame); bridge.position.y = 0.01; g.add(bridge);
		return g;
	}

	private chainMesh(rgb: number[]): THREE.Object3D
	{
		const t = new THREE.Mesh(new THREE.TorusBufferGeometry(0.085, 0.007, 4, 18), this.mat(rgb));
		t.rotation.x = Math.PI / 2 - 0.35;
		t.scale.set(1, 1.15, 1);
		const g = new THREE.Group(); g.add(t);
		return g;
	}
}

export function buildClothing(ctx: RealismCtx): RealismClothing
{
	const w: any = ctx.world;
	if (w.realismClothingImpl) return w.realismClothingImpl;
	const c = new RealismClothing(ctx);
	w.realismClothingImpl = c;
	w.registerUpdatable(c);
	return c;
}
