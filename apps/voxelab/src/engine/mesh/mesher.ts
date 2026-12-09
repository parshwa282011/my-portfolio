import { AIR, LIQUID, RGBA, TRANSLUCENT } from "../../chem/materials";
import { CS, P } from "../world/constants";

export interface MeshBuffers {
  positions: Float32Array;
  normals: Int8Array;
  colors: Uint8Array; // RGBA
  indices: Uint32Array;
  quads: number;
}

export interface ChunkMesh {
  opaque: MeshBuffers;
  translucent: MeshBuffers;
}

class Builder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  quads = 0;

  quad(v: number[][], n: [number, number, number], id: number) {
    const base = this.quads * 4;
    for (const p of v) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.col.push(RGBA[id * 4], RGBA[id * 4 + 1], RGBA[id * 4 + 2], RGBA[id * 4 + 3]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.quads++;
  }

  build(): MeshBuffers {
    return {
      positions: new Float32Array(this.pos),
      normals: new Int8Array(this.nrm),
      colors: new Uint8Array(this.col),
      indices: new Uint32Array(this.idx),
      quads: this.quads,
    };
  }
}

/** Whether voxel `a` shows a face towards neighbour `b`. */
function faceVisible(a: number, b: number): boolean {
  if (a === AIR) return false;
  if (b === AIR) return true;
  if (TRANSLUCENT[b] && b !== a) return !TRANSLUCENT[a] || !LIQUID[a] || !LIQUID[b];
  return false;
}

/**
 * Greedy mesher. `vox` is a 34³ padded array (layout from `pidx`). The result
 * is in chunk-local coordinates, 0–32. Translucent materials (water, ice,
 * glass) go into a separate mesh so they can be alpha-blended after the opaque one.
 */
export function meshChunk(vox: Uint16Array): ChunkMesh {
  const opaque = new Builder();
  const trans = new Builder();
  const mask = new Int32Array(CS * CS);
  const at = (x: number, y: number, z: number) => vox[x + 1 + P * (z + 1) + P * P * (y + 1)];

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3, v = (d + 2) % 3;
    const q = [0, 0, 0];
    q[d] = 1;
    for (const sign of [1, -1]) {
      const normal: [number, number, number] = [0, 0, 0];
      normal[d] = sign;
      for (let i = 0; i < CS; i++) {
        // Build a mask of visible faces in this slice. Liquid tops are pushed
        // down slightly so the water surface looks right.
        const p = [0, 0, 0];
        for (let b = 0; b < CS; b++) {
          for (let a = 0; a < CS; a++) {
            p[d] = i; p[u] = a; p[v] = b;
            const cur = at(p[0], p[1], p[2]);
            const nb = at(p[0] + q[0] * sign, p[1] + q[1] * sign, p[2] + q[2] * sign);
            mask[a + b * CS] = faceVisible(cur, nb) ? cur : 0;
          }
        }
        // Merge the mask into rectangles.
        for (let b = 0; b < CS; b++) {
          for (let a = 0; a < CS; ) {
            const id = mask[a + b * CS];
            if (id === 0) { a++; continue; }
            let w = 1;
            while (a + w < CS && mask[a + w + b * CS] === id) w++;
            let h = 1;
            outer: while (b + h < CS) {
              for (let k = 0; k < w; k++) if (mask[a + k + (b + h) * CS] !== id) break outer;
              h++;
            }
            for (let hh = 0; hh < h; hh++) for (let k = 0; k < w; k++) mask[a + k + (b + hh) * CS] = 0;

            const plane = i + (sign > 0 ? 1 : 0);
            const origin = [0, 0, 0];
            origin[d] = plane; origin[u] = a; origin[v] = b;
            const du = [0, 0, 0]; du[u] = w;
            const dv = [0, 0, 0]; dv[v] = h;
            const c0 = origin;
            const c1 = [c0[0] + du[0], c0[1] + du[1], c0[2] + du[2]];
            const c2 = [c1[0] + dv[0], c1[1] + dv[1], c1[2] + dv[2]];
            const c3 = [c0[0] + dv[0], c0[1] + dv[1], c0[2] + dv[2]];
            const verts = sign > 0 ? [c0, c1, c2, c3] : [c0, c3, c2, c1];
            if (LIQUID[id] && d === 1 && sign > 0) for (const vv of verts) vv[1] -= 0.12;
            (TRANSLUCENT[id] ? trans : opaque).quad(verts, normal, id);
            a += w;
          }
        }
      }
    }
  }
  return { opaque: opaque.build(), translucent: trans.build() };
}
