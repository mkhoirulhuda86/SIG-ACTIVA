[CmdletBinding()]
param(
 [Parameter(Mandatory)][ValidateRange(1,12)][int]$Bulan,
 [Parameter(Mandatory)][ValidateRange(2000,2100)][int]$Tahun,
 [Parameter(Mandatory)][string]$JsonPath,
 [Parameter(Mandatory)][string]$PythonExe,
 [Parameter(Mandatory)][string]$SapProfilePath
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
if (-not [IO.Path]::IsPathFullyQualified($JsonPath) -or (Test-Path -LiteralPath $JsonPath)) {throw 'HPP_OUTPUT_SCOPE'}
if (-not [IO.Path]::IsPathFullyQualified($PythonExe) -or -not (Test-Path -LiteralPath $PythonExe -PathType Leaf)) {throw 'HPP_PYTHON_UNAVAILABLE'}
if($env:SIG_ACTIVA_SAP_SESSION_ID -cnotmatch '^/app/con\[[0-9]+\]/ses\[[0-9]+\]$'){throw 'HPP_RESERVED_SESSION_REQUIRED'}
$StatusOrder='Semua'
$priceCategory='Ending Inventory'
$run=New-Item -ItemType Directory -Path (Join-Path (Split-Path -Parent $JsonPath) ('hpp-'+[guid]::NewGuid().ToString('N')))
function Convert-SapNumber([string]$Value) {
    $Value = $Value.Trim()
    if ($Value -notmatch '^-?(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)(?:,[0-9]+)?-?$' -or $Value -match '^-.*-$') {
        throw "Format angka SAP tidak dikenali: '$Value'. Gunakan format seperti 52.846,770."
    }
    if ($Value.EndsWith('-')) { $Value = '-' + $Value.TrimEnd('-') }
    return [decimal]::Parse($Value.Replace('.','').Replace(',','.'), [Globalization.CultureInfo]::InvariantCulture)
}

function Get-CogmPriceDivisor([decimal]$Price, [string]$Material) {
    if ($Material -in @('101-200-0030','1012000030','101-100-0030','1011000030')) {
        return 1000
    }
    if ([Math]::Abs($Price) -ge [decimal]10000000) { return 1000 }
    return 1
}

function Invoke-SapCapture([string]$Script, [string[]]$Arguments) {
    & (Join-Path $env:SystemRoot 'System32\cscript.exe') //nologo (Join-Path $PSScriptRoot $Script) @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Penarikan SAP gagal di $Script. Lihat pesan dan file log." }
}

$xmlPath = Join-Path $run.FullName 'COOIS.xml'
Write-Host "Plant COOIS 7* | $Bulan/$Tahun | Basic finish date | Status: $StatusOrder"
Write-Host "Log: $($run.FullName)"
Invoke-SapCapture 'CKM3N_Worker.vbs' @('--check')
Invoke-SapCapture 'COOIS_COGM.vbs' @($xmlPath,$Bulan,$Tahun)
[xml]$doc = Get-Content -LiteralPath $xmlPath -Raw -Encoding UTF8
$ns = New-Object System.Xml.XmlNamespaceManager($doc.NameTable)
$ns.AddNamespace('s','urn:schemas-microsoft-com:office:spreadsheet')
$orders = @{}
$report = @{}
$expectedPeriod = '{0:D4}-{1:D2}-' -f $Tahun,$Bulan
foreach ($row in ($doc.SelectNodes('//s:Row',$ns) | Select-Object -Skip 1)) {
    $cells = @($row.SelectNodes('s:Cell/s:Data',$ns) | ForEach-Object { $_.InnerText.Trim() })
    if ($cells.Count -ne 8 -or !$cells[0] -or !$cells[2] -or !($cells[1] -match '^7[0-9]{3}$') -or !$cells[4].StartsWith($expectedPeriod)) {
        throw 'Ada baris COOIS dengan order, material, plant, atau tanggal di luar filter.'
    }
    if ($StatusOrder -eq 'TECO_DLV' -and (($cells[5] -split '\s+') -notcontains 'TECO' -or ($cells[5] -split '\s+') -notcontains 'DLV')) { continue }
    $signature = $cells -join '|'
    if ($orders.ContainsKey($cells[0])) {
        if ($orders[$cells[0]] -ne $signature) { throw "Data order $($cells[0]) berulang dengan isi berbeda." }
        continue
    }
    $orders[$cells[0]] = $signature
    $qty = Convert-SapNumber $cells[6]
    if (!$cells[7]) { throw "Unit kosong pada order $($cells[0])." }
    $material = $cells[2]
    $plant = $cells[1]
    $key = "$material|$plant"
    if (!$report.ContainsKey($key)) {
        $report[$key] = [pscustomobject]@{Material=$material; Description=$cells[3]; Plant=$plant; Unit=$cells[7]; DeliveredQty=[decimal]0; Orders=0; Price=$null; Currency=$null; PriceDivisor=$null; COGMPerUnit=$null; Category=$null; Error=$null}
    }
    $item = $report[$key]
    if ($item.Unit -ne $cells[7]) { throw "Unit COOIS berbeda untuk material $material." }
    if (!$item.Description -and $cells[3]) { $item.Description = $cells[3] }
    $item.DeliveredQty += $qty
    $item.Orders++
}
if (!$report.Count) { throw 'Tidak ada order sesuai filter.' }

$items = @($report.Values | Sort-Object Plant,Material)
$targets = @{}
$batchFile = Join-Path $run.FullName 'CKM3N_LIST.tsv'
$batchRows = foreach ($item in $items) {
    if ($item.Material -notmatch '^[A-Za-z0-9_-]+$') { throw "Kode material tidak dikenali: $($item.Material)" }
    $target = Join-Path $run.FullName ("CKM3N_" + $item.Plant + "_" + $item.Material + '.tsv')
    $targets["$($item.Material)|$($item.Plant)"] = $target
    "$($item.Material)`t$($item.Plant)`t$target"
}
Set-Content -LiteralPath $batchFile -Value $batchRows -Encoding Unicode

& $PythonExe -B (Join-Path $PSScriptRoot 'ckm3n_parallel.py') $batchFile $Bulan $Tahun $SapProfilePath
if($LASTEXITCODE -ne 0){throw 'HPP_CKM3N_PARALLEL_FAILED'}
foreach ($item in $items) {
    $target = $targets["$($item.Material)|$($item.Plant)"]
    $selected = @(Import-Csv -LiteralPath $target -Delimiter ([char]9) -Encoding Unicode | Where-Object Category -eq $priceCategory)
    if ($selected.Count -ne 1 -or $selected[0].Currency -cne 'IDR') {throw 'HPP_CKM3N_RESULT_INVALID'}
    $item.Price = Convert-SapNumber $selected[0].Price
    $item.Currency = $selected[0].Currency
    $item.PriceDivisor = Get-CogmPriceDivisor $item.Price $item.Material
    $item.COGMPerUnit = $item.Price / $item.PriceDivisor
    $item.Category = $priceCategory
}
    $invariant = [Globalization.CultureInfo]::InvariantCulture
    $rows = @($items | ForEach-Object {
        [ordered]@{
            code = [string]$_.Material; name = [string]$_.Description; plant = [string]$_.Plant
            deliveryQty = ([decimal]$_.DeliveredQty).ToString($invariant)
            cogm = if ($null -eq $_.COGMPerUnit) { $null } else { ([decimal]$_.COGMPerUnit).ToString($invariant) }
            unit = [string]$_.Unit; orderCount = [int]$_.Orders
            price = if ($null -eq $_.Price) { $null } else { ([decimal]$_.Price).ToString($invariant) }
            currency = [string]$_.Currency; priceDivisor = [int]$_.PriceDivisor; category = [string]$_.Category
        }
    })
    $payload = [ordered]@{ year=$Tahun; period=$Bulan; scope='7STAR'; statusOrder=$StatusOrder; priceCategory=$priceCategory; rows=$rows }
    $tmp = $JsonPath + '.tmp'
    try {
        [IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $payload -Depth 8), (New-Object System.Text.UTF8Encoding($false)))
        [IO.File]::Move($tmp,$JsonPath)
    } finally { if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force } }
    Write-Host "JSON output: $JsonPath"
