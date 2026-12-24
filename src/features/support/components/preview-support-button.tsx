"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { ScenarioVersionDetail } from "@/features/scenarios/version-types";
import type { FloorMapErrorCode } from "@/features/scenarios/web-preview/load";

const CreateTicketModal = dynamic(() => import("./organization-support").then(m => m.CreateTicketModal), {
  ssr: false,
  loading: () => <span role="status">Đang mở yêu cầu hỗ trợ…</span>,
});

type PreviewContext = Pick<ScenarioVersionDetail, "id" | "buildingId" | "revisionId" | "scenarioId" | "versionNumber">;

// Keep all context inside the editable form. Never copy an API message, signed URL or model data.
function previewTicket(version: PreviewContext, code?: FloorMapErrorCode) {
  const lines = ["Tôi chưa mở được mặt bằng 2D. Nhờ đội hỗ trợ kiểm tra giúp."];
  const ids = [
    ["Công trình", version.buildingId],
    ["Bản IFC", version.revisionId],
    ["Kịch bản", version.scenarioId],
    [`Phiên bản v${version.versionNumber}`, version.id],
  ];
  for (const [label, id] of ids) {
    if (id && /^[A-Za-z0-9_-]{1,64}$/.test(id)) lines.push(`${label} · ${id}`);
  }
  if (code) lines.push(`Mã lỗi · ${code}`);
  return { subject: `Không chơi thử được 2D trên phiên bản v${version.versionNumber}`, description: lines.join("\n") };
}

export function PreviewSupportButton({ accessToken, version, code }: { accessToken: string; version: PreviewContext; code?: FloorMapErrorCode }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return <>
    <Button type="button" variant="quiet" onClick={() => setOpen(true)}>Nhờ hỗ trợ</Button>
    {open && <CreateTicketModal key={version.id} open audience="organization" accessToken={accessToken}
      initialTicket={previewTicket(version, code)} onClose={close} onCreated={close} />}
  </>;
}
