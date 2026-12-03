[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$RequestPath,[Parameter(Mandatory=$true)][string]$ResultPath)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$r=Get-Content -LiteralPath $RequestPath -Raw|ConvertFrom-Json
if($r.year -isnot [ValueType] -or $r.period -isnot [ValueType] -or [int]$r.year -ne $r.year -or [int]$r.period -ne $r.period -or $r.year -lt 2000 -or $r.year -gt 2100 -or $r.period -lt 1 -or $r.period -gt 12 -or @($r.scope).Count -lt 1 -or @($r.scope).Count -gt 1000){throw 'Invalid HPP period or scope'}
$config=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'hpp-engine.local.json') -Raw|ConvertFrom-Json
if($config.enginePath -isnot [string] -or $config.enginePath -notmatch '^[A-Za-z]:\\' -or (Split-Path $config.enginePath -Leaf) -cne 'RUN_DASHBOARD_HPP.ps1'){throw 'Set the approved HPP engine path locally'}
$engine=(Resolve-Path -LiteralPath $config.enginePath).Path
if([string]::IsNullOrWhiteSpace($env:SIG_ACTIVA_HPP_SAP_PROFILE)){throw 'Run through the HPP Desktop Agent with the approved SAP profile'}
$profile=Get-Content -LiteralPath $env:SIG_ACTIVA_HPP_SAP_PROFILE -Raw|ConvertFrom-Json
$gate=& (Join-Path $PSScriptRoot 'Ensure-SapSession.ps1') -Connection $profile.connection -System $profile.system -Client $profile.client -SapUser $profile.sapUser -TimeoutSeconds 8
if($gate -ne 'SAP_READY'){throw 'SAP is not ready'}
$dir=Split-Path -Parent $ResultPath
$src=Join-Path $dir ('source-'+[Guid]::NewGuid().ToString('N')+'.json')
& $engine -Bulan ([int]$r.period) -Tahun ([int]$r.year) -StatusOrder Semua -BarisCKM3N 'Ending Inventory' -JsonPath $src *> (Join-Path $dir 'local-sap.log')
$a=Get-Content -LiteralPath $src -Raw|ConvertFrom-Json
if($a.year -ne $r.year -or $a.period -ne $r.period -or $a.scope -cne '7STAR' -or $a.statusOrder -cne 'Semua' -or $a.priceCategory -cne 'Ending Inventory' -or @($a.rows).Count -ne @($r.scope).Count){throw 'Wrong source scope'}
$map=@{}
foreach($x in $a.rows){
 $key="$($x.code)|$($x.plant)"
 if($map.ContainsKey($key) -or $x.currency -cne 'IDR' -or $x.category -cne 'Ending Inventory' -or $x.priceDivisor -notin 1,1000){throw 'Invalid source row'}
 if($x.cogm -cnotmatch '^-?\d{1,26}(\.\d{1,12})?$' -or $x.deliveryQty -cnotmatch '^-?\d{1,26}(\.\d{1,12})?$' -or [decimal]$x.cogm -ne [decimal]$x.price/[decimal]$x.priceDivisor){throw 'Invalid source value'}
 $map[$key]=$x
}
$seen=@{}
$rows=@(foreach($x in $r.scope){
 $key="$($x.code)|$($x.plant)"
 if($seen.ContainsKey($key) -or !$map.ContainsKey($key) -or $map[$key].name -cne $x.name){throw 'Scope differs from approved baseline'}
 $seen[$key]=1
 $z=$map[$key]
 [ordered]@{code=[string]$z.code;name=[string]$z.name;plant=[string]$z.plant;cogm=[string]$z.cogm;deliveryQty=[string]$z.deliveryQty}
})
$out=[ordered]@{year=[int]$r.year;period=[int]$r.period;mode='SAP_SCRIPT';rows=$rows}
[IO.File]::WriteAllText($ResultPath,(ConvertTo-Json -InputObject $out -Depth 8),[Text.UTF8Encoding]::new($false))
