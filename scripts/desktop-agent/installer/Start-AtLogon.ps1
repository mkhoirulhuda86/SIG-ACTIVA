$ErrorActionPreference='Stop'
$d=$PSScriptRoot
if(-not (Test-Path -LiteralPath (Join-Path $d 'device-token.dpapi') -PathType Leaf) -or (Test-Path -LiteralPath (Join-Path $d 'pause-agent.flag'))){exit 0}
. (Join-Path $d 'Use-SignedRuntimeEnvironment.ps1')
Use-SigActivaRuntimeEnvironment -Root $d
# The service agent is the only logon entry point; the updater never starts at logon.
& (Join-Path $d 'AgentControlPanel.ps1') -AutoStartAtLogon
