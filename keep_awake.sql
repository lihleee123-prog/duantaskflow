-- =============================================================================
-- Giữ server Render luôn thức để nhắc việc đúng giờ.
-- Chạy trong Supabase SQL Editor, SAU migration_reminders.sql. Chạy lại vẫn an toàn.
--
-- Gói miễn phí của Render cho server ngủ sau 15 phút không ai gọi. Server ngủ thì không
-- gửi được lời nhắc nào. Lệnh này cứ 10 phút gọi server 1 lần, từ 05:00 đến 22:50 giờ VN.
-- Nếu Render của bạn là gói trả phí thì không cần file này.
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- pg_cron tính theo giờ UTC: 22–23 và 0–15 UTC = 05:00–22:59 giờ Việt Nam
SELECT cron.schedule(
  'taskflow-keep-awake',
  '*/10 0-15,22-23 * * *',
  $$ SELECT net.http_get(
       url := 'https://taskflow-kaiv.onrender.com/api/health',
       timeout_milliseconds := 60000
     ) $$
);

-- Muốn tắt: SELECT cron.unschedule('taskflow-keep-awake');
