// Number systems beyond the reals. A value is a plain array of n real components:
//
//   C   complex       n = 2   a + b i                          i² = −1   (a field)
//   T   tricomplex    n = 3   a + b i + c j                    i³ = 1, j = i², ij = 1
//                     (Olariu's "complex numbers in three dimensions": commutative and
//                     associative, isomorphic to R ⊕ C, with zero divisors — no 3D
//                     division algebra exists, by Frobenius' theorem)
//   H   quaternions   n = 4   a + b i + c j + d k              i² = j² = k² = ijk = −1
//                     (associative, not commutative: ij = k but ji = −k)
//   O   octonions     n = 8   a + b i + c j + d k + e l + f m + g n + h o
//                     (Cayley–Dickson doubling of H: alternative, neither commutative
//                     nor associative; l = e4, m = il, n = jl, o = kl)
//
// Analytic functions are extended from C to every system the standard way:
//   H, O: q = a + v with |v| = r and unit u = v/r lies in the complex plane spanned by
//         1 and u, so f(q) = Re f(a + ri) + u · Im f(a + ri)
//   T:    the algebra splits as R ⊕ C (h ↦ 1 and h ↦ ω), so f acts on each part.
import * as Cx from "./complex.js";

const W_RE = -0.5;
const W_IM = Math.sqrt(3) / 2;

// ------------------------------------------------------------------ multiplication
function qmul(a, b, o = 0, p = 0, out = new Array(4), q = 0) {
  const a0 = a[o], a1 = a[o + 1], a2 = a[o + 2], a3 = a[o + 3];
  const b0 = b[p], b1 = b[p + 1], b2 = b[p + 2], b3 = b[p + 3];
  out[q] = a0 * b0 - a1 * b1 - a2 * b2 - a3 * b3;
  out[q + 1] = a0 * b1 + a1 * b0 + a2 * b3 - a3 * b2;
  out[q + 2] = a0 * b2 - a1 * b3 + a2 * b0 + a3 * b1;
  out[q + 3] = a0 * b3 + a1 * b2 - a2 * b1 + a3 * b0;
  return out;
}
const qconj = (a, o = 0) => [a[o], -a[o + 1], -a[o + 2], -a[o + 3]];

function omul(x, y) {
  // (a, b)(c, d) = (ac − d̄ b,  d a + b c̄)
  const a = x.slice(0, 4), b = x.slice(4, 8), c = y.slice(0, 4), d = y.slice(4, 8);
  const ac = qmul(a, c);
  const db = qmul(qconj(d), b);
  const da = qmul(d, a);
  const bc = qmul(b, qconj(c));
  return [ac[0] - db[0], ac[1] - db[1], ac[2] - db[2], ac[3] - db[3], da[0] + bc[0], da[1] + bc[1], da[2] + bc[2], da[3] + bc[3]];
}

function tmul(a, b) {
  // cyclic convolution (h³ = 1)
  return [a[0] * b[0] + a[1] * b[2] + a[2] * b[1], a[0] * b[1] + a[1] * b[0] + a[2] * b[2], a[0] * b[2] + a[1] * b[1] + a[2] * b[0]];
}

// T ≅ R ⊕ C
const tsplit = (t) => [t[0] + t[1] + t[2], [t[0] - (t[1] + t[2]) / 2, W_IM * (t[1] - t[2])]];
function tjoin(rho, w) {
  const re = w[0];
  const im = w[1];
  return [(rho + 2 * re) / 3, (rho + 2 * (W_RE * re + W_IM * im)) / 3, (rho + 2 * (W_RE * re - W_IM * im)) / 3];
}

// ------------------------------------------------------------------ algebras
export const SYSTEMS = {
  real: { id: "real", n: 1, units: [], label: "Real", symbol: "ℝ" },
  complex: { id: "complex", n: 2, units: ["i"], label: "Complex", symbol: "ℂ" },
  tri: { id: "tri", n: 3, units: ["i", "j"], label: "Tricomplex (3D)", symbol: "𝕋" },
  quat: { id: "quat", n: 4, units: ["i", "j", "k"], label: "Quaternions (4D)", symbol: "ℍ" },
  oct: { id: "oct", n: 8, units: ["i", "j", "k", "l", "m", "n", "o"], label: "Octonions (8D)", symbol: "𝕆" },
};
export const SYSTEM_IDS = Object.keys(SYSTEMS);
// does this number system multiply in order (so the parser must keep a·b vs b·a)?
export const nonCommutative = (id) => id === "quat" || id === "oct";

const cache = new Map();
export function algebra(id) {
  if (!SYSTEMS[id] || id === "real") return null;
  if (!cache.has(id)) cache.set(id, build(id));
  return cache.get(id);
}

function build(id) {
  const sys = SYSTEMS[id];
  const n = sys.n;
  const zero = () => new Array(n).fill(0);
  const NAN = () => new Array(n).fill(NaN);
  const r = (x) => {
    const v = zero();
    v[0] = x;
    return v;
  };
  const unit = (k) => {
    const v = zero();
    v[k] = 1;
    return v;
  };
  const cplx = (re, im) => {
    const v = zero();
    v[0] = re;
    v[1] = im;
    return v;
  };
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const neg = (a) => a.map((x) => -x);
  const scale = (a, s) => a.map((x) => x * s);
  const norm2 = (a) => a.reduce((s, x) => s + x * x, 0);
  const norm = (a) => Math.sqrt(norm2(a));
  const conj = (a) => a.map((x, i) => (i === 0 ? x : -x));
  const isRealV = (a, tol = 1e-9) => {
    let m = 0;
    for (let i = 1; i < n; i++) m = Math.max(m, Math.abs(a[i]));
    return m <= tol * Math.max(1, Math.abs(a[0]));
  };

  let mul;
  let inv;
  let lift; // (complexFn, args) -> value
  if (id === "complex") {
    mul = Cx.mul;
    inv = Cx.inv;
    lift = (f, args) => f(...args);
  } else if (id === "tri") {
    mul = tmul;
    inv = (a) => {
      const [rho, w] = tsplit(a);
      return tjoin(1 / rho, Cx.inv(w));
    };
    lift = (f, args) => {
      const parts = args.map(tsplit);
      const fr = f(...parts.map((p) => [p[0], 0]));
      const fw = f(...parts.map((p) => p[1]));
      return tjoin(Cx.isReal(fr, 1e-9) ? fr[0] : NaN, fw);
    };
  } else {
    mul = id === "quat" ? (a, b) => qmul(a, b) : omul;
    inv = (a) => scale(conj(a), 1 / norm2(a));
    // all arguments must share one complex slice 1, u
    lift = (f, args) => {
      let u = null;
      for (const a of args) {
        let m = 0;
        for (let i = 1; i < n; i++) m += a[i] * a[i];
        if (m > 1e-30) {
          const s = 1 / Math.sqrt(m);
          u = a.map((x, i) => (i === 0 ? 0 : x * s));
          break;
        }
      }
      const proj = [];
      for (const a of args) {
        if (!u) {
          proj.push([a[0], 0]);
          continue;
        }
        let d = 0;
        for (let i = 1; i < n; i++) d += a[i] * u[i];
        let off = 0;
        for (let i = 1; i < n; i++) off += (a[i] - d * u[i]) ** 2;
        if (off > 1e-18 * (1 + d * d)) return NAN(); // not in a common slice
        proj.push([a[0], d]);
      }
      const v = f(...proj);
      if (!u) {
        const out = zero();
        out[0] = v[0];
        out[1] = v[1]; // f of reals that is not real (log(−1)): choose u = i
        return out;
      }
      return u.map((x, i) => (i === 0 ? v[0] : x * v[1]));
    };
  }

  const div = (a, b) => mul(a, inv(b));
  const lift1 = (f) => (a) => lift(f, [a]);

  const exp = lift1(Cx.exp);
  const log = lift1(Cx.log);
  function powi(a, k) {
    if (k === 0) return r(1);
    if (k < 0) return inv(powi(a, -k));
    let out = null;
    let b = a;
    while (k > 0) {
      if (k & 1) out = out ? mul(out, b) : b;
      k >>= 1;
      if (k) b = mul(b, b);
    }
    return out;
  }
  function pow(a, b) {
    if (isRealV(b, 0)) {
      const p = b[0];
      if (Number.isInteger(p) && Math.abs(p) <= 64) return powi(a, p);
      return lift((t) => Cx.powr(t, p), [a]);
    }
    if (id === "complex") return Cx.pow(a, b);
    if (id === "tri") return lift(Cx.pow, [a, b]);
    if (norm2(a) === 0) return b[0] > 0 ? zero() : NAN();
    return exp(mul(log(a), b));
  }

  // real-only helpers: compare / round on the real part when the value is real
  const strict = (a) => (isRealV(a) ? a[0] : NaN);

  const H = {
    id,
    n,
    units: sys.units,
    zero,
    NAN,
    r,
    unit,
    c: cplx,
    lift: (x) => (typeof x === "number" ? r(x) : x),
    add,
    sub,
    neg,
    scale,
    mul,
    inv,
    div,
    pow,
    powi,
    exp,
    log,
    norm,
    conj,
    isReal: isRealV,
    strict,
    liftFn: lift,
    abs: (a) => r(norm(a)),
    re: (a) => r(a[0]),
    // Im: the coefficient of i for complex numbers, the vector part otherwise
    im: (a) => (n === 2 ? r(a[1]) : a.map((x, i) => (i === 0 ? 0 : x))),
    arg: (a) => {
      let v = 0;
      for (let i = 2; i < n; i++) v += a[i] * a[i];
      return r(n === 2 ? Math.atan2(a[1], a[0]) : Math.atan2(Math.sqrt(v + a[1] * a[1]), a[0]));
    },
    sign: (a) => {
      const m = norm(a);
      return m === 0 ? zero() : scale(a, 1 / m);
    },
    floor: (a) => a.map(Math.floor),
    ceil: (a) => a.map(Math.ceil),
    round: (a) => a.map((x) => Math.floor(x + 0.5)),
    trunc: (a) => a.map(Math.trunc),
    frac: (a) => a.map((x) => x - Math.floor(x)),
    mod: (a, b) => {
      const x = strict(a);
      const y = strict(b);
      return r(y === 0 ? NaN : x - y * Math.floor(x / y));
    },
    max: (...xs) => r(Math.max(...xs.map(strict))),
    min: (...xs) => r(Math.min(...xs.map(strict))),
    part: (a, k) => r(a[Math.round(strict(k))] ?? NaN),
    split: id === "tri" ? tsplit : null,
  };

  // ---- numeric calculus (component-wise)
  H.sum = (lo, hi, f) => {
    const a = Math.ceil(strict(lo));
    const b = strict(hi);
    if (!(b - a < 5e6)) return NAN();
    let s = zero();
    for (let k = a; k <= b; k++) s = add(s, f(r(k)));
    return s;
  };
  H.product = (lo, hi, f) => {
    const a = Math.ceil(strict(lo));
    const b = strict(hi);
    if (!(b - a < 5e6)) return NAN();
    let p = r(1);
    for (let k = a; k <= b; k++) p = mul(p, f(r(k)));
    return p;
  };
  return H;
}

// ------------------------------------------------------------------ formatting
const fmt = (v) => {
  if (Number.isNaN(v)) return "undefined";
  if (!Number.isFinite(v)) return v > 0 ? "∞" : "−∞";
  const a = Math.abs(v);
  if (a >= 1e9 || (a < 1e-6 && a > 0)) return v.toExponential(6).replace(/\.?0+e/, "e");
  return String(Number(v.toPrecision(10)));
};

// "3 + 4i", "−2j + 0.5k", "1 − 2i"  (tiny components relative to the largest are dropped)
export function formatHyper(v, id) {
  const sys = SYSTEMS[id];
  if (!sys || !Array.isArray(v)) return fmt(v);
  if (v.some(Number.isNaN)) return "undefined";
  const big = Math.max(...v.map((x) => (Number.isFinite(x) ? Math.abs(x) : 0)));
  const tol = Math.max(1e-12, big * 1e-11);
  let out = "";
  v.forEach((x, i) => {
    if (i > 0 && Math.abs(x) <= tol && Number.isFinite(x)) return;
    if (i === 0 && Math.abs(x) <= tol && v.some((y, k) => k > 0 && Math.abs(y) > tol)) return;
    const unit = i === 0 ? "" : sys.units[i - 1];
    const ax = Math.abs(x);
    let body = unit && ax === 1 ? unit : `${fmt(ax)}${unit}`;
    if (!out) out = (x < 0 ? "−" : "") + body;
    else out += x < 0 ? ` − ${body}` : ` + ${body}`;
  });
  return out || "0";
}

// Domain colouring: value -> [r, g, b] (0..255). Hue = phase, brightness = modulus
// (zeros black, poles white) with log-spaced contour bands.
export function phaseColor(v, out = [0, 0, 0]) {
  const re = v[0];
  let im = v[1] ?? 0;
  if (v.length > 2) {
    // hypercomplex: hue from the angle in the complex slice of the value, signed by
    // the sum of the imaginary components so i, j, k... read as different hues
    let s = 0;
    let m = 0;
    for (let i = 1; i < v.length; i++) {
      s += v[i];
      m += v[i] * v[i];
    }
    im = Math.sqrt(m) * (s < 0 ? -1 : 1);
  }
  const mod = Math.hypot(re, im);
  if (!Number.isFinite(mod)) {
    out[0] = out[1] = out[2] = Number.isNaN(mod) ? 128 : 255;
    return out;
  }
  const h = (Math.atan2(im, re) / (2 * Math.PI) + 1) % 1;
  const lm = Math.log2(mod);
  const band = lm - Math.floor(lm);
  const l0 = (2 / Math.PI) * Math.atan(Math.pow(mod, 0.45)); // 0 at zeros, 1 at poles
  const L = 0.08 + 0.84 * l0 * (0.82 + 0.18 * band);
  const S = 0.95;
  // HSL -> RGB
  const q = L < 0.5 ? L * (1 + S) : L + S - L * S;
  const p = 2 * L - q;
  const ch = (t) => {
    t = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const c = t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    return Math.round(c * 255);
  };
  out[0] = ch(h + 1 / 3);
  out[1] = ch(h);
  out[2] = ch(h - 1 / 3);
  return out;
}
