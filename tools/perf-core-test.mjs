// [E] Headless tests for src/ts/world/RealismOptimizerCore.ts (pure logic, no three.js).
// Run: node tools/perf-core-test.mjs   (Node 22.6+ strips the TypeScript types by itself)
import assert from 'node:assert/strict';
import {
	readOptimizerSettings, cullVisible, tickStride, animStride, Ticker, steppedPreset, FrameGovernor, FrameBudget, OPTIMIZER_DEFAULTS, MAX_STEP,
} from '../src/ts/world/RealismOptimizerCore.ts';

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok  ' + name); }

test('settings: defaults, preset tuning, user overrides, user preset overrides', () => {
	const med = readOptimizerSettings({}, 'medium');
	assert.equal(med.lod.near, 40);
	assert.equal(med.lod.farStride, 4);
	const low = readOptimizerSettings({}, 'low');
	assert.equal(low.lod.near, 30);
	assert.equal(low.shadows.every, 3);
	// top-level user value applies, but the preset's own tuning wins over it
	const u = readOptimizerSettings({ optimizer: { lod: { near: 99, maxDt: 0.5 }, budgetMs: 9 } }, 'low');
	assert.equal(u.lod.near, 30);
	assert.equal(u.lod.maxDt, 0.5);
	assert.equal(u.budgetMs, 1.5);
	const um = readOptimizerSettings({ optimizer: { lod: { near: 99 } } }, 'medium');
	assert.equal(um.lod.near, 40);   // medium has its own tuning too
	const unknown = readOptimizerSettings({ optimizer: { lod: { near: 77 } } }, 'custom');
	assert.equal(unknown.lod.near, 77);
	const up = readOptimizerSettings({ optimizer: { presets: { low: { lod: { near: 11 } } } } }, 'low');
	assert.equal(up.lod.near, 11);
	assert.equal(up.lod.mid, 70);
	// sanitising
	const bad = readOptimizerSettings({ optimizer: { hysteresis: 5, budgetMs: -1, governor: { maxLevel: 50 }, shadows: { every: 0 } } }, 'medium');
	assert.equal(bad.hysteresis, 0.5);
	assert.equal(bad.budgetMs, 0.25);
	assert.equal(bad.governor.maxLevel, MAX_STEP);
	assert.equal(bad.shadows.every, 1);
	// defaults object untouched
	assert.equal(OPTIMIZER_DEFAULTS.lod.near, 45);
});

test('cull hysteresis: no popping at the edge', () => {
	const s = { hysteresis: 0.08, hysteresisMin: 6 };
	assert.equal(cullVisible(false, 99, 100, s), true);
	assert.equal(cullVisible(true, 104, 100, s), true);     // inside band keeps state
	assert.equal(cullVisible(false, 104, 100, s), false);
	assert.equal(cullVisible(true, 108.1, 100, s), false);  // past limit + 8 %
	assert.equal(cullVisible(true, 5.9 + 20, 20, s), true); // min band 6 m on short distances
	assert.equal(cullVisible(true, 26.1, 20, s), false);
	assert.equal(cullVisible(true, -5, -1, s), false);      // disabled category
	// walking back and forth across the edge: at most 2 flips
	let vis = false, flips = 0;
	for (let i = 0; i < 400; i++) {
		const d = 100 + Math.sin(i * 0.3) * 3;
		const v = cullVisible(vis, d, 100, s);
		if (v !== vis) flips++;
		vis = v;
	}
	assert.ok(flips <= 1, 'flips ' + flips);
});

test('LOD strides by distance, scaled rings', () => {
	const lod = OPTIMIZER_DEFAULTS.lod;
	assert.equal(tickStride(10, lod), 1);
	assert.equal(tickStride(50, lod), 2);
	assert.equal(tickStride(150, lod), 4);
	assert.equal(tickStride(500, lod), 8);
	assert.equal(tickStride(40, lod, 0.5), 2);   // governor tightened rings
	assert.equal(animStride(10, OPTIMIZER_DEFAULTS.anim), 1);
	assert.equal(animStride(50, OPTIMIZER_DEFAULTS.anim), 2);
	assert.equal(animStride(90, OPTIMIZER_DEFAULTS.anim), 4);
});

test('Ticker hands over all skipped time (same simulated speed)', () => {
	for (const stride of [1, 2, 3, 4, 8]) {
		const t = new Ticker(17);
		t.stride = stride;
		let sim = 0, runs = 0;
		for (let i = 0; i < 240; i++) { const s = t.tick(1 / 60, 1); if (s >= 0) { sim += s; runs++; } }
		sim += t.acc;   // time still waiting for the next tick
		assert.ok(Math.abs(sim - 4) < 1e-9, 'stride ' + stride + ' simulated ' + sim);
		assert.equal(runs, Math.floor(240 / stride) + ((240 % stride) && 0), 'runs ' + runs);
	}
	// maxDt caps a single catch-up step
	const t = new Ticker(0); t.stride = 100;
	let out = -1;
	for (let i = 0; i < 100 && out < 0; i++) out = t.tick(0.1, 0.25);
	assert.equal(out, 0.25);
	// force(): runs on the very next tick
	const f = new Ticker(5); f.stride = 8; f.tick(0.016, 1); f.force();
	assert.ok(f.tick(0.016, 1) >= 0);
	// staggered phases: two far objects do not always update on the same frame
	const a = new Ticker(1), b = new Ticker(2); a.stride = 4; b.stride = 4;
	let same = 0;
	for (let i = 0; i < 40; i++) { const x = a.tick(0.016, 1) >= 0, y = b.tick(0.016, 1) >= 0; if (x && y) same++; }
	assert.equal(same, 0);
});

test('quality steps: monotonic, old levels 1-8 kept, extras', () => {
	const base = { pixelRatio: 1.5, shadows: true, fxaa: true, viewDistance: 1000, treeDistance: 650, detailDistance: 260, buildingDistance: 1000, pointLights: 8, water: 'shader', interiors: true, interiorDistance: 55 };
	let prev = steppedPreset(base, 0);
	assert.deepEqual(prev.p, base);
	assert.deepEqual(prev.x, { npcFactor: 1, lodScale: 1, shadowEveryAdd: 0 });
	for (let L = 1; L <= MAX_STEP; L++) {
		const cur = steppedPreset(base, L);
		for (const k of ['pixelRatio', 'viewDistance', 'treeDistance', 'detailDistance', 'buildingDistance', 'pointLights', 'interiorDistance']) assert.ok(cur.p[k] <= prev.p[k], k + ' at ' + L);
		assert.ok(cur.x.npcFactor <= prev.x.npcFactor && cur.x.lodScale <= prev.x.lodScale);
		prev = cur;
	}
	assert.equal(steppedPreset(base, 1).p.shadows, false);
	assert.equal(steppedPreset(base, 8).p.pixelRatio, 0.55);
	assert.equal(steppedPreset(base, 9).p.viewDistance, 380);
	assert.equal(base.shadows, true, 'base not mutated');
});

const gcfg = OPTIMIZER_DEFAULTS.governor;
function runGov(g, fps, seconds, t0) {
	let t = t0, steps = [];
	const ms = 1000 / fps;
	for (let s = 0; s < seconds; s++) {
		for (let f = 0; f < Math.round(fps); f++) { t += ms / 1000; const r = g.frame(ms, ms * 0.5, t, 30, true); if (r) steps.push([Math.round(t), r]); }
	}
	return { t, steps };
}

test('governor: steps down when slow, with cooldown', () => {
	const g = new FrameGovernor(Object.assign({}, gcfg));
	const r = runGov(g, 22, 10, 0);
	assert.ok(g.level >= 2 && g.level <= 4, 'level ' + g.level);
	for (let i = 1; i < r.steps.length; i++) assert.ok(r.steps[i][0] - r.steps[i - 1][0] >= gcfg.downCooldown, 'cooldown');
	assert.equal(g.level <= gcfg.maxLevel, true);
});

test('governor: severe slowdown reacts after one window', () => {
	const g = new FrameGovernor(Object.assign({}, gcfg));
	runGov(g, 12, 2, 0);
	assert.ok(g.level >= 1);
});

test('governor: steps back up only after sustained headroom', () => {
	const g = new FrameGovernor(Object.assign({}, gcfg));
	let r = runGov(g, 20, 6, 0);
	const low = g.level;
	assert.ok(low >= 1);
	r = runGov(g, 60, 7, r.t);
	assert.equal(g.level, low, 'not yet (upAfter 8 s)');
	r = runGov(g, 60, 30, r.t);
	assert.ok(g.level < low);
});

test('governor: no ping-pong (lock-out after a failed step up)', () => {
	const g = new FrameGovernor(Object.assign({}, gcfg));
	let t = 0, changes = 0;
	// a device that can only hold 30 fps at level >= 2: 60 fps above it, 22 below
	let last = g.level;
	for (let s = 0; s < 400; s++) {
		const fps = g.level >= 2 ? 60 : 22;
		for (let f = 0; f < fps; f++) { t += 1 / fps; g.frame(1000 / fps, 5, t, 30, true); }
		if (g.level !== last) { changes++; last = g.level; }
	}
	// without the lock-out it would flip every ~10 s (≈ 70 changes)
	assert.ok(changes <= 14, 'changes ' + changes);
	assert.ok(g.level >= 1);
});

test('governor: ignores hitches > 1 s, discard() and adaptive off', () => {
	const g = new FrameGovernor(Object.assign({}, gcfg));
	assert.equal(g.frame(5000, 0, 1, 30, true), 0);
	runGov(g, 20, 1, 0); g.discard(); runGov(g, 20, 1, 2);
	assert.equal(g.level, 0, 'discard resets the slow streak');
	const off = new FrameGovernor(Object.assign({}, gcfg));
	let t = 0; for (let i = 0; i < 300; i++) { t += 0.05; off.frame(50, 1, t, 30, false); }
	assert.equal(off.level, 0);
	assert.ok(off.last.fps > 19 && off.last.fps < 21);
});

test('frame budget: priority, time limit, run-again next frame, starvation', () => {
	let now = 0;
	const b = new FrameBudget(() => now);
	const order = [];
	b.add(() => { order.push('lo'); now += 1; }, 0, 'lo');
	b.add(() => { order.push('hi'); now += 1; }, 5, 'hi');
	b.add(() => { order.push('lo2'); now += 1; }, 0, 'lo2');
	b.run(2, false);
	assert.deepEqual(order, ['hi', 'lo']);
	assert.equal(b.queue.length, 1);
	b.run(2, true);   // slow frame: 1 ms budget
	assert.deepEqual(order, ['hi', 'lo', 'lo2']);
	// a job that wants more frames is not spun in the same frame
	let calls = 0;
	b.add(() => { calls++; now += 0.01; return calls < 3 ? false : undefined; }, 0, 'multi');
	b.run(2, false); assert.equal(calls, 1);
	b.run(2, false); assert.equal(calls, 2);
	b.run(2, false); assert.equal(calls, 3);
	assert.equal(b.queue.length, 0);
	// starvation: one old job runs even when the frame is already over budget
	b.add(() => { order.push('old'); }, 0, 'old');
	now += 2000;
	const b2run = () => { b.run(0.25, true); };
	const before = order.length;
	// simulate an over-budget frame: clock jumps past the limit on first read
	const realClock = now; let first = true;
	b['clock'] = () => { if (first) { first = false; return realClock; } return realClock + 5; };
	b2run();
	assert.equal(order.length, before + 1);
	// a throwing job is dropped, not fatal
	b['clock'] = () => now;
	const warn = console.warn; console.warn = () => {};
	b.add(() => { throw new Error('x'); }, 0, 'bad');
	b.run(5, false);
	console.warn = warn;
	assert.equal(b.stats.dropped, 1);
});

console.log('\n' + passed + ' tests passed');
