import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";

import { brinkHash } from "@/lib/brinkhash";
import { buildCandidate, createGenesis, createWallet, headerPrefix } from "@/lib/chain";
import { GPU_NONCE_MAX, GPU_NONCE_MIN, digestToHex, gpuJobDigest, prepareGpuJob, gpuRestMs } from "@/lib/gpu-job";

describe("graphics card mining job", () => {
  it("rests the card so it works the chosen share of the time", () => {
    expect(gpuRestMs(100, 100)).toBe(0);
    expect(gpuRestMs(100, 50)).toBe(100);
    expect(gpuRestMs(60, 60)).toBe(40);
    // Never below 10% and never above 100%, and an unreadable setting means full power.
    expect(gpuRestMs(100, 1)).toBe(900);
    expect(gpuRestMs(100, 250)).toBe(0);
    expect(gpuRestMs(100, Number.NaN)).toBe(0);
  });
  it("computes the same hash as the chain rules, whatever the length of the block header", () => {
    for (let length = 1; length <= 200; length++) {
      const prefix = "x".repeat(length - 1) + "|";
      for (const nonce of [GPU_NONCE_MIN, 2_718_281_828, GPU_NONCE_MAX]) {
        const expected = bytesToHex(brinkHash(utf8ToBytes(prefix + nonce)));
        expect(digestToHex(gpuJobDigest(prepareGpuJob(prefix), nonce))).toBe(expected);
      }
    }
  });

  it("matches the hash of a real block candidate", () => {
    const header = buildCandidate([createGenesis()], [], createWallet("M").address, Date.now());
    const prefix = headerPrefix(header);
    const expected = bytesToHex(brinkHash(utf8ToBytes(prefix + 1_234_567_890)));
    expect(digestToHex(gpuJobDigest(prepareGpuJob(prefix), 1_234_567_890))).toBe(expected);
  });
});
