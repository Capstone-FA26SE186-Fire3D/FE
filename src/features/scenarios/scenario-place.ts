import { readObjects } from "@/features/scenario-editor/v1/state";
import type { PicturePlace } from "@/features/model-thumbnails/load-picture";
import type { JsonObject } from "@/features/scenario-editor/store/json";
import { scenarioVersionsApi } from "./versions-api";

const isRecord = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** The storey a scenario plays on: where the fire starts, else where the trainee starts. */
export function scenarioFloor(state: unknown): string | null {
  if (!isRecord(state)) return null;
  const objects = readObjects(state);
  return (objects.find((object) => object.kind === "Hazard") ?? objects.find((object) => object.kind === "Spawn") ?? objects[0])?.floorId || null;
}

/** Building revision and storey of a scenario, from its newest version, else from its newest draft. */
export async function locateScenario(accessToken: string, scenario: { id: string; buildingId: string }, versionId: string | null, signal: AbortSignal): Promise<PicturePlace | null> {
  if (versionId) {
    const version = await scenarioVersionsApi.getVersion(accessToken, versionId, signal);
    return { buildingId: scenario.buildingId, revisionId: version.revisionId, floorId: scenarioFloor(version.stateSnapshot) };
  }
  const newest = (await scenarioVersionsApi.listDrafts(accessToken, scenario.id, 1, 1, signal)).items[0];
  if (!newest) return null;
  const { draft } = await scenarioVersionsApi.getDraft(accessToken, newest.id, signal);
  return { buildingId: scenario.buildingId, revisionId: draft.revisionId, floorId: scenarioFloor(draft.state) };
}
