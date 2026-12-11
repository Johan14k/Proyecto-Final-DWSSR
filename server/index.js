import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { connectMqtt, getMqttStatus, publishCommand } from './config/mqtt.js';
import { DETECTORS_CONFIG } from './config/detectors.config.js';
import { sseHandler, sseClientCount } from './realtime/sse.js';
import { EXPERIMENT_CONDITIONS } from './modules/telemetry/variables.js';
import {
  getLatestMeasurements,
  getDevicesStatus,
  getLatestAnomalies,
  getRunsSummary,
  getIngestStats,
  startDeviceWatchdog,
} from './modules/telemetry/telemetry.service.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, '../client/dist')));

// ---------- Estado del sistema ----------
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    mqtt: getMqttStatus(),
    sseClients: sseClientCount(),
    ingest: getIngestStats(),
  });
});

// Tiempo real: el navegador se suscribe aquí (Server-Sent Events)
app.get('/api/stream', sseHandler);

// ---------- Consultas ----------
app.get('/api/measurements', async (req, res) => {
  const { limit, ...query } = req.query;
  const data = await getLatestMeasurements(limit, query);
  res.json({ ok: true, count: data.length, data });
});

app.get('/api/anomalies', async (req, res) => {
  const { limit, ...query } = req.query;
  const data = await getLatestAnomalies(limit, query);
  res.json({ ok: true, count: data.length, data });
});

app.get('/api/runs', async (req, res) => {
  const data = await getRunsSummary();
  res.json({ ok: true, count: data.length, data });
});

app.get('/api/devices', (req, res) => {
  const devices = getDevicesStatus();
  res.json({ ok: true, count: devices.length, data: devices });
});

app.get('/api/detectors', (req, res) => {
  res.json({ ok: true, data: DETECTORS_CONFIG });
});

// ---------- Control del dispositivo (MQTT motor/{id}/comando) ----------
app.post('/api/devices/:id/pump', async (req, res) => {
  const power = Number(req.body?.power);
  if (!Number.isFinite(power) || power < 0 || power > 100) {
    return res.status(400).json({ ok: false, error: 'power debe ser un número entre 0 y 100' });
  }
  const sent = await publishCommand(req.params.id, { cmd: 'pump', power: Math.round(power) });
  res.json({ ok: true, sent });
});

// Inicia una corrida experimental nueva con su etiqueta (normal / anomalía inducida)
app.post('/api/devices/:id/run', async (req, res) => {
  const condition = req.body?.condition || 'normal';
  if (!EXPERIMENT_CONDITIONS.includes(condition)) {
    return res.status(400).json({ ok: false, error: `condition debe ser una de: ${EXPERIMENT_CONDITIONS.join(', ')}` });
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  const runId = (req.body?.runId || `run-${stamp}`).toString().slice(0, 60);
  const sent = await publishCommand(req.params.id, { cmd: 'run', runId, condition });
  res.json({ ok: true, runId, condition, sent });
});

// Cambia solo la etiqueta dentro de la misma corrida (ej. empieza la anomalía inducida)
app.post('/api/devices/:id/condition', async (req, res) => {
  const condition = req.body?.condition;
  if (!EXPERIMENT_CONDITIONS.includes(condition)) {
    return res.status(400).json({ ok: false, error: `condition debe ser una de: ${EXPERIMENT_CONDITIONS.join(', ')}` });
  }
  const sent = await publishCommand(req.params.id, { cmd: 'label', condition });
  res.json({ ok: true, sent });
});

// Express 5 manda aquí los errores de las rutas async
app.use('/api', (err, req, res, next) => {
  console.error('❌ Error en API:', err.message);
  res.status(500).json({ ok: false, error: err.message });
});

async function shutdown(signal) {
  console.log(`\nRecibida señal ${signal}, cerrando conexiones...`);
  try {
    await disconnectDatabase();
    console.log('✅ Conexión a MongoDB cerrada limpiamente');
    process.exit(0);
  } catch (err) {
    console.error('❌ Error al cerrar MongoDB:', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function startServer() {
  try {
    await connectDatabase();
    connectMqtt();
    startDeviceWatchdog();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('❌ Error al iniciar el servidor:', error.message);
    process.exit(1);
  }
}

startServer();
