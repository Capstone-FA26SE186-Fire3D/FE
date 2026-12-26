"use client";

import { Check, ChevronDown, Eye, EyeOff, Layers } from "lucide-react";

import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

import type { LayerInfo } from "../../scene/preview-model";
import { KIND_META, OBJECT_KINDS, type ObjectKind } from "../../v1/contract";
import type { FloorV1 } from "../../v1/geometry";

const ALL = "all";
const fmt = (value: number) => (Math.round(value * 100) / 100).toString();

/** Vietnamese names for the IFC element types the model splits into layers; a type not listed is "Bộ phận khác", never its IFC name. */
const IFC_NAMES: Record<string, string> = {
  ifcwall: "Tường", ifcwallstandardcase: "Tường", ifccurtainwall: "Vách kính", ifcdoor: "Cửa đi", ifcwindow: "Cửa sổ",
  ifcslab: "Sàn", ifcroof: "Mái", ifcstair: "Cầu thang", ifcstairflight: "Vế cầu thang", ifcramp: "Dốc", ifcrampflight: "Vế dốc", ifcrailing: "Lan can",
  ifccolumn: "Cột", ifcbeam: "Dầm", ifcmember: "Thanh", ifcplate: "Tấm", ifccovering: "Ốp, trần", ifcspace: "Phòng",
  ifcfurnishingelement: "Nội thất", ifcfurniture: "Nội thất", ifcsystemfurnitureelement: "Nội thất", ifcbuildingelementproxy: "Bộ phận khác", ifcopeningelement: "Lỗ mở",
  ifcflowterminal: "Thiết bị kỹ thuật", ifcflowsegment: "Ống, máng", ifcflowfitting: "Phụ kiện ống", ifcflowcontroller: "Van, công tắc",
  ifcdistributionelement: "Thiết bị kỹ thuật", ifcdistributionflowelement: "Thiết bị kỹ thuật", ifcenergyconversiondevice: "Thiết bị kỹ thuật",
  ifclightfixture: "Đèn", ifclamp: "Đèn", ifcsanitaryterminal: "Thiết bị vệ sinh", ifcfiresuppressionterminal: "Thiết bị chữa cháy", ifcalarm: "Thiết bị báo cháy",
  ifcelectricappliance: "Thiết bị điện", ifctransportelement: "Thang máy", ifcfooting: "Móng", ifcpile: "Cọc", ifcchimney: "Ống khói",
  ifcshadingdevice: "Tấm che nắng", ifcbuildingelementpart: "Bộ phận khác", ifcsite: "Khu đất",
};

function labelIfcLayers(layers: LayerInfo[]) {
  const named = layers.map((layer) => ({ key: layer.key, label: IFC_NAMES[layer.label.toLowerCase()] ?? "Bộ phận khác" }));
  // Two IFC types with one Vietnamese name (IfcWall, IfcWallStandardCase) stay apart by a number, not by their IFC name.
  const seen = new Map<string, number>();
  return named.map((item) => {
    const n = (seen.get(item.label) ?? 0) + 1;
    seen.set(item.label, n);
    return n > 1 ? { ...item, label: `${item.label} (${n})` } : item;
  });
}

/** The storey being edited, chosen on the viewport itself. */
export function FloorPicker({ floors, floorNames, activeFloor, onFloor, oneFloor, emptyNote }: {
  floors: FloorV1[];
  /** Display name per floor id (Tầng trệt, Tầng 1, Hầm 1); the IFC name stays as a tooltip. */
  floorNames: ReadonlyMap<string, string>;
  activeFloor: string | null;
  onFloor: (id: string | null) => void;
  /** The 2D plan shows one storey at a time. */
  oneFloor: boolean;
  emptyNote: string | null;
}) {
  if (floors.length === 0) return <button type="button" className="se-float se-floor-pick" disabled data-testid="floors-empty" title={emptyNote ?? "Cần mô hình 3D hợp lệ"}>Chưa có tầng</button>;
  const nameOf = (floor: FloorV1) => floorNames.get(floor.id) ?? floor.name;
  const active = floors.find((floor) => floor.id === activeFloor);
  const label = active ? nameOf(active) : "Tất cả tầng";
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="se-float se-floor-pick" data-testid="active-floor" aria-label={`Tầng đang soạn: ${label}`} title={active?.name}><span>{label}</span><ChevronDown size={16} aria-hidden="true" /></button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" aria-label="Chọn tầng">
      <DropdownMenuRadioGroup value={activeFloor ?? ALL} onValueChange={(value) => onFloor(value === ALL ? null : value)}>
        <DropdownMenuRadioItem value={ALL} disabled={oneFloor}><span><span>Tất cả tầng</span>{oneFloor && <small>Mặt bằng 2D xem từng tầng một</small>}</span>{!active && <Check size={16} aria-hidden="true" />}</DropdownMenuRadioItem>
        {[...floors].sort((a, b) => a.elevationMeters - b.elevationMeters).map((floor) => <DropdownMenuRadioItem key={floor.id} value={floor.id} title={floor.name}>
          <span><span>{nameOf(floor)}</span><small>Cao độ {fmt(floor.elevationMeters)} m</small></span>{floor === active && <Check size={16} aria-hidden="true" />}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** Shows or hides kinds of objects and IFC layers; the last button of the viewport rail. */
export function LayerPicker({ layers, visibility, onLayer, modelVisible, kinds = OBJECT_KINDS }: {
  layers: LayerInfo[];
  visibility: Record<string, boolean>;
  onLayer: (key: string, visible: boolean) => void;
  modelVisible: boolean;
  kinds?: readonly ObjectKind[];
}) {
  const hidden = [...kinds, ...layers.map((layer) => layer.key)].filter((key) => visibility[key] === false).length;
  const toggle = (key: string, label: string) => {
    const visible = visibility[key] !== false;
    return <li key={key}>
      <button type="button" className="se-layer-chip" aria-pressed={visible} onClick={() => onLayer(key, !visible)} title={`${visible ? "Ẩn" : "Hiện"} lớp ${label}`}>
        {visible ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}<span>{label}</span>
      </button>
    </li>;
  };
  const label = hidden > 0 ? `Lớp hiển thị, ${hidden} lớp đang ẩn` : "Lớp hiển thị";
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" className="se-float-btn" data-testid="layers" data-on={hidden > 0 || undefined} aria-label={label} title={label}><Layers size={18} strokeWidth={1.75} aria-hidden="true" /></button>
    </PopoverTrigger>
    <PopoverContent side="left" align="end" className="se-layers" aria-label="Lớp hiển thị">
      <h3>Đối tượng</h3>
      <ul className="se-layer-chips">{kinds.map((kind) => toggle(kind, KIND_META[kind].plural))}</ul>
      {!modelVisible ? <p>Bấm biểu tượng mắt để hiện lại mô hình công trình.</p> : layers.length > 0 && <>
        <h3>Mô hình công trình</h3>
        <ul className="se-layer-chips">{labelIfcLayers(layers).map((layer) => toggle(layer.key, layer.label))}</ul>
      </>}
    </PopoverContent>
  </Popover>;
}
