# Shared Windows process adapter: one code path, pinned origin/config supplied locally.
Set-StrictMode -Version Latest
function Test-OtaChannelOrigin([string]$Channel,[string]$Origin) {
 if($Channel -ceq 'production'){return $Origin -ceq 'https://sigactiva.vercel.app'}
 return $Channel -ceq 'staging' -and $Origin -cmatch '^https://sig-activa-[a-z0-9]{9}-hudas-projects-b6a5213c\.vercel\.app$'
}
function Read-OtaPreviewMachineCredential([hashtable]$Config) {
 if($Config.ExpectedChannel -cne 'staging' -or -not $Config.PreviewOidcFile){return}
 $p=Get-OtaSafeAbsoluteFile $Config.PreviewOidcFile
 if((Get-Item -LiteralPath $p).Length -gt 16384){throw 'OTA_PREVIEW_CREDENTIAL_SIZE'}
 $value=([IO.File]::ReadAllText($p)).Trim()
 if($value -cnotmatch '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' -or $value.Length -gt 8192){throw 'OTA_PREVIEW_CREDENTIAL'}
 $value
}
function Get-OtaSafeAbsoluteFile([string]$Path){
 if(-not [IO.Path]::IsPathFullyQualified($Path) -or $Path.StartsWith('\\')){throw 'OTA_LOCAL_PATH_REQUIRED'}
 $f=Get-Item -LiteralPath $Path -ErrorAction Stop
 if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_UNSAFE_FILE'}
 for($d=$f.Directory;$null -ne $d;$d=$d.Parent){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OTA_UNSAFE_DIRECTORY'}}
 $f.FullName
}
# The bootstrap provisions the stop directory for this Windows user. Never manufacture
# a stop directory or treat a user pause as an OTA signal in one-shot mode.
function Get-OtaPrivateStopDirectory([string]$StateRoot){
 if(-not [IO.Path]::IsPathFullyQualified($StateRoot) -or $StateRoot.StartsWith('\\')){throw 'OTA_STOP_ROOT'}
 $d=Get-Item -LiteralPath (Join-Path ([IO.Path]::GetFullPath($StateRoot)) 'stop') -Force -ErrorAction Stop
 if($d -isnot [IO.DirectoryInfo]){throw 'OTA_STOP_DIRECTORY'}
 for($a=$d;$null -ne $a;$a=$a.Parent){
  if($a.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OTA_STOP_REPARSE'}
 }
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
 try{
  $owner=(Get-Acl -LiteralPath $d.FullName -ErrorAction Stop).GetOwner([Security.Principal.SecurityIdentifier])
  if(-not $owner.Equals($identity.User)){throw 'OTA_STOP_OWNER'}
 }finally{$identity.Dispose()}
 return $d.FullName
}
# Provision the initial stop directory with an explicit personal SID and protected ACL.
# Elevated Windows sessions may otherwise assign the Administrators group as owner.
function Initialize-OtaPrivateStopDirectory([string]$StateRoot){
 if(-not [OperatingSystem]::IsWindows() -or -not [IO.Path]::IsPathFullyQualified($StateRoot) -or $StateRoot.StartsWith('\\')){throw 'OTA_STOP_ROOT'}
 $root=Get-Item -LiteralPath ([IO.Path]::GetFullPath($StateRoot)) -Force -ErrorAction Stop
 if($root -isnot [IO.DirectoryInfo]){throw 'OTA_STOP_ROOT'}
 for($d=$root;$null -ne $d;$d=$d.Parent){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OTA_STOP_REPARSE'}}
 $stop=[IO.Path]::Combine($root.FullName,'stop')
 if(Test-Path -LiteralPath $stop){return Get-OtaPrivateStopDirectory $root.FullName}
 $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
 try{
  $acl=[Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true,$false)
  $acl.SetOwner($identity.User)
  $rule=[Security.AccessControl.FileSystemAccessRule]::new($identity.User,
   [Security.AccessControl.FileSystemRights]::FullControl,
   ([Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit),
   [Security.AccessControl.PropagationFlags]::None,[Security.AccessControl.AccessControlType]::Allow)
  $acl.AddAccessRule($rule)
  [void][IO.FileSystemAclExtensions]::CreateDirectory($acl,$stop)
 }finally{$identity.Dispose()}
 Get-OtaPrivateStopDirectory $root.FullName
}
function Start-OtaWindowsWorker {
 [CmdletBinding()]
 param([Parameter(Mandatory)][hashtable]$Config,[Parameter(Mandatory)][hashtable]$Slot,[string]$EnrollmentStartId)
 $ErrorActionPreference='Stop'
 $exe=Get-OtaSafeAbsoluteFile $Config.PowerShell
 if([IO.Path]::GetFileName($exe) -ine 'pwsh.exe' -or (Get-FileHash -LiteralPath $exe).Hash -ine $Config.PowerShellSha256){throw 'OTA_HOST_IDENTITY'}
 $runner=Get-OtaSafeAbsoluteFile $Slot.Runner
 if([IO.Path]::GetFileName($runner) -ine 'Run-DesktopAgent.ps1' -or
 (Get-FileHash -LiteralPath $runner).Hash -ine $Slot.RunnerSha256){throw 'OTA_RUNNER_IDENTITY'}
 $uri=[uri]$Config.Origin
 if($uri.Scheme -cne 'https' -or $uri.UserInfo -or $uri.Port -ne 443 -or $uri.AbsolutePath -cne '/' -or $uri.Query -or $uri.Fragment -or
    $uri.GetLeftPart([UriPartial]::Authority) -cne $Config.Origin -or $Config.Origin -cne $Config.PinnedOrigin){throw 'OTA_ORIGIN'}
 $pipes=[Diagnostics.ProcessStartInfo]::new($exe)
 $pipes.UseShellExecute=$false;$pipes.CreateNoWindow=$true
 $pipes.RedirectStandardInput=$true;$pipes.RedirectStandardOutput=$true
 $runtime=Get-Item -LiteralPath $Config.RuntimeRoot -ErrorAction Stop
 if(-not $runtime.PSIsContainer -or ($runtime.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_RUNTIME_ROOT'}
 $pipes.WorkingDirectory=$runtime.FullName
 $catalog=Get-OtaSafeAbsoluteFile $Config.Catalog
 $token=Get-OtaSafeAbsoluteFile $Config.PairingTokenFile
 $profile=Get-OtaSafeAbsoluteFile $Config.SapProfile
 foreach($arg in @('-NoLogo','-NoProfile','-NonInteractive','-File',$runner,'-BaseUrl',$Config.Origin,
 '-CatalogPath',$catalog,'-TokenFile',$token,'-SapProfilePath',$profile,'-OtaStartupProbe','-OtaPinnedOrigin',$Config.PinnedOrigin,'-OtaRuntimeRoot',$Config.RuntimeRoot)){[void]$pipes.ArgumentList.Add($arg)}
 if($Config.ContainsKey('PilotNoBusiness')){
  if($Config.PilotNoBusiness -isnot [bool]){throw 'OTA_PILOT_CONFIG'}
  if($Config.PilotNoBusiness){
   if($Config.ExpectedChannel -cne 'production'){throw 'OTA_PILOT_SCOPE'}
   [void]$pipes.ArgumentList.Add('-OtaPilotNoBusiness')
  }
 }
 if($Config.ExpectedChannel -ceq 'staging' -and $Config.PreviewOidcFile){
  foreach($arg in @('-OtaPreviewOidcFile',(Get-OtaSafeAbsoluteFile $Config.PreviewOidcFile))){[void]$pipes.ArgumentList.Add($arg)}
 }
 $stopRoot=$null;$stopPath=$null;$stopNonce=$null
 if($Config.ContainsKey('OneShotCooperativeStop') -and $Config.OneShotCooperativeStop -is [bool] -and $Config.OneShotCooperativeStop){
  if(-not (Test-OtaChannelOrigin $Config.ExpectedChannel $Config.Origin)){throw 'OTA_STOP_SCOPE'}
  $directory=Get-OtaPrivateStopDirectory $Config.Root
  $stopRoot=[IO.Path]::GetDirectoryName($directory)
  $stopNonce=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(16)).ToLowerInvariant()
  $stopPath=Join-Path $directory ($stopNonce+'.stop')
  if(Test-Path -LiteralPath $stopPath){throw 'OTA_STOP_COLLISION'}
  foreach($arg in @('-OtaStopRequestPath',$stopPath,'-OtaStopNonce',$stopNonce)){[void]$pipes.ArgumentList.Add($arg)}
 }
 $p=[Diagnostics.Process]::Start($pipes)
 if($null -eq $p){throw 'OTA_NO_WORKER'}
 try {
  if($p.HasExited){throw 'OTA_WORKER_EXITED'}
  $null=$p.SafeHandle
  if($p.MainModule.FileName -ine $exe){throw 'OTA_NATIVE_IMAGE'}
  $id=if($EnrollmentStartId){
   if($EnrollmentStartId -cnotmatch '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or $EnrollmentStartId -ceq [guid]::Empty.ToString()){throw 'OTA_ENROLLMENT_ID'}
   $EnrollmentStartId
  }else{[guid]::NewGuid().ToString()}
  $nonce=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
  if($Slot.PackageSha256 -cnotmatch '^[a-f0-9]{64}$' -or $Slot.Sequence -lt 1){throw 'OTA_SLOT_IDENTITY'}
  $wire=[ordered]@{bootId=$id;nonce=$nonce;seq=[int]$Slot.Sequence;digest=$Slot.PackageSha256}
  $p.StandardInput.WriteLine((ConvertTo-Json -Compress -InputObject $wire))
  $p.StandardInput.Flush()
  [pscustomobject]@{Process=$p;StartId=$id;ChildNonce=$nonce;Sequence=[int]$Slot.Sequence;PackageSha256=$Slot.PackageSha256;RunnerRoot=$Config.RuntimeRoot;OtaStopRoot=$stopRoot;OtaStopRequestPath=$stopPath;OtaStopNonce=$stopNonce}
 }catch{
  # No forced stop; a worker can own a business job. Held status remains unresolved.
  if(-not $p.HasExited){throw 'OTA_NEW_WORKER_IDENTITY_UNKNOWN'}
  $p.Dispose();throw
 }
}
function Request-OtaWindowsWorkerStop {
 [CmdletBinding()]
 param([Parameter(Mandatory)]$Worker,[ValidateRange(1,60)][int]$WaitSeconds=25)
 if($Worker.Process.HasExited){return $true}
 $stopProperty=$Worker.PSObject.Properties['OtaStopRequestPath']
 if($stopProperty -and $stopProperty.Value){
  $nonce=[string]$Worker.OtaStopNonce
  if($nonce -cnotmatch '^[a-f0-9]{32}$'){throw 'OTA_STOP_NONCE'}
  $directory=Get-OtaPrivateStopDirectory $Worker.OtaStopRoot
  $path=Join-Path $directory ($nonce+'.stop')
  if($path -ine $stopProperty.Value){throw 'OTA_STOP_PATH'}
  $bytes=[Text.Encoding]::ASCII.GetBytes($nonce)
  # Stage the complete request, then publish atomically without replacing an existing request.
  $temporary=Join-Path $directory ([guid]::NewGuid().ToString('N')+'.tmp')
  $made=$false
  try{
   $f=[IO.File]::Open($temporary,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
   $made=$true
   try{$f.Write($bytes);$f.Flush($true)}finally{$f.Dispose()}
   if((Get-OtaPrivateStopDirectory $Worker.OtaStopRoot) -ine $directory){throw 'OTA_STOP_PATH'}
   [IO.File]::Move($temporary,$path,$false)
   $made=$false
  }finally{
   if($made -and (Get-OtaPrivateStopDirectory $Worker.OtaStopRoot) -ieq $directory){[IO.File]::Delete($temporary)}
  }
  if(-not $Worker.Process.WaitForExit($WaitSeconds*1000)){return $false}
  # Leave the nonce-specific request as evidence; it cannot stop another process.
  $Worker.Process.Dispose()
  return $true
 }
 $path=Join-Path $Worker.RunnerRoot 'pause-agent.flag'
 $f=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
 try{$v=[Text.Encoding]::ASCII.GetBytes('stop');$f.Write($v);$f.Flush($true)}finally{$f.Dispose()}
 if(-not $Worker.Process.WaitForExit($WaitSeconds*1000)){return $false}
 [IO.File]::Delete($path)
 $Worker.Process.Dispose()
 return $true
}
