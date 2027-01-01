import { useCallback, useEffect, useState } from 'react';
import {
  CalendarCheck2,
  LogOut,
  Moon,
  Settings,
  Sun,
} from 'lucide-react';
import AuthScreen from './components/AuthScreen.jsx';
import ImportModal from './components/ImportModal.jsx';
import PWABanner from './components/PWABanner.jsx';
import ScheduleView from './components/ScheduleView.jsx';
import SettingsView from './components/SettingsView.jsx';
import TaskModal from './components/TaskModal.jsx';
import { usePWA } from './hooks/usePWA.js';
import { api } from './lib/api.js';
import { isSupabaseConfigured, supabase } from './lib/supabase.js';
import { addDaysToDateKey, toHcmDateKey } from './utils/timezone.js';

export default function App() {
  const { canInstall, install, needRefresh, applyUpdate } = usePWA();
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);

  const [tab, setTab] = useState(() =>
    window.location.pathname === '/settings' ? 'settings' : 'schedule'
  );
  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('taskflow-theme');
    if (saved) return saved === 'dark';
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  const [profile, setProfile] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [loadingTasks, setLoadingTasks] = useState(false);
  const [filters, setFilters] = useState({
    status: 'all',
    priority: 'all',
    search: '',
  });

  const [modalState, setModalState] = useState({ open: false, task: null });
  const [importOpen, setImportOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const notify = useCallback((type, text) => {
    setToast({ type, text, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev && Date.now() - prev.id >= 3200 ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('taskflow-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session || null);
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession || null);
      setAuthReady(true);
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  // Đọc trạng thái redirect từ Google OAuth callback (/settings?google=connected)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const googleStatus = params.get('google');
    if (!googleStatus) return;

    setTab('settings');
    if (googleStatus === 'connected') {
      notify('success', 'Kết nối Google Calendar thành công!');
    } else {
      const reason = params.get('reason') || 'unknown';
      notify('error', `Kết nối Google Calendar thất bại (${reason}).`);
    }
    window.history.replaceState({}, '', '/settings');
  }, [notify]);

  const token = session?.access_token;

  const loadProfile = useCallback(async () => {
    if (!token) return;
    try {
      const res = await api.getProfile(token);
      setProfile(res.profile);
    } catch (err) {
      notify('error', `Không tải được hồ sơ: ${err.message}`);
    }
  }, [token, notify]);

  const loadTasks = useCallback(async () => {
    if (!token) return;
    setLoadingTasks(true);
    try {
      const search = filters.search.trim();
      // Danh sách trả về từ cũ tới mới và có giới hạn: chỉ lấy 90 ngày gần đây để việc mới
      // không bị đẩy ra ngoài. Khi tìm kiếm hoặc xem việc đã xong thì lấy tất cả.
      const everything = search || filters.status === 'done';
      const res = await api.listTasks(token, {
        status: filters.status,
        priority: filters.priority,
        search: search || undefined,
        from: everything ? undefined : addDaysToDateKey(toHcmDateKey(), -90),
        limit: 500,
      });
      setTasks(res.tasks || []);
    } catch (err) {
      notify('error', `Không tải được danh sách công việc: ${err.message}`);
    } finally {
      setLoadingTasks(false);
    }
  }, [token, filters.status, filters.priority, filters.search, notify]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadTasks();
    }, filters.search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [loadTasks, filters.search]);

  function switchTab(nextTab) {
    setTab(nextTab);
    window.history.replaceState({}, '', nextTab === 'settings' ? '/settings' : '/');
  }

  async function handleSaveTask(payload, taskId) {
    if (taskId) {
      const res = await api.updateTask(token, taskId, payload);
      setTasks((prev) =>
        prev
          .map((t) => (t.id === taskId ? res.task : t))
          .sort((a, b) => new Date(a.due_at) - new Date(b.due_at))
      );
      notify('success', 'Đã cập nhật công việc.');
    } else {
      const res = await api.syncTask(token, payload);
      if (res.duplicate) {
        notify('info', 'Công việc này đã tồn tại trong lịch trình.');
      } else {
        notify('success', 'Đã thêm công việc mới.');
        await loadTasks();
      }
    }
  }

  async function handleToggleDone(task) {
    const nextStatus = task.status === 'done' ? 'pending' : 'done';
    try {
      const res = await api.updateTask(token, task.id, { status: nextStatus });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      notify(
        'success',
        nextStatus === 'done' ? 'Đã đánh dấu hoàn thành.' : 'Đã mở lại công việc.'
      );
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleDeleteTask(task) {
    try {
      await api.deleteTask(token, task.id);
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      notify('success', 'Đã xóa công việc.');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleDownloadIcs(task) {
    try {
      await api.downloadTaskIcs(token, task.id);
      notify('success', 'Đã tải file .ics — mở file để thêm vào Lịch điện thoại.');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    setProfile(null);
    setTasks([]);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        Đang khởi động TaskFlow...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen />;
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/85 dark:bg-slate-900/85 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => switchTab('schedule')}
              className="flex items-center gap-2.5"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-indigo-500 text-white flex items-center justify-center shadow-sm">
                <CalendarCheck2 className="w-5 h-5" />
              </div>
              <div className="text-left hidden sm:block">
                <div className="text-sm font-bold leading-none">TaskFlow</div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1">
                  Asia/Ho_Chi_Minh (UTC+7)
                </div>
              </div>
            </button>

            <nav className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => switchTab('schedule')}
                className={`px-3 py-2 rounded-lg text-xs font-semibold transition ${
                  tab === 'schedule'
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                Lịch trình
              </button>
              <button
                type="button"
                onClick={() => switchTab('settings')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition ${
                  tab === 'settings'
                    ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
                Cài đặt
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400 mr-1">
              {profile?.email || session.user?.email}
            </span>
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              title="Đổi giao diện Sáng / Tối"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              title="Đăng xuất"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 text-xs font-semibold transition"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        {tab === 'schedule' ? (
          <ScheduleView
            tasks={tasks}
            loading={loadingTasks}
            filters={filters}
            onFiltersChange={setFilters}
            onRefresh={loadTasks}
            onCreateClick={() => setModalState({ open: true, task: null })}
            onImportClick={() => setImportOpen(true)}
            onEditTask={(task) => setModalState({ open: true, task })}
            onToggleDone={handleToggleDone}
            onDeleteTask={handleDeleteTask}
            onDownloadIcs={handleDownloadIcs}
          />
        ) : (
          <SettingsView
            sessionToken={token}
            profile={profile}
            onProfileUpdated={setProfile}
            notify={notify}
          />
        )}
      </main>

      <TaskModal
        open={modalState.open}
        task={modalState.task}
        onClose={() => setModalState({ open: false, task: null })}
        onSave={handleSaveTask}
      />

      <ImportModal
        open={importOpen}
        sessionToken={token}
        onClose={() => setImportOpen(false)}
        onImported={loadTasks}
        notify={notify}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg text-sm font-medium border transition ${
            toast.type === 'success'
              ? 'bg-emerald-600 border-emerald-500 text-white'
              : toast.type === 'error'
              ? 'bg-rose-600 border-rose-500 text-white'
              : 'bg-slate-900 border-slate-700 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* PWA: Update + Install banners */}
      <PWABanner
        needRefresh={needRefresh}
        onUpdate={applyUpdate}
        canInstall={canInstall}
        onInstall={install}
      />
    </div>
  );
}
