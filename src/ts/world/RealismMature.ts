/*
 * RealismMature.ts  [N]
 * ---------------------
 * The "Mature content (18+)" gate. Off by default. Turning it on the first time asks once:
 *   "This enables suggestive adult club content. Confirm you are 18 or older."
 * Only what the gate unlocks: the private lap / pole dance offers in the club VIP rooms
 * (RealismVipDance.ts). Everything stays non-explicit (dancers fully clothed, no nudity, no sexual acts).
 *
 * config (realism-config.js): mature: { enabled: false, requireConfirm: true }
 * localStorage 'realism.mature.v1' = { v: 1, enabled: boolean, confirmed: boolean }  (wins over the config once set)
 * Shared: (world as any).realismMature = this gate:
 *   .enabled                 current state
 *   .request(on, done?)      on: asks for the 18+ confirm when it hasn't been confirmed yet ('pending'), else 'on'; off: 'off'
 *   .answer(yes)             answers a pending confirm (the dialog's buttons call it; tests too)
 *   .onChange(fn)            fn(enabled) after every change
 * The dialog uses realismSetUIBlocking('mature', on) while it is open.
 */

export const MATURE_LS = 'realism.mature.v1';
export const MATURE_DEFAULTS = { enabled: false, requireConfirm: true };
export const MATURE_CONFIRM_TEXT = 'This enables suggestive adult club content. Confirm you are 18 or older.';
const OWNER = 'mature';

function lsGet(key: string): any
{
	try { if (typeof localStorage === 'undefined') return null; const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
	catch (e) { return null; }
}
function lsSet(key: string, v: any): void
{
	try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* quota / private mode */ }
}

export class MatureGate
{
	public cfg: { enabled: boolean; requireConfirm: boolean };
	public enabled = false;
	public confirmed = false;
	public pending = false;
	public stats = { asked: 0, confirmed: 0, declined: 0, changes: 0 };
	private world: any;
	private done: (on: boolean) => void = null;
	private listeners: ((on: boolean) => void)[] = [];
	private el: HTMLElement = null;

	constructor(world: any, cfg?: any)
	{
		this.world = world || {};
		const c = cfg && typeof cfg === 'object' ? cfg : {};
		this.cfg = { enabled: c.enabled === true, requireConfirm: c.requireConfirm !== false };
		const s = lsGet(MATURE_LS);
		if (s && s.v === 1)
		{
			this.confirmed = s.confirmed === true;
			this.enabled = s.enabled === true && (this.confirmed || !this.cfg.requireConfirm);
		}
		else this.enabled = this.cfg.enabled && !this.cfg.requireConfirm;   // a config default of "on" still needs the confirm once
	}

	public onChange(fn: (on: boolean) => void): void { if (typeof fn === 'function') this.listeners.push(fn); }

	/** Turns the gate on (asking once for the 18+ confirm) or off. */
	public request(on: boolean, done?: (on: boolean) => void): string
	{
		if (!on) { this.set(false); if (done) done(false); return 'off'; }
		if (this.enabled) { if (done) done(true); return 'on'; }
		if (this.confirmed || !this.cfg.requireConfirm) { this.set(true); if (done) done(true); return 'on'; }
		this.done = done || null;
		if (!this.pending) { this.pending = true; this.stats.asked++; this.showDialog(); }
		return 'pending';
	}

	/** Answers the pending 18+ confirm. */
	public answer(yes: boolean): void
	{
		if (!this.pending) return;
		this.pending = false;
		this.hideDialog();
		if (yes) { this.confirmed = true; this.stats.confirmed++; this.set(true); }
		else { this.stats.declined++; this.save(); }
		const d = this.done;
		this.done = null;
		if (d) { try { d(this.enabled); } catch (e) { /* ignore */ } }
	}

	private set(on: boolean): void
	{
		const changed = this.enabled !== on;
		this.enabled = on;
		this.save();
		if (!changed) return;
		this.stats.changes++;
		for (let i = 0; i < this.listeners.length; i++) { try { this.listeners[i](on); } catch (e) { console.warn('[Realism] mature listener failed', e); } }
	}

	private save(): void { lsSet(MATURE_LS, { v: 1, enabled: this.enabled, confirmed: this.confirmed }); }

	private block(on: boolean): void
	{
		const w = this.world;
		try { if (w && typeof w.realismSetUIBlocking === 'function') w.realismSetUIBlocking(OWNER, on); } catch (e) { /* ignore */ }
	}

	private showDialog(): void
	{
		this.block(true);
		if (typeof document === 'undefined' || !document.createElement || !document.body) return;   // headless: answer() from code
		try
		{
			const el = document.createElement('div');
			el.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.6);font:15px/1.5 system-ui,sans-serif;color:#fff';
			el.innerHTML = '<div style="max-width:420px;padding:22px 24px;border-radius:14px;background:#1a0c16;border:1px solid rgba(255,60,170,0.6);box-shadow:0 10px 40px rgba(0,0,0,0.6)">'
				+ '<div style="font-weight:800;font-size:17px;margin-bottom:8px">Mature content (18+)</div>'
				+ '<div style="opacity:.9;margin-bottom:18px">' + MATURE_CONFIRM_TEXT + '</div>'
				+ '<div style="display:flex;gap:10px;justify-content:flex-end">'
				+ '<button data-a="no" style="padding:8px 14px;border-radius:8px;border:1px solid #666;background:#2a2a2a;color:#fff;cursor:pointer">Cancel</button>'
				+ '<button data-a="yes" style="padding:8px 14px;border-radius:8px;border:0;background:#ff3aa8;color:#fff;font-weight:700;cursor:pointer">I am 18 or older</button></div></div>';
			el.addEventListener('click', (ev: any) =>
			{
				const a = ev && ev.target && ev.target.getAttribute ? ev.target.getAttribute('data-a') : null;
				if (a === 'yes') this.answer(true);
				else if (a === 'no' || ev.target === el) this.answer(false);
			});
			document.body.appendChild(el);
			this.el = el;
		}
		catch (e) { /* no DOM */ }
	}

	private hideDialog(): void
	{
		if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
		this.el = null;
		this.block(false);
	}
}

/** The world's gate (made on first use: the Settings menu and the clubs share it). */
export function getMature(world: any, cfg?: any): MatureGate
{
	const w = world || {};
	if (w.realismMature instanceof MatureGate) return w.realismMature;
	let c = cfg;
	if (!c) { try { c = (w.realismSettings && w.realismSettings.mature) || ((typeof window !== 'undefined' && (window as any).REALISM_CONFIG) ? (window as any).REALISM_CONFIG.mature : null); } catch (e) { c = null; } }
	const g = new MatureGate(w, c);
	w.realismMature = g;
	return g;
}
