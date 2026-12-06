/**
 * [GORE] Location-based damage, dismemberment and blood for NPCs (v57).
 *
 *   Hit zones: every bullet / punch that hits a person is matched to the body part it actually crossed
 *   (head, torso, upper / lower arm, thigh / shin, left or right) by measuring the ray against the bones.
 *   Damage is scaled per zone: head x4, torso x1, legs x0.65, arms x0.55. A leg hit makes them stumble.
 *
 *   Dismemberment (gore level 2): heavy hits blow the part off: a head (rifle / shotgun, sometimes a pistol
 *   on a killing headshot), an arm or a leg (a shotgun blast, a rifle burst, or enough damage on that limb).
 *   The bone is collapsed to the joint, a bloody stump is drawn there, chunks fly off and the wound keeps
 *   bleeding. Losing a limb is fatal.
 *
 *   Blood (gore level 1+): a pool spreads under every body shot dead, splatter lands on the ground behind
 *   each hit (in the bullet's direction).
 *
 *   Cheap on purpose (30 FPS on a Chromebook): 3 instanced meshes (pools + splats, chunks, stumps), fixed pools,
 *   no allocation per frame, nothing runs when nothing is active. Bones are only read when a shot lands.
 *
 *   v76: explosive rounds (weaponKind 'explosive') always kill and always take a part off (a torso hit takes an
 *   arm or the head), with extra chunks and torn veins / tendons. The lost limb's ragdoll parts stop colliding
 *   (realismStatus.cut). gibCharacter(ch, dir, origin?, zone?) does the same to the player / AI characters;
 *   burst(point, dir, n) is a body-less burst (a hidden multiplayer player, a direct blast).
 *
 *   API: (world as any).realismGore = { level, setLevel(0|1|2), classify(npc, origin, dir), stats }
 *        level 0 = no gore (zones still count), 1 = blood only, 2 = full (default). Saved in localStorage.
 *        Also settings.gore in the realism config.
 */
import * as THREE from 'three';
import { RealismCtx } from './RealismContext';
import { findRig, worldPos } from './RealismBoneIK';

// zone ids
export const Z_HEAD = 0, Z_TORSO = 1, Z_UARM_L = 2, Z_LARM_L = 3, Z_UARM_R = 4, Z_LARM_R = 5, Z_THIGH_L = 6, Z_SHIN_L = 7, Z_THIGH_R = 8, Z_SHIN_R = 9;
const ZONE_NAMES = ['head', 'torso', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'thighL', 'shinL', 'thighR', 'shinR'];
const ZONE_MULT = [4, 1, 0.55, 0.55, 0.55, 0.55, 0.65, 0.65, 0.65, 0.65];
const ZONE_RADIUS = [0.12, 0.17, 0.065, 0.055, 0.065, 0.055, 0.09, 0.07, 0.09, 0.07];   // in size units (1 = 1.8 m person)
// raw (before the zone multiplier) damage inside one burst window that blows the part off
const BURST_OFF = [30, 1e9, 40, 32, 40, 32, 50, 42, 50, 42];
// total raw damage over a life that takes a limb off (any weapon but fists)
const LIMB_TOTAL_OFF = 80;
const BURST_WINDOW = 0.35;

const MAX_GROUND = 40;    // blood pools + splats (one instanced mesh)
const MAX_CHUNKS = 28;
const MAX_STUMPS = 16;
const MAX_DISM = 10;      // dismembered bodies tracked at once
const MAX_VEINS = 24;     // v76: thin torn vein / tendon strands thrown with the chunks

export interface ZoneHit { zone: number; name: string; mult: number; u: number; }

interface Ground { life: number; max: number; grow: number; r: number; sx: number; sz: number; rot: number; x: number; y: number; z: number; follow: THREE.Object3D; followT: number; }
interface Chunk { life: number; p: THREE.Vector3; v: THREE.Vector3; groundY: number; s: number; rx: number; ry: number; landed: boolean; }
interface Stump { active: boolean; bone: THREE.Object3D; s: number; body: any; agent: any; }
interface Dism { body: any; agent: any; bones: THREE.Object3D[]; orig: THREE.Vector3[]; }

const tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3(), tv4 = new THREE.Vector3();
const tq = new THREE.Quaternion(), te = new THREE.Euler();
const tm = new THREE.Matrix4(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0), ts = new THREE.Vector3();

/** Squared-free distance between the ray o + t*d (t in [0, len]) and the segment a..b. */
function raySegDist(o: THREE.Vector3, d: THREE.Vector3, len: number, a: THREE.Vector3, b: THREE.Vector3): number
{
	// segment-segment closest points (Ericson), p1 = o, q1 = o + d*len; p2 = a, q2 = b
	const d1x = d.x * len, d1y = d.y * len, d1z = d.z * len;
	const d2x = b.x - a.x, d2y = b.y - a.y, d2z = b.z - a.z;
	const rx = o.x - a.x, ry = o.y - a.y, rz = o.z - a.z;
	const A = d1x * d1x + d1y * d1y + d1z * d1z, E = d2x * d2x + d2y * d2y + d2z * d2z;
	const F = d2x * rx + d2y * ry + d2z * rz;
	let s = 0, t = 0;
	if (E < 1e-9) { t = 0; s = A > 1e-9 ? Math.max(0, Math.min(1, -(d1x * rx + d1y * ry + d1z * rz) / A)) : 0; }
	else
	{
		const C = d1x * rx + d1y * ry + d1z * rz;
		const B = d1x * d2x + d1y * d2y + d1z * d2z;
		const den = A * E - B * B;
		s = den > 1e-9 ? Math.max(0, Math.min(1, (B * F - C * E) / den)) : 0;
		t = (B * s + F) / E;
		if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -C / A)); }
		else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (B - C) / A)); }
	}
	const cx = o.x + d1x * s - (a.x + d2x * t), cy = o.y + d1y * s - (a.y + d2y * t), cz = o.z + d1z * s - (a.z + d2z * t);
	return Math.sqrt(cx * cx + cy * cy + cz * cz);
}

/** A jagged flat disc (radius ~1) for blood pools and splats. */
function splatGeometry(): THREE.BufferGeometry
{
	const n = 16;
	const pos: number[] = [0, 0, 0];
	for (let i = 0; i < n; i++)
	{
		const a = (i / n) * Math.PI * 2;
		const r = 0.72 + 0.28 * Math.abs(Math.sin(i * 2.399 + 0.7)) * (i % 3 === 0 ? 1.25 : 1);
		pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
	}
	const idx: number[] = [];
	for (let i = 0; i < n; i++) idx.push(0, 1 + ((i + 1) % n), 1 + i);
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setIndex(idx);
	return g;
}

export class GoreSystem
{
	public updateOrder: number = 8.99;      // last: after the NPC mixers (8), ragdoll (8.6), idle (8.65), charAnim (8.7), jiggle (8.95)
	public level: number = 2;
	public stats = { hits: 0, headshots: 0, dismembered: 0, pools: 0 };

	private ctx: RealismCtx;
	private world: any;
	private ground: THREE.InstancedMesh;
	private groundList: Ground[] = [];
	private groundOn = 0;
	private chunks: THREE.InstancedMesh;
	private chunkList: Chunk[] = [];
	private chunkOn = 0;
	private veins: THREE.InstancedMesh;
	private veinList: Chunk[] = [];
	private stumps: THREE.InstancedMesh;
	private stumpList: Stump[] = [];
	private stumpOn = 0;
	private dism: Dism[] = [];
	private now = 0;

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		const cfgGore = (ctx.cfg as any).gore;
		if (typeof cfgGore === 'number') this.level = cfgGore;
		try { const s = window.localStorage.getItem('realismGore'); if (s !== null && s !== '') this.level = Math.max(0, Math.min(2, Number(s) | 0)); } catch (e) { /* private mode */ }

		const scene: THREE.Scene = this.world.graphicsWorld;
		const gm = new THREE.MeshBasicMaterial({ color: 0x3f0303, transparent: true, opacity: 0.88, depthWrite: false, fog: true,
			polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
		this.ground = new THREE.InstancedMesh(splatGeometry(), gm, MAX_GROUND);
		this.ground.frustumCulled = false; this.ground.visible = false; this.ground.renderOrder = 1;
		for (let i = 0; i < MAX_GROUND; i++)
		{
			this.groundList.push({ life: 0, max: 0, grow: 0, r: 0, sx: 1, sz: 1, rot: 0, x: 0, y: 0, z: 0, follow: null, followT: 0 });
			this.ground.setMatrixAt(i, ZERO);
		}
		scene.add(this.ground);

		const cm = new THREE.MeshLambertMaterial({ color: 0x701010 });
		this.chunks = new THREE.InstancedMesh(new THREE.BoxBufferGeometry(1, 0.7, 0.85), cm, MAX_CHUNKS);
		this.chunks.frustumCulled = false; this.chunks.visible = false;
		for (let i = 0; i < MAX_CHUNKS; i++)
		{
			this.chunkList.push({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), groundY: 0, s: 0.04, rx: 0, ry: 0, landed: false });
			this.chunks.setMatrixAt(i, ZERO);
		}
		scene.add(this.chunks);

		// v76: veins / tendons: thin strands (a cylinder 1 long along Y), thrown and tumbling like the chunks
		const vm = new THREE.MeshLambertMaterial({ color: 0x5a0a14 });
		this.veins = new THREE.InstancedMesh(new THREE.CylinderBufferGeometry(1, 0.7, 1, 4, 1), vm, MAX_VEINS);
		this.veins.frustumCulled = false; this.veins.visible = false;
		for (let i = 0; i < MAX_VEINS; i++)
		{
			this.veinList.push({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), groundY: 0, s: 0.1, rx: 0, ry: 0, landed: false });
			this.veins.setMatrixAt(i, ZERO);
		}
		scene.add(this.veins);

		const sm = new THREE.MeshLambertMaterial({ color: 0x8a1212 });
		this.stumps = new THREE.InstancedMesh(new THREE.SphereBufferGeometry(1, 7, 5), sm, MAX_STUMPS);
		this.stumps.frustumCulled = false; this.stumps.visible = false;
		for (let i = 0; i < MAX_STUMPS; i++)
		{
			this.stumpList.push({ active: false, bone: null, s: 0.05, body: null, agent: null });
			this.stumps.setMatrixAt(i, ZERO);
		}
		scene.add(this.stumps);

		const self = this;
		this.world.realismGore = {
			get level(): number { return self.level; },
			setLevel: (n: number) => self.setLevel(n),
			classify: (npc: any, origin: THREE.Vector3, dir: THREE.Vector3) => self.classify(npc, origin, dir),
			onNPCHit: (npc: any, zone: ZoneHit, raw: number, dir: THREE.Vector3, point: THREE.Vector3, weaponKind: string) => self.onNPCHit(npc, zone, raw, dir, point, weaponKind),
			afterNPCDamage: (npc: any, killed: boolean, dir: THREE.Vector3, point: THREE.Vector3, groundY: number, u: number) => self.afterNPCDamage(npc, killed, dir, point, groundY, u),
			gibCharacter: (ch: any, dir?: THREE.Vector3, origin?: THREE.Vector3, zone?: number) => self.gibCharacter(ch, dir, origin, zone),   // v76
			burst: (point: any, dir?: any, n?: number) => self.burst(point, dir, n),                                                           // v76
			stats: this.stats,
		};
		console.log('[Realism] Gore ready (level ' + this.level + '; world.realismGore.setLevel(0|1|2))');
	}

	public setLevel(n: number): number
	{
		this.level = Math.max(0, Math.min(2, Number(n) | 0));
		try { window.localStorage.setItem('realismGore', String(this.level)); } catch (e) { /* ignore */ }
		if (this.level < 2) this.restoreAll();
		return this.level;
	}

	// -----------------------------------------------------------------------
	// hit zones
	// -----------------------------------------------------------------------

	private bodyOf(npc: any): any { return npc && npc.root ? npc : (npc && npc.vis ? npc.vis : null); }

	/** Which body part the ray crossed. Uses the bones when the model has a rig, else the hit height. */
	public classify(npc: any, origin: THREE.Vector3, dir: THREE.Vector3): ZoneHit
	{
		const b = this.bodyOf(npc);
		if (!b) return { zone: Z_TORSO, name: 'torso', mult: 1, u: 1 };
		const d = tv4.copy(dir);
		if (d.lengthSq() < 1e-9) return { zone: Z_TORSO, name: 'torso', mult: 1, u: 1 };
		d.normalize();
		let rig: any = null;
		try { rig = b.root ? findRig(b.root) : null; } catch (e) { rig = null; }
		if (rig && rig.hips && rig.head)
		{
			b.root.updateMatrixWorld(true);
			const hips = worldPos(rig.hips, new THREE.Vector3());
			const head = worldPos(rig.head, new THREE.Vector3());
			const u = Math.max(0.2, hips.distanceTo(head) / 0.62);
			const neck = rig.neck ? worldPos(rig.neck, new THREE.Vector3()) : hips.clone().lerp(head, 0.85);
			const top = head.clone().sub(neck);
			if (top.lengthSq() < 1e-6) top.set(0, 1, 0);
			top.normalize().multiplyScalar(0.2 * u).add(head);
			const len = origin.distanceTo(hips) + 3 * u;
			let best = Z_TORSO, bestS = 1e9;
			const test = (z: number, a: THREE.Vector3, e: THREE.Vector3) =>
			{
				const s = raySegDist(origin, d, len, a, e) - ZONE_RADIUS[z] * u;
				if (s < bestS) { bestS = s; best = z; }
			};
			test(Z_HEAD, head, top);
			test(Z_TORSO, hips, neck);
			const limb = (z: number, a: any, e: any, fallLen: number) =>
			{
				if (!a) return;
				const pa = worldPos(a, new THREE.Vector3());
				const pe = e ? worldPos(e, new THREE.Vector3()) : pa.clone().add(tv3.set(0, -fallLen * u, 0));
				test(z, pa, pe);
			};
			limb(Z_UARM_L, rig.upperArmL, rig.lowerArmL, 0.3); limb(Z_LARM_L, rig.lowerArmL, rig.handL, 0.28);
			limb(Z_UARM_R, rig.upperArmR, rig.lowerArmR, 0.3); limb(Z_LARM_R, rig.lowerArmR, rig.handR, 0.28);
			limb(Z_THIGH_L, rig.thighL, rig.shinL, 0.45); limb(Z_SHIN_L, rig.shinL, rig.footL, 0.45);
			limb(Z_THIGH_R, rig.thighR, rig.shinR, 0.45); limb(Z_SHIN_R, rig.shinR, rig.footR, 0.45);
			return { zone: best, name: ZONE_NAMES[best], mult: ZONE_MULT[best], u: u };
		}
		// no rig (boxman): by height on the capsule, left / right by the side of the body
		const p = b.root.position;
		const a = b.agent;
		const s = a ? (a.scale || 1) : 1;
		const tall = 1.78 * s;
		// point where the ray passes closest to the body's vertical axis
		const wx = origin.x - p.x, wz = origin.z - p.z;
		const A = d.x * d.x + d.z * d.z;
		const t = A > 1e-8 ? Math.max(0, -(wx * d.x + wz * d.z) / A) : 0;
		const hy = (origin.y + d.y * t - p.y) / tall;
		const hx = origin.x + d.x * t - p.x, hz = origin.z + d.z * t - p.z;
		const yaw = b.root.rotation.y;
		const side = hx * Math.cos(yaw) - hz * Math.sin(yaw);     // + = the body's left
		let z = Z_TORSO;
		if (hy > 0.86) z = Z_HEAD;
		else if (hy < 0.27) z = side >= 0 ? Z_SHIN_L : Z_SHIN_R;
		else if (hy < 0.5) z = side >= 0 ? Z_THIGH_L : Z_THIGH_R;
		else if (Math.abs(side) > 0.2 * s) z = side >= 0 ? (hy > 0.7 ? Z_UARM_L : Z_LARM_L) : (hy > 0.7 ? Z_UARM_R : Z_LARM_R);
		return { zone: z, name: ZONE_NAMES[z], mult: ZONE_MULT[z], u: s };
	}

	/**
	 * Called by the weapons after a hit is classified and BEFORE the damage is applied.
	 * Returns { dismember: bool } so the caller knows the hit is fatal. `raw` = damage before the zone multiplier.
	 */
	public onNPCHit(npc: any, zone: ZoneHit, raw: number, dir: THREE.Vector3, point: THREE.Vector3, weaponKind: string): { fatal: boolean; groundY: number }
	{
		const b = this.bodyOf(npc);
		const out = { fatal: false, groundY: 0 };
		if (!b || !b.agent) return out;
		const a: any = b.agent;
		this.stats.hits++;
		if (zone.zone === Z_HEAD) this.stats.headshots++;
		out.groundY = b.root.position.y;
		let g = a.__gore;
		if (!g || g.agent !== a) { g = a.__gore = { agent: a, t: -1e9, burst: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], total: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], off: 0 }; }
		if (this.now - g.t > BURST_WINDOW) for (let i = 0; i < 10; i++) g.burst[i] = 0;
		g.t = this.now;
		const z = zone.zone;
		g.burst[z] += raw;
		if (weaponKind !== 'fists') g.total[z] += raw;
		g.legHit = z >= Z_THIGH_L;      // stumble after the damage (afterNPCDamage)
		if (this.level >= 1 && weaponKind !== 'fists') this.splatter(point, dir, out.groundY, z === Z_HEAD ? 4 : 2, zone.u);
		// v76: an explosive round always kills and (gore 2) always blows a part off; a torso hit takes an arm or the head
		if (weaponKind === 'explosive')
		{
			out.fatal = true;
			if (this.level < 2) return out;
			let pz = z;
			if (pz === Z_TORSO) { const r = Math.random(); pz = r < 0.34 ? Z_HEAD : (r < 0.67 ? Z_UARM_L : Z_UARM_R); }
			g.pending = pz; g.pendingDir = dir.clone(); g.pendingPoint = point.clone(); g.pendingU = zone.u; g.pendingBig = true;
			return out;
		}
		if (this.level < 2 || weaponKind === 'fists') return out;
		// dismember?
		const killing = raw * zone.mult >= a.health;
		let off = false;
		if (z === Z_HEAD)
		{
			if (g.burst[z] >= BURST_OFF[z]) off = true;
			else if (killing && Math.random() < 0.3) off = true;
		}
		else if (z !== Z_TORSO)
		{
			if (g.burst[z] >= BURST_OFF[z] || g.total[z] >= LIMB_TOTAL_OFF) off = true;
		}
		if (off) { out.fatal = true; g.pending = z; g.pendingDir = dir.clone(); g.pendingPoint = point.clone(); g.pendingU = zone.u; g.pendingBig = false; }
		return out;
	}

	/** After the damage (the body is down and ragdolled): take the part off and start the pool. */
	public afterNPCDamage(npc: any, killed: boolean, dir: THREE.Vector3, point: THREE.Vector3, groundY: number, u: number): void
	{
		const b = this.bodyOf(npc);
		if (!b) return;
		const a: any = b.agent;
		const g = a ? a.__gore : null;
		if (g && g.legHit && !killed && b.alive)
		{
			g.legHit = false;
			try { const n = this.world.realismNPCs; if (n && n.stun) n.stun(b, 0.6); } catch (e) { /* ignore */ }
		}
		if (g && g.pending !== undefined && g.pending >= 0)
		{
			const z = g.pending;
			g.pending = -1;
			this.dismember(b, z, g.pendingDir || dir, g.pendingPoint || point, groundY, g.pendingU || u, g.pendingBig === true);
			g.pendingBig = false;
		}
		if (killed && this.level >= 1)
		{
			let follow: THREE.Object3D = null;
			try { const rig: any = b.root ? findRig(b.root) : null; follow = rig ? (rig.spine || rig.hips) : null; } catch (e) { follow = null; }
			this.addGround(point.x, groundY, point.z, 0.15, (0.75 + Math.random() * 0.45) * u, 9, 45, follow, 2.5);
			this.stats.pools++;
		}
	}

	// -----------------------------------------------------------------------
	// dismemberment
	// -----------------------------------------------------------------------

	/** v76: blow a part off a Character (the player or an AI character), e.g. killed by an explosive round or a blast
	 *  up close. zone: a Z_* id, or leave it out to pick from the hit direction (origin = where it came from). */
	public gibCharacter(ch: any, dir?: THREE.Vector3, origin?: THREE.Vector3, zone?: number): boolean
	{
		if (!ch || this.level < 1) return false;
		const d = dir && dir.lengthSq() > 1e-9 ? tv2.copy(dir).normalize() : tv2.set(Math.random() - 0.5, 0.1, Math.random() - 0.5).normalize();
		let b: any = ch.__goreBody;
		if (!b) { b = ch.__goreBody = { root: ch, agent: ch, get alive(): boolean { return !ch.isDead; } }; }
		const p = ch.position;
		let gy = p.y - 0.9;
		try { const data: any = (this.ctx as any).data; if (data && data.heightAt) gy = data.heightAt(p.x, p.z); } catch (e) { /* estimate */ }
		const pt = new THREE.Vector3(p.x, p.y, p.z);
		const dc = d.clone();
		if (this.level < 2) { this.splatter(pt, dc, gy, 6, 1); this.addGround(pt.x, gy, pt.z, 0.15, 0.9, 9, 45, null, 0); return true; }
		let z = typeof zone === 'number' ? zone : -1;
		if (z < 0)
		{
			const o = origin ? origin.clone() : pt.clone().addScaledVector(dc, -3);
			try { z = this.classify(b, o, d).zone; } catch (e) { z = Z_TORSO; }
		}
		if (z === Z_TORSO) { const r = Math.random(); z = r < 0.34 ? Z_HEAD : (r < 0.67 ? Z_UARM_L : Z_UARM_R); }
		this.dismember(b, z, dc, pt, gy, 1, true);
		this.addGround(pt.x, gy, pt.z, 0.15, 0.9, 9, 45, null, 0);
		return true;
	}

	/** v76: a gore burst with no body (a player who was hidden on death, a direct blast): chunks, veins, splatter. */
	public burst(point: any, dir?: any, n?: number): void
	{
		if (!point || this.level < 1) return;
		const pt = tv.set(Number(point.x) || 0, Number(point.y) || 0, Number(point.z) || 0).clone();
		const d = dir ? new THREE.Vector3(Number(dir.x) || 0, Number(dir.y) || 0, Number(dir.z) || 0) : new THREE.Vector3(0, 0.3, 0);
		let gy = pt.y - 0.9;
		try { const data: any = (this.ctx as any).data; if (data && data.heightAt) gy = data.heightAt(pt.x, pt.z); } catch (e) { /* estimate */ }
		this.splatter(pt, d, gy, 6, 1);
		this.addGround(pt.x, gy, pt.z, 0.15, 0.85, 9, 40, null, 0);
		if (this.level >= 2) this.chunkBurst(pt, d, gy, Math.max(4, Math.min(16, n || 12)), 1, 8);
		try { const w = this.world.realismWeapons; if (w && w.addBlood) w.addBlood(pt, d, 40); } catch (e) { /* ignore */ }
	}

	private dismember(b: any, z: number, dir: THREE.Vector3, point: THREE.Vector3, groundY: number, u: number, big: boolean = false): void
	{
		let rig: any = null;
		try { rig = b.root ? findRig(b.root) : null; } catch (e) { rig = null; }
		if (!rig) { this.chunkBurst(point, dir, groundY, 6, u); return; }
		const bone: THREE.Object3D =
			z === Z_HEAD ? rig.head :
			z === Z_UARM_L ? rig.upperArmL : z === Z_LARM_L ? (rig.lowerArmL || rig.upperArmL) :
			z === Z_UARM_R ? rig.upperArmR : z === Z_LARM_R ? (rig.lowerArmR || rig.upperArmR) :
			z === Z_THIGH_L ? rig.thighL : z === Z_SHIN_L ? (rig.shinL || rig.thighL) :
			z === Z_THIGH_R ? rig.thighR : z === Z_SHIN_R ? (rig.shinR || rig.thighR) : null;
		if (!bone) return;
		// record (restored when the body is reused for someone else)
		let rec: Dism = null;
		for (let i = 0; i < this.dism.length; i++) if (this.dism[i].body === b) { rec = this.dism[i]; break; }
		if (!rec)
		{
			if (this.dism.length >= MAX_DISM) this.restore(this.dism[0]);
			rec = { body: b, agent: b.agent, bones: [], orig: [] };
			this.dism.push(rec);
		}
		if (rec.bones.indexOf(bone) >= 0) return;
		rec.bones.push(bone);
		rec.orig.push(bone.scale.clone());
		const jp = worldPos(bone, new THREE.Vector3());
		// the wound keeps bleeding (weapons' drip + patch follows the bone)
		try { const w = this.world.realismWeapons; if (w && w.addWound) w.addWound(bone, jp, z === Z_HEAD ? 25 : 18); } catch (e) { /* ignore */ }
		try { const w = this.world.realismWeapons; if (w && w.addBlood) w.addBlood(jp, dir, z === Z_HEAD ? 40 : 26); } catch (e) { /* ignore */ }
		bone.scale.set(0.001, 0.001, 0.001);
		bone.updateMatrixWorld(true);
		// v76: the ragdoll parts of the lost limb stop colliding (an invisible arm can't prop the body up)
		try { const rs = this.world.realismStatus; if (rs && rs.cut) rs.cut(bone); } catch (e) { /* ignore */ }
		this.addStump(bone, b, (z === Z_HEAD ? 0.075 : z >= Z_THIGH_L ? 0.065 : 0.048) * u);
		this.chunkBurst(jp, dir, groundY, (z === Z_HEAD ? 10 : 6) + (big ? 6 : 0), u, big ? 7 : 3);
		// a bigger pool around the stump, plus spray on the ground
		this.addGround(jp.x, groundY, jp.z, 0.1, (z === Z_HEAD ? 0.7 : 0.5) * u, 7, 45, bone, 2.5);
		this.splatter(jp, dir, groundY, 5, u);
		this.stats.dismembered++;
	}

	private restore(rec: Dism): void
	{
		for (let i = 0; i < rec.bones.length; i++) rec.bones[i].scale.copy(rec.orig[i]);
		for (let i = 0; i < MAX_STUMPS; i++) if (this.stumpList[i].body === rec.body) { this.stumpList[i].active = false; this.stumps.setMatrixAt(i, ZERO); }
		this.stumps.instanceMatrix.needsUpdate = true;
		const k = this.dism.indexOf(rec);
		if (k >= 0) this.dism.splice(k, 1);
	}

	private restoreAll(): void { while (this.dism.length > 0) this.restore(this.dism[0]); }

	private addStump(bone: THREE.Object3D, body: any, s: number): void
	{
		let k = -1;
		for (let i = 0; i < MAX_STUMPS; i++) if (!this.stumpList[i].active) { k = i; break; }
		if (k < 0) k = Math.floor(Math.random() * MAX_STUMPS);
		const st = this.stumpList[k];
		st.active = true; st.bone = bone; st.s = s; st.body = body; st.agent = body.agent;
		this.stumps.visible = true;
	}

	// -----------------------------------------------------------------------
	// blood on the ground, chunks
	// -----------------------------------------------------------------------

	private addGround(x: number, y: number, z: number, r0: number, rMax: number, grow: number, life: number, follow: THREE.Object3D, followT: number): void
	{
		let k = 0;
		for (let i = 1; i < MAX_GROUND; i++) if (this.groundList[i].life < this.groundList[k].life) k = i;
		const g = this.groundList[k];
		g.life = life; g.max = rMax; g.grow = grow; g.r = r0;
		g.sx = 1; g.sz = 1; g.rot = Math.random() * Math.PI * 2;
		g.x = x; g.y = y + 0.012 + k * 0.0004; g.z = z;
		g.follow = follow; g.followT = followT;
		this.ground.visible = true;
	}

	/** Splats on the ground behind the hit, stretched along the shot. */
	private splatter(p: THREE.Vector3, dir: THREE.Vector3, groundY: number, n: number, u: number): void
	{
		const dx = dir.x, dz = dir.z;
		const l = Math.sqrt(dx * dx + dz * dz) || 1;
		const ux = dx / l, uz = dz / l;
		const h = Math.max(0, p.y - groundY);
		for (let i = 0; i < n; i++)
		{
			const dist = (0.3 + Math.random() * 1.6) * (0.5 + h * 0.5);
			const side = (Math.random() - 0.5) * 0.6;
			const x = p.x + ux * dist - uz * side, z = p.z + uz * dist + ux * side;
			let k = 0;
			for (let j = 1; j < MAX_GROUND; j++) if (this.groundList[j].life < this.groundList[k].life) k = j;
			const g = this.groundList[k];
			const r = (0.05 + Math.random() * 0.12) * u;
			g.life = 30 + Math.random() * 10; g.max = r; g.grow = 0; g.r = r;
			g.sx = 1; g.sz = 1.6 + Math.random() * 1.4; g.rot = Math.atan2(ux, uz);
			g.x = x; g.y = groundY + 0.011 + k * 0.0004; g.z = z;
			g.follow = null; g.followT = 0;
		}
		this.ground.visible = true;
	}

	private chunkBurst(p: THREE.Vector3, dir: THREE.Vector3, groundY: number, n: number, u: number, veins: number = 0): void
	{
		// v76: torn veins / tendons, longer and thinner than the chunks
		for (let c = 0; c < veins; c++)
		{
			let k = 0;
			for (let i = 1; i < MAX_VEINS; i++) if (this.veinList[i].life < this.veinList[k].life) k = i;
			const vn = this.veinList[k];
			vn.life = 12 + Math.random() * 6;
			vn.p.copy(p);
			vn.v.set((Math.random() - 0.5) * 3.5, 1.2 + Math.random() * 2.5, (Math.random() - 0.5) * 3.5).addScaledVector(dir, 1 + Math.random() * 2.5);
			vn.groundY = groundY + 0.015;
			vn.s = (0.09 + Math.random() * 0.12) * u;
			vn.rx = Math.random() * 6.28; vn.ry = Math.random() * 6.28;
			vn.landed = false;
		}
		if (veins > 0) this.veins.visible = true;
		for (let c = 0; c < n; c++)
		{
			let k = 0;
			for (let i = 1; i < MAX_CHUNKS; i++) if (this.chunkList[i].life < this.chunkList[k].life) k = i;
			const ch = this.chunkList[k];
			ch.life = 12 + Math.random() * 6;
			ch.p.copy(p);
			ch.v.set((Math.random() - 0.5) * 3, 1 + Math.random() * 2.5, (Math.random() - 0.5) * 3).addScaledVector(dir, 1.5 + Math.random() * 2.5);
			ch.groundY = groundY + 0.02;
			ch.s = (0.025 + Math.random() * 0.035) * u;
			ch.rx = Math.random() * 6.28; ch.ry = Math.random() * 6.28;
			ch.landed = false;
		}
		this.chunks.visible = true;
	}

	// -----------------------------------------------------------------------
	// per frame
	// -----------------------------------------------------------------------

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const dt = Math.min(0.1, Math.max(0, timeStep));
		this.now += Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));

		// dismembered bodies: keep the bone collapsed (mixers / ragdoll may write it); restore on reuse
		for (let i = this.dism.length - 1; i >= 0; i--)
		{
			const r = this.dism[i];
			if (r.body.agent !== r.agent || r.body.alive) { this.restore(r); continue; }
			for (let j = 0; j < r.bones.length; j++) { const bn = r.bones[j]; if (bn.scale.x > 0.002) bn.scale.set(0.001, 0.001, 0.001); }
		}

		if (this.stumps.visible)
		{
			let any = false;
			for (let i = 0; i < MAX_STUMPS; i++)
			{
				const st = this.stumpList[i];
				if (!st.active) continue;
				if (!st.body || st.body.agent !== st.agent || st.body.alive || !st.body.root.visible) { st.active = false; this.stumps.setMatrixAt(i, ZERO); continue; }
				any = true;
				st.bone.getWorldPosition(tv);
				st.bone.getWorldQuaternion(tq);
				tm.compose(tv, tq, ts.set(st.s, st.s * 0.7, st.s));
				this.stumps.setMatrixAt(i, tm);
			}
			this.stumps.instanceMatrix.needsUpdate = true;
			if (!any) this.stumps.visible = false;
		}

		if (this.chunks.visible)
		{
			let any = false;
			for (let i = 0; i < MAX_CHUNKS; i++)
			{
				const ch = this.chunkList[i];
				if (ch.life <= 0) continue;
				ch.life -= dt;
				if (ch.life <= 0) { this.chunks.setMatrixAt(i, ZERO); continue; }
				any = true;
				if (!ch.landed)
				{
					ch.v.y -= 9.8 * dt;
					ch.p.addScaledVector(ch.v, dt);
					ch.rx += dt * 9; ch.ry += dt * 7;
					if (ch.p.y <= ch.groundY) { ch.p.y = ch.groundY; ch.landed = true; }
				}
				const k = ch.life < 1.5 ? ch.life / 1.5 : 1;
				te.set(ch.rx, ch.ry, 0);
				tq.setFromEuler(te);
				tm.compose(ch.p, tq, ts.set(ch.s * k, ch.s * k, ch.s * k));
				this.chunks.setMatrixAt(i, tm);
			}
			this.chunks.instanceMatrix.needsUpdate = true;
			if (!any) this.chunks.visible = false;
		}

		if (this.veins.visible)
		{
			let any = false;
			for (let i = 0; i < MAX_VEINS; i++)
			{
				const vn = this.veinList[i];
				if (vn.life <= 0) continue;
				vn.life -= dt;
				if (vn.life <= 0) { this.veins.setMatrixAt(i, ZERO); continue; }
				any = true;
				if (!vn.landed)
				{
					vn.v.y -= 9.8 * dt;
					vn.p.addScaledVector(vn.v, dt);
					vn.rx += dt * 7; vn.ry += dt * 5;
					if (vn.p.y <= vn.groundY) { vn.p.y = vn.groundY; vn.landed = true; vn.rx = Math.PI / 2; }   // lies flat
				}
				const k = vn.life < 1.5 ? vn.life / 1.5 : 1;
				te.set(vn.rx, vn.ry, 0);
				tq.setFromEuler(te);
				tm.compose(vn.p, tq, ts.set(vn.s * 0.12 * k, vn.s * k, vn.s * 0.12 * k));
				this.veins.setMatrixAt(i, tm);
			}
			this.veins.instanceMatrix.needsUpdate = true;
			if (!any) this.veins.visible = false;
		}

		if (this.ground.visible)
		{
			let any = false;
			for (let i = 0; i < MAX_GROUND; i++)
			{
				const g = this.groundList[i];
				if (g.life <= 0) continue;
				g.life -= dt;
				if (g.life <= 0) { this.ground.setMatrixAt(i, ZERO); continue; }
				any = true;
				if (g.r < g.max) g.r = Math.min(g.max, g.r + (g.max / Math.max(0.1, g.grow)) * dt * (1.6 - g.r / g.max));
				if (g.follow && g.followT > 0)
				{
					g.followT -= dt;
					g.follow.getWorldPosition(tv2);
					g.x += (tv2.x - g.x) * Math.min(1, dt * 4);
					g.z += (tv2.z - g.z) * Math.min(1, dt * 4);
				}
				const k = g.life < 4 ? g.life / 4 : 1;
				const r = g.r * k;
				tq.setFromAxisAngle(tv3.set(0, 1, 0), g.rot);
				tm.compose(tv.set(g.x, g.y, g.z), tq, ts.set(r * g.sx, 1, r * g.sz));
				this.ground.setMatrixAt(i, tm);
			}
			this.ground.instanceMatrix.needsUpdate = true;
			if (!any) this.ground.visible = false;
		}
	}
}
