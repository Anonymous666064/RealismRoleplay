/*
 * RealismRideshare.ts
 * -------------------
 * Developer C: "Verano Rides" (Uber-style) for San Verano County. Two phone apps:
 *
 *  Rides Driver (driver app)
 *   - Go online. While you drive any car, ride requests come in (NPC riders; online players too).
 *     Each one shows the pickup, the destination, the distance and the estimated fare. Accept within 20 s.
 *   - The rider waits at the pickup (map marker + GPS). Stop next to them (< 10 m, slow) and they walk
 *     over and sit in a free passenger seat. Drive to the destination (marker + GPS), stop within 18 m.
 *   - Pay = (base + per-km x distance) x rating factor, + a tip at 5 stars. Rating 1..5 from how long it took
 *     against a fair time, hard hits (sudden speed loss) and top speed. Paid into the bank (economy.earn).
 *   - Player riders (multiplayer): their request arrives tagged as a player; accepting tells them you are
 *     coming; "Complete ride" in the app asks them for the fare, which they pay from their own economy.
 *
 *  Rides (customer app)
 *   - Pick a destination: your GPS waypoint, your home or a nearby place; see the fare.
 *   - Request: online player drivers get the request first (multiplayer), an NPC driver is assigned after
 *     a few seconds. The cab appears on a road near you (findRoadSpot) when its ETA runs out, marked on
 *     the map. Walk up and press [E] "Ride to ...": you pay (card, else cash), the screen fades and you
 *     arrive at the destination next to the cab (simplified NPC driver: the ride is skipped, not driven).
 *     The cab drives off (is removed) a few seconds later.
 *
 * Cabs are spawned through RealismJobsLegal's work-vehicle spawner (shared car model, never claimable).
 * Without it the NPC cab is skipped and the ride starts from where you stand.
 *
 * localStorage 'realism.rideshare.v1' = { v: 1, driver: { rides, earned, ratingSum, ratingN, online }, customer: { rides, spent } }
 * API: (world as any).realismRideshare = { goOnline(on), online(), requestRide(dest{x,z,label}), cancel(), state, fare(distM),
 *       driverRating() }
 */

import * as THREE from 'three';
import { IUpdatable } from '../interfaces/IUpdatable';
import { RealismCtx } from './RealismContext';
import {
	EKey, cfgSection, lsGet, lsSet, esc, money, civilFx, rrToast, playerChar, playerPos, playerDrives, vehicleSpeed,
	inputBlocked, registerPhoneApp, bindClicks, refreshPhoneApp, addMarker, removeMarker, setWaypoint, clearWaypoint,
} from './RealismCivilCommon';
import { CivilPerson, freePassengerSeat, driverSeat } from './RealismCivilPeople';
import { JobPrompt } from './RealismWorkTasks';
import { findRoadSpot } from './RealismRoadSpot';
import { npcName } from './RealismFriends';

export const RIDES_KEY = 'realism.rideshare.v1';

export interface RideSettings { enabled: boolean; base: number; perKm: number; minFare: number; requestEvery: number[]; customerBase: number; customerPerKm: number; }

/** Fare for a trip of distM metres (pure). */
export function rideFare(distM: number, base: number, perKm: number, minFare: number): number
{
	return Math.max(minFare, Math.round((base + perKm * Math.max(0, distM) / 1000) * 100) / 100);
}

/** Stars 1..5 from the trip (pure): seconds taken vs a fair time, hard hits, top speed (m/s). */
export function rideRating(seconds: number, distM: number, hits: number, topSpeed: number): number
{
	const fair = 40 + distM / 11;   // ~40 km/h through town + slack
	let s = 5;
	if (seconds > fair * 1.6) s -= 1;
	if (seconds > fair * 2.4) s -= 1;
	s -= Math.min(2, hits);
	if (topSpeed > 38) s -= 1;      // ~137 km/h
	return Math.max(1, Math.min(5, s));
}

/** Driver pay for a finished ride (pure). */
export function ridePay(fare: number, stars: number): { pay: number; tip: number }
{
	const pay = Math.round(fare * (0.6 + 0.1 * stars) * 100) / 100;   // 1 star 70 %, 5 stars 110 %
	const tip = stars >= 5 ? Math.round(fare * 0.15 * 100) / 100 : 0;
	return { pay: pay, tip: tip };
}

function dist2(a: { x: number; z: number }, b: { x: number; z: number }): number { return Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z)); }

export class RealismRideshare implements IUpdatable
{
	public updateOrder = 5.4;
	public settings: RideSettings;
	public state: any;
	/** Driver side: pending offer, active ride. */
	public offer: any = null;
	public ride: any = null;
	/** Customer side: active booking. */
	public booking: any = null;
	private ctx: RealismCtx;
	private world: any;
	private prompt: JobPrompt;
	private tmp = new THREE.Vector3();
	private acc = 0;
	private nextReq = 0;
	private lastSpeed = 0;
	private leaving: { person: CivilPerson; t: number }[] = [];
	private fadeEl: HTMLElement = null;
	private playerReqs: any[] = [];   // ride requests from online players (driver side)

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = cfgSection(ctx, 'rideshare', { enabled: true, base: 4, perKm: 9, minFare: 6, requestEvery: [20, 60], customerBase: 5, customerPerKm: 11 });
		const s = lsGet(RIDES_KEY);
		this.state = { v: 1, driver: { rides: 0, earned: 0, ratingSum: 0, ratingN: 0, online: false }, customer: { rides: 0, spent: 0 } };
		if (s && s.driver) for (const k in s.driver) if (s.driver.hasOwnProperty(k)) this.state.driver[k] = s.driver[k];
		if (s && s.customer) for (const k in s.customer) if (s.customer.hasOwnProperty(k)) this.state.customer[k] = s.customer[k];
		this.state.driver.online = false;   // always start offline
		this.prompt = new JobPrompt(this.world, 'rrRides');
		EKey.on(17, () => this.press());
		registerPhoneApp(this.world, { id: 'ridesdriver', name: 'Rides Driver', icon: '&#x1F695;', color: '#111111', render: (el) => this.renderDriver(el), tick: (el, n) => { if (n % 4 === 0) this.renderDriver(el); } });
		registerPhoneApp(this.world, { id: 'rides', name: 'Rides', icon: '&#x1F696;', color: '#222831', render: (el) => this.renderCustomer(el), tick: (el, n) => { if (n % 4 === 0 && this.booking) this.renderCustomer(el); } });
		const self = this;
		this.world.realismRideshare = {
			goOnline: (on: boolean) => self.goOnline(on),
			online: () => !!self.state.driver.online,
			requestRide: (dest: any) => self.requestRide(dest),
			cancel: () => { self.cancelBooking(); self.cancelRide(); },
			fare: (d: number) => rideFare(d, self.settings.customerBase, self.settings.customerPerKm, self.settings.minFare),
			driverRating: () => self.rating(),
			get state() { return self.state; },
			system: self,
		};
		this.hookMultiplayer();
	}

	private save(): void { lsSet(RIDES_KEY, this.state); }
	public rating(): number { const d = this.state.driver; return d.ratingN ? Math.round(d.ratingSum / d.ratingN * 100) / 100 : 5; }

	// ------------------------------------------------------------------ helpers

	private friends(): any { return this.world.realismFriendsImpl || null; }

	private spot(rMin: number, rMax: number, from?: { x: number; z: number }): any
	{
		const f = this.friends();
		if (f && typeof f.pickSpot === 'function') return f.pickSpot(rMin, rMax, from);
		const c = from || (playerPos(this.world, this.tmp) ? { x: this.tmp.x, z: this.tmp.z } : { x: 0, z: 0 });
		const a = Math.random() * Math.PI * 2, r = rMin + Math.random() * (rMax - rMin);
		const x = c.x + Math.sin(a) * r, z = c.z + Math.cos(a) * r;
		let y = 0;
		try { y = this.ctx.data.heightAt(x, z); } catch (e) { /* ignore */ }
		return { x: x, y: y, z: z, label: 'a spot nearby' };
	}

	private economy(): any { return this.world.realismEconomy || null; }

	private fadeTo(on: boolean): void
	{
		try
		{
			if (!this.fadeEl)
			{
				this.fadeEl = document.createElement('div');
				this.fadeEl.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:10040;transition:opacity .5s';
				document.body.appendChild(this.fadeEl);
			}
			this.fadeEl.style.opacity = on ? '1' : '0';
		}
		catch (e) { /* headless */ }
	}

	// ------------------------------------------------------------------ driver side

	public goOnline(on: boolean): boolean
	{
		if (this.settings.enabled === false) return false;
		this.state.driver.online = !!on;
		if (on) { this.nextReq = Date.now() + 6000; rrToast('\uD83D\uDE95 You are online. Drive around to get ride requests.', 3000); }
		else { this.offer = null; }
		this.save();
		refreshPhoneApp(this.world, 'ridesdriver');
		return true;
	}

	private makeOffer(): void
	{
		const pick = this.spot(120, 650);
		if (!pick) return;
		const dest = this.spot(500, 2400, pick);
		if (!dest) return;
		const d = dist2(pick, dest);
		const look = Math.floor(Math.random() * 99999);
		const female = Math.random() < 0.5;
		this.offer = { pick: pick, dest: dest, dist: d, fare: rideFare(d, this.settings.base, this.settings.perKm, this.settings.minFare), look: look, gender: female ? 'female' : 'male', name: npcName(look, female), until: Date.now() + 20000 };
		rrToast('\uD83D\uDE95 Ride request: ' + this.offer.name.split(' ')[0] + ', ' + (d / 1000).toFixed(1) + ' km, ' + money(this.offer.fare) + '. Open Rides Driver to accept.', 4500);
		refreshPhoneApp(this.world, 'ridesdriver');
	}

	public acceptOffer(): boolean
	{
		const o = this.offer;
		if (!o || this.ride) return false;
		this.offer = null;
		this.ride = { phase: 'pickup', o: o, person: null, car: null, seat: null, t: 0, hits: 0, top: 0, startAt: 0, bt: 0 };
		addMarker(this.world, { id: 'rr-ride-pick', x: o.pick.x, z: o.pick.z, kind: 'rideshare', label: 'Pick up ' + o.name.split(' ')[0] }, 'person', '#000000');
		setWaypoint(this.world, o.pick.x, o.pick.z, 'Pick up ' + o.name.split(' ')[0]);
		if (o.player) this.mpSend(o.player, 'ride_accept', { text: 'Your driver is on the way.' });
		refreshPhoneApp(this.world, 'ridesdriver');
		return true;
	}

	public cancelRide(): void
	{
		const r = this.ride;
		if (!r) return;
		removeMarker(this.world, 'rr-ride-pick'); removeMarker(this.world, 'rr-ride-dest');
		clearWaypoint(this.world);
		if (r.person) { if (r.person.state === 'seated') r.person.leaveSeat(); this.walkAway(r.person); }
		if (r.o.player) this.mpSend(r.o.player, 'ride_cancel', { text: 'Your driver cancelled.' });
		this.ride = null;
		refreshPhoneApp(this.world, 'ridesdriver');
	}

	private walkAway(p: CivilPerson): void
	{
		const a = Math.random() * Math.PI * 2;
		p.walkTo(p.root.position.x + Math.sin(a) * 25, p.root.position.z + Math.cos(a) * 25);
		this.leaving.push({ person: p, t: 8 });
	}

	private updateRide(dt: number): void
	{
		const r = this.ride;
		const ch = playerChar(this.world);
		if (!r || !ch || !playerPos(this.world, this.tmp)) return;
		const car = playerDrives(this.world);
		const camPos = this.world.camera ? this.world.camera.position : undefined;
		r.t += dt;
		if (r.phase === 'pickup')
		{
			const d = dist2(this.tmp, r.o.pick);
			if (r.o.player)
			{
				// player rider: they board themselves (Sketchbook passenger seat); the driver completes in the app
				if (d < 12) { r.phase = 'player'; removeMarker(this.world, 'rr-ride-pick'); clearWaypoint(this.world); this.mpSend(r.o.player, 'ride_here', { text: 'Your driver is here.' }); refreshPhoneApp(this.world, 'ridesdriver'); }
			}
			else
			{
				if (!r.person && d < 150) { r.person = new CivilPerson(this.ctx, r.o.look, r.o.gender); r.person.place(r.o.pick.x, r.o.pick.y, r.o.pick.z, 0); }
				if (r.person && d < 30) r.person.root.rotation.y = Math.atan2(this.tmp.x - r.o.pick.x, this.tmp.z - r.o.pick.z);
				if (r.person && car && d < 10 && vehicleSpeed(car) < 2)
				{
					const seat = freePassengerSeat(car);
					if (!seat) { if (!r.noSeat) { civilFx('No free seat for your rider.'); r.noSeat = true; } }
					else
					{
						r.car = car; r.seat = seat; r.phase = 'boarding'; r.bt = 0;
						const sp = new THREE.Vector3();
						try { seat.seatPointObject.getWorldPosition(sp); } catch (e) { sp.copy(car.position); }
						const side = new THREE.Vector3(sp.x - car.position.x, 0, sp.z - car.position.z);
						if (side.lengthSq() < 0.01) side.set(1, 0, 0);
						side.normalize();
						r.person.walkTo(sp.x + side.x * 1.1, sp.z + side.z * 1.1, () => this.boarded(), 2.2);
					}
				}
			}
		}
		else if (r.phase === 'boarding')
		{
			r.bt += dt;
			if (!car || car !== r.car) { r.phase = 'pickup'; r.person.walkTo(r.o.pick.x, r.o.pick.z); }
			else if (r.bt > 6 && r.person.state !== 'seated') this.boarded();
		}
		else if (r.phase === 'riding')
		{
			const inCar = ch.occupyingSeat && ch.occupyingSeat.vehicle === r.car;
			if (!inCar)
			{
				if (!r.warned) { civilFx('Get back in, your rider is waiting.', 2400); r.warned = true; }
			}
			else
			{
				const sp = vehicleSpeed(r.car);
				if (sp > r.top) r.top = sp;
				if (this.lastSpeed - sp > 9) r.hits++;   // sudden stop: crash
				this.lastSpeed = sp;
				const dd = dist2(r.car.position, r.o.dest);
				if (dd < 18 && sp < 1.5) this.finishRide();
			}
		}
		if (r.person && this.ride === r) r.person.update(dt, camPos);
	}

	private boarded(): void
	{
		const r = this.ride;
		if (!r || r.phase !== 'boarding' || !r.person) return;
		if (!r.person.sitIn(r.seat)) { r.person.root.visible = false; }
		r.phase = 'riding'; r.startAt = Date.now(); r.hits = 0; r.top = 0; this.lastSpeed = 0;
		removeMarker(this.world, 'rr-ride-pick');
		addMarker(this.world, { id: 'rr-ride-dest', x: r.o.dest.x, z: r.o.dest.z, kind: 'rideshare', label: 'Drop off: ' + r.o.dest.label }, 'flag', '#000000');
		setWaypoint(this.world, r.o.dest.x, r.o.dest.z, 'Drop off: ' + r.o.dest.label);
		civilFx('\uD83D\uDE95 ' + r.o.name.split(' ')[0] + ': "Hi! ' + r.o.dest.label + ', please."', 2600);
		refreshPhoneApp(this.world, 'ridesdriver');
	}

	private finishRide(): void
	{
		const r = this.ride;
		if (!r) return;
		const secs = (Date.now() - r.startAt) / 1000;
		const stars = rideRating(secs, r.o.dist, r.hits, r.top);
		const p = ridePay(r.o.fare, stars);
		this.pay(p.pay + p.tip, 'Rides: ' + r.o.name.split(' ')[0] + (p.tip ? ' (tip ' + money(p.tip) + ')' : ''));
		const d = this.state.driver;
		d.rides++; d.ratingSum += stars; d.ratingN++;
		this.save();
		const st = '\u2605\u2605\u2605\u2605\u2605'.slice(0, stars) + '\u2606\u2606\u2606\u2606\u2606'.slice(0, 5 - stars);
		rrToast('\uD83D\uDE95 Ride complete ' + st + ' +' + money(p.pay + p.tip), 4000);
		removeMarker(this.world, 'rr-ride-dest');
		clearWaypoint(this.world);
		if (r.person) { r.person.leaveSeat(); this.walkAway(r.person); }
		this.ride = null;
		this.nextReq = Date.now() + 15000;
		this.emit('ride_complete', { stars: stars, pay: p.pay + p.tip });
		refreshPhoneApp(this.world, 'ridesdriver');
	}

	private pay(amount: number, desc: string): void
	{
		const eco = this.economy();
		this.state.driver.earned = Math.round((this.state.driver.earned + amount) * 100) / 100;
		try { if (eco && typeof eco.earn === 'function') eco.earn(amount, desc, 'Verano Rides'); } catch (e) { /* ignore */ }
	}

	private emit(name: string, detail: any): void
	{
		try { if (typeof window !== 'undefined' && (window as any).dispatchEvent && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent('realism:' + name, { detail: detail })); } catch (e) { /* ignore */ }
	}

	// ------------------------------------------------------------------ customer side

	public destinations(): { x: number; z: number; label: string }[]
	{
		const out: any[] = [];
		const gps = this.world.realismGPS;
		try { const wp = gps ? gps.waypoint : null; if (wp && isFinite(wp.x)) out.push({ x: wp.x, z: wp.z, label: 'GPS: ' + (wp.label || 'waypoint') }); } catch (e) { /* ignore */ }
		const props = this.world.realismProperties;
		try
		{
			const own: any[] = props && typeof props.ownedList === 'function' ? props.ownedList() : [];
			for (const r of own) if (r && (r.kind === 'house' || r.kind === 'apartment') && isFinite(r.x)) { out.push({ x: r.x, z: r.z, label: 'Home (' + (r.name || r.kind) + ')' }); break; }
		}
		catch (e) { /* ignore */ }
		if (!this.places || Date.now() - this.placesAt > 60000)
		{
			this.places = [];
			for (let i = 0; i < 5; i++) { const s = this.spot(300, 2500); if (s && !this.places.some((q: any) => q.label === s.label)) this.places.push(s); }
			this.placesAt = Date.now();
		}
		return out.concat(this.places);
	}
	private places: any[] = null;
	private placesAt = 0;

	public requestRide(dest: { x: number; z: number; label: string }): { ok: boolean; message: string }
	{
		if (this.settings.enabled === false) return { ok: false, message: 'Rides are turned off.' };
		if (this.booking) return { ok: false, message: 'You already have a ride booked.' };
		const ch = playerChar(this.world);
		if (!ch || !playerPos(this.world, this.tmp)) return { ok: false, message: 'Can\'t find you.' };
		if (ch.occupyingSeat) return { ok: false, message: 'Get out of the car first.' };
		const d = dist2(this.tmp, dest);
		if (d < 80) return { ok: false, message: 'That\'s right here, walk!' };
		const fare = rideFare(d, this.settings.customerBase, this.settings.customerPerKm, this.settings.minFare);
		const eco = this.economy();
		if (eco && typeof eco.canAfford === 'function' && !eco.canAfford(fare, 'card') && !eco.canAfford(fare, 'cash')) return { ok: false, message: 'Not enough money for ' + money(fare) + '.' };
		const look = Math.floor(Math.random() * 99999), female = Math.random() < 0.4;
		this.booking = { phase: 'search', dest: dest, fare: fare, dist: d, at: Date.now(), eta: 0, driver: npcName(look, female), look: look, gender: female ? 'female' : 'male', car: null, person: null, player: null, from: { x: this.tmp.x, z: this.tmp.z } };
		this.mpSend('*', 'ride_request', { text: 'Ride to ' + dest.label, x: this.tmp.x, z: this.tmp.z, data: { dx: Math.round(dest.x), dz: Math.round(dest.z), dl: String(dest.label).slice(0, 40), fare: fare } });
		refreshPhoneApp(this.world, 'rides');
		return { ok: true, message: 'Finding you a driver...' };
	}

	public cancelBooking(): void
	{
		const b = this.booking;
		if (!b) return;
		if (b.player) this.mpSend(b.player, 'ride_cancel', { text: 'Rider cancelled.' });
		this.dropCab(b, 0);
		this.booking = null;
		this.prompt.set(null);
		refreshPhoneApp(this.world, 'rides');
	}

	private dropCab(b: any, delay: number): void
	{
		removeMarker(this.world, 'rr-cab');
		const car = b.car, person = b.person;
		b.car = null; b.person = null;
		const go = () =>
		{
			if (person) person.dispose();
			if (car) { try { this.world.remove(car); } catch (e) { /* ignore */ } }
		};
		if (delay > 0) setTimeout(go, delay); else go();
	}

	private updateBooking(dt: number): void
	{
		const b = this.booking;
		if (!b) return;
		const now = Date.now();
		if (b.phase === 'search' && now - b.at > 5000 && !b.player)
		{
			b.phase = 'coming'; b.eta = now + (8 + Math.random() * 12) * 1000;
			rrToast('\uD83D\uDE96 ' + b.driver.split(' ')[0] + ' is on the way (' + Math.round((b.eta - now) / 1000) + ' s).', 3200);
			refreshPhoneApp(this.world, 'rides');
		}
		else if (b.phase === 'coming' && now >= b.eta) this.arriveCab(b);
		else if (b.phase === 'waiting' && b.person) b.person.update(dt, this.world.camera ? this.world.camera.position : undefined);
	}

	private arriveCab(b: any): void
	{
		b.phase = 'spawning';
		const legal: any = this.world.realismJobsLegal;
		const done = (car: any) =>
		{
			if (this.booking !== b) { if (car) { try { this.world.remove(car); } catch (e) { /* ignore */ } } return; }
			b.car = car;
			b.phase = 'waiting';
			if (car)
			{
				car.realismRideCab = true;
				const ds = driverSeat(car);
				if (ds) { b.person = new CivilPerson(this.ctx, b.look, b.gender); if (!b.person.sitIn(ds)) { b.person.dispose(); b.person = null; } }
				addMarker(this.world, { id: 'rr-cab', x: car.position.x, z: car.position.z, kind: 'rideshare', label: 'Your ride' }, 'car', '#f2c230');
				rrToast('\uD83D\uDE96 Your ride is here. Walk up and press E.', 3500);
			}
			else rrToast('\uD83D\uDE96 Your driver is here. Press E to ride.', 3500);
			refreshPhoneApp(this.world, 'rides');
		};
		let spot: any = null;
		try { if (playerPos(this.world, this.tmp)) spot = findRoadSpot(this.ctx, this.tmp.clone(), { clearance: 3, radius: 45, player: this.tmp.clone() }); } catch (e) { spot = null; }
		if (!spot || !legal || typeof legal.spawnCar !== 'function' || (typeof legal.vehicleAvailable === 'function' && !legal.vehicleAvailable())) { done(null); return; }
		try { legal.spawnCar(spot.x, spot.y + 0.6, spot.z, spot.heading, [0.08, 0.08, 0.09], [0.95, 0.75, 0.1], done); }
		catch (e) { done(null); }
	}

	/** Customer boards: pay, fade, arrive. */
	private takeRide(): void
	{
		const b = this.booking;
		if (!b || b.phase !== 'waiting') return;
		const eco = this.economy();
		let paid = !eco;
		if (eco)
		{
			paid = eco.spend(b.fare, 'Ride to ' + b.dest.label, 'Verano Rides', 'card');
			if (!paid) paid = eco.spend(b.fare, 'Ride to ' + b.dest.label, 'Verano Rides', 'cash');
		}
		if (!paid) { rrToast('Payment declined. Ride cancelled.', 3000); this.cancelBooking(); return; }
		this.state.customer.rides++;
		this.state.customer.spent = Math.round((this.state.customer.spent + b.fare) * 100) / 100;
		this.save();
		b.phase = 'riding';
		this.prompt.set(null);
		const w = this.world;
		if (typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking('rides', true);
		this.fadeTo(true);
		setTimeout(() =>
		{
			let ok = false;
			try
			{
				const target = new THREE.Vector3(b.dest.x, 0, b.dest.z);
				let rs: any = null;
				try { rs = findRoadSpot(this.ctx, target, { clearance: 3, radius: 60 }); } catch (e) { rs = null; }
				const x = rs ? rs.x : b.dest.x, z = rs ? rs.z : b.dest.z;
				let y = rs ? rs.y : 0;
				if (!rs) { try { y = this.ctx.data.heightAt(x, z); } catch (e) { /* ignore */ } }
				const heading = rs ? rs.heading : 0;
				// the cab arrives too (when there is one), the player steps out on the curb side
				if (b.car && b.car.collision)
				{
					const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
					const c: any = b.car.collision;
					c.position.set(x, y + 1.0, z); c.quaternion.set(q.x, q.y, q.z, q.w);
					if (c.velocity) c.velocity.set(0, 0, 0);
					if (c.angularVelocity) c.angularVelocity.set(0, 0, 0);
					if (c.previousPosition) c.previousPosition.copy(c.position);
					if (c.interpolatedPosition) c.interpolatedPosition.copy(c.position);
					if (c.interpolatedQuaternion) c.interpolatedQuaternion.copy(c.quaternion);
				}
				const ch = playerChar(w);
				const sx = x + Math.cos(heading) * 2.4, sz = z - Math.sin(heading) * 2.4;
				let sy = y;
				try { sy = this.ctx.data.heightAt(sx, sz); } catch (e) { /* ignore */ }
				if (ch)
				{
					ch.setPosition(sx, sy + 1.0, sz);
					if (typeof ch.resetVelocity === 'function') ch.resetVelocity();
					ok = true;
				}
			}
			catch (e) { console.warn('[Realism] ride arrival failed', e); }
			setTimeout(() =>
			{
				this.fadeTo(false);
				if (typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking('rides', false);
				rrToast(ok ? '\uD83D\uDE96 You arrived at ' + b.dest.label + '. Paid ' + money(b.fare) + '.' : 'Ride failed.', 3200);
				if (b.player) this.mpSend(b.player, 'ride_paid', { text: 'Paid ' + money(b.fare), data: { fare: b.fare } });
				this.dropCab(b, 9000);
				if (this.booking === b) this.booking = null;
				refreshPhoneApp(this.world, 'rides');
			}, 700);
		}, 650);
	}

	// ------------------------------------------------------------------ frame / prompt

	public update(timeStep: number, unscaled: number): void
	{
		const dt = unscaled || timeStep || 0;
		for (let i = this.leaving.length - 1; i >= 0; i--)
		{
			const l = this.leaving[i];
			l.t -= dt; l.person.update(dt);
			if (l.t <= 0) { l.person.dispose(); this.leaving.splice(i, 1); }
		}
		if (this.world.realismPaused) return;
		if (this.ride) this.updateRide(dt);
		if (this.booking) this.updateBooking(dt);
		this.acc += dt;
		if (this.acc < 0.2) return;
		this.acc = 0;
		// driver: offers
		if (this.offer && Date.now() > this.offer.until) { this.offer = null; refreshPhoneApp(this.world, 'ridesdriver'); }
		if (this.state.driver.online && !this.ride && !this.offer && Date.now() > this.nextReq)
		{
			const r = this.settings.requestEvery instanceof Array ? this.settings.requestEvery : [20, 60];
			this.nextReq = Date.now() + (r[0] + Math.random() * Math.max(0, r[1] - r[0])) * 1000;
			if (playerDrives(this.world)) this.makeOffer();
		}
		// customer: prompt at the cab
		this.updatePrompt();
	}

	private updatePrompt(): void
	{
		const b = this.booking;
		const ch = playerChar(this.world);
		if (!b || b.phase !== 'waiting' || !ch || ch.occupyingSeat || inputBlocked(this.world) || !playerPos(this.world, this.tmp)) { this.prompt.set(null); return; }
		if (b.car)
		{
			const d = dist2(this.tmp, b.car.position);
			if (d > 5) { this.prompt.set(null); return; }
		}
		this.prompt.set([{ key: 'E', label: 'Ride to ' + b.dest.label + ' (' + money(b.fare) + ')' }], { priority: 3 });
	}

	private press(): boolean
	{
		if (inputBlocked(this.world) || !this.prompt.active()) return false;
		this.takeRide();
		return true;
	}

	// ------------------------------------------------------------------ multiplayer

	private mpSend(to: string, kind: string, extra: any): boolean
	{
		const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
		if (!R || typeof R.sendSocial !== 'function') return false;
		return !!R.sendSocial(Object.assign({ to: to, kind: kind }, extra || {}));
	}

	private hookMultiplayer(): void
	{
		const tryHook = (n: number) =>
		{
			const R: any = typeof window !== 'undefined' ? (window as any).RRMP : null;
			if (R && typeof R.onSocial === 'function') { R.onSocial((pl: any) => this.onMp(pl)); return; }
			if (n < 60 && typeof setTimeout !== 'undefined') setTimeout(() => tryHook(n + 1), 2000);
		};
		tryHook(0);
	}

	/** Ride messages between players. */
	public onMp(pl: any): void
	{
		if (!pl || typeof pl.kind !== 'string' || pl.kind.indexOf('ride') !== 0) return;
		const b = this.booking, r = this.ride;
		switch (pl.kind)
		{
			case 'ride_request':
				if (!this.state.driver.online || !pl.data || !isFinite(pl.x)) return;
				this.playerReqs = this.playerReqs.filter((q) => q.from !== pl.from && Date.now() - q.at < 60000);
				this.playerReqs.push({ from: pl.from, name: pl.name, at: Date.now(), pick: { x: pl.x, z: pl.z, y: 0, label: pl.name + '\'s location' }, dest: { x: +pl.data.dx, z: +pl.data.dz, label: String(pl.data.dl || 'destination') }, fare: +pl.data.fare || this.settings.minFare });
				rrToast('\uD83C\uDFAE ' + pl.name + ' wants a ride. Open Rides Driver.', 3500);
				refreshPhoneApp(this.world, 'ridesdriver');
				break;
			case 'ride_accept':
				if (b && (b.phase === 'search' || b.phase === 'coming') && !b.player)
				{
					b.player = pl.from; b.phase = 'player'; b.driver = pl.name;
					rrToast('\uD83C\uDFAE ' + pl.name + ' is coming to pick you up. Get in their car when they arrive.', 4000);
					refreshPhoneApp(this.world, 'rides');
				}
				else this.mpSend(pl.from, 'ride_taken', { text: 'Already have a driver.' });
				break;
			case 'ride_taken': case 'ride_cancel':
				if (r && r.o.player === pl.from) { r.o.player = ''; this.ride = null; removeMarker(this.world, 'rr-ride-pick'); clearWaypoint(this.world); rrToast('Ride cancelled by ' + pl.name + '.'); }
				if (b && b.player === pl.from) { b.player = null; b.phase = 'search'; b.at = Date.now(); rrToast('Driver cancelled, finding another...'); }
				this.playerReqs = this.playerReqs.filter((q) => q.from !== pl.from);
				refreshPhoneApp(this.world, 'ridesdriver'); refreshPhoneApp(this.world, 'rides');
				break;
			case 'ride_here':
				if (b && b.player === pl.from) rrToast('\uD83C\uDFAE ' + pl.name + ' is here.');
				break;
			case 'ride_bill':
				if (b && b.player === pl.from)
				{
					const eco = this.economy();
					const fare = Math.min(b.fare * 1.5, Math.max(0, +(pl.data && pl.data.fare) || b.fare));
					let ok = !eco;
					if (eco) ok = eco.spend(fare, 'Ride with ' + pl.name, 'Verano Rides', 'card') || eco.spend(fare, 'Ride with ' + pl.name, 'Verano Rides', 'cash');
					this.mpSend(pl.from, ok ? 'ride_paid' : 'ride_unpaid', { data: { fare: ok ? fare : 0 } });
					if (ok) { this.state.customer.rides++; this.state.customer.spent += fare; this.save(); }
					rrToast(ok ? 'Paid ' + money(fare) + ' to ' + pl.name + '.' : 'Could not pay ' + pl.name + '.', 3200);
					this.booking = null;
					refreshPhoneApp(this.world, 'rides');
				}
				break;
			case 'ride_paid':
				if (r && r.o.player === pl.from)
				{
					const fare = Math.max(0, Math.min(r.o.fare * 1.5, +(pl.data && pl.data.fare) || 0));
					this.pay(fare, 'Rides: ' + pl.name);
					this.state.driver.rides++; this.save();
					rrToast('\uD83D\uDE95 ' + pl.name + ' paid ' + money(fare) + '.', 3200);
					this.ride = null;
					refreshPhoneApp(this.world, 'ridesdriver');
				}
				break;
			case 'ride_unpaid':
				if (r && r.o.player === pl.from) { rrToast(pl.name + ' could not pay.'); this.ride = null; refreshPhoneApp(this.world, 'ridesdriver'); }
				break;
		}
	}

	// ------------------------------------------------------------------ phone apps

	private renderDriver(el: HTMLElement): void
	{
		const d = this.state.driver;
		let h = '<div class="rr-pa"><div class="rr-pa-row"><b>Verano Rides Driver</b><small class="rr-dim">&#x2605; ' + this.rating().toFixed(2) + ' &middot; ' + d.rides + ' rides</small></div>' +
			'<div class="rr-pa-row"><span>Earned</span><b>' + money(d.earned) + '</b></div>' +
			'<div class="rr-pa-btns"><button class="rr-pa-btn ' + (d.online ? 'rr-bad' : 'rr-go') + '" data-c="online">' + (d.online ? 'Go offline' : 'Go online') + '</button></div>';
		const r = this.ride;
		if (r)
		{
			const ph = r.phase === 'pickup' ? 'Pick up ' + esc(r.o.name) + ' at ' + esc(r.o.pick.label) : r.phase === 'boarding' ? esc(r.o.name.split(' ')[0]) + ' is getting in' :
				r.phase === 'player' ? esc(r.o.name) + ' should get in your car' : 'Drive to ' + esc(r.o.dest.label);
			h += '<div class="rr-confirm"><b>Current ride</b><br>' + ph + '<br><small class="rr-dim">' + (r.o.dist / 1000).toFixed(1) + ' km &middot; ' + money(r.o.fare) + '</small><div class="rr-pa-btns">' +
				(r.o.player && r.phase === 'player' ? '<button class="rr-pa-btn rr-go" data-c="bill">Complete ride</button>' : '') + '<button class="rr-pa-btn rr-bad" data-c="cancel">Cancel ride</button></div></div>';
		}
		else if (this.offer)
		{
			const o = this.offer, s = Math.max(0, Math.round((o.until - Date.now()) / 1000));
			h += '<div class="rr-confirm"><b>New request</b> (' + s + ' s)<br>' + esc(o.name) + ': ' + esc(o.pick.label) + ' &rarr; ' + esc(o.dest.label) + '<br><small class="rr-dim">' + (o.dist / 1000).toFixed(1) + ' km &middot; ' + money(o.fare) +
				'</small><div class="rr-pa-btns"><button class="rr-pa-btn rr-go" data-c="accept">Accept</button><button class="rr-pa-btn" data-c="decline">Decline</button></div></div>';
		}
		else if (d.online) h += '<div class="rr-empty">' + (playerDrives(this.world) ? 'Waiting for requests...' : 'Get in a car to receive requests.') + '</div>';
		else h += '<div class="rr-empty">Go online to drive for Verano Rides.<br>Riders pay by distance; good driving earns tips.</div>';
		const pr = this.playerReqs.filter((q) => Date.now() - q.at < 60000);
		if (d.online && pr.length && !r)
		{
			h += '<h4>Player requests</h4>';
			pr.forEach((q, i) => { h += '<div class="rr-pa-row"><span>&#x1F3AE; ' + esc(q.name) + ' &rarr; ' + esc(q.dest.label) + ' <small class="rr-dim">' + money(q.fare) + '</small></span><button class="rr-pa-btn rr-go" data-c="pacc" data-a="' + i + '">Accept</button></div>'; });
		}
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			if (act === 'online') this.goOnline(!this.state.driver.online);
			else if (act === 'accept') this.acceptOffer();
			else if (act === 'decline') { this.offer = null; }
			else if (act === 'cancel') this.cancelRide();
			else if (act === 'bill' && this.ride && this.ride.o.player) { this.mpSend(this.ride.o.player, 'ride_bill', { data: { fare: this.ride.o.fare } }); rrToast('Fare sent to ' + this.ride.o.name + '.'); }
			else if (act === 'pacc')
			{
				const q = pr[+arg];
				if (q && !this.ride)
				{
					this.offer = { pick: q.pick, dest: q.dest, dist: dist2(q.pick, q.dest), fare: q.fare, look: 0, gender: 'male', name: q.name, until: Date.now() + 20000, player: q.from };
					this.playerReqs = this.playerReqs.filter((x) => x !== q);
					this.acceptOffer();
				}
			}
			this.renderDriver(el);
		});
	}

	private renderCustomer(el: HTMLElement): void
	{
		let h = '<div class="rr-pa"><div class="rr-pa-row"><b>Verano Rides</b><small class="rr-dim">' + this.state.customer.rides + ' trips</small></div>';
		const b = this.booking;
		if (b)
		{
			const s = b.phase === 'search' ? 'Finding a driver...' : b.phase === 'coming' ? esc(b.driver) + ' arrives in ' + Math.max(0, Math.round((b.eta - Date.now()) / 1000)) + ' s' :
				b.phase === 'player' ? '&#x1F3AE; ' + esc(b.driver) + ' is coming. Get in their car.' : b.phase === 'waiting' ? 'Your ride is here. Walk up and press E.' : b.phase === 'spawning' ? 'Arriving...' : 'On the way';
			h += '<div class="rr-confirm"><b>To ' + esc(b.dest.label) + '</b><br>' + s + '<br><small class="rr-dim">' + (b.dist / 1000).toFixed(1) + ' km &middot; ' + money(b.fare) + '</small>' +
				(b.phase !== 'riding' ? '<div class="rr-pa-btns"><button class="rr-pa-btn rr-bad" data-c="cancel">Cancel</button></div>' : '') + '</div>';
		}
		else
		{
			const have = playerPos(this.world, this.tmp);
			const list = this.destinations();
			this.lastDest = list;
			h += '<h4>Where to?</h4>';
			if (!list.length) h += '<div class="rr-dim">No places found nearby.</div>';
			list.forEach((dd, i) =>
			{
				const dist = have ? dist2(this.tmp, dd) : 0;
				const fare = rideFare(dist, this.settings.customerBase, this.settings.customerPerKm, this.settings.minFare);
				h += '<button class="rr-job" data-c="go" data-a="' + i + '" style="width:100%"><span class="rr-job-ic">&#x1F4CD;</span><span>' + esc(dd.label) + '<small>' + (dist / 1000).toFixed(1) + ' km &middot; ' + money(fare) + '</small></span></button>';
			});
			h += '<div class="rr-dim" style="margin-top:6px">Tip: set a GPS waypoint on the Map to ride there.</div>';
		}
		el.innerHTML = h + '</div>';
		bindClicks(el, (act, arg) =>
		{
			if (act === 'cancel') this.cancelBooking();
			else if (act === 'go' && this.lastDest[+arg]) { const res = this.requestRide(this.lastDest[+arg]); rrToast(res.message, 2600); }
			this.renderCustomer(el);
		});
	}
	private lastDest: any[] = [];
}

export function buildRideshare(ctx: RealismCtx): RealismRideshare
{
	const w: any = ctx.world;
	if (w.realismRideshareImpl) return w.realismRideshareImpl;
	const r = new RealismRideshare(ctx);
	w.realismRideshareImpl = r;
	w.registerUpdatable(r);
	return r;
}
