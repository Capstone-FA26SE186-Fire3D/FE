import type { BuildingCategoryCatalog } from "@/features/buildings/types";
import type { LibraryItem, Page } from "@/features/library/types";
import { categoryForTemplate, templateHours } from "@/features/library/template-metadata";
import { WORKING_HOURS_LABEL } from "@/features/scenario-editor/v1/contract";
import { fold } from "./floating/org-intent";

export type TemplateSuggestion = { id: string; name: string; hours: string; category: string };

/** An explicitly named category wins over the current building. No inference from draft fields. */
export async function findTemplates(question: string, buildingCategory: string | null, catalog: BuildingCategoryCatalog,
  read: (page: number) => Promise<Page<LibraryItem>>): Promise<TemplateSuggestion[]> {
  const text = " " + fold(question).replace(/[^a-z0-9]+/g, " ") + " ";
  const during = text.includes(" trong gio ");
  const outside = text.includes(" ngoai gio ");
  const hours = during === outside ? null : during ? "InHours" : "OffHours";
  const categories = catalog.items.filter((item) => item.isActive);
  const named = categories.filter((item) => text.includes(" " + fold(item.label) + " "));
  const matches = new Map<string, TemplateSuggestion>();
  for (let page = 1; ; page++) {
    const result = await read(page);
    for (const item of result.items) {
      const version = item.latestPublished;
      if (!item.isActive || item.kind !== "ScenarioTemplate" || version?.status !== "Published" || version.kind !== item.kind) continue;
      const slot = templateHours(version);
      if (!slot || (hours && slot !== hours)) continue;
      const categoryCode = categoryForTemplate(item, catalog);
      const category = categories.find((entry) => entry.code === categoryCode);
      if (!category || (named.length ? !named.includes(category) : buildingCategory && category.code !== buildingCategory)) continue;
      matches.set(item.id, { id: item.id, name: version.name, category: category.label, hours: WORKING_HOURS_LABEL[slot] });
      if (matches.size === 3) return [...matches.values()];
    }
    if (result.page !== page || result.pageSize < 1) throw new Error("Trang thư viện không hợp lệ");
    if (!result.items.length || page * result.pageSize >= result.total) return [...matches.values()];
  }
}
