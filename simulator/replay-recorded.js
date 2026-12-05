import 'dotenv/config';
import fs from 'fs';
import mqtt from 'mqtt';

const filePath = process.argv[2] || 'simulator/recorded-run-sample.json';
const rec = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
const deviceId = rec.deviceId || 'bomba-01';
const runId = `${rec.runId}-${Date.now()}`;
const client = mqtt.connect(process.env.MQTT_URL || 'mqtt://127.0.0.1:1883', {
  will: {
    topic: `motor/${deviceId}/estado`,
    payload: JSON.stringify({ deviceId, status: 'offline', source: 'recorded', timestamp: new Date().toISOString() }),
    qos: 1,
    retain: true,
  },
});

client.on('connect', () => {
  console.log(`📼 Reproduciendo ${filePath} -> ${runId}`);
  client.publish(`motor/${deviceId}/estado`, JSON.stringify({ deviceId, status: 'online', source: 'recorded', timestamp: new Date().toISOString() }), { qos: 1, retain: true });
  let i = 0;
  const t = setInterval(() => {
    if (i >= rec.samples.length) {
      clearInterval(t);
      console.log('✅ Fin de reproducción grabada.');
      client.publish(`motor/${deviceId}/estado`, JSON.stringify({ deviceId, status: 'offline', source: 'recorded', timestamp: new Date().toISOString() }), { qos: 1, retain: true }, () => client.end());
      return;
    }
    const s = rec.samples[i++];
    client.publish(`motor/${deviceId}/telemetria`, JSON.stringify({
      deviceId, runId, timestamp: new Date().toISOString(),
      readings: s, units: { current: 'A', vibration: 'g', temperature: 'C' },
      meta: { source: 'recorded', file: filePath },
    }));
    console.log(`📼 [#${i}/${rec.samples.length}] I:${s.current}A | Vib:${s.vibration}g | T:${s.temperature}°C`);
  }, rec.intervalMs || 1200);
});
