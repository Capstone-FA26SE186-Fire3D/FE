import * as THREE from "three";

export const PICTURE_SIZE = { width: 480, height: 320 } as const;

export type PictureFloor = { id: string; elevation: number; /** Elevation of the storey above; null for the top one. */ next: number | null };
export type PictureElement = { nodeId: string; floorId: string; semanticType: string };

const CUT_ABOVE_FLOOR = 1.4;
const ROOF_PARTS = new Set(["ifcroof", "ifccovering", "ifcmember", "ifcbeam"]);
/** Elements that give a storey its shape even when the model files them under the storey below or above. */
const SHELL_PARTS = new Set(["ifcwall", "ifcwallstandardcase", "ifccurtainwall", "ifccolumn", "ifcwindow", "ifcdoor", "ifcplate"]);
const WALLS = new Set(["ifcwall", "ifcwallstandardcase", "ifccurtainwall"]);

/**
 * The parts that make an open-top view of one storey. Membership comes from the model's own floor data, not from a height
 * band alone, and roofs are left out even when they are filed under the storey (attic beams, sloped slabs). Null when the
 * storey has no walls or no floor of its own (a roof level): there is nothing to show, so the caller draws the whole building.
 */
export function floorParts(elements: readonly PictureElement[], floor: PictureFloor, boundsOf: (nodeId: string) => THREE.Box3 | null): Set<string> | null {
  const cut = floor.elevation + CUT_ABOVE_FLOOR;
  const kept = new Set<string>();
  let walls = 0;
  let floors = 0;
  for (const element of elements) {
    const type = element.semanticType.toLowerCase();
    const box = boundsOf(element.nodeId);
    if (!box || ROOF_PARTS.has(type) || box.min.y > cut) continue;
    const height = box.max.y - box.min.y;
    const isSlab = type === "ifcslab";
    if (isSlab && height > 0.9) continue;
    const underfoot = isSlab && Math.abs(box.max.y - floor.elevation) < 0.45;
    const passesThrough = SHELL_PARTS.has(type) && box.min.y < cut - 0.4 && box.max.y > cut;
    if (element.floorId === floor.id ? box.max.y > floor.elevation - 0.6 : underfoot || passesThrough) {
      kept.add(element.nodeId);
      if (WALLS.has(type)) walls += 1;
      if (isSlab) floors += 1;
    }
  }
  return walls >= 3 && floors > 0 ? kept : null;
}

/**
 * Draws a processed IFC model as a small picture with a clear background: one storey seen into from above, or the whole
 * building. The model is restored afterwards, so one download serves every storey.
 */
export class PictureRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  private readonly sun = new THREE.DirectionalLight(0xfff3e6, 2.6);

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(PICTURE_SIZE.width, PICTURE_SIZE.height, false);
    this.renderer.localClippingEnabled = true;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target, new THREE.HemisphereLight(0xffffff, 0x9aa0a3, 2.1));
  }

  async draw(model: THREE.Object3D, elements: readonly PictureElement[], floor: PictureFloor | null): Promise<Blob> {
    model.updateMatrixWorld(true);
    const nodes = new Map<string, THREE.Object3D>();
    model.traverse((object) => { if (object.name) nodes.set(object.name, object); });
    const boxes = new Map<string, THREE.Box3 | null>();
    const boundsOf = (nodeId: string) => {
      let box = boxes.get(nodeId);
      if (box === undefined) {
        const node = nodes.get(nodeId);
        box = node ? new THREE.Box3().setFromObject(node) : null;
        if (box?.isEmpty()) box = null;
        boxes.set(nodeId, box);
      }
      return box;
    };
    const kept = floor ? floorParts(elements, floor, boundsOf) : null;
    const cut = floor && kept ? new THREE.Plane(new THREE.Vector3(0, -1, 0), Math.min(floor.elevation + CUT_ABOVE_FLOOR, floor.next === null ? Infinity : floor.next - 0.3)) : null;

    const group = new THREE.Group();
    const materials = new Map<THREE.Material, THREE.Material>();
    // Inside faces seen through the cut: painted flat, they read as the solid top of the wall.
    const section = new THREE.MeshBasicMaterial({ color: 0xb9bdbf, side: THREE.BackSide, clippingPlanes: cut ? [cut] : [] });
    const frame = new THREE.Box3();
    const add = (mesh: THREE.Mesh) => {
      const paint = (source: THREE.Material) => {
        let material = materials.get(source);
        if (!material) {
          material = source.clone();
          material.clippingPlanes = cut ? [cut] : [];
          if (cut && !material.transparent) material.side = THREE.FrontSide;
          materials.set(source, material);
        }
        return material;
      };
      const material = Array.isArray(mesh.material) ? mesh.material.map(paint) : paint(mesh.material);
      const copy = new THREE.Mesh(mesh.geometry, material);
      copy.matrixAutoUpdate = false;
      copy.matrix.copy(mesh.matrixWorld);
      const clear = Array.isArray(material) ? material.some((item) => item.transparent) : material.transparent;
      copy.castShadow = copy.receiveShadow = !clear;
      group.add(copy);
      if (cut && !clear) {
        const inside = new THREE.Mesh(mesh.geometry, section);
        inside.matrixAutoUpdate = false;
        inside.matrix.copy(mesh.matrixWorld);
        group.add(inside);
      }
      const box = new THREE.Box3().setFromObject(mesh);
      if (cut) box.max.y = Math.min(box.max.y, cut.constant);
      frame.union(box);
    };
    const collect = (root: THREE.Object3D) => root.traverse((object) => { if (object instanceof THREE.Mesh) add(object); });
    if (kept) kept.forEach((nodeId) => { const node = nodes.get(nodeId); if (node) collect(node); });
    else collect(model);
    if (frame.isEmpty()) throw new Error("Mô hình không có hình khối để vẽ.");

    this.scene.add(group);
    try {
      this.frame(frame, kept ? new THREE.Vector3(0.62, 1.05, 0.85) : new THREE.Vector3(0.9, 0.62, 1));
      this.renderer.render(this.scene, this.camera);
      return await new Promise<Blob>((resolve, reject) => this.renderer.domElement.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Không xuất được ảnh."))), "image/webp", 0.86));
    } finally {
      this.scene.remove(group);
      materials.forEach((material) => material.dispose());
      section.dispose();
    }
  }

  /** Fits the camera and the shadow to what is really drawn, not to the whole building. */
  private frame(box: THREE.Box3, direction: THREE.Vector3) {
    const centre = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    this.camera.position.copy(centre).addScaledVector(direction.normalize(), radius * 3);
    this.camera.lookAt(centre);
    this.camera.updateMatrixWorld(true);
    const seen = new THREE.Box3();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) seen.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(this.camera.matrixWorldInverse));
    const size = seen.getSize(new THREE.Vector3());
    const middle = seen.getCenter(new THREE.Vector3());
    const aspect = PICTURE_SIZE.width / PICTURE_SIZE.height;
    const half = Math.max(size.y, size.x / aspect) * 0.52;
    Object.assign(this.camera, { left: middle.x - half * aspect, right: middle.x + half * aspect, top: middle.y + half, bottom: middle.y - half, near: radius, far: radius * 5 });
    this.camera.updateProjectionMatrix();
    this.sun.position.copy(centre).add(new THREE.Vector3(-0.5, 1.4, 0.75).multiplyScalar(radius * 1.6));
    this.sun.target.position.copy(centre);
    Object.assign(this.sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 0.1, far: radius * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  dispose() {
    this.sun.shadow.map?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
