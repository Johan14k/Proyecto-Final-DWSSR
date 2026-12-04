import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { connectMqtt, getMqttStatus } from './config/mqtt.js';
import {
  

  getLatestMeasurements,
  getDevicesStatus,
  getLatestAnomalies,
} from './modules/telemetry/telemetry.service.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

const __dirname = path.dirname(fileURLToPath(import.meta.url));
app.use(express.static(path.join(__dirname, '../client/dist')));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    mqtt: typeof getMqttStatus === 'function' ? getMqttStatus() : undefined,
  });
});

// Aquí van tus demás rutas (mediciones, dispositivos, anomalías, etc.)
app.get('/api/measurements', async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 20;
    const measurements = await getLatestMeasurements(limit);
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
    const limit = Number(req.query.limit) || 20;
    const anomalies = await getLatestAnomalies(limit);
    res.json({ ok: true, count: anomalies.length, data: anomalies });
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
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