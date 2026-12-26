"use client";

import { ArrowRight, Gamepad2, PenLine } from "lucide-react";
import Link from "next/link";
import { useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { routes } from "@/configs/routes";
import { useRecentBuildings } from "@/features/command-palette/recent-buildings";
import { ModelPicture } from "@/features/model-thumbnails/model-picture";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import { buildingsApi } from "../api";

/** The building last opened in this browser with the scenario last worked on. Read again from the server: it may be gone, or belong to another account. */
export function RecentBuildingCard({ accessToken }: { accessToken: string }) {
  const last = useRecentBuildings()[0];
  const recent = useAsyncData(`recent-building:${accessToken}:${last?.id}:${last?.scenarioId}`, async (signal) => {
    const building = await buildingsApi.get(accessToken, last.id, signal);
    const named = last.scenarioId ? await scenarioVersionsApi.getScenario(accessToken, last.scenarioId, signal).catch(() => null) : null;
    if (named?.buildingId === building.id) return { building, scenario: named };
    const newest = await buildingsApi.listScenarios(accessToken, building.id, 1, 20, signal)
      .then((page) => [...page.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0], () => undefined);
    return { building, scenario: newest ? await scenarioVersionsApi.getScenario(accessToken, newest.id, signal).catch(() => null) : null };
  }, Boolean(last), { keepPrevious: false });

  if (!last || !recent.data?.building.isActive) return null;
  const { building, scenario } = recent.data;
  const href = `${routes.workspaceBuildings}/${building.id}`;
  const version = scenario?.latestVersionId && scenario.latestVersionNumber ? scenario : null;
  return <section className="bd-recent" aria-labelledby="bd-recent-name" data-testid="recent-building">
    <ModelPicture className="bd-recent-picture" name={`building:${building.id}`} locate={async (signal) => {
      const ready = (await buildingsApi.listRevisions(accessToken, building.id, 1, 20, signal)).items
        .filter((item) => item.status === "ReadyForScenario" || item.status === "ConfirmedForTraining")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return ready ? { buildingId: building.id, revisionId: ready.id, floorId: null } : null;
    }} />
    <div className="bd-recent-text">
      <p className="bd-recent-kicker">Mở gần đây</p>
      <h2 id="bd-recent-name"><Link href={href}>{building.name}</Link></h2>
      <p>{scenario ? `${scenario.name} · ${version ? `v${version.latestVersionNumber}` : "Bản nháp"}` : "Chưa có kịch bản"}</p>
    </div>
    <Button asChild variant="secondary">{version
      ? <Link href={`${href}/scenarios/${version.id}/versions?version=${encodeURIComponent(version.latestVersionId as string)}&tab=preview`} prefetch={false}><Gamepad2 size={18} aria-hidden="true" />Chơi thử</Link>
      : scenario ? <Link href={`${href}/scenarios/${scenario.id}`} prefetch={false}><PenLine size={16} aria-hidden="true" />Soạn tiếp</Link>
      : <Link href={href}><ArrowRight size={16} aria-hidden="true" />Mở công trình</Link>}</Button>
  </section>;
}
