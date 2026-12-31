# Native Excel worksheet capture. Called only after exact job-owned Excel readiness.
[CmdletBinding()]
param([ValidateSet('snapshot','capture','close-saved')][string]$Mode,
 [string]$SnapshotPath,
 [string]$OutputPath,
 [string]$SavedDirectory,
 [string]$SavedSuffix)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class TbExcelNative {
 delegate bool Callback(IntPtr h, IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback c, IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,Callback c,IntPtr l);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr h,uint id,ref Guid iid,out IntPtr result);
 static string ClassOf(IntPtr h) {var s=new StringBuilder(128);GetClassName(h,s,128);return s.ToString();}
 public static uint Pid(long h) {uint p;GetWindowThreadProcessId(new IntPtr(h),out p);return p;}
 public static long[] Sheets() {
  var found=new List<long>();
  EnumWindows((h,l)=>{if(ClassOf(h)=="XLMAIN")EnumChildWindows(h,(c,x)=>{if(ClassOf(c)=="EXCEL7")found.Add(c.ToInt64());return true;},IntPtr.Zero);return true;},IntPtr.Zero);
  return found.ToArray();
 }
 public static object Window(long h) {
  var iid=new Guid("00020400-0000-0000-C000-000000000046"); IntPtr p;
  int hr=AccessibleObjectFromWindow(new IntPtr(h),0xFFFFFFF0,ref iid,out p);
  if(hr!=0 || p==IntPtr.Zero) Marshal.ThrowExceptionForHR(hr!=0?hr:unchecked((int)0x80004005));
  try{return Marshal.GetObjectForIUnknown(p);}finally{Marshal.Release(p);}
 }
}
"@
function Set-TbCaptureState([string]$code){
 [IO.File]::WriteAllText((Join-Path (Split-Path -Parent $SnapshotPath) 'excel-capture-state.txt'),$code)
}
function Stop-Tb([string]$code){Set-TbCaptureState $code;throw $code}
function Get-TbWorkbookIdentity([long]$processId,[string]$fullName){
 if($processId -le 0 -or [string]::IsNullOrWhiteSpace($fullName)){throw 'TB_EXCEL_IDENTITY_MISSING'}
 # Keep only a digest in the job snapshot, not private workbook filenames.
 return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes(("$processId|"+$fullName).ToUpperInvariant())))
}
function Test-TbNewWindow([long]$processId,[long]$handle,[long[]]$blockedPids,[long[]]$oldHandles){
 return ($processId -gt 0 -and $handle -gt 0 -and $processId -notin $blockedPids -and $handle -notin $oldHandles)
}
function Test-TbNewWorkbook([string]$identity,[string[]]$oldIdentities){
 return (-not [string]::IsNullOrWhiteSpace($identity) -and $identity -notin $oldIdentities)
}
if($Mode -eq 'close-saved'){
 # Only the three exact per-lane export paths with completed save evidence.
 if($SavedSuffix -cnotmatch '^-(01-15|16-30)-[a-f0-9]{12}$' -or [string]::IsNullOrWhiteSpace($SavedDirectory)){throw 'TB_SAVED_SCOPE'}
 $dir=Get-Item -LiteralPath $SavedDirectory
 if(-not $dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $dir.Name -cne 'tb7000-native' -or $dir.FullName -ine $SavedDirectory){throw 'TB_SAVED_SCOPE'}
 $expected=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($gl in @('68140005','68140006','68140007')){
  $stem=Join-Path $dir.FullName ("FBL3N-"+$gl+$SavedSuffix)
  $file=Get-Item -LiteralPath ($stem+'.XML') -ErrorAction SilentlyContinue
  $done=Get-Item -LiteralPath ($stem+'.export-done') -ErrorAction SilentlyContinue
  $ready=Get-Item -LiteralPath ($stem+'.save-ready') -ErrorAction SilentlyContinue
  if($null -eq $file -or $null -eq $done -or $null -eq $ready){continue}
  if($file.PSIsContainer -or $done.PSIsContainer -or $ready.PSIsContainer -or (($file.Attributes -bor $done.Attributes -bor $ready.Attributes) -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -lt 256){continue}
  if([IO.File]::ReadAllText($done.FullName) -cne 'DONE' -or [IO.File]::ReadAllText($ready.FullName) -cne 'XML'){continue}
  [void]$expected.Add($file.FullName)
 }
 $closed=0;$retained=0
 if($expected.Count -gt 0){
  # Multiple passes catch Office's asynchronous workbook open, without
  # changing the foreground or waiting on SAP or an unrelated workbook.
  for($pass=0;$pass -lt 4;$pass++){
   $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
   $retained=0
   foreach($h in [TbExcelNative]::Sheets()){
    try{
     $w=[TbExcelNative]::Window($h);$book=$w.Parent
     $path=[string]$book.FullName
     if(-not $expected.Contains($path) -or -not $seen.Add("$([TbExcelNative]::Pid($h))|$path")){continue}
     if(-not $book.Saved){$retained++;continue}
     $book.Close($false);$closed++
    }catch{continue}
   }
   if($pass -lt 3){Start-Sleep -Milliseconds 750}
  }
 }
 Write-Output "TB_EXPORT_LANE_CLEANUP: closed=$closed retained=$retained expected=$($expected.Count)"
 return
}
if([string]::IsNullOrWhiteSpace($SnapshotPath)){throw 'TB_EXCEL_SNAPSHOT_PATH_MISSING'}
$ownedHwnd=0L
if(-not [long]::TryParse($env:TB_M1_EXCEL_HWND,[ref]$ownedHwnd) -or $ownedHwnd -eq 0){Stop-Tb 'TB_EXCEL_OWNER_MISSING'}
$ownedPid=[TbExcelNative]::Pid($ownedHwnd)
if($ownedPid -eq 0 -or [string]::IsNullOrWhiteSpace($env:TB_M1_EXCEL_PATH)){Stop-Tb 'TB_EXCEL_OWNER_MISSING'}
if($Mode -eq 'snapshot'){
 if(Test-Path -LiteralPath $SnapshotPath){Stop-Tb 'TB_EXCEL_SNAPSHOT_EXISTS'}
 $pids=@(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | ForEach-Object {$_.Id})
 if($ownedPid -notin $pids){Stop-Tb 'TB_EXCEL_OWNER_MISSING'}
 # Snapshot existing native window handles and workbook identity digests only.
 # An already-running empty Excel process may be reused by SAP after export.
 $oldHandles=@([TbExcelNative]::Sheets())
 $oldIdentities=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 $blockedPids=[Collections.Generic.HashSet[long]]::new()
 $unboundHandles=[Collections.Generic.List[long]]::new()
 foreach($h in $oldHandles){
  $p=[TbExcelNative]::Pid($h)
  if($p -le 0){continue}
  $ok=$false
  for($retry=0;$retry -lt 12 -and -not $ok;$retry++){
   try{
    $window=[TbExcelNative]::Window($h)
    $app=$window.Application
    $appPid=[TbExcelNative]::Pid([long]$app.Hwnd)
    $count0=[int]$app.Workbooks.Count
    if($appPid -ne $p -and -not ($env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT -eq '1' -and $appPid -eq 0 -and [TbExcelNative]::Pid($h) -eq $p)){throw 'TB_EXCEL_SNAPSHOT_IDENTITY'}
    $identities=[Collections.Generic.List[string]]::new()
    for($i=1;$i -le $count0;$i++){$identities.Add((Get-TbWorkbookIdentity $p ([string]$app.Workbooks.Item($i).FullName)))}
    if($identities.Count -ne $count0 -or [int]$app.Workbooks.Count -ne $count0 -or [TbExcelNative]::Pid($h) -ne $p){throw 'TB_EXCEL_SNAPSHOT_IDENTITY'}
    foreach($i0 in $identities){[void]$oldIdentities.Add($i0)}
    $ok=$true
   }catch{if($retry -lt 11){Start-Sleep -Milliseconds 250}}
  }
  if(-not $ok){
   # Excel can keep an EXCEL7 placeholder that has no Application/Parent.
   # Record the actual native handle; never treat it as an owned workbook.
   if($env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT -eq '1'){
    try{$placeholder=[TbExcelNative]::Window($h);$parent=$null;try{$parent=$placeholder.Parent}catch{}
     if($null -eq $parent -and [TbExcelNative]::Pid($h) -eq $p){$unboundHandles.Add($h);continue}
    }catch{}
   }
   [void]$blockedPids.Add($p)
  }
 }
 if($blockedPids.Contains($ownedPid) -or -not $oldIdentities.Contains((Get-TbWorkbookIdentity $ownedPid $env:TB_M1_EXCEL_PATH))){Stop-Tb 'TB_EXCEL_OWNER_SNAPSHOT_FAILED'}
 if($env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT -eq '1' -and $blockedPids.Count -gt 0){Stop-Tb 'TB_EXCEL_EXISTING_SNAPSHOT_UNAVAILABLE'}
 $placeholderPids=@{};foreach($prior in $unboundHandles){$placeholderPids[[string]$prior]=[TbExcelNative]::Pid($prior)}
 $record=@{placeholderPids=$placeholderPids;ownedPid=$ownedPid;ownedHwnd=$ownedHwnd;existingPids=$pids;oldHandles=$oldHandles;oldIdentities=@($oldIdentities);blockedPids=@($blockedPids);unboundHandles=@($unboundHandles)}
 [IO.File]::WriteAllText($SnapshotPath,($record|ConvertTo-Json -Compress -Depth 4))
 Set-TbCaptureState 'SNAPSHOT_READY'
 return
}
if(-not (Test-Path -LiteralPath $SnapshotPath -PathType Leaf) -or [string]::IsNullOrWhiteSpace($OutputPath) -or (Test-Path -LiteralPath $OutputPath)){Stop-Tb 'TB_EXCEL_CAPTURE_SCOPE'}
$record=Get-Content -LiteralPath $SnapshotPath -Raw|ConvertFrom-Json
if($record.ownedPid -ne $ownedPid -or $record.ownedHwnd -ne $ownedHwnd -or $ownedPid -notin @($record.existingPids)){Stop-Tb 'TB_EXCEL_CAPTURE_SCOPE'}
Set-TbCaptureState 'WAITING_FOR_UNIQUE_REPORT'
$stopwatch=[Diagnostics.Stopwatch]::StartNew()
$source=$null;$sourceIdentity='';$sourcePid=0L;$sourceHandle=0L
while($stopwatch.Elapsed.TotalSeconds -lt 120){
 $reportCandidates=[Collections.Generic.List[object]]::new()
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($handle in [TbExcelNative]::Sheets()){
  $pid0=[TbExcelNative]::Pid($handle)
  if(-not (Test-TbNewWindow $pid0 $handle @($record.blockedPids) @($record.oldHandles))){continue}
  try{
   $window=[TbExcelNative]::Window($handle)
   $app=$window.Application
   $appPid=[TbExcelNative]::Pid([long]$app.Hwnd)
   if($appPid -ne $pid0 -and -not ($env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT -eq '1' -and $appPid -eq 0 -and [TbExcelNative]::Pid($handle) -eq $pid0)){continue}
   if($pid0 -eq $ownedPid){
    $hasOwned=$false
    foreach($book in $app.Workbooks){if([string]$book.FullName -ieq $env:TB_M1_EXCEL_PATH){$hasOwned=$true}}
    if(-not $hasOwned){continue}
   }
   # Read only the workbook attached to the new native worksheet window.
   $book=$window.Parent
   $key=Get-TbWorkbookIdentity $pid0 ([string]$book.FullName)
   # If an old EXCEL7 placeholder later exposes a workbook, it must not
   # be the candidate. The same old HWND must still exist untouched.
   $oldConflict=$false
   foreach($prior in @($record.unboundHandles)){
    if([long]$record.placeholderPids.PSObject.Properties[[string]$prior].Value -eq $pid0){
     if($prior -notin @([TbExcelNative]::Sheets()) -or [TbExcelNative]::Pid($prior) -ne $pid0){$oldConflict=$true;break}
     try{$priorBook=[TbExcelNative]::Window($prior).Parent
      if($null -ne $priorBook -and (Get-TbWorkbookIdentity $pid0 ([string]$priorBook.FullName)) -ceq $key){$oldConflict=$true;break}
     }catch{}
    }
   }
   if($oldConflict){continue}
   if(-not (Test-TbNewWorkbook $key @($record.oldIdentities))){continue}
   if(-not [string]::IsNullOrEmpty([string]$book.Path)){continue}
   if([string]$book.Name -notmatch '^Worksheet in Basis( \(\d+\))?$'){continue}
   if([string]$book.Worksheets.Item(1).Cells.Item(2,3).Value2 -ine 'FS Item/Account'){continue}
   if($seen.Add($key)){$reportCandidates.Add([pscustomobject]@{Book=$book;Pid=$pid0;Handle=$handle;Identity=$key})}

  }catch{continue}
 }
 if($reportCandidates.Count -gt 1){Stop-Tb 'TB_EXCEL_AMBIGUOUS_REPORT'}
 if($reportCandidates.Count -eq 1){$only=$reportCandidates[0];$source=$only.Book;$sourcePid=$only.Pid;$sourceHandle=$only.Handle;$sourceIdentity=$only.Identity;break}
 Start-Sleep -Milliseconds 250
}
if($null -eq $source){Stop-Tb 'TB_EXCEL_REPORT_NOT_FOUND'}
Set-TbCaptureState 'UNIQUE_REPORT_FOUND'
# One bulk Value2 copy, preserving the proven numeric representation and avoiding source SaveAs.
$range=$source.Worksheets.Item(1).UsedRange
$data=$range.Value2
if($data -isnot [Array] -or $data.Rank -ne 2 -or $data.GetLength(0) -le 10 -or $data.GetLength(1) -lt 3){Stop-Tb 'TB_EXCEL_REPORT_SHAPE'}
$destApp=$null;$destBook=$null;$destOwned=$false
$beforeDest=@(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | ForEach-Object {$_.Id})
try{
 $destApp=New-Object -ComObject Excel.Application
 $destPid=[TbExcelNative]::Pid([long]$destApp.Hwnd)
 if($destPid -eq 0 -or $destPid -in $beforeDest -or [int]$destApp.Workbooks.Count -ne 0){Stop-Tb 'TB_EXCEL_DEST_OWNER'}
 $destOwned=$true
 $destBook=$destApp.Workbooks.Add(-4167)
 $sheet=$destBook.Worksheets.Item(1)
 $sheet.Name='TB Raw'
 $target=$sheet.Range($sheet.Cells.Item(1,1),$sheet.Cells.Item($data.GetLength(0),$data.GetLength(1)))
 $target.Value2=$data
 $destBook.SaveAs($OutputPath,51)
}finally{
 if($null -ne $destBook){$destBook.Close($false)}
 if($destOwned -and $null -ne $destApp -and [int]$destApp.Workbooks.Count -eq 0){$destApp.Quit()}
}
# Do not close the source unless the same existing pinned fiscal/content validator accepts the output.
$count=& $env:SIG_ACTIVA_TB7000_PYTHON -I (Join-Path $PSScriptRoot 'Validate-Tb7000Live.py') '--m1' $OutputPath
if($LASTEXITCODE -ne 0 -or $count -cnotmatch '^\d+$'){Stop-Tb 'TB_EXCEL_FISCAL_VALIDATION'}
Set-TbCaptureState 'RAW_FISCAL_VALIDATED'
foreach($prior in @($record.unboundHandles)){
 if([long]$record.placeholderPids.PSObject.Properties[[string]$prior].Value -eq $sourcePid){
  if($prior -notin @([TbExcelNative]::Sheets()) -or [TbExcelNative]::Pid($prior) -ne $sourcePid){Stop-Tb 'TB_EXCEL_EXISTING_WINDOW_CHANGED'}
  try{$priorBook=[TbExcelNative]::Window($prior).Parent;if($null -ne $priorBook -and (Get-TbWorkbookIdentity $sourcePid ([string]$priorBook.FullName)) -ceq $sourceIdentity){Stop-Tb 'TB_EXCEL_EXISTING_BOOK_CHANGED'}}
  catch{if($_.Exception.Message -eq 'TB_EXCEL_EXISTING_BOOK_CHANGED'){throw}}
 }
}
$confirmed=[TbExcelNative]::Window($sourceHandle).Parent
$confirmedAppPid=[TbExcelNative]::Pid([long]$confirmed.Application.Hwnd)
if([TbExcelNative]::Pid($sourceHandle) -eq $sourcePid -and (Get-TbWorkbookIdentity $sourcePid ([string]$confirmed.FullName)) -ceq $sourceIdentity -and ($confirmedAppPid -eq $sourcePid -or ($env:TB_M1_REQUIRE_COMPLETE_SNAPSHOT -eq '1' -and $confirmedAppPid -eq 0)) -and (Get-TbWorkbookIdentity $sourcePid ([string]$source.FullName)) -eq $sourceIdentity -and (Test-TbNewWorkbook $sourceIdentity @($record.oldIdentities)) -and [string]$source.Path -eq '' -and [string]$source.Name -match '^Worksheet in Basis( \(\d+\))?$'){
 $confirmed.Close($false)
 Set-TbCaptureState 'RAW_VALIDATED_SOURCE_CLOSED'
}else{Stop-Tb 'TB_EXCEL_SOURCE_CHANGED_AFTER_VALIDATION'}
