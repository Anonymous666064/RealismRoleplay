/*
 * RealismCivilPeople.ts
 * ---------------------
 * Developer C: a few hand-driven people (friends you pick up, rideshare riders, the taxi driver).
 * They reuse the NPC system's loaded male / female GLB variants (world.realismNPCs.modelVariants,
 * same scale / seated scale / pose clips as the pedestrians) and paint clothes into vertex colours
 * exactly like the pedestrians. When the GLBs are not ready a simple box person stands in.
 * At most a handful exist at once; each costs one skinned mesh + mixer, updated only while visible.
 *
 * States: stand (idle), walk (towards a point, then a callback), follow (a target object), seated
 * (parented to a vehicle seat's seatPointObject, sit clip, seated scale).
 */

import * as THREE from 'three';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { RealismCtx } from './RealismContext';
import { npcHash01 as hash01 } from './RealismCivilCommon';

const SKIN = [[0.96, 0.8, 0.66], [0.87, 0.67, 0.5], [0.72, 0.52, 0.36], [0.55, 0.38, 0.26], [0.4, 0.27, 0.18], [0.98, 0.86, 0.74]];
const SHIRT = [[0.85, 0.15, 0.15], [0.15, 0.3, 0.75], [0.95, 0.95, 0.95], [0.12, 0.12, 0.13], [0.2, 0.55, 0.3], [0.95, 0.75, 0.2], [0.55, 0.3, 0.6], [0.5, 0.5, 0.52], [0.9, 0.45, 0.6], [0.3, 0.6, 0.8]];
const PANTS = [[0.2, 0.25, 0.4], [0.12, 0.12, 0.13], [0.45, 0.42, 0.35], [0.3, 0.32, 0.36], [0.55, 0.45, 0.3], [0.25, 0.3, 0.5]];

export class CivilPerson
{
	public root = new THREE.Group();
	public state = 'stand';            // stand | walk | follow | seated | gone
	public look: number;
	public variantKey = 'male';
	public seat: any = null;            // VehicleSeat while seated
	private ctx: RealismCtx;
	private visual = new THREE.Group();
	private mixer: any = null;
	private acts: { [k: string]: any } = {};
	private w = { walk: 0, idle: 1, sit: 0 };
	private scale = 1;
	private seatedScale = 0.72;
	private minY = 0;
	private hipY = 0.9;                  // bind-pose hip height (model units, above minY)
	private target: { x: number; z: number; cb: () => void; speed: number } = null;
	private followObj: any = null;
	private legs: THREE.Object3D[] = [];
	private t = 0;
	private animAcc = 0;

	constructor(ctx: RealismCtx, look: number, gender?: string)
	{
		this.ctx = ctx;
		this.look = look;
		this.root.name = 'civilPerson';
		this.root.add(this.visual);
		this.build(gender);
		ctx.world.graphicsWorld.add(this.root);
	}

	private build(gender?: string): void
	{
		const npcs: any = (this.ctx.world as any).realismNPCs;
		const vars: any[] = npcs && npcs.modelVariants ? npcs.modelVariants : [];
		let v: any = null;
		if (vars.length)
		{
			if (gender) for (let i = 0; i < vars.length; i++) if (String(vars[i].key).toLowerCase().indexOf(gender === 'female' ? 'female' : 'male') === 0) { v = vars[i]; break; }
			if (!v) v = vars[Math.floor(hash01(this.look + 97.31) * vars.length) % vars.length];
		}
		const cast = !!(this.ctx.preset && (this.ctx.preset as any).shadows);
		if (v)
		{
			try
			{
				const model = SkeletonUtils.clone(v.gltf.scene) as any;
				let geom: any = null, skinned: any = null;
				model.traverse((n: any) =>
				{
					if (!n.isMesh) return;
					n.geometry = n.geometry.clone();
					if (!geom) { geom = n.geometry; skinned = n; }
					n.material = v.material.clone();
					n.castShadow = cast; n.receiveShadow = true; n.frustumCulled = false;
				});
				this.visual.add(model);
				this.mixer = new THREE.AnimationMixer(model);
				const c = v.clips || {};
				const mk = (k: string, clip: any) => { if (!clip) return; const a = this.mixer.clipAction(clip); a.play(); a.setEffectiveWeight(0); this.acts[k] = a; };
				mk('walk', c.walk); mk('idle', c.idle || c.walk); mk('sit', c.sit || c.idle);
				this.scale = (v.baseScale || 1) * (v.scale || 1);
				this.seatedScale = v.seatedScale || 0.72;
				this.minY = v.minY || 0;
				this.variantKey = String(v.key || 'male');
				this.dress(geom, skinned);
				this.hipY = this.findHip(skinned);
			}
			catch (e) { console.warn('[Realism] civil person model failed', e); this.standIn(); }
		}
		else this.standIn();
		this.applyFit();
	}

	private standIn(): void
	{
		while (this.visual.children.length) this.visual.remove(this.visual.children[0]);
		const pick = (l: number[][], k: number) => l[Math.floor(hash01(this.look * 0.37 + k * 11.3) * l.length) % l.length];
		const sh = pick(SHIRT, 2), pa = pick(PANTS, 3), sk = pick(SKIN, 1);
		const m = (c: number[]) => new THREE.MeshLambertMaterial({ color: new THREE.Color(c[0], c[1], c[2]) });
		const g = new THREE.Group();
		const torso = new THREE.Mesh(new THREE.BoxBufferGeometry(0.44, 0.62, 0.24), m(sh)); torso.position.y = 1.12; g.add(torso);
		const head = new THREE.Mesh(new THREE.BoxBufferGeometry(0.24, 0.26, 0.24), m(sk)); head.position.y = 1.58; g.add(head);
		for (let s = -1; s <= 1; s += 2)
		{
			const pivot = new THREE.Group(); pivot.position.set(0.11 * s, 0.82, 0);
			const leg = new THREE.Mesh(new THREE.BoxBufferGeometry(0.17, 0.8, 0.19), m(pa)); leg.position.y = -0.4;
			pivot.add(leg); g.add(pivot); this.legs.push(pivot);
		}
		this.visual.add(g);
		this.scale = 1; this.minY = 0; this.hipY = 0.82; this.seatedScale = 1;
	}

	/** Same bone-based clothes as the pedestrians (RealismNPCs dress()). */
	private dress(geom: any, skinned: any): void
	{
		if (!geom) return;
		const pick = (l: number[][], k: number) => l[Math.floor(hash01(this.look * 0.37 + k * 11.3) * l.length) % l.length];
		const skin = pick(SKIN, 1), shirt = pick(SHIRT, 2), pants = pick(PANTS, 3), shoes = [0.16, 0.14, 0.13];
		const sleeves = hash01(this.look + 5.5) < 0.5;
		const pos = geom.getAttribute('position'), si = geom.getAttribute('skinIndex'), sw = geom.getAttribute('skinWeight');
		if (!pos) return;
		const n = pos.count;
		let col = geom.getAttribute('color');
		if (!col) { col = new THREE.BufferAttribute(new Float32Array(n * 3), 3); geom.setAttribute('color', col); }
		const bones = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
		const arr = col.array;
		for (let i = 0; i < n; i++)
		{
			let bi = 0, bw = -1;
			for (let k = 0; k < 4; k++) { const wv = sw ? sw.array[i * sw.itemSize + k] : 0; if (wv > bw) { bw = wv; bi = si ? si.array[i * si.itemSize + k] : 0; } }
			const name: string = bones[bi] ? String(bones[bi].name).toLowerCase() : '';
			let c = shirt;
			if (name.indexOf('head') >= 0 || name.indexOf('neck') >= 0 || name.indexOf('hand') >= 0 || (!sleeves && name.indexOf('forearm') >= 0)) c = [1, 1, 1];
			else if (name.indexOf('foot') >= 0 || name.indexOf('toe') >= 0) c = shoes;
			else if (name.indexOf('leg') >= 0 || name.indexOf('hips') >= 0) c = pants;
			arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2];
		}
		col.needsUpdate = true;
		void skin;
	}

	private findHip(skinned: any): number
	{
		try
		{
			const bones: any[] = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
			for (let i = 0; i < bones.length; i++)
			{
				const nm = String(bones[i].name).toLowerCase();
				if (nm.indexOf('hips') >= 0 || nm.indexOf('pelvis') >= 0 || nm === 'body_lower')
				{
					const p = new THREE.Vector3();
					this.visual.updateMatrixWorld(true);
					bones[i].getWorldPosition(p);
					this.visual.worldToLocal(p);
					return Math.max(0.3, p.y - this.minY);
				}
			}
		}
		catch (e) { /* ignore */ }
		return 0.9 / Math.max(0.01, this.scale);
	}

	private applyFit(): void
	{
		const sitting = this.state === 'seated';
		const s = this.scale * (sitting ? this.seatedScale : 1);
		this.visual.scale.set(s, s, s);
		this.visual.position.set(0, sitting ? -(this.hipY) * s : -this.minY * s, 0);
	}

	// ------------------------------------------------------------------ control

	public place(x: number, y: number, z: number, heading?: number): void
	{
		this.leaveSeat();
		this.root.position.set(x, y, z);
		if (typeof heading === 'number') this.root.rotation.set(0, heading, 0);
		this.state = 'stand'; this.target = null; this.followObj = null;
		this.applyFit();
	}

	public walkTo(x: number, z: number, cb?: () => void, speed: number = 1.5): void
	{
		if (this.state === 'seated') this.leaveSeat();
		this.target = { x: x, z: z, cb: cb || null, speed: speed };
		this.followObj = null;
		this.state = 'walk';
		this.applyFit();
	}

	public follow(obj: any): void
	{
		if (this.state === 'seated') this.leaveSeat();
		this.followObj = obj; this.target = null; this.state = 'follow';
		this.applyFit();
	}

	public stand(): void { this.target = null; this.followObj = null; if (this.state !== 'seated') this.state = 'stand'; }

	/** Sits in a vehicle seat (parented to its seat point). Returns false when the seat has no point. */
	public sitIn(seat: any): boolean
	{
		const sp = seat && seat.seatPointObject;
		if (!sp) return false;
		this.target = null; this.followObj = null;
		if (this.root.parent) this.root.parent.remove(this.root);
		sp.add(this.root);
		this.root.position.set(0, 0, 0);
		this.root.rotation.set(0, 0, 0);
		// undo the seat point's world scale so the person keeps its size
		try
		{
			sp.updateMatrixWorld(true);
			const ws = new THREE.Vector3(); sp.getWorldScale(ws);
			this.root.scale.set(1 / (ws.x || 1), 1 / (ws.y || 1), 1 / (ws.z || 1));
		}
		catch (e) { /* ignore */ }
		this.seat = seat;
		if (takenSeats.indexOf(seat) < 0) takenSeats.push(seat);
		this.state = 'seated';
		this.root.visible = true;
		this.applyFit();
		return true;
	}

	/** Gets out of the seat, standing beside the vehicle (left of the seat). */
	public leaveSeat(): void
	{
		if (this.state !== 'seated' && !this.seat) return;
		const p = new THREE.Vector3(), q = new THREE.Quaternion();
		try { this.root.getWorldPosition(p); this.root.getWorldQuaternion(q); } catch (e) { /* ignore */ }
		const side = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
		const exitSide = this.seat && this.seat.seatPointObject && this.seat.seatPointObject.position && this.seat.seatPointObject.position.x < 0 ? -1 : 1;
		if (this.root.parent) this.root.parent.remove(this.root);
		this.ctx.world.graphicsWorld.add(this.root);
		this.root.scale.set(1, 1, 1);
		const x = p.x + side.x * 1.4 * exitSide, z = p.z + side.z * 1.4 * exitSide;
		let y = p.y;
		try { y = this.ctx.data.heightAt(x, z); if (!(y > -1e5) || Math.abs(y - p.y) > 3) y = p.y - 0.4; } catch (e) { y = p.y - 0.4; }
		this.root.position.set(x, y, z);
		const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
		this.root.rotation.set(0, e.y, 0);
		const ti = takenSeats.indexOf(this.seat);
		if (ti >= 0) takenSeats.splice(ti, 1);
		this.seat = null;
		this.state = 'stand';
		this.applyFit();
	}

	public dispose(): void
	{
		if (this.seat) { const ti = takenSeats.indexOf(this.seat); if (ti >= 0) takenSeats.splice(ti, 1); this.seat = null; }
		this.state = 'gone';
		if (this.root.parent) this.root.parent.remove(this.root);
		try
		{
			this.root.traverse((o: any) => { if (o.isMesh) { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); } });
			if (this.mixer) this.mixer.stopAllAction();
		}
		catch (e) { /* ignore */ }
	}

	public worldPos(out: THREE.Vector3): THREE.Vector3 { this.root.getWorldPosition(out); return out; }

	// ------------------------------------------------------------------ per frame

	public update(dt: number, camPos?: THREE.Vector3): void
	{
		if (this.state === 'gone') return;
		this.t += dt;
		let moving = false;
		const p = this.root.position;
		let tx = 0, tz = 0, speed = 1.5, has = false;
		if (this.state === 'walk' && this.target) { tx = this.target.x; tz = this.target.z; speed = this.target.speed; has = true; }
		else if (this.state === 'follow' && this.followObj && this.followObj.position)
		{
			const fp = this.followObj.position;
			const d = Math.sqrt((fp.x - p.x) * (fp.x - p.x) + (fp.z - p.z) * (fp.z - p.z));
			if (d > 2.2) { tx = fp.x; tz = fp.z; speed = d > 7 ? 4.2 : 1.6; has = true; }
			if (d > 60) { this.place(fp.x - 1.5, fp.y, fp.z - 1.5); has = false; }
		}
		if (has)
		{
			const dx = tx - p.x, dz = tz - p.z;
			const d = Math.sqrt(dx * dx + dz * dz);
			const stopAt = this.state === 'follow' ? 1.8 : 0.25;
			if (d > stopAt)
			{
				const st = Math.min(d - stopAt * 0.5, speed * dt);
				p.x += dx / d * st; p.z += dz / d * st;
				try { const y = this.ctx.data.heightAt(p.x, p.z); if (y > -1e5 && Math.abs(y - p.y) < 1.5) p.y += (y - p.y) * Math.min(1, dt * 8); } catch (e) { /* ignore */ }
				const h = Math.atan2(dx, dz);
				let dh = h - this.root.rotation.y;
				while (dh > Math.PI) dh -= Math.PI * 2;
				while (dh < -Math.PI) dh += Math.PI * 2;
				this.root.rotation.y += dh * Math.min(1, dt * 8);
				moving = true;
			}
			else if (this.state === 'walk')
			{
				const cb = this.target.cb;
				this.target = null; this.state = 'stand';
				if (cb) { try { cb(); } catch (e) { /* ignore */ } }
			}
		}
		// animation weights (fade)
		const want = this.state === 'seated' ? { walk: 0, idle: 0, sit: 1 } : moving ? { walk: 1, idle: 0, sit: 0 } : { walk: 0, idle: 1, sit: 0 };
		const f = Math.min(1, dt * 6);
		this.w.walk += (want.walk - this.w.walk) * f; this.w.idle += (want.idle - this.w.idle) * f; this.w.sit += (want.sit - this.w.sit) * f;
		if (this.mixer)
		{
			// far away or hidden: animate at a low rate (cheap)
			let far = false;
			if (camPos) { const wp = this.root.getWorldPosition(TMP); far = wp.distanceToSquared(camPos) > 60 * 60; }
			this.animAcc += dt;
			if (far && this.animAcc < 0.25) return;
			const step = this.animAcc; this.animAcc = 0;
			if (this.acts.walk) this.acts.walk.setEffectiveWeight(this.w.walk);
			if (this.acts.idle) this.acts.idle.setEffectiveWeight(this.w.idle);
			if (this.acts.sit) this.acts.sit.setEffectiveWeight(this.w.sit);
			this.mixer.update(step * (moving && speed > 3 ? 1.6 : 1));
		}
		else if (this.legs.length)
		{
			const a = moving ? Math.sin(this.t * 8) * 0.5 : 0;
			this.legs[0].rotation.x = a; this.legs[1].rotation.x = -a;
		}
	}
}

const TMP = new THREE.Vector3();

/** Vehicle seats CivilPeople sit in (Sketchbook's own occupiedBy is left alone). */
export const takenSeats: any[] = [];

/** A free passenger seat of a vehicle (not the driver's, not taken by a character or a CivilPerson). */
export function freePassengerSeat(car: any, taken?: any[]): any
{
	const seats: any[] = car && car.seats ? car.seats : [];
	let best: any = null;
	for (let i = 0; i < seats.length; i++)
	{
		const s = seats[i];
		if (!s || s.occupiedBy || !s.seatPointObject) continue;
		if (s.type === 'driver' || (car.controllingCharacter && car.controllingCharacter.occupyingSeat === s)) continue;
		if ((taken || takenSeats).indexOf(s) >= 0) continue;
		// prefer the front passenger seat (the one connected to the driver seat)
		if (!best) best = s;
		if (s.connectedSeats && s.connectedSeats.some((c: any) => c && c.type === 'driver')) { best = s; break; }
	}
	return best;
}

/** The driver seat of a vehicle. */
export function driverSeat(car: any): any
{
	const seats: any[] = car && car.seats ? car.seats : [];
	for (let i = 0; i < seats.length; i++) if (seats[i] && seats[i].type === 'driver') return seats[i];
	return seats[0] || null;
}
