---
title: "Bản đồ từ hình học IFC"
status: pending
priority: P1
effort: "2–3d"
dependencies: [1]
---

# 02 · Bản đồ từ hình học IFC

**Chủ trì** FE. Đầu vào gồm GLB và thông tin tầng đã kiểm tra ở bước 1. Đầu ra là lưới theo tầng, vật cản, điểm chơi, liên kết và cảnh báo.

## Công việc

- [ ] Tạo map.worker.ts và map.ts trong src/features/scenarios/web-preview/. Xử lý GLB nội bộ bằng Three.js. Chặn tải tài nguyên ngoài, kiểm tra kích thước trước cấp phát, giới hạn số ô, thời gian và bộ nhớ. Trả lỗi riêng khi vượt ngân sách.
- [ ] Ghép semanticMapping với tên node, dùng matrixWorld. Chuyển placement.position qua floors[].transform bằng localToGlb đúng một lần. Phân tầng trong không gian mét Y-up.
- [ ] Raster hóa sàn thật, tường mỏng, xiên, cột, cửa và cấu kiện bị chặn. Kiểm tra độ rộng đi qua với khoảng hở nhân vật. Không đục tường để tạo cửa giả. Loại bản đồ thiếu sàn, tường hay neo bắt buộc.
- [ ] Chỉ cho chuyển qua cầu thang xác minh được hai đầu và đường nối liên tục, mỗi đầu chạm vùng đi bộ hợp lệ. Không nối bằng tên tầng, độ cao hoặc hộp bao đơn thuần. Trường hợp mơ hồ thì khóa liên kết và báo rõ.
- [ ] Đặt Spawn, Goal, Hazard, BlockedElement từ snapshot. Cảnh báo khi không có đường tới đích. Không tự chọn cửa thoát, tự dẫn đường hay đánh giá an toàn thực tế.

## Kiểm chứng

Dùng mẫu hình học nhỏ có lỗ sàn, tường chéo, cửa đóng, hai cầu thang gần nhau, tọa độ tầng xoay và đơn vị sai. Đổi sang IFC thứ hai mà không sửa engine. Nếu thiếu dữ liệu liên kết, giữ nguyên tiến trình 3D và chỉ rõ tầng gặp lỗi.
