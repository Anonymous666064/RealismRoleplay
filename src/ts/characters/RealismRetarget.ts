/*
 * RealismRetarget.ts  [AA]
 * ------------------------
 * Generic animation retargeter for character GLBs whose skeleton is not the game's own Mixamo rig
 * (Sketchfab / Unreal / Character Creator / Blender rigify / Biped exports, renamed or re-posed copies).
 *
 * Why: a model that borrows the game's walk / run / idle clips (male.glb, female.glb) gets tracks named after the
 * game's bones (Hips, LeftUpLeg, ...). When its own bones are called 'mixamorig:Hips', 'thigh_l', 'Bip01 L Thigh',
 * nothing binds and the model stays frozen in its bind pose while walking.
 *
 * 1. matchRig(scene): finds the 22 canonical joints (Hips, Spine, Spine1, Spine2, Neck, Head and per side Shoulder,
 *    Arm, ForeArm, Hand, UpLeg, Leg, Foot, ToeBase) by normalised name (prefixes / suffixes / side tokens / synonyms)
 *    and, for what names miss, by hierarchy (hips = the joint with two leg chains below and a spine chain above;
 *    sides by bind-pose x). The rest pose is captured on first read (the scene must be at rest then: fresh GLB or
 *    clone) and cached on scene.userData.
 * 2. retargetClip(clip, sourceScene, targetScene): bakes the clip onto the target rig at the source keyframe times.
 *    Per bone the source's model-space rotation change since its rest pose is applied to the target's rest pose:
 *        W_t(t) = A * (W_s(t) * W_sRest^-1) * A^-1 * W_tRest      (A = the rigs' facing frames, model space)
 *    which is q_t = q_tRest * q_sRest^-1 * q_s(t) written in model space, so different bone axes don't matter;
 *    then limbs (upper / lower arm and leg, foot, neck) are swung so the limb points where the source's does, which
 *    makes A-pose and T-pose binds walk alike. Hips position: the vertical bob and forward sway only (in place, root
 *    motion removed), scaled by the hip-height ratio. Other position tracks and scale tracks are dropped.
 *    Cached per (source clip, source rig, target rig signature): a rig is retargeted once, at load, never per frame.
 * 3. borrowClips(targetScene, ownClips, sourceGltf, sourceClips?): the clip list for a character: its own clips
 *    (plus 'idle' / 'walk' / 'run' / 'sitting' aliases for clips named 'Walking', 'Idle', 'Armature|mixamo.com|Layer0',
 *    ...) and, for the names it lacks, the source's clips retargeted. A rig with fewer than 12 matched joints keeps its
 *    own clips and logs one warning.
 * 4. rigReport(scene): matched / unmatched joints for the console (world.realismCharacters.rigReport('<id>')).
 */

import * as THREE from 'three';
import { skinnedRestBounds } from '../characters/RealismSkinMeasure';   // (not './': the headless k/env.js redirects './Realism*')

export const SLOTS: string[] = [
	'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
	'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
	'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
];
/** A rig needs at least this many matched joints to be retargeted. */
export const MIN_CORE = 12;

/** Limb joints swung to point at their child like the source's (bone -> child slot). */
const AIM: { [slot: string]: string } = {
	LeftShoulder: 'LeftArm', RightShoulder: 'RightArm',
	LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand', RightArm: 'RightForeArm', RightForeArm: 'RightHand',
	LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', LeftFoot: 'LeftToeBase',
	RightUpLeg: 'RightLeg', RightLeg: 'RightFoot', RightFoot: 'RightToeBase',
	Neck: 'Head',
};

/** Synonym table: normalised base name (no side, no separators) -> joint class. */
const SYN: { [base: string]: string } = {
	hips: 'hips', hip: 'hips', pelvis: 'hips', root: 'root', cog: 'hips',
	spine: 'spine', chest: 'spine', upperchest: 'spine', torso: 'spine', abdomen: 'spine', abdomenupper: 'spine', abdomenlower: 'spine', chestupper: 'spine', chestlower: 'spine',
	neck: 'neck', necklower: 'neck', head: 'head',
	shoulder: 'shoulder', clavicle: 'shoulder', collar: 'shoulder', collarbone: 'shoulder',
	arm: 'arm', upperarm: 'arm', uparm: 'arm', armupper: 'arm', shldr: 'arm', shldrbend: 'arm',
	forearm: 'forearm', lowerarm: 'forearm', elbow: 'forearm', armlower: 'forearm', forearmbend: 'forearm',
	hand: 'hand', wrist: 'hand', armhand: 'hand',
	upleg: 'upleg', thigh: 'upleg', upperleg: 'upleg', legupper: 'upleg', thighbend: 'upleg',
	leg: 'leg', calf: 'leg', shin: 'leg', lowerleg: 'leg', knee: 'leg', leglower: 'leg',
	foot: 'foot', ankle: 'foot', legfoot: 'foot',
	toe: 'toe', toebase: 'toe', toes: 'toe', ball: 'toe',
};
const CLASS_SLOT: { [cls: string]: string } = {
	shoulder: 'Shoulder', arm: 'Arm', forearm: 'ForeArm', hand: 'Hand', upleg: 'UpLeg', leg: 'Leg', foot: 'Foot', toe: 'ToeBase',
};

export interface ParsedBone { side: string; base: string; cls: string; end: boolean }

/**
 * Parses a bone name: side ('L' | 'R' | ''), normalised base and joint class ('' when unknown).
 * 'mixamorig:LeftUpLeg' -> L upleg; 'thigh_l' -> L upleg; 'Bip01 L Thigh' -> L upleg; 'CC_Base_R_Forearm' -> R forearm;
 * 'DEF-upper_arm.L' / 'upper_armL' -> L arm; 'spine_01' -> spine; 'Head_end' -> end marker.
 */
export function parseBoneName(name: string): ParsedBone
{
	let s = String(name || '');
	// everything up to the last ':' or '|' is a namespace ('mixamorig:', 'Armature|')
	const cut = Math.max(s.lastIndexOf(':'), s.lastIndexOf('|'));
	if (cut >= 0) s = s.slice(cut + 1);
	s = s.replace(/_\$assimpfbx\$_\w+$/i, '');
	// prefixes
	for (let k = 0; k < 3; k++)
		s = s.replace(/^(mixamorig\d*[_]?|armature[_.]|cc_base_|valvebiped[_.]|bip0*1[\s_]?|bip[\s_]|def[-_.]|org[-_.]|mch[-_.]|b[-_.](?=[a-z]))/i, '');
	// camel-case single-letter side at the end: 'thighL', 'upper_armR' (GLTFLoader removes the '.' of 'thigh.L')
	let side = '';
	// suffixes: '_end' / 'End' leaf markers (not 'ForearmBend'), '.001', '_01'
	let end = false;
	if (/(?:[._\s-][eE][nN][dD]|End)$/.test(s) && s.length > 4) { end = true; s = s.replace(/[._\s-]?(?:end|End|END)$/, ''); }
	let m = /^(.*[a-z0-9_])([LR])$/.exec(s);
	if (m && !/[A-Z]$/.test(m[1])) { side = m[2]; s = m[1]; }
	// DAZ style 'lThighBend', 'rForearmBend'
	if (!side && (m = /^([lr])([A-Z].*)$/.exec(s))) { side = m[1].toUpperCase(); s = m[2]; }
	let low = s.toLowerCase();
	low = low.replace(/\.\d{3}$/, '');
	if (!side)
	{
		if ((m = /^(left|right)[\s_.-]*(.+)$/.exec(low))) { side = m[1] === 'left' ? 'L' : 'R'; low = m[2]; }
		else if ((m = /^([lr])[\s_.-]+(.+)$/.exec(low))) { side = m[1] === 'l' ? 'L' : 'R'; low = m[2]; }
		else if ((m = /^(.+?)[\s_.-]*(left|right)$/.exec(low))) { side = m[2] === 'left' ? 'L' : 'R'; low = m[1]; }
		else if ((m = /^(.+?)[\s_.-]+([lr])$/.exec(low))) { side = m[2] === 'l' ? 'L' : 'R'; low = m[1]; }
		else if ((m = /^(.+?)[\s_.-]+([lr])[\s_.-]*(\d+)$/.exec(low))) { side = m[2] === 'l' ? 'L' : 'R'; low = m[1] + m[3]; }
	}
	low = low.replace(/[\s_.-]+\d+$/, '');          // spine_01, neck_01, upperarm_l_01
	let base = low.replace(/[\s_.\-]/g, '');
	let cls = SYN[base] || '';
	if (!cls && /^spine\d*$/.test(base)) cls = 'spine';
	if (!cls && /^neck\d*$/.test(base)) cls = 'neck';
	if (!cls && /^chest\d*$/.test(base)) cls = 'spine';
	if (!cls && /^(.+?)\d+$/.test(base) && SYN[base.replace(/\d+$/, '')] && !/^(hand|toe|foot)/.test(base)) cls = SYN[base.replace(/\d+$/, '')];
	if (end) cls = '';
	// arm / leg classes only make sense with a side ('Leg' without a side is a group node on some rigs)
	if (!side && cls && CLASS_SLOT[cls]) cls = '';
	if (side && (cls === 'hips' || cls === 'root' || cls === 'spine' || cls === 'neck' || cls === 'head')) cls = '';
	return { side, base, cls, end };
}

// ------------------------------------------------------------------ rig

export interface RigInfo
{
	slots: { [slot: string]: any };     // canonical slot -> bone
	count: number;                      // matched slots
	byName: number;                     // of which by name
	bones: any[];                       // every bone of the scene
	ok: boolean;                        // count >= MIN_CORE
	signature: string;
	frameQ: THREE.Quaternion;           // canonical (x left, y up, z forward) -> model space
	restLocal: { [slot: string]: THREE.Quaternion };
	restModelQ: { [slot: string]: THREE.Quaternion };
	restModelP: { [slot: string]: THREE.Vector3 };
	hipHeight: number;                  // hips above the lowest drawn point (model units)
	legLength: number;
	order: string[];                    // matched slots, parents first
}

const isBone = (o: any) => !!o && (o.isBone || o.type === 'Bone');

function depth(o: any): number { let d = 0; while (o && o.parent) { d++; o = o.parent; } return d; }

function isAncestor(a: any, b: any): boolean { let p = b ? b.parent : null; while (p) { if (p === a) return true; p = p.parent; } return false; }

function modelInv(scene: any): THREE.Matrix4 { scene.updateMatrixWorld(true); return new THREE.Matrix4().getInverse(scene.matrixWorld); }

function modelPos(inv: THREE.Matrix4, o: any, out: THREE.Vector3): THREE.Vector3 { return out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv); }

function modelQuat(sceneQInv: THREE.Quaternion, o: any, out: THREE.Quaternion): THREE.Quaternion
{
	o.matrixWorld.decompose(_v0, out, _v1);
	return out.premultiply(sceneQInv);
}

const _v0 = new THREE.Vector3(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion();

function sceneQInv(scene: any): THREE.Quaternion
{
	const q = new THREE.Quaternion();
	scene.matrixWorld.decompose(_v0, q, _v1);
	return q.inverse();
}

/** Subtree joints of b along the single-child path (the chain a limb is made of), b first. */
function chainFrom(b: any, max: number): any[]
{
	const out: any[] = [];
	let c = b;
	while (c && out.length < max)
	{
		out.push(c);
		const kids = c.children.filter(isBone);
		if (kids.length !== 1) break;
		c = kids[0];
	}
	return out;
}

function countBones(o: any): number { let n = 0; o.traverse((x: any) => { if (isBone(x)) n++; }); return n; }

/** Hierarchy fallback: fills slots the names left empty. */
function byHierarchy(scene: any, bones: any[], slots: { [s: string]: any }, used: Set<any>): void
{
	const inv = modelInv(scene);
	const P = (o: any) => modelPos(inv, o, new THREE.Vector3());
	// hips: a joint with >= 3 child chains, two ending below it (legs), one above (spine)
	let hips = slots.Hips || null;
	const classify = (h: any) =>
	{
		const hp = P(h);
		const kids = h.children.filter(isBone);
		const down: any[] = [], up: any[] = [];
		for (const k of kids)
		{
			let lo = Infinity, hi = -Infinity;
			k.traverse((x: any) => { if (!isBone(x)) return; const y = P(x).y; if (y < lo) lo = y; if (y > hi) hi = y; });
			if (lo < hp.y - 1e-6 && hi <= hp.y + (hp.y - lo) * 0.25) down.push(k); else if (hi > hp.y) up.push(k);
		}
		return { down, up };
	};
	if (!hips)
	{
		let best = 0;
		for (const b of bones)
		{
			const c = classify(b);
			if (c.down.length >= 2 && c.up.length >= 1) { const n = countBones(b); if (n > best) { best = n; hips = b; } }
		}
		if (hips && !used.has(hips)) { slots.Hips = hips; used.add(hips); }
	}
	if (!hips) return;
	const cl = classify(hips);
	const put = (slot: string, b: any) => { if (b && !slots[slot] && !used.has(b)) { slots[slot] = b; used.add(b); } };
	// legs: the two lowest-reaching chains, side by bind-pose x (+x = the character's left, glTF faces +z)
	const legs = cl.down.slice(0, 4).sort((a: any, b: any) => countBones(b) - countBones(a)).slice(0, 2);
	if (legs.length === 2)
	{
		legs.sort((a: any, b: any) => P(b).x - P(a).x);
		for (let i = 0; i < 2; i++)
		{
			const s = i === 0 ? 'Left' : 'Right';
			const ch = chainFrom(legs[i], 6);
			// a short pelvis offset joint before the thigh on some rigs: the thigh is the joint after which the chain drops most
			put(s + 'UpLeg', ch[0]); put(s + 'Leg', ch[1]); put(s + 'Foot', ch[2]); put(s + 'ToeBase', ch[3]);
		}
	}
	// spine: up the chain until the chest (a joint with 3+ child chains: neck + arms)
	const spineRoot = cl.up.sort((a: any, b: any) => countBones(b) - countBones(a))[0];
	if (!spineRoot) return;
	const spine: any[] = [];
	let c = spineRoot, chest: any = null;
	while (c && spine.length < 8)
	{
		spine.push(c);
		const kids = c.children.filter(isBone);
		if (kids.length >= 3) { chest = c; break; }
		if (!kids.length) break;
		c = kids.sort((a: any, b: any) => countBones(b) - countBones(a))[0];
	}
	if (spine.length)
	{
		put('Spine', spine[0]);
		if (spine.length >= 3) put('Spine1', spine[1]);
		if (spine.length >= 2) put('Spine2', spine[spine.length - 1]);
	}
	if (!chest) return;
	const cp = P(chest);
	const kids = chest.children.filter(isBone);
	let neck: any = null, bestUp = -Infinity;
	for (const k of kids) { const p = P(k); const up = (p.y - cp.y) - Math.abs(p.x - cp.x); if (up > bestUp) { bestUp = up; neck = k; } }
	if (neck)
	{
		const nc = chainFrom(neck, 3);
		put('Neck', nc[0]);
		if (nc[1]) put('Head', nc[1]);
	}
	const arms = kids.filter((k: any) => k !== neck).sort((a: any, b: any) => Math.abs(P(b).x - cp.x) - Math.abs(P(a).x - cp.x)).slice(0, 2);
	if (arms.length === 2)
	{
		arms.sort((a: any, b: any) => P(b).x - P(a).x);
		for (let i = 0; i < 2; i++)
		{
			const s = i === 0 ? 'Left' : 'Right';
			const ch = chainFrom(arms[i], 6);
			// up to the hand (the joint where the fingers branch or the chain ends)
			if (ch.length >= 4) { put(s + 'Shoulder', ch[0]); put(s + 'Arm', ch[1]); put(s + 'ForeArm', ch[2]); put(s + 'Hand', ch[3]); }
			else if (ch.length === 3) { put(s + 'Arm', ch[0]); put(s + 'ForeArm', ch[1]); put(s + 'Hand', ch[2]); }
		}
	}
}

/** Reads (and caches on scene.userData) the canonical joints of a character scene. The scene must be at rest. */
export function matchRig(scene: any): RigInfo
{
	if (!scene) return null;
	const ud: any = scene.userData || (scene.userData = {});
	if (ud.__rtRig && ud.__rtRig.bones.length && ud.__rtRig.bones[0] && isAncestor(scene, ud.__rtRig.bones[0])) return ud.__rtRig;
	const bones: any[] = [];
	scene.traverse((o: any) => { if (isBone(o)) bones.push(o); });
	const slots: { [s: string]: any } = {};
	const used = new Set<any>();
	const cand: { [k: string]: any[] } = {};
	const spines: any[] = [];
	const roots: any[] = [];
	for (const b of bones)
	{
		const p = parseBoneName(b.name);
		if (!p.cls) continue;
		if (p.cls === 'spine') { spines.push(b); continue; }
		if (p.cls === 'root') { roots.push(b); continue; }
		const slot = CLASS_SLOT[p.cls] ? (p.side === 'L' ? 'Left' : 'Right') + CLASS_SLOT[p.cls] : p.cls === 'hips' ? 'Hips' : p.cls === 'neck' ? 'Neck' : 'Head';
		(cand[slot] || (cand[slot] = [])).push(b);
	}
	// the shallowest candidate wins (twist / helper joints sit below the real one)
	for (const slot in cand) { const l = cand[slot].sort((a: any, b: any) => depth(a) - depth(b)); slots[slot] = l[0]; used.add(l[0]); }
	// 'root' is the hips only when the thighs hang from it
	if (!slots.Hips) for (const r of roots) { if ((slots.LeftUpLeg && slots.LeftUpLeg.parent === r) || (slots.RightUpLeg && slots.RightUpLeg.parent === r)) { slots.Hips = r; used.add(r); break; } }
	// spine joints by hierarchy order (hips side first)
	if (spines.length)
	{
		spines.sort((a: any, b: any) => depth(a) - depth(b));
		// keep the chain under the hips (and above the neck) when we know them
		const chain = spines.filter((s: any) => (!slots.Hips || isAncestor(slots.Hips, s)) && (!slots.Neck || isAncestor(s, slots.Neck) || s === slots.Neck.parent));
		const l = chain.length ? chain : spines;
		slots.Spine = l[0]; used.add(l[0]);
		if (l.length >= 3) { slots.Spine1 = l[1]; used.add(l[1]); }
		if (l.length >= 2) { slots.Spine2 = l[l.length - 1]; used.add(l[l.length - 1]); }
	}
	let byName = 0;
	for (const k in slots) if (slots[k]) byName++;
	if (byName < SLOTS.length) { try { byHierarchy(scene, bones, slots, used); } catch (e) { /* names only */ } }
	return finishRig(scene, bones, slots, byName);
}

function finishRig(scene: any, bones: any[], slots: { [s: string]: any }, byName: number): RigInfo
{
	const inv = modelInv(scene);
	const sq = sceneQInv(scene);
	const restLocal: any = {}, restModelQ: any = {}, restModelP: any = {};
	const order: string[] = [];
	for (const s of SLOTS)
	{
		const b = slots[s];
		if (!b) continue;
		order.push(s);
		restLocal[s] = ((b as any).__bindQuaternion || b.quaternion).clone();
		restModelQ[s] = modelQuat(sq, b, new THREE.Quaternion());
		restModelP[s] = modelPos(inv, b, new THREE.Vector3());
	}
	order.sort((a, b) => depth(slots[a]) - depth(slots[b]));
	// facing frame: up = hips -> head, left = right thigh -> left thigh
	const P = restModelP;
	const up = new THREE.Vector3(0, 1, 0), left = new THREE.Vector3(1, 0, 0);
	const top = P.Head || P.Neck || P.Spine2 || P.Spine;
	if (P.Hips && top && top.distanceTo(P.Hips) > 1e-6) up.subVectors(top, P.Hips).normalize();
	const lr = P.LeftUpLeg && P.RightUpLeg ? [P.LeftUpLeg, P.RightUpLeg] : P.LeftArm && P.RightArm ? [P.LeftArm, P.RightArm] : P.LeftShoulder && P.RightShoulder ? [P.LeftShoulder, P.RightShoulder] : null;
	if (lr) left.subVectors(lr[0], lr[1]);
	left.addScaledVector(up, -left.dot(up));
	if (left.lengthSq() < 1e-10) left.set(1, 0, 0).addScaledVector(up, -up.x);
	left.normalize();
	const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
	const m = new THREE.Matrix4().makeBasis(left, up, fwd);
	const frameQ = new THREE.Quaternion().setFromRotationMatrix(m);
	// hips height above the lowest drawn point, leg length (model units)
	let legLength = 0;
	for (const s of ['Left', 'Right'])
	{
		const a = P[s + 'UpLeg'], k = P[s + 'Leg'], f = P[s + 'Foot'];
		if (a && k && f) legLength = Math.max(legLength, a.distanceTo(k) + k.distanceTo(f));
	}
	let hipHeight = 0;
	if (P.Hips)
	{
		// skinnedRestBounds measures in world space: only comparable when the scene root sits at the origin unrotated
		const e = scene.matrixWorld.elements;
		const ident = Math.abs(e[0] - 1) + Math.abs(e[5] - 1) + Math.abs(e[10] - 1) + Math.abs(e[12]) + Math.abs(e[13]) + Math.abs(e[14]) < 1e-6;
		const sr = ident ? skinnedRestBounds(scene) : null;
		if (sr && Math.abs(up.y) > 0.7) hipHeight = P.Hips.y - sr.minY;
		if (!(hipHeight > 1e-6)) hipHeight = legLength * 1.05;
	}
	let count = order.length;
	const r3 = (q: THREE.Quaternion) => [q.x, q.y, q.z, q.w].map((v) => v.toFixed(3)).join(',');
	let sig = bones.length + '#';
	for (const s of order) sig += s + '=' + slots[s].name + '@' + r3(restLocal[s]) + ';';
	if (P.Hips) sig += 'h' + P.Hips.toArray().map((v: number) => v.toFixed(3)).join(',') + 'f' + r3(frameQ);
	const rig: RigInfo = { slots, count, byName: Math.min(byName, count), bones, ok: count >= MIN_CORE, signature: sig, frameQ, restLocal, restModelQ, restModelP, hipHeight, legLength, order };
	(scene.userData || (scene.userData = {})).__rtRig = rig;
	return rig;
}

/** Matched / unmatched joints, for the console. */
export function rigReport(scene: any): { matched: { [slot: string]: string }; missing: string[]; unmatched: string[]; byName: number; count: number; ok: boolean }
{
	const rig = matchRig(scene);
	if (!rig) return null;
	const matched: any = {}, missing: string[] = [], unmatched: string[] = [];
	const usedB = new Set<any>();
	for (const s of SLOTS) { if (rig.slots[s]) { matched[s] = rig.slots[s].name; usedB.add(rig.slots[s]); } else missing.push(s); }
	for (const b of rig.bones) if (!usedB.has(b)) unmatched.push(b.name);
	return { matched, missing, unmatched, byName: rig.byName, count: rig.count, ok: rig.ok };
}

// ------------------------------------------------------------------ clips

const CACHE: { [key: string]: THREE.AnimationClip } = {};
export const retargetStats = { built: 0, hits: 0, warned: 0 };
const WARNED: { [k: string]: boolean } = {};

function trackNode(name: string): { node: string; prop: string }
{
	const i = name.lastIndexOf('.');
	return i < 0 ? { node: name, prop: '' } : { node: name.slice(0, i), prop: name.slice(i + 1) };
}

function findByName(bones: any[], n: string): any
{
	for (const b of bones) if (b.name === n) return b;
	const san = (THREE as any).PropertyBinding && (THREE as any).PropertyBinding.sanitizeNodeName ? (THREE as any).PropertyBinding.sanitizeNodeName : (x: string) => x;
	for (const b of bones) if (san(b.name) === n) return b;
	return null;
}

/** Warns once per model that its rig can't take borrowed clips. */
export function warnRig(label: string, rig: RigInfo): void
{
	const k = label || '?';
	if (WARNED[k]) return;
	WARNED[k] = true;
	retargetStats.warned++;
	console.warn('[Realism] character ' + k + ': only ' + (rig ? rig.count : 0) + ' of ' + SLOTS.length + ' joints matched the game rig (need ' + MIN_CORE + '); using the model\'s own animations only. Check its bones with realismWorld.realismCharacters.rigReport(\'<id>\').');
}

/**
 * The clip retargeted from sourceScene's rig onto targetScene's rig (cached), or null when either rig is not usable.
 * Same rig (same signature): the clip itself.
 */
export function retargetClip(clip: THREE.AnimationClip, sourceScene: any, targetScene: any, label?: string): THREE.AnimationClip
{
	if (!clip || !sourceScene || !targetScene) return null;
	const src = matchRig(sourceScene), dst = matchRig(targetScene);
	if (!src || !dst || !src.ok) return null;
	if (!dst.ok) { warnRig(label || targetScene.name, dst); return null; }
	if (src.signature === dst.signature) return clip;
	const key = clip.uuid + '|' + src.signature + '|' + dst.signature;
	const hit = CACHE[key];
	if (hit) { retargetStats.hits++; return hit; }
	const out = bake(clip, sourceScene, src, targetScene, dst);
	if (out) { CACHE[key] = out; retargetStats.built++; }
	return out;
}

function bake(clip: THREE.AnimationClip, sScene: any, src: RigInfo, tScene: any, dst: RigInfo): THREE.AnimationClip
{
	// source tracks that move the source skeleton (rotations of every joint, translations; scale ignored)
	const drive: { bone: any; prop: string; interp: any }[] = [];
	const times: number[] = [];
	for (const t of clip.tracks)
	{
		const tn = trackNode(t.name);
		if (tn.prop !== 'quaternion' && tn.prop !== 'position') continue;
		const b = findByName(src.bones, tn.node);
		if (!b) continue;
		drive.push({ bone: b, prop: tn.prop, interp: (t as any).createInterpolant() });
		for (let i = 0; i < t.times.length; i++) times.push(t.times[i]);
	}
	if (!drive.length) return null;
	let T = Array.from(new Set(times.map((x) => Math.round(x * 1e4) / 1e4))).sort((a, b) => a - b);
	const dur = clip.duration > 0 ? clip.duration : T[T.length - 1] || 1;
	if (T.length > 150 || T.length < 2)
	{
		const n = Math.max(2, Math.min(150, Math.round(dur * 30) + 1));
		T = [];
		for (let i = 0; i < n; i++) T.push(dur * i / (n - 1));
	}
	// save both skeletons (restored at the end: the shared GLB scenes stay untouched)
	const saved: { o: any; q: THREE.Quaternion; p: THREE.Vector3 }[] = [];
	for (const b of src.bones) saved.push({ o: b, q: b.quaternion.clone(), p: b.position.clone() });
	for (const b of dst.bones) saved.push({ o: b, q: b.quaternion.clone(), p: b.position.clone() });
	try
	{
		sScene.updateMatrixWorld(true); tScene.updateMatrixWorld(true);
		const sInv = modelInv(sScene), sQi = sceneQInv(sScene);
		const tQi = sceneQInv(tScene), tInv = modelInv(tScene);
		// A: source canonical frame -> target canonical frame (model spaces)
		const A = dst.frameQ.clone().multiply(src.frameQ.clone().inverse());
		const Ai = A.clone().inverse();
		const slots = dst.order.filter((s) => !!src.slots[s]);
		// target child offsets in the bone's own frame (for the limb swing)
		const aimLocal: { [s: string]: THREE.Vector3 } = {};
		for (const s of slots)
		{
			const c = AIM[s];
			if (!c || !src.slots[c] || !dst.slots[c]) continue;
			const d = new THREE.Vector3().subVectors(dst.restModelP[c], dst.restModelP[s]);
			if (d.lengthSq() < 1e-12) continue;
			aimLocal[s] = d.normalize().applyQuaternion(dst.restModelQ[s].clone().inverse());
		}
		// hips translation: canonical-frame offset from rest, scaled by the hip-height ratio, lateral dropped
		const hipsT = dst.slots.Hips && src.slots.Hips && drive.some((d) => d.bone === src.slots.Hips && d.prop === 'position');
		const ratio = src.hipHeight > 1e-9 && dst.hipHeight > 1e-9 ? dst.hipHeight / src.hipHeight : (src.legLength > 1e-9 && dst.legLength > 1e-9 ? dst.legLength / src.legLength : 1);
		const sFi = src.frameQ.clone().inverse();
		const hipParentInv = hipsT && dst.slots.Hips.parent ? new THREE.Matrix4().getInverse(new THREE.Matrix4().multiplyMatrices(tInv, dst.slots.Hips.parent.matrixWorld)) : new THREE.Matrix4();
		const vals: { [s: string]: number[] } = {};
		for (const s of slots) vals[s] = [];
		const hipOff: THREE.Vector3[] = [];
		const Ws = new THREE.Quaternion(), D = new THREE.Quaternion(), Wt = new THREE.Quaternion(), Pq = new THREE.Quaternion(), C = new THREE.Quaternion();
		const pa = new THREE.Vector3(), pb = new THREE.Vector3(), dS = new THREE.Vector3(), dT = new THREE.Vector3();
		for (let ti = 0; ti < T.length; ti++)
		{
			const t = T[ti];
			// pose the source
			for (const d of drive)
			{
				const r = d.interp.evaluate(t);
				if (d.prop === 'quaternion') d.bone.quaternion.set(r[0], r[1], r[2], r[3]).normalize();
				else d.bone.position.set(r[0], r[1], r[2]);
			}
			sScene.updateMatrixWorld(true);
			// pose the target, parents first
			for (const s of slots)
			{
				const sb = src.slots[s], tb = dst.slots[s];
				modelQuat(sQi, sb, Ws);
				D.copy(Ws).multiply(_q0.copy(src.restModelQ[s]).inverse());     // source change since rest (model space)
				D.premultiply(A).multiply(Ai);                                  // in the target's frame
				Wt.copy(D).multiply(dst.restModelQ[s]);
				const al = aimLocal[s];
				if (al)
				{
					modelPos(sInv, sb, pa); modelPos(sInv, src.slots[AIM[s]], pb);
					dS.subVectors(pb, pa);
					if (dS.lengthSq() > 1e-12)
					{
						dS.normalize().applyQuaternion(A);
						dT.copy(al).applyQuaternion(Wt);
						C.setFromUnitVectors(dT, dS);
						Wt.premultiply(C);
					}
				}
				// local = parent(model)^-1 * wanted(model)
				if (tb.parent) { modelQuat(tQi, tb.parent, Pq); tb.quaternion.copy(Pq.inverse().multiply(Wt)); }
				else tb.quaternion.copy(Wt);
				tb.quaternion.normalize();
				tb.updateMatrixWorld(true);
				const v = vals[s];
				const q = tb.quaternion;
				const n = v.length;
				// sign consistent with the previous key (no 360-degree flips when interpolating)
				if (n >= 4 && v[n - 4] * q.x + v[n - 3] * q.y + v[n - 2] * q.z + v[n - 1] * q.w < 0) v.push(-q.x, -q.y, -q.z, -q.w);
				else v.push(q.x, q.y, q.z, q.w);
			}
			if (hipsT)
			{
				modelPos(sInv, src.slots.Hips, pa);
				hipOff.push(pa.sub(src.restModelP.Hips).applyQuaternion(sFi).clone());
			}
		}
		const tracks: THREE.KeyframeTrack[] = [];
		for (const s of slots) tracks.push(new THREE.QuaternionKeyframeTrack(dst.slots[s].name + '.quaternion', T.slice(), vals[s]));
		if (hipsT && hipOff.length)
		{
			// in place: remove the forward travel (root motion), keep the bob and the forward sway
			const z0 = hipOff[0].z, z1 = hipOff[hipOff.length - 1].z;
			const travel = Math.abs(z1 - z0) > 0.05 * (src.hipHeight || 1);
			const pv: number[] = [];
			const tFrame = dst.frameQ;
			for (let i = 0; i < hipOff.length; i++)
			{
				const o = hipOff[i];
				const z = travel ? o.z - (z1 - z0) * (T[i] - T[0]) / Math.max(1e-6, T[T.length - 1] - T[0]) : o.z;
				_v2.set(0, o.y, z).multiplyScalar(ratio).applyQuaternion(tFrame).add(dst.restModelP.Hips).applyMatrix4(hipParentInv);
				pv.push(_v2.x, _v2.y, _v2.z);
			}
			tracks.push(new (THREE as any).VectorKeyframeTrack(dst.slots.Hips.name + '.position', T.slice(), pv));
		}
		const out = new THREE.AnimationClip(clip.name, dur, tracks);
		(out as any).__retargeted = true;
		return out;
	}
	finally
	{
		for (const s of saved) { s.o.quaternion.copy(s.q); s.o.position.copy(s.p); }
		sScene.updateMatrixWorld(true); tScene.updateMatrixWorld(true);
	}
}

// ------------------------------------------------------------------ clip lists

const CANON: { name: string; re: RegExp }[] = [
	{ name: 'idle', re: /idle|breath|stand(?!.*up)|rest(?!.*less)/i },
	{ name: 'walk', re: /walk/i },
	{ name: 'run', re: /run|jog|sprint/i },
	{ name: 'sitting', re: /sit(?!.*(up|down|stand))/i },
];

/** True when the clip list has a clip named exactly name (case-insensitive). */
export function hasClip(list: any[], name: string): boolean
{
	const n = name.toLowerCase();
	for (const c of list || []) if (c && String(c.name).toLowerCase() === n) return true;
	return false;
}

/** Finds a clip by its canonical name, also under the usual export names ('Walking', 'Idle_01', 'Armature|Walk'). */
export function findCanonClip(list: any[], name: string): any
{
	const n = name.toLowerCase();
	for (const c of list || []) if (c && String(c.name).toLowerCase() === n) return c;
	const e = CANON.filter((x) => x.name === n)[0];
	if (!e) return null;
	for (const c of list || []) { const cn = String(c && c.name || '').replace(/^.*[|:]/, ''); if (c && e.re.test(cn)) return c; }
	return null;
}

/**
 * The model's own clips plus 'idle' / 'walk' / 'run' / 'sitting' aliases for clips exported under other names.
 * A lone clip with an unrecognised name ('Armature|mixamo.com|Layer0', 'Take 001') becomes 'idle'.
 */
export function canonicalClips(own: any[]): any[]
{
	const out = (own || []).filter((c) => !!c).slice();
	for (const e of CANON)
	{
		if (hasClip(out, e.name)) continue;
		const c = findCanonClip(own, e.name);
		if (c) out.push(new THREE.AnimationClip(e.name, c.duration, c.tracks));
	}
	if (out.length === 1 && !hasClip(out, 'idle') && !findCanonClip(out, 'walk') && !findCanonClip(out, 'run')) out.push(new THREE.AnimationClip('idle', out[0].duration, out[0].tracks));
	return out;
}

/**
 * Clip list for a character scene: its own clips (with canonical aliases) + the source's clips it lacks, retargeted.
 * sourceClips defaults to sourceGltf.animations ('walk', 'run' of the game's male / female GLB).
 * The scene must be at rest (fresh clone). Precomputed once; never per frame.
 */
export function borrowClips(targetScene: any, own: any[], sourceGltf: any, label?: string, sourceClips?: any[]): any[]
{
	const out = canonicalClips(own);
	if (!sourceGltf || !sourceGltf.scene || !targetScene) return out;
	const list = sourceClips || sourceGltf.animations || [];
	let rig: RigInfo = null;
	for (const c of list)
	{
		if (!c || hasClip(out, c.name)) continue;
		if (!rig) { rig = matchRig(targetScene); if (!rig || !rig.ok) { warnRig(label || targetScene.name, rig); return out; } }
		const r = retargetClip(c, sourceGltf.scene, targetScene, label);
		if (r) out.push(r);
	}
	return out;
}

/** True when the scene's rig is the game's own (exact Mixamo joint names): nothing to retarget. */
export function isGameRig(scene: any): boolean
{
	let n = 0;
	scene.traverse((o: any) => { if (isBone(o) && (o.name === 'Hips' || o.name === 'LeftUpLeg' || o.name === 'RightUpLeg' || o.name === 'LeftArm' || o.name === 'RightArm')) n++; });
	return n >= 5;
}

if (typeof window !== 'undefined') (window as any).RealismRetarget = { matchRig, rigReport, retargetClip, borrowClips, canonicalClips, parseBoneName, stats: retargetStats };
