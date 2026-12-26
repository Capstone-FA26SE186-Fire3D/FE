"use client";

import { Ban, Flag, Flame, History, MapPinPlus, Move3d, MousePointer2, Rotate3d, Save, ShieldCheck, UserRound, Wrench } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { StatusBadge, type Tone } from "@/components/ui/status-badge";

import { placementBlocked, type KindStatus } from "../../v1/availability";
import { KIND_META, OBJECT_KINDS, type ObjectKind } from "../../v1/contract";
import type { V1Tool } from "../../v1/editor-state";
import type { SceneView } from "../../scene/scene-controller";

export type V1Status = "saved" | "dirty" | "saving" | "conflict" | "error" | "invalid";

const STATUS: Record<V1Status, { label: string; tone: Tone }> = {
  saved: { label: "Đã lưu", tone: "success" },
  dirty: { label: "Chưa lưu", tone: "warning" },
  saving: { label: "Đang lưu…", tone: "pending" },
  conflict: { label: "Xung đột", tone: "danger" },
  error: { label: "Lỗi khi lưu", tone: "danger" },
  invalid: { label: "Chưa hợp lệ để lưu", tone: "danger" },
};

const KIND_ICON: Record<ObjectKind, typeof MapPinPlus> = { Spawn: MapPinPlus, Hazard: Flame, Goal: Flag, Npc: UserRound, BlockedElement: Ban, Equipment: Wrench };
/** Figma v3 "thêm đối tượng" bar: each kind keeps its colour so the bar reads at a glance. */
export const KIND_TONE: Record<ObjectKind, string> = { Spawn: "info", Hazard: "danger", Goal: "success", Npc: "info", BlockedElement: "neutral", Equipment: "ember" };

/** Short names that fit under the symbols of the bar. */
const KIND_SHORT: Record<ObjectKind, string> = { Spawn: "Xuất phát", Hazard: "Nguy cơ", Goal: "Điểm đến", Npc: "Người", BlockedElement: "Vật chặn", Equipment: "Thiết bị" };

const TOOLS: Array<{ tool: V1Tool; label: string; icon: typeof MousePointer2; hint: string; gizmo?: boolean }> = [
  { tool: "select", label: "Chọn", hint: "Chọn hoặc kéo tự do trên mặt sàn", icon: MousePointer2 },
  { tool: "move", label: "Di chuyển", hint: "Di chuyển theo từng trục X, Y, Z", icon: Move3d, gizmo: true },
  { tool: "rotate", label: "Xoay", hint: "Xoay quanh trục đứng", icon: Rotate3d, gizmo: true },
];

/** Save state and the page-level actions, in the editor's top bar. */
export function V1Actions({ status, saveBlockedReason, onSave, onValidate, validating, versionsHref, exit, children }: {
  children?: ReactNode;
  status: V1Status;
  saveBlockedReason: string | null;
  onSave: () => void;
  onValidate: () => void;
  validating: boolean;
  versionsHref: string;
  /** Replaces the scenario-only links (preview, versions) when the workspace edits something else. */
  exit?: { href: string; label: string; title: string };
}) {
  const st = STATUS[status];
  const saveDisabled = status === "saving" || status === "saved" || status === "invalid";
  return <div className="se-actions" role="toolbar" aria-label="Lưu và kiểm tra">
    <StatusBadge tone={st.tone} data-testid="save-status" role="status" aria-live="polite">{st.label}</StatusBadge>
    <Button type="button" variant="secondary" size="sm" disabled={validating} onClick={onValidate} data-testid="validate" aria-label={validating ? "Đang kiểm tra…" : "Kiểm tra bản nháp"} title="Kiểm tra nội dung đang sửa với máy chủ, không lưu"><ShieldCheck size={16} aria-hidden="true" /><span className="se-label">{validating ? "Đang kiểm tra…" : "Kiểm tra"}</span></Button>
    <Button type="button" variant="secondary" size="sm" disabled={saveDisabled} onClick={onSave} data-testid="save" title={status === "invalid" ? (saveBlockedReason ?? "Chưa hợp lệ để lưu") : "Lưu (Ctrl/Cmd+S)"}><Save size={16} aria-hidden="true" /><span className="se-label se-keep">{status === "saving" ? "Đang lưu…" : "Lưu"}</span></Button>
    {exit
      ? <Button asChild size="sm"><Link href={exit.href} data-testid="editor-exit" title={exit.title}><span className="se-label se-keep">{exit.label}</span></Link></Button>
      : <>
        {children}
        <Button asChild size="sm"><Link href={versionsHref} data-testid="versions-link" aria-label="Phiên bản" title="Tạo phiên bản cố định từ bản nháp đã lưu, rồi dựng gói và gửi thẩm định"><History size={16} aria-hidden="true" /><span className="se-label se-keep">Phiên bản</span></Link></Button>
      </>}
  </div>;
}

/** Floating tool group at the top of the viewport (select / move / rotate). */
export function V1ToolFloat({ view, onView, tool, onTool, gizmoEnabled }: {
  view: SceneView;
  onView: (view: SceneView) => void;
  tool: V1Tool;
  onTool: (tool: V1Tool) => void;
  gizmoEnabled: boolean;
}) {
  return <div className="se-float se-float-tools" role="toolbar" aria-label="Công cụ chỉnh sửa">
    <div className="se-view-switch" role="group" aria-label="Kiểu xem">
      {(["2d", "3d"] as const).map((value) => <button key={value} type="button" className="se-float-tool" aria-pressed={view === value} data-testid={`view-${value}`}
        title={value === "2d" ? "Soạn trên mặt bằng, nhìn thẳng từ trên xuống" : "Soạn trên mô hình 3D"} onClick={() => onView(value)}><span className="se-view-name">{value.toUpperCase()}</span></button>)}
    </div>
    <div className="se-float-group" role="group" aria-label="Công cụ">
      {TOOLS.filter((item) => gizmoEnabled || !item.gizmo).map(({ tool: value, label, hint, icon: Icon }) => (
        <button key={value} type="button" className="se-float-tool" aria-pressed={tool === value} aria-label={label} title={hint} data-testid={`tool-${value}`} onClick={() => onTool(value)}>
          <Icon size={16} strokeWidth={1.9} aria-hidden="true" /><span>{label}</span>
        </button>
      ))}
    </div>
  </div>;
}

/** Floating "thêm đối tượng" bar at the bottom of the viewport: arm a kind, then click on the model to place it. From the keyboard, a second press places it at the centre of the view. */
export function V1PlaceFloat({ tool, placeKind, onPlace, kindStatus, placeDisabledReason, kinds = OBJECT_KINDS }: {
  tool: V1Tool;
  placeKind: ObjectKind;
  onPlace: (kind: ObjectKind, byKeyboard: boolean) => void;
  kindStatus: Record<ObjectKind, KindStatus>;
  /** Why placing is impossible at all (no valid Geometry, no floor selected), or null. */
  placeDisabledReason: string | null;
  kinds?: readonly ObjectKind[];
}) {
  return <div className="se-float se-float-place" role="group" aria-label="Đặt đối tượng">
    {kinds.map((kind) => {
      const Icon = KIND_ICON[kind];
      const blocked = placeDisabledReason !== null || placementBlocked(kindStatus[kind]);
      const active = tool === "place" && placeKind === kind;
      return <button key={kind} type="button" className="se-float-kind" data-tone={KIND_TONE[kind]} aria-pressed={active} disabled={blocked} data-testid={`place-${kind}`}
        aria-label={`Đặt ${KIND_META[kind].lower}`} title={placeDisabledReason ?? (placementBlocked(kindStatus[kind]) ? `${KIND_META[kind].label}: xem tab “Khả dụng”` : `Đặt ${KIND_META[kind].lower} (bấm lên mô hình, hoặc nhấn Enter hai lần để đặt vào giữa)`)}
        onClick={(event) => onPlace(kind, event.detail === 0)}>
        <Icon size={17} strokeWidth={1.9} aria-hidden="true" /><span>{KIND_SHORT[kind]}</span>
      </button>;
    })}
  </div>;
}
