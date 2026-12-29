"use client";

import { Building2, ChevronRight, Moon, Plus, School, Sun } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useAsyncData } from "@/api/use-async-data";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TableSearch } from "@/components/ui/data-table";
import { RowMenu, type RowMenuItem } from "@/components/ui/dropdown-menu";
import { LoadingBlock } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { SubTabs } from "@/components/ui/sub-tabs";
import { buildingsApi } from "@/features/buildings/api";
import type { BuildingCategory } from "@/features/buildings/types";
import type { LibraryItem } from "@/features/library/types";
import { WORKING_HOURS, type WorkingHours } from "@/features/scenario-editor/v1/contract";
import { stripAccents } from "@/utils/strip-accents";
import { loadTemplates, templateHours, categoryForTemplate } from "../template-catalog";
import { NewItemModal, type TemplateTarget } from "./new-item-modal";
import "./template-groups.css";

type Actions = { onOpen: (id: string) => void; menu: (item: LibraryItem) => RowMenuItem[] };
type Group = { label: string; category?: BuildingCategory; items: LibraryItem[] };

export function TemplateGroups({ token, revision, active, filter, onChanged, text, onSearch, ...actions }: Actions & {
  text: string; onSearch: (value: string) => void;
  token: string; revision: number; active?: boolean; filter: ReactNode; onChanged: () => void;
}) {
  const [target, setTarget] = useState<TemplateTarget | null>(null);
  const query = useAsyncData(`templates:${active}:${revision}`, signal => loadTemplates(token, signal, active),
    true, { scope: JSON.stringify([token, active]) });
  const catalog = useAsyncData(`template-categories:${revision}`, signal => buildingsApi.categories(token, true, signal),
    true, { scope: token });
  const groups: Group[] = (catalog.data?.items ?? []).map(category => ({ label: category.label, category, items: [] }));
  const other: Group = { label: "Chưa phân loại", items: [] };
  for (const item of query.data ?? []) {
    const name = item.latestPublished?.name ?? item.versions[0]?.name ?? "";
    if (!stripAccents(name + " " + item.code).includes(stripAccents(text.trim()))) continue;
    const code = categoryForTemplate(item, catalog.data);
    const group = code ? groups.find(g => g.category?.code === code) : undefined;
    (group ?? other).items.push(item);
  }
  if (other.items.length) groups.push(other);
  const visible = groups.filter(group => group.items.length || (!text && active === true));
  const close = () => { setTarget(null); onChanged(); };
  return <div className="ops-stack">
    <div className="tpl-controls">
      <TableSearch value={text} label="Tìm kịch bản mẫu" placeholder="Tìm theo tên hoặc mã mẫu" onChange={onSearch} />
      {filter}
    </div>
    {catalog.error !== undefined && <Alert tone="warning" title="Chưa tải được loại công trình" action={<Button variant="secondary" onClick={catalog.reload}>Thử lại</Button>}>Các mẫu tạm hiển thị chung.</Alert>}
    {query.error !== undefined ? <Alert tone="warning" title="Chưa tải được kịch bản mẫu" action={<Button variant="secondary" onClick={query.reload}>Thử lại</Button>}>Kiểm tra kết nối rồi thử lại.</Alert>
      : (query.loading && !query.data) || (catalog.loading && !catalog.data) ? <LoadingBlock label="Đang tải kịch bản mẫu…" />
      : visible.length === 0 ? <p>Không có kịch bản mẫu khớp bộ lọc.</p>
      : visible.map(group => <TemplateGroup key={(group.category?.code ?? "other") + ":" + Boolean(text)} group={group} {...actions}
        onCreate={active !== false ? setTarget : undefined} />)}
    {target && <NewItemModal accessToken={token} initialKind="ScenarioTemplate" template={target} onClose={close} onCreated={close} onChanged={onChanged} />}
  </div>;
}

function TemplateGroup({ group, onOpen, menu, onCreate }: Actions & {
  group: Group; onCreate?: (target: TemplateTarget) => void;
}) {
  const { category, items, label } = group;
  const [slot, setSlot] = useState("");
  const byHours = (hours: WorkingHours | null) => items.filter(item => templateHours(item.latestPublished) === hours);
  const buckets = { InHours: byHours("InHours"), OffHours: byHours("OffHours"), unknown: byHours(null) };
  const fallback = buckets.InHours.length || !items.length ? "InHours" : buckets.OffHours.length ? "OffHours" : "unknown";
  const current = slot === "InHours" || slot === "OffHours" || (slot === "unknown" && buckets.unknown.length) ? slot : fallback;
  const Icon = category?.ruleKey === "School" ? School : Building2;
  return <section className="tpl-group" aria-label={label}>
    <header>
      <h2><Icon size={20} aria-hidden />{label}<span>{items.length} mẫu</span></h2>
      {category && <div className="tpl-actions">
        {onCreate && current !== "unknown" && <Button variant="secondary" size="sm" onClick={() => onCreate({ ...category, hours: current })}>
          <Plus size={16} aria-hidden />Tạo mẫu {current === "InHours" ? "trong giờ" : "ngoài giờ"}
        </Button>}
      </div>}
    </header>
    <SubTabs label={`Khung giờ · ${label}`} value={current} onValueChange={setSlot} size="sm" items={[
      ...WORKING_HOURS.map(value => ({ value, label: value === "InHours" ? "Trong giờ" : "Ngoài giờ", count: buckets[value].length })),
      ...(buckets.unknown.length ? [{ value: "unknown", label: "Nháp / chưa rõ giờ", count: buckets.unknown.length }] : []),
    ]} />
    {buckets[current].length === 0 && <p className="tpl-empty">Chưa có mẫu trong khung giờ này.</p>}
    {buckets[current].map(item => {
      const version = item.latestPublished;
      const status = !item.isActive ? "Ngừng dùng" : version ? "Đã xuất bản" : "Chưa xuất bản";
      const TimeIcon = current === "InHours" ? Sun : Moon;
      return <div className="tpl-row" key={item.id}>
        <button onClick={() => onOpen(item.id)}>
          {current !== "unknown" && <TimeIcon size={17} aria-hidden />}
          <span>{version?.name ?? item.versions[0]?.name ?? item.code}</span>
          {version && <small>v{version.versionNumber}</small>}
          <StatusBadge tone={item.isActive && version ? "success" : "neutral"}>{status}</StatusBadge>
          <ChevronRight size={16} aria-hidden />
        </button>
        <RowMenu items={menu(item)} label={`Thao tác · ${version?.name ?? item.code}`} />
      </div>;
    })}
  </section>;
}
