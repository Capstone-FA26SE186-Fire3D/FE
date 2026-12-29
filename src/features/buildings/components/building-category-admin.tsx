"use client";

import { Building2, Moon, Plus, School, RefreshCw, Sun } from "lucide-react";
import { useState } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { useAuthSession } from "@/features/auth/auth-session";
import { LoadingBlock } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { useToast } from "@/components/ui/toast";
import { buildingTypeLabel } from "../data/building-types";
import "@/assets/styles/ops-v2.css";
import "../building-form.css";
import { buildingsApi } from "../api";
import { blockerTexts, groupText } from "../category-form-model";
import { describeApiError } from "../format";
import type { BuildingCategory } from "../types";
import { NewItemModal, type TemplateTarget } from "@/features/admin-library/components/new-item-modal";
import { loadTemplates, templateCounts } from "@/features/admin-library/template-catalog";
import type { TemplateCounts } from "../types";
import { CategoryFormDialog } from "./category-form-dialog";

/** Review state of one category: the rules in force, the version waiting or refused, and what still blocks using it. */
function CategoryReviewInfo({ item, detailed, onEdit }: { detailed: boolean; item: BuildingCategory; onEdit: () => void }) {
  const { approved, latest } = item;
  const pending = latest?.status === "Submitted";
  const rejected = latest?.status === "Rejected";
  const shown = approved ?? latest;
  const blockers = item.isActive ? [] : blockerTexts({ activationBlockers: item.activationBlockers?.filter(code =>
    (!pending || code !== "NotApproved") && (!detailed || (code !== "MissingInHoursTemplate" && code !== "MissingOffHoursTemplate"))) });
  return <div className="bd-category-review">
    <div>
      {shown && <p><strong>{approved ? "Đang áp dụng" : "Đề xuất"}, phiên bản {shown.number}:</strong> Nhóm 1 {groupText(shown.rules, "group1").toLowerCase()}; Nhóm 2 {groupText(shown.rules, "group2").toLowerCase()}. {shown.rules.legal.document}, {shown.rules.legal.section}.</p>}
      {pending && <p>Phiên bản {latest.number} đang chờ Chuyên viên PCCC duyệt.</p>}
      {rejected && <p className="bd-category-rejected"><strong>Phiên bản {latest.number} chưa đạt:</strong> {latest.reason || "Không có lý do được lưu."}</p>}
      {blockers.length > 0 && <p>{blockers.join(" ")}</p>}
    </div>
    {!pending && <Button variant="secondary" onClick={onEdit}>{rejected ? "Sửa và gửi lại" : "Gửi phiên bản mới"}</Button>}
  </div>;
}

type CoverageProps = { item: BuildingCategory; counts?: TemplateCounts; automatic: boolean; onCreate: (target: TemplateTarget) => void };
function TemplateCoverage({ item, counts, automatic, onCreate }: CoverageProps) {
  const day = counts?.inHours;
  const night = counts?.offHours;
  const missing = day === 0 && night === 0 ? "Thiếu cả hai khung giờ" : day === 0 ? "Thiếu trong giờ" : night === 0 ? "Thiếu ngoài giờ" : "";
  const hours = day === 0 && night ? "InHours" : night === 0 && day ? "OffHours" : undefined;
  return <section className="bd-template-summary" aria-label={`Kịch bản mẫu · ${item.label}`}>
    <strong>Kịch bản mẫu</strong>
    <span><Sun size={16} aria-hidden />Trong giờ <b>{day ?? "—"}</b></span>
    <span><Moon size={16} aria-hidden />Ngoài giờ <b>{night ?? "—"}</b></span>
    {counts ? <StatusBadge tone={!automatic ? "neutral" : missing ? "warning" : "success"}>
      {automatic ? missing || "Đủ hai khung giờ" : "Tham khảo"}
    </StatusBadge> : <span>Chưa có thống kê</span>}
    <Button variant="secondary" size="sm" onClick={() => onCreate({ code: item.code, hours })}>
      <Plus size={16} aria-hidden />{missing ? "Bổ sung mẫu" : "Tạo mẫu"}
    </Button>
  </section>;
}

function CategoryRow({ accessToken, reviewed, onSaved, onEdit, ...coverage }: CoverageProps & {
  accessToken: string; reviewed: boolean; onSaved: () => void; onEdit: () => void;
}) {
  const { item } = coverage;
  const [label, setLabel] = useState(item.label);
  const [active, setActive] = useState(item.isActive);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const save = async () => {
    if (busy || !label.trim() || !item.etag) return;
    setBusy(true); setError(undefined);
    try { await buildingsApi.updateCategory(accessToken, item.code, { label: label.trim(), isActive: active, ruleKey: item.ruleKey }, item.etag); onSaved(); }
    catch (cause) { setError(cause); }
    finally { setBusy(false); }
  };
  const Icon = item.ruleKey === "School" ? School : Building2;
  // Turning on needs every condition met; turning off is always allowed.
  const locked = reviewed && !item.isActive && ((item.activationBlockers?.length ?? 0) > 0 ||
    (coverage.automatic && !item.ruleKey && (!coverage.counts?.inHours || !coverage.counts.offHours)));
  const changed = label.trim() !== item.label || active !== item.isActive;
  return <li className="bd-category" data-testid="building-category-row">
    <div className="bd-category-name">
      <span className="bd-category-icon"><Icon size={20} aria-hidden="true" /></span>
      <div>
        <h2>{item.label}</h2>
        {!reviewed && <p>Nhóm nguy cơ tính theo loại {buildingTypeLabel(item.ruleKey).toLowerCase() || item.ruleKey}</p>}
        <StatusBadge tone={item.isActive ? "success" : "neutral"}>{item.isActive ? "Đang dùng" : "Đang ẩn"}</StatusBadge>
      </div>
    </div>
    <div className="bd-category-edit">
      <Field label="Tên hiển thị">{(props) => <Input {...props} disabled={busy} maxLength={200} value={label} onChange={(event) => setLabel(event.target.value)} />}</Field>
      <label className="bd-category-active"><input type="checkbox" className="ops-check" checked={active} disabled={busy || locked} onChange={(event) => setActive(event.target.checked)} /> Cho phép chọn khi tạo công trình</label>
    </div>
    <Button variant={changed ? "primary" : "secondary"} disabled={busy || !label.trim() || !item.etag || !changed} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu danh mục"}</Button>
    {reviewed && <TemplateCoverage {...coverage} />}
    {reviewed && <CategoryReviewInfo item={item} detailed={coverage.automatic && Boolean(coverage.counts)} onEdit={onEdit} />}
    {error !== undefined && <div className="bd-category-error"><Alert tone="warning" title="Chưa lưu được danh mục">{describeApiError(error, "Danh mục có thể đã thay đổi. Tải lại và đối chiếu trước khi lưu.")}</Alert></div>}
  </li>;
}

export function BuildingCategoryAdmin() {
  const { ready, user, accessToken } = useAuthSession();
  if (!ready) return <LoadingBlock label="Đang kiểm tra phiên đăng nhập…" />;
  if (!accessToken || user?.role !== 0) return <Alert tone="danger" title="Không có quyền truy cập">Chỉ quản trị FET3D có thể quản lý loại công trình.</Alert>;
  return <Catalog key={accessToken} accessToken={accessToken} />;
}

function Catalog({ accessToken }: { accessToken: string }) {
  const catalog = useAsyncData("admin-building-categories", (signal) => buildingsApi.categories(accessToken, true, signal), true, { scope: accessToken, keepPrevious: false });
  const toast = useToast();
  const [dialog, setDialog] = useState<{ item?: BuildingCategory } | null>(null);
  const reviewed = catalog.data?.supportsReview === true;
  const [target, setTarget] = useState<TemplateTarget | null>(null);
  const automatic = catalog.data?.supportsTemplateCategories === true;
  const legacy = useAsyncData("category-template-estimates", signal => loadTemplates(accessToken, signal, true),
    reviewed && !automatic, { scope: accessToken });
  const totals = catalog.data && templateCounts(catalog.data, legacy.data);
  const refresh = () => {
    catalog.reload();
    if (!automatic) legacy.reload();
  };
  const closeTemplate = () => { setTarget(null); refresh(); };
  const sent = (label: string) => {
    setDialog(null);
    toast.notify({ tone: "success", title: "Đã gửi Chuyên viên PCCC duyệt", description: label });
    catalog.reload();
  };
  return <div className="ops-stack">
    <header className="ops-page-header">
      <div>
        <p className="ops-eyebrow">Quản lý hệ thống</p>
        <h1>Loại công trình</h1>
        <p>Chọn các loại công trình mà tổ chức được phép tạo. {reviewed ? "Sau khi gửi thẩm định, bạn có thể soạn kịch bản trong Thư viện mẫu hoặc bổ sung trực tiếp tại đây." : "Đổi tên hiển thị vẫn giữ nguyên quy tắc phân nhóm nguy cơ."}</p>
      </div>
      <div className="bd-category-actions">
        <Button variant="secondary" onClick={refresh} disabled={catalog.loading}><RefreshCw size={16} aria-hidden />Tải lại danh mục</Button>
        {reviewed && <Button onClick={() => setDialog({})}><Plus size={16} aria-hidden />Thêm loại công trình</Button>}
      </div>
    </header>
    {reviewed && !automatic && <Alert tone="info" title="Thống kê tham khảo">
      Máy chủ chưa tự liên kết mẫu với loại công trình. Số liệu dưới đây dựa trên mã mẫu và chưa dùng để bật loại.
    </Alert>}
    {reviewed && !automatic && legacy.error !== undefined && <Alert tone="warning" title="Không tải được số mẫu"
      action={<Button variant="secondary" onClick={legacy.reload}>Thử lại</Button>}>Bạn vẫn có thể xem danh mục.</Alert>}
    {catalog.loading && !catalog.data && <LoadingBlock label="Đang tải loại công trình…" />}
    {catalog.error !== undefined && <Alert tone="warning" title="Không tải được danh mục">{describeApiError(catalog.error, "Hãy tải lại.")}</Alert>}
    {catalog.data && catalog.data.items.length > 0 && <ul className="bd-category-list" aria-label="Danh mục loại công trình">
      {catalog.data.items.map(item => <CategoryRow key={item.code + ":" + item.etag} item={item} accessToken={accessToken} reviewed={reviewed} onSaved={catalog.reload} onEdit={() => setDialog({ item })} counts={totals?.get(item.code)} automatic={automatic} onCreate={setTarget} />)}
    </ul>}
    {target && <NewItemModal accessToken={accessToken} initialKind="ScenarioTemplate" template={target}
      onCreated={closeTemplate} onClose={closeTemplate} onChanged={refresh} />}
    {dialog && <CategoryFormDialog item={dialog.item} accessToken={accessToken} onClose={() => setDialog(null)} onSent={sent} />}
  </div>;
}
