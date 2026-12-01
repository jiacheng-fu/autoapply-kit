# One-shot: re-enables the pipeline tasks after a pause, then deletes the
# trigger task that ran it. ASCII-only on purpose.
#
# Why: a scan that pops a console during a proctored test can trip its
# anti-cheat check. Pause the tasks before any proctored test - and schedule
# this script (as a one-time task named 'ReenablePipelineTasks') so the pause
# cannot become permanent:
#
#   Disable-ScheduledTask -TaskName 'InternshipMonitor'
#   Disable-ScheduledTask -TaskName 'AutoapplyHealthCheck'
#   $a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\reenable-tasks.ps1`""
#   Register-ScheduledTask -TaskName 'ReenablePipelineTasks' -Action $a -Trigger (New-ScheduledTaskTrigger -Once -At (Get-Date).AddHours(4))
param([string[]]$Tasks = @('InternshipMonitor', 'AutoapplyHealthCheck'))
foreach ($name in $Tasks) {
  Enable-ScheduledTask -TaskName $name
}
schtasks /delete /f /tn 'ReenablePipelineTasks'
