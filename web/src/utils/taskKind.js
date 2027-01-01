/**
 * Phân biệt "cuộc họp / lịch" với "việc phải làm xong".
 * Cuộc họp đã diễn ra thì thôi, không phải là việc quá hạn.
 *
 * File này có 2 bản giống hệt nhau: server/src/utils và web/src/utils. Sửa thì sửa cả hai.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const VN_OFFSET = 7 * HOUR;

const LEADER = /^(?:pcttt|pct|ct|phó chủ tịch|chủ tịch|phó bí thư|bí thư|pbt|bt)(?=[\s,.])/;
// "Chủ tịch UBND tỉnh giao Sở báo cáo…" là việc phải làm, không phải lịch họp
const LEADER_ORDERS = /\s(?:giao(?!\s+(?:ban|lưu))|yêu cầu|đề nghị)\s/;
const MEETING =
  /^(?:họp(?=\s|$)|hội (?:nghị|thảo|ý)|giao ban|lễ(?=\s)|(?:tham )?dự (?!thảo|án|toán|trù|kiến|phòng|báo)|tiếp (?:công dân|xúc|đoàn|khách)|làm việc với|trực (?!tuyến|tiếp)|đi công tác|khám(?=\s))/;
const TIME_RANGE = /Thời gian:\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/i;

const text = (value) => String(value ?? '').normalize('NFC').trim();
const bareTitle = (task) => text(task.title).toLowerCase().replace(/^(?:\[[^\]]*\]\s*)+/, '');

/** 00:00 giờ Việt Nam của ngày chứa mốc `ms`. */
const startOfVnDay = (ms) => Math.floor((ms + VN_OFFSET) / DAY) * DAY - VN_OFFSET;

export function isDelegated(task) {
  return Boolean(text(task.assignee)) || /^\[đã giao\]/i.test(text(task.title));
}

export function isEvent(task) {
  if (task.kind === 'event') return true;
  if (task.kind === 'task' || isDelegated(task)) return false;
  const description = text(task.description);
  if (TIME_RANGE.test(description) || /^đến ·/i.test(description)) return true;
  const title = bareTitle(task);
  if (LEADER.test(title)) return !LEADER_ORDERS.test(title);
  return MEETING.test(title);
}

/** Giờ kết thúc ghi rõ trong mô tả ("Thời gian: 08:00 - 11:30"), hoặc null. */
export function explicitEnd(task) {
  const m = text(task.description).match(TIME_RANGE);
  if (!m) return null;
  const start = new Date(task.due_at).getTime();
  const end = startOfVnDay(start) + Number(m[3]) * HOUR + Number(m[4]) * 60 * 1000;
  return end > start ? end : null;
}

/** Mốc mà sau đó cuộc họp / lịch được coi là đã diễn ra. */
export function eventEnd(task) {
  const start = new Date(task.due_at).getTime();
  const explicit = explicitEnd(task);
  if (explicit) return explicit;

  const title = bareTitle(task);
  const until = title.match(/đến hết ngày\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
  if (until) {
    const year = Number(until[3]) || new Date(start + VN_OFFSET).getUTCFullYear();
    const endOf = (y) => Date.UTC(y, Number(until[2]) - 1, Number(until[1]) + 1) - VN_OFFSET;
    // Không ghi năm mà lùi về trước → lịch vắt qua năm mới
    const end = !until[3] && endOf(year) <= start ? endOf(year + 1) : endOf(year);
    if (end > start) return end;
  }
  if (/(?:^|\s)(?:trực (?!tuyến|tiếp)|đi công tác)/.test(title)) return startOfVnDay(start) + DAY;
  return start + 2 * HOUR;
}

export function isEnded(task, now = Date.now()) {
  return isEvent(task) && eventEnd(task) <= now;
}

/** Việc đã quá hạn thật sự: chưa xong, và không phải cuộc họp. */
export function isOverdue(task, now = Date.now()) {
  return task.status !== 'done' && !isEvent(task) && new Date(task.due_at).getTime() < now;
}

/** Giờ kết thúc khi đưa sang Google Calendar / .ics (mặc định dài 30 phút). */
export function calendarEnd(task) {
  return new Date(explicitEnd(task) || new Date(task.due_at).getTime() + HOUR / 2);
}
