/*
 * RealismClubOS.ts
 * ----------------
 * "VELVET OS": the operating system on the club boss laptop (floor 3 boss office of every club).
 * A completely separate look from the normal laptop (RealismLaptop.ts): dark plum, neon pink.
 *
 *   Profit & Income  entry fees + drinks per game day (last 14 days) and in total, expenses
 *                    (placeholder, none yet) and net. Data: Clubs ledger ('rr.club.<i>.ledger').
 *   Vault            contents list (empty state for now), live security camera feed, lock / unlock,
 *                    Change PIN (current PIN + new 4 to 8 digit PIN), Reset PIN (back to 12345).
 *
 * Camera feed: a THREE.PerspectiveCamera at the vault camera renders the scene into a small
 * WebGLRenderTarget (clubs.vaultCameraWidth x clubs.vaultCameraHeight, default 192 x 128) at
 * clubs.vaultCameraFps (default 5) and ONLY while the Vault app is open; shadow maps are not
 * re-rendered for it. The pixels are copied to a 2D canvas in the app.
 *
 * Opened by RealismClubs (the boss laptop interactable) through
 *   (world as any).realismLaptop.open({ os: 'club', club: i })   (RealismLaptop delegates here)
 * or directly (world as any).realismClubOS.open({ club: i }). Esc or the power button closes it.
 * Input: core.grabMouse('clubOS') -> realismSetUIBlocking('clubOS', true) while open; keys outside the
 * OS window never reach the game.
 */

import * as THREE from 'three';
import { IllegalCore, money, esc } from './RealismIllegalCore';

const OS_NAME = 'VELVET OS';
const PINK = '#ff2a9a', PINK2 = '#ff6ac0', BG = '#0b0410', PANEL = '#150816', LINE = '#4a1038', TEXT = '#ffd6f0';

export class ClubOS
{
	public isOpen = false;
	public club = 0;
	public app = '';           // '' desktop | 'profit' | 'vault'
	public stats = { opens: 0, feedFrames: 0 };
	private core: IllegalCore;
	private clubs: any;
	private root: any = null;
	private onKeyH: any = null;
	private onCloseCb: () => void = null;
	private bootT = 0;
	private msg = '';
	private msgErr = false;
	// camera feed
	private cam: THREE.PerspectiveCamera = null;
	private rt: THREE.WebGLRenderTarget = null;
	private pixels: Uint8Array = null;
	private img: any = null;
	private feedAcc = 0;
	private clockAcc = 0;

	constructor(core: IllegalCore, clubs: any)
	{
		this.core = core;
		this.clubs = clubs;
	}

	// ------------------------------------------------------------------ open / close

	public open(opts?: { club?: number; onClose?: () => void }): void
	{
		if (typeof document === 'undefined') return;
		const i = opts && typeof opts.club === 'number' ? opts.club : 0;
		if (this.isOpen) { this.club = i; this.render(); return; }
		if (!this.clubs.list[i]) return;
		this.club = i;
		this.onCloseCb = opts && typeof opts.onClose === 'function' ? opts.onClose : null;
		this.isOpen = true;
		this.stats.opens++;
		this.app = '';
		this.msg = '';
		this.bootT = 0.9;
		this.core.grabMouse('clubOS');
		this.buildDom();
		this.render();
	}

	public close(): void
	{
		if (!this.isOpen) return;
		this.isOpen = false;
		this.stopFeed();
		try { window.removeEventListener('keydown', this.onKeyH, true); } catch (e) { /* ignore */ }
		try { if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root); } catch (e) { /* ignore */ }
		this.root = null;
		this.core.releaseMouse('clubOS');
		const cb = this.onCloseCb;
		this.onCloseCb = null;
		if (cb) { try { cb(); } catch (e) { /* ignore */ } }
	}

	private buildDom(): void
	{
		const r = document.createElement('div');
		r.id = 'rr-clubos';
		r.setAttribute('style', 'position:fixed;inset:0;z-index:99990;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.6);font-family:"Segoe UI",Arial,Helvetica,sans-serif;color:' + TEXT + ';user-select:none;');
		document.body.appendChild(r);
		this.root = r;
		r.addEventListener('click', (e: any) =>
		{
			const t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
			if (t) this.act(t.getAttribute('data-act'));
		});
		this.onKeyH = (e: any) =>
		{
			if (!this.isOpen) return;
			if (e.key === 'Escape')
			{
				if (e.preventDefault) e.preventDefault();
				if (e.stopImmediatePropagation) e.stopImmediatePropagation();
				if (this.app) { this.app = ''; this.stopFeed(); this.render(); } else this.close();
				return;
			}
			const t: any = e.target;
			let inside = false;
			try { inside = !!(this.root && t && this.root.contains(t)); } catch (x) { inside = false; }
			if (!inside && e.stopImmediatePropagation) e.stopImmediatePropagation();
			if (inside && e.key === 'Enter' && t && t.getAttribute && t.getAttribute('data-enter')) this.act(t.getAttribute('data-enter'));
		};
		window.addEventListener('keydown', this.onKeyH, true);
	}

	// ------------------------------------------------------------------ rendering

	private c(): any { return this.clubs.list[this.club]; }

	private render(): void
	{
		if (!this.root) return;
		const c = this.c();
		if (!c) { this.close(); return; }
		const frame = (inner: string) =>
			'<div style="width:min(960px,96vw);height:min(620px,92vh);border-radius:18px;background:#050206;padding:14px;box-shadow:0 0 0 2px #2a0a22,0 0 40px ' + PINK + '55;">'
			+ '<div style="position:relative;width:100%;height:100%;border-radius:8px;overflow:hidden;background:radial-gradient(ellipse at 30% 20%,#2a0626 0%,' + BG + ' 55%,#000 100%);display:flex;flex-direction:column;">' + inner + '</div></div>';
		if (this.bootT > 0)
		{
			this.root.innerHTML = frame('<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;">'
				+ '<div style="font-size:44px;font-weight:900;letter-spacing:10px;color:' + PINK + ';text-shadow:0 0 18px ' + PINK + ',0 0 40px ' + PINK + ';">' + OS_NAME + '</div>'
				+ '<div style="margin-top:14px;font-size:13px;letter-spacing:4px;opacity:0.7;">' + esc(c.name) + ' // PRIVATE TERMINAL</div>'
				+ '<div style="margin-top:26px;width:220px;height:4px;background:#2a0a22;border-radius:2px;overflow:hidden;"><div style="width:' + Math.round((1 - this.bootT / 0.9) * 100) + '%;height:100%;background:' + PINK + ';box-shadow:0 0 10px ' + PINK + ';"></div></div></div>');
			return;
		}
		const bar = '<div style="height:38px;display:flex;align-items:center;gap:12px;padding:0 12px;background:#0a020a;border-bottom:1px solid ' + LINE + ';">'
			+ '<span style="font-weight:900;letter-spacing:4px;color:' + PINK + ';text-shadow:0 0 8px ' + PINK + ';">' + OS_NAME + '</span>'
			+ '<span style="opacity:0.6;font-size:12px;">' + esc(c.name) + '</span>'
			+ (this.app ? '<button data-act="home" style="' + this.btn(false) + '">Desktop</button>' : '')
			+ '<span style="flex:1"></span><span data-clock style="font-size:12px;opacity:0.8;">' + this.clockText() + '</span>'
			+ '<button data-act="power" title="Shut down" style="' + this.btn(true) + '">Power</button></div>';
		let body = '';
		if (this.app === 'profit') body = this.profitHtml(c);
		else if (this.app === 'vault') body = this.vaultHtml(c);
		else body = this.desktopHtml();
		const note = this.msg ? '<div style="position:absolute;left:50%;bottom:16px;transform:translateX(-50%);padding:8px 16px;border-radius:8px;background:' + (this.msgErr ? '#3a0510' : '#2a0a22') + ';border:1px solid ' + (this.msgErr ? '#ff4f6a' : PINK) + ';font-size:13px;">' + esc(this.msg) + '</div>' : '';
		this.root.innerHTML = frame(bar + '<div style="flex:1;overflow:auto;padding:18px;">' + body + '</div>' + note);
		if (this.app === 'vault') this.attachFeed();
	}

	private btn(primary: boolean): string
	{
		return 'padding:6px 12px;border-radius:7px;border:1px solid ' + PINK + ';background:' + (primary ? PINK : 'transparent') + ';color:' + (primary ? '#14010c' : TEXT) + ';font-weight:bold;cursor:pointer;font-size:12px;';
	}

	private input(name: string, ph: string, enter?: string): string
	{
		return '<input data-in="' + name + '" type="password" inputmode="numeric" maxlength="8" placeholder="' + ph + '"' + (enter ? ' data-enter="' + enter + '"' : '')
			+ ' style="width:150px;padding:7px 9px;border-radius:7px;border:1px solid ' + LINE + ';background:#000;color:' + PINK2 + ';font-family:monospace;font-size:15px;letter-spacing:3px;">';
	}

	private desktopHtml(): string
	{
		const icon = (act: string, label: string, glyph: string) =>
			'<div data-act="' + act + '" style="width:130px;cursor:pointer;text-align:center;">'
			+ '<div style="width:84px;height:84px;margin:0 auto;border-radius:20px;background:' + PANEL + ';border:2px solid ' + PINK + ';box-shadow:0 0 18px ' + PINK + '66;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:900;color:' + PINK + ';">' + glyph + '</div>'
			+ '<div style="margin-top:8px;font-size:13px;">' + label + '</div></div>';
		return '<div style="display:flex;gap:30px;padding:20px;">' + icon('profit', 'Profit &amp; Income', '$') + icon('vault', 'Vault', '&#9635;') + '</div>'
			+ '<div style="position:absolute;right:28px;bottom:60px;text-align:right;opacity:0.35;font-size:54px;font-weight:900;letter-spacing:8px;color:' + PINK + ';">' + esc(this.c().name) + '</div>';
	}

	private profitHtml(c: any): string
	{
		const L = c.ledger || { days: {}, total: { fees: 0, drinks: 0, entries: 0, drinksSold: 0 }, expenses: [] };
		const today = this.clubs.day();
		let rows = '';
		for (let d = today; d > today - 14; d--)
		{
			const x = L.days[String(d)] || { fees: 0, drinks: 0, entries: 0, drinksSold: 0 };
			const tot = x.fees + x.drinks + (x.tips || 0) + (x.dances || 0);   // [M] VIP dancer tips, [N] private dances count as income
			rows += '<tr style="border-bottom:1px solid ' + LINE + ';' + (d === today ? 'color:' + PINK2 + ';' : '') + '"><td style="padding:6px 8px;">Day ' + (d + 1) + (d === today ? ' (today)' : '') + '</td>'
				+ '<td style="text-align:right;padding:6px 8px;">' + money(x.fees) + ' <span style="opacity:0.5">(' + x.entries + ')</span></td>'
				+ '<td style="text-align:right;padding:6px 8px;">' + money(x.drinks) + ' <span style="opacity:0.5">(' + x.drinksSold + ')</span></td>'
				+ '<td style="text-align:right;padding:6px 8px;font-weight:bold;">' + money(tot) + '</td></tr>';
		}
		const T = L.total;
		const income = T.fees + T.drinks + (T.tips || 0) + (T.dances || 0);   // [M] [N]
		let exp = 0;
		for (let i = 0; i < (L.expenses || []).length; i++) exp += L.expenses[i].amount || 0;
		const card = (label: string, val: string, col?: string) => '<div style="flex:1;min-width:150px;padding:12px 14px;border-radius:10px;background:' + PANEL + ';border:1px solid ' + LINE + ';"><div style="font-size:11px;letter-spacing:2px;opacity:0.7;">' + label + '</div><div style="font-size:22px;font-weight:900;margin-top:4px;color:' + (col || TEXT) + ';">' + val + '</div></div>';
		return '<div style="font-size:20px;font-weight:900;letter-spacing:3px;color:' + PINK + ';margin-bottom:12px;">PROFIT &amp; INCOME</div>'
			+ '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:16px;">'
			+ card('ENTRY FEES (TOTAL)', money(T.fees)) + card('DRINKS (TOTAL)', money(T.drinks)) + card('VIP (TIPS + DANCES)', money((T.tips || 0) + (T.dances || 0))) + card('INCOME', money(income), PINK2)
			+ card('EXPENSES', money(exp)) + card('NET', money(income - exp), income - exp >= 0 ? '#7dffb0' : '#ff4f6a') + '</div>'
			+ '<table style="width:100%;border-collapse:collapse;font-size:13px;"><tr style="opacity:0.7;font-size:11px;letter-spacing:1px;"><th style="text-align:left;padding:6px 8px;">DAY</th><th style="text-align:right;padding:6px 8px;">ENTRY FEES</th><th style="text-align:right;padding:6px 8px;">DRINKS</th><th style="text-align:right;padding:6px 8px;">TOTAL</th></tr>' + rows + '</table>'
			+ '<div style="margin-top:12px;font-size:12px;opacity:0.6;">Expenses (staff, stock, rent) are not tracked yet.</div>';
	}

	private vaultHtml(c: any): string
	{
		const st = c.vaultState;
		const v = c.shell && c.shell.vault;
		const open = !!(v && v.isOpen);
		let items = '';
		if (!st.items.length) items = '<div style="padding:22px;text-align:center;opacity:0.65;border:1px dashed ' + LINE + ';border-radius:10px;">The vault is empty.</div>';
		else
		{
			let total = 0;
			for (let i = 0; i < st.items.length; i++)
			{
				const it = st.items[i];
				const val = (it.value || 0) * (it.qty || 1);
				total += val;
				items += '<div style="display:flex;justify-content:space-between;padding:6px 8px;border-bottom:1px solid ' + LINE + ';font-size:13px;"><span>' + esc(it.name || it.kind) + (it.qty > 1 ? ' x' + it.qty : '') + '</span><span>' + money(val) + '</span></div>';
			}
			items += '<div style="display:flex;justify-content:space-between;padding:8px;font-weight:bold;color:' + PINK2 + ';"><span>Total value</span><span>' + money(total) + '</span></div>';
		}
		const w = this.feedW(), h = this.feedH();
		return '<div style="font-size:20px;font-weight:900;letter-spacing:3px;color:' + PINK + ';margin-bottom:12px;">VAULT</div>'
			+ '<div style="display:flex;gap:18px;flex-wrap:wrap;">'
			+ '<div style="flex:1;min-width:300px;">'
			+ '<div style="position:relative;border-radius:10px;overflow:hidden;border:1px solid ' + LINE + ';background:#000;">'
			+ '<canvas data-feed width="' + w + '" height="' + h + '" style="display:block;width:100%;aspect-ratio:' + w + '/' + h + ';image-rendering:pixelated;filter:saturate(0.6) contrast(1.15);"></canvas>'
			+ '<div style="position:absolute;left:8px;top:6px;font-size:11px;font-family:monospace;color:#ff4f6a;">&#9679; REC  CAM-V1</div>'
			+ '<div data-feedtime style="position:absolute;right:8px;top:6px;font-size:11px;font-family:monospace;opacity:0.85;"></div></div>'
			+ '<div style="margin-top:10px;font-size:13px;">Door: <b style="color:' + (st.locked ? '#ff4f6a' : '#7dffb0') + ';">' + (st.locked ? 'LOCKED' : 'UNLOCKED') + '</b>, ' + (open ? 'open' : 'closed') + '</div>'
			+ '<div style="margin-top:8px;display:flex;gap:8px;">'
			+ (st.locked ? '<button data-act="unlock" style="' + this.btn(true) + '">Unlock</button>' : '<button data-act="lock" style="' + this.btn(true) + '">Lock</button>')
			+ '</div></div>'
			+ '<div style="flex:1;min-width:260px;">'
			+ '<div style="font-size:12px;letter-spacing:2px;opacity:0.7;margin-bottom:6px;">CONTENTS</div>' + items
			+ '<div style="margin-top:18px;padding:12px;border-radius:10px;background:' + PANEL + ';border:1px solid ' + LINE + ';">'
			+ '<div style="font-size:12px;letter-spacing:2px;opacity:0.7;margin-bottom:8px;">CHANGE PIN</div>'
			+ '<div style="display:flex;flex-direction:column;gap:6px;">' + this.input('cur', 'Current PIN') + this.input('new', 'New PIN (4-8)') + this.input('new2', 'Repeat new PIN', 'pin') + '</div>'
			+ '<div style="margin-top:8px;display:flex;gap:8px;"><button data-act="pin" style="' + this.btn(true) + '">Change PIN</button><button data-act="reset" style="' + this.btn(false) + '">Reset PIN to 12345</button></div>'
			+ '</div></div></div>';
	}

	private val(name: string): string
	{
		try { const el = this.root.querySelector('[data-in="' + name + '"]'); return el ? String(el.value || '').trim() : ''; } catch (e) { return ''; }
	}

	private note(t: string, err?: boolean): void { this.msg = t; this.msgErr = !!err; }

	private act(a: string): void
	{
		if (!a) return;
		this.msg = '';
		switch (a)
		{
			case 'power': this.close(); return;
			case 'home': this.app = ''; this.stopFeed(); break;
			case 'profit': this.app = 'profit'; this.stopFeed(); break;
			case 'vault': this.app = 'vault'; break;
			case 'lock': this.clubs.setLocked(this.club, true); this.note('Vault locked.'); break;
			case 'unlock': this.clubs.setLocked(this.club, false); this.note('Vault unlocked. Open the door at the vault.'); break;
			case 'pin':
			{
				const cur = this.val('cur'), n1 = this.val('new'), n2 = this.val('new2');
				if (n1 !== n2) { this.note('The new PINs do not match.', true); break; }
				const r = this.clubs.changePin(this.club, cur, n1);
				if (r === true) this.note('PIN changed.'); else this.note(String(r), true);
				break;
			}
			case 'reset':
				if (typeof window !== 'undefined' && window.confirm && !window.confirm('Reset the vault PIN to 12345?')) return;
				this.clubs.resetPin(this.club); this.note('PIN reset to 12345.');
				break;
			default: return;
		}
		this.render();
	}

	private clockText(): string
	{
		const h = this.core.gameHour ? this.core.gameHour() : 0;
		const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
		return 'Day ' + (this.clubs.day() + 1) + '  ' + ((hh % 12) || 12) + ':' + (mm < 10 ? '0' : '') + mm + (hh < 12 ? ' AM' : ' PM');
	}

	// ------------------------------------------------------------------ frame

	public update(dt: number): void
	{
		if (!this.isOpen) return;
		if (this.bootT > 0)
		{
			this.bootT -= dt;
			if (this.bootT < 0) this.bootT = 0;
			this.render();
			return;
		}
		this.clockAcc += dt;
		if (this.clockAcc > 1)
		{
			this.clockAcc = 0;
			try { const el = this.root && this.root.querySelector('[data-clock]'); if (el) el.textContent = this.clockText(); } catch (e) { /* ignore */ }
		}
		if (this.app === 'vault')
		{
			this.feedAcc += dt;
			const fps = Math.max(1, Math.min(15, this.clubs.cfg.vaultCameraFps || 5));
			if (this.feedAcc >= 1 / fps) { this.feedAcc = 0; this.drawFeed(); }
		}
	}

	// ------------------------------------------------------------------ camera feed

	private feedW(): number { return Math.max(64, Math.min(512, Math.round(this.clubs.cfg.vaultCameraWidth || 192))); }
	private feedH(): number { return Math.max(48, Math.min(384, Math.round(this.clubs.cfg.vaultCameraHeight || 128))); }

	private attachFeed(): void
	{
		const w = this.feedW(), h = this.feedH();
		if (!this.rt || this.rt.width !== w || this.rt.height !== h)
		{
			this.stopFeed();
			this.rt = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: false });
			this.pixels = new Uint8Array(w * h * 4);
			this.img = null;
		}
		if (!this.cam) this.cam = new THREE.PerspectiveCamera(70, w / h, 0.05, 45);
		this.feedAcc = 1;
		this.drawFeed();
	}

	private stopFeed(): void
	{
		const c = this.c();
		if (c && c.shell) c.shell.feedForce = 0;
		if (this.rt) { try { this.rt.dispose(); } catch (e) { /* ignore */ } }
		this.rt = null;
		this.pixels = null;
		this.img = null;
	}

	private drawFeed(): void
	{
		const c = this.c();
		const w: any = this.core.w;
		const renderer: any = w.renderer;
		if (!c || !c.shell || !this.rt || !renderer || !this.root) return;
		const cv = this.root.querySelector('[data-feed]');
		if (!cv) return;
		const a = c.shell.a;
		if (!a.camPos || !a.camTarget) return;
		const cam = this.cam;
		cam.position.set(a.camPos.x, a.camPos.y, a.camPos.z);
		cam.lookAt(a.camTarget.x, a.camTarget.y, a.camTarget.z);
		cam.updateMatrixWorld(true);
		// floor 4 must be visible for the render; restore whatever the club runtime had
		const g = c.shell.groups[3];
		const wasVis = g.visible;
		g.visible = true;
		const prevTarget = renderer.getRenderTarget ? renderer.getRenderTarget() : null;
		const sm = renderer.shadowMap;
		const prevAuto = sm ? sm.autoUpdate : true;
		try
		{
			if (sm) sm.autoUpdate = false;
			renderer.setRenderTarget(this.rt);
			renderer.clear();
			renderer.render(w.graphicsWorld, cam);
			renderer.readRenderTargetPixels(this.rt, 0, 0, this.rt.width, this.rt.height, this.pixels);
		}
		catch (e) { /* context lost / headless */ }
		finally
		{
			try { renderer.setRenderTarget(prevTarget); } catch (e) { /* ignore */ }
			if (sm) sm.autoUpdate = prevAuto;
			g.visible = wasVis;
		}
		try
		{
			const ctx2 = cv.getContext('2d');
			const W = this.rt.width, H = this.rt.height;
			if (!this.img) this.img = ctx2.createImageData(W, H);
			const src = this.pixels, dst = this.img.data;
			for (let y = 0; y < H; y++)
			{
				const so = (H - 1 - y) * W * 4, d0 = y * W * 4;
				for (let x = 0; x < W * 4; x++) dst[d0 + x] = src[so + x];
			}
			ctx2.putImageData(this.img, 0, 0);
			const tEl = this.root.querySelector('[data-feedtime]');
			if (tEl) tEl.textContent = this.clockText();
			this.stats.feedFrames++;
		}
		catch (e) { /* ignore */ }
	}
}
