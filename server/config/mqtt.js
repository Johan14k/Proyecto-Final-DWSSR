import mqtt from 'mqtt';
import {
  saveTelemetryReading,
  updateDeviceStatus,
} from '../modules/telemetry/telemetry.service.js';

let mqttClient = null;
let isConnected = false;

export function connectMqtt() {
  const brokerUrl =
    process.env.MQTT_BROKER_URL ||
    process.env.MQTT_URL ||
    'mqtt://broker.emqx.io:1883';

  const telemetryTopic =
    process.env.MQTT_TOPIC_TELEMETRY || 'motor/bomba-01-johan/telemetria';
  const statusTopic =
    process.env.MQTT_TOPIC_STATUS || 'motor/bomba-01-johan/estado';

  mqttClient = mqtt.connect(brokerUrl);

  mqttClient.on('connect', () => {
    isConnected = true;
    console.log(`✅ MQTT conectado al broker (${brokerUrl})`);

    mqttClient.subscribe([telemetryTopic, statusTopic], (err) => {
      if (err) {
        console.error('❌ Error al suscribirse a los temas MQTT:', err.message);
        return;
      }
      console.log(`📡 Escuchando temas: ${telemetryTopic} y ${statusTopic}`);
    });
  });

  mqttClient.on('message', async (topic, messageBuffer) => {
    try {
      const rawText = messageBuffer.toString().trim();
      const parts = topic.split('/');
      const deviceIdFromTopic = parts[1];

      if (topic.endsWith('/telemetria')) {
        const payload = JSON.parse(rawText);
        const saved = await saveTelemetryReading(payload);
        console.log(
          `📥 [${saved.deviceId}] Guardada -> I:${payload.readings.current}A | Vib:${payload.readings.vibration}g | T:${payload.readings.temperature}°C`
        );
      } else if (topic.endsWith('/estado')) {
        let payload;
        try {
          const parsed = JSON.parse(rawText);
          payload =
            parsed && typeof parsed === 'object'
              ? parsed
              : { deviceId: deviceIdFromTopic, status: String(parsed) };
        } catch {
          payload = { deviceId: deviceIdFromTopic, status: rawText };
        }

        const deviceId = payload.deviceId || deviceIdFromTopic;
        updateDeviceStatus(deviceId, payload);
        console.log(`🔔 [${deviceId}] Estado actualizado: ${payload.status}`);
      }
    } catch (error) {
      console.error(`⚠️ Mensaje descartado en "${topic}":`, error.message);
    }
  });

  mqttClient.on('error', (error) => {
    isConnected = false;
    console.error('❌ Error en cliente MQTT:', error.message);
  });

  mqttClient.on('close', () => {
    isConnected = false;
    console.log('⚠️ Conexión MQTT cerrada');
  });

  return mqttClient;
}

export function publishPumpCommand(power) {
  if (!mqttClient || !isConnected) {
    throw new Error('El broker MQTT no está conectado');
  }
  const commandTopic =
    process.env.MQTT_TOPIC_COMMAND || 'motor/bomba-01-johan/comando';
  const pct = Math.max(0, Math.min(100, Number(power) || 0));

  mqttClient.publish(commandTopic, String(pct));
  console.log(`🎛️ Comando enviado a ${commandTopic}: ${pct}%`);
  return pct;
}

export function getMqttStatus() {
  return isConnected ? 'connected' : 'disconnected';
}