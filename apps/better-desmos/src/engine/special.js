// Special functions over the complex numbers. Every function takes and returns
// [re, im] pairs (orders / indices are pairs too, so they may be complex where the
// mathematics allows it). Real-only functions (number theory, Jacobi elliptic
// functions with a real parameter, ...) are at the end and take plain numbers.
//
// Methods: Lanczos / Stirling (gamma family), Euler–Maclaurin summation with the
// functional equation (Riemann and Hurwitz zeta), series + asymptotics +
// connection formulas (Bessel, Airy), continued fractions (erfc, E1, incomplete
// gamma), Halley iteration (Lambert W), AGM and Carlson forms (elliptic).
import * as C from "./complex.js";

const { add, sub, mul, div, neg, scale, addr, exp, log, sqrt, pow, powr, sin, cos, abs, inv } = C;
const PI = Math.PI;
const SQRT_PI = Math.sqrt(PI);
const r2 = (x) => [x, 0];

// ---------------------------------------------------------------- Bernoulli
// B_{2k}/(2k)! for Euler–Maclaurin (k = 1..13)
const B2K = [
  1 / 6, -1 / 30, 1 / 42, -1 / 30, 5 / 66, -691 / 2730, 7 / 6, -3617 / 510, 43867 / 798, -174611 / 330, 854513 / 138,
  -236364091 / 2730, 8553103 / 6,
];
const EM = (() => {
  const out = [];
  let f = 1;
  for (let k = 1; k <= B2K.length; k++) {
    f *= (2 * k - 1) * (2 * k);
    out.push(B2K[k - 1] / f);
  }
  return out;
})();

// ---------------------------------------------------------------- gamma family
const LG = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

function lanczos(z) {
  // Re z >= 0.5
  const zm = addr(z, -1);
  let x = [LG[0], 0];
  for (let i = 1; i < 9; i++) x = add(x, div([LG[i], 0], addr(zm, i)));
  const t = addr(zm, 7.5);
  // sqrt(2pi) t^(z-1/2) e^-t x
  return mul(scale(mul(pow(t, addr(zm, 0.5)), exp(neg(t))), Math.sqrt(2 * PI)), x);
}

export function gamma(z) {
  const [x, y] = z;
  if (Number.isNaN(x) || Number.isNaN(y)) return C.NAN;
  if (y === 0) {
    if (Number.isInteger(x)) {
      if (x <= 0) return [Infinity, 0]; // pole (complex infinity)
      if (x < 171) {
        let r = 1;
        for (let i = 2; i < x; i++) r *= i;
        return [r, 0];
      }
      return [Infinity, 0];
    }
    if (x > 171.7) return [Infinity, 0];
  }
  if (x < 0.5) {
    // reflection: pi / (sin(pi z) Gamma(1 - z))
    const s = sin(scale(z, PI));
    return div([PI, 0], mul(s, gamma([1 - x, -y])));
  }
  if (Math.hypot(x, y) < 140) return lanczos(z);
  return exp(loggamma(z));
}

// The principal branch of log Gamma (continuous away from the negative real axis,
// as in mpmath / Mathematica LogGamma). Stirling series after shifting Re z >= 12.
export function loggamma(z) {
  let [x, y] = z;
  if (Number.isNaN(x) || Number.isNaN(y)) return C.NAN;
  if (y === 0 && x <= 0 && Number.isInteger(x)) return [Infinity, 0];
  let shift = [0, 0];
  if (x < 12) {
    const n = Math.ceil(12 - x);
    for (let k = 0; k < n; k++) shift = add(shift, log([x + k, y]));
    x += n;
  }
  const w = [x, y];
  const lw = log(w);
  // (w - 1/2) log w - w + log(2pi)/2 + sum B2k / (2k(2k-1) w^(2k-1))
  let s = add(sub(mul(addr(w, -0.5), lw), w), [C.LN_2PI / 2, 0]);
  const w2 = inv(C.sqr(w));
  let p = inv(w);
  for (let k = 1; k <= 10; k++) {
    s = add(s, scale(p, B2K[k - 1] / (2 * k * (2 * k - 1))));
    p = mul(p, w2);
  }
  return sub(s, shift);
}

// log|Gamma(x)| for real x
export function lgammaReal(x) {
  return C.abs(gamma([x, 0])) < 1e300 ? Math.log(Math.abs(gamma([x, 0])[0])) : loggamma([x, 0])[0];
}

export function digamma(z) {
  let [x, y] = z;
  if (y === 0 && x <= 0 && Number.isInteger(x)) return [NaN, 0];
  if (x < 0.5) {
    // psi(1 - z) - pi cot(pi z)
    return sub(digamma([1 - x, -y]), scale(C.cot(scale(z, PI)), PI));
  }
  let acc = [0, 0];
  while (x < 12) {
    acc = add(acc, inv([x, y]));
    x += 1;
  }
  const w = [x, y];
  // log w - 1/(2w) - sum B2k / (2k w^2k)
  let s = sub(log(w), scale(inv(w), 0.5));
  const w2 = inv(C.sqr(w));
  let p = w2;
  for (let k = 1; k <= 10; k++) {
    s = sub(s, scale(p, B2K[k - 1] / (2 * k)));
    p = mul(p, w2);
  }
  return sub(s, acc);
}

// psi^(n)(z) = (-1)^(n+1) n! zeta(n+1, z)
export function polygamma(n, z) {
  const m = n[0];
  if (n[1] !== 0 || !Number.isInteger(m) || m < 0) return C.NAN;
  if (m === 0) return digamma(z);
  let f = 1;
  for (let i = 2; i <= m; i++) f *= i;
  return scale(hurwitz([m + 1, 0], z), (m % 2 ? 1 : -1) * f);
}

export const factorial = (z) => gamma(addr(z, 1));
export const rgamma = (z) => (C.isNonPosInt(z) ? [0, 0] : inv(gamma(z)));

export function beta(a, b) {
  if (C.isNonPosInt(add(a, b)) && !C.isNonPosInt(a) && !C.isNonPosInt(b)) return [0, 0];
  if (abs(a) + abs(b) < 100) return div(mul(gamma(a), gamma(b)), gamma(add(a, b)));
  return exp(sub(add(loggamma(a), loggamma(b)), loggamma(add(a, b))));
}

export function binomial(n, k) {
  // n! / (k! (n-k)!), with the usual limits at the poles
  if (C.isInt(n) && C.isInt(k)) {
    const N = n[0];
    const K = k[0];
    if (N >= 0) {
      if (K < 0 || K > N) return [0, 0];
      let r = 1;
      const kk = Math.min(K, N - K);
      for (let i = 1; i <= kk; i++) r = (r * (N - kk + i)) / i;
      return [Math.round(r) === r || r > 1e15 ? r : Math.round(r * 1e6) / 1e6, 0];
    }
    if (K < 0) return [0, 0];
    // negative integer n: (-1)^k C(k - n - 1, k)
    const v = binomial([K - N - 1, 0], k);
    return [K % 2 ? -v[0] : v[0], 0];
  }
  return mul(gamma(addr(n, 1)), mul(rgamma(addr(k, 1)), rgamma(addr(sub(n, k), 1))));
}

export const pochhammer = (a, n) => mul(gamma(add(a, n)), rgamma(a));
export const fallingFactorial = (a, n) => mul(gamma(addr(a, 1)), rgamma(addr(sub(a, n), 1)));
export const harmonic = (z) => addr(digamma(addr(z, 1)), C.EULER);

// ---------------------------------------------------------------- zeta family
// Hurwitz zeta  sum_{k>=0} (k + a)^-s  by Euler–Maclaurin. Valid for every s != 1.
export function hurwitz(s, a) {
  const [sr, si] = s;
  if (Number.isNaN(sr) || Number.isNaN(si) || Number.isNaN(a[0]) || Number.isNaN(a[1])) return C.NAN;
  if (sr === 1 && si === 0) return [Infinity, 0];
  if (C.isNonPosInt(a) && sr > 0) return [Infinity, 0];
  const M = EM.length;
  // choose N so that |s + 2M| / (2 pi |a + N|) <= 1/4
  const need = (Math.hypot(sr, si) + 2 * M) * 0.64;
  let N = Math.max(10, Math.ceil(need - a[0]));
  if (N > 40000) N = 40000;
  const ms = [-sr, -si];
  let sum = [0, 0];
  for (let k = 0; k < N; k++) {
    const b = [a[0] + k, a[1]];
    sum = add(sum, pow(b, ms));
  }
  const aN = [a[0] + N, a[1]];
  const laN = log(aN);
  const aNs = exp(mul(ms, laN)); // (a+N)^-s
  // (a+N)^(1-s)/(s-1) + (a+N)^-s / 2
  sum = add(sum, div(mul(aNs, aN), addr(s, -1)));
  sum = add(sum, scale(aNs, 0.5));
  // sum_j B2j/(2j)! (s)_(2j-1) (a+N)^(-s-2j+1)
  let rising = s; // (s)_1
  let term = div(aNs, aN); // (a+N)^(-s-1)
  const inv2 = inv(C.sqr(aN));
  for (let j = 0; j < M; j++) {
    const t = scale(mul(rising, term), EM[j]);
    sum = add(sum, t);
    if (abs(t) < 1e-17 * abs(sum)) break;
    rising = mul(rising, mul(addr(s, 2 * j + 1), addr(s, 2 * j + 2)));
    term = mul(term, inv2);
  }
  return sum;
}

// Riemann zeta. Functional equation for Re s < 0 (computed in log form so huge
// imaginary parts do not overflow).
export function zeta(s) {
  const [sr, si] = s;
  if (Number.isNaN(sr) || Number.isNaN(si)) return C.NAN;
  if (sr === 1 && si === 0) return [Infinity, 0];
  if (si === 0 && sr <= 0 && Number.isInteger(sr)) {
    if (sr === 0) return [-0.5, 0];
    if (sr % 2 === 0) return [0, 0];
    return [-bernoulli(1 - sr) / (1 - sr), 0];
  }
  if (si === 0 && sr > 60) return [1 + Math.pow(2, -sr), 0];
  if (sr >= 0) return hurwitz(s, [1, 0]);
  // zeta(s) = 2^s pi^(s-1) sin(pi s/2) Gamma(1-s) zeta(1-s)
  const one = [1 - sr, -si];
  const l = add(add(scale(s, Math.LN2), scale(addr(s, -1), C.LN_PI)), add(C.logSin(scale(s, PI / 2)), loggamma(one)));
  return mul(exp(l), zeta(one));
}

// Dirichlet eta (alternating zeta)
export function eta(s) {
  if (s[0] === 1 && s[1] === 0) return [Math.LN2, 0];
  return mul(sub([1, 0], pow([2, 0], [1 - s[0], -s[1]])), zeta(s));
}

// Riemann xi:  s(s-1) pi^(-s/2) Gamma(s/2) zeta(s) / 2
export function xi(s) {
  if ((s[0] === 0 || s[0] === 1) && s[1] === 0) return [0.5, 0];
  if (s[0] < 0.5) return xi([1 - s[0], -s[1]]); // xi(s) = xi(1-s)
  const h = scale(s, 0.5);
  const l = add(scale(h, -C.LN_PI), loggamma(h));
  return scale(mul(mul(s, addr(s, -1)), mul(exp(l), zeta(s))), 0.5);
}

// Riemann–Siegel theta and Z (real on the real axis; the zeros of Z(t) are the
// non-trivial zeros of zeta on the critical line)
export function siegelTheta(t) {
  const a = loggamma([0.25 - t[1] / 2, t[0] / 2]); // logGamma(1/4 + i t/2)
  const b = loggamma([0.25 + t[1] / 2, -t[0] / 2]); // logGamma(1/4 - i t/2)
  const d = sub(a, b); // 2i Im(...) for real t
  return sub([d[1] / 2, -d[0] / 2], scale(t, C.LN_PI / 2));
}
export function siegelZ(t) {
  const th = siegelTheta(t);
  const z = zeta([0.5 - t[1], t[0]]);
  return mul(exp(C.mulI(th)), z);
}

// Dirichlet beta  sum (-1)^k (2k+1)^-s
export function dirichletBeta(s) {
  if (s[0] < 0) {
    const o = [1 - s[0], -s[1]];
    // beta(s) = (2/pi)^(1-s) sin(pi(1-s)/2) Gamma(1-s) beta(1-s)
    return mul(mul(pow([2 / PI, 0], o), sin(scale(o, PI / 2))), mul(gamma(o), dirichletBeta(o)));
  }
  return mul(pow([4, 0], neg(s)), sub(hurwitz(s, [0.25, 0]), hurwitz(s, [0.75, 0])));
}

// Bernoulli numbers (B1 = -1/2)
const BERN = [1, -0.5];
export function bernoulli(n) {
  if (!Number.isInteger(n) || n < 0) return NaN;
  if (n === 1) return -0.5;
  if (n % 2 === 1) return 0;
  if (n === 0) return 1;
  if (BERN[n] !== undefined) return BERN[n];
  // B_2k = (-1)^(k+1) 2 (2k)! zeta(2k) / (2 pi)^2k
  const k = n / 2;
  const lg = loggamma([n + 1, 0])[0] - n * Math.log(2 * PI);
  const z = n >= 40 ? 1 + Math.pow(2, -n) + Math.pow(3, -n) : hurwitz([n, 0], [1, 0])[0];
  const v = (k % 2 ? 2 : -2) * Math.exp(lg) * z;
  BERN[n] = v;
  return v;
}

// Bernoulli polynomial B_n(x) = sum C(n,k) B_k x^(n-k)
export function bernoulliPoly(n, x) {
  let s = [0, 0];
  let binom = 1;
  for (let k = 0; k <= n; k++) {
    const b = bernoulli(k);
    if (b !== 0) s = add(s, scale(C.powi(x, n - k), binom * b));
    binom = (binom * (n - k)) / (k + 1);
  }
  return s;
}

// --------------------------------------------------------------- polylogarithm
let zetaCache = { key: null, vals: [] };
function zetaShift(s, k) {
  // zeta(s - k), cached for the current s (domain colouring keeps s fixed)
  const key = `${s[0]},${s[1]}`;
  if (zetaCache.key !== key) zetaCache = { key, vals: [] };
  const v = zetaCache.vals;
  if (!v[k]) v[k] = zeta([s[0] - k, s[1]]);
  return v[k];
}

export function polylog(s, z) {
  if (!C.finite(s) || !C.finite(z)) return C.NAN;
  const sInt = C.isInt(s);
  const n = s[0];
  if (z[0] === 0 && z[1] === 0) return [0, 0];
  if (sInt && n === 0) return div(z, sub([1, 0], z));
  if (sInt && n === 1) return neg(log(sub([1, 0], z)));
  if (z[0] === 1 && z[1] === 0) return s[0] > 1 ? zeta(s) : [Infinity, 0];
  const az = abs(z);
  if (az <= 0.5) {
    // direct series
    let sum = [0, 0];
    let zk = z;
    for (let k = 1; k < 200; k++) {
      const t = div(zk, pow([k, 0], s));
      sum = add(sum, t);
      if (abs(t) < 1e-17 * abs(sum)) break;
      zk = mul(zk, z);
    }
    return sum;
  }
  const mu = log(z);
  if (abs(mu) < 4.5) {
    // Li_s(e^mu) = Gamma(1-s)(-mu)^(s-1) + sum zeta(s-k) mu^k / k!   (s not a positive integer)
    // Li_n(e^mu) = mu^(n-1)/(n-1)! [H_(n-1) - log(-mu)] + sum_(k != n-1) zeta(n-k) mu^k / k!
    let sum = [0, 0];
    let muk = [1, 0];
    let fact = 1;
    for (let k = 0; k < 150; k++) {
      if (k > 0) {
        muk = mul(muk, mu);
        fact *= k;
      }
      if (sInt && n >= 1 && k === n - 1) {
        let H = 0;
        for (let j = 1; j <= n - 1; j++) H += 1 / j;
        sum = add(sum, scale(mul(muk, sub([H, 0], log(neg(mu)))), 1 / fact));
        continue;
      }
      const zk = sInt ? zetaInt(n - k) : zetaShift(s, k);
      const t = scale(mul(zk, muk), 1 / fact);
      sum = add(sum, t);
      const small = abs(t) !== 0 && abs(t) < 1e-17 * Math.max(1, abs(sum));
      if (k > 4 && small) break;
    }
    if (!(sInt && n >= 1)) sum = add(sum, mul(gamma([1 - s[0], -s[1]]), pow(neg(mu), addr(s, -1))));
    return sum;
  }
  if (sInt) {
    // inversion: Li_n(z) + (-1)^n Li_n(1/z) = -(2 pi i)^n / n! B_n(1/2 + log(-z)/(2 pi i))
    const other = polylog(s, inv(z));
    if (n < 0) return scale(other, (-n) % 2 === 0 ? -1 : 1);
    const x = addr(div(log(neg(z)), [0, 2 * PI]), 0.5);
    let f = 1;
    for (let i = 2; i <= n; i++) f *= i;
    const rhs = scale(mul(C.powi([0, 2 * PI], n), bernoulliPoly(n, x)), -1 / f);
    return sub(rhs, scale(other, n % 2 === 0 ? 1 : -1));
  }
  // Jonquière: Li_s(z) = Gamma(1-s)/(2pi)^(1-s) [i^(1-s) zeta(1-s, 1/2 + log(-z)/(2 pi i)) + i^(s-1) zeta(1-s, 1/2 - log(-z)/(2 pi i))]
  const oms = [1 - s[0], -s[1]];
  const L = div(log(neg(z)), [0, 2 * PI]);
  const t1 = mul(pow(C.I, oms), hurwitz(oms, addr(L, 0.5)));
  const t2 = mul(pow(C.I, neg(oms)), hurwitz(oms, sub([0.5, 0], L)));
  return mul(div(gamma(oms), pow([2 * PI, 0], oms)), add(t1, t2));
}

const ZINT = new Map();
function zetaInt(m) {
  if (!ZINT.has(m)) ZINT.set(m, m === 1 ? [0, 0] : zeta([m, 0]));
  return ZINT.get(m);
}

// ---------------------------------------------------------------- error functions
export function erf(z) {
  const [x, y] = z;
  if (y === 0) return [erfReal(x), 0];
  if (x < 0) return neg(erf([-x, -y]));
  const m = Math.hypot(x, y);
  if (m < 3 || x < 1.5) {
    // Taylor: 2/sqrt(pi) sum (-1)^n z^(2n+1) / (n! (2n+1))
    const z2 = C.sqr(z);
    let term = z;
    let sum = z;
    for (let n = 1; n < 4000; n++) {
      term = scale(mul(term, z2), -1 / n);
      const add1 = scale(term, 1 / (2 * n + 1));
      sum = add(sum, add1);
      if (abs(add1) < 1e-17 * abs(sum)) break;
      if (!C.finite(sum)) break;
    }
    return scale(sum, 2 / SQRT_PI);
  }
  return sub([1, 0], erfcCF(z));
}

function erfcCF(z) {
  // erfc z = e^(-z^2)/sqrt(pi) * 1/(z + (1/2)/(z + 1/(z + (3/2)/(z + ...))))   (Re z > 0)
  let f = z;
  for (let k = 120; k >= 1; k--) f = add(z, div([k / 2, 0], f));
  return div(exp(neg(C.sqr(z))), scale(f, SQRT_PI));
}

export function erfc(z) {
  if (z[0] >= 1.5 && Math.hypot(z[0], z[1]) >= 3) return erfcCF(z);
  if (z[1] === 0 && z[0] > 0) return [erfcReal(z[0]), 0];
  return sub([1, 0], erf(z));
}
export const erfi = (z) => {
  const e = erf(C.mulI(z));
  return [e[1], -e[0]]; // -i erf(iz)
};

function erfReal(x) {
  if (Number.isNaN(x)) return NaN;
  const ax = Math.abs(x);
  if (ax > 6) return Math.sign(x);
  if (ax < 2.5) {
    let sum = ax;
    let term = ax;
    for (let n = 1; n < 100; n++) {
      term *= (-ax * ax) / n;
      const a = term / (2 * n + 1);
      sum += a;
      if (Math.abs(a) < 1e-17 * Math.abs(sum)) break;
    }
    return Math.sign(x) * (2 / SQRT_PI) * sum;
  }
  return Math.sign(x) * (1 - erfcReal(ax));
}
function erfcReal(x) {
  if (x < 2.5) return 1 - erfReal(x);
  let f = x;
  for (let k = 80; k >= 1; k--) f = x + k / 2 / f;
  return Math.exp(-x * x) / SQRT_PI / f;
}

// Fresnel integrals S(z), C(z) (normalised: sin(pi t^2 / 2))
export function fresnelS(z) {
  const k = SQRT_PI / 2;
  const a = erf(scale(mul([1, 1], z), k));
  const b = erf(scale(mul([1, -1], z), k));
  return mul([0.25, 0.25], sub(a, C.mulI(b)));
}
export function fresnelC(z) {
  const k = SQRT_PI / 2;
  const a = erf(scale(mul([1, 1], z), k));
  const b = erf(scale(mul([1, -1], z), k));
  return mul([0.25, -0.25], add(a, C.mulI(b)));
}

// ---------------------------------------------------------------- exponential integrals
export function e1(z) {
  const [x, y] = z;
  if (x === 0 && y === 0) return [Infinity, 0];
  const m = Math.hypot(x, y);
  if (m < 2.5 || (x < 0 && Math.abs(y) < 10 + m * 0)) {
    if (m > 40 && x < 0) {
      // large negative real part: asymptotic e^-z/z sum (-1)^k k!/z^k, plus the branch term
      return e1Asym(z);
    }
    // -gamma - log z - sum (-z)^k / (k k!)
    let term = [1, 0];
    let sum = [0, 0];
    for (let k = 1; k < 500; k++) {
      term = scale(mul(term, neg(z)), 1 / k);
      const t = scale(term, 1 / k);
      sum = add(sum, t);
      if (abs(t) < 1e-17 * Math.max(1e-300, abs(sum))) break;
    }
    return sub(sub([-C.EULER, 0], log(z)), sum);
  }
  // continued fraction  e^-z / (z + 1/(1 + 1/(z + 2/(1 + 2/(z + ...)))))
  let f = z;
  for (let k = 80; k >= 1; k--) f = add(z, div([k, 0], add([1, 0], div([k, 0], f))));
  return div(exp(neg(z)), f);
}
function e1Asym(z) {
  let sum = [1, 0];
  let term = [1, 0];
  for (let k = 1; k < 60; k++) {
    term = scale(div(term, z), -k);
    if (abs(term) > abs(sum) * 0.5 && k > 3) break;
    sum = add(sum, term);
  }
  const main = div(mul(exp(neg(z)), sum), z);
  // principal branch: add -i pi sign(Im z) on the far left (the series misses it)
  return add(main, [0, z[1] >= 0 ? -PI : PI]);
}

// Ei(z) = -E1(-z) + log z - log(-z)   (for real x > 0 this is the usual Cauchy principal value)
export function ei(z) {
  const m = abs(z);
  if (m < 40 || z[0] < 0) {
    if (m < 40) {
      // gamma + log z + sum z^k/(k k!)
      let term = [1, 0];
      let sum = [0, 0];
      for (let k = 1; k < 600; k++) {
        term = scale(mul(term, z), 1 / k);
        const t = scale(term, 1 / k);
        sum = add(sum, t);
        if (abs(t) < 1e-17 * Math.max(1e-300, abs(sum))) break;
      }
      const out = add(add([C.EULER, 0], log(z)), sum);
      if (z[1] === 0) out[1] = 0;
      return out;
    }
  }
  const out = add(neg(e1(neg(z))), sub(log(z), log(neg(z))));
  if (z[1] === 0) out[1] = 0;
  return out;
}
export const li = (z) => (z[0] === 1 && z[1] === 0 ? [-Infinity, 0] : ei(log(z)));
export const liOffset = (z) => sub(li(z), li([2, 0]));

export function si(z) {
  if (abs(z) < 16) {
    const z2 = C.sqr(z);
    let term = z;
    let sum = z;
    for (let k = 1; k < 300; k++) {
      term = scale(mul(term, z2), -1 / ((2 * k) * (2 * k + 1)));
      const t = scale(term, 1 / (2 * k + 1));
      sum = add(sum, t);
      if (abs(t) < 1e-17 * abs(sum)) break;
    }
    return sum;
  }
  // Si(z) = pi/2 + (E1(iz) - E1(-iz)) / (2i)     (Re z > 0); odd
  if (z[0] < 0) return neg(si(neg(z)));
  const d = sub(e1(C.mulI(z)), e1(neg(C.mulI(z))));
  const out = add([PI / 2, 0], [d[1] / 2, -d[0] / 2]);
  if (z[1] === 0) out[1] = 0;
  return out;
}
export function ci(z) {
  if (abs(z) < 16) {
    const z2 = C.sqr(z);
    let term = [1, 0];
    let sum = [0, 0];
    for (let k = 1; k < 300; k++) {
      term = scale(mul(term, z2), -1 / ((2 * k - 1) * (2 * k)));
      const t = scale(term, 1 / (2 * k));
      sum = add(sum, t);
      if (abs(t) < 1e-17 * Math.max(1e-300, abs(sum))) break;
    }
    return add(add([C.EULER, 0], log(z)), sum);
  }
  if (z[0] < 0) {
    // Ci(-z) = Ci(z) - i pi  (Im z >= 0)
    const c0 = ci(neg(z));
    return add(c0, [0, z[1] >= 0 ? PI : -PI]);
  }
  const out = scale(add(e1(C.mulI(z)), e1(neg(C.mulI(z)))), -0.5);
  if (z[1] === 0) out[1] = 0;
  return out;
}
export function shi(z) {
  // Shi(z) = -i Si(iz)
  const s = si(C.mulI(z));
  return [s[1], -s[0]];
}
export function chi(z) {
  // Chi(z) = Ci(iz) - i pi/2   (for Re z > 0)
  if (abs(z) < 16 || z[0] >= 0) {
    const z2 = C.sqr(z);
    let term = [1, 0];
    let sum = [0, 0];
    for (let k = 1; k < 400; k++) {
      term = scale(mul(term, z2), 1 / ((2 * k - 1) * (2 * k)));
      const t = scale(term, 1 / (2 * k));
      sum = add(sum, t);
      if (abs(t) < 1e-17 * Math.max(1e-300, abs(sum))) break;
    }
    return add(add([C.EULER, 0], log(z)), sum);
  }
  return sub(ci(C.mulI(z)), [0, PI / 2]);
}

// ---------------------------------------------------------------- incomplete gamma
// lower gamma(s, z)
export function gammaLower(s, z) {
  if (z[0] === 0 && z[1] === 0) return [0, 0];
  if (abs(z) > abs(s) + 30 && z[0] > 0) return sub(gamma(s), gammaUpper(s, z));
  // z^s e^-z sum z^k / (s (s+1) ... (s+k))
  let term = inv(s);
  let sum = term;
  for (let k = 1; k < 2000; k++) {
    term = div(mul(term, z), addr(s, k));
    sum = add(sum, term);
    if (abs(term) < 1e-17 * abs(sum)) break;
  }
  return mul(mul(pow(z, s), exp(neg(z))), sum);
}
// upper Gamma(s, z)
export function gammaUpper(s, z) {
  if (z[0] === 0 && z[1] === 0) return gamma(s);
  if (abs(z) < abs(s) + 2 || z[0] < 0.5) return sub(gamma(s), gammaLower(s, z));
  // Legendre continued fraction (modified Lentz)
  const tiny = 1e-300;
  let b = addr(sub(z, s), 1);
  let cc = [1 / tiny, 0];
  let d = inv(b);
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = scale(sub(s, [i, 0]), i); // -i (i - s)
    b = addr(b, 2);
    d = add(mul(an, d), b);
    if (abs(d) < tiny) d = [tiny, 0];
    cc = add(b, div(an, cc));
    if (abs(cc) < tiny) cc = [tiny, 0];
    d = inv(d);
    const del = mul(d, cc);
    h = mul(h, del);
    if (abs(addr(del, -1)) < 1e-16) break;
  }
  return mul(mul(pow(z, s), exp(neg(z))), h);
}
export const gammaP = (s, z) => mul(gammaLower(s, z), rgamma(s));
export const gammaQ = (s, z) => mul(gammaUpper(s, z), rgamma(s));

// ---------------------------------------------------------------- Bessel functions
const besselA = (nu, k) => {
  // a_k(nu) = prod_{j=1..k} (4 nu^2 - (2j-1)^2) / (k! 8^k)
  let p = [1, 0];
  const mu4 = scale(C.sqr(nu), 4);
  for (let j = 1; j <= k; j++) p = scale(mul(p, addr(mu4, -(2 * j - 1) * (2 * j - 1))), 1 / (j * 8));
  return p;
};

function besselJSeries(nu, z) {
  // sum (-1)^k (z/2)^(2k+nu) / (k! Gamma(k+nu+1))
  const h = scale(z, 0.5);
  let term = mul(pow(h, nu), rgamma(addr(nu, 1)));
  let sum = term;
  const q = neg(C.sqr(h));
  for (let k = 1; k < 500; k++) {
    term = div(mul(term, q), scale(addr(nu, k), k));
    sum = add(sum, term);
    if (abs(term) < 1e-17 * abs(sum) && k > 2) break;
  }
  return sum;
}

// Hankel asymptotic: returns [P, Q] series and chi = z - nu pi/2 - pi/4
function hankelPQ(nu, z) {
  let P = [1, 0];
  let Q = [0, 0];
  let zp = [1, 0];
  const iz = inv(z);
  let last = Infinity;
  for (let k = 1; k < 60; k++) {
    zp = mul(zp, iz);
    const t = mul(besselA(nu, k), zp);
    const m = abs(t);
    if (m > last) break;
    last = m;
    const sign = Math.floor(k / 2) % 2 === 0 ? 1 : -1;
    if (k % 2 === 0) P = add(P, scale(t, sign));
    else Q = add(Q, scale(t, sign));
    if (m < 1e-17) break;
  }
  return [P, Q];
}

const intOrder = (nu) => nu[1] === 0 && Math.abs(nu[0] - Math.round(nu[0])) < 1e-12;

export function besselJ(nu, z) {
  if (!C.finite(nu) || !C.finite(z)) return C.NAN;
  if (intOrder(nu) && nu[0] < 0) {
    const n = Math.round(-nu[0]);
    const v = besselJ([n, 0], z);
    return n % 2 ? neg(v) : v;
  }
  if (z[0] === 0 && z[1] === 0) return nu[0] === 0 && nu[1] === 0 ? [1, 0] : [0, 0];
  if (abs(z) > 22 + abs(nu) * abs(nu) * 0.5 && z[0] > 0) {
    const [P, Q] = hankelPQ(nu, z);
    const chi = sub(z, [(nu[0] * PI) / 2 + PI / 4, (nu[1] * PI) / 2]);
    return mul(sqrt(div([2 / PI, 0], z)), sub(mul(P, cos(chi)), mul(Q, sin(chi))));
  }
  if (abs(z) > 22 + abs(nu) * abs(nu) * 0.5 && z[0] < 0 && intOrder(nu)) {
    const n = Math.round(nu[0]);
    const v = besselJ(nu, neg(z));
    return n % 2 ? neg(v) : v;
  }
  return besselJSeries(nu, z);
}

export function besselY(nu, z) {
  if (!C.finite(nu) || !C.finite(z)) return C.NAN;
  if (z[0] === 0 && z[1] === 0) return [-Infinity, 0];
  if (intOrder(nu) && nu[0] < 0) {
    const n = Math.round(-nu[0]);
    const v = besselY([n, 0], z);
    return n % 2 ? neg(v) : v;
  }
  if (abs(z) > 22 + abs(nu) * abs(nu) * 0.5 && z[0] > 0) {
    const [P, Q] = hankelPQ(nu, z);
    const chi = sub(z, [(nu[0] * PI) / 2 + PI / 4, (nu[1] * PI) / 2]);
    return mul(sqrt(div([2 / PI, 0], z)), add(mul(P, sin(chi)), mul(Q, cos(chi))));
  }
  if (!intOrder(nu)) {
    const s = sin(scale(nu, PI));
    return div(sub(mul(besselJ(nu, z), cos(scale(nu, PI))), besselJ(neg(nu), z)), s);
  }
  // integer order n
  const n = Math.round(nu[0]);
  const h = scale(z, 0.5);
  let s1 = [0, 0];
  for (let k = 0; k < n; k++) {
    s1 = add(s1, scale(C.powi(h, 2 * k - n), factReal(n - k - 1) / factReal(k)));
  }
  let s2 = [0, 0];
  const q = neg(C.sqr(h));
  let term = scale(C.powi(h, n), 1 / factReal(n)); // (z/2)^n / (0! n!)
  const H = (m) => {
    let s = 0;
    for (let j = 1; j <= m; j++) s += 1 / j;
    return s;
  };
  let hk = 0;
  let hnk = H(n);
  for (let k = 0; k < 500; k++) {
    const t = scale(term, 2 * -C.EULER + hk + hnk);
    s2 = add(s2, t);
    if (k > 2 && abs(t) < 1e-17 * Math.max(1e-300, abs(s2))) break;
    term = div(mul(term, q), [(k + 1) * (n + k + 1), 0]);
    hk += 1 / (k + 1);
    hnk += 1 / (n + k + 1);
  }
  const J = besselJ([n, 0], z);
  return sub(sub(scale(mul(J, log(h)), 2 / PI), scale(s1, 1 / PI)), scale(s2, 1 / PI));
}

function factReal(n) {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function besselISeries(nu, z) {
  const h = scale(z, 0.5);
  let term = mul(pow(h, nu), rgamma(addr(nu, 1)));
  let sum = term;
  const q = C.sqr(h);
  for (let k = 1; k < 3000; k++) {
    term = div(mul(term, q), scale(addr(nu, k), k));
    sum = add(sum, term);
    if (abs(term) < 1e-17 * abs(sum) && k > 2) break;
    if (!C.finite(sum)) break;
  }
  return sum;
}

export function besselI(nu, z) {
  if (!C.finite(nu) || !C.finite(z)) return C.NAN;
  if (intOrder(nu) && nu[0] < 0) return besselI([-Math.round(nu[0]), 0], z);
  if (z[0] === 0 && z[1] === 0) return nu[0] === 0 && nu[1] === 0 ? [1, 0] : [0, 0];
  if (abs(z) > 22 && Math.abs(z[0]) < Math.abs(z[1])) {
    // I_nu(z) = i^nu J_nu(-iz)  (upper half plane),  i^-nu J_nu(iz)  (lower)
    if (z[1] >= 0) return mul(exp(scale(C.mulI(nu), PI / 2)), besselJ(nu, C.mulI(neg(z))));
    return mul(exp(scale(C.mulI(nu), -PI / 2)), besselJ(nu, C.mulI(z)));
  }
  return besselISeries(nu, z);
}

export function besselK(nu, z) {
  if (!C.finite(nu) || !C.finite(z)) return C.NAN;
  if (z[0] === 0 && z[1] === 0) return [Infinity, 0];
  if (nu[1] === 0 && nu[0] < 0) nu = [-nu[0], 0]; // K_{-nu} = K_nu
  if (z[0] > 0 && Math.abs(z[1]) <= 3 * z[0]) {
    // K_nu(z) = int_0^inf e^(-z cosh t) cosh(nu t) dt, trapezoid rule (double-exponential decay)
    const h = 0.05;
    let sum = scale(exp(neg(z)), 0.5);
    for (let k = 1; k < 4000; k++) {
      const t = k * h;
      const ch = Math.cosh(t);
      if (z[0] * ch > 745) break;
      const term = mul(exp(scale(neg(z), ch)), cosh_(scale(nu, t)));
      sum = add(sum, term);
      if (abs(term) < 1e-18 * abs(sum)) break;
    }
    return scale(sum, h);
  }
  if (abs(z) > 20) {
    // sqrt(pi/(2z)) e^-z sum a_k(nu) / z^k
    let s = [1, 0];
    let zp = [1, 0];
    const iz = inv(z);
    let last = Infinity;
    for (let k = 1; k < 60; k++) {
      zp = mul(zp, iz);
      const t = mul(besselA(nu, k), zp);
      if (abs(t) > last) break;
      last = abs(t);
      s = add(s, t);
    }
    return mul(mul(sqrt(div([PI / 2, 0], z)), exp(neg(z))), s);
  }
  if (!intOrder(nu)) {
    return scale(div(sub(besselI(neg(nu), z), besselI(nu, z)), sin(scale(nu, PI))), PI / 2);
  }
  const n = Math.round(nu[0]);
  const h = scale(z, 0.5);
  let s1 = [0, 0];
  for (let k = 0; k < n; k++) s1 = add(s1, scale(C.powi(h, 2 * k - n), ((k % 2 ? -1 : 1) * factReal(n - k - 1)) / factReal(k)));
  let s2 = [0, 0];
  const q = C.sqr(h);
  let term = scale(C.powi(h, n), 1 / factReal(n));
  let hk = 0;
  let hnk = 0;
  for (let j = 1; j <= n; j++) hnk += 1 / j;
  for (let k = 0; k < 500; k++) {
    const t = scale(term, -2 * C.EULER + hk + hnk);
    s2 = add(s2, t);
    if (k > 2 && abs(t) < 1e-17 * Math.max(1e-300, abs(s2))) break;
    term = div(mul(term, q), [(k + 1) * (n + k + 1), 0]);
    hk += 1 / (k + 1);
    hnk += 1 / (n + k + 1);
  }
  const I0 = besselI([n, 0], z);
  const sg = n % 2 ? 1 : -1; // (-1)^(n+1)
  return add(add(scale(s1, 0.5), scale(mul(log(h), I0), sg)), scale(s2, -sg * 0.5));
}
const cosh_ = (a) => C.cosh(a);

export const hankel1 = (nu, z) => add(besselJ(nu, z), C.mulI(besselY(nu, z)));
export const hankel2 = (nu, z) => sub(besselJ(nu, z), C.mulI(besselY(nu, z)));
// spherical Bessel j_n, y_n
export const sphJ = (n, z) => (z[0] === 0 && z[1] === 0 ? (n[0] === 0 ? [1, 0] : [0, 0]) : mul(sqrt(div([PI / 2, 0], z)), besselJ(addr(n, 0.5), z)));
export const sphY = (n, z) => mul(sqrt(div([PI / 2, 0], z)), besselY(addr(n, 0.5), z));

// ---------------------------------------------------------------- Airy functions
const AI0 = 0.3550280538878172; // Ai(0)
const AIP0 = 0.2588194037928068; // -Ai'(0)

function airySeries(z) {
  // Ai = c1 f - c2 g,  Bi = sqrt(3) (c1 f + c2 g)
  const z3 = C.powi(z, 3);
  let f = [1, 0];
  let g = z;
  let tf = [1, 0];
  let tg = z;
  for (let k = 1; k < 300; k++) {
    tf = div(mul(tf, z3), [(3 * k - 1) * (3 * k), 0]);
    tg = div(mul(tg, z3), [(3 * k) * (3 * k + 1), 0]);
    f = add(f, tf);
    g = add(g, tg);
    if (abs(tf) + abs(tg) < 1e-17 * (abs(f) + abs(g))) break;
  }
  return [f, g];
}

function airyAiAsym(z) {
  // e^-zeta / (2 sqrt(pi) z^(1/4)) sum (-1)^k u_k zeta^-k,  |arg z| <= 2pi/3
  const zeta = scale(pow(z, [1.5, 0]), 2 / 3);
  let s = [1, 0];
  let u = 1;
  let zp = [1, 0];
  const iz = inv(zeta);
  let last = Infinity;
  for (let k = 1; k < 40; k++) {
    u = (u * (6 * k - 5) * (6 * k - 3) * (6 * k - 1)) / ((2 * k - 1) * 216 * k);
    zp = mul(zp, iz);
    const t = scale(zp, k % 2 ? -u : u);
    if (abs(t) > last) break;
    last = abs(t);
    s = add(s, t);
    if (last < 1e-17) break;
  }
  return div(mul(exp(neg(zeta)), s), scale(pow(z, [0.25, 0]), 2 * SQRT_PI));
}

const OMEGA = [-0.5, Math.sqrt(3) / 2];
const OMEGA2 = [-0.5, -Math.sqrt(3) / 2];

export function airyAi(z) {
  if (!C.finite(z)) return C.NAN;
  if (abs(z) <= 5) {
    const [f, g] = airySeries(z);
    return sub(scale(f, AI0), scale(g, AIP0));
  }
  if (Math.abs(C.arg(z)) <= (2 * PI) / 3 + 1e-12) return airyAiAsym(z);
  // Ai(z) = -omega Ai(omega z) - omega^2 Ai(omega^2 z)
  return neg(add(mul(OMEGA, airyAi(mul(OMEGA, z))), mul(OMEGA2, airyAi(mul(OMEGA2, z)))));
}

export function airyBi(z) {
  if (!C.finite(z)) return C.NAN;
  if (abs(z) <= 5) {
    const [f, g] = airySeries(z);
    return scale(add(scale(f, AI0), scale(g, AIP0)), Math.sqrt(3));
  }
  // Bi(z) = e^(i pi/6) Ai(omega z) + e^(-i pi/6) Ai(omega^2 z)
  const e = [Math.cos(PI / 6), Math.sin(PI / 6)];
  const out = add(mul(e, airyAi(mul(OMEGA, z))), mul(C.conj(e), airyAi(mul(OMEGA2, z))));
  if (z[1] === 0) out[1] = 0;
  return out;
}

// ---------------------------------------------------------------- Lambert W
export function lambertW(k, z) {
  const kk = Math.round(k[0]);
  if (!C.finite(z)) return C.NAN;
  if (z[0] === 0 && z[1] === 0) return kk === 0 ? [0, 0] : [-Infinity, 0];
  const branchPt = addr(z, 1 / Math.E);
  let w;
  if (kk === 0 && abs(branchPt) < 0.3) {
    const p = sqrt(scale(branchPt, 2 * Math.E));
    w = add(addr(p, -1), add(scale(C.sqr(p), -1 / 3), scale(C.powi(p, 3), 11 / 72)));
  } else if (kk === -1 && abs(branchPt) < 0.3 && z[1] <= 0) {
    const p = neg(sqrt(scale(branchPt, 2 * Math.E)));
    w = add(addr(p, -1), add(scale(C.sqr(p), -1 / 3), scale(C.powi(p, 3), 11 / 72)));
  } else if (kk === 0 && abs(z) < 3) {
    w = log(addr(z, 1));
    if (!C.finite(w)) w = [-0.3, 1.3];
  } else {
    const L1 = add(log(z), [0, 2 * PI * kk]);
    w = sub(L1, log(L1));
  }
  for (let i = 0; i < 60; i++) {
    const ew = exp(w);
    const f = sub(mul(w, ew), z);
    const wp1 = addr(w, 1);
    const denom = sub(mul(ew, wp1), div(mul(addr(w, 2), f), scale(wp1, 2)));
    const dw = div(f, denom);
    w = sub(w, dw);
    if (abs(dw) < 1e-15 * (1 + abs(w))) break;
  }
  if (z[1] === 0 && kk === 0 && z[0] >= -1 / Math.E) w[1] = 0;
  if (z[1] === 0 && kk === -1 && z[0] >= -1 / Math.E && z[0] < 0) w[1] = 0;
  return w;
}

// ---------------------------------------------------------------- elliptic integrals
export function agm(a, b) {
  for (let i = 0; i < 80; i++) {
    const an = scale(add(a, b), 0.5);
    let bn = sqrt(mul(a, b));
    // the right square root keeps the two sequences close
    if (abs(sub(an, bn)) > abs(add(an, bn))) bn = neg(bn);
    a = an;
    b = bn;
    if (abs(sub(a, b)) <= 1e-16 * abs(a)) break;
  }
  return a;
}

// complete K(m), E(m)  (parameter m = k^2)
export function ellipticK(m) {
  if (m[0] === 1 && m[1] === 0) return [Infinity, 0];
  return div([PI / 2, 0], agm([1, 0], sqrt(sub([1, 0], m))));
}
export function ellipticE(m) {
  if (m[0] === 1 && m[1] === 0) return [1, 0];
  let a = [1, 0];
  let b = sqrt(sub([1, 0], m));
  let sum = scale(m, 0.5); // sum 2^(n-1) c_n^2, with c_0^2 = m
  let pw = 0.5;
  for (let i = 0; i < 80; i++) {
    const an = scale(add(a, b), 0.5);
    let bn = sqrt(mul(a, b));
    if (abs(sub(an, bn)) > abs(add(an, bn))) bn = neg(bn);
    const cn = scale(sub(a, b), 0.5);
    pw *= 2;
    sum = add(sum, scale(C.sqr(cn), pw));
    a = an;
    b = bn;
    if (abs(cn) < 1e-16) break;
  }
  return mul(div([PI / 2, 0], a), sub([1, 0], sum));
}

// Carlson symmetric forms (duplication algorithm)
export function carlsonRF(x, y, z) {
  for (let i = 0; i < 200; i++) {
    const sx = sqrt(x);
    const sy = sqrt(y);
    const sz = sqrt(z);
    const lam = add(add(mul(sx, sy), mul(sx, sz)), mul(sy, sz));
    x = scale(add(x, lam), 0.25);
    y = scale(add(y, lam), 0.25);
    z = scale(add(z, lam), 0.25);
    const A = scale(add(add(x, y), z), 1 / 3);
    const dx = abs(sub(A, x));
    const dy = abs(sub(A, y));
    const dz = abs(sub(A, z));
    if (Math.max(dx, dy, dz) < 1e-6 * abs(A)) {
      const X = div(sub(A, x), A);
      const Y = div(sub(A, y), A);
      const Z = neg(add(X, Y));
      const E2 = sub(mul(X, Y), C.sqr(Z));
      const E3 = mul(mul(X, Y), Z);
      const poly = add(add(addr(scale(E2, -0.1), 1), scale(E3, 1 / 14)), add(scale(C.sqr(E2), 1 / 24), scale(mul(E2, E3), -3 / 44)));
      return div(poly, sqrt(A));
    }
  }
  return C.NAN;
}
export function carlsonRD(x, y, z) {
  let sum = [0, 0];
  let fac = 1;
  for (let i = 0; i < 200; i++) {
    const sx = sqrt(x);
    const sy = sqrt(y);
    const sz = sqrt(z);
    const lam = add(add(mul(sx, sy), mul(sx, sz)), mul(sy, sz));
    sum = add(sum, scale(inv(mul(sz, add(z, lam))), fac));
    fac *= 0.25;
    x = scale(add(x, lam), 0.25);
    y = scale(add(y, lam), 0.25);
    z = scale(add(z, lam), 0.25);
    const A = scale(add(add(x, y), scale(z, 3)), 0.2);
    if (Math.max(abs(sub(A, x)), abs(sub(A, y)), abs(sub(A, z))) < 1e-6 * abs(A)) {
      const X = div(sub(A, x), A);
      const Y = div(sub(A, y), A);
      const Z = scale(add(X, Y), -1 / 3);
      const XY = mul(X, Y);
      const Z2 = C.sqr(Z);
      const E2 = sub(XY, scale(Z2, 6));
      const E3 = mul(sub(scale(XY, 3), scale(Z2, 8)), Z);
      const E4 = scale(mul(sub(XY, Z2), Z2), 3);
      const E5 = mul(mul(XY, Z2), Z);
      const poly = add(
        add(addr(scale(E2, -3 / 14), 1), scale(E3, 1 / 6)),
        add(add(scale(C.sqr(E2), 9 / 88), scale(E4, -3 / 22)), add(scale(mul(E2, E3), -9 / 52), scale(E5, 3 / 26)))
      );
      return add(scale(sum, 3), scale(div(poly, mul(A, sqrt(A))), fac));
    }
  }
  return C.NAN;
}
// incomplete F(phi | m) and E(phi | m)
export function ellipticF(phi, m) {
  const s = sin(phi);
  const c2 = C.sqr(cos(phi));
  return mul(s, carlsonRF(c2, sub([1, 0], mul(m, C.sqr(s))), [1, 0]));
}
export function ellipticEinc(phi, m) {
  const s = sin(phi);
  const s2 = C.sqr(s);
  const c2 = C.sqr(cos(phi));
  const y = sub([1, 0], mul(m, s2));
  return sub(mul(s, carlsonRF(c2, y, [1, 0])), scale(mul(mul(m, mul(s2, s)), carlsonRD(c2, y, [1, 0])), 1 / 3));
}

// Jacobi elliptic functions for real u, 0 <= m <= 1 (descending Landen / AGM)
export function jacobiReal(u, m) {
  if (!(m >= 0 && m <= 1) || !Number.isFinite(u)) return [NaN, NaN, NaN];
  if (m < 1e-12) return [Math.sin(u), Math.cos(u), 1];
  if (m > 1 - 1e-12) {
    const s = 1 / Math.cosh(u);
    return [Math.tanh(u), s, s];
  }
  const a = [1];
  const cs = [Math.sqrt(m)];
  let b = Math.sqrt(1 - m);
  let n = 0;
  while (Math.abs(cs[n]) > 1e-16 && n < 40) {
    const an = (a[n] + b) / 2;
    cs.push((a[n] - b) / 2);
    b = Math.sqrt(a[n] * b);
    a.push(an);
    n++;
  }
  let phi = Math.pow(2, n) * a[n] * u;
  for (let k = n; k >= 1; k--) phi = (phi + Math.asin((cs[k] / a[k]) * Math.sin(phi))) / 2;
  const sn = Math.sin(phi);
  const cn = Math.cos(phi);
  return [sn, cn, Math.sqrt(1 - m * sn * sn)];
}
// complex argument, real parameter (Jacobi's imaginary transformation)
export function jacobi(u, m) {
  const mm = m[0];
  if (m[1] !== 0 || !(mm >= 0 && mm <= 1)) return [C.NAN, C.NAN, C.NAN];
  const [s, c0, d] = jacobiReal(u[0], mm);
  if (u[1] === 0) return [[s, 0], [c0, 0], [d, 0]];
  const [s1, c1, d1] = jacobiReal(u[1], 1 - mm);
  const den = c1 * c1 + mm * s * s * s1 * s1;
  return [
    [(s * d1) / den, (c0 * d * s1 * c1) / den],
    [(c0 * c1) / den, (-s * d * s1 * d1) / den],
    [(d * c1 * d1) / den, (-mm * s * c0 * s1) / den],
  ];
}

// ---------------------------------------------------------------- theta, modular
// Jacobi theta functions theta_n(z, q), |q| < 1
export function theta(n, z, q) {
  if (abs(q) >= 1) return C.NAN;
  const lq = log(q);
  let sum = [0, 0];
  if (n === 1 || n === 2) {
    for (let k = 0; k < 400; k++) {
      const e = (k + 0.5) * (k + 0.5);
      const qk = exp(scale(lq, e));
      const arg = scale(z, 2 * k + 1);
      const t = mul(qk, n === 1 ? sin(arg) : cos(arg));
      sum = add(sum, n === 1 && k % 2 ? neg(t) : t);
      if (abs(t) < 1e-17 * Math.max(1e-300, abs(sum)) && k > 2) break;
    }
    return scale(sum, 2);
  }
  for (let k = 1; k < 400; k++) {
    const qk = exp(scale(lq, k * k));
    const t = mul(qk, cos(scale(z, 2 * k)));
    sum = add(sum, n === 4 && k % 2 ? neg(t) : t);
    if (abs(t) < 1e-17 * Math.max(1, abs(sum)) && k > 2) break;
  }
  return addr(scale(sum, 2), 1);
}

// Dedekind eta(tau), Im tau > 0
export function dedekindEta(tau) {
  if (!(tau[1] > 0)) return C.NAN;
  const q = exp(scale(C.mulI(tau), 2 * PI));
  let p = [1, 0];
  let qn = q;
  for (let n = 1; n < 2000; n++) {
    p = mul(p, sub([1, 0], qn));
    if (abs(qn) < 1e-17) break;
    qn = mul(qn, q);
  }
  return mul(exp(scale(C.mulI(tau), PI / 12)), p);
}

// Klein j-invariant, Im tau > 0
export function kleinJ(tau) {
  if (!(tau[1] > 0)) return C.NAN;
  const q = exp(scale(C.mulI(tau), PI)); // nome e^(i pi tau)
  const z0 = [0, 0];
  const t2 = theta(2, z0, q);
  const t3 = theta(3, z0, q);
  const t4 = theta(4, z0, q);
  const p8 = (t) => C.powi(t, 8);
  const num = C.powi(add(add(p8(t2), p8(t3)), p8(t4)), 3);
  return scale(div(num, p8(mul(mul(t2, t3), t4))), 32);
}

// ---------------------------------------------------------------- hypergeometric
export function hyp0f1(b, z) {
  let term = [1, 0];
  let sum = [1, 0];
  for (let k = 0; k < 3000; k++) {
    term = div(mul(term, z), scale(addr(b, k), k + 1));
    sum = add(sum, term);
    if (abs(term) < 1e-17 * abs(sum)) break;
    if (!C.finite(sum)) break;
  }
  return sum;
}
export function hyp1f1(a, b, z) {
  if (z[0] < -30) {
    // Kummer: 1F1(a;b;z) = e^z 1F1(b-a; b; -z)
    return mul(exp(z), hyp1f1(sub(b, a), b, neg(z)));
  }
  let term = [1, 0];
  let sum = [1, 0];
  for (let k = 0; k < 5000; k++) {
    term = div(mul(mul(term, addr(a, k)), z), scale(addr(b, k), k + 1));
    sum = add(sum, term);
    if (abs(term) < 1e-17 * abs(sum)) break;
    if (!C.finite(sum)) break;
  }
  return sum;
}
function f21series(a, b, cc, z) {
  let term = [1, 0];
  let sum = [1, 0];
  for (let k = 0; k < 5000; k++) {
    term = div(mul(mul(term, addr(a, k)), mul(addr(b, k), z)), scale(addr(cc, k), k + 1));
    sum = add(sum, term);
    if (abs(term) < 1e-16 * abs(sum)) break;
    if (!C.finite(sum)) break;
  }
  return sum;
}
export function hyp2f1(a, b, cc, z) {
  if (C.isNonPosInt(cc)) return [Infinity, 0];
  const az = abs(z);
  if (az < 0.75) return f21series(a, b, cc, z);
  const w = div(z, addr(z, -1)); // z/(z-1)
  const omz = sub([1, 0], z);
  if (abs(w) < 0.75) {
    // Pfaff: (1-z)^(-a) 2F1(a, c-b; c; z/(z-1))
    return mul(pow(omz, neg(a)), f21series(a, sub(cc, b), cc, w));
  }
  // the connection formulas below are singular when a parameter difference is an
  // integer: average the two neighbours b +- eps (the error is O(eps^2))
  const eps = 1e-5;
  if (abs(omz) < 0.75 || (az < 1 && abs(omz) < 0.9)) {
    if (C.isInt(sub(sub(cc, a), b))) return scale(add(f21oneMinus(a, addr(b, eps), cc, omz), f21oneMinus(a, addr(b, -eps), cc, omz)), 0.5);
    return f21oneMinus(a, b, cc, omz);
  }
  if (az <= 1) return f21series(a, b, cc, z); // slow but convergent up to the unit circle
  if (C.isInt(sub(a, b))) return scale(add(f21inverse(a, addr(b, eps), cc, z), f21inverse(a, addr(b, -eps), cc, z)), 0.5);
  return f21inverse(a, b, cc, z);
}
function f21oneMinus(a, b, cc, omz) {
  const cab = sub(sub(cc, a), b);
  const t1 = mul(mul(gamma(cc), gamma(cab)), mul(rgamma(sub(cc, a)), rgamma(sub(cc, b))));
  const t2 = mul(mul(gamma(cc), gamma(neg(cab))), mul(rgamma(a), rgamma(b)));
  return add(
    mul(t1, f21series(a, b, sub([1, 0], cab), omz)),
    mul(mul(t2, pow(omz, cab)), f21series(sub(cc, a), sub(cc, b), addr(cab, 1), omz))
  );
}
function f21inverse(a, b, cc, z) {
  const iz = inv(z);
  const mz = [-z[0], z[1] === 0 ? 0 : -z[1]]; // real z > 1: continuous from below, as in mpmath
  const t1 = mul(mul(gamma(cc), gamma(sub(b, a))), mul(rgamma(b), rgamma(sub(cc, a))));
  const t2 = mul(mul(gamma(cc), gamma(sub(a, b))), mul(rgamma(a), rgamma(sub(cc, b))));
  return add(
    mul(mul(t1, pow(mz, neg(a))), f21series(a, addr(sub(a, cc), 1), addr(sub(a, b), 1), iz)),
    mul(mul(t2, pow(mz, neg(b))), f21series(b, addr(sub(b, cc), 1), addr(sub(b, a), 1), iz))
  );
}

// ---------------------------------------------------------------- orthogonal polynomials
const nonNegInt = (n) => C.isInt(n) && n[0] >= 0;

export function legendreP(n, x) {
  if (!nonNegInt(n)) return hyp2f1(neg(n), addr(n, 1), [1, 0], scale(sub([1, 0], x), 0.5));
  let p0 = [1, 0];
  if (n[0] === 0) return p0;
  let p1 = x;
  for (let k = 1; k < n[0]; k++) {
    const p2 = scale(sub(scale(mul(x, p1), 2 * k + 1), scale(p0, k)), 1 / (k + 1));
    p0 = p1;
    p1 = p2;
  }
  return p1;
}
// associated Legendre P_l^m(x), Condon–Shortley phase, |x| <= 1
export function assocLegendre(l, m, x) {
  const L = l[0];
  const M = m[0];
  if (!nonNegInt(l) || !C.isInt(m)) return C.NAN;
  if (Math.abs(M) > L) return [0, 0];
  if (M < 0) {
    const f = (factReal(L + M) / factReal(L - M)) * (-M % 2 ? -1 : 1);
    return scale(assocLegendre(l, [-M, 0], x), f);
  }
  let pmm = [1, 0];
  const s = sqrt(sub([1, 0], C.sqr(x)));
  let fact = 1;
  for (let i = 1; i <= M; i++) {
    pmm = scale(mul(pmm, s), -fact);
    fact += 2;
  }
  if (L === M) return pmm;
  let pmmp1 = scale(mul(x, pmm), 2 * M + 1);
  if (L === M + 1) return pmmp1;
  let pll = [0, 0];
  for (let ll = M + 2; ll <= L; ll++) {
    pll = scale(sub(scale(mul(x, pmmp1), 2 * ll - 1), scale(pmm, ll + M - 1)), 1 / (ll - M));
    pmm = pmmp1;
    pmmp1 = pll;
  }
  return pll;
}
export function sphericalY(l, m, th, ph) {
  const L = l[0];
  const M = m[0];
  if (!nonNegInt(l) || !C.isInt(m) || Math.abs(M) > L) return [0, 0];
  const norm = Math.sqrt(((2 * L + 1) / (4 * PI)) * (factReal(L - M) / factReal(L + M)));
  return mul(scale(assocLegendre(l, m, cos(th)), norm), exp(scale(C.mulI(ph), M)));
}
export function hermiteH(n, x) {
  if (!nonNegInt(n)) return C.NAN;
  let h0 = [1, 0];
  if (n[0] === 0) return h0;
  let h1 = scale(x, 2);
  for (let k = 1; k < n[0]; k++) {
    const h2 = sub(scale(mul(x, h1), 2), scale(h0, 2 * k));
    h0 = h1;
    h1 = h2;
  }
  return h1;
}
export function laguerreL(n, a, x) {
  if (!nonNegInt(n)) return mul(binomial(add(n, a), n), hyp1f1(neg(n), addr(a, 1), x));
  let l0 = [1, 0];
  if (n[0] === 0) return l0;
  let l1 = sub(addr(a, 1), x);
  for (let k = 1; k < n[0]; k++) {
    const l2 = scale(sub(mul(sub(addr(a, 2 * k + 1), x), l1), mul(addr(a, k), l0)), 1 / (k + 1));
    l0 = l1;
    l1 = l2;
  }
  return l1;
}
export function chebyshevT(n, x) {
  if (!nonNegInt(n)) return cos(mul(n, C.acos(x)));
  let t0 = [1, 0];
  if (n[0] === 0) return t0;
  let t1 = x;
  for (let k = 1; k < n[0]; k++) {
    const t2 = sub(scale(mul(x, t1), 2), t0);
    t0 = t1;
    t1 = t2;
  }
  return t1;
}
export function chebyshevU(n, x) {
  if (!nonNegInt(n)) {
    const t = C.acos(x);
    return div(sin(mul(addr(n, 1), t)), sin(t));
  }
  let u0 = [1, 0];
  if (n[0] === 0) return u0;
  let u1 = scale(x, 2);
  for (let k = 1; k < n[0]; k++) {
    const u2 = sub(scale(mul(x, u1), 2), u0);
    u0 = u1;
    u1 = u2;
  }
  return u1;
}
export function gegenbauerC(n, lam, x) {
  if (!nonNegInt(n)) return C.NAN;
  let c0 = [1, 0];
  if (n[0] === 0) return c0;
  let c1 = scale(mul(lam, x), 2);
  for (let k = 1; k < n[0]; k++) {
    const c2 = scale(sub(scale(mul(mul(x, addr(lam, k)), c1), 2), mul(addr(scale(lam, 2), k - 1), c0)), 1 / (k + 1));
    c0 = c1;
    c1 = c2;
  }
  return c1;
}

// ---------------------------------------------------------------- elementary extras
export const sinc = (z) => (z[0] === 0 && z[1] === 0 ? [1, 0] : div(sin(z), z));
export const logistic = (z) => inv(addr(exp(neg(z)), 1));
export const gd = (z) => scale(C.atan(C.tanh(scale(z, 0.5))), 2);
export const cis = (z) => exp(C.mulI(z));
// Fibonacci for any complex n: (phi^n - cos(pi n) phi^-n) / sqrt 5
const PHI = (1 + Math.sqrt(5)) / 2;
export function fibonacci(n) {
  if (C.isInt(n) && Math.abs(n[0]) <= 75) {
    const N = Math.abs(n[0]);
    let a = 0;
    let b = 1;
    for (let i = 0; i < N; i++) [a, b] = [b, a + b];
    return [n[0] < 0 && N % 2 === 0 ? -a : a, 0];
  }
  const p = pow([PHI, 0], n);
  return scale(sub(p, mul(cos(scale(n, PI)), inv(p))), 1 / Math.sqrt(5));
}
export function lucas(n) {
  const p = pow([PHI, 0], n);
  return add(p, mul(cos(scale(n, PI)), inv(p)));
}
export const catalan = (n) => mul(gamma(addr(scale(n, 2), 1)), mul(rgamma(addr(n, 2)), rgamma(addr(n, 1))));

// ---------------------------------------------------------------- number theory (real)
export function gcd(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  while (b) [a, b] = [b, a % b];
  return a;
}
export const lcm = (a, b) => {
  const g = gcd(a, b);
  return g === 0 ? 0 : Math.abs(Math.round(a) * Math.round(b)) / g;
};
export function isPrime(n) {
  if (!Number.isInteger(n) || n < 2) return 0;
  if (n < 4) return 1;
  if (n % 2 === 0 || n % 3 === 0) return 0;
  for (let i = 5; i * i <= n; i += 6) if (n % i === 0 || n % (i + 2) === 0) return 0;
  return 1;
}
let SIEVE = null;
function sieve(limit) {
  if (SIEVE && SIEVE.limit >= limit) return SIEVE;
  const lim = Math.max(limit, 1000);
  const comp = new Uint8Array(lim + 1);
  const primes = [];
  for (let i = 2; i <= lim; i++) {
    if (!comp[i]) {
      primes.push(i);
      for (let j = i * i; j <= lim; j += i) comp[j] = 1;
    }
  }
  const pi = new Uint32Array(lim + 1);
  let c0 = 0;
  for (let i = 0; i <= lim; i++) {
    if (i >= 2 && !comp[i]) c0++;
    pi[i] = c0;
  }
  SIEVE = { limit: lim, primes, pi };
  return SIEVE;
}
export function primePi(x) {
  if (!(x >= 2)) return Number.isNaN(x) ? NaN : 0;
  if (x > 2e7) return NaN;
  return sieve(Math.floor(x)).pi[Math.floor(x)];
}
export function nthPrime(n) {
  if (!Number.isInteger(n) || n < 1 || n > 1e6) return NaN;
  let lim = Math.max(100, Math.ceil(n * (Math.log(n + 1) + Math.log(Math.log(n + 3)) + 2)));
  return sieve(lim).primes[n - 1];
}
function factorize(n) {
  const f = [];
  for (let p = 2; p * p <= n; p += p === 2 ? 1 : 2) {
    let e = 0;
    while (n % p === 0) {
      n /= p;
      e++;
    }
    if (e) f.push([p, e]);
  }
  if (n > 1) f.push([n, 1]);
  return f;
}
const posInt = (n) => Number.isInteger(n) && n >= 1 && n <= 1e13;
export function totient(n) {
  if (!posInt(n)) return NaN;
  let r = n;
  for (const [p] of factorize(n)) r -= r / p;
  return r;
}
export function divisorSigma(k, n) {
  if (!posInt(n)) return NaN;
  let r = 1;
  for (const [p, e] of factorize(n)) {
    if (k === 0) r *= e + 1;
    else {
      let s = 1;
      let pk = 1;
      for (let i = 1; i <= e; i++) {
        pk *= Math.pow(p, k);
        s += pk;
      }
      r *= s;
    }
  }
  return r;
}
export function mobius(n) {
  if (!posInt(n)) return NaN;
  const f = factorize(n);
  if (f.some(([, e]) => e > 1)) return 0;
  return f.length % 2 ? -1 : 1;
}
const PARTS = [1];
export function partitions(n) {
  if (!Number.isInteger(n) || n < 0) return Number.isInteger(n) ? 0 : NaN;
  if (n > 5000) return NaN;
  for (let m = PARTS.length; m <= n; m++) {
    let s = 0;
    for (let k = 1; ; k++) {
      const g1 = (k * (3 * k - 1)) / 2;
      if (g1 > m) break;
      const sg = k % 2 ? 1 : -1;
      s += sg * PARTS[m - g1];
      const g2 = (k * (3 * k + 1)) / 2;
      if (g2 <= m) s += sg * PARTS[m - g2];
    }
    PARTS[m] = s;
  }
  return PARTS[n];
}

// regularised incomplete beta I_x(a, b), real (Lentz continued fraction)
export function betaReg(x, a, b) {
  if (!(x >= 0 && x <= 1) || !(a > 0) || !(b > 0)) return NaN;
  if (x === 0 || x === 1) return x;
  const lbeta = loggamma([a + b, 0])[0] - loggamma([a, 0])[0] - loggamma([b, 0])[0];
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b + lbeta);
  if (x > (a + 1) / (a + b + 2)) return 1 - betaReg(1 - x, b, a);
  const tiny = 1e-300;
  let f = 1;
  let cc = 1;
  let d = 0;
  for (let i = 0; i <= 400; i++) {
    const m = i >> 1;
    let num;
    if (i === 0) num = 1;
    else if (i % 2 === 0) num = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    else num = -((a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 + num * d;
    if (Math.abs(d) < tiny) d = tiny;
    d = 1 / d;
    cc = 1 + num / cc;
    if (Math.abs(cc) < tiny) cc = tiny;
    const cd = cc * d;
    f *= cd;
    if (Math.abs(1 - cd) < 1e-15) break;
  }
  return (front * (f - 1)) / a;
}
