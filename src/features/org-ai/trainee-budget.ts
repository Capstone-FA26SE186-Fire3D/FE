import { tokenCosts } from "@/features/billing/token-pricing";

export const TRAINEE_TOKEN_SUGGESTION = 8_000;

/** Optional calculator fields only. Zero is a real cap, blank means not supplied. */
export function traineeBudget(mode: "service" | "test", source: string, platform: string) {
  const vnd = (raw: string) => /^\d+$/.test(raw.trim()) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
  const value = vnd(source);
  if (value === null) return null;
  if (mode === "test") return value;
  const share = Math.floor(value / 20);
  if (!platform.trim()) return share;
  const limit = vnd(platform);
  return limit === null ? null : Math.min(share, limit);
}

type UsageScenario = {
  activeLearners: number;
  activeDays: number;
  tokensPerLearnerDay: number;
};

/** Illustrative demand before any shared cap. Round money after pooling token usage. */
export function traineeDemand({ activeLearners, activeDays, tokensPerLearnerDay }: UsageScenario) {
  if (![activeLearners, activeDays, tokensPerLearnerDay].every((n) => Number.isSafeInteger(n) && n > 0)
    || activeDays > 31 || tokensPerLearnerDay > 100_000_000) return null;
  const daily = activeLearners * tokensPerLearnerDay;
  const monthly = daily * activeDays;
  if (!Number.isSafeInteger(monthly)) return null;
  return { daily: tokenCosts(daily), monthly: tokenCosts(monthly) };
}
