import { EXPOSED } from "./api-headers";
import { expect, test } from "@playwright/test";
import { authApi } from "../../src/features/auth/api";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/buildings?*", (route) => route.fulfill({ json: { items: [], totalCount: 0, page: 1, pageSize: 50 } }));
});

test("registration rejects mismatched passwords and respects OTP backoff", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  let requests = 0;
  await page.route("**/api/auth/registration/request-otp", (route) => {
    requests++;
    return route.fulfill({ status: 429, headers: { ...EXPOSED, "Retry-After": "60" }, json: { code: "OTP_RATE_LIMITED" } });
  });
  await page.goto("/login");
  await page.getByRole("tab", { name: "Đăng nhập" }).press("ArrowRight");
  await expect(page.getByRole("tabpanel", { name: "Tạo tài khoản" })).toBeVisible();
  await page.getByLabel("Tên người dùng").fill("trainee_test");
  await page.getByLabel("Email", { exact: true }).fill("test@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("first-password");
  const confirm = page.getByLabel("Xác nhận mật khẩu", { exact: true });
  await confirm.fill("second-password");
  const send = page.getByRole("button", { name: "Gửi mã OTP" });
  await send.click();
  await expect(confirm).toBeFocused();
  expect(requests).toBe(0);
  await confirm.fill("first-password");
  await send.click();
  await expect(page.getByRole("alert", { name: "Lỗi xác thực" })).toBeInViewport();
  const countdown = page.getByRole("button", { name: /Gửi lại sau \d+ giây/ });
  await expect(countdown).toBeDisabled();
  await expect(countdown).toBeInViewport();
  expect(requests).toBe(1);
});

test("login screen uses a Fire3D password session and keeps Google optional", async ({ page }) => {
  await page.goto("/login");

  await expect(page.getByText("Đăng nhập FET3D")).toBeVisible();
  await expect(page.getByText("Tài khoản trải nghiệm")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tiếp tục với Google" })).toBeVisible();
  await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("heading", { name: "Quên mật khẩu?" })).toBeVisible();
});

test("password recovery requests an email OTP and resets with the six-digit code", async ({ page }) => {
  const email = "recovery@fire3d.test";
  const requests: unknown[] = [];
  const resets: unknown[] = [];
  await page.route("**/api/auth/forgot-password", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: {} });
  });
  await page.route("**/api/auth/reset-password", async (route) => {
    resets.push(route.request().postDataJSON());
    if (resets.length === 1) {
      await route.fulfill({ status: 400, json: { code: "INVALID_RESET_CODE" } });
      return;
    }
    await route.fulfill({ status: 204 });
  });

  await page.goto("/forgot-password");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();
  await expect(page.getByRole("heading", { name: "Đặt lại mật khẩu" })).toBeVisible();
  expect(requests).toEqual([{ email }]);
  await expect(page.getByRole("button", { name: /Gửi lại mã/ })).toBeDisabled();

  const code = page.getByLabel("Mã OTP", { exact: true });
  const password = page.getByLabel("Mật khẩu mới", { exact: true });
  const confirmation = page.getByLabel("Xác nhận mật khẩu mới", { exact: true });
  const submit = page.getByRole("button", { name: "Đặt lại mật khẩu", exact: true });
  await code.fill("987654");
  await password.fill("new-password");
  await confirmation.fill("wrong-confirmation");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Mật khẩu xác nhận chưa khớp.");
  expect(resets).toEqual([]);

  await confirmation.fill("new-password");
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Mã OTP chưa đúng.");
  await code.fill("012345");
  await submit.click();
  await expect(page.getByRole("heading", { name: "Đã đặt lại mật khẩu" })).toBeVisible();
  expect(resets).toEqual([
    { email, code: "987654", newPassword: "new-password" },
    { email, code: "012345", newPassword: "new-password" },
  ]);
  await page.getByRole("main").getByRole("link", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("an old password reset link returns to the OTP request form", async ({ page }) => {
  await page.goto("/reset-password?token=old-format");
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole("heading", { name: "Quên mật khẩu?" })).toBeVisible();
});

test("password login posts credentials directly to the Fire3D API", async ({ page }) => {
  let payload: unknown;

  await page.route("**/api/auth/login", async (route) => {
    payload = route.request().postDataJSON();
    await route.fulfill({
      json: {
        accessToken: "access-token",
        refreshToken: "refresh-token",
        user: { id: "org-user", email: "owner@fire3d.test", fullName: "Owner", role: 1, organizationId: "org-1" },
      },
    });
  });

  await page.goto("/login?next=/workspace/buildings");
  await page.getByLabel("Email").fill("owner@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  await expect.poll(() => payload).toEqual({ email: "owner@fire3d.test", password: "safe-password-123" });
});

test("a stalled client redirect falls back to one document navigation after login", async ({ page }) => {
  const user = { id: "org-user", email: "owner@fire3d.test", fullName: "Owner", role: 1, organizationId: "org-1" };
  await page.route("**/api/auth/login", route => route.fulfill({ json: { accessToken: "access", refreshToken: "refresh", user } }));
  await page.route("**/api/auth/me", route => route.fulfill({ json: user }));
  let documents = 0;
  let resume: (() => void) | undefined;
  const stalled = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/workspace/buildings*", async route => {
    if (route.request().isNavigationRequest()) documents++;
    else if (route.request().headers().rsc) await stalled;
    await route.continue();
  });
  try {
    await page.goto("/login?next=/workspace/buildings");
    await page.getByLabel("Email").fill(user.email);
    await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/buildings$/, { timeout: 9000 });
    expect(documents).toBe(1);
  } finally { resume?.(); }
});

test("login keeps the session in a cookie that a new tab and a reload restore", async ({ page, context }) => {
  const user = { id: "org-user", email: "owner@fire3d.test", fullName: "Owner", role: 1, organizationId: "org-1" };
  await context.route("**/api/auth/login", (route) => route.fulfill({ json: { accessToken: "access-token", refreshToken: "refresh-token", user } }));
  await context.route("**/api/auth/me", (route) => route.fulfill({ json: user }));
  await context.route("**/api/auth/logout", (route) => route.fulfill({ status: 204 }));

  await page.goto("/login?next=/learn");
  await page.getByLabel("Email").fill("owner@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  await expect.poll(async () => (await context.cookies()).find((cookie) => cookie.name === "fire3d_session")?.sameSite).toBe("Lax");
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage }).includes("refresh-token"))).toBe(false);

  const other = await context.newPage();
  await other.goto("/learn");
  await expect(other.getByRole("button", { name: "Mở menu tài khoản của Owner" })).toBeVisible();

  await other.getByRole("button", { name: "Mở menu tài khoản của Owner" }).click();
  await other.getByRole("menuitem", { name: /Đăng xuất/ }).click();
  await expect.poll(async () => (await context.cookies()).some((cookie) => cookie.name === "fire3d_session")).toBe(false);
});

test("login displays the backend ProblemDetails message unchanged", async ({ page }) => {
  await page.route("**/api/auth/login", (route) => route.fulfill({
    status: 403,
    contentType: "application/problem+json",
    body: JSON.stringify({
      title: "Verify your email before signing in.",
      detail: "Check the fields listed below.",
      code: "EMAIL_NOT_VERIFIED",
    }),
  }));

  await page.goto("/login");
  await page.getByLabel("Email").fill("pending@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByRole("button", { name: "Đăng nhập" }).click();

  await expect(page.getByText("Thông báo từ FET3D")).toBeVisible();
  await expect(page.getByRole("alert", { name: "Lỗi xác thực" })).toContainText("Hãy xác minh email trước khi đăng nhập.");
  await expect
    .poll(() => page.locator(".form-message").evaluate((node) => node.previousElementSibling?.id))
    .toBe("auth-note");
});

test("header shows the personal account state for a restored Fire3D session", async ({ page }) => {
  const user = {
    id: "trainee-test",
    email: "trainee@fire3d.test",
    fullName: "Người dùng thử",
    role: 2,
    organizationId: null,
  };

  await page.addInitScript((tokens) => {
    sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify(tokens));
  }, { accessToken: "test-access-token", refreshToken: "test-refresh-token" });
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: user }));

  await page.goto("/learn");

  await expect(
    page.getByRole("button", { name: "Mở menu tài khoản của Người dùng thử" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Mở menu tài khoản của Người dùng thử" }).click();
  await expect(page.getByRole("menuitem", { name: "Không gian của tôi" })).toHaveAttribute("href", "/learning-hub");
  await expect(page.getByRole("link", { name: "Đăng nhập", exact: true })).toHaveCount(0);
});

test("Google login unwraps the authenticated session returned by Fire3D", async () => {
  const authentication = {
    accessToken: "access-token",
    refreshToken: "refresh-token",
    user: { id: "trainee-test", email: "trainee@fire3d.test", fullName: "Người dùng thử", role: 2 as const, organizationId: null },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ status: "Authenticated", authentication }), {
    headers: { "content-type": "application/json" },
  });

  try {
    await expect(authApi.loginFirebase("firebase-id-token")).resolves.toEqual({ status: "Authenticated", authentication });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("trainee registration verifies an OTP before creating an account", async ({ page }) => {
  let otpRequestPayload: unknown;
  let otpVerificationPayload: unknown;
  let registrationPayload: unknown;
  const requestOrder: string[] = [];

  await page.route("**/api/auth/registration/request-otp", async (route) => {
    otpRequestPayload = route.request().postDataJSON();
    await route.fulfill({ status: 202 });
  });
  await page.route("**/api/auth/registration/verify-otp", async (route) => {
    requestOrder.push("verify-otp");
    otpVerificationPayload = route.request().postDataJSON();
    await route.fulfill({ json: { registrationToken: "registration-proof", expiresAt: "2026-10-01T12:00:00Z" } });
  });

  await page.route("**/api/auth/register/trainee", async (route) => {
    requestOrder.push("register");
    registrationPayload = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: "trainee-1", email: "trainee@fire3d.test", fullName: "Trainee", role: "Trainee", organizationId: null } });
  });
  await page.route("**/api/auth/login", (route) => {
    requestOrder.push("login");
    return route.fulfill({ json: { accessToken: "access", refreshToken: "refresh", user: { id: "trainee-1", email: "trainee@fire3d.test", fullName: "Trainee", role: 2, organizationId: null } } });
  });

  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();
  await page.getByLabel("Họ và tên").fill("Trainee Test");
  await page.getByLabel("Tên người dùng").fill("trainee_test");
  await page.getByLabel("Email", { exact: true }).fill("trainee@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("123456");
  await page.getByLabel("Xác nhận mật khẩu", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();

  await expect.poll(() => otpRequestPayload).toEqual({ email: "trainee@fire3d.test" });
  await page.getByLabel("Mã OTP").fill("123456");
  await page.getByRole("button", { name: "Xác thực và tạo tài khoản" }).click();
  await expect.poll(() => otpVerificationPayload).toEqual({ email: "trainee@fire3d.test", otp: "123456" });

  await expect.poll(() => registrationPayload).toEqual({
    email: "trainee@fire3d.test",
    password: "123456",
    confirmPassword: "123456",
    fullName: "Trainee Test",
    username: "trainee_test",
    registrationToken: "registration-proof",
  });
  await expect.poll(() => requestOrder).toEqual(["verify-otp", "register", "login"]);
});

test("registration can resend an OTP and clears the previous code", async ({ page }) => {
  let resendPayload: unknown;

  await page.route("**/api/auth/registration/request-otp", (route) => route.fulfill({ status: 202 }));
  await page.route("**/api/auth/resend-verification", async (route) => {
    resendPayload = route.request().postDataJSON();
    await route.fulfill({ status: 202 });
  });

  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();
  await page.getByLabel("Họ và tên").fill("Trainee Test");
  await page.getByLabel("Tên người dùng").fill("trainee_test");
  await page.getByLabel("Email", { exact: true }).fill("trainee@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByLabel("Xác nhận mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();
  await page.getByLabel("Mã OTP").fill("123456");

  await page.getByRole("button", { name: "Gửi lại mã OTP" }).click();

  await expect.poll(() => resendPayload).toEqual({ email: "trainee@fire3d.test" });
  await expect(page.getByLabel("Mã OTP")).toHaveValue("");
  await expect(page.getByRole("status")).toContainText("Đã yêu cầu mã OTP mới");
});

test("registration presents an existing-email response and returns to login", async ({ page }) => {
  await page.route("**/api/auth/registration/request-otp", (route) => route.fulfill({
    status: 409,
    contentType: "application/problem+json",
    body: JSON.stringify({ title: "Email already exists.", code: "EMAIL_EXISTS", errors: { email: ["Email already exists."] } }),
  }));

  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();
  await page.getByLabel("Tên người dùng").fill("existing-user");
  await page.getByLabel("Email", { exact: true }).fill("existing@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("123456");
  await page.getByLabel("Xác nhận mật khẩu", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();

  await expect(page.getByRole("alert", { name: "Lỗi xác thực" })).toContainText("Email này đã được đăng ký.");
  await expect(page.getByRole("tab", { name: "Đăng nhập" })).toBeVisible();
  await page.getByRole("tab", { name: "Đăng nhập" }).click();
  await expect(page.getByRole("heading", { name: "Đăng nhập FET3D" })).toBeVisible();
});

test("registration fields reflect the backend password and username limits", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();

  await expect(page.getByLabel("Mật khẩu", { exact: true })).toHaveAttribute("minlength", "6");
  await expect(page.getByLabel("Tên người dùng")).toHaveAttribute("maxlength", "30");
  await expect(page.getByLabel("Tên người dùng")).toHaveAttribute("pattern", "[a-z0-9._\\-]{3,30}");
});

test("registration validates username and organization phone values in the browser", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();

  const username = page.getByLabel("Tên người dùng");
  for (const value of ["valid-user", "valid_user", "valid.user"]) {
    await username.fill(value);
    expect(await username.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
  }
  for (const value of ["bad!", "UPPERCASE", "ab"]) {
    await username.fill(value);
    expect(await username.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false);
  }

  await page.getByRole("radio", { name: /Tổ chức/ }).check();
  const phone = page.getByLabel("Điện thoại tổ chức");
  for (const value of ["+84123456789", "84123456789", "123456"]) {
    await phone.fill(value);
    expect(await phone.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(true);
  }
  for (const value of ["12345", "+84abc123", "84 123456"]) {
    await phone.fill(value);
    expect(await phone.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false);
  }
});

test("registration keeps the successful-create outcome when the follow-up login fails", async ({ page }) => {
  await page.route("**/api/auth/registration/request-otp", (route) => route.fulfill({ status: 202 }));
  await page.route("**/api/auth/registration/verify-otp", (route) => route.fulfill({ json: { registrationToken: "registration-proof", expiresAt: "2026-10-01T12:00:00Z" } }));
  await page.route("**/api/auth/register/trainee", (route) => route.fulfill({ status: 201, json: { id: "trainee-1", email: "trainee@fire3d.test", fullName: null, role: "Trainee", organizationId: null } }));
  await page.route("**/api/auth/login", (route) => route.fulfill({ status: 401, contentType: "application/problem+json", body: JSON.stringify({ title: "Invalid credentials." }) }));

  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();
  await page.getByLabel("Tên người dùng").fill("trainee_test");
  await page.getByLabel("Email", { exact: true }).fill("trainee@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("123456");
  await page.getByLabel("Xác nhận mật khẩu", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();
  await page.getByLabel("Mã OTP").fill("123456");
  await page.getByRole("button", { name: "Xác thực và tạo tài khoản" }).click();

  await expect(page.getByRole("tab", { name: "Đăng nhập" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("alert", { name: "Lỗi xác thực" })).toContainText("Tài khoản đã được tạo.");
  await expect(page.getByLabel("Email")).toHaveValue("trainee@fire3d.test");
});

test("organization registration includes the verified OTP proof", async ({ page }) => {
  let registrationPayload: unknown;

  await page.route("**/api/auth/registration/request-otp", (route) => route.fulfill({ status: 202 }));
  await page.route("**/api/auth/registration/verify-otp", (route) => route.fulfill({
    json: { registrationToken: "organization-proof", expiresAt: "2026-10-01T12:00:00Z" },
  }));
  await page.route("**/api/auth/register/organization", async (route) => {
    registrationPayload = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: "organization-owner-1", email: "owner@fire3d.test", fullName: "Organization Owner", role: "OrganizationUser", organizationId: "org-1" } });
  });
  await page.route("**/api/auth/login", (route) => route.fulfill({ json: {
    accessToken: "access", refreshToken: "refresh",
    user: { id: "organization-owner-1", email: "owner@fire3d.test", fullName: "Organization Owner", role: 1, organizationId: "org-1" },
  } }));

  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();
  await page.getByRole("radio", { name: /Tổ chức/ }).check();
  await page.getByLabel("Họ và tên").fill("Organization Owner");
  await page.getByLabel("Tên tổ chức").fill("Fire3D Lab");
  await page.getByLabel("Địa chỉ tổ chức").fill("1 Fire Street");
  await page.getByLabel("Điện thoại tổ chức").fill("+84123456789");
  await page.getByLabel("Email", { exact: true }).fill("owner@fire3d.test");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByLabel("Xác nhận mật khẩu", { exact: true }).fill("safe-password-123");
  await page.getByRole("button", { name: "Gửi mã OTP" }).click();
  await page.getByLabel("Mã OTP").fill("123456");
  await page.getByRole("button", { name: "Xác thực và tạo tài khoản" }).click();

  await expect.poll(() => registrationPayload).toEqual({
    email: "owner@fire3d.test",
    password: "safe-password-123",
    confirmPassword: "safe-password-123",
    fullName: "Organization Owner",
    organizationName: "Fire3D Lab",
    organizationAddress: "1 Fire Street",
    organizationPhoneNumber: "+84123456789",
    registrationToken: "organization-proof",
  });
});

test("registration presents account types as descriptive selection cards", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Tạo tài khoản" }).click();

  await expect(page.getByText("Học kiến thức và tham gia tập huấn.")).toBeVisible();
  await expect(page.getByText("Quản lý BIM, IFC và kịch bản diễn tập.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /Học viên/ })).toBeChecked();

  await page.getByRole("radio", { name: /Tổ chức/ }).check();
  await expect(page.getByRole("radio", { name: /Tổ chức/ })).toBeChecked();
});

test("accounts administration is protected before rendering account data", async ({ page }) => {
  await page.goto("/admin/accounts");

  await expect(page.getByRole("heading", { name: "Quản trị hệ thống" })).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Đăng nhập" })).toHaveAttribute("href", "/login?next=%2Fadmin%2Faccounts");
  await expect(page.getByText("Không có tài khoản phù hợp.")).toHaveCount(0);
});

test("platform admin loads and manages accounts through Fire3D endpoints", async ({ page }) => {
  const token = "fire3d-access-token";
  const admin = { id: "admin-1", email: "admin@fire3d.test", fullName: "Platform Admin", role: 0, organizationId: null };
  const account = { id: "account-1", email: "trainee@fire3d.test", fullName: "Trainee", role: 2, organizationId: null, isActive: true, lastLoginAt: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  const organization = { id: "org-1", name: "Fire3D Lab", slug: "fire3d-lab", isActive: true, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  let createPayload: unknown;

  await page.addInitScript((stored) => sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify(stored)), { accessToken: token, refreshToken: "refresh-token" });
  await page.route("**/api/auth/me", async (route) => {
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
    await route.fulfill({ json: admin });
  });
  await page.route("**/api/organizations?*", (route) => route.fulfill({ json: { items: [organization], totalCount: 1, page: 1, pageSize: 100 } }));
  await page.route("**/api/accounts?*", (route) => route.fulfill({ json: { items: [account], totalCount: 1, page: 1, pageSize: 50 } }));
  await page.route("**/api/accounts/account-1", (route) => route.fulfill({ json: account }));
  await page.route("**/api/accounts", async (route) => {
    createPayload = route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe(`Bearer ${token}`);
    await route.fulfill({ status: 201, json: { id: "created-1" } });
  });

  await page.goto("/admin/accounts");
  await expect(page.getByRole("heading", { name: "Tài khoản", exact: true })).toBeVisible();
  await page.getByTestId("accounts-table").getByRole("row", { name: /trainee@fire3d.test/ }).click();
  await expect(page.getByTestId("account-drawer").getByText(/Đăng nhập gần nhất/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Tạo tài khoản", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Tạo tài khoản" });
  await form.getByLabel("Email").fill("member@fire3d.test");
  await form.getByLabel("Mật khẩu").fill("long-enough-password");
  await form.getByLabel("Họ và tên").fill("New Member");
  // The server refuses a Học viên account without a user name.
  await form.getByLabel("Tên người dùng").fill("new.member");
  await form.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText("Đã tạo tài khoản", { exact: true })).toBeVisible();
  expect(createPayload).toMatchObject({ email: "member@fire3d.test", password: "long-enough-password", fullName: "New Member", role: "Trainee", organizationId: null, username: "new.member" });
});

test("an unreachable API while restoring keeps the session and offers a retry instead of an endless spinner (FE#100)", async ({ page }) => {
  const user = { id: "org-user", email: "owner@fire3d.test", fullName: "Chủ tổ chức", role: 1, organizationId: "org-1" };
  await page.addInitScript((tokens) => {
    if (!sessionStorage.getItem("fire3d-auth-tokens")) sessionStorage.setItem("fire3d-auth-tokens", JSON.stringify(tokens));
  }, { accessToken: "test-access-token", refreshToken: "test-refresh-token" });
  let apiDown = true;
  let refreshCalls = 0;
  await page.route("**/api/auth/me", (route) => apiDown
    ? route.fulfill({ status: 503, json: { title: "Service Unavailable" } })
    : route.fulfill({ json: user }));
  await page.route("**/api/auth/refresh", (route) => { refreshCalls++; return route.fulfill({ status: 503 }); });

  await page.goto("/workspace/buildings");
  await expect(page.getByText(/Chưa kết nối được máy chủ FET3D/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Đăng nhập", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem("fire3d-auth-tokens"))).toContain("test-refresh-token");
  expect(refreshCalls).toBe(0);

  apiDown = false;
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByRole("link", { name: /Chủ tổ chức/ })).toBeVisible();
});
