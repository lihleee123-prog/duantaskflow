import path from 'node:path';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { AppError } from '../middleware/errorHandler.js';
import { parseDueAtToIso } from '../utils/timezone.js';

export const ALLOWED_IMPORT_EXTENSIONS = new Set(['.xlsx', '.xls', '.csv', '.docx']);
export const MAX_IMPORT_ROWS = 200;

function stripAccents(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeHeader(value) {
  return stripAccents(value).replace(/[^a-z0-9]+/g, ' ').trim();
}

const HEADER_ALIASES = {
  external_id: ['external id', 'ma', 'ma cong viec', 'ma task', 'id', 'code'],
  title: [
    'title',
    'task',
    'name',
    'subject',
    'tieu de',
    'ten cong viec',
    'cong viec',
    'ten task',
    'dau viec',
    'noi dung cong viec',
    'noi dung',
  ],
  due_at: [
    'due at',
    'due date',
    'deadline',
    'due',
    'date',
    'han chot',
    'han',
    'thoi han',
    'ngay het han',
    'ngay han',
    'ngay den han',
    'han hoan thanh',
    'ngay gio',
  ],
  description: [
    'description',
    'desc',
    'note',
    'notes',
    'detail',
    'details',
    'mo ta',
    'ghi chu',
    'chi tiet',
    'dien giai',
  ],
  priority: [
    'priority',
    'muc do uu tien',
    'do uu tien',
    'uu tien',
    'muc do',
  ],
  status: ['status', 'trang thai', 'tinh trang', 'tien do'],
  source_url: ['source url', 'source', 'url', 'link', 'nguon', 'duong dan'],
};

function mapHeaderToField(headerText) {
  const norm = normalizeHeader(headerText);
  if (!norm) return null;

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(norm)) return field;
  }
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.some((alias) => alias.length >= 3 && norm.includes(alias))) {
      return field;
    }
  }
  return null;
}

function normalizePriority(raw) {
  const norm = stripAccents(raw);
  if (!norm) return 'medium';
  if (/(urgent|hoa toc|khan cap|khan|p0|p1|rat gap|ngay lap tuc)/.test(norm)) return 'urgent';
  if (/(high|cao|gap|p2|quan trong)/.test(norm)) return 'high';
  if (/(low|thap|nhe|p4|de sau)/.test(norm)) return 'low';
  return 'medium';
}

function normalizeStatus(raw) {
  const norm = stripAccents(raw);
  if (!norm) return 'pending';
  if (/(done|completed|finish|xong|hoan thanh|da xong)/.test(norm)) return 'done';
  if (/(in progress|in_progress|doing|dang lam|dang thuc hien|processing)/.test(norm)) {
    return 'in_progress';
  }
  return 'pending';
}

function normalizeUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

/**
 * Chuyển ô ngày từ Excel/CSV (Date object, serial number hoặc string) về ISO UTC.
 * Lưu ý: cellDates=true tạo Date theo timezone local tiến trình (đã ép Asia/Ho_Chi_Minh).
 */
function parseCellDueAt(value) {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // SheetJS đôi khi tạo Date ở 00:00:00 (cột chỉ có ngày) — giữ nguyên ngày theo local/UTC+7
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    const hh = String(value.getHours()).padStart(2, '0');
    const mi = String(value.getMinutes()).padStart(2, '0');
    const timeStr = hh === '00' && mi === '00' ? '17:00' : `${hh}:${mi}`;
    return parseDueAtToIso(`${y}-${m}-${d} ${timeStr}`);
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    // Excel serial date
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    const y = String(parsed.y).padStart(4, '0');
    const m = String(parsed.m).padStart(2, '0');
    const d = String(parsed.d).padStart(2, '0');
    const hh = parsed.H ? String(parsed.H).padStart(2, '0') : '17';
    const mi = parsed.M ? String(parsed.M).padStart(2, '0') : '00';
    return parseDueAtToIso(`${y}-${m}-${d} ${hh}:${mi}`);
  }

  return parseDueAtToIso(String(value).trim());
}

/**
 * Chuyển mảng 2D (row 0 là header) thành danh sách task preview + cảnh báo.
 */
function rowsMatrixToPreview(matrix, sourceLabel) {
  const nonEmptyRows = matrix.filter(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
  );

  if (nonEmptyRows.length === 0) {
    return { items: [], warnings: [`${sourceLabel} không có dữ liệu.`] };
  }

  const headerRow = nonEmptyRows[0];
  const columnMap = headerRow.map((cell) => mapHeaderToField(cell));
  const hasRecognizedHeader = columnMap.some(Boolean);

  const warnings = [];
  let dataRows = nonEmptyRows.slice(1);
  let startRowNumber = 2;

  // Nếu không nhận diện được dòng header, fallback theo thứ tự cột chuẩn:
  // [Tiêu đề, Hạn chót, Ưu tiên, Mô tả, Trạng thái, Link nguồn]
  const effectiveMap = hasRecognizedHeader
    ? columnMap
    : ['title', 'due_at', 'priority', 'description', 'status', 'source_url'];

  if (!hasRecognizedHeader) {
    dataRows = nonEmptyRows;
    startRowNumber = 1;
    warnings.push(
      'Không nhận diện được dòng tiêu đề cột rõ ràng — đang đọc theo thứ tự mặc định: Tiêu đề | Hạn chót | Ưu tiên | Mô tả | Trạng thái | Nguồn.'
    );
  }

  const items = [];
  if (dataRows.length > MAX_IMPORT_ROWS) {
    warnings.push(
      `File có ${dataRows.length} dòng — hệ thống chỉ lấy tối đa ${MAX_IMPORT_ROWS} dòng đầu tiên.`
    );
  }

  for (let i = 0; i < Math.min(dataRows.length, MAX_IMPORT_ROWS); i += 1) {
    const row = dataRows[i];
    const rowNum = startRowNumber + i;
    const raw = {};

    effectiveMap.forEach((field, colIdx) => {
      if (!field) return;
      const val = row[colIdx];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        raw[field] = raw[field] !== undefined ? `${raw[field]} ${String(val).trim()}` : val;
      }
    });

    const title = String(raw.title ?? '').trim().slice(0, 300);
    if (!title) {
      warnings.push(`Dòng ${rowNum}: Thiếu tiêu đề công việc (đã bỏ qua).`);
      continue;
    }

    const dueIso = parseCellDueAt(raw.due_at);
    if (raw.due_at !== undefined && !dueIso) {
      warnings.push(
        `Dòng ${rowNum} ("${title.slice(0, 40)}"): Không đọc được ngày hạn "${String(
          raw.due_at
        ).trim()}", vui lòng chọn lại.`
      );
    }

    items.push({
      rowNumber: rowNum,
      external_id: raw.external_id ? String(raw.external_id).trim().slice(0, 255) : undefined,
      title,
      description: String(raw.description ?? '').trim().slice(0, 5000),
      due_at: dueIso,
      due_at_raw: raw.due_at !== undefined ? String(raw.due_at).trim() : '',
      priority: normalizePriority(raw.priority),
      status: normalizeStatus(raw.status),
      source_url: normalizeUrl(raw.source_url),
      selected: Boolean(title && dueIso),
      needsDueDate: !dueIso,
    });
  }

  return { items, warnings };
}

function decodeHtmlEntities(str) {
  return String(str ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function stripHtmlTags(html) {
  return decodeHtmlEntities(
    String(html ?? '')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/p>\s*<p[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTablesFromHtml(html) {
  const tables = [];
  const tableMatches = html.match(/<table[\s\S]*?<\/table>/gi) || [];

  for (const tableHtml of tableMatches) {
    const rows = [];
    const rowMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    for (const rowHtml of rowMatches) {
      const cells = [];
      const cellMatches = rowHtml.match(/<(?:td|th)[^>]*>[\s\S]*?<\/(?:td|th)>/gi) || [];
      for (const cellHtml of cellMatches) {
        cells.push(stripHtmlTags(cellHtml));
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length > 0) tables.push(rows);
  }
  return tables;
}

/**
 * Tách 1 dòng văn bản tự do trong file Word thành item công việc.
 * Hỗ trợ:
 *   - "Tiêu đề | 28/12/2026 15:00 | cao | ghi chú"
 *   - "[Cao] Tiêu đề - Hạn: 28/12/2026 15:00"
 *   - "1. Tiêu đề 29/12/2026"
 */
function parseWordTextLines(rawText) {
  const lines = String(rawText ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•–+]|\d+[.)])\s+/, '').trim())
    .filter((l) => l.length >= 2);

  const items = [];
  const warnings = [];

  if (lines.length > MAX_IMPORT_ROWS) {
    warnings.push(
      `Tài liệu có ${lines.length} dòng — hệ thống chỉ đọc tối đa ${MAX_IMPORT_ROWS} dòng đầu tiên.`
    );
  }

  for (let i = 0; i < Math.min(lines.length, MAX_IMPORT_ROWS); i += 1) {
    const line = lines[i];

    // Bỏ qua dòng hướng dẫn/tiêu đề cột rõ ràng
    if (/^(tiêu đề|tieu de|title)\s*\|/i.test(line)) continue;

    // Ưu tiên format phân cách bằng dấu "|"
    if (line.includes('|')) {
      const parts = line.split('|').map((p) => p.trim());
      const title = (parts[0] || '').slice(0, 300);
      if (!title) continue;
      const dueRaw = parts[1] || '';
      const dueIso = parseDueAtToIso(dueRaw);
      const priority = normalizePriority(parts[2] || '');
      const description = (parts[3] || '').slice(0, 5000);
      const sourceUrl = normalizeUrl(parts[4] || '');

      if (dueRaw && !dueIso) {
        warnings.push(`Dòng ${i + 1}: Không đọc được ngày "${dueRaw}".`);
      }

      items.push({
        rowNumber: i + 1,
        title,
        description,
        due_at: dueIso,
        due_at_raw: dueRaw,
        priority,
        status: 'pending',
        source_url: sourceUrl,
        selected: Boolean(dueIso),
        needsDueDate: !dueIso,
      });
      continue;
    }

    // Format dòng tự do: tìm ngày DD/MM/YYYY (HH:mm)? hoặc YYYY-MM-DD (HH:mm)?
    const dateRegex =
      /\b(\d{1,2}[/-]\d{1,2}[/-]\d{4}(?:[\s,T]+\d{1,2}:\d{2})?|\d{4}-\d{2}-\d{2}(?:[\sT]+\d{1,2}:\d{2})?)\b/;
    const dateMatch = line.match(dateRegex);
    const dueRaw = dateMatch ? dateMatch[1] : '';
    const dueIso = dueRaw ? parseDueAtToIso(dueRaw) : null;

    // Tách tag ưu tiên dạng [Hỏa tốc] / [Cao] / (Urgent) / ưu tiên cao
    let priority = 'medium';
    let cleanedTitle = line;
    const bracketPriority = cleanedTitle.match(
      /^\s*[\[(]\s*(hỏa tốc|hoa toc|khẩn cấp|khan cap|khẩn|khan|urgent|cao|thấp|thap|bình thường|binh thuong|trung bình|trung binh|high|medium|low|gấp|gap)\s*[\])]\s*/i
    );
    if (bracketPriority) {
      priority = normalizePriority(bracketPriority[1]);
      cleanedTitle = cleanedTitle.slice(bracketPriority[0].length);
    } else if (/(?:\|\s*|[-–]\s*|\bưu tiên\s*[: ]*)(hỏa tốc|khẩn cấp|khẩn|urgent)\b/i.test(cleanedTitle)) {
      priority = 'urgent';
    } else if (/(?:\|\s*|[-–]\s*|\bưu tiên\s*[: ]*)(cao|high|gấp)\b/i.test(cleanedTitle)) {
      priority = 'high';
    } else if (/(?:\|\s*|[-–]\s*|\bưu tiên\s*[: ]*)(thấp|low)\b/i.test(cleanedTitle)) {
      priority = 'low';
    }

    // Loại phần "Hạn: <date>" khỏi tiêu đề để tiêu đề gọn gàng
    if (dateMatch) {
      cleanedTitle = cleanedTitle
        .replace(new RegExp(`[-–,\\s]*(?:hạn(?:\\s*chót)?|deadline|due)?\\s*[:：]?\\s*${dateMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), ' ')
        .trim();
    }
    cleanedTitle = cleanedTitle
      .replace(/[-–,\s]*(?:ưu tiên|priority)\s*[:：]?\s*(?:cao|trung bình|thấp|high|medium|low)\b/gi, '')
      .replace(/^[-–|:;,\s]+|[-–|:;,\s]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 300);

    if (!cleanedTitle) continue;

    items.push({
      rowNumber: i + 1,
      title: cleanedTitle,
      description: '',
      due_at: dueIso,
      due_at_raw: dueRaw,
      priority,
      status: 'pending',
      source_url: null,
      selected: Boolean(dueIso),
      needsDueDate: !dueIso,
    });
  }

  if (items.length === 0) {
    warnings.push(
      'Không tìm thấy dòng công việc hợp lệ trong file Word. Hãy dùng bảng (Table) hoặc định dạng: Tiêu đề | DD/MM/YYYY HH:mm | cao | ghi chú.'
    );
  }

  return { items, warnings };
}

export async function parseSpreadsheetBuffer(buffer, originalName) {
  let workbook;
  const isCsv = path.extname(originalName || '').toLowerCase() === '.csv';
  try {
    workbook = isCsv
      ? XLSX.read(buffer.toString('utf8').replace(/^\uFEFF/, ''), {
          type: 'string',
          cellDates: true,
        })
      : XLSX.read(buffer, { type: 'buffer', cellDates: true });
  } catch {
    throw new AppError('Không thể đọc file Excel/CSV. File có thể bị hỏng hoặc đặt mật khẩu.', 400);
  }

  const firstSheetName = workbook.SheetNames?.[0];
  if (!firstSheetName) {
    throw new AppError('File Excel không có sheet dữ liệu nào.', 400);
  }

  const sheet = workbook.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: false });
  const { items, warnings } = rowsMatrixToPreview(matrix, `Sheet "${firstSheetName}"`);

  return {
    filename: originalName,
    fileType: path.extname(originalName).toLowerCase().replace('.', '') || 'xlsx',
    sheetName: firstSheetName,
    totalRows: items.length,
    items,
    warnings,
  };
}

export async function parseDocxBuffer(buffer, originalName) {
  let htmlResult;
  let textResult;
  try {
    [htmlResult, textResult] = await Promise.all([
      mammoth.convertToHtml({ buffer }),
      mammoth.extractRawText({ buffer }),
    ]);
  } catch {
    throw new AppError('Không thể đọc file Word (.docx). Hãy kiểm tra định dạng file.', 400);
  }

  const tables = extractTablesFromHtml(htmlResult.value || '');
  if (tables.length > 0) {
    const items = [];
    const warnings = [];
    tables.forEach((matrix, idx) => {
      const parsed = rowsMatrixToPreview(matrix, `Bảng ${idx + 1}`);
      items.push(...parsed.items);
      warnings.push(...parsed.warnings);
    });

    return {
      filename: originalName,
      fileType: 'docx-table',
      totalRows: items.length,
      items: items.slice(0, MAX_IMPORT_ROWS),
      warnings,
    };
  }

  const { items, warnings } = parseWordTextLines(textResult.value || '');
  return {
    filename: originalName,
    fileType: 'docx-text',
    totalRows: items.length,
    items,
    warnings,
  };
}

export async function parseUploadedTaskFile(file) {
  if (!file || !file.buffer) {
    throw new AppError('Vui lòng chọn file Excel (.xlsx, .xls, .csv) hoặc Word (.docx).', 400);
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_IMPORT_EXTENSIONS.has(ext)) {
    throw new AppError(
      `Định dạng "${ext || 'không rõ'}" chưa được hỗ trợ. Chỉ chấp nhận: .xlsx, .xls, .csv, .docx.`,
      400
    );
  }

  if (ext === '.docx') {
    return parseDocxBuffer(file.buffer, file.originalname);
  }
  return parseSpreadsheetBuffer(file.buffer, file.originalname);
}

/**
 * Tạo file Excel mẫu (.xlsx) chuẩn tiếng Việt để người dùng tải về điền nhanh.
 */
export function buildExcelTemplateBuffer() {
  const rows = [
    ['Tiêu đề', 'Hạn chót', 'Ưu tiên', 'Mô tả', 'Trạng thái', 'Nguồn'],
    [
      'Hoàn thành báo cáo tháng 12',
      '28/12/2026 16:00',
      'Cao',
      'Tổng hợp KPI phòng ban và gửi bản PDF.',
      'Chờ làm',
      'https://example.com/tasks/1',
    ],
    [
      'Họp rà soát tiến độ tuần',
      '29/12/2026 09:30',
      'Trung bình',
      'Chuẩn bị slide demo và danh sách blocker.',
      'Đang làm',
      '',
    ],
    [
      'Cập nhật tài liệu nội bộ',
      '30/12/2026 17:00',
      'Thấp',
      'Bổ sung hướng dẫn sử dụng mới.',
      'Chờ làm',
      '',
    ],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 32 },
    { wch: 18 },
    { wch: 12 },
    { wch: 42 },
    { wch: 12 },
    { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'LichTrinh');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
