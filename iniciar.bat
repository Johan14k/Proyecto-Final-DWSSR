@echo off
REM Arranca Mosquitto local, el servidor y abre el panel.
REM Guarda este archivo en la carpeta del proyecto y dale doble clic.
cd /d "%~dp0"

echo ==== IP de esta laptop (va en MQTT_HOST de secrets.h) ====
ipconfig | findstr /i "IPv4"
echo.

echo Iniciando Mosquitto...
start "Mosquitto" "C:\Program Files\mosquitto\mosquitto.exe" -c mosquitto\windows\mosquitto.conf -v
timeout /t 2 >nul

echo Iniciando servidor...
start "Servidor DWSSR" cmd /k npm start
timeout /t 5 >nul

start "" http://localhost:3000
echo.
echo Listo. No cierres las ventanas "Mosquitto" ni "Servidor DWSSR".
echo Si la IP de arriba cambio, actualiza MQTT_HOST en secrets.h y vuelve a subir el firmware.
pause
