// Turns the list of expression rows into compiled, plottable objects.
//
//   analyze(rows, { angle, P }) -> { results: Map<rowId, Result>, params: Set<string> }
//
// P is a shared, mutable object of slider values. Compiled functions read from
// it, so moving a slider never needs a recompile.

import { CALCULUS, CONSTANTS, BUILTIN_FUNCS, freeSymbols, hasHead, isArr, isSym, substitute } from "./ast.js";
import { parseLatex } from "./parse.js";
import { inline } from "./inline.js";
import { compileAst, CompileError } from "./codegen.js";
import { compileAstH } from "./codegenH.js";
import { buildFractal, fractalHead } from "./fractal.js";
import { algebra, phaseColor, formatHyper } from "./hyper.js";
import { expandDerivs, expandNabla, hasNabla } from "./vector.js";
import { simplify } from "./simplify.js";
import { readTables, regression } from "./tables.js";

export const RESERVED = new Set(["x", "y", "r", "theta", "t"]);
const RESERVED_3D = new Set(["x", "y", "z", "t", "u", "v"]);
const RESERVED_4D = new Set(["x", "y", "z", "w", "t", "u", "v"]);
const TWO_PI = 2 * Math.PI;

const has = (ast, name) => freeSymbols(ast).has(name);

function functionDef(ast) {
  if (!isArr(ast) || ast[0] !== "Equal") return null;
  const lhs = ast[1];
  if (!isArr(lhs) || !isSym(lhs[0]) || BUILTIN_FUNCS.has(lhs[0]) || lhs[0] in CONSTANTS) return null;
  const params = lhs.slice(1);
  if (!params.length || !params.every(isSym)) return null;
  return { name: lhs[0], params, body: ast[2] };
}

export const COORDS = { "2d": ["x", "y"], "3d": ["x", "y", "z"], "4d": ["x", "y", "z", "w"] };
const X_IY = ["Add", "x", ["Multiply", ["Complex", 0, 1], "y"]];
const onlyZ = (fs) => fs.has("z") && !fs.has("x") && !fs.has("y") && !fs.has("w");

// `name = expression`. The expression may use the coordinates: then the name is a
// shorthand that other rows can use (a = x² + y², then z = sin(a)). In 4D,
// w = f(x, y, z) sets the 4th coordinate, so every row is sliced along that
// hypersurface instead of at a constant w (unless the row is set to draw itself).
function variableDef(ast, reserved, { mode, row, H }) {
  if (!isArr(ast) || ast[0] !== "Equal") return null;
  const [, lhs, rhs] = ast;
  if (!isSym(lhs) || lhs in CONSTANTS) return null;
  if (isArr(rhs) && rhs[0] === "$Vec") return null; // named vector field, not a number
  if (H && H.units.includes(lhs)) return null; // i, j, k ... are imaginary units
  const fs = freeSymbols(rhs);
  if (reserved.has(lhs)) {
    if (mode !== "4d" || lhs !== "w" || row.asGraph || fs.has("w")) return null;
    if (!fs.has("x") && !fs.has("y") && !fs.has("z")) return null; // w = 2 is the slice w = 2
    if (H?.id === "complex" && onlyZ(fs)) return null; // w = f(z): the graph of a complex function
    if (row.visible === false) return { name: lhs, body: rhs, slice: true, off: true };
    return { name: lhs, body: rhs, slice: true };
  }
  if (fs.has(lhs)) return null; // a = a + 1 is an equation, not a definition
  return { name: lhs, body: rhs };
}

const INEQ = new Set(["Less", "LessEqual", "Greater", "GreaterEqual"]);

export function analyze(rows, { angle = "rad", P = {}, mode = "2d", numbers = "real" } = {}) {
  const results = new Map();
  const params = new Set();
  const funcs = new Map();
  const vars = new Map();
  const H = algebra(numbers); // null for the real numbers
  const ctx = { funcs, vars, angle, mode, H };
  const reserved = mode === "4d" ? RESERVED_4D : mode === "3d" ? RESERVED_3D : RESERVED;
  const ordered = !!H && H.id !== "complex"; // i² = j in T, ij ≠ ji in H and O

  // ---- pass 1: parse + collect definitions ----
  const parsed = rows.map((row) => {
    if (row.type === "table") return { row, table: true };
    const p = parseLatex(row.latex, { ordered });
    const out = { row, ...p };
    if (p.ast) {
      const f = functionDef(p.ast);
      const v = f ? null : variableDef(p.ast, reserved, { mode, row, H });
      const def = f || v;
      if (def) {
        const dup = funcs.has(def.name) || (vars.has(def.name) && !v?.off);
        if (dup) out.error = `${def.name} is already defined`;
        else if (f) funcs.set(f.name, f);
        else if (!v.off) vars.set(v.name, v.body);
        out.def = f ? { type: "function", ...f } : { type: "variable", ...v };
      }
    }
    return out;
  });

  // ---- the hypercomplex coordinate q (and z = x + iy for complex numbers in 2D)
  if (H) {
    const comps = hyperCoords(mode, H);
    const unitAst = (k) => (k === 1 ? ["Complex", 0, 1] : H.units[k - 1]);
    const q = ["Add", ...comps.map((c, k) => (k === 0 ? c : ["Multiply", c, unitAst(k)]))];
    if (!vars.has("q") && !funcs.has("q")) vars.set("q", q);
    if (H.id === "complex" && mode === "2d" && !vars.has("z") && !funcs.has("z")) vars.set("z", X_IY);
  }

  const fail = (id, message) => results.set(id, { id, status: "error", error: message, kind: "error" });

  // ---- tables, then regressions (their fitted parameters are constants for every other row)
  const tables = readTables(rows, { reserved, funcs, vars, mode });
  for (const item of parsed) {
    if (item.table || !isArr(item.ast) || item.ast[0] !== "Tilde" || item.error) continue;
    try {
      item.reg = regression(item.ast, item.row, ctx, tables.columns, { coords: [...reserved], P, mode });
    } catch (e) {
      item.error = e.message || "Could not fit this regression";
    }
  }

  let deps = new Set(); // slider names the row being classified depends on
  const build = (ast, args) => {
    const inl = inline(ast, ctx);
    let fn;
    let hfn = null;
    let used;
    if (H) {
      ({ fn: hfn, used } = compileAstH(inl, args, P, H));
      // the plain plotting code wants real numbers: anything else is "undefined"
      fn = (...a) => {
        const v = hfn(...a);
        return H.isReal(v) ? v[0] : NaN;
      };
    } else ({ fn, used } = compileAst(inl, args, P));
    for (const n of used) {
      if (tables.columns.has(n)) throw new Error(`${n} is a table column: fit it with a regression, like y_1 ~ m x_1 + b`);
    }
    for (const n of used) {
      if (!args.includes(n)) {
        params.add(n);
        deps.add(n);
      }
    }
    return { fn, hfn, used, ast: inl };
  };

  // fractals always iterate over ℂ, whatever the number system; z is their own variable
  const Cx = H && H.id === "complex" ? H : algebra("complex");
  const ctxZ = { ...ctx, H: Cx, vars: new Map([...vars].filter(([k]) => k !== "z")) };
  const track = (used, args) => {
    for (const n of used) {
      if (!args.includes(n)) {
        params.add(n);
        deps.add(n);
      }
    }
  };
  const fractalTools = {
    inlineZ: (ast) => inline(ast, ctxZ),
    evalC(ast) {
      const { fn, used } = compileAstH(inline(ast, ctxZ), [], P, Cx);
      track(used, []);
      return fn;
    },
    compileZ(ast) {
      const { fn, used } = compileAstH(inline(ast, ctxZ), ["z"], P, Cx);
      track(used, ["z"]);
      return fn;
    },
  };

  // ---- pass 2: classify + compile ----
  for (const item of parsed) {
    const { row } = item;
    const id = row.id;
    if (item.table) {
      results.set(id, tables.results.get(id));
      continue;
    }
    if (item.empty) {
      results.set(id, { id, status: "empty", kind: "empty" });
      continue;
    }
    if (item.error) {
      fail(id, item.error);
      continue;
    }
    if (item.reg) {
      results.set(id, item.reg);
      continue;
    }
    deps = new Set();
    try {
      if (hasNabla(item.ast)) {
        item.ast = expandNabla(item.ast, ctx); // ∇f, ∇·F, ∇×F, ∇²f
        item.nabla = true;
      }
      const fractal = mode === "2d" && !item.def ? fractalHead(item.ast) : null;
      const res =
        (fractal && classifyFractal(fractal, item, fractalTools)) ||
        (item.def && classifyDef(item, ctx, build, row, mode)) ||
        (H && classifyHyper(item, ctx, build, row, mode)) ||
        (mode === "4d" ? classify4(item, ctx, build, row) : mode === "3d" ? classify3(item, ctx, build, row) : classify(item, ctx, build, row));
      res.deps = [...deps];
      if (H && !res.fractal) res.format = (v) => formatHyper(v, H.id);
      if (item.nabla) {
        res.calc = true;
        res.exact = item.ast;
      }
      attachExact(res, item, ctx);
      results.set(id, res);
    } catch (e) {
      if (e instanceof CompileError || e instanceof Error) {
        const m = e.message || "Could not evaluate";
        if (m.startsWith("needs-symbolic:")) {
          let symAst = null;
          try {
            symAst = inline(item.ast, ctx);
          } catch {
            /* reported below */
          }
          if (symAst) results.set(id, { id, status: "needs-symbolic", kind: "symbolic", note: m.slice(15), symAst });
          else fail(id, "Could not evaluate");
        } else fail(id, m);
      }
    }
  }

  if (mode === "4d" && !vars.has("w")) params.add("w"); // the slice position is a slider unless a row sets w
  return { results, params, wDefined: mode === "4d" && vars.has("w") };
}

// q's components: the coordinates of the view first, sliders q_j, q_k, ... for the rest
export function hyperCoords(mode, H) {
  const coords = COORDS[mode];
  const out = [];
  for (let k = 0; k < H.n; k++) out.push(k < coords.length ? coords[k] : `q_${H.units[k - 1]}`);
  return out;
}

// ------------------------------------------------------------------ definitions
function classifyFractal(kind, item, tools) {
  const args = Array.isArray(item.ast) ? item.ast.slice(1) : [];
  const { hfn, format } = buildFractal(kind, args, tools);
  return { id: item.row.id, status: "ok", kind: "domain", fractal: kind, hfn, format };
}

function classifyDef(item, ctx, build, row, mode) {
  const def = item.def;
  const base = { id: row.id, status: "ok", calc: hasHead(item.ast, CALCULUS) };
  if (def.type === "function") {
    const args = def.params;
    build(def.body, args.length ? args : ["x"]);
    return { ...base, kind: "function", name: def.name, params: args };
  }
  const inl = inline(def.body, ctx);
  const fs = freeSymbols(inl);
  if (mode !== "2d" && fs.has("theta")) throw new Error("Polar equations are drawn in 2D mode");
  const coords = COORDS[mode].filter((c) => fs.has(c));
  if (def.slice) {
    // 4D: w = f(x, y, z)
    const b = build(def.body, ["x", "y", "z"]);
    return { ...base, kind: "definition", name: "w", slice: true, off: !!def.off, coords: ["x", "y", "z"].filter((c) => fs.has(c)), symAst: b.ast, scalarAst: b.ast };
  }
  if (coords.length) {
    if (ctx.H?.id === "complex" && mode === "2d") {
      // w = f(z): a definition that is also worth seeing
      const b = build(def.body, ["x", "y"]);
      return { ...base, kind: "domain", name: def.name, defines: true, hfn: b.hfn, symAst: b.ast };
    }
    const b = build(def.body, COORDS[mode]);
    return { ...base, kind: "definition", name: def.name, coords, symAst: b.ast };
  }
  const b = build(def.body, []);
  if (ctx.H) {
    const point = ctx.H.id === "complex" && mode === "2d" ? () => b.hfn() : null;
    return { ...base, kind: "variable", name: def.name, value: () => b.hfn(), hyper: true, point, symAst: b.ast };
  }
  return { ...base, kind: "variable", name: def.name, value: () => b.fn(), symAst: b.ast };
}

// ------------------------------------------------------------------ number systems
// Does a function of n real coordinates ever leave the real line? (sampled)
function nonReal(hfn, n, H) {
  if (!hfn) return false;
  const pts = n === 0 ? [[]] : grid(n);
  for (const p of pts) {
    const v = hfn(...p);
    if (!v.every(Number.isFinite)) continue;
    if (!H.isReal(v, 1e-7)) return true;
  }
  return false;
}
const SAMPLE = [-3.7, -2.1, -0.9, 0.35, 1.3, 2.6, 4.1];
function grid(n) {
  const k = n === 1 ? SAMPLE : n === 2 ? SAMPLE : n === 3 ? SAMPLE.slice(1, 6) : [-2.1, -0.9, 0.35, 2.6];
  let out = [[]];
  for (let d = 0; d < n; d++) out = out.flatMap((p) => k.map((v) => [...p, v]));
  return out;
}
const rgbAt = (hfn) => {
  const tmp = [0, 0, 0];
  return (...a) => {
    const c = phaseColor(hfn(...a), tmp);
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  };
};

const LEVEL_NOTE = (H, level) => `Surface |f| = ${level}, coloured by the phase of f (${H.id === "tri" ? "tricomplex" : H.id === "quat" ? "quaternion" : "octonion"} values)`;

// Rows whose meaning depends on the number system. Returns null to fall through to
// the ordinary (real-valued) classifiers, which still work: a real-valued result of
// complex arithmetic (|z| = 1, Re(z²) = 0, ...) plots like any other.
function classifyHyper(item, ctx, build, row, mode) {
  const { H } = ctx;
  const { ast } = item;
  const head = isArr(ast) ? ast[0] : null;
  const base = { id: row.id, status: "ok", calc: hasHead(ast, CALCULUS) };
  const complex = H.id === "complex";
  const coords = COORDS[mode];
  const S = freeSymbols(inline(ast, ctx));
  const used = coords.filter((c) => S.has(c));
  const level = row.level ?? 1;
  if (head === "$Vec" || INEQ.has(head)) return null;

  // 4D: the graph of a complex function, w = f(z), as a surface in C² = R⁴
  if (mode === "4d" && complex && head !== "Tuple" && head !== "List") {
    let rhs = null;
    if (head === "Equal" && ast[1] === "w" && onlyZ(freeSymbols(inline(ast[2], ctx)))) rhs = ast[2];
    else if (head !== "Equal" && onlyZ(S)) rhs = ast;
    if (rhs) {
      const b = build(substitute(rhs, { z: X_IY }), ["x", "y"]);
      const f = b.hfn;
      return {
        ...base,
        kind: "cgraph4",
        f4: (u, v) => {
          const w = f(u, v);
          return [u, v, w[0], w[1]];
        },
        urange: [row.umin ?? null, row.umax ?? null],
        vrange: [row.vmin ?? null, row.vmax ?? null],
        hint: "Graph of w = f(z) in ℂ² = ℝ⁴: x = Re z, y = Im z, then Re w and Im w on the 3rd and 4th axes (colour = Im w). Rotate in 4D to look at it from other sides.",
      };
    }
  }

  if (head === "Tuple") return null;
  if (head === "List") {
    // a list of complex numbers: points in the Argand plane
    const items = ast.slice(1);
    if (!complex || mode !== "2d" || !items.length || items.some((p) => isArr(p) && p[0] === "Tuple")) return null;
    const built = items.map((p) => build(p, []).hfn);
    return { ...base, kind: "points", items: built.map((f) => ({ fx: () => f()[0], fy: () => f()[1] })) };
  }

  const re = (f) => (...a) => f(...a)[0];
  const im = (f) => (...a) => f(...a)[1];

  if (head === "Equal") {
    const [, l, r] = ast;
    // explicit forms first: y = f(x) with a complex f draws Re and Im
    if (mode === "2d" && (l === "y" || l === "x") && !freeSymbols(inline(r, ctx)).has(l)) {
      const arg = l === "y" ? "x" : "y";
      const b = build(r, [arg]);
      if (!nonReal(b.hfn, 1, H)) return null;
      return { ...base, kind: "explicit", axis: l, fn: re(b.hfn), fnIm: complex ? im(b.hfn) : null, symAst: b.ast, hint: complex ? "Complex values: solid = real part, dashed = imaginary part" : "Drawn: the real part" };
    }
    if (mode === "3d" && l === "z" && !freeSymbols(inline(r, ctx)).has("z")) {
      const b = build(r, ["x", "y"]);
      if (!nonReal(b.hfn, 2, H)) return null;
      return modulusSurface(base, b, H);
    }
    if (mode === "2d" && (l === "r" || item.def)) return null;
    const F = ["Subtract", l, r];
    const b = build(F, coords);
    if (!used.length || !nonReal(b.hfn, coords.length, H)) return null;
    const eq = [inline(l, ctx), inline(r, ctx)];
    if (mode === "2d") {
      return {
        ...base,
        kind: "implicit",
        fn: re(b.hfn),
        fnIm: complex ? im(b.hfn) : null,
        eq,
        hint: complex ? "Both sides are complex: solid where the real parts agree, dashed where the imaginary parts agree. The solutions are where the two cross." : "Drawn where the real parts agree; use |·| or Re(·) for other conditions",
      };
    }
    const note = "Drawn where the real parts agree; use |·| or Re(·) for other conditions";
    if (mode === "3d") return { ...base, kind: "implicit3", fn: re(b.hfn), colorAt: rgbAt(b.hfn), eq, hint: note };
    return { ...base, kind: "implicit4", fn4: re(b.hfn), color4: rgbAt(b.hfn), eq, hint: note };
  }

  if (item.def) return null;

  // bare expressions
  if (!used.length) {
    const b = build(ast, []);
    const shown = complex && mode === "2d";
    return {
      ...base,
      kind: "value",
      value: () => b.hfn(),
      hyper: true,
      symAst: b.ast,
      approx: hasHead(ast, new Set(["$Int", "$Lim"])),
      point: shown ? () => b.hfn() : null, // complex numbers are points of the plane
    };
  }
  if (mode === "2d") {
    if (!S.has("y")) {
      const b = build(ast, ["x"]);
      if (!nonReal(b.hfn, 1, H)) return null;
      return { ...base, kind: "explicit", axis: "y", fn: re(b.hfn), fnIm: complex ? im(b.hfn) : null, symAst: b.ast, hint: complex ? "Complex values: solid = real part, dashed = imaginary part" : "Drawn: the real part" };
    }
    const b = build(ast, ["x", "y"]);
    return { ...base, kind: "domain", hfn: b.hfn, symAst: b.ast, scalarAst: b.ast };
  }
  if (mode === "3d") {
    if (complex || !S.has("z")) {
      const b = build(ast, ["x", "y"]);
      if (S.has("z") || !nonReal(b.hfn, 2, H)) return null;
      return modulusSurface(base, b, H);
    }
    const b = build(ast, ["x", "y", "z"]);
    if (!nonReal(b.hfn, 3, H)) return null;
    const f = b.hfn;
    return { ...base, kind: "implicit3", fn: (x, y, z) => H.norm(f(x, y, z)) - level, colorAt: rgbAt(f), level: true, hint: LEVEL_NOTE(H, level) };
  }
  // 4D
  if (complex) return null;
  const b = build(ast, coords);
  if (!nonReal(b.hfn, 4, H)) return null;
  const f = b.hfn;
  return { ...base, kind: "implicit4", fn4: (x, y, z, w) => H.norm(f(x, y, z, w)) - level, color4: rgbAt(f), level: true, hint: LEVEL_NOTE(H, level) };
}

function modulusSurface(base, b, H) {
  const f = b.hfn;
  return {
    ...base,
    kind: "surface",
    axis: "z",
    args: ["x", "y"],
    fn: (x, y) => H.norm(f(x, y)),
    colorAt: rgbAt(f),
    hint: "Height = |f|, colour = phase (red positive real, cyan negative real): zeros sit on the floor, poles shoot up",
  };
}

function classify(item, ctx, build, row) {
  const { ast } = item;
  const id = row.id;
  const base = { id, status: "ok", calc: hasHead(ast, CALCULUS) };
  const head = isArr(ast) ? ast[0] : null;

  if (head === "$Vec" || (head === "Equal" && isSym(ast[1]) && isArr(ast[2]) && ast[2][0] === "$Vec")) {
    const named = head === "Equal";
    return fieldResult(base, named ? ast[2] : ast, named ? ast[1] : null, 2, build);
  }

  if (head === "Equal") {
    let [, l, r] = ast;
    if (isSym(r) && !isSym(l) && (r === "y" || r === "x" || r === "r")) [l, r] = [r, l];
    if (l === "y" && !has(r, "y")) {
      const b = build(r, ["x"]);
      return { ...base, kind: "explicit", axis: "y", fn: b.fn, symAst: b.ast };
    }
    if (l === "x" && !has(r, "x")) {
      const b = build(r, ["y"]);
      return { ...base, kind: "explicit", axis: "x", fn: b.fn, symAst: b.ast };
    }
    if (l === "r" && !has(r, "r")) {
      const b = build(r, ["theta"]);
      const deg = ctx.angle === "deg";
      return {
        ...base,
        kind: "polar",
        fn: b.fn,
        // θ is measured in the active angle unit; 12π rad = 2160°
        range: [row.tmin ?? 0, row.tmax ?? (deg ? 2160 : 12 * Math.PI)],
        unit: deg ? Math.PI / 180 : 1,
        symAst: b.ast,
      };
    }
    const F = ["Subtract", l, r];
    const fs = freeSymbols(inline(F, ctx));
    if (!fs.has("x") && !fs.has("y")) {
      throw new Error("This equation has no x or y to graph");
    }
    const b = build(F, ["x", "y"]);
    return { ...base, kind: "implicit", fn: b.fn, eq: [inline(l, ctx), inline(r, ctx)] };
  }

  if (INEQ.has(head)) {
    let [, a, b2] = ast;
    let op = head;
    if (head === "Greater") [a, b2, op] = [b2, a, "Less"];
    if (head === "GreaterEqual") [a, b2, op] = [b2, a, "LessEqual"];
    const b = build(["Subtract", a, b2], ["x", "y"]);
    return { ...base, kind: "inequality", fn: b.fn, strict: op === "Less" };
  }

  if (head === "Tuple") {
    if (ast.length !== 3) throw new Error("Only 2D points are supported in 2D mode");
    const sy = freeSymbols(inline(ast, ctx));
    if (!has(ast, "t") && (sy.has("x") || sy.has("y"))) return fieldResult(base, ast, null, 2, build);
    if (has(ast, "t")) {
      const bx = build(ast[1], ["t"]);
      const by = build(ast[2], ["t"]);
      return { ...base, kind: "parametric", fx: bx.fn, fy: by.fn, range: [row.tmin ?? 0, row.tmax ?? TWO_PI] };
    }
    const bx = build(ast[1], []);
    const by = build(ast[2], []);
    return { ...base, kind: "point", fx: bx.fn, fy: by.fn };
  }

  if (head === "List") {
    const pts = ast.slice(1);
    if (pts.length && pts.every((p) => isArr(p) && p[0] === "Tuple" && p.length === 3)) {
      const items = pts.map((p) => ({ fx: build(p[1], []).fn, fy: build(p[2], []).fn }));
      return { ...base, kind: "points", items };
    }
    throw new Error("Lists are only supported as lists of points, like [(1,2),(3,4)]");
  }

  // bare expression
  const pre = freeSymbols(inline(ast, ctx));
  if (pre.has("y")) {
    // f(x, y): nothing to draw on a plane, but it is a perfectly good surface
    // for 3D mode and it can still be differentiated, simplified, etc.
    const b = build(ast, ["x", "y"]);
    return { ...base, kind: "multivar", symAst: b.ast, scalarAst: b.ast, hint: "A function of x and y: switch to 3D to see it as z = f(x, y)." };
  }
  if (pre.has("x")) {
    const b = build(ast, ["x"]);
    return { ...base, kind: "explicit", axis: "y", fn: b.fn, symAst: b.ast };
  }
  const v = build(ast, []);
  return {
    ...base,
    kind: "value",
    value: () => v.fn(),
    symAst: v.ast,
    approx: hasHead(ast, new Set(["$Int", "$Lim"])),
  };
}

// ------------------------------------------------------------------ vectors
const VEC_ARGS = { 2: ["x", "y"], 3: ["x", "y", "z"], 4: ["x", "y", "z", "w"] };

// ast: ["$Vec"|"Tuple", ...comps]; dim = dimension of the space the field lives in
function fieldResult(base, ast, name, dim, build) {
  const comps = ast.slice(1);
  if (comps.length < 2 || comps.length > 4) throw new Error("A vector has 2, 3 or 4 components");
  if (dim === 2 && comps.length === 3) throw new Error("3-component vectors need 3D mode");
  if (comps.length === 4 && dim !== 4) throw new Error("4-component vectors need 4D mode");
  const args = VEC_ARGS[dim];
  const built = comps.map((c) => build(c, args));
  const zero = () => 0;
  return {
    ...base,
    kind: "field",
    dim,
    name,
    vars: args,
    comps: built.map((b) => b.ast),
    fx: built[0].fn,
    fy: built[1].fn,
    fz: built[2] ? built[2].fn : zero,
    fw: built[3] ? built[3].fn : zero,
    planar: comps.length === 2 && dim === 3,
  };
}

// For rows that differentiate something: the symbolic result (no SymPy needed).
function attachExact(res, item, ctx) {
  if (res.status !== "ok" || !res.calc || !hasHead(item.ast, new Set(["D"]))) return;
  try {
    const inl = inline(item.ast, ctx);
    if (isArr(inl) && inl[0] === "Equal") return;
    const ex = simplify(expandDerivs(inl));
    if (!hasHead(ex, new Set(["D"]))) res.exact = ex;
  } catch {
    /* not differentiable symbolically: the numeric path still works */
  }
}

// ------------------------------------------------------------------ 3D
function classify3(item, ctx, build, row) {
  const { ast } = item;
  const id = row.id;
  const base = { id, status: "ok", calc: hasHead(ast, CALCULUS) };
  const head = isArr(ast) ? ast[0] : null;

  const S = freeSymbols(inline(ast, ctx));
  const hasS = (n) => S.has(n);

  if (head === "$Vec" || (head === "Equal" && isSym(ast[1]) && isArr(ast[2]) && ast[2][0] === "$Vec")) {
    const named = head === "Equal";
    return fieldResult(base, named ? ast[2] : ast, named ? ast[1] : null, 3, build);
  }

  if (head === "Equal") {
    let [, l, r] = ast;
    if (isSym(r) && !isSym(l) && (r === "x" || r === "y" || r === "z")) [l, r] = [r, l];
    if (l === "r") throw new Error("Polar equations are drawn in 2D mode");
    const axes = { z: ["x", "y"], y: ["x", "z"], x: ["y", "z"] };
    if (typeof l === "string" && axes[l] && !has(r, l)) {
      const args = axes[l];
      const b = build(r, args);
      return { ...base, kind: "surface", axis: l, args, fn: b.fn, symAst: b.ast, scalarAst: l === "z" ? b.ast : null };
    }
    const F = ["Subtract", l, r];
    const fs = freeSymbols(inline(F, ctx));
    if (!fs.has("x") && !fs.has("y") && !fs.has("z")) throw new Error("This equation has no x, y or z to graph");
    const b = build(F, ["x", "y", "z"]);
    return { ...base, kind: "implicit3", fn: b.fn, scalarAst: b.ast, eq: [inline(l, ctx), inline(r, ctx)] };
  }

  if (INEQ.has(head)) throw new Error("Inequalities are drawn in 2D mode only");

  if (head === "Tuple") {
    const n = ast.length - 1;
    if (n < 2 || n > 3) throw new Error("Use 2 or 3 coordinates");
    if (hasS("t")) {
      const bx = build(ast[1], ["t"]);
      const by = build(ast[2], ["t"]);
      const bz = n === 3 ? build(ast[3], ["t"]) : null;
      return {
        ...base,
        kind: "curve3",
        fx: bx.fn,
        fy: by.fn,
        fz: bz ? bz.fn : () => 0,
        range: [row.tmin ?? 0, row.tmax ?? TWO_PI],
      };
    }
    if (n === 3 && (hasS("u") || hasS("v"))) {
      const args = ["u", "v"];
      const bx = build(ast[1], args);
      const by = build(ast[2], args);
      const bz = build(ast[3], args);
      return {
        ...base,
        kind: "psurface",
        fx: bx.fn,
        fy: by.fn,
        fz: bz.fn,
        urange: [row.umin ?? 0, row.umax ?? TWO_PI],
        vrange: [row.vmin ?? 0, row.vmax ?? TWO_PI],
      };
    }
    if (hasS("x") || hasS("y") || hasS("z")) return fieldResult(base, ast, null, 3, build);
    const bx = build(ast[1], []);
    const by = build(ast[2], []);
    const bz = n === 3 ? build(ast[3], []) : null;
    return { ...base, kind: "point3", fx: bx.fn, fy: by.fn, fz: bz ? bz.fn : () => 0 };
  }

  if (head === "List") {
    const pts = ast.slice(1);
    if (pts.length && pts.every((p) => isArr(p) && p[0] === "Tuple" && p.length >= 3 && p.length <= 4)) {
      const items = pts.map((p) => ({
        fx: build(p[1], []).fn,
        fy: build(p[2], []).fn,
        fz: p[3] !== undefined ? build(p[3], []).fn : () => 0,
      }));
      return { ...base, kind: "points3", items };
    }
    throw new Error("Lists are only supported as lists of points, like [(1,2,3),(3,4,5)]");
  }

  // bare expression
  if (hasS("z")) {
    // a scalar field f(x,y,z): nothing to draw by itself, but it can be differentiated,
    // and f = c draws a level surface
    const b = build(ast, ["x", "y", "z"]);
    return {
      ...base,
      kind: "multivar",
      symAst: b.ast,
      scalarAst: b.ast,
      hint: "A function of x, y and z. Set it equal to a number (f = 1) to draw that level surface, or use ∇f.",
    };
  }
  if (hasS("x") || hasS("y")) {
    const b = build(ast, ["x", "y"]);
    return { ...base, kind: "surface", axis: "z", args: ["x", "y"], fn: b.fn, symAst: b.ast, scalarAst: b.ast };
  }
  const v = build(ast, []);
  return { ...base, kind: "value", value: () => v.fn(), symAst: v.ast, approx: hasHead(ast, new Set(["$Int", "$Lim"])) };
}

// ------------------------------------------------------------------ 4D
// 4D mode shows 3D slices (w is the slice position, a slider) of 4D objects.
//   F(x,y,z,w) = 0          hypersurface, drawn as the slice at the current w
//   (x(t), y(t), z(t), w(t)) curve, projected to 3D, coloured by w
//   (x(u,v), y, z, w)       surface, projected
//   ⟨P, Q, R, S⟩            field, shown on the slice
// Anything that is already a 3D object (points, 3-component curves, ...) is classified
// as in 3D mode, with w acting as one more slider.
function classify4(item, ctx, build, row) {
  const { ast } = item;
  const id = row.id;
  const base = { id, status: "ok", calc: hasHead(ast, CALCULUS) };
  const head = isArr(ast) ? ast[0] : null;

  const S = freeSymbols(inline(ast, ctx));
  const hasS = (n) => S.has(n);
  const spatial = hasS("x") || hasS("y") || hasS("z") || hasS("w");
  const XYZW = VEC_ARGS[4];

  if (head === "$Vec" || (head === "Equal" && isSym(ast[1]) && isArr(ast[2]) && ast[2][0] === "$Vec")) {
    const named = head === "Equal";
    return fieldResult(base, named ? ast[2] : ast, named ? ast[1] : null, 4, build);
  }

  if (head === "Tuple") {
    const n = ast.length - 1;
    if (n === 4) {
      if (hasS("t")) {
        const b = ast.slice(1).map((c) => build(c, ["t"]));
        return { ...base, kind: "curve4", f4: (t) => b.map((x) => x.fn(t)), range: [row.tmin ?? 0, row.tmax ?? TWO_PI] };
      }
      if (hasS("u") || hasS("v")) {
        const b = ast.slice(1).map((c) => build(c, ["u", "v"]));
        return {
          ...base,
          kind: "psurface4",
          f4: (u, v) => b.map((x) => x.fn(u, v)),
          urange: [row.umin ?? 0, row.umax ?? TWO_PI],
          vrange: [row.vmin ?? 0, row.vmax ?? TWO_PI],
        };
      }
      if (spatial) return fieldResult(base, ast, null, 4, build);
      const b = ast.slice(1).map((c) => build(c, []));
      return { ...base, kind: "point4", f4: () => b.map((x) => x.fn()) };
    }
    if (!hasS("t") && !hasS("u") && !hasS("v") && spatial) return fieldResult(base, ast, null, 4, build);
    return classify3(item, ctx, build, row);
  }

  if (head === "List") {
    const pts = ast.slice(1);
    if (pts.length && pts.every((p) => isArr(p) && p[0] === "Tuple" && p.length === 5)) {
      const items = pts.map((p) => {
        const b = p.slice(1).map((c) => build(c, []));
        return () => b.map((x) => x.fn());
      });
      return { ...base, kind: "points4", items };
    }
    return classify3(item, ctx, build, row);
  }

  if (INEQ.has(head)) throw new Error("Inequalities are drawn in 2D mode only");

  const axes = { z: ["x", "y"], y: ["x", "z"], x: ["y", "z"] };
  if (head === "Equal") {
    let [, l, r] = ast;
    if (isSym(r) && !isSym(l) && XYZW.includes(r)) [l, r] = [r, l];
    if (l === "r") throw new Error("Polar equations are drawn in 2D mode");
    const F = ["Subtract", l, r];
    const fs = freeSymbols(inline(F, ctx));
    if (!XYZW.some((v) => fs.has(v))) throw new Error("This equation has no x, y, z or w to graph");
    const fn4 = build(F, XYZW).fn;
    const res = { ...base, kind: "implicit4", fn4, scalarAst: inline(F, ctx), eq: [inline(l, ctx), inline(r, ctx)] };
    if (typeof l === "string" && axes[l] && !has(r, l)) {
      // z = f(x,y,w) and friends: a heightfield is much better than marching cubes
      res.surface = { axis: l, args: axes[l], fn: build(r, axes[l]).fn };
    }
    return res;
  }

  if (hasS("z") || hasS("w")) {
    const b = build(ast, XYZW);
    return {
      ...base,
      kind: "multivar",
      symAst: b.ast,
      scalarAst: b.ast,
      hint: "A function of x, y, z (and w). Set it equal to a number (f = 1) to draw that hypersurface, or use ∇f.",
    };
  }
  if (hasS("x") || hasS("y")) {
    const surf = build(ast, ["x", "y"]);
    const fn4 = build(["Subtract", "z", ast], XYZW).fn;
    return {
      ...base,
      kind: "implicit4",
      fn4,
      symAst: surf.ast,
      scalarAst: surf.ast,
      surface: { axis: "z", args: ["x", "y"], fn: surf.fn },
    };
  }
  return classify3(item, ctx, build, row);
}
