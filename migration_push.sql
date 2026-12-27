-- =============================================================================
-- Migration: Thêm Web Push Notification
-- Chạy trong Supabase SQL Editor
-- =============================================================================

-- 1. Bảng push_subscriptions (lưu browser subscription của mỗi thiết bị)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  endpoint    text NOT NULL UNIQUE,
  p256dh      text NOT NULL,
  auth        text NOT NULL,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user_id ON public.push_subscriptions (user_id);

-- Trigger updated_at
DROP TRIGGER IF EXISTS trg_push_subs_updated_at ON public.push_subscriptions;
CREATE TRIGGER trg_push_subs_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- RLS
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "push_subs_select_own" ON public.push_subscriptions;
CREATE POLICY "push_subs_select_own"
  ON public.push_subscriptions FOR SELECT
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subs_insert_own" ON public.push_subscriptions;
CREATE POLICY "push_subs_insert_own"
  ON public.push_subscriptions FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "push_subs_delete_own" ON public.push_subscriptions;
CREATE POLICY "push_subs_delete_own"
  ON public.push_subscriptions FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO service_role;
GRANT SELECT, INSERT, DELETE ON public.push_subscriptions TO authenticated;

-- 2. Thêm cột push_notified_at vào tasks (đánh dấu đã gửi push nhắc hôm nay)
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS push_notified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_tasks_push_remind
  ON public.tasks (due_at ASC)
  WHERE status IN ('pending', 'in_progress') AND push_notified_at IS NULL;
