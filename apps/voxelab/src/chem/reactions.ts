import raw from "./data/reactions.json";
import { MATERIALS, maybeMatId } from "./materials";
import { parseFormula } from "./formula";
import { G, type Gas } from "./gases";

/**
 * Reaction kinds:
 * - thermal: the block breaks down when hot (calcination, clay firing).
 * - gas: the block reacts with gases in the air around it (rusting in air, mortar setting).
 * - contact: the block reacts with a touching block, its partner (smelting, slaking).
 * - air: a reaction inside an air cell (CO burning).
 * - combustion: handled by the fire model; listed here for stoichiometry and the journal.
 */
export type ReactionKind = "thermal" | "gas" | "contact" | "air" | "combustion";

export interface ReactionDef {
  id: string;
  name: string;
  kind: ReactionKind;
  variant?: "incomplete";
  equation: string;
  explain: string;
  primary: string;
  alsoPrimary?: string[];
  n: number;
  becomes: string | null;
  m: number;
  partners?: string[];
  pn?: number;
  partnerBecomes?: string | null;
  residue?: { key: string; n: number };
  gasIn?: Partial<Record<Gas, number>>;
  gasOut?: Partial<Record<Gas, number>>;
  /** kJ per reaction as written. Negative releases heat. */
  dH: number;
  /** Arrhenius pre-factor (fraction of the block per second) and activation energy (kJ/mol). */
  A?: number;
  Ea?: number;
  minT: number;
  maxT?: number;
  /** Only runs when the surrounding air has less oxygen than this (pyrolysis). */
  maxO2?: number;
}

export interface Reaction extends ReactionDef {
  primaryIds: number[];
  becomesId: number; // -1 for nothing (air)
  partnerIds: number[];
  partnerBecomesId: number;
  residueId: number;
  gasInArr: [number, number][];
  gasOutArr: [number, number][];
}

export const REACTIONS: Reaction[] = (raw as ReactionDef[]).map((r) => ({
  ...r,
  primaryIds: [r.primary, ...(r.alsoPrimary ?? [])].map(maybeMatId).filter((i) => i >= 0),
  becomesId: r.becomes ? maybeMatId(r.becomes) : -1,
  partnerIds: (r.partners ?? []).map(maybeMatId),
  partnerBecomesId: r.partnerBecomes ? maybeMatId(r.partnerBecomes) : -1,
  residueId: r.residue ? maybeMatId(r.residue.key) : -1,
  gasInArr: Object.entries(r.gasIn ?? {}).map(([g, n]) => [G[g as Gas], n as number]),
  gasOutArr: Object.entries(r.gasOut ?? {}).map(([g, n]) => [G[g as Gas], n as number]),
}));

export const REACTION_BY_ID = new Map(REACTIONS.map((r) => [r.id, r]));

/** Non-combustion reactions, indexed by the material that converts. */
export const REACTIONS_BY_PRIMARY = new Map<number, Reaction[]>();
for (const r of REACTIONS) {
  if (r.kind === "combustion") continue;
  for (const id of r.primaryIds) {
    if (!REACTIONS_BY_PRIMARY.has(id)) REACTIONS_BY_PRIMARY.set(id, []);
    REACTIONS_BY_PRIMARY.get(id)!.push(r);
  }
}

/** Complete and incomplete combustion for each fuel material. */
export const COMBUSTION = new Map<number, { complete: Reaction; incomplete?: Reaction }>();
for (const r of REACTIONS) {
  if (r.kind !== "combustion") continue;
  for (const id of r.primaryIds) {
    const e = COMBUSTION.get(id) ?? ({} as { complete: Reaction; incomplete?: Reaction });
    if (r.variant === "incomplete") e.incomplete = r;
    else e.complete = r;
    COMBUSTION.set(id, e);
  }
}

const speciesOf = (key: string) => {
  const id = maybeMatId(key);
  const s = id >= 0 ? MATERIALS[id].species : undefined;
  if (!s) throw new Error(`Material ${key} has no species formula`);
  return s;
};

/** Atom counts on each side, for checking that a reaction is balanced. */
export function atomBalance(r: ReactionDef): { left: Map<string, number>; right: Map<string, number> } {
  const left = new Map<string, number>(), right = new Map<string, number>();
  const add = (side: Map<string, number>, formula: string, k: number) => {
    for (const [el, c] of parseFormula(formula)) side.set(el, (side.get(el) ?? 0) + c * k);
  };
  if (r.primary !== "air") add(left, speciesOf(r.primary), r.n);
  if (r.partners?.length) add(left, speciesOf(r.partners[0]), r.pn ?? 1);
  for (const [g, n] of Object.entries(r.gasIn ?? {})) add(left, g, n as number);
  if (r.becomes && r.becomes !== "air") add(right, speciesOf(r.becomes), r.m);
  if (r.partnerBecomes) add(right, speciesOf(r.partnerBecomes), r.pn ?? 1);
  if (r.residue) add(right, speciesOf(r.residue.key), r.residue.n);
  for (const [g, n] of Object.entries(r.gasOut ?? {})) add(right, g, n as number);
  return { left, right };
}
