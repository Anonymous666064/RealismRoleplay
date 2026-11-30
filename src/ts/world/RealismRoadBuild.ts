/**
 * [I] Road deck builder: one continuous drivable surface.
 *
 * Replaces the old per-road ribbons + overlapping junction pads:
 *  - ribbons stop at each junction cut (RealismRoadNet.findRoadJunctions), so nothing overlaps;
 *  - every junction is one pad polygon at the junction height, which the incoming roads already
 *    meet at the cut (RealismRoadNet.reconcileRoadHeights): no step between ribbon and pad;
 *  - colliders are built from the same deck vertices as the visual mesh (mitred boxes along the
 *    ribbons + one convex prism per pad), so what you see is what the wheels touch;
 *  - stop bars are decals DECAL_LIFT above the deck and never colliders.
 * Lane markings stay in the road textures (part of the ribbon quad, zero thickness).
 */
import * as CANNON from 'cannon';
import { RealismCtx, RENDER_CHUNK, chunkKey, PhysicsChunks, addMesh } from './RealismContext';
import { AccumSet } from './RealismGeometry';
import { buildDeckModel, buildDeckDecals, padConvex, RoadNet, NetRoad, DeckModel } from './RealismRoadNet';

const ROAD_TILE: { [k: string]: number } = { highway: 12, avenue: 12, street: 10, rural: 14, runway: 60, taxiway: 20, apron: 10 };

export interface RoadDeckStats { quads: number; boxes: number; pads: number; decals: number; }

/** Builds visuals + colliders. Returns null when the map has no road net (old data): the caller falls back. */
export function buildRoadDeck(ctx: RealismCtx, rphys: PhysicsChunks, baker: { shade(g: any): void } | null): RoadDeckStats | null
{
	const data: any = ctx.data;
	const net: RoadNet = data.roadNet;
	if (!net || !net.junctions) return null;
	const roads: NetRoad[] = data.roads;
	const model: DeckModel = buildDeckModel(roads, net);
	const set = new AccumSet();
	const up = [0, 1, 0], white = [1, 1, 1];

	// ribbons (lane markings are in the road texture)
	for (let i = 0; i < model.quads.length; i++)
	{
		const q = model.quads[i];
		const tile = ROAD_TILE[q.kind] || 12;
		const mx = (q.p[0][0] + q.p[2][0]) / 2, mz = (q.p[0][2] + q.p[2][2]) / 2;
		const v0 = q.v0 / tile, v1 = q.v1 / tile;
		set.get('road|' + q.kind + '|' + chunkKey(mx, mz, RENDER_CHUNK)).face(q.p, up, [[0, v0], [1, v0], [1, v1], [0, v1]], white);
	}
	// junction pads: one polygon each (fan from the centroid), facing up
	for (let i = 0; i < model.pads.length; i++)
	{
		const pad = model.pads[i];
		const h = pad.hull;
		let cx = 0, cz = 0;
		for (let k = 0; k < h.length; k++) { cx += h[k][0]; cz += h[k][1]; }
		cx /= h.length; cz /= h.length;
		const acc = set.get('pad|' + chunkKey(cx, cz, RENDER_CHUNK));
		for (let k = 0; k < h.length; k++)
		{
			const a = h[k], b = h[(k + 1) % h.length];
			let tri = [[cx, pad.y, cz], [a[0], pad.y, a[1]], [b[0], pad.y, b[1]]];
			const e1x = tri[1][0] - tri[0][0], e1z = tri[1][2] - tri[0][2], e2x = tri[2][0] - tri[0][0], e2z = tri[2][2] - tri[0][2];
			if (e1x * e2z - e1z * e2x > 0) tri = [tri[0], tri[2], tri[1]];
			acc.face(tri, up, tri.map((p) => [p[0] / 12, p[2] / 12]), white);
		}
	}
	// stop bars (decal, never a collider)
	const decals = buildDeckDecals(roads, net);
	for (let i = 0; i < decals.length; i++)
	{
		let p = decals[i].p;
		const e1x = p[1][0] - p[0][0], e1z = p[1][2] - p[0][2], e2x = p[2][0] - p[0][0], e2z = p[2][2] - p[0][2];
		if (e1x * e2z - e1z * e2x > 0) p = p.slice().reverse();
		set.get('mark|' + chunkKey(p[0][0], p[0][2], RENDER_CHUNK)).face(p, up, [[0, 0], [0, 0], [0, 0], [0, 0]], [0.92, 0.92, 0.88]);
	}
	for (let k = 0; k < set.keys.length; k++)
	{
		const key = set.keys[k];
		const parts = key.split('|');
		const g = set.get(key).toGeometry();
		if (parts[0] === 'road') { if (baker) baker.shade(g); addMesh(ctx, g, ctx.mats['road_' + parts[1]] || ctx.mats.road_street, false, true); }
		else if (parts[0] === 'pad') { if (baker) baker.shade(g); addMesh(ctx, g, ctx.mats.road_junction, false, true); }
		else addMesh(ctx, g, ctx.mats.road_marking, false, true, 'street');
	}

	// colliders from the same deck
	for (let i = 0; i < model.boxes.length; i++)
	{
		const b = model.boxes[i];
		rphys.box(b.x, b.y, b.z, b.hx, b.hy, b.hz, b.rot, b.tilt);
	}
	const rp: any = rphys;
	for (let i = 0; i < model.pads.length; i++)
	{
		const s = padConvex(model.pads[i], CANNON);
		const body: CANNON.Body = rp.bodyFor(s.cx, s.cz);   // same compound chunk bodies as the boxes (optimizer-managed)
		body.addShape(s.shape, new CANNON.Vec3(s.cx - body.position.x, s.cy, s.cz - body.position.z));
		rp.shapeCount++;
	}
	const st = { quads: model.quads.length, boxes: model.boxes.length, pads: model.pads.length, decals: decals.length };
	console.log('[Realism][I] road deck', JSON.stringify(st), 'junctions', net.junctions.length);
	return st;
}
