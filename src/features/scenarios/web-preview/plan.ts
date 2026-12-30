import { categoryOf } from "../../scenario-editor/v1/scope";
import { floorNames } from "../../scenario-editor/v1/floor-names";
import { localToGlb } from "../../scenario-editor/v1/matrix";
import type { MapFile, Polygon, Snapshot } from "./grid";

type Placement = Snapshot["objects"][number];

export function isBlocker(o: Placement) {
  return o.kind === "BlockedElement" || (o.kind === "Equipment" && o.capability?.id === "door.exit_locked");
}

export function hazardKind(o: Placement) {
  if (o.kind !== "Hazard") return null;
  const id = o.capability?.id;
  if (id === "smoke.source" || id === "hazard.smoke") return "smoke";
  return !id || id === "fire.source" || id === "hazard.fire" ? "fire" : null;
}

export type PlanMark = { kind: "spawn" | "fire" | "smoke" | "exit" | "assembly" | "up" | "down"; x: number; z: number };
/** One storey as line art, in metres. `box` is the drawn area; the other fields are SVG path data. */
export type PlanFloor = { id: string; name: string; box: { x: number; z: number; w: number; h: number }; floor: string; solid: string; door: string; blocked: string; marks: PlanMark[] };

const ring = (points: [number, number][]) => `M${points.map(([x, z]) => `${x.toFixed(3)} ${z.toFixed(3)}`).join("L")}Z`;
const paths = (polygons: Polygon[]) => polygons.map((polygon) => [polygon.outer, ...polygon.holes].map(ring).join("")).join("");

/** Draws the verified map as it is: no furniture, door swing or window is added that the IFC map does not hold. */
export function buildPlan(map: MapFile, snapshot: Snapshot): PlanFloor[] {
  const objects = snapshot.objects.map((object) => ({ ...object, category: categoryOf(object.kind, object.capability?.id) }));
  const names = floorNames(
    map.floors.map((floor) => ({ key: floor.id, name: floor.id, elevation: floor.elevation })),
    objects.filter((object) => object.category === "Exit").map((object) => ({ floorKey: object.placement.floorId })),
  );
  const heights = new Map(map.floors.map((floor) => [floor.id, floor.elevation]));
  return map.floors.filter((floor) => floor.walkable.length > 0).map((floor) => {
    const corners = floor.walkable.flatMap((polygon) => polygon.outer);
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const [x, z] of corners) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, z); bottom = Math.max(bottom, z); }
    const blockedIds = new Set(objects.filter((object) => isBlocker(object) && object.placement.floorId === floor.id).map((object) => object.anchorId));
    const marks: PlanMark[] = [];
    for (const object of objects) {
      if (object.placement.floorId !== floor.id) continue;
      if (object.kind === "Goal" && (object.capability?.id === "refuge.area" || blockedIds.has(object.anchorId))) continue;
      const kind = object.kind === "Spawn" ? "spawn"
        : object.kind === "Hazard" ? hazardKind(object)
          : object.category === "Exit" ? "exit"
            : object.category === "AssemblyPoint" ? "assembly" : null;
      if (!kind) continue;
      const { x, z } = localToGlb(floor.transform, object.placement.position);
      marks.push({ kind, x, z });
    }
    for (const stair of map.stairs) {
      for (const [here, there] of [[stair.from, stair.to], [stair.to, stair.from]]) {
        if (here.floorId === floor.id) marks.push({ kind: (heights.get(there.floorId) ?? 0) > floor.elevation ? "up" : "down", x: here.position[0], z: here.position[1] });
      }
    }
    return {
      id: floor.id, name: names.get(floor.id) ?? floor.id, box: { x: left, z: top, w: right - left, h: bottom - top },
      floor: paths(floor.walkable), solid: paths(floor.obstacles.filter((polygon) => !blockedIds.has(polygon.ifcGlobalId))),
      door: paths(floor.doors.filter((polygon) => !blockedIds.has(polygon.ifcGlobalId))),
      blocked: paths([...floor.doors, ...floor.obstacles].filter((polygon) => blockedIds.has(polygon.ifcGlobalId))), marks,
    };
  });
}
