# TaskFlow — Hệ thống quản lý lịch trình công việc cá nhân

Hệ thống gồm 3 phần trong monorepo, đồng bộ múi giờ chuẩn **`Asia/Ho_Chi_Minh` (UTC+7)**:

- `/schema.sql`: Schema PostgreSQL cho Supabase (RLS, trigger `updated_at`, auto-tạo `public.users` + `api_token` khi user đăng ký, khóa chống trùng lặp `(user_id, external_id)`).
- `/server`: Backend Express + Supabase + `zod` + `node-cron` (07:30 sáng) + `nodemailer`/Resend + Google Calendar OAuth fallback an toàn + xuất file `.ics` chuẩn RFC 5545.
- `/extension`: Chrome Extension Manifest V3 (không crawl ngầm, service worker gửi API tránh CORS trang nguồn, `SELECTORS` cấu hình tách riêng, nút floating quick-capture, toast thông báo trạng thái).
- `/web`: React + Vite + Tailwind CSS (Lịch tuần / Danh sách sắp tới, phân màu ưu tiên, đánh dấu hoàn thành, sửa deadline UTC+7, nút tải `.ics`, link Google Calendar, trang Cài đặt copy `API Token` / kết nối OAuth / email báo cáo sáng, hỗ trợ Dark/Light mode).

---

## 1. Cấu trúc thư mục

```text
.
├── schema.sql
├── README.md
├── server/
│   ├── .env.example
│   ├── package.json
│   ├── src/
│   │   ├── app.js
│   │   ├── index.js
│   │   ├── config/ (env.js, supabase.js)
│   │   ├── middleware/ (auth.js, errorHandler.js)
│   │   ├── routes/ (health.js, tasks.js, profile.js, googleAuth.js)
│   │   ├── services/ (googleCalendar.js, mailer.js)
│   │   ├── jobs/ (dailyDigest.js)
│   │   ├── validators/ (taskSchemas.js)
│   │   └── utils/ (timezone.js, hash.js, ics.js)
│   └── tests/core.test.js
├── extension/
│   ├── manifest.json
│   ├── background.js
│   ├── content.js
│   ├── content.css
│   ├── popup.html
│   ├── popup.css
│   ├── popup.js
│   ├── demo-page.html
│   └── icons/
└── web/
    ├── .env.example
    ├── package.json
    ├── vite.config.js
    └── src/
        ├── App.jsx
        ├── lib/ (api.js, supabase.js)
        ├── utils/timezone.js
        └── components/ (AuthScreen, ScheduleView, TaskCard, TaskModal, SettingsView)
```

---

## 2. Cài đặt nhanh

### Bước 1: Tạo Database trên Supabase
1. Tạo project mới trên Supabase.
2. Mở **SQL Editor**, dán toàn bộ nội dung file [`schema.sql`](./schema.sql) và nhấn **Run**.
3. Vào **Project Settings → API** lấy:
   - `Project URL`
   - `anon public key`
   - `service_role secret key`

### Bước 2: Khởi chạy cả Backend & Web App bằng 1 lệnh duy nhất
Từ thư mục gốc dự án (sau khi đã điền `server/.env` và `web/.env`):
```bash
npm run install:all   # chỉ cần chạy 1 lần đầu
npm run dev           # chạy đồng thời Backend (:4000) và Web App (:5173)
```
Kiểm tra:
- Backend: `http://localhost:4000/api/health` → `"status": "ok"`
- Web App: `http://localhost:5173`

> **Tùy chọn Email Digest 07:30:** Điền `SMTP_USER` + `SMTP_PASS` (Gmail App Password) **hoặc** `RESEND_API_KEY` trong `server/.env`. Nếu để trống, server vẫn chạy bình thường.  
> **Tùy chọn Google Calendar OAuth:** Tạo OAuth Client (Web app) trên Google Cloud Console với Redirect URI `http://localhost:4000/api/integrations/google/callback`, điền `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` và `OAUTH_STATE_SECRET`. Nếu để trống, server fallback an toàn và tính năng `.ics` + link *Add to Google Calendar* vẫn dùng đầy đủ.

### Bước 3: Cài Chrome Extension (`/extension`)
1. Mở Chrome truy cập `chrome://extensions/`.
2. Bật **Developer mode** (góc trên bên phải).
3. Nhấn **Load unpacked** → chọn thư mục `extension/`.
4. Khi triển khai thật, thay `https://your-source-domain.example.com/*` trong `extension/manifest.json` bằng domain trang nguồn của bạn (và thêm URL backend production nếu deploy).
5. Khi trang nguồn đổi HTML/class, chỉ cần chỉnh object `SELECTORS` ở đầu file `extension/content.js`.

---

## 3. Kiểm thử End-to-End (E2E)

1. **Tạo tài khoản & lấy Token:**
   - Truy cập `http://localhost:5173`, đăng ký và đăng nhập tài khoản.
   - Vào tab **Cài đặt**, copy **Backend URL** (`http://localhost:4000`) và **API Token cá nhân** (`tf_...`).
2. **Cấu hình Extension:**
   - Bấm biểu tượng **TaskFlow Collector** trên thanh công cụ Chrome.
   - Dán `Backend URL` và `API Token` → **Lưu cấu hình** → nhấn **Kiểm tra kết nối** (xác nhận hiển thị tên/email tài khoản).
3. **Thử lưu công việc & chống trùng lặp:**
   - Mở file `extension/demo-page.html` bằng Chrome (nhớ bật **Allow access to file URLs** trong `chrome://extensions` nếu mở qua `file://`).
   - Mở popup extension → nhấn **Bật nút "Lưu vào lịch trình" trên tab này**.
   - Nhấn **+ Lưu vào lịch trình** ở 1 dòng công việc:
     - Lần 1: Toast xanh **Đã thêm mới vào lịch trình** (`201 Created`).
     - Lần 2: Toast vàng **Đã tồn tại (không trùng)** (`200 OK`, `duplicate: true`).
4. **Kiểm tra trên Web App & Xuất Lịch:**
   - Quay lại `http://localhost:5173`, nhấn tải lại: thấy công việc xuất hiện đúng giờ **UTC+7**, đúng màu ưu tiên.
   - Chuyển giữa chế độ **Danh sách sắp tới** và **Lịch tuần**.
   - Thử đánh dấu hoàn thành, sửa deadline, bấm **Thêm vào Lịch điện thoại (.ics)** (mở file `.ics` sẽ thấy nhắc trước 1 ngày & 30 phút) và **Add to Google Calendar**.
5. **Kiểm tra Email Digest (nếu đã cấu hình SMTP/Resend):**
   - Trong trang **Cài đặt**, bấm **Gửi email thử nghiệm** để nhận ngay email HTML tổng hợp các task đến hạn trong ngày hôm nay.

---

## 4. Chạy Unit Tests & Build kiểm tra
```bash
# Test backend (timezone UTC+7, hash SHA-256, zod schema, .ics RFC 5545, OAuth state, HTML escape)
cd server && npm test

# Build production cho Web App
cd web && npm run build
```
