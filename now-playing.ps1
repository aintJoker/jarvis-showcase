# Reports what Spotify is playing, read from Windows' media controls (what the volume pop-up shows).
# Started and kept running by now-playing.js. Prints one JSON line a second; reads the commands
# "toggle", "next", "prev", "play", "pause", "volumeup", "volumedown" and "mute" from standard input. Exits when its input closes (the helper stopped).
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncOperation``1" } | Select-Object -First 1
# Gives up after 5 s ($null): reading .Result of an unfinished task would block for good and freeze the bar
function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $t.Wait(5000)) { return $null }; $t.Result }

$NS = "Windows.Media.Control.GlobalSystemMediaTransportControlsSession"
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Type]"${NS}Manager")
$epoch = [DateTimeOffset]::FromUnixTimeMilliseconds(0)

# [Console]::In would block on ReadLineAsync; a StreamReader over the raw input really reads in the background
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput())
# [Console]::Out uses the old Windows code page, which turns æøå into "?"; write UTF-8 (no BOM) like Node expects
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding $false))
$pending = $stdin.ReadLineAsync()
# The keyboard's volume keys, which go to Windows whichever program has the focus. One press is 2%.
$VOLUME_KEYS = @{ volumeup = 175; volumedown = 174; mute = 173 }
$VOLUME_PRESSES = @{ volumeup = 5; volumedown = 5; mute = 1 }
$keyboard = New-Object -ComObject WScript.Shell
while ($true) {
  $s = $mgr.GetSessions() | Where-Object { $_.SourceAppUserModelId -like "Spotify*" } | Select-Object -First 1

  # Commands from the app's ⏮ ⏯ ⏭ keys
  while ($pending.IsCompleted) {
    $cmd = $pending.Result
    if ($null -eq $cmd) { exit 0 } # input closed: the helper is gone
    $name = $cmd.Trim()
    if ($VOLUME_KEYS.ContainsKey($name)) {
      try { for ($i = 0; $i -lt $VOLUME_PRESSES[$name]; $i++) { $keyboard.SendKeys([string][char]$VOLUME_KEYS[$name]) } } catch { }
    }
    if ($s) {
      switch ($cmd.Trim()) {
        "toggle" { [void](Await ($s.TryTogglePlayPauseAsync()) ([bool])) }
        "next"   { [void](Await ($s.TrySkipNextAsync()) ([bool])) }
        "prev"   { [void](Await ($s.TrySkipPreviousAsync()) ([bool])) }
        "play"   { [void](Await ($s.TryPlayAsync()) ([bool])) }
        "pause"  { [void](Await ($s.TryPauseAsync()) ([bool])) }
      }
    }
    $pending = $stdin.ReadLineAsync()
  }

  $out = @{ running = $false }
  if ($s) {
    try {
      $p = Await ($s.TryGetMediaPropertiesAsync()) ([Type]"${NS}MediaProperties")
      $tl = $s.GetTimelineProperties()
      $out = @{
        running  = $true
        playing  = "$($s.GetPlaybackInfo().PlaybackStatus)" -eq "Playing"
        title    = "$($p.Title)"
        artist   = "$($p.Artist)"
        position = [long]$tl.Position.TotalMilliseconds
        duration = [long]($tl.EndTime - $tl.StartTime).TotalMilliseconds
        at       = [long]($tl.LastUpdatedTime - $epoch).TotalMilliseconds # when `position` was true
      }
    } catch { }
  }
  $stdout.WriteLine(($out | ConvertTo-Json -Compress))
  $stdout.Flush()
  [void]$pending.Wait(1000) # a second between readings, but a ⏮ ⏯ ⏭ command wakes it at once
}
