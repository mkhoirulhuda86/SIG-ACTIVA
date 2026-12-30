#Requires -Version 7.2
[CmdletBinding()]
param([string]$PythonExe=(Get-Command python.exe -ErrorAction Stop).Source)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=(Resolve-Path -LiteralPath $PSScriptRoot).Path
$runtime=Split-Path -Parent $root
$fixture=Join-Path $root ('hpp-offline-test-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $fixture
$fixtureHpp=Join-Path $fixture 'hpp'
$null=New-Item -ItemType Directory -Path $fixtureHpp
$exe=Join-Path $PSHOME 'pwsh.exe'
$cscript=Join-Path $env:SystemRoot 'System32\cscript.exe'
$envNames=@('SIG_ACTIVA_SAP_SESSION_ID','SIG_ACTIVA_SAP_PROFILE','SIG_ACTIVA_HPP_SAP_PROFILE','HPP_FIXTURE_CASE','HPP_FIXTURE_MARKER')
$prior=@{}
foreach($name in $envNames){$prior[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
function Check([bool]$ok,[string]$message){if(-not $ok){throw $message}}
function Write-Utf8($path,$data){[IO.File]::WriteAllText($path,$data,[Text.UTF8Encoding]::new($false))}
try{
 # Compiling a disposable copy with a first-statement exit never binds to SAP.
 foreach($vbs in @((Join-Path $root 'CKM3N_Worker.vbs'),(Join-Path $root 'COOIS_COGM.vbs'),(Join-Path $runtime 'Return-HppSapHome.vbs'))){
  $raw=[IO.File]::ReadAllText($vbs)
  Check ($raw.StartsWith('Option Explicit')) 'VBS source did not begin with Option Explicit'
  $safe=Join-Path $fixture ([IO.Path]::GetFileName($vbs))
  Write-Utf8 $safe ($raw.Replace('Option Explicit',('Option Explicit'+[Environment]::NewLine+'WScript.Quit 0')))
  & $cscript //nologo $safe
  Check ($LASTEXITCODE -eq 0) ('VBS syntax failed: '+[IO.Path]::GetFileName($vbs))
 }
 foreach($file in @((Join-Path $root 'Run-HppEngine.ps1'),(Join-Path $root 'HppManagedScript.ps1'),(Join-Path $runtime 'HppExistingScript.ps1'))){
  $tokens=$null;$errors=$null
  $null=[Management.Automation.Language.Parser]::ParseFile($file,[ref]$tokens,[ref]$errors)
  Check ($errors.Count -eq 0) ('PowerShell syntax failed: '+[IO.Path]::GetFileName($file))
 }
 Copy-Item -LiteralPath (Join-Path $root 'Run-HppEngine.ps1') -Destination $fixtureHpp
 Copy-Item -LiteralPath (Join-Path $root 'HppManagedScript.ps1') -Destination $fixtureHpp
 Copy-Item -LiteralPath (Join-Path $runtime 'HppExistingScript.ps1') -Destination $fixture
 Write-Utf8 (Join-Path $fixture 'Return-HppSapHome.vbs') "WScript.Quit 0"
 Write-Utf8 (Join-Path $fixtureHpp 'CKM3N_Worker.vbs') "WScript.Quit 0"
 # No SAP/Excel COM in any fixture. This just emits synthetic SpreadsheetML.
 $fakeCoois=@'
Option Explicit
Dim fso,x,t,stream,marker
Set fso=CreateObject("Scripting.FileSystemObject")
Set x=CreateObject("WScript.Shell").Environment("PROCESS")
Set marker=fso.CreateTextFile(x("HPP_FIXTURE_MARKER"),True,False)
marker.WriteLine "READ_STARTED":marker.Close
Set stream=CreateObject("ADODB.Stream")
stream.Type=2:stream.Charset="utf-8":stream.Open
stream.WriteText "<Workbook xmlns=""urn:schemas-microsoft-com:office:spreadsheet"" xmlns:ss=""urn:schemas-microsoft-com:office:spreadsheet""><Worksheet ss:Name=""COOIS""><Table>"
Row "Order","Plant","Material Number","Material description","Basic finish date","System Status","Delivered qty","Unit"
Row "1","7301","M001","Fixture A","2026-11-15","TECO DLV","4,5","TO"
Row "2","7301","M001","Fixture A","2026-11-16","TECO DLV","1,5","TO"
Row "3","7302","M001","Fixture A","2026-11-17","TECO DLV","2,25","TO"
stream.WriteText "</Table></Worksheet></Workbook>"
stream.SaveToFile WScript.Arguments(0),2
stream.Close
Sub Row(a,b,c,d,e,f,g,h)
 Dim z
 stream.WriteText "<Row>"
 For Each z In Array(a,b,c,d,e,f,g,h)
  stream.WriteText "<Cell><Data ss:Type=""String"">"&z&"</Data></Cell>"
 Next
 stream.WriteText "</Row>"
End Sub
'@
 Write-Utf8 (Join-Path $fixtureHpp 'COOIS_COGM.vbs') $fakeCoois
 $fakePython=@'
import pathlib, sys, os
case = os.environ.get("HPP_FIXTURE_CASE", "")
if sys.argv[1] == "--check-primary":
    sys.exit(75 if case == "busy" else 0)
for line in pathlib.Path(sys.argv[1]).read_text(encoding="utf-16").splitlines():
    material, plant, path = line.split("\t")
    currency = "USD" if case == "bad-price" else "IDR"
    price = "12.300,40" if plant == "7301" else "12.000.000,00"
    pathlib.Path(path).write_text("Category\tPrice\tCurrency\n"
                                  f"Ending Inventory\t{price}\t{currency}\n",encoding="utf-16")
'@
 Write-Utf8 (Join-Path $fixtureHpp 'ckm3n_parallel.py') $fakePython
 $profile=Join-Path $fixture 'profile.json'
 Write-Utf8 $profile '{"system":"TST","client":"100","sapUser":"FIXTURE","connection":"MOCK_ONLY"}'
 $request=Join-Path $fixture 'request.json'
 Write-Utf8 $request '{"year":2026,"period":11,"scope":[{"code":"M001","plant":"7301","name":"Fixture A"},{"code":"M001","plant":"7302","name":"Fixture A"},{"code":"M002","plant":"7303","name":"Fixture B"}],"optionalEmptyScope":[{"code":"M002","plant":"7303"}]}'
 $env:SIG_ACTIVA_SAP_PROFILE=$profile
 $env:SIG_ACTIVA_HPP_SAP_PROFILE=$profile
 $env:SIG_ACTIVA_SAP_SESSION_ID='/app/con[0]/ses[1]'
 $env:HPP_FIXTURE_MARKER=Join-Path $fixture 'synthetic-read-started.txt'
 $entry=Join-Path $fixtureHpp 'HppManagedScript.ps1'
 function Run-Entry([string]$case,[string]$target,[string]$path=$entry){
  $env:HPP_FIXTURE_CASE=$case
  if($path -eq $entry){
    & $exe -NoProfile -NonInteractive -File $path -RequestPath $request -ResultPath $target -RuntimeRoot $fixture -PythonExe $PythonExe
  }else{
    & $exe -NoProfile -NonInteractive -File $path -RequestPath $request -ResultPath $target -PythonExe $PythonExe
  }
 }
 $out=Join-Path $fixture 'good.json'
 Run-Entry 'busy' $out
 Check ($LASTEXITCODE -eq 75 -and -not (Test-Path -LiteralPath $out) -and -not (Test-Path -LiteralPath $env:HPP_FIXTURE_MARKER)) 'Busy fixture must defer before extraction'
 Run-Entry '' $out
 Check ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $env:HPP_FIXTURE_MARKER)) 'Managed actual entrypoint failed synthetic extraction'
 $result=Get-Content -LiteralPath $out -Raw|ConvertFrom-Json
 Check ($result.mode -eq 'SAP_SCRIPT' -and $result.rows.Count -eq 3) 'Wrong output shape'
 Check ($result.rows[0].cogm -eq '12300.40' -and [decimal]$result.rows[0].deliveryQty -eq 6) 'Wrong first price or summed quantity'
 Check ([decimal]$result.rows[1].cogm -eq 12000 -and [decimal]$result.rows[1].deliveryQty -eq 2.25) 'Wrong large-price divisor or second plant'
 Check ($null -eq $result.rows[2].cogm -and $null -eq $result.rows[2].deliveryQty) 'Optional row behavior changed'
 $legacyOut=Join-Path $fixture 'compat.json'
 Run-Entry 'busy' $legacyOut (Join-Path $fixture 'HppExistingScript.ps1')
 Check ($LASTEXITCODE -eq 75 -and -not (Test-Path -LiteralPath $legacyOut)) 'Compatibility defer exit code was not propagated'
 Run-Entry '' $legacyOut (Join-Path $fixture 'HppExistingScript.ps1')
 Check ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $legacyOut)) 'Compatibility entrypoint failed'
 Check ((Get-Content -LiteralPath $legacyOut -Raw) -ceq (Get-Content -LiteralPath $out -Raw)) 'Compatibility output differs'
 $badOut=Join-Path $fixture 'bad.json'
 Run-Entry 'bad-price' $badOut
 Check ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 75 -and -not (Test-Path -LiteralPath $badOut)) 'Bad CKM3N source must fail rather than defer/publish'
 Write-Host 'PASS: HPP syntax, preflight defer, managed and compatibility entrypoints, financial output parity, optional scope and rejection.'
}finally{
 foreach($name in $prior.Keys){[Environment]::SetEnvironmentVariable($name,$prior[$name],'Process')}
 $checked=(Resolve-Path -LiteralPath $fixture -ErrorAction Stop).Path
 if(-not $checked.StartsWith($root.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $checked) -cnotmatch '^hpp-offline-test-[a-f0-9]{32}$'){throw 'Unsafe test cleanup path'}
 Remove-Item -LiteralPath $checked -Recurse -Force
}
# Expected bad-currency subprocess must return nonzero; all checks above and cleanup passed.
exit 0
