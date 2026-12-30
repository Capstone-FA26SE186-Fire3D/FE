import { apiClient } from "@/api/client";
import { ApiError } from "@/api/types/common";
import type { ScenarioVersionDetail } from "../version-types";
import type { Game, Snapshot } from "./grid";

export const MAX_BYTES = 96 * 1024 * 1024;
export type Ticket = {
  scenarioVersionId: string; scenarioHash: string; revisionId: string; sourceSha256: string;
  geometryArtifactId: string; geometrySha256: string; attemptId: string; mapArtifactId: string;
  mapSha256: string; sizeBytes: number; url: string;
};
export type Verified = { game: Game; key: string };
export function identify(t: Ticket, v: ScenarioVersionDetail) {
  const snapshot = v.stateSnapshot as Snapshot;
  if (!snapshot?.geometry || t.scenarioVersionId !== v.id || t.revisionId !== v.revisionId ||
    t.scenarioHash !== v.scenarioHash || t.geometryArtifactId !== snapshot.geometry.artifactId ||
    t.geometrySha256 !== snapshot.geometry.sha256Hash ||
    ![t.mapArtifactId, t.attemptId, t.geometryArtifactId].every(id => typeof id === "string" && id.trim()) ||
    ![t.mapSha256, t.geometrySha256, t.sourceSha256, t.scenarioHash].every(h => typeof h === "string" && /^[0-9a-f]{64}$/i.test(h)) ||
    !Number.isSafeInteger(t.sizeBytes) || t.sizeBytes <= 0 || t.sizeBytes > MAX_BYTES ||
    !Number.isFinite(v.timeLimitSeconds) || v.timeLimitSeconds <= 0)
    throw new PreviewError("Mặt bằng không khớp với phiên bản đã lưu. Hãy kiểm tra phiên bản và mô hình IFC.");
  return JSON.stringify([v.id, t.scenarioHash, t.revisionId, t.sourceSha256, t.geometryArtifactId, t.geometrySha256, t.attemptId, t.mapArtifactId, t.mapSha256, t.sizeBytes]);
}

export async function readBytes(response: Response, size: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Không có dữ liệu.");
  try {
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_BYTES || Number(response.headers.get("content-length")) > MAX_BYTES) throw new Error("Quá dung lượng.");
    const result = new Uint8Array(size);
    let used = 0;
    for (; ;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (used + value.length > size) throw new Error("Quá dung lượng.");
      result.set(value, used); used += value.length;
    }
    if (used !== size) throw new Error("Thiếu dữ liệu.");
    return result.buffer;
  } finally { await reader.cancel().catch(() => { }); }
}

function compute(bytes: ArrayBuffer, t: Ticket, snapshot: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<Game>((resolve, reject) => {
    const worker = new Worker(new URL("./map.worker.ts", import.meta.url), { type: "module" });
    const stop = () => { worker.terminate(); signal.removeEventListener("abort", abort); };
    const abort = () => { stop(); reject(new Error("Đã dừng xử lý.")); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }) => { stop(); if (data.game) resolve(data.game); else reject(new PreviewError(data.message)); };
    worker.onerror = abort;
    worker.onmessageerror = abort;
    try { worker.postMessage({ bytes, snapshot, revisionId: t.revisionId, sourceSha256: t.sourceSha256, hash: t.mapSha256 }, [bytes]); }
    catch { abort(); }
  });
}
export type FloorMapErrorCode = "FLOOR_MAP_NOT_AVAILABLE" | "FLOOR_MAP_INVALID" | "FLOOR_MAP_STORAGE_UNAVAILABLE";

export class PreviewError extends Error {
  readonly code?: FloorMapErrorCode;
  constructor(message: string, code?: FloorMapErrorCode) {
    super(message);
    this.code = code;
  }
}

/** What to tell the user about any failure of `loadGame`. */
export const asPreviewError = (error: unknown): PreviewError => (error instanceof PreviewError ? error : new PreviewError("Chưa tải được mặt bằng đã xác minh. Kiểm tra quyền truy cập và dữ liệu IFC của phiên bản này."));

// Only show known recovery steps, never raw server details or a signed URL.
function ticketError(error: unknown) {
  if (!(error instanceof ApiError)) return error;
  if (error.status === 401) return new PreviewError("Phiên đã hết hạn. Hãy đăng nhập lại để chơi thử.");
  if (error.status === 403) return new PreviewError("Tài khoản này không có quyền chơi thử 2D của tổ chức.");
  if (error.status === 404) return new PreviewError("Không tìm thấy phiên bản hoặc bạn không còn quyền truy cập.");
  switch (error.code) {
    case "SCENARIO_VERSION_NOT_SAVED":
      return new PreviewError("Hãy lưu phiên bản kịch bản trước khi chơi thử 2D.");
    case "FLOOR_MAP_NOT_AVAILABLE":
      if (error.fieldErrors.some(field => field.path === "floorMap")) {
        return new PreviewError("Lần xử lý IFC của công trình này chưa có mặt bằng 2D. Hãy nhờ quản trị viên kiểm tra và xử lý lại IFC với tính năng xuất 2D. Không cần dựng lại Android.", error.code);
      }
      if (error.fieldErrors.some(field => field.path === "geometry")) {
        return new PreviewError("Hãy kiểm tra kết quả xử lý hình học IFC. Nếu mô hình đã thay đổi, hãy lưu phiên bản kịch bản mới trên mô hình đó.", error.code);
      }
      return new PreviewError("Phiên bản này chưa có mặt bằng 2D khả dụng. Hãy kiểm tra dữ liệu IFC. Không cần dựng lại Android.", error.code);
    case "FLOOR_MAP_INVALID":
      return new PreviewError("Dữ liệu mặt bằng 2D không khớp với mô hình IFC hoặc chưa qua xác minh. Hãy báo quản trị viên kiểm tra.", error.code);
    case "FLOOR_MAP_STORAGE_UNAVAILABLE":
      return new PreviewError("Tạm thời không truy cập được kho mặt bằng 2D. Vui lòng thử lại sau.", error.code);
    default:
      return error;
  }
}

export async function loadGame(v: ScenarioVersionDetail, token: string, cached: Verified | undefined, abort: AbortSignal, activeKey?: string): Promise<Verified> {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(60000)]);
  const ticket = async () => {
    try {
      return await apiClient.request<Ticket>(`/api/scenario-versions/${encodeURIComponent(v.id)}/web-preview`, { headers: { Authorization: "Bearer " + token }, signal });
    } catch (error) {
      throw ticketError(error);
    }
  };
  let t = await ticket();
  const key = identify(t, v);
  // A periodic check may revoke access, but must never swap the board or replan mid-round.
  if (activeKey !== undefined && key !== activeKey)
    throw new PreviewError("Mặt bằng đã thay đổi. Hãy bắt đầu lượt mới để dùng mặt bằng mới.");
  if (cached?.key === key) return cached;
  performance.mark("preview-download");
  const download = () => {
    const url = new URL(t.url);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("URL không hợp lệ.");
    return fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
  };
  let response = await download();
  if ([401, 403].includes(response.status)) {
    t = await ticket();
    if (identify(t, v) !== key) throw new Error("Dữ liệu đã thay đổi.");
    response = await download();
  }
  if (!response.ok) throw new Error("Tải không thành công.");
  const bytes = await readBytes(response, t.sizeBytes);
  performance.mark("preview-verify");
  const game = await compute(bytes, t, v.stateSnapshot, signal);
  performance.mark("preview-grid-ready");
  return { key, game };
}
