import { expect, test, type Page } from "@playwright/test";
import { installLibraryBackend, LibraryBackend, signIn } from "./library-mock";

async function setup(page: Page) {
  const backend = new LibraryBackend();
  const seed = (code: string, name: string, workingHours: string, active = true) => {
    backend.seedItem("ScenarioTemplate", code, { isActive: active });
    return backend.seedVersion(code, { name, payload: { state: { workingHours } }, publish: true });
  };
  seed("TPL-PC06-CC-01-IN", "Cháy bếp căn hộ", "InHours");
  seed("TPL-PC06-CC-01-OFF", "Báo cháy ban đêm", "OffHours");
  seed("TPL-PC06-TH-01-IN", "Thoát khỏi lớp", "InHours");
  seed("TPL-PC06-CC-CU", "Mẫu cũ", "OffHours", false);
  await signIn(page, backend, "admin");
  await installLibraryBackend(page, backend);
  const items = ["Apartment", "School"].map((code, i) => ({
    code, label: i ? "Trường học" : "Chung cư", isActive: true, ruleKey: code, version: 1, etag: '"1"', activationBlockers: [],
  }));
  await page.route("**/api/admin/building-categories", route => route.fulfill({ json: { items, supportsReview: true } }));
  return { backend };
}

test("library filters by time inside each family and keeps archived templates accessible", async ({ page }) => {
  await setup(page);
  await page.goto("/admin/library?kind=ScenarioTemplate");
  const group = page.getByRole("region", { name: "Chung cư" });
  await expect(group.getByText("Cháy bếp căn hộ")).toBeVisible();
  await expect(page.getByText("Thoát khỏi lớp")).toBeVisible();
  await group.getByRole("tab", { name: /Ngoài giờ/ }).click();
  await expect(group.getByText("Báo cháy ban đêm")).toBeVisible();
  await expect(page.getByText("Mẫu cũ")).toHaveCount(0);
  await page.getByRole("button", { name: /^Trạng thái:/ }).click();
  await page.getByRole("option", { name: "Ngừng dùng" }).click();
  await expect(group.getByText("Mẫu cũ")).toBeVisible();
});

test("missing slot preselects the category and hour without a separate linking request", async ({ page }) => {
  const { backend } = await setup(page);
  const category = { code: "C123", label: "Khách sạn", isActive: false, ruleKey: null, version: 1, etag: '"1"',
    templateCounts: { inHours: 1, offHours: 0 }, activationBlockers: ["NotApproved", "MissingOffHoursTemplate"] };
  const links: string[] = [];
  await page.route("**/api/admin/building-categories/*/templates", route => {
    links.push(route.request().method());
    return route.abort();
  });
  await page.route("**/api/admin/building-categories", route => {
    const published = backend.versions.some(version => version.status === "Published"
      && (version.payload.state as { workingHours?: string })?.workingHours === "OffHours"
      && backend.items.some(item => item.id === version.itemId && item.buildingCategoryCode === category.code));
    const current = published ? { ...category, templateCounts: { inHours: 1, offHours: 1 }, activationBlockers: ["NotApproved"] } : category;
    return route.fulfill({ json: { items: [current], supportsReview: true, supportsTemplateCategories: true } });
  });
  await page.goto("/admin/building-categories");
  const row = page.getByTestId("building-category-row");
  await expect(row.getByText("Thiếu ngoài giờ")).toBeVisible();
  await expect(row.getByRole("checkbox")).toBeDisabled();
  await row.getByRole("button", { name: "Bổ sung mẫu" }).click();
  await expect(page.getByRole("combobox", { name: "Loại công trình" })).toContainText("Khách sạn");
  await expect(page.getByRole("radio", { name: "Ngoài giờ làm việc" })).toBeChecked();
  await expect(page.getByTestId("new-item-code")).toHaveCount(0);
  await page.getByTestId("create-item").click();
  await expect(page.getByTestId("field-working-hours")).toHaveValue("OffHours");
  expect(backend.items.at(-1)?.buildingCategoryCode).toBe("C123");
  await page.getByRole("textbox", { name: /Tên phiên bản/ }).fill("Khách sạn · Ca tối");
  await page.getByTestId("tpl-name").fill("Ca tối");
  await page.getByTestId("save-version").click();
  await page.getByTestId("publish-version").click();
  await page.getByTestId("confirm-publish").click();
  await expect(row.getByText("Đủ hai khung giờ")).toBeVisible();
  await expect(row.getByRole("checkbox")).toBeDisabled();
  await expect(row.getByText("Chuyên viên PCCC chưa duyệt.")).toBeVisible();
  expect(links).toEqual([]);
});

test("direct creation asks for a category and hour and never shows a manual linking action", async ({ page }) => {
  await setup(page);
  await page.goto("/admin/library?kind=ScenarioTemplate");
  await expect(page.getByRole("button", { name: /Gắn mẫu/ })).toHaveCount(0);
  await page.getByTestId("add-item").click();
  await page.getByTestId("create-item").click();
  await expect(page.getByText("Chọn loại công trình.", { exact: true })).toBeVisible();
  await expect(page.getByText("Chọn một khung giờ.")).toBeVisible();
  await page.getByRole("combobox", { name: "Loại công trình" }).click();
  await page.getByRole("option", { name: /Trường học/ }).click();
  await page.getByRole("radio", { name: "Trong giờ làm việc" }).check();
  await page.getByTestId("create-item").click();
  await expect(page.getByTestId("field-working-hours")).toHaveValue("InHours");
});
