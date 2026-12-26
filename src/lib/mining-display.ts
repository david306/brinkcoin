import { TARGET_BLOCK_MS } from "./chain";
import { computeProfit, estimateMining } from "./profit";

/** Owner's requested listing price, not a price observed on an exchange. */
export const INDICATIVE_BRK_USDT = 0.0001;

/** All monetary inputs and outputs use USDT, never an implicit EUR conversion. */
export function estimateBrkProfit(input: {
  cards: number; megahashesPerCard: number; networkHashrate: number; blockReward: number;
  coinPrice: number; wattsPerCard: number; kwhPrice: number; poolFeePct: number; pricePerCard: number;
}) {
  if (!Number.isFinite(input.networkHashrate) || input.networkHashrate <= 0) return null;
  const clean = (n: number) => Number.isFinite(n) ? Math.max(0, n) : 0;
  const cards = Math.floor(clean(input.cards));
  const mining = estimateMining({
    myHashrate: cards * clean(input.megahashesPerCard) * 1e6,
    networkHashrate: input.networkHashrate,
    blockReward: clean(input.blockReward),
    blockSeconds: TARGET_BLOCK_MS / 1000,
  });
  const fee = Math.min(100, clean(input.poolFeePct));
  const coinsPerDay = mining.coinsPerDay * (1 - fee / 100);
  const profit = computeProfit({
    cards, wattsPerCard: clean(input.wattsPerCard), kwhPrice: clean(input.kwhPrice),
    grossPerCardPerDay: cards > 0 ? mining.coinsPerDay * clean(input.coinPrice) / cards : 0,
    poolFeePct: fee, pricePerCard: clean(input.pricePerCard),
  });
  return { ...profit, coinsPerDay, share: mining.share, blocksPerDay: mining.blocksPerDay };
}

/** Estimated network hashes since the last block / expected hashes at this difficulty. */
export function estimateBlockEffort(elapsedMs: number, hashrate: number, difficultyBits: number): number | null {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(hashrate) || !Number.isFinite(difficultyBits)
    || elapsedMs < 0 || hashrate <= 0 || difficultyBits < 0 || difficultyBits > 256) return null;
  return (elapsedMs / 1000) * hashrate / (2 ** difficultyBits) * 100;
}

/**
 * What a running miner earns in a day on average. The network speed is measured from recent
 * blocks, so it already counts a miner that has been running: its share is mine / network, and
 * never more than the whole when the miner is faster than the measure.
 */
export function estimateMinerDay(input: { hashrate: number; networkHashrate: number; blockReward: number; poolFeePct: number }): number | null {
  const { hashrate, networkHashrate, blockReward } = input;
  if (![hashrate, networkHashrate, blockReward, input.poolFeePct].every(Number.isFinite)) return null;
  if (hashrate <= 0 || blockReward <= 0) return null;
  const share = Math.min(1, hashrate / Math.max(networkHashrate, hashrate));
  const fee = Math.min(100, Math.max(0, input.poolFeePct));
  return (86_400_000 / TARGET_BLOCK_MS) * share * blockReward * (1 - fee / 100);
}

/** The card's power after one press of + or -: steps of 10, held between 10 and 100. */
export function stepPower(power: number, direction: 1 | -1): number {
  const p = Number.isFinite(power) ? power : 100;
  return Math.min(100, Math.max(10, Math.round(p / 10) * 10 + direction * 10));
}
