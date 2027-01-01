import { useState } from 'react';
import {
  CalendarPlus,
  Check,
  Clock,
  Download,
  ExternalLink,
  Pencil,
  Trash2,
  UserRound,
} from 'lucide-react';
import { isEnded, isEvent } from '../utils/taskKind.js';
import {
  buildGoogleCalendarLink,
  formatHcmDateTime,
  formatHcmTime,
  isTaskOverdue,
} from '../utils/timezone.js';

export const PRIORITY_ORDER = ['urgent', 'high', 'medium', 'low'];

export const PRIORITY_STYLES = {
  urgent: {
    label: 'Hỏa tốc',
    shortLabel: 'Hỏa tốc',
    dot: 'bg-red-600 animate-pulse',
    solidDot: 'bg-red-600',
    badge:
      'bg-red-600 text-white border-red-700 shadow-sm dark:bg-red-600 dark:text-white dark:border-red-500',
    border: 'border-l-red-600',
    cardTint: 'bg-red-50/45 border-red-200 dark:bg-red-950/25 dark:border-red-900/70',
    chip: 'bg-red-50 border-red-300 dark:bg-red-950/45 dark:border-red-800',
    pillActive: 'bg-red-600 text-white border-red-600 shadow-sm',
    pillIdle:
      'bg-red-50 text-red-700 border-red-200 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900',
  },
  high: {
    label: 'Cao',
    shortLabel: 'Cao',
    dot: 'bg-orange-500',
    solidDot: 'bg-orange-500',
    badge:
      'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800',
    border: 'border-l-orange-500',
    cardTint: 'bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800',
    chip: 'bg-orange-50 border-orange-200/90 dark:bg-orange-950/40 dark:border-orange-900',
    pillActive: 'bg-orange-500 text-white border-orange-500 shadow-sm',
    pillIdle:
      'bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900',
  },
  medium: {
    label: 'Bình thường',
    shortLabel: 'Bình thường',
    dot: 'bg-amber-400',
    solidDot: 'bg-amber-400',
    badge:
      'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    border: 'border-l-amber-400',
    cardTint: 'bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800',
    chip: 'bg-amber-50 border-amber-200/90 dark:bg-amber-950/40 dark:border-amber-900',
    pillActive: 'bg-amber-500 text-white border-amber-500 shadow-sm',
    pillIdle:
      'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  },
  low: {
    label: 'Thấp',
    shortLabel: 'Thấp',
    dot: 'bg-emerald-500',
    solidDot: 'bg-emerald-500',
    badge:
      'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    border: 'border-l-emerald-500',
    cardTint: 'bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800',
    chip: 'bg-emerald-50 border-emerald-200/90 dark:bg-emerald-950/40 dark:border-emerald-900',
    pillActive: 'bg-emerald-600 text-white border-emerald-600 shadow-sm',
    pillIdle:
      'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  },
};

export const STATUS_LABELS = {
  pending: 'Chờ làm',
  in_progress: 'Đang làm',
  done: 'Hoàn thành',
};

export default function TaskCard({
  task,
  compact = false,
  onToggleDone,
  onEdit,
  onDelete,
  onDownloadIcs,
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const p = PRIORITY_STYLES[task.priority] || PRIORITY_STYLES.medium;
  const isDone = task.status === 'done';
  const overdue = isTaskOverdue(task);
  const event = isEvent(task);
  const ended = !isDone && isEnded(task);
  const gcalUrl = buildGoogleCalendarLink(task);

  async function handleToggle() {
    setBusy(true);
    try {
      await onToggleDone(task);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3500);
      return;
    }
    setBusy(true);
    setDeleting(true);
    try {
      await onDelete(task);
    } finally {
      setBusy(false);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  if (compact) {
    return (
      <div
        className={`group rounded-lg border border-l-[3px] p-2 text-xs transition ${p.border} ${
          isDone || ended
            ? 'bg-slate-100/80 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-70'
            : `${p.chip}`
        }`}
      >
        <div className="flex items-start gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleToggle}
            title={isDone ? 'Đánh dấu chưa xong' : 'Đánh dấu hoàn thành'}
            className={`mt-0.5 w-4 h-4 rounded flex-shrink-0 border flex items-center justify-center transition ${
              isDone
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-indigo-500'
            }`}
          >
            {isDone && <Check className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={() => onEdit(task)}
            className="text-left flex-1 min-w-0"
          >
            <div
              className={`font-semibold leading-snug line-clamp-2 flex items-start gap-1 ${
                isDone ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {!isDone && (
                <span className={`mt-1 w-2 h-2 rounded-full flex-shrink-0 ${p.dot}`} />
              )}
              <span>{task.title}</span>
            </div>
            <div
              className={`mt-1 flex items-center gap-1 text-[11px] font-medium ${
                overdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Clock className="w-3 h-3" />
              {formatHcmTime(task.due_at)}
              {overdue && <span className="font-bold">· Quá hạn</span>}
              {ended && <span>· Đã diễn ra</span>}
              {task.assignee && <span className="truncate">· {task.assignee}</span>}
            </div>
          </button>
        </div>

        <div className="mt-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-1">
          <button
            type="button"
            onClick={() => onDownloadIcs(task)}
            className="text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
            title="Thêm vào Lịch điện thoại (.ics)"
          >
            <Download className="w-3 h-3" />
            .ics
          </button>
          <a
            href={gcalUrl}
            target="_blank"
            rel="noreferrer"
            className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 hover:text-indigo-600 flex items-center gap-0.5"
            title="Add to Google Calendar"
          >
            <CalendarPlus className="w-3 h-3" />
            Google
          </a>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border border-l-4 ${p.border} ${
        isDone || ended
          ? 'bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800 opacity-70'
          : p.cardTint
      } p-4 shadow-sm hover:shadow transition`}
    >
      <div className="flex items-start gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={handleToggle}
          title={isDone ? 'Mở lại công việc' : 'Đánh dấu hoàn thành'}
          className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition ${
            isDone
              ? 'bg-indigo-600 border-indigo-600 text-white'
              : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:border-indigo-500'
          }`}
        >
          {isDone && <Check className="w-3.5 h-3.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-bold rounded-full border ${p.badge}`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  task.priority === 'urgent' ? 'bg-white animate-pulse' : p.solidDot
                }`}
              />
              {p.label}
            </span>
            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {ended ? 'Đã diễn ra' : event && !isDone ? 'Lịch họp' : STATUS_LABELS[task.status] || task.status}
            </span>
            {overdue && (
              <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-600 text-white">
                Quá hạn
              </span>
            )}
            {task.assignee && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-full bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                <UserRound className="w-3 h-3" />
                Giao: {task.assignee}
              </span>
            )}
            {task.google_event_id && (
              <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                Đã đồng bộ Google
              </span>
            )}
          </div>

          <h3
            className={`text-base font-semibold leading-snug ${
              isDone ? 'line-through text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'
            }`}
          >
            {task.title}
          </h3>

          {task.description && (
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line line-clamp-3">
              {task.description}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={`inline-flex items-center gap-1.5 font-semibold ${
                overdue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {formatHcmDateTime(task.due_at)} (UTC+7)
            </span>

            {task.source_url && (
              <a
                href={task.source_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Mở nguồn
              </a>
            )}
          </div>

          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onDownloadIcs(task)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 dark:text-indigo-300 text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              Thêm vào Lịch điện thoại (.ics)
            </button>

            <a
              href={gcalUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              Add to Google Calendar
            </a>

            <div className="flex-1" />

            <button
              type="button"
              onClick={() => onEdit(task)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            >
              <Pencil className="w-3.5 h-3.5" />
              Sửa
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                confirmDelete || deleting
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deleting ? 'Đang xóa…' : confirmDelete ? 'Xác nhận xóa?' : 'Xóa'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
