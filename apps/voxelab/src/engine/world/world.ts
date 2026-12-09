import { AIR, matId } from "../../chem/materials";
import type { MeshBuffers } from "../mesh/mesher";
import { WorkerPool } from "../workerPool";
import { CHUNKS_Y, CS, P, WORLD_H, chunkKey, vidx } from "./constants";

export interface Chunk {
  cx: number;
  cy: number;
  cz: number;
  key: string;
  data: Uint16Array;
  /** Increases on every change, so meshes from old data can be dropped. */
  version: number;
  meshedVersion: number;
  meshing: boolean;
}

export interface MeshSink {
  setChunkMesh(key: string, cx: number, cy: number, cz: number, opaque: MeshBuffers, translucent: MeshBuffers): void;
  removeChunkMesh(key: string): void;
}

const FLOOR_ID = matId("basalt");

/**
 * Owns the voxel data on the main thread. It streams chunks in and out
 * around the player, sends generation and meshing to workers, and records
 * player edits so they can be saved.
 */
export class World {
  readonly chunks = new Map<string, Chunk>();
  private requested = new Set<string>();
  /** Player edits per chunk (voxel index → material), applied over generated terrain. */
  readonly edits = new Map<string, Map<number, number>>();
  readonly pool: WorkerPool;
  renderDistance = 6;
  private center = { cx: 0, cz: 0 };
  private unloadTimer = 0;

  constructor(readonly seed: number, private sink: MeshSink) {
    this.pool = new WorkerPool(seed);
  }

  getVoxel(x: number, y: number, z: number): number {
    if (y < 0) return FLOOR_ID;
    if (y >= WORLD_H) return AIR;
    const cx = Math.floor(x / CS), cy = Math.floor(y / CS), cz = Math.floor(z / CS);
    const c = this.chunks.get(chunkKey(cx, cy, cz));
    if (!c) return -1; // not loaded yet
    return c.data[vidx(x - cx * CS, y - cy * CS, z - cz * CS)];
  }

  /** Sets a voxel and re-meshes it and any chunk whose border it touches. Returns false if the chunk isn't loaded. */
  setVoxel(x: number, y: number, z: number, id: number): boolean {
    if (y < 1 || y >= WORLD_H) return false;
    const cx = Math.floor(x / CS), cy = Math.floor(y / CS), cz = Math.floor(z / CS);
    const c = this.chunks.get(chunkKey(cx, cy, cz));
    if (!c) return false;
    const lx = x - cx * CS, ly = y - cy * CS, lz = z - cz * CS;
    const i = vidx(lx, ly, lz);
    if (c.data[i] === id) return true;
    c.data[i] = id;
    c.version++;
    let e = this.edits.get(c.key);
    if (!e) this.edits.set(c.key, (e = new Map()));
    e.set(i, id);
    const touch = (dx: number, dy: number, dz: number) => {
      const n = this.chunks.get(chunkKey(cx + dx, cy + dy, cz + dz));
      if (n) n.version++;
    };
    if (lx === 0) touch(-1, 0, 0);
    if (lx === CS - 1) touch(1, 0, 0);
    if (ly === 0) touch(0, -1, 0);
    if (ly === CS - 1) touch(0, 1, 0);
    if (lz === 0) touch(0, 0, -1);
    if (lz === CS - 1) touch(0, 0, 1);
    return true;
  }

  loadEdits(saved: [string, [number, number][]][]) {
    for (const [key, list] of saved) this.edits.set(key, new Map(list));
  }

  serializeEdits(): [string, [number, number][]][] {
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
    let meshed = 0;
    for (const c of this.chunks.values()) if (c.meshedVersion >= 0) meshed++;
    return { loaded: this.chunks.size, meshed, pending: this.requested.size, busy: this.pool.busy };
  }

  /** Called every frame. Keeps the work queues full without blocking. */
  update(px: number, pz: number, dt: number) {
    this.center = { cx: Math.floor(px / CS), cz: Math.floor(pz / CS) };
    const R = this.renderDistance;
    const maxInflight = this.pool.size * 3;

    // 1. Re-mesh changed chunks first (player edits), then new ones, nearest first.
    const toMesh: Chunk[] = [];
    for (const c of this.chunks.values()) {
      if (c.meshing || c.version === c.meshedVersion) continue;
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
    }
  }

  private priority(c: Chunk): number {
    const dx = c.cx - this.center.cx, dz = c.cz - this.center.cz;
    // Chunks the player has edited go first, so breaking blocks feels instant.
    return (c.meshedVersion >= 0 ? -1000 : 0) + dx * dx + dz * dz;
  }

  private requestChunk(cx: number, cy: number, cz: number) {
    const key = chunkKey(cx, cy, cz);
    this.requested.add(key);
    this.pool.generate(cx, cy, cz).then((r) => {
      this.requested.delete(key);
      const dx = cx - this.center.cx, dz = cz - this.center.cz;
      const R = this.renderDistance + 2;
      if (dx * dx + dz * dz > R * R) return; // the player has moved away
      const e = this.edits.get(key);
      if (e) for (const [i, id] of e) r.data[i] = id;
      this.chunks.set(key, { cx, cy, cz, key, data: r.data, version: 0, meshedVersion: -1, meshing: false });
    });
  }

  private neighboursReady(c: Chunk): boolean {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
      const ny = c.cy + dy;
      if (ny < 0 || ny >= CHUNKS_Y) continue;
      if (!this.chunks.has(chunkKey(c.cx + dx, ny, c.cz + dz))) return false;
    }
    return true;
  }

  /** Builds the 34³ padded array the mesher needs: this chunk plus one layer from each face neighbour. */
  buildPadded(c: Chunk): Uint16Array {
    const out = new Uint16Array(P * P * P);
    const src = c.data;
    for (let y = 0; y < CS; y++)
      for (let z = 0; z < CS; z++) {
        const so = (z << 5) + (y << 10);
        const po = 1 + P * (z + 1) + P * P * (y + 1);
        out.set(src.subarray(so, so + CS), po);
      }
    const get = (dx: number, dy: number, dz: number) => {
      const ny = c.cy + dy;
      if (ny < 0) return "floor" as const;
      if (ny >= CHUNKS_Y) return null;
      return this.chunks.get(chunkKey(c.cx + dx, ny, c.cz + dz))?.data ?? null;
    };
    const put = (x: number, y: number, z: number, id: number) => {
      out[x + 1 + P * (z + 1) + P * P * (y + 1)] = id;
    };
    const nx0 = get(-1, 0, 0), nx1 = get(1, 0, 0), nz0 = get(0, 0, -1), nz1 = get(0, 0, 1);
    const ny0 = get(0, -1, 0), ny1 = get(0, 1, 0);
    for (let a = 0; a < CS; a++)
      for (let b = 0; b < CS; b++) {
        if (nx0 && nx0 !== "floor") put(-1, a, b, nx0[vidx(CS - 1, a, b)]);
        if (nx1 && nx1 !== "floor") put(CS, a, b, nx1[vidx(0, a, b)]);
        if (nz0 && nz0 !== "floor") put(b, a, -1, nz0[vidx(b, a, CS - 1)]);
        if (nz1 && nz1 !== "floor") put(b, a, CS, nz1[vidx(b, a, 0)]);
        if (ny0 === "floor") put(a, -1, b, FLOOR_ID);
        else if (ny0) put(a, -1, b, ny0[vidx(a, CS - 1, b)]);
        if (ny1 && ny1 !== "floor") put(a, CS, b, ny1[vidx(a, 0, b)]);
      }
    return out;
  }

  private meshChunk(c: Chunk) {
    c.meshing = true;
    const version = c.version;
    this.pool.mesh(this.buildPadded(c)).then((r) => {
      c.meshing = false;
      if (this.chunks.get(c.key) !== c) return; // unloaded in the meantime
      c.meshedVersion = version;
      this.sink.setChunkMesh(c.key, c.cx, c.cy, c.cz, r.opaque, r.translucent);
    });
  }

  dispose() {
    this.pool.dispose();
  }
}
