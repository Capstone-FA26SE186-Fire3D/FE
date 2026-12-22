---
title: "Kiểm thử và nghiệm thu"
status: pending
priority: P1
effort: "1–2d"
dependencies: [1, 2, 3]
---

# 04 · Kiểm thử và nghiệm thu

**Chủ trì** FE và QA cùng Unity #179. AI #49 và BE #259 cung cấp fixture và kết quả kiểm tra hợp đồng. Dùng môi trường thử được phép và dữ liệu không nhạy cảm. Đối chiếu trên cùng phiên bản khớp với Unity.

## Công việc

- [ ] Dùng CI chạy từng lệnh bên dưới trong FE, ghi lại SHA, phiên bản trình duyệt, kết quả và lỗi. Thử mất mạng, URL hết hạn, file hỏng, thay phiên bản giữa lúc tải, quyền bị thu hồi, bấm dựng lặp và đổi tab.
- [ ] Hai IFC độc lập, có một tòa ba tầng. Lập bảng đối chiếu từng tầng với bản vẽ và Unity gồm vị trí đầu, đích, cửa, cầu thang, vùng cấm và nguy cơ. Ghi sai lệch, thiếu neo và trường hợp không hỗ trợ.
- [ ] Đo dung lượng bản đồ, đỉnh bộ nhớ, thời gian tải, dựng lưới, thời gian tới lúc chơi và trạng thái 3D lúc đó. Chạy ít nhất ba lần mỗi mẫu trên cùng máy. Tách kết quả lạnh và đã tải. Không dùng dự báo trong đề xuất làm số đo.
- [ ] Kiểm tra không phát sinh phiên học, điểm, quota, trial hay thay đổi quyền publish. Chạy lại luồng Android từ dựng tới QA, duyệt, xuất bản thử và tải với tài khoản học viên trên môi trường kiểm thử.

## Bổ sung sau rà soát

- [ ] Trên mỗi IFC, ít nhất hai trong ba lượt tải lạnh phải mở được game trước khi job Android thật hoàn tất. Đây là ngưỡng nghiệm thu đề xuất. Nếu không đạt, ghi số đo và đánh giá kích thước map và chi phí tạo lưới trước khi mở rộng.
- [ ] Thử bản đồ quá giới hạn không khai báo dung lượng và job kết thúc lúc tải. Theo dõi Android vẫn cập nhật. Thu hồi quyền lúc tải và lúc chơi phải xóa dữ liệu ngay khi FE nhận tín hiệu mất quyền.

- [ ] Kiểm tra trên CI khi thiếu dữ liệu 2D, worker cũ và khi ép bước 2D vượt giới hạn thời gian hoặc bộ nhớ. Xác nhận cả GLB và metadata vẫn hoàn tất. Unity phải dựng thành công với đầu vào hiện hữu. Mobile kiểm thử QR, tải và xác minh gói, mở Unity, gửi kết quả. Chỉ tách issue Mobile khi có lỗi cụ thể hoặc thay đổi contract.

## Lệnh kiểm tra

```sh
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm exec playwright test tests/e2e/scenario-versions.spec.ts
pnpm build
```

## Dừng và khôi phục

Không nghiệm thu khi lộ dữ liệu, vượt quyền, ghi điểm, đi xuyên tường, nối sai tầng, treo trang hoặc làm gián đoạn Android. Gỡ mount của preview và worker để trở lại luồng cũ. Giữ khả năng đọc dữ liệu cũ nếu tắt đầu ra AI hoặc endpoint BE. Nếu có thay đổi lưu trữ, BE phải kiểm tra đường lui trước khi phát hành. Khi đủ bằng chứng mới đưa nhánh tính năng qua PR vào develop. Theo yêu cầu phát hành, kiểm tra CI trước khi qua main và xác minh deployment trên server. BE và AI dùng PR vào main theo nhánh thực tế. Không thay đổi dữ liệu khách hàng khi kiểm tra.

