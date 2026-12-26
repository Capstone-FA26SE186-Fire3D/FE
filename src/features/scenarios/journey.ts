import type { Tone } from "@/components/ui/status-badge";

import { missingText, NO_DATA_TEXT } from "./version-readiness";
import type { ScenarioDetail, ScenarioVersionSummary, VersionReadiness } from "./version-types";

/**
 * The create → publish journey as eight steps. Every step reads its own server field; a step the server did not report
 * says "Chưa có dữ liệu" and is never inferred from another step. The three gates (technical, approval, release) stay
 * separate: this is a map of where the work is, not a verdict.
 */
export type JourneyStepId = "draft" | "validate" | "snapshot" | "package" | "readiness" | "review" | "release" | "publish";

export type JourneyState = "done" | "active" | "todo" | "blocked" | "unknown";

/** Where the step's action lives: a tab of the versions page, the editor, or the snapshot drawer. */
export type JourneyTarget =
  | { kind: "tab"; tab: "build" | "readiness" | "review" | "release" }
  | { kind: "editor" }
  | { kind: "snapshot" };

export type JourneyStep = {
  id: JourneyStepId;
  title: string;
  state: JourneyState;
  label: string;
  tone: Tone;
  detail: string;
  target: JourneyTarget;
  actionLabel: string;
  /** Never the "next step": the server keeps no record of it (draft validation). */
  advisory?: boolean;
};

export type JourneyInput = {
  scenario?: ScenarioDetail;
  /** True once the version list was read successfully. */
  versionsLoaded: boolean;
  versionCount: number;
  version?: ScenarioVersionSummary;
  readiness?: VersionReadiness;
  /** True once releases were read successfully (list or detail), so "no release" is a server answer, not a guess. */
  releaseKnown: boolean;
  release?: { status: string; revokedReason?: string | null };
};

const NO_DATA_DETAIL = "Chưa đọc được trạng thái bước này. Tải lại trang; nếu vẫn thiếu, liên hệ hỗ trợ.";

const stateTone: Record<JourneyState, Tone> = { done: "success", active: "info", todo: "neutral", blocked: "danger", unknown: "pending" };

function step(id: JourneyStep["id"], title: string, target: JourneyTarget, actionLabel: string, state: JourneyState, label: string, detail: string, advisory = false): JourneyStep {
  return { id, title, state, label, tone: stateTone[state], detail, target, actionLabel, advisory };
}

const unknown = (id: JourneyStep["id"], title: string, target: JourneyTarget, actionLabel: string, detail = NO_DATA_DETAIL, advisory = false) =>
  step(id, title, target, actionLabel, "unknown", NO_DATA_TEXT, detail, advisory);

function needsVersion(id: JourneyStep["id"], title: string, target: JourneyTarget, actionLabel: string, input: JourneyInput) {
  return unknown(id, title, target, actionLabel, input.versionsLoaded && input.versionCount === 0 ? "Cần tạo phiên bản trước." : NO_DATA_DETAIL);
}

export function buildJourney(input: JourneyInput): JourneyStep[] {
  const { scenario, version, readiness } = input;
  const editor: JourneyTarget = { kind: "editor" };

  // 1. Draft: scenario detail (draftCount) is the only server record.
  let draft: JourneyStep;
  if (!scenario || scenario.draftCount === undefined) draft = unknown("draft", "Lưu bản nháp", editor, "Mở trình soạn", "Chưa đọc được số bản nháp. Mở trình soạn để lưu hoặc xem.");
  else if (scenario.draftCount > 0) draft = step("draft", "Lưu bản nháp", editor, "Mở trình soạn", "done", "Đã có bản nháp", `${scenario.draftCount} bản nháp đã lưu.`);
  else draft = step("draft", "Lưu bản nháp", editor, "Mở trình soạn", "todo", "Chưa có bản nháp", "Mở trình soạn, đặt điểm xuất phát, nguy cơ, tiêu chí chấm rồi lưu.");

  // 2. Validate: the server never stores a draft validation result, so this is explicitly "no data".
  const validate = unknown("validate", "Kiểm tra bản nháp", editor, "Kiểm tra trong trình soạn", "Kết quả kiểm tra bản nháp không được lưu lại. Bấm Kiểm tra trong trình soạn trước khi tạo phiên bản.", true);

  // 3. Snapshot: the version list.
  let snapshot: JourneyStep;
  const snapshotTarget: JourneyTarget = { kind: "snapshot" };
  if (!input.versionsLoaded) snapshot = unknown("snapshot", "Tạo phiên bản", snapshotTarget, "Tạo phiên bản");
  else if (version) snapshot = step("snapshot", "Tạo phiên bản", snapshotTarget, "Tạo phiên bản mới", "done", `Đã có v${version.versionNumber}`, `Nội dung v${version.versionNumber} đã khóa. Sửa nội dung sẽ tạo phiên bản mới.`);
  else if (input.versionCount > 0) snapshot = step("snapshot", "Tạo phiên bản", snapshotTarget, "Tạo phiên bản mới", "done", `Có ${input.versionCount} phiên bản`, "Chọn một phiên bản ở danh sách để xem các bước còn lại.");
  else snapshot = step("snapshot", "Tạo phiên bản", snapshotTarget, "Tạo phiên bản", "todo", "Chưa có phiên bản", "Tạo phiên bản từ bản nháp để khóa nội dung lần đầu.");

  // 4. Package build: the package job the server reports for this version.
  const pkgTarget: JourneyTarget = { kind: "tab", tab: "build" };
  let pkg: JourneyStep;
  if (!version) pkg = needsVersion("package", "Dựng gói", pkgTarget, "Mở Dựng gói", input);
  else if (!readiness) pkg = unknown("package", "Dựng gói", pkgTarget, "Mở Dựng gói");
  else if (!readiness.packageJob) pkg = step("package", "Dựng gói", pkgTarget, "Mở Dựng gói", "todo", "Chưa dựng gói", "Dựng gói để ứng dụng Android tải về; hệ thống sẽ tự kiểm tra gói.");
  else {
    const status = readiness.packageJob.status.toLowerCase();
    if (status === "succeeded") pkg = step("package", "Dựng gói", pkgTarget, "Mở Dựng gói", "done", "Dựng xong", "Gói đã dựng; xem kết quả kiểm tra ở bước sau.");
    else if (status === "failed" || status === "cancelled" || status === "canceled") pkg = step("package", "Dựng gói", pkgTarget, "Xem và dựng lại", "blocked", status === "failed" ? "Dựng lỗi" : "Đã hủy", "Xem ở tab Dựng gói rồi dựng lại.");
    else pkg = step("package", "Dựng gói", pkgTarget, "Xem tiến trình", "active", status === "queued" ? "Chờ máy dựng" : "Đang dựng", "Máy dựng đang xử lý; chưa có kết quả kiểm tra.");
  }

  // 5. Technical readiness: only what the readiness endpoint says.
  const readyTarget: JourneyTarget = { kind: "tab", tab: "readiness" };
  let ready: JourneyStep;
  if (!version) ready = needsVersion("readiness", "Kiểm tra và chốt gói", readyTarget, "Mở Kiểm tra", input);
  else if (!readiness) ready = unknown("readiness", "Kiểm tra và chốt gói", readyTarget, "Mở Kiểm tra");
  else if (readiness.technicalReady) ready = step("readiness", "Kiểm tra và chốt gói", readyTarget, "Mở Kiểm tra", "done", "Đã chốt gói", "Kiểm tra đạt và gói đã chốt để phát hành.");
  else if (readiness.outcome && (readiness.outcome.toLowerCase() !== "passed" || readiness.blockerCount > 0)) ready = step("readiness", "Kiểm tra và chốt gói", readyTarget, "Xem lỗi", "blocked", "Kiểm tra không đạt", readiness.blockerCount > 0 ? `Có ${readiness.blockerCount} lỗi chặn.` : "Lần kiểm tra mới nhất không đạt.");
  else if (readiness.outcome) ready = step("readiness", "Kiểm tra và chốt gói", readyTarget, "Mở Kiểm tra", "active", "Kiểm tra đạt, chờ chốt", readiness.missing.length ? readiness.missing.map(missingText).join(" ") : "Bấm Chốt gói phát hành ở tab Kiểm tra.");
  else ready = step("readiness", "Kiểm tra và chốt gói", readyTarget, "Mở Kiểm tra", "todo", "Chưa có kết quả kiểm tra", readiness.missing.length ? readiness.missing.map(missingText).join(" ") : "Chưa có lần kiểm tra nào.");

  // 6. Content review: the version's own reviewStatus.
  const reviewTarget: JourneyTarget = { kind: "tab", tab: "review" };
  let review: JourneyStep;
  if (!version) review = needsVersion("review", "Gửi thẩm định", reviewTarget, "Mở Gửi thẩm định", input);
  else if (!version.reviewStatus) review = unknown("review", "Gửi thẩm định", reviewTarget, "Mở Gửi thẩm định");
  else {
    const status = version.reviewStatus.toLowerCase();
    if (status === "approved") review = step("review", "Gửi thẩm định", reviewTarget, "Xem thẩm định", "done", "Đạt thẩm định", "Chuyên viên PCCC đã thẩm định đạt nội dung và tiêu chí chấm.");
    else if (status === "submitted") review = step("review", "Gửi thẩm định", reviewTarget, "Xem thẩm định", "active", "Chờ thẩm định", "Đã gửi, đang chờ Chuyên viên PCCC.");
    else if (status === "rejected") review = step("review", "Gửi thẩm định", reviewTarget, "Xem lý do", "blocked", "Chưa đạt thẩm định", version.rejectReason ? `Lý do: ${version.rejectReason}` : "Sửa nội dung sẽ tạo phiên bản mới.");
    else if (status === "notsubmitted") review = step("review", "Gửi thẩm định", reviewTarget, "Mở Gửi thẩm định", "todo", "Chưa gửi thẩm định", "Gửi để Chuyên viên PCCC thẩm định nội dung và tiêu chí chấm.");
    else review = step("review", "Gửi thẩm định", reviewTarget, "Mở Gửi thẩm định", "active", version.reviewStatus, "Trạng thái thẩm định do hệ thống báo.");
  }

  // 7 and 8. Release: the release the server lists/returns for this version.
  const releaseTarget: JourneyTarget = { kind: "tab", tab: "release" };
  const releaseStatus = input.release?.status.toLowerCase();
  let create: JourneyStep;
  let publish: JourneyStep;
  if (!version) {
    create = needsVersion("release", "Tạo bản phát hành", releaseTarget, "Mở Phát hành", input);
    publish = needsVersion("publish", "Phát hành", releaseTarget, "Mở Phát hành", input);
  } else if (!input.releaseKnown) {
    create = unknown("release", "Tạo bản phát hành", releaseTarget, "Mở Phát hành");
    publish = unknown("publish", "Phát hành", releaseTarget, "Mở Phát hành");
  } else if (!input.release) {
    create = step("release", "Tạo bản phát hành", releaseTarget, "Mở Phát hành", "todo", "Chưa có bản phát hành", "Cần nội dung đã đạt thẩm định và gói đã chốt.");
    publish = step("publish", "Phát hành", releaseTarget, "Mở Phát hành", "todo", "Chưa phát hành", "Phát hành sau khi đã tạo bản phát hành.");
  } else {
    create = step("release", "Tạo bản phát hành", releaseTarget, "Mở Phát hành", "done", "Đã tạo", "Đã có bản phát hành cho phiên bản này.");
    if (releaseStatus === "published") publish = step("publish", "Phát hành", releaseTarget, "Mở Phát hành", "done", "Đã phát hành", "Học viên đã dùng được.");
    else if (releaseStatus === "revoked") publish = step("publish", "Phát hành", releaseTarget, "Mở Phát hành", "blocked", "Đã thu hồi", input.release.revokedReason ? `Lý do: ${input.release.revokedReason}` : "Bản phát hành đã bị thu hồi.");
    else publish = step("publish", "Phát hành", releaseTarget, "Mở Phát hành", "todo", "Đã tạo, chưa phát hành", "Học viên chưa dùng được. Bấm Phát hành; hệ thống kiểm tra lại kết quả thẩm định, gói và dịch vụ của công trình.");
  }

  return [draft, validate, snapshot, pkg, ready, review, create, publish];
}

/** The first main step that is not done: highlighted as "next". Advisory steps never count. Null when everything is done. */
export function nextJourneyStep(steps: JourneyStep[]): JourneyStep | null {
  return steps.find((item) => !item.advisory && item.state !== "done") ?? null;
}
