import { useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileUp,
  ListTodo,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  addDaysToDateKey,
  formatHcmLongDate,
  getWeekDaysFromKey,
  isTaskOverdue,
  toHcmDateKey,
} from '../utils/timezone.js';
import { isDelegated, isEnded, isEvent } from '../utils/taskKind.js';
import TaskCard, { PRIORITY_ORDER, PRIORITY_STYLES } from './TaskCard.jsx';

const SCOPES = [
  { key: 'all', label: 'Tất cả', match: () => true },
  { key: 'task', label: 'Việc phải làm', match: (t) => !isEvent(t) && !isDelegated(t) },
  { key: 'event', label: 'Lịch họp', match: isEvent },
  { key: 'delegated', label: 'Tôi đã giao', match: isDelegated },
];

export default function ScheduleView({
  tasks: allTasks,
  loading,
  filters,
  onFiltersChange,
  onRefresh,
  onCreateClick,
  onImportClick,
  onEditTask,
  onToggleDone,
  onDeleteTask,
  onDownloadIcs,
}) {
  const [viewMode, setViewMode] = useState('agenda'); // 'agenda' | 'week'
  const [scope, setScope] = useState('all');
  const [showPast, setShowPast] = useState(false);
  const tasks = useMemo(
    () => allTasks.filter(SCOPES.find((s) => s.key === scope).match),
    [allTasks, scope]
  );
  const todayKey = toHcmDateKey(new Date());
  const [weekAnchor, setWeekAnchor] = useState(todayKey);

  const stats = useMemo(() => {
    let todayCount = 0;
    let overdueCount = 0;
    let urgentCount = 0;
    let highCount = 0;
    let mediumCount = 0;
    let lowCount = 0;
    let doneCount = 0;
    for (const t of tasks) {
      if (t.status === 'done') {
        doneCount += 1;
        continue;
      }
      if (isEnded(t)) continue; // cuộc họp đã diễn ra: không còn gì phải làm
      if (toHcmDateKey(t.due_at) === todayKey) todayCount += 1;
      if (isTaskOverdue(t)) overdueCount += 1;
      if (t.priority === 'urgent') urgentCount += 1;
      else if (t.priority === 'high') highCount += 1;
      else if (t.priority === 'medium') mediumCount += 1;
      else if (t.priority === 'low') lowCount += 1;
    }
    return {
      todayCount,
      overdueCount,
      urgentCount,
      highCount,
      mediumCount,
      lowCount,
      doneCount,
    };
  }, [tasks, todayKey]);

  const weekDays = useMemo(() => getWeekDaysFromKey(weekAnchor), [weekAnchor]);

  const tasksByDate = useMemo(() => {
    const map = new Map();
    for (const t of tasks) {
      const key = toHcmDateKey(t.due_at);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(t);
    }
    return map;
  }, [tasks]);

  // Đang tìm kiếm hoặc xem việc đã xong thì hiện hết, không giấu ngày cũ
  const showAllDays = Boolean(filters.search.trim()) || filters.status === 'done';

  const { overdueTasks, agendaGroups, pastGroups, pastCount } = useMemo(() => {
    const groups = Array.from(tasksByDate.entries()).sort(([a], [b]) => a.localeCompare(b));
    if (showAllDays) return { overdueTasks: [], agendaGroups: groups, pastGroups: [], pastCount: 0 };

    const before = groups.filter(([key]) => key < todayKey);
    const past = before
      .map(([key, list]) => [key, list.filter((t) => !isTaskOverdue(t))])
      .filter(([, list]) => list.length > 0)
      .reverse();
    return {
      overdueTasks: before.flatMap(([, list]) => list.filter(isTaskOverdue)),
      agendaGroups: groups.filter(([key]) => key >= todayKey),
      pastGroups: past,
      pastCount: past.reduce((n, [, list]) => n + list.length, 0),
    };
  }, [tasksByDate, todayKey, showAllDays]);

  const renderGroup = ([dateKey, groupTasks]) => (
    <section key={dateKey} className="space-y-2.5">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-bold capitalize text-slate-800 dark:text-slate-100">
          {formatHcmLongDate(dateKey)}
        </h2>
        {dateKey === todayKey && (
          <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[11px] font-semibold">
            Hôm nay
          </span>
        )}
        <span className="text-xs text-slate-400 font-medium">({groupTasks.length})</span>
      </div>
      <div className="space-y-2.5">{groupTasks.map(renderCard)}</div>
    </section>
  );

  const renderCard = (task) => (
    <TaskCard
      key={task.id}
      task={task}
      onToggleDone={onToggleDone}
      onEdit={onEditTask}
      onDelete={onDeleteTask}
      onDownloadIcs={onDownloadIcs}
    />
  );

  return (
    <div className="space-y-5">
      {/* Thống kê nhanh */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/60 dark:bg-red-950/30 p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-300">
            <span className={`w-2 h-2 rounded-full ${stats.urgentCount > 0 ? 'bg-red-600 animate-pulse' : 'bg-red-400'}`} />
            Hỏa tốc
          </div>
          <div className="mt-1 text-2xl font-bold text-red-600 dark:text-red-400">
            {stats.urgentCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Hôm nay</div>
          <div className="mt-1 text-2xl font-bold text-indigo-600 dark:text-indigo-400">
            {stats.todayCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Quá hạn</div>
          <div className="mt-1 text-2xl font-bold text-rose-600 dark:text-rose-400">
            {stats.overdueCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ưu tiên cao</div>
          <div className="mt-1 text-2xl font-bold text-orange-500 dark:text-orange-400">
            {stats.highCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Đã hoàn thành</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {stats.doneCount}
          </div>
        </div>
      </div>

      {/* Lọc theo loại */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mr-1">
          Loại:
        </span>
        {SCOPES.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={scope === key}
            onClick={() => setScope(key)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${
              scope === key
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Bảng chú thích màu cấp độ + lọc nhanh 1 chạm */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mr-1">
          Cấp độ:
        </span>
        <button
          type="button"
          onClick={() => onFiltersChange({ ...filters, priority: 'all' })}
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition ${
            filters.priority === 'all'
              ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700'
          }`}
        >
          Tất cả
        </button>
        {PRIORITY_ORDER.map((level) => {
          const style = PRIORITY_STYLES[level];
          const active = filters.priority === level;
          return (
            <button
              key={level}
              type="button"
              onClick={() =>
                onFiltersChange({ ...filters, priority: active ? 'all' : level })
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border transition ${
                active ? style.pillActive : style.pillIdle
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  active ? 'bg-white' : style.dot
                }`}
              />
              {style.label}
            </button>
          );
        })}
      </div>

      {/* Thanh công cụ lọc & chuyển chế độ xem */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
          <button
            type="button"
            onClick={() => setViewMode('agenda')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              viewMode === 'agenda'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ListTodo className="w-3.5 h-3.5" />
            Danh sách sắp tới
          </button>
          <button
            type="button"
            onClick={() => setViewMode('week')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
              viewMode === 'week'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            Lịch tuần
          </button>
        </div>

        <div className="flex-1 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
              placeholder="Tìm tiêu đề, mô tả..."
              className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <select
            value={filters.status}
            onChange={(e) => onFiltersChange({ ...filters, status: e.target.value })}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="pending">Chờ làm</option>
            <option value="in_progress">Đang làm</option>
            <option value="done">Hoàn thành</option>
          </select>

          <select
            value={filters.priority}
            onChange={(e) => onFiltersChange({ ...filters, priority: e.target.value })}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
          >
            <option value="all">Mọi độ ưu tiên</option>
            <option value="urgent">🔴 Hỏa tốc</option>
            <option value="high">🟠 Cao</option>
            <option value="medium">🟡 Bình thường</option>
            <option value="low">🟢 Thấp</option>
          </select>
        </div>

        <div className="flex items-center gap-2 self-end lg:self-auto">
          <button
            type="button"
            onClick={onRefresh}
            title="Tải lại danh sách"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onImportClick}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold transition"
          >
            <FileUp className="w-4 h-4" />
            Nhập Excel / Word
          </button>
          <button
            type="button"
            onClick={onCreateClick}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Thêm công việc
          </button>
        </div>
      </div>

      {/* Nội dung chính */}
      {loading && tasks.length === 0 ? (
        <div className="py-16 text-center text-sm text-slate-500">Đang tải lịch trình...</div>
      ) : viewMode === 'week' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Tuần {weekDays[0].dayLabel} – {weekDays[6].dayLabel} (UTC+7)
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWeekAnchor(addDaysToDateKey(weekAnchor, -7))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Tuần trước"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setWeekAnchor(todayKey)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                Hôm nay
              </button>
              <button
                type="button"
                onClick={() => setWeekAnchor(addDaysToDateKey(weekAnchor, 7))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Tuần sau"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-7 gap-2.5">
            {weekDays.map((day) => {
              const dayTasks = tasksByDate.get(day.dateKey) || [];
              const isToday = day.dateKey === todayKey;

              return (
                <div
                  key={day.dateKey}
                  className={`rounded-xl border min-h-[180px] flex flex-col bg-white dark:bg-slate-900 ${
                    isToday
                      ? 'border-indigo-400 dark:border-indigo-500 ring-1 ring-indigo-400/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div
                    className={`px-3 py-2 border-b flex items-center justify-between ${
                      isToday
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800'
                        : 'border-slate-100 dark:border-slate-800'
                    }`}
                  >
                    <div>
                      <div className="text-[11px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                        {day.weekdayLabel}
                      </div>
                      <div
                        className={`text-sm font-bold ${
                          isToday ? 'text-indigo-600 dark:text-indigo-400' : ''
                        }`}
                      >
                        {day.dayLabel}
                      </div>
                    </div>
                    {dayTasks.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] font-bold">
                        {dayTasks.length}
                      </span>
                    )}
                  </div>

                  <div className="p-2 space-y-2 flex-1">
                    {dayTasks.length === 0 ? (
                      <div className="h-full flex items-center justify-center text-[11px] text-slate-400 py-6">
                        Trống
                      </div>
                    ) : (
                      dayTasks.map((task) => (
                        <TaskCard
                          key={task.id}
                          task={task}
                          compact
                          onToggleDone={onToggleDone}
                          onEdit={onEditTask}
                          onDelete={onDeleteTask}
                          onDownloadIcs={onDownloadIcs}
                        />
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : tasks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 px-6 text-center">
          <CalendarDays className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-3" />
          <h3 className="text-base font-semibold">
            {allTasks.length > 0 ? 'Không có mục nào thuộc loại này' : 'Chưa có công việc nào'}
          </h3>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Hãy lưu công việc từ Chrome Extension hoặc nhấn nút "Thêm công việc" để bắt đầu.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {overdueTasks.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-sm font-bold text-rose-600 dark:text-rose-400">
                Quá hạn, chưa xong ({overdueTasks.length})
              </h2>
              <div className="space-y-2.5">{overdueTasks.map(renderCard)}</div>
            </section>
          )}

          {agendaGroups.map(renderGroup)}

          {agendaGroups.length === 0 && (
            <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">
              Từ hôm nay trở đi chưa có lịch hay việc nào.
            </p>
          )}

          {pastCount > 0 && (
            <button
              type="button"
              aria-expanded={showPast}
              onClick={() => setShowPast((v) => !v)}
              className="w-full py-2.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {showPast ? 'Ẩn các ngày đã qua' : `Xem các ngày đã qua (${pastCount} mục)`}
            </button>
          )}
          {showPast && pastGroups.map(renderGroup)}
        </div>
      )}
    </div>
  );
}
