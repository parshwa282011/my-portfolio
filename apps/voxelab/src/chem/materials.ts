import raw from "./data/materials.json";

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
}

export const MATERIALS: readonly Material[] = raw as Material[];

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
