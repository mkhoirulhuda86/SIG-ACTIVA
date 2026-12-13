Option Explicit
Dim tree, nativeNo, moves, dates, plants, seen
Dim a, eng, con, s, home, res, mode, msg, owner, fs, f, art, t, grid, grids, count, cols, cr, row, key, fields, out, xy, tok, act, statusCode
Set a=WScript.Arguments
If a.Count<>4 And a.Count<>5 Then WScript.Quit 2
If a.Count=5 Then If a(4)<>"ORDER_CARRY_REQUIRED" Then WScript.Quit 2
Set fs=CreateObject("Scripting.FileSystemObject")
art=fs.BuildPath(a(3),"MB51.native.tsv")
If fs.FileExists(art) Then WScript.Quit 3
Set eng=GetObject("SAPGUI").GetScriptingEngine
If eng.Children.Count<>1 Then WScript.Echo "NO_UNIQUE_CONNECTION":WScript.Quit 4
Set con=eng.Children(0)
If con.Children.Count<>1 Then WScript.Echo "NO_UNIQUE_SESSION":WScript.Quit 4
Set s=con.Children(0)
If s.Info.SystemName<>a(0) Or s.Info.Client<>a(1) Or s.Info.User<>a(2) Then WScript.Echo "SESSION_PROFILE_MISMATCH":WScript.Quit 4
If Not Ready() Then WScript.Echo "SESSION_BUSY_OR_MODAL":WScript.Quit 4
home=s.Info.Transaction
If home<>"SESSION_MANAGER" And home<>"SMEN" Then WScript.Echo "NOT_EASY_ACCESS":WScript.Quit 4
res=Run()
If Not CancelKnownModal() Then WScript.Echo "RECOVERY_MODAL_UNVERIFIED":WScript.Quit 30
If Not Restore() Then WScript.Echo "RECOVERY_NOT_VERIFIED":WScript.Quit 30
WScript.Echo "EASY_ACCESS_RESTORED"
WScript.Quit res

Function Run()
 Dim frm,n,i,lk,val,fieldkeys,vals,popup
 Run=6
 On Error Resume Next
 Err.Clear
 s.StartTransaction "MB51"
 If Err.Number<>0 Then WScript.Echo "MB51_START_ERROR":Exit Function
 If Not Await("MB51",12) Then WScript.Echo "MB51_SELECTION_NOT_AVAILABLE":Exit Function
 WScript.Echo "MB51_SELECTION_VISIBLE"
 Set frm=s.FindById("wnd[0]/usr")
 If Err.Number<>0 Then Exit Function
 ' Exact previously observed standard controls. Reject any other populated
 ' range field. If a user multi-selection is indicated, abort rather than clearing it.
 fieldkeys=Array("MATNR-LOW","MATNR-HIGH","WERKS-LOW","WERKS-HIGH","BWART-LOW","BWART-HIGH","BUDAT-LOW","BUDAT-HIGH")
 vals=Array("112-100-0010","","7702","","","","01.10.2026","31.10.2026")
 If Not FlatSelector(frm,True) Then WScript.Echo "MB51_OTHER_FILTER_OR_VARIANT":Exit Function
 If Not NormalizeTransientOrder() Then WScript.Echo "MB51_ORDER_SCOPE_NOT_VERIFIED":Exit Function
 If Not FlatSelector(frm,False) Then WScript.Echo "MB51_OTHER_FILTER_AFTER_ORDER":Exit Function
 If Not NoHiddenMovement(frm) Then WScript.Echo "MB51_MOVEMENT_MULTI_UNVERIFIED":Exit Function
 WScript.Echo "MB51_MOVEMENT_MULTI_EMPTY"
 For i=0 To UBound(fieldkeys)
  Err.Clear
  Set lk=s.FindById("wnd[0]/usr/ctxt"&fieldkeys(i))
  If Err.Number<>0 Then WScript.Echo "MB51_EXPECTED_CONTROL_MISSING":Exit Function
  lk.Text=vals(i)
  If Err.Number<>0 Or Trim(CStr(lk.Text))<>vals(i) Then WScript.Echo "MB51_FIELD_READBACK_MISMATCH":Exit Function
 Next
 If Not Ready() Or Not FlatSelector(frm,False) Then WScript.Echo "MB51_OTHER_FILTER_AFTER_READBACK":Exit Function
 WScript.Echo "MB51_FILTER_READBACK=PASS"
 Err.Clear
 s.FindById("wnd[0]/tbar[1]/btn[8]").Press
 If Err.Number<>0 Then WScript.Echo "MB51_EXECUTE_ERROR":Exit Function
 If Not AwaitResult() Then WScript.Echo "MB51_RESULT_NOT_AVAILABLE_OR_MODAL":Exit Function
 Set lk=s.FindById("wnd[0]/sbar")
 If Err.Number<>0 Then WScript.Echo "MB51_NO_STATUS_BAR":Exit Function
 msg=Trim(CStr(lk.Text)):statusCode=CStr(lk.MessageId)&":"&CStr(lk.MessageNumber)
 If Err.Number<>0 Then WScript.Echo "MB51_STATUS_UNVERIFIED":Exit Function
 WScript.Echo "MB51_SAP_STATUS_CODE="&statusCode&"|TYPE="&CStr(lk.MessageType)&"|TEXT_PRESENT="&CStr(Len(msg)>0)
 If Left(LCase(msg),3)="no " And Len(msg)<130 Then WScript.Echo "MB51_SAP_NO_DATA_TEXT="&msg
 If IsNoItems(msg) Then
  WScript.Echo "MB51_NATIVE_EMPTY_UNSUPPORTED":Exit Function
 Else
  If Not NativeListStatus() Then Exit Function
  If count<1 Or count>300 Then WScript.Echo "MB51_DETAIL_BOUND_SCOPE_CONFLICT":Exit Function
  If Not ExportMetadata() Then WScript.Echo "MB51_EXPORT_METADATA_INCOMPLETE":Exit Function
  mode="SAP_NATIVE_CLASSIC_DETAILS_VERIFIED"
 End If
 If Not fs.FileExists(art) Then Exit Function
 WScript.Echo "MB51_NATIVE_EXPORT_WRITTEN"
 Run=0
End Function
Function FlatSelector(o,allowOrderSingle)
 Dim ch, cl, k, v, ii,sel
 FlatSelector=False
 On Error Resume Next
 For Each ch In o.Children
  Err.Clear
  cl=CStr(ch.Type):k=UCase(CStr(ch.Name))
  If cl="GuiCTextField" Or cl="GuiTextField" Then
   v=Trim(CStr(ch.Text))
   If Len(v)>0 And (InStr(k,"-LOW")>0 Or InStr(k,"-HIGH")>0) Then
    If InStr("|MATNR-LOW|MATNR-HIGH|WERKS-LOW|WERKS-HIGH|BUDAT-LOW|BUDAT-HIGH|","|"&k&"|")=0 Then
     If k<>"AUFNR-LOW" Or Not allowOrderSingle Then WScript.Echo "OTHER_NONEMPTY_SELECTION="&k:Exit Function
    End If
   End If
  ElseIf cl="GuiButton" And InStr(k,"VALU_PUSH")>0 Then
   ii=UCase(CStr(ch.IconName))
   If ii<>"B_MORE" Or LCase(Trim(CStr(ch.Tooltip)))<>"multiple selection" Then WScript.Echo "UNKNOWN_MULTIPLE_STATE="&k&"|icon="&ii:Exit Function
   If InStr(ii,"FILLED")>0 Or InStr(ii,"ACTIVE")>0 Then WScript.Echo "SELECTED_MULTIPLE="&k:Exit Function
  End If
  Err.Clear
  If ch.ContainerType Then
   If Not FlatSelector(ch,allowOrderSingle) Then Exit Function
  End If
 Next
 FlatSelector=True
End Function
' An already-populated single AUFNR can be a transient SAP parameter carried
' from KOB1. Do not clear any other selector or save a variant/default.
Function NormalizeTransientOrder()
 Dim lo,hi,btn,dlg,cancel,original,expected,valid,re,keys,tabId,tab
 NormalizeTransientOrder=False
 On Error Resume Next
 Err.Clear
 Set lo=s.FindById("wnd[0]/usr/ctxtAUFNR-LOW",False)
 Set hi=s.FindById("wnd[0]/usr/ctxtAUFNR-HIGH",False)
 Set btn=s.FindById("wnd[0]/usr/btn%_AUFNR_%_APP_%-VALU_PUSH",False)
 If lo Is Nothing Or hi Is Nothing Or btn Is Nothing Or Err.Number<>0 Then WScript.Echo "MB51_ORDER_CONTROLS_UNVERIFIED":Exit Function
 If Len(Trim(CStr(hi.Text)))>0 Or UCase(CStr(btn.IconName))<>"B_MORE" Or LCase(Trim(CStr(btn.Tooltip)))<>"multiple selection" Then WScript.Echo "MB51_ORDER_RANGE_OR_INDICATOR_UNSAFE":Exit Function
 original=Trim(CStr(lo.Text))
 If Err.Number<>0 Then Exit Function
 If Len(original)=0 Then
  If a.Count=5 Then WScript.Echo "MB51_TRANSIENT_ORDER_ABSENT":Exit Function
  NormalizeTransientOrder=True:Exit Function
 End If
 Set re=New RegExp
 re.Pattern="^[0-9]{1,12}$"
 If Not re.Test(original) Then WScript.Echo "MB51_ORDER_SINGLE_UNRECOGNIZED":Exit Function
 btn.Press
 If Err.Number<>0 Then Exit Function
 Set dlg=ExpectedModal("Multiple Selection for Order")
 If dlg Is Nothing Then WScript.Echo "MB51_ORDER_MODAL_NOT_VERIFIED":Exit Function
 Set cancel=s.FindById("wnd[1]/tbar[0]/btn[12]",False)
 If cancel Is Nothing Or Err.Number<>0 Then Exit Function
 If Not CaptionIs(cancel.Tooltip,"cancel") Then Exit Function
 valid=ProbeOrderTabs(dlg,original)
 ' Discard any popup state; confirm the exact original single value still
 ' exists before changing only the caller-owned transient selection field.
 Err.Clear
 cancel.Press
 If Err.Number<>0 Or Not Await("MB51",6) Then Exit Function
 If Not valid Then WScript.Echo "MB51_ORDER_HIDDEN_SCOPE_UNVERIFIED":Exit Function
 Set lo=s.FindById("wnd[0]/usr/ctxtAUFNR-LOW",False)
 Set hi=s.FindById("wnd[0]/usr/ctxtAUFNR-HIGH",False)
 If lo Is Nothing Or hi Is Nothing Or Err.Number<>0 Then Exit Function
 If CStr(Trim(lo.Text))<>original Or Len(Trim(CStr(hi.Text)))>0 Then Exit Function
 lo.Text=""
 If Err.Number<>0 Or Len(Trim(CStr(lo.Text)))>0 Or Len(Trim(CStr(hi.Text)))>0 Then Exit Function
 WScript.Echo "MB51_TRANSIENT_ORDER_LOW_CLEARED"
 NormalizeTransientOrder=True
End Function
Function ProbeOrderTabs(dlg,original)
 Dim tab,tabId,tabs,meta,seen,nonempty,bad
 ProbeOrderTabs=False
 On Error Resume Next
 Set tabs=CreateObject("Scripting.Dictionary")
 GatherOrderTabs dlg,tabs,0
 If tabs.Count<>4 Then WScript.Echo "MB51_ORDER_TAB_COUNT_UNVERIFIED":Exit Function
 For Each tabId In tabs.Keys
  meta=tabs(tabId)
  If meta(0)="select single values" Then
   If meta(1)<>1 Then WScript.Echo "MB51_ORDER_INCLUDE_SINGLE_COUNT_NOT_ONE":Exit Function
  Else
   If meta(1)>0 Then WScript.Echo "MB51_ORDER_RANGE_OR_EXCLUSION_PRESENT":Exit Function
  End If
  Set tab=s.FindById(tabId,False)
  If tab Is Nothing Then Exit Function
  Err.Clear
  tab.Select
  If Err.Number<>0 Then Exit Function
  Set dlg=s.FindById("wnd[1]",False)
  If dlg Is Nothing Or dlg.Text<>"Multiple Selection for Order" Then Exit Function
  nonempty=ReadOrderTable(tabId,meta(0),original)
  If nonempty<0 Or nonempty>1 Then WScript.Echo "MB51_ORDER_FIRST_PAGE_CONTENT_UNVERIFIED":Exit Function
  If meta(0)="select single values" Then
   If nonempty<>1 Then WScript.Echo "MB51_ORDER_CARRIED_CELL_MISMATCH":Exit Function
  Else
   If nonempty<>0 Then WScript.Echo "MB51_ORDER_OTHER_CELLS_NONEMPTY":Exit Function
  End If
 Next
 WScript.Echo "MB51_ORDER_NATIVE_COUNTERS_ONE_ZERO_ZERO_ZERO"
 ProbeOrderTabs=True
End Function
Sub GatherOrderTabs(o,tabs,depth)
 Dim child,re,n,match,num
 On Error Resume Next
 If depth>10 Then Exit Sub
 If o.Type="GuiTab" Then
  Set re=New RegExp:re.IgnoreCase=True
  re.Pattern="^(select single values|select ranges|exclude single values|exclude ranges)(?:\s*\(([0-9]{1,3})\))?$"
  n=Trim(CStr(o.Text))
  If re.Test(n) Then
   Set match=re.Execute(n)(0)
   num=-1
   If Len(match.SubMatches(1))>0 Then num=CLng(match.SubMatches(1))
   tabs(CStr(o.Id))=Array(LCase(match.SubMatches(0)),num)
  End If
 End If
 For Each child In o.Children
  GatherOrderTabs child,tabs,depth+1
 Next
End Sub

' Native SAP labels display a parenthesized positive count, and omit the
' count when empty. First-page cells corroborate the known count vector.
Function ReadOrderTable(tabId,mode,original)
 Dim suffix,key1,key2,tableId,table,i,rows,visible,off,desired,cellId,c,value,n,col
 ReadOrderTable=-1
 On Error Resume Next
 Select Case mode
  Case "select single values"
   If Right(tabId,8)<>"tabpSIVA" Then Exit Function
   suffix="/ssubSCREEN_HEADER:SAPLALDB:3010/tblSAPLALDBSINGLE"
   key1="RSCSEL-SLOW_I":key2=""
  Case "select ranges"
   If Right(tabId,8)<>"tabpINTL" Then Exit Function
   suffix="/ssubSCREEN_HEADER:SAPLALDB:3020/tblSAPLALDBINTERVAL"
   key1="RSCSEL-ILOW_I":key2="RSCSEL-IHIGH_I"
  Case "exclude single values"
   If Right(tabId,8)<>"tabpNOSV" Then Exit Function
   suffix="/ssubSCREEN_HEADER:SAPLALDB:3030/tblSAPLALDBSINGLE_E"
   key1="RSCSEL-SLOW_E":key2=""
  Case "exclude ranges"
   If Right(tabId,9)<>"tabpNOINT" Then Exit Function
   suffix="/ssubSCREEN_HEADER:SAPLALDB:3040/tblSAPLALDBINTERVAL_E"
   key1="RSCSEL-ILOW_E":key2="RSCSEL-IHIGH_E"
  Case Else
   Exit Function
 End Select
 tableId=tabId&suffix
 Err.Clear
 Set table=s.FindById(tableId,False)
 If table Is Nothing Or Err.Number<>0 Then Exit Function
 If table.Type<>"GuiTableControl" Then Exit Function
 rows=CLng(table.RowCount):visible=CLng(table.VisibleRowCount)
 If Err.Number<>0 Or rows<1 Or rows>32 Or visible<1 Or visible>16 Then Exit Function
 off=CLng(table.VerticalScrollbar.Position)
 If off<>0 Or Err.Number<>0 Then WScript.Echo "MB51_ORDER_TABLE_FIRST_PAGE_UNAVAILABLE":Exit Function
 n=0
 ' Native counters above establish all entries. Read the full first page
 ' only to corroborate the single carried value and visible blanks.
 For i=0 To visible-1
  For Each col In Array(1,2)
   If col=1 Or Len(key2)>0 Then
    If col=1 Then cellId=key1 Else cellId=key2
    Err.Clear
    Set c=s.FindById(tableId&"/ctxt"&cellId&"["&col&","&(i-off)&"]",False)
    If c Is Nothing Or Err.Number<>0 Then Exit Function
    If c.Type<>"GuiCTextField" Or c.Name<>cellId Then Exit Function
    value=Trim(CStr(c.Text))
    If Err.Number<>0 Then Exit Function
    If Len(value)>0 Then
     If mode<>"select single values" Or i<>0 Or col<>1 Or value<>original Then Exit Function
     n=n+1
    End If
   End If
  Next
 Next
 ReadOrderTable=n
End Function
Function NoHiddenMovement(form)
 Dim btn,dlg,started,canc,ok,re,tabs
 NoHiddenMovement=False
 On Error Resume Next
 Set btn=s.FindById("wnd[0]/usr/btn%_BWART_%_APP_%-VALU_PUSH",False)
 If btn Is Nothing Or Err.Number<>0 Then Exit Function
 If UCase(CStr(btn.IconName))<>"B_MORE" Then Exit Function
 btn.Press
 If Err.Number<>0 Then Exit Function
 started=Now:Set dlg=Nothing
 Do
  Set dlg=s.FindById("wnd[1]",False)
  If Not dlg Is Nothing Then Exit Do
  If Err.Number<>0 Or DateDiff("s",started,Now)>=6 Then Exit Function
  WScript.Sleep 150
 Loop
 Set re=New RegExp:re.IgnoreCase=True
 re.Pattern="multiple selection.*movement|movement.*multiple selection"
 If Not re.Test(CStr(dlg.Text)) Then Exit Function
 Set tabs=CreateObject("Scripting.Dictionary")
 CollectTabs dlg,tabs,0
 ok=tabs.Count=4
 Set canc=s.FindById("wnd[1]/tbar[0]/btn[12]",False)
 If canc Is Nothing Or Err.Number<>0 Then Exit Function
 re.Pattern="cancel|back"
 If Not re.Test(CStr(canc.Tooltip)&" "&CStr(canc.Text)) Then Exit Function
 canc.Press
 If Err.Number<>0 Or Not Await("MB51",6) Then Exit Function
 NoHiddenMovement=ok
End Function
Sub CollectTabs(o,tab,d)
 Dim a,nm,re,a0
 On Error Resume Next
 If d>10 Then Exit Sub
 If o.Type="GuiTab" Then
  Set re=New RegExp:re.IgnoreCase=True
  re.Pattern="^(Select|Exclude)\s+(Single\s+Values|Ranges)(\s*\(0\))?$"
  nm=Trim(CStr(o.Text))
  If re.Test(nm) Then tab(Replace(nm,"(0)",""))=True
 End If
 For Each a In o.Children
  CollectTabs a,tab,d+1
 Next
End Sub
Function IsNoItems(v)
 Dim rx
 Set rx=New RegExp:rx.IgnoreCase=True
 rx.Pattern="^(no material documents( were)? (found|selected)( for (the )?(selection|selection criteria))?|no data (was )?selected|no documents found)[.]?$"
 IsNoItems=rx.Test(Trim(v))
End Function
Sub Observe(o,d)
 Dim tp,st,txt,id,r,mt,k,y,h
 On Error Resume Next
 If d>12 Or seen>650 Then Exit Sub
 seen=seen+1
 tp=CStr(o.Type):st=""
 If tp="GuiShell" Then st=CStr(o.SubType)
 If Len(st)>0 Then tp=tp&":"&st
 If Not tree.Exists(tp) Then tree(tp)=0
 tree(tp)=tree(tp)+1
 If tp="GuiLabel" Or tp="GuiStatusbar" Then
  id=CStr(o.Id):txt=Trim(CStr(o.Text))
  If IsNoItems(txt) Then nativeNo=txt
  Set r=New RegExp:r.Pattern="lbl\[(6|15|61),([0-9]+)\]$"
  If r.Test(id) Then
   Set mt=r.Execute(id)(0):k=mt.SubMatches(0):y=mt.SubMatches(1)
   If k="6" And Len(txt)=3 And IsNumeric(txt) Then moves(y)=txt
   If k="15" Then dates(y)=txt
   If k="61" And Len(txt)=4 And txt<>"Plnt" Then plants(y)=txt
  End If
 End If
 For Each h In o.Children
  Observe h,d+1
 Next
End Sub
Function ClassicSample()
 Dim y,codes
 ClassicSample=False
 Set codes=CreateObject("Scripting.Dictionary")
 If plants.Count=0 Or moves.Count=0 Then Exit Function
 For Each y In plants.Keys
  If plants(y)<>"7702" Then Exit Function
 Next
 For Each y In moves.Keys
  If Not dates.Exists(y) Then Exit Function
  If Not ValidDate(dates(y)) Then Exit Function
  codes(moves(y))=True
 Next
 count=moves.Count
 WScript.Echo "MB51_VISIBLE_CLASSIC_SAMPLES="&count&"|movementTypes="&Join(codes.Keys,",")
 ClassicSample=(count>0)
End Function
Function CaptureGrid()
 Dim i, j,k,tmp,v, required,keys,buf, dt, rec
 CaptureGrid=False
 On Error Resume Next
 Set cols=grid.ColumnOrder
 Set keys=CreateObject("Scripting.Dictionary")
 For i=0 To cols.Count-1
  keys(CStr(cols.ElementAt(i)))=True
 Next
 required=Array("MATNR","WERKS","BUDAT","BWART","MBLNR","MJAHR","ZEILE","AUFNR","MENGE","MEINS","DMBTR")
 For Each k In required
  If Not keys.Exists(k) Then Exit Function
 Next
 buf=Join(required,vbTab)
 For i=0 To count-1
  Err.Clear
  grid.FirstVisibleRow=i
  tmp=Replace(Trim(CStr(grid.GetCellValue(i,"MATNR"))),"-","")
  If tmp<>"1121000010" Or Trim(CStr(grid.GetCellValue(i,"WERKS")))<>"7702" Then Exit Function
  dt=Trim(CStr(grid.GetCellValue(i,"BUDAT")))
  If Not ValidDate(dt) Then Exit Function
  rec=""
  For Each k In required
   v=Trim(CStr(grid.GetCellValue(i,k)))
   If InStr(v,vbTab)>0 Or InStr(v,vbCr)>0 Or InStr(v,vbLf)>0 Or Err.Number<>0 Then Exit Function
   If Len(rec)>0 Then rec=rec&vbTab
   rec=rec&v
  Next
  buf=buf&vbCrLf&rec
 Next
 Set tmp=fs.CreateTextFile(fs.BuildPath(a(3),"mb51-7702-medium-202610-native.tsv"),False,True)
 tmp.WriteLine buf
 tmp.Close
 If Err.Number<>0 Then Exit Function
 CaptureGrid=True
End Function
Function ValidDate(v)
 Dim m,re
 Set re=New RegExp
 re.Pattern="^(0[1-9]|[12][0-9]|3[01])[./]10[./]2026$|^2026-10-(0[1-9]|[12][0-9]|3[01])$"
 ValidDate=re.Test(v)
End Function
Sub FindGrid(obj,depth)
 Dim ch
 On Error Resume Next
 If depth>12 Then Exit Sub
 If obj.Type="GuiGridView" Or (obj.Type="GuiShell" And obj.SubType="GridView") Then
  grids=grids+1:Set grid=obj:Exit Sub
 End If
 For Each ch In obj.Children
  FindGrid ch,depth+1
 Next
End Sub
Function Ready()
 Ready=False
 On Error Resume Next
 If Not s.Busy Then
  If s.Children.Count=1 And Err.Number=0 Then Ready=True
 End If
End Function
Function Await(tx,secs)
 Dim started
 started=Now:Await=False
 On Error Resume Next
 Do
  If Ready() Then
   If s.Info.Transaction=tx Then Await=True:Exit Function
  End If
  If Err.Number<>0 Or DateDiff("s",started,Now)>=secs Then Exit Function
  WScript.Sleep 200
 Loop
End Function
Function AwaitResult()
 Dim started,b,x,notice
 started=Now:AwaitResult=False
 On Error Resume Next
 Do
  Err.Clear
  If Ready() And s.Info.Transaction="MB51" Then
   Set b=s.FindById("wnd[0]/sbar",False)
   Set x=s.FindById("wnd[0]/usr/ctxtMATNR-LOW",False)
   If Not b Is Nothing Then
    notice=LCase(Trim(CStr(b.Text)))
    If Left(notice,3)="no " Or b.MessageType="E" Or b.MessageType="A" Or b.MessageType="W" Or x Is Nothing Then AwaitResult=True:Exit Function
   End If
  End If
  If Err.Number<>0 Or DateDiff("s",started,Now)>=20 Then Exit Function
  WScript.Sleep 200
 Loop
End Function
Function CancelKnownModal()
 Dim pop,btn,title
 CancelKnownModal=False
 On Error Resume Next
 Err.Clear
 If Ready() Then CancelKnownModal=True:Exit Function
 Set pop=s.FindById("wnd[1]",False)
 If pop Is Nothing Or s.Children.Count<>2 Or Err.Number<>0 Then Exit Function
 title=CStr(pop.Text)
 If title<>"Change Layout" And title<>"Save list in file..." And title<>"Material Document List" Then Exit Function
 Set btn=s.FindById("wnd[1]/tbar[0]/btn[12]",False)
 If btn Is Nothing Then Exit Function
 If Not CaptionIs(btn.Tooltip,"cancel") Then Exit Function
 btn.Press
 If Err.Number<>0 Then Exit Function
 CancelKnownModal=Await("MB51",4)
End Function
Function Restore()
 Restore=False
 On Error Resume Next
 If Not Ready() Then Exit Function
 If s.Info.Transaction=home Then Restore=True:Exit Function
 If s.Info.Transaction<>"MB51" Then Exit Function
 s.EndTransaction
 If Err.Number<>0 Then Exit Function
 Restore=Await(home,12)
End Function


Function NativeListStatus()
 Dim item, pop, ts, label, nodes, n, v, chosen, labels, hits, parsed, yy
 NativeListStatus=False
 On Error Resume Next
 Err.Clear
 Set item=s.FindById("wnd[0]/mbar/menu[3]/menu[9]",False)
 If item Is Nothing Or Err.Number<>0 Then WScript.Echo "MB51_NATIVE_LIST_STATUS_PATH_MISSING":Exit Function
 label=LCase(Trim(Replace(CStr(item.Text),"&","")))
 If label<>"list status" And label<>"list status..." Then WScript.Echo "MB51_NATIVE_LIST_STATUS_CAPTION_NOT_VERIFIED":Exit Function
 item.Select
 If Err.Number<>0 Then WScript.Echo "MB51_NATIVE_LIST_STATUS_OPEN_FAILED":Exit Function
 ts=Now:Set pop=Nothing
 Do
  Set pop=s.FindById("wnd[1]",False)
  If Not pop Is Nothing Then Exit Do
  If DateDiff("s",ts,Now)>=5 Or Err.Number<>0 Then Exit Function
  WScript.Sleep 150
 Loop
 label=LCase(Trim(CStr(pop.Text)))
 If label<>"list status: display" Then WScript.Echo "MB51_NATIVE_STATUS_DIALOG_NOT_VERIFIED":Exit Function
 Set nodes=CreateObject("Scripting.Dictionary")
 ListStatusFields pop,nodes,0
 labels=0:hits=0:parsed=0
 For Each n In nodes.Keys
  v=nodes(n)
  If LCase(v(0))="records passed position" Or LCase(v(0))="records passed position:" Then
   labels=labels+1:yy=v(1)
   For Each chosen In nodes.Keys
    t=nodes(chosen)
    If t(1)=yy And t(2)>v(2) Then
     If IsIntegerText(t(0)) Then hits=hits+1:parsed=CLng(Replace(Replace(t(0),",",""),".",""))
    End If
   Next
  End If
 Next
 pop.Close
 If Err.Number<>0 Or Not Await("MB51",6) Then WScript.Echo "MB51_LIST_STATUS_CLOSE_NOT_VERIFIED":Exit Function
 If labels<>1 Or hits<>1 Then WScript.Echo "MB51_NATIVE_RECORD_COUNT_NOT_VERIFIED":Exit Function
 count=parsed
 WScript.Echo "MB51_NATIVE_RECORDS_PASSED_POSITION="&count
 If count<=0 Then WScript.Echo "MB51_ZERO_LIST_COUNT_ONLY_NOT_EXPLICIT_NO_ITEMS":Exit Function
 NativeListStatus=True
End Function
Function IsIntegerText(str)
 Dim re
 Set re=New RegExp
 re.Pattern="^([0-9]{1,8}|[0-9]{1,3}([,.][0-9]{3}){1,2})$"
 IsIntegerText=re.Test(str)
End Function
Sub ListStatusFields(obj,nodes,depth)
 Dim ch, ty, v, rid, yy, xx
 On Error Resume Next
 If depth>6 Or nodes.Count>120 Then Exit Sub
 Err.Clear
 ty=CStr(obj.Type)
 If ty="GuiLabel" Or ty="GuiCTextField" Or ty="GuiTextField" Then
  v=Trim(CStr(obj.Text)):rid=CStr(obj.Id):yy=CLng(obj.ScreenTop):xx=CLng(obj.ScreenLeft)
  If Err.Number=0 And Len(v)>0 Then nodes(rid)=Array(v,yy,xx)
 End If
 If obj.ContainerType Then
  For Each ch In obj.Children
   ListStatusFields ch,nodes,depth+1
  Next
 End If
End Sub


Sub FindDetailCommands(obj,defs,depth)
 Dim ch,nm,ty,tip,re
 On Error Resume Next
 If depth>4 Then Exit Sub
 Err.Clear
 ty=CStr(obj.Type)
 If ty="GuiMenu" Or ty="GuiButton" Then
  nm=Trim(Replace(CStr(obj.Text),"&",""))
  If ty="GuiButton" Then tip=CStr(obj.Tooltip)
  Set re=New RegExp:re.IgnoreCase=True
  re.Pattern="^detail(ed)? list(\.{3})?( \(.*\))?$"
  If re.Test(nm) Or re.Test(Trim(tip)) Then defs(CStr(obj.Id))=True
 End If
 If obj.ContainerType Then
  For Each ch In obj.Children
   FindDetailCommands ch,defs,depth+1
  Next
 End If
End Sub
Function ConfigureItemLayout()
 Dim modal, ids, k, base, leftGrid, rightGrid, ix, item, n, show, apply
 ConfigureItemLayout=False
 On Error Resume Next
 Set item=DirectMenu(s.FindById("wnd[0]/mbar"),"settings")
 If item Is Nothing Then WScript.Echo "MB51_SETTINGS_MENU_MISSING":Exit Function
 Set item=DirectMenu(item,"layout")
 If item Is Nothing Then WScript.Echo "MB51_SETTINGS_LAYOUT_MENU_MISSING":Exit Function
 Set item=s.FindById("wnd[0]/mbar/menu[3]/menu[2]/menu[0]",False)
 If Not item Is Nothing Then If item.Type<>"GuiMenu" Or Trim(item.Text)<>"Current..." Then Set item=Nothing
 If item Is Nothing Then WScript.Echo "MB51_SETTINGS_LAYOUT_CURRENT_MISSING":Exit Function
 Err.Clear
 item.Select
 If Err.Number<>0 Then WScript.Echo "MB51_SETTINGS_LAYOUT_CURRENT_FAILED":Exit Function
 WScript.Echo "MB51_SETTINGS_LAYOUT_CURRENT_SELECTED"
 Set modal=ExpectedModal("Change Layout")
 If modal Is Nothing Then WScript.Echo "MB51_CHANGE_LAYOUT_MODAL_NOT_VERIFIED":Exit Function
 base="wnd[1]/usr/tabsG_TS_ALV/tabpALV_M_R1/ssubSUB_DYN0510:SAPLSKBH:0620/"
 Set leftGrid=s.FindById(base&"cntlCONTAINER1_LAYO/shellcont/shell",False)
 Set rightGrid=s.FindById(base&"cntlCONTAINER2_LAYO/shellcont/shell",False)
 If leftGrid Is Nothing Or rightGrid Is Nothing Then WScript.Echo "MB51_LAYOUT_GRIDS_MISSING":Exit Function
 If leftGrid.SubType<>"GridView" Or rightGrid.SubType<>"GridView" Then Exit Function
 If ItemRows(leftGrid,ix)<>1 Or ix<0 Then Exit Function
 If ItemRows(rightGrid,n)<>1 Or n<0 Then Exit Function
 Set show=s.FindById(base&"btnAPP_WL_SING",False)
 If show Is Nothing Then Exit Function
 If Not CaptionIs(show.Tooltip,"show selected fields") Then WScript.Echo "MB51_SHOW_FIELDS_NOT_VERIFIED":Exit Function
 Err.Clear
 leftGrid.SelectedRows=CStr(ix)
 If Err.Number<>0 Or CStr(leftGrid.SelectedRows)<>CStr(ix) Then Exit Function
 show.Press
 If Err.Number<>0 Then Exit Function
 If ItemRows(leftGrid,n)<>0 Then Exit Function
 If ItemRows(rightGrid,n)<>2 Then Exit Function
 If n<>rightGrid.RowCount-1 Then WScript.Echo "MB51_MATERIAL_ITEM_NOT_LAST":Exit Function
 WScript.Echo "MB51_MATERIAL_ITEM_APPENDED"
 Set apply=s.FindById("wnd[1]/tbar[0]/btn[0]",False)
 If apply Is Nothing Then Exit Function
 If Not CaptionIs(apply.Tooltip,"transfer") Then Exit Function
 apply.Press
 If Err.Number<>0 Then Exit Function
 ConfigureItemLayout=Await("MB51",8)
End Function
Function DirectMenu(parent,caption)
 Dim ch,t,n,r
 Set DirectMenu=Nothing
 On Error Resume Next
 Err.Clear
 n=0
 For Each ch In parent.Children
  t=CStr(ch.Type)
  If Err.Number<>0 Then Exit Function
  If t="GuiMenu" Then
   If CaptionIs(Trim(Replace(CStr(ch.Text),"&","")),caption) Then
    n=n+1
    Set r=ch
   End If
  End If
 Next
 If Err.Number=0 And n=1 Then Set DirectMenu=r
End Function
Function ItemRows(g,ByRef lastIndex)
 Dim i, n, val
 ItemRows=-1:lastIndex=-1:n=0
 On Error Resume Next
 Err.Clear
 If g.RowCount<1 Or g.RowCount>100 Or Err.Number<>0 Then Exit Function
 For i=0 To g.RowCount-1
  val=CStr(g.GetCellValue(i,"SELTEXT"))
  If Err.Number<>0 Then Exit Function
  If val="Item" Then n=n+1:lastIndex=i
 Next
 ItemRows=n
End Function
Function CaptionIs(value,expected)
 Dim re
 Set re=New RegExp
 re.IgnoreCase=True
 re.Pattern="^"&expected&"( +\([^)]*\))?$"
 CaptionIs=re.Test(Trim(CStr(value)))
End Function
Function ExpectedModal(title)
 Dim i,p
 Set ExpectedModal=Nothing
 On Error Resume Next
 For i=1 To 30
  Err.Clear
  Set p=s.FindById("wnd[1]",False)
  If Err.Number<>0 Then Exit Function
  If Not p Is Nothing Then
   If s.Children.Count=2 And p.Text=title Then Set ExpectedModal=p
   Exit Function
  End If
  WScript.Sleep 150
 Next
End Function
Function ExportMetadata()
 Dim defs,item,k,pop,rad,btn,dirField,fileField,fmt,started
 ExportMetadata=False
 On Error Resume Next
 Set defs=CreateObject("Scripting.Dictionary")
 FindDetailCommands s.FindById("wnd[0]/mbar"),defs,0
 If defs.Count<>1 Then Exit Function
 For Each k In defs.Keys
  Err.Clear
  s.FindById(k).Select
  If Err.Number<>0 Then Exit Function
 Next
 If Not Await("MB51",8) Or s.FindById("wnd[0]").Text<>"Material Document List" Then Exit Function
 If Not ConfigureItemLayout() Then
  WScript.Echo "MB51_ITEM_LAYOUT_NOT_VERIFIED"
  Exit Function
 End If
 Err.Clear
 s.FindById("wnd[0]").SendVKey 9
 If Err.Number<>0 Then Exit Function
 Set pop=ExpectedModal("Save list in file...")
 If pop Is Nothing Then Exit Function
 Set rad=s.FindById("wnd[1]/usr/subSUBSCREEN_STEPLOOP:SAPLSPO5:0150/sub:SAPLSPO5:0150/radSPOPLI-SELFLAG[1,0]",False)
 Set btn=s.FindById("wnd[1]/tbar[0]/btn[0]",False)
 If rad Is Nothing Or btn Is Nothing Then Exit Function
 If Trim(rad.Text)<>"Spreadsheet" Or Not CaptionIs(btn.Tooltip,"continue") Then Exit Function
 rad.Select
 If Err.Number<>0 Then Exit Function
 btn.Press
 If Err.Number<>0 Then Exit Function
 Set pop=ExpectedModal("Material Document List")
 If pop Is Nothing Then Exit Function
 Set dirField=s.FindById("wnd[1]/usr/ctxtDY_PATH",False)
 Set fileField=s.FindById("wnd[1]/usr/ctxtDY_FILENAME",False)
 Set btn=s.FindById("wnd[1]/tbar[0]/btn[0]",False)
 If dirField Is Nothing Or fileField Is Nothing Or btn Is Nothing Then Exit Function
 If btn.Text<>"Generate" Or Not CaptionIs(btn.Tooltip,"create new file") Then Exit Function
 dirField.Text=a(3)
 fileField.Text=fs.GetFileName(art)
 If Err.Number<>0 Or fs.FileExists(art) Or dirField.Text<>a(3) Or fileField.Text<>fs.GetFileName(art) Then Exit Function
 btn.Press
 If Err.Number<>0 Then Exit Function
 started=Now
 Do
  If Not Ready() And s.Children.Count>1 Then
   WScript.Echo "MB51_UNEXPECTED_SAP_POPUP"
   Exit Function
  End If
  If fs.FileExists(art) And Ready() Then
   ExportMetadata=True
   Exit Function
  End If
  If DateDiff("s",started,Now)>=10 Then Exit Function
  WScript.Sleep 200
 Loop
End Function
Sub FindCaption(o,typ,expected,found,d)
 Dim ch,t,p,q,re
 On Error Resume Next
 If d>11 Then Exit Sub
 t=CStr(o.Type)
 If t=typ Then
  p=LCase(Trim(Replace(CStr(o.Text),"&","")))
  q=""
  If typ="GuiButton" Then q=LCase(Trim(CStr(o.Tooltip)))
  Set re=New RegExp
  re.Pattern="^"&expected&"(\.\.\.)?( +\([^)]*\))?$"
  If re.Test(p) Or re.Test(q) Then found(CStr(o.Id))=True
 End If
 If o.ContainerType Then
  For Each ch In o.Children
   FindCaption ch,typ,expected,found,d+1
  Next
 End If
End Sub
