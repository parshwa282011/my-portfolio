// Complex arithmetic on plain [re, im] pairs. Everything here is pure and
// allocation-light so that domain colouring (hundreds of thousands of
// evaluations per frame) stays fast.

export const c = (re, im = 0) => [re, im];
export const ZERO = [0, 0];
export const ONE = [1, 0];
export const I = [0, 1];
export const NAN = [NaN, NaN];
export const PI = Math.PI;
export const LN_PI = Math.log(Math.PI);
export const LN_2PI = Math.log(2 * Math.PI);
export const EULER = 0.5772156649015329;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const neg = (a) => [-a[0], -a[1]];
export const conj = (a) => [a[0], -a[1]];
export const scale = (a, s) => [a[0] * s, a[1] * s];
export const addr = (a, r) => [a[0] + r, a[1]];
export const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
export const mulI = (a) => [-a[1], a[0]];
export const sqr = (a) => [a[0] * a[0] - a[1] * a[1], 2 * a[0] * a[1]];
export const abs = (a) => Math.hypot(a[0], a[1]);
export const abs2 = (a) => a[0] * a[0] + a[1] * a[1];
export const arg = (a) => Math.atan2(a[1], a[0]);
export const isReal = (a, tol = 1e-12) => Math.abs(a[1]) <= tol * Math.max(1, Math.abs(a[0]));
export const isZero = (a) => a[0] === 0 && a[1] === 0;
export const finite = (a) => Number.isFinite(a[0]) && Number.isFinite(a[1]);
export const isInt = (a) => a[1] === 0 && Number.isInteger(a[0]);
export const isNonPosInt = (a) => a[1] === 0 && Number.isInteger(a[0]) && a[0] <= 0;

// Smith's algorithm: no overflow for large components.
export function div(a, b) {
  const [ar, ai] = a;
  const [br, bi] = b;
  if (bi === 0) return [ar / br, ai / br];
  if (Math.abs(br) >= Math.abs(bi)) {
    const r = bi / br;
    const d = br + bi * r;
    return [(ar + ai * r) / d, (ai - ar * r) / d];
  }
  const r = br / bi;
  const d = br * r + bi;
  return [(ar * r + ai) / d, (ai * r - ar) / d];
}
export const inv = (b) => div(ONE, b);
export const divr = (a, r) => [a[0] / r, a[1] / r];

export function exp(a) {
  const e = Math.exp(a[0]);
  if (a[1] === 0) return [e, 0];
  return [e * Math.cos(a[1]), e * Math.sin(a[1])];
}

export function log(a) {
  return [Math.log(Math.hypot(a[0], a[1])), Math.atan2(a[1], a[0])];
}

export function sqrt(a) {
  const [x, y] = a;
  if (y === 0) return x >= 0 ? [Math.sqrt(x), 0] : [0, Math.sqrt(-x)];
  const m = Math.hypot(x, y);
  const t = Math.sqrt((m + Math.abs(x)) / 2);
  if (x >= 0) return [t, y / (2 * t)];
  return [Math.abs(y) / (2 * t), y < 0 ? -t : t];
}

// a^n for an integer n by repeated squaring (exact for small integers)
export function powi(a, n) {
  if (n === 0) return [1, 0];
  if (n < 0) return inv(powi(a, -n));
  let r = [1, 0];
  let b = a;
  while (n > 0) {
    if (n & 1) r = mul(r, b);
    n >>= 1;
    if (n) b = mul(b, b);
  }
  return r;
}

// principal a^b
export function pow(a, b) {
  if (b[1] === 0) {
    const p = b[0];
    if (Number.isInteger(p) && Math.abs(p) <= 64) return powi(a, p);
    if (a[1] === 0 && a[0] >= 0) return [Math.pow(a[0], p), 0];
    if (p === 0.5) return sqrt(a);
  }
  if (a[0] === 0 && a[1] === 0) {
    if (b[0] > 0) return [0, 0];
    if (b[0] === 0 && b[1] === 0) return [1, 0];
    return [Infinity, 0];
  }
  return exp(mul(b, log(a)));
}
export const powr = (a, r) => pow(a, [r, 0]);

export function sin(a) {
  const [x, y] = a;
  if (y === 0) return [Math.sin(x), 0];
  return [Math.sin(x) * Math.cosh(y), Math.cos(x) * Math.sinh(y)];
}
export function cos(a) {
  const [x, y] = a;
  if (y === 0) return [Math.cos(x), 0];
  return [Math.cos(x) * Math.cosh(y), -Math.sin(x) * Math.sinh(y)];
}
export function tan(a) {
  const [x, y] = a;
  if (y === 0) return [Math.tan(x), 0];
  if (Math.abs(y) > 20) return [0, Math.sign(y)];
  const d = Math.cos(2 * x) + Math.cosh(2 * y);
  return [Math.sin(2 * x) / d, Math.sinh(2 * y) / d];
}
export function sinh(a) {
  const [x, y] = a;
  if (y === 0) return [Math.sinh(x), 0];
  return [Math.sinh(x) * Math.cos(y), Math.cosh(x) * Math.sin(y)];
}
export function cosh(a) {
  const [x, y] = a;
  if (y === 0) return [Math.cosh(x), 0];
  return [Math.cosh(x) * Math.cos(y), Math.sinh(x) * Math.sin(y)];
}
export function tanh(a) {
  const [x, y] = a;
  if (y === 0) return [Math.tanh(x), 0];
  if (Math.abs(x) > 20) return [Math.sign(x), 0];
  const d = Math.cosh(2 * x) + Math.cos(2 * y);
  return [Math.sinh(2 * x) / d, Math.sin(2 * y) / d];
}
export const cot = (a) => inv(tan(a));
export const sec = (a) => inv(cos(a));
export const csc = (a) => inv(sin(a));
export const coth = (a) => inv(tanh(a));
export const sech = (a) => inv(cosh(a));
export const csch = (a) => inv(sinh(a));

// inverse functions, principal branches (as in DLMF / Mathematica)
export function asin(a) {
  if (a[1] === 0 && Math.abs(a[0]) <= 1) return [Math.asin(a[0]), 0];
  // -i log(iz + sqrt(1 - z^2))
  const s = sqrt(sub(ONE, sqr(a)));
  const l = log(add(mulI(a), s));
  return [l[1], -l[0]];
}
export function acos(a) {
  if (a[1] === 0 && Math.abs(a[0]) <= 1) return [Math.acos(a[0]), 0];
  const s = asin(a);
  return [PI / 2 - s[0], -s[1]];
}
export function atan(a) {
  if (a[1] === 0) return [Math.atan(a[0]), 0];
  // (i/2) [log(1 - iz) - log(1 + iz)]
  const iz = mulI(a);
  const d = sub(log(sub(ONE, iz)), log(add(ONE, iz)));
  return [-d[1] / 2, d[0] / 2];
}
export function asinh(a) {
  if (a[1] === 0) return [Math.asinh(a[0]), 0];
  return log(add(a, sqrt(addr(sqr(a), 1))));
}
export function acosh(a) {
  if (a[1] === 0 && a[0] >= 1) return [Math.acosh(a[0]), 0];
  return log(add(a, mul(sqrt(addr(a, 1)), sqrt(addr(a, -1)))));
}
export function atanh(a) {
  if (a[1] === 0 && Math.abs(a[0]) < 1) return [Math.atanh(a[0]), 0];
  return scale(sub(log(addr(a, 1)), log(sub(ONE, a))), 0.5);
}
export const acot = (a) => atan(inv(a));
export const asec = (a) => acos(inv(a));
export const acsc = (a) => asin(inv(a));
export const acoth = (a) => atanh(inv(a));
export const asech = (a) => acosh(inv(a));
export const acsch = (a) => asinh(inv(a));

// log(sin(pi*w/2)) etc. without overflow for large imaginary parts
export function logSin(w) {
  const [u, v] = w;
  if (v > 20) return [v - Math.LN2, PI / 2 - u];
  if (v < -20) return [-v - Math.LN2, u - PI / 2];
  return log(sin(w));
}

export const real = (x) => [x, 0];
