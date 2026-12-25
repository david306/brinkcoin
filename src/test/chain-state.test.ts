import { describe, expect, it } from "vitest";

import {
  type Block,
  type Tx,
  HALVING_INTERVAL,
  buildCandidate,
  createGenesis,
  createWallet,
  headerPrefix,
  mineChunk,
  signTx,
  txId,
  AI_ADDRESS,
  FEE_FROM_HEIGHT,
  FEE_TOO_LOW,
} from "@/lib/chain";
import { type Accounts, applyTx, buildCandidateOn, checkBlockOn, checkTxOn } from "@/lib/chain-state";

function mine(chain: Block[], pending: Tx[], miner: string): Block {
  const header = buildCandidate(chain, pending, miner, chain[chain.length - 1]!.timestamp + 60_000);
  const found = mineChunk(headerPrefix(header), 0, 50_000_000, header.difficulty);
  if (!found) throw new Error("no nonce found");
  return { ...header, ...found };
}

const balancesOf = (chain: Block[]): Accounts => {
  const accounts: Accounts = new Map();
  for (const block of chain) for (const tx of block.txs) applyTx(accounts, tx);
  return accounts;
};

describe("online node rules", { timeout: 120_000 }, () => {
  const miner = createWallet("Mineur");
  const alice = createWallet("Alice");
  const chain = [createGenesis()];
  chain.push(mine(chain, [], miner.address));
  const transfer = signTx(miner, alice.address, 20, 10, 0);
  const next = mine(chain, [transfer], alice.address);
  const before = balancesOf(chain);
  const now = next.timestamp;

  it("accepts a correctly mined block and proposes the same candidate as the full-chain rules", () => {
    expect(checkBlockOn(chain, before, next, now)).toBeNull();
    expect(buildCandidateOn(chain, before, [transfer], alice.address, next.timestamp)).toEqual(
      buildCandidate(chain, [transfer], alice.address, next.timestamp),
    );
  });

  it("refuses a block whose reward was raised", () => {
    const forged = { ...next, txs: next.txs.map((tx, i) => (i === 0 ? { ...tx, amount: 5000 } : tx)) };
    expect(checkBlockOn(chain, before, forged, now)).not.toBeNull();
  });

  it("accepts 499 BRK at the first halving and rejects the old 998 BRK reward", () => {
    const recent = [{ ...createGenesis(), index: HALVING_INTERVAL - 1 }];
    const header = buildCandidateOn(recent, new Map(), [], miner.address, recent[0]!.timestamp + 60_000);
    expect(header.index).toBe(525_600);
    expect(header.txs[0]!.amount).toBe(499);
    const solve = (candidate: typeof header): Block => {
      const hit = mineChunk(headerPrefix(candidate), 0, 50_000_000, candidate.difficulty);
      if (!hit) throw new Error("no nonce found");
      return { ...candidate, ...hit };
    };
    expect(checkBlockOn(recent, new Map(), solve(header), header.timestamp)).toBeNull();
    const reward = { ...header.txs[0]!, amount: 998 };
    reward.id = txId(reward);
    expect(checkBlockOn(recent, new Map(), solve({ ...header, txs: [reward] }), header.timestamp)).toBe("Wrong reward.");
  });

  it("refuses a block dated in the future or built on another block", () => {
    expect(checkBlockOn(chain, before, next, now - 10 * 60_000)).toBe("Dated in the future.");
    expect(checkBlockOn([createGenesis()], new Map(), next, now)).toBe("Wrong block number.");
  });

  it("refuses a block spending coins the sender does not have", () => {
    expect(checkBlockOn(chain, new Map(), next, now)).toBe("Transaction refused: Insufficient balance.");
  });

  it("refuses overspending, replays and forged transfers", () => {
    const height = Math.max(2, FEE_FROM_HEIGHT);
    expect(checkTxOn(before, transfer, height)).toBeNull();
    expect(checkTxOn(before, signTx(miner, alice.address, 999, 10, 0), height)).toBe("Insufficient balance.");
    expect(checkTxOn(before, signTx(miner, alice.address, 10, 10, 1), height)).toBe("Wrong sequence number.");
    expect(checkTxOn(before, signTx(miner, alice.address, 10, 9, 0), height)).toBe(FEE_TOO_LOW);
    expect(checkTxOn(before, signTx(miner, AI_ADDRESS, 10, 0, 0), height)).toBeNull();
    expect(checkTxOn(before, { ...transfer, amount: 1 }, height)).toBe("Invalid signature.");
  });
});
