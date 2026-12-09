import { AIR, MATERIALS, type Material } from "../chem/materials";
import { BITS, BITS3, BIT_VOLUME, bidx } from "../engine/world/constants";

/**
 * Tools have no recipes. A tool is whatever you carve, and its type comes
 * from the shape and material of the piece:
 *  - a fist-sized rounded stone is a hammerstone;
 *  - a thin, hard sliver is a blade;
 *  - a long thin piece of wood is a digging stick, and so on.
 * How well it works follows from the physics: what it's made of (hardness),
 * how heavy it is, and how sharp its thinnest edge is.
 */
export type ToolType = "hammerstone" | "blade" | "handaxe" | "stick" | "club" | "spade" | "chunk";

export interface ToolInfo {
  type: ToolType;
  name: string;
  /** Mohs hardness of the working edge. */
  hardness: number;
  massKg: number;
  /** Bounding box in bits, longest first. */
  dims: [number, number, number];
  /** 1 = an ordinary edge; higher for materials that fracture to razor edges (flint, quartz). */
  sharpness: number;
}

export type Item =
  | { kind: "material"; id: number; kg: number }
  | { kind: "piece"; id: number; bits: Uint16Array; count: number; kg: number; tool: ToolInfo };

export const HAND_HARDNESS = 2.5; // a fingernail

/** Soft limit (starts slowing you) and hard limit for what you can carry, in kg. */
export const CARRY_COMFORT = 25;
export const CARRY_MAX = 80;

export const bitsMassKg = (id: number, bits: number) => bits * BIT_VOLUME * MATERIALS[id].density;

const TYPE_LABEL: Record<ToolType, string> = {
  hammerstone: "hammerstone",
  blade: "blade",
  handaxe: "hand axe",
  stick: "digging stick",
  club: "club",
  spade: "spade",
  chunk: "piece",
};

const isWood = (m: Material) => m.key.endsWith("_log");
const isMetal = (m: Material) => m.category === "alloy" || (m.category === "element" && m.thermalConductivity > 30);
/** Fine-grained, glassy materials break with conchoidal fracture and leave very sharp edges. */
const KEEN = new Set(["flint", "quartz", "glass", "basalt"]);

/** Works out what tool, if any, a carved piece is. */
export function analyzePiece(bits: Uint16Array, id: number): ToolInfo {
  let n = 0;
  const lo = [BITS, BITS, BITS], hi = [-1, -1, -1];
  for (let y = 0; y < BITS; y++)
    for (let z = 0; z < BITS; z++)
      for (let x = 0; x < BITS; x++) {
        if (bits[bidx(x, y, z)] === AIR) continue;
        n++;
        const p = [x, y, z];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a], p[a]);
          hi[a] = Math.max(hi[a], p[a]);
        }
      }
  const dims = [0, 1, 2].map((a) => (n ? hi[a] - lo[a] + 1 : 0)).sort((a, b) => b - a) as [number, number, number];
  const [L, W, T] = dims;
  const m = MATERIALS[id];
  const massKg = bitsMassKg(id, n);
  const hard = m.mohs >= 5 || isMetal(m);
  let type: ToolType = "chunk";
  // One bit is 6.25 cm, so hand tools are only a few bits across, like the real things.
  if (isWood(m)) {
    if (W >= 3 && T === 1 && L >= 5) type = "spade";
    else if (L >= 6 && W === 1) type = "stick";
    else if (L >= 6 && W <= 2) type = "club";
  } else if (m.state === "solid") {
    if (hard && T === 1 && W <= 2 && L >= 2 && L <= 5) type = "blade";
    else if (hard && T <= 2 && W >= 2 && W <= 3 && L >= 3 && L <= 6 && n >= 6) type = "handaxe";
    else if (L <= 3 && L / T <= 2 && n >= 2) type = "hammerstone";
  }
  const sharpness = isMetal(m) ? 1.2 : KEEN.has(m.key) ? 1.5 : hard ? 0.8 : 0.5;
  const name = `${m.name.replace(/ \(.*\)$/, "").replace(/ wood$/, "")} ${TYPE_LABEL[type]}`;
  return { type, name, hardness: m.mohs, massKg, dims, sharpness };
}

type TargetClass = "loose" | "wood" | "rock";

export function targetClass(m: Material): TargetClass {
  if (m.granular || m.toughness <= 1) return "loose";
  if (m.category === "organic") return "wood";
  return "rock";
}

/** Bits per second, at toughness 1, for each tool on each kind of target. */
const RATES: Record<ToolType | "hand", Record<TargetClass, number>> = {
  hand: { loose: 24, wood: 0, rock: 0 },
  stick: { loose: 60, wood: 0, rock: 0 },
  spade: { loose: 140, wood: 0, rock: 0 },
  club: { loose: 30, wood: 4, rock: 6 },
  hammerstone: { loose: 40, wood: 6, rock: 30 },
  blade: { loose: 20, wood: 40, rock: 4 },
  handaxe: { loose: 45, wood: 70, rock: 16 },
  chunk: { loose: 30, wood: 3, rock: 10 },
};

export interface WorkResult {
  ok: boolean;
  /** Bits removed per second. */
  rate: number;
  reason?: string;
}

/**
 * How fast a tool (or a bare hand when `tool` is null) removes material.
 * Two physical rules decide it. Cutting and scraping only work if the tool
 * is harder than the target (the Mohs scale is literally a scratch test).
 * Crushing tools can break slightly harder rock if they are heavy enough.
 */
export function workRate(tool: ToolInfo | null, target: Material): WorkResult {
  const cls = targetClass(target);
  const type = tool?.type ?? "hand";
  const hardness = tool ? tool.hardness : HAND_HARDNESS;
  let rate = RATES[type][cls];
  if (cls === "rock" && target.mohs <= 2 && rate < 6) rate = 6; // chalky, crumbly rock
  const crushing = type === "hammerstone" || type === "club" || type === "chunk";
  const toolName = tool ? tool.name : "Bare hands";

  if (cls !== "loose") {
    const needed = crushing ? target.mohs - 1.5 : target.mohs;
    if (hardness < needed || rate === 0) {
      const what = cls === "wood" ? "wood fibres" : `${target.name} (Mohs ${target.mohs})`;
      const hint = cls === "wood" ? "Sharpen a hard stone, like flint, into a blade." : "Use a harder hammerstone.";
      return { ok: false, rate: 0, reason: `${toolName} can't break ${what}. ${hint}` };
    }
  }
  if (rate === 0) return { ok: false, rate: 0, reason: `${toolName} can't work ${target.name}.` };
  if (tool) {
    if (crushing) rate *= Math.min(2.5, Math.max(0.5, Math.sqrt(tool.massKg / 0.5)));
    else rate *= tool.sharpness;
  }
  return { ok: true, rate: rate / Math.max(0.2, target.toughness) };
}

/** Seconds to remove a set of bits ({material → count}); Infinity if any of them can't be worked. */
export function workTime(tool: ToolInfo | null, removed: Map<number, number>): { seconds: number; reason?: string } {
  let t = 0.15;
  for (const [id, n] of removed) {
    if (id === AIR) continue;
    const r = workRate(tool, MATERIALS[id]);
    if (!r.ok) return { seconds: Infinity, reason: r.reason };
    t += n / r.rate;
  }
  return { seconds: t };
}

/**
 * Flood-fills the connected piece of one material that contains bit
 * (x, y, z) in a block. `attachedAt(x, y, z)` says whether a boundary bit
 * is fused to the same material in the next block. Pieces resting on a
 * different material are loose; pieces still joined to the same rock or
 * log are attached.
 */
export function extractPiece(
  bits: Uint16Array,
  x: number, y: number, z: number,
  attachedAt: (x: number, y: number, z: number, id: number) => boolean,
): { piece: Uint16Array; mask: Uint16Array; count: number; attached: boolean; id: number } {
  const id = bits[bidx(x, y, z)];
  const piece = new Uint16Array(BITS3);
  if (id === AIR) return { piece, mask: piece, count: 0, attached: false, id };
  const seen = new Uint8Array(BITS3);
  const stack = [bidx(x, y, z)];
  seen[stack[0]] = 1;
  let count = 0, attached = false;
  while (stack.length) {
    const i = stack.pop()!;
    piece[i] = id;
    count++;
    const px = i & 15, pz = (i >> 4) & 15, py = i >> 8;
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const nx = px + dx, ny = py + dy, nz = pz + dz;
      if (nx < 0 || ny < 0 || nz < 0 || nx >= BITS || ny >= BITS || nz >= BITS) {
        if (!attached && attachedAt(nx, ny, nz, id)) attached = true;
        continue;
      }
      const j = bidx(nx, ny, nz);
      if (seen[j] || bits[j] !== id) continue;
      seen[j] = 1;
      stack.push(j);
    }
  }
  return { piece: normalizePiece(piece), mask: piece, count, attached, id };
}

/** Moves a piece so it starts at the grid origin. */
export function normalizePiece(bits: Uint16Array): Uint16Array {
  const lo = [BITS, BITS, BITS];
  for (let i = 0; i < BITS3; i++) {
    if (!bits[i]) continue;
    lo[0] = Math.min(lo[0], i & 15);
    lo[1] = Math.min(lo[1], i >> 8);
    lo[2] = Math.min(lo[2], (i >> 4) & 15);
  }
  const out = new Uint16Array(BITS3);
  for (let i = 0; i < BITS3; i++) {
    if (!bits[i]) continue;
    out[bidx((i & 15) - lo[0], (i >> 8) - lo[1], ((i >> 4) & 15) - lo[2])] = bits[i];
  }
  return out;
}

export function pieceSize(bits: Uint16Array): [number, number, number] {
  const hi = [0, 0, 0];
  for (let i = 0; i < BITS3; i++) {
    if (!bits[i]) continue;
    hi[0] = Math.max(hi[0], (i & 15) + 1);
    hi[1] = Math.max(hi[1], (i >> 8) + 1);
    hi[2] = Math.max(hi[2], ((i >> 4) & 15) + 1);
  }
  return hi as [number, number, number];
}

export function makePiece(bits: Uint16Array, id: number, count: number): Item {
  const tool = analyzePiece(bits, id);
  return { kind: "piece", id, bits, count, kg: tool.massKg, tool };
}

export function itemName(it: Item): string {
  return it.kind === "material" ? MATERIALS[it.id].name : it.tool.name;
}

export function formatKg(kg: number): string {
  if (kg >= 100) return `${Math.round(kg)} kg`;
  if (kg >= 1) return `${kg.toFixed(1)} kg`;
  return `${Math.round(kg * 1000)} g`;
}

/** Slots 0–8 are the hotbar. */
export class Inventory {
  slots: (Item | null)[] = new Array(36).fill(null);

  get totalKg(): number {
    return this.slots.reduce((s, it) => s + (it ? it.kg : 0), 0);
  }

  /** Walking speed multiplier for the load you're carrying. */
  get speedFactor(): number {
    const kg = this.totalKg;
    if (kg <= CARRY_COMFORT) return 1;
    return Math.max(0.35, 1 - ((kg - CARRY_COMFORT) / (CARRY_MAX - CARRY_COMFORT)) * 0.65);
  }

  canCarry(kg: number): boolean {
    return this.totalKg + kg <= CARRY_MAX + 1e-9;
  }

  addMaterial(id: number, kg: number): boolean {
    const existing = this.slots.find((s) => s?.kind === "material" && s.id === id);
    if (existing) {
      existing.kg += kg;
      return true;
    }
    const empty = this.firstEmpty();
    if (empty < 0) return false;
    this.slots[empty] = { kind: "material", id, kg };
    return true;
  }

  add(item: Item, prefer = -1): boolean {
    if (item.kind === "material") return this.addMaterial(item.id, item.kg);
    const i = prefer >= 0 && !this.slots[prefer] ? prefer : this.firstEmpty();
    if (i < 0) return false;
    this.slots[i] = item;
    return true;
  }

  /** Removes `kg` of a material from slot `i`. Returns false if there isn't enough. */
  takeMaterial(i: number, kg: number): boolean {
    const s = this.slots[i];
    if (!s || s.kind !== "material" || s.kg + 1e-9 < kg) return false;
    s.kg -= kg;
    if (s.kg < 1e-6) this.slots[i] = null;
    return true;
  }

  firstEmpty(): number {
    // Fill the hotbar first, then the backpack.
    return this.slots.findIndex((s) => s === null);
  }
}
