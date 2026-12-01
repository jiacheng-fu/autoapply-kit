' Hidden launcher for the scheduled tasks. ASCII-only on purpose.
'
' Why this exists: tasks registered with "powershell.exe -WindowStyle Hidden"
' still flash a window - that flag only hides the window AFTER powershell has
' already created its console, and the runner scripts use cmd /c "node ..."
' which creates a SECOND console that -WindowStyle Hidden does not touch at all.
' So a terminal popped up for the whole duration of every scan and healthcheck
' run (2026-08-13). wscript launches the whole chain with window style 0:
' powershell, cmd and node all share a console that is never shown.
'
' Usage (as a scheduled task action; see the header of run-monitor.ps1):
'   wscript.exe //B //Nologo run-hidden.vbs "<path to>\run-monitor.ps1"
' A relative script path is resolved against this file's own folder.
If WScript.Arguments.Count < 1 Then WScript.Quit 1
Dim sh, fso, target, rc
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
target = WScript.Arguments(0)
If Not fso.FileExists(target) Then
  target = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), target)
End If
rc = sh.Run("powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & target & """", 0, True)
WScript.Quit rc
