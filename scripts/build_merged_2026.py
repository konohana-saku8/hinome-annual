# -*- coding: utf-8 -*-
"""合并 2026 数据：手机 live-capture 优先，hinome-events 补齐，只保留 2026。

输入：
  phone-2026.json.gz   从手机 capture.db 只读导出
  data/                现有 hinome-events 打包数据（含 year-2026.json.gz / index.json.gz）
输出：
  data_new/            index.json.gz / year-2026.json.gz / manifest.json
"""
from __future__ import annotations

import bisect
import collections
import datetime
import gzip
import json
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHONE = os.path.join(BASE, "phone-2026.json.gz")
OLD = os.path.join(BASE, "data-old-20261219")
OUT = os.path.join(BASE, "data")
TZ = datetime.timezone(datetime.timedelta(hours=8))
YEAR = 2026


def load_gz(path):
    with gzip.open(path, "rt", encoding="utf8") as f:
        return json.load(f)


def dump_gz(path, obj):
    with gzip.open(path, "wt", encoding="utf8", compresslevel=6) as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


def fmt(ms):
    if not ms:
        return ""
    return datetime.datetime.fromtimestamp(ms / 1000, TZ).strftime("%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------- 事件规范化
# 统一格式: [uid, ts_ms, type, message, price_yuan, count, sIdx]
# type: 0 弹幕 / 1 礼物 / 2 上舰 / 3 SC / 4 进场

def phone_events(phone):
    out = []
    for uid, received, event_sec, text, uname, _key in phone["danmaku"]:
        out.append((uid, received, 0, text, 0.0, 1, (uid, event_sec, "dm", text), uname))
    for uid, received, start_sec, price, message, uname in phone["sc"]:
        out.append((uid, received, 3, message, float(price), 1,
                    (uid, start_sec, "sc", message), uname))
    for uid, received, event_sec, kind, gift, num, price, detail, uname in phone["events"]:
        if kind == "gift":
            # 采集器原始 price 单位是厘：人气票 100↔0.1 元、情书 5200↔5.2 元
            out.append((uid, received, 1, gift, round(price / 1000.0, 4), num,
                        (uid, event_sec, "gift", gift, num), uname))
        elif kind == "guard":
            # 同理：GUARD_BUY 原始 price 198000↔舰长 198 元
            level = detail.split(" ")[0] if detail else "舰长"
            out.append((uid, received, 2, level, round(price / 1000.0, 4), num,
                        (uid, event_sec, "guard", level, num), uname))
        elif kind == "enter":
            out.append((uid, received, 4, "", 0.0, 1, (uid, event_sec, "enter"), uname))
        # red_pocket / share / follow / live / sc_delete 没有对应报告类型，忽略
    return out


def hinome_events(pack):
    out = []
    for ev in pack["events"]:
        uid, ts, typ, message, price, count, sidx = ev
        if typ == 0:
            key = (uid, ts // 1000, "dm", message)
        elif typ == 3:
            key = (uid, ts // 1000, "sc", message)
        elif typ == 1:
            key = (uid, ts // 1000, "gift", message, count)
        elif typ == 2:
            key = (uid, ts // 1000, "guard", message, count)
        elif typ == 4:
            key = (uid, ts // 1000, "enter")
        else:
            continue
        out.append((uid, ts, typ, message, float(price), count, key, sidx, ""))
    return out


# ---------------------------------------------------------------- 场次合并
def merge_sessions(phone, hinome_pack):
    sessions = []
    old_to_new = {}
    for i, s in enumerate(hinome_pack["sessions"]):
        old_to_new[i] = len(sessions)
        sessions.append({
            "file": s.get("file", ""),
            "liveId": s.get("liveId", ""),
            "title": s.get("title", "") or "【B限】ひの雑！！",
            "start": int(s.get("start", 0)),
            "end": int(s.get("end", 0)),
        })

    default_title = sessions[-1]["title"] if sessions else "【B限】ひの雑！！"
    pairs, opened = [], None
    for ts, detail in phone["live"]:
        if detail == "开播":
            opened = ts
        elif detail == "下播" and opened:
            pairs.append((opened, ts))
            opened = None
    if opened:
        pairs.append((opened, max(s["end"] for s in sessions) if sessions else opened))

    added = 0
    for start, end in pairs:
        if end <= start:
            continue
        # 与历史场同一场（开播时间相差 5 分钟内）就不重复加
        if any(abs(start - s["start"]) < 5 * 60 * 1000 for s in sessions):
            continue
        sessions.append({
            "file": "phone-%s" % datetime.datetime.fromtimestamp(start / 1000, TZ).strftime("%Y%m%d-%H%M"),
            "liveId": "phone-%d" % start,
            "title": default_title,
            "start": start,
            "end": end,
        })
        added += 1

    order = sorted(range(len(sessions)), key=lambda i: sessions[i]["start"])
    remap = {old: new for new, old in enumerate(order)}
    sessions = [sessions[i] for i in order]
    old_to_new = {old: remap[new] for old, new in old_to_new.items()}
    return sessions, old_to_new, added


def sidx_for_time(sessions, starts, ts, fallback=0):
    i = bisect.bisect_right(starts, ts) - 1
    if i < 0:
        return 0
    if ts <= sessions[i]["end"] + 10 * 60 * 1000:
        return i
    return i


# ---------------------------------------------------------------- 主流程
def main():
    phone = load_gz(PHONE)
    hinome_pack = load_gz(os.path.join(OLD, "year-2026.json.gz"))
    old_index = load_gz(os.path.join(OLD, "index.json.gz"))

    sessions, old_to_new, phone_sessions = merge_sessions(phone, hinome_pack)
    starts = [s["start"] for s in sessions]

    pe = phone_events(phone)
    he = hinome_events(hinome_pack)
    print("手机事件 %d，hinome 事件 %d，场次 %d（手机新增 %d）" %
          (len(pe), len(he), len(sessions), phone_sessions))

    # 手机优先：手机事件全保留，hinome 中同键的重复项丢弃
    remaining = collections.Counter(e[6] for e in pe)
    events = []
    for uid, ts, typ, message, price, count, key, uname in pe:
        events.append([uid, ts, typ, message, price, count,
                       sidx_for_time(sessions, starts, ts)])
    kept_phone = len(events)
    dup = 0
    for uid, ts, typ, message, price, count, key, old_sidx, uname in he:
        if remaining[key] > 0:
            remaining[key] -= 1
            dup += 1
            continue
        sidx = old_to_new.get(old_sidx)
        if sidx is None:
            sidx = sidx_for_time(sessions, starts, ts)
        events.append([uid, ts, typ, message, price, count, sidx])
    events.sort(key=lambda e: (e[1], e[0], e[2]))
    print("合并后 %d 条（手机 %d，hinome 补齐 %d，去重 %d）" %
          (len(events), kept_phone, len(events) - kept_phone, dup))

    # 用户索引：名字来自手机采集 + 旧索引；年份/首末只算 2026
    names = collections.defaultdict(collections.Counter)
    users = {}
    for uid, rec in old_index.get("users", {}).items():
        uid_s = str(uid)
        for n, c in (rec.get("a") or {}).items():
            names[uid_s][n] += c
    for uid, ts, typ, message, price, count, key, uname in pe:
        uid_s = str(uid)
        if uname:
            names[uid_s][uname] += 1
        rec = users.get(uid_s)
        if rec is None:
            rec = {"n": uname or "", "a": {}, "y": {"2026": 0}, "f": ts, "l": ts}
            users[uid_s] = rec
        rec["y"]["2026"] += 1
        if ts < rec["f"]:
            rec["f"] = ts
        if ts > rec["l"]:
            rec["l"] = ts
    for ev in events[kept_phone:]:
        uid_s, ts = str(ev[0]), ev[1]
        rec = users.get(uid_s)
        if rec is None:
            rec = {"n": "", "a": {}, "y": {"2026": 0}, "f": ts, "l": ts}
            users[uid_s] = rec
        rec["y"]["2026"] += 1
        if ts < rec["f"]:
            rec["f"] = ts
        if ts > rec["l"]:
            rec["l"] = ts
    for uid, rec in users.items():
        ctr = names.get(uid)
        if ctr:
            rec["a"] = dict(sorted(ctr.items(), key=lambda kv: -kv[1])[:8])
            rec["n"] = ctr.most_common(1)[0][0]
        if not rec["n"]:
            rec["n"] = str(uid)

    os.makedirs(OUT, exist_ok=True)
    dump_gz(os.path.join(OUT, "year-2026.json.gz"), {"events": events, "sessions": sessions})
    dump_gz(os.path.join(OUT, "index.json.gz"), {"users": users})

    manifest = {
        "generatedAt": datetime.datetime.now(TZ).isoformat(timespec="seconds"),
        "source": "phone live-capture + hinome-events (2026 only)",
        "sessionCount": len(sessions),
        "totalEvents": len(events),
        "userCount": len(users),
        "years": ["2026"],
        "phoneEvents": kept_phone,
        "hinomeExtra": len(events) - kept_phone,
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    print("输出 %s（%.1f MB，%d 用户）" % (OUT, size / 1048576, len(users)))


if __name__ == "__main__":
    main()
