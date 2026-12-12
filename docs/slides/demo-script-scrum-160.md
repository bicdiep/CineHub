# Kịch Bản Demo Trực Tiếp, Dữ Liệu Demo & Kế Hoạch Quay Video Dự Phòng — CineHub (`SCRUM-160` / `CH-142`)

- **Mã công việc:** `SCRUM-160` (`CH-142`) — *SDP v1.3 §5.15 (Demo preparation)*
- **Người thực hiện & trình bày:** Nguyễn Quốc Đạt (Đạt)
- **Reviewer:** Nguyễn Thanh Hạ Uyên (hạn review: 17/12/2026) · Phối hợp lắp ghép slide PA5: Ngô Thành Khang (`SCRUM-168`)
- **Slide tương ứng trong deck PA5 (`docs/slides/cinehub-pa5-slide-template.html`):** **Phần 6 — Demo và tổng kết (Slide 18–20)** *(2 slide nội dung demo Slide 18–19 + 1 slide tổng kết/Q&A Slide 20)*
- **Nguồn đối chiếu mã nguồn & dữ liệu:** `origin/main` commit `2b61814` (`database/seeds/demo.sql`, `database/seeds/build2.sql`, `database/seeds/build2-movies-source.json`, `database/seeds/README.md`, `frontend/src/`), `UCS v1.2`, `Vision v1.3`, `SAD v1.1`, `SDP v1.3`.

---

## 1. Trạng Thái Điều Kiện Tiên Quyết (`build-2` & `build-2.1`)

| Hạng mục / PR | Trạng thái trên `origin/main` (`2b61814`, kiểm tra 12/12/2026) | Ảnh hưởng tới kịch bản Demo |
| --- | --- | --- |
| **Core Customer & Booking (`UC01`–`UC10`, `UC23`, `UC24`)** | Đã merge trên `main` | Chạy đầy đủ các bước 1, 3, 4, 5 |
| **Admin Scheduling & Conflict Check (`UC20`, `UC27`)** | Đã merge trên `main` | Chạy đầy đủ Bước 6a (`/admin/showtimes`) |
| **Build-2 Seed 25 phim / 3 phòng (`SCRUM-152`, `npm run seed:build2`)** | Đã merge trên `main` | Cung cấp toàn bộ dữ liệu demo xác định trước |
| **PR #53 (`SCRUM-143` — `UC22` AI Summary UI `MovieAiSummary.tsx`)** | **Đã merge vào `main`** (`2b61814`) | Chạy trực tiếp Bước 2 (`UC22`) trên `build-2` |
| **PR #44 (`SCRUM-127` — `schedulingGateway` wiring `UC19` → `UC20`)** | **Đã merge vào `main`** (`2b61814`) | Luồng quản trị yêu cầu suất chiếu → xếp lịch đã nối liền |
| **PR #48 (`SCRUM-140` — `UC21` / `UC25` Admin Statistics & Sold Tickets)** | **Đang mở (chờ merge trước `build-2` / `build-2.1`)** | Điều kiện cho phần phụ 10 giây `/admin/reports` ở Bước 6b; nếu chưa merge khi chạy thử thì dừng gọn ở Bước 6a (`/admin/showtimes`) |
| **Tag `build-2` (`SCRUM-154`) & `build-2.1` (17/12/2026)** | **Đang chờ gắn tag phát hành** | **Video quay màn hình dự phòng 1080p bắt buộc phải quay trên tag `build-2.1`** (xem Mục 6) |

---

## 2. Bảng Phân Bổ Thời Lượng Toàn Phần 6 (`02:30` Lõi / `03:00` Đầy Đủ)

Khung thời lượng bên dưới tính **trọn cả Slide 18–20 lẫn thao tác demo trực tiếp** để khớp đồng bộ hai mốc:
- **Chế độ chuẩn (lõi, khớp Agenda Slide 2 PA5):** Slide 18–19 (`20s`) + Live Demo Bước 1–5 (`02:00`) + Slide 20 (`10s`) = **`150s` (`02:30` = `2,5 phút`)**.
- **Chế độ đầy đủ (khớp `~3 min` của `SCRUM-160`):** Thêm Bước 6 tùy chọn Quản trị (`+30s`) trước Slide 20 = **`180s` (`03:00` = `3 phút`)**.

| Mốc giờ | Thời lượng | Hạng mục / Bước | Use Cases | Tuyến đường (`Route`) | Mục tiêu chứng minh trên màn hình |
| --- | :---: | --- | --- | --- | --- |
| `00:00 – 00:10` | `10s` | **Slide 18:** Giới thiệu lộ trình demo | — | Deck PA5 (Slide 18) | Giới thiệu nhanh luồng đặt vé & AI trước khi chuyển sang trình duyệt |
| `00:10 – 00:20` | `10s` | **Slide 19:** Điểm nhấn kỹ thuật & dự phòng | — | Deck PA5 (Slide 19) | Nhấn 3 điểm cần quan sát (`10:00`, AI fallback, `+15 phút` dọn phòng) → chuyển ứng dụng |
| `00:20 – 00:40` | `20s` | **Bước 1:** Trang chủ & Tìm phim | `UC04`, `UC05`, `UC23` | `/` → `/search` | Trang chủ có `Gợi ý dành cho bạn`, tìm `"Interstellar"` → mở `INTERSTELLAR (CHIẾU LẠI)` |
| `00:40 – 01:00` | `20s` | **Bước 2:** Chi tiết & Tóm tắt AI | `UC06`, `UC22` | `/movies/:id` | Nhấn `Tóm tắt nội dung bằng AI` → nhãn `Tóm tắt do AI tạo` (`≤ 150 từ`, không spoiler) → `Chọn suất chiếu` |
| `01:00 – 01:30` | `30s` | **Bước 3:** Chọn suất & Giữ ghế `10:00` | `UC06`, `UC07` | `/movies/:id/showtimes` → `/showtimes/:id/seats` | Suất `18:00` `Phòng Demo R1 (2D)` → chọn `A3` (`90.000 đ`) + `B3` (`120.000 đ`) = `210.000 đ` → `Tiếp tục` kích hoạt đếm ngược `Giữ chỗ còn lại` `10:00` |
| `01:30 – 02:00` | `30s` | **Bước 4:** Thanh toán & Vé QR | `UC08` | `/checkout/:holdId` → `/tickets/:bookingId` | Chọn `Ví MoMo` (mô phỏng) → `Xác nhận thanh toán` → banner `✓ Thanh toán thành công` + `2` mã vé QR riêng biệt |
| `02:00 – 02:20` | `20s` | **Bước 5:** Lịch sử & Chi tiết vé | `UC09`, `UC10` | `/history` → `/history/:bookingId` | Đơn mới đầu danh sách (`✓ Còn hiệu lực`) cùng đơn `● Đã qua`; mở `Chi tiết đơn vé` xem QR và nút `Hủy đơn vé` (`≥ 2 giờ`) |
| `02:20 – 02:30` *(Lõi)* | `10s` | **Slide 20:** Tổng kết & mở Q&A *(nếu dừng ở 02:30)* | — | Deck PA5 (Slide 20) | **Điểm chốt gọn tròn `150s` (`02:30` = `2,5 phút`)** |
| `02:20 – 02:50` *(Tùy chọn)* | `+30s` | **Bước 6:** Điểm nhấn Quản trị *(chạy trước Slide 20)* | `UC20`, `UC27`, `UC21` | `/admin/showtimes` *(+ `/admin/reports`)* | Xếp thử `18:30` `Phòng Demo R1` (`+1 ngày`) → bị từ chối nguyên tử do trùng `18:00–21:04` (gồm `15 phút` dọn phòng) + `3` `Giờ trống gợi ý` (`20s`) + xem nhanh `Thống kê doanh thu rạp` (`10s`, cần PR #48) |
| `02:50 – 03:00` *(Đầy đủ)* | `10s` | **Slide 20:** Tổng kết & mở Q&A *(sau Bước 6)* | — | Deck PA5 (Slide 20) | **Tổng trọn Phần 6 = `180s` (`03:00` = `3 phút`)** |

*(Kiểm tra cộng tổng: Lõi = `10 + 10 + 20 + 20 + 30 + 30 + 20 + 10 = 150s (02:30)`; Đầy đủ = `10 + 10 + 20 + 20 + 30 + 30 + 20 + 30 + 10 = 180s (03:00)`.)*

---

## 3. Bảng Dữ Liệu Demo & Tài Khoản Chuẩn (`database/seeds/build2.sql` + `demo.sql`)

Toàn bộ dữ liệu dưới đây được trích xuất và xác thực trực tiếp từ `origin/main` (`2b61814`). **Không có mật khẩu dạng văn bản thuần nào được lưu trong SQL hoặc Git.**

### 3.1. Lệnh Khởi Tạo Môi Trường Demo Chuẩn (`build-2`)

Chạy từ thư mục gốc repository `CineHub` với **Node.js 24** và cơ sở dữ liệu PostgreSQL / Supabase **phi sản xuất (non-production)**:

```powershell
# 1. Cài đặt dependencies & tạo file cấu hình môi trường cục bộ
npm ci
Copy-Item .env.example .env

# 2. Cấu hình trong .env (tuyệt đối không commit .env lên Git):
#    DATABASE_URL=<non-production PostgreSQL URL>
#    JWT_SECRET=<secret>
#    CSRF_SECRET=<secret>
#    CINEHUB_ALLOW_DEMO_SEED=1
#    CINEHUB_DEMO_PASSWORD=<mật khẩu demo >= 8 ký tự, chia sẻ nội bộ ngoài Git>
#    GEMINI_API_KEY=<khóa Gemini API hợp lệ cho UC22/UC23>

# 3. Áp dụng schema một lần trên DB mới (không chạy song song với từng migration lẻ)
psql $env:DATABASE_URL -f db/migrations/schema.sql

# 4. Nạp bộ dữ liệu Build-2 đầy đủ (25 phim, 3 phòng, rolling 14 ngày tới, poster offline)
npm run seed:build2
# Tương đương: node --env-file=.env database/seeds/demo.mjs --build-2

# 5. Kiểm tra lại dữ liệu bằng truy vấn chỉ đọc (kỳ vọng: 25 phim, 0 dòng trùng lịch)
psql $env:DATABASE_URL -f database/seeds/verify-build2.sql

# 6. Khởi chạy API và Frontend (mở 2 cửa sổ terminal)
npm run dev:api
npm run dev:web
# Ứng dụng chạy tại: http://localhost:5173
```

### 3.2. Tài Khoản Demo Xác Thực

| Vai trò | Email đăng nhập | Họ tên hiển thị | SĐT | Mật khẩu (`.env`) | Ghi chú sử dụng khi demo |
| --- | --- | --- | --- | --- | --- |
| **Customer (Chính)** | `customer-a@scrum84.example.test` | `Demo Customer A` | `0901000001` | `<CINEHUB_DEMO_PASSWORD>` | **Khuyên dùng:** Có sẵn sở thích `Hành Động`, `Khoa Học Viễn Tưởng` (kích hoạt `UC23` `Gợi ý dành cho bạn`) và sẵn lịch sử đơn `VALID` (`✓ Còn hiệu lực`) + `PAST` (`● Đã qua`). *(Lưu ý: theo công thức xoay vòng của `demo.sql`, trong tuần 12–20/12 `customer-a` có `0` đơn `CANCELLED` sẵn; nhãn `✕ Đã hủy` xuất hiện sau khi hủy một đơn hợp lệ qua `Hủy đơn vé`.)* |
| **Customer (Dự phòng sạch)** | `customer@cinehub.vn` | `Master Customer` | — | `<CINEHUB_DEMO_CUSTOMER_PASSWORD>` *(hoặc `<CINEHUB_DEMO_PASSWORD>`)* | Tài khoản sạch bổ sung từ `build2.sql` (dùng dự phòng nếu `customer-a` chạm giới hạn 5 lượt AI/ngày) |
| **Admin (Chính — Bước 6)** | `admin@scrum84.example.test` | `Demo Administrator` | — | `<CINEHUB_DEMO_PASSWORD>` | Dùng sẵn trên cửa sổ trình duyệt thứ 2 cho `/admin/showtimes` & `/admin/reports` |
| **Admin (Dự phòng)** | `admin@cinehub.vn` | `Master Administrator` | — | `<CINEHUB_DEMO_ADMIN_PASSWORD>` *(hoặc `<CINEHUB_DEMO_PASSWORD>`)* | Tài khoản dự phòng từ `build2.sql` |
| **Distributor (Tham khảo Q&A)** | `distributor@scrum84.example.test` | `Demo Distributor` | `0902000001` | `<CINEHUB_DEMO_PASSWORD>` | Trạng thái `ACTIVE`, sở hữu 24 phim (`Dist-A`); ngoài ra có `distributor-b@scrum84.example.test` (`ACTIVE`, phim `Bà Chúa Tuyết`), `distributor-pending@scrum84.example.test` (`PENDING_APPROVAL`), `distributor-rejected@scrum84.example.test` (`REJECTED`) |

### 3.3. Phòng Chiếu, Sơ Đồ Ghế, Giá Vé & Tham Số Hệ Thống

- **Phòng hoạt động (`ACTIVE`):**
  - `Demo R1` *(hiển thị UI: `Phòng Demo R1`)* — `2D`, lưới `3 × 6`, `15` đơn vị ghế có thể đặt.
  - `Demo R2` *(hiển thị UI: `Phòng Demo R2`)* — `IMAX`, lưới `3 × 6`, `15` đơn vị ghế có thể đặt.
- **Phòng chưa kích hoạt (`INACTIVE`):**
  - `Demo R3` — `3D`, lưới `3 × 6`, ghế `C3` bị khóa (`is_blocked = true`, dành cho `UC17`).
- **Hạng ghế & Đơn giá mặc định (`demo.sql` + `frontend/src/shared/utils/format.ts`):**
  - **Hàng A (`STANDARD` — `Ghế thường`, 1 cột):** `A1` – `A6` → **`90.000 đ`**
  - **Hàng B (`VIP` — `Ghế VIP`, 1 cột):** `B1` – `B6` → **`120.000 đ`**
  - **Hàng C (`COUPLE` — `Ghế đôi`, chiếm 2 cột, tính 1 ghế trong giới hạn 8 ghế, xuất 1 mã QR):** `C1` – `C3` → **`200.000 đ`**
- **Cấu hình hệ thống (`system_settings`):**
  - `hold_minutes = 10` (`10:00` giữ ghế) · `cleaning_minutes = 15` (`15 phút` dọn phòng) · `max_seats_per_booking = 8` (tối đa `8` ghế/đơn).

### 3.4. Phim, Suất Chiếu Trống Đảm Bảo & Fixture Trùng Lịch (`build2.sql`)

| Mục đích | Tên phim (khớp DB) | Thông số phim | Suất chiếu & Phòng | Trạng thái ghế / Kết quả đảm bảo |
| --- | --- | --- | --- | --- |
| **Phim & suất chính (Bước 1–5)** | `INTERSTELLAR (CHIẾU LẠI)` | `169 phút` · `T13` · `Khoa Học Viễn Tưởng` (`SCRUM-152/movie/owner/7`, `APPROVED`) | **`18:00` hằng ngày** từ `local_day + 0` đến `local_day + 14` tại **`Phòng Demo R1` (`2D`)** *(ưu tiên chọn ngày `local_day + 1`)* | **`15/15` ghế `AVAILABLE`** (kết thúc `21:04` gồm `15 phút` dọn phòng, không bao giờ trùng suất nền `14:00` của `Demo R1`). Combo demo: **`A3` (`90.000 đ`) + `B3` (`120.000 đ`) = `210.000 đ`** (`2` vé QR) |
| **Phim & suất dự phòng** | `Ebenezer Phép Màu Đêm Giáng Sinh` | `116 phút` · `T13` · `Thần Thoại` (`APPROVED`, phim nền) | **`10:00` hằng ngày** từ `local_day + 1` đến `local_day + 14` tại **`Phòng Demo R2` (`IMAX`)** (`SCRUM-152/showtime/empty/...`) | **`15/15` ghế `AVAILABLE`**, không có đơn bán sẵn |
| **Fixture kiểm tra trùng phòng (Bước 6a — `UC20`/`UC27`)** | `Ebenezer Phép Màu Đêm Giáng Sinh` | `116 phút` (`+ 15 phút` dọn phòng = `131 phút`) | Nhập trên `/admin/showtimes`: Phòng **`Demo R1`**, ngày **`local_day + 1`**, `Suất 1` = **`18:30`** | **Chắc chắn bị từ chối nguyên tử** vì chồng lấn trực tiếp với `INTERSTELLAR (CHIẾU LẠI)` (`18:00 – 21:04`); hệ thống nêu tên suất trùng và hiển thị tối đa `3` **`Giờ trống gợi ý`** |
| **Fixture thống kê doanh thu (Bước 6b — `UC21`)** | Toàn bộ phim `APPROVED` (`Dist-A` + `Dist-B` `Bà Chúa Tuyết`) | Dữ liệu đơn thanh toán `7 ngày qua` + `14 ngày tới` | `/admin/reports` *(cần PR #48)* | Hiển thị doanh thu thực thu theo `Theo tuần` / `Theo tháng` / `Theo năm` / `Tuỳ chọn`, tự động loại trừ các đơn `CANCELLED` đã hoàn tiền |

---

## 4. Kịch Bản Demo Từng Bước (Chi Tiết Thao Tác & Lời Dẫn)

### 4.0. Chuẩn Bị 5 Phút Trước Giờ Thuyết Trình (Bắt Buộc)

1. Khởi chạy `npm run dev:api` và `npm run dev:web`; xác nhận `http://localhost:5173` phản hồi nhanh và không có lỗi Console.
2. Mở **Cửa sổ Trình duyệt 1 (Chế độ thường, zoom `100%`–`110%`, ẩn thanh dấu trang):** đăng nhập sẵn `customer-a@scrum84.example.test` tại `/login` (`Đăng nhập`) → đứng sẵn ở Trang chủ (`/`).
3. Mở **Cửa sổ Trình duyệt 2 (Profile riêng / Incognito):** đăng nhập sẵn `admin@scrum84.example.test` → đứng sẵn ở `/admin/showtimes` (`Lập lịch chiếu`). *(Tránh mất thời gian đăng xuất/đăng nhập lại trong khung 3 phút.)*
4. Mở sẵn **trình phát video cục bộ (VLC / Media Player)** ở cửa sổ kế bên với file video dự phòng 1080p dừng sẵn tại `00:00`.
5. **Quản lý quota AI trước khi lên trình bày (`ai.usage.ts` / `NFR7`):** Lưu ý rằng **`UC23` (`Gợi ý dành cho bạn` trên `/`) và `UC22` (`Tóm tắt nội dung bằng AI`) dùng chung hạn mức `5 lượt/ngày` của cùng tài khoản `customer-a`** (lượt trúng cache không trừ lượt, nhưng tải lại `/` nhiều lần khi cache hết hạn hoặc thử nhiều phim mới sẽ tiêu hao chung quỹ 5 lượt). Do đó **tránh F5 lặp lại Trang chủ `/` trước giờ trình bày**, và nếu cần diễn tập nhiều lần hãy dùng tài khoản `customer@cinehub.vn`.
6. *(Tùy chọn hiển thị đủ cả 3 nhãn ở `/history`):* Mặc định `customer-a` trong tuần 12–20/12 có sẵn các đơn `✓ Còn hiệu lực` (`VALID`) và `● Đã qua` (`PAST`) nhưng `0` đơn `✕ Đã hủy` (`CANCELLED`). Nếu muốn khoe đồng thời cả 3 nhãn trên `/history`, có thể chủ động hủy sẵn 1 đơn `VALID` cũ (không phải suất demo `18:00` ngày mai) qua nút `Hủy đơn vé` trước giờ thuyết trình.

### 4.1. Thực Thi Từng Bước

#### Mở màn Slide 18–19 (`00:00 – 00:20` · `20s`)
- **Slide 18 (`00:00 – 00:10`, `10s`):** *"Mình là Đạt, phụ trách phần demo trực tiếp CineHub: đi trọn luồng Khách hàng từ tìm phim, tóm tắt AI, giữ ghế 10 phút, thanh toán nhận vé QR đến lịch sử vé."*
- **Slide 19 (`00:10 – 00:20`, `10s`):** *"Mời Thầy/Cô chú ý ba điểm: khóa ghế nguyên tử 10 phút, AI có fallback không chặn đặt vé, và xếp lịch chống trùng cộng 15 phút dọn phòng. Mình chuyển sang ứng dụng ngay ạ."* → `Alt + Tab` sang **Cửa sổ Trình duyệt 1** (`/`).

#### Bước 1 (`00:20 – 00:40` · `20s`) — Trang chủ & Tìm phim (`UC04`, `UC05`, `UC23`)
- **Route:** `/` → `/search`
- **Thao tác & nhãn UI chính xác:**
  1. Tại `/` (`Trang chủ`), chỉ nhanh banner `Chọn ghế đẹp, vào rạp ngay`, thanh lọc `Đang chiếu` / `Sắp chiếu`, và khu vực **`Gợi ý dành cho bạn`** (`UC23` theo sở thích `Hành Động`, `Khoa Học Viễn Tưởng` của `customer-a`).
  2. Trên thanh điều hướng đầu trang, nhấn **`Tìm phim`** (`/search`).
  3. Nhập **`Interstellar`** vào ô `Tìm theo tên phim…` → danh sách lọc tức thì còn **`INTERSTELLAR (CHIẾU LẠI)`**.
  4. Nhấn thẻ phim **`INTERSTELLAR (CHIẾU LẠI)`** để mở `/movies/:id`.
- **Bằng chứng thị giác:** Poster tải cục bộ, thời lượng `169 phút`, phân loại `T13`, tìm kiếm tiếng Việt tức thì.
- **Lời nói mẫu (Đạt):** *"Ở Trang chủ, tài khoản `customer-a` thấy ngay mục Gợi ý dành cho bạn theo sở thích phim. Mình vào Tìm phim, nhập `Interstellar` để lọc tức thì và mở `INTERSTELLAR (CHIẾU LẠI)`."*

#### Bước 2 (`00:40 – 01:00` · `20s`) — Chi tiết phim & Tóm tắt AI không lộ nội dung (`UC06`, `UC22`)
- **Route:** `/movies/:id`
- **Thao tác & nhãn UI chính xác:**
  1. Tại `/movies/:id`, nhấn nút biểu tượng tia sáng **`Tóm tắt nội dung bằng AI`** *(khi đang tải hiển thị spinner + `aria-label` `Đang tạo tóm tắt nội dung bằng AI…`)*.
  2. Chỉ khung kết quả gắn nhãn **`Tóm tắt do AI tạo`** (`≤ 150 từ`, không tiết lộ tình tiết quan trọng). *(Nếu gặp fallback, xem Mục 5.1.)*
  3. Nhấn CTA **`Chọn suất chiếu`** để sang `/movies/:id/showtimes`.
- **Bằng chứng thị giác:** Huy hiệu **`Tóm tắt do AI tạo`** kèm biểu tượng (WCAG 1.4.1), văn bản tiếng Việt ngắn gọn không spoiler.
- **Lời nói mẫu (Đạt):** *"Mình nhấn nút Tóm tắt nội dung bằng AI. Server gọi Gemini ngoài DB transaction trong tối đa 10 giây, trả về tóm tắt dưới 150 từ gắn nhãn Tóm tắt do AI tạo, không lộ nội dung; nếu lỗi sẽ tự hiện mô tả gốc. Mình bấm Chọn suất chiếu."*

#### Bước 3 (`01:00 – 01:30` · `30s`) — Chọn suất chiếu, Sơ đồ ghế & Giữ chỗ `10:00` (`UC06`, `UC07`)
- **Route:** `/movies/:id/showtimes` → `/showtimes/:id/seats`
- **Thao tác & nhãn UI chính xác:**
  1. Tại `/movies/:id/showtimes`, chọn ngày mai **`Ngày DD/MM/YYYY`** (`local_day + 1`), dưới định dạng **`2D`** nhấn giờ **`18:00`** (`Phòng Demo R1`) → nhấn CTA **`Chọn ghế`**.
  2. Tại `/showtimes/:id/seats` (`Chọn ghế` / `Sơ đồ ghế`), chỉ 3 hạng ghế: hàng `A` (`Ghế thường` `90.000 đ`), hàng `B` (`Ghế VIP` `120.000 đ`, có biểu tượng ngôi sao), hàng `C` (`Ghế đôi` `200.000 đ`).
  3. Nhấn chọn **`A3`** và **`B3`** → kiểm tra tóm tắt `1 Thường × 90.000 đ · 1 VIP × 120.000 đ`, tổng **`210.000 đ`**.
  4. Nhấn CTA **`Tiếp tục`** → khóa nguyên tử 2 ghế, mở `/checkout/:holdId` với đồng hồ **`Giữ chỗ còn lại`** đếm ngược từ **`10:00`** (`tabular-nums`).
- **Bằng chứng thị giác:** Chú giải sơ đồ ghế có ký hiệu đi kèm màu, định dạng tiền tệ `210.000 đ`, đồng hồ **`Giữ chỗ còn lại`** đếm ngược ổn định từ server.
- **Lời nói mẫu (Đạt):** *"Mình chọn suất `18:00` ngày mai tại Phòng Demo R1 định dạng 2D rồi bấm Chọn ghế. Sơ đồ có ghế thường `90.000 đ`, VIP `120.000 đ`, ghế đôi `200.000 đ`. Mình chọn `A3` và `B3` tổng `210.000 đ`, bấm Tiếp tục để khóa ghế nguyên tử với đồng hồ Giữ chỗ còn lại `10:00`."*

#### Bước 4 (`01:30 – 02:00` · `30s`) — Thanh toán mô phỏng & Vé điện tử QR (`UC08`)
- **Route:** `/checkout/:holdId` → `/tickets/:bookingId`
- **Thao tác & nhãn UI chính xác:**
  1. Tại `/checkout/:holdId` (`Thanh toán`), chỉ đồng hồ giữ chỗ đang chạy liên tục và ghi chú **`Thanh toán mô phỏng: không cần nhập thông tin thẻ.`** *(không có tính năng voucher và không thu thập thẻ thật)*.
  2. Chọn **`Ví MoMo`** dưới `Phương thức thanh toán` *(gồm `Ví MoMo`, `ZaloPay / VNPAY QR`, `Thẻ ATM mô phỏng`)*.
  3. Nhấn CTA **`Xác nhận thanh toán`** → chuyển `/tickets/:bookingId` (`Vé điện tử`).
  4. Chỉ banner **`✓ Thanh toán thành công`** (`Mã đặt vé của bạn là <bookingCode>. Vui lòng xuất trình mã QR tại quầy.`) và **`2` mã vé QR riêng biệt** cho `A3` và `B3`.
- **Bằng chứng thị giác:** Mã đặt vé `CH...`, 2 mã QR tách theo từng ghế (1 ghế = 1 mã QR), hoàn tất trong 1 transaction nguyên tử.
- **Lời nói mẫu (Đạt):** *"Tại trang Thanh toán, đồng hồ giữ chỗ vẫn chạy theo mốc server. CineHub dùng thanh toán mô phỏng nên không thu thập thẻ thật; mình chọn Ví MoMo và nhấn Xác nhận thanh toán. Đơn vé được tạo nguyên tử cùng hai mã QR riêng cho `A3` và `B3`."*

#### Bước 5 (`02:00 – 02:20` · `20s`) — Lịch sử đặt vé & Chi tiết đơn vé (`UC09`, `UC10`)
- **Route:** `/history` → `/history/:bookingId`
- **Thao tác & nhãn UI chính xác:**
  1. Trên thanh điều hướng, nhấn **`Vé của tôi`** (`/history` — tiêu đề `Lịch sử đặt vé`).
  2. Chỉ đơn `INTERSTELLAR (CHIẾU LẠI)` vừa mua nằm **đầu danh sách** (mới nhất trước) với nhãn **`✓ Còn hiệu lực`**, bên dưới là các đơn mẫu sẵn của `customer-a` mang nhãn **`● Đã qua`** *(và nhãn `✕ Đã hủy` nếu đã hủy thử một đơn hợp lệ trước đó)*.
  3. Nhấn **`Xem chi tiết`** trên đơn mới nhất → mở `/history/:bookingId` (`Chi tiết đơn vé`), chỉ mã QR, nút **`Hủy đơn vé`** và dòng thời hạn **`Có thể hủy đến <HH:mm · DD/MM/YYYY>`** (`≥ 2 giờ` trước giờ chiếu theo `UC10`).
- **Bằng chứng thị giác:** Thứ tự mới nhất trước, nhãn trạng thái có ký hiệu đi kèm màu (`✓` / `●` / `✕`), mã QR và nút `Hủy đơn vé` kèm mốc giờ rõ ràng.
- **Lời nói mẫu (Đạt):** *"Mở Vé của tôi, đơn mới hiện đầu danh sách với nhãn Còn hiệu lực cùng các đơn Đã qua trước đó. Vào Xem chi tiết, khách xem lại mã QR và nút Hủy đơn vé trước giờ chiếu ít nhất 2 tiếng."*

> **Mốc dừng `02:20` (Chế độ lõi `02:30`):** Nếu cần chốt đúng `2,5 phút`, chuyển ngay về **Slide 20** (`02:20 – 02:30`, `10s`) để cảm ơn và mở Q&A. Nếu còn đủ **`30 giây`**, thực hiện tiếp Bước 6 rồi về Slide 20 (`02:50 – 03:00`).

#### Bước 6 (`02:20 – 02:50` · `30s`, *Tùy chọn*) — Điểm nhấn Quản trị: Chống trùng phòng (`UC20`, `UC27`) & Thống kê doanh thu (`UC21`)
- **Route:** `/admin/showtimes` *(+ `/admin/reports` khi PR #48 đã merge)*
- **Thao tác & nhãn UI chính xác:**
  1. `Alt + Tab` sang **Cửa sổ Trình duyệt 2** (đã đăng nhập `admin@scrum84.example.test` tại `/admin/showtimes` — `Lập lịch chiếu`).
  2. Trong biểu mẫu `Thêm suất chiếu`:
     - `Chọn phim đã duyệt`: **`Ebenezer Phép Màu Đêm Giáng Sinh`** (`116 phút`)
     - `Chọn phòng đang hoạt động`: **`Demo R1`** (`Phòng Demo R1`)
     - `Ngày chiếu / từ ngày`: ngày mai (**`local_day + 1`**)
     - `Suất 1`: nhập **`18:30`**
     - Nhấn **`Thêm vào danh sách chờ lưu`** → nhấn **`Xác nhận lập lịch`**.
  3. **Kết quả trên màn hình (`20s`):** Hệ thống **từ chối nguyên tử** cả danh sách chờ lưu, báo xung đột với suất **`INTERSTELLAR (CHIẾU LẠI)`** (`18:00 – 21:04`, đã tính `15 phút` dọn phòng) và hiển thị tối đa `3` **`Giờ trống gợi ý`**.
  4. *(10s cuối, nếu PR #48 đã merge trên môi trường demo):* Nhấn **`Thống kê`** (`/admin/reports` — `Thống kê doanh thu rạp`), chỉ nhanh các tab `Theo tuần` / `Theo tháng` / `Theo năm` / `Tuỳ chọn`, biểu đồ `Doanh thu theo phòng chiếu` và nút `Tra cứu vé đã bán` (`/admin/tickets`).
- **Lời nói mẫu (Đạt):** *"Sang cửa sổ Quản trị ở Lập lịch chiếu, mình thử xếp phim `Ebenezer Phép Màu Đêm Giáng Sinh` vào Phòng Demo R1 lúc `18:30` ngày mai rồi bấm Xác nhận lập lịch. Do trùng suất `INTERSTELLAR (CHIẾU LẠI)` `18:00–21:04` đã tính 15 phút dọn phòng, hệ thống từ chối nguyên tử và gợi ý 3 giờ trống gần nhất; bên cạnh là trang Thống kê doanh thu rạp loại trừ vé đã hủy."*

#### Kết thúc Slide 20 (`02:20 – 02:30` lõi / `02:50 – 03:00` đầy đủ · `10s`)
- Chuyển về **Slide 20**: *"Vừa rồi là phần thuyết trình và demo CineHub của Nhóm 10. Cảm ơn Thầy/Cô và các bạn đã lắng nghe, nhóm rất mong nhận được câu hỏi ạ."*

---

## 5. Kịch Bản Xử Lý Sự Cố Trực Tiếp (`< 5 giây` — Live Contingency Playbook)

| Tình huống sự cố | Dấu hiệu nhận biết | Thao tác xử lý tức thì (`< 5 giây`) | Câu chuyển lời tự nhiên cho người thuyết trình |
| --- | --- | --- | --- |
| **1. AI chạm hạn mức ngày (`A6`) hoặc quá `10 giây` / mất kết nối Gemini (`A1`)** | Hiện huy hiệu `(!) Mô tả gốc từ nhà phát hành` kèm `role="alert"` (`Bạn đã sử dụng hết lượt tạo tóm tắt AI trong ngày...` hoặc `Dịch vụ AI tạm thời không khả dụng...`) | **KHÔNG reload, KHÔNG hoảng!** Giữ nguyên màn hình 3 giây để chỉ vào dòng cảnh báo và huy hiệu dự phòng, rồi nhấn ngay **`Chọn suất chiếu`** tiếp tục Bước 3. | *"Đây chính là cơ chế dự phòng NFR7: khi dịch vụ AI quá 10 giây hoặc chạm giới hạn 5 lượt/ngày, hệ thống lập tức gắn nhãn Mô tả gốc từ nhà phát hành và không hề cản trở khách đặt vé."* |
| **2. Ghế `A3` / `B3` đã bị giữ hoặc bán (do chạy thử trước giờ)** | Ô `A3`/`B3` hiển thị trạng thái đã giữ/đã bán | Chọn ngay cặp ghế trống kế bên **`A4` + `B4`** (cùng giá `210.000 đ`), hoặc lùi sang suất `18:00` ngày **`local_day + 2`**, hoặc chuyển sang phim dự phòng **`Ebenezer Phép Màu Đêm Giáng Sinh`** (`10:00` `Phòng Demo R2`). | *"Vì suất này vừa có ghế được giữ từ lượt test, mình chọn nhanh cặp ghế `A4` và `B4` ngay bên cạnh — tổng vẫn là `210.000 đ`."* |
| **3. Quá giờ `10:00` hoặc lỡ nhấn `Hủy` ở trang thanh toán** | Quay về sơ đồ ghế hoặc báo hold hết hạn | Chọn lại nhanh 2 ghế `A3`, `B3` → `Tiếp tục` → `Xác nhận thanh toán` (mất ~4 giây). | *"Đúng quy tắc NFR3, khi hủy hoặc hết hạn, ghế lập tức được nhả trống để khách chọn lại ngay."* |
| **4. `PR #48` (`/admin/reports`) chưa có mặt trên bản đang demo hoặc sát mốc `02:20`** | Không thấy tab `Thống kê` hoặc đồng hồ sát mốc `02:20` | Dừng gọn sau **Bước 5 (`02:20`)** hoặc sau **Bước 6a (`/admin/showtimes`)** rồi chuyển về Slide 20 chốt bài trong `10s`. | *"Để đảm bảo đúng khung thời gian 15 phút của nhóm, mình xin chuyển sang slide tổng kết và mở phần Hỏi đáp."* |
| **5. Mất mạng Wi-Fi / backend treo / lỗi trình chiếu ứng dụng** | Trang trắng hoặc lỗi kết nối quá `5 giây` | Nhấn `Alt + Tab` chuyển ngay sang **Video dự phòng 1080p (quay trên `build-2.1`)** đã mở sẵn ở `00:00`, bấm `Space` phát toàn màn hình và thuyết minh trực tiếp đè lên video. | *"Do kết nối mạng tại phòng học đang gián đoạn, mình xin phát ngay bản quay màn hình dự phòng 1080p từ bản phát hành `build-2.1` để Thầy/Cô theo dõi trọn vẹn luồng nghiệp vụ."* |

---

## 6. Checklist Quay Video Màn Hình Dự Phòng Trên `build-2.1` (Hạn 17/12/2026)

Theo yêu cầu của `SCRUM-160`, video dự phòng **phải được quay lại trên bản phát hành đã gắn tag `build-2.1`** (sau khi hoàn tất merge `PR #48`, các bản vá lỗi cuối và gắn tag `build-2.1` dự kiến ngày 17/12).

### 6.1. Chuẩn Bị Kỹ Thuật & Đặt Lại Dữ Liệu Sạch Trước Khi Quay

- [ ] Checkout đúng tag phát hành: `git fetch --tags && git checkout build-2.1`
- [ ] Xác nhận bản build chứa đủ: `PR #53` (`UC22`), `PR #44` (`schedulingGateway`), `PR #48` (`UC21`/`UC25`) và các bản vá lỗi PA5.
- [ ] Khởi tạo **cơ sở dữ liệu sạch hoàn toàn** (non-production) → áp dụng `db/migrations/schema.sql` → chạy `npm run seed:build2` → chạy `verify-build2.sql` xác nhận `25` phim, `14` ngày tới, `0` dòng trùng lịch.
- [ ] Kiểm tra `GEMINI_API_KEY` hoạt động thật và đảm bảo `customer-a` còn đủ quỹ `5` lượt AI trong ngày (nhớ `UC23` và `UC22` dùng chung quỹ này — không F5 `/` nhiều lần trước khi quay).
- [ ] *(Tùy chọn)* Nếu muốn khung `/history` hiển thị đủ cả 3 nhãn (`✓ Còn hiệu lực`, `● Đã qua`, `✕ Đã hủy`), hủy trước 1 đơn `VALID` cũ của `customer-a` (khác suất demo `18:00` ngày mai) qua nút `Hủy đơn vé`.
- [ ] Cấu hình phần mềm quay màn hình (**OBS Studio** hoặc tương đương):
  - Độ phân giải: **`1920 × 1080` (16:9)**, **`30 fps`**, định dạng **`MP4 (H.264 / AAC)`**, bitrate `6.000–8.000 kbps`.
  - Trình duyệt Chrome/Edge phóng to **`110%`** (chữ rõ trên máy chiếu), ẩn thanh bookmark, bật chế độ **Do Not Disturb** (không hiện thông báo Windows/chat), **không để lộ `.env` hay mật khẩu trên màn hình**.
  - Xuất file chính `CineHub-Build2.1-Demo-Backup-1080p.mp4` kèm âm thanh thuyết minh rõ ràng (giữ thêm bản tắt tiếng nếu cần thuyết minh trực tiếp).

### 6.2. Danh Sách Cảnh Quay (Shot List — Tổng Thời Lượng Video `02:30`, khớp `00:20 – 02:50` của Phần 6)

- [ ] **Cảnh 1 (`00:00 – 00:20` trong video):** Trang chủ `/` (thấy `Gợi ý dành cho bạn` của `customer-a`) → `/search` gõ `"Interstellar"` → mở `INTERSTELLAR (CHIẾU LẠI)`.
- [ ] **Cảnh 2 (`00:20 – 00:40`):** Trang `/movies/:id` → nhấn `Tóm tắt nội dung bằng AI` → thấy spinner → hiển thị đầy đủ huy hiệu `Tóm tắt do AI tạo` và nội dung tóm tắt ≤ 150 từ → nhấn `Chọn suất chiếu`.
- [ ] **Cảnh 3 (`00:40 – 01:10`):** Chọn ngày mai (`local_day + 1`), suất `18:00` `Phòng Demo R1 (2D)` → `Chọn ghế` → chọn `A3` (`90.000 đ`) + `B3` (`120.000 đ`) = `210.000 đ` → nhấn `Tiếp tục` → dừng 2 giây cho thấy đồng hồ `Giữ chỗ còn lại` đếm từ `10:00` xuống `09:57`.
- [ ] **Cảnh 4 (`01:10 – 01:40`):** Trang `/checkout/:holdId` → chọn `Ví MoMo` → nhấn `Xác nhận thanh toán` → dừng 3 giây tại `/tickets/:bookingId` thấy rõ banner `✓ Thanh toán thành công`, mã đặt vé và cả `2` mã QR.
- [ ] **Cảnh 5 (`01:40 – 02:00`):** Nhấn `Vé của tôi` (`/history`) thấy đơn mới ở đầu (`✓ Còn hiệu lực`) cùng các đơn `● Đã qua` *(và `✕ Đã hủy` nếu đã hủy mẫu)* → nhấn `Xem chi tiết` (`/history/:bookingId`) thấy QR, nút `Hủy đơn vé` và mốc `Có thể hủy đến <HH:mm · DD/MM/YYYY>`.
- [ ] **Cảnh 6 (`02:00 – 02:30`):** Chuyển cửa sổ Quản trị (`/admin/showtimes`) → nhập `Ebenezer Phép Màu Đêm Giáng Sinh`, `Demo R1`, ngày mai, `18:30` → `Thêm vào danh sách chờ lưu` → `Xác nhận lập lịch` → dừng 3 giây thấy thông báo từ chối trùng suất `INTERSTELLAR (CHIẾU LẠI)` (`18:00–21:04`) và `3` `Giờ trống gợi ý` → mở nhanh `/admin/reports` (`Thống kê doanh thu rạp`, chuyển nhanh tab `Theo tháng`).

### 6.3. Kiểm Tra Chất Lượng Sau Khi Quay (Post-Recording QA)

- [ ] Phát lại trọn vẹn tệp MP4 ở chế độ ngoại tuyến (VLC / Windows Media Player, tắt Wi-Fi) để xác nhận không lỗi codec/đứng hình.
- [ ] Kiểm tra thời lượng thực tế nằm trong khoảng **`02:20 – 02:40`** (cộng `0:30` cho Slide 18–20 = trọn **`02:50 – 03:10`**).
- [ ] Kiểm tra không lộ mật khẩu, API key, email cá nhân hay thông báo hệ điều hành.
- [ ] Sao lưu tệp video vào ít nhất 2 nơi (máy tính trình bày + ổ đĩa/Drive nhóm) và cập nhật đường dẫn/đính kèm lên Jira **`SCRUM-160`** trước hạn review 17/12/2026.
