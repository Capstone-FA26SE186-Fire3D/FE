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

**Phân công liên repo** · [AI #49](https://github.com/Capstone-FA26SE186-Fire3D/AI/issues/49) chuẩn bị bản đồ khi xử lý IFC. [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259) kiểm tra quyền và cấp đúng dữ liệu. [Unity #179](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/179) cung cấp ca kiểm thử tham chiếu. FE #324 tích hợp trò chơi và phối hợp kiểm thử Mobile.

Organization bấm **Dựng gói**. Khi BE nhận yêu cầu Android, trang Dựng gói bắt đầu tạo bản 2D ngay trong trình duyệt. Org có thể điều khiển nhân vật khi Unity vẫn đang chạy. Học viên chỉ nhận 3D qua quy trình duyệt và phát hành hiện hữu.

## Quyết định kiến trúc

- AI trích xuất mặt bằng dùng chung khi xử lý IFC. BE chỉ cấp dữ liệu đã kiểm tra quyền, phiên bản và trạng thái job. Khi dựng Android, Web Worker ghép bản đồ với snapshot riêng của phiên bản, kiểm tra đường đi và hiển thị trên Canvas. Không thêm job Unity.
- Bản thử chỉ sống trong bộ nhớ tab. Rời trang thì hủy. Mở lại khi job còn chạy sẽ dựng lại. Chỉ bắt đầu lượt chơi trong lúc 3D chờ hoặc đang dựng. Cho kết thúc lượt đã mở khi 3D hoàn tất.
- Phần trích xuất tốn thêm thời gian xử lý IFC, đổi lại FE chỉ tải dữ liệu bản đồ cần thiết. Trường hợp công trình cũ thiếu bản đồ, thông báo chưa hỗ trợ 2D và cho Android chạy tiếp. Không tự suy ra cầu thang từ hộp bao GLB.
- Mở rộng hợp đồng BE theo hướng tương thích ngược. Giữ nguyên runtime Unity, Mobile, QR, quota, điểm và điều kiện xuất bản. Không sinh link HTML công khai, không mô phỏng động lực học khói, NPC hoặc thay thế kiểm định an toàn.

## Phases

| # | Phạm vi | Phụ thuộc | Dự kiến |
|---|---|---|---|
| 1 | [Quyền và phiên bản](./phase-01-start.md) | BE #259 + AI #49 | 1 ngày |
| 2 | [Bản đồ từ hình học IFC](./phase-02-map.md) | 1 + Unity #179 | 2–3 ngày |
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

Sau khi tách repo, FE không tự quyết định quyền truy cập hoặc suy đoán tầng. AI và BE thống nhất dữ liệu trước khi triển khai. Unity đối chiếu độc lập. Điểm lỗi mới là dữ liệu cũ thiếu bản đồ, đã thêm kiểm tra tương thích và cô lập lỗi ở giai đoạn 1, 2, 4.

Đã đối chiếu thứ tự phụ thuộc, quyền người dùng, trạng thái kết thúc và tiêu chí thử lại giữa bốn giai đoạn. Kiểm tra kế hoạch không chứng minh game đã đạt nghiệm thu.

<!-- slug: issue-324-org-web-preview -->
