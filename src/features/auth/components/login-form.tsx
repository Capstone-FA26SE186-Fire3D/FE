"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CircleAlert } from "lucide-react";
import { messageOf } from "@/api/describe-error";
import { ApiError } from "@/api/types/common";
import { Button } from "@/components/ui/button";
import { LoadingBlock } from "@/components/ui/spinner";
import { PasswordInput } from "@/components/ui/password-input";
import { hasFirebaseAuthConfig } from "@/configs/env";
import { routes } from "@/configs/routes";
import { authApi, firstLoginChallengeOf } from "../api";
import { useAuthSession } from "../auth-session";
import { postLoginRoute } from "../redirect";
import { readTokens } from "../session-store";
import type { RegisterInput } from "../types";
import { Iconsax } from "@/components/ui/iconsax";
import { googleErrorMessage } from "../google-errors";
import type { FirstLoginChallenge, GoogleOnboardingProof } from "../types";
import { FirstLoginVerify } from "./first-login-verify";
import { GoogleIcon } from "./google-icon";

type FieldErrors = Record<string, string>;

// Shown after the server revoked every session (explicit Google link, first local password).
const sessionNotices: Record<string, string> = {
  "google-linked": "Google đã được liên kết với tài khoản của bạn. Vì lý do bảo mật, mọi phiên đăng nhập đã được thu hồi: hãy đăng nhập lại bằng email hoặc Google.",
  "first-password-changed": "Mật khẩu đã được đổi. Hãy đăng nhập lại bằng email và mật khẩu mới.",
  "password-set": "Mật khẩu FET3D đã được đặt. Vì lý do bảo mật, mọi phiên đăng nhập đã được thu hồi: hãy đăng nhập lại bằng email và mật khẩu mới hoặc bằng Google.",
};

function errorCode(error: unknown) {
  const code = error instanceof ApiError ? error.payload?.code : undefined;
  return typeof code === "string" ? code : undefined;
}

function errorMessage(error: unknown, fallback: string) {
  return messageOf(error, fallback);
}

function toFieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError)) return {};
  const errors = error.payload?.errors;
  if (typeof errors !== "object" || errors === null || Array.isArray(errors)) return {};

  return Object.fromEntries(Object.entries(errors).flatMap(([key, value]) => {
    const message = Array.isArray(value) ? value.find((item): item is string => typeof item === "string") : value;
    return typeof message === "string" ? [[key.toLowerCase(), message]] : [];
  }));
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="field-error">{message}</span> : null;
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const { accessToken, isAuthenticated, login, loginWithGoogle, completeGoogleOnboarding, ready, register, user } = useAuthSession();
  const [googleOnboarding, setGoogleOnboarding] = useState<{ proof: GoogleOnboardingProof | null; recovery?: boolean } | null>(null);
  const [proofExpired, setProofExpired] = useState(false);
  // First sign-in of an account an admin created (BE#235): the password was right, the email is not verified yet.
  const [firstLogin, setFirstLogin] = useState<FirstLoginChallenge | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [accountType, setAccountType] = useState<"trainee" | "organization">("trainee");
  const [username, setUsername] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [organizationAddress, setOrganizationAddress] = useState("");
  const [organizationPhoneNumber, setOrganizationPhoneNumber] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpNotice, setOtpNotice] = useState("");
  const [existingEmail, setExistingEmail] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [otpPending, setOtpPending] = useState(false);
  const registrationError = useRef<HTMLDivElement>(null);
  const [otpWait, setOtpWait] = useState(0);
  const otpUntil = useRef(0);
  useEffect(() => {
    if (mode === "register" && message && !otpPending) {
      registrationError.current?.focus({ preventScroll: true });
      registrationError.current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [mode, message, otpPending]);
  const waitingForOtp = otpWait > 0;
  useEffect(() => {
    if (!waitingForOtp) return;
    const timer = window.setInterval(() => setOtpWait(Math.max(0, Math.ceil((otpUntil.current - Date.now()) / 1000))), 250);
    return () => window.clearInterval(timer);
  }, [waitingForOtp]);
  const handleOtpFailure = (error: unknown, fallback: string) => {
    setFieldErrors(toFieldErrors(error));
    if (errorCode(error) === "EMAIL_EXISTS") setExistingEmail(email.trim());
    if (error instanceof ApiError && (error.status === 429 || errorCode(error) === "OTP_RATE_LIMITED")) {
      const seconds = Math.max(1, Math.ceil(error.retryAfterSeconds ?? 60));
      otpUntil.current = Date.now() + seconds * 1000;
      setOtpWait(seconds);
      setMessage("Bạn đã yêu cầu mã quá nhiều lần. Hãy chờ đến khi có thể gửi lại.");
    } else setMessage(errorMessage(error, fallback));
  };
  const [googleWait, setGoogleWait] = useState<{ until: number; seconds: number } | null>(null);
  const googleRequestRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const initialStage = useRef(true);
  const sessionNotice = sessionNotices[params.get("notice") ?? ""];
  const requestedNext = params.get("next");

  useEffect(() => {
    if (initialStage.current) { initialStage.current = false; return; }
    if (!document.activeElement?.closest(".auth-tabs")) headingRef.current?.focus();
  }, [mode, googleOnboarding]);

  useEffect(() => {
    const proof = googleOnboarding?.proof;
    if (!proof) return;
    const timer = window.setTimeout(() => setProofExpired(true), Math.min(Math.max(0, Date.parse(proof.expiresAt) - Date.now()), 2147483647));
    return () => window.clearTimeout(timer);
  }, [googleOnboarding]);

  // Session restoration, password, first-login verification and Google all converge here.
  const destination = ready && isAuthenticated ? postLoginRoute(user, requestedNext) : null;
  useEffect(() => {
    if (!destination) return;
    const loginUrl = window.location.href;
    router.replace(destination);
    const timer = window.setTimeout(() => {
      // Never interrupt another navigation or discard a session held only in memory.
      if (window.location.href !== loginUrl || window.location.pathname !== routes.login) return;
      if (accessToken && readTokens()?.accessToken === accessToken) window.location.replace(destination);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [accessToken, destination, router]);

  const googleWaitUntil = googleWait?.until;
  useEffect(() => {
    if (!googleWaitUntil) return;
    const timer = window.setInterval(() => {
      setGoogleWait((wait) => {
        if (!wait) return null;
        const seconds = Math.max(0, Math.ceil((wait.until - Date.now()) / 1000));
        return seconds ? { ...wait, seconds } : null;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [googleWaitUntil]);

  const waitForGoogle = (error: unknown) => {
    if (!(error instanceof ApiError)) return;
    const code = errorCode(error);
    if (code !== "ONBOARDING_RETRY_REQUIRED" && error.status !== 429) return;
    const seconds = error.retryAfterSeconds ?? (code === "ONBOARDING_RETRY_REQUIRED" ? 1 : 60);
    setGoogleWait(seconds ? { until: Date.now() + seconds * 1000, seconds } : null);
  };

  if (destination) {
    return <div className="auth-redirect">
      <LoadingBlock label="Bạn đã đăng nhập. Đang chuyển hướng…" />
      <p><a href={destination}>Mở trang làm việc ngay</a></p>
    </div>;
  }

  const clearRegistrationProof = () => {
    setOtp("");
    setOtpSent(false);
    setOtpNotice("");
  };

  const selectMode = (nextMode: "login" | "register") => {
    setGoogleOnboarding(null);
    setGoogleWait(null);
    setProofExpired(false);
    setMode(nextMode);
    setMessage("");
    setFieldErrors({});
    setExistingEmail("");
    if (nextMode === "login") clearRegistrationProof();
  };

  const changeEmail = (value: string) => {
    setEmail(value);
    clearRegistrationProof();
    setExistingEmail("");
    setFieldErrors((current) => ({ ...current, email: "" }));
  };

  const requestOtp = async (event: React.MouseEvent<HTMLButtonElement>) => {
    if (otpPending || submitting || otpUntil.current > Date.now() || !event.currentTarget.form?.reportValidity()) return;
    if (password !== confirmPassword) {
      setMessage("");
      setFieldErrors({ confirmpassword: "Mật khẩu xác nhận chưa khớp." });
      event.currentTarget.form.querySelector<HTMLInputElement>("#registration-confirm")?.focus();
      return;
    }
    setMessage("");
    setFieldErrors({});
    setExistingEmail("");
    setOtpNotice("");
    setOtpPending(true);
    try {
      await authApi.requestRegistrationOtp(email.trim());
      setOtpSent(true);
      setOtp("");
      setOtpNotice("Yêu cầu gửi mã OTP đã được tiếp nhận. Nhập mã gồm 6 chữ số trong email của bạn.");
    } catch (error) {
      handleOtpFailure(error, "Không thể gửi mã OTP. Vui lòng thử lại.");
    } finally {
      setOtpPending(false);
    }
  };

  const resendRegistrationOtp = async () => {
    if (otpPending || submitting || otpUntil.current > Date.now()) return;
    setMessage("");
    setFieldErrors({});
    setExistingEmail("");
    setOtpNotice("");
    setOtpPending(true);
    try {
      await authApi.resendVerification(email.trim());
      setOtp("");
      setOtpSent(true);
      setOtpNotice("Đã yêu cầu mã OTP mới. Mã và xác minh trước đó không còn hiệu lực.");
    } catch (error) {
      handleOtpFailure(error, "Không thể gửi lại mã OTP. Vui lòng thử lại.");
    } finally {
      setOtpPending(false);
    }
  };

  const registrationInput = (registrationToken: string): RegisterInput => {
    const base = { email: email.trim(), password, confirmPassword, fullName: fullName.trim() || undefined, registrationToken };
    return accountType === "organization"
      ? { ...base, accountType, organizationName: organizationName.trim(), organizationAddress: organizationAddress.trim(), organizationPhoneNumber: organizationPhoneNumber.trim() }
      : { ...base, accountType, username: username.trim().toLowerCase() };
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessage("");
    setFieldErrors({});

    if (mode === "login") {
      setSubmitting(true);
      try {
        await login(email.trim(), password);
      } catch (error) {
        const challenge = errorCode(error) === "FIRST_LOGIN_VERIFICATION_REQUIRED" && error instanceof ApiError ? firstLoginChallengeOf(error.payload) : null;
        setSubmitting(false);
        if (challenge) { setPassword(""); setFirstLogin(challenge); return; }
        setFieldErrors(toFieldErrors(error));
        setMessage(errorMessage(error, "Không thể đăng nhập. Vui lòng thử lại."));
      }
      return;
    }

    if (googleOnboarding) {
      const proof = googleOnboarding.proof;
      if (googleRequestRef.current || googleWait) return;
      if (!proof || proofExpired || Date.parse(proof.expiresAt) <= Date.now()) { setProofExpired(!!proof); return; }
      googleRequestRef.current = true;
      setSubmitting(true);
      try {
        const input = accountType === "trainee"
          ? { onboardingToken: proof.token, accountType, username: username.trim().toLowerCase() }
          : { onboardingToken: proof.token, accountType, organizationName: organizationName.trim(), organizationAddress: organizationAddress.trim(), organizationPhoneNumber: organizationPhoneNumber.trim() };
        await completeGoogleOnboarding(input);
        setGoogleOnboarding(null);
      } catch (error) {
        setFieldErrors(toFieldErrors(error));
        const code = errorCode(error);
        const recovery = !(error instanceof ApiError) || ["ONBOARDING_ALREADY_COMPLETED", "IDEMPOTENCY_KEY_CONFLICT"].includes(code ?? "");
        setMessage(recovery && !(error instanceof ApiError)
          ? `${googleErrorMessage(error)} Chưa xác định được kết quả tạo tài khoản. Bấm Tiếp tục với Google để kiểm tra và đăng nhập.`
          : googleErrorMessage(error));
        if (recovery) setGoogleOnboarding({ proof: null, recovery: true });
        waitForGoogle(error);
        if (["ONBOARDING_TOKEN_EXPIRED", "ONBOARDING_TOKEN_INVALID"].includes(errorCode(error) ?? "")) { setProofExpired(true); setGoogleOnboarding({ proof: null }); }
        if (["ACCOUNT_LINK_REQUIRED", "EMAIL_EXISTS"].includes(errorCode(error) ?? "")) setExistingEmail(proof.email);
      } finally { googleRequestRef.current = false; setSubmitting(false); }
      return;
    }

    if (!otpSent || otp.length !== 6) {
      setFieldErrors({ otp: "Nhập mã OTP gồm 6 chữ số trước khi tạo tài khoản." });
      return;
    }

    setSubmitting(true);
    let registrationToken: string;
    try {
      registrationToken = (await authApi.verifyRegistrationOtp(email.trim(), otp)).registrationToken;
    } catch (error) {
      setFieldErrors({ ...toFieldErrors(error), otp: errorMessage(error, "Mã OTP không hợp lệ hoặc đã hết hạn.") });
      setMessage(errorMessage(error, "Mã OTP không hợp lệ hoặc đã hết hạn."));
      setSubmitting(false);
      return;
    }

    try {
      await register(registrationInput(registrationToken));
    } catch (error) {
      setFieldErrors(toFieldErrors(error));
      setMessage(errorMessage(error, "Không thể tạo tài khoản. Vui lòng kiểm tra lại thông tin."));
      clearRegistrationProof();
      setSubmitting(false);
      return;
    }

    try {
      await login(email.trim(), password);
    } catch {
      clearRegistrationProof();
      setPassword("");
      setConfirmPassword("");
      setMode("login");
      setMessage("Tài khoản đã được tạo. Đăng nhập tự động chưa thành công; hãy đăng nhập bằng email và mật khẩu vừa tạo.");
      setSubmitting(false);
    }
  };

  const submitGoogle = async () => {
    if (googleRequestRef.current || googleWait) return;
    googleRequestRef.current = true;
    setMessage("");
    setFieldErrors({});
    setSubmitting(true);
    try {
      if (googleOnboarding) setGoogleOnboarding({ proof: null, recovery: googleOnboarding.recovery });
      const result = await loginWithGoogle();
      if (result.status === "Authenticated") setGoogleOnboarding(null);
      else if (result.status === "OnboardingRequired") {
        setGoogleOnboarding({ proof: result.onboarding });
        setProofExpired(!!result.onboarding && Date.parse(result.onboarding.expiresAt) <= Date.now());
        setMode("register"); setAccountType("trainee"); setExistingEmail("");
        setUsername(""); setOrganizationName(""); setOrganizationAddress(""); setOrganizationPhoneNumber("");
        setPassword(""); setConfirmPassword(""); clearRegistrationProof();
        if (result.onboarding) setEmail(result.onboarding.email);
      } else {
        setGoogleOnboarding(null);
        setMode("login");
        setMessage("Email này đã có tài khoản. Đăng nhập bằng email và mật khẩu để tiếp tục; Google chưa được liên kết.");
      }
    } catch (error) {
      setMessage(googleErrorMessage(error));
      waitForGoogle(error);
    } finally { googleRequestRef.current = false; setSubmitting(false); }
  };

  if (firstLogin) {
    return <FirstLoginVerify challenge={firstLogin} onDone={() => setFirstLogin(null)} onBack={(reason) => { setFirstLogin(null); setMessage(reason ?? ""); }} />;
  }

  const emailRegistration = mode === "register" && !googleOnboarding;
  const feedback = message && <div ref={registrationError} tabIndex={-1} role="alert" aria-label="Lỗi xác thực" className="form-message"><CircleAlert aria-hidden="true" size={18} /><div><strong>Thông báo từ FET3D</strong><p>{message}</p><button type="button" disabled={submitting} onClick={() => { setMessage(""); if (!emailRegistration) headingRef.current?.focus(); }}>Kiểm tra thông tin và thử lại</button></div></div>;
  return (
    <form className="login-panel" onSubmit={submit} aria-describedby="auth-note">
      {!googleOnboarding && <div className="auth-tabs" role="tablist" aria-label="Xác thực">
        {(["login", "register"] as const).map((item) => <button key={item} id={`auth-tab-${item}`} type="button" role="tab"
          disabled={submitting || otpPending} aria-selected={mode === item} aria-controls={mode === item ? "auth-content" : undefined}
          tabIndex={mode === item ? 0 : -1} onClick={() => selectMode(item)} onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? "login" : event.key === "End" ? "register" : item === "login" ? "register" : "login";
            if (next !== item) selectMode(next);
            document.getElementById(`auth-tab-${next}`)?.focus();
          }}>{item === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>)}
      </div>}
      <div className="auth-content" id="auth-content" role={googleOnboarding ? undefined : "tabpanel"} aria-labelledby={googleOnboarding ? undefined : `auth-tab-${mode}`}>
      <h1 ref={headingRef} tabIndex={-1}>{googleOnboarding ? "Hoàn thiện tài khoản Google" : mode === "login" ? "Đăng nhập FET3D" : "Tạo tài khoản"}</h1>
      <p id="auth-note">{googleOnboarding ? "Chọn loại tài khoản và hoàn thiện thông tin để tiếp tục." : mode === "login" ? "Tiếp tục học với tài khoản của bạn." : otpSent ? "Bước 2 / 2 · Xác minh email" : "Bước 1 / 2 · Thông tin tài khoản"}</p>
      {sessionNotice && !message && <div role="status" className="verification-panel"><p>{sessionNotice}</p></div>}
      {!emailRegistration && feedback}
      {googleOnboarding && <div className="verification-panel" role="status"><p>{googleOnboarding.recovery ? "Bấm Tiếp tục với Google để kiểm tra tài khoản và nhận phiên đăng nhập." : !googleOnboarding.proof ? "Hiện chưa thể tạo tài khoản Google vì dịch vụ chưa cung cấp xác minh cần thiết. Bạn có thể thử lại Google hoặc đăng ký bằng email." : proofExpired ? "Xác minh đã hết hạn. Hãy thử lại Google." : `Đang hoàn thiện cho ${googleOnboarding.proof.email}`}</p></div>}
      {googleWait && <p className="verification-status" role="status">Có thể thử lại sau {googleWait.seconds} giây.</p>}
      <fieldset className="auth-fields" disabled={submitting || otpPending} hidden={mode === "register" && otpSent && !googleOnboarding}>
      {mode === "register" && <>
        <fieldset className="account-type-fieldset">
          <legend>Loại tài khoản</legend>
          <div className="account-type-options">
            <label className={`account-type-card ${accountType === "trainee" ? "is-selected" : ""}`}>
              <Iconsax name="user" />
              <span className="account-type-copy"><strong>Học viên</strong><small>Học kiến thức và tham gia tập huấn.</small></span>
              <input className="account-type-radio" type="radio" name="account-type" checked={accountType === "trainee"} onChange={() => setAccountType("trainee")} />
            </label>
            <label className={`account-type-card ${accountType === "organization" ? "is-selected" : ""}`}>
              <Iconsax name="buildings" />
              <span className="account-type-copy"><strong>Tổ chức</strong><small>Quản lý BIM, IFC và kịch bản diễn tập.</small></span>
              <input className="account-type-radio" type="radio" name="account-type" checked={accountType === "organization"} onChange={() => setAccountType("organization")} />
            </label>
          </div>
        </fieldset>
        {!googleOnboarding && <label className="form-field">Họ và tên <span className="field-optional">(không bắt buộc)</span><input maxLength={200} value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" aria-invalid={!!fieldErrors.fullname} /> <FieldError message={fieldErrors.fullname} /></label>}
        {accountType === "trainee" ? <label className="form-field">Tên người dùng<input required minLength={3} maxLength={30} pattern="[a-z0-9._\-]{3,30}" aria-label="Tên người dùng" aria-describedby="username-hint" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" aria-invalid={!!fieldErrors.username} /> <small id="username-hint">3–30 ký tự gồm chữ thường a–z, số, dấu chấm, gạch dưới hoặc gạch nối. Ví dụ nguyen_an.</small> <FieldError message={fieldErrors.username} /></label> : <>
          <label className="form-field">Tên tổ chức<input required maxLength={200} value={organizationName} onChange={(event) => setOrganizationName(event.target.value)} aria-invalid={!!fieldErrors.organizationname} /> <FieldError message={fieldErrors.organizationname} /></label>
          <label className="form-field">Địa chỉ tổ chức<input required maxLength={500} value={organizationAddress} onChange={(event) => setOrganizationAddress(event.target.value)} aria-invalid={!!fieldErrors.organizationaddress} /> <FieldError message={fieldErrors.organizationaddress} /></label>
          <label className="form-field">Điện thoại tổ chức<input required maxLength={16} pattern="\+?[0-9]{6,15}" type="tel" aria-label="Điện thoại tổ chức" aria-describedby="phone-hint" value={organizationPhoneNumber} onChange={(event) => setOrganizationPhoneNumber(event.target.value)} autoComplete="tel" aria-invalid={!!fieldErrors.organizationphonenumber} /> <small id="phone-hint">Nhập 6–15 chữ số liền nhau, có thể bắt đầu bằng dấu +. Ví dụ 0901234567.</small> <FieldError message={fieldErrors.organizationphonenumber} /></label>
        </>}
      </>}
      {!googleOnboarding && <>
      <label className="form-field">Email<input required type="email" maxLength={254} value={email} onChange={(event) => changeEmail(event.target.value)} autoComplete="email" aria-invalid={!!fieldErrors.email} /> <FieldError message={fieldErrors.email} /></label>
      <label className="form-field">Mật khẩu<PasswordInput visibilityLabel="mật khẩu" required minLength={mode === "register" ? 6 : undefined} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} aria-invalid={!!fieldErrors.password} aria-label="Mật khẩu" /> <FieldError message={fieldErrors.password} /></label>
      {mode === "login" && <Link className="justify-self-end text-sm underline" href={routes.forgotPassword}>Quên mật khẩu?</Link>}
      {mode === "register" && <label className="form-field">Xác nhận mật khẩu<PasswordInput id="registration-confirm" aria-describedby={fieldErrors.confirmpassword ? "confirm-error" : undefined} visibilityLabel="xác nhận mật khẩu" required minLength={6} maxLength={128} value={confirmPassword} onChange={(event) => { setConfirmPassword(event.target.value); setFieldErrors((fields) => ({ ...fields, confirmpassword: "" })); }} autoComplete="new-password" aria-invalid={!!fieldErrors.confirmpassword} aria-label="Xác nhận mật khẩu" /> <span id="confirm-error"><FieldError message={fieldErrors.confirmpassword} /></span></label>}
      </>}
      </fieldset>
      {mode === "register" && !googleOnboarding && <section className="verification-panel" aria-labelledby="registration-verification-title">
        <h2 id="registration-verification-title">Xác minh email</h2>
        {feedback}
        {otpSent && <Button type="button" variant="quiet" disabled={submitting || otpPending} onClick={clearRegistrationProof}><Iconsax name="arrow-left" size={16} /> Sửa thông tin</Button>}
        {!otpSent ? <Button type="button" variant="secondary" disabled={!ready || otpPending || submitting || waitingForOtp} onClick={(event) => void requestOtp(event)}>{waitingForOtp ? `Gửi lại sau ${otpWait} giây` : otpPending ? "Đang gửi…" : "Gửi mã OTP"}</Button> : <>
          <p>Nhập mã 6 chữ số đã gửi đến <strong>{email}</strong>.</p>
          <label className="form-field">Mã OTP<input required inputMode="numeric" pattern="[0-9]{6}" minLength={6} maxLength={6} value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, ""))} autoComplete="one-time-code" aria-invalid={!!fieldErrors.otp} /> <FieldError message={fieldErrors.otp} /></label>
          <Button type="button" variant="secondary" disabled={otpPending || submitting || waitingForOtp} onClick={() => void resendRegistrationOtp()}>{waitingForOtp ? `Gửi lại sau ${otpWait} giây` : otpPending ? "Đang gửi…" : "Gửi lại mã OTP"}</Button>
        </>}
        {otpNotice && <p className="verification-status" role="status">{otpNotice}</p>}
      </section>}
      {existingEmail && mode === "register" && <section className="verification-panel" aria-labelledby="existing-email-title">
        <h2 id="existing-email-title">Email đã có tài khoản</h2>
        <p><strong>{existingEmail}</strong> đã được đăng ký. Hãy đăng nhập hoặc sử dụng chức năng quên mật khẩu.</p>
        <Button type="button" variant="secondary" onClick={() => selectMode("login")}>Đăng nhập</Button>
      </section>}
      {!googleOnboarding && (mode === "login" || otpSent) && <Button disabled={!ready || submitting || (mode === "register" && otp.length !== 6)} className="form-submit" type="submit">{submitting ? "Đang xử lý…" : mode === "login" ? "Đăng nhập" : "Xác thực và tạo tài khoản"}</Button>}
      {googleOnboarding && <><Button className="form-submit" type="submit" disabled={submitting || !!googleWait || !googleOnboarding.proof || proofExpired}>{submitting ? "Đang hoàn tất…" : "Hoàn tất tài khoản"}</Button><Button type="button" variant="secondary" disabled={submitting || !!googleWait} onClick={() => void submitGoogle()}><GoogleIcon /> {googleOnboarding.recovery ? "Tiếp tục với Google" : "Thử lại Google"}</Button><Button type="button" variant="quiet" disabled={submitting} onClick={() => selectMode("register")}>Đăng ký bằng email</Button><Button type="button" variant="quiet" disabled={submitting} onClick={() => selectMode("login")}><Iconsax name="arrow-left" size={16} /> Đăng nhập bằng email</Button></>}
      {mode === "login" && <Button disabled={!ready || !hasFirebaseAuthConfig || submitting || !!googleWait} className="google-sign-in" type="button" variant="secondary" onClick={() => void submitGoogle()}><GoogleIcon /> Tiếp tục với Google</Button>}
      </div>
    </form>
  );
}
