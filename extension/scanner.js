/**
 * TaskFlow Collector - Bộ quét lịch / công việc
 *
 * Nạp TRƯỚC content.js. Chỉ đọc DOM, không sửa trang và không gọi mạng.
 * API: TaskFlowScanner.scan() → [{ el, mount, title, description, dueAt, issued, priority, externalId, lines }]
 *
 * Nguyên tắc: không bịa ngày. Mục không xác định được ngày sẽ có dueAt = ''.
 * Có ngày nhưng nguồn không ghi giờ thì dùng giờ mặc định và ghi chú vào mô tả.
 */
(() => {
  if (globalThis.TaskFlowScanner) return;

  // Giờ tạm khi trang nguồn chỉ ghi buổi hoặc chỉ ghi ngày
  const DEFAULT_TIME = { sáng: '08:00', trưa: '12:00', chiều: '14:00', tối: '19:00', none: '17:00' };
  const MAX_TITLE = 300;
  const MAX_DESC = 1000;
  const TITLE_SEL = 'h1,h2,h3,h4,h5,h6,[class*="title" i],[class*="subject" i],[class*="summary" i],[class*="tieu-de" i],[class*="tieude" i]';

  // ─── Từ khóa ───────────────────────────────────────────────────────────────
  const RX_TASK_KW = /(nhiệm vụ|công việc|sự kiện|deadline|task|event|meeting|họp|hội nghị|hội thảo|tham dự|chủ trì|làm việc)/i;
  const RX_DUE = /(?<!\p{L})(hạn|deadline|due|hoàn thành|thực hiện)(?!\p{L})/iu;
  const RX_IGNORE = /(?<!\p{L})ngày\s*(đến|phát hành|chuyển|vb)(?!\p{L})(?!\s*(ngày|\d))|(ngày|giờ|thời gian)\s*(giao|tạo|đăng|ban hành|ký|nhận|gửi|cập nhật|sinh|văn bản)(?!\p{L})|(?<!\p{L})(đăng|tạo|ký|gửi)\s*(lúc|ngày|bởi|:)|cập nhật|ban hành|created|updated|posted|published/iu;
  const RX_END = /kết thúc|đến ngày|(?<!\p{L})end(?!\p{L})/iu;
  const RX_TITLE_COL = [
    /trích yếu/i,
    /^\s*tên (nhiệm vụ|công việc|việc)(?!\p{L})/iu, // có cả "Tên nhiệm vụ" và "Nội dung nhiệm vụ" thì lấy tên, vì nội dung hay để trống
    /nội dung/i,
    /công việc|nhiệm vụ|sự kiện|hoạt động|cuộc họp|tiêu đề|(?<!\p{L})(title|task|subject|event)(?!\p{L})/iu,
    /^(?!.*(họ|người|đơn vị)).*(?<!\p{L})tên(?!\p{L})/iu,
  ];
  const RX_TIME_COL = /thời gian|ngày|giờ|thứ|buổi|hạn|deadline|due|date|time/i;
  const RX_SKIP_COL = /^\s*(stt|tt|#|no\.?|thao tác|chức năng|hành động|actions?)\s*$/i;
  const RX_NOT_TITLE_COL = /^\s*(ngày|hạn|thời hạn|người|cán bộ|lãnh đạo|đơn vị|phòng|mã|loại|số|nhóm|trạng thái|tình trạng|tiến độ|kết quả)(?!\p{L})|(?<!\p{L})(đánh giá|nhận xét|tham mưu)(?!\p{L})/iu;
  const RX_STATUS_COL = /trạng thái|tình trạng|tiến độ/i;
  const RX_SECRET_COL = /(?<!\p{L})mật(?!\p{L}|\s*khẩu)/iu;
  const RX_DOC_COL = /trích yếu|số\s*(,|và|\/)?\s*(ký|kí|kh)?\s*hiệu|số (văn bản|vb|đến|đi)(?!\p{L})/iu;
  const RX_PRIORITY_COL = /ưu tiên|mức độ|độ khẩn|priority/i;
  const RX_HEADER_KW = /^(stt|tt|#)$|thời gian|ngày|giờ|thứ|buổi|nội dung|công việc|nhiệm vụ|sự kiện|hoạt động|địa điểm|thành phần|chủ trì|chuẩn bị|ghi chú|hạn|trạng thái|sáng|chiều|tối|tên|người|đơn vị|lãnh đạo|giám đốc|ưu tiên|tiêu đề|title|time|date|location/i;
  const RX_PRIORITY_VALUE = /^(hỏa tốc|hoả tốc|thượng khẩn|khẩn|gấp|cao|quan trọng|trung bình|bình thường|thường|thấp|urgent|high|medium|normal|low)$/i;
  const RX_NOISE = /^(xem( thêm| chi tiết)?|chưa đánh giá|chi tiết|tất cả|thêm|xóa|xoá|sửa|lưu|hủy|huỷ|ok|cancel|close|more|load|next|prev|home|back|details?|edit|delete|nghỉ|trống|không|\d+\s*(sự kiện|lịch|mục|cuộc họp|công việc|nhiệm vụ|events?)|[\d\s\p{P}\p{S}]*)$/iu;

  // ─── Chuẩn hóa ─────────────────────────────────────────────────────────────
  const pad = (n) => String(n).padStart(2, '0');
  const letters = (s) => (s.match(/[\p{L}\d]/gu) || []).length;
  const clean = (s) =>
    String(s || '')
      .normalize('NFC') // nhiều trang tiếng Việt dùng dấu tổ hợp (NFD) khiến từ khóa không khớp
      .replace(/[\u200b-\u200d\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const stripEdge = (s) => s.replace(/^[\s\-‐-―:;,.)\]|*•·+]+/, '').replace(/[\s\-‐-―:;,|(\[]+$/, '');

  function hcmIso(date) {
    return new Date(date.getTime() + 7 * 3600e3).toISOString().slice(0, 19);
  }
  const today = () => hcmIso(new Date()).slice(0, 10);
  const toUtc = (ymd) => Date.parse(`${ymd}T00:00:00Z`);
  const addDays = (ymd, n) => new Date(toUtc(ymd) + n * 864e5).toISOString().slice(0, 10);
  const uniq = (arr) => [...new Set(arr)];

  function makeYmd(y, m, d) {
    y = Number(y); m = Number(m); d = Number(d);
    if (y < 100) y += 2000;
    if (y < 2000 || y > 2100) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt.toISOString().slice(0, 10);
  }

  /** Ngày không ghi năm → chọn năm gần mốc tham chiếu nhất (03/01 xem vào tháng 12 là năm sau). */
  function nearestYear(m, d, ref) {
    const y0 = Number(ref.slice(0, 4));
    return [y0 - 1, y0, y0 + 1]
      .map((y) => makeYmd(y, m, d))
      .filter(Boolean)
      .sort((a, b) => Math.abs(toUtc(a) - toUtc(ref)) - Math.abs(toUtc(b) - toUtc(ref)))[0] || null;
  }

  // ─── Tách token ngày / giờ / thứ / buổi ────────────────────────────────────
  const NOT_NUM_BEFORE = '(?<!\\d)(?<!\\d[.,:\\/])';
  const END = '(?![\\p{L}\\d])';
  const SUFFIX = '(?:([ap])' + END + '|\\s*(am|pm|a\\.m\\.?|p\\.m\\.?|sa|ch|sáng|trưa|chiều|tối)' + END +
    '(?!\\s+(?:ưu|đa|thiểu|dài|cao|rộng|sâu|tạo|kiến)(?!\\p{L})))?';

  const RX = {
    lunar: /\(?\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s*(?:âl|âm lịch)\s*\)?/giu,
    ymd: /(?<!\d)(\d{4})([-\/.])(\d{1,2})\2(\d{1,2})(?!\d)/g,
    dayRange: /(?<![\d\/.,:hg-])(?<!thứ\s*)(?<!(?<!\p{L})t)(\d{1,2})\s*(?:-|đến|và)\s*(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}))?(?![\d\/])/giu,
    dmy: /(?<!\d)(?<!\d[.,:\/])(\d{1,2})\s*([-\/.])\s*(\d{1,2})\s*\2\s*(\d{4}|[2-4]\d)(?![\d\/])/g,
    words: /(?<!\d)(\d{1,2})\s+(?:tháng|thg)\s+(\d{1,2})(?!\d)(?:\s*,?\s*(?:năm\s+)?(\d{4}))?/giu,
    dm: /(?<!\d)(?<![\/:h])(?<!\d[.,])(\d{1,2})\s*([-\/.])\s*(\d{1,2})(?!\d|\s*\/|:\d|[.,]\d|%)/giu,
    rel: /(?<!\p{L})(hôm nay|ngày mai|ngày kia)(?!\p{L})/giu,
    time: new RegExp(NOT_NUM_BEFORE + '(\\d{1,2})(?:(:)|\\s*(?:giờ|h|g)\\s*)([0-5]\\d)(?!\\d)(?::[0-5]\\d(?!\\d))?(?:\\s*(?:phút|ph)' + END + ')?' + SUFFIX, 'giu'),
    hour: new RegExp(NOT_NUM_BEFORE + '(?<!trong\\s)(?<!vòng\\s)(\\d{1,2})\\s*(?:giờ|h)(?![\\p{L}\\d\\/])' + SUFFIX, 'giu'),
    ampm: new RegExp(NOT_NUM_BEFORE + '(\\d{1,2})\\s*(am|pm)' + END, 'giu'),
    wd: /(?<!\p{L})(?:thứ\s*(hai|ba|tư|năm|sáu|bảy|bẩy|[2-7])|(chủ\s*nhật|cn)|t([2-7]))(?![\p{L}\d])/giu,
    session: /(?<!\p{L})(?:buổi\s+)?(sáng|trưa|chiều|tối)(?=\s*(?:$|[:,;()\-.]|\d|\u0001|(?:nay|mai|ngày|lúc|từ|thứ|chủ nhật|cn|họp|dự|làm việc)(?!\p{L})))/giu,
  };
  const WD = { hai: 1, ba: 2, tư: 3, năm: 4, sáu: 5, bảy: 6, bẩy: 6 };
  const DM_BEFORE = /(?:(?<!\p{L})(?:ngày|thứ\s*\S+|chủ nhật|cn|t[2-7]|hạn|deadline|trước|đến|từ|hôm|lúc|sáng|chiều|tối)|\u0001|\()[\s,:(\-]*$/iu;
  const DM_DAY_BEFORE = /(?<!\p{L})(?:ngày|thứ\s*\S+|chủ nhật|cn|t[2-7])[\s,:(\-]*$/iu;

  function shiftHour(h, session) {
    if (session === 'chiều' && h >= 1 && h <= 6) return h + 12;
    if (session === 'tối' && h >= 5 && h <= 11) return h + 12;
    if (session === 'trưa' && h >= 1 && h <= 2) return h + 12;
    return h;
  }

  function timeToken(h, m, suffix) {
    h = Number(h);
    if (h > 23) return null;
    const s = (suffix || '').toLowerCase().replace(/\./g, '');
    if (!s) return { type: 'time', h, m: Number(m), fixed: false };
    if (/^(pm|p|ch)$/.test(s)) h = h < 12 ? h + 12 : h;
    else if (/^(am|a|sa)$/.test(s)) h = h === 12 ? 0 : h;
    else h = shiftHour(h, s);
    return { type: 'time', h, m: Number(m), fixed: true };
  }

  /** Trả về token theo thứ tự xuất hiện. Vùng đã nhận được che bằng \u0001 để không bị đọc hai lần. */
  function tokenize(raw) {
    let s = raw.replace(/[‐-―−]/g, '-').replace(RX.lunar, (m) => ' '.repeat(m.length));
    const out = [];
    const take = (rx, fn) => {
      const src = s;
      for (const m of src.matchAll(rx)) {
        const r = fn(m, src);
        if (!r) continue;
        const start = m.index;
        const end = start + m[0].length;
        for (const t of [].concat(r)) out.push({ ...t, start, end });
        s = s.slice(0, start) + '\u0001'.repeat(end - start) + s.slice(end);
      }
    };
    const full = (ymd) => ymd && { type: 'date', ymd };
    const part = (d, m) => (makeYmd(2024, m, d) ? { type: 'date', d: Number(d), m: Number(m) } : null);

    take(RX.ymd, (m) => full(makeYmd(m[1], m[3], m[4])));
    take(RX.dayRange, (m) => {
      if (Number(m[1]) >= Number(m[2])) return null;
      const mk = (d) => (m[4] ? full(makeYmd(m[4], m[3], d)) : part(d, m[3]));
      const a = mk(m[1]);
      const b = mk(m[2]);
      return a && b ? [a, b] : null;
    });
    take(RX.dmy, (m) => full(makeYmd(m[4], m[3], m[1])));
    take(RX.words, (m) => (m[3] ? full(makeYmd(m[3], m[2], m[1])) : part(m[1], m[2])));
    // dd/mm trần dễ nhầm với "8/10 người", "10/12 nhiệm vụ" → cần ngữ cảnh ngày
    take(RX.dm, (m, src) => {
      const before = s.slice(0, m.index);
      const after = src.slice(m.index + m[0].length);
      if (m[2] !== '/') return DM_DAY_BEFORE.test(before) ? part(m[1], m[3]) : null;
      const alone = letters(before.replace(/\u0001/g, '')) + letters(after) <= 3;
      const nextToTime = /^\s*[-,]?\s*(?:lúc\s*)?\d{1,2}\s*(?:h|:|giờ)/i.test(after) || /\d\s*(?:h|giờ|:)\s*\d{0,2}[\s,\-]*$/i.test(before);
      const rangeStart = /^\s*(?:-|đến)\s*(?:ngày\s*)?(?:\d{1,2}\/\d|\u0001)/i.test(s.slice(m.index + m[0].length));
      return alone || nextToTime || rangeStart || DM_BEFORE.test(before) ? part(m[1], m[3]) : null;
    });
    take(RX.rel, (m) => ({ rel: true, ...full(addDays(today(), { 'hôm nay': 0, 'ngày mai': 1, 'ngày kia': 2 }[m[1].toLowerCase()])) }));
    take(RX.time, (m) => timeToken(m[1], m[3], (m[2] && m[4]) || m[5]));
    take(RX.hour, (m) => timeToken(m[1], 0, m[3]));
    take(RX.ampm, (m) => (Number(m[1]) <= 12 ? timeToken(m[1], 0, m[2]) : null));
    take(RX.wd, (m) => {
      const k = (m[1] || m[3] || '').toLowerCase();
      return { type: 'wd', dow: m[2] ? 0 : WD[k] ?? Number(k) - 1 };
    });
    take(RX.session, (m) => ({ type: 'session', session: m[1].toLowerCase() }));
    return out.sort((a, b) => a.start - b.start);
  }

  const RX_GAP = /^(?:[\s,;:()\[\]\-.\/|~]|(?:từ|đến|tới|lúc|hồi|vào|khoảng|ngày|và|giờ|hôm|kết thúc)(?!\p{L}))*$/iu;
  const RX_FIRST_GAP = /^\s*(?:\d{1,2}[.)]|[a-z][.)])?[\s*•·+►▪●✓\-]*(?:(?:thời gian|thời hạn|hạn|ngày|giờ|lúc|hồi|bắt đầu|kết thúc|deadline|due|start|end|time|date|từ|đến|trước|cập nhật|đăng|tạo|khoảng|vào|đúng)(?!\p{L})[^:]{0,30}:?\s*)?$/iu;

  /**
   * Tách cụm ngày/giờ ở ĐẦU dòng khỏi phần nội dung phía sau.
   * "7h30, thứ Hai 28/12: Họp giao ban" → toks = [7h30, T2, 28/12], rest = "Họp giao ban"
   */
  function readLead(text) {
    const all = tokenize(text);
    const norm = text.replace(/[‐-―−]/g, '-');
    const toks = [];
    let pos = 0;
    let label = '';
    for (const t of all) {
      const gap = t.start >= pos ? norm.slice(pos, t.start) : '';
      if (toks.length ? !RX_GAP.test(gap) : !(RX_GAP.test(gap) || RX_FIRST_GAP.test(gap))) break;
      if (!toks.length) label = gap;
      toks.push(t);
      pos = Math.max(pos, t.end);
    }
    const rest = toks.length ? stripEdge(text.slice(pos)) : text;
    return { text, toks, label, rest, pure: toks.length > 0 && letters(rest) <= 3, prose: all.slice(toks.length) };
  }

  const has = (toks, type) => toks.some((t) => t.type === type);
  /** Dòng mở đầu bằng giờ (hoặc buổi) = bắt đầu một mục lịch. */
  const startsEvent = (lead) => (has(lead.toks, 'time') || has(lead.toks, 'session')) && !RX_IGNORE.test(lead.label);

  // ─── Quy token về ngày thật ────────────────────────────────────────────────
  function resolveDates(toks, ref, week) {
    const base = toks.find((t) => t.ymd)?.ymd || week?.start || ref || today();
    const dates = toks.filter((t) => t.type === 'date').map((t) => t.ymd || nearestYear(t.m, t.d, base)).filter(Boolean);
    if (dates.length) return uniq(dates);
    const wd = toks.find((t) => t.type === 'wd');
    if (wd && week) {
      for (let i = 0; i < 7; i++) {
        const d = addDays(week.start, i);
        if (new Date(toUtc(d)).getUTCDay() === wd.dow) return [d];
      }
    }
    return [];
  }

  function roleRank(label) {
    if (/^\W*(hạn|thời hạn|deadline)(?!\p{L})/iu.test(label)) return 0; // "Hạn cập nhật" vẫn là hạn
    if (RX_IGNORE.test(label)) return -1;
    if (RX_DUE.test(label)) return 0;
    if (RX_END.test(label)) return 2;
    return 1;
  }

  /** Mốc thời gian ứng viên. rank: 0 hạn · 1 thường/bắt đầu · 2 kết thúc · 3 nhắc trong câu văn */
  function makeCand(toks, rank, week, raw) {
    if (rank < 0 || !toks.length) return null;
    const dates = resolveDates(toks, null, week);
    const times = [];
    let session = null;
    for (const t of toks) {
      if (t.type === 'session') session = t.session;
      if (t.type === 'time') times.push({ h: t.fixed ? t.h : shiftHour(t.h, session), m: t.m, fixed: t.fixed || !!session });
    }
    if (!dates.length && !times.length && !session) return null;
    return { dates, times, session, rank, raw };
  }

  // "trước 17h ngày 05/01/2027", "chậm nhất 05/01" = hạn nằm trong câu
  const RX_PROSE_DUE = /(?<!\p{L})(trước|chậm nhất|hạn cuối|không quá|hạn)(?!\p{L})[^.;]{0,24}$/iu;
  // "số 123/TB-UBND ngày 30/12/2026" = ngày ban hành, không phải hạn
  const RX_PROSE_ISSUED = /(?:(?<!\p{L})số\s*:?\s*[\p{L}\d\/.\-]+|\d\/[\p{L}\d\/.\-]*\p{L})\s*,?\s*(?:ngày\s*)?$/iu;

  function splitProse(lead) {
    const toks = lead.prose.filter((t) => t.type === 'date' || t.type === 'time');
    const isIssued = (t) => t.type === 'date' && RX_PROSE_ISSUED.test(lead.text.slice(0, t.start));
    const issued = toks.filter(isIssued);
    const live = toks.filter((t) => !isIssued(t));
    const at = live.findIndex((t) => t.type === 'date' && RX_PROSE_DUE.test(lead.text.slice(0, t.start)));
    const due = at < 0 ? [] : [live[at - 1]?.type === 'time' ? live[at - 1] : live[at + 1]?.type === 'time' ? live[at + 1] : null, live[at]].filter(Boolean);
    // Nhiều ngày trong câu: giờ đi với ngày đứng gần nó nhất
    const time = live.find((t) => t.type === 'time');
    const dist = (t) => (time ? Math.abs(t.start - time.start) : t.start);
    return { issued, due, live: [...live].sort((a, b) => (a.type === b.type ? dist(a) - dist(b) : a.type === 'time' ? -1 : 1)) };
  }

  /** Ngày ban hành / ngày nhận / ngày đăng, nếu có. */
  function issuedOf(lead, colLabel, week) {
    const all = [...lead.toks, ...lead.prose];
    if (RX_IGNORE.test(colLabel || '') || RX_IGNORE.test(lead.label) || RX_IGNORE.test(lead.text)) return resolveDates(all, null, week)[0] || null;
    return resolveDates(splitProse(lead).issued, null, week)[0] || null;
  }

  function candsFromLead(lead, colLabel, week) {
    const out = [];
    const ranks = [roleRank(lead.label), roleRank(colLabel || '')];
    const rank = [-1, 0, 2].find((r) => ranks.includes(r)) ?? 1;
    out.push(makeCand(lead.toks, rank, week, lead.text));
    if (lead.prose.length && !RX_IGNORE.test(lead.text) && !RX_IGNORE.test(colLabel || '')) {
      const { due, live } = splitProse(lead);
      const d = makeCand(due, 3, week, lead.text);
      if (d) out.push({ ...d, due: true });
      out.push(makeCand(live, 3, week, lead.text));
    }
    return out.filter(Boolean);
  }

  /** Chọn ngày + giờ. Giờ và ngày có thể nằm ở hai ô khác nhau, nhưng không ghép hai mốc khác ngày. */
  function decide(cands, ctx) {
    const strong = cands.filter((c) => c.rank < 3).sort((a, b) => a.rank - b.rank);
    const prose = cands.filter((c) => c.rank === 3).sort((a, b) => Boolean(b.due) - Boolean(a.due));
    const dateOf = (c) => (c.rank === 0 ? c.dates[c.dates.length - 1] : c.dates[0]);

    const dc = strong.find((c) => c.dates.length);
    let date = dc ? dateOf(dc) : null;
    let dated = dc ? 'own' : null; // ngày lấy từ đâu: own · due · prose · group · outer
    const fits = (c) => c.times.length && (!c.dates.length || !date || c.dates.includes(date));
    let tc = dc && dc.times.length ? dc : strong.find(fits);
    if (!tc) {
      tc = prose.find(fits);
      if (tc && !date && tc.dates.length) { date = tc.dates[0]; dated = 'own'; }
    }
    const own = strong.length > 0 || Boolean(tc);
    if (!date) {
      const pd = prose.find((c) => c.dates.length);
      date = ctx.date || pd?.dates[0] || ctx.outerDate || null;
      dated = !date ? null : ctx.date ? 'group' : pd ? (pd.due ? 'due' : 'prose') : 'outer';
    }

    const session = strong.find((c) => c.session)?.session || ctx.session || null;
    let time = null;
    let note = '';
    if (tc) {
      const t = tc.rank === 0 ? tc.times[tc.times.length - 1] : tc.times[0];
      time = `${pad(t.fixed ? t.h : shiftHour(t.h, session))}:${pad(t.m)}`;
    } else if (date) {
      time = DEFAULT_TIME[session || 'none'];
      note = session
        ? `(Trang nguồn chỉ ghi buổi ${session}, tạm đặt ${time})`
        : `(Trang nguồn không ghi giờ, tạm đặt ${time})`;
    }
    // Giữ nguyên văn khi là khoảng thời gian hoặc khi thiếu ngày, vì server chỉ có một mốc due_at
    const rangeOf = [tc, dc].find((c) => c && c.rank < 3 && (c.times.length > 1 || c.dates.length > 1));
    let raw = rangeOf?.raw || (!date && tc ? tc.raw : '');
    if (rangeOf && rangeOf.rest) raw = raw.slice(0, raw.length - rangeOf.rest.length);
    // Hạn/bắt đầu đã vào due_at; giờ kết thúc ghi riêng nằm trong mô tả
    const endCand = dc !== tc || (tc || dc)?.rank !== 2 ? strong.find((c) => c.rank === 2 && c !== tc && c !== dc) : null;
    const end = endCand?.raw ? (RX_END.test(endCand.raw) ? endCand.raw : `Kết thúc: ${endCand.raw}`) : '';
    const timed = Boolean(tc && tc.rank < 3);
    const plainDate = dc && dc.rank === 1 && !tc && dc.dates.length === 1 ? dc.dates[0] : null;
    return { end, dated, timed, plainDate, dueAt: date && time ? `${date}T${time}:00+07:00` : '', note, raw, own, hasTime: Boolean(tc), hasDate: Boolean(dc) };
  }

  // ─── Đọc text từ DOM ───────────────────────────────────────────────────────
  const SKIP_TAGS = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|BUTTON|SELECT|INPUT|TEXTAREA|SVG|IFRAME)$/i;
  const isOwnUi = (el) => /(^|\s)tf-ext-/.test(el.getAttribute?.('class') || '');

  /** Các dòng hiển thị của element: [{ text, el }]. Bỏ qua phần ẩn và nút do extension chèn vào. */
  function readLines(root) {
    const lines = [];
    let buf = '';
    let src = null;
    const flush = () => {
      const text = clean(buf);
      if (text) lines.push({ text, el: src });
      buf = '';
      src = null;
    };
    const walk = (node) => {
      if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (!v.trim()) { buf += ' '; return; }
        if (!src) src = node.parentElement;
        if (/[\p{L}\d]$/u.test(buf) && /^[\p{L}\d]/u.test(v)) buf += ' ';
        buf += v;
        return;
      }
      if (node.nodeType !== 1 || SKIP_TAGS.test(node.tagName) || isOwnUi(node)) return;
      if (node.tagName === 'BR') { flush(); return; }
      const st = getComputedStyle(node);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      const block = !/^(inline|contents)/.test(st.display);
      if (block) flush();
      node.childNodes.forEach(walk);
      if (block) flush();
    };
    root.childNodes.forEach(walk);
    flush();
    return lines;
  }

  const DATE_ATTRS = [
    ['data-due-at', 0], ['data-due', 0], ['data-due-date', 0], ['data-deadline', 0],
    ['datetime', 1], ['data-start', 1], ['data-datetime', 1], ['data-date', 1],
  ];

  function parseAttr(v) {
    const m = /^\s*(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?\s*$/i.exec(v || '');
    if (!m || !makeYmd(...m[1].split('-'))) return null;
    if (!m[2]) return { dates: [m[1]], times: [] };
    if (!m[4]) return { dates: [m[1]], times: [{ h: +m[2], m: +m[3], fixed: true }] };
    const d = new Date(`${m[1]}T${m[2]}:${m[3]}:00${m[4].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`);
    if (Number.isNaN(d.getTime())) return null;
    const iso = hcmIso(d);
    return { dates: [iso.slice(0, 10)], times: [{ h: +iso.slice(11, 13), m: +iso.slice(14, 16), fixed: true }] };
  }

  function candsFromAttrs(root) {
    const out = [];
    const nodes = [root, ...root.querySelectorAll(DATE_ATTRS.map(([a]) => `[${a}]`).join(','))];
    for (const n of nodes) {
      for (const [attr, rank] of DATE_ATTRS) {
        const p = parseAttr(n.getAttribute(attr));
        if (!p) continue;
        const near = clean(`${n.getAttribute('class') || ''} ${n !== root ? n.parentElement?.textContent.slice(0, 80) : ''}`);
        if (rank && RX_IGNORE.test(near)) continue;
        out.push({ ...p, session: null, rank: rank && RX_DUE.test(clean(n.textContent).slice(0, 30)) ? 0 : rank, raw: '' });
      }
    }
    return out;
  }

  function normalizePriority(raw) {
    const t = clean(raw).toLowerCase();
    if (/(urgent|hỏa tốc|hoả tốc|khẩn)/.test(t)) return 'urgent';
    if (/(high|cao|gấp|quan trọng)/.test(t)) return 'high';
    if (/(low|thấp|nhẹ)/.test(t)) return 'low';
    return 'medium';
  }

  // ─── Ngữ cảnh ngày quanh phần tử ───────────────────────────────────────────
  /** Text kiểu tiêu đề ngày: đúng một ngày, không có giờ, ít chữ thừa. */
  function headingDate(text, week) {
    if (!text || text.length > 120 || RX_IGNORE.test(text)) return null;
    const toks = tokenize(text);
    if (has(toks, 'time')) return null;
    let dateToks = toks.filter((t) => t.type === 'date');
    if (dateToks.some((t) => !t.rel)) dateToks = dateToks.filter((t) => !t.rel); // nhãn "Hôm nay" cạnh ngày thật
    if (dateToks.length) {
      const dates = resolveDates(dateToks, null, week);
      return dates.length === 1 ? dates[0] : null;
    }
    const lead = readLead(text);
    return lead.pure ? resolveDates(lead.toks, null, week)[0] || null : null;
  }

  /** Text thô, kể cả nằm trong <button> (tiêu đề nhóm bấm để thu gọn), trừ nút của extension. */
  function textOf(el) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) out += ` ${n.nodeValue}`;
      else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SELECT|SVG)$/i.test(n.tagName) && !isOwnUi(n)) n.childNodes.forEach(walk);
    };
    walk(el);
    return clean(out);
  }

  /**
   * Phần tử có thuộc tab đang mở không. Nhiều trang giữ tab cũ trong DOM và chỉ làm mờ,
   * thu về 0 hoặc trượt ra ngoài. Nội dung phải cuộn mới thấy vẫn tính là đang hiện.
   */
  function isShown(el) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || box.right + window.scrollX <= 0) return false;
    if (getComputedStyle(el).visibility === 'hidden') return false;
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      const st = getComputedStyle(p);
      if (Number(st.opacity) === 0) return false;
      if (p === el || !/hidden|clip/.test(st.overflowX + st.overflowY)) continue;
      const b = p.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) return false;
      if (/hidden|clip/.test(st.overflowX) && (box.right <= b.left + 1 || box.left >= b.right - 1)) return false;
    }
    return true;
  }

  let dayHeadings = [];

  /**
   * Tiêu đề nhóm dạng "Thứ 2, ngày 28/12/2026" ở bất kỳ đâu trên trang, theo thứ tự xuất hiện.
   * Bắt buộc mở đầu bằng thứ/"ngày" (hoặc là thẻ h1-h6) để không nhầm với ngày nằm trong từng mục.
   */
  function collectDayHeadings(weeks) {
    const out = [];
    for (const el of document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,div,span,strong,b,button,summary,a,time,label')) {
      const len = el.textContent.length;
      if (len < 4 || len > 160 || !/\d|nhật|thứ/i.test(el.textContent)) continue;
      if (el.closest('header,nav,footer,aside,table,[class*="tf-ext-"]') || !el.getClientRects().length) continue;
      const text = textOf(el);
      const lead = readLead(text);
      const isDay = has(lead.toks, 'wd') || /^\s*ngày/i.test(lead.label);
      if (!(isDay || /^H\d$/.test(el.tagName)) || !lead.toks.length || letters(lead.rest) > 40) continue;
      const date = headingDate(text, weekFor(el, weeks));
      if (date && isShown(el)) out.push({ el, date });
    }
    return out;
  }

  function dateBefore(el, week) {
    const near = nearbyDate(el, week);
    if (near?.fixed) return near.date;
    let head = null;
    for (const h of dayHeadings) {
      const rel = h.el.compareDocumentPosition(el);
      if (rel & Node.DOCUMENT_POSITION_FOLLOWING && !(rel & Node.DOCUMENT_POSITION_CONTAINED_BY)) head = h;
    }
    if (!head) return near?.date || null;
    // Lấy tiêu đề nào đứng gần mục hơn
    if (near && !near.el.contains(head.el) && head.el.compareDocumentPosition(near.el) & Node.DOCUMENT_POSITION_FOLLOWING) return near.date;
    return head.date;
  }

  function nearbyDate(el, week) {
    const attr = parseAttr(el.parentElement?.closest('[data-date]')?.getAttribute('data-date'));
    if (attr) return { date: attr.dates[0], fixed: true };
    let cur = el;
    for (let depth = 0; depth < 7 && cur && cur !== document.body; depth++) {
      const atBody = cur.parentElement === document.body;
      let sib = cur.previousElementSibling;
      for (let n = 0; sib && n < 60; n++, sib = sib.previousElementSibling) {
        if (/^(HEADER|NAV|FOOTER|ASIDE|SCRIPT|STYLE)$/.test(sib.tagName) || isOwnUi(sib)) continue;
        if (sib.textContent.length > 400) continue;
        if (atBody && n > 0 && !/^(H\d|P)$/.test(sib.tagName)) continue;
        const text = textOf(sib);
        const d = headingDate(text, week);
        if (!d) continue;
        // Mục anh em cùng loại có ngày riêng không phải tiêu đề nhóm
        const sameKind = sib.tagName === cur.tagName && sib.className === cur.className;
        if (sameKind && !readLead(text).pure) continue;
        return { date: d, el: sib };
      }
      cur = cur.parentElement;
    }
    return null;
  }

  /** Các chỗ trên trang ghi khoảng tuần, ví dụ "Từ 28/12/2026 đến 03/01/2027". */
  function collectWeeks() {
    const weeks = [];
    const push = (node, toks) => {
      const d = resolveDates(toks.filter((t) => t.type === 'date'), null, null);
      if (d.length !== 2) return;
      const diff = (toUtc(d[1]) - toUtc(d[0])) / 864e5;
      if (diff >= 4 && diff <= 7) weeks.push({ node, start: d[0], end: d[1] });
    };
    for (const n of document.querySelectorAll('h1,h2,h3,h4,h5,h6,caption,th,td,p,div,span,strong,b,label,legend')) {
      if (n.childElementCount > 6 || n.closest('a,li,nav,footer')) continue;
      const raw = n.textContent;
      if (raw.length > 250 || !/\d\s*(?:[\/.\-]|tháng)\s*\d/i.test(raw)) continue;
      push(n, tokenize(clean(raw)));
    }
    for (const n of document.querySelectorAll('select')) {
      push(n, tokenize(clean(n.selectedOptions?.[0]?.textContent)));
    }
    const inputs = [...document.querySelectorAll('input:not([type=hidden]):not([type=password])')]
      .filter((i) => i.value.length < 40)
      .map((n) => ({ n, toks: tokenize(clean(n.value)).filter((t) => t.type === 'date') }))
      .filter((x) => x.toks.length);
    inputs.forEach((x, i) => push(x.n, i + 1 < inputs.length && x.toks.length === 1 ? [...x.toks, ...inputs[i + 1].toks] : x.toks));
    return weeks;
  }

  function weekFor(el, weeks) {
    const before = weeks.filter((w) => w.node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    if (before.length) {
      return before.reduce((a, b) => (a.node.compareDocumentPosition(b.node) & Node.DOCUMENT_POSITION_FOLLOWING ? b : a));
    }
    return null;
  }

  // ─── Dựng mục kết quả ──────────────────────────────────────────────────────
  let isDocument = () => false;

  /**
   * Văn bản (khẩn, thông báo kết luận...) hay nằm ở danh sách không có hạn. Chỉ nhận ngày khi chắc là hạn;
   * một ngày trơ trọi không nhãn, không ở tương lai, được hiểu là ngày văn bản.
   */
  function settleDocument(cands, ctx, looseDate, issued) {
    let r = decide(cands, ctx);
    if (r.plainDate && r.plainDate <= today()) {
      const day = r.plainDate;
      issued = issued || day;
      r = decide(cands.filter((c) => !(c.rank === 1 && !c.times.length && c.dates.length === 1 && c.dates[0] === day)), ctx);
    }
    const inGroup = r.dated === 'group' && (r.timed || (!looseDate && ctx.date));
    if (r.dated === 'own' || r.dated === 'due' || inGroup) return { r, issued };
    return { r: { ...r, dueAt: '', note: '' }, issued };
  }

  function makeEntry({ el, mount, title, extra = [], cands, ctx, priority, strongTitle, issued = null, looseDate = false, docRow = false, status = '', secret = false }) {
    title = stripEdge(clean(title)).replace(/^(nội dung|tiêu đề|tên công việc|công việc)\s*:\s*/i, '');
    if (letters(title) < 4 || RX_NOISE.test(title)) return null;
    let r;
    const isDoc = docRow || (letters(title) >= 15 && (priority === 'urgent' || isDocument(title)));
    if (isDoc) ({ r, issued } = settleDocument(cands, ctx, looseDate, issued));
    else r = decide(cands, ctx);
    const desc = [];
    if (title.length > MAX_TITLE) {
      desc.push(title);
      title = `${title.slice(0, MAX_TITLE - 1)}…`;
    }
    if (r.raw) desc.push(/^thời/i.test(r.raw) ? r.raw : `Thời gian: ${r.raw}`);
    if (r.end) desc.push(r.end);
    desc.push(...extra.filter((x) => x && !RX_NOISE.test(x)));
    if (r.note) desc.push(r.note);
    const idEl = el.closest('[data-task-id],[data-event-id]');
    return {
      el,
      mount: mount || el,
      title,
      description: uniq(desc).join(' · ').slice(0, MAX_DESC),
      dueAt: r.dueAt,
      priority: priority || 'medium',
      externalId: clean(idEl?.getAttribute('data-task-id') || idEl?.getAttribute('data-event-id')) || undefined,
      own: r.own,
      doc: isDoc,
      issued,
      status,
      secret,
      score: (r.hasTime ? 2 : 0) + (r.hasDate ? 1 : 0) + (strongTitle ? 2 : 0),
    };
  }

  /** Một ô/đoạn có thể chứa nhiều mục, mỗi mục mở đầu bằng giờ. */
  function splitEvents(lines) {
    const events = [];
    const pre = [];
    let cur = null;
    let session = null;
    let dayToks = [];
    for (const { text } of lines) {
      const lead = readLead(text);
      if (lead.pure && !has(lead.toks, 'time') && !RX_IGNORE.test(lead.label)) {
        const s = lead.toks.find((t) => t.type === 'session');
        const d = lead.toks.filter((t) => t.type === 'date' || t.type === 'wd');
        if (d.length) { dayToks = d; session = null; }
        if (s) session = s.session;
        cur = null;
        continue;
      }
      if (startsEvent(lead)) {
        if (cur && !cur.title && !cur.extra.length) { // "07:30" ⏎ "09:00" ⏎ "Họp": dòng hai là giờ kết thúc
          cur.lead = { ...cur.lead, toks: [...cur.lead.toks, ...lead.toks], text: `${cur.lead.text} - ${text}`, prose: lead.prose, rest: lead.rest };
          cur.title = lead.pure ? '' : lead.rest;
          continue;
        }
        cur = { lead, title: lead.pure ? '' : lead.rest, extra: [], session, dayToks };
        events.push(cur);
      } else if (cur && !cur.title) cur.title = text;
      else if (cur) cur.extra.push(text);
      else pre.push(text);
    }
    return { events: events.filter((e) => e.title), pre, session, dayToks };
  }

  function eventCands(ev, colLabel, week) {
    const cands = candsFromLead(ev.lead, colLabel, week);
    for (const c of cands) if (c.rank < 3) c.rest = ev.lead.rest;
    const day = resolveDates(ev.dayToks, null, week);
    if (day.length) cands.push({ dates: day, times: [], session: null, rank: 1, raw: '' });
    return cands;
  }

  // ─── Bảng ──────────────────────────────────────────────────────────────────
  /** Trải rowspan/colspan ra lưới, để hàng thứ 2 trở đi vẫn biết ô "Thứ Hai 28/12" gộp phía trên. */
  function buildGrid(rows) {
    const grid = rows.map(() => []);
    rows.forEach((tr, r) => {
      let c = 0;
      for (const cell of tr.cells) {
        while (grid[r][c]) c++;
        const rs = cell.rowSpan === 0 ? rows.length - r : cell.rowSpan;
        const cs = Math.min(cell.colSpan || 1, 60);
        for (let i = 0; i < rs && r + i < rows.length; i++) {
          for (let j = 0; j < cs; j++) grid[r + i][c + j] = cell;
        }
        c += cs;
      }
    });
    return grid;
  }

  /**
   * Nhiều phần mềm (jqGrid, Kendo, DataTables cuộn ngang) để dòng tên cột ở một <table> riêng,
   * ngay trước <table> chứa dữ liệu. Trả về bảng tên cột đó nếu khớp số cột.
   */
  function detachedHeader(table, ncols) {
    const all = [...document.querySelectorAll('table')];
    for (let i = all.indexOf(table) - 1, n = 0; i >= 0 && n < 3; i--, n++) {
      const t = all[i];
      if (t.contains(table) || t.querySelector('table') || !t.getClientRects().length) continue;
      const rows = [...t.rows].filter((tr) => textOf(tr));
      if (!rows.length || rows.length > 2) return null;
      const grid = buildGrid(rows);
      const texts = grid[grid.length - 1].map((c) => (c ? textOf(c) : ''));
      const kw = texts.filter((x) => x && x.length <= 40 && RX_HEADER_KW.test(x)).length;
      if (Math.max(...grid.map((g) => g.length)) !== ncols || kw < 2) return null;
      return grid[0].map((_, c) => clean(uniq(grid.map((g) => (g[c] ? textOf(g[c]) : ''))).join(' ')));
    }
    return null;
  }

  function scanTable(table, weeks) {
    if (table.querySelector('table, [data-date]') || isOwnUi(table)) return [];
    const rows = [...table.rows].filter((tr) => getComputedStyle(tr).display !== 'none');
    if (!rows.length || rows.length > 2000) return [];
    const grid = buildGrid(rows);
    const ncols = Math.max(...grid.map((g) => g.length));
    if (ncols < 2) return [];
    const borrowed = table.tHead && textOf(table.tHead) ? null : detachedHeader(table, ncols);
    if (rows.length < 2 && !borrowed) return [];

    const cache = new Map();
    const read = (cell) => {
      if (!cache.has(cell)) {
        const lines = readLines(cell);
        const text = lines.map((l) => l.text).join(' ');
        cache.set(cell, { cell, lines, text, lead: readLead(text) });
      }
      return cache.get(cell);
    };
    const rowCells = (r) => {
      const seen = new Set();
      const out = [];
      grid[r].forEach((cell, c) => {
        if (!cell || seen.has(cell)) return;
        seen.add(cell);
        out.push({ ...read(cell), c });
      });
      return out;
    };
    const isHeader = (r) => {
      if (rows[r].parentElement.tagName === 'THEAD') return true;
      const cells = rowCells(r).filter((x) => x.text);
      if (cells.length < 2) return false;
      if (cells.some((x) => has(x.lead.toks, 'time') || has(x.lead.prose, 'time'))) return false;
      if (cells.every((x) => x.cell.tagName === 'TH')) return true;
      const days = cells.filter((x) => x.lead.pure && (has(x.lead.toks, 'date') || has(x.lead.toks, 'wd'))).length;
      if (days >= 3 && days >= cells.length - 1) return true;
      if (cells.some((x) => has(x.lead.toks, 'date') || has(x.lead.toks, 'wd'))) return false;
      const kw = cells.filter((x) => x.text.length <= 40 && RX_HEADER_KW.test(x.text)).length;
      return kw >= 2 && kw >= cells.length * 0.6;
    };

    // Phần đầu bảng: dòng tiêu đề gộp + các dòng tên cột
    const labels = Array(ncols).fill('');
    const ctx = { date: null, session: null, outerDate: null };
    let start = 0;
    let lastDay = null;
    for (; start < rows.length; start++) {
      const cells = rowCells(start).filter((x) => x.text);
      if (!cells.length) continue;
      if (isHeader(start)) {
        grid[start].forEach((cell, c) => {
          const t = cell ? read(cell).text : '';
          if (t && !labels[c].includes(t)) labels[c] = clean(`${labels[c]} ${t}`);
        });
        continue;
      }
      if (cells.length === 1 && !startsEvent(cells[0].lead) && labels.every((l) => !l)) continue;
      break;
    }
    if (start >= rows.length) return [];
    if (borrowed && labels.every((l) => !l)) borrowed.forEach((t, c) => { labels[c] = t; });

    const week = weekFor(rows[start], weeks);
    ctx.outerDate = headingDate(clean(table.caption?.textContent), week);
    for (let r = start - 1; r >= 0 && !ctx.outerDate; r--) {
      const cells = rowCells(r).filter((x) => x.text);
      if (cells.length === 1) ctx.outerDate = headingDate(cells[0].text, week);
    }
    ctx.outerDate = ctx.outerDate || dateBefore(table, week);

    const describeCol = (label) => {
      const lead = readLead(label);
      const isDay = lead.pure && (has(lead.toks, 'date') || has(lead.toks, 'wd'));
      return {
        label,
        isDay,
        date: isDay ? resolveDates(lead.toks, null, week)[0] || null : null,
        session: lead.pure ? lead.toks.find((t) => t.type === 'session')?.session || null : null,
        skip: RX_SKIP_COL.test(label),
        priority: RX_PRIORITY_COL.test(label),
        secret: RX_SECRET_COL.test(label),
        status: RX_STATUS_COL.test(label),
        finished: /^\s*ngày (hoàn thành|kết thúc)( thực tế)?\s*$/i.test(label) && labels.some((l) => /^\s*(thời )?hạn/i.test(l)),
      };
    };
    const cols = labels.map(describeCol);
    let titleCol = -1;
    for (const rx of RX_TITLE_COL) {
      if (titleCol < 0) titleCol = labels.findIndex((l) => rx.test(l) && roleRank(l) !== -1 && !RX_NOT_TITLE_COL.test(l));
    }
    // Ô tiêu đề của một dòng để trống thì lấy cột tiêu đề khác cùng dòng
    const spareCols = labels.map((l, c) => c).filter((c) => c !== titleCol && roleRank(labels[c]) !== -1 && !RX_NOT_TITLE_COL.test(labels[c]) && RX_TITLE_COL.some((rx) => rx.test(labels[c])));
    const docRow = labels.some((l) => RX_DOC_COL.test(l));
    const hasTimeCol = cols.some((c, i) => i !== titleCol && RX_TIME_COL.test(c.label) && roleRank(c.label) >= 0);
    const isEventCell = (x) => x.lines.some((l) => { const d = readLead(l.text); return startsEvent(d) && !d.pure; });
    const byCell =
      cols.filter((c) => c.isDay).length >= 2 ||
      cols.filter((c) => c.session).length >= 2 ||
      (titleCol < 0 && rows.some((_, r) => r >= start && rowCells(r).filter(isEventCell).length >= 2));

    // Cột có ít nhất một ô ghi giờ là cột lịch: ô chỉ ghi "Đi công tác" ở cột đó cũng là một mục
    const eventCols = new Set();
    if (byCell) for (let r = start; r < rows.length; r++) rowCells(r).filter(isEventCell).forEach((x) => eventCols.add(x.c));

    const out = [];
    const add = (e) => { if (e) out.push(e); };

    for (let r = start; r < rows.length; r++) {
      const cells = rowCells(r).filter((x) => x.text && !cols[x.c].skip);
      if (!cells.length) continue;
      if (isHeader(r)) {
        // Bảng nhiều tuần xếp chồng: hàng tiêu đề mới mang ngày mới cho từng cột
        grid[r].forEach((cell, c) => {
          const next = cell && describeCol(read(cell).text);
          if (next?.isDay) cols[c] = next;
        });
        ctx.date = ctx.session = null;
        continue;
      }

      // Dòng phân nhóm: chỉ có ngày hoặc buổi
      if (cells.length === 1 && !isEventCell(cells[0])) {
        const d = headingDate(cells[0].text, week);
        const s = cells[0].lead.toks.find((t) => t.type === 'session');
        if (d) { ctx.date = d; ctx.session = null; lastDay = d; }
        if (s && cells[0].lead.pure) ctx.session = s.session;
        if (d || s || titleCol < 0 || cells[0].c !== titleCol) continue;
      }

      // Cột ngày/buổi ở đầu hàng: nhớ lại cho các hàng dưới để trống
      for (const x of cells) {
        if (!x.lead.pure || has(x.lead.toks, 'time') || roleRank(cols[x.c].label) !== 1) continue;
        if (titleCol >= 0 ? x.c >= titleCol : x.c > 2) continue;
        const isDay = has(x.lead.toks, 'date') || has(x.lead.toks, 'wd');
        if (isDay) {
          const d = resolveDates(x.lead.toks, null, week)[0] || null;
          if (d !== lastDay) ctx.session = null;
          ctx.date = lastDay = d;
        }
        const s = x.lead.toks.find((t) => t.type === 'session');
        if (s) ctx.session = s.session;
      }

      if (byCell) {
        const rowCands = cells.filter((x) => x.lead.pure).flatMap((x) => candsFromLead(x.lead, cols[x.c].label, week));
        for (const x of cells) {
          if (x.lead.pure) continue;
          const col = cols[x.c];
          const slot = col.isDay || col.session;
          if (!slot && !eventCols.has(x.c)) continue;
          const { events, pre, session } = splitEvents(x.lines);
          const own = { ...ctx, date: col.date || (col.isDay ? null : ctx.date), session: col.session || ctx.session };
          if (col.isDay && !col.date) own.outerDate = null;
          // Ngày của cột quyết định, hàng chỉ góp thêm giờ
          const shared = col.isDay ? rowCands.map((c) => ({ ...c, dates: [] })) : rowCands;
          const tag = slot ? [] : [col.label];
          if (events.length) {
            events.forEach((ev, i) => {
              const evc = eventCands(ev, '', week);
              const hasT = evc.some((c) => c.rank < 3 && c.times.length);
              add(makeEntry({
                el: x.cell, mount: x.cell, title: ev.title,
                extra: [...(i === 0 ? pre : []), ...ev.extra, ...tag],
                cands: [...evc, ...(hasT ? shared.map((c) => ({ ...c, times: [] })) : shared)],
                ctx: { ...own, session: ev.session || own.session },
              }));
            });
          } else if (pre.length) {
            const cands = [...shared, ...pre.flatMap((t) => candsFromLead(readLead(t), '', week))];
            add(makeEntry({ el: x.cell, mount: x.cell, title: pre[0], extra: [...pre.slice(1), ...tag], cands, ctx: { ...own, session: session || own.session } }));
          }
        }
        continue;
      }

      // Bảng thường: mỗi hàng một mục (hoặc nhiều mục nếu ô nội dung có nhiều dòng giờ)
      let titleCell = cells.find((x) => x.c === titleCol) || (titleCol >= 0 ? cells.find((x) => spareCols.includes(x.c) && !x.lead.pure && letters(x.text) >= 4) : undefined);
      if (titleCol < 0) {
        const texty = cells.filter((x) => !x.lead.pure && letters(x.text) >= 4 && !RX_PRIORITY_VALUE.test(x.text) && !RX_NOISE.test(x.text));
        titleCell = texty.find((x) => x.cell.querySelector(TITLE_SEL)) || texty.sort((a, b) => b.text.length - a.text.length)[0];
      }
      if (!titleCell) continue;

      const cands = candsFromAttrs(rows[r]);
      const extra = [];
      let priority = null;
      let status = '';
      let secret = false;
      let issued = titleCell.lines.map((l) => issuedOf(readLead(l.text), '', week)).find(Boolean) || null;
      for (const x of cells) {
        if (x === titleCell) continue;
        const { label } = cols[x.c];
        // Cột "Độ mật" có chữ gì khác "Thường" thì coi là mật
        if (cols[x.c].secret) { secret = secret || !/^(thường|bình thường|không|công khai|[\d\s\p{P}]*$)/iu.test(x.text); continue; }
        if (cols[x.c].finished) { if (x.lead.pure) status = 'Hoàn thành'; continue; }
        if (cols[x.c].status) status = status || x.text;
        issued = issued || issuedOf(x.lead, label, week);
        if (cols[x.c].priority) { priority = normalizePriority(x.text); continue; }
        if (RX_PRIORITY_VALUE.test(x.text)) { // cột "Độ mật: Thường" không được đè lên "Độ khẩn: Hỏa tốc"
          if (!label) priority = priority || normalizePriority(x.text);
          continue;
        }
        if (x.lead.pure) { cands.push(...candsFromLead(x.lead, label, week)); continue; }
        const isTimeCol = RX_TIME_COL.test(label);
        const kept = [];
        for (const { text } of x.lines) {
          const lead = readLead(text);
          cands.push(...candsFromLead(lead, label, week).filter((c) => isTimeCol || !label || c.rank < 3));
          if (!lead.pure && !RX_NOISE.test(lead.rest)) kept.push(lead.rest);
        }
        if (kept.length && roleRank(label) >= 0) extra.push(label ? `${label}: ${kept.join('; ')}` : kept.join('; '));
      }

      const { events, pre } = splitEvents(titleCell.lines);
      const lastTd = rows[r].cells[rows[r].cells.length - 1];
      // Cột cuối ("Thao tác") quá hẹp thì nút bị cắt chữ → đặt nút dưới tên việc
      const under = lastTd !== titleCell.cell && titleCell.cell.parentElement === rows[r] && lastTd.getBoundingClientRect().width < 170;
      const list = events.length
        ? events.map((ev, i) => ({ title: ev.title, extra: [...(i === 0 ? pre : []), ...ev.extra], cands: eventCands(ev, '', week), session: ev.session, timed: true }))
        : [{ title: pre[0] || titleCell.text, extra: pre.slice(1), cands: pre.flatMap((t) => candsFromLead(readLead(t), '', week)) }];
      for (const it of list) {
        // Dòng tự ghi giờ thì không lấy giờ chung của hàng
        const ownTime = it.timed && it.cands.some((c) => c.rank < 3 && c.times.length);
        const e = makeEntry({
          el: rows[r],
          mount: list.length > 1 || under ? titleCell.cell : lastTd,
          title: it.title,
          extra: [...it.extra, ...extra],
          cands: [...it.cands, ...(ownTime ? cands.map((c) => ({ ...c, times: [] })) : cands)],
          ctx: { ...ctx, session: it.session || ctx.session },
          priority,
          issued,
          docRow,
          status,
          secret,
        });
        if (!e) continue;
        e.under = under && list.length === 1;
        const inSchedule = ctx.date || (titleCol >= 0 && hasTimeCol) || (ctx.outerDate && titleCol >= 0 && RX_TASK_KW.test(labels[titleCol] + e.title));
        if (e.own || inSchedule || e.doc) add(e);
      }
    }
    return out;
  }

  // ─── Danh sách / thẻ / đoạn văn ────────────────────────────────────────────
  const ITEM_SEL =
    'li, article, [role="row"], [role="listitem"], [class*="item" i], [class*="row" i], [class*="task" i], [class*="event" i], [class*="schedule" i], [class*="mission" i], [class*="work" i], [class*="card" i], [class*="lich" i]';

  function analyzeItem(el, weeks) {
    const lines = readLines(el);
    if (!lines.length) return null;
    const week = weekFor(el, weeks);
    const cands = candsFromAttrs(el);
    const texts = [];
    let priority = null;
    let pendingLabel = '';
    let timedLines = 0;
    let issued = null;

    const prEl = el.querySelector('[data-task-priority],[data-priority],[class*="priority" i]');
    if (prEl) priority = normalizePriority(prEl.getAttribute('data-task-priority') || prEl.getAttribute('data-priority') || prEl.textContent);

    // Hai dòng liền nhau "08:00" ⏎ "11:30" (hoặc hai ngày) là bắt đầu - kết thúc
    const RX_TO = /^\s*(đến|tới)\s*$/iu;
    const kindOf = (lead, second) => (lead.pure && (!letters(lead.label) || (second && RX_TO.test(lead.label))) ? ['date', 'time'].filter((k) => has(lead.toks, k)).join() : '');
    const merged = [];
    for (const line of lines) {
      if (RX_TO.test(line.text)) continue; // QuangTriWork: "08:00" ⏎ "đến" ⏎ "11:30"
      const lead = readLead(line.text);
      const prev = merged[merged.length - 1];
      if (prev && kindOf(lead, true) && kindOf(lead, true) === kindOf(prev.lead) && !prev.joined) {
        const text = `${prev.text} - ${line.text.replace(/^\s*(đến|tới)\s*/iu, '')}`;
        merged[merged.length - 1] = { ...prev, text, joined: true, lead: { ...prev.lead, text, toks: [...prev.lead.toks, ...lead.toks] } };
      } else merged.push({ ...line, lead });
    }

    for (const { text, el: src, lead } of merged) {
      if (/:$/.test(text) && text.length < 40 && !tokenize(text).length) { pendingLabel = text; continue; }
      issued = issued || issuedOf(lead, pendingLabel, week);
      cands.push(...candsFromLead(lead, pendingLabel, week).map((c) => ({ ...c, rest: lead.pure ? '' : lead.rest })));
      if (startsEvent(lead) && !lead.pure) timedLines++;
      const holder = src?.closest(TITLE_SEL);
      const isTitle = Boolean(holder && el.contains(holder) && holder !== el);
      if (!lead.pure && !RX_IGNORE.test(lead.label + pendingLabel)) {
        const body = pendingLabel && !lead.toks.length ? `${pendingLabel} ${text}` : lead.rest;
        if (!RX_NOISE.test(body) && !(RX_PRIORITY_VALUE.test(body) && (priority = priority || normalizePriority(body)))) {
          texts.push({ text: body, isTitle, labelled: Boolean(pendingLabel), src });
        }
      }
      pendingLabel = '';
    }
    if (timedLines > 1) return null; // nhiều mục trong một khối → để bước đọc từng dòng xử lý

    const pick = texts.find((t) => t.isTitle && letters(t.text) >= 4) || texts.find((t) => !t.labelled && letters(t.text) >= 4);
    if (!pick) return null;
    // Thẻ dạng lưới: gắn nút vào ô chứa tiêu đề, gắn vào thẻ sẽ tạo thêm một ô làm lệch bố cục
    let mount = el;
    if (/grid|flex/.test(getComputedStyle(el).display) && pick.src && pick.src !== el) {
      mount = pick.src;
      while (mount.parentElement !== el && (/^inline/.test(getComputedStyle(mount).display) || mount.matches('a,button'))) mount = mount.parentElement;
    }
    return makeEntry({
      el,
      mount,
      title: pick.text,
      extra: texts.filter((t) => t !== pick && !/^\p{Lu}{1,3}$/u.test(t.text)).map((t) => t.text), // bỏ chữ viết tắt trong avatar
      cands,
      ctx: { date: dateBefore(el, week), session: null, outerDate: null },
      priority,
      strongTitle: pick.isTitle,
      issued,
      looseDate: true,
    });
  }

  // Nút lọc, menu có chữ "Hỏa tốc" không phải là văn bản
  const CONTROL_SEL = 'button,[role="tab"],[role="menu"],[role="menuitem"],[class*="chip" i],[class*="filter" i],[class*="menu" i],[class*="sidebar" i]';

  function scanItems(weeks, handled) {
    const usable = (el) =>
      !isOwnUi(el) && !el.closest('nav,footer,[class*="tf-ext-"]') && !handled.some((t) => t.contains(el)) &&
      el.getClientRects().length > 0;
    const found = new Map();

    // 1. Phần tử lặp lại (danh sách, thẻ)
    const groups = new Map();
    for (const el of document.querySelectorAll(ITEM_SEL)) {
      if (/^(TR|TD|TH|TABLE|TBODY|THEAD|BODY|BUTTON)$/.test(el.tagName)) continue;
      const len = el.textContent.trim().length;
      if (len < 5 || len > 1500 || el.children.length > 15 || !usable(el)) continue;
      const cls = (e) => (e?.getAttribute('class') || '').trim().split(/\s+/)[0];
      const p = el.parentElement;
      const key = `${p?.tagName}.${cls(p)}>${el.tagName}.${cls(el)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(el);
    }
    // Không phụ thuộc tên class: từ mỗi ô chỉ ghi giờ/ngày, leo lên khối nhỏ nhất có kèm nội dung
    const anchored = new Set();
    for (const a of document.querySelectorAll('div,span,p,b,strong,time,small,dt,dd')) {
      if (a.childElementCount || a.textContent.length > 40 || !/\d/.test(a.textContent) || !usable(a)) continue;
      const lead = readLead(clean(a.textContent));
      if (!lead.pure || has(lead.toks, 'wd') || /ngày/i.test(lead.label) || !(has(lead.toks, 'time') || has(lead.toks, 'date'))) continue;
      let el = a.parentElement;
      for (let i = 0; i < 6 && el && el !== document.body; i++, el = el.parentElement) {
        const text = textOf(el);
        if (text.length > 1500) break;
        const toks = tokenize(text);
        const rest = [...text].filter((_, k) => !toks.some((t) => k >= t.start && k < t.end)).join('');
        if (letters(rest) < 8) continue;
        const marks = readLines(el).filter((l) => readLead(l.text).pure).length;
        if (marks <= 3) anchored.add(el);
        break;
      }
    }
    const grouped = new Set([...groups.values()].flat());
    const extraItems = [...anchored].filter((el) => !grouped.has(el));
    if (extraItems.length) groups.set('anchored', [...extraItems, null]); // null: coi như nhóm lặp

    for (const els of groups.values()) {
      for (const el of els) {
        if (!el) continue;
        const e = analyzeItem(el, weeks);
        if (!e) continue;
        const weak = !e.own;
        const isDocRow = e.doc && !el.closest(CONTROL_SEL);
        if (weak && !isDocRow && !(/^(LI|ARTICLE)$/.test(el.tagName) && e.dueAt && RX_TASK_KW.test(e.title))) continue;
        if (els.length < 2 && !isDocRow && !anchored.has(el) && !(e.score >= 3 || (e.score >= 2 && RX_TASK_KW.test(e.title)))) continue;
        found.set(el, [{ ...e, weak }]);
      }
    }

    // 2. Đoạn văn / dòng bắt đầu bằng giờ: "- 7h30: Họp giao ban..."
    for (const el of document.querySelectorAll('p, li, div, dd, td, section, article')) {
      if (found.has(el) || el.textContent.length > 6000) continue;
      const direct = [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim()) ||
        (el.children.length > 0 && [...el.children].every((c) => /^(B|STRONG|I|EM|SPAN|A|BR|U|FONT|TIME)$/.test(c.tagName) || isOwnUi(c)));
      if (!direct || !/\d\s*(?:h|:|g)/i.test(el.textContent) || !usable(el)) continue;
      const { events, pre } = splitEvents(readLines(el));
      if (!events.length) continue;
      const week = weekFor(el, weeks);
      const inlineDay = pre.map((t) => headingDate(t, week)).find(Boolean);
      const date = inlineDay || dateBefore(el, week);
      const list = events
        .filter((ev) => has(ev.lead.toks, 'time') && !ev.lead.pure)
        .map((ev) => makeEntry({ el, title: ev.title, extra: ev.extra, cands: eventCands(ev, '', week), ctx: { date, session: ev.session, outerDate: null } }))
        .filter(Boolean);
      if (list.length) found.set(el, list);
    }

    // 3. Lồng nhau: giữ danh sách con, hoặc giữ thẻ cha nếu cha đủ thông tin hơn
    const depth = (el) => { let d = 0; for (let p = el; p; p = p.parentElement) d++; return d; };
    const order = [...found.keys()].sort((a, b) => depth(b) - depth(a)); // trong ra ngoài
    for (const outer of order) {
      const inner = [...found.keys()].filter((k) => k !== outer && outer.contains(k));
      if (!inner.length) continue;
      const o = found.get(outer)[0];
      const items = inner.flatMap((k) => found.get(k));
      const solid = items.filter((e) => !e.weak);
      // Hai mảnh khác loại trong một thẻ (mô tả, dòng hạn) không phải là danh sách con
      const kinds = inner.map((k) => `${k.tagName}.${k.className}`);
      const isList = items.length > inner.length || kinds.length > uniq(kinds).length;
      const best = Math.max(...solid.map((e) => e.score));
      const outerWins = solid.length ? !isList && o.score > best : o.score >= 2 || items.length < 2;
      if (outerWins) inner.forEach((k) => found.delete(k));
      else found.delete(outer);
    }
    return [...found.values()].flat();
  }

  // ─── Điểm vào ──────────────────────────────────────────────────────────────
  /** opts.isDocument(title): nhận diện văn bản cần giữ dù không có ngày giờ. */
  function scan(opts = {}) {
    isDocument = opts.isDocument || (() => false);
    const weeks = collectWeeks();
    dayHeadings = collectDayHeadings(weeks);
    const handled = [];
    const entries = [];
    for (const table of document.querySelectorAll('table')) {
      if (!table.getClientRects().length) continue;
      const list = scanTable(table, weeks);
      if (list.length) {
        handled.push(table);
        entries.push(...list);
      }
    }
    entries.push(...scanItems(weeks, handled));
    return entries.filter((e) => isShown(e.el)).map(({ own, score, weak, ...e }) => ({ ...e, lines: readLines(e.el).map((l) => l.text) }));
  }

  globalThis.TaskFlowScanner = { scan, today, isShown };
})();
