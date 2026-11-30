/**
 * [AD] What the player's tyres leave behind, and how the camera feels the car.
 *
 * Ported to three r113 from Patch "realistic-car" src/effects.js and src/view.js (MIT, (c) 2026 Patch):
 *  - skid marks: one pooled ring-buffer ribbon per wheel, all in ONE mesh (one draw call), per-vertex alpha + tint.
 *    Black on tarmac when a tyre slides; pale ruts on dirt and torn earth on grass from any rolling tyre.
 *  - tyre smoke / dust: a fixed pool of puffs drawn as one THREE.Points (one draw call), soft round sprites in the shader.
 *  - camera: a small shake from speed, sliding and hits (applied as a rotation after the CameraOperator, so it never
 *    builds up) and a few degrees of extra FOV at speed.
 * Nothing is created or compiled during play: every buffer exists from the first time the player drives.
 *
 * Config realism-config.js -> vehicles.driveEffects { enabled, skidMarks, smoke, cameraShake, speedFov }.
 * Low preset: shorter marks, fewer puffs, no smoke from rolling on loose ground.
 * world.realismDriving = { get(), set({ realisticHandling?, assists?, gearbox?, abs?, tractionControl? }), info(), fx }.
 */
import * as THREE from 'three';
import { readDriveSettings, setDriveSettings, saveDriveSettings, isLowPreset } from './RealismDriveModel';

export interface DriveFxSettings { enabled: boolean; skidMarks: boolean; smoke: boolean; cameraShake: boolean; speedFov: boolean; }

export function readFxSettings(): DriveFxSettings
{
	let e: any = {};
	try { const w: any = typeof window !== 'undefined' ? window : {}; e = (w.REALISM_CONFIG && w.REALISM_CONFIG.vehicles && w.REALISM_CONFIG.vehicles.driveEffects) || {}; } catch (x) { e = {}; }
	return { enabled: e.enabled !== false, skidMarks: e.skidMarks !== false, smoke: e.smoke !== false, cameraShake: e.cameraShake !== false, speedFov: e.speedFov !== false };
}

// surface tints (0 tarmac, 1 dirt, 2 grass)
const MARK_TINT = [[0.09, 0.075, 0.06], [0.49, 0.4, 0.27], [0.25, 0.2, 0.11]];
const MARK_ALPHA = [0.62, 0.42, 0.6];
const PUFF_TINT = [[0.91, 0.89, 0.86], [0.78, 0.68, 0.52], [0.5, 0.45, 0.27]];
const PUFF_OPACITY = [0.3, 0.5, 0.6];
const PUFF_LIFE = [1.1, 1.2, 0.8];
const PUFF_GROW = [3, 2.6, 2];

const MARK_VS = [
	'attribute float alpha;', 'attribute vec3 tint;', 'varying float vA;', 'varying vec3 vT;',
	'void main() { vA = alpha; vT = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
].join('\n');
const MARK_FS = [
	'varying float vA;', 'varying vec3 vT;',
	'void main() { if (vA < 0.004) discard; gl_FragColor = vec4(vT, vA); }',
].join('\n');
const PUFF_VS = [
	'attribute float size;', 'attribute float alpha;', 'attribute vec3 tint;', 'uniform float uScale;', 'varying float vA;', 'varying vec3 vT;',
	'void main() {',
	'  vA = alpha; vT = tint;',
	'  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
	'  gl_Position = projectionMatrix * mv;',
	'  gl_PointSize = alpha > 0.0 ? min(256.0, size * uScale / max(0.2, -mv.z)) : 0.0;',
	'}',
].join('\n');
const PUFF_FS = [
	'varying float vA;', 'varying vec3 vT;',
	'void main() { vec2 d = gl_PointCoord - vec2(0.5); float r = dot(d, d) * 4.0; if (r > 1.0) discard; float f = 1.0 - r; gl_FragColor = vec4(vT, vA * f * f); }',
].join('\n');

interface Track { head: number; joined: boolean; lx: number; lz: number; }

export class DriveFx
{
	public updateOrder: number = 4.3;   // after CameraOperator (4) and camera collision (4.2), before first person (4.5)
	public world: any;
	public car: any = null;
	public seenAt = -1;
	public settings: DriveFxSettings;
	public stats = { marks: 0, puffs: 0, frames: 0 };
	// skid marks
	public marks: THREE.Mesh = null;
	private mLen = 256;
	private mPos: Float32Array; private mAlpha: Float32Array; private mTint: Float32Array;
	private tracks: Track[] = [];
	private mDirty = false;
	// smoke
	public smoke: THREE.Points = null;
	private N = 64;
	private pPos: Float32Array; private pSize: Float32Array; private pAlpha: Float32Array; private pTint: Float32Array;
	private pLife: Float32Array; private pMax: Float32Array; private pVel: Float32Array; private pBase: Float32Array; private pGrow: Float32Array; private pOp: Float32Array;
	private nextPuff = 0; private alive = 0;
	private smokeMat: any = null;
	// camera
	private fovApplied = 0; private fovWritten = -1; private kick = 0; private lastImpactCount = 0; private time = 0;
	private low = false;
	private frame = 0;

	constructor(world: any)
	{
		this.world = world;
		this.settings = readFxSettings();
		this.low = isLowPreset(world);
		if (this.low) { this.mLen = 120; this.N = 28; }
		const scene = world && world.graphicsWorld;
		// skid marks: 4 ribbons in one geometry
		const R = 4, L = this.mLen;
		this.mPos = new Float32Array(R * L * 2 * 3);
		this.mAlpha = new Float32Array(R * L * 2);
		this.mTint = new Float32Array(R * L * 2 * 3);
		const index: number[] = [];
		for (let r = 0; r < R; r++)
			for (let i = 0; i < L - 1; i++) { const a = (r * L + i) * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(this.mPos, 3).setUsage(THREE.DynamicDrawUsage));
		g.setAttribute('alpha', new THREE.BufferAttribute(this.mAlpha, 1).setUsage(THREE.DynamicDrawUsage));
		g.setAttribute('tint', new THREE.BufferAttribute(this.mTint, 3).setUsage(THREE.DynamicDrawUsage));
		g.setIndex(index);
		const mm = new THREE.ShaderMaterial({ vertexShader: MARK_VS, fragmentShader: MARK_FS, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
		this.marks = new THREE.Mesh(g, mm);
		this.marks.frustumCulled = false; this.marks.visible = false; this.marks.name = 'realismSkidMarks';
		(this.marks as any).renderOrder = 1;
		for (let r = 0; r < R; r++) this.tracks.push({ head: 0, joined: false, lx: 0, lz: 0 });
		// smoke
		const N = this.N;
		this.pPos = new Float32Array(N * 3); this.pSize = new Float32Array(N); this.pAlpha = new Float32Array(N); this.pTint = new Float32Array(N * 3);
		this.pLife = new Float32Array(N); this.pMax = new Float32Array(N); this.pVel = new Float32Array(N * 3); this.pBase = new Float32Array(N); this.pGrow = new Float32Array(N); this.pOp = new Float32Array(N);
		const pg = new THREE.BufferGeometry();
		pg.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
		pg.setAttribute('size', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
		pg.setAttribute('alpha', new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage));
		pg.setAttribute('tint', new THREE.BufferAttribute(this.pTint, 3).setUsage(THREE.DynamicDrawUsage));
		this.smokeMat = new THREE.ShaderMaterial({ vertexShader: PUFF_VS, fragmentShader: PUFF_FS, uniforms: { uScale: { value: 400 } }, transparent: true, depthWrite: false });
		this.smoke = new THREE.Points(pg, this.smokeMat);
		this.smoke.frustumCulled = false; this.smoke.visible = false; this.smoke.name = 'realismTyreSmoke';
		if (scene) { scene.add(this.marks); scene.add(this.smoke); }
	}

	/** Car.update calls this every frame the player drives on the realistic model. */
	public drivenBy(car: any): void { this.car = car; this.seenAt = this.frame; }

	private mark(r: number, x: number, y: number, z: number, sx: number, sz: number, alpha: number, surf: number, on: boolean): void
	{
		const tr = this.tracks[r];
		if (!on) { tr.joined = false; return; }
		const dx = x - tr.lx, dz = z - tr.lz;
		const moved = Math.sqrt(dx * dx + dz * dz);
		if (tr.joined && moved < 0.22) return;
		if (moved > 6) tr.joined = false;
		tr.lx = x; tr.lz = z;
		const L = this.mLen, base = r * L;
		if (!tr.joined) tr.head = (tr.head + 1) % L;
		const i = tr.head, next = (i + 1) % L, after = (next + 1) % L;
		const p = (base + i) * 6;
		this.mPos[p] = x + sx; this.mPos[p + 1] = y; this.mPos[p + 2] = z + sz;
		this.mPos[p + 3] = x - sx; this.mPos[p + 4] = y; this.mPos[p + 5] = z - sz;
		const a = tr.joined ? alpha : 0;
		this.mAlpha[(base + i) * 2] = this.mAlpha[(base + i) * 2 + 1] = a;
		const tint = MARK_TINT[surf];
		for (let k = 0; k < 2; k++) { const q = ((base + i) * 2 + k) * 3; this.mTint[q] = tint[0]; this.mTint[q + 1] = tint[1]; this.mTint[q + 2] = tint[2]; }
		// the point after the head sits on the head (nothing drawn to it), the one after fades the tail
		const pn = (base + next) * 6;
		for (let k = 0; k < 6; k++) this.mPos[pn + k] = this.mPos[p + k];
		this.mAlpha[(base + next) * 2] = this.mAlpha[(base + next) * 2 + 1] = 0;
		this.mAlpha[(base + after) * 2] = this.mAlpha[(base + after) * 2 + 1] = 0;
		tr.head = next; tr.joined = true;
		this.mDirty = true;
		this.stats.marks++;
	}

	private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, surf: number): void
	{
		const i = this.nextPuff;
		this.nextPuff = (i + 1) % this.N;
		const life = PUFF_LIFE[surf] * (0.7 + Math.random() * 0.6);
		this.pLife[i] = life; this.pMax[i] = life;
		this.pPos[i * 3] = x; this.pPos[i * 3 + 1] = y; this.pPos[i * 3 + 2] = z;
		this.pVel[i * 3] = vx; this.pVel[i * 3 + 1] = vy; this.pVel[i * 3 + 2] = vz;
		this.pBase[i] = size; this.pGrow[i] = PUFF_GROW[surf]; this.pOp[i] = PUFF_OPACITY[surf];
		const t = PUFF_TINT[surf];
		this.pTint[i * 3] = t[0]; this.pTint[i * 3 + 1] = t[1]; this.pTint[i * 3 + 2] = t[2];
		this.stats.puffs++;
	}

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		this.frame++;
		const dt = Math.min(0.1, Math.max(0, timeStep || 0));
		this.time += dt;
		const st = this.settings;
		const car = this.car;
		const driving = !!car && this.frame - this.seenAt <= 2 && st.enabled;
		const drv = driving && car.realismPhysics ? car.realismPhysics.drive : null;
		if (drv && drv.active)
		{
			this.stats.frames++;
			const v = car.collision.velocity;
			for (let r = 0; r < drv.wheels.length && r < 4; r++)
			{
				const w = drv.wheels[r];
				const contact = w.inContact;
				const moving = Math.abs(w.vz) + Math.abs(w.vx);
				const scrub = Math.min(1, Math.max(0, (w.slip - 1.35) / 2.2));
				if (st.skidMarks)
				{
					const surf = w.surface;
					const on = contact && moving > 0.6 && (surf === 0 ? w.slip > 1.4 : (w.slip > 1.1 || !this.low));
					const alpha = MARK_ALPHA[surf] * (surf === 0 ? Math.min(1, 0.3 + scrub) : Math.min(1, 0.35 + scrub * 0.8));
					this.mark(r, w.cx, w.cy + 0.02, w.cz, w.lx * 0.08, w.lz * 0.08, alpha, surf, on);
				}
				if (st.smoke && contact && moving > 1)
				{
					const surf = w.surface;
					let rate = surf === 0 ? scrub * 16 : scrub * 24 + (this.low ? 0 : Math.min(1, moving / 30) * 3);
					if (this.low) rate *= 0.5;
					let count = rate * dt;
					while (count > 0)
					{
						if (Math.random() < count)
						{
							const back = w.spin * w.r * 0.12;
							this.puff(w.cx, w.cy + 0.12, w.cz, v.x * 0.1 - back * w.ax + (Math.random() - 0.5) * 1.2, (surf === 0 ? 0.5 : 0.8) + Math.random() * 0.8,
								v.z * 0.1 - back * w.az + (Math.random() - 0.5) * 1.2, 0.35 + Math.random() * 0.3 + scrub * 0.3, surf);
						}
						count -= 1;
					}
				}
			}
		}
		else
		{
			for (let r = 0; r < 4; r++) this.tracks[r].joined = false;
		}
		// marks upload
		if (this.mDirty)
		{
			const g: any = this.marks.geometry;
			g.attributes.position.needsUpdate = true; g.attributes.alpha.needsUpdate = true; g.attributes.tint.needsUpdate = true;
			this.marks.visible = true;
			this.mDirty = false;
		}
		// smoke step
		let alive = 0;
		const drag = Math.max(0, 1 - 1.8 * dt);
		for (let i = 0; i < this.N; i++)
		{
			if (this.pLife[i] <= 0) { if (this.pAlpha[i] !== 0) { this.pAlpha[i] = 0; this.pSize[i] = 0; } continue; }
			this.pLife[i] -= dt;
			const i3 = i * 3;
			this.pPos[i3] += this.pVel[i3] * dt; this.pPos[i3 + 1] += this.pVel[i3 + 1] * dt; this.pPos[i3 + 2] += this.pVel[i3 + 2] * dt;
			this.pVel[i3] *= drag; this.pVel[i3 + 1] *= drag; this.pVel[i3 + 2] *= drag;
			const t = Math.max(0, this.pLife[i] / this.pMax[i]);
			this.pSize[i] = this.pBase[i] * (1 + (1 - t) * this.pGrow[i]);
			this.pAlpha[i] = this.pLife[i] > 0 ? t * t * this.pOp[i] : 0;
			alive++;
		}
		if (alive > 0 || this.alive > 0)
		{
			const g: any = this.smoke.geometry;
			g.attributes.position.needsUpdate = true; g.attributes.size.needsUpdate = true; g.attributes.alpha.needsUpdate = true; g.attributes.tint.needsUpdate = true;
			const cam = this.world && this.world.camera, ren = this.world && this.world.renderer;
			const hpx = ren && ren.domElement ? ren.domElement.height : 720;
			if (cam && cam.projectionMatrix) this.smokeMat.uniforms.uScale.value = hpx * 0.5 * cam.projectionMatrix.elements[5];
		}
		this.smoke.visible = alive > 0;
		this.alive = alive;
		this.camera(drv && drv.active ? drv : null, car, dt);
	}

	/** Shake (rotation, rebuilt every frame by the CameraOperator's lookAt) and speed FOV. */
	private camera(drv: any, car: any, dt: number): void
	{
		const cam = this.world && this.world.camera;
		if (!cam) return;
		const st = this.settings;
		const fp = !!(car && car.firstPerson);
		// someone else (story camera, first person FOV) changed the FOV: their value is the base now
		if (this.fovWritten >= 0 && Math.abs(cam.fov - this.fovWritten) > 0.001) this.fovApplied = 0;
		let want = 0;
		if (drv && st.speedFov && !fp)
		{
			const s = Math.abs(drv.forwardSpeed);
			const k = Math.min(1, Math.max(0, (s - 15) / 30));
			want = 7 * k * k * (3 - 2 * k);
		}
		const next = this.fovApplied + (want - this.fovApplied) * Math.min(1, dt * 2.5);
		if (Math.abs(next - this.fovApplied) > 0.005 || (want === 0 && this.fovApplied !== 0))
		{
			const nv = Math.abs(next) < 0.01 && want === 0 ? 0 : next;
			cam.fov += nv - this.fovApplied;
			this.fovApplied = nv;
			if (typeof cam.updateProjectionMatrix === 'function') cam.updateProjectionMatrix();
		}
		this.fovWritten = this.fovApplied !== 0 ? cam.fov : -1;
		if (!drv || !st.cameraShake || fp) { this.kick = 0; return; }
		// hits
		const ic = car.realismImpactCount || 0;
		if (ic !== this.lastImpactCount) { this.lastImpactCount = ic; this.kick = Math.min(1, this.kick + Math.min(1, (car.realismLastImpact || 0) / 12)); }
		this.kick *= Math.max(0, 1 - dt * 5);
		let slide = 0;
		for (let i = 0; i < drv.wheels.length; i++) if (drv.wheels[i].inContact && drv.wheels[i].slip > slide) slide = drv.wheels[i].slip;
		const sp = Math.min(1, Math.abs(drv.forwardSpeed) / 50);
		const amp = sp * sp * 0.0025 + Math.min(1, Math.max(0, slide - 1.2) / 2) * 0.004 * Math.min(1, Math.abs(drv.forwardSpeed) / 8) + this.kick * 0.02;
		if (amp < 1e-5) return;
		const t = this.time;
		const nx = Math.sin(t * 37.1) * 0.6 + Math.sin(t * 23.3 + 1.7) * 0.4;
		const ny = Math.sin(t * 31.7 + 0.5) * 0.6 + Math.sin(t * 19.9 + 2.3) * 0.4;
		cam.rotateX(nx * amp);
		cam.rotateY(ny * amp * 0.6);
		cam.updateMatrixWorld();
	}

	public clear(): void
	{
		this.mAlpha.fill(0);
		for (let r = 0; r < 4; r++) { this.tracks[r].joined = false; this.tracks[r].head = 0; }
		this.pLife.fill(0);
		this.mDirty = true;
	}
}

/** Creates the effects once per world (lazily, the first time the player drives on the realistic model). */
export function ensureDriveFx(world: any, car: any): DriveFx
{
	if (!world) return null;
	let fx: DriveFx = world.realismDriveFx;
	if (!fx)
	{
		const st = readFxSettings();
		if (!st.enabled) return null;
		try { fx = new DriveFx(world); } catch (e) { console.warn('[Realism] drive effects failed', e); world.realismDriveFx = null; return null; }
		world.realismDriveFx = fx;
		if (typeof world.registerUpdatable === 'function') world.registerUpdatable(fx);
	}
	fx.drivenBy(car);
	return fx;
}

/** world.realismDriving */
export function drivingApi(world: any): any
{
	return {
		get(): any { const s = readDriveSettings(); const cp = world && world.realismCarPhysics ? world.realismCarPhysics.get() : {}; return { realisticHandling: s.realisticHandling, assists: s.assists, gearbox: s.gearbox, abs: cp.abs, tractionControl: cp.tc, effects: readFxSettings() }; },
		set(o: any): void
		{
			if (!o) return;
			const p: any = {};
			if (typeof o.realisticHandling === 'boolean') p.realisticHandling = o.realisticHandling;
			if (o.assists === 'off' || o.assists === 'normal' || o.assists === 'full') p.assists = o.assists;
			if (o.gearbox === 'auto' || o.gearbox === 'manual') p.gearbox = o.gearbox;
			setDriveSettings(p); saveDriveSettings();
			if ((typeof o.abs === 'boolean' || typeof o.tractionControl === 'boolean') && world && world.realismCarPhysics) world.realismCarPhysics.setAssists({ abs: o.abs, tc: o.tractionControl });
		},
		/** The car the player drives: gear, rpm, km/h, traction control, surfaces. */
		info(): any { const fx = world && world.realismDriveFx; const car = fx && fx.car; const d = car && car.realismPhysics && car.realismPhysics.drive; return d && d.active ? d.info() : null; },
		get fx(): any { return world ? world.realismDriveFx : null; },
	};
}
