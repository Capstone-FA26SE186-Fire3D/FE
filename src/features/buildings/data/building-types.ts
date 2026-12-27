/**
 * The built-in building types and their labels. The list an organization can choose from is the active items of the
 * server catalog; these two are the only ones in scope today (supervisor direction, 23/11/2026; BE#212): apartment buildings and schools from
 * primary school up. Nurseries and kindergartens are out: small children cannot play the drill. The API stores the value
 * (`Apartment` | `School`, exact case); people read the label. A building saved before BE#212 with another type comes
 * back with `null` and must choose again when edited.
 */
export const buildingTypes = [
  { value: "Apartment", label: "Chung cư" },
  { value: "School", label: "Trường học" },
] as const;

/**
 * Scope note shown under the building type. The nursery limits are where a nursery alone would reach Group 2 of
 * Phụ lục II (mục 2); using them as the cut-off is the team's own choice; no rule for a nursery inside an apartment building was found.
 */
const SCOPE_HINTS: Record<string, string> = {
  Apartment: "Chung cư dùng để ở. Chưa hỗ trợ chung cư có trung tâm thương mại, siêu thị, chợ, hoặc nhà trẻ từ 50 cháu hay từ 500 m². Cửa hàng và nhà trẻ nhỏ ở tầng dưới không nằm trong bài luyện.",
  School: "Trường học: từ tiểu học trở lên. Học viên phải từ đủ 13 tuổi; ở trường tiểu học, người luyện là giáo viên và nhân viên.",
};

export const buildingTypeScopeHint = (value: string | null | undefined): string | undefined => (value ? SCOPE_HINTS[value] : undefined);

/** The API stores a category code (`Apartment`), never its label; the server decides whether the code is in use. */
export const isBuildingTypeCode = (value: string): boolean => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(value);

export const buildingTypeLabel = (value: string | null | undefined): string => buildingTypes.find((type) => type.value === value)?.label ?? "";

/** Fire risk group the API computes from type, floors and floor area (Phụ lục II Nghị định 105/2025/NĐ-CP). */
const RISK_GROUPS: Record<string, { label: string; tone: "danger" | "warning" | "neutral"; note: string }> = {
  Group1: { label: "Nhóm 1", tone: "danger", note: "Cơ sở thuộc Nhóm 1 còn có phương án chữa cháy PC08 do cơ quan Công an lập." },
  Group2: { label: "Nhóm 2", tone: "warning", note: "Cơ sở thuộc Nhóm 2 còn có phương án chữa cháy PC08 do cơ quan Công an lập." },
  BelowThreshold: { label: "Không thuộc Nhóm 1, 2", tone: "neutral", note: "Cơ sở không thuộc Nhóm 1 hoặc Nhóm 2 của Phụ lục II, nhưng vẫn phải có phương án chữa cháy theo Mẫu PC06." },
};

export const riskGroupInfo = (value: string | null | undefined) => (value ? RISK_GROUPS[value] ?? null : null);
