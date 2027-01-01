import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { defaultHcmInputValue, hcmInputToIso, isoToHcmInput } from '../utils/timezone.js';
import { PRIORITY_ORDER, PRIORITY_STYLES } from './TaskCard.jsx';

export default function TaskModal({ open, task, onClose, onSave }) {
  const isEditing = Boolean(task?.id);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueInput, setDueInput] = useState(defaultHcmInputValue());
  const [priority, setPriority] = useState('medium');
  const [status, setStatus] = useState('pending');
  const [sourceUrl, setSourceUrl] = useState('');
  const [kind, setKind] = useState('');
  const [assignee, setAssignee] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setKind(task?.kind || '');
    setAssignee(task?.assignee || '');
    if (task) {
      setTitle(task.title || '');
      setDescription(task.description || '');
      setDueInput(isoToHcmInput(task.due_at));
      setPriority(task.priority || 'medium');
      setStatus(task.status || 'pending');
      setSourceUrl(task.source_url || '');
    } else {
      setTitle('');
      setDescription('');
      setDueInput(defaultHcmInputValue());
      setPriority('medium');
      setStatus('pending');
      setSourceUrl('');
    }
  }, [open, task]);

  if (!open) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Tiêu đề công việc không được để trống.');
      return;
    }

    if (!dueInput) {
      setError('Vui lòng chọn thời hạn deadline.');
      return;
    }

    setSaving(true);
    try {
      await onSave(
        {
          title: title.trim(),
          description: description.trim(),
          due_at: hcmInputToIso(dueInput),
          priority,
          status,
          source_url: sourceUrl.trim() || null,
          // Chỉ gửi khi có đổi, để vẫn lưu được nếu database chưa có 2 cột này
          ...(kind !== (task?.kind || '') ? { kind: kind || null } : {}),
          ...(assignee.trim() !== (task?.assignee || '') ? { assignee: assignee.trim() } : {}),
        },
        task?.id || null
      );
      onClose();
    } catch (err) {
      setError(err?.message || 'Không thể lưu công việc.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-bold">
            {isEditing ? 'Chỉnh sửa công việc' : 'Thêm công việc mới'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Tiêu đề *
            </label>
            <input
              type="text"
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Gửi hợp đồng cho khách hàng"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Hạn chót (Asia/Ho_Chi_Minh) *
              </label>
              <input
                type="datetime-local"
                required
                value={dueInput}
                onChange={(e) => setDueInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Trạng thái
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="pending">Chờ làm</option>
                <option value="in_progress">Đang làm</option>
                <option value="done">Hoàn thành</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="task-kind"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Loại
              </label>
              <select
                id="task-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Tự nhận biết</option>
                <option value="task">Việc phải làm xong</option>
                <option value="event">Lịch, cuộc họp</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="task-assignee"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Người được giao
              </label>
              <input
                id="task-assignee"
                type="text"
                maxLength={120}
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                placeholder="Để trống nếu bạn tự làm"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Mức độ ưu tiên
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {PRIORITY_ORDER.map((level) => {
                const style = PRIORITY_STYLES[level];
                const active = priority === level;
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setPriority(level)}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold transition ${
                      active ? style.pillActive : style.pillIdle
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        active ? 'bg-white' : style.solidDot
                      }`}
                    />
                    {style.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Mô tả
            </label>
            <textarea
              rows={3}
              maxLength={5000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú chi tiết..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-y"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Link nguồn (tùy chọn)
            </label>
            <input
              type="url"
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isEditing ? 'Lưu thay đổi' : 'Thêm công việc'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
