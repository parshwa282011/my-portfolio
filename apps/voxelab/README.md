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

## v0.2: bits, textures and survival
- **Bits.** Any block can split into 16×16×16 bits (6.25 cm each) once you break or carve it. Untouched terrain stays as cheap 1 m blocks, so only the blocks you work on cost extra. Change the cube size with `[` `]`: 1, 2, 4, 8 or 16 bits.
- **Textures.** Every material's 16×16 texture is generated in code: granite crystals, sedimentary bands, tree rings, ore veins, and so on. There is one texel per bit, so carved surfaces line up with the pattern. Lava glows.
- **Survival with no recipes.** A tool is whatever you carve, named and rated by its shape and material (`src/game/items.ts`): hammerstone, blade, hand axe, digging stick, club, spade.
  - Hardness follows the real Mohs rules: a tool has to be harder than what it cuts, and hammerstones crush rock.
  - Loose sticks and cobbles lie on the ground to get you started. Pick them up with F. A piece still joined to the same material is "attached" until you carve it free.
- **Real mass.** The inventory is measured in kg and you can carry 80 kg at most.
- **Damage.** You take damage from falls (above 7 m/s), drowning (45 s of breath), lava and suffocation.
- **Movement.** You can walk up steps of up to 56 cm.

## Develop
```sh
npm install
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # type-checks, then builds to ../../mini-proj/voxelab
```
