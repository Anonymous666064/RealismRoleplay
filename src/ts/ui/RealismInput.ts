/*
 * RealismInput.ts
 * ---------------
 * [AF] Mobile touch controls + gamepad (Xbox / PlayStation / generic) for the whole game.
 *
 *   world.realismInput = this
 *   window.RealismRumble(strong 0..1, weak 0..1, ms)   controller vibration (shots, crashes, explosions)
 *
 * How input reaches the game: through the same paths as the keyboard and mouse, so every system works without its
 * own touch / gamepad code:
 *  - keys: a KeyboardEvent (code + key) is dispatched on the focused element / document. Sketchbook's InputManager
 *    (character + vehicle actions) and every Realism window / document key listener (E interact, F car, Tab wheel,
 *    R reload, V first person, M map, P phone, Esc pause, story keys, ...) see it like a key press.
 *  - camera: inputManager.inputReceiver.handleMouseMove(fake, dx, dy), as the mouse does under pointer lock.
 *  - weapons: world.realismWeapons.setVirtualTrigger / setVirtualAim / cycleWeapon / wheel* (no pointer lock needed).
 *  - driving: analog throttle / brake / steer go to the car's realismAnalog (read by RealismDriveModel), and
 *    W / S / A / D keys are sent too for everything that reads the digital actions.
 *  - menus: arrow keys / Enter / Esc first (title screen, pause menu, story choices have their own focus lists);
 *    when nothing uses them, a generic focus ring moves over the visible buttons and A clicks.
 *
 * Which UI shows: touch controls only on touch devices (controls.touch 'auto' | 'on' | 'off'); they hide when a
 * keyboard or mouse is used and come back on the next touch. Gamepad prompts show while the controller is the last
 * thing used. Keyboard / mouse on a desktop is untouched (nothing here runs for them but a mode check).
 *
 * Per frame: one gamepad poll (only while a controller is connected), no allocation in our code. The browser's
 * navigator.getGamepads() returns a fresh list each call (unavoidable, only while a pad is connected).
 */

import {
	ControlsSettings, resolveControls, CONTROLS_STORE_KEY, readDeviceEnv, isTouchEnv, isMobileEnv, DeviceEnv,
	GamepadMapper, InputSink, MoveKeys, CTX_FOOT, CTX_VEHICLE, CTX_MENU, CTX_WHEEL, padKind, PAD_PS, PAD_XBOX, PAD_GENERIC,
	buttonForKey, buttonName, codeForKey, normKey, pickNext, RectLike, PadLike,
} from './RealismInputCore';
import { TouchControls } from './RealismTouchControls';
import { setPromptGlyphs } from '../world/RealismPrompts';
import { readDriveSettings } from '../vehicles/RealismDriveModel';

export type InputMode = 'mouse' | 'touch' | 'gamepad';

const KEY_CHARS: { [code: string]: string } = {
	Space: ' ', Escape: 'Escape', Enter: 'Enter', Tab: 'Tab', ShiftLeft: 'Shift', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
	ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', Backspace: 'Backspace',
};
function keyChar(code: string): string
{
	if (KEY_CHARS[code]) return KEY_CHARS[code];
	if (code.length === 4 && code.indexOf('Key') === 0) return code.charAt(3).toLowerCase();
	if (code.length === 6 && code.indexOf('Digit') === 0) return code.charAt(5);
	return code;
}

function now(): number { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }

const FOCUS_SELECTOR = 'button, [role="button"], a[href], input, select, textarea, [data-act], [tabindex]:not([tabindex="-1"]), .rr-btn, .rrz-item, .rw-slot';
const MAX_FOCUS = 160;

export class RealismInput implements InputSink
{
	public updateOrder = 2;   // before Sketchbook's InputManager (3): analog values are in place when it updates
	public world: any;
	public settings: ControlsSettings;
	public env: DeviceEnv;
	public mode: InputMode = 'mouse';
	public padKind: string = PAD_GENERIC;
	public padConnected = false;
	public touch: TouchControls = null;
	public mapper: GamepadMapper;
	public stats = { frames: 0, keys: 0, looks: 0, navs: 0 };

	private configCfg: any = null;
	private savedCfg: any = {};
	private touchSeen = false;
	private lastTouchAt = -1e9;
	private padIndex = -1;
	private padCheckT = 0;
	private lookX = 0; private lookY = 0;
	private touchMove = new MoveKeys();
	private tDrive = [0, 0, 0];       // touch throttle, brake, steer
	private gDrive = [0, 0, 0];       // gamepad
	private analogCar: any = null;
	private touchKeys: { [code: string]: boolean } = {};
	private touchFire = false; private touchAim = false;
	private padFire = false; private padAim = false;
	private wasBlocking = false;
	private pointerGuard = false;
	private savedPointerLock = true;
	private glyphKey = '';
	private focusEl: any = null;
	private ring: HTMLElement = null;
	private toastEl: HTMLElement = null;
	private toastTimer: any = null;
	private rects: RectLike[] = [];
	private els: any[] = [];
	private fakeMouse: any = { movementX: 0, movementY: 0, button: -1, preventDefault: () => { /* synthetic */ }, stopPropagation: () => { /* synthetic */ } };
	private extraTest = (k: string): boolean => buttonForKey(k, this.ctxCache === CTX_VEHICLE, this.manualCache) < 0;
	private ctxCache = CTX_FOOT;
	private manualCache = false;

	constructor(world: any)
	{
		this.world = world;
		world.realismInput = this;
		this.env = readDeviceEnv();
		try
		{
			const w: any = typeof window !== 'undefined' ? window : null;
			this.configCfg = w && w.REALISM_CONFIG ? w.REALISM_CONFIG.controls : null;
		}
		catch (e) { this.configCfg = null; }
		this.savedCfg = this.readSaved();
		this.settings = resolveControls(this.configCfg, this.savedCfg);
		this.mapper = new GamepadMapper(this.settings.gamepad);
		for (let i = 0; i < 24; i++) this.rects.push({ left: 0, top: 0, width: 0, height: 0 });
		this.touch = new TouchControls(this);
		this.installListeners();
		if (this.settings.touch === 'on' || (this.settings.touch === 'auto' && isTouchEnv(this.env))) this.setMode('touch');
		try { (window as any).RealismRumble = (s: number, w: number, ms: number) => this.rumble(s, w, ms); } catch (e) { /* headless */ }
		setPromptGlyphs((k: string) => this.glyph(k));
		if (typeof world.registerUpdatable === 'function') world.registerUpdatable(this);
	}

	// ------------------------------------------------------------------ settings

	private readSaved(): any
	{
		try { const t = localStorage.getItem(CONTROLS_STORE_KEY); const v = t ? JSON.parse(t) : null; return v && typeof v === 'object' ? v : {}; }
		catch (e) { return {}; }
	}

	/** Changes one setting (Settings menu) and saves it. `pad` = a controller setting. */
	public set(key: string, value: any, pad?: boolean): void
	{
		const s = this.savedCfg;
		if (pad) { if (!s.gamepad || typeof s.gamepad !== 'object') s.gamepad = {}; s.gamepad[key] = value; }
		else s[key] = value;
		try { localStorage.setItem(CONTROLS_STORE_KEY, JSON.stringify(s)); } catch (e) { /* private mode */ }
		this.settings = resolveControls(this.configCfg, s);
		this.mapper.settings = this.settings.gamepad;
		if (!pad && key === 'touch')
		{
			if (value === 'off' && this.mode === 'touch') this.setMode('mouse');
			else if (value === 'on' || (value === 'auto' && isTouchEnv(this.env))) this.setMode('touch');
		}
		if (pad && key === 'enabled' && !value) { this.mapper.releaseAll(this); this.mapper.active = false; if (this.mode === 'gamepad') this.setMode(this.touchAllowed() && this.touchSeen ? 'touch' : 'mouse'); }
		if (pad && key === 'prompts') this.refreshGlyphs();
		this.touch.applySettings();
	}

	public isPhone(): boolean { return isMobileEnv(this.env); }

	/** Touch UI may show: 'on', or 'auto' on a touch device / after a real touch. */
	public touchAllowed(): boolean
	{
		const t = this.settings.touch;
		if (t === 'off') return false;
		if (t === 'on') return true;
		return isTouchEnv(this.env) || (this.touchSeen && this.env.maxTouchPoints > 0);
	}

	// ------------------------------------------------------------------ mode (mouse / touch / gamepad)

	public setMode(m: InputMode): void
	{
		if (m === this.mode) return;
		const was = this.mode;
		this.mode = m;
		if (was === 'touch') this.releaseTouch();
		this.setPointerGuard(m !== 'mouse');
		try
		{
			const de: any = document.documentElement;
			if (de && de.classList) { de.classList.toggle('rr-touch', m === 'touch'); de.classList.toggle('rr-gamepad', m === 'gamepad'); }
		}
		catch (e) { /* headless */ }
		if (m === 'touch') this.touch.enterTouchMode();
		if (m !== 'gamepad') this.hideRing();
		this.refreshGlyphs();
	}

	/**
	 * Touch / gamepad play has no mouse to lock: pointer lock is turned off (and requests become no-ops on the
	 * canvas) so nothing waits for a lock or pauses when it fails; the mouse mode puts it back.
	 */
	private setPointerGuard(on: boolean): void
	{
		if (on === this.pointerGuard) return;
		const w = this.world;
		const canvas: any = w.renderer ? w.renderer.domElement : null;
		if (on)
		{
			this.pointerGuard = true;
			this.savedPointerLock = !!(w.params && w.params.Pointer_Lock);
			if (w.params) w.params.Pointer_Lock = false;
			if (w.inputManager && typeof w.inputManager.setPointerLock === 'function') w.inputManager.setPointerLock(false);
			if (canvas) { try { canvas.requestPointerLock = function (): any { return undefined; }; } catch (e) { /* read-only */ } }
			try { if (typeof document !== 'undefined' && document.pointerLockElement && document.exitPointerLock) { const ui = w.realismUI; if (ui && typeof ui.exitLock === 'function') ui.exitLock(); else document.exitPointerLock(); } }
			catch (e) { /* ignore */ }
		}
		else
		{
			this.pointerGuard = false;
			if (w.params) w.params.Pointer_Lock = this.savedPointerLock;
			if (w.inputManager && typeof w.inputManager.setPointerLock === 'function') w.inputManager.setPointerLock(this.savedPointerLock);
			if (canvas) { try { delete canvas.requestPointerLock; } catch (e) { /* ignore */ } }
		}
	}

	private installListeners(): void
	{
		if (typeof window === 'undefined' || !window.addEventListener) return;
		const touchStart = (e: any) =>
		{
			this.lastTouchAt = now();
			this.touchSeen = true;
			if (this.mode !== 'touch' && this.touchAllowed()) this.setMode('touch');
		};
		window.addEventListener('touchstart', touchStart as any, { capture: true, passive: true } as any);
		const fromTouch = (e: any): boolean =>
			now() - this.lastTouchAt < 900 || !!(e && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents);
		window.addEventListener('mousemove', (e: any) =>
		{
			if (this.mode === 'mouse' || !e || e.isTrusted === false || fromTouch(e)) return;
			if (Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0) < 3) return;   // jitter
			this.setMode('mouse');
		}, true);
		window.addEventListener('mousedown', (e: any) =>
		{
			if (this.mode === 'mouse' || !e || e.isTrusted === false || fromTouch(e)) return;
			this.setMode('mouse');
		}, true);
		window.addEventListener('keydown', (e: any) =>
		{
			if (this.mode === 'mouse' || !e || e.isTrusted === false) return;
			this.setMode('mouse');
		}, true);
		window.addEventListener('gamepadconnected', (e: any) => this.onPad(e && e.gamepad, true), false);
		window.addEventListener('gamepaddisconnected', (e: any) => this.onPad(e && e.gamepad, false), false);
		// iOS pinch zoom / long-press menus while the touch UI is up
		const stop = (e: any) => { if (this.mode === 'touch' && e && e.cancelable) e.preventDefault(); };
		try { document.addEventListener('gesturestart', stop, { passive: false } as any); } catch (e) { /* ignore */ }
	}

	private onPad(pad: any, on: boolean): void
	{
		if (!this.settings.gamepad.enabled) return;
		if (on && pad)
		{
			this.padConnected = true;
			this.padIndex = pad.index;
			this.padKind = padKind(pad.id);
			this.mapper.kind = this.padKind;
			this.toast((this.padKind === PAD_PS ? 'PlayStation' : (this.padKind === PAD_XBOX ? 'Xbox' : 'Game')) + ' controller connected');
		}
		else if (!on && pad && pad.index === this.padIndex)
		{
			this.mapper.releaseAll(this);
			this.mapper.active = false;
			this.padIndex = -1;
			this.padConnected = false;
			this.toast('Controller disconnected');
			if (this.mode === 'gamepad') this.setMode(this.touchAllowed() && this.touchSeen ? 'touch' : 'mouse');
		}
	}

	// ------------------------------------------------------------------ frame

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		this.stats.frames++;
		const dt = unscaledTimeStep > 0 && unscaledTimeStep < 0.25 ? unscaledTimeStep : 1 / 60;
		const blocking = this.isBlocking();
		if (blocking && !this.wasBlocking) { this.mapper.forget(); this.touchMove.forget(); this.clearAnalog(); }
		this.wasBlocking = blocking;
		this.ctxCache = this.context();
		this.manualCache = this.ctxCache === CTX_VEHICLE && this.manualGearbox();
		this.pollPad(dt);
		this.touch.update(dt, this.ctxCache);
		this.flushDrive();
		this.flushLook();
	}

	private pollPad(dt: number): void
	{
		if (!this.settings.gamepad.enabled) return;
		const nav: any = typeof navigator !== 'undefined' ? navigator : null;
		if (!nav || typeof nav.getGamepads !== 'function') return;
		if (!this.padConnected)
		{
			// some browsers only fire gamepadconnected after a button press; look once a second
			this.padCheckT -= dt;
			if (this.padCheckT > 0) return;
			this.padCheckT = 1;
			const list = nav.getGamepads();
			for (let i = 0; list && i < list.length; i++) if (list[i] && list[i].connected !== false) { this.onPad(list[i], true); break; }
			if (!this.padConnected) return;
		}
		const list = nav.getGamepads();
		const pad: PadLike = list && this.padIndex >= 0 ? list[this.padIndex] : null;
		if (!pad) return;
		if (padKind(pad.id || '') !== this.padKind) { this.padKind = padKind(pad.id || ''); this.mapper.kind = this.padKind; this.refreshGlyphs(); }
		this.mapper.read(pad);
		if (this.mode !== 'gamepad' && this.mapper.anyInput()) this.setMode('gamepad');
		if (this.mode !== 'gamepad') return;   // keyboard / touch in use: the pad only wakes up
		this.mapper.update(this, dt);
	}

	public isBlocking(): boolean
	{
		const w = this.world;
		return w.realismPaused === true || w.realismUIBlocking === true || w.realismModalOpen === true;
	}

	// ------------------------------------------------------------------ InputSink

	public context(): number
	{
		const w = this.world;
		const wp = w.realismWeapons;
		if (wp && typeof wp.isWheelOpen === 'function' && wp.isWheelOpen()) return CTX_WHEEL;
		if (this.isBlocking()) return CTX_MENU;
		const im = w.inputManager;
		const r: any = im ? im.inputReceiver : null;
		if (r && r.controlledObject !== undefined && r.controlledObject !== null) return CTX_VEHICLE;
		return CTX_FOOT;
	}

	/** Sends a key like the keyboard; true when a handler used it (preventDefault). */
	public key(code: string, down: boolean): boolean
	{
		if (!code || typeof document === 'undefined') return false;
		this.stats.keys++;
		let ev: any = null;
		const init: any = { code: code, key: keyChar(code), bubbles: true, cancelable: true, shiftKey: code === 'ShiftLeft' && down };
		try { ev = new KeyboardEvent(down ? 'keydown' : 'keyup', init); }
		catch (e)
		{
			try
			{
				ev = document.createEvent('Event');
				ev.initEvent(down ? 'keydown' : 'keyup', true, true);
				Object.defineProperty(ev, 'code', { value: code }); Object.defineProperty(ev, 'key', { value: init.key });
			}
			catch (e2) { return false; }
		}
		const ae: any = document.activeElement;
		const target: any = ae && ae !== document.body && typeof ae.dispatchEvent === 'function' && !(ae.tagName === 'INPUT' && ae.type === 'text') ? ae : document;
		return !target.dispatchEvent(ev);
	}

	public look(dx: number, dy: number): void
	{
		if (this.ctxCache === CTX_MENU) { this.scroll(dy); return; }
		this.lookX += dx; this.lookY += dy;
	}

	private flushLook(): void
	{
		if (this.lookX === 0 && this.lookY === 0) return;
		const dx = this.lookX, dy = this.lookY;
		this.lookX = 0; this.lookY = 0;
		if (this.isBlocking()) return;
		const im = this.world.inputManager;
		const r: any = im ? im.inputReceiver : null;
		if (!r || typeof r.handleMouseMove !== 'function') return;
		this.stats.looks++;
		const fm = this.fakeMouse;
		fm.movementX = dx; fm.movementY = dy;
		try { r.handleMouseMove(fm, dx, dy); } catch (e) { /* receiver changed */ }
	}

	public drive(throttle: number, brake: number, steer: number): void { const g = this.gDrive; g[0] = throttle; g[1] = brake; g[2] = steer; }

	/** Touch pedals / steering. */
	public touchDrive(throttle: number, brake: number, steer: number): void { const t = this.tDrive; t[0] = throttle; t[1] = brake; t[2] = steer; }

	private flushDrive(): void
	{
		const t = this.tDrive, g = this.gDrive;
		const thr = Math.max(t[0], g[0]), brk = Math.max(t[1], g[1]);
		let st = t[2] + g[2];
		st = st < -1 ? -1 : (st > 1 ? 1 : st);
		const any = thr > 0 || brk > 0 || st !== 0;
		let car: any = null;
		if (this.ctxCache === CTX_VEHICLE)
		{
			const im = this.world.inputManager;
			const r: any = im ? im.inputReceiver : null;
			car = r ? r.controlledObject : null;
		}
		if (car !== this.analogCar) { this.clearAnalog(); this.analogCar = car; }
		if (!car) return;
		let an = car.realismAnalog;
		if (!an)
		{
			if (!any) return;
			an = car.realismAnalog = { throttle: undefined, brake: undefined, steer: undefined };
		}
		if (any) { an.throttle = thr; an.brake = brk; an.steer = st; }
		else if (an.throttle !== undefined) { an.throttle = undefined; an.brake = undefined; an.steer = undefined; }
	}

	private clearAnalog(): void
	{
		const c = this.analogCar;
		if (c && c.realismAnalog) { c.realismAnalog.throttle = undefined; c.realismAnalog.brake = undefined; c.realismAnalog.steer = undefined; }
		this.analogCar = null;
		const t = this.tDrive, g = this.gDrive;
		t[0] = t[1] = t[2] = 0; g[0] = g[1] = g[2] = 0;
	}

	public fire(down: boolean): void { this.padFire = down; this.applyWeapons(); }
	public aim(down: boolean): void { this.padAim = down; this.applyWeapons(); }

	private applyWeapons(): void
	{
		const wp = this.world.realismWeapons;
		if (!wp) return;
		try
		{
			if (typeof wp.setVirtualTrigger === 'function') wp.setVirtualTrigger(this.padFire || this.touchFire);
			if (typeof wp.setVirtualAim === 'function') wp.setVirtualAim(this.padAim || this.touchAim);
		}
		catch (e) { /* weapons not ready */ }
	}

	public weapon(dir: number): void
	{
		const wp = this.world.realismWeapons;
		if (wp && typeof wp.cycleWeapon === 'function') wp.cycleWeapon(dir);
		else this.tapKey(dir > 0 ? 'Digit2' : 'Digit1');
	}

	public openWheel(): void
	{
		const wp = this.world.realismWeapons;
		if (wp && typeof wp.openWheelVirtual === 'function') wp.openWheelVirtual();
	}

	public wheelPoint(x: number, y: number): void
	{
		const wp = this.world.realismWeapons;
		if (wp && typeof wp.wheelPoint === 'function') wp.wheelPoint(x, y);
	}

	public wheelPick(cancel: boolean, onlyIfHover: boolean): void
	{
		const wp = this.world.realismWeapons;
		if (!wp || typeof wp.wheelPick !== 'function') return;
		if (onlyIfHover && (typeof wp.wheelHover !== 'function' || wp.wheelHover() < 0)) return;
		wp.wheelPick(cancel);
	}

	public manualGearbox(): boolean
	{
		try { return readDriveSettings().gearbox === 'manual'; } catch (e) { return false; }
	}

	public extraKey(): string
	{
		const ps = this.world.realismPromptSystem;
		if (!ps || typeof ps.firstShownKey !== 'function') return '';
		return ps.firstShownKey(this.extraTest);
	}

	public menuTab(dir: number): void
	{
		const ui = this.world.realismUI;
		if (ui && ui.state === 'paused' && ui.pauseMenu && typeof ui.pauseMenu.nextTab === 'function') { ui.pauseMenu.nextTab(dir); this.hideRing(); }
		else this.tapKey(dir < 0 ? 'KeyQ' : 'KeyE');
	}

	// ------------------------------------------------------------------ menus: keys first, then a focus ring

	public menuNav(dx: number, dy: number): void
	{
		this.stats.navs++;
		const code = dy < 0 ? 'ArrowUp' : (dy > 0 ? 'ArrowDown' : (dx < 0 ? 'ArrowLeft' : 'ArrowRight'));
		const cur = this.focusEl && this.visibleTarget(this.focusEl) ? this.focusEl : null;
		// a slider under the ring: left / right change its value
		if (cur && dx !== 0 && cur.tagName === 'INPUT' && cur.type === 'range') { this.stepRange(cur, dx); return; }
		if (!cur)
		{
			const used = this.key(code, true);
			this.key(code, false);
			if (used) { this.hideRing(); return; }
		}
		const n = this.collectFocusables();
		if (n === 0) { this.hideRing(); return; }
		let idx = -1;
		for (let i = 0; i < n; i++) if (this.els[i] === cur) idx = i;
		const next = pickNext(this.rects, n, idx, dx, dy);
		if (next >= 0) this.focusOn(this.els[next]);
	}

	public menuConfirm(): void
	{
		const cur = this.focusEl && this.visibleTarget(this.focusEl) ? this.focusEl : null;
		if (cur)
		{
			if (cur.tagName === 'INPUT' && (cur.type === 'checkbox' || cur.type === 'radio')) { cur.click(); return; }
			if (cur.tagName === 'SELECT') { this.cycleSelect(cur); return; }
			if (cur.tagName === 'INPUT' && cur.type === 'range') return;
			if (typeof cur.click === 'function') cur.click();
			// the click may have closed this menu: keep the ring only if the element is still there
			if (!this.visibleTarget(cur)) this.hideRing();
			return;
		}
		const used = this.key('Enter', true);
		this.key('Enter', false);
		if (used) return;
		const n = this.collectFocusables();
		if (n > 0) this.focusOn(this.els[pickNext(this.rects, n, -1, 0, 1)]);
	}

	public menuBack(): void
	{
		this.hideRing();
		const used = this.key('Escape', true);
		this.key('Escape', false);
		if (used) return;
		const n = this.collectFocusables();
		for (let i = 0; i < n; i++)
		{
			const t = String(this.els[i].textContent || this.els[i].getAttribute && this.els[i].getAttribute('aria-label') || '').trim().toLowerCase();
			if (t === 'back' || t === 'close' || t === 'cancel' || t === 'done' || t === '\u2715' || t === '\u00d7' || t === 'x' || t === 'resume') { this.els[i].click(); return; }
		}
	}

	private stepRange(el: any, dir: number): void
	{
		const step = parseFloat(el.step) || 1, lo = parseFloat(el.min), hi = parseFloat(el.max);
		let v = (parseFloat(el.value) || 0) + step * dir;
		if (isFinite(lo)) v = Math.max(lo, v);
		if (isFinite(hi)) v = Math.min(hi, v);
		el.value = String(v);
		try { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) { /* old browsers */ }
	}

	private cycleSelect(el: any): void
	{
		const n = el.options ? el.options.length : 0;
		if (n < 2) return;
		el.selectedIndex = (el.selectedIndex + 1) % n;
		try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) { /* old browsers */ }
	}

	private scroll(dy: number): void
	{
		if (dy === 0) return;
		let el: any = this.focusEl;
		while (el && el !== document.body)
		{
			if (el.scrollHeight > el.clientHeight + 4) { el.scrollTop += dy; return; }
			el = el.parentNode;
		}
	}

	/** The element is on screen and nothing covers its centre. */
	private visibleTarget(el: any): boolean
	{
		if (!el || !el.getBoundingClientRect || !el.isConnected && el.isConnected !== undefined) return false;
		if (el.disabled) return false;
		const r = el.getBoundingClientRect();
		if (r.width < 4 || r.height < 4) return false;
		const W = window.innerWidth || 0, H = window.innerHeight || 0;
		const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
		if (cx < 0 || cy < 0 || cx > W || cy > H) return false;
		const top: any = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(cx, cy) : el;
		if (!top) return false;
		if (top === el || (el.contains && el.contains(top)) || (top.contains && top.contains(el) && top.tagName === 'LABEL')) return true;
		return this.ring !== null && top === this.ring;
	}

	private collectFocusables(): number
	{
		if (typeof document === 'undefined' || !document.querySelectorAll) return 0;
		const all = document.querySelectorAll(FOCUS_SELECTOR);
		let n = 0;
		for (let i = 0; i < all.length && n < MAX_FOCUS; i++)
		{
			const el: any = all[i];
			if (this.touch.owns(el)) continue;
			if (!this.visibleTarget(el)) continue;
			// skip an element inside another candidate already taken (a span inside a button)
			let dup = false;
			for (let k = 0; k < n && !dup; k++) if (this.els[k].contains && this.els[k].contains(el)) dup = true;
			if (dup) continue;
			const r = el.getBoundingClientRect();
			if (n >= this.rects.length) this.rects.push({ left: 0, top: 0, width: 0, height: 0 });
			const o = this.rects[n];
			o.left = r.left; o.top = r.top; o.width = r.width; o.height = r.height;
			this.els[n] = el;
			n++;
		}
		this.els.length = n;
		return n;
	}

	private focusOn(el: any): void
	{
		if (!el) return;
		this.focusEl = el;
		try { if (typeof el.focus === 'function') el.focus({ preventScroll: true }); } catch (e) { /* old browsers */ }
		try { if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { /* ignore */ }
		const ring = this.ensureRing();
		if (!ring) return;
		const r = el.getBoundingClientRect();
		ring.style.display = 'block';
		ring.style.width = Math.round(r.width + 8) + 'px';
		ring.style.height = Math.round(r.height + 8) + 'px';
		ring.style.transform = 'translate(' + Math.round(r.left - 4) + 'px,' + Math.round(r.top - 4) + 'px)';
	}

	public hideRing(): void
	{
		this.focusEl = null;
		if (this.ring && this.ring.style.display !== 'none') this.ring.style.display = 'none';
	}

	private ensureRing(): HTMLElement
	{
		if (this.ring) return this.ring;
		try
		{
			const r = document.createElement('div');
			r.id = 'rr-pad-ring';
			r.style.cssText = 'position:fixed;left:0;top:0;z-index:100002;pointer-events:none;display:none;border:3px solid #ffd54a;border-radius:10px;' +
				'box-shadow:0 0 0 2px rgba(0,0,0,.55),0 0 18px rgba(255,213,74,.6);transition:transform .08s,width .08s,height .08s';
			document.body.appendChild(r);
			this.ring = r;
		}
		catch (e) { this.ring = null; }
		return this.ring;
	}

	// ------------------------------------------------------------------ touch side (RealismTouchControls.ts)

	public tapKey(code: string): void { this.key(code, true); this.key(code, false); }

	public touchKey(code: string, down: boolean): void
	{
		if (!code) return;
		if (down) { if (this.touchKeys[code]) return; this.touchKeys[code] = true; }
		else { if (!this.touchKeys[code]) return; delete this.touchKeys[code]; }
		this.key(code, down);
	}

	public touchStick(x: number, y: number, m: number, run: boolean): void { this.touchMove.set(this, x, y, m, run); }
	public touchStickRelease(): void { this.touchMove.release(this); }
	public touchLook(dx: number, dy: number): void { this.lookX += dx; this.lookY += dy; }
	public setTouchFire(on: boolean): void { this.touchFire = on; this.applyWeapons(); }
	public setTouchAim(on: boolean): void { this.touchAim = on; this.applyWeapons(); }

	/** Everything the touch UI holds is let go (mode change, layout change, menu opened). */
	public releaseTouch(): void
	{
		this.touchMove.release(this);
		for (const k in this.touchKeys) if (this.touchKeys.hasOwnProperty(k)) this.key(k, false);
		this.touchKeys = {};
		if (this.touchFire || this.touchAim) { this.touchFire = false; this.touchAim = false; this.applyWeapons(); }
		const t = this.tDrive; t[0] = t[1] = t[2] = 0;
		this.touch.releaseAll();
	}

	/** A tapped on-screen prompt (RealismPrompts row): presses its key. */
	public promptPress(key: string, down: boolean): void
	{
		const n = normKey(key);
		if (n === 'LMB') { this.setTouchFire(down); return; }
		if (n === 'RMB') { this.setTouchAim(down); return; }
		this.touchKey(codeForKey(key), down);
	}

	public openPause(): void
	{
		const ui = this.world.realismUI;
		if (ui && typeof ui.openPause === 'function' && ui.state === 'playing') ui.openPause();
		else this.tapKey('Escape');
	}

	// ------------------------------------------------------------------ prompts: controller buttons

	private glyph(k: string): string
	{
		if (this.mode !== 'gamepad') return '';
		const kind = this.promptKind();
		const veh = this.ctxCache === CTX_VEHICLE;
		let b = buttonForKey(k, veh, this.manualCache);
		if (b < 0)
		{
			const extra = this.extraKey();
			if (extra && normKey(extra) === normKey(k)) b = 15;   // D-pad right
		}
		return b >= 0 ? buttonName(kind, b) : '';
	}

	private promptKind(): string
	{
		const p = this.settings.gamepad.prompts;
		if (p === 'xbox') return PAD_XBOX;
		if (p === 'playstation') return PAD_PS;
		return this.padKind;
	}

	private refreshGlyphs(): void
	{
		const sig = this.mode + this.promptKind();
		if (sig === this.glyphKey) return;
		this.glyphKey = sig;
		const ps = this.world.realismPromptSystem;
		if (ps && typeof ps.refreshGlyphs === 'function') ps.refreshGlyphs();
	}

	// ------------------------------------------------------------------ vibration + toast

	public rumble(strong: number, weak: number, ms: number): void
	{
		if (!this.padConnected || !this.settings.gamepad.vibration || this.mode !== 'gamepad') return;
		try
		{
			const list = navigator.getGamepads ? navigator.getGamepads() : null;
			const pad: any = list && this.padIndex >= 0 ? list[this.padIndex] : null;
			if (!pad) return;
			const va = pad.vibrationActuator;
			const s = Math.max(0, Math.min(1, strong || 0)), w = Math.max(0, Math.min(1, weak || 0)), d = Math.max(10, Math.min(2000, ms || 100));
			if (va && typeof va.playEffect === 'function') va.playEffect('dual-rumble', { startDelay: 0, duration: d, strongMagnitude: s, weakMagnitude: w });
			else if (pad.hapticActuators && pad.hapticActuators[0] && typeof pad.hapticActuators[0].pulse === 'function') pad.hapticActuators[0].pulse(Math.max(s, w), d);
		}
		catch (e) { /* not supported */ }
	}

	/** Crash of the car the player drives (RealismDriveModel.reportImpact). */
	public rumbleImpact(car: any, speed: number): void
	{
		if (!car || car !== this.analogCarOrCurrent()) return;
		const s = Math.min(1, Math.max(0, (speed || 0) / 14));
		if (s > 0.08) this.rumble(s, Math.min(1, s * 1.3), 120 + s * 280);
	}

	/** An explosion at (x, y, z): stronger close to the camera. */
	public rumbleAt(x: number, y: number, z: number, radius: number): void
	{
		const cam = this.world.camera;
		if (!cam) return;
		const dx = cam.position.x - x, dy = cam.position.y - y, dz = cam.position.z - z;
		const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
		const s = 1 - d / Math.max(20, (radius || 6) * 6);
		if (s > 0.05) this.rumble(s, s, 350 + s * 400);
	}

	private analogCarOrCurrent(): any
	{
		const im = this.world.inputManager;
		const r: any = im ? im.inputReceiver : null;
		return r ? r.controlledObject : null;
	}

	public toast(text: string): void
	{
		try
		{
			if (typeof document === 'undefined' || !document.createElement) return;
			if (!this.toastEl)
			{
				const t = document.createElement('div');
				t.id = 'rr-pad-toast';
				t.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:100003;pointer-events:none;padding:8px 18px;border-radius:18px;' +
					'background:rgba(10,14,22,.85);color:#fff;font:600 14px system-ui,sans-serif;border:1px solid rgba(255,255,255,.2);transition:opacity .25s;opacity:0';
				document.body.appendChild(t);
				this.toastEl = t;
			}
			this.toastEl.textContent = text;
			this.toastEl.style.opacity = '1';
			if (this.toastTimer) clearTimeout(this.toastTimer);
			this.toastTimer = setTimeout(() => { if (this.toastEl) this.toastEl.style.opacity = '0'; }, 2200);
		}
		catch (e) { /* headless */ }
	}
}

/** Creates the input layer once (RealismUI constructor: before the title screen, so a controller works there). */
export function ensureRealismInput(world: any): RealismInput
{
	if (world.realismInput instanceof RealismInput) return world.realismInput;
	return new RealismInput(world);
}
