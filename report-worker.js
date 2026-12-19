/* Aggregates one year of archived events into the annual-report data object. */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { parentPort, workerData } = require('worker_threads');

const OFFSET = 8 * 60 * 60 * 1000;
const STOP_CHARS = new Set((
  '的了在是我你他她它这那有和不都很也就还吗吧啊哦呢嘛呀嗯哈啦呗个们来去说看会能要对给从到把被让使' +
  '一下什么怎么这个那个可以自己然后因为所以但是就是没有还会只是这样那样一个一些已经可能应该觉得' +
  '啊呀喽喔嘿哟嘛哒滴儿点下上里外前后今天明天昨天时候现在大家我们你们他们一下已经非常真的' +
  'のにはがをでともたかねよさしていなるないったからまでですますのでのにこれそれあれここそこ'
).split(''));
const BILI_EMOJI = new Set([
  '大笑', '加油', '战斗力', '吃瓜', '妙啊', '呆', '流泪', '哭', '笑哭', '滑稽', '调皮', '委屈',
  '惊讶', '生气', '难过', '害羞', '吐舌', '亲亲', '鼓掌', '赞', '汗', '抠鼻', '困', '睡觉', '思考',
  '嗝', '呲牙', '惊喜', '热', '冷', 'doge', '微笑', '皱眉', '幽灵'
]);
const URL_RE = /https?:\/\/|\[https?/;
const CJK_RE = /[\u4e00-\u9fff]{2,}/g;
const JP_RE = /[\u3040-\u30ff]{2,}/g;
const BRACKET_EMOJI_RE = /\[([^\[\]]{1,8})\]/g;
const UNICODE_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu;

function dateParts(ms) {
  const d = new Date(ms + OFFSET);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    date: d.toISOString().slice(0, 10),
  };
}
function fmt(ms) {
  return new Date(ms + OFFSET).toISOString().slice(0, 19).replace('T', ' ');
}
function shortTime(ms) {
  return fmt(ms).slice(5, 16);
}
function isInfo(text) {
  return !!text && !URL_RE.test(text) && !text.startsWith('【') && !text.startsWith('[');
}
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function extractWords(texts) {
  const counts = new Map();
  for (const text of texts) {
    if (URL_RE.test(text)) continue;
    for (const pattern of [CJK_RE, JP_RE]) {
      pattern.lastIndex = 0;
      let run;
      while ((run = pattern.exec(text)) !== null) {
        const s = run[0];
        for (let size = 2; size <= 4; size++) {
          for (let i = 0; i <= s.length - size; i++) {
            const g = s.slice(i, i + size);
            let bad = false;
            for (const ch of g) { if (STOP_CHARS.has(ch)) { bad = true; break; } }
            if (!bad) counts.set(g, (counts.get(g) || 0) + 1);
          }
        }
      }
    }
  }
  const ranked = [...counts.entries()].sort((a, b) => (b[1] * (b[0].length - 1)) - (a[1] * (a[0].length - 1)));
  const out = [];
  for (const [word, count] of ranked) {
    if (count < 2) break;
    if (out.some(kept => word.includes(kept) && (counts.get(kept) || 0) >= count * 0.75)) continue;
    out.push(word);
    if (out.length >= 14) break;
  }
  return out.map(w => ({ text: w, count: counts.get(w) }));
}

function extractEmojis(messages) {
  const counts = new Map();
  for (const text of messages) {
    BRACKET_EMOJI_RE.lastIndex = 0;
    let m;
    while ((m = BRACKET_EMOJI_RE.exec(text)) !== null) {
      if (BILI_EMOJI.has(m[1])) {
        const key = '[' + m[1] + ']';
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    UNICODE_EMOJI_RE.lastIndex = 0;
    while ((m = UNICODE_EMOJI_RE.exec(text)) !== null) {
      counts.set(m[0], (counts.get(m[0]) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([text, count]) => ({ text, count }));
}

function buildTitles(stats, hours, topMessages, firstYear) {
  const total = stats.messages + stats.gifts + stats.guards + stats.sc;
  if (total === 0) return [{ name: '尚未相遇', desc: '这一年你们还没有在存档里相遇，换个年份试试。' }];
  const night = hours[23] + hours.slice(0, 5).reduce((a, b) => a + b, 0);
  const nightRatio = night / Math.max(1, stats.eventTotal);
  const out = [];
  if (nightRatio >= 0.25) out.push(['深夜守夜人', `你的互动有 ${Math.round(nightRatio * 100)}% 落在 23:00–05:00，火羽的夜宵搭子。`, nightRatio]);
  if (stats.guards > 0) out.push(['舰队成员', `上舰 ${stats.guards} 次，把陪伴写进了舰籍。`, Math.min(1, 0.4 + stats.guards * 0.1)]);
  if (stats.messages >= 300) out.push(['弹幕能手', `一年 ${stats.messages} 条弹幕，弹幕区有你的固定席位。`, Math.min(1, stats.messages / 1000)]);
  if (stats.days >= 60) out.push(['全勤预备役', `一年里有 ${stats.days} 天在直播间出现过。`, Math.min(1, stats.days / 150)]);
  if (stats.totalSpend >= 1000) out.push(['重应援', `年度应援 ¥${Math.round(stats.totalSpend)}，真金白银的喜欢。`, Math.min(1, stats.totalSpend / 5000)]);
  if (topMessages.length && topMessages[0].count >= 5) out.push(['复读机', `「${topMessages[0].text}」被你说了 ${topMessages[0].count} 次。`, 0.5]);
  if (firstYear <= 2023) out.push(['元老观众', `从 ${firstYear} 年就开始在这里了。`, 0.8]);
  if (stats.sessions >= 50) out.push(['追播达人', `出勤 ${stats.sessions} 场直播，场场不落。`, Math.min(1, stats.sessions / 120)]);
  if (!out.length) out.push(['安静的陪伴者', `一年 ${total} 次互动，不多不少，刚刚好。`, 0.5]);
  out.sort((a, b) => b[2] - a[2]);
  return out.slice(0, 3).map(([name, desc]) => ({ name, desc }));
}

function aggregate() {
  const { dataDir, uid, year, user } = workerData;
  const packPath = path.join(dataDir, `year-${year}.json.gz`);
  const pack = JSON.parse(zlib.gunzipSync(fs.readFileSync(packPath)).toString('utf8'));
  const sessions = pack.sessions;
  const target = String(uid);
  const yearNum = Number(year);

  const counts = {};
  const spend = { gift: 0, guard: 0, sc: 0 };
  const guardLevels = new Map();
  let maxSingle = null;
  const hours = Array(24).fill(0);
  const months = Array(12).fill(0);
  const activeDates = new Set();
  const liveIds = new Set();
  const liveState = new Map();
  const msgByUid = new Map();
  const liveMsgCount = new Map();
  const userEvents = [];
  const allMessages = [];
  const infoMessages = [];
  const myMsgEvents = [];
  let firstEvent = null;
  let lastEvent = null;

  for (const row of pack.events) {
    const evUid = String(row[0]);
    const ts = row[1];
    if (evUid === '-1' || !evUid) continue;
    if (dateParts(ts).year !== yearNum) continue;
    const type = row[2];
    if (type === 0) {
      msgByUid.set(evUid, (msgByUid.get(evUid) || 0) + 1);
      const lid = sessions[row[6]] ? sessions[row[6]].liveId : '';
      if (lid) liveMsgCount.set(lid, (liveMsgCount.get(lid) || 0) + 1);
    }
    if (evUid !== target) continue;

    const message = row[3] || '';
    const price = row[4] || 0;
    const count = row[5] || 1;
    const sIdx = row[6];
    const liveId = sessions[sIdx] ? sessions[sIdx].liveId : '';
    counts[type] = (counts[type] || 0) + 1;
    if (type === 0) {
      allMessages.push(message);
      myMsgEvents.push({ ts, liveId, date: dateParts(ts).date, hour: dateParts(ts).hour });
      if (isInfo(message)) infoMessages.push(message);
    }

    if (type === 1 || type === 2 || type === 3) {
      const amount = price * count;
      const key = type === 1 ? 'gift' : type === 2 ? 'guard' : 'sc';
      spend[key] += amount;
      if (type === 2) {
        const level = message || '舰长';
        guardLevels.set(level, (guardLevels.get(level) || 0) + count);
      }
      if (!maxSingle || amount > maxSingle.amount) {
        maxSingle = { amount: Math.round(amount * 100) / 100, text: message || key, time: shortTime(ts), type: key };
      }
    }

    const p = dateParts(ts);
    hours[p.hour]++;
    months[p.month - 1]++;
    // 口径：发过弹幕才算参与该场，整场都算在内
    if (type === 0 && liveId) {
      liveIds.add(liveId);
      activeDates.add(p.date);
      if (!liveState.has(liveId)) {
        const s = sessions[sIdx] || {};
        liveState.set(liveId, { start: s.start || 0, end: s.end || 0 });
      }
    }
    const ev = { ts, message, liveId };
    if (!firstEvent) firstEvent = ev;
    lastEvent = ev;
    userEvents.push(ev);
  }

  let watchMinutes = 0;
  for (const st of liveState.values()) {
    if (st.end > st.start) watchMinutes += (st.end - st.start) / 60000;
  }

  // 连续追播：按「有直播的日期序列」数连续参与天数。
  // 休播日不该打断连续；只有开播了却没参与才算断签。
  const liveDays = new Set();
  for (const s of sessions) {
    if (!s.start) continue;
    const a = dateParts(s.start).date;
    const b = s.end > s.start ? dateParts(s.end).date : a;
    let cur = Date.parse(a + 'T00:00:00Z');
    const end = Date.parse(b + 'T00:00:00Z');
    while (cur <= end) {
      liveDays.add(new Date(cur).toISOString().slice(0, 10));
      cur += 86400000;
    }
  }
  let streak = 0, best = 0;
  for (const d of [...liveDays].sort()) {
    if (activeDates.has(d)) { streak++; best = Math.max(best, streak); }
    else streak = 0;
  }

  const msgCount = counts[0] || 0;
  const mine = msgByUid.get(target) || 0;
  let rankPercent = 0;
  if (msgByUid.size && mine) {
    let lower = 0;
    for (const v of msgByUid.values()) if (v < mine) lower++;
    rankPercent = lower / msgByUid.size * 100;
  }

  const msgCounter = new Map();
  for (const m of infoMessages) {
    if (m.length >= 2) msgCounter.set(m, (msgCounter.get(m) || 0) + 1);
  }
  const topMessages = [...msgCounter.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([text, count]) => ({ text, count }));
  // 按 Unicode 码点数算长度：emoji 在 UTF-16 里一个字会占 2~4 个单元，
  // 直接用 .length 会让纯 emoji 弹幕虚长，盖过真正最长的文字弹幕。
  const cpLen = s => Array.from(s).length;
  const longest = infoMessages.reduce((a, b) => (cpLen(b) > cpLen(a) ? b : a), '');

  const totalSpend = spend.gift + spend.guard + spend.sc;
  const firstYear = user && user.y ? Math.min(...Object.keys(user.y).map(Number)) : year;
  const titles = buildTitles({
    messages: msgCount, gifts: counts[1] || 0, guards: counts[2] || 0, sc: counts[3] || 0,
    eventTotal: userEvents.length, days: activeDates.size, sessions: liveIds.size, totalSpend
  }, hours, topMessages, firstYear);
  const keywordMap = {
    '深夜守夜人': '夜守', '舰队成员': '守护', '弹幕能手': '刷屏', '全勤预备役': '常伴',
    '重应援': '应援', '复读机': '复读', '元老观众': '元老', '追播达人': '追播',
    '安静的陪伴者': '陪伴', '陪伴者': '陪伴', '尚未相遇': '未遇'
  };

  const info = ev => ev ? {
    time: fmt(ev.ts), short: shortTime(ev.ts),
    title: (sessions.find(s => s.liveId === ev.liveId) || {}).title || '',
    message: ev.message || '（无文字）'
  } : null;

  // ---- 趣味数据：每个 uid 自动生成 ----
  const stickerRe = /\[https?:\/\/|\[[^\]]{2,24}\]/;
  const cjkRe = /[\u4e00-\u9fff]/;
  const jpRe = /[\u3040-\u30ff]/;
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u;
  const lang = { japanese: 0, chinese: 0, sticker: 0, emoji: 0, other: 0 };
  for (const m of allMessages) {
    if (stickerRe.test(m)) lang.sticker++;
    else if (jpRe.test(m)) lang.japanese++;
    else if (cjkRe.test(m)) lang.chinese++;
    else if (emojiRe.test(m)) lang.emoji++;
    else lang.other++;
  }
  const hourCounts = Array(24).fill(0);
  for (const e of myMsgEvents) hourCounts[e.hour]++;
  const peakMsgHour = hourCounts.indexOf(Math.max(...hourCounts));
  const night = myMsgEvents.filter(e => e.hour >= 23 || e.hour < 5).length;
  const gaps = [];
  for (let i = 1; i < myMsgEvents.length; i++) gaps.push(myMsgEvents[i].ts - myMsgEvents[i - 1].ts);
  gaps.sort((a, b) => a - b);
  const perDay = new Map(), perLive = new Map();
  for (const e of myMsgEvents) {
    perDay.set(e.date, (perDay.get(e.date) || 0) + 1);
    if (e.liveId) perLive.set(e.liveId, (perLive.get(e.liveId) || 0) + 1);
  }
  const topOf = m => [...m.entries()].sort((a, b) => b[1] - a[1])[0] || null;
  const perDayEntry = topOf(perDay), perLiveEntry = topOf(perLive);

  // 同场搭子：在你参与的场次里一起发过弹幕的人
  const buddyMap = new Map();
  if (liveIds.size) {
    for (const row of pack.events) {
      if (row[2] !== 0) continue;
      const lid = sessions[row[6]] ? sessions[row[6]].liveId : '';
      if (!lid || !liveIds.has(lid)) continue;
      const buid = String(row[0]);
      if (!buid || buid === target || buid === '-1' || buid === '0') continue;
      let rec = buddyMap.get(buid);
      if (!rec) { rec = { n: 0, lids: new Set() }; buddyMap.set(buid, rec); }
      rec.n++; rec.lids.add(lid);
    }
  }
  const buddies = [...buddyMap.entries()]
    .sort((a, b) => b[1].lids.size - a[1].lids.size || b[1].n - a[1].n)
    .slice(0, 5)
    .map(([buid, r]) => ({ uid: buid, name: '', lids: r.lids.size, messages: r.n }));

  const liveInfo = lid => {
    const s = sessions.find(x => x.liveId === lid);
    return s ? { date: s.start ? fmt(s.start).slice(0, 10) : '', title: s.title || '' } : { date: '', title: '' };
  };
  const topLiveEntry = topOf(liveMsgCount), topUserEntry = topOf(msgByUid);
  const myLiveMsg = new Map();
  for (const lid of liveIds) myLiveMsg.set(lid, liveMsgCount.get(lid) || 0);
  const myTopLiveEntry = topOf(myLiveMsg);
  const fun = {
    language: { ...lang, total: allMessages.length },
    rhythm: {
      nightRatio: myMsgEvents.length ? Math.round(night / myMsgEvents.length * 1000) / 10 : 0,
      peakHour: peakMsgHour, peakCount: hourCounts[peakMsgHour] || 0,
      medianGap: gaps.length ? Math.round(gaps[Math.floor(gaps.length / 2)] / 100) / 10 : 0,
      fastestGap: gaps.length ? Math.round(gaps[0] / 100) / 10 : 0,
      maxPerDay: perDayEntry ? { date: perDayEntry[0], count: perDayEntry[1] } : null,
      maxPerLive: perLiveEntry ? { ...liveInfo(perLiveEntry[0]), count: perLiveEntry[1] } : null,
    },
    buddies: {
      total: buddyMap.size,
      fullAttendance: [...buddyMap.values()].filter(r => r.lids.size === liveIds.size).length,
      list: buddies,
    },
    global: {
      topLive: topLiveEntry ? { ...liveInfo(topLiveEntry[0]), count: topLiveEntry[1] } : null,
      topUser: topUserEntry ? { uid: topUserEntry[0], name: '', count: topUserEntry[1] } : null,
      myTopLive: myTopLiveEntry ? { ...liveInfo(myTopLiveEntry[0]), count: myTopLiveEntry[1] } : null,
      userCount: msgByUid.size,
    },
  };

  const name = (user && user.n) || target;
  const shareText = `${year} 年，我在「火羽ひのめ」的直播间发了 ${msgCount} 条弹幕，出勤 ${liveIds.size} 场，陪伴了 ${activeDates.size} 天。我的年度关键词是「${keywordMap[titles[0].name] || '陪伴'}」。`;

  return {
    meta: {
      year, uid, name,
      names: user && user.a ? Object.keys(user.a).slice(0, 8) : [name],
      generatedAt: fmt(Date.now()),
      hasData: userEvents.length > 0,
    },
    hero: { keyword: keywordMap[titles[0].name] || '陪伴', keywords: titles.map(t => t.name) },
    stats: {
      messages: msgCount,
      gifts: counts[1] || 0,
      guards: counts[2] || 0,
      sc: counts[3] || 0,
      enters: counts[4] || 0,
      eventTotal: userEvents.length,
      sessions: liveIds.size,
      days: activeDates.size,
      streak: best,
      watchMinutes: Math.round(watchMinutes),
      totalSpend: Math.round(totalSpend * 100) / 100,
      rankPercent: Math.round(rankPercent * 10) / 10,
      rankTotal: msgByUid.size,
      rankText: msgByUid.size && mine ? `你的弹幕数超过了 ${Math.min(99.9, rankPercent).toFixed(1)}% 的观众` : '这一年还没有你的弹幕数据',
    },
    first: info(firstEvent),
    last: info(lastEvent),
    firstAllTime: user && user.f ? fmt(user.f) : '',
    hours, months,
    activeDates: [...activeDates].sort(),
    topMessages,
    words: extractWords(infoMessages),
    emojis: extractEmojis(allMessages),
    longest,
    spend: {
      gift: Math.round(spend.gift * 100) / 100,
      guard: Math.round(spend.guard * 100) / 100,
      sc: Math.round(spend.sc * 100) / 100,
      total: Math.round(totalSpend * 100) / 100,
      levels: [...guardLevels.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
      maxSingle,
    },
    titles,
    fun,
    shareText,
    notes: '数据来源：手机 live-capture 与 hinome-events 的 2026 年弹幕存档。发过弹幕的直播按整场计入出勤与在场时长，不代表实际观看情况；历史同传内容非官方翻译，仅按原文记录。',
  };
}

try {
  parentPort.postMessage({ ok: true, report: aggregate() });
} catch (err) {
  parentPort.postMessage({ ok: false, error: String(err && err.stack || err) });
}
