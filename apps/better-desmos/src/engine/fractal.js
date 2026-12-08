// Escape-time fractals for 2D rows (drawn with the domain-colouring layers):
//   mandelbrot          mandelbrot(p)          mandelbrot(p, N)     z → z^p + c, c = x + iy
//   julia(c)            julia(c, p)            julia(c, p, N)       z → z^p + c, z₀ = x + iy
//   burningship         burningship(N)                              z → (|Re z| + i|Im z|)² + c
//   newton(f)           newton(f, N)                                z → z − f(z)/f′(z), coloured by root
// N is the iteration limit; without one it grows as you zoom in.
import { diff } from "./diff.js";

export const FRACTALS = new Set(["mandelbrot", "julia", "burningship", "newton"]);

export function fractalHead(ast) {
  const h = typeof ast === "string" ? ast : Array.isArray(ast) ? ast[0] : null;
  return typeof h === "string" && FRACTALS.has(h.toLowerCase()) ? h.toLowerCase() : null;
}

// iterations for the current zoom (scale = CSS px per unit)
const autoIter = (scale) => Math.round(Math.min(2000, Math.max(80, 80 + 60 * Math.log2(Math.max(1, scale / 40)))));

// a smooth cyclic palette (Inigo Quilez style cosine gradient)
function palette(t, out) {
  out[0] = 255 * (0.5 + 0.5 * Math.cos(6.2832 * (t + 0.0)));
  out[1] = 255 * (0.5 + 0.5 * Math.cos(6.2832 * (t + 0.1)));
  out[2] = 255 * (0.5 + 0.5 * Math.cos(6.2832 * (t + 0.2)));
}

function hsv(h, s, v, out) {
  const f = (n) => {
    const k = (n + h * 6) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  out[0] = 255 * f(5);
  out[1] = 255 * f(3);
  out[2] = 255 * f(1);
}

// complex z^p for real p (fast paths for 2 and 3)
function cpow(zr, zi, p, out) {
  if (p === 2) {
    out[0] = zr * zr - zi * zi;
    out[1] = 2 * zr * zi;
  } else if (p === 3) {
    const r2 = zr * zr - zi * zi;
    const i2 = 2 * zr * zi;
    out[0] = r2 * zr - i2 * zi;
    out[1] = r2 * zi + i2 * zr;
  } else {
    const r = Math.pow(zr * zr + zi * zi, p / 2);
    const t = p * Math.atan2(zi, zr);
    out[0] = r * Math.cos(t);
    out[1] = r * Math.sin(t);
  }
}

// escape-time iteration; returns the smooth iteration count, or -1 inside the set
function escape(zr, zi, cr, ci, p, N, burning) {
  const t = [0, 0];
  const R2 = 256;
  for (let n = 0; n < N; n++) {
    if (burning) {
      zr = Math.abs(zr);
      zi = Math.abs(zi);
    }
    cpow(zr, zi, p, t);
    zr = t[0] + cr;
    zi = t[1] + ci;
    const m = zr * zr + zi * zi;
    if (m > R2) return n + 1 - Math.log(Math.log(m) / 2) / Math.log(Math.abs(p) || 2);
    if (!Number.isFinite(m)) return n;
  }
  return -1;
}

const num = (v, fallback) => (Array.isArray(v) ? v[0] : Number.isFinite(v) ? v : fallback);

// Builds the row result. `evalC(ast)` compiles a constant over ℂ (sliders allowed) and
// returns () => [re, im]; `compileZ(ast)` compiles a function of z over ℂ.
export function buildFractal(kind, args, { evalC, compileZ, inlineZ }) {
  const opt = (k) => (args[k] === undefined ? null : evalC(args[k]));
  let p = () => 2;
  let N = null;
  let c = null;
  let f = null;
  let df = null;
  if (kind === "mandelbrot") {
    if (args.length > 2) throw new Error("mandelbrot(p, N): power p and iteration limit N, both optional");
    const pp = opt(0);
    if (pp) p = () => num(pp(), 2);
    N = opt(1);
  } else if (kind === "julia") {
    if (!args.length || args.length > 3) throw new Error("julia(c), julia(c, p) or julia(c, p, N): c is the constant, e.g. julia(-0.8 + 0.156i)");
    c = opt(0);
    const pp = opt(1);
    if (pp) p = () => num(pp(), 2);
    N = opt(2);
  } else if (kind === "burningship") {
    if (args.length > 1) throw new Error("burningship(N): only the iteration limit can be given");
    N = opt(0);
  } else {
    if (!args.length || args.length > 2) throw new Error("newton(f): f is a function of z, e.g. newton(z^3 - 1)");
    const fa = inlineZ(args[0]);
    f = compileZ(fa);
    try {
      df = compileZ(diff(fa, "z"));
    } catch {
      df = null; // numeric below
    }
    N = opt(1);
  }
  const iters = (scale) => {
    const n = N ? Math.round(num(N(), 0)) : 0;
    return n > 0 ? Math.min(n, 20000) : autoIter(scale);
  };

  // value: the smooth iteration count (or the root for newton), shown on hover
  let value;
  let paint;
  if (kind === "newton") {
    const deriv = (z) => {
      if (df) return df(z);
      const h = 1e-6;
      const a = f([z[0] + h, z[1]]);
      const b = f([z[0] - h, z[1]]);
      return [(a[0] - b[0]) / (2 * h), (a[1] - b[1]) / (2 * h)];
    };
    const run = (x, y, N) => {
      let z = [x, y];
      for (let n = 0; n < N; n++) {
        const fz = f(z);
        const d = deriv(z);
        const dd = d[0] * d[0] + d[1] * d[1];
        if (!(dd > 0) || !Number.isFinite(dd)) return { z, n: -1 };
        const sr = (fz[0] * d[0] + fz[1] * d[1]) / dd;
        const si = (fz[1] * d[0] - fz[0] * d[1]) / dd;
        z = [z[0] - sr, z[1] - si];
        if (sr * sr + si * si < 1e-18) return { z, n };
      }
      return { z, n: -1 };
    };
    value = (x, y, scale = 50) => run(x, y, Math.min(iters(scale), 200));
    paint = (x, y, out, scale = 50) => {
      const { z, n } = run(x, y, Math.min(iters(scale), 200));
      if (n < 0) {
        out[0] = out[1] = out[2] = 0;
        return;
      }
      const hue = (Math.atan2(z[1], z[0]) / (2 * Math.PI) + 1) % 1;
      const shade = Math.max(0.25, 1 - n / 40);
      hsv(hue, 0.75, shade, out);
    };
  } else {
    const burning = kind === "burningship";
    value = (x, y, scale = 50) => {
      const N = iters(scale);
      const pw = p();
      if (kind === "julia") {
        const cc = c();
        return escape(x, y, cc[0], cc[1], pw, N, false);
      }
      return escape(0, 0, x, burning ? -y : y, pw, N, burning);
    };
    paint = (x, y, out, scale = 50) => {
      const v = value(x, y, scale);
      if (v < 0) {
        out[0] = out[1] = out[2] = 0;
        return;
      }
      palette(0.62 + Math.sqrt(v) * 0.11, out);
    };
  }
  const hfn = (x, y) => {
    const v = value(x, y);
    return kind === "newton" ? v.z : [v, 0];
  };
  hfn.paint = paint;
  const format = (v) => {
    if (kind === "newton") return `→ ${v[0].toFixed(6)} ${v[1] < 0 ? "−" : "+"} ${Math.abs(v[1]).toFixed(6)}i`;
    return v[0] < 0 ? "inside (did not escape)" : `escapes after ${v[0].toFixed(1)} steps`;
  };
  return { hfn, format };
}
