---
phase: 2
title: "Nối tiến trình và kiểm tra gói dịch vụ"
status: pending
priority: P1
dependencies: [1]
---

# Nối tiến trình và kiểm tra gói dịch vụ

## Mục tiêu

Một người sử dụng có thể rời trang rồi quay lại đúng bước và hiểu chính xác gói đang chỉnh.

Nghiệm thu giai đoạn này cần BE #257, AI #47, bảng đối chiếu của Docs #143 và số liệu thiết bị từ Mobile #130. Chỉ bắt đầu khi có kết quả đối chứng của giai đoạn 1. Có thể kiểm tra màn hiện tại ngay. Chỉ nối trường API mới sau khi BE #257 và AI #47 xác nhận hợp đồng.

## Tệp cần đối chiếu

- `src/features/buildings/use-ifc-upload-flow.ts`
- `src/features/buildings/components/ifc-upload-modal.tsx`
- `src/features/buildings/components/revision-details-panel.tsx`
- `src/features/billing/components/admin-catalog.tsx`
- `src/features/billing/components/service-capacity.tsx`
- `tests/e2e/ifc-pipeline-progress.spec.ts`

## Công việc

- [ ] Dùng phần trăm hiện có cho hash và truyền. Hiển thị xác nhận, chờ, xử lý, QA và sẵn sàng theo nguồn BE. Tách lỗi mạng khỏi job lỗi. Khi quay lại, loại phản hồi cũ theo revision và lần chạy. Cho thử lại đúng bước, không gửi lại file đã lưu.
- [ ] Ghép hướng dẫn lỗi với tầng và cấu kiện khi có. Không bật định vị nếu không khớp phiên bản và đối tượng. Không đưa đường dẫn lưu trữ hoặc thông tin nhạy cảm vào mã hỗ trợ.
- [ ] Chụp lỗi form trước khi sửa. Căn nhãn, ô nhập, gợi ý, vùng validation ở màn hẹp và zoom 125/150%. Theo thuật ngữ Docs #143, hiển thị ngày hiệu lực, thời hạn, suất, AI và lượt xử lý với đơn vị riêng. Đối chiếu số suất cùng Mobile #130.


<!-- Red team -->
Khi đổi tổ chức hoặc revision phải loại dữ liệu đang chờ của ngữ cảnh cũ, kể cả tab log và tệp. Kiểm thử phản hồi đến muộn tại revision-details-panel.tsx dòng 113–129.

## Kiểm tra và điều kiện hoàn tất

Chạy `ak host gate -- pnpm test:e2e tests/e2e/ifc-pipeline-progress.spec.ts` và `ak host gate -- pnpm typecheck`. Lưu ảnh các trạng thái và một lượt thật từ tải đến mở mô hình. Test giả lập không thay lượt này.

## Giới hạn và xử lý khi có sai lệch

Khi tô nhầm đối tượng hay không đọc được hồ sơ cũ, trở về màn chỉ đọc với dữ liệu gốc. Không ghi đè nội dung form, tự gửi lại hoặc hạ điều kiện BE.

Chỉ sử dụng môi trường và dữ liệu thử được phép. Lưu kết quả đã ẩn danh theo mã ca, phiên bản, dự kiến, thực tế, người thử và ngày. Đánh dấu rõ ca chưa chạy.
