/// <reference lib="webworker" />
// Background worker: generates chunks and builds meshes off the main thread.
import { meshChunk, type MeshBuffers } from "./mesh/mesher";
import { packDetail, unpackDetail, type PackedDetail } from "./detailPack";
import { WorldGen } from "./world/worldgen";

export type { PackedDetail };

/** Partial liquid levels, by padded index. */
export interface PackedLevels {
  keys: Uint32Array;
  values: Float32Array;
}

export type WorkerRequest =
  | { type: "init"; seed: number }
  | { type: "gen"; job: number; cx: number; cy: number; cz: number }
  | { type: "mesh"; job: number; vox: Uint16Array; detail: PackedDetail; levels: PackedLevels };

export type WorkerResponse =
  | { type: "gen"; job: number; data: Uint16Array; detail: PackedDetail; ms: number }
  | { type: "mesh"; job: number; opaque: MeshBuffers; translucent: MeshBuffers; ms: number };

let gen: WorldGen | null = null;
const buffers = (m: MeshBuffers) => [m.positions.buffer, m.normals.buffer, m.layers.buffer, m.indices.buffer];

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const t0 = performance.now();
  const post = (res: WorkerResponse, transfer: Transferable[]) => (self as unknown as Worker).postMessage(res, transfer);
  if (msg.type === "init") {
    gen = new WorldGen(msg.seed);
  } else if (msg.type === "gen") {
    const r = gen!.generate(msg.cx, msg.cy, msg.cz);
    const detail = packDetail(r.detail);
    post({ type: "gen", job: msg.job, data: r.data, detail, ms: performance.now() - t0 }, [r.data.buffer, detail.keys.buffer, detail.bits.buffer]);
  } else if (msg.type === "mesh") {
    const levels = new Map<number, number>();
    for (let i = 0; i < msg.levels.keys.length; i++) levels.set(msg.levels.keys[i], msg.levels.values[i]);
    const { opaque, translucent } = meshChunk(msg.vox, unpackDetail(msg.detail), levels);
    post({ type: "mesh", job: msg.job, opaque, translucent, ms: performance.now() - t0 }, [...buffers(opaque), ...buffers(translucent)]);
  }
};
