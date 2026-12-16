$ErrorActionPreference='Stop'
$d=$PSScriptRoot
if(-not (Test-Path -LiteralPath (Join-Path $d 'device-token.dpapi') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $d 'pause-agent.flag'))){exit 0}
. (Join-Path $d 'Use-SignedRuntimeEnvironment.ps1')
Use-SigActivaRuntimeEnvironment -Root $d
if(Test-Path -LiteralPath (Join-Path $d 'ota-activation.json') -PathType Leaf){
 if(-not(Test-Path -LiteralPath (Join-Path $d 'pause-agent.flag'))){& (Join-Path $d 'Start-ManagedDesktopAgentOta.ps1') -RuntimeRoot $d | Out-Null}
 & (Join-Path $d 'AgentControlPanel.ps1')
}else{& (Join-Path $d 'AgentControlPanel.ps1') -AutoStartAtLogon}
