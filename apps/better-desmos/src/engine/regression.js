// Least-squares fitting for regression rows (y₁ ~ m x₁ + b).
//
// fit(residual, k, n) finds the k parameters p that minimise Σ rᵢ(p)², where
// residual(p, out) writes the n residuals into `out`. Models that are linear in
// their parameters (lines, polynomials, a·sin x + b, ...) are solved exactly in
// one step; other models (a·e^{bx}, ...) use Levenberg–Marquardt from a few
// starting points and keep the best.

// Householder QR least squares: the x minimising |A x − b|. A is m×k (row-major
// arrays), m ≥ k. null when the columns are (numerically) dependent.
export function lstsq(A, b) {
  const m = A.length;
  const k = A[0]?.length ?? 0;
  const R = A.map((row) => Float64Array.from(row));
  const y = Float64Array.from(b);
  const scale = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    let s = 0;
    for (let i = 0; i < m; i++) s = Math.max(s, Math.abs(R[i][j]));
    scale[j] = s;
  }
  for (let j = 0; j < Math.min(k, m); j++) {
    let norm = 0;
    for (let i = j; i < m; i++) norm += R[i][j] * R[i][j];
    norm = Math.sqrt(norm);
    if (norm <= 1e-12 * (scale[j] || 1)) return null;
    const alpha = R[j][j] > 0 ? -norm : norm;
    const v = new Float64Array(m);
    v[j] = R[j][j] - alpha;
    for (let i = j + 1; i < m; i++) v[i] = R[i][j];
    let vv = 0;
    for (let i = j; i < m; i++) vv += v[i] * v[i];
    if (vv === 0) continue;
    for (let c = j; c < k; c++) {
      let d = 0;
      for (let i = j; i < m; i++) d += v[i] * R[i][c];
      const f = (2 * d) / vv;
      for (let i = j; i < m; i++) R[i][c] -= f * v[i];
    }
    let d = 0;
    for (let i = j; i < m; i++) d += v[i] * y[i];
    const f = (2 * d) / vv;
    for (let i = j; i < m; i++) y[i] -= f * v[i];
  }
  const x = new Array(k).fill(0);
  for (let j = Math.min(k, m) - 1; j >= 0; j--) {
    let s = y[j];
    for (let c = j + 1; c < k; c++) s -= R[j][c] * x[c];
    x[j] = s / R[j][j];
  }
  return x;
}

const sumSq = (r) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i] * r[i];
  return s;
};

function jacobian(residual, p, r0, n) {
  const k = p.length;
  const J = Array.from({ length: n }, () => new Array(k));
  const rp = new Float64Array(n);
  const rm = new Float64Array(n);
  for (let j = 0; j < k; j++) {
    const h = 1e-6 * Math.max(1, Math.abs(p[j]));
    const q = [...p];
    q[j] = p[j] + h;
    residual(q, rp);
    q[j] = p[j] - h;
    residual(q, rm);
    for (let i = 0; i < n; i++) J[i][j] = (rp[i] - rm[i]) / (2 * h);
  }
  return J;
}

// Is the model affine in its parameters? Compare residuals at random points with
// the straight-line prediction from a Jacobian.
function isLinear(residual, k, n) {
  const p0 = new Array(k).fill(0);
  const r0 = new Float64Array(n);
  residual(p0, r0);
  if (!r0.every(Number.isFinite)) return false;
  const J = jacobian(residual, p0, r0, n);
  const r = new Float64Array(n);
  for (const trial of [[0.7, -1.3, 2.1, -0.4, 1.7, -2.6], [-3.1, 2.4, -0.6, 1.9, -1.1, 0.8]]) {
    const p = Array.from({ length: k }, (_, j) => trial[j % trial.length] * (1 + j));
    residual(p, r);
    for (let i = 0; i < n; i++) {
      let pred = r0[i];
      for (let j = 0; j < k; j++) pred += J[i][j] * p[j];
      if (!(Math.abs(pred - r[i]) <= 1e-6 * (1 + Math.abs(r[i])))) return false;
    }
  }
  return true;
}

function levenberg(residual, p, n, maxIter = 200) {
  const k = p.length;
  let r = new Float64Array(n);
  residual(p, r);
  let cost = sumSq(r);
  if (!Number.isFinite(cost)) return { p, cost: Infinity };
  let lambda = 1e-3;
  const trial = new Float64Array(n);
  for (let it = 0; it < maxIter; it++) {
    const J = jacobian(residual, p, r, n);
    if (!J.every((row) => row.every(Number.isFinite))) break;
    // diagonal scaling (Marquardt): λ·diag(JᵀJ)
    const d = new Array(k).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) d[j] += J[i][j] * J[i][j];
    let improved = false;
    for (let tries = 0; tries < 12; tries++) {
      const A = J.map((row) => [...row]);
      const b = Array.from(r, (v) => -v);
      for (let j = 0; j < k; j++) {
        const row = new Array(k).fill(0);
        row[j] = Math.sqrt(lambda * (d[j] || 1));
        A.push(row);
        b.push(0);
      }
      const step = lstsq(A, b);
      if (!step) {
        lambda *= 4;
        continue;
      }
      const q = p.map((v, j) => v + step[j]);
      residual(q, trial);
      const c = sumSq(trial);
      if (Number.isFinite(c) && c < cost) {
        const rel = (cost - c) / (cost || 1);
        p = q;
        r = Float64Array.from(trial);
        cost = c;
        lambda = Math.max(lambda / 3, 1e-12);
        improved = true;
        if (rel < 1e-13 || cost < 1e-28) return { p, cost };
        break;
      }
      lambda *= 4;
    }
    if (!improved) break;
  }
  return { p, cost };
}

const STARTS = [1, 0.5, -1, 0.1, 2, -0.5];

// -> { params, cost, linear } or throws
export function fit(residual, k, n) {
  if (n === 0) throw new Error("The table has no complete rows to fit");
  if (k === 0) {
    const r = new Float64Array(n);
    residual([], r);
    return { params: [], cost: sumSq(r), linear: true };
  }
  if (n < k) throw new Error(`${k} parameters need at least ${k} data points (there ${n === 1 ? "is" : "are"} ${n})`);
  if (isLinear(residual, k, n)) {
    const p0 = new Array(k).fill(0);
    const r0 = new Float64Array(n);
    residual(p0, r0);
    // affine in p: column j of the Jacobian is exactly r(e_j) − r(0)
    const J = Array.from({ length: n }, () => new Array(k));
    const rj = new Float64Array(n);
    for (let j = 0; j < k; j++) {
      const e = new Array(k).fill(0);
      e[j] = 1;
      residual(e, rj);
      for (let i = 0; i < n; i++) J[i][j] = rj[i] - r0[i];
    }
    const params = lstsq(J, Array.from(r0, (v) => -v));
    if (!params) throw new Error("This data fits many values of the parameters equally well: use more distinct points or fewer parameters");
    const r = new Float64Array(n);
    residual(params, r);
    return { params, cost: sumSq(r), linear: true };
  }
  let best = null;
  for (const s of STARTS) {
    const out = levenberg(residual, new Array(k).fill(s), n);
    if (Number.isFinite(out.cost) && (!best || out.cost < best.cost)) best = out;
    if (best && best.cost < 1e-20) break;
  }
  if (!best || !best.p.every(Number.isFinite)) throw new Error("Could not fit this model to the data");
  return { params: best.p, cost: best.cost, linear: false };
}

// R² = 1 − SS_res / SS_tot, measured on the left-hand side values.
export function rSquared(observed, cost) {
  const n = observed.length;
  if (n < 2) return NaN;
  const mean = observed.reduce((a, b) => a + b, 0) / n;
  let tot = 0;
  for (const v of observed) tot += (v - mean) * (v - mean);
  return tot > 0 ? 1 - cost / tot : NaN;
}
