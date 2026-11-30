/*
 * RealismVipDancer.ts
 * -------------------
 * [M] A dancer in every private VIP room on club floor 2 (each room: one couch, one pole).
 *
 *  - Models: every female character glb in `models` (female.glb, female-athlete.glb; RealismNPCs.loadSharedModel,
 *    same files and cache the civilians use), assigned per room so neighbouring rooms differ.
 *  - [P] Look = the model's own texture, exactly like the civilians / the player: one material per model built the
 *    RealismNPCs way (Lambert on the lambert preset, else Phong shininess 0, { map, skinning }), NO vertex colours.
 *    v39-v41 painted vertex colours by bone into an outfit and drew the body WITHOUT its texture: that was the flat
 *    white face / arms and the pink / red blocks. Per-room variation is the model, the height (+-4%) and,
 *    optionally (`tint` > 0), a tinted CLONE of the material; the shared NPC / player materials are never touched.
 *  - [P] LOD (RealismCharLod): the glbs are 300k triangles each. Bodies share one geometry per model and LOD
 *    (the model's vertex buffers + a clustered index): `lod.near` for the dancer in your room / a private dance,
 *    `lod.far` for dancers seen from the hall. Visibility: only on floor 2 of the club you are in; inside a VIP
 *    room only that room's dancer is drawn (the next-door rooms' dancers stay spawned but hidden, so walking in
 *    never pops); in the hall at most `hallVisible` (far LOD). Hidden dancers are not posed.
 *  - [O] Size: exactly the NPC / player path: scale = (height / Box3.setFromObject(gltf.scene) height) * scale,
 *    scale 0.01 for these glbs (their armature node is scaled 0.01 while the inverse bind matrices undo it, so the
 *    GPU-skinned body is already metre sized). Skin attributes are read with getX()/getW() (r113 GLTFLoader gives
 *    InterleavedBufferAttributes, whose .array is the WHOLE interleaved buffer), frustumCulled = false.
 *  - [O] Idle (RealismVipIdle via `driver`) and the walk-up menu / love meter (RealismVipLove via `spotHook`).
 *  - Dance: procedural and tasteful: a rhythmic squat-and-bounce groove with a forward lean, a little hip
 *    sway, arm swings and a head nod. The bounce follows the club music (clubs.bpm, 124) loosely: each
 *    dancer gets a slightly different tempo factor and phase, and every 8 beats she switches between two
 *    moves. Bones are driven in model space (rest-pose conjugation), so the odd local axes of the legs in
 *    female.glb don't matter.
 *  - Placement: room frame = origin at the pole, +z pointing from the pole to the couch. offset [x, y, z]
 *    is in that frame, rotationDeg 0 faces the couch. Applies to every VIP room, optionally per room.
 *  - Performance: dancers exist only while the player is on floor 2 of that club (ClubRuntime lazy floor
 *    visible) and within `range` metres; at most `maxSpawned` (nearest first), pooled. The dancer in the
 *    player's room animates every frame, the others every `reducedRate` frames.
 *  - [E] "Tip $20": economy spend (card, then cash), logged to the club ledger as income (tips).
 *
 * config clubs.vipDancer = { enabled: true, models: [{ path, height, scale }], offset: [0, 0, 0.55],
 *   rotationDeg: 0, scale: 0.01, heightVariation: 0.04, menuRange: 1.8, bpmSync: true, range: 20, maxSpawned: 4, reducedRate: 3, tip: 20,
 *   lod: { near: 160, far: 60, uvGrid: 32 } (0 = full mesh), hallVisible: 2, adjacent: true, tint: 0,
 *   outfit: { top: [r,g,b], jacket, pants, boots, hair } (stand-in figure; `legacyPaint: true` = the old v41 vertex-colour look) }
 * localStorage 'realism.vipDancer.v1' = { v: 1, offset: [x, y, z], rotationDeg, rooms: { '<club>:<room>': { offset, rotationDeg } } }
 * console: realismClubs.editDancer(), realismClubs.setDancerOffset(x, y, z, rotDeg[, perRoom]),
 *   realismClubs.getDancerOffset(), realismClubs.resetDancerOffset(), realismClubs.vipDancers (stats)
 * Placement mode keys: Arrows / WASD nudge (camera-relative; Shift = fine), Q / E rotate, PageUp / PageDown
 *   height, P toggles "this room only", R resets, Enter saves, Esc cancels. Uses realismSetUIBlocking('vipDancer', on).
 */

import * as THREE from 'three';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { loadSharedModel } from './RealismNPCs';
import { clusterLod, lodBorders, trisOf } from './RealismCharLod';   // [P]

export const VIP_DANCER_LS = 'realism.vipDancer.v1';
export const VIP_DANCER_DEFAULTS = {
	enabled: true,
	model: 'build/assets/characters/female.glb',   // legacy single model (used when `models` is empty)
	// [O] every female character glb of the game (no male models). height = standing metres, scale = the NPC-path
	// scale (0.01 for these glbs: their armature node is scaled 0.01). Rooms get them in turn, neighbours differ.
	models: [
		{ path: 'build/assets/characters/female.glb', height: 1.68, scale: 0.01 },
		{ path: 'build/assets/characters/female-athlete.glb', height: 1.70, scale: 0.01 },
	] as any[],
	offset: [0, 0, 0.55],
	rotationDeg: 0,
	scale: 0.01,              // [O] owner: 0.01 (applied like RealismNPCs / Character: height / Box3 height * scale)
	heightVariation: 0.04,    // [O] +- per room
	menuRange: 1.8,           // [O] walk-up menu radius (m)
	minHeight: 1.6,           // [O] standing height limits (m) after the variation
	maxHeight: 1.75,
	bpmSync: true,
	range: 20,
	maxSpawned: 4,
	reducedRate: 3,
	tip: 20,
	lod: { near: 160, far: 60, uvGrid: 32 } as any,   // [P] RealismCharLod grid cells (0 = full 300k-triangle mesh)
	hallVisible: 2,           // [P] dancers drawn (far LOD) while you are in the floor-2 hall
	adjacent: true,           // [P] keep the next-door rooms' dancers spawned (hidden) for a seamless walk-in
	tint: 0,                  // [P] 0..1 per-room material tint (a CLONED material); 0 = exactly the NPC look
	legacyPaint: false,       // [P] true = the v41 painted vertex-colour outfit (no texture)
	outfit: { top: [0.95, 0.12, 0.5], jacket: [0.07, 0.06, 0.09], pants: [0.09, 0.07, 0.12], boots: [0.05, 0.04, 0.05], hair: [0.16, 0.09, 0.06], skin: [0.86, 0.66, 0.54] },
};

const OWNER = 'vipDancer';
const DEG = Math.PI / 180;

function lsGet(key: string): any
{
	try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
	catch (e) { return null; }
}
function lsSet(key: string, v: any): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* quota */ }
}
function num(v: any, d: number): number { const n = Number(v); return isFinite(n) ? n : d; }
function hash01(x: number): number { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
function vec3(v: any, d: number[]): number[] { return Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d.slice(); }

export interface DancerPlacement { offset: number[]; rotationDeg: number; }

// ===================================================================================== rig

const BONES = ['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot', 'Spine02', 'Spine01', 'Spine',
	'neck', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand'];

interface RigBone { b: THREE.Bone; rest: THREE.Quaternion; W: THREE.Quaternion; Wi: THREE.Quaternion; }

/** Procedural dance driver for one female.glb clone (or a stand-in when there are no bones). */
export class DancerRig
{
	public root: THREE.Group;
	public bones: { [name: string]: RigBone } = {};
	public frames = 0;
	public lastDrop = 0;
	public model: THREE.Object3D = null;       // [N] the skinned model under root (null for a stand-in)
	public hipsRest = new THREE.Vector3();
	public hipsDown = new THREE.Vector3();     // local hips delta for 1 m down (model space)
	public hipsBack = new THREE.Vector3();     // local hips delta for 1 m along model -z
	public hipsSide = new THREE.Vector3();     // local hips delta for 1 m along model +x
	private standIn: THREE.Object3D = null;
	private q = new THREE.Quaternion();
	private q2 = new THREE.Quaternion();
	private e = new THREE.Euler();
	public L1 = 0.36;
	public L2 = 0.38;

	constructor(root: THREE.Group, model: THREE.Object3D, standIn?: THREE.Object3D)
	{
		this.root = root;
		this.standIn = standIn || null;
		this.model = model || null;
		if (!model) return;
		model.updateMatrixWorld(true);
		const rootInv = new THREE.Matrix4().getInverse(model.matrixWorld);
		const tmpM = new THREE.Matrix4(), pos = new THREE.Vector3(), sc = new THREE.Vector3();
		const byName: { [n: string]: THREE.Bone } = {};
		model.traverse((o: any) => { if (o.isBone && !byName[o.name]) byName[o.name] = o; });
		for (let i = 0; i < BONES.length; i++)
		{
			const b = byName[BONES[i]];
			if (!b) continue;
			tmpM.multiplyMatrices(rootInv, b.matrixWorld);
			const W = new THREE.Quaternion();
			tmpM.decompose(pos, W, sc);
			W.normalize();
			this.bones[BONES[i]] = { b: b, rest: b.quaternion.clone(), W: W, Wi: W.clone().inverse() };
		}
		const hips = byName.Hips;
		if (hips)
		{
			this.hipsRest.copy(hips.position);
			const pm = new THREE.Matrix4().multiplyMatrices(rootInv, hips.parent.matrixWorld);
			const m3 = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().getInverse(pm));
			this.hipsDown.set(0, -1, 0).applyMatrix3(m3);
			this.hipsBack.set(0, 0, -1).applyMatrix3(m3);
			this.hipsSide.set(1, 0, 0).applyMatrix3(m3);
			// leg lengths from the rest pose (metres, model space)
			const wp = (n: string) => { const o = byName[n]; const v = new THREE.Vector3(); if (o) v.setFromMatrixPosition(tmpM.multiplyMatrices(rootInv, o.matrixWorld)); return v; };
			if (byName.LeftUpLeg && byName.LeftLeg && byName.LeftFoot)
			{
				this.L1 = Math.max(0.2, wp('LeftUpLeg').distanceTo(wp('LeftLeg')));
				this.L2 = Math.max(0.2, wp('LeftLeg').distanceTo(wp('LeftFoot')));
			}
		}
	}

	public get rigged(): boolean { return !!this.bones.Hips; }

	/** [N] Every driven bone back to its rest pose (hips position too). */
	public resetRest(): void
	{
		for (const n in this.bones) if (this.bones.hasOwnProperty(n)) this.bones[n].b.quaternion.copy(this.bones[n].rest);
		if (this.bones.Hips) this.bones.Hips.b.position.copy(this.hipsRest);
	}

	/** Rotates bone n by the model-space delta (Euler XYZ, radians) relative to its parent, from the rest pose. */
	public rot(n: string, x: number, y: number, z: number): void
	{
		const r = this.bones[n];
		if (!r) return;
		this.e.set(x, y, z, 'XYZ');
		this.q.setFromEuler(this.e);
		// local = rest * W^-1 * D * W
		this.q2.copy(r.Wi).multiply(this.q).multiply(r.W);
		r.b.quaternion.copy(r.rest).multiply(this.q2);
	}

	/** [P] Adds a model-space delta rotation on top of the bone's current pose (head look-at). */
	public addRot(n: string, x: number, y: number, z: number): void
	{
		const r = this.bones[n];
		if (!r) return;
		this.e.set(x, y, z, 'XYZ');
		this.q.setFromEuler(this.e);
		this.q2.copy(r.Wi).multiply(this.q).multiply(r.W);
		r.b.quaternion.multiply(this.q2);
	}

	/**
	 * Poses the dancer for beat position `beat` (beats since start, fractional) and time t (seconds).
	 * v: variation seed 0..1. Returns the hip drop (m) for tests.
	 */
	public pose(beat: number, t: number, v: number): number
	{
		this.frames++;
		const TAU = Math.PI * 2;
		const ph = beat - Math.floor(beat);
		// a bounce per beat: quick drop on the beat, softer rise (loose, not mechanical)
		const bounce = Math.pow(0.5 + 0.5 * Math.cos(TAU * ph), 1.6);           // 1 on the beat, 0 between
		const bar = Math.floor(beat / 8);
		const moveB = (bar % 2 === 1) ? 1 : 0;
		const mb = (beat / 8) - bar;                                              // blend in/out over a beat at the bar edges
		const blendB = moveB ? Math.min(1, mb * 8, (1 - mb) * 8) : 0;
		const half = Math.sin(TAU * beat * 0.5);                                  // left / right every other beat
		const amp = 0.85 + 0.3 * v;
		if (!this.rigged)
		{
			if (this.standIn) { this.standIn.position.y = -0.12 * bounce * amp; this.standIn.rotation.y = 0.25 * half; }
			this.lastDrop = 0.12 * bounce * amp;
			return this.lastDrop;
		}
		// legs: squat depth (thigh angle th, shin angle ph2 back from vertical)
		const th = (0.42 + 0.06 * v) + 0.2 * bounce * amp - 0.06 * blendB;
		const sh = th * 0.92;
		const L1 = this.L1, L2 = this.L2;
		const drop = L1 * (1 - Math.cos(th)) + L2 * (1 - Math.cos(sh));
		const back = L1 * Math.sin(th) - L2 * Math.sin(sh);                        // keeps the feet planted
		const sway = (0.035 + 0.03 * blendB) * half;                                // weight shift side to side
		const H = this.bones.Hips;
		H.b.position.copy(this.hipsRest)
			.addScaledVector(this.hipsDown, drop)
			.addScaledVector(this.hipsBack, back + 0.03)
			.addScaledVector(this.hipsSide, sway);
		this.rot('Hips', 0, 0.12 * half * blendB, -0.05 * half - 0.05 * half * blendB);
		const turn = 0.22;                      // knees out over the toes
		const abd = 0.13;
		this.rot('LeftUpLeg', -th, turn, abd + 0.05 * half);
		this.rot('RightUpLeg', -th, -turn, -abd + 0.05 * half);
		this.rot('LeftLeg', th + sh, 0, 0);
		this.rot('RightLeg', th + sh, 0, 0);
		this.rot('LeftFoot', -sh + 0.05, -turn * 0.6, -abd * 0.8);
		this.rot('RightFoot', -sh + 0.05, turn * 0.6, abd * 0.8);
		// torso: forward lean that deepens on the beat, a little chest bounce
		const lean = 0.2 + 0.08 * bounce;
		this.rot('Spine02', lean * 0.5, -0.06 * half * blendB, 0.04 * half);
		this.rot('Spine01', lean * 0.3, -0.05 * half * blendB, 0.03 * half);
		this.rot('Spine', lean * 0.2 - 0.04 * bounce, 0, 0.02 * half);
		this.rot('neck', -lean * 0.55, 0.05 * Math.sin(t * 0.7 + v * 6), 0);
		this.rot('Head', -0.08 + 0.07 * bounce, 0.12 * Math.sin(TAU * beat / 4 + v * 3), -0.04 * half);
		// arms: move A = loose arm pump in front, move B = one hand up, swapping every other bar
		const pump = 0.5 + 0.5 * Math.sin(TAU * (beat + 0.25));
		const upL = blendB * (bar % 4 === 1 ? 1 : 0), upR = blendB * (bar % 4 === 3 ? 1 : 0);
		this.rot('LeftArm', -0.55 - 0.25 * pump - 1.6 * upL, 0, -0.18 + 1.0 * upL);
		this.rot('RightArm', -0.55 - 0.25 * (1 - pump) - 1.6 * upR, 0, 0.18 - 1.0 * upR);
		this.rot('LeftForeArm', -1.0 - 0.3 * pump + 0.6 * upL, 0, 0);
		this.rot('RightForeArm', -1.0 - 0.3 * (1 - pump) + 0.6 * upR, 0, 0);
		this.rot('LeftHand', 0, 0, 0.2 * Math.sin(TAU * beat));
		this.rot('RightHand', 0, 0, -0.2 * Math.sin(TAU * beat));
		this.lastDrop = drop;
		return drop;
	}
}

// ===================================================================================== dancers

export interface RoomSlot
{
	priv?: boolean;           // [N] a private dance drives this dancer (VipPrivateDance): no groove, no tip, kept spawned
	club: any;                // Club (RealismClubs)
	ci: number;
	ri: number;
	room: any;                // { pole, couch, door } CPoints
	yaw: number;              // room frame yaw (pole -> couch)
	root: THREE.Group;
	rig: DancerRig;
	beat0: number;
	bpmMul: number;
	v: number;
	acc: number;
	tick: number;
	spot: any;                // IllegalCore interactable
	pos: THREE.Vector3;
	look?: DancerLook;         // [O] model, colours, height of this room's dancer
	mi?: number;               // [O] model index of the current body (-1 stand-in)
	body?: Pooled;             // [O] the pooled body in use
	idle?: any;                // [O] idle state (RealismVipIdle)
	name?: string;             // [O] her stage name
	hw?: number;               // [P] room half width (side axis) / half depth (pole -> couch axis), metres
	hd?: number;
	adj?: RoomSlot[];          // [P] next-door rooms (same club, same side of the hall)
	shown?: boolean;           // [P] drawn this tick
	lod?: number;              // [P] 0 near, 1 far
	d2?: number;
}

/** [O] One dancer's look: which model, outfit colours, hair, skin tone and height factor. */
export interface DancerLook { model: number; top: number[]; jacket: number[]; pants: number[]; boots: number[]; hair: number[]; skin: number[]; height: number; }

export interface ModelRec { def: any; state: number; base: THREE.Object3D; fit: number; minY: number; skinH: number; boxH: number; regions: Uint8Array; attrs: { [k: string]: any }; index: any; groups: any[];
	mat?: THREE.Material; tinted?: { [k: string]: THREE.Material }; geoms?: THREE.BufferGeometry[]; borders?: Uint8Array; tris?: number[]; srcMat?: any; sk?: any; }

interface Pooled { root: THREE.Group; rig: DancerRig; mi: number; lookKey: string; geom: THREE.BufferGeometry; mesh?: any; lod?: number; }

// [O] palettes (clubwear, fully clothed)
const TOPS = [[0.95, 0.12, 0.5], [0.1, 0.5, 0.95], [0.1, 0.72, 0.45], [0.95, 0.72, 0.12], [0.85, 0.1, 0.12], [0.55, 0.2, 0.85], [0.95, 0.95, 0.95], [0.05, 0.8, 0.82]];
const JACKETS = [[0.07, 0.06, 0.09], [0.08, 0.1, 0.24], [0.36, 0.05, 0.1], [0.9, 0.9, 0.92], [0.25, 0.25, 0.28], [0.42, 0.26, 0.15]];
const PANTS = [[0.09, 0.07, 0.12], [0.12, 0.17, 0.32], [0.3, 0.18, 0.1], [0.85, 0.85, 0.88], [0.2, 0.05, 0.09]];
const BOOTS = [[0.05, 0.04, 0.05], [0.9, 0.9, 0.9], [0.42, 0.1, 0.16], [0.26, 0.15, 0.08]];
const HAIR = [[0.16, 0.09, 0.06], [0.05, 0.04, 0.04], [0.55, 0.35, 0.15], [0.86, 0.72, 0.42], [0.52, 0.12, 0.08], [0.62, 0.62, 0.65], [0.75, 0.2, 0.5]];
const SKIN = [[0.96, 0.8, 0.69], [0.87, 0.67, 0.54], [0.76, 0.55, 0.4], [0.62, 0.43, 0.3], [0.46, 0.31, 0.21], [0.34, 0.23, 0.16]];
const NAMES = ['Aaliyah', 'Bianca', 'Chanel', 'Destiny', 'Gia', 'Jade', 'Kayla', 'Luna', 'Mia', 'Nova', 'Raven', 'Sasha', 'Tiana', 'Valentina', 'Zara', 'Imani'];

export class VipDancers
{
	public cfg: any;
	public stats = { spawned: 0, despawned: 0, animatedFull: 0, animatedReduced: 0, tips: 0, loads: 0, maxAlive: 0, repaints: 0, autoFit: 0, shown: 0, tris: 0, draws: 0, hiddenSkipped: 0, lodMs: 0 };
	/** [P] the VIP room the player stands in (4 Hz), or null */
	public mine: RoomSlot = null;
	private want: RoomSlot[] = [];
	public slots: RoomSlot[] = [];
	public placement: DancerPlacement;
	public rooms: { [key: string]: DancerPlacement } = {};
	public t = 0;
	public modelState = 0;      // 0 not requested, 1 loading, 2 ready, 3 failed (stand-ins)
	public editing: RoomSlot = null;
	/** [N] extra info line under the tip prompt (VipPrivateDance: "Sit on the couch for a private dance"), or null */
	public offerHint: (s: RoomSlot) => string = null;
	private core: any;
	private clubs: any;
	private pools: { [mi: string]: Pooled[] } = {};
	private alive: RoomSlot[] = [];
	public models: ModelRec[] = [];
	private mat: THREE.Material = null;
	/** [O] idle driver (RealismVipIdle): poses a slot instead of the groove; returns false to fall back. */
	public driver: { pose: (s: RoomSlot, dt: number, full: boolean) => boolean } = null;
	/** [O] walk-up spot override (RealismVipLove): prompt items + action. */
	public spotHook: { items: (s: RoomSlot) => any[]; act: (s: RoomSlot) => void } = null;
	private tmp = new THREE.Vector3();
	private acc = 0;
	private editBackup: { placement: DancerPlacement; rooms: any } = null;
	private editPerRoom = false;
	private hint: HTMLElement = null;
	private keyFn: (e: KeyboardEvent) => void = null;

	constructor(core: any, clubs: any)
	{
		this.core = core;
		this.clubs = clubs;
		const user = (clubs && clubs.cfg && clubs.cfg.vipDancer) || {};
		const c: any = {};
		for (const k in VIP_DANCER_DEFAULTS) if (VIP_DANCER_DEFAULTS.hasOwnProperty(k)) c[k] = (VIP_DANCER_DEFAULTS as any)[k];
		for (const k in user) if (user.hasOwnProperty(k)) c[k] = user[k];
		c.outfit = Object.assign({}, VIP_DANCER_DEFAULTS.outfit, user.outfit || {});
		this.cfg = c;
		this.placement = { offset: vec3(c.offset, VIP_DANCER_DEFAULTS.offset), rotationDeg: num(c.rotationDeg, 0) };
		this.load();
		const defs = this.modelDefs();
		for (let i = 0; i < defs.length; i++) this.models.push({ def: defs[i], state: 0, base: null, fit: 1, minY: 0, skinH: 0, boxH: 0, regions: null, attrs: null, index: null, groups: [] });
		if (!clubs || !clubs.list) return;
		for (let ci = 0; ci < clubs.list.length; ci++)
		{
			const club = clubs.list[ci];
			const vr: any[] = (club.shell && club.shell.a && club.shell.a.vipRooms) || [];
			for (let ri = 0; ri < vr.length; ri++)
			{
				const r = vr[ri];
				if (!r || !r.pole || !r.couch) continue;
				const yaw = Math.atan2(r.couch.x - r.pole.x, r.couch.z - r.pole.z);
				const s: RoomSlot = { club: club, ci: ci, ri: ri, room: r, yaw: yaw, root: null, rig: null, beat0: hash01(ci * 31 + ri * 7) * 4,
					bpmMul: 1 + (hash01(ci * 13 + ri * 3 + 1) - 0.5) * 0.04, v: hash01(ci * 5 + ri * 11 + 2), acc: 0, tick: ri % 3, spot: null, pos: new THREE.Vector3() };
				this.place(s);
				this.slots.push(s);
				this.addTip(s);
			}
		}
		this.roomBoxes();
		this.assignLooks();
	}

	/**
	 * [O] Deterministic looks: per club, rooms whose poles are near each other (neighbours) get different models
	 * when there are enough, and different tops / hair; skin tone and height (+- heightVariation) vary by room.
	 */
	public assignLooks(): void
	{
		const nM = Math.max(1, this.models.length);
		const hv = Math.max(0, Math.min(0.1, num(this.cfg.heightVariation, 0.04)));
		const byClub: { [ci: number]: RoomSlot[] } = {};
		for (let i = 0; i < this.slots.length; i++) (byClub[this.slots[i].ci] || (byClub[this.slots[i].ci] = [])).push(this.slots[i]);
		for (const ck in byClub)
		{
			if (!byClub.hasOwnProperty(ck)) continue;
			const rs = byClub[ck];
			const ci = Number(ck);
			// neighbour radius: 1.6 x the smallest pole-to-pole distance in this club
			let dmin = Infinity;
			for (let a = 0; a < rs.length; a++) for (let b = a + 1; b < rs.length; b++) dmin = Math.min(dmin, VipDancers.d2(rs[a], rs[b]));
			const nr2 = isFinite(dmin) ? dmin * 1.6 * 1.6 : 0;
			const nb = (s: RoomSlot) => rs.filter((o) => o !== s && o.look && Math.abs(o.room.pole.y - s.room.pole.y) < 2 && VipDancers.d2(o, s) <= nr2);
			for (let a = 0; a < rs.length; a++)
			{
				const s = rs[a];
				const h = (k: number) => hash01(ci * 97 + s.ri * 13 + k * 7.31);
				const ns = nb(s);
				const pick = (n: number, pref: number, used: (k: number) => number) =>
				{
					let best = pref % n, bu = Infinity;
					for (let j = 0; j < n; j++) { const k = (pref + j) % n; const u = used(k); if (u < bu) { bu = u; best = k; } }
					return best;
				};
				const model = pick(nM, ci + s.ri, (k) => ns.filter((o) => o.look.model === k).length);
				const top = pick(TOPS.length, Math.floor(h(1) * TOPS.length), (k) => ns.filter((o) => o.look.top === TOPS[k]).length);
				const hair = pick(HAIR.length, Math.floor(h(2) * HAIR.length), (k) => ns.filter((o) => o.look.hair === HAIR[k]).length);
				const user = this.cfg.outfit || {};
				s.look = {
					model: model,
					top: TOPS[top], jacket: JACKETS[Math.floor(h(3) * JACKETS.length)], pants: PANTS[Math.floor(h(4) * PANTS.length)],
					boots: BOOTS[Math.floor(h(5) * BOOTS.length)], hair: HAIR[hair], skin: SKIN[Math.floor(h(6) * SKIN.length)],
					height: 1 + (h(7) * 2 - 1) * hv,
				};
				// the configured outfit stays the look of each club's first room
				if (s.ri === 0 && this.cfg.outfitFirstRoom !== false) s.look = Object.assign(s.look, { top: user.top || s.look.top, jacket: user.jacket || s.look.jacket, pants: user.pants || s.look.pants, boots: user.boots || s.look.boots });
				const n0 = Math.floor(hash01(ci * 41 + 3) * NAMES.length), step = 5;     // 5 and 16 coprime: unique per club
				s.name = NAMES[(n0 + a * step) % NAMES.length];
				s.mi = -2;
			}
		}
	}

	private static d2(a: RoomSlot, b: RoomSlot): number { const p = a.room.pole, q = b.room.pole; return (p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z); }

	/**
	 * [P] Room extents from the room points (RealismClubBuilding floor 2: the pole sits half way between the hall wall
	 * and the outer wall, the couch 0.6 m off the outer wall, the door 0.85 m in from the room's side wall) and the
	 * next-door rooms (closest pole spacing, same side of the hall).
	 */
	private roomBoxes(): void
	{
		for (let i = 0; i < this.slots.length; i++)
		{
			const s = this.slots[i], p = s.room.pole, c = s.room.couch, d = s.room.door;
			const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
			s.hd = Math.hypot(c.x - p.x, c.z - p.z) + 0.6;
			s.hw = d ? Math.abs((d.x - p.x) * fz - (d.z - p.z) * fx) + 0.85 : 2.4;
			if (!(s.hw > 1 && s.hw < 6)) s.hw = 2.4;
			s.adj = [];
		}
		for (let i = 0; i < this.slots.length; i++)
		{
			const s = this.slots[i];
			let dmin = Infinity;
			for (let j = 0; j < this.slots.length; j++) { const o = this.slots[j]; if (o !== s && o.club === s.club && Math.abs(o.room.pole.y - s.room.pole.y) < 1) dmin = Math.min(dmin, VipDancers.d2(s, o)); }
			for (let j = 0; j < this.slots.length; j++)
			{
				const o = this.slots[j];
				if (o === s || o.club !== s.club || Math.abs(o.room.pole.y - s.room.pole.y) > 1) continue;
				if (VipDancers.d2(s, o) <= dmin * 1.1025 && Math.cos(o.yaw - s.yaw) > 0.9) s.adj.push(o);
			}
		}
	}

	/** [P] The VIP room slot whose room box contains p (same floor), or null. */
	public roomAt(p: THREE.Vector3, club?: any): RoomSlot
	{
		for (let i = 0; i < this.slots.length; i++)
		{
			const s = this.slots[i];
			if (club && s.club !== club) continue;
			const q = s.room.pole;
			if (p.y < q.y - 0.6 || p.y > q.y + 2.6) continue;
			const dx = p.x - q.x, dz = p.z - q.z, fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
			if (Math.abs(dx * fx + dz * fz) <= (s.hd || 2.6) && Math.abs(dx * fz - dz * fx) <= (s.hw || 2.4)) return s;
		}
		return null;
	}

	// --------------------------------------------------------------- placement

	private key(s: RoomSlot): string { return s.ci + ':' + s.ri; }

	public placementOf(s: RoomSlot): DancerPlacement { return this.rooms[this.key(s)] || this.placement; }

	/** World position + yaw of the dancer in slot s (room frame: origin pole, +z towards the couch). */
	public place(s: RoomSlot): void
	{
		const P = this.placementOf(s);
		const o = P.offset, c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
		const p = s.room.pole;
		s.pos.set(p.x + o[0] * c + o[2] * sn, p.y + o[1], p.z - o[0] * sn + o[2] * c);
		if (s.spot) { s.spot.x = s.pos.x; s.spot.y = s.pos.y; s.spot.z = s.pos.z; }
		if (s.root)
		{
			s.root.position.copy(s.pos);
			s.root.rotation.y = s.yaw + P.rotationDeg * DEG;
		}
	}

	private placeAll(): void { for (let i = 0; i < this.slots.length; i++) this.place(this.slots[i]); }

	private load(): void
	{
		const d = lsGet(VIP_DANCER_LS);
		if (!d || d.v !== 1) return;
		if (Array.isArray(d.offset)) this.placement = { offset: vec3(d.offset, this.placement.offset), rotationDeg: num(d.rotationDeg, this.placement.rotationDeg) };
		this.rooms = {};
		if (d.rooms && typeof d.rooms === 'object')
			for (const k in d.rooms) if (d.rooms.hasOwnProperty(k) && d.rooms[k] && Array.isArray(d.rooms[k].offset))
				this.rooms[k] = { offset: vec3(d.rooms[k].offset, [0, 0, 0]), rotationDeg: num(d.rooms[k].rotationDeg, 0) };
	}

	public save(): void
	{
		lsSet(VIP_DANCER_LS, { v: 1, offset: this.placement.offset.slice(), rotationDeg: this.placement.rotationDeg, rooms: this.rooms });
	}

	/** Console: sets the offset (room-local, metres) and turn (degrees) for every room (or one room) and saves it. */
	public setOffset(x: number, y: number, z: number, rotDeg?: number, slot?: RoomSlot): DancerPlacement
	{
		const P: DancerPlacement = { offset: [num(x, 0), num(y, 0), num(z, 0)], rotationDeg: num(rotDeg, slot ? this.placementOf(slot).rotationDeg : this.placement.rotationDeg) };
		P.offset[0] = Math.max(-3, Math.min(3, P.offset[0]));
		P.offset[1] = Math.max(-0.5, Math.min(1.5, P.offset[1]));
		P.offset[2] = Math.max(-3, Math.min(3, P.offset[2]));
		if (slot) this.rooms[this.key(slot)] = P;
		else this.placement = P;
		this.placeAll();
		this.save();
		return P;
	}

	public reset(): void
	{
		this.placement = { offset: vec3(this.cfg.offset, VIP_DANCER_DEFAULTS.offset), rotationDeg: num(this.cfg.rotationDeg, 0) };
		this.rooms = {};
		this.placeAll();
		this.save();
	}

	// --------------------------------------------------------------- model

	/** [O] The model list (config `models`, else the legacy single `model`), female glbs only. */
	private modelDefs(): any[]
	{
		const out: any[] = [];
		const list = Array.isArray(this.cfg.models) ? this.cfg.models : [];
		for (let i = 0; i < list.length; i++)
		{
			const m = list[i];
			const path = typeof m === 'string' ? m : (m && m.path) || (m && m.model);
			if (!path || /(^|\/)male\.glb$/i.test(String(path)) || /boxman/i.test(String(path))) continue;   // dancers are female
			out.push({ path: String(path), height: num(m && m.height, 1.68), scale: num(m && m.scale, num(this.cfg.scale, 0.01)), name: (m && m.name) || String(path).replace(/^.*\//, '') });
		}
		if (!out.length) out.push({ path: String(this.cfg.model || VIP_DANCER_DEFAULTS.model), height: 1.68, scale: num(this.cfg.scale, 0.01), name: 'female.glb' });
		return out;
	}

	private refreshState(): void
	{
		let ready = 0, loading = 0, failed = 0;
		for (let i = 0; i < this.models.length; i++) { const st = this.models[i].state; if (st === 2) ready++; else if (st === 1) loading++; else if (st === 3) failed++; }
		this.modelState = ready ? 2 : loading ? 1 : failed && failed === this.models.length ? 3 : 0;
	}

	private requestModel(mi?: number): void
	{
		const list = mi === undefined ? this.models.map((_, i) => i) : [mi];
		for (let k = 0; k < list.length; k++)
		{
			const i = list[k], M = this.models[i];
			if (!M || M.state !== 0) continue;
			M.state = 1;
			this.stats.loads++;
			try { loadSharedModel(M.def.path, (gltf: any) => this.onModel(gltf, i), () => { M.state = 3; this.refreshState(); }); }
			catch (e) { M.state = 3; }
		}
		this.refreshState();
	}

	/** [O] Legacy: the size factor of the first ready model (tests / console). */
	public get fitScale(): number { for (let i = 0; i < this.models.length; i++) if (this.models[i].state === 2) return this.models[i].fit; return 1; }

	/**
	 * Prepares one model (also used by tests): measures it the way RealismNPCs / Character do
	 * (Box3.setFromObject(gltf.scene), scale = height / box height * def.scale), checks the GPU-skinned standing
	 * height that gives (1.3..2.2 m, else it falls back to fitting the skinned body to `height` and warns), and
	 * sorts every vertex into an outfit region once.
	 */
	public onModel(gltf: any, mi?: number): void
	{
		const i = mi === undefined ? 0 : mi;
		const M = this.models[i];
		if (!M) return;
		try
		{
			const scene: THREE.Object3D = gltf && gltf.scene;
			let sk: any = null;
			if (scene) scene.traverse((o: any) => { if (o.isSkinnedMesh && !sk) sk = o; });
			if (!sk) { M.state = 3; this.refreshState(); return; }
			scene.updateMatrixWorld(true);
			const box = new THREE.Box3().setFromObject(scene);            // the NPC / Character measurement
			const boxH = box.max.y - box.min.y;
			if (!(boxH > 1e-5)) { M.state = 3; this.refreshState(); return; }
			const H = num(M.def.height, 1.68);
			let k = (H / boxH) * num(M.def.scale, 0.01);
			const sb = this.skinnedBounds(sk);                              // what the GPU draws at scale 1
			let minY = sb ? sb.min.y : box.min.y / Math.max(1e-6, num(M.def.scale, 0.01));
			const skinH = sb ? sb.max.y - sb.min.y : 0;
			M.skinH = skinH; M.boxH = boxH;
			if (sb && !(skinH * k > 1.3 && skinH * k < 2.2))
			{
				console.warn('[Realism] VIP dancer: ' + M.def.path + ' would stand ' + (skinH * k).toFixed(2) + ' m at scale ' + M.def.scale + '; fitting it to ' + H + ' m instead');
				k = H / skinH;
				this.stats.autoFit++;
			}
			else if (!sb) minY = box.min.y * (H / boxH) / Math.max(1e-6, k);
			M.fit = k;
			M.minY = minY;
			M.base = scene;
			M.srcMat = sk.material;
			this.prepare(M, sk);
			this.materialFor(M, null);
			this.lodGeometry(M, 0);
			if (this.legacy && !this.mat)
			{
				const m = new THREE.MeshLambertMaterial({ skinning: true, vertexColors: THREE.VertexColors } as any);
				m.name = 'vipDancerLegacy';
				try { const w = this.core.w; if (w && w.sky && w.sky.csm) w.sky.csm.setupMaterial(m); } catch (e) { /* no csm */ }
				this.mat = m;
			}
			M.state = 2;
			this.refreshState();
			// swap stand-ins / fallback bodies for the right model
			const live = this.alive.slice();
			for (let j = 0; j < live.length; j++) if (live[j].mi !== this.modelFor(live[j]) && !live[j].priv) this.despawn(live[j]);
			delete this.pools['-1'];
		}
		catch (e) { console.warn('[Realism] VIP dancer model failed', e); M.state = 3; this.refreshState(); }
	}

	/** [O] Component k (0..3) of vertex i: works for BufferAttribute AND InterleavedBufferAttribute. */
	private static comp(a: any, i: number, k: number): number { return k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i); }

	/** Rest-pose bounds of a skinned mesh as the GPU skins it (bone * boneInverse * bindMatrix * v), sampled. */
	public skinnedBounds(sk: any): THREE.Box3
	{
		try
		{
			const g = sk.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
			const sp = sk.skeleton;
			if (!pos || !si || !sw || !sp) return null;
			sk.updateMatrixWorld(true);
			sp.bones.forEach((b: any) => b.updateMatrixWorld(true));
			const M = sp.bones.map((b: any, i: number) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, sp.boneInverses[i]).multiply(sk.bindMatrix));
			const box = new THREE.Box3(), v = new THREE.Vector3(), t = new THREE.Vector3(), acc = new THREE.Vector3();
			const C = VipDancers.comp;
			for (let i = 0; i < pos.count; i += 13)
			{
				v.fromBufferAttribute(pos, i); acc.set(0, 0, 0);
				let ws = 0;
				for (let k = 0; k < 4; k++) { const w = C(sw, i, k); const m = M[C(si, i, k)]; if (!w || !m) continue; ws += w; acc.add(t.copy(v).applyMatrix4(m).multiplyScalar(w)); }
				if (ws > 0) box.expandByPoint(acc.multiplyScalar(1 / ws));
			}
			return box.isEmpty() ? null : box;
		}
		catch (e) { return null; }
	}

	/**
	 * [O] Shared vertex buffers of the model (position / normal / uv / skin, as loaded) plus one outfit region per
	 * vertex (0 top, 1 jacket, 2 pants, 3 boots, 4 hair, 5 skin), sorted by each vertex's strongest bone.
	 */
	private prepare(M: ModelRec, sk: any): void
	{
		const g0: THREE.BufferGeometry = sk.geometry;
		const pos: any = g0.getAttribute('position'), si: any = g0.getAttribute('skinIndex'), sw: any = g0.getAttribute('skinWeight');
		const n = pos.count;
		M.attrs = {};
		const keep0 = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'];
		for (let i = 0; i < keep0.length; i++) { const a = g0.getAttribute(keep0[i]); if (a) M.attrs[keep0[i]] = a; }
		M.index = g0.getIndex();
		M.groups = (g0 as any).groups ? (g0 as any).groups.slice() : [];
		M.geoms = []; M.tris = [];
		if (!this.legacy) { M.regions = null; return; }   // [P] outfit regions only for the legacy vertex-colour look
		const reg = new Uint8Array(n);
		const bones = sk.skeleton ? sk.skeleton.bones : [];
		const names: string[] = bones.map((b: any) => String(b.name || '').toLowerCase());
		sk.updateMatrixWorld(true);
		// bone positions in mesh (bind) space: skeleton world positions brought back through the mesh's world matrix
		// and the bind pose (bone world * boneInverse = identity at bind), i.e. inverse(boneInverse) translation
		const yOf: { [n: string]: number } = {}, zOf: { [n: string]: number } = {};
		const bm = new THREE.Matrix4(), bw = new THREE.Vector3();
		for (let i = 0; i < bones.length; i++)
		{
			bm.getInverse(sk.skeleton.boneInverses[i]); bw.setFromMatrixPosition(bm);
			yOf[names[i]] = bw.y; zOf[names[i]] = bw.z;
		}
		const headY = yOf.head !== undefined ? yOf.head : 1.43, topY = yOf.head_end !== undefined ? yOf.head_end : 1.66;
		const headZ = zOf.head !== undefined ? zOf.head : 0;
		const footY = yOf.leftfoot !== undefined ? yOf.leftfoot : 0.11;
		const neckY = yOf.neck !== undefined ? yOf.neck : 1.35;
		const waistY = yOf.spine02 !== undefined ? yOf.spine02 + 0.03 : 1.08;
		const C = VipDancers.comp;
		const v = new THREE.Vector3();
		for (let k = 0; k < n; k++)
		{
			let bi = 0, best = -1;
			if (si && sw) for (let j = 0; j < 4; j++) { const w = C(sw, k, j); if (w > best) { best = w; bi = C(si, k, j); } }
			const nm = names[bi] || '';
			v.fromBufferAttribute(pos, k);
			let r = 0;
			if (nm === 'head' || nm === 'head_end' || nm === 'headfront')
			{
				const back = v.z < headZ - 0.02;
				r = (v.y > topY - 0.075 || (back && v.y > headY - 0.02) || (v.y > headY + 0.13)) ? 4 : 5;
			}
			else if (nm === 'neck') r = v.y > neckY + 0.03 || v.z < headZ - 0.03 ? (v.z < headZ - 0.03 ? 4 : 5) : 0;
			else if (nm.indexOf('hand') >= 0) r = 5;
			else if (nm.indexOf('forearm') >= 0 || nm === 'leftarm' || nm === 'rightarm' || nm.indexOf('shoulder') >= 0) r = 1;
			else if (nm.indexOf('foot') >= 0 || nm.indexOf('toe') >= 0) r = 3;
			else if (nm.indexOf('leg') >= 0) r = v.y < footY + 0.22 ? 3 : 2;
			else if (nm === 'hips') r = 2;
			else if (nm.indexOf('spine') >= 0) r = v.y < waistY ? 2 : 0;
			reg[k] = r;
		}
		M.regions = reg;
	}

	/** [P] cfg.legacyPaint: the v41 painted vertex-colour outfit (no texture). Off by default. */
	public get legacy(): boolean { return !!(this.cfg && this.cfg.legacyPaint); }

	/**
	 * [P] The dancer material for model M: built ONCE per model the RealismNPCs way from the glb's own material
	 * (its baseColor `map`; Lambert on the lambert preset, else Phong shininess 0; skinning; NO vertexColors), never
	 * the glb's material object itself (RealismNPCs / the player may share that through the model cache). With
	 * `tint` > 0 and a look, a CLONE tinted toward the look's top colour (cached per colour). Nothing shared is
	 * ever mutated.
	 */
	public materialFor(M: ModelRec, L: DancerLook): THREE.Material
	{
		if (!M.mat)
		{
			let src: any = M.srcMat;
			if (Array.isArray(src)) src = src[0];
			const map = src && src.map ? src.map : null;
			const lambert = !!(this.core && this.core.ctx && this.core.ctx.preset && this.core.ctx.preset.lighting === 'lambert');
			const opts: any = { skinning: true, side: src && src.side !== undefined ? src.side : THREE.FrontSide };
			if (map) opts.map = map;
			if (!map && src && src.color) opts.color = src.color.clone();
			const m: any = lambert ? new THREE.MeshLambertMaterial(opts) : new THREE.MeshPhongMaterial(Object.assign(opts, { shininess: 0, specular: new THREE.Color(0x000000) }));
			m.name = 'vipDancer:' + (M.def && M.def.path || '');
			try { const w = this.core.w; if (w && w.sky && w.sky.csm) w.sky.csm.setupMaterial(m); } catch (e) { /* no csm */ }
			M.mat = m;
			M.tinted = {};
		}
		const tint = Math.max(0, Math.min(1, num(this.cfg.tint, 0)));
		if (!(tint > 0) || !L || !L.top) return M.mat;
		const key = L.top.join(',');
		let t: any = M.tinted[key];
		if (!t)
		{
			t = (M.mat as any).clone();
			t.name = M.mat.name + ':tint';
			t.color.setRGB(1 + (L.top[0] - 1) * tint * 0.5, 1 + (L.top[1] - 1) * tint * 0.5, 1 + (L.top[2] - 1) * tint * 0.5);
			try { const w = this.core.w; if (w && w.sky && w.sky.csm) w.sky.csm.setupMaterial(t); } catch (e) { /* no csm */ }
			M.tinted[key] = t;
		}
		return t;
	}

	/**
	 * [P] Shared body geometry per model and LOD (0 near, 1 far): the model's vertex buffers (uploaded once) + a
	 * RealismCharLod clustered index. Built once, on first use (~40-100 ms per model and level).
	 */
	public lodGeometry(M: ModelRec, lod: number): THREE.BufferGeometry
	{
		if (!M.geoms) { M.geoms = []; M.tris = []; }
		if (M.geoms[lod]) return M.geoms[lod];
		const g = new THREE.BufferGeometry();
		for (const k in M.attrs) if (M.attrs.hasOwnProperty(k)) g.setAttribute(k, M.attrs[k]);
		if (M.index) g.setIndex(M.index);
		const L = this.cfg.lod || {};
		const grid = Math.floor(num(lod === 0 ? L.near : L.far, lod === 0 ? 160 : 60));
		if (grid > 0 && M.index)
		{
			try
			{
				if (!M.borders) M.borders = lodBorders(g);
				const r = clusterLod(g, grid, num(L.uvGrid, 32), true, M.borders);
				if (r && r.tris > 0) g.setIndex(r.index);
				this.stats.lodMs += r ? r.ms : 0;
			}
			catch (e) { console.warn('[Realism] VIP dancer LOD failed', e); }
		}
		g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.6);
		M.geoms[lod] = g;
		M.tris[lod] = trisOf(g);
		return g;
	}

	/** [O] A body geometry: the model's buffers (shared, uploaded once) + its own colour buffer. */
	private bodyGeometry(M: ModelRec): THREE.BufferGeometry
	{
		const g = new THREE.BufferGeometry();
		for (const k in M.attrs) if (M.attrs.hasOwnProperty(k)) g.setAttribute(k, M.attrs[k]);
		if (M.index) g.setIndex(M.index);
		g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(M.regions.length * 3), 3));
		// a generous bounding sphere (the skinned body moves well away from the bind pose; frustumCulled is off anyway)
		g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.6);
		return g;
	}

	/** [O] Paints the look's outfit into a body's colour buffer (legacyPaint only; a no-op on textured bodies). */
	public paint(g: THREE.BufferGeometry, M: ModelRec, L: DancerLook): void
	{
		const col = g && g.getAttribute('color') as THREE.BufferAttribute;
		if (!col || !M.regions) return;
		const arr = col.array as Float32Array;
		const pal = [L.top, L.jacket, L.pants, L.boots, L.hair, L.skin];
		const reg = M.regions;
		for (let k = 0; k < reg.length; k++) { const c = pal[reg[k]]; arr[k * 3] = c[0]; arr[k * 3 + 1] = c[1]; arr[k * 3 + 2] = c[2]; }
		col.needsUpdate = true;
	}

	/** [O] The model index slot s should show now: its own when ready, else any ready one, else -1 (stand-in). */
	public modelFor(s: RoomSlot): number
	{
		const own = s.look ? s.look.model : 0;
		if (this.models[own] && this.models[own].state === 2) return own;
		if (this.models[own] && this.models[own].state === 1) { for (let i = 0; i < this.models.length; i++) if (this.models[i].state === 2) return i; return -1; }
		for (let i = 0; i < this.models.length; i++) if (this.models[i].state === 2) return i;
		return -1;
	}

	private make(mi: number): Pooled
	{
		const root = new THREE.Group();
		root.name = 'vipDancer';
		const M = this.models[mi];
		if (M && M.state === 2 && M.base)
		{
			const model = SkeletonUtils.clone(M.base) as THREE.Object3D;
			const geom = this.legacy ? this.bodyGeometry(M) : this.lodGeometry(M, 0);
			let mesh: any = null;
			model.traverse((o: any) =>
			{
				if (o.isSkinnedMesh)
				{
					mesh = o;
					o.geometry = geom; o.material = this.legacy ? this.mat : this.materialFor(M, null); o.castShadow = false; o.receiveShadow = false;
					o.frustumCulled = false;                       // like RealismNPCs / Character: the bind-space sphere sits under the 0.01 armature
					o.userData.rrNoJiggle = true; o.userData.rrNoClothes = true;
				}
				else if (o.isMesh) o.visible = false;
			});
			model.userData.rrNoJiggle = true;
			root.add(model);
			root.updateMatrixWorld(true);
			return { root: root, rig: new DancerRig(root, model), mi: mi, lookKey: '', geom: geom, mesh: mesh, lod: 0 };
		}
		// stand-in while loading / when the model is missing: a simple clothed block figure
		const g = new THREE.Group();
		const mk = (w: number, h: number, d: number, y: number, c: number[]) =>
		{
			const m = new THREE.Mesh(new THREE.BoxBufferGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: new THREE.Color(c[0], c[1], c[2]) }));
			m.position.y = y; g.add(m);
		};
		const O = this.cfg.outfit;
		mk(0.34, 0.86, 0.22, 0.43, O.pants);
		mk(0.42, 0.56, 0.24, 1.14, O.top);
		mk(0.22, 0.26, 0.22, 1.56, O.skin);
		root.add(g);
		return { root: root, rig: new DancerRig(root, null, g), mi: -1, lookKey: '', geom: null };
	}

	/** [O] Model scale + feet on the floor for this look (NPC path factor * the room's height variation). */
	private fitBody(p: Pooled, L: DancerLook): void
	{
		if (p.mi < 0 || !p.rig.model) return;
		const M = this.models[p.mi];
		let k = M.fit * (L ? L.height : 1);
		// standing height kept within minHeight..maxHeight (1.6..1.75 m) whatever the model and the +-4%
		const h = M.skinH * k, lo = num(this.cfg.minHeight, 1.6), hi = num(this.cfg.maxHeight, 1.75);
		if (M.skinH > 0 && (h < lo || h > hi)) k = Math.max(lo, Math.min(hi, h)) / M.skinH;
		p.rig.model.scale.set(k, k, k);
		p.rig.model.position.set(0, -M.minY * k, 0);
	}

	public spawn(s: RoomSlot): void
	{
		if (s.root) return;
		const mi = this.modelFor(s);
		const pool = this.pools[String(mi)] || (this.pools[String(mi)] = []);
		const p = pool.pop() || this.make(mi);
		s.root = p.root;
		s.rig = p.rig;
		s.mi = p.mi;
		s.body = p;
		if (p.mi >= 0)
		{
			const key = this.key(s) + '@' + p.mi;
			if (p.lookKey !== key)
			{
				if (this.legacy) this.paint(p.geom, this.models[p.mi], s.look);
				else if (p.mesh) p.mesh.material = this.materialFor(this.models[p.mi], s.look);   // [P] shared or tinted clone
				p.lookKey = key; this.stats.repaints++;
			}
			this.fitBody(p, s.look);
		}
		const parent = (s.club.shell.groups && s.club.shell.groups[1]) || this.core.w.graphicsWorld;
		parent.add(s.root);
		s.root.visible = true;
		s.shown = true;
		s.acc = 0;
		s.idle = null;
		this.place(s);
		s.rig.pose(this.beatOf(s), this.t, s.v);
		this.alive.push(s);
		this.stats.spawned++;
		if (this.alive.length > this.stats.maxAlive) this.stats.maxAlive = this.alive.length;
	}

	private despawn(s: RoomSlot): void
	{
		if (!s.root) return;
		if (s.root.parent) s.root.parent.remove(s.root);
		const p = s.body;
		if (p && (p.mi < 0 || (this.models[p.mi] && this.models[p.mi].state === 2)))
		{
			const pool = this.pools[String(p.mi)] || (this.pools[String(p.mi)] = []);
			if (p.mi < 0 && this.modelState === 2) { /* stand-ins are dropped once a model is ready */ }
			else if (pool.length < 6) { try { p.rig.resetRest(); } catch (e) { /* stand-in */ } pool.push(p); }
		}
		s.root = null; s.rig = null; s.body = null; s.mi = -2; s.idle = null; s.shown = false;
		const i = this.alive.indexOf(s);
		if (i >= 0) this.alive.splice(i, 1);
		this.stats.despawned++;
	}

	/** [O] Pooled bodies (tests: no accumulation). */
	public get pooledCount(): number { let n = 0; for (const k in this.pools) if (this.pools.hasOwnProperty(k)) n += this.pools[k].length; return n; }

	public get aliveCount(): number { return this.alive.length; }

	/** [P] The player's position (false when there is no player). */
	public playerPos(out: THREE.Vector3): boolean { try { return !!this.core.playerPos(out); } catch (e) { return false; } }

	public beatOf(s: RoomSlot): number
	{
		const bpm = this.cfg.bpmSync !== false ? num(this.clubs && this.clubs.cfg && this.clubs.cfg.bpm, 124) : 100 + 20 * s.v;
		// loose sync: own tiny tempo factor + a slow drift of a few hundredths of a beat
		return this.t * (bpm / 60) * s.bpmMul + s.beat0 + 0.05 * Math.sin(this.t * 0.37 + s.v * 9);
	}

	// --------------------------------------------------------------- frame

	public update(dt: number): void
	{
		const w = this.core.w;
		if (!this.cfg.enabled || (w && w.realismPaused)) return;
		dt = Math.min(0.1, Math.max(0, dt || 0));
		this.t += dt;
		const p = this.tmp;
		const have = this.core.playerPos(p);
		// which club / floor is the player on (cheap: 4 Hz, the floor switch itself is lazy too)
		this.acc += dt;
		if (this.acc >= 0.25 || this.editing)
		{
			this.acc = 0;
			const c = have ? this.clubs.inside() : null;
			const onF2 = !!c && this.clubs.floorOf(c, p.y) === 1 && !!(c.shell.floorVisible && c.shell.floorVisible[1]);
			const range = num(this.cfg.range, 20), r2 = range * range;
			const want = this.want;   // [P] reused (no 4 Hz allocation)
			want.length = 0;
			const max = Math.max(1, Math.floor(num(this.cfg.maxSpawned, 4)));
			const mine = onF2 ? this.roomAt(p, c) : null;
			this.mine = mine;
			if (mine)
			{
				// [P] in a VIP room: that room + the next-door rooms (kept spawned, hidden) only
				want.push(mine);
				if (this.cfg.adjacent !== false) for (let i = 0; i < mine.adj.length && want.length < max; i++) want.push(mine.adj[i]);
			}
			else if (onF2)
			{
				for (let i = 0; i < this.slots.length; i++)
				{
					const s = this.slots[i];
					if (s.club !== c) continue;
					const dx = s.pos.x - p.x, dz = s.pos.z - p.z;
					const d2 = dx * dx + dz * dz;
					if (d2 <= r2) { s.d2 = d2; want.push(s); }
				}
				want.sort(VipDancers.byD2);
				if (want.length > max) want.length = max;
			}
			if (this.editing && want.indexOf(this.editing) < 0) want.push(this.editing);
			for (let i = 0; i < this.slots.length; i++) if (this.slots[i].priv && want.indexOf(this.slots[i]) < 0) want.push(this.slots[i]);   // [N]
			for (let i = this.alive.length - 1; i >= 0; i--) if (want.indexOf(this.alive[i]) < 0) this.despawn(this.alive[i]);
			for (let i = 0; i < want.length; i++) { const lm = want[i].look ? want[i].look.model : 0; if (this.models[lm] && this.models[lm].state === 0) this.requestModel(lm); }
			for (let i = 0; i < want.length; i++) this.spawn(want[i]);
			this.visibility(want);
		}
		if (!this.alive.length) return;
		const mine = this.mine;
		const rate = Math.max(1, Math.floor(num(this.cfg.reducedRate, 3)));
		for (let i = 0; i < this.alive.length; i++)
		{
			const s = this.alive[i];
			s.acc += dt;
			s.tick++;
			if (s.spot && s.root) { s.spot.x = s.root.position.x; s.spot.z = s.root.position.z; }   // [O] the menu follows her
			if (s.priv) continue;   // [N] posed by the private dance
			if (!s.shown && s !== this.editing) { s.acc = 0; this.stats.hiddenSkipped++; continue; }   // [P] hidden: not posed
			if (s !== mine && s !== this.editing && s.tick % rate !== 0) continue;
			const sdt = s.acc;
			s.acc = 0;
			if (!(this.driver && s !== this.editing && s.rig.rigged && this.driver.pose(s, sdt, s === mine))) s.rig.pose(this.beatOf(s), this.t, s.v);
			if (s === mine || s === this.editing) this.stats.animatedFull++; else this.stats.animatedReduced++;
		}
	}

	private static byD2(a: RoomSlot, b: RoomSlot): number { return a.d2 - b.d2; }

	/**
	 * [P] Who is drawn and at which LOD (4 Hz). In a VIP room: that room's dancer (near), a private dance and the
	 * placement editor only. In the hall: the `hallVisible` nearest (far LOD). Everything else alive is hidden.
	 */
	private visibility(want: RoomSlot[]): void
	{
		const hall = Math.max(0, Math.floor(num(this.cfg.hallVisible, 2)));
		let tris = 0, draws = 0, shown = 0;
		for (let i = 0; i < this.alive.length; i++)
		{
			const s = this.alive[i];
			const near = s === this.mine || !!s.priv || s === this.editing;
			let show = near;
			if (!show && !this.mine) { const k = want.indexOf(s); show = k >= 0 && k < hall; }
			s.shown = show;
			s.lod = near ? 0 : 1;
			if (s.root) s.root.visible = show;
			const b = s.body;
			if (b && b.mi >= 0 && b.mesh && !this.legacy && show)
			{
				const M = this.models[b.mi];
				if (b.lod !== s.lod) { b.mesh.geometry = this.lodGeometry(M, s.lod); b.geom = b.mesh.geometry; b.lod = s.lod; }
				tris += M.tris[s.lod] || 0;
			}
			else if (b && show && b.geom) tris += trisOf(b.geom);
			if (show) { draws += b && b.mi >= 0 ? 1 : 3; shown++; }
		}
		this.stats.shown = shown; this.stats.tris = tris; this.stats.draws = draws;
	}

	/** The VIP room slot the point is in (within 2.6 m of the pole, same floor), or null. */
	public roomOf(p: THREE.Vector3): RoomSlot
	{
		const r = this.roomAt(p);   // [P] the room box first
		if (r && r.root) return r;
		let best: RoomSlot = null, bd = 2.6 * 2.6;
		for (let i = 0; i < this.alive.length; i++)
		{
			const s = this.alive[i], q = s.room.pole;
			if (Math.abs(q.y - p.y) > 2) continue;
			const dx = q.x - p.x, dz = q.z - p.z, d2 = dx * dx + dz * dz;
			if (d2 < bd) { bd = d2; best = s; }
		}
		return best;
	}

	// --------------------------------------------------------------- tip

	private addTip(s: RoomSlot): void
	{
		if (!this.core || typeof this.core.add !== 'function') return;
		const amt = Math.max(1, Math.round(num(this.cfg.tip, 20)));
		s.spot = this.core.add({
			id: 'club_vip_dancer_' + s.ci + '_' + s.ri, x: s.pos.x, y: s.pos.y, z: s.pos.z, r: this.spotHook ? num(this.cfg.menuRange, 1.8) : 1.4, mode: 'foot',
			items: () => (s.root && !s.root.visible && !s.priv) ? null : (this.spotHook && s.root && !this.editing && this.onFloor2(s)) ? this.spotHook.items(s) : (s.root && !s.priv && !this.editing && this.onFloor2(s)) ? (this.offerHint && this.offerHint(s) ? [{ key: 'E', label: 'Tip $' + amt }, { key: '', label: this.offerHint(s) }] : [{ key: 'E', label: 'Tip $' + amt }]) : null,   // [N] hint
			act: () => { if (this.spotHook) this.spotHook.act(s); else this.tip(s); },
		});
	}

	private onFloor2(s: RoomSlot): boolean
	{
		const p = this.tmp;
		if (!this.core.playerPos(p)) return false;
		return Math.abs(p.y - s.room.pole.y) < 1.6;
	}

	/** [O] Re-applies the walk-up radius (RealismVipLove sets spotHook after construction). */
	public setSpotRange(r: number): void { for (let i = 0; i < this.slots.length; i++) if (this.slots[i].spot) this.slots[i].spot.r = r; }

	public tip(s: RoomSlot, amount?: number, quiet?: boolean): boolean
	{
		const amt = Math.max(1, Math.round(num(amount, num(this.cfg.tip, 20))));
		const club = s.club;
		if (!this.core.pay(amt, 'Tip in a VIP room at ' + club.name, club.name)) { this.core.toast('Not enough money.'); return false; }
		this.stats.tips++;
		try { if (typeof this.clubs.recordTip === 'function') this.clubs.recordTip(club, amt); } catch (e) { /* ledger optional */ }
		if (!quiet) this.core.toast('You tipped $' + amt + '. She blows you a kiss.');
		return true;
	}

	// --------------------------------------------------------------- placement mode

	/** Console / key: starts the in-game placement mode for the VIP room the player stands in. */
	public edit(): boolean
	{
		if (this.editing) return true;
		const p = this.tmp;
		if (!this.core.playerPos(p)) return false;
		let best: RoomSlot = null, bd = 3.2 * 3.2;
		for (let i = 0; i < this.slots.length; i++)
		{
			const s = this.slots[i], q = s.room.pole;
			if (Math.abs(q.y - p.y) > 2) continue;
			const d2 = (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z);
			if (d2 < bd) { bd = d2; best = s; }
		}
		if (!best) { this.core.toast('Stand in a VIP room (club floor 2) first.'); return false; }
		this.editing = best;
		this.editPerRoom = !!this.rooms[this.key(best)];
		this.editBackup = { placement: { offset: this.placement.offset.slice(), rotationDeg: this.placement.rotationDeg }, rooms: JSON.parse(JSON.stringify(this.rooms)) };
		if (best.look && this.models[best.look.model] && this.models[best.look.model].state === 0) this.requestModel(best.look.model);
		this.spawn(best);
		const w = this.core.w;
		try { if (typeof this.core.grabMouse === 'function') this.core.grabMouse(OWNER); else if (w && typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking(OWNER, true); } catch (e) { /* ignore */ }
		if (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
		{
			this.keyFn = (e: KeyboardEvent) => this.onKey(e);
			window.addEventListener('keydown', this.keyFn, true);
		}
		this.showHint();
		return true;
	}

	/** Placement-mode key handling (public for tests). Returns true when the key was used. */
	public onKey(e: { key: string; code?: string; shiftKey?: boolean; preventDefault?: () => void; stopPropagation?: () => void }): boolean
	{
		const s = this.editing;
		if (!s) return false;
		const fine = !!e.shiftKey;
		const step = fine ? 0.01 : 0.05, rs = fine ? 1 : 5, hs = fine ? 0.005 : 0.02;
		const k = e.key, code = e.code || '';
		let dx = 0, dz = 0, dr = 0, dy = 0, used = true;
		if (k === 'ArrowUp' || code === 'KeyW' || k === 'w' || k === 'W') dz = 1;
		else if (k === 'ArrowDown' || code === 'KeyS' || k === 's' || k === 'S') dz = -1;
		else if (k === 'ArrowLeft' || code === 'KeyA' || k === 'a' || k === 'A') dx = -1;
		else if (k === 'ArrowRight' || code === 'KeyD' || k === 'd' || k === 'D') dx = 1;
		else if (code === 'KeyQ' || k === 'q' || k === 'Q') dr = rs;
		else if (code === 'KeyE' || k === 'e' || k === 'E') dr = -rs;
		else if (k === 'PageUp') dy = hs;
		else if (k === 'PageDown') dy = -hs;
		else if (code === 'KeyP' || k === 'p' || k === 'P') { this.editPerRoom = !this.editPerRoom; if (!this.editPerRoom) delete this.rooms[this.key(s)]; else this.rooms[this.key(s)] = { offset: this.placementOf(s).offset.slice(), rotationDeg: this.placementOf(s).rotationDeg }; this.placeAll(); }
		else if (code === 'KeyR' || k === 'r' || k === 'R') { this.placement = { offset: vec3(this.cfg.offset, VIP_DANCER_DEFAULTS.offset), rotationDeg: num(this.cfg.rotationDeg, 0) }; delete this.rooms[this.key(s)]; this.placeAll(); }
		else if (k === 'Enter') { this.endEdit(true); }
		else if (k === 'Escape' || k === 'Esc') { this.endEdit(false); }
		else used = false;
		if (dx || dz || dr || dy)
		{
			const cur = this.placementOf(s);
			const P: DancerPlacement = { offset: cur.offset.slice(), rotationDeg: cur.rotationDeg };
			if (dx || dz)
			{
				// camera-relative: W pushes the dancer away from the camera, D to the camera's right
				let fx = 0, fz = 1;
				const cam = this.core.w && this.core.w.camera;
				if (cam && cam.getWorldDirection) { const d = cam.getWorldDirection(new THREE.Vector3()); const l = Math.hypot(d.x, d.z); if (l > 1e-3) { fx = d.x / l; fz = d.z / l; } }
				else { fx = Math.sin(s.yaw); fz = Math.cos(s.yaw); }
				const wx = (fx * dz - fz * dx) * step, wz = (fz * dz + fx * dx) * step;
				// world -> room frame
				const c = Math.cos(s.yaw), sn = Math.sin(s.yaw);
				P.offset[0] += wx * c - wz * sn;
				P.offset[2] += wx * sn + wz * c;
				P.offset[0] = Math.max(-3, Math.min(3, P.offset[0]));
				P.offset[2] = Math.max(-3, Math.min(3, P.offset[2]));
			}
			if (dy) P.offset[1] = Math.max(-0.5, Math.min(1.5, P.offset[1] + dy));
			if (dr) P.rotationDeg = ((P.rotationDeg + dr + 540) % 360) - 180;
			if (this.editPerRoom) this.rooms[this.key(s)] = P; else this.placement = P;
			this.placeAll();
		}
		if (used)
		{
			if (e.preventDefault) e.preventDefault();
			if (e.stopPropagation) e.stopPropagation();
			this.showHint();
		}
		return used;
	}

	public endEdit(save: boolean): void
	{
		if (!this.editing) return;
		if (save) { this.save(); this.core.toast('Dancer position saved for ' + (this.editPerRoom ? 'this VIP room.' : 'every VIP room.')); }
		else if (this.editBackup) { this.placement = this.editBackup.placement; this.rooms = this.editBackup.rooms; this.placeAll(); }
		this.editing = null;
		this.editBackup = null;
		if (this.keyFn && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('keydown', this.keyFn, true);
		this.keyFn = null;
		const w = this.core.w;
		try { if (typeof this.core.releaseMouse === 'function') this.core.releaseMouse(OWNER); else if (w && typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking(OWNER, false); } catch (e) { /* ignore */ }
		if (this.hint && this.hint.parentNode) this.hint.parentNode.removeChild(this.hint);
		this.hint = null;
	}

	private showHint(): void
	{
		if (typeof document === 'undefined' || !document.createElement || !this.editing) return;
		if (!this.hint)
		{
			const el = document.createElement('div');
			el.style.cssText = 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:9999;padding:10px 14px;border-radius:10px;'
				+ 'background:rgba(20,6,16,0.82);color:#fff;font:13px/1.45 sans-serif;text-align:center;pointer-events:none;border:1px solid rgba(255,60,170,0.6)';
			if (document.body) document.body.appendChild(el);
			this.hint = el;
		}
		const P = this.placementOf(this.editing);
		this.hint.innerHTML = '<b>VIP dancer placement</b> (' + (this.editPerRoom ? 'this room only' : 'all VIP rooms') + ')<br>'
			+ 'Arrows / WASD move &middot; Shift fine &middot; Q / E turn &middot; PgUp / PgDn height &middot; P this room only &middot; R reset<br>'
			+ 'Enter save &middot; Esc cancel<br><span style="opacity:.7">offset ' + P.offset.map((x) => x.toFixed(2)).join(', ') + ' &middot; turn ' + P.rotationDeg.toFixed(0) + '&deg;</span>';
	}

	// --------------------------------------------------------------- api

	/** Adds the dancer calls to the clubs API (and exposes it as window.realismClubs when free). */
	public extendApi(api: any): void
	{
		if (!api) return;
		const self = this;
		api.editDancer = (): boolean => self.edit();
		api.setDancerOffset = (x: number, y: number, z: number, rotDeg?: number, thisRoomOnly?: boolean): DancerPlacement =>
		{
			let slot: RoomSlot = null;
			if (thisRoomOnly) { const p = new THREE.Vector3(); if (self.core.playerPos(p)) slot = self.roomOf(p); }
			return self.setOffset(x, y, z, rotDeg, slot || undefined);
		};
		api.getDancerOffset = (): DancerPlacement => ({ offset: self.placement.offset.slice(), rotationDeg: self.placement.rotationDeg });
		api.resetDancerOffset = (): void => self.reset();
		Object.defineProperty(api, 'vipDancers', { get: () => ({ rooms: self.slots.length, alive: self.alive.length, model: ['none', 'loading', 'ready', 'stand-in'][self.modelState], models: self.models.map((m) => ({ path: m.def.path, state: ['none', 'loading', 'ready', 'failed'][m.state], standing: m.state === 2 ? +(m.skinH * m.fit).toFixed(3) : null, fit: m.fit })), stats: self.stats }), configurable: true });
		try { if (typeof window !== 'undefined' && !(window as any).realismClubs) (window as any).realismClubs = api; } catch (e) { /* ignore */ }
	}
}
