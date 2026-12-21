# Opens a password prompt locally. Run as the same Windows user as Desktop Agent.
[CmdletBinding()]
param(
 [Parameter(Mandatory)][string]$SapProfilePath
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'SapLoginVault.ps1')
$profile=Get-Content -LiteralPath $SapProfilePath -Raw|ConvertFrom-Json
$key=Get-SapLoginVaultKey $profile
$worker=[Threading.Mutex]::new($false,'Local\SIGActiva-Staging-SapVault')
$owns=$false
try{
 try{$owns=$worker.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
 if(-not $owns){throw 'Agent preview sedang menggunakan kredensial. Coba setelah selesai.'}
 Add-Type -AssemblyName System.Windows.Forms
 $form=[Windows.Forms.Form]::new()
 $form.Text='SIG Activa | Simpan Password SAP'
 $form.Width=450; $form.Height=270
 $form.StartPosition='CenterScreen'
 $form.TopMost=$true; $form.FormBorderStyle='FixedDialog'
 $label=[Windows.Forms.Label]::new()
 $label.Text="User dan password SAP. Tersimpan hanya di PC ini. Hentikan worker untuk mengganti user."
 $label.SetBounds(18,16,400,44)
 $userBox=[Windows.Forms.TextBox]::new()
 $userBox.AccessibleName='User SAP';$userBox.MaxLength=64;$userBox.Text=[string]$profile.sapUser
 $userBox.SetBounds(18,61,399,26)
 $box=[Windows.Forms.TextBox]::new()
 $box.AccessibleName='Password SAP'
 $box.UseSystemPasswordChar=$true; $box.MaxLength=256
 $box.SetBounds(18,101,399,26)
 $save=[Windows.Forms.Button]::new()
 $save.Text='Simpan'; $save.DialogResult='OK'; $save.SetBounds(223,157,94,31)
 $cancel=[Windows.Forms.Button]::new()
 $cancel.Text='Batal'; $cancel.DialogResult='Cancel'; $cancel.SetBounds(322,157,94,31)
 $form.Controls.AddRange(@($label,$userBox,$box,$save,$cancel))
 $form.AcceptButton=$save; $form.CancelButton=$cancel
 $form.ActiveControl=$box
 $password=[Security.SecureString]::new()
 try{
  if($form.ShowDialog() -ne 'OK' -or -not $box.TextLength){return}
  foreach($character in $box.Text.ToCharArray()){$password.AppendChar($character)}
  $box.Clear(); $password.MakeReadOnly()
  $newUser=$userBox.Text.Trim()
  if($newUser -notmatch '^[A-Z0-9_.@-]{1,64}$'){[void][Windows.Forms.MessageBox]::Show('User SAP tidak valid. Tidak ada perubahan.','SIG Activa');return}
  $changing=$newUser -ine [string]$profile.sapUser
  $guard=$null;$guardOwn=$false
  try {
   if($changing){
    $guard=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
    try{$guardOwn=$guard.WaitOne(0)}catch [Threading.AbandonedMutexException]{$guardOwn=$true}
    if(-not $guardOwn){[void][Windows.Forms.MessageBox]::Show('Hentikan worker sebelum mengganti user SAP. Tidak ada perubahan.','SIG Activa');return}
    $profile.sapUser=$newUser
    $key=Get-SapLoginVaultKey $profile
   }
   [SigActivaSapVault]::Save("SIGActiva/SAP/$key", [string]$profile.sapUser, $password)
   if($changing){
    $file=(Resolve-Path -LiteralPath $SapProfilePath).Path
    $id=[guid]::NewGuid().ToString('N')
    $next="$file.$id.pending";$backup="$file.$id.bak"
    try{
     [IO.File]::WriteAllText($next,($profile|ConvertTo-Json -Depth 20))
     [IO.File]::Replace($next,$file,$backup)
    }finally{if([IO.File]::Exists($next)){[IO.File]::Delete($next)}}
   }
  }finally{if($guardOwn){$guard.ReleaseMutex()};if($guard){$guard.Dispose()}}
  $latch=Get-SapLoginLatch $key
  if(Test-Path -LiteralPath $latch){Remove-Item -LiteralPath $latch}
  [void][Windows.Forms.MessageBox]::Show('Password SAP tersimpan di Windows Credential Manager. Anda boleh menutup jendela ini.','SIG Activa')
 }finally{$box.Clear();$password.Dispose();$form.Dispose()}
}finally{if($owns){$worker.ReleaseMutex()};$worker.Dispose()}
