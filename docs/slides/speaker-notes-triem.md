# Lời thuyết trình: Triêm (slide 15–17, khoảng 2,5 phút)

SLIDE 15
Khoảng 45 giây. Tôi trình bày phần kiểm thử UC15 đến UC19, gồm 46 ca trong tổng số 211 định nghĩa của master. Phạm vi này bao gồm duyệt Nhà phát hành, duyệt phim, quản lý phòng và sơ đồ ghế, giá vé và duyệt yêu cầu suất chiếu.

Đợt build-2 ngày 13 tháng 12 sử dụng commit b27a2c9. Đợt kiểm tra bổ sung ngày 14 đến 15 tháng 12 sử dụng commit 3905083. Tôi ghi riêng hai mốc để người xem biết kết quả thuộc phiên bản nào.

Môi trường thực thi là Chrome trên Windows và dữ liệu QA riêng trong Supabase. Ngoài thao tác giao diện, tôi kiểm tra API và dữ liệu trước sau cho các điều kiện như ghế đang giữ, ghế đã bán, phân quyền và hai Admin xử lý cùng hồ sơ. Phần này chưa có lượt chạy trên Android thật.

Sources
https://nmcnpm-nhom10.atlassian.net/browse/SCRUM-167
SCRUM159_Execute_UC15-UC19_Triem_20261215_Review.xlsx, Test cases and Execution history
Build-2 b27a2c9e017e6087472e7871f29b9993fa847c46. Candidate 39050837ada42d8fedd9d244c70db5d4bf6eb7a8


SLIDE 16
Khoảng 60 giây. Trên build-2, 45 trong 46 ca đạt và một ca thất bại. Ca đó thuộc UC18: giao diện bỏ dấu âm khi nhập giá rồi lưu thành một giá dương rất thấp. API trực tiếp vẫn từ chối giá âm. Báo cáo giữ nguyên lịch sử thất bại này.

Ở bản candidate 3905083, toàn bộ 46 ca đạt theo kết quả kiểm tra ngày 14 đến 15 tháng 12. Giao diện chặn nhập âm và API trả về 400 khi gửi giá âm. Đạt đã xác nhận bản sửa giá âm trong SCRUM-165, PR #61 tại commit 518fc88. Bug vẫn cần retest trên tag build-2.1; không dùng kết quả candidate thay lượt retest này.

Ngoài bug giá âm mức Major, báo cáo còn một câu hỏi cần xác nhận: lập lịch và mở sơ đồ ghế trước ngày khởi chiếu hiển thị. Nó thuộc UC20 và nằm ngoài mẫu số 46 ca này. Khang đang xác nhận quy tắc suất chiếu sớm. Vì vậy, 46 ca đạt chưa có nghĩa toàn dự án đã hoàn tất. Số cuối build-2.1 và tổng hợp toàn nhóm sẽ cập nhật sau retest.

Sources
SCRUM159_Execute_UC15-UC19_Triem_20261215_Review.xlsx, Execution history, Summary and Bug report
review-data.json: QA159-BUG-01 Major, QA159-BUG-02 Major
https://nmcnpm-nhom10.atlassian.net/browse/SCRUM-159


SLIDE 17
Khoảng 45 giây. Phần tự động hóa có ba kịch bản đăng ký UC01 và ba kịch bản đăng nhập UC02. Các script thao tác trên trình duyệt rồi kiểm tra kết quả mong đợi, thay vì chỉ kiểm tra ứng dụng có build thành công hay không.

UC01 kiểm tra đăng ký thành công, email trùng và xác nhận mật khẩu không khớp. UC02 kiểm tra chuyển trang theo vai trò, sai thông tin đăng nhập và bỏ trống trường bắt buộc. Chạy từng ca và chạy suite là hai cách chạy cùng các kịch bản, nên không cộng thành mười hai ca.

Bằng chứng cũ được giữ riêng theo phiên bản. Với build-2.1, tôi sẽ chốt commit, chạy lại hai suite và ghi clip ngắn thể hiện kết quả, sau đó đối chiếu số liệu cuối với báo cáo SCRUM-178. Tại thời điểm bản slide này, kết quả chạy lại và clip build-2.1 vẫn đang chờ.

Sources
tests/katalon/UC01_README.md and tests/katalon/evidence/README.md in SCRUM-146 canonical-check
https://nmcnpm-nhom10.atlassian.net/browse/SCRUM-167
https://nmcnpm-nhom10.atlassian.net/browse/SCRUM-176

Phạm vi PR: chỉ thay dữ liệu slide 15–17 trong template chung, giữ slide 1–14 và 18–20. Các số liệu là lịch sử báo cáo SCRUM-159, chưa phải tổng nghiệm thu nhóm hoặc kết quả build-2.1.
