[CmdletBinding()]
param([switch]$SmokeTest)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$path=Join-Path $env:LOCALAPPDATA 'SIGActiva\DesktopAgent\status.json'
function Read-MonitorStatus {
 try {
  $r=[IO.File]::ReadAllText($path)|ConvertFrom-Json
  if(([DateTime]::UtcNow-[DateTimeOffset]::Parse($r.updatedUtc).UtcDateTime).TotalSeconds -ge 60){return 'STOPPED'}
  if($r.state -in @('READY','RUNNING','WAITING_LOGIN','SAP_BLOCKED','STARTING','DISCONNECTED','STOPPED')){return $r.state}
 }catch{}
 return 'STOPPED'
}
$labels=@{
 READY=@('Online','Tersambung. Agent siap menerima antrean.','DarkGreen')
 RUNNING=@('Sedang menarik','SAP sedang memproses permintaan HPP.','DarkGreen')
 WAITING_LOGIN=@('Menunggu login SAP','Agent tersambung. Login ke SAP agar antrean berjalan.','DarkGoldenrod')
 SAP_BLOCKED=@('SAP belum siap','Periksa sesi atau dialog SAP di PC ini.','DarkGoldenrod')
 STARTING=@('Menghubungkan','Agent sedang menghubungi SIG Activa.','DimGray')
 DISCONNECTED=@('Koneksi terputus','Periksa jaringan atau akses perangkat ke SIG Activa.','DarkRed')
 STOPPED=@('Offline','Agent tidak berjalan atau belum mengirim kabar.','DarkRed')
}
$form=[Windows.Forms.Form]::new()
$form.Text='SIG Activa | Desktop Agent'
$form.StartPosition='CenterScreen'
$form.ClientSize=[Drawing.Size]::new(470,194)
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.BackColor=[Drawing.Color]::White
$heading=[Windows.Forms.Label]::new()
$heading.Text='STATUS DESKTOP AGENT'
$heading.SetBounds(22,19,420,24)
$heading.ForeColor=[Drawing.Color]::DimGray
$heading.Font=[Drawing.Font]::new('Segoe UI',9,[Drawing.FontStyle]::Bold)
$title=[Windows.Forms.Label]::new()
$title.SetBounds(22,52,425,42)
$title.Font=[Drawing.Font]::new('Segoe UI',21,[Drawing.FontStyle]::Bold)
$details=[Windows.Forms.Label]::new()
$details.SetBounds(23,108,422,64)
$details.Font=[Drawing.Font]::new('Segoe UI',10)
$form.Controls.AddRange(@($heading,$title,$details))
function Update-Window {
 $entry=$labels[(Read-MonitorStatus)]
 $title.Text=$entry[0]
 $title.ForeColor=[Drawing.Color]::FromName($entry[2])
 $details.Text=$entry[1]
}
$timer=[Windows.Forms.Timer]::new()
$timer.Interval=2000
$timer.Add_Tick({Update-Window; if($SmokeTest){$form.Close()}})
$form.Add_Shown({Update-Window;$timer.Start()})
try{[void]$form.ShowDialog()}finally{$timer.Dispose();$form.Dispose()}
if($SmokeTest){'WINDOW_SMOKE_OK'}
