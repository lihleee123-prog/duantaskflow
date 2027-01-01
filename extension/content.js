/**
 * TaskFlow Collector - Content Script (Manifest V3)
 *
 * Giao diện (nút, modal, toast) và gửi dữ liệu. Phần quét lịch nằm ở scanner.js,
 * phần lọc tự động ở filter.js, cả hai phải được nạp trước file này.
 */

(() => {
  if (window.__TASKFLOW_EXT_LOADED__) return;
  window.__TASKFLOW_EXT_LOADED__ = true;

  const { scan, today: getTodayHcm, isShown } = globalThis.TaskFlowScanner;
  const Filter = globalThis.TaskFlowFilter;

  let filterConfig = Filter.mergeConfig(null);
  // Văn bản có dấu mật bị loại ngay từ đây: không có nút, không nằm trong "Lưu tất cả", không tự gửi
  /** Quét trang, kèm mục chứa từng dòng và người được giao nếu là việc mình giao đi. */
  function scanPage() {
    const found = scan({ isDocument: (title) => Filter.isDocument(title, filterConfig) })
      .filter((info) => !info.secret && !Filter.isConfidential([info.title, ...info.lines]));
    if (!found.length) return found;
    const sectionOf = activeCalendar() ? () => '' : sectionFinder(found);
    for (const info of found) {
      info.section = sectionOf(info.el);
      Object.assign(info, Filter.delegationOf(info.description, info.section, filterConfig));
    }
    return found;
  }
  const keyOfInfo = (info) => Filter.keyOf({ title: info.title, due_at: info.dueAt, assignee: info.assignee });

  function getDefaultDatetimeLocal() {
    return `${getTodayHcm()}T17:00`;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TOAST NOTIFICATION UI
  // ═══════════════════════════════════════════════════════════════════════════

  function getToastContainer() {
    let c = document.getElementById('tf-ext-toast-container');
    if (!c) {
      c = document.createElement('div');
      c.id = 'tf-ext-toast-container';
      c.className = 'tf-ext-toast-container';
      document.body.appendChild(c);
    }
    return c;
  }

  function showToast(type, title, body, durationMs = 4000) {
    const container = getToastContainer();
    const toast = document.createElement('div');
    toast.className = `tf-ext-toast ${type}`;
    const titleEl = document.createElement('div');
    titleEl.className = 'tf-ext-toast-title';
    titleEl.textContent = title;
    toast.appendChild(titleEl);
    if (body) {
      const bodyEl = document.createElement('div');
      bodyEl.className = 'tf-ext-toast-body';
      bodyEl.textContent = body;
      toast.appendChild(bodyEl);
    }
    container.appendChild(toast);
    let timer = durationMs > 0 ? setTimeout(() => toast.remove(), durationMs) : null;
    return {
      update(nt, ntitle, nbody, nd = 4500) {
        if (timer) clearTimeout(timer);
        toast.className = `tf-ext-toast ${nt}`;
        titleEl.textContent = ntitle;
        let bodyEl = toast.querySelector('.tf-ext-toast-body');
        if (nbody) {
          if (!bodyEl) { bodyEl = document.createElement('div'); bodyEl.className = 'tf-ext-toast-body'; toast.appendChild(bodyEl); }
          bodyEl.textContent = nbody;
        } else if (bodyEl) bodyEl.remove();
        timer = setTimeout(() => toast.remove(), nd);
      },
      remove() { if (timer) clearTimeout(timer); toast.remove(); },
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SEND TO BACKEND
  // ═══════════════════════════════════════════════════════════════════════════

  /** Mã chống giả mạo của trang: nằm cả trên địa chỉ lẫn trong ô ẩn cùng tên. Không gửi nó ra ngoài. */
  function withoutFormToken(raw) {
    const u = new URL(raw, window.location.href);
    for (const [k, v] of [...u.searchParams]) {
      if (v.length >= 20 && document.querySelector(`input[type="hidden"][name="${CSS.escape(k)}"]`)?.value === v) u.searchParams.delete(k);
    }
    return u.href;
  }

  function resolveSourceUrl(el) {
    const a = el.matches('a[href]') ? el : el.querySelector('a[href]');
    const url = a?.href && /^https?:\/\//i.test(a.href) ? a.href : window.location.href;
    return Filter.safeUrl(withoutFormToken(url)) || null;
  }

  /** Bấm lưu tay thì ghi luôn "[Đã giao]" vào tên, còn tự lọc thì bộ lọc sẽ ghi. */
  const toManualPayload = (info) => {
    const payload = toPayload(info);
    return info.delegated ? { ...payload, title: `[Đã giao] ${payload.title}`.slice(0, 300) } : payload;
  };

  function toPayload(info) {
    const who = info.assignee ? { assignee: info.assignee } : {};
    return {
      external_id: info.externalId || (info.assignee ? Filter.delegatedId({ title: info.title, due_at: info.dueAt, ...who }) : undefined),
      title: info.title,
      ...who,
      description: info.description,
      due_at: info.dueAt,
      priority: info.priority,
      status: 'pending',
      source_url: resolveSourceUrl(info.el),
    };
  }

  async function syncTaskPayload(payload, triggerBtn) {
    if (!payload.title) {
      showToast('error', 'Thiếu tiêu đề', 'Không tìm thấy tiêu đề công việc.');
      return;
    }
    if (!payload.due_at) {
      openQuickCaptureModal(payload);
      return;
    }
    if (triggerBtn) triggerBtn.disabled = true;
    const toast = showToast('loading', 'Đang lưu...', payload.title, 0);
    try {
      const res = await chrome.runtime.sendMessage({ type: 'SYNC_TASK', payload });
      if (!res?.ok) {
        toast.update('error', 'Lưu thất bại', res?.error || 'Không kết nối được backend.', 6000);
        return;
      }
      if (res.duplicate) {
        toast.update('duplicate', 'Đã tồn tại', `"${payload.title}" đã có trong lịch trình.`, 4500);
        if (triggerBtn) { triggerBtn.textContent = '✓ Đã có'; triggerBtn.classList.add('tf-ext-duplicate'); }
        return;
      }
      toast.update('success', 'Đã thêm vào lịch trình', payload.title, 4500);
      if (triggerBtn) { triggerBtn.textContent = '✓ Đã lưu'; triggerBtn.classList.add('tf-ext-saved'); }
    } catch (err) {
      toast.update('error', 'Lỗi Extension', err?.message || 'Tải lại trang và thử lại.', 6000);
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  /** Kết quả quét của riêng khung này. background.js gọi hàm này trong từng iframe. */
  function collectFrame() {
    const scanned = scanPage();
    // Không xác định được ngày → không gửi, để người dùng tự chọn thay vì lưu sai
    const dated = scanned.filter((info) => info.dueAt);
    return { items: dated.map(toManualPayload), undated: scanned.length - dated.length };
  }
  globalThis.TaskFlowCollectFrame = collectFrame;

  /** Gom lịch của trang ngoài và mọi iframe. */
  async function collectAllFrames() {
    let frames = [];
    try {
      const res = await chrome.runtime.sendMessage({ type: 'COLLECT_FRAMES' });
      if (res?.ok) frames = res.frames;
    } catch { /* background không trả lời → chỉ quét khung hiện tại */ }
    if (!frames.length) frames = [collectFrame()];

    const unique = new Map();
    for (const item of frames.flatMap((f) => f.items)) {
      const key = `${item.title}|${item.due_at}|${item.assignee || ''}`;
      if (!unique.has(key)) unique.set(key, item);
    }
    return { payloads: [...unique.values()], undated: frames.reduce((n, f) => n + f.undated, 0) };
  }

  async function syncAllTasks(triggerBtn) {
    const { payloads, undated } = await collectAllFrames();

    if (payloads.length === 0) {
      if (undated > 0) {
        showToast('error', `${undated} mục chưa rõ ngày`, 'Bấm nút "+ Lưu · chọn giờ" cạnh từng mục để tự chọn ngày giờ.', 7000);
      } else {
        showToast('error', 'Không tìm thấy mục nào', 'Trang này không phát hiện được lịch/nhiệm vụ. Dùng nút "+ Lưu vào lịch trình" ở góc phải để nhập tay.', 6000);
      }
      return;
    }
    if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = `Đang lưu ${payloads.length} mục...`; }
    const toast = showToast('loading', `Đang lưu ${payloads.length} mục...`, 'Vui lòng chờ.', 0);

    try {
      const res = await chrome.runtime.sendMessage({ type: 'SYNC_ALL_TASKS', payload: { items: payloads } });
      if (!res?.ok) { toast.update('error', 'Lưu thất bại', res?.error || 'Không kết nối được backend.', 7000); return; }

      const { createdCount = 0, duplicateCount = 0, errorCount = 0 } = res;
      const parts = [];
      if (createdCount > 0) parts.push(`✅ ${createdCount} mới`);
      if (duplicateCount > 0) parts.push(`⚠️ ${duplicateCount} đã có`);
      if (errorCount > 0) parts.push(`❌ ${errorCount} lỗi`);
      if (undated > 0) parts.push(`🕒 ${undated} chưa rõ ngày, cần tự chọn`);

      if (createdCount === 0 && errorCount === 0 && undated > 0) {
        toast.update('error', `Còn ${undated} mục chưa lưu vì không rõ ngày`, parts.join('  ·  '), 7000);
      } else if (createdCount > 0) {
        toast.update('success', 'Đã lưu xong!', parts.join('  ·  '), 6000);
        if (triggerBtn) { triggerBtn.textContent = `✓ ${createdCount} mục đã lưu`; triggerBtn.classList.add('tf-ext-saved-all'); }
      } else if (duplicateCount > 0) {
        toast.update('duplicate', 'Tất cả đã có trong lịch trình', parts.join('  ·  '), 5000);
        if (triggerBtn) { triggerBtn.textContent = '✓ Đã có hết rồi'; triggerBtn.classList.add('tf-ext-duplicate'); }
      } else {
        toast.update('error', 'Không lưu được mục nào', parts.join('  ·  '), 6000);
      }
    } catch (err) {
      toast.update('error', 'Lỗi Extension', err?.message || 'Tải lại trang và thử lại.', 6000);
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        setTimeout(() => {
          triggerBtn.classList.remove('tf-ext-saved-all', 'tf-ext-duplicate');
          triggerBtn.textContent = '⬆ Lưu tất cả mục';
        }, 6000);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GẮN NÚT VÀO TỪNG ROW
  // ═══════════════════════════════════════════════════════════════════════════

  const buttons = new Map(); // button → { key, info }
  const autoStatus = new Map(); // khóa của mục → sent | duplicate | pending | review | failed
  const statusOf = (info) => autoStatus.get(keyOfInfo(info));

  function renderButton(btn, info) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(info.dueAt);
    const when = m ? `${m[4]} ${m[3]}/${m[2]}/${m[1]}` : '';
    btn.className = 'tf-ext-save-btn';
    btn.textContent = m ? `+ Lưu · ${m[4]} ${m[3]}/${m[2]}` : '+ Lưu · chọn giờ';
    const status = statusOf(info);
    if (status === 'sent' || status === 'duplicate') {
      btn.textContent = `✓ Tự lưu${m ? ` · ${m[4]} ${m[3]}/${m[2]}` : ''}`;
      btn.classList.add('tf-ext-saved');
    } else if (status === 'done') {
      btn.textContent = '✓ Đã xong trên app';
      btn.classList.add('tf-ext-saved');
    } else if (status === 'saved') {
      btn.textContent = '✓ Đã có trên app';
      btn.classList.add('tf-ext-saved');
    } else if (status === 'pending') {
      btn.textContent = '⏳ Chờ gửi';
      btn.classList.add('tf-ext-duplicate');
    }
    btn.title = `Lưu vào lịch trình: ${info.title}\n${when || 'Không tìm thấy ngày trên trang, bấm để tự chọn'}`;
  }

  function createButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const state = buttons.get(btn);
      if (state) syncTaskPayload(toManualPayload(state.info), btn);
    });
    return btn;
  }

  function paintButton(btn, info) {
    const key = JSON.stringify([info.title, info.dueAt, info.description, info.priority, info.assignee, statusOf(info)]);
    if (buttons.get(btn)?.key !== key) renderButton(btn, info);
    buttons.set(btn, { key, info });
  }

  /** Đồng bộ nút với kết quả quét mới nhất: trang đổi tuần/đổi giờ thì nút cũng đổi theo. */
  function scanAndAttachButtons() {
    const free = new Map(); // mount → các nút đang có
    for (const btn of buttons.keys()) {
      if (!btn.isConnected) { buttons.delete(btn); continue; }
      const p = btn.parentElement;
      if (!free.has(p)) free.set(p, []);
      free.get(p).push(btn);
    }
    const found = scanPage();
    for (const info of found) {
      let btn = free.get(info.mount)?.shift();
      const isNew = !btn;
      if (isNew) btn = createButton();
      paintButton(btn, info);
      btn.toggleAttribute('data-tf-under', Boolean(info.under));
      if (isNew) info.mount.appendChild(btn);
    }
    for (const list of free.values()) {
      for (const btn of list) { buttons.delete(btn); btn.remove(); }
    }
    return found;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TỰ ĐỘNG LỌC: nhận biết tab lịch đang mở, gửi kết quả quét cho background lọc
  // ═══════════════════════════════════════════════════════════════════════════

  const RX_CALENDAR = /^lịch (của tôi|cá nhân|cơ quan|đơn vị|lãnh đạo .{2,40})$/i;
  const PRIVATE_SEL = '[class*="chat" i],[class*="message" i],[class*="conversation" i],[contenteditable="true"]';
  const textOf = (el) => (el.textContent || '').normalize('NFC').replace(/\s+/g, ' ').trim();

  /** Các nút "Lịch lãnh đạo UBND / Lịch lãnh đạo đơn vị / Lịch của tôi". */
  function calendarTabs() {
    return [...document.querySelectorAll('button,a,li,div,span,p,label')].filter(
      (el) => !el.childElementCount && el.textContent.length < 60 && RX_CALENDAR.test(textOf(el)) && isShown(el)
    );
  }

  /** Tên tab lịch đang chọn, hoặc '' nếu không chắc. */
  function activeCalendar() {
    const tabs = calendarTabs();
    if (tabs.length < 2) return '';
    let level = tabs;
    for (let depth = 0; depth < 4 && new Set(level).size === level.length; depth++) {
      const flagged = level.filter((el) =>
        el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' ||
        /^(active|on|checked)$/.test(el.getAttribute('data-state') || '') || /(^|[\s_-])(active|selected)(\s|$)/i.test(el.getAttribute('class') || ''));
      if (flagged.length === 1) return textOf(flagged[0]);
      // Không có dấu hiệu rõ: nút đang chọn là nút duy nhất có màu khác các nút còn lại
      if (level.length >= 3) {
        const looks = level.map((el) => { const s = getComputedStyle(el); return [s.backgroundColor, s.borderTopColor, s.color, s.fontWeight].join(); });
        const odd = level.filter((_, i) => looks.indexOf(looks[i]) === looks.lastIndexOf(looks[i]));
        if (odd.length === 1 && new Set(looks).size === 2) return textOf(odd[0]);
      }
      level = level.map((el) => el.parentElement || el);
    }
    return '';
  }

  const HEADING_SEL = 'h1,h2,h3,h4,h5,h6,legend,caption,[class*="page-title" i],[class*="panel-title" i],[class*="card-title" i],[class*="box-title" i],[class*="caption" i]';
  const CURRENT_SEL = '[aria-selected="true"],[aria-current]:not([aria-current="false"]),[class*="active" i],[class*="selected" i],[class*="current" i],[class*="breadcrumb" i] :last-child';

  /**
   * Mục chứa dòng này ("Việc đã giao", "Văn bản chờ xử lý"): tiêu đề gần nhất phía trên,
   * không có thì lấy menu/tab đang chọn. Hai dấu hiệu trái nhau thì bỏ, không đoán.
   */
  function sectionFinder(found) {
    const short = (el) => el.textContent.length < 90 && !el.closest('[class*="tf-ext-"]') && isShown(el);
    const inItem = (el) => found.some((i) => i.el.contains(el));
    const heads = [...document.querySelectorAll(HEADING_SEL)].filter((el) => short(el) && textOf(el) && !inItem(el));
    const current = [...document.querySelectorAll(CURRENT_SEL)].filter((el) => short(el) && !inItem(el)).map(textOf).concat(document.title);
    const byRole = new Map(current.map((t) => [Filter.roleOfSection(t), t]).filter(([role]) => role));
    let fallback = byRole.size === 1 ? [...byRole.values()][0] : '';
    // Tên trang không có số đếm mà menu có "(11)" thì lấy chữ ở menu, để biết đã đọc hết danh sách chưa
    fallback = current.find((t) => /\d/.test(t) && Filter.listName(t) === Filter.listName(fallback)) || fallback;
    return (el) => {
      const above = heads.filter((h) => h.contains(el) || el.contains(h) || h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
      const text = above ? textOf(above) : '';
      return Filter.roleOfSection(text) ? text : fallback;
    };
  }

  /** Danh sách "chờ xử lý" chứa mục này, để lần sau biết mục nào đã rời danh sách. */
  function todoListOf(section) {
    if (Filter.roleOfSection(section) !== 'todo') return undefined;
    const u = new URL(window.location.href);
    return `${u.origin}${u.pathname.replace(/;.*$/, '')}${u.hash.replace(/[?&].*$/, '')}|${Filter.listName(section)}`.slice(0, 600);
  }

  /** Các danh sách "chờ xử lý" đang thấy: mã danh sách → { name, keys }. */
  function addSeen(lists, found) {
    for (const info of found) {
      const name = info.section;
      const id = todoListOf(name);
      if (!id) continue;
      const count = /[([]\s*(\d+)\s*[)\]]|\s(\d+)$/.exec(name);
      lists[id] = lists[id] || { name: name.replace(/\s*[([]?\d+[)\]]?\s*$/, ''), total: count ? Number(count[1] || count[2]) : 0, keys: [], open: [] };
      const key = keyOfInfo(info);
      if (!lists[id].keys.includes(key)) lists[id].keys.push(key);
      if (!Filter.progressOf({ payload: { description: info.description }, section: name, status: info.status }, filterConfig).finished && !lists[id].open.includes(key)) lists[id].open.push(key);
    }
    return lists;
  }

  let lastSeen = '';
  /** all: đã đọc tới trang cuối. Chưa tới cuối mà đã thấy đủ số việc còn mở menu ghi "(11)" thì cũng coi là thấy hết. */
  async function reportLists(lists, all = true) {
    const signature = JSON.stringify(lists);
    if (signature === lastSeen) return;
    lastSeen = signature;
    for (const [id, { name, total, keys, open }] of Object.entries(lists)) {
      if (!all && !(total && open.length >= total)) continue;
      if (keys.length < total) continue; // trang ghi "(12)" mà chỉ thấy 10 → chưa đọc hết, không kết luận gì
      if (!open.length) continue; // đang lọc riêng việc đã hoàn thành, việc còn mở không nằm ở đây
      await chrome.runtime.sendMessage({ type: 'LIST_SEEN', list: { id, name, keys } });
    }
  }

  let lastAuto = '';
  const isChatPage = () => /chat|message|tin-?nhan/i.test(window.location.pathname + window.location.hash);

  async function runAutoFilter(found) {
    if (!filterConfig.auto || isChatPage()) return;
    const calendar = activeCalendar();
    const items = found
      .filter((info) => !info.el.closest(PRIVATE_SEL))
      .map((info) => {
        const section = calendar ? '' : info.section;
        return { payload: toPayload(info), issued: info.issued, calendar, section, list: todoListOf(section), status: info.status, doc: info.doc };
      });
    const signature = JSON.stringify(items);
    if (!items.length || signature === lastAuto) return;
    lastAuto = signature;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'AUTO_FILTER', items });
      for (const [key, status] of Object.entries(res?.statuses || {})) autoStatus.set(key, status);
      for (const [btn, { info }] of buttons) paintButton(btn, info);
      if (!res?.ok) lastAuto = ''; // lần quét sau thử lại
    } catch {
      lastAuto = '';
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // TỰ SANG TRANG: đọc trang 2, 3... của danh sách rồi quay về trang 1
  // Tiến độ để trong sessionStorage vì nhiều phần mềm tải lại cả trang mỗi lần sang trang
  // ═══════════════════════════════════════════════════════════════════════════

  const PAGING_KEY = 'tf-ext-paging';
  const IDLE_MS = 3000; // chỉ sang trang khi người dùng ngừng thao tác
  const REREAD_MS = 2 * 3600e3;
  const DIALOG_SEL = 'dialog[open],[role="dialog"],[aria-modal="true"],.modal.show,.modal.in,.tf-ext-modal-backdrop';
  let autoSite = false; // trang này có được bật tự động không, hỏi background
  let paging = false;
  let visiting = false;
  let lastInput = 0;
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    document.addEventListener(type, (e) => { if (e.isTrusted) lastInput = Date.now(); }, { capture: true, passive: true });
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function loadPaging() {
    try { return { run: null, done: {}, ...JSON.parse(sessionStorage.getItem(PAGING_KEY)) }; } catch { return { run: null, done: {} }; }
  }
  function savePaging(state) {
    try { sessionStorage.setItem(PAGING_KEY, JSON.stringify(state)); return true; } catch { return false; }
  }
  const titlesOf = (found) => found.map((i) => `${i.title}|${i.dueAt}${i.assignee ? `|${i.assignee}` : ''}`).join('\n');
  const hashOf = (text) => { let h = 5381; for (const ch of text) h = (h * 33 + ch.codePointAt(0)) % 4294967291; return h.toString(36); };
  const findPager = (found) => globalThis.TaskFlowPager.find(found.map((i) => i.el));

  /** Đang chọn dòng, gõ dở hoặc mở hộp thoại thì không đụng vào trang. */
  function userIsBusy() {
    const a = document.activeElement;
    return (!document.hidden && Date.now() - lastInput < IDLE_MS) ||
      [...document.querySelectorAll(DIALOG_SEL)].some(isShown) ||
      Boolean(a?.matches('textarea,[contenteditable="true"],input:not([type="button"]):not([type="submit"])') && (a.value || a.textContent)) ||
      [...document.querySelectorAll('td input[type="checkbox"],li input[type="checkbox"],[role="row"] input[type="checkbox"]')].some((c) => c.checked);
  }

  /** Chờ danh sách đổi nội dung sau khi bấm. Trang tải lại hoàn toàn thì lần nạp sau sẽ làm tiếp. */
  async function waitForPage(before, expected) {
    for (let i = 0; i < 20; i++) {
      await sleep(500);
      const found = scanPage();
      if (found.length && titlesOf(found) !== before && (expected === null || findPager(found)?.current === expected)) return true;
    }
    return false;
  }

  /** Liên kết "javascript:..." chỉ chạy khi bấm từ phía trang, Chrome chặn nếu extension bấm trực tiếp. */
  async function pressPageButton(button) {
    if (!/^\s*javascript:/i.test(button.closest('a[href]')?.getAttribute('href') || '')) { button.click(); return; }
    button.setAttribute('data-tf-page-button', '');
    try { await chrome.runtime.sendMessage({ type: 'PRESS_PAGE_BUTTON' }); } finally { button.removeAttribute('data-tf-page-button'); }
  }

  async function readMorePages(found) {
    const max = Number(filterConfig.maxPages) || 1;
    if (paging || visiting || !autoSite || !filterConfig.auto || isChatPage() || calendarTabs().length) return;
    const state = loadPaging();
    if (state.run && Date.now() - state.run.t > 60000) state.run = null; // lượt trước bị bỏ dở
    if (!found.length) return;
    let pager = findPager(found);
    if (!pager) { await reportLists(addSeen({}, found)); return; } // chỉ có một trang: đã thấy trọn danh sách

    if (!state.run) {
      if (max < 2) return;
      const key = hashOf(titlesOf(found));
      if (pager.current !== 1 || !pager.page(2) || Date.now() - (state.done[key] || 0) < REREAD_MS) return;
      if (userIsBusy()) { setTimeout(scheduleScan, IDLE_MS); return; }
      state.run = { key, expected: 1, read: 1, back: false, steps: 0, t: Date.now(), lists: {}, all: false };
    }

    paging = true;
    const { run } = state;
    const startedAt = Date.now();
    const toast = document.hidden ? null : showToast('loading', 'Đang đọc các trang của danh sách', 'Bấm vào trang nếu bạn muốn dừng.', 0);
    let stopped = false;
    try {
      while (pager && run.steps < max * 2 + 2) {
        if (lastInput > startedAt) { stopped = true; break; }
        if (!run.back) {
          if (pager.current === run.expected) {
            run.read = Math.max(run.read, pager.current);
            addSeen(run.lists, found);
            run.all = !pager.page(pager.current + 1); // tới trang cuối mới coi là đọc trọn
          }
          if (pager.current !== run.expected || pager.current >= max || !pager.page(pager.current + 1)) run.back = true;
        }
        if (run.back && pager.current === 1) break;
        const button = run.back ? pager.towardFirst() : pager.page(pager.current + 1);
        if (!button) break;
        run.expected = run.back ? null : pager.current + 1;
        run.steps++;
        run.t = Date.now();
        if (!savePaging(state)) break; // không nhớ được tiến độ thì không sang trang, tránh lặp mãi
        const before = titlesOf(found);
        await pressPageButton(button);
        if (!(await waitForPage(before, run.expected))) {
          if (run.back) break;
          run.back = true;
        }
        found = scanAndAttachButtons();
        await runAutoFilter(found);
        pager = findPager(found);
      }
    } finally {
      state.done[run.key] = Date.now();
      for (const [k, t] of Object.entries(state.done)) if (Date.now() - t > REREAD_MS) delete state.done[k];
      state.run = null;
      savePaging(state);
      paging = false;
      await reportLists(run.lists, run.all).catch(() => {});
      if (stopped) toast?.update('duplicate', 'Đã dừng đọc', `Mới đọc ${run.read} trang.`, 3000);
      else toast?.update('success', `Đã đọc ${run.read} trang`, '', 2500);
    }
  }
  /** background hỏi trước khi đóng tab nền. */
  globalThis.TaskFlowPagingBusy = () => paging || Boolean(loadPaging().run);

  async function loadAutoSite() {
    autoSite = Boolean((await chrome.runtime.sendMessage({ type: 'AUTO_STATUS' }))?.on);
  }

  /** Chỉ chạy trong tab nền do extension tự mở: bấm lần lượt từng tab lịch để quét hết. */
  globalThis.TaskFlowVisitCalendars = async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 10 && !calendarTabs().length; i++) await wait(1000);
    const names = [...new Set(calendarTabs().map(textOf))];
    visiting = true;
    for (const name of names) {
      calendarTabs().find((el) => textOf(el) === name)?.click();
      await wait(3500);
      await runAutoFilter(scanAndAttachButtons());
    }
    visiting = false;
    return names.length;
  };

  async function loadFilterConfig() {
    const { filter } = await chrome.storage.sync.get({ filter: null });
    filterConfig = Filter.mergeConfig(filter);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !(changes.filter || changes.sites || changes.apiToken || changes.backendUrl)) return;
    lastAuto = '';
    loadFilterConfig().then(loadAutoSite).catch(() => {}).then(scheduleScan);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // QUICK CAPTURE MODAL
  // ═══════════════════════════════════════════════════════════════════════════

  function openQuickCaptureModal(prefill = {}) {
    document.getElementById('tf-ext-modal-backdrop')?.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'tf-ext-modal-backdrop';
    backdrop.className = 'tf-ext-modal-backdrop';

    const sourceUrl = prefill.source_url || window.location.href || '';
    const selectedText = window.getSelection()?.toString()?.trim() || '';

    backdrop.innerHTML = `
      <form class="tf-ext-modal" id="tf-ext-quick-form">
        <div class="tf-ext-modal-header">
          <span>Lưu nhanh vào TaskFlow</span>
          <button type="button" class="tf-ext-modal-close" aria-label="Đóng">&times;</button>
        </div>
        <div class="tf-ext-modal-body">
          <div class="tf-ext-field">
            <label for="tf-ext-title">Tiêu đề *</label>
            <input id="tf-ext-title" type="text" required maxlength="300" placeholder="Tên công việc..." />
          </div>
          <div class="tf-ext-row">
            <div class="tf-ext-field">
              <label for="tf-ext-due">Hạn chót (UTC+7) *</label>
              <input id="tf-ext-due" type="datetime-local" required />
            </div>
            <div class="tf-ext-field">
              <label for="tf-ext-priority">Độ ưu tiên</label>
              <select id="tf-ext-priority">
                <option value="urgent">🔴 Hỏa tốc</option>
                <option value="high">🟠 Cao</option>
                <option value="medium" selected>🟡 Bình thường</option>
                <option value="low">🟢 Thấp</option>
              </select>
            </div>
          </div>
          <div class="tf-ext-field">
            <label for="tf-ext-desc">Mô tả</label>
            <textarea id="tf-ext-desc" placeholder="Ghi chú..."></textarea>
          </div>
          <div class="tf-ext-field">
            <label for="tf-ext-url">URL nguồn</label>
            <input id="tf-ext-url" type="url" placeholder="https://..." />
          </div>
        </div>
        <div class="tf-ext-modal-footer">
          <button type="button" class="tf-ext-btn-cancel">Hủy</button>
          <button type="submit" class="tf-ext-btn-submit">Lưu vào lịch trình</button>
        </div>
      </form>`;

    document.body.appendChild(backdrop);

    const form = backdrop.querySelector('#tf-ext-quick-form');
    const titleInput = backdrop.querySelector('#tf-ext-title');
    const dueInput = backdrop.querySelector('#tf-ext-due');
    const prioritySelect = backdrop.querySelector('#tf-ext-priority');
    const descInput = backdrop.querySelector('#tf-ext-desc');
    const urlInput = backdrop.querySelector('#tf-ext-url');
    const submitBtn = backdrop.querySelector('.tf-ext-btn-submit');

    titleInput.value = prefill.title || document.title || '';
    // Mục quét được nhưng không rõ ngày: để trống, buộc người dùng chọn
    dueInput.value = prefill.title ? '' : getDefaultDatetimeLocal();
    prioritySelect.value = prefill.priority || 'medium';
    descInput.value = prefill.description || selectedText;
    urlInput.value = sourceUrl;

    const close = () => backdrop.remove();
    backdrop.querySelector('.tf-ext-modal-close').addEventListener('click', close);
    backdrop.querySelector('.tf-ext-btn-cancel').addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dueRaw = dueInput.value.trim();
      submitBtn.disabled = true;
      await syncTaskPayload({
        external_id: prefill.external_id || undefined,
        ...(prefill.assignee ? { assignee: prefill.assignee } : {}),
        title: titleInput.value.trim(),
        due_at: dueRaw ? `${dueRaw}:00+07:00` : '',
        priority: prioritySelect.value,
        description: descInput.value.trim(),
        source_url: urlInput.value.trim() || null,
        status: 'pending',
      });
      submitBtn.disabled = false;
      close();
    });

    titleInput.focus();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // FLOATING BUTTONS
  // ═══════════════════════════════════════════════════════════════════════════

  /** Trang đã tự lọc thì không cần hai nút nổi. Chỉ hiện ở trang phải bấm tay. */
  function updateFloatingButtons() {
    const wrap = document.getElementById('tf-ext-fab-wrap');
    if (autoSite) wrap?.remove();
    else if (!wrap) injectFloatingButtons();
  }

  function injectFloatingButtons() {

    const wrap = document.createElement('div');
    wrap.id = 'tf-ext-fab-wrap';
    wrap.className = 'tf-ext-fab-wrap';

    const saveAllBtn = document.createElement('button');
    saveAllBtn.id = 'tf-ext-save-all-btn';
    saveAllBtn.type = 'button';
    saveAllBtn.className = 'tf-ext-save-all-btn';
    saveAllBtn.textContent = '⬆ Lưu tất cả mục';
    saveAllBtn.title = 'Tự động phát hiện và lưu toàn bộ lịch/nhiệm vụ trên trang';
    saveAllBtn.addEventListener('click', () => syncAllTasks(saveAllBtn));

    const fab = document.createElement('button');
    fab.id = 'tf-ext-fab';
    fab.type = 'button';
    fab.className = 'tf-ext-fab';
    fab.textContent = '+ Lưu vào lịch trình';
    fab.title = 'Nhập nhanh 1 công việc';
    fab.addEventListener('click', () => openQuickCaptureModal());

    wrap.appendChild(saveAllBtn);
    wrap.appendChild(fab);
    document.body.appendChild(wrap);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // BOOT
  // ═══════════════════════════════════════════════════════════════════════════

  const isTopFrame = window === window.top;
  let lastScan = 0;
  let scanTimer = null;

  function runScan() {
    scanTimer = null;
    const found = scanAndAttachButtons();
    lastScan = Date.now();
    runAutoFilter(found).then(() => readMorePages(found)).catch(() => {});
    // Nút nổi chỉ có ở trang ngoài cùng; iframe chỉ có nút cạnh từng mục
    if (isTopFrame) updateFloatingButtons();
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(runScan, Math.max(600, 2000 - (Date.now() - lastScan)));
  }

  // Lịch có thể nằm trong iframe tải sau hoặc khác tên miền → nhờ background nạp script vào đó
  if (isTopFrame) {
    const injectFrames = () => chrome.runtime.sendMessage({ type: 'INJECT_FRAMES' })?.catch(() => {});
    if (document.querySelector('iframe')) injectFrames();
    document.addEventListener('load', (e) => { if (e.target?.tagName === 'IFRAME') injectFrames(); }, true);
  }
  loadFilterConfig().then(loadAutoSite).catch(() => {}).then(() => { if (!scanTimer) scanTimer = setTimeout(runScan, 800); });

  // Theo dõi DOM thay đổi (SPA navigation, lazy load), bỏ qua thay đổi do chính extension tạo ra
  const isOurs = (n) => n.nodeType === 1 && /(^|\s)tf-ext-/.test(n.getAttribute('class') || '');
  const observer = new MutationObserver((records) => {
    const external = records.some((r) => {
      const host = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (host?.closest('[class*="tf-ext-"]')) return false;
      return r.type === 'characterData' || ![...r.addedNodes, ...r.removedNodes].every(isOurs);
    });
    if (external) scheduleScan();
  });
  // Chuyển tab có khi chỉ đổi class, DOM không thêm bớt gì → quét lại sau mỗi lần bấm trên trang
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('[class*="tf-ext-"]')) scheduleScan();
  }, true);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
})();
