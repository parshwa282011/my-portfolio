import { AIR, matId } from "../../chem/materials";
import type { MeshBuffers } from "../mesh/mesher";
import { packDetail, unpackDetail } from "../detailPack";
import { WorkerPool } from "../workerPool";
import { BITS3, CHUNKS_Y, CS, DETAIL, P, WORLD_H, bidx, chunkKey, vidx } from "./constants";

export interface Chunk {
  cx: number;
  cy: number;
  cz: number;
  key: string;
  /** Material per block. A split block holds AIR here, and its truth is in `detail`. */
  data: Uint16Array;
  /** Bit grids (16³) for blocks that have been broken into pieces, by voxel index. */
  detail: Map<number, Uint16Array>;
  /** Fill level (0–1) of liquid blocks that aren't full, by voxel index. */
  level: Map<number, number>;
  /** When it was last meshed (ms), so simulation updates don't re-mesh it every tick. */
  meshedAt: number;
  /** A player edit is waiting, so re-mesh it right away. */
  urgent: boolean;
  /** Increases on every change, so meshes from old data can be dropped. */
  version: number;
  meshedVersion: number;
  meshing: boolean;
}

export interface MeshSink {
  setChunkMesh(key: string, cx: number, cy: number, cz: number, opaque: MeshBuffers, translucent: MeshBuffers): void;
  removeChunkMesh(key: string): void;
}

/**
 * A saved change to a block: a whole material, a bit grid (shared with the
 * live chunk, so it stays current), or a liquid with a fill level.
 */
export type Edit = number | Uint16Array | { id: number; level: number };

/** What a block query returns: -1 if not loaded, a material ID, or a bit grid. */
export type BlockState = number | Uint16Array;

const FLOOR_ID = matId("basalt");
const NEIGHBOURS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]];

/**
 * Owns the voxel data on the main thread. It streams chunks in and out
 * around the player, sends generation and meshing to workers, and records
 * player edits so they can be saved.
 */
export class World {
  readonly chunks = new Map<string, Chunk>();
  private requested = new Set<string>();
  readonly edits = new Map<string, Map<number, Edit>>();
  readonly pool: WorkerPool;
  renderDistance = 6;
  private center = { cx: 0, cz: 0 };
  private unloadTimer = 0;
  // A one-entry cache: physics asks about the same chunk many times in a row.
  private lc = { cx: NaN, cy: NaN, cz: NaN, chunk: undefined as Chunk | undefined };

  constructor(readonly seed: number, private sink: MeshSink) {
    this.pool = new WorkerPool(seed);
  }

  private chunkAt(cx: number, cy: number, cz: number): Chunk | undefined {
    const l = this.lc;
    if (l.cx === cx && l.cy === cy && l.cz === cz) return l.chunk;
    const c = this.chunks.get(chunkKey(cx, cy, cz));
    l.cx = cx; l.cy = cy; l.cz = cz; l.chunk = c;
    return c;
  }

  /** The block at a position: a material, a bit grid, or -1 if not loaded. */
  getBlock(x: number, y: number, z: number): BlockState {
    if (y < 0) return FLOOR_ID;
    if (y >= WORLD_H) return AIR;
    const cx = Math.floor(x / CS), cy = Math.floor(y / CS), cz = Math.floor(z / CS);
    const c = this.chunkAt(cx, cy, cz);
    if (!c) return -1;
    const i = vidx(x - cx * CS, y - cy * CS, z - cz * CS);
    return c.detail.get(i) ?? c.data[i];
  }

  /** A block's material, or the most common material in it if it is split into bits. */
  getVoxel(x: number, y: number, z: number): number {
    const b = this.getBlock(x, y, z);
    return typeof b === "number" ? b : dominant(b);
  }

  /** The material at a bit position (16 per metre). */
  getBit(bx: number, by: number, bz: number): number {
    const b = this.getBlock(bx >> 4, by >> 4, bz >> 4);
    if (typeof b === "number") return b;
    return b[bidx(bx & 15, by & 15, bz & 15)];
  }

  /** Replaces a whole block. Returns false if its chunk isn't loaded. */
  setVoxel(x: number, y: number, z: number, id: number): boolean {
    return this.write(x, y, z, id, true);
  }

  /** Called with every changed block position, so the simulation can wake up around it. */
  onChange?: (x: number, y: number, z: number) => void;

  /** Fill level of a liquid block (1 if full or not a liquid). */
  getLevel(x: number, y: number, z: number): number {
    if (y < 0 || y >= WORLD_H) return 1;
    const cx = Math.floor(x / CS), cy = Math.floor(y / CS), cz = Math.floor(z / CS);
    const c = this.chunkAt(cx, cy, cz);
    return c?.level.get(vidx(x - cx * CS, y - cy * CS, z - cz * CS)) ?? 1;
  }

  /** A change made by the simulation: no instant re-mesh, and liquids can be partly full. */
  simSet(x: number, y: number, z: number, id: number, level = 1): boolean {
    return this.write(x, y, z, level < 0.999 ? { id, level } : id, false);
  }

  /** The simulation can split a block into bits too (ash left by a fire, salt crust from boiled brine). */
  simSetBits(x: number, y: number, z: number, bits: Uint16Array): boolean {
    const first = bits[0];
    let uniform = true;
    for (let i = 1; i < BITS3; i++) if (bits[i] !== first) { uniform = false; break; }
    return this.write(x, y, z, uniform ? first : bits, false);
  }

  private write(x: number, y: number, z: number, v: Edit, urgent: boolean): boolean {
    if (y < 1 || y >= WORLD_H) return false;
    const cx = Math.floor(x / CS), cy = Math.floor(y / CS), cz = Math.floor(z / CS);
    const c = this.chunkAt(cx, cy, cz);
    if (!c) return false;
    const lx = x - cx * CS, ly = y - cy * CS, lz = z - cz * CS;
    const i = vidx(lx, ly, lz);
    if (typeof v === "number") {
      c.detail.delete(i);
      c.level.delete(i);
      c.data[i] = v;
    } else if (v instanceof Uint16Array) {
      c.data[i] = AIR;
      c.level.delete(i);
      c.detail.set(i, v);
    } else {
      c.detail.delete(i);
      c.data[i] = v.id;
      c.level.set(i, v.level);
    }
    c.version++;
    if (urgent) c.urgent = true;
    let e = this.edits.get(c.key);
    if (!e) this.edits.set(c.key, (e = new Map()));
    e.set(i, v);
    const touch = (dx: number, dy: number, dz: number) => {
      const n = this.chunks.get(chunkKey(cx + dx, cy + dy, cz + dz));
      if (n) {
        n.version++;
        if (urgent) n.urgent = true;
      }
    };
    if (lx === 0) touch(-1, 0, 0);
    if (lx === CS - 1) touch(1, 0, 0);
    if (ly === 0) touch(0, -1, 0);
    if (ly === CS - 1) touch(0, 1, 0);
    if (lz === 0) touch(0, 0, -1);
    if (lz === CS - 1) touch(0, 0, 1);
    this.onChange?.(x, y, z);
    return true;
  }

  /** Writes a bit grid, collapsing it back to a whole block if every bit is the same. */
  setBits(x: number, y: number, z: number, bits: Uint16Array): boolean {
    const first = bits[0];
    let uniform = true;
    for (let i = 1; i < BITS3; i++) if (bits[i] !== first) { uniform = false; break; }
    return this.write(x, y, z, uniform ? first : bits, true);
  }

  /**
   * Fills an axis-aligned cube of bits with `id` (AIR removes). `size` must
   * divide 16, and the cube is snapped to a multiple of `size`, so it always
   * stays inside one block. Returns how many bits of each material it
   * replaced, or null if the block isn't loaded or can't be edited.
   */
  fillCube(bx: number, by: number, bz: number, size: number, id: number, onlyInto?: (old: number) => boolean): Map<number, number> | null {
    const sx = bx - (((bx % size) + size) % size), sy = by - (((by % size) + size) % size), sz = bz - (((bz % size) + size) % size);
    const X = sx >> 4, Y = sy >> 4, Z = sz >> 4;
    if (Y < 1 || Y >= WORLD_H) return null;
    const cur = this.getBlock(X, Y, Z);
    if (cur === -1) return null;
    const bits = typeof cur === "number" ? new Uint16Array(BITS3).fill(cur) : cur.slice();
    const changed = new Map<number, number>();
    for (let y = sy & 15; y < (sy & 15) + size; y++)
      for (let z = sz & 15; z < (sz & 15) + size; z++)
        for (let x = sx & 15; x < (sx & 15) + size; x++) {
          const i = bidx(x, y, z);
          const old = bits[i];
          if (old === id || (onlyInto && !onlyInto(old))) continue;
          changed.set(old, (changed.get(old) ?? 0) + 1);
          bits[i] = id;
        }
    if (changed.size) this.setBits(X, Y, Z, bits);
    return changed;
  }

  loadEdits(saved: [string, [number, Edit][]][]) {
    for (const [key, list] of saved) this.edits.set(key, new Map(list));
  }

  serializeEdits(): [string, [number, Edit][]][] {
    return [...this.edits].map(([k, m]) => [k, [...m]]);
  }

  /** Returns true when every chunk within `radius` of the point has been generated. */
  isAreaReady(x: number, z: number, radius = 1): boolean {
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
    for (let dz = -radius; dz <= radius; dz++)
      for (let dx = -radius; dx <= radius; dx++)
        for (let cy = 0; cy < CHUNKS_Y; cy++) if (!this.chunks.has(chunkKey(cx + dx, cy, cz + dz))) return false;
    return true;
  }

  get stats() {
    let meshed = 0, split = 0;
    for (const c of this.chunks.values()) {
      if (c.meshedVersion >= 0) meshed++;
      split += c.detail.size;
    }
    return { loaded: this.chunks.size, meshed, split, pending: this.requested.size, busy: this.pool.busy };
  }

  /** Called every frame. Keeps the work queues full without blocking. */
  update(px: number, pz: number, dt: number) {
    this.center = { cx: Math.floor(px / CS), cz: Math.floor(pz / CS) };
    const R = this.renderDistance;
    const maxInflight = this.pool.size * 3;

    // 1. Re-mesh changed chunks first (player edits), then new ones, nearest first.
    const toMesh: Chunk[] = [];
    const now = performance.now();
    for (const c of this.chunks.values()) {
      if (c.meshing || c.version === c.meshedVersion) continue;
      // Simulation changes (flowing water, falling sand) re-mesh at most ~6 times a second per chunk.
      if (c.meshedVersion >= 0 && !c.urgent && now - c.meshedAt < 160) continue;
      if (this.neighboursReady(c)) toMesh.push(c);
    }
    toMesh.sort((a, b) => this.priority(a) - this.priority(b));
    for (const c of toMesh) {
      if (this.pool.busy >= maxInflight && c.meshedVersion < 0) break;
      this.meshChunk(c);
    }

    // 2. Request generation for missing chunks, nearest first.
    if (this.pool.busy < maxInflight) {
      const want: [number, number, number, number][] = [];
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          const d2 = dx * dx + dz * dz;
          if (d2 > R * R) continue;
          for (let cy = CHUNKS_Y - 1; cy >= 0; cy--) {
            const cx = this.center.cx + dx, cz = this.center.cz + dz;
            const k = chunkKey(cx, cy, cz);
            if (!this.chunks.has(k) && !this.requested.has(k)) want.push([d2, cx, cy, cz]);
          }
        }
      want.sort((a, b) => a[0] - b[0]);
      for (const [, cx, cy, cz] of want) {
        if (this.pool.busy >= maxInflight) break;
        this.requestChunk(cx, cy, cz);
      }
    }

    // 3. Unload far-away chunks about twice a second.
    this.unloadTimer += dt;
    if (this.unloadTimer > 0.5) {
      this.unloadTimer = 0;
      const lim = (R + 2) * (R + 2);
      for (const c of this.chunks.values()) {
        const dx = c.cx - this.center.cx, dz = c.cz - this.center.cz;
        if (dx * dx + dz * dz > lim) {
          this.chunks.delete(c.key);
          this.sink.removeChunkMesh(c.key);
        }
      }
      this.lc.cx = NaN;
    }
  }

  private priority(c: Chunk): number {
    const dx = c.cx - this.center.cx, dz = c.cz - this.center.cz;
    // Chunks the player has edited go first, so breaking blocks feels instant.
    return (c.urgent ? -2000 : c.meshedVersion >= 0 ? -1000 : 0) + dx * dx + dz * dz;
  }

  private requestChunk(cx: number, cy: number, cz: number) {
    const key = chunkKey(cx, cy, cz);
    this.requested.add(key);
    this.pool.generate(cx, cy, cz).then((r) => {
      this.requested.delete(key);
      const dx = cx - this.center.cx, dz = cz - this.center.cz;
      const R = this.renderDistance + 2;
      if (dx * dx + dz * dz > R * R) return; // the player has moved away
      const detail = unpackDetail(r.detail);
      const level = new Map<number, number>();
      const e = this.edits.get(key);
      if (e)
        for (const [i, v] of e) {
          if (typeof v === "number") {
            r.data[i] = v;
            detail.delete(i);
          } else if (v instanceof Uint16Array) {
            r.data[i] = AIR;
            detail.set(i, v);
          } else {
            r.data[i] = v.id;
            detail.delete(i);
            level.set(i, v.level);
          }
        }
      this.chunks.set(key, { cx, cy, cz, key, data: r.data, detail, level, version: 0, meshedVersion: -1, meshing: false, meshedAt: 0, urgent: false });
      this.lc.cx = NaN;
    });
  }

  private neighboursReady(c: Chunk): boolean {
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const ny = c.cy + dy;
      if (ny < 0 || ny >= CHUNKS_Y) continue;
      if (!this.chunks.has(chunkKey(c.cx + dx, ny, c.cz + dz))) return false;
    }
    return true;
  }

  /**
   * Builds the mesher input: the 34³ padded block array (this chunk plus one
   * layer from each face neighbour, with split blocks marked DETAIL) and the
   * bit grids of every split block in it.
   */
  buildPadded(c: Chunk): { vox: Uint16Array; detail: Map<number, Uint16Array>; levels: Map<number, number> } {
    const out = new Uint16Array(P * P * P);
    const detail = new Map<number, Uint16Array>();
    const levels = new Map<number, number>();
    const pi = (x: number, y: number, z: number) => x + 1 + P * (z + 1) + P * P * (y + 1);
    for (let y = 0; y < CS; y++)
      for (let z = 0; z < CS; z++) {
        const so = (z << 5) + (y << 10);
        out.set(c.data.subarray(so, so + CS), pi(0, y, z));
      }
    for (const [i, bits] of c.detail) {
      const p = pi(i & 31, i >> 10, (i >> 5) & 31);
      out[p] = DETAIL;
      detail.set(p, bits);
    }
    for (const [i, l] of c.level) levels.set(pi(i & 31, i >> 10, (i >> 5) & 31), l);
    const nb = (dx: number, dy: number, dz: number) => {
      const ny = c.cy + dy;
      if (ny < 0) return "floor" as const;
      if (ny >= CHUNKS_Y) return null;
      return this.chunks.get(chunkKey(c.cx + dx, ny, c.cz + dz)) ?? null;
    };
    const copy = (n: Chunk, sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
      const si = vidx(sx, sy, sz);
      const p = pi(px, py, pz);
      const d = n.detail.get(si);
      if (d) {
        out[p] = DETAIL;
        detail.set(p, d);
      } else {
        out[p] = n.data[si];
        const l = n.level.get(si);
        if (l !== undefined) levels.set(p, l);
      }
    };
    const nx0 = nb(-1, 0, 0), nx1 = nb(1, 0, 0), nz0 = nb(0, 0, -1), nz1 = nb(0, 0, 1);
    const ny0 = nb(0, -1, 0), ny1 = nb(0, 1, 0);
    for (let a = 0; a < CS; a++)
      for (let b = 0; b < CS; b++) {
        if (nx0 && nx0 !== "floor") copy(nx0, CS - 1, a, b, -1, a, b);
        if (nx1 && nx1 !== "floor") copy(nx1, 0, a, b, CS, a, b);
        if (nz0 && nz0 !== "floor") copy(nz0, b, a, CS - 1, b, a, -1);
        if (nz1 && nz1 !== "floor") copy(nz1, b, a, 0, b, a, CS);
        if (ny0 === "floor") out[pi(a, -1, b)] = FLOOR_ID;
        else if (ny0) copy(ny0, a, CS - 1, b, a, -1, b);
        if (ny1 && ny1 !== "floor") copy(ny1, a, 0, b, a, CS, b);
      }
    return { vox: out, detail, levels };
  }

  private meshChunk(c: Chunk) {
    c.meshing = true;
    c.urgent = false;
    const version = c.version;
    const { vox, detail, levels } = this.buildPadded(c);
    const lk = new Uint32Array(levels.size), lv = new Float32Array(levels.size);
    let j = 0;
    for (const [k, v] of levels) {
      lk[j] = k;
      lv[j++] = v;
    }
    this.pool.mesh(vox, packDetail(detail), { keys: lk, values: lv }).then((r) => {
      c.meshing = false;
      c.meshedAt = performance.now();
      if (this.chunks.get(c.key) !== c) return; // unloaded in the meantime
      c.meshedVersion = version;
      this.sink.setChunkMesh(c.key, c.cx, c.cy, c.cz, r.opaque, r.translucent);
    });
  }

  dispose() {
    this.pool.dispose();
  }
}

const dominantCache = new WeakMap<Uint16Array, number>();

/** The most common non-air material in a bit grid (AIR if it is empty). Cached: grids are replaced, never edited in place. */
export function dominant(bits: Uint16Array): number {
  const hit = dominantCache.get(bits);
  if (hit !== undefined) return hit;
  const d = countDominant(bits);
  dominantCache.set(bits, d);
  return d;
}

function countDominant(bits: Uint16Array): number {
  const counts = new Map<number, number>();
  for (let i = 0; i < BITS3; i++) if (bits[i] !== AIR) counts.set(bits[i], (counts.get(bits[i]) ?? 0) + 1);
  let best = AIR, n = 0;
  for (const [id, c] of counts) if (c > n) { best = id; n = c; }
  return best;
}

