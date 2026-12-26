// Prepares a mining job for the graphics card, and mirrors in plain code what the shader computes.
// The card tries nonces written with exactly 10 digits, so the hashed text keeps a fixed length.
import { brinkMix } from "./brinkhash";

export const GPU_NONCE_MIN = 1_000_000_000;
export const GPU_NONCE_MAX = 4_294_967_295;

export const SHA_K: readonly number[] = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export const SHA_IV: readonly number[] = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

export type GpuJob = {
  /** SHA-256 state after the whole 64-byte blocks of the prefix */
  midstate: Uint32Array;
  /** the last one or two blocks, with zeros where the 10 nonce digits go */
  tail: Uint32Array;
  /** byte position of the first nonce digit inside the tail */
  digitOffset: number;
  blocks: 1 | 2;
};

const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

/** One SHA-256 round over the 16 words starting at `offset`. */
function compress(state: Uint32Array, block: Uint32Array, offset: number) {
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) w[i] = block[offset + i]!;
  for (let i = 16; i < 64; i++) {
    const a = w[i - 15]!;
    const b = w[i - 2]!;
    const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
    const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
    w[i] = w[i - 16]! + s0 + w[i - 7]! + s1;
  }
  let a: number = state[0]!;
  let b: number = state[1]!;
  let c: number = state[2]!;
  let d: number = state[3]!;
  let e: number = state[4]!;
  let f: number = state[5]!;
  let g: number = state[6]!;
  let h: number = state[7]!;
  for (let i = 0; i < 64; i++) {
    const s1: number = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch: number = (e & f) ^ (~e & g);
    const t1: number = (h + (s1 >>> 0) + (ch >>> 0) + SHA_K[i]! + w[i]!) >>> 0;
    const s0: number = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj: number = (a & b) ^ (a & c) ^ (b & c);
    const t2: number = ((s0 >>> 0) + (maj >>> 0)) >>> 0;
    h = g; g = f; f = e;
    e = (d + t1) >>> 0;
    d = c; c = b; b = a;
    a = (t1 + t2) >>> 0;
  }
  const add = [a, b, c, d, e, f, g, h];
  for (let i = 0; i < 8; i++) state[i] = state[i]! + add[i]!;
}

/** What SHA-256 appends after a message of exactly 64 bytes. */
const FINAL_PADDING = Uint32Array.from([0x80000000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 512]);

/**
 * The pause after a batch that makes the card work `power` percent of the time.
 * Power is held between 10 and 100; anything unreadable means full power.
 */
export function gpuRestMs(workedMs: number, power: number): number {
  const p = Number.isFinite(power) ? Math.min(100, Math.max(10, power)) : 100;
  return Math.round((Math.max(0, workedMs) * (100 - p)) / p);
}

export function prepareGpuJob(prefix: string): GpuJob {
  const bytes = new TextEncoder().encode(prefix);
  const full = Math.floor(bytes.length / 64);
  const midstate = Uint32Array.from(SHA_IV);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const words = new Uint32Array(16);
  for (let block = 0; block < full; block++) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(block * 64 + i * 4);
    compress(midstate, words, 0);
  }
  const rest = bytes.length - full * 64;
  const tailBytes = new Uint8Array(128);
  tailBytes.set(bytes.subarray(full * 64));
  tailBytes[rest + 10] = 0x80;
  const blocks = rest + 10 + 1 + 8 <= 64 ? 1 : 2;
  const tailView = new DataView(tailBytes.buffer);
  tailView.setUint32(blocks * 64 - 4, (bytes.length + 10) * 8);
  const tail = new Uint32Array(32);
  for (let i = 0; i < 32; i++) tail[i] = tailView.getUint32(i * 4);
  return { midstate, tail, digitOffset: rest, blocks };
}

/** The digest the shader computes for this nonce, as 8 words. */
export function gpuJobDigest(job: GpuJob, nonce: number): Uint32Array {
  const m = Uint32Array.from(job.tail);
  let n = nonce;
  for (let i = 0; i < 10; i++) {
    const pos = job.digitOffset + 9 - i;
    const digit = 48 + (n % 10);
    n = Math.floor(n / 10);
    m[pos >> 2] = m[pos >> 2]! | (digit << (24 - 8 * (pos & 3)));
  }
  const state = Uint32Array.from(job.midstate);
  compress(state, m, 0);
  if (job.blocks === 2) compress(state, m, 16);
  // BrinkHash: stir the first digest, then SHA-256 of the 64 bytes that come out.
  const mixed = brinkMix(state);
  const out = Uint32Array.from(SHA_IV);
  compress(out, mixed, 0);
  compress(out, FINAL_PADDING, 0);
  return out;
}

export function digestToHex(state: Uint32Array): string {
  return Array.from(state, (word) => word.toString(16).padStart(8, "0")).join("");
}
