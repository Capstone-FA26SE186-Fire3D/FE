import { expect, test, type Page } from "@playwright/test";

const admin = { id: "admin-1", email: "admin@fire3d.test", fullName: "Platform Admin", role: 0, organizationId: null };
const organization = { id: "org-1", name: "Fire3D Lab", slug: "fire3d-lab", isActive: true, createdAt: "2026-09-28T00:00:00Z", updatedAt: "2026-09-28T00:00:00Z" };
const created = { id: "org-2", name: "Trường An Toàn", slug: "truong-an-toan", isActive: true, createdAt: "2026-09-28T01:00:00Z", updatedAt: "2026-09-28T01:00:00Z" };

async function signIn(page: Page, user: object = admin) {
  await page.addInitScript((stored) => sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify(stored)), { accessToken: "platform-admin-token", refreshToken: "refresh-token" });
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user }));
}

test("admin opens the existing category catalog from Organizations or accent-free quick search", async ({ page }) => {
  await signIn(page);
  await page.addInitScript(() => localStorage.setItem("fire3d-recent-buildings", JSON.stringify([{ id: "other", name: "Nhà riêng tổ chức" }])));
  await page.route("**/api/organizations?*", route => route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 20 } }));
  await page.route("**/api/admin/**", route => route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1 } }));
  const methods: string[] = [];
  await page.route("**/api/admin/building-categories", route => {
    methods.push(route.request().method());
    return route.fulfill({ json: {
      allowedRuleKeys: ["Apartment", "School"],
      items: [{ code: "Apartment", label: "Chung cư", isActive: true, ruleKey: "Apartment", version: 1, etag: '"1"' }],
    } });
  });
  await page.goto("/admin/organizations");
  const link = page.getByRole("main").getByRole("link", { name: "Loại công trình", exact: true });
  await expect(link).toHaveAttribute("href", "/admin/building-categories");
  await link.click();
  await expect(page.getByTestId("building-category-row")).toContainText("Chung cư");
  await page.goBack();
  await expect(link).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  await expect(palette.getByText("Nhà riêng tổ chức")).toHaveCount(0);
  await palette.getByRole("combobox").fill("loai cong trinh");
  await palette.getByText("Loại công trình", { exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/building-categories$/);
  await expect(page.getByLabel("Tên hiển thị")).toHaveValue("Chung cư");
  expect(methods.length).toBeGreaterThan(0);
  expect(methods.every(method => method === "GET")).toBe(true);
});

test("the category catalog has one entry in the sidebar and quick search, none under commerce, and stays closed to organizations", async ({ page, browser }) => {
  await signIn(page);
  await page.route("**/api/organizations?*", route => route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 20 } }));
  await page.route("**/api/admin/**", route => route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 1 } }));
  await page.route("**/api/admin/building-categories", route => route.fulfill({ json: { allowedRuleKeys: ["Apartment"], items: [] } }));
  await page.goto("/admin/commerce");
  await expect(page.getByRole("tab", { name: "Báo giá" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Loại công trình" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  const palette = page.getByTestId("command-palette");
  await palette.getByRole("combobox").fill("loai cong trinh");
  await expect(palette.getByRole("option", { name: "Loại công trình" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.locator(".ops-nav").getByRole("link", { name: "Loại công trình", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/building-categories$/);
  await expect(page.getByRole("heading", { name: "Loại công trình", level: 1 })).toBeVisible();

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const orgPage = await context.newPage();
  let reads = 0;
  await signIn(orgPage, { id: "o", email: "o@fire3d.test", fullName: "Org", role: 1, organizationId: "org-1" });
  await orgPage.route("**/api/admin/building-categories", route => { reads++; return route.fulfill({ status: 403, json: { code: "FORBIDDEN" } }); });
  await orgPage.goto("/admin/building-categories");
  await expect(orgPage.getByText("Không có quyền truy cập").first()).toBeVisible();
  expect(reads).toBe(0);
  await context.close();
});

test("PlatformAdmin creates, reviews and locks an Organization through the Fire3D API (mock)", async ({ page }) => {
  let createPayload: unknown;
  let statusPayload: unknown;
  const listQueries: string[] = [];

  await signIn(page);
  await page.route("**/api/organizations?*", (route) => { listQueries.push(new URL(route.request().url()).search); return route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 20 } }); });
  await page.route("**/api/organizations/org-1", (route) => route.fulfill({ json: organization }));
  await page.route("**/api/organizations", async (route) => {
    if (route.request().method() === "POST") {
      createPayload = route.request().postDataJSON();
      await route.fulfill({ status: 201, json: created });
      return;
    }
    await route.continue();
  });
  await page.route("**/api/organizations/org-1/status", async (route) => {
    statusPayload = route.request().postDataJSON();
    await route.fulfill({ json: { ...organization, isActive: false } });
  });
  await page.route("**/api/organizations/org-2", (route) => route.fulfill({ json: created }));

  await page.goto("/admin/organizations");
  await expect(page.getByRole("heading", { name: "Tổ chức", exact: true })).toBeVisible();

  // Row click opens the detail drawer, which is deep-linkable and only shows fields the API returns.
  await page.getByTestId("organizations-table").getByRole("row", { name: /Fire3D Lab/ }).click();
  await expect(page).toHaveURL(/organization=org-1/);
  const detail = page.getByTestId("organization-drawer");
  await expect(detail.getByRole("link", { name: "Tạo tài khoản tổ chức" })).toHaveAttribute("href", "/admin/accounts?organizationId=org-1");
  await expect(detail.getByRole("link", { name: "Xem công trình" })).toHaveAttribute("href", "/admin/organizations/org-1/buildings");
  await expect(detail.getByText("Chờ BE: địa chỉ và số điện thoại")).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "Sửa hồ sơ" })).toBeVisible();

  // Locking lives in the drawer footer and needs an explicit confirmation.
  await detail.getByRole("button", { name: "Vô hiệu hóa tổ chức" }).click();
  const confirm = page.getByRole("dialog", { name: "Vô hiệu hóa tổ chức?" });
  expect(statusPayload).toBeUndefined();
  await confirm.getByRole("button", { name: "Vô hiệu hóa", exact: true }).click();
  await expect.poll(() => statusPayload).toEqual({ isActive: false });
  await expect(page.getByText("Đã vô hiệu hóa tổ chức")).toBeVisible();

  // Create.
  await page.goto("/admin/organizations");
  await page.getByRole("button", { name: "Tạo tổ chức", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Tạo tổ chức" });
  await form.getByLabel("Tên tổ chức").fill("Trường An Toàn");
  await expect(form.getByLabel("Đường dẫn rút gọn")).toHaveValue("truong-an-toan");
  await form.getByRole("button", { name: "Tạo tổ chức" }).click();
  await expect.poll(() => createPayload).toEqual({ name: "Trường An Toàn", slug: "truong-an-toan" });
  await expect(page.getByText("Đã tạo tổ chức", { exact: true })).toBeVisible();
  expect(listQueries.length).toBeGreaterThan(0);
});

test("organization list keeps filters and page in the URL and queries the API with them", async ({ page }) => {
  const queries: URLSearchParams[] = [];
  await signIn(page);
  await page.route("**/api/organizations?*", (route) => { queries.push(new URL(route.request().url()).searchParams); return route.fulfill({ json: { items: [organization], totalCount: 45, page: 2, pageSize: 20 } }); });

  await page.goto("/admin/organizations?page=2&status=false&q=lab");
  const statusChip = page.getByRole("button", { name: /^Trạng thái:/ });
  await expect(statusChip).toHaveAttribute("data-value", "false");
  await expect(statusChip).toContainText("Vô hiệu");
  await expect(page.getByLabel("Tìm tổ chức")).toHaveValue("lab");
  await expect.poll(() => queries.at(-1)?.toString()).toContain("page=2");
  expect(queries.at(-1)?.get("isActive")).toBe("false");
  expect(queries.at(-1)?.get("search")).toBe("lab");

  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page).toHaveURL(/page=3/);
  await statusChip.click();
  await page.getByRole("option", { name: "Hoạt động" }).click();
  await expect(page).not.toHaveURL(/page=/);
  await expect(page).toHaveURL(/status=true/);
});

test("organization admin shows empty, error-with-retry and rejects duplicate slugs without losing input", async ({ page }) => {
  let fail = true;
  await signIn(page);
  await page.route("**/api/organizations?*", (route) => {
    if (fail) return route.fulfill({ status: 500, json: { title: "boom" } });
    return route.fulfill({ json: { items: [], totalCount: 0, page: 1, pageSize: 20 } });
  });
  await page.route("**/api/organizations", (route) => route.fulfill({ status: 409, json: { code: "SLUG_EXISTS", title: "Slug exists" } }));

  await page.goto("/admin/organizations");
  await expect(page.getByText("Không tải được danh sách tổ chức")).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByText("Chưa có tổ chức")).toBeVisible();

  await page.getByRole("button", { name: "Tạo tổ chức", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "Tạo tổ chức" });
  await form.getByLabel("Tên tổ chức").fill("Trùng");
  await form.getByRole("button", { name: "Tạo tổ chức" }).click();
  await expect(form.getByText(/Đường dẫn rút gọn này đã được dùng/)).toBeVisible();
  await expect(form.getByLabel("Tên tổ chức")).toHaveValue("Trùng");
});

test("organization admin denies non-admin roles", async ({ page }) => {
  await signIn(page, { id: "o", email: "o@fire3d.test", fullName: "Org", role: 1, organizationId: "org-1" });
  await page.goto("/admin/organizations");
  await expect(page.getByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
});

test("Accounts form receives Organization scope from the admin handoff", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/organizations?*", (route) => route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 100 } }));
  await page.route("**/api/accounts?*", (route) => route.fulfill({ json: { items: [], totalCount: 0, page: 1, pageSize: 50 } }));

  await page.goto("/admin/accounts?organizationId=org-1");

  await page.getByRole("button", { name: "Tạo tài khoản", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Tạo tài khoản" });
  // Fixed-choice fields are comboboxes (Admin v2): the trigger shows the chosen label.
  await expect(form.getByRole("combobox", { name: "Vai trò" })).toHaveText("Tài khoản tổ chức");
  await expect(form.getByRole("combobox", { name: "Tổ chức" })).toHaveText("Fire3D Lab");
});

test("PlatformAdmin sees today's IFC processing use and sets the daily limit of an Organization or of everyone (BE#219, mock)", async ({ page }) => {
  // Evidence level: mock of BE `docs/processing-worker.md` (BE main @ f589374); not the real API.
  let usage = { organizationId: "org-1", dailyLimit: 20, source: "Configuration", policyId: null as string | null, used: 3, remaining: 17, resetsAt: "2026-11-26T00:00:00Z" };
  const posts: Array<Record<string, unknown>> = [];
  await signIn(page);
  await page.route("**/api/organizations?*", (route) => route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 20 } }));
  await page.route("**/api/organizations/org-1", (route) => route.fulfill({ json: organization }));
  await page.route("**/api/admin/organizations/org-1/ifc-processing", (route) => route.fulfill({ json: usage }));
  await page.route("**/api/admin/ifc-processing/policies", (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posts.push(body);
    if (body.organizationId && body.dailyLimit !== null) usage = { ...usage, dailyLimit: body.dailyLimit as number, source: "Organization", policyId: "p-1", remaining: Math.max(0, (body.dailyLimit as number) - usage.used) };
    else if (body.organizationId) usage = { ...usage, dailyLimit: 20, source: "Default", policyId: null, remaining: 17 };
    return route.fulfill({ status: 201, json: { id: "p-1", organizationId: body.organizationId ?? null, policyKind: "DailyGeometryRuns", dailyLimit: body.dailyLimit, effectiveFrom: "2026-11-25T00:00:00Z", note: body.note ?? null, createdAt: "2026-11-25T00:00:00Z" } });
  });

  await page.goto("/admin/organizations?organization=org-1");
  const panel = page.getByTestId("ifc-processing-limit");
  await expect(panel).toContainText("20 lượt");
  await expect(panel).toContainText("mức chung cho mọi tổ chức");
  await expect(panel).toContainText("3 lượt, còn 17 lượt");
  await expect(panel.getByTestId("ifc-limit-reset")).toHaveCount(0); // nothing to reset while the default applies

  await panel.getByTestId("ifc-limit-edit").click();
  await panel.getByTestId("ifc-limit-input").fill("2,5");
  await panel.getByTestId("ifc-limit-save").click();
  await expect(panel.getByRole("alert")).toContainText("Nhập số nguyên từ 0 đến");
  expect(posts).toHaveLength(0);
  await panel.getByTestId("ifc-limit-input").fill("5");
  await panel.getByTestId("ifc-limit-save").click();
  await expect(panel).toContainText("5 lượt");
  await expect(panel).toContainText("mức riêng của tổ chức này");
  expect(posts[0]).toEqual({ organizationId: "org-1", dailyLimit: 5 });

  // Removing the override is a version with dailyLimit null for that Organization.
  await panel.getByTestId("ifc-limit-reset").click();
  await expect(panel).toContainText("mức chung cho mọi tổ chức");
  expect(posts[1]).toEqual({ organizationId: "org-1", dailyLimit: null });

  // The default of every Organization carries no organizationId.
  await panel.getByTestId("ifc-limit-edit").click();
  await panel.getByTestId("ifc-limit-target").selectOption("default");
  await panel.getByTestId("ifc-limit-input").fill("0");
  await panel.getByTestId("ifc-limit-save").click();
  await expect.poll(() => posts.length).toBe(3);
  expect(posts[2]).toEqual({ dailyLimit: 0 });
});
