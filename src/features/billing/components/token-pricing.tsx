import { Button } from "@/components/ui/button";
import { formatNumber, formatVnd } from "../format";
import { includedTokens, TOKEN_TOP_UPS, tokenCosts, topUpEstimate } from "../token-pricing";

function CostAssumptions() {
  return <p className="bill-muted">
    Mô phỏng khi dùng hết token theo giá Gemini 3.6 Flash từ 01/01/2027, quy đổi 27.000 đ/USD.
    Mỗi triệu token đầu vào giá 1,5 USD, đầu ra 7,5 USD. Dự phòng thêm 20% chi phí mô hình.
    Mức thường giả định 20% đầu ra và dự phòng 10.000 đ cho công cụ ngoài mỗi triệu token.
    Mức nặng là 40% và 40.000 đ. Khoản dự phòng này chỉ dùng để lập ngân sách.
    Ngữ cảnh và lịch sử thực gửi đã nằm trong token đầu vào. Đọc dữ liệu trực tiếp từ hệ thống không phát sinh phí MCP.
    Chưa tính thuế, chi phí cố định, thanh toán và chênh lệch giá của cổng AI.
  </p>;
}

export function TokenPricingGuide() {
  return <details className="bill-pricing">
    <summary>Giá nạp token và lãi gộp ước tính sau dự phòng</summary>
    <div className="bill-pricing-grid">
      {TOKEN_TOP_UPS.map(({ tokens, amount }) => {
        const cost = tokenCosts(tokens);
        return <dl key={tokens} className="bill-totals">
          <div><dt>{formatNumber(tokens)} token</dt><dd><strong>{formatVnd(amount)}</strong></dd></div>
          <div><dt>Lãi khi dùng thường</dt><dd>{formatVnd(amount - cost.typical)}</dd></div>
          <div><dt>Lãi khi dùng nặng</dt><dd>{formatVnd(amount - cost.heavy)}</dd></div>
        </dl>;
      })}
    </div>
    <p className="bill-muted">Giá gợi ý trước thuế. Mỗi công trình được đề xuất {formatNumber(includedTokens("6"))} token cho cả kỳ 6 tháng hoặc {formatNumber(includedTokens("12"))} token cho cả kỳ 12 tháng. Quản trị viên chọn số lượng và giá khi lập báo giá.</p>
    <CostAssumptions />
  </details>;
}

export function TokenTopUpSuggestions({ quantity, amount, onPick }: {
  quantity: string; amount: string; onPick: (tokens: number, price: number) => void;
}) {
  const margin = topUpEstimate("tokens", quantity, amount);
  return <div className="bill-pricing" data-testid="token-top-ups">
    <p className="bill-muted">Chọn để điền số token và giá trước thuế. Bạn có thể sửa trước khi phát hành.</p>
    <div className="bill-pricing-options">
      {TOKEN_TOP_UPS.map((tier) => <Button key={tier.tokens} type="button" size="sm" variant="secondary"
        onClick={() => onPick(tier.tokens, tier.amount)}>{formatNumber(tier.tokens)} token · {formatVnd(tier.amount)}</Button>)}
    </div>
    {margin && <p className="bill-muted" role="status">
      Lãi gộp dự kiến khi dùng hết hạn mức, đã tính dự phòng · Thường {formatVnd(margin.typical)} · Nặng {formatVnd(margin.heavy)}
      {margin.heavy < 0 && <strong className="bill-pricing-loss"> Có thể lỗ khi dùng nặng.</strong>}
    </p>}
    <details><summary>Giả định chi phí</summary><CostAssumptions /></details>
  </div>;
}
