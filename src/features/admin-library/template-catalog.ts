import { libraryAdminApi } from "@/features/library/api";
import type { LibraryItem, LibraryVersion } from "@/features/library/types";
import { isObject } from "@/features/scenario-editor/store/json";
import type { BuildingCategoryCatalog, TemplateCounts } from "@/features/buildings/types";

export function templateHours(version: LibraryVersion | null) {
  const state = version?.payload.state;
  const hours = isObject(state) ? state.workingHours : null;
  return hours === "InHours" || hours === "OffHours" ? hours : null;
}

// Older servers only expose the original PC06 naming convention. Never use it for activation.
export function templatePrefix(code: string) {
  const family = code === "Apartment" ? "CC" : code === "School" ? "TH" : code.toUpperCase();
  return `TPL-PC06-${family}-`;
}

export function newTemplateCode(code: string) {
  return templatePrefix(code) + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
}

export function categoryForTemplate(item: LibraryItem, catalog?: BuildingCategoryCatalog) {
  if (catalog?.supportsTemplateCategories || item.buildingCategoryCode !== undefined) return item.buildingCategoryCode ?? null;
  const matches = catalog?.items.filter(category => item.code.startsWith(templatePrefix(category.code)));
  return matches?.length === 1 ? matches[0].code : null;
}

export function templateCounts(catalog: BuildingCategoryCatalog, items?: LibraryItem[]) {
  const result = new Map<string, TemplateCounts>();
  for (const category of catalog.items) {
    const counts = category.templateCounts;
    if (catalog.supportsTemplateCategories) {
      if (counts && [counts.inHours, counts.offHours].every(n => Number.isSafeInteger(n) && n >= 0)) {
        result.set(category.code, counts);
      }
    } else if (items) result.set(category.code, { inHours: 0, offHours: 0 });
  }
  if (!catalog.supportsTemplateCategories) {
    for (const item of items ?? []) {
      if (!item.isActive || item.kind !== "ScenarioTemplate" || item.latestPublished?.status !== "Published") continue;
      const counts = result.get(categoryForTemplate(item, catalog) ?? "");
      const hours = templateHours(item.latestPublished);
      if (counts && hours) counts[hours === "InHours" ? "inHours" : "offHours"]++;
    }
  }
  return result;
}

// The API pages by code and status only. Apply the hour filter after collecting all pages.
export async function loadTemplates(token: string, signal: AbortSignal, isActive?: boolean) {
  const items = new Map<string, LibraryItem>();
  for (let page = 1; ; page++) {
    const result = await libraryAdminApi.listItems(token, { kind: "ScenarioTemplate", page, pageSize: 50, isActive }, signal);
    for (const item of result.items) if (item.kind === "ScenarioTemplate") items.set(item.id, item);
    if (!result.items.length || result.page * result.pageSize >= result.total) break;
    if (result.page !== page || result.pageSize < 1) throw new Error("Không đọc được trang kịch bản mẫu.");
  }
  return [...items.values()];
}
