/**
 * v77 Realism: thrown grenades and placed C4 charges.
 *
 * Owned by RealismWeapons (weapons of kind 'grenade' and 'c4'). Blasts go through
 * window.RealismVehicleDamage.explodeAt (fireball, boom, damage to people and vehicles, push),
 * and are sent to other players as a 'blast' shot so they take damage too.
 *
 * Cheap on purpose: at most MAX_LIVE objects, one short physics ray per moving grenade per frame,
 * shared geometry, no allocation per frame.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';

const MAX_LIVE = 8;
const GRAV = 9.81;

interface Live
{
	active: boolean;
	kind: 'grenade' | 'c4';
	mesh: THREE.Mesh;
	p: THREE.Vector3;
	v: THREE.Vector3;
	fuse: number;           // seconds left (grenade); Infinity for C4 until detonated
	resting: boolean;
	body: any;              // C4 stuck to a moving body (vehicle): follows it
	local: CANNON.Vec3;     // C4 position in that body's frame
	blast: any;             // { radius, damage, vehicleDamage, impulse }
}

export class RealismExplosives
{
	private world: any;
	private list: Live[] = [];
	private from = new CANNON.Vec3();
	private to = new CANNON.Vec3();
	private ray = new CANNON.RaycastResult();
	private tmp = new CANNON.Vec3();
	private n = new THREE.Vector3();
	private gGeom: THREE.BufferGeometry;
	private cGeom: THREE.BufferGeometry;
	private gMat: THREE.Material;
	private cMat: THREE.Material;
	private blink = 0;
	/** Called on every blast so the owner can tell other players: (x, y, z, radius, damage). */
	public onBlast: (x: number, y: number, z: number, radius: number, damage: number) => void = null;

	constructor(world: any)
	{
		this.world = world;
		this.gGeom = new THREE.SphereBufferGeometry(0.06, 6, 4);
		this.cGeom = new THREE.BoxBufferGeometry(0.16, 0.06, 0.1);
		this.gMat = new THREE.MeshLambertMaterial({ color: 0x4a5530 });
		this.cMat = new THREE.MeshLambertMaterial({ color: 0xd8ccaa, emissive: 0x000000 });
	}

	/** How many C4 charges are placed and waiting. */
	public placedC4(): number
	{
		let c = 0;
		for (const o of this.list) if (o.active && o.kind === 'c4') c++;
		return c;
	}

	/** Throws a grenade from `from` along `dir` (unit). */
	public throwGrenade(from: THREE.Vector3, dir: THREE.Vector3, opts: any): void
	{
		const o = this.take('grenade');
		if (!o) return;
		const speed = Number(opts.throwSpeed) || 15;
		o.p.copy(from);
		o.v.copy(dir).multiplyScalar(speed);
		o.v.y += Number(opts.throwLift) || 3;
		o.fuse = Math.max(0.3, Number(opts.fuse) || 3);
		o.blast = opts;
		o.mesh.position.copy(o.p);
	}

	/** Places a C4 charge. Sticks to what the ray from `eye` along `dir` hits within `reach` m, else drops at `feet`. */
	public placeC4(eye: THREE.Vector3, dir: THREE.Vector3, feet: THREE.Vector3, reach: number, opts: any): boolean
	{
		const maxPlaced = Math.max(1, Math.floor(Number(opts.maxPlaced) || 5));
		if (this.placedC4() >= maxPlaced) return false;
		const o = this.take('c4');
		if (!o) return false;
		o.blast = opts;
		o.fuse = Infinity;
		o.resting = true;
		o.v.set(0, 0, 0);
		const hit = this.cast(eye.x, eye.y, eye.z, eye.x + dir.x * reach, eye.y + dir.y * reach, eye.z + dir.z * reach);
		if (hit)
		{
			o.p.copy(this.n).multiplyScalar(0.03).add(this.hitP);
			this.stick(o, this.ray.body);
		}
		else
		{
			const g = this.cast(feet.x, feet.y + 0.5, feet.z, feet.x, feet.y - 3, feet.z);
			o.p.set(feet.x, g ? this.hitP.y + 0.03 : feet.y, feet.z);
			if (g) this.stick(o, this.ray.body);
		}
		o.mesh.position.copy(o.p);
		if (hit) o.mesh.lookAt(o.p.x + this.n.x, o.p.y + this.n.y, o.p.z + this.n.z);
		return true;
	}

	/** Sets off every placed C4 charge. Returns how many went off. */
	public detonateC4(): number
	{
		let c = 0;
		for (const o of this.list)
		{
			if (!o.active || o.kind !== 'c4') continue;
			// a short stagger so several charges don't all go off on one frame
			o.fuse = 0.05 + c * 0.12;
			c++;
		}
		return c;
	}

	public update(dt: number): void
	{
		if (dt <= 0) return;
		this.blink += dt;
		const blinkOn = (this.blink % 0.8) < 0.12;
		for (const o of this.list)
		{
			if (!o.active) continue;
			if (o.kind === 'c4')
			{
				if (o.body && o.body.position)
				{
					o.body.pointToWorldFrame(o.local, this.tmp);
					o.p.set(this.tmp.x, this.tmp.y, this.tmp.z);
					o.mesh.position.copy(o.p);
				}
				(o.mesh.material as any).emissive.setHex(blinkOn ? 0x880000 : 0x000000);
			}
			else if (!o.resting) this.move(o, dt);
			o.fuse -= dt;
			if (o.fuse <= 0) this.explode(o);
		}
	}

	public dispose(): void
	{
		const scene = this.world.graphicsWorld;
		for (const o of this.list) { if (scene) scene.remove(o.mesh); }
		this.list.length = 0;
	}

	// ------------------------------------------------------------------ internals

	private hitP = new THREE.Vector3();

	private take(kind: 'grenade' | 'c4'): Live
	{
		let o: Live = null;
		for (const x of this.list) if (!x.active) { o = x; break; }
		if (o === null && this.list.length < MAX_LIVE)
		{
			const mesh = new THREE.Mesh(this.gGeom, this.gMat);
			mesh.castShadow = false;
			o = { active: false, kind: kind, mesh: mesh, p: new THREE.Vector3(), v: new THREE.Vector3(), fuse: 0, resting: false, body: null, local: new CANNON.Vec3(), blast: null };
			this.list.push(o);
			const scene = this.world.graphicsWorld;
			if (scene) scene.add(mesh);
		}
		if (o === null) return null;
		o.active = true;
		o.kind = kind;
		o.resting = false;
		o.body = null;
		o.mesh.geometry = kind === 'c4' ? this.cGeom : this.gGeom;
		// each C4 gets its own material so its light blinks; grenades share one
		o.mesh.material = kind === 'c4' ? this.cMat.clone() : this.gMat;
		o.mesh.rotation.set(0, 0, 0);
		o.mesh.visible = true;
		return o;
	}

	private stick(o: Live, body: any): void
	{
		if (body && body.mass > 0 && body.pointToLocalFrame)
		{
			o.body = body;
			this.tmp.set(o.p.x, o.p.y, o.p.z);
			body.pointToLocalFrame(this.tmp, o.local);
		}
	}

	/** Physics ray, everything but characters (group 2). Sets hitP / n / ray.body. */
	private cast(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean
	{
		const pw: any = this.world.physicsWorld;
		if (!pw) return false;
		this.from.set(ax, ay, az);
		this.to.set(bx, by, bz);
		this.ray.reset();
		try
		{
			// tslint:disable-next-line: no-bitwise
			if (pw.raycastClosest(this.from, this.to, { collisionFilterMask: ~2, skipBackfaces: true }, this.ray) && this.ray.hasHit)
			{
				const r = this.ray;
				this.hitP.set(r.hitPointWorld.x, r.hitPointWorld.y, r.hitPointWorld.z);
				this.n.set(r.hitNormalWorld.x, r.hitNormalWorld.y, r.hitNormalWorld.z);
				if (this.n.lengthSq() < 1e-6) this.n.set(0, 1, 0);
				this.n.normalize();
				return true;
			}
		}
		catch (e) { /* never break the frame */ }
		return false;
	}

	private move(o: Live, dt: number): void
	{
		o.v.y -= GRAV * dt;
		const nx = o.p.x + o.v.x * dt, ny = o.p.y + o.v.y * dt, nz = o.p.z + o.v.z * dt;
		if (this.cast(o.p.x, o.p.y, o.p.z, nx, ny, nz))
		{
			// bounce: reflect, lose energy
			const vn = o.v.dot(this.n);
			o.v.addScaledVector(this.n, -2 * vn).multiplyScalar(0.38);
			o.p.copy(this.hitP).addScaledVector(this.n, 0.06);
			if (o.v.lengthSq() < 0.5 && this.n.y > 0.6) { o.resting = true; o.v.set(0, 0, 0); }
		}
		else o.p.set(nx, ny, nz);
		if (o.p.y < -200) { o.active = false; o.mesh.visible = false; return; }
		o.mesh.position.copy(o.p);
		o.mesh.rotation.x += o.v.length() * dt * 3;
	}

	private explode(o: Live): void
	{
		o.active = false;
		o.mesh.visible = false;
		if (o.kind === 'c4') { try { (o.mesh.material as THREE.Material).dispose(); } catch (e) { /* ignore */ } }
		const b = o.blast || {};
		const radius = Number(b.radius) || 8;
		const damage = Number(b.damage) || 150;
		try
		{
			const vd: any = typeof window !== 'undefined' ? (window as any).RealismVehicleDamage : null;
			if (vd && typeof vd.explodeAt === 'function')
			{
				vd.explodeAt(o.p.x, o.p.y, o.p.z, { radius: radius, damage: damage, vehicleDamage: Number(b.vehicleDamage) || 800, impulse: Number(b.impulse) || 10, byPlayer: true });
			}
		}
		catch (e) { console.warn('[Realism] explosion failed', e); }
		// the player killed right next to it loses a part (gore)
		try
		{
			const gore = this.world.realismGore, npcs = this.world.realismNPCs;
			const me = npcs ? npcs.player : null;
			const close = Number(b.gibRadius) || radius * 0.3;
			if (gore && typeof gore.gibCharacter === 'function' && me && me.position && me.isDead && me.position.distanceTo(o.p) <= close)
			{
				this.n.copy(me.position).sub(o.p).normalize();
				gore.gibCharacter(me, this.n, o.p);
			}
		}
		catch (e) { /* gore optional */ }
		if (this.onBlast) { try { this.onBlast(o.p.x, o.p.y, o.p.z, radius, damage); } catch (e) { /* ignore */ } }
	}
}
