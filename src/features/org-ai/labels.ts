import { ApiError } from "@/api/types/common";
import type { Tone } from "@/components/ui/status-badge";

import type { AiRequest, AiRequestStatus, AiResultType } from "./types";

const OPERATION: Record<string, string> = { ScenarioDraft: "Đề xuất kịch bản", Answer: "Hỏi đáp", TraineeAnswer: "Hỏi đáp của học viên" };
export const operationLabel = (operation: string) => OPERATION[operation] ?? "Thao tác khác";
const AUDIENCE: Record<string, string> = { organization: "Tổ chức", trainee: "Học viên" };
export const audienceLabel = (audience: string) => AUDIENCE[audience] ?? "Khác";
// The names the situation form shows for the PC06 fields (`v1-scenario-form.tsx`, group "Giả định của tình huống").
const PLAN_FIELD: Record<string, string> = {
  audience: "đối tượng luyện tập",
  workingHours: "thời gian xảy ra (trong giờ hoặc ngoài giờ)",
  assumption: "giả định của tình huống",
  "assumption.time": "thời điểm",
  "assumption.location": "vị trí xảy ra cháy",
  "assumption.cause": "nguyên nhân",
  "assumption.peoplePresent": "số người có mặt",
};
const MISSING_PLAN_FIELDS = /^Bản nháp chưa có (.+?): cần điền trước khi lưu/;

/**
 * A limitation line as the reader sees it. The server names the PC06 fields a draft still lacks by their field paths
 * (BE#231: "Bản nháp chưa có audience, workingHours, assumption.time: …"); here they become the labels of the situation
 * form. A path this list does not know is not printed. Any other line is returned unchanged.
 */
export function plainLimitation(text: string): string {
  const match = MISSING_PLAN_FIELDS.exec(text.trim());
  if (!match) return text;
  const paths = match[1].split(",").map((item) => item.trim()).filter(Boolean);
  const names = Array.from(new Set(paths.flatMap((path) => (PLAN_FIELD[path] ? [PLAN_FIELD[path]] : []))));
  const other = paths.some((path) => !PLAN_FIELD[path]);
  const list = names.length === 0 ? "một số mục bắt buộc" : `${names.join(", ")}${other ? " và mục khác" : ""}`;
  return `Bản nháp còn thiếu: ${list}. Hãy điền ở nhóm “Giả định của tình huống” trước khi lưu.`;
}

const CONFIDENCE: Record<string, string> = { low: "Thấp", medium: "Trung bình", high: "Cao" };
export const confidenceLabel = (value: string) => CONFIDENCE[value] ?? "Không rõ";

const STATUS: Record<AiRequestStatus, { label: string; tone: Tone }> = {
  Accepted: { label: "Đang chờ xử lý", tone: "pending" },
  Processing: { label: "Đang xử lý", tone: "pending" },
  Succeeded: { label: "Hoàn tất", tone: "success" },
  Failed: { label: "Thất bại", tone: "danger" },
  NeedsReconcile: { label: "Chờ đối soát", tone: "warning" },
  Rejected: { label: "Bị từ chối", tone: "danger" },
};

const RESULT_TYPE: Record<AiResultType, { label: string; tone: Tone }> = {
  KnowledgeAnswer: { label: "Câu trả lời", tone: "success" },
  ScenarioDraft: { label: "Đề xuất kịch bản", tone: "success" },
  InsufficientEvidence: { label: "Chưa đủ căn cứ", tone: "warning" },
  RejectedBySafetyGate: { label: "Yêu cầu bị chặn theo quy tắc an toàn", tone: "danger" },
};

export const resultTypeLabel = (resultType: string) => RESULT_TYPE[resultType as AiResultType]?.label ?? "Kết quả khác";

/**
 * Badge of a request. A Succeeded request that produced no content (InsufficientEvidence, RejectedBySafetyGate) shows
 * its `resultType` instead of "Hoàn tất", so it is never read as an answer.
 */
const badge = (status: string, resultType?: string | null) => {
  if (status === "Succeeded" && (resultType === "InsufficientEvidence" || resultType === "RejectedBySafetyGate")) return RESULT_TYPE[resultType];
  return STATUS[status as AiRequestStatus];
};
export const statusLabel = (status: string, resultType?: string | null) => badge(status, resultType)?.label ?? "Trạng thái khác";
export const statusTone = (status: string, resultType?: string | null): Tone => badge(status, resultType)?.tone ?? "neutral";

/** States the service may still change by itself: poll these, stop on anything else. NeedsReconcile waits for an admin, not for polling. */
export const isInFlight = (status: string) => status === "Accepted" || status === "Processing";

/** A request that stays Accepted/Processing is polled less often: after 5 equal answers the 3s interval grows ×1.5 up to 15s. */
export const AI_REQUEST_IDLE_BACKOFF = { after: 5, factor: 1.5, maxMs: 15_000 };
/** What tells two reads of one request apart while it is in flight (cheaper than serializing result and provider payload). */
export const aiRequestSignature = (request: AiRequest) => [request.requestId, request.status, request.revision, request.updatedAt, request.attempts, request.reconcileRequestedAt, request.completedAt].join("|");

type Outcome = Pick<AiRequest, "status" | "resultType">;
export const hasResultType = (request: Outcome, resultType: AiResultType) => request.status === "Succeeded" && request.resultType === resultType;

/** Only a Succeeded ScenarioDraft carries a proposal (result.status NeedsUserEdit) that may be applied in the editor. */
export const isSuccessfulDraft = (request: Outcome) => hasResultType(request, "ScenarioDraft");

/** Stable failure codes the BE writes on a request (`OrganizationAi.cs`, `docs/organization-ai.md`). */
const FAILURE: Record<string, string> = {
  AI_PROVIDER_UNREACHABLE: "Không gửi được tới dịch vụ AI sau nhiều lần thử (yêu cầu chưa tới nơi xử lý).",
  AI_PROVIDER_REJECTED: "Dịch vụ AI từ chối yêu cầu (dữ liệu không được chấp nhận).",
  AI_OUTCOME_UNKNOWN: "Chưa rõ dịch vụ AI đã xử lý xong hay chưa (quá thời gian chờ hoặc mất kết nối).",
  AI_RESULT_INVALID: "Kết quả của dịch vụ AI không đúng cấu trúc nên bị giữ lại, không hiển thị.",
  AI_CITATION_INVALID: "Kết quả trích dẫn nguồn không hợp lệ nên bị giữ lại, không hiển thị.",
  AI_USAGE_INVALID: "Số liệu sử dụng do dịch vụ AI báo không hợp lệ.",
  AI_USAGE_EXCEEDS_RESERVATION: "Mức sử dụng vượt phần hạn mức đã tạm trừ nên không được chấp nhận.",
  AI_REQUEST_NOT_RECEIVED: "Dịch vụ AI xác nhận chưa nhận được yêu cầu này.",
  AI_SOURCE_HASH_MISMATCH: "Tài liệu nguồn đã thay đổi so với bản được ghim nên dịch vụ AI không dùng được.",
  AI_SOURCE_UNAVAILABLE: "Dịch vụ AI không đọc được tài liệu nguồn đã ghim.",
  AI_REVISION_NOT_PINNED: "Dịch vụ AI không nhận được bản IFC đã ghim cho đề xuất.",
  AI_BIM_ANCHOR_INVALID: "Đề xuất gắn vào phần tử không thuộc bản IFC đã ghim nên bị giữ lại.",
  AI_REVISION_STALE: "Bản IFC đã ghim không còn dùng được trong lúc xử lý nên đề xuất bị giữ lại.",
};
export const failureText = (code: string | null | undefined) => (code ? FAILURE[code] ?? "Dịch vụ AI gặp lỗi chưa xác định." : undefined);

export const SOURCE_KIND_LABEL: Record<string, string> = {
  KnowledgeSource: "Tri thức chuẩn (đã duyệt)",
  LibraryVersion: "Thư viện tổ chức",
  LearnPost: "Bài học",
};
export const sourceKindLabel = (kind: string) => SOURCE_KIND_LABEL[kind] ?? "Nguồn khác";

/** `422 CONTENT_INVALID` carries `issues[{code,path,message}]` (not ProblemDetails `errors`). */
export function issueMessages(error: unknown): Array<{ code: string; path: string; message: string }> {
  if (!(error instanceof ApiError)) return [];
  const raw = error.payload?.issues;
  const out: Array<{ code: string; path: string; message: string }> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === "object") {
        const entry = item as Record<string, unknown>;
        if (typeof entry.message === "string") out.push({ code: typeof entry.code === "string" ? entry.code : "", path: typeof entry.path === "string" ? entry.path : "", message: entry.message });
      }
    }
  }
  return out.length ? out : error.fieldErrors;
}

/** Message of one field (`$.question`, `$.prompt`, …) from either `issues` or `errors`. */
export function fieldIssue(error: unknown, path: string): string | undefined {
  const normalize = (value: string) => value.replace(/^\$\.?/, "").toLowerCase();
  return issueMessages(error).find((item) => normalize(item.path) === normalize(path))?.message;
}

const CODE: Record<string, string> = {
  AI_PROVIDER_UNAVAILABLE: "Dịch vụ AI chưa được bật hoặc chưa cấu hình ở môi trường này. Chưa có hạn mức nào bị giữ.",
  AI_POLICY_UNAVAILABLE: "Chưa có chính sách AI đang hiệu lực cho thao tác này. Hãy báo quản trị FET3D cấu hình chính sách trước.",
  AI_QUOTA_EXHAUSTED: "Hạn mức AI của tổ chức không đủ cho yêu cầu này. Hệ thống không tính vượt mức; hãy nạp thêm hạn mức (trả trước) rồi thử lại.",
  AI_INPUT_TOO_LARGE: "Nội dung dài hơn giới hạn của chính sách AI hiện hành. Hãy rút gọn rồi gửi lại.",
  AI_TOO_MANY_SOURCES: "Chọn quá nhiều nguồn so với chính sách AI hiện hành. Hãy bỏ bớt nguồn.",
  AI_NO_SOURCES: "Chưa có nguồn nào đủ điều kiện để trả lời. Nguồn tri thức cần được quản trị FET3D duyệt trước.",
  AI_SOURCE_NOT_ALLOWED: "Có nguồn không còn đủ điều kiện (đã hết hiệu lực hoặc không thuộc tổ chức). Tải lại danh sách nguồn rồi chọn lại.",
  AI_RECONCILE_NOT_ALLOWED: "Chỉ yêu cầu đang ở trạng thái Chờ đối soát mới đối soát được. Trạng thái đã thay đổi; hãy tải lại.",
  AI_POLICY_OVERLAP: "Khoảng hiệu lực chồng lên một chính sách khác của cùng thao tác. Kết thúc chính sách đang chạy trước, rồi tạo chính sách mới từ thời điểm đó.",
  AI_POLICY_ENDED: "Chính sách này đã kết thúc từ trước. Tải lại danh sách để xem thời điểm kết thúc.",
  AI_POLICY_END_INVALID: "Thời điểm kết thúc không hợp lệ: phải từ bây giờ trở đi, sau lúc bắt đầu và sớm hơn thời điểm kết thúc hiện có.",
  AI_QUOTA_UNIT_UNSUPPORTED: "Đơn vị hạn mức không được hỗ trợ. Chính sách AI mới dùng token.",
  AI_REVISION_NOT_READY: "Công trình chưa có bản IFC sẵn sàng cho kịch bản (mô hình đã được chấp nhận và đạt kiểm tra tự động). Hoàn tất xử lý IFC trước.",
  AI_DAILY_QUOTA_EXHAUSTED: "Hạn mức AI còn lại không đủ cho yêu cầu này. Hạn mức được làm mới vào đầu ngày hôm sau.",
  AI_TRAINEE_BUDGET_EXHAUSTED: "Tạm hết ngân sách AI miễn phí. Bạn vẫn có thể đọc bài học và xem lại câu trả lời trước đây.",
  AI_BLOCKED_DURING_ASSESSMENT: "AI tạm khóa khi bạn đang có một bài đánh giá đang làm dở. Hoàn tất bài rồi hỏi lại.",
  AI_CONTEXT_NOT_FOUND: "Bạn không còn truy cập được nội dung đính kèm. Kiểm tra lại quyền truy cập.",
  AI_CONTEXT_STALE: "Dữ liệu đã thay đổi. Tải lại bản lưu và xem lại các trường trước khi gửi.",
  AI_CONTEXT_UNAVAILABLE: "Trợ lý chưa thể đọc dữ liệu đã lưu. Thử lại sau hoặc tắt tùy chọn dùng dữ liệu đã lưu.",
  KNOWLEDGE_SOURCE_EXISTS: "Nguồn này (cùng phiên bản và nội dung) đã được đăng ký.",
  KNOWLEDGE_SOURCE_STATE_CONFLICT: "Trạng thái nguồn đã thay đổi nên không thực hiện được thao tác này. Hãy tải lại.",
  PRECONDITION_FAILED: "Nguồn vừa được thay đổi ở nơi khác (phiên bản không còn khớp). Hãy tải bản mới rồi thao tác lại.",
  PRECONDITION_REQUIRED: "Thiếu thông tin phiên bản. Tải lại dữ liệu rồi thử lại.",
  INVALID_IF_MATCH: "Thông tin phiên bản không hợp lệ. Tải lại dữ liệu rồi thử lại.",
  IDEMPOTENCY_KEY_CONFLICT: "Thao tác này đã được gửi với nội dung khác. Tải lại trang rồi thử lại.",
  IDEMPOTENCY_KEY_REQUIRED: "Chưa gửi được. Tải lại trang rồi thử lại.",
  NOT_FOUND: "Không tìm thấy mục này trong phạm vi của bạn (có thể đã bị xóa hoặc thuộc tổ chức khác).",
  VALIDATION_ERROR: "Thông tin nhập chưa hợp lệ.",
  CONTENT_INVALID: "Nội dung chưa hợp lệ. Kiểm tra các trường được đánh dấu.",
};

/** User-facing text for a failed AI call. A known BE code wins over the (English) server message. */
export function aiErrorText(error: unknown, fallback = "Không hoàn tất được thao tác. Hãy thử lại."): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.code && CODE[error.code] && error.code !== "CONTENT_INVALID") return CODE[error.code];
  switch (error.status) {
    case 401: return "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.";
    case 402: return "Cần nạp thêm hoặc kích hoạt hạn mức AI trước khi dùng tiếp.";
    case 403: return "Bạn không có quyền thực hiện thao tác này.";
    case 404: return CODE.NOT_FOUND;
    case 409: return error.message || "Thao tác xung đột với trạng thái hiện tại. Tải lại rồi thử lại.";
    case 412: return CODE.PRECONDITION_FAILED;
    case 422: return issueMessages(error)[0]?.message ?? CODE.CONTENT_INVALID;
    case 429: return error.retryAfterSeconds ? `Gửi quá nhanh. Thử lại sau ${error.retryAfterSeconds} giây.` : "Gửi quá nhanh. Hãy thử lại sau ít phút.";
    case 503: return error.retryAfterSeconds ? `Dịch vụ tạm thời chưa sẵn sàng. Thử lại sau ${error.retryAfterSeconds} giây.` : "Dịch vụ tạm thời chưa sẵn sàng. Hãy thử lại sau.";
    default: return error.status >= 500 ? "Máy chủ gặp sự cố. Hãy thử lại sau." : error.message || fallback;
  }
}

/** True when the HTTP call itself did not give a usable answer, so the request may or may not exist on the server. */
export function isUnknownOutcome(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true; // network failure, timeout, aborted by the browser, unreadable body
  if (error.status === 408) return true;
  // A coded BE answer (AI_PROVIDER_UNAVAILABLE, AI_POLICY_UNAVAILABLE: refused before anything is reserved) is definitive;
  // a bare 5xx (gateway, proxy, crash) says nothing about whether the request was stored.
  if (error.status >= 500) return !error.code;
  return false;
}

const VERIFY_REASON: Record<string, string> = {
  NO_SOURCE_URI: "Nguồn này không có liên kết để tải.",
  URI_INVALID: "Liên kết không hợp lệ.",
  ADDRESS_NOT_PUBLIC: "Liên kết trỏ tới địa chỉ nội bộ, không được phép tải.",
  FETCH_FAILED: "Không kết nối được tới trang chứa tài liệu.",
  TIMEOUT: "Trang phản hồi quá chậm (quá 30 giây).",
  TOO_LARGE: "Tài liệu lớn hơn 20 MB.",
  TOO_MANY_REDIRECTS: "Liên kết chuyển hướng quá nhiều lần.",
  REDIRECT_INVALID: "Liên kết chuyển hướng tới một địa chỉ không hợp lệ.",
};

/** Why a source link could not be downloaded (BE#188 `reason`), in words an admin can act on. */
export function verifyReasonText(reason: string | null | undefined): string {
  if (reason && VERIFY_REASON[reason]) return VERIFY_REASON[reason];
  const status = /^HTTP_STATUS_(\d{3})$/.exec(reason ?? "")?.[1];
  if (status === "403" || status === "401") return "Trang từ chối cho tải tự động (chỉ mở được bằng trình duyệt).";
  if (status === "404" || status === "410") return "Không còn tài liệu ở liên kết này.";
  if (status) return "Trang báo lỗi khi tải tài liệu.";
  return "Không tải được tài liệu.";
}
