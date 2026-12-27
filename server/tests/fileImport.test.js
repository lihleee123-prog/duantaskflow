import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import {
  buildExcelTemplateBuffer,
  parseSpreadsheetBuffer,
  parseUploadedTaskFile,
} from '../src/services/fileImport.js';

describe('fileImport service (Excel/CSV/Word)', () => {
  it('generates and parses back the Vietnamese Excel template cleanly', async () => {
    const buffer = buildExcelTemplateBuffer();
    assert.ok(Buffer.isBuffer(buffer) && buffer.length > 0);

    const parsed = await parseSpreadsheetBuffer(buffer, 'mau-lich-trinh-taskflow.xlsx');
    assert.equal(parsed.totalRows, 3);
    assert.equal(parsed.items[0].title, 'Hoàn thành báo cáo tháng 12');
    assert.equal(parsed.items[0].priority, 'high');
    assert.equal(parsed.items[0].due_at, '2026-12-28T09:00:00.000Z');
    assert.equal(parsed.items[0].selected, true);

    assert.equal(parsed.items[1].status, 'in_progress');
    assert.equal(parsed.items[1].priority, 'medium');
    assert.equal(parsed.items[2].priority, 'low');
  });

  it('parses CSV with English headers and handles invalid date row gracefully', async () => {
    const csv = [
      'Title,Deadline,Priority,Description',
      'Review PR #42,29/12/2026 10:30,high,Check auth middleware',
      'Task bad date,not-a-date,low,Needs manual fix',
    ].join('\n');

    const parsed = await parseSpreadsheetBuffer(Buffer.from(csv, 'utf8'), 'tasks.csv');
    assert.equal(parsed.totalRows, 2);
    assert.equal(parsed.items[0].due_at, '2026-12-29T03:30:00.000Z');
    assert.equal(parsed.items[0].selected, true);

    assert.equal(parsed.items[1].due_at, null);
    assert.equal(parsed.items[1].needsDueDate, true);
    assert.equal(parsed.items[1].selected, false);
    assert.ok(parsed.warnings.length >= 1);
  });

  it('parses Excel Date objects and maps urgent/high keywords cleanly', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Công việc', 'Hạn', 'Mức độ'],
      ['Xử lý sự cố VIP', '2026-12-30 14:00', 'Hỏa tốc'],
      ['Họp khách hàng', '2026-12-30 16:00', 'Gấp'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    const parsed = await parseSpreadsheetBuffer(buf, 'lich.xlsx');
    assert.equal(parsed.totalRows, 2);
    assert.equal(parsed.items[0].priority, 'urgent');
    assert.equal(parsed.items[0].due_at, '2026-12-30T07:00:00.000Z');
    assert.equal(parsed.items[1].priority, 'high');
  });

  it('rejects unsupported file extensions', async () => {
    await assert.rejects(
      () =>
        parseUploadedTaskFile({
          originalname: 'malicious.exe',
          buffer: Buffer.from('MZ'),
        }),
      /chưa được hỗ trợ/
    );
  });
});
