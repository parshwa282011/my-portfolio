import { describe, expect, it } from "vitest";
import { analyze } from "../src/engine/analyze.js";
import { fit, lstsq, rSquared } from "../src/engine/regression.js";
import { cellValue } from "../src/engine/tables.js";
import { defaultDoc, newTable, sanitize } from "../src/state/doc.js";

const table = (id, cols) => ({ id, type: "table", latex: "", cols: cols.map(([name, values]) => ({ name, values: values.map(String) })) });
const run = (rows, mode = "2d") => {
  const out = analyze(rows.map((r, i) => (typeof r === "string" ? { id: `r${i}`, latex: r } : r)), { mode, P: {} });
  return out;
};

describe("least squares", () => {
  it("lstsq solves an overdetermined system", () => {
    const x = lstsq([[1, 0], [1, 1], [1, 2]], [1, 3, 5]);
    expect(x[0]).toBeCloseTo(1, 10);
    expect(x[1]).toBeCloseTo(2, 10);
  });
  it("fits a nonlinear model", () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = xs.map((x) => 2 * Math.exp(0.5 * x));
    const r = (p, out) => xs.forEach((x, i) => (out[i] = ys[i] - p[0] * Math.exp(p[1] * x)));
    const { params, linear } = fit(r, 2, xs.length);
    expect(linear).toBe(false);
    expect(params[0]).toBeCloseTo(2, 6);
    expect(params[1]).toBeCloseTo(0.5, 6);
  });
  it("R² is 1 for a perfect fit", () => {
    expect(rSquared([1, 2, 3], 0)).toBe(1);
  });
});

describe("tables", () => {
  it("reads cells", () => {
    expect(cellValue("3/4").v).toBe(0.75);
    expect(cellValue("−2").v).toBe(-2);
    expect(cellValue("").bad).toBe(false);
    expect(cellValue("abc").bad).toBe(true);
    expect(cellValue("1,234.5").v).toBe(1234.5);
    expect(cellValue("1,5").bad).toBe(true);
  });
  it("plots each column against the first", () => {
    const { results } = run([table("t", [["x_1", [1, 2, 3]], ["y_1", [2, "", 6]], ["y_2", [0, 1, 2]]])]);
    const r = results.get("t");
    expect(r.kind).toBe("table");
    expect(r.series).toHaveLength(2);
    expect(r.series[0].x).toEqual([1, 3]);
    expect(r.series[0].y).toEqual([2, 6]);
  });
  it("rejects coordinate names and duplicates", () => {
    expect(run([table("t", [["x", [1]], ["y_1", [1]]])]).results.get("t").status).toBe("error");
    expect(run([table("t", [["x_1", [1]], ["x_1", [1]]])]).results.get("t").status).toBe("error");
  });
  it("flags bad cells", () => {
    expect(run([table("t", [["x_1", [1, "q"]], ["y_1", [1, 2]]])]).results.get("t").cells).toEqual([[0, 1]]);
  });
  it("draws three columns as 3D points", () => {
    const r = run([table("t", [["x_1", [1, 2]], ["y_1", [3, 4]], ["z_1", [5, 6]]])], "3d").results.get("t");
    expect(r.kind).toBe("points3");
    expect(r.items[1].fz()).toBe(6);
  });
});

describe("regression", () => {
  const data = table("t", [["x_1", [0, 1, 2, 3, 4]], ["y_1", [1.1, 2.9, 5.2, 6.8, 9.1]]]);
  it("linear regression y_1 ~ m x_1 + b", () => {
    const { results, params } = run([data, "y_1\\sim mx_1+b"]);
    const r = results.get("r1");
    expect(r.status).toBe("ok");
    expect(r.kind).toBe("explicit");
    const m = r.reg.params.find((p) => p.name === "m").value;
    const b = r.reg.params.find((p) => p.name === "b").value;
    expect(m).toBeCloseTo(1.99, 10);
    expect(b).toBeCloseTo(1.04, 10);
    expect(r.reg.r2).toBeGreaterThan(0.99);
    expect(r.fn(10)).toBeCloseTo(m * 10 + b, 10);
    expect(params.has("m")).toBe(false); // fitted, not a slider
  });
  it("fitted parameters can be used by other rows", () => {
    const { results } = run([data, "y_1\\sim mx_1+b", "m"]);
    expect(results.get("r2").value()).toBeCloseTo(1.99, 10);
  });
  it("polynomial regression is exact", () => {
    const t = table("t", [["x_1", [-2, -1, 0, 1, 2, 3]], ["y_1", [-2, -1, 0, 1, 2, 3].map((x) => 3 * x * x - x + 2)]]);
    const r = run([t, "y_1\\sim ax_1^2+bx_1+c"]).results.get("r1");
    expect(r.reg.linear).toBe(true);
    expect(r.reg.params.map((p) => p.value)).toEqual([3, -1, 2].map((v) => expect.closeTo(v, 9)));
  });
  it("exponential regression", () => {
    const t = table("t", [["x_1", [0, 1, 2, 3]], ["y_1", [0, 1, 2, 3].map((x) => 1.5 * Math.exp(0.3 * x))]]);
    const r = run([t, "y_1\\sim ae^{bx_1}"]).results.get("r1");
    expect(r.reg.params[0].value).toBeCloseTo(1.5, 6);
    expect(r.reg.params[1].value).toBeCloseTo(0.3, 6);
  });
  it("refuses parameters the data cannot determine", () => {
    expect(run([data, "y_1\\sim ax_1+bx_1+c"]).results.get("r1").error).toMatch(/many values/);
    const same = table("t", [["x_1", [2, 2, 2]], ["y_1", [1, 2, 3]]]);
    expect(run([same, "y_1\\sim mx_1+b"]).results.get("r1").error).toMatch(/many values/);
  });
  it("names tables past the ninth so they still parse", () => {
    const rows = [];
    for (let i = 0; i < 11; i++) rows.push(newTable({ rows }, [[1, 2], [2, 4]]));
    expect(rows[10].cols[0].name).toBe("x_{11}");
    const { results } = run([...rows, "y_{11}\\sim mx_{11}+b"]);
    expect([...results.values()].every((r) => r.status === "ok")).toBe(true);
  });
  it("tables survive sanitizing", () => {
    const doc = defaultDoc();
    doc.rows = [newTable(doc, [[1, 2]])];
    expect(sanitize(JSON.parse(JSON.stringify(doc))).rows[0]).toEqual(doc.rows[0]);
  });
  it("explains mistakes", () => {
    expect(run(["y_1\\sim mx_1+b"]).results.get("r0").error).toMatch(/table/);
    expect(run([data, "y_1\\sim mx+b"]).results.get("r1").error).toMatch(/instead of x/);
    expect(run([data, "y=x_1"]).results.get("r1").error).toMatch(/table column/);
    expect(run([table("t", [["x_1", [1]], ["y_1", [2]]]), "y_1\\sim mx_1+b"]).results.get("r1").error).toMatch(/at least 2/);
  });
});
