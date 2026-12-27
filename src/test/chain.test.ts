import { describe, expect, it } from "vitest";
import {
  type Block,
  HALVING_INTERVAL,
  MAX_SUPPLY,
  blockReward,
  issuedSupply,
  buildCandidate,
  checkNewTx,
  createGenesis,
  createWallet,
  getBalance,
  hashBlock,
  headerPrefix,
  mineChunk,
  nextDifficulty,
  signTx,
  validateChain,
  INITIAL_DIFFICULTY,
  AI_ADDRESS,
  FEE_FROM_HEIGHT,
  FEE_TOO_LOW,
  minFee,
  TX_FEE,
  requiredFee,
  blockWork,
  chainWork,
  shouldSwitchBranch,
} from "@/lib/chain";
import { computeProfit } from "@/lib/profit";

function mine(chain: Block[], pending: Parameters<typeof buildCandidate>[1], miner: string, time: number): Block {
  const header = { ...buildCandidate(chain, pending, miner, time), difficulty: nextDifficulty(chain) };
  // low difficulty keeps the test fast while still exercising real proof of work
  const found = mineChunk(headerPrefix(header), 0, 50_000_000, header.difficulty);
  if (!found) throw new Error("no nonce found");
  return { ...header, ...found };
}

describe("blockchain rules", { timeout: 120_000 }, () => {
  it("halves the reward at exactly each annual block boundary", () => {
    expect(HALVING_INTERVAL).toBe(365 * 24 * 60);
    expect(blockReward(0)).toBe(0);
    expect(blockReward(1)).toBe(998);
    expect(blockReward(HALVING_INTERVAL - 1)).toBe(998);
    expect(blockReward(HALVING_INTERVAL)).toBe(499);
    expect(blockReward(HALVING_INTERVAL + 1)).toBe(499);
    expect(blockReward(2 * HALVING_INTERVAL - 1)).toBe(499);
    expect(blockReward(2 * HALVING_INTERVAL)).toBe(249);
    expect(blockReward(3 * HALVING_INTERVAL)).toBe(124);
  });

  it("sums annual issuance exactly and stays below the supply ceiling", () => {
    expect(MAX_SUPPLY).toBe(2_100_000_000);
    expect(issuedSupply(HALVING_INTERVAL - 1)).toBe(998 * (HALVING_INTERVAL - 1));
    expect(issuedSupply(HALVING_INTERVAL)).toBe(998 * (HALVING_INTERVAL - 1) + 499);
    expect(issuedSupply(2 * HALVING_INTERVAL)).toBe(998 * (HALVING_INTERVAL - 1) + 499 * HALVING_INTERVAL + 249);
    expect(issuedSupply(100_000_000)).toBeLessThan(MAX_SUPPLY);
    expect(issuedSupply(2 ** 40)).toBe(issuedSupply(10 * HALVING_INTERVAL));
    expect(blockReward(10 * HALVING_INTERVAL)).toBe(0);
  });

  it("pays the miner and moves coins with fees", () => {
    const miner = createWallet("Mineur");
    const alice = createWallet("Alice");
    const chain = [createGenesis()];
    chain.push(mine(chain, [], miner.address, chain[0]!.timestamp + 6000));
    expect(getBalance(chain, miner.address)).toBe(998);

    const tx = signTx(miner, alice.address, 20, 10, 0);
    expect(checkNewTx(chain, [], tx)).toBeNull();
    chain.push(mine(chain, [tx], alice.address, chain[1]!.timestamp + 6000));
    expect(getBalance(chain, miner.address)).toBe(968);
    expect(getBalance(chain, alice.address)).toBe(20 + 998 + 10);
    expect(validateChain(chain).every((r) => r === null)).toBe(true);
  });

  it("charges 1 BRK for a transfer, and nothing to or from Brink AI", () => {
    const miner = createWallet("Mineur");
    const alice = createWallet("Alice");
    const chain = [createGenesis()];
    chain.push(mine(chain, [], miner.address, chain[0]!.timestamp + 6000));

    const at = Math.max(2, FEE_FROM_HEIGHT);
    expect(TX_FEE).toBe(1);
    expect(checkNewTx(chain, [], signTx(miner, alice.address, 20, 0, 0), at)).toBe(FEE_TOO_LOW);
    expect(checkNewTx(chain, [], signTx(miner, alice.address, 20, 1, 0), at)).toBeNull();
    // Transfers signed by earlier versions, which paid 10, stay valid.
    expect(checkNewTx(chain, [], signTx(miner, alice.address, 20, 10, 0), at)).toBeNull();
    expect(checkNewTx(chain, [], signTx(miner, AI_ADDRESS, 20, 0, 0), at)).toBeNull();
    // Blocks mined before the rule keep their cheaper transfers.
    if (FEE_FROM_HEIGHT > 0) expect(minFee(miner.address, alice.address, FEE_FROM_HEIGHT - 1)).toBe(0);
    expect(minFee(miner.address, alice.address, FEE_FROM_HEIGHT)).toBe(1);
    expect(requiredFee(miner.address, alice.address)).toBe(1);
    expect(requiredFee(miner.address, AI_ADDRESS)).toBe(0);
    expect(requiredFee(AI_ADDRESS, alice.address)).toBe(0);
  });

  it("refuses spending more than the balance, replays and forged signatures", () => {
    const miner = createWallet("Mineur");
    const alice = createWallet("Alice");
    const chain = [createGenesis()];
    chain.push(mine(chain, [], miner.address, chain[0]!.timestamp + 6000));

    expect(checkNewTx(chain, [], signTx(miner, alice.address, 999, 10, 0))).toBe("Insufficient balance.");
    const first = signTx(miner, alice.address, 600, 10, 0);
    expect(checkNewTx(chain, [first], first)).toBe("Wrong sequence number.");
    expect(checkNewTx(chain, [first], signTx(miner, alice.address, 600, 10, 1))).toBe("Insufficient balance.");
    expect(checkNewTx(chain, [], { ...first, amount: 1 })).toBe("Invalid signature.");
  });

  it("detects a block changed after mining, and every block after it", () => {
    const miner = createWallet("Mineur");
    const chain = [createGenesis()];
    for (let i = 0; i < 3; i++) chain.push(mine(chain, [], miner.address, chain[i]!.timestamp + 6000));
    const forged = chain.map((b, i) =>
      i === 1 ? { ...b, txs: b.txs.map((tx) => ({ ...tx, amount: 1_000_000 })) } : b,
    );
    const result = validateChain(forged);
    expect(result[0]).toBeNull();
    expect(result[1]).not.toBeNull();
    expect(result[2]).not.toBeNull();
    expect(result[3]).not.toBeNull();
  });

  it("raises difficulty when blocks come too fast and lowers it when too slow", () => {
    const base = createGenesis();
    const make = (gap: number): Block[] => {
      const chain: Block[] = [base];
      for (let i = 1; i <= 6; i++) {
        const header = { ...base, index: i, timestamp: base.timestamp + gap * i, difficulty: INITIAL_DIFFICULTY };
        chain.push({ ...header, nonce: 0, hash: hashBlock(header, 0) });
      }
      return chain;
    };
    // the target is one block every 60 seconds
    expect(nextDifficulty(make(20_000))).toBe(INITIAL_DIFFICULTY + 1);
    expect(nextDifficulty(make(60_000))).toBe(INITIAL_DIFFICULTY);
    expect(nextDifficulty(make(150_000))).toBe(INITIAL_DIFFICULTY - 1);
  });
});

describe("mining profitability", () => {
  it("subtracts electricity and pool fees from what the cards earn", () => {
    const r = computeProfit({
      cards: 2,
      wattsPerCard: 250,
      kwhPrice: 0.2,
      grossPerCardPerDay: 3,
      poolFeePct: 10,
      pricePerCard: 600,
    });
    expect(r.revenuePerDay).toBeCloseTo(5.4);
    expect(r.electricityPerDay).toBeCloseTo(2.4);
    expect(r.profitPerDay).toBeCloseTo(3);
    expect(r.paybackDays).toBeCloseTo(400);
  });

  it("never pays back when electricity costs more than the cards earn", () => {
    const r = computeProfit({
      cards: 1,
      wattsPerCard: 300,
      kwhPrice: 0.25,
      grossPerCardPerDay: 1,
      poolFeePct: 1,
      pricePerCard: 800,
    });
    expect(r.profitPerDay).toBeLessThan(0);
    expect(r.paybackDays).toBeNull();
  });
});

describe("network figures", () => {
  it("counts every coin created up to a height", async () => {
    const { blockReward, issuedSupply } = await import("@/lib/chain");
    expect(issuedSupply(0)).toBe(0);
    expect(issuedSupply(3)).toBe(blockReward(1) + blockReward(2) + blockReward(3));
  });

  it("judges the network speed from the work and the time of consecutive blocks", async () => {
    const { networkHashrate } = await import("@/lib/chain");
    const blocks = [0, 60_000, 120_000].map((timestamp) => ({ timestamp, difficulty: 20 }));
    expect(networkHashrate(blocks)).toBeCloseTo((2 * 2 ** 20) / 120, 5);
    expect(networkHashrate(blocks.slice(0, 1))).toBe(0);
  });
});

describe("which chain a node keeps", () => {
  const run = (...bits: number[]) => bits.map((difficulty) => ({ difficulty }));

  it("counts work as the tries each block asked for", () => {
    expect(blockWork(10)).toBe(1024n);
    expect(chainWork(run(10, 10, 11))).toBe(4096n);
  });

  it("keeps a short heavy branch over a long light one", () => {
    expect(shouldSwitchBranch(run(20), run(10, 10, 10, 10))).toBe(false);
    expect(shouldSwitchBranch(run(10, 10, 10, 10), run(20))).toBe(true);
  });

  it("stays put on a tie, except towards the main node", () => {
    expect(shouldSwitchBranch(run(12), run(12))).toBe(false);
    expect(shouldSwitchBranch(run(12), run(12), true)).toBe(true);
    expect(shouldSwitchBranch(run(12), run(11), true)).toBe(false);
    expect(shouldSwitchBranch([], [], true)).toBe(false);
  });
});
