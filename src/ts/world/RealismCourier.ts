/*
 * RealismCourier.ts
 * -----------------
 * Developer C: gig work for civilians (no uniform, no shift): "Verano Gigs" deliveries, plus the
 * Rides Driver tie-in. Shown in the phone's Jobs app under "Gig work" ([C] hooks in RealismPhoneApps)
 * and in its own Gigs app.
 *
 *  - Up to 3 open gigs at a time (refreshed every couple of minutes): food orders from restaurants /
 *    takeout counters, groceries from 24/7 stores, parcels from warehouses / offices. Each one shows
 *    the pickup, the drop-off address, the distance, the pay and the time to beat.
 *  - Accept: pickup marker + GPS. [E] "Pick up order" there (on foot, or slowly next to it in a car):
 *    the order goes into your inventory (gig.order). Then the drop-off house (marker + GPS); deliver
 *    it by hand: [E] "Deliver" at the door, on foot.
 *  - Pay = base + per km (pickup -> door), +25 % when on time, -30 % when late, tips sometimes.
 *    Paid into the bank (economy.earn). Streaks of on-time deliveries add +5 % each (max +25 %).
 *
 * Config realism-config.js -> gigs: { enabled, base, perKm, refreshSeconds, maxOpen }
 * localStorage 'realism.gigs.v1' = { v: 1, done, earned, streak, late }
 * API: (world as any).realismGigs = { list(), accept(i), current(), cancel(), stats }
 *      (world as any).realismGigHtml() / realismGigAct(arg)   (Jobs app hooks)
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import {
	EKey, cfgSection, lsGet, lsSet, esc, money, civilFx, rrToast, playerChar, playerPos, vehicleSpeed, inputBlocked,
	registerPhoneApp, bindClicks, refreshPhoneApp, addMarker, removeMarker, setWaypoint, clearWaypoint,
} from './RealismCivilCommon';
import { JobPrompt } from './RealismWorkTasks';
import { storeKind, storeName } from './RealismShops';

export const GIGS_KEY = 'realism.gigs.v1';

/** Pay for a delivery (pure): distance in metres, seconds taken vs limit, streak. */
export function gigPay(base: number, perKm: number, distM: number, seconds: number, limit: number, streak: number): { pay: number; onTime: boolean }
{
	const raw = base + perKm * distM / 1000;
	const onTime = seconds <= limit;
	const f = onTime ? 1.25 + Math.min(0.25, streak * 0.05) : 0.7;
	return { pay: Math.round(raw * f * 100) / 100, onTime: onTime };
}

/** Time limit (s) for a trip (pure): generous for a car, doable on a bike / on foot for short ones. */
export function gigLimit(distM: number): number { return Math.round(90 + distM / 6); }

interface Place { x: number; y: number; z: number; label: string; }
interface Gig { kind: string; icon: string; from: Place; to: Place; dist: number; pay: number; limit: number; phase?: string; t0?: number; }

const KIND_ICON: { [k: string]: string } = { food: '&#x1F961;', groceries: '&#x1F6CD;&#xFE0F;', parcel: '&#x1F4E6;' };

export class RealismCourier implements IUpdatable
{
	public updateOrder = 5.5;
	public settings: any;
	public state: { v: number; done: number; earned: number; streak: number; late: number };
	public open: Gig[] = [];
	public gig: Gig = null;
	private ctx: RealismCtx;
	private world: any;
	private prompt: JobPrompt;
	private tmp = new THREE.Vector3();
	private anchor = new THREE.Vector3();
	private acc = 0;
	private refreshAt = 0;
	private sources: { food: any[]; groceries: any[]; parcel: any[] } = null;
	private homes: any[] = null;
	private promptAct: () => void = null;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = cfgSection(ctx, 'gigs', { enabled: true, base: 14, perKm: 16, refreshSeconds: 150, maxOpen: 3 });
		const s = lsGet(GIGS_KEY);
		this.state = { v: 1, done: s && s.done || 0, earned: s && s.earned || 0, streak: s && s.streak || 0, late: s && s.late || 0 };
		this.prompt = new JobPrompt(this.world, 'rrGig');
		EKey.on(16, () => this.press());
		const inv = this.world.realismInventory;
		try { if (inv && typeof inv.define === 'function') inv.define('gig.order', { name: 'Delivery order', icon: '&#x1F4E6;', legal: true, value: 0 }); } catch (e) { /* ignore */ }
		registerPhoneApp(this.world, { id: 'gigs', name: 'Gigs', icon: '&#x1F4E6;', color: '#16a085', render: (el) => this.renderApp(el), tick: (el, n) => { if (n % 4 === 0) this.renderApp(el); } });
		const self = this;
		this.world.realismGigs = {
			list: () => self.open.slice(0), accept: (i: number) => self.accept(i), current: () => self.gig, cancel: () => self.cancel(),
			get stats() { return self.state; }, system: self,
		};
		this.world.realismGigHtml = () => self.jobsHtml();
		this.world.realismGigAct = (arg: string) => self.jobsAct(arg);
	}

	private save(): void { lsSet(GIGS_KEY, this.state); }

	// ------------------------------------------------------------------ places

	private index(): void
	{
		if (this.sources) return;
		const src = { food: [] as any[], groceries: [] as any[], parcel: [] as any[] };
		const homes: any[] = [];
		const bs: any[] = this.ctx.data.buildings || [];
		for (let i = 0; i < bs.length; i++)
		{
			const b = bs[i];
			if (!b || b.closed || b.kind === 'prop' || b.custom === 'prison') continue;
			const k = storeKind(b);
			if (k === 'market') src.groceries.push(b);
			else if (k && k !== 'clothing') src.food.push(b);
			else if (b.kind === 'warehouse' || b.kind === 'office' || b.sub === 'warehouse' || b.sub === 'office') src.parcel.push(b);
			if (b.kind === 'house' || b.kind === 'apartment') homes.push(b);
		}
		this.sources = src;
		this.homes = homes;
	}

	private front(b: any, label: string, off: number = 2.2): Place
	{
		const x = b.x + Math.sin(b.rot || 0) * ((b.d || 10) / 2 + off), z = b.z + Math.cos(b.rot || 0) * ((b.d || 10) / 2 + off);
		let y = b.baseY || 0;
		try { y = this.ctx.data.heightAt(x, z); } catch (e) { /* ignore */ }
		return { x: x, y: y, z: z, label: label };
	}

	private address(b: any): string
	{
		const n = 100 + (Math.abs(Math.round(b.x * 7 + b.z * 3)) % 8800);
		const st = b.street || b.road || b.district || 'Verano';
		return n + ' ' + String(st).replace(/\b\w+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
	}

	private makeGig(): Gig
	{
		this.index();
		if (!playerPos(this.world, this.tmp)) return null;
		const kinds = ['food', 'food', 'groceries', 'parcel'].filter((k) => (this.sources as any)[k].length);
		if (!kinds.length || !this.homes.length) return null;
		const kind = kinds[Math.floor(Math.random() * kinds.length)];
		const list: any[] = (this.sources as any)[kind];
		// a pickup within ~1.2 km when possible
		let from: any = null;
		for (let i = 0; i < 12 && !from; i++)
		{
			const b = list[Math.floor(Math.random() * list.length)];
			const d = Math.sqrt((b.x - this.tmp.x) * (b.x - this.tmp.x) + (b.z - this.tmp.z) * (b.z - this.tmp.z));
			if (d < 1200 || i === 11) from = b;
		}
		let to: any = null;
		for (let i = 0; i < 16 && !to; i++)
		{
			const h = this.homes[Math.floor(Math.random() * this.homes.length)];
			const d = Math.sqrt((h.x - from.x) * (h.x - from.x) + (h.z - from.z) * (h.z - from.z));
			if ((d > 250 && d < 2200) || i === 15) to = h;
		}
		if (!from || !to) return null;
		const fl = kind === 'parcel' ? (from.label || 'Depot') : storeName(from, storeKind(from));
		const fp = this.front(from, fl), tp = this.front(to, this.address(to), 1.4);
		const dist = Math.sqrt((fp.x - tp.x) * (fp.x - tp.x) + (fp.z - tp.z) * (fp.z - tp.z));
		const pay = Math.round((this.settings.base + this.settings.perKm * dist / 1000) * 100) / 100;
		return { kind: kind, icon: KIND_ICON[kind], from: fp, to: tp, dist: dist, pay: pay, limit: gigLimit(dist) };
	}

	private refill(): void
	{
		if (Date.now() >= this.refreshAt) { this.open = []; this.refreshAt = Date.now() + this.settings.refreshSeconds * 1000; }
		let guard = 0;
		while (this.open.length < this.settings.maxOpen && guard++ < 6) { const g = this.makeGig(); if (g) this.open.push(g); }
	}

	// ------------------------------------------------------------------ flow

	public accept(i: number): boolean
	{
		if (this.gig || this.settings.enabled === false) return false;
		const g = this.open[i];
		if (!g) return false;
		this.open.splice(i, 1);
		g.phase = 'pickup';
		this.gig = g;
		addMarker(this.world, { id: 'rr-gig', x: g.from.x, z: g.from.z, kind: 'delivery', label: 'Pick up: ' + g.from.label }, 'box', '#16a085');
		setWaypoint(this.world, g.from.x, g.from.z, 'Pick up: ' + g.from.label);
		rrToast('\uD83D\uDCE6 Pick up the order at ' + g.from.label + '.', 3000);
		refreshPhoneApp(this.world, 'gigs');
		return true;
	}

	public cancel(): void
	{
		if (!this.gig) return;
		const inv = this.world.realismInventory;
		if (this.gig.phase === 'deliver' && inv) { try { inv.remove('gig.order', 1); } catch (e) { /* ignore */ } }
		removeMarker(this.world, 'rr-gig');
		clearWaypoint(this.world);
		this.gig = null;
		this.state.streak = 0;
		this.save();
		this.prompt.set(null);
		refreshPhoneApp(this.world, 'gigs');
	}

	private pickup(): void
	{
		const g = this.gig;
		if (!g || g.phase !== 'pickup') return;
		const inv = this.world.realismInventory;
		if (inv) { try { inv.add('gig.order', 1); } catch (e) { /* ignore */ } }
		g.phase = 'deliver';
		g.t0 = Date.now();
		removeMarker(this.world, 'rr-gig');
		addMarker(this.world, { id: 'rr-gig', x: g.to.x, z: g.to.z, kind: 'delivery', label: 'Deliver: ' + g.to.label }, 'home', '#16a085');
		setWaypoint(this.world, g.to.x, g.to.z, 'Deliver: ' + g.to.label);
		civilFx('\uD83D\uDCE6 Order picked up. ' + Math.round(g.limit / 60) + ' min to deliver to ' + g.to.label + '.', 2800);
		refreshPhoneApp(this.world, 'gigs');
	}

	private deliver(): void
	{
		const g = this.gig;
		if (!g || g.phase !== 'deliver') return;
		const inv = this.world.realismInventory;
		if (inv) { try { inv.remove('gig.order', 1); } catch (e) { /* ignore */ } }
		const secs = (Date.now() - (g.t0 || Date.now())) / 1000;
		const r = gigPay(this.settings.base, this.settings.perKm, g.dist, secs, g.limit, this.state.streak);
		const tip = r.onTime && Math.random() < 0.35 ? Math.round((2 + Math.random() * 8) * 100) / 100 : 0;
		const total = Math.round((r.pay + tip) * 100) / 100;
		const eco = this.world.realismEconomy;
		try { if (eco && typeof eco.earn === 'function') eco.earn(total, 'Gig delivery: ' + g.to.label + (tip ? ' (tip ' + money(tip) + ')' : ''), 'Verano Gigs'); } catch (e) { /* ignore */ }
		this.state.done++;
		this.state.earned = Math.round((this.state.earned + total) * 100) / 100;
		if (r.onTime) this.state.streak++; else { this.state.streak = 0; this.state.late++; }
		this.save();
		rrToast('\uD83D\uDCE6 Delivered ' + (r.onTime ? 'on time' : 'late') + ' +' + money(total) + (tip ? ' (incl. tip)' : ''), 3500);
		removeMarker(this.world, 'rr-gig');
		clearWaypoint(this.world);
		this.gig = null;
		refreshPhoneApp(this.world, 'gigs');
	}

	public update(timeStep: number, unscaled: number): void
	{
		this.acc += unscaled || timeStep || 0;
		if (this.acc < 0.15) return;
		this.acc = 0;
		const g = this.gig;
		const ch = playerChar(this.world);
		if (!g || !ch || inputBlocked(this.world) || !playerPos(this.world, this.tmp)) { this.prompt.set(null); this.promptAct = null; return; }
		const p = g.phase === 'pickup' ? g.from : g.to;
		const d = Math.sqrt((p.x - this.tmp.x) * (p.x - this.tmp.x) + (p.z - this.tmp.z) * (p.z - this.tmp.z));
		const inCar = !!ch.occupyingSeat;
		let ok = false;
		if (g.phase === 'pickup') ok = inCar ? d < 9 && vehicleSpeed(ch.occupyingSeat.vehicle) < 1.5 : d < 4;
		else ok = !inCar && d < 3.5 && Math.abs(this.tmp.y - p.y) < 2.5;
		if (!ok) { this.prompt.set(null); this.promptAct = null; return; }
		this.anchor.set(p.x, p.y + 1.4, p.z);
		this.promptAct = g.phase === 'pickup' ? () => this.pickup() : () => this.deliver();
		this.prompt.set([{ key: 'E', label: g.phase === 'pickup' ? 'Pick up order' : 'Deliver order' }], { priority: 2, anchor: this.anchor });
	}

	private press(): boolean
	{
		if (inputBlocked(this.world) || !this.promptAct || !this.prompt.active()) return false;
		const f = this.promptAct;
		this.promptAct = null;
		f();
		return true;
	}

	// ------------------------------------------------------------------ UI

	private gigLine(g: Gig, i: number, btn: boolean): string
	{
		return '<div style="padding:6px 2px;border-bottom:1px solid rgba(255,255,255,0.08)"><div class="rr-pa-row"><span>' + g.icon + ' <b>' + esc(g.from.label) + '</b> &rarr; ' + esc(g.to.label) + '</span><b>' + money(g.pay) + '+</b></div>' +
			'<div class="rr-pa-row"><small class="rr-dim">' + (g.dist / 1000).toFixed(1) + ' km &middot; ' + Math.round(g.limit / 60) + ' min</small>' + (btn ? '<button class="rr-pa-btn rr-go" data-c="take" data-a="' + i + '">Accept</button>' : '') + '</div></div>';
	}

	private currentHtml(): string
	{
		const g = this.gig;
		if (!g) return '';
		let left = '';
		if (g.phase === 'deliver' && g.t0) { const s = Math.round(g.limit - (Date.now() - g.t0) / 1000); left = s >= 0 ? ' &middot; ' + Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) + ' left' : ' &middot; late'; }
		return '<div class="rr-confirm"><b>' + g.icon + ' ' + (g.phase === 'pickup' ? 'Pick up at ' + esc(g.from.label) : 'Deliver to ' + esc(g.to.label)) + '</b><br><small class="rr-dim">' + money(g.pay) + '+' + left + '</small></div>';
	}

	private renderApp(el: HTMLElement): void
	{
		if (!this.gig) this.refill();
		let h = '<div class="rr-pa"><div class="rr-pa-row"><b>Verano Gigs</b><small class="rr-dim">' + this.state.done + ' done &middot; ' + money(this.state.earned) + (this.state.streak > 1 ? ' &middot; &#x1F525; ' + this.state.streak : '') + '</small></div>';
		if (this.gig) h += this.currentHtml() + '<div class="rr-pa-btns"><button class="rr-pa-btn rr-bad" data-c="cancel">Cancel delivery</button></div>';
		else
		{
			if (!this.open.length) h += '<div class="rr-empty">No deliveries right now. Check back soon.</div>';
			this.open.forEach((g, i) => { h += this.gigLine(g, i, true); });
		}
		h += '<div class="rr-pa-btns"><button class="rr-pa-btn" data-c="rides">&#x1F695; Drive for Rides</button></div>';
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			if (act === 'take') this.accept(+arg);
			else if (act === 'cancel') this.cancel();
			else if (act === 'rides') { this.openApp('ridesdriver'); return; }
			this.renderApp(el);
		});
	}

	private openApp(id: string): void
	{
		const ph: any = this.world.realismPhone || (this.world.realismUI ? this.world.realismUI.phone : null);
		if (ph && typeof ph.showApp === 'function') ph.showApp(id);
	}

	/** Section for the phone's Jobs app. */
	public jobsHtml(): string
	{
		if (this.settings.enabled === false) return '';
		const R: any = this.world.realismRideshare;
		const on = R && R.online();
		return '<h4>Gig work</h4>' + this.currentHtml() +
			'<button class="rr-job" data-act="gig" data-arg="gigs"><span class="rr-job-ic">&#x1F4E6;</span><span>Courier (Verano Gigs)<small>Food, groceries &amp; parcels &middot; paid per delivery</small></span></button>' +
			'<button class="rr-job" data-act="gig" data-arg="ridesdriver"><span class="rr-job-ic">&#x1F695;</span><span>Rides driver' + (on ? ' (online)' : '') + '<small>Taxi with your own car &middot; paid per ride</small></span></button>';
	}

	public jobsAct(arg: string): void
	{
		if (arg === 'gigs' || arg === 'ridesdriver') this.openApp(arg);
	}
}

export function buildCourier(ctx: RealismCtx): RealismCourier
{
	const w: any = ctx.world;
	if (w.realismCourierImpl) return w.realismCourierImpl;
	const c = new RealismCourier(ctx);
	w.realismCourierImpl = c;
	w.registerUpdatable(c);
	return c;
}
