import { describe, expect, it } from "vitest";
import { AIR, MATERIALS, SOLID, matId } from "../src/chem/materials";
import { meshChunk } from "../src/engine/mesh/mesher";
import { raycast } from "../src/engine/physics/raycast";
import { sweepAxis } from "../src/engine/physics/collide";
import { CS, CS3, P, pidx, vidx } from "../src/engine/world/constants";
import { WorldGen } from "../src/engine/world/worldgen";

const stone = matId("granite");
const water = matId("water");
const glass = matId("glass");

describe("materials", () => {
  it("has unique, sequential IDs and plausible physical data", () => {
    MATERIALS.forEach((m, i) => {
      expect(m.id).toBe(i);
      expect(m.density).toBeGreaterThan(0);
      expect(m.heatCapacity).toBeGreaterThan(0);
      if (m.meltingPoint && m.boilingPoint) expect(m.boilingPoint).toBeGreaterThan(m.meltingPoint);
    });
    expect(new Set(MATERIALS.map((m) => m.key)).size).toBe(MATERIALS.length);
  });
  it("uses real reference values", () => {
    const w = MATERIALS[water];
    expect(w.meltingPoint).toBeCloseTo(273.15);
    expect(w.boilingPoint).toBeCloseTo(373.15);
    expect(MATERIALS[matId("iron")].meltingPoint).toBe(1811);
  });
});

describe("greedy mesher", () => {
  const padded = () => new Uint16Array(P * P * P);
  it("makes 6 quads for a single cube", () => {
    const v = padded();
    v[pidx(5, 5, 5)] = stone;
    const m = meshChunk(v);
    expect(m.opaque.quads).toBe(6);
    expect(m.translucent.quads).toBe(0);
  });
  it("merges a 4×1×1 bar into 6 quads", () => {
    const v = padded();
    for (let x = 0; x < 4; x++) v[pidx(x, 0, 0)] = stone;
    expect(meshChunk(v).opaque.quads).toBe(6);
  });
  it("merges a full solid chunk into 6 faces, and hides faces against solid neighbours", () => {
    const v = padded();
    for (let y = 0; y < CS; y++) for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) v[pidx(x, y, z)] = stone;
    expect(meshChunk(v).opaque.quads).toBe(6);
    for (let a = 0; a < CS; a++) for (let b = 0; b < CS; b++) v[pidx(a, -1, b)] = stone;
    expect(meshChunk(v).opaque.quads).toBe(5);
  });
  it("puts water and glass in the translucent mesh and draws stone faces behind glass", () => {
    const v = padded();
    v[pidx(1, 1, 1)] = stone;
    v[pidx(2, 1, 1)] = glass;
    v[pidx(1, 2, 1)] = water;
    const m = meshChunk(v);
    expect(m.opaque.quads).toBe(6); // the face against glass is still drawn
    expect(m.translucent.quads).toBe(5 + 5); // neither glass nor water draws the face it shares with stone
  });
  it("doesn't draw faces between two voxels of the same liquid", () => {
    const v = padded();
    v[pidx(1, 1, 1)] = water;
    v[pidx(2, 1, 1)] = water;
    expect(meshChunk(v).translucent.quads).toBe(6);
  });
});

describe("raycast", () => {
  const world = new Map<string, number>([["3,0,0", stone]]);
  const get = (x: number, y: number, z: number) => world.get(`${x},${y},${z}`) ?? AIR;
  it("hits the first solid voxel and reports the face normal", () => {
    const hit = raycast(get, [0.5, 0.5, 0.5], [1, 0, 0], 10, (id) => id !== AIR);
    expect(hit).toMatchObject({ x: 3, y: 0, z: 0, nx: -1, ny: 0, nz: 0 });
    expect(hit!.distance).toBeCloseTo(2.5);
  });
  it("misses beyond max distance", () => {
    expect(raycast(get, [0.5, 0.5, 0.5], [1, 0, 0], 2, (id) => id !== AIR)).toBeNull();
  });
  it("handles negative coordinates", () => {
    world.set("-4,2,-4", stone);
    const hit = raycast(get, [-0.5, 2.5, -0.5], [-1, 0, -1], 10, (id) => id !== AIR);
    expect(hit).toMatchObject({ x: -4, y: 2, z: -4 });
  });
});

describe("collision", () => {
  const floor = (_x: number, y: number) => y < 10;
  it("lands on the floor", () => {
    const box = { x: 0.5, y: 10.5, z: 0.5, hw: 0.3, h: 1.8 };
    const moved = sweepAxis(box, 1, -2, floor);
    expect(moved).toBeGreaterThan(-0.6);
    expect(box.y).toBeCloseTo(10, 3);
  });
  it("stops at a wall", () => {
    const wall = (x: number) => x >= 5 && x < 7;
    const box = { x: 4.0, y: 0, z: 0.5, hw: 0.3, h: 1.8 };
    sweepAxis(box, 0, 3, wall);
    expect(box.x).toBeCloseTo(4.7, 3);
  });
});

describe("world generation", () => {
  it("is deterministic for a seed", () => {
    const a = new WorldGen(1234).generate(0, 2, 0).data;
    const b = new WorldGen(1234).generate(0, 2, 0).data;
    expect(a).toEqual(b);
    const c = new WorldGen(99).generate(0, 2, 0).data;
    expect(c).not.toEqual(a);
  });
  it("has a solid floor, a surface, and some ore underground", () => {
    const g = new WorldGen(42);
    const bottom = g.generate(0, 0, 0).data;
    expect(SOLID[bottom[vidx(0, 0, 0)]]).toBe(1);
    const counts = new Map<number, number>();
    for (let cx = 0; cx < 3; cx++) for (let cy = 0; cy < 2; cy++) {
      const d = g.generate(cx, cy, 0).data;
      for (let i = 0; i < CS3; i++) counts.set(d[i], (counts.get(d[i]) ?? 0) + 1);
    }
    const ores = ["hematite", "coal", "malachite", "cassiterite", "quartz"].map(matId);
    expect(ores.some((o) => (counts.get(o) ?? 0) > 0)).toBe(true);
  });
});
