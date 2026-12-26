"use client";

import { CircleCheck, Clock3, FileUp, RotateCcw, TriangleAlert, Upload, X } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { useNow } from "@/api/use-now";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { SupportCode } from "@/components/ui/support-code";
import { cn } from "@/utils/cn";
import { routes } from "@/configs/routes";
import { ifcProcessingApi, usageText } from "@/features/organizations/ifc-processing";

import { buildingsApi } from "../api";
import { formatBytes } from "../format";
import type { IfcCriterion } from "../ifc-precheck";
import { useIfcPrecheck } from "../use-ifc-precheck";
import { uploadSteps, useIfcUploadFlow } from "../use-ifc-upload-flow";

function Stepper({ completed, running, failedStep }: { completed: number; running: boolean; failedStep: number | null }) {
  return <ol className="ifc-steps" aria-label="Các bước tải IFC">
    {uploadSteps.map((step, index) => {
      // The process endpoint accepts a job. Only the progress panel knows when it finishes.
      const pending = step.id === "process" && completed === uploadSteps.length;
      const state = failedStep === index ? "error" : pending ? "pending" : index < completed ? "done" : index === completed && running ? "active" : index === completed ? "current" : "todo";
      return <li key={step.id} data-state={state} aria-current={state === "active" || state === "current" || state === "pending" ? "step" : undefined}>
        <span className="ifc-step-dot" aria-hidden="true">{state === "pending" ? <Clock3 size={14} /> : state === "done" ? <CircleCheck size={14} /> : state === "error" ? <X size={12} /> : state === "active" ? <Spinner size={14} /> : index + 1}</span>
        <span className="ifc-step-label">{state === "pending" ? "Chờ kết quả" : step.label}<span className="ops-sr-only">{state === "done" ? " (đã xong)" : state === "error" ? " (lỗi)" : state === "active" ? " (đang chạy)" : ""}</span></span>
      </li>;
    })}
  </ol>;
}

/**
 * The public "is this file good enough" list: filled in by the in-browser check before upload, and by the server's
 * check of the processed model afterwards (`qaCriteria`).
 */
export function IfcCriteriaList({ items, label = "Kết quả kiểm tra tệp", testId = "ifc-criteria" }: { items: Array<Pick<IfcCriterion, "label" | "passed" | "blocking" | "detail"> & { id: string }>; label?: string; testId?: string }) {
  return <ul className="ifc-criteria" aria-label={label} data-testid={testId}>
    {items.map((item) => {
      const state = item.passed ? "pass" : item.blocking ? "fail" : "warn";
      return <li key={item.id} data-state={state}>
        <span aria-hidden="true">{state === "pass" ? <CircleCheck size={14} /> : state === "fail" ? <X size={14} /> : <TriangleAlert size={14} />}</span>
        <span><strong>{item.label}</strong><span className="ops-sr-only">{state === "pass" ? " (đạt)" : state === "fail" ? " (không đạt)" : " (cần lưu ý)"}</span> · {item.detail}</span>
      </li>;
    })}
  </ul>;
}

function runningText(completed: number) {
  if (completed >= 4) return "Đang gửi yêu cầu xử lý…";
  if (completed >= 3) return "Đang xác nhận tệp với máy chủ…";
  return "Đang chuẩn bị tải lên…";
}

/**
 * Figma "Tải IFC (modal)": dropzone · revision label · 5-step progress inside the modal. Chọn tệp → Kiểm tra (SHA-256) →
 * Tải lên (signed PUT, progress) → Xác nhận (upload-complete) → Xử lý (process). Retry resumes from the failed step with the
 * same Idempotency-Key; another file starts a new intent. The modal cannot be dismissed while a step runs.
 */
export function IfcUploadModal({ open, onOpenChange, accessToken, buildingId, onRevisionChanged }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accessToken: string | null;
  buildingId: string;
  onRevisionChanged: (revisionId: string, phase: "uploaded" | "processing", jobId?: string) => void;
}) {
  const flow = useIfcUploadFlow({ accessToken, buildingId, onRevisionChanged });
  const progressId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { file, versionLabel, status, completed, progress, error, notice } = flow;
  const running = status === "running";
  const now = useNow(Boolean(error?.retryAt));
  const waitSeconds = error?.retryAt ? Math.max(0, Math.ceil((error.retryAt - now) / 1000)) : 0;

  // Checked in the browser before anything is sent: first the file kind and IFC version, then the model's content.
  // The size limit is the server's; while it is unknown (or unreadable) the browser check falls back to its own ceiling.
  const limits = useAsyncData("ifc-upload-limits", (signal) => buildingsApi.ifcUploadLimits(accessToken as string, signal), open && Boolean(accessToken));
  const precheck = useIfcPrecheck(file, limits.data?.maxBytes);
  // BE#219: how many processing runs the Organization has left today. Advisory only; the server decides when the run is requested.
  const quota = useAsyncData("ifc-processing-usage", (signal) => ifcProcessingApi.myUsage(accessToken as string, signal), open && Boolean(accessToken));
  // 409 IFC_ORG_JOB_RUNNING names the run that holds the Organization's slot; two small reads turn it into the Building to open.
  const runningJobId = error?.runningJobId;
  const runningBuilding = useAsyncData(`ifc-running-job:${runningJobId ?? ""}`, async (signal) => {
    const detail = await buildingsApi.getJob(accessToken as string, runningJobId as string, signal);
    return (await buildingsApi.getRevision(accessToken as string, detail.job.revisionId, signal)).buildingId;
  }, Boolean(accessToken && runningJobId));
  const checked = precheck.phase === "done" ? precheck.result : null;
  const fileProblem = checked?.stage === "header" ? checked.problem : null;
  const criteria = checked?.stage === "content" ? checked.criteria : null;
  const contentBlocked = checked?.stage === "content" && checked.status === "blocked";
  const fileReady = precheck.phase === "unreadable" || checked?.status === "passed";
  const labelTooLong = versionLabel.trim().length > 100;
  const canStart = Boolean(accessToken && file && fileReady && versionLabel.trim() && !labelTooLong);
  const locked = running || status === "done";
  const blockedRetry = status === "error" && Boolean(error) && ((error?.retryAt ? waitSeconds > 0 : false) || (!error?.retryable && !error?.restart));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canStart && !locked && !blockedRetry) void flow.start();
  };
  const close = (next: boolean) => {
    if (running) return;
    if (!next && status === "done") flow.reset();
    onOpenChange(next);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (locked) return;
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) flow.setFile(dropped);
  };

  const startLabel = status === "error" ? (error?.restart ? "Bắt đầu lại" : error?.fileStored ? "Gửi lại yêu cầu xử lý" : "Thử lại") : "Tải lên và xử lý";

  return <Modal open={open} onOpenChange={close} size="md" title="Tải IFC mới" description="Mỗi lần tải tạo một bản IFC mới. Tệp được kiểm tra ngay trên máy bạn rồi tải thẳng lên kho lưu trữ." data-testid="ifc-upload-modal"
    footer={<>
      {status === "done" ? <>
        <Button type="button" variant="secondary" onClick={() => { flow.reset(); quota.reload(); }}><FileUp size={16} aria-hidden="true" />Tải IFC khác</Button>
        <Button type="button" onClick={() => close(false)}>Xem tiến trình</Button>
      </> : <>
        <Button type="button" variant="ghost" onClick={() => close(false)} disabled={running}>Hủy</Button>
        <Button type="submit" form="ifc-upload-form" disabled={!canStart || running || blockedRetry}>
          {running ? <Spinner size={16} /> : status === "error" ? <RotateCcw size={16} aria-hidden="true" /> : <Upload size={16} aria-hidden="true" />}{running ? "Đang xử lý…" : startLabel}{waitSeconds > 0 && ` (còn ${waitSeconds} giây)`}
        </Button>
      </>}
    </>}>
    <form id="ifc-upload-form" onSubmit={submit} className="ops-stack" noValidate>
      <div className={cn("ifc-dropzone", dragging && "is-dragging", file && fileReady && "has-file")} data-disabled={locked || undefined} onDragOver={(event) => { event.preventDefault(); if (!locked) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
        <input ref={fileInput} type="file" accept=".ifc" className="ops-sr-only" disabled={locked} data-focus-target aria-label="Chọn tệp IFC" onChange={(event) => flow.setFile(event.target.files?.[0] ?? null)} />
        <span className="ifc-dropzone-icon" aria-hidden="true"><Upload size={18} /></span>
        {file && !fileProblem ? <>
          <strong>{file.name}</strong>
          <span>{formatBytes(file.size)}{!locked && <> · <button type="button" className="ifc-dropzone-link" onClick={() => fileInput.current?.click()}>chọn tệp khác</button></>}</span>
        </> : <>
          <strong>Kéo thả tệp .ifc vào đây</strong>
          <span>hoặc <button type="button" className="ifc-dropzone-link" disabled={locked} onClick={() => fileInput.current?.click()}>bấm để chọn tệp</button> · chỉ nhận .ifc không rỗng</span>
        </>}
        {fileProblem && <span className="ops-field-error" role="alert">{fileProblem}</span>}
      </div>

      {quota.data && !quota.loading && quota.error === undefined && status !== "done" && <p className="ops-muted" data-testid="ifc-quota" role={quota.data.remaining <= 0 ? "alert" : undefined}>{usageText(quota.data)}</p>}
      {!file && <p className="ops-muted" data-testid="ifc-requirements">Tệp hợp lệ: mô hình kiến trúc IFC2x3, IFC4 hoặc IFC4x3, có tầng, phòng, cửa, tường hoặc sàn. Tệp được kiểm tra ngay trên máy bạn; tệp không đạt sẽ không được tải lên.</p>}
      {precheck.phase === "checking" && <div className="ops-progress-row" role="status">
        <label htmlFor={`${progressId}-check`}>Đang kiểm tra nội dung tệp</label>
        <progress id={`${progressId}-check`} max={100} value={Math.round(precheck.fraction * 100)} />
        <span aria-hidden="true">{Math.round(precheck.fraction * 100)}%</span>
      </div>}
      {criteria && !locked && <><p className="ops-field-hint">Nguồn: quét sơ bộ trong trình duyệt (STEP/1). Cửa là ứng viên; cần xác nhận lối thoát sau xử lý.</p><IfcCriteriaList items={criteria} /></>}
      {contentBlocked && !locked && <Alert tone="danger" title="Tệp chưa đủ điều kiện để tải lên">Mô hình thiếu các mục đánh dấu không đạt ở trên. Hãy sửa trong phần mềm thiết kế, xuất lại IFC rồi chọn tệp mới. Tệp này chưa được gửi đi.</Alert>}

      <Field label="Tên bản IFC" required error={labelTooLong ? "Tên bản IFC tối đa 100 ký tự." : undefined}>
        {(p) => <Input {...p} maxLength={120} value={versionLabel} disabled={locked} placeholder="VD: Bản IFC tháng 10 — tối đa 100 ký tự" onChange={(event) => flow.setVersionLabel(event.target.value)} />}
      </Field>

      <Stepper completed={completed} running={running} failedStep={status === "error" && error ? error.step : null} />

      {running && progress && <div className="ops-progress-row">
        <label htmlFor={progressId}>{progress.stage === "hash" ? "Đang kiểm tra tệp" : "Đang tải lên kho lưu trữ"}</label>
        <progress id={progressId} max={100} value={Math.round(progress.fraction * 100)} />
        <span aria-hidden="true">{Math.round(progress.fraction * 100)}%</span>
      </div>}
      {running && !progress && <p className="ops-muted" role="status">{runningText(completed)}</p>}

      {status === "error" && error && <Alert tone="danger" title={error.fileStored ? "IFC đã lưu, nhưng chưa gửi được xử lý" : "Tải lên chưa hoàn tất"}>
        {error.message}
        {error.retryable && !error.restart && !error.fileStored && " Nội dung bạn đã chọn được giữ nguyên; thử lại sẽ tiếp tục đúng yêu cầu cũ, không tạo bản trùng."}
        {waitSeconds > 0 && ` Hệ thống yêu cầu chờ ${waitSeconds} giây trước khi thử lại.`}
        {runningJobId && runningBuilding.data && <span className="block mt-2"><Link href={`${routes.workspaceBuildings}/${runningBuilding.data}?tab=ifc`} data-testid="ifc-running-job-link">Xem mô hình đang xử lý</Link></span>}
        <SupportCode code={error.code} />
      </Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
      {status === "done" && <Alert tone="info" title="Đã gửi xử lý IFC">Tệp đã tải lên. Chọn “Xem tiến trình” để theo dõi kết quả dựng mô hình. Bạn không cần tải lại tệp.</Alert>}
      {running && <p className="ops-muted"><Button type="button" size="sm" variant="quiet" onClick={flow.cancel}>Hủy tải lên</Button></p>}
    </form>
  </Modal>;
}
