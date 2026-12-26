"use client";

import { Check, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

import { buildJourney, nextJourneyStep, type JourneyInput, type JourneyStep } from "../../journey";

const stateWord: Record<JourneyStep["state"], string> = { done: "Xong", active: "Đang làm", todo: "Chưa làm", blocked: "Bị chặn", unknown: "Chưa có dữ liệu" };

function Node({ state, index }: { state: JourneyStep["state"]; index: number }) {
  if (state === "done") return <Check size={13} strokeWidth={3} aria-hidden="true" />;
  if (state === "blocked") return <TriangleAlert size={12} aria-hidden="true" />;
  return <>{index}</>;
}

/** Only the publishing workflow belongs here. Optional phone testing is available in the Android package panel. */
export function JourneyPanel({ input, editorHref, onTab, onSnapshot, canAct, gates }: {
  input: JourneyInput;
  editorHref: string;
  /** `focus: "monitor"` asks the page to bring the live job panel into view. */
  onTab: (tab: "build" | "readiness" | "review" | "release", focus?: "monitor") => void;
  onSnapshot: () => void;
  canAct: boolean;
  /** The three gates of the selected version (absent before a version exists). */
  gates?: ReactNode;
}) {
  const steps = buildJourney(input);
  const next = nextJourneyStep(steps);

  const action = (item: JourneyStep) => {
    if (item.target.kind === "editor") return <Button asChild size="sm"><Link href={editorHref}>{item.actionLabel}</Link></Button>;
    if (item.target.kind === "snapshot") return <Button size="sm" onClick={onSnapshot} disabled={!canAct}>{item.actionLabel}</Button>;
    const tab = item.target.tab;
    return <Button size="sm" onClick={() => onTab(tab, item.id === "package" && item.state === "active" ? "monitor" : undefined)}>{item.actionLabel}</Button>;
  };

  return <section className="ver-journey" aria-labelledby="ver-journey-title">
    <div className="ver-journey-main" data-testid="journey">
    <div className="ver-journey-head">
      <h2 id="ver-journey-title" className="ver-card-title">Hành trình từ bản nháp đến phát hành</h2>
      <p className="ver-card-sub">Ba điều kiện để học viên dùng được: kiểm tra kỹ thuật đạt, nội dung đạt thẩm định, và bấm phát hành.</p>
    </div>
    <ol className="ver-stepper" aria-label="Các bước từ lưu bản nháp đến phát hành">
      {steps.map((item, index) => {
        const isNext = next?.id === item.id;
        return <li key={item.id} className="ver-step" data-step={item.id} data-state={item.state} data-next={isNext || undefined} aria-current={isNext ? "step" : undefined} title={item.detail}>
          <span className="ver-step-node" aria-hidden="true"><Node state={item.state} index={index + 1} /></span>
          <span className="ver-step-title">{item.title}</span>
          <span className="ver-step-label"><span className="ver-sr">{isNext ? "Bước tiếp theo. " : ""}{stateWord[item.state]}. </span>{item.label}<span className="ver-sr">. {item.detail}</span></span>
        </li>;
      })}
    </ol>
    <div className="ver-next">
      {next ? <div className="ver-next-text">
        <p className="ver-next-title">Bước tiếp theo: {next.title}</p>
        <p className="ver-next-detail">{next.detail}</p>
      </div> : <p className="ver-next-title">Mọi bước chính đã xong theo máy chủ.</p>}
      <div className="ver-next-actions">
        {next && action(next)}
      </div>
    </div>
    </div>
    {gates}
  </section>;
}
