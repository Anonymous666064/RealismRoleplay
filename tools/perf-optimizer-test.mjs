// [E] Headless test of src/ts/world/RealismOptimizer.ts (OptimizationManager) against a small three.js /
// world stub. Node strips the TypeScript; imports of three / RealismContext are replaced by the stubs below.
// Run: node tools/perf-optimizer-test.mjs
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../src/ts/world/RealismOptimizer.ts');
const core = pathToFileURL(resolve(here, '../src/ts/world/RealismOptimizerCore.ts')).href;
let js = stripTypeScriptTypes(readFileSync(src, 'utf8'));
js = js.replace(/import \* as THREE from 'three';/, 'const THREE = globalThis.__THREE;')
	.replace(/import \{ IUpdatable \} from '..\/interfaces\/IUpdatable';/, '')
	.replace(/import \{ RealismCtx, gpuOnly \} from '.\/RealismContext';/, 'const gpuOnly = (g) => !!g.__gpuOnly;')
	.replace(/from '.\/RealismOptimizerCore'/, "from '" + core + "'")
	.replace(/\b(OptimizerSettings|StepExtras|GovernorWindow|BudgetJob)\s*,/g, '');   // type-only names (TS elides them)
const dir = mkdtempSync(join(tmpdir(), 'perfopt-'));
writeFileSync(join(dir, 'opt.mjs'), js);

// ---------------------------------------------------------------- three stub
class Vector3 {
	constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
	set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
	copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
	distanceToSquared(v) { const dx = this.x - v.x, dy = this.y - v.y, dz = this.z - v.z; return dx * dx + dy * dy + dz * dz; }
	dot(v) { return this.x * v.x + this.y * v.y + this.z * v.z; }
	setFromMatrixPosition(m) { return this.set(m.elements[12], m.elements[13], m.elements[14]); }
	lengthSquared() { return this.x * this.x + this.y * this.y + this.z * this.z; }
}
class Matrix4 { constructor() { this.elements = new Array(16).fill(0); } multiplyMatrices() { return this; } getInverse() { return this; } }
class Sphere { constructor() { this.center = new Vector3(); this.radius = 0; } }
// camera at the origin looking down -z: on screen = in front of the camera
class Frustum { setFromMatrix() { return this; } intersectsSphere(s) { return s.center.z - s.radius < cam.position.z; } }
globalThis.__THREE = { Vector3, Matrix4, Sphere, Frustum };

const { OptimizationManager } = await import(pathToFileURL(join(dir, 'opt.mjs')).href);

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok  ' + name); }

// ---------------------------------------------------------------- world stub
function obj(x, y, z, meshes = 2) {
	const o = { position: new Vector3(x, y, z), scale: { y: 1 }, matrixWorld: { elements: new Array(16).fill(0) }, layers: { mask: 1 }, userData: {}, parent: {}, children: [], id: Math.floor(Math.random() * 1e6) };
	o.setPos = (a, b, c) => { o.position.set(a, b, c); o.matrixWorld.elements[12] = a; o.matrixWorld.elements[13] = b; o.matrixWorld.elements[14] = c; };
	o.setPos(x, y, z);
	for (let i = 0; i < meshes; i++) o.children.push({ isMesh: true, layers: { mask: 1 }, userData: {}, visible: true });
	o.traverse = (fn) => { fn(o); o.children.forEach(fn); };
	o.getWorldPosition = (v) => v.copy(o.position);
	return o;
}
function mixer() { const m = { calls: [], update(dt) { m.calls.push(dt); return m; } }; return m; }
function character(x, z) {
	const c = obj(x, 0, z);
	c.characterCapsule = {};
	c.occupyingSeat = null;
	c.updates = [];
	c.update = function (dt) { this.updates.push(dt); };
	c.mixer = mixer();
	return c;
}
function body(x, z, opts = {}) {
	return Object.assign({ type: 1, mass: 1, sleepState: 0, allowSleep: true, position: new Vector3(x, 0, z), quaternion: { x: 0, y: 0, z: 0, w: 1 },
		velocity: new Vector3(), angularVelocity: new Vector3(), sleep() { this.sleepState = 2; }, boundingRadius: 45, updateBoundingRadius() {} }, opts);
}
function vehicle(x, z) {
	const v = obj(x, 0, z);
	v.collision = body(x, z);
	v.seats = [{ occupiedBy: null }];
	v.updates = 0;
	v.update = function () { this.updates++; };
	return v;
}

const cam = { position: new Vector3(0, 2, 0), matrixWorld: { elements: new Array(16).fill(0) }, matrixWorldInverse: new Matrix4(), projectionMatrix: new Matrix4(), layers: { mask: 1 },
	updateMatrixWorld() {}, getWorldPosition(v) { return v.copy(cam.position); }, getWorldDirection(v) { return v.set(0, 0, -1); } };

const player = character(0, 0);
const near = character(5, -10);
const farFront = character(0, -300);
const behind = character(0, 40);     // 40 m behind the camera: off screen
const parked = vehicle(0, -200);
const driven = vehicle(0, -220); driven.seats[0].occupiedBy = farFront;
const pedRoot = obj(0, 0, 30); const ped = { root: pedRoot, mixer: mixer(), alive: true };
let npcDensity = 1;
const npcs = { bodies: [ped], getDensity: () => npcDensity, setDensity: (d) => { npcDensity = d; } };

const nearChunk = body(0, 0, { type: 4, mass: 0, boundingRadius: 45 });
const farChunk = body(2000, 0, { type: 4, mass: 0, boundingRadius: 45 });
const uncommitted = body(3000, 0, { type: 4, mass: 0 });
const farRolling = body(500, 500, {});
const bodies = [player, near, farFront, behind].map(() => body(0, 0, { allowSleep: false }));
const physicsWorld = {
	bodies: [nearChunk, farChunk, farRolling, parked.collision, driven.collision],
	addBody(b) { this.bodies.push(b); }, removeBody(b) { this.bodies.splice(this.bodies.indexOf(b), 1); },
};
const renderer = { shadowMap: { autoUpdate: true, needsUpdate: false }, info: { memory: { geometries: 10, textures: 5 }, programs: [] } };
const sceneKids = [];
const graphicsWorld = { traverse(fn) { sceneKids.forEach(fn); }, background: null };
const world = {
	camera: cam, characters: [player, near, farFront, behind], vehicles: [parked, driven], physicsWorld, renderer, graphicsWorld,
	inputManager: { inputReceiver: player }, realismNPCs: npcs,
};
const ctx = {
	world, presetName: 'medium', preset: { shadows: false },
	cfg: { performance: { optimizer: { memory: { grace: 0 } } } },
	cull: { entries: [] },
	phys: { bodies: { a: nearChunk, b: farChunk, c: uncommitted } }, bphys: { bodies: {} },
};

const opt = new OptimizationManager(ctx);
const frame = (n = 1) => { for (let i = 0; i < n; i++) { world.characters.forEach((c) => c.update(1 / 60)); world.vehicles.forEach((v) => v.update(1 / 60)); world.characters.forEach((c) => c.mixer.update(1 / 60)); ped.mixer.update(1 / 60); opt.update(1 / 60, 1 / 60); } };

frame(1);   // first scan wraps everything
test('player and near characters update every frame, far ones are throttled with the time handed over', () => {
	player.updates.length = 0; near.updates.length = 0; farFront.updates.length = 0;
	frame(80);
	assert.equal(player.updates.length, 80);
	assert.equal(near.updates.length, 80);
	assert.ok(farFront.updates.length <= 12 && farFront.updates.length >= 8, 'far updates ' + farFront.updates.length);   // stride 8
	const simulated = farFront.updates.reduce((a, b) => a + b, 0) + farFront.__realismOptTick.acc;
	assert.ok(Math.abs(simulated - 80 / 60) < 1e-9, 'simulated ' + simulated);
});

test('off-screen actors move to the hidden layer, their mixers pause; back on screen restores both', () => {
	const leaf = behind.children[0];
	assert.equal(leaf.layers.mask, 1 << 29);
	assert.equal(behind.mixer.__realismOptMix.culled, true);
	assert.equal(player.children[0].layers.mask, 1, 'player never hidden');
	assert.equal(farFront.children[0].layers.mask, 1, 'on screen');
	const before = behind.mixer.calls.length;
	frame(30);
	assert.equal(behind.mixer.calls.length, before, 'paused mixer did not run');
	// ped body behind the camera too
	assert.equal(pedRoot.children[0].layers.mask, 1 << 29);
	// turn around: move the actor in front
	behind.setPos(0, 0, -40);
	frame(1);
	assert.equal(leaf.layers.mask, 1);
	assert.equal(behind.mixer.__realismOptMix.culled, false);
	frame(20);
	assert.ok(behind.mixer.calls.length > before);
	// a mesh the game hid with .visible stays hidden: we never touch .visible
	assert.equal(behind.children[1].visible, true);
});

test('empty far vehicle that does not move skips updates; moved -> updates; driven -> every frame', () => {
	parked.updates = 0; driven.updates = 0;
	frame(60);
	assert.ok(parked.updates <= 1, 'parked updates ' + parked.updates);
	assert.equal(driven.updates, 60);
	parked.collision.position.x += 3;   // something pushed / teleported it
	frame(4);
	assert.ok(parked.updates >= 1);
});

test('far static chunk leaves the physics world within the budget; a teleport brings it back the same frame', () => {
	frame(40);   // physics pass every 0.5 s, removals queued in the budget
	assert.ok(physicsWorld.bodies.indexOf(farChunk) < 0, 'far chunk removed');
	assert.ok(physicsWorld.bodies.indexOf(nearChunk) >= 0, 'near chunk kept');
	assert.ok(physicsWorld.bodies.indexOf(uncommitted) < 0, 'never-committed body not added');
	player.setPos(2000, 0, 10); cam.position.set(2000, 2, 10);
	frame(1);
	assert.ok(physicsWorld.bodies.indexOf(farChunk) >= 0, 'teleport re-added at once');
	player.setPos(0, 0, 0); cam.position.set(0, 2, 0);
	frame(60);
	assert.equal(opt.ensureColliders(2000, 0, 60), 1);
	assert.ok(physicsWorld.bodies.indexOf(farChunk) >= 0);
	assert.ok(physicsWorld.bodies.indexOf(uncommitted) < 0, 'ensureColliders ignores never-committed bodies');
});

test('far resting dynamic body is put to sleep; bodies that may not sleep are left alone', () => {
	assert.equal(farRolling.sleepState, 2);
	assert.notEqual(driven.collision.sleepState, 2, 'occupied vehicle never put to sleep');
});

test('shadow map: redrawn every frame while moving, every N frames while still', () => {
	ctx.preset.shadows = true;
	let redraws = 0;
	for (let i = 0; i < 20; i++) { renderer.shadowMap.needsUpdate = false; frame(1); if (renderer.shadowMap.needsUpdate) redraws++; }
	assert.equal(renderer.shadowMap.autoUpdate, false);
	assert.ok(redraws >= 9 && redraws <= 11, 'still: ' + redraws);
	redraws = 0;
	for (let i = 0; i < 20; i++) { cam.position.z -= 1; renderer.shadowMap.needsUpdate = false; frame(1); if (renderer.shadowMap.needsUpdate) redraws++; }
	assert.equal(redraws, 20);
	ctx.preset.shadows = false; frame(1);
	assert.equal(renderer.shadowMap.autoUpdate, true);
	cam.position.set(0, 2, 0);
});

test('governor extras thin pedestrians; the player moving the slider becomes the new base', () => {
	opt.setExtras({ npcFactor: 0.5, lodScale: 1, shadowEveryAdd: 0 });
	assert.equal(npcDensity, 0.5);
	npcDensity = 1.6;   // player moved the slider
	frame(16);
	assert.equal(npcDensity, 0.8);
	opt.setExtras({ npcFactor: 1, lodScale: 1, shadowEveryAdd: 0 });
	assert.equal(npcDensity, 1.6);
});

test('memory sweep disposes what left the scene; never gpu-only geometry or render targets', () => {
	const g1 = { isBufferGeometry: true, disposed: 0, dispose() { this.disposed++; }, userData: {} };
	const g2 = { isBufferGeometry: true, __gpuOnly: true, disposed: 0, dispose() { this.disposed++; }, userData: {} };
	const g3 = { isBufferGeometry: true, disposed: 0, dispose() { this.disposed++; }, userData: {} };
	const tImg = { isTexture: true, image: { data: new Uint8Array(4) }, disposed: 0, dispose() { this.disposed++; } };
	const tRT = { isTexture: true, image: { width: 4, height: 4 }, disposed: 0, dispose() { this.disposed++; } };
	sceneKids.push({ geometry: g1, material: { map: tImg } }, { geometry: g2, material: { map: tRT } }, { geometry: g3, material: null });
	opt['sweep']();
	assert.equal(g1.disposed + g2.disposed + g3.disposed + tImg.disposed + tRT.disposed, 0, 'all in scene: nothing disposed');
	sceneKids.splice(0, 2);   // g1, g2 and both textures leave the scene; g3 stays
	const t0 = Date.now(); while (Date.now() - t0 < 5) { /* grace 0 */ }
	opt['sweep']();
	assert.equal(g1.disposed, 1);
	assert.equal(g2.disposed, 0, 'gpu-only geometry kept');
	assert.equal(g3.disposed, 0, 'still in scene');
	assert.equal(tImg.disposed, 1);
	assert.equal(tRT.disposed, 0, 'render target kept');
});

test('interior rules, hysteresis passthrough, setEnabled(false) restores everything', () => {
	assert.equal(opt.interiorVisible(false, 2, 30), true);      // inside / next to it
	assert.equal(opt.interiorVisible(true, 33, 30), true);      // hysteresis band
	assert.equal(opt.interiorVisible(true, 40, 30), false);
	assert.equal(opt.interiorVisible(true, 2, -1), false);      // interiors off
	world.inputManager.inputReceiver = driven; driven.controllingCharacter = player; player.occupyingSeat = { vehicle: driven };
	frame(1);
	assert.equal(opt.interiorLimit(40), 24);
	world.inputManager.inputReceiver = player; driven.controllingCharacter = undefined; player.occupyingSeat = null;
	behind.setPos(0, 0, 40); frame(20);
	assert.equal(behind.children[0].layers.mask, 1 << 29);
	opt.setEnabled(false);
	assert.equal(behind.children[0].layers.mask, 1);
	farFront.updates.length = 0; frame(10);
	assert.equal(farFront.updates.length, 10, 'no throttling while disabled');
	opt.setEnabled(true);
	opt.dispose();
	assert.equal(farFront.__realismOptTick, undefined, 'unwrapped');
});

console.log('\n' + passed + ' tests passed');
