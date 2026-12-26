/**
 * Evidence level: Playwright route MOCKS of the BE contract at main @ 1eaf988 (PlaytestsController, POST /api/scenarios/{id}/playtests,
 * ScenariosController readiness/versions, ReleasesController list, processing jobs), plus the playtest reads of BE#85/#120 as
 * written in PlaytestContracts.cs and PlaytestReads.sql (GET /api/scenarios/{id}/playtests, /playtest-availability,
 * recovery.canIssueHandoff, openHandoffId, rejectedEvents). The mock keeps the state a real server keeps
 * (playtest status, open handoff, idempotency replay) so reload proves recovery from the server. Not integration evidence:
 * Mobile redeem/start/launch and Unity are NOT exercised here, and the mock treats any request to those endpoints as a failure.
 */
import { EXPOSED } from "./api-headers";
import { expect, test, type Page, type Route } from "@playwright/test";

import { acceptStatus } from "../../src/features/playtest/status";
import type { PlaytestStatus } from "../../src/features/playtest/types";

const IDS = {
  scenario: "11111111-1111-4111-8111-111111111111",
  version: "22222222-2222-4222-8222-222222222222",
  version2: "22222222-2222-4222-8222-222222222223",
  revision: "33333333-3333-4333-8333-333333333333",
  job: "66666666-6666-4666-8666-666666666666",
  run: "77777777-7777-4777-8777-777777777777",
  artifact: "88888888-8888-4888-8888-888888888888",
  playtest: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  playtest2: "dddddddd-dddd-4ddd-8ddd-ddddddddddde",
  release: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const HASH = "a".repeat(64);
const base = `/workspace/buildings/building-1/scenarios/${IDS.scenario}/versions`;
const owner = { id: "owner", email: "owner@fire3d.test", fullName: "Nguyễn Văn A", username: "owner", role: 1, organizationId: "org-1", profileRevision: 1 };

type Reply = number | { status: number; code: string; retryAfter?: string };

type PlaytestRow = {
  id: string;
  status: string;
  boundToMobile: boolean;
  openHandoffExpiresAt: string | null;
  /** Newest open code, as BE reports it. */
  openHandoffId: string | null;
  completion: unknown;
  canCancel: boolean;
  /** Overrides `recovery.canIssueHandoff`; BE's own rule (status Created) applies when undefined. */
  canIssueHandoff?: boolean;
  rejectedEvents?: { total: number; byCode: Record<string, number>; recent: Array<{ eventId: string; sequence: number; type: string; code: string; receivedAt: string }> } | null;
  versionId: string;
};

type Availability = { launchEnabled: boolean; handoffEnabled: boolean; entitlement: { kind: string; endsAt: string | null; trialUnitsRemaining: number | null }; scenarioVersionId: string | null; packageReady: boolean | null; blockers: string[]; canCreate: boolean };
type SummaryRow = { id: string; scenarioVersionId: string; versionNumber: number; revisionId: string; status: string; createdAt: string; startedAt: string | null; endedAt: string | null; boundToMobile: boolean };

type Mock = {
  prepareReplies: Reply[];
  handoffReplies: Reply[];
  cancelReplies: Reply[];
  /** Status the n-th GET reports (the server advances the lifecycle); last repeats. Empty keeps the stored status. */
  progress: string[];
  progressIndex: number;
  /** Delay (ms) before the n-th GET answers with the state captured when it arrived. */
  getDelays: number[];
  getFails: Reply | null;
  handoffTtlMs: number;
  /** `GET /playtest-availability` answer; a Reply makes the read fail. */
  availability: Availability | Reply;
  /** `GET /api/scenarios/{id}/playtests` rows; null lists the stored playtest (if any). A Reply makes the read fail. */
  history: SummaryRow[] | Reply | null;
  historyTotal: number | undefined;
  // recorded
  listCalls: string[];
  availabilityCalls: string[];
  prepareCalls: Array<{ key: string | null; body: unknown; query: string }>;
  handoffCalls: Array<{ key: string | null }>;
  cancelCalls: Array<{ key: string | null }>;
  getCalls: number;
  forbidden: string[];
  // server state
  playtest: PlaytestRow | null;
  handoffsByKey: Map<string, { code: string; expiresAt: string; handoffId: string }>;
  codeCount: number;
  // version side
  jobs: Array<{ id: string; status: string; kind: string }>;
  qa: "passed" | "failed" | "none";
  versions: boolean;
  draftCount: number | undefined;
  reviewStatus: string | undefined;
  readiness: "error" | { packageJob: { jobId: string; status: string; currentAttemptId: string } | null; outcome: string | null; blockerCount: number; confirmationReviewId: string | null; technicalReady: boolean; missing: string[] };
  release: null | "Built" | "Published" | "Revoked" | "error";
  role: number;
};

const available = (patch: Partial<Availability> = {}): Availability => ({
  launchEnabled: true, handoffEnabled: true, entitlement: { kind: "Paid", endsAt: "2027-01-31T00:00:00Z", trialUnitsRemaining: null },
  scenarioVersionId: IDS.version, packageReady: true, blockers: [], canCreate: true, ...patch,
});

function newMock(patch: Partial<Mock> = {}): Mock {
  return {
    prepareReplies: [201], handoffReplies: [201], cancelReplies: [200], progress: [], progressIndex: 0, getDelays: [], getFails: null, handoffTtlMs: 5 * 60_000,
    availability: available(), history: null, historyTotal: undefined, listCalls: [], availabilityCalls: [],
    prepareCalls: [], handoffCalls: [], cancelCalls: [], getCalls: 0, forbidden: [],
    playtest: null, handoffsByKey: new Map(), codeCount: 0,
    jobs: [{ id: IDS.job, status: "Succeeded", kind: "ReleasePackage" }], qa: "passed",
    versions: true, draftCount: 1, reviewStatus: "NotSubmitted",
    readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: null, technicalReady: false, missing: ["CONFIRMATION_REQUIRED"] },
    release: null, role: 1,
    ...patch,
  };
}

/** Each code is its own handoff row on the server; a new one revokes the previous. */
const handoffId = (n: number) => `ffffffff-ffff-4fff-8fff-${String(n).padStart(12, "0")}`;

const problem = (route: Route, status: number, code: string, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: "application/problem+json", headers, json: { title: code, status, code } });

function reply(replies: Reply[], count: number): Reply {
  return replies[Math.min(count - 1, replies.length - 1)];
}

function statusBody(row: PlaytestRow) {
  const started = ["Launching", "Running", "Completed"].includes(row.status) || (row.status === "Cancelled" && false);
  const launched = ["Running", "Completed"].includes(row.status);
  const ended = ["Completed", "Cancelled"].includes(row.status);
  return {
    id: row.id, buildingId: "building-1", revisionId: IDS.revision, scenarioVersionId: row.versionId, status: row.status, createdAt: "2026-10-12T01:00:00Z",
    startedAt: started ? "2026-10-12T01:05:00Z" : null, endedAt: ended ? "2026-10-12T01:20:00Z" : null, runtimeVersion: started ? "1.0.0" : null,
    package: { artifactId: IDS.artifact, manifestArtifactId: "99999999-9999-4999-8999-999999999999", validationRunId: IDS.run, packageHash: "c".repeat(64), manifestHash: "d".repeat(64), buildTarget: "Android", protocolVersion: "1", manifestSchemaVersion: "1" },
    grant: started ? { generation: 1, issuedAt: "2026-10-12T01:05:00Z", expiresAt: "2026-10-12T01:10:00Z" } : null,
    launchedAt: launched ? "2026-10-12T01:06:00Z" : null, lastHeartbeatAt: launched ? "2026-10-12T01:07:00Z" : null, acknowledgedSequence: launched ? 12 : 0,
    boundToMobile: row.boundToMobile, launchSession: true, openHandoffExpiresAt: row.openHandoffExpiresAt, openHandoffId: row.openHandoffId,
    recovery: { canStart: false, canReissueGrant: false, canSync: false, canCancel: row.canCancel && !ended, canIssueHandoff: row.canIssueHandoff ?? row.status === "Created" },
    completion: row.status === "Completed" ? row.completion : null,
    rejectedEvents: row.rejectedEvents === undefined ? { total: 0, byCode: { EVENT_TYPE_UNSUPPORTED: 0, EVENT_PAYLOAD_INVALID: 0 }, recent: [] } : row.rejectedEvents,
  };
}

function newRow(patch: Partial<PlaytestRow> = {}): PlaytestRow {
  return { id: IDS.playtest, status: "Created", boundToMobile: false, openHandoffExpiresAt: null, openHandoffId: null, completion: null, canCancel: true, versionId: IDS.version, ...patch };
}

const summaryRow = (patch: Partial<SummaryRow> = {}): SummaryRow => ({
  id: IDS.playtest, scenarioVersionId: IDS.version, versionNumber: 1, revisionId: IDS.revision, status: "Created", createdAt: "2026-10-12T01:00:00Z", startedAt: null, endedAt: null, boundToMobile: false, ...patch,
});

const versionSummary = (mock: Mock, id = IDS.version, number = 1) => ({
  id, scenarioId: IDS.scenario, revisionId: IDS.revision, buildingId: "building-1", organizationId: "org-1", versionNumber: number, name: "Sơ tán tầng 3", schemaVersion: "7", algorithmVersion: "1", timeLimitSeconds: 300,
  scenarioHash: HASH, createdAt: "2026-10-09T08:00:00Z", ...(mock.reviewStatus ? { reviewStatus: mock.reviewStatus, reviewId: null, rejectReason: null } : {}),
});
const versionExtra = {
  randomSeed: 7, replanIntervalSeconds: 5,
  configuration: { spawn: [], goal: [], fireSource: [], npc: [], blockedElements: [], routing: {}, scoring: {}, modePolicy: {}, safetyThresholds: {} },
  stateSnapshot: null, rubric: null, learningObjectives: [], learnerInstructions: null,
};

const jobRow = (job: { id: string; status: string; kind: string }) => ({ id: job.id, revisionId: IDS.revision, sourceDocumentId: "src", scenarioVersionId: IDS.version, kind: job.kind, status: job.status, createdAt: "2026-10-10T02:00:00Z" });

async function setup(page: Page, mock: Mock) {
  await page.addInitScript(() => sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify({ accessToken: "pt-access", refreshToken: "pt-refresh" })));
  await page.route("**/api/**", (route) => problem(route, 404, "NOT_FOUND")); // anything unmocked fails loudly instead of reaching Next
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { ...owner, role: mock.role }, headers: { ...EXPOSED, ETag: '"1"' } }));
  await page.route(`**/api/scenarios/${IDS.scenario}`, (route) => route.fulfill({ json: { id: IDS.scenario, buildingId: "building-1", organizationId: "org-1", name: "Kịch bản tầng 3", createdAt: "2026-10-01T00:00:00Z", ...(mock.draftCount === undefined ? {} : { currentDraftId: mock.draftCount ? "44444444-4444-4444-8444-444444444444" : null, currentDraftVersion: 12, draftCount: mock.draftCount }) } }));
  await page.route(`**/api/scenarios/${IDS.scenario}/versions?*`, (route) => route.fulfill({ json: { items: mock.versions ? [versionSummary(mock)] : [], totalCount: mock.versions ? 1 : 0, page: 1, pageSize: 20 } }));
  await page.route(`**/api/scenario-versions/${IDS.version}`, (route) => route.fulfill({ json: { ...versionSummary(mock), ...versionExtra } }));
  await page.route(`**/api/scenario-versions/${IDS.version}/readiness`, (route) => {
    if (mock.readiness === "error") return problem(route, 500, "INTERNAL_ERROR");
    return route.fulfill({ json: { scenarioVersionId: IDS.version, revisionId: IDS.revision, scenarioHash: HASH, reviewStatus: mock.reviewStatus ?? "NotSubmitted", validationRunId: mock.readiness.outcome ? IDS.run : null, blockers: [], candidateArtifactId: null, ...mock.readiness } });
  });
  await page.route(`**/api/scenario-versions/${IDS.version}/review`, (route) => problem(route, 404, "NOT_FOUND"));
  await page.route(/\/api\/releases(\?.*)?$/, (route) => {
    if (mock.release === "error") return problem(route, 500, "INTERNAL_ERROR");
    const items = mock.release ? [{ id: IDS.release, buildingId: "building-1", scenarioId: IDS.scenario, scenarioVersionId: IDS.version, versionNumber: 1, scenarioName: "Kịch bản tầng 3", status: mock.release, createdAt: "2026-10-10T03:00:00Z", publishedAt: null, revokedAt: null }] : [];
    return route.fulfill({ json: { items, totalCount: items.length, page: 1, pageSize: 100 } });
  });
  await page.route(`**/api/releases/${IDS.release}`, (route) => problem(route, 404, "NOT_FOUND"));
  await page.route(`**/api/revisions/${IDS.revision}/processing-jobs?*`, (route) => route.fulfill({ json: { items: mock.jobs.map(jobRow), totalCount: mock.jobs.length, page: 1, pageSize: 100 } }));
  await page.route("**/api/processing-jobs/**", (route) => {
    const url = route.request().url();
    const id = url.split("/processing-jobs/")[1].split(/[/?]/)[0];
    const job = mock.jobs.find((item) => item.id === id) ?? mock.jobs[0] ?? { id, status: "Succeeded", kind: "ReleasePackage" };
    if (url.includes("/qa")) {
      const runs = mock.qa === "none" ? [] : [{ id: IDS.run, revisionId: IDS.revision, processingJobId: id, processingAttemptId: "att-1", artifactId: IDS.artifact, scenarioVersionId: IDS.version, scope: "ReleasePackage", validatorVersion: "v1", status: mock.qa === "passed" ? "Passed" : "Failed", summary: {}, startedAt: null, finishedAt: "2026-10-10T02:05:00Z", createdAt: "2026-10-10T02:05:00Z" }];
      return route.fulfill({ json: { jobId: id, currentAttemptId: "att-1", validationRuns: { items: runs, totalCount: runs.length, page: 1, pageSize: 20 } } });
    }
    return route.fulfill({ json: { job: jobRow({ ...job, id }), inputHash: "e".repeat(64), currentAttemptId: "att-1", currentAttempt: { id: "att-1", attemptNumber: 1, status: job.status, toolchainVersion: "tc-1", startedAt: "2026-10-10T02:01:00Z", finishedAt: null, outputHash: null } } });
  });
  await page.route(`**/api/revisions/${IDS.revision}/issues?*`, (route) => route.fulfill({ json: { items: mock.qa === "failed" ? [{ id: "iss-1", revisionId: IDS.revision, validationRunId: IDS.run, processingAttemptId: "att-1", artifactId: null, issueCode: "X", severity: "Error", status: "Open", message: "x", isCurrentAttempt: true, createdAt: "2026-10-10T02:05:00Z" }] : [], totalCount: 0, page: 1, pageSize: 100 } }));

  await page.route(`**/api/scenarios/${IDS.scenario}/playtest-availability*`, (route) => {
    mock.availabilityCalls.push(new URL(route.request().url()).search);
    const next = mock.availability;
    if (next === 0) return route.abort("failed");
    if (typeof next === "number") return problem(route, next, "INTERNAL_ERROR");
    if ("code" in next) return problem(route, next.status, next.code);
    return route.fulfill({ json: next });
  });

  await page.route(`**/api/scenarios/${IDS.scenario}/playtests*`, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      mock.listCalls.push(new URL(request.url()).search);
      const next = mock.history;
      if (next === 0) return route.abort("failed");
      if (typeof next === "number") return problem(route, next, "INTERNAL_ERROR");
      if (next !== null && !Array.isArray(next)) return problem(route, next.status, next.code);
      const stored = mock.playtest;
      const items = next ?? (stored ? [summaryRow({ id: stored.id, scenarioVersionId: stored.versionId, status: stored.status, boundToMobile: stored.boundToMobile, endedAt: ["Completed", "Cancelled"].includes(stored.status) ? "2026-10-12T01:20:00Z" : null })] : []);
      return route.fulfill({ json: { items, total: mock.historyTotal ?? items.length, page: 1, pageSize: 10 } });
    }
    const count = mock.prepareCalls.push({ key: request.headers()["idempotency-key"] ?? null, body: request.postDataJSON(), query: new URL(request.url()).search });
    const next = reply(mock.prepareReplies, count);
    if (next === 0) return route.abort("failed");
    if (typeof next === "object") return problem(route, next.status, next.code, next.retryAfter ? { ...EXPOSED, "Retry-After": next.retryAfter } : {});
    mock.playtest = newRow();
    return route.fulfill({ status: 201, json: { id: IDS.playtest, scenarioVersionId: IDS.version, artifactId: IDS.artifact, validationRunId: IDS.run, packageHash: "c".repeat(64), manifestHash: "d".repeat(64), buildTarget: "Android" } });
  });

  await page.route("**/api/playtests/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^.*\/api\/playtests\//, "");
    // Everything below belongs to the Mobile/Unity session. The Web must never reach it.
    if (/^handoffs\/redeem$|\/(start|launch-grants|launched|heartbeat|events:batch|complete)$/.test(path)) {
      mock.forbidden.push(`${request.method()} ${path}`);
      return problem(route, 500, "WEB_MUST_NOT_CALL");
    }
    const [id, action] = path.split("/");
    if (!mock.playtest || mock.playtest.id !== id) return problem(route, 404, "NOT_FOUND");
    const row = mock.playtest;

    if (!action && request.method() === "GET") {
      mock.getCalls += 1;
      if (mock.getFails !== null) {
        const fail = mock.getFails;
        if (typeof fail === "number") return route.abort("failed");
        return problem(route, fail.status, fail.code, fail.retryAfter ? { ...EXPOSED, "Retry-After": fail.retryAfter } : {});
      }
      if (mock.progress.length) { row.status = mock.progress[Math.min(mock.progressIndex, mock.progress.length - 1)]; mock.progressIndex += 1; }
      if (row.status === "Completed") row.completion = row.completion ?? { lastEventSequence: 63, summary: { collapsed: false, elapsedMs: 167037, endReason: "Finished", reachedExit: true, lastEventSequence: 63 }, completedAt: "2026-10-12T01:20:00Z", completionHash: "d06f33ad054259b864dfcb4ee6f815dc8a879b8191585fb403444c50a1b1998f" };
      // An expired code is no longer open on the server either.
      if (row.openHandoffExpiresAt && Date.parse(row.openHandoffExpiresAt) <= Date.now()) { row.openHandoffExpiresAt = null; row.openHandoffId = null; }
      const body = statusBody(row);
      const delay = mock.getDelays[mock.getCalls - 1] ?? 0;
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return route.fulfill({ json: body });
    }
    if (action === "handoffs") {
      const key = request.headers()["idempotency-key"] ?? null;
      const count = mock.handoffCalls.push({ key });
      const next = reply(mock.handoffReplies, count);
      if (next === 0) return route.abort("failed");
      if (typeof next === "object") return problem(route, next.status, next.code, next.retryAfter ? { ...EXPOSED, "Retry-After": next.retryAfter } : {});
      let handoff = key ? mock.handoffsByKey.get(key) : undefined;
      if (!handoff) {
        mock.codeCount += 1;
        handoff = { code: `Hf${String(mock.codeCount).padStart(2, "0")}`.padEnd(43, "x"), expiresAt: new Date(Date.now() + mock.handoffTtlMs).toISOString(), handoffId: handoffId(mock.codeCount) };
        if (key) mock.handoffsByKey.set(key, handoff);
        row.openHandoffExpiresAt = handoff.expiresAt;
        row.openHandoffId = handoff.handoffId;
      }
      return route.fulfill({ status: 201, json: { handoffId: handoff.handoffId, playtestId: id, code: handoff.code, deepLink: `fet3d://playtest/handoff?code=${handoff.code}`, expiresAt: handoff.expiresAt } });
    }
    if (action === "cancel") {
      const count = mock.cancelCalls.push({ key: request.headers()["idempotency-key"] ?? null });
      const next = reply(mock.cancelReplies, count);
      if (next === 0) { row.status = "Cancelled"; return route.abort("failed"); } // server executed, response lost
      if (typeof next === "object") return problem(route, next.status, next.code);
      row.status = "Cancelled";
      row.openHandoffExpiresAt = null;
      row.openHandoffId = null;
      return route.fulfill({ json: statusBody(row) });
    }
    return problem(route, 404, "NOT_FOUND");
  });
}

async function openTab(page: Page, query = "") {
  await page.goto(`${base}?tab=playtest${query}`);
  await expect(page.getByRole("heading", { name: "Quét QR trên Android" })).toBeVisible();
}

const create = (page: Page) => page.getByTestId("playtest-create");
const statusBox = (page: Page) => page.getByTestId("playtest-status");

test.describe("prepare and follow", () => {
  test("a lost response is retried with the same Idempotency-Key; a new playtest later gets a new key", async ({ page }) => {
    const mock = newMock({ prepareReplies: [0, 201, 201] });
    await setup(page, mock);
    await openTab(page);
    await expect(create(page)).toBeEnabled();
    await create(page).click();
    await expect(page.getByRole("alert").filter({ hasText: "Không kết nối được máy chủ" })).toBeVisible();
    await create(page).click();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(page).toHaveURL(new RegExp(`playtest=${IDS.playtest}`));
    expect(mock.prepareCalls).toHaveLength(2);
    expect(mock.prepareCalls[1].key).toBe(mock.prepareCalls[0].key);
    expect(mock.prepareCalls[0].body).toEqual({ revisionId: IDS.revision, scenarioVersionId: IDS.version });
    expect(mock.prepareCalls[0].query).toContain("buildingId=building-1");
    expect(mock.prepareCalls[0].key).toBeTruthy();

    // Cancel, then a new playtest is a new intent with a new key.
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(statusBox(page)).toContainText("Đã hủy");
    await page.getByRole("button", { name: "Tạo lượt chạy thử mới" }).click();
    await expect(create(page)).toBeVisible();
    await create(page).click();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    expect(mock.prepareCalls).toHaveLength(3);
    expect(mock.prepareCalls[2].key).not.toBe(mock.prepareCalls[0].key);
    expect(mock.forbidden).toEqual([]);
  });

  test("the QR encodes exactly the opaque deep link BE returned; a lost response replays the same code", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), handoffReplies: [0, 201] });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(page.getByTestId("qr-code")).toHaveCount(0);
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Không kết nối được máy chủ" })).toBeVisible();
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    const qr = page.getByTestId("qr-code");
    await expect(qr).toBeVisible();
    expect(mock.handoffCalls).toHaveLength(2);
    expect(mock.handoffCalls[1].key).toBe(mock.handoffCalls[0].key);
    const code = `Hf01`.padEnd(43, "x");
    const deepLink = `fet3d://playtest/handoff?code=${code}`;
    await expect(page.getByTestId("handoff-code")).toHaveText(code);
    await expect(qr).toHaveAttribute("data-qr-value-length", String(deepLink.length));
    expect(deepLink.length).not.toBe(code.length);
    await expect(page.getByTestId("handoff-countdown")).toContainText(/[0-4]:\d\d/);
    // The page never carries a credential: nothing in the DOM looks like a token and the deep link is text, not an anchor.
    await expect(page.locator("a[href^='fet3d:']")).toHaveCount(0);
    const html = await page.content();
    expect(html).not.toContain("pt-access");
    expect(mock.forbidden).toEqual([]);
  });

  test("an expired code is replaced by a new one under a new key", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), handoffTtlMs: 2500 });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Mã đã hết hạn" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("qr-code")).toHaveCount(0);
    await page.getByRole("button", { name: "Cấp lại mã" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    expect(mock.handoffCalls).toHaveLength(2);
    expect(mock.handoffCalls[1].key).not.toBe(mock.handoffCalls[0].key);
    await expect(page.getByTestId("handoff-code")).toHaveText("Hf02".padEnd(43, "x"));
    expect(mock.forbidden).toEqual([]);
  });

  test("polls the lifecycle to the final state, shows the result and stops polling", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), progress: ["Created", "Launching", "Running", "Completed"] });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(statusBox(page)).toContainText("Đang khởi chạy", { timeout: 10_000 });
    await expect(statusBox(page)).toContainText("Đang chạy trên thiết bị", { timeout: 10_000 });
    await expect(page.getByTestId("playtest-facts")).toContainText("12 sự kiện");
    await expect(statusBox(page)).toContainText("Đã hoàn tất", { timeout: 10_000 });
    const completion = page.getByTestId("playtest-completion");
    // Plain words, not the raw summary (UAT 18/11/2026).
    await expect(completion).toContainText("Đã thoát ra ngoài an toàn");
    await expect(completion).toContainText("Hoàn thành bài");
    await expect(completion).toContainText("2 phút 47 giây");
    await expect(completion).not.toContainText("reachedExit");
    await expect(completion).not.toContainText("d06f33ad");
    await expect(page.getByTestId("handoff-card")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hủy chạy thử" })).toHaveCount(0);
    const settled = mock.getCalls;
    await page.waitForTimeout(3600);
    expect(mock.getCalls).toBe(settled);
    expect(mock.forbidden).toEqual([]);
  });

  test("a Mobile session that redeemed the code hides the QR; a new code is offered only while the server allows it", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), progress: [] });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    // The phone redeemed the code: it is no longer the open one. BE still allows a new code while the status is Created.
    mock.playtest = { ...(mock.playtest as PlaytestRow), boundToMobile: true, openHandoffExpiresAt: null, openHandoffId: null };
    await expect(statusBox(page)).toContainText("Điện thoại đã nhận mã", { timeout: 10_000 });
    await expect(page.getByTestId("qr-code")).toHaveCount(0);
    await expect(page.getByTestId("handoff-bound")).toContainText("đang giữ lượt chạy thử");
    await expect(page.getByTestId("handoff-card").getByRole("button", { name: "Cấp lại mã" })).toBeVisible();
    // The phone started: the server withdraws the permission and the button goes with it.
    mock.playtest = { ...(mock.playtest as PlaytestRow), status: "Launching" };
    await expect(statusBox(page)).toContainText("Đang khởi chạy", { timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Cấp lại mã|Tạo mã/ })).toHaveCount(0);
    await expect(page.getByTestId("handoff-card")).toContainText("Đã bắt đầu chơi trên điện thoại");
  });
});

test.describe("cancel", () => {
  test("asks for confirmation, sends one keyed request and shows Cancelled", async ({ page }) => {
    const mock = newMock({ playtest: newRow() });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(page.getByRole("dialog")).toContainText("chưa trừ lượt dùng thử");
    await page.getByRole("dialog").getByRole("button", { name: "Giữ lại" }).click();
    expect(mock.cancelCalls).toHaveLength(0);
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(statusBox(page)).toContainText("Đã hủy");
    expect(mock.cancelCalls).toHaveLength(1);
    expect(mock.cancelCalls[0].key).toBeTruthy();
    await expect(page.getByRole("button", { name: "Hủy chạy thử" })).toHaveCount(0);
  });

  test("a lost cancel response is retried with the same key and ends Cancelled", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ status: "Running" }), cancelReplies: [0, 200] });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByRole("button", { name: "Hủy chạy thử" })).toBeVisible();
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(page.getByRole("dialog")).toContainText("không được hoàn lại tự động");
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(statusBox(page)).toContainText("Đã hủy");
    expect(mock.cancelCalls).toHaveLength(2);
    expect(mock.cancelCalls[1].key).toBe(mock.cancelCalls[0].key);
  });

  test("a hidden cancel button when BE says the session cannot cancel; 409 PLAYTEST_TERMINAL re-reads the state", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ canCancel: false }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(page.getByRole("button", { name: "Hủy chạy thử" })).toHaveCount(0);
    await expect(page.getByText("Lượt chạy thử này hiện không hủy được từ trang web")).toBeVisible();

    const second = newMock({ playtest: newRow(), cancelReplies: [{ status: 409, code: "PLAYTEST_TERMINAL" }] });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await setup(page, second);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    second.playtest = { ...(second.playtest as PlaytestRow), status: "Completed" };
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(statusBox(page)).toContainText("Đã hoàn tất");
  });

  test("a poll answered late never moves the view back after Cancel", async ({ page }) => {
    // 2nd GET (the first poll after load) answers 3s late with the state captured on arrival: still Created.
    const mock = newMock({ playtest: newRow(), getDelays: [0, 3000, 0, 0] });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect.poll(() => mock.getCalls, { timeout: 8000 }).toBeGreaterThanOrEqual(2);
    await page.getByRole("button", { name: "Hủy chạy thử" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hủy chạy thử" }).click();
    await expect(statusBox(page)).toContainText("Đã hủy");
    await page.waitForTimeout(3500);
    await expect(statusBox(page)).toContainText("Đã hủy");
    await expect(statusBox(page)).toHaveAttribute("data-status", "Cancelled");
  });
});

test.describe("reload", () => {
  test("?playtest= restores status and the open handoff from the server, but the code is not shown again", async ({ page }) => {
    const mock = newMock();
    await setup(page, mock);
    await openTab(page);
    await create(page).click();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();

    await page.reload();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(page.getByTestId("playtest-facts")).toContainText(IDS.playtest);
    await expect(page.getByTestId("qr-code")).toHaveCount(0);
    await expect(page.getByTestId("handoff-card")).toContainText("không thể xem lại");
    await page.getByRole("button", { name: "Cấp lại mã" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    await expect(page.getByTestId("handoff-code")).toHaveText("Hf02".padEnd(43, "x"));
    expect(mock.forbidden).toEqual([]);
  });

  test("reopens a Running playtest by id after a reload", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ status: "Running" }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đang chạy trên thiết bị");
    await expect(page.getByTestId("handoff-card")).toContainText("Đã bắt đầu chơi trên điện thoại");
    await page.reload();
    await expect(statusBox(page)).toContainText("Đang chạy trên thiết bị");
    expect(mock.prepareCalls).toHaveLength(0);
  });

  test("a playtest of another version is flagged instead of shown as this version's", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ versionId: IDS.version2 }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByRole("status").filter({ hasText: "thuộc phiên bản khác" })).toBeVisible();
    await expect(page.getByTestId("handoff-card")).toHaveCount(0);
    await expect(page.getByRole("button",{name:"Hủy chạy thử"})).toHaveCount(0);
  });

  test("an invalid ?playtest= value is refused without a request", async ({ page }) => {
    const mock = newMock();
    await setup(page, mock);
    await openTab(page, "&playtest=not-a-uuid");
    await expect(page.getByText("không hợp lệ").first()).toBeVisible();
    expect(mock.getCalls).toBe(0);
    await page.getByRole("button", { name: "Bỏ mã này" }).click();
    await expect(create(page)).toBeVisible();
  });
});

test.describe("playtests of the scenario come from the server", () => {
  test("a playtest started elsewhere is listed and reopened without its link", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ status: "Running" }) });
    mock.history = [
      summaryRow({ status: "Running", startedAt: "2026-10-12T01:05:00Z" }),
      summaryRow({ id: IDS.playtest2, scenarioVersionId: IDS.version2, versionNumber: 2, status: "Completed", createdAt: "2026-10-11T01:00:00Z", endedAt: "2026-10-11T01:20:00Z" }),
    ];
    mock.historyTotal = 14;
    await setup(page, mock);
    await openTab(page); // no ?playtest= in the URL: another computer started it
    const rows = page.getByTestId("playtest-history-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Đang chạy trên thiết bị");
    await expect(rows.nth(0)).toContainText("Phiên bản 1 (đang xem)");
    await expect(rows.nth(1)).toContainText("Đã hoàn tất");
    await expect(rows.nth(1)).toContainText("Phiên bản 2");
    await expect(page.getByTestId("playtest-history")).toContainText("2 lượt mới nhất trong tổng số 14 lượt");
    expect(mock.listCalls).toHaveLength(1);
    expect(mock.listCalls[0]).toContain("pageSize=10");
    expect(mock.getCalls).toBe(0);

    await rows.nth(0).getByRole("button", { name: "Mở lại" }).click();
    await expect(page).toHaveURL(new RegExp(`playtest=${IDS.playtest}`));
    await expect(statusBox(page)).toContainText("Đang chạy trên thiết bị");
    expect(mock.prepareCalls).toHaveLength(0);
    expect(mock.forbidden).toEqual([]);
  });

  test("no playtest yet, and a list that cannot be read, never block starting one", async ({ page }) => {
    const mock = newMock();
    await setup(page, mock);
    await openTab(page);
    await expect(page.getByTestId("playtest-history")).toContainText("Bạn chưa tạo lượt chạy thử nào");
    await expect(page.getByTestId("playtest-history-row")).toHaveCount(0);

    const failing = newMock({ history: 500 });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await setup(page, failing);
    await openTab(page);
    await expect(page.getByTestId("playtest-history").getByRole("status")).toContainText("Không tải được danh sách lượt chạy thử");
    await expect(create(page)).toBeEnabled();
    failing.history = [summaryRow({ status: "Cancelled", endedAt: "2026-10-12T01:20:00Z" })];
    await page.getByTestId("playtest-history").getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByTestId("playtest-history-row")).toContainText("Đã hủy");
    await expect(page.getByTestId("playtest-history-row").getByRole("button", { name: "Xem lại" })).toBeVisible();
  });
});

test.describe("availability comes from the server", () => {
  test("a paid service is shown and the pre-check asks about this version", async ({ page }) => {
    const mock = newMock();
    await setup(page, mock);
    await openTab(page);
    await expect(page.getByTestId("playtest-service")).toContainText("Đang có dịch vụ");
    await expect(page.getByTestId("playtest-blockers")).toHaveCount(0);
    await expect(create(page)).toBeEnabled();
    expect(mock.availabilityCalls[0]).toContain(`scenarioVersionId=${IDS.version}`);
  });

  test("a Trial shows the units left", async ({ page }) => {
    const mock = newMock({ availability: available({ entitlement: { kind: "Trial", endsAt: "2026-12-01T00:00:00Z", trialUnitsRemaining: 3 } }) });
    await setup(page, mock);
    await openTab(page);
    await expect(page.getByTestId("playtest-service")).toContainText("Dùng thử: còn 3 lượt chạy thử");
    await expect(create(page)).toBeEnabled();
  });

  test("blockers are listed in plain words, hold the button and clear on a re-check", async ({ page }) => {
    const mock = newMock({ availability: available({
      launchEnabled: false, handoffEnabled: false, entitlement: { kind: "Trial", endsAt: "2026-12-01T00:00:00Z", trialUnitsRemaining: 0 },
      blockers: ["PLAYTEST_LAUNCH_UNAVAILABLE", "PLAYTEST_HANDOFF_UNAVAILABLE", "PLAYTEST_ENTITLEMENT_REQUIRED", "SOMETHING_NEW"], canCreate: false,
    }) });
    await setup(page, mock);
    await openTab(page);
    const blockers = page.getByTestId("playtest-blockers");
    await expect(blockers.getByRole("listitem")).toHaveCount(4);
    await expect(blockers).toContainText("Chức năng chạy thử chưa được bật");
    await expect(blockers).toContainText("mở bài trên điện thoại chưa được bật");
    await expect(blockers).toContainText("gói dùng thử không còn lượt chạy thử");
    await expect(blockers).toContainText("Còn một điều kiện khác chưa đạt");
    await expect(page.getByTestId("playtest-service")).toContainText("hết lượt chạy thử");
    // Codes stay out of the page text.
    await expect(page.getByTestId("playtest-package")).not.toContainText(/PLAYTEST_|SOMETHING_NEW/);
    await expect(create(page)).toBeDisabled();
    expect(mock.prepareCalls).toHaveLength(0);

    mock.availability = available();
    await page.getByRole("button", { name: "Kiểm tra lại" }).click();
    await expect(blockers).toHaveCount(0);
    await expect(create(page)).toBeEnabled();
  });

  test("the package blocker is not repeated when the page already lists the missing package steps", async ({ page }) => {
    const mock = newMock({ jobs: [], availability: available({ packageReady: false, blockers: ["PLAYTEST_PACKAGE_REQUIRED"], canCreate: false }) });
    await setup(page, mock);
    await openTab(page);
    await expect(page.getByTestId("playtest-missing")).toContainText(/Chưa dựng gói 3D/);
    await expect(page.getByTestId("playtest-service")).toContainText("Đang có dịch vụ");
    await expect(page.getByTestId("playtest-blockers")).toHaveCount(0);
    await expect(create(page)).toBeDisabled();
  });

  test("a changed candidate between QA and prepare never opens a QR",async({page})=>{
    const mock=newMock();
    await setup(page,mock);
    await page.route("**/api/scenarios/"+IDS.scenario+"/playtests?*",route=>
      route.request().method()==="POST"?route.fulfill({status:201,json:{
        id:IDS.playtest,scenarioVersionId:IDS.version,artifactId:"changed",validationRunId:IDS.run,
        packageHash:"c".repeat(64),manifestHash:"d".repeat(64),buildTarget:"Android"
      }}):route.fallback());
    await openTab(page);
    await create(page).click();
    await expect(page.getByText(/Gói đã thay đổi/)).toBeVisible();
    await expect(page.getByTestId("handoff-card")).toHaveCount(0);
    expect(mock.handoffCalls).toHaveLength(0);
  });

  test("an unavailable pre-check prevents new preparation", async ({ page }) => {
    const mock = newMock({ availability: 500 });
    await setup(page, mock);
    await openTab(page);
    await expect(page.getByTestId("playtest-package").getByRole("status").filter({ hasText: "Chưa kiểm tra được điều kiện chạy thử" })).toBeVisible();
    await expect(create(page)).toBeDisabled();
  });
});

test.describe("handoff follows the server's recovery fields", () => {
  test("canIssueHandoff false hides the button even while the status is Created", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ canIssueHandoff: false }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    await expect(page.getByTestId("handoff-card")).toContainText("Hiện chưa tạo được mã mới");
    await expect(page.getByTestId("handoff-card").getByRole("button")).toHaveCount(0);
    expect(mock.handoffCalls).toHaveLength(0);
  });

  test("a code replaced from another tab (openHandoffId changed) is withdrawn here", async ({ page }) => {
    const mock = newMock({ playtest: newRow() });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    await expect.poll(() => mock.getCalls, { timeout: 8000 }).toBeGreaterThanOrEqual(2); // the server has reported this code as the open one
    // Another tab rotates the code: still open, still unexpired, but under a different id.
    mock.playtest = { ...(mock.playtest as PlaytestRow), openHandoffId: handoffId(99) };
    await expect(page.getByTestId("handoff-card").getByRole("status").filter({ hasText: "Mã này đã được thay bằng mã mới" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("qr-code")).toHaveCount(0);
    await page.getByRole("button", { name: "Cấp lại mã" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    await expect(page.getByTestId("handoff-code")).toHaveText("Hf02".padEnd(43, "x"));
  });
});

test.describe("rejected events", () => {
  const rejected = {
    total: 23, byCode: { EVENT_TYPE_UNSUPPORTED: 21, EVENT_PAYLOAD_INVALID: 2 },
    recent: [
      { eventId: "eeeeeeee-eeee-4eee-8eee-000000000002", sequence: 41, type: "valve.closed", code: "EVENT_TYPE_UNSUPPORTED", receivedAt: "2026-10-12T01:15:00Z" },
      { eventId: "eeeeeeee-eeee-4eee-8eee-000000000001", sequence: 17, type: "door.opened", code: "EVENT_PAYLOAD_INVALID", receivedAt: "2026-10-12T01:10:00Z" },
    ],
  };

  test("the result shows how many events were refused and why, with the raw rows folded away", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ status: "Completed", rejectedEvents: rejected }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByTestId("playtest-completion")).toContainText("Đã thoát ra ngoài an toàn");
    const box = page.getByTestId("playtest-rejected");
    await expect(page.getByRole("status").filter({ hasText: "23 sự kiện từ điện thoại không được ghi nhận" })).toBeVisible();
    await expect(box.getByRole("listitem")).toHaveCount(2);
    await expect(box).toContainText("chưa hỗ trợ: 21");
    await expect(box).toContainText("không đúng định dạng: 2");
    // Event names and codes are for support only: folded until opened.
    await expect(box.getByText("valve.closed")).toBeHidden();
    await box.getByText("Thông tin cho bộ phận hỗ trợ").click();
    await expect(box.getByTestId("playtest-rejected-event")).toHaveCount(2);
    await expect(box.getByTestId("playtest-rejected-event").first()).toContainText("Sự kiện thứ 41");
    await expect(box.getByText("valve.closed")).toBeVisible();
    await expect(box).toContainText("Chỉ liệt kê 2 sự kiện mới nhất");
  });

  test("nothing is shown when the server reports none, or omits the field", async ({ page }) => {
    const mock = newMock({ playtest: newRow({ status: "Completed" }) });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByTestId("playtest-completion")).toContainText("Đã thoát ra ngoài an toàn");
    await expect(page.getByTestId("playtest-rejected")).toHaveCount(0);

    const older = newMock({ playtest: newRow({ status: "Completed", rejectedEvents: null }) });
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await setup(page, older);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByTestId("playtest-completion")).toContainText("Đã thoát ra ngoài an toàn");
    await expect(page.getByTestId("playtest-rejected")).toHaveCount(0);
  });
});

const prepareErrors: Array<{ name: string; reply: Reply; text: RegExp }> = [
  { name: "package not ready", reply: { status: 409, code: "PLAYTEST_PACKAGE_REQUIRED" }, text: /chưa có gói 3D đã dựng/ },
  { name: "snapshot required", reply: { status: 409, code: "DRAFT_SNAPSHOT_REQUIRED" }, text: /Tạo phiên bản mới/ },
  { name: "runtime incompatible", reply: { status: 409, code: "RUNTIME_INCOMPATIBLE" }, text: /không tương thích với phiên bản ứng dụng/ },
  { name: "entitlement or Trial exhausted", reply: { status: 409, code: "PLAYTEST_ENTITLEMENT_REQUIRED" }, text: /dịch vụ trả phí còn hiệu lực hoặc gói dùng thử đã hết/ },
  { name: "rollout not enabled", reply: { status: 503, code: "PLAYTEST_LAUNCH_UNAVAILABLE" }, text: /chưa được bật/ },
  { name: "cross tenant 404", reply: { status: 404, code: "NOT_FOUND" }, text: /không thuộc tổ chức của bạn/ },
  { name: "forbidden 403", reply: { status: 403, code: "FORBIDDEN" }, text: /Chỉ tài khoản tổ chức/ },
  { name: "idempotency conflict", reply: { status: 409, code: "IDEMPOTENCY_KEY_CONFLICT" }, text: /trùng với một yêu cầu trước nhưng nội dung khác/ },
];

test.describe("errors", () => {
  for (const item of prepareErrors) {
    test(`prepare: ${item.name} shows the exact reason and the code`, async ({ page }) => {
      const mock = newMock({ prepareReplies: [item.reply, 201] });
      await setup(page, mock);
      await openTab(page);
      await create(page).click();
      const alert = page.getByRole("alert").filter({ hasText: typeof item.reply === "object" ? item.reply.code : "" });
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(item.text);
      // A definite 4xx refusal is a new intent next time (new key); a 5xx may have been executed, so its retry keeps the key.
      await create(page).click();
      await expect(statusBox(page)).toContainText("Đã chuẩn bị");
      const unknownOutcome = typeof item.reply === "object" && item.reply.status >= 500;
      if (unknownOutcome) expect(mock.prepareCalls[1].key).toBe(mock.prepareCalls[0].key);
      else expect(mock.prepareCalls[1].key).not.toBe(mock.prepareCalls[0].key);
    });
  }

  test("prepare: 429 shows Retry-After and holds the button", async ({ page }) => {
    const mock = newMock({ prepareReplies: [{ status: 429, code: "RATE_LIMITED", retryAfter: "4" }, 201] });
    await setup(page, mock);
    await openTab(page);
    await create(page).click();
    await expect(page.getByRole("alert").filter({ hasText: "Thử lại sau 4 giây" })).toBeVisible();
    await expect(create(page)).toBeDisabled();
    await expect(create(page)).toBeEnabled({ timeout: 8000 });
    // 429 never reached the endpoint: the retry keeps the same key.
    await create(page).click();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    expect(mock.prepareCalls[1].key).toBe(mock.prepareCalls[0].key);
  });

  const handoffErrors: Array<{ name: string; reply: Reply; text: RegExp }> = [
    { name: "handoff not configured (503)", reply: { status: 503, code: "PLAYTEST_HANDOFF_UNAVAILABLE" }, text: /mở trên điện thoại chưa được bật/ },
    { name: "already started (409)", reply: { status: 409, code: "PLAYTEST_ALREADY_STARTED" }, text: /[Đđ]ã bắt đầu/ },
    { name: "code expired (409)", reply: { status: 409, code: "PLAYTEST_HANDOFF_EXPIRED" }, text: /hết hạn/ },
    { name: "code already used (409)", reply: { status: 409, code: "PLAYTEST_HANDOFF_USED" }, text: /đã được một điện thoại khác dùng/ },
    { name: "not recoverable (409)", reply: { status: 409, code: "PLAYTEST_HANDOFF_NOT_RECOVERABLE" }, text: /Hãy tạo mã mới/ },
    { name: "wrong tenant (404)", reply: { status: 404, code: "NOT_FOUND" }, text: /không thuộc tổ chức/ },
  ];
  for (const item of handoffErrors) {
    test(`handoff: ${item.name}`, async ({ page }) => {
      const mock = newMock({ playtest: newRow(), handoffReplies: [item.reply, 201] });
      await setup(page, mock);
      await openTab(page, `&playtest=${IDS.playtest}`);
      await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
      const alert = page.getByTestId("handoff-card").getByRole("alert");
      await expect(alert).toContainText(item.text);
      await expect(page.getByTestId("qr-code")).toHaveCount(0);
      await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
      await expect(page.getByTestId("qr-code")).toBeVisible();
      const unknownOutcome = typeof item.reply === "object" && item.reply.status >= 500;
      if (unknownOutcome) expect(mock.handoffCalls[1].key).toBe(mock.handoffCalls[0].key);
      else expect(mock.handoffCalls[1].key).not.toBe(mock.handoffCalls[0].key);
    });
  }

  test("GET 404 (another tenant) is a final error: one request, no polling, retry on demand", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), getFails: { status: 404, code: "NOT_FOUND" } });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByRole("alert").filter({ hasText: "ngoài phạm vi của bạn" })).toBeVisible();
    await page.waitForTimeout(3600);
    expect(mock.getCalls).toBe(1);
    await expect(page.getByRole("button", { name: "Bỏ lượt chạy thử này" })).toBeVisible();
    mock.getFails = null;
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
  });

  test("GET 403 is a final error too", async ({ page }) => {
    const mock = newMock({ playtest: newRow(), getFails: { status: 403, code: "FORBIDDEN" } });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByRole("alert").filter({ hasText: "Không có quyền chạy thử" })).toBeVisible();
    await page.waitForTimeout(3600);
    expect(mock.getCalls).toBe(1);
  });

  test("a failing poll keeps the last status as stale data and backs off, then recovers", async ({ page }) => {
    const mock = newMock({ playtest: newRow() });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    mock.getFails = { status: 500, code: "INTERNAL_ERROR" };
    await expect(page.getByRole("status").filter({ hasText: "Dữ liệu có thể đã cũ" })).toBeVisible({ timeout: 10_000 });
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    mock.getFails = null;
    mock.playtest = { ...(mock.playtest as PlaytestRow), status: "Launching" };
    await expect(statusBox(page)).toContainText("Đang khởi chạy", { timeout: 20_000 });
  });

  test("GET 429 with Retry-After is honoured: the next poll waits at least that long", async ({ page }) => {
    const mock = newMock({ playtest: newRow() });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(statusBox(page)).toContainText("Đã chuẩn bị");
    mock.getFails = { status: 429, code: "RATE_LIMITED", retryAfter: "7" };
    await expect.poll(() => mock.getCalls, { timeout: 8000 }).toBeGreaterThanOrEqual(2);
    const afterFirst429 = mock.getCalls;
    await page.waitForTimeout(5000);
    expect(mock.getCalls).toBe(afterFirst429); // would be +1 or +2 at the 3s cadence if Retry-After were ignored
  });
});

test.describe("package preconditions come from the server", () => {
  const cases: Array<{ name: string; patch: Partial<Mock>; missing?: RegExp; enabled: boolean }> = [
    { name: "no ReleasePackage job", patch: { jobs: [] }, missing: /Chưa dựng gói 3D/, enabled: false },
    { name: "only a legacy PlaytestPackage job", patch: { jobs: [{ id: IDS.job, status: "Succeeded", kind: "PlaytestPackage" }] }, missing: /Chưa dựng gói 3D/, enabled: false },
    { name: "job still running", patch: { jobs: [{ id: IDS.job, status: "Running", kind: "ReleasePackage" }] }, missing: /đang được dựng/, enabled: false },
    { name: "job failed", patch: { jobs: [{ id: IDS.job, status: "Failed", kind: "ReleasePackage" }] }, missing: /bị lỗi/, enabled: false },
    { name: "job succeeded but QA failed", patch: { qa: "failed" }, missing: /Gói 3D kiểm tra không đạt/, enabled: false },
    { name: "job succeeded, QA passed", patch: {}, enabled: true },
  ];
  for (const item of cases) {
    test(item.name, async ({ page }) => {
      const mock = newMock(item.patch);
      await setup(page, mock);
      await openTab(page);
      if (item.enabled) {
        await expect(create(page)).toBeEnabled();
        await expect(page.getByTestId("playtest-package")).toContainText("Sẵn sàng");
        await expect(page.getByTestId("playtest-missing")).toHaveCount(0);
      } else {
        await expect(page.getByTestId("playtest-missing")).toContainText(item.missing as RegExp);
        await expect(create(page)).toBeDisabled();
        await expect(page.getByRole("link", { name: "Mở tab Dựng gói" })).toBeVisible();
      }
      expect(mock.prepareCalls).toHaveLength(0);
    });
  }
});

test.describe("roles and boundary", () => {
  test("PlatformAdmin is not a playtest actor: no create button and no playtest request", async ({ page }) => {
    const mock = newMock({ role: 0, playtest: newRow() });
    await setup(page, mock);
    await openTab(page, `&playtest=${IDS.playtest}`);
    await expect(page.getByRole("status").filter({ hasText: "Chỉ tài khoản tổ chức chạy thử được" })).toBeVisible();
    await expect(create(page)).toHaveCount(0);
    await expect(statusBox(page)).toHaveCount(0);
    expect(mock.getCalls).toBe(0);
    expect(mock.prepareCalls).toHaveLength(0);
  });

  test("a full lifecycle never reaches redeem, start, launch-grants, launched, heartbeat, events or complete", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (request) => { if (request.url().includes("/api/playtests")) requests.push(`${request.method()} ${new URL(request.url()).pathname}`); });
    const mock = newMock();
    await setup(page, mock);
    await openTab(page);
    await create(page).click();
    await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
    await expect(page.getByTestId("qr-code")).toBeVisible();
    mock.progress = ["Launching", "Running", "Completed"]; // the Mobile app now takes over
    await expect(statusBox(page)).toContainText("Đã hoàn tất", { timeout: 25_000 });
    expect(mock.forbidden).toEqual([]);
    expect(requests.some((line) => /redeem|\/start|launch-grants|launched|heartbeat|events:batch|\/complete/.test(line))).toBe(false);
    expect(requests.some((line) => line.startsWith("POST") && line.endsWith("/handoffs"))).toBe(true);
  });
});

test.describe("ordering guard", () => {
  const make = (status: string, extra: Partial<PlaytestStatus> = {}) => ({ id: IDS.playtest, status, grant: null, ...extra }) as PlaytestStatus;

  test("a response behind the shown state, or a different terminal state, is ignored", () => {
    expect(acceptStatus(undefined, make("Created")).status).toBe("Created");
    expect(acceptStatus(make("Launching"), make("Created")).status).toBe("Launching");
    expect(acceptStatus(make("Running"), make("Launching")).status).toBe("Running");
    expect(acceptStatus(make("Cancelled"), make("Running")).status).toBe("Cancelled");
    expect(acceptStatus(make("Cancelled"), make("Completed")).status).toBe("Cancelled");
    expect(acceptStatus(make("Created"), make("Cancelled")).status).toBe("Cancelled");
    expect(acceptStatus(make("Launching", { grant: { generation: 2, issuedAt: "", expiresAt: "" } }), make("Launching", { grant: { generation: 1, issuedAt: "", expiresAt: "" } })).grant?.generation).toBe(2);
    expect(acceptStatus(make("Created"), { ...make("Running"), id: IDS.playtest2 }).id).toBe(IDS.playtest2);
  });
});

type JourneyCase = {
  name: string;
  patch: Partial<Mock>;
  next: string | null;
  steps: Record<string, { state: string; text: RegExp }>;
};

const journeyCases: JourneyCase[] = [
  {
    name: "no version yet: snapshot is next, later steps have no data",
    patch: { versions: false, draftCount: 1 },
    next: "snapshot",
    steps: { draft: { state: "done", text: /1 bản nháp/ }, validate: { state: "unknown", text: /Chưa có dữ liệu/ }, snapshot: { state: "todo", text: /Chưa có phiên bản/ }, package: { state: "unknown", text: /Chưa có dữ liệu/ }, readiness: { state: "unknown", text: /Chưa có dữ liệu/ }, review: { state: "unknown", text: /Chưa có dữ liệu/ }, release: { state: "unknown", text: /Chưa có dữ liệu/ }, publish: { state: "unknown", text: /Chưa có dữ liệu/ } },
  },
  {
    name: "no draft: the draft step is next",
    patch: { versions: false, draftCount: 0 },
    next: "draft",
    steps: { draft: { state: "todo", text: /Chưa có bản nháp/ } },
  },
  {
    name: "scenario without draft counts: draft step has no data and is next",
    patch: { versions: false, draftCount: undefined },
    next: "draft",
    steps: { draft: { state: "unknown", text: /Chưa có dữ liệu/ } },
  },
  {
    name: "version without package job: build package is next",
    patch: { readiness: { packageJob: null, outcome: null, blockerCount: 0, confirmationReviewId: null, technicalReady: false, missing: ["PACKAGE_VALIDATION_REQUIRED"] }, jobs: [] },
    next: "package",
    steps: { snapshot: { state: "done", text: /Đã có v1/ }, package: { state: "todo", text: /Chưa dựng gói/ }, readiness: { state: "todo", text: /Chưa có kết quả kiểm tra/ }, review: { state: "todo", text: /Chưa gửi thẩm định/ }, release: { state: "todo", text: /Chưa có bản phát hành/ } },
  },
  {
    name: "job running: package is active and still next",
    patch: { readiness: { packageJob: { jobId: IDS.job, status: "Running", currentAttemptId: "att-1" }, outcome: null, blockerCount: 0, confirmationReviewId: null, technicalReady: false, missing: ["PACKAGE_VALIDATION_REQUIRED"] }, jobs: [{ id: IDS.job, status: "Running", kind: "ReleasePackage" }] },
    next: "package",
    steps: { package: { state: "active", text: /Đang dựng/ } },
  },
  {
    name: "job Succeeded is not QA Passed: package done, readiness still open",
    patch: { readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: null, blockerCount: 0, confirmationReviewId: null, technicalReady: false, missing: ["PACKAGE_VALIDATION_REQUIRED"] } },
    next: "readiness",
    steps: { package: { state: "done", text: /Dựng xong/ }, readiness: { state: "todo", text: /Chưa có kết quả kiểm tra/ } },
  },
  {
    name: "QA passed without confirmation: readiness is active",
    patch: {},
    next: "readiness",
    steps: { package: { state: "done", text: /Dựng xong/ }, readiness: { state: "active", text: /Kiểm tra đạt, chờ chốt/ } },
  },
  {
    name: "QA failed: readiness blocked",
    patch: { readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Failed", blockerCount: 2, confirmationReviewId: null, technicalReady: false, missing: ["QA_NOT_PASSED"] } },
    next: "readiness",
    steps: { readiness: { state: "blocked", text: /Kiểm tra không đạt/ } },
  },
  {
    name: "technically ready and not submitted: review is next",
    patch: { readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", technicalReady: true, missing: [] } },
    next: "review",
    steps: { readiness: { state: "done", text: /Đã chốt gói/ }, review: { state: "todo", text: /Chưa gửi thẩm định/ } },
  },
  {
    name: "submitted: review is active; approval stays independent of technical state",
    patch: { reviewStatus: "Submitted" },
    next: "readiness",
    steps: { readiness: { state: "active", text: /chờ chốt/ }, review: { state: "active", text: /Chờ thẩm định/ } },
  },
  {
    name: "approved and ready, no release: create release is next",
    patch: { reviewStatus: "Approved", readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", technicalReady: true, missing: [] } },
    next: "release",
    steps: { review: { state: "done", text: /Đạt thẩm định/ }, release: { state: "todo", text: /Chưa có bản phát hành/ }, publish: { state: "todo", text: /Chưa phát hành/ } },
  },
  {
    name: "Built release: publish is next, Built is not Published",
    patch: { reviewStatus: "Approved", release: "Built", readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", technicalReady: true, missing: [] } },
    next: "publish",
    steps: { release: { state: "done", text: /Đã tạo/ }, publish: { state: "todo", text: /Đã tạo, chưa phát hành/ } },
  },
  {
    name: "Published: every main step is done",
    patch: { reviewStatus: "Approved", release: "Published", readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", technicalReady: true, missing: [] } },
    next: null,
    steps: { publish: { state: "done", text: /Đã phát hành/ } },
  },
  {
    name: "Revoked release is blocked, not published",
    patch: { reviewStatus: "Approved", release: "Revoked", readiness: { packageJob: { jobId: IDS.job, status: "Succeeded", currentAttemptId: "att-1" }, outcome: "Passed", blockerCount: 0, confirmationReviewId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", technicalReady: true, missing: [] } },
    next: "publish",
    steps: { publish: { state: "blocked", text: /Đã thu hồi/ } },
  },
  {
    name: "readiness unreadable: its steps say so and review is still read from the version",
    patch: { readiness: "error", reviewStatus: "Rejected" },
    next: "package",
    steps: { package: { state: "unknown", text: /Chưa có dữ liệu/ }, readiness: { state: "unknown", text: /Chưa có dữ liệu/ }, review: { state: "blocked", text: /Chưa đạt thẩm định/ } },
  },
  {
    name: "releases unreadable: release steps say so",
    patch: { release: "error", reviewStatus: "Approved" },
    next: "readiness",
    steps: { release: { state: "unknown", text: /Chưa có dữ liệu/ }, publish: { state: "unknown", text: /Chưa có dữ liệu/ } },
  },
  {
    name: "no review status from the server: review is not guessed",
    patch: { reviewStatus: undefined },
    next: "readiness",
    steps: { review: { state: "unknown", text: /Chưa có dữ liệu/ } },
  },
];

test.describe("journey", () => {
  for (const item of journeyCases) {
    test(item.name, async ({ page }) => {
      const mock = newMock(item.patch);
      await setup(page, mock);
      await page.goto(`${base}?tab=content`);
      const journey = page.getByTestId("journey");
      await expect(journey).toBeVisible();
      await expect(journey.getByRole("listitem")).toHaveCount(8); // QR is an optional action inside the Android panel.
      for (const [id, expected] of Object.entries(item.steps)) {
        const step = journey.locator(`[data-step='${id}']`);
        await expect(step).toHaveAttribute("data-state", expected.state);
        await expect(step).toContainText(expected.text);
      }
      if (item.next) {
        await expect(journey.locator("[data-next='true']")).toHaveAttribute("data-step", item.next);
        await expect(journey.locator("[data-next='true']")).toContainText("Bước tiếp theo");
        await expect(journey.locator("[data-next='true']")).toHaveAttribute("aria-current", "step");
      } else {
        await expect(journey.locator("[data-next='true']")).toHaveCount(0);
      }
      // Draft validation is never stored by the server: it is always "no data" and never the next step.
      await expect(journey.locator("[data-step='validate']")).toHaveAttribute("data-state", "unknown");
      await expect(journey.locator("[data-step='validate'][data-next='true']")).toHaveCount(0);
      // The three independent gates are still there once a version is selected.
      if (item.patch.versions !== false) await expect(page.getByRole("list", { name: /Ba điều kiện độc lập/ })).toBeVisible();
    });
  }

  test("the next step links to where it is done; Android QR stays hidden before the package passes", async ({ page }) => {
    const mock = newMock({ readiness: { packageJob: null, outcome: null, blockerCount: 0, confirmationReviewId: null, technicalReady: false, missing: ["PACKAGE_VALIDATION_REQUIRED"] }, jobs: [] });
    await setup(page, mock);
    await page.goto(`${base}?tab=content`);
    const journey = page.getByTestId("journey");
    await expect(journey.locator("[data-step='package']")).toHaveAttribute("data-state", "todo");
    await expect(journey.locator("[data-step='playtest']")).toHaveCount(0);
    await expect(journey.locator("[data-step='playtest'][data-next='true']")).toHaveCount(0);
    await journey.getByRole("button", { name: "Mở Dựng gói" }).click();
    await expect(page).toHaveURL(/tab=build/);
    await expect(page.getByRole("tab", { name: "Thử 3D" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Mở QR Android" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Chơi thử 2D" })).toBeVisible();
  });
});

test.describe("layout", () => {
  for (const width of [375, 1440]) {
    for (const scheme of ["light", "dark"] as const) {
      test(`playtest tab and journey fit ${width}px ${scheme}`, async ({ page }, testInfo) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 });
        const mock = newMock({ playtest: newRow() });
        await setup(page, mock);
        await openTab(page, `&playtest=${IDS.playtest}`);
        await page.getByRole("button", { name: "Tạo mã QR mở trên điện thoại" }).click();
        await expect(page.getByTestId("qr-code")).toBeVisible();
        await expect(page.getByRole("button", { name: "Về gói Android" })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        const box = await page.getByTestId("qr-code").boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
        for (const button of await page.getByTestId("handoff-card").getByRole("button").all()) {
          const size = await button.boundingBox();
          expect(size && size.height >= 40).toBe(true);
        }
        await page.screenshot({ path: testInfo.outputPath(`playtest-${scheme}-${width}.png`), fullPage: true });
      });
    }
  }
});
