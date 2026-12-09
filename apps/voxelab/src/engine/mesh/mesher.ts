import { AIR, LIQUID, TRANSLUCENT } from "../../chem/materials";
import { BITS, CS, DETAIL, P } from "../world/constants";

export interface MeshBuffers {
  positions: Float32Array;
  normals: Int8Array;
  /** Texture-array layer per vertex: material × 3 + face (0 top, 1 bottom, 2 side). */
  layers: Uint16Array;
  indices: Uint32Array;
  quads: number;
}

export interface ChunkMesh {
  opaque: MeshBuffers;
  translucent: MeshBuffers;
}

/** Bit grids for split blocks, keyed by their index in the 34³ padded array. */
export type DetailMap = Map<number, Uint16Array>;

export const faceLayer = (id: number, axis: number, sign: number) => id * 3 + (axis === 1 ? (sign > 0 ? 0 : 1) : 2);

export class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  lay: number[] = [];
  idx: number[] = [];
  quads = 0;

  quad(v: number[][], n: number[], layer: number) {
    const base = this.quads * 4;
    for (const p of v) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.lay.push(layer);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.quads++;
  }

  build(): MeshBuffers {
    return {
      positions: new Float32Array(this.pos),
      normals: new Int8Array(this.nrm),
      layers: new Uint16Array(this.lay),
      indices: new Uint32Array(this.idx),
      quads: this.quads,
    };
  }
}

/** Marker for a partly-filled liquid block during greedy meshing: it draws nothing and hides nothing. */
const PARTIAL = 0xfffe;

/** Whether material `a` shows a face towards neighbour `b`. A neighbour split into bits never hides a face completely. */
export function faceVisible(a: number, b: number): boolean {
  if (a === AIR || a === DETAIL || a === PARTIAL) return false;
  if (b === AIR || b === DETAIL || b === PARTIAL) return true;
  if (TRANSLUCENT[b] && b !== a) return !(LIQUID[a] && LIQUID[b]);
  return false;
}

/**
 * Greedy meshing over an N³ grid. `at` must also answer for the one-cell
 * border (-1 and N). Quads are emitted at `origin + cell × scale`.
 */
export function greedy(
  N: number,
  at: (x: number, y: number, z: number) => number,
  opaque: Builder,
  trans: Builder,
  origin: [number, number, number] = [0, 0, 0],
  scale = 1,
  lowerLiquidTops = true,
) {
  const mask = new Int32Array(N * N);
  const p = [0, 0, 0];
  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3;
    for (const sign of [1, -1]) {
      const normal = [0, 0, 0];
      normal[d] = sign;
      for (let i = 0; i < N; i++) {
        let any = false;
        for (let b = 0; b < N; b++)
          for (let a = 0; a < N; a++) {
            p[d] = i; p[u] = a; p[v] = b;
            const cur = at(p[0], p[1], p[2]);
            p[d] += sign;
            const nb = at(p[0], p[1], p[2]);
            const vis = faceVisible(cur, nb) ? cur + 1 : 0;
            mask[a + b * N] = vis;
            if (vis) any = true;
          }
        if (!any) continue;
        for (let b = 0; b < N; b++) {
          for (let a = 0; a < N; ) {
            const m = mask[a + b * N];
            if (m === 0) { a++; continue; }
            let w = 1;
            while (a + w < N && mask[a + w + b * N] === m) w++;
            let h = 1;
            outer: while (b + h < N) {
              for (let k = 0; k < w; k++) if (mask[a + k + (b + h) * N] !== m) break outer;
              h++;
            }
            for (let hh = 0; hh < h; hh++) for (let k = 0; k < w; k++) mask[a + k + (b + hh) * N] = 0;
            const id = m - 1;
            const c0 = [0, 0, 0];
            c0[d] = i + (sign > 0 ? 1 : 0); c0[u] = a; c0[v] = b;
            const c1 = [...c0]; c1[u] += w;
            const c2 = [...c1]; c2[v] += h;
            const c3 = [...c0]; c3[v] += h;
            const verts = (sign > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1]).map((c) => [
              origin[0] + c[0] * scale,
              origin[1] + c[1] * scale,
              origin[2] + c[2] * scale,
            ]);
            if (lowerLiquidTops && LIQUID[id] && d === 1 && sign > 0) for (const vv of verts) vv[1] -= 0.12;
            (TRANSLUCENT[id] ? trans : opaque).quad(verts, normal, faceLayer(id, d, sign));
            a += w;
          }
        }
      }
    }
  }
}

const pIndex = (x: number, y: number, z: number) => x + 1 + P * (z + 1) + P * P * (y + 1);

/** Draws one liquid block that is only partly full, as a box `level` metres tall. */
function partialLiquid(vox: Uint16Array, levels: Map<number, number>, p: number, bx: number, by: number, bz: number, level: number, opaque: Builder, trans: Builder) {
  const id = vox[p];
  const b = TRANSLUCENT[id] ? trans : opaque;
  const h = Math.max(0.02, level);
  const dirs: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const [dx, dy, dz] of dirs) {
    const q = pIndex(bx + dx, by + dy, bz + dz);
    const nb = vox[q];
    if (nb === id) {
      // Same liquid: hide the face unless the neighbour is lower (it has a visible step).
      if (dy !== 0) continue;
      if ((levels.get(q) ?? 1) >= level) continue;
    } else if (!faceVisible(id, nb) && nb !== PARTIAL && nb !== DETAIL) continue;
    const axis = dx !== 0 ? 0 : dy !== 0 ? 1 : 2;
    const sign = dx + dy + dz;
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const size = [1, h, 1];
    const c0 = [bx, by, bz];
    c0[axis] += sign > 0 ? size[axis] : 0;
    const c1 = [...c0]; c1[u] += size[u];
    const c2 = [...c1]; c2[v] += size[v];
    const c3 = [...c0]; c3[v] += size[v];
    const n = [0, 0, 0];
    n[axis] = sign;
    b.quad(sign > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1], n, faceLayer(id, axis, sign));
  }
}

/**
 * Meshes one chunk. `vox` is the 34³ padded block array, where split
 * blocks are marked DETAIL and their bits are in `details`. Whole blocks
 * are greedy-meshed at 1 m. Each split block is then greedy-meshed at
 * 1/16 m, looking into neighbouring blocks (whole or split) at its borders.
 */
export function meshChunk(vox: Uint16Array, details: DetailMap = new Map(), levels: Map<number, number> = new Map()): ChunkMesh {
  const opaque = new Builder();
  const trans = new Builder();
  // Partly-filled liquid blocks are left out of greedy meshing and drawn one by one at their real height.
  greedy(CS, (x, y, z) => {
    const p = pIndex(x, y, z);
    const id = vox[p];
    if (x >= 0 && y >= 0 && z >= 0 && x < CS && y < CS && z < CS && levels.has(p)) return PARTIAL;
    return id;
  }, opaque, trans);
  for (const [p, level] of levels) {
    const bx = (p % P) - 1, bz = (Math.floor(p / P) % P) - 1, by = Math.floor(p / (P * P)) - 1;
    if (bx < 0 || by < 0 || bz < 0 || bx >= CS || by >= CS || bz >= CS) continue;
    partialLiquid(vox, levels, p, bx, by, bz, level, opaque, trans);
  }

  for (const [pi, bits] of details) {
    // Only blocks inside the chunk are meshed; border entries are just for lookups.
    const bx = (pi % P) - 1, bz = (Math.floor(pi / P) % P) - 1, by = Math.floor(pi / (P * P)) - 1;
    if (bx < 0 || by < 0 || bz < 0 || bx >= CS || by >= CS || bz >= CS) continue;
    const at = (x: number, y: number, z: number): number => {
      if (x >= 0 && y >= 0 && z >= 0 && x < BITS && y < BITS && z < BITS) return bits[x + (z << 4) + (y << 8)];
      const ox = x < 0 ? -1 : x >= BITS ? 1 : 0, oy = y < 0 ? -1 : y >= BITS ? 1 : 0, oz = z < 0 ? -1 : z >= BITS ? 1 : 0;
      const nIdx = pIndex(bx + ox, by + oy, bz + oz);
      const nb = vox[nIdx];
      if (nb !== DETAIL) return nb;
      const nBits = details.get(nIdx);
      if (!nBits) return AIR;
      return nBits[(x - ox * BITS) + ((z - oz * BITS) << 4) + ((y - oy * BITS) << 8)];
    };
    greedy(BITS, at, opaque, trans, [bx, by, bz], 1 / BITS, false);
  }
  return { opaque: opaque.build(), translucent: trans.build() };
}

/** Meshes a loose bit grid (a held piece), centred on the origin, in metres. */
export function meshBits(bits: Uint16Array): ChunkMesh {
  const opaque = new Builder();
  const trans = new Builder();
  const at = (x: number, y: number, z: number) =>
    x < 0 || y < 0 || z < 0 || x >= BITS || y >= BITS || z >= BITS ? AIR : bits[x + (z << 4) + (y << 8)];
  greedy(BITS, at, opaque, trans, [-0.5, -0.5, -0.5], 1 / BITS, false);
  return { opaque: opaque.build(), translucent: trans.build() };
}
