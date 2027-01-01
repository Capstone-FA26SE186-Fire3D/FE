import test from "node:test";
import assert from "node:assert/strict";
import { processingMilestones, matchesAttempt } from "@/features/processing/milestones";
import { derivePipelineProgress } from "@/features/buildings/pipeline";

for (const target of ["model", "android"]) {
  test(`${target} only advances at confirmed milestones and resets on retry`, () => {
    const count = (status, check) => processingMilestones(target, status, check)?.completed;
    assert.equal(count("Queued"), 0);
    assert.equal(count("running"), 1);
    assert.equal(count("Succeeded"), 2);
    assert.equal(count("Succeeded", "passed"), 3);
    assert.equal(count("Queued", "passed"), 0);
    assert.equal(count("Running", "passed"), 1);
    for (const status of ["Failed", "Cancelled", "Expired", undefined, "Unknown"]) {
      assert.equal(processingMilestones(target, status, "passed"), null);
    }
    for (const check of ["failed", "unavailable"]) {
      const result = processingMilestones(target, "Succeeded", check);
      assert.equal(result.completed, 2);
      assert.equal(result.tone, "blocked");
    }
  });
}

const run = { processingJobId: "job", processingAttemptId: "attempt", revisionId: "revision", status: "Passed" };
const qa = { jobId: "job", currentAttemptId: "attempt", validationRuns: { items: [run] } };
test("QA belongs to the selected job and its current attempt", () => {
  assert.ok(matchesAttempt("job", "attempt", qa, run));
  assert.ok(!matchesAttempt("job", null, qa, run));
  assert.ok(!matchesAttempt("other", "attempt", qa, run));
  assert.ok(!matchesAttempt("job", "attempt", { ...qa, currentAttemptId: "old" }, run));
  assert.ok(!matchesAttempt("job", "attempt", qa, { ...run, processingJobId: "other" }));
});

const revision = { id: "revision", status: "Processing", sourceDocument: { quarantineStatus: "Accepted" } };
const job = { id: "job", status: "Succeeded", revisionId: "revision", kind: "Geometry" };
const detail = { currentAttemptId: "attempt" };
function model(changes = {}, overrides = {}) {
  return derivePipelineProgress({
    revision, loaded: true, currentIssues: [], hasNewerRevision: false,
    pipeline: { job, detail, qa, ...changes }, ...overrides,
  }).milestones;
}

test("IFC waits for the current check and issues, including after a reload", () => {
  assert.equal(model().completed, 3);
  assert.equal(model({ qa: null }).completed, 2);
  assert.equal(model({ qaError: new Error("offline") }).tone, "blocked");
  assert.equal(model({ detail: { currentAttemptId: "retry" } }).tone, "blocked");
  assert.equal(model({}, { currentIssues: undefined }).completed, 2);
  assert.equal(model({}, { currentIssues: [{ severity: "Critical" }] }).tone, "blocked");
  assert.equal(model({}, { loaded: false }), null);
  assert.equal(model({}, { revision: { ...revision, id: "another" } }), null);
  assert.equal(model({}, { revision: { ...revision, status: "Superseded" } }), null);
});
