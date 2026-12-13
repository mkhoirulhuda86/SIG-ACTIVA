Option Explicit
Dim tree, nativeNo, moves, dates, plants, seen
Dim a, eng, con, s, home, res, mode, msg, owner, fs, f, art, t, grid, grids, count, cols, cr, row, key, fields, out, xy, tok, act, statusCode
Set a=WScript.Arguments
If a.Count<>4 Then WScript.Quit 2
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
 If Not FlatSelector(frm) Then WScript.Echo "MB51_OTHER_FILTER_OR_VARIANT":Exit Function
 If Not NoHiddenMovement(frm) Then WScript.Echo "MB51_MOVEMENT_MULTI_UNVERIFIED":Exit Function
 WScript.Echo "MB51_MOVEMENT_MULTI_EMPTY"
 For i=0 To UBound(fieldkeys)
  Err.Clear
  Set lk=s.FindById("wnd[0]/usr/ctxt"&fieldkeys(i))
  If Err.Number<>0 Then WScript.Echo "MB51_EXPECTED_CONTROL_MISSING":Exit Function
  lk.Text=vals(i)
  If Err.Number<>0 Or Trim(CStr(lk.Text))<>vals(i) Then WScript.Echo "MB51_FIELD_READBACK_MISMATCH":Exit Function
 Next
 If Not Ready() Or Not FlatSelector(frm) Then WScript.Echo "MB51_OTHER_FILTER_AFTER_READBACK":Exit Function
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
Function FlatSelector(o)
 Dim ch, cl, k, v, ii,sel
 FlatSelector=False
 On Error Resume Next
 For Each ch In o.Children
  Err.Clear
  cl=CStr(ch.Type):k=UCase(CStr(ch.Name))
  If cl="GuiCTextField" Or cl="GuiTextField" Then
   v=Trim(CStr(ch.Text))
   If Len(v)>0 And (InStr(k,"-LOW")>0 Or InStr(k,"-HIGH")>0) Then
    If InStr("|MATNR-LOW|MATNR-HIGH|WERKS-LOW|WERKS-HIGH|BUDAT-LOW|BUDAT-HIGH|","|"&k&"|")=0 Then WScript.Echo "OTHER_NONEMPTY_SELECTION="&k:Exit Function
   End If
  ElseIf cl="GuiButton" And InStr(k,"VALU_PUSH")>0 Then
   ii=UCase(CStr(ch.IconName))
   If ii<>"B_MORE" Or LCase(Trim(CStr(ch.Tooltip)))<>"multiple selection" Then WScript.Echo "UNKNOWN_MULTIPLE_STATE="&k&"|icon="&ii:Exit Function
   If InStr(ii,"FILLED")>0 Or InStr(ii,"ACTIVE")>0 Then WScript.Echo "SELECTED_MULTIPLE="&k:Exit Function
  End If
  Err.Clear
  If ch.ContainerType Then
   If Not FlatSelector(ch) Then Exit Function
  End If
 Next
 FlatSelector=True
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
