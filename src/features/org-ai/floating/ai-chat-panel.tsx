"use client";

import { AlertCircle, Building2, History, Maximize2, Minimize2, MessageSquarePlus, MessageSquareText, Send, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import { useAsyncData } from "@/api/use-async-data";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { SubTabs } from "@/components/ui/sub-tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { routes } from "@/configs/routes";
import { billingApi } from "@/features/billing/api";
import { formatQuota } from "@/features/billing/format";
import { cn } from "@/utils/cn";

import { orgAiApi } from "../api";
import { historyFor, historyPolicy, memoryScope } from "../conversation";
import { BILLING_AI_HREF } from "../components/request-view";
import { SubmitStatus } from "../components/submit-status";
import { fieldIssue, operationLabel } from "../labels";
import { matchingEditor, organizationContext, type PreviewField } from "../organization-context";
import type { AiOperation, AiOperationLimit, AiRequest } from "../types";
import { canSubmitWith, limitOf } from "../use-ai-submit";
import { splitUnits } from "../quota-units";
import { TOKEN_EXPLANATION } from "../request-usage";
import { useAiBubble } from "./ai-bubble-context";
import { AssistantMessage, UserMessage } from "./chat-message";
import { MessageScroller } from "./message-scroller";
import type { PageContext } from "./use-page-context";
import { asksForTemplates, detectOrgIntent, type OrgIntent } from "./org-intent";
import { draftPrompts, organizationGuide } from "./organization-guide";

export const HISTORY_HREF = `${routes.workspaceAi}?tab=history`;

const MODES: Array<{ value: AiOperation; label: string; "data-testid": string }> = [
  { value: "Answer", label: "Hỏi đáp", "data-testid": "ai-mode-answer" },
  { value: "ScenarioDraft", label: "Đề xuất kịch bản", "data-testid": "ai-mode-draft" },
];

/** Figma 43:304: the composer is locked and the card offers the top-up. Shown when the limits say the balance does not cover one request. */
function QuotaOut({ limit, operation }: { limit: AiOperationLimit | null; operation: AiOperation }) {
  const noPolicy = !limit || !limit.policyActive;
  const unit = limit?.quotaUnit ?? undefined;
  return <div className="ai-quota-out" data-testid={noPolicy ? "ai-policy-blocked" : "ai-quota-blocked"}>
    <div className="ai-quota-out-card" role="alert">
      <AlertCircle size={18} aria-hidden="true" />
      <div>
        <strong>{noPolicy ? "Chưa có chính sách AI cho thao tác này" : limit.availableUnits <= 0 ? "Hạn mức AI đã hết" : "Hạn mức AI không đủ cho một yêu cầu"}</strong>
        <p>{noPolicy
          ? `Quản trị FET3D chưa bật chính sách token cho ${operationLabel(operation).toLowerCase()} nên yêu cầu chưa được gửi và không có hạn mức nào bị giữ.`
          : `Mỗi yêu cầu tạm trừ ${limit.estimatedReserve != null ? formatQuota(limit.estimatedReserve, unit) : "một phần hạn mức"}, tổ chức còn ${formatQuota(limit.availableUnits, unit)}. Hết hạn mức thì yêu cầu tính phí mới bị chặn; không có nợ trả sau. Nạp thêm hạn mức để tiếp tục.`}</p>
      </div>
    </div>
    {!noPolicy && <Button asChild><Link href={BILLING_AI_HREF} data-testid="ai-topup-link">Nạp thêm hạn mức</Link></Button>}
    <div className="ai-composer-box is-locked" aria-hidden="true"><span className="ai-composer-locked">{noPolicy ? "Chưa có chính sách — chưa nhập được" : "Đã hết hạn mức — chưa nhập được"}</span><span className="ai-send is-disabled"><Send size={14} aria-hidden="true" /></span></div>
  </div>;
}

/**
 * The conversation surface (Figma 43:255): header with the quota line, context strip, mode pill, messages that follow new
 * output, composer. The same component fills the desktop panel, the phone sheet and the expanded drawer.
 */
export function AiChatPanel({ context, variant, onClose, onToggleExpand, onApply, focusToken, onFocused }: {
  context: PageContext;
  variant: "panel" | "sheet" | "drawer";
  onClose: () => void;
  /** Desktop only: panel ⇄ drawer. */
  onToggleExpand?: () => void;
  onApply: (request: AiRequest) => void;
  /** Non-null when the composer should take focus (the panel was just opened); `onFocused` clears it. */
  focusToken: number | null;
  onFocused: () => void;
}) {
  const bubble = useAiBubble();
  const { accessToken, setMode, messages, working, ask, draft, retry, lookRecent, track, dismissPhase, settledCount, noteSettled } = bubble;
  const query = useSearchParams();
  const guide = organizationGuide(usePathname(), query.get("tab") ?? "", query.get("sub") ?? "");
  const helpOnly = guide.kind === "help";
  const canDraft = guide.kind === "draft" && Boolean(context.buildingId);
  const mode: OrgIntent = canDraft && bubble.mode === "ScenarioDraft" ? "ScenarioDraft" : "Answer";
  const prompts = mode === "ScenarioDraft" ? draftPrompts : guide.questions;
  // A failed draft from a previous tab can only be retried where drafting is available.
  const phase = !canDraft && messages.at(-1)?.operation === "ScenarioDraft" ? { kind: "idle" as const } : bubble.phase;
  // The site changes building tabs without unmounting this panel. Keep unsent text in its original context.
  const { composers, setComposers } = bubble;
  const keyFor = (operation: OrgIntent) => JSON.stringify([bubble.threadKey, guide.kind, operation, query.get("sub")]);
  const composerKey = keyFor(mode);
  const [keptKey, setKeptKey] = useState<string | null>(null);
  const text = composers[composerKey] ?? "";
  const setText = (value: string) => {
    setKeptKey(null);
    setComposers((previous) => ({ ...previous, [composerKey]: value }));
  };
  const input = useRef<HTMLTextAreaElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  const quota = useAsyncData(`ai-bubble:quota:${settledCount}`, (signal) => billingApi.getAiQuota(accessToken, undefined, signal), !helpOnly);
  const limits = useAsyncData(`ai-bubble:limits:${settledCount}`, (signal) => orgAiApi.limits(accessToken, signal), !helpOnly);
  const trimmed = text.trim();
  const intent = canDraft && keptKey !== composerKey ? detectOrgIntent(trimmed) : null;
  const suggested = intent && intent !== mode ? intent : null;
  const limit = limits.data ? limitOf(limits.data.items, mode) : undefined;
  const otherLimit = suggested ? limitOf(limits.data?.items, suggested) : null;
  const otherText = suggested ? composers[keyFor(suggested)] : "";
  const wouldOverwrite = Boolean(otherText?.trim() && otherText !== text);
  const canSwitch = !working && !wouldOverwrite && canSubmitWith(otherLimit);
  const switchMode = () => {
    if (!suggested || !canSwitch) return;
    setComposers((previous) => ({ ...previous, [composerKey]: "", [keyFor(suggested)]: text }));
    setKeptKey(null);
    setMode(suggested);
    input.current?.focus();
  };
  const targetBuilding = context.buildingId ?? "";
  const editor = matchingEditor(context, bubble.draftScope);
  const tab = query.get("tab");
  const lookup = mode === "Answer" && !helpOnly && tab !== "access" && tab !== "qr" && asksForTemplates(trimmed);
  const supportsContext = !helpOnly && tab !== "access" && tab !== "qr" && limit?.contextVersion === 1 && Boolean(targetBuilding);
  const share = supportsContext && bubble.useSaved && context.verified && canSubmitWith(limit ?? null);
  const selectionKey = JSON.stringify([composerKey, tab, query.get("sub"), share, bubble.open]);
  const [selection, setSelection] = useState<{ key: string; fields: PreviewField[] }>({ key: selectionKey, fields: [] });
  const fields = share && editor?.draftEtag && editor.revisionId && editor.draftId ? editor.fields : [];
  const selected = selection.key === selectionKey ? selection.fields.filter((field) => fields.includes(field)) : [];
  const select = (values: PreviewField[]) => setSelection({ key: selectionKey, fields: values });
  if (selection.key !== selectionKey || selected.length !== selection.fields.length) select([]);
  const attached = organizationContext(context, limit?.contextVersion, share, editor, selected);
  const policy = !helpOnly && tab !== "access" && tab !== "qr" && (!targetBuilding || attached) ? historyPolicy(limit) : undefined;
  const rememberTurn = Boolean(policy && bubble.remember && !attached?.changes);
  const history = rememberTurn ? historyFor(messages, memoryScope(attached), policy) : undefined;
  const pin = mode === "ScenarioDraft" && (editor?.infrastructureId ? "Công trình và hạ tầng đã khóa" : "Công trình");

  useEffect(() => {
    if (focusToken === null) return;
    (input.current ?? closeButton.current)?.focus();
    onFocused();
    // Collapsing the drawer mounts this panel while the closing drawer still traps focus; once it is gone focus would
    // sit on <body>, so it is handed to the composer again. Not cleared by `onFocused` resetting the token.
    window.setTimeout(() => { if (document.activeElement === document.body && input.current?.isConnected) input.current.focus(); }, 250);
  }, [focusToken, onFocused]);

  // The limits say no (balance under the reserve, or no policy) → the composer is replaced by the quota-out card (Figma 43:304).
  const unavailable = limit !== undefined && !canSubmitWith(limit);
  const blocked: AiOperationLimit | null | undefined = phase.kind === "blocked" && !phase.message ? phase.limit : unavailable ? limit : undefined;
  const units = quota.data?.units ?? [];
  // Show the balance of the operation that would actually be sent.
  const spentUnit = limit?.policyActive && limit.quotaUnit ? limit.quotaUnit.trim().toLowerCase() : null;
  const spent = spentUnit ? units.find((unit) => unit.quotaUnit.trim().toLowerCase() === spentUnit) : undefined;
  const { inUse } = splitUnits(units, limits.data?.items);
  const quotaLine = blocked !== undefined && !blocked?.policyActive
    ? { text: "Chưa bật chính sách token", tone: "danger" as const }
    : blocked?.policyActive
    ? { text: blocked.availableUnits <= 0 ? "Hạn mức đã hết" : "Hạn mức không đủ cho một yêu cầu", tone: "danger" as const }
    : quota.data
      ? { text: spent ? `Còn ${formatQuota(spent.available, spent.quotaUnit)}` : inUse.length ? inUse.map(({ balance }) => `Còn ${formatQuota(balance.available, balance.quotaUnit)}`).join(" · ") : "Chưa có hạn mức AI", tone: "dim" as const }
      : quota.error !== undefined ? { text: "Chưa đọc được hạn mức", tone: "dim" as const } : { text: "Đang đọc hạn mức…", tone: "dim" as const };

  const maxChars = limit?.maxInputChars ?? null;
  const tooLong = maxChars !== null && trimmed.length > maxChars;
  const waitingForContext = lookup ? context.loading && bubble.useSaved : supportsContext && bubble.useSaved && !context.verified;
  const canSend = !helpOnly && (lookup || (limits.error === undefined && quota.error === undefined)) && !suggested && !waitingForContext && canSubmitWith(limit ?? null) && trimmed.length > 0 && !working && !tooLong && (mode === "Answer" || Boolean(targetBuilding));
  const send = () => {
    if (!canSend) return;
    if (lookup) bubble.lookupTemplates(trimmed, bubble.useSaved && context.verified ? context.categoryCode : null, composerKey);
    else if (mode === "Answer") ask(trimmed, attached, history, rememberTurn, composerKey);
    else draft(trimmed, targetBuilding, editor, attached, history, composerKey);
    select([]);
    setKeptKey(null);
  };
  const onSubmit = (event: FormEvent) => { event.preventDefault(); send(); };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } };
  const fieldError = tooLong ? `Dài hơn giới hạn ${maxChars} ký tự của chính sách AI hiện hành.` : phase.kind === "failed" ? fieldIssue(phase.error, mode === "Answer" ? "$.question" : "$.prompt") : undefined;
  const reserve = limit?.policyActive && limit.estimatedReserve != null ? formatQuota(limit.estimatedReserve, limit.quotaUnit ?? undefined) : null;

  const contextText = context.buildingId
    ? context.buildingName ? `${context.buildingName}${context.scenarioId ? ` › ${context.scenarioName ?? "Kịch bản"}` : ""}` : context.loading ? "Đang đọc công trình…" : "Công trình"
    : null;

  return <div className={cn("ai-panel", `ai-panel--${variant}`)} data-testid="ai-chat-panel" data-mode={mode}>
    <header className="ai-panel-head">
      <span className="ai-panel-icon" aria-hidden="true"><Sparkles size={16} /></span>
      <div className="ai-panel-titles">
        <strong id="ai-bubble-title">Trợ lý AI</strong>
        {helpOnly ? <span className="ai-panel-quota">Hướng dẫn · Không dùng hạn mức AI</span>
          : <span className={cn("ai-panel-quota", quotaLine.tone === "danger" && "is-danger")} data-testid="ai-chat-quota">{quotaLine.text}</span>}
      </div>
      <div className="ai-panel-tools">
        {!helpOnly && (messages.length > 0 || text.length > 0) && <Tooltip content="Hội thoại mới · Vẫn giữ lịch sử yêu cầu">
          <button type="button" className="ops-icon-button ops-icon-button--sm" aria-label="Hội thoại mới" data-testid="ai-new-chat"
            disabled={working || phase.kind === "unknown"} onClick={() => {
              bubble.clear();
              select([]);
              setKeptKey(null);
              input.current?.focus();
            }}><MessageSquarePlus size={16} aria-hidden="true" /></button>
        </Tooltip>}
        <Tooltip content="Lịch sử hội thoại"><Link className="ops-icon-button ops-icon-button--sm" href={HISTORY_HREF} aria-label="Lịch sử hội thoại" data-testid="ai-chat-history" onClick={variant === "sheet" ? onClose : undefined}><History size={16} aria-hidden="true" /></Link></Tooltip>
        {onToggleExpand && <Tooltip content={variant === "drawer" ? "Thu nhỏ" : "Mở rộng"}><button type="button" className="ops-icon-button ops-icon-button--sm" aria-label={variant === "drawer" ? "Thu nhỏ trợ lý" : "Mở rộng trợ lý"} onClick={onToggleExpand} data-testid="ai-chat-expand">{variant === "drawer" ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button></Tooltip>}
        <Tooltip content="Đóng"><button ref={closeButton} type="button" className="ops-icon-button ops-icon-button--sm" aria-label="Đóng trợ lý" onClick={onClose} data-testid="ai-chat-close"><X size={16} aria-hidden="true" /></button></Tooltip>
      </div>
    </header>

    {contextText && <p className="ai-panel-context" data-testid="ai-chat-context"><Building2 size={14} aria-hidden="true" /><span>Đang xem · {contextText}</span></p>}

    {helpOnly ? <section className="ai-local-help" data-testid="ai-local-help">
      <h3>{guide.title}</h3>
      <p>{guide.tip}</p>
      <p>Trợ lý chỉ hiển thị hướng dẫn ở đây. Dữ liệu trên màn hình này không được gửi cho AI.</p>
      <Button asChild variant="secondary"><Link href={routes.workspaceAi} onClick={onClose}>Mở trang Trợ lý AI</Link></Button>
    </section> : <>
    {canDraft && <SubTabs size="sm" items={MODES} value={mode} onValueChange={(value) => { if (!working) { setMode(value as AiOperation); setKeptKey(null); } }} label="Chế độ trợ lý" className="ai-panel-modes" />}
    {!helpOnly && (quota.error !== undefined || limits.error !== undefined) && <div className="ai-system" role="alert">
          Chưa tải được hạn mức AI.{" "}
          <button type="button" className="ai-action" disabled={quota.loading || limits.loading} onClick={() => { quota.reload(); limits.reload(); }}>Tải lại hạn mức</button>
        </div>}
        {!lookup && targetBuilding && limit && blocked === undefined && (supportsContext
      ? <details className="ai-sharing" data-testid="ai-sharing">
        <summary>{waitingForContext ? (context.loading ? "Đang kiểm tra dữ liệu…" : "Chưa xác minh được dữ liệu · Xem tùy chọn")
          : !share ? pin || "Chỉ gửi câu hỏi"
          : selected.length ? `Bản lưu và ${selected.length} trường chưa lưu`
          : fields.length ? `Bản lưu · Chọn thêm từ ${fields.length} trường chưa lưu` : "Dùng dữ liệu đã lưu"}</summary>
        <label><input type="checkbox" checked={bubble.useSaved} disabled={working} onChange={(event) => bubble.setUseSaved(event.target.checked)} />Dùng dữ liệu đã lưu theo quyền</label>
        {share && <p>{context.buildingType && `Loại công trình · ${context.buildingType}. `}Máy chủ chỉ lấy dữ liệu liên quan đã lưu hoặc đã trích xuất từ IFC. Ngữ cảnh bổ sung tối đa 500 token, tính theo lượng thực gửi.</p>}
        {waitingForContext && <p>Bạn có thể tắt tùy chọn này để gửi mà không kèm dữ liệu bổ sung.</p>}
        {pin && <p>{pin} luôn đi kèm yêu cầu đề xuất.</p>}
        {fields.length > 0 && <>
          <p>Chỉ gửi những trường bạn chọn cho câu này. Kiểm tra thông tin riêng tư trước khi gửi.</p>
          {fields.map((field) => <label key={field.key}>
            <input type="checkbox" disabled={working} checked={selected.includes(field)}
              onChange={(event) => select(event.target.checked ? [...selected, field] : selected.filter((item) => item !== field))} />
            <span><strong>{field.label}</strong> · <bdi>{field.display}</bdi></span>
          </label>)}
        </>}
      </details>
      : <p className="ai-sharing">{pin ? `Gửi mô tả kèm mã công trình${editor?.infrastructureId ? " và mã hạ tầng đã khóa" : ""}.` : "Chỉ gửi câu hỏi."}</p>)}
    {!lookup && policy && blocked === undefined && <details className="ai-sharing" data-testid="ai-memory">
      <summary>{attached?.changes ? "Tạm tắt lịch sử cho câu có dữ liệu chưa lưu" : !bubble.remember ? "Lịch sử đang tắt"
        : history ? `Dùng ${history.requestIds.length} cặp hỏi đáp · tối đa ${policy.tokens.toLocaleString("vi-VN")} token` : "Đã bật lịch sử · Chưa có câu phù hợp"}</summary>
      <label><input type="checkbox" checked={rememberTurn} disabled={working || Boolean(attached?.changes)}
        onChange={(event) => bubble.setRemember(event.target.checked)} />Dùng lịch sử trong hội thoại này</label>
      <p>Chỉ dùng cặp hỏi đáp hợp lệ gần nhất từ khi bật. Nếu vượt {policy.tokens.toLocaleString("vi-VN")} token hoặc không đủ hạn mức, máy chủ sẽ bỏ qua cả cặp. Chỉ tính token thực gửi.</p>
    </details>}
    {!lookup && !policy && !targetBuilding && messages.length > 0 && blocked === undefined && <p className="ai-sharing">AI chỉ nhận câu hỏi hiện tại.</p>}
    <MessageScroller label="Hội thoại với Trợ lý AI" className="ai-panel-messages" data-testid="ai-chat-messages">
      <div className="ai-thread" aria-live="polite" aria-relevant="additions text">
        {messages.map((message) => (message.role === "user"
          ? <UserMessage key={message.id} message={message} onOpenTemplate={onClose} />
          : <AssistantMessage key={message.id} message={message} accessToken={accessToken} onSettled={noteSettled} onApply={canDraft ? onApply : undefined} />))}
        {working && <div className="ai-msg ai-msg--assistant ai-msg--pending" data-testid="ai-chat-pending"><Spinner size={16} /><span>{phase.kind === "idle" ? "Đang gửi ở hội thoại khác…" : phase.kind === "checking" ? "Đang kiểm tra hạn mức…" : "Đang gửi…"}</span></div>}
        {(phase.kind === "failed" || phase.kind === "unknown" || (phase.kind === "blocked" && phase.message)) && <div className="ai-system">
          {phase.kind === "unknown" && <p>Gửi lại sẽ dùng đúng nội dung và dữ liệu bạn đã chọn lần trước, kể cả khi bạn vừa đổi màn hình.</p>}
          <SubmitStatus phase={phase} operation={mode} onRetry={() => { if (phase.kind === "failed") { dismissPhase(); input.current?.focus(); } else retry(); }} onLook={lookRecent} onTrack={track} />
          <button type="button" className="ai-action" onClick={dismissPhase}>Bỏ qua</button>
        </div>}
      </div>
      <details className="ai-org-guide" key={guide.title + mode} open={messages.length === 0} data-testid="ai-org-guide">
        <summary><MessageSquareText size={15} aria-hidden="true" />{guide.title}</summary>
        <p>{mode === "ScenarioDraft" ? "Mô tả đối tượng, thời điểm và mục tiêu. Kiểm tra đề xuất trước khi áp dụng vào bản nháp." : guide.tip}</p>
        {blocked === undefined && prompts.length > 0 && <div className="ai-suggestions" aria-label="Gợi ý nhập nhanh">
          {prompts.map((prompt) => <button key={prompt} type="button" className="ai-suggestion" disabled={working || text.length > 0}
            onClick={() => { setText(prompt); input.current?.focus(); }}>{prompt}</button>)}
        </div>}
      </details>
    </MessageScroller>

    {blocked !== undefined ? <QuotaOut limit={blocked} operation={mode} /> : <form className="ai-composer" onSubmit={onSubmit} aria-label={mode === "Answer" ? "Hỏi đáp AI" : "Đề xuất kịch bản AI"}>
      {suggested && <div className="ai-mode-choice" data-testid="ai-mode-choice">
        <p role="status" id="ai-choice-note">
          <strong>Chuyển sang {operationLabel(suggested)}?</strong>{" "}
          {wouldOverwrite ? "Chế độ này đã có nội dung chưa gửi. Mở tab đó để xem trước."
            : !limits.data ? "Chưa đọc được hạn mức."
            : !otherLimit?.policyActive ? "Chế độ này chưa được bật."
            : !otherLimit.canSubmit ? "Không đủ hạn mức cho chế độ này."
            : otherLimit.estimatedReserve != null ? `Khi gửi sẽ tạm giữ ${formatQuota(otherLimit.estimatedReserve, otherLimit.quotaUnit)}.` : "Đổi chế độ chưa gửi yêu cầu."}
        </p>
        <div>
          <button type="button" className="ai-suggestion" data-testid="ai-switch" disabled={!canSwitch} onClick={switchMode}>Chuyển chế độ</button>
          <button type="button" className="ai-suggestion" data-testid="ai-keep" disabled={working} onClick={() => { setKeptKey(composerKey); input.current?.focus(); }}>Giữ {operationLabel(mode)}</button>
        </div>
      </div>}
      <div className={cn("ai-composer-box", fieldError && "is-invalid")}>
        <textarea ref={input} className="ai-composer-input" rows={1} value={working && phase.kind !== "idle" ? "" : text} onChange={(event) => setText(event.target.value)} onKeyDown={onKey} disabled={working}
          placeholder={mode === "Answer" ? "Hỏi về công trình, kịch bản, PCCC…" : "Ví dụ: Sơ tán khi báo cháy ở tầng 2 cho học sinh lớp 10"}
          aria-label={mode === "Answer" ? "Câu hỏi" : "Yêu cầu đề xuất"} aria-invalid={fieldError ? true : undefined} aria-describedby={suggested ? "ai-choice-note ai-composer-note" : "ai-composer-note"} data-testid="ai-chat-input" />
        <button type="submit" className="ai-send-target" disabled={!canSend} aria-label={working ? "Đang gửi" : "Gửi"} data-testid="ai-send"><span className={cn("ai-send", !canSend && "is-disabled")}><Send size={14} aria-hidden="true" /></span></button>
      </div>
      {fieldError && <p className="ai-composer-error" role="alert">{fieldError}</p>}
      <p className="ai-composer-note" id="ai-composer-note">
        {lookup ? <span>Tra thư viện khi gửi · Không dùng token AI</span>
          : <span>{reserve && <span data-testid="ai-reserve">{operationLabel(mode)} · Tạm giữ khi gửi {reserve}</span>}{reserve && " · "}Kiểm tra nguồn</span>}
        {maxChars !== null && <span data-testid="ai-char-count" data-over={tooLong}>{trimmed.length}/{maxChars}</span>}
      </p>
        {!lookup && reserve && limit?.quotaUnit === "tokens" && <details className="ai-token-help"><summary>Cách tính token</summary>{TOKEN_EXPLANATION}</details>}
      </form>}
    </>}
  </div>;
}
