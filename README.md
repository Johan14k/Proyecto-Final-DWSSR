<div align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/f/fc/Secretar%C3%ADa_de_Educaci%C3%B3n_P%C3%BAblica_%28M%C3%A9xico%29_-_Logo.svg/2560px-Secretar%C3%ADa_de_Educaci%C3%B3n_P%C3%BAblica_%28M%C3%A9xico%29_-_Logo.svg.png" width="200" alt="SEP">
  <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/d/d4/Logo-TecNM-2017.png/1200px-Logo-TecNM-2017.png" width="150" alt="TecNM">
  <img src="https://i.pinimg.com/736x/88/ab/1a/88ab1a129d279cf43f32e26eaeb838a1.jpg" width="100" alt="ITGAM">

  # INSTITUTO TECNOLÓGICO DE GUSTAVO A. MADERO
</div>

---

# Proyecto-Final-DWSSR

*Proyecto de la materia de Desarrollo Web SSC.*

Sistema web para monitorear en tiempo real una bomba de agua pequeña (`bomba-01`), registrar **corriente, vibración, temperatura y caudal**, y detectar comportamientos anómalos comparando una **referencia de umbrales fijos** contra tres detectores estadísticos (**z-score** en ventana, **EWMA** y **mediana/MAD**), todos en JavaScript.

---

## ⚙️ Arquitectura

```
ESP32 + sensores ──MQTT (usuario/contraseña)──► Mosquitto LOCAL ──► Backend Express ──► MongoDB
      ▲                                                               │  (validación + detectores)
      └──────────── comandos motor/bomba-01/comando ◄─────────────────┤
                                                                      └──SSE──► Panel Vite + Tailwind
```

Detalle del flujo y responsabilidades: [`docs/arquitectura.md`](docs/arquitectura.md) · Mensajes MQTT: [`docs/esquema-mensajes.md`](docs/esquema-mensajes.md) · Día de la prueba: [`docs/guia-operacion.md`](docs/guia-operacion.md)

| Carpeta | Responsabilidad |
| :--- | :--- |
| `firmware/control_bomba_esp32/` | Adquisición: lee sensores, publica telemetría, obedece comandos |
| `mosquitto/` | Transporte: broker local sin acceso anónimo |
| `server/` | API Express, suscripción MQTT, validación, detectores, SSE |
| `server/modules/detection/` | Análisis: umbrales, z-score, EWMA, MAD y métricas |
| `client/` | Presentación: panel Vite + Tailwind CSS |
| `simulator/` | Simulador y reproductor de corridas grabadas (plan B) |
| `scripts/` | Exportar corridas, calibrar umbrales y evaluar detectores |

---

## 🧰 Requisitos

- Node.js 20 o superior
- MongoDB: **Community Server local** (funciona sin internet) o MongoDB Atlas
- Mosquitto 2: instalador de Windows **o** Docker Desktop
- Arduino IDE con soporte ESP32 y las librerías: PubSubClient, OneWire, DallasTemperature, Adafruit INA219

---

## 🚀 Instalación (una sola vez)

```bash
npm install
npm run build:client
copy .env.example .env        # en Linux/Mac: cp .env.example .env
```

Edita `.env`: `MONGODB_URI`, `MQTT_USERNAME` y `MQTT_PASSWORD`.

### Broker Mosquitto con contraseña

**Opción A · Docker**
```bash
docker run --rm -v "%cd%/mosquitto/config:/mosquitto/config" eclipse-mosquitto:2 mosquitto_passwd -b -c /mosquitto/config/passwd bomba TU_CONTRASENA
docker compose up -d
```
(En PowerShell usa `${PWD}` en lugar de `%cd%`.)

**Opción B · Mosquitto instalado en Windows** (recomendada)
```bash
net stop mosquitto
sc config mosquitto start= demand
mkdir %USERPROFILE%\mosquitto-dwssr
type nul > %USERPROFILE%\mosquitto-dwssr\passwd
"C:\Program Files\mosquitto\mosquitto_passwd" -b %USERPROFILE%\mosquitto-dwssr\passwd bomba TU_CONTRASENA
```
Las dos primeras líneas (como administrador) detienen el servicio que instala Mosquitto, para que no ocupe el puerto. Luego basta con **doble clic en `iniciar.bat`**: arranca Mosquitto con esa contraseña, el servidor y abre el panel.

**Firewall:** permite el puerto TCP **1883** de entrada y marca la red WiFi como **Privada**; si no, el ESP32 no llega al broker.

### Firmware

1. Copia `firmware/control_bomba_esp32/secrets.example.h` como `secrets.h` (no se sube al repo).
2. Pon el WiFi, la **IPv4 de la laptop** (`ipconfig`) como `MQTT_HOST` y el mismo usuario/contraseña de Mosquitto.
3. Abre `control_bomba_esp32.ino` en Arduino IDE y súbelo a la placa *DOIT ESP32 DEVKIT V1*.

---

## ▶️ Operación

```bash
iniciar.bat               # Windows: Mosquitto + backend + panel (doble clic)
npm start                 # solo el backend + panel en http://localhost:3000
npm run simulator         # (opcional) bomba simulada, obedece los mismos comandos
```

Desde el panel: encender/apagar la bomba, iniciar corridas etiquetadas (normal / anomalía inducida), ver las alertas de cada detector y consultar el historial de MongoDB (con descarga CSV).

### Experimentos y métricas

```bash
npm run export -- --runs id1,id2                  # respaldo en data/runs/*.json
npm run calibrate -- --runs normal1,normal2       # propone umbrales con corridas normales (ajuste)
npm run evaluate -- --runs prueba1,prueba2        # matriz de confusión, precisión, recall, F1, falsas alarmas, latencia
npm run evaluate -- --runs prueba1 --recompute    # reevalúa con la configuración actual
```
Calibra y evalúa con **corridas distintas**. Los reportes quedan en `results/`.

### Plan B (datos grabados)

```bash
npm run replay -- --file data/runs/<corrida>.json --speed 1
```
Se publica con `source: "replay"`; el panel lo muestra como **Reproducción**.

### Pruebas

```bash
npm test                  # detectores, métricas y validación de mensajes
npm run test:mqtt         # con el backend corriendo: mensajes inválidos, Last Will y rechazo sin contraseña
```

---

## 🔐 Seguridad y credenciales

- El broker no acepta conexiones anónimas; no se usa ningún broker público.
- `.env`, `mosquitto/config/passwd` y `firmware/**/secrets.h` están en `.gitignore`.
- Solo se suben ejemplos sin secretos (`.env.example`, `secrets.example.h`).

---

## 🤖 Uso de herramientas de IA

Registro en [`docs/uso-ia.md`](docs/uso-ia.md).

---

## 🗃️ Tipos de Commits

| Icono | Tipo | Descripción |
| :---: | :--- | :--- |
| ✨ | **feat** | Nueva característica o funcionalidad en el proyecto. |
| 🐛 | **fix** | Corrección de un error o *bug*. |
| 📝 | **docs** | Cambios exclusivos en la documentación (ej. actualizar el *README*). |
| 🎨 | **style** | Cambios de formato que no afectan la ejecución (espacios, indentación). |
| ♻️ | **refactor** | Reestructuración de código que no añade funciones ni arregla errores. |
| ⚡ | **perf** | Mejoras de rendimiento o de tiempos de carga. |
| ✅ | **test** | Creación, actualización o corrección de pruebas. |
| 🔧 | **chore** | Tareas de mantenimiento, actualización de dependencias o configuración. |
| ⏪ | **revert** | Revierte el código a un estado de un commit anterior. |
