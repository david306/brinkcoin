@echo off
rem Starts the Brinkcoin Stratum server on Windows. Put key.pem and cert.pem in this folder first.
rem Keep no wallet (brinkcoin-data folder) on this computer.
cd /d "%~dp0"
:again
brinkcoin-stratum.exe serve --port 3333 --tls-key key.pem --tls-cert cert.pem
echo The server stopped. Starting again in 10 seconds. Close this window to stop it.
timeout /t 10 /nobreak >nul
goto again
