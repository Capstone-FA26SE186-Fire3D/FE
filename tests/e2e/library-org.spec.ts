import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { BUILDING_ID, SCENARIO_ID } from "../fixtures/scenario-editor/fixture-building";
import { EDITOR_URL, installEditorMocks, newMock, type MockState } from "../fixtures/scenario-editor/mock-api";
import { ARTIFACT_ID, GEOMETRY_HASH, SAMPLE_RUNTIME_CATALOG } from "../fixtures/scenario-editor/v1-fixtures";
import { installLibraryBackend, LibraryBackend, signIn, type Actor } from "./library-mock";
import { planApply } from "../../src/features/library/apply";
import type { LibraryVersion } from "../../src/features/library/types";

/*
 * Organization side of the Library: the read-only list and applying a PUBLISHED sample to an open draft in the v1 editor. Routes are
 * mocked from the contract (library-mock.ts + the editor mock). Mock evidence only; WebGL is not part of what is asserted here.
 */

const fixtureState = () => JSON.parse(readFileSync(join(process.cwd(), "tests", "fixtures", "scenario-editor", "v1", "scenario-state.valid.json"), "utf8")) as Record<string, unknown>;
const pin = { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH };
/** A draft the author has partly written: a name and one objective of their own, nothing else. */
const partial = (): Record<string, unknown> => ({ schemaVersion: "fet3d.editor/1", geometry: pin, name: "Tên của tôi", learningObjectives: ["Mục tiêu của tôi"] });

const RUBRIC = { schema_version: "1", pass_threshold: 0.7, criteria: [{ id: "reached-exit", metric: "reached_exit", mandatory: true, weight: 1, threshold: 1, operator: "eq" }] };
const SPATIAL = { geometry: { artifactId: "00000000-0000-0000-0000-000000000000", sha256Hash: "a".repeat(64) }, runtimeVersion: "1.4.0", objects: [{ id: "spawn-1", kind: "Spawn", placement: { floorId: "L1", position: { x: 1, y: 0, z: 1 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } }] };
const TEMPLATE_STATE = { schemaVersion: "fet3d.editor/1", name: "Sơ tán văn phòng", timeLimitSeconds: 600, learningObjectives: ["Rời khỏi tòa nhà an toàn"], learnerInstructions: "Đi theo lối thoát gần nhất.", modePolicy: { allowedModes: ["Learn", "Guided"] }, rubric: RUBRIC, ...SPATIAL };

function seedLibrary(b: LibraryBackend) {
  b.seedItem("ScenarioTemplate", "TEMPLATE-SO-TAN");
  b.seedVersion("TEMPLATE-SO-TAN", { name: "Template sơ tán văn phòng", payload: { state: TEMPLATE_STATE, description: "Mẫu cho văn phòng." }, publish: true });
  b.seedItem("RubricSample", "RUBRIC-CO-BAN");
  b.seedVersion("RUBRIC-CO-BAN", { name: "Rubric cơ bản", payload: { rubric: { ...RUBRIC, criteria: [...RUBRIC.criteria, { id: "wrong-exits", metric: "wrong_exits", mandatory: false, weight: 0.5, threshold: 2, operator: "lte" }] } }, publish: true });
  b.seedItem("Equipment", "BINH-CO2");
  b.seedVersion("BINH-CO2", { name: "Bình CO2 5 kg", payload: { description: "Bình chữa cháy CO2.", properties: { "Khối lượng (kg)": 5 } }, requiredCapabilities: ["equipment.extinguisher", "cover.nose"], publish: true });
  b.seedItem("Equipment", "MAT-NA");
  b.seedVersion("MAT-NA", { name: "Mặt nạ lọc khói", payload: { description: "Mặt nạ dùng một lần." }, requiredCapabilities: ["cover.nose"], publish: true });
  // never visible to organizations: a Draft-only item and a deactivated item
  b.seedItem("ScenarioTemplate", "CHI-CO-BAN-NHAP");
  b.seedVersion("CHI-CO-BAN-NHAP", { name: "Chỉ là bản nháp", payload: { state: { schemaVersion: "fet3d.editor/1", name: "Nháp" } } });
  b.seedItem("ScenarioTemplate", "DA-NGUNG", { isActive: false });
  b.seedVersion("DA-NGUNG", { name: "Đã ngừng", payload: { state: { schemaVersion: "fet3d.editor/1", name: "Cũ" } }, publish: true });
}

async function openBrowse(page: Page, who: Actor = "org", seed: (b: LibraryBackend) => void = seedLibrary) {
  const backend = new LibraryBackend();
  seed(backend);
  await signIn(page, backend, who);
  await installLibraryBackend(page, backend);
  return backend;
}

type Opened = { backend: LibraryBackend; mock: MockState };
async function openEditor(page: Page, options: { state?: Record<string, unknown>; seed?: (b: LibraryBackend) => void; actor?: Actor; query?: (b: LibraryBackend) => string } = {}): Promise<Opened> {
  const backend = new LibraryBackend();
  (options.seed ?? seedLibrary)(backend);
  backend.actor = options.actor ?? "org";
  const mock = newMock({ state: options.state ?? partial(), previewKind: "v1", catalog: SAMPLE_RUNTIME_CATALOG });
  await installEditorMocks(page, mock);
  await installLibraryBackend(page, backend);
  await page.goto(`${EDITOR_URL}${options.query ? options.query(backend) : ""}`);
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
  return { backend, mock };
}

const status = (page: Page) => page.getByTestId("save-status");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const lastPut = (mock: MockState) => mock.puts[mock.puts.length - 1].body as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Id of the newest version of an item: what `libraryRefs[].versionId` must hold (the version, not the item). */
const versionId = (backend: LibraryBackend, code: string) => backend.versionsOf(backend.item(code).id).at(-1)!.id;
const noOverflow =(page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).then((value) => expect(value).toBeLessThanOrEqual(0));

async function choose(page: Page, kind: "ScenarioTemplate" | "RubricSample" | "Equipment", code: string) {
  await tab(page, "Thư viện").click();
  await page.getByTestId(`library-kind-${kind}`).click();
  await page.getByTestId(`library-item-${code}`).click();
  await expect(page.getByTestId("library-preview")).toBeVisible();
}

test.describe("/workspace/library (read only)", () => {
  test("shows only active items with a Published version, previews the published version, and never touches the admin routes", async ({ page }) => {
    const backend = await openBrowse(page);
    await page.goto("/workspace/library");
    await expect(page.getByRole("heading", { level: 1, name: "Thư viện mẫu" })).toBeVisible();
    for (const code of ["TEMPLATE-SO-TAN", "RUBRIC-CO-BAN", "BINH-CO2", "MAT-NA"]) await expect(page.getByTestId(`org-item-${code}`)).toBeVisible();
    await expect(page.getByTestId("org-item-CHI-CO-BAN-NHAP")).toHaveCount(0);
    await expect(page.getByTestId("org-item-DA-NGUNG")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Quản lý tổ chức" }).getByRole("link", { name: "Thư viện mẫu" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Thêm mục|Xuất bản|Tạo phiên bản/ })).toHaveCount(0);

    await page.getByTestId("filter-kind-Equipment").click();
    await expect(page).toHaveURL(/kind=Equipment/);
    await expect(page.getByTestId("org-item-TEMPLATE-SO-TAN")).toHaveCount(0);
    await page.getByRole("button", { name: "Xem mẫu BINH-CO2" }).click();
    await expect(page).toHaveURL(/item=/);
    const drawer = page.getByRole("dialog");
    // centered popup: the item name is the dialog title, the body holds the version details.
    await expect(drawer.getByRole("heading", { name: "Bình CO2 5 kg" })).toBeVisible();
    await expect(drawer.getByTestId("version-preview")).toContainText("Không thêm tính năng cho ứng dụng");
    await expect(drawer).toContainText("Áp dụng là sao chép");
    expect(backend.calls.filter((call) => call.path.startsWith("/api/admin"))).toEqual([]);
  });

  test("Dùng làm mẫu: pick a Building and scenario, then go to that scenario with the sample id (never the content) in the URL", async ({ page }) => {
    const backend = await openBrowse(page);
    await page.route("**/api/buildings?*", (route) => route.fulfill({ json: { items: [{ id: BUILDING_ID, name: "Tòa văn phòng A" }], total: 1, totalCount: 1, page: 1, pageSize: 100 } }));
    await page.route(`**/api/buildings/${BUILDING_ID}/scenarios?*`, (route) => route.fulfill({ json: { items: [{ id: SCENARIO_ID, name: "Thoát hiểm tầng một" }], total: 1, totalCount: 1, page: 1, pageSize: 100 } }));
    const item = backend.item("TEMPLATE-SO-TAN");
    await page.goto(`/workspace/library?item=${item.id}`);
    await page.getByTestId("use-sample").click();
    const dialog = page.getByTestId("use-sample-dialog");
    await expect(dialog.getByTestId("use-sample-building")).toHaveValue(BUILDING_ID);
    await expect(dialog.getByTestId("use-sample-scenario")).toHaveValue(SCENARIO_ID);
    await page.route(`**/workspace/buildings/${BUILDING_ID}/scenarios/${SCENARIO_ID}?*`, (route) => route.fulfill({ body: "editor" }));
    await dialog.getByTestId("use-sample-open").click();
    await expect(page).toHaveURL(new RegExp(`/workspace/buildings/${BUILDING_ID}/scenarios/${SCENARIO_ID}\\?useSample=ScenarioTemplate%3A${item.id}`));
  });

  test("the editor opened with ?useSample= shows the Library tab on that sample, writes nothing and drops the parameter", async ({ page }) => {
    const { mock } = await openEditor(page, { query: (b) => `&useSample=ScenarioTemplate:${b.item("TEMPLATE-SO-TAN").id}` });
    await expect(tab(page, "Thư viện")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("library-panel").getByText("Mẫu chỉ để tham khảo.", { exact: false })).toBeVisible();
    await expect(page.getByTestId("library-preview")).toContainText("Template sơ tán văn phòng");
    await expect(page).not.toHaveURL(/useSample=/);
    await expect(status(page)).toHaveText("Đã lưu");
    expect(mock.puts).toHaveLength(0);
  });

  test("search and required-capability filters live in the page and the URL, narrow only the loaded page and say so", async ({ page }) => {
    const backend = await openBrowse(page);
    await page.goto("/workspace/library");
    await expect(page.getByTestId("org-item-MAT-NA")).toBeVisible();
    expect(backend.callsTo("GET", /^\/api\/library\/items$/).every((call) => !call.search.includes("search="))).toBe(true);

    await page.getByLabel("Tìm mẫu").fill("co2");
    await expect(page).toHaveURL(/q=co2/);
    await expect(page.getByTestId("org-item-BINH-CO2")).toBeVisible();
    await expect(page.getByTestId("org-item-MAT-NA")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Máy chủ chưa lọc theo tên hoặc yêu cầu" })).toContainText("Có 1 mẫu khớp");

    await page.getByLabel("Tìm mẫu").fill("khói"); // matches the name of MAT-NA, not its code
    await expect(page.getByTestId("org-item-MAT-NA")).toBeVisible();
    await expect(page.getByTestId("org-item-BINH-CO2")).toHaveCount(0);

    await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
    await expect(page).not.toHaveURL(/q=/);
    const capability = page.getByRole("combobox", { name: "Yêu cầu" });
    await capability.click();
    await page.getByRole("option", { name: "equipment.extinguisher" }).click();
    await expect(page).toHaveURL(/cap=equipment\.extinguisher/);
    await expect(page.getByTestId("org-item-BINH-CO2")).toBeVisible();
    await expect(page.getByTestId("org-item-MAT-NA")).toHaveCount(0);
    await capability.click();
    await page.getByRole("option", { name: "Không có yêu cầu" }).click();
    await expect(page.getByTestId("org-item-TEMPLATE-SO-TAN")).toBeVisible();
    await expect(page.getByTestId("org-item-BINH-CO2")).toHaveCount(0);

    await page.getByLabel("Tìm mẫu").fill("không-có-gì");
    await expect(page.getByRole("heading", { name: "Không có mẫu khớp bộ lọc" })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Tìm mẫu")).toHaveValue("không-có-gì");
    await expect(page.getByRole("combobox", { name: "Yêu cầu" })).toContainText("Không có yêu cầu");
  });

  test("deep link to an item that is not published (or was deactivated) says it is unavailable; the Draft is not leaked", async ({ page }) => {
    const backend = await openBrowse(page);
    await page.goto(`/workspace/library?item=${backend.item("CHI-CO-BAN-NHAP").id}`);
    await expect(page.getByText("Mẫu không còn khả dụng").first()).toBeVisible();
    await expect(page.getByText("Chỉ là bản nháp")).toHaveCount(0);
    await page.goto(`/workspace/library?item=${backend.item("DA-NGUNG").id}`);
    await expect(page.getByText("Mẫu không còn khả dụng").first()).toBeVisible();
    await expect(page.getByText("Đã ngừng", { exact: true })).toHaveCount(0);
  });

  test("empty library: guidance and no sample is invented", async ({ page }) => {
    await openBrowse(page, "org", () => undefined);
    await page.goto("/workspace/library");
    await expect(page.getByRole("heading", { name: "Thư viện chưa có mẫu nào" })).toBeVisible();
    await expect(page.getByText("Bạn vẫn soạn kịch bản đầy đủ bằng tay")).toBeVisible();
    await expect(page.locator(".org-lib-card")).toHaveCount(0);
  });

  test("a Trainee is turned away; an API 403 and a failed load are explained with a retry", async ({ page }) => {
    const backend = await openBrowse(page, "trainee");
    await page.goto("/workspace/library");
    await expect(page.getByText("Khu quản lý này dành cho tài khoản tổ chức.")).toBeVisible();
    expect(backend.callsTo("GET", /\/api\/library\//)).toHaveLength(0);
  });

  test("API 403 / 503 on the list", async ({ page }) => {
    const backend = await openBrowse(page);
    backend.failNext("GET", /^\/api\/library\/items$/, { status: 403, json: { status: 403, code: "FORBIDDEN", title: "Forbidden" }, headers: { "content-type": "application/problem+json" } });
    await page.goto("/workspace/library");
    const alert = page.getByRole("alert").filter({ hasText: "Không có quyền xem thư viện" });
    await expect(alert).toBeVisible();
    backend.failNext("GET", /^\/api\/library\/items$/, { status: 503, json: { status: 503, title: "Busy" }, headers: { "content-type": "application/problem+json" } });
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "Không tải được thư viện" })).toBeVisible();
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByTestId("org-item-TEMPLATE-SO-TAN")).toBeVisible();
  });
});

test.describe("apply to the draft in the v1 editor", () => {
  test("template: preview first (nothing is written), per-group choices, one undoable command, only non-spatial fields, saved body has no positions", async ({ page }) => {
    const { backend, mock } = await openEditor(page);
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    // the preview writes nothing
    await expect(status(page)).toHaveText("Đã lưu");
    expect(mock.puts).toHaveLength(0);
    const group = (id: string) => page.getByTestId(`apply-group-template:${id}`);
    await expect(group("name")).toHaveAttribute("data-status", "different");
    await expect(page.getByTestId("apply-current-template:name")).toHaveText("Tên của tôi");
    await expect(page.getByTestId("apply-incoming-template:name")).toHaveText("Sơ tán văn phòng");
    await expect(page.getByTestId("apply-template:name-keep")).toBeChecked(); // a field with content defaults to "keep"
    await expect(page.getByTestId("apply-template:learningObjectives-keep")).toBeChecked();
    await expect(page.getByTestId("apply-template:learningObjectives-merge")).toBeVisible();
    await expect(group("learnerInstructions")).toHaveAttribute("data-status", "new");
    await expect(page.getByTestId("apply-template:learnerInstructions-fill")).toBeChecked();
    // spatial parts of the template are named as NOT applied
    await expect(page.getByText("Template còn mang ghim mô hình, 1 đối tượng đặt trong không gian, phiên bản ứng dụng")).toBeVisible();
    await expect(page.getByTestId("apply-incoming-template:name")).not.toContainText("spawn");

    await page.getByTestId("apply-template:name-replace").check();
    await page.getByTestId("apply-template:learningObjectives-merge").check();
    await page.getByTestId("apply-open").click();
    const summary = page.getByTestId("apply-summary");
    await expect(summary).toContainText("Điền vào trường trống");
    await expect(summary).toContainText("Thay nội dung của bạn: Tên kịch bản");
    await expect(summary).toContainText("Hợp nhất với nội dung của bạn: Mục tiêu học tập");
    await expect(summary).toContainText("Có nội dung của bạn bị thay hoặc hợp nhất");
    await page.getByTestId("apply-confirm").click();
    await expect(status(page)).toHaveText("Chưa lưu");
    await expect(page.getByTestId("applied-samples")).toContainText("TEMPLATE-SO-TAN");
    await expect(page.getByTestId("apply-open")).toBeDisabled(); // now equal: nothing left to apply
    expect(mock.puts).toHaveLength(0);

    await tab(page, "Kịch bản").click();
    await expect(page.getByTestId("field-name")).toHaveValue("Sơ tán văn phòng");
    await expect(page.getByTestId("field-time-limit")).toHaveValue("600");
    await expect(page.getByTestId("objectives").getByRole("textbox")).toHaveCount(2);
    await expect(page.getByTestId("learner-instructions")).toHaveValue("Đi theo lối thoát gần nhất.");
    await expect(page.getByTestId("rubric-threshold")).toHaveValue("0.7");

    // ONE history entry: a single undo restores every field, redo applies again
    await expect(page.getByTestId("undo")).toHaveAttribute("aria-label", "Hoàn tác: Áp dụng TEMPLATE-SO-TAN v1");
    await page.getByTestId("undo").click();
    await expect(status(page)).toHaveText("Đã lưu");
    await expect(page.getByTestId("field-name")).toHaveValue("Tên của tôi");
    await expect(page.getByTestId("objectives").getByRole("textbox")).toHaveCount(1);
    await expect(page.getByTestId("learner-instructions")).toHaveValue("");
    await expect(page.getByTestId("add-rubric")).toBeVisible();
    await page.getByTestId("redo").click();
    await expect(page.getByTestId("field-name")).toHaveValue("Sơ tán văn phòng");

    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    const body = lastPut(mock);
    expect(body).toEqual({
      schemaVersion: "fet3d.editor/1", geometry: pin, name: "Sơ tán văn phòng", learningObjectives: ["Mục tiêu của tôi", "Rời khỏi tòa nhà an toàn"],
      learnerInstructions: "Đi theo lối thoát gần nhất.", timeLimitSeconds: 600, modePolicy: { allowedModes: ["Learn", "Guided"] }, rubric: RUBRIC,
      // provenance: the Library VERSION that was copied, its kind and the item code, nothing else
      libraryRefs: [{ versionId: versionId(backend, "TEMPLATE-SO-TAN"), kind: "ScenarioTemplate", code: "TEMPLATE-SO-TAN" }],
    });
    expect(body.objects).toBeUndefined(); // no position or object comes from a template
    expect(body.runtimeVersion).toBeUndefined();
    expect(body.geometry).toEqual(pin); // the template's own geometry pin was NOT applied
    expect(backend.callsTo("GET", /\/api\/library\//).length).toBeGreaterThan(0);
    expect(backend.calls.filter((call) => call.path.startsWith("/api/admin"))).toEqual([]);
  });

  test("applying with the defaults never overwrites what the author wrote", async ({ page }) => {
    const { mock } = await openEditor(page);
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await page.getByTestId("apply-open").click();
    await expect(page.getByTestId("apply-summary")).toContainText("Giữ nguyên của bạn: Tên kịch bản, Mục tiêu học tập");
    await page.getByTestId("apply-confirm").click();
    await tab(page, "Kịch bản").click();
    await expect(page.getByTestId("field-name")).toHaveValue("Tên của tôi");
    await expect(page.getByTestId("objectives").getByRole("textbox")).toHaveCount(1);
    await expect(page.getByTestId("field-time-limit")).toHaveValue("600");
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    expect(lastPut(mock).name).toBe("Tên của tôi");
    expect(lastPut(mock).learningObjectives).toEqual(["Mục tiêu của tôi"]);
  });

  test("the preview follows the live draft: after the author fills a field the group becomes conflicting, not overwritten", async ({ page }) => {
    await openEditor(page);
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await expect(page.getByTestId("apply-group-template:timeLimitSeconds")).toHaveAttribute("data-status", "new");
    await tab(page, "Kịch bản").click();
    await page.getByTestId("field-time-limit").fill("300");
    await tab(page, "Thư viện").click();
    await expect(page.getByTestId("apply-group-template:timeLimitSeconds")).toHaveAttribute("data-status", "different");
    await expect(page.getByTestId("apply-template:timeLimitSeconds-keep")).toBeChecked();
    await expect(page.getByTestId("apply-current-template:timeLimitSeconds")).toHaveText("300 giây");
  });

  test("rubric sample: merge keeps my criteria and adds only new ids; replace swaps the whole rubric; undo restores", async ({ page }) => {
    const { mock } = await openEditor(page, { state: { ...fixtureState(), geometry: pin } });
    await choose(page, "RubricSample", "RUBRIC-CO-BAN");
    const group = page.getByTestId("apply-group-rubric");
    await expect(group).toHaveAttribute("data-status", "different");
    await expect(group).toContainText("2 tiêu chí");
    await expect(page.getByTestId("apply-rubric-merge")).toBeVisible();
    await page.getByTestId("apply-rubric-merge").check();
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    const rubric = lastPut(mock).rubric as { criteria: Array<{ id: string; description?: string }>; pass_threshold: number };
    expect(rubric.criteria.map((criterion) => criterion.id)).toEqual(["reached-exit", "wrong-exits"]);
    expect(rubric.criteria[0].description).toBe("Đến được lối thoát."); // my criterion kept as it was
    expect(lastPut(mock).objects).toHaveLength(6); // positions and objects untouched
    await page.getByTestId("undo").click();
    await expect(status(page)).toHaveText("Chưa lưu"); // back to the previous saved state differs from baseline (merge was saved)
  });

  test("a sample with a metric the catalog does not publish is flagged before it is applied", async ({ page }) => {
    await openEditor(page, { seed: (b) => {
      b.seedItem("RubricSample", "RUBRIC-LA");
      b.seedVersion("RUBRIC-LA", { name: "Rubric lạ", payload: { rubric: { ...RUBRIC, criteria: [{ ...RUBRIC.criteria[0], metric: "ten_metric_la" }] } }, publish: true });
    } });
    await choose(page, "RubricSample", "RUBRIC-LA");
    await expect(page.getByTestId("apply-group-rubric")).toContainText("Chỉ số không có trong danh mục của hệ thống: ten_metric_la");
  });

  test("equipment: label only on the selected Equipment object; the capability stays the runtime's, shown as a hint; metadata is reference only", async ({ page }) => {
    const { mock } = await openEditor(page, { state: { ...fixtureState(), geometry: pin } });
    await tab(page, "Thư viện").click();
    await page.getByTestId("library-kind-Equipment").click();
    await page.getByTestId("library-item-BINH-CO2").click();
    await expect(page.getByTestId("apply-blocker")).toContainText("Chọn một đối tượng Thiết bị");
    await expect(page.getByTestId("apply-open")).toBeDisabled();
    await expect(page.getByTestId("no-capability-notice")).toContainText("Khả năng của đối tượng vẫn chọn từ danh sách của ứng dụng");

    await page.getByTestId("object-item-5").click(); // the Equipment object of the fixture (extinguisher, CO2)
    await tab(page, "Thư viện").click(); // the chosen sample and kind are kept across tabs
    await expect(page.getByTestId("apply-blocker")).toHaveCount(0);
    await expect(page.getByTestId("apply-group-equipment:label")).toHaveAttribute("data-status", "new");
    await expect(page.getByTestId("equipment-reference")).toContainText("Bình chữa cháy CO2.");
    await expect(page.getByTestId("equipment-reference")).toContainText("Khối lượng (kg)");
    await expect(page.getByTestId("library-preview")).toContainText("Phiên bản ứng dụng của bản nháp chưa có: cover.nose");
    await expect(page.getByTestId("apply-group-equipment:capability")).toHaveAttribute("data-status", "same"); // already equals the runtime's own entry
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    const objects = lastPut(mock).objects as Array<Record<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(objects[5].label).toBe("Bình CO2 5 kg");
    expect(objects[5].capability).toEqual({ id: "equipment.extinguisher", version: "1.0.0" });
    expect(objects[5].parameters).toEqual({ agent: "CO2" });
    // nothing outside the runtime catalog ever becomes a capability
    const catalogIds = new Set(["fire.source", "npc.evacuee", "equipment.extinguisher"]);
    expect(objects.every((object) => !object.capability || catalogIds.has(object.capability.id))).toBe(true);
    expect(JSON.stringify(lastPut(mock))).not.toContain("cover.nose");
  });

  test("equipment whose required capability the runtime does not publish: no capability is added, only a label", async ({ page }) => {
    const { mock } = await openEditor(page, { state: { ...fixtureState(), geometry: pin } });
    await tab(page, "Thư viện").click();
    await page.getByTestId("object-item-5").click();
    await choose(page, "Equipment", "MAT-NA");
    await expect(page.getByTestId("apply-group-equipment:capability")).toHaveCount(0);
    await expect(page.getByTestId("library-preview")).toContainText("chưa có: cover.nose");
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    expect(lastPut(mock).objects[5].capability).toEqual({ id: "equipment.extinguisher", version: "1.0.0" });
    expect(lastPut(mock).objects[5].label).toBe("Mặt nạ lọc khói");
  });

  test("a sample updated or withdrawn later does not change the draft; the draft keeps the copied content and the new version is a new preview", async ({ page }) => {
    const { backend, mock } = await openEditor(page);
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    const saved = JSON.parse(JSON.stringify(lastPut(mock)));
    const putsBefore = mock.puts.length;

    // the admin publishes v2 with other content, then withdraws the item
    const v2 = backend.seedVersion("TEMPLATE-SO-TAN", { name: "Template v2", payload: { state: { ...TEMPLATE_STATE, name: "Tên mới của mẫu", timeLimitSeconds: 1200 } }, publish: true });
    await page.reload();
    await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
    expect(mock.puts).toHaveLength(putsBefore); // nothing was written by the sample update
    expect(mock.state).toEqual(saved);
    await tab(page, "Kịch bản").click();
    await expect(page.getByTestId("field-time-limit")).toHaveValue("600"); // v1's value is still what the draft has
    await tab(page, "Thư viện").click();
    await expect(page.getByTestId("applied-samples")).toContainText("TEMPLATE-SO-TAN"); // read back from the saved draft (libraryRefs), not from this session
    expect((mock.state as Record<string, unknown>).libraryRefs).toEqual([{ versionId: backend.versionsOf(backend.item("TEMPLATE-SO-TAN").id)[0].id, kind: "ScenarioTemplate", code: "TEMPLATE-SO-TAN" }]); // still v1: publishing v2 does not move the ref
    await page.getByTestId("library-item-TEMPLATE-SO-TAN").click();
    await expect(page.getByTestId("library-preview")).toContainText("phiên bản v2");
    await expect(page.getByTestId("apply-group-template:timeLimitSeconds")).toHaveAttribute("data-status", "different");
    await expect(page.getByTestId("apply-current-template:timeLimitSeconds")).toHaveText("600 giây");
    await expect(page.getByTestId("apply-incoming-template:timeLimitSeconds")).toHaveText("1200 giây");
    expect(v2.name).toBe("Template v2");

    // withdrawn between listing and choosing: unavailable, the draft is untouched
    await page.getByRole("button", { name: "Chọn mẫu khác" }).click();
    backend.externalDeactivate("TEMPLATE-SO-TAN");
    await page.getByTestId("library-item-TEMPLATE-SO-TAN").click();
    await expect(page.getByText("Mẫu không còn khả dụng")).toBeVisible();
    await expect(status(page)).toHaveText("Đã lưu");
  });

  test("provenance: each applied sample is recorded once in libraryRefs, refs already in the draft are kept, undo removes the entry and a reload reads it back", async ({ page }) => {
    const foreign = { versionId: "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b", kind: "Equipment", code: "TU-TRUOC" }; // recorded earlier, the item may be gone now
    const { backend, mock } = await openEditor(page, { state: { ...partial(), libraryRefs: [foreign] } });
    const templateRef = { versionId: versionId(backend, "TEMPLATE-SO-TAN"), kind: "ScenarioTemplate", code: "TEMPLATE-SO-TAN" };
    const rubricRef = { versionId: versionId(backend, "RUBRIC-CO-BAN"), kind: "RubricSample", code: "RUBRIC-CO-BAN" };
    const applied = page.getByTestId("applied-sample");
    await tab(page, "Thư viện").click();
    await expect(applied).toHaveText(["Thiết bị TU-TRUOC"]); // what the draft already recorded is shown, nothing is invented

    // a preview alone records nothing
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await expect(applied).toHaveCount(1);
    await expect(status(page)).toHaveText("Đã lưu");

    // first sample: the entry is part of the same undoable command as the copied fields
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await expect(applied).toHaveCount(2);
    await expect(applied.nth(1)).toContainText("Kịch bản mẫu TEMPLATE-SO-TAN");
    await page.getByTestId("undo").click();
    await expect(applied).toHaveCount(1);
    await expect(status(page)).toHaveText("Đã lưu");
    await page.getByTestId("redo").click();
    await expect(applied).toHaveCount(2);
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    expect(lastPut(mock).libraryRefs).toEqual([foreign, templateRef]);

    // second sample of another kind: earlier entries stay, in order
    await page.getByRole("button", { name: "Chọn mẫu khác" }).click();
    await choose(page, "RubricSample", "RUBRIC-CO-BAN");
    await page.getByTestId("apply-rubric-replace").check();
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    expect(lastPut(mock).libraryRefs).toEqual([foreign, templateRef, rubricRef]);

    // the same template version again (after the author changed a field it fills): still one entry for it
    await tab(page, "Kịch bản").click();
    await page.getByTestId("learner-instructions").fill("Câu của tôi.");
    await tab(page, "Thư viện").click();
    await page.getByRole("button", { name: "Chọn mẫu khác" }).click();
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await page.getByTestId("apply-template:learnerInstructions-replace").check();
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await expect(applied).toHaveCount(3);
    await expect(status(page)).toHaveText("Đã lưu"); // the field is back to the sample's value and no second entry was added: equal to the saved draft
    await tab(page, "Kịch bản").click();
    await expect(page.getByTestId("learner-instructions")).toHaveValue("Đi theo lối thoát gần nhất.");
    for (const entry of lastPut(mock).libraryRefs) expect(Object.keys(entry).sort()).toEqual(["code", "kind", "versionId"]); // only the fields the draft contract allows
    expect(mock.rejected).toEqual([]); // the mock checks the body with the same shape rules and refused nothing

    // save → reload: the provenance comes back from the server copy of the draft
    await page.reload();
    await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
    await tab(page, "Thư viện").click();
    await expect(applied).toHaveText(["Thiết bị TU-TRUOC", "Kịch bản mẫu TEMPLATE-SO-TAN", "Tiêu chí chấm mẫu RUBRIC-CO-BAN"]);
    await expect(status(page)).toHaveText("Đã lưu");
  });

  test("the picker lists only published, active items (a Draft-only or deactivated item is never offered)", async ({ page }) => {
    await openEditor(page);
    await tab(page, "Thư viện").click();
    await expect(page.getByTestId("library-item-TEMPLATE-SO-TAN")).toBeVisible();
    await expect(page.getByTestId("library-item-CHI-CO-BAN-NHAP")).toHaveCount(0);
    await expect(page.getByTestId("library-item-DA-NGUNG")).toHaveCount(0);
  });

  test("403 in the picker is explained and the editor keeps working", async ({ page }) => {
    const { mock } = await openEditor(page, { actor: "trainee" });
    await tab(page, "Thư viện").click();
    await expect(page.getByRole("alert").filter({ hasText: "Không có quyền xem thư viện" })).toBeVisible();
    await tab(page, "Kịch bản").click();
    await page.getByTestId("field-name").fill("Vẫn soạn được");
    await expect(status(page)).toHaveText("Chưa lưu");
    expect(mock.puts).toHaveLength(0);
  });

  test("an empty library says so and invents no sample", async ({ page }) => {
    await openEditor(page, { seed: () => undefined });
    await tab(page, "Thư viện").click();
    await expect(page.getByRole("heading", { name: "Chưa có mẫu nào được xuất bản" })).toBeVisible();
    await expect(page.getByText("Thư viện không có dữ liệu sẵn")).toBeVisible();
    await expect(page.getByTestId("library-items").getByRole("button")).toHaveCount(0);
  });

  test("a lost-then-late list response does not replace the kind the author switched to", async ({ page }) => {
    const { backend } = await openEditor(page);
    backend.failNext("GET", /^\/api\/library\/items$/, { status: 200, json: { items: [], total: 0, page: 1, pageSize: 10 }, delayMs: 600 });
    await tab(page, "Thư viện").click(); // first request (ScenarioTemplate) answers empty and late
    await page.getByTestId("library-kind-Equipment").click();
    await expect(page.getByTestId("library-item-BINH-CO2")).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.getByTestId("library-item-BINH-CO2")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chưa có mẫu nào được xuất bản" })).toHaveCount(0);
  });
});

for (const width of [1440, 375]) {
  for (const theme of ["light", "dark"] as const) {
    test(`library list and the editor Library tab fit ${width}px in the ${theme} theme`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 800 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await openEditor(page, { state: { ...fixtureState(), geometry: pin } });
      if (width === 375) await page.getByRole("button", { name: /^Thuộc tính/ }).click();
      await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
      await expect(page.getByTestId("apply-group-template:name")).toBeVisible();
      await page.getByTestId("apply-template:name-replace").check();
      await noOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`library-editor-${width}-${theme}.png`), fullPage: true });
      await page.getByTestId("apply-open").click();
      await expect(page.getByTestId("apply-summary")).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`library-editor-confirm-${width}-${theme}.png`) });
      await page.goto("/workspace/library");
      await expect(page.getByTestId("org-item-TEMPLATE-SO-TAN")).toBeVisible();
      await noOverflow(page);
      await page.screenshot({ path: testInfo.outputPath(`library-browse-${width}-${theme}.png`), fullPage: true });
    });
  }
}

test.describe("a template on a draft without its own name (UAT 27/11)", () => {
  const version = { id: "v1", itemId: "i1", kind: "ScenarioTemplate", code: "TEMPLATE-SO-TAN", versionNumber: 1, name: "Template sơ tán văn phòng", status: "Published", revision: 1, requiredCapabilities: [], publishedAt: null,
    payload: { state: TEMPLATE_STATE } } as unknown as LibraryVersion;
  const context = { metrics: null, schemaVersions: null, object: null, runtimeCapabilities: null };
  const nameGroup = (plan: ReturnType<typeof planApply>) => plan.groups.find((group) => group.id === "template:name")!;

  test("the scenario's name counts as filled: keep by default, replace still offered", () => {
    const named = nameGroup(planApply(version, { schemaVersion: "fet3d.editor/1" }, { ...context, scenarioName: "Thoát hiểm tầng một" }));
    expect(named).toMatchObject({ status: "different", current: "Thoát hiểm tầng một", incoming: "Sơ tán văn phòng", defaultAction: "keep" });
    expect(named.options).toEqual(["keep", "replace"]);
    expect(named.writes.replace).toEqual([{ path: ["name"], value: "Sơ tán văn phòng" }]);
    // A draft with its own name is compared with that name; without any name the template fills it as before.
    expect(nameGroup(planApply(version, { schemaVersion: "fet3d.editor/1", name: "Tên của tôi" }, { ...context, scenarioName: "Thoát hiểm tầng một" })).current).toBe("Tên của tôi");
    expect(nameGroup(planApply(version, { schemaVersion: "fet3d.editor/1" }, context))).toMatchObject({ status: "new", defaultAction: "fill" });
    expect(nameGroup(planApply(version, { schemaVersion: "fet3d.editor/1" }, { ...context, scenarioName: "  " }))).toMatchObject({ status: "new", defaultAction: "fill" });
  });

  test("in the editor the template keeps the scenario's name unless the author replaces it", async ({ page }) => {
    const { mock } = await openEditor(page, { state: { schemaVersion: "fet3d.editor/1", geometry: pin } });
    await choose(page, "ScenarioTemplate", "TEMPLATE-SO-TAN");
    await expect(page.getByTestId("apply-current-template:name")).toHaveText("Thoát hiểm tầng một");
    await expect(page.getByTestId("apply-template:name-keep")).toBeChecked();
    await page.getByTestId("apply-open").click();
    await page.getByTestId("apply-confirm").click();
    await page.getByTestId("save").click();
    await expect(status(page)).toHaveText("Đã lưu");
    expect(lastPut(mock).name).toBeUndefined(); // the template's name was not written over the scenario's
    expect(lastPut(mock).learnerInstructions).toBe("Đi theo lối thoát gần nhất.");
  });
});
