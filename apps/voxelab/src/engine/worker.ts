/// <reference lib="webworker" />
// Background worker: generates chunks and builds meshes off the main thread.
import { meshChunk, type MeshBuffers } from "./mesh/mesher";
import { WorldGen } from "./world/worldgen";

export type WorkerRequest =
  | { type: "init"; seed: number }
  | { type: "gen"; job: number; cx: number; cy: number; cz: number }
  | { type: "mesh"; job: number; vox: Uint16Array };

export type WorkerResponse =
  | { type: "gen"; job: number; data: Uint16Array; ms: number }
  | { type: "mesh"; job: number; opaque: MeshBuffers; translucent: MeshBuffers; ms: number };

let gen: WorldGen | null = null;

const buffers = (m: MeshBuffers) => [m.positions.buffer, m.normals.buffer, m.colors.buffer, m.indices.buffer];

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const t0 = performance.now();
  if (msg.type === "init") {
    gen = new WorldGen(msg.seed);
  } else if (msg.type === "gen") {
    const data = gen!.generate(msg.cx, msg.cy, msg.cz);
    const res: WorkerResponse = { type: "gen", job: msg.job, data, ms: performance.now() - t0 };
    (self as unknown as Worker).postMessage(res, [data.buffer]);
  } else if (msg.type === "mesh") {
    const { opaque, translucent } = meshChunk(msg.vox);
    const res: WorkerResponse = { type: "mesh", job: msg.job, opaque, translucent, ms: performance.now() - t0 };
    (self as unknown as Worker).postMessage(res, [...buffers(opaque), ...buffers(translucent)]);
  }
};
