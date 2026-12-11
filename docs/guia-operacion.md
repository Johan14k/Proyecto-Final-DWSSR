# Guía de operación

## 1. Arranque desde cero (día de la prueba)

| # | Paso | Verificación |
| :-: | :--- | :--- |
| 1 | Hotspot del celular encendido con **Maximizar compatibilidad** (2.4 GHz). Laptop conectada al mismo hotspot | La laptop tiene red |
| 2 | `ipconfig` → anota la **IPv4** de la laptop. Si cambió, actualiza `MQTT_HOST` en `secrets.h` y vuelve a subir el firmware | IP anotada: `____________` |
| 3 | Inicia MongoDB (servicio local o Atlas con IP permitida) | — |
| 4 | Doble clic en `iniciar.bat` (o `docker compose up -d` + `npm start`) | Ventana Mosquitto *running*; ventana Servidor: `MongoDB conectado`, `MQTT conectado` |
| 5 | Con el backend arriba: `npm run test:mqtt` | Las 4 pruebas de resiliencia en ✅ |
| 6 | Conecta la bomba y luego el ESP32 por USB. Monitor Serie a 115200 | `MQTT conectado`; escribe `status` para ver WiFi, MQTT y sensores |
| 7 | Abre `http://localhost:3000` | Fuente: **Hardware**, estado **Online**, gráficas moviéndose |
| 8 | Botón ▶ Encender bomba (100 %) y luego ⏹ Apagar | La bomba física responde |
| 9 | Prueba de desconexión: desconecta el ESP32 | El panel pasa a **Offline** o **Sin datos recientes** en ≤ 15 s |
| 10 | Reconecta el ESP32 | Vuelve a **Online** sin reiniciar el backend |

Si el ESP32 imprime `MQTT falló, estado=-2`: IP incorrecta o firewall bloqueando el puerto 1883. `estado=4` o `5`: usuario o contraseña incorrectos.

## 2. Protocolo experimental

Antes de empezar: bomba sumergida en el recipiente, cables de potencia separados de los cables de sensores, diodo de protección en la bomba, alguien supervisando.

1. **Calentamiento**: bomba a la potencia de prueba durante 30 s sin registrar.
2. **Corrida normal**: botón *Nueva corrida normal*, 3 minutos sin tocar nada.
3. **Corrida con anomalía inducida**: botón *Nueva corrida normal*. A los 60 s presiona *⚠ Inicia anomalía inducida* y aplica la condición; a los 30 s retírala y presiona *✔ Vuelve a normal*; deja correr otros 60 s.
4. Repite cada tipo de corrida **al menos 3 veces**. Anota cada `runId` en la tabla.

Condiciones inducidas sugeridas (seguras y reversibles):

| Condición | Cómo se induce | Variables que deberían cambiar |
| :--- | :--- | :--- |
| Obstrucción parcial | Pellizcar la manguera de salida hasta la mitad | caudal ↓, corriente ↑ |
| Carga mecánica / desbalance | Golpes suaves y regulares en la base del soporte | vibración ↑ |
| Baja potencia inesperada | Bajar la potencia a 50 % sin cambiar la etiqueta de operación | caudal ↓, corriente ↓ |

No dejes la bomba en seco más de unos segundos ni bloquees la salida por completo.

| runId | Tipo | Condición inducida | Inicio (s) | Fin (s) | Potencia | Notas |
| :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| | | | | | | |

## 3. Ajuste y evaluación (conjuntos separados)

1. Exporta todo: `npm run export -- --all`.
2. **Ajuste**: usa 1–2 corridas normales para `npm run calibrate -- --runs ...` y para elegir ventana y límites de z-score/MAD. Pega los límites en `server/config/detectors.config.js`.
3. **Evaluación**: con las demás corridas (normales y con anomalía), `npm run evaluate -- --runs ... --recompute`.
4. Guarda el `.md` y `.json` de `results/` que uses en el manuscrito.

## 4. Plan B si falla el hardware

1. Detén el ESP32 (desconéctalo).
2. `npm run replay -- --file data/runs/<corrida-con-anomalia>.json`
3. El panel muestra **Fuente: Reproducción**. Dilo en voz alta durante la presentación.
4. Si falla también el broker: muestra el historial y el reporte de evaluación desde MongoDB/`results/`.
