import * as THREE from 'three';

/**
 * [v47/v48] Rest-pose bounds of a character scene as the GPU draws it, over EVERY visible mesh:
 *  - skinned meshes: bone * boneInverse * bindMatrix * v, sampled (Box3.setFromObject is 100x off for Mixamo GLBs
 *    whose Armature is scaled 0.01, and wrong for Sketchfab exports with several skinned parts / root rotations)
 *  - plain meshes (hair, props, eyes on some Sketchfab rigs): their world bounding box
 * Returns { height, minY } in the scene's own space (the scene root's transform as it is now), or null.
 * One-off cost (a few thousand vertices per skinned mesh); never call per frame.
 */
export function skinnedRestBounds(scene: any): { height: number; minY: number; skinned: number } | null
{
	try
	{
		if (!scene || typeof scene.traverse !== 'function') return null;
		scene.updateMatrixWorld(true);
		const meshes: any[] = [];
		scene.traverse((o: any) => { if (o.isMesh && o.visible !== false && o.geometry) meshes.push(o); });
		if (!meshes.length) return null;
		const comp = (a: any, i: number, k: number): number => k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : k === 2 ? a.getZ(i) : a.getW(i);
		const v = new THREE.Vector3(), t = new THREE.Vector3(), acc = new THREE.Vector3();
		const box = new THREE.Box3();
		let minY = Infinity, maxY = -Infinity, skinnedCount = 0;
		for (const m of meshes)
		{
			const g = m.geometry;
			const pos = g.getAttribute ? g.getAttribute('position') : null;
			if (!pos) continue;
			const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
			const sp = m.isSkinnedMesh ? m.skeleton : null;
			if (sp && si && sw && sp.bones && sp.boneInverses)
			{
				skinnedCount++;
				const M: any[] = [];
				for (let i = 0; i < sp.bones.length; i++)
					M.push(new THREE.Matrix4().multiplyMatrices(sp.bones[i].matrixWorld, sp.boneInverses[i]).multiply(m.bindMatrix));
				const step = Math.max(1, Math.floor(pos.count / 4000));
				for (let i = 0; i < pos.count; i += step)
				{
					v.fromBufferAttribute(pos, i); acc.set(0, 0, 0);
					let ws = 0;
					for (let k = 0; k < 4; k++) { const w = comp(sw, i, k); const mm = M[comp(si, i, k)]; if (!w || !mm) continue; ws += w; acc.add(t.copy(v).applyMatrix4(mm).multiplyScalar(w)); }
					if (ws > 0) { const y = acc.y / ws; if (y < minY) minY = y; if (y > maxY) maxY = y; }
				}
			}
			else
			{
				if (!g.boundingBox) g.computeBoundingBox();
				if (!g.boundingBox) continue;
				box.copy(g.boundingBox).applyMatrix4(m.matrixWorld);
				if (box.min.y < minY) minY = box.min.y;
				if (box.max.y > maxY) maxY = box.max.y;
			}
		}
		const h = maxY - minY;
		return h > 1e-5 && isFinite(h) ? { height: h, minY, skinned: skinnedCount } : null;
	}
	catch (e) { return null; }
}

// [v47] for realism-multiplayer.js (remote players)
if (typeof window !== 'undefined') (window as any).RealismSkinRestBounds = skinnedRestBounds;
