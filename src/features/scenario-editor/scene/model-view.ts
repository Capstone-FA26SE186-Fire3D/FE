import { MathUtils, Vector3, type Box3, type Material, type PerspectiveCamera } from "three";

/** Only GLB materials are registered. A material may be shared by many IFC parts. */
export class ModelOpacity {
  private readonly originals = new Map<Material, Pick<Material, "opacity" | "transparent" | "depthWrite" | "alphaTest">>();

  register(material: Material) {
    if (this.originals.has(material)) return;
    const { opacity, transparent, depthWrite, alphaTest } = material;
    this.originals.set(material, { opacity, transparent, depthWrite, alphaTest });
  }

  setSeeThrough(enabled: boolean) {
    const factor = enabled ? 0.18 : 1;
    for (const [material, original] of this.originals) {
      // Scale the mask threshold too, so alpha-tested windows retain their cutouts.
      material.opacity = original.opacity * factor;
      material.alphaTest = original.alphaTest * factor;
      material.transparent = enabled || original.transparent;
      material.depthWrite = !enabled && original.depthWrite;
      material.needsUpdate = true;
    }
  }

  clear() {
    this.originals.clear();
  }
}

/** Distance along the current orbit axis which fits all eight corners with room for the floating tools. */
export function fitModelDistance(camera: PerspectiveCamera, bounds: Box3) {
  const half = bounds.getSize(new Vector3()).multiplyScalar(0.5);
  const inverse = camera.quaternion.clone().invert();
  const slopeY = Math.tan(MathUtils.degToRad(camera.getEffectiveFOV()) / 2) * 0.8;
  const slopeX = slopeY * camera.aspect;
  let distance = 1.5;
  const point = new Vector3();
  for (const x of [-half.x, half.x]) {
    for (const y of [-half.y, half.y]) {
      for (const z of [-half.z, half.z]) {
        point.set(x, y, z).applyQuaternion(inverse);
        distance = Math.max(distance, point.z + Math.max(Math.abs(point.x) / slopeX, Math.abs(point.y) / slopeY, 0.1));
      }
    }
  }
  return distance;
}
