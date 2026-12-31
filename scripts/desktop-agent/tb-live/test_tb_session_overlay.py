"""Offline TB session regressions. No real SAP/Excel; no private source fixtures."""
import hashlib
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("tb_overlay", ROOT/"Prepare-TbSessionOverlay.py")
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
PAR_SPEC=importlib.util.spec_from_file_location("tb_parallel",ROOT/"TbParallelCollector.py")
PAR=importlib.util.module_from_spec(PAR_SPEC)
PAR_SPEC.loader.exec_module(PAR)


class ParallelTests(unittest.TestCase):
    def test_fbl_final_cleanup_scope(self):
        helper=(ROOT/"Capture-Tb7000Excel.ps1").read_text(encoding="utf-8")
        body=helper.split("if($Mode -eq 'close-saved'){",1)[1].split("$ownedHwnd=0L",1)[0]
        self.assertIn("$expected.Contains($path)", body)
        self.assertIn("'DONE'", body)
        self.assertIn("'XML'", body)
        self.assertIn("if(-not $book.Saved)", body)
        self.assertIn("$book.Close($false)", body)
        self.assertIn("$pass -lt 4", body)
        self.assertNotIn(".Quit()", body)
        self.assertNotIn(".SaveAs(", body)
        import inspect
        self.assertIn('if "closed=1" in outcome.stdout: cleanup_done.add(target)', inspect.getsource(PAR.split_save))
        collector=(ROOT/"TbParallelCollector.py").read_text(encoding="utf-8")
        self.assertIn('"-Mode","close-saved","-SavedDirectory",str(dest)', collector)
        self.assertIn('TB_EXPORT_LANE_CLEANUP_WARNING', collector)

    def test_free_lane_takes_next_item_immediately(self):
        import threading
        started=threading.Event()
        next_started=threading.Event()
        trace=[];released=[]
        def run(task,lane):
            trace.append((task,lane))
            if task=="slow":
                started.set()
                if not next_started.wait(3):
                    raise AssertionError("free lane waited for slow lane")
            if task=="fast":
                self.assertTrue(started.wait(3))
            if task=="next":
                next_started.set()
        PAR.dynamic_tasks(run,["A","B"],released.append,["slow","fast","next"])
        self.assertIn(("next","B"),trace)
        self.assertCountEqual(released,["A","B"])

    def test_failed_task_stops_new_assignments(self):
        import threading
        failed=threading.Event()
        trace=[]
        def run(task,lane):
            trace.append(task)
            if task=="bad":
                failed.set()
                raise ValueError("bad")
            if task=="slow":
                self.assertTrue(failed.wait(3))
        with self.assertRaisesRegex(ValueError,"bad"):
            PAR.dynamic_tasks(run,["A","B"],lambda lane:None,["bad","slow","must-not-run"])
        self.assertNotIn("must-not-run",trace)

    def test_split_scope_and_mutual_exclusion_transforms(self):
        vbs = """fp=fso.BuildPath(dir,"FBL3N-68140005.XML")
 fn="FBL3N-" & gcode & ".XML"
 intent=fso.BuildPath(base,"FBL3N-" & gcode & ".save-ready")
 SetF "SO_BUDAT-LOW","01.11.2026"
 SetF "SO_BUDAT-HIGH","30.11.2026"
 If gcode="68140007" And LCase(Trim(CStr(b.Text)))="no items selected (see long text)" Then
  fso.BuildPath(base,"FBL3N-68140007-no-items.txt")
  stream.WriteLine "7000|2026-11-01|2026-11-30|68140007|ALL_ITEMS"
 End If
 Err.Clear
 e.Select
  If fso.FileExists(full) And Not s.Busy And s.Children.Count=1 Then ExportFbl=True:Exit Function
"""
        nonce="a"*32
        first=PAR.split_vbs(vbs,1,15,nonce);second=PAR.split_vbs(vbs,16,30,nonce)
        self.assertIn('SetF "SO_BUDAT-HIGH","15.11.2026"',first)
        self.assertIn('SetF "SO_BUDAT-LOW","16.11.2026"',second)
        self.assertIn("2026-11-01|2026-11-15",first)
        self.assertIn("2026-11-16|2026-11-30",second)
        self.assertIn(".export-permit",first)
        self.assertIn("FBL3N-68140005-01-15-aaaaaaaaaaaa.XML",first)
        self.assertIn("FBL3N-68140005-16-30-aaaaaaaaaaaa.XML",second)
        self.assertNotEqual(PAR.split_suffix(1,15,nonce),PAR.split_suffix(1,15,"b"*32))
        with self.assertRaisesRegex(ValueError,"TB_SPLIT_RANGE"):
            PAR.split_vbs(vbs,1,30,nonce)
        with self.assertRaisesRegex(ValueError,"TB_SPLIT_PATCH_MARKER"):
            PAR.split_vbs(vbs.replace("e.Select","e.Press"),1,15,nonce)

    def test_parallel_collector_patch_keeps_preflight_and_pin(self):
        data=b'$modulePreflight=1\\n$all=[ordered]@{}'
        actual=M.patch_parallel_collector(data,"a"*64,"b"*64).decode()
        self.assertIn("$modulePreflight=1",actual)
        self.assertIn("TbParallelCollector.py",actual)
        self.assertIn("a"*64,actual)
        self.assertIn("b"*64,actual)
        self.assertIn("No workbook was submitted",actual)

class OverlayTests(unittest.TestCase):
    def test_ghopo_startup_uses_all_six_stage_pins(self):
        from unittest.mock import patch
        self.assertEqual(len(M.GHOPO_PINS), 6)
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder).resolve()
            pins={name:hashlib.sha256(name.encode()).hexdigest() for name in M.GHOPO_PINS}
            env={"SIG_ACTIVA_TB7000_GHOPO_ROOT":str(root)}
            with patch.object(M,"GHOPO_PINS",pins):
                with self.assertRaises(ValueError):
                    M.verify_ghopo_root({})
                for name in pins:
                    (root/name).write_bytes(name.encode())
                self.assertEqual(M.verify_ghopo_root(env),root)
                for name in pins:
                    (root/name).write_bytes(b"bad")
                    with self.assertRaises(ValueError):
                        M.verify_ghopo_root(env)
                    (root/name).write_bytes(name.encode())
                absent=next(iter(pins))
                (root/absent).unlink()
                with self.assertRaises((ValueError,OSError)):
                    M.verify_ghopo_root(env)

    @unittest.skipUnless(os.name == "nt", "Windows PowerShell scope test")
    def test_m1_reused_excel_pid_requires_new_window_and_identity(self):
        path = ROOT/"Capture-Tb7000Excel.ps1"
        script = r"""
$t=$null;$e=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($env:TB_FIXTURE_HELPER,[ref]$t,[ref]$e)
if($e){exit 1}
foreach($name in @('Get-TbWorkbookIdentity','Test-TbNewWindow','Test-TbNewWorkbook')){
 $f=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 . ([scriptblock]::Create($f.Extent.Text))
}
$old=Get-TbWorkbookIdentity 5012 'existing.xlsx'
$new=Get-TbWorkbookIdentity 5012 'Worksheet in Basis'
if(!(Test-TbNewWindow 5012 99 @() @(12,13))){exit 2}
if(Test-TbNewWindow 5012 12 @() @(12,13)){exit 3}
if(Test-TbNewWindow 5012 99 @(5012) @(12,13)){exit 4}
if(!(Test-TbNewWorkbook $new @($old))){exit 5}
if(Test-TbNewWorkbook $old @($old)){exit 6}
if($new -eq (Get-TbWorkbookIdentity 5013 'Worksheet in Basis')){exit 7}
"""
        result=subprocess.run(["pwsh.exe","-NoProfile","-NonInteractive","-Command",script],
                              env={**os.environ,"TB_FIXTURE_HELPER":str(path)},capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stdout+result.stderr)

    def test_m1_excel_exact_owned_host(self):
        vbs = """Function ExcelHasOpenWorkbook()
    ExcelHasOpenWorkbook=False
End Function
If xl Is Nothing Then
        Set xl = GetObject(, "Excel.Application")
    End If
Set x=GetObject(, "Excel.Application")
If Not existingBooks.Exists(CStr(wb.FullName)) And IsTBWorkbook(wb) Then
                            If Not xl Is Nothing Then
                                If xl.Workbooks.Count = 0 Then xl.Quit
                            End If
Fail "Excel host not ready. Open Microsoft Excel and open TB7000_TEMPLATE_2026.xlsx inside Excel before starting the TB pull."
    SnapshotBooks
    WaitAndCaptureExcel "TB", outPath, 120
"""
        actual = M.patch_m1_excel(vbs)
        self.assertIn('GetObject(hostPath)', actual)
        self.assertIn('CStr(app.Hwnd) = hostHwnd', actual)
        self.assertIn('StrComp(CStr(book.FullName), hostPath, 1) = 0', actual)
        self.assertIn('For i = 1 To 40', actual)
        self.assertIn('WScript.Sleep 500', actual)
        self.assertIn('Set xl = tbOwnedExcel', actual)
        self.assertIn('Set x=tbOwnedExcel', actual)
        self.assertIn('Len(CStr(wb.Path)) = 0', actual)
        self.assertNotIn('GetObject(, "Excel.Application")', actual)
        self.assertNotIn('xl.Quit', actual)
        self.assertNotIn('Open Microsoft Excel', actual)
        wrapper = """@('TB_TEST_SID','TB_TEST_CLIENT','TB_TEST_USER')
$ownedBook=$null
try{
 $ownedExcel.Visible=$true
'//T:155'
  foreach($key in $scoped.Keys)
"""
        result = M.patch_m1_excel_wrapper(wrapper, "a"*64)
        self.assertIn("'owned-blank-host-'+$RunNonce+'.xlsx'", result)
        self.assertIn('Remove-Item -LiteralPath $hostPath', result)
        self.assertIn('$ownedBook.SaveAs($hostPath,51)', result)
        self.assertIn("$env:TB_M1_EXCEL_PATH=[string]$ownedBook.FullName", result)
        self.assertIn("$env:TB_M1_EXCEL_HWND=[string]$ownedExcel.Hwnd", result)
        self.assertIn("'//T:300'", result)
        self.assertIn('a'*64, result)
        self.assertIn('TbExcelNativeHelper "snapshot"', actual)
        self.assertIn('TbExcelNativeHelper "capture"', actual)
        self.assertIn('TbCompleteM1Export outPath', actual)
        self.assertIn('TB_EXPORT_WINDOW_CLOSED', actual)
        self.assertIn('session.Children.Count = 1', actual)
        self.assertNotIn('button.Press', actual)
        self.assertNotIn('DisplayAlerts', result)

    def test_exact_old_source_pin(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder).resolve()/"fixture.vbs"
            p.write_bytes(b"old")
            self.assertEqual(M.read_pinned(p,hashlib.sha256(b"old").hexdigest()),b"old")
            with self.assertRaisesRegex(ValueError,"TB_PIN_MISMATCH"):
                M.read_pinned(p,hashlib.sha256(b"new").hexdigest())

    def test_selector_transform_only(self):
        old = '''Option Explicit
Dim session, SapGuiAuto, application
Sub ConnectSap()
    ' old global chooser
End Sub
Sub WaitSapReady(timeoutSeconds)
    ' old busy wait
End Sub
If UCase(session.Info.Transaction) <> "SESSION_MANAGER" And UCase(session.Info.Transaction) <> "S000" Then Fail "home"
Sub FinancialProcedure()
    ' untouched financial procedure
End Sub
'''
        got = M.patch_m1(old)
        self.assertIn("Set session = TbBindSession(application,env)",got)
        self.assertIn("TbWaitBoundSession(session,env,timeoutSeconds,False)",got)
        self.assertIn('If Not TbHome(session) Then Fail "home"',got)
        self.assertIn("Sub FinancialProcedure()\n    ' untouched financial procedure\nEnd Sub",got)
        self.assertNotIn("old global chooser",got)
        with self.assertRaisesRegex(ValueError,"TB_PATCH_BLOCK"):
            M.patch_m1(old+"\nSub ConnectSap()\nEnd Sub\n")
        with self.assertRaisesRegex(ValueError,"TB_PATCH_BLOCK"):
            M.patch_m1(old.replace("ConnectSap()","Other()"))

    def test_window_id(self):
        self.assertEqual(M.reserved_window("12345"),12345)
        self.assertEqual(M.reserved_window("0xA5"),165)
        for raw in ("","0","0x0","-10","12 3","123a","999999999999999999999"):
            with self.subTest(raw=raw),self.assertRaises(ValueError):
                M.reserved_window(raw)

    def test_owner_chain_no_fallback(self):
        mapping={100:90,90:80,80:70,200:190,190:180,180:0,500:510,510:500}
        get_owner = mapping.get
        self.assertTrue(M.belongs_to_window(100,70,get_owner))
        self.assertTrue(M.belongs_to_window(100,90,get_owner))
        self.assertFalse(M.belongs_to_window(200,70,get_owner))
        self.assertFalse(M.belongs_to_window(500,70,get_owner))
        self.assertFalse(M.belongs_to_window(999,70,get_owner))
        self.assertFalse(M.belongs_to_window(70,70,get_owner))

    def test_ownerless_dialog_requires_exact_reserved_thread(self):
        owners={100:0,90:70,70:0,200:0,190:170,170:0}
        identities={100:(4,9),90:(4,9),70:(4,9),200:(5,9),190:(5,9),170:(5,9)}
        captions={90:"Select Spreadsheet",190:"Select Spreadsheet"}
        def check(handle=100, reserved=70, show=lambda h:True, enabled=lambda h:False):
            return M.owned_spreadsheet_parent(handle,reserved,owners.get,
                identities.get,lambda h:captions.get(h,""),show,enabled,lambda:list(owners))
        self.assertEqual(check(),90)
        self.assertIsNone(check(200,70))
        self.assertIsNone(check(100,170))
        self.assertIsNone(check(enabled=lambda h:True))
        self.assertIsNone(check(show=lambda h:h!=90))
        owners[100]=170
        self.assertIsNone(check())
        owners[100]=0
        identities[100]=(4,10)
        self.assertIsNone(check())
        identities[100]=(4,9)
        owners[91]=70;identities[91]=(4,9);captions[91]="Select Spreadsheet"
        self.assertIsNone(check())
        del owners[91]
        captions[90]="Security Warning"
        self.assertIsNone(check())

    def test_m1_report_execute_guard(self):
        source = """Sub ConnectSap()
End Sub
Sub WaitSapReady(timeoutSeconds)
End Sub
Sub Report()
    session.findById("wnd[1]/tbar[0]/btn[8]").press
    WaitSapReady 20
    session.findById("wnd[0]/tbar[1]/btn[8]").press
    WaitSapReady 120
End Sub
"""
        got=M.patch_m1(source)
        self.assertEqual(got.count("WaitSapReady 30"),2)
        self.assertIn('WaitSapReady 30\n    session.findById("wnd[0]/tbar[1]/btn[8]").press',got)

    def test_signed_preflight_uses_same_binder(self):
        self.assertTrue((ROOT/"Test-TbSessionBinding.vbs").read_text("ascii").rstrip().endswith(M.BINDER))


VBS = r'''
Option Explicit
Class FakeInfo
 Public SystemName, Client, User, Transaction
End Class
Class FakeChildren
 Public Count
End Class
Class FakeWindow
 Public Handle
End Class
Class FakeSession
 Public Id, Info, Children, Wnd, BusyFor, Calls, ForeverBusy
 Public Property Get Busy()
  Calls=Calls+1
  Busy=ForeverBusy Or Calls<=BusyFor
 End Property
 Public Function FindById(path,raise)
  Set FindById=Nothing
  If path="wnd[0]" Then Set FindById=Wnd
 End Function
End Class
Class FakeEngine
 Public Target, Calls, Expected, Missing
 Public Function FindById(path,raise)
  Calls=Calls+1
  If path<>Expected Then WScript.Quit 90
  Set FindById=Nothing
  If Not Missing Then Set FindById=Target
 End Function
End Class
Sub Assert(ok, code)
 If Not ok Then
  WScript.Echo "FAILED " & code
  WScript.Quit 1
 End If
End Sub
Dim e,s,w,c,i,env,got,id
Set e=New FakeEngine
Set s=New FakeSession
Set w=New FakeWindow
Set c=New FakeChildren
Set i=New FakeInfo
Set env=CreateObject("Scripting.Dictionary")
id="/app/con[4]/ses[8]"
env("SIG_ACTIVA_SAP_SESSION_ID")=id
env("TB_TEST_SID")="ABC"
env("TB_TEST_CLIENT")="123"
env("TB_TEST_USER")="SYNTHETIC"
env("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE")="999"
s.Id=id
Set s.Info=i
Set s.Children=c
Set s.Wnd=w
s.Calls=0:s.BusyFor=1:s.ForeverBusy=False
i.SystemName="ABC":i.Client="123":i.User="SYNTHETIC":i.Transaction="SMEN"
c.Count=1:w.Handle="999"
Set e.Target=s
e.Calls=0:e.Expected=id:e.Missing=False
Set got=TbBindSession(e,env)
Assert Not got Is Nothing,"reserved session ready"
Assert e.Calls=1,"exact one lookup"
Assert s.Calls>=2,"bounded busy wait"
Assert TbHome(s),"SMEN home alias"
e.Missing=True
Set got=TbBindSession(e,env)
Assert got Is Nothing,"missing session"
e.Missing=False:s.Id="/app/con[4]/ses[1]"
Set got=TbBindSession(e,env)
Assert got Is Nothing,"wrong exact id even same profile"
s.Id=id:i.User="WRONG"
Set got=TbBindSession(e,env)
Assert got Is Nothing,"wrong profile"
i.User="SYNTHETIC":c.Count=2
Set got=TbBindSession(e,env)
Assert got Is Nothing,"unexpected modal"
c.Count=1:w.Handle="1000"
Set got=TbBindSession(e,env)
Assert got Is Nothing,"changed reserved HWND"
w.Handle="999":s.ForeverBusy=True
Assert Not TbWaitBoundSession(s,env,0,True),"busy timeout"
s.ForeverBusy=False:i.Transaction="FBL3N"
Assert Not TbHome(s),"nonhome preserved"
env("SIG_ACTIVA_SAP_SESSION_ID")="/app/con[4]/ses[8]/wnd[0]"
Set got=TbBindSession(e,env)
Assert got Is Nothing,"reject window id"
WScript.Echo "TB_FAKE_SAP_BINDING_PASS"
WScript.Quit 0
'''


@unittest.skipUnless(os.name=="nt", "Windows Script Host required for fake COM test")
class VbsBindingTests(unittest.TestCase):
    def test_fake_com_binding(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder)/"fake-session.vbs"
            p.write_text(VBS+"\n"+M.BINDER+"\n",encoding="ascii")
            cscript=Path(os.environ["WINDIR"])/"System32"/"cscript.exe"
            result=subprocess.run([str(cscript),"//nologo","//T:15",str(p)],
                                  capture_output=True,text=True,timeout=25)
            self.assertEqual(result.returncode,0,result.stdout+result.stderr)
            self.assertIn("TB_FAKE_SAP_BINDING_PASS",result.stdout)



class Tb2000ParallelTests(unittest.TestCase):
    def test_fixed_scope_dynamic_queue(self):
        self.assertEqual(PAR.TASKS_2000,("M1","ADUM","PSR","DRV"))
        body=(ROOT/"TbParallelCollector.py").read_text("utf-8")
        self.assertIn('release,TASKS_2000)',body)
        self.assertIn('("2000",2026,11)',body)
        self.assertIn('TB2000_SOURCE_SET',body)

    def test_single_cc_scope_transform_rejects_unknown(self):
        before='If WScript.Arguments.Count<>3 Then WScript.Quit 13\noutcome=0\nold sequential block\nIf Not Home() Then'
        result=M.patch_2000_single_cc(before)
        self.assertIn('WScript.Arguments.Count<>4',result)
        for k,group in (("ADUM","SI2000_ADM"),("PSR","SI2000_PSR"),("DRV","SI2000_DRV")):
            self.assertIn(f'Case "{k}": If Not Pull("{group}"',result)
        self.assertIn('Case Else: WScript.Quit 13',result)
        self.assertNotIn("old sequential block",result)

    def test_routing_both_actual_companies_not_revision(self):
        worker=(ROOT.parent/"Run-DesktopAgent.ps1").read_text("utf-8")
        predicate=next(line for line in worker.splitlines() if "$tbManagedClaim=$nextKind" in line)
        self.assertIn("$nextTbCompany -ceq '2000'",predicate)
        self.assertIn("$nextTbCompany -ceq '7000'",predicate)
        self.assertIn("-not $nextTbIsRevision",predicate)
        self.assertIn("[string]$tb.companyCode -cne $nextTbCompany",worker)
        self.assertIn("Test-SharedSapLease $sharedLease",worker)

    def test_new_excel_placeholder_is_not_an_owned_book(self):
        text=(ROOT/"Capture-Tb7000Excel.ps1").read_text("utf-8")
        self.assertIn("$null -eq $parent -and [TbExcelNative]::Pid($h) -eq $p",text)
        self.assertIn("$unboundHandles.Add($h)",text)
        self.assertIn("$prior -notin @([TbExcelNative]::Sheets())",text)
        self.assertIn("TB_EXCEL_EXISTING_BOOK_CHANGED",text)
        self.assertIn("$confirmed.Close($false)",text)
        self.assertNotIn("$priorBook.Close",text)
        self.assertIn("RAW_FISCAL_VALIDATED",text)


if __name__=="__main__":
    unittest.main(verbosity=2)
