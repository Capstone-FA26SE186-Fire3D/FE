---
title: "Quyền, phiên bản và gói dùng lại"
status: pending
priority: P1
dependencies: []
---

# 01 · Quyền, phiên bản và gói dùng lại

[Kiến trúc C](./plan.md) · [Ma trận nghiệm thu](./verification.md)

**Chủ trì** [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259). Chốt với [Unity #180](https://github.com/Capstone-FA26SE186-Fire3D/Unity/issues/180), [FE #324](https://github.com/Capstone-FA26SE186-Fire3D/FE/issues/324) và [Mobile #132](https://github.com/Capstone-FA26SE186-Fire3D/Mobile/issues/132) trước tích hợp.

## Bản đồ 2D độc lập

- [ ] Thống nhất schema bản đồ tùy chọn. Gắn nguồn IFC, buildingId, revisionId, geometry artifact, attempt hợp lệ, kích thước và hash. Chuẩn bị ví dụ dữ liệu đúng, thiếu, sai và worker cũ. Thiếu bản đồ không làm hỏng quy trình Android.
- [ ] Kiểm tra OrganizationUser, tổ chức, quyền công trình và scenarioVersionId ở BE khi lấy dữ liệu hoặc mở lại. Không yêu cầu jobId hay trạng thái dựng. Giữ nguyên API editor dùng chung. Không dùng canAct của FE thay kiểm quyền vì có thể bao gồm Admin.
- [ ] Đối chiếu stateSnapshot của đúng ScenarioVersionDetail đã lưu, không chọn bản mới nhất. Thử hai phiên bản chung GLB, khác Spawn và Goal. Bàn giao mẫu lỗi thiếu dữ liệu, mất quyền, sai phiên bản và hết hạn.
- [ ] URL ký ngắn hạn, cấp lại khi thử lại. Không kèm cookie khi tải từ kho, không truyền token vào worker, không ghi URL hoặc mô hình vào log hay lưu trữ bền. Kiểm quyền lại khi trở về tab. Khi nhận 401/403 hoặc đổi danh tính, hủy tải, xóa Canvas và bỏ kết quả đến muộn.

## Chạy thử 3D trước phát hành

- [ ] Rà lệnh tạo playtest, điều kiện SQL, ràng buộc lưu trữ, bước đổi mã và start đang yêu cầu PlaytestPackage. Cho luồng mới tham chiếu ReleasePackage đã đạt QA của đúng tổ chức, công trình, revision, phiên bản, content hash và runtime. BE xác minh artifact, validation run, manifest và hash. Không chọn gói bất kỳ theo ID từ client.
- [ ] Ghim đúng gói khi tạo yêu cầu. Nếu gói bị thay hoặc không còn hợp lệ trước start, từ chối và yêu cầu chọn lại. Không tạo job, sao chép gói hoặc phát hành ngầm. Giữ khả năng tiếp tục và đồng bộ phiên cũ đã bắt đầu theo quyền đã cấp.
- [ ] QR chạy thử riêng, mã ngắn hạn dùng một lần. Xác minh tài khoản Tổ chức khi đổi mã và bắt đầu. Áp chính sách Trial/dịch vụ hiện hành tại start 3D, retry không tính lặp. Chế độ chạy thử không tạo suất hay lịch sử Học viên. Tách khỏi QR công trình.
- [ ] Đặc tả hành vi tương thích của phiên PlaytestPackage cũ và phương án quay lui nếu có thay đổi lưu trữ. Giữ nguyên kiểm tra kỹ thuật, thẩm định và phát hành.

## Bằng chứng yêu cầu

Kiểm thử trực tiếp API bằng chủ sở hữu, khác tổ chức, Admin, Học viên, quyền đã thu hồi, QR hết hạn hoặc dùng lại, gói sai hash, sai phiên bản, QA lỗi và runtime không hỗ trợ. Không cấp lượt sai. Gửi mẫu phản hồi đã khử dữ liệu riêng cho FE và Mobile.
