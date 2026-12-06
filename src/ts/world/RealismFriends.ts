/*
 * RealismFriends.ts
 * -----------------
 * Developer C: making friends with people in San Verano County (and with other online players).
 *
 *  - Walk up to a pedestrian: [E] "Talk". Chat, compliment, joke or give them food from your bag;
 *    friendliness (0..100) builds up per person. At 35+ they give you their number (phone contact).
 *    The pedestrian waits while you talk (RealismNPCs.stun, renewed while the menu is open).
 *  - Phone Contacts / Messages apps (replace the old placeholders): text a contact (preset messages,
 *    replies come back after a moment, by friendliness and time of day), ask them to hang out, offer
 *    them a ride. Friends text you sometimes asking for a pick-up.
 *  - Hang out / pick up: they pick a place nearby (map marker + GPS waypoint) and wait there. Walk up
 *    and they follow you; drive up and stop next to them and they get in a free passenger seat. With a
 *    destination they ask you to drop them off there (stop close by); without one, stop and press
 *    [E] "Drop off". Get out of the car and they get out and follow you. [E] near them on foot: chat or
 *    say goodbye.
 *  - Other players (realism-multiplayer.js, Supabase broadcast 'social', [C] hook there): online players
 *    show in Contacts; add them, text them (free text), send a pick-up request with your position
 *    (they get a marker). Without multiplayer the same calls are exposed as hooks.
 *
 * NPC identity: 'npc:<look>' (the pedestrian's seeded clothing seed; the county is generated from a
 * fixed seed so it is the same person next session). Players: 'player:<connId>' (+ their name).
 *
 * localStorage 'realism.friends.v1' = { v: 1, people: { [cid]: { id, kind: 'npc' | 'player', name, f, contact, look, gender,
 *     met, last } }, threads: { [cid]: [{ me: boolean, text, ts }] (last 40) }, unread: { [cid]: n } }
 * API, merged into (world as any).realismSocial (the laptop's social-media object keeps all its methods):
 *     contacts(), addContact(npcOrPlayer), removeContact(id), friendship(id), friends(), text(id, msg),
 *     hangOut(id), pickup(id), threads(id?), onMessage(cb), companion(), person(id), talkTo(npcBody),
 *     receivePlayerMessage(payload)   (hook for a multiplayer layer)
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import {
	CivilMenu, MenuRow, EKey, cfgSection, lsGet, lsSet, esc, hash01, npcHash01, civilFx, rrToast, playerChar, playerPos, playerDrives, vehicleSpeed,
	inputBlocked, registerPhoneApp, bindClicks, refreshPhoneApp, addMarker, removeMarker, setWaypoint, clearWaypoint,
} from './RealismCivilCommon';
import { CivilPerson, freePassengerSeat } from './RealismCivilPeople';
import { JobPrompt } from './RealismWorkTasks';
import { storeName, storeKind } from './RealismShops';

export const FRIENDS_KEY = 'realism.friends.v1';

const FIRST_M = ['Marcus', 'Andre', 'Luis', 'Jordan', 'Tyler', 'Devon', 'Carlos', 'Mike', 'Jamal', 'Ethan', 'Omar', 'Kevin', 'Diego', 'Ryan', 'Darnell', 'Hector', 'Sam', 'Trey', 'Nate', 'Victor'];
const FIRST_F = ['Jasmine', 'Maria', 'Alicia', 'Brianna', 'Sofia', 'Kayla', 'Tasha', 'Emily', 'Nia', 'Rosa', 'Destiny', 'Hannah', 'Gabriela', 'Imani', 'Lauren', 'Vanessa', 'Chloe', 'Aaliyah', 'Megan', 'Lucia'];
const LAST = ['Johnson', 'Garcia', 'Williams', 'Rivera', 'Brown', 'Lopez', 'Davis', 'Martinez', 'Jackson', 'Nguyen', 'Thomas', 'Hernandez', 'Moore', 'Kim', 'Walker', 'Reyes', 'Harris', 'Clark', 'Lewis', 'Ortiz'];

export function npcName(look: number, female: boolean): string
{
	const L = female ? FIRST_F : FIRST_M;
	return L[Math.floor(hash01('fn' + look) * L.length) % L.length] + ' ' + LAST[Math.floor(hash01('ln' + look) * LAST.length) % LAST.length];
}

export function friendLabel(f: number): string
{
	return f >= 90 ? 'Best friend' : f >= 70 ? 'Close friend' : f >= 50 ? 'Friend' : f >= 25 ? 'Acquaintance' : 'Stranger';
}

/** Friendliness gain for a talk action (pure, for tests). r = 0..1 random. */
export function talkGain(action: string, f: number, r: number): number
{
	const damp = 1 - Math.min(0.6, f / 200);   // slower near the top
	if (action === 'chat') return Math.round((5 + r * 7) * damp);
	if (action === 'compliment') return r < 0.18 ? -4 : Math.round((4 + r * 12) * damp);
	if (action === 'joke') return r < 0.25 ? -3 : Math.round((3 + r * 11) * damp);
	if (action === 'gift') return Math.round((12 + r * 8) * damp);
	return 0;
}

interface Person { id: string; kind: string; name: string; f: number; contact: boolean; look: number; gender: string; met: number; last: number; }
interface Msg { me: boolean; text: string; ts: number; pin?: { x: number; z: number; label: string }; }

const PRESETS = ['Hey, what\'s up?', 'Wanna hang out?', 'Need a ride somewhere?', 'Where are you at?', 'Thanks, that was fun!'];

export class RealismFriends implements IUpdatable
{
	public updateOrder = 5.3;
	public settings: any;
	public state: { v: number; people: { [id: string]: Person }; threads: { [id: string]: Msg[] }; unread: { [id: string]: number } };
	public comp: any = null;    // companion: { cid, person, phase, meet, dest, t, car }
	private ctx: RealismCtx;
	private world: any;
	private prompt: JobPrompt;
	private compPrompt: JobPrompt;
	private near: any = null;   // NPC body in reach
	private acc = 0;
	private tmp = new THREE.Vector3();
	private tmp2 = new THREE.Vector3();
	private anchorV = new THREE.Vector3();
	private listeners: ((id: string, m: Msg) => void)[] = [];
	private talking: any = null;
	private stunTimer: any = 0;
	private nextAsk = 0;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = cfgSection(ctx, 'social', { enabled: true, contactAt: 35, hangoutAt: 50, pickupRequests: true, askMinutes: [6, 14] });
		const s = lsGet(FRIENDS_KEY);
		this.state = { v: 1, people: s && s.people || {}, threads: s && s.threads || {}, unread: s && s.unread || {} };
		this.prompt = new JobPrompt(this.world, 'rrTalk');
		this.compPrompt = new JobPrompt(this.world, 'rrCompanion');
		this.nextAsk = Date.now() + this.askDelay();
		this.expose();
		EKey.on(18, () => this.press());
		registerPhoneApp(this.world, { id: 'contacts', name: 'Contacts', icon: '&#x1F464;', color: '#2874a6', render: (el) => this.renderContacts(el) });
		registerPhoneApp(this.world, { id: 'messages', name: 'Messages', icon: '&#x1F4AC;', color: '#27ae60', render: (el) => this.renderMessages(el) });
		this.hookMultiplayer();
	}

	private askDelay(): number
	{
		const r = this.settings.askMinutes instanceof Array ? this.settings.askMinutes : [6, 14];
		return (r[0] + Math.random() * Math.max(0, r[1] - r[0])) * 60000;
	}

	private save(): void
	{
		for (const k in this.state.threads) if (this.state.threads.hasOwnProperty(k) && this.state.threads[k].length > 40) this.state.threads[k] = this.state.threads[k].slice(-40);
		lsSet(FRIENDS_KEY, this.state);
	}

	// ------------------------------------------------------------------ API

	private expose(): void
	{
		const w = this.world;
		const self = this;
		const api: any = w.realismSocial && typeof w.realismSocial === 'object' ? w.realismSocial : {};
		api.contacts = (): Person[] => self.contacts();
		api.addContact = (x: any): Person => self.addContact(x);
		api.removeContact = (id: string): boolean => { const p = self.state.people[id]; if (!p) return false; p.contact = false; self.save(); return true; };
		api.friendship = (id: string): number => { const p = self.state.people[id]; return p ? p.f : 0; };
		api.friends = (): Person[] => self.allPeople().filter((p) => p.f >= 50);
		api.person = (id: string): Person => self.state.people[id] || null;
		api.text = (id: string, msg: string): boolean => self.send(id, msg);
		api.hangOut = (id: string): boolean => self.askHangout(id, false);
		api.pickup = (id: string): boolean => self.askHangout(id, true);
		api.threads = (id?: string): any => id ? (self.state.threads[id] || []).slice(0) : JSON.parse(JSON.stringify(self.state.threads));
		api.onMessage = (cb: (id: string, m: any) => void): void => { if (typeof cb === 'function') self.listeners.push(cb); };
		api.companion = (): any => self.comp ? { id: self.comp.cid, phase: self.comp.phase, meet: self.comp.meet, dest: self.comp.dest } : null;
		api.talkTo = (npc: any): boolean => self.talkTo(npc);
		api.receivePlayerMessage = (payload: any): void => self.onPlayerPayload(payload);
		api.friendsSystem = this;
		w.realismSocial = api;
		// the laptop may build its social object later and replace ours: merge back in (polled briefly)
		let tries = 0;
		const keep = () =>
		{
			tries++;
			const cur = w.realismSocial;
			if (cur !== api && cur && typeof cur === 'object') { for (const k in api) if (api.hasOwnProperty(k) && cur[k] === undefined) cur[k] = api[k]; }
			if (tries < 30 && typeof setTimeout !== 'undefined') setTimeout(keep, 1000);
		};
		if (typeof setTimeout !== 'undefined') setTimeout(keep, 1000);
	}

	public allPeople(): Person[] { const out: Person[] = []; for (const k in this.state.people) if (this.state.people.hasOwnProperty(k)) out.push(this.state.people[k]); return out; }
	public contacts(): Person[] { return this.allPeople().filter((p) => p.contact).sort((a, b) => b.last - a.last); }

	private personFromNPC(b: any): Person
	{
		const a = b && b.agent ? b.agent : b;
		if (!a || typeof a.look !== 'number') return null;
		const id = 'npc:' + a.look;
		let p = this.state.people[id];
		if (!p)
		{
			const npcs: any = this.world.realismNPCs;
			const vars: any[] = npcs && npcs.modelVariants ? npcs.modelVariants : [];
			const vi = b && typeof b.variantIndex === 'number' ? b.variantIndex : (vars.length ? Math.floor(npcHash01(a.look + 97.31) * vars.length) : -1);
			const key = vi >= 0 && vars[vi] ? String(vars[vi].key).toLowerCase() : (hash01('g' + a.look) < 0.5 ? 'female' : 'male');
			const female = key.indexOf('female') === 0;
			p = { id: id, kind: 'npc', name: npcName(a.look, female), f: 0, contact: false, look: a.look, gender: female ? 'female' : 'male', met: Date.now(), last: Date.now() };
			this.state.people[id] = p;
		}
		return p;
	}

	public addContact(x: any): Person
	{
		let p: Person = null;
		if (typeof x === 'string' && this.state.people[x]) p = this.state.people[x];
		else if (x && (x.agent || typeof x.look === 'number')) p = this.personFromNPC(x);
		else if (x && (x.connId || x.playerId || (x.id && x.name)))
		{
			const id = 'player:' + String(x.connId || x.playerId || x.id).slice(0, 64);
			p = this.state.people[id] || { id: id, kind: 'player', name: String(x.name || 'Player').slice(0, 16), f: 50, contact: false, look: 0, gender: 'male', met: Date.now(), last: Date.now() };
			if (x.name) p.name = String(x.name).slice(0, 16);
			this.state.people[id] = p;
		}
		if (!p) return null;
		p.contact = true; p.last = Date.now();
		this.save();
		refreshPhoneApp(this.world, 'contacts');
		return p;
	}

	// ------------------------------------------------------------------ talking to pedestrians

	private nearestNPC(p: THREE.Vector3): any
	{
		const npcs: any = this.world.realismNPCs;
		if (!npcs || typeof npcs.visible !== 'function') return null;
		const list: any[] = npcs.visible();
		const ch = playerChar(this.world);
		let fx = 0, fz = 1;
		try { const d = new THREE.Vector3(0, 0, 1).applyQuaternion(ch.quaternion); fx = d.x; fz = d.z; } catch (e) { /* ignore */ }
		let best: any = null, bd = 2.4 * 2.4;
		for (let i = 0; i < list.length; i++)
		{
			const b = list[i];
			if (!b || !b.alive || !b.agent || b.agent.detained || !b.root) continue;
			const q = b.root.position;
			if (Math.abs(q.y - p.y) > 1.6) continue;
			const dx = q.x - p.x, dz = q.z - p.z, d2 = dx * dx + dz * dz;
			if (d2 > bd) continue;
			if (d2 > 0.8 && (dx * fx + dz * fz) < 0) continue;   // behind you
			bd = d2; best = b;
		}
		return best;
	}

	public update(timeStep: number, unscaled: number): void
	{
		const dt = unscaled || timeStep || 0;
		if (this.comp) this.updateCompanion(dt);
		this.acc += dt;
		if (this.acc < 0.15) return;
		this.acc = 0;
		this.maybeAsk();
		if (this.settings.enabled === false || inputBlocked(this.world)) { this.near = null; this.prompt.set(null); this.compPrompt.set(null); return; }
		const ch = playerChar(this.world);
		if (!ch || !playerPos(this.world, this.tmp)) { this.near = null; this.prompt.set(null); return; }
		// companion prompt
		this.updateCompanionPrompt(ch);
		if (ch.occupyingSeat || ch.controlledObject) { this.near = null; this.prompt.set(null); return; }
		const b = this.nearestNPC(this.tmp);
		this.near = b;
		if (!b) { this.prompt.set(null); return; }
		const p = this.personFromNPCPeek(b);
		this.anchorV.set(b.root.position.x, b.root.position.y + 1.6, b.root.position.z);
		this.prompt.set([{ key: 'E', label: 'Talk' + (p ? ' to ' + p.name.split(' ')[0] : '') }], { priority: 1, anchor: this.anchorV });
	}

	private personFromNPCPeek(b: any): Person { return b && b.agent ? this.state.people['npc:' + b.agent.look] || null : null; }

	private press(): boolean
	{
		if (inputBlocked(this.world)) return false;
		if (this.comp && this.comp.person && this.compPrompt.active() && this.comp.prompt) { this.comp.prompt(); return true; }
		if (!this.near || !this.prompt.active()) return false;
		return this.talkTo(this.near);
	}

	public talkTo(b: any): boolean
	{
		const p = this.personFromNPC(b);
		if (!p) return false;
		const npcs: any = this.world.realismNPCs;
		if (npcs && typeof npcs.stun === 'function' && b.root) npcs.stun(b, 6);
		this.talking = b;
		clearInterval(this.stunTimer);
		this.stunTimer = setInterval(() => { if (this.talking && npcs && npcs.stun) npcs.stun(this.talking, 6); }, 4000);
		// face the player
		try { const pl = playerChar(this.world); if (pl && b.root) b.root.rotation.y = Math.atan2(pl.position.x - b.root.position.x, pl.position.z - b.root.position.z); } catch (e) { /* ignore */ }
		const cd: { [k: string]: number } = {};
		let line = this.greeting(p);
		CivilMenu.get(this.world).open(() =>
		{
			const rows: MenuRow[] = [];
			const act = (k: string, label: string, sub: string, fn?: () => void) => rows.push({
				label: label, sub: sub, disabled: !!cd[k] && Date.now() < cd[k],
				act: () => { cd[k] = Date.now() + 9000; if (fn) fn(); else line = this.react(p, k); }, keep: true,
			});
			act('chat', '&#x1F4AC; Small talk', 'Ask how their day is going');
			act('compliment', '&#x1F44D; Compliment them', 'Usually goes well');
			act('joke', '&#x1F602; Tell a joke', 'Hit or miss');
			const food = this.giftable();
			if (food) act('gift', '&#x1F381; Give them ' + esc(food.name.toLowerCase()), 'From your bag', () => { const inv = this.world.realismInventory; if (inv && inv.remove(food.id, 1)) line = this.react(p, 'gift'); });
			if (!p.contact) rows.push({
				label: '&#x1F4F1; Ask for their number', sub: p.f >= this.settings.contactAt ? 'They seem to like you' : 'Get to know them first',
				act: () => { if (p.f >= this.settings.contactAt) { this.addContact(p.id); line = '"Sure! Here, put it in your phone." (' + esc(p.name) + ' added to contacts)'; } else { line = '"Haha, maybe some other time."'; this.bump(p, -2); } }, keep: true,
			});
			rows.push({
				label: '&#x1F91D; Ask to hang out', sub: p.f >= this.settings.hangoutAt ? 'They will pick a spot nearby' : 'Needs ' + friendLabel(this.settings.hangoutAt).toLowerCase(),
				disabled: !!this.comp, act: () => { if (this.askHangout(p.id, false, true)) { line = '"Yeah, let\'s do it! Meet me there, I\'ll send you the spot."'; } else line = '"Not today, sorry."'; }, keep: true,
			});
			rows.push({ label: '&#x1F44B; Bye', act: () => { /* close */ } });
			return { title: p.name, subtitle: this.heart(p) + '<br><i>' + line + '</i>', rows: rows };
		}, () => { clearInterval(this.stunTimer); this.talking = null; });
		return true;
	}

	private heart(p: Person): string
	{
		const n = Math.round(p.f / 10);
		let s = '';
		for (let i = 0; i < 10; i++) s += i < n ? '&#x2764;&#xFE0F;' : '&#x1F90D;';
		return '<span style="font-size:10px;letter-spacing:-1px">' + s + '</span> ' + friendLabel(p.f) + ' (' + Math.round(p.f) + ')';
	}

	private giftable(): any
	{
		const inv = this.world.realismInventory, sh = this.world.realismShops;
		if (!inv || !sh || typeof inv.list !== 'function') return null;
		const l = inv.list().filter((r: any) => sh.isConsumable(r.id) && r.qty > 0);
		return l.length ? { id: l[0].id, name: l[0].name } : null;
	}

	private bump(p: Person, d: number): void
	{
		const before = p.f;
		p.f = Math.max(0, Math.min(100, p.f + d));
		p.last = Date.now();
		this.save();
		if (Math.floor(before / 25) !== Math.floor(p.f / 25) && p.f > before) civilFx('\u2764\uFE0F ' + p.name.split(' ')[0] + ' is now your ' + friendLabel(p.f).toLowerCase());
	}

	private greeting(p: Person): string
	{
		const h = this.world.realismTime ? this.world.realismTime.hour : 12;
		const tod = h < 12 ? 'Morning' : h < 18 ? 'Hey' : 'Evening';
		if (p.f >= 70) return '"' + tod + '! Good to see you again!"';
		if (p.f >= 35) return '"Oh hey, it\'s you. What\'s up?"';
		if (p.f > 0) return '"Hi again."';
		return '"Uh, hi? Can I help you?"';
	}

	private react(p: Person, k: string): string
	{
		const d = talkGain(k, p.f, Math.random());
		this.bump(p, d);
		const good: { [k: string]: string[] } = {
			chat: ['"Not bad, just heading to grab some food."', '"Long day at work, but it\'s fine."', '"Can\'t complain! Nice weather, right?"'],
			compliment: ['"Aw, thanks! You\'re sweet."', '"Ha, appreciate it!"', '"You just made my day."'],
			joke: ['"Hahaha, okay that\'s actually funny."', '"Pfft, you\'re ridiculous."', '"I\'m stealing that one."'],
			gift: ['"For me? Thank you so much!"', '"Oh nice, I was starving!"'],
		};
		const bad: { [k: string]: string[] } = { compliment: ['"...Okay, that was weird."'], joke: ['"...I don\'t get it."'], chat: ['"Mm-hm."'], gift: ['"Uh, thanks."'] };
		const L = d > 0 ? good[k] : bad[k];
		return (L ? L[Math.floor(Math.random() * L.length)] : '"..."') + ' (' + (d >= 0 ? '+' : '') + d + ')';
	}

	// ------------------------------------------------------------------ messages

	private push(id: string, m: Msg): void
	{
		(this.state.threads[id] || (this.state.threads[id] = [])).push(m);
		if (!m.me)
		{
			this.state.unread[id] = (this.state.unread[id] || 0) + 1;
			const p = this.state.people[id];
			const ph: any = this.world.realismUI ? this.world.realismUI.phone : null;
			if (!(ph && ph.isOpen && ph.app === 'messages' && this.openThread === id)) rrToast('\uD83D\uDCAC ' + (p ? p.name.split(' ')[0] : 'Message') + ': ' + m.text, 3800);
			else this.state.unread[id] = 0;
			for (const l of this.listeners) { try { l(id, m); } catch (e) { /* ignore */ } }
		}
		this.save();
		refreshPhoneApp(this.world, 'messages');
		refreshPhoneApp(this.world, 'contacts');
	}

	/** You text a contact. NPCs answer after a moment; players get it over the network. */
	public send(id: string, text: string): boolean
	{
		const p = this.state.people[id];
		const t = String(text || '').trim().slice(0, 240);
		if (!p || !t) return false;
		this.push(id, { me: true, text: t, ts: Date.now() });
		p.last = Date.now();
		if (p.kind === 'player') return this.sendPlayer(p, { kind: 'text', text: t });
		const delay = 1500 + Math.random() * 3500;
		setTimeout(() =>
		{
			const low = t.toLowerCase();
			if (low.indexOf('hang') >= 0) { this.askHangout(id, false); return; }
			if (low.indexOf('ride') >= 0) { this.askHangout(id, true); return; }
			this.push(id, { me: false, text: this.npcReply(p, low), ts: Date.now() });
			if (Math.random() < 0.5) this.bump(p, 1);
		}, delay);
		return true;
	}

	private npcReply(p: Person, low: string): string
	{
		const h = this.world.realismTime ? this.world.realismTime.hour : 12;
		if (h >= 1 && h < 7) return 'zzz... it\'s late, text me tomorrow';
		if (low.indexOf('where') >= 0) return ['Around downtown', 'At home, chilling', 'Just got off work', 'Getting food lol'][Math.floor(Math.random() * 4)];
		if (low.indexOf('thank') >= 0) return p.f >= 50 ? 'Anytime! \uD83D\uDE04' : 'np';
		if (p.f >= 70) return ['Heyyy! Not much, you?', 'Was just thinking about you lol', 'Bored. Entertain me \uD83D\uDE02'][Math.floor(Math.random() * 3)];
		if (p.f >= 35) return ['Not much, wbu?', 'Hey! Just relaxing', 'Sup'][Math.floor(Math.random() * 3)];
		return ['Who is this?', 'hey', 'k'][Math.floor(Math.random() * 3)];
	}

	/** Friends sometimes ask you for a ride. */
	private maybeAsk(): void
	{
		if (!this.settings.pickupRequests || this.comp || Date.now() < this.nextAsk) return;
		this.nextAsk = Date.now() + this.askDelay();
		const cand = this.contacts().filter((p) => p.kind === 'npc' && p.f >= 40);
		if (!cand.length) return;
		const h = this.world.realismTime ? this.world.realismTime.hour : 12;
		if (h >= 2 && h < 7) return;
		const p = cand[Math.floor(Math.random() * cand.length)];
		const spot = this.pickSpot(120, 600);
		if (!spot) return;
		const dest = this.pickSpot(400, 1600, spot);
		const m: Msg = { me: false, text: 'Hey! Any chance you could pick me up at ' + spot.label + '? Need to get to ' + (dest ? dest.label : 'somewhere') + ' \uD83D\uDE4F', ts: Date.now(), pin: { x: spot.x, z: spot.z, label: spot.label } };
		(m as any).offer = { spot: spot, dest: dest };
		this.push(p.id, m);
	}

	// ------------------------------------------------------------------ places

	/** A place to meet: in front of a shop / landmark between rMin and rMax from the player (or `from`). */
	public pickSpot(rMin: number, rMax: number, from?: { x: number; z: number }): { x: number; y: number; z: number; label: string } | null
	{
		const c = from || (playerPos(this.world, this.tmp2) ? { x: this.tmp2.x, z: this.tmp2.z } : null);
		if (!c) return null;
		const bs: any[] = (this.ctx.data.buildings || []).filter((b: any) => b && !b.closed && (b.kind === 'shop' || b.label) && b.kind !== 'prop' && b.custom !== 'prison' && b.sub !== 'cellblock');
		const ok: any[] = [];
		for (const b of bs) { const d = Math.sqrt((b.x - c.x) * (b.x - c.x) + (b.z - c.z) * (b.z - c.z)); if (d >= rMin && d <= rMax) ok.push(b); }
		const list = ok.length ? ok : bs;
		if (!list.length) return null;
		const b = list[Math.floor(Math.random() * list.length)];
		const x = b.x + Math.sin(b.rot) * (b.d / 2 + 3.2), z = b.z + Math.cos(b.rot) * (b.d / 2 + 3.2);
		let y = 0;
		try { y = this.ctx.data.heightAt(x, z); } catch (e) { y = b.baseY || 0; }
		let label = b.signName || b.label;
		if (!label) { try { label = storeName(b, storeKind(b)); } catch (e) { label = ''; } }
		label = label ? String(label).replace(/\b\w+/g, (w: string) => w.charAt(0) + w.slice(1).toLowerCase()) : 'the ' + (b.sub || 'store');
		return { x: x, y: y, z: z, label: label };
	}

	// ------------------------------------------------------------------ hang out / pick up

	/** Asks a contact (or the person you are talking to) to hang out; pickup = they need a ride. */
	public askHangout(id: string, pickup: boolean, inPerson?: boolean, offer?: any): boolean
	{
		const p = this.state.people[id];
		if (!p) return false;
		if (p.kind === 'player')
		{
			if (!playerPos(this.world, this.tmp)) return false;
			return this.sendPlayer(p, { kind: pickup ? 'pickup' : 'hangout', x: Math.round(this.tmp.x), z: Math.round(this.tmp.z), text: pickup ? 'Can you pick me up? I sent my location.' : 'Wanna hang out? Here\'s where I am.' });
		}
		const reply = (t: string, pin?: any) => { if (!inPerson) this.push(id, { me: false, text: t, ts: Date.now(), pin: pin }); };
		if (this.comp) { reply('Already with you lol'); return false; }
		const need = pickup ? Math.max(25, this.settings.hangoutAt - 15) : this.settings.hangoutAt;
		if (p.f < need) { reply(['Maybe another time', 'Can\'t today, sorry', 'Busy rn'][Math.floor(Math.random() * 3)]); return false; }
		const h = this.world.realismTime ? this.world.realismTime.hour : 12;
		if (h >= 2 && h < 7 && !offer) { reply('It\'s way too late, I\'m in bed \uD83D\uDE34'); return false; }
		const spot = offer && offer.spot ? offer.spot : this.pickSpot(inPerson ? 80 : 150, inPerson ? 300 : 700);
		if (!spot) { reply('Hmm, let me get back to you'); return false; }
		const dest = offer ? offer.dest : (pickup ? this.pickSpot(400, 1600, spot) : null);
		this.startCompanion(p, spot, dest);
		reply(pickup ? 'Omg yes! I\'m at ' + spot.label + (dest ? ', need to get to ' + dest.label : '') + '. Marked it on your map \uD83D\uDCCD' :
			'Sure! Meet me at ' + spot.label + ', marked it on your map \uD83D\uDCCD', { x: spot.x, z: spot.z, label: spot.label });
		return true;
	}

	private startCompanion(p: Person, spot: any, dest: any): void
	{
		this.endCompanion(false);
		this.comp = { cid: p.id, person: null, phase: 'meet', meet: spot, dest: dest, t: 0, car: null, since: Date.now() };
		addMarker(this.world, { id: 'rr-friend-meet', x: spot.x, z: spot.z, kind: 'friend', label: 'Meet ' + p.name.split(' ')[0] }, 'friend', '#e91e63');
		setWaypoint(this.world, spot.x, spot.z, 'Meet ' + p.name.split(' ')[0]);
	}

	public endCompanion(wave: boolean): void
	{
		const c = this.comp;
		if (!c) return;
		removeMarker(this.world, 'rr-friend-meet');
		removeMarker(this.world, 'rr-friend-dest');
		clearWaypoint(this.world, 'Meet ' + this.firstName(c.cid));
		clearWaypoint(this.world, 'Drop off ' + this.firstName(c.cid));
		if (c.person)
		{
			if (wave && c.person.state !== 'seated')
			{
				const pr = c.person;
				const a = pr.root.rotation.y + Math.PI * (0.6 + Math.random() * 0.8);
				pr.walkTo(pr.root.position.x + Math.sin(a) * 25, pr.root.position.z + Math.cos(a) * 25);
				this.leaving.push({ person: pr, t: 9 });
			}
			else c.person.dispose();
		}
		this.comp = null;
		this.compPrompt.set(null);
	}

	private leaving: { person: CivilPerson; t: number }[] = [];
	private firstName(id: string): string { const p = this.state.people[id]; return p ? p.name.split(' ')[0] : 'friend'; }

	private updateCompanion(dt: number): void
	{
		for (let i = this.leaving.length - 1; i >= 0; i--)
		{
			const l = this.leaving[i];
			l.t -= dt;
			l.person.update(dt);
			if (l.t <= 0) { l.person.dispose(); this.leaving.splice(i, 1); }
		}
		const c = this.comp;
		const ch = playerChar(this.world);
		if (!c || !ch || !playerPos(this.world, this.tmp)) return;
		const p = this.state.people[c.cid];
		if (!p) { this.endCompanion(false); return; }
		const P = this.tmp;
		c.t += dt;
		const car = playerDrives(this.world);
		const camPos = this.world.camera ? this.world.camera.position : undefined;
		if (c.phase === 'meet')
		{
			const dm = Math.sqrt((P.x - c.meet.x) * (P.x - c.meet.x) + (P.z - c.meet.z) * (P.z - c.meet.z));
			if (!c.person && dm < 140)
			{
				c.person = new CivilPerson(this.ctx, p.look, p.gender);
				c.person.place(c.meet.x, c.meet.y, c.meet.z, Math.random() * Math.PI * 2);
			}
			if (c.person)
			{
				if (dm < 25 && !ch.occupyingSeat) c.person.root.rotation.y = Math.atan2(P.x - c.meet.x, P.z - c.meet.z);
				if (!ch.occupyingSeat && dm < 3.5)
				{
					c.phase = 'follow'; c.person.follow(ch);
					removeMarker(this.world, 'rr-friend-meet'); clearWaypoint(this.world, 'Meet ' + this.firstName(c.cid));
					civilFx('\uD83D\uDC4B ' + this.firstName(c.cid) + ': "Hey! ' + (c.dest ? 'Where\'s your car?' : 'What are we doing?') + '"', 2600);
				}
				else if (car && dm < 9 && vehicleSpeed(car) < 2) this.board(c, car);
			}
			if (c.t > 900) { this.push(c.cid, { me: false, text: 'Guess you\'re not coming... \uD83D\uDE12', ts: Date.now() }); this.bump(p, -8); this.endCompanion(false); }
		}
		else if (c.phase === 'follow')
		{
			if (car && c.person)
			{
				const cp = car.position;
				const d = Math.sqrt((cp.x - c.person.root.position.x) * (cp.x - c.person.root.position.x) + (cp.z - c.person.root.position.z) * (cp.z - c.person.root.position.z));
				if (d < 16 && vehicleSpeed(car) < 3) this.board(c, car);
			}
		}
		else if (c.phase === 'boarding')
		{
			c.bt = (c.bt || 0) + dt;
			if (c.bt > 6 && c.person && c.seat && c.person.state !== 'seated') this.seated(c);
			if (!car || car !== c.car) { c.phase = 'follow'; c.person.follow(ch); }
		}
		else if (c.phase === 'riding')
		{
			const inCar = ch.occupyingSeat && ch.occupyingSeat.vehicle === c.car;
			if (!inCar)
			{
				c.person.leaveSeat(); c.person.follow(ch); c.phase = 'follow';
			}
			else if (c.dest)
			{
				const cp = c.car.position;
				const dd = Math.sqrt((cp.x - c.dest.x) * (cp.x - c.dest.x) + (cp.z - c.dest.z) * (cp.z - c.dest.z));
				if (dd < 18 && vehicleSpeed(c.car) < 1.5) this.dropOff(true);
			}
		}
		if (c.person && this.comp === c) c.person.update(dt, camPos);
	}

	private board(c: any, car: any): void
	{
		const seat = freePassengerSeat(car);
		if (!seat) { if (!c.noSeatMsg) { civilFx(this.firstName(c.cid) + ': "There\'s no room in there!"'); c.noSeatMsg = true; } return; }
		c.car = car; c.seat = seat; c.phase = 'boarding'; c.bt = 0;
		removeMarker(this.world, 'rr-friend-meet'); clearWaypoint(this.world, 'Meet ' + this.firstName(c.cid));
		const sp = new THREE.Vector3();
		try { seat.seatPointObject.getWorldPosition(sp); } catch (e) { sp.copy(car.position); }
		const side = new THREE.Vector3(sp.x - car.position.x, 0, sp.z - car.position.z);
		if (side.lengthSq() < 0.01) side.set(1, 0, 0);
		side.normalize();
		c.person.walkTo(sp.x + side.x * 1.1, sp.z + side.z * 1.1, () => this.seated(c), 2.2);
	}

	private seated(c: any): void
	{
		if (!c.person || !c.seat || this.comp !== c) return;
		if (!c.person.sitIn(c.seat)) { c.person.place(c.car.position.x, c.car.position.y, c.car.position.z); c.person.root.visible = false; }
		c.phase = 'riding';
		const nm = this.firstName(c.cid);
		if (c.dest)
		{
			addMarker(this.world, { id: 'rr-friend-dest', x: c.dest.x, z: c.dest.z, kind: 'friend', label: 'Drop off ' + nm }, 'flag', '#e91e63');
			setWaypoint(this.world, c.dest.x, c.dest.z, 'Drop off ' + nm);
			civilFx('\uD83D\uDE97 ' + nm + ': "Thanks! Can you take me to ' + c.dest.label + '?"', 3000);
		}
		else civilFx('\uD83D\uDE97 ' + nm + ' got in. Drive anywhere; stop and press E to drop them off.', 3000);
	}

	public dropOff(atDest: boolean): void
	{
		const c = this.comp;
		if (!c || !c.person) return;
		const p = this.state.people[c.cid];
		if (c.person.state === 'seated') c.person.leaveSeat();
		const mins = (Date.now() - c.since) / 60000;
		const gain = (atDest ? 10 : 5) + Math.min(6, Math.round(mins));
		if (p) this.bump(p, gain);
		civilFx('\uD83D\uDC4B ' + this.firstName(c.cid) + ': "' + (atDest ? 'Thanks for the ride!' : 'That was fun, see you!') + '" (+' + gain + ')', 2600);
		setTimeout(() => { if (p) this.push(p.id, { me: false, text: atDest ? 'Thanks again for the ride \u2764\uFE0F' : 'Had fun today!', ts: Date.now() }); }, 20000);
		this.endCompanion(true);
	}

	private updateCompanionPrompt(ch: any): void
	{
		const c = this.comp;
		if (!c || !c.person) { this.compPrompt.set(null); return; }
		const nm = this.firstName(c.cid);
		if (c.phase === 'riding' && c.car && vehicleSpeed(c.car) < 1.5)
		{
			c.prompt = () => this.dropOff(!!c.dest && false);
			this.compPrompt.set([{ key: 'E', label: 'Drop off ' + nm }], { priority: 3 });
			return;
		}
		if (c.phase === 'follow' && !ch.occupyingSeat)
		{
			const q = c.person.root.position;
			const d = Math.sqrt((q.x - this.tmp.x) * (q.x - this.tmp.x) + (q.z - this.tmp.z) * (q.z - this.tmp.z));
			if (d < 2.6)
			{
				c.prompt = () => this.companionMenu();
				this.anchorV.set(q.x, q.y + 1.6, q.z);
				this.compPrompt.set([{ key: 'E', label: 'Hang out with ' + nm }], { priority: 3, anchor: this.anchorV });
				return;
			}
		}
		c.prompt = null;
		this.compPrompt.set(null);
	}

	private companionMenu(): void
	{
		const c = this.comp;
		if (!c) return;
		const p = this.state.people[c.cid];
		let line = '"What\'s up?"';
		CivilMenu.get(this.world).open(() => ({
			title: p ? p.name : 'Friend', subtitle: (p ? this.heart(p) : '') + '<br><i>' + line + '</i>' + (c.dest ? '<br>Wants to go to ' + esc(c.dest.label) : ''),
			rows: [
				{ label: '&#x1F4AC; Chat', act: () => { if (p) line = this.react(p, 'chat'); }, keep: true },
				{ label: '&#x1F697; Get in my car', sub: 'Drive up next to them and stop', act: () => { line = '"Sure, bring the car around."'; }, keep: true },
				{ label: '&#x1F44B; Say goodbye', act: () => this.dropOff(false) },
			],
		}));
	}

	// ------------------------------------------------------------------ multiplayer

	private hookMultiplayer(): void
	{
		const tryHook = (n: number) =>
		{
			const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
			if (R && typeof R.onSocial === 'function') { R.onSocial((pl: any) => this.onPlayerPayload(pl)); return; }
			if (n < 60 && typeof setTimeout !== 'undefined') setTimeout(() => tryHook(n + 1), 2000);
		};
		tryHook(0);
	}

	public mpOnline(): boolean
	{
		const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		return !!(R && R.session && R.session.connected && typeof R.sendSocial === 'function');
	}

	public onlinePlayers(): { id: string; name: string; x: number; z: number }[]
	{
		const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		if (!R || !R.remotePlayers) return [];
		const out: any[] = [];
		for (const id in R.remotePlayers)
		{
			const rp = R.remotePlayers[id];
			if (!rp) continue;
			const g = rp.group;
			out.push({ id: id, name: rp.name || 'Player', x: g ? g.position.x : 0, z: g ? g.position.z : 0 });
		}
		return out;
	}

	private sendPlayer(p: Person, body: any): boolean
	{
		const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		const to = p.id.slice('player:'.length);
		if (!R || typeof R.sendSocial !== 'function') { rrToast('Not connected to an online server.'); return false; }
		return !!R.sendSocial(Object.assign({ to: to }, body));
	}

	/** Incoming social payload from another player: { from, name, to, kind: text | pickup | hangout | contact, text?, x?, z? }. */
	public onPlayerPayload(pl: any): void
	{
		if (!pl || !pl.from) return;
		if (pl.kind && String(pl.kind).indexOf('ride') === 0) return;   // rideshare (RealismRideshare) listens itself
		const id = 'player:' + String(pl.from).slice(0, 64);
		let p = this.state.people[id];
		if (!p) { p = { id: id, kind: 'player', name: String(pl.name || 'Player').slice(0, 16), f: 50, contact: false, look: 0, gender: 'male', met: Date.now(), last: Date.now() }; this.state.people[id] = p; }
		if (pl.name) p.name = String(pl.name).slice(0, 16);
		p.last = Date.now();
		const text = String(pl.text || '').slice(0, 240);
		if (pl.kind === 'contact') { this.push(id, { me: false, text: p.name + ' added you as a contact.', ts: Date.now() }); return; }
		const m: Msg = { me: false, text: text || (pl.kind === 'pickup' ? 'Can you pick me up?' : 'Hey!'), ts: Date.now() };
		if ((pl.kind === 'pickup' || pl.kind === 'hangout') && isFinite(pl.x) && isFinite(pl.z)) m.pin = { x: +pl.x, z: +pl.z, label: p.name };
		this.push(id, m);
	}

	// ------------------------------------------------------------------ phone apps

	private openThread = '';
	private draft = '';

	private renderContacts(el: HTMLElement): void
	{
		const list = this.contacts();
		let h = '<div class="rr-pa">';
		if (this.comp)
		{
			const nm = this.firstName(this.comp.cid);
			const ph = this.comp.phase === 'meet' ? 'waiting for you at ' + esc(this.comp.meet.label) : this.comp.phase === 'riding' ? 'in your car' + (this.comp.dest ? ', going to ' + esc(this.comp.dest.label) : '') : 'with you';
			h += '<div class="rr-confirm">&#x1F91D; <b>' + esc(nm) + '</b> is ' + ph + '<div class="rr-pa-btns">' +
				(this.comp.phase === 'meet' ? '<button class="rr-pa-btn" data-c="locate">Show on map</button>' : '') + '<button class="rr-pa-btn rr-bad" data-c="cancel">Cancel plans</button></div></div>';
		}
		if (!list.length) h += '<div class="rr-empty">No contacts yet.<br>Talk to people around San Verano County (E) and ask for their number.</div>';
		for (const p of list)
		{
			const un = this.state.unread[p.id] || 0;
			h += '<div style="padding:6px 2px;border-bottom:1px solid rgba(255,255,255,0.08)"><div class="rr-pa-row"><span>' + (p.kind === 'player' ? '&#x1F3AE; ' : '&#x1F464; ') + '<b>' + esc(p.name) + '</b>' +
				(un ? ' <small style="background:#e74c3c;border-radius:8px;padding:0 5px">' + un + '</small>' : '') + '</span><small class="rr-dim">' + friendLabel(p.f) + '</small></div>' +
				'<div class="rr-pa-btns"><button class="rr-pa-btn" data-c="text" data-a="' + esc(p.id) + '">Text</button><button class="rr-pa-btn" data-c="hang" data-a="' + esc(p.id) + '"' + (this.comp ? ' disabled' : '') + '>Hang out</button>' +
				'<button class="rr-pa-btn" data-c="ride" data-a="' + esc(p.id) + '"' + (this.comp ? ' disabled' : '') + '>' + (p.kind === 'player' ? 'Ask pick-up' : 'Offer ride') + '</button></div></div>';
		}
		if (this.mpOnline())
		{
			const on = this.onlinePlayers();
			h += '<h4>Online players</h4>';
			if (!on.length) h += '<div class="rr-dim">Nobody else on this server.</div>';
			for (const o of on)
			{
				const pid = 'player:' + o.id, have = this.state.people[pid] && this.state.people[pid].contact;
				h += '<div class="rr-pa-row" style="padding:4px 2px"><span>&#x1F3AE; ' + esc(o.name) + '</span>' + (have ? '<small class="rr-dim">in contacts</small>' : '<button class="rr-pa-btn" data-c="addp" data-a="' + esc(o.id) + '">Add</button>') + '</div>';
			}
		}
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			if (act === 'text') { this.openThread = arg; const ph: any = this.world.realismUI ? this.world.realismUI.phone : null; if (ph) ph.showApp('messages'); return; }
			if (act === 'hang') { this.askHangout(arg, false); }
			else if (act === 'ride') { const p = this.state.people[arg]; if (p && p.kind === 'npc') this.send(arg, 'Need a ride somewhere?'); else this.askHangout(arg, true); }
			else if (act === 'locate' && this.comp) { const ph: any = this.world.realismUI ? this.world.realismUI.phone : null; if (ph && ph.locate) { ph.locate(this.comp.meet.x, this.comp.meet.z, 'Meet ' + this.firstName(this.comp.cid)); return; } }
			else if (act === 'cancel' && this.comp) { const id = this.comp.cid; this.endCompanion(true); const p = this.state.people[id]; if (p && p.kind === 'npc') { this.bump(p, -3); this.push(id, { me: false, text: 'Oh. Okay then.', ts: Date.now() }); } }
			else if (act === 'addp')
			{
				const o = this.onlinePlayers().filter((x) => x.id === arg)[0];
				if (o) { const p = this.addContact({ connId: o.id, name: o.name }); if (p) this.sendPlayer(p, { kind: 'contact' }); }
			}
			this.renderContacts(el);
		});
	}

	private renderMessages(el: HTMLElement): void
	{
		let h = '<div class="rr-pa">';
		const id = this.openThread;
		const p = id ? this.state.people[id] : null;
		if (p)
		{
			this.state.unread[id] = 0;
			const th = this.state.threads[id] || [];
			h += '<div class="rr-pa-row"><button class="rr-pa-btn" data-c="list">&#x2039; All</button><b>' + esc(p.name) + '</b><small class="rr-dim">' + friendLabel(p.f) + '</small></div>';
			h += '<div style="max-height:190px;overflow-y:auto;margin:6px 0" class="rr-thread">';
			if (!th.length) h += '<div class="rr-dim">No messages yet.</div>';
			for (let i = Math.max(0, th.length - 25); i < th.length; i++)
			{
				const m = th[i];
				h += '<div style="text-align:' + (m.me ? 'right' : 'left') + ';margin:3px 0"><span style="display:inline-block;max-width:82%;padding:5px 8px;border-radius:11px;background:' + (m.me ? '#2e86de' : 'rgba(255,255,255,0.12)') + '">' + esc(m.text) + '</span>' +
					(m.pin ? '<div><button class="rr-pa-btn" data-c="pin" data-a="' + i + '">&#x1F4CD; Show on map</button>' + ((m as any).offer && !this.comp ? ' <button class="rr-pa-btn rr-go" data-c="accept" data-a="' + i + '">On my way</button>' : '') + '</div>' : '') + '</div>';
			}
			h += '</div><div class="rr-pa-btns" style="flex-wrap:wrap">' + PRESETS.map((t, i) => '<button class="rr-pa-btn" data-c="preset" data-a="' + i + '">' + esc(t) + '</button>').join('') + '</div>';
			if (p.kind === 'player') h += '<div class="rr-pa-row"><input class="rr-msg-in" maxlength="200" placeholder="Message" style="flex:1;min-width:0" value="' + esc(this.draft) + '"><button class="rr-pa-btn rr-go" data-c="sendin">Send</button></div>';
		}
		else
		{
			const ids = Object.keys(this.state.threads).filter((k) => this.state.threads[k].length && this.state.people[k]).sort((a, b) => this.last(b) - this.last(a));
			if (!ids.length) h += '<div class="rr-empty">No messages.<br>Text your contacts from the Contacts app.</div>';
			for (const k of ids)
			{
				const pp = this.state.people[k], th = this.state.threads[k], m = th[th.length - 1], un = this.state.unread[k] || 0;
				h += '<button class="rr-job" data-c="open" data-a="' + esc(k) + '" style="width:100%"><span class="rr-job-ic">' + (pp.kind === 'player' ? '&#x1F3AE;' : '&#x1F464;') + '</span><span>' + esc(pp.name) +
					(un ? ' <small style="background:#e74c3c;border-radius:8px;padding:0 5px;color:#fff">' + un + '</small>' : '') + '<small>' + esc((m.me ? 'You: ' : '') + m.text).slice(0, 60) + '</small></span></button>';
			}
		}
		el.innerHTML = h + '</div>';
		const box = el.querySelector('.rr-thread') as HTMLElement;
		if (box) box.scrollTop = box.scrollHeight;
		const inp = el.querySelector('.rr-msg-in') as HTMLInputElement;
		if (inp) inp.addEventListener('input', () => { this.draft = inp.value; });
		bindClicks(el, (act, arg) =>
		{
			if (act === 'list') this.openThread = '';
			else if (act === 'open') this.openThread = arg;
			else if (act === 'preset' && this.openThread) this.send(this.openThread, PRESETS[+arg]);
			else if (act === 'sendin' && this.openThread) { const v = inp ? inp.value : this.draft; if (this.send(this.openThread, v)) this.draft = ''; }
			else if ((act === 'pin' || act === 'accept') && this.openThread)
			{
				const m = (this.state.threads[this.openThread] || [])[+arg];
				if (m && m.pin)
				{
					if (act === 'accept' && (m as any).offer) { (m as any).offer.used = true; this.askHangout(this.openThread, true, false, (m as any).offer); delete (m as any).offer; this.save(); }
					else
					{
						addMarker(this.world, { id: 'rr-msg-pin', x: m.pin.x, z: m.pin.z, kind: 'friend', label: m.pin.label }, 'pin', '#e91e63');
						const ph: any = this.world.realismUI ? this.world.realismUI.phone : null;
						if (ph && ph.locate) { ph.locate(m.pin.x, m.pin.z, m.pin.label); return; }
						setWaypoint(this.world, m.pin.x, m.pin.z, m.pin.label);
					}
				}
			}
			this.renderMessages(el);
		});
	}

	private last(id: string): number { const t = this.state.threads[id]; return t && t.length ? t[t.length - 1].ts : 0; }
}

export function buildFriends(ctx: RealismCtx): RealismFriends
{
	const w: any = ctx.world;
	if (w.realismFriendsImpl) return w.realismFriendsImpl;
	const f = new RealismFriends(ctx);
	w.realismFriendsImpl = f;
	w.registerUpdatable(f);
	return f;
}
