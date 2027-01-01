/**
 * TaskFlow Collector - Bộ lọc tự động
 *
 * Dùng chung cho content.js, background.js và popup.js. Chỉ gồm hàm thuần, không đụng DOM hay mạng.
 * judge(item, cfg) quyết định một mục có được tự gửi về TaskFlow không, và vì sao.
 */
(() => {
  if (globalThis.TaskFlowFilter) return;

  const DEFAULTS = {
    auto: true,
    myName: '',
    mine: [
      'Sở Văn hóa, Thể thao và Du lịch', 'Sở VHTTDL', 'VHTTDL', 'VHTT&DL',
      'văn hóa', 'thể thao', 'du lịch', 'lễ hội', 'di tích',
    ],
    urgent: ['hỏa tốc', 'thượng khẩn', 'khẩn', 'công điện'],
    directive: ['thông báo kết luận', 'kết luận của', 'ý kiến chỉ đạo'],
    leaders: [
      'Bí thư Tỉnh ủy', 'Phó Bí thư Tỉnh ủy', 'Thường trực Tỉnh ủy',
      'Chủ tịch UBND', 'Phó Chủ tịch UBND',
    ],
    exclude: [],
    leadersOnlyMine: true, // true: mục chỉ khớp tên lãnh đạo phải liên quan tới tôi mới lấy
    maxPages: 3, // đọc tối đa mấy trang của một danh sách, 1 = chỉ trang đang mở
    everyMinutes: 0, // 0 = không tự mở trang kiểm tra
    autoDone: true, // trang nguồn ghi "đã hoàn thành" thì đánh dấu xong trên app
  };

  /**
   * Đưa về dạng so sánh được: bỏ hoa/thường và dấu câu, dời dấu thanh về cuối tiếng.
   * Nhờ vậy "uỷ" = "ủy", "hoả" = "hỏa", nhưng "khẩn" vẫn khác "khăn".
   */
  function fold(s) {
    return (String(s || '').normalize('NFD').toLowerCase().match(/[\p{L}\p{M}\d]+/gu) || [])
      .map((w) => w.replace(/[\u0300\u0301\u0303\u0309\u0323]/g, '') + (w.match(/[\u0300\u0301\u0303\u0309\u0323]/g) || []).join(''))
      .join(' ');
  }
  const wrap = (s) => ` ${fold(s)} `;

  // Cách viết tắt thường gặp trong văn bản hành chính
  const ALIASES = [
    ['ủy ban nhân dân', 'ubnd'],
    ['PCTTT HĐND', 'phó chủ tịch hđnd'],
    ['PCTTT', 'phó chủ tịch ubnd'],
    ['phó chủ tịch thường trực UBND', 'phó chủ tịch ubnd'],
    ['PCT HĐND', 'phó chủ tịch hđnd'],
    ['PCT UBND', 'phó chủ tịch ubnd'],
    ['PCT', 'phó chủ tịch ubnd'],
    ['CT UBND', 'chủ tịch ubnd'],
    ['phó bí thư TT tỉnh ủy', 'phó bí thư tỉnh ủy'],
    ['phó bí thư thường trực tỉnh ủy', 'phó bí thư tỉnh ủy'],
    ['TTTU', 'thường trực tỉnh ủy'],
    ['TT Tỉnh ủy', 'thường trực tỉnh ủy'],
    ['BT Tỉnh ủy', 'bí thư tỉnh ủy'],
    ['PBT Tỉnh ủy', 'phó bí thư tỉnh ủy'],
    ['TBKL', 'thông báo kết luận'],
    ['TB-KL', 'thông báo kết luận'],
    ['KL/TU', 'kết luận của tỉnh ủy'],
  ].map(([a, b]) => [wrap(a), wrap(b)]);

  // "Thông báo số 12/TB-UBND ngày 30/12/2026 về kết luận của..." cũng là thông báo kết luận
  const RX_NOTICE = new RegExp(` ${fold('thông báo')} (?:\\S+ ){0,16}?${fold('kết luận')} `, 'u');
  const NOT_URGENT = [wrap('khẩn trương')];

  function haystack(title, description) {
    let h = wrap(`${title} ${description || ''}`);
    for (const [a, b] of ALIASES) h = h.split(a).join(b);
    for (const x of NOT_URGENT) h = h.split(x).join(' ');
    if (RX_NOTICE.test(h)) h += wrap('thông báo kết luận').slice(1);
    // Trang lịch lãnh đạo UBND chỉ ghi chức vụ trống: "Phó Chủ tịch"
    for (const seg of String(description || '').split(' · ')) {
      if (/^(phó )?chủ tịch( thường trực)?$/i.test(seg.normalize('NFC').trim())) h += wrap(`${seg.replace(/ thường trực/i, '')} UBND`).slice(1);
    }
    return h;
  }

  const hits = (h, list) => (list || []).filter((k) => fold(k) && h.includes(wrap(k)));
  /** Bỏ từ khóa nằm gọn trong từ khóa khác đã khớp, để lý do ngắn gọn. */
  const tidy = (list) => {
    const u = [...new Set(list)];
    return u.filter((a) => !u.some((b) => b !== a && wrap(b).includes(wrap(a)) && fold(b) !== fold(a)));
  };

  /** Dấu hiệu văn bản mật: tuyệt đối không tự gửi ra khỏi trang nguồn. */
  const RX_SECRET = /(tuyệt mật|tối mật|bí mật nhà nước|(văn bản|tài liệu|công văn|hồ sơ) mật(?!\p{L}))|(?<!\p{L})(độ|mức độ|dấu)\s*mật\s*:?\s*(mật|a|b|c)(?!\p{L})/iu;
  function isConfidential(lines) {
    return lines.some((l) => {
      const s = String(l).normalize('NFC').trim();
      return /^(mật|tối mật|tuyệt mật)$/i.test(s) || RX_SECRET.test(s);
    });
  }

  /** Tiêu đề giống văn bản khẩn hoặc văn bản chỉ đạo: bộ quét giữ lại dù không có ngày giờ. */
  function isDocument(title, cfg = DEFAULTS) {
    const h = haystack(title, '');
    return hits(h, cfg.urgent).length > 0 || hits(h, cfg.directive).length > 0;
  }

  // ─── Việc giao đi / việc đến tay mình ──────────────────────────────────────
  const RX_TO_ME = /(được giao|giao cho tôi|đã giao cho tôi)(?!\p{L})|(việc|nhiệm vụ|văn bản|hồ sơ)( đến)? của tôi(?!\p{L})|(?<!\p{L})(chờ|cần|chưa|đang) (tôi )?(xử lý|phân công|giao|duyệt|phê duyệt|cho ý kiến|bút phê|chỉ đạo|phối hợp)(?!\p{L})/iu;
  const RX_BY_ME = /(tôi|đã|mình) (đã )?(giao|phân công)( đi)?(?!\p{L}|\s*nhận)|(?<!\p{L})giao đi(?!\p{L})/iu;

  /** Tên mục đang mở ("Việc đã giao", "Văn bản chờ xử lý") → 'delegated' | 'todo' | ''. */
  function roleOfSection(text) {
    const s = String(text || '').normalize('NFC').replace(/\s+/g, ' ').trim();
    if (!s || s.length > 70) return '';
    if (RX_TO_ME.test(s)) return 'todo';
    return RX_BY_ME.test(s) ? 'delegated' : '';
  }

  const RX_ASSIGNER = /^(người giao( việc| nhiệm vụ)?|lãnh đạo giao( việc| nhiệm vụ)?|giao bởi|người phân công)\s*:\s*(.+)$/iu;
  const RX_ASSIGNEE = /^(người (thực hiện|xử lý|nhận( việc)?|được giao|phụ trách)|(cán bộ|chuyên viên) (thực hiện|xử lý|phụ trách|được giao)|(đơn vị|phòng|cá nhân)[^:]{0,30} (thực hiện|xử lý)|xử lý chính|phối hợp( xử lý)?|giao cho)\s*:\s*(.+)$/iu;

  /** Ai giao, ai làm. Cột ghi rõ người giao thì tin cột đó hơn tên mục. */
  function roleOf(segments, section, myName) {
    const people = (rx) => segments.map((x) => rx.exec(x)?.slice(-1)[0]).filter(Boolean);
    const isMe = (list) => Boolean(fold(myName)) && list.some((x) => wrap(x).includes(wrap(myName)));
    const from = people(RX_ASSIGNER);
    const to = people(RX_ASSIGNEE);
    if (isMe(to)) return 'todo';
    if (isMe(from)) return 'delegated';
    const role = roleOfSection(section);
    return role === 'delegated' && from.length && fold(myName) ? '' : role; // danh sách chung, người khác giao
  }

  /**
   * Việc mình giao người khác: { delegated, assignee }. Người phối hợp chỉ lấy khi không có người làm chính.
   * app giới hạn tên người được giao 120 ký tự.
   */
  function delegationOf(description, section, cfg) {
    const segments = String(description || '').normalize('NFC').split(' · ').map((x) => x.trim());
    if (roleOf(segments, section, cfg.myName) !== 'delegated') return { delegated: false, assignee: '' };
    const to = segments.filter((x) => RX_ASSIGNEE.test(x));
    const main = to.find((x) => !/^phối hợp/iu.test(x)) || to[0];
    const name = (main ? RX_ASSIGNEE.exec(main).slice(-1)[0] : '').replace(/[\s,;.…]*(xem thêm)?[\s,;.…]*$/iu, '');
    return { delegated: true, assignee: name.length > 120 ? `${name.slice(0, 117).trim()}...` : name };
  }

  const RX_STATUS = /^(?:(?:trạng thái|tình trạng|tiến độ|kết quả)[^:]{0,20}:\s*)?(.+)$/iu;
  const RX_DONE = /^(đã )?(hoàn thành|kết thúc|xong|đóng|hủy|huỷ|thu hồi)(\s*[-–—(,:]?\s*((trước|đúng|quá|trễ|sau|chậm) hạn|muộn|chậm)\)?)?(\s*\(?100\s*%\)?)?$|^100\s*%$|^(completed|done|closed)$/iu;
  const RX_HANDLED = /^đã xử lý( xong)?$/iu; // ở mục đã giao, chữ này chỉ có nghĩa là mình đã chuyển đi
  const RX_OPEN = /(đang|chưa|chờ|quá hạn|trễ hạn)(?!\p{L})/iu;

  const RX_UNDONE = /chưa (hoàn thành|xong|thực hiện|xử lý)(?!\p{L})|(quá|trễ) hạn(?!\p{L})/iu;
  const RX_SIDE_ROLE = /^vai trò( xử lý)?\s*:\s*(ph|phối hợp|xđb|(xem|nhận)? ?để biết)(?!\p{L})/iu;

  const RX_CANCELLED = /hủy|huỷ|thu hồi/iu;
  const RX_STATUS_LABEL = /^(trạng thái|tình trạng|tiến độ|kết quả)[^:]{0,20}:/iu;
  const statusText = (x) => RX_STATUS.exec(x.trim())?.[1].trim() || '';

  /**
   * Trang nguồn đang ghi việc này tới đâu. Chỉ tin cột / dòng trạng thái, không đoán từ nội dung.
   * { finished, sure } = chữ ghi đã xong, và có chắc không; { open } = chữ ghi chưa xong.
   */
  function progressOf(item, cfg) {
    if (item.calendar) return { finished: '', sure: false, open: '' };
    const segments = String(item.payload.description || '').normalize('NFC').split(' · ').map((x) => x.trim());
    const role = roleOf(segments, item.section, cfg.myName);
    const states = [String(item.status || '').normalize('NFC'), ...segments.filter((x) => RX_STATUS_LABEL.test(x))].filter((x) => x.trim()).map(statusText);
    const done = states.find((x) => RX_DONE.test(x));
    const handled = role !== 'delegated' && states.find((x) => RX_HANDLED.test(x));
    const open = states.find((x) => x.length < 40 && !RX_DONE.test(x) && (RX_OPEN.test(x) || /^\d{1,2}\s*%$/.test(x))) || '';
    if (done || handled) {
      // "Đã hủy", "Đã xử lý" ở danh sách chung, hoặc hai cột nói ngược nhau → để người dùng quyết
      return { finished: done || handled, sure: !open && (done ? !RX_CANCELLED.test(done) : role === 'todo'), open: '' };
    }
    return { finished: '', sure: false, open: open || (role === 'todo' ? item.section || '' : '') };
  }

  /** Tên danh sách để so giữa hai lần đọc: bỏ số đếm "(12)" vì nó đổi liên tục. */
  const listName = (section) => fold(String(section || '').replace(/\d+/g, ' '));

  // ─── Ngày giờ (UTC+7) ──────────────────────────────────────────────────────
  const hcm = (ms) => new Date(ms + 7 * 3600e3).toISOString();
  const dayDiff = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);

  /** Văn bản khẩn mới về nhưng không ghi hạn: nhắc ngay trong ngày, sau 16h thì sáng hôm sau. */
  function remindAt(now) {
    const late = Number(hcm(now).slice(11, 13)) >= 16;
    return late ? `${hcm(now + 864e5).slice(0, 10)}T08:00:00+07:00` : `${hcm(now).slice(0, 10)}T17:00:00+07:00`;
  }

  // Một việc giao cho hai người là hai việc cần theo dõi riêng, nên khóa có cả tên người được giao
  const keyOf = (p) => `${fold(p.title)}${p.assignee ? ` @${fold(p.assignee)}` : ''}|${p.due_at || ''}`;

  /** Mã gửi lên app cho việc đã giao: app vốn chỉ phân biệt theo tên việc + hạn. */
  function delegatedId(p) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (const ch of keyOf(p)) {
      a = Math.imul(a ^ ch.codePointAt(0), 2654435761);
      b = Math.imul(b ^ ch.codePointAt(0), 1597334677);
    }
    return `tf-giao-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${String(p.due_at || '').slice(0, 10)}`;
  }
  const RANK = { low: 0, medium: 1, high: 2, urgent: 3 };

  /**
   * item: { payload, issued, calendar, section, status, doc }
   * Trả về null (không lấy) hoặc { action: 'send' | 'review', payload, reasons, key, urgent }
   */
  function judge(item, cfg, now = Date.now()) {
    const { payload, issued, calendar, section, status, doc } = item;
    const segments = String(payload.description || '').normalize('NFC').split(' · ').map((x) => x.trim());
    const role = calendar ? '' : roleOf(segments, section, cfg.myName);
    const states = [status, ...segments].filter(Boolean).map(statusText);
    if (states.some((x) => RX_DONE.test(x) || (role !== 'delegated' && RX_HANDLED.test(x)))) return null;
    const h = haystack(payload.title, payload.description);
    if (hits(h, cfg.exclude).length) return null;

    const urgentHits = hits(h, cfg.urgent);
    if (!urgentHits.length && payload.priority === 'urgent') urgentHits.push('khẩn');
    const directive = hits(h, cfg.directive);
    const leaders = hits(h, cfg.leaders);
    const name = !role && cfg.myName && h.includes(wrap(cfg.myName)) ? [cfg.myName] : [];
    const mine = [...name, ...hits(h, cfg.mine)];
    if (/của tôi|cá nhân/i.test(calendar || '')) mine.unshift('Lịch của tôi');
    if (role) mine.unshift(role === 'delegated' ? 'việc đã giao' : 'chờ bạn xử lý');

    const urgent = urgentHits.length > 0;
    const leaderCounts = leaders.length > 0 && (!cfg.leadersOnlyMine || mine.length > 0);
    if (!urgent && !directive.length && !mine.length && !leaderCounts) return null;
    // Văn bản chỉ phối hợp / để biết, không ghi hạn, không dính từ khóa nào: hàng nghìn cái như vậy, bỏ
    if (role === 'todo' && !payload.due_at && mine.length === 1 && !urgent && !directive.length && !leaders.length && segments.some((x) => RX_SIDE_ROLE.test(x))) return null;

    const today = hcm(now).slice(0, 10);
    let due = payload.due_at;
    let note = '';
    let action = 'send';
    if (due) {
      // Việc đã qua thì thôi, trừ việc mà trang ghi rõ là chưa xong. Việc của mình quá hạn hơn 30 ngày thì hỏi lại, việc đã giao thì giữ hạn cũ để đôn đốc
      const days = dayDiff(today, due.slice(0, 10));
      const told = [status, ...segments.filter((x) => RX_STATUS_LABEL.test(x))].filter(Boolean).map(statusText).filter((x) => x.length < 40);
      const late = (role === 'delegated' && days <= 30 && states.some((x) => x.length < 40 && RX_OPEN.test(x))) || (role && days <= 90 && told.some((x) => RX_UNDONE.test(x)));
      if (days > 0 && !late) return null;
      if (days > 30 && role !== 'delegated') action = 'review';
    } else {
      const age = issued ? dayDiff(today, issued) : null;
      const fresh = age !== null && (role || (doc && mine.length)); // văn bản mới liên quan nhưng không ghi hạn
      if (!urgent && !directive.length && !fresh) return null;
      if (age !== null && age > 7) return null; // văn bản cũ trong danh sách
      if (urgent && age !== null && age <= 3) {
        due = remindAt(now);
        note = '(Văn bản khẩn không ghi hạn, tạm nhắc theo giờ này. Mở văn bản để xem hạn thật)';
      } else action = 'review';
    }

    let priority = payload.priority || 'medium';
    const want = urgent ? 'urgent' : directive.length || name.length ? 'high' : 'low';
    if (RANK[want] > RANK[priority]) priority = want;

    const reasons = tidy([...urgentHits, ...directive, ...mine, ...leaders]).slice(0, 5);
    const tail = [note, `Tự lọc: ${reasons.join(', ')}`].filter(Boolean).join(' · ');
    const description = [String(payload.description || '').slice(0, 990 - tail.length), tail].filter(Boolean).join(' · ');
    // Nhìn tên là biết việc mình làm hay việc mình giao người khác
    const title = role === 'delegated' ? `[Đã giao] ${payload.title}`.slice(0, 300) : payload.title;
    return { action, urgent, reasons, key: keyOf(payload), payload: { ...payload, title, due_at: due, priority, description } };
  }

  /** Bỏ mã phiên đăng nhập khỏi địa chỉ trước khi lưu hoặc gửi đi. */
  function safeUrl(raw) {
    try {
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol)) return '';
      u.username = u.password = '';
      u.pathname = u.pathname.replace(/;jsessionid=[^/]*/i, '');
      const secret = /token|session|^s?sid$|ticket|auth|passw|secret|^code$|signature/i;
      for (const k of [...u.searchParams.keys()]) if (secret.test(k)) u.searchParams.delete(k);
      if (/(token|session|ticket|code)=/i.test(u.hash)) u.hash = '';
      return u.href;
    } catch { return ''; }
  }

  /** "https://ten-mien" của một địa chỉ, bỏ cổng vì mẫu khớp của Chrome không cần. */
  function originOf(raw) {
    try {
      const u = new URL(raw);
      return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.hostname}` : '';
    } catch { return ''; }
  }

  const mergeConfig = (saved) => ({ ...DEFAULTS, ...(saved || {}) });

  globalThis.TaskFlowFilter = { DEFAULTS, fold, judge, isConfidential, isDocument, roleOfSection, delegationOf, delegatedId, progressOf, listName, safeUrl, originOf, mergeConfig, keyOf };
})();
