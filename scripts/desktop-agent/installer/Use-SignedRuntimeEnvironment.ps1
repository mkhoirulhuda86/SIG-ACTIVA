function Use-SigActivaRuntimeEnvironment {
 param([Parameter(Mandatory)][string]$Root)
 $settings=Join-Path $Root 'runtime-environment.json'
 if(-not (Test-Path -LiteralPath $settings -PathType Leaf)){return}
 $data=Get-Content -LiteralPath $settings -Raw|ConvertFrom-Json
 $names=@('SIG_ACTIVA_TB_SAP_LIVE_MANIFEST','SIG_ACTIVA_TB2000_ADIB_ROOT','SIG_ACTIVA_TB2000_PYTHON','SIG_ACTIVA_TB2000_PYTHON_SHA256','SIG_ACTIVA_TB7000_DMO_APPROVAL','SIG_ACTIVA_TB7000_DMO_APPROVAL_SHA256','SIG_ACTIVA_TB7000_PYTHON','SIG_ACTIVA_TB7000_R1_TEMPLATE','SIG_ACTIVA_TB7000_R1_TEMPLATE_SHA256','SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST','SIG_ACTIVA_TB7000_COLLECTOR_MANIFEST_SHA256','SIG_ACTIVA_TB7000_MODULE_MANIFEST','SIG_ACTIVA_TB7000_MODULE_MANIFEST_SHA256','SIG_ACTIVA_TB7000_GHOPO_ROOT')
 foreach($p in $data.PSObject.Properties){
  if($p.Name -ceq 'NodeExe'){
   $literal=$p.Value
   if(-not [IO.Path]::IsPathFullyQualified($literal) -or -not (Test-Path -LiteralPath $literal -PathType Leaf) -or [IO.Path]::GetFileName($literal) -ine 'node.exe'){throw 'Node yang disetujui tidak ditemukan.'}
   $env:PATH=[IO.Path]::GetDirectoryName($literal)+';'+$env:PATH
  }else{
   if($p.Name -cnotin $names -or $p.Value -isnot [string] -or [string]::IsNullOrWhiteSpace($p.Value)){throw 'Konfigurasi runtime tidak diterima.'}
   [Environment]::SetEnvironmentVariable($p.Name,$p.Value,'Process')
  }
 }
}
