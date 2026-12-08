"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNow } from "@/api/use-now";
import { Button } from "@/components/ui/button";
import { PasswordInput } from "@/components/ui/password-input";
import { routes } from "@/configs/routes";
import { useAuthSession } from "../auth-session";

const resendDelayMs = 60_000;

export function ForgotPasswordForm() {
  const { pending, requestPasswordReset, resetPassword } = useAuthSession();
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const now = useNow(step === "code", 1000);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  useEffect(() => { heading.current?.focus(); }, [step]);

  const requestCode = async () => {
    setError("");
    try {
      const address = email.trim();
      await requestPasswordReset(address);
      setEmail(address);
      setCode("");
      setResendAt(Date.now() + resendDelayMs);
      setStep("code");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể yêu cầu mã OTP. Vui lòng thử lại.");
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (step === "email") {
      await requestCode();
      return;
    }

    setError("");
    if (!newPassword.trim() || newPassword !== confirmation) {
      setError(!newPassword.trim() ? "Mật khẩu mới không được chỉ chứa khoảng trắng." : "Mật khẩu xác nhận chưa khớp.");
      return;
    }
    try {
      await resetPassword(email, code, newPassword);
      setCode("");
      setNewPassword("");
      setConfirmation("");
      setStep("done");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Không thể đặt lại mật khẩu. Vui lòng thử lại.");
    }
  };

  const changeEmail = () => {
    setCode("");
    setNewPassword("");
    setConfirmation("");
    setError("");
    setStep("email");
  };

  if (step === "done") return <section className="login-panel">
    <h1 ref={heading} tabIndex={-1}>Đã đặt lại mật khẩu</h1>
    <Button asChild><Link href={routes.login}>Đăng nhập</Link></Button>
  </section>;

  return <form className="login-panel" onSubmit={submit}>
    <h1 ref={heading} tabIndex={-1}>{step === "email" ? "Quên mật khẩu?" : "Đặt lại mật khẩu"}</h1>
    {step === "email" ? <>
      <p>Nhập email tài khoản để yêu cầu mã OTP.</p>
      <label className="form-field">Email<input required type="email" maxLength={254} autoComplete="email" value={email} disabled={pending} onChange={event => setEmail(event.target.value)} /></label>
    </> : <>
      <p>Nếu tài khoản đủ điều kiện, mã OTP gồm 6 chữ số sẽ được gửi đến <strong>{email}</strong>. Mã có hiệu lực trong 10 phút.</p>
      <fieldset className="auth-fields" disabled={pending}>
        <label className="form-field">Mã OTP<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ""))} /></label>
        <label className="form-field">Mật khẩu mới<PasswordInput aria-label="Mật khẩu mới" visibilityLabel="mật khẩu mới" required minLength={6} maxLength={128} autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label>
        <label className="form-field">Xác nhận mật khẩu mới<PasswordInput aria-label="Xác nhận mật khẩu mới" visibilityLabel="xác nhận mật khẩu mới" required minLength={6} maxLength={128} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
      </fieldset>
    </>}
    {error && <p role="alert">{error}</p>}
    <Button className="form-submit" type="submit" disabled={pending}>
      {step === "email" ? (pending ? "Đang yêu cầu…" : "Gửi mã OTP") : (pending ? "Đang xử lý…" : "Đặt lại mật khẩu")}
    </Button>
    {step === "code" && <>
      <Button type="button" variant="secondary" disabled={pending || wait > 0} onClick={() => void requestCode()}>{wait > 0 ? `Gửi lại mã sau ${wait} giây` : "Gửi lại mã"}</Button>
      <Button type="button" variant="quiet" disabled={pending} onClick={changeEmail}>Sửa email</Button>
    </>}
  </form>;
}
