import { MATERIALS, kelvinToC, maybeMatId } from "../chem/materials";
import { COMBUSTION, REACTION_BY_ID } from "../chem/reactions";
import type { SimEvent } from "../sim/sim";

export interface JournalEntry {
  key: string;
  title: string;
  equation?: string;
  text: string;
  /** In-game time it was first seen (ms since epoch). */
  at: number;
}

const name = (key: string) => MATERIALS[maybeMatId(key)]?.name ?? key;

/** Turns a simulation event into a journal entry, or null if it isn't worth one. */
export function describeEvent(e: SimEvent): Omit<JournalEntry, "at"> | null {
  switch (e.type) {
    case "reaction": {
      const r = REACTION_BY_ID.get(e.id);
      if (!r) return null;
      return { key: `r:${r.id}`, title: r.name, equation: r.equation, text: r.explain };
    }
    case "ignite": {
      const id = maybeMatId(e.id);
      const comb = COMBUSTION.get(id);
      const m = MATERIALS[id];
      const nm = m?.name ?? e.id;
      return {
        key: `fire:${e.id}`,
        title: `Fire: ${nm.toLowerCase()}`,
        equation: comb?.complete.equation,
        text:
          `${nm} ignite${nm.endsWith("s") ? "" : "s"} at about ${m?.ignitionPoint ? kelvinToC(m.ignitionPoint) : "a few hundred °C"}. ` +
          (comb?.complete.explain ?? "Burning is fast oxidation: fuel combines with oxygen from the air and releases heat."),
      };
    }
    case "extinguish":
      if (e.id === "water")
        return {
          key: "ext:water",
          title: "Water puts out fire",
          text: "Water soaks up a lot of heat to warm and boil (2.26 MJ per kg of steam), cooling the fuel below its ignition point, and the steam pushes oxygen away.",
        };
      if (e.id === "oxygen")
        return {
          key: "ext:oxygen",
          title: "A fire suffocates",
          text: "A fire needs oxygen. Once the air around it falls below about 10–15 % O₂, flames can't sustain themselves. A sealed room fills with CO₂ and poisonous CO instead.",
        };
      return null;
    case "melt": {
      const id = maybeMatId(e.id);
      const m = MATERIALS[id];
      return {
        key: `melt:${e.id}`,
        title: `${name(e.id)} melts`,
        text: `${name(e.id)} melts at ${m?.meltingPoint ? kelvinToC(m.meltingPoint) : "high temperature"}. Melting soaks up latent heat${m?.latentFusion ? ` (${(m.latentFusion / 1000).toFixed(0)} kJ/kg)` : ""} without warming the material, so it stays at its melting point until it is all liquid.`,
      };
    }
    case "freeze":
      return {
        key: `freeze:${e.id}`,
        title: `${name(e.id)} solidifies`,
        text: `The liquid gave up its latent heat and set solid as ${name(e.id).toLowerCase()}.`,
      };
    case "condense":
      return {
        key: `condense:${e.id}`,
        title: `${name(e.id)} condenses`,
        text: `Vapour cooled below its boiling point and condensed back into ${name(e.id).toLowerCase()}. Distillation and zinc smelting both work this way: boil a substance off, then collect it somewhere cooler.`,
      };
    case "boil":
      if (e.id !== "water") {
        const m = MATERIALS[maybeMatId(e.id)];
        return {
          key: `boil:${e.id}`,
          title: `${name(e.id).replace(/^(Molten|Liquid) /, "")} boils`,
          text: `It boils at ${m?.boilingPoint ? kelvinToC(m.boilingPoint) : "high temperature"}. The vapour drifts away in the hot air and condenses wherever it cools.`,
        };
      }
      return {
        key: "boil:water",
        title: "Water boils",
        text: "At 100 °C (at sea-level pressure) water's vapour pressure equals the air's, so bubbles of steam can form inside it. Every kilogram takes 2.26 MJ to turn into steam, five times what it took to heat it from freezing.",
      };
  }
  return null;
}

export class Journal {
  entries = new Map<string, JournalEntry>();

  /** Records an event. Returns the new entry the first time something is discovered. */
  record(e: SimEvent): JournalEntry | null {
    const d = describeEvent(e);
    if (!d || this.entries.has(d.key)) return null;
    const entry = { ...d, at: Date.now() };
    this.entries.set(d.key, entry);
    return entry;
  }

  serialize(): JournalEntry[] {
    return [...this.entries.values()];
  }

  load(list: JournalEntry[] | undefined) {
    this.entries.clear();
    for (const e of list ?? []) this.entries.set(e.key, e);
  }
}
