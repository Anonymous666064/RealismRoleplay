/*
 * RealismVipLove.ts
 * -----------------
 * [O] VIP sessions with the room dancers: the walk-up menu, the love meter, the idle at the pole.
 *
 *  - Walk up to a VIP dancer (within clubs.vipDancer.menuRange, 1.8 m, on foot): [E] opens her menu:
 *      Pole tease dance ($20)      18+ gate (RealismMature) - watched standing, or seated
 *      Lap dance ($20)             18+ gate - seats you on the nearest free END couch seat, then starts
 *      Tip $20 / $50 / $100        always allowed
 *      Compliment                  a few friendly lines (cooldown)
 *      End VIP session
 *    The seated [J] / [K] offers (RealismVipDance) stay as they were.
 *  - VIP session: opens with the menu (or a dance with her). A small heart + bar HUD shows her love meter.
 *    Ends with the menu, Esc, walking more than 4 m away (or off the floor), standing up from the couch.
 *  - Love meter 0..100, per dancer per club, persisted. It rises ONLY with tips (scaled by amount: $20 small,
 *    $100 big), compliments and a little with time spent watching her dance; it decays slowly when idle
 *    (in a session with nothing going on, and offline by the hour). Unlocks (all clothed, non-explicit):
 *      >= tiers.long   (35)  extended lap dance (lapSeconds x vipDance.longLapMul)
 *      >= tiers.encore (65)  private encore pole routine (more spins and climbs)
 *      100                   at the end of the session she blows a kiss and waves; the first time she also
 *                            texts you (phone Messages via realismSocial) and becomes a contact.
 *    The dances themselves stay behind the 18+ gate exactly as before; tips, compliments and the meter don't.
 *
 * config clubs.vipLove = { enabled, tipGain, tipExp, complimentGain, complimentCooldown, watchRate, decayRate,
 *   decayDelay, offlinePerHour, sessionRange, tiers: { long, encore, max }, tips: [20, 50, 100], hud }
 * localStorage 'realism.vipLove.v1' = { v: 1, d: { '<club>:<room>': { love, t (ms), texted, best } } }
 * API (world as any).realismVipLove = realismClubs.vipLove = { get(ci, ri), set(ci, ri, v), session, menu(),
 *   tip(amount), compliment(), end(), tipGain(amount), stats }
 */

import * as THREE from 'three';
import { VipDancers, RoomSlot } from './RealismVipDancer';
import { VipPrivateDance } from './RealismVipDance';
import { VipIdle } from './RealismVipIdle';

export const VIP_LOVE_LS = 'realism.vipLove.v1';
export const VIP_LOVE_DEFAULTS = {
	enabled: true,
	tipGain: 18,              // love for a $100 tip; smaller tips give tipGain * (amount / 100) ^ tipExp
	tipExp: 0.75,             // $20 -> 5.4, $50 -> 10.7, $100 -> 18
	complimentGain: 3,
	complimentCooldown: 20,   // s; a compliment inside it gives only 0.5
	watchRate: 0.12,          // love per second while she dances for you
	decayRate: 0.02,          // love per second in a session when nothing happens (after decayDelay)
	decayDelay: 20,
	offlinePerHour: 6,
	sessionRange: 4,
	tiers: { long: 35, encore: 65, max: 100 },
	tips: [20, 50, 100],
	hud: true,
};

const OWNER = 'vipLove';
const COMPLIMENTS: [string, string][] = [
	['"You\'ve got amazing moves."', '"Aww, thank you, babe."'],
	['"That outfit really suits you."', '"You noticed! Thanks, sweetie."'],
	['"You light up this whole club."', '"Stop it, you\'re making me blush."'],
	['"Best dancer in San Verano, no contest."', '"Ha! I\'ll tell the girls you said that."'],
	['"Your smile is something else."', '"Okay, you\'re sweet."'],
];

function num(v: any, d: number): number { const n = Number(v); return isFinite(n) ? n : d; }
function lsGet(key: string): any { try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch (e) { return null; } }
function lsSet(key: string, v: any): void { try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* quota */ } }
function hasDom(): boolean { return typeof document !== 'undefined' && !!document.createElement && !!document.body; }

interface LoveEntry { love: number; t: number; texted: boolean; best: number; }

export interface VipSession
{
	slot: RoomSlot;
	key: string;
	t: number;              // seconds in the session
	lastGain: number;       // session time of the last tip / compliment / dance
	wasSeated: boolean;
	lastCompliment: number; // session time, -inf
	compliments: number;
	tipped: number;
	startLove: number;
}

/** Love for a tip of `amount` dollars. */
export function tipLove(amount: number, cfg?: any): number
{
	const c = cfg || VIP_LOVE_DEFAULTS;
	const a = Math.max(0, num(amount, 0));
	return num(c.tipGain, 18) * Math.pow(a / 100, num(c.tipExp, 0.75));
}

export class VipLove
{
	public cfg: any;
	public idle: VipIdle;
	public session: VipSession = null;
	public stats = { sessions: 0, ended: {} as { [why: string]: number }, tips: 0, tipped: 0, compliments: 0, texts: 0, farewells: 0, menus: 0, autoSeats: 0, saves: 0 };
	public lastEnd = '';
	public api: any;
	public now: () => number = () => Date.now();          // tests can drive the clock
	private core: any;
	private clubs: any;
	private vd: VipDancers;
	private dance: VipPrivateDance;
	private store: { [k: string]: LoveEntry } = {};
	private dirty = 0;
	private saveT = 0;
	private pending: { slot: RoomSlot; seat: any; t: number; variant: string } = null;
	private menuClosedAt = -1e9;
	private menuOurs = false;
	private keyFn: (e: KeyboardEvent) => void = null;
	private hud: HTMLElement = null;
	private hudSig = '';
	private tmp = new THREE.Vector3();
	private clock = 0;

	constructor(core: any, clubs: any, vd: VipDancers, dance: VipPrivateDance)
	{
		this.core = core;
		this.clubs = clubs;
		this.vd = vd;
		this.dance = dance;
		const user = (clubs && clubs.cfg && clubs.cfg.vipLove) || {};
		const c: any = {};
		for (const k in VIP_LOVE_DEFAULTS) if (VIP_LOVE_DEFAULTS.hasOwnProperty(k)) c[k] = (VIP_LOVE_DEFAULTS as any)[k];
		for (const k in user) if (user.hasOwnProperty(k)) c[k] = user[k];
		c.tiers = Object.assign({}, VIP_LOVE_DEFAULTS.tiers, user.tiers || {});
		this.cfg = c;
		this.load();
		this.idle = new VipIdle(vd);
		if (vd)
		{
			vd.driver = this.idle;
			if (c.enabled !== false)
			{
				vd.spotHook = { items: (s: RoomSlot) => this.items(s), act: (s: RoomSlot) => this.openMenu(s) };
				vd.setSpotRange(num(vd.cfg && vd.cfg.menuRange, 1.8));
			}
		}
		if (dance)
		{
			dance.hooks.variant = (slot: RoomSlot, kind: string) => this.variant(slot, kind);
			dance.hooks.onStart = (a: any) => { if (c.enabled !== false && (!this.session || this.session.slot !== a.slot)) this.startSession(a.slot); if (this.session) this.session.lastGain = this.session.t; };
			dance.hooks.onFrame = (dt: number, a: any) => { const S = this.session; if (S && S.slot === a.slot) { this.add(S.slot, num(this.cfg.watchRate, 0.12) * dt); S.lastGain = S.t; } };
			dance.hooks.onStop = (a: any) => { a.slot.idle = null; };   // she walks back to her spot; the idle restarts there
		}
		this.bind();
		const self = this;
		this.api = {
			get(ci: number, ri: number): number { return self.loveOf(ci + ':' + ri); },
			set(ci: number, ri: number, v: number): number { const e = self.entry(ci + ':' + ri); e.love = Math.max(0, Math.min(100, num(v, 0))); self.save(); return e.love; },
			get session(): any { const S = self.session; return S ? { club: S.slot.club && S.slot.club.name, room: S.slot.ri, dancer: S.slot.name, love: +self.loveOf(S.key).toFixed(2), seconds: +S.t.toFixed(1) } : null; },
			menu(): boolean { const s = self.nearest(); if (!s) return false; self.openMenu(s); return true; },
			tip(amount?: number): boolean { const S = self.session; return S ? self.tip(S.slot, num(amount, 20)) : false; },
			compliment(): boolean { const S = self.session; return S ? self.compliment(S.slot) : false; },
			end(): boolean { return self.endSession('api'); },
			tipGain(amount: number): number { return tipLove(amount, self.cfg); },
			key: VIP_LOVE_LS,
			stats: this.stats,
		};
		try { const w = core.w; if (w) w.realismVipLove = this.api; } catch (e) { /* headless */ }
	}

	// ------------------------------------------------------------------ store

	private load(): void
	{
		const d = lsGet(VIP_LOVE_LS);
		this.store = {};
		if (!d || d.v !== 1 || !d.d || typeof d.d !== 'object') return;
		for (const k in d.d) if (d.d.hasOwnProperty(k) && d.d[k] && /^\d+:\d+$/.test(k))
		{
			const e = d.d[k];
			this.store[k] = { love: Math.max(0, Math.min(100, num(e.love, 0))), t: num(e.t, this.now()), texted: !!e.texted, best: Math.max(0, Math.min(100, num(e.best, 0))) };
		}
	}

	public save(): void
	{
		const d: any = {};
		for (const k in this.store) if (this.store.hasOwnProperty(k)) { const e = this.store[k]; d[k] = { love: Math.round(e.love * 100) / 100, t: e.t, texted: e.texted, best: Math.round(e.best * 100) / 100 }; }
		lsSet(VIP_LOVE_LS, { v: 1, d: d });
		this.dirty = 0;
		this.stats.saves++;
	}

	private keyOf(s: RoomSlot): string { return s.ci + ':' + s.ri; }

	/** The entry with the offline decay applied (by real time since it was last touched). */
	private entry(k: string): LoveEntry
	{
		const now = this.now();
		let e = this.store[k];
		if (!e) { e = this.store[k] = { love: 0, t: now, texted: false, best: 0 }; return e; }
		const hours = (now - e.t) / 3600000;
		if (hours > 0.01 && !(this.session && this.session.key === k))
		{
			e.love = Math.max(0, e.love - hours * num(this.cfg.offlinePerHour, 6));
			e.t = now;
		}
		return e;
	}

	public loveOf(k: string): number { return this.store[k] ? this.entry(k).love : 0; }
	public loveOfSlot(s: RoomSlot): number { return this.loveOf(this.keyOf(s)); }

	/** Adds love (clamped 0..100) and announces newly reached tiers. */
	public add(s: RoomSlot, d: number): number
	{
		const e = this.entry(this.keyOf(s));
		const before = e.love;
		e.love = Math.max(0, Math.min(100, e.love + d));
		e.t = this.now();
		if (e.love > e.best) e.best = e.love;
		this.dirty++;
		if (d > 0) this.tierNotice(s, before, e.love);
		return e.love;
	}

	private tierNotice(s: RoomSlot, a: number, b: number): void
	{
		const T = this.cfg.tiers, mature = !!(this.dance && this.dance.mature && this.dance.mature.enabled);
		const nm = s.name || 'She';
		if (a < T.long && b >= T.long && mature) this.core.toast(nm + ' likes you. Extended lap dance unlocked.');
		if (a < T.encore && b >= T.encore && mature) this.core.toast(nm + ' really likes you. Private encore pole dance unlocked.');
		if (a < T.max && b >= T.max) this.core.toast(nm + ' adores you.');
		if (b >= T.long && a < T.long || b >= T.encore && a < T.encore || b >= T.max && a < T.max) this.save();
	}

	/** RealismVipDance hook: the love-unlocked variant ('long' lap, 'encore' pole) or ''. */
	public variant(s: RoomSlot, kind: string): string
	{
		if (this.cfg.enabled === false) return '';
		const L = this.loveOfSlot(s), T = this.cfg.tiers;
		if (kind === 'lap') return L >= T.long ? 'long' : '';
		if (kind === 'pole') return L >= T.encore ? 'encore' : '';
		return '';
	}

	// ------------------------------------------------------------------ session

	private ix(): any { const w = this.core.w; return w ? w.realismInteractions : null; }
	private seatedAny(): boolean { const ix = this.ix(); return !!(ix && ix.active); }

	public startSession(s: RoomSlot): VipSession
	{
		if (this.session && this.session.slot === s) return this.session;
		if (this.session) this.endSession('switched');
		const k = this.keyOf(s);
		this.session = { slot: s, key: k, t: 0, lastGain: 0, wasSeated: this.seatedAny(), lastCompliment: -1e9, compliments: 0, tipped: 0, startLove: this.entry(k).love };
		this.stats.sessions++;
		this.hudSig = '';
		this.renderHud();
		return this.session;
	}

	/** Ends the session (menu, esc, away, stood up, dancer gone, api). At max love: her farewell (+ a text once). */
	public endSession(why: string): boolean
	{
		const S = this.session;
		if (!S) return false;
		this.session = null;
		this.pending = null;
		this.lastEnd = why;
		this.stats.ended[why] = (this.stats.ended[why] || 0) + 1;
		try { if (this.dance && this.dance.active && this.dance.active.slot === S.slot) this.dance.stop('session end'); } catch (e) { /* ignore */ }
		if (this.menuOurs && this.core.menuOpen) { try { this.core.closeMenu(); } catch (e) { /* ignore */ } }
		this.menuOurs = false;
		const e = this.entry(S.key);
		e.t = this.now();
		if (e.love >= num(this.cfg.tiers.max, 100) - 1e-6) this.farewell(S, e);
		this.save();
		this.renderHud();
		return true;
	}

	private farewell(S: VipSession, e: LoveEntry): void
	{
		const s = S.slot;
		const at = this.core.playerPos(this.tmp) ? this.tmp : null;
		if (s.root && s.rig && s.rig.rigged && !s.priv) { this.idle.farewell(s, at); this.stats.farewells++; }
		this.core.toast((s.name || 'She') + ' blows you a kiss and waves goodbye.');
		if (e.texted) return;
		const w = this.core.w || {};
		const social = w.realismSocial;
		if (!social || typeof social.addContact !== 'function') return;
		try
		{
			const id = 'vip:' + S.key;
			const club = s.club && s.club.name ? s.club.name : 'the club';
			const p = social.addContact({ id: id, name: s.name || 'VIP dancer' });
			if (p && social.person) { const pp = social.person(p.id); if (pp) pp.gender = 'female'; }
			const text = 'Hey, it\'s ' + (s.name || 'me') + ' from the VIP room at ' + club + '. Thanks for tonight, you made my shift. Come see me again sometime.';
			if (typeof social.receivePlayerMessage === 'function') social.receivePlayerMessage({ from: id, name: s.name || 'VIP dancer', kind: 'text', text: text });
			e.texted = true;
			this.stats.texts++;
		}
		catch (x) { /* social optional */ }
	}

	// ------------------------------------------------------------------ menu

	/** Prompt items at her spot (VipDancers.spotHook). */
	public items(s: RoomSlot): any[]
	{
		if (!s.root || s.priv || this.pending || this.seatedAny()) return null;
		if (this.dance && this.dance.active) return null;
		return [{ key: 'E', label: 'Talk to ' + (s.name || 'the dancer') }];
	}

	/** The dancer nearest the player within the menu range (console / tests). */
	public nearest(): RoomSlot
	{
		const p = this.tmp;
		if (!this.core.playerPos(p)) return null;
		const r = num(this.vd.cfg && this.vd.cfg.menuRange, 1.8);
		let best: RoomSlot = null, bd = r * r;
		for (let i = 0; i < this.vd.slots.length; i++)
		{
			const s = this.vd.slots[i];
			if (!s.root) continue;
			const q = s.root.position;
			if (Math.abs(q.y - p.y) > 1.6) continue;
			const d2 = (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z);
			if (d2 <= bd) { bd = d2; best = s; }
		}
		return best;
	}

	public openMenu(s: RoomSlot): void
	{
		if (!s || this.cfg.enabled === false) return;
		this.startSession(s);
		this.stats.menus++;
		const self = this;
		this.menuOurs = true;
		this.core.menu({
			title: (s.name || 'VIP dancer') + ' \u00B7 VIP room',
			subtitle: s.club && s.club.name ? s.club.name : undefined,
			owner: OWNER,
			rows: () => self.rows(s),
			onClose: () => { self.menuOurs = false; self.menuClosedAt = self.clock; },
		});
	}

	/** The menu rows (public for tests). */
	public rows(s: RoomSlot): any[]
	{
		const rows: any[] = [];
		const price = '$' + Math.max(0, Math.round(num(this.dance && this.dance.cfg && this.dance.cfg.price, 20)));
		const mature = !!(this.dance && this.dance.mature && this.dance.mature.enabled);
		if (mature)
		{
			const vp = this.variant(s, 'pole'), vl = this.variant(s, 'lap');
			const seat = this.endSeat(s);
			rows.push({ label: vp === 'encore' ? 'Private encore pole dance' : 'Pole tease dance', right: price, detail: vp === 'encore' ? 'More spins and climbs' : 'Watch from right here', action: () => this.menuPole(s) });
			rows.push({ label: vl === 'long' ? 'Extended lap dance' : 'Lap dance', right: price, detail: seat ? 'She seats you on the couch' : 'No free seat at the end of the couch', disabled: !seat, action: () => this.menuLap(s) });
		}
		const tips: number[] = Array.isArray(this.cfg.tips) && this.cfg.tips.length ? this.cfg.tips : VIP_LOVE_DEFAULTS.tips;
		for (let i = 0; i < tips.length; i++) { const a = Math.max(1, Math.round(num(tips[i], 20))); rows.push({ label: 'Tip $' + a, right: '$' + a, action: () => this.tip(s, a) }); }
		rows.push({ label: 'Compliment', detail: 'Say something nice', action: () => this.compliment(s) });
		rows.push({ label: 'End VIP session', action: () => { this.endSession('menu'); return true; } });
		rows.push({ label: '\u2665 Love ' + Math.floor(this.loveOfSlot(s)) + '%', detail: this.nextUnlock(s, mature) });
		return rows;
	}

	private nextUnlock(s: RoomSlot, mature: boolean): string
	{
		const L = this.loveOfSlot(s), T = this.cfg.tiers;
		if (mature && L < T.long) return 'At ' + T.long + '%: extended lap dance';
		if (mature && L < T.encore) return 'At ' + T.encore + '%: private encore pole dance';
		if (L < T.max) return 'At ' + T.max + '%: something special';
		return 'She adores you';
	}

	/** Nearest free END seat of her couch (lap dances need room in front), or null. */
	public endSeat(s: RoomSlot): any
	{
		const ix = this.ix();
		if (!ix || !ix.store || typeof ix.store.near !== 'function') return null;
		const c = s.room.couch;
		const list: any[] = ix.store.near(c.x, s.room.pole.y, c.z, 1.4) || [];
		const p = this.tmp;
		const have = this.core.playerPos(p);
		let best: any = null, bd = Infinity;
		for (let i = 0; i < list.length; i++)
		{
			const a = list[i];
			if (a.name !== 'couch' || a.type !== 'seat' || a.taken || a.occupied) continue;
			if (!VipPrivateDance.lapSeatOk(s, a)) continue;
			const d = have ? (a.px - p.x) * (a.px - p.x) + (a.pz - p.z) * (a.pz - p.z) : i;
			if (d < bd) { bd = d; best = a; }
		}
		return best;
	}

	private menuPole(s: RoomSlot): boolean
	{
		if (this.core.menuOpen) this.core.closeMenu();
		const st = this.dance.seated();
		const ok = st && st.slot === s ? this.dance.start('pole', { slot: s }) : this.dance.start('pole', { standing: true, slot: s });
		if (ok && this.session) this.session.lastGain = this.session.t;
		return ok;
	}

	private menuLap(s: RoomSlot): boolean
	{
		const st = this.dance.seated();
		if (st && st.slot === s && VipPrivateDance.lapSeatOk(s, st.seat)) { if (this.core.menuOpen) this.core.closeMenu(); return this.dance.start('lap', { slot: s }); }
		const seat = this.endSeat(s);
		const ix = this.ix();
		if (!seat || !ix) { this.core.toast('No free seat at the end of the couch.'); return false; }
		if (this.core.menuOpen) this.core.closeMenu();
		let used = false;
		try { used = ix.use(seat) !== false; } catch (e) { used = false; }
		if (!used) { this.core.toast('Couldn\'t get you seated. Sit at an end of the couch.'); return false; }
		this.pending = { slot: s, seat: seat, t: 0, variant: this.variant(s, 'lap') };
		this.stats.autoSeats++;
		if (this.session) this.session.wasSeated = true;
		return true;
	}

	public tip(s: RoomSlot, amount: number): boolean
	{
		if (!this.session || this.session.slot !== s) this.startSession(s);
		const a = Math.max(1, Math.round(num(amount, 20)));
		if (!this.vd.tip(s, a, true)) return false;
		const gain = tipLove(a, this.cfg);
		this.add(s, gain);
		this.stats.tips++; this.stats.tipped += a;
		const S = this.session;
		S.tipped += a; S.lastGain = S.t;
		const nm = s.name || 'She';
		this.core.toast(a >= 100 ? 'You tipped $' + a + '. "You\'re spoiling me!" ' + nm + ' blows you a kiss.' : a >= 50 ? 'You tipped $' + a + '. ' + nm + ' laughs and gives you a little twirl.' : 'You tipped $' + a + '. ' + nm + ' smiles and blows you a kiss.');
		this.save();
		this.renderHud();
		return true;
	}

	public compliment(s: RoomSlot): boolean
	{
		if (!this.session || this.session.slot !== s) this.startSession(s);
		const S = this.session;
		const cd = num(this.cfg.complimentCooldown, 20);
		const fresh = S.t - S.lastCompliment >= cd;
		const line = COMPLIMENTS[(S.compliments + s.ri) % COMPLIMENTS.length];
		this.add(s, fresh ? num(this.cfg.complimentGain, 3) : 0.5);
		S.compliments++; S.lastCompliment = S.t; S.lastGain = S.t;
		this.stats.compliments++;
		this.core.toast(fresh ? 'You: ' + line[0] + '  ' + (s.name || 'She') + ': ' + line[1] : (s.name || 'She') + ': "You already said that, cutie."');
		this.renderHud();
		return true;
	}

	// ------------------------------------------------------------------ frame

	/** IllegalCore updater. */
	public update(dt: number): void
	{
		const w = this.core.w || {};
		if (w.realismPaused) return;
		dt = Math.min(0.1, Math.max(0, dt || 0));
		this.clock += dt;
		const S = this.session;
		if (this.pending)
		{
			const P = this.pending;
			P.t += dt;
			const st = this.dance.seated();
			if (st && st.seat === P.seat)
			{
				this.pending = null;
				if (!this.dance.active) this.dance.start('lap', { slot: P.slot });
			}
			else if (P.t > 8) { this.pending = null; this.core.toast('Couldn\'t get you seated for the lap dance.'); }
		}
		if (S)
		{
			S.t += dt;
			const s = S.slot;
			if (!s.root) { this.endSession('dancer gone'); return; }
			const p = this.tmp;
			if (this.core.playerPos(p))
			{
				// away = more than sessionRange from her, her pole and her couch (the couch is ~4.7 m from the pole)
				const q = s.room.pole, r = s.root.position, c = s.room.couch;
				const d = Math.min(Math.hypot(p.x - q.x, p.z - q.z), Math.hypot(p.x - r.x, p.z - r.z), Math.hypot(p.x - c.x, p.z - c.z));
				if (d > num(this.cfg.sessionRange, 4) || Math.abs(p.y - q.y) > 1.6) { this.endSession('away'); return; }
			}
			const seated = this.seatedAny();
			if (seated) S.wasSeated = true;
			else if (S.wasSeated && !this.pending) { this.endSession('stood up'); return; }
			const dancing = !!(this.dance && this.dance.active && this.dance.active.slot === s);
			if (!dancing && S.t - S.lastGain > num(this.cfg.decayDelay, 20)) this.add(s, -num(this.cfg.decayRate, 0.02) * dt);
			this.saveT += dt;
			if (this.dirty && this.saveT > 5) { this.saveT = 0; this.save(); }
		}
		this.renderHud();
	}

	// ------------------------------------------------------------------ input

	private bind(): void
	{
		try
		{
			if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
			this.keyFn = (e: KeyboardEvent) => { this.onKey(e); };
			window.addEventListener('keydown', this.keyFn, true);
		}
		catch (e) { /* headless */ }
	}

	/** Esc ends the session when no dance and no menu is using it (public for tests). */
	public onKey(e: any): boolean
	{
		if (!e || e.repeat || !this.session) return false;
		const code = e.code || e.key || '';
		if (code !== 'Escape' && code !== 'Esc') return false;
		const w = this.core.w || {};
		if (w.realismPaused || this.core.menuOpen || (this.dance && this.dance.active)) return false;
		if (this.clock - this.menuClosedAt < 0.25) return false;    // the same Esc just closed her menu
		if (w.realismUIBlocking) return false;
		try { if (e.preventDefault) e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); } catch (x) { /* ignore */ }
		this.endSession('esc');
		return true;
	}

	// ------------------------------------------------------------------ HUD

	/** Small heart + bar while a session runs (DOM only; skipped headless). */
	private renderHud(): void
	{
		if (this.cfg.hud === false || !hasDom()) return;
		const S = this.session;
		if (!S) { if (this.hud && this.hudSig !== 'off') { this.hud.style.display = 'none'; this.hudSig = 'off'; } return; }
		const L = this.loveOfSlot(S.slot);
		const sig = (S.slot.name || '') + '|' + Math.round(L * 2);
		if (sig === this.hudSig) return;
		this.hudSig = sig;
		try
		{
			if (!this.hud)
			{
				const el = document.createElement('div');
				el.className = 'rl-vip-love';
				el.style.cssText = 'position:fixed;right:18px;top:38%;z-index:9998;width:150px;padding:8px 10px;border-radius:10px;background:rgba(20,6,16,0.78);'
					+ 'border:1px solid rgba(255,60,170,0.55);color:#fff;font:12px/1.3 sans-serif;pointer-events:none;';
				document.body.appendChild(el);
				this.hud = el;
			}
			const pct = Math.max(0, Math.min(100, L));
			this.hud.innerHTML = '<div style="display:flex;align-items:center;gap:6px"><span style="font-size:18px;color:#ff3d9a">\u2665</span><b>' + esc(S.slot.name || 'Dancer') + '</b>'
				+ '<span style="margin-left:auto;opacity:.85">' + Math.floor(pct) + '%</span></div>'
				+ '<div style="margin-top:5px;height:7px;border-radius:4px;background:rgba(255,255,255,0.18);overflow:hidden"><div style="height:100%;width:' + pct.toFixed(1) + '%;background:linear-gradient(90deg,#ff7ac2,#ff2d8a)"></div></div>';
			this.hud.style.display = '';
		}
		catch (e) { /* ignore */ }
	}

	public get hudVisible(): boolean { return !!(this.hud && this.hud.style.display !== 'none'); }
}

function esc(s: string): string { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]); }

/** Installs the VIP sessions (RealismClubs hook, after installVipDance). */
export function installVipLove(core: any, clubs: any, vd: VipDancers, dance: VipPrivateDance): VipLove
{
	const l = new VipLove(core, clubs, vd, dance);
	core.addUpdater(l);
	return l;
}
