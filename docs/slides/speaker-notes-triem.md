# Triêm: slide 15–17

## Lời nói (khoảng 2,5 phút, gồm thao tác demo ngắn)

### Slide 15 (khoảng 40 giây)

Mình trình bày kiểm thử năm chức năng quản trị, từ duyệt nhà phát hành đến yêu cầu suất chiếu. Phần này có 46 ca trong master 211 ca của nhóm. Môi trường là Chrome trên Windows với Supabase QA riêng. Nhóm kiểm tra luồng đúng, dữ liệu biên, quyền truy cập và xử lý đồng thời. Trước khi chạy cần cố định phiên bản và dữ liệu. Khi kết thúc, mỗi ca phải có kết quả, minh chứng và lỗi được bàn giao. Phần này chưa kiểm chứng trên điện thoại thật hoặc các nền tảng khác.

### Slide 16 (khoảng 45 giây)

Trên build-2, 45 trong 46 ca đạt. Một ca trượt thuộc giá vé, mức Major: ô nhập bỏ dấu âm rồi có thể lưu thành giá dương rất thấp. API trực tiếp vẫn từ chối giá âm. Ở bản kiểm tra bổ sung, cả 46 ca đạt và lỗi này không tái hiện. Mình giữ riêng hai lượt để bảo toàn lịch sử kiểm thử. Số liệu này chỉ thuộc năm chức năng được giao. Kết quả toàn nhóm và kết quả chính thức của build-2.1 cần báo cáo tổng hợp sau re-test.

### Slide 17 (khoảng 40 giây, thêm 20–25 giây demo)

Tự động hóa gồm ba kịch bản đăng ký và ba kịch bản đăng nhập. Hai bộ đều đã đạt ba trên ba ở các phiên bản cũ được ghi trên slide. Kịch bản đăng nhập còn kiểm tra điều hướng và quyền của từng tài khoản. Khi demo, mình mở một ca rồi bấm Run. Katalon tự mở trình duyệt, nhập dữ liệu, bấm nút và verify kết quả. Sau đó mình chỉ bước kiểm tra trong log. Với mật khẩu sai, test vẫn đạt nếu ứng dụng từ chối đúng. Các kết quả cũ chưa thay thế lượt chạy trên build-2.1.

## Ghi chú khi bị hỏi (không đọc trong lời nói)

- Build-2 trỏ tới b27a2c9e017e6087472e7871f29b9993fa847c46. Bản tag Git annotated ghi 13/12/2026 15:34:03 +07:00, khác lịch kế hoạch 10/12 trong SDP/slide 8. 13/12 cũng là ngày ghi nhận đợt execute đầu. Slide 15–17 không tự đổi lịch phần của thành viên khác. Khi hỏi ngày, phân biệt lịch kế hoạch với metadata tag và ngày chạy thực tế.
- Candidate là main 39050837ada42d8fedd9d244c70db5d4bf6eb7a8, chạy 14–15/12/2026. Candidate này chưa phải tag build-2.1.
- Mẫu số 46 = 7 + 8 + 13 + 9 + 9. Đây là kết quả của UC15–UC19. Không cộng kết quả khác baseline hoặc tự suy ra số tổng 211 ca đã đạt.
- Mức độ trong mẫu 46 ca: 1 defect xác nhận Major (QA159-BUG-01). Không có defect Critical/Minor được ghi nhận trong mẫu này. Không tái hiện trên candidate không đồng nghĩa đã Closed trên build-2.1. Bản sửa liên quan SCRUM-165/PR #61, 518fc88.
- Việc suất chiếu sớm hơn ngày khởi chiếu là quan sát cần xác nhận quy tắc thuộc UC20, ngoài 46 verdict này. Không tính nó thành defect Major đã xác nhận trong biểu đồ/tổng kết này. Bản báo cáo gốc có ghi Major kèm yêu cầu xác nhận, nên phải lưu lịch sử và làm rõ trạng thái trước tổng hợp SCRUM-178. Không khẳng định quy tắc cấm suất chiếu sớm nếu chưa có căn cứ yêu cầu.
- 211 là số ca trong master. Kết quả toàn nhóm và phân bố severity cuối lấy từ SCRUM-178/CH-160. Bản này chưa có kết quả tổng hợp cuối, không gộp các báo cáo không cùng baseline.
- Katalon 6 ca gốc: UC01 gồm thành công, email trùng, xác nhận mật khẩu sai. UC02 gồm đăng nhập đúng theo ba vai trò, sai mật khẩu/email không tồn tại, bỏ trống từng ô/cả hai. Bộ tự record của Triêm chia UC02 thành 8 test case UI để thao tác, không đổi mẫu số 3 ca gốc.
- Log do Katalon sinh trong Reports hoặc Temp theo từng lần chạy. Helper dùng WebUI.takeScreenshot cho ảnh minh chứng. JUnit ghi các verdict. Record Web là một cách tạo script, không bắt buộc xuất hiện trong demo.

## Kịch bản demo trực tiếp (chuẩn bị trước giờ trình bày)

1. Chạy app và API trên baseline đã ghi nhận, dùng localhost:5173; mở Katalon và chọn profile đúng.
2. Chọn ca đăng nhập sai mật khẩu. Cho xem expected: thông báo sai thông tin và không có phiên đăng nhập.
3. Bấm Run/Chrome. Trình duyệt tự nhập và gửi form, script verify lỗi.
4. Mở Log Viewer để chỉ assertion và Passed. Demo chỉ thể hiện ca đã chạy. Chuẩn bị ảnh log gốc nếu trình duyệt/mạng gặp trục trặc.
5. Chỉ dùng clip thực sự quay từ lượt chạy đã ghi baseline. Chưa có clip xác minh trong bản sửa này nên không gắn nút video rỗng hoặc gọi ảnh tĩnh là clip.

## Hai phương án slide 17

- B (đang dùng): 3/3 UC01 ngày 08/12 trên main d9e2144 và 3/3 UC02 ngày 06/12 trên build-1. Hiển thị rõ chưa có kết quả xác nhận build-2.1. Có thể demo trực tiếp ca hiện tại nhưng phải nói baseline thực tế.
- A (sau re-test): thay dữ liệu slide 17 bằng số Passed/Failed thực tế của hai suite trên đúng tag build-2.1, ghi ngày chạy và commit, gắn clip đã quay. Giữ nguyên các kịch bản, đối chiếu với báo cáo SCRUM-176 và tổng hợp SCRUM-178. Không dùng số lịch sử để điền phương án A. Bản A chưa được phát hành do chưa có evidence re-test chính thức.

## Nguồn đối chiếu

- SCRUM-167/CH-149 và review của Khang: https://nmcnpm-nhom10.atlassian.net/browse/SCRUM-167
- SCRUM-159, workbook SCRUM159_Execute_UC15-UC19_Triem_20261215_Review.xlsx: Summary, Test cases và Execution history. Kết quả build-2 45/1, candidate 46/0.
- Git tag build-2 annotated: 3f3d9895fb0d89569dbe2001fbd335cf659cb869, peeled b27a2c9e017e6087472e7871f29b9993fa847c46.
- UC01: tests/katalon/evidence/uc01-supabase-20261208/README.md và suite-junit-summary.xml, run 20261208_220747, 3 Passed/0 Failed/0 Error.
- UC02: tests/katalon/evidence/2026-12-06-evening/README.md và UC02_Build1-suite/JUnit_Report.xml.redacted.txt, 3 Passed/0 Failed/0 Error, 55.348 s.
- Định nghĩa script gốc: SCRUM-142 (UC01), SCRUM-124 (UC02). SCRUM-146 thuộc UC26, không dùng làm nguồn script Katalon.
- Cập nhật kết quả chính thức: SCRUM-175 (UC15–UC19), SCRUM-176 (Katalon), SCRUM-178 (tổng hợp). Đây là các bước còn phải có evidence riêng.
