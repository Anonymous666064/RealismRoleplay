import * as THREE from 'three';
import { skinnedRestBounds } from './RealismSkinMeasure';   // [v47] true skinned height (fixes giant picked characters)
import * as CANNON from 'cannon';
import * as _ from 'lodash';
import * as Utils from '../core/FunctionLibrary';

import { KeyBinding } from '../core/KeyBinding';
import { VectorSpringSimulator } from '../physics/spring_simulation/VectorSpringSimulator';
import { RelativeSpringSimulator } from '../physics/spring_simulation/RelativeSpringSimulator';
import { Idle } from './character_states/Idle';
import { EnteringVehicle } from './character_states/vehicles/EnteringVehicle';
import { ExitingVehicle } from './character_states/vehicles/ExitingVehicle';
import { OpenVehicleDoor as OpenVehicleDoor } from './character_states/vehicles/OpenVehicleDoor';
import { Driving } from './character_states/vehicles/Driving';
import { ExitingAirplane } from './character_states/vehicles/ExitingAirplane';
import { ICharacterAI } from '../interfaces/ICharacterAI';
import { World } from '../world/World';
import { IControllable } from '../interfaces/IControllable';
import { ICharacterState } from '../interfaces/ICharacterState';
import { IWorldEntity } from '../interfaces/IWorldEntity';
import { VehicleSeat } from '../vehicles/VehicleSeat';
import { Vehicle } from '../vehicles/Vehicle';
import { CollisionGroups } from '../enums/CollisionGroups';
import { CapsuleCollider } from '../physics/colliders/CapsuleCollider';
import { VehicleEntryInstance } from './VehicleEntryInstance';
import { SeatType } from '../enums/SeatType';
import { GroundImpactData } from './GroundImpactData';
import { ClosestObjectFinder } from '../core/ClosestObjectFinder';
import { Object3D } from 'three';
import { EntityType } from '../enums/EntityType';
import { relaxIdleClip } from '../world/RealismIdleAnim'; // [L]
import { matchRig } from '../characters/RealismRetarget'; // [AA] any rig naming (custom Sketchfab models)
import { solveSitPose } from '../story/StorySit'; // [AA] seated pose solved per rig

export class Character extends THREE.Object3D implements IWorldEntity
{
        public updateOrder: number = 1;
        public entityType: EntityType = EntityType.Character;

        public height: number = 0;
        public tiltContainer: THREE.Group;
        public modelContainer: THREE.Group;
        public materials: THREE.Material[] = [];
        public mixer: THREE.AnimationMixer;
        public animations: any[];

        // Realism fix: bind pose cache, captured by setAnimations() and used by setAnimation()
        // to reset every bone to its rest pose before each clip change. See setAnimations() for
        // the full explanation of why this is needed for clean transitions to the synthetic clips.
        public bindPoseBones: { [name: string]: THREE.Bone } = {};
        public bindPose: { [name: string]: { position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 } } = {};
        /** Realism fix: Y of the model's hip bone relative to the model's feet (bounds minY), in the model's raw local units. Auto-detected in setAnimations(). */
        public bindHipY: number = 0;
        /** Realism fix: seating configuration (set by RealismPlayer from realism-config.js -> seating). */
        public seatingConfig: any = {
                vehicleCushion: 0.15,     // metres: hip above vehicle seat reference point (was 0.4, too high)
                furnitureCushion: 0.06,   // metres: hip above furniture seat surface (prevents buttock clipping)
                bedSurfaceOffset: 0.08,   // metres: body above bed surface (prevents sinking into mattress)
                seatedModelScale: 0.85,   // visual model scale when seated (was 0.72, too small for realism)
        };

        // Movement
        public acceleration: THREE.Vector3 = new THREE.Vector3();
        public velocity: THREE.Vector3 = new THREE.Vector3();
        public arcadeVelocityInfluence: THREE.Vector3 = new THREE.Vector3();
        public velocityTarget: THREE.Vector3 = new THREE.Vector3();
        /** Realism (A14): called at the end of every physics post step (swimming buoyancy). */
        public realismPostStep: (body: CANNON.Body) => void = null;
        /** Realism (A14): first person eye height change while seated / lying (metres, negative = lower). */
        public realismEyeDrop: number = 0;
        public arcadeVelocityIsAdditive: boolean = false;

        public defaultVelocitySimulatorDamping: number = 0.8;
        public defaultVelocitySimulatorMass: number = 50;
        public velocitySimulator: VectorSpringSimulator;
        public moveSpeed: number = 4;
        public angularVelocity: number = 0;
        public orientation: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
        public orientationTarget: THREE.Vector3 = new THREE.Vector3(0, 0, 1);
        public defaultRotationSimulatorDamping: number = 0.5;
        public defaultRotationSimulatorMass: number = 10;
        public rotationSimulator: RelativeSpringSimulator;
        public viewVector: THREE.Vector3;
        public actions: { [action: string]: KeyBinding };
        public characterCapsule: CapsuleCollider;
        
        // Ray casting
        public rayResult: CANNON.RaycastResult = new CANNON.RaycastResult();
        public rayHasHit: boolean = false;
        public rayCastLength: number = 0.57;
        public raySafeOffset: number = 0.03;
        public wantsToJump: boolean = false;
        public initJumpSpeed: number = -1;
        public groundImpactData: GroundImpactData = new GroundImpactData();
        public raycastBox: THREE.Mesh;
        
        public world: World;
        public charState: ICharacterState;
        public behaviour: ICharacterAI;

        // Realism: health and death system. The player starts at 100 and dies at 0.
        // On death, the capsule's fixedRotation is disabled so it tips over naturally
        // (a simplified ragdoll: the body falls and rolls based on physics + impact direction).
        public health: number = 100;
        public isDead: boolean = false;
        public deadFallAngle: number = 0;    // accumulated tilt while falling
        public deadFallAxis: THREE.Vector3 = new THREE.Vector3(1, 0, 0);  // axis to tilt around

        // Vehicles
        public controlledObject: IControllable;
        public occupyingSeat: VehicleSeat = null;
        public vehicleEntryInstance: VehicleEntryInstance = null;
        /** Realism weapons: while set (aiming), the character faces this flat direction and strafes. */
        public aimDirection: THREE.Vector3 = null;

        // Realism player scale (RealismPlayer.ts). 1 = the original Sketchbook boxman (about 1.02 m).
        /** Standing size multiplier: visuals, capsule, ray, camera distance. */
        public playerScale: number = 1;
        /** Size while sitting in a vehicle (the built-in vehicles are made for scale 1). */
        public seatedScale: number = 1;
        /** Walk / run / jump speed multiplier that goes with playerScale. */
        public speedFactor: number = 1;
        /** Visual size applied this frame (blends between playerScale and seatedScale). */
        public modelScale: number = 1;
        /** Normalizes imported character models to the original 1.024 m visual height. */
        public modelBaseScale: number = 1;
        public modelBaseMinY: number = 0;
        public modelFitScale: number = 1;
        public modelFitY: number = 0;
        public modelSeatedScale: number = 0.72;
        public modelSeatedY: number = 0;
        public realismGender: string = 'male';
        /** Set by vehicle enter / exit states each frame: 0 = standing size, 1 = seated size. -1 = automatic. */
        public seatBlendOverride: number = -1;
        /** Gait speed multiplier; normalized imported models keep this at 1. */
        public loopAnimRate: number = 1;
        /** Third person camera distance at scale 1 (multiplied by playerScale). */
        public cameraDistanceBase: number = 1.6;
        /** [Y] Third person camera target height offset (metres) for a picked character's height (RealismCharacters.ts). */
        public cameraHeightOffset: number = 0;
        /** First person (RealismFirstPerson.ts): while set, the body faces this flat direction at once and strafes. */
        public firstPersonLook: THREE.Vector3 = null;
        private fpMoveDir: THREE.Vector3 = new THREE.Vector3();
        
        private physicsEnabled: boolean = true;

        constructor(gltf: any)
        {
                super();

                gltf.scene.updateMatrixWorld(true);
                const modelBounds = new THREE.Box3().setFromObject(gltf.scene);
                this.height = modelBounds.max.y - modelBounds.min.y;
                this.modelBaseMinY = modelBounds.min.y;
                this.bboxMinY = modelBounds.min.y;
                this.skinRest = skinnedRestBounds(gltf.scene);   // [v47]
                this.modelBaseScale = Number.isFinite(this.height) && this.height > 0 ? 1.024 / this.height : 1;
                this.readCharacterData(gltf);
                this.setAnimations(gltf.animations, gltf.scene);

                // The visuals group is centered for easy character tilting
                this.tiltContainer = new THREE.Group();
                this.add(this.tiltContainer);

                // Model container is used to reliably ground the character, as animation can alter the position of the model itself
                this.modelContainer = new THREE.Group();
                this.modelContainer.position.y = -0.57;
                this.tiltContainer.add(this.modelContainer);
                this.modelContainer.add(gltf.scene);
                this.modelContainer.scale.setScalar(this.modelBaseScale);
                this.modelContainer.position.y = -0.57 - this.modelBaseMinY * this.modelBaseScale;

                this.mixer = new THREE.AnimationMixer(gltf.scene);

                this.velocitySimulator = new VectorSpringSimulator(60, this.defaultVelocitySimulatorMass, this.defaultVelocitySimulatorDamping);
                this.rotationSimulator = new RelativeSpringSimulator(60, this.defaultRotationSimulatorMass, this.defaultRotationSimulatorDamping);

                this.viewVector = new THREE.Vector3();

                // Actions
                this.actions = {
                        'up': new KeyBinding('KeyW'),
                        'down': new KeyBinding('KeyS'),
                        'left': new KeyBinding('KeyA'),
                        'right': new KeyBinding('KeyD'),
                        'run': new KeyBinding('ShiftLeft'),
                        'jump': new KeyBinding('Space'),
                        'use': new KeyBinding('KeyE'),
                        'enter': new KeyBinding('KeyF'),
                        'enter_passenger': new KeyBinding('KeyG'),
                        'seat_switch': new KeyBinding('KeyX'),
                        'primary': new KeyBinding('Mouse0'),
                        'secondary': new KeyBinding('Mouse1'),
                };

                // Physics
                // Player Capsule
                this.characterCapsule = new CapsuleCollider({
                        mass: 1,
                        position: new CANNON.Vec3(),
                        height: 0.5,
                        radius: 0.25,
                        segments: 8,
                        friction: 0.0
                });
                // capsulePhysics.physical.collisionFilterMask = ~CollisionGroups.Trimesh;
                this.characterCapsule.body.shapes.forEach((shape) => {
                        // tslint:disable-next-line: no-bitwise
                        shape.collisionFilterMask = ~CollisionGroups.TrimeshColliders;
                });
                this.characterCapsule.body.allowSleep = false;

                // Move character to different collision group for raycasting
                this.characterCapsule.body.collisionFilterGroup = 2;

                // Disable character rotation
                this.characterCapsule.body.fixedRotation = true;
                this.characterCapsule.body.updateMassProperties();

                // Ray cast debug
                const boxGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
                const boxMat = new THREE.MeshLambertMaterial({
                        color: 0xff0000
                });
                this.raycastBox = new THREE.Mesh(boxGeo, boxMat);
                this.raycastBox.visible = false;

                // Physics pre/post step callback bindings
                this.characterCapsule.body.preStep = (body: CANNON.Body) => { this.physicsPreStep(body, this); };
                this.characterCapsule.body.postStep = (body: CANNON.Body) => { this.physicsPostStep(body, this); };

                // States
                this.setState(new Idle(this));
        }

        public setAnimations(animations: any[] = [], root?: THREE.Object3D): void
        {
                this.animations = (animations || []).slice();
                if (!root) return;

                const bones: { [name: string]: THREE.Bone } = {};
                root.traverse((node: any) => { if (node.isBone) bones[node.name] = node; });

                // Realism fix: cache the bind pose (position + quaternion + scale) of every bone
                // so that setAnimation() can reset all bones to bind pose before each clip change.
                // Without this, bones that are not animated by the new clip (e.g. the legs when
                // switching from "walk" to the synthetic "idle" which only animates Spine+Head)
                // would stay frozen in their previous pose, so the character never returns to idle.
                this.bindPoseBones = {};
                this.bindPose = {};
                for (const boneName in bones)
                {
                        const b = bones[boneName];
                        this.bindPoseBones[boneName] = b;
                        this.bindPose[boneName] = {
                                position: b.position.clone(),
                                quaternion: b.quaternion.clone(),
                                scale: b.scale.clone(),
                        };
                        // Realism fix: also store the bind quaternion on the bone's userData so the
                        // weapon system's pointArm() can slerp the forearm back to its bind pose
                        // (instead of identity, which twists the Mixamo model's arm badly).
                        (b as any).__bindQuaternion = b.quaternion.clone();
                }

                // Realism fix: auto-detect the model's hip bone Y position (relative to the
                // model's feet, i.e. bounds minY) in the model's raw local units. This is
                // used by seatOffsetYAuto() and restOffsetYAuto() to position the character
                // so the model's hip lands at the seat/bed surface, instead of using a
                // fixed 0.6m offset that was only correct for the 1.024m-tall boxman.
                //
                // We look for the standard bone names used by Mixamo rigs (male.glb /
                // female.glb / female-athlete.glb) and the boxman's root bone. The hip
                // world position is read BEFORE the model is parented to modelContainer,
                // so it is in the gltf.scene's local frame (the model's raw local units).
                this.bindHipY = 0.5 * this.height; // fallback: 50% of model height
                const hipBoneNames = ['Hips', 'hip', 'pelvis', 'Pelvis', 'root', 'Root'];
                for (const hipName of hipBoneNames)
                {
                        const hipBone = bones[hipName];
                        if (hipBone)
                        {
                                const hipWorldPos = new THREE.Vector3();
                                hipBone.getWorldPosition(hipWorldPos);
                                this.bindHipY = hipWorldPos.y - this.modelBaseMinY;
                                break;
                        }
                }
                // [AA] custom rigs ('mixamorigHips', 'pelvis_01', unnamed): the retargeter's matcher finds the hips
                const gameRig = !!bones['LeftUpLeg'] && !!bones['RightUpLeg'];
                if (!bones['Hips'] && !bones['hip'] && !bones['pelvis'] && !bones['Pelvis'] && !bones['root'] && !bones['Root'])
                {
                        try
                        {
                                const rig = matchRig(root);
                                if (rig && rig.slots.Hips)
                                {
                                        const hp = new THREE.Vector3();
                                        rig.slots.Hips.getWorldPosition(hp);
                                        this.bindHipY = hp.y - this.modelBaseMinY;
                                }
                        }
                        catch (e) { /* keep the fallback */ }
                }

                const times = [0, 0.5, 1];
                const addRotation = (tracks: THREE.KeyframeTrack[], name: string, axis: THREE.Vector3, angle: number, oscillate: boolean): void =>
                {
                        const bone = bones[name];
                        if (!bone) return;
                        const values: number[] = [];
                        const phases = oscillate ? [-1, 1, -1] : [1, 1, 1];
                        for (let i = 0; i < phases.length; i++)
                        {
                                const offset = new THREE.Quaternion().setFromAxisAngle(axis, angle * phases[i]);
                                const pose = bone.quaternion.clone().multiply(offset);
                                values.push(pose.x, pose.y, pose.z, pose.w);
                        }
                        tracks.push(new THREE.QuaternionKeyframeTrack(name + '.quaternion', times, values));
                };

                // Realism fix: build a synthetic clip that animates EVERY bone. Bones listed in
                // `specs` get the specified rotation offset (in their local frame, multiplied onto
                // their bind pose). Every other bone gets a static track at its bind pose, so that
                // when the clip is the only active action, three.js's AnimationMixer writes bind
                // pose to those bones every frame. This is what makes transitions between
                // GLB-baked clips (walk/run/jump/etc., 72 channels) and the synthetic clips
                // (idle/sitting/driving/talking/wave) reset cleanly instead of leaving the legs
                // stuck in mid-walk or the arms stuck mid-wave.
                const buildFullClip = (name: string, specs: { [boneName: string]: { axis: THREE.Vector3; angle: number; oscillate?: boolean } }): void =>
                {
                        if (this.animations.some((clip) => clip && String(clip.name).toLowerCase() === name.toLowerCase())) return;
                        const tracks: THREE.KeyframeTrack[] = [];
                        for (const boneName in bones)
                        {
                                const bone = bones[boneName];
                                if (!bone) continue;
                                const spec = specs[boneName];
                                const values: number[] = [];
                                if (spec)
                                {
                                        const phases = spec.oscillate ? [-1, 1, -1] : [1, 1, 1];
                                        for (let i = 0; i < phases.length; i++)
                                        {
                                                const offset = new THREE.Quaternion().setFromAxisAngle(spec.axis, spec.angle * phases[i]);
                                                const pose = bone.quaternion.clone().multiply(offset);
                                                values.push(pose.x, pose.y, pose.z, pose.w);
                                        }
                                }
                                else
                                {
                                        // Static track at bind pose so this bone is driven back to rest
                                        // whenever this clip is the only one playing.
                                        const q = bone.quaternion;
                                        for (let i = 0; i < 3; i++) values.push(q.x, q.y, q.z, q.w);
                                }
                                tracks.push(new THREE.QuaternionKeyframeTrack(boneName + '.quaternion', times, values));
                        }
                        this.animations.push(new THREE.AnimationClip(name, 1, tracks));
                };

                // idle: small Spine + Head sway; everything else held at bind pose.
                const hadIdleClip = this.animations.some((clip) => clip && String(clip.name).toLowerCase() === 'idle'); // [L]
                buildFullClip('idle', {
                        Spine: { axis: new THREE.Vector3(0, 0, 1), angle: 0.018, oscillate: true },
                        Head: { axis: new THREE.Vector3(0, 0, 1), angle: 0.012, oscillate: true },
                });
                if (!hadIdleClip) relaxIdleClip(this.animations[this.animations.length - 1], root); // [L] arms down at the sides, not the bind A-pose

                // sitting: FIXED rotations.
                // The Mixamo-style skeletons (male.glb / female.glb / female-athlete.glb) store the
                // leg bones with an almost 180-degree rotation around X in the bind pose, which
                // flips the local Y and Z axes. For the LEFT UPLEG, a POSITIVE rotation around
                // local X swings the knee BACKWARD (away from a seated pose). The previous code
                // used +0.9 rad for the upper legs and -1.35 rad for the lower legs, which is
                // exactly the wrong sign for both -- that is why the legs curve backwards and the
                // knee bends the wrong way. The correct directions, verified against the
                // boxman.glb baked "sitting" clip (delta about -1.68 rad on the upper leg and
                // +1.46 rad on the lower leg), are:
                //   - Upper legs: NEGATIVE around X, about -1.6 rad -> thigh horizontal, knee forward.
                //   - Lower legs: POSITIVE around X, about +1.5 rad -> shin vertical, foot down.
                // [AA] a custom rig (not the game's LeftUpLeg / LeftLeg names): its seated pose is solved from its own
                // joint positions (StorySit) instead of the fixed Mixamo axis rotations below, which bind to nothing there
                if (!gameRig && !this.animations.some((clip) => clip && String(clip.name).toLowerCase() === 'sitting'))
                {
                        try
                        {
                                const sp = solveSitPose(root, 'sitting');
                                if (sp && sp.clip && sp.clip.tracks.length >= 4) this.animations.push(sp.clip.name === 'sitting' ? sp.clip : new THREE.AnimationClip('sitting', sp.clip.duration, sp.clip.tracks));
                        }
                        catch (e) { /* the synthetic clip below */ }
                }
                buildFullClip('sitting', {
                        LeftUpLeg: { axis: new THREE.Vector3(1, 0, 0), angle: -1.6 },
                        RightUpLeg: { axis: new THREE.Vector3(1, 0, 0), angle: -1.6 },
                        LeftLeg: { axis: new THREE.Vector3(1, 0, 0), angle: 1.5 },
                        RightLeg: { axis: new THREE.Vector3(1, 0, 0), angle: 1.5 },
                });

                // driving: keep the legs in the sitting pose (otherwise the character would
                // visually stand up inside the car when the Driving state switches to the
                // "driving" clip) and put the arms forward onto the wheel.
                buildFullClip('driving', {
                        LeftUpLeg: { axis: new THREE.Vector3(1, 0, 0), angle: -1.6 },
                        RightUpLeg: { axis: new THREE.Vector3(1, 0, 0), angle: -1.6 },
                        LeftLeg: { axis: new THREE.Vector3(1, 0, 0), angle: 1.5 },
                        RightLeg: { axis: new THREE.Vector3(1, 0, 0), angle: 1.5 },
                        LeftArm: { axis: new THREE.Vector3(0, 0, 1), angle: -0.45 },
                        RightArm: { axis: new THREE.Vector3(0, 0, 1), angle: 0.45 },
                        LeftForeArm: { axis: new THREE.Vector3(1, 0, 0), angle: -0.65 },
                        RightForeArm: { axis: new THREE.Vector3(1, 0, 0), angle: -0.65 },
                });

                // talking / wave: small upper-body motion; lower body held at bind pose.
                buildFullClip('talking', {
                        Head: { axis: new THREE.Vector3(0, 1, 0), angle: 0.035, oscillate: true },
                        LeftArm: { axis: new THREE.Vector3(0, 0, 1), angle: 0.12, oscillate: true },
                });
                buildFullClip('wave', {
                        RightArm: { axis: new THREE.Vector3(0, 0, 1), angle: 0.75, oscillate: true },
                        RightForeArm: { axis: new THREE.Vector3(0, 1, 0), angle: 0.5, oscillate: true },
                });
        }

        /**
         * Realism: resizes this character. scale 1 = original. Rebuilds the physics capsule (spheres from
         * 0.07 * scale to 1.07 * scale above the feet, like the original 0.07..1.07), the ground ray, speeds,
         * jump and the camera distance. `capsuleRadius` caps the capsule radius (metres) so a big character
         * still fits through doorways; `speedFactor` defaults to sqrt(scale).
         */
        public applyPlayerScale(scale: number, opts?: { seatedScale?: number; speedFactor?: number; capsuleRadius?: number }): void
        {
                const s = Math.max(0.3, Math.min(3, Number(scale) || 1));
                const o: any = opts || {};
                this.playerScale = s;
                this.seatedScale = Math.max(0.3, Math.min(3, Number(o.seatedScale) || 1));
                this.speedFactor = Math.max(0.3, Math.min(3, Number(o.speedFactor) || Math.sqrt(s)));
                this.moveSpeed = 4 * this.speedFactor;
                this.loopAnimRate = 1;
                this.rayCastLength = 0.57 * s;
                this.raySafeOffset = 0.03 * s;

                // capsule: bottom 0.07 s, top 1.07 s above the feet, centre 0.57 s (= rayCastLength)
                const maxR = Number(o.capsuleRadius) > 0 ? Number(o.capsuleRadius) : 0.25 * s;
                const r = Math.min(0.25 * s, maxR);
                const half = 0.5 * s - r;                  // centre to the end sphere centres
                const body = this.characterCapsule.body;
                const anyBody: any = body;   // cannon.js 0.6 has no removeShape
                anyBody.shapes.length = 0; anyBody.shapeOffsets.length = 0; anyBody.shapeOrientations.length = 0;
                const n = Math.max(1, Math.ceil(half / (r * 0.75)));   // spheres overlap, no gaps
                const sphere = new CANNON.Sphere(r);
                sphere.collisionFilterMask = ~CollisionGroups.TrimeshColliders; // tslint:disable-line: no-bitwise
                body.addShape(sphere, new CANNON.Vec3(0, 0, 0));
                for (let i = 1; i <= n; i++)
                {
                        const y = half * i / n;
                        const a = new CANNON.Sphere(r), b = new CANNON.Sphere(r);
                        a.collisionFilterMask = b.collisionFilterMask = ~CollisionGroups.TrimeshColliders; // tslint:disable-line: no-bitwise
                        body.addShape(a, new CANNON.Vec3(0, y, 0));
                        body.addShape(b, new CANNON.Vec3(0, -y, 0));
                }
                body.updateMassProperties();
                body.aabbNeedsUpdate = true;
                this.characterCapsule.options.radius = r;
                this.characterCapsule.options.height = half * 2;
                this.updateModelScale();
                if (!(this as any).__realismFitLogged)
                {
                        (this as any).__realismFitLogged = true;
                        console.info('[Realism] Player model auto-fit',
                                'raw height', this.height.toFixed(3) + 'm',
                                'on foot', (this.height * this.modelBaseScale * this.modelFitScale).toFixed(2) + 'm',
                                'in vehicle', (this.height * this.modelBaseScale * this.modelFitScale * this.modelSeatedScale).toFixed(2) + 'm');
                }
                if (this.world !== undefined && this.world.inputManager !== undefined && this.world.inputManager.inputReceiver === this)
                {
                        this.world.cameraOperator.setRadius(this.cameraDistanceBase * s);
                }
        }

        public skinRest: { height: number; minY: number } = null;   // [v47] rest-pose skinned bounds (scene units)
        public bboxMinY: number = 0;                                 // [v47] Box3 min y of the model
        public modelFitCorrected: boolean = false;                   // [v47] setModelFit refitted a wrong scale

        public setModelFit(settings: any): void
        {
                const fit = settings && typeof settings === 'object' ? settings : {};
                const height = Number(fit.height);
                const scale = Number(fit.scale);
                const seatedScale = Number(fit.seatedScale);
                this.modelBaseScale = Number.isFinite(height) && height > 0 && this.height > 0
                        ? height / this.height
                        : (this.height > 0 ? 1.024 / this.height : 1);
                this.modelFitScale = Number.isFinite(scale) && scale > 0 ? Math.max(0.01, Math.min(5, scale)) : 1;
                this.modelFitY = Number.isFinite(Number(fit.y)) ? Math.max(-3, Math.min(3, Number(fit.y))) : 0;
                this.modelSeatedScale = Number.isFinite(seatedScale) && seatedScale > 0
                        ? Math.max(0.01, Math.min(5, seatedScale))
                        : 0.72;
                this.modelSeatedY = Number.isFinite(Number(fit.seatedY)) ? Math.max(-3, Math.min(3, Number(fit.seatedY))) : 0;
                // [v47] sanity check against the height the GPU actually draws. A Mixamo-style GLB (Armature scaled
                // 0.01, mesh in metres) measures 100x too small with Box3, so scale 1 made a giant and only scale 0.01
                // was right. Whatever scale the config gives, a standing height outside 0.9..2.8 m is refitted.
                this.modelBaseMinY = this.bboxMinY;
                this.modelFitCorrected = false;
                if (this.skinRest && this.skinRest.height > 0)
                {
                        const target = Number.isFinite(height) && height > 0 ? height : 1.7;
                        const standing = this.skinRest.height * this.modelBaseScale * this.modelFitScale;
                        const mismatch = this.height > 0 ? Math.abs(this.skinRest.height / this.height - 1) : 1;
                        // [v48] the Box3 height disagrees with what the GPU draws (Mixamo 0.01 Armature, Sketchfab
                        // roots, several skinned parts): size and ground from the drawn body. A config scale of 0.5..2
                        // is kept as a size multiplier; anything else was a unit fix and is dropped.
                        if (mismatch > 0.1 || !(standing > 0.9 && standing < 2.8))
                        {
                                const mul = this.modelFitScale >= 0.5 && this.modelFitScale <= 2 ? this.modelFitScale : 1;
                                const before = standing;
                                this.modelBaseScale = target / this.skinRest.height;
                                this.modelFitScale = mul;
                                this.modelBaseMinY = this.skinRest.minY;
                                this.modelFitCorrected = true;
                                if (!(this as any).__realismFitWarned && !(before > 0.9 && before < 2.8))
                                {
                                        (this as any).__realismFitWarned = true;
                                        console.warn('[Realism] character model would stand ' + before.toFixed(2) + ' m; refitted to ' + (target * mul).toFixed(2) + ' m');
                                }
                        }
                }
                this.updateModelScale();
                (this as any).__realismFitLogged = false;
        }

        /** Height offset above a vehicle entry / exit point for a STANDING character (original value `base`, made for scale 1). */
        public standOffsetY(base: number): number
        {
                return base + 0.57 * (this.playerScale - 1);
        }

        /** Height offset above a seat point for a SEATED character (original value `base`). Keeps the hips on the seat. */
        public seatOffsetY(base: number): number
        {
                // body centre is 0.57 above the feet, hips 0.36: hips stay at seat + (base - 0.21)
                return base + 0.21 * (this.seatedScale - 1);
        }

        /** Realism fix: apply seating configuration from realism-config.js -> seating. Called by RealismPlayer. */
        public setSeatingConfig(cfg: any): void
        {
                if (!cfg || typeof cfg !== 'object') return;
                if (Number(cfg.vehicleCushion) >= 0) this.seatingConfig.vehicleCushion = Number(cfg.vehicleCushion);
                if (Number(cfg.furnitureCushion) >= 0) this.seatingConfig.furnitureCushion = Number(cfg.furnitureCushion);
                if (Number(cfg.bedSurfaceOffset) >= 0) this.seatingConfig.bedSurfaceOffset = Number(cfg.bedSurfaceOffset);
                if (Number(cfg.seatedModelScale) > 0) this.seatingConfig.seatedModelScale = Number(cfg.seatedModelScale);
                // Apply the seated model scale immediately
                this.modelSeatedScale = Math.max(0.01, Math.min(5, this.seatingConfig.seatedModelScale));
                this.updateModelScale();
        }

        /**
         * Realism fix: procedurally reach the character's nearest arm toward a world target
         * (e.g. a door handle). Works for both the boxman (arm_upper.R/L + arm_lower.R/L)
         * and Mixamo rigs (RightArm + RightForeArm / LeftArm + LeftForeArm). `blend` is 0..1
         * (1 = fully reaching, 0 = arms at rest). Called by the door open/close states.
         */
        // Realism: cached temp objects for reachArmToward (avoids per-frame allocation)
        private _tmpShoulder = new THREE.Vector3();
        private _tmpShoulder2 = new THREE.Vector3();
        private _tmpDir = new THREE.Vector3();
        private _tmpWorldQ = new THREE.Quaternion();
        private _tmpBoneY = new THREE.Vector3();
        private _tmpTargetQ = new THREE.Quaternion();
        private _tmpParentQ = new THREE.Quaternion();

        /**
         * Realism fix: procedurally reach the character's nearest arm toward a world target
         * (e.g. a door handle). Works for both the boxman (arm_upper.R/L + arm_lower.R/L)
         * and Mixamo rigs (RightArm + RightForeArm / LeftArm + LeftForeArm). `blend` is 0..1
         * (1 = fully reaching, 0 = arms at rest). Called by the door open/close states.
         * Uses cached temp objects to avoid per-frame allocation (performance).
         */
        public reachArmToward(targetWorld: THREE.Vector3, blend: number): void
        {
                if (!targetWorld || blend <= 0) return;
                // Find arm bones (both naming conventions)
                if (!this.bindPoseBones) return;
                const upperR = this.bindPoseBones['arm_upper.R'] || this.bindPoseBones['RightArm'];
                const lowerR = this.bindPoseBones['arm_lower.R'] || this.bindPoseBones['RightForeArm'];
                const upperL = this.bindPoseBones['arm_upper.L'] || this.bindPoseBones['LeftArm'];
                const lowerL = this.bindPoseBones['arm_lower.L'] || this.bindPoseBones['LeftForeArm'];
                if (!upperR || !lowerR) return;

                // Pick the nearest arm (by shoulder distance to target) — use cached vectors
                upperR.getWorldPosition(this._tmpShoulder);
                const distR = this._tmpShoulder.distanceToSquared(targetWorld);
                let upper = upperR, lower = lowerR;
                if (upperL && lowerL)
                {
                        upperL.getWorldPosition(this._tmpShoulder2);
                        const distL = this._tmpShoulder2.distanceToSquared(targetWorld);
                        if (distL < distR) { upper = upperL; lower = lowerL; this._tmpShoulder.copy(this._tmpShoulder2); }
                }

                // Point the upper arm bone toward the target — use cached vectors
                upper.getWorldPosition(this._tmpShoulder);
                this._tmpDir.subVectors(targetWorld, this._tmpShoulder);
                if (this._tmpDir.lengthSq() < 1e-8) return;
                this._tmpDir.normalize();
                upper.getWorldQuaternion(this._tmpWorldQ);
                this._tmpBoneY.set(0, 1, 0).applyQuaternion(this._tmpWorldQ);
                this._tmpTargetQ.setFromUnitVectors(this._tmpBoneY, this._tmpDir).multiply(this._tmpWorldQ);
                if (upper.parent)
                {
                        upper.parent.getWorldQuaternion(this._tmpParentQ);
                        this._tmpTargetQ.premultiply(this._tmpParentQ.inverse());
                }
                upper.quaternion.slerp(this._tmpTargetQ, blend);
                // Straighten the forearm toward the target (slerp to bind)
                const bindQ = (lower as any).__bindQuaternion;
                if (bindQ) lower.quaternion.slerp(bindQ, blend);
                upper.updateMatrixWorld(true);
        }

        /**
         * Realism fix: auto-detected seat offset. Returns the Y offset to add to a
         * seat reference point so the character's HIP lands at seat.y + cushionHeight
         * (not at a fixed 0.6m above the seat reference, which only worked for the
         * 1.024m-tall boxman and put taller characters' hips way too high - their
         * heads poked through the car roof).
         *
         * The math:
         *   modelContainer.y = -0.57 * sc - modelBaseMinY * visualScale + yOffset
         *   model's feet (bounds minY) in world = position.y - 0.57 * sc + yOffset
         *   model's hip in world = feet + bindHipY * visualScale
         * We want hip = seat.y + cushionHeight, so:
         *   position.y = seat.y + cushionHeight + 0.57 * sc - yOffset - bindHipY * visualScale
         *
         * @param cushionHeight Height of the seat cushion above the seat reference
         *                       point (metres). Default 0.4 (typical car seat). Use 0
         *                       if the seat reference is already at the seat surface.
         * @returns The Y offset to add to seat.y.
         */
        public seatOffsetYAuto(cushionHeight: number = this.seatingConfig.vehicleCushion, blend: number = 1): number
        {
                const b = Math.max(0, Math.min(1, blend));
                const sc = this.playerScale + (this.seatedScale - this.playerScale) * b;
                const seatScale = 1 + (this.modelSeatedScale - 1) * b;
                const visualScale = this.modelBaseScale * this.modelFitScale * seatScale;
                const yOffset = this.modelFitY + (this.modelSeatedY - this.modelFitY) * b;
                const hipY = this.bindHipY * visualScale;
                return cushionHeight + 0.57 * sc - yOffset - hipY;
        }

        /**
         * Realism fix: auto-detected rest offset for laying down on a bed. Same idea
         * as seatOffsetYAuto() but for a lying-down pose. The bed reference point is
         * expected to be at the bed surface, so the default surface height is 0.
         * The character's hip is placed at bed.y + surfaceHeight.
         *
         * @param surfaceHeight Height of the bed surface above the bed reference
         *                       point (metres). Default 0 (bed reference is at the
         *                       mattress surface).
         * @returns The Y offset to add to bed.y.
         */
        public restOffsetYAuto(surfaceHeight: number = this.seatingConfig.bedSurfaceOffset, blend: number = 1): number
        {
                // Same formula as seatOffsetYAuto; the difference is the default cushion
                // height (0 for a bed, 0.4 for a car seat) and the animation that plays.
                return this.seatOffsetYAuto(surfaceHeight, blend);
        }

        /**
         * Realism fix: Y offset for furniture sitting (chairs, sofas, toilets, desks).
         * The character is drawn at seated size (blend=1) and the hip is placed at
         * the furniture's seat surface (`top`). Use: position.y = top + furnitureSitOffsetY().
         */
        public furnitureSitOffsetY(): number
        {
                // Use the furniture cushion (small lift so the buttocks don't clip through the seat mesh)
                return this.seatOffsetYAuto(this.seatingConfig.furnitureCushion, 1);
        }

        /**
         * Realism fix: Y offset for lying on a bed. The character is drawn at seated
         * size (blend=1) and the model is rotated -PI/2 around X (lying on back).
         * The model's back is placed at the mattress surface (`top`).
         * Use: position.y = top + furnitureLieOffsetY().
         */
        public furnitureLieOffsetY(): number
        {
                // When lying (rotated -PI/2 around X), the model's Y axis becomes Z (horizontal).
                // The hip's world Y equals the character's position.y (no Y contribution from
                // the model after rotation). We add a small offset so the model's back (which
                // is below the hip by about half the body thickness) rests on the mattress.
                return this.seatingConfig.bedSurfaceOffset;
        }

        /** Applies the visual size for this frame: standing size, seated size, or the blend a vehicle state asked for. */
        public updateModelScale(): void
        {
                let blend = this.seatBlendOverride;
                if (blend < 0) blend = (this.occupyingSeat !== null && !this.physicsEnabled) ? 1 : 0;
                blend = Math.max(0, Math.min(1, blend));
                const sc = this.playerScale + (this.seatedScale - this.playerScale) * blend;
                this.modelScale = sc;
                const seatScale = 1 + (this.modelSeatedScale - 1) * blend;
                const visualScale = this.modelBaseScale * this.modelFitScale * seatScale;
                this.modelContainer.scale.set(visualScale, visualScale, visualScale);
                const yOffset = this.modelFitY + (this.modelSeatedY - this.modelFitY) * blend;
                this.modelContainer.position.y = -0.57 * sc - this.modelBaseMinY * visualScale + yOffset;
        }

        public setArcadeVelocityInfluence(x: number, y: number = x, z: number = x): void
        {
                this.arcadeVelocityInfluence.set(x, y, z);
        }

        public setViewVector(vector: THREE.Vector3): void
        {
                this.viewVector.copy(vector).normalize();
        }

        /**
         * Set state to the player. Pass state class (function) name.
         * @param {function} State 
         */
        public setState(state: ICharacterState): void
        {
                this.seatBlendOverride = -1;
                this.charState = state;
                this.charState.onInputChange();
        }

        public setPosition(x: number, y: number, z: number): void
        {
                if (this.physicsEnabled)
                {
                        this.characterCapsule.body.previousPosition = new CANNON.Vec3(x, y, z);
                        this.characterCapsule.body.position = new CANNON.Vec3(x, y, z);
                        this.characterCapsule.body.interpolatedPosition = new CANNON.Vec3(x, y, z);
                }
                else
                {
                        this.position.x = x;
                        this.position.y = y;
                        this.position.z = z;
                }
        }

        public resetVelocity(): void
        {
                this.velocity.x = 0;
                this.velocity.y = 0;
                this.velocity.z = 0;

                this.characterCapsule.body.velocity.x = 0;
                this.characterCapsule.body.velocity.y = 0;
                this.characterCapsule.body.velocity.z = 0;

                this.velocitySimulator.init();
        }

        public setArcadeVelocityTarget(velZ: number, velX: number = 0, velY: number = 0): void
        {
                this.velocityTarget.z = velZ;
                this.velocityTarget.x = velX;
                this.velocityTarget.y = velY;
        }

        public setOrientation(vector: THREE.Vector3, instantly: boolean = false): void
        {
                let lookVector = new THREE.Vector3().copy(vector).setY(0).normalize();
                this.orientationTarget.copy(lookVector);
                
                if (instantly)
                {
                        this.orientation.copy(lookVector);
                }
        }

        public resetOrientation(): void
        {
                const forward = Utils.getForward(this);
                this.setOrientation(forward, true);
        }

        /**
         * Realism: damage the character. Reduces health; at 0, the character dies.
         * On death, the capsule's fixedRotation is disabled so it tips over naturally
         * (simplified ragdoll: the body falls based on the impact direction + physics).
         * @param amount Damage to apply (health points, 100 = full health).
         * @param dir Optional impact direction (world space). The body falls in this direction.
         */
        public takeDamage(amount: number, dir?: THREE.Vector3): void
        {
                if (this.isDead) return;
                this.health -= Math.max(0, amount || 0);
                try { const jg = this.world ? (this.world as any).realismJiggle : null; if (jg && jg.impulse) jg.impulse(this, dir, amount); } catch (e) { /* [J] soft tissue kick */ }   // [J]
                if (this.health <= 0)
                {
                        this.health = 0;
                        this.die(dir);
                }
        }

        /**
         * Realism: kill the character. Disables fixedRotation on the capsule so it can
         * tip over, applies an angular velocity based on the impact direction, and lets
         * the physics simulation drive the fall. The model's rotation syncs from the
         * capsule's quaternion each frame (in update()). This is a simplified ragdoll —
         * the whole body falls as one physics object, not individual bone-level ragdoll.
         * @param dir Optional impact direction (world space).
         */
        public die(dir?: THREE.Vector3): void
        {
                if (this.isDead) return;
                this.isDead = true;
                this.health = 0;
                // Drop any weapon / stop aiming
                this.aimDirection = null;
                // Exit any vehicle
                if (this.occupyingSeat !== null) this.leaveSeat();
                if (this.controlledObject !== undefined) this.controlledObject = undefined;
                // [B] bone ragdoll (RealismRagdoll.ts) when available; the tipping capsule below is the fallback
                try { const rs = (this.world as any).realismStatus; if (rs && rs.ragdoll && rs.ragdoll(this, dir ? { x: dir.x * 3, y: 0.5, z: dir.z * 3 } : null) === true) return; } catch (e) { /* fall back */ }
                // Enable physics and disable fixedRotation so the capsule can tip over
                this.setPhysicsEnabled(true);
                const body = this.characterCapsule.body;
                body.fixedRotation = false;
                body.updateMassProperties();
                // Apply an angular velocity based on the impact direction
                if (dir && dir.lengthSq() > 1e-6)
                {
                        const d = dir.clone().normalize();
                        // Tip forward/backward: angular velocity around the axis perpendicular to the direction
                        this.deadFallAxis.set(-d.z, 0, d.x).normalize();
                        body.angularVelocity.set(this.deadFallAxis.x * 3, this.deadFallAxis.y * 3, this.deadFallAxis.z * 3);
                }
                else
                {
                        // No direction: tip forward
                        body.angularVelocity.set(3, 0, 0);
                        this.deadFallAxis.set(1, 0, 0);
                }
                // Reduce friction so the body slides a bit
                body.linearDamping = 0.2;
                body.angularDamping = 0.2;
                console.log('[Realism] Character died. Health: 0. Physics fall active.');
        }

        /** Realism: revive the character (respawn). Resets health and re-enables fixedRotation. */
        public revive(): void
        {
                this.isDead = false;
                this.health = 100;
                this.deadFallAngle = 0;
                const body = this.characterCapsule.body;
                body.fixedRotation = true;
                body.updateMassProperties();
                body.angularVelocity.set(0, 0, 0);
                body.linearDamping = 0;
                body.angularDamping = 0;
                // Reset the model tilt
                this.tiltContainer.rotation.set(0, 0, 0);
        }

        public setBehaviour(behaviour: ICharacterAI): void
        {
                behaviour.character = this;
                this.behaviour = behaviour;
        }

        public setPhysicsEnabled(value: boolean): void {
                this.physicsEnabled = value;

                if (value === true)
                {
                        this.world.physicsWorld.addBody(this.characterCapsule.body);
                }
                else
                {
                        this.world.physicsWorld.remove(this.characterCapsule.body);
                }
        }

        public readCharacterData(gltf: any): void
        {
                gltf.scene.traverse((child) => {

                        if (child.isMesh)
                        {
                                Utils.setupMeshProperties(child);
                                // Skinned meshes keep their bind-pose bounds, so three.js can wrongly frustum-cull
                                // the animated player near the screen edge. One character is cheap to always draw.
                                child.frustumCulled = false;

                                if (child.material !== undefined)
                                {
                                        this.materials.push(child.material);
                                }
                        }
                });
        }

        public replaceModel(gltf: any): void
        {
                if (!gltf || !gltf.scene) throw new Error('Cannot replace character model: missing scene.');

                if (this.mixer)
                {
                        this.mixer.stopAllAction();
                        this.mixer.uncacheRoot(this.mixer.getRoot());
                }
                while (this.modelContainer.children.length) this.modelContainer.remove(this.modelContainer.children[0]);
                this.materials = [];
                gltf.scene.updateMatrixWorld(true);
                const bounds = new THREE.Box3().setFromObject(gltf.scene);
                const height = bounds.max.y - bounds.min.y;
                this.height = height;
                this.modelBaseMinY = bounds.min.y;
                this.bboxMinY = bounds.min.y;
                this.skinRest = skinnedRestBounds(gltf.scene);   // [v47]
                this.readCharacterData(gltf);
                this.setAnimations(gltf.animations, gltf.scene);
                this.modelContainer.add(gltf.scene);
                this.mixer = new THREE.AnimationMixer(gltf.scene);
                this.updateModelScale();
                (this as any).__realismScaleVersion = -1;
                (this as any).__rrmpSkin = null;
                this.setAnimation('idle', 0.15);
        }

        public handleKeyboardEvent(event: KeyboardEvent, code: string, pressed: boolean): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.handleKeyboardEvent(event, code, pressed);
                }
                else
                {
                        // Free camera
                        if (code === 'KeyC' && pressed === true && event.shiftKey === true)
                        {
                                this.resetControls();
                                this.world.cameraOperator.characterCaller = this;
                                this.world.inputManager.setInputReceiver(this.world.cameraOperator);
                        }
                        else if (code === 'KeyR' && pressed === true && event.shiftKey === true)
                        {
                                // Realism: revive the player if dead, then restart the scenario
                                if (this.isDead) this.revive();
                                this.world.restartScenario();
                        }
                        else
                        {
                                for (const action in this.actions) {
                                        if (this.actions.hasOwnProperty(action)) {
                                                const binding = this.actions[action];
        
                                                if (_.includes(binding.eventCodes, code))
                                                {
                                                        this.triggerAction(action, pressed);
                                                }
                                        }
                                }
                        }
                }
        }

        public handleMouseButton(event: MouseEvent, code: string, pressed: boolean): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.handleMouseButton(event, code, pressed);
                }
                else
                {
                        for (const action in this.actions) {
                                if (this.actions.hasOwnProperty(action)) {
                                        const binding = this.actions[action];

                                        if (_.includes(binding.eventCodes, code))
                                        {
                                                this.triggerAction(action, pressed);
                                        }
                                }
                        }
                }
        }

        public handleMouseMove(event: MouseEvent, deltaX: number, deltaY: number): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.handleMouseMove(event, deltaX, deltaY);
                }
                else
                {
                        this.world.cameraOperator.move(deltaX, deltaY);
                }
        }
        
        public handleMouseWheel(event: WheelEvent, value: number): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.handleMouseWheel(event, value);
                }
                else
                {
                        this.world.scrollTheTimeScale(value);
                }
        }

        public triggerAction(actionName: string, value: boolean): void
        {
                // Get action and set it's parameters
                let action = this.actions[actionName];

                if (action.isPressed !== value)
                {
                        // Set value
                        action.isPressed = value;

                        // Reset the 'just' attributes
                        action.justPressed = false;
                        action.justReleased = false;

                        // Set the 'just' attributes
                        if (value) action.justPressed = true;
                        else action.justReleased = true;

                        // Tell player to handle states according to new input
                        this.charState.onInputChange();

                        // Reset the 'just' attributes
                        action.justPressed = false;
                        action.justReleased = false;
                }
        }

        public takeControl(): void
        {
                if (this.world !== undefined)
                {
                        this.world.inputManager.setInputReceiver(this);
                }
                else
                {
                        console.warn('Attempting to take control of a character that doesn\'t belong to a world.');
                }
        }

        public resetControls(): void
        {
                for (const action in this.actions) {
                        if (this.actions.hasOwnProperty(action)) {
                                this.triggerAction(action, false);
                        }
                }
        }

        public update(timeStep: number): void
        {
                // Realism: when dead, the physics drives the fall. Sync position + rotation
                // from the capsule quaternion. Skip the normal state machine / spring updates.
                if (this.isDead)
                {
                        const body = this.characterCapsule.body;
                        this.position.set(body.interpolatedPosition.x, body.interpolatedPosition.y, body.interpolatedPosition.z);
                        // Apply the capsule's quaternion to the model so it tips over with the physics
                        this.quaternion.set(body.interpolatedQuaternion.x, body.interpolatedQuaternion.y, body.interpolatedQuaternion.z, body.interpolatedQuaternion.w);
                        // The tiltContainer should stay at identity so the whole character rotates as one body
                        this.tiltContainer.rotation.set(0, 0, 0);
                        this.updateMatrixWorld();
                        if (this.mixer !== undefined) this.mixer.update(timeStep);
                        return;
                }

                // Realism: bleed-out. When wounded (health < 100 and > 0), health slowly drains.
                // The drain rate scales with how wounded the character is: below 50% health, drains
                // 2 HP/sec; below 25%, drains 4 HP/sec. At 0, the character dies (calls die()).
                if (this.health < 100 && this.health > 0)
                {
                        const drainRate = this.health < 25 ? 4 : this.health < 50 ? 2 : 1;
                        this.health -= drainRate * timeStep;
                        if (this.health <= 0)
                        {
                                this.health = 0;
                                this.die();
                        }
                }

                this.behaviour?.update(timeStep);
                this.vehicleEntryInstance?.update(timeStep);
                // console.log(this.occupyingSeat);
                this.charState?.update(timeStep);
                const onFoot = this.controlledObject === undefined && this.occupyingSeat === null && this.vehicleEntryInstance === null;
                if (this.firstPersonLook !== null && onFoot && this.physicsEnabled)
                {
                        // first person: the body turns with the camera at once (no spring lag between view and body)
                        this.orientationTarget.set(this.firstPersonLook.x, 0, this.firstPersonLook.z);
                        if (this.orientationTarget.lengthSq() > 1e-8)
                        {
                                this.orientationTarget.normalize();
                                this.orientation.copy(this.orientationTarget);
                                const rs = this.rotationSimulator;
                                for (let i = 0; i < rs.cache.length; i++) { rs.cache[i].position = 0; rs.cache[i].velocity = 0; }
                                rs.position = 0; rs.velocity = 0; rs.lastLerp = 0;
                                this.angularVelocity = 0;
                        }
                }
                else if (this.aimDirection !== null && this.controlledObject === undefined && this.occupyingSeat === null)
                {
                        this.orientationTarget.set(this.aimDirection.x, 0, this.aimDirection.z).normalize();
                }
                this.updateModelScale();

                // this.visuals.position.copy(this.modelOffset);
                if (this.physicsEnabled) this.springMovement(timeStep);
                if (this.physicsEnabled) this.springRotation(timeStep);
                if (this.physicsEnabled) this.rotateModel();
                if (this.mixer !== undefined) this.mixer.update(timeStep * ((this.charState as any)?.scaledLoop === true ? this.loopAnimRate : 1));

                // Sync physics/graphics
                if (this.physicsEnabled)
                {
                        this.position.set(
                                this.characterCapsule.body.interpolatedPosition.x,
                                this.characterCapsule.body.interpolatedPosition.y,
                                this.characterCapsule.body.interpolatedPosition.z
                        );
                }
                else {
                        let newPos = new THREE.Vector3();
                        this.getWorldPosition(newPos);

                        this.characterCapsule.body.position.copy(Utils.cannonVector(newPos));
                        this.characterCapsule.body.interpolatedPosition.copy(Utils.cannonVector(newPos));
                }

                this.updateMatrixWorld();
        }

        public inputReceiverInit(): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.inputReceiverInit();
                        return;
                }

                this.world.cameraOperator.setRadius(this.cameraDistanceBase * this.playerScale, true);
                this.world.cameraOperator.followMode = false;
                // this.world.dirLight.target = this;

                this.displayControls();
        }

        public displayControls(): void
        {
                this.world.updateControls([
                        {
                                keys: ['W', 'A', 'S', 'D'],
                                desc: 'Movement'
                        },
                        {
                                keys: ['Shift'],
                                desc: 'Sprint'
                        },
                        {
                                keys: ['Space'],
                                desc: 'Jump'
                        },
                        {
                                keys: ['F', 'or', 'G'],
                                desc: 'Enter vehicle'
                        },
                        {
                                keys: ['Shift', '+', 'R'],
                                desc: 'Respawn'
                        },
                        {
                                keys: ['Shift', '+', 'C'],
                                desc: 'Free camera'
                        },
                ]);
        }

        public inputReceiverUpdate(timeStep: number): void
        {
                if (this.controlledObject !== undefined)
                {
                        this.controlledObject.inputReceiverUpdate(timeStep);
                }
                else
                {
                        // Look in camera's direction (first person: the camera is inside the head, use the view itself)
                        if (this.firstPersonLook !== null) this.viewVector.copy(this.firstPersonLook);
                        else this.viewVector = new THREE.Vector3().subVectors(this.position, this.world.camera.position);
                        this.getWorldPosition(this.world.cameraOperator.target);
                        this.world.cameraOperator.target.y += this.cameraHeightOffset;   // [Y] taller / shorter picked characters
                }
                
        }

        public setAnimation(clipName: string, fadeIn: number): number
        {
                if (this.mixer !== undefined)
                {
                        const clips = this.animations || [];
                        let clip = THREE.AnimationClip.findByName(clips, clipName);
                        if (!clip)
                        {
                                clip = clips.find((item) => item && String(item.name).toLowerCase() === clipName.toLowerCase());
                        }
                        if (!clip)
                        {
                                const aliases: { [name: string]: string[] } = {
                                        sprint: ['run', 'walk'],
                                        jump_idle: ['run', 'walk'],
                                        jump_running: ['run', 'walk'],
                                        falling: ['run', 'walk'],
                                        talking: ['idle', 'walk'],
                                        driving: ['sitting', 'idle'],
                                        sitting: ['idle', 'walk'],
                                        sit_down_left: ['sitting', 'walk'],
                                        sit_down_right: ['sitting', 'walk'],
                                        sitting_shift_left: ['sitting', 'idle'],
                                        sitting_shift_right: ['sitting', 'idle'],
                                        stand_up_left: ['walk', 'idle'],
                                        stand_up_right: ['walk', 'idle'],
                                        start_back_left: ['walk'],
                                        start_back_right: ['walk'],
                                        start_forward: ['walk'],
                                        start_left: ['walk'],
                                        start_right: ['walk'],
                                };
                                const fallbacks = aliases[clipName] || ['walk', 'run'];
                                for (let i = 0; i < fallbacks.length && !clip; i++)
                                {
                                        clip = THREE.AnimationClip.findByName(clips, fallbacks[i]) ||
                                                clips.find((item) => item && String(item.name).toLowerCase() === fallbacks[i]);
                                }
                        }
                        if (!clip) return 0;

                        const action = this.mixer.clipAction(clip);
                        this.mixer.stopAllAction();
                        // Realism fix: snap every bone back to its bind pose BEFORE the new clip
                        // starts fading in. The synthetic clips (idle/sitting/driving/talking/wave)
                        // now also write bind pose to every bone they don't explicitly animate, so
                        // in practice the mixer takes over from here; this manual reset is the
                        // safety net that makes sure no bone is left frozen in the previous clip's
                        // last evaluated pose (which is what caused "legs stay mid-walk after I
                        // stop walking", "player stands in the seat", etc.).
                        if (this.bindPoseBones)
                        {
                                for (const boneName in this.bindPoseBones)
                                {
                                        const b = this.bindPoseBones[boneName];
                                        const p = this.bindPose[boneName];
                                        if (b && p)
                                        {
                                                b.position.copy(p.position);
                                                b.quaternion.copy(p.quaternion);
                                                b.scale.copy(p.scale);
                                        }
                                }
                        }
                        action.reset();
                        action.fadeIn(fadeIn);
                        action.play();
                        action.setEffectiveTimeScale(1);

                        return action.getClip().duration;
                }
        }

        public springMovement(timeStep: number): void
        {
                // Simulator
                this.velocitySimulator.target.copy(this.velocityTarget);
                if (this.firstPersonLook !== null && this.vehicleEntryInstance === null && (this.velocityTarget.x !== 0 || this.velocityTarget.z !== 0))
                {
                        // first person: W/A/S/D relative to the view. Sprint only forwards, walk speed while aiming.
                        const dir = this.getLocalMovementDirectionInto(this.fpMoveDir);
                        const cap = this.aimDirection !== null ? 0.8 : (dir.z > 0.5 ? 1.4 : 0.8);
                        const speed = Math.min(cap, this.velocityTarget.length());
                        this.velocitySimulator.target.set(dir.x * speed, this.velocityTarget.y, dir.z * speed);
                }
                else if (this.aimDirection !== null && this.vehicleEntryInstance === null && (this.velocityTarget.x !== 0 || this.velocityTarget.z !== 0))
                {
                        // aiming: W/A/S/D move relative to the aim direction (strafe), at walking speed at most
                        const dir = this.getLocalMovementDirection();
                        const speed = Math.min(0.8, this.velocityTarget.length());
                        this.velocitySimulator.target.set(dir.x * speed, this.velocityTarget.y, dir.z * speed);
                }
                this.velocitySimulator.simulate(timeStep);

                // Update values
                this.velocity.copy(this.velocitySimulator.position);
                this.acceleration.copy(this.velocitySimulator.velocity);
        }

        public springRotation(timeStep: number): void
        {
                // Spring rotation
                // Figure out angle between current and target orientation
                let angle = Utils.getSignedAngleBetweenVectors(this.orientation, this.orientationTarget);

                // Simulator
                this.rotationSimulator.target = angle;
                this.rotationSimulator.simulate(timeStep);
                let rot = this.rotationSimulator.position;

                // Updating values
                this.orientation.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
                this.angularVelocity = this.rotationSimulator.velocity;
        }

        public getLocalMovementDirection(): THREE.Vector3
        {
                const positiveX = this.actions.right.isPressed ? -1 : 0;
                const negativeX = this.actions.left.isPressed ? 1 : 0;
                const positiveZ = this.actions.up.isPressed ? 1 : 0;
                const negativeZ = this.actions.down.isPressed ? -1 : 0;

                return new THREE.Vector3(positiveX + negativeX, 0, positiveZ + negativeZ).normalize();
        }

        /** Like getLocalMovementDirection, without allocating. */
        public getLocalMovementDirectionInto(out: THREE.Vector3): THREE.Vector3
        {
                const x = (this.actions.right.isPressed ? -1 : 0) + (this.actions.left.isPressed ? 1 : 0);
                const z = (this.actions.up.isPressed ? 1 : 0) + (this.actions.down.isPressed ? -1 : 0);
                return out.set(x, 0, z).normalize();
        }

        public getCameraRelativeMovementVector(): THREE.Vector3
        {
                const localDirection = this.getLocalMovementDirection();
                const flatViewVector = new THREE.Vector3(this.viewVector.x, 0, this.viewVector.z).normalize();

                return Utils.appplyVectorMatrixXZ(flatViewVector, localDirection);
        }

        public setCameraRelativeOrientationTarget(): void
        {
                if (this.vehicleEntryInstance === null)
                {
                        let moveVector = this.getCameraRelativeMovementVector();
        
                        if (moveVector.x === 0 && moveVector.y === 0 && moveVector.z === 0)
                        {
                                this.setOrientation(this.orientation);
                        }
                        else
                        {
                                this.setOrientation(moveVector);
                        }
                }
        }

        public rotateModel(): void
        {
                this.lookAt(this.position.x + this.orientation.x, this.position.y + this.orientation.y, this.position.z + this.orientation.z);
                this.tiltContainer.rotation.z = (-this.angularVelocity * 2.3 * this.velocity.length());
                this.tiltContainer.position.setY((Math.cos(Math.abs(this.angularVelocity * 2.3 * this.velocity.length())) / 2) - 0.5);
        }

        public jump(initJumpSpeed: number = -1): void
        {
                this.wantsToJump = true;
                this.initJumpSpeed = initJumpSpeed;
        }

        public findVehicleToEnter(wantsToDrive: boolean): void
        {
                // reusable world position variable
                let worldPos = new THREE.Vector3();

                // Find best vehicle
                let vehicleFinder = new ClosestObjectFinder<Vehicle>(this.position, 10);
                this.world.vehicles.forEach((vehicle) =>
                {
                        vehicleFinder.consider(vehicle, vehicle.position);
                });

                if (vehicleFinder.closestObject !== undefined)
                {
                        let vehicle = vehicleFinder.closestObject;
                        let vehicleEntryInstance = new VehicleEntryInstance(this);
                        vehicleEntryInstance.wantsToDrive = wantsToDrive;

                        // Find best seat
                        let seatFinder = new ClosestObjectFinder<VehicleSeat>(this.position);
                        for (const seat of vehicle.seats)
                        {
                                if (wantsToDrive)
                                {
                                        // Consider driver seats
                                        if (seat.type === SeatType.Driver)
                                        {
                                                seat.seatPointObject.getWorldPosition(worldPos);
                                                seatFinder.consider(seat, worldPos);
                                        }
                                        // Consider passenger seats connected to driver seats
                                        else if (seat.type === SeatType.Passenger)
                                        {
                                                for (const connSeat of seat.connectedSeats)
                                                {
                                                        if (connSeat.type === SeatType.Driver)
                                                        {
                                                                seat.seatPointObject.getWorldPosition(worldPos);
                                                                seatFinder.consider(seat, worldPos);
                                                                break;
                                                        }
                                                }
                                        }
                                }
                                else
                                {
                                        // Consider passenger seats
                                        if (seat.type === SeatType.Passenger)
                                        {
                                                seat.seatPointObject.getWorldPosition(worldPos);
                                                seatFinder.consider(seat, worldPos);
                                        }
                                }
                        }

                        if (seatFinder.closestObject !== undefined)
                        {
                                let targetSeat = seatFinder.closestObject;
                                vehicleEntryInstance.targetSeat = targetSeat;

                                let entryPointFinder = new ClosestObjectFinder<Object3D>(this.position);

                                for (const point of targetSeat.entryPoints) {
                                        point.getWorldPosition(worldPos);
                                        entryPointFinder.consider(point, worldPos);
                                }

                                if (entryPointFinder.closestObject !== undefined)
                                {
                                        vehicleEntryInstance.entryPoint = entryPointFinder.closestObject;
                                        this.triggerAction('up', true);
                                        this.vehicleEntryInstance = vehicleEntryInstance;
                                }
                        }
                }
        }

        public enterVehicle(seat: VehicleSeat, entryPoint: THREE.Object3D): void
        {
                this.resetControls();

                if (seat.door?.rotation < 0.5)
                {
                        this.setState(new OpenVehicleDoor(this, seat, entryPoint));
                }
                else
                {
                        this.setState(new EnteringVehicle(this, seat, entryPoint));
                }
        }

        public teleportToVehicle(vehicle: Vehicle, seat: VehicleSeat): void
        {
                this.resetVelocity();
                this.rotateModel();
                this.setPhysicsEnabled(false);
                (vehicle as unknown as THREE.Object3D).attach(this);

                this.setPosition(seat.seatPointObject.position.x, seat.seatPointObject.position.y + this.seatOffsetYAuto(), seat.seatPointObject.position.z);
                this.quaternion.copy(seat.seatPointObject.quaternion);

                this.occupySeat(seat);
                this.setState(new Driving(this, seat));

                this.startControllingVehicle(vehicle, seat);
        }

        public startControllingVehicle(vehicle: IControllable, seat: VehicleSeat): void
        {
                if (this.controlledObject !== vehicle)
                {
                        this.transferControls(vehicle);
                        this.resetControls();
        
                        this.controlledObject = vehicle;
                        this.controlledObject.allowSleep(false);
                        vehicle.inputReceiverInit();
        
                        vehicle.controllingCharacter = this;
                }
        }

        public transferControls(entity: IControllable): void
        {
                // Currently running through all actions of this character and the vehicle,
                // comparing keycodes of actions and based on that triggering vehicle's actions
                // Maybe we should ask input manager what's the current state of the keyboard
                // and read those values... TODO
                for (const action1 in this.actions) {
                        if (this.actions.hasOwnProperty(action1)) {
                                for (const action2 in entity.actions) {
                                        if (entity.actions.hasOwnProperty(action2)) {

                                                let a1 = this.actions[action1];
                                                let a2 = entity.actions[action2];

                                                a1.eventCodes.forEach((code1) => {
                                                        a2.eventCodes.forEach((code2) => {
                                                                if (code1 === code2)
                                                                {
                                                                        entity.triggerAction(action2, a1.isPressed);
                                                                }
                                                        });
                                                });
                                        }
                                }
                        }
                }
        }

        public stopControllingVehicle(): void
        {
                if (this.controlledObject?.controllingCharacter === this)
                {
                        this.controlledObject.allowSleep(true);
                        this.controlledObject.controllingCharacter = undefined;
                        this.controlledObject.resetControls();
                        this.controlledObject = undefined;
                        this.inputReceiverInit();
                }
        }

        public exitVehicle(): void
        {
                if (this.occupyingSeat !== null)
                {
                        if (this.occupyingSeat.vehicle.entityType === EntityType.Airplane)
                        {
                                this.setState(new ExitingAirplane(this, this.occupyingSeat));
                        }
                        else
                        {
                                this.setState(new ExitingVehicle(this, this.occupyingSeat));
                        }
                        
                        this.stopControllingVehicle();
                }
        }

        public occupySeat(seat: VehicleSeat): void
        {
                this.occupyingSeat = seat;
                seat.occupiedBy = this;
        }

        public leaveSeat(): void
        {
                if (this.occupyingSeat !== null)
                {
                        this.occupyingSeat.occupiedBy = null;
                        this.occupyingSeat = null;
                }
        }

        public physicsPreStep(body: CANNON.Body, character: Character): void
        {
                character.feetRaycast();

                // Raycast debug
                if (character.rayHasHit)
                {
                        if (character.raycastBox.visible) {
                                character.raycastBox.position.x = character.rayResult.hitPointWorld.x;
                                character.raycastBox.position.y = character.rayResult.hitPointWorld.y;
                                character.raycastBox.position.z = character.rayResult.hitPointWorld.z;
                        }
                }
                else
                {
                        if (character.raycastBox.visible) {
                                character.raycastBox.position.set(body.position.x, body.position.y - character.rayCastLength - character.raySafeOffset, body.position.z);
                        }
                }
        }

        public feetRaycast(): void
        {
                // Player ray casting
                // Create ray
                let body = this.characterCapsule.body;
                const start = new CANNON.Vec3(body.position.x, body.position.y, body.position.z);
                const end = new CANNON.Vec3(body.position.x, body.position.y - this.rayCastLength - this.raySafeOffset, body.position.z);
                // Raycast options
                const rayCastOptions = {
                        collisionFilterMask: CollisionGroups.Default,
                        skipBackfaces: true      /* ignore back faces */
                };
                // Cast the ray
                this.rayHasHit = this.world.physicsWorld.raycastClosest(start, end, rayCastOptions, this.rayResult);
        }

        public physicsPostStep(body: CANNON.Body, character: Character): void
        {
                // Get velocities
                let simulatedVelocity = new THREE.Vector3(body.velocity.x, body.velocity.y, body.velocity.z);

                // Take local velocity
                let arcadeVelocity = new THREE.Vector3().copy(character.velocity).multiplyScalar(character.moveSpeed);
                // Turn local into global
                arcadeVelocity = Utils.appplyVectorMatrixXZ(character.orientation, arcadeVelocity);

                let newVelocity = new THREE.Vector3();

                // Additive velocity mode
                if (character.arcadeVelocityIsAdditive)
                {
                        newVelocity.copy(simulatedVelocity);

                        let globalVelocityTarget = Utils.appplyVectorMatrixXZ(character.orientation, character.velocityTarget);
                        let add = new THREE.Vector3().copy(arcadeVelocity).multiply(character.arcadeVelocityInfluence);

                        if (Math.abs(simulatedVelocity.x) < Math.abs(globalVelocityTarget.x * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.x, arcadeVelocity.x)) { newVelocity.x += add.x; }
                        if (Math.abs(simulatedVelocity.y) < Math.abs(globalVelocityTarget.y * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.y, arcadeVelocity.y)) { newVelocity.y += add.y; }
                        if (Math.abs(simulatedVelocity.z) < Math.abs(globalVelocityTarget.z * character.moveSpeed) || Utils.haveDifferentSigns(simulatedVelocity.z, arcadeVelocity.z)) { newVelocity.z += add.z; }
                }
                else
                {
                        newVelocity = new THREE.Vector3(
                                THREE.MathUtils.lerp(simulatedVelocity.x, arcadeVelocity.x, character.arcadeVelocityInfluence.x),
                                THREE.MathUtils.lerp(simulatedVelocity.y, arcadeVelocity.y, character.arcadeVelocityInfluence.y),
                                THREE.MathUtils.lerp(simulatedVelocity.z, arcadeVelocity.z, character.arcadeVelocityInfluence.z),
                        );
                }

                // If we're hitting the ground, stick to ground
                if (character.rayHasHit)
                {
                        // Flatten velocity
                        newVelocity.y = 0;

                        // Move on top of moving objects
                        if (character.rayResult.body.mass > 0)
                        {
                                let pointVelocity = new CANNON.Vec3();
                                character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, pointVelocity);
                                newVelocity.add(Utils.threeVector(pointVelocity));
                        }

                        // Measure the normal vector offset from direct "up" vector
                        // and transform it into a matrix
                        let up = new THREE.Vector3(0, 1, 0);
                        let normal = new THREE.Vector3(character.rayResult.hitNormalWorld.x, character.rayResult.hitNormalWorld.y, character.rayResult.hitNormalWorld.z);
                        let q = new THREE.Quaternion().setFromUnitVectors(up, normal);
                        let m = new THREE.Matrix4().makeRotationFromQuaternion(q);

                        // Rotate the velocity vector
                        newVelocity.applyMatrix4(m);

                        // Compensate for gravity
                        // newVelocity.y -= body.world.physicsWorld.gravity.y / body.character.world.physicsFrameRate;

                        // Apply velocity
                        body.velocity.x = newVelocity.x;
                        body.velocity.y = newVelocity.y;
                        body.velocity.z = newVelocity.z;
                        // Ground character
                        body.position.y = character.rayResult.hitPointWorld.y + character.rayCastLength + (newVelocity.y / character.world.physicsFrameRate);
                }
                else
                {
                        // If we're in air
                        body.velocity.x = newVelocity.x;
                        body.velocity.y = newVelocity.y;
                        body.velocity.z = newVelocity.z;

                        // Save last in-air information
                        character.groundImpactData.velocity.x = body.velocity.x;
                        character.groundImpactData.velocity.y = body.velocity.y;
                        character.groundImpactData.velocity.z = body.velocity.z;
                }

                // Jumping
                if (character.wantsToJump)
                {
                        // If initJumpSpeed is set
                        if (character.initJumpSpeed > -1)
                        {
                                // Flatten velocity
                                body.velocity.y = 0;
                                let speed = Math.max(character.velocitySimulator.position.length() * character.moveSpeed, character.initJumpSpeed * character.speedFactor);
                                body.velocity = Utils.cannonVector(character.orientation.clone().multiplyScalar(speed));
                        }
                        else {
                                // Moving objects compensation
                                let add = new CANNON.Vec3();
                                character.rayResult.body.getVelocityAtWorldPoint(character.rayResult.hitPointWorld, add);
                                body.velocity.vsub(add, body.velocity);
                        }

                        // Add positive vertical velocity 
                        body.velocity.y += 4 * character.speedFactor;
                        // Move above ground by 2x safe offset value
                        body.position.y += character.raySafeOffset * 2;
                        // Reset flag
                        character.wantsToJump = false;
                }

                if (character.realismPostStep !== null) character.realismPostStep(body);
        }

        public addToWorld(world: World): void
        {
                if (_.includes(world.characters, this))
                {
                        console.warn('Adding character to a world in which it already exists.');
                }
                else
                {
                        // Set world
                        this.world = world;

                        // Register character
                        world.characters.push(this);

                        // Register physics
                        world.physicsWorld.addBody(this.characterCapsule.body);

                        // Add to graphicsWorld
                        world.graphicsWorld.add(this);
                        world.graphicsWorld.add(this.raycastBox);

                        // Shadow cascades
                        this.materials.forEach((mat) =>
                        {
                                world.sky.csm.setupMaterial(mat);
                        });
                }
        }

        public removeFromWorld(world: World): void
        {
                if (!_.includes(world.characters, this))
                {
                        console.warn('Removing character from a world in which it isn\'t present.');
                }
                else
                {
                        if (world.inputManager.inputReceiver === this)
                        {
                                world.inputManager.inputReceiver = undefined;
                        }

                        this.world = undefined;

                        // Remove from characters
                        _.pull(world.characters, this);

                        // Remove physics
                        world.physicsWorld.remove(this.characterCapsule.body);

                        // Remove visuals
                        world.graphicsWorld.remove(this);
                        world.graphicsWorld.remove(this.raycastBox);
                }
        }
}