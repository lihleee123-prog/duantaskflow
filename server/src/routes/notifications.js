/**
 * POST   /api/notifications/subscribe    — lưu push subscription của user
 * DELETE /api/notifications/subscribe    — xóa subscription (user tắt thông báo)
 * GET    /api/notifications/vapid-key    — trả về VAPID public key cho client
 * POST   /api/notifications/test         — gửi thử push tới user đang đăng nhập
 */
import { Router } from 'express';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { requireAuth, requireJwt } from '../middleware/auth.js';
import { loadReminderTasks } from '../jobs/pushReminder.js';
import { AppError } from '../middleware/errorHandler.js';
import { buildSlotReminder, SLOTS } from '../services/reminders.js';
import { sendPushNotification } from '../services/webpush.js';

const router = Router();

// Trả VAPID public key — không cần auth (cần trước khi subscribe)
router.get('/vapid-key', (_req, res) => {
  if (!env.isWebPushConfigured) {
    return res.status(503).json({ error: 'Web Push chưa được cấu hình trên server.' });
  }
  return res.json({ publicKey: env.VAPID_PUBLIC_KEY });
});

router.use(requireAuth);

/**
 * POST /api/notifications/subscribe
 * Body: { endpoint, keys: { p256dh, auth }, userAgent? }
 */
router.post('/subscribe', requireJwt, async (req, res, next) => {
  try {
    if (!env.isWebPushConfigured) {
      throw new AppError('Web Push chưa được cấu hình trên server.', 503);
    }

    const { endpoint, keys, userAgent } = req.body ?? {};
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      throw new AppError('Subscription không hợp lệ: thiếu endpoint hoặc keys.', 400);
    }

    const supabase = getSupabaseAdmin();

    // Upsert theo endpoint (mỗi trình duyệt / thiết bị là 1 endpoint riêng)
    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: req.user.id,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        user_agent: userAgent || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'endpoint' }
    );

    if (error) {
      console.error('[Notifications] Lưu subscription thất bại:', error.message);
      throw new AppError('Không thể lưu thông tin push subscription.', 500);
    }

    return res.json({ ok: true, message: 'Đã đăng ký nhận thông báo đẩy.' });
  } catch (err) {
    return next(err);
  }
});

/**
 * DELETE /api/notifications/subscribe
 * Body: { endpoint }
 */
router.delete('/subscribe', requireJwt, async (req, res, next) => {
  try {
    const { endpoint } = req.body ?? {};
    if (!endpoint) {
      throw new AppError('Thiếu endpoint.', 400);
    }

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('user_id', req.user.id)
      .eq('endpoint', endpoint);

    if (error) {
      throw new AppError('Không thể xóa push subscription.', 500);
    }

    return res.json({ ok: true, message: 'Đã hủy đăng ký nhận thông báo đẩy.' });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/notifications/test
 * Gửi thử 1 push tới tất cả subscription hiện tại của user.
 * Body: { slot?: 'morning' | 'noon' | 'evening' } — có slot thì gửi đúng nội dung thật của khung đó.
 */
router.post('/test', requireJwt, async (req, res, next) => {
  try {
    if (!env.isWebPushConfigured) {
      throw new AppError('Web Push chưa được cấu hình trên server.', 503);
    }

    const supabase = getSupabaseAdmin();
    const { data: subs, error } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', req.user.id);

    if (error) throw new AppError('Không thể lấy danh sách subscription.', 500);
    if (!subs || subs.length === 0) {
      throw new AppError('Chưa có thiết bị nào đăng ký nhận thông báo.', 404);
    }

    const slot = SLOTS.includes(req.body?.slot) ? req.body.slot : null;
    const reminder = slot
      ? buildSlotReminder(slot, await loadReminderTasks(supabase, req.user.id))
      : null;
    if (slot && !reminder) {
      return res.json({
        ok: true,
        sentCount: 0,
        message: 'Khung giờ này hiện không có gì cần nhắc nên sẽ không gửi thông báo.',
      });
    }

    const payload = reminder || {
      title: 'TaskFlow — Thông báo thử nghiệm ✅',
      body: 'Push notification đang hoạt động tốt!',
      icon: '/icons/icon192.png',
      badge: '/icons/badge72.png',
      tag: 'taskflow-test',
      url: '/',
    };

    let sentCount = 0;
    const expiredEndpoints = [];

    for (const sub of subs) {
      const result = await sendPushNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload
      );
      if (result.sent) {
        sentCount += 1;
      } else if (result.reason === 'subscription_expired') {
        expiredEndpoints.push(sub.endpoint);
      }
    }

    // Dọn expired subscriptions
    if (expiredEndpoints.length > 0) {
      await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', req.user.id)
        .in('endpoint', expiredEndpoints);
    }

    return res.json({
      ok: true,
      sentCount,
      expiredRemoved: expiredEndpoints.length,
      message: `Đã gửi thử push tới ${sentCount}/${subs.length} thiết bị.`,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
