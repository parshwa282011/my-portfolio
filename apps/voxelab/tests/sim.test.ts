import { describe, expect, it } from "vitest";
import { AIR, MATERIALS, matId } from "../src/chem/materials";
import { G } from "../src/chem/gases";
import { REACTIONS, atomBalance } from "../src/chem/reactions";
import { molarMass } from "../src/chem/formula";
import { Simulation, type SimWorld } from "../src/sim/sim";

/** A small test world: a map of blocks, with `fill` everywhere else, at a fixed ambient temperature. */
const floor = (w: { set: (x: number, y: number, z: number, id: number) => void }, y: number, r = 3) => {
  for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) w.set(x, y, z, matId("granite"));
};

class TestWorld implements SimWorld {
  blocks = new Map<string, { id: number; level: number }>();
  seaLevel = -100;
  constructor(public fill = AIR, public amb = 293) {}
  id(x: number, y: number, z: number) {
    if (y < 0) return matId("granite");
    return this.blocks.get(`${x},${y},${z}`)?.id ?? this.fill;
  }
  isSplit() { return false; }
  level(x: number, y: number, z: number) { return this.blocks.get(`${x},${y},${z}`)?.level ?? 1; }
  set(x: number, y: number, z: number, id: number, level = 1) { this.blocks.set(`${x},${y},${z}`, { id, level }); }
  setBits(x: number, y: number, z: number, bits: Uint16Array) {
    // Tests keep it simple: the block becomes its main material.
    let n = 0;
    for (const b of bits) if (b) n++;
    this.set(x, y, z, n ? bits.find((b) => b !== 0)! : AIR);
  }
  ambientT() { return this.amb; }
}

const run = (sim: Simulation, seconds: number, dt = 0.05) => {
  for (let t = 0; t < seconds; t += dt) sim.tick(dt);
};

describe("reaction data", () => {
  it("every reaction is balanced: the same atoms on both sides", () => {
    for (const r of REACTIONS) {
      const { left, right } = atomBalance(r);
      expect([...left].sort(), r.id).toEqual([...right].sort());
    }
  });
  it("molar masses are right", () => {
    expect(molarMass("CaCO3")).toBeCloseTo(0.10009, 4);
    expect(molarMass("Ca(OH)2")).toBeCloseTo(0.07409, 4);
    expect(molarMass("H2O")).toBeCloseTo(0.018015, 5);
  });
});

describe("heat", () => {
  it("conducts between two blocks and conserves energy", () => {
    const w = new TestWorld(matId("granite"));
    const sim = new Simulation(w);
    sim.cell(0, 5, 0)!.T = 600;
    const C = MATERIALS[matId("granite")].density * MATERIALS[matId("granite")].heatCapacity;
    const energy = () => [...sim.cells.values()].reduce((s, c) => s + (c.T - 293) * C, 0);
    const e0 = energy();
    sim.speed = 1000;
    run(sim, 20);
    expect(sim.cell(0, 5, 0)!.T).toBeLessThan(600);
    expect(sim.cells.size).toBeGreaterThan(1);
    expect(Math.abs(energy() - e0) / e0).toBeLessThan(0.02);
  });
  it("melts ice with the real latent heat", () => {
    const w = new TestWorld(AIR, 293);
    w.set(0, 0, 0, matId("granite"));
    w.set(0, 1, 0, matId("ice"));
    const sim = new Simulation(w);
    sim.wake(0, 1, 0);
    const ice = sim.cell(0, 1, 0)!;
    ice.T = 273.15;
    // 917 kg × 334 kJ/kg = 306 MJ: adding 300 MJ isn't enough to melt it…
    sim.addHeat(0, 1, 0, 300e6);
    sim.tick(0.05);
    expect(w.id(0, 1, 0)).toBe(matId("ice"));
    // …but 10 MJ more is.
    sim.addHeat(0, 1, 0, 10e6);
    sim.tick(0.05);
    expect(w.id(0, 1, 0)).toBe(matId("water"));
  });
});

describe("fire", () => {
  it("burns leaves, using oxygen and making CO₂", () => {
    const w = new TestWorld(AIR);
    w.set(0, 10, 0, matId("oak_leaves"));
    const sim = new Simulation(w);
    expect(sim.ignite(0, 10, 0)).toBe(true);
    run(sim, 5);
    const above = sim.gasFractions(0, 11, 0);
    expect(above[G.CO2]).toBeGreaterThan(0.001);
    expect(above[G.O2]).toBeLessThan(0.2074);
    expect(sim.T(0, 11, 0)).toBeGreaterThan(330);
  });
  it("goes out when sealed in a box and the oxygen runs out, and leaves carbon monoxide", () => {
    const stone = matId("granite");
    const w = new TestWorld(stone);
    w.set(0, 5, 0, matId("oak_log"));
    w.set(1, 5, 0, AIR); // a single pocket of air
    const sim = new Simulation(w);
    expect(sim.ignite(0, 5, 0)).toBe(true);
    run(sim, 600);
    expect(sim.get(0, 5, 0)?.burning).toBe(false);
    const f = sim.gasFractions(1, 5, 0);
    expect(f[G.O2]).toBeLessThan(0.11);
    expect(f[G.CO]).toBeGreaterThan(0);
  });
  it("spreads through a tree canopy", () => {
    const w = new TestWorld(AIR);
    const leaves = matId("oak_leaves");
    for (let x = 0; x < 4; x++) w.set(x, 10, 0, leaves);
    const sim = new Simulation(w);
    for (let x = 0; x < 4; x++) sim.wake(x, 10, 0);
    sim.ignite(0, 10, 0);
    let spread = false;
    for (let i = 0; i < 20 * 120 && !spread; i++) {
      sim.tick(0.05);
      spread = !!sim.get(2, 10, 0)?.burning || w.id(2, 10, 0) !== leaves;
    }
    expect(spread).toBe(true);
  });
  it("is put out by water", () => {
    const w = new TestWorld(AIR);
    w.set(0, 5, 0, matId("oak_log"));
    const sim = new Simulation(w);
    sim.ignite(0, 5, 0);
    w.set(1, 5, 0, matId("water"));
    sim.tick(0.05);
    expect(sim.get(0, 5, 0)?.burning).toBe(false);
  });
});

describe("chemistry", () => {
  it("calcines limestone into quicklime and releases CO₂", () => {
    const w = new TestWorld(AIR);
    floor(w, 4);
    w.set(0, 5, 0, matId("limestone"));
    const sim = new Simulation(w);
    sim.wake(0, 5, 0);
    const c = sim.cell(0, 5, 0)!;
    c.T = 1300;
    sim.speed = 1000;
    for (let i = 0; i < 400 && w.id(0, 5, 0) === matId("limestone"); i++) {
      c.T = Math.max(c.T, 1300); // a kiln keeps it hot
      sim.tick(0.05);
    }
    expect(w.id(0, 5, 0)).toBe(matId("quicklime"));
    expect(sim.events.some((e) => e.id === "limestone_calcination")).toBe(true);
  });
  it("slakes quicklime with water, which heats up", () => {
    // A pit in rock: quicklime next to a pool of water, open to the air above.
    const w = new TestWorld(matId("granite"));
    w.set(0, 5, 0, matId("quicklime"));
    w.set(1, 5, 0, matId("water"));
    w.set(0, 6, 0, AIR);
    w.set(1, 6, 0, AIR);
    const sim = new Simulation(w);
    sim.wake(0, 5, 0);
    run(sim, 10);
    expect(sim.T(0, 5, 0)).toBeGreaterThan(300);
  });
});

describe("mechanics", () => {
  it("drops sand onto the ground", () => {
    const w = new TestWorld(AIR);
    floor(w, 0);
    w.set(0, 5, 0, matId("sand"));
    const sim = new Simulation(w);
    sim.wake(0, 5, 0);
    run(sim, 1);
    expect(w.id(0, 1, 0)).toBe(matId("sand"));
    expect(w.id(0, 5, 0)).toBe(AIR);
  });
  it("spreads water across a floor without creating or losing any", () => {
    const w = new TestWorld(AIR);
    for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) w.set(x, 0, z, matId("granite"));
    w.set(0, 1, 0, matId("water"));
    const sim = new Simulation(w);
    sim.wake(0, 1, 0);
    run(sim, 6);
    let total = 0, wet = 0;
    for (const [k, b] of w.blocks) if (b.id === matId("water")) { total += b.level; wet++; void k; }
    expect(wet).toBeGreaterThan(3);
    expect(total).toBeCloseTo(1, 1);
  });
});
