# Arquitectura y flujo del dato

```mermaid
flowchart LR
  subgraph Adquisicion["Adquisición (ESP32 DevKit V1)"]
    S1[INA219<br/>corriente] --> MCU
    S2[MPU-6050<br/>vibración] --> MCU
    S3[DS18B20<br/>temperatura] --> MCU
    S4[YF-S201<br/>caudal] --> MCU
    MCU[ESP32] -->|PWM GPIO18| MOS[XY-MOS] --> B[Bomba]
  end

  subgraph Transporte
    MQ[(Mosquitto local<br/>usuario + contraseña)]
  end

  subgraph Backend["Backend Node.js + Express"]
    SUB[Suscriptor MQTT<br/>server/config/mqtt.js] --> VAL[Validación<br/>telemetry.validation.js]
    VAL --> DET[Detectores JS<br/>umbrales · z-score · EWMA · MAD]
    DET --> DB[(MongoDB<br/>measurements · anomalyevents)]
    DET --> SSE[SSE /api/stream]
    API[API REST /api/*] --> DB
    API -->|comandos| PUB[Publicador MQTT]
  end

  subgraph Presentacion["Panel Vite + Tailwind"]
    UI[Navegador]
  end

  MCU -- "motor/bomba-01/telemetria (1 Hz)" --> MQ
  MCU -- "motor/bomba-01/estado (LWT)" --> MQ
  MQ --> SUB
  PUB -- "motor/bomba-01/comando" --> MQ --> MCU
  SSE --> UI
  UI -- "fetch /api/*" --> API
```

## Recorrido de una lectura

1. **Adquisición.** Cada segundo el ESP32 cierra una ventana de medición: cuenta los pulsos del YF-S201 (caudal = Hz / 7.5), calcula la desviación estándar de |a| del MPU-6050 muestreado a 100 Hz (vibración, en g), lee el DS18B20 (conversión no bloqueante, 11 bits) y la corriente del INA219. Un sensor que no responde se envía como `null`; nunca se estima un valor.
2. **Transporte.** Publica el JSON en `motor/bomba-01/telemetria` en el Mosquitto local, autenticado con usuario y contraseña. Al conectarse publica `online` retenido en `motor/bomba-01/estado` y deja un *Last Will* `offline` por si se desconecta sin avisar.
3. **Validación.** El backend descarta mensajes que no son JSON, que no traen `deviceId`/`runId`, que tienen lecturas no numéricas o fuera de rango físico. Cada descarte se cuenta y se muestra en `/api/health` y en el panel.
4. **Análisis.** Para cada lectura válida se corren los cuatro detectores (umbrales, z-score, EWMA y MAD) con el historial reciente de la **misma corrida y misma potencia de bomba**. Los resultados de todos se guardan en `measurements.detectors[]` junto con su configuración.
5. **Almacenamiento.** MongoDB guarda la medición (fecha, dispositivo, corrida, variables, unidades, etiqueta experimental, potencia, resultados) y un documento en `anomalyevents` por cada detector que levantó alerta.
6. **Presentación.** El backend retransmite la medición, las alertas y el estado del dispositivo por **Server-Sent Events**; el panel se actualiza al instante y, si el canal SSE se cae, consulta la API cada 3 s.
7. **Control.** Los botones del panel llaman a la API, que publica en `motor/bomba-01/comando`; el ESP32 (o el simulador) cambia la potencia, inicia una corrida o cambia la etiqueta experimental.

## Manejo de fallas

| Falla | Qué pasa |
| :--- | :--- |
| Se cae el WiFi | El ESP32 reintenta cada 15 s; la bomba sigue obedeciendo el Monitor Serie |
| Se cae el broker | ESP32 reintenta cada 3 s; backend reintenta cada 3 s (`reconnectPeriod`) |
| ESP32 se apaga | Mosquitto publica el *Last Will* `offline`; el panel lo muestra |
| Llegan datos inválidos | Se descartan, se registran y se cuentan; no se guardan |
| Dispositivo deja de mandar datos | Tras `DEVICE_STALE_MS` (10 s) el panel marca "Sin datos recientes" |
| Sin NTP (sin internet) | El backend asigna la hora de llegada (`timeSource: "server"`) |
| Sensor desconectado | Se envía `null`, queda en `missing[]` y el ESP32 lo vuelve a buscar |
