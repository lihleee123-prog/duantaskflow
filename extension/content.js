/**
 * TaskFlow Collector - Content Script (Manifest V3)
 *
 * Nguyên tắc:
 * - KHÔNG crawl ngầm, KHÔNG tự gửi dữ liệu khi tải trang.
 * - Chỉ trích xuất và gửi dữ liệu khi người dùng chủ động nhấn "Lưu vào lịch trình".
 * - Khi trang nguồn thay đổi cấu trúc HTML, chỉ cần chỉnh sửa object SELECTORS bên dưới.
 */

(() => {
  if (window.__TASKFLOW_EXT_LOADED__) return;
  window.__TASKFLOW_EXT_LOADED__ = true;

  // ===========================================================================
  // CẤU HÌNH SELECTOR DOM
  // Mỗi site có thể có cấu trúc HTML khác nhau.
  // SELECTORS.sites = danh sách rule theo hostname, fallback về 'default'.
  // ===========================================================================

  const SITE_RULES = {
    // QuangTriWork
    'quangtriwork.quangtri.gov.vn': {
      taskItem: 'tr[class*="schedule"], tr[class*="event"], tr[class*="task"], tr[class*="item"], .schedule-item, .event-item, .task-row',
      title: 'td:nth-child(2), .event-title, .task-name, .title',
      dueAt: 'td:nth-child(1), .time, .due-time, time',
      description: 'td:nth-child(3), .location, .description',
      priority: null,
      buttonMount: 'td:last-child',
    },
    // Generic fallback cho mọi trang
    default: {
      taskItem: '[data-task-item], .task-item, .work-item, .schedule-item, .event-item, .mission-item, .nhiem-vu-item',
      title: '.task-title, [data-task-title], h3, h4, .title, .name, .event-name',
      dueAt: '[data-due-at], time[datetime], .task-due, .deadline, .due-date, .time',
      description: '.task-desc, .task-description, .description, .location, .dia-diem',
      priority: '.task-priority, [data-task-priority], .priority',
      buttonMount: '.task-actions, [data-task-actions]',
    },
  };

  function getSiteRule() {
    const host = window.location.hostname;
    return SITE_RULES[host] || SITE_RULES.default;
  }

  // SELECTORS động theo site
  const SELECTORS = {
    externalIdAttr: 'data-task-id',
    get taskItem() { return getSiteRule().taskItem; },
    get title() { return getSiteRule().title; },
    get dueAt() { return getSiteRule().dueAt; },
    get description() { return getSiteRule().description; },
    get priority() { return getSiteRule().priority; },
    get buttonMount() { return getSiteRule().buttonMount; },
  };

  // ===========================================================================
  // SMART DOM SCANNER — tự tìm row chứa thời gian + text khi SELECTORS không khớp
  // ===========================================================================

  const TIME_PATTERN = /\b([01]?\d|2[0-3])[:h]([0-5]\d)\b/;
  const DATE_PATTERN = /\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/;

  /**
   * Thử tìm text thời gian trong element hoặc các sibling gần đó.
   * Trả về chuỗi ISO hoặc '' nếu không tìm được.
   */
  function smartExtractDueAt(itemEl, dateContext) {
    // 1. Thử SELECTORS trước
    const sel = getSiteRule().dueAt;
    if (sel) {
      const el = itemEl.querySelector(sel);
      if (el) {
        const raw =
          el.getAttribute('data-due-at') ||
          el.getAttribute('datetime') ||
          el.textContent || '';
        if (raw.trim()) return raw.trim();
      }
    }

    // 2. Quét tất cả text trong item tìm pattern giờ
    const allText = itemEl.innerText || itemEl.textContent || '';
    const timeMatch = allText.match(TIME_PATTERN);
    if (timeMatch) {
      const hh = timeMatch[1].padStart(2, '0');
      const mm = timeMatch[2];
      // Tìm ngày từ context (header ngày của nhóm) hoặc hôm nay
      const dateStr = dateContext || getTodayHcm();
      return `${dateStr}T${hh}:${mm}:00+07:00`;
    }

    // 3. Tìm ngày trong text
    const dateMatch = allText.match(DATE_PATTERN);
    if (dateMatch) {
      const day = dateMatch[1].padStart(2, '0');
      const month = dateMatch[2].padStart(2, '0');
      const year = dateMatch[3]
        ? (dateMatch[3].length === 2 ? '20' + dateMatch[3] : dateMatch[3])
        : new Date().getFullYear();
      return `${year}-${month}-${day}T17:00:00+07:00`;
    }

    return '';
  }

  /**
   * Tự động tìm "ngày context" từ header gần nhất phía trên item
   * (ví dụ: "Chủ nhật, ngày 27/12/2026")
   */
  function findDateContext(itemEl) {
    let el = itemEl.parentElement;
    // Đi ngược DOM tối đa 6 cấp
    for (let i = 0; i < 6 && el; i++) {
      // Tìm heading/div anh em phía trên có chứa ngày
      const siblings = el.querySelectorAll('h1,h2,h3,h4,h5,[class*="date"],[class*="ngay"],[class*="header"]');
      for (const sib of siblings) {
        const text = sib.textContent || '';
        const m = text.match(DATE_PATTERN);
        if (m) {
          const day = m[1].padStart(2, '0');
          const month = m[2].padStart(2, '0');
          const year = m[3]
            ? (m[3].length === 2 ? '20' + m[3] : m[3])
            : new Date().getFullYear();
          return `${year}-${month}-${day}`;
        }
      }
      el = el.parentElement;
    }
    return getTodayHcm();
  }

  function getTodayHcm() {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
    return `${map.year}-${map.month}-${map.day}`;
  }

  /**
   * Smart title extraction — lấy text dài nhất trong item nếu selector không khớp
   */
  function smartExtractTitle(itemEl) {
    const sel = getSiteRule().title;
    if (sel) {
      const el = itemEl.querySelector(sel);
      if (el) {
        const t = el.textContent.trim();
        if (t.length > 2) return t;
      }
    }
    // Lấy tất cả text node trực tiếp, chọn cái dài nhất (thường là tiêu đề)
    const candidates = Array.from(itemEl.querySelectorAll('td, div, span, p'))
      .map((el) => el.textContent.trim())
      .filter((t) => t.length > 5 && !TIME_PATTERN.test(t) && !DATE_PATTERN.test(t))
      .sort((a, b) => b.length - a.length);
    return candidates[0] || itemEl.textContent.trim().slice(0, 200);
  }

  /**
   * Smart scan toàn trang — tìm các row có chứa giờ hoặc từ khóa nhiệm vụ
   * Dùng khi SELECTORS.taskItem không khớp gì cả.
   */
  function smartScanRows() {
    // Thử SELECTORS trước
    const bySelector = document.querySelectorAll(SELECTORS.taskItem);
    if (bySelector.length > 0) return Array.from(bySelector);

    // Fallback: tìm tr hoặc div/li có chứa pattern giờ
    const candidates = [];
    const rows = document.querySelectorAll('tr, li[class], div[class*="row"], div[class*="item"], div[class*="event"], div[class*="task"], div[class*="schedule"]');

    for (const row of rows) {
      // Bỏ qua nếu quá nhiều children (table header, container lớn)
      if (row.children.length > 10) continue;
      const text = row.textContent || '';
      if (text.length < 5 || text.length > 500) continue;
      if (TIME_PATTERN.test(text) || DATE_PATTERN.test(text)) {
        candidates.push(row);
      }
    }
    return candidates;
  }

  // ===========================================================================
  // TOAST NOTIFICATION UI
  // ===========================================================================
  function getToastContainer() {
    let container = document.getElementById('tf-ext-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'tf-ext-toast-container';
      container.className = 'tf-ext-toast-container';
      document.body.appendChild(container);
    }
    return container;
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

    let timer = null;
    if (durationMs > 0) {
      timer = setTimeout(() => toast.remove(), durationMs);
    }

    return {
      update(nextType, nextTitle, nextBody, nextDuration = 4500) {
        if (timer) clearTimeout(timer);
        toast.className = `tf-ext-toast ${nextType}`;
        titleEl.textContent = nextTitle;
        let bodyEl = toast.querySelector('.tf-ext-toast-body');
        if (nextBody) {
          if (!bodyEl) {
            bodyEl = document.createElement('div');
            bodyEl.className = 'tf-ext-toast-body';
            toast.appendChild(bodyEl);
          }
          bodyEl.textContent = nextBody;
        } else if (bodyEl) {
          bodyEl.remove();
        }
        timer = setTimeout(() => toast.remove(), nextDuration);
      },
      remove() {
        if (timer) clearTimeout(timer);
        toast.remove();
      },
    };
  }

  // ===========================================================================
  // PARSE DỮ LIỆU TỪ DOM (chỉ chạy khi người dùng bấm nút)
  // ===========================================================================
  function normalizePriority(raw) {
    const text = String(raw || '').trim().toLowerCase();
    if (/(urgent|hỏa tốc|hoa toc|khẩn cấp|khan cap|khẩn|khan|p0|p1)/.test(text)) return 'urgent';
    if (/(high|cao|gấp|gap|p2|quan trọng)/.test(text)) return 'high';
    if (/(low|thấp|thap|nhẹ|p4)/.test(text)) return 'low';
    return 'medium';
  }

  function extractDueAtRaw(itemEl) {
    return smartExtractDueAt(itemEl, findDateContext(itemEl));
  }

  function resolveSourceUrl(itemEl) {
    const linkEl = itemEl.querySelector('a[href]');
    if (linkEl?.href && /^https?:\/\//i.test(linkEl.href)) {
      return linkEl.href;
    }
    return /^https?:\/\//i.test(window.location.href) ? window.location.href : null;
  }

  function extractTaskFromItem(itemEl) {
    const title = smartExtractTitle(itemEl);
    const dueAtRaw = extractDueAtRaw(itemEl);

    const descSel = getSiteRule().description;
    const descEl = descSel ? itemEl.querySelector(descSel) : null;
    const description = (descEl?.textContent || '').trim();

    const priSel = getSiteRule().priority;
    const priorityEl = priSel ? itemEl.querySelector(priSel) : null;
    const priority = normalizePriority(
      priorityEl?.getAttribute('data-task-priority') || priorityEl?.textContent
    );

    const externalId = (itemEl.getAttribute(SELECTORS.externalIdAttr) || '').trim() || undefined;
    const sourceUrl = resolveSourceUrl(itemEl);

    return {
      external_id: externalId,
      title,
      description,
      due_at: dueAtRaw,
      priority,
      status: 'pending',
      source_url: sourceUrl,
    };
  }

  function getDefaultHcmDatetimeLocal() {
    // Mặc định 17:00 hôm nay theo giờ Việt Nam (UTC+7)
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const map = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    return `${map.year}-${map.month}-${map.day}T17:00`;
  }

  // ===========================================================================
  // GỬI TASK QUA BACKGROUND SERVICE WORKER
  // ===========================================================================
  async function syncTaskPayload(payload, triggerBtn) {
    if (!payload.title) {
      showToast('error', 'Thiếu tiêu đề', 'Không tìm thấy tiêu đề công việc để lưu.');
      return;
    }

    if (!payload.due_at) {
      // Nếu DOM không có deadline rõ ràng, mở modal để người dùng chọn deadline
      openQuickCaptureModal(payload);
      return;
    }

    if (triggerBtn) triggerBtn.disabled = true;
    const toast = showToast('loading', 'Đang lưu...', payload.title, 0);

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'SYNC_TASK',
        payload,
      });

      if (!response?.ok) {
        toast.update(
          'error',
          'Lưu thất bại',
          response?.error || 'Không thể kết nối tới Backend TaskFlow.',
          6000
        );
        return;
      }

      if (response.duplicate) {
        toast.update(
          'duplicate',
          'Đã tồn tại (không trùng)',
          `Công việc "${payload.title}" đã có trong lịch trình.`,
          4500
        );
        if (triggerBtn) {
          triggerBtn.textContent = '✓ Đã có';
          triggerBtn.classList.add('tf-ext-duplicate');
        }
        return;
      }

      toast.update(
        'success',
        'Đã thêm mới vào lịch trình',
        payload.title,
        4500
      );
      if (triggerBtn) {
        triggerBtn.textContent = '✓ Đã lưu';
        triggerBtn.classList.add('tf-ext-saved');
      }
    } catch (err) {
      toast.update(
        'error',
        'Lỗi Extension',
        err?.message || 'Vui lòng tải lại trang và thử lại.',
        6000
      );
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  // ===========================================================================
  // GẮN NÚT "LƯU VÀO LỊCH TRÌNH" VÀO TỪNG ITEM CÔNG VIỆC
  // ===========================================================================
  function attachButtonToItem(itemEl) {
    if (!(itemEl instanceof HTMLElement)) return;
    if (itemEl.dataset.tfExtInjected === 'true') return;

    // Kiểm tra có title hợp lệ không trước khi gắn nút
    const title = smartExtractTitle(itemEl);
    if (!title || title.length < 3) return;

    itemEl.dataset.tfExtInjected = 'true';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tf-ext-save-btn';
    btn.textContent = '+ Lưu vào lịch trình';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const payload = extractTaskFromItem(itemEl);
      syncTaskPayload(payload, btn);
    });

    const mountSel = getSiteRule().buttonMount;
    const mountTarget = mountSel ? itemEl.querySelector(mountSel) : null;
    if (mountTarget) {
      mountTarget.appendChild(btn);
    } else {
      itemEl.appendChild(btn);
    }
  }

  function scanAndAttachButtons() {
    const items = smartScanRows();
    items.forEach(attachButtonToItem);
  }

  // ===========================================================================
  // LƯU TẤT CẢ MỤC TRÊN TRANG (1 bấm — gom toàn bộ task khớp SELECTORS)
  // ===========================================================================

  /**
   * Thu thập tất cả task item trên trang, trả về mảng payload hợp lệ.
   * Bỏ qua item không có tiêu đề. Item không có deadline sẽ dùng 17:00 hôm nay.
   */
  function collectAllTaskPayloads() {
    const items = smartScanRows();
    const payloads = [];

    items.forEach((itemEl) => {
      const title = smartExtractTitle(itemEl);
      if (!title || title.length < 3) return;

      const dueAtRaw = smartExtractDueAt(itemEl, findDateContext(itemEl));
      const dueAt = dueAtRaw || `${getTodayHcm()}T17:00:00+07:00`;

      const descSel = getSiteRule().description;
      const descEl = descSel ? itemEl.querySelector(descSel) : null;

      payloads.push({
        external_id: (itemEl.getAttribute(SELECTORS.externalIdAttr) || '').trim() || undefined,
        title,
        description: (descEl?.textContent || '').trim(),
        due_at: dueAt,
        priority: 'medium',
        status: 'pending',
        source_url: resolveSourceUrl(itemEl),
      });
    });

    return payloads;
  }

  async function syncAllTasks(triggerBtn) {
    const payloads = collectAllTaskPayloads();

    if (payloads.length === 0) {
      showToast(
        'error',
        'Không tìm thấy mục nào',
        'Trang này không có task nào khớp với SELECTORS. Thử dùng nút "+ Lưu vào lịch trình" ở góc phải.',
        6000
      );
      return;
    }

    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = `Đang lưu ${payloads.length} mục...`;
    }

    const toast = showToast(
      'loading',
      `Đang lưu ${payloads.length} mục...`,
      'Vui lòng chờ, không tắt trang.',
      0
    );

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'SYNC_ALL_TASKS',
        payload: { items: payloads },
      });

      if (!response?.ok) {
        toast.update(
          'error',
          'Lưu thất bại',
          response?.error || 'Không thể kết nối tới Backend TaskFlow.',
          7000
        );
        return;
      }

      const { createdCount, duplicateCount, errorCount } = response;
      const parts = [];
      if (createdCount > 0) parts.push(`✅ ${createdCount} mới`);
      if (duplicateCount > 0) parts.push(`⚠️ ${duplicateCount} đã có`);
      if (errorCount > 0) parts.push(`❌ ${errorCount} lỗi`);

      if (createdCount > 0) {
        toast.update('success', 'Đã lưu xong!', parts.join('  ·  '), 6000);
        if (triggerBtn) {
          triggerBtn.textContent = `✓ Đã lưu ${createdCount} mục`;
          triggerBtn.classList.add('tf-ext-saved-all');
        }
      } else if (duplicateCount > 0 && createdCount === 0) {
        toast.update('duplicate', 'Tất cả đã có trong lịch trình', parts.join('  ·  '), 5000);
        if (triggerBtn) {
          triggerBtn.textContent = '✓ Đã có trong lịch trình';
          triggerBtn.classList.add('tf-ext-duplicate');
        }
      } else {
        toast.update('error', 'Không lưu được mục nào', parts.join('  ·  '), 6000);
      }
    } catch (err) {
      toast.update(
        'error',
        'Lỗi Extension',
        err?.message || 'Vui lòng tải lại trang và thử lại.',
        6000
      );
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        // Reset label sau 6 giây nếu không có lớp saved/duplicate
        setTimeout(() => {
          if (
            !triggerBtn.classList.contains('tf-ext-saved-all') &&
            !triggerBtn.classList.contains('tf-ext-duplicate')
          ) {
            triggerBtn.textContent = '⬆ Lưu tất cả mục';
          }
        }, 6000);
      }
    }
  }

  // ===========================================================================
  // FLOATING BUTTON + QUICK CAPTURE MODAL (dùng cho mọi trang web)
  // ===========================================================================
  function openQuickCaptureModal(prefill = {}) {
    const existing = document.getElementById('tf-ext-modal-backdrop');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'tf-ext-modal-backdrop';
    backdrop.className = 'tf-ext-modal-backdrop';

    const defaultSourceUrl =
      prefill.source_url || (/^https?:\/\//i.test(window.location.href) ? window.location.href : '');
    const selectedText = window.getSelection()?.toString()?.trim() || '';

    backdrop.innerHTML = `
      <form class="tf-ext-modal" id="tf-ext-quick-form">
        <div class="tf-ext-modal-header">
          <span>Lưu nhanh vào TaskFlow</span>
          <button type="button" class="tf-ext-modal-close" aria-label="Đóng">&times;</button>
        </div>
        <div class="tf-ext-modal-body">
          <div class="tf-ext-field">
            <label for="tf-ext-title">Tiêu đề công việc *</label>
            <input id="tf-ext-title" type="text" required maxlength="300" placeholder="Ví dụ: Nộp báo cáo tháng 12" />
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
            <textarea id="tf-ext-desc" placeholder="Ghi chú ngắn..."></textarea>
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
      </form>
    `;

    document.body.appendChild(backdrop);

    const form = backdrop.querySelector('#tf-ext-quick-form');
    const titleInput = backdrop.querySelector('#tf-ext-title');
    const dueInput = backdrop.querySelector('#tf-ext-due');
    const prioritySelect = backdrop.querySelector('#tf-ext-priority');
    const descInput = backdrop.querySelector('#tf-ext-desc');
    const urlInput = backdrop.querySelector('#tf-ext-url');
    const submitBtn = backdrop.querySelector('.tf-ext-btn-submit');

    titleInput.value = prefill.title || document.title || '';
    dueInput.value = getDefaultHcmDatetimeLocal();
    prioritySelect.value = prefill.priority || 'medium';
    descInput.value = prefill.description || selectedText;
    urlInput.value = defaultSourceUrl;

    const closeModal = () => backdrop.remove();
    backdrop.querySelector('.tf-ext-modal-close').addEventListener('click', closeModal);
    backdrop.querySelector('.tf-ext-btn-cancel').addEventListener('click', closeModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const dueRaw = dueInput.value.trim();
      const payload = {
        external_id: prefill.external_id || undefined,
        title: titleInput.value.trim(),
        due_at: dueRaw ? `${dueRaw}:00+07:00` : '',
        priority: prioritySelect.value,
        description: descInput.value.trim(),
        source_url: urlInput.value.trim() || null,
        status: 'pending',
      };

      submitBtn.disabled = true;
      await syncTaskPayload(payload);
      submitBtn.disabled = false;
      closeModal();
    });

    titleInput.focus();
  }

  function injectFloatingButton() {
    if (document.getElementById('tf-ext-fab-wrap')) return;

    // Wrapper chứa cả 2 nút nổi
    const wrap = document.createElement('div');
    wrap.id = 'tf-ext-fab-wrap';
    wrap.className = 'tf-ext-fab-wrap';

    // Nút "Lưu tất cả mục" — chỉ hữu ích khi trang có SELECTORS khớp
    const saveAllBtn = document.createElement('button');
    saveAllBtn.id = 'tf-ext-save-all-btn';
    saveAllBtn.type = 'button';
    saveAllBtn.className = 'tf-ext-save-all-btn';
    saveAllBtn.textContent = '⬆ Lưu tất cả mục';
    saveAllBtn.title = 'Lưu toàn bộ công việc đang hiển thị trên trang vào lịch trình';
    saveAllBtn.addEventListener('click', () => syncAllTasks(saveAllBtn));

    // Nút FAB "Lưu nhanh 1 việc" — dùng cho mọi trang
    const fab = document.createElement('button');
    fab.id = 'tf-ext-fab';
    fab.type = 'button';
    fab.className = 'tf-ext-fab';
    fab.textContent = '+ Lưu vào lịch trình';
    fab.title = 'Mở form nhập nhanh 1 công việc';
    fab.addEventListener('click', () => openQuickCaptureModal());

    wrap.appendChild(saveAllBtn);
    wrap.appendChild(fab);
    document.body.appendChild(wrap);
  }

  // Khởi tạo giao diện nút (không đọc hay gửi dữ liệu tự động)
  scanAndAttachButtons();
  injectFloatingButton();

  // Chỉ gắn nút cho các dòng task mới xuất hiện (SPA / pagination), KHÔNG gửi dữ liệu
  const observer = new MutationObserver(() => {
    scanAndAttachButtons();
  });
  observer.observe(document.body, { childList: true, subtree: true });
})();
