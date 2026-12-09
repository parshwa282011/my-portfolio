import { MATERIALS, type Material } from "../../chem/materials";

/** Texture size: one texel per bit, so carving always lines up with the pattern. */
export const TEX = 16;

type RGB = [number, number, number];
type Face = 0 | 1 | 2; // top, bottom, side
type Painter = (x: number, y: number, face: Face, rnd: () => number, base: RGB) => [number, number, number, number];

const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const shade = (c: RGB, f: number): RGB => [c[0] * f, c[1] * f, c[2] * f];
const px = (c: RGB, a = 255): [number, number, number, number] => [c[0], c[1], c[2], a];

/** Integer hash noise in [0, 1), tileable at 16. */
function h2(x: number, y: number, s: number): number {
  x = ((x % TEX) + TEX) % TEX;
  y = ((y % TEX) + TEX) % TEX;
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth tileable value noise at a given cell size. */
function vnoise(x: number, y: number, cell: number, s: number): number {
  const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
  const fx = x / cell - gx, fy = y / cell - gy;
  const n = TEX / cell;
  const g = (a: number, b: number) => h2(((a % n) + n) % n * 7, ((b % n) + n) % n * 13, s);
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = g(gx, gy) * (1 - sx) + g(gx + 1, gy) * sx;
  const bot = g(gx, gy + 1) * (1 - sx) + g(gx + 1, gy + 1) * sx;
  return top * (1 - sy) + bot * sy;
}

const speckled = (spots: [string, number][], grain = 0.12): Painter => (x, y, _f, _r, base) => {
  const n = h2(x, y, 11);
  let acc = 0;
  for (const [col, p] of spots) {
    acc += p;
    if (n < acc) return px(shade(mix(base, hex(col), 0.6), 0.94 + h2(x, y, 3) * 0.12));
  }
  return px(shade(base, 1 - grain + h2(x, y, 5) * grain * 2));
};

const layered = (bands: string[]): Painter => (x, y, face, _r, base) => {
  if (face !== 2) return px(shade(base, 0.9 + vnoise(x, y, 4, 2) * 0.2));
  const band = Math.floor((y + vnoise(x, y, 8, 4) * 2) / 3) % bands.length;
  return px(shade(mix(base, hex(bands[band]), 0.5), 0.9 + h2(x, y, 9) * 0.15));
};

const grainy = (amount: number): Painter => (x, y, _f, _r, base) => px(shade(base, 1 - amount + h2(x, y, 1) * amount * 2));

const metal: Painter = (x, y, _f, _r, base) => {
  const streak = vnoise(x * 4, y, 4, 6) * 0.12;
  const bevel = x === 0 || y === TEX - 1 ? 1.12 : x === TEX - 1 || y === 0 ? 0.86 : 1;
  return px(shade(base, (0.94 + streak) * bevel));
};

const crystal = (accent: string): Painter => (x, y, _f, _r, base) => {
  const v = vnoise(x, y, 4, 8);
  const facet = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 1.05 : 0.95;
  const c = h2(x, y, 4) > 0.93 ? hex(accent) : shade(base, facet * (0.9 + v * 0.2));
  return px(c);
};

const ore = (host: string, ore: string, coverage: number): Painter => (x, y, _f, _r) => {
  const blob = vnoise(x, y, 4, 21);
  if (blob > 1 - coverage) return px(shade(hex(ore), 0.85 + h2(x, y, 2) * 0.3));
  return px(shade(hex(host), 0.88 + h2(x, y, 6) * 0.22));
};

const PAINTERS: Record<string, Painter> = {
  granite: speckled([["#3a3533", 0.07], ["#c99d90", 0.14], ["#e4dfdb", 0.1]], 0.07),
  basalt: (x, y, _f, _r, base) => px(h2(x, y, 7) > 0.95 ? shade(base, 0.6) : shade(base, 0.9 + vnoise(x, y, 2, 3) * 0.2)),
  limestone: layered(["#d6cfb8", "#c2b99d", "#cfc6ad"]),
  sandstone: layered(["#e0c58c", "#cfae6e", "#d9bb7e", "#c79f62"]),
  shale: layered(["#55524d", "#625e58", "#4a4743"]),
  dirt: (x, y, _f, _r, base) => {
    const n = h2(x, y, 2);
    if (n > 0.94) return px(hex("#9a8b78")); // small stones
    return px(shade(base, 0.82 + vnoise(x, y, 4, 5) * 0.28 + (n - 0.5) * 0.08));
  },
  grass: (x, y, face, _r, base) => {
    const dirt = hex("#7a5535");
    const blade = (n: number) => px(shade(base, 0.8 + n * 0.35));
    if (face === 0) return blade(h2(x, y, 4) * 0.6 + vnoise(x, y, 4, 9) * 0.4);
    if (face === 1) return px(shade(dirt, 0.85 + h2(x, y, 2) * 0.25));
    const fringe = 3 + Math.floor(h2(x, 0, 12) * 3);
    if (TEX - 1 - y < fringe) return blade(h2(x, y, 3));
    return px(shade(dirt, 0.82 + vnoise(x, y, 4, 5) * 0.28));
  },
  sand: grainy(0.08),
  gravel: (x, y, _f, _r, base) => {
    const cellId = Math.floor(vnoise(x, y, 4, 17) * 4);
    const tones = ["#7d776f", "#9a948b", "#6a655e", "#a8a197"];
    const edge = vnoise(x, y, 4, 17) % 0.25 < 0.04;
    return px(edge ? shade(base, 0.6) : shade(hex(tones[cellId]), 0.92 + h2(x, y, 1) * 0.16));
  },
  clay: (x, y, _f, _r, base) => px(shade(base, 0.93 + vnoise(x * 2, y, 8, 3) * 0.12)),
  water: (x, y, _f, _r, base) => {
    const ripple = Math.sin((x + vnoise(x, y, 8, 2) * 6) * 0.8 + y * 0.4);
    return px(shade(base, 0.92 + ripple * 0.08), 175);
  },
  ice: (x, y, _f, _r, base) => {
    const crack = Math.abs(vnoise(x, y, 8, 31) - 0.5) < 0.03;
    return px(crack ? hex("#f2fbff") : shade(base, 0.95 + h2(x, y, 3) * 0.1), crack ? 235 : 205);
  },
  snow: (x, y, _f, _r, base) => px(h2(x, y, 4) > 0.97 ? hex("#cfe3ff") : shade(base, 0.96 + h2(x, y, 1) * 0.05)),
  oak_log: (x, y, face, _r, base) => wood(x, y, face, base, hex("#b88a55")),
  spruce_log: (x, y, face, _r, base) => wood(x, y, face, base, hex("#a17a4a")),
  oak_leaves: (x, y, _f, _r, base) => leaves(x, y, base),
  spruce_leaves: (x, y, _f, _r, base) => leaves(x, y, base),
  coal: (x, y, _f, _r, base) => px(h2(x, y, 5) > 0.92 ? hex("#5b5a5e") : shade(base, 0.8 + vnoise(x, y, 4, 2) * 0.4)),
  hematite: ore("#5a3a32", "#8f8d94", 0.25),
  malachite: (x, y, _f, _r) => {
    const d = Math.hypot(x - 5, y - 11) + vnoise(x, y, 4, 2) * 3;
    return px(shade(Math.floor(d) % 3 === 0 ? hex("#145c40") : hex("#2e9a70"), 0.9 + h2(x, y, 1) * 0.15));
  },
  cassiterite: ore("#3a2c27", "#a08a6a", 0.22),
  quartz: crystal("#ffffff"),
  gold: (x, y, _f, _r, base) => px(shade(base, 0.85 + vnoise(x, y, 4, 3) * 0.25 + (h2(x, y, 9) > 0.9 ? 0.3 : 0))),
  glass: (x, y, _f, _r, base) => {
    const edge = x === 0 || y === 0 || x === TEX - 1 || y === TEX - 1;
    const glint = (x + y === 11 || x + y === 13) && x > 3 && x < 12;
    return px(edge || glint ? mix(base, [255, 255, 255], 0.6) : base, edge ? 170 : glint ? 140 : 70);
  },
  iron: metal,
  copper: metal,
  tin: metal,
  bronze: metal,
  lava: (x, y, _f, _r, base) => {
    const n = vnoise(x, y, 4, 7);
    if (n < 0.25) return px(hex("#3a1408"));
    return px(mix(base, hex("#ffd35a"), Math.max(0, n - 0.5) * 1.6));
  },
  halite: crystal("#fff6f3"),
  sulfur: crystal("#fff79a"),
  flint: (x, y, _f, _r, base) => {
    const ripple = Math.sin(Math.hypot(x - 3, y - 4) * 1.3 + vnoise(x, y, 8, 5) * 3) * 0.07;
    return px(shade(base, 0.95 + ripple + (h2(x, y, 3) > 0.96 ? 0.35 : 0)));
  },
};

function wood(x: number, y: number, face: Face, bark: RGB, inner: RGB) {
  if (face === 2) {
    const stripe = vnoise(x * 3, y, 4, 4) * 0.35 + (x % 4 === 0 ? -0.15 : 0);
    return px(shade(bark, 0.8 + stripe));
  }
  const r = Math.hypot(x - 7.5, y - 7.5);
  if (r > 7) return px(shade(bark, 0.85));
  const ring = Math.floor(r + vnoise(x, y, 4, 8) * 1.2) % 2 === 0;
  return px(shade(inner, ring ? 0.82 : 1));
}

function leaves(x: number, y: number, base: RGB) {
  const n = vnoise(x, y, 2, 4) * 0.6 + h2(x, y, 7) * 0.4;
  if (n < 0.18) return px(shade(base, 0.45));
  return px(shade(base, 0.75 + n * 0.5));
}

const liquid: Painter = (x, y, _f, _r, base) => px(shade(base, 0.88 + vnoise(x, y, 4, 11) * 0.18 + (h2(x, y, 3) > 0.96 ? 0.15 : 0)));
const fallback = (m: Material): Painter => {
  if (m.category.includes("rock")) return speckled([["#000000", 0.08]]);
  if (m.state === "liquid") return liquid;
  const el = m.element;
  if (el && /metal|lanthanide|actinide/.test(el.category)) return metal;
  if (el) return crystal("#ffffff");
  return grainy(0.1);
};

/**
 * Builds every material's textures procedurally: 16×16 RGBA, three faces
 * (top, bottom, side) each, laid out for a texture array. Layer =
 * material × 3 + face. Nothing is downloaded, and mods can add painters later.
 */
export function buildTextureArray(): Uint8Array {
  const layers = MATERIALS.length * 3;
  const out = new Uint8Array(TEX * TEX * 4 * layers);
  for (const m of MATERIALS) {
    const paint = PAINTERS[m.key] ?? fallback(m);
    const base = hex(m.color);
    for (let face = 0 as Face; face < 3; face = (face + 1) as Face) {
      const layer = m.id * 3 + face;
      let seed = m.id * 9973 + face;
      const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
      for (let y = 0; y < TEX; y++)
        for (let x = 0; x < TEX; x++) {
          const c = m.id === 0 ? [0, 0, 0, 0] : paint(x, y, face, rnd, base);
          // Row 0 is the bottom of the texture, so side faces read bottom to top.
          const o = (layer * TEX * TEX + y * TEX + x) * 4;
          out[o] = Math.max(0, Math.min(255, c[0]));
          out[o + 1] = Math.max(0, Math.min(255, c[1]));
          out[o + 2] = Math.max(0, Math.min(255, c[2]));
          out[o + 3] = c[3];
        }
    }
  }
  return out;
}
