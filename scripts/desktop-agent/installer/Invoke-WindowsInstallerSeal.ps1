#Requires -Version 7.2
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$KeyName,
 [Parameter(Mandatory)][ValidateSet('Public','Sign','Verify')][string]$Operation,
 [string]$Manifest,
 [string]$Signature
)
$ErrorActionPreference='Stop'
if($KeyName -cnotmatch '^SIGActiva-OTA-(Prod|Staging)-[A-Za-z0-9_-]{1,64}$'){throw 'Nama kunci rilis tidak dikenal.'}
$handle=[Security.Cryptography.CngKey]::Open($KeyName,[Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider)
$rsa=[Security.Cryptography.RSACng]::new($handle)
try{
 if($rsa.KeySize -lt 3072){throw 'Kunci rilis terlalu lemah.'}
 if($Operation -ceq 'Public'){
  $p=$rsa.ExportParameters($false)
  @{modulus=[Convert]::ToBase64String($p.Modulus);exponent=[Convert]::ToBase64String($p.Exponent);pub=$rsa.ExportSubjectPublicKeyInfoPem()}|ConvertTo-Json -Compress
  return
 }
 if($Operation -ceq 'Verify'){
  if(-not ($Manifest -and $Signature) -or (Get-Item -LiteralPath $Manifest).Length -gt 65536 -or (Get-Item -LiteralPath $Signature).Length -gt 1024){throw 'Seed tidak sah.'}
  if(-not $rsa.VerifyData([IO.File]::ReadAllBytes($Manifest),[IO.File]::ReadAllBytes($Signature),[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'Tanda tangan seed tidak cocok.'}
  return
 }
 if(-not ($Manifest -and $Signature) -or (Get-Item -LiteralPath $Manifest).Length -gt 2097152 -or (Test-Path -LiteralPath $Signature)){throw 'Manifest atau keluaran tanda tangan tidak sesuai.'}
 $raw=[IO.File]::ReadAllBytes($Manifest)
 $sig=$rsa.SignData($raw,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
 if(-not $rsa.VerifyData($raw,$sig,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)){throw 'Tidak dapat memverifikasi tanda tangan paket.'}
 [IO.File]::WriteAllBytes($Signature,$sig)
}finally{$rsa.Dispose();$handle.Dispose()}
