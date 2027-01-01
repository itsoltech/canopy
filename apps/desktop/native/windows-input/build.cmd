@echo off
setlocal
if "%~1"=="" exit /b 1
set "out=%~f1"
set "src=%~dp0"
set "vswhere=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
for /f "usebackq tokens=*" %%i in (`"%vswhere%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "vs=%%i"
if not defined vs exit /b 1
call "%vs%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
cd /d "%out%" || exit /b 1
rc /nologo /fo input.res "%src%input.rc" || exit /b 1
cl /nologo /std:c++17 /utf-8 /EHsc /MT /O2 /guard:cf /DUNICODE /D_UNICODE /DNOMINMAX /D_WIN32_WINNT=0x0A00 ^
  "%src%main.cpp" "%src%trust.cpp" "%src%target.cpp" "%src%actions.cpp" input.res ^
  /Fe:CanopyDesktopInput.exe /link /SUBSYSTEM:WINDOWS /DYNAMICBASE /NXCOMPAT /GUARD:CF /DEPENDENTLOADFLAG:0x800 ^
  shell32.lib user32.lib advapi32.lib gdi32.lib dwmapi.lib wintrust.lib crypt32.lib ole32.lib
exit /b %errorlevel%
