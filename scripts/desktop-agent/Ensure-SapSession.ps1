[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidatePattern('^[^/\r\n]{1,120}$')][string]$Connection,
 [Parameter(Mandatory)][ValidatePattern('^[A-Za-z0-9]{3}$')][string]$System,
 [Parameter(Mandatory)][ValidatePattern('^\d{3}$')][string]$Client,
 [Parameter(Mandatory)][ValidatePattern('^[^\r\n]{1,64}$')][string]$SapUser,
 [ValidateRange(5,180)][int]$TimeoutSeconds=45,
 [switch]$Open,
 [switch]$PrefillLogin,
 [switch]$StayOnline
)
$ErrorActionPreference='Stop'
if($StayOnline -and $Open){throw 'SAP_GATE_ARGUMENT'}
if($PrefillLogin -and -not $Open){throw 'SAP_GATE_ARGUMENT'}
Set-StrictMode -Version Latest
$mutex=[Threading.Mutex]::new($false,'Local\SigActiva-HppSapSessionGate')
$owns=$false
try {
 try {$owns=$mutex.WaitOne(0)} catch [Threading.AbandonedMutexException] {$owns=$true}
 if(-not $owns){ throw 'SAP_GATE_ALREADY_RUNNING' }
 if([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or -not [Environment]::UserInteractive){throw 'SAP_INTERACTIVE_WINDOWS_REQUIRED'}
 $roots=@([Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:ProgramFiles) | Where-Object {$_} | Select-Object -Unique
 $sap=$roots | ForEach-Object {Join-Path $_ 'SAP\FrontEnd\SAPgui\saplogon.exe'} | Where-Object {Test-Path -LiteralPath $_ -PathType Leaf} | Select-Object -First 1
 if(-not $sap){throw 'SAP_LOGON_NOT_FOUND'}
 $hostPath=Join-Path $env:SystemRoot 'System32\cscript.exe'
 $vb=Join-Path $PSScriptRoot 'SapSessionGate.vbs'
 $p=[Diagnostics.ProcessStartInfo]::new()
 $p.FileName=$hostPath
 $p.Arguments='//nologo "'+$vb+'"'
 $p.UseShellExecute=$false
 $p.CreateNoWindow=$true
 $p.RedirectStandardOutput=$true
 $p.RedirectStandardError=$true
 $p.EnvironmentVariables['SIG_GATE_PROFILE']=$Connection
 $p.EnvironmentVariables['SIG_GATE_SID']=$System
 $p.EnvironmentVariables['SIG_GATE_CLIENT']=$Client
 $p.EnvironmentVariables['SIG_GATE_USER']=$SapUser
 $p.EnvironmentVariables['SIG_GATE_OPEN']=[string][int]$Open.IsPresent
 $p.EnvironmentVariables['SIG_GATE_PREFILL_USER']=[string][int]$PrefillLogin.IsPresent
 $p.EnvironmentVariables['SIG_GATE_WAIT']=[string]$TimeoutSeconds
 $p.EnvironmentVariables['SIG_GATE_STAY']=[string][int]$StayOnline.IsPresent
 $sessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId
 if($Open -and -not (Get-Process -Name saplogon,sapgui,saplgpad -ErrorAction SilentlyContinue | Where-Object SessionId -eq $sessionId)){
   $null=Start-Process -FilePath $sap -PassThru
 }
 $child=[Diagnostics.Process]::Start($p)
 try {
   $output=$child.StandardOutput.ReadToEndAsync()
   $ignored=$child.StandardError.ReadToEndAsync()
   if(-not $child.WaitForExit(($TimeoutSeconds+5)*1000)){
     $child.Kill()
     throw 'SAP_GATE_TIMEOUT'
   }
   $status=$output.GetAwaiter().GetResult().Trim()
   if($child.ExitCode -eq 0 -and $status -eq $(if($StayOnline){'SAP_STAY_OK'}else{'SAP_READY'})){Write-Output $status; return}
   if($status -in @('SAP_LOGON_UNAVAILABLE','SAP_SCRIPTING_UNAVAILABLE','SAP_OPEN_FAILED','SAP_LOGIN_REQUIRED','SAP_LOGIN_USER_PREFILLED','SAP_NO_SESSION','SAP_MULTIPLE_SESSIONS','SAP_WRONG_TARGET','SAP_NOT_IDLE','SAP_SESSION_BLOCKED','SAP_STATE_UNKNOWN','SAP_STAY_DISABLED','SAP_STAY_RETURN_FAILED')){throw $status}
   throw 'SAP_GATE_ERROR'
 } finally { $child.Dispose() }
} finally {
 if($owns){$mutex.ReleaseMutex()}
 $mutex.Dispose()
}
