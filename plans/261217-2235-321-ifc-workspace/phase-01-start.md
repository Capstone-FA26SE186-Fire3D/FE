---
phase: 1
title: "Đối chiếu số liệu và biểu mẫu"
status: pending
priority: P1
dependencies: []
---

# Đối chiếu số liệu và biểu mẫu

## Mục tiêu

Phân biệt số liệu gốc với dữ liệu được xác nhận và bảo toàn các hồ sơ cũ.

Có thể kiểm tra màn hiện tại ngay. Chỉ nối trường API mới sau khi BE #257 và AI #47 xác nhận hợp đồng.

## Tệp cần đối chiếu

- `src/features/ifc-scan/scan-suggestions.ts`
- `src/features/ifc-scan/ifc-loader.ts`
- `src/features/buildings/components/building-form.tsx`
- `src/features/buildings/data/building-types.ts`

## Công việc

- [ ] Chụp số liệu của cùng một file và revision ở trang quét, worker và bản vẽ Docs #143. Đếm không gian và cửa riêng, gom vế thang theo quan hệ có thật. Không có quan hệ thì ghi chưa xác định, không bỏ node khỏi hình học.
- [ ] Hiện nguồn, đơn vị, lý do chênh lệch và xác nhận có phân quyền. Vô hiệu hóa xác nhận cũ khi đổi revision. Khi thiếu diện tích có thể đổi nhóm, giữ nháp theo kết quả BE. Không tự suy luận lại nhóm ở FE.
- [ ] Thay danh sách cố định bằng danh mục đã hỗ trợ từ BE. Khi mất API, giữ nhãn cũ ở chế độ đọc và báo thử lại. Chọn địa phương theo mã, đổi tỉnh thì bỏ lựa chọn cũ. Không chuyển ngầm quận cũ thành phường.


<!-- Red team -->
Giữ tương thích dữ liệu đầu vào của buildScenarioSuggestion. Kiểm tra cửa thường, cửa gợi ý và lối đã xác nhận riêng. Không dùng readyForReview làm quyền phát hành.


<!-- Red team -->
Dùng bảng đối chứng từ Docs #143 với SHA-256 IFC, revision, SHA worker và bảng đếm theo tầng. Không nghiệm thu tích hợp nếu khác mốc. Để kết thúc giai đoạn 2 phải có kết quả thật cùng BE #257, AI #47, thuật ngữ từ Docs #143 và số suất từ Mobile #130.

## Kiểm tra và điều kiện hoàn tất

Đối chiếu bằng `ak host gate -- pnpm test:e2e tests/e2e/ifc-scan.spec.ts`. Bổ sung trường hợp 1 thang 2 vế, cửa thường, trường trống, địa phương trùng tên, loại cũ bị ngừng và sửa đồng thời.

## Giới hạn và xử lý khi có sai lệch

Dùng lại `tests/e2e/ifc-pipeline-progress.spec.ts` cho hồi quy. Bổ sung một lượt qua dịch vụ thật trên môi trường thử. Không lấy test giả lập làm bằng chứng độ chính xác IFC.

Chỉ sử dụng môi trường và dữ liệu thử được phép. Lưu kết quả đã ẩn danh theo mã ca, phiên bản, dự kiến, thực tế, người thử và ngày. Đánh dấu rõ ca chưa chạy.
