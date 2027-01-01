import { formatNumber } from "./format";

export const LEARNER_COUNT_RULE = "Mỗi công trình tính riêng. Mỗi tài khoản được tính khi bắt đầu bài tập trực tuyến đầu tiên. Trong thời hạn gói, học lại hoặc đổi bài không tính thêm.";

export function learnerLimitText(limit: number | null | undefined, months: number, upgrade = false) {
  if (limit == null) return "Chưa xác định giới hạn học viên";
  const count = formatNumber(limit);
  return upgrade
    ? `Giới hạn đề xuất sau nâng cấp: ${count} học viên`
    : `Tối đa ${count} học viên trong cả ${months} tháng`;
}

/** Flag explicit term conflicts without modifying catalog data or issued quotes. */
export function conflictingPackageTerm(name: string, months: number) {
  if (months !== 6 && months !== 12) return false;
  const match = name.toLocaleLowerCase("vi").match(/(?:^|[^\p{L}\d])(\d+|một|sáu|mười hai)\s+tháng(?![\p{L}\d])/u);
  if (!match) return false;
  const words: Record<string, number> = { "một": 1, "sáu": 6, "mười hai": 12 };
  return (words[match[1]] ?? Number(match[1])) !== months;
}
