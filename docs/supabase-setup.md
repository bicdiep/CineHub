# Thiết lập Supabase — SCRUM-105 (database dùng chung của nhóm)

## Phạm vi

Nhóm dùng chung một database PostgreSQL trên **Supabase** thay cho database Docker chạy local.
Không cần sửa code ứng dụng: API chỉ đọc biến `DATABASE_URL` (`backend/src/database/pool.ts`).
Schema trong `db/migrations/` chạy được trên PostgreSQL 17 của Supabase, vì không dùng tính năng
riêng của PostgreSQL 18, và extension duy nhất cần dùng là `btree_gist` thì Supabase có sẵn.

Ai làm gì:

| Bước                                | Người làm               | Tần suất                  |
| ----------------------------------- | ----------------------- | ------------------------- |
| 1. Lấy connection string            | Mọi thành viên          | Một lần                   |
| 2. Tạo schema                       | Một người (chủ project) | Một lần, trên DB trống    |
| 3. Nạp dữ liệu demo (seed)          | Một người (chủ project) | Một lần, chạy lại khi cần |
| 4. Trỏ app ở máy mình sang Supabase | Mọi thành viên          | Một lần                   |
| 5. Bảo mật project                  | Một người (chủ project) | Một lần                   |

Nếu project Supabase của nhóm đã có sẵn schema và dữ liệu seed, bạn chỉ cần làm bước 1 và bước 4.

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
- Chỉ gửi connection string qua kênh riêng tư. Tuyệt đối không commit lên Git.

## 2. Tạo schema (một lần, trên database trống)

Chọn một trong hai cách:

- **Dashboard:** mở **SQL Editor**, dán toàn bộ nội dung file `db/migrations/schema.sql` rồi bấm **Run**.
- **psql:**

  ```bash
  psql "<connection-string>" -v ON_ERROR_STOP=1 -f db/migrations/schema.sql
  ```

`schema.sql` chỉ dùng cho database trống. Chạy lần thứ hai sẽ báo lỗi vì các bảng đã tồn tại.
Hãy xem **Table Editor** trước: nếu đã có các bảng `users`, `movies`, `rooms` thì bỏ qua bước này.

## 3. Nạp dữ liệu demo (seed, SCRUM-84)

Seed tạo 4 tài khoản demo, 6 phim, 2 phòng chiếu và lịch chiếu trong 7 ngày (xem
`database/seeds/README.md`). Seed cần **bcrypt hash** của mật khẩu từng tài khoản. Database không
bao giờ lưu mật khẩu dạng chữ thường. Hash là chuỗi đã mã hoá một chiều, từ hash không suy ngược
ra được mật khẩu. Seed đọc hash từ biến môi trường để mật khẩu không bị đưa lên Git.

Chạy đoạn sau trong PowerShell, tại thư mục gốc repo, sau khi đã chạy `npm ci`. Thay dòng đầu bằng
connection string của bạn. Các mật khẩu trong lệnh (`Admin@123`, …) chỉ là ví dụ; hãy đổi thành
mật khẩu nhóm đã thống nhất:

```powershell
$env:DATABASE_URL = "postgresql://postgres.<project-ref>:<PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres?uselibpqcompat=true&sslmode=require"
$env:CINEHUB_ALLOW_DEMO_SEED = "1"
$h = node -e "const b=require('bcrypt');for(const p of process.argv.slice(1))console.log(b.hashSync(p,10))" "Admin@123" "CustomerA@123" "CustomerB@123" "Distributor@123"
$env:CINEHUB_DEMO_ADMIN_HASH       = $h[0]
$env:CINEHUB_DEMO_CUSTOMER_A_HASH  = $h[1]
$env:CINEHUB_DEMO_CUSTOMER_B_HASH  = $h[2]
$env:CINEHUB_DEMO_DISTRIBUTOR_HASH = $h[3]
node database/seeds/demo.mjs
```

Trên macOS/Linux (bash):

```bash
export DATABASE_URL='postgresql://...?uselibpqcompat=true&sslmode=require'
export CINEHUB_ALLOW_DEMO_SEED=1
hash() { node -e "console.log(require('bcrypt').hashSync(process.argv[1],10))" "$1"; }
export CINEHUB_DEMO_ADMIN_HASH="$(hash 'Admin@123')"
export CINEHUB_DEMO_CUSTOMER_A_HASH="$(hash 'CustomerA@123')"
export CINEHUB_DEMO_CUSTOMER_B_HASH="$(hash 'CustomerB@123')"
export CINEHUB_DEMO_DISTRIBUTOR_HASH="$(hash 'Distributor@123')"
node database/seeds/demo.mjs
```

Khi chạy thành công, seed in ra `CineHub demo seed complete (SCRUM-84).` Đăng nhập bằng **mật khẩu
gốc**, không phải hash:

| Tài khoản                          | Vai trò     |
| ---------------------------------- | ----------- |
| `admin@scrum84.example.test`       | ADMIN       |
| `customer-a@scrum84.example.test`  | CUSTOMER    |
| `customer-b@scrum84.example.test`  | CUSTOMER    |
| `distributor@scrum84.example.test` | DISTRIBUTOR |

Lưu ý:

- Nếu tự gán hash bằng tay trong PowerShell, hãy dùng nháy đơn (`'$2b$10$...'`). Trong nháy kép,
  PowerShell coi `$...` là biến và làm hỏng hash.
- Chạy lại seed **không** đổi mật khẩu của tài khoản đã tồn tại. Người chạy seed gửi mật khẩu đã
  chọn cho nhóm qua kênh riêng tư; không ghi mật khẩu thật vào repo.
- Lịch chiếu chỉ có trong 7 ngày kể từ ngày chạy seed. Chạy lại seed để thêm các ngày tiếp theo;
  seed không tạo dữ liệu trùng.

## 4. Trỏ app ở máy mình sang Supabase

Trong file `.env` ở máy bạn (copy từ `.env.example`), đặt `DATABASE_URL` bằng connection string ở
bước 1, rồi chạy app:

```bash
npm run dev:api   # terminal 1
npm run dev:web   # terminal 2
```

Không cần chạy `docker compose up -d db` nữa.

## 5. Bảo mật project (chủ project)

Supabase tự động mở các bảng trong schema `public` qua Data API (REST/GraphQL). Khi Row Level
Security (RLS) đang tắt, ai có anon key của project cũng đọc được mọi bảng, kể cả cột
`users.password_hash`. CineHub có API riêng và không dùng Data API, vì vậy:

- Tắt Data API trong **Project Settings → Data API**, **hoặc** bật RLS cho mọi bảng mà không tạo
  policy nào. Backend kết nối bằng user `postgres`, là chủ sở hữu các bảng, nên không bị RLS chặn.
- Không chia sẻ key `service_role`; app không cần đến key này.

## Làm việc trên database dùng chung

- Mọi thành viên thấy cùng một dữ liệu. Báo trước cho nhóm khi chạy SQL có tính phá huỷ, chạy lại
  `schema.sql` hoặc xoá dữ liệu.
- Thay đổi schema vẫn phải đi qua `db/migrations/` và PR đã được review. Chỉ áp migration mới lên
  Supabase sau khi PR đó đã được merge.
- Test integration dùng `TEST_DATABASE_URL`, tên database bắt buộc phải chứa chữ `test`, và test sẽ
  `TRUNCATE` các bảng. **Tuyệt đối không trỏ `TEST_DATABASE_URL` vào database Supabase dùng chung.**
  Hãy dùng database Docker local hoặc một project Supabase riêng để chạy test.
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
| `Set CINEHUB_DEMO_..._HASH to a bcrypt hash`           | Biến hash bị trống hoặc bị hỏng do dùng nháy kép. Chạy lại các lệnh tạo hash.          |
| `Demo seeds require CINEHUB_ALLOW_DEMO_SEED=1`         | Đặt `CINEHUB_ALLOW_DEMO_SEED=1` trong cùng cửa sổ terminal với lệnh chạy seed.         |
