import { strict as assert } from "node:assert";
import test from "node:test";
import { Box3, MeshStandardMaterial, PerspectiveCamera, Vector3 } from "three";
import { fitModelDistance, ModelOpacity } from "@/features/scenario-editor/scene/model-view";

test("see-through keeps original glass, mask and opaque material settings across repeated switches and reloads", () => {
  const panel = new MeshStandardMaterial({ alphaTest: 0.5 });
  const glass = new MeshStandardMaterial({ opacity: 0.25, transparent: true, depthWrite: false });
  const display = new ModelOpacity();
  display.register(panel);
  display.register(glass);
  display.setSeeThrough(true);
  assert.ok(panel.opacity > 0 && panel.opacity < 0.5);
  assert.equal(panel.alphaTest, panel.opacity * 0.5);
  assert.ok(glass.opacity < panel.opacity);
  assert.equal(panel.transparent, true);
  assert.equal(panel.depthWrite, false);
  display.register(panel);
  display.setSeeThrough(true);
  display.setSeeThrough(false);
  assert.deepEqual([panel.opacity, panel.transparent, panel.alphaTest, panel.depthWrite], [1, false, 0.5, true]);
  assert.deepEqual([glass.opacity, glass.transparent, glass.depthWrite], [0.25, true, false]);
  display.clear();
  display.setSeeThrough(true);
  assert.equal(panel.opacity, 1);
});

test("fit respects the chosen angle and frames a long building in both portrait and landscape", () => {
  const bounds = new Box3(new Vector3(-45, -3, 28), new Vector3(31, 14, 44));
  const centre = bounds.getCenter(new Vector3());
  for (const aspect of [0.6, 2]) {
    const camera = new PerspectiveCamera(50, aspect, 0.05, 2000);
    const axis = new Vector3(0.9, 0.5, 0.3).normalize();
    camera.position.copy(centre).add(axis);
    camera.lookAt(centre);
    camera.position.copy(centre).addScaledVector(axis, fitModelDistance(camera, bounds));
    camera.updateMatrixWorld();
    let extent = 0;
    for (const x of [-45, 31]) for (const y of [-3, 14]) for (const z of [28, 44]) {
      const ndc = new Vector3(x, y, z).project(camera);
      assert.ok(Math.abs(ndc.z) < 1);
      extent = Math.max(extent, Math.abs(ndc.x), Math.abs(ndc.y));
    }
    assert.ok(extent >= 0.79 && extent <= 0.81);
  }
});
