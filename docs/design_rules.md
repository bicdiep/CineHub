# CineHub UI Design Rules & Guidelines

> **UI Design and Frontend Implementation Rulebook**  
> Mandatory single source of truth for all developers building user interfaces across the Customer, Distributor, and Admin portals.

---

## 1. Scope and Sources of Rules

### 1.1 Scope of Application

This document serves as the **Single Source of Truth (SSOT)** for all frontend engineers developing user interfaces across CineHub's three core portals:

- **Customer Portal**: Browsing catalog, showtimes, seat selection, checkout/payment, and e-ticket management (`CH-40`, `features/catalog`, `features/booking`, `features/ai`).
- **Distributor Portal**: Film submission, screening requests, approval tracking, and revenue reporting (`CH-46`, `features/distributor`).
- **Admin Portal**: Auditorium & seat matrix configuration, ticket pricing, film/distributor approval, showtime scheduling, and analytics (`CH-46`, `features/admin`).

### 1.2 Sources of Rules and Cross-References

- **Sprint 3 Customer Prototypes (`CH-40`)**: Mobile-first layout foundations, primary sky blue `#079BEA`, border `#54BDF4`, canvas `#DDF6FF`, `14px` card radius, and hard drop shadows.
- **Sprint 3 Admin & Distributor Prototypes (`CH-46` / SCRUM-63)**: Desktop administration layouts, data grids, fixed sidebar navigation, and KPI metric cards.
- **Software Architecture Document (SAD v1.2) & Use-Case Specifications (`frontend/src/features/*/README.md`)**: Formalized specifications for use cases UC01 through UC27.

### 1.3 Desktop Adaptation Rules

Because Sprint 3 customer wireframes were created primarily for mobile viewports (360px–390px), desktop layouts **must not simply stretch mobile components horizontally**. Instead, apply the following responsive rules:

- **Maximum Content Container**: Wrapped inside a centered container with `max-width: 1160px; margin: 0 auto; padding: 0 16px;`.
- **Responsive Grid Columns**:
  - Movie Catalog: 1 column (mobile < 768px) $\rightarrow$ 2 columns (tablet 768px–1023px) $\rightarrow$ 3 balanced columns (desktop $\ge 1024$px).
  - Admin KPI Metrics: 4-column balanced grid on desktop.
- **Split Action Layout**:
  - **Seat Selection (UC07) & Checkout (UC08)**: Seat matrix or combo selection occupies the left 65% width; the Order Summary and CTA button remain sticky on the right 35% width (`position: sticky; top: 80px;`).
  - **Admin & Distributor Portals**: Fixed `240px` sidebar on the left, full data tables with horizontal scroll containers on the right.

---

## 2. Design Token Rules

### 2.1 Zero Hard-Coding Principle

> [!CAUTION]
> **Strict Rule**: All colors, border radii, shadows, typography, and spacing must reference CSS custom properties (`var(--...)`). Never hard-code hex color values (`#...`) or arbitrary pixel values in React components or CSS files.

### 2.2 Location of Design Token Files in Frontend

The canonical token system is declared at:

- Primary Path: [`frontend/src/shared/styles/design-tokens.css`](../frontend/src/shared/styles/design-tokens.css)
- Alias Path: [`frontend/src/styles/design-tokens.css`](../frontend/src/styles/design-tokens.css)
- Globally loaded into the application via [`frontend/src/styles.css`](../frontend/src/styles.css).

### 2.3 Consolidated Design Token Table

> [!NOTE]
> **CH-130 Unified System ("Electric Cobalt × Airy Glass"):** Combines CineHub's high-contrast Electric Cobalt (`#0027E8`) & Sky Blue (`#079BEA`) palette with TopGo-inspired airy glassmorphism (`backdrop-filter: blur(...)`, soft sky gradients, and `cubic-bezier(0.4, 0, 0.2, 1)` micro-interactions) while strictly preserving WCAG 2.1 AA contrast ($\ge 4.5:1$).

| Token Group           | CSS Variable Name           | Base Value                                                                | Context & Usage Description                                             |
| :-------------------- | :-------------------------- | :------------------------------------------------------------------------ | :---------------------------------------------------------------------- |
| **Primary Color**     | `--color-primary`           | `#00A9FF`                                                                 | Bright sky blue accent (active indicators, focus glow, highlights)      |
| **Cobalt Accent**     | `--color-primary-cobalt`    | `#0027E8`                                                                 | High-contrast Electric Cobalt (7.5:1 on white, active nav, primary CTA) |
| **Primary Button**    | `--color-primary-dark`      | `#0077B6`                                                                 | Primary sky button background (4.87:1 with white text, WCAG AA)         |
| **Cobalt Hover**      | `--color-cobalt-dark`       | `#001DB5`                                                                 | Hover / active state for cobalt buttons (8.5:1 with white text)         |
| **Hover Button**      | `--color-primary-hover`     | `#005F92`                                                                 | Hover / active state for sky buttons (6.5:1 with white text)            |
| **Soft Tint**         | `--color-primary-soft`      | `rgba(0, 169, 255, 0.10)`                                                 | Subtle background for genre chips, active nav pills, and format tags    |
| **Card Border**       | `--color-border`            | `#54BDF4`                                                                 | Characteristic cyan border for featured cards & active inputs           |
| **Subtle Border**     | `--color-border-subtle`     | `#DDE4F0`                                                                 | Admin/Distributor table dividers, glass card borders, and tab lines     |
| **Canvas Background** | `--color-bg-canvas`         | `#DDF6FF`                                                                 | Soft pastel blue background from customer wireframes                    |
| **Neutral Canvas**    | `--color-bg-canvas-neutral` | `linear-gradient(135deg, #FAFCFF 0%, #E5F3FA 100%)`                       | Airy sky-tinted gradient canvas for Admin & Distributor portals         |
| **Surface Card**      | `--color-bg-surface`        | `#FFFFFF`                                                                 | Solid surface for modals, sheets, and high-density tables               |
| **Glass Surface**     | `--color-glass-surface`     | `rgba(255, 255, 255, 0.78)`                                               | Frosted glass surface for sticky header, KPI cards, and sidebars        |
| **Glass Border**      | `--color-glass-border`      | `rgba(255, 255, 255, 0.65)`                                               | Crisp translucent border for glassmorphic surfaces                      |
| **Body Text**         | `--color-text-main`         | `#0A5A8C`                                                                 | Primary content text (7.36:1 contrast on `#FFFFFF`, WCAG AA)            |
| **Heading Text**      | `--color-text-deep`         | `#020B38`                                                                 | Deep navy heading text (18.96:1 contrast on `#FFFFFF`)                  |
| **Secondary Text**    | `--color-text-secondary`    | `#2F6F96`                                                                 | Subtitles and metadata (5.48:1 contrast on `#FFFFFF`)                   |
| **Muted Text**        | `--color-text-muted`        | `#475569`                                                                 | Running time, cinema address, table metadata (7.58:1 on `#FFFFFF`)      |
| **Card Radius**       | `--radius-card`             | `16px`                                                                    | Standard border radius for cards and portal panels                      |
| **Button Radius**     | `--radius-button`           | `9999px`                                                                  | Pill-shaped rounded buttons                                             |
| **Input Radius**      | `--radius-input`            | `10px`                                                                    | Rounded corners for text fields, selects, and inputs                    |
| **Chip Radius**       | `--radius-chip`             | `9999px`                                                                  | Fully rounded genre, status, and showtime filter tags                   |
| **Poster Radius**     | `--radius-poster`           | `8px`                                                                     | Rounded corners for movie poster thumbnails                             |
| **Seat Radius**       | `--radius-seat`             | `6px`                                                                     | Rounded corners for auditorium seat cells                               |
| **Hard Shadow**       | `--shadow-hard`             | `3px 3px 0px rgba(10, 90, 140, 0.22)`                                     | Signature retro hard drop shadow from customer wireframes               |
| **Glass Shadow**      | `--shadow-card`             | `0 4px 24px rgba(0, 169, 255, 0.08), inset 0 1px 0 rgba(255,255,255,0.6)` | TopGo-inspired airy glass shadow for header and portal cards            |
| **Hover Shadow**      | `--shadow-card-hover`       | `0 10px 28px rgba(0, 39, 232, 0.14)`                                      | Elevated cobalt-tinted shadow on interactive hover                      |
| **Base Transition**   | `--transition-base`         | `0.2s cubic-bezier(0.4, 0, 0.2, 1)`                                       | Smooth micro-interaction timing for buttons, chips, and cards           |
| **Chart Series**      | `--chart-series-1` … `-5`   | `#257DE0` `#F47230` `#00B894` `#F2A600` `#EE7FAC`                         | Revenue chart categories, in this order; always with a text legend      |

---

## 3. Typography (Plus Jakarta Sans, Nunito Sans & Vina Sans)

### 3.1 Font Standard and Fallback Stack

The application combines **Plus Jakarta Sans** (headings & editorial titles), **Nunito Sans** (body, tables, and dense UI), and **Vina Sans** (logo wordmark accent), all with full Vietnamese diacritic support:

```css
font-family: var(--font-family-base);
/* 'Nunito Sans', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif */

font-family: var(--font-family-heading);
/* 'Plus Jakarta Sans', 'Nunito Sans', system-ui, sans-serif */

font-family: var(--font-family-logo);
/* 'Vina Sans', 'Plus Jakarta Sans', cursive */
```

### 3.2 Typography Scale & Weight Hierarchy

| Interface Element            | CSS Variable                | Pixel Size | Font Weight       | Line Height                      |
| :--------------------------- | :-------------------------- | :--------- | :---------------- | :------------------------------- |
| **Page Title (H1)**          | `--font-size-title-page`    | `26px`     | `900` (Black)     | `1.2` (Home, Dashboard)          |
| **Movie Details Title (H1)** | `--font-size-title-details` | `22px`     | `900` (Black)     | `1.25` (Movie Details UC06)      |
| **Section Header (H2)**      | `--font-size-title-section` | `18px`     | `800` (Extrabold) | `1.3` ("Now Showing", "Summary") |
| **Card Title (H3)**          | `--font-size-title-card`    | `15px`     | `800` (Extrabold) | `1.3` (Movie title in card)      |
| **Body Text**                | `--font-size-body`          | `14px`     | `600` (SemiBold)  | `1.5` (Descriptions, labels)     |
| **Navigation Tab**           | `--font-size-nav-tab`       | `13px`     | `700` (Bold)      | `1.2` (Bottom bar, sub-tabs)     |
| **Caption / Metadata**       | `--font-size-caption`       | `12px`     | `600` (SemiBold)  | `1.4` (Runtime, date, seats)     |
| **Primary Button**           | `--font-size-btn`           | `16px`     | `800` (Extrabold) | `1.2` (Booking, payment CTA)     |
| **Compact Card Button**      | `--font-size-btn-compact`   | `12px`     | `800` (Extrabold) | `1.2` (Card action pairs)        |
| **Price Display**            | `--font-size-price-lg`      | `18px`     | `900` (Black)     | `1.15` (Total amount)            |

---

## 4. Shared Components Catalog & Directory Structure

All shared React components **must** reside in `frontend/src/shared/components/`.

> [!NOTE]
> Task CH-65 does not require implementing React component files; however, the table below establishes uniform component names, paths, and states for Sprint 4 UI developers (CH-68, CH-69, CH-71, CH-72).

| Component Name           | File Directory                                               | Core Purpose                                                                                                                                                     | Supported States & Variants                                                                                      |
| :----------------------- | :----------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **`Button`**             | `frontend/src/shared/components/Button/Button.tsx`           | Primary/secondary actions, payment CTA, modal triggers                                                                                                           | `default`, `hover`, `active`, `disabled`, `loading` (spinner); variants: `primary`, `outline`, `danger`, `ghost` |
| **`TextField`**          | `frontend/src/shared/components/Input/TextField.tsx`         | Inputs for email, password, search, voucher                                                                                                                      | `default`, `focus-visible`, `error` (with helper text), `disabled`, `readOnly`                                   |
| **`FilterChip`**         | `frontend/src/shared/components/Chip/FilterChip.tsx`         | Filter buttons for genres, showtimes, room types (`2D`, `IMAX`)                                                                                                  | `default`, `active` (selected), `disabled`, `hover`                                                              |
| **`Card` / `MovieCard`** | `frontend/src/shared/components/Card/MovieCard.tsx`          | Movie card with poster, title, metadata, price, and actions                                                                                                      | `default`, `hover` (`translateY(-3px)`), `zero-overflow` containment                                             |
| **`BottomTabBar`**       | `frontend/src/shared/components/Navigation/BottomTabBar.tsx` | Bottom navigation bar on mobile (Home, Search, Showtimes, Tickets)                                                                                               | `default`, `active` tab indicator, mobile safe-area padding                                                      |
| **`Seat`**               | `frontend/src/shared/components/Seat/Seat.tsx`               | Seat cell in auditorium matrix (Standard, VIP, Couple). Complies with F3.3 & F3.5 (Max 8 seats/booking; Couple counts as 1 seat in limit and yields 1 QR ticket) | `available`, `selected`, `sold`, `disabled` (maintenance), `role="checkbox"`                                     |
| **`Toast`**              | `frontend/src/shared/components/Toast/Toast.tsx`             | Auto-dismissing notification (4.5s) for success, error, warning                                                                                                  | `error`, `success`, `warning`, `info`, accessible live region (`role="alert"`)                                   |

---

## 5. Layout and Responsive Architecture (NFR1)

### 5.1 Mobile Viewports (360px–390px)

- **Mobile-First Baseline**: All customer flows must render without defect at `360px` (Android Compact) and `393px` (iPhone 15).
- **Zero Horizontal Overflow Rule**:
  - Root container: `max-width: 100%; box-sizing: border-box; overflow-x: hidden;`.
  - Flex children: Always specify `min-width: 0;` on title and button containers so text truncates or wraps gracefully instead of bursting container width.
- **Bottom Navigation Safe Zone**:
  - Fixed bottom bar height: `76px` (`z-index: var(--z-sticky-nav)`).
  - Main scroll container: Must specify `padding-bottom: 96px;` to prevent content obstruction.

### 5.2 Desktop Viewports ($\ge 1024$px)

- **Centered Container**: Bounded to a maximum width of `1160px` centered via `margin: 0 auto`.
- **Catalog Grid**:
  - Mobile (< 768px): 1 column (or horizontal snap carousel).
  - Tablet (768px–1023px): 2 columns (`grid-template-columns: repeat(2, 1fr)`).
  - Desktop ($\ge 1024$px): 3 columns (`grid-template-columns: repeat(3, 1fr); gap: 24px;`).
- **Split Action Layout**:
  - **Seat Selection & Checkout**: Seat matrix / combo list takes left 65%; Order Summary & CTA take right 35% (`position: sticky; top: 80px;`).
  - **Admin & Distributor Portals**: Fixed `240px` sidebar on the left, `62px` header on top, full data table container occupying remaining space with independent scrolling.

---

## 6. Missing UI States Matrix

Sprint 3 wireframes lacked explicit definitions for several interactive states. Developers must adhere to the following standards:

### 6.1 Hover & Focus-Visible States

- **Default Button State**: Primary action buttons use `--color-primary-dark` (`#0077B6`) with white text (`--color-text-inverse`) to guarantee WCAG AA compliance (contrast 4.87:1 $\ge$ 4.5:1).
- **Hover (Desktop only `@media (hover: hover)`)**: Primary buttons shift to `--color-primary-hover` (`#005F92`); cards elevate slightly with `transform: translateY(-2px); box-shadow: var(--shadow-card-hover);`.
- **Focus-Visible (W3C 2.4.7)**: All interactive elements navigable via keyboard must show a distinct outline:
  ```css
  :focus-visible {
    outline: 2.5px solid var(--color-primary-dark);
    outline-offset: 2px;
  }
  ```

### 6.2 Disabled & Loading States

- **Disabled**: Buttons and form fields have `opacity: 0.5; cursor: not-allowed; pointer-events: none;` and include `aria-disabled="true"`.
- **Loading**: During asynchronous operations, buttons show a spinner icon, set `aria-busy="true"`, and temporarily reject clicks.

### 6.3 Error & Success States (WCAG 1.4.1 Non-Color Reliance)

Color must never be the sole indicator of state:

- **Error State**: Background `#FFF1F2`, border `#F43F5E`, text `#9F1239` (7.3:1 contrast against `#FFF1F2`). Must be accompanied by an alert icon `(!)` or `(✕)` and descriptive text.
- **Success State**: Background `#F0FDF4`, border `#22C55E`, text `#14532D` (8.7:1 contrast against `#F0FDF4`). Must be accompanied by a checkmark icon `(✓)` and confirmation text.

---

## 7. Localization & Data Formatting Conventions (NFR10)

Per **NFR10**, the entire user interface must strictly conform to Vietnamese conventions:

1. **Language**: 100% Vietnamese with proper diacritics. Declared on root HTML as `<html lang="vi">`.
2. **Unified Action Terminology**:
   - Movie Card Buttons: Always **`Chi tiết`** (Details) and **`Đặt vé`** (Book). Do not use English words or truncated labels.
   - Form Submissions: **`Đăng nhập`**, **`Đăng ký`**, **`Xác nhận thanh toán`**, **`Gửi yêu cầu duyệt`**.
3. **Date & Time Formats**:
   - Dates: Must strictly use **`DD/MM/YYYY`** (e.g., `16/11/2026`). Never use `MM/DD/YYYY` or `YYYY-MM-DD`.
   - Showtime Hours: 24-hour standard **`HH:mm`** (e.g., `19:30`, `21:15`).
   - Combined String: `19:30 · Hôm nay, 16/11/2026 · Phòng IMAX 01`.
4. **Currency Formats**:
   - Currency symbol: **`đ`** or **`VNĐ`**.
   - Thousands separator: Must use a period (**.**), never a comma (**,**).
   - Correct examples: **`110.000 đ`**, **`140.000 đ`**, **`329.000 đ`**.

---

## 8. Out-of-Scope Prototype Features (PROHIBITED FROM CODING)

The following elements appear in Sprint 3 wireframes/mockups but are **explicitly excluded from system use cases and architecture (SAD)**. Developers must **NOT** implement them:

> [!WARNING]
>
> ### 1. Google / Apple Social Login — _OUT OF SCOPE_
>
> - **Wireframe display**: Shows "Sign in with Google" and "Sign in with Apple" buttons.
> - **Use-case specification (UC01 & UC02)**: The system supports native credentials only: **Email / Phone Number + Password**. Social OAuth is not in scope.
> - **Coding rule**: Render only Email, Password, and Login button. **Do not code Google/Apple buttons or import OAuth SDKs.**

> [!WARNING]
>
> ### 2. "+5 phút" Hold Extension Button — _PROHIBITED_
>
> - **Wireframe display**: Shows a "+5m" button next to the 10-minute hold countdown timer.
> - **Use-case specification (UC07 & SAD 4.3)**: Seat hold duration is strictly fixed at **10 minutes** and **CAN NEVER BE EXTENDED** to prevent auditorium seat blocking.
> - **Coding rule**: **Do not code the "+5m" extension button.** When the 10-minute timer expires (`00:00`), the client must automatically release held seats and display an expiration Toast.

> [!WARNING]
>
> ### 3. Real Credit Card Input Fields (PAN, CVV, Expiration) — _OUT OF SCOPE_
>
> - **Wireframe display**: Shows 16-digit card number inputs, CVV, and expiration date fields.
> - **Use-case specification (UC08 & Vision 5.3)**: Payment in CineHub is strictly **simulated (Simulated Payment)**; CineHub does not connect to real banking APIs or store PCI-DSS cardholder data.
> - **Coding rule**: Checkout screens render only payment method selectors (MoMo, ZaloPay / VNPAY QR, Simulated ATM Card) and a "Confirm Payment" button that triggers simulated approval and issues a QR ticket. **Do not create real card number input fields.**

> [!WARNING]
>
> ### 4. Individual Ticket Cancellation — _PROHIBITED_
>
> - **Use-case specification (UC10 & Vision F4.2)**: Customers may only **cancel the entire booking (all tickets)** at least 2 hours before showtime. Partial cancellation of individual seats within a multi-seat order is not supported.
> - **Coding rule**: The action in Ticket History is **"Hủy đơn vé"** (Cancel Booking), cancelling all seats in the booking simultaneously.

> [!WARNING]
>
> ### 5. Editing or Deleting Booked Showtimes — _PROHIBITED_
>
> - **Use-case specification (UC26 & Vision F6.7)**: Administrators may edit room/time or delete a showtime only when **the showtime has not started and has zero held or sold seats**.
> - **Coding rule**: If a showtime has held/sold seats > 0, the Edit and Delete action buttons must be disabled with a clear explanatory tooltip.

---

## 9. Reviewer & Developer Checklist

### Checklist for Khang (UI Reviewer — Login & Payment):

- [ ] **Login Screen**: Are Google and Apple social sign-in buttons completely omitted? (Native credentials only).
- [ ] **Seat Selection Screen**: Is the "+5 phút" extension button removed? (Strict fixed 10-minute hold timer).
- [ ] **Payment / Checkout Screen**: Are real card number / CVV input fields removed? (Simulated payment only).
- [ ] **Design Tokens**: Are all styles using CSS custom properties with zero hard-coded `#...` hex codes?

### Checklist for Downstream Task Developers (`CH-68`, `CH-69`, `CH-71`, `CH-72`):

- [ ] **Typography**: Is `font-family: var(--font-family-base)` (Nunito Sans) applied with correct font weight hierarchy?
- [ ] **W3C Touch Targets**: Do all buttons, tabs, and seat cells maintain a physical touch target $\ge 44 \times 44\text{px}$?
- [ ] **Zero Overflow**: In mobile viewports (360px–390px), do button pairs (`Chi tiết` & `Đặt vé`) remain fully visible without clipping or horizontal page scroll?
- [ ] **Localization**: Are dates formatted as `DD/MM/YYYY`, times as `HH:mm`, and currency as `XXX.XXX đ`?
- [ ] **Feedback & Notifications**: Are all failed, empty, and expired states accompanied by accessible Toast notifications?
- [ ] **Reduced Motion**: Does `frontend/src/styles.css` include `@media (prefers-reduced-motion: reduce)` to disable smooth scrolling and long transitions?
- [ ] **Aesthetic & Copy Restraint (`frontend-design`)**: Are hero sections and cards free of decorative `ALL-CAPS` eyebrows, gradient-clipped headline spans, decorative chip clusters, and duplicate CSS rules, with primary actions unified on `--color-primary-cobalt`?
- [ ] **Web Interface Guidelines (`web-design-guidelines`)**: Are `touch-action: manipulation`, `scroll-margin-top`, `text-wrap: balance` on headings, `tabular-nums` on timers/prices, and `…` (instead of `...`) applied without `transition: all` or `outline: none` anti-patterns?
