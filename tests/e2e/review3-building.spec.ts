import { expect, test, type Page } from "@playwright/test";
import { EXPOSED } from "./api-headers";

// Synthetic route mocks verify UI contracts; they are not service/real-IFC acceptance.
const owner = { id: "owner", email: "owner@fire3d.test", fullName: "Review owner", username: "review.owner", role: 1, organizationId: "org-1", profileRevision: 1 };
const building = { id: "building-1", name: "Cơ sở kiểm thử Review 3", buildingType: "School", totalFloors: 3, isActive: true, organizationId: "org-1", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", location: null, contact: null, riskGroup: null, riskStatus: "Incomplete", riskMissingFields: ["floorAreaSquareMeters"] };
const revision = { id: "rev-1", buildingId: building.id, versionLabel: "IFC tổng hợp kiểm thử", status: "ReadyForScenario", createdAt: "2026-12-01T00:00:00Z", sourceDocument: { id: "source", originalFilename: "synthetic.ifc", fileSizeBytes: 100, quarantineStatus: "Accepted", createdAt: "2026-12-01T00:00:00Z" } };
const counts = { storeys: 3, spaces: 20001, doors: 40, stairs: 1, stairFlights: 2, ramps: 1, rampFlights: 0 };
const evidence = { schemaVersion: "fet3d.ifc-inventory/1", source: "worker", counts, lists: { spaces: { sourceCount: 20001, emittedCount: 20000, limit: 20000, complete: false }, portals: { sourceCount: 44, emittedCount: 44, limit: 20000, complete: true } }, mapping: { missingGeometryCount: 2, missingSemanticCount: 0 } };
const category = { code: "School", label: "Trường học theo danh mục", isActive: true, ruleKey: "School", version: 3, etag: '"3"' };
const job = { id: "job-1", revisionId: "rev-1", sourceDocumentId: "source", scenarioVersionId: null, kind: "Geometry", status: "Succeeded", createdAt: "2026-12-01T00:00:00Z" };
const validation = { id: "run", revisionId: "rev-1", processingJobId: "job-1", processingAttemptId: "attempt-1", artifactId: null, scenarioVersionId: null, scope: "Geometry", validatorVersion: "synthetic/1", status: "Passed", summary: {}, startedAt: null, finishedAt: "2026-12-01T00:00:00Z", createdAt: "2026-12-01T00:00:00Z" };
const paged = (items: unknown[]) => ({ items, totalCount: items.length, page: 1, pageSize: 100 });

async function setup(page: Page, admin = false) {
  await page.addInitScript(() => { sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify({ accessToken: "review3-test-token", refreshToken: "test-refresh" })); localStorage.setItem("fire3d-org-tour", "done"); });
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { ...owner, role: admin ? 0 : 1 }, headers: { ...EXPOSED, ETag: '"1"' } });
    if (path.endsWith("building-categories")) return route.fulfill({ json: { items: [category], allowedRuleKeys: ["School", "Apartment"] } });
    if (path === "/api/buildings") return route.fulfill({ json: paged([building]) });
    if (path === `/api/buildings/${building.id}`) return route.fulfill({ json: building, headers: { ...EXPOSED, ETag: '"7"' } });
    if (path.endsWith("/revisions")) return route.fulfill({ json: paged([revision]) });
    if (path.endsWith("/scenarios")) return route.fulfill({ json: paged([]) });
    if (path.endsWith("/processing-jobs")) return route.fulfill({ json: paged(url.pathname.includes("rev-1") ? [job] : []) });
    if (path === "/api/processing-jobs/job-1") return route.fulfill({ json: { job, inputHash: "a".repeat(64), currentAttemptId: "attempt-1", currentAttempt: { id: "attempt-1", attemptNumber: 1, status: "Succeeded", toolchainVersion: "synthetic/1", startedAt: "2026-12-01T00:00:00Z", finishedAt: "2026-12-01T00:00:00Z", outputHash: null } } });
    if (path === "/api/processing-jobs/job-1/qa") return route.fulfill({ json: { jobId: "job-1", currentAttemptId: "attempt-1", validationRuns: paged([validation]) } });
    if (path.endsWith("/issues")) return route.fulfill({ json: paged([{ id: "summary", revisionId: "rev-1", validationRunId: "run", processingAttemptId: "attempt-1", issueCode: "IFC_INVENTORY_SUMMARY", severity: "Info", status: "Open", evidence, isCurrentAttempt: true, createdAt: "2026-12-01T00:00:00Z" }]) });
    if (path === "/api/address-catalog/provinces") return route.fulfill({ json: { items: [{ code: "01", name: "Tỉnh mẫu một" }, { code: "02", name: "Tỉnh mẫu hai" }], source: "SYNTHETIC TEST", version: "test/1" } });
    if (path === "/api/address-catalog/wards") return route.fulfill({ json: { items: [{ code: url.searchParams.get("provinceCode") === "01" ? "001" : "002", name: url.searchParams.get("provinceCode") === "01" ? "Xã mẫu một" : "Xã mẫu hai", provinceCode: url.searchParams.get("provinceCode") }], source: "SYNTHETIC TEST", version: "test/1" } });
    return route.fulfill({ json: paged([]) });
  });
}

for (const width of [1280, 375]) {
  test(`building list requests a scoped preview only on demand at ${width}px`, async ({ page }) => {
    await setup(page);
    await page.setViewportSize({ width, height: 800 });
    const requests: (string | null)[] = [];
    await page.route("**/api/buildings/building-1/editor-preview?*", route => {
      requests.push(new URL(route.request().url()).searchParams.get("revisionId"));
      return route.fulfill({ status: 403, json: { code: "FORBIDDEN" } });
    });
    await page.goto("/workspace/buildings");
    const preview = page.getByRole("button", { name: `Xem mô hình 3D của ${building.name}` });
    await expect(preview).toBeVisible();
    expect(requests).toHaveLength(0);
    await preview.click();
    const modal = page.getByRole("dialog", { name: building.name });
    await expect(modal).toContainText(revision.versionLabel);
    await expect(modal).toContainText("Không tải được bản xem trước 3D");
    expect(requests).toEqual([revision.id]);
    await expect(modal.locator("canvas")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await expect(page).toHaveURL(/\/workspace\/buildings$/);
    await page.getByRole("button", { name: "Thêm công trình", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Tạo công trình" });
    await form.getByTestId("facility-section").locator("summary").click();
    await form.getByLabel("Trong giờ làm việc", { exact: true }).check();
    await expect(form.getByLabel("Ngoài giờ làm việc", { exact: true })).not.toBeChecked();
    await expect(form).toContainText("Chọn theo lịch trực");
    expect(await form.locator(".ops-dialog-body").evaluate(body => body.scrollWidth - body.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("worker totals, risk incompleteness and source-pinned confirmation remain separate", async ({ page }) => {
  await setup(page);
  let confirmed = false;
  let saved: { input: unknown; etag?: string; key?: string } | undefined;
  await page.route("**/api/buildings/building-1/facility-confirmations?*", async route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "attempt-1", buildingVersion: 7, etag: '"7"', declaration: { buildingType: "School", totalFloors: 3, floorAreaSquareMeters: null }, ifcReading: { source: "worker", counts, inventory: evidence }, current: confirmed ? { id: "confirm", actorId: "owner", confirmedAt: "2026-12-18T00:00:00Z", reason: "Đã đối chiếu mô hình tổng hợp" } : null, history: [] } }));
  await page.route("**/api/buildings/building-1/facility-confirmations", async route => {
    saved = { input: route.request().postDataJSON(), etag: route.request().headers()["if-match"], key: route.request().headers()["idempotency-key"] };
    confirmed = true;
    return route.fulfill({ json: {} });
  });
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  await expect(page.getByTestId("worker-inventory")).toContainText("20.001");
  await expect(page.getByTestId("worker-inventory")).toContainText("20000/20001");
  await expect(page.getByText("Chưa đủ dữ liệu phân nhóm nguy cơ", { exact: true })).toBeVisible();
  const confirmation = page.getByTestId("facility-confirmation");
  await expect(confirmation).toContainText("Chưa khai báo diện tích");
  await expect(confirmation).toContainText("Vế thang");
  await confirmation.getByLabel("Lý do xác nhận / ghi nhận chênh lệch").fill("Đã đối chiếu mô hình tổng hợp");
  await confirmation.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" }).click();
  await expect(confirmation.getByRole("status")).toContainText("Đã xác nhận lúc");
  await expect(confirmation).toContainText("Mã người xác nhận · owner");
  expect(saved?.input).toEqual({ sourceRevisionId: "rev-1", sourceAttemptId: "attempt-1", reason: "Đã đối chiếu mô hình tổng hợp" });
  expect(saved?.etag).toBe('"7"'); expect(saved?.key).toBeTruthy();
  await page.screenshot({ path: ".codex/local/review3-ifc-confirmation.png", fullPage: true });
});

test("lost confirmation responses reuse the original request even after source refresh", async ({ page }) => {
  await setup(page);
  const writes: { key: string; etag: string; input: unknown }[] = [];
  const receipts = new Set<string>();
  let records = 0, audits = 0, version = 7;
  await page.route("**/api/buildings/building-1", route => route.fulfill({ json: { ...building, updatedAt: new Date(Date.UTC(2026, 11, 18, 0, 0, version)).toISOString() }, headers: { ...EXPOSED, ETag: `"${version}"` } }));
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: `attempt-${version}`, buildingVersion: version, etag: `"${version}"`, declaration: { buildingType: "School", totalFloors: 3, floorAreaSquareMeters: null }, ifcReading: { source: "worker", counts }, current: null, history: [] } }));
  await page.route("**/api/buildings/building-1/facility-confirmations", async route => {
    const headers = route.request().headers();
    writes.push({ key: headers["idempotency-key"], etag: headers["if-match"], input: route.request().postDataJSON() });
    if (!receipts.has(headers["idempotency-key"])) { receipts.add(headers["idempotency-key"]); records++; audits++; }
    version++;
    if (writes.length < 3) return route.abort("failed");
    // A replay can describe the old snapshot; only GET tells whether it is still current.
    return route.fulfill({ json: { current: { actorId: "stale-replay" } } });
  });
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const panel = page.getByTestId("facility-confirmation");
  const reason = panel.getByLabel("Lý do xác nhận / ghi nhận chênh lệch");
  const submit = panel.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" });
  await reason.fill("Tầng 1: đã đối chiếu\nTầng 2: ghi nhận chênh lệch");
  for (let i = 0; i < 3; i++) {
    await submit.click();
    await expect(panel).toContainText(`bản ${8 + i}`);
    if (i === 0) {
      await page.getByRole("button", { name: "Thêm thao tác" }).click();
      await page.getByRole("menuitem", { name: "Tải lại dữ liệu" }).click();
      await expect(reason).toHaveValue("Tầng 1: đã đối chiếu\nTầng 2: ghi nhận chênh lệch");
    }
    if (i < 2) await expect(submit).toBeEnabled();
  }
  expect(writes).toHaveLength(3);
  expect(writes[1]).toEqual(writes[0]); expect(writes[2]).toEqual(writes[0]);
  expect(records).toBe(1); expect(audits).toBe(1);
  await expect(reason).toHaveValue("");
  await expect(panel).toContainText("Chưa có xác nhận còn hiệu lực");
  await expect(panel).not.toContainText("stale-replay");
});

test("confirmation reason errors appear at the field and preserve multiline input", async ({ page }) => {
  await setup(page);
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "attempt-1", buildingVersion: 7, etag: '"7"', declaration: { buildingType: "School", totalFloors: 3 }, ifcReading: { source: "worker", counts }, current: null, history: [] } }));
  await page.route("**/api/buildings/building-1/facility-confirmations", route => route.fulfill({ status: 422, json: { code: "VALIDATION_ERROR", errors: { reason: ["Ghi chú chứa ký tự không được hỗ trợ."] } } }));
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const reason = page.getByLabel("Lý do xác nhận / ghi nhận chênh lệch");
  await reason.fill("Tầng 1\nTầng 2");
  await page.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" }).click();
  await expect(reason).toHaveAttribute("aria-invalid", "true");
  await expect(reason).toHaveValue("Tầng 1\nTầng 2");
  await expect(page.getByText("Ghi chú chứa ký tự không được hỗ trợ.", { exact: true })).toBeVisible();
});

test("editing the reason after an ambiguous failure starts a new confirmation intent", async ({ page }) => {
  await setup(page);
  const writes: { key: string; reason: string }[] = [];
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "attempt-1", buildingVersion: 7, etag: '"7"', declaration: { buildingType: "School", totalFloors: 3 }, ifcReading: { source: "worker", counts }, current: null, history: [] } }));
  await page.route("**/api/buildings/building-1/facility-confirmations", route => {
    writes.push({ key: route.request().headers()["idempotency-key"], reason: route.request().postDataJSON().reason });
    return route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } });
  });
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const reason = page.getByLabel("Lý do xác nhận / ghi nhận chênh lệch");
  const submit = page.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" });
  await reason.fill("Lý do ban đầu"); await submit.click();
  await expect(submit).toBeEnabled();
  await reason.fill("Lý do đã sửa"); await submit.click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].reason).toBe("Lý do đã sửa");
  expect(writes[1].key).not.toBe(writes[0].key);
});

test("current and historical multiline notes retain line breaks and render as text", async ({ page }) => {
  await setup(page);
  const note = "Tầng 1: đã đối chiếu\nTầng 2: <img src=x onerror=alert(1)>";
  const saved = { id: "saved", actorId: "owner", confirmedAt: "2026-12-18T00:00:00Z", reason: note, sourceRevisionId: "rev-1", sourceAttemptId: "attempt-1", isCurrent: true };
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "attempt-1", buildingVersion: 7, etag: '"7"', declaration: { buildingType: "School", totalFloors: 3 }, ifcReading: { source: "worker", counts }, current: saved, history: [saved] } }));
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const panel = page.getByTestId("facility-confirmation");
  const current = panel.getByRole("status").filter({ hasText: "Đã xác nhận lúc" });
  await expect(current).toContainText(note);
  await expect(current).toHaveCSS("white-space", "pre-wrap");
  await panel.getByText("Lịch sử xác nhận (1)").click();
  await expect(panel.locator("li")).toContainText(note);
  await expect(panel.locator("li")).toHaveCSS("white-space", "pre-wrap");
  await expect(panel.locator("img")).toHaveCount(0);
});

test("a pending confirmation blocks repeat clicks and cannot clear another revision's note", async ({ page }) => {
  await setup(page);
  await page.route("**/api/buildings/building-1/revisions?*", route => route.fulfill({ json: paged([revision, { ...revision, id: "rev-2", versionLabel: "IFC bản tiếp theo" }]) }));
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => {
    const revisionId = new URL(route.request().url()).searchParams.get("revisionId");
    return route.fulfill({ json: { buildingId: "building-1", revisionId, sourceAttemptId: revisionId + "-attempt", buildingVersion: 7, etag: '"7"', declaration: { buildingType: "School", totalFloors: 3 }, ifcReading: { source: "worker", counts }, current: null, history: [] } });
  });
  let release!: () => void; let posts = 0;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/buildings/building-1/facility-confirmations", async route => { posts++; await wait; await route.fulfill({ json: {} }).catch(() => {}); });
  await page.goto("/workspace/buildings/building-1?tab=ifc&revision=rev-1");
  const reason = page.getByLabel("Lý do xác nhận / ghi nhận chênh lệch");
  await reason.fill("Ghi chú cũ");
  await page.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" }).click();
  await expect(page.getByRole("button", { name: "Đang xác nhận…" })).toBeDisabled();
  await expect(reason).toBeDisabled(); expect(posts).toBe(1);
  await page.getByRole("combobox", { name: "Bản IFC đang xem" }).click();
  await page.getByRole("option", { name: /IFC bản tiếp theo/ }).click();
  await expect(reason).toHaveValue("");
  await reason.fill("Ghi chú bản mới");
  release();
  await expect(reason).toHaveValue("Ghi chú bản mới"); expect(posts).toBe(1);
});

test("modern address clears ward after province change and does not invent district values", async ({ page }) => {
  await setup(page);
  let input: Record<string, unknown> | undefined;
  await page.route("**/api/buildings", async route => { input = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { ...building, ...input }, headers: { ...EXPOSED, ETag: '"1"' } }); });
  await page.goto("/workspace/buildings");
  await page.getByRole("button", { name: "Thêm công trình" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên công trình", { exact: true }).fill("Cơ sở địa chỉ mẫu");
  await dialog.getByRole("combobox", { name: "Loại công trình" }).click();
  await page.getByRole("option", { name: "Trường học theo danh mục" }).click();
  await dialog.getByRole("combobox", { name: "Tỉnh / Thành phố" }).click(); await page.getByRole("option", { name: "Tỉnh mẫu một" }).click();
  await dialog.getByRole("combobox", { name: "Phường / Xã" }).click(); await page.getByRole("option", { name: "Xã mẫu một" }).click();
  await dialog.getByRole("combobox", { name: "Tỉnh / Thành phố" }).click(); await page.getByRole("option", { name: "Tỉnh mẫu hai" }).click();
  await expect(dialog.getByRole("combobox", { name: "Phường / Xã" })).not.toContainText("Xã mẫu một");
  await dialog.getByRole("button", { name: "Tạo công trình", exact: true }).click();
  await expect.poll(() => input?.location).toEqual(expect.objectContaining({ provinceCode: "02", wardCode: null, city: null, district: null }));
});

test("admin category labels fit narrow screen and retain immutable rule mapping", async ({ page }) => {
  await setup(page, true);
  let payload: unknown; let etag: string | undefined;
  await page.route("**/api/admin/building-categories/School", async route => { payload = route.request().postDataJSON(); etag = route.request().headers()["if-match"]; return route.fulfill({ json: {} }); });
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/admin/commerce?tab=building-categories");
  const row = page.getByTestId("building-category-row");
  await row.getByLabel("Tên hiển thị").fill("Trường học với nhãn dài để kiểm tra bố cục quản trị ở mức phóng to");
  await row.getByRole("checkbox").uncheck();
  await row.getByRole("button", { name: "Lưu danh mục" }).click();
  await expect.poll(() => payload).toEqual({ label: "Trường học với nhãn dài để kiểm tra bố cục quản trị ở mức phóng to", isActive: false, ruleKey: "School" });
  expect(etag).toBe('"3"');
  await page.screenshot({ path: ".codex/local/review3-admin-category-narrow.png", fullPage: true });
});

test("legacy geometry with no complete inventory cannot be confirmed", async ({ page }) => {
  await setup(page);
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "legacy-attempt", buildingVersion: 7, etag: '\"7\"', declaration: { buildingType: "School", totalFloors: 3, floorAreaSquareMeters: null }, ifcReading: { source: "worker", counts: null, inventory: null }, current: null, history: [] } }));
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const panel = page.getByTestId("facility-confirmation");
  await expect(panel.getByText("Chưa thể xác nhận")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" })).toHaveCount(0);
  await expect(panel.getByLabel("Lý do xác nhận / ghi nhận chênh lệch")).toHaveCount(0);
  const attempt = panel.getByText(/Mã lượt xử lý · legacy-attempt/);
  await expect(attempt).toBeHidden();
  await panel.getByText("Thông tin cho bộ phận hỗ trợ").click();
  await expect(attempt).toBeVisible();
  await expect(panel).toContainText("Cần xử lý IFC bằng phiên bản mới");
});

test("catalog failure blocks new categories and offers explicit reload", async ({ page }) => {
  await setup(page);
  await page.route("**/api/building-categories", route => route.fulfill({ status: 503, json: { code: "CATALOG_UNAVAILABLE" } }));
  await page.goto("/workspace/buildings");
  await page.getByRole("button", { name: "Thêm công trình" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox", { name: "Loại công trình" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Tải lại loại công trình" })).toBeVisible();
});

test("confirmation conflict keeps the reason and requires the newly read source ETag", async ({ page }) => {
  await setup(page);
  let version = 7; const writes: string[] = [];
  await page.route("**/api/buildings/building-1/facility-confirmations?*", route => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-1", sourceAttemptId: "attempt-1", buildingVersion: version, etag: `\"${version}\"`, declaration: { buildingType: "School", totalFloors: 3, floorAreaSquareMeters: null }, ifcReading: { source: "worker", counts }, current: null, history: [] } }));
  await page.route("**/api/buildings/building-1/facility-confirmations", route => {
    writes.push(route.request().headers()["if-match"]);
    if (writes.length === 1) { version = 8; return route.fulfill({ status: 412, json: { code: "FACILITY_SOURCE_CHANGED" } }); }
    return route.fulfill({ json: {} });
  });
  await page.goto("/workspace/buildings/building-1?tab=ifc");
  const panel = page.getByTestId("facility-confirmation");
  const reason = panel.getByLabel("Lý do xác nhận / ghi nhận chênh lệch");
  await reason.fill("Giữ lý do khi có xung đột");
  await panel.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" }).click();
  await expect(reason).toHaveValue("Giữ lý do khi có xung đột");
  await expect(panel).toContainText("bản 8");
  await panel.getByRole("button", { name: "Xác nhận thông tin đã đối chiếu" }).click();
  await expect.poll(() => writes).toEqual(['\"7\"', '\"8\"']);
});

test("a late confirmation response for another revision never replaces the current source", async ({ page }) => {
  await setup(page);
  await page.route("**/api/buildings/building-1/revisions?*", route => route.fulfill({ json: paged([revision, { ...revision, id: "rev-2", versionLabel: "IFC bản tiếp theo" }]) }));
  let releaseOld!: () => void;
  const oldWait = new Promise<void>(resolve => { releaseOld = resolve; });
  await page.route("**/api/buildings/building-1/facility-confirmations?*", async route => {
    const revisionId = new URL(route.request().url()).searchParams.get("revisionId");
    if (revisionId === "rev-1") { await oldWait; }
    await route.fulfill({ json: { buildingId: "building-1", revisionId, sourceAttemptId: revisionId === "rev-1" ? "old-attempt" : "current-attempt", buildingVersion: 7, etag: '\"7\"', declaration: { buildingType: "School", totalFloors: 3, floorAreaSquareMeters: null }, ifcReading: { source: "worker", counts }, current: null, history: [] } }).catch(() => {});
  });
  const oldRequest = page.waitForRequest(request => request.url().includes("/facility-confirmations?") && new URL(request.url()).searchParams.get("revisionId") === "rev-1", { timeout: 20_000 });
  await page.goto("/workspace/buildings/building-1?tab=ifc&revision=rev-1");
  await oldRequest;
  await page.getByRole("combobox", { name: "Bản IFC đang xem" }).click();
  await page.getByRole("option", { name: /IFC bản tiếp theo/ }).click();
  await expect(page.getByTestId("facility-confirmation")).toContainText("current-attempt");
  releaseOld();
  await expect(page.getByTestId("facility-confirmation")).not.toContainText("old-attempt");
});

test("modern address readback uses verified ward/province and keeps legacy geography out of the current address", async ({ page }) => {
  await setup(page);
  await page.route("**/api/buildings/building-1", route => route.fulfill({ json: { ...building, location: { id: "location", address: "Đường mẫu", provinceCode: "01", wardCode: "001", city: "Thành phố cũ", district: "Quận cũ", latitude: null, longitude: null, geojson: null } }, headers: { ...EXPOSED, ETag: '\"7\"' } }));
  await page.goto("/workspace/buildings/building-1?tab=journey");
  const info = page.locator("#building-info");
  await expect(info).toContainText("Đường mẫu, Xã mẫu một, Tỉnh mẫu một");
  await expect(info).not.toContainText("Quận cũ");
  await expect(info).not.toContainText("Thành phố cũ");
  await expect(info).toContainText("Trường học theo danh mục");
});
