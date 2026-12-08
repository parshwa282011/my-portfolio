// Normalized + inlined MathJSON -> a JavaScript function over a number system
// (complex, tricomplex, quaternion, octonion). Every value is an array of n
// components (see hyper.js); real numbers coming in as arguments are lifted.
import { CONSTANTS, isArr, isNum, isSym } from "./ast.js";
import { diff } from "./diff.js";
import * as RT from "./runtime.js";
import * as Cx from "./complex.js";
import { FUNCS, hyperFuncs } from "./functions.js";
import { CompileError, checkArity, id } from "./codegen.js";
import { nonCommutative } from "./hyper.js";

const ELEMENTARY = {
  Sin: Cx.sin, Cos: Cx.cos, Tan: Cx.tan, Cot: Cx.cot, Sec: Cx.sec, Csc: Cx.csc,
  Arcsin: Cx.asin, Arccos: Cx.acos, Arctan: Cx.atan, Arccot: Cx.acot, Arcsec: Cx.asec, Arccsc: Cx.acsc,
  Sinh: Cx.sinh, Cosh: Cx.cosh, Tanh: Cx.tanh, Coth: Cx.coth, Sech: Cx.sech, Csch: Cx.csch,
  Arsinh: Cx.asinh, Arcsinh: Cx.asinh, Arcosh: Cx.acosh, Arccosh: Cx.acosh, Artanh: Cx.atanh, Arctanh: Cx.atanh,
  Exp: Cx.exp, Ln: Cx.log, Sqrt: Cx.sqrt,
  Lb: (z) => Cx.scale(Cx.log(z), 1 / Math.LN2),
  Lg: (z) => Cx.scale(Cx.log(z), 1 / Math.LN10),
};

const runtimes = new Map();
function runtime(H) {
  if (runtimes.has(H.id)) return runtimes.get(H.id);
  const E = {};
  for (const [k, f] of Object.entries(ELEMENTARY)) E[k] = (a) => H.liftFn(f, [a]);
  const F = hyperFuncs(H);
  const n = H.n;
  const R = {
    E,
    F,
    // numeric calculus over a real variable, component by component
    integrate(f, a, b) {
      const ar = H.strict(a);
      const br = H.strict(b);
      if (!Number.isNaN(ar) && !Number.isNaN(br)) {
        const memo = new Map();
        const at = (t) => {
          let v = memo.get(t);
          if (!v) {
            v = f(H.r(t));
            memo.set(t, v);
          }
          return v;
        };
        return Array.from({ length: n }, (_, k) => RT.integrate((t) => at(t)[k], ar, br));
      }
      // a contour integral along the straight segment from a to b
      const d = H.sub(b, a);
      const memo = new Map();
      const at = (t) => {
        let v = memo.get(t);
        if (!v) {
          v = f(H.add(a, H.scale(d, t)));
          memo.set(t, v);
        }
        return v;
      };
      const I = Array.from({ length: n }, (_, k) => RT.integrate((t) => at(t)[k], 0, 1));
      return H.mul(I, d);
    },
    limit(f, to, dir) {
      const t0 = H.strict(to);
      return Array.from({ length: n }, (_, k) => RT.limit((t) => f(H.r(t))[k], t0, dir));
    },
    nderiv(f, x) {
      const h = 1e-4 * Math.max(1, H.norm(x));
      const d = (hh) => H.scale(H.sub(f(H.add(x, H.r(hh))), f(H.sub(x, H.r(hh)))), 1 / (2 * hh));
      return H.sub(H.scale(d(h / 2), 4 / 3), H.scale(d(h), 1 / 3));
    },
    sum: H.sum,
    product: H.product,
  };
  runtimes.set(H.id, R);
  return R;
}

// The symbols that mean imaginary units in this system (unless bound as a variable).
const unitIndex = (H, s) => {
  const k = H.units.indexOf(s);
  return k < 0 ? -1 : k + 1;
};

function gen(a, scope, used, H, K) {
  const g = (x, s = scope) => gen(x, s, used, H, K);
  const konst = (v) => {
    K.push(v);
    return `K[${K.length - 1}]`;
  };
  if (isNum(a)) return konst(H.r(a));
  if (isSym(a)) {
    if (scope.has(a)) return id(a);
    if (a in CONSTANTS) return konst(H.r(CONSTANTS[a]));
    const u = unitIndex(H, a);
    if (u > 0) return konst(H.unit(u));
    if (a === "ImaginaryUnit") return konst(H.unit(1));
    used.add(a);
    return `H.r(P[${JSON.stringify(a)}] ?? 0)`;
  }
  if (!isArr(a)) throw new CompileError("Unsupported expression");
  const [h, ...r] = a;

  if (ELEMENTARY[h]) {
    if (r.length !== 1) throw new CompileError(`${h} takes one argument`);
    return `R.E.${h}(${g(r[0])})`;
  }
  const fold = (op, list) => list.map((x) => g(x)).reduce((acc, s) => `H.${op}(${acc}, ${s})`);
  switch (h) {
    case "Complex":
      return konst(H.c(r[0], r[1]));
    case "Add":
      return fold("add", r);
    case "Subtract":
      return `H.sub(${g(r[0])}, ${g(r[1])})`;
    case "Negate":
      return `H.neg(${g(r[0])})`;
    case "Multiply":
      return fold("mul", r);
    case "Divide":
      return `H.div(${g(r[0])}, ${g(r[1])})`;
    case "Power": {
      const [b, e] = r;
      if (b === "ExponentialE") return `H.exp(${g(e)})`;
      if (isNum(e) && Number.isInteger(e) && Math.abs(e) <= 64) return `H.powi(${g(b)}, ${e})`;
      return `H.pow(${g(b)}, ${g(e)})`;
    }
    case "Root":
      return `H.pow(${g(r[0])}, H.inv(${g(r[1])}))`;
    case "Log":
      return r.length === 1 ? `R.E.Lg(${g(r[0])})` : `H.div(R.E.Ln(${g(r[0])}), R.E.Ln(${g(r[1])}))`;
    case "Abs":
      return `H.abs(${g(r[0])})`;
    case "Floor":
      return `H.floor(${g(r[0])})`;
    case "Ceil":
      return `H.ceil(${g(r[0])})`;
    case "Round":
      return `H.round(${g(r[0])})`;
    case "Sign":
      return `H.sign(${g(r[0])})`;
    case "Mod":
      return `H.mod(${g(r[0])}, ${g(r[1])})`;
    case "Max":
      return `H.max(${r.map((x) => g(x)).join(", ")})`;
    case "Min":
      return `H.min(${r.map((x) => g(x)).join(", ")})`;
    case "Arctan2":
      return `H.r(Math.atan2(H.strict(${g(r[0])}), H.strict(${g(r[1])})))`;
    case "Factorial":
      return `R.F.Gamma(H.add(${g(r[0])}, H.r(1)))`;
    case "$Sum":
    case "$Prod": {
      const [, body, idx, lo, hi] = a;
      if (lo === null || hi === null) throw new CompileError("Sums need lower and upper bounds");
      return `R.${h === "$Sum" ? "sum" : "product"}(${g(lo)}, ${g(hi)}, (${id(idx)}) => ${g(body, new Set([...scope, idx]))})`;
    }
    case "$Int": {
      const [, body, v, lo, hi] = a;
      if (lo === null || hi === null) throw new CompileError("needs-symbolic:Indefinite integral");
      return `R.integrate((${id(v)}) => ${g(body, new Set([...scope, v]))}, ${g(lo)}, ${g(hi)})`;
    }
    case "$Lim": {
      const [, body, v, to, dir] = a;
      return `R.limit((${id(v)}) => ${g(body, new Set([...scope, v]))}, ${g(to)}, ${typeof dir === "number" ? dir : 0})`;
    }
    case "D": {
      const [, body, v] = a;
      // the power and product rules assume commuting factors
      if (!nonCommutative(H.id)) {
        try {
          return g(diff(body, v));
        } catch {
          /* numeric below */
        }
      }
      return `R.nderiv((${id(v)}) => ${g(body, new Set([...scope, v]))}, ${g(v)})`;
    }
    default:
      if (FUNCS[h]) return `R.F.${h}(${checkArity(h, r.length)}${r.map((x) => g(x)).join(", ")})`;
      throw new CompileError(`Unknown function ${h}`);
  }
}

// Returns { fn, used }: fn(...args) -> value (array of H.n numbers). Arguments may be
// plain numbers (coordinates) or values.
export function compileAstH(ast, argNames, P, H) {
  const used = new Set();
  const scope = new Set(argNames);
  const K = [];
  const body = gen(ast, scope, used, H, K);
  const lift = argNames.map((n) => `if (typeof ${id(n)} === "number") ${id(n)} = H.r(${id(n)});`).join(" ");
  const src = `"use strict"; return function (${argNames.map(id).join(", ")}) { ${lift} return ${body}; };`;
  // eslint-disable-next-line no-new-func
  const fn = new Function("P", "H", "R", "K", src)(P, H, runtime(H), K);
  return { fn, used };
}
