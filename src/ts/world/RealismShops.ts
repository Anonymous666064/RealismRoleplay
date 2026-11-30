/*
 * RealismShops.ts
 * ---------------
 * Developer C: buying food and drinks.
 *
 *  - 24/7 stores, markets, corner stores and gas-station marts: [E] "Shop" at the checkout counter or
 *    a drinks cooler opens the store menu (snacks, drinks, sandwiches, coffee).
 *  - Restaurants (NOODLE HOUSE, TACOS, PIZZA, WINGS), the diner and cafes: [E] "Order" at the counter
 *    for takeout. Every restaurant has its own menu by its sign.
 *  - Pay by debit card (bank) or cash (RealismEconomy.spend); the choice is remembered. Bought items go
 *    into the inventory (RealismInventory, ids 'food.*').
 *  - Eat / drink: from the store menu or the phone Food app (Bag tab).
 *    A short floating "eating" effect and a small top-up of hunger / thirst / energy through
 *    RealismNeeds, only when that system exists and is enabled. Nothing punishes you for not eating.
 *  - Phone Food app: your bag + food delivery from a restaurant (delivery fee, arrives after a short
 *    wait, goes into your bag).
 *
 * Anchors come from the interiors as they are built (installCivilSink -> 'checkout', 'receptionDesk',
 * 'cooler', 'clothesRack'); the store type is the building's interior type (sub). Clothing store
 * counters / racks open RealismClothing's store.
 *
 * Config (realism-config.js, optional):  shops: { enabled: true, needsScale: 1, deliveryFee: 5, deliverySeconds: [40, 90] }
 * localStorage 'realism.shops.v1' = { v: 1, pay: 'card' | 'cash', spent: number, bought: number, order: {...} | null }
 * API (world as any).realismShops = { open(kind, name?), consume(id), isConsumable(id), items(kind), stores(),
 *      orderDelivery(restaurantKind, itemId, qty), catalog }
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import { buildInventory } from './RealismInventory';
import {
	AnchorGrid, CivilAnchor, BuildingLookup, CivilMenu, MenuRow, EKey, onCivilItem, cfgSection, lsGet, lsSet, esc, money, civilFx, rrToast,
	playerChar, playerPos, inputBlocked, registerPhoneApp, bindClicks, refreshPhoneApp, hash01,
} from './RealismCivilCommon';
import { JobPrompt } from './RealismWorkTasks';

export const SHOPS_KEY = 'realism.shops.v1';

export interface FoodItem { id: string; name: string; icon: string; price: number; hunger?: number; thirst?: number; energy?: number; drink?: boolean; }

function F(id: string, name: string, icon: string, price: number, hunger: number, thirst: number, energy: number, drink?: boolean): FoodItem
{
	return { id: 'food.' + id, name: name, icon: icon, price: price, hunger: hunger, thirst: thirst, energy: energy, drink: !!drink };
}

/** Menus by store kind. */
export const CATALOG: { [kind: string]: { title: string; verb: string; items: FoodItem[] } } = {
	market: { title: '24/7 Market', verb: 'Shop', items: [
		F('water', 'Bottled water', '\uD83D\uDCA7', 2, 0, 35, 0, true), F('soda', 'Soda', '\uD83E\uDD64', 3, 0, 25, 5, true),
		F('energy', 'Energy drink', '\u26A1', 4, 0, 12, 22, true), F('coffee', 'Coffee to go', '\u2615', 3, 0, 8, 15, true),
		F('chips', 'Chips', '\uD83E\uDD54', 3, 12, -3, 0), F('candy', 'Candy bar', '\uD83C\uDF6B', 2, 10, 0, 6),
		F('sandwich', 'Deli sandwich', '\uD83E\uDD6A', 7, 35, 0, 0), F('hotdog', 'Hot dog', '\uD83C\uDF2D', 5, 28, 0, 0),
		F('cupnoodles', 'Cup noodles', '\uD83C\uDF5C', 4, 30, -2, 0), F('banana', 'Banana', '\uD83C\uDF4C', 1, 10, 2, 3),
	] },
	noodle: { title: 'Noodle House', verb: 'Order', items: [
		F('ramen', 'Tonkotsu ramen', '\uD83C\uDF5C', 12, 55, 10, 0), F('padthai', 'Pad thai', '\uD83C\uDF5D', 11, 50, 0, 0),
		F('dumplings', 'Dumplings (6)', '\uD83E\uDD5F', 8, 30, 0, 0), F('friedrice', 'Fried rice', '\uD83C\uDF5A', 9, 40, -2, 0),
		F('bubbletea', 'Bubble tea', '\uD83E\uDDCB', 6, 5, 30, 4, true), F('greentea', 'Green tea', '\uD83C\uDF75', 3, 0, 25, 6, true),
	] },
	tacos: { title: 'Tacos', verb: 'Order', items: [
		F('tacos', 'Taco plate (3)', '\uD83C\uDF2E', 9, 42, 0, 0), F('burrito', 'Burrito', '\uD83C\uDF2F', 10, 50, 0, 0),
		F('quesadilla', 'Quesadilla', '\uD83E\uDDC0', 8, 36, 0, 0), F('nachos', 'Nachos', '\uD83C\uDF7F', 6, 25, -3, 0),
		F('horchata', 'Horchata', '\uD83E\uDD5B', 4, 4, 28, 0, true), F('jarritos', 'Jarritos', '\uD83E\uDD64', 3, 0, 26, 4, true),
	] },
	pizza: { title: 'Pizza', verb: 'Order', items: [
		F('pizzaslice', 'Pizza slice', '\uD83C\uDF55', 4, 22, -2, 0), F('pizza', 'Whole pizza', '\uD83C\uDF55', 16, 70, -4, 0),
		F('garlicknots', 'Garlic knots', '\uD83E\uDD56', 5, 20, 0, 0), F('calzone', 'Calzone', '\uD83E\uDD5F', 9, 45, 0, 0),
		F('soda2', 'Fountain soda', '\uD83E\uDD64', 3, 0, 28, 5, true),
	] },
	wings: { title: 'Wings', verb: 'Order', items: [
		F('wings6', 'Wings (6)', '\uD83C\uDF57', 9, 35, -3, 0), F('wings12', 'Wings (12)', '\uD83C\uDF57', 15, 60, -5, 0),
		F('fries', 'Fries', '\uD83C\uDF5F', 4, 18, -3, 0), F('lemonade', 'Lemonade', '\uD83C\uDF4B', 3, 0, 30, 3, true),
	] },
	diner: { title: 'Diner', verb: 'Order', items: [
		F('burger', 'Cheeseburger', '\uD83C\uDF54', 10, 48, 0, 0), F('pancakes', 'Pancakes', '\uD83E\uDD5E', 8, 40, 0, 5),
		F('eggs', 'Eggs & bacon', '\uD83C\uDF73', 9, 42, 0, 4), F('fries2', 'Fries', '\uD83C\uDF5F', 4, 18, -3, 0),
		F('milkshake', 'Milkshake', '\uD83E\uDD64', 6, 10, 25, 0, true), F('coffee2', 'Diner coffee', '\u2615', 3, 0, 10, 16, true),
	] },
	cafe: { title: 'Cafe', verb: 'Order', items: [
		F('latte', 'Latte', '\u2615', 5, 2, 15, 18, true), F('icedcoffee', 'Iced coffee', '\uD83E\uDDCB', 5, 0, 22, 18, true),
		F('croissant', 'Croissant', '\uD83E\uDD50', 4, 18, 0, 0), F('muffin', 'Blueberry muffin', '\uD83E\uDDC1', 3, 16, 0, 3),
		F('bagel', 'Bagel & cream cheese', '\uD83E\uDD6F', 5, 25, 0, 0), F('tea', 'Tea', '\uD83C\uDF75', 3, 0, 22, 6, true),
	] },
};

const RESTAURANT_KINDS = ['tacos', 'pizza', 'noodle', 'wings'];

/** The store kind of a building, or '' when it sells no food (clothing -> 'clothing'). */
export function storeKind(b: any): string
{
	if (!b) return '';
	const sub = b.sub || '', label = String(b.signName || b.label || '').toUpperCase();
	if (sub === 'clothing') return 'clothing';
	if (sub === 'market' || sub === 'convenience' || sub === 'gas' || label.indexOf('24/7') >= 0) return 'market';
	if (sub === 'diner') return 'diner';
	if (sub === 'cafe') return 'cafe';
	if (sub === 'restaurant')
	{
		if (label.indexOf('NOODLE') >= 0) return 'noodle';
		if (label.indexOf('TACO') >= 0) return 'tacos';
		if (label.indexOf('PIZZA') >= 0) return 'pizza';
		if (label.indexOf('WING') >= 0) return 'wings';
		return RESTAURANT_KINDS[Math.floor(hash01('r' + Math.round(b.x) + ',' + Math.round(b.z)) * 4) % 4];
	}
	return '';
}

export function storeName(b: any, kind: string): string
{
	const sign = b && (b.signName || b.label);
	if (sign) return String(sign).replace(/\b\w+/g, (w: string) => w === '24/7' ? w : w.charAt(0) + w.slice(1).toLowerCase());
	const c = CATALOG[kind];
	return c ? c.title : 'Store';
}

const ALL: { [id: string]: FoodItem } = {};
for (const k in CATALOG) if (CATALOG.hasOwnProperty(k)) for (const it of CATALOG[k].items) ALL[it.id] = it;

export class RealismShops implements IUpdatable
{
	public updateOrder = 5.1;
	public grid = new AnchorGrid();
	public settings: any;
	public state: { v: number; pay: string; spent: number; bought: number; order: any };
	private ctx: RealismCtx;
	private world: any;
	private lookup: BuildingLookup = null;
	private prompt: JobPrompt;
	private cur: CivilAnchor = null;
	private acc = 0;
	private tmp = new THREE.Vector3();
	private anchorV = new THREE.Vector3();
	private eating = 0;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = cfgSection(ctx, 'shops', { enabled: true, needsScale: 1, deliveryFee: 5, deliverySeconds: [40, 90] });
		const s = lsGet(SHOPS_KEY);
		this.state = { v: 1, pay: s && s.pay === 'cash' ? 'cash' : 'card', spent: s && +s.spent || 0, bought: s && +s.bought || 0, order: s && s.order || null };
		this.prompt = new JobPrompt(this.world, 'rrShop');
		try { buildInventory(ctx); } catch (e) { /* inventory may already exist */ }
		this.defineItems();
		onCivilItem(ctx, (name, p) =>
		{
			let kind = '';
			if (name === 'checkout' || name === 'receptionDesk') kind = 'counter';
			else if (name === 'cooler') kind = 'cooler';
			else if (name === 'clothesRack') kind = 'rack';
			if (!kind) return;
			this.grid.add({ kind: kind, name: name, x: p.x, y: p.y, z: p.z, ry: p.ry, room: p.room });
		});
		const self = this;
		this.world.realismShops = {
			open(kind: string, name?: string): boolean { return self.openStore(kind, name || (CATALOG[kind] ? CATALOG[kind].title : 'Store')); },
			consume(id: string): boolean { return self.consume(id); },
			isConsumable(id: string): boolean { return !!ALL[id]; },
			items(kind: string): FoodItem[] { return CATALOG[kind] ? CATALOG[kind].items.slice(0) : []; },
			stores(): Array<{ kind: string; name: string; x: number; z: number }> { return self.stores(); },
			orderDelivery(kind: string, id: string, qty?: number): { ok: boolean; message: string } { return self.orderDelivery(kind, id, qty || 1); },
			catalog: CATALOG,
			system: this,
		};
		EKey.on(20, () => this.press());
		registerPhoneApp(this.world, { id: 'food', name: 'Food', icon: '&#x1F354;', color: '#e67e22', render: (el) => this.renderApp(el), tick: (el, n) => { if (n % 4 === 0 && this.state.order) this.renderApp(el); } });
	}

	private defineItems(): void
	{
		const inv = this.world.realismInventory;
		if (!inv || typeof inv.define !== 'function') return;
		for (const id in ALL) if (ALL.hasOwnProperty(id)) { const it = ALL[id]; try { inv.define(id, { name: it.name, icon: it.icon, legal: true, value: it.price }); } catch (e) { /* ignore */ } }
	}

	private save(): void { lsSet(SHOPS_KEY, this.state); }

	// ------------------------------------------------------------------ anchors -> stores

	private resolve(a: CivilAnchor): void
	{
		if (a.b !== undefined) return;
		if (!this.lookup) this.lookup = new BuildingLookup(this.ctx.data.buildings || []);
		const b = this.lookup.at(a.x, a.z, 0.6);
		a.b = b || null;
		const k = storeKind(b);
		a.data = { store: k && (a.kind !== 'rack' || k === 'clothing') && (a.kind !== 'cooler' || k === 'market') ? k : '' };
		if (a.data.store) a.data.name = storeName(b, a.data.store);
	}

	public stores(): Array<{ kind: string; name: string; x: number; z: number }>
	{
		const out: any[] = [], seen: any = {};
		for (let i = 0; i < this.grid.list.length; i++)
		{
			const a = this.grid.list[i];
			if (a.kind !== 'counter') continue;
			this.resolve(a);
			if (!a.data.store || !a.b || seen[a.b.x + ',' + a.b.z]) continue;
			seen[a.b.x + ',' + a.b.z] = true;
			out.push({ kind: a.data.store, name: a.data.name, x: a.b.x, z: a.b.z });
		}
		return out;
	}

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number, unscaled: number): void
	{
		const dt = unscaled || timeStep || 0;
		this.checkDelivery();
		if (this.eating > 0) this.eating -= dt;
		this.acc += dt;
		if (this.acc < 0.1) return;
		this.acc = 0;
		if (this.settings.enabled === false || inputBlocked(this.world)) { this.cur = null; this.prompt.set(null); return; }
		const ch = playerChar(this.world);
		if (!ch || ch.occupyingSeat || !playerPos(this.world, this.tmp)) { this.cur = null; this.prompt.set(null); return; }
		const p = this.tmp;
		const a = this.grid.nearest(p.x, p.y, p.z, 2.0, 1.8, (q) => { this.resolve(q); return !!q.data.store; });
		this.cur = a;
		if (!a) { this.prompt.set(null); return; }
		const kind = a.data.store;
		const verb = kind === 'clothing' ? 'Browse clothes' : (CATALOG[kind] ? CATALOG[kind].verb : 'Shop');
		this.anchorV.set(a.x, a.y + 1, a.z);
		this.prompt.set([{ key: 'E', label: verb + ': ' + a.data.name }], { priority: 2, anchor: this.anchorV });
	}

	public press(): boolean
	{
		const a = this.cur;
		if (!a || inputBlocked(this.world) || !this.prompt.active()) return false;
		return this.openStore(a.data.store, a.data.name);
	}

	// ------------------------------------------------------------------ store menu

	public openStore(kind: string, name: string): boolean
	{
		if (kind === 'clothing')
		{
			const cl = this.world.realismClothing;
			if (cl && typeof cl.openStore === 'function') { cl.openStore(name); return true; }
			rrToast('The clothing store is closed.');
			return true;
		}
		const cat = CATALOG[kind];
		if (!cat) return false;
		const menu = CivilMenu.get(this.world);
		menu.open(() =>
		{
			const eco = this.world.realismEconomy;
			const rows: MenuRow[] = [];
			rows.push({
				label: 'Pay with: <b>' + (this.state.pay === 'cash' ? '&#x1F4B5; Cash' : '&#x1F4B3; Debit card') + '</b>',
				sub: eco ? 'Cash ' + money(eco.getCash()) + ' &middot; Bank ' + money(eco.getBank()) : 'Banking unavailable',
				act: () => { this.state.pay = this.state.pay === 'cash' ? 'card' : 'cash'; this.save(); }, keep: true,
			});
			for (const it of cat.items)
			{
				const can = !!eco && eco.canAfford(it.price, this.state.pay);
				rows.push({
					label: it.icon + ' ' + esc(it.name), sub: this.effectText(it) + ' &middot; in bag: ' + this.count(it.id), right: money(it.price), disabled: !can,
					act: () => { this.buy(it, 1, name); }, keep: true,
				});
			}
			rows.push({ label: '&#x1F37D;&#xFE0F; Eat or drink from your bag', sub: this.bagFood().length ? this.bagFood().length + ' kinds of food & drinks' : 'Your bag has no food', disabled: !this.bagFood().length, act: () => this.openBag(), keep: true });
			return { title: name, subtitle: kind === 'market' ? 'Snacks, drinks and quick bites' : 'Takeout counter', rows: rows, footer: '1-9 to buy' };
		});
		return true;
	}

	public effectText(it: FoodItem): string
	{
		const p: string[] = [];
		if (it.hunger) p.push((it.hunger > 0 ? '+' : '') + it.hunger + ' hunger');
		if (it.thirst) p.push((it.thirst > 0 ? '+' : '') + it.thirst + ' thirst');
		if (it.energy) p.push('+' + it.energy + ' energy');
		return p.join(', ');
	}

	private count(id: string): number { const inv = this.world.realismInventory; return inv && typeof inv.count === 'function' ? inv.count(id) : 0; }

	public buy(it: FoodItem, qty: number, merchant: string): boolean
	{
		const eco = this.world.realismEconomy, inv = this.world.realismInventory;
		if (!eco || !inv) { rrToast('Can\'t pay right now.'); return false; }
		const total = it.price * qty;
		if (!eco.spend(total, it.name + (qty > 1 ? ' x' + qty : ''), merchant, this.state.pay))
		{
			rrToast(this.state.pay === 'cash' ? 'Not enough cash.' : 'Card declined.');
			return false;
		}
		inv.add(it.id, qty);
		this.state.spent += total; this.state.bought += qty; this.save();
		civilFx(it.icon + ' ' + it.name + ' added to your bag');
		try { const ev = this.world.realismEvents; if (ev && typeof ev.emit === 'function') ev.emit('shop.buy', { id: it.id, qty: qty, total: total, merchant: merchant }); } catch (e) { /* ignore */ }
		return true;
	}

	private bagFood(): FoodItem[]
	{
		const inv = this.world.realismInventory;
		if (!inv || typeof inv.list !== 'function') return [];
		return inv.list().filter((r: any) => !!ALL[r.id] && r.qty > 0).map((r: any) => ALL[r.id]);
	}

	public openBag(): void
	{
		CivilMenu.get(this.world).open(() =>
		{
			const rows: MenuRow[] = this.bagFood().map((it) => ({
				label: it.icon + ' ' + esc(it.name) + ' <small style="display:inline;opacity:.7">&times;' + this.count(it.id) + '</small>', sub: this.effectText(it),
				right: it.drink ? 'Drink' : 'Eat', act: () => { this.consume(it.id); }, keep: true,
			}));
			return { title: 'Your bag', subtitle: this.needsLine(), rows: rows };
		});
	}

	private needsLine(): string
	{
		const n = this.world.realismNeeds;
		if (!n || typeof n.get !== 'function' || n.enabled === false) return 'Food & drinks';
		return 'Hunger ' + Math.round(n.get('hunger')) + ' &middot; Thirst ' + Math.round(n.get('thirst')) + ' &middot; Energy ' + Math.round(n.get('energy'));
	}

	/** Eats / drinks one item from the inventory. */
	public consume(id: string): boolean
	{
		const it = ALL[id];
		const inv = this.world.realismInventory;
		if (!it || !inv || !(inv.count(id) > 0)) return false;
		if (this.eating > 0) { rrToast('Still ' + (it.drink ? 'drinking' : 'eating') + '...'); return false; }
		if (!inv.remove(id, 1)) return false;
		this.eating = 1.2;
		const n = this.world.realismNeeds;
		const k = +this.settings.needsScale || 1;
		if (n && typeof n.add === 'function' && n.enabled !== false)
		{
			if (it.hunger) n.add('hunger', it.hunger * k);
			if (it.thirst) n.add('thirst', it.thirst * k);
			if (it.energy) n.add('energy', it.energy * k);
		}
		civilFx(it.icon + ' ' + (it.drink ? 'Drinking ' : 'Eating ') + it.name.toLowerCase() + '... ' + (this.effectText(it) || 'tasty'), 1800);
		this.munch(it.drink);
		refreshPhoneApp(this.world, 'food');
		return true;
	}

	/** A short bob of the camera-facing player (cheap stand-in for an eating animation). */
	private munch(drink: boolean): void
	{
		const ch = playerChar(this.world);
		if (!ch || !ch.modelContainer) return;
		const m = ch.modelContainer;
		const base = m.rotation.x;
		let t = 0;
		const step = () =>
		{
			t += 0.05;
			m.rotation.x = base + Math.sin(t * (drink ? 6 : 12)) * (drink ? -0.06 : 0.035);
			if (t < 1.1) setTimeout(step, 50); else m.rotation.x = base;
		};
		try { setTimeout(step, 50); } catch (e) { /* headless */ }
	}

	// ------------------------------------------------------------------ delivery (phone)

	public orderDelivery(kind: string, id: string, qty: number): { ok: boolean; message: string }
	{
		const cat = CATALOG[kind];
		const it = cat ? cat.items.filter((x) => x.id === id)[0] : null;
		if (!it) return { ok: false, message: 'Not on the menu.' };
		if (this.state.order) return { ok: false, message: 'You already have an order on the way.' };
		const eco = this.world.realismEconomy;
		const fee = Math.max(0, +this.settings.deliveryFee || 0);
		const total = it.price * qty + fee;
		if (!eco || !eco.spend(total, it.name + ' x' + qty + ' (delivery)', cat.title + ' via VeranoEats', 'card')) return { ok: false, message: 'Card declined.' };
		const r = this.settings.deliverySeconds instanceof Array ? this.settings.deliverySeconds : [40, 90];
		const secs = r[0] + Math.random() * Math.max(0, r[1] - r[0]);
		this.state.order = { id: it.id, qty: qty, from: cat.title, due: Date.now() + secs * 1000 };
		this.state.spent += total; this.save();
		return { ok: true, message: 'Ordered! Arrives in about ' + Math.round(secs) + ' s.' };
	}

	private checkDelivery(): void
	{
		const o = this.state.order;
		if (!o || Date.now() < o.due) return;
		const inv = this.world.realismInventory;
		if (!inv) return;
		inv.add(o.id, o.qty);
		this.state.order = null; this.save();
		const it = ALL[o.id];
		rrToast('\uD83D\uDEF5 Your VeranoEats order from ' + o.from + ' arrived: ' + (it ? it.name : o.id) + ' x' + o.qty + ' (in your bag).', 4200);
		refreshPhoneApp(this.world, 'food');
	}

	private appTab = 'bag';
	private appKind = 'noodle';
	private appMsg = '';

	private renderApp(el: HTMLElement): void
	{
		const tab = (id: string, label: string) => '<button class="rr-pa-btn' + (this.appTab === id ? ' rr-on' : '') + '" data-c="tab" data-a="' + id + '">' + label + '</button>';
		let h = '<div class="rr-pa"><div class="rr-pa-tabs">' + tab('bag', 'Bag') + tab('order', 'Delivery') + '</div>';
		if (this.appMsg) h += '<div class="rr-dim" style="margin:6px 0">' + esc(this.appMsg) + '</div>';
		if (this.appTab === 'bag')
		{
			h += '<div class="rr-dim" style="margin:4px 0">' + this.needsLine() + '</div>';
			const list = this.bagFood();
			if (!list.length) h += '<div class="rr-empty">No food in your bag.<br>Buy some at a 24/7 or a restaurant, or order delivery.</div>';
			for (const it of list)
				h += '<div class="rr-pa-row" style="padding:5px 2px;border-bottom:1px solid rgba(255,255,255,0.08)"><span>' + it.icon + ' ' + esc(it.name) + ' &times;' + this.count(it.id) +
					'</span><button class="rr-pa-btn rr-go" data-c="eat" data-a="' + it.id + '">' + (it.drink ? 'Drink' : 'Eat') + '</button></div>';
		}
		else
		{
			const o = this.state.order;
			if (o)
			{
				const left = Math.max(0, Math.round((o.due - Date.now()) / 1000));
				const it = ALL[o.id];
				h += '<div class="rr-confirm">&#x1F6F5; <b>' + esc(it ? it.name : o.id) + '</b> &times;' + o.qty + ' from ' + esc(o.from) + '<br><span class="rr-dim">Arriving in ' + left + ' s</span></div>';
			}
			h += '<div class="rr-pa-btns" style="flex-wrap:wrap">';
			for (const k of ['noodle', 'tacos', 'pizza', 'wings', 'diner', 'cafe']) h += '<button class="rr-pa-btn' + (this.appKind === k ? ' rr-on' : '') + '" data-c="kind" data-a="' + k + '">' + esc(CATALOG[k].title) + '</button>';
			h += '</div><div class="rr-dim">Delivery fee ' + money(+this.settings.deliveryFee || 0) + ', paid by card.</div>';
			for (const it of CATALOG[this.appKind].items)
				h += '<div class="rr-pa-row" style="padding:5px 2px;border-bottom:1px solid rgba(255,255,255,0.08)"><span>' + it.icon + ' ' + esc(it.name) + ' <small class="rr-dim">' + money(it.price) + '</small></span>' +
					'<button class="rr-pa-btn" data-c="order" data-a="' + it.id + '"' + (o ? ' disabled' : '') + '>Order</button></div>';
		}
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			this.appMsg = '';
			if (act === 'tab') this.appTab = arg === 'order' ? 'order' : 'bag';
			else if (act === 'kind' && CATALOG[arg]) this.appKind = arg;
			else if (act === 'eat') this.consume(arg);
			else if (act === 'order') { const r = this.orderDelivery(this.appKind, arg, 1); this.appMsg = r.message; }
			this.renderApp(el);
		});
	}
}

/** Builds the shops once. Hook (RealismWorldBuilder.ts) via buildCivil(ctx). */
export function buildShops(ctx: RealismCtx): RealismShops
{
	const w: any = ctx.world;
	if (w.realismShopsImpl) return w.realismShopsImpl;
	const s = new RealismShops(ctx);
	w.realismShopsImpl = s;
	w.registerUpdatable(s);
	return s;
}
