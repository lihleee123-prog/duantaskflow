/**
 * Web Push Notification Service
 * Dùng VAPID + web-push để gửi push tới trình duyệt đã đăng ký.
 */
import * as webpush from 'web-push';
import { env } from '../config/env.js';

let initialized = false;

export function initWebPush() {
  if (!env.isWebPushConfigured) return false;
  if (initialized) return true;

  webpush.setVapidDetails(
    env.VAPID_SUBJECT || 'mailto:noreply@taskflow.local',
    env.VAPID_PUBLIC_KEY,
    env.VAPID_PRIVATE_KEY
  );
  initialized = true;
  return true;
}

/**
 * Gửi push notification tới 1 subscription.
 * Trả về { sent: true } hoặc { sent: false, reason, status }
 * Status 404/410 = subscription hết hạn, cần xóa khỏi DB.
 */
export async function sendPushNotification(subscription, payload, { ttl = 3600 } = {}) {
  if (!initWebPush()) {
    return { sent: false, reason: 'vapid_not_configured' };
  }

  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);

  try {
    await webpush.sendNotification(subscription, body, {
      TTL: ttl, // giây — thiết bị tắt lâu hơn mức này thì bỏ, tránh hiện lời nhắc đã cũ
      urgency: 'high', // điện thoại đang tiết kiệm pin vẫn nhận đúng giờ
    });
    return { sent: true };
  } catch (err) {
    const status = err.statusCode ?? err.status ?? 0;
    // 404 / 410 = endpoint không còn hợp lệ (user unsubscribed ở browser)
    if (status === 404 || status === 410) {
      return { sent: false, reason: 'subscription_expired', status };
    }
    console.error('[WebPush] sendNotification error:', err.message);
    return { sent: false, reason: err.message, status };
  }
}

/**
 * Gửi push tới nhiều subscription cùng lúc.
 * Trả về danh sách expired endpoint để caller xóa khỏi DB.
 */
export async function sendPushToMany(subscriptions, payload, options) {
  const results = await Promise.allSettled(
    subscriptions.map((sub) =>
      sendPushNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        options
      )
    )
  );

  const expiredEndpoints = [];
  let sentCount = 0;

  results.forEach((r, i) => {
    const val = r.status === 'fulfilled' ? r.value : { sent: false, reason: r.reason?.message };
    if (val.sent) {
      sentCount += 1;
    } else if (val.reason === 'subscription_expired') {
      expiredEndpoints.push(subscriptions[i].endpoint);
    }
  });

  return { sentCount, expiredEndpoints };
}
