"use client";

import { usePathname } from "next/navigation";

import { useAsyncData } from "@/api/use-async-data";
import { buildingsApi } from "@/features/buildings/api";
import { buildingTypeLabel } from "@/features/buildings/data/building-types";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import { parsePageContext } from "../conversation";

/** What the user is looking at, read from the pathname: `/workspace/buildings/[id]` and `/workspace/buildings/[id]/scenarios/[scenarioId]`. */
export type PageContext = {
  buildingId: string | null;
  scenarioId: string | null;
  buildingName: string | null;
  scenarioName: string | null;
  buildingType: string;
  categoryCode: string | null;
  verified: boolean;
  loading: boolean;
};

/**
 * Names for the context strip ("Đang xem · Tòa nhà A › Thoát hiểm tầng 3"). The ids are the scope a request is sent with
 * (a scenario draft pins the Building); the names are display only and come from the same endpoints the pages use.
 */
export function usePageContext(accessToken: string, enabled: boolean): PageContext {
  const pathname = usePathname();
  const { buildingId, scenarioId } = parsePageContext(pathname ?? "");
  const building = useAsyncData(`ai-bubble:building:${buildingId ?? ""}`, (signal) => buildingsApi.get(accessToken, buildingId!, signal), enabled && Boolean(buildingId), { keepPrevious: false });
  const scenario = useAsyncData(`ai-bubble:scenario:${scenarioId ?? ""}`, (signal) => scenarioVersionsApi.getScenario(accessToken, scenarioId!, signal), enabled && Boolean(scenarioId), { keepPrevious: false });
  return {
    buildingId,
    scenarioId,
    buildingName: buildingId ? building.data?.name ?? null : null,
    scenarioName: scenarioId ? scenario.data?.name ?? null : null,
    buildingType: buildingTypeLabel(building.data?.buildingType),
    categoryCode: building.data?.buildingType ?? null,
    verified: Boolean(buildingId && building.data?.id === buildingId && building.data.organizationId && !building.error &&
      (!scenarioId || (scenario.data?.id === scenarioId && scenario.data.buildingId === buildingId &&
        scenario.data.organizationId === building.data.organizationId && !scenario.error))),
    loading: Boolean((buildingId && building.loading && !building.data) || (scenarioId && scenario.loading && !scenario.data)),
  };
}
