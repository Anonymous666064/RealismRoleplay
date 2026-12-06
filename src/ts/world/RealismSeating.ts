/*
 * RealismSeating.ts
 * -----------------
 * [M] Interaction anchors for furniture that is built as merged geometry (clubs, police / sheriff
 * stations, the hotel lobby, street benches / picnic tables / bleachers, dumped couches) instead of
 * through the AssetInstancer, which is the only path that fed ctx.interactionSink before. Without an
 * anchor RealismInteractions has nothing to offer, which is why the club VIP couches, booths, bar stools
 * and chairs, the station benches and the lobby sofas showed no [E] Sit.
 *
 * Every helper here only forwards to ctx.interactionSink (RealismInteractions.installInteractionSink, wrapped
 * by RealismCivilCommon), so nothing happens when interactions are disabled, and it never throws.
 * Furniture convention (same as RealismInteractions / RealismInteriors): the item faces its local +z
 * (you sit looking along +z, you get up towards +z), y = the floor the item stands on.
 *
 *   seatSink(ctx, name, x, y, z, ry, room?, dims?, tag?)          world placement
 *   frameAnchor(ctx, F, name, lx, lz, lrot, dims?, room?, tag?)    placement in a RealismGeometry.Frame
 *   streetSeat(ctx, name, x, y, z, ry)                             bench / picnicTable / bleacher props
 *   stationDeskSeat / stationBench / stationTableChairs / stationToilet   police + sheriff station kit
 *   blockAnchorsNear(ctx, x, y, z, r, type?)                       marks anchors as taken (seated NPCs)
 *
 * dims understood by RealismInteractions for seats: w, d (footprint), top (seat height above y),
 * xs (seat slot x positions, local), z (seat local z), exitZ (local z to stand up to).
 */

import { RealismCtx } from './RealismContext';
import { Frame } from './RealismGeometry';

export const SEATING_STATS = { anchors: 0, byTag: {} as { [tag: string]: number } };

/** Forwards one furniture item to the interaction sink (world placement). */
export function seatSink(ctx: RealismCtx, name: string, x: number, y: number, z: number, ry: number, room?: number, dims?: any, tag?: string): void
{
	const sink = ctx ? (ctx as any).interactionSink : null;
	if (typeof sink !== 'function') return;
	try
	{
		sink(name, { x: x, y: y, z: z, ry: ry, room: typeof room === 'number' ? room : -1, tag: tag }, 0, dims);
		SEATING_STATS.anchors++;
		if (tag) { const k = tag.split(':')[0]; SEATING_STATS.byTag[k] = (SEATING_STATS.byTag[k] || 0) + 1; }
	}
	catch (e) { /* never break the world build */ }
}

/** Same, with the item at local (lx, 0, lz) of frame F, turned by lrot (furniture faces local +z of its own frame). */
export function frameAnchor(ctx: RealismCtx, F: Frame, name: string, lx: number, lz: number, lrot: number, dims?: any, room?: number, tag?: string): void
{
	if (!F) return;
	const p = F.p(lx, 0, lz);
	seatSink(ctx, name, p[0], p[1], p[2], F.rot + (lrot || 0), room, dims, tag);
}

/** Street furniture (RealismStreet.placeProp): park benches, picnic tables, bleachers. */
export function streetSeat(ctx: RealismCtx, name: string, x: number, y: number, z: number, ry: number): void
{
	if (name !== 'bench' && name !== 'picnicTable' && name !== 'bleacher') return;
	const c = Math.cos(ry), s = Math.sin(ry);
	const at = (lx: number, lz: number): number[] => [x + lx * c + lz * s, z - lx * s + lz * c];
	if (name === 'bench')
	{
		seatSink(ctx, 'bench', x, y, z, ry, -1, { w: 1.8, d: 0.5, top: 0.46, xs: [-0.5, 0.5], z: -0.02 }, 'street');
		return;
	}
	if (name === 'picnicTable')
	{
		// two plank benches at local z = +-0.675, both facing the table, get up away from it
		const a = at(0, 0.675), b = at(0, -0.675);
		seatSink(ctx, 'bench', a[0], y, a[1], ry + Math.PI, -1, { w: 1.8, d: 0.25, top: 0.46, xs: [-0.45, 0.45], z: 0, exitZ: -0.5 }, 'street');
		seatSink(ctx, 'bench', b[0], y, b[1], ry, -1, { w: 1.8, d: 0.25, top: 0.46, xs: [-0.45, 0.45], z: 0, exitZ: -0.5 }, 'street');
		return;
	}
	// bleacher: rows rise towards local +z, spectators face -z; the two lowest rows are reachable from the ground
	for (let k = 0; k < 2; k++)
	{
		const lz = -1.15 + k * 0.7;
		const p = at(0, lz);
		seatSink(ctx, 'bench', p[0], y, p[1], ry + Math.PI, -1, { w: 6, d: 0.5, top: 0.36 + k * 0.45, xs: [-2.2, -1.1, 0, 1.1, 2.2], z: 0, exitZ: 0.45 + k * 0.7 }, 'street');
	}
}

// ------------------------------------------------------------------------------- police / sheriff kit

/** Desk + chair from RealismPoliceStation.desk(): the chair sits behind the desk at local z 0.675, facing the desk (-z). */
export function stationDeskSeat(ctx: RealismCtx, f: Frame): void
{
	if (!f) return;
	const p = f.p(0, 0, 0.675);
	seatSink(ctx, 'officeChair', p[0], p[1], p[2], f.rot + Math.PI, -1, { top: 0.5 }, 'station');
}

/** Axis-aligned bench (x0..x1, z0..z1 in frame F), seat top 0.47; faces away from the nearer long wall-side
 *  edge, i.e. towards the frame origin (station centre) across its short axis. */
export function stationBench(ctx: RealismCtx, F: Frame, x0: number, z0: number, x1: number, z1: number): void
{
	if (!F) return;
	const ax = Math.min(x0, x1), bx = Math.max(x0, x1), az = Math.min(z0, z1), bz = Math.max(z0, z1);
	const alongX = bx - ax >= bz - az;
	const len = alongX ? bx - ax : bz - az, dep = alongX ? bz - az : bx - ax;
	const cx = (ax + bx) / 2, cz = (az + bz) / 2;
	// local facing: along X -> faces +z or -z, along Z -> faces +x or -x; pick the side towards the origin
	let rot: number;
	if (alongX) rot = cz > 0 ? Math.PI : 0;
	else rot = cx > 0 ? -Math.PI / 2 : Math.PI / 2;
	const n = Math.max(1, Math.min(6, Math.floor(len / 0.65)));
	const xs: number[] = [];
	for (let i = 0; i < n; i++) xs.push((i - (n - 1) / 2) * (len - 0.3) / Math.max(1, n));
	frameAnchor(ctx, F, 'bench', cx, cz, rot, { w: len, d: dep, top: 0.47, xs: xs, z: 0 }, -1, 'station');
}

/** Chairs RealismPoliceStation.table() draws on both long sides (n per side), each facing the table. */
export function stationTableChairs(ctx: RealismCtx, F: Frame, x0: number, z0: number, x1: number, z1: number): void
{
	if (!F) return;
	const along = x1 - x0 >= z1 - z0;
	const len = along ? x1 - x0 : z1 - z0;
	const n = Math.max(1, Math.floor(len / 0.8));
	for (let i = 0; i < n; i++)
	{
		const u = (i + 0.5) * len / n;
		if (along)
		{
			frameAnchor(ctx, F, 'chair', x0 + u, z0 - 0.4, 0, { top: 0.49 }, -1, 'station');           // faces +z (the table)
			frameAnchor(ctx, F, 'chair', x0 + u, z1 + 0.4, Math.PI, { top: 0.49 }, -1, 'station');     // faces -z
		}
		else
		{
			frameAnchor(ctx, F, 'chair', x0 - 0.4, z0 + u, Math.PI / 2, { top: 0.49 }, -1, 'station');  // faces +x
			frameAnchor(ctx, F, 'chair', x1 + 0.4, z0 + u, -Math.PI / 2, { top: 0.49 }, -1, 'station'); // faces -x
		}
	}
}

/** Steel cell toilet (RealismPoliceStation.toilet): bowl at local z -0.3..0.2, seat top 0.42, faces +z. */
export function stationToilet(ctx: RealismCtx, f: Frame): void
{
	if (!f) return;
	const p = f.p(0, 0, 0);
	seatSink(ctx, 'toilet', p[0], p[1], p[2], f.rot, -1, { w: 0.42, d: 0.5, top: 0.42, z: 0.0 }, 'station');
}

// ------------------------------------------------------------------------------- runtime

/** Marks the anchors within r of (x, y, z) as taken (an NPC sits there). Returns how many. */
export function blockAnchorsNear(ctx: RealismCtx, x: number, y: number, z: number, r: number, type?: string): number
{
	const store = ctx ? (ctx as any).interactionStore : null;
	if (!store || typeof store.near !== 'function') return 0;
	const list = store.near(x, y, z, r);
	let n = 0;
	for (let i = 0; i < list.length; i++)
	{
		if (type && list[i].type !== type) continue;
		list[i].off = true;
		n++;
	}
	return n;
}
