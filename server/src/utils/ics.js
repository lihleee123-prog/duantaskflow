import { calendarEnd } from './taskKind.js';
import { formatHcmDateTime } from './timezone.js';

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function toIcsUtcStamp(date) {
  const iso = new Date(date).toISOString();
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Gấp dòng theo chuẩn RFC 5545 (tối đa 75 octet UTF-8 mỗi dòng).
 */
function foldIcsLine(line) {
  const maxBytes = 75;
  if (Buffer.byteLength(line, 'utf8') <= maxBytes) return line;

  const parts = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    const limit = parts.length === 0 ? maxBytes : maxBytes - 1;
    if (currentBytes + chBytes > limit) {
      parts.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current) parts.push(current);
  return parts.join('\r\n ');
}

function slugifyFilename(title) {
  const cleaned = String(title || 'task')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return cleaned || 'task';
}

const PRIORITY_MAP = {
  urgent: 1,
  high: 3,
  medium: 5,
  low: 9,
};

const PRIORITY_LABELS = {
  urgent: 'Hỏa tốc',
  high: 'Cao',
  medium: 'Bình thường',
  low: 'Thấp',
};

/**
 * Xuất file .ics chuẩn RFC 5545 tương thích iOS Calendar, Google Calendar, Android & Outlook.
 * Kèm 2 nhắc lịch (VALARM): trước 1 ngày và trước 30 phút.
 */
export function buildTaskIcs(task) {
  const startDate = new Date(task.due_at);
  // Theo giờ kết thúc ghi trong mô tả; không có thì mặc định dài 30 phút
  const endDate = calendarEnd(task);
  const now = new Date();

  const descriptionLines = [];
  if (task.description) {
    descriptionLines.push(task.description.trim());
  }
  descriptionLines.push(`Mức độ ưu tiên: ${PRIORITY_LABELS[task.priority] || task.priority}`);
  descriptionLines.push(`Hạn (UTC+7): ${formatHcmDateTime(task.due_at)}`);
  if (task.source_url) {
    descriptionLines.push(`Nguồn: ${task.source_url}`);
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TaskFlow//Personal Schedule Manager//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:TaskFlow Schedule',
    'X-WR-TIMEZONE:Asia/Ho_Chi_Minh',
    'BEGIN:VEVENT',
    `UID:${task.id}@taskflow.local`,
    `DTSTAMP:${toIcsUtcStamp(now)}`,
    `DTSTART:${toIcsUtcStamp(startDate)}`,
    `DTEND:${toIcsUtcStamp(endDate)}`,
    `SUMMARY:${escapeIcsText(task.title)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines.join('\n'))}`,
    `PRIORITY:${PRIORITY_MAP[task.priority] || 5}`,
    `STATUS:${task.status === 'done' ? 'CANCELLED' : 'CONFIRMED'}`,
  ];

  if (task.source_url) {
    lines.push(`URL:${task.source_url}`);
  }

  if (task.priority === 'urgent') {
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`[HỎA TỐC - còn 1 ngày]: ${task.title}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-PT2H',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`[HỎA TỐC - còn 2 giờ]: ${task.title}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`[HỎA TỐC - còn 30 phút]: ${task.title}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-PT10M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`[HỎA TỐC - còn 10 phút!]: ${task.title}`)}`,
      'END:VALARM'
    );
  } else {
    lines.push(
      'BEGIN:VALARM',
      'TRIGGER:-P1D',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Nhắc lịch (còn 1 ngày): ${task.title}`)}`,
      'END:VALARM',
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Sắp đến hạn (còn 30 phút): ${task.title}`)}`,
      'END:VALARM'
    );
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');

  return {
    filename: `taskflow-${slugifyFilename(task.title)}.ics`,
    content: lines.map(foldIcsLine).join('\r\n') + '\r\n',
  };
}
