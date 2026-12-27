import { Download, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';

/**
 * Hiển thị:
 * 1. Banner "Cập nhật mới" khi SW có version mới (needRefresh)
 * 2. Banner "Cài đặt app" khi trình duyệt cho phép (canInstall)
 */
export default function PWABanner({ needRefresh, onUpdate, canInstall, onInstall }) {
  const [dismissedInstall, setDismissedInstall] = useState(false);

  if (!needRefresh && (!canInstall || dismissedInstall)) return null;

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 w-full max-w-sm px-4 pointer-events-none">
      {/* Update banner */}
      {needRefresh && (
        <div className="pointer-events-auto w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-indigo-600 text-white shadow-xl shadow-indigo-500/30 text-sm font-medium">
          <RefreshCw className="w-4 h-4 flex-shrink-0 animate-spin" />
          <span className="flex-1">Có phiên bản mới!</span>
          <button
            type="button"
            onClick={onUpdate}
            className="px-3 py-1.5 rounded-lg bg-white text-indigo-600 text-xs font-bold hover:bg-indigo-50 transition"
          >
            Cập nhật
          </button>
        </div>
      )}

      {/* Install banner */}
      {canInstall && !dismissedInstall && (
        <div className="pointer-events-auto w-full flex items-center gap-3 px-4 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-sm font-medium text-slate-800 dark:text-slate-100">
          <Download className="w-4 h-4 flex-shrink-0 text-indigo-500" />
          <span className="flex-1">Cài TaskFlow lên màn hình chính</span>
          <button
            type="button"
            onClick={onInstall}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition"
          >
            Cài đặt
          </button>
          <button
            type="button"
            onClick={() => setDismissedInstall(true)}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
