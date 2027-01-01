/**
 * Soạn nội dung thông báo nhắc việc. Chỉ xử lý dữ liệu, không gọi DB hay gửi đi.
 */
import { formatHcmTime, getHcmDayBounds } from '../utils/timezone.js';
import { isDelegated, isEnded, isEvent } from '../utils/taskKind.js';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export const SLOTS = ['morning', 'noon', 'evening'];

export const DEFAULT_PUSH_PREFS = {
  morning: { on: true, at: '07:00' },
  noon: { on: true, at: '13:00' },
  evening: { on: true, at: '17:00' },
  before30: true,
  urgent: true,
};

/** Server ngủ hoặc khởi động lại đúng giờ nhắc thì vẫn gửi bù trong khoảng này. */
export const SLOT_GRACE_MINUTES = 90;

export function mergePushPrefs(saved) {
  const prefs = { ...DEFAULT_PUSH_PREFS, ...(saved || {}) };
  for (const slot of SLOTS) prefs[slot] = { ...DEFAULT_PUSH_PREFS[slot], ...(saved?.[slot] || {}) };
  return prefs;
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function isSlotDue(slotPrefs, now = new Date()) {
  if (!slotPrefs?.on) return false;
  const late = toMinutes(formatHcmTime(now)) - toMinutes(slotPrefs.at);
  return late >= 0 && late < SLOT_GRACE_MINUTES;
}

const clip = (value, max) => {
  const s = String(value).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

const text = (value) => String(value ?? '').normalize('NFC').trim();

/** Người được giao: ô riêng trên app, không có thì lấy từ mô tả extension gửi lên. */
const RX_ASSIGNEE =
  / · (?:người (?:thực hiện|xử lý|nhận(?: việc)?|được giao|phụ trách)|(?:cán bộ|chuyên viên) (?:thực hiện|xử lý|phụ trách|được giao)|(?:đơn vị|phòng|cá nhân)[^·:]{0,30} (?:thực hiện|xử lý)|giao cho)\s*:\s*([^·]+)/iu;
function assigneeOf(task) {
  if (!isDelegated(task)) return '';
  return text(task.assignee) || (` · ${text(task.description)}`.match(RX_ASSIGNEE)?.[1] || '').trim();
}

/** Tên việc trong thông báo. Việc đã giao thì ghi luôn giao cho ai, để không bị cắt mất ở cuối dòng. */
function nameOf(task, max) {
  const who = assigneeOf(task);
  if (!who) return clip(task.title, max);
  const title = text(task.title).replace(/^\[đã giao\]\s*/i, '').replace(/^\(số [^)]*\)\s*(?=\S)/i, '');
  return `${clip(title, Math.max(30, max - 25))} (giao ${clip(who, 30)})`;
}

/** "Hoàng Văn A (2), Trần Thị B và 3 người khác" */
function peopleLabel(tasks, max = 3) {
  const count = new Map();
  for (const t of tasks) {
    const who = assigneeOf(t);
    if (who) count.set(who, (count.get(who) || 0) + 1);
  }
  const people = [...count].sort((a, b) => b[1] - a[1]);
  const names = people.slice(0, max).map(([who, n]) => `${clip(who, 30)}${n > 1 ? ` (${n})` : ''}`).join(', ');
  return people.length > max ? `${names} và ${people.length - max} người khác` : names;
}

const RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const byUrgencyThenTime = (a, b) =>
  (a.priority === 'urgent' ? 0 : 1) - (b.priority === 'urgent' ? 0 : 1) ||
  new Date(a.due_at) - new Date(b.due_at) ||
  (RANK[a.priority] ?? 9) - (RANK[b.priority] ?? 9);

const line = (task) =>
  `${task.priority === 'urgent' ? '🔴 ' : ''}${formatHcmTime(task.due_at)} ${nameOf(task, 70)}`;

function listLines(tasks, max = 3) {
  const sorted = [...tasks].sort(byUrgencyThenTime);
  const lines = sorted.slice(0, max).map(line);
  if (sorted.length > max) lines.push(`…và ${sorted.length - max} mục khác`);
  return lines;
}

function countLabel(tasks) {
  const events = tasks.filter(isEvent).length;
  const todos = tasks.length - events;
  return [events && `${events} lịch`, todos && `${todos} việc`].filter(Boolean).join(', ');
}

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const weekdayOf = (date) => new Date(`${getHcmDayBounds(date).dateKey}T00:00:00Z`).getUTCDay();

/** Việc của ngày kế tiếp. Thứ Sáu và thứ Bảy thì nhìn xa tới thứ Hai. */
function nextDayLine(tasks, now) {
  const today = weekdayOf(now);
  const reach = today === 5 ? 3 : today === 6 ? 2 : 1;
  for (let i = 1; i <= reach; i += 1) {
    const day = new Date(now.getTime() + i * DAY);
    const { startIso, endIso } = getHcmDayBounds(day);
    const items = between(tasks, startIso, endIso).filter((t) => t.status !== 'done');
    if (items.length === 0) continue;
    const first = [...items].sort((a, b) => new Date(a.due_at) - new Date(b.due_at))[0];
    const label = i === 1 ? 'Ngày mai' : WEEKDAYS[weekdayOf(day)];
    return `📅 ${label}: ${countLabel(items)}, sớm nhất ${line(first)}`;
  }
  return null;
}

function between(tasks, startIso, endIso) {
  const from = new Date(startIso).getTime();
  const to = new Date(endIso).getTime();
  return tasks.filter((t) => {
    const due = new Date(t.due_at).getTime();
    return due >= from && due <= to;
  });
}

/**
 * Soạn thông báo cho 1 khung giờ. Trả về null khi không có gì đáng nhắc.
 */
export function buildSlotReminder(slot, tasks, now = new Date()) {
  const { startIso, endIso, dateKey } = getHcmDayBounds(now);
  const dayStart = new Date(startIso).getTime();
  const isWeekend = [0, 6].includes(weekdayOf(now));

  const today = between(tasks, startIso, endIso);
  const todos = today.filter((t) => !isEvent(t));
  const open = todos.filter((t) => t.status !== 'done');
  const events = today.filter(
    (t) => isEvent(t) && t.status !== 'done' && !isEnded(t, now.getTime())
  );
  const overdue = tasks.filter(
    (t) => t.status !== 'done' && !isEvent(t) && new Date(t.due_at).getTime() < dayStart
  );
  const delegated = [...open, ...overdue].filter(isDelegated);

  const notes = [];
  if (overdue.length > 0) notes.push(`⚠ ${overdue.length} việc quá hạn từ hôm trước`);
  if (delegated.length > 0) {
    const people = peopleLabel(delegated);
    notes.push(`👤 ${delegated.length} việc bạn đã giao chưa xong${people ? `: ${people}` : ''}`);
  }

  // Cuối tuần chỉ nhắc khi trong ngày thật sự có việc
  const worthIt = open.length + events.length > 0 || (!isWeekend && overdue.length > 0);

  let title;
  let lines;

  if (slot === 'morning') {
    if (!worthIt) return null;
    const label = countLabel([...events, ...open]);
    title = label ? `☀️ Hôm nay có ${label}` : `☀️ Còn ${overdue.length} việc quá hạn`;
    lines = [...listLines(label ? [...events, ...open] : overdue), ...(label ? notes : notes.slice(1))];
  } else if (slot === 'noon') {
    if (!worthIt) return null;
    const label = [
      open.length && `${open.length} việc chưa xong`,
      events.length && `${events.length} lịch`,
    ]
      .filter(Boolean)
      .join(', ');
    title = label ? `🕐 Chiều nay còn ${label}` : `🕐 Còn ${overdue.length} việc quá hạn`;
    lines = [...listLines(label ? [...open, ...events] : overdue), ...(label ? notes : notes.slice(1))];
  } else {
    const next = nextDayLine(tasks, now);
    if (open.length > 0) {
      title = `🌙 Bạn xong hết việc hôm nay chưa? Còn ${open.length}/${todos.length}`;
      lines = [...listLines(open), ...notes];
    } else if (todos.length > 0) {
      title = `🎉 Bạn đã xong cả ${todos.length} việc hôm nay`;
      lines = notes;
    } else if (!isWeekend && overdue.length > 0) {
      title = `🌙 Còn ${overdue.length} việc quá hạn chưa xong`;
      lines = [...listLines(overdue), ...notes.slice(1)];
    } else if (next) {
      title = '🌙 Chuẩn bị cho ngày tới';
      lines = [];
    } else {
      return null;
    }
    if (next) lines = [...lines, next];
  }

  return {
    title,
    body: lines.join('\n'),
    icon: '/icons/icon192.png',
    badge: '/icons/badge72.png',
    tag: `taskflow-${slot}-${dateKey}`,
    url: '/',
  };
}

/** Việc nào cần nhắc trước 30 phút ngay bây giờ? */
export function needsSoonReminder(task, now = new Date()) {
  const due = new Date(task.due_at).getTime();
  const left = due - now.getTime();
  if (task.status === 'done' || left <= 0 || left > 30 * MINUTE) return false;
  // Đã nhắc cho đúng mốc giờ này rồi thì thôi; đổi sang giờ khác thì nhắc lại.
  return !task.push_notified_at || new Date(task.push_notified_at).getTime() < due - 35 * MINUTE;
}

/** Gom việc sắp tới giờ: 1–2 mục thì nhắc riêng, nhiều hơn thì gộp thành 1 thông báo. */
export function buildSoonReminders(tasks, now = new Date()) {
  const common = { icon: '/icons/icon192.png', badge: '/icons/badge72.png', url: '/' };
  if (tasks.length > 2) {
    return [
      {
        ...common,
        title: `⏰ ${tasks.length} mục trong 30 phút tới`,
        body: listLines(tasks, 4).join('\n'),
        tag: 'taskflow-soon',
        taskIds: tasks.map((t) => t.id),
      },
    ];
  }
  return tasks.map((t) => {
    const minutes = Math.max(1, Math.round((new Date(t.due_at) - now) / MINUTE));
    const what = isEvent(t) ? 'Bắt đầu' : isDelegated(t) ? `Việc đã giao${assigneeOf(t) ? ` cho ${clip(assigneeOf(t), 40)}` : ''}, hạn` : 'Hạn';
    return {
      ...common,
      title: `⏰ Còn ${minutes} phút: ${clip(t.title, 90)}`,
      body: [
        `${t.priority === 'urgent' ? '🔴 Hỏa tốc · ' : ''}${what} ${formatHcmTime(t.due_at)}`,
        clip(t.description || '', 120),
      ]
        .filter(Boolean)
        .join('\n'),
      tag: `taskflow-remind-${t.id}`,
      taskId: t.id,
      taskIds: [t.id],
    };
  });
}

export function buildUrgentAlert(task) {
  const { dateLabel } = getHcmDayBounds(new Date(task.due_at));
  return {
    title: `🔴 Mới có mục khẩn: ${clip(task.title, 90)}`,
    body: [
      `${isEvent(task) ? 'Bắt đầu' : 'Hạn'} ${formatHcmTime(task.due_at)} ngày ${dateLabel}`,
      clip(task.description || '', 120),
    ]
      .filter(Boolean)
      .join('\n'),
    icon: '/icons/icon192.png',
    badge: '/icons/badge72.png',
    tag: `taskflow-urgent-${task.id}`,
    url: '/',
    taskId: task.id,
    requireInteraction: true,
  };
}
