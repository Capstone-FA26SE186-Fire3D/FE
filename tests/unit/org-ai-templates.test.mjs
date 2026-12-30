import test from "node:test";
import assert from "node:assert/strict";
import { asksForTemplates, detectOrgIntent } from "../../src/features/org-ai/floating/org-intent.ts";
import { findTemplates } from "../../src/features/org-ai/template-suggestions.ts";

test("template suggestions require a direct request, not a draft instruction or a how-to question", () => {
  for (const text of ["Gợi ý kịch bản mẫu", "Cho tôi xem mẫu ngoài giờ", "Co mau nao phu hop khong?", "Đề xuất mẫu cho trường học", "Tìm mẫu kịch bản", "Có mẫu nào dùng được không?", "Gợi ý mẫu kịch bản phòng cháy chữa cháy"]) {
    assert.equal(asksForTemplates(text), true, text);
    assert.equal(detectOrgIntent(text), "Answer", text);
  }
  for (const text of ["Tạo kịch bản", "Tạo kịch bản theo mẫu", "Gợi ý kịch bản ngoài giờ", "Không cần gợi ý mẫu",
    "Đừng đề xuất mẫu", "ko cần tìm mẫu", "Kịch bản mẫu là gì?", "Thư viện mẫu", "Cách tìm mẫu?", "Gợi ý màu nào cho biển báo?", "Tìm biểu mẫu PC06", "Mẫu tiêu chí chấm điểm nào?"]) {
    assert.equal(asksForTemplates(text), false, text);
  }
});

const catalog = { supportsTemplateCategories: true, items: [
  { code: "School", label: "Trường học", isActive: true },
  { code: "Home", label: "Nhà ở", isActive: true },
] };
const item = (id, workingHours, buildingCategoryCode = "School") => ({
  kind: "ScenarioTemplate", id, isActive: true, buildingCategoryCode,
  latestPublished: { name: id, kind: "ScenarioTemplate", status: "Published", payload: { state: { workingHours } } },
});
const read = async (page) => ({ page, total: 6, pageSize: 3, items: page === 1
  ? [{ ...item("inactive", "OffHours"), isActive: false }, item("day", "InHours"), item("home", "OffHours", "Home")]
  : [item("night", "OffHours"), { ...item("hidden", "OffHours"), latestPublished: null }, item("unlinked", "OffHours", null)] });

test("matches published active category and requested hours across pages, with explicit category first", async () => {
  const result = await findTemplates("Gợi ý mẫu ngoài giờ", "School", catalog, read);
  assert.deepEqual(result, [{ id: "night", name: "night", hours: "Ngoài giờ làm việc", category: "Trường học" }]);
  assert.deepEqual((await findTemplates("Gợi ý mẫu cho nhà ở", "School", catalog, read)).map(x => x.id), ["home"]);
  assert.deepEqual(await findTemplates("Gợi ý mẫu trong giờ", "Home", catalog, read), []);
});

test("stops after three matches and returns no raw payload", async () => {
  const result = await findTemplates("Tìm mẫu", null, catalog, async page => {
    assert.equal(page, 1);
    return { page, pageSize: 4, total: 20, items: ["a", "b", "c", "d"].map(id => item(id, "InHours")) };
  });
  assert.deepEqual(result.map(x => x.id), ["a", "b", "c"]);
  assert.equal("payload" in result[0], false);
});
