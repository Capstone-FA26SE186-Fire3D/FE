"use client";

import { CircleCheck, CircleDot, CircleX, ClipboardList, Gamepad2, PenLine, Plus, RefreshCw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useAuthSession } from "@/features/auth/auth-session";
import { scenarioVersionsApi } from "@/features/scenarios/versions-api";
import type { ReleaseSummary } from "@/features/scenarios/version-types";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useIdempotencyKey } from "@/api/idempotency";
import { invalidateAsyncData, useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/toast";
import { routes } from "@/configs/routes";
import { ModelPicture } from "@/features/model-thumbnails/model-picture";
import { locateScenario } from "@/features/scenarios/scenario-place";
import { buildingsApi } from "../api";
import { describeApiError } from "../format";

const shortDate = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
import type { ScenarioSummary } from "@/features/scenarios/types";

const PAGE_SIZE = 20;

const REVIEW: Record<string, { label: string; tone: "success" | "warning" | "danger" }> = {
  approved: { label: "Đạt thẩm định", tone: "success" },
  submitted: { label: "Chờ thẩm định", tone: "warning" },
  rejected: { label: "Chưa đạt thẩm định", tone: "danger" },
};
const STATE_ICON = { success: CircleCheck, warning: TriangleAlert, danger: CircleX, info: CircleDot } as const;

function StateLine({ tone, href, children }: { tone: keyof typeof STATE_ICON; href: string; children: ReactNode }) {
  const Icon = STATE_ICON[tone];
  return <Link href={href} prefetch={false} className="scn-state" data-tone={tone}><Icon size={16} aria-hidden="true" />{children}</Link>;
}

/** One scenario: its storey drawn from the IFC model, its name, the newest and the published versions, and one next action. */
function ScenarioRow({ accessToken, scenario, href, published, canPreview }: {
  accessToken: string; scenario: ScenarioSummary; href: string; published: ReleaseSummary[]; canPreview: boolean;
}) {
  const versions = useAsyncData(`scenario-versions:${scenario.id}`, (signal) =>
    scenarioVersionsApi.listVersions(accessToken, scenario.id, 1, 1, signal), true,
    { scope: accessToken, tags: [`scenario-list:${scenario.buildingId}`] });
  const first = versions.data?.items[0];
  const latest = first && first.scenarioId === scenario.id && first.buildingId === scenario.buildingId && first.id && first.versionNumber ? first : undefined;
  const draftOnly = versions.data?.totalCount === 0 && !first && !published.length;
  const review = REVIEW[latest?.reviewStatus?.toLowerCase() ?? ""];
  const target = (id: string) => `${href}/versions?version=${encodeURIComponent(id)}`;
  return <div className="scn-row">
    {versions.data ? <ModelPicture key={latest?.id ?? "draft"} className="scn-picture" name={`scenario:${scenario.id}:${latest?.id ?? "draft"}`} locate={(signal) => locateScenario(accessToken, scenario, latest?.id ?? null, signal)} />
      : <span className="scn-picture" aria-hidden="true" />}
    <div className="scn-text">
      <Link href={`${href}/versions`} prefetch={false} className="scn-name">{scenario.name}</Link>
      {versions.error !== undefined ? <Button size="sm" variant="secondary" onClick={versions.reload}>Tải lại phiên bản</Button>
        : !versions.data ? <span className="ops-muted">Đang tải…</span>
        : draftOnly ? <span className="scn-state"><PenLine size={16} aria-hidden="true" />Bản nháp · tạo ngày {shortDate.format(new Date(scenario.createdAt))}</span>
        : <>
          {latest && !published.some((item) => item.scenarioVersionId === latest.id) && <StateLine tone={review?.tone ?? "info"} href={target(latest.id)}>v{latest.versionNumber} · {review?.label ?? "Mới nhất"}</StateLine>}
          {published.map((item) => <StateLine key={item.scenarioVersionId} tone="success" href={target(item.scenarioVersionId) + (canPreview ? "&tab=preview" : "")}>v{item.versionNumber} · Đã phát hành</StateLine>)}
          {!latest && <Link href={`${href}/versions`} className="scn-state">Xem phiên bản</Link>}
        </>}
    </div>
    {draftOnly && <Button asChild variant="secondary" size="sm"><Link href={href} prefetch={false}>Tiếp tục soạn</Link></Button>}
    {latest && canPreview && <Button asChild size="sm" variant="secondary"><Link prefetch={false} href={target(latest.id) + "&tab=preview"}><Gamepad2 size={16} aria-hidden="true" />Chơi thử v{latest.versionNumber}</Link></Button>}
  </div>;
}

/**
 * Table of the building's scenarios (click → versions) and a "Tạo kịch bản" modal (name only — that is
 * all the API takes). `?create=1` (from ⌘K) opens the modal. The 3D editor lives at `/workspace/buildings/[id]/scenarios/[scenarioId]`.
 */
export function ScenariosPanel({ accessToken, buildingId, revisionLabel, scenarios, onChanged, openCreate, onCreateHandled }: {
  accessToken: string;
  buildingId: string;
  revisionLabel?: string;
  scenarios: { data: { items: ScenarioSummary[]; totalCount: number } | undefined; error: unknown; loading: boolean; reload: () => void; page: number; setPage: (page: number) => void };
  onChanged: () => void;
  /** Open the create modal on mount (deep link). */
  openCreate?: boolean;
  onCreateHandled?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const key = useIdempotencyKey();
  const busy = useRef(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fieldError, setFieldError] = useState("");
  const { data, loading } = scenarios;
  const items = data?.items ?? [];
  const { user } = useAuthSession();
  const releases = useAsyncData(`building-published:${buildingId}`, (signal) =>
    scenarioVersionsApi.listReleases(accessToken, { buildingId, status: "Published" }, 1, 100, signal),
    items.length > 0, { scope: accessToken + ":" + buildingId, tags: [`scenario-list:${buildingId}`] });
  const published = new Map<string, ReleaseSummary>();
  for (const release of releases.data?.items ?? []) {
    if (release.buildingId === buildingId && release.status?.toLowerCase() === "published" && release.scenarioVersionId && release.versionNumber)
      published.set(release.scenarioVersionId, release);
  }

  // A deep link (?create=1) opens the modal without a state round-trip; closing it clears the param through the parent.
  const modalOpen = open || Boolean(openCreate);
  const closeModal = () => { setOpen(false); if (openCreate) onCreateHandled?.(); };

  const editorHref = (scenario: ScenarioSummary) => `${routes.workspaceBuildings}/${buildingId}/scenarios/${scenario.id}`;

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    const trimmed = name.trim();
    if (!trimmed) { setFieldError("Nhập tên kịch bản."); return; }
    if (trimmed.length > 200) { setFieldError("Tên kịch bản tối đa 200 ký tự."); return; }
    setFieldError("");
    busy.current = true;
    setSaving(true);
    setError("");
    try {
      // Same name → same key: a double click or a retry after a lost response replays the first create.
      const created = await buildingsApi.createScenario(accessToken, { buildingId, name: trimmed }, key.keyFor({ buildingId, name: trimmed }));
      key.done();
      setName("");
      closeModal();
      toast.notify({ tone: "success", title: "Đã tạo kịch bản", description: trimmed });
      onChanged();
      router.push(`${routes.workspaceBuildings}/${buildingId}/scenarios/${created.id}`);
    } catch (cause) {
      setError(describeApiError(cause, "Không thể tạo kịch bản. Tên bạn nhập vẫn được giữ lại; thử lại sẽ không tạo bản trùng."));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const columns: DataColumn<ScenarioSummary>[] = [
    { key: "name", header: "Kịch bản", primary: true, render: (scenario) => <ScenarioRow key={scenario.id}
        accessToken={accessToken} scenario={scenario} href={editorHref(scenario)} canPreview={user?.role === 1}
        published={[...published.values()].filter(item => item.scenarioId === scenario.id)} /> },
  ];

  return <div className="ops-stack">
    {releases.error !== undefined && <Alert tone="warning" title="Chưa tải được trạng thái phát hành" action={<Button size="sm" variant="secondary" onClick={releases.reload}>Thử lại</Button>}>Bạn vẫn có thể xem các phiên bản đã lưu.</Alert>}
    {releases.data && releases.data.totalCount > releases.data.items.length && <p className="ops-muted">Chỉ hiển thị các bản phát hành gần nhất. Mở từng phiên bản để kiểm tra chi tiết.</p>}
    {scenarios.error !== undefined && <Alert tone="danger" title="Không tải được danh sách kịch bản" action={<Button size="sm" variant="secondary" className="mt-3" onClick={scenarios.reload}>Thử lại</Button>}>{describeApiError(scenarios.error, "Hãy thử lại sau.")}</Alert>}
    <DataTable<ScenarioSummary>
      data-testid="scenarios-table"
      caption="Danh sách kịch bản"
      columns={columns}
      rows={items}
      rowKey={(scenario) => scenario.id}
      className="scn-table"
      onRowClick={(scenario) => router.push(editorHref(scenario) + "/versions")}
      rowMenu={(scenario) => [{ label: "Mở trình soạn", icon: PenLine, onSelect: () => router.push(editorHref(scenario)) }]}
      toolbar={<>
        <div className="scn-count"><h2>{data ? `${data.totalCount} kịch bản` : "Kịch bản"}</h2>{revisionLabel && <p>IFC đang xem {revisionLabel}</p>}</div>
        <Button variant="quiet" size="sm" onClick={() => { scenarios.reload(); invalidateAsyncData(`scenario-list:${buildingId}`); }} disabled={loading}><RefreshCw size={14} aria-hidden="true" />Tải lại</Button>
        <Button onClick={() => { setError(""); setFieldError(""); setOpen(true); }} data-testid="scenario-create"><Plus size={16} aria-hidden="true" />Tạo kịch bản</Button>
      </>}
      loading={loading && !data}
      empty={<EmptyState icon={ClipboardList} title="Chưa có kịch bản" description="Tạo kịch bản đầu tiên cho công trình này rồi mở trình soạn để đặt điểm xuất phát, nguồn cháy và đường thoát." />}
      pagination={(data?.totalCount ?? 0) > PAGE_SIZE ? { page: scenarios.page, pageSize: PAGE_SIZE, totalCount: data?.totalCount ?? 0, onPageChange: scenarios.setPage } : undefined}
    />

    <Modal open={modalOpen} onOpenChange={(next) => { if (!saving && !next) closeModal(); }} size="sm" title="Tạo kịch bản" description="Đặt tên; điểm xuất phát, nguồn lửa và đường thoát được đặt trong trình soạn ngay sau đó."
      footer={<><Button type="button" variant="ghost" onClick={closeModal} disabled={saving}>Hủy</Button><SubmitButton type="submit" form="scenario-create-form" state={saving ? "busy" : "idle"}>Tạo và mở trình soạn</SubmitButton></>}>
      <form id="scenario-create-form" onSubmit={(event) => void create(event)} noValidate className="ops-stack">
        <Field label="Tên kịch bản" required error={fieldError || undefined}>{(p) => <Input {...p} value={name} maxLength={220} autoFocus placeholder="Thoát hiểm tầng 1" onChange={(event) => setName(event.target.value)} />}</Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </form>
    </Modal>
  </div>;
}
