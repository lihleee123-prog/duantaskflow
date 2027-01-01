import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { getSupabaseAdmin } from '../config/supabase.js';
import { calendarEnd } from '../utils/taskKind.js';
import { HCM_TIMEZONE } from '../utils/timezone.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/calendar.events'];

const STATE_TTL_MS = 10 * 60 * 1000;

export function isGoogleOAuthConfigured() {
  return env.isGoogleConfigured;
}

function getStateSecret() {
  return env.OAUTH_STATE_SECRET || env.GOOGLE_CLIENT_SECRET || 'taskflow-local-oauth-state-key';
}

/**
 * Tạo OAuth state có ký HMAC-SHA256 để chống CSRF trên callback.
 */
export function createSignedOAuthState(userId) {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Date.now() + STATE_TTL_MS }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getStateSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedOAuthState(state) {
  if (!state || typeof state !== 'string') return null;
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;

  const expected = crypto
    .createHmac('sha256', getStateSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.uid || !data?.exp || Date.now() > data.exp) return null;
    return data.uid;
  } catch {
    return null;
  }
}

export function buildGoogleAuthUrl(userId) {
  if (!isGoogleOAuthConfigured()) {
    return null;
  }

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    scope: GOOGLE_SCOPES.join(' '),
    state: createSignedOAuthState(userId),
  });

  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export async function exchangeCodeForTokens(code) {
  if (!isGoogleOAuthConfigured()) {
    throw new Error('Google OAuth chưa được cấu hình trên server.');
  }

  const body = new URLSearchParams({
    code,
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error_description || data.error || 'Lỗi đổi mã Google OAuth.');
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    scope: data.scope,
    token_type: data.token_type,
    expiry_date: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
}

async function getValidAccessToken(user) {
  const tokens = user?.google_calendar_tokens;
  if (!isGoogleOAuthConfigured() || !tokens?.access_token) {
    return null;
  }

  // Còn hạn > 60 giây thì dùng luôn
  if (tokens.expiry_date && Date.now() < Number(tokens.expiry_date) - 60_000) {
    return tokens.access_token;
  }

  if (!tokens.refresh_token) {
    return null;
  }

  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    refresh_token: tokens.refresh_token,
    grant_type: 'refresh_token',
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    console.warn(`[GoogleCalendar] Làm mới token thất bại cho user ${user.id}:`, data.error || res.status);
    return null;
  }

  const updatedTokens = {
    ...tokens,
    access_token: data.access_token,
    refresh_token: data.refresh_token || tokens.refresh_token,
    expiry_date: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };

  try {
    const supabase = getSupabaseAdmin();
    await supabase
      .from('users')
      .update({ google_calendar_tokens: updatedTokens })
      .eq('id', user.id);
    user.google_calendar_tokens = updatedTokens;
  } catch (err) {
    console.warn('[GoogleCalendar] Không thể lưu token đã làm mới:', err.message);
  }

  return updatedTokens.access_token;
}

function buildEventPayload(task) {
  const start = new Date(task.due_at);
  const end = calendarEnd(task);
  const priorityLabels = {
    urgent: 'Hỏa tốc',
    high: 'Cao',
    medium: 'Bình thường',
    low: 'Thấp',
  };
  const colorMap = {
    urgent: '11', // Tomato Red
    high: '6',    // Tangerine Orange
    medium: '5',  // Banana Yellow
    low: '10',    // Basil Green
  };
  const reminderOverrides =
    task.priority === 'urgent'
      ? [
          { method: 'popup', minutes: 1440 },
          { method: 'popup', minutes: 120 },
          { method: 'popup', minutes: 30 },
          { method: 'popup', minutes: 10 },
        ]
      : [
          { method: 'popup', minutes: 1440 },
          { method: 'popup', minutes: 30 },
        ];

  const descParts = [];
  if (task.description) descParts.push(task.description);
  descParts.push(`Ưu tiên: ${priorityLabels[task.priority] || task.priority}`);
  if (task.source_url) descParts.push(`Nguồn: ${task.source_url}`);

  return {
    summary:
      task.status === 'done'
        ? `[Xong] ${task.title}`
        : task.priority === 'urgent'
        ? `[HỎA TỐC] ${task.title}`
        : task.title,
    description: descParts.join('\n'),
    colorId: colorMap[task.priority] || '5',
    start: {
      dateTime: start.toISOString(),
      timeZone: HCM_TIMEZONE,
    },
    end: {
      dateTime: end.toISOString(),
      timeZone: HCM_TIMEZONE,
    },
    reminders: {
      useDefault: false,
      overrides: reminderOverrides,
    },
  };
}

/**
 * Tạo hoặc cập nhật event trên Google Calendar của người dùng.
 * An toàn: không throw nếu chưa cấu hình OAuth hoặc chưa kết nối.
 */
export async function upsertGoogleEvent(user, task) {
  if (!isGoogleOAuthConfigured()) {
    return { synced: false, reason: 'not_configured', eventId: task.google_event_id || null };
  }

  if (!user?.google_calendar_tokens) {
    return { synced: false, reason: 'not_connected', eventId: task.google_event_id || null };
  }

  try {
    const accessToken = await getValidAccessToken(user);
    if (!accessToken) {
      return { synced: false, reason: 'token_unavailable', eventId: task.google_event_id || null };
    }

    const payload = buildEventPayload(task);
    const hasExisting = Boolean(task.google_event_id);
    const endpoint = hasExisting
      ? `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(task.google_event_id)}`
      : `${GOOGLE_CALENDAR_API}/calendars/primary/events`;

    const res = await fetch(endpoint, {
      method: hasExisting ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    // Nếu event cũ đã bị xóa thủ công trên Google Calendar -> tạo mới lại
    if (hasExisting && (res.status === 404 || res.status === 410)) {
      const retryRes = await fetch(`${GOOGLE_CALENDAR_API}/calendars/primary/events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!retryRes.ok) {
        const errData = await retryRes.json().catch(() => ({}));
        console.warn('[GoogleCalendar] Tạo lại event thất bại:', errData.error?.message || retryRes.status);
        return { synced: false, reason: 'api_error', eventId: null };
      }
      const created = await retryRes.json();
      return { synced: true, eventId: created.id || null };
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      console.warn('[GoogleCalendar] Sync event thất bại:', errData.error?.message || res.status);
      return { synced: false, reason: 'api_error', eventId: task.google_event_id || null };
    }

    const data = await res.json();
    return { synced: true, eventId: data.id || task.google_event_id || null };
  } catch (err) {
    console.warn('[GoogleCalendar] Ngoại lệ khi sync event:', err.message);
    return { synced: false, reason: 'exception', eventId: task.google_event_id || null };
  }
}

/**
 * Xóa event trên Google Calendar (an toàn, không chặn xóa task trong DB nếu lỗi mạng).
 */
export async function deleteGoogleEvent(user, googleEventId) {
  if (!googleEventId) return { deleted: false, reason: 'no_event_id' };
  if (!isGoogleOAuthConfigured()) return { deleted: false, reason: 'not_configured' };
  if (!user?.google_calendar_tokens) return { deleted: false, reason: 'not_connected' };

  try {
    const accessToken = await getValidAccessToken(user);
    if (!accessToken) return { deleted: false, reason: 'token_unavailable' };

    const res = await fetch(
      `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(googleEventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (res.status === 204 || res.status === 404 || res.status === 410 || res.ok) {
      return { deleted: true };
    }

    console.warn('[GoogleCalendar] Xóa event thất bại:', res.status);
    return { deleted: false, reason: 'api_error' };
  } catch (err) {
    console.warn('[GoogleCalendar] Ngoại lệ khi xóa event:', err.message);
    return { deleted: false, reason: 'exception' };
  }
}

/**
 * Link nhanh "Add to Google Calendar" không cần cấu hình OAuth.
 */
export function buildGoogleCalendarWebLink(task) {
  const start = new Date(task.due_at);
  const end = calendarEnd(task);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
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
