/*
 * RealismVipCam.ts  [P]
 * ---------------------
 * Free third-person orbit camera inside a VIP room while a private dance (lap / pole, seated or watched standing)
 * runs. Started / stopped by VipPrivateDance; Esc / E / Backspace still end the dance (VipPrivateDance.onKey) and
 * the normal camera comes straight back (this camera only overrides the frame's camera AFTER Sketchbook's
 * CameraOperator (4) and RealismCameraCollision (4.2) placed it, so stopping simply stops overriding).
 *
 *  - Rotate: mouse drag (any movement while the pointer is locked), gamepad right stick.
 *  - Zoom:   mouse wheel, two-finger pinch, gamepad triggers (wheel never reaches the time-scale scroll).
 *  - Pan:    WASD / arrow keys move the pivot (eaten while the camera runs, so the player doesn't walk off).
 *  - R:      reset to the current preset.   C: next preset.
 *  - Presets (wide / medium shots of the whole room, never framed on a body part):
 *      0 'Wide corner'    from a couch-side corner, the whole room with the pole
 *      1 'Side'           side-on view of the couch and the pole
 *      2 'Over shoulder'  from behind the seat, over the player's shoulder towards the pole
 *      3 'High corner'    high in the opposite corner, looking down over the room
 *  - Limits: the pivot stays inside the room (0.35 m off the walls, 0.6..1.5 m above the floor); the eye stays
 *    inside the room box (0.2 m off the walls, under the ceiling) and is pulled in front of anything static
 *    between pivot and eye (RealismCameraCollision.castFree); zoom 1.4..4.6 m, pitch -8..65 degrees, so no shot
 *    gets closer than 1.4 m to the pivot.
 *  - Hint line at the bottom of the screen with the controls (DOM only).
 *  - Respects realismPaused (frozen, no input) and realismUIBlocking (input passes through to the UI). First person
 *    is left alone. Allocation free per frame.
 *
 * config clubs.vipCam = { enabled: true, rotateSpeed: 0.25, stickSpeed: 110, panSpeed: 1.4, zoomMin: 1.4,
 *   zoomMax: 4.6, ceiling: 2.75, smoothing: 9, hint: true }
 */

import * as THREE from 'three';
import { RoomSlot } from './RealismVipDancer';

export const VIP_CAM_DEFAULTS = {
	enabled: true,
	rotateSpeed: 0.25,      // degrees per pixel dragged
	stickSpeed: 110,        // degrees per second at full right-stick
	panSpeed: 1.4,          // metres per second
	zoomMin: 1.4,
	zoomMax: 4.6,
	ceiling: 2.75,          // room height used for the clamp (floor 2 VIP rooms)
	smoothing: 9,           // 1/s
	hint: true,
};

export const VIP_CAM_PRESETS = ['Wide corner', 'Side', 'Over shoulder', 'High corner'];

const DEG = Math.PI / 180;
function num(v: any, d: number): number { const n = Number(v); return isFinite(n) ? n : d; }
function clamp(x: number, a: number, b: number): number { return x < a ? a : x > b ? b : x; }

export interface VipCamSession { slot: RoomSlot; floorY: number; seat?: { x: number; z: number } | null; }

export class VipOrbitCam
{
	public updateOrder = 4.3;      // after CameraOperator (4) + RealismCameraCollision (4.2), before first person (4.5)
	public cfg: any;
	public active = false;
	public preset = 0;
	public stats = { frames: 0, presets: 0, resets: 0, clampedEye: 0, clampedPivot: 0, pulled: 0, starts: 0, stops: 0 };
	/** wanted (input) and current (smoothed) orbit: yaw / pitch in radians, dist metres, pivot world */
	public want = { yaw: 0, pitch: 0.3, dist: 3, pivot: new THREE.Vector3() };
	public cur = { yaw: 0, pitch: 0.3, dist: 3, pivot: new THREE.Vector3() };
	public eye = new THREE.Vector3();
	private S: VipCamSession = null;
	private core: any;
	private keys: { [code: string]: boolean } = {};
	private eaten: { [code: string]: boolean } = {};
	private drag = false;
	private lastX = 0;
	private lastY = 0;
	private pinch = 0;
	private hintEl: HTMLElement = null;
	private hintSig = '';
	private fns: { [k: string]: any } = null;
	private f = new THREE.Vector3();
	private l = new THREE.Vector3();
	private c = new THREE.Vector3();
	private t1 = new THREE.Vector3();
	private t2 = new THREE.Vector3();
	private dir = new THREE.Vector3();

	constructor(core: any, cfg?: any)
	{
		this.core = core;
		const c: any = {};
		for (const k in VIP_CAM_DEFAULTS) if (VIP_CAM_DEFAULTS.hasOwnProperty(k)) c[k] = (VIP_CAM_DEFAULTS as any)[k];
		if (cfg) for (const k in cfg) if (cfg.hasOwnProperty(k)) c[k] = cfg[k];
		this.cfg = c;
		const w = core && core.w;
		try { if (w && typeof w.registerUpdatable === 'function') w.registerUpdatable(this); } catch (e) { /* headless */ }
		this.bind();
	}

	private get w(): any { return (this.core && this.core.w) || {}; }
	private blocked(): boolean { const w = this.w; return !!(w.realismPaused || w.realismUIBlocking); }

	// ------------------------------------------------------------------ session

	public start(S: VipCamSession): boolean
	{
		if (this.cfg.enabled === false || !S || !S.slot) return false;
		this.S = S;
		this.active = true;
		this.keys = {};
		this.stats.starts++;
		this.frame();
		this.applyPreset(0, true);
		this.renderHint();
		return true;
	}

	public stop(): void
	{
		if (!this.active) return;
		this.active = false;
		this.S = null;
		this.keys = {};
		this.drag = false;
		this.stats.stops++;
		this.renderHint();
		// nothing to restore: from the next frame CameraOperator places the camera exactly as before the session
	}

	/** Room frame: c = pole (floor), f = pole -> couch, l = left of f. */
	private frame(): void
	{
		const s = this.S.slot, p = s.room.pole, k = s.room.couch;
		this.c.set(p.x, this.S.floorY, p.z);
		this.f.set(k.x - p.x, 0, k.z - p.z);
		if (this.f.lengthSq() < 1e-6) this.f.set(Math.sin(s.yaw), 0, Math.cos(s.yaw));
		this.f.normalize();
		this.l.set(this.f.z, 0, -this.f.x);
	}

	private hw(): number { return (this.S.slot.hw || 2.4); }
	private hd(): number { return (this.S.slot.hd || 2.6); }

	/** Room-frame point (a along f, b along l, y above the floor) to world. */
	private rp(a: number, b: number, y: number, out: THREE.Vector3): THREE.Vector3
	{
		return out.copy(this.c).addScaledVector(this.f, a).addScaledVector(this.l, b).setY(this.S.floorY + y);
	}

	/** Sets the wanted orbit from an eye and a pivot (world). */
	private orbitFrom(eye: THREE.Vector3, pivot: THREE.Vector3): void
	{
		const dx = eye.x - pivot.x, dy = eye.y - pivot.y, dz = eye.z - pivot.z;
		const d = Math.max(1e-3, Math.sqrt(dx * dx + dy * dy + dz * dz));
		this.want.pivot.copy(pivot);
		this.want.yaw = Math.atan2(dx, dz);
		this.want.pitch = Math.asin(clamp(dy / d, -1, 1));
		this.want.dist = d;
		this.limits();
	}

	public applyPreset(i: number, snap?: boolean): void
	{
		if (!this.S) return;
		const n = VIP_CAM_PRESETS.length;
		this.preset = ((i % n) + n) % n;
		const hd = this.hd(), hw = this.hw(), m = 0.35;
		const side = this.S.seat ? ((this.S.seat.x - this.c.x) * this.l.x + (this.S.seat.z - this.c.z) * this.l.z >= 0 ? 1 : -1) : 1;
		const eye = this.t1, piv = this.t2;
		switch (this.preset)
		{
			case 1:   // side shot: across the room from a side wall, the pole and the couch side of the room in frame
				this.rp(Math.min(0.6, hd * 0.3), 0, 1.0, piv);
				this.rp(Math.min(2.1, hd * 0.6), -side * (hw - m), 1.45, eye);
				break;
			case 2:   // over the player's shoulder from the seat
				if (this.S.seat) { eye.set(this.S.seat.x, this.S.floorY + 1.5, this.S.seat.z).addScaledVector(this.f, 0.45).addScaledVector(this.l, side * 0.3); }
				else this.rp(hd - m, side * 0.6, 1.5, eye);
				this.rp(0.3, 0, 1.0, piv);
				break;
			case 3:   // high corner, opposite the couch
				this.rp(Math.min(0.8, hd * 0.25), 0, 0.85, piv);
				this.rp(-(hd - m), side * (hw - m), num(this.cfg.ceiling, 2.75) - 0.3, eye);
				break;
			default:  // wide room shot from a couch-side corner
				this.rp(0.15, 0, 1.0, piv);
				this.rp(hd - m, -side * (hw - m), 1.9, eye);
				break;
		}
		this.orbitFrom(eye, piv);
		if (snap) this.snapCur();
	}

	private snapCur(): void { this.cur.yaw = this.want.yaw; this.cur.pitch = this.want.pitch; this.cur.dist = this.want.dist; this.cur.pivot.copy(this.want.pivot); }

	/** Keeps the wanted orbit inside its limits (pivot in the room, zoom / pitch range). */
	private limits(): void
	{
		const W = this.want;
		W.dist = clamp(W.dist, num(this.cfg.zoomMin, 1.4), num(this.cfg.zoomMax, 4.6));
		W.pitch = clamp(W.pitch, -8 * DEG, 65 * DEG);
		if (!this.S) return;
		const p = W.pivot, dx = p.x - this.c.x, dz = p.z - this.c.z;
		const a = dx * this.f.x + dz * this.f.z, b = dx * this.l.x + dz * this.l.z;
		const ma = this.hd() - 0.35, mb = this.hw() - 0.35;
		const ca = clamp(a, -ma, ma), cb = clamp(b, -mb, mb), y = clamp(p.y - this.S.floorY, 0.6, 1.5);
		if (ca !== a || cb !== b || Math.abs(y - (p.y - this.S.floorY)) > 1e-6) { this.rp(ca, cb, y, p); this.stats.clampedPivot++; }
	}

	// ------------------------------------------------------------------ input (public for tests)

	/** Drag by dx / dy pixels. */
	public rotate(dx: number, dy: number): void
	{
		if (!this.active) return;
		const k = num(this.cfg.rotateSpeed, 0.25) * DEG;
		this.want.yaw -= dx * k;
		this.want.pitch += dy * k;
		this.limits();
	}

	/** Zoom by a factor (> 1 out, < 1 in). */
	public zoom(f: number): void
	{
		if (!this.active || !(f > 0)) return;
		this.want.dist *= f;
		this.limits();
	}

	/** Gamepad right stick (-1..1) for dt seconds. */
	public stick(x: number, y: number, dt: number): void
	{
		if (!this.active) return;
		const dz = 0.15;
		const sx = Math.abs(x) > dz ? x : 0, sy = Math.abs(y) > dz ? y : 0;
		if (!sx && !sy) return;
		const k = num(this.cfg.stickSpeed, 110) * DEG * dt;
		this.want.yaw -= sx * k;
		this.want.pitch += sy * k;
		this.limits();
	}

	/** Key down / up (e.code). Returns true when the camera used it. */
	public key(code: string, down: boolean): boolean
	{
		if (!this.active) return false;
		switch (code)
		{
			case 'KeyW': case 'KeyA': case 'KeyS': case 'KeyD':
			case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight':
				this.keys[code] = down; return true;
			case 'KeyC': if (down) { this.applyPreset(this.preset + 1); this.stats.presets++; this.renderHint(); } return true;
			case 'KeyR': if (down) { this.applyPreset(this.preset); this.stats.resets++; } return true;
			default: return false;
		}
	}

	private pan(dt: number): void
	{
		const K = this.keys;
		const fw = (K.KeyW || K.ArrowUp ? 1 : 0) - (K.KeyS || K.ArrowDown ? 1 : 0);
		const rt = (K.KeyD || K.ArrowRight ? 1 : 0) - (K.KeyA || K.ArrowLeft ? 1 : 0);
		if (!fw && !rt) return;
		// camera-relative on the floor plane: forward = from the eye towards the pivot
		const yaw = this.cur.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
		const s = num(this.cfg.panSpeed, 1.4) * dt;
		this.want.pivot.x += (fx * fw - fz * rt) * s;
		this.want.pivot.z += (fz * fw + fx * rt) * s;
		this.limits();
	}

	private pollPad(dt: number): void
	{
		try
		{
			const nav: any = typeof navigator !== 'undefined' ? navigator : null;
			if (!nav || typeof nav.getGamepads !== 'function') return;
			const pads = nav.getGamepads();
			for (let i = 0; pads && i < pads.length; i++)
			{
				const g = pads[i];
				if (!g || !g.axes || g.axes.length < 4) continue;
				this.stick(g.axes[2], g.axes[3], dt);
				const lt = g.buttons && g.buttons[6] ? g.buttons[6].value : 0, rt = g.buttons && g.buttons[7] ? g.buttons[7].value : 0;
				if (lt > 0.1 || rt > 0.1) this.zoom(Math.exp((lt - rt) * dt * 1.2));
				return;
			}
		}
		catch (e) { /* no gamepad API */ }
	}

	private bind(): void
	{
		try
		{
			if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
			const eat = (e: any) => { try { if (e.preventDefault && e.cancelable !== false) e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); } catch (x) { /* ignore */ } };
			const typing = (e: any) => { const t: any = e && e.target; return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)); };
			const locked = () => { try { return typeof document !== 'undefined' && !!document.pointerLockElement; } catch (e) { return false; } };
			this.fns = {
				keydown: (e: KeyboardEvent) =>
				{
					if (!this.active || this.blocked() || typing(e)) return;
					if (this.key(e.code, true)) { this.eaten[e.code] = true; eat(e); }
				},
				keyup: (e: KeyboardEvent) =>
				{
					if (this.eaten[e.code]) { delete this.eaten[e.code]; this.keys[e.code] = false; eat(e); }
				},
				wheel: (e: WheelEvent) =>
				{
					if (!this.active || this.blocked()) return;
					this.zoom(Math.exp(clamp(e.deltaY, -300, 300) * 0.0015));
					eat(e);
				},
				mousedown: (e: MouseEvent) => { if (!this.active || this.blocked()) return; this.drag = true; this.lastX = e.clientX; this.lastY = e.clientY; },
				mouseup: () => { this.drag = false; },
				mousemove: (e: MouseEvent) =>
				{
					if (!this.active || this.blocked()) return;
					if (locked()) { this.rotate(e.movementX || 0, e.movementY || 0); return; }
					if (!this.drag) return;
					this.rotate(e.clientX - this.lastX, e.clientY - this.lastY);
					this.lastX = e.clientX; this.lastY = e.clientY;
				},
				touchstart: (e: TouchEvent) =>
				{
					if (!this.active || this.blocked()) return;
					if (e.touches.length === 2) this.pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
					else if (e.touches.length === 1) { this.lastX = e.touches[0].clientX; this.lastY = e.touches[0].clientY; }
				},
				touchmove: (e: TouchEvent) =>
				{
					if (!this.active || this.blocked()) return;
					if (e.touches.length === 2 && this.pinch > 0)
					{
						const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
						if (d > 1) { this.zoom(this.pinch / d); this.pinch = d; }
					}
					else if (e.touches.length === 1)
					{
						this.rotate(e.touches[0].clientX - this.lastX, e.touches[0].clientY - this.lastY);
						this.lastX = e.touches[0].clientX; this.lastY = e.touches[0].clientY;
					}
				},
				touchend: () => { this.pinch = 0; },
			};
			for (const k in this.fns) if (this.fns.hasOwnProperty(k)) window.addEventListener(k, this.fns[k], k === 'wheel' ? ({ capture: true, passive: false } as any) : true);
		}
		catch (e) { /* headless */ }
	}

	public dispose(): void
	{
		this.stop();
		try { if (this.fns && typeof window !== 'undefined') for (const k in this.fns) if (this.fns.hasOwnProperty(k)) window.removeEventListener(k, this.fns[k], true); } catch (e) { /* ignore */ }
		try { const w = this.w; if (typeof w.unregisterUpdatable === 'function') w.unregisterUpdatable(this); } catch (e) { /* ignore */ }
		if (this.hintEl && this.hintEl.parentNode) this.hintEl.parentNode.removeChild(this.hintEl);
	}

	// ------------------------------------------------------------------ frame

	/** World updatable: places the camera (after CameraOperator + camera collision). */
	public update(ts: number, us?: number): void
	{
		if (!this.active || !this.S) return;
		const w = this.w;
		if (w.realismPaused) return;
		if (w.realismFirstPerson === true) return;
		if (w.realismFreeCam && w.realismFreeCam.active) return;
		const dt = clamp(us !== undefined ? us : ts, 0, 0.1);
		if (!w.realismUIBlocking) { this.pollPad(dt); this.pan(dt); }
		const k = 1 - Math.exp(-num(this.cfg.smoothing, 9) * dt);
		const C = this.cur, W = this.want;
		let dy = (W.yaw - C.yaw) % (Math.PI * 2); if (dy > Math.PI) dy -= Math.PI * 2; if (dy < -Math.PI) dy += Math.PI * 2;
		C.yaw += dy * k;
		C.pitch += (W.pitch - C.pitch) * k;
		C.dist += (W.dist - C.dist) * k;
		C.pivot.lerp(W.pivot, k);
		this.place();
		const cam: any = w.camera;
		if (cam && cam.position)
		{
			cam.position.copy(this.eye);
			cam.lookAt(C.pivot);
			if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld(true);
		}
		this.stats.frames++;
	}

	/** Eye from the current orbit: clamped into the room box and in front of static geometry. */
	public place(): THREE.Vector3
	{
		const C = this.cur, e = this.eye, cp = Math.cos(C.pitch);
		this.dir.set(Math.sin(C.yaw) * cp, Math.sin(C.pitch), Math.cos(C.yaw) * cp);
		e.copy(C.pivot).addScaledVector(this.dir, C.dist);
		// room box (0.2 m off the walls, under the ceiling)
		const dx = e.x - this.c.x, dz = e.z - this.c.z;
		const a = dx * this.f.x + dz * this.f.z, b = dx * this.l.x + dz * this.l.z;
		const ma = this.hd() - 0.2, mb = this.hw() - 0.2, top = num(this.cfg.ceiling, 2.75) - 0.15;
		const ca = clamp(a, -ma, ma), cb = clamp(b, -mb, mb), y = clamp(e.y - this.S.floorY, 0.3, top);
		if (ca !== a || cb !== b || y !== e.y - this.S.floorY) { this.rp(ca, cb, y, e); this.stats.clampedEye++; }
		// camera collision: nothing static between the pivot and the eye
		const cc: any = this.w.realismCameraCollision;
		if (cc && typeof cc.castFree === 'function')
		{
			this.t1.copy(e).sub(C.pivot);
			const len = this.t1.length();
			if (len > 1e-3)
			{
				this.t1.multiplyScalar(1 / len);
				let free = len;
				try { free = num(cc.castFree(C.pivot, this.t1, len), len); } catch (x) { free = len; }
				if (free < len - 0.01) { e.copy(C.pivot).addScaledVector(this.t1, Math.max(0.35, free - 0.15)); this.stats.pulled++; }
			}
		}
		return e;
	}

	// ------------------------------------------------------------------ hint

	public get hintText(): string
	{
		return 'Camera: drag / right stick rotate \u00b7 wheel / pinch zoom \u00b7 WASD / arrows move \u00b7 C view (' + VIP_CAM_PRESETS[this.preset] + ') \u00b7 R reset \u00b7 E / Esc end';
	}

	private renderHint(): void
	{
		if (this.cfg.hint === false) return;
		try
		{
			if (typeof document === 'undefined' || !document.body) return;
			const sig = this.active ? this.hintText : 'off';
			if (sig === this.hintSig) return;
			this.hintSig = sig;
			if (!this.hintEl)
			{
				const el = document.createElement('div');
				el.className = 'rl-vip-cam-hint';
				el.style.cssText = 'position:fixed;left:50%;bottom:14px;transform:translateX(-50%);z-index:9998;padding:5px 12px;border-radius:8px;'
					+ 'background:rgba(10,4,12,0.72);color:#fff;font:12px/1.3 sans-serif;pointer-events:none;white-space:nowrap;';
				document.body.appendChild(el);
				this.hintEl = el;
			}
			this.hintEl.textContent = this.active ? this.hintText : '';
			this.hintEl.style.display = this.active ? '' : 'none';
		}
		catch (e) { /* ignore */ }
	}

	public get hintVisible(): boolean { return !!(this.hintEl && this.hintEl.style.display !== 'none'); }
}
