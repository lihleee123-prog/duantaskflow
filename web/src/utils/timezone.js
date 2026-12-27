export const HCM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const HCM_OFFSET = '+07:00';

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: HCM_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const weekdayFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: HCM_TIMEZONE,
  weekday: 'short',
});

const longDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: HCM_TIMEZONE,
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function getHcmParts(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const map = {};
  for (const part of partsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return map;
}

/**
 * Khóa ngày theo giờ Việt Nam (YYYY-MM-DD).
 */
export function toHcmDateKey(value = new Date()) {
  const p = getHcmParts(value);
  return `${p.year}-${p.month}-${p.day}`;
}

export function formatHcmTime(iso) {
  const p = getHcmParts(iso);
  return `${p.hour}:${p.minute}`;
}

export function formatHcmShortDate(iso) {
  const p = getHcmParts(iso);
  return `${p.day}/${p.month}`;
}

export function formatHcmDateTime(iso) {
  const p = getHcmParts(iso);
  return `${p.hour}:${p.minute} · ${p.day}/${p.month}/${p.year}`;
}

export function formatHcmLongDate(dateKey) {
  const d = new Date(`${dateKey}T12:00:00${HCM_OFFSET}`);
  return longDateFormatter.format(d);
}

export function formatHcmWeekday(dateKey) {
  const d = new Date(`${dateKey}T12:00:00${HCM_OFFSET}`);
  return weekdayFormatter.format(d);
}

/**
 * Chuyển ISO timestamp sang chuỗi YYYY-MM-DDTHH:mm theo giờ Việt Nam để hiển thị trong input[type="datetime-local"].
 */
export function isoToHcmInput(iso) {
  if (!iso) return defaultHcmInputValue();
  const p = getHcmParts(iso);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Chuyển giá trị input[type="datetime-local"] (YYYY-MM-DDTHH:mm) thành ISO string theo UTC+7.
 */
export function hcmInputToIso(inputValue) {
  if (!inputValue) return '';
  const cleaned = inputValue.trim();
  const withSeconds = cleaned.length === 16 ? `${cleaned}:00` : cleaned;
  return new Date(`${withSeconds}${HCM_OFFSET}`).toISOString();
}

export function defaultHcmInputValue() {
  const today = toHcmDateKey(new Date());
  return `${today}T17:00`;
}

/**
 * Cộng/trừ ngày trên khóa YYYY-MM-DD an toàn (không bị ảnh hưởng timezone trình duyệt).
 */
export function addDaysToDateKey(dateKey, days) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Lấy mảng 7 ngày (Thứ 2 -> Chủ nhật) của tuần chứa dateKey theo giờ Việt Nam.
 */
export function getWeekDaysFromKey(anchorDateKey) {
  const [y, m, d] = anchorDateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = utc.getUTCDay(); // 0 = CN, 1 = T2 ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mondayKey = addDaysToDateKey(anchorDateKey, diffToMonday);

  return Array.from({ length: 7 }, (_, i) => {
    const key = addDaysToDateKey(mondayKey, i);
    const [, mm, dd] = key.split('-');
    return {
      dateKey: key,
      dayLabel: `${dd}/${mm}`,
      weekdayLabel: formatHcmWeekday(key),
    };
  });
}

export function isTaskOverdue(task) {
  if (!task || task.status === 'done') return false;
  return new Date(task.due_at).getTime() < Date.now();
}

/**
 * Link nhanh "Add to Google Calendar" (dùng trực tiếp nếu backend chưa trả về).
 */
export function buildGoogleCalendarLink(task) {
  if (task.google_calendar_url) return task.google_calendar_url;
  const start = new Date(task.due_at);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const fmt = (dt) => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const details = [task.description, task.source_url ? `Nguồn: ${task.source_url}` : '']
    .filter(Boolean)
    .join('\n\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: task.title,
    dates: `${fmt(start)}/${fmt(end)}`,
    details,
    ctz: HCM_TIMEZONE,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
