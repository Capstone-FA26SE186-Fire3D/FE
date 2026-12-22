---
title: "Kiểm thử tích hợp và nghiệm thu"
status: pending
priority: P1
dependencies: [1, 2, 3]
---

# 04 · Kiểm thử tích hợp và nghiệm thu

[Kiến trúc C](./plan.md) · [Ma trận nghiệm thu](./verification.md)

**Điều phối** [FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324), [Unity #179](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/179) và [Mobile #132](https://github.com/Capstone-FA26SE186-Fire3D/Mobile/issues/132). [Unity #180](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/180) cung cấp mẫu hình học. [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259) xác minh quyền và nguồn gốc gói.

## Kiểm tra trên môi trường thử

- [ ] Dùng hai IFC được phép, một mẫu ba tầng. Với mỗi mẫu lập bảng đối chiếu bản vẽ, Canvas và Unity theo tầng, cửa, chiếu nghỉ, điểm đầu, đích, vùng cấm và nguy cơ. Thử hai snapshot khác nhau trên cùng GLB.
- [ ] Unity đối chiếu BuildWorker.cs, StairVolume.cs, phép chuyển trục và GlobalId qua EditMode hoặc PlayMode. Thử tường mỏng, cửa khóa, lỗ sàn, thang sát nhau hoặc thiếu đầu nối. Ghi rõ sai lệch và mức hỗ trợ.
- [ ] Trên FE kiểm tra ma trận trạng thái trong plan.md, chơi lại, bấm dựng lặp, tải lại trang, đóng modal và trả focus. Thử mất mạng, URL hết hạn, file hỏng hoặc vượt giới hạn không khai báo dung lượng, mất quyền khi tải và khi chơi. Không để kết quả đến muộn vẽ lại dữ liệu cũ.
- [ ] Thử worker cũ, map thiếu, quá thời gian hoặc bộ nhớ. Kiểm tra GLB, metadata và job Android vẫn hoàn tất. Kiểm tra chiều ngược lại khi 3D lỗi nhưng 2D vẫn dùng được.
- [ ] Đo ít nhất ba lượt tải lạnh cho mỗi IFC trên cùng thiết bị, tách lượt đã tải. Ghi dung lượng, đỉnh bộ nhớ, thời gian tải, dựng lưới và thời gian mở game. Đo cả lúc demo đang dựng 3D. Tốc độ dựng Android không quyết định quyền chơi 2D.
- [ ] Thử 3D trên điện thoại bằng tài khoản Tổ chức trước phát hành. Kiểm tra camera, ánh sáng, va chạm, thao tác thiết bị, quyền và đồng bộ đúng phiên. Ghi số job, mã gói, manifest và hash trước và sau thử. Không thay trạng thái phát hành.
- [ ] Kiểm tra Học viên bị chặn trước phát hành. Sau khi qua các điều kiện nghiệp vụ, phát hành trên môi trường thử và kiểm tra QR công trình, tải gói, mở Unity, học và đồng bộ kể cả mất mạng sau start. Đối chiếu cùng artifact và hash. Kiểm tra suất theo Mobile #130, không tính lặp hoặc trộn dữ liệu chạy thử.

## Lệnh FE dự kiến khi triển khai

```sh
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm exec playwright test tests/e2e/scenario-versions.spec.ts
pnpm build
```

Ghi SHA từng repo, phiên bản trình duyệt, ứng dụng, Unity, thiết bị, kết quả và giới hạn trong [ma trận](./verification.md). Tách bằng chứng test tự động, thử trên thiết bị và triển khai. Không dùng dữ liệu khách hàng.

## Dừng và khôi phục

Dừng nghiệm thu nếu vượt quyền, sai gói, tạo thêm job khi thử, trộn phiên, đi xuyên tường, sai tầng hoặc ảnh hưởng Android. Có thể tắt riêng 2D và quyền thử bằng ReleasePackage, giữ luồng phát hành và phiên đã khởi động. Kiểm tra đường lui của thay đổi lưu trữ trước khi phát hành.
