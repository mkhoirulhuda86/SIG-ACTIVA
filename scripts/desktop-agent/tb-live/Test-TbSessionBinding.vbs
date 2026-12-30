Option Explicit
Dim env,g,a,s,handle
On Error Resume Next
Set env=CreateObject("WScript.Shell").Environment("PROCESS")
Err.Clear
Set g=GetObject("SAPGUI")
If Err.Number<>0 Or g Is Nothing Then WScript.Quit 75
Set a=g.GetScriptingEngine
If Err.Number<>0 Or a Is Nothing Then WScript.Quit 75
Set s=TbBindSession(a,env)
If s Is Nothing Then WScript.Quit 75
If Not TbHome(s) Then WScript.Quit 75
If WScript.Arguments.Count>0 Then
 If WScript.Arguments.Count<>1 Or WScript.Arguments(0)<>"--capture-window" Then WScript.Quit 75
 handle=TbWindowHandle(s)
 If Len(handle)=0 Then WScript.Quit 75
 WScript.Echo handle
End If
WScript.Quit 0

' Shared TB session binding; no transaction, no CreateSession, no fallback.
Function TbValidSessionId(ByVal id)
 Dim re
 Set re=New RegExp
 re.Pattern="^/app/con\[[0-9]+\]/ses\[[0-9]+\]$"
 TbValidSessionId=re.Test(id)
End Function

Function TbSessionIdentity(ByVal s, ByVal env)
 On Error Resume Next
 TbSessionIdentity=False
 Err.Clear
 If s Is Nothing Then Exit Function
 If Len(env("TB_TEST_SID"))<>3 Or Len(env("TB_TEST_CLIENT"))<>3 Or Len(env("TB_TEST_USER"))=0 Then Exit Function
 If Not TbValidSessionId(env("SIG_ACTIVA_SAP_SESSION_ID")) Then Exit Function
 If CStr(s.Id)<>env("SIG_ACTIVA_SAP_SESSION_ID") Then Exit Function
 If Err.Number<>0 Then Exit Function
 If UCase(CStr(s.Info.SystemName))<>UCase(env("TB_TEST_SID")) Then Exit Function
 If Err.Number<>0 Then Exit Function
 If CStr(s.Info.Client)<>env("TB_TEST_CLIENT") Then Exit Function
 If Err.Number<>0 Then Exit Function
 If UCase(CStr(s.Info.User))<>UCase(env("TB_TEST_USER")) Then Exit Function
 If Err.Number<>0 Then Exit Function
 If Len(CStr(s.Info.Transaction))=0 Then Exit Function
 If Err.Number<>0 Then Exit Function
 If Len(env("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE"))>0 Then
  If TbWindowHandle(s)<>env("SIG_ACTIVA_TB_SAP_WINDOW_HANDLE") Then Exit Function
 End If
 If Err.Number=0 Then TbSessionIdentity=True
End Function

Function TbWaitBoundSession(ByVal s, ByVal env, ByVal seconds, ByVal singleWindow)
 On Error Resume Next
 Dim started, wnd
 TbWaitBoundSession=False
 If s Is Nothing Then Exit Function
 started=Now
 Do
  Err.Clear
  If CStr(s.Id)<>env("SIG_ACTIVA_SAP_SESSION_ID") Or Err.Number<>0 Then Exit Function
  If Not s.Busy Then
   If Err.Number<>0 Or Not TbSessionIdentity(s,env) Then Exit Function
   If singleWindow Then
    If s.Children.Count<>1 Or Err.Number<>0 Then Exit Function
    Set wnd=s.FindById("wnd[0]",False)
    If Err.Number<>0 Or wnd Is Nothing Then Exit Function
   End If
   TbWaitBoundSession=True
   Exit Function
  End If
  If Err.Number<>0 Or DateDiff("s",started,Now)>=seconds Then Exit Function
  WScript.Sleep 200
 Loop
End Function

Function TbHome(ByVal s)
 On Error Resume Next
 TbHome=False
 Err.Clear
 Select Case UCase(CStr(s.Info.Transaction))
 Case "SESSION_MANAGER","SMEN","S000"
  If Err.Number=0 Then TbHome=True
 End Select
End Function

Function TbBindSession(ByVal app, ByVal env)
 On Error Resume Next
 Dim id, s
 Set TbBindSession=Nothing
 id=env("SIG_ACTIVA_SAP_SESSION_ID")
 If Not TbValidSessionId(id) Then Exit Function
 Err.Clear
 Set s=Nothing
 Set s=app.FindById(id,False)
 If Err.Number<>0 Or s Is Nothing Then Exit Function
 If Not TbWaitBoundSession(s,env,8,True) Then Exit Function
 Set TbBindSession=s
End Function

' Bind the native Save As owner chain to the same reserved SAP window.
Function TbWindowHandle(ByVal s)
 On Error Resume Next
 Dim wnd,raw,re
 TbWindowHandle=""
 Err.Clear
 Set wnd=s.FindById("wnd[0]",False)
 If Err.Number<>0 Or wnd Is Nothing Then Exit Function
 raw=Trim(CStr(wnd.Handle))
 If Err.Number<>0 Then Exit Function
 Set re=New RegExp
 re.Pattern="^(0[xX][0-9a-fA-F]{1,16}|[1-9][0-9]{0,19})$"
 If re.Test(raw) Then TbWindowHandle=raw
End Function
