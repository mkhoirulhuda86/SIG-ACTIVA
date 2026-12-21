"""Interactive one-shot Windows launcher, no scheduler and no agent restart."""
import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import subprocess
import sys


class Blob(ctypes.Structure):
    _fields_ = [('size',wintypes.DWORD),('data',ctypes.POINTER(ctypes.c_ubyte))]


def relay_key(path):
    protected = path.read_bytes()
    if not 0<len(protected)<=4096:
        raise ValueError('OTA_LOCAL_RELAY_KEY')
    data = (ctypes.c_ubyte*len(protected)).from_buffer_copy(protected)
    source, output = Blob(len(protected),data),Blob()
    unprotect = ctypes.WinDLL('crypt32.dll',use_last_error=True).CryptUnprotectData
    unprotect.argtypes = [ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,
                          ctypes.c_void_p,wintypes.DWORD,ctypes.POINTER(Blob)]
    unprotect.restype = wintypes.BOOL
    if not unprotect(ctypes.byref(source),None,None,None,None,1,ctypes.byref(output)):
        raise ValueError('OTA_LOCAL_RELAY_KEY')
    free = ctypes.WinDLL('kernel32.dll',use_last_error=True).LocalFree
    free.argtypes = [ctypes.c_void_p]
    free.restype = ctypes.c_void_p
    try:
        if not 43<=output.size<=128:
            raise ValueError('OTA_LOCAL_RELAY_KEY')
        return ctypes.string_at(output.data,output.size).decode('ascii')
    finally:
        ctypes.memset(output.data,0,output.size)
        free(output.data)


def run(root, self_test, status_only):
    stage = root/'candidates'
    app = root/'pull_private_ota_candidate.py'
    key = root/'relay-key.dpapi'
    python = Path(sys.executable).with_name('python.exe')
    if not all(p.is_file() for p in (app,python)) or not stage.is_dir():
        return False,'Komponen verifikasi lokal belum lengkap.'
    command = [str(python),'-E','-s','-B',str(app)]
    if self_test:
        proc = subprocess.run(command+['--help'],capture_output=True,timeout=10,creationflags=subprocess.CREATE_NO_WINDOW)
        return (proc.returncode==0,'Shortcut dan verifikator lokal siap; jaringan, SAP, dan kunci tidak diakses.')
    if not key.is_file():
        return False,'Jalur privat belum aktif: izin mesin penerbit belum terpasang. Tidak ada paket diterbitkan.'
    secret = relay_key(key)
    env = os.environ.copy()
    env['SIG_OTA_PUBLISHER_RELAY_KEY'] = secret
    try:
        proc = subprocess.run(command+([] if status_only else ['--stage',str(stage)]),
            cwd=root,env=env,capture_output=True,timeout=240,creationflags=subprocess.CREATE_NO_WINDOW)
        d = json.loads(proc.stdout)
    finally:
        env.pop('SIG_OTA_PUBLISHER_RELAY_KEY',None)
    result = d.get('status')
    if result=='verified':
        return True,'Paket CI terverifikasi. Tidak ada perubahan produksi.'
    if result=='staged':
        return True,'Paket CI lolos verifikasi dan disiapkan lokal. Paket belum ditandatangani atau diterbitkan.'
    if result=='already-staged':
        return True,'Paket CI yang sama sudah disiapkan. Tidak ada duplikat atau rilis baru.'
    detail = {
        'OTA_WAIT_FOR_GREEN_MAIN':'Build main belum lulus. Coba lagi sesudah CI selesai.',
        'OTA_NEWER_MANAGED_CHANGE':'Menunggu paket yang memuat perubahan runner terbaru.',
        'OTA_RELAY_HTTP_404':'Jalur privat atau izin mesin penerbit belum aktif.',
        'OTA_RELAY_CONNECTION':'PC tidak bisa menjangkau jalur privat SIG Activa.',
        'OTA_RELAY_HTTP_502':'SIG Activa belum bisa mengambil paket dari GitHub.',
    }.get(d.get('reason'),'Paket belum lulus verifikasi. Tidak ada rilis atau instalasi yang diubah.')
    return False, detail


def main():
    p=argparse.ArgumentParser()
    p.add_argument('--self-test',action='store_true')
    p.add_argument('--status-only',action='store_true')
    args=p.parse_args()
    try:
        ok, text = run(Path(__file__).resolve().parent,args.self_test,args.status_only)
    except Exception:
        ok,text=False,'Pemeriksaan tidak berhasil. Tidak ada paket diterbitkan atau dipasang.'
    if args.self_test or args.status_only:
        print(text)
    else:
        ctypes.windll.user32.MessageBoxW(None,text,'SIG Activa - Penerbit OTA Manual',0x40 if ok else 0x30)
    return 0 if ok else 2


if __name__=='__main__':
    raise SystemExit(main())
