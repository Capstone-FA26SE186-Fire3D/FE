import type { Game, Level, Spot } from "./grid";

export type Weights = { hazardExposureWeight: number; portalPenaltyWeight: number; blockedWeight: number };
export type Route = { legs: { floor: number; cells: number[] }[]; meters: number; cost: number; target: Spot };
type Board = Pick<Game, "levels" | "stairs" | "start" | "goals" | "hazards">;

const defaults: Weights = { hazardExposureWeight: 12, portalPenaltyWeight: 0.5, blockedWeight: 400 };
export const STEP = 0.10;

export function open(level: Level, cell: number) {
  return level.cells[cell] === 1 || level.cells[cell] === 2;
}

// The player and the route must agree about diagonals at walls and locked doors.
export function canMove(level: Level, cell: number, dx: number, dz: number) {
  const x = cell % level.w + dx;
  return x >= 0 && x < level.w && open(level, cell + dx + dz * level.w) &&
    (!dx || !dz || (open(level, cell + dx) && open(level, cell + dz * level.w)));
}

// Indexed min-heap: at most one entry per cell, even when several exits compete.
class Frontier {
  private heap: Uint32Array;
  private index: Int32Array;
  private costs: Float64Array;
  size = 0;

  constructor(costs: Float64Array) {
    this.costs = costs;
    this.heap = new Uint32Array(costs.length);
    this.index = new Int32Array(costs.length).fill(-1);
  }

  private put(i: number, id: number) {
    this.heap[i] = id;
    this.index[id] = i;
  }

  decrease(id: number) {
    let i = this.index[id];
    if (i < 0) i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.costs[this.heap[parent]] <= this.costs[id]) break;
      this.put(i, this.heap[parent]);
      i = parent;
    }
    this.put(i, id);
  }

  pop() {
    const top = this.heap[0], last = this.heap[--this.size];
    this.index[top] = -1;
    let i = 0;
    while (2 * i + 1 < this.size) {
      let child = 2 * i + 1;
      if (child + 1 < this.size && this.costs[this.heap[child + 1]] < this.costs[this.heap[child]]) child++;
      if (this.costs[last] <= this.costs[this.heap[child]]) break;
      this.put(i, this.heap[child]);
      i = child;
    }
    if (this.size) this.put(i, last);
    return top;
  }
}

function stairLength(a: Level, cell: number, b: Level, other: number) {
  return Math.hypot(
    a.x - b.x + (cell % a.w - other % b.w) * STEP,
    a.z - b.z + (Math.floor(cell / a.w) - Math.floor(other / b.w)) * STEP,
    a.elevation - b.elevation,
  );
}

/** Multi-source reverse Dijkstra, performed only when the verified snapshot is built in the worker. */
export function fixedRoute(game: Board, total: number, config: Weights = defaults): Route {
  const { levels, stairs, goals, hazards, start } = game;
  const key = (p: Spot) => levels[p.floor].offset + p.cell;
  const origin = key(start);
  const weight = (n: number) => Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : 0;
  const exposure = weight(config.hazardExposureWeight), portal = weight(config.portalPenaltyWeight), blocked = weight(config.blockedWeight);
  const risks = new Map<number, { fire: number; smoke: number }>();
  for (const p of hazards) {
    const id = key(p);
    const risk = risks.get(id) ?? { fire: 0, smoke: 0 };
    if (p.smoke) risk.smoke = Math.min(1, risk.smoke + p.strength);
    else risk.fire = Math.max(risk.fire, p.strength);
    risks.set(id, risk);
  }

  const cost = new Float64Array(total).fill(Infinity);
  const next = new Int32Array(total).fill(-1);
  const queue = new Frontier(cost);
  for (const goal of goals) {
    const id = key(goal);
    cost[id] = 0;
    queue.decrease(id);
  }

  function relax(from: number, to: number, candidate: number) {
    if (candidate >= cost[from]) return;
    next[from] = to;
    cost[from] = candidate;
    queue.decrease(from);
  }

  let level = levels[start.floor];
  while (queue.size) {
    const to = queue.pop();
    if (to === origin) break;
    if (to < level.offset || to >= level.offset + level.cells.length) {
      level = levels.find(l => to >= l.offset && to < l.offset + l.cells.length)!;
    }
    // In the forward direction we ENTER this cell. No live heat field exists in map2d/1.
    const cell = to - level.offset, risk = risks.get(to);
    const danger = risk ? Math.min(1, 1.5 * risk.fire + 0.6 * risk.smoke) : 0;
    const multiplier = 1 + exposure * danger;
    const base = cost[to] + (level.cells[cell] === 2 ? portal : 0) + (risk && risk.fire > 0.35 ? blocked : 0);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || !canMove(level, cell, dx, dz)) continue;
      relax(to + dx + dz * level.w, to, base + STEP * (dx && dz ? Math.SQRT2 : 1) * multiplier);
    }
    const link = stairs.get(to);
    if (link) relax(key(link), to, base + stairLength(level, cell, levels[link.floor], link.cell) * multiplier);
  }
  if (!Number.isFinite(cost[origin])) throw new Error("Không có đường tới đích trên mặt bằng đã xác minh. Kiểm tra cửa chặn và cầu thang.");

  // Only send turns and landings back to the UI. Never draw a segment across floors.
  const legs: Route["legs"] = [];
  let id = origin, floor = start.floor, meters = 0;
  while (true) {
    const l = levels[floor], cells: number[] = [];
    legs.push({ floor, cells });
    let direction = 0;
    while (true) {
      const cell = id - l.offset, dest = next[id], delta = dest - id;
      if (delta !== direction || dest < 0) cells.push(cell);
      if (dest < 0) return { legs, meters, cost: cost[origin], target: { floor, cell } };
      const link = stairs.get(id);
      id = dest;
      if (link && key(link) === dest) {
        meters += stairLength(l, cell, levels[link.floor], link.cell);
        floor = link.floor;
        break;
      }
      direction = delta;
      meters += STEP * (Math.abs(delta) === 1 || Math.abs(delta) === l.w ? 1 : Math.SQRT2);
    }
  }
}
