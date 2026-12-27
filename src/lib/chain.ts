// A small proof-of-work blockchain that runs entirely in the browser.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import { brinkHash } from "./brinkhash";

export const COIN = { name: "Brinkcoin", symbol: "BRK" } as const;
/** The name of the coin's own proof of work: see brinkhash.ts. */
export const POW_NAME = "BrinkHash";
/** No more than this many coins will ever exist. */
export const MAX_SUPPLY = 2_100_000_000;
/** A year of 365 days at the target of one block a minute. */
export const HALVING_INTERVAL = 525_600;
export const INITIAL_REWARD = 998;
export const INITIAL_DIFFICULTY = 18;
export const MIN_DIFFICULTY = 8;
export const MAX_DIFFICULTY = 48;
/** A block should take about one minute. */
export const TARGET_BLOCK_MS = 60_000;
export const RETARGET_INTERVAL = 3;
export const MAX_TX_PER_BLOCK = 8;
/** What a transfer costs its sender. The miner of the block that confirms it receives it. */
export const TX_FEE = 1;
/** The address Brink AI is paid at and pays miners from: transfers to or from it cost nothing. */
export const AI_ADDRESS = "BRKafdb4bd7f9c003ffe25438b49b54001d";
/** A pool share is this many bits easier to find than a block. */
export const SHARE_EASIER_BITS = 8;
const ZERO_HASH = "0".repeat(64);

export type Tx = {
  id: string;
  /** null for the reward paid to the miner */
  from: string | null;
  to: string;
  amount: number;
  fee: number;
  seq: number;
  publicKey: string;
  signature: string;
};

export type BlockHeader = {
  index: number;
  timestamp: number;
  prevHash: string;
  txs: Tx[];
  difficulty: number;
  miner: string;
};

export type Block = BlockHeader & { nonce: number; hash: string };

export type Wallet = { name: string; address: string; publicKey: string; secretKey: string };

const hashHex = (text: string) => bytesToHex(sha256(utf8ToBytes(text)));

export function addressFromPublicKey(publicKeyHex: string): string {
  return COIN.symbol + bytesToHex(sha256(hexToBytes(publicKeyHex))).slice(0, 32);
}

export function createWallet(name: string): Wallet {
  const secret = secp256k1.utils.randomSecretKey();
  const publicKey = bytesToHex(secp256k1.getPublicKey(secret));
  return {
    name,
    publicKey,
    secretKey: bytesToHex(secret),
    address: addressFromPublicKey(publicKey),
  };
}

/** Rebuilds a wallet from its secret key. Returns null when the key is not valid. */
export function importWallet(name: string, secretKeyHex: string): Wallet | null {
  const secretKey = secretKeyHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(secretKey)) return null;
  try {
    const publicKey = bytesToHex(secp256k1.getPublicKey(hexToBytes(secretKey)));
    return { name, publicKey, secretKey, address: addressFromPublicKey(publicKey) };
  } catch {
    return null;
  }
}

function txPayload(tx: Pick<Tx, "from" | "to" | "amount" | "fee" | "seq">): string {
  return `${tx.from ?? "reward"}|${tx.to}|${tx.amount}|${tx.fee}|${tx.seq}`;
}

export function txId(tx: Pick<Tx, "from" | "to" | "amount" | "fee" | "seq">): string {
  return hashHex(txPayload(tx));
}

export function signTx(wallet: Wallet, to: string, amount: number, fee: number, seq: number): Tx {
  const base = { from: wallet.address, to, amount, fee, seq };
  const id = txId(base);
  const signature = bytesToHex(secp256k1.sign(hexToBytes(id), hexToBytes(wallet.secretKey)));
  return { ...base, id, publicKey: wallet.publicKey, signature };
}

/** Signs any text with a wallet's key, to prove a request comes from the wallet's owner. */
export function signText(wallet: Wallet, text: string): string {
  return bytesToHex(secp256k1.sign(hexToBytes(hashHex(text)), hexToBytes(wallet.secretKey)));
}

export function verifyText(address: string, publicKey: string, text: string, signature: string): boolean {
  try {
    return (
      addressFromPublicKey(publicKey) === address &&
      secp256k1.verify(hexToBytes(signature), hexToBytes(hashHex(text)), hexToBytes(publicKey))
    );
  } catch {
    return false;
  }
}

export function verifyTx(tx: Tx): boolean {
  if (tx.from === null) return tx.id === txId(tx);
  try {
    return (
      tx.id === txId(tx) &&
      addressFromPublicKey(tx.publicKey) === tx.from &&
      secp256k1.verify(hexToBytes(tx.signature), hexToBytes(tx.id), hexToBytes(tx.publicKey))
    );
  } catch {
    return false;
  }
}

/** Halve the reward at each annual boundary; whole BRK are rounded down. */
export function blockReward(index: number): number {
  if (!Number.isSafeInteger(index) || index <= 0) return 0;
  return Math.floor(INITIAL_REWARD / 2 ** Math.floor(index / HALVING_INTERVAL));
}

/** Total issuance through this height, computed per era rather than per block. */
export function issuedSupply(height: number): number {
  if (!Number.isSafeInteger(height) || height <= 0) return 0;
  let total = 0;
  for (let era = 0; ; era++) {
    const reward = Math.floor(INITIAL_REWARD / 2 ** era);
    const start = Math.max(1, era * HALVING_INTERVAL);
    if (reward === 0 || start > height) break;
    const end = Math.min(height, (era + 1) * HALVING_INTERVAL - 1);
    total += (end - start + 1) * reward;
  }
  return total;
}

/**
 * Hashes per second the whole network is doing, judged from consecutive blocks (oldest first):
 * the work their difficulties stand for, divided by the time they took.
 */
export function networkHashrate(blocks: readonly Pick<Block, "timestamp" | "difficulty">[]): number {
  const first = blocks[0];
  const last = blocks[blocks.length - 1];
  if (!first || !last || last.timestamp <= first.timestamp) return 0;
  let work = 0;
  for (const block of blocks.slice(1)) work += 2 ** block.difficulty;
  return (work / (last.timestamp - first.timestamp)) * 1000;
}

function applyTx(balances: Map<string, number>, seqs: Map<string, number>, tx: Tx) {
  if (tx.from !== null) {
    balances.set(tx.from, (balances.get(tx.from) ?? 0) - tx.amount - tx.fee);
    seqs.set(tx.from, (seqs.get(tx.from) ?? 0) + 1);
  }
  balances.set(tx.to, (balances.get(tx.to) ?? 0) + tx.amount);
}

function ledger(chain: readonly Block[], pending: readonly Tx[] = []) {
  const balances = new Map<string, number>();
  const seqs = new Map<string, number>();
  for (const block of chain) for (const tx of block.txs) applyTx(balances, seqs, tx);
  for (const tx of pending) applyTx(balances, seqs, tx);
  return { balances, seqs };
}

export function getBalance(chain: readonly Block[], address: string): number {
  return ledger(chain).balances.get(address) ?? 0;
}

/** What the address can still spend once its waiting transactions are counted. */
export function getSpendable(
  chain: readonly Block[],
  pending: readonly Tx[],
  address: string,
): number {
  const outgoing = pending.filter((tx) => tx.from === address);
  return (ledger(chain, outgoing).balances.get(address) ?? 0);
}

export function getNextSeq(chain: readonly Block[], pending: readonly Tx[], address: string) {
  return ledger(chain, pending).seqs.get(address) ?? 0;
}

export function totalSupply(chain: readonly Block[]): number {
  let total = 0;
  for (const block of chain) total += blockReward(block.index);
  return total;
}

/** The least a transfer must pay: nothing when it pays for or is paid by Brink AI, TX_FEE otherwise. */
export function requiredFee(from: string | null, to: string): number {
  return from === null || from === AI_ADDRESS || to === AI_ADDRESS ? 0 : TX_FEE;
}

/**
 * The fee rule starts at this block. The blocks before it were mined when a transfer could
 * cost less, and they stay valid.
 */
export const FEE_FROM_HEIGHT = 300;

/** The least the chain accepts for a transfer confirmed in the block at `height`. */
export function minFee(from: string | null, to: string, height: number): number {
  return height < FEE_FROM_HEIGHT ? 0 : requiredFee(from, to);
}

export const FEE_TOO_LOW = `A transfer costs ${TX_FEE} ${COIN.symbol}; only transfers to or from Brink AI are free.`;

/** Returns a reason when the transaction cannot be accepted, or null when it can. */
export function checkNewTx(
  chain: readonly Block[],
  pending: readonly Tx[],
  tx: Tx,
  /** The block the transfer would be confirmed in: the next one unless told otherwise. */
  height: number = (chain[chain.length - 1]?.index ?? -1) + 1,
): string | null {
  if (tx.from === null) return "Only a mined block can create coins.";
  if (!Number.isInteger(tx.amount) || tx.amount <= 0) return "The amount must be a positive whole number.";
  if (!Number.isInteger(tx.fee) || tx.fee < 0) return "The fee must be a whole number, zero or more.";
  if (tx.fee < minFee(tx.from, tx.to, height)) return FEE_TOO_LOW;
  if (tx.from === tx.to) return "The sender and the recipient are the same.";
  if (!verifyTx(tx)) return "Invalid signature.";
  if (tx.seq !== getNextSeq(chain, pending, tx.from)) return "Wrong sequence number.";
  if (getSpendable(chain, pending, tx.from) < tx.amount + tx.fee) return "Insufficient balance.";
  return null;
}

export function txRoot(txs: readonly Tx[]): string {
  return hashHex(txs.map((tx) => txId(tx)).join(""));
}

/** Everything that gets hashed except the nonce, which is appended while mining. */
export function headerPrefix(header: BlockHeader): string {
  return `${header.index}|${header.timestamp}|${header.prevHash}|${txRoot(header.txs)}|${header.difficulty}|${header.miner}|`;
}

/** A block's hash is the BrinkHash of its header text followed by the nonce. */
export function hashBlock(header: BlockHeader, nonce: number): string {
  return bytesToHex(brinkHash(utf8ToBytes(headerPrefix(header) + nonce)));
}

function hasLeadingZeroBits(bytes: Uint8Array, bits: number): boolean {
  const full = bits >> 3;
  for (let i = 0; i < full; i++) if (bytes[i] !== 0) return false;
  const rest = bits & 7;
  return rest === 0 || ((bytes[full] ?? 0) >> (8 - rest)) === 0;
}

export function meetsDifficulty(hash: string, bits: number): boolean {
  return hasLeadingZeroBits(hexToBytes(hash), bits);
}

/** Tries `count` nonces. Returns the winning nonce and hash, or null. */
export function mineChunk(
  prefix: string,
  startNonce: number,
  count: number,
  bits: number,
): { nonce: number; hash: string } | null {
  for (let nonce = startNonce; nonce < startNonce + count; nonce++) {
    const digest = brinkHash(utf8ToBytes(prefix + nonce));
    if (hasLeadingZeroBits(digest, bits)) return { nonce, hash: bytesToHex(digest) };
  }
  return null;
}

export function shareDifficulty(blockBits: number): number {
  return Math.max(1, blockBits - SHARE_EASIER_BITS);
}

/** Pool mining: counts the shares found in `count` nonces and stops at a full block. */
export function mineShares(
  prefix: string,
  startNonce: number,
  count: number,
  shareBits: number,
  blockBits: number,
): { shares: number; tried: number; found: { nonce: number; hash: string } | null } {
  let shares = 0;
  for (let nonce = startNonce; nonce < startNonce + count; nonce++) {
    const digest = brinkHash(utf8ToBytes(prefix + nonce));
    if (!hasLeadingZeroBits(digest, shareBits)) continue;
    shares++;
    if (hasLeadingZeroBits(digest, blockBits)) {
      return { shares, tried: nonce - startNonce + 1, found: { nonce, hash: bytesToHex(digest) } };
    }
  }
  return { shares, tried: count, found: null };
}

export type HistoryEntry = { tx: Tx; blockIndex: number | null; direction: "in" | "out" };

/** Everything an address sent or received, newest first; blockIndex is null while waiting. */
export function txHistory(
  chain: readonly Block[],
  pending: readonly Tx[],
  address: string,
): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  const add = (tx: Tx, blockIndex: number | null) => {
    if (tx.from === address) entries.push({ tx, blockIndex, direction: "out" });
    if (tx.to === address) entries.push({ tx, blockIndex, direction: "in" });
  };
  for (const block of chain) for (const tx of block.txs) add(tx, block.index);
  for (const tx of pending) add(tx, null);
  return entries.reverse();
}

export function createGenesis(): Block {
  const header: BlockHeader = {
    index: 0,
    timestamp: Date.UTC(2026, 11, 25),
    prevHash: ZERO_HASH,
    txs: [],
    difficulty: 0,
    miner: "genesis",
  };
  return { ...header, nonce: 0, hash: hashBlock(header, 0) };
}

/** Difficulty the next block must meet: adjusts so blocks take about TARGET_BLOCK_MS. */
export function nextDifficulty(chain: readonly Block[]): number {
  const last = chain[chain.length - 1];
  if (!last || last.index === 0) return INITIAL_DIFFICULTY;
  const anchor = chain[chain.length - 1 - RETARGET_INTERVAL];
  // The origin block has a fixed date, so it cannot be used to measure block times.
  if (last.index % RETARGET_INTERVAL !== 0 || !anchor || anchor.index === 0) return last.difficulty;
  const average = (last.timestamp - anchor.timestamp) / RETARGET_INTERVAL;
  let next = last.difficulty;
  if (average < TARGET_BLOCK_MS / 2) next += 1;
  else if (average > TARGET_BLOCK_MS * 2) next -= 1;
  return Math.min(MAX_DIFFICULTY, Math.max(MIN_DIFFICULTY, next));
}

/** Builds the block a miner will try to solve, with its reward and the waiting transactions. */
export function buildCandidate(
  chain: readonly Block[],
  pending: readonly Tx[],
  miner: string,
  timestamp: number,
): BlockHeader {
  const last = chain[chain.length - 1];
  if (!last) throw new Error("Chain has no genesis block");
  const picked: Tx[] = [];
  for (const tx of pending) {
    if (picked.length >= MAX_TX_PER_BLOCK) break;
    if (checkNewTx(chain, picked, tx) === null) picked.push(tx);
  }
  const index = last.index + 1;
  const fees = picked.reduce((sum, tx) => sum + tx.fee, 0);
  const rewardBase = { from: null, to: miner, amount: blockReward(index) + fees, fee: 0, seq: index };
  const reward: Tx = { ...rewardBase, id: txId(rewardBase), publicKey: "", signature: "" };
  return {
    index,
    timestamp: Math.max(timestamp, last.timestamp + 1),
    prevHash: last.hash,
    txs: [reward, ...picked],
    difficulty: nextDifficulty(chain),
    miner,
  };
}

/** Checks one block against the chain before it. Returns a reason, or null when valid. */
export function checkBlock(previous: readonly Block[], block: Block): string | null {
  const last = previous[previous.length - 1];
  if (!last) return block.hash === createGenesis().hash ? null : "Genesis block changed.";
  if (block.index !== last.index + 1) return "Wrong block number.";
  if (block.prevHash !== last.hash) return "Does not point to the previous block.";
  if (block.hash !== hashBlock(block, block.nonce)) return "The content no longer matches the hash.";
  if (block.difficulty !== nextDifficulty(previous)) return "Wrong difficulty.";
  if (!meetsDifficulty(block.hash, block.difficulty)) return "Not enough proof of work.";
  const [reward, ...transfers] = block.txs;
  if (!reward || reward.from !== null || reward.to !== block.miner) return "Missing reward.";
  const accepted: Tx[] = [];
  for (const tx of transfers) {
    const reason = checkNewTx(previous, accepted, tx);
    if (reason) return `Transaction refused: ${reason}`;
    accepted.push(tx);
  }
  const fees = transfers.reduce((sum, tx) => sum + tx.fee, 0);
  if (reward.amount !== blockReward(block.index) + fees) return "Wrong reward.";
  return null;
}

/** One entry per block: null when valid, otherwise why it is rejected. */
export function validateChain(chain: readonly Block[]): (string | null)[] {
  const results: (string | null)[] = [];
  let broken = false;
  chain.forEach((block, i) => {
    if (broken) {
      results.push("Follows an invalid block.");
      return;
    }
    const reason = checkBlock(chain.slice(0, i), block);
    if (reason) broken = true;
    results.push(reason);
  });
  return results;
}

// ---------- which chain a node keeps ----------

/** The work one block stands for: the average number of tries its difficulty asks for. */
export function blockWork(difficulty: number): bigint {
  return 1n << BigInt(Math.max(0, Math.min(MAX_DIFFICULTY, Math.trunc(difficulty))));
}

/** The work of a run of blocks, added up. */
export function chainWork(blocks: readonly Pick<Block, "difficulty">[]): bigint {
  return blocks.reduce((sum, block) => sum + blockWork(block.difficulty), 0n);
}

/**
 * Two branches leave the same block: a node moves to the other one only when it holds more work,
 * never because it is longer or because someone says so. On a tie it stays where it is, unless
 * the other branch is the one the main node keeps.
 */
export function shouldSwitchBranch(
  current: readonly Pick<Block, "difficulty">[],
  candidate: readonly Pick<Block, "difficulty">[],
  tieGoesToCandidate = false,
): boolean {
  const ours = chainWork(current);
  const theirs = chainWork(candidate);
  return theirs > ours || (tieGoesToCandidate && theirs === ours && candidate.length > 0);
}
