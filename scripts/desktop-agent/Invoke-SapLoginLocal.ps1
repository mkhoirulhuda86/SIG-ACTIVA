[CmdletBinding()]
param([Parameter(Mandatory)][string]$SapProfilePath,[Parameter(Mandatory)][Uri]$PreviewOrigin,[switch]$LocalProduction)
$ErrorActionPreference='Stop'
$VerbosePreference='SilentlyContinue'
$DebugPreference='SilentlyContinue'
Set-StrictMode -Version Latest
$secret=$null; $ptr=[IntPtr]::Zero; $latchMade=$false; $vault=$null; $owned=$false
try{
 if([Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0 -or -not [Environment]::UserInteractive){return 'SAP_UNAVAILABLE'}
 . (Join-Path $PSScriptRoot 'SapLoginVault.ps1')
 $profile=Get-Content -LiteralPath $SapProfilePath -Raw|ConvertFrom-Json
 if($LocalProduction){
  $expected='https://sigactiva.vercel.app/'
  $expectedProfile=Join-Path $PSScriptRoot 'sap-profile.production.json'
  if($PreviewOrigin.AbsoluteUri -cne $expected -or
     [IO.Path]::GetFileName($PSScriptRoot) -cne 'DesktopAgentProduction' -or
     (Resolve-Path -LiteralPath $SapProfilePath).Path -ine $expectedProfile){return 'SAP_BLOCKED'}
 }elseif($PreviewOrigin.Scheme -cne 'https' -or $PreviewOrigin.Host -ieq 'sigactiva.vercel.app'){return 'SAP_BLOCKED'}
 $key=Get-SapLoginVaultKey $profile
 $vault=[Threading.Mutex]::new($false,'Local\SIGActiva-Staging-SapVault')
 try{$owned=$vault.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
 if(-not $owned){return 'SAP_BLOCKED'}
 $sapArgs=@{Connection=$profile.connection;System=$profile.system;Client=$profile.client;SapUser=$profile.sapUser;TimeoutSeconds=8}
 $gate=Join-Path $PSScriptRoot 'Ensure-SapSession.ps1'
 try{if((& $gate @sapArgs) -ceq 'SAP_READY'){return 'SAP_READY'}}catch{
  $gateResult=$_.Exception.Message
  if($gateResult -cnotin @('SAP_LOGIN_REQUIRED','SAP_LOGON_UNAVAILABLE','SAP_NO_SESSION')){return 'SAP_BLOCKED'}
 }
 $latch=Get-SapLoginLatch $key
 if([IO.File]::Exists($latch)){return 'LOCAL_REARM_REQUIRED'}
 $secret=[SigActivaSapVault]::Load("SIGActiva/SAP/$key",[string]$profile.sapUser)
 if($null -eq $secret){return 'LOCAL_CREDENTIAL_MISSING'}
 if($gateResult -cne 'SAP_LOGIN_REQUIRED'){
  try{if((& $gate @sapArgs -Open -PrefillLogin) -ceq 'SAP_READY'){return 'SAP_READY'}}
  catch{if($_.Exception.Message -cne 'SAP_LOGIN_USER_PREFILLED'){return 'SAP_UNAVAILABLE'}}
 }
 [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($latch))
 $si=[Diagnostics.ProcessStartInfo]::new()
 $si.FileName=Join-Path $env:SystemRoot 'System32\cscript.exe'
 $si.Arguments='//nologo "'+(Join-Path $PSScriptRoot 'Submit-StoredSapLogin.vbs')+'"'
 $si.UseShellExecute=$false;$si.CreateNoWindow=$true
 $si.RedirectStandardInput=$true;$si.RedirectStandardOutput=$true;$si.RedirectStandardError=$true
 foreach($k in @{
   SIG_GATE_PROFILE=$profile.connection;SIG_GATE_SID=$profile.system;SIG_GATE_CLIENT=$profile.client;
   SIG_GATE_USER=$profile.sapUser;SIG_GATE_OPEN='0';SIG_GATE_WAIT='5';
   SIG_GATE_STORED_LOCAL='1';SIG_GATE_STORED_LATCH=$latch;
   SIG_GATE_PREFILL_USER='0';SIG_GATE_STAY='0'
  }.GetEnumerator()){$si.EnvironmentVariables[$k.Key]=[string]$k.Value}
 $proc=[Diagnostics.Process]::Start($si)
 try{
  $o=$proc.StandardOutput.ReadToEndAsync();$ignored=$proc.StandardError.ReadToEndAsync()
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  try{
   for($i=0;$i -lt $secret.Length;$i++){
    $code=[int][Runtime.InteropServices.Marshal]::ReadInt16($ptr,2*$i) -band 65535
    $proc.StandardInput.Write($code.ToString('X4'))
   }
   $proc.StandardInput.WriteLine()
  }finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$ptr=[IntPtr]::Zero;$proc.StandardInput.Close()}
  if(-not $proc.WaitForExit(12000)){$proc.Kill();return 'SAP_LOGIN_NOT_CONFIRMED'}
  $reply=$o.GetAwaiter().GetResult().Trim()
  $latchMade=[IO.File]::Exists($latch)
  if($reply -ceq 'SAP_READY'){return 'SAP_READY'}
  if($reply -ceq 'LOCAL_REARM_REQUIRED'){return 'LOCAL_REARM_REQUIRED'}
  if($reply -cne 'SAP_LOGIN_SUBMITTED'){if($latchMade){return 'SAP_LOGIN_NOT_CONFIRMED'};return 'SAP_BLOCKED'}
 }finally{$proc.Dispose()}
 for($try=0;$try -lt 2;$try++){
  try{
   if((& $gate @sapArgs) -ceq 'SAP_READY'){
    [IO.File]::Delete($latch)
    return 'SAP_READY'
   }
  }catch{}
  if($try -eq 0){Start-Sleep -Seconds 2}
 }
 return 'SAP_LOGIN_NOT_CONFIRMED'
}catch{
 if($latchMade){return 'SAP_LOGIN_NOT_CONFIRMED'}
 return 'SAP_BLOCKED'
}finally{if($null -ne $secret){$secret.Dispose()};if($owned){$vault.ReleaseMutex()};if($vault){$vault.Dispose()}}
