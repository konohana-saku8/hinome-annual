"""直接从源构建绿色便携目录：dist/HinomeAnnualReport/

不生成 zip、不依赖 staging 目录。运行后用户可自行压缩 dist 里的文件夹。
包含：Electron 运行时 + 应用代码 + 离线数据 + 火字图标（写进 exe + png/ico）。
"""
import ctypes
import os
import shutil
import struct
import sys
from ctypes import wintypes

# CI 的 Windows runner 默认控制台是 cp1252，中文 print 会抛 UnicodeEncodeError
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BASE, "node_modules", "electron", "dist")
OUT = os.path.join(BASE, "dist", "HinomeAnnualReport")
APP = os.path.join(OUT, "resources", "app")
EXE = os.path.join(OUT, "HinomeAnnualReport.exe")
PNG = os.path.join(BASE, "icon.png")

# Electron 运行时需要随 exe 一起携带的文件
RUNTIME_FILES = [
    "d3dcompiler_47.dll", "ffmpeg.dll", "libEGL.dll", "libGLESv2.dll",
    "icudtl.dat", "snapshot_blob.bin", "v8_context_snapshot.bin",
    "resources.pak", "chrome_100_percent.pak", "chrome_200_percent.pak",
    "vk_swiftshader.dll", "vk_swiftshader_icd.json", "vulkan-1.dll",
    "version", "LICENSE",
]
# 只保留中文和英文兜底，避免 55 个语言包拖慢首次杀毒扫描
LOCALES = ["zh-CN.pak", "en-US.pak"]
APP_FILES = ["main.js", "preload.js", "report-worker.js", "template.html",
             "package.json", "icon.png", "preview.html"]

def replace_exe_icon():
    """把 exe 内图标组的所有条目指向 icon.png（火字 logo）。"""
    k32 = ctypes.windll.kernel32
    RT_ICON, RT_GROUP_ICON, LOAD_AS_DATA = 3, 14, 0x2
    k32.LoadLibraryExW.argtypes = [wintypes.LPCWSTR, wintypes.HANDLE, wintypes.DWORD]
    k32.LoadLibraryExW.restype = wintypes.HMODULE
    k32.FindResourceW.argtypes = [wintypes.HMODULE, wintypes.LPVOID, wintypes.LPVOID]
    k32.FindResourceW.restype = wintypes.HANDLE
    k32.LoadResource.argtypes = [wintypes.HMODULE, wintypes.HANDLE]
    k32.LoadResource.restype = wintypes.HANDLE
    k32.LockResource.argtypes = [wintypes.HANDLE]
    k32.LockResource.restype = wintypes.LPVOID
    k32.SizeofResource.argtypes = [wintypes.HMODULE, wintypes.HANDLE]
    k32.SizeofResource.restype = wintypes.DWORD
    k32.FreeLibrary.argtypes = [wintypes.HMODULE]
    k32.FreeLibrary.restype = wintypes.BOOL
    k32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
    k32.BeginUpdateResourceW.restype = wintypes.HANDLE
    k32.UpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.LPVOID,
                                    wintypes.WORD, wintypes.LPVOID, wintypes.DWORD]
    k32.UpdateResourceW.restype = wintypes.BOOL
    k32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
    k32.EndUpdateResourceW.restype = wintypes.BOOL
    ENUMNAME = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMODULE, wintypes.LPVOID,
                                  wintypes.LPVOID, wintypes.LPARAM)
    ENUMLANG = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMODULE, wintypes.LPVOID,
                                  wintypes.LPVOID, wintypes.WORD, wintypes.LPARAM)
    k32.EnumResourceNamesW.argtypes = [wintypes.HMODULE, wintypes.LPVOID, ENUMNAME, wintypes.LPARAM]
    k32.EnumResourceNamesW.restype = wintypes.BOOL
    k32.EnumResourceLanguagesW.argtypes = [wintypes.HMODULE, wintypes.LPVOID, wintypes.LPVOID,
                                           ENUMLANG, wintypes.LPARAM]
    k32.EnumResourceLanguagesW.restype = wintypes.BOOL

    def as_id(v):
        return ctypes.c_void_p(v)

    def read_ptr(p):
        v = ctypes.cast(p, ctypes.c_void_p).value
        if not v:
            return None
        if v < 0x10000:
            return ("id", v)
        return ("str", ctypes.wstring_at(v))

    def as_arg(name):
        return ctypes.c_void_p(name[1]) if name[0] == "id" \
            else ctypes.cast(ctypes.c_wchar_p(name[1]), ctypes.c_void_p)

    png = open(PNG, "rb").read()
    h = k32.LoadLibraryExW(EXE, None, LOAD_AS_DATA)
    if not h:
        raise ctypes.WinError()
    groups = []
    k32.EnumResourceNamesW(h, as_id(RT_GROUP_ICON),
                           ENUMNAME(lambda hh, t, n, lp: (groups.append(read_ptr(n)) or True)), 0)
    if not groups:
        k32.FreeLibrary(h)
        raise RuntimeError("exe 里没有图标组资源")
    group = groups[0]
    langs = []
    k32.EnumResourceLanguagesW(h, as_id(RT_GROUP_ICON), as_arg(group),
                               ENUMLANG(lambda hh, t, n, l, lp: (langs.append(l) or True)), 0)
    lang = langs[0] if langs else 0x0409
    hres = k32.FindResourceW(h, as_arg(group), as_id(RT_GROUP_ICON))
    hmem = k32.LoadResource(h, hres)
    grp = ctypes.string_at(k32.LockResource(hmem), k32.SizeofResource(h, hres))
    k32.FreeLibrary(h)
    count = struct.unpack_from("<H", grp, 4)[0]
    icon_id = struct.unpack_from("<H", grp, 6 + 12)[0]
    newgrp = bytearray(grp)
    for i in range(count):
        off = 6 + 14 * i
        newgrp[off] = newgrp[off + 1] = newgrp[off + 2] = 0
        struct.pack_into("<H", newgrp, off + 4, 1)
        struct.pack_into("<H", newgrp, off + 6, 32)
        struct.pack_into("<I", newgrp, off + 8, len(png))
        struct.pack_into("<H", newgrp, off + 12, icon_id)
    upd = k32.BeginUpdateResourceW(EXE, False)
    if not upd:
        raise ctypes.WinError()
    ok1 = k32.UpdateResourceW(upd, as_id(RT_ICON), as_id(icon_id), lang, ctypes.c_char_p(png), len(png))
    ok2 = k32.UpdateResourceW(upd, as_id(RT_GROUP_ICON), as_arg(group), lang,
                              ctypes.c_char_p(bytes(newgrp)), len(newgrp))
    ok3 = k32.EndUpdateResourceW(upd, False)
    if not (ok1 and ok2 and ok3):
        raise RuntimeError("更新图标失败: %s %s %s" % (ok1, ok2, ok3))
    print("exe 图标已替换为火字 logo（%d 个尺寸条目）" % count)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(APP, exist_ok=True)

    # 运行时
    shutil.copy2(os.path.join(SRC, "electron.exe"), EXE)
    for f in RUNTIME_FILES:
        p = os.path.join(SRC, f)
        if os.path.isfile(p):
            shutil.copy2(p, os.path.join(OUT, f))
    os.makedirs(os.path.join(OUT, "locales"), exist_ok=True)
    for pak in LOCALES:
        shutil.copy2(os.path.join(SRC, "locales", pak), os.path.join(OUT, "locales", pak))

    # 应用代码与数据
    for f in APP_FILES:
        shutil.copy2(os.path.join(BASE, f), os.path.join(APP, f))
    shutil.copytree(os.path.join(BASE, "renderer"), os.path.join(APP, "renderer"))
    shutil.copytree(os.path.join(BASE, "data"), os.path.join(APP, "data"))
    open(os.path.join(APP, "PORTABLE"), "w").close()

    # 图标写进 exe
    replace_exe_icon()

    n = sum(len(fs) for _, _, fs in os.walk(OUT))
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    print("构建完成:", OUT)
    print("  文件数: %d, 大小: %.1f MB" % (n, size / 1048576))


if __name__ == "__main__":
    main()
