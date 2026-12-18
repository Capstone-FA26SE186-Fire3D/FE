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
type ConfirmationProps = { accessToken: string; buildingId: string; revisionId: string; refreshKey?: string };
export function FacilityConfirmationPanel(props: ConfirmationProps) {
  return <ConfirmationEditor key={`${props.accessToken}:${props.buildingId}:${props.revisionId}`} {...props} />;
}

function ConfirmationEditor({ accessToken, buildingId, revisionId, refreshKey = "" }: ConfirmationProps) {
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
  return <section className="ops-stack" aria-label="Đối chiếu thông tin cơ sở" data-testid="facility-confirmation">
    <h3>Đối chiếu và xác nhận thông tin cơ sở</h3>
    {view.loading && !data && <p role="status">Đang đọc thông tin đối chiếu…</p>}
    {(view.error !== undefined || error !== undefined) && <Alert tone="warning" title="Cần tải lại thông tin đối chiếu" action={<Button variant="secondary" onClick={view.reload}>Tải lại</Button>}>{describeApiError(error ?? view.error, "Chưa thể xác nhận. Hãy kiểm tra phiên bản mới nhất rồi thử lại.")}</Alert>}
    {data && <>
      <div className="ops-form-grid">
        <div><strong>Khai báo của cơ sở · bản {data.buildingVersion}</strong><p>{data.declaration.buildingType ?? "Chưa phân loại"} · {data.declaration.totalFloors} tầng · {data.declaration.floorAreaSquareMeters == null ? "Chưa khai báo diện tích" : `${data.declaration.floorAreaSquareMeters} m²`}</p></div>
        <div><strong>Kết quả đọc IFC · lượt {data.sourceAttemptId ?? "chưa có"}</strong><p>{!data.ifcReading ? "Chưa có kết quả hình học được chấp nhận cho bản IFC này." : !readingCounts ? "Mô hình cũ chưa có thống kê nguồn có phiên bản; số lượng chưa xác định." : "Nguồn: worker · số lượng thực thể trong toàn bộ IFC, cần đối chiếu với khai báo và mô hình 3D."}</p>{readingCounts && <dl>{Object.entries(inventoryLabels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{typeof readingCounts[key] === "number" ? String(readingCounts[key]) : "Chưa xác định"}</dd></div>)}</dl>}</div>
      </div>
      <p role="status" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{data.current ? `Đã xác nhận bởi ${data.current.actorId} lúc ${formatDateTime(data.current.confirmedAt)}. Lý do: ${data.current.reason}` : "Chưa có xác nhận còn hiệu lực cho dữ liệu hiện tại."}</p>
      {error instanceof ApiError && error.status === 412 && <p role="status">Thông tin đã thay đổi. Hãy đối chiếu bản mới bên trên rồi bấm xác nhận lại.</p>}
      <Field label="Lý do xác nhận / ghi nhận chênh lệch" error={reasonError}>{(props) => <Textarea {...props} value={reason} disabled={busy} maxLength={2000} onChange={(event) => { setPending(null); intent.done(); setError(undefined); setReason(event.target.value); }} />}</Field>
      {!hasSourceCounts && data.ifcReading && <Alert tone="warning" title="Chưa có đủ thống kê nguồn IFC">Lượt xử lý cũ chưa cung cấp đầy đủ số lượng thực thể có phiên bản. Cần xử lý IFC bằng phiên bản mới trước khi xác nhận; dữ liệu khai báo vẫn được giữ.</Alert>}
      <div><Button disabled={busy || view.loading || view.error !== undefined || !canSubmit || !reason.trim()} onClick={() => void confirm()}>{busy ? "Đang xác nhận…" : "Xác nhận thông tin đã đối chiếu"}</Button></div>
      <p className="ops-field-hint">Xác nhận gắn với bản IFC và lượt xử lý đang chọn, không tự thay đổi khai báo. Thay đổi khai báo hoặc nguồn IFC yêu cầu xác nhận lại; xác nhận này không thay thế thẩm định hay quyền phát hành.</p>
      {data.history.length > 0 && <details><summary>Lịch sử xác nhận ({data.history.length})</summary><ul>{data.history.map((item) => <li key={item.id} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{formatDateTime(item.confirmedAt)} · {item.actorId} · {item.reason} · revision {item.sourceRevisionId} · lượt {item.sourceAttemptId} · {item.isCurrent ? "Còn hiệu lực" : "Lịch sử"}</li>)}</ul></details>}
    </>}
  </section>;
}
