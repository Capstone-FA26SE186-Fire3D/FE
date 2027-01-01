import { formatQuota } from "@/features/billing/format";
import { isTokenUnit } from "@/features/billing/token-quota";
import { isInFlight } from "./labels";
import type { AiRequest } from "./types";

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

export const TOKEN_EXPLANATION = "Mức tính gồm token đầu vào và đầu ra. Lịch sử và dữ liệu công cụ chỉ tốn token khi gửi cho mô hình. Mở lại lịch sử miễn phí. Phần tạm giữ chưa dùng được trả lại khi chốt.";

/** Settlement is authoritative. Technical model usage and result type do not determine the charge. */
export function requestUsage(request: Pick<AiRequest, "status" | "reservedUnits" | "consumedUnits" | "quotaUnit">) {
  const { status, reservedUnits, consumedUnits, quotaUnit } = request;
  if (!isTokenUnit(quotaUnit)) {
    const label = quotaUnit?.trim() ? "Hạn mức cũ" : "Chưa có số liệu";
    return { reserved: null, charged: label, unused: null, label, summary: status === "NeedsReconcile" ? `${label} · Chờ đối soát` : label };
  }
  const reserved = count(reservedUnits) ? formatQuota(reservedUnits, quotaUnit) : null;
  if (isInFlight(status) || status === "NeedsReconcile") {
    const label = reserved ? `Tạm giữ ${reserved}` : "Chưa chốt";
    return { reserved, charged: "Chưa chốt", unused: null, label, summary: `${label} · ${status === "NeedsReconcile" ? "Chờ đối soát" : "Đang xử lý"}` };
  }
  // Failed releases the reservation. Older responses omit consumedUnits in this state.
  const units = status === "Failed" && consumedUnits == null ? 0 : consumedUnits;
  if (!count(units)) {
    return { reserved, charged: "Chưa có số liệu", unused: null, label: "Chưa có số liệu", summary: "Chưa có số liệu sử dụng" };
  }
  const charged = formatQuota(units, quotaUnit);
  const unused = count(reservedUnits) && reservedUnits > units ? formatQuota(reservedUnits - units, quotaUnit) : null;
  const label = units === 0 ? "Không trừ hạn mức" : `Đã tính ${charged}`;
  return { reserved, charged, unused, label, summary: unused ? `${label} · Trả lại ${unused}` : label };
}

/** Only the admin endpoint exposes this report. Reject malformed counters instead of inferring zero. */
export function modelTokenCounts(report: unknown) {
  if (!report || typeof report !== "object" || Array.isArray(report)) return null;
  const { inputTokens, outputTokens } = report as Record<string, unknown>;
  if (!count(inputTokens) || !count(outputTokens)) return null;
  return { inputTokens, outputTokens };
}
