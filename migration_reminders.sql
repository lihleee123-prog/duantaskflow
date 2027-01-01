-- =============================================================================
-- Migration: Nhắc việc theo khung giờ + cuộc họp + người được giao
-- Chạy trong Supabase SQL Editor TRƯỚC khi deploy code mới. Chạy lại nhiều lần vẫn an toàn.
-- Không xóa và không sửa dữ liệu đang có.
-- =============================================================================

-- 1. Cài đặt giờ nhắc của từng người (trống = dùng giờ mặc định 07:00 / 13:00 / 17:00)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS push_prefs jsonb;

-- 2. Loại mục (trống = tự nhận biết) và người được giao
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS kind text CHECK (kind IN ('task', 'event')),
  ADD COLUMN IF NOT EXISTS assignee text NOT NULL DEFAULT '';

-- 3. Nhật ký gửi: mỗi người, mỗi khung giờ, mỗi ngày chỉ 1 lần
CREATE TABLE IF NOT EXISTS public.push_log (
  user_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  slot     text NOT NULL,
  day      date NOT NULL,
  sent_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, slot, day)
);

-- Chỉ server được đọc/ghi bảng này
ALTER TABLE public.push_log ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_log TO service_role;

-- Báo cho API của Supabase biết có cột mới
NOTIFY pgrst, 'reload schema';
