import 'dotenv/config';
import mqtt from 'mqtt';

const url = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const c = mqtt.connect(url);
  await new Promise((res, rej) => { c.once('connect', res); c.once('error', rej); });
  console.log('1) [T-MQTT-04] JSON malformado...');
  c.publish('motor/bomba-01/telemetria', '{json_corrupto');
  await sleep(600);
  console.log('2) [T-MQTT-05] Campos faltantes / NaN...');
  c.publish('motor/bomba-01/telemetria', JSON.stringify({ deviceId: 'bomba-01', readings: { current: 'bad', vibration: null, temperature: 35 } }));
  await sleep(600);
  c.end();

  console.log('3) [T-MQTT-02] Corte abrupto con LWT...');
  const lwt = mqtt.connect(url, {
    clientId: `lwt-${Date.now()}`,
    keepalive: 2,
    will: {
      topic: 'motor/bomba-01/estado',
      payload: JSON.stringify({ deviceId: 'bomba-01', status: 'offline', source: 'lwt-test', timestamp: new Date().toISOString() }),
      qos: 1, retain: true,
    },
  });
  await new Promise((res, rej) => { lwt.once('connect', res); lwt.once('error', rej); });
  lwt.publish('motor/bomba-01/estado', JSON.stringify({ deviceId: 'bomba-01', status: 'online', source: 'lwt-test', timestamp: new Date().toISOString() }), { qos: 1, retain: true });
  await sleep(800);
  lwt.stream.destroy();
  await sleep(1200);
  const health = await fetch('http://localhost:3000/api/health').then((r) => r.json());
  console.log('🩺 Express tras pruebas:', health);
  process.exit(0);
}
main();
