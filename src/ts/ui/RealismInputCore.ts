/*
 * RealismInputCore.ts
 * -------------------
 * [AF] Touch + gamepad input: the parts with no DOM, so they run headless in the tests.
 *
 *  - settings: realism-config.js `controls` (+ localStorage 'realism.controls.v1', the Settings menu) with defaults
 *  - device detection (touch / phone), controller kind from the Gamepad id (Xbox / PlayStation / generic)
 *  - stick math (radial dead zone with rescale, trigger dead zone, floating joystick)
 *  - MoveKeys: analog stick -> the W/A/S/D/Shift keys Sketchbook's character understands (only changes are sent)
 *  - GamepadMapper: one poll per frame of a Gamepad-like object -> actions on an InputSink (foot / vehicle / menu /
 *    weapon wheel), edge detection in fixed arrays, nothing allocated per frame
 *  - button glyphs for the on-screen prompts (Xbox letters, PlayStation symbols)
 *  - pickNext: spatial "which button is next in this direction" for the generic menu focus navigator
 *
 * The DOM side (events, the touch overlay, the focus ring, toasts, vibration) is RealismInput.ts / RealismTouchControls.ts.
 */

// ---------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------

export interface GamepadSettings
{
	enabled: boolean;
	deadZone: number;          // left / right stick, radial, 0..0.6
	triggerDeadZone: number;   // LT / RT, 0..0.5
	lookSensitivity: number;   // right stick camera speed multiplier
	invertY: boolean;
	vibration: boolean;
	runThreshold: number;      // left stick tilt that runs (0..1)
	prompts: string;           // 'auto' | 'xbox' | 'playstation'
}

export interface ControlsSettings
{
	touch: string;             // 'auto' | 'on' | 'off'
	buttonSize: number;        // 0.7..1.6
	opacity: number;           // 0.15..1
	lookSensitivity: number;   // touch drag camera speed multiplier
	leftHanded: boolean;       // buttons left, stick right
	deadZone: number;          // touch stick dead zone 0..0.5
	runThreshold: number;      // touch stick push that runs
	steering: string;          // 'stick' | 'buttons' (left / right arrows)
	rotateHint: boolean;       // "rotate your phone" in portrait
	gamepad: GamepadSettings;
}

export const CONTROLS_DEFAULTS: ControlsSettings = {
	touch: 'auto', buttonSize: 1, opacity: 0.6, lookSensitivity: 1, leftHanded: false, deadZone: 0.15, runThreshold: 0.85,
	steering: 'stick', rotateHint: true,
	gamepad: { enabled: true, deadZone: 0.18, triggerDeadZone: 0.08, lookSensitivity: 1, invertY: false, vibration: true, runThreshold: 0.9, prompts: 'auto' },
};

export const CONTROLS_STORE_KEY = 'realism.controls.v1';

function num(v: any, def: number, lo: number, hi: number): number
{
	const n = typeof v === 'number' ? v : parseFloat(v);
	if (!isFinite(n)) return def;
	return n < lo ? lo : (n > hi ? hi : n);
}
function bool(v: any, def: boolean): boolean { return typeof v === 'boolean' ? v : def; }
function pick(v: any, list: string[], def: string): string { return typeof v === 'string' && list.indexOf(v) >= 0 ? v : def; }

/** Merges config (realism-config.js `controls`) and saved (localStorage) over the defaults, clamped. */
export function resolveControls(cfg: any, saved: any): ControlsSettings
{
	const c = cfg && typeof cfg === 'object' ? cfg : {};
	const s = saved && typeof saved === 'object' ? saved : {};
	const D = CONTROLS_DEFAULTS, DG = D.gamepad;
	const g0 = c.gamepad && typeof c.gamepad === 'object' ? c.gamepad : {};
	const g1 = s.gamepad && typeof s.gamepad === 'object' ? s.gamepad : {};
	const v = (k: string): any => (s[k] !== undefined ? s[k] : c[k]);
	const gv = (k: string): any => (g1[k] !== undefined ? g1[k] : g0[k]);
	return {
		touch: pick(v('touch'), ['auto', 'on', 'off'], D.touch),
		buttonSize: num(v('buttonSize'), D.buttonSize, 0.7, 1.6),
		opacity: num(v('opacity'), D.opacity, 0.15, 1),
		lookSensitivity: num(v('lookSensitivity'), D.lookSensitivity, 0.1, 4),
		leftHanded: bool(v('leftHanded'), D.leftHanded),
		deadZone: num(v('deadZone'), D.deadZone, 0, 0.5),
		runThreshold: num(v('runThreshold'), D.runThreshold, 0.3, 1),
		steering: pick(v('steering'), ['stick', 'buttons'], D.steering),
		rotateHint: bool(v('rotateHint'), D.rotateHint),
		gamepad: {
			enabled: bool(gv('enabled'), DG.enabled),
			deadZone: num(gv('deadZone'), DG.deadZone, 0, 0.6),
			triggerDeadZone: num(gv('triggerDeadZone'), DG.triggerDeadZone, 0, 0.5),
			lookSensitivity: num(gv('lookSensitivity'), DG.lookSensitivity, 0.1, 4),
			invertY: bool(gv('invertY'), DG.invertY),
			vibration: bool(gv('vibration'), DG.vibration),
			runThreshold: num(gv('runThreshold'), DG.runThreshold, 0.3, 1),
			prompts: pick(gv('prompts'), ['auto', 'xbox', 'playstation'], DG.prompts),
		},
	};
}

// ---------------------------------------------------------------------------
// device detection
// ---------------------------------------------------------------------------

export interface DeviceEnv { ua: string; maxTouchPoints: number; coarse: boolean; hoverNone: boolean; }

/** A phone / tablet (UA or iPadOS desktop UA with touch). */
export function isMobileEnv(e: DeviceEnv): boolean
{
	const ua = (e.ua || '').toLowerCase();
	if (/android|iphone|ipad|ipod|mobile|silk|kindle|playbook|bb10|opera mini|iemobile/.test(ua)) return true;
	if (/macintosh/.test(ua) && e.maxTouchPoints > 1) return true;   // iPadOS asks for the desktop site
	return false;
}

/** Touch UI wanted at start: a mobile device, or the primary pointer is a finger (coarse, no hover). */
export function isTouchEnv(e: DeviceEnv): boolean
{
	if (isMobileEnv(e)) return true;
	return e.coarse && e.hoverNone && e.maxTouchPoints > 0;
}

export function readDeviceEnv(): DeviceEnv
{
	const out: DeviceEnv = { ua: '', maxTouchPoints: 0, coarse: false, hoverNone: false };
	try
	{
		const nav: any = typeof navigator !== 'undefined' ? navigator : null;
		if (nav) { out.ua = String(nav.userAgent || ''); out.maxTouchPoints = Number(nav.maxTouchPoints || nav.msMaxTouchPoints || 0); }
		const w: any = typeof window !== 'undefined' ? window : null;
		if (w && typeof w.matchMedia === 'function')
		{
			out.coarse = !!w.matchMedia('(pointer: coarse)').matches;
			out.hoverNone = !!w.matchMedia('(hover: none)').matches;
		}
		if (!out.maxTouchPoints && w && 'ontouchstart' in w) out.maxTouchPoints = 1;
	}
	catch (e) { /* headless */ }
	return out;
}

// ---------------------------------------------------------------------------
// controller kind + glyphs
// ---------------------------------------------------------------------------

export const PAD_XBOX = 'xbox', PAD_PS = 'playstation', PAD_GENERIC = 'generic';

export function padKind(id: string): string
{
	const s = (id || '').toLowerCase();
	if (/045e|xbox|xinput|microsoft/.test(s)) return PAD_XBOX;   // first: "Xbox Wireless Controller"
	if (/054c|playstation|dualshock|dualsense|ps3|ps4|ps5|sony|wireless controller/.test(s)) return PAD_PS;
	return PAD_GENERIC;
}

// standard mapping button indices
export const B_A = 0, B_B = 1, B_X = 2, B_Y = 3, B_LB = 4, B_RB = 5, B_LT = 6, B_RT = 7, B_BACK = 8, B_START = 9,
	B_LS = 10, B_RS = 11, B_UP = 12, B_DOWN = 13, B_LEFT = 14, B_RIGHT = 15, B_HOME = 16;
export const NUM_BUTTONS = 17;

const XBOX_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', '\u2191', '\u2193', '\u2190', '\u2192', 'Xbox'];
const PS_NAMES = ['\u2715', '\u25CB', '\u25A1', '\u25B3', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', '\u2191', '\u2193', '\u2190', '\u2192', 'PS'];

export function buttonName(kind: string, b: number): string
{
	const t = kind === PAD_PS ? PS_NAMES : XBOX_NAMES;
	return b >= 0 && b < t.length ? t[b] : '';
}

/** Normalised prompt key ('E', 'KeyE', 'e' -> 'E'; 'Space'; 'LMB' ...) without allocating for the common forms. */
export function normKey(k: string): string
{
	if (!k) return '';
	if (k.length === 1) return k >= 'a' && k <= 'z' ? k.toUpperCase() : k;
	if (k.length === 4 && k.charAt(0) === 'K' && k.charAt(1) === 'e' && k.charAt(2) === 'y') return k.charAt(3);
	const l = k.toLowerCase();
	if (l === 'mouse0' || l === 'lmb') return 'LMB';
	if (l === 'mouse2' || l === 'rmb') return 'RMB';
	if (l === 'space' || l === ' ') return 'Space';
	if (l === 'esc' || l === 'escape') return 'Esc';
	if (l === 'enter' || l === 'numpadenter') return 'Enter';
	if (l === 'shift' || l === 'shiftleft' || l === 'shiftright') return 'Shift';
	if (l === 'tab') return 'Tab';
	if (/^digit[0-9]$/.test(l)) return l.charAt(5);
	return k;
}

/** Keyboard code a prompt key stands for ('E' -> 'KeyE', 'Space' -> 'Space', '1' -> 'Digit1'); '' for mouse buttons. */
export function codeForKey(k: string): string
{
	const n = normKey(k);
	if (!n || n === 'LMB' || n === 'RMB') return '';
	if (n.length === 1)
	{
		if (n >= 'A' && n <= 'Z') return 'Key' + n;
		if (n >= '0' && n <= '9') return 'Digit' + n;
		return '';
	}
	if (n === 'Esc') return 'Escape';
	if (n === 'Shift') return 'ShiftLeft';
	return n;
}

/** Which gamepad button sends a prompt key (-1: none). Mirrors GamepadMapper's layout. */
export function buttonForKey(key: string, inVehicle: boolean, manualGearbox: boolean): number
{
	const n = normKey(key);
	if (inVehicle)
	{
		switch (n)
		{
			case 'Space': return B_A;
			case 'F': return B_Y;
			case 'E': return manualGearbox ? B_RB : B_X;
			case 'Q': return manualGearbox ? B_LB : -1;
			case 'W': return B_RT;
			case 'S': return B_LT;
			case 'V': return B_RS;
			case 'R': return B_B;
			case 'M': return B_BACK;
			case 'P': return B_UP;
			case 'X': return B_LEFT;
			case 'Esc': return B_START;
			case 'Enter': return B_A;
		}
		return -1;
	}
	switch (n)
	{
		case 'Space': case 'Enter': return B_A;
		case 'E': return B_X;
		case 'F': return B_Y;
		case 'R': return B_B;
		case 'LMB': return B_RT;
		case 'RMB': return B_LT;
		case 'Tab': return B_LEFT;
		case 'P': return B_UP;
		case 'O': return B_DOWN;
		case 'M': return B_BACK;
		case 'V': return B_RS;
		case 'Shift': return B_LS;
		case 'Esc': return B_START;
		case 'G': return B_RIGHT;
	}
	return -1;
}

// ---------------------------------------------------------------------------
// stick math
// ---------------------------------------------------------------------------

export interface Vec2 { x: number; y: number; m: number; }

/** Radial dead zone, rescaled so the output starts at 0 at the edge of the dead zone; m = magnitude 0..1. */
export function deadZone2(x: number, y: number, dz: number, out: Vec2): Vec2
{
	let m = Math.sqrt(x * x + y * y);
	if (m <= dz || m === 0) { out.x = 0; out.y = 0; out.m = 0; return out; }
	const mc = m > 1 ? 1 : m;
	const s = (mc - dz) / (1 - dz);
	out.x = x / m * s; out.y = y / m * s; out.m = s;
	return out;
}

export function deadZone1(v: number, dz: number): number
{
	const a = v < 0 ? -v : v;
	if (a <= dz) return 0;
	const s = ((a > 1 ? 1 : a) - dz) / (1 - dz);
	return v < 0 ? -s : s;
}

/** Floating touch joystick: finger offset (px) from where it landed -> stick value; knob offset clamped to radius. */
export function joystick(dx: number, dy: number, radius: number, dz: number, out: Vec2): Vec2
{
	const r = radius > 1 ? radius : 1;
	return deadZone2(dx / r, dy / r, dz, out);
}

// ---------------------------------------------------------------------------
// sink: where the mapped input goes (RealismInput implements it with DOM events / game APIs)
// ---------------------------------------------------------------------------

export const CTX_FOOT = 0, CTX_VEHICLE = 1, CTX_MENU = 2, CTX_WHEEL = 3;

export interface InputSink
{
	/** CTX_* for the moment. */
	context(): number;
	/** Key down / up as the keyboard would send it. Returns true when something used it (preventDefault). */
	key(code: string, down: boolean): boolean;
	/** Camera look in mouse pixels. */
	look(dx: number, dy: number): void;
	/** Analog driving (0..1, 0..1, -1 left .. 1 right); all 0 = no analog override. */
	drive(throttle: number, brake: number, steer: number): void;
	fire(down: boolean): void;
	aim(down: boolean): void;
	weapon(dir: number): void;
	wheelPoint(x: number, y: number): void;
	/** Closes the weapon wheel: cancel keeps the weapon; onlyIfHover leaves it open when nothing is highlighted. */
	wheelPick(cancel: boolean, onlyIfHover: boolean): void;
	menuNav(dx: number, dy: number): void;
	menuConfirm(): void;
	menuBack(): void;
	/** Pause menu tabs (LB / RB). */
	menuTab(dir: number): void;
	manualGearbox(): boolean;
	/** A prompt key on screen with no gamepad button of its own ('' when none): D-pad right sends it. */
	extraKey(): string;
}

// ---------------------------------------------------------------------------
// MoveKeys: analog -> W / A / S / D (+ Shift to run), only changes sent
// ---------------------------------------------------------------------------

const MOVE_CODES = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft'];
const DIAG = 0.3827;   // sin 22.5 deg: 8 directions

export class MoveKeys
{
	public held = [false, false, false, false, false];
	private want = [false, false, false, false, false];
	public sent = 0;

	/** x right, y down (screen / stick convention), m = magnitude 0..1. */
	public set(sink: InputSink, x: number, y: number, m: number, run: boolean): void
	{
		const w = this.want;
		w[0] = w[1] = w[2] = w[3] = w[4] = false;
		if (m > 0)
		{
			const nx = x / m, ny = y / m;
			w[0] = ny < -DIAG; w[2] = ny > DIAG; w[1] = nx < -DIAG; w[3] = nx > DIAG;
			w[4] = run;
		}
		this.apply(sink);
	}

	public release(sink: InputSink): void
	{
		const w = this.want;
		w[0] = w[1] = w[2] = w[3] = w[4] = false;
		this.apply(sink);
	}

	/** Forget what is held without sending (the game already released everything). */
	public forget(): void { const h = this.held; h[0] = h[1] = h[2] = h[3] = h[4] = false; }

	private apply(sink: InputSink): void
	{
		const w = this.want, h = this.held;
		// releases first, then presses (Shift last so the run starts with the walk)
		for (let i = 0; i < 5; i++) if (h[i] && !w[i]) { h[i] = false; this.sent++; sink.key(MOVE_CODES[i], false); }
		for (let i = 0; i < 5; i++) if (!h[i] && w[i]) { h[i] = true; this.sent++; sink.key(MOVE_CODES[i], true); }
	}
}

// ---------------------------------------------------------------------------
// GamepadMapper
// ---------------------------------------------------------------------------

/** Buttons that are sent as a held key (down on press, up on release), per context; '' = handled specially. */
const FOOT_KEYS = ['Space', 'KeyR', 'KeyE', 'KeyF', '', '', '', '', 'KeyM', 'Escape', '', 'KeyV', 'KeyP', 'KeyO', 'Tab', '', 'Escape'];
const CAR_KEYS = ['Space', 'KeyR', '', 'KeyF', '', '', '', '', 'KeyM', 'Escape', 'KeyV', 'KeyV', 'KeyP', '', 'KeyX', '', 'Escape'];

export interface PadLike
{
	id?: string;
	mapping?: string;
	connected?: boolean;
	buttons: ArrayLike<any>;
	axes: ArrayLike<number>;
}

export class GamepadMapper
{
	public settings: GamepadSettings;
	public kind: string = PAD_GENERIC;
	/** true while the controller was the last thing used (prompts show its buttons). */
	public active = false;
	public lastActivity = 0;
	public stats = { polls: 0, keys: 0 };

	// state (fixed size, reused)
	private val = new Float32Array(NUM_BUTTONS);      // 0..1 this poll
	private down = new Uint8Array(NUM_BUTTONS);       // pressed this poll
	private prev = new Uint8Array(NUM_BUTTONS);       // pressed last poll
	private block = new Uint8Array(NUM_BUTTONS);      // held across a context change: ignored until released
	private sentCode: string[] = [];                  // key code sent down per button ('' none)
	private ax = [0, 0, 0, 0];                        // LX LY RX RY raw
	private ls: Vec2 = { x: 0, y: 0, m: 0 };
	private rs: Vec2 = { x: 0, y: 0, m: 0 };
	private move = new MoveKeys();
	private ctx = -1;
	private sprintToggle = false;
	private firing = false; private aiming = false;
	private driving = false;
	private navT = 0; private navDir = -1;
	private extraSent = '';
	private carKeys = [false, false, false, false];   // W S A D sent while driving (keyboard fallback path)
	private time = 0;

	constructor(settings: GamepadSettings)
	{
		this.settings = settings;
		for (let i = 0; i < NUM_BUTTONS; i++) this.sentCode.push('');
	}

	/** Reads one pad into val / down / axes (standard mapping, or a best-effort fallback). */
	public read(p: PadLike): void
	{
		const b = p.buttons, a = p.axes, val = this.val, down = this.down, tdz = this.settings.triggerDeadZone;
		const standard = p.mapping === 'standard';
		for (let i = 0; i < NUM_BUTTONS; i++)
		{
			const bi: any = i < b.length ? b[i] : null;
			let v = 0;
			if (bi !== null && bi !== undefined) v = typeof bi === 'number' ? bi : (bi.pressed ? (bi.value > 0 ? bi.value : 1) : (bi.value || 0));
			val[i] = v;
		}
		this.ax[0] = a.length > 0 ? a[0] : 0;
		this.ax[1] = a.length > 1 ? a[1] : 0;
		this.ax[2] = a.length > 2 ? a[2] : 0;
		this.ax[3] = a.length > 3 ? a[3] : 0;
		if (!standard)
		{
			// common HID layouts: right stick on axes 2/5 or 3/4 when there are 6+ axes, triggers on the others
			if (a.length >= 6)
			{
				const zRest = a[2] < -0.9 || a[5] < -0.9;   // triggers rest at -1 on 2 / 5
				if (zRest) { this.ax[2] = a[3]; this.ax[3] = a[4]; if (val[B_LT] === 0) val[B_LT] = (a[2] + 1) / 2; if (val[B_RT] === 0) val[B_RT] = (a[5] + 1) / 2; }
			}
			// D-pad as axes 6/7, or a hat switch on axis 9
			if (b.length < 16)
			{
				if (a.length >= 8) { val[B_LEFT] = a[6] < -0.5 ? 1 : 0; val[B_RIGHT] = a[6] > 0.5 ? 1 : 0; val[B_UP] = a[7] < -0.5 ? 1 : 0; val[B_DOWN] = a[7] > 0.5 ? 1 : 0; }
				else if (a.length >= 10)
				{
					const hat = a[9];
					if (hat >= -1.05 && hat <= 1.05)
					{
						const s = Math.round((hat + 1) * 3.5);   // 0 up, 1 up-right, 2 right, 3 down-right, 4 down, 5 down-left, 6 left, 7 up-left
						val[B_UP] = s === 0 || s === 1 || s === 7 ? 1 : 0; val[B_RIGHT] = s >= 1 && s <= 3 ? 1 : 0;
						val[B_DOWN] = s >= 3 && s <= 5 ? 1 : 0; val[B_LEFT] = s >= 5 && s <= 7 ? 1 : 0;
					}
				}
			}
		}
		const blk = this.block;
		for (let i = 0; i < NUM_BUTTONS; i++)
		{
			down[i] = (i === B_LT || i === B_RT) ? (val[i] > Math.max(0.3, tdz) ? 1 : 0) : (val[i] > 0.5 ? 1 : 0);
			if (blk[i]) { if (down[i]) { down[i] = 0; val[i] = 0; } else blk[i] = 0; }
		}
		deadZone2(this.ax[0], this.ax[1], this.settings.deadZone, this.ls);
		deadZone2(this.ax[2], this.ax[3], this.settings.deadZone, this.rs);
	}

	/** True if anything on the pad is pushed (switches the prompts to the controller). */
	public anyInput(): boolean
	{
		for (let i = 0; i < NUM_BUTTONS; i++) if (this.down[i]) return true;
		return this.ls.m > 0.25 || this.rs.m > 0.25 || this.val[B_LT] > 0.25 || this.val[B_RT] > 0.25;
	}

	private pressed(i: number): boolean { return this.down[i] === 1 && this.prev[i] === 0; }
	private released(i: number): boolean { return this.down[i] === 0 && this.prev[i] === 1; }

	/** Releases everything this mapper holds down in the game. */
	public releaseAll(sink: InputSink): void
	{
		this.move.release(sink);
		for (let i = 0; i < NUM_BUTTONS; i++) if (this.sentCode[i]) { const c = this.sentCode[i]; this.sentCode[i] = ''; sink.key(c, false); }
		if (this.extraSent) { const c = this.extraSent; this.extraSent = ''; sink.key(c, false); }
		if (this.firing) { this.firing = false; sink.fire(false); }
		if (this.aiming) { this.aiming = false; sink.aim(false); }
		this.releaseCarKeys(sink);
		if (this.driving) { this.driving = false; sink.drive(0, 0, 0); }
	}

	/** The game released everything itself (a menu opened): forget without sending. */
	public forget(): void
	{
		this.move.forget();
		for (let i = 0; i < NUM_BUTTONS; i++) this.sentCode[i] = '';
		this.extraSent = '';
		this.carKeys[0] = this.carKeys[1] = this.carKeys[2] = this.carKeys[3] = false;
	}

	/** One poll: pad already read with read(). dt in seconds (unscaled). */
	public update(sink: InputSink, dt: number): void
	{
		this.stats.polls++;
		this.time += dt;
		const ctx = sink.context();
		if (ctx !== this.ctx)
		{
			// a new context: let go of everything the old one held (keys mean different things now), and
			// ignore buttons still held from it until they are released
			if (this.ctx !== -1) this.releaseAll(sink);
			this.ctx = ctx;
			for (let i = 0; i < NUM_BUTTONS; i++) { this.block[i] = this.down[i]; this.prev[i] = 0; }
			// the weapon wheel opened by holding D-pad left picks on its release: keep that one live
			if (ctx === CTX_WHEEL && this.down[B_LEFT]) { this.block[B_LEFT] = 0; this.prev[B_LEFT] = 1; }
			this.navDir = -1;
			return;
		}
		if (this.anyInput()) { this.active = true; this.lastActivity = this.time; }
		if (ctx === CTX_FOOT) this.foot(sink, dt);
		else if (ctx === CTX_VEHICLE) this.vehicle(sink, dt);
		else if (ctx === CTX_WHEEL) this.wheel(sink);
		else this.menu(sink, dt);
		for (let i = 0; i < NUM_BUTTONS; i++) this.prev[i] = this.down[i];
	}

	private heldKeys(sink: InputSink, table: string[]): void
	{
		for (let i = 0; i < NUM_BUTTONS; i++)
		{
			const code = table[i];
			if (this.pressed(i) && code) { this.sentCode[i] = code; this.stats.keys++; sink.key(code, true); }
			else if (this.released(i) && this.sentCode[i]) { const c = this.sentCode[i]; this.sentCode[i] = ''; sink.key(c, false); }
		}
	}

	private look(sink: InputSink, dt: number): void
	{
		const rs = this.rs;
		if (rs.m <= 0) return;
		// response curve: fine aim near the centre, fast turns at full tilt (mouse pixels per second)
		const k = 1100 * this.settings.lookSensitivity * dt * (0.35 + 0.65 * rs.m);
		const inv = this.settings.invertY ? -1 : 1;
		sink.look(rs.x * k, rs.y * k * 0.75 * inv);
	}

	private foot(sink: InputSink, dt: number): void
	{
		const ls = this.ls;
		if (this.pressed(B_LS)) this.sprintToggle = !this.sprintToggle;
		if (ls.m <= 0) this.sprintToggle = false;
		this.move.set(sink, ls.x, ls.y, ls.m, this.sprintToggle || ls.m >= this.settings.runThreshold);
		this.look(sink, dt);
		this.heldKeys(sink, FOOT_KEYS);
		// triggers: fire / aim (held)
		const f = this.down[B_RT] === 1, a = this.down[B_LT] === 1;
		if (f !== this.firing) { this.firing = f; sink.fire(f); }
		if (a !== this.aiming) { this.aiming = a; sink.aim(a); }
		if (this.pressed(B_RB)) sink.weapon(1);
		if (this.pressed(B_LB)) sink.weapon(-1);
		this.extra(sink);
	}

	/** D-pad right: a prompt key with no button of its own (held), else G (enter as passenger). */
	private extra(sink: InputSink): void
	{
		if (this.pressed(B_RIGHT))
		{
			const k = sink.extraKey();
			const code = k ? codeForKey(k) : 'KeyG';
			if (code) { this.extraSent = code; sink.key(code, true); }
			else if (normKey(k) === 'LMB') { sink.fire(true); sink.fire(false); }
		}
		else if (this.released(B_RIGHT) && this.extraSent) { const c = this.extraSent; this.extraSent = ''; sink.key(c, false); }
	}

	private releaseCarKeys(sink: InputSink): void
	{
		const ck = this.carKeys;
		if (ck[0]) { ck[0] = false; sink.key('KeyW', false); }
		if (ck[1]) { ck[1] = false; sink.key('KeyS', false); }
		if (ck[2]) { ck[2] = false; sink.key('KeyA', false); }
		if (ck[3]) { ck[3] = false; sink.key('KeyD', false); }
	}

	private carKey(sink: InputSink, i: number, on: boolean, code: string): void
	{
		if (this.carKeys[i] === on) return;
		this.carKeys[i] = on;
		sink.key(code, on);
	}

	private vehicle(sink: InputSink, dt: number): void
	{
		const tdz = this.settings.triggerDeadZone;
		const thr = deadZone1(this.val[B_RT], tdz), brk = deadZone1(this.val[B_LT], tdz);
		const steer = -deadZone1(this.ax[0], this.settings.deadZone);   // drive model: +1 = left
		const any = thr > 0 || brk > 0 || steer !== 0;
		if (any || this.driving) { sink.drive(thr, brk, steer); this.driving = any; }
		// keyboard fallback path (old Sketchbook car / anything reading the actions): digital thresholds
		this.carKey(sink, 0, thr > 0.15, 'KeyW');
		this.carKey(sink, 1, brk > 0.15, 'KeyS');
		this.carKey(sink, 2, steer > 0.3, 'KeyA');
		this.carKey(sink, 3, steer < -0.3, 'KeyD');
		this.look(sink, dt);
		this.heldKeys(sink, CAR_KEYS);
		if (sink.manualGearbox())
		{
			if (this.pressed(B_RB)) { this.sentCode[B_RB] = 'KeyE'; sink.key('KeyE', true); }
			if (this.pressed(B_LB)) { this.sentCode[B_LB] = 'KeyQ'; sink.key('KeyQ', true); }
		}
		else if (this.pressed(B_RB)) { this.sentCode[B_RB] = 'Space'; sink.key('Space', true); }   // RB = handbrake too
		if (this.released(B_RB) && this.sentCode[B_RB]) { const c = this.sentCode[B_RB]; this.sentCode[B_RB] = ''; sink.key(c, false); }
		if (this.released(B_LB) && this.sentCode[B_LB]) { const c = this.sentCode[B_LB]; this.sentCode[B_LB] = ''; sink.key(c, false); }
		this.extra(sink);
	}

	private wheel(sink: InputSink): void
	{
		const ls = this.ls.m > this.rs.m ? this.ls : this.rs;
		if (ls.m > 0.35) sink.wheelPoint(ls.x * 160, ls.y * 160);
		if (this.pressed(B_A) || this.pressed(B_RT)) sink.wheelPick(false, false);
		else if (this.released(B_LEFT)) sink.wheelPick(false, true);   // hold D-pad left, point, let go
		else if (this.pressed(B_B) || this.pressed(B_START)) sink.wheelPick(true, false);
	}

	private menu(sink: InputSink, dt: number): void
	{
		// direction from the D-pad or the left stick, with key repeat
		let dir = -1;
		if (this.down[B_UP] || this.ls.y < -0.55) dir = 0;
		else if (this.down[B_DOWN] || this.ls.y > 0.55) dir = 1;
		else if (this.down[B_LEFT] || this.ls.x < -0.55) dir = 2;
		else if (this.down[B_RIGHT] || this.ls.x > 0.55) dir = 3;
		if (dir < 0) { this.navDir = -1; }
		else if (dir !== this.navDir) { this.navDir = dir; this.navT = 0.38; this.nav(sink, dir); }
		else { this.navT -= dt; if (this.navT <= 0) { this.navT = 0.12; this.nav(sink, dir); } }
		if (this.pressed(B_A)) sink.menuConfirm();
		if (this.pressed(B_B)) sink.menuBack();
		if (this.pressed(B_START) || this.pressed(B_HOME)) this.tap(sink, 'Escape');
		if (this.pressed(B_BACK)) this.tap(sink, 'KeyM');
		if (this.pressed(B_LB)) sink.menuTab(-1);    // pause menu tabs
		if (this.pressed(B_RB)) sink.menuTab(1);
		// right stick scrolls the page under the focus
		if (this.rs.m > 0) sink.look(0, this.rs.y * 900 * dt);
	}

	private tap(sink: InputSink, code: string): void { sink.key(code, true); sink.key(code, false); }

	private nav(sink: InputSink, dir: number): void
	{
		sink.menuNav(dir === 2 ? -1 : (dir === 3 ? 1 : 0), dir === 0 ? -1 : (dir === 1 ? 1 : 0));
	}

	/** Test helper. */
	public get sprinting(): boolean { return this.sprintToggle; }
}

// ---------------------------------------------------------------------------
// spatial focus navigation
// ---------------------------------------------------------------------------

export interface RectLike { left: number; top: number; width: number; height: number; }

/**
 * Index of the next rect from rects[cur] in direction (dx, dy) (one of them 0), -1 when none. Nearest in that
 * direction wins, off-axis distance counts double. cur < 0: the top-left-most rect.
 */
export function pickNext(rects: RectLike[], n: number, cur: number, dx: number, dy: number): number
{
	if (n <= 0) return -1;
	if (cur < 0 || cur >= n)
	{
		let best = 0, bv = Infinity;
		for (let i = 0; i < n; i++) { const r = rects[i]; const v = r.top * 2 + r.left; if (v < bv) { bv = v; best = i; } }
		return best;
	}
	const c = rects[cur];
	const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
	let best = -1, bd = Infinity;
	for (let i = 0; i < n; i++)
	{
		if (i === cur) continue;
		const r = rects[i];
		const x = r.left + r.width / 2, y = r.top + r.height / 2;
		const ax = x - cx, ay = y - cy;
		const along = dx !== 0 ? ax * dx : ay * dy;
		if (along <= 2) continue;
		const off = dx !== 0 ? Math.abs(ay) : Math.abs(ax);
		const d = along + off * 2;
		if (d < bd) { bd = d; best = i; }
	}
	if (best < 0)
	{
		// wrap around: farthest in the opposite direction, closest off-axis (vertical lists loop)
		let wv = -Infinity;
		for (let i = 0; i < n; i++)
		{
			if (i === cur) continue;
			const r = rects[i];
			const x = r.left + r.width / 2, y = r.top + r.height / 2;
			const along = dx !== 0 ? (cx - x) * dx : (cy - y) * dy;
			const off = dx !== 0 ? Math.abs(y - cy) : Math.abs(x - cx);
			if (along <= 2 || off > (dx !== 0 ? c.height : c.width) * 1.5) continue;
			if (along > wv) { wv = along; best = i; }
		}
	}
	return best;
}

/** Controls help rows for the Controls page: [action, keyboard, Xbox, PlayStation, touch]. */
export const CONTROLS_HELP: string[][] = [
	['Move', 'W A S D', 'Left stick', 'Left stick', 'Left thumb (anywhere on the left)'],
	['Run', 'Shift', 'Push stick fully / click LS', 'Push stick fully / L3', 'Push the stick to the edge'],
	['Look', 'Mouse', 'Right stick', 'Right stick', 'Drag on the right'],
	['Jump', 'Space', 'A', '\u2715', 'Jump'],
	['Interact / talk / buy', 'E', 'X', '\u25A1', 'Action (shows what it does)'],
	['Enter / exit vehicle', 'F', 'Y', '\u25B3', 'Car'],
	['Fire / aim', 'LMB / RMB', 'RT / LT', 'R2 / L2', 'Fire / Aim'],
	['Next / previous weapon', '1-7', 'RB / LB', 'R1 / L1', 'Weapon (hold: wheel)'],
	['Weapon wheel', 'Tab', 'D-pad \u2190', 'D-pad \u2190', 'Hold Weapon'],
	['Reload', 'R', 'B', '\u25CB', 'Reload'],
	['First person', 'V', 'Click RS', 'R3', 'Eye button'],
	['Phone / objectives', 'P / O', 'D-pad \u2191 / \u2193', 'D-pad \u2191 / \u2193', 'Phone button'],
	['Other on-screen key', '(shown)', 'D-pad \u2192', 'D-pad \u2192', 'Tap the prompt'],
	['Map / pause', 'M / Esc', 'View / Menu', 'Share / Options', 'Map / pause buttons'],
	['Drive: gas / brake-reverse', 'W / S', 'RT / LT', 'R2 / L2', 'Gas / Brake pedals'],
	['Drive: steer', 'A / D', 'Left stick', 'Left stick', 'Left thumb (or arrows)'],
	['Drive: handbrake / exit', 'Space / F', 'A or RB / Y', '\u2715 or R1 / \u25B3', 'Handbrake / Exit'],
	['Drive: gear up / down (manual)', 'E / Q', 'RB / LB', 'R1 / L1', 'Gear + / -'],
	['Menus', 'Arrows, Enter, Esc', 'D-pad, A, B', 'D-pad, \u2715, \u25CB', 'Tap'],
];
