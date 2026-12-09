/** Chunk edge length in voxels; one voxel is 1 m. */
export const CS = 32;
export const CS2 = CS * CS;
export const CS3 = CS * CS * CS;
/** Number of chunks stacked vertically. The world spans y = 0 to WORLD_H - 1. */
export const CHUNKS_Y = 6;
export const WORLD_H = CS * CHUNKS_Y;
export const SEA_LEVEL = 64;

/** Voxel index inside a chunk: x fastest, then z, then y. */
export const vidx = (x: number, y: number, z: number) => x + (z << 5) + (y << 10);

/** Padded mesher input: 34³ with a 1-voxel border taken from neighbouring chunks. */
export const P = CS + 2;
export const pidx = (x: number, y: number, z: number) => x + 1 + P * (z + 1) + P * P * (y + 1);

export const chunkKey = (cx: number, cy: number, cz: number) => `${cx},${cy},${cz}`;

/** Each block can be split into BITS³ "bits" of 1/16 m = 6.25 cm once it is broken or carved. */
export const BITS = 16;
export const BITS3 = BITS * BITS * BITS;
/** Bit index inside a block: x fastest, then z, then y. */
export const bidx = (x: number, y: number, z: number) => x + (z << 4) + (y << 8);
/** Marker the mesher uses for "this block is split into bits". It is never stored in chunk data. */
export const DETAIL = 0xffff;
/** Volume of one bit in m³. */
export const BIT_VOLUME = 1 / BITS3;
