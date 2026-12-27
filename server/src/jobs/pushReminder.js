/**
 * Push Reminder Job
 * Chạy mỗi 5 phút, kiểm tra task nào đến hạn trong 30 phút tới và chưa được push.
 * Gửi Web Push tới tất cả subscription của user đó.
 */
import cron from 'node-cron';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { sendPushToMany } from '../services/webpush.js';
import { HCM_TIMEZONE } from '../utils/timezone.js';

const REMIND_BEFORE_MS = 30 * 60 * 1000; // 30 phút
const WINDOW_MS = 5 * 60 * 1000;         // quét mỗi 5 phút
const CRON_EXPR = '*/5 * * * *';

let scheduledTask = null;

export async function runPushReminderOnce(referenceDate = new Date()) {
  if (!env.isWebPushConfigured) return { skipped: true, reason: 'vapid_not_configured' };
  if (!env.isSupabaseConfigured) return { skipped: true, reason: 'supabase_not_configured' };

  const supabase = getSupabaseAdmin();
  const now = referenceDate.getTime();

  // Cửa sổ: task đến hạn trong [now + 25 phút, now + 30 phút]
  // → tránh gửi trùng khi job chạy liên tiếp 2 lần
  const windowStart = new Date(now + REMIND_BEFORE_MS - WINDOW_MS).toISOString();
  const windowEnd = new Date(now + REMIND_BEFORE_MS).toISOString();

  // Lấy tất cả task chưa done, đến hạn trong cửa sổ, chưa gửi push hôm nay
  const { data: tasks, error: tasksErr } = await supabase
    .from('tasks')
    .select('id, user_id, title, description, due_at, priority')
    .in('status', ['pending', 'in_progress'])
    .gte('due_at', windowStart)
    .lte('due_at', windowEnd)
    .or('push_notified_at.is.null,push_notified_at.lt.' + new Date(now - 23 * 60 * 60 * 1000).toISOString());

  if (tasksErr) {
    console.error('[PushReminder] Lỗi query tasks:', tasksErr.message);
    return { skipped: false, error: tasksErr.message };
  }

  if (!tasks || tasks.length === 0) return { skipped: false, sentCount: 0 };

  // Nhóm task theo user_id
  const byUser = new Map();
  for (const task of tasks) {
    if (!byUser.has(task.user_id)) byUser.set(task.user_id, []);
    byUser.get(task.user_id).push(task);
  }

  let totalSent = 0;
  const allExpired = [];

  for (const [userId, userTasks] of byUser) {
    // Lấy subscriptions của user
    const { data: subs, error: subsErr } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', userId);

    if (subsErr || !subs || subs.length === 0) continue;

    for (const task of userTasks) {
      const dueTime = new Date(task.due_at).toLocaleTimeString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
      });

      const priorityLabel =
        { urgent: '🔴 Hỏa tốc', high: '🟠 Cao', medium: '🟡 Bình thường', low: '🟢 Thấp' }[
          task.priority
        ] || task.priority;

      const payload = {
        title: `⏰ Còn 30 phút — ${task.title}`,
        body: `${priorityLabel} · Hạn ${dueTime} (UTC+7)${task.description ? '\n' + task.description.slice(0, 80) : ''}`,
        icon: '/icons/icon192.png',
        badge: '/icons/badge72.png',
        tag: `taskflow-remind-${task.id}`,
        url: '/',
        taskId: task.id,
      };

      const { sentCount, expiredEndpoints } = await sendPushToMany(subs, payload);
      totalSent += sentCount;
      allExpired.push(...expiredEndpoints);

      // Đánh dấu đã push
      if (sentCount > 0) {
        await supabase
          .from('tasks')
          .update({ push_notified_at: new Date().toISOString() })
          .eq('id', task.id);
      }
    }
  }

  // Dọn expired subscriptions
  if (allExpired.length > 0) {
    await supabase
      .from('push_subscriptions')
      .delete()
      .in('endpoint', allExpired);
  }

  if (totalSent > 0 || allExpired.length > 0) {
    console.info(
      `[PushReminder] Gửi ${totalSent} push, dọn ${allExpired.length} sub hết hạn.`
    );
  }

  return { skipped: false, sentCount: totalSent, expiredRemoved: allExpired.length };
}

export function startPushReminderCron() {
  if (!env.isWebPushConfigured) {
    console.info('[PushReminder] Bỏ qua — VAPID chưa cấu hình.');
    return null;
  }

  scheduledTask = cron.schedule(
    CRON_EXPR,
    () => {
      runPushReminderOnce().catch((err) => {
        console.error('[PushReminder] Lỗi không mong muốn:', err);
      });
    },
    { timezone: HCM_TIMEZONE }
  );

  console.info(`[PushReminder] Đã kích hoạt cron "${CRON_EXPR}" (kiểm tra mỗi 5 phút).`);
  return scheduledTask;
}

export function stopPushReminderCron() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
