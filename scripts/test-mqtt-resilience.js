// Pruebas de resiliencia MQTT (adaptadas de la rama dev). Con el backend corriendo:
//   npm run test:mqtt
// 1) JSON malformado            -> se descarta y se cuenta
// 2) Campos faltantes / texto    -> se descarta y se cuenta
// 3) Valor fuera de rango físico -> se descarta y se cuenta
// 4) Corte abrupto de un cliente -> el broker publica su Last Will "offline"
// 5) Cliente sin contraseña      -> el broker lo rechaza
import 'dotenv/config';
import mqtt from 'mqtt';

const URL = process.env.MQTT_BROKER_URL || 'mqtt://127.0.0.1:1883';
const AUTH = { username: process.env.MQTT_USERNAME, password: process.env.MQTT_PASSWORD };
const API = `http://localhost:${process.env.PORT || 3000}`;
const DEVICE = 'prueba-resiliencia';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const health = () => fetch(`${API}/api/health`).then((r) => r.json());
const connect = (opts = {}) =>
  new Promise((resolve, reject) => {
    const c = mqtt.connect(URL, { reconnectPeriod: 0, connectTimeout: 4000, ...opts });
    c.once('connect', () => resolve(c));
    c.once('error', (e) => {
      c.end(true);
      reject(e);
    });
  });

let ok = true;
const check = (cond, msg) => {
  console.log(`${cond ? '✅' : '❌'} ${msg}`);
  if (!cond) ok = false;
};

const before = await health();
const c = await connect(AUTH);
const topic = `motor/${DEVICE}/telemetria`;

c.publish(topic, '{json_corrupto');
c.publish(topic, JSON.stringify({ deviceId: DEVICE, readings: { current: 'mal' } }));
c.publish(topic, JSON.stringify({ deviceId: DEVICE, runId: 'r', readings: { temperature: 900 } }));
await sleep(1000);
const after = await health();
check(after.ingest.discarded - before.ingest.discarded === 3, `3 mensajes inválidos descartados (último: ${after.ingest.lastError})`);
check(after.ok && after.mqtt === 'connected', 'El backend sigue en pie y conectado tras los mensajes inválidos');

const lwt = await connect({
  ...AUTH,
  keepalive: 2,
  will: { topic: `motor/${DEVICE}/estado`, payload: JSON.stringify({ deviceId: DEVICE, status: 'offline', source: 'simulator' }), qos: 1, retain: false },
});
lwt.publish(`motor/${DEVICE}/estado`, JSON.stringify({ deviceId: DEVICE, status: 'online', source: 'simulator' }), { qos: 1 });
await sleep(800);
lwt.stream.destroy(); // corte sin despedirse, como si se desconectara el ESP32
await sleep(5000);
const devices = await fetch(`${API}/api/devices`).then((r) => r.json());
const dev = devices.data.find((d) => d.deviceId === DEVICE);
check(dev?.status === 'offline', `Last Will recibido: el dispositivo quedó "${dev?.status}"`);

try {
  const anon = await connect({});
  anon.end(true);
  check(false, 'El broker aceptó un cliente SIN contraseña (revisa allow_anonymous false)');
} catch (e) {
  check(true, `El broker rechaza clientes sin contraseña (${e.message})`);
}

c.end();
console.log(ok ? '\nTodas las pruebas pasaron.' : '\nAlguna prueba falló.');
process.exit(ok ? 0 : 1);
