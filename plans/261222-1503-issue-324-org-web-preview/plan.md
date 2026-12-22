---
title: "FE #324 • Chơi thử 2D trong lúc dựng gói Android"
description: "Organization thử đường đi trên web bằng cùng mô hình và kịch bản với bản 3D."
status: pending
priority: P1
effort: "5–8 ngày công, ước tính trước khi thử IFC"
issue: 324
branch: plan/issue-324-org-web-preview
tags: [frontend, organization, ifc, playtest]
blockedBy: []
blocks: []
created: 2026-12-22
---

# Một lần dựng gói, hai luồng xử lý

[FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324) · [Mốc develop đã kiểm tra](https://github.com/Capstone-FA26SE186-Fire3D/FE/commit/4b56656adb01c809e0f092a5d4ecfbcff9602528) · [Bản trực quan](./plan.html)

Organization bấm **Dựng gói**. Khi BE nhận yêu cầu Android, trang Dựng gói bắt đầu tạo bản 2D ngay trong trình duyệt. Org có thể điều khiển nhân vật khi Unity vẫn đang chạy. Học viên chỉ nhận 3D qua quy trình duyệt và phát hành hiện hữu.

## Quyết định kiến trúc

- FE dùng Web Worker, HTML Canvas và GLB đã sinh từ IFC. Đọc đúng snapshot qua quyền editor hiện có. Không tạo job thứ hai trên hàng đợi Android, không tái biên dịch game theo từng tòa nhà.
- Bản thử chỉ sống trong bộ nhớ tab. Rời trang thì hủy. Mở lại khi job còn chạy sẽ dựng lại. Chỉ bắt đầu lượt chơi trong lúc 3D chờ hoặc đang dựng. Cho kết thúc lượt đã mở khi 3D hoàn tất.
- Đánh đổi là máy Org phải tải và xử lý mô hình. Nếu thử trên IFC thực vượt giới hạn, tạm dừng hỗ trợ mẫu đó và đánh giá trích xuất bản đồ ở IFC worker trong issue riêng.
- Giữ nguyên API, DB, Unity, Mobile, QR, quota, điểm và điều kiện xuất bản. Không sinh link HTML công khai, không mô phỏng động lực học khói, NPC hoặc thay thế kiểm định an toàn.

## Phases

| # | Phạm vi | Phụ thuộc | Dự kiến |
|---|---|---|---|
| 1 | [Quyền và phiên bản](./phase-01-start.md) | FE develop | 1 ngày |
| 2 | [Bản đồ từ hình học IFC](./phase-02-map.md) | 1 | 2–3 ngày |
| 3 | [Trò chơi và màn Dựng gói](./phase-03-play.md) | 1, 2 | 1–2 ngày |
| 4 | [Kiểm thử và nghiệm thu](./phase-04-verification.md) | 1, 2, 3 | 1–2 ngày |

## Điều kiện hoàn thành

- [ ] Một lần bấm tạo đúng một yêu cầu Android và có thể chơi 2D khi Unity còn chạy.
- [ ] Xác minh hai công trình, có một mẫu ba tầng. Không dùng bản đồ mẫu thay dữ liệu lỗi.
- [ ] Đổi tài khoản, phiên bản, tổ chức và lỗi tải không làm lộ dữ liệu hoặc thay đổi kết quả 3D.
- [ ] Có số đo trên IFC thật và bằng chứng Android vẫn qua quy trình cũ.

## Phạm vi đã xác nhận

Người dùng chọn A ngày 22/12/2026. Không còn câu hỏi nghiệp vụ chặn việc lập kế hoạch. Cần xác minh cấu trúc GLB, quyền tải và độ chính xác của lối nối trên hai IFC thật trước nghiệm thu. Bản thử tách biệt trên nguồn local cũ chỉ phục vụ kiểm chứng kỹ thuật.

## Red Team Review

Ba lượt rà soát độc lập ghi nhận năm rủi ro riêng biệt, gồm bốn mức cao và một mức trung bình. Đã đưa cả năm vào tiêu chí kiểm thử.

| Rủi ro | Xử lý | Bước |
|---|---|---|
| Thu hồi quyền khi đang chơi | Hủy cả lượt đang mở khi nhận tín hiệu mất quyền | 1, 4 |
| Tải file vượt bộ nhớ | Đếm byte theo luồng, giới hạn thời gian và chuyển bộ đệm | 1, 4 |
| Cùng GLB nhưng sai kịch bản | Đối chiếu ID và thử hai snapshot khác nhau | 1 |
| Android kết thúc giữa lượt | Tách quyền bắt đầu và vòng đời lượt hiện tại | 3, 4 |
| 2D luôn sẵn sàng quá muộn | So sánh thời điểm chơi được với thời điểm kết thúc job thật | 4 |

Đã đối chiếu thứ tự phụ thuộc, quyền người dùng, trạng thái kết thúc và tiêu chí thử lại giữa bốn giai đoạn. Kiểm tra kế hoạch không chứng minh game đã đạt nghiệm thu.

<!-- slug: issue-324-org-web-preview -->
