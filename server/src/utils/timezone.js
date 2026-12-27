export const HCM_TIMEZONE = 'Asia/Ho_Chi_Minh';
const HCM_OFFSET = '+07:00';

const datePartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: HCM_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function extractParts(date) {
  const map = {};
  for (const part of datePartsFormatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return map;
}

/**
 * Trả về khoảng thời gian đầu ngày & cuối ngày theo múi giờ Asia/Ho_Chi_Minh (UTC+7).
 */
export function getHcmDayBounds(date = new Date()) {
  const p = extractParts(date);
  const dateKey = `${p.year}-${p.month}-${p.day}`;
  const start = new Date(`${dateKey}T00:00:00.000${HCM_OFFSET}`);
  const end = new Date(`${dateKey}T23:59:59.999${HCM_OFFSET}`);

  return {
    dateKey,
    dateLabel: `${p.day}/${p.month}/${p.year}`,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

/**
 * Chuẩn hóa nhiều định dạng ngày/giờ (ISO, YYYY-MM-DD HH:mm, DD/MM/YYYY HH:mm, DD/MM/YYYY)
 * về chuẩn ISO UTC. Nếu chuỗi không có múi giờ, mặc định hiểu là giờ Việt Nam (+07:00).
 */
export function parseDueAtToIso(input) {
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return null;
    return input.toISOString();
  }

  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;

  // 1. ISO có sẵn timezone (Z hoặc ±HH:mm / ±HHmm)
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  // 2. YYYY-MM-DD hoặc YYYY-MM-DD[ T]HH:mm(:ss)? (không có offset -> gán +07:00)
  const isoLocalMatch = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (isoLocalMatch) {
    const [, yyyy, mm, dd, hh = '17', mi = '00', ss = '00'] = isoLocalMatch;
    const h = hh.padStart(2, '0');
    const normalized = `${yyyy}-${mm}-${dd}T${h}:${mi}:${ss}${HCM_OFFSET}`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return null;
    // Kiểm tra calendar date có hợp lệ không (tránh 2026-02-31 bị tràn sang tháng 3)
    const p = extractParts(d);
    if (p.year !== yyyy || p.month !== mm || p.day !== dd) return null;
    return d.toISOString();
  }

  // 3. DD/MM/YYYY hoặc DD-MM-YYYY kèm giờ tùy chọn (giờ Việt Nam)
  const vnMatch = raw.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[\s,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (vnMatch) {
    const [, ddRaw, mmRaw, yyyy, hh = '17', mi = '00', ss = '00'] = vnMatch;
    const dd = ddRaw.padStart(2, '0');
    const mm = mmRaw.padStart(2, '0');
    const h = hh.padStart(2, '0');
    const normalized = `${yyyy}-${mm}-${dd}T${h}:${mi}:${ss}${HCM_OFFSET}`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return null;
    const p = extractParts(d);
    if (p.year !== yyyy || p.month !== mm || p.day !== dd) return null;
    return d.toISOString();
  }

  // 4. Fallback parse của JS
  const fallback = new Date(raw);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

export function formatHcmDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso ?? '');
  const p = extractParts(d);
  return `${p.hour}:${p.minute} - ${p.day}/${p.month}/${p.year}`;
}

export function formatHcmTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = extractParts(d);
  return `${p.hour}:${p.minute}`;
}

export function formatHcmDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = extractParts(d);
  return `${p.day}/${p.month}/${p.year}`;
}

/**
 * Định dạng mốc đầu/cuối khi lọc filter theo query `from` / `to`.
 * Nếu truyền YYYY-MM-DD (không kèm giờ), `isEnd = true` sẽ lấy tới 23:59:59.999+07:00.
 */
export function parseFilterBoundary(value, isEnd = false) {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const timePart = isEnd ? '23:59:59.999' : '00:00:00.000';
    const d = new Date(`${trimmed}T${timePart}${HCM_OFFSET}`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return parseDueAtToIso(trimmed);
}
