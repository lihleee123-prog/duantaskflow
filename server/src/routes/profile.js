import { Router } from 'express';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { requireAuth, requireJwt } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { sendDailyDigestEmail } from '../services/mailer.js';
import { mergePushPrefs } from '../services/reminders.js';
import { generateApiToken } from '../utils/hash.js';
import { getHcmDayBounds, HCM_TIMEZONE } from '../utils/timezone.js';
import { updateProfileSchema } from '../validators/taskSchemas.js';

const router = Router();

router.use(requireAuth);

function serializeProfile(user) {
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    api_token: user.api_token,
    digest_email: user.digest_email || user.email,
    digest_enabled: Boolean(user.digest_enabled),
    push_prefs: mergePushPrefs(user.push_prefs),
    // false = database chưa chạy migration_reminders.sql
    push_prefs_ready: user.push_prefs !== undefined,
    google_connected: Boolean(user.google_calendar_tokens?.access_token),
    timezone: HCM_TIMEZONE,
    integrations: {
      googleOAuthConfigured: env.isGoogleConfigured,
      emailProvider: env.activeEmailProvider,
    },
  };
}

/**
 * GET /api/profile
 * Dùng cho cả Web App (JWT) và Extension kiểm tra kết nối (api_token).
 */
router.get('/', (req, res) => {
  res.json({ profile: serializeProfile(req.user) });
});

/**
 * PATCH /api/profile
 */
router.patch('/', requireJwt, async (req, res, next) => {
  try {
    const updates = updateProfileSchema.parse(req.body);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('users')
      .update(updates)
      .eq('id', req.user.id)
      .select('*')
      .single();

    if (error) throw new AppError('Không thể cập nhật cài đặt tài khoản.', 500);

    return res.json({
      message: 'Đã lưu cài đặt.',
      profile: serializeProfile(data),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/profile/regenerate-token
 */
router.post('/regenerate-token', requireJwt, async (req, res, next) => {
  try {
    const newToken = generateApiToken();
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from('users')
      .update({ api_token: newToken })
      .eq('id', req.user.id)
      .select('*')
      .single();

    if (error) throw new AppError('Không thể tạo lại API Token.', 500);

    return res.json({
      message: 'Đã tạo lại API Token mới. Hãy cập nhật lại trong Chrome Extension.',
      profile: serializeProfile(data),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/profile/test-digest
 * Gửi ngay 1 email tổng hợp lịch trình hôm nay để người dùng kiểm tra cấu hình SMTP/Resend.
 */
router.post('/test-digest', requireJwt, async (req, res, next) => {
  try {
    if (!env.activeEmailProvider) {
      throw new AppError(
        'Server chưa cấu hình SMTP hoặc Resend API Key. Hãy kiểm tra file server/.env.',
        503
      );
    }

    const supabase = getSupabaseAdmin();
    const { startIso, endIso, dateLabel } = getHcmDayBounds();

    const { data: tasks, error } = await supabase
      .from('tasks')
      .select('id, title, description, source_url, due_at, priority, status')
      .eq('user_id', req.user.id)
      .in('status', ['pending', 'in_progress'])
      .gte('due_at', startIso)
      .lte('due_at', endIso)
      .order('due_at', { ascending: true });

    if (error) throw new AppError('Không thể lấy danh sách công việc hôm nay.', 500);

    const result = await sendDailyDigestEmail({
      user: req.user,
      tasks: tasks || [],
      dateLabel,
      isTest: true,
    });

    if (!result.sent) {
      throw new AppError(`Không thể gửi email (${result.reason}).`, 502);
    }

    return res.json({
      message: `Đã gửi email thử nghiệm tới ${req.user.digest_email || req.user.email}.`,
      provider: result.provider,
      taskCount: (tasks || []).length,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
