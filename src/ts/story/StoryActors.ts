/*
 * StoryActors.ts  [Q]
 * -------------------
 * Story cast (realism-config.js story.cast) and the people a mission spawns.
 *
 * A cast entry: { displayName, model, gender, scale, heightM, skin, shirt, pants, shoes, tint, voicePitch }.
 *  - model ''           -> the game's own male / female NPC model (already loaded by the pedestrians), dressed
 *                          in the entry's colours (vertex colours by bone, like the pedestrians).
 *  - model 'build/...'  -> that GLB (loaded once, shared). scale = the file's unit scale (0.01 = exported in
 *                          centimetres, like the game's characters; 1 = metres). By default (fit: true) the model is
 *                          then fitted to heightM, so a wrong scale can't make a giant; fit: false uses scale as is.
 *                          sizeMul (default 1) is an extra multiplier on top. Clips 'walk' / 'idle' / 'sit' are used when the
 *                          file has them; otherwise the default model's clips are borrowed (same bone names).
 *  - a missing / broken file falls back to the default model with one console.warn, never an error.
 *  - nothing loaded yet (or headless) -> a simple box person in the entry's colours.
 * Adrian is the player: story.cast.adrian.model is optional (the player's own model by default).
 *
 * StoryActor: place / walkTo / follow / face / anim ('idle' | 'sit' | 'talk' | 'walk') / show; update(dt) is
 * allocation free; dispose() removes and frees everything it made.
 */

import * as THREE from 'three';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { loadSharedModel } from '../world/RealismNPCs';
import { CastEntry } from './StoryTypes';
import { solveSitPose, SitPose } from './StorySit';
import { StoryNav, NavAgent, makeAgent } from './StoryNav';

/** Built-in cast (realism-config.js story.cast entries are merged over these). */
export const DEFAULT_CAST: { [id: string]: CastEntry } = {
	adrian: { displayName: 'Adrian', gender: 'male', model: '', heightM: 1.80, youngHeightM: 1.74, skin: [0.87, 0.67, 0.5], shirt: [0.16, 0.2, 0.28], pants: [0.2, 0.22, 0.26], tint: '#f1c40f' },
	ethan: { displayName: 'Ethan', gender: 'male', heightM: 1.76, skin: [0.72, 0.52, 0.36], shirt: [0.85, 0.32, 0.12], pants: [0.25, 0.3, 0.5], tint: '#ff9f43' },
	lucia: { displayName: 'Lucia', gender: 'female', heightM: 1.66, skin: [0.87, 0.67, 0.5], shirt: [0.55, 0.12, 0.2], pants: [0.12, 0.12, 0.13], tint: '#ff6b9a' },
	riaz: { displayName: 'Riaz', gender: 'male', heightM: 1.79, skin: [0.72, 0.52, 0.36], shirt: [0.1, 0.1, 0.11], pants: [0.1, 0.1, 0.11], tint: '#c0392b' },
	sameer: { displayName: 'Sameer', gender: 'male', heightM: 1.81, skin: [0.72, 0.52, 0.36], shirt: [0.32, 0.12, 0.12], pants: [0.14, 0.14, 0.16], tint: '#e74c3c' },
	marcus: { displayName: 'Marcus Reed', gender: 'male', heightM: 1.84, skin: [0.55, 0.38, 0.26], shirt: [0.82, 0.84, 0.86], pants: [0.2, 0.22, 0.28], tint: '#3498db' },
	park: { displayName: 'Detective Park', gender: 'female', heightM: 1.65, skin: [0.96, 0.8, 0.66], shirt: [0.3, 0.32, 0.36], pants: [0.18, 0.18, 0.2], tint: '#5dade2' },
	nia: { displayName: 'Nia', gender: 'female', heightM: 1.64, skin: [0.55, 0.38, 0.26], shirt: [0.2, 0.55, 0.3], pants: [0.25, 0.3, 0.5], tint: '#2ecc71' },
	tomas: { displayName: 'Tomas', gender: 'male', heightM: 1.75, skin: [0.72, 0.52, 0.36], shirt: [0.24, 0.34, 0.5], pants: [0.3, 0.32, 0.36], tint: '#95a5a6' },
	farah: { displayName: 'Farah', gender: 'female', heightM: 1.67, skin: [0.72, 0.52, 0.36], shirt: [0.55, 0.3, 0.6], pants: [0.12, 0.12, 0.13], tint: '#a569bd' },
	holt: { displayName: 'Deputy Commissioner Holt', gender: 'male', heightM: 1.8, skin: [0.98, 0.86, 0.74], shirt: [0.12, 0.16, 0.3], pants: [0.12, 0.16, 0.3], tint: '#34495e' },
	sloane: { displayName: 'Judge Sloane', gender: 'female', heightM: 1.68, skin: [0.96, 0.8, 0.66], shirt: [0.08, 0.08, 0.09], pants: [0.08, 0.08, 0.09], tint: '#7f8c8d' },
	mother: { displayName: 'Mother', gender: 'female', heightM: 1.64, skin: [0.87, 0.67, 0.5], shirt: [0.45, 0.55, 0.7], pants: [0.3, 0.32, 0.36], tint: '#f8c291' },
	ethansMother: { displayName: "Ethan's Mother", gender: 'female', heightM: 1.63, skin: [0.72, 0.52, 0.36], shirt: [0.2, 0.2, 0.24], pants: [0.14, 0.14, 0.16], tint: '#b8a089' },
	ethansFather: { displayName: "Ethan's Father", gender: 'male', heightM: 1.8, skin: [0.72, 0.52, 0.36], shirt: [0.3, 0.3, 0.34], pants: [0.16, 0.16, 0.18], tint: '#8d7b68' },
	officerDaniels: { displayName: 'Officer Daniels', gender: 'male', heightM: 1.82, skin: [0.96, 0.8, 0.66], shirt: [0.1, 0.16, 0.34], pants: [0.1, 0.12, 0.2], tint: '#2f6fe4' },
	officerRuiz: { displayName: 'Officer Ruiz', gender: 'male', heightM: 1.77, skin: [0.72, 0.52, 0.36], shirt: [0.1, 0.16, 0.34], pants: [0.1, 0.12, 0.2], tint: '#2f6fe4' },
	cashier: { displayName: 'Cashier', gender: 'female', heightM: 1.66, skin: [0.55, 0.38, 0.26], shirt: [0.85, 0.15, 0.15], pants: [0.2, 0.25, 0.4], tint: '#e67e22' },
	dispatcher: { displayName: 'Dispatcher', gender: 'female' },
	customer: { displayName: 'Customer', gender: 'male', heightM: 1.75, skin: [0.96, 0.8, 0.66], shirt: [0.5, 0.5, 0.52], pants: [0.3, 0.32, 0.36] },
};

const SHOES = [0.16, 0.14, 0.13];
const SKIN_WHITE = [1, 1, 1];   // skin keeps the texture colour
const WARNED: { [path: string]: boolean } = {};

/**
 * [U] The cast table: window.REALISM_STORY_CHARACTERS (realism-story-characters.js) first, then the older
 * realism-config.js story.cast for anything it doesn't define (field by field, the characters file wins).
 */
export function storyCast(storyCfg: any): any
{
	const w: any = typeof window !== 'undefined' ? window : null;
	const chars: any = w && w.REALISM_STORY_CHARACTERS && typeof w.REALISM_STORY_CHARACTERS === 'object' ? w.REALISM_STORY_CHARACTERS : null;
	const old: any = storyCfg && storyCfg.cast && typeof storyCfg.cast === 'object' ? storyCfg.cast : null;
	if (!chars) return old;
	if (!old) return chars;
	const out: any = {};
	for (const id in old) if (old.hasOwnProperty(id)) out[id] = old[id];
	for (const id in chars)
	{
		if (!chars.hasOwnProperty(id) || id.charAt(0) === '_') continue;
		const a = old[id], b = chars[id];
		if (!a || typeof a !== 'object' || !b || typeof b !== 'object') { out[id] = b; continue; }
		const m: any = {};
		for (const k in a) if (a.hasOwnProperty(k)) m[k] = a[k];
		for (const k in b) if (b.hasOwnProperty(k) && b[k] !== undefined) m[k] = b[k];
		out[id] = m;
	}
	return out;
}

/** cast[id] merged from the defaults and realism-config.js story.cast (a fresh object). */
export function castEntry(id: string, cfgCast: any): CastEntry
{
	const out: any = {};
	const d: any = DEFAULT_CAST[id];
	if (d) for (const k in d) if (d.hasOwnProperty(k)) out[k] = d[k];
	const c: any = cfgCast && typeof cfgCast === 'object' ? cfgCast[id] : null;
	if (c && typeof c === 'object') for (const k in c) if (c.hasOwnProperty(k) && c[k] !== undefined) out[k] = c[k];
	if (!out.displayName) out.displayName = id.charAt(0).toUpperCase() + id.slice(1);
	if (!out.gender) out.gender = 'male';
	if (!(out.heightM > 0)) out.heightM = out.gender === 'female' ? 1.66 : 1.78;
	if (!(out.scale > 0)) out.scale = 0.01;
	if (!(out.sizeMul > 0)) out.sizeMul = 1;
	return out as CastEntry;
}

/** The NPC system's loaded default variant for a gender (or null before the GLBs are in / headless). */
function defaultVariant(world: any, gender: string): any
{
	const npcs: any = world.realismNPCs;
	const vars: any[] = npcs && npcs.modelVariants ? npcs.modelVariants : [];
	if (!vars.length) return null;
	const want = gender === 'female' ? 'female' : 'male';
	for (let i = 0; i < vars.length; i++) { const k = String(vars[i].key).toLowerCase(); if (k === want) return vars[i]; }
	for (let i = 0; i < vars.length; i++) if (String(vars[i].key).toLowerCase().indexOf(want) === 0) return vars[i];
	return vars[0];
}

const TMP = new THREE.Vector3();
const NAV_OUT = new Float32Array(2);
const DEG = Math.PI / 180;

export interface ActorOptions { nav?: StoryNav; playerModel?: { scene: any; animations: any[] }; camera?: any; }

export class StoryActor
{
	public id: string;
	public cast: CastEntry;
	public root = new THREE.Group();
	public state = 'stand';          // stand | walk | follow | gone
	public anim = 'idle';            // idle | sit | talk | walk
	public talking = 0;              // seconds of talk gesture left
	public modelSource = 'standin';  // standin | default | custom | fallback
	private world: any;
	private visual = new THREE.Group();
	private mixer: any = null;
	private acts: { [k: string]: any } = {};
	private wWalk = 0; private wIdle = 1; private wSit = 0;
	private scale = 1; private minY = 0; private hipY = 0.9;
	private tx = 0; private tz = 0; private speed = 1.4; private moveCb: () => void = null;
	private followObj: any = null;
	private faceH = NaN;
	private legs: THREE.Object3D[] = [];
	private head: THREE.Object3D = null;
	private t = 0;
	private animAcc = 0;
	private heightOf: (x: number, z: number) => number;
	private disposables: any[] = [];
	/** [U] collision / steering state (StoryNav) */
	public nav: StoryNav = null;
	public agent: NavAgent = makeAgent(0.28);
	public sitPose: SitPose = null;
	public lastNav = 0;              // 0 walking, 1 arrived, 2 rescued (last frame)
	private opts: ActorOptions;
	private model: any = null;
	private sitBack = 0.1;
	/** [U] seated on an edge (hips at the point, legs hanging) instead of on a chair (feet on the floor) */
	public perch = false;
	private doorT = 0;

	constructor(world: any, id: string, cast: CastEntry, heightOf: (x: number, z: number) => number, opts?: ActorOptions)
	{
		this.world = world;
		this.id = id;
		this.cast = cast;
		this.heightOf = heightOf;
		this.opts = opts || {};
		this.nav = this.opts.nav || null;
		this.root.name = 'storyActor:' + id;
		this.root.add(this.visual);
		this.build();
		if (world && world.graphicsWorld) world.graphicsWorld.add(this.root);
	}

	// ------------------------------------------------------------------ model

	private build(): void
	{
		const c = this.cast;
		let path = c.model ? String(c.model) : '';
		// the game's own male / female files are used like the pedestrians (shared, dressed in the cast colours)
		const def = /characters\/(male|female)\.glb$/.exec(path);
		if (def) { c.gender = def[1] as any; c.model = ''; path = ''; this.wantDefault = true; }
		if (path)
		{
			this.standIn();   // shown until the file is in
			loadSharedModel(path, (gltf: any) =>
			{
				if (this.state === 'gone') return;
				try { this.useGltf(gltf, true); this.modelSource = 'custom'; }
				catch (e) { this.warnOnce(path, e); this.wantDefault = true; this.useDefault(); }
			}, () => { if (this.state !== 'gone') { this.warnOnce(path, null); this.wantDefault = true; this.useDefault(); } });
			return;
		}
		const pm = this.opts.playerModel;
		if (pm && pm.scene)
		{
			try { this.useGltf(pm, true, null, true); this.modelSource = 'player'; return; }
			catch (e) { console.warn('[Realism] story actor: player model clone failed, using the default model', e); }
		}
		this.wantDefault = true;
		this.useDefault();
	}

	/** True while a default-model actor still shows the box stand-in (the NPC models load after the world). */
	private wantDefault = false;
	private retryT = 0;

	private warnOnce(path: string, e: any): void
	{
		if (WARNED[path]) return;
		WARNED[path] = true;
		console.warn('[Realism] story cast "' + this.id + '": model ' + path + ' could not be loaded, using the default ' + (this.cast.gender || 'male') + ' model instead.', e || '');
	}

	private useDefault(): void
	{
		const v = defaultVariant(this.world, this.cast.gender || 'male');
		if (!v) { if (this.modelSource !== 'standin' || !this.legs.length) this.standIn(); return; }
		try
		{
			this.useGltf(v.gltf, false, v);
			this.modelSource = this.cast.model ? 'fallback' : 'default';
		}
		catch (e) { console.warn('[Realism] story actor model failed', this.id, e); this.standIn(); }
	}

	private clear(): void
	{
		while (this.visual.children.length) this.visual.remove(this.visual.children[0]);
		for (const d of this.disposables) { try { d.dispose(); } catch (e) { /* ignore */ } }
		this.disposables.length = 0;
		if (this.mixer) { try { this.mixer.stopAllAction(); } catch (e) { /* ignore */ } }
		this.mixer = null; this.acts = {}; this.legs.length = 0; this.head = null;
	}

	private useGltf(gltf: any, custom: boolean, variant?: any, fromPlayer?: boolean): void
	{
		this.clear();
		const model = SkeletonUtils.clone(gltf.scene) as any;
		this.model = model;
		// the live player model is mid-animation: put its skeleton back in the bind pose first
		if (fromPlayer) model.traverse((n: any) => { if (n.isSkinnedMesh && n.skeleton && typeof n.skeleton.pose === 'function') { try { n.skeleton.pose(); } catch (e) { /* ignore */ } } });
		if (fromPlayer)
		{
			// drop what the player holds (weapons, phone, lights hung on the hand bones): only the body stays
			const extra: any[] = [];
			model.traverse((n: any) => { if (n !== model && !n.isBone && !n.isSkinnedMesh && n.parent && n.parent.isBone) extra.push(n); });
			for (const n of extra) n.parent.remove(n);
		}
		let geom: any = null, skinned: any = null;
		const dv = variant || defaultVariant(this.world, this.cast.gender || 'male');
		model.traverse((n: any) =>
		{
			if (!n.isMesh) return;
			n.geometry = n.geometry.clone();
			this.disposables.push(n.geometry);
			if (!geom) { geom = n.geometry; skinned = n; }
			if (!custom && dv && dv.material) { n.material = dv.material.clone(); this.disposables.push(n.material); }
			n.castShadow = false; n.receiveShadow = true; n.frustumCulled = false;
		});
		this.visual.add(model);
		model.updateMatrixWorld(true);
		const bounds = new THREE.Box3().setFromObject(model);
		const bh = bounds.max.y - bounds.min.y;
		if (variant)
		{
			// same fit as the pedestrians, rescaled to this cast member's height
			const cfgH = this.cfgHeight(variant.key);
			this.scale = (variant.baseScale || 1) * (variant.scale || 1) * ((this.cast.heightM || cfgH) / cfgH) * ((this.cast as any).sizeMul || 1);
			this.minY = variant.minY || 0;
		}
		else
		{
			const c: any = this.cast;
			this.scale = c.fit === false || !(bh > 0.001) ? (c.scale || 0.01) : (c.heightM || 1.75) / bh;
			this.scale *= c.sizeMul || 1;
			this.minY = bounds.min.y;
		}
		this.mixer = new THREE.AnimationMixer(model);
		const own = gltf.animations || [];
		const find = (n: string) => { if (!n) return null; for (let i = 0; i < own.length; i++) if (own[i].name === n) return own[i]; return null; };
		const clips = dv && dv.clips ? dv.clips : {};
		const ov: any = (this.cast as any).anims || {};
		const mk = (k: string, clip: any) => { if (!clip) return; const a = this.mixer.clipAction(clip); a.play(); a.setEffectiveWeight(0); this.acts[k] = a; };
		mk('walk', find(ov.walk) || find('walk') || find('run') || (fromPlayer ? null : clips.walk));
		mk('idle', find(ov.idle) || find('idle') || (fromPlayer ? null : clips.idle || clips.walk));
		// [U] seated pose: solved per rig from the joint positions (StorySit), unless the cast names its own clip.
		// (The shared NPC 'sit' clip rotates about fixed local axes, which splays the legs on some rigs.)
		let sitClip: any = find(ov.sit);
		this.sitPose = null;
		if (!sitClip)
		{
			try { this.sitPose = solveSitPose(fromPlayer ? model : gltf.scene, 'story_sit_' + (fromPlayer ? 'player' : (variant ? variant.key : this.id))); sitClip = this.sitPose.clip; }
			catch (e) { console.warn('[Realism] story actor sit pose failed', this.id, e); sitClip = clips.sit || clips.idle; }
		}
		mk('sit', sitClip);
		const sb = Number((this.cast as any).sitBack);
		this.sitBack = isFinite(sb) ? sb : 0.1;
		const rot: any = (this.cast as any).rotation;
		if (Array.isArray(rot) && rot.length === 3) model.rotation.set((+rot[0] || 0) * DEG, (+rot[1] || 0) * DEG, (+rot[2] || 0) * DEG);
		if (!custom) this.dress(geom, skinned);
		this.hipY = this.findHip(skinned);
		this.findHead(skinned);
		this.applyFit();
	}

	private cfgHeight(key: string): number
	{
		const w: any = typeof window !== 'undefined' ? window : {};
		const cfg: any = (this.world && this.world.realismCfg) || w.REALISM_CONFIG || {};
		const m = cfg.player && cfg.player.models ? cfg.player.models[key] : null;
		return m && Number(m.height) > 0 ? Number(m.height) : 1.7;
	}

	private standIn(): void
	{
		this.clear();
		const c = this.cast;
		const col = (a: number[], d: number[]) => { const v = a && a.length === 3 ? a : d; return new THREE.Color(v[0], v[1], v[2]); };
		const mats: any[] = [];
		const m = (cc: THREE.Color) => { const mm = new THREE.MeshLambertMaterial({ color: cc }); mats.push(mm); return mm; };
		const H = (c.heightM || 1.75) / 1.75;
		const g = new THREE.Group();
		const geo = (w: number, h: number, d: number) => { const b = new THREE.BoxBufferGeometry(w, h, d); this.disposables.push(b); return b; };
		const torso = new THREE.Mesh(geo(0.44, 0.62, 0.24), m(col(c.shirt, [0.5, 0.5, 0.5]))); torso.position.y = 1.12; g.add(torso);
		const head = new THREE.Mesh(geo(0.24, 0.26, 0.24), m(col(c.skin, [0.87, 0.67, 0.5]))); head.position.y = 1.58; g.add(head);
		this.head = head;
		for (let s = -1; s <= 1; s += 2)
		{
			const pivot = new THREE.Group(); pivot.position.set(0.11 * s, 0.82, 0);
			const leg = new THREE.Mesh(geo(0.17, 0.8, 0.19), m(col(c.pants, [0.2, 0.25, 0.4]))); leg.position.y = -0.4;
			pivot.add(leg); g.add(pivot); this.legs.push(pivot);
		}
		for (const mm of mats) this.disposables.push(mm);
		g.scale.setScalar(H);
		this.visual.add(g);
		this.scale = 1; this.minY = 0; this.hipY = 0.82 * H;
		this.modelSource = 'standin';
		this.applyFit();
	}

	/** Paints the cast colours into vertex colours by bone (same as RealismNPCs dress()). */
	private dress(geom: any, skinned: any): void
	{
		if (!geom) return;
		const c = this.cast;
		const shirt = c.shirt || [0.5, 0.5, 0.5], pants = c.pants || [0.2, 0.25, 0.4], shoes = c.shoes || SHOES;
		const pos = geom.getAttribute('position'), si = geom.getAttribute('skinIndex'), sw = geom.getAttribute('skinWeight');
		if (!pos) return;
		const n = pos.count;
		let colA = geom.getAttribute('color');
		if (!colA) { colA = new THREE.BufferAttribute(new Float32Array(n * 3), 3); geom.setAttribute('color', colA); }
		const bones = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
		const names: string[] = [];
		for (let i = 0; i < bones.length; i++) names.push(String(bones[i].name).toLowerCase());
		const arr = colA.array;
		for (let i = 0; i < n; i++)
		{
			let bi = 0, bw = -1;
			for (let k = 0; k < 4; k++) { const wv = sw ? sw.array[i * sw.itemSize + k] : 0; if (wv > bw) { bw = wv; bi = si ? si.array[i * si.itemSize + k] : 0; } }
			const name = names[bi] || '';
			let col = shirt;
			if (name.indexOf('head') >= 0 || name.indexOf('neck') >= 0 || name.indexOf('hand') >= 0) col = SKIN_WHITE;
			else if (name.indexOf('foot') >= 0 || name.indexOf('toe') >= 0) col = shoes;
			else if (name.indexOf('leg') >= 0 || name.indexOf('hips') >= 0) col = pants;
			arr[i * 3] = col[0]; arr[i * 3 + 1] = col[1]; arr[i * 3 + 2] = col[2];
		}
		colA.needsUpdate = true;
	}

	private findHip(skinned: any): number
	{
		try
		{
			const bones: any[] = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
			for (let i = 0; i < bones.length; i++)
			{
				const nm = String(bones[i].name).toLowerCase();
				if (nm.indexOf('hips') >= 0 || nm.indexOf('pelvis') >= 0)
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

	private findHead(skinned: any): void
	{
		const bones: any[] = skinned && skinned.skeleton ? skinned.skeleton.bones : [];
		for (let i = 0; i < bones.length; i++) if (String(bones[i].name).toLowerCase() === 'head') { this.head = bones[i]; return; }
	}

	private applyFit(): void
	{
		const sitting = this.anim === 'sit';
		const s = this.scale;   // [U] never shrink a seated model (the old 0.72 hack made seated people tiny)
		this.visual.scale.set(s, s, s);
		const off: any = (this.cast as any).offset;
		const ox = Array.isArray(off) ? +off[0] || 0 : 0, oy = Array.isArray(off) ? +off[1] || 0 : 0, oz = Array.isArray(off) ? +off[2] || 0 : 0;
		if (sitting && this.sitPose && this.perch)
		{
			// perched on an edge (a car hood, a wall): the hip joints a few cm above the point, legs hang over the edge
			this.visual.position.set(ox, 0.08 - this.sitPose.hipY * s + oy, -this.sitPose.hipZ * s + oz);
		}
		else if (sitting && this.sitPose)
		{
			// soles on the floor (the point's y), hip joints sitBack behind the seat point: thighs on the seat
			this.visual.position.set(ox, -this.sitPose.soleY * s + oy, -this.sitPose.hipZ * s - this.sitBack + oz);
		}
		else if (sitting) this.visual.position.set(ox, -this.hipY * s + 0.46 + oy, oz);
		else this.visual.position.set(ox, -this.minY * s + oy, oz);
		if (sitting && this.legs.length) { this.legs[0].rotation.x = -Math.PI / 2; this.legs[1].rotation.x = -Math.PI / 2; }
	}

	/** Head height above the feet in metres (for camera look-ats). */
	public headHeight(): number { return (this.anim === 'sit' ? 1.2 : 1.6) * ((this.cast.heightM || 1.75) / 1.75); }

	/** [U] Seated knee / thigh angles in degrees (tests): thigh pitch, knee bend, shin from vertical. */
	public sitAngles(): any
	{
		if (!this.sitPose) return null;
		const a: any = this.sitPose.angles, o: any = {};
		for (const k in a) o[k] = a[k] / DEG;
		return o;
	}

	// ------------------------------------------------------------------ control

	public place(x: number, y: number, z: number, heading?: number): void
	{
		this.root.position.set(x, y, z);
		this.agent.x = x; this.agent.y = y; this.agent.z = z; this.agent.pathN = 0; this.agent.stuckT = 0; this.agent.bestD = 1e9; this.agent.nearT = 0; this.agent.floorY = y;
		if (typeof heading === 'number' && isFinite(heading)) { this.root.rotation.set(0, heading, 0); this.faceH = NaN; }
		this.state = 'stand'; this.moveCb = null; this.followObj = null;
		if (this.anim === 'walk') this.setAnim('idle');
	}

	public walkTo(x: number, z: number, speed: number, cb: () => void): void
	{
		if (this.anim === 'sit') this.setAnim('idle');
		this.tx = x; this.tz = z; this.speed = speed; this.moveCb = cb; this.followObj = null; this.state = 'walk'; this.faceH = NaN;
	}

	public follow(obj: any): void { this.followObj = obj; this.moveCb = null; this.state = obj ? 'follow' : 'stand'; this.faceH = NaN; if (this.anim === 'sit') this.setAnim('idle'); }

	public face(heading: number): void { this.faceH = heading; }

	public faceTo(x: number, z: number): void
	{
		const p = this.root.position;
		if (Math.abs(x - p.x) + Math.abs(z - p.z) > 0.01) this.faceH = Math.atan2(x - p.x, z - p.z);
	}

	public setAnim(a: string): void
	{
		if (a === 'talk') { this.talking = 2.5; return; }
		this.anim = a === 'sit' || a === 'walk' ? a : 'idle';
		this.applyFit();
	}

	public show(on: boolean): void { this.root.visible = on; }

	public get visible(): boolean { return this.root.visible; }

	// ------------------------------------------------------------------ per frame (no allocations)

	public update(dt: number, camPos: THREE.Vector3): void
	{
		if (this.state === 'gone') return;
		this.t += dt;
		if (this.modelSource === 'standin' && this.wantDefault)
		{
			this.retryT += dt;
			if (this.retryT > 1) { this.retryT = 0; if (defaultVariant(this.world, this.cast.gender || 'male')) this.useDefault(); }
		}
		if (this.talking > 0) this.talking -= dt;
		let moving = false;
		const p = this.root.position;
		let has = false, tx = 0, tz = 0, speed = this.speed, stopAt = 0.2;
		const nav = this.nav;
		if (this.state === 'walk') { tx = this.tx; tz = this.tz; has = true; }
		else if (this.state === 'follow' && this.followObj && this.followObj.position)
		{
			const fp = this.followObj.position;
			const dx = p.x - fp.x, dz = p.z - fp.z;
			const d = Math.sqrt(dx * dx + dz * dz);
			if (d > 45 || Math.abs(fp.y - p.y) > 3)
			{
				// the player went far away / into or out of an interior set: come through the door (appear behind the player)
				this.doorT += dt;
				if (d > 45 || this.doorT > 0.8)
				{
					this.doorT = 0;
					this.appearBehind(fp.x, fp.y, fp.z);
				}
			}
			else
			{
				this.doorT = 0;
				// keep 1.5..2.5 m from the player, on our side of them
				if (d > 2.5 || d < 1.1)
				{
					const k = d > 1e-3 ? 2.0 / d : 0;
					tx = fp.x + dx * k; tz = fp.z + dz * k;
					speed = d > 7 ? 4.0 : (d < 1.1 ? 1.1 : 1.6); has = true; stopAt = 0.3;
				}
				else if (nav && nav.doors.length)
				{
					// standing in a doorway: step 1.8 m out of it
					const di = nav.nearDoor(p.x, p.y, p.z, 1.1);
					if (di >= 0)
					{
						const ddx = p.x - nav.doors[di], ddz = p.z - nav.doors[di + 2];
						const dl = Math.max(0.05, Math.sqrt(ddx * ddx + ddz * ddz));
						tx = nav.doors[di] + ddx / dl * 1.8; tz = nav.doors[di + 2] + ddz / dl * 1.8; speed = 1.4; has = true; stopAt = 0.3;
					}
				}
			}
		}
		if (has)
		{
			if (nav)
			{
				const ag = this.agent;
				ag.x = p.x; ag.y = p.y; ag.z = p.z;
				const r = nav.step(ag, tx, tz, speed, stopAt, dt, true, NAV_OUT);
				this.lastNav = r;
				if (r === 2)
				{
					// stuck even with a path: reappear next to the target where the camera doesn't look
					nav.rescuePoint(ag, tx, tz, p.y, this.opts.camera || (this.world ? this.world.camera : null), NAV_OUT);
					ag.x = NAV_OUT[0]; ag.z = NAV_OUT[1]; ag.nearT = 0;
					ag.floorY = nav.floorAt(ag, ag.x, ag.z, p.y);
				}
				p.x = ag.x; p.z = ag.z;
				if (isFinite(ag.floorY) && Math.abs(ag.floorY - p.y) < 1.6) p.y += (ag.floorY - p.y) * Math.min(1, dt * 10);
				ag.y = p.y;
				if (r === 0 && NAV_OUT[0] > 1e-4) { this.turnTo(NAV_OUT[1], dt); moving = true; }
				if ((r === 1 || r === 2) && this.state === 'walk')
				{
					const cb = this.moveCb;
					this.moveCb = null; this.state = 'stand';
					if (cb) { try { cb(); } catch (e) { /* ignore */ } }
				}
			}
			else
			{
				const dx = tx - p.x, dz = tz - p.z;
				const d = Math.sqrt(dx * dx + dz * dz);
				if (d > stopAt)
				{
					const st = Math.min(d - stopAt * 0.5, speed * dt);
					p.x += dx / d * st; p.z += dz / d * st;
					const y = this.heightOf(p.x, p.z);
					if (isFinite(y) && Math.abs(y - p.y) < 1.5) p.y += (y - p.y) * Math.min(1, dt * 8);
					this.turnTo(Math.atan2(dx, dz), dt);
					moving = true;
				}
				else if (this.state === 'walk')
				{
					const cb = this.moveCb;
					this.moveCb = null; this.state = 'stand';
					if (cb) { try { cb(); } catch (e) { /* ignore */ } }
				}
			}
		}
		if (!moving && isFinite(this.faceH)) this.turnTo(this.faceH, dt);
		// talk gesture: a small sway of the body (own group, set absolutely, so it never drifts)
		this.visual.rotation.y = this.talking > 0 && !moving ? Math.sin(this.t * 2.3) * 0.06 : 0;
		const sit = this.anim === 'sit';
		const ww = moving ? 1 : 0, wi = !moving && !sit ? 1 : 0, ws = sit && !moving ? 1 : 0;
		const f = Math.min(1, dt * 6);
		this.wWalk += (ww - this.wWalk) * f; this.wIdle += (wi - this.wIdle) * f; this.wSit += (ws - this.wSit) * f;
		if (this.mixer)
		{
			let far = false;
			if (camPos) { this.root.getWorldPosition(TMP); far = TMP.distanceToSquared(camPos) > 50 * 50; }
			this.animAcc += dt;
			if (far && this.animAcc < 0.25) return;
			const step = this.animAcc; this.animAcc = 0;
			if (this.acts.walk) this.acts.walk.setEffectiveWeight(this.wWalk);
			if (this.acts.idle) this.acts.idle.setEffectiveWeight(this.wIdle);
			if (this.acts.sit) this.acts.sit.setEffectiveWeight(this.wSit);
			this.mixer.update(step * (moving && speed > 3 ? 1.6 : 1));
		}
		else if (this.legs.length)
		{
			const a = moving ? Math.sin(this.t * 8) * 0.5 : 0;
			const sl = this.anim === 'sit' && !moving ? -Math.PI / 2 : 0;
			this.legs[0].rotation.x = sl + a; this.legs[1].rotation.x = sl - a;
			if (this.head) this.head.rotation.x = this.talking > 0 ? Math.sin(this.t * 7.3) * 0.12 : 0;
		}
	}

	/** [U] Follower catching up through a door / across a level change: a free spot ~2 m behind the player. */
	private appearBehind(x: number, y: number, z: number): void
	{
		const f: any = this.followObj;
		let h = 0;
		if (f && f.orientation && (Math.abs(f.orientation.x) + Math.abs(f.orientation.z)) > 1e-3) h = Math.atan2(f.orientation.x, f.orientation.z);
		else if (f && f.rotation) h = f.rotation.y;
		let px = x - Math.sin(h) * 2, pz = z - Math.cos(h) * 2, py = y;
		if (this.nav)
		{
			const ag = this.agent;
			ag.x = px; ag.y = y; ag.z = pz; ag.nearT = 0;
			this.nav.gather(ag, 0);
			if (this.nav.blockedAll(px, pz, y, ag.radius)) { this.nav.rescuePoint(ag, x, z, y, null, NAV_OUT); px = NAV_OUT[0]; pz = NAV_OUT[1]; }
			ag.x = px; ag.z = pz; ag.nearT = 0; this.nav.gather(ag, 0);
			const fy = this.nav.floorAt(ag, px, pz, y);
			if (isFinite(fy)) py = fy;
		}
		else { const g = this.heightOf(px, pz); if (isFinite(g) && Math.abs(g - y) < 2) py = g; }
		this.root.position.set(px, py, pz);
		this.agent.x = px; this.agent.y = py; this.agent.z = pz; this.agent.pathN = 0; this.agent.floorY = py;
	}

	private turnTo(h: number, dt: number): void
	{
		let dh = h - this.root.rotation.y;
		while (dh > Math.PI) dh -= Math.PI * 2;
		while (dh < -Math.PI) dh += Math.PI * 2;
		this.root.rotation.y += dh * Math.min(1, dt * 7);
	}

	public dispose(): void
	{
		this.state = 'gone';
		if (this.root.parent) this.root.parent.remove(this.root);
		this.clear();
	}
}
