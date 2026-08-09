@echo off
setlocal
pushd "D:\One Life"
if exist "var\restricted-development.exit" del /q "var\restricted-development.exit"
call npm run dev > "var\restricted-development.log" 2>&1
set "ONE_LIFE_DEV_EXIT=%ERRORLEVEL%"
> "var\restricted-development.exit" echo %ONE_LIFE_DEV_EXIT%
popd
exit /b %ONE_LIFE_DEV_EXIT%
