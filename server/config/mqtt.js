import mqtt from 'mqtt';
import {
  saveTelemetryReading,
  updateDeviceStatus,
} from '../modules/telemetry/telemetry.service.js';

let mqttClient = null;
let isConnected = false;

export function connectMqtt() {
  const brokerUrl = process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883';
  const telemetryTopic =
    process.env.MQTT_TOPIC_TELEMETRY || 'motor/+/telemetria';
  const statusTopic = process.env.MQTT_TOPIC_STATUS || 'motor/+/estado';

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
      const payload = JSON.parse(messageBuffer.toString());
      const parts = topic.split('/');
      const deviceIdFromTopic = parts[1];

      if (topic.endsWith('/telemetria')) {
        const saved = await saveTelemetryReading(payload);
        console.log(
  `📥 [${saved.deviceId}] Guardada -> I:${payload.readings.current}A | Vib:${payload.readings.vibration}g | T:${payload.readings.temperature}°C`
);
      } else if (topic.endsWith('/estado')) {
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

export function getMqttStatus() {
  return isConnected ? 'connected' : 'disconnected';
}