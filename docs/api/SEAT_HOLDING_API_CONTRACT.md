# CineHub — Đặc Tả API & Hợp Đồng Tích Hợp Giữ Ghế (Seat-Holding API Contract)

> **Mã công việc:** `SCRUM-87` (CH-70) — Tích hợp API Giữ Ghế, Đếm Ngược, Bảo Mật Phiên & Background Worker  
> **Đối tượng tích hợp:**
>
> - **Nguyễn Thanh Hạ Uyên** (`SCRUM-88` / CH-71: Giao diện sơ đồ ghế & bộ đếm ngược 10 phút)
> - **Ngô Thành Khang** (`SCRUM-89` / CH-72: Giao dịch thanh toán giả lập & xuất vé QR)
> - **Đoàn Hàm Triêm** (`SCRUM-97` / `SCRUM-92`: Kiểm thử tích hợp & kiểm thử đồng thời)  
>   **Tác giả:** Nguyễn Quốc Đạt (`SCRUM-87` Owner)  
>   **Phiên bản đồng bộ:** Khớp 100% với `accounts-permissions` (`SCRUM-70`) và schema `db/migrations/001`–`004` trên `main`

---

## 1. Tổng Quan Kiến Trúc & Bảo Mật Tích Hợp

Hệ thống đặt vé CineHub áp dụng cơ chế **Atomic Seat Holding** (giữ ghế tạm thời nguyên tử) trong đúng **10 phút (600 giây)** và được đấu nối trực tiếp với mô-đun xác thực **`accounts-permissions`** (`SCRUM-70`).

### 1.1 Yêu Cầu Xác Thực & Chống CSRF (Đồng bộ `accounts-permissions`)

Toàn bộ API giữ ghế tuân thủ tuyệt đối cơ chế bảo mật phiên của CineHub (`frontend/src/shared/api/http.ts` và `docs/accounts-integration.md`):

1. **Cookie phiên HttpOnly (`cinehub_session`):**
   - Được cấp khi đăng nhập thành công tại `POST /api/v1/auth/login` (`HttpOnly`, `SameSite=Lax`, `Path=/`).
   - Frontend gửi kèm `credentials: 'same-origin'` (hoặc `credentials: 'include'` nếu cross-origin hợp lệ).
   - **Không** hỗ trợ truyền `Authorization: Bearer` hay header giả lập `x-user-id` / `x-session-id` trong runtime thực tế.
2. **Bảo vệ `Origin` cho mọi request đột biến (`POST`, `DELETE`):**
   - Trình duyệt gửi header `Origin` thuộc danh sách `ALLOWED_ORIGINS` (mặc định `http://localhost:5173`, `http://localhost:8080`).
   - Sai hoặc thiếu `Origin` → `403 { "error": { "code": "ORIGIN_NOT_ALLOWED" } }`.
3. **Bảo vệ `X-CSRF-Token` cho mọi request đột biến (`POST`, `DELETE`):**
   - Lấy `csrfToken` từ phản hồi `POST /api/v1/auth/login` hoặc `GET /api/v1/auth/me` (lưu trong bộ nhớ JS, không lưu `localStorage`) và gửi qua header `X-CSRF-Token`.
   - Sai hoặc thiếu `X-CSRF-Token` → `403 { "error": { "code": "CSRF_INVALID" } }`.
4. **Phân quyền `CUSTOMER`:**
   - Chỉ tài khoản có vai trò `CUSTOMER` đang `ACTIVE` mới được tạo, xem chi tiết hoặc hủy lượt giữ ghế (`ADMIN` / `DISTRIBUTOR` bị từ chối với `403 { "error": { "code": "FORBIDDEN" } }`).
5. **Tự động nhả ghế khi đăng xuất (`POST /api/v1/auth/logout`):**
   - Khi khách hàng đăng xuất, `AccountsService.logout` khóa phiên `FOR UPDATE`, gọi `seatHoldingService.releaseHoldsOfSession(jti, tx)` trong cùng transaction DB để lập tức giải phóng toàn bộ ghế đang giữ của phiên đó về `AVAILABLE`.

### 1.2 Nguyên Tắc Vận Hành Cốt Lõi

- **Server Time làm chuẩn duy nhất:** Mọi mốc `expiresAt`, `serverTime`, `remainingSeconds` đều tính từ `clock_timestamp()` của PostgreSQL sau khi nhận khóa dòng.
- **Idempotency chuẩn ngân hàng:** Mọi thao tác `POST` / `DELETE` hỗ trợ `Idempotency-Key` (header hoặc body) và trả header `Idempotent-Replay: true|false`. Khi replay, `serverTime` và `remainingSeconds` luôn được cập nhật theo thời gian thực hiện tại mà không gia hạn thêm `expiresAt`.
- **Thu hồi ghế hết hạn 2 tầng:**
  - _Tầng đọc/ghi tức thì (Lazy On-Read):_ Mọi truy vấn kiểm tra `expires_at <= clock_timestamp()` để coi ghế quá hạn là `AVAILABLE` ngay lập tức.
  - _Tầng nền định kỳ (Eager Background Worker):_ `SeatHoldExpiryWorker` chạy nền định kỳ (`SEAT_HOLD_SWEEP_INTERVAL_MS`, mặc định `1000ms`), dọn bản ghi hết hạn về `EXPIRED` và giải phóng kho ghế.

---

## 2. Đặc Tả Các API Endpoints

Prefix chính thức theo chuẩn hệ thống (`VITE_API_BASE_URL=/api/v1`): **`/api/v1/...`**  
_(Hỗ trợ thêm alias tương thích `/api/...` với hành vi và bảo mật hoàn toàn giống nhau)._

Mọi phản hồi từ nhóm API giữ ghế đều gắn header `Cache-Control: no-store`.

### Bảng Tổng Hợp Endpoint

|  STT  | Phương thức | Endpoint URI (chính thức)                                   | Yêu cầu bảo mật                                                        | Mục đích sử dụng                                                                                   |
| :---: | :---------: | :---------------------------------------------------------- | :--------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| **1** |    `GET`    | `/api/v1/showtimes/:showtimeId/seat-map` _(alias `/seats`)_ | Công khai _(tuỳ chọn cookie `cinehub_session` để tính `heldByMe`)_     | Lấy sơ đồ ghế, giá vé, trạng thái hiệu lực (`AVAILABLE`, `HELD`, `SOLD`, `BLOCKED`, `UNAVAILABLE`) |
| **2** |   `POST`    | `/api/v1/showtimes/:showtimeId/holds`                       | Cookie `cinehub_session` + `Origin` + `X-CSRF-Token` + role `CUSTOMER` | Giữ nguyên tử 1–8 ghế trong 10 phút, trả về countdown & snapshot giá                               |
| **3** |    `GET`    | `/api/v1/holds/:holdId`                                     | Cookie `cinehub_session` + role `CUSTOMER`                             | Tra cứu trạng thái lượt giữ và `remainingSeconds` thời gian thực                                   |
| **4** |  `DELETE`   | `/api/v1/holds/:holdId`                                     | Cookie `cinehub_session` + `Origin` + `X-CSRF-Token` + role `CUSTOMER` | Hủy giữ ghế chủ động (khi bấm Quay lại / Cancel)                                                   |
| **-** |   `POST`    | `/api/v1/holds/:holdId/release`                             | Cookie `cinehub_session` + `Origin` + `X-CSRF-Token` + role `CUSTOMER` | Alias cho `DELETE /api/v1/holds/:holdId`                                                           |

---

### Endpoint 1: Lấy Sơ Đồ Ghế & Trạng Thái Khả Dụng

- **URI:** `GET /api/v1/showtimes/:showtimeId/seat-map` _(alias: `GET /api/v1/showtimes/:showtimeId/seats`)_
- **Bảo mật:** Công khai. Nếu trình duyệt gửi kèm cookie `cinehub_session` hợp lệ của một `CUSTOMER`, trường `heldByMe` sẽ là `true` đối với các ghế chính khách đó đang giữ. Cookie hết hạn hoặc tài khoản `ADMIN` / `DISTRIBUTOR` vẫn xem được sơ đồ với `heldByMe: false`.
- **Path Parameters:** `showtimeId` (chuỗi số nguyên dương BIGINT, VD: `"1"`).

#### Response `200 OK`

```json
{
  "showtimeId": "1",
  "serverTime": "2026-11-18T09:32:00.000Z",
  "bookable": true,
  "room": {
    "id": "1",
    "name": "Screen 01 - Cinema A",
    "screenType": "2D",
    "gridRows": 10,
    "gridCols": 12
  },
  "seats": [
    {
      "seatId": "1",
      "rowCode": "A",
      "row_code": "A",
      "seatNumber": 1,
      "seat_number": 1,
      "label": "A1",
      "gridRow": 1,
      "gridCol": 1,
      "colSpan": 1,
      "seatType": "STANDARD",
      "state": "AVAILABLE",
      "heldByMe": false,
      "unitPrice": "90000"
    },
    {
      "seatId": "7",
      "rowCode": "B",
      "row_code": "B",
      "seatNumber": 1,
      "seat_number": 1,
      "label": "B1",
      "gridRow": 2,
      "gridCol": 1,
      "colSpan": 1,
      "seatType": "VIP",
      "state": "HELD",
      "heldByMe": true,
      "unitPrice": "120000"
    },
    {
      "seatId": "8",
      "rowCode": "C",
      "row_code": "C",
      "seatNumber": 4,
      "seat_number": 4,
      "label": "C4",
      "gridRow": 3,
      "gridCol": 7,
      "colSpan": 2,
      "seatType": "COUPLE",
      "state": "HELD",
      "heldByMe": true,
      "unitPrice": "200000"
    },
    {
      "seatId": "9",
      "rowCode": "C",
      "row_code": "C",
      "seatNumber": 5,
      "seat_number": 5,
      "label": "C5",
      "gridRow": 3,
      "gridCol": 9,
      "colSpan": 1,
      "seatType": "STANDARD",
      "state": "SOLD",
      "heldByMe": false,
      "unitPrice": "90000"
    },
    {
      "seatId": "10",
      "rowCode": "D",
      "row_code": "D",
      "seatNumber": 1,
      "seat_number": 1,
      "label": "D1",
      "gridRow": 4,
      "gridCol": 1,
      "colSpan": 1,
      "seatType": "STANDARD",
      "state": "BLOCKED",
      "heldByMe": false,
      "unitPrice": "90000"
    }
  ]
}
```

#### Quy Tắc Mapping Sơ Đồ & Nhãn Ghế (UI Prototype v1.0 §4.7 & §4.21)

- **Nhãn ghế (`label` / `rowCode` / `seatNumber`):**
  - `rowCode` (alias `row_code`): Chữ cái hàng ghế (A, B, C...).
  - `seatNumber` (alias `seat_number`): Số thứ tự ghế trong hàng (1, 2, 3...).
  - `label`: Chuỗi định danh ghế trực quan cho khách hàng (kết hợp `rowCode + seatNumber`, VD: `"A1"`, `"B1"`, `"C4"`, `"C5"` theo Screen 06 tr. 26–27).
- **Toạ độ lưới phòng chiếu (`gridRow`, `gridCol`, `colSpan`):**
  - Khung phòng chiếu được định nghĩa bởi `room.gridRows` và `room.gridCols`.
  - Mỗi ghế nằm tại toạ độ hàng `gridRow` và cột bắt đầu `gridCol` (1-based).
  - Ghế đơn (`STANDARD`, `VIP`) có `colSpan = 1`.
  - Ghế đôi (`COUPLE`) chiếm 2 vị trí liền kề trên giao diện với `colSpan = 2` (Screen 06).
  - **Lối đi & ô trống (Screen A5, tr. 51):** Bất kỳ vị trí toạ độ `(r, c)` nào trong khoảng `1 <= r <= gridRows` và `1 <= c <= gridCols` không có bản ghi ghế tương ứng sẽ được coi là lối đi (aisle/walkway) hoặc khoảng trống được thiết lập bởi Quản trị viên. Frontend dựng CSS Grid `grid-template-columns: repeat(gridCols, ...)` và đặt ghế theo `gridRow`/`gridCol`/`colSpan`.

#### Bố Cục Sơ Đồ & Thông Tin Suất Chiếu (bổ sung bởi SCRUM-88 / CH-71)

Mỗi ghế có thêm `rowLabel` (cùng giá trị với `rowCode`), `seatNumber` (nhãn hiển thị `A1`), `gridRow`, `gridCol` và `colSpan` (`2` = ghế đôi, vẫn tính là 1 ghế trong giới hạn 8 ghế). Ngoài `room`, phản hồi có thêm đối tượng `showtime` để hiển thị tiêu đề trang chọn ghế:

```json
{
  "showtime": {
    "movieId": "2",
    "movieTitle": "Tên phim",
    "roomName": "Demo R1",
    "screenType": "2D",
    "startTime": "2026-11-20T07:00:00.000Z",
    "date": "2026-11-20",
    "time": "14:00",
    "gridRows": 3,
    "gridCols": 6
  },
  "seats": [
    {
      "seatId": "13",
      "seatType": "COUPLE",
      "state": "AVAILABLE",
      "heldByMe": false,
      "unitPrice": "200000",
      "rowLabel": "C",
      "seatNumber": 1,
      "gridRow": 3,
      "gridCol": 1,
      "colSpan": 2
    }
  ]
}
```

`date` / `time` là ngày giờ địa phương của rạp (`Asia/Ho_Chi_Minh`), giống API suất chiếu của catalog. Frontend làm mới sơ đồ ghế mỗi 1 giây (F3.2 / NFR2: thay đổi hiển thị trong vòng 2 giây).

#### Quy Tắc Trạng Thái Ghế (`state`)

- `AVAILABLE`: Ghế trống, có thể chọn (bao gồm ghế từng bị giữ nhưng đã quá hạn `expires_at <= serverTime`).
- `HELD`: Ghế đang được giữ trong hạn 10 phút (`heldByMe: true` nếu thuộc chính khách đang đăng nhập).
- `SOLD`: Ghế đã thanh toán và xuất vé.
- `BLOCKED`: Ghế bị khóa kỹ thuật/bảo trì (`seats.is_blocked = true`).
- `UNAVAILABLE`: Thiếu dòng tồn kho tương ứng trong `showtime_seat_inventory`.

#### Lỗi Có Thể Gặp

- `400 INVALID_INPUT`: `showtimeId` không phải BIGINT hợp lệ.
- `404 SHOWTIME_NOT_FOUND`: Không tìm thấy suất chiếu.

---

### Endpoint 2: Giữ Ghế Nguyên Tử (10-Minute Hold)

- **URI:** `POST /api/v1/showtimes/:showtimeId/holds`
- **Headers bắt buộc:**
  - `Content-Type: application/json`
  - `Cookie: cinehub_session=<jwt>` (trình duyệt tự gửi với `credentials: 'same-origin'`)
  - `Origin: <allowed-origin>` (VD: `http://localhost:5173`)
  - `X-CSRF-Token: <csrf-token>` (từ `/api/v1/auth/login` hoặc `/api/v1/auth/me`)
- **Headers khuyến nghị:**
  - `Idempotency-Key: <uuid-v4>` (có thể truyền qua header hoặc trường `idempotencyKey` trong body; nếu bỏ qua server tự sinh UUID cho lần gọi đơn lẻ).
- **Request Body:**

```json
{
  "seatIds": ["7", "8"],
  "idempotencyKey": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"
}
```

#### Response `201 Created`

- **Response Header:** `Idempotent-Replay: false` (hoặc `true` khi gửi lại cùng `Idempotency-Key` và cùng tập ghế).

```json
{
  "holdId": "101",
  "showtimeId": "1",
  "expiresAt": "2026-11-18T09:42:00.000Z",
  "serverTime": "2026-11-18T09:32:00.000Z",
  "remainingSeconds": 600,
  "totalAmount": "320000",
  "items": [
    {
      "seatId": "7",
      "seatTypeId": "2",
      "seatType": "VIP",
      "unitPrice": "120000"
    },
    {
      "seatId": "8",
      "seatTypeId": "3",
      "seatType": "COUPLE",
      "unitPrice": "200000"
    }
  ]
}
```

#### Các Lỗi Có Thể Xảy Ra (Chuẩn `{ "error": { ... } }`)

- **`400 Bad Request`:**
  - `INVALID_INPUT`: `seatIds` rỗng, vượt quá 8 ghế, trùng lặp phần tử, hoặc `showtimeId` không hợp lệ.
  - `INVALID_SEATS`: Ghế không tồn tại, bị khóa kỹ thuật (`BLOCKED`), ngừng hoạt động, hoặc thuộc phòng chiếu khác.
  - `MALFORMED_JSON`: Body JSON sai cú pháp.
- **`401 Unauthorized`:**
  - `SESSION_INVALID`: Chưa đăng nhập, cookie `cinehub_session` thiếu/hết hạn/bị thu hồi.
- **`403 Forbidden`:**
  - `ORIGIN_NOT_ALLOWED`: Thiếu hoặc sai header `Origin`.
  - `CSRF_INVALID`: Thiếu hoặc sai header `X-CSRF-Token`.
  - `FORBIDDEN`: Tài khoản không có vai trò `CUSTOMER` (VD: `ADMIN` hoặc `DISTRIBUTOR`).
- **`404 Not Found`:**
  - `SHOWTIME_NOT_FOUND`: Suất chiếu không tồn tại.
- **`409 Conflict`:**
  - `SEAT_CONFLICT`: Có ít nhất một ghế đã bị người khác giữ hoặc đã bán:
    ```json
    {
      "error": {
        "code": "SEAT_CONFLICT",
        "message": "Một hoặc nhiều ghế đã được giữ hoặc đã bán.",
        "unavailableSeatIds": ["8"]
      }
    }
    ```
  - `SHOWTIME_UNAVAILABLE`: Suất chiếu đã bắt đầu, bị hủy, hoặc phòng chiếu không hoạt động.
  - `PRICE_UNAVAILABLE`: Chưa cấu hình giá hiệu lực cho loại ghế được chọn.
  - `IDEMPOTENCY_KEY_REUSED`: Tái sử dụng cùng `Idempotency-Key` với danh sách ghế hoặc suất chiếu khác.
- **`503 Service Unavailable`:**
  - `REQUEST_PENDING`: Yêu cầu trùng `Idempotency-Key` đang được xử lý song song.

---

### Endpoint 3: Truy Vấn Trạng Thái Lượt Giữ & Đồng Bộ Đếm Ngược

- **URI:** `GET /api/v1/holds/:holdId`
- **Bảo mật:** Cookie `cinehub_session` + role `CUSTOMER`.

#### Response `200 OK`

```json
{
  "holdId": "101",
  "showtimeId": "1",
  "status": "ACTIVE",
  "expiresAt": "2026-11-18T09:42:00.000Z",
  "serverTime": "2026-11-18T09:35:30.000Z",
  "remainingSeconds": 390,
  "totalAmount": "320000",
  "items": [
    {
      "seatId": "7",
      "seatTypeId": "2",
      "seatType": "VIP",
      "unitPrice": "120000"
    },
    {
      "seatId": "8",
      "seatTypeId": "3",
      "seatType": "COUPLE",
      "unitPrice": "200000"
    }
  ]
}
```

_(Nếu lượt giữ đã quá hạn tại thời điểm truy vấn, server trả về `status: "EXPIRED"` và `remainingSeconds: 0`)._

#### Lỗi

- `400 INVALID_INPUT`: `holdId` không hợp lệ.
- `401 SESSION_INVALID`: Phiên đăng nhập không hợp lệ.
- `403 FORBIDDEN`: Không phải tài khoản `CUSTOMER`.
- `404 HOLD_NOT_FOUND`: Không tồn tại hoặc lượt giữ thuộc về khách hàng khác (không để lộ sự tồn tại của hold người khác).

---

### Endpoint 4: Hủy Giữ Ghế Sớm (User Releases Hold)

- **URI:** `DELETE /api/v1/holds/:holdId` _(alias: `POST /api/v1/holds/:holdId/release`)_
- **Bảo mật:** Cookie `cinehub_session` + `Origin` + `X-CSRF-Token` + role `CUSTOMER`.
- **Headers tuỳ chọn:** `Idempotency-Key: <uuid-v4>`.
- **Ghi chú tích hợp Frontend (`SCRUM-88` — Hạ Uyên):** Helper `frontend/src/shared/api/http.ts` hiện hỗ trợ `method?: 'GET' | 'POST'`, nên FE có thể gọi ngay alias `POST /api/v1/holds/:holdId/release` mà không cần sửa `http.ts` (hoặc mở rộng `http.ts` thêm `'DELETE'` nếu muốn dùng `DELETE /api/v1/holds/:holdId`).

#### Response `200 OK`

```json
{
  "holdId": "101",
  "releasedSeatIds": ["7", "8"],
  "status": "RELEASED",
  "serverTime": "2026-11-18T09:36:15.000Z"
}
```

- Trường `status` luôn phản ánh **đúng trạng thái thực tế trong CSDL** (`"RELEASED"` hoặc `"EXPIRED"`):
  - Nếu hold đang `ACTIVE` và còn hạn: giải phóng ghế về `AVAILABLE` và trả `status: "RELEASED"`.
  - Nếu hold đang `ACTIVE` nhưng đã quá `expires_at` (trước khi worker quét): giải phóng ghế về `AVAILABLE`, đóng hold thành `EXPIRED` và trả `status: "EXPIRED"`.
  - Nếu hold đã `EXPIRED` (sau khi worker quét) hoặc đã `RELEASED` trước đó: trả `200 OK` idempotent với `releasedSeatIds: []` và đúng `status` thực tế (`"EXPIRED"` hoặc `"RELEASED"`).

#### Lỗi Có Thể Gặp

- `400 INVALID_INPUT`: `holdId` không phải BIGINT hợp lệ.
- `401 SESSION_INVALID`: Phiên đăng nhập không hợp lệ hoặc hết hạn.
- `403 ORIGIN_NOT_ALLOWED` / `CSRF_INVALID` / `FORBIDDEN`: Sai `Origin`, sai `X-CSRF-Token` hoặc tài khoản không có vai trò `CUSTOMER`.
- `404 HOLD_NOT_FOUND`: Không tồn tại hoặc lượt giữ thuộc về khách hàng khác.
- `409 HOLD_NOT_ACTIVE`: Lượt giữ đã được chuyển thành đơn đặt vé hoàn tất (`CONVERTED`) — không thể hủy bằng endpoint nhả giữ ghế.
- `409 IDEMPOTENCY_KEY_REUSED`: Tái sử dụng cùng `Idempotency-Key` với `holdId` khác.

---

## 3. Cơ Chế Đếm Ngược & Đồng Bộ Frontend (Dành Cho Hạ Uyên — `SCRUM-88`)

```mermaid
sequenceDiagram
    autonumber
    actor Customer as Khách hàng
    participant UI as Seat Map UI (Uyên - SCRUM-88)
    participant API as CineHub Backend (SCRUM-70 & SCRUM-87)
    participant DB as PostgreSQL 18

    Customer->>UI: Chọn ghế & nhấn "Tiếp tục"
    UI->>API: POST /api/v1/showtimes/:id/holds (Cookie + X-CSRF-Token + Origin)
    API->>DB: Verify session -> BEGIN TX -> Lock seats -> Tạo hold 600s
    DB-->>API: holdId, expiresAt, serverTime
    API-->>UI: 201 Created (remainingSeconds, serverTime, expiresAt)

    Note over UI: Bù lệch đồng hồ thiết bị:<br/>offset = Date.parse(serverTime) - Date.now()<br/>targetEnd = Date.parse(expiresAt)

    loop Mỗi 1 giây (Local UI Timer)
        UI->>UI: remaining = Math.max(0, Math.floor((targetEnd - (Date.now() + offset)) / 1000))
        UI->>Customer: Hiển thị mm:ss (09:59 ... 00:01)
    end

    alt Hết 10 phút chưa thanh toán
        UI->>Customer: Hiển thị thông báo hết hạn giữ ghế (A2 theo UCS v1.2 §2.7.2.2)
        UI->>API: GET /api/v1/showtimes/:id/seat-map (Làm mới sơ đồ ghế)
    else Chuyển sang thanh toán (Checkout)
        UI->>Customer: Chuyển hướng sang trang Thanh toán kèm holdId
    end
```

### TypeScript Helper Mẫu Cho Frontend (`useCountdown.ts`)

```typescript
export interface HoldCountdownSync {
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
}

export function createCountdownController(
  sync: HoldCountdownSync,
  onTick: (secondsLeft: number, formatted: string) => void,
  onExpired: () => void,
) {
  const serverTimeMs = Date.parse(sync.serverTime);
  const expiresAtMs = Date.parse(sync.expiresAt);
  const clientClockSkewMs = serverTimeMs - Date.now();
  let timerId: ReturnType<typeof setInterval> | null = null;
  let isStopped = false;

  function calculateSecondsRemaining(): number {
    const estimatedServerNow = Date.now() + clientClockSkewMs;
    return Math.max(0, Math.floor((expiresAtMs - estimatedServerNow) / 1000));
  }

  function stop() {
    isStopped = true;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  function tick() {
    if (isStopped) return;
    const remaining = calculateSecondsRemaining();
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    onTick(remaining, `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`);
    if (remaining <= 0) {
      stop();
      onExpired();
    }
  }

  function start() {
    if (isStopped) return;
    tick();
    if (!isStopped && calculateSecondsRemaining() > 0) {
      timerId = setInterval(tick, 1000);
    }
  }

  return { start, stop, calculateSecondsRemaining };
}
```

---

## 4. Hợp Đồng Dịch Vụ Nội Bộ Cho Thanh Toán (Dành Cho Khang — `SCRUM-89`)

Trong luồng thanh toán giả lập UC08, toàn bộ thao tác kiểm tra hold, tạo `bookings`, tạo `tickets`, ghi nhận `payments` và chuyển trạng thái ghế sang `SOLD` phải diễn ra trong **duy nhất 1 PostgreSQL Transaction** (`tx: PoolClient`).

`SeatHoldingService` cung cấp 2 phương thức nội bộ (được export sẵn dưới dạng instance `seatHoldingService` từ `backend/src/app.ts` hoặc khởi tạo từ cùng `pool`):

### 4.1 `validateAndLockForCheckout(holdId, tx, customerId?)`

```typescript
async validateAndLockForCheckout(
  holdId: string,
  tx: PoolClient,
  customerId?: string,
): Promise<CheckoutHoldView>
```

- **Thứ tự khóa chống deadlock:** Tuân thủ nghiêm ngặt thứ tự khóa toàn hệ thống: `showtimes (FOR SHARE)` → `holds (FOR UPDATE)` → `showtime_seat_inventory ORDER BY seat_id ASC (FOR UPDATE)`.
- **Kiểm tra trạng thái & thời gian suất chiếu (Đồng bộ SAD v1.0 §4.3.1 & UCS v1.2 §2.8.4):**
  - Ngay sau khi nhận khóa `showtimes (FOR SHARE)`, kiểm tra:
    1. Trạng thái suất chiếu: `showtimes.status === 'SCHEDULED'`.
    2. Trạng thái phòng chiếu: `rooms.status === 'ACTIVE'`.
    3. Giờ bắt đầu suất chiếu: `showtimes.start_time > clock_timestamp()`.
  - **Quy tắc checkout sau giờ chiếu:** Nếu suất chiếu đã bắt đầu (`showtimes.start_time <= clock_timestamp()`), giao dịch checkout bị **từ chối ngay lập tức** với ngoại lệ `SeatHoldError(409, 'SHOWTIME_UNAVAILABLE')`. Đồng bộ tuyệt đối với SAD v1.0 §4.3.1 quy định: dù lượt giữ ghế có thời hạn tối đa 10 phút, cả thao tác tạo hold lẫn checkout đều từ chối suất chiếu đã bắt đầu nhằm bảo đảm toàn vẹn quy tắc kinh doanh (không thể bán vé cho phim đã khởi chiếu).
- **Kiểm tra thời hạn giữ ghế:** Sau khi nhận đủ khóa dòng, kiểm tra `clock_timestamp()` từ CSDL: nếu `hold.status !== 'ACTIVE'` hoặc `hold.expires_at <= clock_timestamp()`, ném `SeatHoldError(409, 'HOLD_EXPIRED')`.
- **Kiểm tra toàn vẹn kho ghế:** Xác minh toàn bộ ghế trong `hold_items` vẫn đang ở trạng thái `HELD` cho đúng `holdId`; nếu có bất kỳ sai lệch nào, ném `SeatHoldError(409, 'SEAT_INVENTORY_MISMATCH')`.
- **Dữ liệu trả về:** Trả về `CheckoutHoldView` chứa `holdId`, `showtimeId`, `userId`, `expiresAt`, `remainingSeconds`, danh sách `items` (`seatId`, `seatTypeId`, `seatType`, `unitPrice`) và `totalAmount`.

### 4.2 `convertHoldToBooking(holdId, bookingId, tx)`

```typescript
async convertHoldToBooking(
  holdId: string,
  bookingId: string,
  tx: PoolClient,
): Promise<void>
```

- Thực thi đầy đủ thứ tự khóa chống deadlock 6 bước (`showtimes FOR SHARE` → `holds FOR UPDATE` → `showtime_seat_inventory ORDER BY seat_id ASC FOR UPDATE`) và lấy `clock_timestamp()` **sau khi có đủ khóa**:
  - Kiểm tra `showtimes.status === 'SCHEDULED'`, `rooms.status === 'ACTIVE'`, và `showtimes.start_time > now` (`409 SHOWTIME_UNAVAILABLE` đồng bộ SAD v1.0 §4.3.1).
  - Kiểm tra `holds.status === 'ACTIVE'` (`409 HOLD_NOT_ACTIVE`) và `holds.expires_at > now` (`409 HOLD_EXPIRED`).
- Cập nhật `showtime_seat_inventory` từ `HELD` sang `SOLD` (`booking_id = $3, hold_id = NULL, expires_at = NULL`).
- Kiểm tra bắt buộc số dòng cập nhật phải `> 0` và khớp chính xác với số ghế trong `hold_items`; nếu bất khớp ném `SeatHoldError(500, 'SEAT_CONVERSION_FAILED')` để rollback toàn bộ giao dịch.
- Cập nhật `holds` sang `status = 'CONVERTED', closed_at = now`.

### Code Mẫu Tích Hợp Checkout Khớp Schema `db/migrations/004_booking.sql`

```typescript
import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { SeatHoldingService } from '../booking-ticketing/seat-hold.service.js';
import { SeatHoldError } from '../booking-ticketing/seat-hold.types.js';

export class CheckoutPaymentService {
  constructor(
    private readonly pool: Pool,
    private readonly seatHoldService: SeatHoldingService,
  ) {}

  async processCheckout(customerId: string, holdId: string) {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='3s'");
      await tx.query("SET LOCAL statement_timeout='5s'");

      // BƯỚC 1: Xác thực & khóa hold + kho ghế theo thứ tự chống deadlock
      const holdInfo = await this.seatHoldService.validateAndLockForCheckout(
        holdId,
        tx,
        customerId,
      );

      // BƯỚC 2: Tạo bản ghi Booking (khớp cột db/migrations/004_booking.sql)
      const bookingCode = `CH-${randomUUID().slice(0, 8).toUpperCase()}`;
      const booking = (
        await tx.query<{ id: string }>(
          `INSERT INTO bookings(booking_code, hold_id, user_id, showtime_id, status, total_amount)
           VALUES($1, $2, $3, $4, 'VALID', $5) RETURNING id`,
          [bookingCode, holdInfo.holdId, customerId, holdInfo.showtimeId, holdInfo.totalAmount],
        )
      ).rows[0];

      // BƯỚC 3: Tạo bản ghi Payment (SIMULATED / SUCCESS)
      await tx.query(
        `INSERT INTO payments(user_id, showtime_id, hold_id, booking_id, amount, method, status)
         VALUES($1, $2, $3, $4, $5, 'SIMULATED', 'SUCCESS')`,
        [customerId, holdInfo.showtimeId, holdInfo.holdId, booking.id, holdInfo.totalAmount],
      );

      // BƯỚC 4: Tạo vé điện tử & mã QR cho từng ghế
      for (const item of holdInfo.items) {
        const qrCode = `CINEHUB-${booking.id}-${item.seatId}-${randomUUID()}`;
        await tx.query(
          `INSERT INTO tickets(booking_id, showtime_id, seat_id, seat_type_id, unit_price, qr_code, status)
           VALUES($1, $2, $3, $4, $5, $6, 'VALID')`,
          [booking.id, holdInfo.showtimeId, item.seatId, item.seatTypeId, item.unitPrice, qrCode],
        );
      }

      // BƯỚC 5: Chuyển kho ghế sang SOLD & đóng hold thành CONVERTED
      await this.seatHoldService.convertHoldToBooking(holdInfo.holdId, booking.id, tx);

      await tx.query('COMMIT');
      return {
        bookingId: booking.id,
        bookingCode,
        showtimeId: holdInfo.showtimeId,
        totalAmount: holdInfo.totalAmount,
        seatIds: holdInfo.items.map((i) => i.seatId),
      };
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      if (error instanceof SeatHoldError && error.code === 'HOLD_EXPIRED') {
        throw new Error('Phiên thanh toán thất bại: Thời gian giữ ghế 10 phút đã hết hạn.');
      }
      throw error;
    } finally {
      tx.release();
    }
  }
}
```

---

## 5. TypeScript Interfaces Chuẩn Cho Toàn Đội

```typescript
export interface HoldItem {
  seatId: string;
  seatTypeId: string;
  seatType: 'STANDARD' | 'VIP' | 'COUPLE' | string;
  unitPrice: string; // BIGINT dạng chuỗi số thập phân (VND)
  rowCode?: string;
  row_code?: string;
  seatNumber?: number;
  seat_number?: number;
  label?: string; // e.g. "C4"
}

export interface HoldResponse {
  holdId: string;
  showtimeId: string;
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
  items: HoldItem[];
  totalAmount: string;
}

export interface HoldStatusResponse {
  holdId: string;
  showtimeId: string;
  status: 'ACTIVE' | 'EXPIRED' | 'RELEASED' | 'CONVERTED';
  expiresAt: string;
  serverTime: string;
  remainingSeconds: number;
  items: HoldItem[];
  totalAmount: string;
}

export interface SeatMapItem {
  seatId: string;
  rowLabel: string;
  rowCode: string; // alias của rowLabel
  row_code: string;
  seatNumber: number;
  seat_number: number;
  label: string; // e.g. "A1", "C4"
  gridRow: number;
  gridCol: number;
  colSpan: number; // 2 = ghế đôi
  seatType: 'STANDARD' | 'VIP' | 'COUPLE' | string;
  state: 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED' | 'UNAVAILABLE';
  heldByMe: boolean;
  unitPrice: string | null;
}

export interface SeatMapRoom {
  id: string;
  name: string;
  screenType: string;
  gridRows: number;
  gridCols: number;
}

export interface SeatMapResponse {
  showtimeId: string;
  serverTime: string;
  bookable: boolean;
  showtime: {
    movieId: string | null;
    movieTitle: string | null;
    roomName: string;
    screenType: string;
    startTime: string;
    date: string; // YYYY-MM-DD, giờ địa phương của rạp
    time: string; // HH:mm
    gridRows: number;
    gridCols: number;
  };
  room: SeatMapRoom;
  seats: SeatMapItem[];
}

export interface ReleaseHoldResponse {
  holdId: string;
  releasedSeatIds: string[];
  status: 'RELEASED' | 'EXPIRED';
  serverTime: string;
}

export interface ApiErrorResponse {
  error: {
    code:
      | 'INVALID_INPUT'
      | 'MALFORMED_JSON'
      | 'SESSION_INVALID'
      | 'ORIGIN_NOT_ALLOWED'
      | 'CSRF_INVALID'
      | 'FORBIDDEN'
      | 'CUSTOMER_REQUIRED'
      | 'SHOWTIME_NOT_FOUND'
      | 'SHOWTIME_UNAVAILABLE'
      | 'INVALID_SEATS'
      | 'SEAT_CONFLICT'
      | 'HOLD_NOT_FOUND'
      | 'HOLD_EXPIRED'
      | 'HOLD_NOT_ACTIVE'
      | 'SEAT_INVENTORY_MISMATCH'
      | 'SEAT_CONVERSION_FAILED'
      | 'PRICE_UNAVAILABLE'
      | 'IDEMPOTENCY_KEY_REUSED'
      | 'REQUEST_PENDING'
      | 'NOT_FOUND'
      | 'INTERNAL_ERROR';
    message?: string;
    unavailableSeatIds?: string[];
    fields?: string[];
    details?: Array<{ path: string; message: string }>;
  };
}
```

---

## 6. Phân Định Phạm Vi Triển Khai (Scope Boundary & Handoff Matrix)

Để các reviewer và đội ngũ phát triển hiểu rõ giới hạn bàn giao của từng PR:

| Hạng mục / Chức năng                          | Phạm vi SCRUM-87 (PR #16 - Nguyễn Quốc Đạt)                                                                                                                   | Phạm vi SCRUM-88 (Hạ Uyên)                                                           | Phạm vi SCRUM-89 (PR #15 - Ngô Thành Khang)                                                                    |
| :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| **Backend API Giữ Ghế**                       | Triển khai hoàn tất: `POST /api/v1/showtimes/:id/holds`, Tra cứu `GET /holds/:id`, Hủy `DELETE /holds/:id`, Sơ đồ `GET /showtimes/:id/seat-map`.              | Tiêu thụ API backend                                                                 | Tích hợp helper nội bộ                                                                                         |
| **Bảo mật phiên & CSRF**                      | Đấu nối trực tiếp middleware `accounts-permissions`, phân quyền `CUSTOMER`, kiểm tra `Origin` & `X-CSRF-Token`, tự động giải phóng ghế khi logout.            | Gửi cookie & header CSRF                                                             | Tiêu thụ phiên người dùng                                                                                      |
| **Auto-Release Worker**                       | Triển khai hoàn tất `SeatHoldExpiryWorker` quét nền dọn dẹp ghế hết hạn định kỳ.                                                                              | Không phụ trách                                                                      | Không phụ trách                                                                                                |
| **Helper giao dịch Checkout**                 | Triển khai 2 internal service methods: `validateAndLockForCheckout` và `convertHoldToBooking` với khóa chống deadlock 3 tầng và kiểm tra `start_time <= now`. | Không phụ trách                                                                      | Gọi `validateAndLockForCheckout` và `convertHoldToBooking` trong transaction `POST /api/v1/bookings/checkout`. |
| **Endpoint `POST /api/v1/bookings/checkout`** | Không thuộc diff PR #16 (chỉ cung cấp hợp đồng & service helper).                                                                                             | Không phụ trách                                                                      | Triển khai trong PR #15 (`feature/SCRUM-89-checkout-payment-eticket`).                                         |
| **Giao diện Frontend (Sơ đồ ghế & Timer)**    | Cung cấp tài liệu API Contract & TypeScript countdown controller (`createCountdownController`).                                                               | Triển khai giao diện React `SeatSelectionPage`, hiển thị lưới ghế, countdown widget. | Nhận `holdId` chuyển sang trang thanh toán.                                                                    |
| **Xuất vé QR & Thanh toán**                   | Không thuộc phạm vi                                                                                                                                           | Không thuộc phạm vi                                                                  | Triển khai trong PR #15.                                                                                       |
