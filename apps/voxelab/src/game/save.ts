import { del, get, set } from "idb-keyval";

export interface SaveData {
  version: 1;
  seed: number;
  seedText: string;
  player: { x: number; y: number; z: number; yaw: number; pitch: number; flying: boolean };
  time: number;
  mode: "creative" | "survival";
  hotbar: number[];
  edits: [string, [number, number][]][];
  savedAt: number;
}

const KEY = "voxelab:save:v1";

export const loadSave = () => get<SaveData>(KEY).catch(() => undefined);
export const writeSave = (s: SaveData) => set(KEY, s);
export const deleteSave = () => del(KEY);
