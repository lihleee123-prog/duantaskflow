/**
 * TaskFlow Collector - Manifest V3 Service Worker
 * Thực hiện toàn bộ request API ở background để tránh lỗi CORS/Mixed Content trên trang nguồn
 * và giữ API Token tách biệt khỏi DOM của bên thứ ba.
 */

importScripts('filter.js', 'workload.js');

const DEFAULT_CONFIG = {
  backendUrl: 'https://taskflow-kaiv.onrender.com',
  apiToken: '',
};

const REQUEST_TIMEOUT_MS = 60000; // server lâu không dùng có thể cần gần một phút để khởi động lại

function normalizeBaseUrl(url) {
  return String(url || '')
    .trim()
    .replace(/\/+$/, '');
}

async function getConfig() {
  const stored = await chrome.storage.sync.get(DEFAULT_CONFIG);
  return {
    backendUrl: normalizeBaseUrl(stored.backendUrl || DEFAULT_CONFIG.backendUrl),
    apiToken: String(stored.apiToken || '').trim(),
  };
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function parseErrorMessage(response) {
  try {
    const data = await response.json();
    if (data?.details?.length) {
      return `${data.error || 'Lỗi dữ liệu'} (${data.details.map((d) => d.message).join('; ')})`;
    }
    return data?.error || data?.message || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status} ${response.statusText || ''}`.trim();
  }
}

async function handleTestConnection(overrideConfig) {
  const stored = await getConfig();
  const backendUrl = normalizeBaseUrl(overrideConfig?.backendUrl ?? stored.backendUrl);
  const apiToken = String(overrideConfig?.apiToken ?? stored.apiToken).trim();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return {
      ok: false,
      error: 'Backend URL không hợp lệ (cần bắt đầu bằng http:// hoặc https://).',
    };
  }

  if (!apiToken) {
    return {
      ok: false,
      error: 'Vui lòng nhập API Token cá nhân lấy từ trang Cài đặt TaskFlow.',
    };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/profile`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiToken}`,
      },
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      profile: data.profile,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Kết nối quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không kết nối được tới ${backendUrl}. Kiểm tra server đã chạy và host_permissions trong manifest.json.`,
    };
  }
}

/** Đường lưu hàng loạt của server không nhận tên người được giao, nên việc đã giao gửi riêng từng việc. */
async function handleSyncAllTasks(items) {
  const given = Array.isArray(items) ? items.filter((x) => x.assignee) : [];
  if (!given.length) return saveBatch(items);
  const rest = items.filter((x) => !x.assignee);
  const sum = rest.length ? await saveBatch(rest) : { ok: true, createdCount: 0, duplicateCount: 0, errorCount: 0 };
  if (!sum.ok) return sum;
  for (const item of given) {
    const res = await handleSyncTask(item);
    if (!res.ok && !sum.createdCount && !sum.duplicateCount && !isRejected(res)) return res; // mất mạng, sai token
    sum[!res.ok ? 'errorCount' : res.duplicate ? 'duplicateCount' : 'createdCount']++;
  }
  return sum;
}

async function saveBatch(items) {  const { backendUrl, apiToken } = await getConfig();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return { ok: false, error: 'Chưa cấu hình Backend URL hợp lệ trong popup extension.' };
  }

  if (!apiToken) {
    return { ok: false, error: 'Chưa nhập API Token. Mở biểu tượng TaskFlow trên thanh công cụ để cài đặt.' };
  }

  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Không có công việc nào để lưu.' };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/tasks/import/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify({ items }),
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      createdCount: data.createdCount ?? 0,
      duplicateCount: data.duplicateCount ?? 0,
      errorCount: data.errorCount ?? 0,
      message: data.message,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Gửi dữ liệu quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không thể kết nối Backend (${backendUrl}). Kiểm tra mạng hoặc server.`,
    };
  }
}

async function handleSyncTask(payload) {
  const { backendUrl, apiToken } = await getConfig();

  if (!backendUrl || !/^https?:\/\//i.test(backendUrl)) {
    return { ok: false, error: 'Chưa cấu hình Backend URL hợp lệ trong popup extension.' };
  }

  if (!apiToken) {
    return { ok: false, error: 'Chưa nhập API Token. Mở biểu tượng TaskFlow trên thanh công cụ để cài đặt.' };
  }

  try {
    const res = await fetchWithTimeout(`${backendUrl}/api/tasks/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const msg = await parseErrorMessage(res);
      return { ok: false, status: res.status, error: msg };
    }

    const data = await res.json();
    return {
      ok: true,
      status: res.status,
      duplicate: Boolean(data.duplicate),
      message: data.message,
      task: data.task,
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, error: 'Gửi dữ liệu quá thời gian chờ (timeout).' };
    }
    return {
      ok: false,
      error: `Không thể kết nối Backend (${backendUrl}). Kiểm tra mạng hoặc server.`,
    };
  }
}

/** Gọi API app, trả về { ok, status, data, error }. */
async function callApp(path, options = {}) {
  const { backendUrl, apiToken } = await getConfig();
  if (!/^https?:\/\//i.test(backendUrl) || !apiToken) return { ok: false, error: 'Chưa nhập API Token.' };
  try {
    const res = await fetchWithTimeout(`${backendUrl}${path}`, {
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Bearer ${apiToken}` },
    });
    if (!res.ok) return { ok: false, status: res.status, error: await parseErrorMessage(res) };
    return { ok: true, status: res.status, data: await res.json() };
  } catch (err) {
    return { ok: false, error: err.name === 'AbortError' ? 'Server phản hồi quá lâu.' : 'Không kết nối được tới server TaskFlow.' };
  }
}

/** Nạp CSS + script vào những khung chưa có (iframe mới mở hoặc vừa chuyển trang). */
async function injectMissingFrames(tabId) {
  const probe = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: () => Boolean(globalThis.TaskFlowCollectFrame),
  });
  const frameIds = probe.filter((r) => r.result === false).map((r) => r.frameId);
  if (!frameIds.length) return;
  const target = { tabId, frameIds };
  await chrome.scripting.insertCSS({ target, files: ['content.css'] });
  await chrome.scripting.executeScript({ target, files: ['filter.js', 'scanner.js', 'pager.js', 'content.js'] });
}

/** Quét mọi khung của tab. */
async function handleCollectFrames(tabId) {
  if (!tabId) return { ok: false, error: 'Không xác định được tab.' };
  const target = { tabId, allFrames: true };
  try {
    await injectMissingFrames(tabId);
    const results = await chrome.scripting.executeScript({
      target,
      func: () => globalThis.TaskFlowCollectFrame?.() ?? null,
    });
    return { ok: true, frames: results.map((r) => r.result).filter(Boolean) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// TỰ ĐỘNG LỌC VÀ GỬI
// content.js gửi các mục quét được → lọc → hàng đợi → gửi → ghi sổ để không gửi lại
// ═══════════════════════════════════════════════════════════════════════════

const SOURCE_URL = 'https://quangtriwork.quangtri.gov.vn/';
const SITE_SCRIPT_ID = 'tf-sites';

/** Các trang người dùng đã bật trong popup: [{ origin, pages: [địa chỉ tự mở khi kiểm tra định kỳ] }] */
const getSites = async () => (await chrome.storage.sync.get({ sites: [] })).sites;

/** Chỉ tự gửi từ QuangTriWork và trang đã bật; trang khác vẫn bấm tay. */
async function isAutoSite(url) {
  const origin = TaskFlowFilter.originOf(url);
  return Boolean(origin) && (origin === TaskFlowFilter.originOf(SOURCE_URL) || (await getSites()).some((x) => x.origin === origin));
}

/** Đăng ký để script tự nạp mỗi khi mở các trang đã bật. */
let siteChain = Promise.resolve();
function syncSites() {
  siteChain = siteChain.then(async () => {
    const wanted = (await getSites()).map((x) => `${x.origin}/*`);
    const allowed = await Promise.all(wanted.map((m) => chrome.permissions.contains({ origins: [m] })));
    const matches = wanted.filter((_, i) => allowed[i]);
    const current = await chrome.scripting.getRegisteredContentScripts({ ids: [SITE_SCRIPT_ID] });
    if (current.length) await chrome.scripting.unregisterContentScripts({ ids: [SITE_SCRIPT_ID] });
    if (!matches.length) return;
    await chrome.scripting.registerContentScripts([{
      id: SITE_SCRIPT_ID, matches, css: ['content.css'], js: ['filter.js', 'scanner.js', 'pager.js', 'content.js'],
      runAt: 'document_idle', allFrames: true, persistAcrossSessions: true,
    }]);
  }).catch((err) => console.warn('TaskFlow: không đăng ký được trang', err));
  return siteChain;
}
// ledger[khóa] = { s, t, id, src, maybe, list, keep, hide }
//   id: mã việc trên app · src: trang nguồn đang ghi chưa xong · maybe: có dấu hiệu đã xong
//   list: danh sách "chờ xử lý" chứa mục này · keep: người dùng đã quyết, không tự đánh dấu nữa · hide: ẩn lời nhắc
// done = các việc chờ đánh dấu xong trên app
const EMPTY_STATE = { ledger: {}, pending: [], done: [], review: [], log: [], lastError: '', lastScan: 0, lastProbe: null };

async function getFilterConfig() {
  const { filter } = await chrome.storage.sync.get({ filter: null });
  return TaskFlowFilter.mergeConfig(filter);
}

const getState = () => chrome.storage.local.get(EMPTY_STATE);

// Nhiều khung có thể báo về cùng lúc → xử lý lần lượt để không gửi trùng
let chain = Promise.resolve();
function inOrder(job) {
  const run = chain.then(job, job);
  chain = run.catch(() => {});
  return run;
}

function addLog(state, payload, status, reasons, error) {
  state.log.unshift({ t: Date.now(), title: payload.title, due: payload.due_at || '', status, reasons: reasons || [], error: error || '' });
  state.log.length = Math.min(state.log.length, 40);
}

/** Số trên biểu tượng: lỗi gửi → văn bản cần chọn hạn → việc quá hạn và việc hôm nay còn lại. */
async function updateBadge(state) {
  const review = state.review.length;
  const work = TaskFlowWorkload.summarize((await getApp()).tasks);
  const left = work.overdue.length + work.today.length;
  const n = review || left;
  await chrome.action.setBadgeBackgroundColor({ color: state.lastError ? '#b91c1c' : review ? '#d97706' : '#4f46e5' });
  await chrome.action.setBadgeText({ text: state.lastError ? '!' : n ? String(n) : '' });
  await chrome.action.setTitle({ title: left ? `TaskFlow: ${work.overdue.length} quá hạn, ${work.today.length} hôm nay` : 'TaskFlow Collector' });
}

// ─── Bản chụp danh sách việc trên app, để so với trang nguồn và hiện trong popup ───

const APP_DAYS = 90;
const getApp = async () => (await chrome.storage.local.get({ app: { t: 0, tasks: [], error: '' } })).app;

async function fetchAppTasks() {
  const from = new Date(Date.now() + 7 * 3600e3 - APP_DAYS * 864e5).toISOString().slice(0, 10);
  const tasks = [];
  for (let page = 0; page < 4; page++) {
    const res = await callApp(`/api/tasks?from=${from}&limit=500&offset=${tasks.length}`);
    if (!res.ok) return res;
    const batch = Array.isArray(res.data?.tasks) ? res.data.tasks : [];
    tasks.push(...batch);
    if (batch.length < 500) break;
  }
  // Chỉ giữ những gì cần hiển thị và so khớp
  const slim = ({ id, title, due_at, status, priority, source_url, kind, assignee, updated_at, description }) =>
    ({ id, title, due_at, status, priority, source_url, kind, assignee, updated_at, description: String(description || '').slice(0, 300) });
  return { ok: true, tasks: tasks.map(slim) };
}

let refreshing = null;
/** Tải lại danh sách việc trên app. Lỗi thì giữ bản cũ và ghi lại lý do. */
function refreshApp(maxAgeMs = 0) {
  refreshing = refreshing || (async () => {
    const old = await getApp();
    if (old.t && Date.now() - old.t < maxAgeMs) return { ok: true };
    const startedAt = Date.now();
    const config = JSON.stringify(await getConfig());
    const res = await fetchAppTasks();
    return inOrder(async () => {
      if (JSON.stringify(await getConfig()) !== config) return { ok: false, error: 'Vừa đổi tài khoản.' };
      const now = await getApp();
      if (!res.ok) {
        await chrome.storage.local.set({ app: { ...now, error: res.error } });
        return { ok: false, error: res.error };
      }
      // Việc vừa đổi trạng thái trong lúc đang tải thì giữ trạng thái mới
      const fresh = new Map(now.tasks.filter((t) => t.changedAt > startedAt).map((t) => [t.id, t]));
      await chrome.storage.local.set({ app: { t: Date.now(), error: '', tasks: res.tasks.map((t) => fresh.get(t.id) || t) } });
      await updateBadge(await getState());
      return { ok: true };
    });
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function setAppStatus(id, status) {
  const res = await callApp(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  if (!res.ok) return res;
  const app = await getApp();
  const at = Date.now();
  app.tasks = app.tasks.map((t) => (t.id === id ? { ...t, status, updated_at: new Date(at).toISOString(), changedAt: at } : t));
  await chrome.storage.local.set({ app });
  return res;
}

/** 4xx trừ các mã "thử lại sau" → server từ chối hẳn. */
const isRejected = (res) => !res.ok && res.status >= 400 && res.status < 500 && ![401, 403, 408, 409, 429].includes(res.status);

/** Đánh dấu xong trên app những việc mà trang nguồn đã ghi hoàn thành. Trả về các việc vừa đánh dấu. */
async function flushDone(state) {
  const marked = [];
  while (state.done.length) {
    const op = state.done[0];
    const entry = state.ledger[op.key];
    let app = await getApp();
    let task = TaskFlowWorkload.finder(app.tasks)(op.key, entry);
    if (!task && !entry?.id && !(app.t > op.t)) {
      // Mục gửi từ bản extension cũ chưa nhớ mã việc → tải danh sách để tìm
      const res = await fetchAppTasks();
      if (!res.ok) { state.lastError = res.error; break; }
      app = { t: Date.now(), error: '', tasks: res.tasks };
      await chrome.storage.local.set({ app });
      task = TaskFlowWorkload.finder(app.tasks)(op.key, entry);
    }
    const id = entry?.id || task?.id;
    if (id && !entry?.keep && task?.status !== 'done') {
      const res = await setAppStatus(id, 'done');
      if (!res.ok && !isRejected(res)) { state.lastError = res.error; break; }
      if (res.ok) {
        const title = task?.title || res.data?.task?.title || op.title;
        addLog(state, { title, due_at: op.due }, 'done', [`Trang nguồn ghi: ${op.why}`]);
        Object.assign(state.log[0], { id, key: op.key });
        marked.push(op.who ? `${op.who} đã xong: ${TaskFlowWorkload.shortTitle({ title })}` : title);
      }
    }
    state.done.shift();
    state.ledger[op.key] = { ...entry, ...(id ? { id } : {}), s: 'done', t: Date.now() };
    await chrome.storage.local.set(state);
  }
  return marked;
}

function notify(title, message, urgent) {
  return chrome.notifications
    .create({ type: 'basic', iconUrl: 'icons/icon128.png', title, message: message.slice(0, 300), priority: urgent ? 2 : 0, requireInteraction: Boolean(urgent) })
    .catch(() => {});
}

/** Gửi hàng đợi. Mất mạng hoặc sai token thì giữ lại, 5 phút sau thử tiếp. */
async function flushPending(state) {
  const sent = [];
  state.lastError = '';
  while (state.pending.length) {
    const { key, payload, reasons, urgent } = state.pending[0];
    const res = await handleSyncTask(payload);
    const rejected = isRejected(res);
    if (!res.ok && !rejected && res.status !== 409) {
      state.lastError = res.error || 'Không gửi được.';
      break;
    }
    const status = rejected ? 'failed' : res.duplicate || res.status === 409 ? 'duplicate' : 'sent';
    state.pending.shift();
    state.ledger[key] = { ...state.ledger[key], s: status, t: Date.now(), ...(res.task?.id ? { id: res.task.id } : {}) };
    addLog(state, payload, status, payload.assignee ? [`giao ${payload.assignee}`] : reasons, rejected ? res.error : '');
    if (status === 'sent') sent.push({ payload, urgent });
    await chrome.storage.local.set(state); // ghi ngay từng mục, service worker có thể bị tắt giữa chừng
  }
  const marked = state.lastError ? [] : await flushDone(state);
  if (marked.length) await notify(`Đã đánh dấu xong ${marked.length} việc`, `${marked.slice(0, 3).map((x) => x.slice(0, 80)).join('\n')}\nTrang nguồn ghi đã hoàn thành. Mở extension nếu muốn mở lại.`);
  if (state.pending.length || state.done.length) await chrome.alarms.create('tf-flush', { periodInMinutes: 5 });
  else await chrome.alarms.clear('tf-flush');
  return sent;
}

const showTime = (iso) => `${iso.slice(11, 16)} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

async function announce(sent, review) {
  for (const { payload } of sent.filter((x) => x.urgent && !TaskFlowWorkload.isDelegated(x.payload)).slice(0, 3)) {
    await notify('Văn bản / lịch KHẨN', `${showTime(payload.due_at)} · ${payload.title}`, true);
  }
  // Việc mình giao đi: báo riêng, ghi rõ giao cho ai
  const given = sent.map((x) => x.payload).filter(TaskFlowWorkload.isDelegated);
  if (given.length) {
    const { title, message } = TaskFlowWorkload.givenNotice(given);
    await notify(title, message);
  }
  const isTop = (x) => (x.payload.priority === 'high' ? 1 : 0); // việc dành cho lãnh đạo Sở lên đầu
  const rest = sent.filter((x) => !x.urgent && !TaskFlowWorkload.isDelegated(x.payload)).sort((a, b) => isTop(b) - isTop(a));
  if (rest.length) {
    const lines = rest.slice(0, 3).map(({ payload }) => `${showTime(payload.due_at)} · ${payload.title.slice(0, 70)}`);
    await notify(`Đã thêm ${rest.length} mục vào lịch trình`, lines.join('\n'));
  }
  if (review.length) await notify(`${review.length} văn bản cần bạn chọn hạn`, review.slice(0, 3).map((r) => r.title.slice(0, 80)).join('\n'));
}

/**
 * So các mục đang thấy trên trang với sổ: mục nào trang nguồn ghi đã xong, mục nào vẫn mở,
 * mục nào đã rời khỏi danh sách "chờ xử lý".
 */
function trackProgress(state, items, cfg, tasks) {
  const find = TaskFlowWorkload.finder(tasks);
  for (const item of items) {
    const key = TaskFlowFilter.keyOf(item.payload);
    const { finished, sure, open } = TaskFlowFilter.progressOf(item, cfg);
    let entry = state.ledger[key];
    if (!entry && finished) {
      const task = find(key); // việc bạn tự bấm lưu, chưa có trong sổ
      if (task && !TaskFlowWorkload.isDone(task)) entry = state.ledger[key] = { s: 'duplicate', t: Date.now(), id: task.id };
    }
    if (!entry || !['sent', 'duplicate', 'done'].includes(entry.s)) continue;
    delete entry.maybe;
    delete entry.src;
    if (open) entry.src = { why: open.slice(0, 80), t: Date.now() };
    if (!finished || entry.keep || entry.s === 'done') continue;
    if (!sure || !cfg.autoDone) entry.maybe = { why: `Trang nguồn ghi: ${finished}`, t: Date.now() };
    else if (!state.done.some((x) => x.key === key)) {
      state.done.push({ key, title: item.payload.title, due: item.payload.due_at || '', who: item.payload.assignee || '', why: finished, t: Date.now() });
    }
  }
}

/** Đã đọc trọn danh sách "chờ xử lý": mục từng ở đó mà nay không còn thì có thể đã xử lý xong. Chỉ gợi ý, không tự đánh dấu. */
function trackMissing(state, { id, name, keys }) {
  const onPage = new Set(keys);
  const titleOf = (k) => k.slice(0, k.lastIndexOf('|'));
  // Cùng tên mà mới xuất hiện sau mục cũ thì là đổi hạn. Việc lặp hằng tuần có nhiều mục cùng tên, vào sổ cùng lúc.
  const newerTwin = (key, entry) => keys.some((k) => titleOf(k) === titleOf(key) && (state.ledger[k]?.t ?? Infinity) > entry.t + 60000);
  for (const [key, entry] of Object.entries(state.ledger)) {
    if (entry.list !== id || entry.keep || entry.maybe || !['sent', 'duplicate'].includes(entry.s)) continue;
    if (onPage.has(key) || newerTwin(key, entry)) continue; // còn đó, hoặc chỉ đổi hạn
    entry.maybe = { why: `Không còn trong "${name}"`, t: Date.now() };
    delete entry.src;
  }
}

/** content.js báo: vừa đọc trọn một danh sách (mọi trang). */
async function handleListSeen(list, tab) {
  if (!Array.isArray(list?.keys) || !list.keys.length || !list.id) return { ok: false };
  if (!(await getFilterConfig()).auto || !(await isAutoSite(tab?.url))) return { ok: true, off: true };
  return inOrder(async () => {
    const state = await getState();
    trackMissing(state, { id: String(list.id).slice(0, 600), name: String(list.name || '').slice(0, 80), keys: list.keys.map(String) });
    await chrome.storage.local.set({ ledger: state.ledger });
    return { ok: true };
  });
}

/** Người dùng bấm trong popup: đánh dấu xong, mở lại, hoặc bỏ qua lời gợi ý. */
function handleSetStatus({ id, key, status }) {
  return inOrder(async () => {
    const res = await setAppStatus(id, status);
    if (!res.ok) return { ok: false, error: res.error };
    const state = await getState();
    const task = (await getApp()).tasks.find((t) => t.id === id) || res.data?.task || {};
    const find = TaskFlowWorkload.finder([task]);
    const ledgerKey = key || Object.keys(state.ledger).find((k) => find(k, state.ledger[k]));
    const entry = state.ledger[ledgerKey];
    if (entry) {
      delete entry.maybe;
      entry.id = id;
      entry.keep = true; // từ giờ theo ý người dùng
      if (status === 'done') entry.s = 'done';
      else if (entry.s === 'done') entry.s = 'duplicate';
      state.done = state.done.filter((x) => x.key !== ledgerKey);
    }
    for (const l of state.log) if (l.id === id) delete l.id; // nút "Mở lại" chỉ ở lần gần nhất
    addLog(state, { title: task.title || '', due_at: '' }, status === 'done' ? 'done' : 'reopened', ['bạn bấm trong extension']);
    if (status === 'done') Object.assign(state.log[0], { id, key: ledgerKey });
    await chrome.storage.local.set(state);
    await updateBadge(state);
    return { ok: true };
  });
}

function handleDismiss({ key, what }) {
  return inOrder(async () => {
    const state = await getState();
    const { ledger } = state;
    if (what === 'review') {
      state.review = state.review.filter((x) => x.key !== key);
      await chrome.storage.local.set({ review: state.review });
      await updateBadge(state);
      return { ok: true };
    }
    if (!ledger[key]) return { ok: true };
    if (what === 'maybe') { delete ledger[key].maybe; ledger[key].keep = true; } else ledger[key].hide = true;
    await chrome.storage.local.set({ ledger });
    return { ok: true };
  });
}

/** Chữ trên nút cạnh từng mục: app đã xong thì hiện "Đã xong", có sẵn trên app thì hiện "Đã có". */
function statusesFor(state, keys, tasks) {
  const find = TaskFlowWorkload.finder(tasks);
  const out = {};
  for (const key of keys) {
    const entry = state.ledger[key];
    const task = find(key, entry);
    const status = task && TaskFlowWorkload.isDone(task) ? 'done' : entry ? (entry.s === 'done' ? (task ? 'saved' : 'done') : entry.s) : task ? 'saved' : '';
    if (status) out[key] = status;
  }
  return out;
}

async function handleAutoFilter(items, tab) {
  const cfg = await getFilterConfig();
  if (!cfg.auto || !Array.isArray(items) || !(await isAutoSite(tab?.url))) return { ok: true, off: true, statuses: {} };
  if (!(await getConfig()).apiToken) return { ok: false, error: 'Chưa nhập API Token.' };

  return inOrder(async () => {
    const state = await getState();
    const newReview = [];
    const onPage = new Set(items.map((item) => TaskFlowFilter.keyOf(item.payload)));
    for (const item of items) {
      const verdict = TaskFlowFilter.judge(item, cfg);
      if (!verdict) continue;
      const { key, payload, reasons, urgent } = verdict;
      if (state.ledger[key]) {
        if (item.list) state.ledger[key].list = item.list;
        continue;
      }

      if (verdict.action === 'review') {
        const r = { key, title: payload.title, url: payload.source_url, reasons, t: Date.now() };
        state.review.unshift(r);
        newReview.push(r);
        state.ledger[key] = { s: 'review', t: Date.now() };
        continue;
      }
      // Cùng tên, cùng ngày, khác giờ → có thể lịch vừa đổi giờ
      const sameDay = `${key.slice(0, key.lastIndexOf('|'))}|${payload.due_at.slice(0, 10)}`;
      const before = Object.keys(state.ledger).find((k) => k.startsWith(sameDay));
      if (before) {
        const oldDue = before.slice(before.lastIndexOf('|') + 1);
        if (!onPage.has(before)) {
          // Trang lịch hiện trọn ngày: giờ cũ không còn → đúng là đổi giờ, nhờ server dời mục cũ.
          // Danh sách nhiều trang thì không chắc (mục cũ có thể ở trang khác) → chỉ ghi chú.
          if (item.calendar) {
            payload.previous_due_at = oldDue;
            delete state.ledger[before];
          }
          payload.description = `⚠ ${item.calendar ? 'Đã' : 'Có thể đã'} đổi giờ, trước đó là ${showTime(oldDue)} · ${payload.description}`;
        }
      }
      state.pending.push({ key, payload, reasons, urgent });
      state.ledger[key] = { s: 'pending', t: Date.now(), ...(item.list ? { list: item.list } : {}) };
    }
    trackProgress(state, items, cfg, (await getApp()).tasks);
    state.review.length = Math.min(state.review.length, 50);
    state.lastScan = Date.now();
    for (const [k, v] of Object.entries(state.ledger)) if (Date.now() - v.t > 180 * 864e5) delete state.ledger[k];
    await chrome.storage.local.set(state);

    const sent = state.pending.length || state.done.length ? await flushPending(state) : [];
    await chrome.storage.local.set(state);
    await updateBadge(state);
    await announce(sent, newReview);
    const statuses = statusesFor(state, onPage, (await getApp()).tasks);
    // Không chờ: tải lại danh sách trên app để lần sau so cho đúng. Vừa gửi mục mới thì tải ngay.
    refreshApp(sent.length ? 0 : 15 * 60e3).catch(() => {});
    return { ok: !state.lastError, error: state.lastError, statuses };
  });
}

function retryPending() {
  return inOrder(async () => {
    const state = await getState();
    const sent = await flushPending(state);
    await chrome.storage.local.set(state);
    await updateBadge(state);
    await announce(sent, []);
    return { ok: !state.lastError, error: state.lastError };
  });
}

// ─── Tự mở trang kiểm tra định kỳ (mặc định tắt) ────────────────────────────

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** Hỏi trạng thái định kỳ: sự kiện onUpdated có thể đã bắn trước khi kịp lắng nghe. */
async function waitLoaded(tabId, timeout = 40000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === 'complete' && /^https?:/.test(tab.url || '')) return;
    await delay(500);
  }
}

async function closeProbeTab() {
  const { probeTab } = await chrome.storage.session.get({ probeTab: null });
  if (probeTab) await chrome.tabs.remove(probeTab).catch(() => {});
  await chrome.storage.session.remove('probeTab');
}

/** Chờ content.js đọc xong các trang của danh sách, tối đa 90 giây. */
async function waitPaging(tabId) {
  let quiet = 0;
  for (let i = 0; i < 60 && quiet < 2; i++) {
    const busy = await chrome.scripting
      .executeScript({ target: { tabId, allFrames: true }, func: () => globalThis.TaskFlowPagingBusy?.() ?? false })
      .then((res) => res.some((r) => r.result), () => true); // đang tải lại giữa chừng
    quiet = busy ? 0 : quiet + 1;
    await delay(1500);
  }
}

/** Mở một trang ở tab nền riêng, để bộ lọc chạy rồi đóng lại. Không đụng tab bạn đang dùng. */
async function visitPage(url) {
  const host = new URL(url).hostname;
  await closeProbeTab();
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    await chrome.storage.session.set({ probeTab: tab.id });
    await waitLoaded(tab.id);
    await delay(4000);
    await injectMissingFrames(tab.id);
    const isHome = url === SOURCE_URL;
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: async (home) => {
        if (home) return { calendars: (await globalThis.TaskFlowVisitCalendars?.()) ?? 0 };
        await new Promise((r) => setTimeout(r, 6000)); // trang tải dữ liệu sau khi mở
        const pw = document.querySelector('input[type="password"]');
        return { login: Boolean(pw?.getClientRects().length) };
      },
      args: [isHome],
    });
    if (!isHome) await waitPaging(tab.id);
    const now = await chrome.tabs.get(tab.id);
    const expired = res.some((r) => r.result?.login) || TaskFlowFilter.originOf(now.url) !== TaskFlowFilter.originOf(url);
    if (isHome ? !res.some((r) => r.result?.calendars) : expired) return { ok: false, error: `${host}: không đọc được, có thể phiên đăng nhập đã hết hạn.` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `${host}: ${err.message}` };
  } finally {
    await closeProbeTab();
  }
}

let probing = null;
function runProbe() {
  probing = probing || (async () => {
    const cfg = await getFilterConfig();
    if (!cfg.auto) return { ok: false, error: 'Đang tắt tự động lọc.' };
    const pages = [SOURCE_URL, ...(await getSites()).flatMap((x) => x.pages || [])];
    const errors = [];
    for (const url of pages) {
      const r = await visitPage(url);
      if (!r.ok) errors.push(r.error);
    }
    const result = { ok: !errors.length, pages: pages.length - errors.length, error: errors.join(' ') };
    await chrome.storage.local.set({ lastProbe: { ...result, t: Date.now() } });
    return result;
  })().finally(() => { probing = null; });
  return probing;
}

async function scheduleProbe() {
  const cfg = await getFilterConfig();
  const every = Number(cfg.everyMinutes) || 0;
  const current = await chrome.alarms.get('tf-probe');
  if (!cfg.auto || every < 15) { await chrome.alarms.clear('tf-probe'); return; }
  if (current?.periodInMinutes !== every) await chrome.alarms.create('tf-probe', { periodInMinutes: every });
}

/** Mỗi 30 phút lấy lại danh sách việc trên app, để số trên biểu tượng luôn đúng. */
async function scheduleRefresh() {
  if (!(await chrome.alarms.get('tf-app'))) await chrome.alarms.create('tf-app', { periodInMinutes: 30 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  const hour = new Date(Date.now() + 7 * 3600e3).getUTCHours();
  if (alarm.name === 'tf-flush') retryPending();
  if (alarm.name === 'tf-probe' && hour >= 6 && hour < 21) runProbe();
  if (alarm.name === 'tf-app' && hour >= 6 && hour < 22) refreshApp().catch(() => {});
});
chrome.runtime.onInstalled.addListener(async () => {
  // 1.3.1: lịch lãnh đạo mặc định chỉ lấy mục liên quan. Áp một lần cho cấu hình đã lưu từ bản trước.
  const { filter, leadersRule } = await chrome.storage.sync.get({ filter: null, leadersRule: 0 });
  if (!leadersRule) {
    await chrome.storage.sync.set({ leadersRule: 1, ...(filter ? { filter: { ...filter, leadersOnlyMine: true } } : {}) });
  }
  // 1.6.5: thêm từ khóa lĩnh vực của Sở vào cấu hình đã lưu, một lần
  const { filter: saved, unitRule } = await chrome.storage.sync.get({ filter: null, unitRule: 0 });
  if (!unitRule) {
    const more = (field) => [...new Set([...(saved?.[field] || []), ...TaskFlowFilter.DEFAULTS[field]])];
    await chrome.storage.sync.set({ unitRule: 1, ...(saved ? { filter: { ...saved, mine: more('mine'), directive: more('directive') } } : {}) });
  }
  await syncSites(); // cập nhật extension làm mất đăng ký cũ
  await scheduleProbe();
  await scheduleRefresh();
  refreshApp().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { syncSites(); scheduleProbe(); scheduleRefresh(); refreshApp().catch(() => {}); });
chrome.permissions.onAdded.addListener(syncSites);
chrome.permissions.onRemoved.addListener(syncSites);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.filter) scheduleProbe();
  if (area === 'sync' && changes.sites) syncSites();
  if (area === 'sync' && (changes.apiToken || changes.backendUrl)) {
    // Có thể là tài khoản khác → bỏ danh sách cũ
    inOrder(() => chrome.storage.local.remove('app')).then(() => refreshing).catch(() => {}).then(() => refreshApp()).catch(() => {});
  }
});

/** Trang của chính extension, không phải script chạy trên trang web. */
const fromPopup = (sender) => sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''));

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'TEST_CONNECTION') {
    handleTestConnection(message.payload).then(sendResponse);
    return true;
  }

  if (message.type === 'AUTO_FILTER') {
    handleAutoFilter(message.items, sender.tab).then(sendResponse, (err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'AUTO_STATUS') {
    Promise.all([getFilterConfig(), getConfig(), isAutoSite(sender.tab?.url)])
      .then(([cfg, { apiToken }, site]) => sendResponse({ on: Boolean(cfg.auto && apiToken && site) }), () => sendResponse({ on: false }));
    return true;
  }

  if (message.type === 'LIST_SEEN') {
    handleListSeen(message.list, sender.tab).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }

  // Các lệnh dưới chỉ nhận từ popup của extension
  const popupJobs = {
    REFRESH_APP: () => refreshApp(Number(message.maxAgeMs) || 0),
    SET_STATUS: () => handleSetStatus(message),
    DISMISS: () => handleDismiss(message),
  };
  if (popupJobs[message.type] && fromPopup(sender)) {
    popupJobs[message.type]().then(sendResponse, (err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RETRY_PENDING' && fromPopup(sender)) {
    retryPending().then(sendResponse, (err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'RUN_PROBE' && fromPopup(sender)) {
    runProbe().then(sendResponse);
    return true;
  }

  if (message.type === 'INJECT_FRAMES' && sender.tab?.id) {
    injectMissingFrames(sender.tab.id).then(() => sendResponse({ ok: true }), (err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'PRESS_PAGE_BUTTON' && sender.tab?.id) {
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
      world: 'MAIN',
      func: () => document.querySelector('[data-tf-page-button]')?.click(),
    }).then(() => sendResponse({ ok: true }), (err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message.type === 'COLLECT_FRAMES') {
    handleCollectFrames(sender.tab?.id).then(sendResponse);
    return true;
  }

  if (message.type === 'SYNC_ALL_TASKS') {
    handleSyncAllTasks(message.payload?.items).then(sendResponse);
    return true;
  }

  if (message.type === 'SYNC_TASK') {
    handleSyncTask(message.payload).then(sendResponse);
    return true;
  }

  return false;
});
