@echo off
rem ============================================================
rem  Brinkcoin - mine in the pool with your own address
rem  1. Right-click this file, choose Edit (it opens in Notepad).
rem  2. Replace PUT-YOUR-BRK-ADDRESS-HERE with your address.
rem     It starts with BRK. The wallet shows it under Receive.
rem  3. Save, then double-click this file to mine.
rem ============================================================
set ADDRESS=PUT-YOUR-BRK-ADDRESS-HERE

cd /d "%~dp0"
if "%ADDRESS%"=="PUT-YOUR-BRK-ADDRESS-HERE" (
  echo Your address is not set yet.
  echo Right-click this file, choose Edit, and put your BRK address in place of PUT-YOUR-BRK-ADDRESS-HERE.
  pause
  exit /b 1
)
brinkcoin.exe mine --wallet %ADDRESS% --pool
pause
