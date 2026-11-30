/**
 * [I] Traffic light / stop sign poles at junctions.
 *
 * Root cause of "traffic lights in the middle of the road": poles were offset from the map
 * intersection centre by (crossHW + 1.6) along the arm and (arm.hw + 1.0) sideways, assuming
 * square 4-way crossings of straight roads. At skewed, T, offset and multi-road junctions (and
 * where a third road or a curve passes the corner) that point lands on another carriageway.
 *
 * Now each pole stands just behind the junction pad on the driver's right of the incoming arm,
 * `curb` metres outside that arm's real road edge, and a validator (RealismRoadNet.validatePole)
 * measures the clearance to every road ribbon and pad and moves any pole closer than POLE_CLEAR.
 */
import { MapData } from './RealismMapData';
import { RoadIndex, RoadNet, matchJunction, matchArm, placeArmPole, validatePole, PolePlacement, POLE_CLEAR } from './RealismRoadNet';

export class JunctionPoles
{
	private index: RoadIndex = null;
	private net: RoadNet = null;
	public stats = { placed: 0, onNetArm: 0, moved: 0, unresolved: 0, maxMove: 0, minClear: 1e9 };

	constructor(private data: MapData)
	{
		const net: RoadNet = (data as any).roadNet;
		if (net) { this.net = net; this.index = new RoadIndex(data.roads as any, net); }
	}

	/** Pole for traffic coming in on map arm `arm` of map intersection `J`. */
	public place(J: any, arm: any, kind: 'signal' | 'stop'): PolePlacement
	{
		const dx = arm.dx, dz = arm.dz, rx = dz, rz = -dx;
		const ry = Math.atan2(dx, dz);
		const back = kind === 'signal' ? 1.6 : 1.3, curb = kind === 'signal' ? 1.0 : 0.8;
		// legacy point (also the fallback when there is no road net)
		const lx = J.x + dx * (J.crossHW + back) + rx * (arm.hw + curb), lz = J.z + dz * (J.crossHW + back) + rz * (arm.hw + curb);
		this.stats.placed++;
		if (!this.index) return { x: lx, z: lz, ry: ry, arm: null, moved: 0, ok: true, clearance: 0 };
		let p: PolePlacement;
		const NJ = matchJunction(this.net, J.x, J.z);
		const na = NJ ? matchArm(NJ, dx, dz) : null;
		if (na) { this.stats.onNetArm++; p = placeArmPole(this.index, na, back - 0.6, curb); }
		else p = validatePole(this.index, lx, lz, ry, dx, dz, rx, rz, null);
		p.ry = ry;   // always face the approach of the map arm (signal phases are per map arm)
		if (p.moved > 0) { this.stats.moved++; this.stats.maxMove = Math.max(this.stats.maxMove, p.moved); }
		if (!p.ok) { this.stats.unresolved++; console.warn('[Realism][I] pole still within ' + POLE_CLEAR + ' m of a road at', p.x.toFixed(1), p.z.toFixed(1)); }
		this.stats.minClear = Math.min(this.stats.minClear, p.clearance);
		return p;
	}

	public report(): void
	{
		if (this.stats.placed) console.log('[Realism][I] junction poles', JSON.stringify(this.stats));
	}
}
