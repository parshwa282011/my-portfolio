import { buildPicker } from "./ui/hud";
import { Game, type Mode } from "./game/game";
import { deleteSave, loadSave, type SaveData } from "./game/save";
import { seedFromString } from "./engine/world/worldgen";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const menu = $("menu");
const picker = $("picker");
const inventory = $("inventory");
const death = $("death");
const journal = $("journal");
const rd = $<HTMLInputElement>("rd");
const rdAuto = $<HTMLInputElement>("rd-auto");

let game: Game | null = null;

const settings = JSON.parse(localStorage.getItem("voxelab:settings") ?? "{}") as { rd?: number; auto?: boolean };
rd.value = String(settings.rd ?? 6);
rdAuto.checked = settings.auto ?? true;
$("rd-val").textContent = rd.value;

function saveSettings() {
  localStorage.setItem("voxelab:settings", JSON.stringify({ rd: Number(rd.value), auto: rdAuto.checked }));
}
rd.oninput = () => {
  $("rd-val").textContent = rd.value;
  saveSettings();
  if (game) {
    game.maxRenderDistance = Number(rd.value);
    game.setRenderDistance(Number(rd.value));
  }
};
rdAuto.onchange = () => {
  saveSettings();
  if (game) game.autoRenderDistance = rdAuto.checked;
};

const overlayOpen = () => !picker.hidden || !inventory.hidden || !journal.hidden || !death.hidden;

function showMenu(paused: boolean) {
  menu.hidden = false;
  $("menu-title").hidden = paused;
  $("menu-pause").hidden = !paused;
  if (game) $("btn-mode").textContent = game.mode === "creative" ? "Switch to survival" : "Switch to creative";
}

function start(seedText: string, mode: Mode, save?: SaveData, bench = false) {
  game?.dispose();
  menu.hidden = true;
  $("bench-result").hidden = true;
  game = new Game(canvas, {
    seed: save ? save.seed : seedFromString(seedText),
    seedText,
    mode,
    save,
    bench,
    renderDistance: Number(rd.value),
    autoRenderDistance: rdAuto.checked,
    onPauseChange: (p) => (p && !overlayOpen() ? showMenu(true) : (menu.hidden = true)),
    onDeath: (cause) => {
      $("death-cause").textContent = `You ${cause}.`;
      death.hidden = false;
    },
    onBenchDone: (result) => {
      game?.dispose();
      game = null;
      $("perf").hidden = true;
      $("bench-result").textContent = result;
      $("bench-result").hidden = false;
      showMenu(false);
    },
  });
  if (!bench) game.setPaused(false);
}

async function refreshContinue() {
  const save = await loadSave();
  const btn = $("btn-continue");
  btn.hidden = !save;
  if (save) {
    btn.textContent = `Continue ${save.mode} world (seed ${save.seedText || save.seed})`;
    btn.onclick = () => start(save.seedText, save.mode, save);
  }
}

async function newWorld(mode: Mode) {
  const text = $<HTMLInputElement>("seed").value.trim() || String(Math.floor(Math.random() * 1e9));
  await deleteSave();
  start(text, mode);
}
$("btn-survival").onclick = () => newWorld("survival");
$("btn-creative").onclick = () => newWorld("creative");
$("btn-bench").onclick = () => start("benchmark", "creative", undefined, true);
$("btn-resume").onclick = () => game?.setPaused(false);
$("btn-mode").onclick = () => {
  if (!game) return;
  game.setMode(game.mode === "creative" ? "survival" : "creative");
  game.setPaused(false);
};
$("btn-quit").onclick = async () => {
  await game?.save();
  game?.dispose();
  game = null;
  await refreshContinue();
  showMenu(false);
};
$("btn-respawn").onclick = () => {
  death.hidden = true;
  game?.respawn();
};

buildPicker((id) => {
  game?.pickMaterial(id);
  closeOverlays();
});
function closeOverlays() {
  picker.hidden = true;
  inventory.hidden = true;
  journal.hidden = true;
  game?.setPaused(false);
}
window.addEventListener("keydown", (e) => {
  if ((!picker.hidden || !inventory.hidden) && (e.code === "Escape" || e.code === "KeyE")) closeOverlays();
  else if (!journal.hidden && (e.code === "Escape" || e.code === "KeyJ")) closeOverlays();
});

const bench = new URLSearchParams(location.search).has("bench");
if (bench) start("benchmark", "creative", undefined, true);
else {
  void refreshContinue();
  showMenu(false);
}

// Browsers refuse to re-lock the pointer straight after Esc, so clicking the view also locks it.
canvas.addEventListener("click", () => {
  if (game && !game.paused && !document.pointerLockElement) game.input.lock();
});

// Development only: expose the game for debugging from the console.
if (import.meta.env.DEV) Object.defineProperty(window, "voxelab", { get: () => game });
