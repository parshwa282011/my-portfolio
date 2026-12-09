import { ELEMENTS, MATERIALS, kelvinToC, type Element, type Material } from "../chem/materials";
import type { JournalEntry } from "../game/journal";
import { CARRY_COMFORT, CARRY_MAX, formatKg, itemName, type Inventory, type Item } from "../game/items";
import { TEX, buildTextureArray } from "../engine/render/textures";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Material swatches drawn from the real side textures, so the UI matches the world.
let texData: Uint8Array | null = null;
const swatchCache = new Map<number, string>();
function swatch(id: number): string {
  let url = swatchCache.get(id);
  if (url) return url;
  texData ??= buildTextureArray();
  const c = document.createElement("canvas");
  c.width = c.height = TEX;
  const ctx = c.getContext("2d")!;
  const img = ctx.createImageData(TEX, TEX);
  const layer = id * 3 + 2;
  for (let y = 0; y < TEX; y++)
    for (let x = 0; x < TEX; x++) {
      const src = (layer * TEX * TEX + (TEX - 1 - y) * TEX + x) * 4;
      const dst = (y * TEX + x) * 4;
      for (let k = 0; k < 3; k++) img.data[dst + k] = texData[src + k];
      img.data[dst + 3] = Math.max(140, texData[src + 3]);
    }
  ctx.putImageData(img, 0, 0);
  url = c.toDataURL();
  swatchCache.set(id, url);
  return url;
}

const TOOL_ICON: Record<string, string> = {
  hammerstone: "●", blade: "◢", handaxe: "◆", stick: "╱", club: "┃", spade: "▭", chunk: "▪",
};

function itemHtml(it: Item | null, showKg: boolean): string {
  if (!it) return "";
  const icon = it.kind === "piece" ? `<span class="ticon">${TOOL_ICON[it.tool.type]}</span>` : "";
  const kg = showKg ? `<span class="kg">${formatKg(it.kg)}</span>` : "";
  return `<span class="sw" style="background-image:url(${swatch(it.id)})">${icon}</span>${kg}`;
}

export class Hud {
  private hotbarEl = $("hotbar");
  private inspector = $("inspector");
  private perf = $("perf");
  private toastEl = $("toast");
  private toastTimer = 0;
  perfVisible = false;

  renderHotbar(slots: (Item | null)[], selected: number, mode: "creative" | "survival") {
    const survival = mode === "survival";
    this.hotbarEl.innerHTML = slots
      .map((it, i) => `<div class="slot${i === selected ? " sel" : ""}" title="${it ? itemName(it) : "empty"}">${itemHtml(it, survival)}<span class="n">${i + 1}</span></div>`)
      .join("");
    const it = slots[selected];
    let label = "Empty hand";
    if (it?.kind === "material") label = `${MATERIALS[it.id].name} · ${MATERIALS[it.id].formula}${survival ? ` · ${formatKg(it.kg)}` : ""}`;
    else if (it?.kind === "piece") label = `${it.tool.name} · ${formatKg(it.kg)} · ${it.tool.dims.map((d) => (d * 6.25).toFixed(0)).join("×")} cm`;
    $("held").textContent = label;
    $("vitals").hidden = !survival;
  }

  setMode(mode: "creative" | "survival", brush: number, simSpeed = 1) {
    const size = brush === 16 ? "whole block (1 m)" : `${brush}-bit cube (${(brush * 6.25).toFixed(brush === 1 ? 2 : 1)} cm)`;
    const speed = mode === "creative" ? ` · time ×${simSpeed} (T)` : "";
    $("mode").textContent = `${mode === "creative" ? "Creative" : "Survival"} · ${size} · [ ] to resize${speed}`;
  }

  /** The air at your head: temperature and the gases that matter for breathing. */
  setAirInfo(T: number, o2: number, co2: number, co: number, h2 = 0, fumes: string[] = []) {
    const el = $("airinfo");
    const ppm = co * 1e6;
    const bad = o2 < 0.16 || ppm > 800 || co2 > 0.05 || T > 333 || fumes.length > 0;
    el.classList.toggle("bad", bad);
    el.innerHTML =
      `<b>${kelvinToC(T)}</b> · O₂ ${(o2 * 100).toFixed(1)} % · CO₂ ${co2 < 0.01 ? (co2 * 1e6).toFixed(0) + " ppm" : (co2 * 100).toFixed(1) + " %"}` +
      (ppm >= 1 ? ` · CO ${ppm.toFixed(0)} ppm` : "") +
      // Hydrogen explodes in air between 4 % and 75 %.
      (h2 > 0.001 ? ` · H₂ ${(h2 * 100).toFixed(1)} %${h2 > 0.04 ? " (explosive)" : ""}` : "") +
      fumes.map((f) => ` · ${f}`).join("");
  }

  discovery(title: string, count: number) {
    this.toast(`New discovery: ${title}. Press J for the journal (${count} found).`, 4000);
  }

  openJournal(entries: JournalEntry[]) {
    const list = $("journal-list");
    list.innerHTML = entries.length
      ? entries
          .slice()
          .reverse()
          .map(
            (e) => `<article class="entry"><h3>${e.title}</h3>${e.equation ? `<div class="eq">${e.equation}</div>` : ""}<p>${e.text}</p></article>`,
          )
          .join("")
      : `<p class="empty">Nothing yet. Light a fire, melt something, heat limestone, leave iron out in the rain… every reaction you see happen near you is written down here, with the real chemistry behind it.</p>`;
    $("journal-count").textContent = `${entries.length} discover${entries.length === 1 ? "y" : "ies"}`;
    $("journal").hidden = false;
  }

  setVitals(health: number, breath: number, showBreath: boolean, kg: number) {
    $("hp").style.width = `${health * 100}%`;
    $("air").style.width = `${breath * 100}%`;
    $("air-row").hidden = !showBreath;
    const load = $("load");
    load.textContent = `Carrying ${formatKg(kg)} / ${CARRY_MAX} kg${kg > CARRY_COMFORT ? " (slowed)" : ""}`;
    load.classList.toggle("heavy", kg > CARRY_COMFORT);
  }

  flashDamage() {
    const f = $("hurt");
    f.classList.remove("on");
    void f.offsetWidth;
    f.classList.add("on");
  }

  showInspector(
    m: Material | null,
    pos?: [number, number, number],
    work?: { tool: string; ok: boolean; reason?: string } | null,
    live: [string, string][] = [],
  ) {
    if (!m) {
      this.inspector.hidden = true;
      return;
    }
    this.inspector.hidden = false;
    const row = (k: string, v: string | number | null | undefined) =>
      v === null || v === undefined ? "" : `<tr><th>${k}</th><td>${v}</td></tr>`;
    const workLine = work
      ? `<div class="work ${work.ok ? "ok" : "no"}">${work.ok ? `✓ ${work.tool} can work this` : `✗ ${work.reason}`}</div>`
      : "";
    this.inspector.innerHTML = `
      <div class="ititle"><span class="sw" style="background-image:url(${swatch(m.id)})"></span>${m.name}</div>
      <div class="formula">${m.formula}</div>
      ${workLine}
      ${live.length ? `<table class="live">${live.map(([k, v]) => row(k, v)).join("")}</table>` : ""}
      <table>
        ${m.element ? row("Element", `${m.element.Z} · ${m.element.symbol} · ${m.element.mass} g/mol · ${m.element.category}`) : ""}
        ${row("Type", m.category)}
        ${row("Density", `${m.density.toLocaleString()} kg/m³ · ${formatKg(m.density / 4096)} per bit`)}
        ${row("Mohs hardness", m.mohs || null)}
        ${row("Melts", m.meltingPoint ? kelvinToC(m.meltingPoint) : null)}
        ${row("Boils", m.boilingPoint ? kelvinToC(m.boilingPoint) : null)}
        ${row("Decomposes", m.decomposesAt ? kelvinToC(m.decomposesAt) : null)}
        ${row("Ignites", m.ignitionPoint ? kelvinToC(m.ignitionPoint) : null)}
        ${row("Heat capacity", `${m.heatCapacity} J/(kg·K)`)}
        ${pos ? row("Block", pos.join(", ")) : ""}
      </table>
      <p>${m.description}</p>`;
  }

  setPerf(lines: string[]) {
    this.perf.hidden = !this.perfVisible;
    if (this.perfVisible) this.perf.textContent = lines.join("\n");
  }

  toast(msg: string, ms = 2200) {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add("show");
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove("show"), ms);
  }

  /** Survival inventory: click any slot to swap it into the selected hotbar slot. */
  openInventory(inv: Inventory, selected: number, onSwap: (i: number) => void) {
    const panel = $("inventory");
    const render = () => {
      const grid = $("inv-grid");
      grid.innerHTML = "";
      inv.slots.forEach((it, i) => {
        const b = document.createElement("button");
        b.className = "islot" + (i < 9 ? " hot" : "") + (i === selected ? " sel" : "");
        b.innerHTML = itemHtml(it, true);
        b.title = it ? describe(it) : "empty";
        b.onclick = () => {
          onSwap(i);
          render();
        };
        grid.appendChild(b);
      });
      $("inv-load").textContent = `Carrying ${formatKg(inv.totalKg)} of ${CARRY_MAX} kg. Above ${CARRY_COMFORT} kg you walk slower.`;
    };
    render();
    panel.hidden = false;
  }
}

function describe(it: Item): string {
  if (it.kind === "material") return `${MATERIALS[it.id].name}: ${formatKg(it.kg)}`;
  const t = it.tool;
  return `${t.name}: ${formatKg(it.kg)}, ${t.dims.map((d) => (d * 6.25).toFixed(0)).join("×")} cm, Mohs ${t.hardness}`;
}

/** The material picker (creative E): every material, grouped by category. */
export function buildPicker(onPick: (id: number) => void) {
  const grid = $("picker-grid");
  grid.innerHTML = "";
  grid.appendChild(periodicTable(onPick));
  const cats = new Map<string, Material[]>();
  for (const m of MATERIALS) {
    // Elements are picked from the periodic table above.
    if (m.id === 0 || m.category === "element") continue;
    if (!cats.has(m.category)) cats.set(m.category, []);
    cats.get(m.category)!.push(m);
  }
  for (const [cat, list] of cats) {
    const h = document.createElement("h3");
    h.textContent = cat;
    grid.appendChild(h);
    const row = document.createElement("div");
    row.className = "pick-row";
    for (const m of list) {
      const b = document.createElement("button");
      b.className = "pick";
      b.innerHTML = `<span class="sw" style="background-image:url(${swatch(m.id)})"></span><span>${m.name}<small>${m.formula}</small></span>`;
      b.onclick = () => onPick(m.id);
      row.appendChild(b);
    }
    grid.appendChild(row);
  }
}

/** Row and column (1-based) of an element in the standard 18-column table, with the f-block in rows 9–10. */
function tablePos(Z: number): [number, number] {
  if (Z === 1) return [1, 1];
  if (Z === 2) return [1, 18];
  const block = (start: number, row: number) => {
    const i = Z - start;
    return i < 2 ? [row, i + 1] : [row, i + 11];
  };
  if (Z <= 10) return block(3, 2) as [number, number];
  if (Z <= 18) return block(11, 3) as [number, number];
  if (Z <= 36) return [4, Z - 18];
  if (Z <= 54) return [5, Z - 36];
  if (Z <= 56) return [6, Z - 54];
  if (Z <= 71) return [9, Z - 57 + 3];
  if (Z <= 86) return [6, Z - 72 + 4];
  if (Z <= 88) return [7, Z - 86];
  if (Z <= 103) return [10, Z - 89 + 3];
  return [7, Z - 104 + 4];
}

const CAT_CLASS = (e: Element) => e.category.replace(/[^a-z]+/g, "-");

function elementMaterial(e: Element): Material | undefined {
  return MATERIALS.find((m) => m.element?.symbol === e.symbol && !m.key.startsWith("molten_") && !m.key.startsWith("frozen_"));
}

/** The periodic table: click an element that exists in bulk to put a block of it in your hand. */
function periodicTable(onPick: (id: number) => void): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "ptable";
  const h = document.createElement("h3");
  h.textContent = "Elements";
  const t = document.createElement("div");
  t.className = "ptable-grid";
  for (const e of ELEMENTS) {
    const [r, c] = tablePos(e.Z);
    const m = elementMaterial(e);
    const b = document.createElement("button");
    b.className = `el ${CAT_CLASS(e)}${m ? "" : " none"}`;
    b.style.gridRow = String(r);
    b.style.gridColumn = String(c);
    b.innerHTML = `<small>${e.Z}</small><b>${e.symbol}</b>`;
    const props = [
      e.meltingPoint ? `melts ${kelvinToC(e.meltingPoint)}` : "",
      e.boilingPoint ? `boils ${kelvinToC(e.boilingPoint)}` : "",
      e.density ? `${e.density.toLocaleString()} kg/m³` : "",
    ].filter(Boolean).join(", ");
    b.title = `${e.name} (${e.symbol}), ${e.mass} g/mol · ${e.category}${props ? `\n${props}` : ""}${m ? "" : `\n${e.why ?? ""}`}`;
    if (m) b.onclick = () => onPick(m.id);
    else b.disabled = true;
    t.appendChild(b);
  }
  // Markers for where the lanthanides and actinides belong.
  for (const [r, label] of [[6, "57–71"], [7, "89–103"]] as const) {
    const d = document.createElement("div");
    d.className = "el gap";
    d.style.gridRow = String(r);
    d.style.gridColumn = "3";
    d.textContent = label;
    t.appendChild(d);
  }
  wrap.append(h, t);
  return wrap;
}
