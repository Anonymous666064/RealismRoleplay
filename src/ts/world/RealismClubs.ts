/*
 * RealismClubs.ts
 * ---------------
 * Nightclubs (gameplay side). The buildings themselves are four-storey neon-pink shells built the
 * same way as the hotels, see RealismClubBuilding.ts (geometry, stairwell, doors, light spots,
 * lazy floors). This file keeps the club gameplay:
 *
 *  - assignClubs(data): [A] puts the clubs on their permanent lots (RealismClubSites.ts: one per
 *    neighbourhood + one by the beach), levels and clears each lot, adds buildings with custom = 'club'.
 *  - Entry fee at the lobby cashier (velvet gate rope opens once paid for the night), drinks at the bar
 *    (restore thirst), procedural WebAudio music while inside.
 *  - Crowd: dance floor dancers, bar / table / booth guests, bartender, cashier, bouncer, DJ, boss, security.
 *  - Pole dancers: one per stage (clubs.poleDancers, max 3). Every clubs.dancerRotationMinutes (real
 *    minutes) each performer walks off her stage, over the bridge and through the backstage door, and a
 *    fresh dancer walks out the same way and takes the pole.
 *  - Income ledger per club (entry fees + drinks, per game day and total) in localStorage.
 *  - Vault (floor 4): PIN door (default 12345, DOM keypad), contents list (empty by default, items can be
 *    added through the API), persisted in localStorage.
 *  - Boss laptop (floor 3 boss office): boots the club OS (RealismClubOS.ts): Profit & Income, Vault
 *    (contents, live camera feed, Change / Reset PIN, lock / unlock).
 *
 * config clubs: { enabled, maxClubs: -1 (all; count is legacy and ignored), openHours: [21, 4], entryFee: 20, volume: 0.35, dancers: 8, bpm: 124,
 *                 alwaysOpen: true, poleDancers: 3, dancerRotationMinutes: 18,
 *                 vaultPin: '12345', carpetLength: 7, crowd: true,
 *                 vaultCameraFps: 5, vaultCameraWidth: 192, vaultCameraHeight: 128 }
 * localStorage:
 *   'rr.club.<index>.vault'  = { v: 1, pin: '12345', locked: true, items: VaultItem[] }
 *   'rr.club.<index>.ledger' = { v: 1, days: { '<gameDay>': { fees, drinks, entries, drinksSold } },
 *                                total: { fees, drinks, entries, drinksSold }, expenses: [] }
 * API (world as any).realismIllegal.clubs = { list, enter(i), leave(), isOpen(), drink(i, drinkId), music,
 *   vault(i), addVaultItem(i, item), removeVaultItem(i, id), setVaultPin(i, oldPin, newPin), resetVaultPin(i),
 *   lockVault(i, locked), openVault(i, pin), ledger(i), openBossLaptop(i) }
 */

import * as THREE from 'three';
import { IllegalCore, PocketRoom, money, Site, NearSet, mergeCfg, MenuRow } from './RealismIllegalCore';
import { buildClubShells, ClubShell, CLUB_NAMES, CLUB_W, CLUB_D, CLUB_FLOORS, CPoint } from './RealismClubBuilding';
import { clearLot, HOTEL_DIMS } from './RealismHotels';
import { resolveClubSites, levelClubLot, ResolvedClubSite } from './RealismClubSites';   // [A]
import { GeoAccum, Frame, box } from './RealismGeometry';
import { ClubOS } from './RealismClubOS';
import { VipDancers } from './RealismVipDancer';   // [M] VIP room dancers
import { VipPrivateDance, installVipDance } from './RealismVipDance';   // [N] private dances (18+ gate)
import { VipLove, installVipLove } from './RealismVipLove';   // [O] VIP sessions: menu, love meter, idle
import { blockAnchorsNear } from './RealismSeating';   // [M] seats taken by club NPCs

export const CLUB_DEFAULTS = {
	enabled: true, count: 7, maxClubs: -1, openHours: [21, 4], entryFee: 20, volume: 0.35, dancers: 8, bpm: 124, alwaysOpen: true, poleDancers: 3, dancerRotationMinutes: 18,
	vaultPin: '12345', carpetLength: 7, crowd: true, vaultCameraFps: 5, vaultCameraWidth: 192, vaultCameraHeight: 128,
};

const NAMES = CLUB_NAMES;
const DRINKS = [{ id: 'water', name: 'Water', price: 3, thirst: 30 }, { id: 'soda', name: 'Soda', price: 5, thirst: 25 }, { id: 'mocktail', name: 'House special', price: 14, thirst: 40 }];
// neon palette: hot pink, magenta, candy pink, dark pink, violet
const PALETTE = [
	[1.0, 0.16, 0.56],
	[0.92, 0.1, 0.9],
	[1.0, 0.42, 0.75],
	[0.82, 0.06, 0.36],
	[0.75, 0.15, 1.0],
];
export const DEFAULT_VAULT_PIN = '12345';

/** Kinds of loot the vault racks can show (add more here). */
export const VAULT_ITEM_KINDS: { [kind: string]: { label: string; size: number[]; color: number[]; value: number } } = {
	cash: { label: 'Cash stack', size: [0.32, 0.12, 0.16], color: [0.25, 0.55, 0.28], value: 10000 },
	gold: { label: 'Gold bar', size: [0.26, 0.08, 0.12], color: [1.0, 0.78, 0.25], value: 60000 },
	jewelry: { label: 'Jewelry case', size: [0.3, 0.12, 0.22], color: [0.45, 0.08, 0.35], value: 25000 },
	watch: { label: 'Watch box', size: [0.14, 0.1, 0.14], color: [0.1, 0.1, 0.12], value: 8000 },
};

export interface VaultItem { id: string; kind: string; name?: string; value?: number; qty?: number; slot?: number; }
export interface VaultState { v: number; pin: string; locked: boolean; items: VaultItem[]; }
export interface LedgerDay { fees: number; drinks: number; entries: number; drinksSold: number; tips?: number; dances?: number; dancesSold?: number; }   // [M] tips, [N] private dances
export interface Ledger { v: number; days: { [day: string]: LedgerDay }; total: LedgerDay; expenses: { label: string; amount: number; day: number }[]; }

function lsGet(key: string): any
{
	try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
	catch (e) { return null; }
}
function lsSet(key: string, v: any): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* quota / private mode */ }
}
function validPin(p: string): boolean { return typeof p === 'string' && /^[0-9]{4,8}$/.test(p); }

/** Procedural beat. Pure WebAudio, scheduled on the audio clock; start/stop are idempotent. */
export class ClubMusic
{
        public playing = false;
        public notes = 0;          // scheduled notes (tests)
        public live = 0;           // nodes currently alive (tests)
        public bpm: number;
        public volume: number;
        private ac: any = null;
        private out: any = null;
        private next = 0;
        private step = 0;
        private noise: any = null;

        constructor(bpm: number, volume: number) { this.bpm = bpm; this.volume = volume; }

        public useAudioContext(ac: any): void { this.ac = ac; this.out = null; this.noise = null; }

        private ctx(): any
        {
                if (this.ac) return this.ac;
                try
                {
                        const AC = typeof window !== 'undefined' ? ((window as any).AudioContext || (window as any).webkitAudioContext) : null;
                        if (AC) this.ac = new AC();
                }
                catch (e) { this.ac = null; }
                return this.ac;
        }

        public start(): boolean
        {
                if (this.playing || this.volume <= 0) return this.playing;
                const ac = this.ctx();
                if (!ac) return false;
                try { if (ac.state === 'suspended' && ac.resume) ac.resume(); } catch (e) { /* ignore */ }
                this.out = ac.createGain();
                this.out.gain.value = this.volume;
                this.out.connect(ac.destination);
                this.playing = true;
                this.next = ac.currentTime + 0.05;
                this.step = 0;
                this.tick();
                return true;
        }

        public stop(): void
        {
                if (!this.playing) return;
                this.playing = false;
                const ac = this.ac;
                try
                {
                        this.out.gain.setValueAtTime(this.out.gain.value, ac.currentTime);
                        this.out.gain.linearRampToValueAtTime(0, ac.currentTime + 0.15);
                        const o = this.out;
                        setTimeout(() => { try { o.disconnect(); } catch (e) { /* ignore */ } }, 250);
                }
                catch (e) { /* ignore */ }
                this.out = null;
        }

        /** Schedules notes up to 0.3 s ahead. Call every frame while playing. */
        public tick(): void
        {
                if (!this.playing) return;
                const ac = this.ac;
                const s16 = 60 / this.bpm / 4;
                let guard = 0;
                while (this.next < ac.currentTime + 0.3 && guard++ < 32)
                {
                        const st = this.step % 16, t = this.next;
                        if (st % 4 === 0) this.kick(t);
                        if (st % 4 === 2) this.hat(t, 0.5);
                        if (st % 2 === 1) this.hat(t, 0.18);
                        if (st === 4 || st === 12) this.clap(t);
                        if (st % 4 === 2 || st === 15) this.bass(t, [43.65, 43.65, 51.91, 38.89][Math.floor(this.step / 16) % 4]);
                        this.next += s16;
                        this.step++;
                }
        }

        private track(n: any, end: number): void
        {
                this.live++; this.notes++;
                const done = () => { this.live = Math.max(0, this.live - 1); };
                try { n.onended = done; n.start(); n.stop(end); } catch (e) { done(); }
        }

        private env(t: number, peak: number, decay: number): any
        {
                const g = this.ac.createGain();
                g.gain.setValueAtTime(peak, t);
                g.gain.exponentialRampToValueAtTime(0.001, t + decay);
                g.connect(this.out);
                return g;
        }

        private kick(t: number): void
        {
                const ac = this.ac;
                const o = ac.createOscillator();
                o.type = 'sine';
                o.frequency.setValueAtTime(140, t);
                o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
                o.connect(this.env(t, 0.9, 0.3));
                try { o.start(t); } catch (e) { /* ignore */ }
                this.track(o, t + 0.32);
        }

        private noiseBuf(): any
        {
                if (this.noise) return this.noise;
                const ac = this.ac;
                const n = Math.floor((ac.sampleRate || 44100) * 0.2);
                const b = ac.createBuffer(1, n, ac.sampleRate || 44100);
                const d = b.getChannelData(0);
                for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
                this.noise = b;
                return b;
        }

        private hat(t: number, level: number): void
        {
                const ac = this.ac;
                const s = ac.createBufferSource();
                s.buffer = this.noiseBuf();
                const f = ac.createBiquadFilter();
                f.type = 'highpass'; f.frequency.value = 7000;
                s.connect(f); f.connect(this.env(t, level * 0.35, 0.05));
                try { s.start(t); } catch (e) { /* ignore */ }
                this.track(s, t + 0.08);
        }

        private clap(t: number): void
        {
                const ac = this.ac;
                const s = ac.createBufferSource();
                s.buffer = this.noiseBuf();
                const f = ac.createBiquadFilter();
                f.type = 'bandpass'; f.frequency.value = 1500;
                s.connect(f); f.connect(this.env(t, 0.4, 0.14));
                try { s.start(t); } catch (e) { /* ignore */ }
                this.track(s, t + 0.16);
        }

        private bass(t: number, hz: number): void
        {
                const ac = this.ac;
                const o = ac.createOscillator();
                o.type = 'sawtooth';
                o.frequency.setValueAtTime(hz * 2, t);
                const f = ac.createBiquadFilter();
                f.type = 'lowpass'; f.frequency.value = 380;
                o.connect(f); f.connect(this.env(t, 0.35, 0.22));
                try { o.start(t); } catch (e) { /* ignore */ }
                this.track(o, t + 0.24);
        }

        /** Level 0..1 on top of the configured volume (quieter upstairs). */
        public setLevel(k: number): void
        {
                try { if (this.out) this.out.gain.value = this.volume * Math.max(0, Math.min(1, k)); } catch (e) { /* ignore */ }
        }
}

export interface PoleDancer
{
	fig: THREE.Object3D;
	state: string;        // 'pole' | 'exit' | 'rest' | 'enter'
	stage: number;        // stage index while on / walking to / from a stage
	path: CPoint[];       // current walk path (world points)
	seg: number;          // current segment
	t: number;            // metres walked on the current segment
	rest: number;         // rest point index
	phase: number;
}

export interface Club
{
	index: number;
	name: string;
	color: string;
	building: number;
	site: Site;
	room: PocketRoom;                // always null (clubs are real buildings now); kept for old callers
	tileMats: THREE.MeshLambertMaterial[];
	neon: THREE.Mesh;
	closedPlate: THREE.Mesh;
	paidNight: number;
	dancers: THREE.Object3D[];
	poleDancers: THREE.Object3D[];
	poles: THREE.Object3D[];
	activePoleDancer: number;
	dancerTimer: number;
	neonLights: THREE.PointLight[];  // empty: lighting comes from ctx.lightSpots
	spotlights: THREE.SpotLight[];   // empty
	buildingObj?: any;
	shell: ClubShell;
	performers: PoleDancer[];
	vaultState: VaultState;
	ledger: Ledger;
	vaultMesh: THREE.Mesh;
}

// ------------------------------------------------------------------------------------- placement

/**
 * [A] Places the clubs on their permanent lots (RealismClubSites.ts: one per neighbourhood + one by
 * the beach, a frozen table re-validated every load, deterministic fallback search), levels each
 * lot, clears trees / lamps / props off it and adds the buildings with custom = 'club'.
 * Called before BuildingBuilder. The old seed-ring search and its 5 seed spots are gone.
 */
export function assignClubs(data: any): any[]
{
	const out: any[] = [];
	let user: any = null;
	try { user = typeof window !== 'undefined' && (window as any).REALISM_CONFIG ? (window as any).REALISM_CONFIG.clubs : null; } catch (e) { user = null; }
	const cfg = mergeCfg(CLUB_DEFAULTS, user);
	if (cfg.enabled === false) return out;
	const prev = data.buildings.filter((o: any) => o.custom === 'club');
	if (prev.length) return prev;   // already placed (the lots are fixed)
	const W = CLUB_W, D = CLUB_D;
	const H = (HOTEL_DIMS.SLAB + 4.3) + 3 * HOTEL_DIMS.FLOOR_H + HOTEL_DIMS.PARAPET + 1.0;
	const entryX = (-W / 2 + HOTEL_DIMS.T + HOTEL_DIMS.SW + HOTEL_DIMS.HT + W / 2 - HOTEL_DIMS.T) / 2;
	let sites: ResolvedClubSite[] = [];
	try { sites = resolveClubSites(data, W, D, entryX); }
	catch (e) { console.warn('[Realism] club lots failed', e); sites = []; }
	const max = typeof cfg.maxClubs === 'number' && cfg.maxClubs >= 0 ? Math.floor(cfg.maxClubs) : sites.length;
	const log: string[] = [];
	for (let i = 0; i < sites.length && out.length < max; i++)
	{
		const st = sites[i];
		const carpet = Math.max(3, Math.min(14, st.carpet || 7));
		let gY = 0;
		try { gY = levelClubLot(data, st.x, st.z, st.rot, W, D, entryX, carpet); }
		catch (e) { gY = data.heightAt(st.x, st.z); }
		const b: any = {
			x: st.x, z: st.z, w: W, d: D, h: H, rot: st.rot,
			baseY: gY - 0.8, groundY: gY,
			style: 'plain', tint: [0.09, 0.06, 0.09],
			roof: 'flat', roofTint: [0.08, 0.05, 0.1],
			collide: true, kind: 'office', enterable: true,
			id: data.buildings.length,
			custom: 'club', role: 'club',
			label: st.name,
			closed: false, boarded: false,
			condition: 1, district: undefined,
			club: { carpet: carpet, index: out.length, key: st.key, name: st.name, color: st.color, area: st.area, source: st.source },
		};
		b.fixedBase = true;
		data.buildings.push(b);
		out.push(b);
		try { clearLot(data, b, 3 + carpet); } catch (e) { /* ignore */ }
		log.push(st.name + ' [' + st.area + '] ' + st.source + ' @ ' + st.x.toFixed(1) + ', ' + st.z.toFixed(1) + ' rot ' + Math.round(st.rot * 180 / Math.PI) + '\u00B0 carpet ' + carpet + ' m ground ' + gY.toFixed(2));
	}
	(data as any).clubSites = out.map((b: any) => ({ key: b.club.key, name: b.club.name, area: b.club.area, color: b.club.color, x: b.x, z: b.z, rot: b.rot, carpet: b.club.carpet, building: b.id, source: b.club.source }));
	console.log('[Realism] Club placements (' + out.length + '):\n  ' + log.join('\n  '));
	return out;
}

// ------------------------------------------------------------------------------------- PIN keypad

/** Simple DOM keypad. Respects realismSetUIBlocking through core.grabMouse / releaseMouse. */
export class PinPad
{
	private core: IllegalCore;
	private root: any = null;
	private value = '';
	private onKey: any = null;
	private submit: (pin: string) => string | boolean = null;
	private msgEl: any = null;
	private dispEl: any = null;
	public isOpen = false;

	constructor(core: IllegalCore) { this.core = core; }

	/** submit returns true (accepted, closes), or an error string to show. */
	public open(title: string, subtitle: string, submit: (pin: string) => string | boolean): void
	{
		if (typeof document === 'undefined') return;
		if (this.isOpen) this.close();
		this.submit = submit;
		this.value = '';
		this.isOpen = true;
		this.core.grabMouse('clubPin');
		const r = document.createElement('div');
		r.id = 'rr-club-pin';
		r.setAttribute('style', 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(5,0,6,0.55);font-family:Arial,Helvetica,sans-serif;user-select:none;');
		let keys = '';
		const k = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'OK'];
		for (let i = 0; i < k.length; i++)
			keys += '<button data-k="' + k[i] + '" style="height:54px;border-radius:10px;border:1px solid #ff2a9a;background:' + (k[i] === 'OK' ? '#ff2a9a' : '#1a0714') + ';color:' + (k[i] === 'OK' ? '#14010c' : '#ffd6f0') + ';font-size:20px;font-weight:bold;cursor:pointer;">' + k[i] + '</button>';
		r.innerHTML = '<div style="width:280px;padding:18px;border-radius:16px;background:#0d040b;border:2px solid #ff2a9a;box-shadow:0 0 30px #ff2a9a88;color:#ffd6f0;">'
			+ '<div style="font-size:15px;font-weight:bold;letter-spacing:2px;color:#ff5fb8;text-align:center;">' + title + '</div>'
			+ '<div style="font-size:12px;opacity:0.8;text-align:center;margin:4px 0 10px;">' + subtitle + '</div>'
			+ '<div data-disp style="height:44px;border-radius:8px;background:#000;border:1px solid #5a1040;display:flex;align-items:center;justify-content:center;font-size:26px;letter-spacing:8px;color:#ff8ad0;font-family:monospace;"></div>'
			+ '<div data-msg style="height:18px;font-size:12px;color:#ff4f6a;text-align:center;margin:6px 0;"></div>'
			+ '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">' + keys + '</div>'
			+ '<div style="text-align:center;margin-top:10px;font-size:11px;opacity:0.6;">Digits / Enter / Backspace, Esc to cancel</div>'
			+ '<button data-k="X" style="margin-top:8px;width:100%;height:32px;border-radius:8px;border:1px solid #5a1040;background:transparent;color:#ffb0dc;cursor:pointer;">Cancel</button></div>';
		document.body.appendChild(r);
		this.root = r;
		this.dispEl = r.querySelector('[data-disp]');
		this.msgEl = r.querySelector('[data-msg]');
		r.addEventListener('click', (e: any) =>
		{
			const t = e.target && e.target.closest ? e.target.closest('[data-k]') : null;
			if (t) this.press(t.getAttribute('data-k'));
		});
		this.onKey = (e: any) =>
		{
			if (!this.isOpen) return;
			const key = e.key;
			if (key >= '0' && key <= '9') this.press(key);
			else if (key === 'Backspace') this.press('B');
			else if (key === 'Enter') this.press('OK');
			else if (key === 'Escape') this.press('X');
			if (e.preventDefault) e.preventDefault();
			if (e.stopImmediatePropagation) e.stopImmediatePropagation();
		};
		window.addEventListener('keydown', this.onKey, true);
		this.draw();
	}

	private press(k: string): void
	{
		if (k === 'X') { this.close(); return; }
		if (k === 'C') this.value = '';
		else if (k === 'B') this.value = this.value.slice(0, -1);
		else if (k === 'OK')
		{
			const res = this.submit ? this.submit(this.value) : true;
			if (res === true) { this.close(); return; }
			this.value = '';
			if (this.msgEl) this.msgEl.textContent = typeof res === 'string' ? res : 'Wrong PIN';
		}
		else if (this.value.length < 8) { this.value += k; if (this.msgEl) this.msgEl.textContent = ''; }
		this.draw();
	}

	private draw(): void { if (this.dispEl) this.dispEl.textContent = this.value.replace(/./g, '\u2022'); }

	public close(): void
	{
		if (!this.isOpen) return;
		this.isOpen = false;
		try { window.removeEventListener('keydown', this.onKey, true); } catch (e) { /* ignore */ }
		try { if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root); } catch (e) { /* ignore */ }
		this.root = null;
		this.core.releaseMouse('clubPin');
	}
}

// ------------------------------------------------------------------------------------- clubs

export class Clubs
{
	public api: any;
	public cfg: any;
	public list: Club[] = [];
	public music: ClubMusic;
	public lightSwaps = 0;
	public drinks = 0;
	public pin: PinPad;
	public os: ClubOS = null;
	public vip: VipDancers = null;   // [M]
	public vipDance: VipPrivateDance = null;   // [N]
	public vipLove: VipLove = null;   // [O]
	private core: IllegalCore;
	private near = new NearSet();
	private beatT = 0;
	private beat = 0;
	private acc = 1;
	private wasOpen: boolean = null;
	private tmp = new THREE.Vector3();
	private shellsOut: any = null;

	constructor(core: IllegalCore)
	{
		this.core = core;
		this.cfg = mergeCfg(CLUB_DEFAULTS, (core.ctx.cfg as any).clubs || ((typeof window !== 'undefined' && (window as any).REALISM_CONFIG) ? (window as any).REALISM_CONFIG.clubs : null));
		if (!validPin(String(this.cfg.vaultPin))) this.cfg.vaultPin = DEFAULT_VAULT_PIN;
		this.music = new ClubMusic(this.cfg.bpm, this.cfg.volume);
		this.pin = new PinPad(core);
		const self = this;
		this.api = {
			get list(): any[] { return self.describe(); },
			enter(i: number): boolean { return self.enter(i, true); },
			leave(): void { const c = self.inside(); if (c) self.core.toast('Walk out through the front doors.'); },
			isOpen(): boolean { return self.isOpen(); },
			drink(i: number, id: string): boolean { return self.drink(i, id); },
			music: this.music,
			vault(i: number): any { const c = self.list[i]; return c ? { locked: c.vaultState.locked, open: !!(c.shell.vault && c.shell.vault.isOpen), items: c.vaultState.items.slice() } : null; },
			addVaultItem(i: number, item: VaultItem): boolean { return self.addVaultItem(i, item); },
			removeVaultItem(i: number, id: string): boolean { return self.removeVaultItem(i, id); },
			setVaultPin(i: number, oldPin: string, newPin: string): string | boolean { return self.changePin(i, oldPin, newPin); },
			resetVaultPin(i: number): void { self.resetPin(i); },
			lockVault(i: number, locked: boolean): void { self.setLocked(i, locked); },
			openVault(i: number, pin: string): boolean { return self.tryPin(i, pin); },
			ledger(i: number): Ledger { const c = self.list[i]; return c ? c.ledger : null; },
			openBossLaptop(i: number): void { self.openBossLaptop(i); },
		};
		if (!this.cfg.enabled) return;
		this.place();
		try { this.vip = new VipDancers(core, this); this.vip.extendApi(this.api); core.addUpdater(this.vip); } catch (e) { console.warn('[Realism] VIP dancers failed', e); }   // [M]
		try { if (this.vip) this.vipDance = installVipDance(core, this, this.vip); } catch (e) { console.warn('[Realism] VIP private dances failed', e); }   // [N]
		try { if (this.vip && this.vipDance) { this.vipLove = installVipLove(core, this, this.vip, this.vipDance); this.api.vipLove = this.vipLove.api; } } catch (e) { console.warn('[Realism] VIP sessions failed', e); }   // [O]
		try
		{
			this.os = new ClubOS(core, this);
			(core.w as any).realismClubOS = this.os;
		}
		catch (e) { console.warn('[Realism] club OS failed', e); }
		core.addUpdater(this);
	}

	public isOpen(): boolean
	{
		if (this.cfg.alwaysOpen !== false) return true;
		const h = this.cfg.openHours || [21, 4];
		return this.core.isNight(h[0], h[1]);
	}

	/** The club whose building the camera (player) is in, or null. */
	public inside(): Club
	{
		const p = this.tmp;
		if (!this.core.playerPos(p))
		{
			const cp = this.core.w.camera ? this.core.w.camera.position : null;
			if (!cp) return null;
			p.copy(cp);
		}
		for (let i = 0; i < this.list.length; i++)
		{
			const c = this.list[i];
			const s = c.shell;
			const b = s.b, co = Math.cos(b.rot || 0), sn = Math.sin(b.rot || 0);
			const dx = p.x - b.x, dz = p.z - b.z;
			const lx = dx * co - dz * sn, lz = dx * sn + dz * co;
			if (Math.abs(lx) < s.w / 2 - 0.2 && Math.abs(lz) < s.d / 2 - 0.2 && p.y > s.floorY - 1.5 && p.y < s.Y[CLUB_FLOORS]) return c;
		}
		return null;
	}

	/** Floor index (0..3) of a height inside club c. */
	public floorOf(c: Club, y: number): number
	{
		let k = 0;
		while (k < CLUB_FLOORS - 1 && c.shell.Y[k + 1] <= y + 0.4) k++;
		return k;
	}

	// ------------------------------------------------------------------ placement

	private place(): void
	{
		const w: any = this.core.w;
		this.shellsOut = w.realismClubShells || buildClubShells(this.core.ctx);
		const shells: ClubShell[] = (this.shellsOut && this.shellsOut.shells) || [];
		// [A] every permanent club gets its gameplay (legacy clubs.count is ignored; clubs.maxClubs caps it)
		const want = typeof this.cfg.maxClubs === 'number' && this.cfg.maxClubs >= 0 ? Math.floor(this.cfg.maxClubs) : shells.length;
		for (let i = 0; i < shells.length && this.list.length < want; i++)
		{
			try { this.build(shells[i]); }
			catch (e) { console.warn('[Realism] club gameplay failed', i, e); }
		}
		if (this.shellsOut && this.shellsOut.runtime)
		{
			this.shellsOut.runtime.gateOpen = (ci: number) => this.gateOpen(ci);
		}
	}

	private onFloor(c: Club, k: number, y: number): boolean
	{
		const p = this.tmp;
		if (!this.core.playerPos(p)) return false;
		return this.floorOf(c, p.y) === k && Math.abs(p.y - y) < 2.2;
	}

	private build(s: ClubShell): void
	{
		const core = this.core;
		const idx = this.list.length;
		const a = s.a;
		const g = s.groups;
		const site = a.carpetEnd || a.entry;
		const club: Club = {
			index: idx, name: s.name, color: s.color, building: s.bi,
			site: { x: site.x, y: site.y, z: site.z, rot: site.rot, building: s.bi, face: 0 } as Site,
			room: null, tileMats: s.tileMats, neon: s.sign, closedPlate: null, paidNight: -1,
			dancers: [], poleDancers: [], poles: [], activePoleDancer: 0, dancerTimer: 0,
			neonLights: [], spotlights: [], buildingObj: s.b, shell: s, performers: [],
			vaultState: null, ledger: null, vaultMesh: null,
		};
		this.list.push(club);
		club.vaultState = this.loadVault(idx);
		club.ledger = this.loadLedger(idx);
		if (s.vault) { s.vault.locked = club.vaultState.locked; }
		this.buildVaultItems(club);

		// ---- people (figures are parented to their floor group: hidden with the floor)
		const fig = (p: CPoint, tint: number[], pose: string, k: number, rotAdd?: number) =>
			core.figure(p.x, p.y, p.z, p.rot + (rotAdd || 0), tint, pose, k >= 0 ? g[k] : undefined);
		if (a.bouncer) fig(a.bouncer, [0.05, 0.05, 0.06], 'idle', -1).userData.isBouncer = true;
		if (a.cashierWorker) fig(a.cashierWorker, [0.25, 0.03, 0.15], 'idle', 0).userData.isCashier = true;
		if (a.bartender) fig(a.bartender, [0.1, 0.1, 0.1], 'idle', 0);
		if (a.dj) fig(a.dj, [0.2, 0.05, 0.3], 'dance', 0);
		if (a.boss) fig(a.boss, [0.08, 0.05, 0.06], 'sitting', 2);
		if (a.securitySeat) fig(a.securitySeat, [0.1, 0.12, 0.2], 'sitting', 2);
		if (a.boss) blockAnchorsNear(core.ctx, a.boss.x, a.boss.y, a.boss.z, 0.45, 'seat');   // [M]
		if (a.securitySeat) blockAnchorsNear(core.ctx, a.securitySeat.x, a.securitySeat.y, a.securitySeat.z, 0.45, 'seat');   // [M]
		if (this.cfg.crowd !== false)
		{
			const nD = Math.max(0, Math.min(12, Math.round(this.cfg.dancers)));
			const dl = a.danceLocal, F = new Frame(s.b.x, s.floorY, s.b.z, s.b.rot || 0);
			for (let i = 0; i < nD && dl; i++)
			{
				const u = (i % 4 + 0.5) / 4, v = (Math.floor(i / 4) + 0.5) / Math.max(1, Math.ceil(nD / 4));
				const p = F.p(dl.x0 + (dl.x1 - dl.x0) * u + Math.sin(i * 7.3) * 0.25, 0.04, dl.z0 + (dl.z1 - dl.z0) * v + Math.cos(i * 5.1) * 0.25);
				club.dancers.push(core.figure(p[0], p[1], p[2], (s.b.rot || 0) + i * 1.7, PALETTE[(i + 2) % PALETTE.length].map((x: number) => x * 0.6), 'dance', g[0]));
			}
			const pick = (arr: CPoint[], n: number, step: number) => { const o: CPoint[] = []; if (!arr) return o; for (let i = 0; i < arr.length && o.length < n; i += step) o.push(arr[i]); return o; };
			const sit = pick(a.stools, 6, 2).concat(pick(a.tables, 8, 3)).concat(pick(a.booths, 5, 2));
			for (let i = 0; i < sit.length; i++) fig(sit[i], PALETTE[i % PALETTE.length].map((x: number) => x * 0.55), 'sitting', 0);
			for (let i = 0; i < sit.length; i++) blockAnchorsNear(core.ctx, sit[i].x, sit[i].y, sit[i].z, 0.42, 'seat');   // [M] no sitting on a guest
		}

		// ---- pole dancers: one per stage in use, plus as many resting backstage
		const stages: CPoint[] = a.stages || [];
		const nStage = Math.max(0, Math.min(stages.length, Math.round(this.cfg.poleDancers)));
		const rest: CPoint[] = a.rest || [];
		for (let i = 0; i < nStage * 2; i++)
		{
			const onPole = i < nStage;
			const p = onPole ? stages[i] : (rest[(i - nStage) % Math.max(1, rest.length)] || stages[0]);
			const f = core.figure(p.x, p.y, p.z, p.rot, PALETTE[i % PALETTE.length].map((x: number) => x * 0.8), 'dance', g[0]);
			const pd: PoleDancer = { fig: f, state: onPole ? 'pole' : 'rest', stage: onPole ? i : -1, path: null, seg: 0, t: 0, rest: onPole ? -1 : (i - nStage), phase: Math.random() * 6.28 };
			club.performers.push(pd);
			club.poleDancers.push(f);
		}

		// ---- interactables
		const ent = a.cashier;
		// [A] map + minimap marker with the club's name (same id as the auto-marker in RealismMapMarkers)
		const mk = (core.w as any).realismMap;
		if (mk && typeof mk.addMarker === 'function') mk.addMarker({ id: 'club:' + idx, x: s.b.x, z: s.b.z, kind: 'club', label: s.name, color: s.color, showLabel: true });
		else core.addBlip('ill_club_' + idx, { x: s.b.x, z: s.b.z, icon: 'club', color: s.color, label: s.name + ' (nightclub)', always: true });
		if (ent)
		{
			core.add({ id: 'club_door_' + idx, x: ent.x, y: ent.y, z: ent.z, r: 2.2, mode: 'foot',
				items: () => this.onFloor(club, 0, ent.y) ? [{ key: 'E', label: this.fee(club) > 0 ? 'Pay entry (' + money(this.fee(club)) + ')' : 'Welcome to ' + s.name }] : null,
				act: () => { this.enter(idx, false); } });
		}
		if (a.bar)
		{
			core.add({ id: 'club_bar_' + idx, x: a.bar.x, y: a.bar.y, z: a.bar.z, r: 2.6, mode: 'foot',
				items: () => this.onFloor(club, 0, a.bar.y) ? [{ key: 'E', label: 'Bar' }] : null, act: () => this.openBar(idx) });
		}
		if (a.laptop)
		{
			core.add({ id: 'club_laptop_' + idx, x: a.laptop.x, y: a.laptop.y, z: a.laptop.z, r: 1.4, mode: 'foot',
				items: () => this.onFloor(club, 2, a.laptop.y) ? [{ key: 'E', label: 'Use boss laptop' }] : null, act: () => this.openBossLaptop(idx) });
		}
		if (s.vault && a.vaultDoor)
		{
			const vp = a.vaultDoor;
			core.add({ id: 'club_vault_' + idx, x: vp.x, y: vp.y, z: vp.z, r: 1.8, mode: 'foot',
				items: () =>
				{
					if (!this.onFloor(club, 3, vp.y)) return null;
					const v = s.vault;
					if (v.isOpen) return [{ key: 'E', label: 'Close vault door' }];
					if (v.locked) return [{ key: 'E', label: 'Enter vault PIN' }];
					return [{ key: 'E', label: 'Open vault door' }, { key: 'R', label: 'Lock vault' }];
				},
				act: (key: string) =>
				{
					const v = s.vault;
					if (key === 'R') { this.setLocked(idx, true); this.core.toast('Vault locked.'); return; }
					if (v.isOpen) { v.close(); return; }
					if (v.locked) { this.askPin(idx); return; }
					v.open();
				} });
			// safety exit from inside the vault: the door can always be opened from the inside
			const r = vp.rot, off = 2.6;
			const ix = vp.x - Math.sin(r) * off, iz = vp.z - Math.cos(r) * off;
			core.add({ id: 'club_vault_in_' + idx, x: ix, y: vp.y, z: iz, r: 1.4, mode: 'foot',
				items: () => this.onFloor(club, 3, vp.y) ? [{ key: 'E', label: s.vault.isOpen ? 'Close vault door' : 'Open vault door (inside release)' }] : null,
				act: () => { if (s.vault.isOpen) s.vault.close(); else s.vault.open(); } });
		}
	}

	private gateOpen(ci: number): boolean
	{
		const c = this.list[ci];
		if (!c) return true;
		if (!this.isOpen()) return false;
		if (this.fee(c) <= 0) return true;
		const gt = c.shell.gate;
		const p = this.tmp;
		if (gt && this.core.playerPos(p))
		{
			const r = c.shell.b.rot || 0;
			const dot = (p.x - gt.x) * Math.sin(r) + (p.z - gt.z) * Math.cos(r);
			if (dot < -0.25) return true;     // already past the gate: never trap anyone inside
		}
		return false;
	}

	private openLabel(): string { const h = this.cfg.openHours[0]; return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); }

	private night(): number { return Math.floor(((this.core.state.clock || 0) + 12) / 24); }

	/** Game day used by the ledger. */
	public day(): number { return Math.floor((this.core.state.clock || 0) / 24); }

	private fee(c: Club): number { return c.paidNight === this.night() ? 0 : Math.max(0, this.cfg.entryFee || 0); }

	// ------------------------------------------------------------------ ledger

	private loadLedger(i: number): Ledger
	{
		const z = (): LedgerDay => ({ fees: 0, drinks: 0, entries: 0, drinksSold: 0 });
		const s = lsGet('rr.club.' + i + '.ledger');
		if (s && s.v === 1 && s.days && s.total) { s.expenses = s.expenses || []; return s as Ledger; }
		return { v: 1, days: {}, total: z(), expenses: [] };
	}

	private record(c: Club, kind: string, amount: number): void
	{
		const L = c.ledger;
		const key = String(this.day());
		const d = L.days[key] || (L.days[key] = { fees: 0, drinks: 0, entries: 0, drinksSold: 0 });
		if (kind === 'fee') { d.fees += amount; d.entries++; L.total.fees += amount; L.total.entries++; }
		else if (kind === 'tip') { d.tips = (d.tips || 0) + amount; L.total.tips = (L.total.tips || 0) + amount; }   // [M] VIP dancer tips
		else if (kind === 'dance') { const n = amount >= 0 ? 1 : -1; d.dances = (d.dances || 0) + amount; d.dancesSold = (d.dancesSold || 0) + n; L.total.dances = (L.total.dances || 0) + amount; L.total.dancesSold = (L.total.dancesSold || 0) + n; }   // [N] private dances (a refund is negative)
		else { d.drinks += amount; d.drinksSold++; L.total.drinks += amount; L.total.drinksSold++; }
		const keys = Object.keys(L.days).map((k) => +k).sort((x, y) => x - y);
		while (keys.length > 60) delete L.days[String(keys.shift())];
		lsSet('rr.club.' + c.index + '.ledger', L);
	}

	/** [M] VIP dancer tip, logged as club income. */
	public recordTip(c: Club, amount: number): void { if (c && amount > 0) this.record(c, 'tip', amount); }

	/** [N] private VIP dance (lap / pole), logged as club income; a negative amount books a refund. */
	public recordDance(c: Club, amount: number): void { if (c && amount !== 0 && isFinite(amount)) this.record(c, 'dance', amount); }

	// ------------------------------------------------------------------ vault

	private loadVault(i: number): VaultState
	{
		const s = lsGet('rr.club.' + i + '.vault');
		const st: VaultState = { v: 1, pin: String(this.cfg.vaultPin || DEFAULT_VAULT_PIN), locked: true, items: [] };
		if (s && typeof s === 'object')
		{
			if (validPin(s.pin)) st.pin = s.pin;
			if (typeof s.locked === 'boolean') st.locked = s.locked;
			if (Array.isArray(s.items)) st.items = s.items.filter((x: any) => x && typeof x.kind === 'string');
		}
		return st;
	}

	public saveVault(c: Club): void { lsSet('rr.club.' + c.index + '.vault', c.vaultState); }

	public tryPin(i: number, pin: string): boolean
	{
		const c = this.list[i];
		if (!c || !c.shell.vault) return false;
		if (String(pin) !== c.vaultState.pin) return false;
		this.setLocked(i, false);
		c.shell.vault.open();
		return true;
	}

	public askPin(i: number): void
	{
		const c = this.list[i];
		if (!c) return;
		this.pin.open(c.name + ' VAULT', 'Enter the vault PIN', (p: string) =>
		{
			if (!p.length) return 'Enter the PIN';
			if (this.tryPin(i, p)) { this.core.toast('PIN accepted. Vault unlocked.'); return true; }
			return 'Wrong PIN';
		});
	}

	public setLocked(i: number, locked: boolean): void
	{
		const c = this.list[i];
		if (!c) return;
		c.vaultState.locked = !!locked;
		if (c.shell.vault)
		{
			c.shell.vault.locked = !!locked;
			if (locked) c.shell.vault.close();
		}
		this.saveVault(c);
	}

	/** Returns true, or an error message. */
	public changePin(i: number, oldPin: string, newPin: string): string | boolean
	{
		const c = this.list[i];
		if (!c) return 'No such club';
		if (String(oldPin) !== c.vaultState.pin) return 'Current PIN is wrong';
		if (!validPin(String(newPin))) return 'New PIN must be 4 to 8 digits';
		c.vaultState.pin = String(newPin);
		this.saveVault(c);
		return true;
	}

	public resetPin(i: number): void
	{
		const c = this.list[i];
		if (!c) return;
		c.vaultState.pin = DEFAULT_VAULT_PIN;
		this.saveVault(c);
	}

	public addVaultItem(i: number, item: VaultItem): boolean
	{
		const c = this.list[i];
		if (!c || !item || !VAULT_ITEM_KINDS[item.kind]) return false;
		const it: VaultItem = { id: item.id || (item.kind + '_' + Date.now().toString(36) + '_' + Math.floor(Math.random() * 1e4)), kind: item.kind, name: item.name || VAULT_ITEM_KINDS[item.kind].label, value: item.value !== undefined ? item.value : VAULT_ITEM_KINDS[item.kind].value, qty: Math.max(1, item.qty || 1), slot: item.slot };
		c.vaultState.items.push(it);
		this.saveVault(c);
		this.buildVaultItems(c);
		return true;
	}

	public removeVaultItem(i: number, id: string): boolean
	{
		const c = this.list[i];
		if (!c) return false;
		const n = c.vaultState.items.length;
		c.vaultState.items = c.vaultState.items.filter((x) => x.id !== id);
		if (c.vaultState.items.length === n) return false;
		this.saveVault(c);
		this.buildVaultItems(c);
		return true;
	}

	/** One merged mesh for everything on the vault racks (0 draw calls while empty). */
	private buildVaultItems(c: Club): void
	{
		const grp = c.shell.vaultContent;
		if (!grp) return;
		if (c.vaultMesh) { grp.remove(c.vaultMesh); c.vaultMesh.geometry.dispose(); c.vaultMesh = null; }
		const items = c.vaultState.items;
		const slots: any[] = c.shell.a.slots || [];
		if (!items.length || !slots.length) return;
		const used: { [k: number]: boolean } = {};
		for (let i = 0; i < items.length; i++) if (typeof items[i].slot === 'number') used[items[i].slot] = true;
		let next = 0;
		const acc = new GeoAccum();
		for (let i = 0; i < items.length; i++)
		{
			const it = items[i];
			let si = it.slot;
			if (typeof si !== 'number' || si < 0 || si >= slots.length)
			{
				while (next < slots.length && used[next]) next++;
				if (next >= slots.length) break;
				si = next; used[next] = true; it.slot = si;
			}
			const sl = slots[si];
			const kd = VAULT_ITEM_KINDS[it.kind] || VAULT_ITEM_KINDS.cash;
			const f = new Frame(sl.x, sl.y, sl.z, sl.rot);
			const n = Math.min(4, Math.max(1, it.qty || 1));
			for (let q = 0; q < n; q++)
			{
				const sx = kd.size[0] / 2, sz = kd.size[2] / 2, y0 = q * kd.size[1];
				box(acc, f, -sx, y0, -sz, sx, y0 + kd.size[1] * 0.96, sz, kd.color);
			}
		}
		if (acc.empty) return;
		const mesh = new THREE.Mesh(acc.toGeometry(), this.core.ctx.mats.shiny || this.core.ctx.mats.plain);
		mesh.matrixAutoUpdate = false; mesh.updateMatrix();
		grp.add(mesh);
		c.vaultMesh = mesh;
	}

	// ------------------------------------------------------------------ boss laptop

	public openBossLaptop(i: number): void
	{
		const c = this.list[i];
		if (!c) return;
		const lt = (this.core.w as any).realismLaptop;
		if (lt && typeof lt.open === 'function') lt.open({ os: 'club', club: i });
		else if (this.os) this.os.open({ club: i });
	}

	// ------------------------------------------------------------------ actions

	public enter(i: number, force: boolean): boolean
	{
		const c = this.list[i];
		if (!c) return false;
		if (!this.isOpen() && !force) { this.core.toast(c.name + ' is closed. Opens ' + this.openLabel() + '.'); return false; }
		const fee = this.fee(c);
		if (fee > 0)
		{
			if (!this.core.pay(fee, c.name + ' entry', c.name)) { this.core.toast('Entry is ' + money(fee) + '. Not enough money.'); return false; }
			c.paidNight = this.night();
			this.record(c, 'fee', fee);
			this.core.toast('Paid ' + money(fee) + '. The rope opens. Welcome to ' + c.name + '.');
		}
		else this.core.toast('Welcome back to ' + c.name + '.');
		if (this.shellsOut && this.shellsOut.runtime) this.shellsOut.runtime.tick();
		return true;
	}

	public drink(i: number, id: string): boolean
	{
		const c = this.list[i];
		const d = DRINKS.filter((x) => x.id === id)[0];
		if (!c || !d) return false;
		if (!this.core.pay(d.price, d.name + ' at ' + c.name, c.name)) { this.core.toast('Not enough money.'); return false; }
		const n = (this.core.w as any).realismNeeds;
		try { if (n && typeof n.add === 'function') n.add('thirst', d.thirst); } catch (e) { /* ignore */ }
		this.drinks++;
		this.record(c, 'drink', d.price);
		this.core.toast(d.name + '. Refreshing.');
		return true;
	}

	private openBar(i: number): void
	{
		const c = this.list[i];
		this.core.menu({
			title: c.name + ' - BAR', subtitle: 'Drinks restore thirst.',
			rows: () => DRINKS.map((d) => ({ label: d.name, detail: '+' + d.thirst + ' thirst', right: money(d.price), action: () => this.drink(i, d.id) } as MenuRow)),
		});
	}

	// ------------------------------------------------------------------ frame

	public update(dt: number): void
	{
		const c = this.inside();
		if (c)
		{
			const k = this.floorOf(c, this.tmp.y);
			if (!this.music.playing) this.music.start();
			this.music.setLevel(k === 0 ? 1 : (k === 1 ? 0.45 : (k === 2 ? 0.25 : 0.12)));
			this.music.tick();
			this.beatT += dt;
			const beatLen = 60 / this.cfg.bpm;
			if (this.beatT >= beatLen)
			{
				this.beatT -= beatLen;
				if (this.beatT > beatLen) this.beatT = 0;
				this.beat++;
				if (c.shell.floorVisible[0])
				{
					for (let j = 0; j < c.tileMats.length; j++)
					{
						const p = PALETTE[(j + this.beat) % PALETTE.length];
						const on = ((j + this.beat) % 3) !== 0;
						c.tileMats[j].emissive.setRGB(p[0] * (on ? 1 : 0.15), p[1] * (on ? 1 : 0.15), p[2] * (on ? 1 : 0.15));
					}
					this.lightSwaps++;
				}
			}
		}
		else if (this.music.playing) this.music.stop();
		// pole dancers keep their rotation going in every club, animated only while floor 1 is shown
		for (let i = 0; i < this.list.length; i++) this.updatePoleDancers(this.list[i], dt);
		if (this.os) this.os.update(dt);
		this.acc += dt;
		if (this.acc < 0.5) return;
		this.acc = 0;
		const open = this.isOpen();
		if (open !== this.wasOpen)
		{
			this.wasOpen = open;
			for (let i = 0; i < this.list.length; i++)
			{
				const cl = this.list[i];
				if (cl.neon && cl.neon.material) { try { (cl.neon.material as THREE.MeshBasicMaterial).color.setScalar(open ? 1 : 0.25); } catch (e) { /* ignore */ } }
				if (cl.closedPlate) cl.closedPlate.userData.hidden = open;
			}
		}
		if (this.core.playerPos(this.tmp)) this.near.update(this.tmp);
	}

	/**
	 * Pole dancers. A performer orbits her stage pole; every dancerRotationMinutes (real minutes) she walks
	 * off along her stage's path (stage, bridge, ramp, backstage door) to a rest spot backstage, and once she
	 * is through the door a resting dancer walks the same path back out and takes the pole.
	 * Null-safe: works without a pocket room (the old code crashed on c.room === null).
	 */
	private updatePoleDancers(c: Club, dt: number): void
	{
		if (!c || !c.performers || c.performers.length === 0 || !c.shell) return;
		const a = c.shell.a;
		const stages: CPoint[] = a.stages || [];
		const paths: CPoint[][] = a.paths || [];
		const rest: CPoint[] = a.rest || [];
		if (!stages.length) return;
		c.dancerTimer += dt;
		const rotSec = Math.max(0.25, this.cfg.dancerRotationMinutes || 18) * 60;
		if (c.dancerTimer >= rotSec)
		{
			c.dancerTimer = 0;
			for (let i = 0; i < c.performers.length; i++)
			{
				const p = c.performers[i];
				if (p.state !== 'pole') continue;
				const path = paths[p.stage];
				if (!path || path.length < 1) continue;
				p.state = 'exit';
				p.path = [this.polePos(stages[p.stage], p.phase)].concat(path);
				p.seg = 0; p.t = 0;
			}
			c.activePoleDancer = (c.activePoleDancer + 1) % Math.max(1, c.poleDancers.length);
		}
		const animate = c.shell.floorVisible[0];
		const speed = 1.15;
		for (let i = 0; i < c.performers.length; i++)
		{
			const p = c.performers[i];
			const d = p.fig;
			if (!d) continue;
			if (p.state === 'pole')
			{
				p.phase += dt * 0.8;
				if (!animate) continue;
				const st = stages[p.stage];
				if (!st) continue;
				const q = this.polePos(st, p.phase);
				d.position.set(q.x, q.y + Math.abs(Math.sin(p.phase * 4)) * 0.04, q.z);
				d.rotation.set(Math.max(0, Math.sin(p.phase * 1.5)) * 0.12, p.phase + Math.PI, Math.sin(p.phase * 2) * 0.06);
				if (d.matrixAutoUpdate === false) d.updateMatrix();
			}
			else if (p.state === 'exit' || p.state === 'enter')
			{
				// swing the backstage door open while a dancer walks through it
				const bp = a.backDoorPt, doors: any = (this.core.ctx as any).doors;
				if (bp && doors && typeof a.backDoor === 'number' && a.backDoor >= 0)
				{
					const dx = d.position.x - bp.x, dz = d.position.z - bp.z;
					if (dx * dx + dz * dz < 2.6 * 2.6) { try { doors.npcPass(a.backDoor, 1.6); } catch (e) { /* ignore */ } }
				}
				const done = this.walk(p, dt * speed, animate);
				if (!done) continue;
				if (p.state === 'exit')
				{
					// through the backstage door: rest, and send out a replacement for that stage
					const stage = p.stage;
					const freeRest = this.freeRest(c, rest.length);
					p.state = 'rest'; p.rest = freeRest; p.stage = -1;
					const rp = rest[freeRest] || paths[stage][paths[stage].length - 1];
					d.position.set(rp.x, rp.y, rp.z); d.rotation.set(0, rp.rot, 0);
					let rep: PoleDancer = null;
					for (let j = 0; j < c.performers.length; j++)
					{
						const o = c.performers[j];
						if (o !== p && o.state === 'rest') { rep = o; break; }
					}
					if (!rep) rep = p;
					const back = paths[stage].slice().reverse();
					rep.state = 'enter'; rep.stage = stage; rep.rest = -1;
					rep.path = back.concat([this.polePos(stages[stage], rep.phase)]);
					rep.seg = 0; rep.t = 0;
				}
				else p.state = 'pole';
			}
		}
	}

	private freeRest(c: Club, n: number): number
	{
		for (let r = 0; r < n; r++)
		{
			let taken = false;
			for (let i = 0; i < c.performers.length; i++) if (c.performers[i].state === 'rest' && c.performers[i].rest === r) taken = true;
			if (!taken) return r;
		}
		return 0;
	}

	private polePos(st: CPoint, phase: number): CPoint
	{
		const r = 0.6;
		return { x: st.x + Math.cos(phase) * r, y: st.y, z: st.z + Math.sin(phase) * r, rot: phase + Math.PI };
	}

	/** Moves a dancer along her path; true when she arrived. */
	private walk(p: PoleDancer, dist: number, animate: boolean): boolean
	{
		const path = p.path;
		if (!path || path.length < 2) return true;
		let rem = dist;
		while (rem > 0 && p.seg < path.length - 1)
		{
			const A = path[p.seg], B = path[p.seg + 1];
			const len = Math.max(0.001, Math.sqrt((B.x - A.x) * (B.x - A.x) + (B.y - A.y) * (B.y - A.y) + (B.z - A.z) * (B.z - A.z)));
			const left = len - p.t;
			if (rem >= left) { rem -= left; p.seg++; p.t = 0; }
			else { p.t += rem; rem = 0; }
		}
		if (p.seg >= path.length - 1)
		{
			const E = path[path.length - 1];
			p.fig.position.set(E.x, E.y, E.z);
			return true;
		}
		if (animate)
		{
			const A = path[p.seg], B = path[p.seg + 1];
			const len = Math.max(0.001, Math.sqrt((B.x - A.x) * (B.x - A.x) + (B.y - A.y) * (B.y - A.y) + (B.z - A.z) * (B.z - A.z)));
			const t = p.t / len;
			p.fig.position.set(A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t, A.z + (B.z - A.z) * t);
			p.fig.rotation.set(0, Math.atan2(B.x - A.x, B.z - A.z), 0);
		}
		return false;
	}

	public describe(): any[]
	{
		const bs: any[] = this.core.ctx.data.buildings;
		return this.list.map((c) => ({ name: c.name, building: c.building, kind: bs[c.building].kind, label: bs[c.building].label || '', door: { x: +c.site.x.toFixed(1), z: +c.site.z.toFixed(1) }, dancers: c.dancers.length, poleDancers: c.poleDancers.length, floors: CLUB_FLOORS, vaultItems: c.vaultState ? c.vaultState.items.length : 0 }));
	}
}
