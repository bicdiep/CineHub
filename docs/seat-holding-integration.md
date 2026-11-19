# Tích hợp Dịch vụ Giữ chỗ Ghế (Seat-Holding Integration) — SCRUM-71 & SCRUM-87

## 1. Phạm vi (Scope)

Thư mục `backend/src/modules/booking-ticketing/` chứa toàn bộ tầng dịch vụ (`seat-hold.service.ts`), repository SQL tham số hóa (`seat-hold.repository.ts`), hợp đồng DTO/validation (`seat-hold.types.ts`), bộ điều khiển HTTP (`seat-hold.controller.ts`), bộ định tuyến được bảo vệ bởi `accounts-permissions` (`seat-hold.routes.ts`) và tiến trình nền quét dọn giữ chỗ hết hạn (`seat-hold.worker.ts`).

Mô-đun tích hợp đồng bộ với:

- Thiết kế CSDL CineHub v1.3 (`db/migrations/001_extensions_accounts.sql` và `db/migrations/004_booking.sql`), dùng chuỗi số thập phân an toàn cho `BIGINT` trên JSON và các bảng `users`, `sessions`, `holds`, `hold_items`, `showtime_seat_inventory`, `seat_type_prices`, `request_receipts`.
- Mô-đun `accounts-permissions` (`SCRUM-70`) trong `backend/src/app.ts`: mọi route đột biến giữ ghế đều đi qua chuỗi middleware `accounts.originGuard` → `accounts.authenticate` → `accounts.requireCsrf` → `accounts.requireRole('CUSTOMER')`; route đăng xuất `POST /api/v1/auth/logout` gọi trực tiếp `seatHoldingService.releaseHoldsOfSession(jti, tx)` trong cùng một transaction.

---

## 2. Đấu nối với Mô-đun `accounts-permissions` và UC07

### 2.1 Bảo vệ HTTP Routes (`seat-hold.routes.ts` & `app.ts`)

```ts
export const seatHoldingService = new SeatHoldingService(pool);

export const accounts = createAccountsModule({
  pool,
  config: accountsConfigFromEnv(env),
  allowedOrigins: env.ALLOWED_ORIGINS,
  secureCookies: env.NODE_ENV === 'production',
  revocation: seatHoldingService,
});

const seatHoldRouter = createSeatHoldRouter(new SeatHoldController(seatHoldingService), accounts);
app.use('/api/v1', seatHoldRouter);
app.use('/api', seatHoldRouter);
```

- **Xác thực phiên:** Đọc cookie HttpOnly `cinehub_session`, xác minh chữ ký JWT (`HS256`, `iss`, `aud`) và truy vấn trạng thái phiên hoạt động trong DB. Tuyệt đối không tin cậy header `x-user-id`, `x-session-id` hay JWT chưa xác minh.
- **Chống CSRF & Origin:** Mọi yêu cầu `POST` / `DELETE` phải có header `Origin` thuộc `ALLOWED_ORIGINS` (nếu sai trả `403 ORIGIN_NOT_ALLOWED`) và header `X-CSRF-Token` hợp lệ khớp HMAC-SHA256 của `jti` (nếu sai trả `403 CSRF_INVALID`).
- **Phân quyền vai trò:** Các endpoint tạo/tra cứu/hủy giữ ghế bắt buộc vai trò `CUSTOMER` (nếu là `ADMIN` hoặc `DISTRIBUTOR` trả `403 FORBIDDEN`).
- **Xem sơ đồ ghế công khai (`GET /api/v1/showtimes/:showtimeId/seat-map`):** Không bắt buộc đăng nhập. Nếu trình duyệt có cookie `cinehub_session` hợp lệ thuộc `CUSTOMER`, server xác minh thật qua `accounts.service.authenticate` và gắn `heldByMe: true` cho các ghế chính khách đó đang giữ. Cookie hết hạn/không hợp lệ hoặc tài khoản không phải `CUSTOMER` tự động chuyển về chế độ khách vãng lai (`heldByMe: false`).
- **Đăng xuất giải phóng ghế nguyên tử:** Khi khách hàng gọi `POST /api/v1/auth/logout`, `AccountsService.logout(jti)` khóa dòng `sessions(jti) FOR UPDATE`, gọi `seatHoldingService.releaseHoldsOfSession(jti, tx)`, cập nhật `revoked_at` và `COMMIT` trên **cùng một kết nối `PoolClient`**. Các phiên đăng nhập khác của cùng người dùng vẫn giữ nguyên trạng thái độc lập.

### 2.2 Hợp đồng tầng Service (`SeatHoldingService`)

```ts
// ctx được trích xuất duy nhất từ req.auth (đã xác minh bởi accounts.authenticate)
const ctx: CustomerSession = { userId: req.auth.userId, jti: req.auth.jti };

// 1. Tạo giữ chỗ nguyên tử 1–8 ghế trong 10 phút
await service.createHold(ctx, { showtimeId: '1', seatIds: ['10', '11'], idempotencyKey });

// 2. Tra cứu trạng thái và remainingSeconds thời gian thực
await service.getHoldStatus(ctx, holdId);

// 3. Hủy giữ chỗ chủ động
await service.releaseHold(ctx, { holdId: '5', idempotencyKey });

// 4. Lấy sơ đồ ghế (ctx = null nếu là khách vãng lai)
await service.getSeatMap(ctx, '1');

// 5. Hợp đồng nội bộ cho Thanh toán Checkout (SCRUM-89) trong cùng tx: PoolClient
const checkoutHold = await service.validateAndLockForCheckout(holdId, tx, customerId);
await service.convertHoldToBooking(holdId, bookingId, tx);
```

### 2.3 Quy tắc dữ liệu & giao thức

- **Định dạng dữ liệu:** Mọi ID, đơn giá và tổng tiền là chuỗi số thập phân (`BIGINT decimal strings`); mốc thời gian là chuỗi chuẩn ISO 8601 UTC.
- **Đơn vị tiền tệ:** Sử dụng duy nhất đơn vị tiền tệ chuẩn của bộ dữ liệu hiện tại (VND); bảng giá và chi tiết giữ chỗ lưu snapshot `unit_price` bất biến tại thời điểm giữ.
- **Khung lỗi đồng nhất:** Mọi phản hồi lỗi HTTP từ `accounts-permissions`, `booking-ticketing` và `app.ts` đều theo chuẩn `{ "error": { "code": "...", "message"?: "...", "unavailableSeatIds"?: [...], "fields"?: [...] } }`, tương thích trực tiếp với `frontend/src/shared/api/http.ts`.
- **Thời gian máy chủ (`serverTime`):** Luôn được làm mới ngay cả khi replay biên nhận `Idempotency-Key`, đồng thời tính lại `remainingSeconds` theo `expiresAt - serverTime` mà không gia hạn thêm hạn dùng gốc.

---

## 3. Tiến trình Quét Giải phóng Hết hạn Tự động (Background Expiry Worker)

- `SeatHoldExpiryWorker` khởi động cùng máy chủ API trong `backend/src/server.ts` và drain an toàn trước khi đóng `pool`.
- Biến môi trường:
  - `SEAT_HOLD_SWEEP_ENABLED` (mặc định `true`): đặt `false` khi chạy worker độc lập hoặc bảo trì CSDL.
  - `SEAT_HOLD_SWEEP_INTERVAL_MS` (mặc định `1000` ms, hợp lệ `10..60000`): chu kỳ quét ghế hết hạn.
  - `DB_POOL_MAX` (mặc định `20`, hợp lệ `1..100`): giới hạn tối đa kết nối PostgreSQL pool.
- Các chu kỳ quét không bao giờ chạy chồng chéo; nếu CSDL chưa chạy migration, worker ghi nhận `STORAGE_NOT_MIGRATED` và kiểm tra lại sau 30 giây mà không ảnh hưởng đến `/api/v1/health`.

---

## 4. Các Quy tắc Dữ liệu và Giao dịch Gốc

1. **Thứ tự khóa trên một `PoolClient` duy nhất:**
   `session/user (FOR SHARE)` → `request_receipts` → `showtimes (FOR SHARE)` → `holds (FOR UPDATE)` → `showtime_seat_inventory` sắp xếp theo `seat_id` tăng dần (`FOR UPDATE`).
2. **Kiểm tra thời gian sau khóa:** Luôn đọc lại `clock_timestamp()` sau khi nhận khóa dòng. Hạn dùng bằng đúng mốc thời gian đó cộng `600` giây. Suất chiếu đã bắt đầu/bị hủy hoặc phòng không ở trạng thái `ACTIVE` bị từ chối với `409 SHOWTIME_UNAVAILABLE`.
3. **Nguyên tử 1–8 ghế (All-or-Nothing):** Ghế đôi (`COUPLE`) tính là 1 đơn vị chọn. Giá vé đọc từ `seat_type_prices` phía server và lưu snapshot vào `hold_items`.
4. **Biên nhận Idempotency:** Cùng `Idempotency-Key` và payload chuẩn hóa sẽ replay kết quả cũ (`Idempotent-Replay: true`); đổi payload với cùng key trả `409 IDEMPOTENCY_KEY_REUSED`.
5. **Chính sách Zero-Ghost-Lock:** Ghế `HELD` quá hạn (`expires_at <= clock_timestamp()`) được xem là `AVAILABLE` ngay trên câu truy vấn SQL mà không cần đợi worker. Worker và thao tác giải phóng cũ không bao giờ xóa nhầm ghế `SOLD` hoặc ghế thuộc lượt giữ mới.
6. **Bảo toàn giao dịch thanh toán (`SCRUM-89`):** `validateAndLockForCheckout` khóa `showtime` → `hold` → `inventory` theo đúng thứ tự chống deadlock; `convertHoldToBooking` kiểm tra số dòng cập nhật khớp với `hold_items` (ném `SEAT_CONVERSION_FAILED` nếu bất khớp) trước khi đóng hold sang `CONVERTED`.

---

## 5. Kiểm thử và Xác minh

```bash
npm ci
npm run lint
npm run format:check
npm run typecheck
# Sử dụng CSDL chuyên dụng có tên chứa "test" (CI tự cấp PostgreSQL 18)
TEST_DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/cinehub_test npm test
npm run build
```

Bộ kiểm thử tự động tạo schema ngẫu nhiên cô lập và xóa sau khi chạy, bao phủ: xác thực cookie `cinehub_session` + CSRF + Origin + phân quyền `CUSTOMER`, chặn giả mạo header/JWT, đăng xuất giải phóng ghế nguyên tử, tranh chấp đồng thời 20 request, replay idempotency, worker không chồng chéo và hợp đồng checkout `SCRUM-89`.
