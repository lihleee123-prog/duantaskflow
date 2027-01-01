import { useEffect, useState } from 'react';
import {
  CalendarCheck,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  Unlink,
} from 'lucide-react';
import { api, API_BASE_URL } from '../lib/api.js';
import NotificationSettings from './NotificationSettings.jsx';

export default function SettingsView({ sessionToken, profile, onProfileUpdated, notify }) {
  const [showToken, setShowToken] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);

  const [fullName, setFullName] = useState(profile?.full_name || '');
  const [digestEmail, setDigestEmail] = useState(profile?.digest_email || profile?.email || '');
  const [digestEnabled, setDigestEnabled] = useState(Boolean(profile?.digest_enabled));
  const [savingDigest, setSavingDigest] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name || '');
    setDigestEmail(profile.digest_email || profile.email || '');
    setDigestEnabled(Boolean(profile.digest_enabled));
  }, [profile]);

  async function copyText(field, value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      notify('success', 'Đã sao chép vào clipboard.');
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      notify('error', 'Trình duyệt không cho phép sao chép tự động.');
    }
  }

  async function handleRegenerateToken() {
    if (!confirmRegen) {
      setConfirmRegen(true);
      setTimeout(() => setConfirmRegen(false), 4000);
      return;
    }

    setRegenerating(true);
    try {
      const res = await api.regenerateToken(sessionToken);
      onProfileUpdated(res.profile);
      notify('success', 'Đã tạo lại API Token mới.');
      setShowToken(true);
    } catch (err) {
      notify('error', err.message);
    } finally {
      setRegenerating(false);
      setConfirmRegen(false);
    }
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    setSavingDigest(true);
    try {
      const res = await api.updateProfile(sessionToken, {
        full_name: fullName.trim(),
        digest_email: digestEmail.trim() || null,
        digest_enabled: digestEnabled,
      });
      onProfileUpdated(res.profile);
      notify('success', 'Đã lưu cài đặt thông báo.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setSavingDigest(false);
    }
  }

  async function handleSendTestDigest() {
    setSendingTest(true);
    try {
      const res = await api.sendTestDigest(sessionToken);
      notify('success', res.message || 'Đã gửi email thử nghiệm.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setSendingTest(false);
    }
  }

  async function handleConnectGoogle() {
    setGoogleBusy(true);
    try {
      const res = await api.getGoogleAuthUrl(sessionToken);
      if (res.url) {
        window.location.href = res.url;
      }
    } catch (err) {
      notify('error', err.message);
      setGoogleBusy(false);
    }
  }

  async function handleDisconnectGoogle() {
    setGoogleBusy(true);
    try {
      await api.disconnectGoogle(sessionToken);
      const refreshed = await api.getProfile(sessionToken);
      onProfileUpdated(refreshed.profile);
      notify('success', 'Đã ngắt kết nối Google Calendar.');
    } catch (err) {
      notify('error', err.message);
    } finally {
      setGoogleBusy(false);
    }
  }

  if (!profile) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">Đang tải cài đặt...</div>
    );
  }

  const googleConfigured = profile.integrations?.googleOAuthConfigured;
  const emailProvider = profile.integrations?.emailProvider;

  return (
    <div className="max-w-3xl space-y-5">
      {/* 0. Push Notification */}
      <NotificationSettings
        sessionToken={sessionToken}
        profile={profile}
        onProfileUpdated={onProfileUpdated}
        notify={notify}
      />
      {/* 1. Chrome Extension API Token */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold">Kết nối Chrome Extension</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Dán Backend URL và API Token cá nhân bên dưới vào popup của TaskFlow Collector Extension.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Backend URL
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                value={API_BASE_URL}
                className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => copyText('url', API_BASE_URL)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                {copiedField === 'url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                Copy
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              API Token cá nhân
            </label>
            <div className="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type={showToken ? 'text' : 'password'}
                readOnly
                value={profile.api_token || ''}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                title={showToken ? 'Ẩn token' : 'Hiện token'}
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => copyText('token', profile.api_token || '')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
              >
                {copiedField === 'token' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                Copy Token
              </button>
            </div>
          </div>

          <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] text-slate-500">
              Không chia sẻ token này cho người khác. Nếu bị lộ, hãy tạo lại token ngay.
            </span>
            <button
              type="button"
              disabled={regenerating}
              onClick={handleRegenerateToken}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                confirmRegen
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
              {confirmRegen ? 'Xác nhận đổi token (token cũ sẽ mất hiệu lực)?' : 'Tạo lại Token'}
            </button>
          </div>
        </div>
      </section>

      {/* 2. Google Calendar OAuth */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
              <CalendarCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">Đồng bộ Google Calendar tự động</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Tự động tạo/cập nhật/xóa sự kiện trên Google Calendar kèm nhắc lịch trước 1 ngày và 30 phút.
              </p>
            </div>
          </div>

          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              profile.google_connected
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : googleConfigured
                ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
            }`}
          >
            {profile.google_connected
              ? 'Đã kết nối'
              : googleConfigured
              ? 'Chưa kết nối'
              : 'Chưa cấu hình OAuth'}
          </span>
        </div>

        {!googleConfigured ? (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
            Server chưa cấu hình <code className="px-1 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded">GOOGLE_CLIENT_ID</code> /{' '}
            <code className="px-1 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded">GOOGLE_CLIENT_SECRET</code>. Bạn vẫn có thể dùng nút{' '}
            <strong>"Thêm vào Lịch điện thoại (.ics)"</strong> và link <strong>"Add to Google Calendar"</strong> trực tiếp trên từng task.
          </div>
        ) : profile.google_connected ? (
          <button
            type="button"
            disabled={googleBusy}
            onClick={handleDisconnectGoogle}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold"
          >
            {googleBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlink className="w-4 h-4" />}
            Ngắt kết nối Google Calendar
          </button>
        ) : (
          <button
            type="button"
            disabled={googleBusy}
            onClick={handleConnectGoogle}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
          >
            {googleBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
            Kết nối Google Calendar
          </button>
        )}
      </section>

      {/* 3. Email Digest 07:30 sáng */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-950/60 text-sky-600 dark:text-sky-400 flex items-center justify-center flex-shrink-0">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold">Báo cáo sáng qua Email (07:30 UTC+7)</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Mỗi sáng hệ thống gom các task đang chờ / đang làm đến hạn trong ngày gửi 1 email tổng hợp HTML gọn gàng.
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
              emailProvider
                ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
            }`}
          >
            {emailProvider ? `Provider: ${emailProvider.toUpperCase()}` : 'Chưa cấu hình SMTP/Resend'}
          </span>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Tên hiển thị
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Email nhận báo cáo sáng
              </label>
              <input
                type="email"
                value={digestEmail}
                onChange={(e) => setDigestEmail(e.target.value)}
                placeholder={profile.email}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={digestEnabled}
              onChange={(e) => setDigestEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Bật gửi email tổng hợp lịch trình mỗi ngày lúc 07:30 sáng
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={savingDigest}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-semibold"
            >
              {savingDigest && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Lưu cài đặt
            </button>

            <button
              type="button"
              disabled={sendingTest || !emailProvider}
              onClick={handleSendTestDigest}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-semibold"
            >
              {sendingTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Gửi email thử nghiệm
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
