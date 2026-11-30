/*
 * RealismForSale.ts  [G]
 * ----------------------
 * For Sale signs, realtor calls, the phone dialer and property map markers, on top of
 * RealismProperties (C10, (world as any).realismProperties) and the SV Realty site (svrealty.sv).
 *
 *  - One sign in front of every property that is for sale (not owned). Mountain homes use the spot
 *    RealismMountainHomes picked by their driveway; other buildings get a spot 3 m out from their
 *    front door (DoorSystem group 'b<index>'), else on the face nearest a road. Buying removes the
 *    sign, selling puts it back.
 *  - Sign model: properties.forSaleSign = { model, scale, rotation, offset } (realism-config.js),
 *    loaded once with loadSharedModel (path, /path, then assetFallbackUrl + path) and drawn as one
 *    InstancedMesh per mesh of the .glb. Until it loads, or when it is missing, a procedural sign
 *    (2 InstancedMeshes: posts + board) stands in. All signs: 2-4 draw calls in total.
 *  - Realtor panels: each property has its own realtor (name + 555 number, RealismProperties
 *    realtorFor). The signs nearest the player (pool of 4, within ~24 m) get a small canvas panel
 *    with the realtor's name and number; far signs show the shared FOR SALE board only.
 *  - [E] near a sign (on foot) opens realismLaptop at svrealty.sv/p/<id> (Buy is on that page).
 *    The realtor is saved in the dialer's Realtors list.
 *  - Phone app "Phone" (dial pad, recents, realtors). Calling a realtor's number opens a call
 *    dialog (CivilMenu): ask about the property, price / details, "I want to buy it" -> confirm ->
 *    props.buy (bank funds, ownership saved, keys, sign removed), "Send me the listing" -> laptop.
 *  - Map markers (realismMap.addMarker): 'forsale:<id>' (short range) for properties for sale and
 *    'home:<id>' for the homes you own.
 *  - Home spawn: while you own a home, world.respawnPosition is in front of it (mountain homes:
 *    on the apron by the front door); selling them all restores the county respawn.
 *
 * (world as any).realismForSale = {
 *   signs(): Array<{ id, x, y, z, ry, visible }>   one per for-sale property
 *   nearest(): { id, dist } | null                  sign the [E] prompt is on
 *   openListing(id): boolean                        laptop -> svrealty.sv/p/<id>
 *   call(number: string): string                    'realtor' | 'unknown' | 'busy' (opens the dialog for a realtor)
 *   callApi: { lines, choose(i), rows }             the open call (tests)
 *   homeSpawn(): { x, y, z, ry } | null
 *   stats: { signs, model: 'procedural' | 'glb', panels, markers }
 * }
 *
 * Config (realism-config.js -> properties):
 *   forSaleSign: { model: 'build/assets/props/for_sale_sign.glb', scale: 1, rotation: [0, 0, 0], offset: [0, 0, 0], panelOffset: [0, 1.22, 0.07] }
 *   forSaleSigns: true        signs on / off
 *   forSaleMarkers: 'houses'  'houses' (houses + mountain homes) | 'all' | 'none'
 *   homeMarkers: true         markers on the homes you own
 *   homeSpawn: true           respawn at your home
 * localStorage 'realism.dialer.v1' = { v: 1, recent: [{ num, label, t }], realtors: { [seed]: ['b12', ...] } }
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { RealismCtx } from './RealismContext';
import { IUpdatable } from '../interfaces/IUpdatable';
import { loadSharedModel } from './RealismNPCs';
import { phoneDigits } from './RealismProperties';
import {
	esc, money, lsGet, lsSet, playerChar, playerPos, playerDrives, inputBlocked, CivilMenu, MenuSpec, MenuRow,
	EKey, registerPhoneApp, refreshPhoneApp, bindClicks, rrToast,
} from './RealismCivilCommon';
import { JobPrompt } from './RealismWorkTasks';

export const DIALER_KEY = 'realism.dialer.v1';

export interface ForSaleSettings
{
	enabled: boolean;
	model: string;
	scale: number;
	rotation: number[];
	offset: number[];
	panelOffset: number[];
	markers: string;
	homeMarkers: boolean;
	homeSpawn: boolean;
}

function vec3(v: any, d: number[]): number[]
{
	if (Array.isArray(v) && v.length >= 3 && v.every((x: any) => typeof x === 'number' && isFinite(x))) return [v[0], v[1], v[2]];
	if (typeof v === 'number' && isFinite(v)) return [v, v, v];
	return d.slice(0);
}

export function forSaleSettings(cfg: any): ForSaleSettings
{
	const p: any = (cfg && cfg.properties) || {};
	const s: any = p.forSaleSign || {};
	const m = typeof p.forSaleMarkers === 'string' ? p.forSaleMarkers : (p.forSaleMarkers === false ? 'none' : 'houses');
	return {
		enabled: p.forSaleSigns !== false,
		model: typeof s.model === 'string' ? s.model : 'build/assets/props/for_sale_sign.glb',
		scale: typeof s.scale === 'number' && isFinite(s.scale) && s.scale > 0 ? s.scale : 1,
		rotation: vec3(s.rotation, [0, 0, 0]),
		offset: vec3(s.offset, [0, 0, 0]),
		panelOffset: vec3(s.panelOffset, [0, 1.22, 0.07]),
		markers: m === 'all' || m === 'none' ? m : 'houses',
		homeMarkers: p.homeMarkers !== false,
		homeSpawn: p.homeSpawn !== false,
	};
}

interface Spot { id: string; bi: number; x: number; y: number; z: number; ry: number; spawn: { x: number; y: number; z: number; ry: number } }

const PANELS = 4;
const PANEL_RANGE = 24;
const USE_RANGE = 2.8;
const CELL = 32;

export class RealismForSale implements IUpdatable
{
	public updateOrder = 6;
	public settings: ForSaleSettings;
	public stats = { signs: 0, model: 'procedural', panels: 0, markers: 0, spots: 0 };
	public api: any;
	private ctx: RealismCtx;
	private world: any;
	private props: any;
	private spots: Spot[] = [];
	private spotById: { [id: string]: Spot } = {};
	private grid: { [k: string]: Spot[] } = {};
	private visible: Spot[] = [];
	private root = new THREE.Group();
	private inst: THREE.InstancedMesh[] = [];
	private instLocal: THREE.Matrix4[] = [];
	private panels: { mesh: THREE.Mesh; tex: THREE.Texture; canvas: any; id: string }[] = [];
	private prompt: JobPrompt;
	private anchor = new THREE.Vector3();
	private tmp = new THREE.Vector3();
	private cur: Spot = null;
	private curDist = 0;
	private t = 0;
	private tPanels = 0;
	private markerIds: { [id: string]: boolean } = {};
	private baseRespawn: CANNON.Vec3 = null;
	private call: any = null;
	private dialed = '';
	private dialNote = '';

	constructor(ctx: RealismCtx)
	{
		this.ctx = ctx;
		this.world = ctx.world;
		this.settings = forSaleSettings(ctx.cfg);
		this.props = (this.world as any).realismProperties;
		this.prompt = new JobPrompt(this.world, 'rrForSale');
		this.root.name = 'rrForSaleSigns';
		const w: any = this.world;
		if (w.respawnPosition) this.baseRespawn = w.respawnPosition.clone ? w.respawnPosition.clone() : new CANNON.Vec3(w.respawnPosition.x, w.respawnPosition.y, w.respawnPosition.z);
		this.api = this.makeApi();
		w.realismForSale = this.api;
		if (!this.props) return;
		this.buildSpots();
		if (this.settings.enabled)
		{
			this.ctx.world.graphicsWorld.add(this.root);
			this.buildProcedural();
			this.loadModel();
		}
		this.refresh();
		try { if (typeof this.props.onChange === 'function') this.props.onChange(() => this.refresh()); } catch (e) { /* ignore */ }
		EKey.on(18, () => this.press());
		this.registerDialer();
	}

	// ------------------------------------------------------------------ sign spots

	private buildSpots(): void
	{
		const data: any = this.ctx.data;
		const doors: any = (this.ctx as any).doors;
		const list: any[] = this.props.list();
		for (const r of list)
		{
			const b = data.buildings[r.buildingIndex];
			if (!b) continue;
			let sp: Spot = null;
			const mh = b.rrMountainHome;
			if (mh && mh.sign)
			{
				const homes: any = (this.world as any).realismMountainHomes;
				const spawn = homes && typeof homes.spawnFor === 'function' ? homes.spawnFor(r.buildingIndex) : null;
				sp = { id: r.id, bi: r.buildingIndex, x: mh.sign.x, y: mh.sign.y, z: mh.sign.z, ry: mh.sign.ry, spawn: spawn };
			}
			if (!sp && doors && typeof doors.doorsOfGroup === 'function') sp = this.doorSpot(r, b, doors);
			if (!sp) sp = this.faceSpot(r, b);
			if (!sp || !isFinite(sp.x) || !isFinite(sp.y) || !isFinite(sp.z)) continue;
			this.spots.push(sp);
			this.spotById[sp.id] = sp;
			const k = Math.floor(sp.x / CELL) + '_' + Math.floor(sp.z / CELL);
			(this.grid[k] || (this.grid[k] = [])).push(sp);
		}
		this.stats.spots = this.spots.length;
	}

	private ground(x: number, z: number): number
	{
		const data: any = this.ctx.data;
		let y = data.heightAt(x, z);
		try { const ry = typeof data.roadSurfaceAt === 'function' ? data.roadSurfaceAt(x, z) : null; if (typeof ry === 'number' && isFinite(ry)) y = Math.max(y, ry); } catch (e) { /* ignore */ }
		return y;
	}

	private clear(x: number, z: number): number
	{
		const data: any = this.ctx.data;
		try { return typeof data.roadClearance === 'function' ? data.roadClearance(x, z) : 99; } catch (e) { return 99; }
	}

	/** 3 m out from the front door, 1.6 m to the side of it. */
	private doorSpot(r: any, b: any, doors: any): Spot
	{
		let ids: number[] = [];
		try { ids = doors.doorsOfGroup('b' + r.buildingIndex) || []; } catch (e) { ids = []; }
		for (const i of ids)
		{
			const d = doors.doorInfo(i);
			if (!d || !isFinite(d.x)) continue;
			const c = Math.cos(d.rot), s = Math.sin(d.rot);
			const mx = d.x + c * d.width / 2, mz = d.z - s * d.width / 2;
			let nx = s, nz = c;
			if (nx * (mx - b.x) + nz * (mz - b.z) < 0) { nx = -nx; nz = -nz; }
			const tx = nz, tz = -nx;
			for (const out of [3.0, 2.2, 1.6])
			{
				const x = mx + nx * out + tx * (d.width / 2 + 1.5), z = mz + nz * out + tz * (d.width / 2 + 1.5);
				if (this.clear(x, z) < 0.8 && out > 1.6) continue;
				const y = this.ground(x, z);
				return { id: r.id, bi: r.buildingIndex, x: x, y: y, z: z, ry: Math.atan2(nx, nz), spawn: { x: mx + nx * 1.6, y: this.ground(mx + nx * 1.6, mz + nz * 1.6) + 0.9, z: mz + nz * 1.6, ry: Math.atan2(nx, nz) } };
			}
		}
		return null;
	}

	/** On the face of the footprint nearest a road. */
	private faceSpot(r: any, b: any): Spot
	{
		const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
		const P = (lx: number, lz: number) => [b.x + lx * c + lz * s, b.z - lx * s + lz * c];
		const faces = [[0, b.d / 2, 0, 1], [0, -b.d / 2, 0, -1], [b.w / 2, 0, 1, 0], [-b.w / 2, 0, -1, 0]];
		let best: Spot = null, bestScore = Infinity;
		for (const f of faces)
		{
			const q = P(f[0] + f[2] * 2.6 + f[3] * 1.5, f[1] + f[3] * 2.6 - f[2] * 1.5);
			const rc = this.clear(q[0], q[1]);
			const score = rc < 0.8 ? 1e6 + (0.8 - rc) : rc;
			if (score >= bestScore) continue;
			bestScore = score;
			const nx = f[2] * c + f[3] * s, nz = -f[2] * s + f[3] * c;
			const dp = P(f[0] + f[2] * 1.6, f[1] + f[3] * 1.6);
			best = { id: r.id, bi: r.buildingIndex, x: q[0], y: this.ground(q[0], q[1]), z: q[1], ry: Math.atan2(nx, nz), spawn: { x: dp[0], y: this.ground(dp[0], dp[1]) + 0.9, z: dp[1], ry: Math.atan2(nx, nz) } };
		}
		return best;
	}

	// ------------------------------------------------------------------ sign meshes

	private boardTexture(): THREE.Texture
	{
		try
		{
			if (typeof document === 'undefined') return null;
			const cv: any = document.createElement('canvas'); cv.width = 128; cv.height = 64;
			const g = cv.getContext('2d'); if (!g) return null;
			g.fillStyle = '#c62828'; g.fillRect(0, 0, 128, 64);
			g.fillStyle = '#ffffff'; g.fillRect(4, 4, 120, 56);
			g.fillStyle = '#c62828'; g.font = 'bold 26px Arial'; g.textAlign = 'center'; g.fillText('FOR SALE', 64, 32);
			g.fillStyle = '#2e7d32'; g.font = 'bold 13px Arial'; g.fillText('SV REALTY', 64, 52);
			const t = new THREE.CanvasTexture(cv);
			return t;
		}
		catch (e) { return null; }
	}

	private buildProcedural(): void
	{
		// posts + crossbar (metal), hanging board (FOR SALE canvas or red / white)
		const post = new THREE.BoxBufferGeometry(0.07, 1.9, 0.07);
		const parts: THREE.BufferGeometry[] = [];
		const g1 = post.clone(); g1.translate(-0.62, 0.95, 0); parts.push(g1);
		const bar = new THREE.BoxBufferGeometry(1.0, 0.05, 0.05); bar.translate(-0.17, 1.86, 0); parts.push(bar);
		const posts = mergeBoxes(parts);
		const board = new THREE.BoxBufferGeometry(0.86, 0.52, 0.025); board.translate(-0.17, 1.47, 0);
		const tex = this.boardTexture();
		const mPost = new THREE.MeshLambertMaterial({ color: 0x2a2a2c });
		const mBoard = tex ? new THREE.MeshLambertMaterial({ map: tex }) : new THREE.MeshLambertMaterial({ color: 0xd8d4cc });
		this.setMeshes([{ geo: posts, mat: mPost, local: new THREE.Matrix4() }, { geo: board, mat: mBoard, local: new THREE.Matrix4() }]);
		this.stats.model = 'procedural';
	}

	private loadModel(): void
	{
		const path = this.settings.model;
		if (!path) return;
		try
		{
			loadSharedModel(path, (gltf: any) =>
			{
				try { this.useModel(gltf); }
				catch (e) { console.warn('[Realism] For Sale sign model unusable, keeping the simple sign', e); }
			}, () => { /* missing: the procedural sign stays */ });
		}
		catch (e) { /* loader unavailable (headless) */ }
	}

	/** Swaps the procedural sign for the .glb (one InstancedMesh per mesh in the file). */
	public useModel(gltf: any): void
	{
		const scene: THREE.Object3D = gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]));
		if (!scene) return;
		const S = this.settings;
		const cfgM = new THREE.Matrix4().compose(new THREE.Vector3(S.offset[0], S.offset[1], S.offset[2]),
			new THREE.Quaternion().setFromEuler(new THREE.Euler(S.rotation[0] * Math.PI / 180, S.rotation[1] * Math.PI / 180, S.rotation[2] * Math.PI / 180)),
			new THREE.Vector3(S.scale, S.scale, S.scale));
		scene.updateMatrixWorld(true);
		const list: { geo: THREE.BufferGeometry; mat: THREE.Material; local: THREE.Matrix4 }[] = [];
		scene.traverse((o: any) =>
		{
			if (!o.isMesh || !o.geometry) return;
			const mats = Array.isArray(o.material) ? o.material[0] : o.material;
			list.push({ geo: o.geometry, mat: mats, local: new THREE.Matrix4().multiplyMatrices(cfgM, o.matrixWorld) });
		});
		if (!list.length || list.length > 12) return;
		this.setMeshes(list);
		this.stats.model = 'glb';
		this.layout();
	}

	private setMeshes(list: { geo: THREE.BufferGeometry; mat: THREE.Material; local: THREE.Matrix4 }[]): void
	{
		for (const m of this.inst) { this.root.remove(m); }
		this.inst = []; this.instLocal = [];
		const n = Math.max(1, this.spots.length);
		for (const it of list)
		{
			const im = new THREE.InstancedMesh(it.geo, it.mat, n);
			im.frustumCulled = false;   // instances spread over the whole county
			im.castShadow = false; im.receiveShadow = false;
			im.count = 0;
			im.matrixAutoUpdate = false;
			this.root.add(im);
			this.inst.push(im);
			this.instLocal.push(it.local);
		}
	}

	/** Writes the instance matrices of every visible sign (after a purchase / sale / model swap). */
	private layout(): void
	{
		const m = new THREE.Matrix4(), base = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
		for (let k = 0; k < this.inst.length; k++)
		{
			const im = this.inst[k];
			for (let i = 0; i < this.visible.length; i++)
			{
				const s = this.visible[i];
				q.setFromAxisAngle(up, s.ry);
				base.compose(new THREE.Vector3(s.x, s.y, s.z), q, one);
				m.multiplyMatrices(base, this.instLocal[k]);
				im.setMatrixAt(i, m);
			}
			im.count = this.visible.length;
			im.instanceMatrix.needsUpdate = true;
		}
		this.stats.signs = this.visible.length;
	}

	// ------------------------------------------------------------------ ownership changes

	private ownedHomes(): any[]
	{
		let own: any[] = [];
		try { own = this.props.ownedList() || []; } catch (e) { own = []; }
		return own.filter((r: any) => r.kind === 'house' || r.kind === 'apartment' || r.mountain);
	}

	/** Signs, markers and home spawn from the current ownership. */
	public refresh(): void
	{
		const owned: { [id: string]: boolean } = {};
		try { for (const r of this.props.ownedList()) owned[r.id] = true; } catch (e) { /* ignore */ }
		this.visible = this.spots.filter((s) => !owned[s.id]);
		if (this.settings.enabled) this.layout();
		for (const p of this.panels) if (owned[p.id]) { p.mesh.visible = false; p.id = ''; }
		this.markers(owned);
		this.spawn();
		if (this.cur && owned[this.cur.id]) { this.cur = null; this.prompt.set(null); }
	}

	private markers(owned: { [id: string]: boolean }): void
	{
		const map: any = (this.world as any).realismMap;
		if (!map || typeof map.addMarker !== 'function') return;
		const want: { [id: string]: any } = {};
		const S = this.settings;
		for (const r of this.props.list())
		{
			if (owned[r.id])
			{
				if (S.homeMarkers && (r.kind === 'house' || r.kind === 'apartment' || r.mountain))
					want['home:' + r.id] = { id: 'home:' + r.id, x: r.x, z: r.z, kind: 'home', icon: 'house', label: 'Home: ' + r.name, color: '#43a047', showLabel: true, shortRange: false };
				continue;
			}
			if (S.markers === 'none') continue;
			if (S.markers === 'houses' && r.kind !== 'house') continue;
			const sp = this.spotById[r.id];
			want['forsale:' + r.id] = { id: 'forsale:' + r.id, x: sp ? sp.x : r.x, z: sp ? sp.z : r.z, kind: 'property', icon: 'property', label: 'For sale: ' + r.name + ' (' + money(r.price) + ')', color: r.mountain ? '#ffb300' : '#ef6c00', shortRange: true };
		}
		for (const id in this.markerIds) if (this.markerIds.hasOwnProperty(id) && !want[id]) { try { map.removeMarker(id); } catch (e) { /* ignore */ } delete this.markerIds[id]; }
		for (const id in want) if (want.hasOwnProperty(id) && !this.markerIds[id]) { try { map.addMarker(want[id]); this.markerIds[id] = true; } catch (e) { /* ignore */ } }
		this.stats.markers = Object.keys(this.markerIds).length;
	}

	/** Home spawn: in front of the most expensive home you own. */
	public homeSpawn(): { x: number; y: number; z: number; ry: number } | null
	{
		const homes = this.ownedHomes().sort((a: any, b: any) => b.price - a.price);
		for (const r of homes)
		{
			const sp = this.spotById[r.id];
			if (sp && sp.spawn) return sp.spawn;
		}
		return null;
	}

	private spawn(): void
	{
		if (!this.settings.homeSpawn) return;
		const w: any = this.world;
		const h = this.homeSpawn();
		try
		{
			if (h) w.respawnPosition = new CANNON.Vec3(h.x, h.y, h.z);
			else if (this.baseRespawn) w.respawnPosition = this.baseRespawn.clone();
		}
		catch (e) { /* ignore */ }
		w.realismHomeSpawn = h;
	}

	// ------------------------------------------------------------------ per frame: prompt + panels

	public update(dt: number): void
	{
		const w: any = this.world;
		if (!this.props || w.realismPaused === true) return;
		this.t += dt;
		if (this.t < 0.12) return;
		const step = this.t; this.t = 0;
		const ch = playerChar(w);
		const onFoot = !!ch && !ch.occupyingSeat && !playerDrives(w);
		if (!playerPos(w, this.tmp)) { this.cur = null; this.prompt.set(null); return; }
		// nearest sign within USE_RANGE
		let best: Spot = null, bd = USE_RANGE;
		const near: { s: Spot; d: number }[] = [];
		const gx = Math.floor(this.tmp.x / CELL), gz = Math.floor(this.tmp.z / CELL);
		for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++)
		{
			const cell = this.grid[(gx + dx) + '_' + (gz + dz)];
			if (!cell) continue;
			for (const s of cell)
			{
				const d = Math.hypot(s.x - this.tmp.x, s.z - this.tmp.z);
				if (d > PANEL_RANGE + 8) continue;
				if (this.isOwned(s.id)) continue;
				near.push({ s: s, d: d });
				if (d < bd && Math.abs(s.y + 1 - this.tmp.y) < 3) { bd = d; best = s; }
			}
		}
		this.tPanels += step;
		if (this.tPanels > 0.5) { this.tPanels = 0; this.updatePanels(near); }
		if (!onFoot || inputBlocked(w) || !best || !this.settings.enabled) { this.cur = null; this.prompt.set(null); return; }
		this.cur = best; this.curDist = bd;
		const r = this.props.get(best.id);
		this.anchor.set(best.x, best.y + 2.1, best.z);
		this.prompt.set([{ key: 'E', label: 'View listing' + (r ? ': ' + r.name + ' ' + money(r.price) : '') }], { priority: 2, anchor: this.anchor });
	}

	private isOwned(id: string): boolean
	{
		const r = this.props.get(id);
		return !!(r && r.owned);
	}

	private updatePanels(near: { s: Spot; d: number }[]): void
	{
		if (!this.settings.enabled || typeof document === 'undefined') return;
		near.sort((a, b) => a.d - b.d);
		const want = near.filter((n) => n.d <= PANEL_RANGE).slice(0, PANELS).map((n) => n.s);
		const ids: { [id: string]: boolean } = {};
		for (const s of want) ids[s.id] = true;
		for (const p of this.panels) if (p.id && !ids[p.id]) { p.mesh.visible = false; p.id = ''; }
		for (const s of want)
		{
			if (this.panels.some((p) => p.id === s.id)) continue;
			let p = this.panels.filter((q) => !q.id)[0];
			if (!p && this.panels.length < PANELS) p = this.makePanel();
			if (!p) break;
			this.drawPanel(p, s);
		}
		this.stats.panels = this.panels.filter((p) => p.id).length;
	}

	private makePanel(): any
	{
		const cv: any = document.createElement('canvas'); cv.width = 256; cv.height = 128;
		const tex = new THREE.CanvasTexture(cv);
		const mesh = new THREE.Mesh(new THREE.PlaneBufferGeometry(0.8, 0.4), new THREE.MeshBasicMaterial({ map: tex }));
		mesh.visible = false;
		this.root.add(mesh);
		const p = { mesh: mesh, tex: tex, canvas: cv, id: '' };
		this.panels.push(p);
		return p;
	}

	private drawPanel(p: any, s: Spot): void
	{
		const r = this.props.get(s.id);
		if (!r) return;
		const g = p.canvas.getContext('2d');
		if (!g) return;
		g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 128);
		g.fillStyle = '#c62828'; g.fillRect(0, 0, 256, 34);
		g.fillStyle = '#ffffff'; g.font = 'bold 24px Arial'; g.textAlign = 'center'; g.fillText('FOR SALE', 128, 26);
		g.fillStyle = '#222222'; g.font = 'bold 19px Arial'; g.fillText(r.realtor ? r.realtor.name : 'SV Realty', 128, 60);
		g.fillStyle = '#2e7d32'; g.font = 'bold 30px Arial'; g.fillText(r.realtor ? r.realtor.phone : '', 128, 94);
		g.fillStyle = '#555555'; g.font = '14px Arial'; g.fillText((r.realtor ? r.realtor.agency : 'SV Realty') + '  ' + money(r.price), 128, 118);
		p.tex.needsUpdate = true;
		const o = this.stats.model === 'glb' ? this.settings.panelOffset : [-0.17, 1.47, 0.016];
		const c = Math.cos(s.ry), sn = Math.sin(s.ry);
		p.mesh.position.set(s.x + o[0] * c + o[2] * sn, s.y + o[1], s.z - o[0] * sn + o[2] * c);
		p.mesh.rotation.set(0, s.ry, 0);
		p.mesh.visible = true;
		p.id = s.id;
	}

	// ------------------------------------------------------------------ [E] -> listing

	private press(): boolean
	{
		if (!this.cur || inputBlocked(this.world) || !this.prompt.active()) return false;
		return this.openListing(this.cur.id);
	}

	public openListing(id: string): boolean
	{
		const r = this.props.get(id);
		if (!r) return false;
		this.saveRealtor(id);
		const lap: any = (this.world as any).realismLaptop;
		if (!lap || typeof lap.open !== 'function') { rrToast('SV Realty: call ' + (r.realtor ? r.realtor.phone : '') + ' about ' + r.name); return false; }
		try { lap.open({ location: 'svrealty.sv/p/' + id }); } catch (e) { return false; }
		this.prompt.set(null);
		return true;
	}

	// ------------------------------------------------------------------ dialer + realtor calls

	private store(): any
	{
		const d = lsGet(DIALER_KEY);
		return d && d.v === 1 ? d : { v: 1, recent: [], realtors: {} };
	}

	private saveRealtor(id: string): void
	{
		const d = this.store(), seed = String((this.ctx.data as any).seed);
		const l: string[] = d.realtors[seed] || (d.realtors[seed] = []);
		const i = l.indexOf(id); if (i >= 0) l.splice(i, 1);
		l.unshift(id); if (l.length > 20) l.length = 20;
		lsSet(DIALER_KEY, d);
		refreshPhoneApp(this.world, 'dialer');
	}

	private addRecent(num: string, label: string): void
	{
		const d = this.store();
		d.recent = (d.recent || []).filter((x: any) => x.num !== num);
		d.recent.unshift({ num: num, label: label, t: Date.now() });
		if (d.recent.length > 12) d.recent.length = 12;
		lsSet(DIALER_KEY, d);
	}

	private byPhone(num: string): any
	{
		const dg = phoneDigits(num);
		if (dg.length < 7) return null;
		for (const r of this.props.list()) if (r.realtor && phoneDigits(r.realtor.phone) === dg) return r;
		return null;
	}

	/** Dials a number: a realtor's opens the call dialog. */
	public dial(num: string): string
	{
		const raw = String(num || '').trim();
		const dg = raw.replace(/\D/g, '');
		if (!dg) { this.dialNote = 'Enter a number.'; return 'empty'; }
		if (dg === '911') { this.dialNote = 'County dispatch: "Officers are on the way if you need them. Stay safe."'; this.addRecent(raw, 'County dispatch'); return 'busy'; }
		const r = this.byPhone(raw);
		if (!r) { this.dialNote = 'The number you dialed (' + raw + ') is not in service.'; this.addRecent(raw, 'Unknown'); return 'unknown'; }
		this.addRecent(r.realtor.phone, r.realtor.name + ' (realtor)');
		this.saveRealtor(r.id);
		this.dialNote = '';
		const ph: any = (this.world as any).realismPhone || ((this.world as any).realismUI ? (this.world as any).realismUI.phone : null);
		try { if (ph && ph.isOpen && typeof ph.close === 'function') ph.close(false); } catch (e) { /* ignore */ }
		this.startCall(r.id);
		return 'realtor';
	}

	private startCall(id: string): void
	{
		const self = this;
		const r0 = this.props.get(id);
		const st = { id: id, stage: 'talk', lines: ['"' + r0.realtor.agency + ', ' + r0.realtor.name.split(' ')[0] + ' speaking. You\'re calling about ' + r0.name + '?"'] };
		this.call = st;
		const say = (s: string) => { st.lines.push(s); if (st.lines.length > 4) st.lines.shift(); };
		const builder = (): MenuSpec =>
		{
			const r = self.props.get(id);
			const eco: any = (self.world as any).realismEconomy;
			const rows: MenuRow[] = [];
			if (st.stage === 'confirm')
			{
				rows.push({ label: 'Yes, wire ' + money(r.price) + ' from my bank', sub: eco ? 'Bank balance ' + money(eco.getBank()) : '', keep: true, act: () =>
				{
					if (self.props.buy(id))
					{
						say('"Congratulations! The keys to ' + r.name + ' are yours. I\'m taking the sign down today."');
						st.stage = 'done';
						rrToast('You bought ' + r.name + ' for ' + money(r.price));
					}
					else { say('"Hmm, the bank declined it: ' + (self.props.lastError || 'not enough money') + '. Call me back when you\'re ready."'); st.stage = 'talk'; }
				} });
				rows.push({ label: 'Not yet', keep: true, act: () => { say('"No pressure. It won\'t be on the market forever, though."'); st.stage = 'talk'; } });
			}
			else
			{
				rows.push({ label: 'Tell me about the property', keep: true, act: () => say('"' + r.description + '"') });
				rows.push({ label: 'What\'s the asking price?', keep: true, act: () => say('"Asking ' + money(r.price) + '. ' + (r.beds ? r.beds + ' bed, ' + r.baths + ' bath, ' : '') + r.sqft.toLocaleString('en-US') + ' sq ft over ' + r.floors + (r.floors > 1 ? ' floors' : ' floor') + (r.income ? ', earns about ' + money(r.income) + ' a day' : '') + '."') });
				if (r.owned) rows.push({ label: 'I want to buy it', sub: 'You already own it', disabled: true });
				else rows.push({ label: 'I want to buy it', sub: money(r.price) + ' from your bank', keep: true, act: () => { say('"Great choice. ' + money(r.price) + ', paid by bank transfer. Shall I draw up the papers?"'); st.stage = 'confirm'; } });
				rows.push({ label: 'Send me the listing', act: () => { self.call = null; setTimeout(() => self.openListing(id), 0); } });
				rows.push({ label: 'Where is it?', sub: 'Sets a GPS waypoint', keep: true, act: () => { say(self.props.setWaypoint(id) ? '"I\'ve sent the location to your GPS."' : '"It\'s in ' + r.district + '."'); } });
			}
			rows.push({ label: 'Hang up', act: () => { self.call = null; } });
			return { title: 'Call: ' + r.realtor.name, subtitle: esc(r.realtor.agency) + ' &middot; ' + esc(r.realtor.phone) + '<br>' + st.lines.map((l) => esc(l)).join('<br>'), rows: rows, footer: esc(r.name) };
		};
		CivilMenu.get(this.world).open(builder, () => { self.call = null; });
	}

	private registerDialer(): void
	{
		const self = this;
		registerPhoneApp(this.world, {
			id: 'dialer', name: 'Phone', icon: '&#9742;', color: '#2e7d32',
			render(el: HTMLElement): void
			{
				const d = self.store(), seed = String((self.ctx.data as any).seed);
				const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
				let h = '<div style="padding:6px"><input class="rr-dial-num" value="' + esc(self.dialed) + '" placeholder="Number" style="width:100%;box-sizing:border-box;font:600 20px system-ui;text-align:center;padding:6px;border-radius:8px;border:0">';
				h += '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:8px 0">' + keys.map((k) => '<button data-c="key" data-a="' + k + '" style="padding:10px 0;font:600 18px system-ui;border-radius:10px;border:0;background:rgba(255,255,255,.12);color:inherit">' + k + '</button>').join('') + '</div>';
				h += '<div style="display:flex;gap:6px"><button data-c="call" style="flex:2;padding:9px;border:0;border-radius:10px;background:#2e7d32;color:#fff;font-weight:700">Call</button><button data-c="del" style="flex:1;padding:9px;border:0;border-radius:10px;background:rgba(255,255,255,.12);color:inherit">&#9003;</button></div>';
				if (self.dialNote) h += '<div style="margin-top:6px;opacity:.85;font-size:12px">' + esc(self.dialNote) + '</div>';
				const rl: string[] = d.realtors[seed] || [];
				if (rl.length)
				{
					h += '<div style="margin-top:8px;font-weight:700;font-size:12px;opacity:.8">Realtors</div>';
					for (const id of rl.slice(0, 6)) { const r = self.props.get(id); if (r && r.realtor) h += '<div data-c="dialnum" data-a="' + esc(r.realtor.phone) + '" style="padding:5px 2px;border-bottom:1px solid rgba(255,255,255,.08);cursor:pointer"><b>' + esc(r.realtor.name) + '</b> ' + esc(r.realtor.phone) + '<div style="font-size:11px;opacity:.7">' + esc(r.name) + (r.owned ? ' (yours)' : ' &middot; ' + money(r.price)) + '</div></div>'; }
				}
				if (d.recent && d.recent.length)
				{
					h += '<div style="margin-top:8px;font-weight:700;font-size:12px;opacity:.8">Recent</div>';
					for (const c of d.recent.slice(0, 5)) h += '<div data-c="dialnum" data-a="' + esc(c.num) + '" style="padding:4px 2px;cursor:pointer">' + esc(c.label) + ' <span style="opacity:.7">' + esc(c.num) + '</span></div>';
				}
				h += '<div style="margin-top:8px;font-size:11px;opacity:.6">Realtor numbers are on every For Sale sign.</div></div>';
				el.innerHTML = h;
				const inp: any = el.querySelector('.rr-dial-num');
				if (inp) inp.addEventListener('input', () => { self.dialed = inp.value; });
				if (inp) inp.addEventListener('keydown', (e: any) => { if (e.key === 'Enter') { self.dialed = inp.value; self.dial(self.dialed); refreshPhoneApp(self.world, 'dialer'); } });
				bindClicks(el, (act: string, arg: string) =>
				{
					if (act === 'key') self.dialed = (self.dialed + arg).slice(0, 14);
					else if (act === 'del') self.dialed = self.dialed.slice(0, -1);
					else if (act === 'dialnum') self.dialed = arg;
					else if (act === 'call') { self.dial(self.dialed); }
					if (act !== 'call' || self.dialNote) this.render(el);
				});
			},
		});
	}

	// ------------------------------------------------------------------ api

	private makeApi(): any
	{
		const self = this;
		return {
			signs: () => self.spots.map((s) => ({ id: s.id, x: s.x, y: s.y, z: s.z, ry: s.ry, visible: self.visible.indexOf(s) >= 0 })),
			spot: (id: string) => self.spotById[id] || null,
			nearest: () => self.cur ? { id: self.cur.id, dist: self.curDist } : null,
			openListing: (id: string) => self.openListing(id),
			call: (num: string) => self.dial(num),
			get callState() { return self.call; },
			menu: () => CivilMenu.get(self.world),
			homeSpawn: () => self.homeSpawn(),
			refresh: () => self.refresh(),
			useModel: (g: any) => self.useModel(g),
			press: () => self.press(),
			instances: () => self.inst.map((m) => m.count),
			stats: self.stats,
		};
	}
}

/** Merges a few BufferGeometries (same attributes) into one. */
function mergeBoxes(list: THREE.BufferGeometry[]): THREE.BufferGeometry
{
	const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
	let base = 0;
	for (const g of list)
	{
		const p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute, u = g.getAttribute('uv') as THREE.BufferAttribute;
		for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0); }
		const ix = g.getIndex();
		if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + base);
		base += p.count;
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
	out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	out.setIndex(idx);
	return out;
}

/** WorldBuilder hook: after buildInternet (needs realismProperties + realismLaptop). */
export function buildForSale(ctx: RealismCtx): RealismForSale
{
	const w: any = ctx.world;
	if (w.realismForSaleImpl) return w.realismForSaleImpl;
	const f = new RealismForSale(ctx);
	w.realismForSaleImpl = f;
	ctx.world.registerUpdatable(f);
	return f;
}
