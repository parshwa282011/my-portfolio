import { BITS3 } from "./world/constants";

/** Split blocks packed for transfer: their indices, plus every bit grid concatenated in the same order. */
export interface PackedDetail {
  keys: Uint32Array;
  bits: Uint16Array;
}

export function packDetail(m: Map<number, Uint16Array>): PackedDetail {
  const keys = new Uint32Array(m.size);
  const bits = new Uint16Array(m.size * BITS3);
  let i = 0;
  for (const [k, b] of m) {
    keys[i] = k;
    bits.set(b, i * BITS3);
    i++;
  }
  return { keys, bits };
}

export function unpackDetail(p: PackedDetail): Map<number, Uint16Array> {
  const m = new Map<number, Uint16Array>();
  for (let i = 0; i < p.keys.length; i++) m.set(p.keys[i], p.bits.slice(i * BITS3, (i + 1) * BITS3));
  return m;
}

