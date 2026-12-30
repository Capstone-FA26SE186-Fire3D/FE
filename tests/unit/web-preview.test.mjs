import { test } from "node:test";
import assert from "node:assert/strict";
import { canMove } from "../../src/features/scenarios/web-preview/route.ts";
import { buildGame, open, STEP } from "../../src/features/scenarios/web-preview/grid.ts";
import { IDENTITY_MATRIX as identity } from "../../src/features/scenario-editor/v1/matrix.ts";

const rect = (a, b, c, d, id = "wall") => ({ ifcGlobalId: id, outer: [[a, b], [c, b], [c, d], [a, d]], holes: [] });
const floor = id => ({ id, elevation: 0, transform: identity, walkable: [rect(0, 0, 10, 8)], obstacles: [], doors: [] });
const obj = (kind, x, z, floorId = "1") => ({ kind, placement: { floorId, position: { x, y: 0, z } } });
const spawn = obj("Spawn", 1, 3), goal = obj("Goal", 8, 3);
const map = { schema: "fet3d.map2d/1", revisionId: "r", sourceSha256: "b".repeat(64), axis: "Y-up", units: "m", coordinateTransform: identity, stairs: [], issues: [] };
const game = (floors, objects = [spawn, goal], stairs = []) => buildGame({ ...map, floors, stairs }, { schemaVersion: "fet3d.editor/1", objects }, "r", map.sourceSha256);
test("a saved snapshot can block a door without modifying the static map", () => {
  const f = floor("1");
  f.obstacles = [rect(5, 0, 5.02, 2), rect(5, 4, 5.02, 8)];
  f.doors = [rect(4.95, 2, 5.05, 4, "door")];
  assert.equal(game([f]).levels.length, 1);
  const lock = { ...obj("BlockedElement", 5, 3), anchorId: "door" };
  assert.throws(() => game([f], [spawn, goal, lock]), /Không có đường/);
  assert.throws(() => game([f], [spawn, goal, { ...lock, anchorId: "absent" }]), /cấu kiện/);
  assert.equal(game([f]).levels.length, 1);
});
test("diagonal thin barriers block travel and floor holes have clearance", () => {
  const f = floor("1");
  f.walkable[0].holes = [rect(2, 2, 3, 4).outer];
  const l = game([f]).levels[0];
  assert.equal(open(l, Math.floor(3 / STEP) * l.w + Math.floor(2.5 / STEP)), false);
  f.obstacles = [{ outer: [[4, 0], [6, 8], [6.01, 8], [4.01, 0]], holes: [], ifcGlobalId: "w" }];
  assert.throws(() => game([f]), /Không có đường/);
});
test("three levels require both verified landings", () => {
  const levels = ["1", "2", "3"].map(floor);
  const end = (floorId, x) => ({ floorId, position: [x, 3] });
  const stairs = [{ ifcGlobalId: "a", from: end("1", 2), to: end("2", 3) }, { ifcGlobalId: "b", from: end("2", 4), to: end("3", 5) }];
  const objects = [spawn, obj("Goal", 7, 3, "3")];
  assert.throws(() => game(levels, objects, stairs.slice(1)), /Không có đường/);
  assert.equal(game(levels, objects, stairs).stairs.size, 4);
});
test("rotate local coordinates once and reject missing and unsafe inputs", () => {
  const f = floor("1"); f.transform = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 6, 1];
  const g = game([f], [spawn, obj("Goal", 4, 3), obj("Hazard", 2, 3)]);
  assert.equal(g.start.cell, Math.floor(5 / STEP) * g.levels[0].w + Math.floor(4 / STEP));
  assert.equal(g.hazards.length, 1);
  assert.throws(() => game([f], [spawn]), /đích/);
  assert.throws(() => game([f], [spawn, obj("Goal", 1, 3, "x")]));
  assert.throws(() => game([{ ...floor("1"), walkable: [rect(0, 0, 1000, 1000)] }]), /giới hạn/);
});

import { identify, loadGame, PreviewError, readBytes, MAX_BYTES } from "../../src/features/scenarios/web-preview/load.ts";

test("preview distinguishes legacy IFC, inaccessible versions and temporary storage failures", async t => {
  for (const [status, code, errors, message] of [
    [409, "FLOOR_MAP_NOT_AVAILABLE", { floorMap: ["internal detail"] }, /xử lý lại IFC.*Android/],
    [409, "FLOOR_MAP_NOT_AVAILABLE", { geometry: ["internal detail"] }, /hình học IFC/],
    [409, "FLOOR_MAP_NOT_AVAILABLE", {}, /chưa có mặt bằng 2D/],
    [409, "SCENARIO_VERSION_NOT_SAVED", {}, /lưu phiên bản/],
    [409, "FLOOR_MAP_INVALID", {}, /không khớp/],
    [401, "UNAUTHORIZED", {}, /đăng nhập lại/],
    [403, "FORBIDDEN", {}, /quyền/],
    [404, "NOT_FOUND", {}, /phiên bản/],
    [503, "FLOOR_MAP_STORAGE_UNAVAILABLE", {}, /thử lại/],
  ]) {
    const request = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ status, code, errors, title: "internal detail" }, { status }));
    await assert.rejects(loadGame({ id: "v" }, "mock", undefined, new AbortController().signal), e =>
      e instanceof PreviewError && message.test(e.message) && !e.message.includes("internal detail"));
    assert.equal(request.mock.callCount(), 1);
    request.mock.restore();
  }
});
test("do not reuse an old map attempt or a ticket for another saved snapshot", async ctx => {
  const hash = "a".repeat(64);
  const v = { id: "v", revisionId: "r", scenarioHash: hash, timeLimitSeconds: 90, stateSnapshot: { geometry: { artifactId: "g", sha256Hash: hash } } };
  const t = {
    scenarioVersionId: "v", scenarioHash: hash, revisionId: "r", geometryArtifactId: "g", geometrySha256: hash, sourceSha256: hash,
    mapSha256: hash, mapArtifactId: "m", attemptId: "a", sizeBytes: MAX_BYTES
  };
  const key = identify(t, v);
  const active = { key, game: {} };
  const signal = new AbortController().signal;
  const request = ctx.mock.method(globalThis, "fetch", async () => Response.json(t));
  assert.equal(await loadGame(v, "mock", active, signal, key), active);
  request.mock.mockImplementation(async () => Response.json({ ...t, attemptId: "new" }));
  await assert.rejects(loadGame(v, "mock", active, signal, key), /Mặt bằng đã thay đổi/);
  assert.equal(request.mock.callCount(), 2); // Only check tickets. Never rebuild a route mid-round.
  assert.notEqual(key, identify({ ...t, attemptId: "b" }, v));
  assert.equal(key, identify({ ...t, url: "https://fixture.test/refreshed" }, v));
  for (const change of [{ sizeBytes: MAX_BYTES + 1 }, { scenarioHash: "b".repeat(64) }, { revisionId: "x" }, { geometryArtifactId: "old" }, { attemptId: "" }, { mapSha256: "" }])
    assert.throws(() => identify({ ...t, ...change }, v));
});
test("validate actual byte count even with absent or inaccurate length", async () => {
  assert.equal((await readBytes(new Response("abc"), 3)).byteLength, 3);
  await assert.rejects(readBytes(new Response("abc"), 2));
  await assert.rejects(readBytes(new Response("ab"), 3));
  await assert.rejects(readBytes(new Response("abc", { headers: { "content-length": String(MAX_BYTES + 1) } }), 3));
});

import { readFileSync } from "node:fs";
test("P179-B: generated IFC map crosses two landings and respects a blocked flight", () => {
  const file = new URL("../fixtures/ifc/map2d-three-floors.json", import.meta.url);
  const data = JSON.parse(readFileSync(file, "utf8"));
  data.floors.push({ ...floor("roof"), walkable: [] });
  const objects = [obj("Spawn", 3.1, -2, "L3"), obj("Goal", -.5, 2.55, "L1")];
  const build = () => buildGame(data, { schemaVersion: "fet3d.editor/1", objects }, data.revisionId, data.sourceSha256);
  const g = build();
  assert.equal(g.levels[g.start.floor].id, "L3");
  assert.equal(g.levels[g.goals[0].floor].id, "L1");
  assert.equal(g.stairs.size, 4);
  assert.deepEqual(g.route.legs.map(leg => g.levels[leg.floor].id), ["L3", "L2", "L1"]);
  for (const [index, leg] of g.route.legs.slice(0, -1).entries()) {
    const next = g.route.legs[index + 1];
    assert.deepEqual(g.stairs.get(g.levels[leg.floor].offset + leg.cells.at(-1)), { floor: next.floor, cell: next.cells[0] });
  }
  const upper = data.stairs.find(link => link.to.floorId === "L3");
  objects.push({ ...obj("BlockedElement", .8, -.4, "L3"), anchorId: upper.ifcGlobalId });
  assert.throws(build, /Không có đường/);
});

test("web preview checks the current SHA-256 before parsing any geometry", async () => {
  const prev = globalThis.self;
  try {
    let reply;
    globalThis.self = { postMessage: msg => { reply = msg; } };
    await import("../../src/features/scenarios/web-preview/map.worker.ts");
    const bytes = new TextEncoder().encode("not geometry").buffer;
    await self.onmessage({ data: { bytes, hash: "a".repeat(64) } });
    assert.match(reply.message, /Sai mã kiểm tra/);
    assert.equal(reply.game, undefined);
  } finally {
    if (prev === undefined) delete globalThis.self;
    else globalThis.self = prev;
  }
});


const assembly = (x, z) => ({ ...obj("Goal", x, z), capability: { id: "assembly.point" } });
const fire = (x, z, intensity) => ({ ...obj("Hazard", x, z), capability: { id: "fire.source" }, parameters: { intensity, activationSeconds: 30 } });

test("fixed route picks the cheapest of two exits and two assembly points, including future fires", () => {
  const places = [spawn, obj("Goal", 2, 3), assembly(1, 5), obj("Goal", 4, 3), assembly(7, 3)];
  const clear = game([floor("1")], places);
  assert.equal(clear.route.target.cell, clear.goals[0].cell);
  const g = game([floor("1")], [...places, fire(2, 3, 5), fire(2, 3, 1)]);
  assert.equal(g.route.target.cell, g.goals[1].cell);
  assert.ok(Math.abs(g.route.meters - 2) < 1e-8);
  const original = structuredClone(g.route);
  g.hazards.length = 0;
  g.levels[0].cells.fill(0);
  assert.deepEqual(g.route, original);
});

test("charges the entered door and fire cell once, with scenario weights, never adds penalties to metres", () => {
  const f = floor("1");
  f.doors = [rect(2, 2, 2.1, 4, "door")];
  const objects = [spawn, obj("Goal", 2, 3), fire(2, 3, 5), fire(2, 3, 1)];
  const routingConfig = { hazardExposureWeight: 4, blockedWeight: 10, portalPenaltyWeight: 2, congestionWeight: 0 };
  const g = buildGame({ ...map, floors: [f] }, { schemaVersion: "fet3d.editor/1", objects, routingConfig }, "r", map.sourceSha256);
  assert.ok(Math.abs(g.route.cost - (1 + 0.1 * 4 * 0.75 + 10 + 2)) < 1e-8);
  assert.ok(Math.abs(g.route.meters - 1) < 1e-8);
});

test("diagonal travel respects both adjacent walls and the same movement rules as the player", () => {
  const g = game([floor("1")], [spawn, obj("Goal", 2, 4)]);
  assert.ok(Math.abs(g.route.meters - Math.SQRT2) < 1e-8);
  const l = g.levels[0];
  assert.equal(canMove(l, g.start.cell, 1, 1), true);
  l.cells[g.start.cell + 1] = 3;
  assert.equal(canMove(l, g.start.cell, 1, 1), false);
  assert.equal(canMove(l, g.start.cell, 0, 1), true);
});

test("padlocked exits and refuge areas cannot end the route, and stairs use elevation", () => {
  const f = floor("1");
  f.doors = [rect(2, 2, 2.1, 4, "door")];
  const lock = { ...obj("Equipment", 2, 3), anchorId: "door", capability: { id: "door.exit_locked" } };
  const refuge = { ...obj("Goal", 1.1, 3), capability: { id: "refuge.area" } };
  const far = { ...floor("2"), elevation: 3 };
  const flight = { ifcGlobalId: "stair", from: { floorId: "1", position: [1, 4] }, to: { floorId: "2", position: [1, 4] } };
  const g = game([f, far], [spawn, { ...obj("Goal", 2, 3), anchorId: "door" }, lock, refuge, obj("Goal", 1, 5, "2")], [flight]);
  assert.equal(g.goals.length, 1);
  assert.equal(g.route.target.floor, 1);
  assert.ok(Math.abs(g.route.meters - 5) < 1e-8);
});

test("initial smoke matches Unity and does not replan when the player moves or conditions change", () => {
  const smoke = activationSeconds => ({ ...obj("Hazard", 2.4, 3), capability: { id: "smoke.source" },
    parameters: { ratePerSecond: 1, activationSeconds } });
  for (const [activation, target, cost] of [[0, 1, 1.1], [30, 0, 1.072]]) {
    const g = game([floor("1")], [obj("Spawn", 1.4, 3), obj("Goal", 2.4, 3), assembly(0.3, 3), smoke(0), smoke(activation)]);
    const initial = structuredClone(g.route);
    assert.equal(initial.target.cell, g.goals[target].cell);
    assert.ok(Math.abs(initial.cost - cost) < 1e-8);
    assert.ok(Math.abs(initial.meters - (target ? 1.1 : 1)) < 1e-8);
    g.hazards.push({ ...g.goals[target], smoke: false, strength: 1 });
    g.start = g.goals[1 - target];
    assert.deepEqual(g.route, initial);
  }
});

test("active smoke has an initial cost, unrelated hazard types are not fire", () => {
  const smoke = { ...obj("Hazard", 2, 3), capability: { id: "smoke.source" }, parameters: { ratePerSecond: 1 } };
  const outage = { ...obj("Hazard", 2, 3), capability: { id: "power.outage" } };
  const g = game([floor("1")], [spawn, obj("Goal", 2, 3), smoke, outage]);
  assert.ok(Math.abs(g.route.cost - 1.072) < 1e-8);
  assert.equal(g.hazards.length, 1);
});
