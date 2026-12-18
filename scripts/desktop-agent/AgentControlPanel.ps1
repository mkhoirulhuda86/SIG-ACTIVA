param([switch]$SmokeTest,[switch]$AutoStartAtLogon)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$title='SIG Activa Desktop Agent'
$signal=Join-Path $PSScriptRoot 'show-panel.signal'
$once=[Threading.Mutex]::new($false,'Local\SigActiva-Desktop-Panel')
$own=$false
try{ $own=$once.WaitOne(0) }catch [Threading.AbandonedMutexException]{ $own=$true }
if(-not $own){
 try{[IO.File]::WriteAllText($signal,'show')}catch{}
 $once.Dispose()
 return
}
$d=$PSScriptRoot
$tokenFile=Join-Path $d 'device-token.dpapi'
$runner=Join-Path $d 'Run-DesktopAgent.ps1'
$catalog=Join-Path $d 'catalog.production.json'
$profile=Join-Path $d 'sap-profile.production.json'
$stopFile=Join-Path $d 'pause-agent.flag'
$statusFile=Join-Path (Split-Path -Parent $d) 'DesktopAgent\status.json'
$origin='https://sigactiva.vercel.app'
$installerOtaPins=Join-Path $d 'ota-installer-pins.json'
$otaPins=$null
if(Test-Path -LiteralPath $installerOtaPins -PathType Leaf){
 . (Join-Path $d 'ota\NativeLauncher.ps1')
 . (Join-Path $d 'ota\Invoke-DesktopAgentActivation.ps1')
 $otaPins=Read-OtaState (Get-OtaSafeAbsoluteFile $installerOtaPins)
 if(-not (Test-OtaChannelOrigin $otaPins.Channel $otaPins.Origin)){throw 'OTA_INSTALLER_SCOPE'}
 $origin=$otaPins.Origin
 if($otaPins.Channel -ceq 'staging'){$statusFile=Join-Path (Split-Path -Parent $d) 'DesktopAgentOtaStagingStatus\status.json'}
}
function Get-AgentServerHeaders([string]$Token){
 $h=@{Authorization=('Bearer '+$Token)}
 if($otaPins -and $otaPins.Channel -ceq 'staging'){
  $oidc=Join-Path $d 'ota-preview-oidc.local'
  if(Test-Path -LiteralPath $oidc -PathType Leaf){
   $h['x-vercel-trusted-oidc-idp-token']=Read-OtaPreviewMachineCredential @{ExpectedChannel='staging';PreviewOidcFile=$oidc}
  }
 }
 $h
}
$exe=Join-Path $PSHOME 'pwsh.exe'
$script:newWorker=$null
$script:launchAt=[DateTime]::MinValue
$script:feedback=''
function Worker-Active {
 $m=[Threading.Mutex]::new($false,'Local\SIGActiva-DesktopAgent-Worker')
 try{
  if($m.WaitOne(0)){$m.ReleaseMutex();return $false}
  return $true
 }catch [Threading.AbandonedMutexException]{$m.ReleaseMutex();return $false}
 finally{$m.Dispose()}
}
function Utc-Time($val){
 if($val -is [DateTime]){return $val.ToUniversalTime()}
 if($val -is [DateTimeOffset]){return $val.UtcDateTime}
 return [DateTimeOffset]::Parse([string]$val).UtcDateTime
}
$form=[Windows.Forms.Form]::new()
$form.Text=$title
$form.StartPosition='CenterScreen'
$form.ClientSize=[Drawing.Size]::new(662,600)
$form.FormBorderStyle='FixedDialog'
$form.MaximizeBox=$false
$form.ShowInTaskbar=$false
$form.BackColor=[Drawing.Color]::White
$form.Font=[Drawing.Font]::new('Segoe UI',10)
function Label($text,$x,$y,$w,$h){
 $v=[Windows.Forms.Label]::new();$v.Text=$text;$v.SetBounds($x,$y,$w,$h);$form.Controls.Add($v);return $v
}
function Button($text,$x,$y,$w){
 $v=[Windows.Forms.Button]::new();$v.Text=$text;$v.SetBounds($x,$y,$w,34);$form.Controls.Add($v);return $v
}
$header=Label 'SIG Activa' 22 18 490 24
$header.ForeColor=[Drawing.Color]::DimGray
$head=Label '' 20 49 500 37
$head.Font=[Drawing.Font]::new('Segoe UI',20,[Drawing.FontStyle]::Bold)
$sub=Label '' 22 88 492 40
$last=Label '' 22 126 492 23
$start=Button 'Mulai agent' 22 155 118
$stop=Button 'Berhenti aman' 151 155 127
$sap=Button 'Buka SAP Logon' 289 155 131
$web=Button 'Buka SAP Sync' 22 204 125
$shutdown=Button 'Matikan agent && tray' 160 204 210
$pairInfo=Label 'Pairing perangkat' 22 480 605 23
$pairInfo.Font=[Drawing.Font]::new('Segoe UI',10,[Drawing.FontStyle]::Bold)
$pairHint=Label 'Token ada di SAP Data Sync setelah admin mendaftarkan perangkat.' 22 505 605 35
$inputBox=[Windows.Forms.TextBox]::new()
$inputBox.SetBounds(22,543,470,28)
$inputBox.UseSystemPasswordChar=$true
$inputBox.MaxLength=96
$inputBox.PlaceholderText='Tempel token baru hanya jika perlu'
$form.Controls.Add($inputBox)
$save=Button 'Simpan token' 505 537 130
$msg=Label '' 22 576 605 23
$msg.ForeColor=[Drawing.Color]::DimGray
$jobsHead=Label 'Antrean dan riwayat perangkat ini' 22 254 410 25
$jobsHead.Font=[Drawing.Font]::new('Segoe UI',10,[Drawing.FontStyle]::Bold)
$refreshJobs=Button 'Refresh job' 510 245 125
$jobList=[Windows.Forms.ListView]::new()
$jobList.SetBounds(22,286,613,151)
$jobList.View='Details'
$jobList.FullRowSelect=$true
$jobList.GridLines=$true
$jobList.MultiSelect=$false
$jobList.HeaderStyle='Nonclickable'
$jobList.HideSelection=$false
foreach($c in @(@('Job',166),@('Periode',84),@('Status',156),@('Diminta (WIB)',180))){
 $null=$jobList.Columns.Add([string]$c[0],[int]$c[1])
}
$form.Controls.Add($jobList)
$jobInfo=Label 'Daftar belum dimuat.' 22 444 615 26
$jobInfo.ForeColor=[Drawing.Color]::DimGray
$script:jobsSignature=$null
$script:lastJobsCheck=[DateTime]::MinValue
$script:lastJobsSuccess=$null
$script:jobsTask=$null
$script:jobsRequest=$null
$script:jobsGeneration=0
$script:jobsRequestGeneration=0
$httpHandler=[Net.Http.HttpClientHandler]::new()
$httpHandler.AllowAutoRedirect=$false
$httpHandler.UseCookies=$false
$jobsHttp=[Net.Http.HttpClient]::new($httpHandler)
$jobsHttp.Timeout=[TimeSpan]::FromSeconds(8)
$jobsHttp.MaxResponseContentBufferSize=65536
function Render-JobRows($items){
 $serialized=ConvertTo-Json -InputObject @($items) -Depth 5 -Compress
 if($serialized -eq $script:jobsSignature){return}
 $jobList.BeginUpdate()
 try{
  $jobList.Items.Clear()
  foreach($job in @($items)){
   $name=switch($job.kind){'HPP_EXTRACT'{'Tarik data HPP'}default{[string]$job.kind}}
   $period=if($job.period -and $job.year){'{0:00}/{1}' -f [int]$job.period,[int]$job.year}else{'-'}
   $status=switch($job.status){
    'QUEUED'{@('Queue','DarkGoldenrod')}
    'RUNNING'{@('On progress','RoyalBlue')}
    'REVIEW'{@('Complete (Review)','DarkGreen')}
    'PUBLISHED'{@('Complete','DarkGreen')}
    'UNCHANGED'{@('Complete','DarkGreen')}
    'FAILED'{@('Gagal','DarkRed')}
    'CANCELLED'{@('Dibatalkan','DimGray')}
    'LEASE_EXPIRED'{@('Waktu job habis','DarkRed')}
    default{@('Tidak diketahui','DimGray')}
   }
   $at=if($job.requestedAt){(Utc-Time $job.requestedAt).AddHours(7).ToString('dd/MM HH:mm:ss')}else{'-'}
   $row=[Windows.Forms.ListViewItem]::new($name)
   $row.UseItemStyleForSubItems=$false
   $null=$row.SubItems.Add($period)
   $badge=$row.SubItems.Add([string]$status[0])
   $badge.ForeColor=[Drawing.Color]::FromName([string]$status[1])
   $null=$row.SubItems.Add($at)
   $null=$jobList.Items.Add($row)
  }
  $script:jobsSignature=$serialized
 }finally{$jobList.EndUpdate()}
}
function Update-JobList([switch]$Now){
 if($SmokeTest){return}
 if($script:jobsTask){
  if(-not $script:jobsTask.IsCompleted){return}
  $res=$null
  try{
   $res=$script:jobsTask.GetAwaiter().GetResult()
   if($script:jobsRequestGeneration -ne $script:jobsGeneration){return}
   if([int]$res.StatusCode -eq 401 -or [int]$res.StatusCode -eq 403){
    Render-JobRows @()
    $script:lastJobsSuccess=$null
    $jobInfo.Text='Akses daftar job ditolak. Periksa token pairing.'
    return
   }
   if(-not $res.IsSuccessStatusCode){throw 'Job list unavailable'}
   $data=$res.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json
   if($data.ok -ne $true -or $null -eq $data.items -or @($data.items).Count -gt 60){throw 'Unexpected job list'}
   $items=@($data.items)
   Render-JobRows $items
   $script:lastJobsSuccess=[DateTime]::UtcNow
   $jobInfo.Text=if($items.Count){'Diperbarui '+$script:lastJobsSuccess.AddHours(7).ToString('HH:mm:ss')+' WIB. Complete (Review) belum dipublikasikan.'}else{'Belum ada job untuk perangkat ini.'}
  }catch{
   $jobInfo.Text=if($script:lastJobsSuccess){'Tidak dapat diperbarui. Menampilkan daftar terakhir.'}else{'Daftar job belum bisa dimuat dari SIG Activa.'}
  }finally{
   if($res){$res.Dispose()}
   $script:jobsRequest.Dispose()
   $script:jobsRequest=$null;$script:jobsTask=$null
   $refreshJobs.Enabled=$true
  }
  return
 }
 if(-not $form.Visible){return}
 if(-not $Now -and ([DateTime]::UtcNow-$script:lastJobsCheck).TotalSeconds -lt 15){return}
 $script:lastJobsCheck=[DateTime]::UtcNow
 if(-not(Test-Path -LiteralPath $tokenFile -PathType Leaf)){
  Render-JobRows @();$jobInfo.Text='Simpan token pairing untuk melihat job.';return
 }
 try{
  $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($tokenFile).Trim())
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try{$deviceToken=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}
  finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose()}
  if($deviceToken -cnotmatch '^[a-f0-9]{64}$'){throw 'Invalid local token'}
  $script:jobsRequest=[Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Post,($origin+'/api/desktop-agent'))
  $script:jobsRequest.Headers.Authorization=[Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$deviceToken)
  $script:jobsRequest.Content=[Net.Http.StringContent]::new('{"protocol":1,"action":"listJobs"}',[Text.Encoding]::UTF8,'application/json')
  $script:jobsRequestGeneration=$script:jobsGeneration
  $script:jobsTask=$jobsHttp.SendAsync($script:jobsRequest)
  $refreshJobs.Enabled=$false
 }catch{
  if($script:jobsRequest){$script:jobsRequest.Dispose();$script:jobsRequest=$null}
  $jobInfo.Text='Daftar job belum bisa dimuat. Periksa pairing dan koneksi.'
  $refreshJobs.Enabled=$true
 }finally{$deviceToken=$null}
}
$refreshJobs.Add_Click({Update-JobList -Now})

$script:sapLoginNoticeShown=$false
function Get-SapLoginNotice([bool]$shown,[string]$state,[bool]$fresh,[bool]$queued){
 if(-not $fresh){return @{Notify=$false;Shown=$shown}}
 if($state -in @('READY','RUNNING') -or ($state -eq 'WAITING_LOGIN' -and -not $queued)){
  return @{Notify=$false;Shown=$false}
 }
 if($state -eq 'WAITING_LOGIN' -and $queued -and -not $shown){return @{Notify=$true;Shown=$true}}
 return @{Notify=$false;Shown=$shown}
}
function Refresh-Panel {
 $active=Worker-Active
 $starting=$null -ne $script:newWorker -and -not $script:newWorker.HasExited -and
  ([DateTime]::UtcNow-$script:launchAt).TotalSeconds -lt 20
 $stopping=$active -and (Test-Path -LiteralPath $stopFile)
 $paired=Test-Path -LiteralPath $tokenFile -PathType Leaf
 $state='STOPPED'
 $fresh=$false
 $loginQueued=$false
 $last.Text='Kontak terakhir: belum ada'
 if($active){
  try{
   $r=[IO.File]::ReadAllText($statusFile)|ConvertFrom-Json
   $age=([DateTime]::UtcNow-(Utc-Time $r.updatedUtc)).TotalSeconds
   if($age -ge 0 -and $age -lt 60){
    $state=$r.state
    $fresh=$true
    $prop=$r.PSObject.Properties['sapLoginNeeded']
    $loginQueued=$null -ne $prop -and $prop.Value -is [bool] -and $prop.Value
   }else{$state='DISCONNECTED'}
   if($r.lastContactUtc){$last.Text='Kontak terakhir: '+(Utc-Time $r.lastContactUtc).AddHours(7).ToString('dd MMM yyyy, HH:mm:ss')+' WIB'}
  }catch{$state='STARTING'}
 }elseif($starting){$state='STARTING'}
 if($stopping){$state='STOPPING'}
 $entry=switch($state){
 'READY' { @('Online','Terhubung ke SIG Activa. Siap menerima antrean pekerjaan.','DarkGreen') }
 'RUNNING' { @('Sedang menarik','Agent sedang menjalankan job SIG Activa.','DarkGreen') }
 'WAITING_LOGIN' { @('Menunggu login SAP','SIG Activa terhubung. Masuk ke SAP Easy Access untuk melanjutkan.','DarkGoldenrod') }
 'SAP_BLOCKED' { @('SAP belum siap','Periksa dialog SAP dan pastikan hanya sesi HPP yang aktif.','DarkGoldenrod') }
 'STARTING' { @('Menghubungkan','Agent sedang memulai koneksi.','DimGray') }
 'STOPPING' { @('Sedang berhenti','Agent menyelesaikan pekerjaan yang sedang berlangsung sebelum berhenti.','DimGray') }
 'DISCONNECTED' { @('Koneksi terputus','Periksa jaringan atau token pairing.','DarkRed') }
 default {
  if($paired){@('Berhenti','Klik Mulai agent. Menutup panel tidak menghentikan agent.','DimGray')}
  else{@('Belum dipasangkan','Daftarkan perangkat di SAP Data Sync dan simpan token di bawah.','DimGray')}
 }
 }
 $head.Text=$entry[0];$sub.Text=$entry[1];$head.ForeColor=[Drawing.Color]::FromName($entry[2])
 $start.Enabled=$paired -and -not ($active -or $starting -or $script:shutdownRequested)
 $stop.Enabled=($active -or $starting) -and -not $stopping
 $shutdown.Enabled=-not $script:shutdownRequested
 $inputBox.Enabled=-not ($active -or $starting -or $script:shutdownRequested)
 $save.Enabled=$inputBox.Enabled -and $inputBox.Text.Trim().Length -gt 0
 $pairInfo.Text=if($paired){'Pairing perangkat: tersimpan di Windows'}else{'Pairing perangkat: belum ada token'}
 $pairHint.Text=if($inputBox.Enabled){'Ambil token dari SAP Data Sync setelah admin mendaftarkan perangkat.'}else{'Token tidak perlu diisi ulang. Hentikan agent jika ingin mengganti token.'}
 $msg.Text=$script:feedback
 if($null -ne $tray){
  $tray.Text='SIG Activa: '+$entry[0]
  if($tray.Visible -and -not $SmokeTest){
   $notice=Get-SapLoginNotice $script:sapLoginNoticeShown $state $fresh $loginQueued
   $script:sapLoginNoticeShown=$notice.Shown
   if($notice.Notify){
    $tray.ShowBalloonTip(9000,'SIG Activa: login SAP diperlukan','Ada job menunggu. Login ke SAP sampai layar Easy Access agar agen bisa melanjutkan.',[Windows.Forms.ToolTipIcon]::Info)
   }
  }
  $tray.Icon=switch($state){
   'READY' {[Drawing.SystemIcons]::Information}
   'RUNNING' {[Drawing.SystemIcons]::Information}
   'DISCONNECTED' {[Drawing.SystemIcons]::Error}
   'STOPPED' {[Drawing.SystemIcons]::Application}
   default {[Drawing.SystemIcons]::Warning}
  }
  $trayStart.Enabled=$start.Enabled
  $trayStop.Enabled=$stop.Enabled
 }
}
function Start-Worker {
 if(Worker-Active){return}
 if(-not(Test-Path -LiteralPath $tokenFile -PathType Leaf)){throw 'Token belum tersimpan'}
 if(Test-Path -LiteralPath $stopFile){Remove-Item -LiteralPath $stopFile}
 $runtimeEnvironment=Join-Path $d 'Use-SignedRuntimeEnvironment.ps1'
 if(Test-Path -LiteralPath $runtimeEnvironment -PathType Leaf){. $runtimeEnvironment;Use-SigActivaRuntimeEnvironment -Root $d}
 if($otaPins -and -not (Test-Path -LiteralPath (Join-Path $d 'ota-activation.json'))){
  $secure=([IO.File]::ReadAllText($tokenFile)).Trim()|ConvertTo-SecureString
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try{
   $pairedToken=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
   if($pairedToken -cnotmatch '^[a-f0-9]{64}$'){throw 'OTA_DEVICE_TOKEN'}
   $paired=Invoke-RestMethod -Uri ($origin+'/api/desktop-agent') -Method Post -Headers (Get-AgentServerHeaders $pairedToken) -ContentType 'application/json' -Body '{"protocol":1,"action":"heartbeat","state":"WAITING_LOGIN"}' -MaximumRedirection 0 -TimeoutSec 8
   if($paired.ok -ne $true -or [string]$paired.deviceId -cnotmatch '^[a-f0-9-]{36}$'){throw 'OTA_DEVICE_ID_NOT_CONFIRMED'}
   $null=& (Join-Path $d 'Enable-DesktopAgentOtaAfterPairing.ps1') -DeviceId ([guid]$paired.deviceId) -RuntimeRoot $d
  }finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr);$secure.Dispose();$pairedToken=$null}
 }
 if(Test-Path -LiteralPath (Join-Path $d 'ota-activation.json')){
  . (Join-Path $d 'ota\Start-VerifiedDesktopAgentSlot.ps1')
  $active=Start-VerifiedDesktopAgentSlot -RuntimeRoot $d -ExpectedOrigin $origin
  $script:newWorker=$active.Process
  $script:launchAt=[DateTime]::UtcNow
  return
 }
 if($otaPins -and $otaPins.Channel -ceq 'staging'){throw 'Siapkan pairing OTA staging sebelum menjalankan agent.'}
 $argsValue=@('-NoLogo','-NoProfile','-NonInteractive','-File',$runner,'-BaseUrl',$origin,'-CatalogPath',$catalog,'-TokenFile',$tokenFile,'-SapProfilePath',$profile)
 $psi=[Diagnostics.ProcessStartInfo]::new()
 $psi.FileName=$exe
 $psi.CreateNoWindow=$true
 $psi.UseShellExecute=$false
 foreach($a in $argsValue){$psi.ArgumentList.Add($a)}
 $script:newWorker=[Diagnostics.Process]::Start($psi)
 $script:launchAt=[DateTime]::UtcNow
}
function Test-AgentSapProfileReady {
 try {
  if(-not(Test-Path -LiteralPath $profile -PathType Leaf)){return $false}
  $p=[IO.File]::ReadAllText($profile)|ConvertFrom-Json -AsHashtable
  return (-not [string]::IsNullOrWhiteSpace($p.connection) -and $p.system -match '^[A-Za-z0-9]{3}$' -and
   $p.client -match '^[0-9]{3}$' -and -not [string]::IsNullOrWhiteSpace($p.sapUser))
 }catch{return $false}
}
$start.Add_Click({
 try{Start-Worker;$script:feedback='Agent dimulai.'}catch{$script:feedback='Agent gagal dimulai. Periksa token dan file instalasi.'}
 Refresh-Panel
})
$stop.Add_Click({
 try{[IO.File]::WriteAllText($stopFile,'stop');$script:feedback='Permintaan berhenti dikirim.'}catch{$script:feedback='Tidak bisa mengirim permintaan berhenti.'}
 Refresh-Panel
})
$web.Add_Click({Start-Process ($origin+'/hpp-cost-intelligence/sap-sync')})
$sap.Add_Click({
 $app=@([Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:ProgramFiles)|Where-Object {$_}|ForEach-Object {Join-Path $_ 'SAP\FrontEnd\SAPgui\saplogon.exe'}|Where-Object {Test-Path -LiteralPath $_}|Select-Object -First 1
 if($app){Start-Process -FilePath $app}else{$script:feedback='SAP Logon tidak ditemukan.';Refresh-Panel}
})
$inputBox.Add_TextChanged({$save.Enabled=$inputBox.Enabled -and $inputBox.Text.Trim().Length -gt 0})
$save.Add_Click({
 if(Worker-Active){return}
 $secret=$inputBox.Text.Trim()
 if($secret -cnotmatch '^[a-f0-9]{64}$'){$script:feedback='Format token salah. Salin ulang dari SAP Data Sync.';Refresh-Panel;return}
 $save.Enabled=$false
 $inputBox.Enabled=$false
 $msg.Text='Memeriksa token...'
 $form.Refresh()
 $target=$tokenFile+'.new'
 $firstPair=(-not(Test-Path -LiteralPath $tokenFile -PathType Leaf))
 try{
  $x=Invoke-RestMethod -Uri ($origin+'/api/desktop-agent') -Method Post -Headers (Get-AgentServerHeaders $secret) -ContentType 'application/json' -Body '{"protocol":1,"action":"heartbeat","state":"WAITING_LOGIN"}' -MaximumRedirection 0 -TimeoutSec 8
  if($x.ok -ne $true){throw 'Rejected'}
  $secure=ConvertTo-SecureString -String $secret -AsPlainText -Force
  [IO.File]::WriteAllText($target,(ConvertFrom-SecureString -SecureString $secure))
  [IO.File]::Move($target,$tokenFile,$true)
  $script:jobsGeneration++
  $script:lastJobsCheck=[DateTime]::MinValue
  $script:lastJobsSuccess=$null
  Render-JobRows @()
  $jobInfo.Text='Memuat job untuk pairing baru...'
  $inputBox.Clear()
  try{if([Windows.Forms.Clipboard]::GetText() -ceq $secret){[Windows.Forms.Clipboard]::Clear()}}catch{}
  $script:feedback='Perangkat berhasil dipasangkan.'
  if(($firstPair -or $otaPins) -and (Test-AgentSapProfileReady) -and -not(Test-Path -LiteralPath $stopFile)){
   try{
    Start-Worker
    $script:feedback='Perangkat terpasang dan agent dimulai.'
   }catch{$script:feedback='Perangkat terpasang. Agent belum bisa dimulai.'}
  }elseif($firstPair -and -not(Test-AgentSapProfileReady)){$script:feedback='Perangkat terpasang. Lengkapi profil SAP untuk memulai agent.'}
 }catch{$script:feedback='Token ditolak atau koneksi gagal. Token lama tidak diganti.'}
 finally{if(Test-Path -LiteralPath $target){Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue};$secret=$null;Refresh-Panel}
})
$tray=[Windows.Forms.NotifyIcon]::new()
$tray.Icon=[Drawing.SystemIcons]::Application
$tray.Text='SIG Activa Desktop Agent'
$menu=[Windows.Forms.ContextMenuStrip]::new()
$trayOpen=$menu.Items.Add('Buka status')
$trayPair=$menu.Items.Add('Pairing perangkat')
$trayStart=$menu.Items.Add('Mulai agent')
$trayStop=$menu.Items.Add('Berhenti aman')
$null=$menu.Items.Add([Windows.Forms.ToolStripSeparator]::new())
$trayExit=$menu.Items.Add('Matikan agent && tray')
$tray.ContextMenuStrip=$menu
$script:exitPanel=$false
$script:shutdownRequested=$false
function Show-Panel {
 $form.Show()
 $form.WindowState='Normal'
 $form.Activate()
 Refresh-Panel
}
$trayOpen.Add_Click({Show-Panel})
$trayPair.Add_Click({Show-Panel;if($inputBox.Enabled){$inputBox.Focus()|Out-Null}})
$trayStart.Add_Click({if($start.Enabled){$start.PerformClick()}})
$trayStop.Add_Click({if($stop.Enabled){$stop.PerformClick()}})
function Worker-Starting {
 return $null -ne $script:newWorker -and -not $script:newWorker.HasExited -and ([DateTime]::UtcNow-$script:launchAt).TotalSeconds -lt 20
}
function Finish-ShutdownIfIdle {
 if($script:shutdownRequested -and -not (Worker-Active) -and -not (Worker-Starting)){
  $script:exitPanel=$true
  $form.Close()
  return $true
 }
 return $false
}
function Request-Shutdown {
 if($script:shutdownRequested){return}
 try{
  [IO.File]::WriteAllText($stopFile,'stop')
  $script:shutdownRequested=$true
  $script:feedback='Menunggu job selesai sebelum menutup agent dan tray.'
  if(-not (Finish-ShutdownIfIdle)){Refresh-Panel}
 }catch{$script:feedback='Tidak bisa meminta agent berhenti.';Refresh-Panel}
}
$shutdown.Add_Click({Request-Shutdown})
$trayExit.Add_Click({Request-Shutdown})
$tray.Add_DoubleClick({Show-Panel})
$tray.Add_BalloonTipClicked({Show-Panel})
$form.Add_FormClosing({
 param($sender,$e)
 if(-not $script:exitPanel -and -not $SmokeTest -and $e.CloseReason -eq 'UserClosing'){
  $e.Cancel=$true
  $form.Hide()
 }
})
$form.Add_Resize({if($form.WindowState -eq 'Minimized'){$form.Hide()}})
$context=[Windows.Forms.ApplicationContext]::new()
$form.Add_FormClosed({$context.ExitThread()})
$script:smokeTicks=0
$timer=[Windows.Forms.Timer]::new()
$timer.Interval=1200
$timer.Add_Tick({
 if(Finish-ShutdownIfIdle){return}
 Update-JobList
 Refresh-Panel
 if(Test-Path -LiteralPath $signal){Remove-Item -LiteralPath $signal -ErrorAction SilentlyContinue;Show-Panel}
 if($SmokeTest){
  $script:smokeTicks++
  if($script:smokeTicks -eq 1){$form.Hide()}
  if($script:smokeTicks -eq 2){Show-Panel}
  if($script:smokeTicks -eq 3){$form.Close()}
 }
})
$form.Add_Shown({Refresh-Panel})
try{
 $tray.Visible=-not $SmokeTest
 Refresh-Panel
 $timer.Start()
 if($AutoStartAtLogon -and -not $SmokeTest -and (Test-Path -LiteralPath $tokenFile -PathType Leaf) -and
  -not(Test-Path -LiteralPath $stopFile) -and (Test-AgentSapProfileReady)){
  try{Start-Worker}catch{$script:feedback='Agent belum bisa dimulai otomatis. Buka panel untuk memeriksa.'}
 }
 if($SmokeTest){$form.Show()}
 [Windows.Forms.Application]::Run($context)
 if($SmokeTest){'TRAY_PANEL_SMOKE_OK'}
}finally{
 $jobsHttp.Dispose();if($script:jobsRequest){$script:jobsRequest.Dispose()};$tray.Visible=$false;$tray.Dispose();$menu.Dispose();$timer.Dispose();$context.Dispose();$form.Dispose();$once.ReleaseMutex();$once.Dispose()
}
