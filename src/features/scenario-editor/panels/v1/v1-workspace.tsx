"use client";

import { ifcTypeLabel } from "@/configs/capability-labels";
import { ChevronLeft, Lock, PanelRightClose, PanelRightOpen } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { useAsyncData } from "@/api/use-async-data";
import { useAuthSession } from "@/features/auth/auth-session";
import { libraryRefChange, type Change } from "@/features/library/apply";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Breadcrumbs } from "@/components/ui/page-header";
import { Modal } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { routes } from "@/configs/routes";
import { AiProposalApply } from "@/features/org-ai/components/ai-proposal-apply";
import { useOptionalAiBubble } from "@/features/org-ai/floating/ai-bubble-context";
import { previewChanges } from "@/features/org-ai/organization-context";
import { AI_PROPOSAL_PARAM } from "@/features/org-ai/proposal-param";
import { LIBRARY_USE_PARAM, parseLibraryUse } from "@/features/library/use-param";
import { revisionLabel } from "@/features/buildings/pipeline";

import { fireInfrastructureApi } from "@/features/fire-infrastructure/api";

import { scenarioEditorApi, type LoadedDraft } from "../../api";
import type { FloorInfo } from "../../scene/preview-model";
import type { MarkerInput, MarkerRef, Point3, SceneView, TransformResult } from "../../scene/scene-controller";
import type { ModelRequest, ModelStatus, ViewportHandle } from "../../scene/editor-viewport";
import { useEditorPreview } from "../../use-editor-preview";
import { kindAvailability, type GeometryState } from "../../v1/availability";
import { findRuntime, parseRubricCatalog, parseRuntimeCatalog } from "../../v1/catalog";
import { CAPABILITY_REQUIRED_KINDS, type ObjectKind } from "../../v1/contract";
import { exitsOf, floorNames as nameFloors } from "../../v1/floor-names";
import { parseGeometry, type GeometryInfo } from "../../v1/geometry";
import { targetOf } from "../../v1/issues";
import { anchorPoseFor, anchorTarget, shapeFor } from "../../v1/equipment-anchor";
import { isWallNormal, mountedY, mountingOf, yawFacing } from "../../v1/equipment-mounting";
import { hasEquipmentModel } from "../../scene/equipment-models";
import { applyMatrix, glbToLocal, localToGlb, round3, isUnitQuaternion, yawToQuaternion } from "../../v1/matrix";
import { setFieldsCommand } from "../../v1/commands";
import { itemsToObjects, scopeKinds, type EditorScope } from "../../v1/scope";
import { readGeometryPin, readObjects, readString, type ReferenceContext } from "../../v1/state";
import { useEditorV1, type EditorBackend } from "../../v1/use-editor-v1";
import type { Issue } from "../../store/validation";
import { ConflictDialog } from "../conflict-dialog";
import { ifcTabHref, ReprocessGuide } from "../geometry-status";
import { useLeaveGuard, useMediaQuery } from "../hooks";
import { KindAvailability } from "../kind-availability";
import { createV1Actions } from "./actions";
import { V1GeometryPanel } from "./v1-geometry-panel";
import { V1EquipmentImport } from "./v1-equipment-import";
import { V1IssuesPanel } from "./v1-issues";
import { V1LibraryPanel, initialLibraryUi, type AppliedSample, type LibraryUi } from "./v1-library-panel";
import { PlacementCapabilityDialog, V1ObjectForm } from "./v1-object-form";
import { V1ScenarioForm } from "./v1-scenario-form";
import { SelectionBar, ViewportDisplay, ViewportPill, ViewportRail } from "../../scene/viewport-controls";
import { KIND_TONE, V1Actions, V1PlaceFloat, V1ToolFloat } from "./v1-toolbar";
import { FloorPicker, LayerPicker } from "./viewport-pickers";
import { ObjectIcon, PlacedObjects } from "./placed-objects";
import type { MarkerBadge } from "../../scene/editor-viewport";
import { EditorPreviewAction } from "./editor-preview-action";

const EditorViewport = dynamic(() => import("../../scene/editor-viewport"), {
  ssr: false,
  loading: () => <div className="se-viewport" aria-busy="true"><Skeleton style={{ position: "absolute", inset: 0, borderRadius: 0 }} /><span className="se-overlay-chip" role="status">Đang chuẩn bị khung nhìn 3D…</span></div>,
});

type PanelTab = "object" | "scenario" | "library" | "issues" | "geometry" | "kinds";
type MobileTab = "model" | "objects" | "props";

const ORIGIN = { x: 0, y: 0, z: 0 };
/** The author's last choice between the 2D plan and the 3D model, kept in this browser. */
const VIEW_KEY = "fire3d-editor-view";

/** Set when the workspace edits a fire infrastructure version instead of a scenario draft: where it is stored and where "back" leads. */
export type InfrastructureSession = { backend: EditorBackend; backHref: string };

export function V1Workspace({ accessToken, buildingId, scenarioId, draftId, initial, infrastructure }: { accessToken: string; buildingId: string; scenarioId: string; draftId: string; initial: LoadedDraft; infrastructure?: InfrastructureSession }) {
  const toast = useToast();
  const { user } = useAuthSession();
  const lockedId = infrastructure ? null : initial.draft.infrastructureId ?? null;
  const scope: EditorScope = infrastructure ? "infrastructure" : lockedId ? "scenario-on-infrastructure" : "scenario";
  // A proposal asked from the assistant while this situation is open is drafted on the same fire infrastructure (BE#231).
  const setDraftScope = useOptionalAiBubble()?.setDraftScope;
  const kinds = scopeKinds(scope);
  const viewportRef = useRef<ViewportHandle>(null);
  const gesture = useRef(0);
  const revisionId = initial.draft.revisionId;

  // "Dùng làm mẫu" on /workspace/library arrives as ?useSample=<kind>:<itemId>: the Library tab opens on that sample's preview; nothing is applied yet.
  const searchParams = useSearchParams();
  const [sampleUse] = useState(() => parseLibraryUse(searchParams.get(LIBRARY_USE_PARAM)));
  const [panelTab, selectTab] = useState<PanelTab>(sampleUse ? "library" : "object");
  const [collapsed, setCollapsed] = useState(false);
  const setPanelTab = useCallback((tab: PanelTab) => {
    setCollapsed(false);
    selectTab(tab);
  }, []);
  // The editor mounts only after the draft loads (client side), so the phone layout can be read once here.
  const [mobileTab, setMobileTab] = useState<MobileTab>(() => (sampleUse && window.matchMedia("(max-width: 767px)").matches ? "props" : "model"));
  const [conflictOpen, setConflictOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [placementIndex, setPlacementIndex] = useState<number | null>(null);
  const [floorChoice, setFloorChoice] = useState<string | null | undefined>(undefined);
  const [modelVisible, setModelVisible] = useState(true);
  const [seeThrough, setSeeThrough] = useState(false);
  const [viewLocked, setViewLocked] = useState(false);
  const [view, setView] = useState<SceneView>(() => (window.localStorage.getItem(VIEW_KEY) === "2d" ? "2d" : "3d"));
  const [layerVisibility, setLayerVisibility] = useState<Record<string, boolean>>({});
  const [modelStatus, setModelStatus] = useState<ModelStatus>({ phase: "none" });
  const [pick, setPick] = useState<{ name: string; point: Point3 } | null>(null);
  const [applied, setApplied] = useState<AppliedSample[]>([]);
  const [libraryUi, setLibraryUi] = useState<LibraryUi>(sampleUse ? { ...initialLibraryUi, kind: sampleUse.kind, chosen: sampleUse.itemId, nonce: 1 } : initialLibraryUi);
  const isMobile = useMediaQuery("(max-width: 767px)");

  const preview = useEditorPreview(accessToken, buildingId, revisionId);
  const scenario = useAsyncData(`scenario:${scenarioId}`, (signal) => scenarioEditorApi.getScenario(accessToken, scenarioId, signal), !infrastructure);
  // Exits and fixed equipment of the locked infrastructure: shown on the model, never editable from a scenario.
  const locked = useAsyncData(`fire-infrastructure:${lockedId}`, (signal) => fireInfrastructureApi.get(accessToken, lockedId as string, signal), Boolean(lockedId));
  const catalogQuery = useAsyncData("runtime-catalog", (signal) => scenarioEditorApi.catalog(accessToken, signal));
  const rubricQuery = useAsyncData("rubric-catalog", (signal) => scenarioEditorApi.rubricCatalog(accessToken, signal), !infrastructure);

  const runtimes = useMemo(() => (catalogQuery.data ? parseRuntimeCatalog(catalogQuery.data) : null), [catalogQuery.data]);
  const rubricView = useMemo(() => (rubricQuery.data ? parseRubricCatalog(rubricQuery.data) : null), [rubricQuery.data]);
  const reading = useMemo(() => parseGeometry(preview.preview), [preview.preview]);
  const geometry = reading.kind === "valid" ? reading.info : null;
  const metrics = useMemo(() => (rubricView ? new Set(rubricView.metrics.map((metric) => metric.id)) : null), [rubricView]);
  const context = useMemo<ReferenceContext>(() => ({ geometry, runtimes, metrics, scope }), [geometry, runtimes, metrics, scope]);

  const editor = useEditorV1({ accessToken, draftId, initial, context, backend: infrastructure?.backend });
  const { state, dispatch, edit, dirty, status, meta, issues } = editor;
  const matchesDraft = !infrastructure && initial.draft.id === draftId && initial.draft.buildingId === buildingId && initial.draft.scenarioId === scenarioId;
  useEffect(() => {
    if (!setDraftScope || !matchesDraft) return;
    setDraftScope({
      buildingId, scenarioId, draftId, revisionId, draftEtag: state.etag,
      ...(lockedId ? { infrastructureId: lockedId } : {}),
      fields: previewChanges(state.draft, state.baseline),
    });
    return () => setDraftScope(null);
  }, [setDraftScope, matchesDraft, buildingId, scenarioId, draftId, revisionId, lockedId, state.etag, state.draft, state.baseline]);
  const guard = useLeaveGuard(dirty);

  // "Áp dụng vào bản nháp" from the AI page arrives as ?aiRequest=<id>: the proposal is re-read from the server and applied only after a confirmed preview.
  const aiRequestId = searchParams.get(AI_PROPOSAL_PARAM);
  const [aiDismissed, setAiDismissed] = useState(false);
  const aiFloorIds = useMemo(() => (geometry ? new Set(geometry.floors.map((floor) => floor.id)) : null), [geometry]);
  const closeAiProposal = useCallback(() => {
    setAiDismissed(true);
    const url = new URL(window.location.href);
    url.searchParams.delete(AI_PROPOSAL_PARAM);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    if (!searchParams.has(LIBRARY_USE_PARAM)) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(LIBRARY_USE_PARAM);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [searchParams]);

  const geometryState: GeometryState = reading.kind === "valid" ? "valid" : reading.kind === "reprocess" ? "reprocess" : reading.kind === "invalid" ? "invalid"
    : (preview.phase === "idle" || preview.phase === "loading") && !preview.preview ? "loading" : "not-ready";
  const catalogView = useMemo(() => ({ loading: catalogQuery.loading && !catalogQuery.data, error: Boolean(catalogQuery.error) && !catalogQuery.data, reload: catalogQuery.reload, runtimes: runtimes ?? [] }), [catalogQuery.loading, catalogQuery.data, catalogQuery.error, catalogQuery.reload, runtimes]);
  const rubricState = useMemo(() => ({ loading: rubricQuery.loading && !rubricQuery.data, error: Boolean(rubricQuery.error) && !rubricQuery.data, reload: rubricQuery.reload, view: rubricView }), [rubricQuery.loading, rubricQuery.data, rubricQuery.error, rubricQuery.reload, rubricView]);
  const runtimeVersion = readString(state.draft, "runtimeVersion") || undefined;
  const kindStatus = useMemo(() => kindAvailability({ geometry: geometryState, geometryInfo: geometry, catalog: { loading: catalogView.loading, error: catalogView.error, runtimes: runtimes ?? [] }, runtimeVersion }), [geometryState, geometry, catalogView.loading, catalogView.error, runtimes, runtimeVersion]);

  const objects = useMemo(() => readObjects(state.draft), [state.draft]);
  const pin = useMemo(() => readGeometryPin(state.draft), [state.draft]);
  const sceneFloors = useMemo<FloorInfo[]>(() => (geometry?.floors ?? []).map((floor) => ({ key: floor.id, name: floor.name, elevation: applyMatrix(floor.transform, ORIGIN).y })).sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0)), [geometry]);
  const defaultFloor = [...(geometry?.floors ?? [])].sort((a, b) => a.elevationMeters - b.elevationMeters)[0]?.id ?? null;
  // A plan shows one storey, so "Tất cả" falls back to the first one there.
  const activeFloor = floorChoice === undefined || (floorChoice === null && view === "2d") || (floorChoice !== null && !geometry?.floors.some((floor) => floor.id === floorChoice)) ? defaultFloor : floorChoice;
  const activeFloorV1 = geometry?.floors.find((floor) => floor.id === activeFloor);

  const markers = useMemo<MarkerInput[]>(() => objects.flatMap((object): MarkerInput[] => {
    const floor = geometry?.floors.find((item) => item.id === object.floorId);
    if (!floor || !object.kind) return [];
    return [{ kind: "object", index: object.index, variant: object.kind, layer: object.kind, capabilityId: object.capability?.id, position: localToGlb(floor.transform, object.position), quaternion: isUnitQuaternion(object.rotation, 0.5) ? object.rotation : undefined, shape: shapeFor(object) }];
  }), [objects, geometry]);
  const lockedObjects = useMemo(() => (locked.data ? readObjects({ objects: itemsToObjects(locked.data.infrastructure.items) }) : []), [locked.data]);
  // The ground storey is where the exits are: those of the locked infrastructure and the ones this draft places.
  const floorNames = useMemo(() => nameFloors((geometry?.floors ?? []).map((floor) => ({ key: floor.id, name: floor.name, elevation: floor.elevationMeters })), exitsOf([...objects, ...lockedObjects])), [geometry, objects, lockedObjects]);
  // Kind "locked" is never a selection (`onSelect` and `onTransform` act on kind "object" only), so these cannot be moved or deleted here.
  const allMarkers = useMemo<MarkerInput[]>(() => [...markers, ...lockedObjects.flatMap((object): MarkerInput[] => {
    const floor = geometry?.floors.find((item) => item.id === object.floorId);
    if (!floor || !object.kind) return [];
    return [{ kind: "locked", index: object.index, variant: object.kind, layer: object.kind, capabilityId: object.capability?.id, position: localToGlb(floor.transform, object.position), quaternion: isUnitQuaternion(object.rotation, 0.5) ? object.rotation : undefined, shape: shapeFor(object) }];
  })], [markers, lockedObjects, geometry]);
  // On the plan the storeys lie on top of each other, so only the objects of the open one are drawn and can be taken.
  const sceneMarkers = useMemo(() => {
    if (view === "3d") return allMarkers;
    return allMarkers.filter((marker) => (marker.kind === "locked" ? lockedObjects : objects).find((object) => object.index === marker.index)?.floorId === activeFloor);
  }, [allMarkers, view, objects, lockedObjects, activeFloor]);

  // A real device is small from afar, so each one on the open floor carries a round symbol; the selected object always does.
  const badges = useMemo<MarkerBadge[]>(() => [...objects.map((object) => ({ object, kind: "object" })), ...lockedObjects.map((object) => ({ object, kind: "locked" }))].flatMap(({ object, kind }): MarkerBadge[] => {
    const isSelected = kind === "object" && object.index === state.selection?.index;
    if (view === "2d") {
      if (object.floorId !== activeFloor) return [];
    } else if (!isSelected && !(object.floorId === activeFloor && hasEquipmentModel(object.capability?.id) && shapeFor(object))) return [];
    return [{ key: `${kind}:${object.index}`, selected: isSelected, tone: object.kind ? KIND_TONE[object.kind] : undefined, locked: kind === "locked", icon: <ObjectIcon object={object} size={isSelected ? 20 : 13} strokeWidth={2} /> }];
  }), [objects, lockedObjects, activeFloor, state.selection, view]);

  const layerSource = useMemo(() => {
    const byType: Record<string, string[]> = {};
    for (const entry of geometry?.semantic ?? []) (byType[entry.semanticType] ??= []).push(entry.nodeId);
    return byType;
  }, [geometry]);

  const model: ModelRequest | null = preview.phase === "ready" && preview.preview?.downloadUrl && geometry
    ? { key: `${geometry.artifactId}:${preview.nonce}`, url: preview.preview.downloadUrl, expiresAt: preview.preview.expiresAt, coordinateTransform: geometry.coordinateTransform, floors: sceneFloors, semanticMapping: layerSource, applyTransform: false }
    : null;
  const modelLayers = modelStatus.phase === "loaded" ? modelStatus.info.layers : [];
  const modelInfo = modelStatus.phase === "loaded" ? modelStatus.info : null;
  const modelSummary = modelInfo ? `${modelInfo.meshes} mesh · ${modelInfo.triangles.toLocaleString("vi-VN")} tam giác · ${modelInfo.size.join(" × ")} m` : null;

  const actions = useMemo(() => createV1Actions(edit, (selection) => dispatch({ type: "select", selection }), geometry), [edit, dispatch, geometry]);
  const gizmoEnabled = !isMobile;
  const selectedIndex = state.selection?.index ?? null;
  const selectedObject = selectedIndex === null ? undefined : objects[selectedIndex];
  // Distance from the selected wall item to the closest wall: undefined = not a wall item (or no model), null = no wall within reach.
  // Measured for the object at low priority: a drag changes it on every pointer move and one measure is 16 raycasts.
  const [wallGap, setWallGap] = useState<number | null | undefined>(undefined);
  const measuredObject = useDeferredValue(selectedObject);
  useEffect(() => {
    const floor = geometry?.floors.find((item) => item.id === measuredObject?.floorId);
    const wallItem = measuredObject?.kind === "Equipment" && !measuredObject.anchorId && mountingOf(measuredObject.capability?.id)?.mount === "wall";
    const next = wallItem && floor && modelStatus.phase === "loaded"
      ? viewportRef.current?.nearestWall(localToGlb(floor.transform, { ...measuredObject.position, y: 0 }))?.distance ?? null
      : undefined;
    setWallGap(next);
  }, [measuredObject, geometry, modelStatus.phase]);
  /**
   * A library sample becomes ONE undoable command: the copied fields plus the `libraryRefs[]` entry that records the source
   * version in the draft (kept when another sample is applied, never duplicated). Undo removes both.
   */
  const onApplySample = useCallback((changes: Change[], sample: Omit<AppliedSample, "at">) => {
    if (changes.length === 0) return;
    const label = `Áp dụng ${sample.code} v${sample.versionNumber}`;
    edit((draft, id, selection, now) => {
      const ref = libraryRefChange(draft, { id: sample.versionId, kind: sample.kind, code: sample.code });
      return setFieldsCommand(draft, id, ref ? [...changes, ref] : changes, { label, at: now, selection });
    });
    setApplied((current) => [...current, { ...sample, at: Date.now() }]);
    toast.notify({ tone: "success", title: "Đã áp dụng mẫu vào bản nháp", description: "Chưa lưu. Hoàn tác bằng nút Hoàn tác hoặc Ctrl+Z." });
  }, [edit, toast]);

  const placeDisabledReason = !geometry ? "Cần mô hình 3D hợp lệ để đặt đối tượng" : activeFloor === null ? "Chọn một tầng trước khi đặt đối tượng" : null;

  const onSave = useCallback(async () => {
    const result = await editor.save();
    if (result.status === "saved") toast.notify({ tone: "success", title: "Đã lưu bản nháp" });
    if (result.status === "conflict") setConflictOpen(true);
    if (result.status === "invalid") setPanelTab("issues");
  }, [editor, toast, setPanelTab]);

  const onValidate = useCallback(async () => {
    setPanelTab("issues");
    if (isMobile) setMobileTab("props");
    // The infrastructure API checks what is stored, so unsaved edits are saved first; a refused save shows its own issues.
    if (infrastructure && dirty && (await editor.save()).status !== "saved") return;
    await editor.validate();
  }, [editor, isMobile, infrastructure, dirty, setPanelTab]);

  const selectObject = useCallback((index: number | null) => {
    dispatch({ type: "select", selection: index === null ? null : { kind: "object", index } });
    if (index !== null) {
      setPanelTab("object");
      const floorId = objects[index]?.floorId;
      if (floorId && activeFloor !== null && floorId !== activeFloor) setFloorChoice(floorId);
    }
  }, [dispatch, objects, activeFloor, setPanelTab]);

  /**
   * Places an object on the active floor. `world` is a GLB point (picked on the model); null means the floor origin.
   * Equipment clicked onto a wall faces out of that wall at once; its height follows once a capability is chosen.
   */
  const placeAt = useCallback((kind: ObjectKind, world: Point3 | null, normal?: Point3) => {
    if (!activeFloorV1) {
      toast.notify({ tone: "warning", title: "Chọn một tầng trước", description: "Vị trí được lưu theo tọa độ cục bộ của tầng." });
      return;
    }
    const local = world ? glbToLocal(activeFloorV1.transform, world) : ORIGIN;
    if (!local) return;
    const rotation = kind === "Equipment" && normal && isWallNormal(normal) ? yawToQuaternion(yawFacing(normal)) : undefined;
    actions.addObject({ kind, floorId: activeFloorV1.id, position: { x: round3(local.x), y: round3(local.y), z: round3(local.z) }, ...(rotation ? { rotation } : {}) });
    setPlacementIndex(CAPABILITY_REQUIRED_KINDS.includes(kind) ? objects.length : null);
    dispatch({ type: "tool", tool: "select" });
    setPanelTab("object");
  }, [actions, activeFloorV1, dispatch, toast, setPanelTab, objects.length]);

  /**
   * Puts an Equipment object the way its capability is mounted: a wall item goes onto the closest wall (back on the wall,
   * front into the room) and every item gets the height its prefab expects. `capabilityId` is given when the capability
   * was chosen in this same tick and the draft does not hold it yet.
   */
  const mountObject = useCallback((index: number, capabilityId?: string) => {
    const object = objects[index];
    const floor = geometry?.floors.find((item) => item.id === object?.floorId);
    const mounting = mountingOf(capabilityId ?? object?.capability?.id);
    if (!object || !floor || object.anchorId || !mounting || mounting.mount === "attached") return;
    const y = mountedY(mounting, object.position.y);
    if (mounting.mount !== "wall") {
      if (y !== object.position.y) actions.mountTo(index, { ...object.position, y }, undefined, "Đặt đúng chiều cao");
      return;
    }
    const wallHit = viewportRef.current?.nearestWall(localToGlb(floor.transform, { ...object.position, y: 0 })) ?? null;
    const local = wallHit ? glbToLocal(floor.transform, wallHit.point) : null;
    if (!wallHit || !local) {
      if (y !== object.position.y) actions.mountTo(index, { ...object.position, y }, undefined, "Đặt đúng chiều cao");
      toast.notify({ tone: "warning", title: "Không thấy tường gần thiết bị", description: "Thiết bị này gắn tường. Kéo nó lại gần một bức tường (trong 1,5 m) rồi bấm “Áp vào tường gần nhất”, hoặc bấm đặt thẳng lên mặt tường." });
      return;
    }
    actions.mountTo(index, { x: round3(local.x), y, z: round3(local.z) }, yawToQuaternion(yawFacing(wallHit.normal)), "Áp vào tường");
  }, [actions, geometry, objects, toast]);

  const formActions = {
    ...actions,
    setAnchor(index: number, id: string | undefined) {
      const object = objects[index];
      const target = anchorTarget(object, geometry, id);
      if (!target) return actions.setAnchor(index, id);
      const viewport = viewportRef.current;
      const picked = pick && target.nodes.includes(pick.name) ? pick.point : undefined;
      const pose = viewport && modelStatus.phase === "loaded" && anchorPoseFor(object, target, viewport.anchorPose, picked);
      if (!pose) {
        toast.notify({ tone: "warning", title: "Chưa thể đặt thiết bị", description: "Không xác định được vị trí phù hợp trên mô hình. Vị trí và liên kết cũ vẫn được giữ." });
        return;
      }
      actions.setAnchor(index, id, pose);
    },
  };

  const addAtCentre = useCallback((kind: ObjectKind) => {
    const centre = viewportRef.current?.viewCentre();
    // Without a rendered view (no WebGL / no model) the object goes to the floor origin, never to a guessed GLB point.
    placeAt(kind, centre && modelStatus.phase === "loaded" ? centre : null);
    if (isMobile) setMobileTab("props");
  }, [placeAt, isMobile, modelStatus.phase]);

  const onTransform = useCallback((ref: MarkerRef, next: TransformResult | null, phase: "start" | "change" | "end") => {
    if (phase === "start") { gesture.current += 1; return; }
    if (phase === "end" || !next || ref.kind !== "object") return;
    const object = objects[ref.index];
    const floor = geometry?.floors.find((item) => item.id === object?.floorId);
    if (!object || !floor) return;
    if (state.tool === "rotate") { actions.rotateTo(ref.index, next.quaternion, gesture.current); return; }
    const local = glbToLocal(floor.transform, next.position);
    if (local) actions.dragTo(ref.index, { x: round3(local.x), y: round3(local.y), z: round3(local.z) }, gesture.current);
    // A wall item dragged along a wall also takes the wall's facing; same gesture, so still one history entry.
    if (local && next.turned) actions.rotateTo(ref.index, next.quaternion, gesture.current);
  }, [actions, geometry, objects, state.tool]);

  const onJump = useCallback((issue: Issue) => {
    const target = targetOf(issue.path);
    if (target.section === "object") selectObject(target.index);
    else if (target.section === "geometry") setPanelTab("geometry");
    else if (target.section === "objects") setPanelTab("issues");
    else setPanelTab(infrastructure ? "issues" : "scenario");
    if (isMobile) setMobileTab("props");
  }, [selectObject, isMobile, infrastructure, setPanelTab]);

  // Keyboard: Ctrl/Cmd+S saves anywhere; the rest only when the focus is not in a text control.
  const handlers = useRef({ onSave, state, actions });
  useEffect(() => {
    handlers.current = { onSave, state, actions };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("[role='dialog'], [role='menu']")) return;
      const { onSave: save, state: current, actions: act } = handlers.current;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "s") { event.preventDefault(); void save(); return; }
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (mod && key === "z") { event.preventDefault(); dispatch({ type: event.shiftKey ? "redo" : "undo" }); return; }
      if (mod && key === "y") { event.preventDefault(); dispatch({ type: "redo" }); return; }
      if ((key === "delete" || key === "backspace") && current.selection && !target?.closest("[role='dialog']")) {
        event.preventDefault();
        act.removeObject(current.selection.index);
        return;
      }
      if (key === "escape") {
        dispatch({ type: "tool", tool: "select" });
        if (current.tool !== "pan") dispatch({ type: "select", selection: null });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);

  const showSelected = () => {
    if (isMobile) setMobileTab("model");
    // On a phone the 3D view gets its size only once its tab is open.
    requestAnimationFrame(() => viewportRef.current?.focusSelection());
  };

  const lastPast = state.history.past[state.history.past.length - 1];
  const nextFuture = state.history.future[0];
  const versionsHref = `${routes.workspaceBuildings}/${buildingId}/scenarios/${scenarioId}/versions`;
  const listHref = `${routes.workspaceBuildings}/${buildingId}/scenarios`;
  const saveBlockedReason = editor.shapeProblems.length > 0 ? `Chưa thể lưu: ${editor.shapeProblems[0].message}` : null;
  const issueCount = issues.length;

  // A new infrastructure version carries no Geometry pin (and, without confirmed equipment, no runtime): both follow from the
  // revision, so they are filled in once known instead of asking the author for values they cannot choose.
  const newestRuntime = useMemo(() => [...(runtimes ?? [])].sort((a, b) => b.runtimeVersion.localeCompare(a.runtimeVersion, undefined, { numeric: true }))[0]?.runtimeVersion, [runtimes]);
  useEffect(() => {
    if (!infrastructure) return;
    if (geometry && !pin) actions.pinGeometry({ artifactId: geometry.artifactId, sha256Hash: geometry.sha256Hash });
    else if (!runtimeVersion && newestRuntime) actions.setField(["runtimeVersion"], newestRuntime, "Chọn phiên bản ứng dụng", false);
  }, [infrastructure, geometry, pin, runtimeVersion, newestRuntime, actions]);

  const lockedNote = lockedId
    ? <section aria-labelledby="se-locked-title" data-testid="locked-infrastructure">
      <h3 id="se-locked-title"><Lock size={14} aria-hidden="true" /> Hạ tầng PCCC đã khoá <StatusBadge>{lockedObjects.length}</StatusBadge></h3>
      <p className="se-note">Lối thoát, điểm tập kết và thiết bị cố định dùng chung cho mọi tình huống của bản IFC này. Chỉ sửa được ở tab Hạ tầng PCCC của công trình.</p>
      {locked.error !== undefined && !locked.data && <p className="se-note" role="status">Chưa tải được danh sách hạ tầng. <Button type="button" variant="quiet" size="sm" onClick={locked.reload}>Thử lại</Button></p>}
    </section>
    : null;

  const placedList = <>
    <PlacedObjects objects={objects} locked={lockedObjects} selected={selectedObject} issues={issues} floors={geometry?.floors ?? []} floorNames={floorNames} kinds={kinds}
      onSelect={(index) => { selectObject(index); if (isMobile) setMobileTab("props"); }}
      onImport={scope === "scenario-on-infrastructure" ? undefined : () => setImportOpen(true)} />
    {lockedNote}
  </>;

  /** Without a drawn model there is nothing to click on, so the object goes to the middle at once; so does a second press from the keyboard. */
  const onPlaceKind = (kind: ObjectKind, byKeyboard: boolean) => {
    const drawn = model !== null && modelStatus.phase !== "error" && modelStatus.phase !== "unsupported";
    if (!drawn || (byKeyboard && state.tool === "place" && state.placeKind === kind)) addAtCentre(kind);
    else dispatch({ type: "tool", tool: "place", placeKind: kind });
  };

  const previewBanner = preview.phase === "reprocess"
    ? <ReprocessGuide buildingId={buildingId} revisionId={revisionId} />
    : preview.phase === "not-ready"
      ? <Alert tone="warning" title="Mô hình 3D chưa sẵn sàng" action={<div className="se-banner-actions"><span data-testid="preview-revision-status">Trạng thái bản IFC: {revisionLabel(preview.preview?.revisionStatus).label}.{preview.preview?.revisionStatus === "NeedsFix" ? " Mô hình chưa qua kiểm tra tự động hoặc chưa xác nhận cửa thoát; xử lý ở tab IFC." : ""} Tự kiểm tra lại mỗi vài giây{preview.attempts >= 24 ? " (đã dừng, hãy thử lại)" : ""}.{geometry ? " Có thể đặt đối tượng theo tọa độ tầng." : ""}</span><Button type="button" size="sm" variant="secondary" onClick={preview.refresh}>Kiểm tra lại</Button>{preview.preview?.revisionStatus === "NeedsFix" && <Button asChild size="sm" variant="quiet"><Link href={ifcTabHref(buildingId, revisionId)} data-testid="preview-ifc-link">Mở tab IFC</Link></Button>}</div>} />
      : preview.phase === "error"
        ? <Alert tone="danger" title="Không lấy được thông tin mô hình" action={<div className="se-banner-actions"><span>{preview.error}</span><Button type="button" size="sm" variant="secondary" onClick={preview.refresh}>Thử lại</Button></div>} />
        : reading.kind === "invalid"
          ? <Alert tone="danger" title="Mô hình 3D chưa đúng chuẩn của trình soạn">{reading.reason}</Alert>
          : null;

  const pinBanner = geometry && pin && (pin.artifactId !== geometry.artifactId || pin.sha256Hash !== geometry.sha256Hash)
    ? <Alert tone="warning" title="Mô hình 3D của bản IFC đã đổi sau khi bản nháp được gắn" action={<div className="se-banner-actions"><span>Tầng và neo có thể không còn khớp.</span><Button type="button" size="sm" variant="secondary" onClick={() => setPanelTab("geometry")}>Xem mô hình</Button></div>} />
    : null;

  const saveBanner = (status === "conflict" || status === "error") && state.saveError
    ? <Alert tone="danger" title={status === "conflict" ? "Bản nháp vừa được lưu ở nơi khác" : "Lưu không thành công"} action={<div className="se-banner-actions"><span>{state.saveError}</span>
      {status === "conflict"
        ? <Button type="button" size="sm" onClick={() => setConflictOpen(true)} data-testid="open-conflict">Đối chiếu với bản mới</Button>
        : <><Button type="button" size="sm" variant="secondary" onClick={() => void onSave()}>Thử lại</Button>{editor.report?.source === "save" && <Button type="button" size="sm" variant="quiet" onClick={() => setPanelTab("issues")}>Xem vấn đề</Button>}</>}</div>} />
    : null;

  const viewportTool = state.tool;
  const chooseView = (next: SceneView) => {
    if (next === "2d" && state.tool === "pan") dispatch({ type: "tool", tool: "select" });
    window.localStorage.setItem(VIEW_KEY, next);
    setView(next);
  };

  return <div className="se-root" data-mobile-tab={mobileTab} data-testid="scenario-editor" data-draft-mode="v1">
    <Breadcrumbs items={infrastructure
      ? [{ label: "Công trình", href: routes.workspaceBuildings }, { label: "Chi tiết", href: `${routes.workspaceBuildings}/${buildingId}` }, { label: "Hạ tầng PCCC", href: infrastructure.backHref }, { label: `Phiên bản ${meta.draftNumber}` }]
      : [{ label: "Công trình", href: routes.workspaceBuildings }, { label: "Chi tiết", href: `${routes.workspaceBuildings}/${buildingId}` }, { label: "Kịch bản", href: listHref }, { label: `Bản nháp #${meta.draftNumber}` }]} />
    <header className="se-header se-topbar">
      {infrastructure
        ? <Button asChild variant="secondary" size="sm"><Link href={infrastructure.backHref} aria-label="Về danh sách phiên bản hạ tầng"><ChevronLeft size={16} aria-hidden="true" />Hạ tầng PCCC</Link></Button>
        : <Button asChild variant="secondary" size="sm"><Link href={listHref} aria-label="Về danh sách kịch bản"><ChevronLeft size={16} aria-hidden="true" />Kịch bản</Link></Button>}
      <div className="se-title">
        <h1>{infrastructure ? "Hạ tầng PCCC" : readString(state.draft, "name") || scenario.data?.name || "Soạn kịch bản"}</h1>
        <p>{infrastructure ? `Phiên bản ${meta.draftNumber}` : `Bản nháp #${meta.draftNumber}`} <StatusBadge tone="info" data-testid="schema-badge">{view === "2d" ? "Soạn trên mặt bằng 2D" : "Soạn trên mô hình 3D"}</StatusBadge></p>
      </div>
      <V1Actions status={status} saveBlockedReason={saveBlockedReason} onSave={() => void onSave()} onValidate={() => void onValidate()} validating={editor.validating} versionsHref={versionsHref}
        exit={infrastructure ? { href: infrastructure.backHref, label: "Xong, về danh sách", title: "Lưu trước, rồi gửi thẩm định ở danh sách phiên bản" } : undefined}>
        {!infrastructure && user?.role === 1 && <EditorPreviewAction key={`${user.id}:${draftId}:${state.etag}`}
          accessToken={accessToken} buildingId={buildingId} scenarioId={scenarioId} draftId={draftId} draftNumber={meta.draftNumber} etag={state.etag} saved={status === "saved" && !dirty} />}
      </V1Actions>
      {!isMobile && <Button type="button" size="sm" variant="quiet" aria-controls="editor-properties"
        aria-expanded={!collapsed} aria-label={collapsed ? "Mở bảng thuộc tính" : "Thu gọn bảng thuộc tính"}
        title={collapsed ? "Mở bảng thuộc tính" : "Thu gọn bảng thuộc tính"} onClick={() => setCollapsed(value => !value)}>
        {collapsed ? <PanelRightOpen size={18} aria-hidden="true" /> : <PanelRightClose size={18} aria-hidden="true" />}
      </Button>}
    </header>

    {(previewBanner || saveBanner || pinBanner) && <div className="se-banners">{saveBanner}{pinBanner}{previewBanner}</div>}

    <nav className="se-mobile-tabs" aria-label="Phần của trình soạn thảo">
      {([["model", "Mô hình"], ["objects", "Đối tượng"], ["props", "Thuộc tính"]] as const).map(([value, label]) => (
        <button key={value} type="button" aria-pressed={mobileTab === value} onClick={() => setMobileTab(value)}>{label}{value === "props" && issueCount > 0 ? ` (${issueCount})` : ""}</button>
      ))}
    </nav>

    <div className="se-body" data-properties-hidden={!isMobile && collapsed}>
      {isMobile && <aside className="se-panel se-left" aria-label="Đối tượng">{placedList}</aside>}
      <section className="se-center" aria-label={view === "2d" ? "Mặt bằng 2D" : "Khung nhìn 3D"}>
        <div className="se-stage">
        <EditorViewport ref={viewportRef} badges={badges} markers={sceneMarkers} selection={state.selection} tool={viewportTool} placeKind={state.placeKind} gizmoEnabled={gizmoEnabled}
          model={model} floors={sceneFloors} activeFloor={activeFloor} showModel={modelVisible} seeThrough={seeThrough} cameraLocked={viewLocked} layerVisibility={layerVisibility}
          onSelect={(ref) => selectObject(ref && ref.kind === "object" ? ref.index : null)} onPlace={(kind, point, normal) => placeAt(kind as ObjectKind, point, normal)}
          onTransform={onTransform} onModelPick={setPick} onModelStatus={setModelStatus} onUrlExpired={preview.refresh} view={view} />
        <div className="se-float-top">
        <V1ToolFloat view={view} onView={chooseView} tool={state.tool} onTool={(tool) => dispatch({ type: "tool", tool })} gizmoEnabled={gizmoEnabled}/>
        <FloorPicker floors={geometry?.floors ?? []} floorNames={floorNames} activeFloor={activeFloor} onFloor={setFloorChoice} oneFloor={view === "2d"}
          emptyNote={reading.kind === "reprocess" ? "Cần xử lý lại IFC để có dữ liệu tầng" : reading.kind === "invalid" ? reading.reason : null} />
        </div>
        <V1PlaceFloat tool={state.tool} placeKind={state.placeKind} onPlace={onPlaceKind} kindStatus={kindStatus} placeDisabledReason={placeDisabledReason} kinds={kinds} />
        <ViewportPill canUndo={state.history.past.length > 0} canRedo={state.history.future.length > 0} undoLabel={lastPast?.label} redoLabel={nextFuture?.label}
          onUndo={() => dispatch({ type: "undo" })} onRedo={() => dispatch({ type: "redo" })} />
        <ViewportRail canFit={modelStatus.phase === "loaded"} hasModel={modelStatus.phase === "loaded"} locked={viewLocked} modelVisible={modelVisible}
          onZoomIn={() => viewportRef.current?.zoomBy(0.8)} onZoomOut={() => viewportRef.current?.zoomBy(1.25)} onFit={() => viewportRef.current?.resetCamera()}
          onToggleLock={() => {
            if (state.tool === "pan") dispatch({ type: "tool", tool: "select" });
            setViewLocked((value) => !value);
          }} onToggleModel={() => setModelVisible((value) => !value)}>
          <LayerPicker layers={modelLayers} visibility={layerVisibility} onLayer={(key, visible) => setLayerVisibility((current) => ({ ...current, [key]: visible }))} modelVisible={modelVisible} kinds={kinds} />
        </ViewportRail>
        {selectedIndex !== null && selectedObject && <SelectionBar locked={viewLocked}
          onCopy={() => actions.duplicateObject(selectedIndex)} onFocus={() => viewportRef.current?.focusSelection()} onDelete={() => actions.removeObject(selectedIndex)} />}
        </div>
        <div className="se-viewport-foot">
          {modelInfo && <ViewportDisplay tool={viewportTool} view={view} visible={modelVisible} seeThrough={seeThrough}
            locked={viewLocked} onPan={() => dispatch({ type: "tool", tool: state.tool === "pan" ? "select" : "pan" })}
            onToggle={() => { setSeeThrough(!modelVisible || !seeThrough); setModelVisible(true); }} />}
          {geometry && activeFloor === null && <span role="status">Chọn một tầng để đặt đối tượng.</span>}
          {pick && <span className="se-pick" data-node={pick.name}>Bộ phận vừa bấm: {pickLabel(geometry, pick.name)}</span>}
        </div>
      </section>
      <aside className="se-panel se-right" id="editor-properties" aria-label="Thuộc tính">
        <Tabs value={panelTab} onValueChange={(value) => setPanelTab(value as PanelTab)}>
          <TabsList aria-label="Nhóm thuộc tính">
            <TabsTrigger value="object">Đối tượng</TabsTrigger>
            {!infrastructure && <TabsTrigger value="scenario">Kịch bản</TabsTrigger>}
            {!infrastructure && <TabsTrigger value="library" data-testid="tab-library">Thư viện</TabsTrigger>}
            <TabsTrigger value="issues" data-testid="tab-issues">Kiểm tra{issueCount > 0 ? ` (${issueCount})` : ""}</TabsTrigger>
            <TabsTrigger value="geometry" data-testid="tab-geometry">Mô hình</TabsTrigger>
            <TabsTrigger value="kinds" data-testid="tab-kinds">Khả dụng</TabsTrigger>
          </TabsList>
          <div className="se-panel-scroll">
            <TabsContent value="object">
              {!isMobile && placedList}
              <V1ObjectForm onShow={modelStatus.phase === "loaded" ? showSelected : undefined} object={selectedObject} objects={objects} issues={issues} actions={formActions} geometry={geometry} floorNames={floorNames} catalog={catalogView} runtimeVersion={runtimeVersion} pick={pick} onOpenScenario={() => setPanelTab("scenario")} scope={scope} onMount={mountObject} wallGap={wallGap} /></TabsContent>
            <TabsContent value="scenario"><V1ScenarioForm draft={state.draft} issues={issues} actions={actions} catalog={catalogView} rubricCatalog={rubricState} situation={scope === "scenario-on-infrastructure"} /></TabsContent>
            <TabsContent value="library"><V1LibraryPanel accessToken={accessToken} ui={libraryUi} onUi={setLibraryUi} draft={state.draft} scenarioName={scenario.data?.name} situation={scope === "scenario-on-infrastructure"} selectedObject={selectedObject} runtimeVersion={runtimeVersion} runtimes={runtimes} rubric={rubricView} applied={applied} canUndoLast={(label) => lastPast?.label === label} onUndo={() => dispatch({ type: "undo" })} onApply={onApplySample} /></TabsContent>
            <TabsContent value="issues"><V1IssuesPanel objects={objects} floors={geometry?.floors ?? []} floorNames={floorNames} issues={issues} shapeProblems={editor.shapeProblems} report={editor.report} reportStale={editor.reportStale} validating={editor.validating} validateError={editor.validateError} dirty={dirty} onValidate={() => void onValidate()} onJump={onJump} /></TabsContent>
            <TabsContent value="geometry"><V1GeometryPanel floorNames={floorNames} reading={reading} preview={preview} pin={pin} buildingId={buildingId} revisionId={revisionId} onRepin={actions.pinGeometry} modelSummary={modelSummary} /></TabsContent>
            <TabsContent value="kinds"><KindAvailability statuses={kindStatus} onRetryCatalog={catalogQuery.reload} /></TabsContent>
          </div>
        </Tabs>
      </aside>
    </div>

    {selectedObject && placementIndex === selectedIndex && <PlacementCapabilityDialog object={selectedObject}
      catalog={catalogView} runtimeVersion={runtimeVersion} scope={scope} actions={actions}
      onChosen={id => mountObject(selectedObject.index, id)} onClose={() => setPlacementIndex(null)} />}

    <ConflictDialog key={editor.conflict?.theirs?.etag ?? "none"} open={conflictOpen} conflict={editor.conflict}
      onLoad={() => void editor.loadConflict()}
      onApply={(choices) => { editor.applyMerge(choices); setConflictOpen(false); toast.notify({ tone: "info", title: "Đã đối chiếu", description: "Kết quả chưa được lưu. Kiểm tra rồi bấm Lưu." }); }}
      onClose={() => { setConflictOpen(false); editor.closeConflict(); }} />

    {importOpen && <V1EquipmentImport accessToken={accessToken} buildingId={buildingId} revisionId={revisionId} draft={state.draft} runtime={findRuntime(runtimes ?? [], runtimeVersion)}
      runtimeVersion={runtimeVersion} geometry={geometry} floorNames={floorNames} onApply={edit} onClose={() => setImportOpen(false)} />}

    {aiRequestId && !aiDismissed && !infrastructure && <AiProposalApply key={aiRequestId} accessToken={accessToken} requestId={aiRequestId} draft={state.draft} floorIds={aiFloorIds} floorNames={floorNames} scope={scope} onApply={edit} onClose={closeAiProposal} />}

    <Modal open={guard.pending} onOpenChange={(open) => { if (!open) guard.stay(); }} title="Rời khỏi trình soạn thảo?"
      description="Bạn có thay đổi chưa lưu. Nếu rời đi bây giờ, các thay đổi này sẽ mất."
      footer={<><Button type="button" variant="primary" onClick={guard.stay} data-testid="leave-stay">Ở lại và tiếp tục sửa</Button><Button type="button" variant="danger" onClick={guard.proceed} data-testid="leave-confirm">Rời đi, bỏ thay đổi</Button></>}>
      <p className="ops-field-hint">Bấm “Lưu” (hoặc Ctrl/Cmd+S) trước khi rời trang để giữ lại thay đổi.</p>
    </Modal>
  </div>;
}

/** What the author clicked on the model, as a kind of building part ("Cửa", "Tường") rather than the node or IFC id. */
function pickLabel(geometry: GeometryInfo | null, node: string): string {
  const entry = geometry?.semantic.find((item) => item.nodeId === node);
  return entry ? ifcTypeLabel(entry.semanticType).toLowerCase() : "một phần của mô hình";
}
