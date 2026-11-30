/**
 * [U] Keeps the sky dome, the sky shader's camera position and the sun shadow cascades on the camera that is
 * actually rendered.
 *
 * Why: Sketchbook's Sky.update (updateOrder 5) centres the dome on world.camera right after the CameraOperator (4)
 * placed the gameplay camera behind the player. Anything that moves the camera later in the frame (Story Mode's
 * cutscene / dialogue shots at 9.8) renders with the dome still centred on the player. RealismPerformance shrinks
 * the dome to 0.9 x the far plane, so on the low presets the camera only has ~10 % of the view distance of slack
 * (about 19 m at 180 m view distance): a shot further than that from the gameplay camera sees past the dome's
 * edge (the far plane clips it) and the clear colour shows as a black disc / hexagon in the sky; a shot inside a
 * set 300 m up is completely outside the dome.
 *
 * Runs last-ish (9.99: after Story Mode 9.8, before Ocean 10 and the HUD systems), always, also while paused, and
 * only does work when the camera moved since the sky centred itself. No allocations per frame.
 */
import * as THREE from 'three';

export class StorySkyFollow
{
	public updateOrder: number = 9.99;
	/** Frames where the sky had to be re-centred (tests / stats). */
	public synced: number = 0;
	private world: any;

	constructor(world: any)
	{
		this.world = world;
	}

	public update(timeStep: number, unscaledTimeStep?: number): void
	{
		syncSkyToCamera(this.world) && this.synced++;
	}
}

/**
 * Re-centres the sky on world.camera when it moved after Sky.update. Returns true when it did anything.
 * Exported so a system that moves the camera after this runs can call it itself.
 */
export function syncSkyToCamera(world: any): boolean
{
	const sky: any = world ? world.sky : null;
	const cam: THREE.Camera = world ? world.camera : null;
	if (!sky || !cam || !sky.position) return false;
	const p = cam.position;
	const dx = sky.position.x - p.x, dy = sky.position.y - p.y, dz = sky.position.z - p.z;
	if (dx * dx + dy * dy + dz * dz < 0.0025) return false;   // within 5 cm: Sky.update already did it
	sky.position.copy(p);
	const u = sky.skyMaterial && sky.skyMaterial.uniforms ? sky.skyMaterial.uniforms.cameraPos : null;
	if (u && u.value && u.value.copy) u.value.copy(p);
	if (sky.csm && typeof sky.csm.update === 'function')
	{
		cam.updateMatrix();
		cam.updateMatrixWorld(false);
		try { sky.csm.update(cam.matrix); } catch (e) { /* headless / no shadows */ }
	}
	return true;
}
