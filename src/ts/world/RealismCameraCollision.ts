/*
 * RealismCameraCollision.ts  [H]
 * ------------------------------
 * Keeps the third person camera (on foot and in vehicles) out of walls, floors, terrain and props.
 *
 * Runs right after Sketchbook's CameraOperator placed the camera (updateOrder 4.2; the operator is 4, first
 * person blends at 4.5). The operator always puts the camera on the line target -> camera and looks at the
 * target, so pulling the camera along that line keeps the view direction exactly; only the position changes.
 *
 *  - A thin "sphere cast": up to 3 parallel rays (centre, left, right of the view, `radius` apart) from the
 *    camera target (player / vehicle) to the wanted camera position, one broadphase query per frame for all
 *    of them, against the cannon physics world's STATIC bodies only (building + interior shells, terrain
 *    heightfield, roads, props, doors, parked cars). Skipped: the player and NPC capsules (Characters group /
 *    RealismNPCs colliders), every dynamic / kinematic body (the car you drive, traffic, ragdolls), and any
 *    body flagged `realismCameraIgnore = true` (use that for glass, fences, foliage, triggers).
 *  - The camera snaps in to `hit - radius` the same frame (it never shows the inside of a wall), then eases
 *    back out (`outRate`) once the way is clear, never closer than `minDistance` to the target.
 *  - Tight rooms (hotel rooms, bathrooms): while pulled in under `nearBelow` m the camera near plane drops to
 *    `near` (0.05, the same value first person uses) so the near plane corners don't poke through walls, and
 *    goes back to the game's near plane afterwards.
 *  - First person (on foot or in a vehicle), the free camera, follow mode and cut-scenes that take the camera
 *    over later in the frame are unaffected.
 *
 * Cost: one AABB broadphase query + up to 3 ray tests against the few shapes inside the short ray box, no
 * allocations per frame.
 *
 * Config (realism-config.js): camera: { collision: { enabled, radius, minDistance, outRate, rays, near,
 *                                         nearBelow } }
 * Shared: (world as any).realismCameraCollision  this system ({ distance, pulled, stats })
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { IUpdatable } from '../interfaces/IUpdatable';

export interface CameraCollisionSettings
{
	enabled: boolean;
	radius: number;       // probe radius (m): keeps the camera this far from what it hits
	minDistance: number;  // never closer to the target than this (m)
	outRate: number;      // ease-out speed (1/s) once the way is clear again
	rays: number;         // 1 (centre) or 3 (centre + left + right)
	near: number;         // near plane while pulled in close
	nearBelow: number;    // "close": distance under which `near` is used (m)
}

export const CAMERA_COLLISION_DEFAULTS: CameraCollisionSettings = {
	enabled: true,
	radius: 0.22,
	minDistance: 0.3,
	outRate: 4,
	rays: 3,
	near: 0.05,
	nearBelow: 1.4,
};

const CHARACTERS_GROUP = 2;   // enums/CollisionGroups.Characters
const NO_HIT = 1e9;

/**
 * Pure distance step (exported for the tests).
 * cur: distance used last frame (< 0 = not colliding), desired: operator distance this frame,
 * hit: closest free distance found this frame (NO_HIT / Infinity when clear).
 * Returns the distance to use; it is never more than what the rays allow.
 */
export function stepCameraDistance(cur: number, desired: number, hit: number, dt: number, s: CameraCollisionSettings): number
{
	const minD = Math.min(desired, Math.max(0, s.minDistance));
	const allowed = Math.max(minD, Math.min(desired, hit));
	if (cur < 0 || cur > desired) cur = desired;
	if (allowed <= cur) return allowed;                       // pull in at once: no wall clipping
	const k = 1 - Math.exp(-Math.max(0, dt) * Math.max(0.01, s.outRate));
	let next = cur + (allowed - cur) * k;                     // ease back out
	if (allowed - next < 0.003) next = allowed;
	return next;
}

export class CameraCollision implements IUpdatable
{
	public updateOrder: number = 4.2;   // after CameraOperator (4), before first person (4.5)
	public world: any;
	public settings: CameraCollisionSettings;
	/** Distance used this frame (< 0 when the camera is where the operator put it). */
	public distance: number = -1;
	public pulled: boolean = false;
	public stats = { frames: 0, rays: 0, candidates: 0, hits: 0, skipped: 0, nearApplied: 0 };

	private ray: any = null;
	private result: any = null;
	private aabb: any = null;
	private list: any[] = [];
	private cand: any[] = [];
	private nearApplied: boolean = false;
	private savedNear: number = 0.1;
	private t = new THREE.Vector3();
	private d = new THREE.Vector3();
	private dir = new THREE.Vector3();
	private right = new THREE.Vector3();
	private up = new THREE.Vector3(0, 1, 0);
	private noop = (): void => { /* ray callback */ };

	constructor(world: any, settings?: Partial<CameraCollisionSettings>)
	{
		this.world = world;
		const s: any = {};
		for (const k in CAMERA_COLLISION_DEFAULTS) if (CAMERA_COLLISION_DEFAULTS.hasOwnProperty(k)) s[k] = (CAMERA_COLLISION_DEFAULTS as any)[k];
		if (settings && typeof settings === 'object') for (const k in settings) if (settings.hasOwnProperty(k) && (settings as any)[k] !== undefined) s[k] = (settings as any)[k];
		this.settings = s;
		const C: any = CANNON;
		try
		{
			this.ray = new C.Ray();
			this.result = new C.RaycastResult();
			this.aabb = new C.AABB();
		}
		catch (e) { console.warn('[Realism] camera collision: cannon Ray unavailable', e); this.ray = null; }
		world.realismCameraCollision = this;
	}

	// ------------------------------------------------------------------ when to run

	/** True while something else owns the camera (first person, free camera, follow mode). */
	private skip(): boolean
	{
		const w = this.world, co = w.cameraOperator, im = w.inputManager;
		if (!this.settings.enabled || !co || !im || !this.ray) return true;
		const r: any = im.inputReceiver;
		if (!r || r === co) return true;                       // free camera / no player
		if (co.followMode === true) return true;
		if (w.realismFirstPerson === true) return true;
		const ctl = w.realismFirstPersonControl;
		const onFoot = r.characterCapsule !== undefined && r.controlledObject === undefined;
		if (onFoot && ctl && ctl.enabled === true) return true;   // first person on (also while it blends)
		const veh: any = r.characterCapsule !== undefined ? r.controlledObject : (r.controllingCharacter ? r : null);
		if (veh && veh.firstPerson === true) return true;
		return false;
	}

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const w = this.world;
		const cam: any = w.camera;
		if (!cam) return;
		const dt = w.realismPaused === true ? 0 : Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));
		this.stats.frames++;
		if (this.skip())
		{
			this.distance = -1; this.pulled = false; this.stats.skipped++;
			this.applyNear(false, cam);
			return;
		}
		const co = w.cameraOperator;
		this.t.copy(co.target);
		this.d.copy(cam.position);
		this.dir.subVectors(this.d, this.t);
		const desired = this.dir.length();
		if (!(desired > 0.05) || !isFinite(desired)) { this.distance = -1; this.pulled = false; this.applyNear(false, cam); return; }
		this.dir.multiplyScalar(1 / desired);

		const hit = this.castFree(this.t, this.dir, desired);
		const dist = stepCameraDistance(this.distance, desired, hit, dt, this.settings);
		if (dist < desired - 1e-4)
		{
			this.distance = dist;
			this.pulled = true;
			cam.position.copy(this.t).addScaledVector(this.dir, dist);
			cam.updateMatrixWorld();
		}
		else { this.distance = -1; this.pulled = false; }
		this.applyNear(this.pulled && dist < this.settings.nearBelow, cam);
	}

	/**
	 * Free distance from `from` along unit `dir` up to `len` (public for tests): closest hit of the probe rays
	 * minus the probe radius, or NO_HIT when nothing is in the way.
	 */
	public castFree(from: THREE.Vector3, dir: THREE.Vector3, len: number): number
	{
		const s = this.settings;
		const rad = Math.max(0, s.radius);
		const reach = len + rad;
		const rays = s.rays >= 3 ? 3 : 1;
		// side offset: horizontal, perpendicular to the view
		this.right.crossVectors(dir, this.up);
		if (this.right.lengthSq() < 1e-6) this.right.set(1, 0, 0);
		this.right.normalize();
		const off = rad * 0.9;
		// one broadphase query for the box around all rays
		const ex = rays === 3 ? off : 0;
		const ax = from.x, ay = from.y, az = from.z;
		const bx = from.x + dir.x * reach, by = from.y + dir.y * reach, bz = from.z + dir.z * reach;
		const lb = this.aabb.lowerBound, ub = this.aabb.upperBound;
		lb.x = Math.min(ax, bx) - ex; lb.y = Math.min(ay, by) - ex; lb.z = Math.min(az, bz) - ex;
		ub.x = Math.max(ax, bx) + ex; ub.y = Math.max(ay, by) + ex; ub.z = Math.max(az, bz) + ex;
		this.gather();
		if (this.cand.length === 0) return NO_HIT;
		let best = NO_HIT;
		for (let i = 0; i < rays; i++)
		{
			const o = i === 0 ? 0 : (i === 1 ? off : -off);
			const h = this.castOne(ax + this.right.x * o, ay + this.right.y * o, az + this.right.z * o, dir, reach);
			if (h < best) best = h;
		}
		if (best >= NO_HIT) return NO_HIT;
		this.stats.hits++;
		return Math.max(0, best - rad);
	}

	/** Static bodies whose AABB overlaps this.aabb -> this.cand. */
	private gather(): void
	{
		const pw: any = this.world.physicsWorld;
		const list = this.list, cand = this.cand;
		list.length = 0; cand.length = 0;
		if (!pw) return;
		if (pw.broadphase && typeof pw.broadphase.aabbQuery === 'function') pw.broadphase.aabbQuery(pw, this.aabb, list);
		else
		{
			const all: any[] = pw.bodies || [];
			for (let i = 0; i < all.length; i++) { const b = all[i]; if (b.aabbNeedsUpdate) b.computeAABB(); if (b.aabb.overlaps(this.aabb)) list.push(b); }
		}
		const STATIC = (CANNON as any).Body ? (CANNON as any).Body.STATIC : 2;
		for (let i = 0; i < list.length; i++)
		{
			const b = list[i];
			if (!b || b.type !== STATIC) continue;                          // player car, traffic, ragdolls
			if ((b.collisionFilterGroup & CHARACTERS_GROUP) !== 0) continue; // tslint:disable-line: no-bitwise
			if (b.realismScale !== undefined || b.realismTraffic !== undefined || b.realismCameraIgnore === true) continue;   // NPC capsules, traffic, glass
			if (b.collisionResponse === false) continue;                      // triggers
			cand.push(b);
		}
		this.stats.candidates += cand.length;
	}

	private castOne(x: number, y: number, z: number, dir: THREE.Vector3, reach: number): number
	{
		const ray = this.ray, res = this.result;
		ray.from.set(x, y, z);
		ray.to.set(x + dir.x * reach, y + dir.y * reach, z + dir.z * reach);
		ray.mode = (CANNON as any).Ray.CLOSEST;
		ray.result = res;
		ray.skipBackfaces = false;   // one-sided interior walls must still stop the camera
		ray.collisionFilterMask = -1;
		ray.collisionFilterGroup = -1;
		ray.checkCollisionResponse = true;
		ray.callback = this.noop;
		ray.hasHit = false;
		res.reset();
		ray._updateDirection();
		ray.intersectBodies(this.cand);
		this.stats.rays++;
		return res.hasHit ? res.distance : NO_HIT;
	}

	private applyNear(on: boolean, cam: any): void
	{
		const want = Number(this.settings.near) > 0 ? Number(this.settings.near) : 0.05;
		if (on && !this.nearApplied)
		{
			if (cam.near > want)
			{
				this.savedNear = cam.near;
				cam.near = want;
				cam.updateProjectionMatrix();
				this.nearApplied = true;
				this.stats.nearApplied++;
			}
		}
		else if (!on && this.nearApplied)
		{
			this.nearApplied = false;
			if (cam.near === want) { cam.near = this.savedNear; cam.updateProjectionMatrix(); }
		}
	}
}
