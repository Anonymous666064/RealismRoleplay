/*
 * RealismBoneIK.ts  [B]
 * ---------------------
 * Small shared helpers for procedural character poses (weapons, doors, vehicles, cuffs, ragdolls):
 *
 *  - findRig(obj): the main bones of a character model, for both rigs the game uses
 *    (boxman: arm_upper.R / leg_lower.L ..., Mixamo: RightArm / LeftUpLeg / Hips ...). Cached on the object.
 *  - freshWorld(obj): recomputes obj.matrixWorld from its parents' CURRENT local transforms. Use it before
 *    reading world positions of bones the mixer moved this frame (three.js only refreshes world matrices
 *    at render time, so a plain getWorldPosition() can be a frame old: that was one of the weapon jitters).
 *  - solveTwoBone(upper, lower, end, target, pole, blend): analytic two bone IK (shoulder/elbow/hand or
 *    hip/knee/foot). It measures the real bone lengths, so it works for any model size and any bone axis.
 *  - setWorldQuat(bone, q, blend): rotates a bone to a world rotation (slerped by blend from its pose).
 *  - guardBegin / guardEnd / guardRelease [F]: make procedural poses non-accumulating. A bone that no clip
 *    track drives keeps whatever we wrote last frame, so "rotate on top of the current pose" compounds every
 *    frame (that was the driving torso twist). guardBegin() puts back the animation's pose when nobody wrote
 *    the bone since our last write; guardEnd() remembers what we wrote.
 *  - reachPalm(...) [F]: two bone IK that puts the PALM (not the wrist) on a point.
 *  - fingersOf(rig, left) / curlFingers(...) [F]: finger chains (Mixamo LeftHandIndex1.. etc.) and a grip curl
 *    around the hand's knuckle axis, rig independent. The boxman has no finger bones: no-op.
 *
 * Nothing here allocates per call (module level temporaries).
 */

import * as THREE from 'three';
import { matchRig } from '../characters/RealismRetarget';   // [AA]

export interface Rig
{
	hips: THREE.Object3D; spine: THREE.Object3D; chest: THREE.Object3D; neck: THREE.Object3D; head: THREE.Object3D;
	upperArmL: THREE.Object3D; lowerArmL: THREE.Object3D; handL: THREE.Object3D;
	upperArmR: THREE.Object3D; lowerArmR: THREE.Object3D; handR: THREE.Object3D;
	thighL: THREE.Object3D; shinL: THREE.Object3D; footL: THREE.Object3D;
	thighR: THREE.Object3D; shinR: THREE.Object3D; footR: THREE.Object3D;
	/** bind (rest) local quaternions, by bone uuid, captured when the rig is first read */
	bind: { [uuid: string]: THREE.Quaternion };
	bindPos: { [uuid: string]: THREE.Vector3 };
	ok: boolean;
	/** [F] every rig bone above (no nulls), parents first: the pose guard list */
	all?: THREE.Object3D[];
	/** [F] finger chains per hand (base first), lazily filled by fingersOf() */
	fingersL?: Finger[];
	fingersR?: Finger[];
}

/** [F] One finger: its bones from the knuckle to the tip; thumb flag. */
export interface Finger { bones: THREE.Object3D[]; thumb: boolean; name: string; }

/** Normalised bone names (lower case, no 'mixamorig', no '.', ':' or '_'), per rig slot. */
const NAMES: { [slot: string]: string[] } = {
	hips: ['hips', 'bodylower', 'pelvis', 'hip', 'root'],
	spine: ['spine', 'spine1', 'bodyupper', 'torso'],
	chest: ['spine2', 'chest', 'upperchest', 'spine1'],
	neck: ['neck'],
	head: ['head'],
	upperArmL: ['leftarm', 'armupperl', 'upperarml', 'arml'],
	lowerArmL: ['leftforearm', 'armlowerl', 'forearml', 'lowerarml'],
	handL: ['lefthand', 'armhandl', 'handl'],
	upperArmR: ['rightarm', 'armupperr', 'upperarmr', 'armr'],
	lowerArmR: ['rightforearm', 'armlowerr', 'forearmr', 'lowerarmr'],
	handR: ['righthand', 'armhandr', 'handr'],
	thighL: ['leftupleg', 'legupperl', 'thighl', 'uplegl'],
	shinL: ['leftleg', 'leglowerl', 'shinl', 'calfl', 'lowerlegl'],
	footL: ['leftfoot', 'footl', 'legfootl'],
	thighR: ['rightupleg', 'legupperr', 'thighr', 'uplegr'],
	shinR: ['rightleg', 'leglowerr', 'shinr', 'calfr', 'lowerlegr'],
	footR: ['rightfoot', 'footr', 'legfootr'],
};

export function normBoneName(n: string): string
{
	return String(n || '').toLowerCase().replace(/^mixamorig[:_]?/, '').replace(/[.:_\s-]/g, '');
}

/** [AA] rig slot -> RealismRetarget canonical joint (spine / chest stay name-only: their meaning differs per rig) */
const FALLBACK: { [slot: string]: string } = {
	hips: 'Hips', neck: 'Neck', head: 'Head',
	upperArmL: 'LeftArm', lowerArmL: 'LeftForeArm', handL: 'LeftHand', upperArmR: 'RightArm', lowerArmR: 'RightForeArm', handR: 'RightHand',
	thighL: 'LeftUpLeg', shinL: 'LeftLeg', footL: 'LeftFoot', thighR: 'RightUpLeg', shinR: 'RightLeg', footR: 'RightFoot',
};

/** The rig of a character / NPC model (cached as obj.__realismRig). Bones missing from the model are null. */
export function findRig(obj: any): Rig
{
	if (!obj) return null;
	const cached: Rig = obj.__realismRig;
	if (cached && cached.hips && isUnder(cached.hips, obj)) return cached;   // model swapped: read again
	const found: any = {};
	const byName: { [n: string]: THREE.Object3D } = {};
	obj.traverse((o: any) =>
	{
		if (!(o.isBone || o.type === 'Bone')) return;
		const n = normBoneName(o.name);
		if (byName[n] === undefined) byName[n] = o;
	});
	for (const slot in NAMES)
	{
		if (!NAMES.hasOwnProperty(slot)) continue;
		const list = NAMES[slot];
		found[slot] = null;
		for (let i = 0; i < list.length; i++) if (byName[list[i]]) { found[slot] = byName[list[i]]; break; }
	}
	// [AA] limbs / hips / neck / head the names above miss (custom rigs: 'thigh_l', 'Bip01 L Calf', unnamed joints):
	// the retargeter's matcher. Only empty slots are filled, so the game's own rigs read exactly as before.
	let need = false;
	for (const slot in FALLBACK) if (FALLBACK.hasOwnProperty(slot) && !found[slot]) need = true;
	if (need)
	{
		try
		{
			const mr = matchRig(obj);
			const taken: any[] = [];
			for (const slot in found) if (found[slot]) taken.push(found[slot]);
			for (const slot in FALLBACK)
			{
				if (!FALLBACK.hasOwnProperty(slot) || found[slot]) continue;
				const b = mr && mr.slots[FALLBACK[slot]];
				if (b && taken.indexOf(b) < 0) { found[slot] = b; taken.push(b); }
			}
		}
		catch (e) { /* names only */ }
	}
	if (found.chest === found.spine) found.chest = null;
	const rig: Rig = found as Rig;
	rig.bind = {}; rig.bindPos = {};
	for (const slot in NAMES)
	{
		if (!NAMES.hasOwnProperty(slot)) continue;
		const b: any = (rig as any)[slot];
		if (!b) continue;
		rig.bind[b.uuid] = (b.__bindQuaternion ? b.__bindQuaternion : b.quaternion).clone();
		rig.bindPos[b.uuid] = b.position.clone();
	}
	rig.ok = !!(rig.upperArmR && rig.lowerArmR);
	rig.all = [];
	for (const slot in NAMES) if (NAMES.hasOwnProperty(slot) && (rig as any)[slot] && rig.all.indexOf((rig as any)[slot]) < 0) rig.all.push((rig as any)[slot]);
	obj.__realismRig = rig;
	return rig;
}

/** Bind (rest) quaternion of a rig bone, or null. */
export function bindQ(rig: Rig, bone: THREE.Object3D): THREE.Quaternion
{
	return rig && bone ? rig.bind[bone.uuid] || null : null;
}

function isUnder(o: THREE.Object3D, top: THREE.Object3D): boolean
{
	let p = o;
	while (p) { if (p === top) return true; p = p.parent; }
	return false;
}

const chain: THREE.Object3D[] = [];

/** Recomputes obj.matrixWorld (and its parents') from the current local transforms. No children. */
export function freshWorld(obj: THREE.Object3D): void
{
	if (!obj) return;
	chain.length = 0;
	let o: THREE.Object3D = obj;
	while (o) { chain.push(o); o = o.parent; }
	for (let i = chain.length - 1; i >= 0; i--)
	{
		const c: any = chain[i];
		if (c.matrixAutoUpdate !== false) c.updateMatrix();
		if (c.parent) c.matrixWorld.multiplyMatrices(c.parent.matrixWorld, c.matrix);
		else c.matrixWorld.copy(c.matrix);
	}
	chain.length = 0;
}

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3();

/** World position of an object whose world matrix is fresh (see freshWorld). */
export function worldPos(obj: THREE.Object3D, out: THREE.Vector3): THREE.Vector3
{
	return out.setFromMatrixPosition(obj.matrixWorld);
}

/** World quaternion of an object whose world matrix is fresh. */
export function worldQuat(obj: THREE.Object3D, out: THREE.Quaternion): THREE.Quaternion
{
	obj.matrixWorld.decompose(_p, out, _s);
	return out;
}

/** Turns `bone` so its world rotation becomes `q` (slerped by `blend` from its current local pose). Refreshes it. */
export function setWorldQuat(bone: THREE.Object3D, q: THREE.Quaternion, blend: number): void
{
	if (!bone || blend <= 0) return;
	if (bone.parent) { bone.parent.matrixWorld.decompose(_p, _q2, _s); _q.copy(_q2).inverse().multiply(q); }
	else _q.copy(q);
	if (blend >= 1) bone.quaternion.copy(_q); else bone.quaternion.slerp(_q, blend);
	bone.updateMatrixWorld(true);
}

/** Rotates `bone` by a world-space rotation `delta` (applied on top of its current world rotation). */
export function rotateWorld(bone: THREE.Object3D, delta: THREE.Quaternion, blend: number): void
{
	if (!bone || blend <= 0) return;
	worldQuat(bone, _q2);
	const tq = _tq.copy(delta).multiply(_q2);
	setWorldQuat(bone, tq, blend);
}
const _tq = new THREE.Quaternion();

const S = new THREE.Vector3(), E = new THREE.Vector3(), H = new THREE.Vector3(), T = new THREE.Vector3();
const d1 = new THREE.Vector3(), d2 = new THREE.Vector3(), pl = new THREE.Vector3(), want = new THREE.Vector3();
const dq = new THREE.Quaternion(), cur = new THREE.Quaternion();

/**
 * Two bone IK. `upper` (shoulder / hip), `lower` (elbow / knee), `end` (hand / foot bone, or null: then the
 * end is taken `endLen` along the lower bone's +Y). The end lands on `target` (or as close as the limb reaches),
 * the middle joint bends towards `pole` (a world point). The parent chain must have a fresh world matrix
 * (call freshWorld(upper.parent) first, or Character.updateMatrixWorld()).
 */
export function solveTwoBone(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3,
	pole: THREE.Vector3, blend: number, endLen: number = 0): boolean
{
	if (!upper || !lower || !upper.parent || blend <= 0) return false;
	upper.updateMatrixWorld(true);
	worldPos(upper, S); worldPos(lower, E);
	if (end) worldPos(end, H);
	else { H.set(0, endLen > 0 ? endLen : lower.position.length(), 0); lower.localToWorld(H); }
	const a = S.distanceTo(E), b = E.distanceTo(H);
	if (a < 1e-5 || b < 1e-5) return false;
	T.copy(target).sub(S);
	let d = T.length();
	if (d < 1e-5) return false;
	const dMax = (a + b) * 0.999, dMin = Math.abs(a - b) * 1.001 + 1e-4;
	const dc = Math.max(dMin, Math.min(dMax, d));
	T.multiplyScalar(1 / d);                                   // unit direction shoulder -> target
	d = dc;
	const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
	const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
	// bend direction: the pole, made perpendicular to the shoulder -> target line
	pl.copy(pole).sub(S);
	pl.addScaledVector(T, -pl.dot(T));
	if (pl.lengthSq() < 1e-10)
	{
		// pole on the line: bend away from the current elbow side
		pl.copy(E).sub(S); pl.addScaledVector(T, -pl.dot(T));
		if (pl.lengthSq() < 1e-10) pl.set(0, -1, 0).addScaledVector(T, T.y);
	}
	pl.normalize();
	want.copy(T).multiplyScalar(a * cosA).addScaledVector(pl, a * sinA).add(S);   // wanted elbow position
	// upper bone: rotate the current shoulder->elbow direction onto shoulder->wanted elbow
	d1.copy(E).sub(S).normalize();
	d2.copy(want).sub(S).normalize();
	dq.setFromUnitVectors(d1, d2);
	worldQuat(upper, cur);
	setWorldQuat(upper, cur.premultiply(dq), blend);         // also refreshes lower / end
	// lower bone: elbow->hand onto elbow->target
	worldPos(lower, E);
	if (end) worldPos(end, H); else { H.set(0, endLen > 0 ? endLen : lower.position.length(), 0); lower.localToWorld(H); }
	d1.copy(H).sub(E).normalize();
	d2.copy(S).addScaledVector(T, d).sub(E).normalize();
	dq.setFromUnitVectors(d1, d2);
	worldQuat(lower, cur);
	setWorldQuat(lower, cur.premultiply(dq), blend);
	return true;
}

/** Arm length (shoulder -> elbow -> hand) in world units, from fresh world matrices; 0 when unknown. */
export function limbLength(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D): number
{
	if (!upper || !lower) return 0;
	worldPos(upper, S); worldPos(lower, E);
	if (end) worldPos(end, H); else return S.distanceTo(E) * 2;
	return S.distanceTo(E) + E.distanceTo(H);
}

// ---------------------------------------------------------------------------
// [F] pose guard: procedural poses never accumulate, whatever tracks the clips have
// ---------------------------------------------------------------------------

interface Guard { base: THREE.Quaternion; wrote: THREE.Quaternion; has: boolean; }

function guardOf(b: any): Guard
{
	return b.__realismGuard || (b.__realismGuard = { base: new THREE.Quaternion(), wrote: new THREE.Quaternion(), has: false });
}

function sameQ(a: THREE.Quaternion, b: THREE.Quaternion): boolean
{
	return a.x === b.x && a.y === b.y && a.z === b.z && a.w === b.w;
}

/**
 * Call before posing `bones` this frame (after the mixer). A bone still holding exactly what guardEnd()
 * recorded last frame was not rewritten by any clip / system since, so its animation pose is put back first.
 * Then the current (animation) pose is remembered as the base.
 */
export function guardBegin(bones: THREE.Object3D[]): void
{
	for (let i = 0; i < bones.length; i++)
	{
		const b = bones[i];
		if (!b) continue;
		const g = guardOf(b);
		if (g.has && sameQ(b.quaternion, g.wrote)) b.quaternion.copy(g.base);
		g.base.copy(b.quaternion);
		g.has = false;
	}
}

/** Call after posing: remembers what was written, so next frame's guardBegin() can undo it if nothing else did. */
export function guardEnd(bones: THREE.Object3D[]): void
{
	for (let i = 0; i < bones.length; i++)
	{
		const b = bones[i];
		if (!b) continue;
		const g = guardOf(b);
		g.wrote.copy(b.quaternion);
		g.has = true;
	}
}

/** Stop posing `bones`: puts back the animation pose where our last write is still in place. */
export function guardRelease(bones: THREE.Object3D[]): void
{
	for (let i = 0; i < bones.length; i++)
	{
		const b = bones[i];
		if (!b) continue;
		const g: Guard = (b as any).__realismGuard;
		if (!g || !g.has) continue;
		if (sameQ(b.quaternion, g.wrote)) b.quaternion.copy(g.base);
		g.has = false;
	}
}

// ---------------------------------------------------------------------------
// [F] palm reach
// ---------------------------------------------------------------------------

const pr1 = new THREE.Vector3(), pr2 = new THREE.Vector3(), pr3 = new THREE.Vector3();

/** Palm centre of a hand: `palm` beyond the wrist along the forearm (elbow -> wrist). Fresh matrices needed. */
export function palmPoint(lower: THREE.Object3D, hand: THREE.Object3D, palm: number, out: THREE.Vector3): THREE.Vector3
{
	worldPos(lower, pr1);
	worldPos(hand, out);
	pr2.copy(out).sub(pr1);
	const l = pr2.length();
	if (l > 1e-6) out.addScaledVector(pr2, palm / l);
	return out;
}

/**
 * Two bone IK that lands the palm centre (palm metres past the wrist along the forearm) on `grip`. Two passes:
 * the second corrects for the forearm direction found by the first. `hand` gets its bind rotation relative to
 * the forearm (straight wrist), like the weapon grip.
 */
export function reachPalm(rig: Rig, left: boolean, grip: THREE.Vector3, pole: THREE.Vector3, blend: number, palm: number): boolean
{
	const upper = left ? rig.upperArmL : rig.upperArmR, lower = left ? rig.lowerArmL : rig.lowerArmR, hand = left ? rig.handL : rig.handR;
	if (!upper || !lower || !hand || blend <= 0) return false;
	if (palm <= 0) return solveTwoBone(upper, lower, hand, grip, pole, blend);
	// fixed point: wrist = grip - palm * forearmDir(solution). Pass 1 puts the wrist on the grip; each next pass
	// starts from the animation pose again with the forearm direction of the previous solution (converges in 2-3).
	_su.copy(upper.quaternion); _sl.copy(lower.quaternion);
	pr1.copy(grip);
	let ok = false;
	for (let it = 0; it < 4; it++)
	{
		if (it > 0) { upper.quaternion.copy(_su); lower.quaternion.copy(_sl); upper.updateMatrixWorld(true); }
		const last = it === 3;
		ok = solveTwoBone(upper, lower, hand, pr1, pole, last ? blend : 1);
		if (last) break;
		worldPos(lower, pr3); worldPos(hand, pr2);
		pr2.sub(pr3).normalize();
		pr3.copy(grip).addScaledVector(pr2, -palm);
		if (it > 0 && pr3.distanceToSquared(pr1) < 1e-8) { pr1.copy(pr3); it = 2; continue; }
		pr1.copy(pr3);
	}
	const bq = bindQ(rig, hand);
	if (bq) { hand.quaternion.slerp(bq, blend); hand.updateMatrixWorld(true); }
	return ok;
}
const _su = new THREE.Quaternion(), _sl = new THREE.Quaternion();

// ---------------------------------------------------------------------------
// [F] fingers
// ---------------------------------------------------------------------------

const FINGER_RE = /(thumb|index|middle|ring|pinky|little)/;

/** Finger chains of one hand (cached on the rig). Empty for rigs without finger bones (the boxman). */
export function fingersOf(rig: Rig, left: boolean): Finger[]
{
	if (!rig) return [];
	const cached = left ? rig.fingersL : rig.fingersR;
	if (cached) return cached;
	const hand: any = left ? rig.handL : rig.handR;
	const out: Finger[] = [];
	if (hand)
	{
		const kids: any[] = hand.children || [];
		for (let i = 0; i < kids.length; i++)
		{
			const k = kids[i];
			if (!(k.isBone || k.type === 'Bone')) continue;
			const m = FINGER_RE.exec(normBoneName(k.name));
			if (!m) continue;
			const bones: THREE.Object3D[] = [];
			let b: any = k;
			while (b && bones.length < 4)
			{
				const nb = normBoneName(b.name);
				if (!FINGER_RE.test(nb) || /end$/.test(nb) || (/4$/.test(nb) && bones.length >= 3)) break;
				bones.push(b);
				let next: any = null;
				for (let j = 0; j < (b.children || []).length; j++) if (b.children[j].isBone || b.children[j].type === 'Bone') { next = b.children[j]; break; }
				b = next;
			}
			if (bones.length) out.push({ bones: bones, thumb: m[1] === 'thumb', name: m[1] });
		}
	}
	if (left) rig.fingersL = out; else rig.fingersR = out;
	return out;
}

const fa = new THREE.Vector3(), fb = new THREE.Vector3(), fq = new THREE.Quaternion();

/**
 * Curls the fingers of one hand around a grip (amount 0..1). The curl axis is the knuckle line (index base ->
 * pinky base, world), so it works for any bone axis convention; the sign follows the hand side (palm side).
 */
export function curlFingers(rig: Rig, left: boolean, amount: number): void
{
	if (amount <= 0.001) return;
	const fingers = fingersOf(rig, left);
	if (!fingers.length) return;
	let idx: THREE.Object3D = null, pinky: THREE.Object3D = null;
	for (let i = 0; i < fingers.length; i++)
	{
		if (fingers[i].name === 'index') idx = fingers[i].bones[0];
		else if (fingers[i].name === 'pinky' || fingers[i].name === 'little') pinky = fingers[i].bones[0];
	}
	if (!idx || !pinky) return;
	worldPos(idx, fa); worldPos(pinky, fb);
	fb.sub(fa);
	if (fb.lengthSq() < 1e-10) return;
	fb.normalize();
	const sign = left ? 1 : -1;
	for (let i = 0; i < fingers.length; i++)
	{
		const f = fingers[i];
		for (let k = 0; k < f.bones.length; k++)
		{
			const ang = (f.thumb ? [0.25, 0.35, 0.3][k] || 0.3 : [0.95, 1.15, 0.8][k] || 0.8) * amount * sign;
			fq.setFromAxisAngle(fb, ang);
			rotateWorld(f.bones[k], fq, 1);
		}
	}
}

/** Every finger bone of both hands (for the pose guard). */
export function fingerBones(rig: Rig): THREE.Object3D[]
{
	const out: THREE.Object3D[] = [];
	const add = (list: Finger[]) => { for (let i = 0; i < list.length; i++) for (let k = 0; k < list[i].bones.length; k++) out.push(list[i].bones[k]); };
	add(fingersOf(rig, true)); add(fingersOf(rig, false));
	return out;
}
