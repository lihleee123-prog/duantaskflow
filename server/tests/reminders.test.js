import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSlotReminder,
  buildSoonReminders,
  isSlotDue,
  mergePushPrefs,
  needsSoonReminder,
} from '../src/services/reminders.js';
import { calendarEnd, eventEnd, isEnded, isEvent, isOverdue } from '../src/utils/taskKind.js';

const vn = (s) => new Date(`${s}:00+07:00`);
let seq = 0;
const task = (due, title, extra = {}) => ({
  id: `t${(seq += 1)}`,
  title,
  description: '',
  due_at: vn(due).toISOString(),
  priority: 'medium',
  status: 'pending',
  ...extra,
});

describe('taskKind', () => {
  it('nhận ra cuộc họp và việc phải làm', () => {
    const events = [
      'PCT Lê Văn Bảo dự Lễ truy điệu',
      'PCTTT Hoàng Nam đối thoại nông dân',
      'Chủ tịch, các PCT dự buổi làm việc',
      'Họp giao ban tuần',
      'Hội nghị tổng kết',
      'Dự họp Ban Chỉ đạo',
      'Tiếp công dân định kỳ',
    ];
    const todos = [
      'Dự thảo báo cáo quý',
      'Dự toán kinh phí lễ hội',
      'Tiếp tục hoàn thiện hồ sơ',
      'Chuẩn bị họp giao ban',
      'Chủ tịch UBND tỉnh giao Sở báo cáo tiến độ',
      '[Đã giao] Họp báo lễ hội',
      'Trực tiếp kiểm tra hồ sơ',
      'Nộp báo cáo',
    ];
    for (const t of events) assert.equal(isEvent(task('2027-01-04T08:00', t)), true, t);
    for (const t of todos) assert.equal(isEvent(task('2027-01-04T08:00', t)), false, t);
  });

  it('người dùng chọn tay thì theo người dùng', () => {
    assert.equal(isEvent(task('2027-01-04T08:00', 'Họp', { kind: 'task' })), false);
    assert.equal(isEvent(task('2027-01-04T08:00', 'Nộp báo cáo', { kind: 'event' })), true);
  });

  it('tính đúng lúc cuộc họp kết thúc', () => {
    const ranged = task('2027-01-04T08:00', 'Họp', { description: 'Thời gian: 08:00 - 11:30 · Sở' });
    assert.equal(eventEnd(ranged), vn('2027-01-04T11:30').getTime());
    assert.equal(calendarEnd(ranged).getTime(), vn('2027-01-04T11:30').getTime());
    assert.equal(eventEnd(task('2027-01-04T08:00', 'Họp')), vn('2027-01-04T10:00').getTime());
    assert.equal(
      eventEnd(task('2026-12-28T17:00', 'PCT A đi công tác đến hết ngày 29/12')),
      vn('2026-12-30T00:00').getTime()
    );
    assert.equal(
      eventEnd(task('2026-12-30T17:00', 'PCT A đi công tác đến hết ngày 02/01')),
      vn('2027-01-03T00:00').getTime()
    );
    assert.equal(
      eventEnd(task('2027-01-02T07:30', 'PCT A trực Lãnh đạo UBND tỉnh')),
      vn('2027-01-03T00:00').getTime()
    );
  });

  it('cuộc họp đã qua không phải là quá hạn', () => {
    const now = vn('2027-01-05T09:00').getTime();
    const meeting = task('2027-01-04T08:00', 'Họp giao ban');
    assert.equal(isOverdue(meeting, now), false);
    assert.equal(isEnded(meeting, now), true);
    assert.equal(isOverdue(task('2027-01-04T08:00', 'Nộp báo cáo'), now), true);
  });
});

describe('khung giờ', () => {
  const slot = mergePushPrefs(null).morning;
  it('gửi đúng giờ, gửi bù trong 90 phút, rồi thôi', () => {
    assert.equal(isSlotDue(slot, vn('2027-01-04T06:59')), false);
    assert.equal(isSlotDue(slot, vn('2027-01-04T07:00')), true);
    assert.equal(isSlotDue(slot, vn('2027-01-04T08:29')), true);
    assert.equal(isSlotDue(slot, vn('2027-01-04T08:30')), false);
    assert.equal(isSlotDue({ on: false, at: '07:00' }, vn('2027-01-04T07:00')), false);
  });

  it('giữ giờ mặc định cho phần chưa cài', () => {
    const p = mergePushPrefs({ noon: { at: '12:30' }, urgent: false });
    assert.deepEqual(p.noon, { on: true, at: '12:30' });
    assert.equal(p.evening.at, '17:00');
    assert.equal(p.urgent, false);
  });
});

describe('nội dung nhắc', () => {
  // 04/01/2027 là thứ Hai
  const tasks = [
    task('2027-01-04T08:00', 'Họp giao ban'),
    task('2027-01-04T14:00', 'Họp lễ hội'),
    task('2027-01-04T17:00', 'Nộp báo cáo'),
    task('2027-01-04T17:00', 'Trả lời công văn', { priority: 'urgent' }),
    task('2027-01-04T10:00', 'Ký hồ sơ', { status: 'done' }),
    task('2027-01-02T17:00', 'Việc cũ', { assignee: 'Chị Hoa' }),
    task('2027-01-05T09:00', 'Họp Sở'),
  ];

  it('sáng: lịch + việc trong ngày, mục khẩn lên đầu', () => {
    const r = buildSlotReminder('morning', tasks, vn('2027-01-04T07:00'));
    assert.equal(r.title, '☀️ Hôm nay có 2 lịch, 2 việc');
    assert.ok(r.body.startsWith('🔴 17:00 Trả lời công văn\n08:00 Họp giao ban'), r.body);
    assert.ok(r.body.includes('…và 1 mục khác'));
    assert.ok(r.body.includes('⚠ 1 việc quá hạn'));
    assert.ok(r.body.includes('👤 1 việc bạn đã giao chưa xong: Chị Hoa'), r.body);
  });

  it('việc đã giao: ghi rõ giao cho ai', () => {
    const given = [
      task('2027-01-04T17:00', '[Đã giao] (Số 12/UBND ngày 27/10/2026) V/v kiểm kê kho sách', { assignee: 'Lê Văn Chín' }),
      task('2027-01-02T17:00', '[Đã giao] Lập danh mục', { assignee: 'Lê Văn Chín' }),
      task('2027-01-02T17:00', '[Đã giao] Tổng hợp số liệu', { description: 'Người giao: An · Người thực hiện: Trần Thị B · Tình trạng: Chưa xong' }),
      task('2027-01-02T17:00', '[Đã giao] Việc không rõ người'),
    ];
    const r = buildSlotReminder('morning', given, vn('2027-01-04T07:00'));
    assert.ok(r.body.includes('17:00 V/v kiểm kê kho sách (giao Lê Văn Chín)'), r.body);
    assert.ok(r.body.includes('👤 4 việc bạn đã giao chưa xong: Lê Văn Chín (2), Trần Thị B'), r.body);
    const soon = buildSoonReminders(given.slice(0, 1), vn('2027-01-04T16:40'))[0];
    assert.ok(soon.body.startsWith('Việc đã giao cho Lê Văn Chín, hạn 17:00'), soon.body);
    const mine = task('2027-01-04T17:00', 'Nộp báo cáo', { description: 'Người thực hiện: Tôi' });
    assert.ok(!buildSlotReminder('morning', [mine], vn('2027-01-04T07:00')).body.includes('giao'));
  });

  it('trưa: bỏ cuộc họp đã qua', () => {
    const r = buildSlotReminder('noon', tasks, vn('2027-01-04T13:00'));
    assert.equal(r.title, '🕐 Chiều nay còn 2 việc chưa xong, 1 lịch');
    assert.ok(!r.body.includes('Họp giao ban'));
  });

  it('cuối ngày: còn việc, và báo trước ngày mai', () => {
    const r = buildSlotReminder('evening', tasks, vn('2027-01-04T17:00'));
    assert.equal(r.title, '🌙 Bạn xong hết việc hôm nay chưa? Còn 2/3');
    assert.ok(r.body.endsWith('📅 Ngày mai: 1 lịch, sớm nhất 09:00 Họp Sở'), r.body);
  });

  it('cuối ngày: xong hết thì khen', () => {
    const done = tasks.slice(0, 5).map((t) => ({ ...t, status: 'done' }));
    const r = buildSlotReminder('evening', done, vn('2027-01-04T17:00'));
    assert.equal(r.title, '🎉 Bạn đã xong cả 3 việc hôm nay');
  });

  it('thứ Sáu nhìn tới thứ Hai', () => {
    const r = buildSlotReminder('evening', tasks.slice(0, 1), vn('2027-01-01T17:00'));
    assert.ok(r.body.includes('📅 Thứ Hai: 1 lịch'), r.body);
  });

  it('không có gì thì im lặng; cuối tuần không nhắc việc cũ', () => {
    const old = [task('2027-01-01T17:00', 'Việc cũ')];
    for (const s of ['morning', 'noon', 'evening']) {
      assert.equal(buildSlotReminder(s, [], vn('2027-01-04T12:00')), null);
      assert.equal(buildSlotReminder(s, old, vn('2027-01-03T12:00')), null);
      assert.ok(buildSlotReminder(s, old, vn('2027-01-04T12:00')).title.includes('1 việc quá hạn'));
    }
  });
});

describe('nhắc trước 30 phút', () => {
  const now = vn('2027-01-04T07:42');
  it('lỡ lượt quét vẫn nhắc, không nhắc trùng, đổi giờ thì nhắc lại', () => {
    const t = task('2027-01-04T08:00', 'Họp');
    assert.equal(needsSoonReminder(t, now), true);
    assert.equal(needsSoonReminder(t, vn('2027-01-04T07:29')), false);
    assert.equal(needsSoonReminder(t, vn('2027-01-04T08:00')), false);
    const sent = { ...t, push_notified_at: vn('2027-01-04T07:30').toISOString() };
    assert.equal(needsSoonReminder(sent, now), false);
    const moved = { ...sent, due_at: vn('2027-01-04T14:00').toISOString() };
    assert.equal(needsSoonReminder(moved, vn('2027-01-04T13:30')), true);
  });

  it('ghi đúng số phút còn lại; từ 3 mục thì gộp', () => {
    const many = ['A', 'B', 'C'].map((n) => task('2027-01-04T08:00', `Nộp ${n}`));
    assert.equal(buildSoonReminders(many.slice(0, 1), now)[0].title, '⏰ Còn 18 phút: Nộp A');
    const grouped = buildSoonReminders(many, now);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].title, '⏰ 3 mục trong 30 phút tới');
    assert.equal(grouped[0].taskIds.length, 3);
  });
});
