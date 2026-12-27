/**
 * TaskFlow Collector - Content Script (Manifest V3)
 *
 * Engine: ZERO hard-coded selectors.
 * Tự phân tích cấu trúc DOM, nhận dạng pattern thời gian + văn bản,
 * tìm các "row" lặp lại có ý nghĩa, rồi extract thông tin từ đó.
 */

(() => {
  if (window.__TASKFLOW_EXT_LOADED__) return;
  window.__TASKFLOW_EXT_LOADED__ = true;

  // ═══════════════════════════════════════════════════════════════════════════
  // PATTERNS
  // ═══════════════════════════════════════════════════════════════════════════

  // Giờ: 07:30 | 7h30 | 14:00
  const RX_TIME = /\b([01]?\d|2[0-3])[h:]([0-5]\d)\b/gi;
  // Ngày: 27/12/2026 | 27-12-26 | 2026-12-27
  const RX_DATE = /\b(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})\b|\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b|\b(\d{1,2})[\/\-](\d{1,2})\b/g;
  // Từ khóa nhiệm vụ / lịch (tiếng Việt + tiếng Anh)
  const RX_TASK_KW = /(nhiệm vụ|công việc|lịch|sự kiện|deadline|task|event|meeting|họp|cuộc họp|hội nghị|hội thảo|tham dự|chủ trì|làm việc)/i;
  // Noise: navigation, button, label ngắn
  const RX_NOISE = /^(xem|tất cả|thêm|xóa|sửa|lưu|hủy|ok|cancel|close|more|load|next|prev|home|back|\d{1,2}|\s*)$/i;

  // ═══════════════════════════════════════════════════════════════════════════
  // TIMEZONE HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  function getTodayHcm() {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const m = {};
    for (const x of p) if (x.type !== 'literal') m[x.type] = x.value;
    return `${m.year}-${m.month}-${m.day}`;
  }

  function getDefaultDatetimeLocal() {
    return `${getTodayHcm()}T17:00`;
  }

  /**
   * Parse text thô → ISO string UTC+7
   * Nhận: "07:30", "27/12/2026", "07:30 27/12/2026", datetime attr, v.v.
   */
  function parseToIso(raw, dateCtx) {
    if (!raw) return '';
    const s = raw.trim();

    // Thử parse trực tiếp (datetime attr kiểu ISO)
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
      return s.includes('+') || s.endsWith('Z') ? s : s + '+07:00';
    }

    // Extract giờ
    const timeMatches = [...s.matchAll(RX_TIME)];
    const hh = timeMatches[0] ? timeMatches[0][1].padStart(2, '0') : null;
    const mm = timeMatches[0] ? timeMatches[0][2] : '00';

    // Extract ngày
    let yyyy = null, mo = null, dd = null;
    const dateMatches = [...s.matchAll(RX_DATE)];
    if (dateMatches.length) {
      const g = dateMatches[0];
      if (g[1]) { // yyyy-mm-dd
        yyyy = g[1]; mo = g[2].padStart(2, '0'); dd = g[3].padStart(2, '0');
      } else if (g[4]) { // dd/mm/yyyy
        dd = g[4].padStart(2, '0'); mo = g[5].padStart(2, '0');
        yyyy = g[6].length === 2 ? '20' + g[6] : g[6];
      } else if (g[7]) { // dd/mm (không có năm)
        dd = g[7].padStart(2, '0'); mo = g[8].padStart(2, '0');
        yyyy = String(new Date().getFullYear());
      }
    }

    // Nếu không có ngày → dùng context (từ header nhóm) hoặc hôm nay
    if (!yyyy) {
      const ctx = dateCtx || getTodayHcm();
      [yyyy, mo, dd] = ctx.split('-');
    }

    if (hh) return `${yyyy}-${mo}-${dd}T${hh}:${mm}:00+07:00`;
    if (yyyy) return `${yyyy}-${mo}-${dd}T17:00:00+07:00`;
    return '';
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DOM ANALYSIS ENGINE
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Lấy inner text sạch của 1 element (không lấy nested element con quá sâu)
   */
  function cleanText(el, maxDepth = 3) {
    if (!el) return '';
    // Dùng innerText thay textContent để loại hidden elements
    return (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Tìm "ngày context" gần nhất phía trên element
   * — Quét DOM ngược lên, tìm heading/div có chứa ngày (ví dụ: "Thứ 2, 27/12/2026")
   */
  function findDateContext(el) {
    let cur = el.parentElement;
    for (let depth = 0; depth < 8 && cur && cur !== document.body; depth++) {
      // Quét tất cả element có thể là date header trong container này
      const candidates = cur.querySelectorAll(
        'h1,h2,h3,h4,h5,h6,[class*="date"],[class*="ngay"],[class*="day"],[class*="header"],[class*="title"],[class*="heading"]'
      );
      for (const c of candidates) {
        // Chỉ xét element nằm TRƯỚC el trong DOM
        if (c.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) {
          const txt = cleanText(c);
          const m = [...txt.matchAll(RX_DATE)];
          if (m.length) {
            const g = m[0];
            if (g[1]) return `${g[1]}-${g[2].padStart(2,'0')}-${g[3].padStart(2,'0')}`;
            if (g[4]) {
              const y = g[6]?.length === 2 ? '20'+g[6] : (g[6] || new Date().getFullYear());
              return `${y}-${g[5].padStart(2,'0')}-${g[4].padStart(2,'0')}`;
            }
            if (g[7]) {
              return `${new Date().getFullYear()}-${g[8].padStart(2,'0')}-${g[7].padStart(2,'0')}`;
            }
          }
        }
      }
      cur = cur.parentElement;
    }
    return getTodayHcm();
  }

  /**
   * Phân tích 1 element, trả về { title, dueAt, description } hoặc null nếu không phải task.
   * Logic:
   *   1. Lấy tất cả "leaf text nodes" (td, span, div, p không có con text quan trọng)
   *   2. Phân loại: time cell, date cell, title cell, description cell
   *   3. Ghép lại thành payload
   */
  function analyzeElement(el) {
    // Lấy các ô con trực tiếp có text
    const leaves = Array.from(el.querySelectorAll('td, th, [class], span, div, p, li, a'))
      .filter((c) => {
        // Chỉ lấy element có text trực tiếp (không phải container lớn)
        const txt = (c.innerText || c.textContent || '').trim();
        if (!txt || txt.length > 300) return false;
        // Bỏ qua element có quá nhiều children (container)
        const directTextLen = [...c.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent.trim())
          .join('').length;
        return directTextLen > 0 || c.children.length === 0;
      });

    // Nếu không có lá → lấy text thô của element
    const allTexts = leaves.length
      ? leaves.map((c) => ({ el: c, txt: (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim() }))
      : [{ el, txt: cleanText(el) }];

    // Phân loại từng ô
    const timeCells = [];
    const dateCells = [];
    const titleCells = [];
    const descCells = [];

    for (const { el: cell, txt } of allTexts) {
      if (!txt || RX_NOISE.test(txt)) continue;

      const hasTime = RX_TIME.test(txt);
      const hasDate = RX_DATE.test(txt);
      const isShort = txt.length < 20;

      if (hasTime && isShort) { timeCells.push(txt); continue; }
      if (hasDate && isShort) { dateCells.push(txt); continue; }
      if (txt.length >= 8 && txt.length <= 200) {
        // Heuristic: ô dài vừa phải = tiêu đề hoặc mô tả
        if (titleCells.length === 0) titleCells.push(txt);
        else descCells.push(txt);
      }
    }

    // Phải có tiêu đề
    const title = titleCells[0] || '';
    if (!title || title.length < 4) return null;

    // Ghép thời gian
    const dateCtx = findDateContext(el);
    const timeRaw = timeCells[0] || dateCells[0] || '';
    const dueAt = parseToIso(timeRaw, dateCtx);

    const description = descCells.slice(0, 2).join(' · ');

    return { title, dueAt, description };
  }

  /**
   * Tìm "repeated structure" — tập hợp element cùng tag/class lặp lại >= 2 lần
   * trong cùng 1 container. Đây thường là danh sách task/lịch.
   */
  function findRepeatedContainers() {
    // Tìm tất cả tr, li, và div/article có class lặp lại
    const groups = new Map(); // key: parentPath + tagName + className → Set<element>

    const candidates = document.querySelectorAll(
      'tr, li, article, [class*="item"], [class*="row"], [class*="task"], [class*="event"], [class*="schedule"], [class*="mission"], [class*="work"], [class*="card"]'
    );

    for (const el of candidates) {
      // Bỏ qua nút ẩn, quá to, hoặc không có text
      if (!el.offsetParent && el.tagName !== 'TR') continue;
      const txt = (el.innerText || el.textContent || '').trim();
      if (txt.length < 5 || txt.length > 600) continue;
      // Bỏ qua nếu là container quá lớn (> 15 con)
      if (el.children.length > 15) continue;

      // Key = parent + tag + first class
      const parent = el.parentElement;
      if (!parent) continue;
      const cls = (el.className || '').toString().trim().split(/\s+/)[0] || '';
      const key = `${parent.tagName}#${parent.id}.${parent.className?.toString().split(' ')[0]}>${el.tagName}.${cls}`;

      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    }

    // Chỉ giữ nhóm có >= 2 phần tử (danh sách thực)
    const result = [];
    for (const [, els] of groups) {
      if (els.length >= 2) result.push(...els);
    }
    return result;
  }

  /**
   * Engine chính: quét toàn trang, tìm và phân tích tất cả task candidates.
   * Trả về Map<element, { title, dueAt, description }>
   */
  function scanPage() {
    const found = new Map();

    // Bước 1: tìm element lặp lại (heuristic mạnh nhất)
    const repeated = findRepeatedContainers();

    for (const el of repeated) {
      if (found.has(el)) continue;
      const info = analyzeElement(el);
      if (info) found.set(el, info);
    }

    // Bước 2: nếu bước 1 tìm được ít → thêm quét element có chứa RX_TIME
    if (found.size < 3) {
      const withTime = document.querySelectorAll('tr, li, div, article, section');
      for (const el of withTime) {
        if (found.has(el)) continue;
        if (el.children.length > 15) continue;
        const txt = (el.innerText || el.textContent || '').trim();
        if (txt.length < 8 || txt.length > 500) continue;
        if (!RX_TIME.test(txt) && !RX_TASK_KW.test(txt)) continue;
        const info = analyzeElement(el);
        if (info) found.set(el, info);
      }
    }

    // Lọc nested: nếu el là con của el khác đã có trong map → bỏ cha
    const keys = Array.from(found.keys());
    for (const outer of keys) {
      for (const inner of keys) {
        if (outer === inner) continue;
        if (outer.contains(inner) && found.has(outer) && found.has(inner)) {
          // Giữ inner (chi tiết hơn), xóa outer
          found.delete(outer);
          break;
        }
      }
    }

    return found;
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

  function normalizePriority(raw) {
    const t = String(raw || '').toLowerCase();
    if (/(urgent|hỏa tốc|khẩn)/.test(t)) return 'urgent';
    if (/(high|cao|gấp|quan trọng)/.test(t)) return 'high';
    if (/(low|thấp|nhẹ)/.test(t)) return 'low';
    return 'medium';
  }

  function resolveSourceUrl(el) {
    const a = el.querySelector('a[href]');
    if (a?.href && /^https?:\/\//i.test(a.href)) return a.href;
    return window.location.href || null;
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

  async function syncAllTasks(triggerBtn) {
    const scanned = scanPage();
    const payloads = [];

    for (const [el, info] of scanned) {
      if (!info.title || info.title.length < 4) continue;
      payloads.push({
        title: info.title,
        description: info.description || '',
        due_at: info.dueAt || `${getTodayHcm()}T17:00:00+07:00`,
        priority: 'medium',
        status: 'pending',
        source_url: resolveSourceUrl(el),
      });
    }

    if (payloads.length === 0) {
      showToast('error', 'Không tìm thấy mục nào', 'Trang này không phát hiện được lịch/nhiệm vụ. Dùng nút "+ Lưu" ở góc phải để nhập tay.', 6000);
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

      if (createdCount > 0) {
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
          if (!triggerBtn.classList.contains('tf-ext-saved-all') && !triggerBtn.classList.contains('tf-ext-duplicate')) {
            triggerBtn.textContent = '⬆ Lưu tất cả mục';
          }
        }, 6000);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // GẮN NÚT VÀO TỪNG ROW
  // ═══════════════════════════════════════════════════════════════════════════

  function attachButtonToItem(el, info) {
    if (!(el instanceof HTMLElement)) return;
    if (el.dataset.tfExtInjected === 'true') return;
    el.dataset.tfExtInjected = 'true';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tf-ext-save-btn';
    btn.textContent = '+ Lưu';
    btn.title = `Lưu vào lịch trình: ${info.title}`;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      syncTaskPayload({
        title: info.title,
        description: info.description || '',
        due_at: info.dueAt || '',
        priority: 'medium',
        status: 'pending',
        source_url: resolveSourceUrl(el),
      }, btn);
    });

    // Gắn vào ô cuối cùng (td) hoặc append vào el
    const lastTd = el.tagName === 'TR'
      ? el.querySelector('td:last-child')
      : null;
    (lastTd || el).appendChild(btn);
  }

  function scanAndAttachButtons() {
    const found = scanPage();
    for (const [el, info] of found) {
      attachButtonToItem(el, info);
    }
  }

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
    dueInput.value = getDefaultDatetimeLocal();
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

  function injectFloatingButton() {
    if (document.getElementById('tf-ext-fab-wrap')) return;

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

  // Chạy lần đầu sau khi DOM ổn định
  setTimeout(scanAndAttachButtons, 800);
  injectFloatingButton();

  // Theo dõi DOM thay đổi (SPA navigation, lazy load)
  let debounceTimer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(scanAndAttachButtons, 600);
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
