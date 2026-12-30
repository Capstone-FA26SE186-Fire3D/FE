import { libraryAdminApi } from "@/features/library/api";
import type { LibraryItem } from "@/features/library/types";
import type { BuildingCategoryCatalog, TemplateCounts } from "@/features/buildings/types";
import { categoryForTemplate, templateHours, templatePrefix } from "@/features/library/template-metadata";

export { categoryForTemplate, templateHours, templatePrefix };

export function newTemplateCode(code: string) {
  return templatePrefix(code) + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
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
