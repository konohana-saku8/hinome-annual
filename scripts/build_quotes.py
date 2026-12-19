"""从 live-archive 的摘录产物中抽取「大小姐原话」，打包进年度报告 app。

只保留 lines 里她自己的逐字稿原句（jp/zh），不带 SC、弹幕、refs、note 等观众内容。
过长的摘录不适合做报告卡片，按行数与中文长度过滤。
输出 data/quotes.json，随 build_dist.py 一起复制进便携版。
"""
import json
import os

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# 默认指向同级目录的 live-archive 产物；CI 不需要运行本脚本（data/quotes.json 已随仓库提交）
SRC = os.environ.get("QUOTES_SOURCE") or os.path.join(BASE, "..", "live-archive", "dist", "quotes.json")
OUT = os.path.join(BASE, "data", "quotes.json")

MAX_LINES = 14
MAX_ZH = 500


def main():
    if not os.path.isfile(SRC):
        raise SystemExit(
            "找不到摘录源：%s\n"
            "data/quotes.json 已随仓库提交，CI 无需运行本脚本；"
            "本地更新请设置 QUOTES_SOURCE 指向 live-archive/dist/quotes.json" % SRC)
    with open(SRC, encoding="utf8") as f:
        raw = json.load(f)
    out = []
    for q in raw:
        lines = [
            {"jp": l.get("jp") or "", "zh": l.get("zh") or ""}
            for l in q.get("lines", [])
            if (l.get("zh") or "").strip()
        ]
        if not lines:
            continue
        if len(lines) > MAX_LINES or sum(len(l["zh"]) for l in lines) > MAX_ZH:
            continue
        out.append({
            "date": q.get("date", ""),
            "t": q.get("t", ""),
            "tag": q.get("tag", ""),
            "lines": lines,
        })
    with open(OUT, "w", encoding="utf8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("摘录 %d / %d 条，输出 %s（%.1f KB）" % (
        len(out), len(raw), OUT, os.path.getsize(OUT) / 1024))


if __name__ == "__main__":
    main()
