import { describe, expect, it } from "vitest";
import { AIR, MATERIALS, matId } from "../src/chem/materials";
import { meshChunk } from "../src/engine/mesh/mesher";
import { sweepAxis } from "../src/engine/physics/collide";
import { buildTextureArray, TEX } from "../src/engine/render/textures";
import { BITS3, DETAIL, P, bidx, pidx } from "../src/engine/world/constants";
import { WorldGen } from "../src/engine/world/worldgen";
import { Inventory, analyzePiece, bitsMassKg, extractPiece, normalizePiece, workRate } from "../src/game/items";

const granite = matId("granite");
const flint = matId("flint");
const oak = matId("oak_log");

const grid = (fill: (x: number, y: number, z: number) => number) => {
  const g = new Uint16Array(BITS3);
  for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) g[bidx(x, y, z)] = fill(x, y, z);
  return g;
};

describe("split blocks in the mesher", () => {
  it("meshes a half-height slab at 1/16 m resolution", () => {
    const vox = new Uint16Array(P * P * P);
    const p = pidx(3, 3, 3);
    vox[p] = DETAIL;
    const slab = grid((_x, y) => (y < 8 ? granite : AIR));
    const m = meshChunk(vox, new Map([[p, slab]]));
    expect(m.opaque.quads).toBe(6);
    const ys = m.opaque.positions.filter((_, i) => i % 3 === 1);
    expect(Math.max(...ys)).toBeCloseTo(3.5);
  });
  it("hides bit faces against a whole solid neighbour, and draws the neighbour's face", () => {
    const vox = new Uint16Array(P * P * P);
    const p = pidx(3, 3, 3);
    vox[p] = DETAIL;
    vox[pidx(3, 2, 3)] = granite; // solid block below
    const slab = grid((_x, y) => (y < 8 ? granite : AIR));
    const m = meshChunk(vox, new Map([[p, slab]]));
    // slab: 5 faces (bottom hidden); block below: 6 faces (its top faces the split block, which might not cover it)
    expect(m.opaque.quads).toBe(5 + 6);
  });
});

describe("collision with bits", () => {
  it("lets the player stand on a half slab", () => {
    const slab = grid((_x, y) => (y < 8 ? granite : AIR));
    const q = (_x: number, y: number) => (y === 0 ? slab : false);
    const box = { x: 0.5, y: 1.5, z: 0.5, hw: 0.3, h: 1.8 };
    sweepAxis(box, 1, -2, q);
    expect(box.y).toBeCloseTo(0.5, 3);
  });
});

describe("tools come from shape and material", () => {
  it("recognises a thin flint flake as a blade", () => {
    const flake = normalizePiece(grid((x, y, z) => (x < 3 && y === 0 && z === 0 ? flint : AIR)));
    const t = analyzePiece(flake, flint);
    expect(t.type).toBe("blade");
    expect(t.sharpness).toBeGreaterThan(1);
  });
  it("recognises a rounded cobble as a hammerstone and a long thin branch as a digging stick", () => {
    expect(analyzePiece(grid((x, y, z) => (x < 2 && y < 2 && z < 2 ? granite : AIR)), granite).type).toBe("hammerstone");
    expect(analyzePiece(grid((x, y, z) => (x < 10 && y === 0 && z === 0 ? oak : AIR)), oak).type).toBe("stick");
  });
  it("uses real masses", () => {
    expect(bitsMassKg(granite, 4096)).toBeCloseTo(MATERIALS[granite].density);
    expect(bitsMassKg(granite, 1)).toBeCloseTo(0.659, 2);
  });
});

describe("hardness rules", () => {
  const hand = null;
  it("bare hands dig soil but can't cut wood or break granite", () => {
    expect(workRate(hand, MATERIALS[matId("dirt")]).ok).toBe(true);
    expect(workRate(hand, MATERIALS[oak]).ok).toBe(false);
    expect(workRate(hand, MATERIALS[granite]).ok).toBe(false);
  });
  it("a flint blade cuts wood, and a granite hammerstone breaks limestone", () => {
    const blade = analyzePiece(normalizePiece(grid((x, y, z) => (x < 3 && y === 0 && z === 0 ? flint : AIR))), flint);
    expect(workRate(blade, MATERIALS[oak]).ok).toBe(true);
    const hammer = analyzePiece(grid((x, y, z) => (x < 2 && y < 2 && z < 2 ? granite : AIR)), granite);
    expect(workRate(hammer, MATERIALS[matId("limestone")]).ok).toBe(true);
    expect(workRate(blade, MATERIALS[matId("quartz")]).ok).toBe(true); // flint 7 ≥ quartz 7
    expect(workRate(blade, MATERIALS[matId("iron")]).ok).toBe(true);
  });
});

describe("picking pieces up", () => {
  it("treats a stick resting on soil as loose, and a stub joined to the log below as attached", () => {
    const stick = grid((x, y, z) => (y === 0 && z === 5 && x < 10 ? oak : AIR));
    const onSoil = extractPiece(stick, 0, 0, 5, (_x, _y, _z) => false);
    expect(onSoil.attached).toBe(false);
    expect(onSoil.count).toBe(10);
    const onLog = extractPiece(stick, 0, 0, 5, (_x, y) => y < 0); // the block below is oak too
    expect(onLog.attached).toBe(true);
  });
});

describe("inventory", () => {
  it("stacks materials by mass and slows the player when heavy", () => {
    const inv = new Inventory();
    inv.addMaterial(granite, 10);
    inv.addMaterial(granite, 30);
    expect(inv.slots.filter(Boolean).length).toBe(1);
    expect(inv.totalKg).toBe(40);
    expect(inv.speedFactor).toBeLessThan(1);
    expect(inv.canCarry(50)).toBe(false);
  });
});

describe("textures and loose pieces", () => {
  it("builds 3 faces per material, and leaves air transparent", () => {
    const t = buildTextureArray();
    expect(t.length).toBe(MATERIALS.length * 3 * TEX * TEX * 4);
    expect(t[3]).toBe(0);
  });
  it("scatters sticks or cobbles on the surface", () => {
    const g = new WorldGen(7);
    let n = 0;
    for (let cx = 0; cx < 6; cx++) for (let cy = 1; cy < 4; cy++) n += g.generate(cx, cy, 0).detail.size;
    expect(n).toBeGreaterThan(0);
  });
});
