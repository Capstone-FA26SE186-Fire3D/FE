import { strict as assert } from "node:assert";
import test from "node:test";
import { MOUSE, PerspectiveCamera, TOUCH, Vector3 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { setDragMode, stepCamera } from "@/features/scenario-editor/scene/camera-navigation";

function controls() {
  const camera = new PerspectiveCamera();
  camera.position.set(3, 5, 4);
  return new OrbitControls(camera);
}

test("hand mode pans with left drag and one finger, and returns to rotation", () => {
  const orbit = controls();
  setDragMode(orbit, true);
  assert.equal(orbit.mouseButtons.LEFT, MOUSE.PAN);
  assert.equal(orbit.touches.ONE, TOUCH.PAN);
  setDragMode(orbit, false);
  assert.equal(orbit.mouseButtons.LEFT, MOUSE.ROTATE);
  assert.equal(orbit.touches.ONE, TOUCH.ROTATE);
  assert.equal(orbit.mouseButtons.RIGHT, MOUSE.PAN);
});

test("left drag and one-finger drag translate both axes without turning or zooming", () => {
  for (const pointerType of ["mouse", "touch"]) {
    const orbit = controls();
    const canvas = Object.assign(new EventTarget(), {
      clientHeight: 600, clientWidth: 800, style: {}, getRootNode: () => canvas,
      setPointerCapture() {}, releasePointerCapture() {},
    });
    orbit.connect(canvas);
    setDragMode(orbit, true);
    const before = orbit.object.position.clone();
    const send = (type, x, y) => canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerType, pointerId: 1, button: 0, clientX: x, clientY: y, pageX: x, pageY: y,
    }));
    send("pointerdown", 200, 200);
    send("pointermove", 250, 230);
    send("pointerup", 250, 230);
    const delta = orbit.target.clone().applyQuaternion(orbit.object.quaternion.clone().invert());
    assert.ok(delta.x < 0 && delta.y > 0);
    assert.ok(Math.abs(delta.z) < 1e-8);
    assert.ok(orbit.object.position.clone().sub(orbit.target).distanceTo(before) < 1e-8);
    orbit.dispose();
  }
});

test("camera steps move in view-relative directions without rotating or changing distance", () => {
  const orbit = controls();
  const offset = orbit.object.position.clone();
  const rotation = orbit.object.quaternion.clone();
  for (const [key, reverse, direction] of [["w", "s", [-3, 0, -4]], ["D", "a", [4, 0, -3]], ["e", "q", [0, 1, 0]]]) {
    assert.ok(stepCamera(orbit, key));
    assert.ok(orbit.target.clone().normalize().distanceTo(new Vector3(...direction).normalize()) < 1e-8);
    assert.ok(orbit.object.position.clone().sub(orbit.target).distanceTo(offset) < 1e-8);
    assert.ok(orbit.object.quaternion.angleTo(rotation) < 1e-6);
    assert.ok(stepCamera(orbit, reverse));
    assert.ok(orbit.object.position.distanceTo(offset) < 1e-8);
  }
  assert.equal(stepCamera(orbit, "Escape"), false);
  orbit.enabled = false;
  assert.equal(stepCamera(orbit, "w"), false);
  assert.ok(orbit.target.length() < 1e-8);
});
