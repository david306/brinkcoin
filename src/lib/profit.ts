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
