// Mining on the graphics card through WebGPU, which works with Nvidia, AMD and Intel cards.
// Every result the card reports is checked again on the processor by the caller.
import { BRINK_CONSTANTS, BRINK_MATRIX, BRINK_ROUNDS } from "./brinkhash";
import { GPU_NONCE_MAX, SHA_IV, SHA_K, prepareGpuJob } from "./gpu-job";

const MAX_HITS = 255;
const GROUP = 256;
/** One call can run this many rows of work groups, so a fast card stays busy between two answers. */
const MAX_ROWS = 64;
const MAX_GROUPS = 65_535;
/** Largest number of nonces one call can cover. */
export const GPU_MAX_BATCH = MAX_GROUPS * GROUP * MAX_ROWS;

const SHADER = /* wgsl */ `
struct Out { count: atomic<u32>, hits: array<u32, ${MAX_HITS}> };
@group(0) @binding(0) var<storage, read> p: array<u32>;
@group(0) @binding(1) var<storage, read_write> result: Out;

const K = array<u32, 64>(${SHA_K.map((k) => `${k}u`).join(",")});

const IV = array<u32, 8>(${SHA_IV.map((k) => `${k}u`).join(",")});
const N = ${BRINK_MATRIX}u;
const BC = array<u32, 8>(${BRINK_CONSTANTS.map((k) => `${k}u`).join(",")});

fn rotr(x: u32, n: u32) -> u32 { return (x >> n) | (x << (32u - n)); }
fn rotl(x: u32, n: u32) -> u32 { return (x << n) | (x >> ((32u - n) & 31u)); }

// One number of a matrix: see brinkEntry in brinkhash.ts.
fn entry(seed: u32, place: u32) -> u32 {
  var x = seed + place * 0x9e3779b9u;
  x ^= x >> 16u; x *= 0x85ebca6bu;
  x ^= x >> 13u; x *= 0xc2b2ae35u;
  x ^= x >> 16u;
  return x;
}

// BrinkHash's stirring step: see brinkhash.ts.
fn quarter(v: ptr<function, array<u32, 16>>, a: u32, b: u32, c: u32, d: u32) {
  (*v)[a] = (*v)[a] + (*v)[b]; (*v)[d] = rotl((*v)[d] ^ (*v)[a], 16u);
  (*v)[c] = (*v)[c] + (*v)[d]; (*v)[b] = rotl((*v)[b] ^ (*v)[c], 12u);
  (*v)[a] = (*v)[a] + (*v)[b]; (*v)[d] = rotl((*v)[d] ^ (*v)[a], 8u);
  (*v)[c] = (*v)[c] + (*v)[d]; (*v)[b] = rotl((*v)[b] ^ (*v)[c], 7u);
}

fn compress(st: ptr<function, array<u32, 8>>, w: ptr<function, array<u32, 64>>) {
  for (var i = 16u; i < 64u; i++) {
    let x = (*w)[i - 15u];
    let y = (*w)[i - 2u];
    let s0 = rotr(x, 7u) ^ rotr(x, 18u) ^ (x >> 3u);
    let s1 = rotr(y, 17u) ^ rotr(y, 19u) ^ (y >> 10u);
    (*w)[i] = (*w)[i - 16u] + s0 + (*w)[i - 7u] + s1;
  }
  var a = (*st)[0]; var b = (*st)[1]; var c = (*st)[2]; var d = (*st)[3];
  var e = (*st)[4]; var f = (*st)[5]; var g = (*st)[6]; var h = (*st)[7];
  for (var i = 0u; i < 64u; i++) {
    let s1 = rotr(e, 6u) ^ rotr(e, 11u) ^ rotr(e, 25u);
    let ch = (e & f) ^ ((~e) & g);
    let t1 = h + s1 + ch + K[i] + (*w)[i];
    let s0 = rotr(a, 2u) ^ rotr(a, 13u) ^ rotr(a, 22u);
    let maj = (a & b) ^ (a & c) ^ (b & c);
    let t2 = s0 + maj;
    h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
  }
  (*st)[0] += a; (*st)[1] += b; (*st)[2] += c; (*st)[3] += d;
  (*st)[4] += e; (*st)[5] += f; (*st)[6] += g; (*st)[7] += h;
}

@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let nonce = p[42] + gid.x + gid.y * p[44];
  var m: array<u32, 32>;
  for (var i = 0u; i < 32u; i++) { m[i] = p[8u + i]; }
  var n = nonce;
  for (var i = 0u; i < 10u; i++) {
    let pos = p[40] + 9u - i;
    let digit = 48u + (n % 10u);
    n = n / 10u;
    m[pos >> 2u] |= digit << (24u - 8u * (pos & 3u));
  }
  var st: array<u32, 8>;
  for (var i = 0u; i < 8u; i++) { st[i] = p[i]; }
  var w: array<u32, 64>;
  for (var i = 0u; i < 16u; i++) { w[i] = m[i]; }
  compress(&st, &w);
  if (p[41] == 2u) {
    for (var i = 0u; i < 16u; i++) { w[i] = m[16u + i]; }
    compress(&st, &w);
  }
  // The matrix multiplication: see brinkMatMul in brinkhash.ts.
  var mb: array<u32, ${BRINK_MATRIX * BRINK_MATRIX}>;
  for (var k = 0u; k < N; k++) {
    for (var j = 0u; j < N; j++) { mb[k * N + j] = entry(st[(k ^ j) & 7u], N * N + k * N + j); }
  }
  var v: array<u32, 16>;
  var ma: array<u32, ${BRINK_MATRIX}>;
  for (var i = 0u; i < N; i++) {
    for (var k = 0u; k < N; k++) { ma[k] = entry(st[(i + k) & 7u], i * N + k); }
    var folded = 0u;
    for (var j = 0u; j < N; j++) {
      var cell = 0u;
      for (var k = 0u; k < N; k++) { cell += ma[k] * mb[k * N + j]; }
      folded += rotl(cell, j);
    }
    v[i] = folded;
  }
  for (var i = 0u; i < 8u; i++) { v[i] ^= st[i]; v[8u + i] ^= st[i] ^ BC[i]; }
  let start = v;
  for (var r = 0u; r < ${BRINK_ROUNDS}u; r++) {
    quarter(&v, 0u, 4u, 8u, 12u); quarter(&v, 1u, 5u, 9u, 13u);
    quarter(&v, 2u, 6u, 10u, 14u); quarter(&v, 3u, 7u, 11u, 15u);
    quarter(&v, 0u, 5u, 10u, 15u); quarter(&v, 1u, 6u, 11u, 12u);
    quarter(&v, 2u, 7u, 8u, 13u); quarter(&v, 3u, 4u, 9u, 14u);
    for (var i = 0u; i < 16u; i++) { v[i] = rotl(v[i], v[(i + 7u) & 15u] & 31u) + v[(i + 3u) & 15u]; }
  }
  for (var i = 0u; i < 8u; i++) { st[i] = IV[i]; }
  for (var i = 0u; i < 16u; i++) { w[i] = v[i] + start[i]; }
  compress(&st, &w);
  for (var i = 0u; i < 16u; i++) { w[i] = 0u; }
  w[0] = 0x80000000u;
  w[15] = 512u;
  compress(&st, &w);
  var zeros = 0u;
  for (var i = 0u; i < 8u; i++) {
    if (st[i] == 0u) { zeros += 32u; } else { zeros += countLeadingZeros(st[i]); break; }
  }
  if (zeros >= p[43]) {
    let slot = atomicAdd(&result.count, 1u);
    if (slot < ${MAX_HITS}u) { result.hits[slot] = nonce; }
  }
}`;

export type GpuMiner = {
  /** what the browser calls the card, for display */
  name: string;
  /** Tries about `count` nonces from `base`; returns the candidates found and how many were tried. */
  search(prefix: string, base: number, count: number, bits: number): Promise<{ hits: number[]; searched: number }>;
  /** Lets go of the card, before it is opened again after a failure. */
  close(): void;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Returns null when the browser gives no access to a graphics card. */
/** "low-power" asks for the integrated or most economical card instead of the fastest one. */
export async function createGpuMiner(
  preference: "high-performance" | "low-power" = "high-performance",
): Promise<GpuMiner | null> {
  const gpu = (globalThis as any).navigator?.gpu;
  if (!gpu) return null;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: preference });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const usage = (globalThis as any).GPUBufferUsage;
    const module = device.createShaderModule({ code: SHADER });
    const pipeline = await device.createComputePipelineAsync({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
    const outSize = (MAX_HITS + 1) * 4;
    const params = device.createBuffer({ size: 45 * 4, usage: usage.STORAGE | usage.COPY_DST });
    const out = device.createBuffer({ size: outSize, usage: usage.STORAGE | usage.COPY_SRC | usage.COPY_DST });
    const read = device.createBuffer({ size: outSize, usage: usage.MAP_READ | usage.COPY_DST });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: params } },
        { binding: 1, resource: { buffer: out } },
      ],
    });
    const zeros = new Uint32Array(MAX_HITS + 1);
    const info = adapter.info ?? {};
    const name = [info.vendor, info.description || info.device || info.architecture]
      .filter(Boolean)
      .join(" ")
      .trim();

    let cachedPrefix = "";
    let cachedJob = prepareGpuJob("");

    return {
      name: name || "graphics card",
      async search(prefix, base, count, bits) {
        if (prefix !== cachedPrefix) {
          cachedJob = prepareGpuJob(prefix);
          cachedPrefix = prefix;
        }
        const total = Math.max(GROUP, Math.min(count, GPU_NONCE_MAX - base));
        const rows = Math.max(1, Math.min(MAX_ROWS, Math.ceil(total / (MAX_GROUPS * GROUP))));
        const groups = Math.max(1, Math.min(MAX_GROUPS, Math.floor(total / (rows * GROUP))));
        const data = new Uint32Array(45);
        data.set(cachedJob.midstate, 0);
        data.set(cachedJob.tail, 8);
        data[40] = cachedJob.digitOffset;
        data[41] = cachedJob.blocks;
        data[42] = base;
        data[43] = bits;
        data[44] = groups * GROUP;
        device.queue.writeBuffer(params, 0, data);
        device.queue.writeBuffer(out, 0, zeros);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(groups, rows);
        pass.end();
        encoder.copyBufferToBuffer(out, 0, read, 0, outSize);
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(1 /* GPUMapMode.READ */);
        const words = new Uint32Array(read.getMappedRange().slice(0));
        read.unmap();
        const found = Math.min(words[0] ?? 0, MAX_HITS);
        return { hits: Array.from(words.subarray(1, 1 + found)), searched: groups * GROUP * rows };
      },
      close() {
        try {
          device.destroy();
        } catch {
          // already gone
        }
      },
    };
  } catch {
    return null;
  }
}
