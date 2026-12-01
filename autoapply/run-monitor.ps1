# Twice-daily scan wrapper (Windows Task Scheduler). ASCII-only on purpose:
# Windows PowerShell 5.1 misparses non-ASCII in unsigned .ps1 files.
#
# Runs "node scan.js", which discovers postings, records each scan in inbox/,
# and ingests the new rows into state.json. Output goes to monitor.log next to
# this script; healthcheck.js reads that log (scan:recent, scan:no-gap-days).
#
# Register it (from a normal PowerShell in the autoapply folder; names match
# healthcheck.js, override there with AUTOAPPLY_TASKS if you change them):
#
#   $vbs = Join-Path $PWD 'run-hidden.vbs'
#   $ps1 = Join-Path $PWD 'run-monitor.ps1'
#   $a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "//B //Nologo `"$vbs`" `"$ps1`""
#   $t = @((New-ScheduledTaskTrigger -Daily -At 7am), (New-ScheduledTaskTrigger -Daily -At 7pm))
#   $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun
#   Register-ScheduledTask -TaskName 'InternshipMonitor' -Action $a -Trigger $t -Settings $s
#
# Do the same with run-healthcheck.ps1 as 'AutoapplyHealthCheck' (every 6h).
# healthcheck.js also expects a resume-from-hibernate trigger (Power-Troubleshooter
# EventID 1) on each task - add it in Task Scheduler > Triggers > "On an event".
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$log = Join-Path $dir 'monitor.log'
try {
  Set-Location $dir

  # scan.js writes scanner PROGRESS to stderr (so stdout stays clean JSON for
  # its children). Under $ErrorActionPreference='Stop', PowerShell treats any
  # stderr from a native command as terminating - so the very first progress
  # line killed the run and logged it as an ERROR even though the scan worked.
  # Verified 2026-08-03. Judge success by the exit code, not by stderr.
  # cmd /c so PowerShell never sees the child's stderr as error records.
  # Both node and git write informational lines to stderr; with '& node ... 2>&1'
  # PowerShell wraps each one as a NativeCommandError, which buried the real
  # output in noise and would hide a genuine failure over a long unattended run.
  $out = cmd /c "node scan.js 2>&1" | Out-String
  $code = $LASTEXITCODE
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`n$out" | Add-Content -Path $log -Encoding utf8
  if ($code -ne 0) { throw "scan.js exited with code $code" }

  # Loud failure if a scanner ever mutates the queue unexpectedly. scan.js hashes
  # state.json around the scanners; this surfaces that warning instead of
  # burying it in a log.
  if ($out -match 'WARNING: state.json was modified') {
    Add-Type -AssemblyName System.Windows.Forms
    $t = New-Object System.Windows.Forms.NotifyIcon
    $t.Icon = [System.Drawing.SystemIcons]::Error
    $t.Visible = $true
    $t.ShowBalloonTip(20000, 'autoapply: scanner wrote state.json', 'The queue may be in conflict. Check monitor.log.', 'Error')
    Start-Sleep -Seconds 20
    $t.Dispose()
  }
  elseif ($out -match '(\d+) row\(s\) in (\d+) inbox file') {
    $n = [int]$Matches[1]
    if ($n -gt 0) {
      Add-Type -AssemblyName System.Windows.Forms
      $t = New-Object System.Windows.Forms.NotifyIcon
      $t.Icon = [System.Drawing.SystemIcons]::Information
      $t.Visible = $true
      $t.ShowBalloonTip(10000, "$n posting(s) scanned", 'Open the dashboard (node serve.js) or run "node next.js" to review.', 'Info')
      Start-Sleep -Seconds 12
      $t.Dispose()
    }
  }
}
catch {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  ERROR: $($_.Exception.Message)" | Add-Content -Path $log -Encoding utf8
  exit 1
}
