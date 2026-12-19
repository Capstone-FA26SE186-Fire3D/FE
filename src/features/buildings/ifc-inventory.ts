import type { RevisionIssue } from "./types";

export const inventoryLabels = { storeys: "Tầng", spaces: "Không gian (IfcSpace)", doors: "Cửa (chưa xác nhận lối thoát)", stairs: "Cầu thang", stairFlights: "Vế thang", ramps: "Dốc", rampFlights: "Vế dốc" } as const;
type InventoryKey = keyof typeof inventoryLabels;
type ListSummary = { sourceCount: number; emittedCount: number; limit: number; complete: boolean };
export type WorkerInventory = { schemaVersion: string; source: "worker"; counts: Record<InventoryKey, number>; lists: { spaces: ListSummary; portals: ListSummary }; mapping: { missingGeometryCount: number | null; missingSemanticCount: number | null } };
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function validList(value: unknown): value is ListSummary {
  return object(value) && count(value.sourceCount) && count(value.emittedCount) && count(value.limit) && typeof value.complete === "boolean" && Number(value.emittedCount) <= Number(value.sourceCount);
}

/** A legacy or incomplete summary is unknown; array lengths never substitute for source totals. */
export function workerInventory(issues: RevisionIssue[], revisionId: string, attemptId?: string | null): WorkerInventory | null {
  for (const issue of issues) {
    if (issue.revisionId !== revisionId || !issue.isCurrentAttempt || (attemptId && issue.processingAttemptId !== attemptId) || issue.issueCode !== "IFC_INVENTORY_SUMMARY") continue;
    const value = issue.evidence;
    if (!object(value) || value.schemaVersion !== "fet3d.ifc-inventory/1" || value.source !== "worker" || !object(value.counts)) continue;
    const counts = value.counts;
    if (!Object.keys(inventoryLabels).every((key) => count(counts[key]))) continue;
    if (!object(value.lists) || !validList(value.lists.spaces) || !validList(value.lists.portals)) continue;
    if (!object(value.mapping) || !(value.mapping.missingGeometryCount === null || count(value.mapping.missingGeometryCount)) || !(value.mapping.missingSemanticCount === null || count(value.mapping.missingSemanticCount))) continue;
    return value as WorkerInventory;
  }
  return null;
}
