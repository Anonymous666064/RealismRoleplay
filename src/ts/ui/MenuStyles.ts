/*
 * MenuStyles.ts  [Z]
 * ------------------
 * CSS for the GTA-style title flow (boot, press start, loading, display setup, main menu, settings
 * window) and the GTA IV-like pause menu, injected once from TS (no change to realismUI.css /
 * index.html). Look from the owner's template (gta6_menu): Anton + Roboto, pink #ff007f / hot pink
 * #ff006e, orange #ff9d00 / #ff8a00, gradient logo, pulsing prompt, Ken Burns background.
 * The pause menu blends GTA IV's muted blue / white tabs with the pink / orange accent.
 * Animations only run on visible screens: every screen is display:none while you play.
 * Text size: --rrz-text on #rr-ui (Display settings), every size below is in em.
 */

const FONT_URL = 'https://fonts.googleapis.com/css2?family=Anton&family=Roboto:wght@300;400;500;700;900&family=Roboto+Mono:wght@400;700&display=swap';

export const MENU_CSS = [
'#rr-ui { --rrz-pink:#ff007f; --rrz-hot:#ff006e; --rrz-orange:#ff9d00; --rrz-sun:#ffb627; --rrz-teal:#00e5ff; --rrz-blue:#8fb4d8; --rrz-text:1; }',
'#rr-ui .rrz-screen { position:absolute; top:0; left:0; right:0; bottom:0; pointer-events:auto; color:#fff; font-family:Roboto, Arial, sans-serif; font-size:calc(16px * var(--rrz-text)); text-shadow:none; overflow:hidden; -webkit-user-select:none; user-select:none; }',
'#rr-ui .rrz-anton { font-family:Anton, Impact, "Arial Narrow Bold", sans-serif; letter-spacing:2px; }',
'#rr-ui .rrz-fill { position:absolute; top:0; left:0; right:0; bottom:0; }',
'@keyframes rrzPulse { 0%,100% { opacity:1; } 50% { opacity:0.45; } }',
'@keyframes rrzKen { 0% { transform:scale(1); } 100% { transform:scale(1.08); } }',
'@keyframes rrzFade { from { opacity:0; transform:scale(1.02); } to { opacity:1; transform:scale(1); } }',
'#rr-ui .rrz-in { animation:rrzFade 0.5s ease both; }',
/* backgrounds */
'#rr-ui .rrz-title { background:#000; }',
'#rr-ui .rrz-bg { position:absolute; top:-4%; left:-4%; right:-4%; bottom:-4%; background:radial-gradient(ellipse at 50% 120%, rgba(255,157,0,0.55) 0%, rgba(255,157,0,0) 45%), radial-gradient(ellipse at 50% 100%, rgba(255,0,127,0.6) 0%, rgba(255,0,127,0) 42%), linear-gradient(180deg, #0a0420 0%, #1a0533 30%, #4a0e5e 55%, #b51e63 76%, #ff8a00 100%); }',
'#rr-ui .rrz-bg-menu { background:linear-gradient(135deg, #1a0b2e 0%, #2d1b4e 30%, #ff007f 70%, #ff9d00 100%); }',
'#rr-ui .rrz-ken { animation:rrzKen 18s ease-out forwards; will-change:transform; }',
'#rr-ui .rrz-sun { position:absolute; left:50%; bottom:9%; width:38vmin; height:38vmin; margin-left:-19vmin; border-radius:50%; background:radial-gradient(circle, #ffe066 0%, #ffb627 35%, #ff6b00 60%, rgba(255,107,0,0) 70%); opacity:0.9; }',
'#rr-ui .rrz-skyline { position:absolute; left:0; right:0; bottom:0; height:22%; background:#08031a; clip-path:polygon(0 100%,0 55%,5% 55%,5% 20%,10% 20%,10% 65%,13% 65%,13% 40%,17% 40%,17% 100%,22% 100%,22% 30%,26% 30%,26% 100%,30% 100%,30% 5%,37% 5%,37% 100%,41% 100%,41% 50%,45% 50%,45% 100%,52% 100%,52% 12%,57% 12%,57% 100%,63% 100%,63% 52%,67% 52%,67% 100%,72% 100%,72% 22%,78% 22%,78% 100%,84% 100%,84% 38%,88% 38%,88% 100%,92% 100%,92% 8%,97% 8%,97% 100%,100% 100%); }',
/* boot */
'#rr-ui .rrz-boot { display:flex; flex-direction:column; align-items:center; justify-content:center; background:#000; }',
'#rr-ui .rrz-boot-logo { font-family:Anton, Impact, sans-serif; font-size:3.4em; letter-spacing:4px; text-align:center; background:linear-gradient(180deg, #fff 0%, var(--rrz-pink) 55%, var(--rrz-orange) 100%); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; animation:rrzPulse 2s infinite; }',
'#rr-ui .rrz-boot-img { max-width:60vw; max-height:40vh; animation:rrzPulse 2s infinite; }',
'#rr-ui .rrz-boot-sub { margin-top:14px; font-size:0.8em; letter-spacing:8px; color:rgba(255,255,255,0.45); text-transform:uppercase; }',
/* logo */
'#rr-ui .rrz-logo { position:relative; z-index:2; text-align:center; text-transform:uppercase; font-family:Anton, Impact, sans-serif; line-height:0.95; }',
'#rr-ui .rrz-logo .rrz-small { display:block; font-size:2.2em; letter-spacing:6px; background:linear-gradient(90deg, #ffe066, var(--rrz-orange) 40%, var(--rrz-pink) 75%, #c14fff); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; filter:drop-shadow(0 0 18px rgba(255,0,127,0.45)); }',
'#rr-ui .rrz-logo .rrz-big { display:block; font-size:8.5em; letter-spacing:-2px; background:linear-gradient(180deg, #ffe066 0%, var(--rrz-sun) 25%, var(--rrz-orange) 50%, var(--rrz-hot) 80%, #8338ec 100%); -webkit-background-clip:text; background-clip:text; -webkit-text-fill-color:transparent; filter:drop-shadow(0 0 25px rgba(255,0,110,0.5)); }',
'#rr-ui .rrz-logo .rrz-sub { display:block; margin-top:6px; font-family:Roboto, Arial, sans-serif; font-weight:300; font-size:1em; letter-spacing:12px; color:var(--rrz-teal); text-shadow:0 0 12px rgba(0,229,255,0.6); }',
'#rr-ui .rrz-logo-img { display:block; margin:0 auto 6px; max-width:50vw; max-height:22vh; }',
/* press start */
'#rr-ui .rrz-press { display:flex; flex-direction:column; align-items:center; justify-content:center; cursor:pointer; }',
'#rr-ui .rrz-prompt { position:relative; z-index:2; margin-top:9vh; display:flex; align-items:center; gap:14px; letter-spacing:3px; text-transform:uppercase; animation:rrzPulse 2s infinite; }',
'#rr-ui .rrz-key { display:inline-flex; align-items:center; height:34px; padding:0 14px; border-radius:4px; background:var(--rrz-hot); font-weight:700; font-size:0.85em; }',
'#rr-ui .rrz-disclaimer { position:absolute; left:10%; right:10%; bottom:24px; z-index:2; text-align:center; font-size:0.7em; color:rgba(255,255,255,0.45); }',
'#rr-ui .rrz-corner { position:absolute; top:24px; right:28px; z-index:2; font-family:"Roboto Mono", monospace; font-size:0.7em; letter-spacing:2px; color:var(--rrz-teal); opacity:0.75; }',
/* loading */
'#rr-ui .rrz-loading { background:#000; }',
'#rr-ui .rrz-load-tl { position:absolute; top:36px; left:46px; z-index:2; font-family:Anton, Impact, sans-serif; font-size:2.2em; letter-spacing:3px; text-shadow:0 0 20px rgba(0,0,0,0.8); }',
'#rr-ui .rrz-load-tr { position:absolute; top:40px; right:46px; z-index:2; text-align:right; font-family:"Roboto Mono", monospace; font-size:0.75em; color:var(--rrz-teal); }',
'#rr-ui .rrz-load-bottom { position:absolute; left:46px; right:46px; bottom:46px; z-index:2; }',
'#rr-ui .rrz-load-row { display:flex; align-items:center; gap:20px; margin-bottom:14px; }',
'#rr-ui .rrz-pct { min-width:130px; font-family:Anton, Impact, sans-serif; font-size:2.4em; letter-spacing:2px; }',
'#rr-ui .rrz-pct-sign { color:var(--rrz-orange); }',
'#rr-ui .rrz-bar { position:relative; flex:1; height:6px; border-radius:3px; overflow:hidden; background:rgba(255,255,255,0.12); }',
'#rr-ui .rrz-bar-fill { position:absolute; left:0; top:0; bottom:0; width:0; background:linear-gradient(90deg, var(--rrz-hot), var(--rrz-orange), var(--rrz-sun)); box-shadow:0 0 12px rgba(255,138,0,0.6); transition:width 0.25s ease; }',
'#rr-ui .rrz-tip { min-height:24px; font-size:0.95em; font-style:italic; color:rgba(255,255,255,0.8); }',
'#rr-ui .rrz-tip:before { content:"\\00bb  "; font-style:normal; color:var(--rrz-teal); }',
/* display setup */
'#rr-ui .rrz-config { display:flex; align-items:center; justify-content:center; background:rgba(5,2,20,0.65); }',
'#rr-ui .rrz-panel { position:relative; z-index:2; width:90%; max-width:540px; padding:40px 46px; border-radius:14px; border:1px solid rgba(255,45,135,0.4); background:rgba(12,6,30,0.9); box-shadow:0 30px 80px rgba(0,0,0,0.7), 0 0 60px rgba(255,0,110,0.15); }',
'#rr-ui .rrz-panel:before, #rr-ui .rrz-window:before { content:""; position:absolute; left:0; right:0; top:0; height:3px; background:linear-gradient(90deg, var(--rrz-teal), var(--rrz-hot), var(--rrz-orange)); }',
'#rr-ui .rrz-h { margin-bottom:8px; text-align:center; font-family:Anton, Impact, sans-serif; font-size:2em; letter-spacing:4px; }',
'#rr-ui .rrz-hsub { margin-bottom:26px; text-align:center; font-size:0.8em; letter-spacing:3px; text-transform:uppercase; color:var(--rrz-teal); }',
'#rr-ui .rrz-set { margin-bottom:24px; }',
'#rr-ui .rrz-set-label { display:flex; justify-content:space-between; margin-bottom:10px; font-weight:700; font-size:0.85em; letter-spacing:2px; text-transform:uppercase; color:rgba(255,255,255,0.75); }',
'#rr-ui .rrz-set-val { color:var(--rrz-orange); font-family:"Roboto Mono", monospace; }',
'#rr-ui .rrz-slider-row { display:flex; align-items:center; gap:14px; }',
'#rr-ui .rrz-slider-row span { min-width:44px; font-size:0.72em; color:#888; text-transform:uppercase; }',
'#rr-ui .rrz-screen input[type=range] { flex:1; accent-color:var(--rrz-pink); min-width:0; cursor:pointer; }',
'#rr-ui .rrz-apply { width:100%; margin-top:6px; padding:16px; border:none; border-radius:4px; cursor:pointer; font-family:Anton, Impact, sans-serif; font-size:1.2em; letter-spacing:4px; color:#000; background:linear-gradient(90deg, var(--rrz-sun), var(--rrz-orange)); }',
'#rr-ui .rrz-apply:hover, #rr-ui .rrz-apply.rrz-focus { color:#fff; background:linear-gradient(90deg, var(--rrz-hot), var(--rrz-orange)); }',
/* main menu */
'#rr-ui .rrz-main { display:flex; flex-direction:column; align-items:center; justify-content:center; padding:30px; }',
'#rr-ui .rrz-main .rrz-logo { margin-bottom:5vh; }',
'#rr-ui .rrz-main .rrz-logo .rrz-small { font-size:1.6em; }',
'#rr-ui .rrz-main .rrz-logo .rrz-big { font-size:5em; }',
'#rr-ui .rrz-grid { position:relative; z-index:2; display:grid; grid-template-columns:repeat(2, 1fr); gap:18px; width:100%; max-width:560px; }',
'#rr-ui .rrz-mbtn { position:relative; padding:24px; border-radius:8px; border:2px solid rgba(255,255,255,0.15); background:rgba(0,0,0,0.5); color:#fff; cursor:pointer; font-family:Anton, Impact, sans-serif; font-size:1.4em; letter-spacing:3px; text-transform:uppercase; transition:background 0.2s, border-color 0.2s, transform 0.2s, box-shadow 0.2s; }',
'#rr-ui .rrz-mbtn:hover:not([disabled]), #rr-ui .rrz-mbtn.rrz-focus { background:rgba(255,0,110,0.35); border-color:var(--rrz-pink); transform:scale(1.04); box-shadow:0 0 30px rgba(255,0,110,0.5); outline:none; }',
'#rr-ui .rrz-mbtn[disabled] { opacity:0.4; cursor:default; }',
'#rr-ui .rrz-wide { grid-column:1 / -1; }',
'#rr-ui .rrz-hintbar { position:absolute; left:0; right:0; bottom:16px; z-index:2; text-align:center; font-size:0.75em; letter-spacing:2px; color:rgba(255,255,255,0.6); text-transform:uppercase; }',
'#rr-ui .rrz-hintbar b { display:inline-block; margin:0 4px 0 14px; padding:1px 6px; border-radius:3px; background:rgba(255,255,255,0.85); color:#111; font-family:"Roboto Mono", monospace; }',
/* buttons, sub-choice, confirm, toast */
'#rr-ui .rrz-btn { padding:11px 22px; border-radius:5px; border:1px solid rgba(255,255,255,0.14); background:rgba(255,255,255,0.07); color:#fff; cursor:pointer; font-family:Roboto, Arial, sans-serif; font-weight:700; font-size:0.9em; letter-spacing:1px; text-transform:uppercase; }',
'#rr-ui .rrz-btn:hover:not([disabled]), #rr-ui .rrz-btn.rrz-focus { background:rgba(255,45,135,0.25); border-color:var(--rrz-pink); outline:none; }',
'#rr-ui .rrz-primary { background:linear-gradient(90deg, var(--rrz-hot), var(--rrz-orange)); border-color:transparent; }',
'#rr-ui .rrz-sub-choice, #rr-ui .rrz-confirm { position:absolute; top:0; left:0; right:0; bottom:0; z-index:20; display:flex; align-items:center; justify-content:center; background:rgba(5,2,20,0.7); }',
'#rr-ui .rrz-sub-card, #rr-ui .rrz-confirm-card { position:relative; min-width:300px; max-width:90vw; padding:28px 30px; border-radius:12px; border:1px solid rgba(255,45,135,0.45); background:rgba(12,6,30,0.95); box-shadow:0 20px 60px rgba(0,0,0,0.7); }',
'#rr-ui .rrz-sub-card { display:flex; flex-direction:column; gap:12px; }',
'#rr-ui .rrz-sub-card .rrz-h { font-size:1.6em; margin-bottom:4px; }',
'#rr-ui .rrz-confirm-text { margin-bottom:20px; font-size:1em; line-height:1.4; }',
'#rr-ui .rrz-confirm-row { display:flex; gap:12px; justify-content:flex-end; }',
'#rr-ui .rrz-toast { position:absolute; left:50%; bottom:56px; z-index:30; transform:translateX(-50%); padding:12px 22px; border-radius:6px; border:1px solid var(--rrz-pink); border-left:4px solid var(--rrz-orange); background:rgba(8,4,24,0.95); font-size:0.85em; }',
/* settings window (title) */
'#rr-ui .rrz-settings-screen { display:flex; align-items:center; justify-content:center; padding:24px; background:rgba(5,2,20,0.78); }',
'#rr-ui .rrz-window { position:relative; display:flex; flex-direction:column; width:96%; max-width:1080px; height:86vh; overflow:hidden; border-radius:14px; border:1px solid rgba(255,45,135,0.35); background:rgba(8,4,24,0.94); box-shadow:0 30px 80px rgba(0,0,0,0.8); }',
'#rr-ui .rrz-win-head { display:flex; align-items:center; justify-content:space-between; padding:16px 26px; border-bottom:1px solid rgba(255,255,255,0.12); }',
'#rr-ui .rrz-win-title { font-family:Anton, Impact, sans-serif; font-size:1.5em; letter-spacing:3px; }',
'#rr-ui .rrz-win-body { flex:1; display:flex; min-height:0; }',
'#rr-ui .rrz-side { width:230px; flex-shrink:0; padding:12px 0; overflow-y:auto; border-right:1px solid rgba(255,255,255,0.1); background:rgba(255,255,255,0.02); }',
'#rr-ui .rrz-cat { display:block; width:100%; padding:13px 22px; border:none; border-left:3px solid transparent; background:transparent; color:rgba(255,255,255,0.65); cursor:pointer; text-align:left; font-family:Anton, Impact, sans-serif; font-size:1em; letter-spacing:2px; text-transform:uppercase; }',
'#rr-ui .rrz-cat:hover, #rr-ui .rrz-cat.rrz-focus { color:#fff; background:rgba(255,45,135,0.1); outline:none; }',
'#rr-ui .rrz-cat.rrz-on { color:#fff; border-left-color:var(--rrz-orange); background:rgba(255,157,0,0.1); }',
'#rr-ui .rrz-content { flex:1; min-width:0; overflow-y:auto; padding:18px 28px; }',
/* existing settings rows, restyled */
'#rr-ui .rrz-screen .rr-section { margin:14px 0 8px; color:var(--rrz-orange); font-size:0.8em; letter-spacing:3px; }',
'#rr-ui .rrz-screen .rr-row { padding:9px 4px; font-size:0.9em; border-bottom:1px solid rgba(255,255,255,0.06); }',
'#rr-ui .rrz-screen .rr-value { color:var(--rrz-orange); font-family:"Roboto Mono", monospace; }',
'#rr-ui .rrz-screen .rr-range, #rr-ui .rrz-screen .rr-check { accent-color:var(--rrz-pink); }',
'#rr-ui .rrz-screen .rr-select { background:rgba(255,255,255,0.06); border-color:rgba(255,255,255,0.18); color:#fff; }',
'#rr-ui .rrz-screen .rr-select option { background:#14082a; }',
'#rr-ui .rrz-screen .rr-btn.rr-small { width:auto; font-size:0.8em; }',
/* ---------------- pause menu (GTA IV style) ---------------- */
'#rr-ui .rrz-pause { display:flex; flex-direction:column; align-items:stretch; justify-content:flex-start; background:linear-gradient(180deg, rgba(6,10,22,0.9) 0%, rgba(10,16,32,0.82) 60%, rgba(30,8,30,0.85) 100%); }',
'#rr-ui .rrz-phead { display:flex; align-items:flex-end; justify-content:space-between; padding:22px 4vw 10px; }',
'#rr-ui .rrz-ptitle { font-family:Anton, Impact, sans-serif; font-size:2.1em; letter-spacing:3px; line-height:1; }',
'#rr-ui .rrz-ptitle .rrz-acc { color:var(--rrz-orange); }',
'#rr-ui .rrz-pinfo { text-align:right; font-family:"Roboto Mono", monospace; line-height:1.5; }',
'#rr-ui .rrz-pclock { font-size:1.3em; color:#fff; }',
'#rr-ui .rrz-pdate { font-size:0.8em; color:var(--rrz-blue); letter-spacing:2px; text-transform:uppercase; }',
'#rr-ui .rrz-pmoney { font-size:1.05em; color:#7ee08a; }',
'#rr-ui .rrz-tabs { display:flex; gap:2px; padding:0 4vw; overflow-x:auto; border-bottom:2px solid rgba(143,180,216,0.35); }',
'#rr-ui .rrz-tab { flex:1 0 auto; padding:10px 16px 9px; border:none; border-bottom:4px solid transparent; background:rgba(143,180,216,0.1); color:rgba(220,232,245,0.7); cursor:pointer; font-family:Anton, Impact, sans-serif; font-size:1em; letter-spacing:2px; white-space:nowrap; }',
'#rr-ui .rrz-tab:hover { color:#fff; background:rgba(143,180,216,0.22); }',
'#rr-ui .rrz-tab.rrz-on { color:#0b1424; background:linear-gradient(180deg, #ffffff 0%, #dce8f5 100%); border-bottom-color:var(--rrz-pink); box-shadow:0 4px 0 -2px var(--rrz-orange); }',
'#rr-ui .rrz-pbody { flex:1; display:flex; gap:2vw; min-height:0; padding:18px 4vw; }',
'#rr-ui .rrz-plist { width:34%; min-width:220px; max-width:420px; overflow-y:auto; }',
'#rr-ui .rrz-pdetail { position:relative; flex:1; min-width:0; overflow-y:auto; padding:16px 22px; background:rgba(143,180,216,0.07); border-left:3px solid rgba(255,0,127,0.6); }',
'#rr-ui .rrz-plist .rr-menu { display:flex; flex-direction:column; gap:3px; width:auto; max-width:none; margin:0; align-items:stretch; }',
'#rr-ui .rrz-plist .rr-btn, #rr-ui .rrz-plist .rrz-item { display:block; width:100%; margin:0; padding:12px 18px; border:none; border-left:4px solid transparent; border-radius:0; background:rgba(143,180,216,0.08); color:rgba(230,238,248,0.85); cursor:pointer; text-align:left; font-family:Anton, Impact, sans-serif; font-weight:400; font-size:1.05em; letter-spacing:2px; text-transform:uppercase; }',
'#rr-ui .rrz-plist .rr-btn:hover:not([disabled]), #rr-ui .rrz-plist .rr-btn.rrz-focus, #rr-ui .rrz-plist .rrz-item:hover, #rr-ui .rrz-plist .rrz-item.rrz-focus { background:linear-gradient(90deg, rgba(255,255,255,0.92), rgba(220,232,245,0.85)); color:#0b1424; border-left-color:var(--rrz-pink); outline:none; transform:none; }',
'#rr-ui .rrz-plist .rr-danger { color:#ffb3b3; }',
'#rr-ui .rrz-plist .rrz-item.rrz-on { border-left-color:var(--rrz-orange); }',
'#rr-ui .rrz-dh { margin-bottom:10px; font-family:Anton, Impact, sans-serif; font-size:1.5em; letter-spacing:2px; }',
'#rr-ui .rrz-dp { margin:6px 0; line-height:1.45; color:rgba(230,238,248,0.85); }',
'#rr-ui .rrz-dmuted { color:rgba(230,238,248,0.5); font-size:0.9em; }',
'#rr-ui .rrz-obj { margin:5px 0; padding-left:22px; position:relative; }',
'#rr-ui .rrz-obj:before { content:"\\25A1"; position:absolute; left:0; color:var(--rrz-orange); }',
'#rr-ui .rrz-obj.rrz-done { color:rgba(230,238,248,0.45); text-decoration:line-through; }',
'#rr-ui .rrz-obj.rrz-done:before { content:"\\2713"; color:#7ee08a; }',
'#rr-ui .rrz-stat { display:flex; justify-content:space-between; padding:10px 4px; border-bottom:1px solid rgba(143,180,216,0.15); font-size:1em; }',
'#rr-ui .rrz-stat b { font-family:"Roboto Mono", monospace; color:var(--rrz-orange); font-weight:700; }',
'#rr-ui .rrz-quote { margin-top:10px; padding:10px 14px; border-left:3px solid var(--rrz-teal); background:rgba(0,229,255,0.06); font-style:italic; }',
'#rr-ui .rrz-phints { display:flex; justify-content:flex-end; gap:22px; padding:12px 4vw 18px; font-size:0.8em; letter-spacing:2px; text-transform:uppercase; color:rgba(220,232,245,0.75); }',
'#rr-ui .rrz-phints b { display:inline-block; margin-right:6px; padding:1px 7px; border-radius:3px; background:#eef3f9; color:#0b1424; font-family:"Roboto Mono", monospace; }',
/* mobile / small Chromebook screens */
'@media (max-width: 900px), (max-height: 520px) {',
'  #rr-ui .rrz-logo .rrz-big { font-size:4.5em; } #rr-ui .rrz-logo .rrz-small { font-size:1.4em; }',
'  #rr-ui .rrz-main .rrz-logo .rrz-big { font-size:3em; } #rr-ui .rrz-main .rrz-logo { margin-bottom:2vh; }',
'  #rr-ui .rrz-grid { grid-template-columns:1fr; gap:10px; } #rr-ui .rrz-mbtn { padding:14px; font-size:1.1em; }',
'  #rr-ui .rrz-win-body { flex-direction:column; } #rr-ui .rrz-side { width:100%; display:flex; overflow-x:auto; padding:6px; }',
'  #rr-ui .rrz-cat { width:auto; white-space:nowrap; border-left:none; border-bottom:3px solid transparent; padding:10px 14px; } #rr-ui .rrz-cat.rrz-on { border-bottom-color:var(--rrz-orange); }',
'  #rr-ui .rrz-pbody { flex-direction:column; } #rr-ui .rrz-plist { width:auto; max-width:none; max-height:42%; }',
'  #rr-ui .rrz-load-tl { font-size:1.4em; left:20px; top:20px; } #rr-ui .rrz-load-tr { right:20px; top:24px; } #rr-ui .rrz-load-bottom { left:20px; right:20px; bottom:26px; }',
'  #rr-ui .rrz-phints { display:none; } #rr-ui .rrz-panel { padding:26px 22px; }',
'}',
].join('\n');

let injected = false;

/** Adds the menu CSS (and the Google Fonts link) once. Safe without a DOM. */
export function injectMenuStyles(): void
{
	if (injected || typeof document === 'undefined' || typeof document.createElement !== 'function') return;
	injected = true;
	try
	{
		const parent: any = (document as any).head || document.body;
		if (!parent) return;
		const link: any = document.createElement('link');
		link.rel = 'stylesheet';
		link.href = FONT_URL;
		parent.appendChild(link);
		const style: any = document.createElement('style');
		style.id = 'rrz-menu-css';
		style.textContent = MENU_CSS;
		parent.appendChild(style);
	}
	catch (e) { /* headless */ }
}
