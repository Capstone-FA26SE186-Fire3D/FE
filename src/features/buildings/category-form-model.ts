import type { BuildingCategory, CategoryCalculation, CategoryRules } from "./types";

/** Text state of the "loại công trình" dialog. Numbers stay text so "3.000" can be read the Vietnamese way. */
export type CategoryForm = {
  label: string;
  calculation: CategoryCalculation;
  group1Floors: string;
  group1Area: string;
  group2Floors: string;
  group2Area: string;
  document: string;
  section: string;
  effectiveDate: string;
  sourceUrl: string;
  scopeNote: string;
};
export type CategoryFormErrors = Partial<Record<keyof CategoryForm, string>>;

export const CALCULATION_LABEL: Record<CategoryCalculation, string> = { FloorsOrArea: "Số tầng hoặc diện tích", AreaOnly: "Chỉ diện tích" };
export const CATEGORY_LIMITS = { label: 200, document: 200, section: 200, sourceUrl: 2000, scopeNote: 500, floors: 200, area: 10_000_000 };

const formatNumber = (value: number) => value.toLocaleString("vi-VN", { maximumFractionDigits: 2 });

/**
 * Vietnamese number: "3000", "3.000" and "3.000,5" are read; "3.5" or "3,000" is refused (`null`) instead of guessed,
 * because a threshold that is wrong by a thousand times puts a building in the wrong group.
 */
export function parseVietnameseNumber(text: string): number | null {
  const value = text.trim();
  if (!/^(\d+|\d{1,3}(\.\d{3})+)(,\d{1,2})?$/.test(value)) return null;
  return Number(value.replaceAll(".", "").replace(",", "."));
}

export function categoryFormOf(label = "", rules?: CategoryRules | null): CategoryForm {
  const text = (value: number | null | undefined) => (value == null ? "" : formatNumber(value));
  return {
    label,
    calculation: rules?.calculation ?? "FloorsOrArea",
    group1Floors: text(rules?.group1.floors),
    group1Area: text(rules?.group1.areaSquareMeters),
    group2Floors: text(rules?.group2.floors),
    group2Area: text(rules?.group2.areaSquareMeters),
    document: rules?.legal.document ?? "",
    section: rules?.legal.section ?? "",
    effectiveDate: rules?.legal.effectiveDate ?? "",
    sourceUrl: rules?.legal.sourceUrl ?? "",
    scopeNote: rules?.scopeNote ?? "",
  };
}

/** Only https links are accepted: the expert opens this one to check the numbers. */
export function safeSourceUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function validateCategoryForm(form: CategoryForm): CategoryFormErrors {
  const errors: CategoryFormErrors = {};
  const text = (key: "label" | "document" | "section" | "scopeNote", missing: string) => {
    const length = form[key].trim().length;
    if (!length) errors[key] = missing;
    else if (length > CATEGORY_LIMITS[key]) errors[key] = `Tối đa ${CATEGORY_LIMITS[key]} ký tự.`;
  };
  const area = (key: "group1Area" | "group2Area") => {
    const value = parseVietnameseNumber(form[key]);
    if (!form[key].trim()) errors[key] = "Nhập diện tích.";
    else if (value === null) errors[key] = "Nhập số, ví dụ 3.000 hoặc 3.000,5.";
    else if (value <= 0 || value > CATEGORY_LIMITS.area) errors[key] = "Diện tích phải lớn hơn 0 và không quá 10.000.000 m².";
    return errors[key] ? null : value;
  };
  const floors = (key: "group1Floors" | "group2Floors") => {
    const value = Number(form[key].trim());
    if (!form[key].trim()) errors[key] = "Nhập số tầng.";
    else if (!/^\d+$/.test(form[key].trim()) || value < 1 || value > CATEGORY_LIMITS.floors) errors[key] = `Số tầng là số nguyên từ 1 đến ${CATEGORY_LIMITS.floors}.`;
    return errors[key] ? null : value;
  };

  text("label", "Nhập tên loại công trình.");
  if (form.calculation === "FloorsOrArea") {
    const first = floors("group1Floors");
    const second = floors("group2Floors");
    if (first !== null && second !== null && second >= first) errors.group2Floors = "Số tầng của Nhóm 2 phải nhỏ hơn Nhóm 1.";
  }
  const first = area("group1Area");
  const second = area("group2Area");
  if (first !== null && second !== null && second >= first) errors.group2Area = "Diện tích của Nhóm 2 phải nhỏ hơn Nhóm 1.";
  text("document", "Nhập tên văn bản.");
  text("section", "Nhập phụ lục và mục.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.effectiveDate)) errors.effectiveDate = "Chọn ngày hiệu lực.";
  if (!form.sourceUrl.trim()) errors.sourceUrl = "Nhập đường dẫn văn bản gốc.";
  else if (!safeSourceUrl(form.sourceUrl) || form.sourceUrl.trim().length > CATEGORY_LIMITS.sourceUrl) errors.sourceUrl = "Đường dẫn phải bắt đầu bằng https://.";
  text("scopeNote", "Nhập câu ghi phạm vi cho tổ chức.");
  return errors;
}

/** Body of the create / new-version request. Call only with a form that passed `validateCategoryForm`. */
export function categoryRulesOf(form: CategoryForm): CategoryRules {
  const byFloors = form.calculation === "FloorsOrArea";
  const group = (floors: string, area: string) => ({ floors: byFloors ? Number(floors.trim()) : null, areaSquareMeters: parseVietnameseNumber(area) ?? 0 });
  return {
    calculation: form.calculation,
    group1: group(form.group1Floors, form.group1Area),
    group2: group(form.group2Floors, form.group2Area),
    legal: { document: form.document.trim(), section: form.section.trim(), effectiveDate: form.effectiveDate, sourceUrl: form.sourceUrl.trim() },
    scopeNote: form.scopeNote.trim(),
  };
}

/** JSON path in a server field error → field of the dialog. */
export const CATEGORY_FIELD_PATHS: Record<string, keyof CategoryForm> = {
  label: "label",
  calculation: "calculation",
  "group1.floors": "group1Floors",
  "group1.areaSquareMeters": "group1Area",
  "group2.floors": "group2Floors",
  "group2.areaSquareMeters": "group2Area",
  "legal.document": "document",
  "legal.section": "section",
  "legal.effectiveDate": "effectiveDate",
  "legal.sourceUrl": "sourceUrl",
  scopeNote: "scopeNote",
};

export function groupText(rules: CategoryRules, group: "group1" | "group2"): string {
  const { floors, areaSquareMeters } = rules[group];
  const area = `${formatNumber(areaSquareMeters)} m²`;
  return floors === null ? `Từ ${area}` : `Từ ${floors} tầng hoặc từ ${area}`;
}

export type RuleRow = { key: string; label: string; value: string };

/** The rules as readable rows: the same wording on the admin page and on the expert's comparison. */
export function ruleRows(rules: CategoryRules): RuleRow[] {
  const [year, month, day] = rules.legal.effectiveDate.split("-");
  return [
    { key: "calculation", label: "Kiểu tính nhóm nguy cơ", value: CALCULATION_LABEL[rules.calculation] ?? "Không rõ" },
    { key: "group1", label: "Nhóm 1", value: groupText(rules, "group1") },
    { key: "group2", label: "Nhóm 2", value: groupText(rules, "group2") },
    { key: "document", label: "Văn bản", value: rules.legal.document },
    { key: "section", label: "Phụ lục, mục", value: rules.legal.section },
    { key: "effectiveDate", label: "Ngày hiệu lực", value: day ? `${day}/${month}/${year}` : rules.legal.effectiveDate },
    { key: "sourceUrl", label: "Đường dẫn văn bản gốc", value: rules.legal.sourceUrl },
    { key: "scopeNote", label: "Câu ghi phạm vi cho tổ chức", value: rules.scopeNote },
  ];
}

const BLOCKERS: Record<string, string> = {
  NotApproved: "Chuyên viên PCCC chưa duyệt.",
  NotEffective: "Văn bản chưa tới ngày hiệu lực.",
  MissingInHoursTemplate: "Chưa có tình huống mẫu trong giờ làm việc.",
  MissingOffHoursTemplate: "Chưa có tình huống mẫu ngoài giờ làm việc.",
};

/** What still stops a hidden category from being offered to organizations. */
export const blockerTexts = (item: Pick<BuildingCategory, "activationBlockers">): string[] =>
  [...new Set((item.activationBlockers ?? []).map((code) => BLOCKERS[code] ?? "Còn điều kiện khác chưa đạt."))];
