import { apiClient } from "@/api/client";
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
    throw new Error("Mặt bằng không khớp với phiên bản đã lưu.");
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
export class PreviewError extends Error { }

export async function loadGame(v: ScenarioVersionDetail, token: string, cached: Verified | undefined, abort: AbortSignal): Promise<Verified> {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(60000)]);
  const ticket = () => apiClient.request<Ticket>(`/api/scenario-versions/${encodeURIComponent(v.id)}/web-preview`, { headers: { Authorization: "Bearer " + token }, signal });
  let t = await ticket();
  const key = identify(t, v);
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
