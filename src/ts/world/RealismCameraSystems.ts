/*
 * RealismCameraSystems.ts  [H]
 * ----------------------------
 * Installs developer H's camera pieces from RealismWorldBuilder (one hook line):
 *   - FreeCamController   Shift+C free camera            (RealismFreeCam.ts)        world.realismFreeCam
 *   - CameraCollision     third person camera vs walls   (RealismCameraCollision.ts) world.realismCameraCollision
 *
 * Call it early in the build (before the other Realism systems add their window key listeners) so the free
 * camera's capture listener sees Shift+C first.
 *
 * realism-config.js:
 *   camera: {
 *     freeCam:   { enabled: true, speed: 0.06, minSpeed: 0.25, maxSpeed: 10, wheelStep: 1.25, vehicleBrake: true, hint: true },
 *     collision: { enabled: true, radius: 0.22, minDistance: 0.3, outRate: 4, rays: 3, near: 0.05, nearBelow: 1.4 },
 *   }
 */

import { FreeCamController } from './RealismFreeCam';
import { CameraCollision } from './RealismCameraCollision';

export function installCameraSystems(ctx: any): { freeCam: FreeCamController, collision: CameraCollision }
{
	const world: any = ctx && ctx.world ? ctx.world : ctx;
	const cfg: any = ctx && ctx.cfg && typeof ctx.cfg.camera === 'object' && ctx.cfg.camera ? ctx.cfg.camera : {};
	let freeCam: FreeCamController = null, collision: CameraCollision = null;
	try
	{
		freeCam = new FreeCamController(world, cfg.freeCam);
		world.registerUpdatable(freeCam);
	}
	catch (e) { console.warn('[Realism] free camera failed', e); }
	try
	{
		collision = new CameraCollision(world, cfg.collision);
		world.registerUpdatable(collision);
	}
	catch (e) { console.warn('[Realism] camera collision failed', e); }
	return { freeCam: freeCam, collision: collision };
}
