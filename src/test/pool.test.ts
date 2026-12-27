import { describe, expect, it } from "vitest";

import { TX_FEE, createWallet, importWallet, meetsDifficulty, mineShares } from "@/lib/chain";
import { POOL_FEE_PCT, POOL_OPERATIONS_FEE_PCT, POOL_OWNER_FEE_PCT, POOL_OWNER_ADDRESS, POOL_PAYOUT_MIN, accrueOwnerFee, computePayouts, settleOwed, nonceBase, pickSlice, poolShareBits, shareTerms } from "@/lib/pool";

describe("mining pool", () => {
  it("keeps the total fee at 2 percent: 1 percent operations and 1 percent to David", () => {
    expect(POOL_FEE_PCT).toBe(2);
    expect(POOL_OPERATIONS_FEE_PCT).toBe(1);
    expect(POOL_OWNER_FEE_PCT).toBe(1);
    expect(POOL_OPERATIONS_FEE_PCT + POOL_OWNER_FEE_PCT).toBe(POOL_FEE_PCT);
    expect(POOL_OWNER_ADDRESS).toBe("BRKd4f9d99824ca7042085796f8173b78ac");
    expect(computePayouts(998, { miner: 1 }, POOL_FEE_PCT)).toEqual({ payouts: [{ address: "miner", shares: 1, amount: 978 }], kept: 20 });
  });

  it("carries the exact 1 percent and pays the owner in full without deducting the transfer fee", () => {
    expect(accrueOwnerFee(0, 998)).toEqual({ owedUnits: 998, due: 0 });
    expect(accrueOwnerFee(9_980, 998)).toEqual({ owedUnits: 78, due: 109 });
    expect(accrueOwnerFee(78, 998)).toEqual({ owedUnits: 1_076, due: 0 });
    expect(accrueOwnerFee(99, 1)).toEqual({ owedUnits: 100, due: 0 });
    expect(() => accrueOwnerFee(-1, 998)).toThrow();
  });

  it("splits the reward by shares after the pool fee", () => {
    const { payouts, kept } = computePayouts(50, { a: 3, b: 1 }, 2);
    expect(payouts).toEqual([
      { address: "a", shares: 3, amount: 36 },
      { address: "b", shares: 1, amount: 12 },
    ]);
    expect(kept).toBe(2);
  });

  it("never pays out more than the reward", () => {
    const { payouts, kept } = computePayouts(50, { a: 1, b: 1, c: 1 }, 0);
    expect(payouts.reduce((sum, p) => sum + p.amount, 0) + kept).toBe(50);
    expect(kept).toBeGreaterThanOrEqual(0);
  });

  it("keeps the whole reward when nobody found a share", () => {
    expect(computePayouts(50, {}, 2)).toEqual({ payouts: [], kept: 50 });
  });

  it("pays a miner once 100 BRK are owed, minus the 1 BRK transfer fee", () => {
    expect(POOL_PAYOUT_MIN).toBe(100);
    const first = settleOwed({}, [
      { address: "a", shares: 9, amount: 880 },
      { address: "b", shares: 1, amount: 60 },
    ], TX_FEE, 100);
    expect(first.due).toEqual([{ address: "a", shares: 9, amount: 879 }]);
    expect(first.owed).toEqual({ b: { address: "b", shares: 1, amount: 60 } });
    const second = settleOwed(first.owed, [{ address: "b", shares: 1, amount: 40 }], TX_FEE, 100);
    expect(second.due).toEqual([{ address: "b", shares: 2, amount: 99 }]);
    expect(second.owed).toEqual({});
  });

  it("counts a share that is n bits harder as 2^n easy shares", () => {
    const base = poolShareBits(30);
    expect(shareTerms(nonceBase(pickSlice(0, 0.5)) + 1_234_567_890, 30)).toEqual({ bits: base, weight: 1 });
    expect(shareTerms(nonceBase(pickSlice(3, 0.5)) + 1_234_567_890, 30)).toEqual({ bits: base + 3, weight: 8 });
    expect(shareTerms(nonceBase(pickSlice(6, 0.999)) + 9_999_999_999, 30)).toEqual({ bits: 30, weight: 64 });
  });

  it("never asks for a share harder than a block, and counts plain nonces once", () => {
    expect(shareTerms(nonceBase(pickSlice(99, 0)) + 1_000_000_000, 30).bits).toBe(30);
    expect(shareTerms(1_234_567_890, 30)).toEqual({ bits: poolShareBits(30), weight: 1 });
    expect(shareTerms(nonceBase(pickSlice(6, 0.2)), 3)).toEqual({ bits: 3, weight: 4 });
  });

  it("counts easier shares on the way to a full block", () => {
    const r = mineShares("test|", 0, 5_000_000, 4, 12);
    expect(r.found).not.toBeNull();
    expect(meetsDifficulty(r.found!.hash, 12)).toBe(true);
    expect(r.shares).toBeGreaterThanOrEqual(1);
    expect(r.tried).toBe(r.found!.nonce + 1);
  });
});

describe("wallet import", () => {
  it("rebuilds the same address from the secret key", () => {
    const wallet = createWallet("A");
    expect(importWallet("B", ` ${wallet.secretKey.toUpperCase()} `)?.address).toBe(wallet.address);
  });

  it("refuses a key that is not valid", () => {
    expect(importWallet("B", "1234")).toBeNull();
    expect(importWallet("B", "0".repeat(64))).toBeNull();
  });
});

describe("online pool work", () => {
  it("gives each miner its own nonces, and a share six bits easier than a block", async () => {
    const { createGenesis, buildCandidate, hashBlock, headerPrefix, mineChunk } = await import("@/lib/chain");
    const { nonceBase, poolShareBits } = await import("@/lib/pool");
    expect(poolShareBits(18)).toBe(12);
    const header = buildCandidate([createGenesis()], [], "BRK" + "0".repeat(32), Date.now());
    // A miner hashes the pool's text followed by 10 digits; the pool re-hashes the full nonce.
    const hit = mineChunk(headerPrefix(header) + 4242, 1_000_000_000, 200_000, 4);
    expect(hit).not.toBeNull();
    expect(hashBlock(header, nonceBase(4242) + hit!.nonce)).toBe(hit!.hash);
  });
});
