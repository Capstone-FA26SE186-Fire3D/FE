/** Local suggestion only. The user's choice always determines the submitted operation. */
export type OrgIntent = "Answer" | "ScenarioDraft";

export const fold = (text: string) =>
  text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/\s+/g, " ").trim();

// A verb of making plus a scenario/drill noun: "tạo kịch bản", "đề xuất bài diễn tập", "soạn tình huống cháy"…
const MAKE = /\b(tao|soan|lap|de xuat|thiet ke|xay dung|viet|goi y)( giup| cho)?( (toi|minh|em))?( (mot|1|cac|vai))? (kich ban|bai (tap|dien tap|huan luyen)|tinh huong|ban nhap|scenario|draft)\b/;
const QUESTION = /\b(nhu nao|the nao|ra sao|la gi|tai sao|vi sao|bao nhieu|bao lau|co nen|co duoc|co phai|lam sao|o dau|khi nao|cach nao|nghia la|giai thich|khac nhau|khac gi|huong dan cach|cach (tao|soan|viet|lap)|quy trinh|cac buoc)\b/;
const NEGATED = /\b(dung|khong|khoi|chua)( can| muon| phai| duoc)? (tao|soan|lap|de xuat|thiet ke|xay dung|viet|goi y)\b/;

/** Only explicit requests for existing scenario templates. Never infer this from page state or previous messages. */
export function asksForTemplates(text: string): boolean {
  const t = fold(text);
  if (/(?:^|\s)(?:màu|máu|mau sắc|mẫu số)(?:\s|[?.!]|$)/iu.test(text)) return false;
  if (/\b(khong|ko|k|khoi|chang|mien|dung (tim|goi y|de xuat|cho|dua|hien|chon|lay)|chua (can|muon))\b/.test(t.replace(/\b(khong|ko|k)\b[?.!]*$/, ""))) return false;
  if (/\b(tao|soan|viet|lap|sua|huong dan|cach|lam sao|la gi|o dau|giai thich|tieu chi|cham diem|thiet bi|bieu mau|pc06|mau sac|vi du|phan tich|so sanh|tai sao|vi sao)\b/.test(t)) return false;
  const request = /\b(goi y|de xuat|gioi thieu|tim|cho (xem|toi|minh|em)|liet ke|xem|xin)\b/;
  const topic = /\b(kich ban mau|mau kich ban|tinh huong mau|mau tinh huong|template)\b/;
  const short = /\bmau(?:[?.!]*$| (cho|phu hop|trong gio|ngoai gio|tu thu vien|co san|nao|khong|ko|k)\b)/;
  if (!topic.test(t) && !short.test(t)) return false;
  return request.test(t) || /\b(mau|mau kich ban|mau tinh huong) nao\b/.test(t) ||
    (/\bco (san )?(mau|kich ban mau|tinh huong mau)\b/.test(t) && /\b(khong|ko|k)\b[?.!]*$/.test(t));
}

export function detectOrgIntent(text: string): OrgIntent | null {
  const t = fold(text);
  if (!t) return null;
  if (asksForTemplates(text)) return "Answer";
  if (QUESTION.test(t)) return "Answer";
  if (NEGATED.test(t)) return null;
  if (MAKE.test(t)) return "ScenarioDraft";
  if (t.endsWith("?") || /\b(quy dinh|quy chuan|tieu chuan)\b/.test(t)) return "Answer";
  return null;
}
