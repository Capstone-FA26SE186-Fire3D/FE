import { ADMIN_AI_OPERATIONS, type CreateAiPolicyInput } from "./types";

export type Form = { operation: string; reserveUnits: string; maxInputChars: string; maxSources: string; dailyUnits: string; effectiveFrom: string; effectiveUntil: string };
export type Errors = Partial<Record<keyof Form, string>>;

const wholeNumber = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

/** Same bounds the controller enforces; values are never preset: an empty field stays empty until an admin decides. */
export function validatePolicy(form: Form): { errors: Errors; input?: CreateAiPolicyInput } {
  const errors: Errors = {};
  if (!(ADMIN_AI_OPERATIONS as readonly string[]).includes(form.operation)) errors.operation = "Chọn thao tác.";
  const reserve = wholeNumber(form.reserveUnits);
  if (!(reserve >= 1 && reserve <= 100_000_000)) errors.reserveUnits = "Số nguyên từ 1 đến 100.000.000.";
  const maxChars = wholeNumber(form.maxInputChars);
  if (!(maxChars >= 1 && maxChars <= 20_000)) errors.maxInputChars = "Số nguyên từ 1 đến 20.000.";
  const maxSources = wholeNumber(form.maxSources);
  if (!(maxSources >= 1 && maxSources <= 100)) errors.maxSources = "Số nguyên từ 1 đến 100.";
  // TraineeAnswer has no billing grant: each Trainee gets `dailyUnits` per day, at least one reservation.
  const trainee = form.operation === "TraineeAnswer";
  const daily = wholeNumber(form.dailyUnits);
  if (trainee && !(daily >= 1 && daily <= 100_000_000)) errors.dailyUnits = "Số nguyên từ 1 đến 100.000.000.";
  else if (trainee && reserve >= 1 && daily < reserve) errors.dailyUnits = "Hạn mức ngày phải đủ cho ít nhất một yêu cầu.";
  const from = form.effectiveFrom ? new Date(form.effectiveFrom).getTime() : null;
  const until = form.effectiveUntil ? new Date(form.effectiveUntil).getTime() : null;
  if (from !== null && Number.isNaN(from)) errors.effectiveFrom = "Thời điểm không hợp lệ.";
  if (until !== null && Number.isNaN(until)) errors.effectiveUntil = "Thời điểm không hợp lệ.";
  if (until !== null && !Number.isNaN(until) && until <= (from ?? Date.now())) errors.effectiveUntil = "Phải sau thời điểm bắt đầu hiệu lực.";
  if (Object.keys(errors).length > 0) return { errors };
  return {
    errors,
    input: {
      operation: form.operation, quotaUnit: "tokens", reserveUnits: reserve, maxInputChars: maxChars, maxSources, ...(trainee ? { dailyUnits: daily } : {}),
      ...(from !== null ? { effectiveFrom: new Date(from).toISOString() } : {}), ...(until !== null ? { effectiveUntil: new Date(until).toISOString() } : {}),
    },
  };
}
