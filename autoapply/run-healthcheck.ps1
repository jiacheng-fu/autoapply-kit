# Health checker wrapper (Windows Task Scheduler). ASCII-only on purpose.
# Runs every 6h and writes health.json + health.log next to this script.
# Register it like run-monitor.ps1 (see that header) as 'AutoapplyHealthCheck',
# e.g. New-ScheduledTaskTrigger -Once -At 12am -RepetitionInterval (New-TimeSpan -Hours 6)
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
if (-not $dir) { $dir = Split-Path -Parent $MyInvocation.MyCommand.Path }
$log = Join-Path $dir 'health.log'
try {
  Set-Location $dir
  # node writes progress to stdout and exits 1 when a check fails; under
  # ErrorActionPreference=Stop a nonzero exit would throw before we can log it.
  # cmd /c so PowerShell never sees the child's stderr as error records.
  # Both node and git write informational lines to stderr; with '& node ... 2>&1'
  # PowerShell wraps each one as a NativeCommandError, which buried the real
  # output in noise and would hide a genuine failure over a long unattended run.
  $out = cmd /c "node healthcheck.js 2>&1" | Out-String
  $code = $LASTEXITCODE
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`n$out" | Add-Content -Path $log -Encoding utf8
  # Notify only when the SET of failing checks changes, not on every run.
  # Ballooning 'health FAILING' every 6 hours for the same known, documented
  # failures is four alarms a day that teach you to ignore alarms (user rule,
  # 2026-08-13). The failures themselves stay loud in health.json, health.log
  # and NEXT.md; only the REPEAT balloons are gone. A NEW failure, or a
  # recovery, still notifies immediately.
  $sigFile = Join-Path $dir 'health-notified.txt'
  $failedNow = ''
  try {
    $h = Get-Content (Join-Path $dir 'health.json') -Raw | ConvertFrom-Json
    if ($h.failed) { $failedNow = ($h.failed -join ',') }
  } catch {}
  $prev = ''
  if (Test-Path $sigFile) { $prev = (Get-Content $sigFile -Raw).Trim() }
  if ($failedNow -ne $prev) {
    Set-Content -Path $sigFile -Value $failedNow -Encoding ascii
    Add-Type -AssemblyName System.Windows.Forms
    $t = New-Object System.Windows.Forms.NotifyIcon
    $t.Visible = $true
    if ($failedNow -ne '') {
      $t.Icon = [System.Drawing.SystemIcons]::Warning
      $t.ShowBalloonTip(20000, 'autoapply health: failing set CHANGED', "Now failing: $failedNow - see autoapply/health.log", 'Warning')
    } else {
      $t.Icon = [System.Drawing.SystemIcons]::Information
      $t.ShowBalloonTip(20000, 'autoapply health RECOVERED', 'All checks passing.', 'Info')
    }
    Start-Sleep -Seconds 20
    $t.Dispose()
  }
}
catch {
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  ERROR: $($_.Exception.Message)" | Add-Content -Path $log -Encoding utf8
  exit 1
}
