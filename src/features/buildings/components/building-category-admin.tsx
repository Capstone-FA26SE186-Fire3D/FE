"use client";

import { useState } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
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
  return <div className="ops-fieldset ops-stack" data-testid="building-category-row">
    <strong>{item.code} · phiên bản {item.version}</strong>
    <Field label="Tên hiển thị">{(props) => <Input {...props} maxLength={200} value={label} onChange={(event) => setLabel(event.target.value)} />}</Field>
    <label><input type="checkbox" checked={active} disabled={busy} onChange={(event) => setActive(event.target.checked)} /> Đang sử dụng</label>
    <p className="ops-field-hint">Quy tắc đã gắn: {item.ruleKey}. Ánh xạ quy tắc của mã hiện có được giữ cố định.</p>
    {error !== undefined && <Alert tone="warning" title="Chưa lưu được danh mục">{describeApiError(error, "Danh mục có thể đã thay đổi. Tải lại và đối chiếu trước khi lưu.")}</Alert>}
    <div><Button disabled={busy || !label.trim() || !item.etag || (label === item.label && active === item.isActive)} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu danh mục"}</Button></div>
  </div>;
}

export function BuildingCategoryAdmin({ accessToken }: { accessToken: string }) {
  const catalog = useAsyncData(`admin-building-categories:${accessToken}`, (signal) => buildingsApi.categories(accessToken, true, signal), true, { keepPrevious: false });
  return <section className="ops-stack" aria-label="Danh mục loại công trình">
    <h2>Danh mục loại công trình</h2>
    <p>Đổi nhãn và trạng thái hiển thị. Quy tắc hỗ trợ: {catalog.data?.allowedRuleKeys.join(", ") ?? "Đang tải…"}.</p>
    <div><Button variant="secondary" onClick={catalog.reload}>Tải lại danh mục</Button></div>
    {catalog.error !== undefined && <Alert tone="warning" title="Không tải được danh mục">{describeApiError(catalog.error, "Hãy tải lại.")}</Alert>}
    {(catalog.data?.items ?? []).map((item) => <CategoryRow key={`${accessToken}:${item.code}:${item.etag}`} item={item} accessToken={accessToken} onSaved={catalog.reload} />)}
  </section>;
}
