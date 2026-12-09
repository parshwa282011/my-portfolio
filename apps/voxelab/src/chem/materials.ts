import raw from "./data/materials.json";
import elementData from "./data/elements.json";

export type MatterState = "solid" | "liquid" | "gas";

/** One real-world material. Temperatures are in kelvin and the rest is SI. */
export interface Material {
  id: number;
  key: string;
  name: string;
  formula: string;
  state: MatterState;
  color: string;
  opacity?: number;
  /** Mohs scratch hardness, for information. */
  mohs: number;
  /** Mining resistance on a 0–10 scale; used for break time. */
  toughness: number;
  density: number;
  meltingPoint: number | null;
  boilingPoint: number | null;
  decomposesAt?: number;
  ignitionPoint?: number;
  heatCapacity: number;
  thermalConductivity: number;
  flammable: boolean;
  granular?: boolean;
  emissive?: boolean;
  category: string;
  description: string;
  /** ASCII formula of one formula unit, used for stoichiometry (e.g. "CaCO3"). */
  species?: string;
  /** J/kg. */
  latentFusion?: number;
  latentVaporization?: number;
  /** How it burns. burnRate is mass lost per exposed face, in kg/(m²·s). */
  fire?: { flameTemp: number; burnRate: number; heatOfCombustion: number; residue: string | null };
  /** The chemical element this material is, if it is one. */
  element?: Element;
  /** What it melts into, and what it freezes back into (keys). */
  liquidForm?: string;
  solidForm?: string;
  /** Freezing gives `solidForm`, but melting that doesn't give this back (molten sand freezes into glass). */
  oneWay?: boolean;
}

/** One element of the periodic table. Physical data is at 1 atm; missing for elements never made in bulk. */
export interface Element {
  Z: number;
  symbol: string;
  name: string;
  /** Standard atomic weight, g/mol. */
  mass: number;
  category: string;
  phase: MatterState;
  density?: number;
  meltingPoint?: number;
  boilingPoint?: number;
  heatCapacity?: number;
  thermalConductivity?: number;
  color: string;
  mohs: number;
  /** Whether it exists in bulk, solid or liquid, at room temperature (so it can be a block). */
  bulk: boolean;
  note?: string;
  why?: string;
}

export const ELEMENTS: readonly Element[] = elementData as Element[];

/**
 * Builds the material list: the hand-written materials, then a block for
 * every element that exists in bulk, then the other phase of anything that
 * can melt or freeze and doesn't have one written by hand. New entries are
 * only ever appended, so saved worlds keep their IDs.
 */
function buildMaterials(): Material[] {
  const list: Material[] = (raw as Material[]).map((m) => ({ ...m }));
  const byKey = new Map(list.map((m) => [m.key, m]));
  const add = (m: Omit<Material, "id">) => {
    const full = { ...m, id: list.length } as Material;
    list.push(full);
    byKey.set(full.key, full);
    return full;
  };
  const molar = (e: Element) => e.mass / 1000;

  // Hand-written phase pairs.
  const pairs: [string, string, boolean?][] = [
    ["ice", "water"], ["snow", "water", true], ["iron", "molten_iron"], ["copper", "molten_copper"], ["tin", "molten_tin"],
    ["gold", "molten_gold"], ["bronze", "molten_bronze"], ["halite", "molten_salt"], ["sulfur", "molten_sulfur"],
    ["aluminium", "molten_aluminium"], ["glass", "molten_glass"], ["sand", "molten_glass", true], ["quartz", "molten_glass", true],
    ["flint", "molten_glass", true], ["basalt", "lava"], ["granite", "lava", true], ["obsidian", "lava", true],
  ];
  for (const [s, l, oneWay] of pairs) {
    const sm = byKey.get(s), lm = byKey.get(l);
    if (!sm || !lm) continue;
    sm.liquidForm = l;
    if (oneWay) sm.oneWay = true;
    else lm.solidForm ??= s;
    lm.boilingPoint ??= sm.boilingPoint;
    lm.latentVaporization ??= sm.latentVaporization;
  }

  // Elements: link the ones already written by hand, and add a block for the rest that exist in bulk.
  const named: Record<string, string> = { Fe: "iron", Cu: "copper", Sn: "tin", Au: "gold", Al: "aluminium", S: "sulfur" };
  const special: Record<string, { key: string; name: string; formula?: string }> = {
    C: { key: "graphite", name: "Graphite", formula: "C" },
    P: { key: "red_phosphorus", name: "Red phosphorus", formula: "P" },
  };
  for (const e of ELEMENTS) {
    const existing = named[e.symbol] ? byKey.get(named[e.symbol]) : undefined;
    if (existing) {
      existing.element = e;
      continue;
    }
    if (!e.bulk || e.phase === "gas") continue;
    const sp = special[e.symbol];
    const metal = /metal|lanthanide|actinide/.test(e.category);
    const M = molar(e);
    add({
      key: sp?.key ?? e.name.toLowerCase(),
      name: sp?.name ?? e.name,
      formula: sp?.formula ?? e.symbol,
      state: e.phase,
      color: e.color,
      mohs: e.mohs,
      toughness: Math.max(0.3, Math.min(9, e.mohs * 1.1 + (metal ? 1 : 0))),
      density: e.density!,
      meltingPoint: e.meltingPoint ?? null,
      boilingPoint: e.boilingPoint ?? null,
      heatCapacity: e.heatCapacity!,
      thermalConductivity: e.thermalConductivity!,
      flammable: false,
      category: "element",
      description: e.note ?? `Element ${e.Z}, ${e.category}${metal ? "" : ""}.`,
      species: e.symbol,
      // Richards' rule (ΔS of melting ≈ 9.6 J/(mol·K)) and Trouton's rule (ΔS of boiling ≈ 100 J/(mol·K) for metals).
      latentFusion: e.meltingPoint ? (9.6 * e.meltingPoint) / M : undefined,
      latentVaporization: e.boilingPoint ? (100 * e.boilingPoint) / M : undefined,
      element: e,
    });
  }

  // The other phase of every element block: molten metal, or frozen mercury and bromine.
  // Most elements shrink when they freeze; silicon, germanium, gallium and bismuth expand, like water.
  const liquidDenser: Record<string, number> = { Si: 1.1, Ge: 1.05, Ga: 1.03, Bi: 1.03 };
  for (const m of [...list]) {
    const e = m.element;
    if (!e || !m.meltingPoint) continue;
    if (m.state === "solid" && !m.liquidForm) {
      const hot = m.meltingPoint > 800;
      const l = add({
        key: `molten_${m.key}`,
        name: `${hot ? "Molten" : "Liquid"} ${m.name.toLowerCase()}`,
        formula: `${m.formula}(l)`,
        state: "liquid",
        color: m.color,
        mohs: 0,
        toughness: 1,
        density: Math.round(m.density * (liquidDenser[e.symbol] ?? 0.94)),
        meltingPoint: m.meltingPoint,
        boilingPoint: m.boilingPoint,
        heatCapacity: m.heatCapacity * 1.1,
        thermalConductivity: m.thermalConductivity * 0.5,
        flammable: false,
        emissive: hot,
        category: hot ? "molten" : "liquid metal",
        description: `${m.name} above its melting point (${Math.round(m.meltingPoint - 273.15)} °C). It flows, and freezes back into solid ${m.name.toLowerCase()} as it cools.`,
        species: m.species,
        latentFusion: m.latentFusion,
        latentVaporization: m.latentVaporization,
        element: e,
        solidForm: m.key,
      });
      m.liquidForm = l.key;
    } else if (m.state === "liquid" && !m.solidForm) {
      const s = add({
        key: `frozen_${m.key}`,
        name: `Frozen ${m.name.toLowerCase()}`,
        formula: `${m.formula}(s)`,
        state: "solid",
        color: m.color,
        mohs: 1.5,
        toughness: 1.5,
        density: Math.round(m.density * 1.05),
        meltingPoint: m.meltingPoint,
        boilingPoint: m.boilingPoint,
        heatCapacity: m.heatCapacity,
        thermalConductivity: m.thermalConductivity * 2,
        flammable: false,
        category: "element",
        description: `${m.name} below its freezing point (${Math.round(m.meltingPoint - 273.15)} °C).`,
        species: m.species,
        latentFusion: m.latentFusion,
        latentVaporization: m.latentVaporization,
        element: e,
        liquidForm: m.key,
      });
      m.solidForm = s.key;
    }
  }
  return list;
}

export const MATERIALS: readonly Material[] = buildMaterials();

const byKey = new Map(MATERIALS.map((m) => [m.key, m]));

/** Look up a material ID by key. An unknown key throws, which catches typos early. */
export function matId(key: string): number {
  const m = byKey.get(key);
  if (!m) throw new Error(`Unknown material: ${key}`);
  return m.id;
}

export const AIR = 0;

/** Lookup tables indexed by material ID, for hot loops (meshing, collision). */
export const SOLID = new Uint8Array(MATERIALS.length);
export const LIQUID = new Uint8Array(MATERIALS.length);
/** 1 when you can see through the material, so neighbouring faces must still be drawn. */
export const TRANSLUCENT = new Uint8Array(MATERIALS.length);
/** RGBA per material, 0–255. */
export const RGBA = new Uint8Array(MATERIALS.length * 4);

for (const m of MATERIALS) {
  SOLID[m.id] = m.state === "solid" ? 1 : 0;
  LIQUID[m.id] = m.state === "liquid" ? 1 : 0;
  TRANSLUCENT[m.id] = m.id === AIR || (m.opacity !== undefined && m.opacity < 1) ? 1 : 0;
  const hex = parseInt(m.color.slice(1), 16);
  RGBA[m.id * 4] = (hex >> 16) & 255;
  RGBA[m.id * 4 + 1] = (hex >> 8) & 255;
  RGBA[m.id * 4 + 2] = hex & 255;
  RGBA[m.id * 4 + 3] = Math.round((m.opacity ?? 1) * 255);
}

/** Look up a material ID by key, or -1 if there isn't one. */
export function maybeMatId(key: string): number {
  return byKey.get(key)?.id ?? -1;
}

export function kelvinToC(k: number): string {
  return `${Math.round(k - 273.15)} °C`;
}
