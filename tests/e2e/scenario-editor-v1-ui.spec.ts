import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { BUILDING_ID, DRAFT_ID, REVISION_ID, SCENARIO_ID } from "../fixtures/scenario-editor/fixture-building";
import { EDITOR_URL, NEW_EDITOR_URL, installEditorMocks, newMock, sampleDraftState, watchConsole, type MockState } from "../fixtures/scenario-editor/mock-api";
import { ARTIFACT_ID, GEOMETRY_HASH, NEW_DRAFT_ID, SAMPLE_RUNTIME_CATALOG, gid, v1Preview } from "../fixtures/scenario-editor/v1-fixtures";
import { chooseFloor, listed, openItem, placeAtCentre } from "./editor-panel";

/**
 * EVIDENCE LEVEL: mock. Every response is a Playwright route built from the BE contract (BE main @ 1eaf988: contracts/editor/v1,
 * OpenAPI, docs/scenario-authoring.md): ETag "<xmin>", PUT 204 + ETag, 422 EDITOR_SCHEMA_INVALID with issues, validate-state with
 * stateHash, editor-preview/floors statuses Ready | NotReady | ReprocessRequired. WebGL runs on SwiftShader in headless Chromium:
 * it proves code paths and resource lifecycle, not GPU performance. The GLB is a hand-built fixture, not a worker artifact.
 */

const fixtureState = () => JSON.parse(readFileSync(join(process.cwd(), "tests", "fixtures", "scenario-editor", "v1", "scenario-state.valid.json"), "utf8")) as Record<string, unknown>;
/** The BE fixture state, pinned to the artifact the mock serves. */
const v1State = (): Record<string, unknown> => ({ ...fixtureState(), geometry: { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH } });
const emptyV1 = (): Record<string, unknown> => ({ schemaVersion: "fet3d.editor/1", geometry: { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH } });
const v1Mock = (overrides: Partial<MockState> = {}) => newMock({ state: v1State(), previewKind: "v1", catalog: SAMPLE_RUNTIME_CATALOG, ...overrides });

async function openV1(page: Page, mock: MockState, options: { theme?: "light" | "dark"; url?: string; waitModel?: boolean } = {}) {
  const log = watchConsole(page);
  await installEditorMocks(page, mock, { theme: options.theme });
  await page.goto(options.url ?? EDITOR_URL);
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
  if (options.waitModel !== false) await expect(page.getByTestId("model-info")).toBeVisible({ timeout: 20_000 });
  return log;
}

const status = (page: Page) => page.getByTestId("save-status");
const tab = (page: Page, name: string) => page.getByRole("tab", name === "Kiểm tra" ? { name: /^Kiểm tra/ } : { name, exact: true }); // the issues tab carries a count
const coord = (page: Page, axis: string) => page.getByTestId(`coord-${axis}`);
const item = (page: Page, index: number) => page.getByTestId(`object-item-${index}`);
const lastPut = (mock: MockState) => mock.puts[mock.puts.length - 1].body as { objects: Array<Record<string, any>> } & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const kinds = (page: Page) => page.getByTestId("kind-availability");
const noOverflow = (page: Page, width: number) => page.evaluate(() => document.documentElement.scrollWidth).then((value) => expect(value).toBeLessThanOrEqual(width));

test("2D uses the snapshot just created in the editor, preserves the scene and never starts Android", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const mock = v1Mock({ drafts: [{ id: DRAFT_ID, draftNumber: 3, version: 1, schemaVersion: "fet3d.editor/1", updatedAt: "2026-10-02T00:00:00Z", lastEditedByName: null }] });
  await openV1(page, mock);
  const writes: string[] = [];
  const versionId = "701ec066-7eba-4779-81e7-af615aedcabe";
  page.on("request", request => {
    if (request.method() === "POST" && /snapshot|package-builds|playtests|training-sessions/.test(request.url())) {
      writes.push(new URL(request.url()).pathname);
    }
  });
  await page.route(`**/api/scenario-drafts/${DRAFT_ID}/snapshot`, route => route.fulfill({ status: 201, json: { id: versionId } }));
  await page.route(`**/api/scenario-versions/${versionId}`, route => route.fulfill({ json: {
    id: versionId, scenarioId: SCENARIO_ID, buildingId: BUILDING_ID, revisionId: REVISION_ID,
    versionNumber: 7, name: "Sơ tán tầng 1", stateSnapshot: mock.state,
  } }));
  await page.route(`**/api/scenario-versions/${versionId}/web-preview`, route =>
    route.fulfill({ status: 409, json: { code: "FLOOR_MAP_NOT_AVAILABLE", errors: { floorMap: ["older worker"] } } }));

  await page.getByRole("button", { name: "Thu gọn bảng thuộc tính" }).click();
  await expect(page.locator("#editor-properties")).toBeHidden();
  const spawn = await page.evaluate(() => window.__fire3dEditorScene?.project("object", 0));
  await page.mouse.click(spawn!.x, spawn!.y);
  await expect(page.locator("#editor-properties")).toBeVisible();
  await expect(page.getByTestId("playtest")).toHaveCount(0);
  await page.getByRole("button", { name: "Chơi thử 2D", exact: true }).click();
  expect(writes).toHaveLength(0);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Tạo và chơi thử 2D" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Không cần dựng lại Android");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Chơi thử 2D v7" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Không cần dựng lại Android");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Spawn");
  await coord(page, "z").fill("2");
  await expect(page.getByRole("button", { name: "Lưu trước khi thử 2D" })).toBeDisabled();
  expect(writes).toEqual([`/api/scenario-drafts/${DRAFT_ID}/snapshot`]);
  await noOverflow(page, 1280);
});

test("editor refuses a changed draft instead of freezing a different revision", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  let etag = "";
  await page.route(`**/api/scenario-drafts/${DRAFT_ID}/snapshot`, route => {
    etag = route.request().headers()["if-match"];
    return route.fulfill({ status: 412, json: { status: 412 } });
  });
  await page.getByRole("button", { name: "Chơi thử 2D", exact: true }).click();
  await page.getByRole("button", { name: "Tạo và chơi thử 2D" }).click();
  await expect(page.getByRole("dialog")).toContainText("Bản nháp đã thay đổi");
  expect(etag).toBe(`"${mock.version}"`);
});

test("a lost snapshot response is retried with the same key; the created version replays in 2D without another snapshot", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  const versionId = "701ec066-7eba-4779-81e7-af615aedcabe";
  const hash = "a".repeat(64);
  const geometry = { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const map = JSON.stringify({ schema: "fet3d.map2d/1", sourceSha256: hash, revisionId: REVISION_ID, units: "m", axis: "Y-up", coordinateTransform: identity, issues: [], stairs: [],
    floors: [{ id: "L1", elevation: 0, transform: identity, doors: [], obstacles: [], walkable: [{ ifcGlobalId: "floor", outer: [[0, 0], [6, 0], [6, 5], [0, 5]], holes: [] }] }] });
  const keys: Array<string | undefined> = [];
  await page.route(`**/api/scenario-drafts/${DRAFT_ID}/snapshot`, route => {
    keys.push(route.request().headers()["idempotency-key"]);
    return keys.length === 1 ? route.abort("failed") : route.fulfill({ status: 201, json: { id: versionId } });
  });
  await page.route(`**/api/scenario-versions/${versionId}`, route => route.fulfill({ json: {
    id: versionId, scenarioId: SCENARIO_ID, buildingId: BUILDING_ID, revisionId: REVISION_ID, versionNumber: 7, name: "Sơ tán tầng 1", scenarioHash: hash, timeLimitSeconds: 300,
    stateSnapshot: { schemaVersion: "fet3d.editor/1", geometry, objects: ["Spawn", "Goal"].map((kind, i) => ({ kind, placement: { floorId: "L1", position: { x: 1 + i * 0.1, y: 0, z: 2 } } })) },
  } }));
  await page.route(`**/api/scenario-versions/${versionId}/web-preview`, route => route.fulfill({ json: {
    scenarioVersionId: versionId, scenarioHash: hash, revisionId: REVISION_ID, sourceSha256: hash, geometryArtifactId: ARTIFACT_ID, geometrySha256: GEOMETRY_HASH, attemptId: "att",
    mapArtifactId: "map", mapSha256: createHash("sha256").update(map).digest("hex"), sizeBytes: Buffer.byteLength(map), url: "https://fixture.test/plan",
  } }));
  await page.route("https://fixture.test/plan", route => route.fulfill({ headers: { "access-control-allow-origin": "*" }, body: map }));

  await page.getByRole("button", { name: "Chơi thử 2D", exact: true }).click();
  const create = page.getByRole("button", { name: "Tạo và chơi thử 2D" });
  await create.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Chưa thể chơi thử");
  await create.click();
  const board = page.getByLabel("Mặt bằng chơi thử 2D");
  await expect(board).toBeFocused();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await page.keyboard.press("Escape");
  await expect(board).toHaveCount(0);
  await page.getByRole("button", { name: "Chơi thử 2D v7" }).click();
  await expect(board).toBeFocused();
  await board.press("ArrowRight");
  await expect(page.getByText("Đã đến đích", { exact: true })).toBeVisible();
  expect(keys).toHaveLength(2);
});

test("a part can be detached and chosen again after the object moves to another floor", async ({ page }) => {
  await openV1(page, v1Mock(), { waitModel: false });
  await openItem(page, 1);
  const anchor = page.getByTestId("field-anchor");
  await expect(anchor).toHaveText("Cửa 1");
  await page.getByTestId("field-floor").selectOption("L2");
  await expect(anchor).toHaveText("Không gắn"); // a part belongs to one floor, so moving floors detaches it
  await anchor.click();
  await expect(page.getByRole("option", { name: "Cửa 1", exact: true })).toHaveCount(0);
  await page.getByPlaceholder("Tìm bộ phận…").fill("tuong 1");
  await page.keyboard.press("Enter");
  await expect(anchor).toHaveAttribute("data-selected-value", gid("5wallN"));
  await anchor.click();
  await page.getByRole("option", { name: "Không gắn" }).click();
  await expect(anchor).toHaveText("Không gắn");
  await page.getByTestId("undo").click();
  await expect(anchor).toHaveAttribute("data-selected-value", gid("5wallN"));
});

test("a capability can be chosen with the keyboard right after placing, then saved and undone", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await placeAtCentre(page, "Hazard");
  const chooser = page.getByTestId("placement-capability");
  await expect(chooser.getByPlaceholder("Tìm khả năng…")).toBeFocused();
  await page.keyboard.type("nguon chay");
  await page.keyboard.press("Enter");
  await expect(chooser).toBeHidden();
  await expect(page.getByTestId("field-capability")).toHaveAttribute("data-selected-value", "fire.source");
  await page.getByTestId("param-intensity").fill("5");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  const saved = lastPut(mock).objects.at(-1)!;
  expect(saved.kind).toBe("Hazard");
  expect(saved.capability.id).toBe("fire.source");
  await page.reload();
  await openItem(page, lastPut(mock).objects.length - 1);
  await expect(chooser).toHaveCount(0); // only a fresh placement asks
  await expect(page.getByTestId("field-capability")).toHaveAttribute("data-selected-value", "fire.source");
});

test.describe("rubric help on touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 780 } });

  test("opens and closes a rubric explanation by tapping", async ({ page }) => {
    await openV1(page, v1Mock());
    await page.getByRole("navigation", { name: "Phần của trình soạn thảo" }).getByRole("button", { name: /Thuộc tính/ }).tap();
    await tab(page, "Kịch bản").tap();
    const replanHelp = page.getByTestId("group-info").getByRole("button", { name: "Giải thích: Tần suất cập nhật lối thoát cho nhân vật tự động (giây)" });
    const replanExplanation = page.getByRole("dialog", { name: "Giải thích: Tần suất cập nhật lối thoát cho nhân vật tự động (giây)" });
    await replanHelp.tap();
    await expect(replanExplanation).toContainText("hai lần cập nhật lối thoát");
    await replanHelp.tap();
    await expect(replanExplanation).not.toBeVisible();
    const help = page.getByTestId("criterion-0").getByRole("button", { name: "Giải thích: Giá trị so sánh" });
    const explanation = page.getByRole("dialog", { name: "Giải thích: Giá trị so sánh" });
    await help.tap();
    await expect(explanation).toContainText("tối đa 1 lần");
    await noOverflow(page, 375);
    await help.tap();
    await expect(explanation).not.toBeVisible();
  });
});

test("opens a fet3d.editor/1 draft: six kinds, pinned Geometry, floor-local coordinates map to GLB exactly as the BE fixture (L2 (1,0,2) -> (1,3.5,2))", async ({ page }) => {
  const mock = v1Mock();
  const log = await openV1(page, mock);
  await expect(page.getByTestId("schema-badge")).toHaveText("Soạn trên mô hình 3D");
  await expect(page.getByRole("heading", { name: /Sơ tán tầng 1/ })).toBeVisible();
  await expect(status(page)).toHaveText("Đã lưu");
  for (const group of ["spawn", "hazard", "goal", "npc", "blocked", "equipment"]) await expect(listed(page, group)).toHaveCount(1);
  expect(mock.puts).toHaveLength(0);

  // Goal: the anchor is an IFC GlobalId chosen from the semantic mapping of the object's own floor.
  await openItem(page, 1);
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Goal");
  await expect(page.getByTestId("field-anchor")).toHaveAttribute("data-selected-value", "1hOSvn6df7F8_7GcBWlRGQ");
  await expect(page.getByTestId("field-anchor")).toHaveText("Cửa 1");

  // NPC on L2 at local (1, 0, 1): GLB position = floor transform * local = (1, 3.5, 1); then local z = 2 gives the BE example (1, 3.5, 2).
  await openItem(page, 3);
  await expect(page.getByTestId("field-floor")).toHaveValue("L2");
  await expect(page.getByTestId("glb-position")).toContainText("1, 3.5, 1 m");
  await coord(page, "z").fill("2");
  await expect(page.getByTestId("glb-position")).toContainText("1, 3.5, 2 m");
  await expect.poll(() => page.evaluate(() => window.__fire3dEditorScene?.markerPosition("object", 3))).toEqual([1, 3.5, 2]);

  // layers come from the semantic mapping (IFC type -> node names) and exist only because matching glTF nodes were found;
  // they sit in a "Lớp hiển thị" popover of the viewport and show the Vietnamese name of the IFC type (IfcWall -> "Tường"), never the IFC name.
  await page.getByTestId("layers").click();
  const walls = page.getByRole("button", { name: "Tường", exact: true });
  await expect(walls).toHaveAttribute("title", "Ẩn lớp Tường");
  await expect(walls).toHaveAttribute("aria-pressed", "true");
  await walls.click();
  await expect(walls).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("layers")).toHaveAttribute("aria-label", "Lớp hiển thị, 1 lớp đang ẩn");
  await walls.click();
  await page.keyboard.press("Escape");

  // Geometry tab: pin matches the current artifact, floors from the server, IFC -> GLB check (display only).
  await tab(page, "Mô hình").click();
  await expect(page.getByTestId("geometry-panel")).toContainText("Khớp");
  // Floors carry the game's names (Tầng trệt, Tầng 1), not the IFC storey names the fixture gives them.
  await expect(page.getByTestId("floor-list")).toContainText("Tầng trệt");
  await expect(page.getByTestId("floor-list")).toContainText("Tầng 1");
  await expect(page.getByTestId("floor-list")).toContainText("3.5 m");
  await expect(page.getByTestId("floor-list")).not.toContainText("BT-A_");
  await expect(page.getByTestId("floor-list").getByRole("listitem").nth(1)).toHaveAttribute("title", "BT-A_1010_OG01_RDOK_3,500");
  await page.getByTestId("ifc-x").fill("1000");
  await page.getByTestId("ifc-y").fill("2000");
  await page.getByTestId("ifc-z").fill("3000");
  await expect(page.getByTestId("ifc-result")).toContainText("GLB: -9, 3, 3 m");
  expect(log.relevant()).toEqual([]);
});

test("organization model details show floors without the debug coordinate probe", async ({ page }) => {
  await installEditorMocks(page, v1Mock(), { debug: false });
  await page.goto(EDITOR_URL);
  await tab(page, "Mô hình").click();
  await expect(page.getByTestId("floor-list")).toContainText("Tầng trệt");
  await expect(page.getByTestId("geometry-panel")).not.toContainText("Kiểm tra tọa độ IFC");
  for (const id of ["ifc-x", "ifc-y", "ifc-z", "ifc-result"]) await expect(page.getByTestId(id)).toHaveCount(0);
});

test("pan and camera keys move the view without editing the draft and respect the camera lock", async ({ page }) => {
  await openV1(page, v1Mock());
  const hand = page.getByTestId("tool-pan");
  const canvas = page.locator(".se-canvas-host canvas");
  const project = () => page.evaluate(() => window.__fire3dEditorScene!.projectPoint({ x: 0, y: 0, z: 0 }));
  const marker = () => page.evaluate(() => window.__fire3dEditorScene!.markerPosition("object", 0));
  const original = await marker();
  await hand.click();
  await expect(canvas).toBeFocused();
  const start = await project();
  await page.keyboard.press("w");
  await expect.poll(project).not.toEqual(start);
  const before = await project();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 30, { steps: 5 });
  await page.mouse.up();
  const after = await project();
  // A projected point can lie closer than the orbit target, so compare direction, not absolute pixels.
  expect(after.x - before.x).toBeGreaterThan(10);
  expect(after.y - before.y).toBeGreaterThan(5);
  expect((after.x - before.x) / (after.y - before.y)).toBeCloseTo(50 / 30, 1);
  await page.keyboard.press("Escape");
  await expect(hand).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("lock-view").click();
  await expect(hand).toBeDisabled();
  await canvas.press("e");
  expect(await project()).toEqual(after);
  expect(await marker()).toEqual(original);
  await expect(page.getByTestId("undo")).toBeDisabled();
  await page.getByTestId("view-2d").click();
  await expect(hand).toHaveCount(0);
});

test("editor searches past 200 parts on the active floor and aligns both rows of coordinates", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await installEditorMocks(page, v1Mock(), { theme: "dark" });
  const semanticMapping = Array.from({ length: 356 }, (_, i) => {
    const key = String(i + 1).padStart(3, "0");
    return { ifcGlobalId: gid(`part${key}`), nodeId: `door_${key}`, floorId: "L1", semanticType: "IfcDoor" };
  });
  semanticMapping.push({ ifcGlobalId: gid("other"), nodeId: "other-floor", floorId: "L2", semanticType: "IfcWall" });
  await page.route(`**/api/buildings/${BUILDING_ID}/editor-preview*`, route => route.fulfill({ json: v1Preview({ semanticMapping }) }));
  await page.goto(EDITOR_URL);
  await openItem(page, 0);
  for (const [left, right] of [["coord-x", "coord-y"], ["coord-z", "field-yaw"]]) {
    const a = await page.getByTestId(left).boundingBox();
    const b = await page.getByTestId(right).boundingBox();
    expect(a).toBeTruthy();
    expect(b).toMatchObject({ y: a!.y, height: a!.height });
  }
  const anchor = page.getByTestId("field-anchor");
  await anchor.click();
  const search = page.getByPlaceholder("Tìm bộ phận…");
  await search.fill("tuong");
  await expect(page.getByText("Không tìm thấy bộ phận trên tầng này.")).toBeVisible();
  await search.fill("cua 356");
  await expect(page.getByRole("option", { name: "Cửa 356", exact: true })).toBeVisible();
  await search.press("Enter");
  await expect(anchor).toHaveAttribute("data-selected-value", gid("part356"));
  await expect(anchor).toHaveText("Cửa 356");
  await anchor.click();
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(anchor).toHaveText("Cửa 356");
});

test("Escape leaves new equipment selected without guessing a capability, and manual search still works", async ({ page }) => {
  await openV1(page, v1Mock(), { waitModel: false });
  await placeAtCentre(page, "Equipment");
  const chooser = page.getByTestId("placement-capability");
  await expect(chooser.getByRole("option", { name: "equipment.extinguisher" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chooser).toBeHidden();
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Equipment");
  const manual = page.getByTestId("field-capability");
  await expect(manual).toHaveText("Chọn khả năng…");
  await manual.click();
  await page.getByPlaceholder("Tìm khả năng…").fill("extinguisher");
  await page.getByRole("option", { name: "equipment.extinguisher" }).click();
  await expect(manual).toHaveAttribute("data-selected-value", "equipment.extinguisher");
  await expect(page.getByTestId("param-agent")).toBeVisible();
});

test("new draft from the entry screen: stable Idempotency-Key across a retry, first PUT is the minimal v1 document with the pin and no position", async ({ page }) => {
  const mock = v1Mock({ state: sampleDraftState(), createdDraftId: NEW_DRAFT_ID, createDraftStatus: [503] });
  await installEditorMocks(page, mock);
  await page.goto(`/workspace/buildings/${BUILDING_ID}/scenarios/${SCENARIO_ID}`);
  await expect(page.getByTestId("create-draft")).toBeEnabled();
  await page.getByTestId("create-draft").click();
  await expect(page.getByText("Tạo bản nháp thất bại")).toBeVisible();
  await page.getByTestId("create-draft").click();
  await expect(page).toHaveURL(new RegExp(`draft=${NEW_DRAFT_ID}`));
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
  expect(mock.createDraftCalls).toHaveLength(2);
  expect(mock.createDraftCalls[1].key).toBe(mock.createDraftCalls[0].key);
  expect(mock.createDraftCalls[0].body).toEqual({ revisionId: REVISION_ID, infrastructureId: "77777777-7777-4777-8777-777777777777" });
  // PUT: only the document that declares schemaVersion + the pinned Geometry, named after the scenario; ETag of the fresh draft.
  expect(mock.puts).toHaveLength(1);
  expect(mock.puts[0]).toMatchObject({ draftId: NEW_DRAFT_ID, ifMatch: '"1"' });
  expect(mock.puts[0].body).toEqual({ name: "Thoát hiểm tầng một", schemaVersion: "fet3d.editor/1", geometry: { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH } });
  await expect(listed(page, "spawn")).toHaveCount(0);
  await expect(status(page)).toHaveText("Đã lưu");
});

test("entry screen: ReprocessRequired or NotReady Geometry locks draft creation and explains what to do (link to the IFC tab)", async ({ page }) => {
  const mock = v1Mock({ floorsStatus: "ReprocessRequired", createdDraftId: NEW_DRAFT_ID });
  await installEditorMocks(page, mock);
  await page.goto(`/workspace/buildings/${BUILDING_ID}/scenarios/${SCENARIO_ID}`);
  await expect(page.getByTestId("reprocess-guide")).toBeVisible();
  await expect(page.getByTestId("reprocess-link")).toHaveAttribute("href", `/workspace/buildings/${BUILDING_ID}?tab=ifc&revision=${REVISION_ID}`);
  await expect(page.getByTestId("create-draft")).toBeDisabled();
  mock.floorsStatus = "NotReady";
  await page.reload();
  await expect(page.getByText("Bản IFC chưa có mô hình 3D đạt kiểm tra")).toBeVisible();
  await expect(page.getByTestId("create-draft")).toBeDisabled();
  expect(mock.createDraftCalls).toHaveLength(0);
});

test("entry screen: revision status is labelled in Vietnamese and NeedsFix is explained with a link back to its IFC progress", async ({ page }) => {
  const mock = v1Mock({ createdDraftId: NEW_DRAFT_ID });
  await installEditorMocks(page, mock);
  await page.route(`**/api/buildings/${BUILDING_ID}/revisions*`, (route) => route.fulfill({ json: { items: [{ id: REVISION_ID, buildingId: BUILDING_ID, versionLabel: "IFC rev. 01", status: "NeedsFix", createdAt: "2026-10-01T00:00:00Z", sourceDocument: null }], totalCount: 1, page: 1, pageSize: 50 } }));
  await page.goto(`/workspace/buildings/${BUILDING_ID}/scenarios/${SCENARIO_ID}`);
  await expect(page.getByLabel("Bản IFC", { exact: true })).toContainText("IFC rev. 01 · Cần sửa mô hình");
  await expect(page.getByTestId("revision-needs-fix")).toContainText("cửa thoát ra ngoài");
  await expect(page.getByTestId("revision-ifc-link")).toHaveAttribute("href", `/workspace/buildings/${BUILDING_ID}?tab=ifc&revision=${REVISION_ID}`);
});

test("places all six kinds, fills capability/parameter forms from the catalog, saves, and reopens from the server with nothing lost", async ({ page }) => {
  const mock = v1Mock({ state: emptyV1(), version: 5 });
  const log = await openV1(page, mock);
  await expect(status(page)).toHaveText("Đã lưu");

  // scenario-level fields (no defaults are inserted: the first PUT only has what the author typed)
  await tab(page, "Kịch bản").click();
  const settings = page.getByTestId("group-info");
  const timeBox = await settings.getByTestId("field-time-limit").boundingBox();
  const seedBox = await settings.getByTestId("field-seed").boundingBox();
  const replanBox = await settings.getByTestId("field-replan").boundingBox();
  expect(timeBox).not.toBeNull();
  expect(seedBox).not.toBeNull();
  expect(replanBox).not.toBeNull();
  expect(timeBox!.y).toBe(seedBox!.y);
  expect(timeBox!.height).toBe(seedBox!.height);
  expect(replanBox!.width).toBeCloseTo(seedBox!.x + seedBox!.width - timeBox!.x, 0);
  await page.getByTestId("field-name").fill("Sơ tán tầng 1");
  await page.getByTestId("field-runtime").selectOption("1.4.0");
  await page.getByTestId("field-time-limit").fill("600");
  await page.getByTestId("mode-Learn").check();
  await page.getByTestId("mode-Assessment").check();
  await page.getByTestId("objectives").getByRole("button", { name: "Thêm mục tiêu" }).click();
  await page.getByRole("textbox", { name: "Mục tiêu học tập 1", exact: true }).fill("Thoát hiểm theo lối an toàn gần nhất");
  await page.getByTestId("learner-instructions").fill("Rời khỏi tòa nhà qua cửa thoát hiểm.");
  await page.getByTestId("add-rubric").click();
  await page.getByTestId("rubric-threshold").fill("0.7");
  await page.getByTestId("add-criterion").click();
  await expect(status(page)).toHaveText("Chưa hợp lệ để lưu"); // the blank criterion row would be refused by the server
  await expect(page.getByTestId("save")).toBeDisabled();
  await expect(page.getByTestId("criterion-0-id")).toHaveCount(0); // id preset by the system
  await page.getByTestId("criterion-0-metric").selectOption("reached_exit");
  // The help keeps the controls aligned and remains available via pointer or keyboard.
  const criterion = page.getByTestId("criterion-0");
  const metricHelp = criterion.getByRole("button", { name: "Giải thích: Chỉ số chấm điểm" });
  const metricExplanation = page.getByRole("dialog", { name: "Giải thích: Chỉ số chấm điểm" });
  await expect(metricExplanation).toHaveCount(0);
  await metricHelp.hover();
  await expect(metricExplanation).toContainText("Bằng 1 khi học viên ra tới lối thoát");
  await criterion.getByTestId("criterion-0-operator").hover();
  await expect(metricExplanation).not.toBeVisible();
  const weightHelp = criterion.getByRole("button", { name: "Giải thích: Mức quan trọng" });
  await weightHelp.press("Enter");
  const weightExplanation = page.getByRole("dialog", { name: "Giải thích: Mức quan trọng" });
  await expect(weightExplanation).toContainText("Nhập số không âm.");
  await weightHelp.press("Escape");
  await expect(weightExplanation).not.toBeVisible();
  const mandatoryHelp = criterion.getByRole("button", { name: "Giải thích: Tiêu chí bắt buộc" });
  await mandatoryHelp.click();
  const mandatoryExplanation = page.getByRole("dialog", { name: "Giải thích: Tiêu chí bắt buộc" });
  await expect(mandatoryExplanation).toContainText("Không đạt tiêu chí bắt buộc thì không đạt cả bài");
  await mandatoryHelp.click();
  await expect(mandatoryExplanation).not.toBeVisible();
  const metricBox = await criterion.getByTestId("criterion-0-metric").boundingBox();
  const operatorBox = await criterion.getByTestId("criterion-0-operator").boundingBox();
  expect(metricBox?.y).toBe(operatorBox?.y);
  expect(metricBox?.height).toBe(operatorBox?.height);
  await expect(page.getByTestId("criterion-0")).not.toContainText("when the trainee reached");
  await expect(page.getByTestId("criterion-0-operator").locator("option[value=gte]")).toHaveText("≥ (ít nhất bằng giá trị)");
  await page.getByTestId("criterion-0-operator").selectOption("eq");
  await page.getByTestId("criterion-0-threshold").fill("1");
  await page.getByTestId("criterion-0-weight").fill("1");
  await criterion.getByRole("checkbox", { name: "Tiêu chí bắt buộc", exact: true }).check();
  await expect(status(page)).toHaveText("Chưa lưu");

  // the six kinds
  await placeAtCentre(page, "Spawn");
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Spawn");
  await placeAtCentre(page, "Goal");
  await page.getByTestId("field-anchor").click();
  await page.getByRole("option", { name: "Cửa 1", exact: true }).click();
  await placeAtCentre(page, "Hazard");
  await expect(page.getByTestId("capability-field")).toContainText("Bắt buộc");
  await page.getByTestId("placement-capability").getByRole("option", { name: "Nguồn cháy" }).click();
  await page.getByTestId("param-intensity").fill("6.5");
  await page.getByTestId("param-activationSeconds").fill("30");
  await coord(page, "x").fill("6");
  await coord(page, "z").fill("4");
  await placeAtCentre(page, "Npc");
  await page.getByTestId("placement-capability").getByRole("option", { name: "npc.evacuee" }).click();
  await page.getByTestId("param-behaviour").selectOption({ label: "Hoảng loạn" });
  await page.getByTestId("param-mobilityImpaired").selectOption("false");
  await placeAtCentre(page, "BlockedElement");
  await expect(page.getByTestId("anchor-field")).toContainText("Bắt buộc");
  await page.getByTestId("field-anchor").click();
  await page.getByRole("option", { name: "Cửa 2", exact: true }).click();
  await placeAtCentre(page, "Equipment");
  await page.getByTestId("placement-capability").getByRole("option", { name: "equipment.extinguisher" }).click();
  await page.getByTestId("param-agent").selectOption({ label: "CO2 (khí)" });

  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(mock.puts).toHaveLength(1);
  expect(mock.puts[0].ifMatch).toBe('"5"');
  const body = lastPut(mock);
  expect(Object.keys(body)).toEqual(["schemaVersion", "geometry", "name", "runtimeVersion", "timeLimitSeconds", "modePolicy", "learningObjectives", "learnerInstructions", "rubric", "objects"]);
  expect(body.modePolicy).toEqual({ allowedModes: ["Learn", "Assessment"] });
  expect(body.rubric).toEqual({ schema_version: "1", pass_threshold: 0.7, criteria: [{ id: "tieu-chi-1", metric: "reached_exit", mandatory: true, weight: 1, threshold: 1, operator: "eq" }] });
  const identity = { x: 0, y: 0, z: 0, w: 1 };
  expect(body.objects).toEqual([
    { id: "spawn-1", kind: "Spawn", placement: { floorId: "L1", position: { x: expect.any(Number), y: expect.any(Number), z: expect.any(Number) }, rotation: identity } },
    { id: "goal-1", kind: "Goal", anchorId: "1hOSvn6df7F8_7GcBWlRGQ", placement: { floorId: "L1", position: expect.any(Object), rotation: identity } },
    { id: "hazard-1", kind: "Hazard", capability: { id: "fire.source", version: "1.0.0" }, parameters: { intensity: 6.5, activationSeconds: 30 }, placement: { floorId: "L1", position: { x: 6, y: expect.any(Number), z: 4 }, rotation: identity } },
    { id: "npc-1", kind: "Npc", capability: { id: "npc.evacuee", version: "2.1.0" }, parameters: { behaviour: "panic", mobilityImpaired: false }, placement: { floorId: "L1", position: expect.any(Object), rotation: identity } },
    { id: "blocked-1", kind: "BlockedElement", anchorId: "1hOSvn6df7F8_7GcBWlRGR", placement: { floorId: "L1", position: expect.any(Object), rotation: identity } },
    { id: "equipment-1", kind: "Equipment", capability: { id: "equipment.extinguisher", version: "1.0.0" }, parameters: { agent: "CO2" }, placement: { floorId: "L1", position: expect.any(Object), rotation: identity } },
  ]);
  // Floor-local positions are what is stored: nothing is converted through the IFC transform.
  expect(body.objects.every((object) => object.placement.position.y === 0)).toBe(true);

  // Reopen: everything comes back from the server.
  await page.reload();
  await expect(page.getByTestId("model-info")).toBeVisible({ timeout: 20_000 });
  for (const group of ["spawn", "hazard", "goal", "npc", "blocked", "equipment"]) await expect(listed(page, group)).toHaveCount(1);
  await openItem(page, 2);
  await expect(page.getByTestId("param-intensity")).toHaveValue("6.5");
  await expect(coord(page, "x")).toHaveValue("6");
  await tab(page, "Kiểm tra").click();
  await expect(page.getByTestId("client-gaps")).toHaveCount(0); // the document is complete: nothing is missing in the browser's checklist
  expect(log.relevant()).toEqual([]);
});

test("floors take the game's names from where the exits are: with the exit upstairs the lower storey is Hầm 1; the IFC name stays a tooltip and never shows", async ({ page }) => {
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  state.objects[1] = { ...state.objects[1], placement: { ...state.objects[1].placement, floorId: "L2" } }; // the exit (Goal) moves to L2, 3.5 m
  const mock = v1Mock({ state });
  await openV1(page, mock);
  await expect(page.getByTestId("active-floor")).toHaveText("Hầm 1");
  await page.getByTestId("active-floor").click();
  const storeys = page.getByRole("menuitemradio");
  await expect(storeys).toHaveText(["Tất cả tầng", "Hầm 1Cao độ 0 m", "Tầng trệtCao độ 3.5 m"]);
  await expect(storeys.nth(1)).toHaveAttribute("title", "BT-A_1000_EG_RDOK_0,000");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("active-floor")).toHaveAttribute("title", "BT-A_1000_EG_RDOK_0,000");
  await openItem(page, 1);
  await expect(page.getByTestId("field-floor").locator("option")).toHaveText(["Hầm 1 · 0 m", "Tầng trệt · 3.5 m"]);
  await expect(page.getByTestId("field-floor").locator("option").nth(1)).toHaveAttribute("title", "BT-A_1010_OG01_RDOK_3,500");
  await expect(item(page, 1)).toContainText("Tầng trệt");
  await expect(page.locator("body")).not.toContainText("BT-A_");
});

test("canvas placement stores floor-local coordinates: the marker lands where the pointer hit, through the inverse of the floor transform", async ({ page }) => {
  const mock = v1Mock();
  const log = await openV1(page, mock);
  await chooseFloor(page, /Tầng 1/); // L2, 3.5 m: the first storey above the ground
  await page.getByTestId("place-Spawn").click();
  const box = (await page.locator(".se-canvas-host").boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.62);
  await expect(listed(page, "spawn")).toHaveCount(2);
  await expect(page.getByTestId("tool-select")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("field-floor")).toHaveValue("L2");
  const local = { x: Number(await coord(page, "x").inputValue()), y: Number(await coord(page, "y").inputValue()), z: Number(await coord(page, "z").inputValue()) };
  const world = await page.evaluate(() => window.__fire3dEditorScene?.markerPosition("object", 6));
  expect(world![0]).toBeCloseTo(local.x, 3);
  expect(world![1]).toBeCloseTo(local.y + 3.5, 3); // L2 transform translates +3.5 m on Y
  expect(world![2]).toBeCloseTo(local.z, 3);
  // With "Tất cả" no floor owns the position, so placing is refused with the reason instead of guessing a floor.
  await chooseFloor(page, "Tất cả");
  await expect(page.getByTestId("place-Goal")).toBeDisabled();
  await expect(page.getByTestId("place-Goal")).toHaveAttribute("title", /Chọn một tầng/);
  expect(log.relevant()).toEqual([]);
});

test("wall equipment: the form says how it is mounted, the viewport draws its real size, and one click puts it on the closest wall facing the room", async ({ page }) => {
  // The fixture's north wall has its inner face at z = -5.7. A hose reel cabinet left 0.7 m in front of it, 1.2 m up and unturned
  // is what the app would draw sticking out in mid-air.
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  state.objects[5] = { ...state.objects[5], capability: { id: "extinguisher.hose_reel", version: "1.0.0" }, parameters: undefined, placement: { ...state.objects[5].placement, position: { x: 4, y: 1.2, z: -5 } } };
  const mock = v1Mock({ state });
  await openV1(page, mock);
  await openItem(page, 5);
  await expect(page.getByTestId("mounting-kind")).toHaveText("Gắn tường");
  await expect(page.getByTestId("mounting-size")).toHaveText("Rộng 0,9 × cao 0,9 × sâu 0,24 m");
  await expect(page.getByTestId("mounting-height")).toContainText("Để Y = 0");
  await expect(page.getByTestId("mounting-height-problem")).toContainText("Y phải là 0");
  await expect(page.getByTestId("mounting-far-wall")).toContainText("0,7 m");
  expect(await page.evaluate(() => window.__fire3dEditorScene?.markerShape("object", 5))).toBe("wall:0.9:0.9:0.24:1.15:true");
  // Other kinds keep their glyph only.
  expect(await page.evaluate(() => window.__fire3dEditorScene?.markerShape("object", 0))).toBe("");

  await page.getByTestId("snap-wall").click();
  await expect(coord(page, "x")).toHaveValue("4");
  await expect(coord(page, "y")).toHaveValue("0");
  await expect(coord(page, "z")).toHaveValue("-5.7");
  await expect(page.getByTestId("field-yaw")).toHaveValue("180"); // front (-Z) turned to +Z, out of the north wall
  await expect(page.getByTestId("mounting-far-wall")).toHaveCount(0);
  await expect(page.getByTestId("mounting-height-problem")).toHaveCount(0);
  await expect(page.getByTestId("mounting-no-wall")).toHaveCount(0); // sitting on the wall is "at the wall", not "no wall"
  await page.getByTestId("undo").click(); // position and facing are one history entry
  await expect(coord(page, "z")).toHaveValue("-5");
  await expect(coord(page, "y")).toHaveValue("1.2");
  await expect(page.getByTestId("field-yaw")).toHaveValue("0");
});

test("grab and drag with the select tool: a floor object slides at its height, a wall item slides along the wall and keeps facing the room; one drag = one undo step", async ({ page }) => {
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  // A hose reel cabinet already on the north wall (inner face z = -5.7), front into the room.
  state.objects[5] = { ...state.objects[5], capability: { id: "extinguisher.hose_reel", version: "1.0.0" }, parameters: undefined, placement: { ...state.objects[5].placement, position: { x: 4, y: 0, z: -5.7 }, rotation: { x: 0, y: 1, z: 0, w: 0 } } };
  const mock = v1Mock({ state });
  const log = await openV1(page, mock);
  await chooseFloor(page, /Tầng trệt/);
  const screen = (kind: string, index: number) => page.evaluate(([k, i]) => window.__fire3dEditorScene?.project(k as string, i as number) ?? null, [kind, index] as const);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8);
    await page.mouse.up();
  };

  // The spawn point stands on the floor of Tầng trệt at (2, 0, 3): dragging it moves x and z, never its height.
  const spawn = (await screen("object", 0))!;
  await drag(spawn, { x: spawn.x + 90, y: spawn.y + 30 });
  await expect(item(page, 0)).toHaveAttribute("aria-pressed", "true");
  await expect(coord(page, "y")).toHaveValue("0");
  const moved = { x: Number(await coord(page, "x").inputValue()), z: Number(await coord(page, "z").inputValue()) };
  expect(Math.hypot(moved.x - 2, moved.z - 3)).toBeGreaterThan(0.3);
  await page.getByTestId("undo").click(); // the whole drag is one history entry
  await expect(coord(page, "x")).toHaveValue("2");
  await expect(coord(page, "z")).toHaveValue("3");

  // The cabinet is taken and slid along its wall towards the middle of that wall: it stays on the wall plane, turned into the room.
  const cabinet = (await screen("object", 5))!;
  const wall = (await page.evaluate(() => window.__fire3dEditorScene?.projectPoint({ x: 0, y: 1.6, z: -5.7 })))!; // a point on the wall's inner face
  await drag(cabinet, wall);
  await expect(item(page, 5)).toHaveAttribute("aria-pressed", "true");
  await expect(coord(page, "z")).toHaveValue("-5.7");
  await expect(coord(page, "y")).toHaveValue("0");
  await expect(page.getByTestId("field-yaw")).toHaveValue("180");
  expect(Math.abs(Number(await coord(page, "x").inputValue()) - 4)).toBeGreaterThan(0.5);
  await expect(page.getByTestId("mounting-no-wall")).toHaveCount(0);
  await page.getByTestId("undo").click();
  await expect(coord(page, "x")).toHaveValue("4");

  // The pointer leaves the wall over its top edge: the cabinet stops at the wall instead of going through it.
  const beyond = (await page.evaluate(() => window.__fire3dEditorScene?.projectPoint({ x: 4, y: 0.3, z: -9 })))!;
  await drag((await screen("object", 5))!, beyond);
  expect(Number(await coord(page, "z").inputValue())).toBeGreaterThanOrEqual(-5.7);

  // A plain click still only selects: nothing moves and nothing is added to the history.
  await page.mouse.click(spawn.x, spawn.y);
  await expect(item(page, 0)).toHaveAttribute("aria-pressed", "true");
  await expect(coord(page, "x")).toHaveValue("2");
  expect(log.relevant()).toEqual([]);
});

test("2D plan: objects are taken, moved and placed from above, a wall item settles on the wall, and the 3D view shows the same draft", async ({ page }) => {
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  state.objects[5] = { ...state.objects[5], capability: { id: "extinguisher.hose_reel", version: "1.0.0" }, parameters: undefined, placement: { ...state.objects[5].placement, position: { x: 4, y: 0, z: -5.7 }, rotation: { x: 0, y: 1, z: 0, w: 0 } } };
  const mock = v1Mock({ state });
  const log = await openV1(page, mock);
  await expect(page.getByTestId("view-3d")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("view-2d").click();
  await expect(page.getByTestId("view-2d")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("active-floor").click();
  await expect(page.getByRole("menuitemradio", { name: "Tất cả tầng" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator(".se-badge")).toHaveCount(5); // the sixth object stands on another storey

  const at = async (x: number, z: number) => (await page.evaluate((p) => window.__fire3dEditorScene?.projectPoint(p), { x, y: 0, z }))!;
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let step = 1; step <= 8; step += 1) await page.mouse.move(from.x + ((to.x - from.x) * step) / 8, from.y + ((to.y - from.y) * step) / 8);
    await page.mouse.up();
  };
  const near = async (axis: "x" | "y" | "z", value: number) => expect(Math.abs(Number(await coord(page, axis).inputValue()) - value)).toBeLessThan(0.06);

  // Taken 8 px off its centre, the spawn point keeps that distance to the pointer instead of jumping under it.
  const from = await at(2, 3);
  const to = await at(5, -2);
  const canvas = page.locator(".se-canvas-host canvas");
  const frame = await canvas.boundingBox();
  await drag({ x: from.x + 8, y: from.y }, { x: to.x + 8, y: to.y });
  expect(await canvas.boundingBox(), "the view must not move under the pointer when the draft becomes unsaved").toEqual(frame);
  await expect(item(page, 0)).toHaveAttribute("aria-pressed", "true");
  await near("x", 5);
  await near("z", -2);
  await expect(coord(page, "y")).toHaveValue("0");
  await page.getByTestId("undo").click();
  await expect(coord(page, "x")).toHaveValue("2");
  await expect(coord(page, "z")).toHaveValue("3");

  // A wall item follows the pointer into the room, and settles on the wall it is brought close to.
  await drag(await at(4, -5.7), await at(1, -2));
  await expect(item(page, 5)).toHaveAttribute("aria-pressed", "true");
  await near("x", 1);
  await near("z", -2);
  await drag(await at(1, -2), await at(0, -5.45));
  await near("z", -5.7);
  await near("x", 0);
  await expect(page.getByTestId("field-yaw")).toHaveValue("180");

  // A click on the plan puts a new object on the floor of the open storey.
  await page.getByTestId("place-Goal").click();
  const spot = await at(3, 1);
  await page.mouse.click(spot.x, spot.y);
  await near("x", 3);
  await near("z", 1);
  await expect(coord(page, "y")).toHaveValue("0");
  await expect(page.locator(".se-badge")).toHaveCount(6);

  // Dragging the empty floor moves the plan, not an object.
  const before = await at(0, 0);
  const empty = await at(-3, 2);
  await drag(empty, { x: empty.x + 60, y: empty.y + 20 });
  expect((await at(0, 0)).x - before.x).toBeGreaterThan(40);

  await page.getByTestId("view-3d").click();
  await near("x", 3);
  await page.getByTestId("active-floor").click();
  await expect(page.getByRole("menuitemradio", { name: "Tất cả tầng" })).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(log.relevant()).toEqual([]);
});

test("gizmo drag: a world-space drag is stored as floor-local coordinates (inverse of the floor transform), one drag = one undo step; rotate writes a unit quaternion", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 3); // NPC on L2 at local (1, 0, 1)
  await page.getByTestId("tool-move").click();
  await expect.poll(() => page.evaluate(() => window.__fire3dEditorScene?.gizmoAttached())).toBe(true);
  expect(await page.evaluate(() => window.__fire3dEditorScene?.simulateDrag("object", 3, { x: 4, y: 3.75, z: 2 }))).toBe(true);
  await expect(coord(page, "x")).toHaveValue("4");
  await expect(coord(page, "y")).toHaveValue("0.25"); // GLB y 3.75 on a floor 3.5 m up
  await expect(coord(page, "z")).toHaveValue("2");
  await expect(page.getByTestId("glb-position")).toContainText("4, 3.75, 2 m");
  await expect(page.getByTestId("field-floor")).toHaveValue("L2");
  await page.getByTestId("undo").click(); // the whole drag is one history entry
  await expect(coord(page, "x")).toHaveValue("1");
  await expect(coord(page, "y")).toHaveValue("0");
  await expect(status(page)).toHaveText("Đã lưu");

  await page.getByTestId("tool-rotate").click();
  expect(await page.evaluate(() => window.__fire3dEditorScene?.simulateDrag("object", 3, { x: 1, y: 3.5, z: 1 }, 30))).toBe(true);
  await expect(page.getByTestId("field-yaw")).toHaveValue("30");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  const q = lastPut(mock).objects[3].placement.rotation as { x: number; y: number; z: number; w: number };
  expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 6);
  expect(q.y).toBeCloseTo(Math.sin(Math.PI / 12), 6);
  expect(lastPut(mock).objects[3].placement.position).toEqual({ x: 1, y: 0, z: 1 }); // rotating does not move the object
});

test("rotation: an untouched quaternion is saved bit for bit, typing degrees replaces it by a unit quaternion about the vertical axis", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 0);
  await expect(page.getByTestId("field-yaw")).toHaveValue("90");
  await coord(page, "z").fill("9");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(lastPut(mock).objects[0].placement.rotation).toEqual({ x: 0, y: 0.7071068, z: 0, w: 0.7071068 });
  expect(lastPut(mock).objects[0].placement.position).toEqual({ x: 2, y: 0, z: 9 });
  await page.getByTestId("field-yaw").fill("45");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  const q = lastPut(mock).objects[0].placement.rotation as { x: number; y: number; z: number; w: number };
  expect(q.x).toBe(0);
  expect(q.z).toBe(0);
  expect(q.y).toBeCloseTo(Math.sin(Math.PI / 8), 6);
  expect(q.w).toBeCloseTo(Math.cos(Math.PI / 8), 6);
  expect(Math.hypot(q.x, q.y, q.z, q.w)).toBeCloseTo(1, 6);
});

test("round trip: saving after one edit sends the BE fixture back with only that change; every other object and field is identical", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 2);
  await page.getByTestId("field-label").fill("Đám cháy");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  const expected = v1State() as { objects: Array<Record<string, unknown>> } & Record<string, unknown>;
  expected.objects[2] = { ...expected.objects[2], label: "Đám cháy" };
  expect(mock.puts[0].body).toEqual(expected);
  // an edit that is undone leaves nothing to save
  await openItem(page, 3);
  await page.getByTestId("field-label").fill("khác");
  await expect(status(page)).toHaveText("Chưa lưu");
  await page.getByTestId("undo").click();
  await expect(status(page)).toHaveText("Đã lưu");
  await expect(page.getByTestId("save")).toBeDisabled();
});

test("ReprocessRequired Geometry: guidance with a link to the IFC tab, placement locked, no model, no coordinates invented, no polling", async ({ page }) => {
  const mock = v1Mock({ previewKind: "reprocess", floorsStatus: "ReprocessRequired" });
  await openV1(page, mock, { waitModel: false });
  await expect(page.getByTestId("reprocess-guide").first()).toBeVisible();
  await expect(page.getByTestId("reprocess-link").first()).toHaveAttribute("href", `/workspace/buildings/${BUILDING_ID}?tab=ifc&revision=${REVISION_ID}`);
  await expect(page.getByTestId("place-Spawn")).toBeDisabled();
  await expect(page.getByTestId("place-Goal")).toBeDisabled();
  await expect(page.getByTestId("model-info")).toHaveCount(0);
  await expect(page.getByTestId("floors-empty")).toBeVisible();
  await openItem(page, 0);
  await expect(page.getByTestId("glb-position")).toContainText("Chưa tính được vị trí trong mô hình");
  await tab(page, "Khả dụng").click();
  await expect(kinds(page).locator('[data-kind="Spawn"]')).toContainText("xử lý lại IFC");
  await page.waitForTimeout(1200);
  expect(mock.previewCalls).toBe(1);
  expect(mock.puts).toHaveLength(0);
});

test("Geometry valid but the stored object is not confirmed (preview NotReady with data): objects can still be placed by floor coordinates", async ({ page }) => {
  const mock = v1Mock({ previewKind: "v1-no-url", state: emptyV1() });
  await openV1(page, mock, { waitModel: false });
  await expect(page.getByText("Mô hình 3D chưa sẵn sàng")).toBeVisible();
  await expect(page.getByTestId("place-Spawn")).toBeEnabled();
  await placeAtCentre(page, "Spawn");
  await expect(coord(page, "y")).toHaveValue("0");
  await expect(page.getByTestId("glb-position")).toContainText("0, 0, 0 m");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(lastPut(mock).objects[0].placement.position).toEqual({ x: 0, y: 0, z: 0 });
});

test("empty catalog: capability kinds are locked with configuration guidance, nothing is seeded; kinds without capability still work", async ({ page }) => {
  const mock = v1Mock({ state: emptyV1(), catalog: [] });
  await openV1(page, mock);
  await expect(page.getByTestId("place-Hazard")).toBeDisabled();
  await expect(page.getByTestId("place-Npc")).toBeDisabled();
  await expect(page.getByTestId("place-Equipment")).toBeDisabled();
  await expect(page.getByTestId("place-Hazard")).toBeDisabled();
  await expect(page.getByTestId("place-Spawn")).toBeEnabled();
  await expect(page.getByTestId("place-Goal")).toBeEnabled();
  await tab(page, "Khả dụng").click();
  await expect(kinds(page).locator('[data-kind="Hazard"]')).toHaveAttribute("data-state", "no-capability");
  await expect(kinds(page).locator('[data-kind="Hazard"]')).toContainText("Chưa có phiên bản ứng dụng nào được công bố");
  await expect(kinds(page).locator('[data-kind="Spawn"]')).toHaveAttribute("data-state", "ready");
  await tab(page, "Kịch bản").click();
  await expect(page.getByTestId("runtime-empty")).toContainText("không tự tạo");
  await expect(page.getByTestId("field-runtime")).toHaveCount(0);
});

test("runtime without a capability for a kind: the object form names the runtime and offers no seeded option", async ({ page }) => {
  const onlyFire = [{ ...SAMPLE_RUNTIME_CATALOG[0], capabilities: ["fire.source"], capabilityContracts: { "fire.source": SAMPLE_RUNTIME_CATALOG[0].capabilityContracts["fire.source"] } }];
  const mock = v1Mock({ catalog: onlyFire });
  await openV1(page, mock);
  await openItem(page, 3); // the NPC of the fixture
  await expect(page.getByTestId("no-capability")).toContainText("chưa hỗ trợ người trong tòa nhà");
  await expect(page.getByTestId("field-capability")).toHaveCount(0);
  await tab(page, "Khả dụng").click();
  await expect(kinds(page).locator('[data-kind="Npc"]')).toHaveAttribute("data-state", "no-capability");
  await expect(kinds(page).locator('[data-kind="Hazard"]')).toHaveAttribute("data-state", "ready");
});

test("wrong parameter: advisory error in the form, validate-state sends the unsaved body and the server issue lands on the right object and field", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 2);
  await page.getByTestId("param-intensity").fill("99");
  await expect(page.getByTestId("capability-field")).toContainText("Phải từ 0 đến 10.");
  await expect(status(page)).toHaveText("Chưa lưu");
  mock.validateState.issues = (body) => {
    const objects = body.objects as Array<{ id: string; parameters?: { intensity?: number } }>;
    const index = objects.findIndex((object) => (object.parameters?.intensity ?? 0) > 10);
    return index < 0 ? [] : [{ code: "PARAMETER_OUT_OF_RANGE", path: `$.objects[${index}].parameters.intensity`, message: "Parameter is outside the capability contract range." }, { code: "FIELD_REQUIRED", path: "$.rubric.criteria[0]", message: "Criterion is incomplete (server)." }];
  };
  await openItem(page, 0); // select something else: the issue must bring the author back to the hazard
  await page.getByTestId("validate").click();
  await expect(page.getByTestId("server-report")).toContainText("Hệ thống báo 2 vấn đề");
  // the request body is the UNSAVED document: it contains the typed 99 and nothing was stored
  expect(mock.validateStateCalls).toHaveLength(1);
  expect((mock.validateStateCalls[0].body.objects as Array<{ parameters?: { intensity?: number } }>)[2].parameters?.intensity).toBe(99);
  expect(mock.puts).toHaveLength(0);
  expect(mock.validateCalls).toBe(0);
  await page.locator('[data-testid="issue-item"][data-path="$.objects[2].parameters.intensity"]').click();
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Hazard");
  await expect(page.getByTestId("param-intensity")).toHaveValue("99");
  await expect(page.getByTestId("capability-field")).toContainText("Parameter is outside the capability contract range.");
  await expect(item(page, 2).locator(".se-flag")).toBeVisible();
  // a rubric issue goes to the scenario tab, on its criterion
  await page.getByTestId("tab-issues").click();
  await page.locator('[data-testid="issue-item"][data-path="$.rubric.criteria[0]"]').click();
  await expect(page.getByTestId("criterion-0")).toContainText("Criterion is incomplete (server).");
});

test("a validate result belongs to the content that was sent: any later edit marks it stale and unmaps it; a different stateHash is rejected", async ({ page }) => {
  const mock = v1Mock({ validateState: { issues: [], delayMs: 700 } });
  await openV1(page, mock);
  await tab(page, "Kiểm tra").click();
  await page.getByTestId("validate-inline").click();
  // keep editing while the request is in flight: the edit is not lost and the answer arrives already stale
  await tab(page, "Kịch bản").click();
  await page.getByTestId("field-name").fill("Sơ tán tầng 1 (sửa lúc đang kiểm tra)");
  await tab(page, "Kiểm tra").click();
  await expect(page.getByTestId("report-stale")).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId("server-report")).toHaveAttribute("data-stale", "true");
  await expect(status(page)).toHaveText("Chưa lưu");
  await expect(page.getByRole("heading", { name: /sửa lúc đang kiểm tra/ })).toBeVisible();
  // validating again gives a current result for the new content
  mock.validateState.delayMs = 0;
  await page.getByTestId("validate-inline").click();
  await expect(page.getByTestId("server-report")).toHaveAttribute("data-stale", "false");
  await expect(page.getByTestId("server-report")).toContainText("Hệ thống xác nhận nội dung hiện tại hợp lệ");
  expect(mock.validateStateCalls).toHaveLength(2);
  expect(mock.validateStateCalls[0].body.name).toBe("Sơ tán tầng 1");
  expect(mock.validateStateCalls[1].body.name).toBe("Sơ tán tầng 1 (sửa lúc đang kiểm tra)");
  // editing again makes the confirmed result stale
  await tab(page, "Kịch bản").click();
  await page.getByTestId("field-time-limit").fill("601");
  await tab(page, "Kiểm tra").click();
  await expect(page.getByTestId("report-stale")).toBeVisible();
  // a hash that does not match what was sent is not applied
  mock.validateState.hashOverride = "0".repeat(64);
  await page.getByTestId("validate-inline").click();
  await expect(page.getByText("không khớp nội dung đã gửi")).toBeVisible();
});

test("PUT refused with 422 EDITOR_SCHEMA_INVALID: content is kept, the server's issues attach to the object they name", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 4);
  await page.getByTestId("field-label").fill("Cửa bị chặn");
  mock.putProblems = [{ status: 422, body: { code: "EDITOR_SCHEMA_INVALID", title: "Draft state does not satisfy fet3d.editor/1.", issues: [{ code: "STRING_FORMAT_INVALID", path: "$.objects[4].label", message: "Server: nhãn không hợp lệ." }] } }];
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Lỗi khi lưu");
  await expect(page.getByText("Hệ thống chưa nhận nội dung bản nháp")).toBeVisible();
  await expect(page.getByTestId("field-label")).toHaveValue("Cửa bị chặn");
  await expect(page.getByTestId("object-form")).toContainText("Server: nhãn không hợp lệ.");
  expect(mock.puts).toHaveLength(0);
  // the author edits on; the stale server issue no longer marks the object
  await page.getByTestId("field-label").fill("Cửa bị chặn 2");
  await expect(page.getByTestId("object-form")).not.toContainText("Server: nhãn không hợp lệ.");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(lastPut(mock).objects[4].label).toBe("Cửa bị chặn 2");
});

test("other PUT answers: 400 EDITOR_JSON_MALFORMED, 422 EDITOR_SCHEMA_VERSION_UNSUPPORTED and 428 are reported by code and the content stays", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 0);
  await page.getByTestId("field-label").fill("Phòng 101A");
  for (const [answer, text] of [
    [{ status: 400, body: { code: "EDITOR_JSON_MALFORMED", title: "Malformed" } }, "Hệ thống không đọc được nội dung đã gửi"],
    [{ status: 422, body: { code: "EDITOR_SCHEMA_VERSION_UNSUPPORTED", title: "Unsupported" } }, "Hệ thống chưa hỗ trợ định dạng của bản nháp này"],
    [{ status: 428, body: { code: "PRECONDITION_REQUIRED", title: "If-Match is required." } }, "Bản nháp cần tải lại trước khi lưu"],
  ] as const) {
    mock.putProblems = [answer];
    await page.getByTestId("save").click();
    await expect(page.getByText(text).first()).toBeVisible();
    await expect(status(page)).toHaveText("Lỗi khi lưu");
    await expect(page.getByTestId("field-label")).toHaveValue("Phòng 101A");
  }
  expect(mock.puts).toHaveLength(0);
});

test("412 keeps the typed content, compares field by field and merges only what the author chooses; nothing is written without a save", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await tab(page, "Kịch bản").click();
  await page.getByTestId("field-name").fill("Tên của tôi");
  // someone else changed the time limit and the first objective since this tab loaded
  mock.putStatus = [412];
  mock.version = 60;
  mock.state = { ...v1State(), timeLimitSeconds: 900, learningObjectives: ["Mục tiêu của họ"] };
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Xung đột");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByTestId("load-theirs").click();
  await expect(page.getByTestId("merge-list")).toContainText("Thời gian tối đa");
  await expect(page.getByTestId("merge-list")).toContainText("Tên kịch bản");
  await page.getByTestId("apply-merge").click();
  await expect(status(page)).toHaveText("Chưa lưu");
  await expect(page.getByTestId("field-time-limit")).toHaveValue("900"); // taken from the server (only they changed it)
  await expect(page.getByTestId("field-name")).toHaveValue("Tên của tôi"); // kept (only I changed it)
  expect(mock.puts).toHaveLength(0);
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(mock.puts[0].ifMatch).toBe('"60"');
  expect(mock.puts[0].body).toMatchObject({ name: "Tên của tôi", timeLimitSeconds: 900, learningObjectives: ["Mục tiêu của họ"] });
});

test("edits made while a save is in flight are not lost: the save sends what was typed before, the later edit stays dirty and goes out next", async ({ page }) => {
  const mock = v1Mock({ putDelayMs: 800 });
  await openV1(page, mock);
  await openItem(page, 0);
  await page.getByTestId("field-label").fill("Lần một");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đang lưu…");
  await page.getByTestId("field-label").fill("Lần hai");
  await expect(status(page)).toHaveText("Chưa lưu", { timeout: 5000 });
  expect(lastPut(mock).objects[0].label).toBe("Lần một");
  await expect(page.getByTestId("field-label")).toHaveValue("Lần hai");
  mock.putDelayMs = 0;
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(mock.puts).toHaveLength(2);
  expect(mock.puts[1].ifMatch).toBe('"52"');
  expect(lastPut(mock).objects[0].label).toBe("Lần hai");
});

test("a body the server would refuse is not sent: save is locked with the reason until the structure is valid", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await tab(page, "Kịch bản").click();
  await page.getByTestId("field-time-limit").fill("1.5");
  await expect(status(page)).toHaveText("Chưa hợp lệ để lưu");
  await expect(page.getByTestId("save")).toBeDisabled();
  await page.getByTestId("tab-issues").click();
  await expect(page.getByTestId("shape-problems")).toContainText("Chưa thể lưu: 1 lỗi cấu trúc");
  await expect(page.getByTestId("shape-problems")).toContainText("INTEGER_INVALID");
  await page.getByTestId("shape-problems").getByTestId("issue-item").click(); // jumps to the field
  await expect(page.getByTestId("field-time-limit")).toBeVisible();
  await page.getByTestId("field-time-limit").fill("601");
  await expect(status(page)).toHaveText("Chưa lưu");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(mock.rejected).toHaveLength(0);
});

test("the pinned Geometry differs from the revision's current artifact: banner, and re-pinning is an explicit undoable edit", async ({ page }) => {
  const stale = { artifactId: "11111111-2222-4333-8444-555555555555", sha256Hash: "c".repeat(64) };
  const mock = v1Mock({ state: { ...v1State(), geometry: stale } });
  await openV1(page, mock);
  await expect(page.getByText("Mô hình 3D của bản IFC đã đổi sau khi bản nháp được gắn")).toBeVisible();
  await tab(page, "Mô hình").click();
  await expect(page.getByTestId("geometry-panel")).toContainText("Khác bản hiện tại");
  await page.getByTestId("repin-geometry").click();
  await expect(status(page)).toHaveText("Chưa lưu");
  await expect(page.getByText("Mô hình 3D của bản IFC đã đổi sau khi bản nháp được gắn")).toHaveCount(0);
  await page.getByTestId("undo").click();
  await expect(page.getByText("Mô hình 3D của bản IFC đã đổi sau khi bản nháp được gắn")).toBeVisible();
  await page.getByTestId("redo").click();
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(lastPut(mock).geometry).toEqual({ artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH });
});

test("a wall picked on the model can be used as the anchor of an object on the same floor (the pick is matched through the semantic mapping)", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await chooseFloor(page, /Tầng trệt/);
  await openItem(page, 4); // blocked element on L1, anchored to door_102
  const point = await page.evaluate(() => window.__fire3dEditorScene?.projectNode("Floor_0_WallN"));
  expect(point).toBeTruthy();
  await page.mouse.click(point!.x, point!.y); // empty click on the model: reports the node under the pointer
  await expect(page.locator(".se-pick")).toHaveAttribute("data-node", "Floor_0_WallN");
  await openItem(page, 4);
  await expect(page.getByTestId("use-picked-anchor")).toContainText("tường 1");
  await page.getByTestId("use-picked-anchor").click();
  await expect(page.getByTestId("field-anchor")).toHaveAttribute("data-selected-value", gid("4wallN"));
  await expect(page.getByTestId("field-anchor")).toHaveText("Tường 1");
  // a node of another floor is recognised but refused as an anchor for this floor
  const other = await page.evaluate(() => window.__fire3dEditorScene?.projectNode("Floor_1_WallN"));
  await chooseFloor(page, "Tất cả");
  await page.mouse.click(other!.x, other!.y);
  await expect(page.locator(".se-pick")).toHaveAttribute("data-node", "Floor_1_WallN");
  await openItem(page, 4);
  await expect(page.getByTestId("anchor-field")).toContainText("nằm ở tầng khác");
});

test("object ids are unique: a duplicate id is flagged on the second object and blocks saving", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 1);
  await page.getByTestId("field-id").fill("spawn-1");
  await expect(page.getByTestId("object-form")).toContainText("Mã đối tượng phải duy nhất");
  await expect(page.getByTestId("save")).toBeDisabled();
  await page.getByTestId("field-id").fill("goal-exit-2");
  await expect(page.getByTestId("save")).toBeEnabled();
});

test("empty draft ({}): the first PUT is a document that declares schemaVersion with the pin, and only on request", async ({ page }) => {
  const mock = v1Mock({ createdDraftId: NEW_DRAFT_ID, newDraft: { version: 1, state: {} } });
  await installEditorMocks(page, mock);
  await page.goto(NEW_EDITOR_URL);
  await expect(page.getByTestId("empty-draft")).toBeVisible();
  expect(mock.puts).toHaveLength(0);
  await page.getByTestId("initialize-draft").click();
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
  expect(mock.puts).toHaveLength(1);
  expect(mock.puts[0].body).toEqual({ name: "Thoát hiểm tầng một", schemaVersion: "fet3d.editor/1", geometry: { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH } });
  expect(mock.puts[0].ifMatch).toBe('"1"');
});

test("empty draft with ReprocessRequired Geometry: initialization is locked and explained", async ({ page }) => {
  const mock = v1Mock({ newDraft: { version: 1, state: {} }, floorsStatus: "ReprocessRequired" });
  await installEditorMocks(page, mock);
  await page.goto(NEW_EDITOR_URL);
  await expect(page.getByTestId("reprocess-guide")).toBeVisible();
  await expect(page.getByTestId("initialize-draft")).toBeDisabled();
  expect(mock.puts).toHaveLength(0);
});

test("a schemaVersion the editor does not know is shown read-only: nothing is written", async ({ page }) => {
  const mock = v1Mock({ state: { schemaVersion: "fet3d.editor/2", objects: [] } });
  await installEditorMocks(page, mock);
  await page.goto(EDITOR_URL);
  await expect(page.getByRole("heading", { name: "Bản nháp dùng định dạng chưa được hỗ trợ" })).toBeVisible();
  await expect(page.getByText("Nội dung không bị thay đổi.")).toBeVisible();
  expect(mock.puts).toHaveLength(0);
});

test("legacy draft: banner, edits stay in the old shape and no v1 PUT ever reaches it; a NEW v1 draft is created with the pin and only the chosen non-spatial fields", async ({ page }) => {
  const original = sampleDraftState();
  const mock = v1Mock({ state: original, createdDraftId: NEW_DRAFT_ID, previewKind: "legacy" });
  const log = watchConsole(page);
  await installEditorMocks(page, mock);
  await page.goto(EDITOR_URL);
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "legacy");
  await expect(page.getByTestId("legacy-banner")).toContainText("không được tự chuyển đổi");
  await expect(page.getByTestId("model-info")).toBeVisible({ timeout: 20_000 });

  await page.getByTestId("create-v1-draft").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Không sao chép vị trí");
  await expect(dialog.getByTestId("carry-rubric")).toHaveCount(0); // the old rubric schema_version is not "1": it must be re-entered
  await dialog.getByTestId("carry-learnerInstructions").check();
  await dialog.getByTestId("carry-timeLimitSeconds").check();
  await dialog.getByTestId("confirm-create-v1").click();
  await expect(dialog.getByTestId("open-new-draft")).toBeVisible();

  expect(mock.createDraftCalls).toHaveLength(1);
  expect(mock.createDraftCalls[0].key).toBeTruthy();
  expect(mock.puts).toHaveLength(1);
  expect(mock.puts[0]).toMatchObject({ draftId: NEW_DRAFT_ID, ifMatch: '"1"' });
  expect(mock.puts[0].body).toEqual({ name: "Thoát hiểm tầng một", learnerInstructions: original.learnerInstructions, timeLimitSeconds: 300, schemaVersion: "fet3d.editor/1", geometry: { artifactId: ARTIFACT_ID, sha256Hash: GEOMETRY_HASH } });
  expect(JSON.stringify(mock.puts[0].body)).not.toMatch(/spawnPoints|hazards|"x"|"rotation"/);
  expect(mock.state).toEqual(original); // the legacy draft was neither converted nor overwritten
  await dialog.getByTestId("open-new-draft").click();
  await expect(page).toHaveURL(new RegExp(`draft=${NEW_DRAFT_ID}`));
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "v1");
  await tab(page, "Kịch bản").click();
  await expect(page.getByTestId("learner-instructions")).toHaveValue(String(original.learnerInstructions));
  await expect(listed(page, "spawn")).toHaveCount(0);
  expect(log.relevant()).toEqual([]);
});

test("legacy draft with ReprocessRequired Geometry: it stays editable in the old shape, creating a v1 draft is locked", async ({ page }) => {
  const mock = v1Mock({ state: sampleDraftState(), previewKind: "reprocess", floorsStatus: "ReprocessRequired" });
  await installEditorMocks(page, mock);
  await page.goto(EDITOR_URL);
  await expect(page.getByTestId("scenario-editor")).toHaveAttribute("data-draft-mode", "legacy");
  await expect(page.getByTestId("reprocess-guide").first()).toBeVisible();
  await expect(page.getByTestId("create-v1-draft")).toBeDisabled();
  await page.getByTestId("add-spawn").click();
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  expect(mock.puts).toHaveLength(1);
  expect((mock.puts[0].body as Record<string, unknown>).schemaVersion).toBeUndefined();
  expect(mock.createDraftCalls).toHaveLength(0);
});

test("WebGL resources of the v1 editor are released on unmount (renderer.info.memory back to 0), repeatedly", async ({ page }) => {
  const mock = v1Mock();
  const log = await openV1(page, mock);
  for (let round = 0; round < 2; round++) {
    await page.getByRole("link", { name: "Kịch bản", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace/buildings/${BUILDING_ID}/scenarios$`));
    await expect.poll(() => page.evaluate(() => window.__fire3dEditorScene === undefined)).toBe(true);
    await page.goBack();
    await expect(page.getByTestId("model-info")).toBeVisible({ timeout: 20_000 });
  }
  const disposals = await page.evaluate(() => (window.__fire3dEditorLog ?? []).filter((entry) => entry.event === "dispose"));
  expect(disposals).toHaveLength(2);
  for (const entry of disposals) { expect(entry.geometries).toBe(0); expect(entry.textures).toBe(0); }
  expect(log.relevant()).toEqual([]);
});

test("unsaved v1 work is protected: Back/links ask first and saving clears the warning", async ({ page }) => {
  const mock = v1Mock();
  await openV1(page, mock);
  await openItem(page, 0);
  await page.getByTestId("field-label").fill("Chưa lưu");
  await page.getByRole("link", { name: "Hồ sơ tổ chức", exact: true }).click();
  await expect(page.getByTestId("leave-stay")).toBeVisible();
  await page.getByTestId("leave-stay").click();
  await expect(page.getByTestId("field-label")).toHaveValue("Chưa lưu");
  await page.getByTestId("save").click();
  await expect(status(page)).toHaveText("Đã lưu");
  await page.getByRole("link", { name: "Hồ sơ tổ chức", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace\/profile$/);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 375]) {
    test(`v1 layout ${width}px ${theme}: no horizontal overflow on any panel (screenshots)`, async ({ page }, testInfo) => {
      const mock = v1Mock({ validateState: { issues: [{ code: "PARAMETER_OUT_OF_RANGE", path: "$.objects[2].parameters.intensity", message: "Parameter is outside the capability contract range." }] } });
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 375 ? 780 : 900 });
      const log = await openV1(page, mock, { theme });
      const mobile = width === 375;
      const props = () => (mobile ? page.getByRole("navigation", { name: "Phần của trình soạn thảo" }).getByRole("button", { name: /Thuộc tính/ }).click() : Promise.resolve());
      await page.waitForTimeout(400);
      await noOverflow(page, width);
      await page.screenshot({ path: testInfo.outputPath(`v1-${width}-${theme}-model.png`) });
      if (mobile) {
        await page.getByRole("navigation", { name: "Phần của trình soạn thảo" }).getByRole("button", { name: "Đối tượng" }).click();
        await noOverflow(page, width);
        await page.screenshot({ path: testInfo.outputPath(`v1-${width}-${theme}-objects.png`), fullPage: true });
        await openItem(page, 2);
      } else {
        await openItem(page, 2);
      }
      await props();
      await noOverflow(page, width);
      await page.screenshot({ path: testInfo.outputPath(`v1-${width}-${theme}-object.png`), fullPage: mobile });
      for (const name of ["Kịch bản", "Mô hình", "Khả dụng"]) {
        await tab(page, name).click();
        await noOverflow(page, width);
        await page.screenshot({ path: testInfo.outputPath(`v1-${width}-${theme}-${name}.png`), fullPage: mobile });
      }
      await page.getByTestId("validate").click();
      await expect(page.getByTestId("server-report")).toContainText("Hệ thống báo 1 vấn đề");
      await noOverflow(page, width);
      await page.screenshot({ path: testInfo.outputPath(`v1-${width}-${theme}-issues.png`), fullPage: mobile });
      const validate = page.getByTestId("validate-inline");
      const box = await validate.evaluate((node) => { const button = node.getBoundingClientRect(); const panel = node.closest(".se-form")!.getBoundingClientRect(); return { height: button.height >= 44, inside: button.left >= panel.left - 1 && button.right <= panel.right + 1 }; });
      expect(box).toEqual({ height: true, inside: true });
      await expect(page.locator(".ops-theme")).toHaveAttribute("data-resolved-theme", theme);
      expect(log.relevant()).toEqual([]);
    });
  }
}

test("the scene draws the real device with a pointing symbol, and the panel sums up what is placed", async ({ page }) => {
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  state.objects[5] = { ...state.objects[5], capability: { id: "extinguisher.portable", version: "1.0.0" }, parameters: undefined };
  const log = await openV1(page, v1Mock({ state }));
  await expect.poll(() => page.evaluate(() => window.__fire3dEditorScene?.markerModel("object", 5))).toBe(true);

  const placed = page.getByTestId("placed-objects");
  await expect(placed.getByTestId("placed-equipment")).toContainText("1");
  await expect(placed.getByTestId("placed-exit")).toBeDisabled(); // nothing to select yet
  await expect(item(page, 5)).toBeHidden();
  await placed.getByTestId("placed-equipment").click();
  await expect(placed.getByTestId("placed-equipment")).toHaveAttribute("aria-expanded", "true");
  await item(page, 5).click();
  await expect(item(page, 5)).toHaveAttribute("aria-pressed", "true");

  const selected = page.getByRole("region", { name: "Đang chọn" });
  await expect(selected).toContainText("Bình chữa cháy xách tay");
  await expect(selected.locator("img")).toHaveJSProperty("complete", true);
  expect(await selected.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await selected.getByTestId("show-object").click();
  const badge = page.locator('.se-badge[data-key="object:5"]');
  await expect(badge).toHaveAttribute("data-selected", "true");
  await expect(badge).toHaveCSS("visibility", "visible");
  // The arrow of the symbol ends on the top of the device; the page rounds its place to a part of a pixel.
  const anchor = await page.evaluate(() => window.__fire3dEditorScene?.project("object", 5));
  const tip = await badge.boundingBox();
  expect(Math.abs((tip?.x ?? 0) - (anchor?.x ?? 0))).toBeLessThan(6);
  expect(tip?.y ?? 0).toBeLessThan((anchor?.y ?? 0) + 1);
  expect(log.relevant()).toEqual([]);
});

test("a device whose model cannot be loaded keeps its plain symbol", async ({ page }) => {
  const state = v1State() as { objects: Array<Record<string, any>> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  state.objects[5] = { ...state.objects[5], capability: { id: "extinguisher.portable", version: "1.0.0" }, parameters: undefined };
  await page.route("**/models/equipment/*.glb", (route) => route.fulfill({ status: 404 }));
  await openV1(page, v1Mock({ state }));
  await openItem(page, 5);
  await expect(page.getByRole("region", { name: "Đang chọn" })).toBeVisible();
  expect(await page.evaluate(() => window.__fire3dEditorScene?.markerModel("object", 5))).toBe(false);
  expect(await page.evaluate(() => window.__fire3dEditorScene?.markerShape("object", 5))).not.toBe("");
});

test("the viewport takes most of the page: the menu starts folded only here, no left column, and hiding the properties widens it further", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const log = await openV1(page, v1Mock());
  const width = async () => (await page.locator(".se-stage").boundingBox())!.width;
  await expect(page.locator(".ops-shell")).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".se-left")).toHaveCount(0);
  await expect.poll(width).toBeGreaterThan(940);
  // Every tab is whole, and the AI button covers neither the properties nor the placing bar.
  const panel = (await page.locator("#editor-properties").boundingBox())!;
  for (const tabButton of await page.locator("#editor-properties [role='tab']").all()) {
    const frame = (await tabButton.boundingBox())!;
    expect(frame.x).toBeGreaterThanOrEqual(panel.x);
    expect(frame.x + frame.width).toBeLessThanOrEqual(panel.x + panel.width);
    expect(await tabButton.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  const ai = page.getByTestId("ai-bubble-button");
  await expect(page.locator(".ops-topbar").getByTestId("ai-bubble-button")).toBeVisible();
  await ai.click({ trial: true });
  await expect(page.locator(".se-float-place")).toBeVisible();

  await page.getByRole("button", { name: "Thu gọn bảng thuộc tính" }).click();
  await expect.poll(width).toBeGreaterThan(1290);
  await page.getByRole("button", { name: "Mở rộng thanh bên" }).click();
  await expect(page.locator(".ops-shell")).toHaveAttribute("data-collapsed", "false");
  await page.getByRole("button", { name: "Thu gọn thanh bên" }).click();
  await expect(page.locator(".ops-shell")).toHaveAttribute("data-collapsed", "true");

  // The choice made for the other pages is untouched.
  await page.getByRole("link", { name: "Hồ sơ tổ chức", exact: true }).click();
  await expect(page).toHaveURL(/\/workspace\/profile$/);
  await expect(page.locator(".ops-shell")).toHaveAttribute("data-collapsed", "false");
  expect(log.relevant()).toEqual([]);
});

test("placing from the keyboard: Enter arms a kind and Enter again puts it at the centre; a mouse click only arms it", async ({ page }) => {
  await openV1(page, v1Mock());
  const button = page.getByTestId("place-Spawn");
  await button.click();
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(listed(page, "spawn")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(listed(page, "spawn")).toHaveCount(2);
  await expect(page.getByTestId("object-form")).toHaveAttribute("data-kind", "Spawn");
  await page.getByTestId("undo").click();
  await expect(listed(page, "spawn")).toHaveCount(1);
});
