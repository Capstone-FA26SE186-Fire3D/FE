import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Box3, Vector3 } from "three";
import { floorParts, type PictureElement } from "../../src/features/model-thumbnails/render-picture";
import { scenarioFloor } from "../../src/features/scenarios/scenario-place";
import { buildFixtureGlb } from "../fixtures/scenario-editor/fixture-building";
import { v1Preview } from "../fixtures/scenario-editor/v1-fixtures";
import { EXPOSED } from "./api-headers";

/** EVIDENCE LEVEL: mock. API answers are routes; the GLB is the hand-built fixture, drawn with software WebGL. */
const state = JSON.parse(readFileSync(join(process.cwd(), "tests", "fixtures", "scenario-editor", "v1", "scenario-state.valid.json"), "utf8")) as unknown;
const pageOf = (items: unknown[]) => ({ items, totalCount: items.length, page: 1, pageSize: 20 });
const building = { id: "building-1", name: "Chung cư Hòa Bình", buildingType: "Apartment", totalFloors: 3, isActive: true, organizationId: "org-1", createdAt: "2026-10-05T00:00:00Z", updatedAt: "2026-10-05T00:00:00Z", location: null, contact: null };
const scenario = { id: "sc-1", buildingId: "building-1", organizationId: "org-1", name: "Cháy căn hộ tầng 2", createdAt: "2026-10-05T00:00:00Z", latestVersionId: "v-7", latestVersionNumber: 7 };

async function workspace(page: Page, options: { recent?: boolean; preview?: unknown } = {}) {
  let modelDownloads = 0;
  await page.addInitScript((recent) => {
    sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify({ accessToken: "a", refreshToken: "r" }));
    localStorage.setItem("fire3d-org-tour", "done");
    if (recent) localStorage.setItem("fire3d-recent-buildings", JSON.stringify([{ id: "building-1", name: "Tên cũ", scenarioId: "sc-1" }]));
  }, options.recent ?? false);
  await page.route("**/api/**", (route) => route.fulfill({ status: 404, json: { title: "Not found", code: "NOT_FOUND" } }));
  const json = (url: string, body: unknown) => page.route(url, (route) => route.fulfill({ json: body, headers: { ...EXPOSED, ETag: '"1"' } }));
  await json("**/api/auth/me", { id: "owner", email: "owner@fire3d.test", fullName: "Nguyễn Văn A", username: "a", role: 1, organizationId: "org-1", profileRevision: 1 });
  await json("**/api/buildings?*", pageOf([building]));
  await json("**/api/buildings/building-1", building);
  await json("**/api/buildings/building-1/revisions?*", pageOf([{ id: "rev-1", buildingId: "building-1", versionLabel: "v1", status: "ReadyForScenario", createdAt: "2026-10-05T00:00:00Z" }]));
  await json("**/api/buildings/building-1/scenarios?*", pageOf([scenario, { ...scenario, id: "sc-2", name: "Tránh khói cầu thang" }]));
  await json("**/api/releases?*", pageOf([]));
  await json("**/api/scenarios/sc-1", scenario);
  await json("**/api/scenarios/sc-1/versions?*", pageOf([{ id: "v-7", scenarioId: "sc-1", buildingId: "building-1", revisionId: "rev-1", versionNumber: 7, reviewStatus: "Submitted" }]));
  await json("**/api/scenario-versions/v-7", { id: "v-7", scenarioId: "sc-1", buildingId: "building-1", revisionId: "rev-1", versionNumber: 7, stateSnapshot: state });
  await json("**/api/scenarios/sc-2/versions?*", pageOf([]));
  await json("**/api/scenarios/sc-2/drafts?*", pageOf([{ id: "draft-2", scenarioId: "sc-2", revisionId: "rev-1", version: 1 }]));
  await json("**/api/scenario-drafts/draft-2", { id: "draft-2", scenarioId: "sc-2", revisionId: "rev-1", version: 1, state });
  await json("**/api/buildings/building-1/editor-preview?*", options.preview ?? v1Preview({ downloadUrl: "https://models.fire3d.test/building.glb" }));
  await page.route("https://models.fire3d.test/**", (route) => { modelDownloads += 1; return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "model/gltf-binary" }, body: buildFixtureGlb() }); });
  return { downloads: () => modelDownloads };
}

test("scenario rows show a picture of their storey, and one model download serves every row and later visits", async ({ page }) => {
  const model = await workspace(page);
  await page.goto("/workspace/buildings/building-1?tab=scenarios");
  const table = page.getByTestId("scenarios-table");
  await expect(table.getByRole("heading", { name: "2 kịch bản" })).toBeVisible();
  await expect(table.locator('[data-testid="model-picture"][data-state="ready"] img')).toHaveCount(2);
  await expect(table.locator('tr[data-row-id="sc-1"]')).toContainText("v7 · Chờ thẩm định");
  await expect(table.locator('tr[data-row-id="sc-2"]')).toContainText("Bản nháp");
  const first = model.downloads();
  expect(first).toBeLessThanOrEqual(1);
  await page.reload();
  await expect(table.locator('[data-testid="model-picture"][data-state="ready"] img')).toHaveCount(2);
  expect(model.downloads()).toBe(first);
});

test("a revision without a usable model keeps the plain symbol", async ({ page }) => {
  const model = await workspace(page, { preview: v1Preview({ status: "NotReady", artifactId: null, sha256Hash: null, downloadUrl: null, floors: null, coordinateTransform: null }) });
  await page.goto("/workspace/buildings/building-1?tab=scenarios");
  await expect(page.locator('[data-testid="model-picture"][data-state="none"]')).toHaveCount(2);
  expect(model.downloads()).toBe(0);
});

test("the list opens with the last building and scenario, and one box finds both kinds", async ({ page }) => {
  await workspace(page, { recent: true });
  await page.goto("/workspace/buildings");
  await expect(page.getByText("1 công trình", { exact: true })).toBeVisible();
  const recent = page.getByTestId("recent-building");
  await expect(recent.getByRole("heading", { name: "Chung cư Hòa Bình" })).toBeVisible(); // the server's name, not the remembered one
  await expect(recent).toContainText("Cháy căn hộ tầng 2 · v7");
  await expect(recent.getByRole("link", { name: "Chơi thử" })).toHaveAttribute("href", "/workspace/buildings/building-1/scenarios/sc-1/versions?version=v-7&tab=preview");
  await expect(recent.locator("img")).toBeVisible();

  await page.getByPlaceholder("Tìm công trình hoặc kịch bản").fill("khoi cau");
  const matches = page.getByTestId("scenario-matches");
  await expect(matches.getByRole("link")).toHaveCount(1);
  await expect(matches.getByRole("link", { name: /Tránh khói cầu thang/ })).toHaveAttribute("href", "/workspace/buildings/building-1/scenarios/sc-2/versions");
});

test("a remembered building this account cannot read is not shown", async ({ page }) => {
  await workspace(page, { recent: true });
  await page.route("**/api/buildings/building-1", (route) => route.fulfill({ status: 403, json: { title: "Forbidden" } }));
  await page.goto("/workspace/buildings");
  await expect(page.getByTestId("buildings-table")).toContainText("Chung cư Hòa Bình");
  await expect(page.getByTestId("recent-building")).toHaveCount(0);
});

test("a storey keeps its own walls and floor, never the roof above it", () => {
  const box = (y0: number, y1: number) => new Box3(new Vector3(0, y0, 0), new Vector3(5, y1, 5));
  const boxes: Record<string, Box3> = { w1: box(2.7, 5), w2: box(2.7, 5), w3: box(2.7, 5), floor: box(2.5, 2.7), slope: box(3, 6), beam: box(4, 4.2), below: box(0, 2.5) };
  const element = (nodeId: string, semanticType: string, floorId = "L2"): PictureElement => ({ nodeId, semanticType, floorId });
  const elements = [element("w1", "IfcWall"), element("w2", "IfcWall"), element("w3", "IfcWallStandardCase"), element("floor", "IfcSlab", "L1"), element("slope", "IfcSlab"), element("beam", "IfcMember"), element("below", "IfcWall", "L1")];
  const floor = { id: "L2", elevation: 2.7, next: null };
  const boundsOf = (id: string) => boxes[id] ?? null;
  expect([...(floorParts(elements, floor, boundsOf) ?? [])].sort()).toEqual(["floor", "w1", "w2", "w3"]);
  // A roof level has no storey to look into: the whole building is drawn instead.
  expect(floorParts(elements.filter((item) => item.nodeId !== "floor"), floor, boundsOf)).toBeNull();
});

test("a scenario plays where its fire starts", () => {
  const object = (kind: string, floorId: string) => ({ id: kind, kind, placement: { floorId, position: { x: 0, y: 0, z: 0 } } });
  expect(scenarioFloor({ objects: [object("Spawn", "L3"), object("Hazard", "L2")] })).toBe("L2");
  expect(scenarioFloor({ objects: [object("Spawn", "L3")] })).toBe("L3");
  expect(scenarioFloor({})).toBeNull();
});
