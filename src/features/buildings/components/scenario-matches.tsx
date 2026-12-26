"use client";

import { ClipboardList } from "lucide-react";
import Link from "next/link";
import { useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { routes } from "@/configs/routes";
import type { ScenarioSummary } from "@/features/scenarios/types";
import { stripAccents } from "@/utils/strip-accents";
import { buildingsApi } from "../api";

const MAX_BUILDINGS = 100;
const PARALLEL_READS = 4;
const MAX_SHOWN = 8;

type Entry = ScenarioSummary & { buildingName: string; plain: string };
type Index = { entries: Entry[]; /** Some scenarios are missing: a list was longer than one page, or could not be read. */ partial: boolean };

/** The API has no scenario search, so the names are read once, building by building, a few at a time. */
async function readScenarioNames(accessToken: string, signal: AbortSignal): Promise<Index> {
  const buildings = await buildingsApi.list(accessToken, { page: 1, pageSize: MAX_BUILDINGS, isActive: true }, signal);
  const entries: Entry[] = [];
  let partial = buildings.totalCount > buildings.items.length;
  const waiting = [...buildings.items];
  const reader = async () => {
    for (let building = waiting.shift(); building; building = waiting.shift()) {
      const { id, name } = building;
      try {
        const page = await buildingsApi.listScenarios(accessToken, id, 1, 100, signal);
        if (page.totalCount > page.items.length) partial = true;
        for (const item of page.items) entries.push({ ...item, buildingId: id, buildingName: name, plain: stripAccents(item.name) });
      } catch (cause) {
        if (signal.aborted) throw cause;
        partial = true;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_READS }, reader));
  return { entries: entries.sort((a, b) => a.name.localeCompare(b.name, "vi")), partial };
}

/** Scenarios of the whole organization whose name matches the search box above the building table. */
export function ScenarioMatches({ accessToken, query }: { accessToken: string; query: string }) {
  const text = stripAccents(query.trim());
  const index = useAsyncData(`scenario-names:${accessToken}`, (signal) => readScenarioNames(accessToken, signal), text.length >= 2, { scope: accessToken });
  if (text.length < 2) return null;
  const found = index.data?.entries.filter((entry) => entry.plain.includes(text)) ?? [];
  return <section className="bd-matches" aria-label="Kịch bản tìm thấy" data-testid="scenario-matches">
    {index.error !== undefined ? <p>Chưa tìm được trong kịch bản. <Button type="button" size="sm" variant="quiet" onClick={index.reload}>Thử lại</Button></p>
      : !index.data ? <p role="status">Đang tìm trong kịch bản…</p>
      : <>
        <p role="status">{found.length ? `${found.length} kịch bản` : "Không có kịch bản nào khớp."}{index.data.partial && " · Chưa đọc được hết kịch bản, kết quả có thể thiếu."}</p>
        {found.length > 0 && <ul>{found.slice(0, MAX_SHOWN).map((entry) => <li key={entry.id}>
          <Link href={`${routes.workspaceBuildings}/${entry.buildingId}/scenarios/${entry.id}/versions`} prefetch={false}><ClipboardList size={16} aria-hidden="true" /><span>{entry.name}</span><small>{entry.buildingName}</small></Link>
        </li>)}</ul>}
        {found.length > MAX_SHOWN && <p>Còn {found.length - MAX_SHOWN} kịch bản khác, hãy gõ thêm để thu hẹp.</p>}
      </>}
  </section>;
}
