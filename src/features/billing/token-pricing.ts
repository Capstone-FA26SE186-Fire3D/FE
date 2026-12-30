/** Admin suggestions in whole VND, before tax. Never applied to a stored quote or a legacy unit. */
export const TOKEN_TOP_UPS = [
  { tokens: 100_000, amount: 29_000 },
  { tokens: 500_000, amount: 119_000 },
  { tokens: 1_000_000, amount: 219_000 },
] as const;

export function includedTokens(months: string) {
  return months === "6" ? 100_000 : months === "12" ? 250_000 : null;
}

// Illustrative Gemini 3.6 Flash global rates from 2027-01-01, not a gateway invoice.
// https://cloud.google.com/model-garden/pricing
const FX = 27_000;
const INPUT_USD = 1.5;
const OUTPUT_USD = 7.5;
const RESERVE = 1.2;

/** Context and tool tokens are already included. Only external tool fees are added separately. */
export function tokenCosts(tokens: number) {
  const estimate = (outputShare: number, toolsPerMillion: number) => {
    const model = (INPUT_USD * (1 - outputShare) + OUTPUT_USD * outputShare) * FX;
    return Math.round(tokens / 1_000_000 * (model * RESERVE + toolsPerMillion));
  };
  return { typical: estimate(0.2, 10_000), heavy: estimate(0.4, 40_000) };
}

export function topUpEstimate(unit: string | undefined, quantity: string, price: string) {
  if (unit !== "tokens" || !/^\d+$/.test(quantity.trim()) || !/^\d+$/.test(price.trim())) return null;
  const tokens = Number(quantity);
  const amount = Number(price);
  if (!Number.isSafeInteger(tokens) || !Number.isSafeInteger(amount) || tokens <= 0 || amount <= 0) return null;
  const cost = tokenCosts(tokens);
  return { typical: amount - cost.typical, heavy: amount - cost.heavy };
}
