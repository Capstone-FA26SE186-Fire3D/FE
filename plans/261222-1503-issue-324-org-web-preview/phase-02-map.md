---
title: "Bản đồ tĩnh từ IFC"
status: pending
priority: P1
dependencies: [1]
---

# 02 · Bản đồ tĩnh từ IFC

[Kiến trúc C](./plan.md) · [Ma trận nghiệm thu](./verification.md)

**Chủ trì** [Unity #180](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/180) tại [Tools/GeometryWorker](https://github.com/Capstone-FA26SE186-Fire3D/Unity/tree/main/Tools/GeometryWorker). Phối hợp [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259), [FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324) và [Unity #179](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/179).

## Khi xử lý IFC

- [ ] Dùng Python và IfcOpenShell trong Geometry Worker để trích xuất một lần cho mỗi revision. Bản đồ là đầu ra tùy chọn có phiên bản, dùng chung giữa các kịch bản. Không yêu cầu Unity Editor, LLM hay RAG.
- [ ] Xuất vùng sàn, lỗ sàn, tường, cột, cửa và vật cản theo GlobalId. Giữ hệ tọa độ mét Y-up và gốc của GLB. Ghi rõ phép chuyển từ IFC, đơn vị nguồn và quy tắc chuyển sang hệ Unity.
- [ ] Xác minh hai đầu cầu thang theo vế thang, chiếu nghỉ và mặt đi được liên tục. Thiếu bằng chứng thì khóa liên kết và nêu tầng gặp lỗi. Không tự nối bằng tên, cao độ hoặc hộp bao.
- [ ] Cô lập lỗi, thời gian và bộ nhớ phần xuất 2D. GLB, preview_metadata.json, building_metadata.json và gói Android vẫn phải xử lý được khi 2D không khả dụng. Gửi BE thông tin xác minh nguồn và trạng thái riêng.

## Khi Tổ chức mở 2D

- [ ] FE kiểm tra schema và hash trong Web Worker. Giới hạn thử nghiệm 96 MiB và 60 giây khi tải, đếm byte theo luồng dù thiếu Content-Length. Hủy khi quá ngưỡng. Chuyển ArrayBuffer bằng transfer list và giới hạn số ô lưới, bộ nhớ, thời gian xử lý.
- [ ] Đổi placement.position qua floors[].transform bằng localToGlb đúng một lần. Raster hóa sàn, tường mỏng hoặc xiên, cột và cửa với khoảng hở cho nhân vật. Không khoét tường giả, tự tạo điểm thoát hoặc dùng bản đồ mẫu để che lỗi.
- [ ] Ghép Spawn, Goal, Hazard, BlockedElement từ snapshot. Thiếu neo bắt buộc thì dừng 2D. Báo rõ khi không có đường tới đích. Không tự dẫn đường hay đánh giá an toàn thực tế.

## Đối chứng

Thử hai IFC độc lập, một mẫu ba tầng. Kiểm tra tường chéo, lỗ sàn, cửa khóa, hai cầu thang gần nhau, đầu nối thiếu, tầng xoay, đơn vị mm và GlobalId không tồn tại. So sánh với bản vẽ và Unity trên cùng phiên bản. Đo kích thước và thời gian xuất. Chỉ chia sẻ mẫu được phép.
