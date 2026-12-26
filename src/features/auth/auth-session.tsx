"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { resetCommandKeys } from "@/api/command-keys";
import { messageOf } from "@/api/describe-error";
import { ApiError } from "@/api/types/common";
import { routes } from "@/configs/routes";
import { clearPendingCheckout } from "@/features/billing/pending-payment";
import { forgetModelPictures } from "@/features/model-thumbnails/picture-cache";
import { authApi } from "./api";
import { accessTokenExpiry } from "./token-expiry";
import { signInWithGoogle } from "./firebase";
import { openSessionChannel, persistTokens, readTokens, withRefreshLock, type SessionBroadcast } from "./session-store";
import type { AuthUser, RegisterInput, TokenResponse, GoogleLoginResult, GoogleOnboardingInput } from "./types";

type AuthSessionContextValue = {
  accessToken: string | null;
  isAuthenticated: boolean;
  pending: boolean;
  ready: boolean;
  /**
   * Set when the saved session could not be checked (network down, API timeout, 5xx/429): the session is kept, not
   * signed out, and screens offer [retrySession] instead of a sign-in prompt or an endless spinner (FE#100, FE#103).
   */
  sessionError: string | null;
  retrySession: () => void;
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  loginWithGoogle: () => Promise<GoogleLoginResult>;
  /** Starts the session a sign-in step outside this provider just received (first sign-in of an expert account, BE#235). */
  adoptSession: (response: TokenResponse) => AuthUser;
  completeGoogleOnboarding: (input: GoogleOnboardingInput) => Promise<AuthUser>;
  logout: () => Promise<void>;
  /** Drops the local session without navigating or calling the API (e.g. after a 401 on a public landing page). */
  endSession: () => void;
  register: (input: RegisterInput) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  updateUser: (user: AuthUser) => void;
};

const AuthSessionContext = createContext<AuthSessionContextValue | null>(null);

/**
 * Browser storage that points at one tenant's business objects (the retry keys of unfinished commands, the checkout the
 * user left for PayOS). It must not survive a logout or an account switch: the next account in this tab would otherwise
 * replay the previous account's keys or be sent to its quotation.
 */
function forgetAccountBoundData() {
  resetCommandKeys();
  clearPendingCheckout();
  forgetModelPictures();
}

/** Refresh this long before the access token expires, so a request in flight never carries a token that just lapsed. */
const REFRESH_LEAD_MS = 60_000;
/** A transient refresh failure (network, 5xx, 429) is retried after this delay instead of signing the user out. */
const REFRESH_RETRY_MS = 30_000;
/** Checking the saved session gives up after this long, so a hung request never leaves the app on a spinner. */
const RESTORE_TIMEOUT_MS = 15_000;

/** Network failure, timeout, 408/429 or 5xx: the session may be fine, the API just did not answer. */
export function isTransientAuthError(error: unknown) {
  if (error instanceof ApiError) return error.status === 408 || error.status === 429 || error.status >= 500;
  return true;
}

const RESTORE_UNREACHABLE = "Chưa kết nối được máy chủ FET3D để kiểm tra phiên đăng nhập. Kiểm tra mạng rồi thử lại; bạn chưa bị đăng xuất.";

function toMessage(error: unknown) {
  return messageOf(error, "Không thể hoàn tất xác thực. Vui lòng thử lại.");
}

export function AuthSessionProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [pending, setPending] = useState(false);
  const [ready, setReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  // The account this tab last held: a different account signing in (even without a logout in between) starts clean.
  const lastUserId = useRef<string | null>(null);
  const channel = useRef<ReturnType<typeof openSessionChannel> | null>(null);

  const saveSession = useCallback((response: TokenResponse, explicitLogin = false) => {
    if (explicitLogin && lastUserId.current && lastUserId.current !== response.user.id) forgetAccountBoundData();
    lastUserId.current = response.user.id;
    setSessionError(null);
    setAccessToken(response.accessToken);
    setUser(response.user);
    const tokens = { accessToken: response.accessToken, refreshToken: response.refreshToken };
    persistTokens(tokens);
    channel.current?.post({ type: "session", tokens });
  }, []);

  const clearSession = useCallback(() => {
    setSessionError(null);
    setAccessToken(null);
    setUser(null);
    persistTokens(null);
    channel.current?.post({ type: "logout" });
  }, []);

  // The session cookie is shared by every tab: follow a sign-in, rotation or sign-out made in another one, so this tab
  // never replays a refresh token that another tab already consumed.
  useEffect(() => {
    const adopt = async (tokens: { accessToken: string; refreshToken: string }) => {
      try {
        const currentUser = await authApi.me(tokens.accessToken);
        lastUserId.current = currentUser.id;
        setAccessToken(tokens.accessToken);
        setUser(currentUser);
      } catch {
        // The owning tab keeps the session alive; this tab will pick it up on the next signal.
      }
    };
    const onMessage = (message: SessionBroadcast) => {
      if (message.type === "logout") {
        setAccessToken(null);
        setUser(null);
        forgetAccountBoundData();
        lastUserId.current = null;
      } else {
        void adopt(message.tokens);
      }
    };
    const session = openSessionChannel(onMessage);
    channel.current = session;
    return () => { session.close(); channel.current = null; };
  }, []);

  useEffect(() => {
    let active = true;
    const restore = async () => {
      const tokens = readTokens();
      if (!tokens) {
        if (active) setReady(true);
        return;
      }
      const timeout = new AbortController();
      const timer = window.setTimeout(() => timeout.abort(), RESTORE_TIMEOUT_MS);
      try {
        const currentUser = await authApi.me(tokens.accessToken, timeout.signal);
        if (!active) return;
        lastUserId.current = currentUser.id;
        setAccessToken(tokens.accessToken);
        setUser(currentUser);
      } catch (error) {
        if (!active) return;
        if (isTransientAuthError(error)) {
          // Keep the saved tokens: signing out because the network blinked would lose the session for nothing.
          setSessionError(RESTORE_UNREACHABLE);
          return;
        }
        if (!(error instanceof ApiError) || error.status !== 401) {
          clearSession();
          return;
        }
        try {
          const refreshed = await withRefreshLock(async () => {
            // Another tab may have rotated the token while this one waited for the lock: use its session.
            const latest = readTokens();
            if (latest && latest.refreshToken !== tokens.refreshToken) {
              return { ...(await authApi.me(latest.accessToken).then((user) => ({ user }))), accessToken: latest.accessToken, refreshToken: latest.refreshToken };
            }
            return authApi.refresh(tokens.refreshToken);
          });
          if (active) saveSession(refreshed);
        } catch (refreshError) {
          if (!active) return;
          if (isTransientAuthError(refreshError)) setSessionError(RESTORE_UNREACHABLE);
          // The session is really gone (expired/revoked): whoever signs in next may be another account.
          else { clearSession(); forgetAccountBoundData(); }
        }
      } finally {
        window.clearTimeout(timer);
        if (active) setReady(true);
      }
    };
    void restore();
    return () => { active = false; };
  }, [clearSession, saveSession, restoreAttempt]);

  const retrySession = useCallback(() => {
    setSessionError(null);
    setReady(false);
    setRestoreAttempt((attempt) => attempt + 1);
  }, []);

  // Back online after a failed check: try again without waiting for a click.
  useEffect(() => {
    if (!sessionError) return;
    const onOnline = () => retrySession();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [retrySession, sessionError]);

  // Keep the session alive while the tab is open: renew the access token shortly before it expires (single flight).
  // A rejected refresh means the session family is gone (revoked/expired) and the user must sign in again; a transient
  // failure keeps the current session and tries again later.
  const refreshing = useRef(false);
  useEffect(() => {
    if (!accessToken) return;
    const expiry = accessTokenExpiry(accessToken);
    if (expiry === null) return;
    let cancelled = false;
    let timer = 0;
    const renew = async () => {
      if (cancelled || refreshing.current) return;
      const tokens = readTokens();
      if (!tokens || tokens.accessToken !== accessToken) return;
      refreshing.current = true;
      try {
        const refreshed = await withRefreshLock(async () => {
          const latest = readTokens();
          // A sibling tab already renewed: its broadcast delivers the new session, nothing to rotate here.
          if (!latest || latest.refreshToken !== tokens.refreshToken) return null;
          return authApi.refresh(tokens.refreshToken);
        });
        if (refreshed && !cancelled) saveSession(refreshed);
      } catch (error) {
        if (cancelled) return;
        const rejected = error instanceof ApiError && (error.status === 400 || error.status === 401 || error.status === 403);
        if (rejected) { clearSession(); forgetAccountBoundData(); lastUserId.current = null; }
        else timer = window.setTimeout(() => void renew(), REFRESH_RETRY_MS);
      } finally {
        refreshing.current = false;
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void renew(), Math.max(0, expiry - REFRESH_LEAD_MS - Date.now()));
    };
    // Background tabs throttle timers: re-check as soon as the tab is visible again.
    const onVisible = () => { if (document.visibilityState === "visible") schedule(); };
    schedule();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [accessToken, clearSession, saveSession]);

  const login = useCallback(async (email: string, password: string) => {
    try {
      const response = await authApi.login(email, password);
      saveSession(response, true);
      return response.user;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new Error(toMessage(error));
    }
  }, [saveSession]);

  const adoptSession = useCallback((response: TokenResponse) => {
    saveSession(response, true);
    return response.user;
  }, [saveSession]);

  const loginWithGoogle = useCallback(async () => {
    try {
      const firebaseIdToken = await signInWithGoogle();
      const response = await authApi.loginFirebase(firebaseIdToken);
      if (response.status === "Authenticated") saveSession(response.authentication, true);
      return response;
    } catch (error) {
      throw error;
    }
  }, [saveSession]);

  const completeGoogleOnboarding = useCallback(async (input: GoogleOnboardingInput) => {
    const response = await authApi.completeGoogleOnboarding(input);
    saveSession(response, true);
    return response.user;
  }, [saveSession]);

  const register = useCallback(async (input: RegisterInput) => {
    try {
      await authApi.register(input);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new Error(toMessage(error));
    }
  }, []);

  const requestPasswordReset = useCallback(async (email: string) => {
    setPending(true);
    try {
      await authApi.forgotPassword(email);
    } catch (error) {
      throw new Error(toMessage(error));
    } finally {
      setPending(false);
    }
  }, []);

  const endSession = useCallback(() => {
    clearSession();
    forgetAccountBoundData();
    lastUserId.current = null;
  }, [clearSession]);

  const resetPassword = useCallback(async (email: string, code: string, newPassword: string) => {
    setPending(true);
    try {
      await authApi.resetPassword(email, code, newPassword);
      if (user?.email.toLowerCase() === email.toLowerCase()) endSession();
    } catch (error) {
      throw new Error(toMessage(error));
    } finally {
      setPending(false);
    }
  }, [endSession, user]);

  const logout = useCallback(async () => {
    const token = accessToken;
    clearSession();
    forgetAccountBoundData();
    lastUserId.current = null;
    router.replace(routes.home);
    if (!token) return;
    try {
      await authApi.logout(token);
    } catch {
      // A local logout must succeed even if an expired token is rejected by the API.
    }
  }, [accessToken, clearSession, router]);

  const updateUser = useCallback((nextUser: AuthUser) => {
    setUser(nextUser);
  }, []);

  const value = useMemo<AuthSessionContextValue>(() => ({
    accessToken,
    isAuthenticated: !!user,
    pending,
    ready,
    sessionError,
    retrySession,
    user,
    login,
    loginWithGoogle,
    adoptSession,
    completeGoogleOnboarding,
    logout,
    endSession,
    register,
    requestPasswordReset,
    resetPassword,
    updateUser,
  }), [accessToken, adoptSession, completeGoogleOnboarding, endSession, login, loginWithGoogle, logout, pending, ready, register, requestPasswordReset, resetPassword, retrySession, sessionError, updateUser, user]);

  return <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>;
}

export function useAuthSession() {
  const context = useContext(AuthSessionContext);
  if (!context) throw new Error("useAuthSession must be used inside AuthSessionProvider");
  return context;
}
