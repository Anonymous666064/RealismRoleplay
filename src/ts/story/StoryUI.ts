/*
 * StoryUI.ts  [Q]
 * ---------------
 * The story's on-screen parts, all plain DOM (cheap, no canvas): dialogue box, choices, stage-direction
 * captions, letterbox bars, fade, title cards ("THREE YEARS LATER", chapter titles), the objectives panel
 * (top right, O toggles it, only during missions), the distance line of the current destination, the phone
 * call overlay and the mission / chapter cards. Every element is created on first use; text is only written
 * when it changes. The public fields mirror what is on screen (used by the headless tests).
 */

import { StoryObjective } from './StoryTypes';

function hasDom(): boolean { return typeof document !== 'undefined' && !!document && typeof (document as any).createElement === 'function' && !!(document as any).body; }

const CSS = `
#rr-story-ui{position:fixed;inset:0;pointer-events:none;z-index:59;font-family:system-ui,-apple-system,'Segoe UI',sans-serif}
#rr-story-ui .sd-lb{position:absolute;left:0;right:0;height:0;background:#000;transition:height .6s ease}
#rr-story-ui .sd-lb.t{top:0}#rr-story-ui .sd-lb.b{bottom:0}
#rr-story-ui .sd-fade{position:absolute;inset:0;background:#000;opacity:0}
#rr-story-ui .sd-dlg{position:absolute;left:50%;bottom:9%;transform:translateX(-50%);max-width:min(760px,92vw);min-width:min(420px,86vw);padding:12px 18px 10px;border-radius:12px;background:rgba(8,10,16,.78);color:#f4f1ea;display:none;pointer-events:auto;cursor:pointer}
#rr-story-ui .sd-dlg .n{font:700 13px/1.2 inherit;letter-spacing:1.2px;text-transform:uppercase;color:#f1c40f;margin-bottom:5px}
#rr-story-ui .sd-dlg .x{font:17px/1.45 inherit}
#rr-story-ui .sd-dlg .h{font:11px/1 inherit;opacity:.55;text-align:right;margin-top:6px}
#rr-story-ui .sd-dlg.walk{background:rgba(8,10,16,.55);pointer-events:none}
#rr-story-ui .sd-dlg.walk .h{display:none}
#rr-story-ui .sd-cap{position:absolute;left:50%;bottom:22%;transform:translateX(-50%);max-width:80vw;color:#e9e4d6;font:italic 16px/1.4 inherit;text-shadow:0 1px 3px #000;opacity:0;transition:opacity .5s;text-align:center}
#rr-story-ui .sd-ch{position:absolute;left:50%;bottom:9%;transform:translateX(-50%);display:none;flex-direction:column;gap:6px;pointer-events:auto;min-width:min(420px,88vw)}
#rr-story-ui .sd-ch .p{color:#f4f1ea;font:600 14px/1.3 inherit;text-shadow:0 1px 3px #000;margin-bottom:2px}
#rr-story-ui .sd-ch button{all:unset;cursor:pointer;padding:9px 14px;border-radius:10px;background:rgba(8,10,16,.78);color:#f4f1ea;font:15px/1.3 inherit;border:1px solid rgba(255,255,255,.12)}
#rr-story-ui .sd-ch button.sel,#rr-story-ui .sd-ch button:hover{border-color:#f1c40f;color:#fff}
#rr-story-ui .sd-ch button b{color:#f1c40f;margin-right:8px}
#rr-story-ui .sd-title{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#f4f1ea;opacity:0;transition:opacity .8s}
#rr-story-ui .sd-title .a{font:700 clamp(26px,4.5vw,52px)/1.1 Georgia,serif;letter-spacing:4px;text-shadow:0 2px 12px #000;text-align:center}
#rr-story-ui .sd-title .b{font:16px/1.4 inherit;letter-spacing:2px;margin-top:10px;opacity:.85;text-transform:uppercase}
#rr-story-ui .sd-obj{position:absolute;right:16px;top:118px;width:min(300px,42vw);padding:10px 12px;border-radius:10px;background:rgba(8,10,16,.6);color:#eef2f8;font:13px/1.45 inherit;display:none}
#rr-story-ui .sd-obj .t{font:700 12px/1.3 inherit;letter-spacing:1px;text-transform:uppercase;color:#f1c40f;margin-bottom:6px}
#rr-story-ui .sd-obj .o{display:flex;gap:7px;align-items:flex-start;margin:3px 0}
#rr-story-ui .sd-obj .o i{flex:0 0 12px;height:12px;margin-top:3px;border:1.5px solid #cfd6e0;border-radius:3px;box-sizing:border-box}
#rr-story-ui .sd-obj .o.d{opacity:.55;text-decoration:line-through}
#rr-story-ui .sd-obj .o.d i{background:#f1c40f;border-color:#f1c40f}
#rr-story-ui .sd-obj .o .opt{opacity:.6;font-style:italic}
#rr-story-ui .sd-obj .k{font:10px/1 inherit;opacity:.45;margin-top:6px}
#rr-story-ui .sd-dist{position:absolute;left:50%;top:12px;transform:translateX(-50%);padding:4px 12px;border-radius:12px;background:rgba(8,10,16,.55);color:#f1c40f;font:600 13px/1.4 inherit;display:none}
#rr-story-ui .sd-phone{position:absolute;right:24px;bottom:90px;width:230px;height:420px;border-radius:30px;background:#0d0f14;border:3px solid #2a2d35;box-shadow:0 10px 40px rgba(0,0,0,.6);color:#fff;display:none;flex-direction:column;align-items:center;padding:46px 16px 24px;box-sizing:border-box;pointer-events:auto}
#rr-story-ui .sd-phone .c{font:600 20px/1.2 inherit;margin-top:24px;text-align:center}
#rr-story-ui .sd-phone .s{font:13px/1.2 inherit;opacity:.65;margin-top:6px}
#rr-story-ui .sd-phone .num{font:600 26px/1.2 inherit;letter-spacing:3px;margin-top:40px}
#rr-story-ui .sd-phone button{all:unset;cursor:pointer;margin-top:auto;padding:12px 20px;border-radius:24px;background:#27ae60;font:600 14px/1 inherit;text-align:center}
#rr-story-ui .sd-phone.shake{animation:sdshake .12s infinite}
@keyframes sdshake{0%{transform:translate(0,0)}25%{transform:translate(-2px,1px)}50%{transform:translate(2px,-1px)}75%{transform:translate(-1px,-1px)}}
#rr-story-ui .sd-card{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);min-width:min(380px,86vw);padding:22px 26px;border-radius:14px;background:rgba(8,10,16,.86);color:#f4f1ea;text-align:center;opacity:0;transition:opacity .6s;pointer-events:none}
#rr-story-ui .sd-card .k{font:600 12px/1 inherit;letter-spacing:2.5px;text-transform:uppercase;color:#f1c40f}
#rr-story-ui .sd-card .t{font:700 26px/1.2 Georgia,serif;margin:10px 0 6px}
#rr-story-ui .sd-card .l{font:14px/1.5 inherit;opacity:.85;white-space:pre-line}
#rr-story-ui .sd-menu{position:fixed;inset:0;z-index:80;background:rgba(4,6,10,.82);display:flex;align-items:center;justify-content:center;pointer-events:auto}
#rr-story-ui .sd-menu .w{width:min(520px,92vw);max-height:84vh;overflow:auto;padding:20px;border-radius:14px;background:#11141b;color:#f4f1ea}
#rr-story-ui .sd-menu h3{margin:0 0 12px;font:700 20px/1.2 Georgia,serif}
#rr-story-ui .sd-menu .chp{margin:12px 0 4px;font:600 12px/1 inherit;letter-spacing:1.5px;text-transform:uppercase;color:#f1c40f}
#rr-story-ui .sd-menu button{all:unset;display:block;box-sizing:border-box;width:100%;cursor:pointer;padding:9px 12px;margin:4px 0;border-radius:8px;background:#1b1f29;font:14px/1.3 inherit}
#rr-story-ui .sd-menu button:hover{background:#262c3a}
#rr-story-ui .sd-menu button[disabled]{opacity:.4;cursor:default}
`;

export class StoryUI
{
	// mirrors of what is on screen (tests)
	public dialogue: { who: string; name: string; text: string; walk: boolean } = null;
	public choices: string[] = null;
	public choiceSel = 0;
	public captionText = '';
	public letterboxOn = false;
	public fadeLevel = 0;
	public titleText = '';
	public objectivesVisible = true;
	public objectivesText = '';
	public distanceText = '';
	public phoneState = '';          // '' | 'dial' | 'ringing' | 'calling' | 'connected'
	public cardText = '';
	public menuOpen = false;

	private root: any = null;
	private els: { [k: string]: any } = {};
	private capTimer: any = null;
	private cardTimer: any = null;
	private titleTimer: any = null;
	private lastObj = '';
	public onChoiceClick: (i: number) => void = null;
	public onDialogueClick: () => void = null;
	public onPhoneButton: () => void = null;

	private ensure(): boolean
	{
		if (this.root) return true;
		if (!hasDom()) return false;
		const d: any = document;
		const st = d.createElement('style');
		st.textContent = CSS;
		(d.head || d.body).appendChild(st);
		const r = d.createElement('div');
		r.id = 'rr-story-ui';
		const mk = (cls: string, html?: string) => { const e = d.createElement('div'); e.className = cls; if (html) e.innerHTML = html; r.appendChild(e); return e; };
		this.els.lbT = mk('sd-lb t'); this.els.lbB = mk('sd-lb b');
		this.els.cap = mk('sd-cap');
		this.els.obj = mk('sd-obj');
		this.els.dist = mk('sd-dist');
		this.els.dlg = mk('sd-dlg', '<div class="n"></div><div class="x"></div><div class="h">E / Space / click: next \u00b7 hold Tab: fast-forward</div>');
		this.els.ch = mk('sd-ch');
		this.els.phone = mk('sd-phone', '<div class="s">&nbsp;</div><div class="c"></div><div class="num"></div><div class="s st"></div><button></button>');
		this.els.title = mk('sd-title', '<div class="a"></div><div class="b"></div>');
		this.els.card = mk('sd-card', '<div class="k"></div><div class="t"></div><div class="l"></div>');
		this.els.fade = mk('sd-fade');
		d.body.appendChild(r);
		this.root = r;
		this.els.dlg.addEventListener('click', (e: any) => { if (e && e.preventDefault) e.preventDefault(); if (this.onDialogueClick) this.onDialogueClick(); });
		const pb = this.els.phone.querySelector ? this.els.phone.querySelector('button') : null;
		if (pb) pb.addEventListener('click', (e: any) => { if (e && e.preventDefault) e.preventDefault(); if (this.onPhoneButton) this.onPhoneButton(); });
		return true;
	}

	private q(el: any, sel: string): any { return el && el.querySelector ? el.querySelector(sel) : null; }

	// ------------------------------------------------------------------ dialogue

	public showLine(who: string, name: string, text: string, walk: boolean): void
	{
		this.dialogue = { who: who, name: name, text: text, walk: walk };
		if (!this.ensure()) return;
		const e = this.els.dlg;
		e.className = 'sd-dlg' + (walk ? ' walk' : '');
		const n = this.q(e, '.n'), x = this.q(e, '.x'), h = this.q(e, '.h');
		if (n) n.textContent = name;
		if (x) x.textContent = text;
		if (h) h.style.display = walk ? 'none' : '';
		e.style.display = 'block';
	}

	public hideLine(): void
	{
		this.dialogue = null;
		if (this.root) this.els.dlg.style.display = 'none';
	}

	public showChoices(labels: string[], prompt: string): void
	{
		this.choices = labels.slice();
		this.choiceSel = 0;
		if (!this.ensure()) return;
		const e = this.els.ch;
		while (e.firstChild) e.removeChild(e.firstChild);
		const d: any = document;
		if (prompt) { const p = d.createElement('div'); p.className = 'p'; p.textContent = prompt; e.appendChild(p); }
		for (let i = 0; i < labels.length; i++)
		{
			const b = d.createElement('button');
			b.innerHTML = '<b>' + (i + 1) + '</b>';
			b.appendChild(d.createTextNode ? d.createTextNode(labels[i]) : labels[i]);
			if (i === 0) b.className = 'sel';
			const idx = i;
			b.addEventListener('click', (ev: any) => { if (ev && ev.preventDefault) ev.preventDefault(); if (this.onChoiceClick) this.onChoiceClick(idx); });
			e.appendChild(b);
		}
		e.style.display = 'flex';
	}

	public moveChoice(delta: number): void
	{
		if (!this.choices) return;
		const n = this.choices.length;
		this.choiceSel = (this.choiceSel + delta + n) % n;
		if (!this.root) return;
		const bs = this.els.ch.querySelectorAll ? this.els.ch.querySelectorAll('button') : [];
		for (let i = 0; i < bs.length; i++) bs[i].className = i === this.choiceSel ? 'sel' : '';
	}

	public hideChoices(): void
	{
		this.choices = null;
		if (this.root) this.els.ch.style.display = 'none';
	}

	public caption(text: string, seconds: number): void
	{
		this.captionText = text;
		if (this.capTimer) { clearTimeout(this.capTimer); this.capTimer = null; }
		if (!this.ensure()) return;
		this.els.cap.textContent = text;
		this.els.cap.style.opacity = text ? '1' : '0';
		if (text && seconds > 0) this.capTimer = setTimeout(() => { this.captionText = ''; if (this.els.cap) this.els.cap.style.opacity = '0'; this.capTimer = null; }, seconds * 1000);
	}

	// ------------------------------------------------------------------ screen

	public letterbox(on: boolean): void
	{
		this.letterboxOn = on;
		if (!this.ensure()) return;
		const h = on ? '11vh' : '0';
		this.els.lbT.style.height = h; this.els.lbB.style.height = h;
	}

	public setFade(level: number, color?: string): void
	{
		const v = Math.max(0, Math.min(1, level));
		if (v === this.fadeLevel && !color) return;
		this.fadeLevel = v;
		if (!this.ensure()) return;
		if (color) this.els.fade.style.background = color;
		this.els.fade.style.opacity = String(v);
	}

	public title(text: string, sub: string, seconds: number): void
	{
		this.titleText = text;
		if (this.titleTimer) { clearTimeout(this.titleTimer); this.titleTimer = null; }
		if (!this.ensure()) return;
		const a = this.q(this.els.title, '.a'), b = this.q(this.els.title, '.b');
		if (a) a.textContent = text;
		if (b) b.textContent = sub || '';
		this.els.title.style.opacity = text ? '1' : '0';
		if (text && seconds > 0) this.titleTimer = setTimeout(() => { this.titleText = ''; if (this.els.title) this.els.title.style.opacity = '0'; this.titleTimer = null; }, seconds * 1000);
	}

	/** Mission complete / chapter complete / mission failed card. */
	public card(kicker: string, title: string, lines: string, seconds: number): void
	{
		this.cardText = (kicker + ' | ' + title + (lines ? ' | ' + lines : '')).trim();
		if (this.cardTimer) { clearTimeout(this.cardTimer); this.cardTimer = null; }
		if (!this.ensure()) return;
		const k = this.q(this.els.card, '.k'), t = this.q(this.els.card, '.t'), l = this.q(this.els.card, '.l');
		if (k) k.textContent = kicker; if (t) t.textContent = title; if (l) l.textContent = lines || '';
		this.els.card.style.opacity = '1';
		this.cardTimer = setTimeout(() => { this.cardText = ''; if (this.els.card) this.els.card.style.opacity = '0'; this.cardTimer = null; }, Math.max(1, seconds) * 1000);
	}

	// ------------------------------------------------------------------ objectives

	public renderObjectives(title: string, list: StoryObjective[], show: boolean): void
	{
		let txt = '';
		if (show && list && list.length)
		{
			txt = title;
			for (let i = 0; i < list.length; i++) { const o = list[i]; txt += '\n' + (o.done ? '[x] ' : '[ ] ') + o.text + (o.optional ? ' (optional)' : ''); }
		}
		const visible = !!txt && this.objectivesVisible;
		const key = (visible ? '1' : '0') + txt;
		this.objectivesText = txt;
		if (key === this.lastObj) return;
		this.lastObj = key;
		if (!this.ensure()) return;
		const e = this.els.obj;
		if (!visible) { e.style.display = 'none'; return; }
		const esc = (s: string) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
		let html = '<div class="t">' + esc(title) + '</div>';
		for (let i = 0; i < list.length; i++)
		{
			const o = list[i];
			html += '<div class="o' + (o.done ? ' d' : '') + '"><i></i><span>' + esc(o.text) + (o.optional ? ' <span class="opt">(optional)</span>' : '') + '</span></div>';
		}
		html += '<div class="k">O: hide</div>';
		e.innerHTML = html;
		e.style.display = 'block';
	}

	public toggleObjectives(): void { this.objectivesVisible = !this.objectivesVisible; this.lastObj = ''; }

	public distance(text: string): void
	{
		if (text === this.distanceText) return;
		this.distanceText = text;
		if (!this.ensure()) return;
		this.els.dist.textContent = text;
		this.els.dist.style.display = text ? 'block' : 'none';
	}

	// ------------------------------------------------------------------ phone

	public phone(state: string, caller: string, status: string, number: string, button: string, shake: boolean): void
	{
		this.phoneState = state;
		if (!this.ensure()) return;
		const e = this.els.phone;
		if (!state) { e.style.display = 'none'; e.className = 'sd-phone'; return; }
		e.style.display = 'flex';
		e.className = 'sd-phone' + (shake ? ' shake' : '');
		const c = this.q(e, '.c'), st = this.q(e, '.st'), n = this.q(e, '.num'), b = this.q(e, 'button');
		if (c) c.textContent = caller;
		if (st) st.textContent = status;
		if (n) n.textContent = number || '';
		if (b) { b.textContent = button || ''; b.style.display = button ? '' : 'none'; }
	}

	// ------------------------------------------------------------------ mission select (start screen)

	/** entries: { chapter, id, title, state: 'done' | 'next' | 'locked' }. onPick(id | '' for continue). */
	public missionMenu(entries: { chapter: number; chapterTitle: string; id: string; title: string; state: string }[], onPick: (id: string) => void, onClose: () => void, extra?: { label: string; id: string }[]): void
	{
		if (!this.ensure()) { this.menuOpen = true; return; }
		this.closeMenu();
		const d: any = document;
		const m = d.createElement('div'); m.className = 'sd-menu';
		const w = d.createElement('div'); w.className = 'w'; m.appendChild(w);
		const h = d.createElement('h3'); h.textContent = 'Story Mode: No Turning Back'; w.appendChild(h);
		const add = (label: string, fn: () => void, dis?: boolean) => { const b = d.createElement('button'); b.textContent = label; if (dis) b.setAttribute('disabled', 'disabled'); else b.addEventListener('click', (e: any) => { if (e && e.preventDefault) e.preventDefault(); fn(); }); w.appendChild(b); return b; };
		add('Continue', () => onPick(''));
		if (extra) for (const x of extra) add(x.label, () => onPick(x.id));
		let ch = -1;
		for (const en of entries)
		{
			if (en.chapter !== ch) { ch = en.chapter; const t = d.createElement('div'); t.className = 'chp'; t.textContent = 'Chapter ' + ch + (en.chapterTitle ? ': ' + en.chapterTitle : ''); w.appendChild(t); }
			add((en.state === 'done' ? '\u2713 Replay: ' : en.state === 'next' ? '\u25B6 ' : '\uD83D\uDD12 ') + en.title, () => onPick(en.id), en.state === 'locked');
		}
		add('Back', () => { this.closeMenu(); onClose(); });
		this.root.appendChild(m);
		this.els.menu = m;
		this.menuOpen = true;
	}

	public closeMenu(): void
	{
		this.menuOpen = false;
		const m = this.els.menu;
		if (m && m.parentNode) m.parentNode.removeChild(m);
		this.els.menu = null;
	}

	/** Clears everything mission related (end of a mission). Cards keep running out their own timers. */
	public reset(): void
	{
		this.hideLine(); this.hideChoices(); this.caption('', 0); this.letterbox(false); this.setFade(0);
		this.title('', '', 0); this.distance(''); this.phone('', '', '', '', '', false);
	}
}
