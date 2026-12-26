import { EXPOSED } from "./api-headers";
import { expect, test, type Page, type Route } from "@playwright/test";
import { sha256OfFile } from "../../src/features/buildings/sha256";
import { classifyUploadError, IfcPutError, uploadIfcRevision } from "../../src/features/buildings/ifc-upload";
import { checkIfcHeader, ifcCriteria, precheckIfcFile, scanIfcContent } from "../../src/features/buildings/ifc-precheck";
import { deriveQaVerdict } from "../../src/features/buildings/pipeline";
import { ApiError } from "../../src/api/types/common";
import { postLoginRoute, safeNext } from "../../src/features/auth/redirect";
import * as THREE from "three";
import { coreBounds } from "../../src/features/buildings/scene/particle-build";
import { placeGridUnder } from "../../src/features/buildings/components/runtime-preview-viewer";

// All network here is mocked with Playwright routes: evidence for UI behaviour, not for BE integration.

const IFC_HEADER = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');\nFILE_NAME('school.ifc','2026-11-23',(''),(''),'','','');\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n";
/** Smallest text the in-browser pre-check accepts: a storey, a room, a door and a wall. */
const VALID_IFC = `${IFC_HEADER}#1=IFCBUILDINGSTOREY('s');\n#2=IFCSPACE('r');\n#3=IFCDOOR('d');\n#4=IFCWALL('w');\nENDSEC;\nEND-ISO-10303-21;\n`;

/** Two storeys, a room on each (linked by IfcRelAggregates), no stair, lengths in millimetres. */
const TWO_STOREY_IFC = `${IFC_HEADER}#5=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#10=IFCBUILDINGSTOREY('s1');\n#11=IFCBUILDINGSTOREY('s2');\n#20=IFCSPACE('r1');\n#21=IFCSPACE('r2');\n#30=IFCDOOR('d');\n#31=IFCWALL('w');\n#32=IFCRELAGGREGATES('a1',#2,$,$,#10,(#20));\n#33=IFCRELAGGREGATES('a2',#2,$,$,#11,(#21));\nENDSEC;\nEND-ISO-10303-21;\n`;

const owner = { id: "owner", email: "owner@fire3d.test", fullName: "Nguyễn Văn A", username: "nguyen.van.a", role: 1, organizationId: "org-1", profileRevision: 1 };
const admin = { id: "admin", email: "admin@fire3d.test", fullName: "Platform Admin", role: 0, organizationId: null, profileRevision: 1 };
const building = { id: "building-1", name: "Trường Tiểu học", buildingType: "School", totalFloors: 3, isActive: true, organizationId: "org-1", createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z", location: { id: "loc-1", address: "1 Test Street", city: "Hà Nội", district: "Cầu Giấy", latitude: null, longitude: null, geojson: null }, contact: null };
const rev1 = { id: "rev-1", buildingId: "building-1", versionLabel: "IFC rev. 01", status: "ReadyForScenario", createdAt: "2026-10-01T00:00:00Z", sourceDocument: { id: "src-1", originalFilename: "school.ifc", fileSizeBytes: 128, quarantineStatus: "Accepted", createdAt: "2026-10-01T00:00:00Z" } };
const rev2 = { id: "rev-2", buildingId: "building-1", versionLabel: "IFC rev. 02", status: "Uploaded", createdAt: "2026-10-02T00:00:00Z", sourceDocument: { id: "src-2", originalFilename: "school2.ifc", fileSizeBytes: 256, quarantineStatus: "Accepted", createdAt: "2026-10-02T00:00:00Z" } };
const page1 = <T,>(items: T[]) => ({ items, totalCount: items.length, page: 1, pageSize: 20 });

async function signIn(page: Page, user: typeof owner | typeof admin = owner) {
  await page.addInitScript(() => {
    sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify({ accessToken: "ops-access", refreshToken: "ops-refresh" }));
    localStorage.setItem("fire3d-org-tour", "done"); // the spotlight tour must never cover the page under test
  });
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user, headers: { ...EXPOSED, ETag: '"1"' } }));
}

/** Combobox (`src/components/ui/combobox.tsx`): a `button[role=combobox]` that opens a cmdk list; picks an option by its text. */
async function pickOption(page: Page, label: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}
/** The IFC tab's "Bản IFC đang xem" combobox shows "<label> · <status>". */
const selectRevision = (page: Page, versionLabel: string) => pickOption(page, "Bản IFC đang xem", new RegExp(`^${versionLabel}`));
/** "···" row menu of a DataTable row. */
async function rowAction(page: Page, rowId: string, item: RegExp) {
  await page.locator(`tr[data-row-id="${rowId}"]`).getByRole("button", { name: "Thao tác" }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

type Mock = { revisions?: unknown[]; jobs?: () => unknown[]; qa?: unknown; issues?: unknown[]; scenarios?: unknown[]; preview?: unknown };

/** Default happy-path mocks; each test overrides the routes it cares about (later routes win). */
async function mockBuilding(page: Page, mock: Mock = {}) {
  await page.route("**/api/buildings/building-1", (route) => route.fulfill({ json: building, headers: { ...EXPOSED, ETag: '"3"' } }));
  await page.route("**/api/buildings/building-1/revisions?*", (route) => route.fulfill({ json: page1(mock.revisions ?? [rev2, rev1]) }));
  await page.route("**/api/buildings/building-1/scenarios?*", (route) => route.fulfill({ json: page1(mock.scenarios ?? []) }));
  await page.route("**/api/scenarios/*/versions?*", (route) => route.fulfill({ json: page1([]) }));
  // Fresh revision read while a Succeeded job waits for QA to settle the status.
  await page.route("**/api/revisions/*", (route) => route.fulfill({ json: (mock.revisions ?? [rev2, rev1]).find((item) => (item as { id: string }).id === route.request().url().split("/").pop()) }));
  await page.route("**/api/revisions/*/processing-jobs?*", (route) => route.fulfill({ json: page1(mock.jobs?.() ?? []) }));
  await page.route("**/api/revisions/*/issues?*", (route) => route.fulfill({ json: page1(mock.issues ?? []) }));
  await page.route("**/api/revisions/*/processing-logs?*", (route) => route.fulfill({ json: page1([]) }));
  await page.route("**/api/revisions/*/artifacts?*", (route) => route.fulfill({ json: page1([]) }));
  await page.route("**/api/revisions/*/bim-facts?*", (route) => route.fulfill({ json: page1([]) }));
  await page.route("**/api/revisions/*/annotations", (route) => route.fulfill({ json: { revisionId: new URL(route.request().url()).pathname.split("/")[3], id: null, version: 0, data: { items: [] }, provenance: null, createdBy: null, createdAt: null } }));
  await page.route("**/api/buildings/building-1/editor-preview?*", (route) => route.fulfill({ json: mock.preview ?? { buildingId: "building-1", revisionId: "rev-2", revisionStatus: "Uploaded", status: "NotReady", artifactId: null, attemptId: null, sha256Hash: null, downloadUrl: null, expiresAt: null, coordinateTransform: null, floors: null, semanticMapping: null } }));
  await page.route("**/api/revisions/*/equipment-candidates", (route) => route.fulfill({ status: 409, contentType: "application/problem+json", body: JSON.stringify({ status: 409, title: "unavailable", code: "EQUIPMENT_CANDIDATES_UNAVAILABLE" }) }));
  await page.route("**/api/scenario-interactions/catalog", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/buildings/building-1/access", (route) => route.fulfill({ json: { buildingId: "building-1", visibility: "Private", accessRevision: 3, hasParticipationCode: true }, headers: { ...EXPOSED, ETag: '"access-3"' } }));
}

const job = (status: string, id = "job-1") => ({ id, revisionId: "rev-2", sourceDocumentId: "src-2", scenarioVersionId: null, kind: "Geometry", status, createdAt: "2026-10-02T01:00:00Z" });
const jobDetail = (status: string, id = "job-1") => ({ job: job(status, id), inputHash: "a".repeat(64), currentAttemptId: status === "Queued" ? null : "att-1", currentAttempt: status === "Queued" ? null : { id: "att-1", attemptNumber: 1, status: status === "Running" ? "Running" : status, toolchainVersion: "ifc-2.1", startedAt: "2026-10-02T01:01:00Z", finishedAt: status === "Running" ? null : "2026-10-02T01:05:00Z", outputHash: null } });
const run = (outcome: string) => ({ id: "run-1", revisionId: "rev-2", processingJobId: "job-1", processingAttemptId: "att-1", artifactId: null, scenarioVersionId: null, scope: "Geometry", validatorVersion: "v1", status: outcome, summary: { outcome }, startedAt: null, finishedAt: "2026-10-02T01:05:00Z", createdAt: "2026-10-02T01:05:00Z" });
const issue = (severity: string, current = true, id = `${severity}-${current}`) => ({ id, revisionId: "rev-2", validationRunId: "run-1", processingAttemptId: "att-1", artifactId: null, issueCode: `CODE_${severity.toUpperCase()}`, severity, status: "Open", message: `Vấn đề mức ${severity}`, evidence: {}, isCurrentAttempt: current, createdAt: "2026-10-02T01:05:00Z" });

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Quản lý tổ chức" });

test.describe("tabs and URL", () => {
  test("deep link opens the tab and revision from the URL and keeps the revision when switching tabs", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    await page.goto("/workspace/buildings/building-1?tab=access&revision=rev-1");
    await expect(page.getByRole("heading", { name: building.name, level: 1 })).toBeVisible();
    await expect(page.getByTestId("building-tab-access")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Quyền tham gia" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Phiên bản quyền")).toBeVisible();
    await page.getByTestId("building-tab-ifc").click();
    await expect(page).toHaveURL(/tab=ifc/);
    await expect(page).toHaveURL(/revision=rev-1/);
    // The revision from the URL is the one selected on the IFC tab; "Tải IFC" opens the upload modal.
    await expect(page.getByRole("combobox", { name: "Bản IFC đang xem" })).toContainText("IFC rev. 01");
    await expect(page.getByTestId("ifc-upload-open")).toBeVisible();
    await selectRevision(page, "IFC rev. 02");
    await expect(page).toHaveURL(/revision=rev-2/);
    await expect(page.getByRole("combobox", { name: "Bản IFC đang xem" })).toContainText("IFC rev. 02");
    await page.goBack();
    await expect(page).toHaveURL(/revision=rev-1/);
    await expect(sidebar(page).getByRole("link", { name: "Công trình", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Đường dẫn" })).toContainText("Công trình");
  });

  test("the journey does not call a saved draft finished: the scenario step says a draft exists", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page, { revisions: [{ ...rev2, status: "ReadyForScenario" }], scenarios: [{ id: "sc-1", buildingId: "building-1", name: "Thoát hiểm tầng 1", createdAt: "2026-10-03T00:00:00Z" }] });
    await page.route("**/api/scenarios/sc-1", (route) => route.fulfill({ json: { id: "sc-1", buildingId: "building-1", organizationId: "org-1", name: "Thoát hiểm tầng 1", createdAt: "2026-10-03T00:00:00Z", currentDraftId: "d-1", currentDraftVersion: 3, draftCount: 1 } }));
    await page.goto("/workspace/buildings/building-1");
    const steps = page.getByRole("list", { name: "Các bước của công trình" });
    const scenarioStep = steps.getByRole("listitem").filter({ hasText: "Soạn kịch bản" });
    // The server keeps no draft validation, so a saved draft is not proof that the scenario is complete.
    await expect(scenarioStep).toContainText("Đã có bản nháp");
    await expect(scenarioStep).not.toContainText("Hoàn tất");
    await expect(scenarioStep.getByRole("img")).toHaveAttribute("aria-label", "Soạn kịch bản: Đã có bản nháp");
    // Steps backed by verified server data keep saying "Hoàn tất".
    await expect(steps.getByRole("listitem").filter({ hasText: "Thông tin" })).toContainText("Hoàn tất");
  });

  test("the old scenarios route opens the scenarios tab, and the services tab opens", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page, { scenarios: [{ id: "sc-1", buildingId: "building-1", name: "Thoát hiểm tầng 1", createdAt: "2026-10-03T00:00:00Z" }] });
    await page.goto("/workspace/buildings/building-1/scenarios");
    await expect(page.getByTestId("building-tab-scenarios")).toHaveAttribute("aria-selected", "true");
    // The title opens version management. A draft-only scenario still has a direct edit link.
    const row = page.getByTestId("scenarios-table").locator('tr[data-row-id="sc-1"]');
    await expect(row).toContainText("Thoát hiểm tầng 1");
    await expect(row.locator("a").first()).toHaveAttribute("href", "/workspace/buildings/building-1/scenarios/sc-1/versions");
    await expect(row.getByRole("link", {name: "Tiếp tục soạn"})).toHaveAttribute("href", "/workspace/buildings/building-1/scenarios/sc-1");
    await page.getByRole("tab", { name: "Dịch vụ" }).click();
    await expect(page.getByRole("tabpanel", { name: "Dịch vụ" })).toBeVisible(); // real billing tab (see billing-building-tab.spec)
  });

  test("keeps v7 and the published v6 separate on a scenario row", async ({ page }) => {
    await signIn(page);
    const scenario = { id: "sc-1", buildingId: "building-1", name: "Cháy căn hộ tầng 2", createdAt: "2026-10-03T00:00:00Z" };
    await mockBuilding(page, { scenarios: [scenario] });
    const ids = { scenarioId: scenario.id, buildingId: scenario.buildingId };
    await page.route("**/api/scenarios/sc-1/versions?*", route => route.fulfill({ json: page1([{ ...ids, id: "new", versionNumber: 7 }]) }));
    await page.route("**/api/releases?*", route => route.fulfill({ json: page1([
      { ...ids, id: "rel", scenarioVersionId: "old", status: "Published", versionNumber: 6 },
      { ...ids, scenarioId: "another", scenarioVersionId: "other", status: "Published", versionNumber: 5 },
    ]) }));
    await page.goto("/workspace/buildings/building-1?tab=scenarios");
    const row = page.getByTestId("scenarios-table").locator('tr[data-row-id="sc-1"]');
    const base = "/workspace/buildings/building-1/scenarios/sc-1/versions?version=";
    await expect(row.getByRole("link", { name: "Chơi thử v7" })).toHaveAttribute("href", base + "new&tab=preview");
    await expect(row.getByRole("link", { name: "v6 · Đã phát hành" })).toHaveAttribute("href", base + "old&tab=preview");
    await expect(row).not.toContainText("v5");
    await page.setViewportSize({ width: 375, height: 812 });
    const search = page.getByRole("button", { name: /Tìm nhanh/ });
    await expect(search).toBeVisible();
    expect((await search.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole("link", {name: "Chơi thử v7"})).toBeInViewport();
  });

  test("shows a not-found state with no retry loop", async ({ page }) => {
    await signIn(page);
    await page.route("**/api/buildings/missing", (route) => route.fulfill({ status: 404, json: { title: "Not found", code: "NOT_FOUND" } }));
    await page.route("**/api/buildings/missing/**", (route) => route.fulfill({ status: 404, json: { title: "Not found" } }));
    await page.goto("/workspace/buildings/missing");
    await expect(page.getByText("Công trình không tồn tại")).toBeVisible();
  });
});

test.describe("IFC upload stepper", () => {
  const storagePath = "/mock-storage/upload-1";

  async function setup(page: Page, baseURL: string, options: { putStatuses?: number[]; initiateFailures?: Array<{ status: number; code: string; retryAfter?: string }> } = {}) {
    await signIn(page);
    await mockBuilding(page);
    const log = { initiates: [] as Array<{ key: string | undefined; body: Record<string, unknown> }>, puts: [] as Array<{ auth: string | undefined; type: string | undefined; size: number }>, complete: [] as unknown[], process: [] as Array<string | undefined> };
    let putIndex = 0;
    let failureIndex = 0;
    await page.route("**/api/buildings/building-1/revisions/upload-url", async (route) => {
      const request = route.request();
      log.initiates.push({ key: request.headers()["idempotency-key"], body: request.postDataJSON() });
      const failure = options.initiateFailures?.[failureIndex++];
      if (failure) return route.fulfill({ status: failure.status, headers: failure.retryAfter ? { ...EXPOSED, "Retry-After": failure.retryAfter } : {}, json: { title: "x", code: failure.code } });
      return route.fulfill({ status: 201, json: { revisionId: "rev-new", uploadUrl: `${baseURL}${storagePath}?sig=${log.initiates.length}`, objectKey: "staging/key" } });
    });
    await page.route(`**${storagePath}*`, async (route: Route) => {
      const request = route.request();
      log.puts.push({ auth: request.headers().authorization, type: request.headers()["content-type"], size: request.postDataBuffer()?.length ?? 0 });
      const status = options.putStatuses?.[putIndex++] ?? 200;
      return route.fulfill({ status, body: "" });
    });
    await page.route("**/api/revisions/rev-new/upload-complete", async (route) => { log.complete.push(route.request().postDataJSON()); await route.fulfill({ status: 204 }); });
    await page.route("**/api/revisions/rev-new/process", async (route) => { log.process.push(route.request().headers()["idempotency-key"]); await route.fulfill({ status: 202, json: { jobId: "job-new" } }); });
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    // The upload lives in a modal ("Tải IFC mới") opened from the revision bar.
    await page.getByTestId("ifc-upload-open").click();
    await expect(page.getByTestId("ifc-upload-modal")).toBeVisible();
    return log;
  }

  const ifc = (name = "school.ifc", body = VALID_IFC) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(body) });

  test("sends Idempotency-Key + SHA-256, PUTs to the signed URL without JWT, then completes and processes", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await expect(page.getByRole("list", { name: "Các bước tải IFC" })).toBeVisible();
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(1);
    expect(log.initiates[0].key).toBeTruthy();
    expect(log.initiates[0].body).toMatchObject({ fileSizeBytes: VALID_IFC.length, originalFilename: "school.ifc", versionLabel: "IFC rev. 03" });
    expect(String(log.initiates[0].body.sha256Hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(log.puts).toEqual([{ auth: undefined, type: "application/octet-stream", size: VALID_IFC.length }]);
    expect(log.complete).toEqual([{ objectKey: "staging/key", fileSizeBytes: VALID_IFC.length, mimeType: "application/octet-stream", sha256Hash: log.initiates[0].body.sha256Hash, originalFilename: "school.ifc" }]);
    expect(log.process).toHaveLength(1);
    expect(log.process[0]).toBeTruthy();
    const steps = page.getByRole("list", { name: "Các bước tải IFC" });
    await expect(steps.locator('[data-state="done"]')).toHaveCount(4);
    await expect(steps.getByRole("listitem").filter({ hasText: "Chờ kết quả" })).toHaveAttribute("data-state", "pending");
    await expect(page.getByTestId("ifc-quota")).toHaveCount(0);
    await page.getByTestId("ifc-upload-modal").getByRole("button", { name: "Xem tiến trình" }).click();
    await expect(page.getByTestId("ifc-upload-modal")).toBeHidden();
  });

  test("IFC_UPLOAD_DISABLED with Retry-After waits, then the retry reuses the same Idempotency-Key; another file gets a new key", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!, { initiateFailures: [{ status: 503, code: "IFC_UPLOAD_DISABLED", retryAfter: "2" }] });
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    await expect(page.getByText(/tạm tắt/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Thử lại \(còn \d+ giây\)/ })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Thử lại", exact: true })).toBeEnabled({ timeout: 6000 });
    await page.getByRole("button", { name: "Thử lại", exact: true }).click();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(2);
    expect(log.initiates[1].key).toBe(log.initiates[0].key);

    await page.getByRole("button", { name: "Tải IFC khác" }).click();
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 04");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc("other.ifc", `${VALID_IFC}#90=IFCDOOR('d2');\n`));
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    await expect.poll(() => log.initiates.length).toBe(3);
    expect(log.initiates[2].key).not.toBe(log.initiates[0].key);
  });

  test("an expired signed URL (403 on PUT) asks again with the same key for a fresh URL and keeps the file", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!, { putStatuses: [403, 200] });
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    await expect(page.getByText(/Liên kết tải lên đã hết hạn/)).toBeVisible();
    await expect(page.getByLabel("Tên bản IFC")).toHaveValue("IFC rev. 03");
    await page.getByRole("button", { name: "Thử lại", exact: true }).click();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(2);
    expect(log.initiates[1].key).toBe(log.initiates[0].key);
    expect(log.puts).toHaveLength(2);
    expect(log.process).toHaveLength(1);
  });

  test("a network failure during PUT keeps the intent: retry does not initiate again", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!, { putStatuses: [503, 200] });
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    await expect(page.getByText("Tải lên chưa hoàn tất")).toBeVisible();
    await page.getByRole("button", { name: "Thử lại", exact: true }).click();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(1);
    expect(log.puts).toHaveLength(2);
  });

  test("a stored file whose processing request fails is resent alone, with the same key, and opens the right revision", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.route("**/api/revisions/rev-new/process", (route) => {
      log.process.push(route.request().headers()["idempotency-key"]);
      return log.process.length === 1 ? route.fulfill({ status: 500, json: { title: "x" } }) : route.fulfill({ status: 202, json: { jobId: "job-new" } });
    });
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await page.getByRole("button", { name: "Tải lên và xử lý" }).click();
    const modal = page.getByTestId("ifc-upload-modal");
    await expect(modal.getByText("IFC đã lưu, nhưng chưa gửi được xử lý")).toBeVisible();
    await expect(modal.getByTestId("support-code")).toHaveText("HTTP 500");
    const steps = page.getByRole("list", { name: "Các bước tải IFC" });
    await expect(steps.locator('[data-state="done"]')).toHaveCount(4);
    await expect(steps.locator('[data-state="error"]')).toHaveCount(1);
    await modal.getByRole("button", { name: "Gửi lại yêu cầu xử lý" }).click();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(1);
    expect(log.puts).toHaveLength(1);
    expect(log.process).toHaveLength(2);
    expect(log.process[0]).toBeTruthy();
    expect(log.process[1]).toBe(log.process[0]);
    await modal.getByRole("button", { name: "Xem tiến trình" }).click();
    await expect(page).toHaveURL(/tab=ifc/);
    await expect(page).toHaveURL(/revision=rev-new/);
  });

  test("double click starts one upload", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await page.getByRole("button", { name: "Tải lên và xử lý" }).dblclick();
    await expect(page.getByText("Đã gửi xử lý IFC")).toBeVisible();
    expect(log.initiates).toHaveLength(1);
    expect(log.process).toHaveLength(1);
  });

  test("rejects a non-IFC file before any request", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles({ name: "model.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(page.getByText("Chỉ nhận tệp mô hình IFC có đuôi .ifc.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeDisabled();
    expect(log.initiates).toHaveLength(0);
  });

  test("names a Word file renamed to .ifc and sends nothing", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles({ name: "bao-cao.ifc", mimeType: "application/octet-stream", buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 6, 0]) });
    await expect(page.getByText(/tệp nén ZIP hoặc tài liệu Office.*không phải mô hình IFC/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeDisabled();
    expect(log.initiates).toHaveLength(0);
  });

  test("an IFC model without storeys or rooms is listed as not good enough and is never uploaded", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc("ket-cau.ifc", `${IFC_HEADER}#1=IFCWALL('w');\n#2=IFCDOOR('d');\nENDSEC;\n`));
    const criteria = page.getByTestId("ifc-criteria").getByRole("listitem");
    await expect(criteria.filter({ hasText: "Có khai báo tầng" })).toHaveAttribute("data-state", "fail");
    await expect(criteria.filter({ hasText: "Có phòng, không gian" })).toHaveAttribute("data-state", "fail");
    await expect(criteria.filter({ hasText: "Có cửa" })).toHaveAttribute("data-state", "pass");
    await expect(page.getByText("Tệp chưa đủ điều kiện để tải lên")).toBeVisible();
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeDisabled();
    expect(log.initiates).toHaveLength(0);

    // Choosing a good model clears the block.
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc());
    await expect(criteria.filter({ hasText: "Có khai báo tầng" })).toHaveAttribute("data-state", "pass");
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeEnabled();
  });

  test("rooms on two storeys without a stair block the upload; a file in millimetres only gets a note", async ({ page, baseURL }) => {
    const log = await setup(page, baseURL!);
    await page.getByLabel("Tên bản IFC").fill("IFC rev. 03");
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc("hai-tang.ifc", TWO_STOREY_IFC));
    const criteria = page.getByTestId("ifc-criteria").getByRole("listitem");
    const stair = criteria.filter({ hasText: "Nhiều tầng thì có cầu thang" });
    await expect(stair).toHaveAttribute("data-state", "fail");
    await expect(stair).toContainText("2 tầng có phòng nhưng không có cầu thang");
    await expect(criteria.filter({ hasText: "Đơn vị đo là mét" })).toHaveAttribute("data-state", "warn");
    await expect(criteria.filter({ hasText: "Đơn vị đo là mét" })).toContainText("milimét");
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeDisabled();
    expect(log.initiates).toHaveLength(0);

    // The same model with a stair: the unit note stays and does not stop the upload.
    await page.getByLabel("Chọn tệp IFC").setInputFiles(ifc("hai-tang.ifc", TWO_STOREY_IFC.replace("ENDSEC;\nEND-ISO", "#40=IFCSTAIR('st');\nENDSEC;\nEND-ISO")));
    await expect(stair).toHaveAttribute("data-state", "pass");
    await expect(criteria.filter({ hasText: "Đơn vị đo là mét" })).toHaveAttribute("data-state", "warn");
    await expect(page.getByRole("button", { name: "Tải lên và xử lý" })).toBeEnabled();
  });
});

test.describe("IFC pre-check (in the browser, before upload)", () => {
  const file = (name: string, body: string | Uint8Array<ArrayBuffer>) => new File([body], name);

  test("header: file kind, size and IFC schema", async () => {
    expect(await checkIfcHeader(file("a.ifc", VALID_IFC))).toEqual({ ok: true, schema: "IFC4" });
    expect(await checkIfcHeader(file("a.ifc", VALID_IFC.replace("IFC4", "IFC2X3")))).toEqual({ ok: true, schema: "IFC2X3" });
    expect(await checkIfcHeader(file("a.ifc", VALID_IFC.replace("IFC4", "IFC4X3_ADD2")))).toEqual({ ok: true, schema: "IFC4X3_ADD2" });
    const problem = async (name: string, body: string | Uint8Array<ArrayBuffer>, maxBytes?: number) => {
      const result = await checkIfcHeader(file(name, body), maxBytes);
      return result.ok ? "" : result.problem;
    };
    expect(await problem("a.ifc", "")).toMatch(/rỗng/);
    expect(await problem("ke-hoach.docx", new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toMatch(/tệp Word, không phải mô hình IFC/);
    expect(await problem("a.ifc", new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toMatch(/tệp PDF/);
    expect(await problem("a.ifc", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toMatch(/tệp ảnh/);
    expect(await problem("a.ifc", "just text")).toMatch(/không phải mô hình IFC/);
    expect(await problem("a.ifc", VALID_IFC.replace("IFC4", "AUTOMOTIVE_DESIGN"))).toMatch(/AUTOMOTIVE_DESIGN.*không phải IFC/);
    expect(await problem("a.ifc", "ISO-10303-21;\nHEADER;\nENDSEC;\n")).toMatch(/không ghi phiên bản IFC/);
    expect(await problem("a.ifc", VALID_IFC, 10)).toMatch(/vượt mức tối đa/);
    expect(await problem("a.step", VALID_IFC)).toMatch(/đuôi \.ifc/);
  });

  test("content: counts entities across chunk boundaries and ignores names inside strings and other entities", async () => {
    const lines = Array.from({ length: 4000 }, (_, index) => `#${index + 10}= IFCWALLSTANDARDCASE('w${index}',$,'IFCSPACE in a name');`).join("\n");
    const body = `${IFC_HEADER}#1=IFCBUILDINGSTOREY('s1');\n#2 = IFCBUILDINGSTOREY ('s2');\n#3=IFCSPACE('r');\n#4=IFCDOOR('d');\n#5=IFCDOORSTYLE('x');\n#6=IFCSTAIRFLIGHT('f');\n${lines}\nENDSEC;\n`;
    const fractions: number[] = [];
    const counts = await scanIfcContent(file("a.ifc", body), { onProgress: (value) => fractions.push(value) });
    expect(counts).toEqual({ storeys: 2, spaces: 1, doors: 1, walls: 4000, slabs: 0, stairs: 0, stairFlights: 1, ramps: 0, rampFlights: 0 });
    expect(fractions.at(-1)).toBe(1);
    // The same text as one line (no line breaks) gives the same counts.
    expect(await scanIfcContent(file("a.ifc", body.replaceAll("\n", "")))).toEqual(counts);
  });

  test("criteria: storeys, rooms, doors and a shell block; a missing stair only warns", async () => {
    const criteria = ifcCriteria({ storeys: 3, spaces: 10, doors: 4, walls: 20, slabs: 3, stairs: 0 });
    expect(criteria.filter((item) => !item.passed).map((item) => [item.id, item.blocking])).toEqual([["stair", false]]);
    expect((await precheckIfcFile(file("a.ifc", VALID_IFC))).status).toBe("passed");
    const blocked = await precheckIfcFile(file("a.ifc", `${IFC_HEADER}#1=IFCBEAM('b');\nENDSEC;\n`));
    expect(blocked).toMatchObject({ status: "blocked", stage: "content" });
    expect(blocked.stage === "content" && blocked.criteria.filter((item) => item.blocking && !item.passed).map((item) => item.id)).toEqual(["storey", "space", "door", "shell"]);
    const aborted = new AbortController();
    aborted.abort();
    await expect(scanIfcContent(file("a.ifc", VALID_IFC), { signal: aborted.signal })).rejects.toThrow();
  });

  test("stairs: storeys with rooms decide; a roof level without rooms does not make one floor multi-storey", async () => {
    const stairRow = async (body: string) => {
      const result = await precheckIfcFile(file("a.ifc", body));
      if (result.stage !== "content") throw new Error("header rejected");
      return { status: result.status, occupied: result.counts.occupiedStoreys, row: result.criteria.find((item) => item.id === "stair")! };
    };
    const blocked = await stairRow(TWO_STOREY_IFC);
    expect(blocked).toMatchObject({ status: "blocked", occupied: 2, row: { passed: false, blocking: true } });
    expect(blocked.row.detail).toContain("2 tầng có phòng");

    // The second storey keeps a slab but has no room (a roof level): one floor, nothing to join.
    const roof = await stairRow(TWO_STOREY_IFC.replace("#33=IFCRELAGGREGATES('a2',#2,$,$,#11,(#21));\n", "").replace("#21=IFCSPACE('r2');\n", "#21=IFCSLAB('roof');\n"));
    expect(roof).toMatchObject({ status: "passed", occupied: 1, row: { passed: true, detail: "Chỉ một tầng có phòng" } });

    // A ramp flight joins the storeys like a stair; the relations may come before the storeys they name; an instance may wrap lines.
    expect((await stairRow(TWO_STOREY_IFC.replace("#30=IFCDOOR", "#29=IFCRAMPFLIGHT('ramp');\n#30=IFCDOOR"))).row.passed).toBe(true);
    const reordered = TWO_STOREY_IFC.replace("#32=IFCRELAGGREGATES('a1',#2,$,$,#10,(#20));\n#33=IFCRELAGGREGATES('a2',#2,$,$,#11,(#21));\n", "").replace("#5=IFCSIUNIT", "#32=IFCRELAGGREGATES('a1',#2,$,$,#10,\n (#20));\n#33= IFCRELAGGREGATES ('a2', #2, $, $, #11, (#21) );\n#5=IFCSIUNIT");
    expect(await stairRow(reordered)).toMatchObject({ status: "blocked", occupied: 2 });

    // No link between rooms and storeys in the file: the browser cannot be sure, so it only warns and the worker decides.
    const unlinked = await stairRow(TWO_STOREY_IFC.replace(/#3[23]=IFCRELAGGREGATES[^\n]*\n/g, ""));
    expect(unlinked).toMatchObject({ status: "passed", occupied: undefined, row: { passed: false, blocking: false } });
  });

  test("unit: millimetres and feet are a note, metres pass, an unreadable unit adds no row", async () => {
    const unitRow = async (body: string) => {
      const result = await precheckIfcFile(file("a.ifc", body));
      return result.stage === "content" ? result.criteria.find((item) => item.id === "unit") : undefined;
    };
    const withUnit = (unit: string) => VALID_IFC.replace("#1=IFCBUILDINGSTOREY", `${unit}\n#1=IFCBUILDINGSTOREY`);
    expect(await unitRow(VALID_IFC)).toBeUndefined();
    expect(await unitRow(withUnit("#90=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);"))).toMatchObject({ passed: true, detail: "Mét" });
    const millimetre = await unitRow(withUnit("#90=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);\n#91=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);"));
    expect(millimetre).toMatchObject({ passed: false, blocking: false });
    expect(millimetre?.detail).toContain("milimét");
    // A foot is defined from the metre, so both units are in the file; the conversion-based one is the model's.
    const foot = await unitRow(withUnit("#90=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#91=IFCCONVERSIONBASEDUNIT(#92,.LENGTHUNIT.,'FOOT',#93);"));
    expect(foot?.detail).toContain("foot");
    // Two SI length units without telling which one the project uses: say nothing rather than guess.
    expect(await unitRow(withUnit("#90=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);\n#91=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);"))).toBeUndefined();
  });
});

test.describe("processing, QA and polling", () => {
  test("polls a job that has no result yet; a finished job is NOT shown as QA passed", async ({ page }) => {
    await signIn(page);
    const states = ["Queued", "Running", "Succeeded"];
    let polls = 0;
    await mockBuilding(page);
    await page.route("**/api/revisions/rev-2/processing-jobs?*", (route) => { const status = states[Math.min(polls, states.length - 1)]; polls++; return route.fulfill({ json: page1([job(status)]) }); });
    await page.route("**/api/processing-jobs/job-1", (route) => route.fulfill({ json: jobDetail(states[Math.min(polls - 1, 2)]) }));
    await page.route("**/api/processing-jobs/job-1/qa?*", (route) => route.fulfill({ json: { jobId: "job-1", currentAttemptId: "att-1", validationRuns: page1([]) } }));
    await page.route("**/api/revisions/rev-2", (route) => route.fulfill({ json: { ...rev2, status: "NeedsFix" } }));
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    await expect(page.getByText("Đang chờ máy xử lý").first()).toBeVisible();
    await expect(page.getByText("Đang chờ kết quả kiểm tra")).toBeVisible();
    await expect(page.getByText("Đã xử lý xong").first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Chưa có kết quả kiểm tra").first()).toBeVisible();
    await expect(page.getByText("Kiểm tra đạt", { exact: true })).toHaveCount(0);
    await expect(page.getByText("không có nghĩa là mô hình đã đạt kiểm tra")).toBeVisible();
    const seen = polls;
    await page.waitForTimeout(4000);
    expect(polls).toBe(seen); // polling stopped on the terminal state
  });

  test("Succeeded job with a Failed run or Error/Critical issues reads as QA failed; a Passed run reads as passed", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page, { jobs: () => [job("Succeeded")], issues: [issue("Critical"), issue("Warning"), issue("Info"), issue("Error", false, "old")] });
    await page.route("**/api/processing-jobs/job-1", (route) => route.fulfill({ json: jobDetail("Succeeded") }));
    await page.route("**/api/processing-jobs/job-1/qa?*", (route) => route.fulfill({ json: { jobId: "job-1", currentAttemptId: "att-1", validationRuns: page1([run("Passed")]) } }));
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    // Run says Passed but a current Critical issue exists: not passed.
    await expect(page.getByText("Kiểm tra không đạt")).toBeVisible();
    await expect(page.getByText("Có 1 lỗi nghiêm trọng")).toBeVisible();
    // Issues live on the "Kỹ thuật" sub-tab, whose "Issue" chip is selected by default.
    await page.getByTestId("ifc-sub-technical").click();
    await expect(page.getByTestId("details-tab-issues")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Vấn đề mức Critical")).toBeVisible();
    await expect(page.getByText("Vấn đề mức Error")).toHaveCount(0); // history hidden by default
    await page.getByLabel("Lọc theo mức độ").selectOption("Warning");
    await expect(page.getByText("Vấn đề mức Critical")).toHaveCount(0);
    await expect(page.getByText("Vấn đề mức Warning")).toBeVisible();
    await page.getByLabel("Chỉ lượt xử lý mới nhất").uncheck();
    await page.getByLabel("Lọc theo mức độ").selectOption("Error");
    await expect(page.getByText("Vấn đề mức Error")).toBeVisible();
  });

  test("a clean Passed run is shown as QA passed", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page, { jobs: () => [job("Succeeded")], issues: [issue("Info")] });
    await page.route("**/api/processing-jobs/job-1", (route) => route.fulfill({ json: jobDetail("Succeeded") }));
    await page.route("**/api/processing-jobs/job-1/qa?*", (route) => route.fulfill({ json: { jobId: "job-1", currentAttemptId: "att-1", validationRuns: page1([run("Passed")]) } }));
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    await expect(page.getByText("Kiểm tra đạt", { exact: true })).toBeVisible();
  });

  test("a Failed job offers a retry with a reason and a stable requestId", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page, { jobs: () => [job("Failed")] });
    await page.route("**/api/processing-jobs/job-1", (route) => route.fulfill({ json: jobDetail("Failed") }));
    const bodies: Array<{ requestId: string; reason: string }> = [];
    let attempts = 0;
    await page.route("**/api/processing-jobs/job-1/retry", async (route) => {
      bodies.push(route.request().postDataJSON());
      attempts++;
      if (attempts === 1) return route.fulfill({ status: 503, json: { title: "busy" } });
      return route.fulfill({ status: 202, json: { jobId: "job-1", outcome: "Requeued" } });
    });
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    await page.getByRole("button", { name: "Chạy lại lượt xử lý bị lỗi" }).click();
    await page.getByRole("button", { name: "Chạy lại", exact: true }).click();
    await expect(page.getByText("Nhập lý do chạy lại.")).toBeVisible();
    await page.getByLabel("Lý do chạy lại").fill("Worker bị timeout");
    await page.getByRole("button", { name: "Chạy lại", exact: true }).click();
    await expect(page.getByRole("dialog").getByText(/Hệ thống đang bận/)).toBeVisible();
    await page.getByRole("button", { name: "Chạy lại", exact: true }).click();
    await expect(page.getByText("Đã yêu cầu chạy lại", { exact: true })).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[1].requestId).toBe(bodies[0].requestId);
    expect(bodies[1].reason).toBe("Worker bị timeout");
  });

  test("the process button sends an Idempotency-Key and ignores a double click", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const keys: Array<string | undefined> = [];
    await page.route("**/api/revisions/rev-2/process", async (route) => { keys.push(route.request().headers()["idempotency-key"]); await route.fulfill({ status: 202, json: { jobId: "job-9" } }); });
    await page.goto("/workspace/buildings/building-1?tab=ifc");
    await page.getByRole("button", { name: "Chạy xử lý IFC" }).dblclick();
    await expect(page.getByText("Đã gửi yêu cầu xử lý").first()).toBeVisible();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBeTruthy();
  });
});

test.describe("preview", () => {
  test("framing ignores a stray far-away object and puts the grid under the building", () => {
    const root = new THREE.Group();
    const building = new THREE.Mesh(new THREE.BoxGeometry(40, 10, 20));
    building.position.set(500, 5, -300); // IFC project coordinates, far from the origin
    const stray = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
    stray.position.set(-200, 0, 0);
    root.add(building, stray);
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const box = coreBounds(root, 5000, random);
    expect(box.min.x).toBeGreaterThan(470);
    expect(box.max.x).toBeLessThan(530);
    const grid = new THREE.Object3D();
    placeGridUnder(grid, box);
    expect(grid.position.x).toBeCloseTo(500, -1);
    expect(grid.position.z).toBeCloseTo(-300, -1);
    expect(grid.scale.x * 80).toBeGreaterThanOrEqual(50);
  });

  test("NotReady is an explained empty state, not an error", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=preview");
    await expect(page.getByText("Xem trước 3D chưa sẵn sàng")).toBeVisible();
  });

  test("a failing signed URL asks for a new URL once, then shows a retry", async ({ page, baseURL }) => {
    await signIn(page);
    let previews = 0;
    const ready = () => ({ buildingId: "building-1", revisionId: "rev-2", revisionStatus: "ReadyForScenario", status: "Ready", artifactId: "art-1", attemptId: "att-1", sha256Hash: "b".repeat(64), downloadUrl: `${baseURL}/mock-storage/model-${previews}.glb`, expiresAt: "2099-01-01T00:00:00Z", coordinateTransform: null, floors: null, semanticMapping: null });
    await mockBuilding(page);
    await page.route("**/api/buildings/building-1/editor-preview?*", (route) => { previews++; return route.fulfill({ json: ready() }); });
    await page.route("**/mock-storage/model-*.glb", (route) => route.fulfill({ status: 403, body: "expired" }));
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=preview");
    await expect(page.getByText(/Không tải được mô hình/)).toBeVisible({ timeout: 15000 });
    await expect.poll(() => previews).toBeGreaterThanOrEqual(1);
    await expect(page.getByRole("button", { name: "Thử lại" }).first()).toBeVisible();
  });

  test("a loaded model builds up from particles, can be skipped and replayed", async ({ page, baseURL }) => {
    await signIn(page);
    await mockBuilding(page);
    await page.route("**/api/buildings/building-1/editor-preview?*", (route) => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-2", revisionStatus: "ReadyForScenario", status: "Ready", artifactId: "art-1", attemptId: "att-1", sha256Hash: "b".repeat(64), downloadUrl: `${baseURL}/mock-storage/frame.glb`, expiresAt: "2099-01-01T00:00:00Z", coordinateTransform: null, floors: null, semanticMapping: null } }));
    await page.route("**/mock-storage/frame.glb", (route) => route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(frameGltf()) }));
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=preview");
    await page.getByTestId("preview-build-skip").click({ timeout: 15000 });
    await expect(page.getByTestId("preview-build-replay")).toBeVisible();
    await page.getByTestId("preview-build-replay").click();
    await expect(page.getByTestId("preview-build-skip")).toBeVisible();
    // Left alone, the intro ends by itself and hands the orbit view back.
    await expect(page.getByTestId("preview-build-replay")).toBeVisible({ timeout: 15000 });
  });

  for (const view of ["table", "cards"]) {
    test(`list ${view}: opening another building never shows the previous model`, async ({ page, baseURL }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await signIn(page);
      const other = { ...building, id: "building-2", name: "Chung cư B" };
      const confirmed = { ...rev2, status: "ReadyForScenario" };
      await mockBuilding(page, { revisions: [confirmed, rev1] });
      await page.route(/\/api\/buildings(\?.*)?$/, (route) => route.fulfill({ json: page1([building, other]) }));
      await page.route("**/api/buildings/building-2/revisions?*", (route) => route.fulfill({ json: page1([{ ...confirmed, id: "rev-b", buildingId: "building-2", versionLabel: "IFC khác" }]) }));
      await page.route("**/api/buildings/building-2/scenarios?*", (route) => route.fulfill({ json: page1([]) }));
      const asked: string[] = [];
      await page.route("**/api/buildings/*/editor-preview?*", (route) => {
        const url = new URL(route.request().url());
        asked.push(`${url.pathname.split("/")[3]}:${url.searchParams.get("revisionId")}`);
        if (url.pathname.includes("building-2")) return route.fulfill({ status: 403, json: { code: "FORBIDDEN" } });
        return route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-2", revisionStatus: "ReadyForScenario", status: "Ready", artifactId: "art-1", attemptId: "att-1", sha256Hash: "b".repeat(64), downloadUrl: `${baseURL}/mock-storage/frame.glb`, expiresAt: "2099-01-01T00:00:00Z", coordinateTransform: null, floors: null, semanticMapping: null } });
      });
      await page.route("**/mock-storage/frame.glb", (route) => route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(frameGltf()) }));
      await page.goto(`/workspace/buildings?view=${view}`);
      await page.getByRole("button", { name: "Xem mô hình 3D của Trường Tiểu học" }).click();
      const first = page.getByRole("dialog", { name: "Trường Tiểu học" });
      await expect(first).toContainText("IFC rev. 02");
      await expect(first.locator("canvas")).toBeVisible({ timeout: 15000 });
      await page.keyboard.press("Escape");
      await expect(first).toBeHidden();
      await page.getByRole("button", { name: "Xem mô hình 3D của Chung cư B" }).click();
      const second = page.getByRole("dialog", { name: "Chung cư B" });
      await expect(second).toContainText("IFC khác");
      await expect(second).toContainText("Không tải được bản xem trước 3D");
      await expect(second.locator("canvas")).toHaveCount(0);
      expect(asked).toEqual(["building-1:rev-2", "building-2:rev-b"]);
    });
  }

  test("reduced motion opens the model without the particle intro", async ({ page, baseURL }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page);
    await mockBuilding(page);
    await page.route("**/api/buildings/building-1/editor-preview?*", (route) => route.fulfill({ json: { buildingId: "building-1", revisionId: "rev-2", revisionStatus: "ReadyForScenario", status: "Ready", artifactId: "art-1", attemptId: "att-1", sha256Hash: "b".repeat(64), downloadUrl: `${baseURL}/mock-storage/frame.glb`, expiresAt: "2099-01-01T00:00:00Z", coordinateTransform: null, floors: null, semanticMapping: null } }));
    await page.route("**/mock-storage/frame.glb", (route) => route.fulfill({ contentType: "model/gltf+json", body: JSON.stringify(frameGltf()) }));
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=preview");
    await expect(page.getByTestId("preview-build-replay")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("preview-build-skip")).toHaveCount(0);
  });
});

/** Tiny three-storey column/slab frame as an embedded glTF: one unit cube mesh, placed and scaled per node. */
function frameGltf() {
  const v = [-.5, -.5, -.5, .5, -.5, -.5, .5, .5, -.5, -.5, .5, -.5, -.5, -.5, .5, .5, -.5, .5, .5, .5, .5, -.5, .5, .5];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const buffer = Buffer.concat([Buffer.from(new Float32Array(v).buffer), Buffer.from(new Uint16Array(idx).buffer)]);
  const nodes: Array<{ mesh: number; translation: number[]; scale: number[] }> = [];
  for (let floor = 0; floor < 3; floor++) {
    nodes.push({ mesh: 0, translation: [6, floor * 3.6 + 3.5, 4], scale: [12.4, 0.2, 8.4] });
    for (const x of [0, 4, 8, 12]) for (const z of [0, 8]) nodes.push({ mesh: 0, translation: [x, floor * 3.6 + 1.7, z], scale: [0.4, 3.4, 0.4] });
  }
  return {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, index) => index) }],
    nodes,
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.7, 0.7, 0.68, 1], metallicFactor: 0, roughnessFactor: 0.9 } }],
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString("base64")}` }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96, target: 34962 }, { buffer: 0, byteOffset: 96, byteLength: 72, target: 34963 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: "VEC3", min: [-.5, -.5, -.5], max: [.5, .5, .5] },
      { bufferView: 1, componentType: 5123, count: 36, type: "SCALAR" },
    ],
  };
}

test.describe("annotations", () => {
  const item = { id: "11111111-1111-4111-8111-111111111111", ifcGlobalId: "shared-anchor", label: "Revision A", note: null };
  const snapshot = (revisionId: string, label: string) => ({ revisionId, version: 3, data: { items: [{ ...item, label }] } });

  test("revision switch saves only the selected revision even when versions match", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<void>();
    const writes: Array<{ revision: string; body: unknown; etag?: string }> = [];
    await page.route("**/api/revisions/*/annotations", async (route) => {
      const request = route.request();
      const revision = new URL(request.url()).pathname.split("/")[3];
      if (request.method() === "PUT") {
        writes.push({ revision, body: request.postDataJSON(), etag: request.headers()["if-match"] });
        return route.fulfill({ json: { ...snapshot(revision, "Revision B"), version: 4 } });
      }
      if (revision === "rev-2") { started.resolve(); await response.promise; }
      return route.fulfill({ json: snapshot(revision, revision === "rev-1" ? "Revision A" : "Revision B") });
    });
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=annotations&revision=rev-1");
    await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision A");
    await selectRevision(page, "IFC rev. 02");
    await started.promise;
    await expect(page.getByLabel("Nhãn #1")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Lưu ghi chú", exact: true })).toHaveCount(0);
    response.resolve();
    await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision B");
    await page.getByLabel("Nội dung #1").fill("For revision B");
    await page.getByRole("button", { name: "Lưu ghi chú", exact: true }).click();
    await expect(page.getByText("Đã lưu ghi chú", { exact: true })).toBeVisible();
    expect(writes).toEqual([{ revision: "rev-2", etag: '"3"', body: { items: [{ ...item, label: "Revision B", note: "For revision B" }] } }]);
  });

  for (const failure of ["server-error", "wrong-revision"] as const) {
    test(`revision switch never opens an old annotation form after ${failure}`, async ({ page }) => {
      await signIn(page);
      await mockBuilding(page);
      let retry = false;
      await page.route("**/api/revisions/*/annotations", (route) => {
        const revision = new URL(route.request().url()).pathname.split("/")[3];
        if (revision === "rev-2" && !retry) return route.fulfill(failure === "server-error"
          ? { status: 500, json: { title: "Temporary error" } }
          : { json: snapshot("rev-1", "Revision A") });
        return route.fulfill({ json: snapshot(revision, revision === "rev-1" ? "Revision A" : "Revision B") });
      });
      await page.goto("/workspace/buildings/building-1?tab=ifc&sub=annotations&revision=rev-1");
      await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision A");
      await selectRevision(page, "IFC rev. 02");
      const panel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Ghi chú trên mô hình", exact: true }) });
      await expect(panel.getByText("Không tải được ghi chú", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Nhãn #1")).toHaveCount(0);
      retry = true;
      await panel.getByRole("button", { name: "Thử lại", exact: true }).click();
      await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision B");
    });
  }

  test("late annotation response cannot replace the revision selected afterwards", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    await page.route("**/api/revisions/*/annotations", async (route) => {
      const revision = new URL(route.request().url()).pathname.split("/")[3];
      if (revision === "rev-2") { started.resolve(); await response.promise; }
      await route.fulfill({ json: snapshot(revision, revision === "rev-1" ? "Revision A" : "Revision B") });
      if (revision === "rev-2") finished.resolve();
    });
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=annotations&revision=rev-1");
    await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision A");
    await selectRevision(page, "IFC rev. 02");
    await started.promise;
    await selectRevision(page, "IFC rev. 01");
    await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision A");
    response.resolve();
    await finished.promise;
    await expect(page.getByLabel("Nhãn #1")).toHaveValue("Revision A");
  });

  for (const edit of ["typing", "deleting"] as const) {
    test(`annotation changes made by ${edit} during save remain unsaved with the new version`, async ({ page }) => {
      await signIn(page);
      await mockBuilding(page);
      const started = Promise.withResolvers<void>();
      const response = Promise.withResolvers<void>();
      const writes: Array<{ body: { items: unknown[] }; etag?: string }> = [];
      await page.route("**/api/revisions/rev-2/annotations", async (route) => {
        const request = route.request();
        if (request.method() !== "PUT") return route.fulfill({ json: snapshot("rev-2", "Revision B") });
        writes.push({ body: request.postDataJSON(), etag: request.headers()["if-match"] });
        if (writes.length === 1) { started.resolve(); await response.promise; }
        return route.fulfill({ json: { revisionId: "rev-2", version: 3 + writes.length, data: writes.at(-1)!.body } });
      });
      await page.goto("/workspace/buildings/building-1?tab=ifc&sub=annotations&revision=rev-2");
      await page.getByLabel("Nội dung #1").fill("Sent content");
      await page.getByRole("button", { name: "Lưu ghi chú", exact: true }).click();
      await started.promise;
      if (edit === "typing") await page.getByLabel("Nội dung #1").fill("  New content  ");
      else await page.getByRole("button", { name: "Xóa ghi chú 1", exact: true }).click();
      response.resolve();
      const save = page.getByRole("button", { name: "Lưu ghi chú", exact: true });
      await expect(save).toBeEnabled();
      await expect(page.getByText(/có thay đổi chưa lưu/)).toBeVisible();
      await save.click();
      await expect(save).toBeDisabled();
      expect(writes[0]).toEqual({ etag: '"3"', body: { items: [{ ...item, label: "Revision B", note: "Sent content" }] } });
      expect(writes[1]).toEqual({ etag: '"4"', body: { items: edit === "typing" ? [{ ...item, label: "Revision B", note: "New content" }] : [] } });
      await expect(page.getByText(/có thay đổi chưa lưu/)).toHaveCount(0);
    });
  }

  test("a 412 keeps what the user typed and offers the newer version", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const put: Array<{ ifMatch: string | undefined; body: { items: Array<{ label: string }> } }> = [];
    const remote = { revisionId: "rev-2", id: "ann-2", version: 4, data: { items: [{ id: "11111111-1111-4111-8111-111111111111", ifcGlobalId: "2O2Fr$t4X7Zf8NOew3FLOH", label: "Bản của người khác", note: null }] }, provenance: null, createdBy: null, createdAt: null };
    let gets = 0;
    await page.route("**/api/revisions/rev-2/annotations", async (route) => {
      if (route.request().method() === "PUT") { put.push({ ifMatch: route.request().headers()["if-match"], body: route.request().postDataJSON() }); return route.fulfill({ status: 412, json: { title: "stale", code: "PRECONDITION_FAILED" } }); }
      gets++;
      return route.fulfill({ json: gets === 1 ? { ...remote, version: 3, data: { items: [] } } : remote });
    });
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=annotations");
    await page.getByRole("button", { name: "Thêm ghi chú" }).first().click();
    await page.getByLabel(/Mã cấu kiện IFC #1/).fill("0abcDEF");
    await page.getByLabel(/Nhãn #1/).fill("Cửa thoát hiểm chính");
    await page.getByRole("button", { name: "Lưu ghi chú" }).click();
    expect(put[0].ifMatch).toBe('"3"');
    await expect(page.getByText("Ghi chú vừa được người khác cập nhật")).toBeVisible();
    await expect(page.getByText("Bản của người khác").first()).toBeVisible();
    await expect(page.getByLabel(/Nhãn #1/)).toHaveValue("Cửa thoát hiểm chính");
    await expect(page.getByRole("button", { name: "Lưu ghi chú" })).toBeDisabled();
    await page.getByRole("button", { name: "Giữ bản của tôi để ghi đè" }).click();
    await page.getByRole("button", { name: "Lưu ghi chú" }).click();
    await expect.poll(() => put.length).toBe(2);
    expect(put[1].ifMatch).toBe('"4"');
    expect(put[1].body.items[0].label).toBe("Cửa thoát hiểm chính");
  });
});

test.describe("participation access", () => {
  test("rotate asks for confirmation, shows the new code once and never again after reload", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const rotate: Array<string | undefined> = [];
    await page.route("**/api/buildings/building-1/participation-code/rotate", async (route) => {
      rotate.push(route.request().headers()["if-match"]);
      await route.fulfill({ json: { buildingId: "building-1", visibility: "Private", accessRevision: 4, hasParticipationCode: true, code: "ONE-TIME-CODE-abc123" }, headers: { ...EXPOSED, ETag: '"access-4"' } });
    });
    await page.goto("/workspace/buildings/building-1?tab=access");
    await page.getByRole("button", { name: "Tạo mã mới" }).click();
    await expect(page.getByRole("dialog", { name: "Tạo mã tham gia mới?" })).toBeVisible();
    await expect(page.getByRole("dialog")).toContainText("MỘT LẦN");
    expect(rotate).toHaveLength(0); // nothing is sent before confirming
    await page.getByRole("button", { name: "Tạo mã mới" }).last().dblclick();
    await expect(page.getByTestId("participation-code")).toHaveText("ONE-TIME-CODE-abc123");
    await expect(page.getByText("Mã này chỉ hiển thị một lần")).toBeVisible();
    expect(rotate).toEqual(['"access-3"']);
    await page.getByRole("button", { name: "Tôi đã lưu mã, ẩn đi" }).click();
    await expect(page.getByTestId("participation-code")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Phiên bản quyền")).toBeVisible();
    await expect(page.getByTestId("participation-code")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).includes("ONE-TIME-CODE"))).toBe(false);
  });

  test("after changing the access mode the building header shows the new mode without a reload", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    let visibility = "Private";
    await page.route("**/api/buildings/building-1/access", async (route) => {
      if (route.request().method() === "PATCH") visibility = (route.request().postDataJSON() as { visibility: string }).visibility;
      return route.fulfill({ json: { buildingId: "building-1", visibility, accessRevision: visibility === "Public" ? 4 : 3, hasParticipationCode: true }, headers: { ...EXPOSED, ETag: visibility === "Public" ? '"access-4"' : '"access-3"' } });
    });
    await page.goto("/workspace/buildings/building-1?tab=access");
    await expect(page.getByTestId("building-visibility")).toHaveText("Riêng tư");
    await pickOption(page, "Chế độ truy cập", "Công khai (chỉ cần đăng nhập)");
    await page.getByRole("button", { name: "Áp dụng chế độ" }).click();
    await page.getByRole("button", { name: "Đổi chế độ" }).click();
    await expect(page.getByText("Đã đổi chế độ truy cập")).toBeVisible();
    await expect(page.getByTestId("building-visibility")).toHaveText("Công khai");
  });

  test("changing visibility and revoking need confirmation; a 412 asks to reload and applies nothing", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const patches: Array<{ ifMatch: string | undefined; body: unknown }> = [];
    await page.route("**/api/buildings/building-1/access", async (route) => {
      if (route.request().method() === "PATCH") { patches.push({ ifMatch: route.request().headers()["if-match"], body: route.request().postDataJSON() }); return route.fulfill({ status: 412, json: { title: "stale", code: "PRECONDITION_FAILED" } }); }
      return route.fulfill({ json: { buildingId: "building-1", visibility: "Private", accessRevision: 3, hasParticipationCode: true }, headers: { ...EXPOSED, ETag: '"access-3"' } });
    });
    let revokes = 0;
    await page.route("**/api/buildings/building-1/participation-code", async (route) => { revokes++; await route.fulfill({ json: { buildingId: "building-1", visibility: "Private", accessRevision: 4, hasParticipationCode: false } }); });
    await page.goto("/workspace/buildings/building-1?tab=access");
    await pickOption(page, "Chế độ truy cập", "Công khai (chỉ cần đăng nhập)");
    await page.getByRole("button", { name: "Áp dụng chế độ" }).click();
    await expect(page.getByRole("dialog")).toContainText("làm mất hiệu lực quyền tham gia");
    expect(patches).toHaveLength(0);
    await page.getByRole("button", { name: "Đổi chế độ" }).click();
    await expect(page.getByText("Cài đặt truy cập đã thay đổi")).toBeVisible();
    expect(patches).toEqual([{ ifMatch: '"access-3"', body: { visibility: "Public" } }]);
    await page.getByRole("button", { name: "Tải bản mới" }).click();
    await page.getByRole("button", { name: "Thu hồi mã" }).click();
    await expect(page.getByRole("dialog")).toContainText("vô hiệu");
    expect(revokes).toBe(0);
    await page.getByRole("dialog").getByRole("button", { name: "Thu hồi mã" }).click();
    await expect(page.getByText("Chưa có mã").first()).toBeVisible(); // status chip + the locked card both say it
    expect(revokes).toBe(1);
  });
});

test.describe("scenarios", () => {
  test("creating a scenario sends an Idempotency-Key, ignores a double click and reuses the key on retry", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    const calls: Array<{ key: string | undefined; body: unknown }> = [];
    await page.route("**/api/scenarios", async (route) => {
      calls.push({ key: route.request().headers()["idempotency-key"], body: route.request().postDataJSON() });
      if (calls.length === 1) return route.fulfill({ status: 503, json: { title: "busy" } });
      return route.fulfill({ status: 201, json: { id: "sc-new" } });
    });
    await page.goto("/workspace/buildings/building-1?tab=scenarios");
    // "Tạo kịch bản" opens a modal; the name is the only field and the submit opens the editor afterwards.
    await page.getByTestId("scenario-create").click();
    const dialog = page.getByRole("dialog", { name: "Tạo kịch bản" });
    await dialog.getByLabel("Tên kịch bản").fill("Thoát hiểm tầng 1");
    await dialog.getByRole("button", { name: "Tạo và mở trình soạn" }).dblclick();
    await expect(dialog.getByText(/Hệ thống đang bận/)).toBeVisible();
    expect(calls).toHaveLength(1);
    await expect(dialog.getByLabel("Tên kịch bản")).toHaveValue("Thoát hiểm tầng 1");
    await dialog.getByRole("button", { name: "Tạo và mở trình soạn" }).click();
    await expect(page.getByText("Đã tạo kịch bản")).toBeVisible();
    await expect(page).toHaveURL(/\/workspace\/buildings\/building-1\/scenarios\/sc-new/);
    expect(calls).toHaveLength(2);
    expect(calls[1].key).toBe(calls[0].key);
    expect(calls[0].key).toBeTruthy();
    expect(calls[1].body).toEqual({ buildingId: "building-1", name: "Thoát hiểm tầng 1" });
  });
});

test.describe("journey info card edit", () => {
  test("edits through the “Sửa thông tin” modal and keeps input on failure", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    let attempts = 0;
    let query = "";
    const ifMatch: Array<string | undefined> = [];
    await page.route("**/api/buildings/building-1?*", async (route) => { query = new URL(route.request().url()).search; await route.fulfill({ json: building }); });
    await page.route("**/api/buildings/building-1", async (route) => {
      if (route.request().method() !== "PUT") return route.fulfill({ json: building, headers: { ...EXPOSED, ETag: '"7"' } });
      attempts++;
      ifMatch.push(route.request().headers()["if-match"]);
      if (attempts === 1) return route.fulfill({ status: 500, json: { title: "x" } });
      return route.fulfill({ json: { ...building, name: "Tên mới" }, headers: { ...EXPOSED, ETag: '"8"' } });
    });
    await page.goto("/workspace/buildings/building-1");
    await page.getByRole("button", { name: "Sửa thông tin" }).click();
    await expect(page.getByRole("dialog", { name: "Sửa thông tin công trình" })).toBeVisible();
    await page.getByLabel("Tên công trình", { exact: true }).fill("Tên mới");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText(/Nội dung bạn nhập vẫn được giữ lại/)).toBeVisible();
    await expect(page.getByLabel("Tên công trình", { exact: true })).toHaveValue("Tên mới");
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect(page.getByText("Đã lưu công trình")).toBeVisible();
    expect(attempts).toBe(2);
    expect(ifMatch).toEqual(['"7"', '"7"']); // the ETag of the detail GET, unchanged by a failed write
    expect(query).toBe(""); // OrganizationUser never sends organizationId
  });
});

test.describe("PlatformAdmin by organization", () => {
  const orgs = { items: [{ id: "org-1", name: "FET3D Lab", slug: "fet3d-lab", isActive: true, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" }, { id: "org-2", name: "Trường ABC", slug: "abc", isActive: true, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" }], totalCount: 2, page: 1, pageSize: 100 };
  const summary = { id: "building-1", name: "Trường Tiểu học", buildingType: "School", totalFloors: 3, isActive: true, createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z" };

  test("lists, creates and archives buildings of the selected organization through organizationId", async ({ page }) => {
    await signIn(page, admin);
    const requests: Array<{ method: string; url: URL; body?: unknown }> = [];
    await page.route("**/api/building-categories", (route) => route.fulfill({ json: { items: [{ code: "School", label: "Trường học", isActive: true, ruleKey: "School", version: 1, etag: '"1"' }], allowedRuleKeys: ["School"] } }));
    await page.route("**/api/organizations?*", (route) => route.fulfill({ json: orgs }));
    await page.route("**/api/organizations/org-1", (route) => route.fulfill({ json: orgs.items[0] }));
    await page.route("**/api/buildings?*", (route) => { requests.push({ method: "GET", url: new URL(route.request().url()) }); return route.fulfill({ json: page1([summary]) }); });
    await page.route("**/api/buildings", async (route) => { requests.push({ method: route.request().method(), url: new URL(route.request().url()), body: route.request().postDataJSON() }); await route.fulfill({ status: 201, json: building }); });
    await page.route("**/api/buildings/building-1?*", async (route) => { requests.push({ method: route.request().method(), url: new URL(route.request().url()), body: route.request().headers()["if-match"] }); await route.fulfill({ json: summary, headers: { ...EXPOSED, ETag: '"10"' } }); });
    await page.route("**/api/buildings/building-1", (route) => route.fulfill({ json: building, headers: { ...EXPOSED, ETag: '"9"' } }));

    await page.goto("/admin/organizations/org-1/buildings");
    await expect(page.getByRole("heading", { name: "Công trình · FET3D Lab" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Đường dẫn" })).toContainText("Quản trị");
    await expect(page.getByRole("navigation", { name: "Đường dẫn" })).toContainText("Tổ chức");
    // The row's primary cell is an aria-hidden link (the row itself opens the building): match the text, not a link role.
    await expect(page.getByText(summary.name, { exact: true })).toBeVisible();
    expect(requests[0].url.searchParams.get("organizationId")).toBe("org-1");
    await expect(page.getByText("hãy đăng nhập bằng tài khoản OrganizationUser")).toHaveCount(0);

    await rowAction(page, "building-1", /^Lưu trữ/);
    await page.getByRole("dialog", { name: "Lưu trữ công trình?" }).getByRole("button", { name: "Lưu trữ" }).click();
    await expect.poll(() => requests.some((request) => request.method === "DELETE")).toBe(true);
    expect(requests.find((request) => request.method === "DELETE")?.url.searchParams.get("organizationId")).toBe("org-1");
    expect(requests.find((request) => request.method === "DELETE")?.body).toBe('"9"'); // If-Match from the detail read

    await page.getByRole("button", { name: "Tạo công trình", exact: true }).click();
    const createDialog = page.getByRole("dialog", { name: "Tạo công trình" });
    await createDialog.getByLabel("Tên công trình", { exact: true }).fill("Công trình của tổ chức");
    await createDialog.getByRole("combobox", { name: "Loại công trình" }).click();
    await page.getByRole("option", { name: "Trường học" }).click();
    await createDialog.getByRole("button", { name: "Tạo công trình", exact: true }).click();
    await expect.poll(() => requests.some((request) => request.method === "POST")).toBe(true);
    expect(requests.find((request) => request.method === "POST")?.body).toMatchObject({ name: "Công trình của tổ chức", organizationId: "org-1" });
  });

  test("/workspace/buildings lets the admin pick an organization (no request before choosing)", async ({ page }) => {
    await signIn(page, admin);
    let listCalls = 0;
    await page.route("**/api/organizations?*", (route) => route.fulfill({ json: orgs }));
    await page.route("**/api/organizations/org-2", (route) => route.fulfill({ json: orgs.items[1] }));
    await page.route("**/api/buildings?*", (route) => { listCalls++; return route.fulfill({ json: page1([summary]) }); });
    await page.goto("/workspace/buildings");
    await expect(page.getByText("Chọn tổ chức để xem công trình")).toBeVisible();
    expect(listCalls).toBe(0);
    await pickOption(page, "Tổ chức", "Trường ABC");
    await expect(page).toHaveURL(/org=org-2/);
    await expect(page.getByText(summary.name, { exact: true })).toBeVisible();
    expect(listCalls).toBe(1);
  });

  test("an OrganizationUser never sends organizationId on list", async ({ page }) => {
    await signIn(page, owner);
    const urls: URL[] = [];
    await page.route("**/api/buildings?*", (route) => { urls.push(new URL(route.request().url())); return route.fulfill({ json: page1([summary]) }); });
    await page.goto("/workspace/buildings?org=org-2");
    await expect(page.getByText(summary.name, { exact: true })).toBeVisible();
    expect(urls.every((url) => !url.searchParams.has("organizationId"))).toBe(true);
  });

  test("admin opens the building detail and edits on behalf of its organization", async ({ page }) => {
    await signIn(page, admin);
    await mockBuilding(page);
    const queries: string[] = [];
    await page.route("**/api/buildings/building-1?*", async (route) => { queries.push(new URL(route.request().url()).search); await route.fulfill({ json: building }); });
    await page.goto("/workspace/buildings/building-1");
    await expect(page.getByRole("heading", { name: building.name, level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Đường dẫn" })).toContainText("Quản trị");
    await page.getByRole("button", { name: "Sửa thông tin" }).click();
    await page.getByRole("button", { name: "Lưu thay đổi" }).click();
    await expect.poll(() => queries.length).toBe(1);
    expect(queries[0]).toBe("?organizationId=org-1");
  });
});

test.describe("responsive and themes", () => {
  for (const { width, height } of [{ width: 1440, height: 900 }, { width: 375, height: 700 }]) {
    for (const scheme of ["dark", "light"] as const) {
      test(`building detail has no horizontal overflow at ${width}px (${scheme})`, async ({ page }, testInfo) => {
        await signIn(page);
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height });
        await mockBuilding(page, { jobs: () => [job("Succeeded")], issues: [issue("Critical"), issue("Warning")] });
        await page.route("**/api/processing-jobs/job-1", (route) => route.fulfill({ json: jobDetail("Succeeded") }));
        await page.route("**/api/processing-jobs/job-1/qa?*", (route) => route.fulfill({ json: { jobId: "job-1", currentAttemptId: "att-1", validationRuns: page1([run("Failed")]) } }));
        for (const tab of ["journey", "ifc", "scenarios", "access"]) {
          await page.goto(`/workspace/buildings/building-1?tab=${tab}`);
          await expect(page.getByRole("tablist", { name: "Chi tiết công trình" }).getByRole("tab", { selected: true })).toBeVisible();
          await page.waitForTimeout(500);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
          await page.screenshot({ path: testInfo.outputPath(`detail-${tab}-${width}-${scheme}.png`), fullPage: true });
        }
      });
    }
  }
});

test.describe("helpers", () => {
  test("SHA-256 of small and chunked inputs matches the native digest", async () => {
    const data = new Uint8Array(200_000).map((_, index) => index % 251);
    const file = new File([data], "x.ifc");
    const native = await sha256OfFile(file);
    const chunked = await sha256OfFile(file, { nativeLimitBytes: 0, chunkBytes: 7_777 });
    expect(chunked).toBe(native);
    expect(await sha256OfFile(new File([], "e.ifc"), { nativeLimitBytes: 0 })).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    const progress: number[] = [];
    await sha256OfFile(file, { nativeLimitBytes: 0, chunkBytes: 100_000, onProgress: (done) => progress.push(done) });
    expect(progress).toEqual([100_000, 200_000]);
  });

  test("uploadIfcRevision resumes: the hash and the initiated intent are not repeated after a PUT failure", async () => {
    const file = new File(["IFC"], "school.ifc");
    const session = {};
    let initiates = 0;
    let hashes = 0;
    let fail = true;
    const args = {
      file, versionLabel: "v1", session,
      hash: async () => { hashes++; return "c".repeat(64); },
      initiate: async () => { initiates++; return { revisionId: "r", uploadUrl: "https://storage.test/u", objectKey: "k" }; },
      finalize: async () => undefined,
      put: async () => { if (fail) { fail = false; throw new IfcPutError("boom", 503); } },
    };
    await expect(uploadIfcRevision(args)).rejects.toMatchObject({ stage: "upload", retryable: true });
    await expect(uploadIfcRevision(args)).resolves.toMatchObject({ revisionId: "r" });
    expect(initiates).toBe(1);
    expect(hashes).toBe(1);
  });

  test("classifies upload failures", () => {
    expect(classifyUploadError("initiate", new ApiError("x", 503, undefined, 7, "IFC_UPLOAD_DISABLED"))).toMatchObject({ retryable: true, retryAfterSeconds: 7, code: "IFC_UPLOAD_DISABLED" });
    expect(classifyUploadError("complete", new ApiError("x", 410))).toMatchObject({ restart: true });
    expect(classifyUploadError("complete", new ApiError("x", 422, undefined, undefined, "IFC_SOURCE_MISMATCH"))).toMatchObject({ restart: true });
    expect(classifyUploadError("upload", new IfcPutError("x", 403))).toMatchObject({ renewUrl: true });
    expect(classifyUploadError("upload", new IfcPutError("x", 0))).toMatchObject({ retryable: true });
    expect(classifyUploadError("initiate", new ApiError("x", 409, undefined, undefined, "IDEMPOTENCY_KEY_CONFLICT"))).toMatchObject({ restart: true });
  });

  test("QA verdict never promotes a Succeeded job to Passed", () => {
    const base = { job: { id: "j", revisionId: "r", sourceDocumentId: "s", scenarioVersionId: null, kind: "Geometry", status: "Succeeded", createdAt: "" }, detail: null };
    expect(deriveQaVerdict({ ...base, qa: null }, []).state).toBe("unavailable");
    expect(deriveQaVerdict({ ...base, qa: { jobId: "j", currentAttemptId: null, validationRuns: page1([]) } as never }, []).state).toBe("unavailable");
    expect(deriveQaVerdict({ job: { ...base.job, status: "Running" }, detail: null, qa: null }, []).state).toBe("pending");
  });

  test("next allows the admin organization buildings route", () => {
    expect(safeNext("/admin/organizations/org-1/buildings")).toBe("/admin/organizations/org-1/buildings");
    expect(safeNext("/admin/organizations/org-1/other")).toBe("/learning-hub");
    expect(postLoginRoute({ role: 0 }, "/admin/organizations/org-1/buildings")).toBe("/admin/organizations/org-1/buildings");
    expect(postLoginRoute({ role: 1 }, "/admin/organizations/org-1/buildings")).toBe("/workspace/buildings");
  });
});

test.describe("plan dossier (BE#215, mock)", () => {
  // Evidence level: mock of `GET /api/buildings/{id}/plan-dossier` as in BE docs/plan-dossier.md (BE main @ f589374); not the real API.
  const item = (id: string, label: string, capability?: string) => ({ id, label, kind: capability ? "Equipment" : "Goal", placement: { floorId: "L1" }, ...(capability ? { capability: { id: capability, version: "1.0.0" } } : {}) });
  const dossier = {
    buildingId: "building-1", generatedAt: "2026-11-25T03:00:00Z", signedPlanDocumentId: null,
    header: { name: "Trường Tiểu học", address: "12 Lê Lợi, Quận 1, TP. Hồ Chí Minh", phone: "0281234567", year: 2026 },
    siteLayout: { revisionId: "rev-1", infrastructureId: "infra-1", infrastructureVersion: 2, exits: [item("exit-1", "Cửa thoát phía Đông")], assemblyPoints: [item("ap-1", "Sân trường")] },
    facility: { name: "Trường Tiểu học", facilityHeadName: "Trần Thị B", facilityHeadPhone: "0900000001", onSiteForce: { teamSize: 10, leaderName: "Lê Văn C", leaderPhone: null, availableInHours: true, availableOffHours: false },
      emergencyContacts: [{ name: "Cảnh sát PCCC", phone: "114", role: null }], equipment: [{ catalogKey: "extinguisher.portable", count: 6 }], waterSources: [] },
    hazard: { buildingType: "School", riskGroup: "Group2", totalFloors: 3, floorAreaSquareMeters: 2400 },
    scenarios: [{ number: 1, scenarioId: "sc-1", scenarioName: "Cháy bếp căng tin", scenarioVersionId: "sv-1", versionNumber: 2, audience: "Evacuee", assumption: { time: "10 giờ thứ Hai", location: "Bếp tầng 1", cause: "Chập điện", peoplePresent: 120 }, workingHours: "InHours", reviewStatus: "Approved", reviewedAt: "2026-11-24T08:00:00Z" }],
    coverage: { inHours: true, offHours: false, complete: false },
    history: [{ id: "infra-1", version: 2, status: "Approved", submittedAt: "2026-11-23T08:00:00Z", decidedAt: "2026-11-24T02:00:00Z" }],
  };

  test("shows the PC06 sections from the locked infrastructure and says which situation is still missing", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    await page.route("**/api/buildings/building-1/plan-dossier*", (route) => route.fulfill({ json: dossier }));
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=dossier");
    const view = page.getByTestId("plan-dossier");
    await expect(view.getByText("Bản tham khảo")).toBeVisible();
    await expect(view.getByTestId("dossier-site")).toContainText("Phiên bản 2 (đã khoá)");
    await expect(view.getByTestId("dossier-site")).toContainText("Cửa thoát phía Đông (tầng L1)");
    await expect(view).toContainText("10 người, đội trưởng Lê Văn C (trong giờ)");
    await expect(view).toContainText("Nhóm 2");
    await expect(view).toContainText("Bình chữa cháy xách tay: 6");
    const row = view.getByTestId("dossier-scenario");
    await expect(row).toContainText("Cháy bếp căng tin");
    await expect(row).toContainText("Người thoát nạn");
    await expect(row).toContainText("Trong giờ làm việc");
    await expect(row).toContainText("120 người có mặt");
    await expect(row).toContainText("Đạt thẩm định");
    await expect(view.getByTestId("dossier-scenarios")).toContainText("Còn thiếu một tình huống ngoài giờ làm việc đạt thẩm định");
  });

  test("without a locked infrastructure it explains what to do instead of showing empty sections", async ({ page }) => {
    await signIn(page);
    await mockBuilding(page);
    await page.route("**/api/buildings/building-1/plan-dossier*", (route) => route.fulfill({ json: { ...dossier, siteLayout: null, scenarios: [], coverage: { inHours: false, offHours: false }, history: [] } }));
    await page.goto("/workspace/buildings/building-1?tab=ifc&sub=dossier");
    const view = page.getByTestId("plan-dossier");
    await expect(view.getByText("Công trình chưa có Hạ tầng PCCC đạt thẩm định")).toBeVisible();
    await expect(view.getByText("Chưa có tình huống nào trên hạ tầng này.")).toBeVisible();
  });
});
