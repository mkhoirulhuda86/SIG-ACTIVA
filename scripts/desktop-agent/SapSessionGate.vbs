Option Explicit
Dim env, profile, sid, client, usr, canOpen, loops, a, g, c, s, w, t, n, i, opened, state
Set env = CreateObject("WScript.Shell").Environment("PROCESS")
profile = env("SIG_GATE_PROFILE")
sid = UCase(env("SIG_GATE_SID"))
client = env("SIG_GATE_CLIENT")
usr = UCase(env("SIG_GATE_USER"))
canOpen = env("SIG_GATE_OPEN") = "1"
If Len(profile) = 0 Or Len(sid) <> 3 Or Len(client) <> 3 Or Len(usr) = 0 Then WScript.Quit 90
If Not IsNumeric(env("SIG_GATE_WAIT")) Then WScript.Quit 90
loops = CLng(env("SIG_GATE_WAIT")) * 4
If loops < 20 Or loops > 720 Then WScript.Quit 90
If Not canOpen Then loops = 1
opened = False
For i = 1 To loops
  state = CheckSession()
  Select Case state
    Case "SAP_READY": Finish state, 0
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
  n = a.Children.Count
  If Err.Number <> 0 Then Exit Function
  If n = 0 Then
    CheckSession = "SAP_NO_CONNECTION"
    Exit Function
  End If
  If n <> 1 Then
    CheckSession = "SAP_MULTIPLE_SESSIONS"
    Exit Function
  End If
  CheckSession = "SAP_STATE_UNKNOWN"
  Set c = a.Children(0)
  If Err.Number <> 0 Then Exit Function
  n = c.Children.Count
  If Err.Number <> 0 Then Exit Function
  If n = 0 Then
    CheckSession = "SAP_NO_SESSION"
    Exit Function
  End If
  If n <> 1 Then
    CheckSession = "SAP_MULTIPLE_SESSIONS"
    Exit Function
  End If
  Set s = c.Children(0)
  If Err.Number <> 0 Then Exit Function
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

Sub Finish(ByVal label, ByVal code)
 WScript.Echo label
 WScript.Quit code
End Sub
