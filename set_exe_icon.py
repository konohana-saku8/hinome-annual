"""把 Windows exe 内的图标资源替换成 icon.png（🔥）。

用 Windows 资源 API 原地改写 RT_ICON / RT_GROUP_ICON，
保持 exe 其余部分不变。执行前先备份为 *.exe.bak。
"""
import ctypes
import os
import shutil
import struct
from ctypes import wintypes

BASE = os.path.dirname(os.path.abspath(__file__))
EXE = os.path.join(BASE, "portable", "火羽粉丝年度报告.exe")
PNG = os.path.join(BASE, "icon.png")

k32 = ctypes.windll.kernel32
RT_ICON = 3
RT_GROUP_ICON = 14
LOAD_LIBRARY_AS_DATAFILE = 0x2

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


def res_id(v):
    return ctypes.c_void_p(v)


def ptr_value(p):
    return ctypes.cast(p, ctypes.c_void_p).value


def as_lpvoid(name):
    # name: ('id', int) 或 ('str', str)
    if name[0] == "id":
        return ctypes.c_void_p(name[1])
    return ctypes.cast(ctypes.c_wchar_p(name[1]), ctypes.c_void_p)


def read_ptr(p):
    v = ptr_value(p)
    if not v:
        return None
    if v < 0x10000:
        return ("id", v)
    return ("str", ctypes.wstring_at(v))


def main():
    if not os.path.exists(EXE):
        raise SystemExit("找不到 exe: " + EXE)
    png = open(PNG, "rb").read()

    backup = EXE + ".bak"
    if not os.path.exists(backup):
        shutil.copy2(EXE, backup)

    hMod = k32.LoadLibraryExW(EXE, None, LOAD_LIBRARY_AS_DATAFILE)
    if not hMod:
        raise ctypes.WinError()

    groups = []

    def cb_name(h, typ, name, lp):
        r = read_ptr(name)
        if r:
            groups.append(r)
        return True

    k32.EnumResourceNamesW(hMod, res_id(RT_GROUP_ICON), ENUMNAME(cb_name), 0)
    if not groups:
        k32.FreeLibrary(hMod)
        raise SystemExit("exe 里没有图标组资源")

    group = groups[0]

    langs = []

    def cb_lang(h, typ, name, lang, lp):
        langs.append(lang)
        return True

    k32.EnumResourceLanguagesW(hMod, res_id(RT_GROUP_ICON), as_lpvoid(group),
                               ENUMLANG(cb_lang), 0)
    lang = langs[0] if langs else 0x0409

    # 读取现有图标组，拿到它引用的图标 ID
    hRes = k32.FindResourceW(hMod, as_lpvoid(group), res_id(RT_GROUP_ICON))
    hMem = k32.LoadResource(hMod, hRes)
    ptr = k32.LockResource(hMem)
    size = k32.SizeofResource(hMod, hRes)
    grp = ctypes.string_at(ptr, size)
    k32.FreeLibrary(hMod)

    count = struct.unpack_from("<H", grp, 4)[0]
    icon_id = struct.unpack_from("<H", grp, 6 + 12)[0]

    # 把所有尺寸条目都指向新的火焰图标，避免不同缩放下显示旧图标
    newgrp = bytearray(grp)
    for i in range(count):
        off = 6 + 14 * i
        newgrp[off] = 0       # width 256
        newgrp[off + 1] = 0   # height 256
        newgrp[off + 2] = 0   # colors
        struct.pack_into("<H", newgrp, off + 4, 1)      # planes
        struct.pack_into("<H", newgrp, off + 6, 32)     # bit count
        struct.pack_into("<I", newgrp, off + 8, len(png))
        struct.pack_into("<H", newgrp, off + 12, icon_id)

    hUpd = k32.BeginUpdateResourceW(EXE, False)
    if not hUpd:
        raise ctypes.WinError()
    ok1 = k32.UpdateResourceW(hUpd, res_id(RT_ICON), res_id(icon_id), lang,
                              ctypes.c_char_p(png), len(png))
    ok2 = k32.UpdateResourceW(hUpd, res_id(RT_GROUP_ICON), as_lpvoid(group), lang,
                              ctypes.c_char_p(bytes(newgrp)), len(newgrp))
    ok3 = k32.EndUpdateResourceW(hUpd, False)
    if not (ok1 and ok2 and ok3):
        raise SystemExit("更新图标资源失败: icon=%s group=%s end=%s" % (ok1, ok2, ok3))

    print("exe 图标已替换为 🔥")
    print("  图标组:", group, "图标 ID:", icon_id, "语言:", hex(lang), "条目数:", count)
    print("  备份:", backup)


if __name__ == "__main__":
    main()
