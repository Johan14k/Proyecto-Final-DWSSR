# Esquema de mensajes y convención de temas MQTT

Contrato entre el nodo de adquisición (ESP32, simulador o reproductor) y el backend Express, a través del broker **Mosquitto local con autenticación**.

## 1. Temas

`{id}` identifica a la bomba (por ejemplo `bomba-01`).

| Tema | Dirección | QoS | Retenido | Propósito |
| :--- | :--- | :---: | :---: | :--- |
| `motor/{id}/telemetria` | Dispositivo → Backend | 0 | No | Lecturas periódicas (1 Hz) |
| `motor/{id}/estado` | Dispositivo → Backend | 1 | Sí | `online` / `offline` (incluye *Last Will*) |
| `motor/{id}/comando` | Backend → Dispositivo | 1 | No | Potencia de la bomba, nueva corrida, etiqueta |

## 2. Telemetría (`motor/{id}/telemetria`)

```json
{
  "deviceId": "bomba-01",
  "runId": "run-20261211T160000",
  "timestamp": "2026-12-11T22:00:01.250Z",
  "readings": {
    "current": 0.912,
    "vibration": 0.0412,
    "temperature": 24.31,
    "flow": 8.93
  },
  "units": { "current": "A", "vibration": "g", "temperature": "C", "flow": "L/min" },
  "meta": {
    "source": "hardware",
    "samplingHz": 1,
    "pumpPower": 100,
    "condition": "normal",
    "totalLiters": 1.234
  }
}
```

| Campo | Obligatorio | Regla |
| :--- | :---: | :--- |
| `deviceId`, `runId` | Sí | Texto no vacío |
| `readings` | Sí | Al menos una variable numérica. Un sensor que falló va como `null` (se guarda en `missing`) |
| `timestamp` | No | ISO 8601 UTC. Si falta o es anterior a 2024 (ESP32 sin NTP), el backend usa la hora de llegada y guarda `timeSource: "server"` |
| `units` | No | Si falta se usan las unidades por defecto |
| `meta.source` | No | `hardware`, `simulator` o `replay` |
| `meta.pumpPower` | No | 0–100 %. Define la condición de operación (umbrales y línea base) |
| `meta.condition` | No | Etiqueta experimental: `unlabeled`, `normal`, `induced_anomaly`, `real_fault` |

Rangos físicos aceptados (fuera de ellos el mensaje se descarta por error de lectura): corriente −1 a 20 A, vibración 0 a 16 g, temperatura −55 a 125 °C, caudal 0 a 100 L/min.

## 3. Estado (`motor/{id}/estado`)

```json
{ "deviceId": "bomba-01", "status": "online", "source": "hardware", "pumpPower": 0, "runId": "run-esp32-1a2b3c4d" }
```
El *Last Will* que registra el ESP32 al conectarse es el mismo mensaje con `"status": "offline"`.

## 4. Comandos (`motor/{id}/comando`)

| Comando | Ejemplo | Efecto |
| :--- | :--- | :--- |
| Potencia | `{"cmd":"pump","power":60}` | PWM de la bomba al 60 % |
| Nueva corrida | `{"cmd":"run","runId":"run-20261211T160000","condition":"normal"}` | Cambia `runId`, reinicia litros totales y fija la etiqueta |
| Etiqueta | `{"cmd":"label","condition":"induced_anomaly"}` | Cambia la etiqueta sin cambiar de corrida (inicio/fin de la anomalía inducida) |

## 5. API REST del backend

| Método | Ruta | Uso |
| :--- | :--- | :--- |
| GET | `/api/health` | Estado de MongoDB, MQTT, clientes SSE y mensajes descartados |
| GET | `/api/stream` | Server-Sent Events: `measurement`, `anomaly`, `device` |
| GET | `/api/measurements?runId=&from=&to=&source=&condition=&limit=&order=asc` | Historial |
| GET | `/api/anomalies?runId=&algorithm=&from=&limit=` | Alertas por detector |
| GET | `/api/runs` | Resumen de corridas |
| GET | `/api/devices` | Estado de los dispositivos |
| GET | `/api/detectors` | Configuración activa de los detectores |
| POST | `/api/devices/:id/pump` `{ "power": 0-100 }` | Publica el comando de potencia |
| POST | `/api/devices/:id/run` `{ "condition": "normal" }` | Inicia corrida nueva |
| POST | `/api/devices/:id/condition` `{ "condition": "induced_anomaly" }` | Cambia la etiqueta |
