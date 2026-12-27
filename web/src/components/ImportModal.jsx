import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { defaultHcmInputValue, hcmInputToIso, isoToHcmInput } from '../utils/timezone.js';

const ACCEPT_EXTENSIONS = '.xlsx,.xls,.csv,.docx';

export default function ImportModal({ open, sessionToken, onClose, onImported, notify }) {
  const fileInputRef = useRef(null);
  const [step, setStep] = useState('upload'); // 'upload' | 'preview' | 'done'
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState(null);

  const [meta, setMeta] = useState(null);
  const [rows, setRows] = useState([]);
  const [warnings, setWarnings] = useState([]);
  const [result, setResult] = useState(null);

  if (!open) return null;

  function resetAll() {
    setStep('upload');
    setDragging(false);
    setParsing(false);
    setCommitting(false);
    setError(null);
    setMeta(null);
    setRows([]);
    setWarnings([]);
    setResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleClose() {
    resetAll();
    onClose();
  }

  async function processFile(file) {
    if (!file) return;
    setError(null);
    setParsing(true);

    try {
      const data = await api.previewImportFile(sessionToken, file);
      setMeta({
        filename: data.filename,
        fileType: data.fileType,
        sheetName: data.sheetName,
      });
      setWarnings(data.warnings || []);
      setRows(
        (data.items || []).map((item, idx) => ({
          ...item,
          _key: `${idx}-${Date.now()}`,
          dueInput: item.due_at ? isoToHcmInput(item.due_at) : '',
          selected: Boolean(item.selected && item.title && item.due_at),
        }))
      );
      setStep('preview');
    } catch (err) {
      setError(err.message || 'Không thể đọc file tải lên.');
    } finally {
      setParsing(false);
    }
  }

  function updateRow(key, patch) {
    setRows((prev) => prev.map((r) => (r._key === key ? { ...r, ...patch } : r)));
  }

  function removeRow(key) {
    setRows((prev) => prev.filter((r) => r._key !== key));
  }

  function toggleSelectAll(checked) {
    setRows((prev) => prev.map((r) => ({ ...r, selected: checked })));
  }

  function fillMissingDeadlines() {
    const fallback = defaultHcmInputValue();
    setRows((prev) =>
      prev.map((r) =>
        r.dueInput ? r : { ...r, dueInput: fallback, selected: Boolean(r.title.trim()) }
      )
    );
  }

  async function handleDownloadTemplate() {
    try {
      await api.downloadImportTemplate(sessionToken);
      notify('success', 'Đã tải file Excel mẫu mau-lich-trinh-taskflow.xlsx.');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleCommit() {
    setError(null);
    const chosen = rows.filter((r) => r.selected);
    if (chosen.length === 0) {
      setError('Vui lòng chọn ít nhất 1 công việc để nhập.');
      return;
    }

    const invalid = chosen.find((r) => !r.title.trim() || !r.dueInput);
    if (invalid) {
      setError(
        `Dòng "${invalid.title || '(trống)'}" chưa có đầy đủ tiêu đề hoặc hạn chót (UTC+7).`
      );
      return;
    }

    setCommitting(true);
    try {
      const payload = chosen.map((r) => ({
        external_id: r.external_id || undefined,
        title: r.title.trim(),
        description: (r.description || '').trim(),
        due_at: hcmInputToIso(r.dueInput),
        priority: r.priority || 'medium',
        status: r.status || 'pending',
        source_url: r.source_url || null,
      }));

      const res = await api.commitImportItems(sessionToken, payload);
      setResult(res);
      setStep('done');
      if (res.createdCount > 0) {
        onImported?.();
      }
      notify('success', res.message || `Đã nhập ${res.createdCount} công việc.`);
    } catch (err) {
      setError(err.message || 'Lỗi khi lưu danh sách công việc.');
    } finally {
      setCommitting(false);
    }
  }

  const selectedCount = rows.filter((r) => r.selected).length;
  const missingDueCount = rows.filter((r) => !r.dueInput).length;
  const allSelected = rows.length > 0 && selectedCount === rows.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-[2px]"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold leading-none">
                Nhập công việc từ Excel / Word
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Hỗ trợ .xlsx, .xls, .csv và .docx (tối đa 5MB, 200 dòng/lần)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-sm text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {step === 'upload' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const file = e.dataTransfer.files?.[0];
                  processFile(file);
                }}
                onClick={() => !parsing && fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition ${
                  dragging
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30'
                    : 'border-slate-300 dark:border-slate-700 hover:border-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPT_EXTENSIONS}
                  className="hidden"
                  onChange={(e) => processFile(e.target.files?.[0])}
                />

                {parsing ? (
                  <div className="flex flex-col items-center gap-2 text-indigo-600 dark:text-indigo-400">
                    <Loader2 className="w-9 h-9 animate-spin" />
                    <span className="text-sm font-semibold">Đang phân tích file...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-1">
                      <Upload className="w-6 h-6" />
                    </div>
                    <p className="text-sm font-semibold">
                      Kéo thả file vào đây hoặc <span className="text-indigo-600 dark:text-indigo-400 underline">chọn từ máy tính</span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Chấp nhận: Excel (<code>.xlsx</code>, <code>.xls</code>), CSV (<code>.csv</code>), Word (<code>.docx</code>)
                    </p>
                  </div>
                )}
              </div>

              {/* Hướng dẫn format */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      <FileSpreadsheet className="w-4 h-4" />
                      Định dạng Excel / CSV
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadTemplate}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                    >
                      <Download className="w-3 h-3" />
                      Tải file mẫu
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Tự động nhận diện cột tiếng Việt hoặc tiếng Anh: <strong>Tiêu đề</strong>,{' '}
                    <strong>Hạn chót</strong> (VD: <code>28/12/2026 16:00</code>), <strong>Ưu tiên</strong>{' '}
                    (Hỏa tốc/Cao/Bình thường/Thấp), <strong>Mô tả</strong>, <strong>Trạng thái</strong>, <strong>Nguồn</strong>.
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-sky-700 dark:text-sky-400">
                    <FileText className="w-4 h-4" />
                    Định dạng Word (.docx)
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Hỗ trợ cả <strong>bảng (Table)</strong> lẫn <strong>danh sách dòng</strong>. Mỗi dòng có thể viết:
                    <br />
                    <code className="text-[11px]">Báo cáo quý 4 | 28/12/2026 16:00 | Cao | Gửi PDF</code>
                  </p>
                </div>
              </div>
            </div>
          )}

          {step === 'preview' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  File: <span className="text-indigo-600 dark:text-indigo-400">{meta?.filename}</span>{' '}
                  <span className="text-xs font-normal text-slate-500">
                    ({rows.length} dòng đọc được · đã chọn {selectedCount})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {missingDueCount > 0 && (
                    <button
                      type="button"
                      onClick={fillMissingDeadlines}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold hover:bg-amber-100"
                    >
                      Điền nhanh 17:00 hôm nay ({missingDueCount} dòng thiếu hạn)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={resetAll}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Chọn file khác
                  </button>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4" />
                    Lưu ý khi đọc file ({warnings.length})
                  </div>
                  <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-200 space-y-0.5 max-h-24 overflow-y-auto">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {rows.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Không có dòng công việc hợp lệ nào trong file.
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse min-w-[700px]">
                    <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                      <tr>
                        <th className="p-2.5 w-9 text-center">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={(e) => toggleSelectAll(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                        </th>
                        <th className="p-2.5 font-semibold">Tiêu đề *</th>
                        <th className="p-2.5 font-semibold w-48">Hạn chót (UTC+7) *</th>
                        <th className="p-2.5 font-semibold w-28">Ưu tiên</th>
                        <th className="p-2.5 font-semibold w-44">Mô tả</th>
                        <th className="p-2.5 w-9"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rows.map((row) => (
                        <tr
                          key={row._key}
                          className={`${
                            row.selected
                              ? 'bg-white dark:bg-slate-900'
                              : 'bg-slate-50/70 dark:bg-slate-900/50 opacity-60'
                          }`}
                        >
                          <td className="p-2 text-center align-middle">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) => updateRow(row._key, { selected: e.target.checked })}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.title}
                              onChange={(e) => updateRow(row._key, { title: e.target.value })}
                              className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="datetime-local"
                              value={row.dueInput}
                              onChange={(e) =>
                                updateRow(row._key, {
                                  dueInput: e.target.value,
                                  selected: e.target.value ? true : row.selected,
                                })
                              }
                              className={`w-full px-2 py-1 rounded-md border bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500 ${
                                !row.dueInput && row.selected
                                  ? 'border-rose-400 dark:border-rose-600'
                                  : 'border-slate-200 dark:border-slate-700'
                              }`}
                            />
                          </td>
                          <td className="p-2">
                            <select
                              value={row.priority}
                              onChange={(e) => updateRow(row._key, { priority: e.target.value })}
                              className={`w-full px-2 py-1 rounded-md border font-semibold ${
                                row.priority === 'urgent'
                                  ? 'border-red-400 bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                                  : row.priority === 'high'
                                  ? 'border-orange-300 bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300'
                                  : row.priority === 'low'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              <option value="urgent">🔴 Hỏa tốc</option>
                              <option value="high">🟠 Cao</option>
                              <option value="medium">🟡 Bình thường</option>
                              <option value="low">🟢 Thấp</option>
                            </select>
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.description}
                              onChange={(e) => updateRow(row._key, { description: e.target.value })}
                              placeholder="Ghi chú..."
                              className="w-full px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent focus:outline-none focus:ring-1 focus:ring-indigo-500"
                            />
                          </td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeRow(row._key)}
                              title="Xóa dòng này"
                              className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {step === 'done' && result && (
            <div className="py-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-lg font-bold">Hoàn tất nhập file</h3>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                  Hệ thống tự động chống trùng lặp bằng SHA-256 (tiêu đề + hạn chót).
                </p>
              </div>
              <div className="max-w-md mx-auto grid grid-cols-3 gap-3 text-center">
                <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 p-3">
                  <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400">
                    {result.createdCount}
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Đã thêm mới
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 p-3">
                  <div className="text-xl font-bold text-amber-600 dark:text-amber-400">
                    {result.duplicateCount}
                  </div>
                  <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    Trùng (bỏ qua)
                  </div>
                </div>
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 p-3">
                  <div className="text-xl font-bold text-rose-600 dark:text-rose-400">
                    {result.errorCount}
                  </div>
                  <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    Lỗi
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex-shrink-0">
          {step === 'preview' ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-white dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={committing || selectedCount === 0}
                onClick={handleCommit}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {committing && <Loader2 className="w-4 h-4 animate-spin" />}
                Nhập {selectedCount} công việc
              </button>
            </>
          ) : step === 'done' ? (
            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold"
            >
              Đóng và xem lịch trình
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-white dark:hover:bg-slate-800"
            >
              Đóng
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
