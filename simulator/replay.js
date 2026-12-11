// Plan B de la demostración: reproduce una corrida grabada por MQTT.
// Los mensajes salen con source "replay" y un runId que empieza con "replay-",
// así el panel los muestra claramente como REPRODUCCIÓN, no como datos en vivo.
//
//   node simulator/replay.js --file data/runs/run-xxxx.json [--speed 2] [--loop]
import 'dotenv/config';
import fs from 'fs';
import mqtt from 'mqtt';
import { parseArgs } from '../scripts/lib/data.js';

const args = parseArgs();
if (!args.file) {
  console.log('Uso: node simulator/replay.js --file data/runs/<corrida>.json [--speed 1] [--loop]');
  process.exit(1);
}

const json = JSON.parse(fs.readFileSync(args.file, 'utf8'));
const samples = Array.isArray(json) ? json : json.samples;
const deviceId = json.deviceId || samples[0]?.deviceId || 'bomba-01';
const speed = Number(args.speed) || 1;
const TELEMETRY_TOPIC = `motor/${deviceId}/telemetria`;
const STATUS_TOPIC = `motor/${deviceId}/estado`;

const client = mqtt.connect(process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883', {
  username: process.env.MQTT_USERNAME || undefined,
  password: process.env.MQTT_PASSWORD || undefined,
});

const status = (s) => JSON.stringify({ deviceId, status: s, source: 'replay', timestamp: new Date().toISOString() });

async function playOnce() {
  const runId = `replay-${json.runId || 'corrida'}-${Date.now()}`;
  console.log(`▶ Reproduciendo ${samples.length} lecturas de ${json.runId} como ${runId} (x${speed})`);
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const readings = { ...s.readings };
    for (const k of s.missing || []) readings[k] = null;
    client.publish(
      TELEMETRY_TOPIC,
      JSON.stringify({
        deviceId,
        runId,
        timestamp: new Date().toISOString(),
        readings,
        units: s.units,
        meta: { source: 'replay', samplingHz: s.samplingHz, pumpPower: s.pumpPower, condition: s.condition, originalTimestamp: s.timestamp },
      })
    );
    const next = samples[i + 1];
    const gap = next ? Date.parse(next.timestamp) - Date.parse(s.timestamp) : 1000;
    await new Promise((r) => setTimeout(r, Math.max(50, Math.min(gap, 10000)) / speed));
  }
}

client.on('connect', async () => {
  client.publish(STATUS_TOPIC, status('online'), { retain: true });
  do {
    await playOnce();
  } while (args.loop);
  client.publish(STATUS_TOPIC, status('offline'), { retain: true }, () => client.end(false, () => process.exit(0)));
});

client.on('error', (e) => console.error('❌ MQTT:', e.message));
