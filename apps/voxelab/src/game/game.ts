import { AIR, LIQUID, MATERIALS, SOLID, kelvinToC, matId } from "../chem/materials";
import { G } from "../chem/gases";
import { REACTION_BY_ID } from "../chem/reactions";
import { Simulation, type SimWorld } from "../sim/sim";
import { Journal } from "./journal";
import { overlapsCube, type SolidQuery } from "../engine/physics/collide";
import { raycast, type RayHit } from "../engine/physics/raycast";
import { Renderer } from "../engine/render/renderer";
import { BITS, BITS3, SEA_LEVEL, bidx } from "../engine/world/constants";
import { WorldGen } from "../engine/world/worldgen";
import { World, dominant } from "../engine/world/world";
import { Hud } from "../ui/hud";
import { Input } from "./input";
import {
  Inventory, bitsMassKg, extractPiece, formatKg, itemName, makePiece, pieceSize, workRate, workTime,
  type Item, type ToolInfo,
} from "./items";
import { Player } from "./player";
import { writeSave, type SaveData } from "./save";

const REACH = 5;
/** A full day/night cycle lasts 20 real minutes. */
const DAY_SECONDS = 20 * 60;
const BRUSHES = [1, 2, 4, 8, 16];
const MAX_HEALTH = 100;
/** Breath-hold time for a healthy adult who isn't trained for it. */
const MAX_BREATH = 45;
/** The simulation runs at a fixed 20 steps per second. */
const SIM_DT = 0.05;
const SIM_SPEEDS = [1, 10, 100, 1000];
/** Rubbing a stick into dry wood takes a while. */
const DRILL_SECONDS = 15;

export const DEFAULT_HOTBAR = ["granite", "sand", "oak_log", "limestone", "water", "charcoal", "hematite", "ice", "thermite"].map(matId);

export type Mode = "creative" | "survival";

export interface GameOptions {
  seed: number;
  seedText: string;
  mode: Mode;
  save?: SaveData;
  renderDistance: number;
  autoRenderDistance: boolean;
  bench?: boolean;
  onPauseChange: (paused: boolean) => void;
  onDeath: (cause: string) => void;
  onBenchDone?: (result: string) => void;
}

export class Game {
  readonly renderer: Renderer;
  readonly world: World;
  readonly player = new Player();
  readonly input: Input;
  readonly hud = new Hud();
  readonly inventory = new Inventory();
  readonly sim: Simulation;
  readonly journal = new Journal();
  simSpeed = 1;
  private simAcc = 0;
  private simWriting = false;
  private drill = { key: "", t: 0 };
  private probe: RayHit | null = null;
  private colTemp = new Map<number, number>();
  private airInfoTimer = 0;
  private gen: WorldGen;
  mode: Mode;
  selected = 0;
  brush = 16;
  health = MAX_HEALTH;
  breath = MAX_BREATH;
  dead = false;
  time = 0.3;
  paused = true;
  private spawn: [number, number, number] = [0, 100, 0];
  private spawned = false;
  private sinceDamage = 0;
  private target: RayHit | null = null;
  private work = { key: "", progress: 0, seconds: 0, removed: new Map<number, number>(), reason: "" as string | undefined };
  private breakCooldown = 0;
  private lastFrame = performance.now();
  private running = true;
  private saveTimer = 0;
  private walkPhase = 0;
  private lastToast = "";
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
    this.sim = new Simulation(this.simWorld());
    this.maxRenderDistance = opts.renderDistance;
    this.autoRenderDistance = opts.autoRenderDistance;
    this.setRenderDistance(opts.renderDistance);
    this.mode = opts.mode;

    const s = opts.save;
    const sp = this.findSpawn();
    this.spawn = [sp[0] + 0.5, sp[1], sp[2] + 0.5];
    if (s) {
      this.world.loadEdits(s.edits);
      Object.assign(this.player.box, { x: s.player.x, y: s.player.y, z: s.player.z });
      this.player.yaw = s.player.yaw;
      this.player.pitch = s.player.pitch;
      this.player.flying = s.player.flying;
      this.time = s.time;
      this.mode = s.mode;
      this.health = s.health ?? MAX_HEALTH;
      this.brush = s.brush ?? (this.mode === "creative" ? 16 : 2);
      if (s.sim) this.sim.load(s.sim);
      this.journal.load(s.journal);
      this.simSpeed = s.simSpeed ?? 1;
      if (s.inventory) this.inventory.slots = s.inventory;
      else if (s.hotbar) s.hotbar.forEach((id, i) => (this.inventory.slots[i] = { kind: "material", id, kg: 1000 }));
      this.spawned = true;
    } else {
      Object.assign(this.player.box, { x: this.spawn[0], y: this.spawn[1], z: this.spawn[2] });
      this.brush = this.mode === "creative" ? 16 : 2;
      if (this.mode === "creative") this.fillCreativeHotbar();
    }
    if (opts.bench) {
      this.mode = "creative";
      this.player.flying = true;
      this.player.box.y = 120;
      this.time = 0.25;
      this.spawned = true;
      this.bench = { t: 0, frames: [], started: false };
    }
    // Player edits wake the simulation around them. (The simulation's own writes don't need to.)
    this.world.onChange = (x, y, z) => {
      if (!this.simWriting) this.sim.wake(x, y, z);
    };
    this.refreshHud();

    document.addEventListener("pointerlockchange", () => {
      if (!this.input.locked && !this.paused) this.setPaused(true);
    });
    window.addEventListener("pagehide", () => void this.save());
    requestAnimationFrame(this.frame);
  }

  /** What the simulation sees of the world. */
  private simWorld(): SimWorld {
    const lava = matId("lava");
    return {
      id: (x, y, z) => {
        const b = this.world.getBlock(x, y, z);
        return typeof b === "number" ? b : dominant(b);
      },
      isSplit: (x, y, z) => typeof this.world.getBlock(x, y, z) !== "number",
      bits: (x, y, z) => {
        const b = this.world.getBlock(x, y, z);
        return typeof b === "number" ? null : b;
      },
      level: (x, y, z) => this.world.getLevel(x, y, z),
      set: (x, y, z, id, level = 1) => void this.world.simSet(x, y, z, id, level),
      setBits: (x, y, z, bits) => void this.world.simSetBits(x, y, z, bits),
      ambientT: (x, _y, z, id) => (id === lava ? 1473 : this.ambientT(x, z)),
      seaLevel: SEA_LEVEL,
    };
  }

  /** Local climate: about 12 °C on average, colder in tundra and on mountains, warmer in deserts. */
  private ambientT(x: number, z: number): number {
    const k = (x + 32768) * 65536 + (z + 32768);
    let t = this.colTemp.get(k);
    if (t === undefined) {
      if (this.colTemp.size > 50000) this.colTemp.clear();
      t = Math.max(250, Math.min(310, 285 + 25 * this.gen.column(x, z).temp));
      this.colTemp.set(k, t);
    }
    return t;
  }

  private fillCreativeHotbar() {
    DEFAULT_HOTBAR.forEach((id, i) => {
      if (!this.inventory.slots[i]) this.inventory.slots[i] = { kind: "material", id, kg: 1000 };
    });
  }

  /** Searches outward in a spiral from the origin for dry, gentle land. */
  private findSpawn(): [number, number, number] {
    for (let r = 0; r < 4000; r += 16) {
      const steps = Math.max(1, Math.floor((r * Math.PI * 2) / 16));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
        const c = this.gen.column(x, z);
        if (c.height > SEA_LEVEL + 2 && (c.biome === "forest" || c.biome === "plains")) return [x, c.height + 1, z];
      }
    }
    return [0, 100, 0];
  }

  get heldItem(): Item | null {
    return this.inventory.slots[this.selected];
  }

  get heldTool(): ToolInfo | null {
    const it = this.heldItem;
    return it?.kind === "piece" ? it.tool : null;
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

  setMode(m: Mode) {
    this.mode = m;
    if (m === "creative") {
      this.fillCreativeHotbar();
      this.health = MAX_HEALTH;
    } else this.player.flying = false;
    this.brush = m === "creative" ? 16 : Math.min(this.brush, 4);
    if (m === "survival") this.simSpeed = 1;
    this.refreshHud();
  }

  refreshHud() {
    this.hud.renderHotbar(this.inventory.slots.slice(0, 9), this.selected, this.mode);
    this.hud.setMode(this.mode, this.brush, this.simSpeed);
    const it = this.heldItem;
    if (!it) this.renderer.setHeld("hand", null, 1, [0, 0, 0]);
    else if (it.kind === "material") {
      this.renderer.setHeld(`m${it.id}`, new Uint16Array(BITS3).fill(it.id), 0.11, [0, 0, 0]);
    } else {
      const [sx, sy, sz] = pieceSize(it.bits);
      // Centre the piece on the hand. Pieces sit at the grid origin, and the mesh spans -0.5..0.5.
      const c: [number, number, number] = [0.5 - sx / 32, 0.5 - sy / 32, 0.5 - sz / 32];
      this.renderer.setHeld(`p${it.count}:${it.tool.name}:${this.selected}`, it.bits, 1, c);
    }
  }

  private toast(msg: string) {
    // Don't repeat the same message every frame while the button is held.
    if (msg === this.lastToast) return;
    this.lastToast = msg;
    this.hud.toast(msg, 3200);
    setTimeout(() => {
      if (this.lastToast === msg) this.lastToast = "";
    }, 3200);
  }

  async save() {
    if (this.opts.bench || !this.spawned || this.dead) return;
    const b = this.player.box;
    await writeSave({
      version: 3,
      seed: this.opts.seed,
      seedText: this.opts.seedText,
      player: { x: b.x, y: b.y, z: b.z, yaw: this.player.yaw, pitch: this.player.pitch, flying: this.player.flying },
      time: this.time,
      mode: this.mode,
      inventory: this.inventory.slots,
      health: this.health,
      brush: this.brush,
      edits: this.world.serializeEdits(),
      sim: this.sim.serialize(),
      journal: this.journal.serialize(),
      simSpeed: this.simSpeed,
      savedAt: Date.now(),
    });
  }

  private frame = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const rawDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const dt = Math.min(rawDt, 0.05);

    const b = this.player.box;
    this.world.update(b.x, b.z, dt);
    const ready = this.world.isAreaReady(b.x, b.z, 1);

    if (!this.spawned && ready) {
      // Drop the player onto the real surface.
      // Skip down through air and tree canopies, so nobody spawns on top of a
      // tree, and look nearby for a spot with headroom (not under low leaves).
      const skip = new Set([AIR, matId("oak_leaves"), matId("spruce_leaves"), matId("oak_log"), matId("spruce_log")]);
      const x0 = Math.floor(b.x), z0 = Math.floor(b.z);
      let best: [number, number, number] | null = null;
      for (let r = 0; r <= 6 && !best; r++)
        for (let dx = -r; dx <= r && !best; dx++)
          for (let dz = -r; dz <= r && !best; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const x = x0 + dx, z = z0 + dz;
            let y = 190;
            while (y > 1 && skip.has(this.world.getVoxel(x, y, z))) y--;
            if (LIQUID[this.world.getVoxel(x, y, z)]) continue;
            if (this.world.getVoxel(x, y + 1, z) === AIR && this.world.getVoxel(x, y + 2, z) === AIR) best = [x, y, z];
          }
      if (best) {
        b.x = best[0] + 0.5;
        b.z = best[2] + 0.5;
        b.y = best[1] + 1;
      } else {
        let y = 190;
        while (y > 1 && skip.has(this.world.getVoxel(x0, y, z0))) y--;
        b.y = y + 1;
      }
      this.spawned = true;
    }
    document.getElementById("loading")!.hidden = ready;

    if (!this.paused && ready && !this.dead) this.tick(dt, now / 1000);
    else if (this.bench && ready && !this.bench.started) {
      this.bench.started = true;
      this.paused = false;
    }

    if (!this.paused) this.time = (this.time + dt / DAY_SECONDS) % 1;
    const moving = Math.hypot(this.player.vel[0], this.player.vel[2]);
    if (this.player.onGround) this.walkPhase += moving * dt * 2.2;
    if (!this.paused) this.updateEffects(dt);
    this.updateCamera();
    this.renderer.setTimeOfDay(this.time, this.player.headInWater);
    this.renderer.render(dt, this.walkPhase);
    this.trackPerf(rawDt);
    this.input.endFrame();
  };

  private solidQuery: SolidQuery = (x, y, z) => {
    const b = this.world.getBlock(x, y, z);
    if (b === -1) return true; // unloaded chunks are solid, so the player can't fall through
    if (typeof b === "number") return SOLID[b] === 1;
    return b;
  };

  private bit = (x: number, y: number, z: number) => this.world.getBit(x, y, z);

  private tick(dt: number, nowS: number) {
    const inp = this.input;
    const survival = this.mode === "survival";
    if (this.bench) this.runBench(dt);
    else {
      this.player.speedFactor = survival ? this.inventory.speedFactor : 1;
      this.player.update(dt, inp, this.bit, this.solidQuery, !survival, nowS);
    }
    this.stepSim(dt);
    if (survival) this.survivalTick(dt);
    else this.player.landingSpeed = 0;
    if (this.dead) return;

    for (let i = 0; i < 9; i++) if (inp.pressed.has(`Digit${i + 1}`)) this.select(i);
    if (inp.wheel) this.select((this.selected + inp.wheel + 9) % 9);
    if (inp.pressed.has("BracketLeft") || inp.pressed.has("BracketRight")) {
      const i = BRUSHES.indexOf(this.brush) + (inp.pressed.has("BracketRight") ? 1 : -1);
      this.brush = BRUSHES[Math.max(0, Math.min(BRUSHES.length - 1, i))];
      this.hud.setMode(this.mode, this.brush, this.simSpeed);
      this.toast(`Cube size ${this.brush} bit${this.brush > 1 ? "s" : ""} (${(this.brush * 6.25).toFixed(this.brush === 1 ? 2 : 1)} cm)`);
    }
    if (inp.pressed.has("F3")) this.hud.perfVisible = !this.hud.perfVisible;
    if (inp.pressed.has("KeyQ") && this.heldItem) {
      this.toast(`Dropped ${itemName(this.heldItem)}`);
      this.inventory.slots[this.selected] = null;
      this.refreshHud();
    }
    if (inp.pressed.has("KeyT") && !survival) {
      this.simSpeed = SIM_SPEEDS[(SIM_SPEEDS.indexOf(this.simSpeed) + 1) % SIM_SPEEDS.length];
      this.hud.setMode(this.mode, this.brush, this.simSpeed);
      this.toast(this.simSpeed === 1 ? "Heat and chemistry run in real time" : `Heat and chemistry run ${this.simSpeed}× faster than real time`);
    }
    if (inp.pressed.has("KeyJ")) {
      this.input.unlock();
      this.paused = true;
      this.hud.openJournal(this.journal.serialize());
      return;
    }
    if (inp.pressed.has("KeyE")) {
      this.input.unlock();
      this.paused = true;
      if (survival) this.hud.openInventory(this.inventory, this.selected, (i) => this.swapIntoHotbar(i));
      else document.getElementById("picker")!.hidden = false;
      return;
    }
    this.interact(dt);

    this.saveTimer += dt;
    if (this.saveTimer > 15) {
      this.saveTimer = 0;
      void this.save();
    }
  }

  /** Health, breath, fall damage, burns. */
  private survivalTick(dt: number) {
    const p = this.player;
    this.sinceDamage += dt;
    // A landing faster than about 7 m/s (a fall of ~2.5 m) starts to hurt.
    if (p.landingSpeed > 7) {
      const fell = (p.landingSpeed * p.landingSpeed) / (2 * 9.81);
      this.damage((p.landingSpeed - 7) * 12, `fell ${fell.toFixed(1)} m`);
    }
    p.landingSpeed = 0;

    const eye = p.eye;
    const headMat = this.world.getBit(Math.floor(eye[0] * 16), Math.floor(eye[1] * 16), Math.floor(eye[2] * 16));
    const feetMat = this.world.getBit(Math.floor(p.box.x * 16), Math.floor((p.box.y + 0.2) * 16), Math.floor(p.box.z * 16));
    const lava = matId("lava");
    if (headMat === lava || feetMat === lava) this.damage(40 * dt, "burned in lava (about 1,200 °C)");
    if (p.headInWater) {
      this.breath = Math.max(0, this.breath - dt);
      if (this.breath === 0) this.damage(10 * dt, "drowned");
    } else this.breath = Math.min(MAX_BREATH, this.breath + dt * 6);
    // A leaf canopy is mostly air: you can breathe in it.
    if (headMat > 0 && SOLID[headMat] && MATERIALS[headMat].density > 100) this.damage(8 * dt, `suffocated inside ${MATERIALS[headMat].name.toLowerCase()}`);
    this.airHazards(dt);
    if (this.sinceDamage > 6) this.health = Math.min(MAX_HEALTH, this.health + dt * 0.5);
    this.hud.setVitals(this.health / MAX_HEALTH, this.breath / MAX_BREATH, p.headInWater || this.breath < MAX_BREATH, this.inventory.totalKg);
  }

  /**
   * The air you breathe and the heat around you. Thresholds follow
   * occupational-safety figures, sped up so they matter within a game:
   * below about 16 % O₂ judgement fails and below 10 % you pass out; CO
   * binds haemoglobin 200× more tightly than O₂; CO₂ above 5 % is toxic;
   * and air above about 60 °C scalds the airway.
   */
  private airHazards(dt: number) {
    const p = this.player;
    const [ex, ey, ez] = p.eye.map(Math.floor);
    const f = this.sim.gasFractions(ex, ey, ez);
    const airT = this.sim.T(ex, ey, ez);
    const o2 = f[G.O2], co = f[G.CO] * 1e6, co2 = f[G.CO2];
    if (!p.headInWater) {
      if (o2 < 0.1) {
        this.breath = Math.max(0, this.breath - 2 * dt);
        if (this.breath === 0) this.damage(10 * dt, `suffocated: the air had only ${(o2 * 100).toFixed(1)} % oxygen`);
      } else if (o2 < 0.16) this.damage((0.16 - o2) * 25 * dt, `suffocated in thin air (${(o2 * 100).toFixed(1)} % oxygen)`);
    }
    if (co > 800) this.damage(((co - 800) / 1000) * 0.15 * dt, `died of carbon monoxide poisoning (${co.toFixed(0)} ppm)`);
    if (co2 > 0.05) this.damage((co2 - 0.05) * 40 * dt, `died of carbon dioxide poisoning (${(co2 * 100).toFixed(1)} % CO₂)`);
    // Metal and halogen vapours are poisonous to breathe (mercury, zinc fume, bromine…).
    const vap = this.sim.get(ex, ey, ez)?.vapour;
    if (vap?.size) {
      let g = 0;
      let worst = "";
      for (const [id, kg] of vap) {
        g += kg * 1000;
        worst = MATERIALS[id].name.toLowerCase().replace(/^(molten|liquid) /, "");
      }
      if (g > 1) this.damage(Math.min(20, g * 0.05) * dt, `breathed ${worst} vapour`);
    }
    if (airT > 333) this.damage(((airT - 333) / 20) * dt, `burned by ${kelvinToC(airT)} air`);
    // Standing on something hot (lava is handled separately).
    const fx = Math.floor(p.box.x), fy = Math.floor(p.box.y - 0.05), fz = Math.floor(p.box.z);
    const under = this.world.getVoxel(fx, fy, fz);
    if (under !== matId("lava")) {
      const T = this.sim.get(fx, fy, fz)?.T ?? 0;
      if (T > 330) this.damage(((T - 330) / 40) * dt, `burned standing on ${kelvinToC(T)} ${MATERIALS[under].name.toLowerCase()}`);
    }
  }

  /** Advances the simulation at a fixed rate and turns its events into journal discoveries. */
  private stepSim(dt: number) {
    this.sim.speed = this.mode === "creative" ? this.simSpeed : 1;
    this.simAcc += dt;
    let steps = 0;
    while (this.simAcc >= SIM_DT && steps < 3) {
      this.simWriting = true;
      try {
        this.sim.tick(SIM_DT);
      } finally {
        this.simWriting = false;
      }
      this.simAcc -= SIM_DT;
      steps++;
    }
    if (steps === 3) this.simAcc = 0; // fell behind; drop time rather than spiral
    const b = this.player.box;
    for (const e of this.sim.events) {
      // Only things that happen near you count as your discoveries.
      if (Math.abs(e.x - b.x) > 40 || Math.abs(e.y - b.y) > 40 || Math.abs(e.z - b.z) > 40) continue;
      const entry = this.journal.record(e);
      if (entry) this.hud.discovery(entry.title, this.journal.entries.size);
    }
    this.sim.events = [];

    this.airInfoTimer -= dt;
    if (this.airInfoTimer <= 0) {
      this.airInfoTimer = 0.25;
      const [ex, ey, ez] = this.player.eye.map(Math.floor);
      const f = this.sim.gasFractions(ex, ey, ez);
      const vap = this.sim.get(ex, ey, ez)?.vapour;
      const fumes = vap?.size
        ? [...vap].filter(([, kg]) => kg > 0.001).map(([id, kg]) => `${MATERIALS[id].name.replace(/^(Molten|Liquid) /, "")} vapour ${(kg * 1000).toFixed(0)} g/m³`)
        : [];
      this.hud.setAirInfo(this.sim.T(ex, ey, ez), f[G.O2], f[G.CO2], f[G.CO], f[G.H2], fumes);
    }
  }

  /** Glow over hot blocks, flames, smoke and steam near the player. */
  private updateEffects(dt: number) {
    const b = this.player.box;
    const hot: [number, number, number, number, boolean, number][] = [];
    for (const c of this.sim.hotCells()) {
      if (Math.abs(c.x - b.x) > 64 || Math.abs(c.z - b.z) > 64 || Math.abs(c.y - b.y) > 64) continue;
      hot.push([c.x, c.y, c.z, c.T, c.burning, LIQUID[c.mat] ? this.world.getLevel(c.x, c.y, c.z) : 1]);
    }
    this.renderer.effects.update(dt, hot, this.sim.boiling);
  }

  private damage(amount: number, cause: string) {
    if (this.mode !== "survival" || this.dead) return;
    this.health -= amount;
    this.sinceDamage = 0;
    if (amount >= 3) this.hud.flashDamage();
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.input.unlock();
      this.opts.onDeath(cause);
    }
  }

  respawn() {
    this.dead = false;
    this.health = MAX_HEALTH;
    this.breath = MAX_BREATH;
    this.inventory.slots.fill(null);
    Object.assign(this.player.box, { x: this.spawn[0], y: this.spawn[1] + 1, z: this.spawn[2] });
    this.player.vel = [0, 0, 0];
    this.spawned = false;
    this.refreshHud();
    this.setPaused(false);
  }

  select(i: number) {
    this.selected = i;
    this.refreshHud();
  }

  /** Creative picker: put a material in the selected slot. */
  pickMaterial(id: number) {
    this.inventory.slots[this.selected] = { kind: "material", id, kg: 1000 };
    this.refreshHud();
  }

  swapIntoHotbar(i: number) {
    const s = this.inventory.slots;
    [s[i], s[this.selected]] = [s[this.selected], s[i]];
    this.refreshHud();
  }

  /** Snaps a bit coordinate down to the cube grid. */
  private snap(v: number, size: number) {
    return v - (((v % size) + size) % size);
  }

  private scanCube(x0: number, y0: number, z0: number, size: number): Map<number, number> {
    const counts = new Map<number, number>();
    for (let y = y0; y < y0 + size; y++)
      for (let z = z0; z < z0 + size; z++)
        for (let x = x0; x < x0 + size; x++) {
          const id = this.world.getBit(x, y, z);
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
    return counts;
  }

  private interact(dt: number) {
    const p = this.player;
    const eye = p.eye;
    const o: [number, number, number] = [eye[0] * BITS, eye[1] * BITS, eye[2] * BITS];
    this.target = raycast(this.bit, o, p.look, REACH * BITS, (id) => id !== AIR && !LIQUID[id]);
    this.probe = raycast(this.bit, o, p.look, REACH * BITS, (id) => id !== AIR);
    const t = this.target;
    this.devices(dt);
    const inp = this.input;
    const survival = this.mode === "survival";
    const held = this.heldItem;
    const tool = this.heldTool;

    if (!t || t.id < 0) {
      this.renderer.highlight.visible = false;
      this.hud.showInspector(null);
      this.renderer.showBreakProgress(0, 0, 0, 1, 0);
      this.work.key = "";
      return;
    }
    const size = this.brush;
    const cx = this.snap(t.x, size), cy = this.snap(t.y, size), cz = this.snap(t.z, size);
    this.renderer.setHighlight(cx / BITS, cy / BITS, cz / BITS, size / BITS);
    const mat = MATERIALS[t.id];
    const wr = workRate(survival ? tool : null, mat);
    const pr = this.probe && this.probe.id > 0 ? this.probe : t;
    const sameAsTarget = pr.x === t.x && pr.y === t.y && pr.z === t.z;
    const pm = MATERIALS[pr.id];
    this.hud.showInspector(
      pm,
      [pr.x >> 4, pr.y >> 4, pr.z >> 4],
      survival && sameAsTarget ? { tool: tool?.name ?? "Bare hands", ok: wr.ok, reason: wr.reason } : null,
      this.simRows(pr.x >> 4, pr.y >> 4, pr.z >> 4),
    );

    // Break / carve
    if (inp.mouseDown[0]) {
      if (!survival) {
        this.breakCooldown -= dt;
        if (inp.mousePressed[0] || this.breakCooldown <= 0) {
          this.world.fillCube(t.x, t.y, t.z, size, AIR);
          this.renderer.swingHand();
          this.breakCooldown = 0.18;
        }
      } else {
        const key = `${cx},${cy},${cz},${size},${this.selected}`;
        if (key !== this.work.key) {
          const removed = this.scanCube(cx, cy, cz, size);
          removed.delete(AIR);
          for (const id of [...removed.keys()]) if (LIQUID[id]) removed.delete(id);
          const wt = workTime(tool, removed);
          this.work = { key, progress: 0, seconds: wt.seconds, removed, reason: wt.reason };
        }
        const w = this.work;
        let kg = 0;
        for (const [id, n] of w.removed) kg += bitsMassKg(id, n);
        if (!isFinite(w.seconds)) this.toast(w.reason ?? "Too hard to break.");
        else if (!this.inventory.canCarry(kg)) {
          this.toast(`That cube weighs ${formatKg(kg)}: more than you can carry. Use a smaller cube size ([ key).`);
        } else {
          w.progress += dt / w.seconds;
          if (Math.floor(w.progress * 4) !== Math.floor((w.progress - dt / w.seconds) * 4)) this.renderer.swingHand();
          if (w.progress >= 1) {
            const got = this.world.fillCube(t.x, t.y, t.z, size, AIR, (old) => !LIQUID[old]);
            if (got) for (const [id, n] of got) if (id !== AIR) this.inventory.addMaterial(id, bitsMassKg(id, n));
            this.work.key = "";
            this.refreshHud();
          }
        }
        this.renderer.showBreakProgress(cx / BITS, cy / BITS, cz / BITS, size / BITS, Math.min(1, this.work.progress));
      }
    } else {
      this.work.key = "";
      this.breakCooldown = 0;
      this.renderer.showBreakProgress(0, 0, 0, 1, 0);
    }

    // Survival fire drill: spin a stick against dry wood or leaves.
    const drilling =
      survival && held?.kind === "piece" && held.tool.type === "stick" && this.sim.flammable(t.id) && !this.sim.get(t.x >> 4, t.y >> 4, t.z >> 4)?.burning;
    if (drilling && inp.mouseDown[2]) {
      const key = `${t.x >> 4},${t.y >> 4},${t.z >> 4}`;
      if (key !== this.drill.key) this.drill = { key, t: 0 };
      this.drill.t += dt;
      if (Math.floor(this.drill.t * 3) !== Math.floor((this.drill.t - dt) * 3)) this.renderer.swingHand();
      this.toast(`Spinning the stick to make an ember… ${Math.min(100, Math.round((this.drill.t / DRILL_SECONDS) * 100))} %`);
      if (!inp.mouseDown[0]) this.renderer.showBreakProgress(t.x >> 4, t.y >> 4, t.z >> 4, 1, Math.min(1, this.drill.t / DRILL_SECONDS));
      if (this.drill.t >= DRILL_SECONDS) {
        this.drill = { key: "", t: 0 };
        if (this.sim.ignite(t.x >> 4, t.y >> 4, t.z >> 4)) this.toast(`The ember caught. The ${mat.name.toLowerCase()} is on fire!`);
        else this.toast("It won't catch here: drill into a whole (uncarved) block with fresh air around it.");
      }
    } else if (this.drill.key) this.drill = { key: "", t: 0 };

    // Place
    if (inp.mousePressed[2] && held && !drilling) {
      if (held.kind === "material") this.placeMaterial(t, held);
      else this.placePiece(t, held);
    }
    // Pick up a loose piece
    if (inp.pressed.has("KeyF")) this.pickUp(t);
    // Creative: copy the material you're looking at
    if (inp.mousePressed[1] && !survival) this.pickMaterial(t.id);
  }

  /** The simulation's view of a block, for the inspector. */
  private simRows(x: number, y: number, z: number): [string, string][] {
    const rows: [string, string][] = [];
    const c = this.sim.get(x, y, z);
    rows.push(["Temperature", kelvinToC(this.sim.T(x, y, z))]);
    const lvl = this.world.getLevel(x, y, z);
    if (lvl < 0.999) rows.push(["Fill", `${Math.round(lvl * 100)} %`]);
    if (c?.burning) rows.push(["Burning", `${c.fuel.toFixed(c.fuel < 10 ? 2 : 0)} kg of fuel left`]);
    if (c?.rxn && c.progress > 0) {
      const r = REACTION_BY_ID.get(c.rxn);
      if (r) rows.push(["Reacting", `${r.name}: ${Math.round(c.progress * 100)} %<br><small>${r.equation}</small>`]);
    }
    return rows;
  }

  /** Creative tools: R lights a fire, hold G to heat (blowtorch), hold V to cool (liquid nitrogen). */
  private devices(dt: number) {
    if (this.mode !== "creative") return;
    const inp = this.input;
    const pr = this.probe;
    const heat = inp.keys.has("KeyG"), cool = inp.keys.has("KeyV"), light = inp.pressed.has("KeyR");
    if (!heat && !cool && !light) return;
    if (!pr || pr.id <= 0) return;
    const x = pr.x >> 4, y = pr.y >> 4, z = pr.z >> 4;
    const name = MATERIALS[pr.id].name.toLowerCase();
    if (light) {
      if (!this.sim.flammable(pr.id)) this.toast(`${MATERIALS[pr.id].name} doesn't burn. Try wood, leaves, coal, charcoal or sulfur, or heat it with G.`);
      else if (!this.sim.ignite(x, y, z)) this.toast(`There isn't enough oxygen around the ${name} for it to burn.`);
      else this.toast(`Lit the ${name}.`);
    }
    if (heat || cool) {
      const c = this.sim.shiftT(x, y, z, (heat ? 400 : -400) * dt);
      if (c) this.toast(`${heat ? "Blowtorch" : "Liquid nitrogen"}: ${name} at ${kelvinToC(c.T)}`);
    }
  }

  private placeMaterial(t: RayHit, held: Extract<Item, { kind: "material" }>) {
    const survival = this.mode === "survival";
    const px = t.x + t.nx, py = t.y + t.ny, pz = t.z + t.nz;
    if (LIQUID[held.id]) {
      if (survival) return this.toast("You need a container to carry liquids.");
      const X = px >> 4, Y = py >> 4, Z = pz >> 4;
      if (this.world.getBlock(X, Y, Z) === AIR) this.world.setVoxel(X, Y, Z, held.id);
      return;
    }
    const size = this.brush;
    const ox = this.snap(px, size), oy = this.snap(py, size), oz = this.snap(pz, size);
    if (overlapsCube(this.player.box, ox / BITS, oy / BITS, oz / BITS, size / BITS)) return;
    const free = (old: number) => old === AIR || LIQUID[old] === 1;
    if (survival) {
      let n = 0;
      for (const [id, c] of this.scanCube(ox, oy, oz, size)) if (free(id)) n += c;
      const need = bitsMassKg(held.id, n);
      if (need > held.kg + 1e-9) return this.toast(`Need ${formatKg(need)} of ${MATERIALS[held.id].name.toLowerCase()}; you have ${formatKg(held.kg)}.`);
    }
    const changed = this.world.fillCube(px, py, pz, size, held.id, free);
    if (!changed) return;
    this.renderer.swingHand();
    if (survival) {
      let n = 0;
      for (const c of changed.values()) n += c;
      this.inventory.takeMaterial(this.selected, bitsMassKg(held.id, n));
      this.refreshHud();
    }
  }

  /** Sets a carried piece back into the world, inside the block next to the face you're looking at. */
  private placePiece(t: RayHit, held: Extract<Item, { kind: "piece" }>) {
    const px = t.x + t.nx, py = t.y + t.ny, pz = t.z + t.nz;
    const X = px >> 4, Y = py >> 4, Z = pz >> 4;
    const cur = this.world.getBlock(X, Y, Z);
    if (cur === -1 || (typeof cur === "number" && cur !== AIR && !LIQUID[cur])) return;
    const [sx, sy, sz] = pieceSize(held.bits);
    const clamp = (v: number, s: number) => Math.max(0, Math.min(BITS - s, v));
    // Centre the piece on the aimed bit; when placing on top of something, rest it on the surface.
    const ox = clamp((px & 15) - (sx >> 1), sx);
    const oy = t.ny === 1 ? clamp(py & 15, sy) : clamp((py & 15) - (sy >> 1), sy);
    const oz = clamp((pz & 15) - (sz >> 1), sz);
    const grid = typeof cur === "number" ? new Uint16Array(BITS3) : cur.slice();
    for (let i = 0; i < BITS3; i++) {
      if (!held.bits[i]) continue;
      const j = bidx((i & 15) + ox, (i >> 8) + oy, ((i >> 4) & 15) + oz);
      if (grid[j] !== AIR && !LIQUID[grid[j]]) return this.toast("No room there.");
      grid[j] = held.bits[i];
    }
    if (overlapsCube(this.player.box, X + ox / BITS, Y + oy / BITS, Z + oz / BITS, Math.max(sx, sy, sz) / BITS)) return;
    this.world.setBits(X, Y, Z, grid);
    this.renderer.swingHand();
    if (this.mode === "survival") this.inventory.slots[this.selected] = null;
    this.refreshHud();
  }

  private pickUp(t: RayHit) {
    const X = t.x >> 4, Y = t.y >> 4, Z = t.z >> 4;
    const block = this.world.getBlock(X, Y, Z);
    if (typeof block === "number") {
      const m = MATERIALS[block];
      return this.toast(`That's a whole 1 m³ block of ${m.name.toLowerCase()} (${formatKg(m.density)}). Carve a smaller piece off it first.`);
    }
    const res = extractPiece(block, t.x & 15, t.y & 15, t.z & 15, (nx, ny, nz, id) =>
      this.world.getBit(X * BITS + nx, Y * BITS + ny, Z * BITS + nz) === id,
    );
    const m = MATERIALS[res.id];
    if (res.attached) return this.toast(`This piece is still joined to the rest of the ${m.name.toLowerCase()}. Carve all the way around it first.`);
    const item = makePiece(res.piece, res.id, res.count);
    if (!this.inventory.canCarry(item.kg)) return this.toast(`${itemName(item)} weighs ${formatKg(item.kg)}, which is too heavy to carry.`);
    const grid = block.slice();
    for (let i = 0; i < BITS3; i++) if (res.mask[i]) grid[i] = AIR;
    const slot = this.inventory.slots[this.selected] ? -1 : this.selected;
    if (!this.inventory.add(item, slot)) return this.toast("Your inventory is full.");
    this.world.setBits(X, Y, Z, grid);
    this.renderer.swingHand();
    this.toast(item.kind === "piece" && item.tool.type !== "chunk" ? `Picked up: ${item.tool.name} (${formatKg(item.kg)}). It works as a tool.` : `Picked up ${itemName(item)} (${formatKg(item.kg)})`);
    this.refreshHud();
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
      `split blocks ${s.split}  generate ${this.world.pool.stats.genMs.toFixed(1)} ms  mesh ${this.world.pool.stats.meshMs.toFixed(1)} ms per chunk`,
      `render distance ${this.world.renderDistance}${this.autoRenderDistance ? " (auto)" : ""}`,
      `sim ${this.sim.stats.cells} cells  ${this.sim.stats.burning} burning  ${this.sim.stats.ms.toFixed(1)} ms/step  physics queue ${this.sim.stats.mech}  speed ×${this.sim.speed}`,
      `xyz ${b.x.toFixed(2)} ${b.y.toFixed(2)} ${b.z.toFixed(2)}  biome ${col.biome}`,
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
