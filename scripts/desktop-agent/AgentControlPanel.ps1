param([switch]$SmokeTest)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$title='SIG Activa Desktop Agent'
$script:panelState='STOPPED'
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
. (Join-Path $d 'StayOnlinePreference.ps1')
$tokenFile=Join-Path $d 'device-token.dpapi'
$runner=Join-Path $d 'Run-DesktopAgent.ps1'
$catalog=Join-Path $d 'catalog.production.json'
$profile=Join-Path $d 'sap-profile.production.json'
$stopFile=Join-Path $d 'pause-agent.flag'
$stayOnlineFile=Join-Path $d 'stay-online.flag'
$statusFile=Join-Path (Split-Path -Parent $d) 'DesktopAgent\status.json'
$origin='https://sigactiva.vercel.app'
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
function Panel-ElapsedSeconds($stamp) {
 if($stamp -is [DateTime]){return [DateTime]::UtcNow.Subtract([DateTime]$stamp).TotalSeconds}
 return [double]::PositiveInfinity
}
function Utc-Time($val){
 if($val -is [DateTime]){return $val.ToUniversalTime()}
 if($val -is [DateTimeOffset]){return $val.UtcDateTime}
 return [DateTimeOffset]::Parse([string]$val).UtcDateTime
}
$form=[Windows.Forms.Form]::new()
$form.Text=$title
$form.StartPosition='CenterScreen'
$form.ClientSize=[Drawing.Size]::new(612,460)
$form.AutoScaleDimensions=[Drawing.SizeF]::new(96.0,96.0)
$form.AutoScaleMode=[Windows.Forms.AutoScaleMode]::Dpi
$form.FormBorderStyle='Sizable'
$form.MinimumSize=[Drawing.Size]::new(460,380)
$form.AutoScroll=$true
$form.MaximizeBox=$false
$form.ShowInTaskbar=$false
$form.BackColor=[Drawing.Color]::White
$form.Font=[Drawing.Font]::new('Segoe UI',10)
function Label($text){
 $v=[Windows.Forms.Label]::new()
 $v.Text=$text
 $v.AutoSize=$true
 $v.Margin=[Windows.Forms.Padding]::new(0,2,0,3)
 $v.Dock='Top'
 return $v
}
function Button($text){
 $v=[Windows.Forms.Button]::new()
 $v.Text=$text
 $v.AutoSize=$true
 $v.AutoSizeMode='GrowAndShrink'
 $v.MinimumSize=[Drawing.Size]::new(0,44)
 $v.Padding=[Windows.Forms.Padding]::new(12,0,12,0)
 $v.Margin=[Windows.Forms.Padding]::new(0,0,8,4)
 return $v
}
$header=Label 'SIG Activa'
$header.Font=[Drawing.Font]::new('Segoe UI',14,[Drawing.FontStyle]::Bold)
$script:jobsNeedRetry=$false
$script:canStart=$false
$script:canStop=$false
$header.ForeColor=[Drawing.Color]::DimGray
$head=Label ''
$head.Font=[Drawing.Font]::new('Segoe UI',13,[Drawing.FontStyle]::Bold)
$sapStatus=Label ''
$sapStatus.Font=$head.Font
$sub=Label ''
$last=Label ''
$workerAction=Button 'Mulai agent'
$sap=Button 'Login SAP'
$stayPanel=Button 'Stay Online: OFF'
$stayPanel.AccessibleDescription='Pengaturan Stay Online yang sama dengan menu tray.'
$sapPassword=Button 'Simpan Password SAP'
$sapPassword.AccessibleDescription='Menyimpan password ke Windows Credential Manager.'
$pairInfo=Label 'Pairing perangkat'
$pairInfo.Font=[Drawing.Font]::new('Segoe UI',10,[Drawing.FontStyle]::Bold)
$pairHint=Label 'Token ada di SAP Data Sync setelah admin mendaftarkan perangkat.'
$inputBox=[Windows.Forms.TextBox]::new()
$inputBox.AccessibleName='Token pairing perangkat'
$inputBox.UseSystemPasswordChar=$true
$inputBox.MaxLength=96
$inputBox.PlaceholderText='Token baru (bila perlu)'
$save=Button 'Simpan token'
$msg=Label ''
$msg.ForeColor=[Drawing.Color]::DimGray
$jobsHead=Label 'Antrean dan riwayat perangkat ini'
$jobsHead.Font=[Drawing.Font]::new('Segoe UI',10,[Drawing.FontStyle]::Bold)
$refreshJobs=Button 'Coba lagi'
$refreshJobs.AccessibleDescription='Muat ulang antrean dan riwayat setelah gagal dimuat.'
$refreshJobs.Visible=$false
$jobList=[Windows.Forms.ListView]::new()
$jobList.AccessibleName='Antrean dan riwayat perangkat ini'
$jobList.View='Details'
$jobList.FullRowSelect=$true
$jobList.GridLines=$true
$jobList.MultiSelect=$false
$jobList.HeaderStyle='Nonclickable'
$jobList.HideSelection=$false
foreach($c in @(@('Job',166),@('Periode',84),@('Status',156),@('Diminta (WIB)',180))){
 $null=$jobList.Columns.Add([string]$c[0],[int]$c[1])
}
$jobInfo=Label 'Daftar belum dimuat.'
$jobInfo.ForeColor=[Drawing.Color]::DimGray
$workerAction.TabIndex=1
$sap.TabIndex=2
$jobList.TabIndex=4
$refreshJobs.TabIndex=5
$inputBox.TabIndex=6
$save.TabIndex=7
$stayPanel.TabIndex=3
$sapPassword.TabIndex=8
# Give each section its own reflowing grid instead of positioning controls
# in independent pixel rectangles. Larger content scrolls instead of colliding.
function New-PanelGrid([string[]]$columns,[int]$rows){
 $grid=[Windows.Forms.TableLayoutPanel]::new()
 $grid.Dock='Fill'
 $grid.Margin=[Windows.Forms.Padding]::new(0)
 $grid.ColumnCount=$columns.Count
 $grid.RowCount=$rows
 $grid.GrowStyle='FixedSize'
 $grid.TabStop=$false
 foreach($column in $columns){
  if($column -eq 'AutoSize'){[void]$grid.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('AutoSize'))}
  else{[void]$grid.ColumnStyles.Add([Windows.Forms.ColumnStyle]::new('Percent',[single]$column))}
 }
 for($row=0;$row -lt $rows;$row++){
  [void]$grid.RowStyles.Add([Windows.Forms.RowStyle]::new('AutoSize'))
 }
 $grid.AutoSize=$true
 $grid.AutoSizeMode='GrowAndShrink'
 return $grid
}
function New-PanelFlow {
 $flow=[Windows.Forms.FlowLayoutPanel]::new()
 $flow.AutoSize=$true
 $flow.AutoSizeMode='GrowAndShrink'
 $flow.WrapContents=$true
 $flow.Dock='Fill'
 $flow.Margin=[Windows.Forms.Padding]::new(0)
 $flow.TabStop=$false
 return $flow
}

$panelLayout=New-PanelGrid @('100') 8
$panelLayout.Dock='Top'
$panelLayout.Padding=[Windows.Forms.Padding]::new(16,12,16,10)
$panelLayout.SuspendLayout()
$header.Margin=[Windows.Forms.Padding]::new(0,0,0,8)
$panelLayout.Controls.Add($header,0,0)

$statusGrid=New-PanelGrid @('50','50') 1
$statusGrid.Controls.Add($head,0,0)
$statusGrid.Controls.Add($sapStatus,1,0)
$panelLayout.Controls.Add($statusGrid,0,1)
$panelLayout.Controls.Add($sub,0,2)
$panelLayout.Controls.Add($last,0,3)

$actions=New-PanelFlow
$actions.TabIndex=1
$actions.Margin=[Windows.Forms.Padding]::new(0,4,0,8)
$actions.Controls.Add($workerAction)
$actions.Controls.Add($sap)
$actions.Controls.Add($stayPanel)
$panelLayout.Controls.Add($actions,0,4)

$jobView=New-PanelGrid @('100') 3
$jobView.TabIndex=2
$jobView.Controls.Add($jobsHead,0,0)
$jobList.Dock='Fill'
$jobList.Height=118
$jobList.Margin=[Windows.Forms.Padding]::new(0,2,0,4)
$jobView.Controls.Add($jobList,0,1)
$jobsFooter=New-PanelGrid @('100','AutoSize') 1
$jobsFooter.TabStop=$false
$jobInfo.Anchor='Left'
$jobsFooter.Controls.Add($jobInfo,0,0)
$refreshJobs.Margin=[Windows.Forms.Padding]::new(8,0,0,0)
$jobsFooter.Controls.Add($refreshJobs,1,0)
$jobView.Controls.Add($jobsFooter,0,2)

$panelLayout.Controls.Add($jobView,0,5)

$pairingSection=New-PanelGrid @('100') 3
$pairingSection.Margin=[Windows.Forms.Padding]::new(0,8,0,0)
$pairingSection.TabIndex=3
$pairingSection.Controls.Add($pairInfo,0,0)
$pairingSection.Controls.Add($pairHint,0,1)
$pairingGrid=New-PanelGrid @('100','AutoSize','AutoSize') 1
$inputBox.Anchor='Left,Right'
$inputBox.Margin=[Windows.Forms.Padding]::new(0,2,8,2)
$save.Margin=[Windows.Forms.Padding]::new(0,2,8,2)
$pairingGrid.Controls.Add($inputBox,0,0)
$pairingGrid.Controls.Add($save,1,0)
$pairingGrid.Controls.Add($sapPassword,2,0)
$pairingSection.Controls.Add($pairingGrid,0,2)
$panelLayout.Controls.Add($pairingSection,0,6)
$panelLayout.Controls.Add($msg,0,7)
$msg.Visible=$false
$msg.Add_TextChanged({$msg.Visible=-not [string]::IsNullOrWhiteSpace($msg.Text)})

function Limit-PanelTextWidth($control,[int]$width){
 $max=[Drawing.Size]::new([Math]::Max(1,$width - $control.Margin.Horizontal),0)
 if($control.MaximumSize -ne $max){$control.MaximumSize=$max}
}
function Update-PanelTextWidths {
 # Use measured client widths, including the layout's current DPI-scaled padding.
 $width=$panelLayout.ClientSize.Width-$panelLayout.Padding.Horizontal
 if($width -lt 64){return}
 foreach($control in @($sub,$last,$jobsHead,$pairInfo,$pairHint,$msg)){
  Limit-PanelTextWidth $control $width
 }
 foreach($control in @($head,$sapStatus)){
  Limit-PanelTextWidth $control ([int][Math]::Floor($width/2))
 }
 $retryWidth=if($refreshJobs.Visible){$refreshJobs.PreferredSize.Width+$refreshJobs.Margin.Horizontal}else{0}
 Limit-PanelTextWidth $jobInfo ($width-$retryWidth)
}
$panelLayout.Add_SizeChanged({Update-PanelTextWidths})
$refreshJobs.Add_VisibleChanged({Update-PanelTextWidths})
function Update-PanelJobColumns {
 if($jobList.ClientSize.Width -lt 150){return}
 $pad=[int][Math]::Ceiling(18*$jobList.DeviceDpi/96.0)
 $available=$jobList.ClientSize.Width-[Windows.Forms.SystemInformation]::VerticalScrollBarWidth-$pad
 $measure={param([string]$text) [Windows.Forms.TextRenderer]::MeasureText($text,$jobList.Font).Width+$pad}
 $periodWidth=[Math]::Max((& $measure 'Periode'),(& $measure '00/0000'))
 $statusWidth=[Math]::Max((& $measure 'Waktu job habis'),(& $measure 'Complete (Review)'))
 $dateWidth=[Math]::Max((& $measure 'Diminta (WIB)'),(& $measure '00/00 00:00:00'))
 $jobWidth=[Math]::Max((& $measure 'Settlement SAP'),($available-$periodWidth-$statusWidth-$dateWidth))
 $widths=@($jobWidth,$periodWidth,$statusWidth,$dateWidth)
 for($n=0;$n -lt $widths.Count;$n++){
  if($jobList.Columns[$n].Width -ne $widths[$n]){$jobList.Columns[$n].Width=$widths[$n]}
 }
}
$jobList.Add_SizeChanged({Update-PanelJobColumns})
$form.Controls.Add($panelLayout)
$panelLayout.ResumeLayout($true)
Update-PanelTextWidths
Update-PanelJobColumns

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
    $script:jobsNeedRetry=$false
    $jobInfo.Text='Akses daftar job ditolak. Periksa token di Pengaturan.'
    return
   }
   if(-not $res.IsSuccessStatusCode){throw 'Job list unavailable'}
   $data=$res.Content.ReadAsStringAsync().GetAwaiter().GetResult()|ConvertFrom-Json
   if($data.ok -ne $true -or $null -eq $data.items -or @($data.items).Count -gt 60){throw 'Unexpected job list'}
   $items=@($data.items)
   Render-JobRows $items
   $script:jobsNeedRetry=$false
   $script:lastJobsSuccess=[DateTime]::UtcNow
   if($items.Count){
    $jobInfo.Text='Diperbarui '+$script:lastJobsSuccess.AddHours(7).ToString('HH:mm:ss')+' WIB.'
    if(@($items | Where-Object { $_.status -eq 'REVIEW' }).Count){
     $jobInfo.Text+=' Job Complete (Review) belum dipublikasikan.'
    }
   }else{$jobInfo.Text='Belum ada job untuk perangkat ini.'}
  }catch{
   $script:jobsNeedRetry=$true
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
 if(-not $Now -and (Panel-ElapsedSeconds $script:lastJobsCheck) -lt 15){return}
 $script:lastJobsCheck=[DateTime]::UtcNow
 if(-not(Test-Path -LiteralPath $tokenFile -PathType Leaf)){
  Render-JobRows @();$script:jobsNeedRetry=$false;$jobInfo.Text='Simpan token pairing untuk melihat job.';return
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
  $script:jobsNeedRetry=$true
  $jobInfo.Text='Daftar job belum bisa dimuat. Periksa pairing dan koneksi.'
  $refreshJobs.Enabled=$true
 }finally{$deviceToken=$null}
}
$refreshJobs.Add_Click({Update-JobList -Now;Refresh-Panel})

function Get-PanelStatusLabels([string]$state,[bool]$paired){
 switch($state){
  'READY'         { return @('Online','Siap') }
  'RUNNING'       { return @('Sedang memproses','Sedang digunakan') }
  'WAITING_LOGIN' { return @('Online','Menunggu login') }
  'SAP_BLOCKED'   { return @('Online','Menunggu sesi') }
  'STARTING'      { return @('Menghubungkan','Belum terverifikasi') }
  'STOPPING'      { return @('Sedang berhenti','Belum terverifikasi') }
  'DISCONNECTED'  { return @('Koneksi terputus','Belum terverifikasi') }
  default         { if($paired){return @('Berhenti','Belum terverifikasi')}
                    return @('Belum dipasangkan','Belum terverifikasi') }
 }
}

function Refresh-Panel {
 $active=Worker-Active
 $starting=$null -ne $script:newWorker -and -not $script:newWorker.HasExited -and
  (Panel-ElapsedSeconds $script:launchAt) -lt 20
 $stopping=$active -and (Test-Path -LiteralPath $stopFile)
 $paired=Test-Path -LiteralPath $tokenFile -PathType Leaf
 $state='STOPPED'
 $r=$null
 $last.Text='Kontak terakhir: belum ada'
 if($active){
  try{
   $r=[IO.File]::ReadAllText($statusFile)|ConvertFrom-Json
   $age=([DateTime]::UtcNow-(Utc-Time $r.updatedUtc)).TotalSeconds
   if($age -ge 0 -and $age -lt 60){$state=$r.state}else{$state='DISCONNECTED'}
   if($r.lastContactUtc){$last.Text='Kontak terakhir: '+(Utc-Time $r.lastContactUtc).AddHours(7).ToString('dd MMM yyyy, HH:mm:ss')+' WIB'}
  }catch{$state='STARTING'}
 }elseif($starting){$state='STARTING'}
 if($stopping){$state='STOPPING'}
 $script:panelState=$state
 $entry=switch($state){
 'READY' { @('Online','Terhubung ke SIG Activa. Siap menerima antrean pekerjaan.','DarkGreen') }
 'RUNNING' { @('Sedang menarik','Agent sedang menjalankan job SIG Activa.','DarkGreen') }
 'WAITING_LOGIN' { @('Menunggu login SAP','SIG Activa terhubung. Masuk ke SAP dengan akun yang disetujui untuk melanjutkan.','DarkGoldenrod') }
 'SAP_BLOCKED' { @('Menunggu sesi SAP','Agent mencoba kembali saat sesi tersedia. Periksa login atau dialog jika status bertahan.','DarkGoldenrod') }
 'STARTING' { @('Menghubungkan','Agent sedang memulai koneksi.','DimGray') }
 'STOPPING' { @('Sedang berhenti','Agent menyelesaikan pekerjaan yang sedang berlangsung sebelum berhenti.','DimGray') }
 'DISCONNECTED' { @('Koneksi terputus','Periksa jaringan atau token pairing.','DarkRed') }
 default {
  if($paired){@('Berhenti','Klik Mulai agent. Menutup panel tidak menghentikan agent.','DimGray')}
  else{@('Belum dipasangkan','Daftarkan perangkat dari SIG Activa, lalu masukkan token pairing di bawah.','DimGray')}
 }
 }
 $labels=Get-PanelStatusLabels $state $paired
 $head.Text='Agent: '+$labels[0]
 $head.ForeColor=[Drawing.Color]::FromName($(if($state -in @('READY','RUNNING','WAITING_LOGIN','SAP_BLOCKED')){'DarkGreen'}else{$entry[2]}))
 $sapStatus.Text='SAP: '+$labels[1]
 $sapStatus.ForeColor=[Drawing.Color]::FromName($(if($state -in @('READY','RUNNING')){'DarkGreen'}elseif($state -in @('WAITING_LOGIN','SAP_BLOCKED')){'DarkGoldenrod'}else{'DimGray'}))
 $sub.Text=$entry[1]
 # Status values already describe these normal states; only exceptions need help.
 $sub.Visible=$state -notin @('READY','RUNNING')
 $script:canStart=$paired -and -not ($active -or $starting -or $script:shutdownRequested)
 $script:canStop=($active -or $starting) -and -not ($stopping -or $script:shutdownRequested)
 $workerAction.Text=if($stopping -or $script:shutdownRequested){'Sedang berhenti'}elseif($active -or $starting){'Berhenti aman'}else{'Mulai agent'}
 $workerAction.Enabled=$script:canStart -or $script:canStop
 $sap.Visible=$state -in @('WAITING_LOGIN','SAP_BLOCKED','STOPPED') -and $paired
 $sap.Enabled=-not ($script:shutdownRequested -or $script:sapCall -or $script:sapUntil -ne [DateTime]::MinValue -or $state -in @('RUNNING','READY','STOPPING'))
 $inputBox.Enabled=-not ($active -or $starting -or $script:shutdownRequested)
 $save.Enabled=$inputBox.Enabled -and $inputBox.Text.Trim().Length -gt 0
 $pairInfo.Text=if($paired -and -not $inputBox.Enabled){'Pairing tersimpan. Hentikan agent untuk mengganti token.'}
 elseif($paired){'Pairing perangkat: tersimpan di Windows'}else{'Pairing perangkat: belum ada token'}
 $pairHint.Text='Ambil token dari SAP Data Sync setelah admin mendaftarkan perangkat.'
 $pairHint.Visible=$inputBox.Enabled
 $sapPassword.Enabled=-not ($script:shutdownRequested -or $script:sapCall -or $state -eq 'RUNNING')
 if($state -eq 'READY' -and $script:feedback -in @(
  'Membuka koneksi SAP yang terdaftar...',
  'User terisi. Masukkan password langsung di SAP.',
  'Masuk langsung di jendela SAP.',
  'Menunggu SAP tidak sibuk; sesi baru digunakan bila tersedia.',
  'Login belum terkonfirmasi. Agent tidak mencoba ulang password.',
  'Sesi SAP belum siap. Selesaikan login atau klik Login SAP lagi.',
  'SAP siap. Status Online mengikuti koneksi SIG Activa.'
 )){$script:feedback=''}
 $msg.Text=$script:feedback
 $trayPair.Enabled=-not $script:shutdownRequested
 $refreshJobs.Visible=$script:jobsNeedRetry -and $paired
 $refreshJobs.Enabled=$null -eq $script:jobsTask -and -not $script:shutdownRequested
 if($null -ne $tray){
  $tray.Text='SIG Activa: '+$entry[0]
  $tray.Icon=Get-TrayStatusIcon $state
  $trayStart.Enabled=$script:canStart
  $traySap.Enabled=$sap.Enabled
  $trayStay.Checked=Test-StayOnlinePreference $d
  $trayStay.Enabled=-not $script:shutdownRequested
  $stayPanel.Text=if($trayStay.Checked){'Stay Online: ON'}else{'Stay Online: OFF'}
  if($trayStay.Checked){
   if($active -and $r -and $r.PSObject.Properties['stayOnlineState'] -and $r.stayOnlineState -eq 'ACTIVE' -and $r.stayOnlineLastSuccessUtc){
    $last.Text+=' | Stay: '+(Utc-Time $r.stayOnlineLastSuccessUtc).AddHours(7).ToString('HH:mm')
    $stayPanel.AccessibleDescription='Stay Online ON; pulsa SAP terakhir terverifikasi.'
   }else{
    $last.Text+=' | Stay: menunggu'
    $stayPanel.AccessibleDescription='Stay Online ON; menunggu sesi dan pulsa SAP terverifikasi.'
   }
  }else{$stayPanel.AccessibleDescription='Stay Online OFF.'}
  $stayPanel.Enabled=$trayStay.Enabled
  $trayStop.Enabled=$script:canStop
 }
}
function Start-Worker {
 if(Worker-Active){return}
 if(-not(Test-Path -LiteralPath $tokenFile -PathType Leaf)){throw 'Token belum tersimpan'}
 if(Test-Path -LiteralPath $stopFile){Remove-Item -LiteralPath $stopFile}
 $otaActivation=Join-Path $d 'ota-activation.json'
 if(Test-Path -LiteralPath $otaActivation){
  if(-not (Test-Path -LiteralPath $otaActivation -PathType Leaf)){throw 'OTA_PROFILE_POINTER'}
  . (Join-Path $d 'ota\Start-VerifiedDesktopAgentSlot.ps1')
  $started=Start-VerifiedDesktopAgentSlot -RuntimeRoot $d -ExpectedOrigin $origin
  if(-not $started.Process){throw 'OTA_START_UNCONFIRMED'}
  $script:newWorker=$started.Process
  $script:launchAt=[DateTime]::UtcNow
  return
 }
 $argsValue=@('-NoLogo','-NoProfile','-NonInteractive','-File',$runner,'-BaseUrl',$origin,'-CatalogPath',$catalog,'-TokenFile',$tokenFile,'-SapProfilePath',$profile)
 $psi=[Diagnostics.ProcessStartInfo]::new()
 $psi.FileName=$exe
 $psi.CreateNoWindow=$true
 $psi.UseShellExecute=$false
 foreach($a in $argsValue){$psi.ArgumentList.Add($a)}
 $script:newWorker=[Diagnostics.Process]::Start($psi)
 $script:launchAt=[DateTime]::UtcNow
}
function Request-WorkerStart {
 if(-not $script:canStart){return}
 try{Start-Worker;$script:feedback='Agent dimulai.'}catch{$script:feedback='Agent gagal dimulai. Periksa token dan file instalasi.'}
 Refresh-Panel
}
function Request-WorkerStop {
 if(-not $script:canStop){return}
 try{[IO.File]::WriteAllText($stopFile,'stop');$script:feedback='Permintaan berhenti dikirim.'}catch{$script:feedback='Tidak bisa mengirim permintaan berhenti.'}
 Refresh-Panel
}
$workerAction.Add_Click({
 if($script:canStop){Request-WorkerStop}
 elseif($script:canStart){Request-WorkerStart}
})
$script:sapCall=$null
$script:sapAsync=$null
$script:sapNext=[DateTime]::MinValue
$script:sapUntil=[DateTime]::MinValue
function Start-SapCheck([switch]$Open){
 $settings=Get-Content -LiteralPath $profile -Raw|ConvertFrom-Json
 $gate=Join-Path $d 'Ensure-SapSession.ps1'
 $ps=[PowerShell]::Create()
 try{
  $null=$ps.AddCommand($gate).AddParameter('Connection',[string]$settings.connection).AddParameter('System',[string]$settings.system).AddParameter('Client',[string]$settings.client).AddParameter('SapUser',[string]$settings.sapUser).AddParameter('TimeoutSeconds',$(if($Open){25}else{5}))
  if($Open){
    $ps.Dispose()
    $ps=[PowerShell]::Create()
    $helper=Join-Path $d 'Invoke-SapLoginLocal.ps1'
    $null=$ps.AddScript({
     param($exe,$helper,$profile)
     $psi=[Diagnostics.ProcessStartInfo]::new()
     $psi.FileName=$exe
     $psi.Arguments='-NoProfile -NonInteractive -STA -File "'+$helper+'" -SapProfilePath "'+$profile+'" -PreviewOrigin https://sigactiva.vercel.app/ -LocalProduction'
     $psi.UseShellExecute=$false;$psi.CreateNoWindow=$true
     $psi.RedirectStandardOutput=$true;$psi.RedirectStandardError=$true
     $p=[Diagnostics.Process]::Start($psi)
     try{
      $so=$p.StandardOutput.ReadToEndAsync();$se=$p.StandardError.ReadToEndAsync()
      if(-not $p.WaitForExit(48000)){$p.Kill();throw 'SAP_LOGIN_NOT_CONFIRMED'}
      $code=$so.GetAwaiter().GetResult().Trim()
      if($p.ExitCode -ne 0 -or $code -cnotmatch '^(SAP_READY|LOCAL_CREDENTIAL_MISSING|LOCAL_REARM_REQUIRED|SAP_LOGIN_NOT_CONFIRMED|SAP_UNAVAILABLE|SAP_BLOCKED)$'){throw 'SAP_BLOCKED'}
      $code
     }finally{$p.Dispose()}
    }).AddArgument($exe).AddArgument($helper).AddArgument($profile)
   }
  $script:sapAsync=$ps.BeginInvoke()
  $script:sapCall=$ps
 }catch{$ps.Dispose();throw}
}
function Update-SapLogin {
 if($script:sapCall){
  if(-not $script:sapAsync.IsCompleted){return}
  $code='SAP_GATE_ERROR'
  try{
   $lines=$script:sapCall.EndInvoke($script:sapAsync)
   foreach($known in 'SAP_READY','LOCAL_CREDENTIAL_MISSING','LOCAL_REARM_REQUIRED','SAP_LOGIN_NOT_CONFIRMED','SAP_UNAVAILABLE','SAP_BLOCKED'){
     if($known -cin $lines){$code=$known;break}
    }
  }catch{
   if($_.Exception.Message -match '\b(SAP_[A-Z_]+)\b'){$code=$Matches[1]}
  }finally{$script:sapCall.Dispose();$script:sapCall=$null;$script:sapAsync=$null}
  if($code -eq 'SAP_READY'){
   $script:sapUntil=[DateTime]::MinValue
   $script:feedback=if(Worker-Active){'SAP siap. Status Online mengikuti koneksi SIG Activa.'}else{'SAP siap. Klik Mulai agent untuk menerima antrean.'}
   return
  }
  if($code -in @('SAP_LOGIN_REQUIRED','SAP_LOGIN_USER_PREFILLED','SAP_NOT_IDLE','SAP_GATE_ALREADY_RUNNING','SAP_NO_SESSION','SAP_LOGON_UNAVAILABLE')){
   if($code -eq 'SAP_LOGIN_USER_PREFILLED'){$script:feedback='User terisi. Masukkan password langsung di SAP.'}
   elseif($code -eq 'SAP_LOGIN_REQUIRED' -and $script:feedback -notlike 'User terisi*'){$script:feedback='Masuk langsung di jendela SAP.'}
   elseif($code -eq 'SAP_NOT_IDLE'){$script:feedback='Menunggu SAP tidak sibuk; sesi baru digunakan bila tersedia.'}
   $script:sapNext=[DateTime]::UtcNow.AddSeconds(5)
  }else{
   $script:sapUntil=[DateTime]::MinValue
   $script:feedback=switch($code){
    'SAP_WRONG_TARGET' {'Sesi SAP terbuka bukan koneksi atau akun agent.'}
    'SAP_MULTIPLE_SESSIONS' {'Koneksi SAP belum dapat diidentifikasi secara aman.'}
    'SAP_SESSION_BLOCKED' {'Periksa dialog SAP. Agent tidak menekan tombol izin.'}
    'SAP_SCRIPTING_UNAVAILABLE' {'SAP GUI Scripting belum tersedia. Periksa konfigurasi dengan IT.'}
    'SAP_LOGON_NOT_FOUND' {'SAP Logon tidak ditemukan.'}
     'LOCAL_CREDENTIAL_MISSING' {'Simpan password dengan tombol Simpan Password SAP.'}
     'LOCAL_REARM_REQUIRED' {'Periksa SAP dan simpan ulang password sebelum mencoba lagi.'}
     'SAP_LOGIN_NOT_CONFIRMED' {'Login belum terkonfirmasi. Agent tidak mencoba ulang password.'}
     'SAP_UNAVAILABLE' {'SAP GUI tidak dapat dibuka dalam sesi Windows ini.'}
     'SAP_BLOCKED' {'Periksa layar atau sesi SAP. Agent tidak melanjutkan ke layar lain.'}
    default {'Tidak dapat membuka koneksi SAP. Periksa SAP Logon.'}
   }
   return
  }
 }
 if($script:sapUntil -eq [DateTime]::MinValue){return}
 if([DateTime]::UtcNow -ge $script:sapUntil){
  $script:sapUntil=[DateTime]::MinValue
  $script:feedback='Sesi SAP belum siap. Selesaikan login atau klik Login SAP lagi.'
 }elseif(-not $script:sapCall -and [DateTime]::UtcNow -ge $script:sapNext){
  try{Start-SapCheck}
  catch{$script:sapUntil=[DateTime]::MinValue;$script:feedback='Profil koneksi SAP belum siap.'}
 }
}
function Request-SapLogin {
 if($script:sapCall -or $script:sapUntil -ne [DateTime]::MinValue -or $script:shutdownRequested){return}
 if($script:panelState -in @('RUNNING','READY','STOPPING')){return}
 try{
  Start-SapCheck -Open
  $script:sapUntil=[DateTime]::UtcNow.AddSeconds(150)
  $script:feedback='Membuka koneksi SAP yang terdaftar...'
 }catch{$script:feedback='Profil SAP lokal belum tersedia atau tidak valid.'}
 Refresh-Panel
}
$sap.Add_Click({Request-SapLogin})
$sapPassword.Add_Click({
 if(-not $sapPassword.Enabled){return}
 try{
  $timer.Stop(); try { & (Join-Path $d 'Set-SapLoginCredential.ps1') -SapProfilePath $profile } finally { $timer.Start() }
  $script:feedback='Simpan password melalui prompt Windows. Password tidak dikirim ke SIG Activa.'
 }catch{$script:feedback='Pengaturan password belum dapat dibuka.'}
 Refresh-Panel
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
 try{
  $x=Invoke-RestMethod -Uri ($origin+'/api/desktop-agent') -Method Post -Headers @{Authorization=('Bearer '+$secret)} -ContentType 'application/json' -Body '{"protocol":1,"action":"heartbeat","state":"WAITING_LOGIN"}' -MaximumRedirection 0 -TimeoutSec 8
  if($x.ok -ne $true){throw 'Rejected'}
  $secure=ConvertTo-SecureString -String $secret -AsPlainText -Force
  [IO.File]::WriteAllText($target,(ConvertFrom-SecureString -SecureString $secure))
  [IO.File]::Move($target,$tokenFile,$true)
  $script:jobsGeneration++
  $script:lastJobsCheck=[DateTime]::MinValue
  $script:lastJobsSuccess=$null
  Render-JobRows @()
  $script:jobsNeedRetry=$false
  $jobInfo.Text='Memuat job untuk pairing baru...'
  $inputBox.Clear()
  try{if([Windows.Forms.Clipboard]::GetText() -ceq $secret){[Windows.Forms.Clipboard]::Clear()}}catch{}
  $script:feedback='Token valid dan tersimpan. Klik Mulai agent.'
 }catch{$script:feedback='Token ditolak atau koneksi gagal. Token lama tidak diganti.'}
 finally{if(Test-Path -LiteralPath $target){Remove-Item -LiteralPath $target -Force -ErrorAction SilentlyContinue};$secret=$null;Refresh-Panel}
})
$script:sigTrayIcon=$null
try{
 $sigTrayPath=Join-Path $PSScriptRoot 'SIG-Activa-Desktop.ico'
 if(Test-Path -LiteralPath $sigTrayPath -PathType Leaf){
  $script:sigTrayIcon=[Drawing.Icon]::new($sigTrayPath)
 }
}catch{}
function Get-TrayStatusIcon([string]$State){
 switch($State){
  { $_ -in @('READY','RUNNING') } {
   if($null -ne $script:sigTrayIcon){return $script:sigTrayIcon}
   return [Drawing.SystemIcons]::Information
  }
  'DISCONNECTED' {return [Drawing.SystemIcons]::Error}
  'STOPPED' {return [Drawing.SystemIcons]::Application}
  default {return [Drawing.SystemIcons]::Warning}
 }
}
$tray=[Windows.Forms.NotifyIcon]::new()
$tray.Icon=[Drawing.SystemIcons]::Application
$tray.Text='SIG Activa Desktop Agent'
$menu=[Windows.Forms.ContextMenuStrip]::new()
$trayOpen=$menu.Items.Add('Buka status')
$trayPair=$menu.Items.Add('Pairing perangkat')
$trayStart=$menu.Items.Add('Mulai agent')
$traySap=$menu.Items.Add('Login SAP')
$trayStay=$menu.Items.Add('Stay Online')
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
$trayStart.Add_Click({Request-WorkerStart})
$traySap.Add_Click({Show-Panel;Request-SapLogin})
$trayStay.Add_Click({
 try{
  if($trayStay.Enabled){
   $enable=-not (Test-StayOnlinePreference $d)
   Set-StayOnlinePreference $d $enable
   $script:feedback=if($enable){'Stay Online: ON. Pulsa dijalankan ketika antrean kosong dan sesi dapat direservasi.'}else{'Stay Online: nonaktif.'}
  }
 }catch{$script:feedback='Tidak bisa mengubah Stay Online.'}
 Refresh-Panel
})
$stayPanel.Add_Click({if($trayStay.Enabled){$trayStay.PerformClick()}})
$trayStop.Add_Click({Request-WorkerStop})
function Worker-Starting {
 return $null -ne $script:newWorker -and -not $script:newWorker.HasExited -and (Panel-ElapsedSeconds $script:launchAt) -lt 20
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
$trayExit.Add_Click({Request-Shutdown})
$tray.Add_DoubleClick({Show-Panel})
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
 Update-SapLogin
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
$form.Add_Shown({
 # Keep the resize handle and scroll viewport on the active monitor at high DPI.
 $work=[Windows.Forms.Screen]::FromControl($form).WorkingArea
 $size=[Drawing.Size]::new([Math]::Min($form.Width,$work.Width),[Math]::Min($form.Height,$work.Height))
 if($size -ne $form.Size){$form.Size=$size}
 $form.Left=[Math]::Max($work.Left,[Math]::Min($form.Left,$work.Right-$form.Width))
 $form.Top=[Math]::Max($work.Top,[Math]::Min($form.Top,$work.Bottom-$form.Height))
 Refresh-Panel
})
try{
 $tray.Visible=-not $SmokeTest
 Refresh-Panel
 $timer.Start()
 if($SmokeTest){$form.Show()}
 [Windows.Forms.Application]::Run($context)
 if($SmokeTest){'TRAY_PANEL_SMOKE_OK'}
}finally{
 if($script:sapCall){$script:sapCall.Dispose()}
 $jobsHttp.Dispose();if($script:jobsRequest){$script:jobsRequest.Dispose()};$tray.Visible=$false;$tray.Dispose();if($script:sigTrayIcon){$script:sigTrayIcon.Dispose()};$menu.Dispose();$timer.Dispose();$context.Dispose();$form.Dispose();$once.ReleaseMutex();$once.Dispose()
}
