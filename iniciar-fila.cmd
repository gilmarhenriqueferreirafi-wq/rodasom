@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
set "VENV_PY=%~dp0.venv\Scripts\python.exe"
set "APP_PY=%~dp0runtime\python\python.exe"

rem RodaSom - instalador e inicializador para Windows.
if /i "%~1"=="--run-server" goto run_server
if /i "%~1"=="--firewall" goto firewall

set "PY_CMD="
if exist "%APP_PY%" goto use_app_python
if exist "%VENV_PY%" goto use_venv
where py >nul 2>&1
if not errorlevel 1 set "PY_CMD=py"
if not defined PY_CMD (
    where python >nul 2>&1
    if not errorlevel 1 set "PY_CMD=python"
)
if not defined PY_CMD goto ask_python
goto ensure_venv

:use_app_python
set "PY_CMD=%APP_PY%"
goto check_pip

:use_venv
set "PY_CMD=%VENV_PY%"
goto check_pip

:ensure_venv
%PY_CMD% -m venv "%~dp0.venv"
if errorlevel 1 goto install_failed
set "PY_CMD=%VENV_PY%"

:check_pip
%PY_CMD% -m pip --version >nul 2>&1
if errorlevel 1 goto ask_pip_install
goto check_dependencies

:check_dependencies
set "NEED_DEPS=0"
%PY_CMD% scripts\check_dependencies.py
if errorlevel 1 set "NEED_DEPS=1"
if "%NEED_DEPS%"=="0" goto check_firewall

echo.
echo Existem dependencias ausentes ou desatualizadas.
echo Instalar/atualizar dependencias e obrigatorio para pesquisa e QR codes.
set "ANSWER="
set /p "ANSWER=Instalar/atualizar agora? (y,n): "
if /i "!ANSWER!"=="y" goto install_dependencies
if /i "!ANSWER!"=="n" goto stop_missing
echo Responda somente y ou n.
goto check_dependencies

:install_dependencies
set "WHEELHOUSE=%~dp0packaging\wheelhouse-win-amd64-py313"
%PY_CMD% -c "import struct,sys; raise SystemExit(0 if sys.platform == 'win32' and sys.version_info[:2] == (3,13) and struct.calcsize('P') == 8 else 1)" >nul 2>&1
if errorlevel 1 goto install_online
if exist "%WHEELHOUSE%\*.whl" goto install_offline
:install_online
%PY_CMD% -m pip install --upgrade -r requirements.txt
if errorlevel 1 goto install_failed
goto check_firewall

:install_offline
%PY_CMD% -m pip install --upgrade --no-index --find-links "%WHEELHOUSE%" -r requirements.txt
if errorlevel 1 (
    echo O wheelhouse nao tem todos os pacotes compativeis com este Python.
    echo Complete a pasta packaging\wheelhouse-win-amd64-py313 ou remova-a para instalar pela internet.
    goto install_failed
)
goto check_firewall

:ask_python
echo.
echo Python nao foi encontrado.
echo Python e obrigatorio para executar o RodaSom.
set "ANSWER="
set /p "ANSWER=Instalar Python automaticamente pelo winget? (y,n): "
if /i "!ANSWER!"=="y" goto install_python
if /i "!ANSWER!"=="n" goto stop_missing
echo Responda somente y ou n.
goto ask_python

:install_python
where winget >nul 2>&1
if errorlevel 1 (
    echo winget nao foi encontrado. Instale Python manualmente em https://www.python.org/downloads/windows/
    goto stop_missing
)
winget install --id Python.Python.3.13 -e --scope user --accept-source-agreements --accept-package-agreements
if errorlevel 1 goto install_failed
set "PY_CMD=py -3.13"
where py >nul 2>&1
if errorlevel 1 (
    set "PY_CMD=%LocalAppData%\Programs\Python\Python313\python.exe"
    if not exist "!PY_CMD!" set "PY_CMD=python"
)
goto ensure_venv

:ask_pip_install
echo.
echo O pip nao esta disponivel neste Python.
echo O pip e obrigatorio para instalar as dependencias.
set "ANSWER="
set /p "ANSWER=Instalar o pip agora? (y,n): "
if /i "!ANSWER!"=="y" goto install_pip
if /i "!ANSWER!"=="n" goto stop_missing
echo Responda somente y ou n.
goto ask_pip_install

:install_pip
%PY_CMD% -m ensurepip --upgrade
if errorlevel 1 goto install_failed
goto check_pip

:check_firewall
echo.
echo A porta 8080 permite que celulares acessem a fila.
netsh advfirewall firewall show rule name="Fila YouTube 8080" >nul 2>&1
if errorlevel 1 goto ask_firewall
goto start_server

:ask_firewall
echo Liberar a porta no Firewall e obrigatorio para usar o celular na rede Wi-Fi.
set "ANSWER="
set /p "ANSWER=Criar a regra do Firewall agora? (y,n): "
if /i "!ANSWER!"=="y" goto request_firewall
if /i "!ANSWER!"=="n" goto start_server
echo Responda somente y ou n.
goto ask_firewall

:request_firewall
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -ArgumentList '--firewall' -Verb RunAs -Wait"
goto start_server

:start_server
rem Nao elevar o processo inteiro. Sem acesso a senha salva, app.py pede a senha no terminal.
goto run_server

:run_server
set "PY_CMD=%APP_PY%"
if exist "%PY_CMD%" goto run_server_now
set "PY_CMD=%VENV_PY%"
if not exist "%PY_CMD%" goto stop_missing
:run_server_now
echo.
echo.
echo RodaSom rodando. Pressione Ctrl+C para salvar a fila e encerrar.
%PY_CMD% app.py --open-browser
echo.
pause
exit /b

:stop_missing
echo.
echo O RodaSom nao pode iniciar sem esta etapa obrigatoria.
pause
exit /b 1

:install_failed
echo.
echo A instalacao falhou. Corrija o erro exibido e execute este arquivo novamente.
pause
exit /b 1

:firewall
netsh advfirewall firewall add rule name="Fila YouTube 8080" dir=in action=allow protocol=TCP localport=8080 profile=private >nul
exit /b %errorlevel%
