@echo off
setlocal
pushd "D:\One Life"
if exist "var\restricted-test.exit" del /q "var\restricted-test.exit"
call npm test > "var\restricted-test.log" 2>&1
set "ONE_LIFE_TEST_EXIT=%ERRORLEVEL%"
> "var\restricted-test.exit" echo %ONE_LIFE_TEST_EXIT%
popd
exit /b %ONE_LIFE_TEST_EXIT%
