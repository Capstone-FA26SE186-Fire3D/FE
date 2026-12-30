"use client";

import { useAsyncData } from "@/api/use-async-data";
import type { Tone } from "@/components/ui/status-badge";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import { buildingsApi } from "./api";
import { revisionLabel } from "./pipeline";
import type { BuildingTab } from "./components/building-detail-workspace";

/** The list's "Bước hiện tại" chip + "Việc tiếp theo" button, from three light reads per visible row. */
export type BuildingStep = {
  label: string;
  tone: Tone;
  preview?: { revisionId: string; label: string };
  /** Next action for the row button. */
  action: { label: string; icon: "upload" | "progress" | "author" | "open" | "qr"; tab: BuildingTab; sub?: string; upload?: boolean };
};

function deriveStep(revisionStatus: string | null, scenarioCount: number, publishedCount = 0): BuildingStep {
  if (scenarioCount > 0) return {
    label: publishedCount ? "Đã phát hành" : `${scenarioCount} kịch bản`,
    tone: publishedCount ? "success" : "info",
    action: { label: "Xem kịch bản", icon: "author", tab: "scenarios" },
  };
  // A published release stays playable whatever the newest IFC revision is doing; learners scan the QR to get it.
  if (publishedCount > 0) return { label: "Đã phát hành", tone: "success", action: { label: "Mở mã QR", icon: "qr", tab: "access", sub: "qr" } };
  if (!revisionStatus) return { label: "Chưa có IFC", tone: "neutral", action: { label: "Tải IFC", icon: "upload", tab: "ifc", upload: true } };
  switch (revisionStatus) {
    case "Uploaded":
    case "Processing":
      return { label: "IFC đang xử lý", tone: "info", action: { label: "Xem tiến trình", icon: "progress", tab: "ifc" } };
    case "NeedsFix":
      return { label: "IFC cần sửa", tone: "warning", action: { label: "Xem tiến trình", icon: "progress", tab: "ifc" } };
    case "Failed":
    case "Rejected":
      return { label: "IFC lỗi", tone: "danger", action: { label: "Xem tiến trình", icon: "progress", tab: "ifc" } };
    case "ReadyForScenario":
    case "ConfirmedForTraining":
      return { label: "Sẵn sàng soạn kịch bản", tone: "success", action: { label: "Soạn kịch bản", icon: "author", tab: "scenarios" } };
    default:
      return { label: revisionLabel(revisionStatus).label, tone: revisionLabel(revisionStatus).tone, action: { label: "Mở công trình", icon: "open", tab: "journey" } };
  }
}

/** Keep failures distinct from a successful, empty revision list. */
export function useBuildingStep(accessToken: string, buildingId: string, enabled: boolean) {
  const state = useAsyncData<BuildingStep>(`building-step:${accessToken}:${buildingId}`, () => loadBuildingStep(accessToken, buildingId), enabled, { keepPrevious: false, tags: [buildingStepTag(buildingId)] });
  return state;
}

/**
 * The step chip and the next-action button of one row both use this hook, so each row used to send its three reads twice (6 per row,
 * 120 for a page of 20). Callers that ask while the same building is still loading share one in-flight load; nothing is kept after it
 * settles, so a later reload reads fresh data. The shared load is not tied to one caller's AbortSignal: aborting it for the cell that
 * unmounted first would fail the other cell too.
 */
export const buildingStepTag = (id: string) => `building-step:${id}`;
const inFlight = new Map<string, Promise<BuildingStep>>();

function loadBuildingStep(accessToken: string, buildingId: string): Promise<BuildingStep> {
  const key = `${accessToken}\u0000${buildingId}`;
  const running = inFlight.get(key);
  if (running) return running;
  const load = (async () => {
    const [revisions, scenarios, published] = await Promise.all([
      buildingsApi.listRevisions(accessToken, buildingId, 1, 1),
      buildingsApi.listScenarios(accessToken, buildingId, 1, 1),
      scenarioVersionsApi.listReleases(accessToken, { buildingId, status: "Published" }, 1, 1),
    ]);
    const newest = revisions.items[0];
    if ((!newest && revisions.totalCount > 0) || (newest && (!newest.status || newest.buildingId !== buildingId))) {
      throw new Error("Chưa xác định được phiên bản IFC.");
    }
    const step = deriveStep(newest?.status ?? null, scenarios.totalCount, published.totalCount);
    if (newest?.buildingId === buildingId && newest.id && (newest.status === "ReadyForScenario" || newest.status === "ConfirmedForTraining")) {
      step.preview = { revisionId: newest.id, label: newest.versionLabel };
    }
    return step;
  })().finally(() => { inFlight.delete(key); });
  inFlight.set(key, load);
  return load;
}
