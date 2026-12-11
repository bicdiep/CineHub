# Thiết lập Supabase — SCRUM-105 (project Supabase riêng của mỗi thành viên)

## Phạm vi

Mỗi thành viên tự tạo **một project Supabase riêng** để chạy và test app. Nhóm không dùng chung database,
nên bạn có thể xoá, seed lại hay thử dữ liệu tuỳ ý mà không ảnh hưởng người khác.
API đọc biến `DATABASE_URL` (`backend/src/database/pool.ts`). Ảnh đại diện và poster phim được lưu trên
**Supabase Storage** của cùng project đó (biến `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`).
Schema trong `db/migrations/` chạy được trên PostgreSQL 17 của Supabase, vì không dùng tính năng
riêng của PostgreSQL 18, và extension duy nhất cần dùng là `btree_gist` thì Supabase có sẵn.

Mọi bước dưới đây đều do **chính bạn** làm trên project của mình:

| Bước                                | Tần suất                  |
| ----------------------------------- | ------------------------- |
| 0. Tạo project Supabase             | Một lần                   |
| 1. Lấy connection string            | Một lần                   |
| 2. Tạo schema                       | Một lần, trên DB trống    |
| 3. Tạo bucket Storage, lấy key      | Một lần                   |
| 3b. Tạo admin / nạp dữ liệu demo    | Một lần, chạy lại khi cần |
| 4. Trỏ app ở máy mình sang Supabase | Một lần                   |
| 5. Bảo mật project                  | Một lần                   |

## 0. Tạo project Supabase

Đăng nhập [supabase.com](https://supabase.com), bấm **New project**, đặt tên (ví dụ `cinehub-<tên bạn>`),
đặt **Database password** và lưu lại, chọn region gần nhất (ví dụ Singapore), gói Free là đủ.
Đợi vài phút cho project khởi tạo xong.

## 1. Lấy connection string

Trên Supabase Dashboard, mở project, bấm **Connect** rồi chọn **Session pooler**:

```text
postgresql://postgres.<project-ref>:<PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

Sau đó thêm tham số SSL vào cuối chuỗi:

```text
postgresql://postgres.<project-ref>:<PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres?uselibpqcompat=true&sslmode=require
```

- Dùng **Session pooler**. Host của _Direct connection_ chỉ hỗ trợ IPv6 nên thường không kết nối
  được từ mạng gia đình hay mạng trường.
- Bắt buộc phải có `uselibpqcompat=true&sslmode=require`. Nếu thiếu, thư viện `pg` 8.x hiểu
  `sslmode=require` là kiểm tra chứng chỉ đầy đủ và báo lỗi `self-signed certificate in certificate chain`.
- Nếu mật khẩu có ký tự đặc biệt thì phải URL-encode (ví dụ `@` → `%40`, `#` → `%23`, `/` → `%2F`).
- Connection string chứa mật khẩu database: chỉ đặt trong `.env`, tuyệt đối không commit lên Git.

## 2. Tạo schema (một lần, trên database trống)

Chọn một trong hai cách:

- **Dashboard:** mở **SQL Editor**, dán toàn bộ nội dung file `db/migrations/schema.sql` rồi bấm **Run**.
- **psql:**

  ```bash
  psql "<connection-string>" -v ON_ERROR_STOP=1 -f db/migrations/schema.sql
  ```

`schema.sql` chỉ dùng cho database trống. Chạy lần thứ hai sẽ báo lỗi vì các bảng đã tồn tại.
Hãy xem **Table Editor** trước: nếu đã có các bảng `users`, `movies`, `rooms` thì bỏ qua bước này.

## 3. Supabase Storage (ảnh đại diện và poster)

1. **Storage → New bucket**:
   - `avatars`: **không** bật _Public bucket_ (ảnh đại diện chỉ chủ tài khoản xem, qua API).
   - `posters`: bật _Public bucket_. Nếu bucket này đã có thì giữ nguyên.
2. **Project Settings → API Keys** (hoặc **API**): copy **Project URL** và key **service_role**
   (`secret`). Đây là key toàn quyền: chỉ đặt trong `.env` của backend, không commit, không gửi cho
   ai, không đặt vào biến `VITE_...` của frontend.
3. Thêm vào `.env`:

   ```dotenv
   SUPABASE_URL=https://<project-ref>.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=<service_role key>
   ```

Nếu bỏ trống hai biến này, API lưu ảnh upload vào thư mục `uploads/` trên máy bạn.
Poster của 25 phim seed đã có trong Git và được front-end phục vụ từ `/seed-posters/`;
chạy seed không cần hai biến Storage này và không tải/chép poster ra ngoài.

## 3b. Tài khoản admin và dữ liệu demo (seed)

Thêm vào `.env` (không commit file này):

```dotenv
CINEHUB_ALLOW_DEMO_SEED=1
CINEHUB_DEMO_PASSWORD=<mật khẩu chung của các tài khoản seed, từ 8 ký tự>
```

Tại thư mục gốc repo, sau `npm ci`:

```bash
# Bản nộp tối thiểu: chỉ có tài khoản admin
node --env-file=.env database/seeds/demo.mjs --admin-only
# Đầy đủ Build-2: 25 phim, 3 phòng, các tình huống kiểm thử
npm run seed:build2
```

Build-2 gồm 25 phim có đủ metadata/trailer và 25 poster riêng trong repo; tài khoản theo vai trò,
3 phòng với layout Standard/VIP/Couple; yêu cầu suất chiếu đủ trạng thái, lịch chiếu 14 ngày tới,
giữ ghế, vé đã bán, thanh toán và hoàn tiền giả lập. Ngày/ID/tổng giao dịch thay đổi theo ngày seed.
Lệnh không có `--build-2` chỉ tạo bộ cơ bản 12 phim/2 phòng.
Chi tiết tài khoản, trạng thái và cách xác minh: [database/seeds/README.md](../database/seeds/README.md).

Đăng nhập bằng `<tài khoản>@scrum84.example.test` và mật khẩu `CINEHUB_DEMO_PASSWORD`. Chạy lại seed
không tạo dữ liệu trùng và không đổi mật khẩu của tài khoản đã có; chạy vào ngày sau sẽ thêm lịch chiếu
cho các ngày mới.

## 4. Trỏ app ở máy mình sang Supabase

Trong file `.env` ở máy bạn (copy từ `.env.example`), đặt `DATABASE_URL` bằng connection string ở
bước 1, rồi chạy app:

```bash
npm run dev:api   # terminal 1
npm run dev:web   # terminal 2
```

Không cần chạy `docker compose up -d db` nữa.

## 5. Bảo mật project

Supabase tự động mở các bảng trong schema `public` qua Data API (REST/GraphQL). Khi Row Level
Security (RLS) đang tắt, ai có anon key của project cũng đọc được mọi bảng, kể cả cột
`users.password_hash`. CineHub có API riêng và không dùng Data API, vì vậy:

- Tắt Data API trong **Project Settings → Data API**, **hoặc** bật RLS cho mọi bảng mà không tạo
  policy nào. Backend kết nối bằng user `postgres`, là chủ sở hữu các bảng, nên không bị RLS chặn.
- Key `service_role` bỏ qua RLS: chỉ backend dùng nó (cho Storage). Không chia sẻ công khai, không
  đưa vào frontend. Nếu lỡ lộ, vào **Project Settings → API Keys** để tạo key mới.

## Làm việc trên project riêng

- Dữ liệu chỉ nằm trên project của bạn: tài khoản, phim hay ảnh bạn tạo, thành viên khác không thấy.
  Khi cần cùng dữ liệu để test, mỗi người chạy seed trên project của mình.
- Muốn làm lại từ đầu: vào **SQL Editor** chạy
  `DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role;`
  rồi làm lại bước 2, 3b và 5. File trong bucket không bị xoá theo.
- Thay đổi schema vẫn phải đi qua `db/migrations/` và PR đã được review. Khi `main` có migration mới,
  mỗi người tự áp nó lên project của mình.
- Test integration dùng `TEST_DATABASE_URL`, tên database bắt buộc phải chứa chữ `test`, và test sẽ
  `TRUNCATE` các bảng. **Không trỏ `TEST_DATABASE_URL` vào database trong `DATABASE_URL`.**
  Hãy dùng database Docker local hoặc một project Supabase khác để chạy test.
- Project gói Free sẽ bị tạm dừng nếu không có hoạt động khoảng một tuần. Bấm **Restore** trên
  Dashboard để chạy lại.

## Xử lý lỗi thường gặp

| Lỗi                                                    | Cách xử lý                                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `self-signed certificate in certificate chain`         | Thêm `?uselibpqcompat=true&sslmode=require` vào cuối `DATABASE_URL`.                   |
| `getaddrinfo ENOTFOUND db.<ref>.supabase.co` / timeout | Bạn đang dùng Direct connection (IPv6). Hãy dùng chuỗi Session pooler.                 |
| `password authentication failed`                       | Sai mật khẩu, hoặc chưa URL-encode ký tự đặc biệt. User phải có dạng `postgres.<ref>`. |
| `Tenant or user not found`                             | Sai region trong host pooler, hoặc project đang bị tạm dừng.                           |
| `relation "users" does not exist`                      | Chưa tạo schema, hãy làm bước 2 trước.                                                 |
| `Set CINEHUB_DEMO_PASSWORD ...`                        | Đặt `CINEHUB_DEMO_PASSWORD` (từ 8 ký tự) trong `.env`.                                 |
| `Seeding requires CINEHUB_ALLOW_DEMO_SEED=1`           | Đặt `CINEHUB_ALLOW_DEMO_SEED=1` trong `.env` và chạy với `--env-file=.env`.            |
| `Bucket not found` khi upload ảnh                      | Chưa tạo bucket `avatars` / `posters` (bước 3), hoặc sai tên bucket trong `.env`.      |
| Ảnh upload không vào bucket                            | Chưa đặt `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY`, nên ảnh lưu trong `uploads/`.  |
