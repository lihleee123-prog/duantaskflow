/**
 * TaskFlow Collector - Nhận biết thanh chuyển trang của danh sách
 *
 * Nạp trước content.js. Chỉ tìm nút, không tự bấm.
 * TaskFlowPager.find(elements) → null | { current, page(n), towardFirst() }
 * Không chắc đang ở trang mấy thì trả null, thà không sang trang còn hơn bấm nhầm.
 */
(() => {
  if (globalThis.TaskFlowPager) return;

  const HINT_SEL = '[class*="pagin" i],[class*="pager" i],[id*="pager" i],[id*="paginat" i],[aria-label*="pagination" i],[aria-label*="phân trang" i]';
  // Lịch tháng cũng có dãy 1 2 3, và nút "next" của nó là sang tuần khác
  const CALENDAR_SEL = '[class*="calendar" i],[class*="datepicker" i],[class*="date-picker" i],[class^="fc-"],[class*=" fc-"],[class*="tf-ext-"]';
  const RX_ON = /(^|[\s_-])(active|current|selected|highlight)([\s_-]|$)/i;
  const RX_OFF = /(^|[\s_-])disabled([\s_-]|$)/i;

  const LABELS = {
    next: /^(trang )?(sau|tiếp|tiếp theo|kế tiếp|kế)( trang)?\s*[›>»→]?$|^(go to )?next( page)?\s*[›>»→]?$|^[›>→]$/i,
    prev: /^[‹<«←]?\s*(trang )?trước$|^[‹<«←]?\s*(go to )?prev(ious)?( page)?$|^[‹<←]$/i,
    first: /^(trang )?đầu( tiên)?$|^(go to )?first( page)?$|^(«|<<|\|<)$/i,
  };
  const CLASSES = {
    next: /(^|[\s_-])next([\s_-]|$)|arrow-60-right|(angle|chevron|caret)-right/i,
    prev: /(^|[\s_-])prev(ious)?([\s_-]|$)|arrow-60-left|(angle|chevron|caret)-left/i,
    first: /(^|[\s_-])first([\s_-]|$)|arrow-end-left|(angle|chevron)-double-left/i,
  };

  const clean = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const cls = (el) => el.getAttribute('class') || '';

  /** Xét phần tử và các lớp bọc ngoài, nhưng dừng trước khung chứa cả thanh. */
  function wrappers(el, box) {
    const out = [];
    for (let p = el; p && p !== box && out.length < 3; p = p.parentElement) {
      if (out.length && clean(p.textContent) !== clean(el.textContent)) break;
      out.push(p);
    }
    return out;
  }

  const isOff = (el, box) => wrappers(el, box).some((p) => p.disabled || p.getAttribute('aria-disabled') === 'true' || RX_OFF.test(cls(p)));
  const isOn = (el, box) => wrappers(el, box).some((p) =>
    RX_ON.test(cls(p)) || p.getAttribute('aria-selected') === 'true' || /^(true|page)$/.test(p.getAttribute('aria-current') || ''));

  /** Chỉ bấm nút hoặc liên kết trong cùng trang web. */
  function usable(el, box) {
    if (!el || isOff(el, box)) return null;
    const href = el.closest('a[href]')?.getAttribute('href') || '';
    if (/^(https?:)?\/\//i.test(href) && new URL(href, location.href).origin !== location.origin) return null;
    return el;
  }

  function numbersIn(box) {
    const map = new Map();
    for (const el of box.querySelectorAll('a,button,li,span,td,div,b,strong')) {
      if (el.childElementCount || !/^\d{1,4}$/.test(clean(el.textContent)) || !shown(el)) continue;
      const n = Number(clean(el.textContent));
      if (!map.has(n)) map.set(n, el);
    }
    // Bỏ số lẻ loi như "10 dòng/trang" hay tổng số trang
    for (const n of [...map.keys()]) if (n !== 1 && !map.has(n - 1) && !map.has(n + 1)) map.delete(n);
    return map;
  }

  function arrow(box, kind) {
    const all = [...box.querySelectorAll('a,button,li,span,td,[role="button"]')].filter((el) => shown(el) && !/^\d+$/.test(clean(el.textContent)));
    const byLabel = all.filter((el) => [el.textContent, el.getAttribute('aria-label'), el.getAttribute('title')].some((t) => LABELS[kind].test(clean(t))));
    const byClass = all.filter((el) => clean(el.textContent).length < 20 && !el.querySelector('a + a, li, td') &&
      [cls(el), el.id, ...[...el.querySelectorAll('i,span,svg')].map(cls)].some((c) => CLASSES[kind].test(c)));
    const el = byLabel.pop() || byClass[0];
    if (!el) return null;
    // Trạng thái khóa hay nằm ở thẻ bọc ngoài, còn lệnh bấm nằm ở thẻ trong
    return usable(el.querySelector('a,button') || el, box);
  }

  function currentOf(box, numbers) {
    const input = [...box.querySelectorAll('input')].find((i) => /^\d{1,4}$/.test(i.value.trim()) && !/hidden|checkbox|radio/.test(i.type));
    if (input) return Number(input.value);
    const on = [...numbers].filter(([, el]) => isOn(el, box));
    if (on.length === 1) return on[0][0];
    // Kiểu ASP.NET: trang đang xem là chữ thường, các trang khác là liên kết
    const plain = [...numbers].filter(([, el]) => !el.closest('a[href],button:not([disabled])'));
    if (!on.length && plain.length === 1 && numbers.size > 1) return plain[0][0];
    const text = clean(box.textContent);
    const m = /trang\s*:?\s*(\d+)\s*(?:\/|trên|của)\s*\d+|page\s*(\d+)\s*of\s*\d+/i.exec(text);
    if (m) return Number(m[1] || m[2]);
    const r = /(\d+)\s*[-–]\s*(\d+)\s*(?:của|of|trong|trên|\/)\s*\d+/i.exec(text);
    if (r && Number(r[2]) >= Number(r[1])) return Math.round((r[1] - 1) / (r[2] - r[1] + 1)) + 1;
    return null;
  }

  function candidates() {
    const boxes = [...document.querySelectorAll(HINT_SEL)];
    // Không có tên class gợi ý: tìm khối nhỏ nhất chứa cả "1" và "2"
    for (const el of document.querySelectorAll('a,button')) {
      if (el.childElementCount || !/^[1-3]$/.test(clean(el.textContent))) continue;
      let p = el.parentElement;
      for (let i = 0; i < 5 && p && p !== document.body; i++, p = p.parentElement) {
        const n = numbersIn(p);
        if (n.has(1) && n.has(2)) { boxes.push(p); break; }
      }
    }
    return boxes.filter((b) => shown(b) && !b.closest(CALENDAR_SEL) && !b.querySelector('textarea') && clean(b.textContent).length < 250);
  }

  /** Thanh chuyển trang gần danh sách nhất. */
  function find(elements) {
    let best = null;
    for (const box of candidates()) {
      const numbers = numbersIn(box);
      if (numbers.size > 15) continue;
      const current = currentOf(box, numbers);
      if (!current) continue;
      let depth = 0;
      let p = box;
      while (p && !elements.some((el) => p.contains(el))) { p = p.parentElement; depth++; }
      if (!p || depth > 8 || (best && best.depth <= depth)) continue;
      const pager = {
        depth,
        current,
        page: (n) => usable(numbers.get(n), box) || (n === current + 1 ? arrow(box, 'next') : null),
        towardFirst: () => usable(numbers.get(1), box) || arrow(box, 'first') || arrow(box, 'prev'),
      };
      if (pager.page(current + 1) || current > 1) best = pager;
    }
    return best;
  }

  globalThis.TaskFlowPager = { find };
})();
