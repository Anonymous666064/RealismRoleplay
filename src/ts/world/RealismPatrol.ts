/*
 * RealismPatrol.ts  [D]
 * ---------------------
 * On-duty police / sheriff gameplay (only while world.realismJob is police or sheriff on duty):
 *
 *  TRAFFIC STOPS  In a department car with the light bar on (ELS stage > 0 / siren), drive up behind an
 *                 AI car and press Y ("Pull over"), or use the old F7 request: the car signals and pulls
 *                 onto the shoulder (RealismTraffic.requestPullOverNear). Walk up to the driver's window
 *                 and press Y for the stop menu: license + registration, run plate / ID (MDT panel),
 *                 questions, citation, warning, order out, search, arrest, release.
 *                 Drivers can bolt (pursuit); stop a crashed / stalled runner and press Y to detain.
 *  PEDESTRIANS    On foot, look at a person within 4 m and press Y: they stop (or run). Ask for ID, ask
 *                 questions (randomized answers + tells), run ID, pat down, cite, warn, arrest, release.
 *  ARREST         Arrest cuffs through (world as any).realismStatus.cuff (developer B, null-checked) and
 *                 holds the NPC (realismNPCs). Y escorts / stops escorting; next to your patrol car Y
 *                 puts them in the back seat; drive to the police / sheriff station and press Y beside
 *                 the car (sally port, garage or front) to walk them into booking, or escort them on foot
 *                 to the booking counter and hold Y. Charges decide the pay; nothing that sticks = no pay.
 *  DISPATCH       Calls come in while on duty (O accepts, Shift+O drops): a map marker
 *                 (realismMap.addMarker, developer A) + GPS blip + waypoint. Suspect calls put a person
 *                 on scene (may run), work calls are a hold-Y task, "reckless driver" wants a stop.
 *                 Pay through realismEconomy.earn.
 *
 * Runs beside RealismLawEnforcement (its MDT log gets our records through addRecord when present; its
 * taser T / cuff C / conversation Q keep working). Keys: Y (context action, hold for hold tasks),
 * O / Shift+O (dispatch), 1-9 / Esc in the menu. Touch devices get a small Y button.
 * The menu is a DOM overlay: realismSetUIBlocking('patrol', on); nothing runs while realismPaused.
 *
 * API: (world as any).realismPatrol = { stats, save, active(), startTrafficStop(), offerCall(typeId?),
 *        acceptCall(), dropCall(), custody(), release(), bookNow() }
 * localStorage 'realism.patrol.v1' = { v: 1, stats: {...}, log: [{ t, kind, text }] (40), jail: [{ name, charges, dept, t }] (20) }
 * Config (optional): patrol: { enabled: true, dispatch: true, dispatchMin: 70, dispatchMax: 160,
 *                              pay: { citation, warning, arrest, perCharge, questioned } }
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import { RealismJobs, rrToast } from './RealismJobs';
import {
	Profile, Rnd, makeProfile, answer, willFlee, search, violationsFor, charges, bookingPay, callPay,
	STOP_QUESTIONS, PED_QUESTIONS, CALL_TYPES, CallType, PAY_DEFAULTS, PayTable, Violation,
	SAVE_KEY, PatrolSave, parseSave, addLog, pick,
} from './RealismPatrolLogic';

const S_DEAD = 3, S_OFF = 5, S_STAND = 6, R_TEMP = 6;     // RealismNPCs agent states / roles
const M_DRIVE = 0, M_CRASHED = 1, M_ABANDONED = 2;        // RealismTraffic car modes

interface Subject
{
	profile: Profile;
	agent: any;                 // RealismNPCs agent, null while in a car / not spawned
	held: boolean;
	cuffed: boolean;
	fled: boolean;
	isStop: boolean;
	found: string[];
	known: { docs: boolean; ran: boolean; frisked: boolean; carSearched: boolean };
	consent: boolean;
	tells: string[];
	talk: { who: string; text: string }[];
	asked: { [id: string]: boolean };
	callId: string;
}

interface Stop { car: any; carId: number; subject: Subject; phase: 'pulling' | 'stopped' | 'pursuit'; driverOut: boolean; t: number; approached: boolean; stillT: number; }
interface Custody { subject: Subject; escort: boolean; car: any; dept: string; }
interface Call
{
	id: string; type: CallType; x: number; y: number; z: number; place: string;
	created: number; accepted: boolean; arrived: boolean; suspect: Subject; workT: number; distance: number;
	approachChecked: boolean; deadline: number;
}
interface CellHold { agent: any; until: number; x: number; z: number; }
interface Ctx { id: string; label: string; hold?: number; run: () => void; }
interface MenuItem { label: string; fn: () => void; off?: boolean; }

function now(): number { return (typeof performance !== 'undefined' && performance.now) ? performance.now() / 1000 : Date.now() / 1000; }

function esc(s: any): string
{
	return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' } as any)[c]);
}

export class RealismPatrol implements IUpdatable
{
	public updateOrder = 9.6;
	public save: PatrolSave;
	public stop: Stop = null;
	public ped: Subject = null;          // pedestrian being questioned
	public runner: Subject = null;       // someone who ran (on foot)
	public custodyRec: Custody = null;
	public call: Call = null;
	public offer: Call = null;

	private ctx: RealismCtx;
	private world: any;
	private rnd: Rnd = Math.random;
	private pay: PayTable;
	private enabled = true;
	private dispatchOn = true;
	private dispatchMin = 70;
	private dispatchMax = 160;
	private nextOffer = 45;
	private merging: any[] = [];
	private cells: CellHold[] = [];
	private context: Ctx = null;
	private ctxAcc = 0;
	private lookNpc: any = null;
	private holdT = 0;
	private holdId = '';
	private yDown = false;
	private wasOfficer = false;
	// menu
	private root: HTMLElement = null;
	private menuEl: HTMLElement = null;
	private offerEl: HTMLElement = null;
	private touchBtn: HTMLElement = null;
	private menuOpen = false;
	private menuMode: 'main' | 'ask' | 'cite' = 'main';
	private menuItems: MenuItem[] = [];
	private mdtLines: string[] = [];
	private mdtBusy = 0;
	private v1 = new THREE.Vector3();
	private v2 = new THREE.Vector3();
	private v3 = new THREE.Vector3();

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		const w: any = typeof window !== 'undefined' ? window : {};
		const cfg: any = ((ctx.cfg as any) && (ctx.cfg as any).patrol) || (w.REALISM_CONFIG && w.REALISM_CONFIG.patrol) || {};
		this.enabled = cfg.enabled !== false;
		this.dispatchOn = cfg.dispatch !== false;
		const n = (v: any, d: number, lo: number, hi: number) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
		this.dispatchMin = n(cfg.dispatchMin, 70, 10, 3600);
		this.dispatchMax = Math.max(this.dispatchMin, n(cfg.dispatchMax, 160, 10, 7200));
		const p = cfg.pay || {};
		this.pay = {
			citation: n(p.citation, PAY_DEFAULTS.citation, 0, 10000), warning: n(p.warning, PAY_DEFAULTS.warning, 0, 10000),
			arrest: n(p.arrest, PAY_DEFAULTS.arrest, 0, 10000), perCharge: n(p.perCharge, PAY_DEFAULTS.perCharge, 0, 10000),
			wrongful: 0, questioned: n(p.questioned, PAY_DEFAULTS.questioned, 0, 10000),
		};
		this.save = parseSave(this.lsGet());
		const self = this;
		this.world.realismPatrol = {
			get stats(): any { return self.save.stats; },
			get save(): any { return self.save; },
			active(): any { return { stop: !!self.stop, ped: !!self.ped, runner: !!self.runner, custody: !!self.custodyRec, call: self.call ? self.call.type.id : '', offer: self.offer ? self.offer.type.id : '' }; },
			startTrafficStop(): boolean { return self.requestPullOver(); },
			offerCall(typeId?: string): boolean { return self.makeOffer(typeId); },
			acceptCall(): boolean { return self.acceptOffer(); },
			dropCall(): void { self.dropCall('Call dropped.'); },
			custody(): any { return self.custodyRec ? { name: self.custodyRec.subject.profile.name, inCar: !!self.custodyRec.car, escort: self.custodyRec.escort } : null; },
			release(): void { self.releaseCustody('Suspect released.'); },
			bookNow(): boolean { return self.book(false); },
			/** [merge] true when `a` (NPC agent or body) is the suspect in patrol custody: developer B's E-escort / cuffs leave it to the patrol (Y). */
			ownsAgent(a: any): boolean { const cu = self.custodyRec; if (!cu || !cu.subject || !a) return false; const ag = cu.subject.agent; return !!ag && (a === ag || a.agent === ag || (ag.vis && a === ag.vis)); },
		};
		if (!this.enabled) return;
		this.bindInput();
		this.world.registerUpdatable(this);
	}

	// ======================================================================= helpers: world access

	private lsGet(): string { try { return typeof localStorage !== 'undefined' ? localStorage.getItem(SAVE_KEY) : null; } catch (e) { return null; } }
	private persist(): void { try { if (typeof localStorage !== 'undefined') localStorage.setItem(SAVE_KEY, JSON.stringify(this.save)); } catch (e) { /* quota */ } }

	private job(): any { return this.world.realismJob; }
	private dept(): string { const j = this.job(); return j && j.id === 'sheriff' ? 'sheriff' : 'police'; }
	private deptName(): string { return this.dept() === 'sheriff' ? 'County Sheriff' : 'San Verano PD'; }
	private isOfficer(): boolean { const j = this.job(); return !!(j && j.onDuty === true && (j.id === 'police' || j.id === 'sheriff')); }
	private player(): any { return RealismJobs.playerCharacter(this.world); }
	private npcs(): any { return this.world.realismNPCs; }
	private traffic(): any { return this.world.realismTraffic; }
	private status(): any { return this.world.realismStatus; }
	private paused(): boolean { return this.world.realismPaused === true; }

	private onFoot(): boolean
	{
		const p = this.player();
		return !!(p && !p.occupyingSeat && p.controlledObject === undefined && !p.vehicleEntryInstance);
	}

	private vehicleOf(p: any): any { return p && p.occupyingSeat ? p.occupyingSeat.vehicle : null; }

	private isDeptCar(v: any): boolean
	{
		if (!v || !v.realismPolice || v.realismEMS || v.realismType === 'ambulance') return false;
		const d = v.realismPolice.dept;
		return !d || d === this.dept();
	}

	private policeCarIn(): any { const v = this.vehicleOf(this.player()); return this.isDeptCar(v) ? v : null; }

	private posOf(v: any): THREE.Vector3 { return v && v.collision ? v.collision.position : (v && v.position); }

	/** Department car within r m of (x, z): the player's own one first. */
	private policeCarNear(x: number, z: number, r: number): any
	{
		const list: any[] = [];
		const pol = this.world.realismPolice;
		if (pol && typeof pol.units === 'function') { try { const u = pol.units(); for (let i = 0; i < u.length; i++) list.push(u[i]); } catch (e) { /* ignore */ } }
		const vs: any[] = this.world.vehicles || [];
		for (let i = 0; i < vs.length; i++) if (vs[i] && vs[i].realismPolice && list.indexOf(vs[i]) < 0) list.push(vs[i]);
		let best: any = null, bd = r * r;
		for (let i = 0; i < list.length; i++)
		{
			if (!this.isDeptCar(list[i])) continue;
			const p = this.posOf(list[i]);
			if (!p) continue;
			const d = (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z);
			if (d < bd) { bd = d; best = list[i]; }
		}
		return best;
	}

	private vehicleAlive(v: any): boolean
	{
		if (!v) return false;
		const vs: any[] = this.world.vehicles || [];
		return vs.indexOf(v) >= 0;
	}

	private groundAt(x: number, y: number, z: number): number
	{
		const rs = this.world.realismPoliceStations;
		if (rs && typeof rs.floorAt === 'function')
		{
			try { const f = rs.floorAt(x, y, z); if (typeof f === 'number' && isFinite(f)) return f; } catch (e) { /* ignore */ }
		}
		const d: any = this.ctx.data;
		return d && typeof d.heightAt === 'function' ? d.heightAt(x, z) : y;
	}

	private toast(t: string, ms: number = 2800): void { rrToast(t, ms); }

	private earn(amount: number, label: string): void
	{
		if (!(amount > 0)) return;
		const eco = this.world.realismEconomy;
		if (eco && typeof eco.earn === 'function') { try { eco.earn(amount, label, this.deptName(), 'bank'); } catch (e) { /* ignore */ } }
		this.save.stats.earned += amount;
		this.persist();
	}

	/** Adds a record to RealismLawEnforcement's MDT log (when present) and to our own log. */
	private record(type: string, title: string, detail: string, status: string): void
	{
		addLog(this.save, type, title + (detail ? ': ' + detail : ''));
		this.persist();
		const le = this.world.realismLawEnforcement;
		if (le && typeof le.addRecord === 'function') { try { le.addRecord(type, title, detail, status); } catch (e) { /* ignore */ } }
	}

	// ======================================================================= helpers: NPC agents

	private alive(a: any): boolean { return !!a && a.state !== S_DEAD && a.state !== S_OFF && !(a.health <= 0) && !(a.vis && a.vis.alive === false); }

	private face(a: any, x: number, z: number): void
	{
		const dx = x - a.x, dz = z - a.z, l = Math.sqrt(dx * dx + dz * dz);
		if (l > 0.01) { a.hx = dx / l; a.hz = dz / l; }
	}

	/** Holds an agent in place (standing), like RealismNPCs.setDetained but also without a body. */
	private hold(a: any): void
	{
		if (!a) return;
		a.detained = true;
		a.stunTimer = 0; a.stunLeg = null;
		a.state = S_STAND; a.pose = 0; a.leg = null; a.req = null; a.speed = 0; a.timer = 1e9;
		a.flee = 0; a.pendingFlee = 0;
	}

	private free(a: any): void
	{
		if (!a) return;
		a.detained = false;
		a.state = S_STAND; a.pose = 0; a.leg = null; a.req = null; a.speed = 0; a.timer = 0;
	}

	private makeFlee(a: any, fromX: number, fromZ: number): void
	{
		if (!a) return;
		this.free(a);
		const n = this.npcs();
		if (!n) return;
		try
		{
			if (typeof n.scare === 'function') n.scare(a, fromX, fromZ, 14);
			else if (typeof n.panic === 'function') n.panic(new THREE.Vector3(a.x, a.y, a.z), 1.2);
		}
		catch (e) { /* ignore */ }
	}

	/** Takes an agent out of the world (into a car / a cell): extras are retired, residents parked. */
	private stow(a: any): void
	{
		if (!a) return;
		const n = this.npcs();
		this.setCuffVisual(a, false);
		a.detained = false;
		if (n && a.role === R_TEMP && typeof n.retire === 'function') { try { n.retire(a); return; } catch (e) { /* fall through */ } }
		if (n && typeof n.releaseBody === 'function') { try { n.releaseBody(a); } catch (e) { /* ignore */ } }
		a.state = S_OFF; a.leg = null; a.req = null;
	}

	private spawnHeld(x: number, z: number, fromX: number, fromZ: number): any
	{
		const n = this.npcs();
		if (!n || typeof n.addFleeing !== 'function') return null;
		let a: any = null;
		try { a = n.addFleeing(x, this.groundAt(x, 1e4, z) + 0.05, z, fromX, fromZ); } catch (e) { a = null; }
		if (!a) return null;
		this.hold(a);
		this.face(a, fromX, fromZ);
		return a;
	}

	private entityOf(a: any): any { return a && a.vis ? a.vis : a; }

	private setCuffVisual(a: any, on: boolean): void
	{
		const st = this.status();
		if (st && typeof st.cuff === 'function') { try { st.cuff(this.entityOf(a), on); } catch (e) { /* ignore */ } }
	}

	private isDown(a: any): boolean
	{
		if (!a) return false;
		if (a.stunTimer > 0) return true;
		const st = this.status();
		if (st && typeof st.isDown === 'function') { try { return !!st.isDown(this.entityOf(a)); } catch (e) { return false; } }
		return false;
	}

	private newSubject(profile: Profile, agent: any, isStop: boolean, callId: string = ''): Subject
	{
		return { profile: profile, agent: agent, held: false, cuffed: false, fled: false, isStop: isStop, found: [], known: { docs: false, ran: false, frisked: false, carSearched: false }, consent: false, tells: [], talk: [], asked: {}, callId: callId };
	}

	// ======================================================================= input

	private bindInput(): void
	{
		if (typeof window === 'undefined' || !window.addEventListener) return;
		window.addEventListener('keydown', (e: KeyboardEvent) =>
		{
			const t: any = e.target;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
			if (this.menuOpen)
			{
				if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeMenu(); return; }
				const m = /^(Digit|Numpad)([1-9])$/.exec(e.code);
				if (m) { e.preventDefault(); e.stopPropagation(); this.choose(parseInt(m[2], 10) - 1); return; }
				if (e.code === 'KeyY') { e.preventDefault(); e.stopPropagation(); this.closeMenu(); }
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey || this.paused() || !this.isOfficer()) return;
			if (this.world.realismUIBlocking === true) return;
			if (e.code === 'KeyY')
			{
				const pr = this.world.realismPrompt;
				if (pr && typeof pr.isActive === 'function' && this.context && !pr.isActive('patrol')) return;
				if (!this.context) return;
				e.preventDefault(); e.stopPropagation();
				if (e.repeat) return;
				this.yDown = true;
				if (!this.context.hold) this.context.run();
				return;
			}
			if (e.code === 'KeyO' && !e.repeat)
			{
				if (e.shiftKey) { if (this.call) { e.preventDefault(); this.dropCall('Call dropped. Back in service.'); } return; }
				if (this.offer) { e.preventDefault(); e.stopPropagation(); this.acceptOffer(); }
			}
		}, true);
		window.addEventListener('keyup', (e: KeyboardEvent) => { if (e.code === 'KeyY') { this.yDown = false; this.holdT = 0; } }, true);
		window.addEventListener('blur', () => { this.yDown = false; this.holdT = 0; });
	}

	// ======================================================================= update

	public update(timeStep: number, unscaled: number): void
	{
		const dt = Math.min(0.1, Math.max(0, unscaled || timeStep || 0));
		const officer = this.isOfficer();
		if (!officer)
		{
			if (this.wasOfficer) this.endShift();
			this.wasOfficer = false;
			this.setPrompt(null);
			this.showTouch(false);
			return;
		}
		this.wasOfficer = true;
		if (this.paused()) { this.setPrompt(null); return; }
		this.showTouch(true);
		this.updateMerging(dt);
		this.updateStop(dt);
		this.updatePed();
		this.updateRunner();
		this.updateCustody();
		this.updateCells();
		this.updateDispatch(dt);
		if (this.mdtBusy > 0) { this.mdtBusy -= dt; if (this.mdtBusy <= 0 && this.menuOpen) this.renderMenu(); }
		if (this.menuOpen && !this.menuValid()) this.closeMenu();
		// context action + prompt
		this.ctxAcc -= dt;
		if (this.ctxAcc <= 0 || (this.context && this.context.hold))
		{
			if (this.ctxAcc <= 0) { this.ctxAcc = 0.15; this.context = this.computeContext(); }
		}
		const c = this.context;
		if (c && c.id !== this.holdId) { this.holdId = c.id; this.holdT = 0; }
		if (c && c.hold)
		{
			if (this.yDown && !this.menuOpen) { this.holdT += dt; if (this.holdT >= c.hold) { this.holdT = 0; this.yDown = false; c.run(); this.context = null; this.ctxAcc = 0; } }
			else this.holdT = 0;
		}
		this.setPrompt(c && !this.menuOpen ? c : null);
	}

	private setPrompt(c: Ctx): void
	{
		const pr = this.world.realismPrompt;
		if (!pr || typeof pr.set !== 'function') return;
		try
		{
			if (!c) pr.set('patrol', null);
			else
			{
				pr.set('patrol', [{ key: 'Y', label: c.label, hold: c.hold || 0 }], { priority: 4 });
				if (c.hold && typeof pr.progress === 'function') pr.progress('patrol', Math.min(1, this.holdT / c.hold));
			}
		}
		catch (e) { /* ignore */ }
	}

	/** Off duty: let everyone go and clear the call. */
	private endShift(): void
	{
		this.closeMenu();
		if (this.stop) this.endStop('released', false);
		if (this.ped) this.endPed(false);
		if (this.custodyRec) this.releaseCustody('Off duty: suspect released.');
		this.runner = null;
		this.dropCall('');
		this.clearOffer();
	}

	// ======================================================================= context action

	private computeContext(): Ctx
	{
		const p = this.player();
		if (!p || !p.position) return null;
		const px = p.position.x, pz = p.position.z;
		const foot = this.onFoot();
		const cu = this.custodyRec;
		const d2 = (x: number, z: number) => (x - px) * (x - px) + (z - pz) * (z - pz);
		// custody
		if (cu && foot)
		{
			const a = cu.subject.agent;
			if (cu.car)
			{
				const cp = this.posOf(cu.car);
				if (cp && d2(cp.x, cp.z) < 4.5 * 4.5)
				{
					if (this.atStation(cp.x, cp.y, cp.z)) return { id: 'book-car', label: 'Walk suspect into booking', hold: 1.5, run: () => this.book(true) };
					return { id: 'unload', label: 'Take suspect out of the car', run: () => this.unload() };
				}
			}
			else if (a)
			{
				if (cu.escort)
				{
					const car = this.policeCarNear(px, pz, 4);
					if (car) return { id: 'load', label: 'Put suspect in the back seat', run: () => this.load(car) };
					const bp = this.bookingSpot();
					if (bp && d2(bp.x, bp.z) < 3.5 * 3.5 && Math.abs(bp.y - p.position.y) < 2.5) return { id: 'book', label: 'Book suspect', hold: 2.5, run: () => this.book(false) };
					return { id: 'unescort', label: 'Stop escorting', run: () => { cu.escort = false; } };
				}
				if (d2(a.x, a.z) < 3 * 3) return { id: 'custody', label: 'Suspect (' + cu.subject.profile.name + ')', run: () => this.openMenu() };
			}
		}
		// runner
		const r = this.runner;
		if (r && foot && r.agent && this.alive(r.agent) && d2(r.agent.x, r.agent.z) < 3.5 * 3.5 && (this.isDown(r.agent) || r.agent.detained))
			return { id: 'detain-runner', label: 'Detain suspect', run: () => this.detainRunner() };
		// traffic stop
		const st = this.stop;
		if (st && foot)
		{
			const car = st.car;
			if (st.phase === 'stopped')
			{
				if (st.driverOut && st.subject.agent)
				{
					if (d2(st.subject.agent.x, st.subject.agent.z) < 3.5 * 3.5) return { id: 'stop', label: 'Talk to the driver', run: () => this.openMenu() };
				}
				else
				{
					const wx = car.x + car.hz * 1.2, wz = car.z - car.hx * 1.2;
					if (d2(wx, wz) < 2.8 * 2.8 || d2(car.x, car.z) < 3.4 * 3.4) return { id: 'stop', label: 'Talk to the driver', run: () => this.openMenu() };
				}
			}
			else if (st.phase === 'pursuit' && d2(car.x, car.z) < 9 * 9 && car.v < 0.6 && (car.mode === M_CRASHED || st.stillT > 2.5))
				return { id: 'detain-driver', label: 'Detain the driver', run: () => this.detainPursuitDriver() };
		}
		// questioned pedestrian
		if (this.ped && foot && this.ped.agent && d2(this.ped.agent.x, this.ped.agent.z) < 4 * 4) return { id: 'ped', label: 'Talk to ' + (this.ped.known.docs ? this.ped.profile.name.split(' ')[0] : 'the person'), run: () => this.openMenu() };
		// call work
		const call = this.call;
		if (call && call.arrived && foot && !call.suspect && call.type.work && d2(call.x, call.z) < 9 * 9)
			return { id: 'work', label: call.type.work, hold: 4, run: () => this.completeCall('Scene handled.') };
		// stop a pedestrian
		if (foot && !this.ped && !this.stop && !(cu && !cu.car))
		{
			const npc = this.findNpc(4);
			const callSuspect = !!(npc && this.call && this.call.suspect && this.call.suspect.agent === npc.agent);
			if (npc && npc.agent && this.alive(npc.agent) && (!npc.agent.detained || callSuspect)) return { id: 'stop-ped', label: 'Stop and question', run: () => this.startPed(npc.agent) };
		}
		// pull over
		const pc = this.policeCarIn();
		if (pc && !this.stop && this.lightsOn(pc) && this.carAhead(pc, 38)) return { id: 'pullover', label: 'Pull the vehicle over', run: () => { this.requestPullOver(); } };
		return null;
	}

	private lightsOn(car: any): boolean
	{
		const u = car && car.realismELS;
		if (!u) return true;     // no ELS info: allow
		return u.stage > 0 || u.siren === true;
	}

	private carAhead(v: any, range: number): any
	{
		const t = this.traffic();
		if (!t || !t.cars) return null;
		const p = this.posOf(v);
		const f = this.v1.set(0, 0, 1).applyQuaternion(v.quaternion);
		f.y = 0;
		if (f.lengthSq() < 0.01) return null;
		f.normalize();
		let best: any = null, bd = range;
		for (let i = 0; i < t.cars.length; i++)
		{
			const c = t.cars[i];
			if (!c.driver || c.mode !== M_DRIVE || c.pullOverS >= 0) continue;
			const dx = c.x - p.x, dz = c.z - p.z;
			const fwd = dx * f.x + dz * f.z;
			if (fwd < 2 || fwd > bd) continue;
			if (Math.abs(dx * f.z - dz * f.x) > 6) continue;
			best = c; bd = fwd;
		}
		return best;
	}

	private findNpc(maxDistance: number): any
	{
		const n = this.npcs();
		const cam = this.world.camera;
		const p = this.player();
		if (!n || typeof n.hitTest !== 'function' || !cam || !p) return null;
		cam.getWorldPosition(this.v2);
		cam.getWorldDirection(this.v3);
		let hit: any = null;
		try { hit = n.hitTest(this.v2, this.v3, maxDistance + 6); } catch (e) { return null; }
		if (!hit || !hit.npc || !hit.npc.agent) return null;
		const a = hit.npc.agent;
		const dx = a.x - p.position.x, dz = a.z - p.position.z;
		if (dx * dx + dz * dz > maxDistance * maxDistance) return null;
		return hit.npc;
	}

	// ======================================================================= traffic stops

	public requestPullOver(): boolean
	{
		const v = this.policeCarIn();
		const t = this.traffic();
		if (!v || !t || typeof t.requestPullOverNear !== 'function') { this.toast('Get in your patrol car to pull someone over.'); return false; }
		if (this.stop) { this.toast('Finish the current stop first.'); return false; }
		const f = new THREE.Vector3(0, 0, 1).applyQuaternion(v.quaternion);
		let id = 0;
		try { id = t.requestPullOverNear(this.posOf(v), f, 45); } catch (e) { id = 0; }
		if (!id) { this.toast('No vehicle close enough ahead.'); return false; }
		const car = (t.cars || []).filter((c: any) => c.id === id)[0];
		if (!car) return false;
		this.beginStop(car);
		return true;
	}

	private beginStop(car: any): void
	{
		const reckless = this.call && this.call.accepted && this.call.type.id === 'reckless';
		const prof = makeProfile(this.rnd, 'driver', reckless ? 0.6 : 0.05, car.color);
		const s = this.newSubject(prof, null, true, reckless ? this.call.id : '');
		this.stop = { car: car, carId: car.id, subject: s, phase: 'pulling', driverOut: false, t: 0, approached: false, stillT: 0 };
		this.save.stats.stops++;
		this.persist();
		this.record('Traffic stop', 'Traffic stop initiated', prof.colour + ' ' + prof.make + ', plate ' + prof.plate, 'Active');
		this.toast('Vehicle pulling over: ' + prof.colour + ' ' + prof.make + ' (' + prof.plate + ').');
	}

	private carInTraffic(car: any): boolean
	{
		const t = this.traffic();
		return !!(t && t.cars && t.cars.indexOf(car) >= 0);
	}

	private updateStop(dt: number): void
	{
		const st = this.stop;
		const p = this.player();
		if (!st)
		{
			// adopt a pull-over started elsewhere (F7 in RealismLawEnforcement)
			const v = this.policeCarIn();
			const t = this.traffic();
			if (v && t && t.cars)
			{
				const vp = this.posOf(v);
				for (let i = 0; i < t.cars.length; i++)
				{
					const c = t.cars[i];
					if (c.pullOverS >= 0 && c.driver && c.mode === M_DRIVE && this.merging.indexOf(c) < 0 && (c.x - vp.x) * (c.x - vp.x) + (c.z - vp.z) * (c.z - vp.z) < 60 * 60) { this.beginStop(c); break; }
				}
			}
			return;
		}
		const car = st.car;
		st.t += dt;
		if (!this.carInTraffic(car))
		{
			if (st.subject.agent && (st.subject.cuffed || st.subject.held)) { this.stop = null; return; }   // custody / runner keep going
			this.toast(st.phase === 'pursuit' ? 'You lost the vehicle.' : 'The stopped vehicle is gone.');
			if (st.phase === 'pursuit') { this.save.stats.fled++; this.record('Pursuit', 'Suspect vehicle evaded', st.subject.profile.plate, 'Open'); }
			this.stop = null;
			return;
		}
		const px = p ? p.position.x : car.x, pz = p ? p.position.z : car.z;
		const dist = Math.sqrt((car.x - px) * (car.x - px) + (car.z - pz) * (car.z - pz));
		if (st.phase === 'pulling')
		{
			if (car.v < 0.3 && (car.pullOverOffset >= 1.1 || st.t > 14)) { st.phase = 'stopped'; st.t = 0; }
			else if (dist > 160) { this.toast('Traffic stop abandoned.'); this.releaseCar(car, true); this.stop = null; }
			return;
		}
		if (st.phase === 'stopped')
		{
			car.v = 0;
			if (st.driverOut && st.subject.agent && !st.subject.cuffed && this.alive(st.subject.agent) && p) this.face(st.subject.agent, px, pz);
			if (!st.approached && this.onFoot() && dist < 7)
			{
				st.approached = true;
				if (willFlee(st.subject.profile, 'approach', this.rnd)) { this.startPursuit(); return; }
			}
			if (dist > 120 && !st.subject.cuffed) { this.toast('You left the traffic stop. The driver drove off.'); this.endStop('abandoned', false); }
			return;
		}
		// pursuit
		if (car.v < 0.6) st.stillT += dt; else st.stillT = 0;
		if (dist > 320) { this.toast('The suspect got away.'); this.save.stats.fled++; this.record('Pursuit', 'Suspect vehicle evaded', st.subject.profile.plate, 'Open'); this.releaseCar(car, true); this.stop = null; this.failCallFor(st.subject); }
	}

	private startPursuit(): void
	{
		const st = this.stop;
		if (!st) return;
		this.closeMenu();
		st.phase = 'pursuit';
		st.subject.fled = true;
		st.stillT = 0;
		const car = st.car;
		car.pullOverS = -1; car.sig = 0; car.driver = true; car.mode = M_DRIVE;
		car.panicT = 40;
		if (this.merging.indexOf(car) < 0) this.merging.push(car);
		this.record('Pursuit', 'Vehicle fled a traffic stop', st.subject.profile.colour + ' ' + st.subject.profile.make + ' ' + st.subject.profile.plate, 'Active');
		this.toast('The vehicle is fleeing! Stop it, then detain the driver (Y).', 3500);
	}

	private detainPursuitDriver(): void
	{
		const st = this.stop;
		const p = this.player();
		if (!st || !p) return;
		const car = st.car;
		car.mode = M_ABANDONED; car.modeT = 1e6; car.v = 0; car.driver = false; car.panicT = 0;
		const a = this.spawnHeld(car.x + car.hz * 1.6, car.z - car.hx * 1.6, p.position.x, p.position.z);
		st.subject.agent = a;
		st.driverOut = true;
		this.stop = null;
		if (!a) { this.toast('The driver slipped away.'); return; }
		this.cuff(st.subject);
	}

	/** Lets a stopped traffic car drive on (its lane offset fades back). */
	private releaseCar(car: any, driver: boolean): void
	{
		if (!car) return;
		car.pullOverS = -1; car.sig = 0;
		if (driver) { car.driver = true; if (car.mode === M_ABANDONED) car.mode = M_DRIVE; }
		if (this.merging.indexOf(car) < 0) this.merging.push(car);
	}

	private updateMerging(dt: number): void
	{
		for (let i = this.merging.length - 1; i >= 0; i--)
		{
			const c = this.merging[i];
			if (!this.carInTraffic(c) || c.pullOverS >= 0) { this.merging.splice(i, 1); continue; }
			c.pullOverOffset = Math.max(0, (c.pullOverOffset || 0) - dt * 0.45);
			if (c.pullOverOffset <= 0) this.merging.splice(i, 1);
		}
	}

	/** Ends the stop. outcome: released / cited / warned / abandoned / arrested. */
	private endStop(outcome: string, closeCall: boolean): void
	{
		const st = this.stop;
		if (!st) return;
		this.stop = null;
		this.closeMenu();
		const s = st.subject;
		if (outcome !== 'arrested')
		{
			if (st.driverOut && s.agent) { this.stow(s.agent); s.agent = null; }
			this.releaseCar(st.car, true);
		}
		else
		{
			const car = st.car;
			car.mode = M_ABANDONED; car.modeT = 1e6; car.v = 0; car.driver = false; car.pullOverS = -1; car.sig = 0;
		}
		this.record('Traffic stop', 'Stop completed: ' + outcome, s.profile.plate, 'Completed');
		if (closeCall && s.callId && this.call && this.call.id === s.callId) this.completeCall('Reckless driver stopped.');
	}

	private orderOut(): void
	{
		const st = this.stop;
		const p = this.player();
		if (!st || st.driverOut || !p) return;
		const car = st.car;
		if (willFlee(st.subject.profile, 'out', this.rnd) && this.rnd() < 0.4) { this.startPursuit(); return; }
		const a = this.spawnHeld(car.x + car.hz * 1.5 + car.hx * 0.3, car.z - car.hx * 1.5 + car.hz * 0.3, p.position.x, p.position.z);
		if (!a) { this.say(st.subject, 'Officer', 'Step out of the vehicle.'); this.say(st.subject, 'Driver', 'I\'m not getting out.'); return; }
		car.driver = false;
		st.driverOut = true;
		st.subject.agent = a;
		st.subject.held = true;
		this.say(st.subject, 'Officer', 'Step out of the vehicle, please.');
		if (willFlee(st.subject.profile, 'out', this.rnd)) { this.closeMenu(); this.subjectRuns(st.subject); return; }
		this.say(st.subject, 'Driver', pick(this.rnd, ['Okay, okay.', 'Is this really necessary?', 'Fine.', 'What did I do?']));
	}

	// ======================================================================= pedestrians

	private startPed(agent: any): void
	{
		const p = this.player();
		if (!p) return;
		const call = this.call && this.call.suspect && this.call.suspect.agent === agent ? this.call : null;
		let s: Subject;
		if (call) { s = call.suspect; call.suspect = null; }
		else s = this.newSubject(makeProfile(this.rnd, 'ped', 0), agent, false);
		this.hold(agent);
		s.held = true;
		this.face(agent, p.position.x, p.position.z);
		this.ped = s;
		this.save.stats.questioned++;
		this.persist();
		if (willFlee(s.profile, 'start', this.rnd)) { this.ped = null; this.subjectRuns(s); return; }
		this.say(s, 'Officer', 'Hey, hold on a second. Can I talk to you?');
		this.say(s, 'Person', s.profile.temper === 'hostile' ? 'What do you want?' : (s.profile.temper === 'nervous' ? 'Uh, sure... what\'s this about?' : 'Sure, officer. What\'s up?'));
		this.openMenu();
	}

	private updatePed(): void
	{
		const s = this.ped;
		if (!s) return;
		const p = this.player();
		if (!s.agent || !this.alive(s.agent)) { this.ped = null; this.closeMenu(); return; }
		if (p)
		{
			const dx = s.agent.x - p.position.x, dz = s.agent.z - p.position.z;
			if (dx * dx + dz * dz > 30 * 30) { this.endPed(false); this.toast('You walked away. The person left.'); return; }
			if (!s.cuffed) this.face(s.agent, p.position.x, p.position.z);
		}
	}

	private endPed(withPay: boolean): void
	{
		const s = this.ped;
		if (!s) return;
		this.ped = null;
		this.closeMenu();
		if (s.agent && !s.cuffed) this.free(s.agent);
		if (withPay) this.earn(this.pay.questioned, 'Field interview');
		if (s.callId && this.call && this.call.id === s.callId) this.completeCall('Suspect dealt with.');
	}

	// ======================================================================= runners

	private subjectRuns(s: Subject): void
	{
		const p = this.player();
		s.fled = true;
		s.held = false;
		this.runner = s;
		if (s.agent && p) this.makeFlee(s.agent, p.position.x, p.position.z);
		this.record('Foot pursuit', 'Suspect fled on foot', s.known.docs || s.known.ran ? s.profile.name : 'unknown subject', 'Active');
		this.toast('The suspect is running! Taser (T) or tackle, then detain (Y).', 3500);
	}

	private updateRunner(): void
	{
		const r = this.runner;
		if (!r) return;
		const p = this.player();
		if (!r.agent || !this.alive(r.agent) || !p)
		{
			this.runner = null;
			if (r.agent && r.agent.state === S_DEAD) this.record('Foot pursuit', 'Suspect down', '', 'Closed');
			else { this.toast('The suspect got away.'); this.save.stats.fled++; this.persist(); this.failCallFor(r); }
			return;
		}
		const dx = r.agent.x - p.position.x, dz = r.agent.z - p.position.z;
		if (dx * dx + dz * dz > 170 * 170) { this.runner = null; this.toast('The suspect got away.'); this.save.stats.fled++; this.persist(); this.record('Foot pursuit', 'Suspect escaped', '', 'Open'); this.failCallFor(r); }
	}

	private detainRunner(): void
	{
		const r = this.runner;
		if (!r || !r.agent) return;
		this.runner = null;
		this.hold(r.agent);
		r.held = true;
		this.cuff(r);
	}

	// ======================================================================= custody

	private cuff(s: Subject): void
	{
		if (!s.agent) return;
		const p = this.player();
		this.hold(s.agent);
		s.held = true;
		s.cuffed = true;
		this.setCuffVisual(s.agent, true);
		if (p) this.face(s.agent, p.position.x, p.position.z);
		if (this.ped === s) { this.ped = null; }
		if (this.stop && this.stop.subject === s) this.endStop('arrested', false);
		this.closeMenu();
		this.custodyRec = { subject: s, escort: true, car: null, dept: this.dept() };
		this.save.stats.arrests++;
		this.persist();
		this.record('Custody', 'Suspect in custody', (s.known.docs || s.known.ran ? s.profile.name : 'unidentified subject') + (s.fled ? ' (fled)' : ''), 'Detained');
		this.toast('Suspect cuffed. You are escorting them: put them in your patrol car (Y).', 3500);
		if (s.callId && this.call && this.call.id === s.callId) this.completeCall('Suspect in custody.');
	}

	private arrest(s: Subject): void
	{
		if (!s.agent) { this.toast('Order the driver out of the vehicle first.'); return; }
		if (!this.isDown(s.agent) && !s.fled && willFlee(s.profile, 'arrest', this.rnd) && this.rnd() < 0.5)
		{
			this.say(s, 'Officer', 'Turn around, hands behind your back.');
			if (this.stop && this.stop.subject === s) this.stop = null;
			if (this.ped === s) this.ped = null;
			this.closeMenu();
			this.subjectRuns(s);
			return;
		}
		this.say(s, 'Officer', 'You are under arrest. Hands behind your back.');
		this.cuff(s);
	}

	private updateCustody(): void
	{
		const cu = this.custodyRec;
		if (!cu) return;
		const p = this.player();
		const a = cu.subject.agent;
		if (cu.car)
		{
			if (!this.vehicleAlive(cu.car)) { this.custodyRec = null; this.toast('Your patrol car is gone. The suspect was lost.'); this.record('Custody', 'Suspect lost (vehicle gone)', cu.subject.profile.name, 'Closed'); }
			return;
		}
		if (!a || !this.alive(a)) { this.custodyRec = null; this.toast('The suspect is no longer in custody.'); return; }
		a.detained = true;
		if (!p) return;
		if (cu.escort)
		{
			if (!this.onFoot()) { cu.escort = false; return; }
			let fx = 0, fz = 1;
			const o = p.orientation;
			if (o && (o.x || o.z)) { const l = Math.sqrt(o.x * o.x + o.z * o.z); fx = o.x / l; fz = o.z / l; }
			const tx = p.position.x + fx * 0.75 - fz * 0.45, tz = p.position.z + fz * 0.75 + fx * 0.45;
			a.x = tx; a.z = tz;
			a.y = this.groundAt(tx, p.position.y - 0.4, tz);
			a.hx = fx; a.hz = fz;
		}
		else
		{
			const dx = a.x - p.position.x, dz = a.z - p.position.z;
			if (dx * dx + dz * dz > 200 * 200) this.releaseCustody('You left the suspect behind. They walked off.');
		}
	}

	private load(car: any): void
	{
		const cu = this.custodyRec;
		if (!cu || !cu.subject.agent) return;
		this.stow(cu.subject.agent);
		cu.subject.agent = null;
		cu.car = car;
		cu.escort = false;
		this.toast('Suspect in the back seat. Drive to the ' + (this.dept() === 'sheriff' ? 'sheriff station' : 'police station') + ' to book them.', 3500);
		this.markStation(true);
	}

	private unload(): void
	{
		const cu = this.custodyRec;
		const p = this.player();
		if (!cu || !cu.car || !p) return;
		const cp = this.posOf(cu.car);
		const side = new THREE.Vector3(1, 0, 0).applyQuaternion(cu.car.quaternion);
		const a = this.spawnHeld(cp.x + side.x * 1.7, cp.z + side.z * 1.7, p.position.x, p.position.z);
		if (!a) { this.toast('Could not get the suspect out here.'); return; }
		cu.subject.agent = a;
		cu.car = null;
		cu.escort = true;
		this.setCuffVisual(a, true);
		this.markStation(false);
	}

	private releaseCustody(msg: string): void
	{
		const cu = this.custodyRec;
		if (!cu) return;
		this.custodyRec = null;
		const a = cu.subject.agent;
		if (a) { this.setCuffVisual(a, false); this.free(a); }
		this.markStation(false);
		this.closeMenu();
		this.record('Custody', 'Suspect released', cu.subject.profile.name, 'Released');
		if (msg) this.toast(msg);
	}

	// ======================================================================= station / booking

	private stationApi(): any { const rs = this.world.realismPoliceStations; return rs && typeof rs.station === 'function' ? rs : null; }

	private bookingSpot(): any
	{
		const rs = this.stationApi();
		if (!rs) return null;
		try { return rs.bookingSpot(this.dept()) || rs.bookingSpot(this.dept() === 'police' ? 'sheriff' : 'police'); } catch (e) { return null; }
	}

	/** True near either department's station (garage, sally port, lot or the old station position). */
	private atStation(x: number, y: number, z: number): boolean
	{
		const rs = this.stationApi();
		if (rs)
		{
			try
			{
				if (rs.inside(x, y, z)) return true;
				for (const d of ['police', 'sheriff'])
				{
					const s = rs.station(d);
					if (!s) continue;
					const r = Math.max(s.b.w, s.b.d) / 2 + 30;
					if ((s.b.x - x) * (s.b.x - x) + (s.b.z - z) * (s.b.z - z) < r * r) return true;
				}
			}
			catch (e) { /* fall through */ }
		}
		const jobs = this.world.realismJobs;
		const sp = jobs && typeof jobs.stationSpot === 'function' ? jobs.stationSpot(this.dept()) : null;
		return !!(sp && (sp.x - x) * (sp.x - x) + (sp.z - z) * (sp.z - z) < 60 * 60);
	}

	private markStation(on: boolean): void
	{
		const gps = this.world.realismGPS;
		if (!gps) return;
		try
		{
			if (on)
			{
				const rs = this.stationApi();
				const s = rs ? rs.station(this.dept()) : null;
				const pt = s && s.a && (s.a.garageEntry || s.a.sally) ? (s.a.garageEntry || s.a.sally) : this.bookingSpot();
				if (pt) gps.setWaypoint({ x: pt.x, z: pt.z }, 'Booking');
			}
			else
			{
				const c = typeof gps.current === 'function' ? gps.current() : null;
				if (c && c.label === 'Booking' && typeof gps.clear === 'function') gps.clear();
			}
		}
		catch (e) { /* ignore */ }
	}

	/** Books the suspect in custody. fromCar: the jail staff take them from the patrol car. */
	public book(fromCar: boolean): boolean
	{
		const cu = this.custodyRec;
		if (!cu) return false;
		const s = cu.subject;
		const list = charges(s.profile, s.found, s.fled, { ran: true }, s.isStop);
		this.custodyRec = null;
		this.markStation(false);
		const dept = this.dept();
		let placed = false;
		if (!fromCar && s.agent)
		{
			const rs = this.stationApi();
			const cell = rs && typeof rs.cellSpot === 'function' ? rs.cellSpot(dept, this.cells.length) : null;
			if (cell)
			{
				this.setCuffVisual(s.agent, false);
				s.agent.x = cell.x; s.agent.z = cell.z; s.agent.y = cell.y;
				this.hold(s.agent);
				this.cells.push({ agent: s.agent, until: now() + 240, x: cell.x, z: cell.z });
				placed = true;
			}
		}
		if (!placed && s.agent) this.stow(s.agent);
		s.agent = null;
		if (!list.length)
		{
			this.record('Booking', 'Released at booking: no charges', s.profile.name, 'Released');
			this.toast('Booking: no charge sticks. ' + s.profile.name + ' was released (no pay).', 4000);
			return true;
		}
		const pay = bookingPay(list, this.pay);
		this.save.stats.booked++;
		this.save.jail.unshift({ name: s.profile.name, charges: list, dept: dept, t: Date.now() });
		if (this.save.jail.length > 20) this.save.jail.length = 20;
		this.persist();
		this.record('Booking', 'Suspect booked', s.profile.name + ': ' + list.join('; '), 'Booked');
		this.earn(pay, 'Arrest booked: ' + s.profile.name);
		this.toast('Booked ' + s.profile.name + ' (' + list.length + ' charge' + (list.length > 1 ? 's' : '') + '). +$' + pay, 4000);
		return true;
	}

	private updateCells(): void
	{
		if (!this.cells.length) return;
		const p = this.player();
		const t = now();
		for (let i = this.cells.length - 1; i >= 0; i--)
		{
			const c = this.cells[i];
			const far = !p || (c.x - p.position.x) * (c.x - p.position.x) + (c.z - p.position.z) * (c.z - p.position.z) > 90 * 90;
			if (!this.alive(c.agent) || t > c.until || far) { if (this.alive(c.agent)) this.stow(c.agent); this.cells.splice(i, 1); }
			else { c.agent.x = c.x; c.agent.z = c.z; c.agent.detained = true; }
		}
	}

	// ======================================================================= dispatch

	private updateDispatch(dt: number): void
	{
		const p = this.player();
		if (!p) return;
		if (this.offer && now() - this.offer.created > 25) this.clearOffer();
		if (!this.call && !this.offer && this.dispatchOn)
		{
			this.nextOffer -= dt;
			if (this.nextOffer <= 0) { this.nextOffer = this.dispatchMin + this.rnd() * (this.dispatchMax - this.dispatchMin); this.makeOffer(); }
		}
		const c = this.call;
		if (!c) return;
		const dx = c.x - p.position.x, dz = c.z - p.position.z;
		const d2 = dx * dx + dz * dz;
		if (now() > c.deadline + 600) { this.dropCall('Dispatch reassigned the call.'); return; }
		if (c.type.id === 'reckless') return;   // completed by a traffic stop
		if (!c.arrived && d2 < 30 * 30)
		{
			c.arrived = true;
			const gps = this.world.realismGPS;
			if (gps && typeof gps.removeBlip === 'function') { try { gps.removeBlip('patrol:call'); } catch (e) { /* ignore */ } }
			if (this.rnd() < c.type.suspect)
			{
				const a = this.spawnHeld(c.x, c.z, p.position.x, p.position.z);
				if (a)
				{
					c.suspect = this.newSubject(makeProfile(this.rnd, 'ped', 0.6), a, false, c.id);
					c.suspect.held = true;
					this.toast(c.type.title + ': a person matching the description is here.');
				}
			}
			else if (c.type.suspect > 0) { c.suspect = null; this.toast('Nobody here. ' + (c.type.work || 'Look around') + '.'); if (!c.type.work) { this.completeCall('Gone on arrival.'); return; } }
			if (!c.suspect && !c.type.work) this.completeCall('Gone on arrival.');
			return;
		}
		if (c.suspect && c.suspect.agent)
		{
			const a = c.suspect.agent;
			if (!this.alive(a)) { c.suspect = null; this.completeCall('Scene closed.'); return; }
			const sx = a.x - p.position.x, sz = a.z - p.position.z;
			if (!c.approachChecked && sx * sx + sz * sz < 13 * 13)
			{
				c.approachChecked = true;
				if (this.rnd() < c.type.flee) { const s = c.suspect; c.suspect = null; this.subjectRuns(s); return; }
			}
			if (p) this.face(a, p.position.x, p.position.z);
		}
	}

	/** A random building front 150-800 m from the player for a call (or null). */
	private callSpot(): { x: number; y: number; z: number; place: string } | null
	{
		const p = this.player();
		const data: any = this.ctx.data;
		if (!p || !data || !data.buildings) return null;
		const bs: any[] = data.buildings;
		for (let tries = 0; tries < 60; tries++)
		{
			const b = bs[Math.floor(this.rnd() * bs.length)];
			if (!b || b.custom || !(b.kind === 'house' || b.kind === 'shop' || b.kind === 'office' || b.kind === 'apartment' || b.kind === 'warehouse')) continue;
			const rot = b.rot || 0;
			const off = b.d / 2 + 2.5;
			const x = b.x + Math.sin(rot) * off, z = b.z + Math.cos(rot) * off;
			const d = Math.sqrt((x - p.position.x) * (x - p.position.x) + (z - p.position.z) * (z - p.position.z));
			if (d < 150 || d > 800) continue;
			if (typeof data.roadClearance === 'function' && data.roadClearance(x, z) < 0.3) continue;
			const place = b.kind === 'shop' ? (b.sub ? b.sub.replace(/_/g, ' ') + ' store' : 'store') : b.kind;
			return { x: x, y: data.heightAt(x, z), z: z, place: place };
		}
		return null;
	}

	public makeOffer(typeId?: string): boolean
	{
		if (this.call || !this.isOfficer()) return false;
		let types = CALL_TYPES;
		if (typeId) types = CALL_TYPES.filter((t) => t.id === typeId);
		if (!types.length) return false;
		const spot = this.callSpot();
		if (!spot) return false;
		let type = pick(this.rnd, types);
		if (!typeId && type.id === 'shoplift' && spot.place.indexOf('store') < 0) type = CALL_TYPES[0];
		const p = this.player();
		const dist = p ? Math.sqrt((spot.x - p.position.x) * (spot.x - p.position.x) + (spot.z - p.position.z) * (spot.z - p.position.z)) : 0;
		this.offer = {
			id: 'CALL-' + Date.now().toString(36).toUpperCase(), type: type, x: spot.x, y: spot.y, z: spot.z, place: spot.place,
			created: now(), accepted: false, arrived: false, suspect: null, workT: 0, distance: dist, approachChecked: false, deadline: 0,
		};
		this.showOffer();
		return true;
	}

	private clearOffer(): void { this.offer = null; this.showOffer(); }

	public acceptOffer(): boolean
	{
		const o = this.offer;
		if (!o) return false;
		this.offer = null;
		this.showOffer();
		o.accepted = true;
		o.created = now();
		o.deadline = o.created + o.type.time * 60;
		this.call = o;
		const label = o.type.title + (o.type.id === 'reckless' ? '' : ' (' + o.place + ')');
		const gps = this.world.realismGPS;
		if (gps)
		{
			try
			{
				if (typeof gps.addBlip === 'function') gps.addBlip('patrol:call', { x: o.x, z: o.z, icon: 'police', color: '#ff3b3b', label: label });
				if (typeof gps.setWaypoint === 'function') gps.setWaypoint({ x: o.x, z: o.z }, 'Dispatch call');
			}
			catch (e) { /* ignore */ }
		}
		const map = this.world.realismMap;
		if (map && typeof map.addMarker === 'function') { try { map.addMarker({ id: 'patrol:call', x: o.x, z: o.z, kind: 'dispatch', label: label }); } catch (e) { /* ignore */ } }
		this.record('Dispatch', 'Responding: ' + o.type.title, o.place + ' (' + Math.round(o.distance) + ' m)', 'Active');
		this.toast(o.type.id === 'reckless' ? 'Responding: reckless driver near the marker. Pull a car over there.' : 'Responding to ' + o.type.title.toLowerCase() + '. Follow the GPS.', 3500);
		return true;
	}

	private clearCallMarkers(): void
	{
		const gps = this.world.realismGPS;
		if (gps)
		{
			try
			{
				if (typeof gps.removeBlip === 'function') gps.removeBlip('patrol:call');
				const c = typeof gps.current === 'function' ? gps.current() : null;
				if (c && c.label === 'Dispatch call' && typeof gps.clear === 'function') gps.clear();
			}
			catch (e) { /* ignore */ }
		}
		const map = this.world.realismMap;
		if (map && typeof map.removeMarker === 'function') { try { map.removeMarker('patrol:call'); } catch (e) { /* ignore */ } }
	}

	private completeCall(msg: string): void
	{
		const c = this.call;
		if (!c) return;
		this.call = null;
		this.clearCallMarkers();
		const late = (now() - c.deadline) / 60;
		const pay = callPay(c.type, c.distance, late);
		this.save.stats.calls++;
		this.persist();
		this.record('Dispatch', 'Call closed: ' + c.type.title, msg, 'Closed');
		this.earn(pay, 'Dispatch: ' + c.type.title);
		this.toast(c.type.title + ' closed. ' + msg + ' +$' + pay, 3500);
		this.nextOffer = Math.min(this.nextOffer, this.dispatchMin);
	}

	private failCallFor(s: Subject): void
	{
		if (s && s.callId && this.call && this.call.id === s.callId) this.dropCall('The suspect escaped. Call closed without pay.');
	}

	private dropCall(msg: string): void
	{
		const c = this.call;
		if (!c) return;
		this.call = null;
		this.clearCallMarkers();
		if (c.suspect && c.suspect.agent && !c.suspect.cuffed) this.stow(c.suspect.agent);
		this.record('Dispatch', 'Call dropped: ' + c.type.title, msg, 'Closed');
		if (msg) this.toast(msg);
	}

	// ======================================================================= dialogue

	private say(s: Subject, who: string, text: string): void
	{
		s.talk.push({ who: who, text: text });
		if (s.talk.length > 14) s.talk.splice(0, s.talk.length - 14);
	}

	private ask(s: Subject, qid: string, label: string): void
	{
		this.say(s, 'Officer', label);
		const a = answer(s.profile, qid, this.rnd);
		this.say(s, s.isStop ? 'Driver' : 'Person', a.text);
		s.asked[qid] = true;
		if (a.tell && s.tells.indexOf(a.tell) < 0) s.tells.push(a.tell);
		if (qid === 'consent') s.consent = !!a.consent;
	}

	private askDocs(s: Subject): void
	{
		const pr = s.profile;
		this.say(s, 'Officer', s.isStop ? 'License, registration and proof of insurance, please.' : 'Can I see some ID?');
		if (!pr.hasId || pr.license === 'None')
		{
			this.say(s, s.isStop ? 'Driver' : 'Person', pick(this.rnd, ['I don\'t have it on me.', 'I left my wallet at home.', 'I... lost it.']));
			if (pr.warrant && this.rnd() < 0.5) { this.say(s, 'Officer', 'What\'s your name?'); this.say(s, 'Person', 'Uh... ' + pick(this.rnd, ['Mike Smith', 'John Jones', 'Jay Brown']) + '.'); s.tells.push('Hesitated giving a name.'); }
			else { this.say(s, 'Officer', 'What\'s your name and date of birth?'); this.say(s, 'Person', pr.name + ', ' + pr.dob + '.'); s.known.docs = true; }
		}
		else
		{
			s.known.docs = true;
			this.say(s, s.isStop ? 'Driver' : 'Person', 'Here you go.');
			if (s.isStop && pr.registration === 'Stolen') { this.say(s, 'Driver', 'The registration... I can\'t find it.'); s.tells.push('No registration for the car.'); }
		}
		this.mdtLines = [];
		this.mdtLines.push('ID: ' + (s.known.docs ? pr.name + ', DOB ' + pr.dob + ', ' + pr.address : 'none presented'));
		if (s.isStop)
		{
			this.mdtLines.push('License: ' + (s.known.docs && pr.hasId && pr.license !== 'None' ? pr.license === 'Valid' ? 'appears valid' : 'card says ' + pr.license.toLowerCase() : 'not presented'));
			this.mdtLines.push('Registration: ' + (pr.registration === 'Stolen' ? 'not presented' : pr.ownerName + (pr.registration === 'Expired' ? ' (sticker expired)' : '')));
			this.mdtLines.push('Insurance: ' + (pr.insured ? 'card presented' : 'no proof'));
		}
	}

	private runRecords(s: Subject): void
	{
		const pr = s.profile;
		this.mdtLines = [];
		if (s.isStop)
		{
			this.mdtLines.push('PLATE ' + pr.plate + ': ' + pr.colour + ' ' + pr.make);
			this.mdtLines.push('Registered owner: ' + pr.ownerName + ' | Reg: ' + pr.registration.toUpperCase() + (pr.registration === 'Stolen' ? '  *** REPORTED STOLEN ***' : '') + ' | Insurance: ' + (pr.insured ? 'active' : 'NONE'));
		}
		if (s.known.docs)
		{
			s.known.ran = true;
			this.mdtLines.push('NAME ' + pr.name + ' | DOB ' + pr.dob + ' | ' + pr.address);
			this.mdtLines.push('License: ' + pr.license.toUpperCase() + ' | Priors: ' + pr.priors);
			this.mdtLines.push(pr.warrant ? '*** ACTIVE WARRANT: ' + pr.warrant + ' ***' : 'Warrants: none');
		}
		else if (s.isStop)
		{
			s.known.ran = pr.ownerName === pr.name;
			this.mdtLines.push(s.known.ran ? 'Owner photo matches the driver. License: ' + pr.license.toUpperCase() + (pr.warrant ? ' | *** ACTIVE WARRANT: ' + pr.warrant + ' ***' : ' | Warrants: none') : 'Driver not identified (ask for ID).');
		}
		else this.mdtLines.push('No identity to run. Ask for ID first.');
		this.mdtBusy = 1.2;
		if (pr.warrant && s.known.ran && s.agent && !s.cuffed && willFlee(pr, 'run', this.rnd))
		{
			// they hear the radio
			this.closeMenu();
			if (this.stop && this.stop.subject === s) { if (this.stop.driverOut) { this.stop = null; this.subjectRuns(s); } else this.startPursuit(); }
			else if (this.ped === s) { this.ped = null; this.subjectRuns(s); }
		}
		else if (pr.warrant && s.known.ran && this.stop && this.stop.subject === s && !this.stop.driverOut && willFlee(pr, 'run', this.rnd)) this.startPursuit();
	}

	private doSearch(s: Subject, what: 'person' | 'vehicle'): void
	{
		const cause = s.consent || s.cuffed || s.tells.length > 0 || (s.known.ran && !!s.profile.warrant) || s.found.length > 0;
		if (!cause) { this.say(s, 'Officer', 'Mind if I search?'); this.say(s, s.isStop ? 'Driver' : 'Person', 'No. I don\'t consent.'); this.mdtLines = ['No consent and no probable cause yet. Ask questions or run their record.']; return; }
		const r = search(s.profile, what, this.rnd);
		if (what === 'person') s.known.frisked = true; else s.known.carSearched = true;
		for (let i = 0; i < r.found.length; i++) if (s.found.indexOf(r.found[i]) < 0) s.found.push(r.found[i]);
		this.mdtLines = [r.text];
		this.say(s, 'Officer', what === 'vehicle' ? 'I\'m going to search the vehicle.' : 'Turn around, I\'m going to pat you down.');
		if (r.found.length) this.say(s, s.isStop ? 'Driver' : 'Person', pick(this.rnd, ['That\'s not mine!', 'I\'ve never seen that before.', 'Come on, man...', 'I can explain.']));
		if (r.found.length && s.agent && !s.cuffed && willFlee(s.profile, 'search', this.rnd))
		{
			this.closeMenu();
			if (this.stop && this.stop.subject === s) this.stop = null;
			if (this.ped === s) this.ped = null;
			this.subjectRuns(s);
		}
	}

	private cite(s: Subject, v: Violation): void
	{
		this.say(s, 'Officer', 'I\'m writing you a citation for ' + v.label.toLowerCase() + '.');
		this.say(s, s.isStop ? 'Driver' : 'Person', s.profile.temper === 'hostile' ? 'Unbelievable.' : pick(this.rnd, ['Okay...', 'Fine.', 'Can I get a warning instead?']));
		this.save.stats.citations++;
		this.persist();
		this.record('Citation', v.label + ' ($' + v.fine + ')', (s.known.docs ? s.profile.name : 'unidentified') + (s.isStop ? ', plate ' + s.profile.plate : ''), 'Issued');
		this.earn(this.pay.citation, 'Citation: ' + v.label);
		this.toast('Citation issued: ' + v.label + ' ($' + v.fine + '). +$' + this.pay.citation);
		this.finish(s, 'cited');
	}

	private finish(s: Subject, outcome: string): void
	{
		if (outcome === 'warned') { this.save.stats.warnings++; this.persist(); this.earn(this.pay.warning, 'Verbal warning'); }
		if (this.stop && this.stop.subject === s) this.endStop(outcome, true);
		else if (this.ped === s) this.endPed(outcome !== 'released' || s.talk.length > 4);
		else if (this.custodyRec && this.custodyRec.subject === s) this.releaseCustody(outcome === 'released' ? 'Suspect uncuffed and released.' : '');
	}

	// ======================================================================= menu (DOM)

	private subject(): Subject
	{
		if (this.custodyRec && !this.custodyRec.car) return this.custodyRec.subject;
		if (this.stop && this.stop.phase === 'stopped') return this.stop.subject;
		return this.ped;
	}

	private menuValid(): boolean
	{
		const s = this.subject();
		if (!s) return false;
		return this.onFoot();
	}

	private items(s: Subject): MenuItem[]
	{
		const out: MenuItem[] = [];
		const st = this.stop && this.stop.subject === s ? this.stop : null;
		const inCustody = !!(this.custodyRec && this.custodyRec.subject === s);
		if (this.menuMode === 'ask')
		{
			const qs = s.isStop ? STOP_QUESTIONS : PED_QUESTIONS;
			for (let i = 0; i < qs.length; i++) { const q = qs[i]; out.push({ label: q.label + (s.asked[q.id] ? ' (asked)' : ''), fn: () => { this.ask(s, q.id, q.label); this.renderMenu(); } }); }
			out.push({ label: 'Back', fn: () => { this.menuMode = 'main'; this.renderMenu(); } });
			return out;
		}
		if (this.menuMode === 'cite')
		{
			const vs = violationsFor(s.profile, s.isStop, { docs: s.known.docs, ran: s.known.ran });
			for (let i = 0; i < vs.length; i++) { const v = vs[i]; out.push({ label: v.label + ' ($' + v.fine + ')', fn: () => { this.menuMode = 'main'; this.cite(s, v); } }); }
			out.push({ label: 'Back', fn: () => { this.menuMode = 'main'; this.renderMenu(); } });
			return out;
		}
		if (inCustody)
		{
			out.push({ label: 'Escort', fn: () => { this.custodyRec.escort = true; this.closeMenu(); } });
			out.push({ label: 'Run ID on the MDT', fn: () => { this.runRecords(s); this.renderMenu(); } });
			out.push({ label: 'Search (incident to arrest)', fn: () => { this.doSearch(s, 'person'); this.renderMenu(); } });
			out.push({ label: 'Ask a question', fn: () => { this.menuMode = 'ask'; this.renderMenu(); } });
			out.push({ label: 'Uncuff and release', fn: () => this.finish(s, 'released') });
			return out;
		}
		out.push({ label: s.isStop ? 'Ask for license and registration' : 'Ask for ID', fn: () => { this.askDocs(s); this.renderMenu(); } });
		out.push({ label: s.isStop ? 'Run plate and ID on the MDT' : 'Run ID on the MDT', fn: () => { this.runRecords(s); if (this.menuOpen) this.renderMenu(); } });
		out.push({ label: 'Ask a question', fn: () => { this.menuMode = 'ask'; this.renderMenu(); } });
		out.push({ label: 'Issue a citation', fn: () => { this.menuMode = 'cite'; this.renderMenu(); } });
		out.push({ label: 'Give a warning and let them go', fn: () => { this.say(s, 'Officer', 'I\'m letting you off with a warning today.'); this.finish(s, 'warned'); } });
		if (st && !st.driverOut) out.push({ label: 'Order out of the vehicle', fn: () => { this.orderOut(); if (this.menuOpen) this.renderMenu(); } });
		if (st) out.push({ label: 'Search the vehicle', off: !st.driverOut && !s.consent, fn: () => { if (!st.driverOut && !s.consent) { this.mdtLines = ['Order the driver out first (or get consent).']; this.renderMenu(); return; } this.doSearch(s, 'vehicle'); if (this.menuOpen) this.renderMenu(); } });
		else out.push({ label: 'Pat down', fn: () => { this.doSearch(s, 'person'); if (this.menuOpen) this.renderMenu(); } });
		out.push({ label: 'Arrest', off: !!st && !st.driverOut, fn: () => this.arrest(s) });
		out.push({ label: 'Release', fn: () => { this.say(s, 'Officer', 'You\'re free to go.'); this.finish(s, 'released'); } });
		return out;
	}

	private ensureDom(): boolean
	{
		if (this.root) return true;
		if (typeof document === 'undefined' || !document.body || !document.createElement) return false;
		const r = document.createElement('div');
		r.id = 'rr-patrol';
		r.innerHTML =
			'<style>' +
			'#rr-patrol-menu{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:10003;width:min(560px,94vw);max-height:88vh;overflow:auto;display:none;' +
			'background:rgba(10,18,30,.95);border:1px solid #2c4a6e;border-radius:10px;color:#e8f1fb;font:13px Arial,Helvetica,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5)}' +
			'#rr-patrol-menu .h{padding:10px 14px;background:#12253d;border-bottom:1px solid #2c4a6e;border-radius:10px 10px 0 0;display:flex;justify-content:space-between;font-weight:bold}' +
			'#rr-patrol-menu .talk{padding:8px 14px;max-height:150px;overflow:auto;border-bottom:1px solid #1d3350}' +
			'#rr-patrol-menu .talk div{margin:2px 0}#rr-patrol-menu .talk b{color:#8fc2ff}' +
			'#rr-patrol-menu .mdt{margin:8px 14px;padding:8px 10px;background:#04121f;border:1px solid #1f6f9f;border-radius:6px;font:12px Consolas,monospace;color:#7fe0ff;white-space:pre-wrap}' +
			'#rr-patrol-menu .tells{padding:0 14px 6px;color:#ffcf6b;font-size:12px}' +
			'#rr-patrol-menu .opts{padding:8px 10px 12px;display:grid;grid-template-columns:1fr 1fr;gap:6px}' +
			'#rr-patrol-menu button{background:#18324f;color:#e8f1fb;border:1px solid #2f5682;border-radius:6px;padding:9px 8px;text-align:left;font:13px Arial,sans-serif;cursor:pointer}' +
			'#rr-patrol-menu button:hover{background:#21436a}#rr-patrol-menu button.off{opacity:.5}#rr-patrol-menu button span{color:#8fc2ff;margin-right:6px}' +
			'#rr-patrol-offer{position:fixed;right:14px;top:120px;z-index:10002;display:none;width:260px;padding:10px 12px;background:rgba(40,8,8,.92);border:1px solid #a33;border-radius:8px;color:#fff;font:13px Arial,sans-serif}' +
			'#rr-patrol-offer b{color:#ff8a8a}#rr-patrol-offer button{margin-top:6px;margin-right:6px;background:#7a1c1c;color:#fff;border:1px solid #c44;border-radius:5px;padding:5px 9px}' +
			'#rr-patrol-touch{position:fixed;right:18px;bottom:190px;z-index:10001;display:none;width:54px;height:54px;border-radius:50%;background:rgba(18,37,61,.85);border:2px solid #8fc2ff;color:#fff;font:bold 20px Arial;touch-action:none}' +
			'@media (max-width:520px){#rr-patrol-menu .opts{grid-template-columns:1fr}}' +
			'</style><div id="rr-patrol-menu"></div><div id="rr-patrol-offer"></div><button id="rr-patrol-touch">Y</button>';
		document.body.appendChild(r);
		this.root = r;
		this.menuEl = r.querySelector('#rr-patrol-menu') as HTMLElement;
		this.offerEl = r.querySelector('#rr-patrol-offer') as HTMLElement;
		this.touchBtn = r.querySelector('#rr-patrol-touch') as HTMLElement;
		this.menuEl.addEventListener('click', (e: any) =>
		{
			const b = e.target && e.target.closest ? e.target.closest('button[data-i]') : null;
			if (b) { e.preventDefault(); this.choose(parseInt(b.getAttribute('data-i'), 10)); }
			else if (e.target && e.target.getAttribute && e.target.getAttribute('data-close')) this.closeMenu();
		});
		this.offerEl.addEventListener('click', (e: any) =>
		{
			const a = e.target && e.target.getAttribute ? e.target.getAttribute('data-a') : null;
			if (a === 'accept') this.acceptOffer(); else if (a === 'decline') this.clearOffer();
		});
		const down = (e: any) => { e.preventDefault(); if (this.paused() || !this.context) return; this.yDown = true; if (!this.context.hold) this.context.run(); };
		const up = (e: any) => { e.preventDefault(); this.yDown = false; this.holdT = 0; };
		this.touchBtn.addEventListener('pointerdown', down);
		this.touchBtn.addEventListener('pointerup', up);
		this.touchBtn.addEventListener('pointercancel', up);
		return true;
	}

	private showTouch(on: boolean): void
	{
		const touch = typeof window !== 'undefined' && (('ontouchstart' in window) || ((navigator as any) && (navigator as any).maxTouchPoints > 0));
		if (!touch) return;
		if (on && !this.ensureDom()) return;
		if (!this.touchBtn) return;
		const want = on && !!this.context && !this.menuOpen ? 'block' : 'none';
		if (this.touchBtn.style.display !== want) this.touchBtn.style.display = want;
	}

	private showOffer(): void
	{
		if (!this.ensureDom()) return;
		const o = this.offer;
		if (!o) { this.offerEl.style.display = 'none'; return; }
		this.offerEl.innerHTML = '<b>DISPATCH &middot; P' + o.type.priority + '</b><br>' + esc(o.type.title) + (o.type.id === 'reckless' ? '' : '<br>' + esc(o.place)) + ' &middot; ' + Math.round(o.distance) + ' m' +
			'<br><button data-a="accept">Accept (O)</button><button data-a="decline">Decline</button>';
		this.offerEl.style.display = 'block';
		this.toast('Dispatch: ' + o.type.title + ', ' + Math.round(o.distance) + ' m. Press O to respond.', 3500);
	}

	public openMenu(): void
	{
		if (!this.subject() || this.paused()) return;
		this.menuOpen = true;
		this.menuMode = 'main';
		if (typeof this.world.realismSetUIBlocking === 'function') this.world.realismSetUIBlocking('patrol', true);
		if (!this.ensureDom()) { this.menuItems = this.items(this.subject()); return; }
		if (this.world.realismUI && typeof this.world.realismUI.exitLock === 'function') { try { this.world.realismUI.exitLock(); } catch (e) { /* ignore */ } }
		this.renderMenu();
		this.menuEl.style.display = 'block';
	}

	public closeMenu(): void
	{
		if (!this.menuOpen) return;
		this.menuOpen = false;
		this.menuMode = 'main';
		this.mdtLines = [];
		if (this.menuEl) this.menuEl.style.display = 'none';
		if (typeof this.world.realismSetUIBlocking === 'function') this.world.realismSetUIBlocking('patrol', false);
	}

	private choose(i: number): void
	{
		const it = this.menuItems[i];
		if (!it || !this.menuOpen) return;
		it.fn();
	}

	private renderMenu(): void
	{
		const s = this.subject();
		if (!s) { this.closeMenu(); return; }
		this.menuItems = this.items(s);
		if (!this.menuEl) return;
		const st = this.stop && this.stop.subject === s;
		const title = (this.custodyRec && this.custodyRec.subject === s ? 'IN CUSTODY' : st ? 'TRAFFIC STOP' : 'FIELD INTERVIEW') + ' &middot; ' + esc(s.known.docs ? s.profile.name : 'Unidentified') + (st ? ' &middot; ' + esc(s.profile.plate) : '');
		let h = '<div class="h"><span>' + title + '</span><span data-close="1" style="cursor:pointer">&#x2715;</span></div>';
		h += '<div class="talk">' + s.talk.map((t) => '<div><b>' + esc(t.who) + ':</b> ' + esc(t.text) + '</div>').join('') + '</div>';
		if (this.mdtLines.length) h += '<div class="mdt">' + (this.mdtBusy > 0 ? 'MDT &middot; querying county records...' : this.mdtLines.map(esc).join('\n')) + '</div>';
		if (s.tells.length) h += '<div class="tells">Noticed: ' + s.tells.map(esc).join(' ') + '</div>';
		h += '<div class="opts">' + this.menuItems.map((it, i) => '<button data-i="' + i + '"' + (it.off ? ' class="off"' : '') + '><span>' + (i + 1) + '</span>' + esc(it.label) + '</button>').join('') + '</div>';
		this.menuEl.innerHTML = h;
		const talk = this.menuEl.querySelector('.talk') as HTMLElement;
		if (talk) talk.scrollTop = talk.scrollHeight;
	}

	// ======================================================================= test hooks

	/** Headless tests: replace the random source. */
	public setRandom(r: Rnd): void { this.rnd = r; }
	public menuLabels(): string[] { const s = this.subject(); return s ? this.items(s).map((i) => i.label) : []; }
	public pick(i: number): void { const s = this.subject(); if (!s) return; this.menuItems = this.items(s); this.menuOpen = true; this.choose(i); }
	public contextNow(): Ctx { this.context = this.computeContext(); return this.context; }
}
