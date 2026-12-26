import { ApiError } from "@/api/types/common";
import { qaGuide } from "./qa-codes";
import { sha256OfFile } from "./sha256";

export const IFC_UPLOAD_MIME = "application/octet-stream";

export function validateIfcFile(file: File | null): string | null {
  if (!file || file.size === 0 || !file.name.toLowerCase().endsWith(".ifc")) {
    return "Hãy chọn một tệp IFC (.ifc) không rỗng.";
  }

  return null;
}

/** Whole-buffer digest. Kept for small inputs; large files go through `sha256OfFile` (chunked). */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class IfcPutError extends Error {
  /** HTTP status of the storage response, or 0 when the request never completed (offline, DNS, CORS, reset). */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "IfcPutError";
    this.status = status;
  }
}

/** PUT straight to the signed URL. No Authorization header: the signature in the URL is the credential. */
export async function putIfcObject(uploadUrl: string, file: File, fetchImpl: typeof fetch = fetch): Promise<void> {
  const response = await fetchImpl(uploadUrl, {
    body: file,
    headers: { "Content-Type": IFC_UPLOAD_MIME },
    method: "PUT",
  });

  if (!response.ok) {
    // Same error type as the XHR variant, so the upload flow classifies it (a plain Error only gets the generic text).
    throw new IfcPutError("Không thể tải IFC lên kho lưu trữ.", response.status);
  }
}

export type PutOptions = {
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
};

/** Same request as `putIfcObject` but over XHR, because `fetch` has no upload progress. */
export function putIfcObjectWithProgress(uploadUrl: string, file: File, { onProgress, signal }: PutOptions = {}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Đã hủy.", "AbortError"));
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const finish = () => signal?.removeEventListener("abort", onAbort);

    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", IFC_UPLOAD_MIME);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded, event.total);
    };
    xhr.onload = () => {
      finish();
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(file.size, file.size);
        resolve();
      } else {
        reject(new IfcPutError("Không thể tải IFC lên kho lưu trữ.", xhr.status));
      }
    };
    xhr.onerror = () => {
      finish();
      reject(new IfcPutError("Mất kết nối khi tải IFC lên kho lưu trữ.", 0));
    };
    xhr.ontimeout = () => {
      finish();
      reject(new IfcPutError("Kho lưu trữ không phản hồi kịp.", 0));
    };
    xhr.onabort = () => {
      finish();
      reject(new DOMException("Đã hủy.", "AbortError"));
    };
    xhr.send(file);
  });
}

export type IfcUploadStage = "hash" | "initiate" | "upload" | "complete";

/**
 * A failure of one upload stage, already classified for the UI:
 * `retryable` — the same action can be tried again as is (network, 5xx, Retry-After);
 * `renewUrl` — the signed URL is no longer valid: initiate again with the SAME Idempotency-Key for a fresh URL;
 * `restart` — the upload intent is gone/rejected: start over with a NEW key (and a new file selection if needed).
 */
export class IfcUploadError extends Error {
  readonly stage: IfcUploadStage;
  readonly code?: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly retryable: boolean;
  readonly renewUrl: boolean;
  readonly restart: boolean;
  /** 409 IFC_ORG_JOB_RUNNING: the processing run that holds the Organization's single slot. */
  readonly jobId?: string;

  constructor(stage: IfcUploadStage, message: string, flags: { code?: string; status?: number; retryAfterSeconds?: number; retryable?: boolean; renewUrl?: boolean; restart?: boolean; jobId?: string } = {}) {
    super(message);
    this.name = "IfcUploadError";
    this.stage = stage;
    this.code = flags.code;
    this.status = flags.status;
    this.retryAfterSeconds = flags.retryAfterSeconds;
    this.retryable = flags.retryable ?? false;
    this.renewUrl = flags.renewUrl ?? false;
    this.restart = flags.restart ?? false;
    this.jobId = flags.jobId;
  }
}

export function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

const TRANSIENT_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

function fieldDetail(error: ApiError) {
  const first = error.fieldErrors[0];
  return first?.message ?? error.message;
}

const MISSING_GROUP: Record<string, string> = { IfcBuildingStorey: "tầng", IfcSpace: "phòng (không gian)", IfcDoor: "cửa", "IfcWall/IfcSlab": "tường hoặc sàn" };

/** `errors.missing` of 422 IFC_PRECHECK_FAILED as plain words ("tầng, cửa"); a generic phrase when the list is absent. */
export function missingGroups(errors: unknown): string {
  const list = errors && typeof errors === "object" && !Array.isArray(errors) ? (errors as Record<string, unknown>).missing : undefined;
  const names = Array.isArray(list) ? list.flatMap((item) => (typeof item === "string" && MISSING_GROUP[item] ? [MISSING_GROUP[item]] : [])) : [];
  return names.length > 0 ? names.join(", ") : "phần bắt buộc của mô hình (tầng, phòng, cửa, tường hoặc sàn)";
}

const errorField = (errors: unknown, key: string): unknown => (errors && typeof errors === "object" && !Array.isArray(errors) ? (errors as Record<string, unknown>)[key] : undefined);
const firstText = (value: unknown): string | undefined => (typeof value === "string" ? value : Array.isArray(value) && typeof value[0] === "string" ? value[0] : undefined);

/** `errors.qaCodes` of 409 IFC_SOURCE_ALREADY_FAILED as the plain titles of the failed checks; empty when none is known. */
export function failedChecks(errors: unknown): string[] {
  const codes = errorField(errors, "qaCodes");
  return Array.isArray(codes) ? Array.from(new Set(codes.flatMap((code) => (typeof code === "string" ? [qaGuide(code)?.title.toLowerCase() ?? ""] : [])).filter(Boolean))) : [];
}

/** When the daily runs come back, as a clock time on the reader's machine ("07:00 ngày mai"); empty when the server gave no wait. */
export function limitResetText(retryAfterSeconds: number | undefined, now = new Date()): string {
  if (!retryAfterSeconds || retryAfterSeconds <= 0) return "";
  const at = new Date(now.getTime() + retryAfterSeconds * 1000);
  const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  return `${clock} ${at.toDateString() === now.toDateString() ? "hôm nay" : "ngày mai"}`;
}

const DAILY_LIMIT_TEXT = (retryAfterSeconds: number | undefined) => {
  const reset = limitResetText(retryAfterSeconds);
  return `Tổ chức đã dùng hết số lượt xử lý mô hình của hôm nay. ${reset ? `Lượt mới có lại lúc ${reset}.` : "Lượt mới có lại vào ngày mai."} Tệp đã được lưu, không cần tải lại; khi có lượt, hãy gửi xử lý bản IFC này. Cần thêm lượt sớm hơn, hãy liên hệ FET3D.`;
};

/**
 * A failure of `POST /api/revisions/{id}/process`, the last step: the file is already stored. The Organization's limits
 * (BE#219) get their own sentence and no automatic retry: only waiting helps. Anything else may be sent again.
 */
export function classifyProcessError(cause: unknown): IfcUploadError {
  const info = cause as { status?: number; code?: string; retryAfterSeconds?: number; message?: string; payload?: { errors?: unknown } } | undefined;
  const base = { code: info?.code, status: info?.status };
  if (info?.code === "IFC_PROCESS_DAILY_LIMIT") return new IfcUploadError("complete", DAILY_LIMIT_TEXT(info.retryAfterSeconds), base);
  if (info?.code === "IFC_ORG_JOB_RUNNING") {
    return new IfcUploadError("complete", "Tổ chức đang có một mô hình khác được xử lý, mỗi lúc chỉ xử lý một mô hình. Tệp này đã được lưu, không cần tải lại; khi lượt kia xong, hãy gửi xử lý bản IFC này.", { ...base, jobId: firstText(errorField(info.payload?.errors, "jobId")) });
  }
  if (info?.code === "IFC_PROCESSING_DISABLED") {
    return new IfcUploadError("complete", "FET3D đang tạm dừng xử lý mô hình mới cho tổ chức này. Tệp đã được lưu; hãy liên hệ hỗ trợ để được mở lại.", base);
  }
  // Retrying is safe: the process request keeps its Idempotency-Key, so an accepted run is replayed, not repeated.
  const transient = info?.status === undefined || TRANSIENT_STATUSES.has(info.status) || cause instanceof TypeError;
  const message = info?.status === 409 ? "IFC đã được lưu nhưng bản IFC này chưa nhận thêm yêu cầu xử lý lúc này (có thể đang được xử lý)."
    : info?.status === 400 && info.code === "IDEMPOTENCY_KEY_REQUIRED" ? "Yêu cầu xử lý chưa hợp lệ. Hãy thử lại."
    : cause instanceof TypeError ? "IFC đã được lưu nhưng mất kết nối khi gửi yêu cầu xử lý. Hãy thử lại."
    : "IFC đã được lưu nhưng chưa gửi được yêu cầu xử lý. Hãy thử lại.";
  return new IfcUploadError("complete", message, { ...base, retryAfterSeconds: info?.retryAfterSeconds, retryable: transient });
}

/** Maps whatever a stage threw (ApiError, storage failure, offline) to an `IfcUploadError`. */
export function classifyUploadError(stage: IfcUploadStage, cause: unknown): IfcUploadError {
  if (cause instanceof IfcUploadError) return cause;

  if (cause instanceof IfcPutError) {
    if (cause.status === 0) return new IfcUploadError(stage, cause.message, { retryable: true });
    if (cause.status === 400 || cause.status === 401 || cause.status === 403) {
      return new IfcUploadError(stage, "Liên kết tải lên đã hết hạn hoặc không còn hợp lệ. Hãy thử lại để nhận liên kết mới.", { status: cause.status, renewUrl: true, retryable: true });
    }
    return new IfcUploadError(stage, cause.message, { status: cause.status, retryable: TRANSIENT_STATUSES.has(cause.status) });
  }

  if (cause instanceof ApiError) {
    const base = { code: cause.code, status: cause.status, retryAfterSeconds: cause.retryAfterSeconds };
    if (cause.code === "IFC_UPLOAD_DISABLED") {
      return new IfcUploadError(stage, "Tính năng tải IFC đang tạm tắt trên hệ thống. Hãy thử lại sau ít phút hoặc liên hệ hỗ trợ.", { ...base, retryable: true });
    }
    if (cause.status === 410 || cause.code === "IFC_UPLOAD_EXPIRED") {
      return new IfcUploadError(stage, "Phiên tải lên đã hết hạn. Hãy bắt đầu lại để tạo phiên tải lên mới.", { ...base, restart: true });
    }
    if (cause.code === "IFC_UNSUPPORTED_SCHEMA") {
      // 422 at upload-complete: the bytes are STEP but declare a schema the server does not accept. The Draft revision is deleted, so only a new upload helps.
      const declared = cause.payload?.errors && !Array.isArray(cause.payload.errors) ? (cause.payload.errors as Record<string, unknown>).fileSchema : undefined;
      const schema = Array.isArray(declared) && typeof declared[0] === "string" ? ` (tệp ghi “${declared[0]}”)` : "";
      return new IfcUploadError(stage, `Tệp IFC dùng phiên bản hệ thống chưa nhận${schema}. Hãy xuất lại mô hình ở IFC2x3, IFC4 hoặc IFC4x3 rồi tải lên lại.`, { ...base, restart: true });
    }
    if (cause.code === "IFC_PRECHECK_FAILED") {
      // 422 at upload-complete (BE#219): the STEP text has no storeys, spaces, doors or walls/slabs. The Draft revision is deleted.
      return new IfcUploadError(stage, `Tệp IFC thiếu ${missingGroups(cause.payload?.errors)}. Hãy xuất lại mô hình kiến trúc đầy đủ rồi tải lên lại.`, { ...base, restart: true });
    }
    if (cause.code === "IFC_SOURCE_ALREADY_FAILED") {
      // 409 at initiate (BE#219): the same bytes already failed processing in this Organization; no revision is created.
      const failed = failedChecks(cause.payload?.errors);
      return new IfcUploadError(stage, failed.length > 0
        ? `Tệp này đã được xử lý trước đó và không đạt: ${failed.join("; ")}. Hãy sửa mô hình rồi tải tệp mới.`
        : "Tệp này đã được xử lý trước đó và không đạt. Hãy sửa mô hình theo các tiêu chí chưa đạt rồi tải tệp mới.", { ...base, restart: true });
    }
    if (cause.code === "IFC_ORG_JOB_RUNNING" || cause.code === "IFC_PROCESS_DAILY_LIMIT" || cause.code === "IFC_PROCESSING_DISABLED") {
      // Organization limits on processing (BE#219): asking again later is the only way forward, so do not auto-retry.
      return classifyProcessError(cause);
    }
    if (cause.code === "IFC_UPLOAD_INTENT_NOT_FOUND") {
      return new IfcUploadError(stage, "Lượt tải này đã bị hủy vì tệp không hợp lệ. Hãy chọn tệp khác rồi bắt đầu lại.", { ...base, restart: true });
    }
    if (cause.code === "IFC_UNSUPPORTED_FORMAT") {
      // 400 at initiate (name is not .ifc) or 422 at upload-complete (bytes do not start with ISO-10303-21;): not an IFC file.
      return new IfcUploadError(stage, "Tệp không phải IFC (ví dụ tệp .rvt đổi tên hoặc tệp nén). Hãy xuất IFC (IFC2X3, IFC4 hoặc IFC4X3) từ phần mềm thiết kế rồi tải lên lại.", { ...base, restart: true });
    }
    if (cause.code === "IDEMPOTENCY_KEY_CONFLICT" || cause.code === "IFC_UPLOAD_ALREADY_COMPLETED" || cause.code === "IFC_SOURCE_CHANGED") {
      return new IfcUploadError(stage, cause.message, { ...base, restart: true });
    }
    if (cause.status === 422 || cause.code === "IFC_SOURCE_MISMATCH") {
      return new IfcUploadError(stage, "Tệp trên kho lưu trữ không khớp với tệp đã chọn (khác kích thước hoặc nội dung). Hãy tải lên lại từ đầu.", { ...base, restart: true });
    }
    if (cause.status === 400 && cause.fieldErrors.length > 0) {
      return new IfcUploadError(stage, fieldDetail(cause), base);
    }
    return new IfcUploadError(stage, cause.message, { ...base, retryable: TRANSIENT_STATUSES.has(cause.status) });
  }

  if (cause instanceof TypeError) {
    return new IfcUploadError(stage, "Mất kết nối tới máy chủ. Kiểm tra mạng rồi thử lại.", { retryable: true });
  }
  return new IfcUploadError(stage, "Không thể hoàn tất bước này. Hãy thử lại.", { retryable: true });
}

export type InitiatedUpload = {
  revisionId: string;
  uploadUrl: string;
  objectKey: string;
};

type FinalizeUpload = {
  objectKey: string;
  fileSizeBytes: number;
  mimeType: string;
  sha256Hash: string;
  originalFilename: string;
};

/**
 * What has already happened for one file, kept by the caller so a retry resumes instead of redoing work:
 * hash (expensive) → initiate (same Idempotency-Key replays) → PUT → complete.
 */
export type IfcUploadSession = {
  sha256Hash?: string;
  initiated?: InitiatedUpload;
  uploaded?: boolean;
  completed?: boolean;
};

export type UploadProgress = { stage: IfcUploadStage; loaded: number; total: number };

export async function uploadIfcRevision({
  file,
  versionLabel,
  initiate,
  finalize,
  put = putIfcObjectWithProgress,
  hash = sha256OfFile,
  session = {},
  signal,
  onStage,
  onProgress,
}: {
  file: File;
  versionLabel: string;
  initiate: (input: { fileSizeBytes: number; originalFilename: string; versionLabel: string; sha256Hash: string }) => Promise<InitiatedUpload>;
  finalize: (revisionId: string, input: FinalizeUpload) => Promise<void>;
  put?: (uploadUrl: string, file: File, options: PutOptions) => Promise<void>;
  hash?: (file: File, options: { onProgress?: (loaded: number, total: number) => void; signal?: AbortSignal }) => Promise<string>;
  session?: IfcUploadSession;
  signal?: AbortSignal;
  onStage?: (stage: IfcUploadStage) => void;
  onProgress?: (progress: UploadProgress) => void;
}): Promise<{ revisionId: string; objectKey: string; sha256Hash: string }> {
  const fileError = validateIfcFile(file);
  if (fileError) throw new IfcUploadError("hash", fileError);

  let stage: IfcUploadStage = "hash";
  try {
    if (!session.sha256Hash) {
      onStage?.("hash");
      session.sha256Hash = await hash(file, { signal, onProgress: (loaded, total) => onProgress?.({ stage: "hash", loaded, total }) });
    }
    const sha256Hash = session.sha256Hash;

    if (!session.completed) {
      if (!session.uploaded) {
        stage = "initiate";
        onStage?.("initiate");
        // An initiate retry with the same key hands back the same revision and a freshly signed URL.
        session.initiated ??= await initiate({ fileSizeBytes: file.size, originalFilename: file.name, versionLabel, sha256Hash });
        stage = "upload";
        onStage?.("upload");
        await put(session.initiated.uploadUrl, file, { signal, onProgress: (loaded, total) => onProgress?.({ stage: "upload", loaded, total }) });
        session.uploaded = true;
      }

      stage = "complete";
      onStage?.("complete");
      const initiated = session.initiated!;
      await finalize(initiated.revisionId, {
        objectKey: initiated.objectKey,
        fileSizeBytes: file.size,
        mimeType: IFC_UPLOAD_MIME,
        sha256Hash,
        originalFilename: file.name,
      });
      session.completed = true;
    }

    const initiated = session.initiated!;
    return { revisionId: initiated.revisionId, objectKey: initiated.objectKey, sha256Hash };
  } catch (cause) {
    if (isAbortError(cause)) throw cause;
    const error = classifyUploadError(stage, cause);
    // The signed URL is dead: forget it (but not the key) so the next attempt initiates again for a new one.
    if (error.renewUrl) {
      session.initiated = undefined;
      session.uploaded = false;
    }
    throw error;
  }
}
