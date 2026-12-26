"use client";

import { Gamepad2 } from "lucide-react";
import { useIdempotencyKey } from "@/api/idempotency";
import { Alert } from "@/components/ui/alert";
import { Modal } from "@/components/ui/dialog";
import { describeError } from "@/features/scenarios/version-readiness";
import { useState } from "react";

import { invalidateAsyncData, useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { buildingJourneyTag } from "@/features/buildings/building-journey";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import { PreviewButton } from "@/features/scenarios/web-preview/preview-button";
import "@/features/scenarios/components/versions/versions.css";

/** Scoped to one saved draft revision. Never infer the snapshot from the newest item in the list. */
export function EditorPreviewAction({ accessToken, buildingId, scenarioId, draftId, draftNumber, etag, saved }: {
  accessToken: string;
  buildingId: string;
  scenarioId: string;
  draftId: string;
  draftNumber: number;
  etag: string | null;
  saved: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { keyFor, done } = useIdempotencyKey();
  const [versionId, setVersionId] = useState("");
  const detail = useAsyncData(`editor-preview:${versionId}`, async signal => {
    const version = await scenarioVersionsApi.getVersion(accessToken, versionId, signal);
    if (version.id !== versionId || version.scenarioId !== scenarioId || version.buildingId !== buildingId) {
      throw new Error("Phiên bản không khớp với kịch bản đang mở.");
    }
    return version;
  }, Boolean(versionId), { scope: accessToken, keepPrevious: false });

  // Pin the exact save displayed in the editor. Never pick a newer draft from a list here.
  const create = async () => {
    if (!saved || !etag || busy || versionId) return;
    setBusy(true);
    setError("");
    try {
      const created = await scenarioVersionsApi.snapshotDraft(accessToken, draftId, etag, keyFor({ draftId, etag }));
      done();
      invalidateAsyncData(buildingJourneyTag(buildingId));
      setConfirm(false);
      setVersionId(created.id);
    } catch (cause) {
      const failure = describeError(cause, "Chưa tạo được phiên bản. Hãy thử lại.");
      setError(failure.status === 412 ? "Bản nháp đã thay đổi ở nơi khác. Mở lại bản nháp mới nhất trước khi thử." : failure.message);
    } finally {
      setBusy(false);
    }
  };

  if (versionId && saved) {
    if (detail.error !== undefined) return <Button variant="secondary" size="sm" onClick={detail.reload}>Tải lại bản đã tạo</Button>;
    if (!detail.data) return <span role="status">Đang tải phiên bản…</span>;
    return <PreviewButton openOnMount primary accessToken={accessToken} version={detail.data} label={`Chơi thử 2D v${detail.data.versionNumber}`} />;
  }
  return <>
    <Button type="button" size="sm" variant="secondary" disabled={!saved || !etag} onClick={() => setConfirm(true)}
      aria-label={saved ? undefined : "Lưu trước khi thử 2D"} title={saved ? undefined : "Lưu trước khi thử 2D"}>
      {/* The text keeps its width: a longer one wrapped the header and moved the 3D view under a drag. */}
      <Gamepad2 size={16} aria-hidden="true" />Chơi thử 2D
    </Button>
    <Modal open={confirm} onOpenChange={next => { if (!busy) setConfirm(next); }}
      title="Tạo phiên bản để chơi thử 2D?"
      description={`Bản nháp #${draftNumber} vẫn sửa được. Hệ thống sẽ lưu một phiên bản cố định và mở trò chơi trên web nếu có mặt bằng 2D.`}
      footer={<>
        <Button variant="quiet" disabled={busy} onClick={() => setConfirm(false)}>Hủy</Button>
        <Button disabled={busy || !saved || !etag} onClick={() => void create()}>{busy ? "Đang tạo…" : "Tạo và chơi thử 2D"}</Button>
      </>}>
      <p className="ver-note">Bước này không dựng gói Android, gửi thẩm định hay phát hành cho học viên.</p>
      {error && <Alert tone="danger" title="Chưa thể chơi thử">{error}</Alert>}
    </Modal>
  </>;
}
