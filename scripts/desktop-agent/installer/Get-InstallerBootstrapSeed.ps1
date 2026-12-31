#Requires -Version 7.2
function Get-InstallerBootstrapSeed {
 [CmdletBinding()]
 param([Parameter(Mandatory)][string]$Root,[Parameter(Mandatory)][hashtable]$Pins,[Parameter(Mandatory)][string]$BaseDirectory)
 $ErrorActionPreference='Stop'
 $baseManifest=Read-OtaState (Get-OtaSafeAbsoluteFile (Join-Path $BaseDirectory 'manifest.json'))
 $secure=(Get-Content -LiteralPath (Get-OtaSafeAbsoluteFile (Join-Path $Root 'device-token.dpapi')) -Raw).Trim()|ConvertTo-SecureString
 $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
 $handler=[Net.Http.HttpClientHandler]::new();$handler.AllowAutoRedirect=$false
 $client=[Net.Http.HttpClient]::new($handler);$client.Timeout=[timespan]::FromSeconds(20)
 try{
  $token=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  if($token -cnotmatch '^[a-f0-9]{64}$' -or $Pins.Origin -cne 'https://sigactiva.vercel.app'){throw 'OTA_BOOTSTRAP_SCOPE'}
  $client.DefaultRequestHeaders.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$token)
  $endpoint=$Pins.Origin+'/api/desktop-agent/ota/bootstrap'
  function Read-Bounded([string]$Uri,[int]$Max,[string]$Type){
   $resp=$client.GetAsync($Uri,[Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
   try{
    if(-not $resp.IsSuccessStatusCode -or $resp.Content.Headers.ContentType.MediaType -cne $Type -or ($resp.Content.Headers.ContentLength -and $resp.Content.Headers.ContentLength -gt $Max)){throw 'OTA_BOOTSTRAP_RESPONSE'}
    $stream=$resp.Content.ReadAsStream();$mem=[IO.MemoryStream]::new()
    try{
     $buf=[byte[]]::new(65536)
     while(($n=$stream.Read($buf,0,$buf.Length)) -gt 0){if($mem.Length+$n -gt $Max){throw 'OTA_BOOTSTRAP_RESPONSE_SIZE'};$mem.Write($buf,0,$n)}
     return ,$mem.ToArray()
    }finally{$stream.Dispose();$mem.Dispose()}
   }finally{$resp.Dispose()}
  }
  $basePaths=@($baseManifest.files.path)
  $layout=if('tb-live/Run-ManagedTbLiveAdapter.ps1' -cin $basePaths){'shared-session-v3'}elseif('Shared-SapLease.ps1' -cin $basePaths){'hpp-settlement-v3'}else{''}
  $layoutQuery=if($layout){'?layout='+$layout}else{''}
  $meta=[Text.Encoding]::UTF8.GetString((Read-Bounded ($endpoint+$layoutQuery) 131072 'application/json'))|ConvertFrom-Json -AsHashtable -DateKind String
  if($meta.status -ceq 'BASELINE'){return $BaseDirectory}
  if($meta.status -cne 'UPDATE' -or $meta.releaseId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $meta.manifestSha256 -cnotmatch '^[a-f0-9]{64}$' -or $meta.sequence -le $baseManifest.sequence){throw 'OTA_BOOTSTRAP_RELEASE'}
  $manifest=[Convert]::FromBase64String($meta.manifestBase64)
  $signature=[Convert]::FromBase64String($meta.signatureBase64)
  if($manifest.Length -gt 65536 -or $signature.Length -gt 1024 -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($manifest)).ToLowerInvariant() -cne $meta.manifestSha256){throw 'OTA_BOOTSTRAP_DIGEST'}
  $m=[Text.Encoding]::UTF8.GetString($manifest)|ConvertFrom-Json -AsHashtable -DateKind String
  if($m.releaseId -cne $meta.releaseId -or $m.sequence -ne $meta.sequence -or $m.channel -cne 'production'){throw 'OTA_BOOTSTRAP_SCOPE'}
  $rsa=[Security.Cryptography.RSA]::Create()
  try{
   $rsa.ImportFromPem([IO.File]::ReadAllText((Get-OtaSafeAbsoluteFile (Join-Path $BaseDirectory 'publisher.pub'))))
   if($rsa.KeySize -lt 3072 -or -not $rsa.VerifyData($manifest,$signature,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'OTA_BOOTSTRAP_SIGNATURE'}
   $key=$rsa.ExportParameters($false)
  }finally{$rsa.Dispose()}
  $data=Read-Bounded ($endpoint+'?releaseId='+$meta.releaseId+'&manifestSha256='+$meta.manifestSha256+$(if($layout){'&layout='+$layout}else{''})) 8MB 'application/zip'
  if($data.Length -ne $m.packageBytes -or [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($data)).ToLowerInvariant() -cne $m.packageSha256){throw 'OTA_BOOTSTRAP_PACKAGE'}
  $next=Join-Path $Root ('ota-bootstrap-next-'+[guid]::NewGuid().ToString('N'))
  $null=New-Item -Path $next -ItemType Directory
  [IO.File]::WriteAllBytes((Join-Path $next 'manifest.json'),$manifest)
  [IO.File]::WriteAllBytes((Join-Path $next 'manifest.sig'),$signature)
  [IO.File]::WriteAllBytes((Join-Path $next 'package.zip'),$data)
  $validation=Join-Path $next 'validate';$null=New-Item -Path $validation -ItemType Directory
  $null=Test-DesktopAgentOtaPackage -ManifestBytes $manifest -SignatureBytes $signature -LocalTrustedKeyModulusBase64 ([Convert]::ToBase64String($key.Modulus)) -LocalTrustedKeyExponentBase64 ([Convert]::ToBase64String($key.Exponent)) -ExpectedReleaseId ([guid]$m.releaseId) -ExpectedSequence $m.sequence -LastInstalledSequence 0 -ExpectedVersion $m.version -ExpectedManifestSha256 $meta.manifestSha256 -LocalPackagePath (Join-Path $next 'package.zip') -LocalStagingRoot $validation -ExpectedChannel production
  foreach($need in 'Run-DesktopAgent.ps1','Run-SettlementActual.ps1','settlement/settlement_actual_adapter.py','settlement/settlement_test_adapter.py','settlement/settlement_koc4_parallel.py'){
   if($need -cnotin @($m.files.path)){throw 'OTA_BOOTSTRAP_INCOMPLETE'}
  }
  return $next
 }finally{$client.Dispose();$handler.Dispose();[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose();$token=$null}
}
