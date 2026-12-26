"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/api/types/common";
import { useAsyncData } from "@/api/use-async-data";
import { useIdempotencyKey } from "@/api/idempotency";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { buildingsApi } from "../api";
import { describeApiError, formatDateTime } from "../format";
import { inventoryLabels } from "../ifc-inventory";

/** Mount with a context key: a response for another session/revision cannot replace this confirmation. */
type ConfirmationProps = { accessToken: string; buildingId: string; revisionId: string; categoryLabel: (code: string | null) => string; refreshKey?: string };
export function FacilityConfirmationPanel(props: ConfirmationProps) {
  return <ConfirmationEditor key={`${props.accessToken}:${props.buildingId}:${props.revisionId}`} {...props} />;
}

function ConfirmationEditor({ accessToken, buildingId, revisionId, categoryLabel, refreshKey = "" }: ConfirmationProps) {
  const view = useAsyncData(`facility:${accessToken}:${buildingId}:${revisionId}:${refreshKey}`, (signal) => buildingsApi.facilityConfirmations(accessToken, buildingId, revisionId, signal), true, { keepPrevious: false });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<unknown>();
  const intent = useIdempotencyKey();
  const [pending, setPending] = useState<{ input: { sourceRevisionId: string; sourceAttemptId: string; reason: string }; etag: string; key: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const reasonError = error instanceof ApiError ? error.fieldMessage("reason") : undefined;
  const data = view.data?.buildingId === buildingId && view.data.revisionId === revisionId ? view.data : undefined;
  const readingCounts = data?.ifcReading?.counts && typeof data.ifcReading.counts === "object" ? data.ifcReading.counts as Record<string, unknown> : null;
  const hasSourceCounts = Boolean(readingCounts && Object.keys(inventoryLabels).every((key) => typeof readingCounts[key] === "number" && Number.isSafeInteger(readingCounts[key]) && Number(readingCounts[key]) >= 0));
  const canSubmit = Boolean(pending || (data?.sourceAttemptId && data.ifcReading && hasSourceCounts && data.etag));
  const confirm = async () => {
    if (!canSubmit || !reason.trim() || saving.current) return;
    let request = pending;
    if (!request) {
      if (!data?.sourceAttemptId || !data.etag) return;
      const input = { sourceRevisionId: revisionId, sourceAttemptId: data.sourceAttemptId, reason: reason.trim() };
      request = { input, etag: data.etag, key: intent.keyFor(input) };
      setPending(request);
    }
    saving.current = true; setBusy(true); setError(undefined);
    try {
      await buildingsApi.confirmFacility(accessToken, buildingId, request.input, request.etag, request.key);
      if (!alive.current) return;
      setPending(null); intent.done(); setReason(""); view.reload();
    } catch (cause) {
      if (!alive.current) return;
      // A definitive rejection permits a new comparison. Ambiguous network/5xx
      // failures retain the original payload, ETag and key even if GET has moved on.
      if (cause instanceof ApiError && cause.status < 500 && cause.status !== 408) { setPending(null); intent.done(); }
      setError(cause); view.reload();
    } finally { if (alive.current) { saving.current = false; setBusy(false); } }
  };
  return <section className="ops-stack bd-compare" aria-label="Đối chiếu thông tin cơ sở" data-testid="facility-confirmation">
    <h3>Đối chiếu thông tin cơ sở</h3>
    {view.loading && !data && <p role="status">Đang đọc thông tin đối chiếu…</p>}
    {(view.error !== undefined || error !== undefined) && <Alert tone="warning" title="Cần tải lại thông tin đối chiếu" action={<Button variant="secondary" onClick={view.reload}>Tải lại</Button>}>{describeApiError(error ?? view.error, "Chưa thể xác nhận. Hãy kiểm tra phiên bản mới nhất rồi thử lại.")}</Alert>}
    {data && <>
      <div className="bd-compare-grid">
        <div>
          <strong>Cơ sở khai báo</strong>
          <dl>
            <div><dt>Loại công trình</dt><dd>{categoryLabel(data.declaration.buildingType) || "Chưa phân loại"}</dd></div>
            <div><dt>Số tầng</dt><dd>{data.declaration.totalFloors}</dd></div>
            <div><dt>Tổng diện tích sàn</dt><dd>{data.declaration.floorAreaSquareMeters == null ? "Chưa khai báo diện tích" : `${data.declaration.floorAreaSquareMeters.toLocaleString("vi-VN")} m²`}</dd></div>
          </dl>
        </div>
        <div>
          <strong>Mô hình IFC</strong>
          {!data.ifcReading ? <p>Chưa có kết quả xử lý để đối chiếu.</p> : !readingCounts ? <p>Chưa có số liệu thống kê từ mô hình.</p> :
            <dl>{Object.entries(inventoryLabels).map(([key, label]) => {
              const count = readingCounts[key];
              return <div key={key}><dt>{label}</dt><dd>{typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count.toLocaleString("vi-VN") : "Chưa xác định"}</dd></div>;
            })}</dl>}
        </div>
      </div>
      {data.current && <p role="status" className="bd-compare-note">Đã xác nhận lúc {formatDateTime(data.current.confirmedAt)}. Lý do: {data.current.reason}</p>}
      {error instanceof ApiError && error.status === 412 && <p role="status">Thông tin đã thay đổi. Hãy đối chiếu bản mới bên trên rồi bấm xác nhận lại.</p>}
      {!hasSourceCounts && data.ifcReading && <Alert tone="warning" title="Chưa thể xác nhận">Cần xử lý IFC bằng phiên bản mới để có đủ số liệu đối chiếu. Thông tin đã khai báo vẫn được giữ.</Alert>}
      {canSubmit && <>
        {!data.current && <p role="status" className="ops-field-hint">Chưa có xác nhận còn hiệu lực cho dữ liệu hiện tại.</p>}
        <Field label="Lý do xác nhận / ghi nhận chênh lệch" required error={reasonError}>
          {(props) => <Textarea {...props} value={reason} disabled={busy} maxLength={2000} onChange={(event) => { setPending(null); intent.done(); setError(undefined); setReason(event.target.value); }} />}
        </Field>
        <div><Button disabled={busy || view.loading || view.error !== undefined || !reason.trim()} onClick={() => void confirm()}>{busy ? "Đang xác nhận…" : "Xác nhận thông tin đã đối chiếu"}</Button></div>
        <p className="ops-field-hint">Xác nhận chỉ áp dụng cho lần xử lý này, không sửa khai báo hoặc thay thế thẩm định. Nếu đổi thông tin hay bản IFC, bạn cần xác nhận lại.</p>
      </>}
      {data.history.length > 0 && <details>
        <summary>Lịch sử xác nhận ({data.history.length})</summary>
        <ul>{data.history.map((item) => <li key={item.id} className="bd-compare-note">
          {formatDateTime(item.confirmedAt)} · {item.isCurrent ? "Còn hiệu lực" : "Lịch sử"} · {item.reason}
          <details><summary>Mã đối chiếu</summary>Mã người xác nhận {item.actorId} · Mã bản IFC {item.sourceRevisionId} · Mã lượt xử lý {item.sourceAttemptId}</details>
        </li>)}</ul>
      </details>}
      <details>
        <summary>Thông tin cho bộ phận hỗ trợ</summary>
        <p>Khai báo · bản {data.buildingVersion}</p>
        <p>Mã bản IFC · {revisionId}</p>
        {data.sourceAttemptId && <p>Mã lượt xử lý · {data.sourceAttemptId}</p>}
        {data.current && <p>Mã người xác nhận · {data.current.actorId}</p>}
      </details>
    </>}
  </section>;
}
