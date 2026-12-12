Option Explicit
Dim g,a,c,s,x,i,j,n,env,m,w
Set env=CreateObject("WScript.Shell").Environment("PROCESS")
Set g=GetObject("SAPGUI")
Set a=g.GetScriptingEngine
n=0
For i=0 To a.Children.Count-1
 Set c=a.Children(CLng(i))
 For j=0 To c.Children.Count-1
  Set x=c.Children(CLng(j))
  n=n+1
  If UCase(x.Info.SystemName)=UCase(env("TB_TEST_SID")) And x.Info.Client=env("TB_TEST_CLIENT") And UCase(x.Info.User)=UCase(env("TB_TEST_USER")) Then Set s=x
 Next
Next
If n<>1 Or Not IsObject(s) Then WScript.Quit 10
Dim dir,fso,yy,pp,prefix
If s.Busy Or s.Children.Count<>1 Then WScript.Quit 11
If s.Info.Transaction<>"SESSION_MANAGER" Then WScript.Quit 12
If WScript.Arguments.Count<>3 Then WScript.Quit 13
dir=WScript.Arguments(0): yy=WScript.Arguments(1): pp=WScript.Arguments(2)
If Len(yy)<>4 Or Not IsNumeric(yy) Or Not IsNumeric(pp) Then WScript.Quit 14
If CInt(yy)<2000 Or CInt(yy)>2100 Or CInt(pp)<1 Or CInt(pp)>12 Then WScript.Quit 14
prefix=yy & Right("0" & pp,2)
Set fso=CreateObject("Scripting.FileSystemObject")
If Not fso.FolderExists(dir) Then WScript.Quit 15
Dim outcome
outcome=0
If Not Pull("SI2000_ADM","ADUM-" & prefix & "-native.tsv") Then outcome=20
If outcome=0 Then
 If Not Pull("SI2000_PSR","PSR-" & prefix & "-native.tsv") Then outcome=21
End If
If outcome=0 Then
 If Not Pull("SI2000_DRV","DRV-" & prefix & "-native.tsv") Then outcome=22
End If
If Not Home() Then WScript.Echo "EASY_ACCESS_NOT_CONFIRMED":WScript.Quit 30
WScript.Echo "SAP_RESTORED_EASY_ACCESS"
WScript.Quit outcome

Function Ready(maxSeconds)
 Dim start
 start=Now
 Ready=False
 Do
  If Not s.Busy Then Ready=True:Exit Function
  WScript.Sleep 250
  If DateDiff("s",start,Now)>=maxSeconds Then Exit Function
 Loop
End Function

Function Home()
 Home=False
 If Not Ready(10) Then Exit Function
 If s.Children.Count<>1 Then Exit Function
 If s.Info.Transaction="SESSION_MANAGER" Then Home=True:Exit Function
 If s.Info.Transaction<>"S_ALR_87013611" Then Exit Function
 s.FindById("wnd[0]/tbar[0]/okcd").Text="/n"
 s.FindById("wnd[0]").SendVKey 0
 If Ready(10) Then
  If s.Children.Count=1 And s.Info.Transaction="SESSION_MANAGER" Then Home=True
 End If
End Function

Function Pull(groupName,filename)
 Dim menu, radio, openBtn, fld, filePath, ctl
 Pull=False
 filePath=fso.BuildPath(dir,filename)
 If fso.FileExists(filePath) Or Not Ready(10) Or s.Children.Count<>1 Then Exit Function
 If s.Info.Transaction<>"S_ALR_87013611" And s.Info.Transaction<>"SESSION_MANAGER" Then Exit Function
 WScript.Echo "START_CC=" & groupName
 s.FindById("wnd[0]/tbar[0]/okcd").Text="/nS_ALR_87013611"
 s.FindById("wnd[0]").SendVKey 0
 If Not Ready(30) Or s.Children.Count<>1 Then Exit Function
 s.FindById("wnd[0]/usr/ctxt$1KOKRE").Text="SGG"
 s.FindById("wnd[0]/usr/txt$1GJAHR").Text=CStr(yy)
 s.FindById("wnd[0]/usr/ctxt$1PERIV").Text=CStr(CInt(pp))
 s.FindById("wnd[0]/usr/ctxt$1PERIB").Text=CStr(CInt(pp))
 s.FindById("wnd[0]/usr/ctxt$1KOSET").Text=groupName
 If Trim(s.FindById("wnd[0]/usr/ctxt$1KOSET").Text)<>groupName Then Exit Function
 s.FindById("wnd[0]/tbar[1]/btn[8]").Press
 If Not Ready(120) Or s.Children.Count<>1 Then Exit Function
 Set menu=s.FindById("wnd[0]/mbar/menu[6]/menu[5]/menu[2]/menu[2]",False)
 If menu Is Nothing Then Exit Function
 If LCase(Trim(menu.Text))<>"local file" Then Exit Function
 menu.Select
 If Not Ready(12) Or s.Children.Count<>2 Then Exit Function
 If LCase(Trim(s.FindById("wnd[1]").Text))<>"save list in file..." Then Exit Function
 Set radio=s.FindById("wnd[1]/usr/subSUBSCREEN_STEPLOOP:SAPLSPO5:0150/sub:SAPLSPO5:0150/radSPOPLI-SELFLAG[1,0]",False)
 If radio Is Nothing Then Exit Function
 If LCase(Trim(radio.Text))<>"spreadsheet" Then Exit Function
 radio.Select
 s.FindById("wnd[1]/tbar[0]/btn[0]").Press
 If Not Ready(12) Or s.Children.Count<>2 Then Exit Function
 Set openBtn=s.FindById("wnd[1]/tbar[0]/btn[0]",False)
 If openBtn Is Nothing Then Exit Function
 If InStr(1,openBtn.Tooltip,"Create New File",1)<>1 Then Exit Function
 s.FindById("wnd[1]/usr/ctxtDY_PATH").Text=dir
 s.FindById("wnd[1]/usr/ctxtDY_FILENAME").Text=filename
 If s.FindById("wnd[1]/usr/ctxtDY_PATH").Text<>dir Or s.FindById("wnd[1]/usr/ctxtDY_FILENAME").Text<>filename Then Exit Function
 openBtn.Press
 If Not Ready(8) Then Exit Function
 If s.Children.Count<>1 Then WScript.Echo "EXPORT_MODAL_REQUIRES_REVIEW":Exit Function
 If Not fso.FileExists(filePath) Then Exit Function
 If fso.GetFile(filePath).Size<256 Then Exit Function
 WScript.Echo "CC_EXPORT_SAVED=" & groupName
 Pull=True
End Function
