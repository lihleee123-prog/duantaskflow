-- =============================================================================
-- TaskFlow Personal Schedule Manager - Supabase (PostgreSQL) Schema
-- Timezone chuẩn: Asia/Ho_Chi_Minh (UTC+7)
-- =============================================================================

-- 1. Thiết lập timezone mặc định cho database (bỏ qua nếu không đủ quyền superuser)
DO $$
BEGIN
  EXECUTE 'ALTER DATABASE ' || quote_ident(current_database()) || ' SET timezone TO ''Asia/Ho_Chi_Minh''';
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Không đủ quyền ALTER DATABASE timezone; ứng dụng vẫn ép timezone Asia/Ho_Chi_Minh ở tầng API/DB query.';
END
$$;

-- Đảm bảo extension cần thiết tồn tại
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Bảng users
-- Liên kết trực tiếp với auth.users của Supabase Auth để dùng JWT chuẩn cho Web App,
-- đồng thời lưu api_token riêng cho Chrome Extension xác thực nhanh.
CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  google_calendar_tokens jsonb,
  api_token text NOT NULL UNIQUE DEFAULT (
    'tf_' || replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 16)
  ),
  digest_email text,
  digest_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_users_api_token ON public.users (api_token);
CREATE INDEX IF NOT EXISTS idx_users_digest_enabled ON public.users (digest_enabled) WHERE digest_enabled = true;

-- 3. Bảng tasks
-- external_id là duy nhất theo từng user_id để chống trùng lặp tuyệt đối khi sync từ Extension.
CREATE TABLE IF NOT EXISTS public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  external_id text NOT NULL CHECK (char_length(trim(external_id)) > 0),
  title text NOT NULL CHECK (char_length(trim(title)) > 0),
  description text NOT NULL DEFAULT '',
  source_url text,
  due_at timestamptz NOT NULL,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done')),
  google_event_id text,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_tasks_user_external_id UNIQUE (user_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_due_at ON public.tasks (user_id, due_at ASC);
CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON public.tasks (user_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_user_priority ON public.tasks (user_id, priority);
CREATE INDEX IF NOT EXISTS idx_tasks_digest_lookup
  ON public.tasks (user_id, due_at ASC)
  WHERE status IN ('pending', 'in_progress');

-- 4. Hàm tự động cập nhật updated_at
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_updated_at ON public.users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_tasks_updated_at ON public.tasks;
CREATE TRIGGER trg_tasks_updated_at
  BEFORE UPDATE ON public.tasks
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 5. Tự động tạo dòng public.users khi có user mới đăng ký qua Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.users (id, email, full_name, digest_email)
  VALUES (
    NEW.id,
    COALESCE(NEW.email, ''),
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)),
    COALESCE(NEW.email, '')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- 6. Backfill cho các user đã tồn tại trong auth.users trước khi chạy schema (nếu có)
INSERT INTO public.users (id, email, full_name, digest_email)
SELECT
  au.id,
  COALESCE(au.email, ''),
  COALESCE(au.raw_user_meta_data ->> 'full_name', split_part(COALESCE(au.email, ''), '@', 1)),
  COALESCE(au.email, '')
FROM auth.users au
ON CONFLICT (id) DO NOTHING;

-- 7. Row Level Security (RLS)
-- Backend sử dụng SUPABASE_SERVICE_ROLE_KEY (bypass RLS sau khi xác thực token trong middleware).
-- Các policy dưới đây bảo vệ dữ liệu nếu client truy cập trực tiếp bằng anon key + JWT.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_select_own" ON public.users;
CREATE POLICY "users_select_own"
  ON public.users FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "users_update_own" ON public.users;
CREATE POLICY "users_update_own"
  ON public.users FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "tasks_select_own" ON public.tasks;
CREATE POLICY "tasks_select_own"
  ON public.tasks FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "tasks_insert_own" ON public.tasks;
CREATE POLICY "tasks_insert_own"
  ON public.tasks FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tasks_update_own" ON public.tasks;
CREATE POLICY "tasks_update_own"
  ON public.tasks FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "tasks_delete_own" ON public.tasks;
CREATE POLICY "tasks_delete_own"
  ON public.tasks FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- 8. Cấp quyền truy cập bảng cho role của Supabase (quan trọng với project Supabase mới)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.users TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO service_role;
GRANT SELECT, UPDATE ON public.users TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;

-- 9. Helper SQL kiểm tra trùng lặp / xem lịch hôm nay theo giờ Việt Nam (tham khảo)
-- SELECT id, title, due_at AT TIME ZONE 'Asia/Ho_Chi_Minh' AS due_hcm, priority, status
-- FROM public.tasks
-- WHERE (due_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
-- ORDER BY due_at ASC;
