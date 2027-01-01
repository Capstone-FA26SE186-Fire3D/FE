"use client";

import { Box, CircleCheck, LoaderCircle, Monitor, RotateCcw, Smartphone, TriangleAlert } from "lucide-react";
import { useCallback } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { ModelPicture } from "@/features/model-thumbnails/model-picture";
import { MilestoneBar } from "@/features/processing/milestone-bar";
import type { Milestones } from "@/features/processing/milestones";
import { PreviewSupportButton } from "@/features/support/components/preview-support-button";
import { scenarioFloor } from "../../scenario-place";
import type { ScenarioVersionDetail } from "../../version-types";
import { asPreviewError, loadGame } from "../../web-preview/load";
import { PreviewButton } from "../../web-preview/preview-button";
import { FloorPlan } from "./floor-plan";

export type AndroidStep = { text: string; action: string; tab: "build" | "readiness" | "playtest" };

/** "Chơi thử": the floor plan the 2D test runs on, with the two ways to try the version beside it. */
export function PlayPanel({ accessToken, version, android, progress, onTab }: { accessToken: string; version: ScenarioVersionDetail; android: AndroidStep | undefined; progress: Milestones | null; onTab: (tab: AndroidStep["tab"]) => void }) {
  const map = useAsyncData(`version-floor-map:${version.id}:${version.scenarioHash}`, (signal) => loadGame(version, accessToken, undefined, signal), true, { keepPrevious: false, scope: accessToken });
  const floorId = scenarioFloor(version.stateSnapshot);
  const locate = useCallback(async () => ({ buildingId: version.buildingId, revisionId: version.revisionId, floorId }), [version.buildingId, version.revisionId, floorId]);
  const error = map.error === undefined ? undefined : asPreviewError(map.error);

  return <div className="ver-play">
    {map.data ? <FloorPlan key={map.data.key} floors={map.data.game.plan} initialFloor={floorId} />
      : <div className="ver-plan ver-plan-empty" aria-busy={map.loading}>
        {error ? <><ModelPicture name={`version:${version.id}`} locate={locate} /><p>Chưa có mặt bằng 2D để xem trước.</p></>
          : <p role="status">Đang đọc mặt bằng…</p>}
      </div>}
    <div className="ver-play-side">
      <section aria-labelledby="ver-play-web">
        <Monitor size={32} strokeWidth={1.6} aria-hidden="true" />
        <h2 id="ver-play-web">Chơi thử 2D</h2>
        {map.data ? <p className="ver-play-state" data-tone="success"><CircleCheck size={18} aria-hidden="true" />Mặt bằng sẵn sàng</p>
          : error ? <p className="ver-play-state" data-tone="warning" role="alert"><TriangleAlert size={18} aria-hidden="true" />{error.message}</p>
            : <p className="ver-play-state"><LoaderCircle size={18} className="animate-spin" aria-hidden="true" />Đang kiểm tra mặt bằng</p>}
        <p className="ver-play-note">Trên web · Không tính lượt</p>
        {error ? <div className="ver-play-actions">
          <Button variant="secondary" onClick={map.reload}><RotateCcw size={16} aria-hidden="true" />Thử lại</Button>
          <PreviewSupportButton accessToken={accessToken} version={version} code={error.code} />
        </div> : <PreviewButton accessToken={accessToken} version={version} label="Chơi ngay" primary verified={map.data} disabled={!map.data} />}
      </section>
      <section aria-labelledby="ver-play-android">
        <Smartphone size={32} strokeWidth={1.6} aria-hidden="true" />
        <h2 id="ver-play-android">Thử 3D trên Android</h2>
        <p className="ver-play-note">{android?.text ?? "Đang xem gói Android…"}</p>
        <MilestoneBar name="Dựng và kiểm tra gói Android" progress={progress} />
        {android && <Button variant="secondary" onClick={() => onTab(android.tab)}><Box size={18} aria-hidden="true" />{android.action}</Button>}
      </section>
    </div>
  </div>;
}
