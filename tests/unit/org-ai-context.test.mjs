import assert from "node:assert/strict";
import test from "node:test";

import { matchingEditor, organizationContext, previewChanges } from "../../src/features/org-ai/organization-context.ts";
import { scenarioDraftBody } from "../../src/features/org-ai/scenario-draft-body.ts";

const page = { buildingId: "b", scenarioId: "s", verified: true, buildingName: "private" };
const draft = {
  audience: "Evacuee", workingHours: "OffHours", objects: [{ id: "private" }], geometry: { ifc: "private" },
  assumption: { time: "22h", location: "Tầng 2", cause: "Chập điện", peoplePresent: 0, contact: "private" },
};
const fields = previewChanges(draft, {});
const ids = { buildingId: "b", scenarioId: "s", draftId: "d", draftEtag: '"4"', revisionId: "r", infrastructureId: "i" };
const editor = { ...ids, fields };

test("saved context uses verified ids only and never includes the raw draft or preview by default", () => {
  assert.deepEqual(organizationContext(page, 1, true, editor, []), { version: 1, ...ids });
  assert.deepEqual(organizationContext({ ...page, scenarioId: null }, 1, true, editor, fields), { version: 1, buildingId: "b" });
  assert.deepEqual(organizationContext(page, 1, true, { ...editor, draftEtag: null }, fields), { version: 1, buildingId: "b", scenarioId: "s" });
});

test("only explicit preview selections go to changes, including zero people", () => {
  assert.equal(fields.length, 6);
  const selected = fields.filter(({ key }) => ["workingHours", "assumption.peoplePresent"].includes(key));
  assert.deepEqual(organizationContext(page, 1, true, editor, selected), {
    version: 1, ...ids, changes: { workingHours: "OffHours", "assumption.peoplePresent": 0 },
  });
  assert.equal(JSON.stringify(organizationContext(page, 1, true, editor, fields)).includes("private"), false);
  const edited = { ...editor, fields: previewChanges({ ...draft, workingHours: "InHours" }, {}) };
  assert.equal(organizationContext(page, 1, true, edited, selected).changes, undefined);
});

test("unchanged, blank, deleted, out-of-range and non-enum values cannot be selected", () => {
  assert.deepEqual(previewChanges(draft, draft), []);
  assert.deepEqual(previewChanges({}, draft), []);
  for (const peoplePresent of [-1, 1.2, 100001, "3", null]) {
    assert.deepEqual(previewChanges({
      audience: "__proto__", workingHours: "constructor",
      assumption: { time: "x".repeat(101), location: "   ", cause: "x".repeat(501), peoplePresent },
    }, {}), []);
  }
});

test("switching buildings or scenarios drops the draft and its infrastructure pin", () => {
  for (const other of [{ ...page, buildingId: "other" }, { ...page, scenarioId: "other" }]) {
    const scope = matchingEditor(other, editor);
    assert.equal(scope, null);
    assert.deepEqual(scenarioDraftBody(other.buildingId, "test", scope), { buildingId: other.buildingId, prompt: "test" });
    assert.deepEqual(organizationContext(other, 1, true, editor, fields), { version: 1, buildingId: other.buildingId, scenarioId: other.scenarioId });
  }
});

test("opt-out, unknown server version and unverified page never attach context, legacy draft retains its pin", () => {
  for (const version of [undefined, 0, 2, "1"]) assert.equal(organizationContext(page, version, true, editor, fields), undefined);
  assert.equal(organizationContext(page, 1, false, editor, fields), undefined);
  assert.equal(organizationContext({ ...page, verified: false }, 1, true, editor, fields), undefined);
  assert.deepEqual(scenarioDraftBody("b", "test", matchingEditor(page, editor)), { buildingId: "b", prompt: "test", infrastructureId: "i" });
});
