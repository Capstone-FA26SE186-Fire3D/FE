---
title: "Kiểm thử và nghiệm thu"
status: pending
priority: P1
effort: "1–2d"
dependencies: [1, 2, 3]
---

# 04 · Kiểm thử và nghiệm thu

**Chủ trì** FE và QA. Dùng môi trường thử được phép và dữ liệu không nhạy cảm. Đối chiếu trên cùng phiên bản khớp với Unity.

## Công việc

- [ ] Chạy từng lệnh bên dưới trong FE, ghi lại SHA, phiên bản trình duyệt, kết quả và lỗi. Thử mất mạng, URL hết hạn, file hỏng, thay phiên bản giữa lúc tải, quyền bị thu hồi, bấm dựng lặp và đổi tab.
- [ ] Hai IFC độc lập, có một tòa ba tầng. Lập bảng đối chiếu từng tầng với bản vẽ và Unity gồm vị trí đầu, đích, cửa, cầu thang, vùng cấm và nguy cơ. Ghi sai lệch, thiếu neo và trường hợp không hỗ trợ.
- [ ] Đo dung lượng GLB, đỉnh bộ nhớ, thời gian tải, dựng lưới, thời gian tới lúc chơi và trạng thái 3D lúc đó. Chạy ít nhất ba lần mỗi mẫu trên cùng máy. Tách kết quả lạnh và đã tải. Không dùng dự báo trong đề xuất làm số đo.
- [ ] Kiểm tra không phát sinh phiên học, điểm, quota, trial hay thay đổi quyền publish. Chạy lại luồng Android từ dựng tới QA, duyệt, xuất bản thử và tải với tài khoản học viên trên môi trường kiểm thử.

## Bổ sung sau rà soát

- [ ] Trên mỗi IFC, ít nhất hai trong ba lượt tải lạnh phải mở được game trước khi job Android thật hoàn tất. Đây là ngưỡng nghiệm thu đề xuất. Nếu không đạt, ghi số đo và đánh giá trích xuất sớm ở IFC worker trước khi mở rộng.
- [ ] Thử GLB quá giới hạn không khai báo dung lượng và job kết thúc lúc tải. Theo dõi Android vẫn cập nhật. Thu hồi quyền lúc tải và lúc chơi phải xóa dữ liệu ngay khi FE nhận tín hiệu mất quyền.

## Lệnh kiểm tra

```sh
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm exec playwright test tests/e2e/scenario-versions.spec.ts
pnpm build
```

## Dừng và khôi phục

Không nghiệm thu khi lộ dữ liệu, vượt quyền, ghi điểm, đi xuyên tường, nối sai tầng, treo trang hoặc làm gián đoạn Android. Gỡ mount của preview và worker để trở lại luồng cũ. Không có thay đổi DB cần hoàn tác. Khi đủ bằng chứng mới đưa nhánh tính năng qua PR vào develop. Không tự đưa lên main hoặc production.
