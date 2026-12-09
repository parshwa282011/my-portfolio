import { AIR, MATERIALS, maybeMatId } from "../chem/materials";
import { molarMass } from "../chem/formula";
import { AMBIENT_FRACTION, G, GASES, GAS_MOLAR, NG, R, airHeatCapacity, ambientGas } from "../chem/gases";
import { COMBUSTION, REACTIONS_BY_PRIMARY, REACTION_BY_ID, REACTIONS, type Reaction } from "../chem/reactions";
import { BITS, BITS3 } from "../engine/world/constants";

/**
 * What the simulation needs from the world. Coordinates are whole blocks.
 * `id` returns -1 for unloaded blocks, and the main material of a block
 * that has been split into bits.
 */
export interface SimWorld {
  id(x: number, y: number, z: number): number;
  isSplit(x: number, y: number, z: number): boolean;
  /** The bit grid of a block that has been split, or null. */
  bits(x: number, y: number, z: number): Uint16Array | null;
  level(x: number, y: number, z: number): number;
  set(x: number, y: number, z: number, id: number, level?: number): void;
  setBits(x: number, y: number, z: number, bits: Uint16Array): void;
  ambientT(x: number, y: number, z: number, id: number): number;
  /** Liquid at or below this height that has never been disturbed is treated as an endless reservoir (the sea). */
  seaLevel: number;
}

export interface SimEvent {
  type: "reaction" | "ignite" | "extinguish" | "melt" | "freeze" | "boil" | "condense";
  id: string;
  x: number;
  y: number;
  z: number;
}

const SIGMA = 5.670374e-8;
/** Air cells rejoin the atmosphere within this much of ambient (K, and moles per gas ≈ 120 ppm). */
const AIR_SLEEP_K = 0.1;
const AIR_SLEEP_MOL = 0.005;
/**
 * Most simulated cells the world keeps. Past this, the air cells closest to
 * ambient are handed back to the atmosphere: in the open, wind and rising
 * plumes carry heat and smoke away much faster than the grid could.
 */
const CELL_BUDGET = 10000;
const OFF = 1 << 20;
const key = (x: number, y: number, z: number) => ((x + OFF) * 256 + y) * 2097152 + (z + OFF);
const unkey = (k: number): [number, number, number] => {
  const z = (k % 2097152) - OFF;
  const r = Math.floor(k / 2097152);
  return [Math.floor(r / 256) - OFF, r % 256, z];
};
const NB: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** One simulated block whose state differs from its surroundings' defaults. */
export class Cell {
  mat: number;
  T: number;
  /** Moles of each gas (air cells only). */
  gas: Float64Array | null = null;
  /** Latent heat stored mid-phase-change (J). */
  latent = 0;
  /** In a split block, the material that `latent` is melting. */
  latentMat = -1;
  burning = false;
  /** Fuel left in kg (-1 = not yet lit). */
  fuel = -1;
  rxn: string | null = null;
  /** Fraction of this block converted by `rxn`. */
  progress = 0;
  /** Fraction of this block used up as another block's reaction partner. */
  consumed = 0;
  /** Whether a reaction is possible here, which keeps the cell awake. */
  reacting = false;
  /** Vapour of substances that aren't tracked gases (metal vapour, bromine), in kg, keyed by the liquid it boiled from. */
  vapour: Map<number, number> | null = null;
  constructor(public x: number, public y: number, public z: number, mat: number, T: number) {
    this.mat = mat;
    this.T = T;
  }
}

// Per-material lookups
const N = MATERIALS.length;
const RHO_CP = new Float64Array(N);
const K = new Float64Array(N);
const STATE = new Uint8Array(N); // 0 gas, 1 solid, 2 liquid
const MOLAR = new Float64Array(N);
/** Mostly air inside (a leaf canopy): radiation reaches deep into them. */
const POROUS = new Uint8Array(N);
for (const m of MATERIALS) {
  RHO_CP[m.id] = m.density * m.heatCapacity;
  K[m.id] = m.thermalConductivity;
  STATE[m.id] = m.state === "gas" ? 0 : m.state === "solid" ? 1 : 2;
  MOLAR[m.id] = m.species ? molarMass(m.species) : 0.1;
  POROUS[m.id] = m.state === "solid" && m.density < 100 ? 1 : 0;
}
const WATER = maybeMatId("water"), BRINE = maybeMatId("brine"), ICE = maybeMatId("ice"), SNOW = maybeMatId("snow");
const LAVA = maybeMatId("lava"), BASALT = maybeMatId("basalt"), OBSIDIAN = maybeMatId("obsidian");

/** Melting and freezing, from each material's liquidForm / solidForm. */
interface Phase { solid: number; liquid: number; T: number; L: number }
const MELT = new Map<number, Phase>();
const FREEZE = new Map<number, Phase>();
for (const m of MATERIALS) {
  if (m.state === "solid" && m.liquidForm) {
    const li = maybeMatId(m.liquidForm);
    if (li < 0) continue;
    // Silica melts at 1,713 °C; sand, quartz and flint are all silica.
    const T = m.key === "sand" || m.key === "quartz" || m.key === "flint" ? 1986 : m.meltingPoint ?? MATERIALS[li].meltingPoint ?? 1000;
    MELT.set(m.id, { solid: m.id, liquid: li, T, L: m.latentFusion ?? 300000 });
  }
  if (m.state === "liquid" && m.solidForm) {
    const si = maybeMatId(m.solidForm);
    if (si < 0) continue;
    const sm = MATERIALS[si];
    FREEZE.set(m.id, { solid: si, liquid: m.id, T: m.meltingPoint ?? sm.meltingPoint ?? 1000, L: sm.latentFusion ?? m.latentFusion ?? 300000 });
  }
}

/**
 * Boiling, for every liquid with a boiling point except water (handled on
 * its own, with humidity) and solutions (which boil down by reaction). The
 * vapour becomes a tracked gas if there is one for it, and otherwise is
 * kept as vapour in the air until it cools and condenses.
 * Missing latent heats come from Trouton's rule: ΔS of boiling ≈ 88–100 J/(mol·K).
 */
interface Boil { T: number; L: number; gas: number }
const BOIL = new Map<number, Boil>();
for (const m of MATERIALS) {
  if (m.state !== "liquid" || !m.boilingPoint || m.key === "water" || m.category === "solution") continue;
  const M = m.species ? molarMass(m.species) : 0.1;
  const gi = m.species ? (GASES as readonly string[]).indexOf(m.species) : -1;
  BOIL.set(m.id, { T: m.boilingPoint, L: m.latentVaporization ?? (95 * m.boilingPoint) / M, gas: gi });
}

/** Liquids that flow, and how sluggishly (ticks between moves) and how thin a layer they spread to. */
const FLOW = new Map<number, { every: number; min: number }>();
for (const m of MATERIALS) if (m.state === "liquid") FLOW.set(m.id, m.key === "lava" ? { every: 6, min: 0.25 } : m.category === "molten" ? { every: 3, min: 0.2 } : { every: 1, min: 0.125 });
/** Granular solids fall, and slide when piled steeper than 45°. */
const GRANULAR = new Uint8Array(N);
for (const m of MATERIALS) if (m.granular) GRANULAR[m.id] = 1;

/** What a split block is made of. Grids are replaced, never edited in place, so the cache is safe. */
interface Comp { counts: Map<number, number>; rhoCp: number }
const compCache = new WeakMap<Uint16Array, Comp>();
function composition(bits: Uint16Array): Comp {
  let c = compCache.get(bits);
  if (c) return c;
  const counts = new Map<number, number>();
  for (let i = 0; i < BITS3; i++) if (bits[i] !== AIR) counts.set(bits[i], (counts.get(bits[i]) ?? 0) + 1);
  let rhoCp = 0;
  for (const [id, n] of counts) rhoCp += (RHO_CP[id] * n) / BITS3;
  c = { counts, rhoCp: Math.max(rhoCp, 50) };
  compCache.set(bits, c);
  return c;
}

const Tsat = (T: number) => 610.94 * Math.exp((17.625 * (T - 273.15)) / (T - 30.11)); // Magnus formula, Pa

export class Simulation {
  cells = new Map<number, Cell>();
  private mech = new Set<number>();
  private tickNo = 0;
  /** Thermal and chemical time runs this many times faster than real time (creative "fast forward"). */
  speed = 1;
  events: SimEvent[] = [];
  /** Where water boiled this tick, for steam particles. */
  boiling: [number, number, number][] = [];
  stats = { cells: 0, burning: 0, ms: 0, mech: 0 };

  constructor(private w: SimWorld) {}

  // ---------- cell access ----------

  /**
   * A block's resting temperature: the local climate, except that things
   * which can't exist at that temperature rest just on their side of the
   * phase line (ice in a warm place, molten metal just placed).
   */
  private ambient(x: number, y: number, z: number, id: number) {
    const T = this.w.ambientT(x, y, z, id);
    if (id <= 0) return T;
    const melt = MELT.get(id);
    if (melt && T >= melt.T) return melt.T - 5;
    const freeze = FREEZE.get(id);
    if (freeze && T <= freeze.T) return freeze.T + 20;
    const boil = BOIL.get(id);
    if (boil && T >= boil.T) return boil.T - 1;
    return T;
  }

  get(x: number, y: number, z: number): Cell | undefined {
    return this.cells.get(key(x, y, z));
  }

  /** Gets or creates the cell for a block, at its ambient state. Returns null for unloaded blocks. A split block is simulated as one cell of its main material. */
  cell(x: number, y: number, z: number): Cell | null {
    const k = key(x, y, z);
    const c = this.cells.get(k);
    const id = this.w.id(x, y, z);
    if (c) {
      if (id !== c.mat) this.resetCell(c, id);
      return c;
    }
    if (id < 0) return null;
    const n = new Cell(x, y, z, id, this.ambient(x, y, z, id));
    if (STATE[id] === 0) n.gas = ambientGas(n.T);
    this.cells.set(k, n);
    return n;
  }

  /** The block changed under this cell (broken, placed, converted). Keep its temperature and reset everything else. */
  private resetCell(c: Cell, id: number) {
    c.mat = id;
    c.latent = 0;
    c.latentMat = -1;
    c.burning = false;
    c.fuel = -1;
    c.rxn = null;
    c.progress = 0;
    c.consumed = 0;
    c.gas = id >= 0 && STATE[id] === 0 ? ambientGas(c.T) : null;
    c.vapour = null;
  }

  T(x: number, y: number, z: number): number {
    const c = this.get(x, y, z);
    if (c) return c.T;
    const id = this.w.id(x, y, z);
    return id < 0 ? 288 : this.ambient(x, y, z, id);
  }

  /** Mole fractions of the gases at a block (ambient air if it isn't simulated). */
  gasFractions(x: number, y: number, z: number): number[] {
    const c = this.get(x, y, z);
    if (!c?.gas) return [...AMBIENT_FRACTION];
    let tot = 0;
    for (let i = 0; i < NG; i++) tot += c.gas[i];
    return Array.from(c.gas, (n) => (tot > 0 ? n / tot : 0));
  }

  /** Heat capacity of a block in J/K. */
  private C(c: Cell): number {
    if (STATE[c.mat] === 0) return airHeatCapacity(c.T);
    const bits = this.w.bits(c.x, c.y, c.z);
    if (bits) return composition(bits).rhoCp;
    const lvl = STATE[c.mat] === 2 ? Math.max(0.05, this.w.level(c.x, c.y, c.z)) : 1;
    return RHO_CP[c.mat] * lvl;
  }

  private mass(c: Cell): number {
    const bits = this.w.bits(c.x, c.y, c.z);
    if (bits) return (MATERIALS[c.mat].density * (composition(bits).counts.get(c.mat) ?? 0)) / BITS3;
    const lvl = STATE[c.mat] === 2 ? this.w.level(c.x, c.y, c.z) : 1;
    return MATERIALS[c.mat].density * lvl;
  }

  // ---------- player and world hooks ----------

  /** A block changed. Wake the physics around it, and settle its temperature at ambient unless it's already simulated. */
  wake(x: number, y: number, z: number) {
    this.mech.add(key(x, y, z));
    for (const [dx, dy, dz] of NB) this.mech.add(key(x + dx, y + dy, z + dz));
    const id = this.w.id(x, y, z);
    if (id >= 0 && (MELT.has(id) || FREEZE.has(id) || REACTIONS_BY_PRIMARY.has(id) || COMBUSTION.has(id))) this.cell(x, y, z);
    for (const [dx, dy, dz] of NB) {
      const n = this.w.id(x + dx, y + dy, z + dz);
      if (n >= 0 && (REACTIONS_BY_PRIMARY.has(n) || MELT.has(n) || FREEZE.has(n))) this.cell(x + dx, y + dy, z + dz);
    }
  }

  /** Adds (or removes) heat in joules, like a heat gun or a spray of liquid nitrogen. */
  addHeat(x: number, y: number, z: number, joules: number) {
    const c = this.cell(x, y, z);
    if (!c) return;
    c.T = Math.max(3, c.T + joules / this.C(c));
  }

  /** Shifts a block's temperature directly (creative heat gun and cryo spray). Returns the cell, or null if it can't be simulated. */
  shiftT(x: number, y: number, z: number, dK: number): Cell | null {
    const c = this.cell(x, y, z);
    if (!c) return null;
    c.T = dK > 0 ? Math.min(6000, c.T + dK) : Math.max(Math.min(c.T, 77), c.T + dK);
    return c;
  }

  /** Whether a block is a fuel that can burn. */
  flammable(id: number): boolean {
    return COMBUSTION.has(id);
  }

  /** Lights a flammable block if there's oxygen next to it. Returns false if it can't burn. */
  ignite(x: number, y: number, z: number): boolean {
    const c = this.cell(x, y, z);
    if (!c || !COMBUSTION.has(c.mat)) return false;
    if (this.bestO2(c) < 0.15) return false;
    this.light(c);
    return true;
  }

  private light(c: Cell) {
    if (c.burning) return;
    c.burning = true;
    if (c.fuel < 0) c.fuel = this.mass(c);
    c.T = Math.max(c.T, MATERIALS[c.mat].fire?.flameTemp ?? 1000);
    this.events.push({ type: "ignite", id: MATERIALS[c.mat].key, x: c.x, y: c.y, z: c.z });
  }

  /** The highest oxygen fraction in the air touching a block. */
  private bestO2(c: Cell): number {
    let best = 0;
    for (const [dx, dy, dz] of NB) {
      const id = this.w.id(c.x + dx, c.y + dy, c.z + dz);
      if (id < 0 || STATE[id] !== 0) continue;
      const f = this.gasFractions(c.x + dx, c.y + dy, c.z + dz)[G.O2];
      if (f > best) best = f;
    }
    return best;
  }

  // ---------- main loop ----------

  /** Advances the simulation by `dt` seconds of real time. */
  tick(dt: number) {
    const t0 = performance.now();
    this.tickNo++;
    this.boiling = [];
    const n = this.cells.size;
    // Under heavy load, update the thermal field less often with a bigger step.
    const stride = Math.max(1, Math.ceil(n / 4000));
    if (this.tickNo % stride === 0) this.thermal(dt * this.speed * stride);
    this.mechanics();
    if (this.tickNo % 10 === 0) this.prune();
    let burning = 0;
    for (const c of this.cells.values()) if (c.burning) burning++;
    this.stats = { cells: this.cells.size, burning, ms: performance.now() - t0, mech: this.mech.size };
  }

  private thermal(dt: number) {
    // Cells loaded from a save learn their material once their chunk is loaded; cells in unloaded chunks wait.
    const list: Cell[] = [];
    for (const c of this.cells.values()) {
      const id = this.w.id(c.x, c.y, c.z);
      if (id < 0) continue;
      if (c.mat === -2) c.mat = id;
      list.push(c);
    }
    // 1. Fires hold their surfaces at flame temperature and use up fuel and oxygen.
    for (const c of list) if (c.burning) this.burn(c, dt);
    // 2. Exchange heat and gas with each neighbour.
    for (const c of list) {
      if (this.cells.get(key(c.x, c.y, c.z)) !== c) continue;
      const id = this.w.id(c.x, c.y, c.z);
      if (id !== c.mat) this.resetCell(c, id);
      for (const [dx, dy, dz] of NB) this.exchange(c, dx, dy, dz, dt);
    }
    // 3. Phase changes, ignition, reactions; then put settled cells to sleep.
    for (const c of list) {
      if (this.cells.get(key(c.x, c.y, c.z)) !== c) continue;
      if (STATE[c.mat] === 0) {
        this.airChemistry(c, dt);
        this.condense(c);
      } else {
        this.phase(c);
        if (this.cells.get(key(c.x, c.y, c.z)) !== c) continue;
        const fire = MATERIALS[c.mat].fire;
        const ign = MATERIALS[c.mat].ignitionPoint;
        if (fire && !c.burning && ign && c.T >= ign && this.bestO2(c) >= 0.15 && !this.touchesWater(c)) this.light(c);
        this.react(c, dt);
      }
      this.maybeSleep(c);
    }
  }

  private prune() {
    if (this.cells.size <= CELL_BUDGET) return;
    for (const [tolK, tolMol] of [[0.5, 0.02], [2, 0.05], [5, 0.1], [15, 0.3], [60, 1]]) {
      for (const [k, c] of this.cells) {
        if (!c.gas || c.mat < 0) continue;
        const amb = this.ambient(c.x, c.y, c.z, c.mat);
        if (Math.abs(c.T - amb) > tolK) continue;
        const a = ambientGas(amb);
        let ok = true;
        for (let i = 0; i < NG && ok; i++) if (Math.abs(c.gas[i] - a[i]) > tolMol) ok = false;
        if (ok) this.cells.delete(k);
      }
      if (this.cells.size <= CELL_BUDGET * 0.8) return;
    }
  }

  private maybeSleep(c: Cell) {
    if (c.burning || c.latent !== 0 || c.reacting || c.progress > 0 || c.consumed > 0 || c.vapour?.size) return;
    const amb = this.ambient(c.x, c.y, c.z, c.mat);
    // Air settles with a looser tolerance: the open atmosphere is effectively
    // endless, and tracking every hundredth of a degree in it would cost far
    // more than it shows.
    if (Math.abs(c.T - amb) > (c.gas ? AIR_SLEEP_K : 0.01)) return;
    if (c.gas) {
      const a = ambientGas(amb);
      for (let i = 0; i < NG; i++) if (Math.abs(c.gas[i] - a[i]) > AIR_SLEEP_MOL) return;
    }
    this.cells.delete(key(c.x, c.y, c.z));
  }

  /** Heat (and, between air cells, gas) flow across one face. Each pair is handled once. */
  private exchange(a: Cell, dx: number, dy: number, dz: number, dt: number) {
    const bx = a.x + dx, by = a.y + dy, bz = a.z + dz;
    if (by < 0 || by > 255) return;
    const kb = key(bx, by, bz);
    let b = this.cells.get(kb);
    if (b && kb < key(a.x, a.y, a.z)) return; // the other cell handles this pair
    const bid = b ? b.mat : this.w.id(bx, by, bz);
    if (bid < 0) return;
    const Tb = b ? b.T : this.ambient(bx, by, bz, bid);
    const sa = STATE[a.mat], sb = STATE[bid];
    const dT = a.T - Tb;

    // Conductance in W/K across a 1 m² face between 1 m blocks.
    let Gc: number;
    let rad = 0;
    if (sa !== 0 && sb !== 0) {
      Gc = (2 * K[a.mat] * K[bid]) / (K[a.mat] + K[bid] + 1e-9);
      // Flames lick and radiate onto whatever touches a burning block, and
      // heat radiates deep into porous blocks such as a leaf canopy.
      const burning = a.burning || !!b?.burning;
      const porous = POROUS[a.mat] === 1 || POROUS[bid] === 1;
      if (burning || (porous && Math.max(a.T, Tb) > 450)) {
        rad = (porous ? 2 : 1) * 0.9 * SIGMA * (a.T ** 4 - Tb ** 4);
        if (burning) Gc += 25;
      }
      if (sa === 2 || sb === 2) {
        // Liquid against something: convection, and very strong heat transfer if it's boiling.
        const hot = Math.max(a.T, Tb);
        const wet = a.mat === WATER || bid === WATER || a.mat === BRINE || bid === BRINE;
        Gc = Math.max(Gc, wet && hot > 373 ? 3000 : 300);
      }
    } else if (sa === 0 && sb === 0) {
      // Air against air: turbulent mixing, much stronger when hot air sits below cooler air (it rises).
      const hotBelow = (dy === 1 && dT > 0) || (dy === -1 && dT < 0);
      Gc = 15 + (hotBelow ? 4 * Math.sqrt(Math.abs(dT)) : 0);
    } else {
      // A surface against air: natural convection plus thermal radiation.
      Gc = 5 + 1.5 * Math.cbrt(Math.abs(dT));
      const Ts = sa === 0 ? Tb : a.T, Tg = sa === 0 ? a.T : Tb;
      rad = 0.9 * SIGMA * (Ts ** 4 - Tg ** 4) * (sa === 0 ? -1 : 1);
    }
    const Ca = this.C(a);
    const bBits = b ? null : this.w.bits(bx, by, bz);
    const Cb = b ? this.C(b) : sb === 0 ? airHeatCapacity(Tb) : bBits ? composition(bBits).rhoCp : RHO_CP[bid] * (sb === 2 ? Math.max(0.05, this.w.level(bx, by, bz)) : 1);
    let Q = (Gc * dT + rad) * dt;
    // Never move more heat than would bring the pair to equilibrium. This keeps big time steps stable.
    const cap = 0.45 * Math.abs(dT) * ((Ca * Cb) / (Ca + Cb));
    if (Math.abs(Q) > cap) Q = Math.sign(Q) * cap;

    let gasFlow: Float64Array | null = null;
    if (sa === 0 && sb === 0 && a.gas) {
      const gb = b?.gas ?? ambientGas(Tb);
      const hotBelow = (dy === 1 && dT > 0) || (dy === -1 && dT < 0);
      // A fire draws fresh air in from the sides as its hot gases rise.
      const draft = dy === 0 && Math.max(a.T, Tb) > 400;
      const D = Math.min(0.45, (0.08 + (hotBelow ? 0.05 * Math.sqrt(Math.abs(dT)) : draft ? 0.03 * Math.sqrt(Math.abs(dT)) : 0)) * dt);
      gasFlow = new Float64Array(NG);
      let any = false;
      for (let i = 0; i < NG; i++) {
        gasFlow[i] = (a.gas[i] - gb[i]) * D;
        if (Math.abs(gasFlow[i]) > (b ? 1e-4 : AIR_SLEEP_MOL * 0.5)) any = true;
      }
      if (!any) gasFlow = null;
    }

    const newTb = Tb + Q / Cb;
    if (!b) {
      // Wake the neighbour only if this changes it noticeably.
      if (Math.abs(newTb - Tb) < (sb === 0 ? AIR_SLEEP_K * 0.5 : 0.002) && !gasFlow && !(sb === 0 && a.vapour?.size)) {
        a.T -= Q / Ca;
        return;
      }
      b = this.cell(bx, by, bz)!;
      if (!b) return;
    }
    a.T -= Q / Ca;
    b.T += Q / Cb;
    if (gasFlow && a.gas && b.gas)
      for (let i = 0; i < NG; i++) {
        a.gas[i] -= gasFlow[i];
        b.gas[i] = Math.max(0, b.gas[i] + gasFlow[i]);
      }
    // Vapour drifts with the air, mostly upwards while it's hot.
    if (sa === 0 && sb === 0 && (a.vapour || b.vapour)) {
      const f = Math.min(0.4, 0.1 * dt * (dy !== 0 ? 2 : 1));
      const keys = new Set([...(a.vapour?.keys() ?? []), ...(b.vapour?.keys() ?? [])]);
      for (const id of keys) {
        const va = a.vapour?.get(id) ?? 0, vb = b.vapour?.get(id) ?? 0;
        const move = (va - vb) * f;
        if (Math.abs(move) < 1e-4) continue;
        a.vapour ??= new Map();
        b.vapour ??= new Map();
        a.vapour.set(id, va - move);
        b.vapour.set(id, vb + move);
      }
    }
  }

  private touchesWater(c: Cell): boolean {
    for (const [dx, dy, dz] of NB) {
      const id = this.w.id(c.x + dx, c.y + dy, c.z + dz);
      if (id === WATER || id === BRINE || id === ICE || id === SNOW) return true;
    }
    return false;
  }

  /** The air cells touching a block, woken up. The one above comes first. */
  private airAround(c: Cell): Cell[] {
    const out: Cell[] = [];
    for (const [dx, dy, dz] of [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]] as const) {
      const id = this.w.id(c.x + dx, c.y + dy, c.z + dz);
      if (id < 0 || STATE[id] !== 0) continue;
      const n = this.cell(c.x + dx, c.y + dy, c.z + dz);
      if (n?.gas) out.push(n);
    }
    return out;
  }

  // ---------- fire ----------

  /**
   * Burning. Fuel is lost from each face that touches air with enough
   * oxygen, at the material's measured mass-loss rate. That uses up O₂ by
   * stoichiometry and releases CO₂ and H₂O, or CO when oxygen runs short,
   * into the air. The heat goes into the air, and the burning surface stays
   * at flame temperature, so it radiates to everything around it. Water
   * puts fires out, and so does running out of oxygen.
   */
  private burn(c: Cell, dt: number) {
    const m = MATERIALS[c.mat];
    const fire = m.fire;
    const comb = COMBUSTION.get(c.mat);
    if (!fire || !comb || this.cells.get(key(c.x, c.y, c.z)) !== c) {
      c.burning = false;
      return;
    }
    if (this.touchesWater(c)) {
      c.burning = false;
      c.T = Math.min(c.T, 380);
      this.events.push({ type: "extinguish", id: "water", x: c.x, y: c.y, z: c.z });
      return;
    }
    const air = this.airAround(c).filter((a) => this.frac(a, G.O2) > 0.1);
    if (!air.length) {
      c.burning = false;
      this.events.push({ type: "extinguish", id: "oxygen", x: c.x, y: c.y, z: c.z });
      return;
    }
    c.T = Math.max(c.T, fire.flameTemp);
    const o2 = air.reduce((s, a) => s + this.frac(a, G.O2), 0) / air.length;
    const r = o2 >= 0.15 || !comb.incomplete ? comb.complete : comb.incomplete;
    const M = MOLAR[c.mat];
    let dm = Math.min(c.fuel, fire.burnRate * air.length * dt);
    let units = dm / M / r.n;
    const needO2 = units * (r.gasIn?.O2 ?? 0);
    const haveO2 = air.reduce((s, a) => s + a.gas![G.O2], 0) * 0.8;
    if (needO2 > haveO2) {
      units *= haveO2 / needO2;
      dm = units * M * r.n;
    }
    for (const a of air) {
      const share = a.gas![G.O2] / Math.max(1e-9, air.reduce((s, b) => s + b.gas![G.O2], 0));
      for (const [g, k] of r.gasInArr) a.gas![g] = Math.max(0, a.gas![g] - units * k * share);
      for (const [g, k] of r.gasOutArr) a.gas![g] += units * k * share;
    }
    // Heat release: mostly carried off by the hot gases, weighted towards the air above.
    const heat = -r.dH * 1000 * units;
    const w = air.map((a) => (a.y > c.y ? 3 : 1));
    const wsum = w.reduce((s, v) => s + v, 0);
    air.forEach((a, i) => (a.T += (heat * (w[i] / wsum)) / airHeatCapacity(a.T)));
    for (const a of air) a.T = Math.min(a.T, fire.flameTemp * 1.1);
    c.fuel -= dm;
    if (c.fuel <= 1e-6) {
      c.burning = false;
      const residue = fire.residue ? maybeMatId(fire.residue) : -1;
      const ashKg = this.mass(c) * (m.key === "coal" ? 0.1 : 0.01);
      const bits = this.w.bits(c.x, c.y, c.z);
      if (bits) this.replaceBits(c.x, c.y, c.z, bits, c.mat, AIR);
      else if (residue >= 0) this.placeLayer(c.x, c.y, c.z, residue, ashKg / MATERIALS[residue].density, true);
      else this.w.set(c.x, c.y, c.z, AIR);
      this.resetCell(c, this.w.id(c.x, c.y, c.z));
      c.T = fire.flameTemp * 0.6;
      this.events.push({ type: "extinguish", id: "burnt", x: c.x, y: c.y, z: c.z });
    }
  }

  private frac(a: Cell, g: number): number {
    if (!a.gas) return 0;
    let t = 0;
    for (let i = 0; i < NG; i++) t += a.gas[i];
    return t > 0 ? a.gas[g] / t : 0;
  }

  // ---------- phase changes ----------

  /**
   * Melting and freezing use the real latent heat. A block at its melting
   * point soaks up energy until it has absorbed L × mass, then changes. Water
   * boils off progressively: each joule above 100 °C evaporates 1/2257 g.
   */
  private phase(c: Cell) {
    const C = this.C(c);
    // Boiling water
    if (c.mat === WATER && c.T > 373.15) {
      const E = (c.T - 373.15) * C;
      c.T = 373.15;
      const kg = E / 2257000;
      let lvl = this.w.level(c.x, c.y, c.z) - kg / 1000;
      const air = this.airAround(c);
      const target = air[0];
      if (target) target.gas![G.H2O] += (kg / 0.018015);
      if (kg > 0.01) this.boiling.push([c.x, c.y, c.z]);
      if (lvl <= 0.01) {
        this.w.set(c.x, c.y, c.z, AIR);
        this.resetCell(c, AIR);
        this.events.push({ type: "boil", id: "water", x: c.x, y: c.y, z: c.z });
      } else if (kg > 1e-4) {
        lvl = Math.min(1, lvl);
        this.w.set(c.x, c.y, c.z, WATER, lvl);
      }
      return;
    }
    const splitBits = this.w.bits(c.x, c.y, c.z);
    if (splitBits) {
      this.phaseSplit(c, splitBits);
      return;
    }
    const melt = MELT.get(c.mat);
    if (melt && (c.T > melt.T || c.latent > 0)) {
      c.latent += (c.T - melt.T) * C;
      c.T = melt.T;
      if (c.latent <= 0) {
        c.T = melt.T + c.latent / C;
        c.latent = 0;
      } else if (c.latent >= melt.L * this.mass(c)) {
        const vol = this.mass(c) / MATERIALS[melt.liquid].density;
        this.w.set(c.x, c.y, c.z, melt.liquid, Math.min(1, vol));
        this.resetCell(c, melt.liquid);
        c.T = melt.T + 0.5;
        this.events.push({ type: "melt", id: MATERIALS[melt.solid].key, x: c.x, y: c.y, z: c.z });
        this.mech.add(key(c.x, c.y, c.z));
      }
      return;
    }
    const boil = BOIL.get(c.mat);
    if (boil && c.T > boil.T) {
      this.boilOff(c, boil);
      return;
    }
    const freeze = FREEZE.get(c.mat);
    if (freeze && (c.T < freeze.T || c.latent > 0)) {
      c.latent += (freeze.T - c.T) * C;
      c.T = freeze.T;
      if (c.latent <= 0) {
        c.T = freeze.T - c.latent / C;
        c.latent = 0;
      } else if (c.latent >= freeze.L * this.mass(c)) {
        // Lava quenched by water forms glassy obsidian instead of crystalline basalt.
        const solid = c.mat === LAVA && this.touchesWater(c) ? OBSIDIAN : c.mat === LAVA ? BASALT : freeze.solid;
        const frac = this.mass(c) / MATERIALS[solid].density;
        this.placeLayer(c.x, c.y, c.z, solid, frac, false);
        this.resetCell(c, this.w.id(c.x, c.y, c.z));
        c.T = freeze.T - 0.5;
        this.events.push({ type: "freeze", id: MATERIALS[solid].key, x: c.x, y: c.y, z: c.z });
      }
    }
  }

  /** Any liquid other than water past its boiling point: the extra heat turns some of it into vapour. */
  private boilOff(c: Cell, boil: Boil) {
    const air = this.airAround(c);
    const E = (c.T - boil.T) * this.C(c);
    c.T = boil.T;
    // With no air to boil into, the pressure would rise; here it just can't boil.
    if (!air.length) return;
    const kg = E / boil.L;
    const dens = MATERIALS[c.mat].density;
    const lvl = this.w.level(c.x, c.y, c.z) - kg / dens;
    if (boil.gas >= 0) air[0].gas![boil.gas] += kg / GAS_MOLAR[boil.gas];
    else {
      air[0].vapour ??= new Map();
      air[0].vapour.set(c.mat, (air[0].vapour.get(c.mat) ?? 0) + kg);
    }
    if (kg > 0.01) this.boiling.push([c.x, c.y, c.z]);
    if (lvl <= 0.01) {
      this.events.push({ type: "boil", id: MATERIALS[c.mat].key, x: c.x, y: c.y, z: c.z });
      this.w.set(c.x, c.y, c.z, AIR);
      this.resetCell(c, AIR);
    } else if (kg > 1e-4) this.w.set(c.x, c.y, c.z, c.mat, Math.min(1, lvl));
  }

  /** Replaces one material's bits in a split block with another (AIR to remove them). */
  private replaceBits(x: number, y: number, z: number, bits: Uint16Array, from: number, to: number) {
    const g = bits.slice();
    for (let i = 0; i < BITS3; i++) if (g[i] === from) g[i] = to;
    this.w.setBits(x, y, z, g);
  }

  /**
   * A carved block can hold several materials, and each melts at its own
   * temperature: the one with the lowest melting point goes first while
   * the block's temperature waits at that point.
   */
  private phaseSplit(c: Cell, bits: Uint16Array) {
    const comp = composition(bits);
    let mat = c.latentMat;
    if (mat < 0 || !comp.counts.has(mat)) {
      mat = -1;
      c.latent = 0;
      let best = Infinity;
      for (const id of comp.counts.keys()) {
        const m = MELT.get(id);
        if (m && c.T > m.T && m.T < best) {
          best = m.T;
          mat = id;
        }
      }
      if (mat < 0) return;
    }
    const melt = MELT.get(mat)!;
    const C = comp.rhoCp;
    c.latent += (c.T - melt.T) * C;
    c.T = melt.T;
    c.latentMat = mat;
    if (c.latent <= 0) {
      c.T = melt.T + c.latent / C;
      c.latent = 0;
      c.latentMat = -1;
      return;
    }
    const kg = (MATERIALS[mat].density * comp.counts.get(mat)!) / BITS3;
    const need = melt.L * kg;
    if (c.latent < need) return;
    const extra = c.latent - need;
    if (!this.meltOut(c, bits, mat, melt.liquid, kg / MATERIALS[melt.liquid].density)) {
      c.latent = need; // nowhere for the liquid to go yet
      return;
    }
    this.events.push({ type: "melt", id: MATERIALS[mat].key, x: c.x, y: c.y, z: c.z });
    c.T = melt.T + extra / Math.max(1, this.C(c));
    c.latent = 0;
    c.latentMat = -1;
  }

  /** Melts one material out of a split block. Returns false if there's nowhere for the liquid to go. */
  private meltOut(c: Cell, bits: Uint16Array, mat: number, liquid: number, vol: number): boolean {
    const comp = composition(bits);
    const others = [...comp.counts.keys()].some((id) => id !== mat);
    const T = c.T;
    if (!others) {
      this.w.set(c.x, c.y, c.z, liquid, Math.min(1, vol));
    } else {
      let target: [number, number, number] | null = null;
      for (const [dx, dy, dz] of [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]] as const) {
        const x = c.x + dx, y = c.y + dy, z = c.z + dz;
        const id = this.w.id(x, y, z);
        if (this.w.isSplit(x, y, z)) continue;
        if (id === AIR || (id === liquid && this.w.level(x, y, z) + vol <= 1.001)) {
          target = [x, y, z];
          break;
        }
      }
      if (!target) return false;
      const [x, y, z] = target;
      const have = this.w.id(x, y, z) === liquid ? this.w.level(x, y, z) : 0;
      this.w.set(x, y, z, liquid, Math.min(1, have + vol));
      const t = this.cell(x, y, z);
      if (t) t.T = T + 0.5;
      this.mech.add(key(x, y, z));
      this.replaceBits(c.x, c.y, c.z, bits, mat, AIR);
    }
    this.resetCell(c, this.w.id(c.x, c.y, c.z));
    c.T = T;
    return true;
  }

  /** Fills the bottom `fraction` of a block with a material, as bits. Below 1/16 it leaves a single thin layer; above ~95% it fills the block. */
  private placeLayer(x: number, y: number, z: number, id: number, fraction: number, thinOk: boolean) {
    if (fraction >= 0.95) {
      this.w.set(x, y, z, id);
      return;
    }
    // Bit indices run x, then z, then y, so filling them in order fills the bottom layers first.
    const n = Math.max(thinOk ? BITS * BITS : 1, Math.round(fraction * BITS3));
    const bits = new Uint16Array(BITS3);
    bits.fill(id, 0, Math.min(BITS3, n));
    this.w.setBits(x, y, z, bits);
  }

  /**
   * Vapour of other substances condenses once the air cools below their
   * boiling point. It settles as a liquid or a fine solid layer, or is lost
   * as dust if there's too little to see.
   */
  private condenseVapour(c: Cell) {
    if (!c.vapour?.size) return;
    for (const [id, kg] of c.vapour) {
      const boil = BOIL.get(id);
      if (!boil || c.T >= boil.T - 1) continue;
      c.vapour.delete(id);
      const freeze = FREEZE.get(id);
      const form = freeze && c.T < freeze.T ? freeze.solid : id;
      const frac = kg / MATERIALS[form].density;
      if (frac * BITS3 < 1) continue; // less than one bit: fine dust
      // The latent heat goes into the condensate, which forms at its condensation point.
      const T = Math.max(c.T, (freeze ? Math.min(freeze.T, boil.T) : boil.T) - 1);
      this.events.push({ type: "condense", id: MATERIALS[form].key, x: c.x, y: c.y, z: c.z });
      if (STATE[form] === 2) this.w.set(c.x, c.y, c.z, form, Math.min(1, frac));
      else this.placeLayer(c.x, c.y, c.z, form, frac, false);
      this.resetCell(c, this.w.id(c.x, c.y, c.z));
      c.T = T;
      this.mech.add(key(c.x, c.y, c.z));
      return;
    }
    if (!c.vapour.size) c.vapour = null;
  }

  /** Water vapour beyond what the air can hold at its temperature condenses into liquid. */
  private condense(c: Cell) {
    if (!c.gas) return;
    this.condenseVapour(c);
    if (!c.gas) return;
    const max = Tsat(c.T) / (R * c.T); // mol per m³ at saturation
    const excess = c.gas[G.H2O] - max * 1.02;
    if (excess <= 0.5) return;
    c.gas[G.H2O] -= excess;
    c.T += (excess * 44000) / airHeatCapacity(c.T); // latent heat released
    const kg = excess * 0.018015;
    const below = this.w.id(c.x, c.y - 1, c.z);
    if (below === WATER) {
      const l = this.w.level(c.x, c.y - 1, c.z);
      if (l < 1) this.w.set(c.x, c.y - 1, c.z, WATER, Math.min(1, l + kg / 1000));
    } else if (kg / 1000 > 0.02) {
      this.w.set(c.x, c.y, c.z, WATER, kg / 1000);
      this.resetCell(c, WATER);
      this.mech.add(key(c.x, c.y, c.z));
    }
  }

  // ---------- chemistry ----------

  private airChemistry(c: Cell, dt: number) {
    const g = c.gas;
    if (!g) return;
    for (const r of AIR_REACTIONS) {
      if (c.T < r.minT) continue;
      const k = (r.A ?? 0) * Math.exp((-(r.Ea ?? 0) * 1000) / (R * c.T));
      let units = Infinity;
      for (const [gi, n] of r.gasInArr) units = Math.min(units, g[gi] / n);
      units *= 1 - Math.exp(-k * dt);
      if (!(units > 1e-6)) continue;
      for (const [gi, n] of r.gasInArr) g[gi] -= units * n;
      for (const [gi, n] of r.gasOutArr) g[gi] += units * n;
      c.T += (-r.dH * 1000 * units) / airHeatCapacity(c.T);
      this.events.push({ type: "reaction", id: r.id, x: c.x, y: c.y, z: c.z });
    }
  }

  /**
   * Reactions of a block, with Arrhenius kinetics: k = A·e^(−Ea/RT). The
   * fraction converted in a step is 1 − e^(−k·dt). It is limited by the
   * gases in the touching air and by the partner block's remaining mass.
   * ΔH heats or cools the block. When the conversion reaches 100%, the
   * block becomes the product.
   */
  private react(c: Cell, dt: number) {
    const list = REACTIONS_BY_PRIMARY.get(c.mat);
    c.reacting = false;
    if (!list) return;
    // Try the fastest reaction first at this temperature.
    const rate = (r: Reaction) => (r.A ?? 0) * Math.exp((-(r.Ea ?? 0) * 1000) / (R * c.T));
    const order = list.length > 1 ? list.slice().sort((p, q) => rate(q) - rate(p)) : list;
    for (const r of order) {
      if (c.T < r.minT || (r.maxT !== undefined && c.T > r.maxT)) continue;
      let partner: Cell | null = null;
      if (r.kind === "contact") {
        for (const [dx, dy, dz] of NB) {
          const id = this.w.id(c.x + dx, c.y + dy, c.z + dz);
          if (r.partnerIds.includes(id) && !this.w.isSplit(c.x + dx, c.y + dy, c.z + dz)) {
            partner = this.cell(c.x + dx, c.y + dy, c.z + dz);
            if (partner) break;
          }
        }
        if (!partner) continue;
      }
      const air = r.gasInArr.length || r.gasOutArr.length || r.maxO2 !== undefined ? this.airAround(c) : [];
      if (r.maxO2 !== undefined && air.some((a) => this.frac(a, G.O2) > r.maxO2!)) continue;
      if (r.gasInArr.length && !air.length) continue;

      c.reacting = true;
      if (c.rxn !== r.id) {
        c.rxn = r.id;
        c.progress = 0;
        this.events.push({ type: "reaction", id: r.id, x: c.x, y: c.y, z: c.z });
      }
      const k = (r.A ?? 0) * Math.exp((-(r.Ea ?? 0) * 1000) / (R * c.T));
      const blockMol = this.mass(c) / MOLAR[c.mat];
      let units = ((1 - Math.exp(-k * dt)) * blockMol) / r.n;
      units = Math.min(units, ((1 - c.progress) * blockMol) / r.n);
      // Limited by gases available in the touching air
      for (const [gi, n] of r.gasInArr) {
        const have = air.reduce((s, a) => s + a.gas![gi], 0) * 0.9;
        units = Math.min(units, have / n);
      }
      // Limited by what's left of the partner
      if (partner && r.partnerIds.length) {
        const pm = MOLAR[partner.mat] * (r.pn ?? 1);
        const left = this.mass(partner) * (1 - partner.consumed);
        units = Math.min(units, left / pm);
      }
      if (!(units > 0)) continue;

      for (const [gi, n] of r.gasInArr) {
        const tot = air.reduce((s, a) => s + a.gas![gi], 0);
        for (const a of air) a.gas![gi] = Math.max(0, a.gas![gi] - (units * n * a.gas![gi]) / tot);
      }
      if (r.gasOutArr.length && air.length) for (const [gi, n] of r.gasOutArr) air[0].gas![gi] += units * n;
      c.T = Math.max(3, Math.min(3200, c.T + (-r.dH * 1000 * units) / this.C(c)));
      c.progress += (units * r.n) / blockMol;

      if (partner) {
        const used = units * (r.pn ?? 1) * MOLAR[partner.mat];
        if (STATE[partner.mat] === 2) {
          const lvl = this.w.level(partner.x, partner.y, partner.z) - used / MATERIALS[partner.mat].density;
          if (lvl <= 0.01) this.finishPartner(partner, r);
          else this.w.set(partner.x, partner.y, partner.z, partner.mat, lvl);
        } else {
          partner.consumed += used / this.mass(partner);
          if (partner.consumed >= 0.999) this.finishPartner(partner, r);
        }
      }

      if (c.progress >= 0.999) {
        const productKg = (blockMol / r.n) * r.m * (r.becomesId >= 0 ? MOLAR[r.becomesId] : 0);
        const T = c.T;
        const bits = this.w.bits(c.x, c.y, c.z);
        // A carved block keeps its shape: its bits of this material change into the product.
        if (bits) this.replaceBits(c.x, c.y, c.z, bits, c.mat, r.becomesId >= 0 && STATE[r.becomesId] === 1 ? r.becomesId : AIR);
        else if (r.becomesId < 0) this.w.set(c.x, c.y, c.z, AIR);
        else if (STATE[r.becomesId] === 2) this.w.set(c.x, c.y, c.z, r.becomesId, Math.min(1, productKg / MATERIALS[r.becomesId].density));
        else this.placeLayer(c.x, c.y, c.z, r.becomesId, productKg / MATERIALS[r.becomesId].density, true);
        if (!bits && r.residueId >= 0 && this.w.id(c.x, c.y + 1, c.z) === AIR) {
          const kg = (blockMol / r.n) * (r.residue?.n ?? 1) * MOLAR[r.residueId];
          this.placeLayer(c.x, c.y + 1, c.z, r.residueId, kg / MATERIALS[r.residueId].density, true);
        }
        this.resetCell(c, this.w.id(c.x, c.y, c.z));
        c.T = T;
        this.events.push({ type: "reaction", id: r.id, x: c.x, y: c.y, z: c.z });
        this.mech.add(key(c.x, c.y, c.z));
      }
      return; // one reaction per block per step
    }
  }

  private finishPartner(p: Cell, r: Reaction) {
    const T = p.T;
    this.w.set(p.x, p.y, p.z, r.partnerBecomesId >= 0 ? r.partnerBecomesId : AIR);
    this.resetCell(p, this.w.id(p.x, p.y, p.z));
    p.T = T;
    this.mech.add(key(p.x, p.y, p.z));
  }

  // ---------- mechanics: falling grains and flowing liquids ----------

  private mechanics() {
    if (!this.mech.size) return;
    const queue = [...this.mech];
    this.mech.clear();
    this.moved.clear();
    let budget = 4000;
    for (const k of queue) {
      if (this.moved.has(k)) {
        this.mech.add(k); // it moved here this tick: look again next tick
        continue;
      }
      if (budget-- <= 0) {
        this.mech.add(k);
        continue;
      }
      const [x, y, z] = unkey(k);
      if (y < 1 || y > 254) continue;
      const id = this.w.id(x, y, z);
      if (id < 0 || this.w.isSplit(x, y, z)) continue;
      if (GRANULAR[id]) this.fall(x, y, z, id);
      else if (STATE[id] === 2) {
        const f = FLOW.get(id);
        if (f && this.tickNo % f.every !== 0) this.mech.add(k);
        else if (f) this.flow(x, y, z, id, f.min);
      }
    }
  }

  /** Blocks that something moved into this tick, so nothing moves twice in one tick. */
  private moved = new Set<number>();

  /** Queues a block and its neighbours for a mechanics check next tick. */
  private poke(x: number, y: number, z: number) {
    this.mech.add(key(x, y, z));
    for (const [dx, dy, dz] of NB) this.mech.add(key(x + dx, y + dy, z + dz));
  }

  /** Moves a cell's simulated state along with the block it describes. */
  private moveCell(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number) {
    this.moved.add(key(tx, ty, tz));
    const a = this.cells.get(key(fx, fy, fz));
    const b = this.cells.get(key(tx, ty, tz));
    this.cells.delete(key(fx, fy, fz));
    this.cells.delete(key(tx, ty, tz));
    if (a) {
      a.x = tx; a.y = ty; a.z = tz;
      this.cells.set(key(tx, ty, tz), a);
    }
    if (b) {
      b.x = fx; b.y = fy; b.z = fz;
      this.cells.set(key(fx, fy, fz), b);
    }
  }

  /** Moves `amount` of liquid into a block that holds `have` of it, mixing the heat it carries. */
  private pour(sx: number, sy: number, sz: number, tx: number, ty: number, tz: number, id: number, have: number, amount: number) {
    const Ts = this.T(sx, sy, sz);
    const Tt = have > 0 ? this.T(tx, ty, tz) : Ts;
    this.w.set(tx, ty, tz, id, have + amount);
    const c = this.cell(tx, ty, tz);
    if (c) c.T = (have * Tt + amount * Ts) / (have + amount);
  }

  private passable(id: number) {
    return id === AIR || (id >= 0 && STATE[id] !== 1);
  }

  private fall(x: number, y: number, z: number, id: number) {
    const below = this.w.id(x, y - 1, z);
    if (below >= 0 && this.passable(below) && !this.w.isSplit(x, y - 1, z)) {
      const lvl = this.w.level(x, y - 1, z);
      this.w.set(x, y - 1, z, id);
      this.w.set(x, y, z, below, below === AIR ? 1 : lvl); // sand sinks, and the water it displaces moves up
      this.moveCell(x, y, z, x, y - 1, z);
      this.poke(x, y - 1, z);
      this.poke(x, y, z);
      return;
    }
    // Slide off piles steeper than 45°, in a random direction.
    const dirs = NB.filter((d) => d[1] === 0).sort(() => Math.random() - 0.5);
    for (const [dx, , dz] of dirs) {
      const side = this.w.id(x + dx, y, z + dz), sideBelow = this.w.id(x + dx, y - 1, z + dz);
      if (side === AIR && sideBelow >= 0 && this.passable(sideBelow) && !this.w.isSplit(x + dx, y - 1, z + dz)) {
        this.w.set(x + dx, y, z + dz, id);
        this.w.set(x, y, z, AIR);
        this.moveCell(x, y, z, x + dx, y, z + dz);
        this.poke(x + dx, y, z + dz);
        this.poke(x, y, z);
        return;
      }
    }
  }

  /**
   * Cellular-automaton liquid. It falls into the space below, then levels
   * out sideways until it is a thin film (`min`). Total volume is
   * conserved, except that undisturbed water at or below sea level refills
   * itself, standing in for the ocean behind it.
   */
  private flow(x: number, y: number, z: number, id: number, min: number) {
    let L = this.w.level(x, y, z);
    const start = L;
    const below = this.w.id(x, y - 1, z);
    if (below === AIR || (below >= 0 && STATE[below] === 0)) {
      if (this.w.isSplit(x, y - 1, z)) return;
      this.w.set(x, y - 1, z, id, L);
      this.w.set(x, y, z, AIR);
      this.moveCell(x, y, z, x, y - 1, z);
      this.poke(x, y - 1, z);
      this.poke(x, y, z);
      return;
    }
    if (below === id) {
      const lb = this.w.level(x, y - 1, z);
      if (lb < 1) {
        const t = Math.min(L, 1 - lb);
        this.pour(x, y, z, x, y - 1, z, id, lb, t);
        L -= t;
        this.mech.add(key(x, y - 1, z));
      }
    }
    if (L > min) {
      const targets: [number, number, number][] = [];
      for (const [dx, , dz] of NB.filter((d) => d[1] === 0)) {
        const n = this.w.id(x + dx, y, z + dz);
        if (this.w.isSplit(x + dx, y, z + dz)) continue;
        if (n === AIR || (n >= 0 && STATE[n] === 0)) targets.push([x + dx, z + dz, 0]);
        else if (n === id) {
          const ln = this.w.level(x + dx, y, z + dz);
          if (ln < L - 0.01) targets.push([x + dx, z + dz, ln]);
        }
      }
      // Water spreads towards drops first, like a real spill.
      for (const [nx, nz, ln] of targets) {
        if (L <= min) break;
        const share = Math.min((L - ln) / (targets.length + 1), L - min);
        if (share < 0.004) continue;
        L -= share;
        this.pour(x, y, z, nx, y, nz, id, ln, share);
        this.mech.add(key(nx, y, nz));
      }
    }
    // The sea: undisturbed water at or below sea level next to this block keeps it topped up.
    if (L < 1 && id === WATER && y <= this.w.seaLevel) {
      for (const [dx, , dz] of NB.filter((d) => d[1] === 0))
        if (this.w.id(x + dx, y, z + dz) === WATER && this.w.level(x + dx, y, z + dz) >= 1 && !this.mech.has(key(x + dx, y, z + dz))) {
          L = 1;
          break;
        }
    }
    if (Math.abs(L - start) > 1e-4) {
      if (L <= 0.01) this.w.set(x, y, z, AIR);
      else this.w.set(x, y, z, id, L);
      this.mech.add(key(x, y, z));
      for (const [dx, dy, dz] of NB) this.mech.add(key(x + dx, y + dy, z + dz));
    }
  }

  // ---------- views and saving ----------

  /** Hot or burning blocks, for the glow and flame effects. */
  *hotCells(minT = 798): Generator<Cell> {
    for (const c of this.cells.values()) if (STATE[c.mat] !== 0 && (c.T >= minT || c.burning)) yield c;
  }

  serialize(): [number, number, number[] | null, number, number, boolean, string | null, number, number, [number, number][]?][] {
    return [...this.cells.entries()].map(([k, c]) => {
      const row: [number, number, number[] | null, number, number, boolean, string | null, number, number, [number, number][]?] = [
        k, c.T, c.gas ? [...c.gas] : null, c.latent, c.fuel, c.burning, c.rxn, c.progress, c.consumed,
      ];
      if (c.vapour?.size) row.push([...c.vapour]);
      return row;
    });
  }

  load(data: ReturnType<Simulation["serialize"]>) {
    for (const [k, T, gas, latent, fuel, burning, rxn, progress, consumed, vapour] of data) {
      const [x, y, z] = unkey(k);
      const c = new Cell(x, y, z, -2, T);
      if (gas) {
        // Saves from before a gas was added: fill the new ones with ambient air.
        const amb = ambientGas(T);
        c.gas = Float64Array.from({ length: NG }, (_, i) => gas[i] ?? amb[i]);
      }
      if (vapour?.length) c.vapour = new Map(vapour);
      Object.assign(c, { latent, fuel, burning, rxn, progress, consumed });
      this.cells.set(k, c);
    }
  }
}

const AIR_REACTIONS = REACTIONS.filter((r) => r.kind === "air");
export { REACTION_BY_ID, key as cellKey };
