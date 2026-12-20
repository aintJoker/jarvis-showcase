# Away detection, the meeting toast and Jarvis's line for the Jarvis Dashboard window. Loaded by FocusTimer.ps1 after tray.ps1
# (same way, read as text); uses $form, $wv, $showWindow from there.
#  - Away = pause: after 5 minutes without mouse or keyboard the page gets "away|<ms you left>", and on the next
#    input "back|<ms you came back>" (timer-away.js decides what to do with a running session).
#  - Games: on the same tick, Steam's running game (RunningAppID in the registry, read only; 0 = none) or a program
#    in $GAME_EXES (World of Warcraft, any version). When one starts the page gets "game|{name}", when it ends
#    "game:end" (core/game-deal.js offers the Deal).
#  - Meeting heads-up: the page sends "meeting|{json}" 2 minutes before a meeting (and again when it starts) and
#    "meeting:close" when the heads-up is gone. If you can't see the dashboard (hidden in the tray, minimized,
#    or covered by other windows on whichever monitor it's on), a small toast slides in above the taskbar of the
#    screen your mouse is on. Its buttons answer as "meeting:join|<id>", "meeting:snooze|<id>",
#    "meeting:dismiss|<id>". It goes away by itself once the dashboard can be seen, or 5 minutes after the start.

Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Windows.Forms;
public static class FocusTimerPresence {
  [StructLayout(LayoutKind.Sequential)] struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUTINFO info);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int attr, ref int value, int size);
  const int GRID = 5; // points sampled across the window, per side

  // Milliseconds since the last mouse or keyboard input anywhere in this session
  public static uint IdleMs() {
    var info = new LASTINPUTINFO(); info.cbSize = (uint)Marshal.SizeOf(info);
    return GetLastInputInfo(ref info) ? unchecked((uint)Environment.TickCount - info.dwTime) : 0;
  }

  // Can any part of the window be seen? It's visible, not minimized, not on another virtual desktop (cloaked),
  // and at least one of a grid of points across it isn't covered by another window. Works the same on any
  // monitor, and doesn't care which window has the focus.
  public static bool IsSeen(IntPtr h) {
    if (!IsWindowVisible(h) || IsIconic(h)) return false;
    int cloaked;
    if (DwmGetWindowAttribute(h, 14 /* DWMWA_CLOAKED */, out cloaked, 4) == 0 && cloaked != 0) return false;
    RECT r;
    if (!GetWindowRect(h, out r)) return false;
    for (int i = 0; i < GRID; i++) for (int j = 0; j < GRID; j++) {
      POINT p; p.X = r.L + (r.R - r.L) * (2 * i + 1) / (2 * GRID); p.Y = r.T + (r.B - r.T) * (2 * j + 1) / (2 * GRID);
      IntPtr w = WindowFromPoint(p);
      if (w != IntPtr.Zero && GetAncestor(w, 2 /* GA_ROOT */) == h) return true;
    }
    return false;
  }

  // Windows 11 rounded corners for a borderless window (ignored on Windows 10)
  public static void RoundCorners(IntPtr h) { int round = 2; DwmSetWindowAttribute(h, 33, ref round, 4); }
}
// A borderless always-on-top window that never takes the focus from what you're typing in
public class FocusTimerToast : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { var cp = base.CreateParams; cp.ExStyle |= 0x08000008 | 0x80; return cp; } // NOACTIVATE | TOPMOST | TOOLWINDOW (no taskbar button)
  }
}
"@

$post = { param([string]$m) if ($wv.CoreWebView2) { $wv.CoreWebView2.PostWebMessageAsString($m) } }
$nowMs = { [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

# ---- away = pause ----
$AWAY_AFTER_MS = 5 * 60 * 1000
$presence = @{ away = $false; meeting = $null; game = ''; sayUntil = 0 } # mutable state for the handlers
$STEAM_KEY = 'HKCU:\Software\Valve\Steam'
# Games outside Steam, by program name (without .exe). World of Warcraft keeps one Wow.exe per version folder, so the
# folder says which one it is.
$GAME_EXES = @('Wow', 'WowClassic')
$wowName = {
  param($path)
  switch -regex ([string]$path) {
    '\\_forever_\\' { 'World of Warcraft - Forever' }
    '\\_classic_era_\\' { 'World of Warcraft Classic Era' }
    '\\_classic_\\' { 'World of Warcraft Classic' }
    default { 'World of Warcraft' }
  }
}
$checkGame = {
  $key = ''; $name = ''
  $id = 0
  try { $id = [int](Get-ItemProperty $STEAM_KEY -Name RunningAppID -ErrorAction Stop).RunningAppID } catch { } # no Steam
  if ($id) {
    $key = "steam:$id"
    $name = try { [string](Get-ItemProperty "$STEAM_KEY\Apps\$id" -Name Name -ErrorAction Stop).Name } catch { '' }
  } else {
    $p = Get-Process -Name $GAME_EXES -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($p) { $key = "exe:$($p.Id)"; $name = & $wowName $p.Path }
  }
  if ($key -eq $presence.game) { return }
  $presence.game = $key
  if (-not $key) { & $post 'game:end'; return }
  & $post ('game|' + (@{ name = $name } | ConvertTo-Json -Compress))
}
$idleTick = New-Object Windows.Forms.Timer
$idleTick.Interval = 5000
$idleTick.add_Tick({
  $idle = [FocusTimerPresence]::IdleMs()
  if (-not $presence.away -and $idle -ge $AWAY_AFTER_MS) { $presence.away = $true; & $post "away|$((& $nowMs) - $idle)" }
  elseif ($presence.away -and $idle -lt $AWAY_AFTER_MS) { $presence.away = $false; & $post "back|$((& $nowMs) - $idle)" }
  & $checkGame
})
$idleTick.Start()

# ---- meeting toast ----
$TOAST_W = 300; $TOAST_H = 122; $TOAST_GAP = 12
$STAY_MS = 5 * 60 * 1000
$ink = [Drawing.Color]::FromArgb(217, 219, 224); $faint = [Drawing.Color]::FromArgb(125, 129, 137); $blue = [Drawing.Color]::FromArgb(111, 176, 255)
$toast = New-Object FocusTimerToast
$toast.FormBorderStyle = 'None'
$toast.StartPosition = 'Manual'
$toast.ShowInTaskbar = $false
$toast.TopMost = $true
$toast.Size = New-Object Drawing.Size($TOAST_W, $TOAST_H)
$toast.BackColor = [Drawing.Color]::FromArgb(35, 37, 42)
$toastRim = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(58, 61, 68)) # one pen: the toast repaints every second
$toast.add_Paint({ param($s, $e) $e.Graphics.DrawRectangle($toastRim, 0, 0, $TOAST_W - 1, $TOAST_H - 1) })
$toast.add_HandleCreated({ [FocusTimerPresence]::RoundCorners($toast.Handle) })

$newLabel = {
  param($x, $y, $w, $h, $font, $color, $align)
  $l = New-Object Windows.Forms.Label
  $l.SetBounds($x, $y, $w, $h); $l.Font = $font; $l.ForeColor = $color; $l.BackColor = [Drawing.Color]::Transparent
  $l.AutoEllipsis = $true; $l.UseMnemonic = $false; $l.TextAlign = $align
  $toast.Controls.Add($l); $l
}
$mono = New-Object Drawing.Font('Consolas', 7.5, [Drawing.FontStyle]::Bold)
$tHead  = & $newLabel 12 10 170 16 $mono $blue 'MiddleLeft'
$tHead.Text = 'JARVIS · MEETING'
$tWhen  = & $newLabel 170 10 118 16 $mono $faint 'MiddleRight'
$tTitle = & $newLabel 12 28 276 22 (New-Object Drawing.Font('Segoe UI', 10.5, [Drawing.FontStyle]::Bold)) $ink 'MiddleLeft'
$tMeta  = & $newLabel 12 50 276 18 (New-Object Drawing.Font('Segoe UI', 8.75)) $faint 'MiddleLeft'

$newButton = {
  param($text, $back, $fore, $onClick)
  $b = New-Object Windows.Forms.Button
  $b.Text = $text; $b.FlatStyle = 'Flat'; $b.FlatAppearance.BorderSize = 0
  $b.BackColor = $back; $b.ForeColor = $fore; $b.Font = New-Object Drawing.Font('Segoe UI', 8.5, [Drawing.FontStyle]::Bold)
  $b.Cursor = [Windows.Forms.Cursors]::Hand; $b.TabStop = $false
  $b.add_Click($onClick)
  $toast.Controls.Add($b); $b
}
$grey = [Drawing.Color]::FromArgb(62, 65, 72)
$bJoin = & $newButton 'JOIN' ([Drawing.Color]::FromArgb(61, 134, 234)) ([Drawing.Color]::White) {
  $m = $presence.meeting
  if ($m -and $m.join -match '^https://\S+$') { Start-Process $m.join } # opens in your normal browser
  if ($m) { & $post "meeting:join|$($m.id)" }
  $toast.Hide()
}
$bSnooze  = & $newButton 'SNOOZE'  $grey $ink { if ($presence.meeting) { & $post "meeting:snooze|$($presence.meeting.id)" }; $toast.Hide() }
$bDismiss = & $newButton 'DISMISS' $grey $ink { if ($presence.meeting) { & $post "meeting:dismiss|$($presence.meeting.id)" }; $toast.Hide() }
# Clicking the text opens the dashboard, where the same heads-up is waiting
foreach ($c in @($toast, $tHead, $tWhen, $tTitle, $tMeta)) { $c.Cursor = [Windows.Forms.Cursors]::Hand; $c.add_Click({ $toast.Hide(); & $showWindow }) }

# Takes the list of buttons to show: a hidden window's buttons always report Visible = false
$layoutButtons = {
  param($shown)
  foreach ($b in @($bJoin, $bSnooze, $bDismiss)) { $b.Visible = $shown -contains $b }
  $gap = 6; $w = [int](($TOAST_W - 24 - $gap * ($shown.Count - 1)) / $shown.Count)
  for ($i = 0; $i -lt $shown.Count; $i++) { $shown[$i].SetBounds(12 + $i * ($w + $gap), 80, $w, 28) }
}
$localTime = { param($ms) [DateTimeOffset]::FromUnixTimeMilliseconds([long]$ms).LocalDateTime.ToString('HH:mm') }
$refreshToast = {
  $m = $presence.meeting
  if (-not $m) { return }
  $left = [double]$m.start - (& $nowMs)
  $tWhen.Text = if ($left -le 0) { 'NOW' } elseif ($left -gt 60000) { "IN $([Math]::Ceiling($left / 60000)) MIN" } else { "IN $([Math]::Ceiling($left / 1000)) S" }
}
$toastTick = New-Object Windows.Forms.Timer
$toastTick.Interval = 1000
$toastTick.add_Tick({
  $m = $presence.meeting
  # Gone once it's over, or once the dashboard (with its own banner) can be seen
  if (-not $m -or (& $nowMs) -gt [double]$m.start + $STAY_MS -or [FocusTimerPresence]::IsSeen($form.Handle)) { $toast.Hide(); $toastTick.Stop(); return }
  & $refreshToast
})

$onMeeting = {
  param([string]$json)
  try { $m = $json | ConvertFrom-Json } catch { return }
  if (-not $m.id -or -not $m.title) { return }
  $presence.meeting = $m
  if ([FocusTimerPresence]::IsSeen($form.Handle)) { $toast.Hide(); return } # the banner in the dashboard is enough
  $tTitle.Text = [string]$m.title
  $tMeta.Text = "$(& $localTime $m.start)–$(& $localTime $m.end)" + $(if ($m.where) { " · $($m.where)" } else { '' })
  $shown = New-Object Collections.ArrayList
  if ($m.join -match '^https://\S+$') { [void]$shown.Add($bJoin) }
  if ($m.phase -eq 'soon') { [void]$shown.Add($bSnooze) }
  [void]$shown.Add($bDismiss)
  & $layoutButtons $shown
  & $refreshToast
  $area = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position).WorkingArea
  $toast.Location = New-Object Drawing.Point(($area.Right - $TOAST_W - $TOAST_GAP), ($area.Bottom - $TOAST_H - $TOAST_GAP))
  $toast.Show()
  $toastTick.Start()
}
$onMeetingClose = { $presence.meeting = $null; $toast.Hide(); $toastTick.Stop() }

# ---- Jarvis's line (core/speak-first.js) ----
# The page sends "say|{json}" ({ text, acts: up to 2 button labels, shut: show SHUT UP 2H }) when Jarvis speaks first
# (core/speak-first.js) or offers the Gaming Deal (core/game-deal.js), through core/toast.js. If you can't see the
# dashboard, the same kind of toast shows the line. Its buttons answer "say:act|0", "say:act|1" and "say:shut"; the
# text opens the dashboard.
# It goes by itself after 2 minutes or once the dashboard can be seen; "say:close" takes it away.
$SAY_STAY_MS = 2 * 60 * 1000
$sayToast = New-Object FocusTimerToast
$sayToast.FormBorderStyle = 'None'; $sayToast.StartPosition = 'Manual'; $sayToast.ShowInTaskbar = $false; $sayToast.TopMost = $true
$sayToast.Size = New-Object Drawing.Size($TOAST_W, $TOAST_H)
$sayToast.BackColor = $toast.BackColor
$sayToast.add_Paint({ param($s, $e) $e.Graphics.DrawRectangle($toastRim, 0, 0, $TOAST_W - 1, $TOAST_H - 1) })
$sayToast.add_HandleCreated({ [FocusTimerPresence]::RoundCorners($sayToast.Handle) })
$sayLabel = {
  param($x, $y, $w, $h, $font, $color)
  $l = New-Object Windows.Forms.Label
  $l.SetBounds($x, $y, $w, $h); $l.Font = $font; $l.ForeColor = $color; $l.BackColor = [Drawing.Color]::Transparent
  $l.AutoEllipsis = $true; $l.UseMnemonic = $false
  $sayToast.Controls.Add($l); $l
}
$sHead = & $sayLabel 12 10 276 16 $mono $blue
$sHead.Text = 'JARVIS'
$sText = & $sayLabel 12 28 276 48 (New-Object Drawing.Font('Segoe UI', 9.5)) $ink # up to 3 lines, then …
$sayButton = {
  param($text, $answer)
  $b = New-Object Windows.Forms.Button
  $b.Text = $text; $b.FlatStyle = 'Flat'; $b.FlatAppearance.BorderSize = 0; $b.UseMnemonic = $false
  $b.BackColor = $grey; $b.ForeColor = $ink; $b.Font = New-Object Drawing.Font('Segoe UI', 8.5, [Drawing.FontStyle]::Bold)
  $b.Cursor = [Windows.Forms.Cursors]::Hand; $b.TabStop = $false
  $b.Tag = $answer # read back on click: no closure, so the handler sees $sayTick, made below
  $b.add_Click({ param($s, $e) & $post ([string]$s.Tag); $sayToast.Hide(); $sayTick.Stop() })
  $sayToast.Controls.Add($b); $b
}
$sAct0 = & $sayButton '' 'say:act|0'
$sAct1 = & $sayButton '' 'say:act|1'
$sShut = & $sayButton 'SHUT UP 2H' 'say:shut'
foreach ($c in @($sayToast, $sHead, $sText)) { $c.Cursor = [Windows.Forms.Cursors]::Hand; $c.add_Click({ $sayToast.Hide(); $sayTick.Stop(); & $showWindow }) }
$sayTick = New-Object Windows.Forms.Timer
$sayTick.Interval = 1000
$sayTick.add_Tick({
  if ((& $nowMs) -gt $presence.sayUntil -or [FocusTimerPresence]::IsSeen($form.Handle)) { $sayToast.Hide(); $sayTick.Stop() }
})
$onSay = {
  param([string]$json)
  try { $m = $json | ConvertFrom-Json } catch { return }
  if (-not $m.text -or [FocusTimerPresence]::IsSeen($form.Handle)) { return } # Core already shows it
  $sText.Text = [string]$m.text
  $shown = New-Object Collections.ArrayList
  $labels = @($m.acts | Where-Object { $_ } | Select-Object -First 2)
  for ($i = 0; $i -lt 2; $i++) {
    $b = @($sAct0, $sAct1)[$i]
    $use = $i -lt $labels.Count # not read back from $b.Visible: a hidden window's buttons always report false
    $b.Visible = $use
    if ($use) { $b.Text = [string]$labels[$i]; [void]$shown.Add($b) }
  }
  $sShut.Visible = [bool]$m.shut
  if ($m.shut) { [void]$shown.Add($sShut) }
  if (-not $shown.Count) { [void]$shown.Add($sShut); $sShut.Visible = $true } # always a way to answer
  $gap = 6; $w = [int](($TOAST_W - 24 - $gap * ($shown.Count - 1)) / $shown.Count)
  for ($i = 0; $i -lt $shown.Count; $i++) { $shown[$i].SetBounds(12 + $i * ($w + $gap), 82, $w, 28) }
  $presence.sayUntil = (& $nowMs) + $SAY_STAY_MS
  $area = [Windows.Forms.Screen]::FromPoint([Windows.Forms.Cursor]::Position).WorkingArea
  $sayToast.Location = New-Object Drawing.Point(($area.Right - $TOAST_W - $TOAST_GAP), ($area.Bottom - $TOAST_H - $TOAST_GAP))
  $sayToast.Show()
  $sayTick.Start()
}
$onSayClose = { $sayToast.Hide(); $sayTick.Stop() }
