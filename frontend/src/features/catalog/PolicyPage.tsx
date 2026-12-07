import { BackLink } from './MovieDetailsPage.js';

export type PolicyKind = 'terms' | 'privacy' | 'policy';

interface PolicySection {
  heading: string;
  items: string[];
}

interface PolicyContent {
  title: string;
  updatedAt: string;
  intro: string;
  sections: PolicySection[];
}

const POLICIES: Record<PolicyKind, PolicyContent> = {
  terms: {
    title: 'Điều khoản sử dụng',
    updatedAt: 'Cập nhật lần cuối: 07/12/2026',
    intro:
      'Khi truy cập và đặt vé trên CineHub, bạn đồng ý tuân thủ các quy định sử dụng dịch vụ dưới đây.',
    sections: [
      {
        heading: '1. Tài khoản và thông tin đặt vé',
        items: [
          'Khách hàng chịu trách nhiệm bảo mật thông tin đăng nhập và cung cấp chính xác họ tên, email, số điện thoại khi đặt vé.',
          'Mỗi tài khoản chỉ được sử dụng cho mục đích cá nhân, không sử dụng công cụ tự động để giữ chỗ hàng loạt gây ảnh hưởng đến người dùng khác.',
        ],
      },
      {
        heading: '2. Giữ ghế và thanh toán',
        items: [
          'Thời gian giữ ghế tối đa là 10 phút kể từ lúc xác nhận chọn ghế. Sau 10 phút nếu chưa hoàn tất thanh toán, ghế sẽ tự động được giải phóng.',
          'Đơn vé chỉ được xác nhận thành công sau khi hệ thống ghi nhận thanh toán hợp lệ và phát hành mã QR vé điện tử.',
        ],
      },
      {
        heading: '3. Quy định tại rạp',
        items: [
          'Vui lòng xuất trình mã QR vé điện tử tại quầy hoặc cửa soát vé trước giờ chiếu ít nhất 15 phút.',
          'Khách hàng tuân thủ độ tuổi phân loại phim theo quy định hiện hành.',
        ],
      },
    ],
  },
  privacy: {
    title: 'Chính sách bảo mật',
    updatedAt: 'Cập nhật lần cuối: 07/12/2026',
    intro:
      'CineHub cam kết bảo vệ dữ liệu cá nhân của khách hàng và chỉ sử dụng thông tin cho mục đích cung cấp dịch vụ đặt vé.',
    sections: [
      {
        heading: '1. Dữ liệu thu thập',
        items: [
          'Thông tin tài khoản: họ tên, email, số điện thoại và lịch sử giao dịch đặt vé.',
          'Thông tin kỹ thuật cơ bản phục vụ duy trì phiên đăng nhập và bảo vệ an toàn hệ thống.',
        ],
      },
      {
        heading: '2. Mục đích sử dụng',
        items: [
          'Phát hành vé điện tử QR, gửi thông báo trạng thái đơn vé và hỗ trợ tra cứu lịch sử đặt vé.',
          'Không chia sẻ, mua bán thông tin cá nhân của khách hàng cho bên thứ ba ngoài phạm vi vận hành rạp chiếu.',
        ],
      },
      {
        heading: '3. Quyền của khách hàng',
        items: [
          'Bạn có thể xem và cập nhật thông tin cá nhân, đổi mật khẩu trực tiếp tại trang Hồ sơ cá nhân.',
        ],
      },
    ],
  },
  policy: {
    title: 'Quy chế đặt và hủy vé',
    updatedAt: 'Cập nhật lần cuối: 07/12/2026',
    intro: 'Quy định áp dụng cho toàn bộ đơn vé điện tử phát hành trên hệ thống CineHub.',
    sections: [
      {
        heading: '1. Điều kiện hủy đơn vé',
        items: [
          'Khách hàng chỉ được phép hủy toàn bộ đơn vé trước giờ chiếu tối thiểu 2 tiếng.',
          'Không hỗ trợ hủy tách lẻ từng ghế trong cùng một đơn vé hoặc hủy sau khi đã quá mốc 2 tiếng trước giờ chiếu.',
        ],
      },
      {
        heading: '2. Vé điện tử và mã QR',
        items: [
          'Mỗi đơn vé hợp lệ đi kèm mã QR duy nhất; mã QR sẽ chuyển trạng thái không còn hiệu lực nếu đơn vé bị hủy hoặc đã quá giờ chiếu.',
        ],
      },
    ],
  },
};

export function PolicyPage({ kind }: { kind: PolicyKind }) {
  const content = POLICIES[kind];

  return (
    <div className="policy-page">
      <BackLink to="/" label="Trang chủ" />
      <article className="policy-card">
        <header className="policy-header">
          <h1 className="page-title">{content.title}</h1>
          <p className="policy-updated">{content.updatedAt}</p>
          <p className="policy-intro">{content.intro}</p>
        </header>

        <div className="policy-sections">
          {content.sections.map((section) => (
            <section key={section.heading} className="policy-section">
              <h2>{section.heading}</h2>
              <ul>
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
