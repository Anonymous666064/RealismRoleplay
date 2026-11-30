/*
 * StoryProps.ts  [U]
 * ------------------
 * Real models for story props (cars instead of box cars).
 *
 * Config: REALISM_CONFIG.story.props.<kind> = { model, scale, rotation: [x, y, z] deg, offset: [x, y, z] m, color }.
 * Defaults (below): sedan / parkedCar / car / t_fedSuv use the stock Sketchbook car.glb at its own scale, the same
 * model and size as the traffic. openSedan (people sit inside, seen through open windows) and bus keep their simple
 * shapes because there is no fitting asset. model: '' turns a kind back into its simple shape.
 *
 * The box version is built at once (and stays if the file is missing); when the model is in, the boxes are hidden,
 * the model clone (static, no physics vehicle) is added and the collider is replaced by one box fitted to the model.
 * Anchors measured from the model (local, prop frame): hood = top of the hood near the front bumper.
 */

import * as THREE from 'three';
import * as CANNON from 'cannon';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { loadSharedModel } from '../world/RealismNPCs';
import { BuiltThing } from './StorySets';

export interface PropModelCfg { model: string; scale?: number | number[]; rotation?: number[]; offset?: number[]; color?: string; lights?: boolean; }

const CAR = 'build/assets/car.glb';
export const DEFAULT_PROP_MODELS: { [kind: string]: PropModelCfg } = {
	sedan: { model: CAR, scale: 1 },
	parkedCar: { model: CAR, scale: 1 },
	car: { model: CAR, scale: 1 },
	t_fedSuv: { model: CAR, scale: [1.1, 1.12, 1.1], color: '#1c2026', lights: true },
	openSedan: { model: '' },
	bus: { model: '' },
};

/** The model settings for a prop kind (config over defaults), or null for a simple shape. */
export function propModelCfg(kind: string, cfgProps: any): PropModelCfg
{
	const d = DEFAULT_PROP_MODELS[kind];
	const c = cfgProps && typeof cfgProps === 'object' ? cfgProps[kind] : null;
	if (!d && !(c && c.model)) return null;
	const out: any = {};
	if (d) for (const k in d) if (d.hasOwnProperty(k)) out[k] = (d as any)[k];
	if (c && typeof c === 'object') for (const k in c) if (c.hasOwnProperty(k) && c[k] !== undefined) out[k] = c[k];
	return out.model ? out : null;
}

/** Sketchbook-format helper nodes (collision boxes / spheres, navmesh) are hidden, as Vehicle.ts does. */
export function hideHelpers(root: THREE.Object3D): void
{
	root.traverse((o: any) => { const d = o.userData && o.userData.data; if (d === 'collision' || d === 'navmesh') o.visible = false; });
}

function shown(o: any, stop: any): boolean
{
	for (; o && o !== stop; o = o.parent) if (o.visible === false) return false;
	return true;
}

/** Bounds of the visible meshes only (Box3.setFromObject counts hidden helper nodes too). */
export function visibleBox(root: THREE.Object3D, out: THREE.Box3): THREE.Box3
{
	out.makeEmpty();
	root.updateMatrixWorld(true);
	const b = new THREE.Box3();
	root.traverse((o: any) =>
	{
		if (!o.isMesh || !o.geometry || !shown(o, root.parent)) return;
		if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
		b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
		out.union(b);
	});
	return out;
}

export interface PropAnchors { hood?: number[]; roof?: number[]; length?: number; }

/** Measures a car-like model (front = +z, already scaled / rotated in `root`): hood top near the front. */
export function measureCar(root: THREE.Object3D): PropAnchors
{
	root.updateMatrixWorld(true);
	const inv = new THREE.Matrix4().getInverse(root.matrixWorld);
	const v = new THREE.Vector3();
	const box = new THREE.Box3();
	const pts: number[] = [];
	root.traverse((o: any) =>
	{
		if (!o.isMesh || !o.geometry || !shown(o, root.parent)) return;
		const pos = o.geometry.getAttribute ? o.geometry.getAttribute('position') : null;
		if (!pos) return;
		const step = Math.max(1, Math.floor(pos.count / 4000));
		for (let i = 0; i < pos.count; i += step)
		{
			v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
			box.expandByPoint(v);
			pts.push(v.x, v.y, v.z);
		}
	});
	if (box.isEmpty()) return {};
	const len = box.max.z - box.min.z, wid = box.max.x - box.min.x;
	// hood: highest point of the middle half (x) in the band 12..30 % of the length behind the front bumper
	const z0 = box.max.z - len * 0.3, z1 = box.max.z - len * 0.12;
	let top = -1e9;
	for (let i = 0; i < pts.length; i += 3) if (pts[i + 2] >= z0 && pts[i + 2] <= z1 && Math.abs(pts[i] - (box.min.x + wid / 2)) < wid * 0.3 && pts[i + 1] > top) top = pts[i + 1];
	if (top < -1e8) top = box.min.y + (box.max.y - box.min.y) * 0.55;
	return { hood: [(box.min.x + box.max.x) / 2, top, box.max.z - len * 0.17], roof: [(box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2], length: len };
}

/**
 * Swaps a built box prop for its model when the file is in. onReady(anchors) runs once the model is shown
 * (actors perched on it re-place themselves). Returns false when the kind has no model.
 */
export function upgradeProp(world: any, t: BuiltThing, kind: string, cfg: PropModelCfg, o: any, onReady: (anchors: PropAnchors) => void): boolean
{
	if (!cfg || !cfg.model) return false;
	loadSharedModel(cfg.model, (gltf: any) =>
	{
		if (!t.group.parent && world && world.graphicsWorld) return;   // removed meanwhile
		try
		{
			const model = SkeletonUtils.clone(gltf.scene) as any;
			const sc = cfg.scale;
			if (Array.isArray(sc)) model.scale.set(+sc[0] || 1, +sc[1] || 1, +sc[2] || 1);
			else if (typeof sc === 'number' && sc > 0) model.scale.setScalar(sc);
			const r = cfg.rotation, D = Math.PI / 180;
			if (Array.isArray(r)) model.rotation.set((+r[0] || 0) * D, (+r[1] || 0) * D, (+r[2] || 0) * D);
			// sit the wheels on the ground, then the configured offset
			hideHelpers(model);
			const holder = new THREE.Group();
			holder.name = 'storyPropModel:' + kind;
			holder.userData.sharedModel = true;
			holder.add(model);
			holder.updateMatrixWorld(true);
			const bb = visibleBox(model, new THREE.Box3());
			const off = cfg.offset || [0, 0, 0];
			model.position.set((+off[0] || 0), -(isFinite(bb.min.y) ? bb.min.y : 0) + (+off[1] || 0), (+off[2] || 0));
			const color = o && o.color ? o.color : cfg.color;
			const mats: any[] = [];
			model.traverse((n: any) =>
			{
				if (!n.isMesh) return;
				n.castShadow = false; n.receiveShadow = true;
				// paint: tint the body material (name 'Car' in car.glb), leave wheels / glass alone
				if (color && n.material && /car|body|paint/i.test(String(n.material.name || '')))
				{
					const m = n.material.clone(); m.color = new THREE.Color(color); n.material = m; mats.push(m);
				}
			});
			(t as any).disposeExtra = mats;
			// hide the box shapes (keep emissive light bars on the SUV when asked)
			for (const ch of t.group.children) if (!(cfg.lights && isLightBar(ch))) ch.visible = false;
			if (cfg.lights) raiseLights(t.group, holder);
			t.group.add(holder);
			t.group.updateMatrixWorld(true);
			const anchors = measureCar(holder);
			// collider: one box around the model (replaces the box-car solids)
			const b2 = visibleBox(model, new THREE.Box3());
			const inv = new THREE.Matrix4().getInverse(t.group.matrixWorld);
			b2.applyMatrix4(inv);
			if (!b2.isEmpty() && world && world.physicsWorld)
			{
				if (t.body) world.physicsWorld.removeBody(t.body);
				const body = new CANNON.Body({ mass: 0 });
				const hx = (b2.max.x - b2.min.x) / 2, hy = (b2.max.y - b2.min.y) / 2, hz = (b2.max.z - b2.min.z) / 2;
				body.addShape(new CANNON.Box(new CANNON.Vec3(hx * 0.95, hy * 0.9, hz * 0.97)), new CANNON.Vec3((b2.min.x + b2.max.x) / 2, (b2.min.y + b2.max.y) / 2, (b2.min.z + b2.max.z) / 2));
				body.position.set(t.group.position.x, t.group.position.y, t.group.position.z);
				body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), t.group.rotation.y);
				world.physicsWorld.addBody(body);
				t.body = body;
			}
			(t as any).anchors = anchors;
			(t as any).modelReady = true;
			if (onReady) onReady(anchors);
		}
		catch (e) { console.warn('[Realism] story prop model ' + cfg.model + ' failed, keeping the simple ' + kind, e); }
	}, () => { console.warn('[Realism] story prop model ' + cfg.model + ' could not be loaded, keeping the simple ' + kind); });
	return true;
}

function isLightBar(o: any): boolean
{
	const m = o && o.material;
	return !!(m && m.color && (m.color.getHexString() === 'd62b2b' || m.color.getHexString() === '2b5fd6'));
}

/** Puts the SUV light bars on the model's roof. */
function raiseLights(group: THREE.Group, holder: THREE.Group): void
{
	holder.updateMatrixWorld(true);
	const bb = visibleBox(holder, new THREE.Box3());
	if (bb.isEmpty()) return;
	const inv = new THREE.Matrix4().getInverse(group.matrixWorld);
	bb.applyMatrix4(inv);
	for (const ch of group.children) if (isLightBar(ch)) { const g: any = ch; g.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g).applyMatrix4(inv); if (!b.isEmpty()) g.position.y += bb.max.y - b.min.y; }
}
