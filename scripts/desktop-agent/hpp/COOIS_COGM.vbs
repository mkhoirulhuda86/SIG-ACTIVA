Option Explicit
' RC24: Material description MATXT mapping fix. SAP ALV direct read, like validated FAGLB03 grid read pattern.
' Does not invoke &XXL, format 04, Windows Save As, UIA or Excel COM.
Dim fso, target, p, y, firstDate, lastDate, SapGuiAuto, app, conn, sess, grid, cols
Dim ids(), names(), colCount, rowCount, r, c, n, colid, title, vals(7), line, x
Dim stream, diag, diagPath, keys(7), outCount, rowTxt, dt, env, expectedId
If WScript.Arguments.Count <> 3 Then WScript.Echo "USAGE: COOIS_AUTO.vbs output.xml period year": WScript.Quit 2
Set fso=CreateObject("Scripting.FileSystemObject")
target=WScript.Arguments(0): p=CInt(WScript.Arguments(1)): y=CInt(WScript.Arguments(2))
If p<1 Or p>12 Or y<2000 Or y>2100 Then Die "Periode invalid"
firstDate="01."&Right("0"&p,2)&"."&y
lastDate=Right("0"&Day(DateSerial(y,p+1,0)),2)&"."&Right("0"&p,2)&"."&y
diagPath=fso.BuildPath(fso.GetParentFolderName(target),"COOIS_DIRECT_DIAGNOSTIC.txt")
Set diag=fso.CreateTextFile(diagPath,True,False)
diag.WriteLine "RC23 Direct ALV, started " & Now & " Target=" & target
If fso.FileExists(target) Then fso.DeleteFile target,True
On Error Resume Next
Set SapGuiAuto=GetObject("SAPGUI")
If Err.Number<>0 Then Die "SAP GUI tidak terdeteksi: " & Err.Description
Set app=SapGuiAuto.GetScriptingEngine
If Err.Number<>0 Then Die "SAP scripting tidak tersedia"
Set env=CreateObject("WScript.Shell").Environment("PROCESS")
expectedId=CStr(env("SIG_ACTIVA_SAP_SESSION_ID"))
If Not BindExact(app, expectedId, sess) Then Die "SAP_PRIMARY_NOT_READY"
If Err.Number<>0 Then Die "SAP_PRIMARY_NOT_READY"
On Error GoTo 0
WaitReady "HOME", "wnd[0]/tbar[0]/okcd", False
If UCase(CStr(sess.Info.Transaction)) <> "SMEN" And UCase(CStr(sess.Info.Transaction)) <> "SESSION_MANAGER" Then Die "SAP_PRIMARY_NOT_READY"
If Len(Trim(sess.findById("wnd[0]/tbar[0]/okcd").Text))>0 Then Die "SAP_COMMAND_FIELD_IN_USE"
sess.findById("wnd[0]/tbar[0]/okcd").Text="/nCOOIS"
WaitReady "OPEN_COOIS", "wnd[0]", False
sess.findById("wnd[0]").sendVKey 0
WaitReady "COOIS_VARIANT", "wnd[0]/usr/ssub%_SUBSCREEN_TOPBLOCK:PPIO_ENTRY:1100/ctxtPPIO_ENTRY_SC1100-ALV_VARIANT", True
sess.findById("wnd[0]/usr/ssub%_SUBSCREEN_TOPBLOCK:PPIO_ENTRY:1100/ctxtPPIO_ENTRY_SC1100-ALV_VARIANT").Text="/RIP"
WaitReady "COOIS_PLANT", "wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_WERKS-LOW", True
sess.findById("wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_WERKS-LOW").Text="7*"
WaitReady "COOIS_DATE_FROM", "wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_ECKEN-LOW", True
sess.findById("wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_ECKEN-LOW").Text=firstDate
WaitReady "COOIS_DATE_TO", "wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_ECKEN-HIGH", True
sess.findById("wnd[0]/usr/tabsTABSTRIP_SELBLOCK/tabpSEL_00/ssub%_SUBSCREEN_SELBLOCK:PPIO_ENTRY:1200/ctxtS_ECKEN-HIGH").Text=lastDate
WaitReady "COOIS_EXECUTE", "wnd[0]/tbar[1]/btn[8]", True
sess.findById("wnd[0]/tbar[1]/btn[8]").press
WaitReady "COOIS_RESULT", "wnd[0]/usr/cntlCUSTOM/shellcont/shell/shellcont/shell", True
Set grid=sess.findById("wnd[0]/usr/cntlCUSTOM/shellcont/shell/shellcont/shell")
rowCount=grid.RowCount
If rowCount<1 Then Die "COOIS tidak mengembalikan order, proses dibatalkan"
Set cols=grid.ColumnOrder
colCount=cols.Count
If colCount<1 Then Die "COOIS ALV ColumnOrder kosong"
ReDim ids(colCount-1):ReDim names(colCount-1)
For c=0 To colCount-1
 ids(c)=CStr(cols.ElementAt(c))
 title=""
 On Error Resume Next
 title=CStr(grid.GetDisplayedColumnTitle(ids(c)))
 If Err.Number<>0 Then title="":Err.Clear
 On Error GoTo 0
 names(c)=Trim(title)
 diag.WriteLine "COL " & c & " ID=[" & ids(c) & "] TITLE=[" & names(c) & "]"
Next
keys(0)="Order":keys(1)="Plant":keys(2)="Material Number":keys(3)="Material description":keys(4)="Basic finish date":keys(5)="System Status"
keys(6)="Delivered qty":keys(7)="Unit"
Dim picked(7), used, label, ident
For n=0 To 7
 picked(n)=-1
 For c=0 To colCount-1
  label=LCase(Trim(names(c))):ident=UCase(ids(c))
  If Matches(n,label,ident) Then picked(n)=c:Exit For
 Next
 If picked(n)<0 Then Die "Kolom ALV tidak ditemukan: " & keys(n) & ". Kirim COOIS_DIRECT_DIAGNOSTIC.txt"
 diag.WriteLine "MAP " & keys(n) & " -> " & ids(picked(n))
Next
diag.WriteLine "Rows: " & rowCount
' Build minimal SAP SpreadsheetML that the validated RC20 processor consumes.
Set stream=CreateObject("ADODB.Stream")
stream.Type=2:stream.Charset="utf-8":stream.Open
stream.WriteText "<?xml version=""1.0"" encoding=""utf-8""?>" & vbCrLf
stream.WriteText "<Workbook xmlns=""urn:schemas-microsoft-com:office:spreadsheet"" xmlns:ss=""urn:schemas-microsoft-com:office:spreadsheet""><Worksheet ss:Name=""COOIS""><Table>" & vbCrLf
stream.WriteText "<Row>"
For n=0 To 7:stream.WriteText "<Cell><Data ss:Type=""String"">"&Esc(keys(n))&"</Data></Cell>":Next
stream.WriteText "</Row>" & vbCrLf
outCount=0
For r=0 To rowCount-1
 WaitReady "COOIS_READ", "wnd[0]/usr/cntlCUSTOM/shellcont/shell/shellcont/shell", True
 If r Mod 20=0 Then
  On Error Resume Next
  grid.FirstVisibleRow=r
  Err.Clear
  On Error GoTo 0
 End If
 For n=0 To 7
  On Error Resume Next
  vals(n)=CStr(grid.GetCellValue(r,ids(picked(n))))
  If Err.Number<>0 Then Die "GetCellValue failed row=" & r & " field=" & keys(n) & ": " & Err.Description
  On Error GoTo 0
 Next
 If Trim(vals(0))<>"" Then
  If Left(Trim(vals(1)),1)<>"7" Then Die "Plant di luar filter 7*: " & vals(1)
  dt=NormalizeDate(Trim(vals(4)))
  If dt="" Then Die "Format tanggal tidak dikenali order " & vals(0) & ": " & vals(4)
  vals(4)=dt
  stream.WriteText "<Row>"
  For n=0 To 7:stream.WriteText "<Cell><Data ss:Type=""String"">"&Esc(vals(n))&"</Data></Cell>":Next
  stream.WriteText "</Row>" & vbCrLf
  outCount=outCount+1
 End If
Next
stream.WriteText "</Table></Worksheet></Workbook>" & vbCrLf
If outCount=0 Then Die "Tidak ada order dengan nomor yang valid"
stream.SaveToFile target,2:stream.Close
diag.WriteLine "SUCCESS direct read rows="&outCount&" saved="&target
diag.Close
WScript.Echo "COOIS_EXPORTED=" & target
WScript.Echo "COOIS_DIRECT_READ=" & outCount & " orders; no Save As dialog"
WScript.Quit 0
Function Matches(idx,t,id)
 Matches=False
 Select Case idx
  Case 0: Matches=(t="order" Or t="production order" Or id="AUFNR")
  Case 1: Matches=(t="plant" Or id="WERKS")
  Case 2: Matches=(t="material number" Or t="material" Or id="MATNR")
  Case 3: Matches=(t="material description" Or t="mat. descriptn" Or t="material short text" Or t="material text" Or id="MATXT" Or id="MAKTX")
  Case 4: Matches=(t="basic finish date" Or t="basic finish" Or id="GLTRP" Or id="GLTRS")
  Case 6: Matches=(t="delivered qty" Or t="deliv qty" Or t="deliv. qty" Or t="delivered quantity" Or id="WEMNG" Or id="GWEMG")
 Case 7: Matches=(t="unit" Or id="GMEIN" Or id="MEINS")
 Case 5: Matches=(t="system status" Or t="system status text" Or id="STTXT" Or id="STAT")
 End Select
End Function
Function NormalizeDate(t)
 Dim v,a,dd,mm,yy
 NormalizeDate="":t=Trim(t)
 If Len(t)>=10 Then
  If Mid(t,5,1)="-" And Mid(t,8,1)="-" Then NormalizeDate=Left(t,10):Exit Function
  If Mid(t,3,1)="." And Mid(t,6,1)="." Then
   a=Split(Left(t,10),".")
   If UBound(a)=2 And IsNumeric(a(0)) And IsNumeric(a(1)) And IsNumeric(a(2)) Then
    dd=CInt(a(0)):mm=CInt(a(1)):yy=CInt(a(2))
    If dd>=1 And dd<=31 And mm>=1 And mm<=12 Then NormalizeDate=Right("0000"&yy,4)&"-"&Right("0"&mm,2)&"-"&Right("0"&dd,2)
   End If
  End If
  If Mid(t,3,1)="/" And Mid(t,6,1)="/" Then
   a=Split(Left(t,10),"/")
   If UBound(a)=2 And IsNumeric(a(0)) And IsNumeric(a(1)) And IsNumeric(a(2)) Then
    dd=CInt(a(0)):mm=CInt(a(1)):yy=CInt(a(2))
    If dd>=1 And dd<=31 And mm>=1 And mm<=12 Then NormalizeDate=Right("0000"&yy,4)&"-"&Right("0"&mm,2)&"-"&Right("0"&dd,2)
   End If
  End If
 End If
End Function
Function Esc(v)
 Dim s:s=CStr(v):s=Replace(s,"&","&amp;"):s=Replace(s,"<","&lt;"):s=Replace(s,">","&gt;"):s=Replace(s,Chr(34),"&quot;"):Esc=s
End Function
Sub Die(msg)
 On Error Resume Next
 diag.WriteLine "ERROR " & msg:diag.Close
 WScript.Echo "COOIS_EXPORT_ERROR: " & msg
 WScript.Quit 1
End Sub

Function BindExact(ByVal engine, ByVal wanted, ByRef selected)
  Dim c, s, found, pattern
  Set pattern=New RegExp
  pattern.Pattern="^/app/con\[[0-9]+\]/ses\[[0-9]+\]$"
  BindExact=False
  If Not pattern.Test(wanted) Then Exit Function
  found=0
  On Error Resume Next
  Err.Clear
  For Each c In engine.Connections
    For Each s In c.Sessions
      If StrComp(CStr(s.Id),wanted,vbBinaryCompare)=0 Then
        Set selected=s
        found=found+1
      End If
      If Err.Number<>0 Then Exit Function
    Next
  Next
  If Err.Number<>0 Or found<>1 Then Exit Function
  On Error GoTo 0
  BindExact=True
End Function

Function ProfileMatches(s)
  Dim i
  ProfileMatches=False
  On Error Resume Next
  Err.Clear
  Set i=s.Info
  ProfileMatches=(CStr(s.Id)=expectedId And Len(i.User)>0 And UCase(CStr(i.SystemName))=UCase(CStr(env("SIG_HPP_SYSTEM"))) And CStr(i.Client)=CStr(env("SIG_HPP_CLIENT")) And UCase(CStr(i.User))=UCase(CStr(env("SIG_HPP_USER"))))
  If Err.Number<>0 Then ProfileMatches=False
  On Error GoTo 0
End Function

Sub WaitReady(stage, controlId, requireCoois)
  Dim started, idle, wc, ctrl, problem, tx, kind
  started=Now
  Do
    Set ctrl=Nothing
    idle=False:wc=0:tx="":kind=""
    On Error Resume Next
    Err.Clear
    idle=Not CBool(sess.Busy)
    If Err.Number=0 And idle Then wc=sess.Children.Count
    If Err.Number=0 And idle And wc=1 Then
      If Not ProfileMatches(sess) Then Die "SAP_PROFILE_MISMATCH"
      tx=UCase(CStr(sess.Info.Transaction))
      If tx<>"COOIS" And tx<>"SMEN" And tx<>"SESSION_MANAGER" Then Die "SAP_PRIMARY_CHANGED"
      If Not requireCoois Or tx="COOIS" Then Set ctrl=sess.findById(controlId,False)
      If requireCoois And tx="COOIS" Then kind=UCase(CStr(sess.findById("wnd[0]/sbar").MessageType))
    End If
    problem=Err.Number
    Err.Clear
    On Error GoTo 0
    If problem<>0 Then Die "SAP_SESSION_UNAVAILABLE:" & stage
    If idle And wc>1 Then Die "SAP_MODAL:" & stage
    If kind="E" Or kind="A" Then Die "SAP_STATUS_ERROR:" & stage
    If idle And wc=1 Then
      If Not ctrl Is Nothing Then Exit Sub
    End If
    If DateDiff("s",started,Now)>=60 Then Die "SAP_READY_TIMEOUT:" & stage
    WScript.Sleep 150
  Loop
End Sub
