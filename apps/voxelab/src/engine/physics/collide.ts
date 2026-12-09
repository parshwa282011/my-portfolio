export interface AABB {
  /** Feet centre. */
  x: number; y: number; z: number;
  hw: number; // half width
  h: number;  // height
}

/**
 * Moves the box along one axis and stops it at solid voxels. Returns the
 * distance actually moved; a shorter distance means the box hit something.
 */
export function sweepAxis(
  box: AABB,
  axis: 0 | 1 | 2,
  delta: number,
  solid: (x: number, y: number, z: number) => boolean,
): number {
  if (delta === 0) return 0;
  const eps = 1e-4;
  const min = [box.x - box.hw, box.y, box.z - box.hw];
  const max = [box.x + box.hw, box.y + box.h, box.z + box.hw];
  // Scan the whole swept span, not just the end position, so fast moves can't tunnel through walls.
  if (delta > 0) max[axis] += delta;
  else min[axis] += delta;
  const x0 = Math.floor(min[0] + eps), x1 = Math.floor(max[0] - eps);
  const y0 = Math.floor(min[1] + eps), y1 = Math.floor(max[1] - eps);
  const z0 = Math.floor(min[2] + eps), z1 = Math.floor(max[2] - eps);
  let allowed = delta;
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        if (!solid(x, y, z)) continue;
        const v = [x, y, z][axis];
        if (delta > 0) {
          const lim = v - (axis === 1 ? box.y + box.h : [box.x, 0, box.z][axis] + box.hw) - eps;
          allowed = Math.min(allowed, Math.max(0, lim));
        } else {
          const lim = v + 1 - (axis === 1 ? box.y : [box.x, 0, box.z][axis] - box.hw) + eps;
          allowed = Math.max(allowed, Math.min(0, lim));
        }
      }
  if (axis === 0) box.x += allowed;
  else if (axis === 1) box.y += allowed;
  else box.z += allowed;
  return allowed;
}

/** Whether the box overlaps any solid voxel. Used to stop players placing blocks inside themselves. */
export function overlapsVoxel(box: AABB, vx: number, vy: number, vz: number): boolean {
  return (
    box.x + box.hw > vx && box.x - box.hw < vx + 1 &&
    box.y + box.h > vy && box.y < vy + 1 &&
    box.z + box.hw > vz && box.z - box.hw < vz + 1
  );
}
