export type ProfitInput = {
  cards: number;
  wattsPerCard: number;
  /** price of one kWh */
  kwhPrice: number;
  /** what one card earns per day before electricity and fees */
  grossPerCardPerDay: number;
  poolFeePct: number;
  pricePerCard: number;
};

export type ProfitResult = {
  revenuePerDay: number;
  electricityPerDay: number;
  profitPerDay: number;
  profitPerMonth: number;
  profitPerYear: number;
  hardwareCost: number;
  /** null when the cards never pay for themselves */
  paybackDays: number | null;
};

export function computeProfit(input: ProfitInput): ProfitResult {
  const revenuePerDay = input.cards * input.grossPerCardPerDay * (1 - input.poolFeePct / 100);
  const electricityPerDay = ((input.cards * input.wattsPerCard) / 1000) * 24 * input.kwhPrice;
  const profitPerDay = revenuePerDay - electricityPerDay;
  const hardwareCost = input.cards * input.pricePerCard;
  return {
    revenuePerDay,
    electricityPerDay,
    profitPerDay,
    profitPerMonth: profitPerDay * 30,
    profitPerYear: profitPerDay * 365,
    hardwareCost,
    paybackDays: profitPerDay > 0 ? hardwareCost / profitPerDay : null,
  };
}

export type MiningEstimate = {
  /** part of the network's work done by this miner, between 0 and 1 */
  share: number;
  blocksPerDay: number;
  coinsPerDay: number;
};

/**
 * What a miner finds on average at today's network speed. Joining adds the miner's own speed to
 * the network, so the share is mine / (network + mine), never more than the whole.
 */
export function estimateMining(input: {
  myHashrate: number;
  networkHashrate: number;
  blockReward: number;
  blockSeconds: number;
}): MiningEstimate {
  const mine = Math.max(0, input.myHashrate);
  const total = Math.max(0, input.networkHashrate) + mine;
  const share = total > 0 ? mine / total : 0;
  const blocksPerDay = (86_400 / input.blockSeconds) * share;
  return { share, blocksPerDay, coinsPerDay: blocksPerDay * input.blockReward };
}
