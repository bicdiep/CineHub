# Mô-đun Đặt Vé & Quản Lý Giữ Chỗ (Booking & Ticketing Module)

Mô-đun chịu trách nhiệm quản lý toàn bộ vòng đời đặt vé xem phim trực tuyến trong hệ thống CineHub:

- Quản lý tồn kho ghế theo từng suất chiếu (`showtime_seat_inventory`).
- Cơ chế giữ chỗ tạm thời nguyên tử trong 10 phút (`Atomic Seat Holding` - UC07, `SCRUM-71` / `SCRUM-87`).
- Tiến trình quét dọn tự động ghế hết hạn (`Background Expiry Worker`).
- Đấu nối trực tiếp với mô-đun `accounts-permissions` (`SCRUM-70`) cho xác thực cookie phiên (`cinehub_session`), chống CSRF (`Origin` + `X-CSRF-Token`), phân quyền `CUSTOMER`, và tự động giải phóng ghế khi đăng xuất (`releaseHoldsOfSession`).
- Hợp đồng nội bộ cho giao dịch thanh toán giả lập và xuất vé điện tử mã QR (`Checkout & QR Tickets` - UC08, `SCRUM-89`).
- Lịch sử đặt vé và hủy vé theo chính sách rạp (UC09, UC10).

## Các Nguyên Tắc Giao Dịch & Bảo Mật Bắt Buộc

1. **Ranh giới giao dịch nằm ở tầng Service:** Mọi thao tác thay đổi dữ liệu giữ chỗ, thanh toán hoặc hủy vé phải mở transaction tường minh (`BEGIN ... COMMIT / ROLLBACK`) và tái sử dụng duy nhất một kết nối database client (`PoolClient`).
2. **Thứ tự khóa chống Deadlock:** Luôn tuân thủ thứ tự `session/user (FOR SHARE)` → `request_receipts` → `showtimes (FOR SHARE)` → `holds (FOR UPDATE)` → `showtime_seat_inventory` sắp xếp theo `seat_id` tăng dần (`FOR UPDATE`).
3. **Đồng bộ thời gian chuẩn CSDL:** Luôn đọc `clock_timestamp()` của PostgreSQL sau khi lấy khóa dòng để xác định mốc tạo và hạn dùng (`+600s`), triệt tiêu hoàn toàn nguy cơ lệch đồng hồ giữa các máy khách.
4. **Xác thực thật từ `accounts-permissions`:** Chỉ đọc danh tính khách hàng từ `req.auth` do middleware `accounts.authenticate` thiết lập sau khi kiểm tra chữ ký JWT trong HttpOnly cookie `cinehub_session` và trạng thái phiên trong bảng `sessions`. Không chấp nhận `userId`/`jti` từ header tự truyền hay body.
5. **Tham khảo đặc tả chi tiết:** Xem hợp đồng API tại `docs/api/SEAT_HOLDING_API_CONTRACT.md` và hướng dẫn tích hợp tại `docs/seat-holding-integration.md`.
