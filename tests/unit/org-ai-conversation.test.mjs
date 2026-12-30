import assert from "node:assert/strict";
import test from "node:test";

import { appendMessage, conversationKey, forgetHistory, historyFor, historyPolicy, memoryScope, newConversation, settleMessage } from "../../src/features/org-ai/conversation.ts";

const a = conversationKey("/workspace/buildings/a", "ifc");
const b = conversationKey("/workspace/buildings/b", "overview");
const scenario = conversationKey("/workspace/buildings/a/scenarios/one", null);
const user = { id: "m1", role: "user", text: "A", operation: "Answer", at: 1 };
const reply = { id: "m2", role: "assistant", requestId: "r1", operation: "Answer", at: 2 };
const limits = { operation: "Answer", historyVersion: 1, maxHistoryTokens: 2000, maxHistoryPairs: 8 };
const policy = historyPolicy(limits);
const result = { requestId: "r1", operation: "Answer", historyEligible: true, status: "Succeeded", resultType: "KnowledgeAnswer", result: { answer: "private" } };
const context = { buildingId: "a", scenarioId: "one", draftId: "d", draftEtag: '"5"', revisionId: "v", infrastructureId: "i" };
const scope = memoryScope(context);

test("history policy needs explicit supported limits and respects smaller server caps", () => {
  assert.deepEqual(policy, { tokens: 500, pairs: 1 });
  assert.deepEqual(historyPolicy({ ...limits, maxHistoryTokens: 250, maxHistoryPairs: 1 }), { tokens: 250, pairs: 1 });
  assert.deepEqual(historyPolicy({ ...limits, operation: "ScenarioDraft", maxHistoryTokens: 501 }), policy);
  for (const patch of [{ historyVersion: undefined }, { historyVersion: 2 }, { operation: "TraineeAnswer" },
    { maxHistoryTokens: "1" }, { maxHistoryTokens: -1 }, { maxHistoryPairs: 0 }, { maxHistoryPairs: 1.5 }]) {
    assert.equal(historyPolicy({ ...limits, ...patch }), undefined);
  }
});

test("history carries only recent eligible request ids, never copied text, answers or unsaved fields", () => {
  let threads = {};
  for (let n = 1; n <= 5; n++) {
    const requestId = "r" + n;
    threads = appendMessage(threads, scenario, user);
    threads = appendMessage(threads, scenario, { ...reply, requestId, memoryScope: scope });
    threads = settleMessage(threads, scenario, { ...result, requestId });
  }
  assert.deepEqual(historyFor(threads[scenario], scope, policy), { version: 1, requestIds: ["r5"], maxTokens: 500 });
  assert.equal(historyFor(threads[scenario], scope, undefined), undefined);
  for (const patch of [{ draftEtag: '"6"' }, { draftId: "other" }, { revisionId: "other" }, { infrastructureId: "other" },
    { scenarioId: "other" }, { buildingId: "other" }, { changes: { audience: "Evacuee" } }]) {
    assert.equal(historyFor(threads[scenario], memoryScope({ ...context, ...patch }), policy), undefined);
  }
  assert.equal(historyFor(threads[scenario], memoryScope(), policy), undefined);
});

test("one latest eligible pair survives a late result, another scope and a lower token budget", () => {
  let threads = {};
  for (const requestId of ["old", "latest", "other", "blocked"]) {
    threads = appendMessage(threads, scenario, { ...reply, requestId, memoryScope: requestId === "other" ? "general" : scope });
  }
  for (const requestId of ["latest", "other", "blocked", "old"]) {
    threads = settleMessage(threads, scenario, { ...result, requestId, resultWithheld: requestId === "blocked" });
  }
  const lower = historyPolicy({ ...limits, operation: "ScenarioDraft", maxHistoryTokens: 180 });
  assert.deepEqual(historyFor(threads[scenario], scope, lower), { version: 1, requestIds: ["latest"], maxTokens: 180 });
});

test("failed, withheld, blocked, pending, opted out and unapproved turns are excluded", () => {
  const base = appendMessage({}, scenario, { ...reply, memoryScope: scope });
  assert.equal(historyFor(base[scenario], scope, policy), undefined);
  for (const patch of [{ status: "Failed" }, { resultWithheld: true }, { resultType: "InsufficientEvidence" },
    { resultType: "RejectedBySafetyGate" }, { historyEligible: undefined }, { result: null }, { operation: "TraineeAnswer" }]) {
    const threads = settleMessage(base, scenario, { ...result, ...patch });
    assert.equal(historyFor(threads[scenario], scope, policy), undefined);
  }
  const off = settleMessage(appendMessage({}, a, reply), a, result);
  assert.equal(historyFor(off[a], scope, policy), undefined);
  assert.deepEqual(settleMessage(newConversation(base, scenario), scenario, result), {});
});

test("general, building, scenario and access conversations have separate scopes", () => {
  const general = conversationKey("/workspace/ai", null);
  assert.equal(general, conversationKey("/workspace/buildings", null));
  assert.equal(a, conversationKey("/workspace/buildings/a", "scenarios"));
  assert.equal(scenario, conversationKey("/workspace/buildings/a/scenarios/one/versions", null));
  const scopes = [general, a, b, scenario, conversationKey("/workspace/buildings/a/scenarios/two", null),
    conversationKey("/workspace/buildings/b/scenarios/one", null), conversationKey("/workspace/buildings/a", "access")];
  assert.equal(new Set(scopes).size, scopes.length);
});

test("late reply uses its original thread, duplicate tracking is idempotent", () => {
  const first = appendMessage({}, a, user);
  const switched = appendMessage(first, b, { ...user, id: "other", text: "B" });
  const answered = appendMessage(switched, a, reply);
  assert.deepEqual(answered[a], [user, reply]);
  assert.equal(answered[b], switched[b]);
  assert.equal(appendMessage(answered, a, { ...reply, id: "m3" }), answered);
});

test("new conversation only clears the chosen thread", () => {
  const first = appendMessage(appendMessage({}, a, user), scenario, reply);
  const fresh = newConversation(first, scenario);
  assert.equal(fresh[scenario], undefined);
  assert.deepEqual(fresh[a], [user]);
  assert.deepEqual(first[scenario], [reply]);
});

test("opting out keeps visible messages and prevents reuse even after refetching a late result", () => {
  const first = appendMessage({}, scenario, { ...reply, memoryScope: scope, eligible: true });
  const off = forgetHistory(first, scenario);
  assert.equal(off[scenario][0].requestId, reply.requestId);
  assert.equal(historyFor(settleMessage(off, scenario, result)[scenario], scope, policy), undefined);
});
