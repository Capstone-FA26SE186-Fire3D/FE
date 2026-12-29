import { expect, test, type Page } from "@playwright/test";
import { RUBRIC_CATALOG } from "../fixtures/scenario-editor/v1-fixtures";
import { installLibraryBackend, LibraryBackend, signIn, type Actor } from "./library-mock";

/*
 * PlatformAdmin Organization Library (Admin v2: DataTable + item popup) against a STATEFUL MOCK of the real contract
 * (library-mock.ts). Mock evidence only: it shows the UI sends the right routes, headers (If-Match, Idempotency-Key) and
 * payloads and handles the documented responses. It proves nothing about the deployed API.
 */

async function setup(page: Page, seed: (backend: LibraryBackend) => void = () => undefined, who: Actor = "admin") {
  const backend = new LibraryBackend();
  seed(backend);
  await signIn(page, backend, who);
  await installLibraryBackend(page, backend);
  return backend;
}

const RUBRIC = { schema_version: "1", pass_threshold: 0.7, criteria: [{ id: "reached-exit", metric: "reached_exit", mandatory: true, weight: 1, threshold: 1, operator: "eq" }] };
// A criterion added in the form gets its id from the system ("tieu-chi-1"), not typed by hand.
const FORM_RUBRIC = { ...RUBRIC, criteria: [{ ...RUBRIC.criteria[0], id: "tieu-chi-1" }] };
const TEMPLATE_STATE = { schemaVersion: "fet3d.editor/1", name: "Sơ tán văn phòng", timeLimitSeconds: 600, learningObjectives: ["Rời khỏi tòa nhà an toàn"], learnerInstructions: "Đi theo lối thoát gần nhất.", modePolicy: { allowedModes: ["Learn"] }, rubric: RUBRIC };

const seedRubricDraft = (backend: LibraryBackend) => {
  backend.seedItem("RubricSample", "RUBRIC-CO-BAN");
  return backend.seedVersion("RUBRIC-CO-BAN", { name: "Rubric cơ bản", payload: { rubric: RUBRIC } });
};

const table = (page: Page) => page.getByTestId("library-items-table");
const itemDialog = (page: Page) => page.getByTestId("library-item-dialog");
/** The item code is printed once per row (as the title, or under the published name), in the table and in the card layout. */
const rowOf = (page: Page, code: string) => table(page).getByText(code, { exact: true });
/** Back from the version editor to the item summary inside the same popup. */
const backToItem = (page: Page) => itemDialog(page).getByRole("button", { name: "Về mục" }).click();
/** A confirmation stacked over the popup, picked by its question. */
const confirmDialog = (page: Page, question: string) => page.getByRole("dialog").filter({ hasText: question });

/** Opens the item through the list (a direct goto can be filled before hydration, which then resets the inputs). */
async function openItem(page: Page, code: string) {
  await page.goto("/admin/library?state=all");
  await rowOf(page, code).click();
  await expect(page).toHaveURL(/item=[0-9a-f-]{36}/);
  await expect(itemDialog(page)).toContainText(code);
}

const uuidFrom = (url: string, key: string) => new URL(url).searchParams.get(key) ?? "";
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).then((value) => expect(value).toBeLessThanOrEqual(0));

test.describe("production Library admin", () => {
  test("is no longer a pending module: empty library says what to configure, seeds nothing and calls only the real routes", async ({ page }) => {
    const backend = await setup(page);
    await page.goto("/admin/library");
    await expect(page.getByRole("heading", { level: 1, name: "Thư viện tổ chức" })).toBeVisible();
    await expect(page.getByTestId("pending-module")).toHaveCount(0);
    await expect(page.getByTestId("prototype-banner")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Thư viện chưa có mục nào" })).toBeVisible();
    await expect(page.getByText("Thư viện không có dữ liệu sẵn")).toBeVisible();
    await expect(table(page).getByRole("row")).toHaveCount(0); // the empty state replaces the table
    await expect(page.getByRole("navigation", { name: "Quản trị hệ thống" }).getByRole("link", { name: /Thư viện mẫu/ })).not.toContainText("Chờ BE");
    expect(backend.callsTo("GET", /^\/api\/admin\/library\/items$/).length).toBeGreaterThan(0);
    expect(backend.calls.every((call) => /^\/api\/(admin\/library|auth)/.test(call.path))).toBe(true);
    expect(backend.items).toHaveLength(0);
  });

  test("organization users and guests cannot use it", async ({ page }) => {
    const backend = await setup(page, () => undefined, "org");
    await page.goto("/admin/library");
    await expect(page.getByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Thêm mục" })).toHaveCount(0);
    expect(backend.calls.filter((call) => call.path.startsWith("/api/admin/library"))).toEqual([]);
  });

  test("a guest is sent to sign in", async ({ page }) => {
    await setup(page, () => undefined, "guest");
    await page.goto("/admin/library");
    await expect(page.getByRole("link", { name: "Đăng nhập" })).toBeVisible();
    await expect(itemDialog(page)).toHaveCount(0);
  });

  test("API 403 on the list is shown with its cause and a retry", async ({ page }) => {
    const backend = await setup(page);
    backend.failNext("GET", /^\/api\/admin\/library\/items$/, { status: 403, json: { status: 403, code: "FORBIDDEN", title: "Forbidden" }, headers: { "content-type": "application/problem+json" } });
    await page.goto("/admin/library");
    const alert = page.getByRole("alert").filter({ hasText: "Không tải được danh sách thư viện" });
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("Tài khoản này không được dùng chức năng thư viện này");
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByRole("heading", { name: "Thư viện chưa có mục nào" })).toBeVisible();
  });
});

test.describe("list: filters and paging live in the URL", () => {
  test("kind sub-tab, state chip and pages survive a reload", async ({ page }) => {
    const backend = await setup(page, (b) => {
      for (let n = 1; n <= 23; n += 1) { b.seedItem("Equipment", `EQ-${String(n).padStart(2, "0")}`, { isActive: n % 5 !== 0 }); }
      b.seedItem("RubricSample", "RB-ONE");
      b.seedItem("ScenarioTemplate", "TP-ONE");
      b.seedVersion("RB-ONE", { name: "Rubric một", payload: { rubric: RUBRIC }, publish: true });
    });
    await page.goto("/admin/library");
    await expect(rowOf(page, "EQ-01")).toBeVisible();
    await expect(page.getByTestId("chip-Equipment")).toContainText("23"); // totals per kind
    await page.getByTestId("chip-Equipment").click();
    await expect(page).toHaveURL(/kind=Equipment/);
    await expect(rowOf(page, "RB-ONE")).toHaveCount(0);
    expect(backend.callsTo("GET", /items$/).some((call) => call.search.includes("kind=Equipment"))).toBe(true);
    await page.getByRole("button", { name: "Trang sau" }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(rowOf(page, "EQ-21")).toBeVisible();
    await expect(rowOf(page, "EQ-01")).toHaveCount(0);
    await page.reload();
    await expect(rowOf(page, "EQ-21")).toBeVisible();
    await expect(page.getByTestId("chip-Equipment")).toHaveAttribute("data-state", "active");

    // The state chip is a server filter (isActive): it reaches items on every page and starts again at page 1.
    await page.getByRole("button", { name: /^Trạng thái:/ }).click();
    await expect(page.getByRole("option")).toHaveText(["tất cả", "Đang dùng", "Ngừng dùng"]); // only what the server can filter by
    await page.getByRole("option", { name: "Ngừng dùng", exact: true }).click();
    await expect(page).toHaveURL(/state=inactive/);
    await expect(page).not.toHaveURL(/page=/);
    for (const code of ["EQ-05", "EQ-10", "EQ-15", "EQ-20"]) await expect(rowOf(page, code)).toBeVisible(); // from page 1 AND page 2 of the unfiltered list
    await expect(rowOf(page, "EQ-21")).toHaveCount(0);
    await expect(page.getByText("Bộ lọc trạng thái chỉ áp dụng cho")).toHaveCount(0);
    const inactive = backend.callsTo("GET", /^\/api\/admin\/library\/items$/).filter((call) => call.search.includes("isActive=false"));
    expect(inactive.length).toBeGreaterThan(0);
    expect(inactive.every((call) => call.search.includes("kind=Equipment") && call.search.includes("page=1"))).toBe(true);

    await page.getByRole("button", { name: /^Trạng thái:/ }).click();
    await page.getByRole("option", { name: "Đang dùng", exact: true }).click();
    await expect(page).toHaveURL(/state=active/);
    await expect(rowOf(page, "EQ-01")).toBeVisible();
    await expect(rowOf(page, "EQ-23")).toBeVisible(); // 19 active items fit one page
    await expect(rowOf(page, "EQ-05")).toHaveCount(0);
    expect(backend.callsTo("GET", /^\/api\/admin\/library\/items$/).some((call) => call.search.includes("isActive=true"))).toBe(true);
    await page.reload();
    await expect(rowOf(page, "EQ-23")).toBeVisible();
    await expect(rowOf(page, "EQ-05")).toHaveCount(0);

    // without the chip the request carries no isActive at all
    await page.getByRole("button", { name: /^Trạng thái:/ }).click();
    await page.getByRole("option", { name: "tất cả", exact: true }).click();
    await expect(page).not.toHaveURL(/state=/);
    await expect(rowOf(page, "EQ-05")).toBeVisible();
    const last = backend.callsTo("GET", /^\/api\/admin\/library\/items$/).filter((call) => call.search.includes("pageSize=20")).at(-1)!;
    expect(last.search).not.toContain("isActive");
  });
});

test.describe("rubric sample lifecycle", () => {
  test("create item (Idempotency-Key) -> Draft version -> reload -> 412 keeps my content -> publish -> immutable -> new version", async ({ page }) => {
    const backend = await setup(page);
    await page.goto("/admin/library");
    await page.getByTestId("add-item").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("new-item-kind").selectOption("RubricSample");
    await dialog.getByTestId("new-item-code").fill("rubric-co-ban");
    await expect(dialog.getByText("Sẽ lưu là: RUBRIC-CO-BAN")).toBeVisible();
    await dialog.getByTestId("create-item").click();
    await expect(itemDialog(page)).toContainText("RUBRIC-CO-BAN");
    const created = backend.callsTo("POST", /items$/);
    expect(created).toHaveLength(1);
    expect(created[0].body).toEqual({ kind: "RubricSample", code: "RUBRIC-CO-BAN" });
    expect(created[0].headers["idempotency-key"]).toBeTruthy();
    await expect(page.getByText("Mục chỉ hiện cho tổ chức khi có ít nhất một phiên bản đã xuất bản")).toBeVisible();

    // new Draft (same popup, back button): every field starts blank, nothing is pre-filled except the server's own catalog default schema_version
    await page.getByTestId("new-version").click();
    await expect(page).toHaveURL(/version=new/);
    await expect(page.getByTestId("version-editor")).toBeVisible();
    await expect(page.getByTestId("version-name")).toHaveValue("");
    await page.getByTestId("version-name").fill("Rubric cơ bản");
    await page.getByTestId("add-rubric").click();
    await expect(page.getByTestId("rubric-schema")).toHaveCount(0); // the supported kind is preset, so the field stays hidden
    await expect(page.getByTestId("rubric-threshold")).toHaveValue("");
    await page.getByTestId("rubric-threshold").fill("0.7");
    await page.getByTestId("add-criterion").click();
    await expect(page.getByTestId("criterion-0-id")).toHaveCount(0);
    await page.getByTestId("criterion-0-metric").selectOption("reached_exit");
    await expect(page.getByTestId("criterion-0")).toContainText("Bằng 1 khi học viên ra tới lối thoát");
    await expect(page.getByTestId("criterion-0")).not.toContainText("when the trainee reached");
    await expect(page.getByTestId("criterion-0-operator").locator("option[value=eq]")).toHaveText("= (đúng bằng giá trị)");
    await page.getByTestId("criterion-0-operator").selectOption("eq");
    await page.getByTestId("criterion-0-threshold").fill("1");
    await page.getByTestId("criterion-0-weight").fill("1");
    await page.getByTestId("criterion-0").getByRole("checkbox", { name: "Tiêu chí bắt buộc", exact: true }).check();
    await page.getByTestId("save-version").click();
    await expect(page).toHaveURL(/version=[0-9a-f-]{36}/);
    const draft = backend.versions[0];
    expect(draft.status).toBe("Draft");
    expect(draft.payload).toEqual({ rubric: FORM_RUBRIC });
    const versionCalls = backend.callsTo("POST", /\/versions$/);
    expect(versionCalls).toHaveLength(1);
    expect(versionCalls[0].headers["idempotency-key"]).toBeTruthy();
    expect(versionCalls[0].body).toEqual({ name: "Rubric cơ bản", payload: { rubric: FORM_RUBRIC }, requiredCapabilities: [] });
    await backToItem(page);
    await expect(page).not.toHaveURL(/version=/);
    await expect(page.getByTestId("version-row-1")).toContainText("Bản nháp");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page).toHaveURL(/version=[0-9a-f-]{36}/);

    // reload recovers from the server
    await page.reload();
    await expect(page.getByTestId("version-name")).toHaveValue("Rubric cơ bản");
    await expect(page.getByTestId("rubric-threshold")).toHaveValue("0.7");
    await expect(page.getByTestId("criterion-0-metric")).toHaveValue("reached_exit");

    // someone else edits the Draft: my save is refused with 412 and my text stays
    backend.externalEdit(draft.id, { name: "Tên từ quản trị viên khác" });
    await page.getByTestId("version-name").fill("Tên của tôi");
    await page.getByTestId("save-version").click();
    await expect(page.getByText("Đã có thay đổi ở nơi khác")).toBeVisible();
    await expect(page.getByText("Khác biệt so với máy chủ: tên phiên bản")).toBeVisible();
    await expect(page.getByTestId("version-name")).toHaveValue("Tên của tôi");
    expect(backend.versions[0].name).toBe("Tên từ quản trị viên khác");
    const puts = backend.callsTo("PUT", /\/versions\//);
    expect(puts[0].headers["if-match"]).toBe('"1"');
    await page.getByTestId("keep-mine").click();
    await page.getByTestId("save-version").click();
    await expect(page.getByText("Đã lưu bản nháp")).toBeVisible();
    expect(backend.versions[0].name).toBe("Tên của tôi");
    expect(backend.callsTo("PUT", /\/versions\//)[1].headers["if-match"]).toBe('"2"');

    // publish: If-Match + Idempotency-Key
    await page.getByTestId("publish-version").click();
    await page.getByTestId("confirm-publish").click();
    await expect(page.getByText("Đã xuất bản phiên bản")).toBeVisible();
    // the dialog header follows the publish at once (no reload)
    await expect(page.getByTestId("version-status-badge")).toHaveText("Đã xuất bản");
    const publishCalls = backend.callsTo("POST", /\/publish$/);
    expect(publishCalls).toHaveLength(1);
    expect(publishCalls[0].headers["if-match"]).toBe('"3"');
    expect(publishCalls[0].headers["idempotency-key"]).toBeTruthy();
    expect(backend.versions[0].status).toBe("Published");
    const publishedHash = backend.versions[0].payloadHash;

    // a Published version is immutable: read-only view, no save, only "new version from this one"
    await expect(page.getByTestId("save-version")).toHaveCount(0);
    await expect(page.getByTestId("version-name")).toHaveCount(0);
    await expect(page.getByTestId("rubric-view")).toContainText("tieu-chi-1");
    await expect(page.getByText("Phiên bản đã xuất bản không sửa được")).toBeVisible();
    await backToItem(page);
    await expect(page.getByText("Bản tổ chức đang thấy")).toBeVisible();
    await expect(itemDialog(page)).toContainText("v1 · Tên của tôi");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();

    await page.getByTestId("new-from-published").click();
    await expect(page).toHaveURL(/version=new/);
    await expect(page.getByTestId("version-name")).toHaveValue("Tên của tôi");
    await expect(page.getByTestId("rubric-threshold")).toHaveValue("0.7");
    await page.getByTestId("version-name").fill("Rubric cơ bản (bản 2)");
    await page.getByTestId("rubric-threshold").fill("0.8");
    await page.getByTestId("save-version").click();
    await expect(page).toHaveURL(/version=[0-9a-f-]{36}/);
    await page.getByTestId("publish-version").click();
    await page.getByTestId("confirm-publish").click();
    // The v1 toast may still be on screen: look for the v2 one.
    await expect(page.getByRole("status").filter({ hasText: "v2 · từ giờ không sửa được nữa" })).toBeVisible();
    await backToItem(page);
    await expect(page.getByTestId("version-row-2")).toContainText("Đã xuất bản");
    await expect(itemDialog(page)).toContainText("v2 · Rubric cơ bản (bản 2)");

    // v1 never changed
    expect(backend.versions).toHaveLength(2);
    expect(backend.versions[0]).toMatchObject({ name: "Tên của tôi", status: "Published", payloadHash: publishedHash });
    expect((backend.versions[0].payload as { rubric: { pass_threshold: number } }).rubric.pass_threshold).toBe(0.7);
    expect(backend.callsTo("PUT", /\/versions\//).every((call) => call.path.endsWith(backend.versions[0].id))).toBe(true);
  });

  test("a version published elsewhere while I edit: 412 explains it and I can fork my content into a NEW version", async ({ page }) => {
    const backend = await setup(page, (b) => { seedRubricDraft(b); });
    await openItem(page, "RUBRIC-CO-BAN");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page.getByTestId("version-name")).toHaveValue("Rubric cơ bản");
    backend.externalPublish(backend.versions[0].id);
    await page.getByTestId("version-name").fill("Bản của tôi");
    await page.getByTestId("save-version").click();
    await expect(page.getByText("Bản nháp này đã được xuất bản ở nơi khác")).toBeVisible();
    await expect(page.getByTestId("version-name")).toHaveValue("Bản của tôi");
    await page.getByTestId("fork-mine").click();
    await expect(page).toHaveURL(/version=new/);
    await expect(page.getByTestId("version-name")).toHaveValue("Bản của tôi");
    await page.getByTestId("save-version").click();
    await expect(page).toHaveURL(/version=[0-9a-f-]{36}/);
    await backToItem(page);
    await expect(page.getByTestId("version-row-2")).toContainText("Bản nháp");
    expect(backend.versions[0].name).toBe("Rubric cơ bản"); // the published v1 is untouched
    expect(backend.versions[1].name).toBe("Bản của tôi");
  });

  test("retry keeps the Idempotency-Key: a failed create is not applied twice and a lost publish response replays", async ({ page }) => {
    const backend = await setup(page);
    backend.failNext("POST", /^\/api\/admin\/library\/items$/, { status: 503, json: { status: 503, title: "Busy" }, headers: { "content-type": "application/problem+json", "Retry-After": "1" } });
    await page.goto("/admin/library");
    await page.getByTestId("add-item").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("new-item-kind").selectOption("Equipment");
    await dialog.getByTestId("new-item-code").fill("smoke-hood");
    await dialog.getByTestId("create-item").click();
    await expect(dialog.getByText("Máy chủ đang bận")).toBeVisible();
    await expect(dialog.getByTestId("create-item")).toHaveText("Thử lại");
    await dialog.getByTestId("create-item").click();
    await expect(itemDialog(page)).toContainText("SMOKE-HOOD");
    const creates = backend.callsTo("POST", /items$/);
    expect(creates).toHaveLength(2);
    expect(creates[1].headers["idempotency-key"]).toBe(creates[0].headers["idempotency-key"]);
    expect(backend.items).toHaveLength(1);

    // publish whose response is lost AFTER the server applied it: the retry carries the same key and If-Match and replays
    backend.seedVersion("SMOKE-HOOD", { name: "Mặt nạ lọc khói", payload: { description: "Mặt nạ lọc khói." } });
    await page.reload();
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page.getByTestId("version-name")).toHaveValue("Mặt nạ lọc khói");
    backend.failNext("POST", /\/publish$/, { status: 503, json: { status: 503, title: "Busy" }, headers: { "content-type": "application/problem+json" }, applyFirst: true });
    await page.getByTestId("publish-version").click();
    await page.getByTestId("confirm-publish").click();
    await expect(confirmDialog(page, "Xuất bản phiên bản này?").getByText("Máy chủ đang bận")).toBeVisible();
    await page.getByTestId("confirm-publish").click();
    await expect(page.getByText("Đã xuất bản phiên bản")).toBeVisible();
    const publishes = backend.callsTo("POST", /\/publish$/);
    expect(publishes).toHaveLength(2);
    expect(publishes[1].headers["idempotency-key"]).toBe(publishes[0].headers["idempotency-key"]);
    expect(publishes[1].headers["if-match"]).toBe(publishes[0].headers["if-match"]);
    expect(backend.versions[0].revision).toBe(2); // published once
  });

  test("422 RUBRIC_SCHEMA_VERSION_UNSUPPORTED is shown at $.payload.rubric.schema_version and my content stays", async ({ page }) => {
    const backend = await setup(page, (b) => { seedRubricDraft(b); });
    await openItem(page, "RUBRIC-CO-BAN");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page.getByTestId("rubric-schema")).toHaveCount(0); // the supported kind is preset, so the field stays hidden
    backend.failNext("PUT", /\/versions\//, { status: 422, json: { status: 422, code: "CONTENT_INVALID", title: "Content does not satisfy its schema.", issues: [{ code: "RUBRIC_SCHEMA_VERSION_UNSUPPORTED", path: "$.payload.rubric.schema_version", message: "Unsupported." }] }, headers: { "content-type": "application/problem+json" } });
    await page.getByTestId("version-name").fill("Tên đang sửa");
    await page.getByTestId("save-version").click();
    const field = page.getByTestId("group-rubric");
    await expect(field.getByRole("alert").filter({ hasText: "Phiên bản tiêu chí chấm điểm này không được hỗ trợ" })).toBeVisible();
    await expect(field.getByRole("alert")).toContainText("Chọn một phiên bản trong danh sách");
    await expect(page.getByTestId("version-name")).toHaveValue("Tên đang sửa");
    await expect(page.getByRole("alert").filter({ hasText: "Nội dung chưa đạt yêu cầu" }).getByText("Phiên bản tiêu chí:", { exact: false })).toBeVisible();
    expect(backend.versions[0].name).toBe("Rubric cơ bản");
  });

  test("a stored rubric with an unsupported schema_version is flagged against the catalog and can be corrected from the supported list", async ({ page }) => {
    await setup(page, (b) => {
      b.seedItem("RubricSample", "RUBRIC-CU");
      b.seedVersion("RUBRIC-CU", { name: "Rubric cũ", payload: { rubric: { ...RUBRIC, schema_version: "v1" } } });
    });
    await openItem(page, "RUBRIC-CU");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page.getByTestId("rubric-schema").locator("option:checked")).toHaveText('v1 (không được hỗ trợ)');
    await expect(page.getByTestId("group-rubric").getByRole("alert")).toContainText('Hệ thống chỉ hỗ trợ phiên bản tiêu chí: "1"');
    await page.getByTestId("rubric-schema").selectOption("1");
    await expect(page.getByTestId("group-rubric").getByRole("alert").filter({ hasText: "Hệ thống chỉ hỗ trợ phiên bản tiêu chí" })).toHaveCount(0);
  });

  test("a client-side problem the server would refuse holds the save back and says why (no round trip)", async ({ page }) => {
    const backend = await setup(page, (b) => { b.seedItem("RubricSample", "RUBRIC-TRONG"); });
    await openItem(page, "RUBRIC-TRONG");
    await page.getByTestId("new-version").click();
    await page.getByTestId("save-version").click();
    await expect(page.getByRole("alert").filter({ hasText: /Còn \d+ điểm cần sửa trước khi lưu/ })).toBeVisible();
    await expect(page.getByTestId("version-name")).toHaveAttribute("aria-invalid", "true");
    expect(backend.callsTo("POST", /\/versions$/)).toHaveLength(0);
  });

  test("rubric catalog empty -> configuration guidance (no metric is invented); catalog unavailable -> retry", async ({ page }) => {
    const backend = await setup(page, (b) => { b.seedItem("RubricSample", "RUBRIC-TRONG"); b.rubricCatalog = { ...RUBRIC_CATALOG, metrics: [] }; });
    await openItem(page, "RUBRIC-TRONG");
    await page.getByTestId("new-version").click();
    await expect(page.getByTestId("rubric-catalog-empty")).toContainText("Quản trị FET3D cần bổ sung danh sách chỉ số chấm điểm");
    await page.getByTestId("add-rubric").click();
    await page.getByTestId("add-criterion").click();
    await expect(page.getByTestId("criterion-0-metric").locator("option")).toHaveCount(1); // only "Chọn…"

    backend.rubricCatalog = null;
    await page.getByTestId("version-editor").getByRole("button", { name: "Đóng" }).first().click();
    await expect(page).not.toHaveURL(/version=/);
    await page.getByTestId("new-version").click();
    await expect(page.getByRole("alert").filter({ hasText: "Không tải được danh sách chỉ số chấm điểm" })).toBeVisible();
    backend.rubricCatalog = RUBRIC_CATALOG;
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByTestId("add-rubric")).toBeVisible();
  });
});

test.describe("equipment and template payloads", () => {
  test("equipment: description and properties only, says it adds no runtime capability, and never reads the runtime catalog", async ({ page }) => {
    const backend = await setup(page, (b) => { b.seedItem("Equipment", "MAT-NA-LOC-KHOI"); });
    await openItem(page, "MAT-NA-LOC-KHOI");
    // The row menu also starts a version (`?version=new`).
    await page.getByTestId("new-version").click();
    await expect(page.getByTestId("no-capability-notice")).toContainText("không thêm tính năng cho ứng dụng");
    await page.getByTestId("version-name").fill("Mặt nạ lọc khói");
    await page.getByTestId("save-version").click();
    await expect(page.getByTestId("group-version").getByText("Nhập mô tả để tổ chức biết thiết bị này là gì.")).toBeVisible();
    expect(backend.callsTo("POST", /\/versions$/)).toHaveLength(0);
    await page.getByTestId("version-description").fill("Mặt nạ lọc khói dùng một lần.");
    await page.getByTestId("add-property").click();
    await page.getByTestId("property-0-key").fill("Khối lượng (g)");
    await page.getByTestId("property-0").getByLabel("Kiểu giá trị").selectOption("number");
    await page.getByTestId("property-0-value").fill("120");
    await page.getByTestId("capabilities").getByRole("button", { name: "Thêm yêu cầu" }).click();
    await page.getByRole("textbox", { name: "Yêu cầu 1", exact: true }).fill("cover.nose");
    await page.getByTestId("save-version").click();
    await expect(page).toHaveURL(/version=[0-9a-f-]{36}/);
    expect(backend.callsTo("POST", /\/versions$/)[0].body).toEqual({ name: "Mặt nạ lọc khói", payload: { description: "Mặt nạ lọc khói dùng một lần.", properties: { "Khối lượng (g)": 120 } }, requiredCapabilities: ["cover.nose"] });
    expect(backend.calls.some((call) => /scenario-interactions|runtime/.test(call.path))).toBe(false);
    await page.getByTestId("publish-version").click();
    await page.getByTestId("confirm-publish").click();
    await expect(page.getByTestId("version-preview")).toContainText("Không thêm tính năng cho ứng dụng");
    await expect(page.getByTestId("version-preview")).toContainText("cover.nose");
    await backToItem(page);
    await expect(page.getByTestId("version-row-1")).toContainText("Đã xuất bản");
  });

  test("template: only non-spatial fields are offered and sent; positions, objects, geometry and runtime that the API stored are kept untouched", async ({ page }) => {
    const spatial = { geometry: { artifactId: "00000000-0000-0000-0000-000000000000", sha256Hash: "a".repeat(64) }, runtimeVersion: "1.4.0", objects: [{ id: "spawn-1", kind: "Spawn", placement: { floorId: "L1", position: { x: 1, y: 0, z: 1 }, rotation: { x: 0, y: 0, z: 0, w: 1 } } }] };
    const backend = await setup(page, (b) => {
      b.seedItem("ScenarioTemplate", "TEMPLATE-SO-TAN");
      b.seedVersion("TEMPLATE-SO-TAN", { name: "Template sơ tán", payload: { state: { ...TEMPLATE_STATE, ...spatial } } });
    });
    await openItem(page, "TEMPLATE-SO-TAN");
    await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
    await expect(page.getByTestId("tpl-name")).toHaveValue("Sơ tán văn phòng");
    await expect(page.getByText("Phiên bản này còn mang phần không chỉnh sửa được ở đây")).toBeVisible();
    await expect(page.getByText("Kịch bản mẫu chỉ mang phần nội dung, không có vị trí")).toBeVisible();
    // no position / floor / object / geometry / runtime controls in this form
    await expect(page.getByTestId("scenario-form-v1")).toHaveCount(0);
    // Scoped to the version dialog: the admin sidebar has a "Phiên bản runtime" nav link, which is not a form control.
    const versionDialog = page.getByRole("dialog");
    for (const label of ["Phiên bản runtime", "Biến thể đám cháy", "Tầng", "Tọa độ"]) await expect(versionDialog.getByLabel(label)).toHaveCount(0);

    await page.getByTestId("tpl-name").fill("Sơ tán văn phòng (sửa)");
    await page.getByTestId("tpl-time-limit").fill("900");
    await page.getByTestId("tpl-mode-Assessment").check();
    await page.getByTestId("save-version").click();
    await expect(page.getByText("Đã lưu bản nháp")).toBeVisible();
    const sent = backend.callsTo("PUT", /\/versions\//)[0].body as { payload: { state: Record<string, unknown> } };
    expect(sent.payload.state).toMatchObject({ schemaVersion: "fet3d.editor/1", name: "Sơ tán văn phòng (sửa)", timeLimitSeconds: 900, modePolicy: { allowedModes: ["Learn", "Assessment"] }, ...spatial });
    expect(Object.keys(sent.payload)).toEqual(["state"]);
  });
});

test.describe("item activation", () => {
  test("deactivate (popup) asks for confirmation, sends PATCH with If-Match, and 412 keeps the dialog with a reload", async ({ page }) => {
    const backend = await setup(page, (b) => {
      b.seedItem("Equipment", "BINH-CHUA-CHAY");
      b.seedVersion("BINH-CHUA-CHAY", { name: "Bình CO2", payload: { description: "Bình CO2 5 kg." }, publish: true });
    });
    await openItem(page, "BINH-CHUA-CHAY");
    await expect(itemDialog(page)).toContainText("v1 · Bình CO2");
    backend.items[0].revision += 1; // another admin touched the item: its revision moved, my If-Match is stale
    await page.getByTestId("toggle-active").click();
    const confirm = confirmDialog(page, "Ngừng dùng mục này?");
    await confirm.getByRole("button", { name: "Ngừng dùng" }).click();
    await expect(confirm.getByText("Mục đã đổi ở nơi khác")).toBeVisible();
    expect(backend.callsTo("PATCH", /items\//)[0].headers["if-match"]).toBe('"2"'); // the item had revision 2 after its version was published
    await confirm.getByRole("button", { name: "Ngừng dùng" }).click();
    await expect(page.getByText("Đã ngừng dùng mục")).toBeVisible();
    const patches = backend.callsTo("PATCH", /items\//);
    expect(patches).toHaveLength(2);
    expect(patches[1].body).toEqual({ isActive: false });
    expect(patches[1].headers["idempotency-key"]).toBeTruthy();
    await expect(itemDialog(page)).toContainText("Mục đang ngừng dùng");
    expect(backend.items[0].isActive).toBe(false);
    expect(backend.versions[0].status).toBe("Published"); // versions survive deactivation
    await itemDialog(page).getByRole("button", { name: "Đóng" }).first().click();
    await expect(page).not.toHaveURL(/item=/);
    await expect(table(page).getByRole("row").filter({ hasText: "BINH-CHUA-CHAY" })).toContainText("Ngừng dùng");
  });

  test("a stopped item says organizations do not see it and never claims 'Tổ chức đang thấy'; an active item still does", async ({ page }) => {
    await setup(page, (b) => {
      b.seedItem("Equipment", "BINH-NGUNG", { isActive: false });
      b.seedVersion("BINH-NGUNG", { name: "Bình đã ngừng", payload: { description: "Bình đã ngừng dùng." }, publish: true });
      b.seedItem("Equipment", "BINH-DANG-DUNG");
      b.seedVersion("BINH-DANG-DUNG", { name: "Bình đang dùng", payload: { description: "Bình đang dùng." }, publish: true });
    });
    await openItem(page, "BINH-NGUNG");
    await expect(itemDialog(page)).toContainText("Tổ chức không thấy mục này (đang ngừng dùng)");
    await expect(itemDialog(page)).toContainText("v1 · Bình đã ngừng");
    await expect(page.getByTestId("version-row-1")).toContainText("Bản xuất bản mới nhất");
    await expect(itemDialog(page)).not.toContainText("Tổ chức đang thấy");
    await expect(itemDialog(page)).not.toContainText("Bản tổ chức đang thấy");
    await itemDialog(page).getByRole("button", { name: "Đóng" }).first().click();
    await expect(page).not.toHaveURL(/item=/);

    await rowOf(page, "BINH-DANG-DUNG").click();
    await expect(itemDialog(page)).toContainText("Bản tổ chức đang thấy");
    await expect(page.getByTestId("version-row-1")).toContainText("Tổ chức đang thấy");
    await expect(itemDialog(page)).not.toContainText("Bản xuất bản mới nhất");
  });

  test("the row menu reactivates with the row's revision as If-Match", async ({ page }) => {
    const backend = await setup(page, (b) => { b.seedItem("Equipment", "BINH-CU", { isActive: false }); });
    await page.goto("/admin/library?state=all");
    await table(page).getByRole("row").filter({ hasText: "BINH-CU" }).getByRole("button", { name: "Thao tác" }).click();
    await page.getByRole("menuitem", { name: "Dùng lại" }).click();
    await confirmDialog(page, "Dùng lại mục này?").getByRole("button", { name: "Dùng lại" }).click();
    await expect(page.getByText("Đã dùng lại mục")).toBeVisible();
    const patch = backend.callsTo("PATCH", /items\//)[0];
    expect(patch.headers["if-match"]).toBe('"1"');
    expect(patch.body).toEqual({ isActive: true });
    expect(backend.items[0].isActive).toBe(true);
    await expect(table(page).getByRole("row").filter({ hasText: "BINH-CU" })).toContainText("Chưa có phiên bản");
    // "Tạo phiên bản" from the menu opens the popup straight on the new-version form.
    await table(page).getByRole("row").filter({ hasText: "BINH-CU" }).getByRole("button", { name: "Thao tác" }).click();
    await page.getByRole("menuitem", { name: "Tạo phiên bản" }).click();
    await expect(page).toHaveURL(/version=new/);
    await expect(page.getByTestId("version-editor")).toBeVisible();
  });
});

for (const width of [1440, 375]) {
  for (const theme of ["light", "dark"] as const) {
    test(`library admin screens fit ${width}px in the ${theme} theme`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 800 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      const backend = await setup(page, (b) => {
        b.seedItem("RubricSample", "RUBRIC-CO-BAN-RAT-DAI-DE-KIEM-TRA-XUONG-DONG-VA-TRAN-NGANG");
        b.seedVersion("RUBRIC-CO-BAN-RAT-DAI-DE-KIEM-TRA-XUONG-DONG-VA-TRAN-NGANG", { name: "Rubric cơ bản với một cái tên rất dài để thử việc xuống dòng", payload: { rubric: RUBRIC } });
        b.seedItem("Equipment", "BINH-CO2", { isActive: false });
        b.seedItem("ScenarioTemplate", "TEMPLATE-VAN-PHONG");
        b.seedVersion("TEMPLATE-VAN-PHONG", { name: "Template văn phòng", payload: { state: TEMPLATE_STATE }, publish: true });
      });
      const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`library-${name}-${width}-${theme}.png`), fullPage: true });
      await page.goto("/admin/library");
      await expect(rowOf(page, "TEMPLATE-VAN-PHONG")).toBeVisible();
      await noOverflow(page);
      await shot("list");
      await rowOf(page, "RUBRIC-CO-BAN-RAT-DAI-DE-KIEM-TRA-XUONG-DONG-VA-TRAN-NGANG").click();
      await expect(itemDialog(page)).toBeVisible();
      await noOverflow(page);
      await shot("item");
      await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
      await expect(page.getByTestId("rubric-schema")).toHaveCount(0); // the supported kind is preset, so the field stays hidden
      await noOverflow(page);
      await shot("version-rubric");
      await page.goto(`/admin/library?item=${backend.item("TEMPLATE-VAN-PHONG").id}&version=${backend.versionsOf(backend.item("TEMPLATE-VAN-PHONG").id)[0].id}`);
      await expect(page.getByTestId("rubric-view")).toBeVisible();
      await noOverflow(page);
      await shot("version-published");
      await page.goto(`/admin/library?item=${backend.item("BINH-CO2").id}&version=new`);
      await expect(page.getByTestId("no-capability-notice")).toBeVisible();
      await noOverflow(page);
      await shot("version-equipment");
    });
  }
}

test("URL keeps item and version so a deep link and the back button work", async ({ page }) => {
  const backend = await setup(page, (b) => { seedRubricDraft(b); });
  await openItem(page, "RUBRIC-CO-BAN");
  await page.getByRole("button", { name: "Mở phiên bản 1" }).click();
  await expect(page.getByTestId("version-name")).toHaveValue("Rubric cơ bản");
  const id = uuidFrom(page.url(), "version");
  expect(id).toBe(backend.versions[0].id);
  await page.goBack();
  await expect(page.getByTestId("version-editor")).toHaveCount(0);
  await expect(itemDialog(page)).toBeVisible(); // the item popup stays
  await page.goForward();
  await expect(page.getByTestId("version-name")).toHaveValue("Rubric cơ bản");
  await page.goto(`/admin/library?item=${backend.items[0].id}&version=00000000-0000-4000-8000-00000000dead`);
  await expect(page.getByRole("alert").filter({ hasText: "Không tìm thấy phiên bản" })).toBeVisible();
});
