---
title: "Quyền và phiên bản"
status: pending
priority: P1
effort: "1d"
dependencies: []
---

# 01 · Quyền và phiên bản

**Chủ trì** [BE #259](https://github.com/Capstone-FA26SE186-Fire3D/BE/issues/259) phối hợp FE và AI. Kiểm tra lại trên nhánh task từ develop đã fetch và đối chiếu schema với BE trước khi ghép code thử.

## Hợp đồng cần thống nhất trước

- [ ] BE và AI chốt schema bản đồ có phiên bản, ví dụ hợp lệ, thiếu dữ liệu và phiên bản cũ. Xác thực nguồn IFC, geometry artifact, attempt, kích thước và hash bản đồ trước khi cung cấp cho FE. Không buộc worker cũ tạo đầu ra mới.
- [ ] BE kiểm tra actor, tổ chức, quyền công trình, job Android và phiên bản ở máy chủ khi tải và mở lượt. Phân biệt từ chối truy cập với job kết thúc. Không thay đổi endpoint editor dùng chung thành endpoint chỉ cho Org. Ghi ví dụ lỗi, test chéo tenant và quy tắc hết hạn cho FE.

## Công việc

- [ ] Tại src/features/scenarios/components/versions/versions-workspace.tsx, chỉ bật khi người dùng có vai trò OrganizationUser và organizationId khớp phiên bản. Không dùng canAct vì bao gồm Admin.
- [ ] Tại package-build-panel.tsx, dùng jobId do POST package-builds trả về và khôi phục từ use-version-jobs.ts khi tải lại. Chỉ nhận ReleasePackage hoặc PlaytestPackage đúng revisionId, scenarioVersionId và trạng thái Queued hoặc Running.
- [ ] Tạo src/features/scenarios/web-preview/scenario.ts. Dùng hợp đồng đã chốt ở BE #259. Kiểm tra buildingId, revisionId, schema, artifactId và hash bản đồ cùng pin hình học của stateSnapshot. Không dùng riêng editorPreview để mở lượt.
- [ ] Chỉ dùng URL ký từ server, tải không kèm cookie, không gửi token vào worker, không ghi URL hoặc mô hình vào log và bộ nhớ bền. Mỗi lần thử lại xin URL mới. Nếu BE không kiểm tra quyền theo tổ chức, dừng tích hợp và mở yêu cầu BE.
- [ ] Đổi user, tổ chức, phiên bản hoặc rời trang phải xóa dữ liệu, hủy fetch, worker và kết quả cũ. Ưu tiên kiểm tra identity trước khi render lại.

## Bổ sung sau rà soát

- [ ] Lấy stateSnapshot duy nhất từ ScenarioVersionDetail có id bằng scenarioVersionId của job. Thử hai phiên bản dùng chung bản đồ nhưng đổi Spawn và Goal.
- [ ] Khi nhận 401/403, mất vai trò, hết phiên hoặc đổi danh tính, dừng cả lượt đang chơi, xóa Canvas và hủy kết quả đến muộn. Kiểm tra lại quyền khi mở hoặc quay lại tab. Không xem URL đã ký là bằng chứng còn quyền.
- [ ] Đặt giới hạn thử nghiệm 96 MiB và 60 giây cho tải bản đồ. Đếm byte thực đọc theo luồng, kể cả khi thiếu Content-Length, hủy ngay lúc vượt ngưỡng. Chuyển ArrayBuffer bằng transfer list và kiểm tra hash trong worker.

## Kiểm chứng

Dùng tests/unit/web-preview.test.mjs với phiên bản sai, bản nháp, hash khác, job khác và trạng thái kết thúc. Dùng tài khoản khác tổ chức thử request trực tiếp, kỳ vọng 403 hoặc 404. Không đưa dữ liệu sai sang Canvas. Không tạo thêm yêu cầu dựng Android.
