import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { formatHcmDateTime, formatHcmTime } from '../utils/timezone.js';

let smtpTransporter = null;

function getSmtpTransporter() {
  if (!env.isSmtpConfigured) return null;
  if (!smtpTransporter) {
    smtpTransporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return smtpTransporter;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PRIORITY_META = {
  urgent: { label: 'Hỏa tốc', bg: '#DC2626', color: '#FFFFFF', border: '#DC2626', rank: 0 },
  high: { label: 'Cao', bg: '#FFEDD5', color: '#C2410C', border: '#F97316', rank: 1 },
  medium: { label: 'Bình thường', bg: '#FEF3C7', color: '#B45309', border: '#F59E0B', rank: 2 },
  low: { label: 'Thấp', bg: '#DCFCE7', color: '#15803D', border: '#22C55E', rank: 3 },
};

const STATUS_LABELS = {
  pending: 'Chờ làm',
  in_progress: 'Đang làm',
  done: 'Hoàn thành',
};

export function renderDigestHtml({ user, tasks, dateLabel, isTest = false }) {
  const sorted = [...tasks].sort((a, b) => {
    const pDiff = (PRIORITY_META[a.priority]?.rank ?? 9) - (PRIORITY_META[b.priority]?.rank ?? 9);
    if (pDiff !== 0) return pDiff;
    return new Date(a.due_at) - new Date(b.due_at);
  });

  const rowsHtml =
    sorted.length === 0
      ? `<tr><td style="padding:24px;text-align:center;color:#64748b;font-size:14px;">Bạn không có công việc nào đến hạn trong ngày ${escapeHtml(dateLabel)}. Chúc bạn một ngày làm việc nhẹ nhàng!</td></tr>`
      : sorted
          .map((t) => {
            const p = PRIORITY_META[t.priority] || PRIORITY_META.medium;
            const timeLabel = formatHcmTime(t.due_at);
            const statusLabel = STATUS_LABELS[t.status] || t.status;
            const sourceLink = t.source_url
              ? `<a href="${escapeHtml(t.source_url)}" style="color:#4f46e5;text-decoration:none;font-size:12px;">Mở trang nguồn &rarr;</a>`
              : '';
            const desc = t.description
              ? `<div style="margin-top:4px;color:#475569;font-size:13px;line-height:1.45;">${escapeHtml(t.description.slice(0, 180))}${t.description.length > 180 ? '...' : ''}</div>`
              : '';

            return `
            <tr>
              <td style="padding:14px 16px;border-left:4px solid ${p.border};border-bottom:1px solid #e2e8f0;vertical-align:top;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="vertical-align:top;">
                      <span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${p.bg};color:${p.color};font-size:11px;font-weight:700;margin-right:6px;">
                        ${p.label}
                      </span>
                      <span style="font-size:12px;color:#64748b;font-weight:600;">
                        ${escapeHtml(timeLabel)} &middot; ${escapeHtml(statusLabel)}
                      </span>
                      <div style="margin-top:6px;font-size:15px;font-weight:600;color:#0f172a;">
                        ${escapeHtml(t.title)}
                      </div>
                      ${desc}
                      ${sourceLink ? `<div style="margin-top:6px;">${sourceLink}</div>` : ''}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>`;
          })
          .join('');

  const greetingName = user.full_name || user.email?.split('@')[0] || 'bạn';
  const banner = isTest
    ? `<div style="background:#eef2ff;color:#3730a3;padding:8px 16px;font-size:12px;border-radius:8px;margin-bottom:16px;">Đây là email thử nghiệm gửi từ trang Cài đặt TaskFlow.</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>Lịch trình công việc ngày ${escapeHtml(dateLabel)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
          <tr>
            <td style="background:#4f46e5;padding:22px 24px;color:#ffffff;">
              <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;opacity:0.85;">TaskFlow &middot; Nhắc lịch 07:30</div>
              <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">Lịch trình ngày ${escapeHtml(dateLabel)}</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 24px 8px;">
              ${banner}
              <p style="margin:0;font-size:14px;color:#334155;line-height:1.5;">
                Chào <strong>${escapeHtml(greetingName)}</strong>, hôm nay bạn có <strong>${sorted.length}</strong> công việc cần hoàn thành (múi giờ UTC+7):
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 24px 0;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
                ${rowsHtml}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;text-align:center;">
              <a href="${escapeHtml(env.WEB_APP_URL)}" style="display:inline-block;padding:11px 22px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">
                Mở bảng lịch trình TaskFlow
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
              Bạn nhận được email này vì đã bật báo cáo sáng trên TaskFlow. Có thể tắt bất kỳ lúc nào trong trang Cài đặt.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderDigestText({ user, tasks, dateLabel }) {
  const greetingName = user.full_name || user.email?.split('@')[0] || 'bạn';
  if (tasks.length === 0) {
    return `Chào ${greetingName},\n\nBạn không có công việc nào đến hạn trong ngày ${dateLabel}.\nXem lịch trình: ${env.WEB_APP_URL}`;
  }

  const lines = tasks.map(
    (t, i) =>
      `${i + 1}. [${(PRIORITY_META[t.priority]?.label || t.priority).toUpperCase()}] ${t.title} — Hạn: ${formatHcmDateTime(t.due_at)}${t.source_url ? `\n   Nguồn: ${t.source_url}` : ''}`
  );

  return `Chào ${greetingName},\n\nLịch trình ngày ${dateLabel} (UTC+7):\n\n${lines.join('\n')}\n\nMở TaskFlow: ${env.WEB_APP_URL}`;
}

async function sendViaResend({ to, subject, html, text }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject,
      html,
      text,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Resend API error (${res.status}): ${errBody}`);
  }

  const data = await res.json();
  return { sent: true, provider: 'resend', id: data.id };
}

async function sendViaSmtp({ to, subject, html, text }) {
  const transporter = getSmtpTransporter();
  if (!transporter) {
    return { sent: false, reason: 'smtp_not_configured' };
  }

  const info = await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject,
    html,
    text,
  });

  return { sent: true, provider: 'smtp', id: info.messageId };
}

export async function sendEmail({ to, subject, html, text }) {
  const provider = env.activeEmailProvider;
  if (!provider) {
    console.info(`[Mailer] Bỏ qua gửi email tới ${to} (chưa cấu hình SMTP/Resend).`);
    return { sent: false, reason: 'not_configured' };
  }

  if (provider === 'resend') {
    return sendViaResend({ to, subject, html, text });
  }

  return sendViaSmtp({ to, subject, html, text });
}

export async function sendDailyDigestEmail({ user, tasks, dateLabel, isTest = false }) {
  const recipient = (user.digest_email || user.email || '').trim();
  if (!recipient) {
    return { sent: false, reason: 'missing_recipient' };
  }

  const subject = isTest
    ? `[Thử nghiệm] TaskFlow - Lịch trình ngày ${dateLabel} (${tasks.length} việc)`
    : `[TaskFlow] Lịch trình hôm nay ${dateLabel} (${tasks.length} việc cần làm)`;

  const html = renderDigestHtml({ user, tasks, dateLabel, isTest });
  const text = renderDigestText({ user, tasks, dateLabel });

  return sendEmail({ to: recipient, subject, html, text });
}
