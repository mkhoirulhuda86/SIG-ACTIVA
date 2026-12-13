# Companion to the shared runner. Credentials and login UI stay in the separately
# installed local helper, which must support -LocalProduction.
function Get-RemoteSapLoginConfig {
 if($uri.AbsoluteUri -cne 'https://sigactiva.vercel.app/' -or $PreviewBypassFile -or -not $TokenFile -or -not $SapProfilePath){return $null}
 try{
  if(-not $IsWindows -or -not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0){return $null}
  $configFile=Get-Item -LiteralPath (Join-Path $PSScriptRoot 'sap-login.production.local.json') -ErrorAction Stop
  $helper=Get-Item -LiteralPath (Join-Path $PSScriptRoot 'Invoke-SapLoginLocal.ps1') -ErrorAction Stop
  $profileFile=Get-Item -LiteralPath $SapProfilePath -ErrorAction Stop
  foreach($file in @($configFile,$helper,$profileFile)){
   if($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $null}
  }
  if($configFile.Length -gt 4096){return $null}
  $config=Get-Content -LiteralPath $configFile.FullName -Raw|ConvertFrom-Json -AsHashtable
  if($config.Count -ne 5 -or ($config.protocol -isnot [long] -and $config.protocol -isnot [int]) -or $config.protocol -ne 1 -or
     $config.enabled -isnot [bool] -or -not $config.enabled -or $config.origin -cne $uri.AbsoluteUri -or
     $config.helperSha256 -cnotmatch '^[a-f0-9]{64}$' -or $config.profileSha256 -cnotmatch '^[a-f0-9]{64}$'){return $null}
  if((Get-FileHash -LiteralPath $helper.FullName).Hash.ToLowerInvariant() -cne $config.helperSha256 -or
     (Get-FileHash -LiteralPath $profileFile.FullName).Hash.ToLowerInvariant() -cne $config.profileSha256){return $null}
  return @{helper=$helper.FullName;profile=$profileFile.FullName;latch=(Join-Path $workRoot 'remote-sap-login.rearm')}
 }catch{return $null}
}

function Send-SapLoginRequest($payload){
 $payload.protocol=1
 $json=ConvertTo-Json -InputObject $payload -Compress
 Invoke-RestMethod -Method Post -Uri ($endpoint+'/sap-login') -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 5 -MaximumRedirection 0
}

function Invoke-RemoteSapLoginHelper($config){
 if($null -eq $config -or (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'pause-agent.flag'))){return 'SAP_BLOCKED'}
 if(Test-Path -LiteralPath $config.latch){return 'LOCAL_REARM_REQUIRED'}
 $state=Get-SapReadiness
 if($state -eq 'READY'){return 'SAP_READY'}
 if($state -ne 'WAITING_LOGIN'){return 'SAP_BLOCKED'}
 $latchMade=$false
 try{
  $si=[Diagnostics.ProcessStartInfo]::new()
  $si.FileName=Join-Path $PSHOME 'pwsh.exe'
  foreach($arg in @('-NoProfile','-NonInteractive','-STA','-File',$config.helper,'-SapProfilePath',$config.profile,'-PreviewOrigin',$uri.AbsoluteUri,'-LocalProduction')){
   $si.ArgumentList.Add($arg)
  }
  $si.UseShellExecute=$false
  $si.CreateNoWindow=$true
  $si.RedirectStandardOutput=$true
  $si.RedirectStandardError=$true
  # Lock out automatic retries even if the helper times out or this worker crashes.
  [IO.File]::Open($config.latch,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()
  $latchMade=$true
  $child=[Diagnostics.Process]::Start($si)
  try{
   $stdout=$child.StandardOutput.ReadToEndAsync()
   $stderr=$child.StandardError.ReadToEndAsync()
   if(-not $child.WaitForExit(40000)){
    $child.Kill($true)
    [void]$child.WaitForExit(3000)
    return 'SAP_LOGIN_NOT_CONFIRMED'
   }
   if(-not $stdout.IsCompletedSuccessfully -or -not $stderr.IsCompletedSuccessfully -or $child.ExitCode -ne 0){return 'SAP_LOGIN_NOT_CONFIRMED'}
   $code=$stdout.GetAwaiter().GetResult().Trim()
   if($code -ceq 'SAP_READY' -and (Get-SapReadiness) -eq 'READY'){
    [IO.File]::Delete($config.latch)
    return 'SAP_READY'
   }
   if($code -ceq 'LOCAL_CREDENTIAL_MISSING'){
    # The installed helper emits this only before starting a login.
    [IO.File]::Delete($config.latch)
    return $code
   }
   if($code -cin @('LOCAL_REARM_REQUIRED','SAP_UNAVAILABLE','SAP_BLOCKED')){
    # Preserve the worker latch even for ambiguous non-success helper results.
    return $code
   }
   return 'SAP_LOGIN_NOT_CONFIRMED'
  }finally{$child.Dispose()}
 }catch{
  if($latchMade){return 'SAP_LOGIN_NOT_CONFIRMED'}
  return 'SAP_BLOCKED'
 }
}

function Invoke-RemoteSapLoginJob {
 $reply=Send-SapLoginRequest @{action='claim'}
 if($null -eq $reply -or $null -eq $reply.PSObject.Properties['job'] -or $null -eq $reply.job){return $false}
 $job=$reply.job
 if([string]$job.id -cnotmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' -or [string]$job.claim -cnotmatch '^[a-f0-9]{64}$'){return $false}
 $outcome=Invoke-RemoteSapLoginHelper (Get-RemoteSapLoginConfig)
 $null=Send-SapLoginRequest @{action='finish';jobId=$job.id;claim=$job.claim;outcome=$outcome}
 return $true
}
