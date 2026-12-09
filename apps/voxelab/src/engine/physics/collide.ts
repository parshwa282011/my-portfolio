import { SOLID } from "../../chem/materials";
import { BITS, bidx } from "../world/constants";

export interface AABB {
  /** Feet centre. */
  x: number; y: number; z: number;
  hw: number; // half width
  h: number;  // height
}

/**
 * What a block looks like to physics: true (fully solid), false (empty), or
 * a 16³ bit grid where each bit is solid if its material is.
 */
export type SolidQuery = (x: number, y: number, z: number) => boolean | Uint16Array;

const EPS = 1e-4;

/**
 * Moves the box along one axis and stops it at solid blocks or bits.
 * Returns the distance actually moved; a shorter distance means it hit
 * something. It scans the whole swept span, so fast moves can't tunnel.
 * Cells the box already overlaps are ignored, so a player who ends up
 * inside something can always walk out.
 */
export function sweepAxis(box: AABB, axis: 0 | 1 | 2, delta: number, query: SolidQuery): number {
  if (delta === 0) return 0;
  const min = [box.x - box.hw, box.y, box.z - box.hw];
  const max = [box.x + box.hw, box.y + box.h, box.z + box.hw];
  const lead = delta > 0 ? max[axis] : min[axis];
  const smin = [...min], smax = [...max];
  if (delta > 0) smax[axis] += delta;
  else smin[axis] += delta;

  let allowed = delta;
  const consider = (lo: number, hi: number) => {
    if (delta > 0) {
      if (lo < lead - 1e-3) return; // behind or overlapping
      allowed = Math.min(allowed, Math.max(0, lo - lead - EPS));
    } else {
      if (hi > lead + 1e-3) return;
      allowed = Math.max(allowed, Math.min(0, hi - lead + EPS));
    }
  };

  const x0 = Math.floor(smin[0] + EPS), x1 = Math.floor(smax[0] - EPS);
  const y0 = Math.floor(smin[1] + EPS), y1 = Math.floor(smax[1] - EPS);
  const z0 = Math.floor(smin[2] + EPS), z1 = Math.floor(smax[2] - EPS);
  for (let y = y0; y <= y1; y++)
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const q = query(x, y, z);
        if (q === false) continue;
        const base = [x, y, z];
        if (q === true) {
          consider(base[axis], base[axis] + 1);
          continue;
        }
        // A split block: test only the bits inside the swept box.
        const lo = [0, 1, 2].map((a) => Math.max(0, Math.floor((smin[a] - base[a]) * BITS + EPS)));
        const hi = [0, 1, 2].map((a) => Math.min(BITS - 1, Math.floor((smax[a] - base[a]) * BITS - EPS)));
        for (let by = lo[1]; by <= hi[1]; by++)
          for (let bz = lo[2]; bz <= hi[2]; bz++)
            for (let bx = lo[0]; bx <= hi[0]; bx++) {
              if (!SOLID[q[bidx(bx, by, bz)]]) continue;
              const b = [bx, by, bz][axis];
              consider(base[axis] + b / BITS, base[axis] + (b + 1) / BITS);
            }
      }
  if (axis === 0) box.x += allowed;
  else if (axis === 1) box.y += allowed;
  else box.z += allowed;
  return allowed;
}

/** Whether the box overlaps the axis-aligned cube [x, x + s)³. Used to stop players placing things inside themselves. */
export function overlapsCube(box: AABB, x: number, y: number, z: number, s: number): boolean {
  return (
    box.x + box.hw > x && box.x - box.hw < x + s &&
    box.y + box.h > y && box.y < y + s &&
    box.z + box.hw > z && box.z - box.hw < z + s
  );
}
