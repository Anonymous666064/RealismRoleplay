/*
 * RealismTaserCuffs.ts  [B]
 * -------------------------
 * Taser and handcuffs (both on the weapon wheel, RealismWeapons.ts calls in here):
 *
 *  - fireTaser(): two darts on thin wires from the muzzle (range weapons.taser.range, default 9 m x player size).
 *    A hit on an NPC or a Character calls world.realismStatus.tase(target, weapons.taser.seconds = 7): they drop
 *    into a ragdoll and shake for exactly that long, then get up. The wires stay hooked to the target while it
 *    shakes; small blue sparks crackle at the darts; a procedural pop + crackle plays (WebAudio, no files).
 *  - useCuffs(): LMB with the cuffs out cuffs / uncuffs the nearest person in front within weapons.cuffs.range
 *    (2.2 m) who is down, tased or compliant (NPC detained or stunned, a Character with realismHandsUp, or
 *    realismStatus.setCompliant()). Cuffed: hands behind the back, can't run, no weapon (see RealismRagdoll.ts).
 *  - Escort: hold E (0.45 s) next to a cuffed person to walk them in front of you; hold E again to let go.
 *
 * Draw calls: 1 line mesh (wires) + 1 points mesh (sparks), both hidden when unused. Nothing per frame allocates.
 * Multiplayer: a taser shot is sent with RRMP.broadcastShots as { damage: 0, status: 'tase', seconds } so the
 * remote side can call realismStatus.tase on its player (needs that one line in realism-multiplayer.js).
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx } from './RealismContext';
import { findRig, worldPos } from './RealismBoneIK';

const HOLD_E = 0.45;
const WIRE_SEG = 6;            // segments per wire (sagging curve)

interface Wire
{
	active: boolean;
	t: number;                 // seconds left
	from: THREE.Vector3;       // muzzle (follows the gun while it's out)
	to: THREE.Vector3;         // dart end (follows the target)
	target: any;
	missed: boolean;
}

export class TaserCuffsSystem
{
	public updateOrder: number = 3.7;     // after the weapons (3.5): muzzle position known; escorts move before the characters next frame
	public stats = { taserShots: 0, taserHits: 0, cuffs: 0, uncuffs: 0, escorts: 0 };

	private ctx: RealismCtx;
	private world: any;
	private wire: Wire = { active: false, t: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), target: null, missed: false };
	private wireMesh: THREE.LineSegments = null;
	private wirePos: Float32Array = null;
	private sparks: THREE.Points = null;
	private sparkPos: Float32Array = null;
	private sparkTargets: { ent: any; t: number }[] = [];
	private escort: any = null;
	private eDown = false;
	private eTime = 0;
	private eDone = false;
	private now = 0;
	private crackle: any = null;      // { src, gain, until }
	private noise: any = null;

	private rayResult = new CANNON.RaycastResult();
	private rFrom = new CANNON.Vec3(); private rTo = new CANNON.Vec3();
	private v1 = new THREE.Vector3(); private v2 = new THREE.Vector3(); private v3 = new THREE.Vector3();
	private up = new THREE.Vector3(0, 1, 0);

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.world.realismTaserCuffs = this;
		this.bindInput();
	}

	// -----------------------------------------------------------------------
	// taser
	// -----------------------------------------------------------------------

	/** RealismWeapons.tryFire for a 'taser' kind. Returns true on a hit. */
	public fireTaser(p: any, origin: THREE.Vector3, dir: THREE.Vector3, muzzle: THREE.Vector3, d: any): boolean
	{
		this.stats.taserShots++;
		const ps = p && Number(p.modelScale) > 0 ? Number(p.modelScale) / 1.7 : 1;   // ranges are for a 1.8 m person
		const range = Math.max(1, (Number(d.range) || 9) * Math.max(0.6, ps));
		const o = this.v1.copy(origin), dd = this.v2.copy(dir).normalize();
		// walls / ground (not characters, not ragdolls)
		let wallDist = range;
		const pw: any = this.world.physicsWorld;
		try
		{
			this.rFrom.set(o.x, o.y, o.z);
			this.rTo.set(o.x + dd.x * range, o.y + dd.y * range, o.z + dd.z * range);
			this.rayResult.reset();
			// tslint:disable-next-line: no-bitwise
			if (pw && pw.raycastClosest(this.rFrom, this.rTo, { collisionFilterMask: ~(2 | 8 | 16), skipBackfaces: true }, this.rayResult) && this.rayResult.hasHit) wallDist = this.rayResult.distance;
		}
		catch (e) { wallDist = range; }
		let target: any = null, dist = wallDist;
		const npcs = this.world.realismNPCs;
		if (npcs && typeof npcs.hitTest === 'function')
		{
			try { const h = npcs.hitTest(o.clone(), dd.clone(), wallDist); if (h && h.distance <= dist) { target = h.npc; dist = h.distance; } } catch (e) { /* ignore */ }
		}
		const chars: any[] = this.world.characters || [];
		for (let i = 0; i < chars.length; i++)
		{
			const c = chars[i];
			if (!c || c === p || c.isDead || c.parent !== this.world.graphicsWorld) continue;
			const t = this.hitCharacter(c, o, dd, dist);
			if (t >= 0 && t < dist) { dist = t; target = c; }
		}
		const end = this.v3.copy(o).addScaledVector(dd, dist);
		const w = this.wire;
		w.active = true;
		w.from.copy(muzzle);
		w.to.copy(end);
		w.missed = target === null;
		w.target = target;
		w.t = target === null ? 1.2 : (Number(d.seconds) || 7);
		this.ensureVisuals();
		this.sound('pop', 0.7);
		this.broadcast(o, dd, range, Number(d.seconds) || 7);
		if (target === null) return false;
		this.stats.taserHits++;
		const rs = this.world.realismStatus;
		if (rs && typeof rs.tase === 'function') rs.tase(target, Number(d.seconds) || 7);
		return true;
	}

	/** Ray vs a standing Character (vertical capsule around its position). Distance along the ray or -1. */
	private hitCharacter(c: any, o: THREE.Vector3, d: THREE.Vector3, maxD: number): number
	{
		const s = Number(c.modelScale) > 0 ? Number(c.modelScale) : 1;
		const r = 0.28 * s, half = 0.55 * s;
		const cx = c.position.x, cy = c.position.y, cz = c.position.z;
		const t = (cx - o.x) * d.x + (cy - o.y) * d.y + (cz - o.z) * d.z;
		if (t < 0 || t > maxD) return -1;
		const px = o.x + d.x * t - cx, py = o.y + d.y * t - cy, pz = o.z + d.z * t - cz;
		if (px * px + pz * pz > r * r || Math.abs(py) > half + r) return -1;
		return Math.max(0, t - r);
	}

	private broadcast(o: THREE.Vector3, d: THREE.Vector3, range: number, seconds: number): void
	{
		try
		{
			const rrmp = (window as any).RRMP;
			if (rrmp && typeof rrmp.broadcastShots === 'function')
				rrmp.broadcastShots([{ origin: { x: o.x, y: o.y, z: o.z }, direction: { x: d.x, y: d.y, z: d.z }, range: range, damage: 0, status: 'tase', seconds: seconds }]);
		}
		catch (e) { /* offline */ }
	}

	/** RealismRagdoll.ts calls this whenever anyone is tased: sparks + crackle near the player. */
	public onTased(ent: any, seconds: number): void
	{
		for (let i = 0; i < this.sparkTargets.length; i++) if (this.sparkTargets[i].ent === ent) { this.sparkTargets[i].t = seconds; return; }
		if (this.sparkTargets.length >= 4) this.sparkTargets.shift();
		this.sparkTargets.push({ ent: ent, t: seconds });
		this.ensureVisuals();
		const pos = this.entPos(ent, this.v1);
		const cam = this.world.camera;
		const dist = cam && pos ? cam.position.distanceTo(pos) : 0;
		if (dist < 40) this.startCrackle(seconds, Math.max(0.15, 1 - dist / 40));
	}

	/** Chest position of a Character / NPC body (fresh enough for effects). */
	private entPos(ent: any, out: THREE.Vector3): THREE.Vector3
	{
		const root: THREE.Object3D = ent && ent.root ? ent.root : ent;
		if (!root || !root.position) return null;
		const rig = findRig(root);
		if (rig && (rig.spine || rig.hips)) { root.updateMatrixWorld(true); return worldPos(rig.spine || rig.hips, out); }
		const s = Number(ent.modelScale) > 0 ? ent.modelScale : 1;
		return out.copy(root.position).addScaledVector(this.up, ent.root ? 0.9 * s : 0.2 * s);
	}

	private ensureVisuals(): void
	{
		if (this.wireMesh !== null) return;
		const scene: THREE.Scene = this.world.graphicsWorld;
		this.wirePos = new Float32Array(2 * WIRE_SEG * 2 * 3);
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(this.wirePos, 3));
		this.wireMesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x2a2a2a, fog: true }));
		this.wireMesh.frustumCulled = false;
		this.wireMesh.visible = false;
		scene.add(this.wireMesh);
		this.sparkPos = new Float32Array(12 * 3);
		const sg = new THREE.BufferGeometry();
		sg.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
		this.sparks = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9fdcff, size: 0.07, transparent: true, opacity: 0.95,
			depthWrite: false, blending: (THREE as any).AdditiveBlending, fog: false }));
		this.sparks.frustumCulled = false;
		this.sparks.visible = false;
		scene.add(this.sparks);
	}

	private updateWire(dt: number): void
	{
		const w = this.wire;
		if (!w.active || this.wireMesh === null) { if (this.wireMesh) this.wireMesh.visible = false; return; }
		w.t -= dt;
		const weapons = this.world.realismWeapons;
		const gunOut = weapons && typeof weapons.holdsGun === 'function' && weapons.holdsGun() && weapons.currentWeapon && weapons.currentWeapon().id === 'taser';
		if (gunOut && typeof weapons.muzzlePoint === 'function') weapons.muzzlePoint(w.from);
		if (w.target) { if (this.entPos(w.target, this.v1)) w.to.copy(this.v1); }
		else if (w.missed) w.to.y = Math.max(w.to.y - dt * 4, w.to.y - 2);        // darts drop
		const len = w.from.distanceTo(w.to);
		if (w.t <= 0 || len > 14) { w.active = false; this.wireMesh.visible = false; return; }
		const sag = Math.min(0.6, len * 0.06) * (w.missed ? 2 : 1);
		let k = 0;
		for (let wi = 0; wi < 2; wi++)
		{
			const off = wi === 0 ? 0.03 : -0.03;
			for (let s = 0; s < WIRE_SEG; s++)
			{
				for (let e = 0; e < 2; e++)
				{
					const t = (s + e) / WIRE_SEG;
					this.wirePos[k++] = w.from.x + (w.to.x - w.from.x) * t;
					this.wirePos[k++] = w.from.y + (w.to.y + off - w.from.y) * t - Math.sin(Math.PI * t) * sag;
					this.wirePos[k++] = w.from.z + (w.to.z - w.from.z) * t + off * t;
				}
			}
		}
		const attr = (this.wireMesh.geometry as THREE.BufferGeometry).getAttribute('position') as THREE.BufferAttribute;
		attr.needsUpdate = true;
		this.wireMesh.visible = true;
	}

	private updateSparks(dt: number): void
	{
		if (this.sparks === null) return;
		let n = 0;
		for (let i = this.sparkTargets.length - 1; i >= 0; i--)
		{
			const st = this.sparkTargets[i];
			st.t -= dt;
			const rs = this.world.realismStatus;
			const still = rs && typeof rs.isTased === 'function' ? rs.isTased(st.ent) : st.t > 0;
			if (st.t <= 0 || !still) { this.sparkTargets.splice(i, 1); continue; }
			if (!this.entPos(st.ent, this.v1)) continue;
			for (let j = 0; j < 3 && n < 12; j++, n++)
			{
				if (Math.random() < 0.35) { this.sparkPos[n * 3] = 0; this.sparkPos[n * 3 + 1] = -1e4; this.sparkPos[n * 3 + 2] = 0; continue; }
				this.sparkPos[n * 3] = this.v1.x + (Math.random() - 0.5) * 0.16;
				this.sparkPos[n * 3 + 1] = this.v1.y + (Math.random() - 0.5) * 0.16;
				this.sparkPos[n * 3 + 2] = this.v1.z + (Math.random() - 0.5) * 0.16;
			}
		}
		(this.sparks.geometry as THREE.BufferGeometry).setDrawRange(0, n);
		const attr = (this.sparks.geometry as THREE.BufferGeometry).getAttribute('position') as THREE.BufferAttribute;
		attr.needsUpdate = true;
		this.sparks.visible = n > 0;
		if (n === 0) this.stopCrackle();
	}

	// -----------------------------------------------------------------------
	// handcuffs
	// -----------------------------------------------------------------------

	/** RealismWeapons.tryFire for a 'cuffs' kind. Returns a short message for the HUD ('' = nothing to say). */
	public useCuffs(p: any): string
	{
		const rs = this.world.realismStatus;
		if (!rs) return '';
		const t = this.pickNear(p, this.cuffRange(p), false);
		if (t === null) return 'Nobody close enough';
		if (this.patrolOwns(t)) return 'In patrol custody (Y)';   // [merge] developer D's arrest flow owns this suspect
		if (rs.isCuffed(t))
		{
			rs.cuff(t, false);
			if (this.escort === t) this.stopEscort();
			this.stats.uncuffs++;
			this.sound('click', 0.5);
			return 'Uncuffed';
		}
		const dead = t.characterCapsule !== undefined ? t.isDead === true : (t.alive === false);
		if (dead) return '';
		if (!rs.isDown(t) && !rs.isCompliant(t)) return 'They must be down, tased or compliant';
		rs.cuff(t, true);
		this.stats.cuffs++;
		this.sound('click', 0.6);
		return 'Cuffed  (hold E to escort)';
	}

	private cuffRange(p: any): number
	{
		const w = this.world.realismWeapons;
		let r = 2.2;
		try { if (w && w.defs) for (let i = 0; i < w.defs.length; i++) if (w.defs[i].kind === 'cuffs') r = Number(w.defs[i].range) || r; } catch (e) { /* default */ }
		const ps = p && Number(p.modelScale) > 0 ? Number(p.modelScale) / 1.7 : 1;
		return r * Math.max(0.6, ps);
	}

	/** Nearest NPC body / Character in front of `p` within `range` (cuffedOnly: only cuffed ones). */
	private pickNear(p: any, range: number, cuffedOnly: boolean): any
	{
		if (!p || !p.position) return null;
		const rs = this.world.realismStatus;
		const fx = this.v2;
		const cam = this.world.camera;
		if (cam && cam.getWorldDirection) { cam.getWorldDirection(fx); fx.y = 0; }
		if (fx.lengthSq() < 1e-6 && p.orientation) fx.set(p.orientation.x, 0, p.orientation.z);
		if (fx.lengthSq() < 1e-6) fx.set(0, 0, 1);
		fx.normalize();
		let best: any = null, bd = range * range;
		const consider = (ent: any, pos: THREE.Vector3) =>
		{
			const dx = pos.x - p.position.x, dz = pos.z - p.position.z;
			const d2 = dx * dx + dz * dz;
			if (d2 > bd || Math.abs(pos.y - p.position.y) > 2.5) return;
			const l = Math.sqrt(d2) || 1;
			if (d2 > 0.6 * 0.6 && (dx * fx.x + dz * fx.z) / l < 0.2) return;   // behind you (unless right at your feet)
			if (cuffedOnly && !(rs && rs.isCuffed(ent))) return;
			bd = d2; best = ent;
		};
		const npcs = this.world.realismNPCs;
		if (npcs && typeof npcs.visible === 'function')
		{
			const list: any[] = npcs.visible();
			for (let i = 0; i < list.length; i++) if (list[i].root && list[i].root.visible) consider(list[i], list[i].root.position);
		}
		const chars: any[] = this.world.characters || [];
		for (let i = 0; i < chars.length; i++) if (chars[i] && chars[i] !== p && chars[i].parent === this.world.graphicsWorld) consider(chars[i], chars[i].position);
		return best;
	}

	// -----------------------------------------------------------------------
	// escort (hold E)
	// -----------------------------------------------------------------------

	private bindInput(): void
	{
		if (typeof window === 'undefined' || !window.addEventListener) return;
		window.addEventListener('keydown', (e: KeyboardEvent) =>
		{
			if (e.code !== 'KeyE' || e.repeat) return;
			const t: any = e.target;
			if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
			this.eDown = true; this.eTime = 0; this.eDone = false;
		}, false);
		window.addEventListener('keyup', (e: KeyboardEvent) => { if (e.code === 'KeyE') this.eDown = false; }, false);
		window.addEventListener('blur', () => { this.eDown = false; }, false);
	}

	private player(): any
	{
		const im = this.world.inputManager;
		const r: any = im ? im.inputReceiver : null;
		return r && r.characterCapsule !== undefined ? r : null;
	}

	private toast(msg: string): void
	{
		const w = this.world.realismWeapons;
		if (w && typeof w.toast === 'function') w.toast(msg);
	}

	/** [merge] developer D's patrol has this person in custody (it escorts / books them itself). */
	private patrolOwns(t: any): boolean
	{
		const pat = this.world.realismPatrol;
		try { return !!(pat && typeof pat.ownsAgent === 'function' && pat.ownsAgent(t)); } catch (e) { return false; }
	}

	private stopEscort(): void
	{
		const t = this.escort;
		this.escort = null;
		if (t && t.agent && t.agent.detained) { t.agent.state = 6; t.agent.speed = 0; }   // S_STAND
	}

	private updateEscort(dt: number): void
	{
		const w = this.world;
		const p = this.player();
		const blocked = w.realismPaused === true || w.realismUIBlocking === true;
		if (this.eDown && !this.eDone && !blocked)
		{
			this.eTime += dt;
			if (this.eTime >= HOLD_E)
			{
				this.eDone = true;
				if (this.escort !== null) { this.stopEscort(); this.toast('Released'); }
				else if (p !== null && !p.occupyingSeat && !p.isDead)
				{
					const t = this.pickNear(p, this.cuffRange(p), true);
					if (t !== null && this.patrolOwns(t)) this.toast('In patrol custody: use Y');   // [merge] developer D escorts it
					else if (t !== null) { this.escort = t; this.stats.escorts++; this.toast('Escorting  (hold E to let go)'); }
				}
			}
		}
		const t = this.escort;
		if (t === null) return;
		const rs = w.realismStatus;
		const onFoot = p !== null && !p.occupyingSeat && p.controlledObject === undefined && !p.vehicleEntryInstance && !p.isDead;
		const tPos: THREE.Vector3 = t.root ? t.root.position : t.position;
		if (!onFoot || !rs || !rs.isCuffed(t) || rs.isDown(t) || this.patrolOwns(t) || !tPos || tPos.distanceTo(p.position) > 7 || (t.root && (!t.root.visible || !t.agent)))
		{
			this.stopEscort();
			return;
		}
		// walk them half a step ahead of you, to your right
		const ps = Number(p.modelScale) > 0 ? Number(p.modelScale) / 1.7 : 1;
		const f = this.v1.set(p.orientation.x, 0, p.orientation.z);
		if (f.lengthSq() < 1e-6) f.set(0, 0, 1);
		f.normalize();
		const right = this.v2.crossVectors(f, this.up).normalize();
		const goal = this.v3.copy(p.position).addScaledVector(f, 0.75 * ps).addScaledVector(right, 0.4 * ps);
		const dx = goal.x - tPos.x, dz = goal.z - tPos.z;
		const dist = Math.sqrt(dx * dx + dz * dz);
		const speed = Math.min(dist * 4, 3.2 * ps);
		const step = dist > 1e-4 ? Math.min(dist, speed * dt) / dist : 0;
		const nx = tPos.x + dx * step, nz = tPos.z + dz * step;
		const moving = speed > 0.25 * ps;
		if (t.agent)
		{
			const a = t.agent;
			a.x = nx; a.z = nz;
			try { a.y = this.ctx.data.heightAt(nx, nz); } catch (e) { /* keep */ }
			if (moving && dist > 0.05) { a.hx = dx / dist; a.hz = dz / dist; }
			else { a.hx = f.x; a.hz = f.z; }
			a.state = moving ? 1 : 6;      // S_WALK for the walk cycle (a detained agent never runs its own logic) : S_STAND
			a.speed = moving ? speed : 0;
		}
		else if (t.characterCapsule)
		{
			t.setPosition(nx, t.position.y, nz);
			if (typeof t.setOrientation === 'function') t.setOrientation(moving && dist > 0.05 ? this.v1.set(dx / dist, 0, dz / dist) : f, false);
		}
	}

	// -----------------------------------------------------------------------
	// sound (procedural)
	// -----------------------------------------------------------------------

	private audioCtx(): any
	{
		const w = this.world.realismWeapons;
		const a = w && w.audio ? w.audio : null;
		if (!a || a.enabled === false) return null;
		try { if (!a.ctx && typeof a.unlock === 'function') a.unlock(); } catch (e) { /* needs a gesture */ }
		return a.ctx || null;
	}

	private volume(): number
	{
		const w = this.world.realismWeapons;
		const v = w && w.audio ? Number(w.audio.volume) : 1;
		return isFinite(v) ? Math.max(0, v) : 1;
	}

	private noiseBuffer(ac: any): any
	{
		if (this.noise && this.noise.sampleRate === ac.sampleRate) return this.noise;
		const len = Math.floor(ac.sampleRate * 0.5);
		const buf = ac.createBuffer(1, len, ac.sampleRate);
		const d = buf.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < 0.12 ? 1 : 0.25);   // crackly
		this.noise = buf;
		return buf;
	}

	private sound(kind: string, vol: number): void
	{
		const ac = this.audioCtx();
		if (!ac) return;
		try
		{
			const t0 = ac.currentTime;
			const g = ac.createGain();
			g.connect(ac.destination);
			const v = vol * this.volume() * 0.5;
			if (kind === 'pop')
			{
				const src = ac.createBufferSource();
				src.buffer = this.noiseBuffer(ac);
				const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1800;
				src.connect(f); f.connect(g);
				g.gain.setValueAtTime(v, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
				src.start(t0); src.stop(t0 + 0.13);
			}
			else
			{
				// cuffs: two metallic clicks
				for (let i = 0; i < 2; i++)
				{
					const o = ac.createOscillator();
					o.type = 'square'; o.frequency.value = 2400 - i * 500;
					const og = ac.createGain();
					o.connect(og); og.connect(g);
					const ts = t0 + i * 0.07;
					og.gain.setValueAtTime(v * 0.4, ts); og.gain.exponentialRampToValueAtTime(0.001, ts + 0.04);
					o.start(ts); o.stop(ts + 0.05);
				}
			}
		}
		catch (e) { /* no audio */ }
	}

	private startCrackle(seconds: number, vol: number): void
	{
		const ac = this.audioCtx();
		if (!ac) return;
		try
		{
			this.stopCrackle();
			const src = ac.createBufferSource();
			src.buffer = this.noiseBuffer(ac);
			src.loop = true;
			const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 0.8;
			const g = ac.createGain();
			g.gain.value = 0;
			// 19 Hz pulses: the typical taser clack
			const lfo = ac.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 19;
			const lg = ac.createGain(); lg.gain.value = 0.5 * vol * this.volume() * 0.35;
			lfo.connect(lg); lg.connect(g.gain);
			src.connect(bp); bp.connect(g); g.connect(ac.destination);
			const t0 = ac.currentTime;
			src.start(t0); lfo.start(t0);
			src.stop(t0 + seconds); lfo.stop(t0 + seconds);
			this.crackle = { src: src, lfo: lfo, gain: g };
		}
		catch (e) { this.crackle = null; }
	}

	private stopCrackle(): void
	{
		const c = this.crackle;
		if (!c) return;
		this.crackle = null;
		try { c.src.stop(); c.lfo.stop(); c.gain.disconnect(); } catch (e) { /* already stopped */ }
	}

	// -----------------------------------------------------------------------

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		const paused = this.world.realismPaused === true;
		const dt = paused ? 0 : Math.min(0.1, Math.max(0, unscaledTimeStep !== undefined ? unscaledTimeStep : timeStep));
		this.now += dt;
		this.updateEscort(dt);
		this.updateWire(dt);
		this.updateSparks(dt);
	}
}
