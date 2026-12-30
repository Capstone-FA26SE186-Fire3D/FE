"use client";


import { useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SkeletonRows } from "@/components/ui/skeleton";
import { billingApi } from "@/features/billing/api";
import { formatDateTime, formatNumber, formatQuota, quotaUnitLabel } from "@/features/billing/format";

import { orgAiApi } from "../api";
import { splitUnits } from "../quota-units";
import { aiErrorText, operationLabel } from "../labels";
import styles from "../org-ai.module.css";

/**
 * "Quota & giới hạn" tab of `/workspace/ai`: the organization's pooled prepaid quota (in the units the BE reports, never
 * per building, never priced by the FE) and what one request of each operation reserves now. Read-only views of
 * `GET /api/organizations/me/ai-quota` and `GET /api/ai/organization/limits`.
 */
export function AiQuotaCard({ accessToken }: { accessToken: string }) {
  const quota = useAsyncData("org-ai:quota", (signal) => billingApi.getAiQuota(accessToken, undefined, signal));
  const limits = useAsyncData("org-ai:limits", (signal) => orgAiApi.limits(accessToken, signal));
  const items = limits.data?.items ?? [];
  // Units an active policy spends first; any other unit is listed after them, marked as not usable by any AI request.
  const { inUse, unused } = splitUnits(quota.data?.units ?? [], limits.data?.items);
  const units = [...inUse.map((entry) => ({ ...entry.balance, usable: true })), ...unused.map((balance) => ({ ...balance, usable: false }))];

  return <div className={styles.grid2} data-testid="ai-quota-card">
    <section className="org-card" aria-labelledby="org-ai-quota-title">
      <h2 id="org-ai-quota-title" className="org-card-title">Hạn mức AI trả trước</h2>
      <p className="org-card-sub">Gộp từ các gói công trình và các lần nạp thêm đã thanh toán. Hết hạn mức thì yêu cầu tính phí mới bị chặn; không có nợ trả sau.</p>
      {quota.loading && !quota.data && <SkeletonRows rows={2} label="Đang tải hạn mức…" />}
      {quota.error !== undefined && !quota.data && <Alert tone="danger" title="Chưa đọc được hạn mức" action={<Button size="sm" variant="secondary" className="mt-3" onClick={quota.reload}>Thử lại</Button>}>{aiErrorText(quota.error)}</Alert>}
      {quota.data && units.length === 0 && <p className="org-card-sub">Tổ chức chưa có hạn mức AI.</p>}
      <div className="org-stack-sm">
        {units.map((unit) => <div key={unit.quotaUnit} className="org-sub-card" data-testid={unit.usable ? "ai-rail-quota" : "ai-rail-quota-unused"}>
          <span className="org-meta">{unit.usable ? "Còn lại" : "Không dùng được"}</span>
          <p className="org-big">{formatQuota(unit.available, null)}</p>
          <p style={{ margin: 0 }}>{quotaUnitLabel(unit.quotaUnit)}</p>
          <dl className={styles.meta} style={{ marginTop: 10 }}>
            <dt>Đã cấp</dt><dd>{formatNumber(unit.granted)}</dd>
            <dt>Đang tạm trừ</dt><dd>{formatNumber(unit.reserved)}</dd>
            <dt>Đã dùng</dt><dd>{formatNumber(unit.consumed)}</dd>
            {unit.expired > 0 && <><dt>Đã hết hạn</dt><dd>{formatNumber(unit.expired)}</dd></>}
            {unit.scheduled > 0 && <><dt>Sắp hiệu lực</dt><dd>{formatNumber(unit.scheduled)}</dd></>}
          </dl>
          {!unit.usable && <p className={styles.dim} style={{ margin: "8px 0 0" }}>Không chính sách AI nào trừ theo đơn vị này, nên số này không dùng được cho câu hỏi hay đề xuất kịch bản.</p>}
        </div>)}
      </div>
      {quota.data && <p className={styles.dim} style={{ marginTop: 10 }}>Số liệu lúc {formatDateTime(quota.data.asOf)}.</p>}
    </section>

    <section className="org-card" aria-labelledby="org-ai-limits-title">
      <h2 id="org-ai-limits-title" className="org-card-title">Giới hạn theo chính sách</h2>
      <p className="org-card-sub">Chọn chế độ hoặc nhập nội dung chưa dùng hạn mức. Khi gửi, hệ thống tạm giữ theo từng chế độ rồi chốt mức sử dụng và trả lại phần dư.</p>
      {limits.loading && !limits.data && <SkeletonRows rows={2} label="Đang tải giới hạn…" />}
      {limits.error !== undefined && !limits.data && <Alert tone="danger" title="Chưa đọc được giới hạn" action={<Button size="sm" variant="secondary" className="mt-3" onClick={limits.reload}>Thử lại</Button>}>{aiErrorText(limits.error)}</Alert>}
      {limits.data && items.length === 0 && <p className="org-card-sub">Chưa có chính sách AI đang hiệu lực.</p>}
      <div className="org-stack-sm">
        {items.map((item) => <div key={item.operation} className="org-sub-card" data-testid="ai-limit-row" data-operation={item.operation}>
          <h3>{operationLabel(item.operation)}</h3>
          {!item.policyActive
            ? <p>Chưa có chính sách đang hiệu lực; yêu cầu loại này sẽ không được gửi.</p>
            : <dl className={styles.meta} style={{ marginTop: 8 }}>
              <dt>Tạm giữ khi gửi</dt><dd>{item.estimatedReserve != null ? formatQuota(item.estimatedReserve, item.quotaUnit ?? undefined) : "—"}</dd>
              <dt>Cách tính</dt><dd>{item.quotaUnit === "tokens" ? "Token đầu vào và đầu ra" : item.quotaUnit === "requests" ? "Theo lượt yêu cầu" : quotaUnitLabel(item.quotaUnit)}</dd>
              <dt>Đầu vào tối đa</dt><dd>{item.maxInputChars ? `${formatNumber(item.maxInputChars)} ký tự` : "—"}</dd>
              <dt>Nguồn tối đa</dt><dd>{item.maxSources ? formatNumber(item.maxSources) : "—"}</dd>
              <dt>Có thể gửi</dt><dd>{item.canSubmit ? "Có" : "Không, số dư thấp hơn mức tạm giữ"}</dd>
            </dl>}
        </div>)}
      </div>
    </section>
  </div>;
}
