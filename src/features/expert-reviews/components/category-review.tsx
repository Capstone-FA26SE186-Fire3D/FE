import { ExternalLink } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { ruleRows, safeSourceUrl, type RuleRow } from "@/features/buildings/category-form-model";

import type { CategoryReviewContent } from "../api";

export type CategoryCheckRow = RuleRow & { current: string | null };

/** What the expert compares with the source document, one line per value. */
export function categoryCheckRows(content: CategoryReviewContent): CategoryCheckRow[] {
  const current = content.current ? ruleRows(content.current) : null;
  return [
    { key: "label", label: "Tên loại công trình", value: content.label, current: null },
    ...ruleRows(content.proposed).map((row) => ({ ...row, current: current?.find((item) => item.key === row.key)?.value ?? null })),
  ];
}

/**
 * The proposed category against the source document and, for a change, against the rules in force. The ticks only remind
 * the expert to check every line before approving; they are not sent to the server and are no proof of the check.
 */
export function CategoryReview({ content, checked, onToggle, canCheck }: { content: CategoryReviewContent; checked: ReadonlySet<string>; onToggle: (key: string) => void; canCheck: boolean }) {
  const rows = categoryCheckRows(content);
  const source = safeSourceUrl(content.proposed.legal.sourceUrl);
  return <section className="ops-stack" aria-label="Đối chiếu loại công trình" data-testid="category-review">
    {content.current && <Alert tone={content.affectedBuildings > 0 ? "warning" : "info"} title="Thay quy định đang dùng">{content.affectedBuildings > 0
      ? `Nếu duyệt, ${content.affectedBuildings.toLocaleString("vi-VN")} công trình sẽ đổi nhóm nguy cơ. Hồ sơ đã xác nhận giữ nguyên nhóm cũ.`
      : "Không có công trình nào đổi nhóm nguy cơ."}</Alert>}
    <ul className="rev-check">
      {rows.map((row) => {
        const changed = row.current !== null && row.current !== row.value;
        const text = <>
          <span className="rev-check-label">{row.label}</span>
          <span className="rev-check-value">{row.value}{changed && <small>Đang dùng: {row.current}</small>}</span>
        </>;
        return <li key={row.key} data-changed={changed || undefined}>
          {canCheck
            ? <label><input type="checkbox" className="ops-check" checked={checked.has(row.key)} onChange={() => onToggle(row.key)} />{text}</label>
            : <div>{text}</div>}
          {row.key === "sourceUrl" && (source
            ? <a href={source} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden="true" />Mở văn bản gốc</a>
            : <span className="rev-check-bad">Đường dẫn không mở được an toàn.</span>)}
        </li>;
      })}
    </ul>
  </section>;
}
