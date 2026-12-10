import mongoose from 'mongoose';
import { EXPERIMENT_CONDITIONS, SOURCES } from './variables.js';

const detectorResultSchema = new mongoose.Schema(
  {
    algorithm: { type: String, required: true },
    config: { type: mongoose.Schema.Types.Mixed, default: {} },
    isAnomaly: { type: Boolean, default: false },
    severity: { type: String, enum: ['warning', 'critical'], default: null },
    score: { type: Number, default: 0 },
    affectedVariables: { type: [String], default: [] },
    warmingUp: { type: Boolean, default: false },
    reason: { type: String, default: '' },
  },
  { _id: false }
);

const measurementSchema = new mongoose.Schema(
  {
    deviceId: { type: String, required: true, trim: true, index: true },
    runId: { type: String, required: true, trim: true, index: true },
    // Hora de la lectura (del dispositivo si trae reloj válido; si no, hora de llegada)
    timestamp: { type: Date, required: true, index: true },
    timeSource: { type: String, enum: ['device', 'server'], default: 'device' },
    receivedAt: { type: Date, default: Date.now },

    // Solo valores medidos. Los sensores que fallaron van en "missing".
    readings: { type: Map, of: Number, required: true },
    units: { type: Map, of: String, required: true },
    missing: { type: [String], default: [] },

    source: { type: String, enum: SOURCES, default: 'simulator' },
    pumpPower: { type: Number, min: 0, max: 100, default: null },
    samplingHz: { type: Number, default: null },

    // Etiqueta experimental (verdad de referencia para evaluar)
    condition: { type: String, enum: EXPERIMENT_CONDITIONS, default: 'unlabeled', index: true },

    // Resultado del detector principal (compatibilidad con el panel)
    analysis: {
      algorithm: { type: String, default: 'none' },
      config: { type: mongoose.Schema.Types.Mixed, default: {} },
      isAnomaly: { type: Boolean, default: false },
      score: { type: Number, default: 0 },
      label: { type: String, enum: ['normal', 'warning', 'anomaly'], default: 'normal' },
    },

    // Resultado de todos los detectores sobre la misma lectura (para comparar)
    detectors: { type: [detectorResultSchema], default: [] },
  },
  { timestamps: true }
);

measurementSchema.index({ deviceId: 1, runId: 1, timestamp: -1 });

const Measurement = mongoose.model('Measurement', measurementSchema);

export default Measurement;
