"use client";

import { Building2, School, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { useAuthSession } from "@/features/auth/auth-session";
import { LoadingBlock } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { buildingTypeLabel } from "../data/building-types";
import "@/assets/styles/ops-v2.css";
import "../building-form.css";
import { buildingsApi } from "../api";
import { describeApiError } from "../format";
import type { BuildingCategory } from "../types";

function CategoryRow({ item, accessToken, onSaved }: { item: BuildingCategory; accessToken: string; onSaved: () => void }) {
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
  const changed = label.trim() !== item.label || active !== item.isActive;
  return <li className="bd-category" data-testid="building-category-row">
    <div className="bd-category-name">
      <span className="bd-category-icon"><Icon size={20} aria-hidden="true" /></span>
      <div>
        <h2>{item.label}</h2>
        <p>Nhóm nguy cơ tính theo loại {buildingTypeLabel(item.ruleKey).toLowerCase() || item.ruleKey}</p>
        <StatusBadge tone={item.isActive ? "success" : "neutral"}>{item.isActive ? "Đang dùng" : "Đang ẩn"}</StatusBadge>
      </div>
    </div>
    <div className="bd-category-edit">
      <Field label="Tên hiển thị">{(props) => <Input {...props} disabled={busy} maxLength={200} value={label} onChange={(event) => setLabel(event.target.value)} />}</Field>
      <label className="bd-category-active"><input type="checkbox" className="ops-check" checked={active} disabled={busy} onChange={(event) => setActive(event.target.checked)} /> Cho phép chọn khi tạo công trình</label>
    </div>
    <Button variant={changed ? "primary" : "secondary"} disabled={busy || !label.trim() || !item.etag || !changed} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu danh mục"}</Button>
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
  return <div className="ops-stack">
    <header className="ops-page-header">
      <div>
        <p className="ops-eyebrow">Quản lý hệ thống</p>
        <h1>Loại công trình</h1>
        <p>Chọn các loại công trình mà tổ chức được phép tạo. Đổi tên hiển thị vẫn giữ nguyên quy tắc phân nhóm nguy cơ.</p>
      </div>
      <Button variant="secondary" onClick={catalog.reload} disabled={catalog.loading}><RefreshCw size={16} aria-hidden />Tải lại danh mục</Button>
    </header>
    {catalog.loading && !catalog.data && <LoadingBlock label="Đang tải loại công trình…" />}
    {catalog.error !== undefined && <Alert tone="warning" title="Không tải được danh mục">{describeApiError(catalog.error, "Hãy tải lại.")}</Alert>}
    {catalog.data && catalog.data.items.length > 0 && <ul className="bd-category-list" aria-label="Danh mục loại công trình">
      {catalog.data.items.map(item => <CategoryRow key={item.code + ":" + item.etag} item={item} accessToken={accessToken} onSaved={catalog.reload} />)}
    </ul>}
  </div>;
}
