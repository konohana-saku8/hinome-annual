"""生成 🔥 火焰图标：icon.png / icon.ico（纯标准库，无外部依赖）。"""
import math
import os
import struct
import zlib

BASE = os.path.dirname(os.path.abspath(__file__))
SIZE = 256


def flame_alpha(u, t):
    """u: 横向 [-1,1]（0 为中心）；t: 纵向 0=底部 1=顶部。返回覆盖度。"""
    best = 0.0
    # 三簇火舌：(中心, 宽度, 高度上限, 起点)
    tongues = [
        (0.00, 0.92, 1.00, 0.00),
        (-0.42, 0.50, 0.74, 0.10),
        (0.40, 0.52, 0.68, 0.14),
    ]
    for cx, width, top, base in tongues:
        if t < base or t > top:
            continue
        local = (t - base) / (top - base)
        edge = width * (1.0 - local) ** 0.72 * (1.0 + 0.09 * math.sin(local * 13.0 + cx))
        d = abs(u - cx)
        if d >= edge:
            continue
        cov = min(1.0, (edge - d) / 0.06)
        best = max(best, cov)
    # 底部略微收拢，形成圆弧底
    if t < 0.06:
        best *= max(0.0, min(1.0, t / 0.06))
    return best


def make_pixels():
    buf = bytearray(SIZE * SIZE * 4)
    for y in range(SIZE):
        t = (SIZE - 1 - y) / (SIZE - 1)          # 0 底 -> 1 顶
        for x in range(SIZE):
            u = (x - (SIZE - 1) / 2) / 96.0
            a = flame_alpha(u, t)
            if a <= 0:
                continue
            # 内焰（黄芯）：缩小版包络
            inner = flame_alpha(u / 0.46, max(0.0, (t - 0.02) / 0.66))
            inner = max(0.0, min(1.0, inner))
            if inner > 0.35:
                # 亮黄 -> 白芯，越靠底部越亮
                glow = max(0.0, 1.0 - t / 0.62)
                r = 255
                g = int(205 + 48 * glow)
                b = int(60 + 120 * glow)
            elif inner > 0.05:
                r, g, b = 255, 150, 35
            else:
                # 外焰边缘偏红
                edge_factor = max(0.0, 1.0 - a)
                r = int(250 - 42 * edge_factor)
                g = int(96 - 40 * edge_factor)
                b = int(28 - 8 * edge_factor)
            # 顶部火苗渐隐
            fade = 1.0 if t < 0.72 else max(0.0, 1.0 - (t - 0.72) / 0.30)
            alpha = int(255 * a * fade)
            i = (y * SIZE + x) * 4
            buf[i] = r
            buf[i + 1] = g
            buf[i + 2] = b
            buf[i + 3] = alpha
    return bytes(buf)


def write_png(path, pixels):
    raw = b"".join(b"\x00" + pixels[y * SIZE * 4:(y + 1) * SIZE * 4] for y in range(SIZE))

    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(raw, 9))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)
    return png


def write_ico(path, png_bytes):
    # Vista+ 支持 ICO 内嵌 PNG；256 用 0 表示
    header = struct.pack("<HHH", 0, 1, 1)
    entry = struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png_bytes), 22)
    with open(path, "wb") as f:
        f.write(header + entry + png_bytes)


if __name__ == "__main__":
    pixels = make_pixels()
    png_path = os.path.join(BASE, "icon.png")
    ico_path = os.path.join(BASE, "icon.ico")
    png = write_png(png_path, pixels)
    write_ico(ico_path, png)
    print("icon.png", os.path.getsize(png_path), "bytes")
    print("icon.ico", os.path.getsize(ico_path), "bytes")
