import 'dotenv/config';
import mqtt from 'mqtt';

const BROKER_URL = process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883';
const DEVICE_ID = 'bomba-01';
const RUN_ID = `run-sim-${Date.now()}`;
const TELEMETRY_TOPIC = `motor/${DEVICE_ID}/telemetria`;
const STATUS_TOPIC = `motor/${DEVICE_ID}/estado`;
const INTERVAL_MS = 2000;

function randomBetween(min, max) {
  return Number((min + Math.random() * (max - min)).toFixed(2));
}

const client = mqtt.connect(BROKER_URL, {
  will: {
    topic: STATUS_TOPIC,
    payload: JSON.stringify({
      deviceId: DEVICE_ID,
      status: 'offline',
      source: 'simulator',
      timestamp: new Date().toISOString(),
    }),
    qos: 1,
    retain: true,
  },
});

let sampleCount = 0;
let timer = null;

client.on('connect', () => {
  console.log(`🔧 Simulador conectado al broker (${BROKER_URL})`);
  console.log(`🆔 Corrida activa: ${RUN_ID}`);

  const onlinePayload = {
    deviceId: DEVICE_ID,
    status: 'online',
    source: 'simulator',
    timestamp: new Date().toISOString(),
  };

  client.publish(STATUS_TOPIC, JSON.stringify(onlinePayload), { retain: true });
  console.log(`🟢 Estado publicado en ${STATUS_TOPIC}: online`);

  timer = setInterval(() => {
    sampleCount += 1;
    const isSpike = sampleCount % 6 === 0;

    const readings = isSpike
      ? {
          current: randomBetween(2.7, 3.3),
          vibration: randomBetween(1.1, 1.5),
          temperature: randomBetween(46.0, 52.0),
        }
      : {
          current: randomBetween(1.3, 1.65),
          vibration: randomBetween(0.25, 0.45),
          temperature: randomBetween(33.0, 36.5),
        };

    const telemetryPayload = {
      deviceId: DEVICE_ID,
      runId: RUN_ID,
      timestamp: new Date().toISOString(),
      readings,
      units: {
        current: 'A',
        vibration: 'g',
        temperature: 'C',
      },
      meta: {
        source: 'simulator',
      },
    };

    client.publish(TELEMETRY_TOPIC, JSON.stringify(telemetryPayload));

    const tag = isSpike ? '⚠️ PICO SIMULADO' : '📤 Normal';
    console.log(
      `${tag} #${sampleCount} -> I:${readings.current}A | Vib:${readings.vibration}g | T:${readings.temperature}°C`
    );
  }, INTERVAL_MS);
});

client.on('error', (error) => {
  console.error('❌ Error en el simulador MQTT:', error.message);
});

process.on('SIGINT', () => {
  console.log('\n🛑 Deteniendo simulador...');
  if (timer) clearInterval(timer);

  const offlinePayload = {
    deviceId: DEVICE_ID,
    status: 'offline',
    source: 'simulator',
    timestamp: new Date().toISOString(),
  };

  client.publish(STATUS_TOPIC, JSON.stringify(offlinePayload), { retain: true }, () => {
    client.end(false, () => {
      console.log('🔴 Estado publicado: offline. Simulador cerrado.');
      process.exit(0);
    });
  });
});