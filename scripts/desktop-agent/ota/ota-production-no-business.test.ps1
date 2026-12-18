#Requires -Version 7.2
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$runner=Join-Path $PSScriptRoot '../Run-DesktopAgent.ps1'
$launcher=Join-Path $PSScriptRoot 'NativeLauncher.ps1'
$enroll=Join-Path $PSScriptRoot 'New-DesktopAgentOtaEnrollment.ps1'
foreach($path in @($runner,$launcher,$enroll)){
 $errors=$null
 $ast=[Management.Automation.Language.Parser]::ParseFile($path,[ref]$null,[ref]$errors)
 if($errors){throw "Syntax error in $path : $errors"}
 if($path -eq $runner){$worker=$ast}
}
function Check([bool]$ok,[string]$why){if(-not $ok){throw $why}}
Check ($worker.ParamBlock.Parameters.Name.VariablePath.UserPath -ccontains 'OtaPilotNoBusiness') 'Pilot switch missing.'
$send=$worker.Find({param($a) $a -is [Management.Automation.Language.FunctionDefinitionAst] -and $a.Name -ceq 'Send-Request'},$true)
if(-not $send){throw 'Worker transport not found.'}
. ([scriptblock]::Create($send.Extent.Text))
$otaNoBusiness=$true
$tbCapable=$tbCompactCapable=$false
$OtaPreviewOidcFile=$null
$endpoint='https://example.invalid/api/desktop-agent'
$headers=@{}
$script:calls=0
function Invoke-RestMethod {
 param($Method,$Uri,$Headers,$ContentType,$Body,$TimeoutSec,$MaximumRedirection)
 $script:calls++
 [Text.Encoding]::UTF8.GetString($Body) | ConvertFrom-Json
}
foreach($action in @('poll','result','claim','sapLoginClaim','settlementPoll')){
 $blocked=$false
 try{$null=Send-Request @{action=$action}}catch{$blocked=$_.Exception.Message -ceq 'OTA_PILOT_BLOCKED_BUSINESS_REQUEST'}
 Check $blocked "Pilot accepted $action."
}
Check ($script:calls -eq 0) 'Pilot made a business network call.'
$p=Send-Request @{action='heartbeat';state='READY';otaProtocol=1}
Check ($p.action -ceq 'heartbeat' -and $p.otaProtocol -eq 1 -and -not $p.tbCompactCapable) 'Pilot did not send the OTA-only heartbeat.'
$otaNoBusiness=$false
$p=Send-Request @{action='poll'}
Check ($script:calls -eq 2 -and $p.action -ceq 'poll') 'Normal processing was changed.'
$main=$worker.Extent.Text
Check ($main.Contains('if(-not $otaNoBusiness -and $handoff')) 'Business loop is not isolated.'
Check ($main.Contains('if($otaNoBusiness){''READY''}else{Get-SapReadiness}')) 'Pilot can query SAP readiness.'
Write-Output 'OTA pilot transport: pass'
