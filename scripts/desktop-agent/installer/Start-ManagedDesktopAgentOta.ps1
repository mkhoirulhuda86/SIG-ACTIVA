#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$RuntimeRoot)
$ErrorActionPreference='Stop'
. (Join-Path $RuntimeRoot 'ota\NativeLauncher.ps1')
$root=(Get-Item -LiteralPath $RuntimeRoot).FullName
if(Test-Path -LiteralPath (Join-Path $root 'pause-agent.flag')){return $false}
$marker=Get-OtaSafeAbsoluteFile (Join-Path $root 'ota-activation.json')
if((Get-Item -LiteralPath $marker).Length -gt 2048){throw 'OTA_PROFILE_POINTER'}
$j=[IO.File]::ReadAllText($marker)|ConvertFrom-Json -AsHashtable
$profile=Get-OtaSafeAbsoluteFile $j.profilePath
$parent=Split-Path -Parent $root;$slot=Get-Item -LiteralPath (Split-Path -Parent $profile)
if($slot.Parent.FullName -ine $parent -or $slot.Name -cnotmatch '^DesktopAgentOta-production-[a-f0-9]{32}$' -or [IO.Path]::GetFileName($profile) -cne 'ota-profile.json'){throw 'OTA_PROFILE_POINTER'}
$node=Get-OtaSafeAbsoluteFile (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source
$entry=Get-OtaSafeAbsoluteFile (Join-Path $root 'ota\Start-DesktopAgentOta.mjs')
$argsStart=[Diagnostics.ProcessStartInfo]::new($node)
$argsStart.UseShellExecute=$false;$argsStart.CreateNoWindow=$true
foreach($arg in @($entry,'--profile',$profile)){[void]$argsStart.ArgumentList.Add($arg)}
$process=[Diagnostics.Process]::Start($argsStart)
if(-not $process){throw 'OTA_START_UNCONFIRMED'}
$process.Dispose()
return $true
