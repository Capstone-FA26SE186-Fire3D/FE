import { Mesh, Vector3, type Object3D } from "three";

import type { AnchorRequest } from "../v1/equipment-anchor";

// A GLB door can be a group. Its individual material meshes have generated names.
export function pickedPart(node: Object3D, names: ReadonlySet<string>) {
  let fallback = "";
  for (let current: Object3D | null = node; current; current = current.parent) {
    if (names.has(current.name)) return current.name;
    fallback ||= current.name;
  }
  return fallback || "(không tên)";
}

/** Work in GLB metres. Only the requested IFC nodes can contribute to the snap. */
export function resolveAnchorPose(model: Object3D, { nodes, part, shape, source }: AnchorRequest) {
  const meshes = new Set<Mesh>();
  for (const name of nodes) {
    const root = model.getObjectByName(name);
    root?.updateWorldMatrix(true, true);
    root?.traverse(child => {
      if (child instanceof Mesh && child.geometry.getAttribute("position")) meshes.add(child);
    });
  }

  // Use a broad vertical face to get the orientation even for oblique walls.
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const normal = new Vector3();
  let largest = 0;
  for (const mesh of meshes) {
    const { index, attributes } = mesh.geometry;
    const vertex = (v: Vector3, i: number) => v.fromBufferAttribute(attributes.position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    const count = index?.count ?? attributes.position.count;
    for (let i = 0; i + 2 < count; i += 3) {
      vertex(a, i);
      vertex(b, i + 1).sub(a);
      vertex(c, i + 2).sub(a);
      b.cross(c);
      const area = b.lengthSq();
      if (area > largest && b.y ** 2 < area * 0.01) {
        normal.set(b.x, 0, b.z).normalize();
        largest = area;
      }
    }
  }
  if (!largest) return null;
  const tangent = new Vector3(normal.z, 0, -normal.x);
  let left = Infinity, right = -Infinity, back = Infinity, front = -Infinity;
  for (const mesh of meshes) {
    const position = mesh.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      a.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const u = a.dot(tangent), v = a.dot(normal);
      left = Math.min(left, u);
      right = Math.max(right, u);
      back = Math.min(back, v);
      front = Math.max(front, v);
    }
  }
  const from = new Vector3(source.x, source.y, source.z);
  const along = from.dot(tangent);
  // The handle of the portable GLB projects beyond the nominal cylinder.
  const gap = shape.width / 2 + 0.05;
  // Stand beside the nearer jamb, leaving the opening clear. A wall item's
  // origin is its back, whereas a standing item's origin is its centre.
  const u = part === "door"
    ? (along < (left + right) / 2 ? left - gap : right + gap)
    : Math.min(right - gap, Math.max(left + gap, along));
  if (part === "wall" && right - left < gap * 2) return null;
  const nearBack = from.dot(normal) < (front + back) / 2;
  if (nearBack) normal.negate();
  const distance = (nearBack ? -back : front) + (shape.mount === "stand" ? shape.depth / 2 + 0.02 : 0);
  const point = tangent.multiplyScalar(u).addScaledVector(normal, distance);
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return null;
  return { point: { x: point.x, y: source.y, z: point.z }, normal };
}
