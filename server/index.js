import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { connectDatabase } from './config/database.js';
import { connectMqtt, getMqttStatus } from './config/mqtt.js';
import {
  getLatestMeasurements,
  getDevicesStatus,
} from './modules/telemetry/telemetry.service.js';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    database:
      mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    mqtt: getMqttStatus(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/telemetry/latest', async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 20, 100);
    const measurements = await getLatestMeasurements(limit);
    res.json({ count: measurements.length, data: measurements });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/devices/status', (req, res) => {
  res.json({ data: getDevicesStatus() });
});

async function startServer() {
  try {
    await connectDatabase();
    connectMqtt();

    app.listen(PORT, () => {
      console.log(`🚀 Servidor Express corriendo en http://localhost:${PORT}`);
    });
  } catch (error) {
    console.error('❌ No se pudo iniciar el servidor:', error.message);
    process.exit(1);
  }
}

startServer();