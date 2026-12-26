"use client";

import { Ban, BellRing, ChevronDown, DoorOpen, Droplets, FireExtinguisher, Flag, Flame, ListPlus, Lock, MapPinPlus, UserRound, Users, Wrench, Zap, type LucideIcon, type LucideProps } from "lucide-react";
import { createElement, useEffect, useRef, useState } from "react";

import { OBJECT_KINDS, type ObjectKind } from "../../v1/contract";
import type { Issue } from "../../store/validation";
import type { FloorV1 } from "../../v1/geometry";
import { objectIssues } from "../../v1/issues";
import { objectName } from "../../v1/object-name";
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

/** "Đã bố trí": what the scenario holds, by group. A row opens the list of its objects; the group of the selected object is open. */
export function PlacedObjects({ objects, locked, selected, issues, floors, floorNames, kinds = OBJECT_KINDS, onSelect, onImport }: {
  objects: ObjectView[];
  /** Objects of the locked fire infrastructure: listed, but only editable on the building page. */
  locked: ObjectView[];
  selected: ObjectView | undefined;
  issues: Issue[];
  floors: FloorV1[];
  floorNames: ReadonlyMap<string, string>;
  kinds?: readonly ObjectKind[];
  onSelect: (index: number) => void;
  /** Opens the preview of confirmed IFC equipment; absent hides the action. */
  onImport?: () => void;
}) {
  const activeGroup = selected && GROUPS.find((group) => group.has(selected))?.id;
  const [open, setOpen] = useState<Record<string, boolean>>(activeGroup ? { [activeGroup]: true } : {});
  const selection = selected && `${activeGroup}:${selected.index}`;
  const [shown, setShown] = useState(selection);
  // Selecting an object, here or on the model, opens its group; the author can still close it afterwards.
  if (selection !== shown) {
    setShown(selection);
    if (activeGroup) setOpen({ ...open, [activeGroup]: true });
  }
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = scrollRef.current?.querySelector<HTMLElement>("[data-testid^='object-item-'][aria-pressed='true']");
    const list = row?.closest("ul");
    if (!row || !list) return;
    // Only the group's own list scrolls: the form under it must not move while an object is dragged.
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }, [selection]);

  const storey = (id: string) => floors.length > 1 && <small title={floors.find((floor) => floor.id === id)?.name}>{floorNames.get(id) ?? ""}</small>;

  return <section className="se-placed" aria-labelledby="se-placed-title" data-testid="placed-objects" ref={scrollRef}>
    <h3 id="se-placed-title">Đã bố trí</h3>
    {GROUPS.map((group) => {
      const own = objects.filter(group.has);
      const fixed = locked.filter(group.has);
      const total = own.length + fixed.length;
      if (total === 0 && !(group.expected && kinds.includes(group.kind))) return null;
      const canImport = group.id === "equipment" && onImport !== undefined;
      const canOpen = total > 0 || canImport;
      const expanded = canOpen && (open[group.id] ?? false);
      const flagged = own.some((object) => objectIssues(issues, object.index).length > 0);
      const Icon = group.icon;
      return <div className="se-placed-group" key={group.id}>
        <button type="button" className="se-placed-row" aria-expanded={expanded} aria-controls={`se-list-${group.id}`} data-active={group.id === activeGroup || undefined} disabled={!canOpen} data-testid={`placed-${group.id}`}
          title={canOpen ? undefined : "Chưa đặt"} onClick={() => setOpen({ ...open, [group.id]: !expanded })}>
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" /><span>{group.label}</span>
          {flagged && !expanded && <i className="se-flag" role="img" aria-label="Có lỗi" title="Có lỗi cần xử lý" />}
          <b>{total}</b><ChevronDown size={16} className="se-placed-caret" aria-hidden="true" />
        </button>
        <div id={`se-list-${group.id}`} hidden={!expanded}>
          <ul data-testid={`list-${group.id}`}>
            {own.map((object) => {
              // Unnamed objects share their capability name, so the inspector's number tells them apart.
              const name = objectName(object);
              return <li key={object.index}><button type="button" className="se-placed-item" aria-pressed={selected?.index === object.index} data-testid={`object-item-${object.index}`} onClick={() => onSelect(object.index)}>
                <span>{name === object.label.trim() ? name : `${name} #${object.index + 1}`}</span>{storey(object.floorId)}
                {objectIssues(issues, object.index).length > 0 && <i className="se-flag" role="img" aria-label="Có lỗi" title="Có lỗi cần xử lý" />}
              </button></li>;
            })}
            {fixed.map((object) => <li key={`locked-${object.index}`}><div className="se-placed-item" data-locked>
              <span>{objectName(object)}</span>{storey(object.floorId)}<Lock size={14} role="img" aria-label="Đã khóa, sửa ở trang công trình" />
            </div></li>)}
          </ul>
          {canImport && <button type="button" className="se-placed-item se-placed-import" data-testid="import-equipment" onClick={onImport}><ListPlus size={16} aria-hidden="true" /><span>Thêm thiết bị đã xác nhận</span></button>}
        </div>
      </div>;
    })}
  </section>;
}
