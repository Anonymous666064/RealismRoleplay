/*
 * RealismMapMarkers.ts  [A]
 * -------------------------
 * Public map-marker API (cross-team contract), drawn on the minimap and the full-screen map (M):
 *
 *   (world as any).realismMap.addMarker({ id, x, z, kind, label, color?, icon?, showLabel?, shortRange? }): boolean
 *   (world as any).realismMap.removeMarker(id): boolean
 *   (world as any).realismMap.getMarker(id) / .markers()          // extras
 *
 *  - world.realismMap is the county map data object (unchanged); the methods are added onto it.
 *    installMapMarkers(world, data) runs right after `w.realismMap = data` in RealismWorldBuilder, so
 *    the API exists before any other system builds. Markers added before the HUD exists are queued
 *    and shown once attachMapMarkers(world, gps) runs (end of buildHud).
 *  - Same id again = move / relabel (no duplicates). Blip ids are 'mk:' + id.
 *  - kind -> icon: club, store / shop / market / 24/7, restaurant / food / cafe / diner, police,
 *    sheriff, hospital, bank, hotel, dealer, garage / car, gas, house, property, job, hideout ...
 *    Unknown kinds use a generic dot. `icon` overrides the mapping.
 *  - Auto markers (autoMarkMap): every club (data.clubSites, named, long range), stores (24/7,
 *    markets, gas stations), restaurants (cafe / diner / restaurant buildings) and the police
 *    station + sheriff station (named). They replace the GPS's own built-in blips for the same
 *    places, so nothing is drawn twice.
 */

export interface MapMarkerSpec
{
	id: string;
	x: number;
	z: number;
	kind?: string;
	label?: string;
	color?: string;
	icon?: string;
	showLabel?: boolean;
	shortRange?: boolean;
}

const KIND_ICON: { [k: string]: string } = {
	club: 'club', nightclub: 'club',
	store: 'shop', shop: 'shop', market: 'shop', '24/7': 'shop', convenience: 'shop', clothes: 'shop', clothing: 'shop',
	restaurant: 'food', food: 'food', cafe: 'food', diner: 'food', fastfood: 'food', bar: 'food',
	police: 'police', sheriff: 'sheriff', hospital: 'hospital', bank: 'bank', atm: 'bank', hotel: 'hotel',
	dealer: 'dealer', dealership: 'dealer', garage: 'car', car: 'car', vehicle: 'car', mechanic: 'modshop', modshop: 'modshop',
	gas: 'gas', fuel: 'gas', house: 'house', home: 'house', property: 'property', job: 'job', mission: 'job',
	hideout: 'hideout', warehouse: 'warehouse', construction: 'construction', fence: 'fence', buyer: 'buyer',
	player: 'marker', marker: 'marker',
	delivery: 'job', rideshare: 'car', dispatch: 'police', impound: 'car', friend: 'house',   // [merge] kinds used by developers C and D
};

/** Long-range by default (always on the minimap rim); these kinds are short-range unless told otherwise. */
const SHORT_KINDS: { [k: string]: boolean } = { store: true, shop: true, market: true, '24/7': true, convenience: true, restaurant: true, food: true, cafe: true, diner: true, fastfood: true, gas: true, atm: true, house: true };

export class MapMarkers
{
	public list: { [id: string]: MapMarkerSpec } = {};
	public gps: any = null;

	public iconFor(m: MapMarkerSpec): string
	{
		if (m.icon) return String(m.icon);
		const k = String(m.kind || 'marker').toLowerCase();
		return KIND_ICON[k] || 'marker';
	}

	public add(spec: any): boolean
	{
		if (!spec || spec.id === undefined || spec.id === null || spec.id === '') return false;
		const x = Number(spec.x), z = Number(spec.z);
		if (!isFinite(x) || !isFinite(z)) return false;
		const id = String(spec.id);
		const kind = spec.kind ? String(spec.kind).toLowerCase() : 'marker';
		const m: MapMarkerSpec = {
			id: id, x: x, z: z, kind: kind,
			label: spec.label ? String(spec.label) : '',
			color: spec.color ? String(spec.color) : '',
			icon: spec.icon ? String(spec.icon) : '',
			showLabel: !!spec.showLabel,
			shortRange: spec.shortRange !== undefined ? !!spec.shortRange : !!SHORT_KINDS[kind],
		};
		this.list[id] = m;
		this.push(m);
		return true;
	}

	public remove(id: any): boolean
	{
		const k = String(id);
		const had = !!this.list[k];
		delete this.list[k];
		if (this.gps) try { this.gps.removeBlip('mk:' + k); } catch (e) { /* ignore */ }
		return had;
	}

	public get(id: any): MapMarkerSpec { const m = this.list[String(id)]; return m ? copy(m) : null; }

	public all(): MapMarkerSpec[] { const out: MapMarkerSpec[] = []; for (const k in this.list) if (this.list.hasOwnProperty(k)) out.push(copy(this.list[k])); return out; }

	public attach(gps: any): void
	{
		this.gps = gps;
		for (const k in this.list) if (this.list.hasOwnProperty(k)) this.push(this.list[k]);
	}

	private push(m: MapMarkerSpec): void
	{
		if (!this.gps) return;
		try
		{
			this.gps.addBlip('mk:' + m.id, { x: m.x, z: m.z, icon: this.iconFor(m), color: m.color, label: m.label, shortRange: m.shortRange, showLabel: m.showLabel, kind: m.kind });
		}
		catch (e) { /* ignore */ }
	}
}

function copy(m: MapMarkerSpec): MapMarkerSpec
{
	return { id: m.id, x: m.x, z: m.z, kind: m.kind, label: m.label, color: m.color, icon: m.icon, showLabel: m.showLabel, shortRange: m.shortRange };
}

/** Creates the registry and puts addMarker / removeMarker on world.realismMap (the map data). */
export function installMapMarkers(world: any, data?: any): MapMarkers
{
	const w: any = world;
	const reg: MapMarkers = w.realismMapMarkers instanceof MapMarkers ? w.realismMapMarkers : new MapMarkers();
	w.realismMapMarkers = reg;
	const target: any = data || w.realismMap || {};
	target.addMarker = (m: any): boolean => reg.add(m);
	target.removeMarker = (id: any): boolean => reg.remove(id);
	target.getMarker = (id: any): MapMarkerSpec => reg.get(id);
	target.markers = (): MapMarkerSpec[] => reg.all();
	if (!w.realismMap) w.realismMap = target;
	return reg;
}

function titleCase(s: string): string
{
	return String(s).toLowerCase().replace(/(^|[\s\-\/(&])([a-z])/g, (a, p, c) => p + c.toUpperCase());
}

/** Called at the end of buildHud: hooks the registry to the GPS blips and adds the auto markers. */
export function attachMapMarkers(world: any, gps: any, data: any): MapMarkers
{
	const reg = installMapMarkers(world, data || world.realismMap);
	reg.attach(gps);
	try { autoMarkMap(reg, data || world.realismMap, gps); }
	catch (e) { console.warn('[Realism] auto map markers failed', e); }
	return reg;
}

/** [merge] true when developer D's renovated station ('station:police' / 'station:sheriff') is marked near x, z. */
function stationNear(reg: MapMarkers, x: number, z: number, r: number): boolean
{
	for (const id in reg.list)
	{
		if (id.indexOf('station:') !== 0) continue;
		const m = reg.list[id];
		if ((m.x - x) * (m.x - x) + (m.z - z) * (m.z - z) < r * r) return true;
	}
	return false;
}

/** Clubs, stores, restaurants and police stations from the map data. */
export function autoMarkMap(reg: MapMarkers, data: any, gps: any): { clubs: number; stores: number; restaurants: number; police: number }
{
	const n = { clubs: 0, stores: 0, restaurants: 0, police: 0 };
	if (!data) return n;
	const drop = (id: string): void => { if (gps && gps.blipMap && gps.blipMap[id]) gps.removeBlip(id); };
	const placed: { x: number; z: number; k: string }[] = [];
	const near = (k: string, x: number, z: number, r: number): boolean =>
	{
		for (let i = 0; i < placed.length; i++) if (placed[i].k === k && (placed[i].x - x) * (placed[i].x - x) + (placed[i].z - z) * (placed[i].z - z) < r * r) return true;
		return false;
	};
	// clubs (named, long range)
	const cs = data.clubSites || [];
	for (let i = 0; i < cs.length; i++)
	{
		const c = cs[i];
		reg.add({ id: 'club:' + i, x: c.x, z: c.z, kind: 'club', label: c.name, color: c.color, showLabel: true, shortRange: false });
		n.clubs++;
	}
	// police / sheriff stations (named, long range) + gas stations from landmarks
	const lm = data.landmarks || [];
	for (let i = 0; i < lm.length; i++)
	{
		const l = lm[i];
		if (l.kind === 'police')
		{
			if (stationNear(reg, l.x, l.z, 150)) { drop('builtin:lm' + i); continue; }   // [merge] developer D's station marker already covers it
			const sheriff = /sheriff/i.test(l.name || '');
			drop('builtin:lm' + i);
			reg.add({ id: 'police:' + i, x: l.x, z: l.z, kind: sheriff ? 'sheriff' : 'police', label: sheriff ? 'Sheriff Station' : 'Police Station', showLabel: true, shortRange: false });
			n.police++;
		}
		else if (l.kind === 'gas')
		{
			if (near('store', l.x, l.z, 60)) continue;
			placed.push({ x: l.x, z: l.z, k: 'store' });
			reg.add({ id: 'store:lm' + i, x: l.x, z: l.z, kind: 'store', label: 'Gas & 24/7', icon: 'shop' });
			n.stores++;
		}
	}
	// stores and restaurants from the buildings
	const bs = data.buildings || [];
	for (let i = 0; i < bs.length; i++)
	{
		const b = bs[i];
		if (!b || b.closed || b.boarded) continue;
		const label = b.label ? String(b.label) : '';
		const sub = String(b.sub || '');
		if (sub === 'market' || sub === 'convenience' || /24\/7/.test(label))
		{
			if (near('store', b.x, b.z, 70)) { drop('builtin:b' + i); continue; }
			placed.push({ x: b.x, z: b.z, k: 'store' });
			drop('builtin:b' + i);
			reg.add({ id: 'store:b' + i, x: b.x, z: b.z, kind: 'store', label: '24/7 Market', icon: 'shop' });
			n.stores++;
		}
		else if (/^(cafe|diner|restaurant|fastfood|pizza|burger|bar)$/.test(sub) || /\b(CAFE|DINER|RESTAURANT|PIZZA|BURGER|GRILL|TACO|BBQ)\b/.test(label))
		{
			if (near('food', b.x, b.z, 70)) continue;
			placed.push({ x: b.x, z: b.z, k: 'food' });
			reg.add({ id: 'restaurant:b' + i, x: b.x, z: b.z, kind: 'restaurant', label: label ? titleCase(label) : 'Restaurant' });
			n.restaurants++;
		}
	}
	console.log('[Realism] Map markers: ' + n.clubs + ' clubs, ' + n.stores + ' stores, ' + n.restaurants + ' restaurants, ' + n.police + ' police');
	return n;
}
