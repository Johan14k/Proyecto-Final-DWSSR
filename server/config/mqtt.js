import mqtt from 'mqtt';
import {
  saveTelemetryReading,
  updateDeviceStatus,
  recordDiscarded,
} from '../modules/telemetry/telemetry.service.js';

let mqttClient = null;
let isConnected = false;

function commandTopic(deviceId) {
  const template = process.env.MQTT_TOPIC_COMMAND || 'motor/{id}/comando';
  return template.replace('{id}', deviceId);
}

export function connectMqtt() {
  const brokerUrl = process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883';
  const telemetryTopic = process.env.MQTT_TOPIC_TELEMETRY || 'motor/+/telemetria';
  const statusTopic = process.env.MQTT_TOPIC_STATUS || 'motor/+/estado';

  mqttClient = mqtt.connect(brokerUrl, {
    clientId: `dwssr-backend-${Math.random().toString(16).slice(2, 8)}`,
    username: process.env.MQTT_USERNAME || undefined,
    password: process.env.MQTT_PASSWORD || undefined,
    reconnectPeriod: 3000, // reintenta solo si se cae el broker
    connectTimeout: 10000,
  });

  mqttClient.on('connect', () => {
    isConnected = true;
    console.log(`✅ MQTT conectado al broker (${brokerUrl})`);
    mqttClient.subscribe([telemetryTopic, statusTopic], { qos: 1 }, (err) => {
      if (err) {
        console.error('❌ Error al suscribirse a los temas MQTT:', err.message);
        return;
      }
      console.log(`📡 Escuchando temas: ${telemetryTopic} y ${statusTopic}`);
    });
  });

  mqttClient.on('message', async (topic, messageBuffer) => {
    let payload;
    try {
      payload = JSON.parse(messageBuffer.toString());
    } catch {
      recordDiscarded(topic, new Error('JSON inválido'));
      console.error(`⚠️ Mensaje descartado en "${topic}": JSON inválido`);
      return;
    }

    try {
      const deviceIdFromTopic = topic.split('/')[1];
      if (topic.endsWith('/telemetria')) {
        const { measurement } = await saveTelemetryReading(payload);
        const r = measurement.readings;
        const fmt = (v, u) => (typeof v === 'number' ? `${v}${u}` : '--');
        console.log(
          `📥 [${measurement.deviceId}|${measurement.source}] I:${fmt(r.current, 'A')} | Vib:${fmt(r.vibration, 'g')} | T:${fmt(r.temperature, '°C')} | Q:${fmt(r.flow, 'L/min')}`
        );
      } else if (topic.endsWith('/estado')) {
        const dev = updateDeviceStatus(deviceIdFromTopic, payload);
        console.log(`🔔 [${dev.deviceId}] Estado: ${dev.status}`);
      }
    } catch (error) {
      recordDiscarded(topic, error);
      console.error(`⚠️ Mensaje descartado en "${topic}":`, error.message);
    }
  });

  mqttClient.on('reconnect', () => console.log('🔄 Reintentando conexión MQTT...'));

  mqttClient.on('error', (error) => {
    isConnected = false;
    console.error('❌ Error en cliente MQTT:', error.message);
  });

  mqttClient.on('close', () => {
    if (isConnected) console.log('⚠️ Conexión MQTT cerrada');
    isConnected = false;
  });

  return mqttClient;
}

export function publishCommand(deviceId, command) {
  return new Promise((resolve, reject) => {
    if (!mqttClient || !isConnected) {
      reject(new Error('El backend no está conectado al broker MQTT'));
      return;
    }
    const topic = commandTopic(deviceId);
    mqttClient.publish(topic, JSON.stringify(command), { qos: 1 }, (err) => {
      if (err) reject(err);
      else resolve({ topic, command });
    });
  });
}

export function getMqttStatus() {
  return isConnected ? 'connected' : 'disconnected';
}
