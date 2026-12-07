import 'dotenv/config';
import mqtt from 'mqtt';

const brokerUrl =
  process.env.MQTT_BROKER_URL ||
  process.env.MQTT_URL ||
  'mqtt://broker.emqx.io:1883';

const defaultDeviceId = process.env.DEVICE_ID || 'bomba-01-johan';
const rawTelemetry =
  process.env.MQTT_TOPIC_TELEMETRY || `motor/${defaultDeviceId}/telemetria`;
const rawStatus =
  process.env.MQTT_TOPIC_STATUS || `motor/${defaultDeviceId}/estado`;
const rawCommand =
  process.env.MQTT_TOPIC_COMMAND || `motor/${defaultDeviceId}/comando`;

const telemetryTopic = rawTelemetry.includes('+')
  ? rawTelemetry.replace('+', defaultDeviceId)
  : rawTelemetry;
const statusTopic = rawStatus.includes('+')
  ? rawStatus.replace('+', defaultDeviceId)
  : rawStatus;
const commandTopic = rawCommand.includes('+')
  ? rawCommand.replace('+', defaultDeviceId)
  : rawCommand;

const deviceId = telemetryTopic.split('/')[1] || defaultDeviceId;
const runId = `run-sim-${Date.now()}`;

let pumpPower = 100;
let count = 0;

function randomInRange(min, max, decimals = 2) {
  return Number((Math.random() * (max - min) + min).toFixed(decimals));
}

const client = mqtt.connect(brokerUrl, {
  will: {
    topic: statusTopic,
    payload: JSON.stringify({ deviceId, status: 'offline', source: 'simulator' }),
    qos: 1,
    retain: true,
  },
});

client.on('connect', () => {
  console.log(`🔧 Simulador conectado al broker (${brokerUrl})`);
  console.log(`🆔 Dispositivo: ${deviceId} | Corrida: ${runId}`);

  client.publish(
    statusTopic,
    JSON.stringify({ deviceId, status: 'online', source: 'simulator' }),
    { qos: 1, retain: true }
  );

  client.subscribe(commandTopic, (err) => {
    if (!err) {
      console.log(`🎛️ Escuchando botones web en: ${commandTopic}`);
    }
  });
});

client.on('message', (topic, messageBuffer) => {
  if (topic !== commandTopic) return;

  const msg = messageBuffer.toString().trim().toUpperCase();
  if (msg === 'ON') {
    pumpPower = 100;
  } else if (msg === 'OFF') {
    pumpPower = 0;
  } else {
    const parsed = Number(msg);
    if (Number.isFinite(parsed)) {
      pumpPower = Math.max(0, Math.min(100, parsed));
    }
  }

  console.log(
    pumpPower > 0
      ? `▶️ Orden recibida desde la web: BOMBA ENCENDIDA (${pumpPower}%)`
      : `⏹️ Orden recibida desde la web: BOMBA APAGADA (0%)`
  );
});

const interval = setInterval(() => {
  if (!client.connected) return;
  count += 1;

  let current, vibration, temperature, flow;
  const isSpike = pumpPower > 0 && count % 6 === 0;

  if (pumpPower === 0) {
    current = randomInRange(0.02, 0.06);
    vibration = randomInRange(0.01, 0.03);
    temperature = randomInRange(25.5, 26.8);
    flow = 0.0;
  } else if (isSpike) {
    current = randomInRange(2.85, 3.3);
    vibration = randomInRange(1.15, 1.5);
    temperature = randomInRange(46.5, 51.5);
    flow = randomInRange(1.2, 2.0);
  } else {
    const factor = pumpPower / 100;
    current = Number((randomInRange(1.32, 1.62) * factor).toFixed(2));
    vibration = Number((randomInRange(0.28, 0.45) * factor).toFixed(2));
    temperature = randomInRange(33.2, 36.2);
    flow = Number((randomInRange(3.8, 4.6) * factor).toFixed(2));
  }

  const payload = {
    deviceId,
    runId,
    timestamp: new Date().toISOString(),
    readings: {
      current,
      vibration,
      temperature,
      flow,
      pwm: pumpPower,
    },
    units: {
      current: 'A',
      vibration: 'g',
      temperature: 'C',
      flow: 'L/min',
    },
    meta: { source: 'simulator' },
  };

  client.publish(telemetryTopic, JSON.stringify(payload));

  const tag =
    pumpPower === 0
      ? '⏸️ APAGADA'
      : isSpike
        ? '⚠️ PICO'
        : '📡 NORMAL';

  console.log(
    `${tag} #${count} -> PWM:${pumpPower}% | I:${current}A | Vib:${vibration}g | T:${temperature}°C | Flujo:${flow}L/min`
  );
}, 2000);

function shutdown() {
  clearInterval(interval);
  console.log('\n🛑 Deteniendo simulador...');
  client.publish(
    statusTopic,
    JSON.stringify({ deviceId, status: 'offline', source: 'simulator' }),
    { qos: 1, retain: true },
    () => {
      client.end(true, () => {
        console.log('🔴 Estado publicado: offline. Simulador cerrado.');
        process.exit(0);
      });
    }
  );
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);