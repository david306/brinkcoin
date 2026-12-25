/** What the online pool keeps from each block it finds, in percent. */
export const POOL_FEE_PCT = 2;
export const POOL_OPERATIONS_FEE_PCT = 1;
export const POOL_OWNER_FEE_PCT = 1;
export const POOL_OWNER_ADDRESS = "BRKd4f9d99824ca7042085796f8173b78ac";
/** A miner is paid once the pool owes this much, so the transfer fee is paid once and stays small. */
export const POOL_PAYOUT_MIN = 100;

/** Mirrors pool_allocate_owner_fee: retain hundredths, then pay whole coins at the minimum. */
export function accrueOwnerFee(owedUnits: number, reward: number): { owedUnits: number; due: number } {
  if (![owedUnits, reward].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error("Fee balances and rewards must be nonnegative safe integers");
  }
  const units = owedUnits + reward * POOL_OWNER_FEE_PCT;
  if (!Number.isSafeInteger(units)) throw new Error("Fee balance is too large");
  const whole = Math.floor(units / 100);
  const due = whole >= POOL_PAYOUT_MIN ? whole : 0;
  return { owedUnits: units - due * 100, due };
}
/** A pool share is this many bits easier than a full block. */
export const POOL_SHARE_EASIER_BITS = 6;
/** How many separate slices of nonces the pool can hand out for one job. */
export const POOL_SLICES = 899_999;

export const poolShareBits = (blockBits: number) => Math.max(1, blockBits - POOL_SHARE_EASIER_BITS);

/**
 * Each miner gets its own slice of nonces, so two miners never do the same work: the slice
 * number is written before the 10 digits the miner tries. A share's full nonce is
 * `nonceBase(slice) + digits`, with digits between 1 000 000 000 and 9 999 999 999.
 */
export const nonceBase = (slice: number) => slice * 1e10;

/** Slice numbers come in groups of this many; the place in the group says how hard the miner's shares are. */
export const POOL_SLICE_STEP = 8;

/**
 * A slice for a miner that wants shares `extraBits` harder than the pool's easiest share.
 * `random` is a number from 0 (included) to 1 (excluded).
 */
export function pickSlice(extraBits: number, random: number): number {
  const extra = Math.min(POOL_SHARE_EASIER_BITS, Math.max(0, Math.floor(extraBits) || 0));
  const groups = Math.floor(POOL_SLICES / POOL_SLICE_STEP) - 1;
  return (1 + Math.floor(random * groups)) * POOL_SLICE_STEP + extra;
}

/**
 * How hard a share must be and what it counts for. The slice inside the nonce fixes both before
 * any hashing, so a miner cannot pick the weight after seeing the hash: a share that is
 * n bits harder counts for 2^n easy shares, the same pay for the same work.
 */
export function shareTerms(nonce: number, blockBits: number): { bits: number; weight: number } {
  const base = poolShareBits(blockBits);
  const extra = Math.min(POOL_SHARE_EASIER_BITS, Math.floor(nonce / 1e10) % POOL_SLICE_STEP);
  const bits = Math.min(Math.max(base, blockBits), base + extra);
  return { bits, weight: 2 ** (bits - base) };
}

export type Payout = { address: string; shares: number; amount: number };

/**
 * Splits a block reward between pool members in proportion to their shares.
 * The pool keeps its fee and whatever is left after rounding down to whole coins.
 */
export function computePayouts(
  reward: number,
  shares: Readonly<Record<string, number>>,
  feePct: number,
): { payouts: Payout[]; kept: number } {
  const entries = Object.entries(shares).filter(([, count]) => count > 0);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return { payouts: [], kept: reward };
  const distributable = Math.floor((reward * (100 - feePct)) / 100);
  const payouts = entries.map(([address, count]) => ({
    address,
    shares: count,
    amount: Math.floor((distributable * count) / total),
  }));
  const paid = payouts.reduce((sum, p) => sum + p.amount, 0);
  return { payouts, kept: reward - paid };
}

/**
 * Adds a round's parts to what each miner is owed. Whoever reaches `min` is paid the whole
 * balance minus the transfer fee, and starts again from zero.
 */
export function settleOwed(
  owed: Readonly<Record<string, Payout>>,
  round: readonly Payout[],
  txFee: number,
  min: number,
): { owed: Record<string, Payout>; due: Payout[] } {
  if (min <= txFee) throw new Error("the minimum payout must be above the transfer fee");
  const next: Record<string, Payout> = { ...owed };
  for (const part of round) {
    if (part.amount <= 0) continue;
    const before = next[part.address];
    next[part.address] = {
      address: part.address,
      shares: (before?.shares ?? 0) + part.shares,
      amount: (before?.amount ?? 0) + part.amount,
    };
  }
  const due: Payout[] = [];
  for (const address of Object.keys(next).sort()) {
    const balance = next[address];
    if (!balance || balance.amount < min) continue;
    due.push({ ...balance, amount: balance.amount - txFee });
    delete next[address];
  }
  return { owed: next, due };
}
