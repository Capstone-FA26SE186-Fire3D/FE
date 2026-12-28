import { mountedY, mountingOf, shapeOf, yawFacing, type EquipmentShape } from "./equipment-mounting";
import { floorOf, type FloorV1, type GeometryInfo } from "./geometry";
import { glbToLocal, localToGlb, round3, yawToQuaternion, type Vec3 } from "./matrix";
import type { ObjectView } from "./state";

/** A link to an IFC part does not replace a standalone device's model. */
export function shapeFor(object: ObjectView) {
  return object.kind === "Equipment" ? shapeOf(object.capability?.id) : undefined;
}

type AnchorTarget = { floor: FloorV1; shape: EquipmentShape; part: "door" | "wall"; nodes: string[] };
export type AnchorRequest = Omit<AnchorTarget, "floor"> & { source: Vec3 };

export function anchorTarget(object: ObjectView, geometry: GeometryInfo | null, id: string | undefined): AnchorTarget | null {
  const shape = shapeFor(object);
  const floor = floorOf(geometry, object.floorId);
  if (!id || !geometry || !floor || !shape || shape.mount === "ceiling") return null;
  const entries = geometry.semantic.filter(entry => entry.floorId === floor.id && entry.ifcGlobalId === id);
  const type = entries[0]?.semanticType ?? "";
  const part = /^(Ifc)?Wall(StandardCase|ElementedCase)?$/i.test(type) ? "wall"
    : /^(Ifc)?Door(StandardCase)?$/i.test(type) ? "door" : null;
  if (!part) return null;
  return { floor, shape, part, nodes: entries.map(entry => entry.nodeId) };
}

export function anchorPoseFor(object: ObjectView, target: AnchorTarget,
  resolve: (request: AnchorRequest) => { point: Vec3; normal: Vec3 } | null,
  picked?: Vec3) {
  const { floor, shape, part, nodes } = target;
  const source = localToGlb(floor.transform, object.position);
  const hit = resolve({ shape, part, nodes, source: picked ? { ...picked, y: source.y } : source });
  const local = hit && glbToLocal(floor.transform, hit.point);
  const mounting = mountingOf(object.capability?.id);
  if (!hit || !local || !mounting) return null;
  const y = mountedY(mounting, 0);
  return { position: { x: round3(local.x), y, z: round3(local.z) }, rotation: yawToQuaternion(yawFacing(hit.normal)) };
}
