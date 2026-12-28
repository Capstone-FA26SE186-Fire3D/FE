import { strict as assert } from "node:assert";
import test from "node:test";
import { BoxGeometry, Group, Mesh } from "three";
import { createV1Actions } from "@/features/scenario-editor/panels/v1/actions";
import { pickedPart, resolveAnchorPose } from "@/features/scenario-editor/scene/anchor-placement";
import { applyCommand, revertCommand } from "@/features/scenario-editor/store/commands";
import { anchorPoseFor, anchorTarget, shapeFor } from "@/features/scenario-editor/v1/equipment-anchor";
import { IDENTITY_MATRIX, IDENTITY_QUATERNION } from "@/features/scenario-editor/v1/matrix";
import { readObjects } from "@/features/scenario-editor/v1/state";

const geometry = {
  floors: [{ id: "ground", transform: IDENTITY_MATRIX }],
  semantic: [
    { floorId: "ground", ifcGlobalId: "door2", nodeId: "frame", semanticType: "IfcDoor" },
    { floorId: "ground", ifcGlobalId: "wall5", nodeId: "panel", semanticType: "IfcWallStandardCase" },
    { floorId: "upper", ifcGlobalId: "wall6", nodeId: "above", semanticType: "IfcWall" },
  ],
};
const draft = { objects: [{
  kind: "Equipment", capability: { id: "extinguisher.portable", version: "1" },
  placement: { floorId: "ground", position: { x: 4.037, y: 0, z: 1.134 }, rotation: IDENTITY_QUATERNION },
}] };
const [device] = readObjects(draft);

function fixture() {
  const model = new Group();
  const frame = new Group();
  frame.name = "frame";
  frame.position.z = 5;
  const leaf = new Mesh(new BoxGeometry(2, 2.4, 0.2));
  leaf.name = "frame_1";
  frame.add(leaf);
  const wall = new Mesh(new BoxGeometry(4, 3, 0.24));
  wall.position.x = -2;
  wall.rotation.y = Math.PI / 2;
  wall.name = "panel";
  model.add(frame, wall);
  return { model, leaf, wall };
}

function command(state, anchor, pose) {
  let edit;
  const actions = createV1Actions(build => { edit = build(state, 1, { kind: "object", index: 0 }, 1); }, () => {}, geometry);
  actions.setAnchor(0, anchor, pose);
  return edit;
}

test("door group and wall move the portable extinguisher with one reversible edit per change", () => {
  const { model, leaf } = fixture();
  const resolve = request => resolveAnchorPose(model, request);
  const door = anchorTarget(device, geometry, "door2");
  assert.equal(pickedPart(leaf, new Set(door.nodes)), "frame");
  const beside = anchorPoseFor(device, door, resolve);
  assert.deepEqual(beside.position, { x: 1.14, y: 0, z: 4.79 });
  const first = applyCommand(draft, command(draft, "door2", beside));
  const [linked] = readObjects(first);
  assert.equal(linked.anchorId, "door2");
  assert.deepEqual(shapeFor(linked), shapeFor(device));
  assert.equal(shapeFor(linked).mount, "stand");
  const against = anchorPoseFor(linked, anchorTarget(linked, geometry, "wall5"), resolve);
  assert.deepEqual(against.position, { x: -1.77, y: 0, z: 1.86 });
  const change = command(first, "wall5", against);
  const second = applyCommand(first, change);
  assert.notDeepEqual(second.objects[0].placement.rotation, first.objects[0].placement.rotation);
  assert.deepEqual(revertCommand(second, change), first);
  const detached = applyCommand(second, command(second, undefined));
  assert.equal(detached.objects[0].anchorId, undefined);
  assert.deepEqual(detached.objects[0].placement, second.objects[0].placement);
});

test("repair a saved link on a translated floor and use a picked point on the opposite wall face", () => {
  const { model } = fixture();
  model.position.set(20, 3, 7);
  const transform = [...IDENTITY_MATRIX];
  transform.splice(12, 3, 20, 3, 7);
  const info = { ...geometry, floors: [{ id: "ground", transform }] };
  const old = { objects: [{ ...draft.objects[0], anchorId: "wall5" }] };
  const [linked] = readObjects(old);
  const pose = anchorPoseFor(linked, anchorTarget(linked, info, "wall5"), r => resolveAnchorPose(model, r), { x: 17.88, y: 4, z: 7.4 });
  assert.deepEqual(pose.position, { x: -2.23, y: 0, z: 0.4 });
  const repair = command(old, "wall5", pose);
  assert.deepEqual(revertCommand(applyCommand(old, repair), repair), old);
});

test("unavailable meshes, other floors and IFC-native capabilities do not get a guessed pose", () => {
  assert.equal(anchorTarget(device, geometry, "wall6"), null);
  assert.equal(anchorTarget({ ...device, kind: "BlockedElement" }, geometry, "door2"), null);
  assert.equal(anchorTarget({ ...device, capability: { id: "door.exit" } }, geometry, "door2"), null);
  assert.equal(anchorPoseFor(device, anchorTarget(device, geometry, "wall5"), r => resolveAnchorPose(new Group(), r)), null);
});
