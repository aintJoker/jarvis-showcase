# Tray icon (also used as the window's taskbar icon), global hotkeys and "Start with Windows" for the Jarvis Dashboard window.
# Loaded by FocusTimer.ps1 (same way it's loaded itself) after $form and $wv exist; uses $Root, $Url,
# $form, $wv and $showWindow from there.
#  - ✕ / Alt+F4 hide the window to the tray; "Quit Jarvis Dashboard" in the tray menu really quits.
#  - The tray icon is a tiny Jarvis Core: a timer session's progress if there is one, otherwise how far through the
#    waking day you are, in that day's colour. The page sends it all as "timer:{json}" messages; a session counts down
#    by itself in between. While you're at work or asleep ("quiet") health notices aren't shown.
#  - Ctrl+Alt+F shows/hides the dashboard. Ctrl+Alt+N opens the one box (core/capture.js): type a task, shopping, a note,
#    a command or a question; pressing it again while the box is open talks. (Ctrl+Alt+C and Ctrl+Alt+V were merged into it.)
#  - Copied text is passed to the page as "clip|<text>" for the task card's clipboard history
#    (skipping anything a password manager marks as secret).

# Small compiled helper: global hotkeys need a window that receives WM_HOTKEY, and tray icons drawn
# at runtime need DestroyIcon to free the old one; the clipboard history needs WM_CLIPBOARDUPDATE.
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Windows.Forms;
public class FocusTimerHotkeys : NativeWindow, IDisposable {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint vk);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
  public event Action<int> Pressed;
  int count;
  public FocusTimerHotkeys() { CreateHandle(new CreateParams()); }
  public bool Add(int id, uint mods, uint vk) { count = Math.Max(count, id); return RegisterHotKey(Handle, id, mods | 0x4000, vk); }
  protected override void WndProc(ref Message m) { if (m.Msg == 0x0312 && Pressed != null) Pressed(m.WParam.ToInt32()); base.WndProc(ref m); }
  public void Dispose() { for (int i = 1; i <= count; i++) UnregisterHotKey(Handle, i); DestroyHandle(); }
}
public class FocusTimerClipboard : NativeWindow, IDisposable {
  [DllImport("user32.dll")] static extern bool AddClipboardFormatListener(IntPtr h);
  [DllImport("user32.dll")] static extern bool RemoveClipboardFormatListener(IntPtr h);
  public event Action Changed;
  public FocusTimerClipboard() { CreateHandle(new CreateParams()); AddClipboardFormatListener(Handle); }
  protected override void WndProc(ref Message m) { if (m.Msg == 0x031D && Changed != null) Changed(); base.WndProc(ref m); }
  public void Dispose() { RemoveClipboardFormatListener(Handle); DestroyHandle(); }
}
"@

$MODE_COLORS = @{ focus = '#39f27a'; short = '#38b6ff'; long = '#ffb52e'; night = '#38b6ff'; first = '#ffb52e'; last = '#ffb52e'; off = '#39f27a' }
$MODE_NAMES  = @{ focus = 'Focus'; short = 'Short break'; long = 'Long break' }
$dataDir     = Join-Path $env:LOCALAPPDATA 'FocusTimer'
$hintFlag    = Join-Path $dataDir 'tray-hint-shown'   # the "still running in the tray" notice shows once
$startupLnk  = Join-Path ([Environment]::GetFolderPath('Startup')) 'Jarvis Dashboard.lnk'
# Mutable state shared by the event handlers below (they can read, but not reassign, outer variables)
$trayState = @{ mode = 'off'; running = $false; left = 1000; total = 1000; text = 'Starting'; quiet = $false; at = [DateTime]::Now; quitting = $false; drawn = ''; iconHandle = [IntPtr]::Zero }

# ---- the dial icon: shown in the tray and on the window's taskbar button ----
$drawTrayIcon = {
  param([double]$fraction, [string]$color, [bool]$running)
  $bmp = New-Object Drawing.Bitmap 64, 64 # drawn on a 32-unit grid at 2x, so it stays sharp on the bigger taskbar icon
  $g = [Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.ScaleTransform(2, 2)
  $c = [Drawing.ColorTranslator]::FromHtml($color)
  # Brushes and pens hold GDI handles; this runs ~50 times a session, so they're disposed rather than left to the GC
  $tools = New-Object Collections.ArrayList
  $mk = { param($o) [void]$tools.Add($o); $o }
  $g.FillEllipse((& $mk (New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(23, 24, 27)))), 2, 2, 28, 28)
  $g.DrawEllipse((& $mk (New-Object Drawing.Pen ([Drawing.Color]::FromArgb(58, 61, 68)), 3)), 4, 4, 24, 24)
  if ($fraction -gt 0) {
    $pen = & $mk (New-Object Drawing.Pen $c, 5)
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
    # 1.0, not 1: with an int first argument PowerShell picks Min(int, int) and rounds the fraction to 0 or 1
    $g.DrawArc($pen, 4, 4, 24, 24, -90, [float](360 * [Math]::Min(1.0, $fraction)))
  }
  $dot = if ($running) { $c } else { [Drawing.Color]::FromArgb(95, 99, 107) }
  $g.FillEllipse((& $mk (New-Object Drawing.SolidBrush $dot)), 12, 12, 8, 8)
  foreach ($t in $tools) { $t.Dispose() }
  $g.Dispose()
  $handle = $bmp.GetHicon()
  $bmp.Dispose()
  $old = $trayState.iconHandle
  $icon = [Drawing.Icon]::FromHandle($handle)
  $tray.Icon = $icon
  $form.Icon = $icon # the taskbar button (and Alt+Tab) shows the same live dial
  if ($old -ne [IntPtr]::Zero) { [void][FocusTimerHotkeys]::DestroyIcon($old) }
  $trayState.iconHandle = $handle
}

# Seconds left right now (the page reports now and then; count down in between)
$secondsLeft = {
  if (-not $trayState.running) { return [int]$trayState.left }
  [int][Math]::Max(0, $trayState.left - ([DateTime]::Now - $trayState.at).TotalSeconds)
}
$clockText = { $s = & $secondsLeft; '{0}{1:00}:{2:00}' -f $(if ($trayState.running) { '▶ ' } else { '⏸ ' }), [Math]::Floor($s / 60), ($s % 60) }

$refreshTray = {
  $left = & $secondsLeft
  $fraction = if ($trayState.total -gt 0) { 1 - $left / $trayState.total } else { 0 }
  # Redraw only when it would look different (every ~2% of the session, or a mode/pause change)
  $key = '{0}|{1}|{2}' -f $trayState.mode, $trayState.running, [Math]::Round($fraction * 50)
  if ($key -ne $trayState.drawn) {
    & $drawTrayIcon $fraction $MODE_COLORS[$trayState.mode] $trayState.running
    $trayState.drawn = $key
  }
  $tray.Text = if ($trayState.text) { "Jarvis · $($trayState.text)" } else { "Jarvis · $(& $clockText) · $($MODE_NAMES[$trayState.mode])" } # max 63 characters
}

# ---- tray icon and menu ----
$tray = New-Object Windows.Forms.NotifyIcon
$menu = New-Object Windows.Forms.ContextMenuStrip
$menu.BackColor = [Drawing.Color]::FromArgb(43, 45, 51)
$menu.ForeColor = [Drawing.Color]::FromArgb(230, 232, 236)
$menu.ShowImageMargin = $false
$addItem = {
  param($text, $keys, $onClick)
  $item = New-Object Windows.Forms.ToolStripMenuItem $text
  if ($keys) { $item.ShortcutKeyDisplayString = $keys }
  if ($onClick) { $item.add_Click($onClick) }
  [void]$menu.Items.Add($item)
  $item
}
$headerItem = & $addItem 'Jarvis Dashboard' $null $null
$headerItem.Enabled = $false
[void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
$showItem   = & $addItem 'Show dashboard' 'Ctrl+Alt+F' { & $showWindow }
$captureItem = & $addItem 'Type or talk to Jarvis…' 'Ctrl+Alt+N' { & $quickCapture }
[void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
# CoreWebView2 is null until WebView2 has finished starting, so every post checks it first
$toggleItem = & $addItem 'Start timer' $null { if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString('timer:toggle') } }
[void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
$startupItem = & $addItem 'Start with Windows' $null { & $setStartup (-not (Test-Path $startupLnk)) }
$restoreMenu = & $addItem 'Restore a backup' $null $null
[void]$menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator))
$restartItem = & $addItem 'Restart Jarvis Dashboard' $null { & $restartApp }
$quitItem = & $addItem 'Quit Jarvis Dashboard' $null { & $quitApp }
$menu.add_Opening({
  $headerItem.Text = if ($trayState.text) { "Jarvis Dashboard   $($trayState.text)" } else { "Jarvis Dashboard   $(& $clockText)" }
  $toggleItem.Text = if ($trayState.running) { 'Pause timer' } elseif ($trayState.text) { 'Start a 25-minute timer' } else { 'Resume timer' }
  $startupItem.Checked = Test-Path $startupLnk
  & $fillRestoreMenu
})

# ---- backups (written by the page via the helper, see backup.js): restore one from the tray ----
$backupDir = Join-Path $dataDir 'backups'
$fillRestoreMenu = {
  $restoreMenu.DropDownItems.Clear()
  $files = @(Get-ChildItem $backupDir -Filter '*.json' -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
  foreach ($f in $files) {
    $name = $f.BaseName
    $day = [DateTime]::MinValue
    $label = if ($name -like '*-before-restore') { "$($name -replace '-before-restore', '') (before the last restore)" }
      elseif ([DateTime]::TryParseExact($name, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture, 'None', [ref]$day)) { $day.ToString('ddd d MMM', [Globalization.CultureInfo]'en-GB') }
      else { $name }
    $item = New-Object Windows.Forms.ToolStripMenuItem ("{0}  ·  {1} KB  ·  saved {2:HH:mm}" -f $label, [Math]::Max(1, [Math]::Round($f.Length / 1KB)), $f.LastWriteTime)
    $item.Tag = $name
    $item.add_Click({ param($s) & $restoreBackup $s.Tag })
    [void]$restoreMenu.DropDownItems.Add($item)
  }
  if (-not $files) { $none = $restoreMenu.DropDownItems.Add('No backups yet'); $none.Enabled = $false }
  [void]$restoreMenu.DropDownItems.Add((New-Object Windows.Forms.ToolStripSeparator))
  [void]$restoreMenu.DropDownItems.Add('Open backups folder', $null, { New-Item -ItemType Directory -Force $backupDir | Out-Null; Start-Process explorer.exe $backupDir })
}
$restoreBackup = {
  param([string]$name)
  $answer = [Windows.Forms.MessageBox]::Show("Restore the backup from $($name -replace '-before-restore', '')?`n`nYour tasks, notes, links, Claude chat and settings are replaced. The current data is saved as a backup first, so you can undo this from the same menu.", 'Jarvis Dashboard', 'YesNo', 'Question')
  if ($answer -ne 'Yes') { return }
  & $showWindow
  if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString("backup:restore|$name") }
}
$tray.ContextMenuStrip = $menu
$tray.add_MouseClick({ param($s, $e) if ($e.Button -eq 'Left') { & $toggleWindow } })
& $refreshTray
$tray.Visible = $true

$trayTick = New-Object Windows.Forms.Timer
$trayTick.Interval = 1000
$trayTick.add_Tick({ & $refreshTray })
$trayTick.Start()

# The page reports: "timer:{mode, running, left, total, quiet, text}" (text only when it's showing the day, not a session)
$onTimerState = {
  param([string]$json)
  try {
    $t = $json | ConvertFrom-Json
    $trayState.mode = [string]$t.mode; $trayState.running = [bool]$t.running
    $trayState.left = [double]$t.left; $trayState.total = [double]$t.total; $trayState.at = [DateTime]::Now
    $trayState.quiet = [bool]$t.quiet; $trayState.text = [string]$t.text
    & $refreshTray
  } catch { }
}

# An HTTP error (e.g. 503) still carries an open response; close it, or failed polls use up the few
# connections .NET allows per host. PowerShell wraps the WebException, so look at the inner one too.
$closeErrorResponse = {
  param($err)
  $ex = $err.Exception
  while ($ex) { if ($ex -is [Net.WebException] -and $ex.Response) { $ex.Response.Close(); return }; $ex = $ex.InnerException }
}

# ---- health alerts (health-watch.js in the helper): shown as a Windows notice from the tray ----
$alertTick = New-Object Windows.Forms.Timer
$alertTick.Interval = 15 * 1000
$alertTick.add_Tick({
  $res = $null
  try {
    # ReadWriteTimeout too: Timeout alone doesn't cover reading the body, and a stalled helper would freeze the UI thread
    $req = [Net.WebRequest]::Create("${Url}api/alerts"); $req.Proxy = $null; $req.Timeout = 2000; $req.ReadWriteTimeout = 2000
    $req.Headers.Add($WindowKeyHeader, $WindowKey) # the page's routes need the window's key (FocusTimer.ps1)
    $res = $req.GetResponse(); $body = (New-Object IO.StreamReader($res.GetResponseStream())).ReadToEnd()
    # Windows PowerShell's ConvertFrom-Json returns a JSON array as ONE object (an empty "[]" too), so
    # @(...) around it gave a one-item list and an empty notice every 15 s. Enumerate it with foreach,
    # and only keep alerts that actually have a title.
    $alerts = @(foreach ($a in ($body | ConvertFrom-Json)) { if ($a -and $a.title) { $a } })
    if ($alerts.Count -eq 0) { return }
    $title = if ($alerts.Count -eq 1) { $alerts[0].title } else { ($alerts | ForEach-Object title) -join ' · ' }
    $text = ($alerts | ForEach-Object { $_.text } | Where-Object { $_ }) -join "`n"
    if (-not $trayState.quiet) { $tray.ShowBalloonTip(10000, $title, $(if ($text) { $text } else { ' ' }), 'Warning') } # read either way, so they don't pile up for later
  } catch { & $closeErrorResponse $_ } # helper restarting: the watchdog brings it back
  finally { if ($res) { $res.Close() } } # also when reading the body timed out: a leaked connection stalls the next polls
})
$alertTick.Start()
$tray.add_BalloonTipClicked({ & $showWindow }) # clicking a notice opens the dashboard (the rail shows the details)

# ---- showing, hiding, quitting ----
$isShown = { $form.Visible -and $form.WindowState -ne 'Minimized' }
$toggleWindow = { if ((& $isShown) -and $form.ContainsFocus) { $form.Hide() } else { & $showWindow } }
# The one box: "back" tells the page the window was hidden, so it hides again once the line is added. Pressed again
# while the box is open, the page starts talking instead (no message of its own needed).
$quickCapture = {
  $back = if (& $isShown) { '' } else { '|back' }
  & $showWindow
  if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString("capture:open$back") }
}


# ✕ in the page and Alt+F4 hide to the tray; only Quit really closes
$form.add_FormClosing({
  param($s, $e)
  if ($trayState.quitting -or $e.CloseReason -ne 'UserClosing') { return }
  $e.Cancel = $true
  $form.Hide()
  if (-not (Test-Path $hintFlag)) {
    New-Item -ItemType File -Force $hintFlag | Out-Null
    $tray.ShowBalloonTip(5000, 'Jarvis Dashboard is still running', 'It''s in the tray by the clock. Ctrl+Alt+F brings it back; Quit is in its right-click menu.', 'Info')
  }
})

$quitApp = {
  $trayState.quitting = $true
  # Every timer, first: a tick already queued could otherwise restart the helper (watchdog) or use the
  # disposed tray icon (alerts) after this
  foreach ($t in @($poll, $watchdog, $alertTick, $unpin, $trayTick)) { $t.Stop() }
  # Stop the helper too (it would otherwise quit by itself after 30 idle minutes)
  try {
    $req = [Net.WebRequest]::Create("${Url}api/quit"); $req.Method = 'POST'; $req.Proxy = $null; $req.Timeout = 1500; $req.ReadWriteTimeout = 2000
    $req.ContentType = 'application/json'; $req.Headers.Add('Origin', $Url.TrimEnd('/')); $req.Headers.Add($WindowKeyHeader, $WindowKey)
    $body = [Text.Encoding]::UTF8.GetBytes('{}'); $req.ContentLength = $body.Length
    $st = $req.GetRequestStream(); $st.Write($body, 0, $body.Length); $st.Close()
    $req.GetResponse().Close()
  } catch { & $closeErrorResponse $_ }
  $tray.Visible = $false
  $tray.Dispose()
  $hotkeys.Dispose()
  $clipWatch.Dispose()
  $idleTick.Stop(); $toastTick.Stop(); $toast.Dispose(); $sayTick.Stop(); $sayToast.Dispose() # presence.ps1
  $form.Close()
}

# How the shortcuts start the dashboard (also used by Restart)
$launchCommand = "`$Root='$Root'; iex ([IO.File]::ReadAllText(`$Root + '\host\FocusTimer.ps1'))"

# Restart (handy while changing the app): quit the window and the helper, and start a fresh copy that
# first waits for this process to exit; otherwise the single-instance check would just show this one again.
$restartApp = {
  # Relaunch through the Start-menu shortcut when it exists: started directly, Windows shows PowerShell's
  # taskbar icon instead of the dashboard's (the taskbar takes the icon from the shortcut it was opened by)
  $lnk = Join-Path ([Environment]::GetFolderPath('Programs')) 'Jarvis Dashboard.lnk'
  $start = if (Test-Path $lnk) { "Start-Process '$lnk'" } else { $launchCommand }
  $relaunch = "Wait-Process -Id $PID -Timeout 20 -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 800; $start"
  Start-Process (Join-Path $PSHOME 'powershell.exe') -ArgumentList "-NoProfile -STA -WindowStyle Hidden -Command `"$relaunch`"" -WorkingDirectory $Root -WindowStyle Hidden
  & $quitApp
}

# ---- Start with Windows: a copy of the Start-menu shortcut in the Startup folder ----
$setStartup = {
  param([bool]$on)
  if (-not $on) { Remove-Item $startupLnk -ErrorAction SilentlyContinue; return }
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($startupLnk)
  $lnk.TargetPath = Join-Path $PSHOME 'powershell.exe'
  $lnk.Arguments = "-NoProfile -STA -WindowStyle Hidden -Command `"$launchCommand`""
  $lnk.WorkingDirectory = $Root
  $lnk.IconLocation = (Join-Path $Root 'build\icon.ico') + ',0'
  $lnk.WindowStyle = 7 # minimized: no flash of a console window
  $lnk.Save()
}
# The settings panel: "startup:get", "startup:set|1" or "startup:set|0". It always answers with what's really there.
$onStartupMessage = {
  param([string]$request)
  try {
    if ($request -eq 'set|1') { & $setStartup $true }
    elseif ($request -eq 'set|0') { & $setStartup $false }
  } catch { }
  if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString("startup|$(if (Test-Path $startupLnk) { 1 } else { 0 })") }
}

# ---- global hotkeys ----
$hotkeys = New-Object FocusTimerHotkeys
# MOD_ALT = 1, MOD_CONTROL = 2; 'F' = 0x46, 'N' = 0x4E (C and V are free again: merged into the one box)
if (-not $hotkeys.Add(1, 3, 0x46)) { $showItem.ShortcutKeyDisplayString = '(Ctrl+Alt+F is taken)' }
if (-not $hotkeys.Add(3, 3, 0x4E)) { $captureItem.ShortcutKeyDisplayString = '(Ctrl+Alt+N is taken)' }
$hotkeys.add_Pressed({ param($id) if ($id -eq 1) { & $toggleWindow } elseif ($id -eq 3) { & $quickCapture } })

# ---- clipboard history ----
# Every text copy goes to the page (widgets/tasks-clipboard.js keeps the list). Password managers mark secrets with
# ExcludeClipboardContentFromMonitorProcessing / CanIncludeInClipboardHistory = 0; those are skipped.
$CLIP_MAX = 4000 # longer copies (whole files, logs) aren't worth keeping
$clipWatch = New-Object FocusTimerClipboard
$clipWatch.add_Changed({
  try {
    $data = [Windows.Forms.Clipboard]::GetDataObject()
    if (-not $data) { return }
    $formats = $data.GetFormats()
    if ($formats -contains 'ExcludeClipboardContentFromMonitorProcessing' -or $formats -contains 'Clipboard Viewer Ignore') { return }
    if ($formats -contains 'CanIncludeInClipboardHistory') {
      $flag = $data.GetData('CanIncludeInClipboardHistory')
      if ($flag -is [IO.Stream] -and $flag.ReadByte() -eq 0) { return }
    }
    if (-not $data.GetDataPresent([Windows.Forms.DataFormats]::UnicodeText)) { return }
    $text = [string]$data.GetData([Windows.Forms.DataFormats]::UnicodeText)
    if ($text.Trim().Length -eq 0 -or $text.Length -gt $CLIP_MAX) { return }
    if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString("clip|$text") }
  } catch { } # another program still holds the clipboard: this copy is skipped, the next one works
})
