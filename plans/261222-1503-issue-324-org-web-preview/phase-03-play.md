---
title: "Trò chơi và màn Dựng gói"
status: pending
priority: P1
effort: "1–2d"
dependencies: [1, 2]
---

# 03 · Trò chơi và màn Dựng gói

**Chủ trì** FE. Dùng Panel, StatusBadge, Button và Modal của console. Tách game khỏi màn phát hành và QR.

## Công việc

- [ ] Trong src/features/scenarios/web-preview/ tạo preview-panel.tsx, game.ts và game-view.tsx. Lazy-load phần 2D sau khi BE xác nhận job hợp lệ. Nếu chưa có bản đồ AI, báo rõ thiếu dữ liệu và giữ phần Android hoạt động. Tách trạng thái tải, dựng, sẵn sàng, lỗi và thử lại riêng. Theo dõi trạng thái Android xuyên suốt.
- [ ] Dùng Canvas nhìn từ trên xuống với điểm xuất phát, đích, tường, cửa, cầu thang, nhân vật, ký hiệu lửa và khói. Hiển thị tên tầng, chú giải, đồng hồ và cảnh báo độ chính xác. Nhãn phải đọc được khi không phân biệt màu.
- [ ] WASD hoặc phím mũi tên di chuyển từng bước. Phím E chuyển tầng tại đầu nối hợp lệ. Giới hạn nhân vật trong vùng đi bộ, xử lý va chạm và vùng nguy cơ. Khi chạm đích hoặc hết giờ hiển thị kết quả tạm và nút chơi lại.
- [ ] Không gọi prepare, start, submit, analytics học viên hoặc API trừ lượt. Lượt đang chơi được kết thúc sau khi 3D xong. Ẩn lựa chọn chơi lại khi job đã kết thúc. Đóng modal trả focus và dừng đồng hồ.

## Bổ sung sau rà soát

- [ ] Tách điều kiện mở game khỏi vòng đời lượt đã mở. Khi job chuyển trạng thái kết thúc, hủy tải đang chờ, không mở lượt mới và cho lượt hiện tại kết thúc nếu vẫn đủ quyền. Nếu 3D xong trước thì hiển thị kết quả Android ngay.

## Kiểm chứng

Trong tests/e2e/scenario-versions.spec.ts giữ job Android ở Running. Chơi tới đích, thử lại, mô phỏng lỗi tải và hoàn tất job giữa lượt. Kiểm số lần POST và vị trí focus. Hai loại job dùng chung giao diện, chỉ tiêu đề Android khác nhau.
