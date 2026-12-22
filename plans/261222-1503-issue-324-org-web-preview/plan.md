---
title: "FE #324 • Chơi thử 2D độc lập và dùng lại gói Android"
description: "Phương án C cho Tổ chức. Một phiên bản kịch bản, hai cách thử, một gói 3D."
status: pending
priority: P1
issue: 324
branch: plan/issue-324-org-web-preview
tags: [frontend, organization, ifc, playtest, android]
created: 2026-12-22
---

# Thử trên web, dựng Android một lần

**Phương án C · Chốt ngày 22/12/2026 · Chưa triển khai**  
[Bản trực quan](./plan.html) · [Ma trận nghiệm thu](./verification.md) · [Issue điều phối](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324)

Tổ chức chọn **phiên bản kịch bản đã lưu**. Hai nút **Dựng gói 3D** và **Chơi thử 2D** nằm cạnh nhau. Khi demo cho giảng viên, bấm dựng trước, mở 2D trong lúc chờ rồi thử đúng gói vừa dựng trên điện thoại sau khi kiểm tra kỹ thuật đạt. Khi soạn bài, có thể thử 2D trước để phát hiện lỗi bố trí.

## Kiến trúc đích

```mermaid
flowchart TD
  I["Tệp IFC"] --> G["Geometry Worker · Python và IfcOpenShell"]
  G --> M["Bản đồ tĩnh theo revision"]
  G --> H["GLB và metadata"]
  H --> V["Phiên bản kịch bản đã lưu"]
  M --> A["BE kiểm quyền và đối chiếu dữ liệu"]
  V --> A
  A --> W["Web Worker và Canvas 2D"]
  V --> B["Dựng 3D theo yêu cầu"]
  H --> B
  B --> P["ReleasePackage đạt QA"]
  P --> T["QR chạy thử riêng của Tổ chức"]
  P --> R["Kiểm tra điều kiện phát hành"]
  R --> L["Học viên dùng 3D sau phát hành"]
```

1. **Khi xử lý IFC**, [Geometry Worker](https://github.com/Capstone-FA26SE186-Fire3D/Unity/tree/main/Tools/GeometryWorker) trong repo Unity xuất thêm bản đồ tĩnh tùy chọn. Python và IfcOpenShell xử lý hình học một lần cho mỗi revision. Không gọi AI, RAG hay Unity Editor để tạo 2D. Lỗi 2D được cô lập khỏi GLB và metadata.
2. **Khi mở 2D**, BE kiểm quyền Tổ chức và phiên bản, FE ghép bản đồ với snapshot trong bộ nhớ tab. Không yêu cầu job Android. Không tính Trial, suất, điểm, phiên học hoặc thống kê. Không tạo liên kết công khai. Mô phỏng chỉ giúp kiểm tra bố trí, không thay thế thẩm định.
3. **Khi dựng 3D**, chỉ yêu cầu một `ReleasePackage` cho đầu vào đã chọn. Ẩn lựa chọn dựng riêng `PlaytestPackage` trong luồng mới. Giữ tương thích cho phiên cũ. Nếu sửa nội dung, tạo phiên bản mới và kiểm tra lại tính hợp lệ của gói.
4. **Khi thử 3D**, BE cấp quyền chạy thử riêng cho Tổ chức sau QA, trước phát hành. Dùng lại chính artifact và manifest đã xác minh. Giữ chính sách Trial hoặc dịch vụ tại bước bắt đầu 3D và tách kết quả thử khỏi Học viên. QR không tự cấp quyền.
5. **Khi phát hành**, vẫn cần QA, chốt đúng gói, thẩm định đúng phiên bản, dịch vụ hợp lệ và thao tác phát hành. Hai hình thức thử đều tùy chọn. Học viên không truy cập bản chưa phát hành hoặc bản thử 2D.

## Trạng thái trên màn phiên bản

| Trạng thái 3D | Chơi thử 2D khi có quyền và bản đồ | Hành động 3D |
|---|---|---|
| Chưa dựng | Mở hoặc chơi lại | Dựng gói 3D |
| Chờ hoặc đang dựng | Mở hoặc chơi lại, vẫn thấy tiến độ | Chặn gửi trùng |
| Dựng lỗi hoặc QA chưa đạt | Vẫn mở được | Xem lỗi, xử lý hoặc thử lại khi hợp lệ |
| Gói đạt QA, chưa phát hành | Mở hoặc chơi lại | Thử 3D trên điện thoại nếu đủ điều kiện |

Thiếu bản đồ hoặc sai hash chỉ chặn 2D. Mất quyền hoặc đổi phiên bản hủy dữ liệu cũ ngay. Khi 3D hoàn tất giữa lượt, 2D không bị đóng.

## Phân công và thứ tự tích hợp

| Giai đoạn | Người nhận việc | Đầu ra |
|---|---|---|
| [01 · Quyền và dữ liệu](./phase-01-start.md) | [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259) cùng Unity và Mobile | Hợp đồng bản đồ và quyền thử 3D bằng gói đạt QA |
| [02 · Hình học IFC](./phase-02-map.md) | [Unity #180](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/180) cùng FE | Bản đồ và mẫu kiểm tra, thống nhất tọa độ với GLB |
| [03 · Hai cách chơi thử](./phase-03-play.md) | [FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324) và [Mobile #132](https://github.com/Capstone-FA26SE186-Fire3D/Mobile/issues/132) | Canvas độc lập, một yêu cầu dựng, QR chạy thử riêng |
| [04 · Kiểm tra tích hợp](./phase-04-verification.md) | [Unity #179](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/179), Mobile, FE và BE | Đối chiếu đường đi và chứng minh cùng gói qua hai vai trò |

BE và Geometry Worker thống nhất mẫu trước. FE và Mobile có thể làm song song theo mẫu. QA chuẩn bị hai IFC từ đầu. Ước tính cũ 5–8 ngày công chỉ bao phủ bản trước. Cần ước tính lại khi xác định mức thay đổi của API, SQL và ứng dụng Android.

**Thay đổi so với kế hoạch trước** · Việc trích xuất IFC đã chuyển sang Unity #180. Bỏ ràng buộc 2D chỉ mở lúc dựng và bỏ bước dựng riêng gói chạy thử. API hiện tại yêu cầu PlaytestPackage nên việc dùng lại ReleasePackage là thay đổi cần triển khai, chưa phải hành vi có sẵn.

<!-- slug: issue-324-org-web-preview -->
