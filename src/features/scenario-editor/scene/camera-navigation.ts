import { MOUSE, TOUCH, Vector3 } from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export function setDragMode(orbit: OrbitControls, pan: boolean) {
  orbit.mouseButtons.LEFT = pan ? MOUSE.PAN : MOUSE.ROTATE;
  orbit.touches.ONE = pan ? TOUCH.PAN : TOUCH.ROTATE;
}

/** Translate both ends of the view together, so walking never changes pitch or zoom. */
export function stepCamera(orbit: OrbitControls, key: string) {
  if (!orbit.enabled || !/^[wasdqe]$/i.test(key)) return false;
  const position = orbit.object.position;
  const step = Math.min(0.5, Math.max(0.05, position.distanceTo(orbit.target) * 0.025));
  const direction = new Vector3().subVectors(orbit.target, position);
  direction.y = 0;
  direction.normalize();
  switch (key.toLowerCase()) {
    case "s": direction.negate(); break;
    case "a": direction.cross(orbit.object.up).negate(); break;
    case "d": direction.cross(orbit.object.up); break;
    case "q": direction.set(0, -1, 0); break;
    case "e": direction.set(0, 1, 0); break;
  }
  position.addScaledVector(direction, step);
  orbit.target.addScaledVector(direction, step);
  orbit.update();
  return true;
}
