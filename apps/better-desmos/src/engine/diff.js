// Symbolic differentiation over normalized MathJSON. Radians only: the degree
// handling happens earlier, in inline.js, by rewriting trig arguments.
import { isArr, isNum, isSym, freeSymbols } from "./ast.js";

const mul = (a, b) => {
  if (a === 0 || b === 0) return 0;
  if (a === 1) return b;
  if (b === 1) return a;
  if (isNum(a) && isNum(b)) return a * b;
  return ["Multiply", a, b];
};
const add = (a, b) => {
  if (a === 0) return b;
  if (b === 0) return a;
  if (isNum(a) && isNum(b)) return a + b;
  return ["Add", a, b];
};
const neg = (a) => (a === 0 ? 0 : isNum(a) ? -a : ["Negate", a]);
const div = (a, b) => (a === 0 ? 0 : b === 1 ? a : ["Divide", a, b]);
const pow = (a, n) => (n === 1 ? a : n === 0 ? 1 : ["Power", a, n]);
const call = (h, ...args) => [h, ...args];

const dependsOn = (a, v) => freeSymbols(a).has(v);
const sub = (a, b) => (b === 0 ? a : isNum(a) && isNum(b) ? a - b : ["Subtract", a, b]);
const plus = (a, n) => (isNum(a) ? a + n : ["Add", a, n]);
const minus = (a, n) => (isNum(a) ? a - n : ["Subtract", a, n]);
const SQRT_PI_2 = () => div(2, call("Sqrt", "Pi"));

// d/du of special functions f(p..., u), as rule(params, u, f(params, u)); null = no closed form.
// Everything is written in terms of functions the compiler already knows.
const SPECIAL = {
  Gamma: (p, u, f) => (p.length ? null : mul(f, call("Digamma", u))),
  Factorial: (p, u, f) => mul(f, call("Digamma", plus(u, 1))),
  LogGamma: (p, u) => call("Digamma", u),
  Digamma: (p, u) => call("Polygamma", 1, u),
  Polygamma: ([n], u) => call("Polygamma", plus(n, 1), u),
  Harmonic: (p, u) => call("Polygamma", 1, plus(u, 1)),
  Zeta: ([s], u) => (s === undefined ? null : mul(neg(s), call("Zeta", plus(s, 1), u))), // Hurwitz ∂/∂a
  PolyLog: ([s], u) => div(call("PolyLog", minus(s, 1), u), u),
  GammaLower: ([s], u) => mul(pow(u, minus(s, 1)), call("Exp", neg(u))),
  Erfc: (p, u) => neg(mul(SQRT_PI_2(), call("Exp", neg(pow(u, 2))))),
  Erfi: (p, u) => mul(SQRT_PI_2(), call("Exp", pow(u, 2))),
  Ei: (p, u) => div(call("Exp", u), u),
  E1: (p, u) => neg(div(call("Exp", neg(u)), u)),
  LogIntegral: (p, u) => div(1, call("Ln", u)),
  Si: (p, u) => call("Sinc", u),
  Ci: (p, u) => div(call("Cos", u), u),
  Shi: (p, u) => div(call("Sinh", u), u),
  Chi: (p, u) => div(call("Cosh", u), u),
  FresnelS: (p, u) => call("Sin", mul(div("Pi", 2), pow(u, 2))),
  FresnelC: (p, u) => call("Cos", mul(div("Pi", 2), pow(u, 2))),
  BesselJ: ([n], u) => div(sub(call("BesselJ", minus(n, 1), u), call("BesselJ", plus(n, 1), u)), 2),
  BesselY: ([n], u) => div(sub(call("BesselY", minus(n, 1), u), call("BesselY", plus(n, 1), u)), 2),
  BesselI: ([n], u) => div(add(call("BesselI", minus(n, 1), u), call("BesselI", plus(n, 1), u)), 2),
  BesselK: ([n], u) => neg(div(add(call("BesselK", minus(n, 1), u), call("BesselK", plus(n, 1), u)), 2)),
  HankelH1: ([n], u) => div(sub(call("HankelH1", minus(n, 1), u), call("HankelH1", plus(n, 1), u)), 2),
  HankelH2: ([n], u) => div(sub(call("HankelH2", minus(n, 1), u), call("HankelH2", plus(n, 1), u)), 2),
  LambertW: (p, u, f) => div(f, mul(u, plus(f, 1))),
  Sinc: (p, u, f) => div(sub(call("Cos", u), f), u),
  Logistic: (p, u, f) => mul(f, sub(1, f)),
  Gudermannian: (p, u) => call("Sech", u),
  Frac: () => 1,
  Trunc: () => 0,
  Heaviside: () => 0,
  EllipticK: (p, u) =>
    p.length ? null : div(sub(call("EllipticE", u), mul(sub(1, u), call("EllipticK", u))), mul(mul(2, u), sub(1, u))),
  EllipticE: (p, u) => (p.length ? null : div(sub(call("EllipticE", u), call("EllipticK", u)), mul(2, u))),
  Hyp0F1: ([b], u) => div(call("Hyp0F1", plus(b, 1), u), b),
  Hyp1F1: ([a, b], u) => mul(div(a, b), call("Hyp1F1", plus(a, 1), plus(b, 1), u)),
  Hyp2F1: ([a, b, c], u) => mul(div(mul(a, b), c), call("Hyp2F1", plus(a, 1), plus(b, 1), plus(c, 1), u)),
  HermiteH: ([n], u) => mul(mul(2, n), call("HermiteH", minus(n, 1), u)),
  ChebyshevT: ([n], u) => mul(n, call("ChebyshevU", minus(n, 1), u)),
  ChebyshevU: ([n], u, f) => div(sub(mul(plus(n, 1), call("ChebyshevT", plus(n, 1), u)), mul(u, f)), sub(pow(u, 2), 1)),
  LegendreP: (p, u, f) => (p.length !== 1 ? null : div(mul(p[0], sub(mul(u, f), call("LegendreP", minus(p[0], 1), u))), sub(pow(u, 2), 1))),
  LaguerreL: (p, u) => (p.length === 1 ? neg(call("LaguerreL", minus(p[0], 1), 1, u)) : neg(call("LaguerreL", minus(p[0], 1), plus(p[1], 1), u))),
  GegenbauerC: ([n, l], u) => mul(mul(2, l), call("GegenbauerC", minus(n, 1), plus(l, 1), u)),
};

export function diff(a, v) {
  if (isNum(a)) return 0;
  if (isSym(a)) return a === v ? 1 : 0;
  if (!isArr(a)) return 0;
  if (!dependsOn(a, v)) return 0;
  const [h, ...r] = a;
  const u = r[0];
  const du = () => diff(u, v);
  switch (h) {
    case "Add":
      return r.map((t) => diff(t, v)).reduce(add, 0);
    case "Subtract":
      return add(diff(r[0], v), neg(diff(r[1], v)));
    case "Negate":
      return neg(du());
    case "Multiply": {
      let total = 0;
      for (let i = 0; i < r.length; i++) {
        const term = r.reduce((acc, f, j) => mul(acc, j === i ? diff(f, v) : f), 1);
        total = add(total, term);
      }
      return total;
    }
    case "Divide": {
      const [p, q] = r;
      return div(add(mul(diff(p, v), q), neg(mul(p, diff(q, v)))), pow(q, 2));
    }
    case "Power": {
      const [b, e] = r;
      if (!dependsOn(e, v)) return mul(mul(e, call("Power", b, isNum(e) ? e - 1 : ["Subtract", e, 1])), diff(b, v));
      if (!dependsOn(b, v)) return mul(mul(a, call("Ln", b)), diff(e, v));
      return mul(a, add(mul(diff(e, v), call("Ln", b)), div(mul(e, diff(b, v)), b)));
    }
    case "Sqrt":
      return div(du(), mul(2, a));
    case "Root": {
      const n = r[1];
      return mul(div(a, mul(n, u)), du());
    }
    case "Exp":
      return mul(a, du());
    case "Ln":
      return div(du(), u);
    case "Log": {
      const base = r[1];
      const ln = base === undefined ? call("Ln", 10) : call("Ln", base);
      return div(du(), mul(u, ln));
    }
    case "Lb":
      return div(du(), mul(u, call("Ln", 2)));
    case "Lg":
      return div(du(), mul(u, call("Ln", 10)));
    case "Sin":
      return mul(call("Cos", u), du());
    case "Cos":
      return neg(mul(call("Sin", u), du()));
    case "Tan":
      return div(du(), pow(call("Cos", u), 2));
    case "Cot":
      return neg(div(du(), pow(call("Sin", u), 2)));
    case "Sec":
      return mul(mul(call("Sec", u), call("Tan", u)), du());
    case "Csc":
      return neg(mul(mul(call("Csc", u), call("Cot", u)), du()));
    case "Arcsin":
      return div(du(), call("Sqrt", ["Subtract", 1, pow(u, 2)]));
    case "Arccos":
      return neg(div(du(), call("Sqrt", ["Subtract", 1, pow(u, 2)])));
    case "Arctan":
      return div(du(), ["Add", 1, pow(u, 2)]);
    case "Sinh":
      return mul(call("Cosh", u), du());
    case "Cosh":
      return mul(call("Sinh", u), du());
    case "Tanh":
      return div(du(), pow(call("Cosh", u), 2));
    case "Arsinh":
    case "Arcsinh":
      return div(du(), call("Sqrt", ["Add", pow(u, 2), 1]));
    case "Arcosh":
    case "Arccosh":
      return div(du(), call("Sqrt", ["Subtract", pow(u, 2), 1]));
    case "Artanh":
    case "Arctanh":
      return div(du(), ["Subtract", 1, pow(u, 2)]);
    case "Abs":
      return mul(call("Sign", u), du());
    case "Erf":
      return mul(div(2, call("Sqrt", "Pi")), mul(call("Exp", neg(pow(u, 2))), du()));
    case "Max":
    case "Min":
    case "Floor":
    case "Ceil":
    case "Round":
    case "Sign":
    case "Mod":
      return 0; // piecewise constant (a.e.)
    default: {
      const rule = SPECIAL[h];
      // only the last argument may depend on v (orders, parameters and branches are constants)
      if (!rule || r.slice(0, -1).some((x) => dependsOn(x, v))) throw new Error(`Cannot differentiate ${h} symbolically`);
      const d = rule(r.slice(0, -1), r[r.length - 1], a);
      if (d === null) throw new Error(`Cannot differentiate ${h} symbolically`);
      return mul(d, diff(r[r.length - 1], v));
    }
  }
}
