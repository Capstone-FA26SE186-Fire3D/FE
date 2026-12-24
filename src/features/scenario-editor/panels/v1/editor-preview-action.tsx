"use client";

import { Gamepad2 } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

import { invalidateAsyncData, useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { buildingJourneyTag } from "@/features/buildings/building-journey";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import { PreviewButton } from "@/features/scenarios/web-preview/preview-button";
import "@/features/scenarios/components/versions/versions.css";

const SnapshotDrawer = dynamic(() => import("@/features/scenarios/components/versions/snapshot-drawer").then(m => m.SnapshotDrawer));

/** Scoped to one saved draft revision. Never infer the snapshot from the newest item in the list. */
export function EditorPreviewAction({ accessToken, buildingId, scenarioId, draftId, saved }: {
  accessToken: string;
  buildingId: string;
  scenarioId: string;
  draftId: string;
  saved: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [versionId, setVersionId] = useState("");
  const detail = useAsyncData(`editor-preview:${versionId}`, async signal => {
    const version = await scenarioVersionsApi.getVersion(accessToken, versionId, signal);
    if (version.id !== versionId || version.scenarioId !== scenarioId || version.buildingId !== buildingId) {
      throw new Error("Phiên bản không khớp với kịch bản đang mở.");
    }
    return version;
  }, Boolean(versionId), { keepPrevious: false });

  if (versionId && saved) {
    if (detail.error !== undefined) return <Button variant="secondary" size="sm" onClick={detail.reload}>Tải lại bản đã tạo</Button>;
    if (!detail.data) return <span role="status">Đang tải phiên bản…</span>;
    return <PreviewButton primary accessToken={accessToken} version={detail.data} label={`Chơi thử 2D v${detail.data.versionNumber}`} />;
  }
  return <>
    <Button type="button" size="sm" variant="secondary" disabled={!saved} onClick={() => setCreating(true)}>
      <Gamepad2 size={16} aria-hidden="true" />{saved ? "Tạo bản để thử 2D" : "Lưu trước khi thử 2D"}
    </Button>
    {creating && <SnapshotDrawer open onOpenChange={setCreating} accessToken={accessToken}
      scenarioId={scenarioId} initialDraftId={draftId} onCreated={id => {
        invalidateAsyncData(buildingJourneyTag(buildingId));
        setVersionId(id);
      }} />}
  </>;
}
