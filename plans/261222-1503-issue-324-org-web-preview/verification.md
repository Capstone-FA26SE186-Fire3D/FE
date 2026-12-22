# Ma trận nghiệm thu phương án C

[Kiến trúc](./plan.md) · [Cách kiểm tra](./phase-04-verification.md) · 22/12/2026

**Trạng thái** · Đã chốt thiết kế và phân công. Chưa triển khai hay chạy các ca dưới đây. Các nhận xét kiểm thử của kế hoạch trước không chứng minh tính năng mới đã đạt.

| Mã | Điều kiện cần chứng minh | Phụ trách | Kết quả |
|---|---|---|---|
| C01 | Hai IFC, một mẫu ba tầng. Khớp tọa độ, vật cản, cửa và cầu thang đã xác minh | Unity #180, #179 | Chưa chạy |
| C02 | 2D mở trước, trong, sau khi dựng và khi dựng lỗi. Chơi lại tạo 0 job và 0 phiên | FE #324, BE #259 | Chưa chạy |
| C03 | Sai tổ chức, quyền bị thu hồi, snapshot khác hoặc hash sai không hiển thị dữ liệu | BE #259, FE #324 | Chưa chạy |
| C04 | Map lỗi, file quá lớn hoặc worker cũ vẫn cho phép dựng 3D | Unity #180, BE #259 | Chưa chạy |
| C05 | Một lần dựng hợp lệ tạo đúng 1 ReleasePackage. Bấm lặp hoặc thử 3D không tạo gói thứ hai | FE #324, BE #259 | Chưa chạy |
| C06 | Tổ chức thử trước phát hành sau QA. Từ chối sai gói, sai quyền, QR hết hạn, dùng lại hoặc runtime sai | BE #259, Mobile #132 | Chưa chạy |
| C07 | Quy tắc Trial 3D tại start, phiên cũ và đồng bộ sau gián đoạn được bảo toàn. Không phát sinh suất hoặc điểm học viên từ lượt thử | Mobile #132, BE #259 | Chưa chạy |
| C08 | Cùng mã artifact và hash qua thử và phát hành. Học viên chỉ mở được sau phát hành, đúng quyền | Unity #179, Mobile #132 | Chưa chạy |
| C09 | Bỏ qua cả hai lượt thử vẫn có thể phát hành khi đủ điều kiện. Nội dung mới không dùng nhầm gói cũ | BE #259, FE #324 | Chưa chạy |
| C10 | Số đo thời gian, dung lượng, bộ nhớ trên hai IFC và bằng chứng Android thật | FE #324, Mobile #132 | Chưa chạy |

Ghi cho mỗi ca mã phiên bản, SHA, môi trường, thiết bị, kết quả thực tế, liên kết bằng chứng đã che dữ liệu riêng và lỗi còn mở. Không ghi URL ký, token hoặc QR còn hiệu lực.
