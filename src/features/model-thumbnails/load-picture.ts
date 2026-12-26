import { buildingsApi } from "@/features/buildings/api";
import type { EditorPreview } from "@/features/buildings/types";
import { parseGeometry } from "@/features/scenario-editor/v1/geometry";
import type { Group } from "three";
import { cachedPicture } from "./picture-cache";

/** What to draw: one storey of a processed revision, or the whole building when `floorId` is null. */
export type PicturePlace = { buildingId: string; revisionId: string; floorId: string | null };

/** Larger models are not downloaded just for a picture in a list. */
const MAX_MODEL_BYTES = 40 * 1024 * 1024;
const IDLE_MS = 4_000;

type Drawer = { artifactId: string; model: Group; draw: import("./render-picture").PictureRenderer };
let drawer: Drawer | null = null;
let queue: Promise<unknown> = Promise.resolve();
let idleTimer = 0;
const previews = new Map<string, Promise<EditorPreview>>();

/** Object URL of the picture, or null when the revision has no usable 3D model. Rows of one building share one model download. */
export async function loadModelPicture(accessToken: string, userId: string, place: PicturePlace): Promise<string | null> {
  const preview = await readPreview(accessToken, place);
  const geometry = parseGeometry(preview);
  if (geometry.kind !== "valid" || !preview.downloadUrl) return null;
  const { artifactId, floors, semantic } = geometry.info;
  const sorted = [...floors].sort((a, b) => a.elevationMeters - b.elevationMeters);
  const index = sorted.findIndex((floor) => floor.id === place.floorId);
  const floor = index < 0 ? null : { id: sorted[index].id, elevation: sorted[index].elevationMeters, next: sorted[index + 1]?.elevationMeters ?? null };
  return cachedPicture(`${userId}:${artifactId}:${floor?.id ?? "all"}`, () => enqueue(async () => {
    const current = await open(artifactId, preview.downloadUrl as string);
    return current.draw.draw(current.model, semantic, floor);
  }));
}

function readPreview(accessToken: string, { buildingId, revisionId }: PicturePlace) {
  const key = `${accessToken}\u0000${revisionId}`;
  let preview = previews.get(key);
  if (!preview) {
    preview = buildingsApi.getPreview(accessToken, buildingId, revisionId);
    previews.set(key, preview);
    // The signed address in it expires after about five minutes.
    const forget = () => previews.delete(key);
    preview.then(() => window.setTimeout(forget, 120_000), forget);
  }
  return preview;
}

/** One model and one drawing surface at a time: browsers allow few of them, and the editor needs its own. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(async () => {
    window.clearTimeout(idleTimer);
    try { return await job(); } finally { idleTimer = window.setTimeout(close, IDLE_MS); }
  });
  queue = result.catch(() => undefined);
  return result;
}

async function open(artifactId: string, url: string): Promise<Drawer> {
  if (drawer?.artifactId === artifactId) return drawer;
  close();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Không tải được mô hình (${response.status}).`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_MODEL_BYTES) {
    await response.body?.cancel();
    throw new Error("Mô hình quá lớn để vẽ ảnh thu nhỏ.");
  }
  const [{ GLTFLoader }, { PictureRenderer }, data] = await Promise.all([import("three/examples/jsm/loaders/GLTFLoader.js"), import("./render-picture"), response.arrayBuffer()]);
  const { scene } = await new GLTFLoader().parseAsync(data, "");
  drawer = { artifactId, model: scene, draw: new PictureRenderer() };
  return drawer;
}

function close() {
  const last = drawer;
  drawer = null;
  if (!last) return;
  void import("@/features/ifc-scan/dispose").then(({ disposeObject3D }) => disposeObject3D(last.model));
  last.draw.dispose();
}
