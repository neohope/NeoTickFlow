(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QuickAddParser = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  function formatLocalDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function addDays(baseDate, days) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    d.setDate(d.getDate() + days);
    return d;
  }

  function nextWeekday(baseDate, targetDay, nextWeekForced = false) {
    // targetDay: 0=Sun, 1=Mon ... 6=Sat
    const current = baseDate.getDay();
    let diff = targetDay - current;
    if (nextWeekForced) {
      // Move to next week's Monday-Sunday block
      const mondayOffset = current === 0 ? -6 : 1 - current;
      const nextMonday = addDays(baseDate, mondayOffset + 7);
      const offsetFromMonday = targetDay === 0 ? 6 : targetDay - 1;
      return addDays(nextMonday, offsetFromMonday);
    }
    if (diff < 0) diff += 7;
    return addDays(baseDate, diff);
  }

  const CN_WEEKDAY = {
    '一': 1,
    '二': 2,
    '三': 3,
    '四': 4,
    '五': 5,
    '六': 6,
    '日': 0,
    '天': 0
  };

  function parseQuickAdd(input, options = {}) {
    const now = options.now instanceof Date ? options.now : new Date();
    const lists = Array.isArray(options.lists) ? options.lists : [];

    let text = String(input || '').trim();
    const result = {
      title: '',
      due_date: null,
      due_time: null,
      priority: null,
      repeat_rule: null,
      tag_names: [],
      list_id: null,
      matchedListName: null
    };

    if (!text) return result;

    // 1. Tags: #tag
    text = text.replace(/(?:^|\s)#([^\s#~!]+)/g, (_, tagName) => {
      if (tagName && !result.tag_names.includes(tagName)) {
        result.tag_names.push(tagName);
      }
      return ' ';
    });

    // 2. List: ~listName
    text = text.replace(/(?:^|\s)~([^\s#~!]+)/g, (full, listToken) => {
      const matched = lists.find(
        (l) => l.name.toLowerCase() === listToken.toLowerCase() || l.name.includes(listToken)
      );
      if (matched) {
        result.list_id = matched.id;
        result.matchedListName = matched.name;
        return ' ';
      }
      return full;
    });

    // 3. Priority: !高 !中 !低 !3 !2 !1 !0 !!! !! !high !med !low
    text = text.replace(/(?:^|\s)!(高|high|3)\b|(?:^|\s)!(中|med|medium|2)\b|(?:^|\s)!(低|low|1)\b|(?:^|\s)(!!!|!!|!)(?=\s|$)/gi, (match, p3, p2, p1, bangs) => {
      if (p3 || bangs === '!!!') result.priority = 3;
      else if (p2 || bangs === '!!') result.priority = 2;
      else if (p1 || bangs === '!') result.priority = 1;
      return ' ';
    });
    // Handle Chinese priority without word boundary after CJK char
    text = text.replace(/(?:^|\s)!(高|中|低)(?=\s|$)/g, (_, level) => {
      if (level === '高') result.priority = 3;
      else if (level === '中') result.priority = 2;
      else if (level === '低') result.priority = 1;
      return ' ';
    });

    // 4. Repeat rules
    const repeatMap = [
      { re: /(?:^|\s)(每天|每日)(?=\s|$)/, rule: 'daily' },
      { re: /(?:^|\s)(工作日|每个工作日)(?=\s|$)/, rule: 'weekdays' },
      { re: /(?:^|\s)(每周)(?=\s|$)/, rule: 'weekly' },
      { re: /(?:^|\s)(每月)(?=\s|$)/, rule: 'monthly' }
    ];
    for (const item of repeatMap) {
      if (item.re.test(text)) {
        text = text.replace(item.re, ' ');
        result.repeat_rule = item.rule;
        break;
      }
    }

    // 5. Explicit Date + Time patterns
    // YYYY-MM-DD
    text = text.replace(/(?:^|\s)(\d{4})-(\d{1,2})-(\d{1,2})(?=\s|$)/, (_, y, m, d) => {
      const dt = new Date(Number(y), Number(m) - 1, Number(d));
      if (!Number.isNaN(dt.getTime())) {
        result.due_date = formatLocalDate(dt);
      }
      return ' ';
    });

    // M月D日 / M月D号
    if (!result.due_date) {
      text = text.replace(/(?:^|\s)(\d{1,2})月(\d{1,2})[日号]?(?=\s|$)/, (_, m, d) => {
        let year = now.getFullYear();
        let dt = new Date(year, Number(m) - 1, Number(d));
        if (dt < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
          dt = new Date(year + 1, Number(m) - 1, Number(d));
        }
        result.due_date = formatLocalDate(dt);
        return ' ';
      });
    }

    // Relative dates (may sit right before time like "明天下午3点" or standalone)
    const relPatterns = [
      { re: /(?:^|\s)(大后天)/, offset: 3 },
      { re: /(?:^|\s)(后天)/, offset: 2 },
      { re: /(?:^|\s)(明天|明日|tomorrow)/i, offset: 1 },
      { re: /(?:^|\s)(今天|今日|today)/i, offset: 0 }
    ];
    if (!result.due_date) {
      for (const rp of relPatterns) {
        if (rp.re.test(text)) {
          text = text.replace(rp.re, ' ');
          result.due_date = formatLocalDate(addDays(now, rp.offset));
          break;
        }
      }
    }

    // 下周X / 本周X / 周X
    if (!result.due_date) {
      text = text.replace(/(?:^|\s)(下周|下星期)([一二三四五六日天])/, (_, __, w) => {
        result.due_date = formatLocalDate(nextWeekday(now, CN_WEEKDAY[w], true));
        return ' ';
      });
    }
    if (!result.due_date) {
      text = text.replace(/(?:^|\s)(?:本周|这周|周|星期)([一二三四五六日天])(?=\s|$|[上中下晚早])/, (_, w) => {
        result.due_date = formatLocalDate(nextWeekday(now, CN_WEEKDAY[w], false));
        return ' ';
      });
    }

    // 6. Time patterns: 上午9点半 / 下午3点15 / 晚上8点 / 15:30
    text = text.replace(/(?:^|\s)(早上|上午|中午|下午|晚上|晚)?\s*(\d{1,2})点(?:(\d{1,2})分?|半)?/, (full, period, hStr, mStr) => {
      let hour = Number(hStr);
      let minute = 0;
      if (full.includes('半')) minute = 30;
      else if (mStr) minute = Number(mStr);

      if ((period === '下午' || period === '晚上' || period === '晚') && hour < 12) {
        hour += 12;
      } else if (period === '中午' && hour < 11) {
        hour += 12;
      } else if ((period === '早上' || period === '上午') && hour === 12) {
        hour = 0;
      }

      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        result.due_time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        if (!result.due_date) {
          result.due_date = formatLocalDate(now);
        }
        return ' ';
      }
      return full;
    });

    if (!result.due_time) {
      text = text.replace(/(?:^|\s)(\d{1,2}):(\d{2})(?=\s|$)/, (full, hStr, mStr) => {
        const hour = Number(hStr);
        const minute = Number(mStr);
        if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
          result.due_time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
          if (!result.due_date) {
            result.due_date = formatLocalDate(now);
          }
          return ' ';
        }
        return full;
      });
    }

    result.title = text.replace(/\s+/g, ' ').trim();
    return result;
  }

  return {
    parseQuickAdd
  };
}));
