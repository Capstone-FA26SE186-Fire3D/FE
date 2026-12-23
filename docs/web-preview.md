# Thử bố trí trên web · FE #324

Tổ chức vào phiên bản đã lưu, mở tab Dựng gói. Chơi thử 2D chỉ đọc dữ liệu. Khi cần thử Android, dựng gói 3D một lần, đợi kiểm tra đạt rồi mở tab Chạy thử. Mã QR của Tổ chức dùng riêng cho chạy thử. Học viên chỉ dùng gói đã phát hành.

## Hợp đồng đề xuất cho BE #259

GET /api/scenario-versions/{id}/web-preview cần phiên đăng nhập OrganizationUser có quyền với công trình và phiên bản. Không lưu cache phản hồi. BE đối chiếu Geometry Worker #180 và chỉ cấp quyền đọc sau khi attempt hoàn tất. Trả JSON gồm các trường sau.

| Trường | Yêu cầu |
|---|---|
| scenarioVersionId, scenarioHash, revisionId | Khớp phiên bản đã lưu trên FE |
| geometryArtifactId, geometrySha256 | Khớp stateSnapshot.geometry.artifactId và sha256Hash |
| sourceSha256, attemptId, mapArtifactId | Nguồn IFC, lần xử lý hợp lệ, mã bản đồ thuộc cùng revision |
| mapSha256, sizeBytes, url | SHA-256 dạng hex, số byte JSON đã giải mã HTTP, URL HTTPS ký ngắn hạn hỗ trợ CORS cho web |

Không đưa token vào URL bản đồ. Cấu hình kho cho GET không cookie và không chuyển hướng. Lỗi quyền hoặc bản đồ không có sẽ dừng 2D. Lỗi URL kho 401/403 cho phép xin URL mới một lần nếu toàn bộ định danh và hash không đổi. Chơi lại dùng lưới trong bộ nhớ của hộp thoại sau khi kiểm lại quyền. Cũng kiểm lại mỗi 30 giây và khi quay lại tab. Chuyển tab sẽ ngắt lượt thử và bắt đầu lại sau khi kiểm quyền.

BE cũng cần cập nhật playtest-availability và prepare để chọn đúng ReleasePackage đạt QA cho phiên bản đã lưu, trả artifactId và validationRunId đồng nhất. Phiên PlaytestPackage đã cấp vẫn có thể đọc theo ID. Việc chọn gói, đối chiếu hash, xét quyền và tính Trial thuộc BE.

## Giới hạn và kiểm tra

- Bản đồ fet3d.map2d/1 dùng mét Y-up, đa giác và điểm nối trong GLB. Áp dụng transform của tầng một lần cho placement. Mỗi lần chơi yêu cầu một Spawn, ít nhất một Goal. Không dự báo cháy lan, không thay kiểm tra trên thiết bị.
- Lưới 10 cm, chừa ba ô mỗi phía. Giới hạn thử nghiệm 96 MiB, 60 giây cho lượt đọc và xử lý, tổng 4 triệu ô và giới hạn độ phức tạp đa giác. Không tự kết nối cầu thang. Trường hợp mặt bằng thiếu sàn hoặc quá hẹp có thể bị từ chối.
- Mẫu map2d-three-floors.json sinh từ IFC tổng hợp P179-B của Unity #179 bằng Geometry Worker #180. Ca thử dùng cả phiên bản khóa thang trên và phiên bản mở.
- Chạy pnpm typecheck, pnpm test:unit, pnpm build rồi pnpm exec playwright test tests/e2e/scenario-versions.spec.ts tests/e2e/playtest.spec.ts. Các ca web mô phỏng BE. Khi đo thật, ghi 3 lần mở mới và 3 lần chơi lại cho từng IFC. Đọc mốc preview-open hoặc preview-replay tới preview-controls-ready trong Performance, kiểm tra thêm phím di chuyển đầu tiên. So tải, hash, giải mã, lưới và hiển thị theo mốc trong luồng chính và worker. Không lưu mã QR hoặc URL ký.
