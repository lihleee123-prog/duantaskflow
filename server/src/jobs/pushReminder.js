/**
 * Push Reminder Job — chạy mỗi 5 phút, làm 2 việc:
 * 1. Nhắc theo khung giờ: sáng, cuối giờ trưa, cuối ngày (mỗi khung 1 lần/ngày).
 * 2. Nhắc trước 30 phút cho từng việc / cuộc họp.
 *
 * Mỗi lượt đều xét lại "đã tới giờ mà chưa gửi?", nên server ngủ hay khởi động lại
 * đúng giờ nhắc thì vẫn gửi bù được.
 */
import cron from 'node-cron';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import {
  buildSlotReminder,
  buildSoonReminders,
  buildUrgentAlert,
  isSlotDue,
  mergePushPrefs,
  needsSoonReminder,
  SLOTS,
} from '../services/reminders.js';
import { sendPushToMany } from '../services/webpush.js';
import { getHcmDayBounds, HCM_TIMEZONE } from '../utils/timezone.js';

const CRON_EXPR = '*/5 * * * *';
const DAY = 24 * 60 * 60 * 1000;
const SLOT_TTL_SECONDS = 3 * 60 * 60;

let scheduledTask = null;
let running = false;

/** Lấy việc cần cho lời nhắc của 1 user: 100 ngày trước → 4 ngày tới. */
export async function loadReminderTasks(supabase, userId, now = new Date()) {
  const { startIso, endIso } = getHcmDayBounds(now);
  const from = new Date(new Date(startIso).getTime() - 100 * DAY).toISOString();
  const to = new Date(new Date(endIso).getTime() + 4 * DAY).toISOString();

  // Lấy từ mới tới cũ để nếu chạm giới hạn 1000 dòng thì chỉ mất phần cũ nhất
  const { data, error } = await supabase
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .gte('due_at', from)
    .lte('due_at', to)
    .order('due_at', { ascending: false })
    .limit(1000);

  if (error) throw new Error(`Lỗi lấy tasks của ${userId}: ${error.message}`);
  return data || [];
}

async function removeExpired(supabase, endpoints) {
  if (endpoints.length === 0) return;
  await supabase.from('push_subscriptions').delete().in('endpoint', endpoints);
}

/** Giữ chỗ trong push_log trước khi gửi, để 2 tiến trình không cùng gửi 1 lời nhắc. */
async function claimSlot(supabase, row) {
  const { error } = await supabase.from('push_log').insert(row);
  if (!error) return true;
  if (error.code === '23505') return false;
  throw new Error(`push_log: ${error.message} (đã chạy migration_reminders.sql chưa?)`);
}

async function sendSlots({ supabase, userId, subs, prefs, loadTasks, now }) {
  const { dateKey } = getHcmDayBounds(now);
  let sent = 0;

  for (const slot of SLOTS) {
    if (!isSlotDue(prefs[slot], now)) continue;

    const tasks = await loadTasks();
    if (!(await claimSlot(supabase, { user_id: userId, slot, day: dateKey }))) continue;

    const payload = buildSlotReminder(slot, tasks, now);
    if (!payload) continue;

    const { sentCount, expiredEndpoints } = await sendPushToMany(subs, payload, {
      ttl: SLOT_TTL_SECONDS,
    });
    sent += sentCount;
    await removeExpired(supabase, expiredEndpoints);

    // Lỗi tạm thời ở mọi thiết bị → trả chỗ, lượt sau gửi lại
    if (sentCount === 0 && expiredEndpoints.length < subs.length) {
      await supabase
        .from('push_log')
        .delete()
        .eq('user_id', userId)
        .eq('slot', slot)
        .eq('day', dateKey);
    }
  }
  return sent;
}

async function sendSoon({ supabase, subs, loadTasks, now }) {
  const soon = (await loadTasks()).filter((t) => needsSoonReminder(t, now));
  let sent = 0;

  for (const { taskIds, ...payload } of buildSoonReminders(soon, now)) {
    const firstDue = Math.min(
      ...soon.filter((t) => taskIds.includes(t.id)).map((t) => new Date(t.due_at).getTime())
    );
    // Hết giờ thì lời nhắc vô nghĩa: không giữ lại cho thiết bị đang tắt
    const ttl = Math.max(60, Math.round((firstDue - now.getTime()) / 1000));
    const { sentCount, expiredEndpoints } = await sendPushToMany(subs, payload, { ttl });
    sent += sentCount;
    await removeExpired(supabase, expiredEndpoints);

    if (sentCount > 0) {
      await supabase
        .from('tasks')
        .update({ push_notified_at: now.toISOString() })
        .in('id', taskIds);
    }
  }
  return sent;
}

export async function runPushReminderOnce(now = new Date()) {
  if (!env.isWebPushConfigured) return { skipped: true, reason: 'vapid_not_configured' };
  if (!env.isSupabaseConfigured) return { skipped: true, reason: 'supabase_not_configured' };
  if (running) return { skipped: true, reason: 'already_running' };

  running = true;
  try {
    const supabase = getSupabaseAdmin();

    const { data: subs, error: subsErr } = await supabase
      .from('push_subscriptions')
      .select('user_id, endpoint, p256dh, auth');
    if (subsErr) throw new Error(`Lỗi lấy subscriptions: ${subsErr.message}`);
    if (!subs || subs.length === 0) return { skipped: false, sentCount: 0 };

    const subsByUser = new Map();
    for (const sub of subs) {
      if (!subsByUser.has(sub.user_id)) subsByUser.set(sub.user_id, []);
      subsByUser.get(sub.user_id).push(sub);
    }

    // select('*') để vẫn chạy được khi cột push_prefs chưa có
    const { data: users, error: usersErr } = await supabase
      .from('users')
      .select('*')
      .in('id', [...subsByUser.keys()]);
    if (usersErr) throw new Error(`Lỗi lấy users: ${usersErr.message}`);

    let sentCount = 0;
    for (const user of users || []) {
      const prefs = mergePushPrefs(user.push_prefs);
      let cached = null;
      const context = {
        supabase,
        userId: user.id,
        subs: subsByUser.get(user.id),
        prefs,
        now,
        loadTasks: () => (cached ??= loadReminderTasks(supabase, user.id, now)),
      };

      // Lỗi của 1 phần hay 1 user không được làm mất lời nhắc còn lại
      for (const step of [sendSlots, prefs.before30 && sendSoon].filter(Boolean)) {
        try {
          sentCount += await step(context);
        } catch (err) {
          console.error('[PushReminder]', err.message);
        }
      }
    }

    if (sentCount > 0) console.info(`[PushReminder] Đã gửi ${sentCount} push.`);
    return { skipped: false, sentCount };
  } catch (err) {
    console.error('[PushReminder]', err.message);
    return { skipped: false, error: err.message };
  } finally {
    running = false;
  }
}

/** Báo ngay khi extension vừa gửi về một mục hỏa tốc. Không bao giờ throw. */
export async function pushUrgentTask(user, task) {
  try {
    if (!env.isWebPushConfigured || !mergePushPrefs(user.push_prefs).urgent) return;
    if (new Date(task.due_at).getTime() < Date.now()) return;

    const supabase = getSupabaseAdmin();
    const { data: subs } = await supabase
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('user_id', user.id);
    if (!subs || subs.length === 0) return;

    const { expiredEndpoints } = await sendPushToMany(subs, buildUrgentAlert(task), {
      ttl: 12 * 60 * 60,
    });
    await removeExpired(supabase, expiredEndpoints);
  } catch (err) {
    console.error('[PushReminder] Báo mục khẩn thất bại:', err.message);
  }
}

export function startPushReminderCron() {
  if (!env.isWebPushConfigured) {
    console.info('[PushReminder] Bỏ qua — VAPID chưa cấu hình.');
    return null;
  }

  scheduledTask = cron.schedule(CRON_EXPR, () => runPushReminderOnce(), {
    timezone: HCM_TIMEZONE,
  });
  // Server vừa thức dậy / vừa deploy: gửi bù ngay, không đợi lượt kế tiếp
  runPushReminderOnce();

  console.info(`[PushReminder] Đã kích hoạt cron "${CRON_EXPR}" (kiểm tra mỗi 5 phút).`);
  return scheduledTask;
}

export function stopPushReminderCron() {
  if (scheduledTask) {
    scheduledTask.stop();
    scheduledTask = null;
  }
}
