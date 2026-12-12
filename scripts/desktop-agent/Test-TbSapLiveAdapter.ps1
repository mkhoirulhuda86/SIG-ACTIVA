[CmdletBinding()]
param([string]$AdapterScript=(Join-Path $PSScriptRoot 'Run-TbSapLiveAdapter.ps1'))
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$live=[ScriptBlock]::Create((Get-Content -LiteralPath $AdapterScript -Raw))
$old=$env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST
$root=Join-Path ([IO.Path]::GetTempPath()) ('sig-tb-contract-'+[Guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
function Assert-Refused([scriptblock]$Action,[string]$Expected) {
 try { & $Action; throw 'Expected refusal did not occur.' }
 catch { if($_.Exception.Message -notlike "*$Expected*"){throw} }
}
try {
 $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=''
 Assert-Refused { & $live -CheckConfiguration } 'manifest is not configured'
 $manifest=Join-Path $root 'manifest.json'
 $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=$manifest
 $companies=@{}
 foreach($c in @('2000','7000')){
  $name="Tb$c-test.ps1"
  $wrapper=Join-Path $root $name
  $body=@'
param([string]$RequestPath,[string]$WorkbookPath,[string]$SapProfilePath)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$stream=[IO.File]::Open($WorkbookPath,[IO.FileMode]::CreateNew)
$archive=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create)
try {
 foreach($name in @('[Content_Types].xml','xl/workbook.xml')){
  $entry=$archive.CreateEntry($name,[IO.Compression.CompressionLevel]::NoCompression)
  $writer=[IO.StreamWriter]::new($entry.Open())
  try{$writer.Write('<mock company="MOCK_COMPANY">'+('A'*1500)+'</mock>')}finally{$writer.Dispose()}
 }
}finally{$archive.Dispose();$stream.Dispose()}
'@
  Set-Content -LiteralPath $wrapper -Value $body.Replace('MOCK_COMPANY',$c)
  $companies[$c]=@{script=$name;sha256=(Get-FileHash -LiteralPath $wrapper).Hash.ToLowerInvariant()}
 }
 @{mode='SAP_LIVE';protocol=1;companies=$companies} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifest
 if((& $live -CheckConfiguration) -ne 'TB_LIVE_ADAPTERS_PINNED'){throw 'Pinned adapters did not pass preflight.'}
 $profile=Join-Path $root 'fake-profile.json'
 '{}' | Set-Content -LiteralPath $profile
 foreach($c in @('2000','7000')){
  $dir=Join-Path $root $c
  $null=New-Item -Path $dir -ItemType Directory
  $request=Join-Path $dir 'request.json'
  $out=Join-Path $dir 'workbook.xlsx'
  $argsLive=@{RequestPath=$request;WorkbookPath=$out;SapProfilePath=$profile}
  @{companyCode=$c;fiscalYear=2026;fiscalPeriod=13} | ConvertTo-Json | Set-Content -LiteralPath $request
  Assert-Refused { & $live @argsLive } 'Invalid company or fiscal period'
  @{companyCode=$c;fiscalYear=2026;fiscalPeriod=11} | ConvertTo-Json | Set-Content -LiteralPath $request
  & $live @argsLive
  $zip=[IO.Compression.ZipFile]::OpenRead($out)
  try{
   $reader=[IO.StreamReader]::new($zip.GetEntry('xl/workbook.xml').Open())
   try { if($reader.ReadToEnd() -notlike "*company=`"$c`"*"){throw 'Wrong company adapter was selected.'} }
   finally{$reader.Dispose()}
  }finally{$zip.Dispose()}
  Assert-Refused { & $live @argsLive } 'Expected a new workbook'
 }
 Add-Content -LiteralPath (Join-Path $root 'Tb7000-test.ps1') -Value '# Replaced wrapper'
 Assert-Refused { & $live -CheckConfiguration } 'Unverified live SAP adapter for 7000'
 'TB_LIVE_CONTRACT_PASS'
}finally{
 $env:SIG_ACTIVA_TB_SAP_LIVE_MANIFEST=$old
 $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
 $checked=(Resolve-Path -LiteralPath $root).Path
 if($checked.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $checked) -cmatch '^sig-tb-contract-[a-f0-9]{32}$'){
  Remove-Item -LiteralPath $checked -Recurse -Force
 }
}
