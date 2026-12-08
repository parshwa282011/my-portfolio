// Normalized + inlined MathJSON -> a Python expression string for SymPy.
// Symbols are always emitted as _S("name"), so user names can never clash with
// SymPy builtins or inject code.

import { CONSTANTS, isArr, isNum, isSym } from "../engine/ast.js";

const FN = {
  Sin: "sin", Cos: "cos", Tan: "tan", Cot: "cot", Sec: "sec", Csc: "csc",
  Arcsin: "asin", Arccos: "acos", Arctan: "atan", Arccot: "acot", Arcsec: "asec", Arccsc: "acsc",
  Sinh: "sinh", Cosh: "cosh", Tanh: "tanh", Coth: "coth", Sech: "sech", Csch: "csch",
  Arsinh: "asinh", Arcsinh: "asinh", Arcosh: "acosh", Arccosh: "acosh", Artanh: "atanh", Arctanh: "atanh",
  Exp: "exp", Ln: "log", Sqrt: "sqrt", Abs: "Abs", Floor: "floor", Ceil: "ceiling",
  Sign: "sign", Factorial: "factorial", Erf: "erf",
  Max: "Max", Min: "Min", Mod: "Mod", Arctan2: "atan2",
  // the special-function registry (functions.js) where SymPy has the same argument order
  Real: "re", Imaginary: "im", Argument: "arg", Conjugate: "conjugate", Sinc: "sinc", Frac: "frac", Heaviside: "Heaviside",
  GammaLower: "lowergamma", LogGamma: "loggamma", Digamma: "digamma", Polygamma: "polygamma", Beta: "beta",
  Binomial: "binomial", Pochhammer: "rf", FallingFactorial: "ff", Harmonic: "harmonic", DirichletEta: "dirichlet_eta",
  PolyLog: "polylog", Bernoulli: "bernoulli", Erfc: "erfc", Erfi: "erfi", Ei: "Ei", E1: "E1", LogIntegral: "li",
  Si: "Si", Ci: "Ci", Shi: "Shi", Chi: "Chi", FresnelS: "fresnels", FresnelC: "fresnelc",
  BesselJ: "besselj", BesselY: "bessely", BesselI: "besseli", BesselK: "besselk", HankelH1: "hankel1", HankelH2: "hankel2",
  SphericalBesselJ: "jn", SphericalBesselY: "yn", AiryAi: "airyai", AiryBi: "airybi",
  EllipticK: "elliptic_k", EllipticE: "elliptic_e", EllipticF: "elliptic_f",
  HermiteH: "hermite", ChebyshevT: "chebyshevt", ChebyshevU: "chebyshevu", GegenbauerC: "gegenbauer",
  SphericalHarmonicY: "Ynm", GCD: "gcd", LCM: "lcm", IsPrime: "isprime", Prime: "prime", PrimePi: "primepi",
  Totient: "totient", Mobius: "mobius", Partitions: "npartitions",
  Fibonacci: "fibonacci", Lucas: "lucas", Catalan: "catalan",
};

const CONST = {
  Pi: "pi", ExponentialE: "E", PositiveInfinity: "oo", NegativeInfinity: "(-oo)", ImaginaryUnit: "I",
  GoldenRatio: "GoldenRatio", EulerGamma: "EulerGamma", CatalanConstant: "Catalan",
};

const lit = (n) => {
  if (Number.isInteger(n)) return `Integer(${n})`;
  if (!Number.isFinite(n)) throw new Error("Unsupported number");
  return `Rational(${JSON.stringify(String(n))})`;
};

export function toSympy(a) {
  const t = toSympy;
  if (isNum(a)) return lit(a);
  if (isSym(a)) {
    if (a in CONST) return CONST[a];
    if (a in CONSTANTS) throw new Error(`Unsupported constant ${a}`);
    return `_S(${JSON.stringify(a)})`;
  }
  if (!isArr(a)) throw new Error("Unsupported expression");
  const [h, ...r] = a;
  if (FN[h]) return `${FN[h]}(${r.map(t).join(", ")})`;
  switch (h) {
    case "Complex":
      return `(${lit(r[0])} + ${lit(r[1])}*I)`;
    case "Gamma": // Γ(s) or the upper incomplete Γ(s, x)
      return r.length === 2 ? `uppergamma(${t(r[0])}, ${t(r[1])})` : `gamma(${t(r[0])})`;
    case "Zeta":
      return `zeta(${r.map(t).join(", ")})`;
    case "LambertW": // W(z) or W(k, z)
      return r.length === 2 ? `LambertW(${t(r[1])}, ${t(r[0])})` : `LambertW(${t(r[0])})`;
    case "LegendreP":
      return r.length === 3 ? `assoc_legendre(${r.map(t).join(", ")})` : `legendre(${r.map(t).join(", ")})`;
    case "LaguerreL":
      return r.length === 3 ? `assoc_laguerre(${r.map(t).join(", ")})` : `laguerre(${r.map(t).join(", ")})`;
    case "DivisorSigma": // σ(n) or σ_k(n) = sigma(k, n)
      return r.length === 2 ? `divisor_sigma(${t(r[1])}, ${t(r[0])})` : `divisor_sigma(${t(r[0])})`;
    case "Hyp0F1":
      return `hyper([], [${t(r[0])}], ${t(r[1])})`;
    case "Hyp1F1":
      return `hyper([${t(r[0])}], [${t(r[1])}], ${t(r[2])})`;
    case "Hyp2F1":
      return `hyper([${t(r[0])}, ${t(r[1])}], [${t(r[2])}], ${t(r[3])})`;
    case "Add":
      return `(${r.map(t).join(" + ")})`;
    case "Subtract":
      return `(${t(r[0])} - ${t(r[1])})`;
    case "Negate":
      return `(-${t(r[0])})`;
    case "Multiply":
      return `(${r.map(t).join(" * ")})`;
    case "Divide":
      return `(${t(r[0])} / ${t(r[1])})`;
    case "Power":
      return `(${t(r[0])} ** ${t(r[1])})`;
    case "Root":
      return `real_root(${t(r[0])}, ${t(r[1])})`;
    case "Log":
      return r.length === 1 ? `log(${t(r[0])}, 10)` : `log(${t(r[0])}, ${t(r[1])})`;
    case "Lb":
      return `log(${t(r[0])}, 2)`;
    case "Lg":
      return `log(${t(r[0])}, 10)`;
    case "Round":
      return `floor(${t(r[0])} + Rational(1, 2))`;
    case "$Sum":
    case "$Prod": {
      const [, body, n, lo, hi] = a;
      if (lo === null || hi === null) throw new Error("Sums need bounds");
      return `${h === "$Sum" ? "Sum" : "Product"}(${t(body)}, (_S(${JSON.stringify(n)}), ${t(lo)}, ${t(hi)}))`;
    }
    case "$Int": {
      const [, body, v, lo, hi] = a;
      const x = `_S(${JSON.stringify(v)})`;
      return lo === null || hi === null ? `Integral(${t(body)}, ${x})` : `Integral(${t(body)}, (${x}, ${t(lo)}, ${t(hi)}))`;
    }
    case "$Lim": {
      const [, body, v, to, dir] = a;
      const d = dir > 0 ? "'+'" : dir < 0 ? "'-'" : "'+-'";
      return `Limit(${t(body)}, _S(${JSON.stringify(v)}), ${t(to)}, ${d})`;
    }
    case "D": {
      const [, body, v] = a;
      return `Derivative(${t(body)}, _S(${JSON.stringify(v)}))`;
    }
    default:
      throw new Error(`${h} is not supported by the symbolic engine`);
  }
}
