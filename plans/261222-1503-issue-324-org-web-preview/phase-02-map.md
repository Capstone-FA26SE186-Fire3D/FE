---
title: "Bản đồ từ hình học IFC"
status: pending
priority: P1
effort: "2–3d"
dependencies: [1]
---

# 02 · Bản đồ từ hình học IFC

**Chủ trì** [AI #49](https://github.com/Capstone-FA26SE186-Fire3D/AI/issues/49). AI tạo dữ liệu tĩnh khi xử lý IFC. FE chỉ ghép tình huống và kiểm tra khả năng di chuyển khi dựng gói.

## Công việc

- [ ] AI cập nhật ifc-worker/worker/pipeline/geometry.py, metadata.py và process.py. Gắn dữ liệu tĩnh với nguồn, bản hình học và kết quả xử lý. Đầu ra 2D là tùy chọn, có lỗi riêng. Cô lập bước tạo bản đồ với giới hạn thời gian và bộ nhớ riêng để giữ lại kết quả chính. Không làm sai preview.glb hoặc building_metadata.json.
- [ ] FE tạo map.worker.ts và map.ts trong src/features/scenarios/web-preview/. Kiểm tra schema, hash, tọa độ và liên kết do BE cấp. Không tự tải tài nguyên ngoài. Giới hạn số ô, bộ nhớ và thời gian dựng lưới.
- [ ] AI ánh xạ GlobalId và mặt bằng trong cùng hệ tọa độ với GLB. FE chuyển placement.position qua floors[].transform bằng localToGlb đúng một lần. Phân tầng trong không gian mét Y-up.
- [ ] AI trích xuất vùng đi bộ. FE raster hóa sàn thật, tường mỏng, xiên, cột, cửa và cấu kiện bị chặn. Kiểm tra độ rộng đi qua với khoảng hở nhân vật. Không đục tường để tạo cửa giả. Loại bản đồ thiếu sàn, tường hay neo bắt buộc.
- [ ] AI cung cấp liên kết. FE chỉ cho chuyển qua cầu thang xác minh được hai đầu và đường nối liên tục, mỗi đầu chạm vùng đi bộ hợp lệ. Không nối bằng tên tầng, độ cao hoặc hộp bao đơn thuần. Trường hợp mơ hồ thì khóa liên kết và báo rõ.
- [ ] Đặt Spawn, Goal, Hazard, BlockedElement từ snapshot. Cảnh báo khi không có đường tới đích. Không tự chọn cửa thoát, tự dẫn đường hay đánh giá an toàn thực tế.

## Kiểm chứng

[Unity #179](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/179) đối chiếu BuildWorker.cs và StairVolume.cs bằng EditMode hoặc PlayMode. Dùng mẫu hình học nhỏ có lỗ sàn, tường chéo, cửa đóng, hai cầu thang gần nhau, tọa độ tầng xoay và đơn vị sai. Đổi sang IFC thứ hai mà không sửa engine. Nếu thiếu dữ liệu liên kết, giữ nguyên tiến trình 3D và chỉ rõ tầng gặp lỗi.

