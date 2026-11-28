@echo off
setlocal
pushd "%~dp0" || exit /b 1
where /q node.exe
if errorlevel 1 (
  echo Node.js was not found. Install Node.js and try again.
  pause
  popd
  exit /b 1
)
node scripts\serve.mjs --open
set "result=%errorlevel%"
if not "%result%"=="0" pause
popd
exit /b %result%
