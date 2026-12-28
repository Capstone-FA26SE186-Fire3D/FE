"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useTheme } from "@/features/theme/theme-scope";

import { EditorSceneController, isWebGLAvailable, ModelLoadError, type MarkerInput, type MarkerRef, type ModelInfo, type Point3, type SceneTool, type SceneView, type TransformPhase, type TransformResult, type WallHit } from "./scene-controller";
import type { FloorInfo } from "./preview-model";

export type ModelRequest = {
  /** Changes when a new signed URL was fetched. */
  key: string;
  url: string;
  expiresAt: string | null;
  coordinateTransform: unknown;
  floors: FloorInfo[];
  semanticMapping: unknown;
  /** false for `fet3d.editor/1`: the GLB is the scene space and the IFC transform is never applied to the model. */
  applyTransform?: boolean;
};

export type ModelStatus =
  | { phase: "none" }
  | { phase: "loading"; progress: number | null }
  | { phase: "loaded"; info: ModelInfo }
  | { phase: "error"; message: string; expired: boolean }
  | { phase: "unsupported" };

export type ViewportHandle = {
  resetCamera: () => void;
  focusSelection: () => void;
  viewCentre: () => { x: number; y: number; z: number };
  /** The closest wall within `reach` metres of a GLB point, or null (also while no model is shown). */
  nearestWall: (point: Point3, reach?: number) => WallHit | null;
  anchorPose: EditorSceneController["anchorPose"];
  zoomBy: (factor: number) => void;
};

/** Round symbol that floats above a marker and points at it. `key` is `kind:index`. */
export type MarkerBadge = { key: string; icon: ReactNode; selected: boolean; tone?: string; locked?: boolean };

export type ViewportProps = {
  ref?: Ref<ViewportHandle>;
  badges?: MarkerBadge[];
  markers: MarkerInput[];
  selection: MarkerRef | null;
  tool: SceneTool;
  /** What the `place` tool puts down (opaque to the viewport). */
  placeKind: string;
  gizmoEnabled: boolean;
  model: ModelRequest | null;
  activeFloor: string | null;
  /** Known floors independent of the model (optional; the model request also carries them). */
  floors?: FloorInfo[];
  showModel: boolean;
  seeThrough?: boolean;
  cameraLocked?: boolean;
  /** Straight down on the open storey ("2d") or the free view ("3d", default). */
  view?: SceneView;
  layerVisibility: Record<string, boolean>;
  onSelect: (selection: MarkerRef | null) => void;
  onPlace: (kind: string, point: Point3, normal?: Point3) => void;
  onTransform: (ref: MarkerRef, next: TransformResult | null, phase: TransformPhase) => void;
  onModelPick: (pick: { name: string; point: Point3 } | null) => void;
  onModelStatus: (status: ModelStatus) => void;
  /** Called when the signed URL was rejected or had expired: the owner fetches a new one (changes `model.key`). */
  onUrlExpired: () => void;
};

const EXPIRED_STATUSES = new Set([400, 401, 403, 404, 410]);

function placeBadges(layer: HTMLDivElement | null, controller: EditorSceneController | null) {
  if (!layer?.childElementCount || !controller) return;
  const anchors = controller.badgeAnchors();
  for (const badge of layer.children as HTMLCollectionOf<HTMLElement>) {
    const anchor = anchors.get(badge.dataset.key ?? "");
    badge.style.visibility = anchor ? "visible" : "hidden";
    if (anchor) badge.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
    badge.toggleAttribute("data-front", Boolean(anchor && anchor.turn !== null));
    badge.style.setProperty("--turn", `${anchor?.turn ?? 0}deg`);
  }
}

/** The only React component that owns a WebGL context. Loaded with next/dynamic (ssr: false). */
export default function EditorViewport({ ref, badges = [], markers, selection, tool, placeKind, gizmoEnabled, model, activeFloor, floors, showModel, seeThrough = false, cameraLocked = false, view = "3d", layerVisibility, onSelect, onPlace, onTransform, onModelPick, onModelStatus, onUrlExpired }: ViewportProps) {
  const { resolved } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<EditorSceneController | null>(null);
  const latest = useRef<Omit<ViewportProps, "ref">>({ markers, selection, tool, placeKind, gizmoEnabled, model, activeFloor, floors, showModel, view, layerVisibility, onSelect, onPlace, onTransform, onModelPick, onModelStatus, onUrlExpired });
  const themeRef = useRef(resolved);
  const [remount, setRemount] = useState(0);
  const [lost, setLost] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [status, setStatus] = useState<ModelStatus>({ phase: "none" });
  const autoRefreshes = useRef(0);
  const badgeLayer = useRef<HTMLDivElement>(null);
  const MAX_AUTO_REFRESH = 2;

  useEffect(() => {
    latest.current = { markers, selection, tool, placeKind, gizmoEnabled, model, activeFloor, floors, showModel, view, layerVisibility, onSelect, onPlace, onTransform, onModelPick, onModelStatus, onUrlExpired };
    themeRef.current = resolved;
  });

  useImperativeHandle(ref, () => ({
    resetCamera: () => controllerRef.current?.resetCamera(),
    focusSelection: () => controllerRef.current?.focusSelection(),
    viewCentre: () => controllerRef.current?.viewCentre() ?? { x: 0, y: 0, z: 0 },
    nearestWall: (point, reach) => controllerRef.current?.nearestWall(point, reach) ?? null,
    anchorPose: request => controllerRef.current?.anchorPose(request) ?? null,
    zoomBy: (factor) => controllerRef.current?.zoomBy(factor),
  }), []);

  const publishStatus = (next: ModelStatus) => {
    setStatus(next);
    latest.current.onModelStatus(next);
  };

  // Scene lifetime. A "remount" (after context loss) rebuilds everything from the latest props.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!isWebGLAvailable()) {
      const timer = window.setTimeout(() => {
        setUnsupported(true);
        publishStatus({ phase: "unsupported" });
      }, 0);
      return () => window.clearTimeout(timer);
    }
    const controller = new EditorSceneController(host, {
      onSelect: (selection) => latest.current.onSelect(selection),
      onPlace: (kind, point, normal) => latest.current.onPlace(kind, point, normal),
      onTransform: (ref, next, phase) => latest.current.onTransform(ref, next, phase),
      onModelPick: (pick) => latest.current.onModelPick(pick),
      onContextLost: () => setLost(true),
      onContextRestored: () => setLost(false),
      onFrame: () => {
        placeBadges(badgeLayer.current, controllerRef.current);
      },
    }, themeRef.current);
    controllerRef.current = controller;
    const p = latest.current;
    controller.setInputs({ markers: p.markers, selection: p.selection, tool: !p.gizmoEnabled && (p.tool === "move" || p.tool === "rotate") ? "select" : p.tool, placeKind: p.placeKind, allowGrab: p.gizmoEnabled || p.view === "2d" });
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [remount]);

  useEffect(() => { controllerRef.current?.setTheme(resolved); }, [resolved, remount]);

  useEffect(() => {
    const effective = !gizmoEnabled && (tool === "move" || tool === "rotate") ? "select" : tool;
    controllerRef.current?.setInputs({ markers, selection, tool: effective, placeKind, allowGrab: gizmoEnabled || view === "2d" });
  }, [markers, selection, tool, placeKind, gizmoEnabled, view, remount]);

  // A badge that has just appeared is placed at once, even when nothing in the scene has to be redrawn.
  useEffect(() => { placeBadges(badgeLayer.current, controllerRef.current); }, [badges]);

  useEffect(() => { if (floors) controllerRef.current?.setFloors(floors); }, [floors, remount]);
  useEffect(() => { controllerRef.current?.setFloor(activeFloor); }, [activeFloor, floors, remount, status.phase]);
  useEffect(() => { controllerRef.current?.setModelVisible(showModel); }, [showModel, remount, status.phase]);
  useEffect(() => { controllerRef.current?.setSeeThrough(seeThrough); }, [seeThrough, remount]);
  useEffect(() => { controllerRef.current?.setView(view); }, [view, remount]);
  useEffect(() => { controllerRef.current?.setCameraLocked(cameraLocked); }, [cameraLocked, remount]);
  useEffect(() => {
    for (const [key, visible] of Object.entries(layerVisibility)) controllerRef.current?.setLayerVisible(key, visible);
  }, [layerVisibility, remount, status.phase]);

  // Model loading: once per signed URL (`model.key`) and per scene instance.
  const modelKey = model?.key ?? null;
  useEffect(() => {
    const controller = controllerRef.current;
    const request = latest.current.model;
    if (!controller || !request) return;
    const abort = new AbortController();
    const expired = request.expiresAt ? Date.parse(request.expiresAt) <= Date.now() + 2000 : false;
    const run = async () => {
      if (expired && autoRefreshes.current < MAX_AUTO_REFRESH) {
        autoRefreshes.current += 1;
        publishStatus({ phase: "error", message: "Liên kết tải mô hình 3D đã hết hạn. Đang lấy liên kết mới…", expired: true });
        latest.current.onUrlExpired();
        return;
      }
      publishStatus({ phase: "loading", progress: null });
      try {
        const info = await controller.loadModel(request.url, request, (progress) => {
          if (!abort.signal.aborted) publishStatus({ phase: "loading", progress });
        }, abort.signal);
        if (!abort.signal.aborted) {
          autoRefreshes.current = 0;
          publishStatus({ phase: "loaded", info });
        }
      } catch (cause) {
        if (abort.signal.aborted || (cause instanceof DOMException && cause.name === "AbortError")) return;
        const isExpired = cause instanceof ModelLoadError && cause.status !== undefined && EXPIRED_STATUSES.has(cause.status);
        if (isExpired && autoRefreshes.current < MAX_AUTO_REFRESH) {
          autoRefreshes.current += 1;
          publishStatus({ phase: "error", message: "Liên kết tải mô hình 3D đã hết hạn. Đang lấy liên kết mới…", expired: true });
          latest.current.onUrlExpired();
          return;
        }
        publishStatus({ phase: "error", message: cause instanceof Error ? cause.message : "Không tải được mô hình 3D.", expired: isExpired });
      }
    };
    void run();
    return () => abort.abort();
  }, [modelKey, remount]);

  return <div className="se-viewport" data-model-state={status.phase}>
    <div ref={hostRef} className="se-canvas-host" data-pan={tool === "pan" || undefined} role="application" aria-label={view === "2d" ? "Mặt bằng 2D. Kéo nền để di chuyển, cuộn để thu phóng; danh sách đối tượng bên cạnh là cách chọn bằng bàn phím." : "Khung nhìn 3D. Chọn Kéo cảnh hoặc kéo chuột phải để dịch khung nhìn. Cuộn để thu phóng. W/S tiến lùi, A/D sang ngang, Q/E xuống lên."} />
    <div ref={badgeLayer} className="se-badges" data-view={view} aria-hidden="true">
      {badges.map((badge) => <span key={badge.key} data-key={badge.key} className="se-badge" data-selected={badge.selected || undefined} data-tone={badge.tone} data-locked={badge.locked || undefined}><i>{badge.icon}</i></span>)}
    </div>
    {status.phase === "loading" && <div className="se-overlay-chip" role="status"><Skeleton style={{ width: 14, height: 14, borderRadius: 999 }} /> Đang tải mô hình 3D{status.progress !== null ? ` ${Math.round(status.progress * 100)}%` : "…"}</div>}
    {status.phase === "error" && !lost && <div className="se-overlay-card" role="alert">
      <TriangleAlert size={20} aria-hidden="true" />
      <div><strong>{status.expired ? "Liên kết tải mô hình 3D đã hết hạn" : "Không tải được mô hình 3D"}</strong><p>{status.message}</p></div>
      <Button type="button" variant="secondary" size="sm" onClick={() => { autoRefreshes.current = 0; latest.current.onUrlExpired(); }}><RotateCcw size={14} aria-hidden="true" /> Tải lại</Button>
    </div>}
    {unsupported && <div className="se-overlay-full" role="alert">
      <TriangleAlert size={28} aria-hidden="true" />
      <strong>Trình duyệt không bật được WebGL</strong>
      <p>Bạn vẫn có thể thêm và chỉnh đối tượng bằng danh sách đối tượng và biểu mẫu tọa độ. Kiểm tra tăng tốc phần cứng của trình duyệt rồi tải lại trang để xem mô hình.</p>
    </div>}
    {lost && <div className="se-overlay-full" role="alert" data-testid="context-lost">
      <TriangleAlert size={28} aria-hidden="true" />
      <strong>Khung nhìn 3D bị mất ngữ cảnh đồ họa</strong>
      <p>Trình duyệt đã thu hồi GPU (thường do thiếu bộ nhớ hoặc quá nhiều tab 3D). Nội dung bản nháp không bị ảnh hưởng. Khung nhìn tự khôi phục nếu trình duyệt cho phép, hoặc bạn có thể tạo lại ngay.</p>
      <Button type="button" onClick={() => { setLost(false); setRemount((value) => value + 1); }}><RotateCcw size={16} aria-hidden="true" /> Tạo lại khung nhìn</Button>
    </div>}
    {!model && !unsupported && status.phase === "none" && <div className="se-overlay-hint">Chưa có mô hình 3D để hiển thị — vẫn có thể đặt đối tượng theo tọa độ.</div>}
  </div>;
}
