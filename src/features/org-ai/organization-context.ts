import { isObject, type JsonObject } from "@/features/scenario-editor/store/json";
import { AUDIENCES, AUDIENCE_LABEL, LIMITS, WORKING_HOURS, WORKING_HOURS_LABEL } from "@/features/scenario-editor/v1/contract";

type DraftField = "audience" | "workingHours" | "assumption.time" | "assumption.location" | "assumption.cause" | "assumption.peoplePresent";
export type PreviewField = { key: DraftField; label: string; value: string | number; display: string };
export type EditorContext = {
  buildingId: string;
  scenarioId: string;
  draftId: string;
  draftEtag: string | null;
  revisionId: string;
  infrastructureId?: string;
  fields: PreviewField[];
};
export type OrganizationContext = {
  version: 1;
  buildingId: string;
  scenarioId?: string;
  draftId?: string;
  draftEtag?: string;
  revisionId?: string;
  infrastructureId?: string;
  changes?: Partial<Record<DraftField, string | number>>;
};

/** Project the two states locally. Never pass raw editor state to the chat. */
export function previewChanges(draft: JsonObject, baseline: JsonObject): PreviewField[] {
  const fields: PreviewField[] = [];
  const audience = AUDIENCES.find((value) => value === draft.audience);
  if (audience && audience !== baseline.audience) fields.push({ key: "audience", label: "Đối tượng", value: audience, display: AUDIENCE_LABEL[audience] });
  const hours = WORKING_HOURS.find((value) => value === draft.workingHours);
  if (hours && hours !== baseline.workingHours) fields.push({ key: "workingHours", label: "Khung giờ", value: hours, display: WORKING_HOURS_LABEL[hours] });
  const current = draft.assumption;
  if (!isObject(current)) return fields;
  const saved = isObject(baseline.assumption) ? baseline.assumption : {};
  const { timeMax, locationMax, causeMax, peopleMax } = LIMITS.assumption;
  for (const [name, label, max] of [["time", "Thời điểm", timeMax], ["location", "Vị trí", locationMax], ["cause", "Nguyên nhân", causeMax]] as const) {
    const value = current[name];
    if (typeof value === "string" && value.trim() && value.length <= max && value !== saved[name]) {
      fields.push({ key: `assumption.${name}`, label, value, display: value });
    }
  }
  const count = current.peoplePresent;
  if (typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= peopleMax && count !== saved.peoplePresent) {
    fields.push({ key: "assumption.peoplePresent", label: "Số người có mặt", value: count, display: String(count) });
  }
  return fields;
}

type Page = { buildingId: string | null; scenarioId: string | null; verified: boolean };
export function matchingEditor(page: Page, editor: EditorContext | null) {
  return editor && editor.buildingId === page.buildingId && editor.scenarioId === page.scenarioId ? editor : null;
}

/** Select by preview identity. An edit or save invalidates consent even if the field name stays the same. */
export function organizationContext(page: Page, version: number | undefined, enabled: boolean, scope: EditorContext | null, selected: PreviewField[]): OrganizationContext | undefined {
  if (!enabled || version !== 1 || !page.verified || !page.buildingId) return;
  const context: OrganizationContext = { version, buildingId: page.buildingId };
  if (page.scenarioId) context.scenarioId = page.scenarioId;
  const editor = matchingEditor(page, scope);
  if (!editor?.draftEtag || !editor.draftId || !editor.revisionId) return context;
  context.draftId = editor.draftId;
  context.draftEtag = editor.draftEtag;
  context.revisionId = editor.revisionId;
  if (editor.infrastructureId) context.infrastructureId = editor.infrastructureId;
  const changes = editor.fields.filter((field) => selected.includes(field));
  if (changes.length) context.changes = Object.fromEntries(changes.map(({ key, value }) => [key, value]));
  return context;
}
