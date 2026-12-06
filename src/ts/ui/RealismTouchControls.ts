/*
 * RealismTouchControls.ts
 * -----------------------
 * [AF] On-screen controls for phones and tablets (shown only in touch mode, see RealismInput.ts).
 *
 *  On foot                                  In a vehicle
 *  - left thumb anywhere on the left:       - left thumb: steer (or the < > buttons: controls.steering 'buttons')
 *    floating stick, push to the edge: run  - Gas / Brake (reverse) pedals, Handbrake, Exit
 *  - drag on the right: look around         - Gear + / - with the manual gearbox
 *  - Jump, Action (shows what E does here:  - drag on the right: look around
 *    "Enter", "Talk", "Buy"...), Fire, Aim, Car, Weapon (tap: next, hold: wheel), Reload
 *  - top right: Pause, Map, Phone, first person (eye)
 *  - every on-screen key prompt can be tapped (RealismPrompts.ts); story choices / dialogue / menus are tapped.
 *  - while the phone, the map or another panel is up: a Back button (Esc).
 *
 * Settings (pause menu > Controls > Touch & controller, saved in localStorage 'realism.controls.v1'): show
 * (auto / on / off), button size, opacity, look sensitivity, left-handed (swap sides), steering stick / buttons.
 *
 * Cost: touch handlers read the event's touch list and store numbers (nothing else allocated); the DOM is written
 * once per frame at most, as transforms / class changes, and only when something changed.
 */

import { CTX_FOOT, CTX_VEHICLE, CTX_MENU, CTX_WHEEL, joystick, Vec2 } from './RealismInputCore';

interface Btn
{
	id: string;
	el: HTMLElement;
	label: HTMLElement;
	code: string;            // key held while pressed ('' = special)
	set: string;             // 'foot' | 'car' | 'top' | 'menu'
	r: number; b: number;    // base position from the right / bottom (top set: from the top), px
	size: number;
	w?: number; h?: number;  // non-round (pedals)
	touch: number;           // touch identifier holding it, -1 none
	down: boolean;
	text: string;            // label shown now
	hidden: boolean;
	holdT: number;
}

const CSS =
	'#rr-touch{position:fixed;left:0;top:0;right:0;bottom:0;z-index:9985;pointer-events:none;-webkit-user-select:none;user-select:none}' +
	'#rr-touch.rrt-off,#rr-touch-zone.rrt-off{display:none}' +
	'#rr-touch-zone{position:fixed;left:0;top:0;right:0;bottom:0;z-index:50;touch-action:none;-webkit-tap-highlight-color:transparent}' +
	'.rrt-b{position:absolute;pointer-events:auto;box-sizing:border-box;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
	'background:rgba(12,16,24,.5);border:2px solid rgba(255,255,255,.6);color:#fff;font:700 12px/1.1 system-ui,-apple-system,Roboto,sans-serif;text-align:center;' +
	'text-shadow:0 1px 2px rgba(0,0,0,.8);touch-action:none;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;' +
	'transition:background .06s,transform .06s;padding:2px;overflow:hidden;white-space:nowrap}' +
	'.rrt-b .rrt-i{font-size:1.7em;line-height:1}' +
	'.rrt-b .rrt-l{margin-top:2px;max-width:100%;overflow:hidden;text-overflow:ellipsis}' +
	'.rrt-b.rrt-on{background:rgba(255,213,74,.88);color:#111;text-shadow:none;transform:scale(.93)}' +
	'.rrt-b.rrt-dim{opacity:.45}' +
	'.rrt-b.rrt-pedal{border-radius:16px}' +
	'.rrt-b.rrt-small{border-radius:12px;font-size:11px}' +
	'.rrt-b.rrt-h{display:none}' +
	'.rrt-stick{position:absolute;left:0;top:0;border-radius:50%;border:2px solid rgba(255,255,255,.45);background:rgba(0,0,0,.18);pointer-events:none;will-change:transform}' +
	'.rrt-knob{position:absolute;left:0;top:0;border-radius:50%;background:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.85);pointer-events:none;will-change:transform}' +
	'.rrt-ghost{opacity:.35}' +
	'#rr-touch-rotate{position:fixed;left:0;top:0;right:0;bottom:0;z-index:100004;display:none;align-items:center;justify-content:center;flex-direction:column;' +
	'background:rgba(6,8,14,.92);color:#fff;font:600 17px system-ui,sans-serif;text-align:center;padding:24px}' +
	'#rr-touch-rotate .rrt-ph{font-size:56px;margin-bottom:14px;display:inline-block;transform:rotate(90deg)}' +
	'#rr-touch-rotate button{margin-top:22px;padding:12px 22px;border-radius:22px;border:1px solid rgba(255,255,255,.4);background:transparent;color:#fff;font:600 15px system-ui,sans-serif}' +
	// touch mode: no page scroll / zoom / long-press menus, bigger tap targets in the existing UIs
	'html.rr-touch,html.rr-touch body{overscroll-behavior:none;-webkit-text-size-adjust:100%}' +
	'html.rr-touch body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
	'html.rr-touch canvas{touch-action:none}' +
	'html.rr-touch input,html.rr-touch textarea{-webkit-user-select:text;user-select:text}' +
	'html.rr-touch #rr-story-ui .sd-ch button{padding:14px 20px;min-height:48px;font-size:17px;box-sizing:border-box}' +
	'html.rr-touch #rr-story-ui .sd-menu button{padding:14px 14px;min-height:48px}' +
	'html.rr-touch #rr-story-ui .sd-dlg{pointer-events:auto}' +
	'html.rr-touch #rr-ui button,html.rr-touch #rr-ui .rr-btn{min-height:44px}' +
	'html.rr-touch #rr-ui input[type=range]{min-height:36px}' +
	'html.rr-touch #rr-ui input[type=checkbox]{width:26px;height:26px}' +
	'html.rr-touch .rw-slot{transform:scale(1.15)}' +
	'html.rr-touch .rr-prompts{left:50%;bottom:auto;top:24%;transform:translateX(-50%);pointer-events:none}' +
	'html.rr-touch .rr-pr-row.rr-pr-in{pointer-events:auto;cursor:pointer;padding:6px 10px;border-radius:24px;background:rgba(0,0,0,.25)}' +
	'html.rr-touch #rr-patrol-touch{display:none!important}' +
	'html.rr-touch,html.rr-touch body{height:var(--rr-h,100dvh);overflow:hidden;overscroll-behavior:none;touch-action:none}' +
	'html.rr-touch canvas{touch-action:none}';

/** [id, icon, label, code, set, right, bottom, size] (right-handed; mirrored for left-handed) */
type BtnDef = [string, string, string, string, string, number, number, number, number?, number?];
const DEFS: BtnDef[] = [
	// on foot: the four big ones under the right thumb, the rest around them
	['jump', '\u2B06', 'Jump', 'Space', 'foot', 22, 26, 76],
	['action', 'E', 'Use', 'KeyE', 'foot', 110, 18, 70],
	['fire', '\u25CE', 'Fire', '', 'foot', 26, 116, 76],
	['aim', '\u2316', 'Aim', '', 'foot', 116, 106, 62],
	['car', '\uD83D\uDE97', 'Car', 'KeyF', 'foot', 192, 20, 54],
	['weapon', '\u21BB', 'Weapon', '', 'foot', 196, 84, 54],
	['reload', 'R', 'Reload', 'KeyR', 'foot', 124, 182, 46],
	['sprint', '\u00BB', 'Sprint', 'ShiftLeft', 'foot', 186, 150, 54],
	['lock', 'L', 'Lock', 'KeyL', 'foot', 256, 20, 46],
	// vehicle
	['gas', '\u25B2', 'Gas', '', 'car', 22, 24, 0, 78, 118],
	['brake', '\u25BC', 'Brake', '', 'car', 112, 24, 0, 74, 86],
	['handbrake', '\u2016', 'Handbrake', 'Space', 'car', 198, 24, 60],
	['exit', '\u21AA', 'Exit', 'KeyF', 'car', 198, 96, 54],
	['gearup', '+', 'Gear', 'KeyE', 'car', 112, 122, 46],
	['geardown', '\u2212', 'Gear', 'KeyQ', 'car', 164, 160, 42],
	['lights', '\u2600', 'Lights', 'KeyO', 'car', 266, 24, 46],
	['horn', '\uD83D\uDCE2', 'Horn', 'KeyH', 'car', 266, 82, 46],
	['seat', '\u21C4', 'Seat', 'KeyX', 'car', 266, 140, 42],
	['left', '\u25C0', '', '', 'steer', -24, 30, 84],
	['right', '\u25B6', '', '', 'steer', -122, 30, 84],
	// top right (right = from the right edge, b = from the top)
	['pause', '\u2759\u2759', '', '', 'top', 14, 12, 44],
	['map', '\u25A6', 'Map', 'KeyM', 'top', 66, 12, 44],
	['phone', '\u260E', 'Phone', 'KeyP', 'top', 118, 12, 44],
	['view', '\uD83D\uDC41', 'View', 'KeyV', 'top', 170, 12, 44],
	// a panel (phone, map, shop...) is open
	['back', '\u2715', 'Back', 'Escape', 'menu', 14, 12, 50],
];

const STICK_R = 62;   // stick radius at scale 1, px

export class TouchControls
{
	public mgr: any;
	public built = false;
	public stats = { moves: 0, domWrites: 0 };
	private root: HTMLElement = null;
	private zone: HTMLElement = null;
	private rotateEl: HTMLElement = null;
	private base: HTMLElement = null;
	private knob: HTMLElement = null;
	private btns: Btn[] = [];
	private byId: { [id: string]: Btn } = {};
	private shown = false;
	private layout = '';           // 'foot' | 'car' | 'menu' | ''
	private scale = 1;
	private stickId = -1; private ox = 0; private oy = 0; private cx = 0; private cy = 0;
	private stickDirty = true; private ghostX = 0; private ghostY = 0;
	private val: Vec2 = { x: 0, y: 0, m: 0 };
	private lookId = -1; private lx = 0; private ly = 0;
	private labelT = 0;
	private rotateDismissed = false;
	private portrait = false;
	private manual = false;
	private steerButtons = false;
	private leftDown = false; private rightDown = false;
	private stickKeys = [false, false];   // A / D sent from the stick while driving (keyboard fallback)
	private wheelOpened = false;

	constructor(mgr: any) { this.mgr = mgr; }

	/** Element belongs to the touch UI (the focus navigator skips it). */
	public owns(el: any): boolean
	{
		return !!el && ((this.root !== null && this.root.contains(el)) || (this.zone !== null && this.zone.contains(el)) || (this.rotateEl !== null && this.rotateEl.contains(el)));
	}

	public enterTouchMode(): void
	{
		this.build();
		try
		{
			// viewport-fit=cover for env(safe-area-inset-*), no pinch zoom while playing
			let m: any = document.querySelector('meta[name="viewport"]');
			if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'viewport'); document.head.appendChild(m); }
			m.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
		}
		catch (e) { /* headless */ }
	}

	// ------------------------------------------------------------------ DOM

	private build(): void
	{
		if (this.built || typeof document === 'undefined' || !document.createElement || !document.body) return;
		this.built = true;
		try
		{
			const st = document.createElement('style');
			st.id = 'rr-touch-style';
			st.textContent = CSS;
			document.head.appendChild(st);

			const zone = document.createElement('div');
			zone.id = 'rr-touch-zone';
			zone.className = 'rrt-off';
			document.body.appendChild(zone);
			this.zone = zone;
			const opt: any = { passive: false };
			zone.addEventListener('touchstart', (e: any) => this.zoneStart(e), opt);
			zone.addEventListener('touchmove', (e: any) => this.zoneMove(e), opt);
			zone.addEventListener('touchend', (e: any) => this.zoneEnd(e), opt);
			zone.addEventListener('touchcancel', (e: any) => this.zoneEnd(e), opt);
			zone.addEventListener('contextmenu', (e: any) => e.preventDefault(), false);
			// a real mouse on a hybrid device: get out of the way at once so the next click reaches the game
			zone.addEventListener('mousedown', (e: any) => { if (e && e.isTrusted !== false) { zone.className = 'rrt-off'; this.mgr.setMode('mouse'); } }, false);

			const root = document.createElement('div');
			root.id = 'rr-touch';
			root.className = 'rrt-off';
			document.body.appendChild(root);
			this.root = root;
			root.addEventListener('contextmenu', (e: any) => e.preventDefault(), false);

			const base = document.createElement('div');
			base.className = 'rrt-stick rrt-ghost';
			const knob = document.createElement('div');
			knob.className = 'rrt-knob rrt-ghost';
			root.appendChild(base);
			root.appendChild(knob);
			this.base = base; this.knob = knob;

			for (let i = 0; i < DEFS.length; i++) this.makeButton(DEFS[i]);

			const rot = document.createElement('div');
			rot.id = 'rr-touch-rotate';
			rot.innerHTML = '<div class="rrt-ph">\uD83D\uDCF1</div><div>Turn your phone sideways to play</div><button type="button">Play upright anyway</button>';
			const b = rot.querySelector('button');
			if (b) b.addEventListener('click', () => { this.rotateDismissed = true; this.showRotate(false); }, false);
			document.body.appendChild(rot);
			this.rotateEl = rot;

			window.addEventListener('resize', () => this.relayout(), false);
			window.addEventListener('orientationchange', () => setTimeout(() => this.relayout(), 250), false);
			this.applySettings();
		}
		catch (e) { console.warn('[Realism] touch controls unavailable', e); }
	}

	private makeButton(d: BtnDef): void
	{
		const el = document.createElement('div');
		el.className = 'rrt-b rrt-h' + (d[4] === 'top' || d[4] === 'menu' ? ' rrt-small' : '') + (d[0] === 'gas' || d[0] === 'brake' ? ' rrt-pedal' : '');
		el.setAttribute('data-rrt', d[0]);
		const icon = document.createElement('div');
		icon.className = 'rrt-i';
		icon.textContent = d[1];
		el.appendChild(icon);
		const label = document.createElement('div');
		label.className = 'rrt-l';
		label.textContent = d[2];
		if (d[2]) el.appendChild(label);
		this.root.appendChild(el);
		const btn: Btn = { id: d[0], el: el, label: label, code: d[3], set: d[4], r: d[5], b: d[6], size: d[7], w: d[8], h: d[9], touch: -1, down: false, text: d[2], hidden: true, holdT: 0 };
		this.btns.push(btn);
		this.byId[btn.id] = btn;
		const opt: any = { passive: false };
		el.addEventListener('touchstart', (e: any) => this.btnStart(btn, e), opt);
		el.addEventListener('touchend', (e: any) => this.btnEnd(btn, e), opt);
		el.addEventListener('touchcancel', (e: any) => this.btnEnd(btn, e), opt);
		// a mouse on a hybrid device still works the buttons (and switches to the mouse mode afterwards)
		el.addEventListener('mousedown', (e: any) => { if (e && e.isTrusted !== false) { e.preventDefault(); this.press(btn, true); } }, false);
		el.addEventListener('mouseup', (e: any) => { if (btn.down) this.press(btn, false); }, false);
		el.addEventListener('mouseleave', (e: any) => { if (btn.down && btn.touch === -1) this.press(btn, false); }, false);
	}

	public applySettings(): void
	{
		if (!this.root) return;
		const s = this.mgr.settings;
		this.root.style.opacity = String(s.opacity);
		this.steerButtons = s.steering === 'buttons';
		this.relayout();
	}

	private relayout(): void
	{
		if (!this.root) return;
		const W = window.innerWidth || 800, H = window.innerHeight || 400;
		this.portrait = H > W * 1.1;
		const screen = Math.max(0.75, Math.min(1.35, Math.min(W, H) / 400));
		this.scale = screen * this.mgr.settings.buttonSize;
		const lh = !!this.mgr.settings.leftHanded;
		for (let i = 0; i < this.btns.length; i++)
		{
			const b = this.btns[i], st: any = b.el.style, k = this.scale;
			const w = (b.w || b.size) * (b.set === 'top' || b.set === 'menu' ? Math.min(k, 1.15) : k);
			const h = (b.h || b.size) * (b.set === 'top' || b.set === 'menu' ? Math.min(k, 1.15) : k);
			st.width = Math.round(w) + 'px';
			st.height = Math.round(h) + 'px';
			st.fontSize = Math.round(12 * Math.min(k, 1.2)) + 'px';
			st.left = ''; st.right = ''; st.top = ''; st.bottom = '';
			const kk = b.set === 'top' || b.set === 'menu' ? Math.min(k, 1.15) : k;
			if (b.set === 'top' || b.set === 'menu')
			{
				// top row stays on the right (left-handed: on the left)
				const x = Math.round(b.r * kk) + 'px';
				if (lh) st.left = 'calc(' + x + ' + env(safe-area-inset-left, 0px))'; else st.right = 'calc(' + x + ' + env(safe-area-inset-right, 0px))';
				st.top = 'calc(' + Math.round(b.b * kk) + 'px + env(safe-area-inset-top, 0px))';
				continue;
			}
			// negative r: measured from the stick side (steering arrows)
			const fromStickSide = b.r < 0;
			const x = Math.round(Math.abs(b.r) * k) + 'px';
			const leftSide = fromStickSide ? !lh : lh;
			if (leftSide) st.left = 'calc(' + x + ' + env(safe-area-inset-left, 0px))'; else st.right = 'calc(' + x + ' + env(safe-area-inset-right, 0px))';
			st.bottom = 'calc(' + Math.round(b.b * k) + 'px + env(safe-area-inset-bottom, 0px))';
		}
		const R = Math.round(STICK_R * this.scale), KR = Math.round(R * 0.45);
		this.base.style.width = this.base.style.height = (R * 2) + 'px';
		this.knob.style.width = this.knob.style.height = (KR * 2) + 'px';
		// the faint stick shown where to put the thumb (above the minimap)
		this.ghostX = lh ? W - Math.max(150, W * 0.2) : Math.max(150, W * 0.2);
		this.ghostY = H - Math.max(R + 40, H * 0.42);
		this.stickDirty = true;
		this.stats.domWrites++;
	}

	// ------------------------------------------------------------------ frame

	public update(dt: number, ctx: number): void
	{
		const mgr = this.mgr;
		const ui = mgr.world.realismUI;
		const playing = !ui || ui.state === 'playing';
		const touchMode = mgr.mode === 'touch' && mgr.touchAllowed();
		if (touchMode && !this.built) this.build();
		if (!this.built || !this.root) return;
		let layout = '';
		if (touchMode && playing)
		{
			if (ctx === CTX_FOOT) layout = 'foot';
			else if (ctx === CTX_VEHICLE) layout = 'car';
			else if (ctx === CTX_MENU && mgr.world.realismModalOpen !== true && this.panelOpen()) layout = 'menu';
		}
		const manual = ctx === CTX_VEHICLE && mgr.manualGearbox();
		if (layout !== this.layout || manual !== this.manual) this.setLayout(layout, manual);
		const rot = touchMode && this.portrait && mgr.settings.rotateHint && !this.rotateDismissed;
		this.showRotate(rot);
		if (layout === '' || layout === 'menu') return;

		// the stick
		const R = STICK_R * this.scale;
		if (this.stickId >= 0)
		{
			let dx = this.cx - this.ox, dy = this.cy - this.oy;
			joystick(dx, dy, R, mgr.settings.deadZone, this.val);
			const v = this.val;
			if (layout === 'foot') mgr.touchStick(v.x, v.y, v.m, v.m >= mgr.settings.runThreshold);
			else this.steer(this.steerButtons ? 0 : -v.x);
		}
		if (layout === 'car' && this.steerButtons) this.steer((this.leftDown ? 1 : 0) - (this.rightDown ? 1 : 0));
		if (layout === 'car')
		{
			const g = this.byId.gas, br = this.byId.brake;
			mgr.touchDrive(g.down ? 1 : 0, br.down ? 1 : 0, this.steerValue);
		}
		if (this.stickDirty) this.drawStick(R);

		// weapon: hold for the wheel
		const wb = this.byId.weapon;
		if (wb.down && !this.wheelOpened)
		{
			wb.holdT += dt;
			if (wb.holdT > 0.45) { this.wheelOpened = true; mgr.openWheel(); }
		}

		// context labels (what E / F do here) a few times a second
		this.labelT -= dt;
		if (this.labelT <= 0) { this.labelT = 0.2; this.refreshLabels(layout); }
	}

	private steerValue = 0;
	private steer(v: number): void
	{
		this.steerValue = v;
		// keyboard fallback (actions left / right) for vehicles off the drive model
		const l = v > 0.3, r = v < -0.3;
		if (l !== this.stickKeys[0]) { this.stickKeys[0] = l; this.mgr.touchKey('KeyA', l); }
		if (r !== this.stickKeys[1]) { this.stickKeys[1] = r; this.mgr.touchKey('KeyD', r); }
	}

	private panelOpen(): boolean
	{
		const w = this.mgr.world;
		const ui = w.realismUI;
		if (ui && ui.phone && ui.phone.isOpen) return true;
		const mm = w.realismMinimap;
		if (mm && mm.bigMapOpen) return true;
		// any other panel blocking the game (shop, laptop, ...) but not a story line / choice (tapped directly)
		if (ui && typeof ui.blockedByOthers === 'function') return ui.blockedByOthers(['story', 'weaponWheel', 'hotwire']);
		return false;
	}

	private setLayout(layout: string, manual: boolean): void
	{
		if (layout !== this.layout) this.mgr.releaseTouch();
		this.layout = layout;
		this.manual = manual;
		const on = layout !== '';
		this.root.className = on ? '' : 'rrt-off';
		this.zone.className = layout === 'foot' || layout === 'car' ? '' : 'rrt-off';
		for (let i = 0; i < this.btns.length; i++)
		{
			const b = this.btns[i];
			let vis = false;
			if (layout === 'foot') vis = b.set === 'foot' || b.set === 'top';
			else if (layout === 'car') vis = b.set === 'car' || b.set === 'top' || (b.set === 'steer' && this.steerButtons);
			else if (layout === 'menu') vis = b.set === 'menu';
			if ((b.id === 'gearup' || b.id === 'geardown') && !manual) vis = false;
			this.setHidden(b, !vis);
		}
		const sv = layout === 'foot' || (layout === 'car' && !this.steerButtons);
		this.base.style.display = sv ? '' : 'none';
		this.knob.style.display = sv ? '' : 'none';
		this.stickDirty = true;
		this.labelT = 0;
		this.stats.domWrites++;
	}

	private setHidden(b: Btn, h: boolean): void
	{
		if (b.hidden === h) return;
		b.hidden = h;
		if (h) b.el.classList.add('rrt-h'); else b.el.classList.remove('rrt-h');
		if (h && b.down) this.press(b, false);
	}

	private drawStick(R: number): void
	{
		this.stickDirty = false;
		const active = this.stickId >= 0;
		const bx = active ? this.ox : this.ghostX, by = active ? this.oy : this.ghostY;
		let kx = bx, ky = by;
		if (active)
		{
			let dx = this.cx - this.ox, dy = this.cy - this.oy;
			const d = Math.sqrt(dx * dx + dy * dy);
			if (d > R) { dx *= R / d; dy *= R / d; }
			kx += dx; ky += dy;
		}
		const KR = R * 0.45;
		this.base.style.transform = 'translate3d(' + Math.round(bx - R) + 'px,' + Math.round(by - R) + 'px,0)';
		this.knob.style.transform = 'translate3d(' + Math.round(kx - KR) + 'px,' + Math.round(ky - KR) + 'px,0)';
		const g = active ? 'rrt-stick' : 'rrt-stick rrt-ghost';
		if (this.base.className !== g) { this.base.className = g; this.knob.className = active ? 'rrt-knob' : 'rrt-knob rrt-ghost'; }
		this.stats.domWrites++;
	}

	private refreshLabels(layout: string): void
	{
		const ps = this.mgr.world.realismPromptSystem;
		const has = !!ps && typeof ps.labelFor === 'function';
		if (layout === 'foot')
		{
			const e = has ? ps.labelFor('E', 'KeyE') : '';
			this.setText(this.byId.action, e ? short(e) : 'Use', !e);
			const f = has ? ps.labelFor('F', 'KeyF') : '';
			this.setText(this.byId.car, f ? short(f) : 'Car', false);
		}
		else if (layout === 'car')
		{
			const f = has ? ps.labelFor('F', 'KeyF') : '';
			this.setText(this.byId.exit, f ? short(f) : 'Exit', false);
		}
	}

	private setText(b: Btn, t: string, dim: boolean): void
	{
		if (!b) return;
		if (b.text !== t) { b.text = t; b.label.textContent = t; this.stats.domWrites++; }
		const has = b.el.classList.contains('rrt-dim');
		if (dim !== has) { if (dim) b.el.classList.add('rrt-dim'); else b.el.classList.remove('rrt-dim'); }
	}

	private showRotate(on: boolean): void
	{
		if (!this.rotateEl) return;
		const want = on ? 'flex' : 'none';
		if (this.rotateEl.style.display !== want) this.rotateEl.style.display = want;
	}

	// ------------------------------------------------------------------ touches: zone (stick + look)

	private stickSide(x: number): boolean
	{
		const W = window.innerWidth || 800;
		return this.mgr.settings.leftHanded ? x > W * 0.55 : x < W * 0.45;
	}

	private zoneStart(e: any): void
	{
		if (e.cancelable) e.preventDefault();
		const list = e.changedTouches;
		for (let i = 0; i < list.length; i++)
		{
			const t = list[i];
			const useStick = this.layout === 'foot' || (this.layout === 'car' && !this.steerButtons);
			if (this.stickId < 0 && useStick && this.stickSide(t.clientX))
			{
				this.stickId = t.identifier; this.ox = this.cx = t.clientX; this.oy = this.cy = t.clientY;
				this.stickDirty = true;
			}
			else if (this.lookId < 0)
			{
				this.lookId = t.identifier; this.lx = t.clientX; this.ly = t.clientY;
			}
		}
	}

	private zoneMove(e: any): void
	{
		if (e.cancelable) e.preventDefault();
		const list = e.changedTouches;
		const k = 1.6 * this.mgr.settings.lookSensitivity;
		for (let i = 0; i < list.length; i++)
		{
			const t = list[i];
			if (t.identifier === this.stickId) { this.cx = t.clientX; this.cy = t.clientY; this.stickDirty = true; this.stats.moves++; }
			else if (t.identifier === this.lookId)
			{
				const dx = t.clientX - this.lx, dy = t.clientY - this.ly;
				this.lx = t.clientX; this.ly = t.clientY;
				this.mgr.touchLook(dx * k, dy * k);
				this.stats.moves++;
			}
		}
	}

	private zoneEnd(e: any): void
	{
		if (e.cancelable) e.preventDefault();
		const list = e.changedTouches;
		for (let i = 0; i < list.length; i++)
		{
			const t = list[i];
			if (t.identifier === this.stickId) this.endStick();
			else if (t.identifier === this.lookId) this.lookId = -1;
		}
	}

	private endStick(): void
	{
		this.stickId = -1;
		this.stickDirty = true;
		if (this.layout === 'foot') this.mgr.touchStickRelease();
		else this.steer(0);
	}

	// ------------------------------------------------------------------ touches: buttons

	private btnStart(b: Btn, e: any): void
	{
		if (e.cancelable) e.preventDefault();
		if (e.stopPropagation) e.stopPropagation();
		const t = e.changedTouches && e.changedTouches[0];
		if (b.touch >= 0) return;
		b.touch = t ? t.identifier : 0;
		this.press(b, true);
	}

	private btnEnd(b: Btn, e: any): void
	{
		if (e.cancelable) e.preventDefault();
		const list = e.changedTouches;
		let mine = !list || list.length === 0;
		for (let i = 0; list && i < list.length; i++) if (list[i].identifier === b.touch) mine = true;
		if (!mine) return;
		b.touch = -1;
		this.press(b, false);
	}

	private press(b: Btn, down: boolean): void
	{
		if (b.down === down) return;
		b.down = down;
		if (down) b.el.classList.add('rrt-on'); else b.el.classList.remove('rrt-on');
		if (!down) b.touch = -1;
		const mgr = this.mgr;
		switch (b.id)
		{
			case 'fire': mgr.setTouchFire(down); return;
			case 'aim': mgr.setTouchAim(down); return;
			case 'weapon':
				if (down) { b.holdT = 0; this.wheelOpened = false; }
				else if (!this.wheelOpened) mgr.weapon(1);
				return;
			case 'pause': if (down) mgr.openPause(); return;
			case 'left': this.leftDown = down; return;
			case 'right': this.rightDown = down; return;
			case 'gas': mgr.touchKey('KeyW', down); return;
			case 'brake': mgr.touchKey('KeyS', down); return;
		}
		if (b.code) mgr.touchKey(b.code, down);
	}

	/** Lets go of everything (layout change, mode change, a menu opened). */
	public releaseAll(): void
	{
		for (let i = 0; i < this.btns.length; i++)
		{
			const b = this.btns[i];
			if (b.down) { b.down = false; b.touch = -1; b.el.classList.remove('rrt-on'); }
		}
		this.leftDown = this.rightDown = false;
		this.stickKeys[0] = this.stickKeys[1] = false;
		this.steerValue = 0;
		this.stickId = -1;
		this.lookId = -1;
		this.stickDirty = true;
	}

	/** Test hook: the stick value for a finger offset. */
	public stickFor(dx: number, dy: number, out: Vec2): Vec2 { return joystick(dx, dy, STICK_R * this.scale, this.mgr.settings.deadZone, out); }
}

function short(t: string): string
{
	return t.length > 11 ? t.slice(0, 10) + '\u2026' : t;
}
