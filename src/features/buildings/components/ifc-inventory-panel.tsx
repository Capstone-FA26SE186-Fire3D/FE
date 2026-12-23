import { inventoryLabels, workerInventory } from "../ifc-inventory";
import type { RevisionIssue } from "../types";

export function IfcInventoryPanel({ issues, revisionId, attemptId }: { issues: RevisionIssue[]; revisionId: string; attemptId?: string | null }) {
  const inventory = workerInventory(issues, revisionId, attemptId);
  return <section className="ops-stack" aria-label="Thống kê IFC từ máy chủ" data-testid="worker-inventory">
    <strong>Kết quả đọc IFC trên máy chủ</strong>
    {!inventory ? <p className="ops-muted">Chưa có thống kê nguồn phiên bản mới cho lượt xử lý này. Tổng số chưa xác định.</p> : <>
      <p className="ops-field-hint">Nguồn: worker · {inventory.schemaVersion} · revision {revisionId}{attemptId ? ` · lượt ${attemptId}` : ""}. Cửa và không gian chưa phải lối thoát đã xác nhận.</p>
      <dl className="ops-form-grid">{Object.entries(inventoryLabels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{inventory.counts[key as keyof typeof inventoryLabels].toLocaleString("vi-VN")}</dd></div>)}</dl>
      {Object.entries(inventory.lists).map(([key, list]) => !list.complete && <p role="status" key={key}>Danh sách {key === "spaces" ? "không gian" : "điểm kết nối"} chưa đầy đủ: {list.emittedCount}/{list.sourceCount}, giới hạn {list.limit}. Tổng thống kê lấy từ toàn bộ nguồn IFC.</p>)}
      <p className="ops-field-hint">Thiếu hình học: {inventory.mapping.missingGeometryCount ?? "Chưa xác định"} · thiếu ánh xạ ngữ nghĩa: {inventory.mapping.missingSemanticCount ?? "Chưa xác định"}. Cầu thang và vế thang được đếm riêng; chỉ gộp theo quan hệ IFC tường minh.</p>
    </>}
  </section>;
}
