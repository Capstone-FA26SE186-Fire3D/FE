import type { LibraryItem, LibraryVersion } from "@/features/library/types";
import { isObject } from "@/features/scenario-editor/store/json";
import type { BuildingCategoryCatalog } from "@/features/buildings/types";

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

export function categoryForTemplate(item: LibraryItem, catalog?: BuildingCategoryCatalog) {
  if (catalog?.supportsTemplateCategories || item.buildingCategoryCode !== undefined) return item.buildingCategoryCode ?? null;
  const matches = catalog?.items.filter(category => item.code.startsWith(templatePrefix(category.code)));
  return matches?.length === 1 ? matches[0].code : null;
}
