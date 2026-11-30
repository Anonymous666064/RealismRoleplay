/*
 * StorySit.ts  [U]
 * ----------------
 * Rig independent seated pose for story actors (and Adrian's stand-in when the player sits in a scene).
 *
 * Why: the shared NPC sit clip (RealismNPCs.createPoseClip) rotates UpLeg / Leg by fixed angles (+0.9 / -1.35 rad)
 * about each bone's LOCAL X axis. The local axes of the male and female GLBs (and of any custom cast file) are not
 * the same as the model's axes (UpLeg rest rotation is ~180 deg about a slightly different axis per rig), so the
 * thighs end up ~50 deg instead of horizontal, splayed sideways, with the shins sticking out through the chair. On top
 * of that the old StoryActor shrank a sitting model to 0.72 and hung it from its hip height.
 *
 * Here the pose is solved in MODEL space instead: each bone is swung so that its child joint points where a seated
 * person's does (thigh forward and level, shin straight down, foot back in its standing orientation = flat on the
 * floor, upper arms down and forearms resting on the lap). That only uses joint positions, so it works for any
 * skeleton whatever its bind / rest axes. The result is a static AnimationClip (one key per bone) plus the measured
 * seated geometry (hip height above the soles, knee reach) used to put the hips on the seat and the feet on the floor.
 *
 * Solved once per source scene (cached on the scene's userData), never per frame.
 */

import * as THREE from 'three';

export interface SitPose
{
	clip: THREE.AnimationClip;
	/** In the model's own units (before the actor's scale), relative to the model origin. */
	soleY: number;        // lowest point of the shoes while seated
	hipY: number;         // hip joint height while seated
	hipZ: number;         // hip joint forward offset (model +Z = forward)
	kneeZ: number;        // knee forward offset
	/** Measured angles (radians) for tests / tuning: thigh pitch from horizontal, knee bend, shin from vertical, foot pitch change. */
	angles: { thighL: number; thighR: number; kneeL: number; kneeR: number; shinL: number; shinR: number; footL: number; footR: number };
}

const norm = (s: string) => String(s || '').replace(/^.*[:|]/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

const SLOTS: { [slot: string]: string[] } = {
	hips: ['hips', 'pelvis'],
	upL: ['leftupleg', 'leftthigh', 'thighl', 'lthigh', 'upperlegl', 'leftupperleg'],
	upR: ['rightupleg', 'rightthigh', 'thighr', 'rthigh', 'upperlegr', 'rightupperleg'],
	legL: ['leftleg', 'leftcalf', 'calfl', 'lcalf', 'lowerlegl', 'leftlowerleg', 'leftshin'],
	legR: ['rightleg', 'rightcalf', 'calfr', 'rcalf', 'lowerlegr', 'rightlowerleg', 'rightshin'],
	footL: ['leftfoot', 'footl', 'lfoot'],
	footR: ['rightfoot', 'footr', 'rfoot'],
	toeL: ['lefttoebase', 'lefttoe', 'toel', 'ltoe', 'lefttoes'],
	toeR: ['righttoebase', 'righttoe', 'toer', 'rtoe', 'righttoes'],
	armL: ['leftarm', 'leftupperarm', 'upperarml', 'lupperarm'],
	armR: ['rightarm', 'rightupperarm', 'upperarmr', 'rupperarm'],
	foreL: ['leftforearm', 'leftlowerarm', 'lowerarml', 'lforearm'],
	foreR: ['rightforearm', 'rightlowerarm', 'lowerarmr', 'rforearm'],
	handL: ['lefthand', 'handl', 'lhand'],
	handR: ['righthand', 'handr', 'rhand'],
};

/** Finds the bones the pose needs by normalised name (mixamorig: prefixes, _L / .R suffixes). */
export function findSitBones(scene: THREE.Object3D): { [slot: string]: any }
{
	const by: { [n: string]: any } = {};
	scene.traverse((o: any) => { if (o.isBone || o.type === 'Bone') { const n = norm(o.name); if (!by[n]) by[n] = o; } });
	const out: { [slot: string]: any } = {};
	for (const k in SLOTS) for (const n of SLOTS[k]) if (by[n]) { out[k] = by[n]; break; }
	return out;
}

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qs = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _w = new THREE.Vector3();
const _inv = new THREE.Matrix4();

/** Joint position in the scene root's space. */
function pos(scene: THREE.Object3D, o: any, out: THREE.Vector3): THREE.Vector3
{
	o.getWorldPosition(out);
	return scene.worldToLocal(out);
}

/** World rotation of o, expressed in the scene root's space. */
function rotIn(scene: THREE.Object3D, o: any, out: THREE.Quaternion): THREE.Quaternion
{
	o.getWorldQuaternion(out);
	scene.getWorldQuaternion(_qs);
	return out.premultiply(_qs.inverse());
}

/** Sets o's model-space rotation (scene root space) by changing its local quaternion. */
function setRot(scene: THREE.Object3D, o: any, modelQ: THREE.Quaternion): void
{
	if (o.parent) { rotIn(scene, o.parent, _qp); o.quaternion.copy(_qp.inverse().multiply(modelQ)); }
	else o.quaternion.copy(modelQ);
	o.updateMatrixWorld(true);
}

/** Swings bone so the direction bone -> child points along want (model space, unit). */
function aim(scene: THREE.Object3D, bone: any, child: any, want: THREE.Vector3): void
{
	if (!bone || !child) return;
	scene.updateMatrixWorld(true);
	pos(scene, bone, _a); pos(scene, child, _b);
	_d.subVectors(_b, _a);
	if (_d.lengthSq() < 1e-10) return;
	_d.normalize();
	_q.setFromUnitVectors(_d, want);
	rotIn(scene, bone, _qw);
	_qw.premultiply(_q);
	setRot(scene, bone, _qw);
}

function angle(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number
{
	const la = Math.sqrt(ax * ax + ay * ay + az * az), lb = Math.sqrt(bx * bx + by * by + bz * bz);
	if (la < 1e-9 || lb < 1e-9) return 0;
	return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb))));
}

/**
 * Solves the seated pose for a model scene (left as it was afterwards). Cached per scene.
 * opts.lap: forearms on the lap (default true).
 */
export function solveSitPose(scene: THREE.Object3D, name?: string, opts?: { lap?: boolean }): SitPose
{
	const ud: any = (scene as any).userData || ((scene as any).userData = {});
	if (ud.__storySit) return ud.__storySit;
	const B = findSitBones(scene);
	const touched: any[] = [];
	const saved: THREE.Quaternion[] = [];
	for (const k in B) { touched.push(B[k]); saved.push(B[k].quaternion.clone()); }
	scene.updateMatrixWorld(true);

	// model forward: toes are in front of the ankles (fall back to +Z)
	let fwdSign = 1;
	if (B.footL && B.toeL) { pos(scene, B.footL, _a); pos(scene, B.toeL, _b); if (_b.z - _a.z < -0.001 * Math.abs(_b.y - _a.y + 1)) fwdSign = -1; }
	// standing measurements: sole below the ankle, foot orientation (kept = flat)
	const box = new THREE.Box3().setFromObject(scene);
	const restFootL = new THREE.Quaternion(), restFootR = new THREE.Quaternion();
	let ankleL = 0, ankleR = 0;
	if (B.footL) { rotIn(scene, B.footL, restFootL); ankleL = pos(scene, B.footL, _a).y - box.min.y; }
	if (B.footR) { rotIn(scene, B.footR, restFootR); ankleR = pos(scene, B.footR, _a).y - box.min.y; }
	const restToeL = B.footL && B.toeL ? new THREE.Vector3().subVectors(pos(scene, B.toeL, _b), pos(scene, B.footL, _a)) : null;
	const restToeR = B.footR && B.toeR ? new THREE.Vector3().subVectors(pos(scene, B.toeR, _b), pos(scene, B.footR, _a)) : null;

	// thighs: forward and level, a little apart; shins: straight down
	const thighWantL = new THREE.Vector3(0.07, 0, fwdSign).normalize();
	const thighWantR = new THREE.Vector3(-0.07, 0, fwdSign).normalize();
	// which side is +X? (left leg of a model facing +Z sits at +X)
	if (B.upL && B.upR) { const xl = pos(scene, B.upL, _a).x, xr = pos(scene, B.upR, _b).x; if (xl < xr) { thighWantL.x = -thighWantL.x; thighWantR.x = -thighWantR.x; } }
	const down = new THREE.Vector3(0, -1, 0);
	aim(scene, B.upL, B.legL, thighWantL);
	aim(scene, B.upR, B.legR, thighWantR);
	aim(scene, B.legL, B.footL, down);
	aim(scene, B.legR, B.footR, down);
	if (B.footL) setRot(scene, B.footL, restFootL);
	if (B.footR) setRot(scene, B.footR, restFootR);
	// arms down at the sides, forearms forward onto the thighs
	if (!opts || opts.lap !== false)
	{
		const sideL = B.armL && B.armR && pos(scene, B.armL, _a).x < pos(scene, B.armR, _b).x ? -1 : 1;
		aim(scene, B.armL, B.foreL, _w.set(0.16 * sideL, -1, 0.1 * fwdSign).normalize().clone());
		aim(scene, B.armR, B.foreR, _w.set(-0.16 * sideL, -1, 0.1 * fwdSign).normalize().clone());
		aim(scene, B.foreL, B.handL, _w.set(-0.12 * sideL, -0.45, fwdSign).normalize().clone());
		aim(scene, B.foreR, B.handR, _w.set(0.12 * sideL, -0.45, fwdSign).normalize().clone());
	}
	scene.updateMatrixWorld(true);

	// measure
	const P = (o: any) => o ? pos(scene, o, new THREE.Vector3()) : null;
	const hip = P(B.hips) || new THREE.Vector3(0, box.max.y * 0.52, 0);
	const upL = P(B.upL), upR = P(B.upR), kL = P(B.legL), kR = P(B.legR), fL = P(B.footL), fR = P(B.footR), tL = P(B.toeL), tR = P(B.toeR);
	let soleY = box.min.y;
	if (fL) soleY = fL.y - ankleL;
	if (fR) soleY = Math.min(soleY, fR.y - ankleR);
	const ang = { thighL: 0, thighR: 0, kneeL: 0, kneeR: 0, shinL: 0, shinR: 0, footL: 0, footR: 0 };
	const legAngles = (u: THREE.Vector3, k: THREE.Vector3, f: THREE.Vector3, t: THREE.Vector3, restToe: THREE.Vector3, side: string) =>
	{
		if (!u || !k || !f) return;
		const tx = k.x - u.x, ty = k.y - u.y, tz = k.z - u.z;
		const sx = f.x - k.x, sy = f.y - k.y, sz = f.z - k.z;
		(ang as any)['thigh' + side] = Math.asin(Math.max(-1, Math.min(1, ty / Math.max(1e-9, Math.sqrt(tx * tx + ty * ty + tz * tz)))));
		(ang as any)['knee' + side] = angle(tx, ty, tz, sx, sy, sz);
		(ang as any)['shin' + side] = angle(sx, sy, sz, 0, -1, 0);
		if (t && restToe) (ang as any)['foot' + side] = angle(t.x - f.x, t.y - f.y, t.z - f.z, restToe.x, restToe.y, restToe.z);
	};
	legAngles(upL, kL, fL, tL, restToeL, 'L');
	legAngles(upR, kR, fR, tR, restToeR, 'R');
	const hipY = upL && upR ? (upL.y + upR.y) / 2 : hip.y;
	const hipZ = upL && upR ? (upL.z + upR.z) / 2 : hip.z;
	const kneeZ = kL && kR ? (kL.z + kR.z) / 2 : hipZ + 0.45 * fwdSign;

	// clip: one static key per changed bone (the solved local rotation)
	const tracks: THREE.KeyframeTrack[] = [];
	for (const k of ['upL', 'upR', 'legL', 'legR', 'footL', 'footR', 'armL', 'armR', 'foreL', 'foreR'])
	{
		const b = B[k];
		if (!b) continue;
		const q = b.quaternion;
		const v = [q.x, q.y, q.z, q.w];
		tracks.push(new THREE.QuaternionKeyframeTrack(b.name + '.quaternion', [0, 1], v.concat(v)));
	}
	// put the scene back exactly as it was
	for (let i = 0; i < touched.length; i++) touched[i].quaternion.copy(saved[i]);
	scene.updateMatrixWorld(true);

	const res: SitPose = {
		clip: new THREE.AnimationClip(name || 'story_sit', 1, tracks),
		soleY, hipY, hipZ: hipZ * fwdSign, kneeZ: kneeZ * fwdSign, angles: ang,
	};
	ud.__storySit = res;
	return res;
}
