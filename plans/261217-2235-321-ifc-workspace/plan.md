---
title: "Đọc đúng dữ liệu IFC và thông tin dịch vụ"
description: "Tổ chức thấy số nào đọc từ file, số nào đã được xác nhận, bước nào đang chạy và thao tác nào cần thực hiện tiếp theo."
status: pending
priority: P1
issue: 321
branch: plan/issue-321-ifc-workspace
tags: [review-3, fe]
created: 2026-12-17
---

# Đọc đúng dữ liệu IFC và thông tin dịch vụ

[FE #321](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/321) · Review 3 · Góp ý 1, 2, 3, 4, 7, 8, 10, 12, 20 · develop `1931338`

Tổ chức thấy số nào đọc từ file, số nào đã được xác nhận, bước nào đang chạy và thao tác nào cần thực hiện tiếp theo.

**Điều kiện thực hiện.** Có thể kiểm tra màn hiện tại ngay. Chỉ nối trường API mới sau khi BE #257 và AI #47 xác nhận hợp đồng.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Đối chiếu số liệu và biểu mẫu](./phase-01-start.md) | Pending |
| 2 | [Nối tiến trình và kiểm tra gói dịch vụ](./phase-02-verify.md) | Pending |

## Tiêu chí nghiệm thu

- [ ] Tách cửa khỏi lối thoát xác nhận, không gian khỏi phòng, cầu thang khỏi vế thang. Hiện nguồn số liệu, đơn vị và chênh lệch theo tầng. Không tự ghi đè dữ liệu tổ chức.
- [ ] Lấy danh mục và trạng thái hỗ trợ từ BE. Giữ khả năng đọc hồ sơ cũ. Đổi tỉnh phải xóa địa phương không tương ứng. Tách số 0, bỏ trống và chưa xác định.
- [ ] Dùng lại thanh tiến trình khi tính hash và truyền file. Theo dõi tiếp trạng thái đã lưu, chờ, dựng mô hình, kiểm tra và sẵn sàng. Tải lại trang hoặc mất mạng không làm báo sai kết quả.
- [ ] Thử lỗi có và không có vị trí, nhiều lỗi và lỗi thuộc bản IFC cũ. Chỉ định vị khi có đối tượng trên đúng phiên bản. Luôn có hướng dẫn sửa và mã hỗ trợ.
- [ ] Thống nhất thời hạn, kỳ, suất, lượt quét, hạn mức AI và xử lý IFC. Tái hiện lỗi form Admin trước khi sửa. Kiểm tra khi nhãn dài, có validation, màn hình nhỏ và zoom 125% hoặc 150%.

## Căn cứ và giới hạn

Trên `develop` tại `1931338`, `src/features/ifc-scan/scan-suggestions.ts` dòng 41–47 xếp cửa vào nhóm exit và gom cả cầu thang lẫn vế thang. `building-form.tsx` dòng 38 còn trường Quận / Huyện. `ifc-upload-modal.tsx` đã có phần trăm truyền file. `revision-details-panel.tsx` đã hỗ trợ đánh dấu cấu kiện.

Dùng lại `tests/e2e/ifc-pipeline-progress.spec.ts` cho hồi quy. Bổ sung một lượt qua dịch vụ thật trên môi trường thử. Không lấy test giả lập làm bằng chứng độ chính xác IFC.

## Validation Log

Ngày 17/12/2026, chủ dự án xác nhận tạo issue theo bản dự thảo, lập kế hoạch cho sáu repo và hoãn gameplay. Kế hoạch chỉ mô tả công việc, chưa có kết quả chạy sản phẩm.

### Verification Results

Đã so nội dung với issue, phiên bản nguồn, đường dẫn từng tệp, phạm vi ngoài gameplay và tiêu chí của cả hai giai đoạn. Có thể bắt đầu đối chiếu. Các phép đo thật là điều kiện nghiệm thu sau này.

## Red Team Review

**Giai đoạn 1.** Đổi loại cửa trên dữ liệu gốc có thể làm mất điểm neo của trình soạn. Cần tách nhãn đếm khỏi điểm gợi ý. Căn cứ tại `scan-suggestions.ts:50–71`. Giữ tương thích dữ liệu đầu vào của buildScenarioSuggestion. Kiểm tra cửa thường, cửa gợi ý và lối đã xác nhận riêng. Không dùng readyForReview làm quyền phát hành.

Kết quả giao diện chỉ so sánh được khi các bên dùng cùng phiên bản IFC và quyền dịch vụ thử.

**Kiểm tra dữ liệu trong giai đoạn 2.** Khi đổi tổ chức hoặc revision phải loại dữ liệu đang chờ của ngữ cảnh cũ, kể cả tab log và tệp. Kiểm thử phản hồi đến muộn tại revision-details-panel.tsx dòng 113–129.

### Whole-Plan Consistency Sweep

Đã đọc lại plan.md, phase-01-start.md và phase-02-verify.md. Đã đối chiếu liên kết, thứ tự, trách nhiệm và ranh giới dữ liệu giữa hai giai đoạn. Không phát hiện mâu thuẫn giữa các tệp. Các kết quả chưa đo không được tính là đã đạt.

## Quyết định còn mở

Không có quyết định bổ sung để bắt đầu đối chiếu. Khi thiếu dữ liệu hoặc hợp đồng phụ thuộc, dừng tại điều kiện đã ghi trong từng giai đoạn.
