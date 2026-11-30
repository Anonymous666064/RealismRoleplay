/*
 * RealismCivil.ts
 * ---------------
 * Developer C entry point: civilian roleplay systems. Two hooks in RealismWorldBuilder.ts ([C]):
 *
 *     installCivilSink(ctx);   // right after installInteractionSink(ctx), before interiors / hotels / clubs build
 *     buildCivil(ctx);         // after buildIllegal(ctx) (economy, inventory, needs, laptop, jobs exist)
 *
 * Builds (each one guarded, a failure never stops the others):
 *   RealismShops     24/7 stores, takeout, diners, cafes; eating / drinking; Food app     (w.realismShops)
 *   RealismClothing  clothing stores, wardrobes, outfits on the player; Clothes app     (w.realismClothing)
 *   RealismFriends   befriending pedestrians, contacts, texts, hang out / pick up       (w.realismSocial, merged)
 *   RealismRideshare Rides (customer) and Rides Driver apps                             (w.realismRideshare)
 *   RealismCourier   gig deliveries, Jobs app "Gig work" section, Gigs app              (w.realismGigs)
 * and adds wardrobe anchors for the club boss quarters (bedroom wardrobe + walk-in closet).
 */

import { RealismCtx } from './RealismContext';
import { Frame } from './RealismGeometry';
import { installCivilSink } from './RealismCivilCommon';
import { buildShops } from './RealismShops';
import { buildClothing } from './RealismClothing';
import { buildFriends } from './RealismFriends';
import { buildRideshare } from './RealismRideshare';
import { buildCourier } from './RealismCourier';

export { installCivilSink };

/** Wardrobe anchors in every club's boss quarters (floor 3), from RealismClubBuilding's layout. */
export function clubWardrobes(ctx: RealismCtx, add: (a: any) => void): number
{
	const w: any = ctx.world;
	const shells: any[] = w.realismClubShells && w.realismClubShells.shells ? w.realismClubShells.shells : [];
	let n = 0;
	for (const c of shells)
	{
		if (!c || !c.b || !c.Y || c.Y.length < 3) continue;
		const F = new Frame(c.b.x, c.Y[2], c.b.z, c.b.rot || 0);
		const SZ = -7.6;
		const pts = [[-2.5, c.iz0 + 0.33], [8.1, (c.iz0 + SZ) / 2]];   // bedroom wardrobe, walk-in closet
		for (const q of pts)
		{
			const p = F.p(q[0], 0, q[1]);
			add({ kind: 'wardrobe', name: 'clubCloset', x: p[0], y: p[1], z: p[2], ry: F.rot, room: -7 });
			n++;
		}
	}
	return n;
}

export function buildCivil(ctx: RealismCtx): any
{
	const w: any = ctx.world;
	if (w.realismCivil) return w.realismCivil;
	installCivilSink(ctx);   // no-op when the builder already installed it
	const out: any = { shops: null, clothing: null, friends: null, rides: null, courier: null, clubWardrobes: 0 };
	const step = (name: string, fn: () => any) => { try { out[name] = fn(); } catch (e) { console.warn('[Realism] civil ' + name + ' failed', e); } };
	step('shops', () => buildShops(ctx));
	step('clothing', () => buildClothing(ctx));
	step('friends', () => buildFriends(ctx));
	step('rides', () => buildRideshare(ctx));
	step('courier', () => buildCourier(ctx));
	if (out.clothing) step('clubWardrobes', () => clubWardrobes(ctx, (a) => out.clothing.grid.add(a)));
	w.realismCivil = out;
	console.log('[Realism] Civil systems: shops ' + (out.shops ? out.shops.grid.list.length : 0) + ' counters, wardrobes ' + (out.clothing ? out.clothing.grid.list.length : 0) +
		', club closets ' + out.clubWardrobes);
	return out;
}
