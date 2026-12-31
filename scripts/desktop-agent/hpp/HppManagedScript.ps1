[CmdletBinding()]
param([Parameter(Mandatory)][string]$RequestPath,[Parameter(Mandatory)][string]$ResultPath,[Parameter(Mandatory)][string]$RuntimeRoot,[Parameter(Mandatory)][string]$PythonExe)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$r=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
if($r.year -isnot [ValueType] -or $r.period -isnot [ValueType] -or [int]$r.year -ne $r.year -or [int]$r.period -ne $r.period -or $r.year -lt 2000 -or $r.year -gt 2100 -or $r.period -lt 1 -or $r.period -gt 12 -or @($r.scope).Count -lt 1 -or @($r.scope).Count -gt 1000){throw 'Invalid HPP period or scope'}
$engine=Join-Path $PSScriptRoot 'Run-HppEngine.ps1'
if($env:SIG_ACTIVA_SAP_SESSION_ID -cnotmatch '^/app/con\[[0-9]+\]/ses\[[0-9]+\]$'){exit 75}
if([string]::IsNullOrWhiteSpace($env:SIG_ACTIVA_SAP_PROFILE) -or
   [string]::IsNullOrWhiteSpace($env:SIG_ACTIVA_HPP_SAP_PROFILE)){throw 'HPP_PROFILE_REQUIRED'}
$profilePath=(Resolve-Path -LiteralPath $env:SIG_ACTIVA_SAP_PROFILE).Path
$hppProfilePath=(Resolve-Path -LiteralPath $env:SIG_ACTIVA_HPP_SAP_PROFILE).Path
if(-not [string]::Equals($profilePath,$hppProfilePath,[StringComparison]::OrdinalIgnoreCase)){throw 'HPP_PROFILE_MISMATCH'}
$profile=Get-Content -LiteralPath $profilePath -Raw|ConvertFrom-Json
if([string]$profile.system -cnotmatch '^[A-Za-z0-9]{3}$' -or [string]$profile.client -cnotmatch '^[0-9]{3}$' -or
   [string]::IsNullOrWhiteSpace([string]$profile.sapUser) -or [string]$profile.sapUser -match '[\r\n]'){throw 'HPP_PROFILE_INVALID'}
if(-not [IO.Path]::IsPathFullyQualified($PythonExe) -or -not (Test-Path -LiteralPath $PythonExe -PathType Leaf)){throw 'HPP_PYTHON_UNAVAILABLE'}
if(-not [IO.Path]::IsPathFullyQualified($ResultPath) -or (Test-Path -LiteralPath $ResultPath)){throw 'HPP_OUTPUT_SCOPE'}
# Only verify the reserved primary before starting extraction. No call can
# create, navigate, or close SAP GUI sessions within this readiness check.
& $PythonExe -B (Join-Path $PSScriptRoot 'ckm3n_parallel.py') '--check-primary' $profilePath
if($LASTEXITCODE -eq 75){exit 75}
if($LASTEXITCODE -ne 0){throw 'HPP_PREFLIGHT_FAILED'}
$dir=Split-Path -Parent $ResultPath
$src=Join-Path $dir ('source-'+[Guid]::NewGuid().ToString('N')+'.json')
function Return-SapAfterHpp {
 # This file is part of the same signed slot, not the mutable installed adapter.
 $v=Join-Path (Split-Path -Parent $PSScriptRoot) 'Return-HppSapHome.vbs'
 if(-not (Test-Path -LiteralPath $v -PathType Leaf)){throw 'HPP_PRIMARY_CLEANUP_PENDING'}
 $si=[Diagnostics.ProcessStartInfo]::new()
 $si.FileName=Join-Path $env:SystemRoot 'System32\cscript.exe'
 $si.UseShellExecute=$false
 $si.CreateNoWindow=$true
 $si.ArgumentList.Add('//nologo');$si.ArgumentList.Add($v)
 $si.Environment['SIG_RETURN_SYSTEM']=[string]$profile.system
 $si.Environment['SIG_RETURN_CLIENT']=[string]$profile.client
 $si.Environment['SIG_RETURN_USER']=[string]$profile.sapUser
 $si.Environment['SIG_ACTIVA_SAP_SESSION_ID']=[string]$env:SIG_ACTIVA_SAP_SESSION_ID
 $proc=[Diagnostics.Process]::Start($si)
 try{
   if(-not $proc.WaitForExit(20000)){$proc.Kill();throw 'HPP_PRIMARY_CLEANUP_PENDING'}
   if($proc.ExitCode -ne 0){throw 'HPP_PRIMARY_CLEANUP_PENDING'}
 }finally{$proc.Dispose()}
}

$prior=@{}
foreach($k in @('SIG_HPP_SYSTEM','SIG_HPP_CLIENT','SIG_HPP_USER')){$prior[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
try{
 $env:SIG_HPP_SYSTEM=[string]$profile.system
 $env:SIG_HPP_CLIENT=[string]$profile.client
 $env:SIG_HPP_USER=[string]$profile.sapUser
 # No code 75 beyond this point: the bound SAP read may have started.
 try{& $engine -Bulan ([int]$r.period) -Tahun ([int]$r.year) -JsonPath $src -PythonExe $PythonExe -SapProfilePath $profilePath *> (Join-Path $dir 'local-sap.log')}
 finally{Return-SapAfterHpp}
}finally{
 foreach($k in $prior.Keys){[Environment]::SetEnvironmentVariable($k,$prior[$k],'Process')}
}
$a=Get-Content -LiteralPath $src -Raw|ConvertFrom-Json
if($a.year -ne $r.year -or $a.period -ne $r.period -or $a.scope -cne '7STAR' -or $a.statusOrder -cne 'Semua' -or $a.priceCategory -cne 'Ending Inventory' -or @($a.rows).Count -lt 1 -or @($a.rows).Count -gt @($r.scope).Count){throw 'Wrong source scope'}
# Exact fixed-point arithmetic. The HPP wire format uses decimal text, not binary floats.
function Convert-HppScaledInteger([object]$value){
 if($value -isnot [string] -or $value -cnotmatch '\A-?[0-9]{1,26}(?:\.[0-9]{1,12})?\z'){throw 'Invalid source value'}
 $negative=$value.StartsWith('-')
 $parts=$value.TrimStart('-').Split('.')
 $fraction=if($parts.Count -eq 2){$parts[1]}else{''}
 $digits=$parts[0]+$fraction.PadRight(12,'0')
 $n=[System.Numerics.BigInteger]::Parse($digits,[Globalization.NumberStyles]::None,[Globalization.CultureInfo]::InvariantCulture)
 if($negative){return [System.Numerics.BigInteger]::Negate($n)}
 return $n
}
function Test-HppSourceAmounts($row){
 $c=Convert-HppScaledInteger $row.cogm
 $p=Convert-HppScaledInteger $row.price
 $null=Convert-HppScaledInteger $row.deliveryQty
 $divisor=if($row.priceDivisor -eq 1){[System.Numerics.BigInteger]::One}elseif($row.priceDivisor -eq 1000){[System.Numerics.BigInteger]::new(1000)}else{throw 'Invalid source value'}
 if([System.Numerics.BigInteger]::Multiply($c,$divisor) -ne $p){throw 'Invalid source value'}
}
$map=@{}
foreach($x in $a.rows){
 $key="$($x.code)|$($x.plant)"
 if($map.ContainsKey($key) -or $x.currency -cne 'IDR' -or $x.category -cne 'Ending Inventory' -or $x.priceDivisor -notin 1,1000){throw 'Invalid source row'}
 Test-HppSourceAmounts $x
 $map[$key]=$x
}
$expected=@{}
foreach($x in $r.scope){
 if(([string]$x.code).Contains('|') -or ([string]$x.plant).Contains('|')){throw 'Invalid scope identity'}
 $key="$($x.code)|$($x.plant)"
 if($expected.ContainsKey($key)){throw 'Duplicate expected scope key'}
 $expected[$key]=$x
}
$optional=@{}
$flag=$r.PSObject.Properties['optionalEmptyScope']
if($flag -and $null -ne $flag.Value){
 foreach($z in @($flag.Value)){
  if(([string]$z.code).Contains('|') -or ([string]$z.plant).Contains('|')){throw 'Invalid optional scope identity'}
  $key="$($z.code)|$($z.plant)"
  if(-not $expected.ContainsKey($key) -or $optional.ContainsKey($key)){throw 'Invalid optional scope key'}
  $optional[$key]=$true
 }
}
foreach($key in $map.Keys){if(-not $expected.ContainsKey($key)){throw 'SAP returned a row outside the approved baseline'}}
$rows=@(foreach($x in $r.scope){
 $key="$($x.code)|$($x.plant)"
 if(-not $map.ContainsKey($key)){
  if(-not $optional.ContainsKey($key)){throw 'A required material/plant is missing from SAP'}
  [ordered]@{code=[string]$x.code;name=[string]$x.name;plant=[string]$x.plant;cogm=$null;deliveryQty=$null}
  continue
 }
 $z=$map[$key]
 if($z.code -cne $x.code -or $z.plant -cne $x.plant -or $z.name -cne $x.name){throw 'Scope differs from approved baseline'}
 [ordered]@{code=[string]$z.code;name=[string]$z.name;plant=[string]$z.plant;cogm=[string]$z.cogm;deliveryQty=[string]$z.deliveryQty}
})
$out=[ordered]@{year=[int]$r.year;period=[int]$r.period;mode='SAP_SCRIPT';rows=$rows}
[IO.File]::WriteAllText($ResultPath,(ConvertTo-Json -InputObject $out -Depth 8),[Text.UTF8Encoding]::new($false))
