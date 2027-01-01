import { Bell, BellOff, Loader2, Send, Smartphone } from 'lucide-react';
import { useNotifications } from '../hooks/useNotifications.js';
import ReminderPrefs from './ReminderPrefs.jsx';

export default function NotificationSettings({ sessionToken, profile, onProfileUpdated, notify }) {
  const { supported, permission, subscribed, loading, subscribe, unsubscribe, sendTest } =
    useNotifications(sessionToken);

  async function handleToggle() {
    if (subscribed) {
      const res = await unsubscribe();
      if (res.ok) notify('success', 'Đã tắt thông báo đẩy trên thiết bị này.');
      else notify('error', `Không thể tắt: ${res.reason}`);
    } else {
      const res = await subscribe();
      if (res.ok) {
        notify('success', 'Đã bật thông báo đẩy trên thiết bị này.');
      } else if (res.reason === 'permission_denied') {
        notify(
          'error',
          'Trình duyệt đang chặn thông báo. Vào cài đặt trình duyệt → cho phép Thông báo từ trang này.'
        );
      } else {
        notify('error', `Không thể bật thông báo: ${res.reason}`);
      }
    }
  }

  async function handleTest() {
    const res = await sendTest();
    if (res.ok) notify('success', res.message || 'Đã gửi push thử thành công!');
    else notify('error', `Gửi thất bại: ${res.reason}`);
  }

  // Browser không hỗ trợ
  if (!supported) {
    return (
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center flex-shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold">Thông báo đẩy (Push Notification)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Nhắc việc trong ngày ngay cả khi không mở app.
            </p>
          </div>
        </div>
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 text-xs text-amber-800 dark:text-amber-200">
          Trình duyệt này không hỗ trợ Web Push. Hãy dùng Chrome, Edge, Firefox hoặc Safari 16.4+.
        </div>
      </section>
    );
  }

  const statusLabel = subscribed
    ? 'Đang bật'
    : permission === 'denied'
    ? 'Đã chặn'
    : 'Chưa bật';

  const statusColor = subscribed
    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
    : permission === 'denied'
    ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${
              subscribed
                ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
            }`}
          >
            {subscribed ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
          </div>
          <div>
            <h2 className="text-base font-bold">Thông báo đẩy (Push Notification)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Nhắc việc theo khung giờ bạn chọn, kể cả khi đã đóng TaskFlow.
            </p>
          </div>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${statusColor}`}>
          {statusLabel}
        </span>
      </div>

      {/* Giải thích */}
      <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3.5 space-y-1.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Smartphone className="w-3.5 h-3.5" />
          Hoạt động như thế nào?
        </div>
        <ul className="text-xs text-slate-500 dark:text-slate-400 space-y-1 ml-5 list-disc leading-relaxed">
          <li>Cần bật riêng trên từng thiết bị (máy tính, điện thoại) bạn muốn nhận.</li>
          <li>Ngày không có gì cần nhắc thì không gửi. Cuối tuần chỉ nhắc khi có lịch hoặc việc.</li>
          <li>Cuộc họp đã diễn ra không bị tính là việc chưa xong.</li>
          <li>iPhone/iPad: mở bằng Safari → Chia sẻ → Thêm vào MH chính, rồi bật trong app đó.</li>
        </ul>
      </div>

      <ReminderPrefs
        sessionToken={sessionToken}
        profile={profile}
        onProfileUpdated={onProfileUpdated}
        canTest={subscribed}
        sendTest={sendTest}
        notify={notify}
      />

      {permission === 'denied' && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 p-3.5 text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
          Thông báo đang bị chặn ở cấp trình duyệt. Nhấn vào biểu tượng 🔒 trên thanh địa chỉ →
          Thông báo → Cho phép, rồi tải lại trang.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={loading || permission === 'denied'}
          onClick={handleToggle}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed ${
            subscribed
              ? 'border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm'
          }`}
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : subscribed ? (
            <BellOff className="w-3.5 h-3.5" />
          ) : (
            <Bell className="w-3.5 h-3.5" />
          )}
          {subscribed ? 'Tắt thông báo đẩy' : 'Bật thông báo đẩy'}
        </button>

        {subscribed && (
          <button
            type="button"
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
          >
            <Send className="w-3.5 h-3.5" />
            Gửi thử
          </button>
        )}
      </div>
    </section>
  );
}
