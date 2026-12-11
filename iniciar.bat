@echo off
REM Arranca Mosquitto local, el servidor y abre el panel. Doble clic desde la carpeta del proyecto.
REM La contraseña de Mosquitto se lee de %USERPROFILE%\mosquitto-dwssr\passwd (ver README).
cd /d "%~dp0"

if not exist "%USERPROFILE%\mosquitto-dwssr\passwd" (
  echo No existe %USERPROFILE%\mosquitto-dwssr\passwd
  echo Crea el usuario de Mosquitto como dice el README y vuelve a intentar.
  pause
  exit /b 1
)

REM Configuracion de Mosquitto con la ruta de ESTE usuario (no se guarda en el repo)
set "MQCONF=%TEMP%\mosquitto-dwssr.conf"
>"%MQCONF%" echo listener 1883 0.0.0.0
>>"%MQCONF%" echo allow_anonymous false
>>"%MQCONF%" echo password_file %USERPROFILE%\mosquitto-dwssr\passwd
>>"%MQCONF%" echo persistence false

echo ==== IP de esta laptop (va en MQTT_HOST de secrets.h) ====
ipconfig | findstr /i "IPv4"
echo.

echo Iniciando Mosquitto...
start "Mosquitto" "C:\Program Files\mosquitto\mosquitto.exe" -c "%MQCONF%" -v
timeout /t 2 >nul

echo Iniciando servidor...
start "Servidor DWSSR" cmd /k npm start
timeout /t 5 >nul

start "" http://localhost:3000
echo.
echo Listo. No cierres las ventanas "Mosquitto" ni "Servidor DWSSR".
echo Si la IP de arriba cambio, actualiza MQTT_HOST en secrets.h y vuelve a subir el firmware.
pause
