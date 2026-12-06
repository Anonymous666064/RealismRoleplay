/*
 * RealismMapInfo.ts  [A]
 * ----------------------
 * Pure lookups for the minimap info strip (no three / DOM):
 *   streetAt(x, z) -> 'Main Street' | ''   nearest named road under / beside the point
 *   areaAt(x, z)   -> 'The Flats' | 'Downtown' | 'Verano Beach' | ... | 'San Verano County'
 *   headingName(fx, fz) -> 'N' | 'NE' | ... (world -z is north, +x is east, as on the map)
 * Built once from the map data (roads, hoods, landmarks); every query is a small grid lookup.
 */

const CELL = 32;

interface Seg { ax: number; az: number; bx: number; bz: number; half: number; name: string; }

/** 'Willow Lane 3' -> 'Willow Lane', 'Verano Pier & Beach' stays. */
export function cleanRoadName(n: string): string
{
	if (!n) return '';
	if (/^(Runway|Taxiway|Apron|Hangar Apron)/.test(n)) return n.indexOf('Taxiway') === 0 ? 'Taxiway' : n;
	return String(n).replace(/\s+\d+$/, '');
}

function cleanPlace(n: string): string
{
	if (!n) return '';
	const m = /\(([^)]+)\)/.exec(n);
	// 'West Suburbs (Willow Park)' -> 'Willow Park'; 'Verano Motors (car dealer)' -> 'Verano Motors'
	if (m && /^[A-Z]/.test(m[1]) && !/^(car|container|Old Mill|Harbor Rd|Mission)/.test(m[1])) return m[1];
	return n.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
}

const AREA_KINDS: { [k: string]: number } = { residential: 230, airport: 330, prison: 260, farm: 380, industrial: 260, leisure: 200, water: 260, park: 140 };

export class MapInfo
{
	private segs: Seg[] = [];
	private grid: { [k: number]: number[] } = {};
	private hoods: any[] = [];
	private places: { x: number; z: number; r: number; name: string }[] = [];
	private beach: { x: number; z: number } = null;

	constructor(data: any)
	{
		const roads = (data && data.roads) || [];
		for (let r = 0; r < roads.length; r++)
		{
			const rd = roads[r];
			const pts = rd.pts || [];
			const name = cleanRoadName(rd.name || '');
			const half = (rd.width || 8) / 2;
			for (let i = 1; i < pts.length; i++)
			{
				const a = pts[i - 1], b = pts[i];
				const si = this.segs.length;
				this.segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half: half, name: name });
				const x0 = Math.floor((Math.min(a.x, b.x) - half - 8) / CELL), x1 = Math.floor((Math.max(a.x, b.x) + half + 8) / CELL);
				const z0 = Math.floor((Math.min(a.z, b.z) - half - 8) / CELL), z1 = Math.floor((Math.max(a.z, b.z) + half + 8) / CELL);
				for (let gx = x0; gx <= x1; gx++)
					for (let gz = z0; gz <= z1; gz++)
					{
						const k = gx * 4096 + gz;
						(this.grid[k] || (this.grid[k] = [])).push(si);
					}
			}
		}
		this.hoods = (data && data.hoods) || [];
		const lm = (data && data.landmarks) || [];
		for (let i = 0; i < lm.length; i++)
		{
			const l = lm[i];
			if (/beach/i.test(l.name || '')) this.beach = { x: l.x, z: l.z };
			const r = AREA_KINDS[l.kind];
			if (r) this.places.push({ x: l.x, z: l.z, r: r, name: cleanPlace(l.name) });
		}
	}

	/** Name of the road the point is on or right beside (within the road + 6 m), '' when none. */
	public streetAt(x: number, z: number): string
	{
		const list = this.grid[Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)];
		if (!list) return '';
		let best = '', bd = 1e9;
		for (let i = 0; i < list.length; i++)
		{
			const s = this.segs[list[i]];
			const dx = s.bx - s.ax, dz = s.bz - s.az;
			const l2 = dx * dx + dz * dz;
			let t = l2 > 0 ? ((x - s.ax) * dx + (z - s.az) * dz) / l2 : 0;
			t = t < 0 ? 0 : (t > 1 ? 1 : t);
			const px = s.ax + dx * t - x, pz = s.az + dz * t - z;
			const d = Math.sqrt(px * px + pz * pz) - s.half;
			if (d < bd && d < 6) { bd = d; best = s.name; }
		}
		return best;
	}

	/** Neighbourhood / district name for the point. */
	public areaAt(x: number, z: number): string
	{
		for (let i = 0; i < this.hoods.length; i++)
		{
			const h = this.hoods[i];
			if (x >= h.x0 && x <= h.x1 && z >= h.z0 && z <= h.z1) return h.name;
		}
		if (this.beach && z > 770 && Math.abs(x - this.beach.x) < 520) return 'Verano Beach';
		if (x >= -175 && x <= 430 && z >= 300 && z <= 740) return 'Downtown';
		let best = '', bd = 1e9;
		for (let i = 0; i < this.places.length; i++)
		{
			const p = this.places[i];
			const d = Math.sqrt((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z));
			if (d < p.r && d / p.r < bd) { bd = d / p.r; best = p.name; }
		}
		return best || 'San Verano County';
	}
}

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Compass name of a facing (map north = world -z). */
export function headingName(fx: number, fz: number): string
{
	let deg = Math.atan2(fx, -fz) * 180 / Math.PI;
	if (deg < 0) deg += 360;
	return DIRS[Math.round(deg / 45) % 8];
}

/** Heading in whole degrees, 0 = north, clockwise. */
export function headingDeg(fx: number, fz: number): number
{
	let deg = Math.atan2(fx, -fz) * 180 / Math.PI;
	if (deg < 0) deg += 360;
	return Math.round(deg) % 360;
}
