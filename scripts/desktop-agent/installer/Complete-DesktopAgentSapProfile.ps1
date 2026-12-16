#Requires -Version 7.2
[CmdletBinding()]
param([Parameter(Mandatory)][string]$ProfilePath)
$ErrorActionPreference='Stop'
if(-not [IO.Path]::IsPathFullyQualified($ProfilePath) -or $ProfilePath.StartsWith('\\') -or
 [IO.Path]::GetFileName($ProfilePath) -cne 'sap-profile.production.json'){throw 'Lokasi profil SAP tidak dikenali.'}
$item=Get-Item -LiteralPath $ProfilePath
if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 4096){throw 'Profil SAP tidak valid.'}
for($d=$item.Directory;$null -ne $d;$d=$d.Parent){if($d.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Folder profil SAP tidak valid.'}}
$p=[IO.File]::ReadAllText($item.FullName)|ConvertFrom-Json -AsHashtable
if($p -isnot [Collections.IDictionary]){throw 'Profil SAP tidak valid.'}
function Profile-Valid([Collections.IDictionary]$Value){
 $c=[string]$Value.connection
 return ($c.Length -gt 0 -and $c.Length -le 128 -and $c -notmatch '[\x00-\x1f]' -and
  [string]$Value.system -match '^[A-Za-z0-9]{3}$' -and [string]$Value.client -match '^[0-9]{3}$' -and
  [string]$Value.sapUser -match '^[A-Za-z0-9_.@-]{1,64}$')
}
if(Profile-Valid $p){[pscustomobject]@{Status='ALREADY_CONFIGURED';ProfileChanged=$false};return}
Write-Host ''
Write-Host 'Lengkapi profil SAP untuk PC ini. Kata sandi tidak diminta.'
$p=@{connection=[string]$p.connection;system=[string]$p.system;client=[string]$p.client;sapUser=[string]$p.sapUser;openOnDemand=$false}
foreach($part in @(@('connection','Nama koneksi di SAP Logon'),@('system','SID SAP (3 karakter)'),@('client','Client SAP (3 angka)'),@('sapUser','User SAP Anda'))){
 $k=$part[0];$prior=$p[$k]
 if(-not [string]::IsNullOrWhiteSpace($prior)){
  $value=Read-Host ($part[1]+' ['+$prior+']')
  if([string]::IsNullOrWhiteSpace($value)){$value=$prior}
 }else{$value=Read-Host $part[1]}
 $p[$k]=$value.Trim()
}
$p.system=$p.system.ToUpperInvariant()
if(-not (Profile-Valid $p)){throw 'Profil tidak lengkap. Buka installer lagi untuk melanjutkan. Agent tidak dimulai.'}
$tmp=Join-Path $item.DirectoryName ('.sap-profile-'+[guid]::NewGuid().ToString('N')+'.tmp')
try{
 [IO.File]::WriteAllText($tmp,(ConvertTo-Json -InputObject $p -Compress),[Text.UTF8Encoding]::new($false))
 [IO.File]::Move($tmp,$item.FullName,$true)
}finally{[IO.File]::Delete($tmp)}
[pscustomobject]@{Status='CONFIGURED';ProfileChanged=$true}
