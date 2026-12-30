import { ApiError } from "./types/common";

// Do not forward request parameters, dynamic path segments, headers or server messages.
const resources = new Set(["auth", "billing", "accounts", "ai", "buildings", "organizations", "admin", "analytics",
  "reports", "library", "learn", "support", "scenarios", "entitlements", "quotations", "revisions", "releases",
  "versions", "history", "sessions", "training", "posts", "requests", "registration", "request-otp", "me"]);

export function errorReference(error: unknown) {
  if (!(error instanceof ApiError)) return "";
  const id = error.payload?.traceId ?? error.headers?.get("x-correlation-id") ?? error.headers?.get("x-request-id");
  return typeof id === "string" && /^[a-zA-Z0-9:_-]{1,100}$/.test(id) ? id : "";
}

export function withErrorReference(error: unknown, message: string) {
  const id = errorReference(error);
  return id ? `${message} Mã đối chiếu: ${id}` : message;
}

export function reportHttpFailure(error: ApiError, method: string, path: string) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  const segments = path.split(/[?#]/, 1)[0].split("/").filter(Boolean);
  if (segments[0] === "api") segments.shift();
  const route = "/api/" + segments.map((part) => resources.has(part) ? part : ":id").join("/");
  const detail = { operation: `${method} ${route}`, route, status: error.status, traceId: errorReference(error) || null };
  window.dispatchEvent(new CustomEvent("fet3d:api-error", { detail }));
}
