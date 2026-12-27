import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildGoogleCalendarWebLink, createSignedOAuthState, verifySignedOAuthState } from '../src/services/googleCalendar.js';
import { renderDigestHtml } from '../src/services/mailer.js';
import { resolveExternalId } from '../src/utils/hash.js';
import { buildTaskIcs } from '../src/utils/ics.js';
import { getHcmDayBounds, parseDueAtToIso, parseFilterBoundary } from '../src/utils/timezone.js';
import { syncTaskSchema, updateTaskSchema } from '../src/validators/taskSchemas.js';

describe('timezone utils (Asia/Ho_Chi_Minh)', () => {
  it('parses local Vietnam datetime without offset as +07:00', () => {
    const iso = parseDueAtToIso('2026-12-27 15:30');
    assert.equal(iso, '2026-12-27T08:30:00.000Z');
  });

  it('parses DD/MM/YYYY HH:mm format in UTC+7', () => {
    const iso = parseDueAtToIso('27/12/2026 07:30');
    assert.equal(iso, '2026-12-27T00:30:00.000Z');
  });

  it('rejects impossible calendar dates', () => {
    assert.equal(parseDueAtToIso('2026-02-31 10:00'), null);
    assert.equal(parseDueAtToIso('31/04/2026 09:00'), null);
  });

  it('computes exact HCM day bounds', () => {
    const ref = new Date('2026-12-27T18:00:00.000Z'); // 01:00 on 2026-12-28 in HCM
    const bounds = getHcmDayBounds(ref);
    assert.equal(bounds.dateKey, '2026-12-28');
    assert.equal(bounds.dateLabel, '28/12/2026');
    assert.equal(bounds.startIso, '2026-12-27T17:00:00.000Z');
    assert.equal(bounds.endIso, '2026-12-28T16:59:59.999Z');
  });

  it('parses filter date boundaries properly', () => {
    assert.equal(parseFilterBoundary('2026-12-27', false), '2026-12-26T17:00:00.000Z');
    assert.equal(parseFilterBoundary('2026-12-27', true), '2026-12-27T16:59:59.999Z');
  });
});

describe('deduplication hash', () => {
  it('generates identical SHA-256 hash for same normalized title and due_at', () => {
    const h1 = resolveExternalId({
      title: '  Nộp báo cáo   tháng 12 ',
      due_at: '2026-12-27T15:00:00+07:00',
    });
    const h2 = resolveExternalId({
      title: 'nộp báo cáo tháng 12',
      due_at: '2026-12-27T08:00:00.000Z',
    });
    assert.equal(h1, h2);
    assert.match(h1, /^[a-f0-9]{64}$/);
  });

  it('preserves explicit external_id', () => {
    const id = resolveExternalId({
      external_id: '  CRM-1042  ',
      title: 'Any',
      due_at: '2026-12-27T08:00:00.000Z',
    });
    assert.equal(id, 'CRM-1042');
  });
});

describe('zod schemas', () => {
  it('validates sync task payload and defaults priority/status', () => {
    const result = syncTaskSchema.parse({
      title: 'Họp sprint planning',
      due_at: '28/12/2026 09:00',
      source_url: 'https://portal.example.com/tasks/1',
    });
    assert.equal(result.priority, 'medium');
    assert.equal(result.status, 'pending');
    assert.equal(result.due_at, '2026-12-28T02:00:00.000Z');
  });

  it('rejects non-http source_url', () => {
    assert.throws(() =>
      syncTaskSchema.parse({
        title: 'XSS test',
        due_at: '2026-12-28 09:00',
        source_url: 'javascript:alert(1)',
      })
    );
  });

  it('rejects empty update body', () => {
    assert.throws(() => updateTaskSchema.parse({}));
  });
});

describe('ics generator', () => {
  it('produces valid RFC 5545 calendar content with escalated VALARMs for urgent tasks', () => {
    const { filename, content } = buildTaskIcs({
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Nộp đồ án; kiểm tra, tổng kết',
      description: 'Dòng 1\nDòng 2',
      source_url: 'https://example.com/task/99',
      due_at: '2026-12-28T02:00:00.000Z',
      priority: 'urgent',
      status: 'pending',
    });
    assert.equal(filename, 'taskflow-nop-do-an-kiem-tra-tong-ket.ics');
    assert.ok(content.includes('BEGIN:VCALENDAR'));
    assert.ok(content.includes('BEGIN:VEVENT'));
    assert.ok(content.includes('TRIGGER:-P1D'));
    assert.ok(content.includes('TRIGGER:-PT2H'));
    assert.ok(content.includes('TRIGGER:-PT30M'));
    assert.ok(content.includes('TRIGGER:-PT10M'));
    assert.ok(content.includes('DTSTART:20261228T020000Z'));
    assert.ok(content.includes('END:VCALENDAR'));
    assert.ok(content.includes('\\;'));
    assert.ok(content.includes('\\,'));
  });
});

describe('google calendar helpers & mailer', () => {
  it('signs and verifies OAuth state safely', () => {
    const state = createSignedOAuthState('user-abc-123');
    assert.equal(verifySignedOAuthState(state), 'user-abc-123');
    assert.equal(verifySignedOAuthState(state + 'tampered'), null);
  });

  it('builds Google Calendar web link', () => {
    const url = buildGoogleCalendarWebLink({
      title: 'Review PR',
      description: 'PR #42',
      source_url: 'https://github.com/org/repo/pull/42',
      due_at: '2026-12-28T02:00:00.000Z',
    });
    assert.ok(url.startsWith('https://calendar.google.com/calendar/render?'));
    assert.ok(url.includes('ctz=Asia%2FHo_Chi_Minh'));
  });

  it('escapes HTML safely in email digest', () => {
    const html = renderDigestHtml({
      user: { full_name: 'An <script>' },
      dateLabel: '28/12/2026',
      tasks: [
        {
          title: 'Task <b>XSS</b>',
          description: 'Desc',
          due_at: '2026-12-28T02:00:00.000Z',
          priority: 'high',
          status: 'pending',
          source_url: 'https://example.com',
        },
      ],
    });
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(html.includes('&lt;b&gt;XSS&lt;/b&gt;'));
  });
});
