import { del, get, set } from "idb-keyval";
import type { Edit } from "../engine/world/world";
import type { Item } from "./items";

export interface SaveData {
  version: 1 | 2;
  seed: number;
  seedText: string;
  player: { x: number; y: number; z: number; yaw: number; pitch: number; flying: boolean };
  time: number;
  mode: "creative" | "survival";
  /** Version 1 only: hotbar material IDs. */
  hotbar?: number[];
  inventory?: (Item | null)[];
  health?: number;
  brush?: number;
  /** Bit grids (Uint16Array) are stored as-is; IndexedDB handles typed arrays natively. */
  edits: [string, [number, Edit][]][];
  savedAt: number;
}

const KEY = "voxelab:save:v1";

export const loadSave = () => get<SaveData>(KEY).catch(() => undefined);
export const writeSave = (s: SaveData) => set(KEY, s);
export const deleteSave = () => del(KEY);
