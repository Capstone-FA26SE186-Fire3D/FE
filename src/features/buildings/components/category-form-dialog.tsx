"use client";

import { useRef, useState, type FormEvent } from "react";

import { useIdempotencyKey } from "@/api/idempotency";
import { ApiError } from "@/api/types/common";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Modal } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { SupportCode } from "@/components/ui/support-code";

import { buildingsApi } from "../api";
import { CALCULATION_LABEL, CATEGORY_FIELD_PATHS, CATEGORY_LIMITS, categoryFormOf, categoryRulesOf, validateCategoryForm, type CategoryForm, type CategoryFormErrors } from "../category-form-model";
import { describeApiError } from "../format";
import type { BuildingCategory, CategoryCalculation } from "../types";

const FORM_ID = "category-form";

type Failure = { message: string; code?: string; retry?: boolean };

function describeFailure(error: unknown): Failure {
  if (!(error instanceof ApiError)) return { message: "Chưa nhận được phản hồi từ máy chủ. Bấm Thử lại; nội dung không bị gửi hai lần.", retry: true };
  const code = error.code;
  if (code === "CATEGORY_VERSION_PENDING") return { code, message: "Loại này đang có một phiên bản chờ duyệt. Đợi kết quả rồi gửi phiên bản mới." };
  if (error.status === 412 || error.status === 428) return { code, message: "Loại này vừa được thay đổi. Đóng cửa sổ, tải lại danh mục rồi gửi lại." };
  if (error.status === 422 || error.status === 400) return { code, message: "Có ô chưa hợp lệ. Sửa các ô báo lỗi rồi gửi lại." };
  return { code, message: describeApiError(error, "Hãy thử lại sau."), retry: error.isRateLimited || error.status >= 500 };
}

/**
 * Create a building category (no `item`) or send new rules for an existing one. There is no draft on the server: sending
 * creates a version that waits for a Chuyên viên PCCC. Mount it only while open, so each opening starts from fresh values.
 */
export function CategoryFormDialog({ item, accessToken, onClose, onSent }: { item?: BuildingCategory; accessToken: string; onClose: () => void; onSent: (label: string) => void }) {
  // A rejected version is the closest starting point: the admin fixes it instead of typing everything again.
  const [initial] = useState(() => categoryFormOf(item?.label, item ? (item.latest ?? item.approved)?.rules : null));
  const [form, setForm] = useState<CategoryForm>(initial);
  const [errors, setErrors] = useState<CategoryFormErrors>({});
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const { keyFor, done } = useIdempotencyKey();

  const dirty = (Object.keys(form) as Array<keyof CategoryForm>).some((key) => form[key] !== initial[key]);
  const patch = (key: keyof CategoryForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  };
  const showErrors = (found: CategoryFormErrors) => {
    setErrors(found);
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus());
  };
  const requestClose = () => {
    if (busy) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current) return;
    const found = validateCategoryForm(form);
    if (Object.keys(found).length) { showErrors(found); return; }
    submitting.current = true;
    setErrors({});
    setBusy(true);
    setFailure(null);
    const rules = categoryRulesOf(form);
    const label = form.label.trim();
    try {
      if (item) await buildingsApi.createCategoryVersion(accessToken, item.code, rules, item.etag, keyFor({ code: item.code, etag: item.etag, rules }));
      else await buildingsApi.createCategory(accessToken, { label, ...rules }, keyFor({ label, rules }));
      done();
      onSent(label);
    } catch (cause) {
      if (cause instanceof ApiError) {
        const fields: CategoryFormErrors = {};
        for (const [path, key] of Object.entries(CATEGORY_FIELD_PATHS)) {
          const message = cause.fieldMessage(path);
          if (message) fields[key] = message;
        }
        if (cause.code === "CATEGORY_NAME_TAKEN") fields.label = "Đã có loại công trình dùng tên này.";
        if (Object.keys(fields).length) showErrors(fields);
        setFailure(cause.code === "CATEGORY_NAME_TAKEN" ? null : describeFailure(cause));
      } else setFailure(describeFailure(cause));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const input = (key: Exclude<keyof CategoryForm, "calculation" | "scopeNote">, label: string, options: { hint?: string; placeholder?: string; type?: string; inputMode?: "numeric" | "decimal" | "url"; maxLength?: number; className?: string } = {}) => {
    const { hint, className, ...props } = options;
    return <Field label={label} required hint={hint} error={errors[key]} className={className}>
      {(field) => <Input {...field} {...props} required disabled={busy} value={form[key]} onChange={(event) => patch(key, event.target.value)} />}
    </Field>;
  };
  const byFloors = form.calculation === "FloorsOrArea";
  const group = (name: "Nhóm 1" | "Nhóm 2", floors: "group1Floors" | "group2Floors", area: "group1Area" | "group2Area") => <fieldset className="ops-fieldset">
    <legend>{byFloors ? `${name}, đạt một trong hai` : name}</legend>
    <div className="ops-form-grid">
      {byFloors && input(floors, "Từ số tầng", { inputMode: "numeric" })}
      {input(area, byFloors ? "Hoặc từ tổng diện tích sàn (m²)" : "Từ tổng diện tích sàn (m²)", { inputMode: "decimal" })}
    </div>
  </fieldset>;

  return <>
    <Modal open size="lg" onOpenChange={(next) => { if (!next) requestClose(); }} data-testid="category-form-dialog"
      title={item ? `Gửi phiên bản mới: ${item.label}` : "Thêm loại công trình"}
      description="Nhập theo văn bản gốc. Chuyên viên PCCC đối chiếu và duyệt trước khi dùng."
      footer={<>
        <Button type="button" variant="ghost" disabled={busy} onClick={requestClose}>Hủy</Button>
        <Button type="submit" form={FORM_ID} disabled={busy}>{busy ? "Đang gửi…" : failure?.retry ? "Thử lại" : "Gửi Chuyên viên duyệt"}</Button>
      </>}>
      <form id={FORM_ID} ref={formRef} className="ops-stack" noValidate onSubmit={(event) => void submit(event)}>
        <div className="ops-form-grid">
          {!item && input("label", "Tên loại công trình", { maxLength: CATEGORY_LIMITS.label })}
          <Field label="Kiểu tính nhóm nguy cơ" required error={errors.calculation}>
            {(field) => <Select {...field} disabled={busy} value={form.calculation} onChange={(event) => patch("calculation", event.target.value)}>
              {(Object.keys(CALCULATION_LABEL) as CategoryCalculation[]).map((value) => <option key={value} value={value}>{CALCULATION_LABEL[value]}</option>)}
            </Select>}
          </Field>
        </div>
        {group("Nhóm 1", "group1Floors", "group1Area")}
        {group("Nhóm 2", "group2Floors", "group2Area")}
        <fieldset className="ops-fieldset">
          <legend>Căn cứ pháp lý</legend>
          <div className="ops-form-grid">
            {input("document", "Văn bản", { placeholder: "Nghị định 105/2025/NĐ-CP", maxLength: CATEGORY_LIMITS.document })}
            {input("section", "Phụ lục, mục", { placeholder: "Phụ lục II, mục 1", maxLength: CATEGORY_LIMITS.section })}
            {input("effectiveDate", "Ngày hiệu lực", { type: "date" })}
            {input("sourceUrl", "Đường dẫn văn bản gốc", { inputMode: "url", placeholder: "https://", maxLength: CATEGORY_LIMITS.sourceUrl })}
          </div>
        </fieldset>
        <Field label="Câu ghi phạm vi cho tổ chức" required hint="Hiện dưới ô chọn loại khi tổ chức khai công trình. Ghi rõ phần chưa hỗ trợ." error={errors.scopeNote}>
          {(field) => <Textarea {...field} rows={3} required disabled={busy} maxLength={CATEGORY_LIMITS.scopeNote} value={form.scopeNote} onChange={(event) => patch("scopeNote", event.target.value)} />}
        </Field>
        <Alert tone="info" title={item ? "Quy định đang dùng chưa thay đổi" : "Chưa dùng được ngay"}>{item
          ? "Bản mới chỉ thay bản đang dùng sau khi Chuyên viên PCCC duyệt và văn bản có hiệu lực."
          : "Bạn có thể soạn kịch bản trong Thư viện mẫu ngay khi gửi loại đi thẩm định. Trang danh mục sẽ cho biết khi nào có thể bật loại này."}</Alert>
        {failure && <Alert tone={failure.retry ? "warning" : "danger"} title="Chưa gửi được">{failure.message}<SupportCode code={failure.code} /></Alert>}
      </form>
    </Modal>
    <ConfirmDialog open={confirmClose} onOpenChange={setConfirmClose} title="Bỏ nội dung đã nhập?" description="Nội dung chưa gửi sẽ mất." confirmLabel="Bỏ nội dung" cancelLabel="Nhập tiếp" onConfirm={onClose} />
  </>;
}
