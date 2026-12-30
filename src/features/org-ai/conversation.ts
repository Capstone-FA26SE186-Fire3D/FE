import type { AiOperation, AiOperationLimit, AiRequest, AiHistory } from "./types";
import type { OrganizationContext } from "./organization-context";
import type { TemplateSuggestion } from "./template-suggestions";

/** The chat keeps request ids in memory. Results are still read through the authenticated request API. */
export type ChatMessage =
  | { id: string; role: "user"; operation: AiOperation; text: string; at: number; templates?: "loading" | "error" | TemplateSuggestion[] }
  | { id: string; role: "assistant"; operation: AiOperation; requestId: string; at: number; memoryScope?: string; eligible?: boolean };

export type Threads = Record<string, ChatMessage[]>;

const BUILDING_PATH = /^\/workspace\/buildings\/([^/]+)(?:\/scenarios\/([^/]+))?/;

function routeId(segment?: string) {
  if (!segment) return null;
  try { return decodeURIComponent(segment); } catch { return segment; }
}

export function parsePageContext(pathname: string) {
  const match = BUILDING_PATH.exec(pathname);
  return {
    buildingId: routeId(match?.[1]),
    scenarioId: routeId(match?.[2]),
  };
}

export function conversationKey(pathname: string, tab: string | null) {
  const { buildingId, scenarioId } = parsePageContext(pathname);
  return JSON.stringify([buildingId, scenarioId, tab === "access" || tab === "qr" ? "access" : "normal"]);
}

export function appendMessage(threads: Threads, key: string, message: ChatMessage): Threads {
  const thread = threads[key] ?? [];
  if (message.role === "assistant" && thread.some((line) => line.role === "assistant" && line.requestId === message.requestId)) return threads;
  return { ...threads, [key]: [...thread, message] };
}

export function newConversation(threads: Threads, key: string): Threads {
  const next = { ...threads };
  delete next[key];
  return next;
}

export function forgetHistory(threads: Threads, key: string): Threads {
  const thread = threads[key];
  if (!thread) return threads;
  return { ...threads, [key]: thread.map((line) => line.role === "assistant" ? { ...line, memoryScope: undefined, eligible: false } : line) };
}

/** The server must advertise both limits. A missing or malformed policy never enables history. */
export function historyPolicy(limit?: AiOperationLimit | null) {
  if (!limit || limit.historyVersion !== 1 || !["Answer", "ScenarioDraft"].includes(limit.operation)) return;
  const { maxHistoryTokens: tokens, maxHistoryPairs: pairs } = limit;
  if (!tokens || !pairs || !Number.isSafeInteger(tokens) || !Number.isSafeInteger(pairs) || tokens < 1 || pairs < 1) return;
  return { tokens: Math.min(tokens, 500), pairs: 1 };
}

/** A turn with unsaved fields is never reused. An editor save or a different pinned revision starts a new memory scope. */
export function memoryScope(context?: OrganizationContext) {
  if (!context) return "general";
  if (context.changes) return;
  return JSON.stringify([context.buildingId, context.scenarioId, context.draftId, context.draftEtag, context.revisionId, context.infrastructureId]);
}

export function settleMessage(threads: Threads, key: string, request: AiRequest): Threads {
  const thread = threads[key];
  if (!thread) return threads;
  const eligible = request.historyEligible === true && request.status === "Succeeded" && !request.resultWithheld &&
    request.operation === "Answer" && request.resultType === "KnowledgeAnswer" && Boolean(request.result?.answer?.trim());
  const updated = thread.map((line) => line.role === "assistant" && line.requestId === request.requestId && line.memoryScope && line.eligible !== eligible
    ? { ...line, eligible } : line);
  return updated.some((line, i) => line !== thread[i]) ? { ...threads, [key]: updated } : threads;
}

export function historyFor(thread: ChatMessage[], scope: string | undefined, policy: ReturnType<typeof historyPolicy>): AiHistory | undefined {
  if (!scope || !policy) return;
  // Use conversation order, even when an older answer finishes later.
  for (let i = thread.length - 1; i >= 0; i--) {
    const line = thread[i];
    if (line.role === "assistant" && line.operation === "Answer" && line.eligible && line.memoryScope === scope) {
      return { version: 1, requestIds: [line.requestId], maxTokens: policy.tokens };
    }
  }
}
