# Voxelab

A browser voxel world where every block is a real material. It is meant to grow into a full chemistry and physics simulation. The roadmap is in the project plan: v0.2 adds basic chemistry and physics, v0.3 survival and creative, v0.4 WebRTC multiplayer, v0.5 mods and shaders.

## v0.1 (this version): the engine
- 32³ chunks, generated and greedy-meshed in a pool of Web Workers.
- Terrain from seeded noise: 8 biomes, caves, lava at depth. The rock follows real geology:
  - sedimentary strata (limestone, shale, sandstone) over a granite basement, over basalt;
  - copper and tin ore and gold-bearing quartz in hydrothermal veins;
  - coal seams, banded iron and rock salt.
- 31 materials with real data in `src/chem/data/materials.json`: formula, density, Mohs hardness, melting and boiling points, heat capacity and thermal conductivity.
- First-person controller with real gravity (9.81 m/s²), swimming and creative flight.
- Break and place blocks, with an inspector panel for the block you're looking at.
- Day/night cycle.
- Saves to IndexedDB automatically.
- Adaptive render distance that aims to hold 60 fps, a performance HUD (F3) and a 30-second benchmark (`?bench`).

## Develop
```sh
npm install
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # type-checks, then builds to ../../mini-proj/voxelab
```
