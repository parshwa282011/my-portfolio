import { createNoise2D, createNoise3D } from "simplex-noise";
import { matId } from "../../chem/materials";
import { BITS, BITS3, CS, CS3, SEA_LEVEL, WORLD_H, bidx, vidx } from "./constants";

const M = {
  air: 0,
  granite: matId("granite"),
  basalt: matId("basalt"),
  limestone: matId("limestone"),
  sandstone: matId("sandstone"),
  shale: matId("shale"),
  dirt: matId("dirt"),
  grass: matId("grass"),
  sand: matId("sand"),
  gravel: matId("gravel"),
  clay: matId("clay"),
  water: matId("water"),
  ice: matId("ice"),
  snow: matId("snow"),
  oakLog: matId("oak_log"),
  oakLeaves: matId("oak_leaves"),
  spruceLog: matId("spruce_log"),
  spruceLeaves: matId("spruce_leaves"),
  coal: matId("coal"),
  hematite: matId("hematite"),
  malachite: matId("malachite"),
  cassiterite: matId("cassiterite"),
  quartz: matId("quartz"),
  gold: matId("gold"),
  lava: matId("lava"),
  halite: matId("halite"),
  sulfur: matId("sulfur"),
  flint: matId("flint"),
};

export interface GenResult {
  data: Uint16Array;
  /** Blocks that start out split into bits (loose sticks and pebbles), by voxel index. */
  detail: Map<number, Uint16Array>;
}

export type Biome = "ocean" | "beach" | "plains" | "forest" | "desert" | "taiga" | "tundra" | "mountains";

export interface Column {
  height: number;
  biome: Biome;
  /** Top of the sedimentary layers; below it is granite, then basalt. */
  sedTop: number;
  temp: number;
  moist: number;
}

/** Deterministic PRNG (mulberry32). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash to [0, 1), used to place features such as trees. */
export function hash2(seed: number, x: number, z: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function seedFromString(s: string): number {
  const n = Number(s);
  if (s.trim() !== "" && Number.isFinite(n)) return n | 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h | 0;
}

export class WorldGen {
  readonly seed: number;
  private n2: ReturnType<typeof createNoise2D>[];
  private n3: ReturnType<typeof createNoise3D>[];

  constructor(seed: number) {
    this.seed = seed;
    const rnd = mulberry32(seed);
    this.n2 = Array.from({ length: 8 }, () => createNoise2D(rnd));
    this.n3 = Array.from({ length: 8 }, () => createNoise3D(rnd));
  }

  private fbm2(i: number, x: number, z: number, oct: number): number {
    let a = 1, f = 1, s = 0, norm = 0;
    for (let o = 0; o < oct; o++) {
      s += a * this.n2[i](x * f, z * f);
      norm += a;
      a *= 0.5;
      f *= 2;
    }
    return s / norm;
  }

  column(x: number, z: number): Column {
    const continental = this.fbm2(0, x / 700, z / 700, 4);
    const ridge = 1 - Math.abs(this.fbm2(1, x / 260, z / 260, 4));
    const mountainMask = Math.max(0, this.fbm2(2, x / 900, z / 900, 2) * 1.6 - 0.15);
    const detail = this.fbm2(3, x / 50, z / 50, 3);
    let height = SEA_LEVEL + 4 + continental * 26 + mountainMask * ridge * ridge * 75 + detail * 3;
    height = Math.max(6, Math.min(WORLD_H - 12, Math.floor(height)));

    // Higher ground is colder: the lapse rate is about 6.5 °C per km, exaggerated here so it shows.
    const temp = this.fbm2(4, x / 1100, z / 1100, 2) - Math.max(0, height - 90) / 70;
    const moist = this.fbm2(5, x / 900, z / 900, 2);

    let biome: Biome;
    if (height < SEA_LEVEL - 1) biome = "ocean";
    else if (height <= SEA_LEVEL + 1 && temp > -0.3) biome = "beach";
    else if (height > 115) biome = temp < -0.15 ? "tundra" : "mountains";
    else if (temp < -0.35) biome = "tundra";
    else if (temp < -0.12) biome = "taiga";
    else if (temp > 0.3 && moist < -0.05) biome = "desert";
    else if (moist > 0.12) biome = "forest";
    else biome = "plains";

    const sedTop = Math.min(height - 4, 38 + Math.floor(this.n2[6](x / 300, z / 300) * 12));
    return { height, biome, sedTop, temp, moist };
  }

  private surfaceBlock(c: Column, depth: number, y: number): number {
    const { biome, height } = c;
    if (biome === "ocean") {
      if (depth < 3) return height < SEA_LEVEL - 12 ? M.gravel : (hash2(this.seed, y, height) < 0.3 ? M.clay : M.sand);
      return M.sandstone;
    }
    if (biome === "beach") return depth < 4 ? M.sand : M.sandstone;
    if (biome === "desert") return depth < 5 ? M.sand : M.sandstone;
    if (biome === "mountains") {
      if (height > 150 && depth === 0) return M.snow;
      return depth < 1 && height < 125 ? M.grass : M.granite;
    }
    if (biome === "tundra") return depth === 0 ? M.snow : depth < 3 ? M.dirt : M.shale;
    if (biome === "taiga") return depth === 0 ? (height > 100 ? M.snow : M.grass) : depth < 4 ? M.dirt : M.shale;
    return depth === 0 ? M.grass : depth < 4 ? M.dirt : M.limestone;
  }

  /** The rock at (x, y, z) below the soil layer, including ores placed by realistic geology. */
  private rock(x: number, y: number, z: number, c: Column): number {
    const n3 = this.n3;
    if (y <= 0) return M.basalt;
    if (y < 10 + n3[0](x / 40, 0, z / 40) * 3) return M.basalt;
    if (y < c.sedTop) {
      // Granite basement, cut by hydrothermal veins.
      const vein = Math.abs(n3[1](x / 22, y / 22, z / 22));
      if (vein < 0.03) {
        const kind = n3[2](x / 90, y / 90, z / 90);
        if (kind > 0.35) return M.malachite;
        if (kind < -0.35) return M.cassiterite;
        return hash2(this.seed, x * 31 + y, z * 17 - y) < 0.04 && y < 30 ? M.gold : M.quartz;
      }
      if (y < 16 && n3[3](x / 12, y / 12, z / 12) > 0.82) return M.sulfur;
      return M.granite;
    }
    // Sedimentary layers, roughly horizontal with a gentle warp.
    const warp = n3[4](x / 120, y / 120, z / 120) * 4;
    const layer = Math.floor((y + warp) / 5);
    // Banded iron formation: thin layers rich in hematite.
    if (y < c.sedTop + 14 && Math.sin((y + warp) * 1.7) > 0.88 && n3[5](x / 60, y / 30, z / 60) > 0.15) return M.hematite;
    // Coal seams: long horizontal lenses in shale.
    if (n3[6](x / 45, y / 5, z / 45) > 0.62) return M.coal;
    // Evaporite (rock salt) lenses.
    if (n3[7](x / 70, y / 8, z / 70) > 0.78) return M.halite;
    const pick = layer % 3;
    // Flint forms as nodules inside limestone.
    if (pick === 0 && hash2(this.seed, x * 7 + y * 131, z * 3 - y * 17) < 0.012) return M.flint;
    return pick === 0 ? M.limestone : pick === 1 ? M.shale : M.sandstone;
  }

  private isCave(x: number, y: number, z: number, c: Column): boolean {
    if (y < 3 || y > c.height - 3) return false;
    if (c.height < SEA_LEVEL + 2 && y > c.height - 8) return false; // stop seawater flooding the caves
    const a = this.n3[0](x / 48, y / 32, z / 48);
    const b = this.n3[3](x / 48 + 100, y / 32, z / 48 - 100);
    return a * a + b * b < 0.006;
  }

  /** Fills one 32³ chunk. Deterministic for a given seed and position. */
  generate(cx: number, cy: number, cz: number): GenResult {
    const out = new Uint16Array(CS3);
    const ox = cx * CS, oy = cy * CS, oz = cz * CS;

    // Columns are computed with a 3-voxel margin so trees can cross chunk edges.
    const R = 3, W = CS + 2 * R;
    const cols: Column[] = new Array(W * W);
    for (let lz = 0; lz < W; lz++)
      for (let lx = 0; lx < W; lx++) cols[lx + lz * W] = this.column(ox + lx - R, oz + lz - R);

    for (let z = 0; z < CS; z++) {
      for (let x = 0; x < CS; x++) {
        const c = cols[x + R + (z + R) * W];
        const wx = ox + x, wz = oz + z;
        for (let y = 0; y < CS; y++) {
          const wy = oy + y;
          let id = M.air;
          if (wy <= c.height) {
            const depth = c.height - wy;
            const soilDepth = c.biome === "desert" || c.biome === "beach" ? 5 : 4;
            id = depth < soilDepth ? this.surfaceBlock(c, depth, wy) : this.rock(wx, wy, wz, c);
            if (this.isCave(wx, wy, wz, c)) id = wy < 11 ? M.lava : M.air;
          } else if (wy <= SEA_LEVEL) {
            id = wy === SEA_LEVEL && c.temp < -0.35 ? M.ice : M.water;
          }
          out[vidx(x, y, z)] = id;
        }
      }
    }

    this.placeTrees(out, cols, W, R, ox, oy, oz);
    const detail = new Map<number, Uint16Array>();
    this.placeLoosePieces(out, detail, cols, W, R, ox, oy, oz);
    return { data: out, detail };
  }

  /**
   * Scatters loose sticks and pebbles on the ground. They are the first
   * things a survival player can pick up, so they're the start of every tool.
   */
  private placeLoosePieces(out: Uint16Array, detail: Map<number, Uint16Array>, cols: Column[], W: number, R: number, ox: number, oy: number, oz: number) {
    for (let z = 0; z < CS; z++)
      for (let x = 0; x < CS; x++) {
        const c = cols[x + R + (z + R) * W];
        if (c.height < SEA_LEVEL) continue;
        const y = c.height + 1 - oy;
        if (y < 1 || y >= CS) continue;
        const wx = ox + x, wz = oz + z;
        const h = hash2(this.seed ^ 0x5bd1e995, wx, wz);
        const ground = out[vidx(x, y - 1, z)];
        if (out[vidx(x, y, z)] !== M.air || ground === M.air || ground === M.water) continue;
        const stickP = c.biome === "forest" ? 0.012 : c.biome === "taiga" ? 0.01 : c.biome === "plains" ? 0.003 : 0;
        const pebbleP = c.biome === "ocean" ? 0 : 0.006;
        let bits: Uint16Array | null = null;
        const r = (k: number) => hash2(this.seed + k, wx, wz);
        if (h < stickP) {
          bits = new Uint16Array(BITS3);
          const wood = c.biome === "taiga" ? M.spruceLog : M.oakLog;
          // A fallen branch: 6.25 cm thick and 50–90 cm long, sometimes a thicker bough.
          const len = 8 + Math.floor(r(1) * 7), thick = r(2) < 0.8 ? 1 : 2;
          const alongX = r(3) < 0.5, start = Math.floor((BITS - len) * r(4));
          const off = 3 + Math.floor(r(5) * 9);
          for (let i = 0; i < len; i++)
            for (let t = 0; t < thick; t++)
              bits[alongX ? bidx(start + i, 0, off + t) : bidx(off + t, 0, start + i)] = wood;
        } else if (h < stickP + pebbleP) {
          const roll = r(6);
          let mat = roll < 0.4 ? M.flint : roll < 0.7 ? M.granite : roll < 0.85 ? M.basalt : M.limestone;
          if (mat === ground) mat = M.flint === ground ? M.granite : M.flint;
          bits = new Uint16Array(BITS3);
          // A cobble 2–3 bits across (12–19 cm). Flint sometimes lies as a thin natural flake.
          const flake = mat === M.flint && r(7) < 0.5;
          const sx = 2 + Math.floor(r(8) * 2), sz = flake ? 1 : 2 + Math.floor(r(9) * 2), sy = flake ? 1 : 1 + Math.floor(r(10) * 2);
          const ox = 2 + Math.floor(r(11) * 10), oz = 2 + Math.floor(r(12) * 10);
          for (let by = 0; by < sy; by++)
            for (let bz = 0; bz < sz; bz++)
              for (let bx = 0; bx < sx; bx++) {
                const corner = (bx === 0 || bx === sx - 1) && (bz === 0 || bz === sz - 1) && by === sy - 1 && sy > 1;
                if (!corner) bits[bidx(ox + bx, by, oz + bz)] = mat;
              }
        }
        if (bits) detail.set(vidx(x, y, z), bits);
      }
  }

  private placeTrees(out: Uint16Array, cols: Column[], W: number, R: number, ox: number, oy: number, oz: number) {
    const set = (wx: number, wy: number, wz: number, id: number, onlyAir: boolean) => {
      const x = wx - ox, y = wy - oy, z = wz - oz;
      if (x < 0 || y < 0 || z < 0 || x >= CS || y >= CS || z >= CS) return;
      const i = vidx(x, y, z);
      if (onlyAir && out[i] !== M.air) return;
      out[i] = id;
    };
    for (let lz = 0; lz < W; lz++) {
      for (let lx = 0; lx < W; lx++) {
        const c = cols[lx + lz * W];
        const density = c.biome === "forest" ? 0.03 : c.biome === "taiga" ? 0.025 : c.biome === "plains" ? 0.004 : 0;
        if (density === 0) continue;
        const wx = ox + lx - R, wz = oz + lz - R;
        const h = hash2(this.seed, wx, wz);
        if (h >= density) continue;
        const base = c.height + 1;
        if (base + 10 < oy || base - 1 > oy + CS) continue;
        const spruce = c.biome === "taiga";
        const trunk = 4 + Math.floor((h / density) * 3) + (spruce ? 2 : 0);
        const log = spruce ? M.spruceLog : M.oakLog;
        const leaves = spruce ? M.spruceLeaves : M.oakLeaves;
        if (spruce) {
          for (let dy = 2; dy <= trunk + 1; dy++) {
            const r = Math.max(0, Math.round((trunk + 1 - dy) * 0.45));
            for (let dx = -r; dx <= r; dx++)
              for (let dz = -r; dz <= r; dz++)
                if (Math.abs(dx) + Math.abs(dz) <= r + 0.5) set(wx + dx, base + dy, wz + dz, leaves, true);
          }
        } else {
          for (let dy = trunk - 2; dy <= trunk + 1; dy++) {
            const r = dy > trunk ? 1 : 2;
            for (let dx = -r; dx <= r; dx++)
              for (let dz = -r; dz <= r; dz++) {
                if (Math.abs(dx) === r && Math.abs(dz) === r && hash2(this.seed, wx + dx * 7, wz + dz * 13 + dy) < 0.6) continue;
                set(wx + dx, base + dy, wz + dz, leaves, true);
              }
          }
        }
        for (let dy = 0; dy < trunk; dy++) set(wx, base + dy, wz, log, false);
        set(wx, base - 1, wz, M.dirt, false);
      }
    }
  }
}
