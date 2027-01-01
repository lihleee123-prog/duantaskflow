/**
 * TaskFlow Collector - Khối lượng công việc
 *
 * Dùng chung cho background.js và popup.js. Chỉ gồm hàm thuần, không đụng DOM hay mạng.
 * Phần phân biệt "cuộc họp" với "việc phải làm" giống hệt taskKind.js của web và server.
 */
(() => {
  if (globalThis.TaskFlowWorkload) return;

  const { fold } = globalThis.TaskFlowFilter;
  const MINUTE = 60e3;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const VN_OFFSET = 7 * HOUR;

  // ─── Cuộc họp hay việc phải làm (giống taskKind.js) ────────────────────────
  const LEADER = /^(?:pcttt|pct|ct|phó chủ tịch|chủ tịch|phó bí thư|bí thư|pbt|bt)(?=[\s,.])/;
  const LEADER_ORDERS = /\s(?:giao(?!\s+(?:ban|lưu))|yêu cầu|đề nghị)\s/;
  const MEETING =
    /^(?:họp(?=\s|$)|hội (?:nghị|thảo|ý)|giao ban|lễ(?=\s)|(?:tham )?dự (?!thảo|án|toán|trù|kiến|phòng|báo)|tiếp (?:công dân|xúc|đoàn|khách)|làm việc với|trực (?!tuyến|tiếp)|đi công tác|khám(?=\s))/;
  const TIME_RANGE = /Thời gian:\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/i;

  const text = (v) => String(v ?? '').normalize('NFC').trim();
  const bareTitle = (task) => text(task.title).replace(/^(?:\[[^\]]*\]\s*)+/, '');
  const dueOf = (task) => new Date(task.due_at).getTime();
  const startOfVnDay = (ms) => Math.floor((ms + VN_OFFSET) / DAY) * DAY - VN_OFFSET;

  const isDone = (task) => task.status === 'done';
  const isDelegated = (task) => Boolean(text(task.assignee)) || /^\[đã giao\]/i.test(text(task.title));

  function isEvent(task) {
    if (task.kind === 'event') return true;
    if (task.kind === 'task' || isDelegated(task)) return false;
    const description = text(task.description);
    if (TIME_RANGE.test(description) || /^đến ·/i.test(description)) return true;
    const title = bareTitle(task).toLowerCase();
    if (LEADER.test(title)) return !LEADER_ORDERS.test(title);
    return MEETING.test(title);
  }

  function eventEnd(task) {
    const start = dueOf(task);
    const m = text(task.description).match(TIME_RANGE);
    const explicit = m ? startOfVnDay(start) + Number(m[3]) * HOUR + Number(m[4]) * MINUTE : 0;
    if (explicit > start) return explicit;
    const title = bareTitle(task).toLowerCase();
    const until = title.match(/đến hết ngày\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/);
    if (until) {
      const year = Number(until[3]) || new Date(start + VN_OFFSET).getUTCFullYear();
      const endOf = (y) => Date.UTC(y, Number(until[2]) - 1, Number(until[1]) + 1) - VN_OFFSET;
      const end = !until[3] && endOf(year) <= start ? endOf(year + 1) : endOf(year);
      if (end > start) return end;
    }
    if (/(?:^|\s)(?:trực (?!tuyến|tiếp)|đi công tác)/.test(title)) return startOfVnDay(start) + DAY;
    return start + 2 * HOUR;
  }

  /** Chia việc trên app thành các nhóm hiển thị trong popup. Mỗi việc chưa xong chỉ nằm ở một nhóm. */
  function summarize(tasks, now = Date.now()) {
    const today = startOfVnDay(now);
    const out = { overdue: [], today: [], week: [], delegated: [], todayTotal: 0, todayDone: 0 };
    for (const task of [...tasks].sort((a, b) => dueOf(a) - dueOf(b))) {
      const due = dueOf(task);
      const event = isEvent(task);
      if (isDelegated(task)) {
        if (!isDone(task)) out.delegated.push(task);
        continue;
      }
      if (!event && due >= today && due < today + DAY) {
        out.todayTotal++;
        if (isDone(task)) out.todayDone++;
      }
      if (isDone(task) || (event && eventEnd(task) <= now)) continue;
      if (!event && due < now) out.overdue.push(task);
      else if (due < today + DAY) out.today.push(task);
      else if (due < today + 8 * DAY) out.week.push(task);
    }
    return out;
  }

  // ─── Ghép mục trên trang nguồn với việc trên app ───────────────────────────

  /** Khóa so khớp: cùng tên, cùng phút. Giờ trên trang ghi +07:00 còn app trả về UTC nên phải đổi ra số. */
  const withWho = (name) => `@${fold(name)}`;
  const matchKey = (title, due) => `${fold(text(title).replace(/^\[đã giao\]\s*/i, ''))}|${Math.floor(new Date(due).getTime() / MINUTE)}`;

  /** Trả về hàm tìm việc trên app theo khóa trong sổ: ưu tiên mã việc, không có thì so tên + giờ. */
  function finder(tasks) {
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const byKey = new Map(tasks.map((t) => [matchKey(t.title, t.due_at), t]));
    for (const t of tasks) if (isDelegated(t)) byKey.set(matchKey(t.title, t.due_at) + withWho(assigneeOf(t)), t);
    return (key, entry) => {
      if (entry?.id) return byId.get(entry.id) || null;
      const cut = key.lastIndexOf('|');
      const due = key.slice(cut + 1);
      const [title, who] = key.slice(0, cut).split(' @'); // việc đã giao có thêm tên người được giao
      return due ? byKey.get(matchKey(title, due) + (who ? withWho(who) : '')) || null : null;
    };
  }

  /**
   * So sổ của extension với app:
   * - maybeDone: trang nguồn có dấu hiệu đã xong, app chưa đánh dấu → hỏi người dùng
   * - behind: app đã xong nhưng trang nguồn vẫn ghi chưa xong → nhắc cập nhật trang nguồn
   */
  function compare(ledger, tasks, now = Date.now()) {
    const find = finder(tasks);
    const out = { maybeDone: [], behind: [] };
    for (const [key, entry] of Object.entries(ledger)) {
      if (!entry.maybe && !entry.src) continue;
      const task = find(key, entry);
      if (!task) continue;
      if (entry.maybe && !entry.keep && !isDone(task)) out.maybeDone.push({ key, task, ...entry.maybe });
      if (entry.src && !entry.hide && isDone(task) && now - entry.src.t < 14 * DAY) out.behind.push({ key, task, ...entry.src });
    }
    return out;
  }

  // ─── Báo cáo tuần ──────────────────────────────────────────────────────────

  const two = (n) => String(n).padStart(2, '0');
  function dateText(ms, withTime) {
    const d = new Date(ms + VN_OFFSET);
    const day = `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`;
    return withTime ? `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} ${day}` : day;
  }

  /** Tuần tính từ thứ Hai đến Chủ nhật. Việc đã xong tính theo lúc cập nhật, còn lại tính theo hạn. */
  function weeklyReport(tasks, now = Date.now()) {
    const today = startOfVnDay(now);
    const monday = today - ((new Date(today + VN_OFFSET).getUTCDay() + 6) % 7) * DAY;
    const next = monday + 7 * DAY;
    const within = (ms, from) => ms >= from && ms < from + 7 * DAY;
    const sorted = [...tasks].sort((a, b) => dueOf(a) - dueOf(b));
    const work = sorted.filter((t) => !isEvent(t) && !isDelegated(t));
    const open = sorted.filter((t) => !isDone(t));
    const due = (t) => `hạn ${dateText(dueOf(t))}${dueOf(t) < now ? ', quá hạn' : ''}`;
    const assignee = (t) => assigneeOf(t) && `giao ${assigneeOf(t)}`;

    const groups = [
      ['Việc đã hoàn thành', work.filter((t) => isDone(t) && within(new Date(t.updated_at || t.due_at).getTime(), monday)), () => ''],
      ['Việc chưa hoàn thành', work.filter((t) => !isDone(t) && dueOf(t) < next), due],
      ['Việc đã giao, đang theo dõi', open.filter(isDelegated), (t) => [assignee(t), due(t)].filter(Boolean).join(', ')],
      ['Lịch họp, sự kiện trong tuần', sorted.filter((t) => isEvent(t) && within(dueOf(t), monday)), (t) => dateText(dueOf(t), true)],
      ['Kế hoạch tuần tới', open.filter((t) => !isDelegated(t) && within(dueOf(t), next)), (t) => dateText(dueOf(t), true)],
    ];
    const lines = [`BÁO CÁO CÔNG VIỆC TUẦN (${dateText(monday)} - ${dateText(next - DAY)}/${new Date(next - DAY + VN_OFFSET).getUTCFullYear()})`];
    groups.forEach(([name, list, note], i) => {
      lines.push('', `${i + 1}. ${name}: ${list.length}`);
      for (const t of list) lines.push(`- ${bareTitle(t)}${note(t) ? ` (${note(t)})` : ''}`);
    });
    return lines.join('\n');
  }

  /** Người được giao: ô riêng trên app, không có thì lấy từ mô tả quét được. */
  function assigneeOf(task) {
    if (text(task.assignee)) return text(task.assignee);
    const m = / · (?:người (?:thực hiện|xử lý|nhận(?: việc)?|được giao|phụ trách)|(?:cán bộ|chuyên viên) (?:thực hiện|xử lý|phụ trách|được giao)|(?:đơn vị|phòng|cá nhân)[^·:]{0,30} (?:thực hiện|xử lý)|xử lý chính|giao cho)\s*:\s*([^·]+)/iu.exec(` · ${text(task.description)}`);
    return m ? m[1].trim() : '';
  }

  /** Tên việc gọn cho thông báo: bỏ "[Đã giao]", "(Số 12/UBND ngày ...)" và "V/v" ở đầu. */
  function shortTitle(task, max = 70) {
    const full = bareTitle(task);
    const bare = full.replace(/^\(số [^)]*\)\s*/iu, '').replace(/^(v\/v|về việc)\s*:?\s*/iu, '');
    const s = bare.length >= 10 ? bare.charAt(0).toUpperCase() + bare.slice(1) : full;
    return s.length > max ? `${s.slice(0, max - 1).trim()}…` : s;
  }

  /** Thông báo "đã giao việc gì cho ai" cho các việc vừa ghi nhận: { title, message }. */
  function givenNotice(tasks, now = Date.now()) {
    const due = (t) => `hạn ${dateText(dueOf(t))}${dueOf(t) < now ? ', đã quá hạn' : ''}`;
    const people = [...new Set(tasks.map(assigneeOf).filter(Boolean))];
    if (people.length === 1 && tasks.every(assigneeOf)) {
      return {
        title: `Bạn đã giao ${tasks.length === 1 ? 'việc' : `${tasks.length} việc`} cho ${people[0]}`,
        message: [...tasks.slice(0, 3).map((t) => `${shortTitle(t, 80)} · ${due(t)}`), tasks.length > 3 ? `…và ${tasks.length - 3} việc khác` : ''].filter(Boolean).join('\n'),
      };
    }
    return {
      title: `Bạn đã giao ${tasks.length} việc${people.length ? ` cho ${people.length} người` : ''}`,
      message: [...tasks.slice(0, 3).map((t) => `${assigneeOf(t) || 'Chưa rõ người nhận'}: ${shortTitle(t, 45)} · ${due(t)}`), tasks.length > 3 ? `…và ${tasks.length - 3} việc khác` : ''].filter(Boolean).join('\n'),
    };
  }

  /** Câu nhắc để dán vào Zalo / tin nhắn cho người được giao. */
  function followUpText(task, now = Date.now()) {
    const late = dueOf(task) < now;
    return `Chào ${assigneeOf(task) || 'anh/chị'}, việc "${bareTitle(task)}" ${late ? 'đã quá hạn từ' : 'có hạn'} ${dateText(dueOf(task), true)}. Nhờ anh/chị cho biết tiến độ và dự kiến khi nào xong. Cảm ơn.`;
  }

  globalThis.TaskFlowWorkload = { isDone, isEvent, isDelegated, bareTitle, assigneeOf, dateText, summarize, finder, compare, weeklyReport, followUpText, shortTitle, givenNotice };
})();
