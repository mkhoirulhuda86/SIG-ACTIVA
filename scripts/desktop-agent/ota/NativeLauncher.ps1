# Shared Windows process adapter: one code path, pinned origin/config supplied locally.
Set-StrictMode -Version Latest
function Get-OtaSafeAbsoluteFile([string]$Path){
 if(-not [IO.Path]::IsPathFullyQualified($Path) -or $Path.StartsWith('\\')){throw 'OTA_LOCAL_PATH_REQUIRED'}
 $f=Get-Item -LiteralPath $Path -ErrorAction Stop
 if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'OTA_UNSAFE_FILE'}
 for($d=$f.Directory;$null -ne $d;$d=$d.Parent){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'OTA_UNSAFE_DIRECTORY'}}
 $f.FullName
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
  [pscustomobject]@{Process=$p;StartId=$id;ChildNonce=$nonce;Sequence=[int]$Slot.Sequence;PackageSha256=$Slot.PackageSha256;RunnerRoot=$Config.RuntimeRoot}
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
 $path=Join-Path $Worker.RunnerRoot 'pause-agent.flag'
 $f=[IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
 try{$v=[Text.Encoding]::ASCII.GetBytes('stop');$f.Write($v);$f.Flush($true)}finally{$f.Dispose()}
 if(-not $Worker.Process.WaitForExit($WaitSeconds*1000)){return $false}
 [IO.File]::Delete($path)
 $Worker.Process.Dispose()
 return $true
}
