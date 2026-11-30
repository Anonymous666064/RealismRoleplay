/*
 * RealismConfirm.ts  [Y]
 * ----------------------
 * A small yes / no dialog above every menu (z-index 10060), for destructive actions (New Game, Restart Mission).
 * Headless (no document): onYes runs at once only when `headlessYes` is true (tests), else nothing happens.
 */

let el: any = null;

export function confirmDialog(world: any, text: string, yesLabel: string, onYes: () => void, onNo?: () => void, headlessYes?: boolean): void
{
	if (typeof document === 'undefined' || !document.createElement || !document.body)
	{
		if (headlessYes) onYes(); else if (onNo) onNo();
		return;
	}
	if (!el)
	{
		el = document.createElement('div');
		el.style.cssText = 'position:fixed;inset:0;z-index:10060;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.6);font:15px/1.4 system-ui,sans-serif;color:#eef2f8';
		el.innerHTML = '<div style="width:min(420px,90vw);padding:20px;border-radius:12px;background:#151a23;border:1px solid #2c3444;box-shadow:0 16px 50px rgba(0,0,0,.6)">' +
			'<div class="rrq-t" style="margin-bottom:16px"></div><div style="display:flex;gap:10px;justify-content:flex-end">' +
			'<button class="rrq-no" style="padding:8px 16px;border-radius:8px;border:1px solid #3a4456;background:#1d2430;color:#eef2f8;font:inherit;cursor:pointer">Cancel</button>' +
			'<button class="rrq-yes" style="padding:8px 16px;border-radius:8px;border:0;background:#c0392b;color:#fff;font:inherit;font-weight:700;cursor:pointer"></button></div></div>';
		document.body.appendChild(el);
	}
	el.querySelector('.rrq-t').textContent = text;
	const yes: any = el.querySelector('.rrq-yes'), no: any = el.querySelector('.rrq-no');
	yes.textContent = yesLabel;
	const prevModal = world ? world.realismModalOpen : false;
	const close = () =>
	{
		el.style.display = 'none';
		yes.onclick = null; no.onclick = null; window.removeEventListener('keydown', key, true);
		if (world) world.realismModalOpen = prevModal;
	};
	const key = (ev: any) =>
	{
		if (ev.code !== 'Escape' && ev.code !== 'Enter') return;
		if (ev.preventDefault) ev.preventDefault();
		if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
		close();
		if (ev.code === 'Enter') onYes(); else if (onNo) onNo();
	};
	yes.onclick = (ev: any) => { if (ev && ev.preventDefault) ev.preventDefault(); close(); onYes(); };
	no.onclick = (ev: any) => { if (ev && ev.preventDefault) ev.preventDefault(); close(); if (onNo) onNo(); };
	window.addEventListener('keydown', key, true);
	if (world) world.realismModalOpen = true;
	el.style.display = 'flex';
	try { no.focus(); } catch (e) { /* ignore */ }
}
