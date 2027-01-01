const DEFAULT_BACKEND_URL = 'https://taskflow-kaiv.onrender.com';

const form = document.getElementById('configForm');
const backendUrlInput = document.getElementById('backendUrl');
const apiTokenInput = document.getElementById('apiToken');
const toggleTokenBtn = document.getElementById('toggleTokenBtn');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const injectBtn = document.getElementById('injectBtn');
const statusBox = document.getElementById('statusBox');

function showStatus(type, message) {
  statusBox.className = `status ${type}`;
  statusBox.textContent = message;
}

function normalizeUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

async function loadSavedConfig() {
  const data = await chrome.storage.sync.get({
    backendUrl: DEFAULT_BACKEND_URL,
    apiToken: '',
  });
  backendUrlInput.value = data.backendUrl || DEFAULT_BACKEND_URL;
  apiTokenInput.value = data.apiToken || '';
  document.getElementById('configBox').open = !data.apiToken;
}

toggleTokenBtn.addEventListener('click', () => {
  const isPassword = apiTokenInput.type === 'password';
  apiTokenInput.type = isPassword ? 'text' : 'password';
  toggleTokenBtn.textContent = isPassword ? 'Ẩn' : 'Hiện';
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const backendUrl = normalizeUrl(backendUrlInput.value);
  const apiToken = apiTokenInput.value.trim();

  if (!/^https?:\/\//i.test(backendUrl)) {
    showStatus('error', 'Backend URL phải bắt đầu bằng http:// hoặc https://');
    return;
  }

  if (!apiToken) {
    showStatus('error', 'Vui lòng nhập API Token cá nhân.');
    return;
  }

  saveBtn.disabled = true;
  try {
    await chrome.storage.sync.set({ backendUrl, apiToken });
    backendUrlInput.value = backendUrl;
    showStatus('success', 'Đã lưu cấu hình vào Chrome Sync.');
  } catch (err) {
    showStatus('error', `Không thể lưu cấu hình: ${err.message}`);
  } finally {
    saveBtn.disabled = false;
  }
});

testBtn.addEventListener('click', async () => {
  const backendUrl = normalizeUrl(backendUrlInput.value);
  const apiToken = apiTokenInput.value.trim();

  testBtn.disabled = true;
  showStatus('info', 'Đang kiểm tra kết nối tới server...');

  try {
    const res = await chrome.runtime.sendMessage({
      type: 'TEST_CONNECTION',
      payload: { backendUrl, apiToken },
    });

    if (res?.ok) {
      const displayName = res.profile?.full_name || res.profile?.email || 'Tài khoản hợp lệ';
      showStatus('success', `Kết nối thành công! Xin chào ${displayName} (${res.profile?.email || ''}).`);
    } else {
      showStatus('error', `Lỗi kết nối: ${res?.error || 'Không rõ nguyên nhân.'}`);
    }
  } catch (err) {
    showStatus('error', `Không thể gửi yêu cầu kiểm tra: ${err.message}`);
  } finally {
    testBtn.disabled = false;
  }
});

async function injectInto(tabId) {
  const target = { tabId, allFrames: true };
  await chrome.scripting.insertCSS({ target, files: ['content.css'] });
  await chrome.scripting.executeScript({ target, files: ['filter.js', 'scanner.js', 'pager.js', 'content.js'] });
}

injectBtn.addEventListener('click', async () => {
  injectBtn.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) {
      showStatus('error', 'Không tìm thấy tab đang mở.');
      return;
    }

    if (tab.url && /^(chrome|edge|about|chrome-extension):/i.test(tab.url)) {
      showStatus('error', 'Chrome không cho phép chèn script vào trang hệ thống.');
      return;
    }

    await injectInto(tab.id);

    showStatus('success', 'Đã bật nút "Lưu vào lịch trình" trên tab hiện tại!');
  } catch (err) {
    showStatus(
      'error',
      `Không thể gắn nút lên trang này: ${err.message}. (Nếu là file://, hãy bật "Allow access to file URLs" trong chrome://extensions)`
    );
  } finally {
    injectBtn.disabled = false;
  }
});

loadSavedConfig();

// ─── Bộ lọc tự động ──────────────────────────────────────────────────────────

const $ = (id) => document.getElementById(id);
const KEYWORD_FIELDS = { kwUrgent: 'urgent', kwDirective: 'directive', kwLeaders: 'leaders', kwMe: 'me', kwMine: 'mine', kwExclude: 'exclude' };
const STATUS_TEXT = { sent: 'Đã gửi', duplicate: 'Đã có sẵn', failed: 'Server từ chối', done: 'Đã đánh dấu xong', reopened: 'Đã mở lại' };

function showFilterStatus(type, message) {
  $('filterStatus').className = `status ${type}`;
  $('filterStatus').textContent = message;
}

function fillKeywords(cfg) {
  for (const [id, field] of Object.entries(KEYWORD_FIELDS)) $(id).value = cfg[field].join('\n');
}

async function loadFilter() {
  const { filter } = await chrome.storage.sync.get({ filter: null });
  const cfg = TaskFlowFilter.mergeConfig(filter);
  $('autoOn').checked = cfg.auto;
  $('myName').value = cfg.myName;
  $('leadersOnlyMine').checked = cfg.leadersOnlyMine;
  $('autoDone').checked = cfg.autoDone;
  $('maxPages').value = String(cfg.maxPages);
  $('everyMinutes').value = String(cfg.everyMinutes);
  fillKeywords(cfg);
}

async function saveFilter() {
  const filter = {
    auto: $('autoOn').checked,
    myName: $('myName').value.trim(),
    leadersOnlyMine: $('leadersOnlyMine').checked,
    autoDone: $('autoDone').checked,
    maxPages: Number($('maxPages').value) || 1,
    everyMinutes: Number($('everyMinutes').value) || 0,
  };
  for (const [id, field] of Object.entries(KEYWORD_FIELDS)) {
    filter[field] = [...new Set($(id).value.split('\n').map((x) => x.trim()).filter(Boolean))];
  }
  await chrome.storage.sync.set({ filter });
}

const when = (iso) => (iso ? `${iso.slice(11, 16)} ${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
const clock = (t) => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });

function listItem(title, detail, url) {
  const li = document.createElement('li');
  const box = document.createElement('div');
  const head = document.createElement(/^https?:/i.test(url || '') ? 'a' : 'span');
  if (head.tagName === 'A') { head.href = url; head.target = '_blank'; head.rel = 'noreferrer'; }
  head.textContent = title;
  const small = document.createElement('small');
  small.textContent = detail;
  box.append(head, small);
  li.append(box);
  return li;
}

function smallButton(label, onClick, name) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'icon-btn';
  btn.textContent = label;
  if (name) btn.setAttribute('aria-label', `${label}: ${name}`);
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

async function renderActivity() {
  const st = await chrome.storage.local.get({ pending: [], review: [], log: [], lastError: '', lastScan: 0, lastProbe: null });
  const info = [st.lastScan ? `Lần lọc gần nhất: ${clock(st.lastScan)}.` : 'Chưa lọc lần nào.'];
  if (st.pending.length) info.push(`${st.pending.length} mục chờ gửi${st.lastError ? ` (${st.lastError})` : ''}, tự thử lại mỗi 5 phút.`);
  if (st.lastProbe && !st.lastProbe.ok) info.push(`Lần tự kiểm tra ${clock(st.lastProbe.t)}: ${st.lastProbe.error}`);
  $('autoInfo').textContent = info.join(' ');

  $('reviewBox').hidden = !st.review.length;
  $('reviewList').replaceChildren(...st.review.map((r) => {
    const li = listItem(r.title, r.reasons.join(', '), r.url);
    li.append(smallButton('Xong', () => chrome.runtime.sendMessage({ type: 'DISMISS', what: 'review', key: r.key }), r.title));
    return li;
  }));

  $('logBox').hidden = !st.log.length;
  $('logList').replaceChildren(...st.log.slice(0, 15).map((l) => {
    const li = listItem(l.title, [STATUS_TEXT[l.status] || l.status, when(l.due), l.error || l.reasons.join(', ')].filter(Boolean).join(' · '));
    if (l.status === 'done' && l.id) li.append(smallButton('Mở lại', (btn) => setStatus(btn, l.id, 'pending', l.key), l.title));
    return li;
  }));
}

// ─── Công việc trên app ──────────────────────────────────────────────────────

const Work = TaskFlowWorkload;
const GROUPS = [
  ['overdue', 'Quá hạn', 'Không có việc quá hạn.'],
  ['today', 'Hôm nay', 'Hôm nay không còn việc hay lịch nào.'],
  ['week', '7 ngày tới', '7 ngày tới chưa có việc hay lịch nào.'],
  ['delegated', 'Đã giao', 'Không có việc giao người khác đang chờ.'],
];
let group = null; // nhóm đang xem, mặc định nhóm đầu tiên có việc

function showWorkStatus(type, message) {
  $('workStatus').className = `status ${type}`;
  $('workStatus').textContent = message;
}

async function setStatus(btn, id, status, key) {
  btn.disabled = true;
  const res = await chrome.runtime.sendMessage({ type: 'SET_STATUS', id, status, key }).catch((err) => ({ ok: false, error: err.message }));
  btn.disabled = false;
  if (res?.ok) showWorkStatus('success', status === 'done' ? 'Đã đánh dấu xong. Bấm nhầm thì chọn "Mở lại" ở mục "Đã lọc gần đây".' : 'Đã mở lại việc này.');
  else showWorkStatus('error', res?.error || 'Không cập nhật được.');
}

async function copyText(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    showWorkStatus('success', done);
  } catch {
    showWorkStatus('error', 'Chrome không cho chép tự động. Hãy bôi đen rồi nhấn Ctrl+C.');
  }
}

function taskItem(task, now) {
  const due = new Date(task.due_at).getTime();
  const late = !Work.isEvent(task) && due < now;
  const who = Work.isDelegated(task) ? Work.assigneeOf(task) : '';
  const detail = [Work.dateText(due, true), late ? 'quá hạn' : '', Work.isEvent(task) ? 'lịch họp' : '', who ? `giao ${who}` : ''].filter(Boolean).join(' · ');
  const li = listItem(Work.bareTitle(task), detail, task.source_url);
  if (late) li.classList.add('late');
  const box = document.createElement('div');
  box.className = 'row-actions';
  if (Work.isDelegated(task)) {
    box.append(smallButton('Chép lời nhắc', () => copyText(Work.followUpText(task), 'Đã chép lời nhắc. Dán vào Zalo hoặc tin nhắn để gửi.'), task.title));
  }
  if (!Work.isEvent(task)) box.append(smallButton('Xong', (btn) => setStatus(btn, task.id, 'done'), task.title));
  li.append(box);
  return li;
}

async function renderWork() {
  const { apiToken } = await chrome.storage.sync.get({ apiToken: '' });
  const { app, ledger } = await chrome.storage.local.get({ app: { t: 0, tasks: [], error: '' }, ledger: {} });
  $('work').hidden = !apiToken;
  if (!apiToken) return;
  const now = Date.now();
  const sum = Work.summarize(app.tasks, now);
  const shown = group || (GROUPS.find(([id]) => sum[id].length) || GROUPS[1])[0];

  $('tiles').replaceChildren(...GROUPS.map(([id, label]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tile${id === 'overdue' && sum.overdue.length ? ' alert' : ''}`;
    btn.setAttribute('aria-pressed', String(id === shown));
    const n = document.createElement('strong');
    n.textContent = app.t ? sum[id].length : '–';
    const name = document.createElement('span');
    name.textContent = label;
    btn.append(n, name);
    btn.addEventListener('click', () => { group = id; renderWork(); });
    return btn;
  }));

  $('progressBox').hidden = !sum.todayTotal;
  if (sum.todayTotal) {
    $('progressBar').style.width = `${Math.round((sum.todayDone / sum.todayTotal) * 100)}%`;
    $('progressText').textContent = `Việc có hạn hôm nay: xong ${sum.todayDone}/${sum.todayTotal}`;
  }
  $('taskList').replaceChildren(...sum[shown].map((t) => taskItem(t, now)));
  $('taskEmpty').hidden = !app.t || sum[shown].length > 0;
  $('taskEmpty').textContent = GROUPS.find(([id]) => id === shown)[2];

  const { maybeDone, behind } = Work.compare(ledger, app.tasks, now);
  $('maybeBox').hidden = !maybeDone.length;
  $('maybeList').replaceChildren(...maybeDone.map(({ key, task, why }) => {
    const li = listItem(Work.bareTitle(task), why, task.source_url);
    const box = document.createElement('div');
    box.className = 'row-actions';
    box.append(
      smallButton('Đã xong', (btn) => setStatus(btn, task.id, 'done', key), task.title),
      smallButton('Chưa', () => chrome.runtime.sendMessage({ type: 'DISMISS', what: 'maybe', key }), task.title));
    li.append(box);
    return li;
  }));
  $('behindBox').hidden = !behind.length;
  $('behindList').replaceChildren(...behind.map(({ key, task, why, t }) => {
    const li = listItem(Work.bareTitle(task), `Trang nguồn: ${why} (đọc lúc ${clock(t)})`, task.source_url);
    li.append(smallButton('Ẩn', () => chrome.runtime.sendMessage({ type: 'DISMISS', what: 'behind', key }), task.title));
    return li;
  }));

  $('workInfo').textContent = [
    app.t ? `Lấy từ app lúc ${clock(app.t)}.` : app.error ? '' : 'Đang lấy danh sách việc từ app...',
    app.error ? `Lần cập nhật gần nhất bị lỗi: ${app.error}` : '',
  ].filter(Boolean).join(' ');
}

async function refreshWork(maxAgeMs) {
  $('refreshBtn').disabled = true;
  $('refreshBtn').textContent = 'Đang cập nhật...';
  await chrome.runtime.sendMessage({ type: 'REFRESH_APP', maxAgeMs }).catch(() => {});
  $('refreshBtn').disabled = false;
  $('refreshBtn').textContent = 'Cập nhật';
  await renderWork();
}

$('refreshBtn').addEventListener('click', () => refreshWork(0));
$('reportBtn').addEventListener('click', async () => {
  const { app } = await chrome.storage.local.get({ app: { tasks: [] } });
  $('reportText').value = Work.weeklyReport(app.tasks);
  $('reportBox').hidden = false;
});
$('copyReportBtn').addEventListener('click', () => copyText($('reportText').value, 'Đã chép báo cáo.'));

$('resetKwBtn').addEventListener('click', () => {
  fillKeywords(TaskFlowFilter.DEFAULTS);
  showFilterStatus('info', 'Đã điền lại từ khóa gốc. Bấm "Lưu bộ lọc" để áp dụng.');
});

$('saveFilterBtn').addEventListener('click', async () => {
  try {
    await saveFilter();
    showFilterStatus('success', $('autoOn').checked ? 'Đã lưu. Bộ lọc đang chạy.' : 'Đã lưu. Tự động lọc đang tắt.');
  } catch (err) {
    showFilterStatus('error', `Không lưu được: ${err.message}`);
  }
});

$('probeBtn').addEventListener('click', async () => {
  $('probeBtn').disabled = true;
  showFilterStatus('info', 'Đang lần lượt mở các trang ở tab nền để kiểm tra, mỗi trang khoảng 15-30 giây...');
  try {
    await saveFilter();
    const res = await chrome.runtime.sendMessage({ type: 'RUN_PROBE' });
    await chrome.runtime.sendMessage({ type: 'RETRY_PENDING' });
    showFilterStatus(res?.ok ? 'success' : 'error', res?.ok ? `Đã kiểm tra ${res.pages} trang.` : res?.error || 'Không kiểm tra được.');
  } catch (err) {
    showFilterStatus('error', err.message);
  } finally {
    $('probeBtn').disabled = false;
  }
});

// ─── Các trang tự động lọc ───────────────────────────────────────────────────

const HOME_ORIGIN = 'https://quangtriwork.quangtri.gov.vn';
const MAX_PAGES = 5;
let currentTab = null;

const getSites = async () => (await chrome.storage.sync.get({ sites: [] })).sites;
const hostOf = (origin) => origin.replace(/^https?:\/\//, '');

async function renderSites() {
  const sites = await getSites();
  const origin = TaskFlowFilter.originOf(currentTab?.url);
  const site = sites.find((x) => x.origin === origin);
  const isHome = origin === HOME_ORIGIN;
  const pageUrl = TaskFlowFilter.safeUrl(currentTab?.url);

  $('siteHost').textContent = origin ? hostOf(origin) : 'không phải trang web';
  $('siteBtn').disabled = !origin || isHome;
  $('siteBtn').textContent = isHome ? '✓ Luôn tự động lọc' : site ? 'Tắt tự động lọc trang này' : 'Tự động lọc trang này';
  $('siteBtn').className = `btn full-width ${site || isHome ? 'btn-secondary' : 'btn-primary'}`;
  $('pageBtn').hidden = !site || !pageUrl || pageUrl.length > 500 || site.pages.includes(pageUrl) || site.pages.length >= MAX_PAGES;
  $('siteHint').textContent = isHome || !origin ? '' : site
    ? 'Mở mục "Việc đã giao" hoặc "Văn bản chờ xử lý" để extension đọc.'
    : 'Mục khớp bộ lọc trên trang này sẽ tự gửi về TaskFlow. Chỉ bật cho trang công việc.';

  $('sitesBox').hidden = !sites.length;
  $('sitesList').replaceChildren(...sites.map((x) => {
    const li = listItem(hostOf(x.origin), x.pages.length ? `Tự mở ${x.pages.length} mục khi kiểm tra định kỳ` : 'Lọc khi bạn mở trang');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'icon-btn';
    btn.textContent = 'Tắt';
    btn.addEventListener('click', () => removeSite(x.origin));
    li.append(btn);
    return li;
  }));
}

async function removeSite(origin) {
  await chrome.storage.sync.set({ sites: (await getSites()).filter((x) => x.origin !== origin) });
  await renderSites();
  showFilterStatus('info', `Đã tắt ${hostOf(origin)}. Tải lại trang đó để ẩn các nút.`);
}

$('siteBtn').addEventListener('click', async () => {
  const origin = TaskFlowFilter.originOf(currentTab?.url);
  if (!origin) return;
  try {
    // Phải xin quyền ngay trong lần bấm, trước mọi bước chờ khác
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) { showFilterStatus('error', 'Chưa được Chrome cho phép đọc trang này.'); return; }
    const sites = await getSites();
    if (sites.some((x) => x.origin === origin)) { await removeSite(origin); return; }
    await chrome.storage.sync.set({ sites: [...sites, { origin, pages: [] }] });
    await injectInto(currentTab.id);
    showFilterStatus('success', `Đã bật cho ${hostOf(origin)}. Từ giờ mở trang là tự lọc.`);
  } catch (err) {
    showFilterStatus('error', `Không bật được: ${err.message}`);
  }
  await renderSites();
});

$('pageBtn').addEventListener('click', async () => {
  const origin = TaskFlowFilter.originOf(currentTab?.url);
  const url = TaskFlowFilter.safeUrl(currentTab?.url);
  const sites = await getSites();
  const site = sites.find((x) => x.origin === origin);
  if (!site || !url || site.pages.includes(url)) return;
  site.pages = [...site.pages, url].slice(0, MAX_PAGES);
  await chrome.storage.sync.set({ sites });
  await renderSites();
  showFilterStatus('success', $('everyMinutes').value === '0'
    ? 'Đã thêm. Nhớ chọn thời gian ở "Tự mở trang kiểm tra" rồi bấm "Lưu bộ lọc".'
    : 'Đã thêm mục này vào lượt kiểm tra định kỳ.');
});

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => { currentTab = tab || null; return renderSites(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') renderActivity();
  if (changes.app || changes.ledger || changes.apiToken) renderWork();
});
loadFilter();
renderActivity();
renderWork().then(() => { if (!$('work').hidden) refreshWork(15e3); });