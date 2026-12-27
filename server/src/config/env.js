import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  TIMEZONE: z.string().default('Asia/Ho_Chi_Minh'),
  WEB_APP_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  SUPABASE_URL: z.string().url().optional().or(z.literal('')),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional().or(z.literal('')),
  GOOGLE_CLIENT_ID: z.string().optional().or(z.literal('')),
  GOOGLE_CLIENT_SECRET: z.string().optional().or(z.literal('')),
  GOOGLE_REDIRECT_URI: z.string().optional().or(z.literal('')),
  OAUTH_STATE_SECRET: z.string().optional().or(z.literal('')),
  EMAIL_PROVIDER: z.enum(['', 'smtp', 'resend']).default(''),
  EMAIL_FROM: z.string().default('TaskFlow <no-reply@example.com>'),
  SMTP_HOST: z.string().default('smtp.gmail.com'),
  SMTP_PORT: z.coerce.number().int().default(465),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? true : v.toLowerCase() !== 'false')),
  SMTP_USER: z.string().optional().or(z.literal('')),
  SMTP_PASS: z.string().optional().or(z.literal('')),
  RESEND_API_KEY: z.string().optional().or(z.literal('')),
  DIGEST_CRON: z.string().default('30 7 * * *'),
  DIGEST_CRON_ENABLED: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? true : v.toLowerCase() !== 'false')),
  VAPID_PUBLIC_KEY: z.string().optional().or(z.literal('')),
  VAPID_PRIVATE_KEY: z.string().optional().or(z.literal('')),
  VAPID_SUBJECT: z.string().optional().or(z.literal('')),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('[ENV] Cấu hình biến môi trường không hợp lệ:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;

// Ép timezone mặc định của tiến trình Node là Asia/Ho_Chi_Minh
process.env.TZ = raw.TIMEZONE || 'Asia/Ho_Chi_Minh';

export const env = {
  ...raw,
  corsOrigins: raw.CORS_ORIGINS.split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean),
  isSupabaseConfigured: Boolean(raw.SUPABASE_URL && raw.SUPABASE_SERVICE_ROLE_KEY),
  isGoogleConfigured: Boolean(
    raw.GOOGLE_CLIENT_ID && raw.GOOGLE_CLIENT_SECRET && raw.GOOGLE_REDIRECT_URI
  ),
  isSmtpConfigured: Boolean(raw.SMTP_HOST && raw.SMTP_USER && raw.SMTP_PASS),
  isResendConfigured: Boolean(raw.RESEND_API_KEY),
  isWebPushConfigured: Boolean(raw.VAPID_PUBLIC_KEY && raw.VAPID_PRIVATE_KEY),
  get activeEmailProvider() {
    if (raw.EMAIL_PROVIDER === 'resend' && this.isResendConfigured) return 'resend';
    if (raw.EMAIL_PROVIDER === 'smtp' && this.isSmtpConfigured) return 'smtp';
    if (this.isResendConfigured) return 'resend';
    if (this.isSmtpConfigured) return 'smtp';
    return null;
  },
};

export function validateStartupConfig() {
  if (env.NODE_ENV !== 'test' && !env.isSupabaseConfigured) {
    console.warn(
      '[WARN] Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY. Hãy copy .env.example thành .env và điền thông tin Supabase.'
    );
  }
  if (!env.isGoogleConfigured) {
    console.info(
      '[INFO] Google Calendar OAuth chưa được cấu hình — chạy ở chế độ fallback an toàn (link Add to Google Calendar và file .ics vẫn hoạt động bình thường).'
    );
  }
  if (!env.activeEmailProvider) {
    console.info(
      '[INFO] Email SMTP/Resend chưa được cấu hình — cron job 07:30 sẽ bỏ qua bước gửi email và không làm crash server.'
    );
  }
}
