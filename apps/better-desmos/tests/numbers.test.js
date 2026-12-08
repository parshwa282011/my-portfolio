import { describe, expect, it } from "vitest";
import * as S from "../src/engine/special.js";
import { algebra, formatHyper } from "../src/engine/hyper.js";
import { analyze } from "../src/engine/analyze.js";

const close = (z, re, im = 0, tol = 1e-9) => {
  const scale = Math.max(1, Math.hypot(re, im));
  expect(Math.abs(z[0] - re) / scale).toBeLessThan(tol);
  expect(Math.abs(z[1] - im) / scale).toBeLessThan(tol);
};

// reference values from mpmath (50 digits)
describe("special functions", () => {
  it("gamma and zeta", () => {
    close(S.gamma([0.5, 0]), Math.sqrt(Math.PI));
    close(S.gamma([1, 1]), 0.4980156681183560, -0.1549498283018107);
    close(S.zeta([2, 0]), Math.PI ** 2 / 6);
    close(S.zeta([-1, 0]), -1 / 12);
    close(S.zeta([0.5, 14.134725141734693]), 0, 0, 1e-8); // the first nontrivial zero
    close(S.zeta([0.5, 1]), 0.1439364270771890, -0.722099743531673, 1e-8);
  });
  it("erf, Bessel, Airy, Lambert W", () => {
    close(S.erf([1, 0]), 0.8427007929497149);
    close(S.besselJ([0, 0], [2.404825557695773, 0]), 0, 0, 1e-9);
    close(S.airyAi([0, 0]), 0.3550280538878172);
    const w = S.lambertW([0, 0], [1, 0]);
    close(w, 0.5671432904097838);
    const wm = S.lambertW([-1, 0], [-0.2, 0]);
    close(wm, -2.542641357773527);
  });
  it("elliptic and hypergeometric", () => {
    close(S.ellipticK([0.5, 0]), 1.854074677301372);
    close(S.hyp2f1([1, 0], [1, 0], [2, 0], [0.5, 0]), 2 * Math.log(2));
  });
});

describe("number systems", () => {
  it("quaternions do not commute", () => {
    const H = algebra("quat");
    const [i, j] = [H.unit(1), H.unit(2)];
    expect(H.mul(i, j)).toEqual([0, 0, 0, 1]);
    expect(H.mul(j, i)).toEqual([0, 0, 0, -1]);
    const q = [1, 2, 3, 4];
    const p = H.mul(q, H.inv(q));
    p.forEach((v, k) => expect(v).toBeCloseTo(k === 0 ? 1 : 0, 12));
  });
  it("octonions are not associative but keep the norm", () => {
    const O = algebra("oct");
    const [i, j, l] = [O.unit(1), O.unit(2), O.unit(4)];
    const a = O.mul(O.mul(i, j), l);
    const b = O.mul(i, O.mul(j, l));
    expect(a.map((v) => v + 0)).toEqual(O.neg(b).map((v) => v + 0));
    const x = [1, 2, -1, 0.5, 3, -2, 0, 1];
    const y = [0.3, -1, 2, 1, 0, 1, -0.5, 2];
    expect(O.norm(O.mul(x, y))).toBeCloseTo(O.norm(x) * O.norm(y), 10);
  });
  it("tricomplex: i³ = 1", () => {
    const T = algebra("tri");
    const i = T.unit(1);
    T.mul(T.mul(i, i), i).forEach((v, k) => expect(v).toBeCloseTo(k === 0 ? 1 : 0, 12));
  });
  it("e^{iπ} = −1 and formatting", () => {
    const C = algebra("complex");
    const v = C.exp(C.c(0, Math.PI));
    expect(v[0]).toBeCloseTo(-1, 12);
    expect(formatHyper([3, 4], "complex")).toMatch(/3.*4i/);
  });
});

describe("analyze with number systems", () => {
  const run = (mode, numbers, latex, P = {}) => {
    const rows = latex.map((l, i) => ({ id: `r${i}`, latex: l, visible: true }));
    return analyze(rows, { mode, numbers, P });
  };
  it("2D ℂ: values, domain colouring, |z| = 1", () => {
    const out = run("2d", "complex", ["(1+2i)^2", "\\zeta(z)", "\\left|z\\right|=1"]);
    const v = out.results.get("r0").value();
    expect(v[0]).toBeCloseTo(-3, 12);
    expect(v[1]).toBeCloseTo(4, 12);
    expect(out.results.get("r1").kind).toBe("domain");
    expect(out.results.get("r2").kind).toBe("implicit");
  });
  it("4D ℂ: w = f(z) is the graph of a complex function", () => {
    const out = run("4d", "complex", ["w=\\frac{1}{z}"], { w: 0 });
    expect(out.results.get("r0").kind).toBe("cgraph4");
  });
  it("real 4D: w = 1/z sets w", () => {
    const out = run("4d", "real", ["w=\\frac{1}{z}"], { w: 0 });
    expect(out.results.get("r0").kind).toBe("definition");
    expect(out.wDefined).toBe(true);
  });
  it("dependent variables: a = x² then y = a + 1", () => {
    const out = run("2d", "real", ["a=x^2", "y=a+1"]);
    expect(out.results.get("r1").kind).toBe("explicit");
    expect(out.results.get("r1").fn(3)).toBe(10);
  });
  it("real special functions in 2D", () => {
    const out = run("2d", "real", ["y=\\zeta\\left(x\\right)", "y=J_0\\left(x\\right)"]);
    expect(out.results.get("r0").fn(2)).toBeCloseTo(Math.PI ** 2 / 6, 9);
    expect(out.results.get("r1").fn(0)).toBeCloseTo(1, 12);
  });
  it("quaternion values keep order", () => {
    const out = run("3d", "quat", ["ij-ji"]);
    expect(out.results.get("r0").value()).toEqual([0, 0, 0, 2]);
  });
});
