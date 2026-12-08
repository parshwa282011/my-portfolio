import { ComputeEngine } from "@cortex-js/compute-engine";
import { findError, normalize } from "./ast.js";

let ce;

// The Compute Engine has no ∇, so a leading nabla is handled here:
//   ∇f   ∇·F   ∇×F   ∇²f      (optionally with a leading minus)
// -> ["$Nabla", "'grad'|'div'|'curl'|'lap'", negated(0|1), operand]
const NABLA = /^(-?)\s*\\nabla\s*(\^\{?2\}?|\\cdot|\\times)?\s*([\s\S]*)$/;
const NABLA_OP = { "^2": "lap", "^{2}": "lap", "\\cdot": "div", "\\times": "curl" };

// Subscripted special functions with a compound subscript, such as W_{-1}(x) or
// J_{1/2}(x), are read by the Compute Engine as a product. Rewrite them as a
// two-argument call first:  J_{1/2}(x) -> \operatorname{J}(1/2, x)
const SUBFN = /(^|[^A-Za-z\\])([JYIKWPHLTUjyB]|\\vartheta)_\{([^{}]+)\}\s*(\\left\(|\()/g;
const simpleSub = (s) => /^\s*(?:[A-Za-z0-9]+|\\[A-Za-z]+)\s*$/.test(s);
export function preprocess(text) {
  return text.replace(SUBFN, (m, pre, fn, sub, open) => {
    if (simpleSub(sub)) return m;
    const name = fn === "\\vartheta" ? "jtheta" : fn;
    return `${pre}\\operatorname{${name}}${open}${sub},`;
  });
}

// Non-commutative number systems need the factors in the order they were typed, so
// they skip the Compute Engine's canonical ordering ("Order") but keep the rest.
const ORDERED = ["InvisibleOperator", "Number"]; // no "Flatten" either: (ij)l ≠ i(jl) in O

// LaTeX -> normalized MathJSON. Returns { empty: true } | { error } | { ast }.
export function parseLatex(latex, { ordered = false } = {}) {
  const text = preprocess((latex ?? "").trim());
  if (!text) return { empty: true };
  const n = NABLA.exec(text);
  if (n) {
    const inner = parseLatex(n[3], { ordered });
    if (inner.empty) return { error: "∇ needs something to act on, like ∇f(x,y,z)" };
    if (inner.error) return inner;
    return { ast: ["$Nabla", `'${NABLA_OP[n[2]] || "grad"}'`, n[1] ? 1 : 0, inner.ast] };
  }
  try {
    ce ??= new ComputeEngine();
    const json = ordered ? ce.parse(text, { canonical: ORDERED }).json : ce.parse(text).json;
    const err = findError(json);
    if (err) return { error: `Could not read this expression (${err})` };
    return { ast: normalize(json) };
  } catch (e) {
    return { error: "Could not read this expression" };
  }
}
