import { buildPicker } from "./ui/hud";
import { Game } from "./game/game";
import { deleteSave, loadSave, type SaveData } from "./game/save";
import { seedFromString } from "./engine/world/worldgen";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const menu = $("menu");
const picker = $("picker");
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

function showMenu(paused: boolean) {
  menu.hidden = false;
  $("menu-title").hidden = paused;
  $("menu-pause").hidden = !paused;
}

function start(seedText: string, save?: SaveData, bench = false) {
  game?.dispose();
  menu.hidden = true;
  $("bench-result").hidden = true;
  game = new Game(canvas, {
    seed: save ? save.seed : seedFromString(seedText),
    seedText,
    save,
    bench,
    renderDistance: Number(rd.value),
    autoRenderDistance: rdAuto.checked,
    onPauseChange: (p) => (p && picker.hidden ? showMenu(true) : (menu.hidden = true)),
    onBenchDone: (result) => {
      game?.dispose();
      game = null;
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
    btn.textContent = `Continue (seed ${save.seedText || save.seed})`;
    btn.onclick = () => start(save.seedText, save);
  }
}

$("btn-new").onclick = async () => {
  const text = $<HTMLInputElement>("seed").value.trim() || String(Math.floor(Math.random() * 1e9));
  await deleteSave();
  start(text);
};
$("btn-bench").onclick = () => start("benchmark", undefined, true);
$("btn-resume").onclick = () => game?.setPaused(false);
$("btn-quit").onclick = async () => {
  await game?.save();
  game?.dispose();
  game = null;
  await refreshContinue();
  showMenu(false);
};

buildPicker((id) => {
  game?.pickMaterial(id);
  closePicker();
});
function closePicker() {
  picker.hidden = true;
  game?.setPaused(false);
}
window.addEventListener("keydown", (e) => {
  if (!picker.hidden && (e.code === "Escape" || e.code === "KeyE")) closePicker();
});

if (new URLSearchParams(location.search).has("bench")) start("benchmark", undefined, true);
else void refreshContinue();
showMenu(false);
if (new URLSearchParams(location.search).has("bench")) menu.hidden = true;

// Browsers refuse to re-lock the pointer straight after Esc, so clicking the view also locks it.
canvas.addEventListener("click", () => {
  if (game && !game.paused && !document.pointerLockElement) game.input.lock();
});
