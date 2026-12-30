import { isMatrix16, localToGlb, type Vec3 } from "../../scenario-editor/v1/matrix";
import { buildPlan, isBlocker, hazardKind, type PlanFloor } from "./plan";
import { fixedRoute, open, STEP, type Weights, type Route } from "./route";

export { open, STEP };

type XY = [number, number];
export type Polygon = { ifcGlobalId: string; outer: XY[]; holes: XY[][] };
type Floor = { id: string; elevation: number; transform: number[]; walkable: Polygon[]; obstacles: Polygon[]; doors: Polygon[] };
type End = { floorId: string; position: XY };
export type MapFile = { schema: string; revisionId: string; sourceSha256: string; units: string; axis: string; coordinateTransform: number[]; floors: Floor[]; stairs: { ifcGlobalId: string; from: End; to: End }[]; issues: { code: string; floorId?: string }[] };
type Placement = { kind: string; anchorId?: string; placement: { floorId: string; position: Vec3 }; capability?: { id: string }; parameters?: { intensity?: number; ratePerSecond?: number; activationSeconds?: number } };
export type Snapshot = { schemaVersion: string; geometry: { artifactId: string; sha256Hash: string }; objects: Placement[]; routingConfig?: Weights };
export type Level = { id: string; elevation: number; x: number; z: number; w: number; h: number; cells: Uint8Array; offset: number };
export type Spot = { floor: number; cell: number };
export type Game = { levels: Level[]; start: Spot; goals: (Spot & { assembly: boolean })[]; route: Route; hazards: (Spot & { smoke: boolean; strength: number })[]; stairs: Map<number, Spot>; warnings: string[]; /** Line art of the same storeys, in the order of `levels`. */ plan: PlanFloor[] };
// 0 = impassable, 1 = open floor, 2 = door, 3 = locked door, 4 = wall or column.
function requireValid(ok: unknown, message = "Dữ liệu mặt bằng không hợp lệ."): asserts ok {
  if (!ok) throw new Error(message);
}
function point(p: XY) {
  return Array.isArray(p) && p.length === 2 && p.every(n => Number.isFinite(n) && Math.abs(n) < 1e6);
}

// Fill even/odd spans through cell centres, including holes. Mark boundary cells of
// solids separately so a wall narrower than one grid cell cannot disappear.
function paint(level: Level, polygon: Polygon, value: number, budget: { remaining: number }) {
  const { x, z, w, h, cells } = level;
  const rows = new Map<number, number[]>();
  const solid = value >= 3;
  for (const ring of [polygon.outer, ...polygon.holes]) {
    requireValid(Array.isArray(ring) && ring.length >= 3 && ring.every(point));
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const ax = (a[0] - x) / STEP, ay = (a[1] - z) / STEP, by = (b[1] - z) / STEP;
      const dx = (b[0] - a[0]) / STEP, dy = by - ay;
      budget.remaining -= 1 + Math.ceil(Math.abs(dy));
      requireValid(budget.remaining >= 0, "Mặt bằng quá phức tạp.");
      for (let r = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5)); r < Math.min(h, Math.max(ay, by) - 0.5); r++) {
        const row = rows.get(r) ?? [];
        row.push(ax + (r + 0.5 - ay) * dx / dy);
        rows.set(r, row);
      }
      if (solid) {
        const n = Math.ceil(2 * Math.max(Math.abs(dx), Math.abs(dy))) || 1;
        budget.remaining -= n;
        requireValid(n <= 50000 && budget.remaining >= 0);
        for (let j = 0; j <= n; j++) {
          const u = Math.floor(ax + dx * j / n), v = Math.floor(ay + dy * j / n);
          if (u >= 0 && u < w && v >= 0 && v < h) cells[v * w + u] = value;
        }
      }
    }
  }
  for (const [r, row] of rows) {
    row.sort((a, b) => a - b);
    requireValid(row.length % 2 === 0);
    for (let k = 0; k < row.length; k += 2) {
      for (let c = Math.max(0, Math.ceil(row[k] - 0.5)); c < Math.min(w, row[k + 1] - 0.5); c++) {
        const index = r * w + c;
        if (value !== 2 || cells[index] === 1) cells[index] = value;
      }
    }
  }
}

// A square clearance of three cells on each side, including map boundaries.
function clearance(l: Level) {
  const { w, h, cells } = l;
  const raw = cells.slice();
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const i = r * w + c;
    if (!open(l, i)) continue;
    if (c < 3 || r < 3 || c >= w - 3 || r >= h - 3) { cells[i] = 0; continue; }
    check: for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) {
      const n = raw[i + y * w + x];
      if (n !== 1 && n !== 2) { cells[i] = 0; break check; }
    }
  }
}

export function buildGame(map: MapFile, snapshot: Snapshot, revisionId: string, sourceSha256: string): Game {
  requireValid(map.schema === "fet3d.map2d/1" && map.revisionId === revisionId && map.sourceSha256 === sourceSha256 &&
    map.axis === "Y-up" && map.units === "m" && isMatrix16(map.coordinateTransform) && Array.isArray(map.issues) &&
    Array.isArray(map.floors) && map.floors.length > 0 && map.floors.length <= 128 && Array.isArray(map.stairs));
  requireValid(snapshot.schemaVersion === "fet3d.editor/1" && Array.isArray(snapshot.objects) && snapshot.objects.length <= 10000);
  const blocked = new Map<string, Set<string>>();
  for (const o of snapshot.objects) {
    if (!isBlocker(o)) continue;
    const id = o.placement.floorId;
    requireValid(typeof o.anchorId === "string" && o.anchorId.length > 0);
    if (!blocked.has(id)) blocked.set(id, new Set());
    blocked.get(id)!.add(o.anchorId);
  }
  const locked = new Map([...blocked].map(([id, anchors]) => [id, new Set(anchors)]));
  const ids = new Set<string>();
  let total = 0;
  const budget = { remaining: 2000000 };
  for (const f of map.floors) {
    requireValid(typeof f.id === "string" && !!f.id && !ids.has(f.id) && Number.isFinite(f.elevation) && isMatrix16(f.transform));
    ids.add(f.id);
    requireValid(Array.isArray(f.walkable) && Array.isArray(f.obstacles) && Array.isArray(f.doors));
  }
  const levels = map.floors.filter(f => f.walkable.length > 0).map(f => {
    let x = Infinity, z = Infinity, right = -Infinity, bottom = -Infinity;
    for (const poly of f.walkable) for (const p of poly.outer) {
      requireValid(point(p));
      x = Math.min(x, p[0]); z = Math.min(z, p[1]); right = Math.max(right, p[0]); bottom = Math.max(bottom, p[1]);
    }
    const w = Math.ceil((right - x) / STEP), h = Math.ceil((bottom - z) / STEP);
    requireValid(w > 0 && h > 0 && w <= 8192 && h <= 8192 && total + w * h <= 4000000, "Mặt bằng vượt giới hạn lưới 2D.");
    const level = { id: f.id, elevation: f.elevation, x, z, w, h, offset: total, cells: new Uint8Array(w * h) };
    total += w * h;
    const lock = blocked.get(f.id);
    for (const p of [...f.walkable, ...f.doors, ...f.obstacles]) requireValid(typeof p.ifcGlobalId === "string" && p.ifcGlobalId.length > 0 && Array.isArray(p.holes));
    for (const poly of f.walkable) paint(level, poly, 1, budget);
    for (const poly of f.obstacles) paint(level, poly, 4, budget);
    for (const poly of f.doors) paint(level, poly, lock?.has(poly.ifcGlobalId) ? 3 : 2, budget);
    for (const p of [...f.doors, ...f.obstacles]) lock?.delete(p.ifcGlobalId);
    clearance(level);
    return level;
  });

  function locate(id: string, p: XY): Spot {
    const floor = levels.findIndex(l => l.id === id), l = levels[floor];
    requireValid(l && point(p));
    const u = Math.floor((p[0] - l.x) / STEP + 1e-8), v = Math.floor((p[1] - l.z) / STEP + 1e-8);
    requireValid(u >= 0 && u < l.w && v >= 0 && v < l.h, "Điểm đặt nằm ngoài mặt bằng.");
    return { floor, cell: v * l.w + u };
  }
  const starts: Spot[] = [], goals: Game["goals"] = [], hazards: Game["hazards"] = [];
  for (const o of snapshot.objects) {
    if (!["Spawn", "Goal", "Hazard"].includes(o.kind)) continue;
    const { floorId, position } = o.placement;
    if (o.kind === "Goal" && (o.capability?.id === "refuge.area" || (o.anchorId && locked.get(floorId)?.has(o.anchorId)))) continue;
    const f = map.floors.find(item => item.id === floorId);
    requireValid(f && [position.x, position.y, position.z].every(Number.isFinite));
    const { x, z } = localToGlb(f.transform, position);
    const p = locate(floorId, [x, z]);
    if (o.kind === "Hazard") {
      const kind = hazardKind(o);
      if (!kind) continue;
      const { intensity = 5, ratePerSecond = 0.3, activationSeconds = 0 } = o.parameters ?? {};
      requireValid([intensity, ratePerSecond, activationSeconds].every(Number.isFinite));
      // Match FireSource.InitialFire even for scheduled fires. For smoke, estimate one
      // initial 0.1 s tick at the source only. map2d/1 has no evolving smoke or heat grid.
      const strength = kind === "fire" ? Math.max(0.15, Math.min(1, intensity / 10))
        : activationSeconds > 0 ? 0 : Math.max(0, ratePerSecond * 0.1);
      hazards.push({ ...p, smoke: kind === "smoke", strength });
    } else {
      requireValid(open(levels[p.floor], p.cell), "Điểm đầu hoặc đích không nằm trong vùng đi được.");
      if (o.kind === "Spawn") starts.push(p);
      else goals.push({ ...p, assembly: o.capability?.id === "assembly.point" });
    }
  }
  requireValid(starts.length === 1 && goals.length > 0, "Cần một điểm xuất phát và ít nhất một đích hợp lệ.");
  const stairs = new Map<number, Spot>();
  const warnings = map.issues.slice(0, 10).map(i => [i.floorId, i.code].filter(Boolean).join(" · "));
  requireValid(map.stairs.length <= 10000);
  for (const s of map.stairs) {
    requireValid(typeof s.ifcGlobalId === "string" && s.ifcGlobalId.length > 0);
    const fromLocked = blocked.get(s.from.floorId)?.delete(s.ifcGlobalId);
    const toLocked = blocked.get(s.to.floorId)?.delete(s.ifcGlobalId);
    if (fromLocked || toLocked) continue;
    const a = locate(s.from.floorId, s.from.position), b = locate(s.to.floorId, s.to.position);
    const ka = levels[a.floor].offset + a.cell, kb = levels[b.floor].offset + b.cell;
    requireValid(a.floor !== b.floor && !stairs.has(ka) && !stairs.has(kb), "Đầu cầu thang bị trùng hoặc sai tầng.");
    if (!open(levels[a.floor], a.cell) || !open(levels[b.floor], b.cell)) {
      warnings.push("Đã khóa thang " + s.ifcGlobalId);
      continue;
    }
    stairs.set(ka, b); stairs.set(kb, a);
  }
  for (const lock of blocked.values()) requireValid(!lock.size, "Không tìm thấy cấu kiện bị chặn trong bản đồ.");
  const game = { levels, stairs, goals, hazards, start: starts[0], warnings, plan: buildPlan(map, snapshot) };
  return { ...game, route: fixedRoute(game, total, snapshot.routingConfig ?? undefined) };
}
