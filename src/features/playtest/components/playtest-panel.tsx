"use client";

import { SupportCode } from "@/components/ui/support-code";
import { Ban, FlaskConical, Play, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useIdempotencyKey } from "@/api";
import { useAsyncData, type AsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { SkeletonRows } from "@/components/ui/skeleton";
import { StatusBadge, type Tone } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/features/scenarios/components/versions/version-content";

import "./playtest.css";
import { playtestApi } from "../api";
import { describeBlockers, describeEntitlement } from "../availability";
import { describePlaytestError, outcomeIsUnknown, type PlaytestErrorView } from "../errors";
import { canCancel, describeStatus, isPlaytestTerminal } from "../status";
import type { PlaytestAvailability, PlaytestStatus } from "../types";
import { MilestoneBar } from "@/features/processing/milestone-bar";
import { packageMissing, playtestProgress, type PlaytestPackageState, type PlaytestPackageWatch } from "../use-playtest-package";
import { useNow } from "@/api/use-now";
import { usePlaytestStatus } from "../use-playtest-status";
import { CompletionView } from "./completion-view";
import { HandoffCard } from "./handoff-card";
import { PlaytestHistory } from "./playtest-history";
import { RejectedEventsView } from "./rejected-events";

export type PlaytestVersionRef = { id: string; revisionId: string; scenarioId: string; buildingId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ErrorLine({ error }: { error: PlaytestErrorView }) {
  return <>
    {error.message}{error.retryAfterSeconds ? ` Thử lại sau ${error.retryAfterSeconds} giây.` : ""}
    {error.fieldErrors.length > 0 && <ul className="ver-list">{error.fieldErrors.map((field, index) => <li key={`${field.path}-${index}`}>{field.path ? `${field.path}: ` : ""}{field.message}</li>)}</ul>}
    <SupportCode code={error.code} />
  </>;
}

const packageTone: Record<PlaytestPackageState["kind"], Tone> = { loading: "pending", error: "warning", none: "neutral", building: "info", failed: "danger", succeeded: "success" };

function packageLabel(state: PlaytestPackageState) {
  switch (state.kind) {
    case "loading": return "Đang đọc";
    case "error": return "Không đọc được";
    case "none": return "Chưa dựng";
    case "building": return "Đang dựng";
    case "failed": return "Dựng lỗi";
    case "succeeded": return state.qa === "passed" ? "Sẵn sàng" : state.qa === "failed" ? "Kiểm tra không đạt" : state.qa === "checking" ? "Đã dựng, đang kiểm tra" : "Đã dựng, chờ kiểm tra";
  }
}

/**
 * What must be true before a playtest can be prepared: the version's package (processing jobs + QA) and the server's own
 * pre-check (`playtest-availability`: rollout, the Building's service or Trial units, package). The pre-check is advisory;
 * the server checks again when the phone starts.
 */
function PackageChecklist({ watch, availability, buildHref }: { watch: PlaytestPackageWatch; availability: AsyncData<PlaytestAvailability>; buildHref?: string }) {
  const { state } = watch;
  const missing = packageMissing(state);
  const checked = availability.data;
  const service = checked ? describeEntitlement(checked.entitlement) : undefined;
  const blockers = checked ? describeBlockers(checked, missing.length > 0) : [];
  const recheck = () => { availability.reload(); watch.reload(); };
  return <section className="pt-card" aria-labelledby="pt-pkg-title" data-testid="playtest-package">
    <h3 id="pt-pkg-title" className="ver-section-title">Điều kiện trước khi chạy thử</h3>
    <div className="ver-actions-row">
      <span className="ver-note">Gói 3D của phiên bản này:</span>
      <StatusBadge tone={packageTone[state.kind]}>{packageLabel(state)}</StatusBadge>
    </div>
    <MilestoneBar name="Dựng và kiểm tra gói chạy thử" progress={playtestProgress(state)} />
    {state.kind === "loading" && <SkeletonRows rows={1} label="Đang đọc trạng thái gói…" />}
    {state.kind === "error" && <Alert tone="warning" title="Không đọc được trạng thái gói" action={<Button size="sm" variant="secondary" className="mt-3" onClick={watch.reload}>Thử lại</Button>}>Cần xác minh đúng gói trước khi mở mã QR.</Alert>}
    {missing.length > 0 && <>
      <p className="ver-note" style={{ marginTop: 8 }}>Còn thiếu:</p>
      <ul className="ver-list" data-testid="playtest-missing">{missing.map((line) => <li key={line}>{line}</li>)}</ul>
      {buildHref && <Link href={buildHref} className="pt-link">Mở tab Dựng gói</Link>}
    </>}
    <div className="ver-actions-row" data-testid="playtest-service">
      <span className="ver-note">Dịch vụ của công trình:</span>
      <StatusBadge tone={service ? service.tone : availability.error !== undefined ? "warning" : "pending"}>{service ? service.label : availability.error !== undefined ? "Không đọc được" : "Đang đọc"}</StatusBadge>
    </div>
    {service && <p className="ver-note">{service.detail}</p>}
    {!checked && availability.error !== undefined && <Alert tone="warning" title="Chưa kiểm tra được điều kiện chạy thử" action={<Button size="sm" variant="secondary" className="mt-3" onClick={availability.reload}>Thử lại</Button>}>Thử lại để xác nhận quyền trước khi mở gói 3D.</Alert>}
    {blockers.length > 0 && <Alert tone="warning" title="Chưa chạy thử được" action={<Button size="sm" variant="secondary" className="mt-3" onClick={recheck}>Kiểm tra lại</Button>}>
      <ul className="ver-list" data-testid="playtest-blockers">{blockers.map((line) => <li key={line.text}>{line.text}</li>)}</ul>
    </Alert>}
    <p className="ver-note" style={{ marginTop: 8 }}>Các điều kiện này được kiểm tra lại khi ứng dụng điện thoại mở bài. Trang web không trừ lượt dùng thử.</p>
  </section>;
}

function Facts({ playtest }: { playtest: PlaytestStatus }) {
  const pkg = playtest.package;
  return <div data-testid="playtest-facts"><dl className="ver-dl">
    <dt>Tạo lúc</dt><dd>{formatDateTime(playtest.createdAt)}</dd>
    <dt>Gói đang dùng</dt><dd>Gói 3D · {pkg.buildTarget}</dd>
    {playtest.runtimeVersion && <><dt>Phiên bản ứng dụng</dt><dd>{playtest.runtimeVersion}</dd></>}
    {playtest.startedAt && <><dt>Bắt đầu</dt><dd>{formatDateTime(playtest.startedAt)}</dd></>}
    {playtest.grant && <><dt>Mã mở bài</dt><dd>Lần cấp thứ {playtest.grant.generation}, hết hạn {formatDateTime(playtest.grant.expiresAt)}</dd></>}
    {playtest.launchedAt && <><dt>Khởi chạy lúc</dt><dd>{formatDateTime(playtest.launchedAt)}</dd></>}
    {playtest.lastHeartbeatAt && <><dt>Tín hiệu cuối</dt><dd>{formatDateTime(playtest.lastHeartbeatAt)}</dd></>}
    {playtest.launchedAt && <><dt>Đã đồng bộ</dt><dd>{playtest.acknowledgedSequence} sự kiện</dd></>}
    {playtest.endedAt && <><dt>Kết thúc</dt><dd>{formatDateTime(playtest.endedAt)}</dd></>}
  </dl><SupportCode id={playtest.id} /></div>;
}

function CancelModal({ open, onOpenChange, playtest, accessToken, onCancelled, onTerminal }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  playtest: PlaytestStatus;
  accessToken: string;
  onCancelled: (status: PlaytestStatus) => void;
  /** 409 PLAYTEST_TERMINAL: someone else ended it first; re-read instead of showing a stale state. */
  onTerminal: () => void;
}) {
  const key = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PlaytestErrorView | null>(null);
  const started = playtest.status.toLowerCase() !== "created";

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await playtestApi.cancel(accessToken, playtest.id, key.keyFor({ playtestId: playtest.id, action: "cancel" }));
      key.done();
      onCancelled(result);
      onOpenChange(false);
    } catch (cause) {
      const view = describePlaytestError(cause);
      if (!outcomeIsUnknown(cause)) key.done();
      if (view.code === "PLAYTEST_TERMINAL") { onTerminal(); onOpenChange(false); } else setError(view);
    } finally {
      setBusy(false);
    }
  };

  return <Modal
    open={open}
    onOpenChange={(next) => { if (!busy) { onOpenChange(next); if (!next) setError(null); } }}
    title="Hủy lượt chạy thử này?"
    description="Lượt chạy thử sẽ dừng và không mở lại được."
    footer={<>
      <Button variant="quiet" onClick={() => onOpenChange(false)} disabled={busy}>Giữ lại</Button>
      <Button variant="danger" onClick={() => void confirm()} disabled={busy}>{busy ? "Đang hủy…" : "Hủy chạy thử"}</Button>
    </>}
  >
    <p className="ver-note">{started
      ? "Lượt chạy thử đã bắt đầu nên lượt dùng thử (nếu đã trừ) không được hoàn lại tự động. Mã QR đang mở sẽ bị thu hồi."
      : "Chưa bắt đầu chơi nên chưa trừ lượt dùng thử. Mã QR đang mở sẽ bị thu hồi."}</p>
    {error && <Alert tone="danger" title={error.title} className="pt-error"><ErrorLine error={error} /></Alert>}
  </Modal>;
}

function PlaytestSession({ accessToken, playtestId, canAct, version, onForget, onOpenVersion }: {
  accessToken: string;
  playtestId: string;
  canAct: boolean;
  version: PlaytestVersionRef;
  onForget: () => void;
  onOpenVersion?: (versionId: string) => void;
}) {
  const toast = useToast();
  const watch = usePlaytestStatus({ accessToken, playtestId });
  const [cancelOpen, setCancelOpen] = useState(false);
  const playtest = watch.status;
  const failure = watch.error !== undefined ? describePlaytestError(watch.error) : undefined;

  if (!playtest || watch.fatal) {
    if (failure) {
      return <Alert tone="danger" title={failure.title} action={<div className="ver-actions-row mt-3">
        <Button size="sm" variant="secondary" onClick={watch.refresh}>Thử lại</Button>
        <Button size="sm" variant="quiet" onClick={onForget}>Bỏ lượt chạy thử này</Button>
      </div>}><ErrorLine error={failure} /></Alert>;
    }
    return <SkeletonRows rows={4} label="Đang tải lượt chạy thử…" />;
  }

  const view = describeStatus(playtest);
  const terminal = isPlaytestTerminal(playtest.status);
  const foreign = playtest.id !== playtestId || playtest.scenarioVersionId !== version.id ||
    playtest.buildingId !== version.buildingId || playtest.revisionId !== version.revisionId;

  return <div className="ops-stack" data-testid="playtest-session">
    {failure && <Alert tone={watch.fatal ? "danger" : "warning"} title={watch.fatal ? failure.title : "Dữ liệu có thể đã cũ"} action={<Button size="sm" variant="secondary" className="mt-3" onClick={watch.refresh}>Tải lại</Button>}>
      {watch.fatal ? <ErrorLine error={failure} /> : <>Không làm mới được trạng thái lượt chạy thử; đang hiển thị lần đọc gần nhất và sẽ thử lại. <ErrorLine error={failure} /></>}
    </Alert>}
    {foreign && <Alert tone="warning" title="Lượt chạy thử này thuộc phiên bản khác" action={onOpenVersion ? <Button size="sm" variant="secondary" className="mt-3" onClick={() => onOpenVersion(playtest.scenarioVersionId)}>Mở phiên bản đó</Button> : undefined}>Lượt chạy thử này dùng gói của một phiên bản khác với phiên bản đang xem.</Alert>}

    <div className="pt-status" data-testid="playtest-status" data-status={playtest.status}>
      <div className="ver-actions-row">
        <StatusBadge tone={view.tone}>{view.label}</StatusBadge>
        <span className="ver-caption" style={{ margin: 0 }} aria-live="polite">{watch.watching ? "Đang theo dõi" : terminal ? "Đã dừng theo dõi" : ""}</span>
      </div>
      <p className="ver-note" style={{ marginTop: 6 }}>{view.detail}</p>
    </div>

    {playtest.status.toLowerCase() === "completed"
      ? <section className="pt-card" aria-labelledby="pt-result-title">
        <h3 id="pt-result-title" className="ver-section-title">Kết quả từ ứng dụng điện thoại</h3>
        <CompletionView completion={playtest.completion} />
        <RejectedEventsView rejected={playtest.rejectedEvents} />
      </section>
      : <RejectedEventsView rejected={playtest.rejectedEvents} />}

    {!foreign && !failure && <HandoffCard accessToken={accessToken} playtest={playtest} canAct={canAct} onIssued={watch.refresh} />}
    <Facts playtest={playtest} />

    <div className="ver-actions-row">
      {canAct && !foreign && !failure && canCancel(playtest) && <Button variant="quiet" onClick={() => setCancelOpen(true)}><Ban size={16} aria-hidden="true" />Hủy chạy thử</Button>}
      {!canAct && !terminal && <p className="ver-note">Chỉ tài khoản tổ chức của công trình mới hủy được lượt chạy thử.</p>}
      {!terminal && !canCancel(playtest) && <p className="ver-note">Lượt chạy thử này hiện không hủy được từ trang web.</p>}
      <Button variant="quiet" onClick={watch.refresh}><RefreshCw size={16} aria-hidden="true" />Tải lại trạng thái</Button>
      {terminal && <Button variant="secondary" onClick={onForget}><Play size={16} aria-hidden="true" />Tạo lượt chạy thử mới</Button>}
    </div>

    <CancelModal
      open={cancelOpen && !foreign && !failure}
      onOpenChange={setCancelOpen}
      playtest={playtest}
      accessToken={accessToken}
      onCancelled={(status) => { watch.apply(status); toast.notify({ tone: "info", title: "Đã hủy lượt chạy thử" }); }}
      onTerminal={() => { watch.refresh(); toast.notify({ tone: "warning", title: "Lượt chạy thử đã kết thúc", description: "Đã tải lại trạng thái mới nhất." }); }}
    />
  </div>;
}

/**
 * Prepare, follow and hand off one playtest of a scenario version. The playtest id lives in the caller's URL
 * (`?playtest=`), so a reload or another tab reopens it from `GET /api/playtests/{id}`; without it, the start view lists
 * the user's playtests of the scenario from the server so one started elsewhere can be reopened.
 * Web never redeems, starts, launches or consumes a grant: that is the Mobile session's job.
 */
export function PlaytestPanel({ accessToken, version, packageWatch, canPlaytest, playtestId, onPlaytestIdChange, buildHref, onOpenVersion }: {
  accessToken: string;
  version: PlaytestVersionRef;
  packageWatch: PlaytestPackageWatch;
  /** OrganizationUser only: PlatformAdmin is not a playtest actor (BE 403). */
  canPlaytest: boolean;
  /** `?playtest=` value; empty when none is open. */
  playtestId: string;
  onPlaytestIdChange: (id: string) => void;
  buildHref?: string;
  onOpenVersion?: (versionId: string) => void;
}) {
  const toast = useToast();
  const key = useIdempotencyKey();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<PlaytestErrorView | null>(null);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const missing = packageMissing(packageWatch.state);
  const validId = UUID.test(playtestId);
  // Only read while the start view is on screen: an open playtest is governed by its own recovery flags.
  const starting = canPlaytest && !(playtestId && validId);
  const availability = useAsyncData(
    `playtest-availability:${version.scenarioId}:${version.id}`,
    (signal) => playtestApi.availability(accessToken, version.scenarioId, version.id, signal),
    starting,
    { keepPrevious: false },
  );
  // Advisory pre-check: a server-listed blocker holds the button; wait for a positive server decision.
  const checking = starting && !availability.data && availability.error === undefined;
  const pin = packageWatch.state.kind === "succeeded" && packageWatch.state.qa === "passed" ? packageWatch.state.pin : undefined;
  const blockedByServer = !pin || !availability.data?.canCreate || availability.error !== undefined ||
    availability.data.scenarioVersionId !== version.id || !availability.data.packageReady;

  const create = async () => {
    if (!pin || busy || !canPlaytest || missing.length > 0 || checking || blockedByServer) return;
    setBusy(true);
    setError(null);
    try {
      const payload = { revisionId: version.revisionId, scenarioVersionId: version.id };
      const created = await playtestApi.prepare(accessToken, version.scenarioId, version.buildingId, payload, key.keyFor({ scenarioId: version.scenarioId, ...payload }));
      key.done();
      if (created.scenarioVersionId !== version.id || created.artifactId !== pin.artifactId ||
          created.validationRunId !== pin.validationRunId || created.buildTarget !== "Android" ||
          ![created.packageHash, created.manifestHash].every(hash => /^[a-f0-9]{64}$/i.test(hash))) {
        packageWatch.reload();
        availability.reload();
        toast.notify({ tone: "warning", title: "Gói đã thay đổi. Hãy kiểm tra lại trước khi mở mã QR." });
        return;
      }
      toast.notify({ tone: "success", title: "Đã chuẩn bị lượt chạy thử", description: "Chưa bắt đầu và chưa trừ lượt dùng thử." });
      onPlaytestIdChange(created.id);
    } catch (cause) {
      const view = describePlaytestError(cause);
      setError(view);
      if (!outcomeIsUnknown(cause)) key.done();
      if (view.retryAfterSeconds) setBlockedUntil(Date.now() + view.retryAfterSeconds * 1000);
      if (view.code === "PLAYTEST_PACKAGE_REQUIRED" || view.code === "RUNTIME_INCOMPATIBLE" || view.code === "DRAFT_SNAPSHOT_REQUIRED") packageWatch.reload();
      if (!outcomeIsUnknown(cause)) availability.reload();
    } finally {
      setBusy(false);
    }
  };

  const now = useNow(blockedUntil > 0);
  const retryLeft = blockedUntil > now;

  return <Panel
    title="Quét QR trên Android"
    description="Tùy chọn cho tổ chức đã có gói Android. Mở ứng dụng FET3D trên điện thoại để quét mã. Chơi thử 2D trên web không cần mã QR."
  >
    <div className="ops-stack">
      {!canPlaytest && <Alert tone="info" title="Chỉ tài khoản tổ chức chạy thử được">Tài khoản quản trị FET3D không tạo hay xem lượt chạy thử ở đây.</Alert>}

      {canPlaytest && playtestId && !validId && <Alert tone="warning" title="Đường dẫn chạy thử không hợp lệ" action={<Button size="sm" variant="secondary" className="mt-3" onClick={() => onPlaytestIdChange("")}>Bỏ mã này</Button>}>Đường dẫn bị sai hoặc thiếu. Bấm &quot;Bỏ mã này&quot; rồi tạo lượt chạy thử mới.</Alert>}

      {canPlaytest && playtestId && validId
        ? <PlaytestSession key={version.id + playtestId} accessToken={accessToken} playtestId={playtestId} canAct={canPlaytest} version={version} onForget={() => onPlaytestIdChange("")} onOpenVersion={onOpenVersion} />
        : canPlaytest && <>
          <PackageChecklist watch={packageWatch} availability={availability} buildHref={buildHref} />
          {error && <Alert tone="danger" title={error.title} className="pt-error"><ErrorLine error={error} /></Alert>}
          <div className="ver-actions-row">
            <Button onClick={() => void create()} disabled={busy || missing.length > 0 || retryLeft || checking || blockedByServer} data-testid="playtest-create">
              <FlaskConical size={16} aria-hidden="true" />{busy ? "Đang chuẩn bị…" : "Bắt đầu chạy thử"}
            </Button>
            {retryLeft && <StatusBadge tone="warning">Chờ rồi thử lại</StatusBadge>}
          </div>
          <p className="ver-caption">Bắt đầu chỉ chuẩn bị gói của phiên bản này; chưa trừ lượt dùng thử.</p>
          <PlaytestHistory accessToken={accessToken} scenarioId={version.scenarioId} versionId={version.id} onOpen={onPlaytestIdChange} />
        </>}
    </div>
  </Panel>;
}
