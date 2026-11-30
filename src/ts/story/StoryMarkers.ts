/*
 * StoryMarkers.ts  [U] [W]
 * ------------------------
 * GTA-style start markers for story missions while the player roams freely between missions.
 *
 *  - [W] one marker per AVAILABLE mission: the next mission (gold ring, light column, numbered badge, gold star blip)
 *    plus every completed mission as a replay (blue ring, replay badge, blue circular-arrow blip). Locked missions
 *    are never shown.
 *  - blips on the minimap and the full map (RealismGPS blips: clicking one on the full map sets a waypoint there)
 *  - walking into a ring shows "E  <title>" (replays: "E  Replay <title>"); E calls onStart(missionId)
 *
 * Positions come from StoryMode.markerWhere() (mission.marker, else startAt / returnTo / the location's door,
 * never inside an interior set); StoryMode spreads markers that share a spot so the rings never stack.
 * Only markers within `cullRadius` of the player get a ring: the replay rings come from a small pool of meshes that
 * is built once and reused, the culling runs a few times a second, and update() never allocates.
 * Respects realismPaused / realismUIBlocking.
 */

import * as THREE from 'three';
import { BLIP_STYLE } from '../world/RealismMinimap';

export const STORY_BLIP_ID = 'story:nextMission';
export const STORY_REPLAY_BLIP_PREFIX = 'story:replay:';   // [W] + mission id
const GOLD = '#f1c40f';
export const STORY_REPLAY_COLOR = '#4aa3d8';

export interface MarkerInfo
{
	id: string; title: string; chapter: number; number: number; x: number; y: number; z: number;
	replay?: boolean;    // [W] completed mission (replay marker)
	prompt?: { key: string; label: string }[];   // [W] built by setMarkers (no allocation when entering the ring)
}

interface RingSlot { group: THREE.Group; ring: THREE.Mesh; info: MarkerInfo; }

function columnGeometry(radius: number, r: number, g: number, b: number): THREE.BufferGeometry
{
	const colGeo = new THREE.CylinderBufferGeometry(radius * 0.92, radius, 2.4, 28, 1, true);
	colGeo.translate(0, 1.2, 0);
	// vertical fade: vertex colours from the colour at the ground to black (additive -> transparent) at the top
	const pos = colGeo.getAttribute('position') as any;
	const cols = new Float32Array(pos.count * 3);
	for (let i = 0; i < pos.count; i++) { const f = Math.max(0, 1 - pos.getY(i) / 2.4); cols[i * 3] = r * f; cols[i * 3 + 1] = g * f; cols[i * 3 + 2] = b * f; }
	colGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
	return colGeo;
}

export class StoryMarkers
{
	public world: any;
	/** The next mission's marker (gold), or null. */
	public active: MarkerInfo = null;
	/** [W] Every marker shown (next first, then replays). */
	public list: MarkerInfo[] = [];
	/** [W] The marker the player stands in (null outside every ring). */
	public near: MarkerInfo = null;
	public inRing = false;
	public radius = 1.6;
	/** [W] rings (and their prompts) only within this many metres of the player */
	public cullRadius = 150;
	/** [W] at most this many replay rings at once (nearest first) */
	public maxRings = 8;
	public onStart: (id: string) => void = null;
	public stats = { shown: 0, started: 0, rings: 0, culls: 0 };
	private group: THREE.Group = null;
	private ring: THREE.Mesh = null;
	private column: THREE.Mesh = null;
	private badge: THREE.Sprite = null;
	private badgeTex: THREE.Texture = null;
	private badgeText = '';
	private disposables: any[] = [];
	private t = 0;
	private keyFn: (e: any) => void = null;
	private ePressed = false;
	private promptOn = false;
	private promptFor: MarkerInfo = null;
	private tmpV = new THREE.Vector3();
	private promptOpts: any = { priority: 80, anchor: null };
	// [W] replay ring pool + culling state (sized in setMarkers, reused every frame)
	private pool: RingSlot[] = [];
	private replayRingMat: THREE.MeshBasicMaterial = null;
	private replayColGeo: THREE.BufferGeometry = null;
	private replayColMat: THREE.MeshBasicMaterial = null;
	private replayBadgeMat: THREE.SpriteMaterial = null;
	private ringGeo: THREE.BufferGeometry = null;
	private blipIds: string[] = [];
	private dist2: Float32Array = new Float32Array(0);
	private taken: Uint8Array = new Uint8Array(0);
	private goldNear = false;
	private cullAcc = 1;

	constructor(world: any)
	{
		this.world = world;
		if (BLIP_STYLE && !BLIP_STYLE.story) BLIP_STYLE.story = { bg: GOLD, g: '\u2605' };
		if (BLIP_STYLE && !BLIP_STYLE.storyReplay) BLIP_STYLE.storyReplay = { bg: STORY_REPLAY_COLOR, g: '\u21BB' };
		if (typeof window !== 'undefined' && (window as any).addEventListener)
		{
			this.keyFn = (e: any) =>
			{
				if (!this.near || !this.inRing || e.repeat || e.code !== 'KeyE') return;
				const t: any = e.target;
				if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
				if (this.world.realismPaused === true || this.world.realismUIBlocking === true) return;
				const pr = this.world.realismPrompt;
				if (pr && typeof pr.isActive === 'function' && !pr.isActive('storyMarker')) return;   // something closer owns E
				this.ePressed = true;
				if (e.preventDefault) e.preventDefault();
				if (e.stopImmediatePropagation) e.stopImmediatePropagation();
			};
			(window as any).addEventListener('keydown', this.keyFn, true);
		}
	}

	private sharedRingGeo(): THREE.BufferGeometry
	{
		if (!this.ringGeo)
		{
			this.ringGeo = new THREE.RingBufferGeometry(this.radius - 0.22, this.radius, 40, 1);
			this.ringGeo.rotateX(-Math.PI / 2);
			this.disposables.push(this.ringGeo);
		}
		return this.ringGeo;
	}

	private build(): void
	{
		if (this.group) return;
		const g = new THREE.Group();
		g.name = 'storyMarker';
		const ringMat = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
		this.ring = new THREE.Mesh(this.sharedRingGeo(), ringMat);
		this.ring.position.y = 0.06;
		const colGeo = columnGeometry(this.radius, 0.95, 0.77, 0.06);
		const colMat = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
		this.column = new THREE.Mesh(colGeo, colMat);
		g.add(this.ring); g.add(this.column);
		this.disposables.push(ringMat, colGeo, colMat);
		this.ring.frustumCulled = false; this.column.frustumCulled = false;
		g.visible = false;
		this.group = g;
		if (this.world && this.world.graphicsWorld) this.world.graphicsWorld.add(g);
	}

	/** [W] One pooled replay ring (blue ring + column + shared replay badge). Built on demand, at most maxRings. */
	private makeSlot(): RingSlot
	{
		if (!this.replayRingMat)
		{
			this.replayRingMat = new THREE.MeshBasicMaterial({ color: STORY_REPLAY_COLOR, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
			this.replayColGeo = columnGeometry(this.radius, 0.29, 0.64, 0.85);
			this.replayColMat = new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
			this.disposables.push(this.replayRingMat, this.replayColGeo, this.replayColMat);
			const tex = this.badgeTexture('\u21BB', STORY_REPLAY_COLOR);
			if (tex)
			{
				this.replayBadgeMat = new THREE.SpriteMaterial({ map: tex, depthTest: true, transparent: true });
				this.disposables.push(tex, this.replayBadgeMat);
			}
		}
		const g = new THREE.Group();
		g.name = 'storyReplayMarker';
		const ring = new THREE.Mesh(this.sharedRingGeo(), this.replayRingMat);
		ring.position.y = 0.06;
		const col = new THREE.Mesh(this.replayColGeo, this.replayColMat);
		ring.frustumCulled = false; col.frustumCulled = false;
		g.add(ring); g.add(col);
		if (this.replayBadgeMat)
		{
			const b = new THREE.Sprite(this.replayBadgeMat);
			b.scale.set(0.75, 0.75, 0.75);
			b.position.y = 2.5;
			g.add(b);
		}
		g.visible = false;
		if (this.world && this.world.graphicsWorld) this.world.graphicsWorld.add(g);
		const s: RingSlot = { group: g, ring: ring, info: null };
		this.pool.push(s);
		return s;
	}

	private badgeTexture(text: string, color: string): THREE.Texture
	{
		if (typeof document === 'undefined' || !(document as any).createElement) return null;
		let c: any = null;
		try { c = (document as any).createElement('canvas'); } catch (e) { c = null; }
		const g = c && c.getContext ? c.getContext('2d') : null;
		if (!g) return null;
		c.width = c.height = 128;
		g.clearRect(0, 0, 128, 128);
		g.fillStyle = 'rgba(10,12,18,0.82)'; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
		g.lineWidth = 7; g.strokeStyle = color; g.stroke();
		g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
		g.font = 'bold ' + (text.length > 2 ? 40 : 56) + 'px system-ui,sans-serif';
		g.fillText(text, 64, 68);
		return new THREE.CanvasTexture(c);
	}

	private setBadge(text: string): void
	{
		if (this.badgeText === text && this.badge) return;
		this.badgeText = text;
		const tex = this.badgeTexture(text, GOLD);
		if (!tex) return;
		if (this.badgeTex) this.badgeTex.dispose();
		this.badgeTex = tex;
		if (!this.badge)
		{
			const mat = new THREE.SpriteMaterial({ map: this.badgeTex, depthTest: true, transparent: true });
			this.badge = new THREE.Sprite(mat);
			this.badge.scale.set(0.9, 0.9, 0.9);
			this.badge.position.y = 2.7;
			this.disposables.push(mat);
			this.group.add(this.badge);
		}
		else (this.badge.material as any).map = this.badgeTex;
	}

	/** Shows the marker for one mission (or hides every marker with null). Kept for older callers. */
	public show(info: MarkerInfo): void { this.setMarkers(info ? [info] : null); }

	/** [W] Shows these markers (next mission and/or replays). null / [] hides everything. Not per frame. */
	public setMarkers(list: MarkerInfo[]): void
	{
		const gps = this.world ? this.world.realismGPS : null;
		for (const id of this.blipIds) if (gps && typeof gps.removeBlip === 'function') gps.removeBlip(id);
		this.blipIds.length = 0;
		this.list = list ? list.slice() : [];
		for (const m of this.list) m.prompt = [{ key: 'E', label: StoryMarkers.promptLabel(m) }];
		this.active = null;
		for (const m of this.list) if (!m.replay) { this.active = m; break; }
		for (const s of this.pool) { s.info = null; s.group.visible = false; }
		if (this.dist2.length < this.list.length) { this.dist2 = new Float32Array(this.list.length + 8); this.taken = new Uint8Array(this.list.length + 8); }
		this.near = null;
		this.inRing = false;
		this.setPrompt(null);
		this.goldNear = false;
		this.cullAcc = 1;   // re-cull on the next update
		if (this.active)
		{
			this.build();
			this.group.position.set(this.active.x, this.active.y, this.active.z);
			this.setBadge(this.active.number > 0 ? String(this.active.number) : String(this.active.chapter));
		}
		if (this.group) this.group.visible = false;   // update() shows it once the player is near
		if (!this.list.length) return;
		this.stats.shown++;
		if (gps && typeof gps.addBlip === 'function')
		{
			for (const m of this.list)
			{
				const id = m.replay ? STORY_REPLAY_BLIP_PREFIX + m.id : STORY_BLIP_ID;
				if (this.blipIds.indexOf(id) >= 0) continue;
				gps.addBlip(id, m.replay
					? { x: m.x, z: m.z, icon: 'storyReplay', color: STORY_REPLAY_COLOR, label: 'Replay: ' + m.title, kind: 'story', showLabel: false }
					: { x: m.x, z: m.z, icon: 'story', color: GOLD, label: 'Ch' + m.chapter + ': ' + m.title, kind: 'story', showLabel: false });
				this.blipIds.push(id);
			}
		}
	}

	/** GPS route to the next mission's marker. */
	public setWaypoint(): boolean
	{
		const gps = this.world ? this.world.realismGPS : null;
		if (!this.active || !gps || typeof gps.setWaypoint !== 'function') return false;
		gps.setWaypoint({ x: this.active.x, z: this.active.z }, 'Story: ' + this.active.title, GOLD);
		return true;
	}

	/** [W] Prompt label for a marker: the title, "Replay <title>" for a completed mission. */
	public static promptLabel(m: MarkerInfo): string { return m ? (m.replay ? 'Replay ' + m.title : m.title) : ''; }

	private setPrompt(m: MarkerInfo): void
	{
		if (m === this.promptFor && (m !== null) === this.promptOn) return;
		this.promptFor = m;
		this.promptOn = !!m;
		const pr = this.world ? this.world.realismPrompt : null;
		if (!pr || typeof pr.set !== 'function') return;
		if (m)
		{
			this.tmpV.set(m.x, m.y + 1.3, m.z);
			this.promptOpts.anchor = this.tmpV;
			pr.set('storyMarker', m.prompt || [{ key: 'E', label: StoryMarkers.promptLabel(m) }], this.promptOpts);
		}
		else pr.set('storyMarker', null);
	}

	/** [W] Picks which markers get a ring: the gold one when in range, the nearest replays up to maxRings. */
	private cull(px: number, pz: number): void
	{
		this.stats.culls++;
		const L = this.list, n = L.length, cr2 = this.cullRadius * this.cullRadius;
		this.goldNear = false;
		for (let i = 0; i < n; i++)
		{
			const m = L[i], dx = px - m.x, dz = pz - m.z;
			this.dist2[i] = dx * dx + dz * dz;
			this.taken[i] = 0;
			if (m === this.active && this.dist2[i] < cr2) this.goldNear = true;
		}
		let used = 0;
		for (let k = 0; k < this.maxRings; k++)
		{
			let best = -1, bd = cr2;
			for (let i = 0; i < n; i++) if (L[i].replay && !this.taken[i] && this.dist2[i] < bd) { bd = this.dist2[i]; best = i; }
			if (best < 0) break;
			this.taken[best] = 1;
			const s = k < this.pool.length ? this.pool[k] : this.makeSlot();
			const m = L[best];
			if (s.info !== m) { s.info = m; s.group.position.set(m.x, m.y, m.z); }
			used++;
		}
		for (let k = used; k < this.pool.length; k++) { this.pool[k].info = null; this.pool[k].group.visible = false; }
		this.stats.rings = used + (this.goldNear ? 1 : 0);
	}

	/**
	 * Per frame (no allocations). px/py/pz: player position; enabled: rings visible (free roam, nothing blocking);
	 * canStart: the ring prompt and E work (defaults to true; StoryMode passes false in a vehicle).
	 */
	public update(dt: number, px: number, py: number, pz: number, enabled: boolean, canStart?: boolean): void
	{
		const n = this.list.length;
		if (!n) { this.ePressed = false; return; }
		if (!enabled)
		{
			if (this.group) this.group.visible = false;
			for (let k = 0; k < this.pool.length; k++) this.pool[k].group.visible = false;
			if (this.inRing || this.promptOn) { this.inRing = false; this.near = null; this.setPrompt(null); }
			this.ePressed = false;
			this.cullAcc = 1;
			return;
		}
		this.cullAcc += dt;
		if (this.cullAcc >= 0.25) { this.cullAcc = 0; this.cull(px, pz); }
		this.t += dt;
		const pulse = 0.5 + 0.5 * Math.sin(this.t * 3);
		const r2 = this.radius * this.radius;
		let inside: MarkerInfo = null;
		if (this.group && this.active)
		{
			this.group.visible = this.goldNear;
			if (this.goldNear)
			{
				(this.ring.material as any).opacity = 0.55 + 0.4 * pulse;
				this.ring.rotation.y = this.t * 0.4;
				if (this.badge) this.badge.position.y = 2.6 + 0.12 * Math.sin(this.t * 1.8);
				const a = this.active, dx = px - a.x, dz = pz - a.z;
				if (dx * dx + dz * dz < r2 && Math.abs(py - a.y) < 2.5) inside = a;
			}
		}
		if (this.replayRingMat) this.replayRingMat.opacity = 0.4 + 0.3 * pulse;
		for (let k = 0; k < this.pool.length; k++)
		{
			const s = this.pool[k], m = s.info;
			if (!m) continue;
			s.group.visible = true;
			s.ring.rotation.y = -this.t * 0.4;
			if (inside) continue;
			const dx = px - m.x, dz = pz - m.z;
			if (dx * dx + dz * dz < r2 && Math.abs(py - m.y) < 2.5) inside = m;
		}
		if (canStart === false) inside = null;
		if (inside !== this.near) { this.near = inside; this.inRing = !!inside; this.setPrompt(inside); }
		if (this.ePressed)
		{
			this.ePressed = false;
			if (inside && this.onStart) { this.stats.started++; this.onStart(inside.id); }
		}
	}

	/** Test / UI hook: as if E was pressed. */
	public pressE(): void { this.ePressed = true; }

	public dispose(): void
	{
		this.setMarkers(null);
		if (this.group && this.group.parent) this.group.parent.remove(this.group);
		for (const s of this.pool) if (s.group.parent) s.group.parent.remove(s.group);
		this.pool.length = 0;
		for (const d of this.disposables) { try { d.dispose(); } catch (e) { /* ignore */ } }
		if (this.badgeTex) this.badgeTex.dispose();
		this.disposables.length = 0;
		this.group = null; this.badge = null; this.badgeTex = null; this.ringGeo = null; this.replayRingMat = null; this.replayBadgeMat = null;
		if (this.keyFn && typeof window !== 'undefined' && (window as any).removeEventListener) (window as any).removeEventListener('keydown', this.keyFn, true);
	}
}
