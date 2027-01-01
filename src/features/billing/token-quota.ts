import type { AiQuotaUnitBalance } from "./types";

export function isTokenUnit(unit: string | null | undefined): boolean {
  return unit?.trim().toLowerCase() === "tokens";
}

/** Only live balances. Never reinterpret units on historical receipts or ledger entries. */
export function tokenBalances(units: AiQuotaUnitBalance[]) {
  return units.filter((unit) => isTokenUnit(unit.quotaUnit));
}

export function tokenUsage({ consumed, granted }: AiQuotaUnitBalance) {
  return { used: consumed, percent: granted > 0 ? Math.min(100, Math.round((consumed / granted) * 100)) : 0 };
}
