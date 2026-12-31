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
    # Guard the exact report and variant-list Execute controls, including the
    # private 2000 runtime transformed by the isolated Excel capture.
    updated = re.sub(r'(?im)^(\s*)(session\.findById\("wnd\[[01]\]/tbar\[[01]\]/btn\[8\]"\)\.press)$',
                     lambda m: m[1] + "WaitSapReady 30\n" + m[1] + m[2], updated)
    return append_binder(updated)


def patch_m1_excel(text):
    # The job-owned saved blank workbook provides a file moniker; never bind an
    # arbitrary Excel ROT instance. Verify the application HWND and file path.
    text = replace_block(text, r"^Function ExcelHasOpenWorkbook\(\)\n.*?^End Function$",
        """Dim tbOwnedExcel
Function ExcelHasOpenWorkbook()
    Dim env, book, hostPath, hostHwnd, i, app
    ExcelHasOpenWorkbook = False
    Set tbOwnedExcel = Nothing
    Set env = CreateObject("WScript.Shell").Environment("PROCESS")
    hostPath = env("TB_M1_EXCEL_PATH")
    hostHwnd = env("TB_M1_EXCEL_HWND")
    If Len(hostPath) = 0 Or Len(hostHwnd) = 0 Then Exit Function
    For i = 1 To 40
        On Error Resume Next
        Err.Clear
        Set book = Nothing
        Set app = Nothing
        Set book = GetObject(hostPath)
        If Err.Number = 0 And Not book Is Nothing Then
            Set app = book.Application
            If Err.Number = 0 Then
                If CStr(app.Hwnd) = hostHwnd And StrComp(CStr(book.FullName), hostPath, 1) = 0 And app.Workbooks.Count = 1 Then
                    If Err.Number = 0 And app.Ready Then
                        Set tbOwnedExcel = app
                        ExcelHasOpenWorkbook = True
                        On Error GoTo 0
                        Exit Function
                    End If
                End If
            End If
        End If
        Err.Clear
        On Error GoTo 0
        WScript.Sleep 500
    Next
End Function""")
    text = once(text, 'If xl Is Nothing Then\n        Set xl = GetObject(, "Excel.Application")\n    End If',
                'If xl Is Nothing Then\n        Set xl = tbOwnedExcel\n    End If')
    text = once(text, 'Set x=GetObject(, "Excel.Application")', 'Set x=tbOwnedExcel')
    text = once(text, 'If Not existingBooks.Exists(CStr(wb.FullName)) And IsTBWorkbook(wb) Then',
                'If Not existingBooks.Exists(CStr(wb.FullName)) And Len(CStr(wb.Path)) = 0 And IsTBWorkbook(wb) Then')
    text = once(text, '                            If Not xl Is Nothing Then\n                                If xl.Workbooks.Count = 0 Then xl.Quit\n                            End If\n', '')
    text = once(text, 'Fail "Excel host not ready. Open Microsoft Excel and open TB7000_TEMPLATE_2026.xlsx inside Excel before starting the TB pull."',
                'Fail "Job-owned Excel host not ready or could not be verified."')
    # Run the exact signed native COM helper at the export boundary. The
    # original report capture and validator remain unchanged in semantics.
    text = once(text, "    SnapshotBooks\n", "    TbExcelNativeHelper \"snapshot\", outPath\n")
    text = once(text, '    WaitAndCaptureExcel "TB", outPath, 120',
                '    TbExcelNativeHelper "capture", outPath\n    TbCompleteM1Export outPath')
    text += """
Sub TbCompleteM1Export(outPath)
    Dim env, started
    Set env = CreateObject("WScript.Shell").Environment("PROCESS")
    If Not fso.FileExists(outPath) Then Fail "Validated TB output missing."
    started = Now
    Do
        If TbWaitBoundSession(session,env,2,False) Then
            If CStr(session.Info.Transaction) <> "S_PL0_86000028" Then Fail "Unexpected SAP transaction after TB capture."
            If session.Children.Count = 1 Then
                LogMsg "TB_EXPORT_WINDOW_CLOSED | SAP export dialog closed automatically."
                Exit Sub
            End If
        End If
        If DateDiff("s",started,Now) >= 15 Then Fail "SAP export dialog did not close after validated raw capture."
        WScript.Sleep 200
    Loop
End Sub

Sub TbExcelNativeHelper(mode, outPath)
    Dim shell, env, q, cmd, result, snapshot
    Set shell = CreateObject("WScript.Shell")
    Set env = shell.Environment("PROCESS")
    q = Chr(34)
    snapshot = fso.BuildPath(fso.GetParentFolderName(outPath), "excel-process-snapshot.json")
    cmd = q & env("TB_M1_EXCEL_HELPER_EXE") & q & " -NoProfile -NonInteractive -File " & q & env("TB_M1_EXCEL_HELPER") & q & " -Mode " & mode & " -SnapshotPath " & q & snapshot & q & " -OutputPath " & q & outPath & q
    result = shell.Run(cmd, 0, True)
    If result <> 0 Then Fail "Native Excel capture failed or was not uniquely verified."
End Sub
"""
    return text


def patch_m1_excel_wrapper(text, helper_pin):
    text = once(text, "@('TB_TEST_SID','TB_TEST_CLIENT','TB_TEST_USER')",
                "@('TB_TEST_SID','TB_TEST_CLIENT','TB_TEST_USER','TB_M1_EXCEL_PATH','TB_M1_EXCEL_HWND','TB_M1_EXCEL_HELPER','TB_M1_EXCEL_HELPER_EXE')")
    text = once(text, ' $ownedExcel.Visible=$true',
                """ $hostPath=Join-Path $root ('owned-blank-host-'+$RunNonce+'.xlsx')
 if(Test-Path -LiteralPath $hostPath){throw 'Unexpected existing Excel host.'}
 $ownedBook.SaveAs($hostPath,51)
 $ownedExcel.Visible=$true
 $env:TB_M1_EXCEL_PATH=[string]$ownedBook.FullName
 $env:TB_M1_EXCEL_HWND=[string]$ownedExcel.Hwnd
 $env:TB_M1_EXCEL_HELPER=Join-Path $PSScriptRoot 'Capture-Tb7000Excel.ps1'
 $env:TB_M1_EXCEL_HELPER_EXE=Join-Path $PSHOME 'pwsh.exe'
 if(-not (Test-Path -LiteralPath $env:TB_M1_EXCEL_HELPER_EXE -PathType Leaf)){throw 'Native capture PowerShell unavailable.'}
 if((Get-FileHash -LiteralPath $env:TB_M1_EXCEL_HELPER -Algorithm SHA256).Hash -ine '__TB_HELPER_PIN__'){throw 'Native Excel capture helper hash mismatch.'}
 if([string]::IsNullOrWhiteSpace($env:TB_M1_EXCEL_HWND) -or $env:TB_M1_EXCEL_HWND -eq '0'){throw 'Excel host window unavailable.'}""")
    text = once(text, '$ownedBook=$null\ntry{', '$ownedBook=$null\n$hostPath=$null\n$hostSaved=$false\ntry{')
    text = once(text, ' $ownedBook.SaveAs($hostPath,51)', ' $ownedBook.SaveAs($hostPath,51)\n $hostSaved=$true')
    text = once(text, '  foreach($key in $scoped.Keys)', '  if($hostSaved -and $hostPath){Remove-Item -LiteralPath $hostPath -Force -ErrorAction SilentlyContinue}\n  foreach($key in $scoped.Keys)')
    # 20 s bounded readiness is additive to the original capture deadline.
    return once(text, "'//T:155'", "'//T:300'").replace("__TB_HELPER_PIN__", helper_pin)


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
    if cc:
        text = once(text, ' s.FindById("wnd[0]/tbar[1]/btn[8]").Press',
                    ' If Not Ready(30) Or s.Children.Count<>1 Then Exit Function\n s.FindById("wnd[0]/tbar[1]/btn[8]").Press')
    elif 'WScript.Echo "FBL_SCOPE_OK " & gcode' in text:
        text = once(text, ' WScript.Echo "FBL_SCOPE_OK " & gcode',
                    ' If Not IdleSingle(15) Or Not SelOk(gcode) Then Exit Function\n WScript.Echo "FBL_SCOPE_OK " & gcode')
    elif 's.FindById("wnd[0]/usr/txtMLKEY-BDATJ").Text="2026"' in text:
        text = once(text, ' s.FindById("wnd[0]/usr/txtMLKEY-BDATJ").Text="2026"\n s.FindById("wnd[0]").SendVKey 0',
                    ' s.FindById("wnd[0]/usr/txtMLKEY-BDATJ").Text="2026"\n If Not IdleSingle(15) Then Exit Function\n s.FindById("wnd[0]").SendVKey 0')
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
    text = once(text, "    started = Now()\n    wnd.SendVKey 8",
                "    WaitReady\n    CheckScreen\n    started = Now()\n    wnd.SendVKey 8")
    text = replace_block(text, r"^Sub WaitReady\(\)\n.*?^End Sub$",
        """Sub WaitReady()
    Dim env
    Set env=CreateObject("WScript.Shell").Environment("PROCESS")
    If Not TbWaitBoundSession(session,env,600,False) Then Err.Raise vbObjectError+103,"GHOPO","Reserved SAP session not ready."
End Sub""")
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


def owned_spreadsheet_parent(handle, reserved, get_owner, thread_pid, caption,
                             visible, enabled, handles):
    """Return a verified Select Spreadsheet modal for an ownerless native dialog.
    Native SAP sometimes creates an unowned Save As on the exact modal thread.
    The parent chain, process, same thread and disabled reserved main must all match.
    """
    if get_owner(handle) or not visible(reserved) or enabled(reserved):
        return None
    identity = thread_pid(reserved)
    if not identity[0] or not identity[1] or thread_pid(handle) != identity:
        return None
    matches = [h for h in handles() if h not in (handle, reserved) and
               visible(h) and caption(h).strip().casefold() == "select spreadsheet"
               and thread_pid(h) == identity and get_owner(h) == reserved]
    return matches[0] if len(matches) == 1 else None


def native_window_source():
    return ("import re\n\n" +
            "def require(value, code):\n    if not value: raise ValueError(code)\n\n" +
            inspect.getsource(reserved_window) + "\n\n" +
            inspect.getsource(belongs_to_window) + "\n\n" +
            inspect.getsource(owned_spreadsheet_parent) + "\n\n")


def patch_fbl_save(data):
    text = code_text(data,"utf-8")
    text = once(text,"def windows_api():",native_window_source()+"def windows_api():")
    text = once(text,"    def dialogs():\n",
        '    reserved=reserved_window(os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"))\n'
        '    def thread_pid(h):\n        p=D(); t=proc(h,C.byref(p)); return (t,p.value)\n\n'
        '    def dialogs():\n')
    text = once(text,
        "if parent and sp and sap_pid(parent) == sp and read(title, parent) == 'Select Spreadsheet':",
        "if (parent and sp and sap_pid(parent) == sp and sap_pid(reserved) == sp"
        " and read(title, parent) == 'Select Spreadsheet'"
        " and belongs_to_window(handle,reserved,lambda h:owner(h,4))):")
    text = once(text, "                hits[handle] = parent",
        """                hits[handle] = parent
            elif not parent and sp and sap_pid(reserved)==sp:
                modal=owned_spreadsheet_parent(handle,reserved,lambda h:owner(h,4),
                    thread_pid,lambda h:read(title,h),visible,enabled,handles)
                if modal and sap_pid(modal)==sp:
                    hits[handle]=modal""")
    return encode(text,"utf-8")


def patch_ghopo_save(data):
    text = code_text(data,"utf-8")
    text = once(text,"def save_windows():",native_window_source()+"def save_windows():")
    text = once(text,"def save_windows():\n",
        'def save_windows():\n    reserved=reserved_window(os.environ.get("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"))\n')
    text = once(text, "def save_windows():\n",
        "def thread_pid(h):\n    p=W.DWORD(); t=pidof(h,C.byref(p)); return (t,p.value)\n\ndef save_windows():\n")
    text = once(text, "owner(h,4) and pid(owner(h,4))==pid(h)}",
        """pid(reserved)==pid(h) and (
            (owner(h,4) and pid(owner(h,4))==pid(h) and belongs_to_window(h,reserved,lambda w:owner(w,4))) or
            (not owner(h,4) and owned_spreadsheet_parent(h,reserved,lambda w:owner(w,4),
                thread_pid,lambda w:read(caption,w),visible,enabled,list_handles)))}""")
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


def patch_parallel_collector(data, parallel_sha, sap_sha):
    text=code_text(data,"utf-8")
    boundary="$all=[ordered]@{}"
    require(text.count(boundary)==1,"TB_PARALLEL_COLLECTOR_BOUNDARY")
    return encode(text.split(boundary)[0]+f"""$parallel=Get-PinnedFile (Join-Path $PSScriptRoot 'TbParallelCollector.py') '{parallel_sha}'
$null=Get-PinnedFile (Join-Path $PSScriptRoot 'settlement_koc4_parallel.py') '{sap_sha}'
$parallelPython=$env:SIG_ACTIVA_TB_PARALLEL_PYTHON
if(-not $parallelPython -or -not [IO.Path]::IsPathFullyQualified($parallelPython) -or
 [IO.Path]::GetFileName($parallelPython) -ine 'python.exe' -or -not (Test-Path -LiteralPath $parallelPython -PathType Leaf)){{
 throw 'TB parallel session runtime not available.'
}}
& $parallelPython -I -B $parallel.FullName $request.FullName $SapProfilePath $evidence.FullName $RunNonce $started $child
if($LASTEXITCODE -ne 0){{throw 'TB parallel collector failed. No workbook was submitted.'}}
return
""","utf-8")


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


def verify_ghopo_root(env):
    require(bool(env.get("SIG_ACTIVA_TB7000_GHOPO_ROOT")), "TB7000_GHOPO_CONFIG_MISSING")
    ghopo = ordinary_path(Path(env["SIG_ACTIVA_TB7000_GHOPO_ROOT"]), directory=True)
    for name, pin in GHOPO_PINS.items():
        # Verify the template by digest in place; do not copy it.
        read_pinned(ghopo / name, pin, 25_000_000)
    return ghopo



def patch_2000_single_cc(text):
    text=once(text,"If WScript.Arguments.Count<>3 Then WScript.Quit 13","If WScript.Arguments.Count<>4 Then WScript.Quit 13")
    start=text.index("outcome=0\n")
    end=text.index("If Not Home() Then",start)
    return text[:start]+'''outcome=0
Select Case WScript.Arguments(3)
 Case "ADUM": If Not Pull("SI2000_ADM","ADUM-" & prefix & "-native.tsv") Then outcome=20
 Case "PSR": If Not Pull("SI2000_PSR","PSR-" & prefix & "-native.tsv") Then outcome=21
 Case "DRV": If Not Pull("SI2000_DRV","DRV-" & prefix & "-native.tsv") Then outcome=22
 Case Else: WScript.Quit 13
End Select
'''+text[end:]

def patch_2000_m1_native(text):
    text=once(text,"    SnapshotTbBooks\n", '    TbExcelNativeHelper "snapshot", outPath\n')
    text=once(text,'    WaitAndCaptureExcel "TB", outPath, 120','    TbExcelNativeHelper "capture", outPath\n    TbCompleteM1Export outPath')
    return text+'''
Sub TbCompleteM1Export(outPath)
    Dim e, started
    Set e=CreateObject("WScript.Shell").Environment("PROCESS")
    If Not fso.FileExists(outPath) Then Fail "Validated TB output missing."
    started=Now
    Do
        If TbWaitBoundSession(session,e,2,False) Then
            If CStr(session.Info.Transaction)<>"S_PL0_86000028" Then Fail "Unexpected SAP transaction after TB capture."
            If session.Children.Count=1 Then Exit Sub
        End If
        If DateDiff("s",started,Now)>=15 Then Fail "SAP export dialog did not close after capture."
        WScript.Sleep 200
    Loop
End Sub

Sub TbExcelNativeHelper(mode,outPath)
    Dim shell,e,q,cmd,result,snapshot
    Set shell=CreateObject("WScript.Shell")
    Set e=shell.Environment("PROCESS")
    q=Chr(34)
    snapshot=fso.BuildPath(fso.GetParentFolderName(outPath),"excel-process-snapshot.json")
    cmd=q & e("TB_M1_EXCEL_HELPER_EXE") & q & " -NoProfile -NonInteractive -File " & q & e("TB_M1_EXCEL_HELPER") & q & " -Mode " & mode & " -SnapshotPath " & q & snapshot & q & " -OutputPath " & q & outPath & q
    result=shell.Run(cmd,0,True)
    If result<>0 Then Fail "Native Excel capture failed or was not uniquely verified."
End Sub
'''

def patch_2000_isolator(data):
    text=code_text(data)
    # Extend the already pinned Adib isolation transformation. Only exact TB calls change.
    text=patch_adib_isolator(text)
    # generated module needs its helper and exact replacement utility
    text=once(text,"import re\nBINDER =",inspect.getsource(once)+"\n"+inspect.getsource(patch_2000_m1_native)+"\nimport re\nBINDER =")
    text=once(text,"return patch_m1(vbs).replace(", "return patch_2000_m1_native(patch_m1(vbs)).replace(")
    return encode(text)

def patch_2000_wrapper(data, pins):
    text=code_text(data,"utf-8")
    a=text.index(" & $cscript '//nologo' '//T:460' $cc")
    b=text.index(" & $python $prepare $work $adib $yy $pp",a)
    replacement=""
    for name,pin in pins.items():
        replacement+=f" if((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot '{name}')).Hash.ToLowerInvariant() -cne '{pin}'){{throw 'TB2000 parallel helper pin mismatch.'}}\n"
    replacement+='''
 $run=Join-Path $raw 'run-financial-statement-readonly.vbs'
 & $python $capture $runtimePath $run
 if($LASTEXITCODE -ne 0){throw 'The pinned financial statement export could not be isolated.'}
 $parallelPython=$env:SIG_ACTIVA_TB_PARALLEL_PYTHON
 if(-not $parallelPython -or -not [IO.Path]::IsPathFullyQualified($parallelPython) -or [IO.Path]::GetFileName($parallelPython) -ine 'python.exe' -or -not (Test-Path -LiteralPath $parallelPython -PathType Leaf)){throw 'TB parallel runtime unavailable.'}
 & $parallelPython -I -B (Join-Path $PSScriptRoot 'TbParallelCollector.py') --tb2000 $RequestPath $SapProfilePath $work $raw (Join-Path $PSHOME 'pwsh.exe')
 if($LASTEXITCODE -ne 0){throw 'TB2000 parallel extraction failed. No output was submitted.'}
'''
    merged=(text[:a]+replacement+text[b:]).replace("$LASTEXITCODE","$global:LASTEXITCODE")
    return encode(merged,"utf-8")

M1_2000_WRAPPER = r'''
param([Parameter(Mandatory)][string]$Raw)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$ownedExcel=$null;$ownedBook=$null;$hostSaved=$false
$hostPath=Join-Path $Raw ('owned-blank-host-'+[guid]::NewGuid().ToString('N')+'.xlsx')
try{
 $ownedExcel=New-Object -ComObject Excel.Application
 if([int]$ownedExcel.Workbooks.Count -ne 0){throw 'Excel ownership not established.'}
 $ownedBook=$ownedExcel.Workbooks.Add()
 $ownedBook.SaveAs($hostPath,51)
 $hostSaved=$true
 $ownedExcel.Visible=$true
 $env:TB_M1_EXCEL_PATH=[string]$ownedBook.FullName
 $env:TB_M1_EXCEL_HWND=[string]$ownedExcel.Hwnd
 $env:TB_M1_EXCEL_HELPER=Join-Path $PSScriptRoot 'Capture-Tb7000Excel.ps1'
 $env:TB_M1_EXCEL_HELPER_EXE=Join-Path $PSHOME 'pwsh.exe'
 $env:SIG_ACTIVA_TB7000_PYTHON=$env:SIG_ACTIVA_TB2000_PYTHON
 $env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT='1'
 if($env:TB_M1_EXCEL_HWND -eq '0'){throw 'Excel host unavailable.'}
 & (Join-Path $env:WINDIR 'System32\cscript.exe') '//nologo' '//T:300' (Join-Path $Raw 'run-financial-statement-readonly.vbs') 2026 11 $Raw 'TB'
 if($LASTEXITCODE -ne 0){throw 'Scoped M1 capture failed.'}
}finally{
 if($null -ne $ownedBook){try{$ownedBook.Close($false)}catch{}}
 if($null -ne $ownedExcel -and [int]$ownedExcel.Workbooks.Count -eq 0){try{$ownedExcel.Quit()}catch{}}
 if($null -ne $ownedBook){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ownedBook)}
 if($null -ne $ownedExcel){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($ownedExcel)}
 if($hostSaved -and (Test-Path -LiteralPath $hostPath)){Remove-Item -LiteralPath $hostPath -Force}
}
'''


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
        staged[name] = encode(patch_2000_single_cc(patch_export(code_text(staged[name]), True)))
        name = "Isolate-Tb2000ExcelCapture.py"
        staged[name] = patch_2000_isolator(staged[name])
        staged[wrapper_name] = repin_wrapper(staged[wrapper_name], {n: digest(staged[n]) for n in NAMES_2000 if n != wrapper_name})
        extra={"Run-Tb2000NativeM1.ps1":encode(M1_2000_WRAPPER,"utf-8"),
               "Validate-Tb7000Live.py":read_pinned(native/"Validate-Tb7000Live.py",PINS["Validate-Tb7000Live.py"])}
        for name,path in (("TbParallelCollector.py",ROOT/"TbParallelCollector.py"),
                          ("settlement_koc4_parallel.py",ROOT.parent/"settlement"/"settlement_koc4_parallel.py"),
                          ("Capture-Tb7000Excel.ps1",ROOT/"Capture-Tb7000Excel.ps1")):
            extra[name]=ordinary_path(path).read_bytes()
        staged.update(extra)
        staged[wrapper_name]=patch_2000_wrapper(staged[wrapper_name],{n:digest(v) for n,v in extra.items()})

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
        staged[name] = encode(patch_m1_excel(patch_m1(code_text(staged[name]))))
        helper = ordinary_path(ROOT/"Capture-Tb7000Excel.ps1")
        staged[helper.name] = helper.read_bytes()
        require(0 < len(staged[helper.name]) <= 32_000, "TB_EXCEL_HELPER_SOURCE")
        name = "Tb7000-M1.ps1"
        staged[name] = encode(patch_m1_excel_wrapper(code_text(staged[name], "utf-8"), digest(staged[helper.name])), "utf-8")
        for name in ("Export-Tb7000CcNative.vbs", "Export-Tb7000ClinkerNative.vbs", "Export-Tb7000Fbl3nNative.vbs"):
            staged[name] = encode(patch_export(code_text(staged[name]), name == "Export-Tb7000CcNative.vbs"))
        name = "Gate-Tb7000CoalSession.vbs"
        staged[name] = encode(patch_coal_gate(code_text(staged[name])))
        ghopo = verify_ghopo_root(env)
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
        # Both new files are from the same signed OTA slot as the overlay.
        for name,path in (("TbParallelCollector.py",ROOT/"TbParallelCollector.py"),
                          ("settlement_koc4_parallel.py",ROOT.parent/"settlement"/"settlement_koc4_parallel.py")):
            source=ordinary_path(path)
            data=source.read_bytes()
            require(0<len(data)<=128_000,"TB_PARALLEL_SOURCE")
            compile(data,name,"exec")
            staged[name]=data
        coll=collector["collector"]
        staged[coll]=patch_parallel_collector(staged[coll],digest(staged["TbParallelCollector.py"]),
                                              digest(staged["settlement_koc4_parallel.py"]))
        collector["collectorSha256"]=digest(staged[coll])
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
    if sys.argv[1:] == ["--check-ghopo"]:
        try:
            verify_ghopo_root(os.environ)
        except (ValueError, OSError, KeyError, TypeError):
            print("TB7000_GHOPO_REJECTED", file=sys.stderr)
            return 1
        print("TB7000_GHOPO_READY")
        return 0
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
