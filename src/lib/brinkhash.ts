// BrinkHash: Brinkcoin's own proof of work. Most of its work is a matrix multiplication, the
// operation that AI models run on, so the cards built for AI are the ones that mine it best.
//   1. SHA-256 of the text gives 8 words.
//   2. Two matrices of BRINK_MATRIX x BRINK_MATRIX numbers are drawn from those words and
//      multiplied; each row of the product is folded into one word, which gives 16 words.
//   3. They are stirred for BRINK_ROUNDS rounds: ChaCha-style quarter rounds, then a pass where
//      each word is rotated by an amount read from another word.
//   4. The 16 words from before the stirring are added back, and SHA-256 of the result is the hash.
// Steps 2 and 3 are what machines built for Bitcoin cannot do; graphics cards do them easily.
// The same steps are written for the graphics card in gpu-miner.ts and mirrored in gpu-job.ts.
import { sha256 } from "@noble/hashes/sha2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";

export const BRINK_ROUNDS = 12;
/** Side of the two square matrices multiplied for every hash. */
export const BRINK_MATRIX = 16;

const wordsOf = (bytes: Uint8Array): Uint32Array => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Uint32Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4));
};

/** Eight fixed words, taken from the SHA-256 of the algorithm's name so nobody chose them. */
export const BRINK_CONSTANTS: readonly number[] = Array.from(wordsOf(sha256(utf8ToBytes("BrinkHash v2"))));

const rotl = (x: number, n: number) => ((x << n) | (x >>> ((32 - n) & 31))) >>> 0;

function quarter(v: Uint32Array, a: number, b: number, c: number, d: number) {
  v[a] = v[a]! + v[b]!;
  v[d] = rotl(v[d]! ^ v[a]!, 16);
  v[c] = v[c]! + v[d]!;
  v[b] = rotl(v[b]! ^ v[c]!, 12);
  v[a] = v[a]! + v[b]!;
  v[d] = rotl(v[d]! ^ v[a]!, 8);
  v[c] = v[c]! + v[d]!;
  v[b] = rotl(v[b]! ^ v[c]!, 7);
}

/** One number of a matrix, drawn from a word of the first SHA-256 and its place in the matrix. */
export function brinkEntry(seed: number, place: number): number {
  let x = (seed + Math.imul(place, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/** Step 2: multiplies the two matrices drawn from the digest; one word per row of the product. */
export function brinkMatMul(digest: Uint32Array): Uint32Array {
  const n = BRINK_MATRIX;
  const b = new Uint32Array(n * n);
  for (let k = 0; k < n; k++) {
    for (let j = 0; j < n; j++) b[k * n + j] = brinkEntry(digest[(k ^ j) & 7]!, n * n + k * n + j);
  }
  const rows = new Uint32Array(n);
  const a = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) a[k] = brinkEntry(digest[(i + k) & 7]!, i * n + k);
    let folded = 0;
    for (let j = 0; j < n; j++) {
      let cell = 0;
      for (let k = 0; k < n; k++) cell = (cell + Math.imul(a[k]!, b[k * n + j]!)) >>> 0;
      folded = (folded + rotl(cell, j)) >>> 0;
    }
    rows[i] = folded;
  }
  return rows;
}

/** Steps 2 and 3, and the start of step 4: from the 8 words of the first SHA-256 to the 16 stirred words. */
export function brinkMix(digest: Uint32Array): Uint32Array {
  const v = brinkMatMul(digest);
  for (let i = 0; i < 8; i++) {
    v[i] = v[i]! ^ digest[i]!;
    v[8 + i] = v[8 + i]! ^ digest[i]! ^ BRINK_CONSTANTS[i]!;
  }
  const start = Uint32Array.from(v);
  for (let round = 0; round < BRINK_ROUNDS; round++) {
    quarter(v, 0, 4, 8, 12);
    quarter(v, 1, 5, 9, 13);
    quarter(v, 2, 6, 10, 14);
    quarter(v, 3, 7, 11, 15);
    quarter(v, 0, 5, 10, 15);
    quarter(v, 1, 6, 11, 12);
    quarter(v, 2, 7, 8, 13);
    quarter(v, 3, 4, 9, 14);
    for (let i = 0; i < 16; i++) v[i] = rotl(v[i]!, v[(i + 7) & 15]! & 31) + v[(i + 3) & 15]!;
  }
  for (let i = 0; i < 16; i++) v[i] = v[i]! + start[i]!;
  return v;
}

/** The BrinkHash of some bytes: 32 bytes, like SHA-256. */
export function brinkHash(bytes: Uint8Array): Uint8Array {
  const mixed = brinkMix(wordsOf(sha256(bytes)));
  const out = new Uint8Array(64);
  const view = new DataView(out.buffer);
  mixed.forEach((word, i) => view.setUint32(i * 4, word));
  return sha256(out);
}
