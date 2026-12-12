// Tables and regressions.
//
// A table row is { type: "table", cols: [{ name, values: [string], color?, hidden? }], lines? }.
// Each column header is a name such as x_1 or y_1; the first column is the
// independent one and every other column is plotted against it.
//
// A regression row is `lhs ~ model`, for example y_1 ~ m x_1 + b. Symbols in the
// model that are not table columns are its parameters: they are fitted by least
// squares, and other rows can use them as constants.

import { CONSTANTS, freeSymbols, isSym, substitute } from "./ast.js";
import { parseLatex } from "./parse.js";
import { inline } from "./inline.js";
import { compileAst } from "./codegen.js";
import { fit, rSquared } from "./regression.js";

export const MAX_COLS = 12;
export const MAX_ROWS = 1000;

// A cell: a number, a fraction like 3/4, or blank (NaN). `bad` marks text that is neither.
export function cellValue(text) {
  const s = String(text ?? "").trim().replace(/−/g, "-");
  // 1,234.5 has thousands separators; 1,5 is ambiguous, so it is reported instead of guessed
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return { v: Number(s.replace(/,/g, "")), bad: false };
  if (!s) return { v: NaN, bad: false };
  const n = Number(s);
  if (Number.isFinite(n)) return { v: n, bad: false };
  const m = /^(-?[\d.]+(?:e[+-]?\d+)?)\s*\/\s*(-?[\d.]+(?:e[+-]?\d+)?)$/i.exec(s);
  if (m) {
    const v = Number(m[1]) / Number(m[2]);
    if (Number.isFinite(v)) return { v, bad: false };
  }
  if (/^-?π$|^-?pi$/i.test(s)) return { v: s.startsWith("-") ? -Math.PI : Math.PI, bad: false };
  return { v: NaN, bad: true };
}

// The symbol a column header names, or an error.
export function columnName(latex) {
  const p = parseLatex(latex);
  if (p.empty) return { error: "Every column needs a name, like x_1" };
  if (p.error || !isSym(p.ast) || p.ast in CONSTANTS) return { error: `"${latex}" is not a column name: use a name like x_1 or y_2` };
  return { name: p.ast };
}

// Read every table: column values for regressions, and a result for each table row.
//   -> { columns: Map<name, number[]>, results: Map<rowId, Result> }
export function readTables(rows, { reserved, funcs, vars, mode }) {
  const columns = new Map();
  const results = new Map();
  for (const row of rows) {
    if (row.type !== "table") continue;
    const cols = (row.cols || []).slice(0, MAX_COLS);
    const bad = []; // [col, row] cells that are not numbers
    const errors = [];
    const parsed = cols.map((c, ci) => {
      const values = (c.values || []).slice(0, MAX_ROWS).map((text, ri) => {
        const { v, bad: b } = cellValue(text);
        if (b) bad.push([ci, ri]);
        return v;
      });
      const { name, error } = columnName(c.name ?? "");
      if (error) errors.push(error);
      else if (reserved.has(name)) errors.push(`${name} is one of the graph's coordinates: name the column ${name}_1 or similar`);
      else if (columns.has(name)) errors.push(`${name} is already a column`);
      else if (funcs.has(name) || vars.has(name)) errors.push(`${name} is already defined in another row`);
      else columns.set(name, values);
      return { name, values, color: c.color, hidden: !!c.hidden };
    });
    const base = { id: row.id, cells: bad, columns: parsed.map((c) => c.name) };
    if (errors.length) {
      results.set(row.id, { ...base, status: "error", kind: "error", error: errors[0] });
      continue;
    }
    if (cols.length < 2) {
      results.set(row.id, { ...base, status: "ok", kind: "table", series: [] });
      continue;
    }
    const xs = parsed[0].values;
    if (mode !== "2d" && cols.length >= 3) {
      const [, ys, zs] = [xs, parsed[1].values, parsed[2].values];
      const items = [];
      for (let i = 0; i < xs.length; i++) {
        const p = [xs[i], ys[i], zs[i]];
        if (p.every(Number.isFinite)) items.push({ fx: () => p[0], fy: () => p[1], fz: () => p[2] });
      }
      results.set(row.id, { ...base, status: "ok", kind: "points3", items, hint: `Drawn as points (${parsed[0].name}, ${parsed[1].name}, ${parsed[2].name})` });
      continue;
    }
    const series = parsed.slice(1).map((c, k) => {
      const x = [];
      const y = [];
      for (let i = 0; i < Math.min(xs.length, c.values.length); i++) {
        if (Number.isFinite(xs[i]) && Number.isFinite(c.values[i])) {
          x.push(xs[i]);
          y.push(c.values[i]);
        }
      }
      return { name: c.name, col: k + 1, color: c.color, hidden: c.hidden, x, y };
    });
    const hint = mode !== "2d" ? "Tables are drawn in 2D, or in 3D as points when they have three columns (x, y, z)" : undefined;
    results.set(row.id, { ...base, status: "ok", kind: "table", series, hint });
  }
  return { columns, results };
}

const fmtParam = (v) => Number(v.toPrecision(12));

// `lhs ~ rhs`. Fits the parameters, defines them in ctx.vars, and returns the row's result.
export function regression(ast, row, ctx, columns, { coords, P, mode }) {
  const [, lhs, rhs] = ast;
  if (rhs === undefined) throw new Error("A regression has a left and a right side: y_1 ~ m x_1 + b");
  const L = inline(lhs, ctx);
  const R = inline(rhs, ctx);
  const fsL = freeSymbols(L);
  const fsR = freeSymbols(R);
  const all = new Set([...fsL, ...fsR]);
  const cols = [...all].filter((s) => columns.has(s));
  if (!cols.length) {
    throw new Error(columns.size ? `Use table columns in a regression, like ${[...columns.keys()][1] ?? "y_1"} ~ m ${[...columns.keys()][0]} + b` : "Add a table first: a regression fits its columns, like y_1 ~ m x_1 + b");
  }
  const coord = [...all].find((s) => coords.includes(s));
  if (coord) throw new Error(`Use table columns (like ${[...columns.keys()][0]}) instead of ${coord} in a regression`);
  const extra = [...fsL].find((s) => !columns.has(s));
  if (extra) throw new Error(`The left side of ~ can only use table columns (${extra} is not one)`);
  const params = [...fsR].filter((s) => !columns.has(s)).sort();
  if (params.length > 12) throw new Error("Too many parameters (at most 12)");

  const Lc = compileAst(L, cols, P);
  const Rc = compileAst(R, [...cols, ...params], P);
  if (Lc.used.size || Rc.used.size) throw new Error("Could not read this regression");

  // complete rows of the columns involved
  const n = Math.min(...cols.map((c) => columns.get(c).length));
  const data = [];
  const obs = [];
  for (let i = 0; i < n; i++) {
    const vals = cols.map((c) => columns.get(c)[i]);
    if (!vals.every(Number.isFinite)) continue;
    const l = Lc.fn(...vals);
    if (!Number.isFinite(l)) continue;
    data.push(vals);
    obs.push(l);
  }
  const residual = (p, out) => {
    for (let i = 0; i < data.length; i++) out[i] = obs[i] - Rc.fn(...data[i], ...p);
  };
  const { params: values, cost, linear } = fit(residual, params.length, data.length);
  const fitted = params.map((name, i) => ({ name, value: fmtParam(values[i]) }));
  for (const { name, value } of fitted) ctx.vars.set(name, value);

  const res = {
    id: row.id,
    status: "ok",
    kind: "regression",
    reg: {
      params: fitted,
      r2: rSquared(obs, cost),
      rmse: data.length ? Math.sqrt(cost / data.length) : NaN,
      n: data.length,
      linear,
      lhs: L,
    },
  };

  // y_1 ~ f(x_1): draw y = f(x) in 2D
  const rhsCols = cols.filter((c) => fsR.has(c));
  if (mode === "2d" && isSym(L) && columns.has(L) && rhsCols.length <= 1 && !rhsCols.includes(L)) {
    const map = Object.fromEntries(fitted.map(({ name, value }) => [name, value]));
    if (rhsCols[0]) map[rhsCols[0]] = "x";
    const curve = compileAst(substitute(R, map), ["x"], P);
    res.kind = "explicit";
    res.axis = "y";
    res.fn = curve.fn;
  }
  return res;
}
