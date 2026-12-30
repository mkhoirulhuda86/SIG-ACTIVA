Option Explicit
Dim env, profile, sid, client, usr, canOpen, loops, a, g, c, s, w, t, n, i, opened, state, prefillUser
Set env = CreateObject("WScript.Shell").Environment("PROCESS")
profile = env("SIG_GATE_PROFILE")
sid = UCase(env("SIG_GATE_SID"))
client = env("SIG_GATE_CLIENT")
usr = UCase(env("SIG_GATE_USER"))
canOpen = env("SIG_GATE_OPEN") = "1"
prefillUser = canOpen And env("SIG_GATE_PREFILL_USER") = "1"
If Len(profile) = 0 Or Len(sid) <> 3 Or Len(client) <> 3 Or Len(usr) = 0 Then WScript.Quit 90
If Not IsNumeric(env("SIG_GATE_WAIT")) Then WScript.Quit 90
loops = CLng(env("SIG_GATE_WAIT")) * 4
If loops < 20 Or loops > 720 Then WScript.Quit 90
If Not canOpen Then loops = 1
opened = False
For i = 1 To loops
  state = CheckSession()
  Select Case state
    Case "SAP_READY"
      If Not canOpen And env("SIG_GATE_STAY") = "1" Then
        state = StayOnline()
        If state = "SAP_STAY_OK" Then Finish state, 0
        Finish state, 2
      End If
      Finish state, 0
    Case "SAP_LOGIN_REQUIRED"
      If prefillUser Then Finish PrefillVerifiedLogin(), 1
    Case "SAP_MULTIPLE_SESSIONS", "SAP_WRONG_TARGET", "SAP_SESSION_BLOCKED": Finish state, 2
    Case "SAP_NO_CONNECTION"
      If canOpen And Not opened Then
        opened = True
        On Error Resume Next
        Err.Clear
        Set c = a.OpenConnection(profile, True, True)
        If Err.Number <> 0 Then Finish "SAP_OPEN_FAILED", 2
        On Error GoTo 0
      End If
  End Select
  If i < loops Then WScript.Sleep 250
Next
If state = "SAP_NO_CONNECTION" Then state = "SAP_NO_SESSION"
Finish state, 1

Function CheckSession()
  On Error Resume Next
  CheckSession = "SAP_LOGON_UNAVAILABLE"
  Set g = Nothing
  Set g = GetObject("SAPGUI")
  If g Is Nothing Then Exit Function
  Err.Clear
  CheckSession = "SAP_SCRIPTING_UNAVAILABLE"
  Set a = Nothing
  Set a = g.GetScriptingEngine
  If Err.Number <> 0 Or a Is Nothing Then Exit Function
  Dim selected
  If env("SIG_GATE_STAY") <> "1" Then
    selected=SharedReadiness(a)
    ' Only the original, strict single-session path may prefill/submit login.
    If selected<>"SAP_LOGIN_REQUIRED" Then CheckSession=selected: Exit Function
  End If
  selected = SelectSoleSapSession(a, c, s)
  If selected <> "SAP_SESSION_FOUND" Then
    CheckSession = selected
    Exit Function
  End If
  CheckSession = "SAP_NOT_IDLE"
  If s.Busy Then Exit Function
  If Err.Number <> 0 Then Exit Function
  CheckSession = "SAP_STATE_UNKNOWN"
  If s.Children.Count <> 1 Then
    CheckSession = "SAP_SESSION_BLOCKED"
    Exit Function
  End If
  If Err.Number <> 0 Then Exit Function
  Set w = s.FindById("wnd[0]/usr/txtRSYST-BNAME", False)
  If Err.Number <> 0 Then Exit Function
  If Not w Is Nothing Or Len(s.Info.User) = 0 Then
    CheckSession = "SAP_LOGIN_REQUIRED"
    Exit Function
  End If
  If Err.Number <> 0 Then Exit Function
  If UCase(s.Info.SystemName) <> sid Or s.Info.Client <> client Or UCase(s.Info.User) <> usr Then
    CheckSession = "SAP_WRONG_TARGET"
    Exit Function
  End If
  If Err.Number <> 0 Then Exit Function
  t = UCase(s.Info.Transaction)
  If Err.Number <> 0 Then Exit Function
  Select Case t
    Case "SESSION_MANAGER", "SMEN": CheckSession = "SAP_READY"
    Case Else: CheckSession = "SAP_NOT_IDLE"
  End Select
End Function


' Read-only readiness, independent of the current transaction. No window is
' created by a heartbeat; the worker acquires a specific session before claim.
Function SharedReadiness(ByVal app)
  On Error Resume Next
  Dim conn, sess, active, id, activeId, count, i, verified, blocked, wrong, login, x, flagCount, flagId, flag
  SharedReadiness = "SAP_STATE_UNKNOWN"
  Err.Clear
  count = app.Children.Count
  If Err.Number <> 0 Then Exit Function
  If count = 0 Then SharedReadiness = "SAP_NO_CONNECTION": Exit Function
  ' Match the tested Settlement connection boundary.
  If count <> 1 Then SharedReadiness = "SAP_MULTIPLE_SESSIONS": Exit Function
  Set conn = app.Children(0)
  If Err.Number <> 0 Or conn Is Nothing Then Exit Function
  count = conn.Children.Count
  If Err.Number <> 0 Then Exit Function
  If count = 0 Then SharedReadiness = "SAP_NO_SESSION": Exit Function
  activeId = ""
  Err.Clear
  Set active = app.ActiveSession
  If Err.Number = 0 Then
    If Not active Is Nothing Then
      activeId = CStr(active.Id)
      If Err.Number <> 0 Or Len(activeId) = 0 Then Exit Function
    End If
  End If
  Err.Clear
  verified=0: blocked=0: wrong=0: login=0: flagCount=0: flagId=""
  For i=0 To count-1
    Err.Clear
    Set sess=conn.Children(CLng(i))
    If Err.Number <> 0 Or sess Is Nothing Then Exit Function
    id=CStr(sess.Id)
    If Err.Number <> 0 Or Len(id)=0 Then Exit Function
    x=InspectReadySession(sess)
    If count=1 Or (Len(activeId)>0 And id=activeId) Then SharedReadiness=x: Exit Function
    If x="SAP_READY" Then verified=verified+1
    If x="SAP_SESSION_BLOCKED" Or x="SAP_NOT_IDLE" Then blocked=blocked+1
    If x="SAP_WRONG_TARGET" Then wrong=wrong+1
    If x="SAP_LOGIN_REQUIRED" Then login=login+1
    ' IsActive is meaningful only if all flags can be read; otherwise a
    ' matching idle source is eligible solely to create a separate executor.
    Err.Clear
    flag=False
    If Not sess.Busy Then flag=CBool(sess.IsActive)
    If Err.Number=0 And Not sess.Busy Then
      flagCount=flagCount+1
      If flag Then
        If Len(flagId)=0 Then flagId=id Else flagId="AMBIGUOUS"
      End If
    End If
  Next
  If Len(activeId)>0 Then Exit Function
  If flagCount=count And Len(flagId)>0 And flagId<>"AMBIGUOUS" Then
    For i=0 To count-1
      Err.Clear
      Set sess=conn.Children(CLng(i))
      If Err.Number<>0 Or sess Is Nothing Then Exit Function
      If CStr(sess.Id)=flagId Then SharedReadiness=InspectReadySession(sess): Exit Function
    Next
    Exit Function
  End If
  If verified>0 Then SharedReadiness="SAP_READY": Exit Function
  If blocked>0 Then SharedReadiness="SAP_SESSION_BLOCKED": Exit Function
  If wrong>0 Then SharedReadiness="SAP_WRONG_TARGET": Exit Function
  If login>0 Then SharedReadiness="SAP_SESSION_BLOCKED"
End Function

Function InspectReadySession(ByVal sess)
  On Error Resume Next
  Dim field, identity, transaction
  InspectReadySession="SAP_STATE_UNKNOWN"
  Err.Clear
  If sess.Busy Then InspectReadySession="SAP_NOT_IDLE": Exit Function
  If Err.Number<>0 Then Exit Function
  If sess.Children.Count<>1 Then InspectReadySession="SAP_SESSION_BLOCKED": Exit Function
  If Err.Number<>0 Then Exit Function
  Set field=sess.FindById("wnd[0]/usr/txtRSYST-BNAME",False)
  If Err.Number<>0 Then Exit Function
  Set identity=sess.Info
  If Err.Number<>0 Or identity Is Nothing Then Exit Function
  If Not field Is Nothing Or Len(identity.User)=0 Then InspectReadySession="SAP_LOGIN_REQUIRED": Exit Function
  If Err.Number<>0 Then Exit Function
  If UCase(identity.SystemName)<>sid Or identity.Client<>client Or UCase(identity.User)<>usr Then InspectReadySession="SAP_WRONG_TARGET": Exit Function
  If Err.Number<>0 Then Exit Function
  transaction=CStr(identity.Transaction)
  If Err.Number<>0 Or Len(transaction)=0 Then Exit Function
  InspectReadySession="SAP_READY"
End Function

Function StayOnline()
  Dim fs, folder, txn
  On Error Resume Next
  StayOnline = "SAP_STAY_DISABLED"
  Set fs = CreateObject("Scripting.FileSystemObject")
  folder = fs.GetParentFolderName(WScript.ScriptFullName)
  If Err.Number <> 0 Then Exit Function
  If Not fs.FileExists(fs.BuildPath(folder, "stay-online.flag")) Then Exit Function
  If fs.FileExists(fs.BuildPath(folder, "pause-agent.flag")) Then Exit Function
  If Err.Number <> 0 Then Exit Function
  StayOnline = "SAP_NOT_IDLE"
  If s.Busy Or s.Children.Count <> 1 Then Exit Function
  txn = UCase(s.Info.Transaction)
  If Err.Number <> 0 Or (txn <> "SESSION_MANAGER" And txn <> "SMEN") Then Exit Function
  StayOnline = "SAP_STAY_RETURN_FAILED"
  s.StartTransaction "FBL3N"
  If Err.Number <> 0 Then Exit Function
  If s.Busy Or s.Children.Count <> 1 Then Exit Function
  If Err.Number <> 0 Or UCase(s.Info.Transaction) <> "FBL3N" Then Exit Function
  s.EndTransaction
  If Err.Number <> 0 Then Exit Function
  If s.Busy Or s.Children.Count <> 1 Then Exit Function
  txn = UCase(s.Info.Transaction)
  If Err.Number = 0 And (txn = "SESSION_MANAGER" Or txn = "SMEN") Then StayOnline = "SAP_STAY_OK"
End Function

Function PrefillVerifiedLogin()
  Dim target, userField, passwordField, clientField, actualUser
  On Error Resume Next
  PrefillVerifiedLogin = "SAP_LOGIN_REQUIRED"
  Err.Clear
  target = Trim(c.Description)
  If Err.Number <> 0 Or StrComp(target, Trim(profile), vbTextCompare) <> 0 Then Exit Function
  If UCase(s.Info.SystemName) <> sid Or Err.Number <> 0 Then Exit Function
  Set userField = s.FindById("wnd[0]/usr/txtRSYST-BNAME", False)
  Set passwordField = s.FindById("wnd[0]/usr/pwdRSYST-BCODE", False)
  Set clientField = s.FindById("wnd[0]/usr/txtRSYST-MANDT", False)
  If Err.Number <> 0 Then Exit Function
  If userField Is Nothing Or passwordField Is Nothing Or clientField Is Nothing Then Exit Function
  If CStr(clientField.Text) <> client Or Err.Number <> 0 Then Exit Function
  If Not userField.Changeable Or Err.Number <> 0 Then Exit Function
  actualUser = UCase(Trim(userField.Text))
  If Err.Number <> 0 Then Exit Function
  If Len(actualUser) <> 0 And actualUser <> usr Then Exit Function
  If Len(actualUser) = 0 Then userField.Text = usr
  If Err.Number = 0 And UCase(Trim(userField.Text)) = usr Then PrefillVerifiedLogin = "SAP_LOGIN_USER_PREFILLED"
End Function

Sub Finish(ByVal label, ByVal code)
 WScript.Echo label
 WScript.Quit code
End Sub

Function SelectSoleSapSession(ByVal app, ByRef conn, ByRef sess)
  On Error Resume Next
  Dim idx, n, m, total, candidate
  SelectSoleSapSession = "SAP_STATE_UNKNOWN"
  Set conn = Nothing
  Set sess = Nothing
  Err.Clear
  n = app.Children.Count
  If Err.Number <> 0 Then Exit Function
  If n = 0 Then
    SelectSoleSapSession = "SAP_NO_CONNECTION"
    Exit Function
  End If
  total = 0
  For idx = 0 To n - 1
    Set candidate = app.Children(CLng(idx))
    If Err.Number <> 0 Then Exit Function
    m = candidate.Children.Count
    If Err.Number <> 0 Then Exit Function
    If m > 1 Or (m = 1 And total = 1) Then
      SelectSoleSapSession = "SAP_MULTIPLE_SESSIONS"
      Exit Function
    End If
    If m = 1 Then
      total = 1
      Set conn = candidate
      Set sess = candidate.Children(0)
      If Err.Number <> 0 Or sess Is Nothing Then Exit Function
    End If
  Next
  If total = 0 Then
    SelectSoleSapSession = "SAP_NO_SESSION"
    Exit Function
  End If
  SelectSoleSapSession = "SAP_SESSION_FOUND"
End Function
