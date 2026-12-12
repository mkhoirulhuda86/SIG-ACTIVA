# The preference survives stop/logoff. The old flag is still transient consent
# consumed by the existing local SAP GUI gate.
function Test-StayOnlinePreference([string]$AgentDirectory) {
 -not (Test-Path -LiteralPath (Join-Path $AgentDirectory 'stay-online.off'))
}

function Set-StayOnlinePreference([string]$AgentDirectory,[bool]$Enabled) {
 $off=Join-Path $AgentDirectory 'stay-online.off'
 if($Enabled){[IO.File]::Delete($off)}
 else{
  [IO.File]::WriteAllText($off,'disabled')
  [IO.File]::Delete((Join-Path $AgentDirectory 'stay-online.flag'))
 }
}

function Sync-StayOnlineFlag([string]$AgentDirectory,[bool]$Ready) {
 $flag=Join-Path $AgentDirectory 'stay-online.flag'
 if(-not $Ready -or -not (Test-StayOnlinePreference $AgentDirectory) -or
    (Test-Path -LiteralPath (Join-Path $AgentDirectory 'pause-agent.flag'))){
  [IO.File]::Delete($flag)
  return $null
 }
 if(-not (Test-Path -LiteralPath $flag)){
  try{[IO.File]::Open($flag,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None).Dispose()}
  catch [IO.IOException]{}
 }
 # Recheck after create, in case the control panel toggled or stopped meanwhile.
 if(-not (Test-StayOnlinePreference $AgentDirectory) -or (Test-Path -LiteralPath (Join-Path $AgentDirectory 'pause-agent.flag'))){
  [IO.File]::Delete($flag)
  return $null
 }
 $item=Get-Item -LiteralPath $flag -ErrorAction SilentlyContinue
 if($item -and -not $item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){return $item}
 return $null
}
