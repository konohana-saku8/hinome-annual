#!/usr/bin/env python3
"""Pack hinome-events sessions into compact gzip files for the Electron app.

Output in ./data:
  index.json.gz       uid -> names / years / first / last
  year-<YYYY>.json.gz sessions + compact event rows
  manifest.json       pack metadata
"""

import collections
import datetime
import glob
import gzip
import json
import os
import sys

TZ = datetime.timezone(datetime.timedelta(hours=8))
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SRC = os.path.normpath(os.path.join(HERE, "..", "hinome-events", "sessions"))
OUT = os.path.join(HERE, "data")


def dump_gz(obj, path):
    payload = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with gzip.open(path, "wb", compresslevel=6) as f:
        f.write(payload)
    return len(payload), os.path.getsize(path)


def pack(src):
    paths = sorted(glob.glob(os.path.join(src, "*.json")))
    if not paths:
        raise SystemExit("no sessions in " + src)

    users = {}
    by_year = collections.defaultdict(lambda: {"events": []})
    sessions = []
    session_index = {}
    total_events = 0

    for i, path in enumerate(paths, 1):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        live = data.get("live", {})
        file_name = os.path.basename(path)[:-5]
        live_id = live.get("liveId", "")
        if live_id in session_index:
            session_idx = session_index[live_id]
            rec = sessions[session_idx]
            rec["start"] = min(rec["start"], live.get("startDate", 0) or rec["start"] or 0)
            rec["end"] = max(rec["end"], live.get("stopDate", 0) or rec["end"] or 0)
        else:
            session_idx = len(sessions)
            session_index[live_id] = session_idx
            sessions.append({
                "file": file_name,
                "liveId": live_id,
                "title": live.get("title", ""),
                "start": live.get("startDate", 0),
                "end": live.get("stopDate", 0),
            })

        for ev in data.get("danmakus", []):
            total_events += 1
            uid = str(ev.get("uId", ""))
            ts = ev.get("sendDate", 0)
            if uid in ("", "-1", "0") or not ts:
                continue
            name = ev.get("uName", "") or ""
            year = datetime.datetime.fromtimestamp(ts / 1000, TZ).strftime("%Y")

            rec = users.get(uid)
            if rec is None:
                rec = {"n": "", "a": {}, "y": {}, "f": ts, "l": ts}
                users[uid] = rec
            if name:
                rec["a"][name] = rec["a"].get(name, 0) + 1
            rec["y"][year] = rec["y"].get(year, 0) + 1
            rec["f"] = min(rec["f"], ts)
            rec["l"] = max(rec["l"], ts)

            by_year[year]["events"].append([
                ev.get("uId"),
                ts,
                ev.get("type", 0),
                ev.get("message", "") or "",
                float(ev.get("price", 0) or 0),
                int(ev.get("count", 1) or 1),
                session_idx,
            ])

        if i % 50 == 0:
            print("packed %d/%d files" % (i, len(paths)), file=sys.stderr)

    for rec in users.values():
        rec["n"] = max(rec["a"], key=rec["a"].get) if rec["a"] else ""
        rec["a"] = dict(sorted(rec["a"].items(), key=lambda kv: -kv[1])[:8])

    raw_total = gz_total = 0
    size, zsize = dump_gz({"generatedAt": datetime.datetime.now(TZ).isoformat(),
                           "source": src, "users": users}, os.path.join(OUT, "index.json.gz"))
    print("index.json.gz  %.1f MB (raw %.1f MB)" % (zsize / 1048576, size / 1048576))
    raw_total += size
    gz_total += zsize

    for year in sorted(by_year):
        pack = by_year[year]
        used = sorted({row[6] for row in pack["events"]})
        remap = {old: new for new, old in enumerate(used)}
        for row in pack["events"]:
            row[6] = remap[row[6]]
        pack["sessions"] = [sessions[old] for old in used]
        size, zsize = dump_gz(pack, os.path.join(OUT, "year-%s.json.gz" % year))
        print("year-%s.json.gz  %.1f MB (raw %.1f MB), %d events" % (
            year, zsize / 1048576, size / 1048576, len(pack["events"])))
        raw_total += size
        gz_total += zsize

    manifest = {
        "generatedAt": datetime.datetime.now(TZ).isoformat(),
        "source": src,
        "sessionCount": len(paths),
        "totalEvents": total_events,
        "userCount": len(users),
        "years": sorted(by_year),
        "rawMB": round(raw_total / 1048576, 1),
        "packedMB": round(gz_total / 1048576, 1),
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
    print("TOTAL raw %.1f MB -> packed %.1f MB, users %d" % (
        raw_total / 1048576, gz_total / 1048576, len(users)))


if __name__ == "__main__":
    pack(DEFAULT_SRC)
