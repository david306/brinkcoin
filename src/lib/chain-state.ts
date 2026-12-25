// The same rules as chain.ts, checked against stored balances instead of the whole chain.
// The online node uses these: it keeps one balance per address rather than replaying every block.
import {
  type Block,
  type BlockHeader,
  type Tx,
  FEE_TOO_LOW,
  MAX_TX_PER_BLOCK,
  blockReward,
  hashBlock,
  meetsDifficulty,
  minFee,
  nextDifficulty,
  txId,
  verifyTx,
} from "./chain";

export type Account = { balance: number; seq: number };
export type Accounts = Map<string, Account>;

/** A block dated further ahead than this is refused. */
export const MAX_FUTURE_MS = 2 * 60 * 1000;

const read = (accounts: Accounts, address: string): Account =>
  accounts.get(address) ?? { balance: 0, seq: 0 };

export function applyTx(accounts: Accounts, tx: Tx): void {
  if (tx.from !== null) {
    const sender = read(accounts, tx.from);
    accounts.set(tx.from, { balance: sender.balance - tx.amount - tx.fee, seq: sender.seq + 1 });
  }
  const receiver = read(accounts, tx.to);
  accounts.set(tx.to, { ...receiver, balance: receiver.balance + tx.amount });
}

/**
 * Returns a reason when the transfer cannot be accepted on these balances, or null.
 * `height` is the block it would be confirmed in.
 */
export function checkTxOn(accounts: Accounts, tx: Tx, height: number): string | null {
  if (tx.from === null) return "Only a mined block can create coins.";
  if (!Number.isInteger(tx.amount) || tx.amount <= 0) return "The amount must be a positive whole number.";
  if (!Number.isInteger(tx.fee) || tx.fee < 0) return "The fee must be a whole number, zero or more.";
  if (tx.fee < minFee(tx.from, tx.to, height)) return FEE_TOO_LOW;
  if (tx.from === tx.to) return "The sender and the recipient are the same.";
  if (!verifyTx(tx)) return "Invalid signature.";
  const sender = read(accounts, tx.from);
  if (tx.seq !== sender.seq) return "Wrong sequence number.";
  if (sender.balance < tx.amount + tx.fee) return "Insufficient balance.";
  return null;
}

/**
 * Checks a new block. `recent` holds the last blocks of the chain in order (at least the
 * last four), `accounts` the balances of every sender in the block.
 */
export function checkBlockOn(
  recent: readonly Block[],
  accounts: Accounts,
  block: Block,
  now: number,
): string | null {
  const last = recent[recent.length - 1];
  if (!last) return "The chain has no genesis block.";
  if (block.index !== last.index + 1) return "Wrong block number.";
  if (block.prevHash !== last.hash) return "Does not point to the previous block.";
  if (block.timestamp <= last.timestamp) return "Dated before the previous block.";
  if (block.timestamp > now + MAX_FUTURE_MS) return "Dated in the future.";
  if (block.hash !== hashBlock(block, block.nonce)) return "The content no longer matches the hash.";
  if (block.difficulty !== nextDifficulty(recent)) return "Wrong difficulty.";
  if (!meetsDifficulty(block.hash, block.difficulty)) return "Not enough proof of work.";
  const [reward, ...transfers] = block.txs;
  if (!reward || reward.from !== null || reward.to !== block.miner) return "Missing reward.";
  if (reward.fee !== 0 || reward.id !== txId(reward)) return "Malformed reward.";
  if (transfers.length > MAX_TX_PER_BLOCK) return "Too many transactions in the block.";
  const working: Accounts = new Map(accounts);
  for (const tx of transfers) {
    const reason = checkTxOn(working, tx, block.index);
    if (reason) return `Transaction refused: ${reason}`;
    applyTx(working, tx);
  }
  const fees = transfers.reduce((sum, tx) => sum + tx.fee, 0);
  if (reward.amount !== blockReward(block.index) + fees) return "Wrong reward.";
  return null;
}

/** Builds the block a miner will try to solve from the waiting transfers that are valid. */
export function buildCandidateOn(
  recent: readonly Block[],
  accounts: Accounts,
  pending: readonly Tx[],
  miner: string,
  timestamp: number,
): BlockHeader {
  const last = recent[recent.length - 1];
  if (!last) throw new Error("Chain has no genesis block");
  const working: Accounts = new Map(accounts);
  const picked: Tx[] = [];
  const index = last.index + 1;
  for (const tx of pending) {
    if (picked.length >= MAX_TX_PER_BLOCK) break;
    if (checkTxOn(working, tx, index) !== null) continue;
    applyTx(working, tx);
    picked.push(tx);
  }
  const fees = picked.reduce((sum, tx) => sum + tx.fee, 0);
  const rewardBase = { from: null, to: miner, amount: blockReward(index) + fees, fee: 0, seq: index };
  const reward: Tx = { ...rewardBase, id: txId(rewardBase), publicKey: "", signature: "" };
  return {
    index,
    timestamp: Math.max(timestamp, last.timestamp + 1),
    prevHash: last.hash,
    txs: [reward, ...picked],
    difficulty: nextDifficulty(recent),
    miner,
  };
}
