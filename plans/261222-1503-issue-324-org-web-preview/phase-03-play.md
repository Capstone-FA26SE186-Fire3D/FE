---
title: "Hai cách chơi thử cho Tổ chức"
status: pending
priority: P1
dependencies: [1, 2]
---

# 03 · Hai cách chơi thử cho Tổ chức

[Kiến trúc C](./plan.md) · [Ma trận nghiệm thu](./verification.md)

**Phụ trách** [FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324) và [Mobile #132](https://github.com/Capstone-FA26SE186-Fire3D/Mobile/issues/132), tích hợp theo [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259).

## Màn phiên bản trên web

- [ ] Trong versions-workspace.tsx và package-build-panel.tsx, đặt **Dựng gói 3D** và **Chơi thử 2D** cạnh nhau. Tách nút 2D khỏi form bị ẩn khi job đang chạy hoặc đã xong. Không tự dựng khi mở 2D và không tự mở game khi bấm dựng.
- [ ] Bỏ tùy chọn dựng PlaytestPackage riêng khỏi luồng mới. Chỉ gửi ReleasePackage khi người dùng chọn dựng. Dùng khóa chống gửi lặp và khôi phục tiến độ khi tải lại. Vẫn đọc được lịch sử gói cũ.
- [ ] Cho mở hoặc chơi lại 2D trên phiên bản đã lưu khi đủ quyền và dữ liệu, kể cả chưa có job, đang chờ, đang dựng, thành công hoặc thất bại. Lỗi 2D có thông báo và thử lại riêng. Trạng thái 3D cập nhật ngay cả khi đang chơi.
- [ ] Tải phần 2D khi cần. Dùng Web Worker cho xử lý bản đồ, Canvas nhìn từ trên xuống cho màn chơi. Hiển thị tầng, chú giải, tường, cửa, cầu thang, nhân vật, lửa, khói, đích và đồng hồ. Ký hiệu có nhãn, không phụ thuộc riêng màu sắc. Ghi rõ đây là bản thử bố trí.
- [ ] WASD hoặc phím mũi tên di chuyển, E đổi tầng ở đầu nối hợp lệ. Kiểm tra va chạm và vùng nguy cơ. Chạm đích hoặc hết giờ cho xem kết quả tạm và chơi lại. Đóng trả focus, dừng đồng hồ. Rời trang, đổi phiên bản hoặc mất quyền thì xóa dữ liệu và hủy worker.
- [ ] Không gọi prepare, start, submit, API trừ lượt hoặc analytics học viên từ game web. Không gửi bản đồ ra dịch vụ ngoài. Không mô phỏng NPC hoặc động lực học khói.

## Thử 3D trên điện thoại

- [ ] Hiện **Thử 3D trên điện thoại** khi BE xác nhận có gói phù hợp đã đạt QA. Cho biết lý do nếu chưa đủ điều kiện. Dùng QR/deep link chạy thử riêng để mở đúng ReleasePackage trước khi phát hành. Không tạo job thứ hai.
- [ ] Mobile xác minh tài khoản, mã, manifest, checksum, runtime và quyền chạy thử. Rà các chỗ buộc loại PlaytestPackage. Tận dụng bridge hiện có nếu tương thích. Từ chối gói sai, không chuyển sang phiên học. Ghi và đồng bộ kết quả theo chế độ Tổ chức.
- [ ] Đối chiếu khi quay về ứng dụng, mất mạng sau start, QR hết hạn và phiên cũ. Giao diện phân biệt rõ thử 3D với phát hành. Không cung cấp 2D cho Học viên.

## Kịch bản trình bày

Chọn phiên bản, bấm dựng 3D, mở 2D ngay bên cạnh, thử cửa bị chặn và cầu thang, quay lại xem QA. Khi đạt, quét QR Tổ chức và kiểm tra gói trên điện thoại. Không cần phát hành cho Học viên để demo.
