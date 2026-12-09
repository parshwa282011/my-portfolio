# Voxelab

A browser voxel world where every block is a real material. It is meant to grow into a full chemistry and physics simulation. The roadmap is in the project plan: v0.2 adds basic chemistry and physics, v0.3 survival and creative, v0.4 WebRTC multiplayer, v0.5 mods and shaders.

## v0.1: the engine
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

## v0.3: heat, fire, air and chemistry
The simulation is in `src/sim/sim.ts`. It only tracks blocks whose state differs from their surroundings, so a quiet world costs nothing. It runs at a fixed 20 steps per second.
- **Heat.** Every block has its real thermal mass (density × heat capacity). Heat moves by conduction (harmonic mean of the conductivities), by convection, by radiation (σT⁴) and by hot air rising. Each exchange is capped at the equilibrium amount, so large time steps stay stable.
- **Phase changes with real latent heat.** Ice melts, water boils off a little at a time, and steam condenses again (Magnus formula). Metals, salt, sulfur and glass melt. Sand and ash melt into glass. Lava next to water freezes into obsidian.
- **The air is made of gases.** Every simulated air block holds moles of O₂, N₂, CO₂, CO, H₂O and SO₂, which mix with the blocks around them.
  - Fire uses oxygen and gives off CO₂ and water by stoichiometry. Below 15 % O₂ it burns incompletely and makes CO.
  - A fire goes out without oxygen or when water touches it, and leaves ash.
  - Fire spreads to anything that reaches its ignition point.
- **Reactions.** 30 reactions in `src/chem/data/reactions.json`, every one atom-balanced (a test checks this). Rates follow Arrhenius kinetics (k = A·e^(−Ea/RT)) and heat follows ΔH. Among them:
  - limestone → quicklime → slaked lime → mortar;
  - rusting and patina;
  - smelting iron, copper and tin with charcoal;
  - bronze and glass;
  - firing clay into terracotta;
  - wood pyrolysis into charcoal;
  - thermite.
- **Falling and flowing.** Sand and gravel fall and slide at 45°. Liquids flow and keep their volume, lava flows slowly, and the sea is an endless reservoir.
- **Effects.** Hot blocks glow with their black-body colour from 525 °C. Burning blocks give off flames and smoke, and boiling water gives off steam.
- **Survival.**
  - Make fire with a fire drill: hold right click with a stick on a whole block of wood or leaves for about 15 s.
  - The air at your head is shown at the bottom of the screen. Low oxygen, carbon monoxide, CO₂ above 5 % and hot air all hurt you.
- **Creative tools.**

  | Key | Action |
  |---|---|
  | `R` | Light a fire |
  | Hold `G` | Blowtorch |
  | Hold `V` | Liquid nitrogen |
  | `T` | Speed up heat and chemistry ×1, ×10, ×100 or ×1000 |

- **Discovery journal (`J`).** Every reaction you see happen near you is recorded with its equation and an explanation.

## v0.4 (this version): every element, and proper phase changes
- **The periodic table.** `src/chem/data/elements.json` holds all 118 elements with real data: atomic mass, density, melting and boiling points, heat capacity and conductivity.
  - Every element that exists in bulk as a solid or liquid at room temperature is a block (73 of them), picked from a periodic table in the creative picker.
  - The others are shown greyed out, with the reason: a gas at room temperature, or too radioactive or too rare ever to make a block of.
- **Phases come from the data.** Every element gets its other phase automatically (molten tungsten, frozen mercury, liquid gallium), with latent heats from Richards' and Trouton's rules when no measured value is given. Silicon, germanium, gallium and bismuth expand when they freeze, like water.
- **Boiling for every liquid.** Any liquid past its boiling point turns into vapour.
  - Vapour that matches a tracked gas joins the air.
  - Other vapour (metal vapour, bromine) drifts with the air and condenses back into liquid or solid when it cools: that's distillation.
  - Metal vapour is poisonous to breathe.
- **Carved blocks are simulated.** A carved block heats, burns, reacts and melts like any other. Each material in it melts at its own temperature, and the liquid runs out into the space next to it.
- **Flowing liquids carry their heat** with them, so a poured molten metal stays molten until it actually cools.
- **New reactions.** Sodium, potassium and calcium in water make hydrogen and caustic soda. Hydrogen burns. Caustic soda dissolves into lye, and lye boils back down to caustic soda.

## Develop
```sh
npm install
npm run dev      # http://localhost:5173
npm test         # vitest
npm run build    # type-checks, then builds to ../../mini-proj/voxelab
```
