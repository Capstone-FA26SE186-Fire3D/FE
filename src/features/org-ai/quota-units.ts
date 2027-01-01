import { isTokenUnit, tokenBalances } from "@/features/billing/token-quota";
import type { AiQuotaUnitBalance } from "@/features/billing/types";

import type { AiOperationLimit, AiLimits, TraineeAiQuota } from "./types";

/** Fail closed even if an older server still reports canSubmit for a retired policy. */
export function tokenLimits(limits: AiLimits): AiLimits {
  return { ...limits, items: limits.items.map((item) => isTokenUnit(item.quotaUnit) ? item : {
    ...item, policyActive: false, canSubmit: false, quotaUnit: null, availableUnits: 0, estimatedReserve: null,
  }) };
}

export function traineeTokenQuota(quota: TraineeAiQuota): TraineeAiQuota {
  return isTokenUnit(quota.quotaUnit) ? quota : {
    ...quota, policyActive: false, canSubmit: false, quotaUnit: null, estimatedReserve: null,
    dailyUnits: null, usedUnits: 0, reservedUnits: 0, remainingUnits: 0,
  };
}

export type UnitInUse = { balance: AiQuotaUnitBalance; operations: string[] };

export function splitUnits(units: AiQuotaUnitBalance[], limits: AiOperationLimit[] | undefined): { inUse: UnitInUse[]; unused: AiQuotaUnitBalance[] } {
  const balances = tokenBalances(units);
  const operations = (limits ?? []).filter((item) => item.policyActive && isTokenUnit(item.quotaUnit)).map((item) => item.operation);
  if (!operations.length) return { inUse: [], unused: balances };
  if (!balances.length) balances.push({ quotaUnit: "tokens", granted: 0, reserved: 0, consumed: 0, expired: 0, available: 0, scheduled: 0 });
  return { inUse: balances.map((balance) => ({ balance, operations })), unused: [] };
}
