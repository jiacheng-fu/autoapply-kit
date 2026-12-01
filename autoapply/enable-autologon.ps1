# Enable Windows auto-logon so the Interactive scheduled tasks survive an
# unattended reboot (healthcheck `task:survives-reboot`).
#
# Why: after a crash or update reboot a PC sits at the login screen, and the
# InternshipMonitor / AutoapplyHealthCheck tasks are LogonType=Interactive, so
# nothing runs until someone logs in. S4U does not work on Windows Home editions
# (no "log on as a batch job" right to grant), so a logged-in session after
# reboot is the only mitigation there.
# Optional: skip this and set AUTOAPPLY_SKIP_AUTOLOGON_CHECK=1 if you would
# rather not have auto-logon (then keep the PC logged in yourself).
#
# How: Sysinternals Autologon stores the password ENCRYPTED as an LSA secret
# (not the plaintext DefaultPassword registry value), then sets AutoAdminLogon=1.
# This script needs the Windows account password - it prompts for it and never
# writes it to disk itself. Run from an ELEVATED PowerShell:
#
#   powershell -ExecutionPolicy Bypass -File autoapply\enable-autologon.ps1
#
# To turn it off later:  autologon.exe /delete   (or netplwiz, re-tick the box)
#
# Physical-access note: after this, anyone who powers the desktop on lands on
# the desktop without a password. Lock the screen (Win+L) when leaving - a
# locked session still counts as logged in, so the tasks keep running.

$ErrorActionPreference = 'Stop'
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Write-Error 'Run this from an elevated (Administrator) PowerShell.'; exit 1 }

$user = $env:USERNAME
$domain = $env:COMPUTERNAME
$dir = Join-Path $env:LOCALAPPDATA 'Autologon'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$exe = Join-Path $dir 'Autologon64.exe'
if (-not (Test-Path $exe)) {
  Write-Host 'Downloading Sysinternals Autologon...'
  Invoke-WebRequest -Uri 'https://live.sysinternals.com/Autologon64.exe' -OutFile $exe
}

Write-Host "Enabling auto-logon for $domain\$user"
$sec = Read-Host -AsSecureString "Windows password for $user"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
try {
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  # /accepteula; args: user domain password
  & $exe /accepteula $user $domain $plain
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  $plain = $null
}

$k = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
$a = (Get-ItemProperty -Path $k -Name AutoAdminLogon -ErrorAction SilentlyContinue).AutoAdminLogon
$u = (Get-ItemProperty -Path $k -Name DefaultUserName -ErrorAction SilentlyContinue).DefaultUserName
if ($a -eq '1') {
  Write-Host "OK: AutoAdminLogon=1 for $u. Run 'node autoapply\healthcheck.js' - task:survives-reboot should now pass."
} else {
  Write-Warning "AutoAdminLogon is '$a' - Autologon did not take. If Windows Hello is forced, turn off Settings > Accounts > Sign-in options > 'For improved security, only allow Windows Hello sign-in' and rerun."
}
