import Measurement from './measurement.model.js';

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

  const measurement = await Measurement.create({
    deviceId: payload.deviceId,
    runId: payload.runId,
    timestamp: payload.timestamp ? new Date(payload.timestamp) : new Date(),
    readings: {
      current: payload.readings.current,
      vibration: payload.readings.vibration,
      temperature: payload.readings.temperature,
    },
    units: {
      current: payload.units?.current || 'A',
      vibration: payload.units?.vibration || 'g',
      temperature: payload.units?.temperature || 'C',
    },
    source: payload.meta?.source || 'simulator',
    analysis: {
      algorithm: 'threshold',
      config: {},
      isAnomaly: false,
      score: 0,
      label: 'normal',
    },
  });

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