// Domain colouring for complex (and hypercomplex) functions of the plane.
// A quick coarse image is drawn at once (its resolution chosen from a timing
// sample so even ζ(z) stays interactive), then refined in the background in small
// time slices; any change of view, expression or slider cancels the refinement.
import { phaseColor } from "../engine/hyper.js";

const BUDGET_MS = 45; // for the immediate image
const SLICE_MS = 14; // per background slice
const FINE = 1.5; // CSS pixels per sample when refined

function sampleCost(hfn, view) {
  const n = 48;
  const rgb = [0, 0, 0];
  const run = hfn.paint ? (x, y) => hfn.paint(x, y, rgb, view.scale) : hfn;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    const x = view.xmin + ((i * 0.618) % 1) * (view.xmax - view.xmin);
    const y = view.ymin + ((i * 0.382) % 1) * (view.ymax - view.ymin);
    try {
      run(x, y);
    } catch {
      /* the cost is what matters */
    }
  }
  return Math.max(1e-4, (performance.now() - t0) / n);
}

function makeImage(cols, rows) {
  const c = document.createElement("canvas");
  c.width = cols;
  c.height = rows;
  const g = c.getContext("2d");
  return { canvas: c, g, img: g.createImageData(cols, rows) };
}

// fills rows [r0, r1) of an image of `cols` x `rows` samples
function fillRows(hfn, view, cell, im, cols, r0, r1) {
  const d = im.img.data;
  const rgb = [0, 0, 0];
  for (let j = r0; j < r1; j++) {
    const y = view.wy((j + 0.5) * cell);
    for (let i = 0; i < cols; i++) {
      const x = view.wx((i + 0.5) * cell);
      if (hfn.paint) {
        try {
          hfn.paint(x, y, rgb, view.scale);
        } catch {
          rgb[0] = rgb[1] = rgb[2] = 128;
        }
      } else {
        let v;
        try {
          v = hfn(x, y);
        } catch {
          v = [NaN, NaN];
        }
        phaseColor(v, rgb);
      }
      const k = 4 * (j * cols + i);
      d[k] = rgb[0];
      d[k + 1] = rgb[1];
      d[k + 2] = rgb[2];
      d[k + 3] = 255;
    }
  }
}

export class DomainLayers {
  constructor(onRefined) {
    this.onRefined = onRefined;
    this.cache = new Map(); // rowId -> { key, cell, canvas }
    this.jobs = new Map(); // rowId -> { key, cancelled }
    this.cost = new WeakMap(); // hfn -> ms per evaluation
  }

  // Draw one layer into ctx (CSS pixel space). `key` identifies view + expression + sliders.
  draw(ctx, id, hfn, view, key, interacting) {
    let entry = this.cache.get(id);
    if (!entry || entry.key !== key) {
      this._cancel(id);
      let cost = this.cost.get(hfn);
      if (cost === undefined) {
        cost = sampleCost(hfn, view);
        this.cost.set(hfn, cost);
      }
      const budget = interacting ? BUDGET_MS / 2 : BUDGET_MS;
      let cell = Math.sqrt((view.w * view.h * cost) / budget);
      cell = Math.min(16, Math.max(FINE, cell));
      entry = { key, ...this._render(hfn, view, cell) };
      this.cache.set(id, entry);
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(entry.canvas, 0, 0, entry.cols * entry.cell, entry.rows * entry.cell);
    ctx.restore();
    if (entry.cell > FINE * 1.01 && !interacting && !this.jobs.has(id)) this._refine(id, hfn, view, key);
  }

  _render(hfn, view, cell) {
    const cols = Math.ceil(view.w / cell);
    const rows = Math.ceil(view.h / cell);
    const im = makeImage(cols, rows);
    fillRows(hfn, view, cell, im, cols, 0, rows);
    im.g.putImageData(im.img, 0, 0);
    return { canvas: im.canvas, cols, rows, cell };
  }

  _refine(id, hfn, view, key) {
    // freeze the view: the live View object keeps changing while we work
    const { cx, cy, scale: sc, w: W, h: Hh } = view;
    const snap = { scale: sc, wx: (px) => cx + (px - W / 2) / sc, wy: (py) => cy - (py - Hh / 2) / sc };
    const cell = FINE;
    const cols = Math.ceil(W / cell);
    const rows = Math.ceil(Hh / cell);
    const im = makeImage(cols, rows);
    const job = { key, cancelled: false };
    this.jobs.set(id, job);
    let r = 0;
    const step = () => {
      if (job.cancelled) return;
      const t0 = performance.now();
      while (r < rows && performance.now() - t0 < SLICE_MS) {
        fillRows(hfn, snap, cell, im, cols, r, Math.min(rows, r + 4));
        r += 4;
      }
      if (r < rows) {
        setTimeout(step, 0);
        return;
      }
      this.jobs.delete(id);
      im.g.putImageData(im.img, 0, 0);
      const cur = this.cache.get(id);
      if (cur && cur.key === key) {
        this.cache.set(id, { key, canvas: im.canvas, cols, rows, cell });
        this.onRefined();
      }
    };
    setTimeout(step, 30);
  }

  _cancel(id) {
    const j = this.jobs.get(id);
    if (j) j.cancelled = true;
    this.jobs.delete(id);
  }

  prune(ids) {
    for (const id of [...this.cache.keys()]) {
      if (!ids.has(id)) {
        this.cache.delete(id);
        this._cancel(id);
      }
    }
  }
}
