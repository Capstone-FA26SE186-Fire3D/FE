import * as THREE from "three";
import type { ScenePalette } from "./palette";

/** Height of the horizontal cut above the storey floor: through doors and windows, above most furniture. */
const CUT_HEIGHT = 1.2;
/** Pixels per metre. */
export const PLAN_ZOOM = { min: 2, max: 400 };

const counting = (side: THREE.Side, operation: THREE.StencilOp, cut: THREE.Plane) => new THREE.MeshBasicMaterial({
  side, colorWrite: false, depthWrite: false, depthTest: false, clippingPlanes: [cut],
  stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: operation,
});

/**
 * The storey seen straight from above, like a floor plan. The camera zoom is pixels per metre. Whatever the cut goes
 * through (walls, door leaves, windows) is filled: looking down, a body the cut opens shows one more inner face than outer
 * faces, and the stencil buffer counts that, so it needs no knowledge of which part is a wall.
 */
export class PlanView {
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  private readonly cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  private readonly surface = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { floorY: { value: 0 }, cutY: { value: CUT_HEIGHT }, floorColor: { value: new THREE.Color() }, objectColor: { value: new THREE.Color() }, voidColor: { value: new THREE.Color() } },
    vertexShader: "varying float height; void main() { vec4 world = modelMatrix * vec4(position, 1.0); height = world.y; gl_Position = projectionMatrix * viewMatrix * world; }",
    fragmentShader: `uniform float floorY; uniform float cutY; uniform vec3 floorColor; uniform vec3 objectColor; uniform vec3 voidColor; varying float height;
      void main() {
        if (height > cutY) discard;
        float above = height - floorY;
        gl_FragColor = vec4(above < -0.35 ? voidColor : mix(floorColor, objectColor, smoothstep(0.08, 0.9, above)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  private readonly inner = counting(THREE.BackSide, THREE.IncrementWrapStencilOp, this.cut);
  private readonly outer = counting(THREE.FrontSide, THREE.DecrementWrapStencilOp, this.cut);
  private readonly section = new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 0 });
  private readonly sheet = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.section);
  private readonly sheetScene = new THREE.Scene().add(this.sheet);

  setPalette(palette: ScenePalette) {
    const { floorColor, objectColor, voidColor } = this.surface.uniforms;
    (floorColor.value as THREE.Color).set(palette.planFloor);
    (objectColor.value as THREE.Color).set(palette.planObject);
    (voidColor.value as THREE.Color).set(palette.clear);
    this.section.color.set(palette.planWall);
  }

  setFloor(elevation: number) {
    this.cut.constant = elevation + CUT_HEIGHT;
    this.surface.uniforms.floorY.value = elevation;
    this.surface.uniforms.cutY.value = elevation + CUT_HEIGHT;
  }

  resize(width: number, height: number) {
    Object.assign(this.camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
    this.camera.updateProjectionMatrix();
  }

  setZoom(zoom: number) {
    this.camera.zoom = THREE.MathUtils.clamp(zoom, PLAN_ZOOM.min, PLAN_ZOOM.max);
    this.camera.updateProjectionMatrix();
  }

  /** Looks straight down at a point; north (-Z) is up on screen. */
  lookDown(target: THREE.Vector3, bounds: THREE.Box3) {
    const height = Math.max(bounds.max.y - target.y, 0) + 50;
    this.camera.position.set(target.x, target.y + height, target.z);
    this.camera.far = height + Math.max(target.y - bounds.min.y, 0) + 50;
    this.camera.updateProjectionMatrix();
  }

  /** Whole building inside the frame, clear of the floating tools. */
  fit(bounds: THREE.Box3, width: number, height: number) {
    const size = bounds.getSize(new THREE.Vector3());
    this.setZoom(Math.min(Math.max(width - 144, 120) / Math.max(size.x, 1), Math.max(height - 176, 120) / Math.max(size.z, 1)));
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, model: THREE.Object3D, grid: THREE.Object3D, overlays: THREE.Object3D[]) {
    const parts = [model, grid, ...overlays];
    const wanted = parts.map((part) => part.visible);
    const draw = (shown: THREE.Object3D[], material: THREE.Material | null) => {
      parts.forEach((part, index) => { part.visible = wanted[index] && shown.includes(part); });
      scene.overrideMaterial = material;
      renderer.render(scene, this.camera);
    };
    renderer.autoClear = false;
    renderer.clear();
    draw([model], this.surface);
    renderer.clearDepth();
    draw([grid], null);
    draw([model], this.inner);
    draw([model], this.outer);
    this.sheet.position.set(this.camera.position.x, this.cut.constant, this.camera.position.z);
    this.sheet.scale.set((this.camera.right * 2) / this.camera.zoom, 1, (this.camera.top * 2) / this.camera.zoom);
    renderer.render(this.sheetScene, this.camera);
    renderer.clear(false, true, true);
    draw(overlays, null);
    scene.overrideMaterial = null;
    parts.forEach((part, index) => { part.visible = wanted[index]; });
    renderer.autoClear = true;
  }

  dispose() {
    this.sheet.geometry.dispose();
    [this.surface, this.inner, this.outer, this.section].forEach((material) => material.dispose());
  }
}
