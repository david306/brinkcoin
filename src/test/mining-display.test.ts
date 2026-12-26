import { describe, expect, it } from "vitest";

import { estimateBlockEffort, estimateBrkProfit, estimateMinerDay, INDICATIVE_BRK_USDT, stepPower } from "@/lib/mining-display";

describe("MH/s profitability", () => {
  const input = { cards: 2, megahashesPerCard: 5, networkHashrate: 10e6, blockReward: 998,
    coinPrice: 0.0001, wattsPerCard: 300, kwhPrice: 0.25, poolFeePct: 2, pricePerCard: 800 };
  it("converts per-card MH/s to fleet speed and values BRK at 0.0001 USDT after 2% fees", () => {
    const result = estimateBrkProfit(input);
    expect(result?.share).toBe(0.5);
    expect(result?.coinsPerDay).toBeCloseTo(720 * 998 * 0.98);
    expect(result?.revenuePerDay).toBeCloseTo(720 * 998 * 0.98 * 0.0001);
    expect(result?.electricityPerDay).toBeCloseTo(3.6);
    expect(result?.profitPerDay).toBeCloseTo(66.81888);
  });
  it("updates only monetary revenue when the hypothetical coin price changes", () => {
    const base = estimateBrkProfit(input);
    const doubled = estimateBrkProfit({ ...input, coinPrice: 0.0002 });
    expect(doubled?.coinsPerDay).toBe(base?.coinsPerDay);
    expect(doubled?.revenuePerDay).toBeCloseTo(2 * (base?.revenuePerDay ?? 0));
  });
  it("does not invent earnings without measured network speed", () => {
    expect(estimateBrkProfit({ ...input, networkHashrate: 0 })).toBeNull();
  });
  it("gives an off fleet no coins and no payback", () => {
    expect(estimateBrkProfit({ ...input, cards: 0 })?.coinsPerDay).toBe(0);
    expect(estimateBrkProfit({ ...input, cards: 0 })?.paybackDays).toBeNull();
  });
});

describe("block display", () => {
  it("shows the owner's requested indicative price of 0.0001 USDT per BRK", () => {
    expect(INDICATIVE_BRK_USDT).toBe(0.0001);
  });

  it("reaches 100% after the expected work, without capping overdue effort", () => {
    expect(estimateBlockEffort(60_000, 1024 / 60, 10)).toBeCloseTo(100);
    expect(estimateBlockEffort(120_000, 1024 / 60, 10)).toBeCloseTo(200);
    expect(estimateBlockEffort(0, 1024 / 60, 10)).toBe(0);
  });

  it("uses difficulty and hashrate rather than treating 60 seconds as 100%", () => {
    expect(estimateBlockEffort(60_000, 1024 / 60, 11)).toBeCloseTo(50);
  });

  it("does not invent effort when speed or inputs are unavailable", () => {
    expect(estimateBlockEffort(60_000, 0, 10)).toBeNull();
    expect(estimateBlockEffort(-1, 1, 10)).toBeNull();
    expect(estimateBlockEffort(60_000, Infinity, 10)).toBeNull();
    expect(estimateBlockEffort(60_000, 1, -1)).toBeNull();
  });
});

describe("miner screen", () => {
  it("estimates a day from the miner's part of the measured network, after the pool fee", () => {
    // 1440 blocks a day of 998 BRK; a quarter of the network; 2% fee.
    expect(estimateMinerDay({ hashrate: 25e6, networkHashrate: 100e6, blockReward: 998, poolFeePct: 2 })).toBeCloseTo(1440 * 998 * 0.25 * 0.98);
    expect(estimateMinerDay({ hashrate: 25e6, networkHashrate: 100e6, blockReward: 998, poolFeePct: 0 })).toBeCloseTo(1440 * 998 * 0.25);
  });
  it("never estimates more than every block, and nothing without speed or network figures", () => {
    expect(estimateMinerDay({ hashrate: 200e6, networkHashrate: 100e6, blockReward: 998, poolFeePct: 0 })).toBeCloseTo(1440 * 998);
    expect(estimateMinerDay({ hashrate: 0, networkHashrate: 100e6, blockReward: 998, poolFeePct: 0 })).toBeNull();
    expect(estimateMinerDay({ hashrate: 5e6, networkHashrate: 100e6, blockReward: 0, poolFeePct: 0 })).toBeNull();
    expect(estimateMinerDay({ hashrate: 5e6, networkHashrate: Number.NaN, blockReward: 998, poolFeePct: 0 })).toBeNull();
  });
  it("moves the card's power by 10 and keeps it between 10 and 100", () => {
    expect(stepPower(100, -1)).toBe(90);
    expect(stepPower(100, 1)).toBe(100);
    expect(stepPower(10, -1)).toBe(10);
    expect(stepPower(60, 1)).toBe(70);
    expect(stepPower(Number.NaN, -1)).toBe(90);
  });
});
