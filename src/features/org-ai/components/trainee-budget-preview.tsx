"use client";

import { useState } from "react";
import { Field, Input, Select } from "@/components/ui/field";
import { formatVnd } from "@/features/billing/format";
import { TRAINEE_TOKEN_SUGGESTION, traineeBudget, traineeDemand } from "../trainee-budget";
import styles from "../org-ai.module.css";

const whole = (value: string) => /^\d+$/.test(value.trim()) ? Number(value) : NaN;

/** Local what-if values only. No pricing or revenue fields belong to the policy creation API. */
export function TraineeBudgetPreview() {
  const [learners, setLearners] = useState("1000");
  const [days, setDays] = useState("30");
  const [tokens, setTokens] = useState(String(TRAINEE_TOKEN_SUGGESTION));
  const [mode, setMode] = useState<"service" | "test">("service");
  const [revenue, setRevenue] = useState("");
  const [platform, setPlatform] = useState("");
  const [testBudget, setTestBudget] = useState("");
  const source = mode === "service" ? revenue : testBudget;
  const budget = traineeBudget(mode, source, platform);
  const estimate = traineeDemand({
    activeLearners: whole(learners), activeDays: whole(days), tokensPerLearnerDay: whole(tokens),
  });
  return <details className={styles.budget} data-testid="trainee-budget">
    <summary>Dự toán chi phí AI miễn phí cho học viên</summary>
    <div className={styles.stack}>
      <p className={styles.dim}>Nhập số người thực sự hỏi AI mỗi ngày. Các số liệu chỉ dùng để tính thử trên máy và không thay đổi chính sách.</p>
      <div className={styles.grid2}>
        <Field label="Học viên dùng AI mỗi ngày">{(p) => <Input {...p} inputMode="numeric" value={learners} onChange={(e) => setLearners(e.target.value)} />}</Field>
        <Field label="Số ngày sử dụng trong tháng">{(p) => <Input {...p} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}</Field>
        <Field label="Token trung bình mỗi người mỗi ngày">{(p) => <Input {...p} inputMode="numeric" value={tokens} onChange={(e) => setTokens(e.target.value)} />}</Field>
        <Field label="Nguồn ngân sách">{(p) => <Select {...p} value={mode} onChange={(e) => setMode(e.target.value === "test" ? "test" : "service")}>
          <option value="service">5% doanh thu dịch vụ</option>
          <option value="test">Quỹ thử nghiệm riêng</option>
        </Select>}</Field>
        {mode === "service" ? <>
          <Field label="Doanh thu dịch vụ phân bổ tháng này (VND)" hint="Doanh thu thuần của tổ chức, loại trừ tiền nạp AI và giao dịch thử.">{(p) => <Input {...p} inputMode="numeric" value={revenue} onChange={(e) => setRevenue(e.target.value)} />}</Field>
          <Field label="Quỹ toàn hệ thống còn khả dụng (VND)" hint="Để trống nếu chỉ so với trần 5% của tổ chức.">{(p) => <Input {...p} inputMode="numeric" value={platform} onChange={(e) => setPlatform(e.target.value)} />}</Field>
        </> : <Field label="Ngân sách thử nghiệm tháng này (VND)">{(p) => <Input {...p} inputMode="numeric" value={testBudget} onChange={(e) => setTestBudget(e.target.value)} />}</Field>}
      </div>
      <div role="status" data-testid="trainee-costs">
        {estimate ? <dl className={styles.meta}>
          <dt>Một ngày</dt><dd>{formatVnd(estimate.daily.typical)} – {formatVnd(estimate.daily.heavy)}</dd>
          <dt>Cả tháng</dt><dd><strong>{formatVnd(estimate.monthly.typical)} – {formatVnd(estimate.monthly.heavy)}</strong></dd>
          {budget !== null && <>
            <dt>Trần dự toán</dt><dd>{formatVnd(budget)}</dd>
            <dt>Khi dùng nặng</dt><dd>{estimate.monthly.heavy > budget
              ? `Vượt quỹ ${formatVnd(estimate.monthly.heavy - budget)}`
              : `Còn ${formatVnd(budget - estimate.monthly.heavy)}`}</dd>
          </>}
        </dl> : <p>Nhập số nguyên dương hợp lệ, từ 1 đến 31 ngày và tối đa 100 triệu token mỗi người mỗi ngày.</p>}
        {budget === null && (source.trim() || (mode === "service" && platform.trim())) && <p>Nhập số tiền nguyên không âm và điền nguồn ngân sách để so sánh.</p>}
      </div>
      <p className={styles.dim}>Ước tính trước khi áp trần chi tiêu, gồm dự phòng cho hai mức sử dụng thường và nặng. Xem giả định tại Dịch vụ và thanh toán → Chính sách hạn mức.</p>
    </div>
  </details>;
}
