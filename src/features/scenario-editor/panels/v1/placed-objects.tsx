"use client";

import { Ban, BellRing, DoorOpen, Droplets, FireExtinguisher, Flag, Flame, Lock, MapPinPlus, UserRound, Users, Wrench, Zap, type LucideIcon, type LucideProps } from "lucide-react";
import { createElement } from "react";

import { OBJECT_KINDS, type ObjectKind } from "../../v1/contract";
import type { ObjectView } from "../../v1/state";

type Placed = Pick<ObjectView, "kind" | "capability">;
type Group = { id: string; label: string; icon: LucideIcon; kind: ObjectKind; /** Listed even while empty: what a drill normally needs. */ expected?: boolean; has: (object: Placed) => boolean };

const EXITS = new Set(["door.exit", "door.exit_locked"]);
const isExit = (object: Placed) => object.kind === "Equipment" && EXITS.has(object.capability?.id ?? "");
const isAssembly = (object: Placed) => object.kind === "Equipment" && object.capability?.id === "assembly.point";
const ofKind = (kind: ObjectKind) => (object: Placed) => object.kind === kind;

const GROUPS: readonly Group[] = [
  { id: "exit", label: "Lối thoát", icon: DoorOpen, kind: "Equipment", expected: true, has: isExit },
  { id: "assembly", label: "Điểm tập kết", icon: Users, kind: "Equipment", expected: true, has: isAssembly },
  { id: "equipment", label: "Thiết bị", icon: FireExtinguisher, kind: "Equipment", expected: true, has: (object) => object.kind === "Equipment" && !isExit(object) && !isAssembly(object) },
  { id: "hazard", label: "Nguồn cháy", icon: Flame, kind: "Hazard", expected: true, has: ofKind("Hazard") },
  { id: "spawn", label: "Điểm xuất phát", icon: MapPinPlus, kind: "Spawn", has: ofKind("Spawn") },
  { id: "goal", label: "Điểm đến", icon: Flag, kind: "Goal", has: ofKind("Goal") },
  { id: "npc", label: "Người trong tòa nhà", icon: UserRound, kind: "Npc", has: ofKind("Npc") },
  { id: "blocked", label: "Cấu kiện bị chặn", icon: Ban, kind: "BlockedElement", has: ofKind("BlockedElement") },
];

const FAMILY_ICON: Readonly<Record<string, LucideIcon>> = { extinguisher: FireExtinguisher, alarm: BellRing, suppression: Droplets, water: Droplets, power: Zap };

/** The symbol of one object: its group's, except equipment, which is told apart by what it does. */
export function ObjectIcon({ object, ...props }: { object: Placed } & LucideProps) {
  const group = GROUPS.find((item) => item.has(object));
  const icon = group?.id === "equipment" ? FAMILY_ICON[object.capability?.id.split(".")[0] ?? ""] : group?.icon;
  return createElement(icon ?? Wrench, props);
}

/** "Đã bố trí": how many of each thing the scenario holds. A row selects the first object of its group, pressing again goes to the next. */
export function PlacedObjects({ objects, locked, selected, kinds = OBJECT_KINDS, onSelect }: {
  objects: ObjectView[];
  /** Objects of the locked fire infrastructure: counted, but only editable on the building page. */
  locked: ObjectView[];
  selected: ObjectView | undefined;
  kinds?: readonly ObjectKind[];
  onSelect: (index: number) => void;
}) {
  return <section className="se-placed" aria-labelledby="se-placed-title" data-testid="placed-objects">
    <h3 id="se-placed-title">Đã bố trí</h3>
    <ul>
      {GROUPS.map((group) => {
        const own = objects.filter(group.has);
        const fixed = locked.filter(group.has).length;
        const total = own.length + fixed;
        if (total === 0 && !(group.expected && kinds.includes(group.kind))) return null;
        const active = selected !== undefined && group.has(selected);
        const next = own.length > 0 ? own[(own.findIndex((object) => object.index === selected?.index) + 1) % own.length] : undefined;
        const Icon = group.icon;
        return <li key={group.id}>
          <button type="button" aria-pressed={active} disabled={!next} data-testid={`placed-${group.id}`} onClick={() => { if (next) onSelect(next.index); }}
            title={next ? undefined : fixed > 0 ? "Thuộc hạ tầng PCCC đã khóa, sửa ở trang công trình" : "Chưa đặt"}>
            <Icon size={20} strokeWidth={1.75} aria-hidden="true" /><span>{group.label}</span>
            {fixed > 0 && <Lock size={14} role="img" aria-label="Có mục đã khóa" />}<b>{total}</b>
          </button>
        </li>;
      })}
    </ul>
  </section>;
}
