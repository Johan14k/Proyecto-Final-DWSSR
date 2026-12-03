import Measurement from './measurement.model.js';
import AnomalyEvent from './anomalyEvent.model.js';
import { detectStatisticalAnomaly } from './anomaly.detector.js';

const deviceStatusMap = new Map();

export function validateTelemetryPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('El mensaje de telemetría no es un objeto JSON válido');
  }

  const { deviceId, runId, readings } = payload;

  if (!deviceId || typeof deviceId !== 'string') {
    throw new Error('Falta el campo obligatorio deviceId');
  }

  if (!runId || typeof runId !== 'string') {
    throw new Error('Falta el campo obligatorio runId');
  }

  if (!readings || typeof readings !== 'object') {
    throw new Error('Falta el objeto readings con las mediciones');
  }

  const requiredVars = ['current', 'vibration', 'temperature'];
  for (const key of requiredVars) {
    if (typeof readings[key] !== 'number' || Number.isNaN(readings[key])) {
      throw new Error(`La lectura "${key}" debe ser un número válido`);
    }
  }
}

export async function saveTelemetryReading(payload) {
  validateTelemetryPayload(payload);

  const timestamp = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const readings = {
    current: payload.readings.current,
    vibration: payload.readings.vibration,
    temperature: payload.readings.temperature,
  };
  const units = {
    current: payload.units?.current || 'A',
    vibration: payload.units?.vibration || 'g',
    temperature: payload.units?.temperature || 'C',
  };

  // Últimas 20 lecturas normales de esta corrida para construir la línea base
  const recentNormalHistory = await Measurement.find({
    deviceId: payload.deviceId,
    runId: payload.runId,
    'analysis.isAnomaly': false,
  })
    .sort({ timestamp: -1 })
    .limit(20)
    .lean();

  const detection = detectStatisticalAnomaly(readings, recentNormalHistory);

  const measurement = await Measurement.create({
    deviceId: payload.deviceId,
    runId: payload.runId,
    timestamp,
    readings,
    units,
    source: payload.meta?.source || 'simulator',
    analysis: {
      algorithm: detection.algorithm,
      config: detection.config,
      isAnomaly: detection.isAnomaly,
      score: detection.score,
      label: detection.isAnomaly ? 'anomaly' : 'normal',
    },
  });

  if (detection.isAnomaly) {
    await AnomalyEvent.create({
      deviceId: payload.deviceId,
      runId: payload.runId,
      timestamp,
      measurementId: measurement._id,
      readings,
      units,
      algorithm: detection.algorithm,
      algorithmConfig: detection.config,
      result: {
        severity: detection.severity || 'critical',
        score: detection.score,
        affectedVariables: detection.affectedVariables,
        reason: detection.reason,
      },
    });

    console.warn(
      `🚨 ANOMALÍA [${detection.severity}] en ${payload.deviceId} | score=${detection.score} | ${detection.reason}`
    );
  }

  return measurement;
}

export function updateDeviceStatus(deviceId, payload) {
  deviceStatusMap.set(deviceId, {
    deviceId,
    status: payload.status || 'unknown',
    source: payload.source || 'simulator',
    timestamp: payload.timestamp || new Date().toISOString(),
  });
}

export function getDevicesStatus() {
  return Array.from(deviceStatusMap.values());
}

export async function getLatestMeasurements(limit = 20) {
  return Measurement.find().sort({ timestamp: -1 }).limit(limit).lean();
}

export async function getLatestAnomalies(limit = 20) {
  return AnomalyEvent.find().sort({ timestamp: -1 }).limit(limit).lean();
}