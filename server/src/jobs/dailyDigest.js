import cron from 'node-cron';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { sendDailyDigestEmail } from '../services/mailer.js';
import { getHcmDayBounds, HCM_TIMEZONE } from '../utils/timezone.js';

let scheduledTask = null;

/**
 * Chạy 1 lần tác vụ tổng hợp và gửi Email Digest cho tất cả user có task đến hạn hôm nay (UTC+7).
 */
export async function runDailyDigestOnce(referenceDate = new Date()) {
  if (!env.isSupabaseConfigured) {
    return { skipped: true, reason: 'supabase_not_configured', sentCount: 0 };
  }

  if (!env.activeEmailProvider) {
    return { skipped: true, reason: 'email_not_configured', sentCount: 0 };
  }

  const supabase = getSupabaseAdmin();
  const { startIso, endIso, dateLabel } = getHcmDayBounds(referenceDate);

  const { data: users, error: usersErr } = await supabase
    .from('users')
    .select('id, email, full_name, digest_email, digest_enabled')
    .eq('digest_enabled', true);

  if (usersErr) {
    console.error('[DailyDigest] Lỗi truy vấn danh sách users:', usersErr.message);
    return { skipped: false, error: usersErr.message, sentCount: 0 };
  }

  let sentCount = 0;
  let failedCount = 0;

  for (const user of users || []) {
    const { data: tasks, error: tasksErr } = await supabase
      .from('tasks')
      .select('id, title, description, source_url, due_at, priority, status, notified_at')
      .eq('user_id', user.id)
      .in('status', ['pending', 'in_progress'])
      .gte('due_at', startIso)
      .lte('due_at', endIso)
      .order('due_at', { ascending: true });

    if (tasksErr) {
      console.error(`[DailyDigest] Lỗi lấy tasks của ${user.id}:`, tasksErr.message);
      failedCount += 1;
      continue;
    }

    if (!tasks || tasks.length === 0) continue;

    // Chỉ gửi nếu có ít nhất 1 task chưa được gửi nhắc hôm nay
    const unnotifiedIds = tasks
      .filter((t) => !t.notified_at || t.notified_at < startIso)
      .map((t) => t.id);

    if (unnotifiedIds.length === 0) continue;

    // Chỉ đưa vào email những task chưa được nhắc (tránh lặp nội dung nếu cron chạy lại trong ngày)
    const tasksToSend = tasks.filter((t) => unnotifiedIds.includes(t.id));

    try {
      const result = await sendDailyDigestEmail({ user, tasks: tasksToSend, dateLabel });
      if (result.sent) {
        sentCount += 1;
        await supabase
          .from('tasks')
          .update({ notified_at: new Date().toISOString() })
          .in('id', unnotifiedIds);
      }
    } catch (err) {
      failedCount += 1;
      console.error(`[DailyDigest] Gửi email thất bại cho ${user.email}:`, err.message);
    }
  }

  console.info(
    `[DailyDigest] Hoàn tất (${dateLabel}): đã gửi ${sentCount} email, lỗi ${failedCount}.`
  );
  return { skipped: false, dateLabel, sentCount, failedCount };
}

export function startDailyDigestCron() {
  if (!env.DIGEST_CRON_ENABLED) {
    console.info('[DailyDigest] Cron job đang tắt (DIGEST_CRON_ENABLED=false).');
    return null;
  }

  if (!cron.validate(env.DIGEST_CRON)) {
    console.error(`[DailyDigest] Biểu thức cron không hợp lệ: "${env.DIGEST_CRON}"`);
    return null;
  }

  scheduledTask = cron.schedule(
    env.DIGEST_CRON,
    () => {
      console.info(`[DailyDigest] Bắt đầu chạy lịch nhắc (${HCM_TIMEZONE})...`);
      runDailyDigestOnce().catch((err) => {
        console.error('[DailyDigest] Lỗi không mong muốn:', err);
      });
    },
    {
      timezone: HCM_TIMEZONE,
    }
  );

  console.info(
    `[DailyDigest] Đã kích hoạt cron "${env.DIGEST_CRON}" theo múi giờ ${HCM_TIMEZONE}.`
  );
  return scheduledTask;
}

export function stopDailyDigestCron() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
