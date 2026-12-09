import type { PackedDetail, PackedLevels, WorkerRequest, WorkerResponse } from "./worker";

type Pending = { resolve: (r: WorkerResponse) => void; worker: number };

/** A fixed pool of workers. Each job goes to the least-busy worker. */
export class WorkerPool {
  readonly size: number;
  private workers: Worker[] = [];
  private load: number[] = [];
  private pending = new Map<number, Pending>();
  private nextJob = 1;
  /** Rolling averages, for the performance HUD. */
  stats = { genMs: 0, meshMs: 0 };

  constructor(seed: number) {
    this.size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < this.size; i++) {
      const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<WorkerResponse>) => this.onResult(e.data);
      w.postMessage({ type: "init", seed } satisfies WorkerRequest);
      this.workers.push(w);
      this.load.push(0);
    }
  }

  get busy(): number {
    return this.pending.size;
  }

  private onResult(r: WorkerResponse) {
    const p = this.pending.get(r.job);
    if (!p) return;
    this.pending.delete(r.job);
    this.load[p.worker]--;
    if (r.type === "gen") this.stats.genMs = this.stats.genMs * 0.9 + r.ms * 0.1;
    else this.stats.meshMs = this.stats.meshMs * 0.9 + r.ms * 0.1;
    p.resolve(r);
  }

  private dispatch(build: (job: number) => WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    const job = this.nextJob++;
    let wi = 0;
    for (let i = 1; i < this.size; i++) if (this.load[i] < this.load[wi]) wi = i;
    this.load[wi]++;
    return new Promise((resolve) => {
      this.pending.set(job, { resolve, worker: wi });
      this.workers[wi].postMessage(build(job), transfer);
    });
  }

  generate(cx: number, cy: number, cz: number) {
    return this.dispatch((job) => ({ type: "gen", job, cx, cy, cz })) as Promise<Extract<WorkerResponse, { type: "gen" }>>;
  }

  mesh(vox: Uint16Array, detail: PackedDetail, levels: PackedLevels) {
    return this.dispatch((job) => ({ type: "mesh", job, vox, detail, levels }), [vox.buffer, detail.keys.buffer, detail.bits.buffer, levels.keys.buffer, levels.values.buffer]) as Promise<Extract<WorkerResponse, { type: "mesh" }>>;
  }

  dispose() {
    for (const w of this.workers) w.terminate();
  }
}
