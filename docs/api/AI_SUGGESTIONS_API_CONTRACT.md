# CineHub — Hợp đồng API "Gợi ý dành cho bạn" (UC23)

> **Mã công việc:** `SCRUM-134` (CH-116) — Backend gợi ý phim cá nhân hóa bằng AI  
> **Đối tượng tích hợp:** **Nguyễn Thanh Hạ Uyên** (CH-121: giao diện "Suggested for You" trong UC04)  
> **Tác giả:** Ngô Thành Khang  
> **Căn cứ:** UCS v1.2 mục 2.23 (UC23), Vision v1.3 (NFR7), `docs/ai-assistant-integration.md` (CH-100)

Tài liệu này cố định **hình dạng request/response** để Uyên làm giao diện song song với backend. Mọi ví dụ JSON bên dưới có thể dùng làm dữ liệu giả (mock) cho đến khi backend được merge.

---

## 1. Tóm tắt

- **Endpoint:** `GET /api/v1/ai/suggestions`
- **Ai gọi được:** chỉ **Customer đã đăng nhập** (cookie phiên `cinehub_session`, gửi kèm `credentials: 'same-origin'` như các API khác). Không cần CSRF vì là `GET`.
- **Không có tham số.** Backend lấy khách hàng từ phiên đăng nhập; mọi `userId` gửi kèm trên URL đều bị bỏ qua.
- **Luôn trả `200` khi có dữ liệu để hiển thị.** AI lỗi, hết lượt, hết thời gian hay lỗi lưu trữ **không** làm endpoint lỗi: backend trả một **danh sách chung có nhãn rõ ràng** (`POPULAR` hoặc `EXPLORE`) kèm `message` tiếng Việt. Giao diện chỉ cần hiển thị đúng `title`, `message` và `items`.
- **Không bao giờ coi danh sách chung là "cá nhân hóa".** Chỉ khi `label === 'AI'` mới là gợi ý riêng cho khách.
- Phản hồi có `Cache-Control: no-store`; giao diện không cache lâu hơn một lần xem trang.

---

## 2. Request

```http
GET /api/v1/ai/suggestions
Cookie: cinehub_session=...
```

Trong code frontend (đã có `apiRequest` với tiền tố `/api/v1`):

```ts
export const getSuggestions = () =>
  apiRequest<{ data: SuggestionsView }>('/ai/suggestions').then((r) => r.data);
```

**Thời gian chờ:** lần đầu tạo danh sách mới có thể mất tới **khoảng 10 giây** (giới hạn thời gian của AI). Hãy hiện **loading indicator** (UCS UC23 bước 4) và **không đặt timeout phía client dưới 15 giây**. Không tự gọi lại khi lỗi mạng; để khách bấm "Thử lại".

---

## 3. Response `200 OK`

```ts
type SuggestionLabel = 'AI' | 'POPULAR' | 'EXPLORE';

type SuggestionFallbackReason =
  | 'INSUFFICIENT_DATA'
  | 'AI_UNAVAILABLE'
  | 'AI_TIMEOUT'
  | 'INVALID_OUTPUT'
  | 'DAILY_LIMIT_REACHED'
  | 'SYSTEM_LIMIT_REACHED'
  | 'INPUTS_CHANGED'
  | 'CATALOGUE_EMPTY'
  | 'INSUFFICIENT_CATALOGUE'
  | 'STORAGE_ERROR';

interface SuggestedMovie {
  id: string; // dùng cho liên kết /movies/:id
  title: string;
  durationMin: number;
  releaseDate: string; // YYYY-MM-DD (hiển thị DD/MM/YYYY)
  posterUrl: string | null; // null: dùng ảnh thay thế
  genres: string[];
  group: 'NOW_SHOWING' | 'COMING_SOON';
}

interface SuggestionItem {
  rank: number; // 1, 2, 3, ...
  movie: SuggestedMovie; // cùng hình dạng với thẻ phim của UC04
  reason: string | null; // lý do ngắn, không tiết lộ nội dung; null ở danh sách chung
}

interface SuggestionsView {
  label: SuggestionLabel;
  title: string; // tiêu đề mục, đã là tiếng Việt
  isFallback: boolean; // true khi KHÔNG phải danh sách cá nhân hóa
  fallbackReason: SuggestionFallbackReason | null;
  message: string | null; // thông báo tiếng Việt khi isFallback = true
  generatedAt: string | null; // ISO 8601 (UTC); chỉ có ở danh sách AI
  expiresAt: string | null; // ISO 8601 (UTC); null nếu chưa được lưu
  items: SuggestionItem[];
}

// Toàn bộ phản hồi: { data: SuggestionsView }
```

### 3.1 Ý nghĩa các trường để hiển thị

- **`label`**
  - `AI`: danh sách **cá nhân hóa**, 3 đến 5 phim, **mỗi phim có `reason`**. Tiêu đề: "Gợi ý dành cho bạn".
  - `POPULAR`: danh sách chung theo số vé đã bán (UC21), `reason` luôn `null`. Tiêu đề: "Phim phổ biến".
  - `EXPLORE`: danh sách chung theo thứ tự danh mục phim thường (Đang chiếu mới nhất trước, rồi Sắp chiếu), `reason` luôn `null`. Tiêu đề: "Khám phá phim".
- **`title`**: dùng trực tiếp làm tiêu đề mục. Đừng tự đặt "Dành riêng cho bạn" cho `POPULAR` hay `EXPLORE`.
- **`isFallback` / `message`**: khi `isFallback = true`, hiển thị `message` phía trên danh sách (dùng thành phần `notice` hiện có, có biểu tượng + chữ, không chỉ màu).
- **`items[].reason`**: hiển thị như **văn bản thuần** (React tự escape; không dùng `dangerouslySetInnerHTML`). Chỉ hiển thị khi khác `null`.
- **`items[].movie`**: tiêu đề, poster và liên kết lấy từ danh mục phim của CineHub, cùng hình dạng với `MovieSummary` của UC04, nên dùng lại thẻ phim hiện có; bấm vào mở `/movies/:id` (UC06).
- **`items` rỗng:** xảy ra khi không có phim nào để gợi ý (`CATALOGUE_EMPTY`) hoặc không đọc được dữ liệu (`STORAGE_ERROR`). Với `INSUFFICIENT_CATALOGUE` danh sách có 1 đến 2 phim. Hiển thị `message`, **giữ nguyên danh sách UC04** đang hiển thị, không xóa trang.
- **`generatedAt` / `expiresAt`:** chỉ để tham khảo (danh sách được dùng lại tối đa 6 giờ và không gia hạn khi khách xem lại hoặc đăng nhập lại). Không cần hiển thị. `expiresAt = null` ở danh sách AI nghĩa là danh sách chưa được lưu; **đừng nói với khách là "đã lưu"**.

### 3.2 `fallbackReason` và khi nào xảy ra

- `INSUFFICIENT_DATA` (A1): khách chưa chọn thể loại yêu thích và chưa có vé của suất đã chiếu xong. Nên gợi ý khách vào **Hồ sơ → thể loại yêu thích**. Backend không gọi AI.
- `AI_UNAVAILABLE` (A2): dịch vụ AI lỗi hoặc chưa cấu hình.
- `AI_TIMEOUT` (A2): AI không trả lời trong 10 giây. Kết quả đến muộn bị bỏ qua.
- `INVALID_OUTPUT` (A3): sau khi loại gợi ý không hợp lệ, còn ít hơn 3 phim.
- `DAILY_LIMIT_REACHED` (A7): khách đã dùng hết **5 lượt AI** trong ngày (dùng chung với tóm tắt UC22).
- `SYSTEM_LIMIT_REACHED` (A7): hệ thống đã dùng hết **1.000 lượt AI** trong ngày.
- `INPUTS_CHANGED` (A5): thể loại yêu thích, lịch sử hoặc danh mục phim vừa thay đổi trong lúc AI đang xử lý. Khách có thể tải lại để nhận danh sách mới.
- `CATALOGUE_EMPTY` (A4): chưa có phim nào được duyệt và xuất bản.
- `INSUFFICIENT_CATALOGUE`: có phim xuất bản nhưng **ít hơn 3**, không đủ để tạo một danh sách gợi ý. Backend không gọi AI và không trừ lượt; trả danh sách chung (1 đến 2 phim) kèm `message`.
- `STORAGE_ERROR` (A1/A6): không đọc được dữ liệu cần thiết.

Giao diện **không cần rẽ nhánh theo `fallbackReason`**; mã này chỉ dùng cho gợi ý bổ sung (ví dụ nút "Chọn thể loại yêu thích" khi `INSUFFICIENT_DATA`) và cho kiểm thử.

### 3.3 Khi nào backend gọi AI và trừ lượt

- Danh sách đã lưu còn hạn (6 giờ) và **khớp thông tin hiện tại** được dùng lại: **không gọi AI, không trừ lượt**, kể cả khi hết lượt hoặc AI đang lỗi.
- Gọi AI (và trừ 1 lượt) chỉ khi chưa có danh sách hợp lệ. Danh sách hết hạn hoặc không còn khớp khi khách đổi thể loại yêu thích, có vé mới của suất đã chiếu xong, hoặc danh mục phim thay đổi.
- Hai request đồng thời của cùng một khách dùng chung một lần gọi AI.

Vì vậy giao diện chỉ cần gọi **một lần khi khách mở "Suggested for You"**, không gọi lại mỗi lần focus tab hay mỗi lần cuộn.

---

## 4. Lỗi HTTP

Định dạng: `{ "error": { "code": "...", "message": "..." } }`.

- `401 SESSION_INVALID`: phiên hết hạn hoặc chưa đăng nhập (UC23 A5) → chuyển tới đăng nhập (UC02), ví dụ `/login?next=%2F`, rồi quay lại.
- `403 FORBIDDEN`: tài khoản Distributor hoặc Administrator. Không hiển thị mục này cho các vai trò đó.
- `400 VALIDATION_ERROR`: mã khách không hợp lệ (không xảy ra với phiên hợp lệ).
- Lỗi mạng hoặc `5xx`: hiển thị thông báo lỗi nhỏ và nút "Thử lại" **bên trong mục gợi ý**, giữ nguyên danh sách UC04 (UCS A4: duy trì khả năng duyệt phim và đặt vé).

---

## 5. Ví dụ phản hồi (dùng làm mock)

### 5.1 Danh sách cá nhân hóa (`label = AI`)

```json
{
  "data": {
    "label": "AI",
    "title": "Gợi ý dành cho bạn",
    "isFallback": false,
    "fallbackReason": null,
    "message": null,
    "generatedAt": "2026-12-05T08:00:00.000Z",
    "expiresAt": "2026-12-05T14:00:00.000Z",
    "items": [
      {
        "rank": 1,
        "movie": {
          "id": "12",
          "title": "Đêm Không Ngủ",
          "durationMin": 118,
          "releaseDate": "2026-11-20",
          "posterUrl": "/uploads/posters/12.png",
          "genres": ["Hành Động", "Kịch Tính"],
          "group": "NOW_SHOWING"
        },
        "reason": "Nhịp phim nhanh, hợp với người thích thể loại hành động."
      },
      {
        "rank": 2,
        "movie": {
          "id": "7",
          "title": "Hành Trình Sao Xa",
          "durationMin": 132,
          "releaseDate": "2026-10-30",
          "posterUrl": null,
          "genres": ["Khoa Học Viễn Tưởng"],
          "group": "NOW_SHOWING"
        },
        "reason": "Cùng thể loại khoa học viễn tưởng mà bạn từng quan tâm."
      },
      {
        "rank": 3,
        "movie": {
          "id": "21",
          "title": "Mùa Hè Cuối Cùng",
          "durationMin": 104,
          "releaseDate": "2027-01-15",
          "posterUrl": "https://cdn.example.com/posters/21.jpg",
          "genres": ["Chính Kịch"],
          "group": "COMING_SOON"
        },
        "reason": "Một phim sắp chiếu giàu cảm xúc, đáng để theo dõi."
      }
    ]
  }
}
```

### 5.2 Danh sách chung "Phim phổ biến" (khách chưa đủ dữ liệu)

```json
{
  "data": {
    "label": "POPULAR",
    "title": "Phim phổ biến",
    "isFallback": true,
    "fallbackReason": "INSUFFICIENT_DATA",
    "message": "Chưa đủ thông tin để cá nhân hóa gợi ý. Hãy chọn thể loại yêu thích trong hồ sơ hoặc đặt vé để nhận gợi ý riêng.",
    "generatedAt": null,
    "expiresAt": null,
    "items": [
      {
        "rank": 1,
        "movie": {
          "id": "12",
          "title": "Đêm Không Ngủ",
          "durationMin": 118,
          "releaseDate": "2026-11-20",
          "posterUrl": "/uploads/posters/12.png",
          "genres": ["Hành Động", "Kịch Tính"],
          "group": "NOW_SHOWING"
        },
        "reason": null
      }
    ]
  }
}
```

### 5.3 Danh sách chung "Khám phá phim" (AI không khả dụng, chưa có thống kê vé)

```json
{
  "data": {
    "label": "EXPLORE",
    "title": "Khám phá phim",
    "isFallback": true,
    "fallbackReason": "AI_UNAVAILABLE",
    "message": "Dịch vụ gợi ý AI tạm thời không khả dụng. Đang hiển thị danh sách chung.",
    "generatedAt": null,
    "expiresAt": null,
    "items": [
      {
        "rank": 1,
        "movie": {
          "id": "7",
          "title": "Hành Trình Sao Xa",
          "durationMin": 132,
          "releaseDate": "2026-10-30",
          "posterUrl": null,
          "genres": ["Khoa Học Viễn Tưởng"],
          "group": "NOW_SHOWING"
        },
        "reason": null
      }
    ]
  }
}
```

### 5.4 Không có phim để gợi ý (UC23 A4)

```json
{
  "data": {
    "label": "EXPLORE",
    "title": "Khám phá phim",
    "isFallback": true,
    "fallbackReason": "CATALOGUE_EMPTY",
    "message": "Hiện chưa có phim để gợi ý. Vui lòng quay lại sau.",
    "generatedAt": null,
    "expiresAt": null,
    "items": []
  }
}
```

---

## 6. Quy tắc backend giao diện nên biết

- Danh sách AI có **3 đến 5 phim khác nhau**, mỗi phim **một lý do ngắn** (một câu, tối đa 200 ký tự), không tiết lộ nội dung, văn bản thuần.
- Danh sách chung có tối đa **5 phim**.
- Chỉ phim **đã duyệt và xuất bản** (Đang chiếu hoặc Sắp chiếu) xuất hiện; phim nháp, đang chờ duyệt hoặc bị từ chối thì không.
- Dữ liệu gửi cho AI chỉ gồm **thể loại yêu thích, thể loại từng đặt vé (suất đã chiếu xong, chưa hủy) và thông tin phim**; không có mã khách hàng, tên, email, đơn đặt vé, mã vé hay thanh toán.
- Danh sách của mỗi khách được lưu riêng, không lộ cho khách khác.

---

## 7. Mục cho `api-specification.md`

> Dán nguyên khối này vào tài liệu `api-specification.md` của nhóm (tài liệu này nằm ngoài repository).

**`GET /api/v1/ai/suggestions`** — UC23 View AI Personalized Suggestions ("Suggested for You")

- **Quyền:** Customer đã đăng nhập (cookie phiên). Distributor và Administrator nhận `403`.
- **Tham số:** không có. Khách hàng được xác định từ phiên.
- **Phản hồi `200`:** `{ "data": SuggestionsView }`; `label` là `AI`, `POPULAR` hoặc `EXPLORE`. `label = AI` có 3 đến 5 phim kèm `reason`; hai nhãn còn lại là danh sách chung tối đa 5 phim, `reason = null`, kèm `message` giải thích.
- **Lỗi:** `401 SESSION_INVALID`, `403 FORBIDDEN`, `400 VALIDATION_ERROR`. Mọi sự cố của AI hoặc lưu trữ đều trả `200` với danh sách chung (có `fallbackReason`), không trả `5xx`.
- **Giới hạn (NFR7):** 5 lượt AI mỗi khách mỗi ngày và 1.000 lượt mỗi ngày cho cả hệ thống, dùng chung với UC22; danh sách đã lưu (hiệu lực 6 giờ) không trừ lượt; thời gian chờ AI 10 giây; không tự thử lại.
- **Chi tiết đầy đủ:** `docs/api/AI_SUGGESTIONS_API_CONTRACT.md`.
