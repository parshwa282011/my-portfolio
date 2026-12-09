export interface RayHit {
  /** The voxel that was hit. */
  x: number; y: number; z: number;
  /** Outward face normal, which points to where a new block would be placed. */
  nx: number; ny: number; nz: number;
  id: number;
  distance: number;
}

/**
 * Amanatides & Woo voxel traversal. `isHit(id)` decides which materials stop
 * the ray. `get` returns -1 for unloaded voxels, which also stop the ray.
 */
export function raycast(
  get: (x: number, y: number, z: number) => number,
  origin: [number, number, number],
  dir: [number, number, number],
  maxDist: number,
  isHit: (id: number) => boolean,
): RayHit | null {
  const len = Math.hypot(dir[0], dir[1], dir[2]);
  if (len === 0) return null;
  const d = [dir[0] / len, dir[1] / len, dir[2] / len];
  const p = [Math.floor(origin[0]), Math.floor(origin[1]), Math.floor(origin[2])];
  const step = d.map((v) => (v > 0 ? 1 : v < 0 ? -1 : 0));
  const tDelta = d.map((v) => (v === 0 ? Infinity : Math.abs(1 / v)));
  const tMax = [0, 1, 2].map((i) => {
    if (d[i] === 0) return Infinity;
    const boundary = d[i] > 0 ? p[i] + 1 : p[i];
    return (boundary - origin[i]) / d[i];
  });
  const n = [0, 0, 0];
  let t = 0;
  while (t <= maxDist) {
    const id = get(p[0], p[1], p[2]);
    if (id < 0 || isHit(id)) return { x: p[0], y: p[1], z: p[2], nx: n[0], ny: n[1], nz: n[2], id, distance: t };
    const axis = tMax[0] < tMax[1] ? (tMax[0] < tMax[2] ? 0 : 2) : tMax[1] < tMax[2] ? 1 : 2;
    p[axis] += step[axis];
    t = tMax[axis];
    tMax[axis] += tDelta[axis];
    n[0] = n[1] = n[2] = 0;
    n[axis] = -step[axis];
  }
  return null;
}
