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


class OverlayTests(unittest.TestCase):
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


if __name__=="__main__":
    unittest.main(verbosity=2)
