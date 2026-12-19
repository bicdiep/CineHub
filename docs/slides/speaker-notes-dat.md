# Lời thuyết trình: Đạt (slide 18–20 và demo trực tiếp, tổng 2,5 phút lõi / 3 phút đầy đủ)

## Slide 18: Kịch bản Demo trực tiếp: Đặt vé trọn luồng & Trợ lý AI (10 giây · 00:00–00:10)

Mình là Đạt, phụ trách phần demo trực tiếp CineHub: đi trọn luồng Khách hàng từ tìm phim, tóm tắt AI, giữ ghế 10 phút, thanh toán nhận vé QR đến lịch sử vé.

## Slide 19: Điểm nhấn Kỹ thuật & Kế hoạch Đảm bảo Demo An toàn (10 giây · 00:10–00:20)

Mời Thầy/Cô chú ý ba điểm: khóa ghế nguyên tử 10 phút, AI có fallback không chặn đặt vé, và xếp lịch chống trùng cộng 15 phút dọn phòng. Mình chuyển sang ứng dụng ngay ạ.

## Demo trực tiếp trên ứng dụng CineHub (02:00 lõi — 02:30 gồm điểm nhấn Quản trị)

### Bước 1: Trang chủ & Tìm phim — UC04, UC05, UC23 (20 giây · 00:20–00:40)

Ở Trang chủ, tài khoản `customer-a` thấy ngay mục Gợi ý dành cho bạn theo sở thích phim. Mình vào Tìm phim, nhập "Interstellar" để lọc tức thì và mở `INTERSTELLAR (CHIẾU LẠI)`.

### Bước 2: Chi tiết phim & Tóm tắt AI — UC06, UC22 (20 giây · 00:40–01:00)

Mình nhấn nút "Tóm tắt nội dung bằng AI". Server gọi Gemini ngoài DB transaction trong tối đa 10 giây, trả về tóm tắt dưới 150 từ gắn nhãn "Tóm tắt do AI tạo", không lộ nội dung; nếu lỗi sẽ tự hiện mô tả gốc. Mình bấm "Chọn suất chiếu".

### Bước 3: Chọn suất, Sơ đồ ghế & Giữ chỗ 10:00 — UC06, UC07 (30 giây · 01:00–01:30)

Mình chọn suất `18:00` ngày mai tại Phòng Demo R1 định dạng 2D rồi bấm "Chọn ghế". Sơ đồ có ghế thường `90.000 đ`, VIP `120.000 đ`, ghế đôi `200.000 đ`. Mình chọn `A3` và `B3` tổng `210.000 đ`, bấm "Tiếp tục" để khóa ghế nguyên tử với đồng hồ "Giữ chỗ còn lại" `10:00`.

### Bước 4: Thanh toán mô phỏng & Vé điện tử QR — UC08 (30 giây · 01:30–02:00)

Tại trang Thanh toán, đồng hồ giữ chỗ vẫn chạy theo mốc server. CineHub dùng thanh toán mô phỏng nên không thu thập thẻ thật; mình chọn Ví MoMo và nhấn "Xác nhận thanh toán". Đơn vé được tạo nguyên tử cùng hai mã QR riêng cho `A3` và `B3`.

### Bước 5: Lịch sử đặt vé & Chi tiết đơn vé — UC09, UC10 (20 giây · 02:00–02:20)

Mở "Vé của tôi", đơn mới hiện đầu danh sách với nhãn "✓ Còn hiệu lực" cùng các đơn "● Đã qua" trước đó. Vào "Xem chi tiết", khách xem lại mã QR và nút "Hủy đơn vé" trước giờ chiếu ít nhất 2 tiếng.

### Bước 6 (Tùy chọn): Điểm nhấn Quản trị — UC20, UC27 & UC21 (30 giây · 02:20–02:50)

*(Bỏ qua nếu cần chốt tròn 02:30 và chuyển thẳng Slide 20.)*

Sang cửa sổ Quản trị ở "Lập lịch chiếu", mình thử xếp phim `Ebenezer Phép Màu Đêm Giáng Sinh` vào Phòng Demo R1 lúc `18:30` ngày mai rồi bấm "Xác nhận lập lịch". Do trùng suất `INTERSTELLAR (CHIẾU LẠI)` `18:00–21:04` đã tính 15 phút dọn phòng, hệ thống từ chối nguyên tử và gợi ý 3 giờ trống gần nhất; bên cạnh là trang "Thống kê doanh thu rạp" loại trừ vé đã hủy.

## Slide 20: Cảm ơn Thầy/Cô và các bạn đã lắng nghe (10 giây · 02:20–02:30 lõi / 02:50–03:00 đầy đủ)

Vừa rồi là phần thuyết trình và demo CineHub của Nhóm 10. Cảm ơn Thầy/Cô và các bạn đã lắng nghe, nhóm rất mong nhận được câu hỏi ạ.
