import { useEffect, useRef, useState } from 'react';
import { BellRing, Moon, Send, Sun, Sunrise, Zap } from 'lucide-react';
import { api } from '../lib/api.js';

const SLOTS = [
  {
    key: 'morning',
    icon: Sunrise,
    label: 'Buổi sáng',
    hint: 'Lịch họp, việc trong ngày và việc quá hạn.',
  },
  {
    key: 'noon',
    icon: Sun,
    label: 'Cuối giờ trưa',
    hint: 'Việc chưa xong và lịch còn lại của buổi chiều.',
  },
  {
    key: 'evening',
    icon: Moon,
    label: 'Cuối ngày',
    hint: 'Đã xong hết việc hôm nay chưa, và ngày mai có gì.',
  },
];

const EXTRAS = [
  {
    key: 'before30',
    icon: BellRing,
    label: 'Nhắc trước 30 phút',
    hint: 'Trước mỗi cuộc họp hoặc hạn chót. Từ 3 mục cùng lúc thì gộp thành 1 thông báo.',
  },
  {
    key: 'urgent',
    icon: Zap,
    label: 'Báo ngay khi có mục hỏa tốc',
    hint: 'Khi extension vừa gửi về văn bản hoặc lịch khẩn.',
  },
];

function Switch({ on, disabled, label, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative w-10 h-6 rounded-full flex-shrink-0 transition disabled:opacity-50 ${
        on ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
      }`}
    >
      <span
        className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform ${
          on ? 'translate-x-4' : ''
        }`}
      />
    </button>
  );
}

export default function ReminderPrefs({ sessionToken, profile, onProfileUpdated, canTest, sendTest, notify }) {
  const [prefs, setPrefs] = useState(profile?.push_prefs || null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    if (profile?.push_prefs) setPrefs(profile.push_prefs);
  }, [profile]);

  if (!prefs) return null;

  if (!profile.push_prefs_ready) {
    return (
      <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 p-3.5 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
        Chưa dùng được nhắc theo khung giờ: hãy chạy file <strong>migration_reminders.sql</strong> trong
        Supabase SQL Editor rồi tải lại trang.
      </div>
    );
  }

  async function save(next) {
    clearTimeout(timer.current);
    setPrefs(next);
    setSaving(true);
    try {
      const res = await api.updateProfile(sessionToken, { push_prefs: next });
      onProfileUpdated(res.profile);
      notify('success', 'Đã lưu giờ nhắc.');
    } catch (err) {
      setPrefs(profile.push_prefs);
      notify('error', `Chưa lưu được giờ nhắc: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  // Tự lưu sau khi chọn giờ xong, không bắt người dùng phải bấm ra ngoài
  function changeTime(key, at) {
    const next = { ...prefs, [key]: { ...prefs[key], at } };
    setPrefs(next);
    clearTimeout(timer.current);
    if (at && at !== profile.push_prefs[key].at) timer.current = setTimeout(() => save(next), 900);
  }

  async function handleTest(slot) {
    setTesting(slot);
    const res = await sendTest(slot);
    setTesting(null);
    if (res.ok) notify(res.sentCount ? 'success' : 'info', res.message);
    else notify('error', `Gửi thất bại: ${res.reason}`);
  }

  return (
    <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
      {SLOTS.map(({ key, icon: Icon, label, hint }) => (
        <div key={key} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3.5">
          <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 flex-shrink-0" />
          <div className="flex-1 min-w-[160px]">
            <div className="text-sm font-semibold">{label}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">{hint}</div>
          </div>
          {canTest && (
            <button
              type="button"
              disabled={testing !== null}
              onClick={() => handleTest(key)}
              title="Gửi ngay thông báo này với dữ liệu thật của bạn"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {testing === key ? 'Đang gửi…' : 'Gửi thử'}
            </button>
          )}
          <input
            type="time"
            step={300}
            aria-label={`Giờ nhắc ${label.toLowerCase()}`}
            value={prefs[key].at}
            disabled={!prefs[key].on}
            onChange={(e) => changeTime(key, e.target.value)}
            onBlur={() => !prefs[key].at && setPrefs(profile.push_prefs)}
            className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm disabled:opacity-50"
          />
          <Switch
            on={prefs[key].on}
            disabled={saving}
            label={`Nhắc ${label.toLowerCase()}`}
            onChange={(on) => save({ ...prefs, [key]: { at: prefs[key].at || profile.push_prefs[key].at, on } })}
          />
        </div>
      ))}

      {EXTRAS.map(({ key, icon: Icon, label, hint }) => (
        <div key={key} className="flex items-center gap-3 p-3.5">
          <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold">{label}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">{hint}</div>
          </div>
          <Switch
            on={prefs[key]}
            disabled={saving}
            label={label}
            onChange={(on) => save({ ...prefs, [key]: on })}
          />
        </div>
      ))}
    </div>
  );
}
