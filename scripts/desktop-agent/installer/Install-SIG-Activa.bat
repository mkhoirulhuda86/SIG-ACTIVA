@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -File "%~dp0Install-SIG-Activa.ps1"
if errorlevel 1 (
  echo.
  echo Pemasangan tidak selesai. Tidak ada perubahan pada akun SAP.
  pause
  exit /b 1
)
exit /b 0
