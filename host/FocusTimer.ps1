# Jarvis Dashboard window: a borderless WebView2 window locked to the left edge of the main screen.
# The shortcut runs it as:  powershell -WindowStyle Hidden -Command "$Root='<folder>'; iex ([IO.File]::ReadAllText('<folder>\host\FocusTimer.ps1'))"
# (passing the text in means PowerShell's script execution policy doesn't apply).
if (-not $Root) { $Root = Split-Path $PSScriptRoot }
$Url   = 'http://127.0.0.1:47321/'
$Width = 440

try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $lib = Join-Path $Root 'host\lib'
  Add-Type -Path (Join-Path $lib 'Microsoft.Web.WebView2.Core.dll')
  Add-Type -Path (Join-Path $lib 'Microsoft.Web.WebView2.WinForms.dll')
  [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::SetLoaderDllFolderPath($lib)

  # Only one window: a second launch just asks the first one to come to the front.
  $created = $false
  $showSignal = New-Object Threading.EventWaitHandle($false, 'AutoReset', 'FocusTimer.Show', [ref]$created)
  if (-not $created) { [void]$showSignal.Set(); return }

  # The window's key (window-key.js): proves to the helper that a request comes from this window, since any
  # program can fake the Origin header. New each time the window starts, kept only in memory, given only to the
  # helper this window starts and added only to this page's requests (WebResourceRequested below).
  $keyBytes = New-Object byte[] 32
  $keyRng = [Security.Cryptography.RandomNumberGenerator]::Create(); $keyRng.GetBytes($keyBytes); $keyRng.Dispose()
  $WindowKey = -join ($keyBytes | ForEach-Object { $_.ToString('x2') })
  $WindowKeyHeader = 'X-Jarvis-Window'

  # The local helper (server.js: serves the page + reads the calendar):
  # 'ours' (started by this window, knows its key), 'foreign' (up, but started by something else) or 'down'
  $helperState = {
    $res = $null
    try {
      $req = [Net.WebRequest]::Create("${Url}api/ping"); $req.Proxy = $null; $req.Timeout = 1000; $req.ReadWriteTimeout = 1000
      $req.Headers.Add($WindowKeyHeader, $WindowKey)
      $res = $req.GetResponse(); $body = (New-Object IO.StreamReader($res.GetResponseStream())).ReadToEnd()
      if ($body -match '"window":true') { 'ours' } elseif ($body -match 'focus-timer') { 'foreign' } else { 'down' }
    } catch { 'down' }
    finally { if ($res) { $res.Close() } } # always: .NET allows only 2 open connections per host, a leaked one stalls later pings
  }
  # A helper this window didn't start (by hand, or left from before an update) doesn't know the key and refuses
  # the page, so it's replaced. Only a node.exe running server.js on our port is stopped, nothing else.
  $stopForeignHelper = {
    foreach ($c in @(Get-NetTCPConnection -LocalPort ([Uri]$Url).Port -State Listen -ErrorAction SilentlyContinue)) {
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
      if ($p -and $p.Name -eq 'node.exe' -and $p.CommandLine -match 'server\.js') {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Wait-Process -Id $p.ProcessId -Timeout 3 -ErrorAction SilentlyContinue # the port must be free before ours starts
      }
    }
  }
  # $tries: how many times to check it came up. At launch it waits up to ~5 s; the watchdog only briefly,
  # since this runs on the window's thread and a stuck helper would freeze the window for the whole wait
  $startHelper = {
    param([int]$tries = 50)
    # Looked up here, not at launch: Node isn't needed when the helper is already running
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw "Node.js wasn't found. It's needed for the calendar helper (server.js)." }
    # The key goes into the helper's environment only: not on its command line (other programs can list those)
    # and not into this window's own environment. The helper deletes it from its own right away.
    $psi = New-Object Diagnostics.ProcessStartInfo $node
    $psi.Arguments = "`"$(Join-Path $Root 'server.js')`""
    $psi.WorkingDirectory = $Root
    $psi.UseShellExecute = $false # needed for EnvironmentVariables
    $psi.CreateNoWindow = $true
    $psi.EnvironmentVariables['FOCUS_TIMER_WINDOW_KEY'] = $WindowKey
    [Diagnostics.Process]::Start($psi).Dispose()
    for ($i = 0; $i -lt $tries -and (& $helperState) -ne 'ours'; $i++) { Start-Sleep -Milliseconds 100 }
  }
  $ensureHelper = {
    param([int]$tries = 50)
    $state = & $helperState
    if ($state -eq 'ours') { return }
    if ($state -eq 'foreign') { & $stopForeignHelper }
    & $startHelper $tries
  }
  & $ensureHelper

  $wvData = Join-Path $env:LOCALAPPDATA 'FocusTimer\webview2'

  # ---- window, locked to the left edge of the main screen (above the taskbar) ----
  # Worked out each time, not once: docking a monitor or moving the taskbar changes the working area
  $getBounds = {
    $area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    New-Object Drawing.Rectangle($area.Left, $area.Top, $Width, $area.Height)
  }
  $bounds = & $getBounds
  $form = New-Object Windows.Forms.Form
  $form.Text = 'Jarvis Dashboard'
  $form.FormBorderStyle = 'None'
  $form.StartPosition = 'Manual'
  $form.Bounds = $bounds
  $form.BackColor = [Drawing.Color]::FromArgb(20, 21, 24)
  try { $form.Icon = New-Object Drawing.Icon (Join-Path $Root 'build\icon.ico') } catch {}

  # Snap back if anything (Win+arrow, display changes) moves, resizes or maximizes it
  $lock = {
    if ($form.WindowState -eq 'Maximized') { $form.WindowState = 'Normal' }
    if ($form.WindowState -ne 'Normal') { return }
    $b = & $getBounds
    if ($form.Bounds -ne $b) { $form.Bounds = $b }
  }
  $form.add_LocationChanged($lock)
  $form.add_Resize($lock)

  # Pop to the front (also from minimized or hidden in the tray) without permanently staying on top
  $unpin = New-Object Windows.Forms.Timer
  $unpin.Interval = 8000
  $unpin.add_Tick({ $unpin.Stop(); $form.TopMost = $false })
  $showWindow = {
    if (-not $form.Visible) { $form.Show() }
    if ($form.WindowState -eq 'Minimized') { $form.WindowState = 'Normal' }
    $form.TopMost = $true
    $form.Activate()
    $unpin.Stop(); $unpin.Start()
  }
  $form.add_Activated({ if ($form.TopMost) { $unpin.Stop(); $form.TopMost = $false; $form.BringToFront() } })

  $poll = New-Object Windows.Forms.Timer
  $poll.Interval = 400
  $poll.add_Tick({ if ($showSignal.WaitOne(0)) { & $showWindow } })
  $poll.Start()

  # Keep the helper alive while the window is open: the ping counts as activity (so it never hits its
  # 30-minute idle exit, even when the page is paused while minimized), and if it has stopped anyway
  # (crash), start it again. The page's cards pick up on their next refresh.
  # If the page itself never loaded (the helper wasn't up for the first navigation), WebView2 sits on its
  # error page for good, so reload once the helper answers again. (A hashtable: event handlers can't
  # reassign outer variables.)
  $navState = @{ failed = $false }
  $watchdog = New-Object Windows.Forms.Timer
  $watchdog.Interval = 60 * 1000
  $watchdog.add_Tick({
    if ($trayState.quitting) { return } # Quit just stopped the helper on purpose
    try {
      & $ensureHelper 5
      if ($navState.failed -and $wv.CoreWebView2 -and (& $helperState) -eq 'ours') { $navState.failed = $false; $wv.CoreWebView2.Navigate($Url) }
    } catch { } # e.g. Node uninstalled: try again next minute rather than show an error box every minute
  })
  $watchdog.Start()

  # ---- web view ----
  $wv = New-Object Microsoft.Web.WebView2.WinForms.WebView2
  $wv.Dock = 'Fill'
  $props = New-Object Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties
  $props.UserDataFolder = $wvData
  # The morning brief may play by itself when you sit down (no click on the page first); the chime benefits too
  if ($props.PSObject.Properties['AdditionalBrowserArguments']) { $props.AdditionalBrowserArguments = '--autoplay-policy=no-user-gesture-required' }
  $wv.CreationProperties = $props
  $wv.DefaultBackgroundColor = $form.BackColor
  $form.Controls.Add($wv)

  $wv.add_CoreWebView2InitializationCompleted({
    param($s, $e)
    if (-not $e.IsSuccess) {
      [Windows.Forms.MessageBox]::Show("Jarvis Dashboard couldn't start WebView2:`n$($e.InitializationException.Message)", 'Jarvis Dashboard') | Out-Null
      $form.Close(); return
    }
    $core = $wv.CoreWebView2
    $core.Settings.IsStatusBarEnabled = $false
    $core.Settings.IsZoomControlEnabled = $false
    # Messages from the page: window buttons, "timer finished", and the timer state for the tray icon
    $core.add_WebMessageReceived({
      param($s, $e)
      $msg = $e.TryGetWebMessageAsString()
      switch ($msg) {
        'close'     { $form.Close() } # hides to the tray (tray.ps1)
        'minimize'  { $form.WindowState = 'Minimized' }
        'attention' { & $showWindow }
        'meeting:close' { & $onMeetingClose } # presence.ps1: the meeting heads-up is gone
        'say:close' { & $onSayClose } # presence.ps1: Jarvis's line is gone from Core
        default     {
          if ($msg -like 'timer:*') { & $onTimerState $msg.Substring(6) }
          elseif ($msg -like 'meeting|*') { & $onMeeting $msg.Substring(8) }
          elseif ($msg -like 'say|*') { & $onSay $msg.Substring(4) }
          elseif ($msg -like 'startup:*') { & $onStartupMessage $msg.Substring(8) }
        }
      }
    })
    # Remember a failed page load (helper down) so the watchdog can reload; a navigation cancelled by a
    # newer one isn't a failure (the newer one reports for itself)
    $core.add_NavigationCompleted({
      param($s, $e)
      $navState.failed = (-not $e.IsSuccess) -and ([string]$e.WebErrorStatus -ne 'OperationCanceled')
    })
    # The page's process crashed or hung (driver reset, after sleep): reload instead of a frozen white window
    $core.add_ProcessFailed({
      param($s, $e)
      if ([string]$e.ProcessFailedKind -in 'RenderProcessExited', 'RenderProcessUnresponsive') { try { $s.Reload() } catch { } }
    })
    # The window's key on every request this page makes to the helper's /api. Only while the app's own page is
    # showing: a website opened in this view would get the header too (the filter matches the request, not the page).
    # Its Origin still fails, but there's no reason to hand it the key.
    $core.AddWebResourceRequestedFilter("${Url}api/*", [Microsoft.Web.WebView2.Core.CoreWebView2WebResourceContext]::All)
    # And on /voice/*: only the window may make the helper download a voice file (voice-files.js)
    $core.AddWebResourceRequestedFilter("${Url}voice/*", [Microsoft.Web.WebView2.Core.CoreWebView2WebResourceContext]::All)
    $core.add_WebResourceRequested({
      param($s, $e)
      if ([string]$s.Source -like "$Url*") { $e.Request.Headers.SetHeader($WindowKeyHeader, $WindowKey) }
    })
    # The microphone, for this app's own page only and only because the page asks when you tap to talk. Anything else
    # keeps WebView2's normal answer.
    $core.add_PermissionRequested({
      param($s, $e)
      if ([string]$e.PermissionKind -eq 'Microphone' -and $e.Uri.StartsWith($Url)) { $e.State = 'Allow' }
    })
    # Links open in your normal browser: only web links. Start-Process would run a file:// program or any other scheme
    $core.add_NewWindowRequested({
      param($s, $e)
      $e.Handled = $true
      if ([string]$e.Uri -match '^https?://') { Start-Process ([string]$e.Uri) }
    })
  })
  $wv.Source = [Uri]$Url

  # Tray icon, global hotkeys, "Start with Windows" (read as text, like this script, so execution policy doesn't apply)
  iex ([IO.File]::ReadAllText((Join-Path $Root 'host\tray.ps1')))
  # Away = pause and the meeting toast
  iex ([IO.File]::ReadAllText((Join-Path $Root 'host\presence.ps1')))

  [Windows.Forms.Application]::Run($form)
}
catch {
  Add-Type -AssemblyName System.Windows.Forms
  [Windows.Forms.MessageBox]::Show("Jarvis Dashboard failed to start:`n$($_.Exception.Message)", 'Jarvis Dashboard') | Out-Null
}
