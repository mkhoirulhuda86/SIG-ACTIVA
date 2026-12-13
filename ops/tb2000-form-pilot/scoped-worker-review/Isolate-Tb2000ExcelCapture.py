"""Adapt only the exact pinned Adib bulk export. Never close a workbook open before SAP export."""

import argparse
from pathlib import Path


HELPERS = '''Dim tbExistingBooks

Sub SnapshotTbBooks()
    Dim xl, wb, key, i
    Set tbExistingBooks = CreateObject("Scripting.Dictionary")
    tbExistingBooks.CompareMode = 1
    Set xl = Nothing
    On Error Resume Next
    Set xl = GetObject(, "Excel.Application")
    Err.Clear
    On Error GoTo 0
    If xl Is Nothing Then Exit Sub
    For i = 1 To xl.Workbooks.Count
        Set wb = xl.Workbooks(i)
        key = CStr(wb.FullName)
        If Len(key) = 0 Then Fail "Unable to identify a workbook already open in Excel."
        tbExistingBooks(key) = True
    Next
End Sub

Function IsNewTbExport(wb)
    IsNewTbExport = False
    If tbExistingBooks.Exists(CStr(wb.FullName)) Then Exit Function
    If Len(CStr(wb.Path)) > 0 Then Exit Function
    IsNewTbExport = IsTBWorkbook(wb)
End Function

Function UniqueNewTbExport(xl)
    Dim wb, candidate, matches
    Set UniqueNewTbExport = Nothing
    Set candidate = Nothing
    matches = 0
    For Each wb In xl.Workbooks
        If IsNewTbExport(wb) Then
            matches = matches + 1
            Set candidate = wb
        End If
    Next
    If matches = 1 Then Set UniqueNewTbExport = candidate
End Function

'''

OLD_CLOSE = '''                            If Not xl Is Nothing Then
                                If xl.Workbooks.Count = 0 Then xl.Quit
                            End If
'''

START = '''    If session.Info.Transaction <> "SESSION_MANAGER" Then Fail "Expected Easy Access before TB."
    session.findById("wnd[0]/tbar[0]/okcd").Text = "/nS_PL0_86000028"
    session.findById("wnd[0]").sendVKey 0
    WaitSapReady 30
    RunTB rawTB
    If session.Children.Count <> 1 Or session.Info.Transaction <> "S_PL0_86000028" Then Fail "Unexpected screen after TB."
    session.findById("wnd[0]/tbar[0]/okcd").Text = "/n"
    session.findById("wnd[0]").sendVKey 0
    WaitSapReady 15
    If session.Info.Transaction <> "SESSION_MANAGER" Then Fail "SAP did not return to Easy Access."'''


def replace_once(vbs, marker, replacement):
    if vbs.count(marker) != 1:
        raise ValueError("Pinned Adib runtime does not match the expected export entry.")
    return vbs.replace(marker, replacement, 1)


def isolate(vbs):
    vbs = replace_once(vbs, 'Sub ConnectSap()', HELPERS + 'Sub ConnectSap()')
    vbs = replace_once(vbs, 'Dim xl, wb, sh, used, ok, probe',
                       'Dim xl, wb, sh, used, ok, probe, latestTb')
    vbs = replace_once(vbs, '    For Each wb In xl.Workbooks\n        Err.Clear\n',
                       '''    Set latestTb = Nothing
    If kind = "TB" Then
        Set latestTb = UniqueNewTbExport(xl)
        If Err.Number <> 0 Or latestTb Is Nothing Then
            Err.Clear
            Exit Function
        End If
    End If
    For Each wb In xl.Workbooks
        Err.Clear
''')
    vbs = replace_once(vbs, '            If IsTBWorkbook(wb) Then\n',
                       '            If wb Is latestTb Then\n')
    vbs = replace_once(vbs, OLD_CLOSE, '')
    vbs = replace_once(vbs, '    \' Export -> Object List -> Currency/Currency Type/FS Item -> Table -> Excel.',
                       '    SnapshotTbBooks\n\n    \' Export -> Object List -> Currency/Currency Type/FS Item -> Table -> Excel.')
    vbs = replace_once(vbs, '''If runMode = "TB" Then
    If ExcelHasOpenWorkbook() Then
        Fail "Please close all Excel workbooks before the standalone TB pull."
    End If
ElseIf runMode = "ALL" Then''', 'If runMode = "ALL" Then')
    vbs = replace_once(vbs, '\nIf runMode = "TB" Then\n    RunTB rawTB\n',
                       '\nIf runMode = "TB" Then\n' + START + '\n')
    return vbs.replace('\n', '\r\n')


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("source", type=Path)
    args.add_argument("output", type=Path)
    options = args.parse_args()
    code = options.source.read_text(encoding="utf-8-sig", errors="strict")
    with options.output.open("xb") as output:
        output.write(isolate(code).encode("ascii", errors="replace"))
