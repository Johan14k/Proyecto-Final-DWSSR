<div align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/f/fc/Secretar%C3%ADa_de_Educaci%C3%B3n_P%C3%BAblica_%28M%C3%A9xico%29_-_Logo.svg/2560px-Secretar%C3%ADa_de_Educaci%C3%B3n_P%C3%BAblica_%28M%C3%A9xico%29_-_Logo.svg.png" width="200" alt="SEP">
  <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/d/d4/Logo-TecNM-2017.png/1200px-Logo-TecNM-2017.png" width="150" alt="TecNM">
  <img src="https://i.pinimg.com/736x/88/ab/1a/88ab1a129d279cf43f32e26eaeb838a1.jpg" width="100" alt="ITGAM">

  # INSTITUTO TECNOLÓGICO DE GUSTAVO A. MADERO
</div>

---

# Proyecto-Final-DWSSR

*Proyecto de la materia de Desarrollo Web SSC.*

Sistema web para monitorear en tiempo real un motor (`bomba-01`), registrar sus lecturas de **corriente, vibración y temperatura**, y detectar automáticamente picos anormales mediante análisis estadístico (*Z-score*).

---

## 🌟 Competencias

✅ **Competencias previas**
Desarrolla aplicaciones web utilizando ES6, HTML y CSS, y utiliza herramientas de software que facilitan el desarrollo de aplicaciones web modernas.

🚀 **Competencias a desarrollar**
Diseñar, construir y evaluar un prototipo que monitoree en tiempo real el funcionamiento de un motor pequeño y detecte automáticamente comportamientos anómalos a partir de varias mediciones, integrando sensores, un microcontrolador, comunicación MQTT, un backend en Express, una interfaz web y persistencia en MongoDB.

---

## ⚙️ Qué incluye el sistema

* **Servidor y Base de Datos:** Backend en Node.js + Express conectado a MongoDB Atlas para guardar lecturas y alertas.
* **Mensajería IoT:** Broker MQTT (Mosquitto en Docker) y simulador de telemetría del motor.
* **Detector de anomalías:** Compara cada lectura nueva contra el comportamiento normal reciente (*Z-score*) y guarda alertas automáticas cuando detecta picos raros.
* **Panel visual (Dashboard):** Interfaz en Vite con gráfica en vivo de doble eje, estado del motor (`online`/`offline`), círculo de salud, calendario de días sin problemas, lista de alertas y modo nocturno/claro.

---

## 🚀 Cómo encender el proyecto

1. **Instalar dependencias y compilar la pantalla:**
   ```bash
   npm install
   cd client && npm install && npm run build && cd ..
   ```

2. **Encender el broker MQTT (Docker):**
   ```bash
   docker compose up -d
   ```

3. **Encender el servidor (y el panel visual):**
   ```bash
   node server/index.js
   ```
   Abre en tu navegador: `http://localhost:3000`

4. **Encender el simulador del motor (en otra terminal):**
   ```bash
   node simulator/motor-simulator.js
   ```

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
---

## Actualización: Control Remoto, Firmware ESP32 y Reinicio de Vista

### Control bidireccional de la bomba (MQTT + API)
- **Tópico de comandos:** `motor/bomba-01-johan/comando` (acepta `ON`, `OFF` o porcentaje `0-100`).
- **Endpoint backend:** `POST /api/pump` para enviar órdenes desde el panel web.
- **Lógica de reposo:** Cuando la bomba está apagada (`pwm === 0`), el sistema omite alertas falsas y mantiene el diagnóstico en estado normal sin afectar la salud del motor.
- **Botón `↻ Reiniciar`:** Limpia en vivo la gráfica, tarjetas y alertas en pantalla para iniciar demostraciones desde cero sin borrar el historial respaldado en MongoDB Atlas.

### Firmware físico (`firmware/control_bomba_esp32.ino`)
- Código listo para ESP32 con control MOSFET (PWM en GPIO18) y sensores INA219, MPU-6050, DS18B20 y YF-S201.
- Conectado al broker en la nube `broker.emqx.io:1883` con origen `"meta": {"source": "hardware"}`.

### Cambio rápido de Simulador a ESP32 físico
1. Detener el simulador (`Ctrl + C` en `node simulator/motor-simulator.js`).
2. Verificar en `.env` que `MQTT_BROKER_URL=mqtt://broker.emqx.io:1883`.
3. En Arduino IDE, colocar el `WIFI_SSID` y `WIFI_PASS` del hotspot en `firmware/control_bomba_esp32.ino` y cargar a la placa.
4. Ejecutar `node server/index.js` y abrir el panel web.
