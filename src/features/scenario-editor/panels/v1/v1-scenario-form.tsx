"use client";

import { Plus, Trash2 } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { FieldHelp } from "@/components/ui/field-help";
import { Skeleton } from "@/components/ui/skeleton";
import { metricHint, metricName, operatorLabel } from "@/configs/metric-labels";

import { isObject, type JsonObject } from "../../store/json";
import type { Issue } from "../../store/validation";
import type { RubricCatalogView } from "../../v1/catalog";
import { AUDIENCES, AUDIENCE_LABEL, LIMITS, MODE_LABEL, RUBRIC_OPERATORS, TRAINING_MODES, WORKING_HOURS, WORKING_HOURS_LABEL } from "../../v1/contract";
import { messageAt } from "../../v1/issues";
import { readModes, readNumberField, readObjectives, readString } from "../../v1/state";
import { NumberField, StringList, TextField } from "../fields";
import type { V1Actions } from "./actions";
import type { CatalogView } from "./v1-object-form";

export type RubricCatalogState = { loading: boolean; error: boolean; reload: () => void; view: RubricCatalogView | null };

export function Group({ title, description, children, testId }: { title: string; description?: string; children: React.ReactNode; testId?: string }) {
  return <fieldset className="ops-fieldset se-group" data-testid={testId}>
    <legend>{title}</legend>
    {description && <p className="ops-field-hint">{description}</p>}
    {children}
  </fieldset>;
}

/**
 * `situation`: the draft is a situation of a PC06 plan (built on a locked fire infrastructure), so audience, assumption and working
 * hours are required (BE#215). An older draft shows the group only once it holds one of these fields.
 */
export function V1ScenarioForm({ draft, issues, actions, catalog, rubricCatalog, situation = false }: { draft: JsonObject; issues: Issue[]; actions: V1Actions; catalog: CatalogView; rubricCatalog: RubricCatalogState; situation?: boolean }) {
  const at = (path: string) => messageAt(issues, path);
  const runtimeVersion = readString(draft, "runtimeVersion");
  const versions = catalog.runtimes.map((runtime) => runtime.runtimeVersion);
  const modes = readModes(draft);
  const objectives = readObjectives(draft);
  const optionalText = (key: string, label: string) => (value: string) => actions.setField([key], value === "" ? undefined : value, label);

  const toggleMode = (mode: (typeof TRAINING_MODES)[number], on: boolean) => {
    const next = TRAINING_MODES.filter((item) => (item === mode ? on : modes.includes(item)));
    // An empty list is not valid on the server; with no mode chosen the whole policy is simply absent.
    if (next.length === 0) actions.setField(["modePolicy"], undefined, "Bỏ chính sách chế độ", false);
    else actions.setField(["modePolicy", "allowedModes"], next, "Đổi chế độ huấn luyện", false);
  };

  return <div className="se-form" data-testid="scenario-form-v1">
    <Group title="Thông tin kịch bản" testId="group-info">
      <TextField label="Tên kịch bản" maxLength={LIMITS.nameMax} value={readString(draft, "name")} error={at("$.name")} data-testid="field-name" hint="1–255 ký tự." onCommit={optionalText("name", "Sửa tên")} />
      {catalog.loading ? <Skeleton style={{ height: 42 }} /> : catalog.error
        ? <Alert tone="danger" title="Không tải được danh sách phiên bản ứng dụng" action={<Button type="button" size="sm" variant="secondary" onClick={catalog.reload}>Thử lại</Button>} />
        : versions.length === 0
          ? <Alert tone="warning" title="Chưa có phiên bản ứng dụng nào"><span data-testid="runtime-empty">Chưa có phiên bản ứng dụng nào được công bố nên chưa chọn được. Quản trị FET3D cần cấu hình thêm; trình soạn không tự tạo.</span></Alert>
          : <Field label="Phiên bản ứng dụng" required error={at("$.runtimeVersion")} help="Phiên bản ứng dụng quyết định đối tượng có thể thực hiện những thao tác nào.">
            {(props) => <Select {...props} data-testid="field-runtime" value={runtimeVersion} onChange={(event) => actions.setField(["runtimeVersion"], event.target.value || undefined, "Chọn phiên bản ứng dụng", false)}>
              <option value="">Chọn…</option>
              {runtimeVersion && !versions.includes(runtimeVersion) && <option value={runtimeVersion}>{runtimeVersion} (không có trong danh mục)</option>}
              {versions.map((version) => <option key={version} value={version}>{version}</option>)}
            </Select>}
          </Field>}
      <div className="se-coord-grid se-aligned-field-grid se-scenario-settings">
        <NumberField label="Thời gian tối đa" unit="giây" required help={`Nhập số nguyên từ ${LIMITS.timeLimit.min} đến ${LIMITS.timeLimit.max} giây.`} data-testid="field-time-limit" value={readNumberField(draft, "timeLimitSeconds")} error={at("$.timeLimitSeconds")} onCommit={(value) => actions.setField(["timeLimitSeconds"], value, "Sửa thời gian tối đa")} />
        <NumberField label="Biến thể đám cháy" help="Cùng một số sẽ cho diễn biến lửa và khói giống nhau giữa các lượt. Đổi số để tạo diễn biến khác. Để trống sẽ dùng biến thể 1." data-testid="field-seed" value={readNumberField(draft, "randomSeed")} error={at("$.randomSeed")} onCommit={(value) => actions.setField(["randomSeed"], value, "Sửa biến thể đám cháy")} />
        <NumberField label="Tần suất cập nhật lối thoát cho nhân vật tự động" unit="giây" help={`Khoảng cách giữa hai lần cập nhật lối thoát cho nhân vật tự động. Tuyến gợi ý cho người chơi được tính một lần khi bắt đầu và giữ cố định trong lượt tập. Nhập số nguyên từ ${LIMITS.replanInterval.min} đến ${LIMITS.replanInterval.max} giây.`} data-testid="field-replan" value={readNumberField(draft, "replanIntervalSeconds")} error={at("$.replanIntervalSeconds")} onCommit={(value) => actions.setField(["replanIntervalSeconds"], value, "Sửa tần suất tính lại đường thoát")} />
      </div>
    </Group>

    {(situation || draft.audience !== undefined || draft.workingHours !== undefined || draft.assumption !== undefined) && <SituationGroup draft={draft} at={at} actions={actions} required={situation} />}

    <Group title="Chế độ huấn luyện" description="Chế độ người học được phép dùng. Không chọn chế độ nào thì chính sách không được lưu." testId="group-modes">
      {at("$.modePolicy.allowedModes") && <span className="ops-field-error" role="alert">{at("$.modePolicy.allowedModes")}</span>}
      <div className="ops-stack">
        {TRAINING_MODES.map((mode) => <label key={mode} className="se-check"><input type="checkbox" checked={modes.includes(mode)} onChange={(event) => toggleMode(mode, event.target.checked)} data-testid={`mode-${mode}`} /> {MODE_LABEL[mode]}</label>)}
      </div>
    </Group>

    <Group title="Mục tiêu và hướng dẫn" description="Hiển thị cho người học. Tối đa 50 mục tiêu, mỗi mục 1–1000 ký tự và khác nhau." testId="group-objectives">
      <StringList label="Mục tiêu học tập" items={objectives} maxLength={LIMITS.objectiveMax} placeholder="Ví dụ: Nhận biết lối thoát gần nhất" addLabel="Thêm mục tiêu" error={at("$.learningObjectives")} testId="objectives"
        onChange={(index, value) => actions.setField(["learningObjectives", index], value, "Sửa mục tiêu")}
        onAdd={() => actions.addItem(["learningObjectives"], "", "Thêm mục tiêu")}
        onRemove={(index) => actions.removeItem(["learningObjectives"], index, "Xóa mục tiêu")} />
      {objectives.map((_, index) => at(`$.learningObjectives[${index}]`) && <span key={index} className="ops-field-error" role="alert">Mục tiêu {index + 1}: {at(`$.learningObjectives[${index}]`)}</span>)}
      <TextField label="Hướng dẫn cho người học" multiline rows={5} maxLength={LIMITS.instructionsMax} required value={readString(draft, "learnerInstructions")} hint="1–10000 ký tự."
        error={at("$.learnerInstructions")} data-testid="learner-instructions" onCommit={optionalText("learnerInstructions", "Sửa hướng dẫn")} />
    </Group>

    <RubricGroup draft={draft} issues={issues} actions={actions} catalog={rubricCatalog} />
  </div>;
}

/** Mẫu PC06 mục IV.1: giả định (a) and the group of people the situation trains (b), in or outside working hours. */
export function SituationGroup({ draft, at, actions, required }: { draft: JsonObject; at: (path: string) => string | undefined; actions: Pick<V1Actions, "setField">; required: boolean }) {
  const assumption = isObject(draft.assumption) ? draft.assumption : {};
  const text = (key: string) => (typeof assumption[key] === "string" ? (assumption[key] as string) : "");
  const setText = (key: string, label: string) => (value: string) => actions.setField(["assumption", key], value === "" ? undefined : value, label);
  return <Group title="Giả định của tình huống" description="Theo Mẫu PC06 mục IV.1: mỗi tình huống luyện cho một nhóm người, với một giả định cụ thể, trong hoặc ngoài giờ làm việc. Mỗi hạ tầng cần ít nhất một tình huống trong giờ và một ngoài giờ đạt thẩm định trước khi phát hành." testId="group-situation">
    <div className="ops-stack">
      <Field label="Đối tượng luyện tập" required={required} error={at("$.audience")}>
        {(props) => <Select {...props} data-testid="field-audience" value={typeof draft.audience === "string" ? draft.audience : ""} onChange={(event) => actions.setField(["audience"], event.target.value || undefined, "Chọn đối tượng luyện tập", false)}>
          <option value="">Chọn…</option>
          {AUDIENCES.map((value) => <option key={value} value={value}>{AUDIENCE_LABEL[value]}</option>)}
        </Select>}
      </Field>
      <Field label="Thời gian xảy ra" required={required} error={at("$.workingHours")}>
        {(props) => <Select {...props} data-testid="field-working-hours" value={typeof draft.workingHours === "string" ? draft.workingHours : ""} onChange={(event) => actions.setField(["workingHours"], event.target.value || undefined, "Chọn trong giờ hoặc ngoài giờ", false)}>
          <option value="">Chọn…</option>
          {WORKING_HOURS.map((value) => <option key={value} value={value}>{WORKING_HOURS_LABEL[value]}</option>)}
        </Select>}
      </Field>
    </div>
    {at("$.assumption") && <span className="ops-field-error" role="alert">{at("$.assumption")}</span>}
    <div className="se-coord-grid">
      <TextField label="Thời điểm" required={required} maxLength={LIMITS.assumption.timeMax} value={text("time")} hint="Ví dụ: 10 giờ sáng thứ Hai." error={at("$.assumption.time")} data-testid="assumption-time" onCommit={setText("time", "Sửa thời điểm giả định")} />
      <NumberField label="Số người có mặt" required={required} hint={`Số nguyên 0–${LIMITS.assumption.peopleMax}.`} data-testid="assumption-people" value={typeof assumption.peoplePresent === "number" ? assumption.peoplePresent : undefined} error={at("$.assumption.peoplePresent")} onCommit={(value) => actions.setField(["assumption", "peoplePresent"], value, "Sửa số người có mặt")} />
    </div>
    <TextField label="Vị trí xảy ra cháy" required={required} maxLength={LIMITS.assumption.locationMax} value={text("location")} hint="Ví dụ: bếp căng tin tầng 1." error={at("$.assumption.location")} data-testid="assumption-location" onCommit={setText("location", "Sửa vị trí giả định")} />
    <TextField label="Nguyên nhân" required={required} maxLength={LIMITS.assumption.causeMax} value={text("cause")} hint="Ví dụ: chập điện ở ổ cắm bếp." error={at("$.assumption.cause")} data-testid="assumption-cause" onCommit={setText("cause", "Sửa nguyên nhân giả định")} />
  </Group>;
}

/** What the rubric form needs from its host: the editor passes its command-backed actions, the Library admin form plain state writes. */
/** First free "tieu-chi-N", so a new criterion needs no hand-typed id (ids stay unique within the rubric). */
export function nextCriterionId(criteria: unknown[]): string {
  const used = new Set(criteria.map((item) => (isObject(item) && typeof item.id === "string" ? item.id : "")));
  let n = criteria.length + 1;
  while (used.has(`tieu-chi-${n}`)) n += 1;
  return `tieu-chi-${n}`;
}

export type RubricActions = Pick<V1Actions, "setField" | "addItem" | "removeItem">;

/**
 * Rubric form over a document that holds `rubric` at its root. `pathPrefix` is where that document sits in the issue paths
 * (`$` in the scenario editor, `$.payload.state` / `$.payload` in the Library) so server issues land on the right field.
 */
export function RubricGroup({ draft, issues, actions, catalog, pathPrefix = "$" }: { draft: JsonObject; issues: Issue[]; actions: RubricActions; catalog: RubricCatalogState; pathPrefix?: string }) {
  const at = (path: string) => messageAt(issues, `${pathPrefix}${path.slice(1)}`);
  const rubric = isObject(draft.rubric) ? draft.rubric : undefined;
  const criteria = rubric && Array.isArray(rubric.criteria) ? rubric.criteria : [];
  const view = catalog.view;

  return <Group title="Chấm điểm" description="Mỗi tiêu chí kiểm tra một việc học viên làm khi chơi. Điểm = tổng mức quan trọng của các tiêu chí đạt ÷ tổng mức quan trọng của mọi tiêu chí. Hệ thống không đặt sẵn điểm đạt, mức quan trọng hay tiêu chí." testId="group-rubric">
    {catalog.loading && <Skeleton style={{ height: 42 }} />}
    {!catalog.loading && catalog.error && <Alert tone="danger" title="Không tải được danh sách chỉ số chấm điểm" action={<Button type="button" size="sm" variant="secondary" onClick={catalog.reload}>Thử lại</Button>}>Cần danh sách này để chọn điều được đo; hiện chưa thêm được tiêu chí.</Alert>}
    {!catalog.loading && !catalog.error && view && view.metrics.length === 0 && <Alert tone="warning" title="Chưa có chỉ số chấm điểm nào"><span data-testid="rubric-catalog-empty">Hệ thống chưa công bố chỉ số nào nên chưa thể tạo tiêu chí. Quản trị FET3D cần bổ sung danh sách chỉ số chấm điểm.</span></Alert>}
    {at("$.rubric") && <span className="ops-field-error" role="alert">{at("$.rubric")}</span>}
    {!rubric && view && <div><Button type="button" variant="secondary" size="sm" data-testid="add-rubric" onClick={() => actions.setField(["rubric"], { schema_version: view.defaultSchemaVersion, criteria: [] }, "Thêm phần chấm điểm", false)}><Plus size={14} aria-hidden="true" /> Thêm phần chấm điểm</Button></div>}
    {rubric && <>
      <div className="se-coord-grid">
        {(at("$.rubric.schema_version") || !(view?.supportedSchemaVersions ?? []).includes(typeof rubric.schema_version === "string" ? rubric.schema_version : "")) && <>
        <Field label="Kiểu bảng chấm điểm" required error={at("$.rubric.schema_version")} hint="Chọn đúng giá trị trong danh sách; không nhập cách viết khác.">
          {(props) => {
            const current = typeof rubric.schema_version === "string" ? rubric.schema_version : "";
            const supported = view?.supportedSchemaVersions ?? [];
            return <Select {...props} data-testid="rubric-schema" value={current} onChange={(event) => actions.setField(["rubric", "schema_version"], event.target.value || undefined, "Chọn kiểu bảng chấm điểm", false)}>
              <option value="">Chọn…</option>
              {current && !supported.includes(current) && <option value={current}>{current} (không được hỗ trợ)</option>}
              {supported.map((version) => <option key={version} value={version}>{version}</option>)}
            </Select>;
          }}
        </Field></>}
        <NumberField label="Điểm đạt tối thiểu" required help="Số từ 0 đến 1. Nhập 0,7 nếu học viên cần đạt 70% tổng mức quan trọng." data-testid="rubric-threshold" value={typeof rubric.pass_threshold === "number" ? rubric.pass_threshold : undefined} error={at("$.rubric.pass_threshold")} onCommit={(value) => actions.setField(["rubric", "pass_threshold"], value, "Sửa điểm đạt tối thiểu")} />
      </div>
      <ol className="se-criteria">
        {criteria.map((criterion, index) => {
          const c = isObject(criterion) ? criterion : {};
          const path = `$.rubric.criteria[${index}]`;
          const metric = typeof c.metric === "string" ? c.metric : "";
          const known = view?.metrics.find((item) => item.id === metric);
          return <li key={index} className="se-criterion" data-testid={`criterion-${index}`}>
            <div className="se-criterion-head"><strong>Tiêu chí {index + 1}</strong>
              <Button type="button" variant="ghost" size="icon" aria-label={`Xóa tiêu chí ${index + 1}`} onClick={() => actions.removeItem(["rubric", "criteria"], index, "Xóa tiêu chí")}><Trash2 size={16} aria-hidden="true" /></Button></div>
            {at(path) && <span className="ops-field-error" role="alert">{at(path)}</span>}
            <div className="se-coord-grid se-aligned-field-grid se-criterion-grid">
              {(at(`${path}.id`) || typeof c.id !== "string" || c.id === "") && <TextField label="Tên ngắn của tiêu chí" required hint="Hệ thống tự đặt khi thêm tiêu chí; chỉ sửa khi báo lỗi. Gồm chữ không dấu, số, _ . : -" value={typeof c.id === "string" ? c.id : ""} maxLength={view?.idMaxLength} error={at(`${path}.id`)} data-testid={`criterion-${index}-id`} onCommit={(value) => actions.setField(["rubric", "criteria", index, "id"], value, "Sửa tên ngắn của tiêu chí")} />}
              <Field label="Chỉ số chấm điểm" required error={at(`${path}.metric`)} help={(metric && metricHint(metric)) || "Chọn hành động hoặc kết quả cần chấm."}>
                {(props) => <Select {...props} data-testid={`criterion-${index}-metric`} value={metric} onChange={(event) => actions.setField(["rubric", "criteria", index, "metric"], event.target.value || undefined, "Chọn chỉ số", false)}>
                  <option value="">Chọn…</option>
                  {metric && !known && <option value={metric}>{metricName(metric)} (không có trong danh mục)</option>}
                  {view?.metrics.map((item) => <option key={item.id} value={item.id}>{metricName(item.id)}</option>)}
                </Select>}
              </Field>
              <Field label="Điều kiện" required error={at(`${path}.operator`)} help="Chọn cách so sánh kết quả của học viên với giá trị bên dưới.">
                {(props) => <Select {...props} data-testid={`criterion-${index}-operator`} value={typeof c.operator === "string" ? c.operator : ""} onChange={(event) => actions.setField(["rubric", "criteria", index, "operator"], event.target.value || undefined, "Sửa điều kiện", false)}>
                  <option value="">Chọn…</option>
                  {(view?.operators.length ? view.operators : [...RUBRIC_OPERATORS]).map((operator) => <option key={operator} value={operator}>{operatorLabel(operator)}</option>)}
                </Select>}
              </Field>
              <NumberField label="Giá trị so sánh" required help="Với điều kiện ≤ và giá trị 1, học viên được thực hiện tối đa 1 lần." data-testid={`criterion-${index}-threshold`} value={typeof c.threshold === "number" ? c.threshold : undefined} error={at(`${path}.threshold`)} onCommit={(value) => actions.setField(["rubric", "criteria", index, "threshold"], value, "Sửa giá trị so sánh")} />
              <NumberField label="Mức quan trọng" required help="Nhập số không âm. Điểm của tiêu chí có mức 2 được tính gấp đôi tiêu chí có mức 1." data-testid={`criterion-${index}-weight`} value={typeof c.weight === "number" ? c.weight : undefined} error={at(`${path}.weight`)} onCommit={(value) => actions.setField(["rubric", "criteria", index, "weight"], value, "Sửa mức quan trọng")} />
            </div>
            <div className="se-criterion-mandatory">
              <label className="se-check"><input type="checkbox" checked={c.mandatory === true} onChange={(event) => actions.setField(["rubric", "criteria", index, "mandatory"], event.target.checked, "Đổi cờ bắt buộc", false)} /> Tiêu chí bắt buộc</label>
              <FieldHelp label="Tiêu chí bắt buộc" text="Không đạt tiêu chí bắt buộc thì không đạt cả bài, kể cả khi đủ điểm tối thiểu." />
            </div>
            <TextField label="Mô tả (tùy chọn)" maxLength={view?.descriptionMaxLength} value={typeof c.description === "string" ? c.description : ""} error={at(`${path}.description`)} onCommit={(value) => actions.setField(["rubric", "criteria", index, "description"], value === "" ? undefined : value, "Sửa mô tả tiêu chí")} />
          </li>;
        })}
      </ol>
      <div className="ops-actions">
        <Button type="button" variant="quiet" size="sm" data-testid="add-criterion" disabled={!view || criteria.length >= (view?.maxCriteria ?? 100)} onClick={() => actions.addItem(["rubric", "criteria"], { id: nextCriterionId(criteria), metric: "", mandatory: false }, "Thêm tiêu chí")}><Plus size={14} aria-hidden="true" /> Thêm tiêu chí</Button>
        <Button type="button" variant="quiet" size="sm" onClick={() => actions.setField(["rubric"], undefined, "Xóa phần chấm điểm", false)}><Trash2 size={14} aria-hidden="true" /> Xóa phần chấm điểm</Button>
      </div>
    </>}
  </Group>;
}
