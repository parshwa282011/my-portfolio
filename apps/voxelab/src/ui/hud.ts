import { MATERIALS, kelvinToC, type Material } from "../chem/materials";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Hud {
  private hotbarEl = $("hotbar");
  private inspector = $("inspector");
  private perf = $("perf");
  private toastEl = $("toast");
  private toastTimer = 0;
  perfVisible = false;

  renderHotbar(slots: number[], selected: number) {
    this.hotbarEl.innerHTML = "";
    slots.forEach((id, i) => {
      const m = MATERIALS[id];
      const el = document.createElement("div");
      el.className = "slot" + (i === selected ? " sel" : "");
      el.title = m.name;
      el.innerHTML = `<span class="sw" style="background:${m.color}"></span><span class="n">${i + 1}</span>`;
      this.hotbarEl.appendChild(el);
    });
    const m = MATERIALS[slots[selected]];
    $("held").textContent = `${m.name} · ${m.formula}`;
  }

  showInspector(m: Material | null, pos?: [number, number, number]) {
    if (!m) {
      this.inspector.hidden = true;
      return;
    }
    this.inspector.hidden = false;
    const row = (k: string, v: string | number | null | undefined) =>
      v === null || v === undefined ? "" : `<tr><th>${k}</th><td>${v}</td></tr>`;
    this.inspector.innerHTML = `
      <div class="ititle"><span class="sw" style="background:${m.color}"></span>${m.name}</div>
      <div class="formula">${m.formula}</div>
      <table>
        ${row("Type", m.category)}
        ${row("State", m.state)}
        ${row("Density", `${m.density.toLocaleString()} kg/m³`)}
        ${row("Mohs hardness", m.mohs || null)}
        ${row("Melts", m.meltingPoint ? kelvinToC(m.meltingPoint) : null)}
        ${row("Boils", m.boilingPoint ? kelvinToC(m.boilingPoint) : null)}
        ${row("Decomposes", m.decomposesAt ? kelvinToC(m.decomposesAt) : null)}
        ${row("Ignites", m.ignitionPoint ? kelvinToC(m.ignitionPoint) : null)}
        ${row("Heat capacity", `${m.heatCapacity} J/(kg·K)`)}
        ${row("Conductivity", `${m.thermalConductivity} W/(m·K)`)}
        ${pos ? row("Position", pos.join(", ")) : ""}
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
}

/** The material picker (E): a grid of every material, grouped by category. */
export function buildPicker(onPick: (id: number) => void) {
  const grid = $("picker-grid");
  grid.innerHTML = "";
  const cats = new Map<string, Material[]>();
  for (const m of MATERIALS) {
    if (m.id === 0) continue;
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
      b.innerHTML = `<span class="sw" style="background:${m.color}"></span><span>${m.name}<small>${m.formula}</small></span>`;
      b.onclick = () => onPick(m.id);
      row.appendChild(b);
    }
    grid.appendChild(row);
  }
}
