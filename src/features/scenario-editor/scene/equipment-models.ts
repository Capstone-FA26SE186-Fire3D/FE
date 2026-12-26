import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { disposeObject3D } from "@/features/ifc-scan/dispose";

const FOLDER = "/models/equipment";

/** Capabilities with a real model (scripts/build_editor_models.py) and its picture (scripts/render-editor-model-pictures.mjs). */
const MODELS: ReadonlySet<string> = new Set([
  "extinguisher.portable", "extinguisher.hose_reel", "power.breaker", "tool.emergency_hammer", "alarm.call_point", "alarm.detector",
  "suppression.sprinkler", "gas.valve", "firstaid.kit", "ppe.escape_hood", "bait.belongings", "furniture.bed", "item.blanket",
  "item.towel", "item.clothing", "water.sink", "water.bath", "water.shower",
]);

/** Things the app marks with a sign rather than a body of their own. */
const SIGNS: Readonly<Record<string, string>> = {
  "door.exit": `${FOLDER}/sign-exit.webp`,
  "door.exit_locked": `${FOLDER}/sign-exit.webp`,
  "assembly.point": `${FOLDER}/sign-assembly.webp`,
};

export const hasEquipmentModel = (capabilityId: string | undefined): capabilityId is string => capabilityId !== undefined && MODELS.has(capabilityId);
export const equipmentSign = (capabilityId: string | undefined): string | undefined => (capabilityId ? SIGNS[capabilityId] : undefined);

/** Picture of what the app draws for a capability; undefined when there is none. */
export function equipmentPicture(capabilityId: string | undefined): string | undefined {
  return hasEquipmentModel(capabilityId) ? `${FOLDER}/${capabilityId}.webp` : equipmentSign(capabilityId);
}

/** Loads each model and sign once per scene. Copies share geometry and materials, which live until `dispose`. */
export class EquipmentModels {
  private readonly models = new Map<string, Promise<THREE.Group | null>>();
  private readonly signs = new Map<string, THREE.SpriteMaterial>();
  private readonly loaded: THREE.Group[] = [];
  private disposed = false;

  constructor(private readonly onChange: () => void) {}

  /** A copy of the model, or null when it cannot be loaded (the caller keeps its plain stand-in). */
  async copy(capabilityId: string): Promise<THREE.Group | null> {
    let model = this.models.get(capabilityId);
    if (!model) {
      model = this.load(capabilityId);
      this.models.set(capabilityId, model);
    }
    return (await model)?.clone(true) ?? null;
  }

  private async load(capabilityId: string): Promise<THREE.Group | null> {
    try {
      const { scene } = await new GLTFLoader().loadAsync(`${FOLDER}/${capabilityId}.glb`);
      this.loaded.push(scene);
      if (!this.disposed) return scene;
      this.release(scene);
    } catch {
      this.models.delete(capabilityId);
    }
    return null;
  }

  /** Drawn over the model like the other symbols, so a wall never hides an exit. */
  sign(url: string): THREE.SpriteMaterial {
    let material = this.signs.get(url);
    if (!material) {
      const map = new THREE.TextureLoader().load(url, () => { if (this.disposed) map.dispose(); else this.onChange(); });
      map.colorSpace = THREE.SRGBColorSpace;
      material = new THREE.SpriteMaterial({ map, transparent: true, depthTest: false });
      this.signs.set(url, material);
    }
    return material;
  }

  private release(model: THREE.Group) {
    model.traverse((object) => {
      if (object instanceof THREE.Mesh) (object.material as THREE.MeshStandardMaterial).map?.dispose();
    });
    disposeObject3D(model);
  }

  dispose() {
    this.disposed = true;
    this.loaded.forEach((model) => this.release(model));
    this.signs.forEach((material) => { material.map?.dispose(); material.dispose(); });
  }
}
