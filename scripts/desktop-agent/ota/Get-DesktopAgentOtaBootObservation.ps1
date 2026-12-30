# Dot-source from the trusted worker. The caller owns the installed publisher key pin.
function New-DesktopAgentOtaBootObservation {
 [CmdletBinding()]
 param(
  [Parameter(Mandatory)][string]$RunnerPath,
  [Parameter(Mandatory)][string]$StateRoot,
  [Parameter(Mandatory)][string]$ManifestPath,
  [Parameter(Mandatory)][string]$SignaturePath,
  [Parameter(Mandatory)][string]$PublisherModulus,
  [Parameter(Mandatory)][string]$PublisherExponent,
  [ValidateSet('staging','production')][string]$ExpectedChannel='production',
  [hashtable]$BootIdentity
 )
 $ErrorActionPreference='Stop'
 if(-not [OperatingSystem]::IsWindows()){throw 'OTA_WINDOWS_REQUIRED'}
 function Resolve-OtaObservationPath([string]$path,[bool]$directory){
  if(-not [IO.Path]::IsPathFullyQualified($path) -or $path.StartsWith('\\')){throw 'OTA_OBSERVATION_PATH'}
  $full=[IO.Path]::GetFullPath($path)
  $i=Get-Item -LiteralPath $full -Force
  if($i.PSIsContainer -ne $directory){throw 'OTA_OBSERVATION_PATH'}
  while($i){
   if($i.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OTA_OBSERVATION_REPARSE'}
   $i=if($i -is [IO.DirectoryInfo]){$i.Parent}else{$i.Directory}
  }
  $full
 }
 function Read-OtaObservationBytes([string]$p,[int]$max){
  $s=[IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
  try{
   if($s.Length -lt 1 -or $s.Length -gt $max){throw 'OTA_OBSERVATION_SIZE'}
   $b=[byte[]]::new([int]$s.Length);$s.ReadExactly($b);return ,$b
  }finally{$s.Dispose()}
 }
 function Get-OtaObservationHash([byte[]]$bytes){
  [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
 }
 $root=Resolve-OtaObservationPath $StateRoot $true
 $prefix=$root.TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
 $mf=Resolve-OtaObservationPath $ManifestPath $false
 $sig=Resolve-OtaObservationPath $SignaturePath $false
 if(-not ($mf.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and $sig.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase))){throw 'OTA_OBSERVATION_SCOPE'}
 $pointer=Resolve-OtaObservationPath (Join-Path $root 'current.json') $false
 $p=[Text.Encoding]::UTF8.GetString((Read-OtaObservationBytes $pointer 8192)) | ConvertFrom-Json -AsHashtable
 if($p.slot -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' -or $p.slot -in '.','..'){throw 'OTA_OBSERVATION_SLOT'}
 $expected=Resolve-OtaObservationPath (Join-Path $root ('slots\'+$p.slot+'\Run-DesktopAgent.ps1')) $false
 $runner=Resolve-OtaObservationPath $RunnerPath $false
 if($expected -ine $runner){throw 'OTA_OBSERVATION_RUNNER'}
 $manifest=Read-OtaObservationBytes $mf 65536
 $proof=Read-OtaObservationBytes $sig 1024
 if((Get-OtaObservationHash $manifest) -cne $p.manifestSha256){throw 'OTA_OBSERVATION_MANIFEST'}
 $rsa=[Security.Cryptography.RSA]::Create()
 try{
  $parameters=[Security.Cryptography.RSAParameters]::new()
  $parameters.Modulus=[Convert]::FromBase64String($PublisherModulus)
  $parameters.Exponent=[Convert]::FromBase64String($PublisherExponent)
  $rsa.ImportParameters($parameters)
  if($rsa.KeySize -lt 3072 -or -not $rsa.VerifyData($manifest,$proof,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'OTA_OBSERVATION_SIGNATURE'}
 }finally{$rsa.Dispose()}
 # Expiry governs new activation, not observation of an already-installed release.
 $m=[Text.UTF8Encoding]::new($false,$true).GetString($manifest) | ConvertFrom-Json -AsHashtable
 if($m.schemaVersion -ne 1 -or $m.platform -cne 'windows' -or $m.architecture -cne 'x64' -or $m.channel -cne $ExpectedChannel -or
  $m.sequence -isnot [long] -and $m.sequence -isnot [int] -or $m.sequence -lt 1 -or $m.sequence -gt [int]::MaxValue -or
  $m.version -cnotmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}(?:-[a-z0-9.-]{1,24})?$' -or $m.packageSha256 -cnotmatch '^[a-f0-9]{64}$' -or
  $m.version -cne $p.version -or $m.sequence -ne $p.sequence -or $m.packageSha256 -cne $p.packageSha256){throw 'OTA_OBSERVATION_TUPLE'}
 $entry=@($m.files | Where-Object { $_.path -ceq 'Run-DesktopAgent.ps1' })
 if($entry.Count -ne 1 -or $entry[0].sha256 -cnotmatch '^[a-f0-9]{64}$' -or $entry[0].sha256 -cne $p.runnerSha256){throw 'OTA_OBSERVATION_MANIFEST_RUNNER'}
 $bytes=Read-OtaObservationBytes $runner 2097152
 $hash=Get-OtaObservationHash $bytes
 if($bytes.Length -ne $entry[0].bytes -or $hash -cne $entry[0].sha256){throw 'OTA_OBSERVATION_HASH'}
 $slotRoot=[IO.Path]::GetDirectoryName($runner)
 $slotPrefix=$slotRoot.TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
 $moduleNames=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($record in $m.files){
  $name=[string]$record.path
  if($name -cnotmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$' -or -not $moduleNames.Add($name)){throw 'OTA_OBSERVATION_PAYLOAD_PATH'}
  $module=Resolve-OtaObservationPath (Join-Path $slotRoot $name) $false
  if(-not $module.StartsWith($slotPrefix,[StringComparison]::OrdinalIgnoreCase)){throw 'OTA_OBSERVATION_PAYLOAD_SCOPE'}
  $moduleBytes=Read-OtaObservationBytes $module 2097152
  if($moduleBytes.Length -ne $record.bytes -or (Get-OtaObservationHash $moduleBytes) -cne $record.sha256){throw 'OTA_OBSERVATION_PAYLOAD_HASH'}
 }
 $id=[guid]::NewGuid().ToString()
 $sequence=[int]$m.sequence;$version=[string]$m.version;$packageSha256=[string]$m.packageSha256
 return {
  param($Context)
  if((Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash.ToLowerInvariant() -cne $hash){return $null}
  $startId=$id
  if($null -ne $BootIdentity){
   if($BootIdentity.bootId -cnotmatch '^[a-f0-9-]{36}$' -or $BootIdentity.seq -ne $sequence -or $BootIdentity.digest -cne $packageSha256){return $null}
   $startId=$BootIdentity.bootId
  }
  @{startId=$startId;sequence=$sequence;version=$version;packageSha256=$packageSha256}
 }.GetNewClosure()
}
