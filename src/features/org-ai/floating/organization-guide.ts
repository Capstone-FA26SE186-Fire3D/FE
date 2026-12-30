import { routes } from "@/configs/routes";

type Guide = {
  kind: "answer" | "draft" | "help";
  title: string;
  tip: string;
  questions: string[];
};

const billing: Guide = {
  kind: "help", title: "Dịch vụ và thanh toán",
  tip: "Mở Dịch vụ theo công trình để xem thời hạn. Trong Báo giá và thanh toán, chọn đúng báo giá để kiểm tra trạng thái giao dịch. Nếu trạng thái chưa cập nhật, hãy kiểm tra lại trước khi thanh toán lần nữa.",
  questions: [],
};
const infrastructure: Guide = {
  kind: "answer", title: "Hạ tầng PCCC",
  tip: "Đối chiếu từng tầng với mô hình trước khi gửi thẩm định. Khi soạn kịch bản, bạn dùng lại thiết bị cố định của bản hạ tầng đã khóa.",
  questions: ["Điểm tập kết khác lối thoát nạn thế nào?", "Thiết bị báo cháy có vai trò gì?"],
};
const scenarios: Guide = {
  kind: "draft", title: "Kịch bản",
  tip: "Chọn Đề xuất kịch bản để soạn theo công trình. Bạn có thể xem lại và chọn từng phần trước khi áp dụng.",
  questions: ["Giả định tình huống gồm những gì?", "Mục tiêu luyện tập nên mô tả điều gì?"],
};

export const draftPrompts = [
  "Đề xuất kịch bản trong giờ cho nhân viên, nêu rõ mục tiêu luyện tập.",
  "Đề xuất kịch bản ngoài giờ, nêu rõ giả định và những thông tin cần xác nhận.",
];

/** Only map navigation to local copy. Never forward URL parameters or page data to the model. */
export function organizationGuide(path: string, tab: string, sub: string): Guide {
  if (path === routes.workspaceBilling || path === routes.workspaceBillingReturn) return billing;
  if (path === routes.workspaceAnalytics) return {
    kind: "help", title: "Đọc báo cáo",
    tip: "Chọn Huấn luyện để xem kết quả, Vận hành để theo dõi hoạt động hoặc Nhật ký luyện tập để xem từng lượt. Khi so sánh tỷ lệ đạt, hãy kiểm tra khoảng thời gian và tách các lượt không chấm điểm.",
    questions: [],
  };
  if (path === routes.workspaceAi) return {
    kind: "answer", title: "Trợ lý tổ chức",
    tip: "Hỏi về kiến thức PCCC hoặc xem lại đề xuất đã lưu. Để tạo đề xuất mới, chọn công trình rồi mở tab Kịch bản.",
    questions: scenarios.questions,
  };
  if (path === routes.workspaceBuildings) return {
    kind: "answer", title: "Tạo công trình",
    tip: "Chọn loại công trình và khai báo thông tin cơ sở. Sau khi tạo, mở tab IFC để tải mô hình.",
    questions: ["Thông tin cơ sở dùng để làm gì?", "Mô hình IFC chứa thông tin gì?"],
  };
  if (path === routes.workspaceLibrary) return {
    kind: "answer", title: "Thư viện mẫu",
    tip: "Chọn mẫu theo loại công trình và khung giờ. Bạn có thể dùng một mẫu phù hợp hoặc tự soạn ở tab Kịch bản.",
    questions: ["Cần lưu ý gì khi điều chỉnh tình huống mẫu?"],
  };
  if (path === routes.workspaceIfc) return {
    kind: "answer", title: "Quét mô hình IFC",
    tip: "Đối chiếu tầng và cấu kiện sau khi quét. Để tải tệp cho một công trình, mở tab IFC của công trình đó.",
    questions: ["IFC và BIM khác nhau thế nào?"],
  };
  if (path.startsWith(routes.workspaceBuildings + "/")) {
    const [, section, item] = path.slice(routes.workspaceBuildings.length + 1).split("/");
    if (section === "infrastructure") return infrastructure;
    if (section === "scenarios" && item) return scenarios;
    if (tab === "services") return billing;
    if (tab === "ifc") {
      if (sub === "infrastructure" || sub === "equipment") return infrastructure;
      return {
        kind: "answer", title: "Mô hình IFC",
        tip: "Xem trạng thái xử lý trong Tiến trình. Khi mô hình sẵn sàng, mở Xem trước 3D rồi kiểm tra Thiết bị và Hạ tầng PCCC.",
        questions: ["Tầng và phòng được mô tả thế nào trong IFC?"],
      };
    }
    if (tab === "access" || tab === "qr") return {
      kind: "answer", title: "Truy cập công trình",
      tip: "Mã QR mở công trình. Với công trình riêng tư, học viên vẫn cần quyền tham gia. Không gửi mã tham gia vào hội thoại.",
      questions: [],
    };
    if (tab === "scenarios" || (section === "scenarios" && tab !== "journey" && tab !== "overview")) return scenarios;
    return {
      kind: "answer", title: "Hành trình công trình",
      tip: "Kiểm tra mô hình ở tab IFC. Khi hạ tầng đã được thẩm định đạt, mở tab Kịch bản để soạn hoặc nhờ AI đề xuất.",
      questions: ["Hạ tầng PCCC gồm những gì?"],
    };
  }
  return {
    kind: "answer", title: path === routes.workspaceProfile ? "Hồ sơ" : "Hỗ trợ tổ chức",
    tip: "Bạn có thể hỏi về kiến thức PCCC. Để được hỗ trợ về tài khoản, hãy dùng mục Hỗ trợ. Không gửi mật khẩu hoặc mã xác thực.",
    questions: [],
  };
}
