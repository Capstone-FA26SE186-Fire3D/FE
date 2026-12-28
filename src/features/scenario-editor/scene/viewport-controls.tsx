"use client";

import { Blend, Copy, Crosshair, Eye, EyeOff, Hand, Lock, LockOpen, Maximize2, Redo2, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { ReactNode } from "react";
import type { SceneTool, SceneView } from "./scene-controller";

/** View settings stay in the browser. Only object actions participate in draft history. */

function FloatButton({ label, onClick, disabled, pressed, testId, children, tone }: { label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; testId?: string; children: ReactNode; tone?: "danger" }) {
  return <button type="button" className="se-float-btn" data-tone={tone} aria-label={label} title={label} disabled={disabled} aria-pressed={pressed} data-testid={testId} onClick={onClick}>{children}</button>;
}

const ICON = { size: 18, strokeWidth: 1.75, "aria-hidden": true } as const;

export function ViewportPill({ canUndo, canRedo, undoLabel, redoLabel, onUndo, onRedo }: {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo: () => void;
  onRedo: () => void;
}) {
  return <div className="se-float se-float-pill" role="group" aria-label="Lịch sử chỉnh sửa">
    <FloatButton label={undoLabel ? `Hoàn tác: ${undoLabel}` : "Hoàn tác"} disabled={!canUndo} onClick={onUndo} testId="undo"><Undo2 {...ICON} /></FloatButton>
    <FloatButton label={redoLabel ? `Làm lại: ${redoLabel}` : "Làm lại"} disabled={!canRedo} onClick={onRedo} testId="redo"><Redo2 {...ICON} /></FloatButton>
  </div>;
}

const toolHint: Record<SceneTool, string> = {
  select: "Kéo nền để xoay, kéo chuột phải để dịch cảnh.",
  pan: "W/S tiến, lùi · A/D trái, phải · E/Q lên, xuống · Esc thoát.",
  move: "Chọn đối tượng rồi kéo mũi tên theo trục.",
  rotate: "Chọn đối tượng rồi kéo vòng tròn để xoay.",
  place: "Bấm vào bề mặt để đặt đối tượng.",
};

const planHint: Record<SceneTool, string> = {
  pan: "Kéo để di chuyển mặt bằng.",
  select: "Kéo đối tượng để đặt lại chỗ. Kéo nền để di chuyển mặt bằng.",
  move: "Chọn đối tượng rồi kéo mũi tên theo trục.",
  rotate: "Chọn đối tượng rồi kéo vòng tròn để xoay.",
  place: "Bấm vào mặt bằng để đặt đối tượng.",
};

export function ViewportDisplay({ tool, view, visible, seeThrough, onToggle, locked, onPan }: {
  locked: boolean;
  onPan: () => void;
  tool: SceneTool;
  view: SceneView;
  visible: boolean;
  seeThrough: boolean;
  onToggle: () => void;
}) {
  return <div className="se-display" data-testid="model-info">
    {view === "3d" && <button type="button" className="se-float-tool" aria-pressed={tool === "pan"} disabled={locked}
      data-testid="tool-pan" title="Kéo bằng chuột trái hoặc một ngón tay để dịch khung nhìn" onClick={onPan}>
      <Hand {...ICON} />Kéo cảnh
    </button>}
    {view === "3d" && <button type="button" className="se-float-tool" aria-pressed={visible && seeThrough}
      title="Làm mờ công trình để nhìn rõ vị trí các đối tượng" onClick={onToggle}>
      <Blend {...ICON} />Trong suốt
    </button>}
    <span role="status">{locked ? "Khung nhìn đang khóa." : !visible ? "Đang ẩn mô hình IFC." : view === "2d" ? planHint[tool] : seeThrough && tool === "place"
      ? "Bề mặt trong suốt vẫn nhận thao tác. Ẩn lớp che khuất để đặt bên trong."
      : toolHint[tool]}</span>
  </div>;
}

export function ViewportRail({ canFit, locked, modelVisible, hasModel, onZoomIn, onZoomOut, onFit, onToggleLock, onToggleModel, children }: {
  /** False when there is nothing to fit (no model loaded). */
  canFit: boolean;
  locked: boolean;
  modelVisible: boolean;
  hasModel: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onToggleLock: () => void;
  onToggleModel: () => void;
  children?: ReactNode;
}) {
  return <div className="se-float se-float-rail" role="group" aria-label="Điều khiển khung nhìn">
    <FloatButton label="Phóng to" disabled={locked} onClick={onZoomIn} testId="zoom-in"><ZoomIn {...ICON} /></FloatButton>
    <FloatButton label="Thu nhỏ" disabled={locked} onClick={onZoomOut} testId="zoom-out"><ZoomOut {...ICON} /></FloatButton>
    <FloatButton label="Vừa khung nhìn" disabled={!canFit || locked} onClick={onFit} testId="fit-view"><Maximize2 {...ICON} /></FloatButton>
    <span className="se-float-sep se-float-sep-h" aria-hidden="true" />
    <FloatButton label={locked ? "Mở khóa khung nhìn" : "Khóa khung nhìn"} pressed={locked} onClick={onToggleLock} testId="lock-view">{locked ? <Lock {...ICON} /> : <LockOpen {...ICON} />}</FloatButton>
    <FloatButton label={modelVisible ? "Ẩn mô hình" : "Hiện mô hình"} pressed={!modelVisible} disabled={!hasModel} onClick={onToggleModel} testId="toggle-model">{modelVisible ? <Eye {...ICON} /> : <EyeOff {...ICON} />}</FloatButton>
    {children}
  </div>;
}

/** Docked at the left edge: floating next to the selected object it would cover the neighbours the author wants to take next. */
export function SelectionBar({ locked, onCopy, onFocus, onDelete }: { locked: boolean; onCopy: () => void; onFocus: () => void; onDelete: () => void }) {
  return <div className="se-float se-float-context" role="toolbar" aria-label="Đối tượng đang chọn">
    <FloatButton label="Nhân bản đối tượng" onClick={onCopy} testId="ctx-copy"><Copy {...ICON} /></FloatButton>
    <FloatButton label="Căn camera vào đối tượng" disabled={locked} onClick={onFocus} testId="ctx-focus"><Crosshair {...ICON} /></FloatButton>
    <FloatButton label="Xóa đối tượng" tone="danger" onClick={onDelete} testId="ctx-delete"><Trash2 {...ICON} /></FloatButton>
  </div>;
}
