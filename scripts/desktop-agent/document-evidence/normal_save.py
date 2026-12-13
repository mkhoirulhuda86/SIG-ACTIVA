"""Scoped normal SAP Save As helpers; no security or overwrite dialog handling."""
import ctypes as C
import os
from pathlib import Path

def windows_api():
    from ctypes import wintypes as W
    user = C.WinDLL('user32', use_last_error=True)
    kern = C.WinDLL('kernel32', use_last_error=True)

    def api(dll, name, result, *args):
        call = getattr(dll, name)
        call.argtypes, call.restype = args, result
        return call

    H, U, B, I, D = W.HWND, W.UINT, W.BOOL, C.c_int, W.DWORD
    L = C.c_ssize_t
    CB = C.WINFUNCTYPE(B, H, L)
    enum = api(user, 'EnumWindows', B, CB, L)
    child = api(user, 'EnumChildWindows', B, H, CB, L)
    title = api(user, 'GetWindowTextW', I, H, W.LPWSTR, I)
    cls = api(user, 'GetClassNameW', I, H, W.LPWSTR, I)
    visible = api(user, 'IsWindowVisible', B, H)
    enabled = api(user, 'IsWindowEnabled', B, H)
    cid = api(user, 'GetDlgCtrlID', I, H)
    owner = api(user, 'GetWindow', H, H, U)
    proc = api(user, 'GetWindowThreadProcessId', D, H, C.POINTER(D))
    message = api(user, 'SendMessageTimeoutW', L, H, U, C.c_size_t, L, U, U, C.POINTER(C.c_size_t))
    open_process = api(kern, 'OpenProcess', W.HANDLE, D, B, D)
    image = api(kern, 'QueryFullProcessImageNameW', B, W.HANDLE, D, W.LPWSTR, C.POINTER(D))
    close = api(kern, 'CloseHandle', B, W.HANDLE)

    def read(func, handle):
        b = C.create_unicode_buffer(512)
        func(handle, b, len(b))
        return b.value

    def handles(parent=None):
        result = []

        @CB
        def callback(handle, _):
            result.append(handle)
            return True

        if parent is None:
            enum(callback, 0)
        else:
            child(parent, callback, 0)
        return result

    def sap_pid(handle):
        process = D()
        proc(handle, C.byref(process))
        if not process.value:
            return 0
        h = open_process(0x1000, False, process.value)
        if not h:
            return 0
        try:
            b = C.create_unicode_buffer(32768)
            n = D(len(b))
            if image(h, 0, b, C.byref(n)) and Path(b.value).name.casefold() in {'saplogon.exe','saplgpad.exe','sapgui.exe'}:
                return process.value
        finally:
            close(h)
        return 0

    def dialogs():
        hits = {}
        for handle in handles():
            if not visible(handle) or read(cls, handle) != '#32770' or read(title, handle) != 'Save As':
                continue
            parent = owner(handle, 4)
            sp = sap_pid(handle)
            if parent and sp and sap_pid(parent) == sp and read(title, parent) == 'Select Spreadsheet':
                hits[handle] = parent
        return hits

    def send(handle, msg, w=0, l=0):
        out = C.c_size_t()
        if not message(handle, msg, w, l, 0x000A, 1200, C.byref(out)):
            raise TimeoutError("Save As did not respond")
        return out.value

    def fill_and_save(handle, parent, target):
        if dialogs() != {handle: parent} or os.path.lexists(target):
            raise ValueError('The expected new FBL3N Save As is no longer unique')
        candidates = handles(handle)
        edits = [x for x in candidates if cid(x) == 1001 and visible(x) and enabled(x) and read(cls, x) == 'Edit']
        buttons = [x for x in candidates if cid(x) == 1 and visible(x) and enabled(x) and read(cls, x) == 'Button' and read(title, x).replace('&','') == 'Save']
        if len(edits) != 1 or len(buttons) != 1:
            raise ValueError('Unexpected normal Save As layout')
        edit, button = edits[0], buttons[0]
        previous = C.create_unicode_buffer(1024)
        send(edit, 0x000D, len(previous), C.addressof(previous))
        if previous.value.casefold() != 'export.xml':
            raise ValueError('Unexpected suggested SAP export name')
        value = C.create_unicode_buffer(str(target))
        send(edit, 0x000C, 0, C.addressof(value))
        current = C.create_unicode_buffer(1024)
        send(edit, 0x000D, len(current), C.addressof(current))
        if current.value != str(target) or dialogs() != {handle: parent} or os.path.lexists(target):
            raise ValueError('Scoped filename not confirmed')
        send(button, 0x00F5)

    return dialogs, fill_and_save
