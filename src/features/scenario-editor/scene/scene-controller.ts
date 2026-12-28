import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";

import { disposeObject3D } from "@/features/ifc-scan/dispose";

import { editorDebugEnabled } from "../editor-debug";
import { setDragMode, stepCamera } from "./camera-navigation";
import { interpretCoordinateTransform, type TransformInfo } from "./coordinate";
import type { AnchorRequest } from "../v1/equipment-anchor";
import { pickedPart, resolveAnchorPose } from "./anchor-placement";
import { equipmentSign, EquipmentModels, hasEquipmentModel } from "./equipment-models";
import { fitModelDistance, ModelOpacity } from "./model-view";
import { PALETTES, type ScenePalette } from "./palette";
import { PLAN_ZOOM, PlanView } from "./plan-view";
import { floorCeiling, parseLayers, type FloorInfo, type LayerInfo } from "./preview-model";
import { SelectionOutline } from "./selection-outline";

export type TransformPhase = "start" | "change" | "end";

/**
 * The controller is generic: it draws markers in WORLD (GLB) space and reports world-space results. Mapping between world
 * space and a draft's own coordinates (legacy scenario space, or `fet3d.editor/1` floor-local) belongs to the caller.
 */
export type Point3 = { x: number; y: number; z: number };
export type MarkerRef = { kind: string; index: number };
export type Quaternion4 = { x: number; y: number; z: number; w: number };

export type MarkerInput = MarkerRef & {
  /** Which glyph to draw: `spawn`, `fire`, `smoke`, `wind`, `other` (legacy) or one of the v1 kinds. */
  variant: string;
  /** Layer toggled from the layer list (`setLayerVisible`). */
  layer: string;
  position: Point3;
  /** Rotation about Y in degrees (legacy), used when `quaternion` is absent. */
  yawDegrees?: number;
  /** Full orientation in GLB axes (v1). */
  quaternion?: Quaternion4;
  dormant?: boolean;
  /** Real size of the thing the app will draw here (metres), drawn unscaled next to the glyph. */
  shape?: MarkerShape;
  /** Equipment: what it is, so its real model or sign is drawn instead of the plain symbol. */
  capabilityId?: string;
};

/**
 * True-size stand-in of an Equipment prefab, in the prefab's own axes: front is local -Z. A wall item has its back on the
 * placement plane (z = 0) with its middle `lift` above the point; a standing item stands on the point; a ceiling item hangs
 * under it.
 */
export type MarkerShape = { mount: "wall" | "ceiling" | "stand"; width: number; height: number; depth: number; lift: number; front: boolean };

/** A wall found near a point: where it is, which way it faces (out of the wall, horizontal) and how far away. */
export type WallHit = { point: Point3; normal: Point3; distance: number };

export type SceneTool = "select" | "move" | "rotate" | "place" | "pan";

/** "2d" looks straight down at one storey, "3d" is the free view. Both show and change the same objects. */
export type SceneView = "2d" | "3d";

/** `turned`: the move also set the facing (a wall item dragged onto a wall), so the caller stores the quaternion too. */
export type TransformResult = { position: Point3; yawDegrees: number; quaternion: Quaternion4; turned?: boolean };

export type SceneCallbacks = {
  onSelect: (selection: MarkerRef | null) => void;
  /** `kind` is `SceneInputs.placeKind`; `point` is the world point under the pointer, `normal` the surface it lies on (facing the viewer). */
  onPlace: (kind: string, point: Point3, normal?: Point3) => void;
  onTransform: (ref: MarkerRef, next: TransformResult | null, phase: TransformPhase) => void;
  onModelPick: (pick: { name: string; point: Point3 } | null) => void;
  onContextLost: () => void;
  onContextRestored: () => void;
  /** After every rendered frame (camera moved, selection moved…). Used to keep DOM overlays attached to the selected marker. */
  onFrame?: () => void;
};

export type SceneInputs = { markers: MarkerInput[]; selection: MarkerRef | null; tool: SceneTool; placeKind: string; allowGrab: boolean };

export type ModelInfo = {
  meshes: number;
  triangles: number;
  size: [number, number, number];
  minY: number;
  maxY: number;
  transform: TransformInfo;
  layers: LayerInfo[];
  floorsOutsideModel: boolean;
};

export class ModelLoadError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ModelLoadError";
  }
}

export type DebugStats = { renders: number; geometries: number; textures: number; programs: number; lost: boolean; markers: number };

const DEG = Math.PI / 180;
const markerKey = (ref: MarkerRef) => `${ref.kind}:${ref.index}`;
const shapeKey = (shape: MarkerShape | undefined) => (shape ? `${shape.mount}:${shape.width}:${shape.height}:${shape.depth}:${shape.lift}:${shape.front}` : "");
/** How close (metres) a wall item must come to a wall on the plan to settle on it. */
const WALL_SNAP = 0.4;
/** Camera layer of the selected device, drawn a second time on top. */
const SELECTED_LAYER = 1;
/** Height of the top of the body above the placement point. */
const shapeTop = (shape: MarkerShape) => (shape.mount === "wall" ? shape.lift + shape.height / 2 : shape.mount === "ceiling" ? 0 : shape.height);
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const NO_CLIP = 1e7;

export function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

/** All Three.js state of the editor viewport. No React in here: the React wrapper only forwards props and callbacks. */
export class EditorSceneController {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.05, 2000);
  private readonly plan = new PlanView();
  private flat = false;
  /** Where the 3D camera was when the 2D plan was opened. */
  private savedView: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;
  private readonly orbit: OrbitControls;
  private readonly transform: TransformControls;
  private readonly modelGroup = new THREE.Group();
  private readonly modelOpacity = new ModelOpacity();
  private seeThrough = false;
  private cameraLocked = false;
  private readonly markerGroup = new THREE.Group();
  private readonly helperGroup = new THREE.Group();
  private readonly hemi = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();
  private readonly clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), NO_CLIP);
  private readonly raycaster = new THREE.Raycaster();
  private readonly observer: ResizeObserver;
  private readonly geometries: Record<string, THREE.BufferGeometry> = {};
  private readonly materials: Record<string, THREE.MeshStandardMaterial | THREE.MeshBasicMaterial> = {};
  private readonly markers = new Map<string, THREE.Group>();
  private readonly equipment = new EquipmentModels(() => this.requestRender());
  private readonly outline = new SelectionOutline();
  private palette: ScenePalette = PALETTES.dark;
  private inputs: SceneInputs = { markers: [], selection: null, tool: "select", placeKind: "", allowGrab: false };
  private readonly markerLayers = new Map<string, boolean>();
  private floors: FloorInfo[] = [];
  private activeFloor: string | null = null;
  private floorOffsetY = 0;
  private bounds = new THREE.Box3(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 4, 10));
  private modelLoaded = false;
  private grid: THREE.GridHelper | null = null;
  private frame = 0;
  private renders = 0;
  private lost = false;
  private disposed = false;
  private dragging = false;
  private pointerStart: { x: number; y: number; id: number } | null = null;
  private layerNodes = new Map<string, THREE.Object3D[]>();
  private partNames = new Set<string>();
  private readonly listeners: Array<() => void> = [];

  constructor(private readonly host: HTMLElement, private readonly callbacks: SceneCallbacks, theme: "light" | "dark") {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.localClippingEnabled = true;
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Khung nhìn 3D của kịch bản");
    host.append(canvas);

    [this.hemi, this.sun].forEach((light) => light.layers.enable(SELECTED_LAYER));
    this.scene.add(this.hemi, this.sun, this.modelGroup, this.markerGroup, this.helperGroup);
    this.sun.position.set(16, 24, 14);
    this.modelGroup.matrixAutoUpdate = false;
    this.camera.position.set(14, 11, 14);

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = false; // damping would need a render loop; the viewport renders only on change
    this.orbit.screenSpacePanning = true;
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.minZoom = PLAN_ZOOM.min; // zoom is used by the 2D plan only
    this.orbit.maxZoom = PLAN_ZOOM.max;
    this.orbit.listenToKeyEvents(canvas);
    canvas.addEventListener("keydown", this.onCameraKey);
    this.orbit.addEventListener("change", this.onCameraChange);

    this.transform = new TransformControls(this.camera, canvas);
    this.transform.setSize(0.9);
    this.transform.addEventListener("change", this.requestRender);
    this.transform.addEventListener("dragging-changed", this.onDraggingChanged as never);
    this.transform.addEventListener("objectChange", this.onObjectChange);
    this.scene.add(this.transform.getHelper());

    // Capture phase: a grab has to switch the orbit off before OrbitControls sees the same pointerdown.
    canvas.addEventListener("pointerdown", this.onGrabDown, true);
    canvas.addEventListener("pointermove", this.onGrabMove);
    canvas.addEventListener("pointerup", this.onGrabUp);
    canvas.addEventListener("pointercancel", this.onGrabUp);
    window.addEventListener("pointerup", this.onGrabUp);
    window.addEventListener("pointercancel", this.onGrabUp);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("webglcontextlost", this.onContextLost as EventListener);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    document.addEventListener("visibilitychange", this.onVisibility);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.setTheme(theme);
    this.rebuildGrid();
    this.resize();
    this.exposeDebug();
  }

  // ───────── lifecycle ─────────

  private readonly onVisibility = () => { if (!document.hidden) this.requestRender(); };

  private readonly onContextLost = (event: Event) => {
    event.preventDefault();
    this.lost = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.callbacks.onContextLost();
  };

  private readonly onContextRestored = () => {
    this.lost = false;
    this.callbacks.onContextRestored();
    this.requestRender();
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.onGrabDown, true);
    canvas.removeEventListener("pointermove", this.onGrabMove);
    canvas.removeEventListener("pointerup", this.onGrabUp);
    canvas.removeEventListener("pointercancel", this.onGrabUp);
    window.removeEventListener("pointerup", this.onGrabUp);
    window.removeEventListener("pointercancel", this.onGrabUp);
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("webglcontextlost", this.onContextLost as EventListener);
    canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.orbit.removeEventListener("change", this.onCameraChange);
    this.orbit.stopListenToKeyEvents();
    canvas.removeEventListener("keydown", this.onCameraKey);
    this.orbit.dispose();
    this.transform.detach();
    this.transform.dispose();
    this.disposeModel();
    this.markerGroup.clear();
    this.helperGroup.clear();
    this.grid?.dispose();
    this.equipment.dispose();
    this.plan.dispose();
    this.outline.dispose();
    Object.values(this.geometries).forEach((geometry) => geometry.dispose());
    Object.values(this.materials).forEach((material) => material.dispose());
    const memory = this.renderer.info.memory;
    const afterDispose = { geometries: memory.geometries, textures: memory.textures };
    this.renderer.dispose();
    // Release the GPU context now instead of waiting for GC (browsers cap live contexts). Skipped when already lost:
    // WEBGL_lose_context is unavailable on a lost context and three.js would warn.
    if (!this.lost) this.renderer.forceContextLoss();
    canvas.remove();
    this.listeners.forEach((off) => off());
    const log = (window as unknown as { __fire3dEditorLog?: unknown[] }).__fire3dEditorLog;
    if (log) log.push({ event: "dispose", ...afterDispose });
    const hook = window as unknown as { __fire3dEditorScene?: unknown };
    if (this.debug) delete hook.__fire3dEditorScene;
  }

  private disposeModel() {
    this.modelOpacity.clear();
    this.modelGroup.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      }
    });
    disposeObject3D(this.modelGroup);
    this.layerNodes.clear();
    this.partNames.clear();
  }

  // ───────── rendering (on demand) ─────────

  readonly requestRender = () => {
    if (this.disposed || this.lost || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderNow();
    });
  };

  private renderNow() {
    if (this.disposed || this.lost || document.hidden) return;
    const { clientWidth, clientHeight } = this.host;
    if (!clientWidth || !clientHeight) return;
    this.renders += 1;
    if (this.flat) this.plan.render(this.renderer, this.scene, this.modelGroup, this.helperGroup, [this.markerGroup, this.transform.getHelper()]);
    else {
      this.renderer.render(this.scene, this.camera);
      this.renderSelectedModel();
    }
    this.callbacks.onFrame?.();
  }

  /** Draws the selected device once more over the picture: a wall between it and the camera must not hide what is being placed. */
  private renderSelectedModel() {
    const selected = this.inputs.selection ? this.markers.get(markerKey(this.inputs.selection)) : undefined;
    if (!selected?.visible || !selected.userData.model) return;
    const { background } = this.scene;
    this.scene.background = null; // a background would be painted over the first picture
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.camera.layers.set(SELECTED_LAYER);
    this.renderer.render(this.scene, this.camera);
    this.camera.layers.set(0);
    this.renderer.autoClear = true;
    this.scene.background = background;
  }

  private resize() {
    if (this.disposed) return;
    const { clientWidth, clientHeight } = this.host;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.outline.setViewport(clientWidth, clientHeight);
    this.plan.resize(clientWidth, clientHeight);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  setTheme(theme: "light" | "dark") {
    this.palette = PALETTES[theme];
    const p = this.palette;
    this.renderer.setClearColor(p.clear);
    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    this.sun.color.set(p.sun);
    this.sun.intensity = p.sunIntensity;
    this.outline.setColor(p.outline);
    this.plan.setPalette(p);
    this.rebuildMaterials();
    this.rebuildGrid();
    this.applyInputs();
    this.requestRender();
  }

  // ───────── model ─────────

  hasModel() { return this.modelLoaded; }

  /** Fetch with progress/abort (not GLTFLoader.load) so HTTP status — e.g. an expired signed URL (403) — is visible to the caller. */
  async loadModel(url: string, source: { coordinateTransform: unknown; floors: FloorInfo[]; semanticMapping: unknown; applyTransform?: boolean }, onProgress: (fraction: number | null) => void, signal: AbortSignal): Promise<ModelInfo> {
    let response: Response;
    try {
      response = await fetch(url, { signal, credentials: "omit" });
    } catch (cause) {
      if (signal.aborted) throw cause;
      throw new ModelLoadError("Không tải được mô hình 3D. Kiểm tra mạng rồi thử lại.");
    }
    if (!response.ok) throw new ModelLoadError("Kho lưu trữ chưa trả được tệp mô hình 3D. Hãy thử tải lại.", response.status);
    const total = Number(response.headers.get("content-length")) || 0;
    const reader = response.body?.getReader();
    let buffer: ArrayBuffer;
    if (reader) {
      const chunks: Uint8Array[] = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        onProgress(total ? Math.min(received / total, 1) : null);
      }
      const merged = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
      buffer = merged.buffer;
    } else {
      buffer = await response.arrayBuffer();
    }
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    let gltf;
    try {
      gltf = await new GLTFLoader().parseAsync(buffer, "");
    } catch {
      throw new ModelLoadError("Tệp mô hình 3D bị hỏng hoặc ở định dạng chưa hỗ trợ. Hãy xử lý lại tệp IFC hoặc liên hệ hỗ trợ.");
    }
    if (this.disposed || signal.aborted) {
      disposeObject3D(gltf.scene);
      throw new DOMException("Aborted", "AbortError");
    }
    this.disposeModel();
    const transform = interpretCoordinateTransform(source.coordinateTransform);
    // Legacy drafts assume `coordinateTransform` places the model in scenario space. In `fet3d.editor/1` the GLB IS the
    // scene space and `coordinateTransform` (IFC -> GLB) is never applied to the model or to objects.
    if (source.applyTransform !== false && transform.ok && !transform.isIdentity) this.modelGroup.matrix.fromArray(transform.values);
    else this.modelGroup.matrix.identity();
    this.modelGroup.add(gltf.scene);
    this.modelGroup.updateMatrixWorld(true);

    let meshes = 0;
    let triangles = 0;
    const named = new Map<string, THREE.Object3D[]>();
    gltf.scene.traverse((object) => {
      if (object.name) named.set(object.name, [...(named.get(object.name) ?? []), object]);
      if (!(object instanceof THREE.Mesh)) return;
      meshes += 1;
      const geometry = object.geometry as THREE.BufferGeometry;
      triangles += (geometry.index ? geometry.index.count : geometry.getAttribute("position")?.count ?? 0) / 3;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials as THREE.Material[]) {
        this.modelOpacity.register(material);
        material.clippingPlanes = [this.clipPlane];
        material.needsUpdate = true;
      }
    });
    this.bounds.setFromObject(this.modelGroup);
    if (this.bounds.isEmpty()) this.bounds.set(new THREE.Vector3(-10, 0, -10), new THREE.Vector3(10, 4, 10));
    const size = this.bounds.getSize(new THREE.Vector3());

    const layers = parseLayers(source.semanticMapping).filter((layer) => layer.nodeNames.some((name) => named.has(name)));
    this.layerNodes = new Map(layers.map((layer) => [layer.key, layer.nodeNames.flatMap((name) => named.get(name) ?? [])]));
    this.partNames = new Set(layers.flatMap(layer => layer.nodeNames));
    this.floors = source.floors;
    const elevations = source.floors.map((floor) => floor.elevation).filter((value): value is number => value !== null);
    const floorsOutsideModel = elevations.length > 0 && elevations.every((value) => value < this.bounds.min.y - 1 || value > this.bounds.max.y + 1);
    this.modelLoaded = true;
    this.rebuildGrid();
    if (this.seeThrough) this.modelOpacity.setSeeThrough(true);
    this.resetCamera(true);
    this.applyFloor();
    this.updateMarkerScale();
    this.requestRender();
    return {
      meshes, triangles: Math.round(triangles), size: [round3(size.x), round3(size.y), round3(size.z)], minY: round3(this.bounds.min.y), maxY: round3(this.bounds.max.y),
      transform, layers, floorsOutsideModel,
    };
  }

  // ───────── floors, layers, camera ─────────

  /** Floors known without a model (v1 has them from the floors API), so floor elevation works before the GLB is loaded. */
  setFloors(floors: FloorInfo[]) {
    this.floors = floors;
    this.applyFloor();
    this.requestRender();
  }

  setFloor(key: string | null) {
    this.activeFloor = key;
    this.applyFloor();
    this.requestRender();
  }

  private floorElevation(): number {
    const floor = this.activeFloor ? this.floors.find((item) => item.key === this.activeFloor) : undefined;
    return floor?.elevation ?? this.bounds.min.y;
  }

  private applyFloor() {
    const floor = this.activeFloor ? this.floors.find((item) => item.key === this.activeFloor) : undefined;
    const elevations = this.floors.map((item) => item.elevation).filter((value): value is number => value !== null);
    const usable = floor?.elevation != null && !(elevations.every((value) => value < this.bounds.min.y - 1 || value > this.bounds.max.y + 1));
    const ceiling = usable && this.activeFloor ? floorCeiling(this.floors, this.activeFloor) : null;
    this.clipPlane.constant = ceiling === null ? NO_CLIP : ceiling - 0.02;
    this.floorOffsetY = usable ? (floor?.elevation ?? this.bounds.min.y) : this.bounds.min.y;
    if (this.grid) this.grid.position.y = this.floorOffsetY + 0.01;
    this.plan.setFloor(this.floorOffsetY);
  }

  setLayerVisible(key: string, visible: boolean) {
    const nodes = this.layerNodes.get(key);
    if (nodes) nodes.forEach((node) => { node.visible = visible; });
    else {
      this.markerLayers.set(key, visible);
      this.applyInputs();
    }
    this.requestRender();
  }

  setModelVisible(visible: boolean) {
    this.modelGroup.visible = visible;
    this.requestRender();
  }

  setSeeThrough(enabled: boolean) {
    if (this.seeThrough === enabled) return;
    this.seeThrough = enabled;
    this.modelOpacity.setSeeThrough(enabled);
    this.requestRender();
  }

  /** The camera in use. */
  private get eye(): THREE.Camera { return this.flat ? this.plan.camera : this.camera; }

  setView(view: SceneView) {
    const flat = view === "2d";
    if (this.flat === flat) return;
    if (flat) this.savedView = { position: this.camera.position.clone(), target: this.orbit.target.clone() };
    this.flat = flat;
    this.orbit.object = this.eye;
    this.transform.camera = this.eye;
    this.orbit.enableRotate = !flat;
    this.orbit.zoomToCursor = flat;
    setDragMode(this.orbit, flat || this.inputs.tool === "pan");
    if (flat) this.fitPlan();
    else if (this.savedView) {
      this.orbit.target.copy(this.savedView.target);
      this.camera.position.copy(this.savedView.position);
      this.orbit.update();
      this.updateMarkerScale();
    } else this.resetCamera(true);
    this.applyInputs();
    this.requestRender();
  }

  private fitPlan() {
    const centre = this.bounds.getCenter(new THREE.Vector3()).setY(this.floorOffsetY);
    this.orbit.target.copy(centre);
    this.plan.lookDown(centre, this.bounds);
    this.plan.fit(this.bounds, this.host.clientWidth || 800, this.host.clientHeight || 600);
    this.orbit.update();
  }

  resetCamera(initial = false) {
    if (this.flat) {
      if (initial) this.savedView = null; // it framed another model; the next switch to 3D frames this one
      this.fitPlan();
      this.rebuildGrid();
      this.requestRender();
      return;
    }
    const center = this.bounds.getCenter(new THREE.Vector3());
    // Fit should recenter after a pan without undoing the user's chosen inspection angle.
    const axis = initial ? new THREE.Vector3(0.55, 0.85, 0.75).normalize() : this.camera.getWorldDirection(new THREE.Vector3()).negate();
    this.camera.position.copy(center).add(axis);
    this.camera.lookAt(center);
    const distance = fitModelDistance(this.camera, this.bounds);
    this.orbit.target.copy(center);
    this.camera.position.copy(center).addScaledVector(axis, distance);
    this.camera.near = Math.max(distance / 1000, 0.05);
    this.camera.far = Math.max(distance * 30, 200);
    this.camera.updateProjectionMatrix();
    this.orbit.update();
    this.rebuildGrid();
    this.requestRender();
  }

  /** Moves the camera towards (factor < 1) or away from (> 1) the orbit target. Client-only view control. */
  zoomBy(factor: number) {
    if (this.flat) {
      this.plan.setZoom(this.plan.camera.zoom / factor);
      this.requestRender();
      return;
    }
    const offset = this.camera.position.clone().sub(this.orbit.target);
    const distance = THREE.MathUtils.clamp(offset.length() * factor, 1.5, Math.max(this.camera.far * 0.5, 50));
    this.camera.position.copy(this.orbit.target).add(offset.setLength(distance));
    this.orbit.update();
    this.requestRender();
  }

  /** Locking freezes orbit/pan/zoom so the view cannot move by accident while editing objects. */
  setCameraLocked(locked: boolean) {
    this.cameraLocked = locked;
    this.orbit.enabled = !locked && !this.dragging && !this.grab;
  }

  /** Pixel position (inside the viewport) of the selected marker, or null when nothing is selected or it is off screen. */
  selectionScreen(): { x: number; y: number } | null {
    const marker = this.inputs.selection ? this.markers.get(markerKey(this.inputs.selection)) : undefined;
    if (!marker) return null;
    const point = marker.getWorldPosition(new THREE.Vector3()).project(this.eye);
    if (point.z > 1 || Math.abs(point.x) > 1.05 || Math.abs(point.y) > 1.05) return null;
    return { x: Math.round((point.x * 0.5 + 0.5) * this.host.clientWidth), y: Math.round((-point.y * 0.5 + 0.5) * this.host.clientHeight) };
  }

  /** Where the badge of each marker points: the pixel above the middle of its top. Off-screen and hidden markers are left out. */
  badgeAnchors(): Map<string, { x: number; y: number; turn: number | null }> {
    const anchors = new Map<string, { x: number; y: number; turn: number | null }>();
    for (const [key, marker] of this.markers) {
      if (!marker.visible) continue;
      const top = this.flat ? 0 : (marker.userData.top as number | null) ?? 1.1 * this.markerScale;
      const point = marker.position.clone().setY(marker.position.y + top).project(this.eye);
      if (point.z > 1 || Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
      anchors.set(key, { x: (point.x * 0.5 + 0.5) * this.host.clientWidth, y: (-point.y * 0.5 + 0.5) * this.host.clientHeight, turn: this.flat ? this.frontOnPlan(marker) : null });
    }
    return anchors;
  }

  /** Clockwise degrees from "up" on the plan to where the object faces; null when it has no front. */
  private frontOnPlan(marker: THREE.Group): number | null {
    const person = marker.userData.variant === "Spawn" || marker.userData.variant === "spawn";
    if (!person && !marker.userData.front) return null;
    const front = new THREE.Vector3(0, 0, person ? 1 : -1).applyQuaternion(marker.quaternion); // equipment looks along -Z, the player along +Z
    return Math.atan2(front.x, -front.z) / DEG;
  }

  focusSelection() {
    const marker = this.inputs.selection ? this.markers.get(markerKey(this.inputs.selection)) : undefined;
    if (!marker) return;
    if (this.flat) {
      const target = marker.position.clone().setY(this.floorOffsetY);
      this.orbit.target.copy(target);
      this.plan.lookDown(target, this.bounds);
      this.plan.setZoom(Math.max(this.plan.camera.zoom, 70));
      this.orbit.update();
      this.requestRender();
      return;
    }
    const offset = this.camera.position.clone().sub(this.orbit.target);
    // A real device is small: come close enough to recognize it.
    const model = marker.userData.model as THREE.Object3D | undefined;
    const box = model && new THREE.Box3().setFromObject(model);
    const distance = box ? THREE.MathUtils.clamp(box.getSize(new THREE.Vector3()).length() * 5, 2.5, 12) : THREE.MathUtils.clamp(offset.length(), 6, 14);
    this.orbit.target.copy(box ? box.getCenter(new THREE.Vector3()) : marker.position);
    this.camera.position.copy(this.orbit.target).add(offset.setLength(distance));
    this.orbit.update();
    this.requestRender();
  }

  /** World point under the view centre on the active floor: where "add at view centre" puts a new object. */
  viewCentre(): { x: number; y: number; z: number } {
    return { x: round3(this.orbit.target.x), y: round3(this.floorElevation()), z: round3(this.orbit.target.z) };
  }

  private rebuildGrid() {
    if (this.grid) {
      this.helperGroup.remove(this.grid);
      this.grid.dispose();
    }
    const extent = Math.max(this.bounds.getSize(new THREE.Vector3()).length() * 0.8, 20);
    const size = Math.ceil(extent / 10) * 10;
    this.grid = new THREE.GridHelper(size, Math.min(size, 100), this.palette.gridMajor, this.palette.gridMinor);
    const center = this.bounds.getCenter(new THREE.Vector3());
    this.grid.position.set(center.x, this.floorOffsetY + 0.01, center.z);
    this.helperGroup.add(this.grid);
  }

  // ───────── markers ─────────

  private rebuildMaterials() {
    const p = this.palette;
    const make = (key: string, color: number, opacity = 1, emissive = 0.35) => {
      const existing = this.materials[key] as THREE.MeshStandardMaterial | undefined;
      if (existing) {
        existing.color.set(color);
        existing.emissive.set(color);
        return;
      }
      // The transparent pass follows opaque meshes. Keep glyphs in that pass at renderOrder 10
      // even at full opacity so glass and see-through walls cannot wash out the markers.
      this.materials[key] = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: emissive, transparent: true, opacity, roughness: 0.6, metalness: 0.05, depthTest: false });
    };
    make("spawn", p.spawn);
    make("fire", p.fire, 1, 0.5);
    make("smoke", p.smoke, 0.7, 0.1);
    make("wind", p.wind);
    make("other", p.other);
    make("goal", p.goal);
    make("npc", p.npc);
    make("blocked", p.blocked, 0.9, 0.3);
    make("equipment", p.equipment);
    make("proxy", p.equipment, 0.38, 0.2);
    make("proxyFront", p.other, 0.95, 0.45);
    make("proxyBack", p.blocked, 0.6, 0.1);
    const ring = this.materials.ring as THREE.MeshBasicMaterial | undefined;
    if (ring) ring.color.set(p.selected);
    else this.materials.ring = new THREE.MeshBasicMaterial({ color: p.selected, side: THREE.DoubleSide, transparent: true, opacity: 0.95, depthTest: false });
    const plane = this.materials.floor as THREE.MeshBasicMaterial | undefined;
    if (plane) plane.color.set(p.floorPlane);
  }

  private geometry(key: string, create: () => THREE.BufferGeometry) {
    return (this.geometries[key] ??= create());
  }

  private buildMarker({ kind, variant, shape, capabilityId }: MarkerInput): THREE.Group {
    const marker = new THREE.Group();
    // The glyph grows with the camera distance so it stays visible from afar; the true-size shape next to it never scales.
    const group = new THREE.Group();
    group.name = "glyph";
    marker.add(group);
    const mesh = (geometryKey: string, create: () => THREE.BufferGeometry, material: string, setup?: (m: THREE.Mesh) => void, parent: THREE.Group = group) => {
      const m = new THREE.Mesh(this.geometry(geometryKey, create), this.materials[material]);
      m.renderOrder = 10;
      setup?.(m);
      parent.add(m);
      return m;
    };
    const figure = (material: string) => {
      mesh("spawn-body", () => new THREE.CylinderGeometry(0.16, 0.2, 0.75, 16), material, (m) => { m.position.y = 0.45; });
      mesh("spawn-head", () => new THREE.SphereGeometry(0.17, 16, 12), material, (m) => { m.position.y = 1.0; });
    };
    if (variant === "spawn" || variant === "Spawn") {
      figure("spawn");
      mesh("spawn-arrow", () => new THREE.ConeGeometry(0.14, 0.4, 16), "spawn", (m) => { m.rotation.x = Math.PI / 2; m.position.set(0, 0.06, 0.5); });
    } else if (variant === "Npc") {
      figure("npc");
      mesh("npc-hat", () => new THREE.ConeGeometry(0.12, 0.26, 12), "npc", (m) => { m.position.y = 1.28; });
    } else if (variant === "Goal") {
      mesh("goal-pole", () => new THREE.CylinderGeometry(0.04, 0.04, 1.5, 10), "goal", (m) => { m.position.y = 0.75; });
      mesh("goal-flag", () => new THREE.BoxGeometry(0.55, 0.34, 0.04), "goal", (m) => { m.position.set(0.3, 1.3, 0); });
      mesh("goal-base", () => new THREE.CylinderGeometry(0.3, 0.3, 0.05, 20), "goal", (m) => { m.position.y = 0.03; });
    } else if (variant === "BlockedElement") {
      mesh("blocked-slab", () => new THREE.BoxGeometry(0.9, 1.4, 0.12), "blocked", (m) => { m.position.y = 0.7; });
      mesh("blocked-bar-a", () => new THREE.BoxGeometry(1.15, 0.1, 0.16), "other", (m) => { m.position.y = 0.7; m.rotation.z = Math.PI / 4; });
      mesh("blocked-bar-b", () => new THREE.BoxGeometry(1.15, 0.1, 0.16), "other", (m) => { m.position.y = 0.7; m.rotation.z = -Math.PI / 4; });
    } else if (variant === "Equipment" && equipmentSign(capabilityId)) {
      const sign = new THREE.Sprite(this.equipment.sign(equipmentSign(capabilityId) as string));
      sign.scale.set(0.9, 0.45, 1);
      sign.position.y = 0.6;
      sign.renderOrder = 10;
      group.add(sign);
    } else if (variant === "Equipment") {
      mesh("equipment-box", () => new THREE.BoxGeometry(0.4, 0.55, 0.4), "equipment", (m) => { m.position.y = 0.32; });
      mesh("equipment-cap", () => new THREE.CylinderGeometry(0.08, 0.08, 0.12, 12), "other", (m) => { m.position.y = 0.66; });
    } else if (variant === "Hazard" || variant === "fire" || variant === "Fire") {
      mesh("fire-cone", () => new THREE.ConeGeometry(0.36, 1.0, 20), "fire", (m) => { m.position.y = 0.5; });
      mesh("fire-core", () => new THREE.ConeGeometry(0.18, 0.62, 16), "other", (m) => { m.position.y = 0.34; });
    } else if (variant === "smoke" || variant === "Smoke") {
      mesh("smoke-puff", () => new THREE.SphereGeometry(0.5, 20, 14), "smoke", (m) => { m.position.y = 0.62; });
      mesh("smoke-puff-2", () => new THREE.SphereGeometry(0.32, 16, 12), "smoke", (m) => { m.position.set(0.28, 0.95, 0.05); });
    } else if (variant === "wind" || variant === "Wind") {
      mesh("wind-shaft", () => new THREE.CylinderGeometry(0.06, 0.06, 0.9, 12), "wind", (m) => { m.rotation.x = Math.PI / 2; m.position.set(0, 0.5, -0.1); });
      mesh("wind-head", () => new THREE.ConeGeometry(0.18, 0.4, 16), "wind", (m) => { m.rotation.x = Math.PI / 2; m.position.set(0, 0.5, 0.55); });
    } else {
      mesh("other-gem", () => new THREE.OctahedronGeometry(0.38), "other", (m) => { m.position.y = 0.5; });
    }
    const ring = mesh("ring", () => new THREE.TorusGeometry(0.62, 0.04, 8, 48), "ring", (m) => { m.rotation.x = Math.PI / 2; m.position.y = 0.04; });
    ring.name = "selection-ring";
    ring.visible = false;
    if (shape) this.buildShape(marker, shape, mesh);
    marker.userData = { kind, variant, capabilityId, shape: shapeKey(shape), mount: shape?.mount, front: shape?.front, glyph: group, top: shape ? shapeTop(shape) : null };
    if (shape && hasEquipmentModel(capabilityId)) void this.showModel(marker, shape, capabilityId);
    return marker;
  }

  /** Swaps the plain symbol for the real model once it is loaded. The hidden symbol and body stay as the area to press. */
  private async showModel(marker: THREE.Group, shape: MarkerShape, capabilityId: string) {
    const model = await this.equipment.copy(capabilityId);
    if (!model || this.disposed || marker.parent !== this.markerGroup) return;
    marker.traverse((object) => { if (object instanceof THREE.Mesh && object.name !== "selection-ring") object.visible = false; });
    model.position.y = shape.mount === "wall" ? shape.lift : 0;
    marker.add(model);
    marker.userData.model = model;
    this.applyInputs();
    this.requestRender();
  }

  /** The body at real size, a bright front plate with an arrow where the prefab has a front, and the plate that goes on the wall. */
  private buildShape(marker: THREE.Group, shape: MarkerShape, mesh: (geometryKey: string, create: () => THREE.BufferGeometry, material: string, setup?: (m: THREE.Mesh) => void, parent?: THREE.Group) => THREE.Mesh) {
    const { width: w, height: h, depth: d } = shape;
    const proxy = new THREE.Group();
    proxy.name = "true-size";
    marker.add(proxy);
    const y = shape.mount === "wall" ? shape.lift : shape.mount === "ceiling" ? -h / 2 : h / 2;
    const z = shape.mount === "wall" ? -d / 2 : 0;
    const key = `${w}:${h}:${d}`;
    mesh(`proxy-body-${key}`, () => new THREE.BoxGeometry(w, h, d), "proxy", (m) => { m.position.set(0, y, z); }, proxy);
    if (shape.mount === "wall") mesh(`proxy-back-${key}`, () => new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.012), "proxyBack", (m) => { m.position.set(0, y, 0.006); }, proxy);
    if (shape.front) {
      const front = z - d / 2;
      mesh(`proxy-front-${key}`, () => new THREE.BoxGeometry(w, h, 0.012), "proxyFront", (m) => { m.position.set(0, y, front - 0.006); }, proxy);
      // A cone points along +Y; turned by -90° about X it points to -Z, the way the front looks.
      mesh("proxy-arrow", () => new THREE.ConeGeometry(0.07, 0.22, 16), "proxyFront", (m) => { m.rotation.x = -Math.PI / 2; m.position.set(0, y, front - 0.16); }, proxy).name = "front-arrow";
    }
  }

  setInputs(inputs: SceneInputs) {
    if (this.inputs.tool !== inputs.tool) {
      const pan = inputs.tool === "pan";
      setDragMode(this.orbit, this.flat || pan);
      this.pointerStart = null;
      if (pan) this.renderer.domElement.focus({ preventScroll: true });
    }
    this.inputs = inputs;
    this.applyInputs();
    this.requestRender();
  }

  private applyInputs() {
    const { markers, selection, tool } = this.inputs;
    const wanted = new Set<string>();
    for (const input of markers) {
      const key = markerKey(input);
      wanted.add(key);
      let marker = this.markers.get(key);
      if (marker && (marker.userData.variant !== input.variant || marker.userData.capabilityId !== input.capabilityId || marker.userData.shape !== shapeKey(input.shape))) {
        if (this.transform.object === marker) this.transform.detach();
        this.markerGroup.remove(marker);
        this.markers.delete(key);
        marker = undefined;
      }
      if (!marker) {
        marker = this.buildMarker(input);
        this.markers.set(key, marker);
        this.markerGroup.add(marker);
      }
      marker.userData.index = input.index;
      marker.userData.kind = input.kind;
      const isSelected = selection !== null && markerKey(selection) === key;
      if (!(this.dragging && isSelected)) {
        marker.position.set(input.position.x, input.position.y, input.position.z);
        if (input.quaternion) marker.quaternion.set(input.quaternion.x, input.quaternion.y, input.quaternion.z, input.quaternion.w);
        else marker.rotation.set(0, (input.yawDegrees ?? 0) * DEG, 0);
      }
      marker.visible = this.markerLayers.get(input.layer) !== false;
      (marker.userData.glyph as THREE.Group).visible = !this.flat; // the plan shows round symbols instead
      const ring = marker.getObjectByName("selection-ring");
      const model = marker.userData.model as THREE.Object3D | undefined;
      if (ring) ring.visible = isSelected && !model;
      if (model && isSelected) marker.userData.outline ??= this.outline.attach(model);
      (marker.userData.outline as THREE.Object3D[] | undefined)?.forEach((part) => { part.visible = isSelected; });
      model?.traverse((part) => { if (isSelected && part.renderOrder === 0) part.layers.enable(SELECTED_LAYER); else part.layers.disable(SELECTED_LAYER); });
      const arrow = marker.getObjectByName("front-arrow");
      if (arrow) arrow.visible = isSelected || !model;
      marker.userData.dormant = input.dormant ?? false;
      (marker.userData.glyph as THREE.Group).scale.setScalar(this.markerScale * (input.dormant ? 0.6 : 1));
    }
    for (const [key, marker] of [...this.markers]) {
      if (wanted.has(key)) continue;
      if (this.transform.object === marker) this.transform.detach();
      this.markerGroup.remove(marker);
      this.markers.delete(key);
    }
    // Gizmo follows the selected object only for the move/rotate tools.
    const target = selection && (tool === "move" || tool === "rotate") ? this.markers.get(markerKey(selection)) : undefined;
    if (target && target.visible) {
      if (this.transform.object !== target) this.transform.attach(target);
      this.transform.setMode(tool === "rotate" ? "rotate" : "translate");
      this.transform.showX = tool !== "rotate";
      this.transform.showZ = tool !== "rotate";
      this.transform.showY = !this.flat || tool === "rotate";
    } else if (this.transform.object) {
      this.transform.detach();
    }
  }

  private markerScale = 1;

  private readonly onCameraKey = (event: KeyboardEvent) => {
    if (this.flat || this.cameraLocked || this.dragging || this.grab || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (stepCamera(this.orbit, event.key)) event.preventDefault();
  };

  private readonly onCameraChange = () => {
    this.updateMarkerScale();
    this.requestRender();
  };

  private updateMarkerScale() {
    if (this.flat) return;
    const distance = this.camera.position.distanceTo(this.orbit.target);
    const next = Math.max(1, distance / 16);
    if (Math.abs(next - this.markerScale) < 0.02) return;
    this.markerScale = next;
    this.markers.forEach((marker) => (marker.userData.glyph as THREE.Group).scale.setScalar(this.markerScale * (marker.userData.dormant ? 0.6 : 1)));
  }

  // ───────── gizmo ─────────

  private readonly onDraggingChanged = (event: { value: boolean }) => {
    this.dragging = event.value;
    this.orbit.enabled = !this.cameraLocked && !event.value;
    const marker = this.transform.object as THREE.Group | undefined;
    if (!marker) return;
    this.callbacks.onTransform({ kind: marker.userData.kind as string, index: marker.userData.index as number }, null, event.value ? "start" : "end");
  };

  private readonly onObjectChange = () => {
    const marker = this.transform.object as THREE.Group | undefined;
    if (!marker) return;
    const q = marker.quaternion;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
    const degrees = ((yaw / DEG) % 360 + 360) % 360;
    this.callbacks.onTransform({ kind: marker.userData.kind as string, index: marker.userData.index as number }, {
      position: { x: round3(marker.position.x), y: round3(marker.position.y), z: round3(marker.position.z) },
      yawDegrees: round3(degrees),
      quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
    }, "change");
  };

  // ───────── grab and drag ─────────

  private grab: { marker: THREE.Group; ref: MarkerRef; pointerId: number; x: number; y: number; moved: boolean; offset: THREE.Vector3 } | null = null;

  /** On the plan every object is a round symbol of the same size: the closest one within a finger's reach is taken. */
  private markerOnPlan(clientX: number, clientY: number): THREE.Group | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    let best: THREE.Group | null = null;
    let reach = 20;
    for (const marker of this.markers.values()) {
      if (!marker.visible) continue;
      const point = marker.position.clone().project(this.eye);
      const distance = Math.hypot(rect.left + ((point.x + 1) / 2) * rect.width - clientX, rect.top + ((1 - point.y) / 2) * rect.height - clientY);
      if (distance < reach) { reach = distance; best = marker; }
    }
    return best;
  }

  /** The marker under the pointer, if any; the selection ring is not a handle. Leaves the ray on the pointer. */
  private markerAt(clientX: number, clientY: number): THREE.Group | null {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.eye);
    if (this.flat) return this.markerOnPlan(clientX, clientY);
    const hits = this.raycaster.intersectObjects([...this.markers.values()].filter((marker) => marker.visible), true);
    const first = hits.find((hit) => hit.object.name !== "selection-ring");
    let node: THREE.Object3D | null = first?.object ?? null;
    while (node && !node.userData.kind) node = node.parent;
    return (node as THREE.Group | null) ?? null;
  }

  /**
   * With the select tool an object can be taken and dragged: a wall item slides along the wall under the pointer and keeps
   * its front turned into the room, anything else slides at its own height. Markers of kind `locked` are not the author's
   * to move. Nothing happens until the pointer has travelled 5 px, so a click still only selects.
   */
  private readonly onGrabDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.dragging || !this.inputs.allowGrab || this.inputs.tool !== "select") return;
    const marker = this.markerAt(event.clientX, event.clientY);
    if (!marker || marker.userData.kind === "locked" || marker.userData.kind === "review") return;
    this.grab = { marker, ref: { kind: marker.userData.kind as string, index: marker.userData.index as number }, pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false, offset: marker.position.clone().sub(this.pointAtHeight(marker.position.y) ?? marker.position) };
    this.orbit.enabled = false;
  };

  private readonly onGrabMove = (event: PointerEvent) => {
    const grab = this.grab;
    if (!grab || event.pointerId !== grab.pointerId) return;
    if (!grab.moved) {
      if (Math.hypot(event.clientX - grab.x, event.clientY - grab.y) <= 5) return;
      grab.moved = true;
      this.dragging = true;
      this.renderer.domElement.setPointerCapture?.(event.pointerId);
      this.renderer.domElement.style.cursor = "grabbing";
      this.callbacks.onSelect(grab.ref);
      this.callbacks.onTransform(grab.ref, null, "start");
    }
    this.raycaster.setFromCamera(this.ndc(event.clientX, event.clientY), this.eye);
    const marker = grab.marker;
    let turned = false;
    if (marker.userData.mount === "wall" && !this.flat) {
      // A wall item follows what the pointer is on: a wall face (it sits on it, turned into the room) or the floor below
      // it (it is carried towards another wall). Anything else, such as the top edge of a wall, is ignored, so the item
      // is never pushed through a wall.
      const hit = this.modelHit();
      const normal = hit ? this.facingNormal(hit, this.raycaster.ray.direction) : null;
      const flat = normal ? Math.hypot(normal.x, normal.z) : 0;
      if (hit && normal && Math.abs(normal.y) < 0.35 && flat > 0.5) {
        marker.position.set(hit.point.x, marker.position.y, hit.point.z);
        // Front (local -Z) along the wall's normal, the same turn as "Áp vào tường gần nhất".
        marker.rotation.set(0, Math.atan2(-normal.x / flat, -normal.z / flat), 0);
        turned = true;
      } else if (hit && normal && normal.y > 0.7 && hit.point.y <= marker.position.y + 0.3) {
        marker.position.set(hit.point.x, marker.position.y, hit.point.z);
      } else {
        return;
      }
    } else {
      // The object keeps its distance to the pointer, so it does not jump when it is taken by its edge or its top.
      const point = this.pointAtHeight(marker.position.y)?.add(grab.offset);
      if (!point) return;
      marker.position.set(point.x, marker.position.y, point.z);
      if (marker.userData.mount === "wall" && this.wallProbeMs < 12) turned = this.snapToWall(marker);
    }
    this.reportGrab(grab, turned);
    this.requestRender();
  };

  /** Where the pointer ray crosses the level plane at a height. */
  private pointAtHeight(height: number): THREE.Vector3 | null {
    return this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
  }

  /** Duration of the last wall search. On a heavy model it is left out while dragging and done once on release. */
  private wallProbeMs = 0;

  /** On the plan a wall item follows the pointer freely and settles on a wall it is brought close to. */
  private snapToWall(marker: THREE.Group): boolean {
    const started = performance.now();
    const wall = this.nearestWall({ x: marker.position.x, y: this.floorOffsetY, z: marker.position.z }, WALL_SNAP);
    this.wallProbeMs = performance.now() - started;
    if (!wall) return false;
    marker.position.set(wall.point.x, marker.position.y, wall.point.z);
    marker.rotation.set(0, Math.atan2(-wall.normal.x, -wall.normal.z), 0);
    return true;
  }

  private reportGrab(grab: { marker: THREE.Group; ref: MarkerRef }, turned: boolean) {
    const { marker } = grab;
    const q = marker.quaternion;
    const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z));
    this.callbacks.onTransform(grab.ref, {
      position: { x: round3(marker.position.x), y: round3(marker.position.y), z: round3(marker.position.z) },
      yawDegrees: round3(((yaw / DEG) % 360 + 360) % 360),
      quaternion: { x: q.x, y: q.y, z: q.z, w: q.w },
      turned,
    }, "change");
  }

  private readonly onGrabUp = (event: PointerEvent) => {
    const grab = this.grab;
    if (!grab || event.pointerId !== grab.pointerId) return;
    this.grab = null;
    this.orbit.enabled = !this.cameraLocked;
    if (!grab.moved) return;
    if (this.flat && grab.marker.userData.mount === "wall" && this.wallProbeMs >= 12) {
      this.reportGrab(grab, this.snapToWall(grab.marker));
      this.requestRender();
    }
    this.dragging = false;
    this.renderer.domElement.style.cursor = "";
    this.renderer.domElement.releasePointerCapture?.(event.pointerId);
    this.callbacks.onTransform(grab.ref, null, "end");
  };

  // ───────── picking ─────────

  private readonly onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.dragging || this.inputs.tool === "pan") return;
    this.pointerStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || start.id !== event.pointerId || this.dragging) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
    this.pick(event.clientX, event.clientY);
  };

  private ndc(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  private modelHit(): THREE.Intersection | null {
    const hits = this.raycaster.intersectObject(this.modelGroup, true);
    for (const hit of hits) {
      let visible = true;
      for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) if (!node.visible) { visible = false; break; }
      if (visible && hit.point.y <= this.clipPlane.constant) return hit;
    }
    return null;
  }

  private pick(clientX: number, clientY: number) {
    this.raycaster.setFromCamera(this.ndc(clientX, clientY), this.eye);
    const { tool } = this.inputs;
    if (tool === "place") {
      const hit = this.flat ? null : this.modelHit(); // from above everything stands on the floor of the storey
      let point: THREE.Vector3 | null = hit ? hit.point.clone() : null;
      if (!point) {
        point = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.floorElevation()), new THREE.Vector3());
      }
      const normal = hit ? this.facingNormal(hit, this.raycaster.ray.direction) : null;
      if (point) this.callbacks.onPlace(this.inputs.placeKind, { x: round3(point.x), y: round3(point.y), z: round3(point.z) }, normal ?? undefined);
      return;
    }
    const onPlan = this.flat ? this.markerOnPlan(clientX, clientY) : null;
    if (onPlan) {
      this.callbacks.onSelect({ kind: onPlan.userData.kind as string, index: onPlan.userData.index as number });
      return;
    }
    const markerHits = this.flat ? [] : this.raycaster.intersectObjects([...this.markers.values()].filter((marker) => marker.visible), true);
    const first = markerHits.find((hit) => hit.object.name !== "selection-ring") ?? markerHits[0];
    if (first) {
      let node: THREE.Object3D | null = first.object;
      while (node && !node.userData.kind) node = node.parent;
      if (node) {
        this.callbacks.onSelect({ kind: node.userData.kind as string, index: node.userData.index as number });
        return;
      }
    }
    const hit = this.modelHit();
    this.callbacks.onSelect(null);
    this.callbacks.onModelPick(hit ? { name: this.nameOf(hit.object), point: { x: round3(hit.point.x), y: round3(hit.point.y), z: round3(hit.point.z) } } : null);
  }

  /** Normal of the face that was hit, in world axes and turned towards where the ray came from. */
  private facingNormal(hit: THREE.Intersection, direction: THREE.Vector3): Point3 | null {
    if (!hit.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    if (normal.dot(direction) > 0) normal.negate();
    return { x: round3(normal.x), y: round3(normal.y), z: round3(normal.z) };
  }

  /**
   * The closest wall around a world point: 16 level rays from `height` above it, each at most `reach` metres long. Only
   * near-vertical faces count, so furniture tops and floors are never taken for a wall. A ray starts a little behind the
   * point, so an object that already sits on a wall still finds that wall (distance 0). Faces that look towards the point
   * win; a model whose walls are single faces wound the other way is read from its back faces instead.
   */
  nearestWall(point: Point3, reach = 1.5, height = 1.0): WallHit | null {
    const origin = new THREE.Vector3(point.x, point.y + height, point.z);
    const back = 0.05;
    const probe = new THREE.Raycaster();
    probe.far = reach + back;
    let facing: WallHit | null = null;
    let turned: WallHit | null = null;
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      const direction = new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
      probe.set(origin.clone().addScaledVector(direction, -back), direction);
      for (const hit of probe.intersectObject(this.modelGroup, true)) {
        if (!hit.face) continue;
        let visible = true;
        for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) if (!node.visible) { visible = false; break; }
        if (!visible) continue;
        const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
        const flat = Math.hypot(normal.x, normal.z);
        if (Math.abs(normal.y) >= 0.35 || flat < 0.5) continue;
        const towards = normal.dot(direction) < 0;
        const sign = towards ? 1 : -1;
        const nx = (normal.x / flat) * sign;
        const nz = (normal.z / flat) * sign;
        // The ray rarely meets the wall head-on: take the foot of the perpendicular from the point, so the object slides
        // straight back onto the wall instead of sideways along it.
        const gap = (origin.x - hit.point.x) * nx + (origin.z - hit.point.z) * nz;
        if (gap < -0.02 || gap > reach) continue;
        const found: WallHit = { point: { x: round3(origin.x - nx * gap), y: round3(point.y), z: round3(origin.z - nz * gap) }, normal: { x: round3(nx), y: 0, z: round3(nz) }, distance: round3(Math.max(gap, 0)) };
        if (towards) { if (!facing || found.distance < facing.distance) facing = found; }
        else if (!turned || found.distance < turned.distance) turned = found;
        break;
      }
    }
    return facing ?? turned;
  }

  private nameOf(object: THREE.Object3D): string {
    return pickedPart(object, this.partNames);
  }

  anchorPose(request: AnchorRequest) {
    return resolveAnchorPose(this.modelGroup, request);
  }

  // ───────── debug / test hook ─────────

  private debug = false;

  private exposeDebug() {
    this.debug = editorDebugEnabled();
    if (!this.debug) return;
    // Must be fetched while the context is alive: getExtension returns null on a lost context.
    const loseExt = this.renderer.getContext().getExtension("WEBGL_lose_context");
    const w = window as unknown as Record<string, unknown>;
    w.__fire3dEditorLog = w.__fire3dEditorLog ?? [];
    w.__fire3dEditorScene = {
      stats: (): DebugStats => ({ renders: this.renders, geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures, programs: this.renderer.info.programs?.length ?? 0, lost: this.lost, markers: this.markers.size }),
      /** Client pixel of a marker's centre, for driving real pointer events in tests. */
      project: (kind: string, index: number) => {
        const marker = this.markers.get(`${kind}:${index}`);
        if (!marker) return null;
        const p = marker.position.clone().add(new THREE.Vector3(0, 0.5 * this.markerScale, 0)).project(this.eye);
        const rect = this.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
      },
      /** Client pixel of the top centre of a named model node (glTF node name), to drive real picking of model elements in tests. */
      projectNode: (name: string) => {
        let found: THREE.Object3D | undefined;
        this.modelGroup.traverse((object) => { if (!found && object.name === name) found = object; });
        if (!found) return null;
        const box = new THREE.Box3().setFromObject(found);
        const top = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y - 0.02, (box.min.z + box.max.z) / 2).project(this.eye);
        const rect = this.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + ((top.x + 1) / 2) * rect.width, y: rect.top + ((1 - top.y) / 2) * rect.height };
      },
      /** Runs the gizmo callbacks as one drag gesture (start, change, end) on the attached marker, in world space. TransformControls itself is not exercised. */
      simulateDrag: (kind: string, index: number, position: Point3, yawDegrees?: number) => {
        const marker = this.markers.get(`${kind}:${index}`);
        if (!marker || this.transform.object !== marker) return false;
        this.onDraggingChanged({ value: true });
        marker.position.set(position.x, position.y, position.z);
        if (yawDegrees !== undefined) marker.rotation.set(0, yawDegrees * DEG, 0);
        this.onObjectChange();
        this.onDraggingChanged({ value: false });
        return true;
      },
      loseContext: () => loseExt?.loseContext(),
      restoreContext: () => loseExt?.restoreContext(),
      markerPosition: (kind: string, index: number) => this.markers.get(`${kind}:${index}`)?.position.toArray() ?? null,
      /** Screen position of a world point, for tests that point at a place on the model. */
      projectPoint: (point: Point3) => {
        const p = new THREE.Vector3(point.x, point.y, point.z).project(this.eye);
        const rect = this.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
      },
      /** `mount:width:height:depth:lift:front` of the true-size shape drawn for a marker; "" when it has none. */
      markerShape: (kind: string, index: number) => (this.markers.get(`${kind}:${index}`)?.userData.shape as string | undefined) ?? null,
      /** True once the real model of an equipment marker is drawn. */
      markerModel: (kind: string, index: number) => Boolean(this.markers.get(`${kind}:${index}`)?.userData.model),
      clipConstant: () => this.clipPlane.constant,
      gizmoAttached: () => Boolean(this.transform.object),
    };
  }
}
