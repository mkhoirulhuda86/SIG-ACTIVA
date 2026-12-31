Option Explicit
Const READY_SECONDS = 60
Const CK_TREE = "wnd[0]/usr/cntlCONTAINER/shellcont/shell/shellcont[1]/shell[1]"
Dim fso, sap, app, connection, session, args, batchMode, batchFile, queue, record, fields
Dim period, reportYear, target, failure, errorLog, countCaptured, countFailed
Dim env, expectedId, primaryId, idPattern

Set args = WScript.Arguments
Set env = CreateObject("WScript.Shell").Environment("PROCESS")
If args.Count = 1 Then
 If args(0) = "--check" Then WScript.Quit 0
End If

If args.Count = 4 Then
 If args(0) = "--bench-session" Then
  Dim cBench, sBench, exactMatches, mPattern, pPattern, benchResult, readCode
  Set mPattern = New RegExp: mPattern.Pattern = "^[A-Za-z0-9_-]{1,40}$"
  Set pPattern = New RegExp: pPattern.Pattern = "^7[0-9]{3}$"
  If Not IsNumeric(args(2)) Or Not IsNumeric(args(3)) Then WScript.Quit 31
  If CInt(args(2)) < 1 Or CInt(args(2)) > 12 Or CInt(args(3)) < 2000 Or CInt(args(3)) > 2100 Then WScript.Quit 31
  period = args(2): reportYear = args(3)
  expectedId = CStr(env("SIG_HPP_WORKER_SESSION_ID"))
  primaryId = CStr(env("SIG_ACTIVA_SAP_SESSION_ID"))
  Set idPattern=New RegExp: idPattern.Pattern="^/app/con\[[0-9]+\]/ses\[[0-9]+\]$"
  If Not idPattern.Test(expectedId) Or Not idPattern.Test(primaryId) Or StrComp(expectedId,CStr(args(1)),vbBinaryCompare)<>0 Then WScript.Quit 32
  Set sap = GetObject("SAPGUI")
  Set app = sap.GetScriptingEngine
  exactMatches = 0
  For Each cBench In app.Connections
   For Each sBench In cBench.Sessions
    If StrComp(CStr(sBench.Id),expectedId,vbBinaryCompare)=0 Then
     Set session = sBench
     exactMatches = exactMatches + 1
    End If
   Next
  Next
  If exactMatches <> 1 Then WScript.Quit 32
  WaitSap session, "WORKER_START", "wnd[0]/tbar[0]/okcd", READY_SECONDS
  If UCase(session.Info.Transaction) <> "SMEN" And UCase(session.Info.Transaction) <> "SESSION_MANAGER" Then
   If expectedId<>primaryId Or UCase(session.Info.Transaction)<>"COOIS" Then WScript.Quit 36
  End If
  If Len(Trim(session.findById("wnd[0]/tbar[0]/okcd").Text))>0 Then WScript.Quit 36
  Set fso = CreateObject("Scripting.FileSystemObject")
  WScript.Echo "BENCH_READY"
  Do Until WScript.StdIn.AtEndOfStream
   record = WScript.StdIn.ReadLine
   fields = Split(record, vbTab)
   If UBound(fields) <> 2 Then WScript.Quit 34
   If Not mPattern.Test(fields(0)) Or Not pPattern.Test(fields(1)) Then WScript.Quit 35
   If StrComp(fields(2),"CKM3N_"&fields(1)&"_"&fields(0)&".tsv",vbBinaryCompare)<>0 Then WScript.Quit 35
   If fso.FileExists(fields(2)) Or fso.FileExists(fields(2)&".view.log") Or fso.FileExists(fields(2)&".columns.log") Then WScript.Quit 35
   benchResult = ""
   readCode = 0
   On Error Resume Next
   Err.Clear
   CapturePrice fields(0), fields(1), period, reportYear, fields(2)
   readCode = Err.Number
   benchResult = Err.Description
   Err.Clear
   On Error GoTo 0
   If readCode <> 0 Then
    If Left(benchResult, 4) = "SAP_" Then
     WScript.Echo "BENCH_FAILED " & benchResult
    Else
     WScript.Echo "BENCH_FAILED CKM3N_CAPTURE_FAILED"
    End If
    WScript.Quit 37
   End If
   WScript.Echo "BENCH_DONE"
  Loop
  WScript.Quit 0
 End If
End If

WScript.Quit 2
Function WorkerProfileMatches(ses)
 Dim info
 WorkerProfileMatches=False
 On Error Resume Next
 Err.Clear
 Set info=ses.Info
 WorkerProfileMatches=(StrComp(CStr(ses.Id),expectedId,vbBinaryCompare)=0 And Len(info.User)>0 And UCase(CStr(info.SystemName))=UCase(CStr(env("SIG_HPP_SYSTEM"))) And CStr(info.Client)=CStr(env("SIG_HPP_CLIENT")) And UCase(CStr(info.User))=UCase(CStr(env("SIG_HPP_USER"))))
 If Err.Number<>0 Then WorkerProfileMatches=False
 On Error GoTo 0
End Function

Sub WaitSap(ses, stage, controlId, seconds)
 Dim started, idle, count, obj, problem, tx
 started = Now
 Do
  Set obj = Nothing
  idle = False
  count = 0
  On Error Resume Next
  Err.Clear
  idle = Not CBool(ses.Busy)
  If Err.Number = 0 And idle Then count = ses.Children.Count
  If Err.Number = 0 And idle And count = 1 Then
   If Not WorkerProfileMatches(ses) Then
    On Error GoTo 0
    RaiseCaptureError "SAP_PROFILE_MISMATCH:" & stage
   End If
   tx = UCase(CStr(ses.Info.Transaction))
   If stage = "OPEN_CKM3N" Or stage="WORKER_START" Then
    If tx<>"CKM3N" And tx<>"SMEN" And tx<>"SESSION_MANAGER" And (tx<>"COOIS" Or expectedId<>primaryId) Then
     On Error GoTo 0
     RaiseCaptureError "SAP_SESSION_CHANGED:" & stage
    End If
   ElseIf tx <> "CKM3N" Then
    On Error GoTo 0
    RaiseCaptureError "SAP_SESSION_CHANGED:" & stage
   End If
   Set obj = ses.findById(controlId, False)
  End If
  problem = Err.Number
  Err.Clear
  On Error GoTo 0
  If problem <> 0 Then RaiseCaptureError "SAP_SESSION_UNAVAILABLE:" & stage
  If idle And count > 1 Then RaiseCaptureError "SAP_MODAL:" & stage
  If idle And count = 1 Then
   If Not obj Is Nothing Then Exit Sub
  End If
  If DateDiff("s", started, Now) >= seconds Then RaiseCaptureError "SAP_READY_TIMEOUT:" & stage
  WScript.Sleep 150
 Loop
End Sub

Sub AfterEnter(ses, stage, controlId)
 Dim kind
 WaitSap ses, stage, "wnd[0]/sbar", READY_SECONDS
 kind = UCase(CStr(ses.findById("wnd[0]/sbar").MessageType))
 If kind = "E" Or kind = "A" Then RaiseCaptureError "SAP_STATUS_ERROR:" & stage
 WaitSap ses, stage, controlId, READY_SECONDS
End Sub

Sub SetSelection(ses, stage, controlId, value)
 WaitSap ses, stage, controlId, READY_SECONDS
 ses.findById(controlId).Text = value
End Sub

Sub PressEnter(ses, stage)
 WaitSap ses, stage, "wnd[0]", READY_SECONDS
 ses.findById("wnd[0]").sendVKey 0
End Sub

Function WaitResultTree(ses)
 Dim started, tree, keys, node
 started = Now
 Do
  WaitSap ses, "RESULT_TREE", CK_TREE, READY_SECONDS
  Set tree = ses.findById(CK_TREE)
  keys = GetKeys(tree)
  If IsArray(keys) Then
   For Each node In keys
    WaitSap ses, "RESULT_TREE_NODE", CK_TREE, READY_SECONDS
    If LCase(Trim(TryMethod(tree, "text", node))) = "ending inventory" Then
     Set WaitResultTree = tree
     Exit Function
    End If
   Next
  End If
  If DateDiff("s", started, Now) >= READY_SECONDS Then RaiseCaptureError "SAP_READY_TIMEOUT:ENDING_INVENTORY"
  WScript.Sleep 150
 Loop
End Function

Sub CapturePrice(material, plant, period, reportYear, target)
 Dim tree, log, keys, cols, node, col, label, head
 Dim priceCol, currencyCol, priceFallback, currencyFallback, price, currencyValue
 WaitSap session, "OPEN_CKM3N", "wnd[0]/tbar[0]/okcd", READY_SECONDS
 If Len(Trim(session.findById("wnd[0]/tbar[0]/okcd").Text))>0 Then RaiseCaptureError "SAP_COMMAND_FIELD_IN_USE"
 SetSelection session, "OPEN_CKM3N", "wnd[0]/tbar[0]/okcd", "/nCKM3N"
 PressEnter session, "OPEN_CKM3N"
 AfterEnter session, "SELECTION_SCREEN", "wnd[0]/usr/ctxtMLKEY-MATNR"
 SetSelection session, "SET_MATERIAL", "wnd[0]/usr/ctxtMLKEY-MATNR", material
 SetSelection session, "SET_PLANT", "wnd[0]/usr/ctxtMLKEY-WERKS_ML_PRODUCTIVE", plant
 SetSelection session, "SET_PERIOD", "wnd[0]/usr/txtMLKEY-POPER", period
 SetSelection session, "SET_YEAR", "wnd[0]/usr/txtMLKEY-BDATJ", reportYear
 PressEnter session, "EXECUTE_REPORT"
 AfterEnter session, "REPORT_SCREEN", "wnd[0]/usr/cmbMLKEY-CKM3_VIEW"
 If SelectPriceDeterminationView(session, target & ".view.log") <> "OK" Then RaiseCaptureError "SAP_PRICE_VIEW_NOT_VERIFIED:REPORT_SCREEN"
 Set tree = WaitResultTree(session)
 keys = GetKeys(tree)
 If IsEmpty(keys) Then RaiseCaptureError "Tree CKM3N kosong: " & material
 WaitSap session, "READ_COLUMNS", CK_TREE, READY_SECONDS
 cols = GetColumnList(tree)
 Set log = fso.CreateTextFile(target & ".columns.log", True, True)
 For Each col In cols
  WaitSap session, "READ_COLUMN_TITLE", CK_TREE, READY_SECONDS
  head = ""
  On Error Resume Next
  head = Trim(CStr(tree.GetColumnTitleFromName(col)))
  Err.Clear
  On Error GoTo 0
  log.WriteLine "[" & col & "] [" & head & "]"
  If LCase(head) = "price" Then priceCol = col
  If LCase(head) = "currency" Then currencyCol = col
  If UCase(Replace(Trim(col), " ", "")) = "C6" Then priceFallback = col
  If UCase(Replace(Trim(col), " ", "")) = "C7" Then currencyFallback = col
 Next
 log.Close
 If priceCol = "" And currencyCol = "" And UBound(cols) >= 6 Then
  priceCol = priceFallback
  currencyCol = currencyFallback
 End If
 If priceCol = "" Or currencyCol = "" Then RaiseCaptureError "Kolom Price/Currency tidak teridentifikasi: " & material
 Set log = fso.CreateTextFile(target, True, True)
 log.WriteLine "Category" & vbTab & "Price" & vbTab & "Currency"
 For Each node In keys
  WaitSap session, "READ_NODE", CK_TREE, READY_SECONDS
  label = Trim(TryMethod(tree, "text", node))
  If LCase(label) = "cumulative inventory" Or LCase(label) = "ending inventory" Then
   WaitSap session, "READ_PRICE", CK_TREE, READY_SECONDS
   price = Trim(TryItemText(tree, node, priceCol))
   WaitSap session, "READ_CURRENCY", CK_TREE, READY_SECONDS
   currencyValue = Trim(TryItemText(tree, node, currencyCol))
   log.WriteLine label & vbTab & price & vbTab & currencyValue
  End If
 Next
 log.Close
End Sub

Sub RaiseCaptureError(message)
 Err.Raise 513, "CKM3N", message
End Sub

Function SelectPriceDeterminationView(ses, diagnosticPath)
 Dim logger, root, candidates, combo, entryList, ent, n, r, currentText, candidateKey, candidateText, found, target, e
 Set logger = fso.CreateTextFile(diagnosticPath, True, True)
 logger.WriteLine "CKM3N View diagnostic. Target: Price Determination Structure"
 SelectPriceDeterminationView = "Dropdown View tidak ditemukan"
 WaitSap ses, "FIND_PRICE_VIEW", "wnd[0]/usr", READY_SECONDS
 On Error Resume Next
 Err.Clear
 Set root = ses.findById("wnd[0]/usr")
 If Err.Number <> 0 Then
  SelectPriceDeterminationView = "Area /usr tidak tersedia: " & Err.Description
  Err.Clear: logger.Close: Exit Function
 End If
 Err.Clear
 Set candidates = CreateObject("Scripting.Dictionary")
 FindViewCombos root, candidates
 logger.WriteLine "Combo ditemukan: " & candidates.Count
 For Each combo In candidates.Keys
  Err.Clear
  Set target = ses.findById(CStr(combo))
  If Err.Number = 0 Then
   currentText = CStr(target.Text)
   logger.WriteLine "Combo: " & CStr(combo) & " | Current: " & currentText
   If InStr(1, currentText, "Price Determination Structure", vbTextCompare) > 0 Then
    SelectPriceDeterminationView = "OK"
    logger.WriteLine "View sudah sesuai"
    Exit For
   End If
   Err.Clear
   Set entryList = target.Entries
   If Err.Number = 0 Then
    For n = 0 To entryList.Count - 1
     Err.Clear
     Set ent = entryList.ElementAt(n)
     candidateText = CStr(ent.Value)
     candidateKey = CStr(ent.Key)
     logger.WriteLine "  Option: " & candidateKey & " = " & candidateText
     If InStr(1, candidateText, "Price Determination Structure", vbTextCompare) > 0 Then
      On Error GoTo 0
      WaitSap ses, "SELECT_PRICE_VIEW", CStr(combo), READY_SECONDS
      ses.findById(CStr(combo)).Key = candidateKey
      PressEnter ses, "REFRESH_PRICE_VIEW"
      AfterEnter ses, "CONFIRM_PRICE_VIEW", CStr(combo)
      If CStr(ses.findById(CStr(combo)).Key) <> candidateKey Then RaiseCaptureError "SAP_PRICE_VIEW_NOT_VERIFIED:CONFIRM_PRICE_VIEW"
      SelectPriceDeterminationView = "OK"
      logger.WriteLine "View dipilih: " & candidateKey
      logger.Close
      Exit Function
     End If
    Next
   End If
  End If
  If SelectPriceDeterminationView = "OK" Then Exit For
 Next
 If SelectPriceDeterminationView <> "OK" Then logger.WriteLine "Target tidak ditemukan. Kirim file ini untuk kalibrasi."
 Err.Clear
 On Error GoTo 0
 logger.Close
End Function

Sub FindViewCombos(parent, result)
 Dim n, child, childType, id
 On Error Resume Next
 For n = 0 To parent.Children.Count - 1
  Err.Clear
  Set child = parent.Children(CInt(n))
  If Err.Number = 0 Then
   childType = CStr(child.Type)
   id = CStr(child.Id)
   If LCase(childType) = "guicombobox" Then
    If Not result.Exists(id) Then result.Add id, True
   Else
    FindViewCombos child, result
   End If
  End If
 Next
 Err.Clear
 On Error GoTo 0
End Sub

Function GetKeys(t)
 Dim obj, arr(), z, n, idx, list
 On Error Resume Next
 Err.Clear
 obj = t.GetAllNodeKeys()
 If Err.Number <> 0 Then
  Err.Clear
  Set obj = t.GetAllNodeKeys()
 End If
 If Err.Number <> 0 Then
  Err.Clear: GetKeys = Empty: Exit Function
 End If
 ' SAP GUI can expose node keys as a native VBScript array.
 ' Returning it directly avoids O(n^2) ReDim Preserve copying.
 If IsArray(obj) Then
  If UBound(obj) < LBound(obj) Then
   GetKeys = Empty
  Else
   GetKeys = obj
  End If
  Err.Clear: On Error GoTo 0: Exit Function
 End If
 ' Other SAP GUI versions expose an enumerator/collection.
 ' Count keys first using Collection, allocate result only once.
 Set list = CreateObject("Scripting.Dictionary")
 If Err.Number = 0 Then
  For Each z In obj
   list.Add CStr(list.Count), CStr(z)
  Next
  If Err.Number = 0 Then
   n = list.Count
   If n > 0 Then
    ReDim arr(n - 1)
    For idx = 0 To n - 1
     arr(idx) = CStr(list.Item(CStr(idx)))
    Next
    GetKeys = arr
   Else
    GetKeys = Empty
   End If
   On Error GoTo 0: Exit Function
  End If
 End If
 Err.Clear
 ' Compatibility fallback: Collection is available in every WSH installation.
 Set list = Nothing
 GetKeys = Empty
 On Error GoTo 0
End Function
Function GetColumnList(t)
 Dim obj, arr(), n, z, sample
 n = -1
 On Error Resume Next
 Err.Clear
 obj = t.ColumnOrder
 If Err.Number <> 0 Then
  Err.Clear
  Set obj = t.ColumnOrder
 End If
 If Err.Number = 0 Then
  For Each z In obj
   n = n + 1: ReDim Preserve arr(n): arr(n) = CStr(z)
  Next
 End If
 Err.Clear
 On Error GoTo 0
 If n = -1 Then
  ReDim arr(0): arr(0) = "C           1"
 End If
 GetColumnList = arr
End Function
Function TryMethod(t, kind, key)
 On Error Resume Next
 Err.Clear
 If kind = "parent" Then
  TryMethod = CStr(t.GetParent(key))
 Else
  TryMethod = CStr(t.GetNodeTextByKey(key))
 End If
 If Err.Number <> 0 Then TryMethod = "": Err.Clear
 On Error GoTo 0
End Function
Function TryItemText(t, key, col)
 On Error Resume Next
 Err.Clear
 TryItemText = CStr(t.GetItemText(key,col))
 If Err.Number <> 0 Then TryItemText = "": Err.Clear
 On Error GoTo 0
End Function
Sub Fail(reason, code)
 WScript.Echo "ERROR: " & reason
 WScript.Quit code
End Sub
