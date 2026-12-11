# CineHub

> **Ngôn ngữ / Language:** Tiếng Việt | [English](README.md)

Hệ thống web responsive quản lý rạp chiếu phim và đặt vé trực tuyến, có tích hợp các tính năng Generative AI.

> Đồ án môn **Nhập môn Công nghệ Phần mềm** (CQ2024/4), Trường Đại học Khoa học Tự nhiên, ĐHQG-HCM.

## Tổng quan

CineHub hỗ trợ quy trình rạp chiếu phim xuyên suốt (end-to-end), từ khâu gửi phim, xếp lịch chiếu đến đặt vé trực tuyến.

- **Khách hàng:** xem lịch chiếu, chọn ghế, thanh toán mô phỏng và nhận vé điện tử có mã QR.
- **Nhà phát hành phim:** đăng ký tài khoản, gửi tài liệu phim, yêu cầu suất chiếu và xem doanh thu phim.
- **Quản trị viên (Quản lý rạp):** xem xét yêu cầu phê duyệt, cấu hình phòng chiếu, xếp lịch chiếu có kiểm tra trùng phòng tự động và xem thống kê doanh số.

## Tính năng chính

- Phân quyền theo vai trò (**F1 Accounts and Permissions** — `UC01 Register Account`, `UC02 Log In`, `UC03 Manage Profile`, `UC24 Log Out`): **Khách hàng**, **Nhà phát hành phim** và **Quản trị viên**.
- Xem, tìm kiếm và lọc phim (**F2 Movie Lookup and Showtimes** — `UC04 Browse Movies`, `UC05 Search & Filter Movies`, `UC06 View Movie Details & Showtimes`).
- Xếp lịch chiếu có kiểm tra trùng phòng tự động (**F6 Cinema Management** — `UC20 Schedule Showtimes with Conflict Check`, `UC26 Edit or Cancel Showtime`, `UC27 Check Room Conflict`). Giờ kết thúc bằng giờ bắt đầu cộng thời lượng phim cộng thời gian dọn phòng (mặc định 15 phút).
- Giữ ghế tạm thời trong 10 phút, tự động nhả ghế khi hết hạn để một ghế không bao giờ bị bán hai lần (**F3 Online Ticket Booking** — `UC07 Select Seats & Hold 10 min`).
- Thanh toán mô phỏng và vé điện tử có mã QR (**F3 Online Ticket Booking** — `UC08 Pay & Issue QR E-Ticket`).
- Lịch sử đặt vé và huỷ vé theo toàn bộ đơn đặt vé (whole-booking cancellation) (**F4 Ticket Management** — `UC09 View Booking History`, `UC10 Cancel Ticket`).
- Màn hình doanh thu phim cho **Nhà phát hành phim** (**F5 Distributor Portal** — `UC11–UC14`) và thống kê doanh số / tra cứu vé đã bán cho **Quản trị viên** (**F6 Cinema Management** — `UC15–UC19`, `UC21`, `UC25`).
- Các tính năng Generative AI (**F7 AI Assistant** — `UC22 View AI Spoiler-free Summary`, `UC23 View AI Personalized Suggestions`). Các luồng đặt vé cốt lõi vẫn dùng được khi dịch vụ AI không khả dụng.

## Công nghệ sử dụng

| Thành phần                   | Công nghệ                                                  |
| :--------------------------- | :--------------------------------------------------------- |
| Front-end                    | React 19 + TypeScript + Vite                               |
| Back-end                     | Node.js 24 LTS + Express 5 + TypeScript                    |
| Database                     | PostgreSQL (Supabase) + node-postgres + SQL migrations     |
| Dịch vụ AI                   | Google Gemini API (gọi phía server qua adapter AIProvider) |
| Quản lý dự án                | JIRA                                                       |
| Quản lý mã nguồn và cộng tác | Git và GitHub                                              |

## Bắt đầu

```bash
# 1. Clone repository
git clone https://github.com/bicdiep/CineHub.git
cd CineHub

# 2. Tạo file môi trường local từ file mẫu
cp .env.example .env

# 3. Tạo project Supabase của riêng bạn, rồi đặt DATABASE_URL, SUPABASE_URL và
#    SUPABASE_SERVICE_ROLE_KEY trong .env (xem docs/supabase-setup.md)

# 4. Cài các dependency theo đúng phiên bản đã khoá
npm ci

# 5. Chạy back-end ở một terminal
npm run dev:api

# 6. Chạy front-end ở một terminal khác
npm run dev:web
```

Mở `http://localhost:5173`. Front-end chuyển tiếp (proxy) các request `/api` tới back-end ở `http://localhost:3000`.

### Database

Mỗi thành viên chạy app trên **project Supabase của riêng mình**, nhóm không dùng chung database. Cùng một project chứa cả database PostgreSQL và các bucket Storage lưu ảnh đại diện, poster. Chi tiết hơn có trong [docs/supabase-setup.md](docs/supabase-setup.md).

#### Thiết lập database trên Supabase

1. **Tạo project.** Trên [supabase.com](https://supabase.com), bấm **New project**, đặt **Database password** và ghi lại, chọn region gần nhất. Gói Free là đủ.
2. **Lấy connection string.** Bấm **Connect**, chọn **Session pooler**, copy chuỗi, thay `[YOUR-PASSWORD]` bằng mật khẩu database, rồi thêm `?uselibpqcompat=true&sslmode=require` vào cuối. Mật khẩu có ký tự đặc biệt thì phải mã hoá (`@` → `%40`, `#` → `%23`, `/` → `%2F`).
3. **Tạo bảng.** Vào **SQL Editor**, dán toàn bộ file `db/migrations/schema.sql` rồi bấm **Run**. Sau đó bật Row Level Security cho mọi bảng để Data API không đọc được dữ liệu:

   ```sql
   DO $$ DECLARE t text; BEGIN
     FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
       EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
     END LOOP; END $$;
   ```

4. **Tạo bucket.** Vào **Storage**, tạo `avatars` (không bật Public) và `posters` (bật Public).
5. **Lấy key.** Vào **Project Settings → API Keys → Legacy API Keys**, copy key **service_role**. Project URL có dạng `https://<project-id>.supabase.co`, Project ID xem ở **Project Settings → General**.
6. **Điền `.env`:**

   ```dotenv
   DATABASE_URL=<connection string ở bước 2>
   SUPABASE_URL=https://<project-id>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<key service_role>
   CINEHUB_ALLOW_DEMO_SEED=1
   CINEHUB_DEMO_PASSWORD=<mật khẩu chung của các tài khoản seed, từ 8 ký tự>
   ```

7. **Nạp dữ liệu.** Tại thư mục gốc repo:

   ```bash
   npm ci
   node --env-file=.env database/seeds/demo.mjs --admin-only   # chỉ tài khoản admin
   npm run seed:build2                                       # Build-2: 25 phim, 3 phòng
   ```

   Build-2 có sẵn 25 poster trong Git; không cần tải ảnh hoặc key Storage khi seed. Chạy lại không tạo trùng.

8. **Chạy app** bằng `npm run dev:api` và `npm run dev:web`, rồi đăng nhập bằng `admin@scrum84.example.test`, `customer-a@scrum84.example.test` hoặc `distributor@scrum84.example.test` với mật khẩu `CINEHUB_DEMO_PASSWORD`. Các tài khoản seed khác có trong [database/seeds/README.md](database/seeds/README.md).

Muốn làm lại từ database trống: chạy `DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role;` trong SQL Editor, rồi làm lại bước 3 và bước 7. Các lỗi thường gặp và cách sửa có trong [docs/supabase-setup.md](docs/supabase-setup.md).

Key `service_role` chỉ đặt trong `.env`: key này bỏ qua Row Level Security, nên không commit, không gửi cho ai và không đặt vào biến `VITE_`.

Nếu muốn làm việc offline với database local, chạy `docker compose up -d db`, đặt `DATABASE_URL=postgres://cinehub:cinehub_dev@localhost:5432/cinehub` trong `.env` và áp dụng `db/migrations/schema.sql` (xem [db/migrations/README.md](db/migrations/README.md)). Integration test luôn dùng biến riêng `TEST_DATABASE_URL`; tuyệt đối không trỏ biến này vào database trong `DATABASE_URL`, vì test sẽ TRUNCATE các bảng.

Để chạy toàn bộ môi trường local bằng container kèm Nginx, dùng `docker compose up` rồi mở `http://localhost:8080`.

## Cấu trúc dự án

```text
.
├── .github/                 # Template GitHub và các workflow của repository
├── backend/                 # API Express và các service nghiệp vụ theo domain
│   └── src/
│       ├── config/          # Cấu hình runtime đã được kiểm tra hợp lệ
│       ├── database/        # Connection pool PostgreSQL
│       └── modules/         # Các module nghiệp vụ: accounts-permissions, movie-catalog, booking-ticketing,
│                            # distributor-admin, scheduling, ai-assistant, health
├── docs/                    # Tài liệu dự án và các sản phẩm bàn giao đã xuất
├── frontend/                # Ứng dụng React SPA
│   └── src/
│       ├── app/             # Điểm khởi động ứng dụng và layout cấp cao nhất
│       ├── features/        # Các tính năng phía người dùng: auth, catalog, booking, distributor, admin, ai
│       └── shared/          # Component UI, API client, kiểu dữ liệu và tiện ích dùng chung
├── database/seeds/          # Dữ liệu demo (SCRUM-84)
├── db/migrations/           # Các migration schema PostgreSQL theo thứ tự
├── infra/nginx/             # Cấu hình reverse proxy cho môi trường local
├── .env.example             # File mẫu biến môi trường (không chứa bí mật)
├── compose.yaml             # (Tuỳ chọn) Container PostgreSQL, API, web và Nginx chạy local
├── eslint.config.js         # Quy tắc ESLint dùng chung
├── package.json             # npm workspaces gốc và các script chung
└── tsconfig.base.json       # Cấu hình TypeScript strict dùng chung
```

Mã nguồn React nằm trong `frontend/`; API route và logic nghiệp vụ nằm trong `backend/`. Thay đổi schema SQL đặt trong `db/migrations/`, còn cấu hình proxy và container cho môi trường local đặt trong `infra/` và `compose.yaml`.

## Lệnh kiểm tra chất lượng

- `npm run lint` - kiểm tra quy ước code JavaScript và TypeScript
- `npm run format:check` - kiểm tra định dạng code
- `npm run typecheck` - kiểm tra kiểu TypeScript trên cả hai workspace
- `npm run format` - tự động định dạng lại các file

> Không bao giờ commit file `.env` hay bất kỳ thông tin bí mật nào lên repository. Chỉ giữ file mẫu `.env.example` trên Git, còn thông tin xác thực thật thì lưu ở máy mình hoặc trong dịch vụ quản lý secret đã được duyệt.

## Lịch trình và các mốc dự án

Dự án gồm năm sprint (05/10/2026 – 12/12/2026), khớp với các giai đoạn của môn học: Inception = Sprint 1, Elaboration = Sprint 2–3, Construction = Sprint 4–5 (SDP v1.3).

| Giai đoạn    | Sprint   | Thời gian     | Mốc (Git tag)          |
| ------------ | -------- | ------------- | ---------------------- |
| Inception    | Sprint 1 | 05/10 – 18/10 | –                      |
| Elaboration  | Sprint 2 | 19/10 – 01/11 | –                      |
| Elaboration  | Sprint 3 | 02/11 – 13/11 | `elaboration-baseline` |
| Construction | Sprint 4 | 14/11 – 27/11 | `pa4-demo`, `build-1`  |
| Construction | Sprint 5 | 28/11 – 12/12 | `build-2`              |

Các tag mốc đánh dấu ảnh chụp (snapshot) của toàn bộ dự án:

- `elaboration-baseline`: kiến trúc và baseline dự án đã được duyệt vào cuối Sprint 3.
- `pa4-demo`: bản snapshot build phục vụ demo PA4 (SDP v1.3 Mục 4.2.3) trước khi sửa lỗi cho Build 1.
- `build-1`: bản phát hành beta Build 1 và buổi demo end-to-end vào cuối Sprint 4.
- `build-2`: bản phát hành cuối cùng Build 2 vào cuối Sprint 5.

Các tag là annotated Git tag. Bất kỳ thành viên nào cũng có thể chuẩn bị tag, nhưng tag phải được Configuration and Build Manager review và chỉ Configuration and Build Manager được phép push tag. Theo quy trình bình thường, mỗi tag trỏ tới một commit đã tích hợp và build được trên `main`. Phạm vi chi tiết của các mốc, quy trình gắn tag và các ngoại lệ đã được duyệt được ghi trong [CONTRIBUTING.md](CONTRIBUTING.md). Một tag là ảnh chụp của toàn bộ dự án tại một mốc, không phải một nhánh riêng cho một tính năng hay một thành viên.

## Quản lý dự án và tài liệu

- **JIRA** được dùng để quản lý product backlog, công việc, bug và yêu cầu thay đổi. Vấn đề và yêu cầu thay đổi được tạo thành JIRA issue, xem xét trong buổi họp nhóm hằng tuần và được ghi nhận theo một trong các kết quả xử lý của SDP: **Approved**, **Rejected** hoặc **Deferred**.
- Nhóm lưu tài liệu dự án trong thư mục chung của nhóm. Tài liệu được xuất vào repository này ở mỗi lần nộp bài để mã nguồn và tài liệu liên quan được xem xét cùng nhau.
- Tài liệu đặt tên theo quy ước `CineHub-<Type>-v<major>.<minor>` (ví dụ `CineHub-SDP-v1.3`). Mọi cập nhật tài liệu phải được ghi vào **Revision History** của tài liệu đó.
- Kho lưu trữ Git từ xa và thư mục chung của nhóm là bản sao lưu của dự án. Mỗi thành viên giữ một bản clone Git ở máy mình. Không được xoá các tag mốc và tài liệu đã nộp trước khi kết thúc môn học.

## Đóng góp

Vui lòng đọc [CONTRIBUTING.md](CONTRIBUTING.md) trước khi thực hiện thay đổi. Tài liệu này trình bày:

- GitHub Flow, quy tắc đặt tên nhánh và vòng đời của nhánh.
- Quy ước commit message và yêu cầu đối với Pull Request.
- Trách nhiệm review code, phê duyệt và merge.
- Cách xử lý JIRA issue và quản lý tài liệu.
- Quy tắc tag mốc, baseline, sao lưu và lưu giữ.

Nhánh `main` được bảo vệ và phải luôn build được. Mọi thay đổi vào `main` đều qua Pull Request gắn với JIRA issue và được ít nhất một thành viên khác review. Sau khi PR được duyệt và tất cả các check bắt buộc đều pass, bất kỳ thành viên nào khác cũng có thể merge.

## Thành viên

| Thành viên           | MSSV     | Vai trò                                             |
| -------------------- | -------- | --------------------------------------------------- |
| Nguyen Thanh Ha Uyen | 24120243 | Trưởng nhóm, quản lý dự án; Developer               |
| Duong Thi Bich Diep  | 24120247 | Quản lý cấu hình và build; Developer                |
| Ngo Thanh Khang      | 24120066 | Phân tích yêu cầu, quản lý tài liệu; Developer      |
| Doan Ham Triem       | 24120473 | Trưởng nhóm kiểm thử; Developer                     |
| Nguyen Quoc Dat      | 24120282 | Trưởng kỹ thuật kiến trúc và tích hợp AI; Developer |

Tất cả thành viên đều tham gia phát triển trong suốt dự án.

## Giấy phép

Dự án phục vụ mục đích học tập. `<Thêm giấy phép nếu cần>`
