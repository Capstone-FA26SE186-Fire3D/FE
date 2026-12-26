import { inventoryLabels, workerInventory } from "../ifc-inventory";
import type { RevisionIssue } from "../types";

export function IfcInventoryPanel({ issues, revisionId, attemptId }: { issues: RevisionIssue[]; revisionId: string; attemptId?: string | null }) {
  const inventory = workerInventory(issues, revisionId, attemptId);
  if (!inventory) return null;
  return <details className="bd-compare" data-testid="worker-inventory">
    <summary>Thống kê chi tiết tệp IFC</summary>
    <div className="ops-stack">
      <p className="ops-field-hint">Thống kê từ toàn bộ tệp. Cửa và không gian chưa phải lối thoát đã xác nhận.</p>
      <dl className="ops-form-grid">{Object.entries(inventoryLabels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{inventory.counts[key as keyof typeof inventoryLabels].toLocaleString("vi-VN")}</dd></div>)}</dl>
      {Object.entries(inventory.lists).map(([key, list]) => !list.complete && <p role="status" key={key}>Danh sách {key === "spaces" ? "không gian" : "điểm kết nối"} chưa đầy đủ: {list.emittedCount}/{list.sourceCount}, giới hạn {list.limit}. Tổng thống kê lấy từ toàn bộ nguồn IFC.</p>)}
      <p className="ops-field-hint">Thiếu hình học: {inventory.mapping.missingGeometryCount ?? "Chưa xác định"} · thiếu ánh xạ ngữ nghĩa: {inventory.mapping.missingSemanticCount ?? "Chưa xác định"}. Cầu thang và vế thang được đếm riêng; chỉ gộp theo quan hệ IFC tường minh.</p>
      <p className="ops-field-hint">Mã thống kê · {inventory.schemaVersion} · Bản IFC {revisionId}{attemptId ? ` · Lượt xử lý ${attemptId}` : ""}</p>
    </div>
  </details>;
}
