import { Router } from 'express';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { requireAuth, requireJwt } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildGoogleAuthUrl,
  exchangeCodeForTokens,
  isGoogleOAuthConfigured,
  verifySignedOAuthState,
} from '../services/googleCalendar.js';

const router = Router();

/**
 * GET /api/integrations/google/url
 * Trả về URL đăng nhập Google OAuth để Web App điều hướng người dùng.
 */
router.get('/url', requireAuth, requireJwt, (req, res, next) => {
  if (!isGoogleOAuthConfigured()) {
    return next(
      new AppError(
        'Server chưa cấu hình Google Calendar OAuth (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI).',
        503
      )
    );
  }

  const url = buildGoogleAuthUrl(req.user.id);
  return res.json({ url });
});

/**
 * GET /api/integrations/google/callback
 * Google redirect về endpoint này kèm code & state.
 */
router.get('/callback', async (req, res) => {
  const settingsBase = `${env.WEB_APP_URL.replace(/\/$/, '')}/settings`;

  const redirectError = (reason) => {
    res.redirect(`${settingsBase}?google=error&reason=${encodeURIComponent(reason)}`);
  };

  if (req.query.error) {
    return redirectError(String(req.query.error));
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state) {
    return redirectError('missing_code_or_state');
  }

  const userId = verifySignedOAuthState(state);
  if (!userId) {
    return redirectError('invalid_or_expired_state');
  }

  try {
    const tokens = await exchangeCodeForTokens(code);
    const supabase = getSupabaseAdmin();

    const { error } = await supabase
      .from('users')
      .update({ google_calendar_tokens: tokens })
      .eq('id', userId);

    if (error) {
      console.error('[GoogleOAuth] Lỗi lưu tokens:', error.message);
      return redirectError('db_save_failed');
    }

    return res.redirect(`${settingsBase}?google=connected`);
  } catch (err) {
    console.error('[GoogleOAuth] Callback thất bại:', err.message);
    return redirectError('token_exchange_failed');
  }
});

/**
 * POST /api/integrations/google/disconnect
 */
router.post('/disconnect', requireAuth, requireJwt, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('users')
      .update({ google_calendar_tokens: null })
      .eq('id', req.user.id);

    if (error) throw new AppError('Không thể ngắt kết nối Google Calendar.', 500);

    return res.json({ message: 'Đã ngắt kết nối Google Calendar.' });
  } catch (err) {
    return next(err);
  }
});

export default router;
