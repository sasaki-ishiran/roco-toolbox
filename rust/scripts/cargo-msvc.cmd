@echo off
rem Load the MSVC toolchain environment, then run cargo with forwarded args.
rem Usage: rust\scripts\cargo-msvc.cmd test --workspace --offline
setlocal
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VS_PATH="
if exist "%VSWHERE%" (
  for /f "usebackq tokens=*" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS_PATH=%%i"
)
if not defined VS_PATH (
  echo VSWHERE_NOT_FOUND: Visual Studio / Build Tools with C++ tools not found 1>&2
  exit /b 1
)
call "%VS_PATH%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cargo %*
exit /b %errorlevel%
