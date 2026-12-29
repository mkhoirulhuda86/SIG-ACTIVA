# Windows 10/11 x64, current interactive user. Publisher pins are baked by the release packager.
[CmdletBinding()]
param([switch]$VerifyOnly)
$ErrorActionPreference='Stop'
$pinChannel='__SIG_INSTALL_CHANNEL__'
$pinModulus='__SIG_INSTALL_RSA_MODULUS_B64__'
$pinExponent='__SIG_INSTALL_RSA_EXPONENT_B64__'
$server='__SIG_INSTALL_ORIGIN__'
$MaxZip=192MB;$MaxData=512MB
$base=if($VerifyOnly){Join-Path ([IO.Path]::GetTempPath()) ('SIGActiva-Installer-Verify-'+[guid]::NewGuid().ToString('N'))}else{Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'SIGActiva'}
$live=Join-Path $base 'DesktopAgentProduction'
if($pinChannel -ceq 'staging'){$live=Join-Path $base 'DesktopAgentStaging'}
if($pinChannel -cnotin 'production','staging' -or ($pinChannel -ceq 'production' -and $server -cne 'https://sigactiva.vercel.app') -or ($pinChannel -ceq 'staging' -and $server -cnotmatch '^https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$') -or $pinModulus.StartsWith('__')){throw 'Paket installer belum dirilis.'}
if(-not [Environment]::Is64BitOperatingSystem){throw 'Windows x64 diperlukan.'}
function SafeDir([string]$P){
 $d=Get-Item -LiteralPath $P -ErrorAction Stop
 if(-not $d.PSIsContainer){throw 'Lokasi instalasi tidak sah.'}
 while($d){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Lokasi instalasi tidak boleh berupa junction/symlink.'};$d=$d.Parent}
}
function Add-Text([string]$P,[string]$T){[IO.File]::WriteAllText($P,$T,[Text.UTF8Encoding]::new($false))}
function Digest([IO.Stream]$S){
 $sha=[Security.Cryptography.SHA256]::Create()
 try{([BitConverter]::ToString($sha.ComputeHash($S))).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose()}
}
function Digest-File([string]$P){$f=[IO.File]::OpenRead($P);try{Digest $f}finally{$f.Dispose()}}
function BoundFile([string]$P,[long]$N){
 $x=Get-Item -LiteralPath $P
 if($x.PSIsContainer -or ($x.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $x.Length -lt 1 -or $x.Length -gt $N){throw 'Ukuran atau jenis file installer tidak sah.'}
}
function Expand-Config($x){
 if($null -eq $x){return $null}
 if($x -is [string]){return $x.Replace('__AGENT_ROOT__',$live).Replace('${AGENT_ROOT}',$live)}
 if($x -is [pscustomobject]){
  $o=[ordered]@{};foreach($p in $x.PSObject.Properties){$o[$p.Name]=Expand-Config $p.Value};return $o
 }
 if($x -is [array]){return ,@($x|ForEach-Object {Expand-Config $_})}
 return $x
}
function Save-Config([string]$Target,$Data){
 $d=[IO.Path]::GetDirectoryName($Target);$null=[IO.Directory]::CreateDirectory($d)
 Add-Text $Target (ConvertTo-Json -InputObject (Expand-Config $Data) -Depth 50)
}
$z=Join-Path $PSScriptRoot 'package.zip';$m=Join-Path $PSScriptRoot 'manifest.json';$signature=Join-Path $PSScriptRoot 'manifest.sig'
BoundFile $z $MaxZip;BoundFile $m 2MB;BoundFile $signature 1024
$raw=[IO.File]::ReadAllBytes($m)
$rsa=[Security.Cryptography.RSA]::Create()
try{
 $rsaParams=New-Object Security.Cryptography.RSAParameters
 $rsaParams.Modulus=[Convert]::FromBase64String($pinModulus);$rsaParams.Exponent=[Convert]::FromBase64String($pinExponent)
 $rsa.ImportParameters($rsaParams)
 if($rsa.KeySize -lt 3072 -or -not $rsa.VerifyData($raw,[IO.File]::ReadAllBytes($signature),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'Tanda tangan paket tidak cocok.'}
}finally{$rsa.Dispose()}
$j=[Text.Encoding]::UTF8.GetString($raw)|ConvertFrom-Json
$now=[DateTimeOffset]::UtcNow
if($j.schemaVersion -notin 1,2 -or $j.platform -cne 'windows' -or $j.architecture -cne 'x64' -or $j.channel -cne $pinChannel -or $j.origin -cne $server -or $j.purpose -cne 'desktop-agent-install' -or $j.sourceCommit -cnotmatch '^[a-f0-9]{40}$' -or @($j.files).Count -gt 7000 -or @($j.files).Count -lt 1 -or $j.sequence -lt 1 -or $now -lt [datetimeoffset]$j.notBefore -or ($j.schemaVersion -eq 1 -and $now -ge [datetimeoffset]$j.expiresAt) -or ($j.schemaVersion -eq 2 -and $j.PSObject.Properties['expiresAt']) -or $j.packageBytes -ne (Get-Item -LiteralPath $z).Length -or (Digest-File $z) -cne $j.packageSha256){throw 'Manifest paket tidak sah atau sudah kedaluwarsa.'}
$null=[IO.Directory]::CreateDirectory($base);SafeDir $base
$installMutex=[Threading.Mutex]::new($false,'Local\SIGActiva-Fresh-Install');$installLock=$false
$stage=Join-Path $base ('install-tmp-'+[guid]::NewGuid().ToString('N'));$backup=$null
try{
 if(-not $installMutex.WaitOne(0)){throw 'Installer lain masih berjalan.'};$installLock=$true
 # First-install only. Existing installations (including their OTA state) are never replaced by this package.
 if([IO.Directory]::Exists($live)){throw 'Desktop Agent sudah ada. Buka agent atau gunakan Update OTA; installer PC baru tidak menimpa instalasi.'}
 $null=[IO.Directory]::CreateDirectory($stage)
 $allowed=New-Object 'System.Collections.Generic.Dictionary[string,object]' ([StringComparer]::OrdinalIgnoreCase)
 $total=0L
 foreach($f in $j.files){
  $name=$f.path
  if(($name -cnotmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$' -and $name -cnotmatch '^prerequisites/pwsh/Modules/[A-Za-z0-9_.-]+/\.signature\.p7s$') -or $name.Length -gt 200 -or
   $name -match '(^|/)(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\.|/|$)' -or $name -match '\.(/|$)' -or
   $name -match '(^|/)(device-token\.dpapi|sap-profile\.production\.json|pause-agent\.flag|show-panel\.signal|stay-online\.flag|installed-release\.json)$' -or
   $f.bytes -lt 0 -or $f.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $allowed.ContainsKey($name)){throw 'Nama atau isi file paket dilarang.'}
  $total+=[long]$f.bytes
  if($total -gt $MaxData){throw 'Paket terlalu besar setelah ekstraksi.'}
  $allowed.Add($name,$f)
 }
 Add-Type -AssemblyName System.IO.Compression
 $in=[IO.File]::OpenRead($z)
 try{
  $zip=[IO.Compression.ZipArchive]::new($in,[IO.Compression.ZipArchiveMode]::Read,$true)
  try{
   if($zip.Entries.Count -ne $allowed.Count){throw 'Daftar file ZIP tidak cocok.'}
   $seen=New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
   foreach($entry in $zip.Entries){
    $n=$entry.FullName
    if(-not $allowed.ContainsKey($n) -or -not $seen.Add($n) -or $entry.Length -ne $allowed[$n].bytes -or ((($entry.ExternalAttributes -shr 16)-band 0xF000) -notin 0,0x8000) -or ($entry.ExternalAttributes -band 0x410)){throw 'File ZIP tidak aman.'}
    $target=Join-Path $stage $n
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    $out=[IO.File]::Open($target,'CreateNew');$s=$entry.Open();$readTotal=0L;$buf=New-Object byte[] 65536
    try{while(($count=$s.Read($buf,0,$buf.Length)) -gt 0){$readTotal+=$count;if($readTotal -gt $entry.Length){throw 'Ukuran file melampaui manifest.'};$out.Write($buf,0,$count)}}finally{$out.Dispose();$s.Dispose()}
    if($readTotal -ne $entry.Length -or (Digest-File $target) -cne $allowed[$n].sha256){throw 'Hash file tidak cocok.'}
   }
  }finally{$zip.Dispose()}
 }finally{$in.Dispose()}
 foreach($f in 'Open-AgentPanel.vbs','Run-DesktopAgent.ps1','AgentControlPanel.ps1','deployment-defaults.json','Start-AtLogon.vbs','Start-AtLogon.ps1','Open-SIG-Activa.vbs','Use-SignedRuntimeEnvironment.ps1','Complete-DesktopAgentSapProfile.ps1','Complete-DesktopAgentPairing.ps1','Enable-DesktopAgentOtaAfterPairing.ps1','settlement/Settlement_Uji_KOC4.vbs','StayOnlinePreference.ps1','SapLoginVault.ps1'){if(-not (Test-Path -LiteralPath (Join-Path $stage $f) -PathType Leaf)){throw "Paket belum lengkap: $f"}}
 $default=(Get-Content -LiteralPath (Join-Path $stage 'deployment-defaults.json') -Raw)|ConvertFrom-Json
 if($default.schemaVersion -ne 1 -or $null -eq $default.catalog -or $null -eq $default.sapProfile -or $null -eq $default.configFiles){throw 'Konfigurasi rilis tidak lengkap.'}
 # This is signed baseline configuration, not a posting authorization.
 $approvedSettlement=$default.configFiles.PSObject.Properties['settlement.production.json']
 if(-not $approvedSettlement -or $approvedSettlement.Value.allowActualRun -isnot [bool] -or -not $approvedSettlement.Value.allowActualRun -or
    (@($approvedSettlement.Value.actualCompanies | Sort-Object) -join ',') -cne '2000,7000'){throw 'Paket belum mengaktifkan Settlement 2000 dan 7000.'}
 foreach($prop in $default.configFiles.PSObject.Properties){
  if($prop.Name -cnotin 'settlement.production.json','TB2000-November-2026/production-tb-local.json','hpp-engine.local.json'){throw 'Nama konfigurasi rilis tidak didukung.'}
  Save-Config (Join-Path $stage $prop.Name) $prop.Value
 }
 if($default.environment){Save-Config (Join-Path $stage 'runtime-environment.json') $default.environment}
 # The final TB config contains machine-local paths, so hash the rendered signed template.
 $tbConfigPath=Join-Path $stage 'TB2000-November-2026\production-tb-local.json'
 if(-not (Test-Path -LiteralPath $tbConfigPath -PathType Leaf) -or $default.catalog.handlers.COST_TB_EXTRACT.configurationSha256 -cne 'DERIVE_FROM_SIGNED_LOCAL_CONFIGURATION'){throw 'Konfigurasi TB tidak lengkap.'}
 $default.catalog.handlers.COST_TB_EXTRACT.configurationSha256=Digest-File $tbConfigPath
 Save-Config (Join-Path $stage 'catalog.production.json') $default.catalog
 Save-Config (Join-Path $stage 'sap-profile.production.json') $default.sapProfile
 # Record exact verified hashes, not PATH lookup or values from the device.
 $nodeRel=([string]$default.environment.NodeExe).Replace('${AGENT_ROOT}\','').Replace('\','/')
 $pins=[ordered]@{Channel=$pinChannel;Origin=$server;NodeRelative=$nodeRel}
 $pinEntries=@{OneShotProcessSha256='ota/Invoke-DesktopAgentOtaOneShotProcess.ps1';OneShotDriverSha256='ota/Invoke-DesktopAgentOtaOneShot.mjs';SeedPublisherSha256='ota-bootstrap/publisher.pub';SeedManifestSha256='ota-bootstrap/manifest.json';SeedSignatureSha256='ota-bootstrap/manifest.sig';SeedPackageSha256='ota-bootstrap/package.zip';DeltaPlanScriptSha256='ota/Assert-OtaPilotDeltaPlan.ps1';NodeSha256=$nodeRel}
 if($j.schemaVersion -eq 2){$pinEntries.PermanentSeedAuthorizationSha256='ota-bootstrap/permanent-authorization.json';$pinEntries.PermanentSeedAuthorizationSignatureSha256='ota-bootstrap/permanent-authorization.sig'}
 foreach($key in $pinEntries.Keys){
  if(-not $allowed.ContainsKey($pinEntries[$key])){throw 'Pin OTA belum tercantum dalam manifest installer.'}
  $pins[$key]=[string]$allowed[$pinEntries[$key]].sha256
 }
 Add-Text (Join-Path $stage 'ota-installer-pins.json') (ConvertTo-Json -InputObject $pins -Compress)
 $installedPwsh=Join-Path $env:ProgramFiles 'PowerShell\7\pwsh.exe'
 $bundled='prerequisites/pwsh/pwsh.exe'
 if(Test-Path -LiteralPath (Join-Path $stage $bundled) -PathType Leaf){$pwsh=Join-Path $live $bundled}
 elseif(Test-Path -LiteralPath $installedPwsh -PathType Leaf){$pwsh=$installedPwsh}
 else{throw 'PowerShell 7 belum ada dan paket ini tidak membawa runtime portabel.'}
 Add-Text (Join-Path $stage 'pwsh-path.txt') ($pwsh+[Environment]::NewLine)
 Add-Text (Join-Path $stage 'installed-release.json') (ConvertTo-Json -Compress @{sequence=$j.sequence;packageSha256=$j.packageSha256;version=$j.version;sourceCommit=$j.sourceCommit;Origin=$server;Channel=$pinChannel})
 if($VerifyOnly){Write-Host 'INSTALLER_PACKAGE_VERIFIED_ONLY';return}
 $panelMutex=[Threading.Mutex]::new($false,'Local\SigActiva-Desktop-Panel')
 $workerMutex=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
 $panelHeld=$false;$workerHeld=$false
 try{
  $panelHeld=$panelMutex.WaitOne(0);$workerHeld=$workerMutex.WaitOne(0)
  if(-not $panelHeld -or -not $workerHeld){throw 'Agent atau panel masih aktif. Gunakan Berhenti aman dan Tutup Agent, lalu klik BAT kembali.'}
  if([IO.Directory]::Exists($live)){throw 'Instalasi muncul; tidak ditimpa.'}
  [IO.Directory]::Move($stage,$live)
 }finally{if($workerHeld){$workerMutex.ReleaseMutex()};if($panelHeld){$panelMutex.ReleaseMutex()};$workerMutex.Dispose();$panelMutex.Dispose()}
 $boot=Join-Path $live 'Start-AtLogon.vbs'
 if($pinChannel -ceq 'staging'){Write-Host 'Paket staging siap diperiksa secara terisolasi.';return}
 $startup=[Environment]::GetFolderPath('Startup')
 if(-not $startup -or -not (Test-Path -LiteralPath $startup -PathType Container) -or -not (Test-Path -LiteralPath $boot -PathType Leaf)){throw 'Pendaftaran startup belum selesai.'}
 $name=if($pinChannel -ceq 'production'){'SIG Activa Desktop Agent.lnk'}else{'SIG Activa Desktop Agent Staging.lnk'}
 $link=Join-Path $startup $name
 $ws=New-Object -ComObject WScript.Shell
 $shortcut=$ws.CreateShortcut($link)
 if($shortcut.TargetPath -and $shortcut.TargetPath -ine $boot){throw 'Shortcut lama bukan milik paket ini; startup tidak ditimpa.'}
 $shortcut.TargetPath=$boot;$shortcut.WorkingDirectory=$live;$shortcut.WindowStyle=7;$shortcut.Save()
 if(-not (Test-Path -LiteralPath $link -PathType Leaf)){throw 'Shortcut startup belum terbentuk.'}
 $desktop=[Environment]::GetFolderPath('DesktopDirectory')
 $open=Join-Path $live 'Open-SIG-Activa.vbs'
 if(-not $desktop -or -not (Test-Path -LiteralPath $desktop -PathType Container)){throw 'Folder Desktop tidak ditemukan.'}
 $desktopLink=Join-Path $desktop $name
 $ds=$ws.CreateShortcut($desktopLink)
 if($ds.TargetPath -and $ds.TargetPath -ine $open){throw 'Shortcut Desktop lama bukan milik installer.'}
 $ds.TargetPath=$open;$ds.WorkingDirectory=$live;$ds.WindowStyle=1;$ds.Save()
 # Staging only verifies prepared files; it never invokes production onboarding or startup.
 if($pinChannel -ceq 'staging'){Write-Host 'Paket staging siap diperiksa secara terisolasi.';return}
 Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList ('"'+$open+'"')
 Write-Host 'SIG Activa Desktop Agent terpasang. Selesaikan profil SAP dan pairing pada jendela yang terbuka.'

}finally{
 if($installLock){$installMutex.ReleaseMutex()};$installMutex.Dispose()
 # Preserve any failed scratch directory for diagnosis; never recurse into a computed path.
}
