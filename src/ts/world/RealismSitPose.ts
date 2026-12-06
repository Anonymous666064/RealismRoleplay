/*
 * RealismSitPose.ts
 * -----------------
 * [V] One seated leg pose for every rig (male.glb / female.glb / female-athlete.glb Mixamo skeletons, boxman).
 *
 * Why: the Mixamo leg bones carry an almost-180-degree X rotation in their bind pose, and the female and male
 * GLBs differ in the exact rest angles, so a fixed "rotate local X by N radians" seated pose bends the legs the
 * wrong way on one rig or the other (thighs pointing back / down through the seat, knees inverted). The NPC
 * bench sitters still used the old +0.9 / -1.35 rad values (legs backwards through the bench), and hid the
 * result with seatedScale 0.72.
 *
 * This module computes the pose from WORLD directions instead of fixed local angles, from the rig's own bind:
 *   - thigh  -> points forward (character +z), slightly apart: thighs horizontal
 *   - shin   -> points straight down: knee about 90 degrees, shin vertical
 *   - foot   -> keeps its standing (bind) world orientation: foot flat on the floor
 * The result is cached per skeleton (bone uuid), so calling it every frame costs a few quaternion copies.
 *
 * Exported API (also for the story actors on branch U):
 *   sitLegPose(root: THREE.Object3D): SitLegPose | null
 *       measures the rig (in its bind / current rest pose the first time) and returns the local quaternions.
 *   applySitLegPose(root: THREE.Object3D, weight?: number): boolean
 *       writes the seated leg pose onto the bones (slerp by weight, 0..1). Call AFTER the mixer update.
 *   sitLegClip(root: THREE.Object3D, name?: string, extra?: THREE.KeyframeTrack[]): THREE.AnimationClip
 *       an AnimationClip (1 s, constant) holding the seated legs, for AnimationMixer users.
 *   sitHipHeight(root: THREE.Object3D): number
 *       hips joint height above the soles in the seated pose, in root-local units (for seat placement).
 */

import * as THREE from 'three';

export interface SitLegPose
{
	bones: THREE.Object3D[];       // thighL, shinL, footL, thighR, shinR, footR (missing ones are null)
	local: THREE.Quaternion[];     // seated local quaternion per bone
	thighLen: number;              // root-local units
	shinLen: number;
	hipsDrop: number;              // how far the hips joint sits above the sole line when seated (root-local)
}

const NAMES: string[][] = [
	['leftupleg', 'thighl', 'legupperl', 'upperlegl', 'lthigh'],
	['leftleg', 'shinl', 'leglowerl', 'lowerlegl', 'lcalf', 'calfl'],
	['leftfoot', 'footl', 'lfoot'],
	['rightupleg', 'thighr', 'legupperr', 'upperlegr', 'rthigh'],
	['rightleg', 'shinr', 'leglowerr', 'lowerlegr', 'rcalf', 'calfr'],
	['rightfoot', 'footr', 'rfoot'],
];

function norm(n: string): string
{
	return String(n || '').toLowerCase().replace(/^mixamorig[0-9]*:?/, '').replace(/[^a-z]/g, '');
}

const _cache: { [uuid: string]: SitLegPose } = {};
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

function findBones(root: THREE.Object3D): THREE.Object3D[]
{
	const out: THREE.Object3D[] = [null, null, null, null, null, null];
	root.traverse((o: any) =>
	{
		if (!(o.isBone || o.type === 'Bone')) return;
		const n = norm(o.name);
		for (let i = 0; i < 6; i++) if (!out[i] && NAMES[i].indexOf(n) >= 0) out[i] = o;
	});
	return out;
}

function firstChildBone(b: THREE.Object3D): THREE.Object3D
{
	for (let i = 0; i < b.children.length; i++) { const c: any = b.children[i]; if (c.isBone || c.type === 'Bone') return c; }
	return null;
}

/** world rotation of o relative to root (root-local space) */
function rootQuat(root: THREE.Object3D, o: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion
{
	o.getWorldQuaternion(out);
	root.getWorldQuaternion(_q3);
	return out.premultiply(_q3.inverse());
}
function rootPos(root: THREE.Object3D, o: THREE.Object3D, out: THREE.Vector3): THREE.Vector3
{
	o.getWorldPosition(out);
	_m1.getInverse(root.matrixWorld);
	return out.applyMatrix4(_m1);
}

/** Sets bone b so that (in root space) its rotation becomes `wanted`. */
function setRootQuat(root: THREE.Object3D, b: THREE.Object3D, wanted: THREE.Quaternion): void
{
	rootQuat(root, b.parent, _q2);                 // parent in root space
	b.quaternion.copy(_q2.inverse().multiply(wanted));
	b.updateMatrixWorld(true);
}

export function sitLegPose(root: THREE.Object3D): SitLegPose
{
	if (!root) return null;
	const bones = findBones(root);
	if (!bones[0] || !bones[1] || !bones[3] || !bones[4]) return null;
	// the shin direction needs an ankle: rigs without foot bones (boxman) keep their own baked 'sitting' clip
	if (!(bones[2] || firstChildBone(bones[1])) || !(bones[5] || firstChildBone(bones[4]))) return null;
	const key = bones[0].uuid;
	if (_cache[key]) return _cache[key];

	// work on the current pose (the rig's bind / rest pose when called at load) and restore it afterwards
	const saved = bones.map((b) => b ? b.quaternion.clone() : null);
	root.updateMatrixWorld(true);
	const local: THREE.Quaternion[] = [];
	let thighLen = 0, shinLen = 0, hipY = 0, soleY = 0;
	for (let side = 0; side < 2; side++)
	{
		const thigh = bones[side * 3], shin = bones[side * 3 + 1];
		const foot = bones[side * 3 + 2] || firstChildBone(shin);
		const footQ = foot ? rootQuat(root, foot, new THREE.Quaternion()) : null;    // standing: flat
		const hipP = rootPos(root, thigh, new THREE.Vector3());
		const kneeP = rootPos(root, shin, new THREE.Vector3());
		const ankP = foot ? rootPos(root, foot, new THREE.Vector3()) : kneeP.clone().add(_v1.copy(kneeP).sub(hipP));
		thighLen = Math.max(thighLen, hipP.distanceTo(kneeP));
		shinLen = Math.max(shinLen, kneeP.distanceTo(ankP));
		// thigh: forward, a little apart
		const lat = Math.sign(hipP.x) || (side === 0 ? 1 : -1);
		_v1.copy(kneeP).sub(hipP).normalize();
		_v2.set(lat * 0.1, -0.02, 1).normalize();
		_q1.setFromUnitVectors(_v1, _v2);
		rootQuat(root, thigh, _q2);
		setRootQuat(root, thigh, _q1.multiply(_q2));
		// shin: straight down (a touch forward so the feet sit just ahead of the knees)
		rootPos(root, shin, kneeP);
		if (foot) rootPos(root, foot, ankP);
		_v1.copy(ankP).sub(kneeP).normalize();
		_v2.set(lat * 0.03, -1, 0.06).normalize();
		_q1.setFromUnitVectors(_v1, _v2);
		rootQuat(root, shin, _q2);
		setRootQuat(root, shin, _q1.multiply(_q2));
		// foot: same orientation as standing
		if (foot && footQ) setRootQuat(root, foot, footQ);
		local.push(thigh.quaternion.clone(), shin.quaternion.clone(), foot ? foot.quaternion.clone() : null);
		if (side === 0) { hipY = rootPos(root, thigh, _v3).y; }
	}
	// lowest sole point in the seated pose: the ankle minus its standing height above the sole
	{
		const foot = bones[2] || firstChildBone(bones[1]);
		const ank = rootPos(root, foot || bones[1], _v3).y;
		// standing ankle height above the root's lowest bone ~ toe height; use the toe bone when present
		const toe = foot ? firstChildBone(foot) : null;
		soleY = toe ? Math.min(ank, rootPos(root, toe, _v2).y) - 0.25 * Math.abs(ank - rootPos(root, toe, _v2).y) : ank;
	}
	for (let i = 0; i < 6; i++) if (bones[i] && saved[i]) bones[i].quaternion.copy(saved[i]);
	root.updateMatrixWorld(true);
	const out: SitLegPose = {
		bones,
		local: [local[0], local[1], local[2], local[3], local[4], local[5]],
		thighLen, shinLen, hipsDrop: hipY - soleY,
	};
	_cache[key] = out;
	return out;
}

/** Writes the seated legs onto the bones (after the mixer has run). weight 0..1. Allocation-free once cached. */
export function applySitLegPose(root: THREE.Object3D, weight?: number): boolean
{
	const p = sitLegPose(root);
	if (!p) return false;
	const w = weight === undefined ? 1 : Math.max(0, Math.min(1, weight));
	if (w <= 0) return true;
	for (let i = 0; i < 6; i++)
	{
		const b = p.bones[i], q = p.local[i];
		if (!b || !q) continue;
		if (w >= 1) b.quaternion.copy(q); else b.quaternion.slerp(q, w);
	}
	return true;
}

/** A constant 1 s AnimationClip with the seated legs (plus any extra tracks). */
export function sitLegClip(root: THREE.Object3D, name?: string, extra?: THREE.KeyframeTrack[]): THREE.AnimationClip
{
	const p = sitLegPose(root);
	const tracks: THREE.KeyframeTrack[] = extra ? extra.slice() : [];
	if (p)
	{
		for (let i = 0; i < 6; i++)
		{
			const b = p.bones[i], q = p.local[i];
			if (!b || !q) continue;
			const v = [q.x, q.y, q.z, q.w];
			tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', [0, 1], v.concat(v)));
		}
	}
	return new THREE.AnimationClip(name || 'sitting', 1, tracks);
}

/** Hips-joint height above the soles in the seated pose (root-local units; 0 when the rig has no legs). */
export function sitHipHeight(root: THREE.Object3D): number
{
	const p = sitLegPose(root);
	return p ? p.hipsDrop : 0;
}
