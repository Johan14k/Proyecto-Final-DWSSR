// Simulador de bomba-01. Publica igual que el ESP32 y obedece los mismos comandos
// (pump, run, label), así se puede probar todo el sistema sin hardware.
//
//   node simulator/motor-simulator.js
//
// Cuando la etiqueta es "induced_anomaly" simula una obstrucción parcial:
// baja el caudal, sube la corriente y la vibración.
import 'dotenv/config';
import mqtt from 'mqtt';

const BROKER_URL = process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883';
const DEVICE_ID = 'bomba-01';
const TELEMETRY_TOPIC = `motor/${DEVICE_ID}/telemetria`;
const STATUS_TOPIC = `motor/${DEVICE_ID}/estado`;
const COMMAND_TOPIC = `motor/${DEVICE_ID}/comando`;
const INTERVAL_MS = 1000;

let runId = `run-sim-${Date.now()}`;
let condition = 'unlabeled';
let pumpPower = 0;
let temperature = 24;
let totalLiters = 0;

const gauss = () => {
  // ruido normal (Box-Muller)
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const round = (x, d) => Number(x.toFixed(d));

function simulate() {
  const p = pumpPower / 100;
  const anomaly = condition === 'induced_anomaly' && p > 0;
  const clog = anomaly ? 0.55 : 1; // obstrucción: 45 % menos caudal

  const flow = Math.max(0, p * 9 * clog + gauss() * 0.25 * (p > 0 ? 1 : 0.2));
  const current = Math.max(0, 0.02 + p * 0.9 * (anomaly ? 1.35 : 1) + gauss() * 0.02);
  const vibration = Math.max(0, 0.01 + p * 0.03 * (anomaly ? 2.2 : 1) + Math.abs(gauss()) * 0.004);
  temperature += ((24 + p * 6 * (anomaly ? 1.5 : 1)) - temperature) * 0.02 + gauss() * 0.03;
  totalLiters += flow / 60;

  return {
    current: round(current, 3),
    vibration: round(vibration, 4),
    temperature: round(temperature, 2),
    flow: round(flow, 2),
  };
}

const status = (s) =>
  JSON.stringify({ deviceId: DEVICE_ID, status: s, source: 'simulator', pumpPower, runId, timestamp: new Date().toISOString() });

const client = mqtt.connect(BROKER_URL, {
  username: process.env.MQTT_USERNAME || undefined,
  password: process.env.MQTT_PASSWORD || undefined,
  reconnectPeriod: 3000,
  will: { topic: STATUS_TOPIC, payload: status('offline'), qos: 1, retain: true },
});

let timer = null;

client.on('connect', () => {
  console.log(`🔧 Simulador conectado al broker (${BROKER_URL})`);
  client.subscribe(COMMAND_TOPIC, { qos: 1 });
  client.publish(STATUS_TOPIC, status('online'), { retain: true });
  console.log(`🆔 Corrida: ${runId} · comandos en ${COMMAND_TOPIC}`);

  if (timer) return;
  timer = setInterval(() => {
    const readings = simulate();
    const payload = {
      deviceId: DEVICE_ID,
      runId,
      timestamp: new Date().toISOString(),
      readings,
      units: { current: 'A', vibration: 'g', temperature: 'C', flow: 'L/min' },
      meta: { source: 'simulator', samplingHz: 1, pumpPower, condition, totalLiters: round(totalLiters, 3) },
    };
    client.publish(TELEMETRY_TOPIC, JSON.stringify(payload));
    console.log(
      `📤 [${condition}] P:${pumpPower}% I:${readings.current}A Vib:${readings.vibration}g T:${readings.temperature}°C Q:${readings.flow}L/min`
    );
  }, INTERVAL_MS);
});

client.on('message', (topic, buf) => {
  let cmd;
  try {
    cmd = JSON.parse(buf.toString());
  } catch {
    return;
  }
  if (cmd.cmd === 'pump' && typeof cmd.power === 'number') {
    pumpPower = Math.max(0, Math.min(100, Math.round(cmd.power)));
    console.log(`⚙️  Bomba -> ${pumpPower}%`);
  } else if (cmd.cmd === 'run') {
    runId = cmd.runId || `run-sim-${Date.now()}`;
    condition = cmd.condition || 'normal';
    totalLiters = 0;
    console.log(`🆕 Corrida ${runId} (${condition})`);
  } else if (cmd.cmd === 'label' && cmd.condition) {
    condition = cmd.condition;
    console.log(`🏷️  Etiqueta -> ${condition}`);
  }
  client.publish(STATUS_TOPIC, status('online'), { retain: true });
});

client.on('error', (error) => console.error('❌ Error en el simulador MQTT:', error.message));

process.on('SIGINT', () => {
  console.log('\n🛑 Deteniendo simulador...');
  if (timer) clearInterval(timer);
  client.publish(STATUS_TOPIC, status('offline'), { retain: true }, () => {
    client.end(false, () => process.exit(0));
  });
});
