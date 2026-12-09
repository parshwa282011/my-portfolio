import { AIR, LIQUID, MATERIALS, SOLID, matId } from "../chem/materials";
import { overlapsVoxel } from "../engine/physics/collide";
import { raycast, type RayHit } from "../engine/physics/raycast";
import { Renderer } from "../engine/render/renderer";
import { SEA_LEVEL } from "../engine/world/constants";
import { WorldGen } from "../engine/world/worldgen";
import { World } from "../engine/world/world";
import { Hud } from "../ui/hud";
import { Input } from "./input";
import { Player } from "./player";
import { writeSave, type SaveData } from "./save";

const REACH = 6;
/** A full day/night cycle lasts 20 real minutes. */
const DAY_SECONDS = 20 * 60;

export const DEFAULT_HOTBAR = ["granite", "dirt", "sand", "oak_log", "glass", "water", "limestone", "coal", "iron"].map(matId);

export interface GameOptions {
  seed: number;
  seedText: string;
  save?: SaveData;
  renderDistance: number;
  autoRenderDistance: boolean;
  bench?: boolean;
  onPauseChange: (paused: boolean) => void;
  onBenchDone?: (result: string) => void;
}

export class Game {
  readonly renderer: Renderer;
  readonly world: World;
  readonly player = new Player();
  readonly input: Input;
  readonly hud = new Hud();
  private gen: WorldGen;
  mode: "creative" | "survival" = "creative";
  hotbar = [...DEFAULT_HOTBAR];
  selected = 0;
  time = 0.3;
  paused = true;
  private spawned = false;
  private target: RayHit | null = null;
  private breakProgress = 0;
  private breakKey = "";
  private breakCooldown = 0;
  private lastFrame = performance.now();
  private clock = 0;
  private running = true;
  private saveTimer = 0;
  maxRenderDistance: number;
  autoRenderDistance: boolean;
  private fpsWindow = { frames: 0, time: 0, maxMs: 0, good: 0 };
  private perfStats = { fps: 0, avgMs: 0, maxMs: 0 };
  private bench?: { t: number; frames: number[]; started: boolean };

  constructor(canvas: HTMLCanvasElement, private opts: GameOptions) {
    this.renderer = new Renderer(canvas);
    this.input = new Input(canvas);
    this.gen = new WorldGen(opts.seed);
    this.world = new World(opts.seed, this.renderer);
    this.maxRenderDistance = opts.renderDistance;
    this.autoRenderDistance = opts.autoRenderDistance;
    this.setRenderDistance(opts.renderDistance);

    const s = opts.save;
    if (s) {
      this.world.loadEdits(s.edits);
      Object.assign(this.player.box, { x: s.player.x, y: s.player.y, z: s.player.z });
      this.player.yaw = s.player.yaw;
      this.player.pitch = s.player.pitch;
      this.player.flying = s.player.flying;
      this.time = s.time;
      this.mode = s.mode;
      this.hotbar = s.hotbar.filter((id) => id > 0 && id < MATERIALS.length);
      while (this.hotbar.length < 9) this.hotbar.push(DEFAULT_HOTBAR[this.hotbar.length]);
      this.spawned = true;
    } else {
      const sp = this.findSpawn();
      Object.assign(this.player.box, { x: sp[0] + 0.5, y: sp[1], z: sp[2] + 0.5 });
    }
    if (opts.bench) {
      this.mode = "creative";
      this.player.flying = true;
      this.player.box.y = 120;
      this.time = 0.25;
      this.spawned = true;
      this.bench = { t: 0, frames: [], started: false };
    }
    this.hud.renderHotbar(this.hotbar, this.selected);
    this.updateModeLabel();

    document.addEventListener("pointerlockchange", () => {
      if (!this.input.locked && !this.paused) this.setPaused(true);
    });
    window.addEventListener("pagehide", () => void this.save());
    requestAnimationFrame(this.frame);
  }

  /** Searches outward in a spiral from the origin for dry land. */
  private findSpawn(): [number, number, number] {
    for (let r = 0; r < 4000; r += 16) {
      const steps = Math.max(1, Math.floor((r * Math.PI * 2) / 16));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
        const c = this.gen.column(x, z);
        if (c.height > SEA_LEVEL + 2 && c.biome !== "mountains") return [x, c.height + 1, z];
      }
    }
    return [0, 100, 0];
  }

  setRenderDistance(d: number) {
    this.world.renderDistance = d;
    this.renderer.setRenderDistance(d);
  }

  setPaused(p: boolean) {
    this.paused = p;
    if (p) {
      this.input.unlock();
      void this.save();
    } else this.input.lock();
    this.opts.onPauseChange(p);
  }

  private updateModeLabel() {
    document.getElementById("mode")!.textContent =
      this.mode === "creative" ? "Creative · instant break · double-tap Space to fly" : "Survival preview · break time depends on toughness";
  }

  async save() {
    if (this.opts.bench || !this.spawned) return;
    const b = this.player.box;
    await writeSave({
      version: 1,
      seed: this.opts.seed,
      seedText: this.opts.seedText,
      player: { x: b.x, y: b.y, z: b.z, yaw: this.player.yaw, pitch: this.player.pitch, flying: this.player.flying },
      time: this.time,
      mode: this.mode,
      hotbar: this.hotbar,
      edits: this.world.serializeEdits(),
      savedAt: Date.now(),
    });
  }

  private frame = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const rawDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const dt = Math.min(rawDt, 0.05);
    this.clock += dt;

    const b = this.player.box;
    this.world.update(b.x, b.z, dt);
    const ready = this.world.isAreaReady(b.x, b.z, 1);

    if (!this.spawned && ready) {
      // Drop the player onto the real surface. Edits from a save may have changed it.
      let y = 190;
      while (y > 1 && this.world.getVoxel(Math.floor(b.x), y, Math.floor(b.z)) === AIR) y--;
      b.y = y + 1;
      this.spawned = true;
    }
    document.getElementById("loading")!.hidden = ready;

    if (!this.paused && ready) this.tick(dt, now / 1000);
    else if (this.bench && ready && !this.bench.started) {
      this.bench.started = true;
      this.paused = false;
    }

    if (!this.paused) this.time = (this.time + dt / DAY_SECONDS) % 1;
    this.updateCamera();
    this.renderer.setTimeOfDay(this.time, this.player.headInWater);
    this.renderer.render();
    this.trackPerf(rawDt);
    this.input.endFrame();
  };

  private tick(dt: number, nowS: number) {
    const inp = this.input;
    if (this.bench) {
      this.runBench(dt);
    } else {
      this.player.update(dt, inp, (x, y, z) => this.world.getVoxel(x, y, z), this.mode === "creative", nowS);
    }

    // Hotbar selection
    for (let i = 0; i < 9; i++) if (inp.pressed.has(`Digit${i + 1}`)) this.select(i);
    if (inp.wheel) this.select((this.selected + inp.wheel + 9) % 9);
    if (inp.pressed.has("KeyG")) {
      this.mode = this.mode === "creative" ? "survival" : "creative";
      this.updateModeLabel();
      this.hud.toast(this.mode === "creative" ? "Creative mode" : "Survival preview");
    }
    if (inp.pressed.has("F3")) this.hud.perfVisible = !this.hud.perfVisible;
    if (inp.pressed.has("KeyE")) {
      this.input.unlock();
      document.getElementById("picker")!.hidden = false;
      this.paused = true;
      return;
    }
    this.interact(dt);

    this.saveTimer += dt;
    if (this.saveTimer > 15) {
      this.saveTimer = 0;
      void this.save();
    }
  }

  select(i: number) {
    this.selected = i;
    this.hud.renderHotbar(this.hotbar, this.selected);
  }

  pickMaterial(id: number) {
    this.hotbar[this.selected] = id;
    this.hud.renderHotbar(this.hotbar, this.selected);
  }

  private interact(dt: number) {
    const get = (x: number, y: number, z: number) => this.world.getVoxel(x, y, z);
    // Water can't be broken, but you can place blocks against it.
    this.target = raycast(get, this.player.eye, this.player.look, REACH, (id) => id !== AIR && !LIQUID[id]);
    const t = this.target;
    const hl = this.renderer.highlight;
    if (t && t.id >= 0) {
      hl.visible = true;
      hl.position.set(t.x + 0.5, t.y + 0.5, t.z + 0.5);
      this.hud.showInspector(MATERIALS[t.id], [t.x, t.y, t.z]);
    } else {
      hl.visible = false;
      this.hud.showInspector(null);
    }

    // Break
    const inp = this.input;
    if (t && t.id > 0 && inp.mouseDown[0]) {
      if (this.mode === "creative") {
        // Instant: one block per click, then one every 0.2 s while held.
        this.breakCooldown -= dt;
        if (inp.mousePressed[0] || this.breakCooldown <= 0) {
          this.world.setVoxel(t.x, t.y, t.z, AIR);
          this.breakCooldown = 0.2;
        }
      } else {
        const key = `${t.x},${t.y},${t.z}`;
        if (key !== this.breakKey) {
          this.breakKey = key;
          this.breakProgress = 0;
        }
        // Bare hands for now: tougher materials take longer. Tools arrive in v0.3.
        this.breakProgress += dt / (0.25 + MATERIALS[t.id].toughness * 0.6);
        if (this.breakProgress >= 1) {
          this.world.setVoxel(t.x, t.y, t.z, AIR);
          this.breakProgress = 0;
          this.breakKey = "";
        }
        this.renderer.showBreakProgress(t.x, t.y, t.z, this.breakProgress);
      }
    } else {
      this.breakProgress = 0;
      this.breakCooldown = 0;
      this.breakKey = "";
      this.renderer.showBreakProgress(0, 0, 0, 0);
    }

    // Place
    if (t && t.id >= 0 && inp.mousePressed[2]) {
      const px = t.x + t.nx, py = t.y + t.ny, pz = t.z + t.nz;
      const id = this.hotbar[this.selected];
      const cur = this.world.getVoxel(px, py, pz);
      const blocked = SOLID[id] && overlapsVoxel(this.player.box, px, py, pz);
      if ((cur === AIR || LIQUID[cur]) && !blocked) this.world.setVoxel(px, py, pz, id);
    }
    // Pick block
    if (t && t.id > 0 && inp.mousePressed[1]) this.pickMaterial(t.id);
  }

  private updateCamera() {
    const cam = this.renderer.camera;
    const [x, y, z] = this.player.eye;
    cam.position.set(x, y, z);
    cam.rotation.order = "YXZ";
    cam.rotation.set(this.player.pitch, this.player.yaw, 0);
  }

  private trackPerf(dt: number) {
    const w = this.fpsWindow;
    w.frames++;
    w.time += dt;
    w.maxMs = Math.max(w.maxMs, dt * 1000);
    if (w.time >= 1) {
      this.perfStats = { fps: w.frames / w.time, avgMs: (w.time / w.frames) * 1000, maxMs: w.maxMs };
      // Adaptive render distance: drop a ring when under 50 fps, and add one
      // back after 5 good seconds.
      const loading = this.world.stats.pending > 0;
      if (this.autoRenderDistance && !this.paused && !this.bench) {
        const rd = this.world.renderDistance;
        if (this.perfStats.fps < 50 && rd > 3 && !loading) {
          this.setRenderDistance(rd - 1);
          w.good = 0;
        } else if (this.perfStats.fps > 58) {
          if (++w.good >= 5 && rd < this.maxRenderDistance) {
            this.setRenderDistance(rd + 1);
            w.good = 0;
          }
        } else w.good = 0;
      }
      w.frames = 0;
      w.time = 0;
      w.maxMs = 0;
    }
    if (!this.hud.perfVisible) return this.hud.setPerf([]);
    const s = this.world.stats;
    const info = this.renderer.info;
    const b = this.player.box;
    const col = this.gen.column(Math.floor(b.x), Math.floor(b.z));
    const hrs = (this.time * 24 + 6) % 24;
    this.hud.setPerf([
      `${this.perfStats.fps.toFixed(0)} fps  avg ${this.perfStats.avgMs.toFixed(1)} ms  worst ${this.perfStats.maxMs.toFixed(1)} ms`,
      `draw calls ${info.calls}  triangles ${(info.triangles / 1000).toFixed(0)}k`,
      `chunks ${s.loaded} loaded / ${s.meshed} meshed  queue ${s.pending}  workers ${this.world.pool.size} (${s.busy} busy)`,
      `generate ${this.world.pool.stats.genMs.toFixed(1)} ms  mesh ${this.world.pool.stats.meshMs.toFixed(1)} ms per chunk`,
      `render distance ${this.world.renderDistance}${this.autoRenderDistance ? " (auto)" : ""}`,
      `xyz ${b.x.toFixed(1)} ${b.y.toFixed(1)} ${b.z.toFixed(1)}  biome ${col.biome}`,
      `time ${String(Math.floor(hrs)).padStart(2, "0")}:${String(Math.floor((hrs % 1) * 60)).padStart(2, "0")}`,
    ]);
  }

  /** Benchmark: fly in a straight line for 30 s while new terrain streams in, and record frame times. */
  private runBench(dt: number) {
    const bn = this.bench!;
    bn.t += dt;
    bn.frames.push(dt);
    this.player.box.x += 12 * dt;
    this.player.yaw = -Math.PI / 2;
    this.player.pitch = -0.25;
    this.hud.perfVisible = true;
    if (bn.t >= 30) {
      const ms = bn.frames.map((f) => f * 1000).sort((a, b) => a - b);
      const avg = ms.reduce((a, b) => a + b, 0) / ms.length;
      const p99 = ms[Math.floor(ms.length * 0.99)];
      const result = `Benchmark: ${(1000 / avg).toFixed(1)} fps average, 1% low ${(1000 / p99).toFixed(1)} fps, ${ms.length} frames, render distance ${this.world.renderDistance}`;
      this.bench = undefined;
      this.paused = true;
      this.opts.onBenchDone?.(result);
    }
  }

  dispose() {
    this.running = false;
    this.world.dispose();
    this.renderer.clearChunks();
    this.renderer.renderer.dispose();
  }
}
