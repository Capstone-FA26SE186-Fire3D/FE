import { expect, test, type Page } from "@playwright/test";
import { admin, callsTo, etagOf, grant, ids, iso, mockBilling, newMock, owner, packageFixture, queue, quotationFixture, seedCheckout, serviceView, signIn } from "./billing-mock";

// Route-mock evidence only (not the real BE).

// DataTable rows: `<tr>` on desktop, cards under 640px.
const quotaPolicyRows = (page: Page) => page.getByTestId("admin-quota-policies-table").locator("tbody tr, li.ops-dt-card");

for (const zoom of [1.25, 1.5]) {
  test(`service edit long labels at ${zoom * 100}% CSS zoom align paired controls`, async ({ page }) => {
    const mock = newMock();
    mock.packages[0].name = "Gói dịch vụ huấn luyện cho công trình với tên dài để kiểm tra bố cục quản trị";
    await page.setViewportSize({ width: 1280, height: 1000 });
    await signIn(page, admin); await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await page.getByRole("row", { name: /BLD-12/ }).first().click();
    const dialog = page.getByRole("dialog", { name: "Sửa gói dịch vụ" });
    await page.evaluate(value => { document.documentElement.style.zoom = String(value); }, zoom);
    await expect(dialog.getByLabel("Tên gói")).toHaveValue(mock.packages[0].name);
    await expect(dialog.getByLabel("Số học viên tối đa", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Lưu gói" })).toBeVisible();
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await dialog.screenshot({ path: `.codex/local/review3-service-edit-${zoom * 100}.png`, animations: "disabled" });
    for (const [leftLabel, rightLabel] of [["Mã gói", "Tên gói"], ["Đơn giá/tháng (VND)", "Thời hạn (tháng)"], ["Số học viên tối đa", "Hạn mức AI kèm gói"]]) {
      const left = await dialog.getByLabel(leftLabel, { exact: true }).boundingBox();
      const right = await dialog.getByLabel(rightLabel, { exact: true }).boundingBox();
      expect(left).not.toBeNull(); expect(right).not.toBeNull();
      expect(Math.abs(left!.y - right!.y), `${leftLabel} top ${left!.y}, ${rightLabel} top ${right!.y}`).toBeLessThanOrEqual(1);
    }
  });
}

test.describe("admin commerce (mock)", () => {
  test("only PlatformAdmin opens it and tabs live in the URL", async ({ page }) => {
    const mock = newMock();
    await signIn(page, owner);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await expect(page.getByRole("heading", { name: "Không có quyền truy cập" }).first()).toBeVisible();
    expect(mock.calls.filter((call) => call.path.includes("/billing/") || call.path.includes("/admin/"))).toHaveLength(0);
  });

  test("packages: shows learner capacity, quota/policy and the server's isPurchasable verdict; legacy packages are marked not sellable", async ({ page }) => {
    const mock = newMock();
    mock.packages.push(packageFixture({ id: ids.pkgLegacy, code: "OLD-1", name: "Gói cũ 1 tháng", durationMonths: 1, commercialVersion: 1, learnerLimit: null, aiQuotaUnits: null, aiPolicyVersionId: null, isPurchasable: false }));
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await expect(page.getByRole("row", { name: /BLD-12 .*500\.000/ }).first()).toContainText("60");
    await expect(page.getByRole("row", { name: /BLD-12 .*500\.000/ }).first()).toContainText("1.000");
    await expect(page.getByRole("row", { name: /BLD-12 .*500\.000/ }).first()).toContainText("token");
    await expect(page.getByRole("row", { name: /BLD-12 .*500\.000/ }).first()).toContainText("Đủ điều kiện bán");
    const legacy = page.getByRole("row", { name: /OLD-1/ });
    await expect(legacy).toContainText("gói cũ");
    await expect(legacy).toContainText("Không bán được");
  });

  test("token allowance suggestions need explicit selection and never save a package", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await page.getByRole("button", { name: "Tạo gói", exact: true }).first().click();
    const quota = page.getByLabel("Hạn mức AI kèm gói");
    await page.getByLabel(/Thời hạn \(tháng\)/).click();
    await page.getByRole("option", { name: "6 tháng", exact: true }).click();
    await expect(page.getByTestId("token-included")).toContainText("100.000 token");
    await page.getByLabel("Phiên bản chính sách hạn mức").click();
    await page.getByRole("option", { name: /token/ }).first().click();
    await expect(quota).toHaveValue("0");
    await page.getByRole("button", { name: "Điền hạn mức gợi ý" }).click();
    await expect(quota).toHaveValue("100000");
    await page.getByLabel(/Thời hạn \(tháng\)/).click();
    await page.getByRole("option", { name: "12 tháng" }).click();
    await expect(page.getByTestId("token-included")).toContainText("250.000 token");
    await expect(quota).toHaveValue("100000");
    await page.getByRole("button", { name: "Điền hạn mức gợi ý" }).click();
    await expect(quota).toHaveValue("250000");
    await expect(page.getByLabel(/Đơn giá/)).toHaveValue("");
    expect(callsTo(mock, "POST", "/api/admin/service-packages")).toHaveLength(0);
  });

  test("package form: 6/12 only, learner limit and quota policy are required, whole-VND price; saved body carries the v7 fields", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await page.getByRole("button", { name: "Tạo gói", exact: true }).first().click();
    await page.getByLabel("Mã gói").fill("bld-new");
    await page.getByLabel("Tên gói").fill("Gói mới");
    await page.getByLabel(/Đơn giá/).fill("12.5");
    await page.getByRole("button", { name: "Lưu gói" }).click();
    await expect(page.getByText("Đơn giá là số nguyên VND không âm.")).toBeVisible();
    await expect(page.getByText("Gói chỉ có thời hạn 6 hoặc 12 tháng.")).toBeVisible();
    await expect(page.getByText("Nhập số học viên tối đa là số nguyên lớn hơn 0.")).toBeVisible();
    await page.getByLabel(/Đơn giá/).fill("750000");
    await page.getByLabel(/Thời hạn \(tháng\)/).click();
    await page.getByRole("option", { name: "12 tháng" }).click();
    await page.getByLabel("Số học viên tối đa", { exact: true }).fill("80");
    await expect(page.getByText(/Tối đa 80 học viên trong cả 12 tháng\./)).toBeVisible();
    await page.getByLabel("Hạn mức AI kèm gói").fill("2500");
    await page.getByRole("button", { name: "Lưu gói" }).click();
    await expect(page.getByText("Gói có hạn mức AI phải chọn phiên bản chính sách hạn mức.")).toBeVisible();
    await page.getByLabel("Phiên bản chính sách hạn mức").click();
    await page.getByRole("option", { name: /token/ }).first().click();
    await page.getByRole("button", { name: "Lưu gói" }).click();
    await expect(page.getByRole("row", { name: /Gói mới/ })).toContainText("750.000");
    expect(callsTo(mock, "POST", "/api/admin/service-packages")[0].body).toMatchObject({ code: "bld-new", unitPrice: 750000, durationMonths: 12, learnerLimit: 80, aiQuotaUnits: 2500, aiPolicyVersionId: ids.policy, isActive: true });
  });

  test("empty catalog explains how to configure (policies first); no price, capacity or quota is seeded", async ({ page }) => {
    const mock = newMock();
    mock.packages = [];
    mock.policies = [];
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    await expect(page.getByText("Chưa có gói dịch vụ", { exact: true })).toBeVisible();
    await expect(page.getByText("Chưa có chính sách hạn mức", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Chính sách hạn mức" }).click();
    await expect(page.getByText("Chưa có chính sách hạn mức", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Không có chính sách hay số lượng mặc định/)).toBeVisible();
  });

  test("quota policies: new versions use tokens and legacy units stay readable", async ({ page }) => {
    const mock = newMock();
    mock.policies[0] = { ...mock.policies[0], quotaUnit: "requests" };
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=policies");
    await expect(quotaPolicyRows(page)).toContainText("Hạn mức cũ");
    await expect(quotaPolicyRows(page)).toContainText("Token hết hạn không được cộng dồn");
    await expect(page.getByRole("button", { name: /Sửa|Xóa/ })).toHaveCount(0);
    // Immutable versions: the row is neither clickable nor has a "···" menu.
    await expect(quotaPolicyRows(page).getByRole("button")).toHaveCount(0);
    await page.getByRole("button", { name: "Tạo phiên bản", exact: true }).first().click();
    await expect(page.getByLabel("Cách tính hạn mức")).toHaveValue("Token");
    await expect(page.getByLabel("Cách tính hạn mức")).not.toBeEditable();
    await page.getByLabel("Hiệu lực từ").fill("2026-11-01T08:00");
    await page.getByLabel("Hiệu lực đến").fill("2026-10-01T08:00");
    await page.getByRole("button", { name: "Tạo phiên bản" }).last().click();
    await expect(page.getByText(/Thời điểm kết thúc phải sau thời điểm bắt đầu/)).toBeVisible();
    await page.getByLabel("Hiệu lực đến").fill("");
    await page.getByRole("button", { name: "Tạo phiên bản" }).last().click();
    await expect(quotaPolicyRows(page)).toHaveCount(2);
    const body = callsTo(mock, "POST", "/api/admin/billing/quota-policies")[0].body as { quotaUnit: string; effectiveFrom: string; effectiveUntil: string | null };
    expect(body.quotaUnit).toBe("tokens");
    expect(body.effectiveFrom).toMatch(/Z$/);
    expect(body.effectiveUntil).toBeNull();
    // Reload recovers from the server list.
    await page.reload();
    await expect(quotaPolicyRows(page)).toHaveCount(2);
    await expect(quotaPolicyRows(page).filter({ hasText: "Hạn mức cũ" })).toHaveCount(1);
    await expect(quotaPolicyRows(page).filter({ hasText: "token" })).toHaveCount(1);
  });

  test("package edit sends If-Match; a 412 keeps the typed input and offers the newer version", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=packages");
    // A row opens the edit modal (the "···" menu offers the same "Sửa gói").
    await page.getByRole("row", { name: /BLD-12/ }).first().click();
    await page.getByLabel("Tên gói").fill("Tên đã sửa");
    // Somebody else saves first: the revision moves on.
    mock.packages[0].revision = 4;
    await page.getByRole("button", { name: "Lưu gói" }).click();
    await expect(page.getByText(/vừa được thay đổi ở nơi khác/)).toBeVisible();
    await expect(page.getByLabel("Tên gói")).toHaveValue("Tên đã sửa");
    const first = callsTo(mock, "PATCH", `/api/admin/service-packages/${ids.pkg}`)[0];
    expect(first.headers["if-match"]).toBe(etagOf(ids.pkg, 3));
    await page.getByRole("button", { name: "Tải bản mới để đối chiếu" }).click();
    await expect(page.getByLabel("Tên gói")).toHaveValue("Tên đã sửa");
    await page.getByRole("button", { name: "Lưu gói" }).click();
    await expect(page.getByRole("row", { name: /Tên đã sửa/ })).toBeVisible();
    const second = callsTo(mock, "PATCH", `/api/admin/service-packages/${ids.pkg}`)[1];
    expect(second.headers["if-match"]).toBe(etagOf(ids.pkg, 4));
  });

  test("discount rule sends an ISO timestamp with a timezone and validates percent range", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=discounts");
    await page.getByRole("button", { name: "Tạo quy tắc" }).first().click();
    await page.getByLabel("Mã quy tắc").fill("tet");
    await page.getByLabel(/Giá trị/).fill("150");
    await page.getByLabel("Bắt đầu").fill("2026-11-01T08:00");
    await page.getByRole("button", { name: "Lưu quy tắc" }).click();
    await expect(page.getByText(/Phần trăm từ 0 đến 100/)).toBeVisible();
    await page.getByLabel(/Giá trị/).fill("12.5");
    await page.getByRole("button", { name: "Lưu quy tắc" }).click();
    await expect(page.getByRole("row", { name: /tet/ })).toBeVisible();
    const body = callsTo(mock, "POST", "/api/admin/discount-rules")[0].body as { validFrom: string; discountValue: number; minimumBuildings: number };
    expect(body.validFrom).toMatch(/Z$/);
    expect(body).toMatchObject({ discountValue: 12.5, minimumBuildings: 1 });
  });

  test("issue a Draft quotation: If-Match, explicit tax/terms and the fixed service start per line; BE validation text is shown", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    queue(mock, `POST /api/admin/quotations/${ids.quoteDraft}/issue`, { status: 409, json: { code: "ZERO_AMOUNT_NOT_SUPPORTED", title: "zero" } });
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
    await expect(page.getByRole("form", { name: "Phát hành báo giá" })).toBeVisible();
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText("Nhập điều khoản (1–10.000 ký tự).")).toBeVisible();
    await expect(page.getByText("Mua mới cần ngày bắt đầu dịch vụ trong tương lai.")).toBeVisible();
    await page.getByLabel("Điều khoản").fill("Điều khoản thử");
    await page.getByLabel("Bắt đầu dịch vụ").fill("2027-01-05T08:00");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText(/Tổng tiền báo giá bằng 0/)).toBeVisible();
    await page.getByLabel("Thuế (VND)").fill("60000");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByTestId("quotation-total")).toHaveText(/6\.060\.000/);
    await expect(page.getByTestId("quotation-tax")).toHaveText(/60\.000/);
    const issues = callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`);
    expect(issues).toHaveLength(2);
    expect(issues[1].headers["if-match"]).toBe(etagOf(ids.quoteDraft, 1));
    expect(issues[1].body).toMatchObject({ taxAmount: 60000, terms: "Điều khoản thử", items: [{ quotationItemId: "bbbbbbbb-0000-0000-0000-000000000002" }] });
    expect(((issues[1].body as { items: Array<{ startsAt: string }> }).items[0]).startsAt).toMatch(/Z$/);
    expect((issues[1].body as { validUntil: string }).validUntil).toMatch(/Z$/);
  });

  test("issue an Upgrade line: effective time, new learner limit and one-time fee are Admin inputs; the total is the BE's", async ({ page }) => {
    const mock = newMock();
    mock.quotations[ids.quoteDraft] = quotationFixture({
      id: ids.quoteDraft, quotationNumber: "FET-Q-0002", status: "Draft", revision: 1, taxAmount: null, terms: null, discountAmount: 0, totalAmount: 0, subtotalAmount: 0, pricingStatus: "Estimated", issuedAt: null,
      items: [{ ...quotationFixture().items[0], id: "bbbbbbbb-0000-0000-0000-000000000002", purchaseAction: "Upgrade", pricingBasis: "OneTime", learnerLimit: 200, unitPrice: 0, subtotalAmount: 0, discountAmount: 0, totalAmount: 0, upgradeEntitlementId: ids.entitlement, upgradeBaseCapacityRevision: 1, upgradePreviousLearnerLimit: 60, startsAt: null }],
    });
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
    const line = page.getByTestId("issue-line");
    await expect(line).toContainText("Nâng cấp");
    await expect(line).toContainText("giới hạn hiện tại 60 học viên");
    await page.getByLabel("Điều khoản").fill("Điều khoản nâng cấp");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText("Chọn thời điểm nâng cấp có hiệu lực.")).toBeVisible();
    await expect(page.getByText("Nhập phí nâng cấp một lần (VND, lớn hơn 0).")).toBeVisible();
    await page.getByLabel("Hiệu lực từ").fill("2027-01-05T08:00");
    await page.getByLabel("Số học viên tối đa sau nâng cấp").fill("50");
    await page.getByLabel(/Phí nâng cấp một lần/).fill("3000000");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    // The BE rejects a limit that is not higher than the current one: its message is shown, the form is kept.
    await expect(page.getByText(/Số học viên chưa hợp lệ/)).toBeVisible();
    await expect(page.getByLabel(/Phí nâng cấp một lần/)).toHaveValue("3000000");
    await page.getByLabel("Số học viên tối đa sau nâng cấp").fill("200");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByTestId("quotation-total")).toHaveText(/3\.000\.000/);
    const issues = callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`);
    expect(issues[1].body).toMatchObject({ items: [{ quotationItemId: "bbbbbbbb-0000-0000-0000-000000000002", learnerLimit: 200, oneTimePrice: 3000000 }] });
  });

  test("token prices are editable and cannot follow a switch to legacy credit", async ({ page }) => {
    const mock = newMock();
    mock.policies.push({ ...mock.policies[0], id: "legacy-credit", quotaUnit: "credit" });
    mock.quotations[ids.topUpQuote] = quotationFixture({ id: ids.topUpQuote, status: "Draft", purpose: "AIQuotaTopUp", items: [], topUp: { requestedQuotaUnits: 500 } });
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.topUpQuote}`);
    const policy = page.getByRole("combobox", { name: "Chính sách hạn mức" });
    const quantity = page.getByLabel("Số lượng hạn mức cấp");
    const amount = page.getByLabel(/Số tiền \(VND\)/);
    await policy.click();
    await page.getByRole("option", { name: /token/ }).first().click();
    await expect(quantity).toHaveValue("500");
    await expect(amount).toHaveValue("");
    const panel = page.getByTestId("token-top-ups");
    await panel.getByRole("button", { name: /500\.000 token/ }).click();
    await expect(quantity).toHaveValue("500000");
    await expect(amount).toHaveValue("119000");
    await expect(panel).toContainText("35.820");
    await amount.fill("50000");
    await expect(panel).toContainText("Có thể lỗ");
    await policy.click();
    await expect(page.getByRole("option", { name: /token/ }).first()).toBeVisible();
    await expect(page.getByRole("option", { name: /credit/ })).toHaveCount(0);
    expect(callsTo(mock, "POST", `/api/admin/quotations/${ids.topUpQuote}/issue`)).toHaveLength(0);
  });

  test("issue a top-up: policy, units, amount and interval are Admin inputs; no Building lines are sent", async ({ page }) => {
    const mock = newMock();
    mock.quotations[ids.topUpQuote] = quotationFixture({ id: ids.topUpQuote, quotationNumber: "FET-Q-0003", status: "Draft", revision: 1, taxAmount: null, terms: null, discountAmount: 0, totalAmount: 0, subtotalAmount: 0, pricingStatus: "Estimated", issuedAt: null, purpose: "AIQuotaTopUp", items: [], topUp: { id: "t-1", requestedQuotaUnits: 500, policyVersionId: null, quotaUnit: null, quotaUnits: null, amount: null, startsAt: null, endsAt: null } });
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.topUpQuote}`);
    await expect(page.getByText(/Tổ chức yêu cầu 500/)).toBeVisible();
    await expect(page.getByLabel("Số lượng hạn mức cấp")).toHaveValue("500");
    await page.getByLabel("Điều khoản").fill("Điều khoản top-up");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText("Chọn phiên bản chính sách hạn mức.")).toBeVisible();
    await page.getByRole("combobox", { name: "Chính sách hạn mức" }).click();
    await page.getByRole("option", { name: /token/ }).first().click();
    await page.getByLabel(/Số tiền \(VND\)/).fill("200000");
    await page.getByLabel(/Hiệu lực từ/).fill("2027-01-05T08:00");
    await page.getByLabel(/Hiệu lực đến/).fill("2027-07-05T08:00");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByTestId("quotation-total")).toHaveText(/200\.000/);
    const issue = callsTo(mock, "POST", `/api/admin/quotations/${ids.topUpQuote}/issue`)[0];
    expect(issue.body).toMatchObject({ topUp: { policyVersionId: ids.policy, quotaUnits: 500, amount: 200000 } });
    expect((issue.body as { items?: unknown }).items).toBeUndefined();
    await expect(page.getByTestId("topup-snapshot")).toContainText("500 token");
  });

  test("issue refuses a total below the 2.000 ₫ bank minimum and sends nothing; raising the tax to reach 2.000 ₫ issues it", async ({ page }) => {
    const mock = newMock();
    const lineId = "bbbbbbbb-0000-0000-0000-000000000002";
    mock.quotations[ids.quoteDraft] = quotationFixture({
      id: ids.quoteDraft, quotationNumber: "FET-Q-0002", status: "Draft", revision: 1, taxAmount: null, terms: null, subtotalAmount: 1200, discountAmount: 0, totalAmount: 1200, pricingStatus: "Estimated", issuedAt: null,
      items: [{ ...quotationFixture().items[0], id: lineId, unitPrice: 100, subtotalAmount: 1200, discountAmount: 0, totalAmount: 1200, startsAt: null, endsAt: null }],
    });
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
    await page.getByLabel("Điều khoản").fill("Điều khoản thử");
    await page.getByLabel("Bắt đầu dịch vụ").fill("2027-01-05T08:00");
    await expect(page.getByTestId("issue-expected-total")).toContainText(/Tổng thanh toán dự kiến: 1\.200/);
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText(/Tổng thanh toán tối thiểu là 2\.000 ₫ \(mức chuyển khoản nhỏ nhất\); báo giá này đang là 1\.200/)).toBeVisible();
    expect(callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`)).toHaveLength(0);
    await page.getByLabel("Thuế (VND)").fill("800");
    await expect(page.getByTestId("issue-expected-total")).toContainText(/Tổng thanh toán dự kiến: 2\.000/);
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByTestId("quotation-total")).toHaveText(/2\.000/);
    const issues = callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`);
    expect(issues).toHaveLength(1);
    expect(issues[0].body).toMatchObject({ taxAmount: 800 });
  });

  test("issue refuses an acceptance deadline less than 5 minutes before the earliest service start", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
    await page.getByLabel("Điều khoản").fill("Điều khoản thử");
    await page.getByLabel("Bắt đầu dịch vụ").fill("2027-01-05T08:00");
    await page.getByLabel("Hạn chấp nhận").fill("2027-01-05T07:56");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText(/Hạn chấp nhận phải sớm hơn ngày bắt đầu sớm nhất ít nhất 5 phút \(muộn nhất .+\), để khoản thanh toán đến trễ vài giây vẫn kích hoạt được\./)).toBeVisible();
    expect(callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`)).toHaveLength(0);
    // Exactly 5 minutes earlier is accepted.
    await page.getByLabel("Hạn chấp nhận").fill("2027-01-05T07:55");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByTestId("quotation-total")).toBeVisible();
    expect(callsTo(mock, "POST", `/api/admin/quotations/${ids.quoteDraft}/issue`)).toHaveLength(1);
  });

  test("issue rejected by the BE with QUOTATION_TOTAL_BELOW_PAYOS_MINIMUM shows the Vietnamese reason", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    queue(mock, `POST /api/admin/quotations/${ids.quoteDraft}/issue`, { status: 409, json: { code: "QUOTATION_TOTAL_BELOW_PAYOS_MINIMUM", title: "The total to pay must be at least 2,000 VND, the smallest PayOS transfer." } });
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
    await page.getByLabel("Điều khoản").fill("Điều khoản thử");
    await page.getByLabel("Bắt đầu dịch vụ").fill("2027-01-05T08:00");
    await page.getByRole("button", { name: "Phát hành báo giá" }).click();
    await expect(page.getByText("Tổng thanh toán dưới 2.000 ₫, mức chuyển khoản nhỏ nhất. Tăng thuế hoặc chọn gói khác.")).toBeVisible();
    await expect(page.getByText(/smallest PayOS transfer/)).toHaveCount(0);
  });

  test("a paid quotation offers no cancel button, only the paid badge", async ({ page }) => {
    const mock = newMock();
    mock.quotations[ids.quote] = quotationFixture({ status: "Accepted", acceptedAt: iso(-0.1), revision: 5 });
    seedCheckout(mock, { checkoutStatus: "Completed" }, { paymentStatus: "Paid", provisioningStatus: "Succeeded" });
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quote}`);
    await expect(page.getByText("Đã có tiền: không hủy được báo giá này")).toBeVisible();
    await expect(page.getByRole("button", { name: "Hủy báo giá" })).toHaveCount(0);
  });

  test("admin can cancel an unpaid quotation with a reason; a paid one is refused", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quote}`);
    await page.getByRole("button", { name: "Hủy báo giá" }).first().click();
    await page.getByLabel("Lý do hủy").fill("Khách đổi ý");
    mock.paidQuotations.add(ids.quote);
    await page.getByRole("button", { name: "Hủy báo giá" }).last().click();
    await expect(page.getByText(/đã được thanh toán/i).first()).toBeVisible();
    mock.paidQuotations.delete(ids.quote);
    await page.getByRole("button", { name: "Hủy báo giá" }).last().click();
    await expect(page.getByText("Đã hủy", { exact: true }).first()).toBeVisible();
    const cancels = callsTo(mock, "POST", `/api/admin/quotations/${ids.quote}/cancel`);
    expect(cancels).toHaveLength(2);
    expect(cancels[0].headers["idempotency-key"]).toBeTruthy();
    expect(cancels[0].headers["if-match"]).toBe(etagOf(ids.quote, 4));
  });

  test("a failing list shows an in-place error with retry", async ({ page }) => {
    const mock = newMock();
    await signIn(page, admin);
    await mockBilling(page, mock);
    queue(mock, "GET /api/billing/service-packages", { status: 500, json: { title: "boom" } });
    await page.goto("/admin/commerce?tab=packages");
    await expect(page.getByText("Không tải được gói")).toBeVisible();
    await page.getByRole("button", { name: "Thử lại" }).click();
    await expect(page.getByRole("row", { name: /Gói Building 12 tháng/ }).first()).toBeVisible();
  });

  test("AI quota by organization: read-only balance, grants and usage for the chosen tenant", async ({ page }) => {
    const mock = newMock();
    mock.quota.units = [{ quotaUnit: "tokens", granted: 1000, reserved: 50, consumed: 300, expired: 0, available: 650, scheduled: 0 }];
    mock.quota.grants = [grant()];
    await signIn(page, admin);
    await mockBilling(page, mock);
    await page.goto("/admin/commerce?tab=quota");
    await expect(page.getByText("Chọn một tổ chức")).toBeVisible();
    await page.getByRole("combobox", { name: "Tổ chức" }).click();
    await page.getByRole("option", { name: "FET3D Lab" }).click();
    await expect(page.getByTestId("quota-available")).toHaveText("650");
    await expect(page.getByTestId("quota-grant")).toContainText("Gói công trình");
    expect(callsTo(mock, "GET", "/api/admin/organizations/org-1/ai-quota")).toHaveLength(1);
    expect(callsTo(mock, "GET", "/api/admin/organizations/org-1/ai-quota/grants")).toHaveLength(1);
    expect(callsTo(mock, "GET", "/api/admin/organizations/org-1/ai-usage")).toHaveLength(1);
    await expect(page.getByRole("button", { name: "Nạp thêm hạn mức AI" })).toHaveCount(0);
  });
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 375]) {
    test(`layout ${width}px ${theme}: no horizontal overflow on org billing and admin commerce`, async ({ page }, testInfo) => {
      const mock = newMock();
      mock.quotations[ids.quote] = quotationFixture({ status: "Accepted", acceptedAt: new Date().toISOString(), revision: 5 });
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 });
      await signIn(page, owner);
      await mockBilling(page, mock);
      await page.goto(`/workspace/billing?quotation=${ids.quote}&payment=${ids.payment}`);
      await expect(page.getByTestId("payment-status")).toBeVisible();
      await expect(page.getByTestId("provisioning-line")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`org-quote-${theme}-${width}.png`), fullPage: false });
      await page.keyboard.press("Escape");
      await page.screenshot({ path: testInfo.outputPath(`org-list-${theme}-${width}.png`), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });

    test(`admin commerce ${width}px ${theme}`, async ({ page }, testInfo) => {
      const mock = newMock();
      mock.service["b-1"] = { current: serviceView(), upcoming: [] };
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 700 });
      await signIn(page, admin);
      await mockBilling(page, mock);
      await page.goto("/admin/commerce?tab=packages");
      // DataTable v2: rows on desktop, cards under 640px.
      await expect(page.getByTestId("admin-packages-table").getByText(/Gói Building 12 tháng/).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`admin-packages-${theme}-${width}.png`), fullPage: true });
      await page.goto("/admin/commerce?tab=policies");
      await expect(quotaPolicyRows(page).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.goto(`/admin/commerce?tab=quotes&quotation=${ids.quoteDraft}`);
      await expect(page.getByRole("form", { name: "Phát hành báo giá" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`admin-issue-${theme}-${width}.png`) });
    });
  }
}
