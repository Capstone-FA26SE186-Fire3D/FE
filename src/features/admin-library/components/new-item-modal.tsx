"use client";

import { useState } from "react";

import { Moon, Sun } from "lucide-react";
import { useAsyncData } from "@/api/use-async-data";
import { Combobox } from "@/components/ui/combobox";
import { buildingsApi } from "@/features/buildings/api";
import { emptyForm } from "@/features/library/payload";
import { WORKING_HOURS, WORKING_HOURS_LABEL, type WorkingHours } from "@/features/scenario-editor/v1/contract";
import { newTemplateCode } from "../template-catalog";
import { ItemDetail } from "./item-detail";
import "./template-groups.css";
import { commandDone, commandKey } from "@/api/command-keys";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { libraryAdminApi } from "@/features/library/api";
import { describeLibraryError, translateIssue, type LibraryErrorView } from "@/features/library/errors";
import { LIBRARY_LIMITS, SCENARIO_LIBRARY_KINDS, isScenarioKind, kindHint, kindLabel, type LibraryItem, type LibraryKind } from "@/features/library/types";

/** Creates an empty item (kind + code). Versions and their content come next. The Idempotency-Key is the same while the same kind+code is retried. */
export type TemplateTarget = { code: string; hours?: WorkingHours };
export function NewItemModal({ accessToken, initialKind, onClose, onCreated, template, onChanged }: {
  template?: TemplateTarget; accessToken: string; initialKind: LibraryKind | "";
  onClose: () => void; onCreated: (item: LibraryItem) => void; onChanged: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<LibraryKind | "">(initialKind);
  const [code, setCode] = useState("");
  const isTemplate = kind === "ScenarioTemplate";
  const [categoryCode, setCategoryCode] = useState(template?.code ?? "");
  const [hours, setHours] = useState<WorkingHours | undefined>(template?.hours);
  const [itemId, setItemId] = useState("");
  const [version, setVersion] = useState("new");
  const [autoCode, setAutoCode] = useState(() => newTemplateCode(template?.code ?? ""));
  const catalog = useAsyncData("template-types", signal => buildingsApi.categories(accessToken, true, signal),
    isTemplate && !itemId, { scope: accessToken });
  const category = catalog.data?.items.find(entry => entry.code === categoryCode);
  const automatic = catalog.data?.supportsTemplateCategories === true;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LibraryErrorView | null>(null);
  const [touched, setTouched] = useState(false);

  // The backend upper-cases the code before checking it, so the form shows exactly what will be stored.
  const stored = isTemplate ? autoCode : code.trim().toUpperCase();
  const codeError = !stored ? "Nhập mã mục." : !LIBRARY_LIMITS.codePattern.test(stored) ? "Mã gồm chữ không dấu, số, _ và -, bắt đầu bằng chữ hoặc số, tối đa 80 ký tự." : undefined;
  const kindError = kind ? undefined : "Chọn loại mục.";
  const taken = error?.code === "LIBRARY_CODE_EXISTS";

  const submit = async () => {
    setTouched(true);
    if (busy || codeError || !kind || (isTemplate && (!category || !hours))) return;
    setBusy(true);
    setError(null);
    const input = { kind, code: stored, ...(isTemplate && automatic ? { buildingCategoryCode: categoryCode } : {}) };
    const intent = { op: "library-create-item", ...input };
    try {
      const created = await libraryAdminApi.createItem(accessToken, input, commandKey(intent));
      commandDone(intent);
      if (isTemplate) {
        setItemId(created.data.id);
        onChanged();
        return;
      }
      toast.notify({ tone: "success", title: "Đã tạo mục thư viện", description: `${created.data.code} · ${kindLabel[created.data.kind]}. Tạo phiên bản đầu tiên để có nội dung.` });
      onCreated(created.data);
    } catch (cause) {
      const failure = describeLibraryError(cause);
      if (isTemplate && failure.code === "LIBRARY_CODE_EXISTS") {
        setAutoCode(newTemplateCode(categoryCode));
        setError({ ...failure, message: "Đã tạo mã mới cho mẫu. Hãy thử lại." });
      } else setError(failure);
    } finally {
      setBusy(false);
    }
  };

  if (itemId) {
    const form = emptyForm("ScenarioTemplate");
    if (hours) form.doc.workingHours = hours;
    return <ItemDetail accessToken={accessToken} itemId={itemId} versionParam={version}
      initialForm={form} onVersion={id => setVersion(id ?? "")} onClose={onClose}
      onListChanged={onChanged} onPublished={onClose} />;
  }
  return <Modal open onOpenChange={open => { if (!open && !busy) onClose(); }}
    title={isTemplate ? "Tạo kịch bản mẫu" : "Thêm mục thư viện"}
    description={isTemplate ? "Chọn loại công trình và khung giờ, sau đó soạn nội dung. Mã mẫu được tạo tự động." : "Tạo mục rồi soạn nội dung cho phiên bản đầu tiên. Mã và loại được giữ cố định."}
    footer={<><Button variant="quiet" disabled={busy} onClick={onClose}>Hủy</Button><Button disabled={busy} onClick={() => void submit()} data-testid="create-item">{busy ? "Đang tạo…" : error?.kind === "retry" ? "Thử lại" : isTemplate ? "Tạo và soạn mẫu" : "Tạo mục"}</Button></>}>
    <form className="ops-stack" onSubmit={(event) => { event.preventDefault(); void submit(); }} noValidate>
      {initialKind !== "ScenarioTemplate" && <Field label="Loại" required error={touched ? kindError : undefined} hint={kind ? kindHint[kind] : undefined}>
        {(props) => <Select {...props} disabled={busy} value={kind} onChange={(event) => setKind(isScenarioKind(event.target.value) ? event.target.value : "")} data-testid="new-item-kind">
          <option value="">Chọn…</option>
          {SCENARIO_LIBRARY_KINDS.map((value) => <option key={value} value={value}>{kindLabel[value]}</option>)}
        </Select>}
      </Field>}
      {isTemplate && <>
        <Field label="Loại công trình" required error={touched && !category ? "Chọn loại công trình." : undefined}>
          {props => <Combobox {...props} aria-label="Loại công trình" placeholder="Chọn loại công trình"
            searchPlaceholder="Tìm loại công trình" loading={catalog.loading} disabled={busy || !catalog.data?.items.length}
            options={(catalog.data?.items ?? []).map(entry => ({ value: entry.code, label: entry.label,
              hint: entry.isActive ? undefined : entry.latest?.status === "Submitted" ? "Chờ thẩm định" : "Đang ẩn" }))}
            value={category?.code ?? ""} onChange={next => {
              if (next !== categoryCode) setAutoCode(newTemplateCode(next));
              setCategoryCode(next);
              setError(null);
            }} />}
        </Field>
        {catalog.error !== undefined && <Alert tone="warning" title="Không tải được loại công trình"
          action={<Button type="button" variant="secondary" onClick={catalog.reload}>Thử lại</Button>}>Hãy kiểm tra kết nối.</Alert>}
        {catalog.data && !catalog.data.items.length && <p role="status">Hãy thêm loại công trình trước khi tạo mẫu.</p>}
        <fieldset className="tpl-hours" disabled={busy}>
          <legend>Khung giờ làm việc</legend>
          <div>{WORKING_HOURS.map(slot => {
            const Icon = slot === "InHours" ? Sun : Moon;
            return <label key={slot}>
              <input required type="radio" name="template-hours" value={slot} checked={hours === slot} onChange={() => setHours(slot)} />
              <Icon size={18} aria-hidden />{WORKING_HOURS_LABEL[slot]}
            </label>;
          })}</div>
          {touched && !hours && <span className="ops-field-error" role="alert">Chọn một khung giờ.</span>}
        </fieldset>
        {catalog.data && !automatic && <p className="ops-field-hint">Máy chủ chưa hỗ trợ liên kết tự động. Mẫu sẽ được nhóm theo mã trong thư viện.</p>}
      </>}
      {!isTemplate && <Field label="Mã" required error={taken ? "Mã này đã được dùng." : touched ? codeError : undefined} hint={stored ? `Sẽ lưu là: ${stored}` : "Duy nhất, tự chuyển thành chữ hoa."}>
        {(props) => <Input {...props} value={code} maxLength={80} autoComplete="off" spellCheck={false} onChange={(event) => setCode(event.target.value)} data-testid="new-item-code" />}
      </Field>}
      {isTemplate && codeError && category && <p role="alert">Không tạo được mã mẫu cho loại này.</p>}
      {error && (!taken || isTemplate) && <Alert tone={error.kind === "retry" ? "warning" : "danger"} title={error.title}>{error.message}{error.issues.length > 0 && ` ${error.issues.map(translateIssue).join(" ")}`}</Alert>}
    </form>
  </Modal>;
}
