@echo off
setlocal DisableDelayedExpansion
set "PSZIP=%~dp0PowerShell-7.7.1-win-x64.zip"
if not exist "%PSZIP%" goto :failed
"%SystemRoot%\System32\certutil.exe" -hashfile "%PSZIP%" SHA256 | "%SystemRoot%\System32\findstr.exe" /i /x /c:"8f4c3878c8da9a5a599c23294fd585ab3c4269a4ec140cf18b7904cdca132a48" >nul
if errorlevel 1 goto :failed
set "PSROOT=%TEMP%\SIGActiva-Bootstrap-%RANDOM%-%RANDOM%-%RANDOM%"
if exist "%PSROOT%" goto :failed
mkdir "%PSROOT%"
if errorlevel 1 goto :failed
"%SystemRoot%\System32\tar.exe" -xf "%PSZIP%" -C "%PSROOT%"
if errorlevel 1 goto :failed
if not exist "%PSROOT%\pwsh.exe" goto :failed
if /i "%~1"=="-VerifyOnly" (
  "%PSROOT%\pwsh.exe" -NoLogo -NoProfile -File "%~dp0Install-SIG-Activa.ps1" -VerifyOnly
) else (
  "%PSROOT%\pwsh.exe" -NoLogo -NoProfile -File "%~dp0Install-SIG-Activa.ps1"
)
if errorlevel 1 goto :failed
exit /b 0
:failed
echo.
echo Pemasangan tidak selesai. Periksa paket resmi dan izin Windows.
if /i not "%~1"=="-VerifyOnly" pause
exit /b 1
