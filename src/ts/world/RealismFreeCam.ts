/*
 * RealismFreeCam.ts  [H]
 * ----------------------
 * Shift+C free camera (spectator / photo camera) on top of Sketchbook's CameraOperator.
 *
 * Why the old Shift+C was broken in Realism (root causes):
 *  - The toggle lived in Character / Vehicle / CameraOperator.handleKeyboardEvent, i.e. after every Realism
 *    window / document key listener. On the way OUT, InputManager handed control back to the character first,
 *    so the same Shift+C reached RealismLawEnforcement's C handler (no Shift check) and an officer drew / used
 *    handcuffs; a "C" prompt of RealismIllegalCore could fire too.
 *  - While flying, Realism listeners that find the player through cameraOperator.characterCaller kept acting
 *    on the frozen player: Tab / 1-9 / R (weapon wheel, equip, reload), E (escort, interactions), F, G ...
 *  - The mouse wheel went to world.scrollTheTimeScale(): scrolling in free camera slowed or sped up the whole
 *    game (physics, NPCs, traffic) instead of the camera.
 *  - A car you left was not braked (rolled away), RealismUI moves World.updateControls() into the Controls
 *    page so nothing on the HUD said you were in free camera, and leaving kept the flying angles so the
 *    normal camera came back from a random side.
 *
 * Now (all in this file, no edits to the Sketchbook classes):
 *  - one window capture keydown listener (registered before the other Realism listeners) owns Shift+C:
 *    it toggles and stops the event, so nothing else ever sees it;
 *  - while active: W A S D, Q / E (down / up), Space (up), Shift (fast) are routed straight to the
 *    CameraOperator and stopped; gameplay keys (letters, digits, Tab) are swallowed so nothing reaches the
 *    frozen player; menu keys (Esc, P, M, F1-F12, Enter, arrows, ...) pass through as usual;
 *  - mouse look stays on Sketchbook's path (InputManager -> CameraOperator.move);
 *  - the wheel changes the fly speed (x0.25 .. x10), saved in localStorage;
 *  - on foot and in a vehicle: the character (and car) get resetControls(), a car gets its handbrake
 *    (actions.brake) until you come back; physics keep running;
 *  - Shift+C again (or the player being removed / respawned / taking control elsewhere) returns to the
 *    normal camera with the angles it had before;
 *  - a small "Free camera" hint is shown on the HUD;
 *  - world.realismUIBlocking / realismPaused: the listener does nothing while a UI owner is open, and the
 *    camera's held keys are released when one opens.
 *
 * Shared flags (others may read them):
 *   (world as any).realismFreeCam         this controller ({ active, toggle(), enter(), exit(), speedMul })
 *   (world as any).realismFreeCamActive   boolean
 *
 * Config (realism-config.js):  camera: { freeCam: { enabled, speed, minSpeed, maxSpeed, wheelStep,
 *                                         vehicleBrake, hint, passKeys } }
 * localStorage 'realism.freecam.v1' = { "speedMul": number }
 */

import { IUpdatable } from '../interfaces/IUpdatable';

export const FREECAM_LS_KEY = 'realism.freecam.v1';

export interface FreeCamSettings
{
	enabled: boolean;
	speed: number;        // CameraOperator.movementSpeed at x1 (0.06 = Sketchbook default, ~3.6 m/s, Shift x10)
	minSpeed: number;     // wheel multiplier limits
	maxSpeed: number;
	wheelStep: number;    // multiplier per wheel notch
	vehicleBrake: boolean;
	hint: boolean;
	passKeys: string[];   // KeyboardEvent.code values that still reach the game / menus while flying
}

export const FREECAM_DEFAULTS: FreeCamSettings = {
	enabled: true,
	speed: 0.06,
	minSpeed: 0.25,
	maxSpeed: 10,
	wheelStep: 1.25,
	vehicleBrake: true,
	hint: true,
	passKeys: ['Escape', 'KeyP', 'KeyM', 'Enter', 'NumpadEnter', 'Backquote', 'Slash', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'],
};

/** Keys the free camera uses (sent straight to the CameraOperator). */
export const FREECAM_KEYS: { [code: string]: string } = {
	KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right',
	KeyE: 'up', Space: 'up', KeyQ: 'down',
	ShiftLeft: 'fast', ShiftRight: 'fast',
};

function isTyping(e: any): boolean
{
	const t = e && e.target;
	return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
}

/** Gameplay key that must not reach the frozen player while flying (letters, digits, Tab, ...). */
export function freeCamSwallows(code: string, passKeys: string[]): boolean
{
	if (!code || passKeys.indexOf(code) >= 0) return false;
	if (/^F([1-9]|1[0-2])$/.test(code)) return false;
	return /^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code) || /^Numpad[0-9]$/.test(code) || code === 'Tab' ||
		code === 'ControlLeft' || code === 'ControlRight' || code === 'AltLeft' || code === 'AltRight' || code === 'CapsLock';
}

export class FreeCamController implements IUpdatable
{
	public updateOrder: number = 3.2;   // after InputManager (3), before weapons (3.5) / CameraOperator (4)
	public world: any;
	public settings: FreeCamSettings;
	public active: boolean = false;
	public speedMul: number = 1;
	public stats = { enters: 0, exits: 0, swallowed: 0, routed: 0 };

	private caller: any = null;          // the character that was played
	private vehicle: any = null;         // the vehicle it controlled (braked while flying)
	private receiver: any = null;        // the input receiver to give control back to
	private braked: boolean = false;
	private savedTheta: number = 0;
	private savedPhi: number = 0;
	private baseSpeed: number = 0.06;
	private wasBlocking: boolean = false;
	private hintEl: any = null;
	private handlers: { target: any, type: string, fn: any, opt: any }[] = [];

	constructor(world: any, settings?: Partial<FreeCamSettings>)
	{
		this.world = world;
		const s: any = {};
		for (const k in FREECAM_DEFAULTS) if (FREECAM_DEFAULTS.hasOwnProperty(k)) s[k] = (FREECAM_DEFAULTS as any)[k];
		if (settings && typeof settings === 'object') for (const k in settings) if (settings.hasOwnProperty(k) && (settings as any)[k] !== undefined) s[k] = (settings as any)[k];
		this.settings = s;
		this.speedMul = this.loadSpeed();
		world.realismFreeCam = this;
		world.realismFreeCamActive = false;
		const co = world.cameraOperator;
		if (co)
		{
			this.baseSpeed = Number(this.settings.speed) > 0 ? Number(this.settings.speed) : (co.movementSpeed || 0.06);
			// Space = up, right Shift = fast too (the bindings are only read in free camera mode)
			const acts = co.actions || {};
			if (acts.up && acts.up.eventCodes.indexOf('Space') < 0) acts.up.eventCodes.push('Space');
			if (acts.fast && acts.fast.eventCodes.indexOf('ShiftRight') < 0) acts.fast.eventCodes.push('ShiftRight');
		}
		this.bind();
	}

	// ------------------------------------------------------------------ input

	private on(target: any, type: string, fn: any, opt: any): void
	{
		if (!target || !target.addEventListener) return;
		target.addEventListener(type, fn, opt);
		this.handlers.push({ target: target, type: type, fn: fn, opt: opt });
	}

	private bind(): void
	{
		if (typeof window === 'undefined') return;
		this.on(window, 'keydown', (e: KeyboardEvent) => this.onKeyDown(e), true);
		this.on(window, 'wheel', (e: WheelEvent) => this.onWheel(e), { capture: true, passive: true });
	}

	public dispose(): void
	{
		if (this.active) this.exit();
		for (const h of this.handlers) { try { h.target.removeEventListener(h.type, h.fn, h.opt); } catch (e) { /* ignore */ } }
		this.handlers = [];
		if (this.hintEl && this.hintEl.parentNode) this.hintEl.parentNode.removeChild(this.hintEl);
	}

	private blocked(): boolean
	{
		const w = this.world;
		return w.realismUIBlocking === true || w.realismPaused === true;
	}

	/** Window capture keydown (public for tests). Returns true when the event was consumed. */
	public onKeyDown(e: any): boolean
	{
		if (!this.settings.enabled || isTyping(e) || this.blocked()) return false;
		const code: string = e.code;
		const stop = () => { try { if (e.preventDefault) e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); else if (e.stopPropagation) e.stopPropagation(); } catch (x) { /* ignore */ } };
		if (code === 'KeyC' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey)
		{
			stop();
			if (!e.repeat) this.toggle();
			return true;
		}
		if (!this.active) return false;
		const co = this.world.cameraOperator;
		if (!co || this.world.inputManager.inputReceiver !== co) { this.cleanup(); return false; }
		if (FREECAM_KEYS[code] !== undefined)
		{
			stop();
			this.stats.routed++;
			co.handleKeyboardEvent(e, code, true);   // keyup goes the normal way (InputManager -> CameraOperator)
			return true;
		}
		if (freeCamSwallows(code, this.settings.passKeys || []))
		{
			stop();
			this.stats.swallowed++;
			return true;
		}
		return false;
	}

	/** Window capture wheel (public for tests): fly speed instead of Sketchbook's time scale. */
	public onWheel(e: any): boolean
	{
		if (!this.active || this.blocked()) return false;
		try { if (e.stopImmediatePropagation) e.stopImmediatePropagation(); else if (e.stopPropagation) e.stopPropagation(); } catch (x) { /* ignore */ }
		const dy = Number(e.deltaY) || 0;
		if (dy === 0) return true;
		const step = Number(this.settings.wheelStep) > 1 ? Number(this.settings.wheelStep) : 1.25;
		this.setSpeedMul(this.speedMul * (dy < 0 ? step : 1 / step));
		return true;
	}

	public setSpeedMul(v: number): void
	{
		const lo = Number(this.settings.minSpeed) > 0 ? Number(this.settings.minSpeed) : 0.25;
		const hi = Number(this.settings.maxSpeed) > lo ? Number(this.settings.maxSpeed) : 10;
		this.speedMul = Math.max(lo, Math.min(hi, v));
		if (Math.abs(this.speedMul - 1) < 0.02) this.speedMul = 1;
		if (this.active && this.world.cameraOperator) this.world.cameraOperator.movementSpeed = this.baseSpeed * this.speedMul;
		this.saveSpeed();
		this.renderHint();
	}

	// ------------------------------------------------------------------ toggle

	public toggle(): void
	{
		if (this.active) { this.exit(); return; }
		const w = this.world, im = w.inputManager, co = w.cameraOperator;
		if (!im || !co) return;
		const r: any = im.inputReceiver;
		if (r === co)
		{
			// in Sketchbook's own free camera (e.g. the multiplayer death camera): go back if there is a caller
			if (co.characterCaller && this.alive(co.characterCaller)) { const c = co.characterCaller; co.characterCaller = undefined; im.setInputReceiver(c); }
			return;
		}
		let caller: any = null, veh: any = null;
		if (r && r.characterCapsule !== undefined) { caller = r; veh = r.controlledObject !== undefined ? r.controlledObject : null; }
		else if (r && r.controllingCharacter) { caller = r.controllingCharacter; veh = r; }
		if (!caller) return;
		this.enter(caller, veh, r);
	}

	public enter(caller: any, veh: any, receiver: any): void
	{
		const w = this.world, im = w.inputManager, co = w.cameraOperator;
		if (this.active || !im || !co || !caller) return;
		try { if (typeof caller.resetControls === 'function') caller.resetControls(); } catch (e) { /* ignore */ }
		this.braked = false;
		if (veh)
		{
			try { if (typeof veh.resetControls === 'function') veh.resetControls(); } catch (e) { /* ignore */ }
			if (this.settings.vehicleBrake && veh.actions && veh.actions.brake && typeof veh.triggerAction === 'function')
			{
				try { veh.triggerAction('brake', true); this.braked = true; } catch (e) { /* ignore */ }
			}
		}
		this.caller = caller;
		this.vehicle = veh;
		this.receiver = receiver || caller;
		this.savedTheta = co.theta;
		this.savedPhi = co.phi;
		this.releaseCamKeys();
		// a first person vehicle view hides the driver: show the player while flying (the vehicle view re-applies it on return)
		try { if (caller.modelContainer && caller.modelContainer.visible === false) caller.modelContainer.visible = true; } catch (e) { /* ignore */ }
		co.characterCaller = caller;   // other Realism code reads this to find the player while flying
		co.movementSpeed = this.baseSpeed * this.speedMul;
		this.active = true;
		w.realismFreeCamActive = true;
		im.setInputReceiver(co);       // CameraOperator.inputReceiverInit: starts at the current camera position
		this.stats.enters++;
		this.renderHint();
	}

	/** Back to the normal camera. */
	public exit(): void
	{
		if (!this.active) return;
		const w = this.world, im = w.inputManager, co = w.cameraOperator;
		const back = this.receiver;
		const ok = back && this.alive(this.caller);
		this.cleanup();
		if (ok && im && co && im.inputReceiver === co)
		{
			co.theta = this.savedTheta;
			co.phi = this.savedPhi;
			im.setInputReceiver(back);
		}
		this.stats.exits++;
	}

	/** Restores every piece of state without touching the input receiver. */
	private cleanup(): void
	{
		if (!this.active) return;
		const w = this.world, co = w.cameraOperator;
		if (this.braked && this.vehicle)
		{
			try { this.vehicle.triggerAction('brake', false); } catch (e) { /* ignore */ }
		}
		this.braked = false;
		this.releaseCamKeys();
		if (co)
		{
			co.movementSpeed = this.baseSpeed;
			if (co.characterCaller === this.caller) co.characterCaller = undefined;
		}
		this.active = false;
		w.realismFreeCamActive = false;
		this.caller = null; this.vehicle = null;
		this.renderHint();
	}

	private alive(ch: any): boolean
	{
		const list: any[] = this.world.characters || [];
		return !!ch && list.indexOf(ch) >= 0;
	}

	private releaseCamKeys(): void
	{
		const co = this.world.cameraOperator;
		if (!co || !co.actions) return;
		for (const k in co.actions) if (co.actions.hasOwnProperty(k)) co.actions[k].isPressed = false;
		co.upVelocity = 0; co.forwardVelocity = 0; co.rightVelocity = 0;
	}

	// ------------------------------------------------------------------ per frame

	public update(timeStep: number, unscaledTimeStep: number): void
	{
		if (!this.active) { this.wasBlocking = false; return; }
		const w = this.world, im = w.inputManager, co = w.cameraOperator;
		// someone else took control (respawn, scenario relaunch, multiplayer, vehicle code): just let go
		if (!im || !co || im.inputReceiver !== co) { this.cleanup(); return; }
		if (co.characterCaller !== this.caller) co.characterCaller = this.caller;
		const blocking = this.blocked();
		if (blocking && !this.wasBlocking) this.releaseCamKeys();
		if (blocking !== this.wasBlocking) { this.wasBlocking = blocking; this.renderHint(); }
		if (this.braked && this.vehicle && this.vehicle.actions && this.vehicle.actions.brake && !this.vehicle.actions.brake.isPressed)
		{
			try { this.vehicle.triggerAction('brake', true); } catch (e) { /* ignore */ }
		}
	}

	// ------------------------------------------------------------------ HUD hint

	public hintText(): string
	{
		return 'Free camera \u00b7 WASD move \u00b7 Q/E down/up \u00b7 Shift fast \u00b7 Wheel speed x' +
			(this.speedMul >= 10 ? this.speedMul.toFixed(0) : this.speedMul.toFixed(this.speedMul < 1 ? 2 : 1)) + ' \u00b7 Shift+C exit';
	}

	private renderHint(): void
	{
		if (!this.settings.hint || typeof document === 'undefined' || !document.createElement) return;
		const show = this.active && !this.blocked();
		if (!this.hintEl)
		{
			if (!show) return;
			const el = document.createElement('div');
			el.id = 'rr-freecam-hint';
			el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:60;pointer-events:none;' +
				'padding:5px 12px;border-radius:12px;background:rgba(10,14,22,0.62);color:#e8eef8;font:12px/1.35 system-ui,sans-serif;' +
				'letter-spacing:0.2px;white-space:nowrap;text-shadow:0 1px 2px rgba(0,0,0,0.6)';
			if (document.body) document.body.appendChild(el);
			this.hintEl = el;
		}
		this.hintEl.style.display = show ? '' : 'none';
		if (show) this.hintEl.textContent = this.hintText();
	}

	// ------------------------------------------------------------------ storage

	private loadSpeed(): number
	{
		try
		{
			const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FREECAM_LS_KEY) : null;
			const v = raw ? Number(JSON.parse(raw).speedMul) : 1;
			return v > 0 && isFinite(v) ? v : 1;
		}
		catch (e) { return 1; }
	}

	private saveSpeed(): void
	{
		try { if (typeof localStorage !== 'undefined') localStorage.setItem(FREECAM_LS_KEY, JSON.stringify({ speedMul: Math.round(this.speedMul * 1000) / 1000 })); }
		catch (e) { /* private mode */ }
	}
}
