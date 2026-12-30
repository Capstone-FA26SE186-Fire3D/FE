"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { useAuthSession } from "@/features/auth/auth-session";
import { buildingsApi } from "@/features/buildings/api";
import { libraryApi } from "@/features/library/api";
import { findTemplates, type TemplateSuggestion } from "../template-suggestions";
import { asksForTemplates } from "./org-intent";

import { orgAiApi, traineeAiApi } from "../api";
import { appendMessage, conversationKey, forgetHistory, memoryScope, newConversation, settleMessage, type ChatMessage, type Threads } from "../conversation";
import type { EditorContext, OrganizationContext } from "../organization-context";
import { scenarioDraftBody, type DraftScope } from "../scenario-draft-body";
import { traineeBlock, type TraineeTarget } from "../trainee";
import type { AiAudience, AiHistory, AiOperation, AiRequest, AnswerInput, TraineeAiContext, TraineeAnswerInput } from "../types";
import { useAiSubmit, type SubmitAdapter, type SubmitPhase } from "../use-ai-submit";

export type { ChatMessage } from "../conversation";
const EMPTY_THREAD: ChatMessage[] = [];

export type AiBubbleApi = {
  /** Who is asking: an organization (Answer / ScenarioDraft) or a Trainee (TraineeAnswer only, own daily allowance). */
  audience: AiAudience;
  /** The audience's role with a token: the bubble renders. The provider itself never gates, the view does. */
  enabled: boolean;
  accessToken: string;
  open: boolean;
  expanded: boolean;
  openPanel: () => void;
  closePanel: () => void;
  togglePanel: () => void;
  setExpanded: (value: boolean) => void;
  mode: AiOperation;
  setMode: (value: AiOperation) => void;
  messages: ChatMessage[];
  threadKey: string;
  /** Set while a submit is in progress or ended without a tracked request (blocked, failed, unknown). */
  phase: SubmitPhase;
  working: boolean;
  /** Sends a question (Answer). Nothing is sent when the limits say no. */
  ask: (question: string, context?: OrganizationContext, history?: AiHistory, remember?: boolean, composerKey?: string) => void;
  lookupTemplates: (question: string, category: string | null, composerKey?: string) => void;
  /** Sends a scenario-draft prompt for a Building. */
  draft: (prompt: string, buildingId: string, scope: DraftScope | null, context?: OrganizationContext, history?: AiHistory, composerKey?: string) => void;
  remember: boolean;
  setRemember: (enabled: boolean) => void;
  draftScope: EditorContext | null;
  setDraftScope: (scope: EditorContext | null) => void;
  useSaved: boolean;
  setUseSaved: (value: boolean) => void;
  /** Trainee: sends a question with at most one context (an article, a Training or one of their results). */
  askTrainee: (question: string, context?: TraineeAiContext) => void;
  /** Trainee: what the next question is about; set by a page link, cleared by "Hỏi chung". */
  traineeTarget: TraineeTarget | null;
  setTraineeTarget: (target: TraineeTarget | null) => void;
  /** Opens the panel about `target`, optionally with a question typed in (never sent until the learner presses send). */
  openWith: (target: TraineeTarget | null, draftText?: string) => void;
  /** A question handed over by `openWith`; the composer takes it once, then `consumeDraft`. */
  composers: Record<string, string>;
  setComposers: Dispatch<SetStateAction<Record<string, string>>>;
  composerDraft: string | null;
  consumeDraft: () => void;
  retry: () => void;
  lookRecent: () => void;
  track: (requestId: string) => void;
  dismissPhase: () => void;
  /** Bumped each time a request settled; the panel reloads quota and limits on it. */
  settledCount: number;
  noteSettled: (request: AiRequest) => void;
  clear: () => void;
  /** Non-null right after the panel was opened (or the drawer collapsed): the composer takes focus once, then `consumeFocus`. */
  focusToken: number | null;
  requestFocus: () => void;
  consumeFocus: () => void;
};

const AiBubbleContext = createContext<AiBubbleApi | null>(null);

let seq = 0;
const nextId = () => `m${Date.now().toString(36)}-${(seq += 1)}`;

/**
 * State of the floating "Trợ lý AI": open/expanded, the mode and the conversation. It is mounted in the workspace layout
 * ABOVE the operations shell, so the conversation survives navigation between `/workspace/*` pages (the shell re-mounts its
 * children per pathname). The submit path is the same hook the full page used (`useAiSubmit`): limits gate, Idempotency-Key
 * replay, unknown-outcome recovery.
 */
export function AiBubbleProvider({ children, audience = "organization" }: { children: ReactNode; audience?: AiAudience }) {
  const { user } = useAuthSession();
  const account = JSON.stringify([user?.id, user?.organizationId, user?.role]);
  return audience === "trainee"
    ? <ChatSession key={account} audience={audience} threadKey="trainee">{children}</ChatSession>
    : <OrganizationSession key={account}>{children}</OrganizationSession>;
}

function OrganizationSession({ children }: { children: ReactNode }) {
  const key = conversationKey(usePathname(), useSearchParams().get("tab"));
  return <ChatSession audience="organization" threadKey={key}>{children}</ChatSession>;
}

function ChatSession({ children, audience, threadKey }: { children: ReactNode; audience: AiAudience; threadKey: string }) {
  const { accessToken, user } = useAuthSession();
  const token = accessToken ?? "";
  const trainee = audience === "trainee";
  const enabled = user?.role === (trainee ? 2 : 1) && token !== "";

  const [open, setOpen] = useState(false);
  const [expanded, setExpandedState] = useState(false);
  const [mode, setMode] = useState<AiOperation>(trainee ? "TraineeAnswer" : "Answer");
  const [traineeTarget, setTraineeTarget] = useState<TraineeTarget | null>(null);
  // Account-scoped memory survives closing the panel and changing its presentation.
  const [composers, setComposers] = useState<Record<string, string>>({});
  const [composerDraft, setComposerDraft] = useState<string | null>(null);
  const [threads, setThreads] = useState<Threads>({});
  const messages = threads[threadKey] ?? EMPTY_THREAD;
  const [preferences, setPreferences] = useState<Record<string, boolean>>({});
  const remember = preferences[threadKey] ?? !trainee;
  const setRemember = useCallback((enabled: boolean) => {
    setPreferences((current) => ({ ...current, [threadKey]: enabled }));
    if (!enabled) setThreads((current) => forgetHistory(current, threadKey));
  }, [threadKey]);
  const [phaseKey, setPhaseKey] = useState(threadKey);
  const [settledCount, setSettledCount] = useState(0);
  // Capture the destination before preflight. The POST may return after a route change.
  const clearSentText = useCallback((key: string | undefined, text: string) => {
    if (!key) return;
    setComposers((current) => {
      if (current[key]?.trim() !== text) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);
  const sending = useRef<{ key: string; operation: AiOperation; memoryScope?: string; composerKey?: string; text?: string }>({ key: threadKey, operation: mode });
  const startMessage = useCallback((operation: AiOperation, text: string, scope?: string, composerKey?: string) => {
    sending.current = { key: threadKey, operation, memoryScope: scope, text, composerKey };
    setPhaseKey(threadKey);
    const message: ChatMessage = { id: nextId(), role: "user", operation, text, at: Date.now() };
    setThreads((current) => appendMessage(current, threadKey, message));
  }, [threadKey]);

  const onTracked = useCallback((requestId: string) => {
    const { key, operation, memoryScope, text, composerKey } = sending.current;
    if (text) clearSentText(composerKey, text);
    const message: ChatMessage = { id: nextId(), role: "assistant", operation, requestId, memoryScope, at: Date.now() };
    setThreads((current) => appendMessage(current, key, message));
  }, [clearSentText]);
  // A Trainee is gated by their own daily allowance and finds lost requests in their own list.
  const adapter: SubmitAdapter | undefined = useMemo(() => (trainee ? {
    check: async (signal) => {
      const block = traineeBlock(await traineeAiApi.quota(token, signal));
      return block ? { kind: "blocked", limit: null, message: block } : null;
    },
    recent: async () => (await traineeAiApi.listRequests(token, { page: 1, pageSize: 5 })).items,
  } : undefined), [token, trainee]);
  const { phase, submit, retry, lookRecent, track, reset, working } = useAiSubmit(token, onTracked, adapter);

  const ask = useCallback((question: string, context?: OrganizationContext, history?: AiHistory, rememberTurn?: boolean, composerKey?: string) => {
    const text = question.trim();
    if (!text || !token) return;
    startMessage("Answer", text, rememberTurn ? memoryScope(context) : undefined, composerKey);
    const body: AnswerInput = { question: text, ...(context ? { context } : {}) };
    if (history) body.history = history;
    void submit({ operation: "Answer", ...body }, (key, signal) => orgAiApi.submitAnswer(token, body, key, signal));
  }, [submit, token, startMessage]);

  const [draftScope, setDraftScope] = useState<EditorContext | null>(null);
  const lookupTemplates = useCallback(async (question: string, category: string | null, composerKey?: string) => {
    if (!enabled || trainee || !asksForTemplates(question)) return;
    const id = nextId();
    const line: ChatMessage = { id, role: "user", operation: "Answer", text: question, at: Date.now(), templates: "loading" };
    setThreads((current) => appendMessage(current, threadKey, line));
    let templates: TemplateSuggestion[] | "error";
    try {
      const catalog = await buildingsApi.categories(token);
      templates = await findTemplates(question, category, catalog, (page) =>
        libraryApi.listItems(token, { kind: "ScenarioTemplate", page, pageSize: 50 }));
    } catch {
      templates = "error";
    }
    if (templates !== "error") clearSentText(composerKey, question);
    setThreads((current) => {
      const thread = current[threadKey];
      if (!thread?.some((item) => item.id === id)) return current;
      return { ...current, [threadKey]: thread.map((item) => item.id === id ? { ...line, templates } : item) };
    });
  }, [enabled, trainee, token, threadKey, clearSentText]);
  const [useSaved, setUseSaved] = useState(true);

  const draft = useCallback((prompt: string, buildingId: string, scope: DraftScope | null, context?: OrganizationContext, history?: AiHistory, composerKey?: string) => {
    const text = prompt.trim();
    if (!text || !buildingId || !token) return;
    startMessage("ScenarioDraft", text, undefined, composerKey);
    const body = scenarioDraftBody(buildingId, text, scope);
    if (context) body.context = context;
    if (history) body.history = history;
    void submit({ operation: "ScenarioDraft", ...body }, (key, signal) => orgAiApi.submitScenarioDraft(token, body, key, signal));
  }, [submit, token, startMessage]);

  const askTrainee = useCallback((question: string, context?: TraineeAiContext) => {
    const text = question.trim();
    if (!text || !token) return;
    startMessage("TraineeAnswer", text);
    const body: TraineeAnswerInput = { question: text, ...(context ? { context } : {}) };
    void submit({ operation: "TraineeAnswer", ...body }, (key, signal) => traineeAiApi.submit(token, body, key, signal));
  }, [submit, token, startMessage]);

  // Focus is requested here (not in the view) so a re-mount of the view on navigation never steals focus into the composer.
  const [focusToken, setFocusToken] = useState<number | null>(null);
  const requestFocus = useCallback(() => setFocusToken(Date.now()), []);
  const consumeFocus = useCallback(() => setFocusToken(null), []);
  const openPanel = useCallback(() => { setOpen(true); setFocusToken(Date.now()); }, []);
  const openWith = useCallback((target: TraineeTarget | null, draftText?: string) => {
    setTraineeTarget(target);
    if (draftText) setComposerDraft(draftText);
    setOpen(true);
    setFocusToken(Date.now());
  }, []);
  const consumeDraft = useCallback(() => setComposerDraft(null), []);
  const closePanel = useCallback(() => { setOpen(false); setExpandedState(false); setFocusToken(null); }, []);
  const togglePanel = useCallback(() => setOpen((value) => { if (value) setExpandedState(false); else setFocusToken(Date.now()); return !value; }), []);
  const setExpanded = useCallback((value: boolean) => { setExpandedState(value); if (value) setOpen(true); else setFocusToken(Date.now()); }, []);
  const noteSettled = useCallback((request: AiRequest) => {
    setSettledCount((value) => value + 1);
    if (!trainee) setThreads((current) => settleMessage(current, threadKey, request));
  }, [threadKey, trainee]);
  const clear = useCallback(() => {
    if (working) return;
    if (phaseKey === threadKey) reset();
    setThreads((current) => newConversation(current, threadKey));
    setComposers((current) => Object.fromEntries(Object.entries(current).filter(([key]) => JSON.parse(key)[0] !== threadKey)));
  }, [reset, working, phaseKey, threadKey]);
  const changeMode = useCallback((value: AiOperation) => { setMode(value); if (phaseKey === threadKey) reset(); }, [reset, phaseKey, threadKey]);

  const value = useMemo<AiBubbleApi>(() => ({
    lookupTemplates,
    audience, enabled, accessToken: token, open, expanded, openPanel, closePanel, togglePanel, setExpanded, mode, setMode: changeMode, messages, threadKey, remember, setRemember, phase: phaseKey === threadKey ? phase : { kind: "idle" }, working,
    ask, draft, draftScope, setDraftScope, useSaved, setUseSaved, askTrainee, traineeTarget, setTraineeTarget, openWith, composers, setComposers, composerDraft, consumeDraft, retry: () => void retry(), lookRecent: () => void lookRecent(), track, dismissPhase: reset, settledCount, noteSettled, clear, focusToken, requestFocus, consumeFocus,
  }), [lookupTemplates, audience, enabled, token, open, expanded, openPanel, closePanel, togglePanel, setExpanded, mode, changeMode, messages, threadKey, remember, setRemember, phaseKey, phase, working, ask, draft, draftScope, useSaved, askTrainee, traineeTarget, openWith, composers, setComposers, composerDraft, consumeDraft, retry, lookRecent, track, reset, settledCount, noteSettled, clear, focusToken, requestFocus, consumeFocus]);

  return <AiBubbleContext.Provider value={value}>{children}</AiBubbleContext.Provider>;
}

/** The floating assistant; pages call `openPanel()` ("Mở trợ lý"). Throws outside the workspace layout. */
export function useAiBubble() {
  const context = useContext(AiBubbleContext);
  if (!context) throw new Error("useAiBubble must be used inside AiBubbleProvider (workspace layout)");
  return context;
}

/** Same as `useAiBubble` but null when no provider is mounted (admin pages, tests of a lone component). */
export function useOptionalAiBubble() {
  return useContext(AiBubbleContext);
}
