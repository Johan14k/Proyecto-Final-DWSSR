import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { connectMqtt, getMqttStatus, publishPumpCommand } from './config/mqtt.js';
import {
  telemetryEvents,
  getLatestMeasurements,
  getDevicesStatus,
  getLatestAnomalies,
  getLatestComparisons,
  getExperimentalRuns,
} from './modules/telemetry/telemetry.service.js';

const app = express();
const PORT = process.env.PORT || 3000;
const sseClients = new Set();

app.use(cors());
app.use(express.json());

const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, '../client/dist')));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    mqtt: typeof getMqttStatus === 'function' ? getMqttStatus() : undefined,
    sseClients: sseClients.size,
  });
});

app.post('/api/pump', (req, res) => {
  try {
    const { action, power } = req.body || {};
    let targetPower = 0;

    if (typeof power === 'number') {
      targetPower = power;
    } else if (action === 'on') {
      targetPower = 100; // Puedes bajarlo a 70 u 80 si la bomba salpica mucho
    } else if (action === 'off') {
      targetPower = 0;
    } else {
      return res.status(400).json({ ok: false, error: 'Envía action: "on" o "off"' });
    }

    const appliedPower = publishPumpCommand(targetPower);
    res.json({ ok: true, power: appliedPower, state: appliedPower > 0 ? 'on' : 'off' });
  } catch (error) {
    res.status(503).json({ ok: false, error: error.message });
  }
});

app.get('/api/telemetry/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const sendEvent = (eventName, data) => {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('connected', {
    devices: getDevicesStatus(),
    comparisons: getLatestComparisons(),
    timestamp: new Date().toISOString(),
  });

  const onTelemetry = (payload) => {
    let safePayload = payload;
    if (payload?.measurement) {
      const m = payload.measurement;
      const plain =
        typeof m.toObject === 'function' ? m.toObject({ flattenMaps: true }) : { ...m };
      if (plain.readings instanceof Map) plain.readings = Object.fromEntries(plain.readings);
      if (plain.units instanceof Map) plain.units = Object.fromEntries(plain.units);
      safePayload = { ...payload, measurement: plain };
    }
    sendEvent('telemetry', safePayload);
  };

  const onStatus = (payload) => sendEvent('status', payload);

  telemetryEvents.on('telemetry', onTelemetry);
  telemetryEvents.on('status', onStatus);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  const client = { res, cleanup };
  function cleanup() {
    clearInterval(heartbeat);
    telemetryEvents.off('telemetry', onTelemetry);
    telemetryEvents.off('status', onStatus);
    sseClients.delete(client);
  }

  sseClients.add(client);
  req.on('close', cleanup);
});

app.get('/api/measurements', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 20, 500);
    const filters = {
      deviceId: req.query.deviceId,
      runId: req.query.runId,
      source: req.query.source,
    };
    const measurements = await getLatestMeasurements(limit, filters);
    res.json({ ok: true, count: measurements.length, data: measurements });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.get('/api/devices', (req, res) => {
  const devices = getDevicesStatus();
  res.json({ ok: true, count: devices.length, data: devices });
});

app.get('/api/anomalies', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 20, 200);
    const filters = {
      deviceId: req.query.deviceId,
      runId: req.query.runId,
    };
    const anomalies = await getLatestAnomalies(limit, filters);
    res.json({ ok: true, count: anomalies.length, data: anomalies });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

app.get('/api/detection/comparison', (req, res) => {
  const comparisons = getLatestComparisons();
  res.json({ ok: true, count: comparisons.length, data: comparisons });
});

app.get('/api/runs', async (req, res) => {
  try {
    const runs = await getExperimentalRuns(req.query.deviceId);
    res.json({ ok: true, count: runs.length, data: runs });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

async function shutdown(signal) {
  console.log(`\nRecibida señal ${signal}, cerrando conexiones...`);
  for (const client of sseClients) {
    client.cleanup();
    client.res.end();
  }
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

    if (typeof connectMqtt === 'function') {
      await connectMqtt();
    }

    app.listen(PORT, () => {
      console.log(`🚀 Servidor corriendo en http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('❌ Error al iniciar el servidor:', error.message);
    process.exit(1);
  }
}

startServer();