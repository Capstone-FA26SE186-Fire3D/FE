"use client";

import { Crosshair, MousePointer2, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Combobox, ComboboxSingleList, type ComboboxOption } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/dialog";
import { Field, Select } from "@/components/ui/field";
import { StatusBadge } from "@/components/ui/status-badge";
import { SupportCode } from "@/components/ui/support-code";
import { capabilityDescription, capabilityName, ifcTypeLabel, parameterHint, parameterLabel, parameterOptionLabel } from "@/configs/capability-labels";

import type { Issue } from "../../store/validation";
import { capabilityAllowed, type EditorScope } from "../../v1/scope";
import { capabilitiesForKind, findCapability, findRuntime, rangeMessage, type CapabilityOption, type ParameterField, type RuntimeOption } from "../../v1/catalog";
import { CAPABILITY_REQUIRED_KINDS, KIND_META, type ObjectKind } from "../../v1/contract";
import { floorLabel } from "../../v1/floor-names";
import { anchorTarget } from "../../v1/equipment-anchor";
import { anchorsForFloor, floorOf, type GeometryInfo } from "../../v1/geometry";
import { messageAt, objectIssues } from "../../v1/issues";
import { emptyParameterPeers, objectName } from "../../v1/object-name";
import { MOUNT_LABEL, WALL_HINT, heightProblem, heightText, mountingOf, sizeText, type Mounting } from "../../v1/equipment-mounting";
import { localToGlb, quaternionToYaw, round3 } from "../../v1/matrix";
import type { ObjectView } from "../../v1/state";
import { NumberField, TextField } from "../fields";
import type { V1Actions } from "./actions";
import { equipmentPicture } from "../../scene/equipment-models";
import { ObjectIcon } from "./placed-objects";

const MAX_ANCHOR_OPTIONS = 200;
const metres = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} m`;

export type CatalogView = { loading: boolean; error: boolean; reload: () => void; runtimes: RuntimeOption[] };

export function V1ObjectForm({ object, floorNames, objects = [], issues, actions, geometry, catalog, runtimeVersion, pick, onOpenScenario, scope = "scenario", onMount, wallGap, onShow }: {
  /** Turns the 3D view to the object. */
  onShow?: () => void;
  /** Every object of the draft: where a parameter value can also be copied to (same capability, still empty). */
  objects?: ObjectView[];
  /** Puts the object the way its capability is mounted (onto the closest wall, at the right height). */
  onMount?: (index: number, capabilityId?: string) => void;
  /** Metres from a wall item to the closest wall; null when no wall is within reach; undefined when it does not apply. */
  wallGap?: number | null;
  object: ObjectView | undefined;
  /** Display name per floor id (Tầng trệt, Tầng 1, Hầm 1). */
  floorNames: ReadonlyMap<string, string>;
  issues: Issue[];
  actions: V1Actions;
  geometry: GeometryInfo | null;
  catalog: CatalogView;
  runtimeVersion: string | undefined;
  scope?: EditorScope;
  pick: { name: string } | null;
  onOpenScenario: () => void;
}) {
  if (!object) {
    return <EmptyState icon={MousePointer2} title="Chưa chọn đối tượng" description="Chọn một đối tượng trong cây hoặc trên khung nhìn để chỉnh vị trí, neo, khả năng và tham số. Dùng công cụ “Đặt đối tượng” hoặc nút Thêm để tạo mới." />;
  }
  const { index } = object;
  const base = `$.objects[${index}]`;
  const kind = object.kind;
  const meta = kind ? KIND_META[kind] : null;
  const floor = floorOf(geometry, object.floorId);
  const glb = floor ? localToGlb(floor.transform, object.position) : null;
  const yaw = quaternionToYaw(object.rotation);
  const mine = objectIssues(issues, index);
  const picture = equipmentPicture(object.capability?.id);
  const rendered = /^\$\.objects\[\d+\]\.(id|label|placement\.floorId|placement\.position(\.[xyz])?|placement\.rotation|anchorId|capability(\.(id|version))?|parameters\.[^.]+)$/;
  const unplaced = mine.filter((item) => !rendered.test(item.path));

  return <div className="se-form" data-testid="object-form" data-kind={kind ?? ""}>
    <section className="se-selected" aria-label="Đang chọn">
      <p className="se-selected-title">Đang chọn</p>
      <div className="se-selected-head">
        <span className="se-selected-picture">{picture
          // eslint-disable-next-line @next/next/no-img-element -- a small static picture, already sized
          ? <img src={picture} alt="" width={72} height={72} />
          : <ObjectIcon object={object} size={32} strokeWidth={1.5} aria-hidden="true" />}</span>
        <div><h3>{objectName(object)} #{index + 1}</h3><p>{meta?.description}</p></div>
      </div>
      <dl>
        <div><dt>Loại</dt><dd>{object.capability?.id ? capabilityName(object.capability.id) : meta?.label ?? "Chưa rõ"}</dd></div>
        <div><dt>Vị trí</dt><dd>{floorNames.get(object.floorId) ?? "Chưa rõ tầng"} · X {metres(object.position.x)}, Z {metres(object.position.z)}</dd></div>
      </dl>
      <div className="se-selected-actions">
        {onShow && <Button type="button" variant="secondary" size="sm" onClick={onShow} data-testid="show-object"><Crosshair size={16} aria-hidden="true" /> Xem vị trí</Button>}
        <Button type="button" variant="quiet" size="sm" onClick={() => actions.removeObject(index)} data-testid="delete-object"><Trash2 size={14} aria-hidden="true" /> Xóa</Button>
      </div>
    </section>

    {unplaced.length > 0 && <Alert tone="danger" title="Vấn đề của đối tượng này">
      <ul className="ops-stack" style={{ margin: 0, paddingLeft: 18 }}>{unplaced.map((item) => <li key={`${item.code}${item.path}`}>{item.message}<SupportCode code={item.code} id={item.path} /></li>)}</ul>
    </Alert>}

    <fieldset className="ops-fieldset">
      <legend>Nhận diện</legend>
      <TextField label="Mã đối tượng" required value={object.id} hint="Chữ, số và _ . : - ; duy nhất trong bản nháp." error={messageAt(issues, `${base}.id`)} data-testid="field-id"
        onCommit={(value) => actions.setField(["objects", index, "id"], value, "Đổi mã đối tượng")} maxLength={128} />
      <TextField label="Nhãn hiển thị" value={object.label} error={messageAt(issues, `${base}.label`)} data-testid="field-label" maxLength={255}
        onCommit={(value) => actions.setField(["objects", index, "label"], value === "" ? undefined : value, "Đổi nhãn")} />
    </fieldset>

    <fieldset className="ops-fieldset">
      <legend>Vị trí <StatusBadge>Mét, tính từ gốc của tầng</StatusBadge></legend>
      <Field label="Tầng" required error={messageAt(issues, `${base}.placement.floorId`)}>
        {(props) => <Select {...props} data-testid="field-floor" value={object.floorId} onChange={(event) => actions.setFloor(index, event.target.value)}>
          {!floor && <option value={object.floorId}>{object.floorId ? `${object.floorId} (không có trong mô hình 3D)` : "Chọn tầng…"}</option>}
          {geometry?.floors.map((item) => <option key={item.id} value={item.id} title={item.name}>{floorLabel(floorNames.get(item.id) ?? item.name, item.elevationMeters)}</option>)}
        </Select>}
      </Field>
      <div className="se-coord-grid se-aligned-field-grid">
        {(["x", "y", "z"] as const).map((axis) => (
          <NumberField key={`${index}-${axis}`} label={axis.toUpperCase()} unit="m" data-testid={`coord-${axis}`}
            help={axis === "y" ? "Chiều cao tính từ mặt sàn của tầng đang chọn." : undefined}
            error={messageAt(issues, `${base}.placement.position.${axis}`)} value={object.position[axis]}
            onCommit={(value) => { if (value !== undefined) actions.setCoordinate(index, axis, value); }} />
        ))}
        <NumberField key={`${index}-yaw`} label="Góc xoay" unit="độ" help="Góc xoay của đối tượng quanh trục đứng." data-testid="field-yaw" error={messageAt(issues, `${base}.placement.rotation`)}
          value={round3(yaw.degrees)} onCommit={(value) => { if (value !== undefined) actions.setYaw(index, value); }} />
      </div>
      <p className="ops-field-hint" style={{ margin: 0 }} data-testid="drag-hint">Có thể cầm đối tượng trong khung nhìn rồi kéo để dời (công cụ Chọn). Thiết bị gắn tường trượt dọc mặt tường và luôn quay mặt trước vào phòng.</p>
      <p className="ops-field-hint" data-testid="glb-position">
        {glb ? `Trong mô hình (GLB, Y hướng lên): ${round3(glb.x)}, ${round3(glb.y)}, ${round3(glb.z)} m.` : "Chưa tính được vị trí trong mô hình vì tầng không có trong mô hình 3D."}
        {!yaw.pure && " Hướng hiện có nghiêng ngoài trục đứng; nhập độ sẽ thay bằng xoay quanh trục đứng."}
      </p>
    </fieldset>

    {kind === "Equipment" && mountingOf(object.capability?.id) && <MountingField object={object} mounting={mountingOf(object.capability?.id) as Mounting} wallGap={wallGap} onMount={onMount} />}
    {kind && <AnchorField object={object} kind={kind} geometry={geometry} error={messageAt(issues, `${base}.anchorId`)} actions={actions} pick={pick} />}
    {kind && <CapabilityField object={object} objects={objects} kind={kind} catalog={catalog} runtimeVersion={runtimeVersion} issues={issues} actions={actions} onOpenScenario={onOpenScenario} scope={scope} onChosen={onMount ? (capabilityId) => onMount(object.index, capabilityId) : undefined} />}
  </div>;
}

function AnchorField({ object, kind, geometry, error, actions, pick }: { object: ObjectView; kind: ObjectKind; geometry: GeometryInfo | null; error: string | undefined; actions: V1Actions; pick: { name: string } | null }) {
  const required = kind === "BlockedElement";
  const target = anchorTarget(object, geometry, object.anchorId);
  const candidates = useMemo(() => anchorsForFloor(geometry, object.floorId), [geometry, object.floorId]);
  // "Cửa 3" instead of the IFC type and GlobalId: numbered per kind of part on this floor, in the list's order.
  const options = useMemo(() => {
    const count = new Map<string, number>();
    const parts = new Map<string, ComboboxOption>();
    for (const entry of candidates) {
      const existing = parts.get(entry.ifcGlobalId);
      if (existing) {
        existing.keywords?.push(entry.nodeId);
        continue;
      }
      const label = ifcTypeLabel(entry.semanticType);
      const n = (count.get(label) ?? 0) + 1;
      count.set(label, n);
      parts.set(entry.ifcGlobalId, { value: entry.ifcGlobalId, label: `${label} ${n}`, keywords: [entry.semanticType, entry.nodeId] });
    }
    const choices: ComboboxOption[] = required ? [] : [{ value: "", label: "Không gắn" }];
    if (object.anchorId && !parts.has(object.anchorId)) {
      choices.push({ value: object.anchorId, label: "Bộ phận ở tầng khác (chọn lại)", disabled: true });
    }
    return choices.concat([...parts.values()]);
  }, [candidates, object.anchorId, required]);
  const picked = pick ? candidates.find((entry) => entry.nodeId === pick.name) : undefined;
  const pickedElsewhere = pick && !picked ? geometry?.semantic.find((entry) => entry.nodeId === pick.name) : undefined;

  return <fieldset className="ops-fieldset" data-testid="anchor-field">
    <legend>Gắn vào bộ phận tòa nhà {required && <StatusBadge tone="warning">Bắt buộc</StatusBadge>}</legend>
    {candidates.length === 0
      ? <p className="ops-field-hint">{geometry ? "Tầng này chưa có bộ phận nào gắn được." : "Cần mô hình 3D hợp lệ để chọn bộ phận."}</p>
      : <>
        <Field label="Bộ phận" required={required} error={error} hint="Tìm trong danh sách hoặc bấm vào bộ phận cùng tầng trên mô hình 3D.">
          {(props) => <Combobox {...props} data-testid="field-anchor" data-selected-value={object.anchorId} value={object.anchorId ?? ""} options={options}
            maxResults={MAX_ANCHOR_OPTIONS} placeholder="Chọn bộ phận…" searchPlaceholder="Tìm bộ phận…" emptyText="Không tìm thấy bộ phận trên tầng này."
            groupLabel={options.length > MAX_ANCHOR_OPTIONS ? "Cùng tầng · Gõ để tìm thêm" : "Cùng tầng"}
            onChange={(value) => actions.setAnchor(object.index, value || undefined)} />}
        </Field>
        {target && <div><Button type="button" variant="secondary" size="sm" data-testid="reset-anchor-position" onClick={() => actions.setAnchor(object.index, object.anchorId)}>
          {target.part === "door" ? "Đặt lại cạnh cửa" : "Đặt lại sát tường"}
        </Button></div>}
        {picked && picked.ifcGlobalId !== object.anchorId && <div><Button type="button" variant="secondary" size="sm" data-testid="use-picked-anchor" onClick={() => actions.setAnchor(object.index, picked.ifcGlobalId)}>Gắn vào {options.find(option => option.value === picked.ifcGlobalId)?.label.toLowerCase()} vừa bấm trên mô hình</Button></div>}
        {pickedElsewhere && <p className="ops-field-hint">{ifcTypeLabel(pickedElsewhere.semanticType)} vừa bấm trên mô hình nằm ở tầng khác, nên không gắn được cho đối tượng ở tầng này.</p>}
      </>}
    {candidates.length === 0 && !required && object.anchorId && <div><Button type="button" variant="quiet" size="sm" onClick={() => actions.setAnchor(object.index, undefined)}>Bỏ gắn</Button></div>}
  </fieldset>;
}

/**
 * How the app will draw this Equipment: where it is mounted, how big it is and what the Y field means for it. The same
 * numbers draw the true-size shape in the viewport.
 */
function MountingField({ object, mounting, wallGap, onMount }: { object: ObjectView; mounting: Mounting; wallGap: number | null | undefined; onMount?: (index: number, capabilityId?: string) => void }) {
  const size = sizeText(mounting);
  const anchored = Boolean(object.anchorId);
  const problem = anchored ? null : heightProblem(mounting, object.position.y);
  const wall = mounting.mount === "wall" && !anchored;
  return <fieldset className="ops-fieldset" data-testid="mounting-field">
    <legend>Cách đặt trong ứng dụng</legend>
    <dl className="ops-stack" style={{ margin: 0, gap: 4 }}>
      <div><dt className="ops-field-hint" style={{ margin: 0 }}>Kiểu lắp</dt><dd style={{ margin: 0 }} data-testid="mounting-kind">{MOUNT_LABEL[mounting.mount]}</dd></div>
      {size && <div><dt className="ops-field-hint" style={{ margin: 0 }}>Kích thước (khoảng)</dt><dd style={{ margin: 0 }} data-testid="mounting-size">{size}</dd></div>}
      <div><dt className="ops-field-hint" style={{ margin: 0 }}>Chiều cao</dt><dd style={{ margin: 0 }} data-testid="mounting-height">{heightText(mounting)}</dd></div>
    </dl>
    {wall && <p className="ops-field-hint" style={{ margin: 0 }}>{WALL_HINT} Hộp mờ trong khung nhìn là kích thước thật của thiết bị.</p>}
    {problem && <Alert tone="warning"><span data-testid="mounting-height-problem">{problem}</span></Alert>}
    {wall && wallGap === null && <Alert tone="warning"><span data-testid="mounting-no-wall">Không thấy tường trong 1,5 m quanh thiết bị. Trong ứng dụng thiết bị sẽ lơ lửng giữa phòng.</span></Alert>}
    {wall && typeof wallGap === "number" && wallGap > 0.3 && <Alert tone="warning"><span data-testid="mounting-far-wall">Thiết bị đang cách tường gần nhất {String(Math.round(wallGap * 100) / 100).replace(".", ",")} m.</span></Alert>}
    {!anchored && onMount && (wall
      ? <div className="ops-actions"><Button type="button" size="sm" variant="secondary" data-testid="snap-wall" onClick={() => onMount(object.index)}>Áp vào tường gần nhất</Button></div>
      : problem && mounting.y.rule === "zero" && <div className="ops-actions"><Button type="button" size="sm" variant="secondary" data-testid="fix-height" onClick={() => onMount(object.index)}>Đặt Y về 0</Button></div>)}
  </fieldset>;
}

function capabilityChoices(runtime: RuntimeOption | undefined, kind: ObjectKind, scope: EditorScope) {
  return capabilitiesForKind(runtime, kind)
    .filter(option => capabilityAllowed(scope, kind, option.id))
    .map(option => ({ value: option.id, label: capabilityName(option.id), version: option.version, keywords: [option.id] }));
}

function applyCapability(object: ObjectView, choices: ReturnType<typeof capabilityChoices>, value: string, actions: V1Actions, onChosen?: (id: string) => void) {
  const next = choices.find(choice => choice.value === value);
  if (value && !next) return;
  actions.setCapability(object.index, next ? { id: next.value, version: next.version } : undefined);
  if (next && object.kind === "Equipment" && !object.anchorId) onChosen?.(next.value);
}

/** Only a fresh placement opens this list. Re-selecting, importing or undoing an item never does. */
export function PlacementCapabilityDialog({ object, catalog, runtimeVersion, scope, actions, onChosen, onClose }: {
  object: ObjectView; catalog: CatalogView; runtimeVersion: string | undefined; scope: EditorScope; actions: V1Actions; onChosen: (id: string) => void; onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const listId = useId();
  const kind = object.kind;
  if (!kind) return null;
  const runtime = findRuntime(catalog.runtimes, runtimeVersion);
  const choices = capabilityChoices(runtime, kind, scope);
  return <Modal open size="sm" title={`Chọn khả năng cho ${KIND_META[kind].lower}`} data-testid="placement-capability"
    onOpenChange={open => { if (!open) onClose(); }}
    footer={<Button type="button" variant="quiet" onClick={onClose}>Chọn sau</Button>}>
    {catalog.loading ? <p role="status">Đang tải danh sách khả năng…</p>
      : catalog.error ? <Alert tone="danger" title="Không tải được danh sách khả năng" action={<Button type="button" variant="secondary" onClick={catalog.reload}>Thử lại</Button>} />
      : choices.length ? <ComboboxSingleList label="Tìm khả năng" listId={listId} groups={[{ name: KIND_META[kind].label, items: choices }]}
      search={search} onSearch={setSearch} searchPlaceholder="Tìm khả năng…" emptyText="Không tìm thấy khả năng phù hợp."
      value="" showCustom={false} customLabel="" onPick={value => {
        applyCapability(object, choices, value, actions, onChosen);
        onClose();
      }} /> : <p>{!runtime && scope !== "infrastructure" ? "Chọn phiên bản ứng dụng ở thẻ Kịch bản rồi mở lại phần Đối tượng." : "Phiên bản ứng dụng hiện tại chưa hỗ trợ loại đối tượng này."}</p>}
  </Modal>;
}

function CapabilityField({ object, objects, kind, catalog, runtimeVersion, issues, actions, onOpenScenario, scope, onChosen }: { object: ObjectView; objects: ObjectView[]; kind: ObjectKind; catalog: CatalogView; scope: EditorScope; runtimeVersion: string | undefined; issues: Issue[]; actions: V1Actions; onOpenScenario: () => void; onChosen?: (capabilityId: string) => void }) {
  const required = CAPABILITY_REQUIRED_KINDS.includes(kind);
  const base = `$.objects[${object.index}]`;
  const runtime = findRuntime(catalog.runtimes, runtimeVersion);
  const options = capabilityChoices(runtime, kind, scope);
  const choices: ComboboxOption[] = [...options];
  if (!required || object.capability) choices.unshift({ value: "", label: required ? "Bỏ lựa chọn" : "Không dùng khả năng" });
  if (object.capability && !options.some(option => option.value === object.capability?.id)) {
    choices.push({ value: object.capability.id, label: `${capabilityName(object.capability.id)} (không khả dụng)`, disabled: true });
  }
  const selected = findCapability(runtime, object.capability?.id);
  const error = messageAt(issues, `${base}.capability`) ?? messageAt(issues, `${base}.capability.id`) ?? messageAt(issues, `${base}.capability.version`);

  let guidance: React.ReactNode = null;
  if (catalog.loading) guidance = <p className="ops-field-hint" role="status">Đang tải danh sách khả năng của ứng dụng…</p>;
  else if (catalog.error) guidance = <Alert tone="danger" title="Không tải được danh sách khả năng của ứng dụng" action={<Button type="button" size="sm" variant="secondary" onClick={catalog.reload}>Thử lại</Button>} />;
  else if (catalog.runtimes.length === 0) guidance = <Alert tone="warning" title="Chưa có phiên bản ứng dụng nào" ><span data-testid="catalog-empty">Chưa có phiên bản ứng dụng nào được công bố. Quản trị FET3D cần cấu hình thêm; trình soạn không tự tạo khả năng. {required ? "Loại này bắt buộc chọn khả năng nên chưa hoàn thiện được." : ""}</span></Alert>;
  else if (!runtime && scope === "infrastructure") guidance = <p className="ops-field-hint">Phiên bản ứng dụng của hạ tầng chưa có trong danh sách. Nhờ quản trị viên kiểm tra.</p>;
  else if (!runtime) guidance = <p className="ops-field-hint">Chọn phiên bản ứng dụng ở tab Kịch bản để xem các khả năng. <Button type="button" variant="quiet" size="sm" onClick={onOpenScenario}>Mở tab Kịch bản</Button></p>;
  else if (options.length === 0 && !required) guidance = <p className="ops-field-hint" data-testid="no-capability">Loại đối tượng này không cần chọn khả năng; ứng dụng tự xử lý.</p>;
  else if (options.length === 0) guidance = <Alert tone="warning" title={`Phiên bản ứng dụng ${runtime.runtimeVersion} chưa có khả năng cho ${KIND_META[kind].lower}`}><span data-testid="no-capability">Phiên bản này chưa hỗ trợ {KIND_META[kind].lower}. Chọn phiên bản khác hoặc nhờ quản trị FET3D bổ sung; trình soạn không tự tạo khả năng.</span></Alert>;

  return <fieldset className="ops-fieldset" data-testid="capability-field">
    <legend>Khả năng trong ứng dụng {required && <StatusBadge tone="warning">Bắt buộc</StatusBadge>}</legend>
    {guidance}
    {runtime && options.length > 0 && <Field label="Khả năng" required={required} error={error}
      hint={(selected && capabilityDescription(selected.id)) ?? "Khả năng quyết định đối tượng hoạt động thế nào trong ứng dụng."}>
      {(props) => <Combobox {...props} data-testid="field-capability" data-selected-value={object.capability?.id} value={object.capability?.id ?? ""} options={choices}
        placeholder="Chọn khả năng…" searchPlaceholder="Tìm khả năng…" groupLabel={KIND_META[kind].label}
        onChange={value => applyCapability(object, options, value, actions, onChosen)} />}
    </Field>}
    {object.capability && !runtime && <p className="ops-field-hint">Đang dùng {capabilityName(object.capability.id)}; chọn phiên bản ứng dụng để kiểm tra.</p>}
    {selected && object.capability && selected.version !== object.capability.version && <div className="ops-stack">
      <Alert tone="warning" title="Phiên bản khả năng khác với ứng dụng">Đối tượng dùng v{object.capability.version}, ứng dụng đang có v{selected.version}.</Alert>
      <div><Button type="button" size="sm" variant="secondary" data-testid="update-capability-version" onClick={() => actions.setCapability(object.index, { id: selected.id, version: selected.version })}>Cập nhật lên v{selected.version}</Button></div>
    </div>}
    {selected && <ParameterFields capability={selected} object={object} objects={objects} issues={issues} actions={actions} />}
    {!selected && !object.capability && Object.keys(object.parameters).length > 0 && <p className="ops-field-hint">Có tham số nhưng chưa chọn khả năng; khi không chọn khả năng thì phải bỏ hết tham số.</p>}
  </fieldset>;
}

function ParameterFields({ capability, object, objects, issues, actions }: { capability: CapabilityOption; object: ObjectView; objects: ObjectView[]; issues: Issue[]; actions: V1Actions }) {
  if (capability.fields.length === 0) return <p className="ops-field-hint" data-testid="no-parameters">Khả năng này không cần điền thêm gì.</p>;
  return <div className="se-form" data-testid="parameter-fields">
    {capability.fields.map((field) => <ParameterInput key={`${object.index}-${capability.id}-${field.name}`} field={field} object={object} objects={objects} issues={issues} actions={actions} />)}
  </div>;
}

function hintOf(field: ParameterField): string | undefined {
  const parts: string[] = [];
  const plain = parameterHint(field.name);
  if (plain) parts.push(plain);
  if (field.minimum !== undefined || field.maximum !== undefined) parts.push(rangeMessage(field));
  if (field.type === "integer") parts.push("Số nguyên.");
  return parts.join(" ") || undefined;
}

/** "bình chữa cháy xách tay", keeping acronyms ("họng nước PCCC"). */
const inSentence = (text: string) => text.charAt(0).toLocaleLowerCase("vi-VN") + text.slice(1);

function ParameterInput({ field, object, objects, issues, actions }: { field: ParameterField; object: ObjectView; objects: ObjectView[]; issues: Issue[]; actions: V1Actions }) {
  const value = object.parameters[field.name];
  const error = messageAt(issues, `$.objects[${object.index}].parameters.${field.name}`);
  // Once this required value is set (and valid), it can be copied to the other objects of the same kind that still lack it.
  // Nothing is pre-filled: the fire-safety expert reviews these values, so the author copies them on purpose.
  const peers = field.required && value !== undefined && !error ? emptyParameterPeers(objects, object.index, field.name) : [];
  const bulk = peers.length > 0 && value !== undefined && object.capability
    ? <div><Button type="button" variant="quiet" size="sm" data-testid={`param-${field.name}-copy`} onClick={() => actions.setParameterMany(peers, field.name, value)}>
      Áp dụng cho {peers.length} {inSentence(capabilityName(object.capability.id))} còn trống
    </Button></div>
    : null;
  return <>{parameterControl(field, object, value, error, actions)}{bulk}</>;
}

function parameterControl(field: ParameterField, object: ObjectView, value: ObjectView["parameters"][string], error: string | undefined, actions: V1Actions) {
  const set = (next: Parameters<V1Actions["setParameter"]>[2], typing: boolean) => actions.setParameter(object.index, field.name, next, typing);
  const label = field.required ? parameterLabel(field.name) : `${parameterLabel(field.name)} (tùy chọn)`;

  if (field.enum) {
    const index = field.enum.findIndex((option) => option === value);
    return <Field label={label} required={field.required} error={error} hint={hintOf(field)}>
      {(props) => <Select {...props} data-testid={`param-${field.name}`} value={index >= 0 ? String(index) : ""} onChange={(event) => set(event.target.value === "" ? undefined : field.enum?.[Number(event.target.value)], false)}>
        <option value="">Chọn…</option>
        {value !== undefined && index < 0 && <option value="" disabled>{parameterOptionLabel(value)} (không có trong danh sách)</option>}
        {field.enum?.map((option, i) => <option key={i} value={String(i)}>{parameterOptionLabel(option)}</option>)}
      </Select>}
    </Field>;
  }
  if (field.type === "boolean") {
    return <Field label={label} required={field.required} error={error} hint={hintOf(field)}>
      {(props) => <Select {...props} data-testid={`param-${field.name}`} value={typeof value === "boolean" ? String(value) : ""} onChange={(event) => set(event.target.value === "" ? undefined : event.target.value === "true", false)}>
        <option value="">Chọn…</option>
        <option value="true">Có</option>
        <option value="false">Không</option>
      </Select>}
    </Field>;
  }
  if (field.type === "string") {
    return <TextField label={label} required={field.required} error={error} hint={hintOf(field)} maxLength={field.maxLength} value={typeof value === "string" ? value : ""} data-testid={`param-${field.name}`}
      onCommit={(text) => set(text === "" ? undefined : text, true)} />;
  }
  return <NumberField label={label} required={field.required} error={error} hint={hintOf(field)} value={typeof value === "number" ? value : undefined} data-testid={`param-${field.name}`}
    onCommit={(number) => set(number, true)} />;
}
