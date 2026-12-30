"""Deterministically derive a job-local session-bound TB adapter from pinned source.

No financial inputs are copied, no production file is written, and every source
byte is checked before performing any transformation. Only the signed worker
may invoke the result; unknown installed versions fail closed.
"""
from __future__ import annotations

import argparse
import hashlib
import inspect
import json
import os
from pathlib import Path
import re
import stat
import sys

ROOT = Path(__file__).resolve().parent
BINDER = (ROOT / "TbSessionBinding.vbs").read_text("ascii").strip()
ORIGINAL_ADAPTER = "23e1ac65fd5434f99945021d0e2accc2e5bef0fc2ed58a09b5c40165025b1ce7"
ADIB_RUNTIME = "ed432f4921b7fc6dbdb428af3847ba8b25ae81a17124edd1e831423b2508b1f4"
GHOPO_PINS = {
    "SAP_GHOPO.vbs": "a0480b69bd10e114ab687b6f5bda8395166cb205808d67cca73693d8ef330611",
    "GHOPO.py": "3b08fd8dc92da3d3908dc1d811b2283f891169a71aef8625c3a19d4a8ce454d7",
    "GHOPO_WINDOWS_SAVE.py": "2de72c8f65554ca3ab7526bf8325c48e8d4c4fc4f0ac35b59cf18e6c30265bf6",
    "Close-GHOPO-TempExcel.ps1": "11efccb7ce2cc7c66887268cd87fa85f4de7baf0a0c687f2daf72331c415e550",
    "Close-GHOPO-TempExcel.vbs": "1379a9236c49af9e08f9ec3265cee6736956a900d24ef46cdf55a5a2f676d4bb",
    "Template_GHOPO.xlsx": "558981c88be68b75b6020e485cef0708fbdef515d0b057d5af3440d29f77e126",
}
PINS = {
    "Build-Tb7000R1BeforeCalc.py": "b5564b546693820ee52731e84b620734009a499b3e3b471ec265d076d22ff656",
    "Close-SavedTbExports.vbs": "0dac464b68167d6faf8443bee74a280fc169271f1c5e84d2cceeb479f8757794",
    "Collect-Tb7000CoalKob1.py": "1c93c3709962c0990f4a22ff38aaa65db250f21a838b9d9309bc149ae4f42f10",
    "Collect-Tb7000November2026.ps1": "0d362065a97b1308c5d12cc26cb0949ead7c6493585840cd51374a3593952244",
    "Export-Tb2000CcNative.vbs": "2224e5cdfb1ab4511ba6da304cfcab33374e17d019a9fe67816126fb111a2320",
    "Export-Tb7000CcNative.vbs": "47e4a442e1e42f1c02decde995a25dfe7f7429568fd6ae324a6b0e16f8f39c63",
    "Export-Tb7000ClinkerNative.vbs": "8b3262fd487601063b97f120e7546ba7b335464186d5fdccdf932649e10c4d37",
    "Export-Tb7000Fbl3nNative.vbs": "4acba2754cadda0b56a0130c1b0cae2dc070187ab295d08bc1e2de04dedce737",
    "Gate-Tb7000CoalSession.vbs": "6c416ebfc422b029b0461677195dac50f4262a51aff18b37c3171c438402380a",
    "Isolate-Tb2000ExcelCapture.py": "eb867e3b57e32ed680b0e401388c90ff62ca8662eeff550a0ba78159ef5c6b33",
    "Normalize-Tb2000Excel.py": "d104ce39d57fe2c471946aed7496b38c7f1053ca83093c547bf3e764124a7e6b",
    "Plan-Tb7000R1CcCells.py": "6282d89684fe43c1a50fdd4d6f09af19ed86446c5ba88525629f4b62469be129",
    "Plan-Tb7000R1Coal.py": "47ec9329b269a818a558c4f21612f3661280f5707c5974cbf0ebe0629a425a89",
    "Plan-Tb7000R1NativeCells.py": "1bddfaf3642c757cc4d3b4c2ee6555bb021a62fd57081da9fe5e3688ddc75c8a",
    "Plan-Tb7000R1Oa.py": "11b61b3c647eaab6c334febbc484b196a4b36b301dcc22b1d070c1eedb81e1a4",
    "Plan-Tb7000R1Support.py": "91a115a597c46643527057276663461206b4a63fae0d963c6a87f541eca83c92",
    "Prepare-Tb2000Inputs.py": "e182f15d31c8a9696ae924fcf6c8da64bd04367f63b52fbf24302544c5395a0c",
    "Prepare-Tb7000R1Core.py": "2cfddab8530439c4a35b0ae2edef2a52c4bebc5a4b5362859f2ff181280f03b9",
    "Prepare-Tb7000R1Template.py": "31e301203ad12511eda781f739737e92ba7cd965ccb3e901e6552a5261996459",
    "Read-Tb7000CoalKob1.py": "3de73018b8d421416b746a48d85cecdb03d6432278ebb35d1863a481968c8fe3",
    "Read-Tb7000Fbl3n.py": "1d8e4050ad4aafdd4e6fe050ca73f3a44c271ce184d9b13b7bac3c0a9d8c39b6",
    "Record-Tb7000Fbl3nNative.py": "af6c5dad8397e1c80f1e2bf90222c9d8450889c4105bd6062b57e094ed09b917",
    "Reuse-Tb7000NativeStat.py": "90a6a699569ccccd915a2b9dd9c9bdc336773999e53d24cf72974220cc3b40f7",
    "Run-TB7000-M1-ReadOnly.vbs": "e0c13a9bd5ad9e881ed62c36d6aebee98f66241aea3289960bbe781e2224c7be",
    "Save-Tb7000Fbl3nWindows.py": "87c6b2c05fab996f37637a83079b62cb4f177699a616b114c9d121cc69cf387c",
    "Stage-Tb7000Sources.py": "d25e18ae36c6ccd29cb583251a5b505ffc5acb154f2d0030870f8bd16ecbea8a",
    "Tb2000-AdibFinal.ps1": "51a044d16a784f2bbe0e9617d218a15109d47aec88f0febc3c297f41a08b7aab",
    "Tb7000-AdibFinal.ps1": "ecb84325898b587759bdcf5ab9163a03aec77167fa7259f6b9d9bc4026e05b47",
    "Tb7000-ASSEMBLE.ps1": "3db15d2292186f5073015e0497c6ac4993273c9ab628afdd17ca3472036734eb",
    "Tb7000-CLINKER.ps1": "f374a3a3c5c61783f99aaf73de1c4439f9178adcc5eec7ec5ce80d6432677954",
    "Tb7000-KOB1.ps1": "5417f30bfb183a8d0bc1d45b756b1129dcb603c7f43c99c3bd6483bfb6e3a978",
    "Tb7000-M1.ps1": "60989d8cf47f70b5acdfb2872ec1a50f0ab208b5b0986a0da064141e64e85101",
    "Tb7000-M2.ps1": "a19434b8eeaeb5e260e28a93ec6f74a72001a7e88d50c8df57251c514ece6bc0",
    "Tb7000-M4_FBL3N.ps1": "1c37b512b68afafb66ecdc6413bf9bdfdbe244e133c0ef474e606c621465e60b",
    "Tb7000-M4_STAT.ps1": "5c3f42ea4e2ba34698a64d369b208f09162f18d8a695ca33c5c4277492bd684f",
    "Validate-Tb7000CcNative.py": "c8283ee48aebfdb3c2a3a77b135c0c60466fa9248d6139a0ad57c970a44e2935",
    "Validate-Tb7000ClinkerNative.py": "296c448013c3a0437d66de1848e0dec5760c5c3ec30330167ca98202b2c10752",
    "Validate-Tb7000Live.py": "b846c5fcd9808fcfb78debab788ba3a9ecb2b59efdfddaaa974bd7e568395188",
}
NAMES_2000 = {
    "Tb2000-AdibFinal.ps1", "Export-Tb2000CcNative.vbs",
    "Isolate-Tb2000ExcelCapture.py", "Normalize-Tb2000Excel.py",
    "Prepare-Tb2000Inputs.py",
}
MODULES = ("M1", "M2", "M4_STAT", "M4_FBL3N", "KOB1", "CLINKER", "ASSEMBLE")
RELEASE = "ADIB_1.1.11_TB_GL_SOLAR_7000_202611"


def require(value, code):
    if not value:
        raise ValueError(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def ordinary_path(path, *, directory=False):
    require(path.is_absolute() and path.resolve() == path, "TB_SOURCE_PATH")
    for component in (path, *path.parents):
        require(not getattr(component.stat(), "st_file_attributes", 0)
                & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 1024), "TB_REPARSE_POINT")
    require(path.is_dir() if directory else path.is_file(), "TB_SOURCE_TYPE")
    return path


def read_pinned(path, expected, max_bytes=2_000_000):
    ordinary_path(path)
    require(re.fullmatch("[0-9a-f]{64}", expected or ""), "TB_PIN_INVALID")
    with path.open("rb") as stream:
        data = stream.read(max_bytes + 1)
    require(0 < len(data) <= max_bytes and digest(data) == expected, "TB_PIN_MISMATCH")
    return data


def read_json(path, expected=None):
    ordinary_path(path)
    with path.open("rb") as stream:
        data = stream.read(16385)
    require(0 < len(data) <= 16384, "TB_MANIFEST_SIZE")
    if expected is not None:
        require(re.fullmatch("[0-9a-f]{64}", expected or "") and digest(data) == expected, "TB_MANIFEST_PIN")
    return json.loads(data.decode("utf-8-sig"))


def get_env_path(env, name):
    require(bool(env.get(name)), "TB_CONFIG_MISSING")
    return ordinary_path(Path(env[name]))


def code_text(data, encoding="ascii"):
    return data.decode(encoding).replace("\r\n", "\n")


def encode(text, encoding="ascii"):
    return text.replace("\n", "\r\n").encode(encoding)


def once(text, old, new):
    require(text.count(old) == 1, "TB_PATCH_MARKER")
    return text.replace(old, new, 1)


def replace_block(text, regex, replacement):
    matches = list(re.finditer(regex, text, flags=re.M | re.S))
    require(len(matches) == 1, "TB_PATCH_BLOCK")
    return text[:matches[0].start()] + replacement + text[matches[0].end():]


def append_binder(text):
    return text.rstrip() + "\n\n" + BINDER + "\n"


def home_alias(text, var):
    pattern = rf'{var}\.Info\.Transaction\s*(<>|=)\s*"SESSION_MANAGER"'
    return re.sub(pattern, lambda m: ("Not " if m[1] == "<>" else "") + f"TbHome({var})", text)


def patch_m1(text):
    updated = replace_block(text, r"^Sub ConnectSap\(\)\n.*?^End Sub$",
        """Sub ConnectSap()
    Dim env
    Set env = CreateObject("WScript.Shell").Environment("PROCESS")
    Set SapGuiAuto = GetObject("SAPGUI")
    Set application = SapGuiAuto.GetScriptingEngine
    Set session = TbBindSession(application,env)
    If session Is Nothing Then Fail "Reserved SAP session unavailable."
    If Not TbHome(session) Then Fail "Reserved SAP session is not at Easy Access."
    LogMsg "Connected to reserved SAP session."
End Sub""")
    updated = replace_block(updated, r"^Sub WaitSapReady\(timeoutSeconds\)\n.*?^End Sub$",
        """Sub WaitSapReady(timeoutSeconds)
    Dim env
    Set env = CreateObject("WScript.Shell").Environment("PROCESS")
    If Not TbWaitBoundSession(session,env,timeoutSeconds,False) Then Fail "Reserved SAP session not ready."
End Sub""")
    updated = updated.replace('UCase(session.Info.Transaction) <> "SESSION_MANAGER" And UCase(session.Info.Transaction) <> "S000"', "Not TbHome(session)")
    return append_binder(updated)


def patch_export(text, cc):
    if cc:
        text = replace_block(text, r"^n=0\n.*?^If n<>1 Or Not IsObject\(s\) Then WScript\.Quit 10$",
                              'Set s=TbBindSession(a,env)\nIf s Is Nothing Then WScript.Quit 10')
        text = replace_block(text, r"^Function Ready\(maxSeconds\)\n.*?^End Function$",
                             """Function Ready(maxSeconds)
 Ready=TbWaitBoundSession(s,env,maxSeconds,False)
End Function""")
    else:
        text = replace_block(text, r"^n=0:match=0\n.*?^If n<>1 Or match<>1 Then WScript\.Quit 16$",
                              "Set s=TbBindSession(a,env)\nIf s Is Nothing Then WScript.Quit 16")
        text = replace_block(text, r"^Function SameSession\(\)\n.*?^End Function$",
                             """Function SameSession()
 SameSession=TbSessionIdentity(s,env)
End Function""")
        text = replace_block(text, r"^Function IdleSingle\(seconds\)\n.*?^End Function$",
                             """Function IdleSingle(seconds)
 IdleSingle=TbWaitBoundSession(s,env,seconds,True)
End Function""")
        # Existing FBL3N cleanup has a verified modal, but must not act if the
        # original reserved identity was lost while trying to become idle.
        if 'If Not s.Busy And s.Info.Transaction="FBL3N" And s.Children.Count=2 Then' in text:
            text = once(text, 'If Not s.Busy And s.Info.Transaction="FBL3N" And s.Children.Count=2 Then',
                        'If Not TbWaitBoundSession(s,env,8,False) Then Exit Function\n  If s.Info.Transaction="FBL3N" And s.Children.Count=2 Then')
    return append_binder(home_alias(text, "s"))


def patch_adib_isolator(text):
    # The isolated generated export keeps the original Excel isolation markers.
    # Embed our signed pure-Python transform in the same repinned source file.
    helper = ("import re\nBINDER = " + repr(BINDER) + "\n\n" +
              "\n\n".join(inspect.getsource(fn) for fn in
                           (require, replace_block, append_binder, patch_m1)) + "\n\n")
    text = once(text, "from pathlib import Path\n",
                "from pathlib import Path\n" + helper)
    home_check = 'session.Info.Transaction <> "SESSION_MANAGER"'
    transformed = (
        "return patch_m1(vbs).replace(" + repr(home_check) + ", 'Not TbHome(session)')"
        ".replace('\\n', '\\r\\n')"
    )
    return once(text, "return vbs.replace('\\n', '\\r\\n')", transformed)


def patch_coal_gate(text):
    text = replace_block(text, r"^total=0\n.*?^line=CStr\(ci\).*?$",
                         """Set s=TbBindSession(app,env)
If s Is Nothing Then WScript.Quit 12
line=CStr(s.Id)""")
    text = text.replace('Case "SESSION_MANAGER": WScript.Quit 0','Case "SESSION_MANAGER","SMEN","S000": WScript.Quit 0')
    text = once(text, 'If s.Busy Or s.Children.Count<>1 Or s.Info.Transaction<>"SESSION_MANAGER" Then WScript.Quit 18',
                'If Not TbWaitBoundSession(s,env,15,True) Then WScript.Quit 18\n If Not TbHome(s) Then WScript.Quit 18')
    return append_binder(home_alias(text, "s"))


def patch_ghopo_vbs(data):
    text = code_text(data, "utf-16")
    text = replace_block(text, r"^Function AttachSession\(sessionFile\)\n.*?^End Function$",
        """Function AttachSession(sessionFile)
    Dim sapGui, sapApp, selected, ts, env, id
    Set env=CreateObject("WScript.Shell").Environment("PROCESS")
    If Len(sessionFile)=0 Then Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session receipt missing."
    If Not fso.FileExists(sessionFile) Then Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session receipt missing."
    Set ts=fso.OpenTextFile(sessionFile,1,False,-1)
    If ts.AtEndOfStream Then
        ts.Close
        Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session receipt invalid."
    End If
    id=ts.ReadLine
    If Not ts.AtEndOfStream Then
        ts.Close
        Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session receipt invalid."
    End If
    ts.Close
    If id<>env("SIG_ACTIVA_SAP_SESSION_ID") Then Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session receipt mismatch."
    Set sapGui=GetObject("SAPGUI")
    Set sapApp=sapGui.GetScriptingEngine
    Set selected=TbBindSession(sapApp,env)
    If selected Is Nothing Then Err.Raise vbObjectError+120,"GHOPO","Reserved SAP session unavailable."
    Set AttachSession=selected
End Function""")
    return encode(append_binder(text), "utf-16")


def reserved_window(raw):
    require(re.fullmatch(r"(?:0[xX][0-9a-fA-F]{1,16}|[1-9][0-9]{0,19})", raw or ""), "TB_WINDOW_HANDLE")
    result = int(raw,16 if raw.lower().startswith("0x") else 10)
    require(0 < result < (1 << 64), "TB_WINDOW_HANDLE")
    return result


def belongs_to_window(handle, reserved, get_owner):
    # Owner chain is checked again just before filling and before pressing Save.
    # A missing or cyclic chain is not a match. Never fall back to global
    # uniqueness; the other SAP session may be the sole window in that moment.
    seen = {int(handle)}
    for _ in range(16):
        owner = int(get_owner(handle) or 0)
        if not owner or owner in seen:
            return False
        if owner == reserved:
            return True
        seen.add(owner)
        handle = owner
    return False


def native_window_source():
    return ("import re\n\n" +
            "def require(value, code):\n    if not value: raise ValueError(code)\n\n" +
            inspect.getsource(reserved_window) + "\n\n" +
            inspect.getsource(belongs_to_window) + "\n\n")


def patch_fbl_save(data):
    text = code_text(data,"utf-8")
    text = once(text,"def windows_api():",native_window_source()+"def windows_api():")
    text = once(text,"    def dialogs():\n",
        '    reserved=reserved_window(os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"))\n\n    def dialogs():\n')
    text = once(text,
        "if parent and sp and sap_pid(parent) == sp and read(title, parent) == 'Select Spreadsheet':",
        "if (parent and sp and sap_pid(parent) == sp and sap_pid(reserved) == sp"
        " and read(title, parent) == 'Select Spreadsheet'"
        " and belongs_to_window(handle,reserved,lambda h:owner(h,4))):")
    return encode(text,"utf-8")


def patch_ghopo_save(data):
    text = code_text(data,"utf-8")
    text = once(text,"def save_windows():",native_window_source()+"def save_windows():")
    text = once(text,"def save_windows():\n",
        'def save_windows():\n    reserved=reserved_window(os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"))\n')
    text = once(text,"pid(owner(h,4))==pid(h)}",
        "pid(owner(h,4))==pid(h) and pid(reserved)==pid(h)"
        " and belongs_to_window(h,reserved,lambda w:owner(w,4))}")
    return encode(text,"utf-8")


def patch_coal_collector(data, ghopo_hash, save_hash):
    text = code_text(data, "utf-8")
    return encode(once(text, "    g=pin_ghopo(home)\n",
        f'''    g=pin_ghopo(home)
    session_vbs=Path(__file__).resolve().with_name("SAP_GHOPO-session-bound.vbs")
    if not session_vbs.is_file() or session_vbs.resolve()!=session_vbs:
        raise ValueError("Missing session-bound GHoPO source.")
    with session_vbs.open("rb") as fd:
        if file_digest(fd,"sha256").hexdigest()!="{ghopo_hash}":
            raise ValueError("Session-bound GHoPO source changed.")
    old_runner_command=g.runner_command
    def bound_runner_command(*args,**kwargs):
        cmd=old_runner_command(*args,**kwargs)
        if len(cmd)<3 or Path(cmd[2])!=home/"SAP_GHOPO.vbs":
            raise ValueError("Unexpected GHoPO runner command.")
        cmd[2]=str(session_vbs)
        return cmd
    g.runner_command=bound_runner_command
    save_module=Path(__file__).resolve().with_name("GHOPO_WINDOWS_SAVE-session-bound.py")
    if not save_module.is_file() or save_module.resolve()!=save_module:
        raise ValueError("Missing session-bound native save source.")
    with save_module.open("rb") as fd:
        if file_digest(fd,"sha256").hexdigest()!="{save_hash}":
            raise ValueError("Session-bound native save source changed.")
    spec=importlib.util.spec_from_file_location("GHOPO_WINDOWS_SAVE",save_module)
    native=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(native)
    sys.modules["GHOPO_WINDOWS_SAVE"]=native
'''), "utf-8")


def repin_wrapper(data, changed):
    text = code_text(data, "utf-8")
    for name, new in changed.items():
        old = PINS[name]
        matches = list(re.finditer(old, text, re.I))
        if not matches:
            continue
        require(len(matches) == 1, "TB_HELPER_PIN_MARKER")
        text = re.sub(old, new.upper() if matches[0][0].isupper() else new, text, count=1, flags=re.I)
    return encode(text, "utf-8")


def json_bytes(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def stage(company, adapter_path, out, env):
    require(company in ("2000", "7000"), "TB_COMPANY")
    original = read_pinned(adapter_path, ORIGINAL_ADAPTER)
    manifest_path = get_env_path(env, "SIG_ACTIVA_TB_SAP_LIVE_MANIFEST")
    manifest = read_json(manifest_path)
    require(manifest["protocol"] == 1 and manifest["mode"] == "SAP_LIVE", "TB_ADAPTER_MANIFEST")
    wrapper_name = f"Tb{company}-AdibFinal.ps1"
    require(manifest["companies"][company] == {"script": wrapper_name, "sha256": PINS[wrapper_name]}, "TB_WRAPPER_PIN")
    native = manifest_path.parent
    staged = {"Run-TbSapLiveAdapter.ps1": original}
    if company == "2000":
        adib = ordinary_path(Path(env["SIG_ACTIVA_TB2000_ADIB_ROOT"]), directory=True)
        # Original private input pin and processor/template validations remain
        # in the unchanged wrapper. Also pin the exact runtime version we patch.
        read_pinned(adib / "runtime" / "sap_pull_runtime.vbs", ADIB_RUNTIME)
        for name in sorted(NAMES_2000):
            staged[name] = read_pinned(native / name, PINS[name])
        name = "Export-Tb2000CcNative.vbs"
        staged[name] = encode(patch_export(code_text(staged[name]), True))
        name = "Isolate-Tb2000ExcelCapture.py"
        staged[name] = encode(patch_adib_isolator(code_text(staged[name])))
        staged[wrapper_name] = repin_wrapper(staged[wrapper_name], {n: digest(staged[n]) for n in NAMES_2000 if n != wrapper_name})
    else:
        collector_path = get_env_path(env, "SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST")
        modules_path = get_env_path(env, "SIG_ACTIVA_TB7000_MODULE_MANIFEST")
        collector = read_json(collector_path, env.get("SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256", ""))
        modules = read_json(modules_path, env.get("SIG_ACTIVA_TB7000_MODULE_MANIFEST_SHA256", ""))
        for item in (collector, modules):
            require(item["release"] == RELEASE and item["protocol"] == 1 and item["mode"] == "SAP_LIVE", "TB7000_MANIFEST")
        require(collector["collector"] == "Collect-Tb7000November2026.ps1"
                and collector["collectorSha256"] == PINS[collector["collector"]]
                and collector["validatorSha256"] == PINS["Validate-Tb7000Live.py"], "TB7000_COLLECTOR_PIN")
        require(modules["modules"] == {key: PINS[f"Tb7000-{key}.ps1"] for key in MODULES}, "TB7000_MODULE_PINS")
        # The original wrapper and validator are next to the main adapter
        # manifest; collector and module sources may live in separate folders.
        for name in sorted(set(PINS) - NAMES_2000):
            src = native if name in (wrapper_name, "Validate-Tb7000Live.py") else (
                collector_path.parent if name == collector["collector"] else modules_path.parent)
            staged[name] = read_pinned(src / name, PINS[name])
        name = "Run-TB7000-M1-ReadOnly.vbs"
        staged[name] = encode(patch_m1(code_text(staged[name])))
        for name in ("Export-Tb7000CcNative.vbs", "Export-Tb7000ClinkerNative.vbs", "Export-Tb7000Fbl3nNative.vbs"):
            staged[name] = encode(patch_export(code_text(staged[name]), name == "Export-Tb7000CcNative.vbs"))
        name = "Gate-Tb7000CoalSession.vbs"
        staged[name] = encode(patch_coal_gate(code_text(staged[name])))
        require(bool(env.get("SIG_ACTIVA_TB7000_GHOPO_ROOT")), "TB7000_GHOPO_CONFIG_MISSING")
        ghopo = ordinary_path(Path(env["SIG_ACTIVA_TB7000_GHOPO_ROOT"]), directory=True)
        for name, pin in GHOPO_PINS.items():
            # Verify the template by digest in place; do not copy it.
            read_pinned(ghopo / name, pin, 25_000_000)
        staged["SAP_GHOPO-session-bound.vbs"] = patch_ghopo_vbs(read_pinned(ghopo / "SAP_GHOPO.vbs", GHOPO_PINS["SAP_GHOPO.vbs"]))
        staged["GHOPO_WINDOWS_SAVE-session-bound.py"] = patch_ghopo_save(read_pinned(ghopo / "GHOPO_WINDOWS_SAVE.py", GHOPO_PINS["GHOPO_WINDOWS_SAVE.py"]))
        staged["Save-Tb7000Fbl3nWindows.py"] = patch_fbl_save(staged["Save-Tb7000Fbl3nWindows.py"])
        name = "Collect-Tb7000CoalKob1.py"
        staged[name] = patch_coal_collector(staged[name], digest(staged["SAP_GHOPO-session-bound.vbs"]),
                                           digest(staged["GHOPO_WINDOWS_SAVE-session-bound.py"]))
        changed = {name: digest(data) for name, data in staged.items() if name in PINS and digest(data) != PINS[name]}
        for key in MODULES:
            name = f"Tb7000-{key}.ps1"
            staged[name] = repin_wrapper(staged[name], changed)
        modules["modules"] = {key: digest(staged[f"Tb7000-{key}.ps1"]) for key in MODULES}
        staged["modules.json"] = json_bytes(modules)
        staged["collector.json"] = json_bytes(collector)
    staged["adapter-manifest.json"] = json_bytes({
        "protocol": 1, "mode": "SAP_LIVE",
        "companies": {company: {"script": wrapper_name, "sha256": digest(staged[wrapper_name])}}
    })
    staged["Test-TbSessionBinding.vbs"] = (ROOT/"Test-TbSessionBinding.vbs").read_bytes()
    # Generate a file inventory for the launcher to verify before executing.
    receipt = {name: digest(data) for name, data in staged.items()}
    ordinary_path(out.parent, directory=True)
    require(not out.exists() and out.name == "tb-session-code", "TB_STAGE_DESTINATION")
    out.mkdir()
    for name, data in staged.items():
        require(Path(name).name == name, "TB_STAGE_NAME")
        with (out/name).open("xb") as stream:
            stream.write(data)
    with (out/"source-receipt.json").open("xb") as stream:
        stream.write(json_bytes(receipt))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("company", choices=("2000", "7000"))
    parser.add_argument("adapter", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        stage(args.company, args.adapter, args.output, os.environ)
    except (ValueError, OSError, KeyError, TypeError):
        # Never print machine paths, SAP identity, or data from a private input.
        print("TB_SESSION_OVERLAY_REJECTED", file=sys.stderr)
        return 1
    print("TB_SESSION_OVERLAY_READY")
    return 0


if __name__ == "__main__":
    sys.exit(main())
