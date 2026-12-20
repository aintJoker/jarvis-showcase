# Prints one JSON line about every 2 s with the stats Node can't get cheaply: network, disk, GPU and
# the programs using the most CPU / memory.
# Started by system-stats.js while the dashboard's info rail is asking; exits when its input closes.
$ErrorActionPreference = 'SilentlyContinue'
$cores = [Environment]::ProcessorCount
$nvidia = (Get-Command nvidia-smi -ErrorAction SilentlyContinue).Source
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding $false))
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
$closed = $stdin.ReadLineAsync() # completes when the helper goes away
$num = { param($s) $v = 0.0; if ([double]::TryParse("$s".Trim(), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$v)) { $v } else { $null } }
$round = 0
$top = @{ cpu = @(); mem = @() }
# Bytes through the real network cards so far. Windows' own counters: about 10x cheaper than the CIM perf class, and
# just as independent of the PC's language.
$netTotals = {
  $totals = @{ rx = 0.0; tx = 0.0 }
  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($n.OperationalStatus -ne 'Up' -or $n.NetworkInterfaceType -in 'Loopback', 'Tunnel') { continue }
    $s = $n.GetIPStatistics(); $totals.rx += $s.BytesReceived; $totals.tx += $s.BytesSent
  }
  $totals
}
$lastNet = & $netTotals
$netClock = [Diagnostics.Stopwatch]::StartNew()

while (-not $closed.IsCompleted) {
  $t = [Diagnostics.Stopwatch]::StartNew()

  $net = & $netTotals
  $secs = [Math]::Max(0.001, $netClock.Elapsed.TotalSeconds)
  $netClock.Restart()
  # Max: a counter starts over when a network card reconnects
  $rx = [Math]::Max(0.0, ($net.rx - $lastNet.rx) / $secs); $tx = [Math]::Max(0.0, ($net.tx - $lastNet.tx) / $secs)
  $lastNet = $net

  # Every third round: disk and top programs. CIM perf classes are the slow part, and locale-independent (this PC is
  # Norwegian, so counter names differ). "chrome#3" etc. are grouped per program.
  if ($round++ % 3 -eq 0) {
    $io = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk | Where-Object Name -eq '_Total'
    $c = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
    $procs = @{}
    foreach ($p in Get-CimInstance Win32_PerfFormattedData_PerfProc_Process) {
      if ($p.Name -in '_Total', 'Idle') { continue }
      $name = $p.Name -replace '#\d+$', ''
      if (-not $procs[$name]) { $procs[$name] = @{ name = $name; cpu = 0.0; mem = 0.0 } }
      $procs[$name].cpu += [double]$p.PercentProcessorTime / $cores
      $procs[$name].mem += [double]$p.WorkingSetPrivate
    }
    $top.cpu = @($procs.Values | Sort-Object { $_.cpu } -Descending | Select-Object -First 3)
    $top.mem = @($procs.Values | Sort-Object { $_.mem } -Descending | Select-Object -First 3)
  }

  $gpu = $null
  if ($nvidia) {
    $line = & $nvidia --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total --format=csv,noheader,nounits | Select-Object -First 1
    if ($line) {
      $f = $line.Split(',')
      $gpu = @{ name = $f[0].Trim(); util = & $num $f[1]; temp = & $num $f[2]; memUsed = & $num $f[3]; memTotal = & $num $f[4] }
    }
  }

  $stdout.WriteLine((@{
    net = @{ rx = $rx; tx = $tx }
    disk = @{ busy = [double]$io.PercentDiskTime; size = [double]$c.Size; free = [double]$c.FreeSpace }
    topCpu = $top.cpu; topMem = $top.mem; gpu = $gpu
  } | ConvertTo-Json -Depth 4 -Compress))
  $stdout.Flush()

  $wait = 2000 - $t.ElapsedMilliseconds
  if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
}
