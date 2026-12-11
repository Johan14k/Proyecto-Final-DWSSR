import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectThreshold } from '../server/modules/detection/threshold.detector.js';
import { detectWindowScore, median, medianAbsoluteDeviation } from '../server/modules/detection/zscore.detector.js';
import { runDetectorsOnSeries } from '../server/modules/detection/index.js';
import { evaluateAlgorithm, confusionMatrix, scores } from '../server/modules/detection/metrics.js';
import { normalizeTelemetryPayload } from '../server/modules/telemetry/telemetry.validation.js';
import { DETECTORS_CONFIG } from '../server/config/detectors.config.js';

test('umbral: detecta caudal bajo con bomba encendida y nada con bomba apagada', () => {
  const on = detectThreshold({ flow: 0.1, vibration: 0.05 }, DETECTORS_CONFIG.threshold, { pumpPower: 100 });
  assert.equal(on.isAnomaly, true);
  assert.deepEqual(on.affectedVariables, ['flow']);
  const off = detectThreshold({ flow: 0.1, vibration: 0.05 }, DETECTORS_CONFIG.threshold, { pumpPower: 0 });
  assert.equal(off.isAnomaly, false);
});

test('mediana y MAD', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(medianAbsoluteDeviation([1, 2, 3, 4, 100]), 1);
});

test('z-score: calienta y luego marca un pico', () => {
  const cfg = DETECTORS_CONFIG.zscore;
  const hist = Array.from({ length: 20 }, (_, i) => ({ vibration: 0.05 + (i % 3) * 0.002 }));
  assert.equal(detectWindowScore({ vibration: 0.05 }, hist.slice(0, 3), cfg).warmingUp, true);
  assert.equal(detectWindowScore({ vibration: 0.051 }, hist, cfg).isAnomaly, false);
  const spike = detectWindowScore({ vibration: 0.2 }, hist, cfg);
  assert.equal(spike.isAnomaly, true);
  assert.equal(spike.severity, 'critical');
});

test('serie + métricas: anomalía inducida detectada con latencia', () => {
  const t0 = Date.parse('2026-12-11T16:00:00Z');
  const series = [];
  for (let i = 0; i < 60; i++) {
    const anomalous = i >= 40 && i < 50;
    series.push({
      timestamp: new Date(t0 + i * 1000).toISOString(),
      pumpPower: 100,
      condition: anomalous ? 'induced_anomaly' : 'normal',
      readings: {
        flow: anomalous ? 4.5 : 9 + Math.sin(i) * 0.2,
        current: anomalous ? 1.2 : 0.9 + Math.cos(i) * 0.02,
        vibration: anomalous ? 0.08 : 0.04 + (i % 4) * 0.001,
      },
    });
  }
  const evaluated = runDetectorsOnSeries(series);
  const z = evaluateAlgorithm(evaluated, 'z-score');
  assert.equal(z.events, 1);
  assert.equal(z.eventsDetected, 1);
  assert.equal(z.latencies[0].latencySeconds, 0);
  assert.ok(z.matrix.tp >= 1);
  const th = evaluateAlgorithm(evaluated, 'threshold');
  assert.ok(th.matrix.tn > 0);
});

test('scores con matriz conocida', () => {
  const s = scores({ tp: 8, fp: 2, tn: 88, fn: 2 });
  assert.equal(s.precision, 0.8);
  assert.equal(s.recall, 0.8);
  assert.ok(Math.abs(s.f1 - 0.8) < 1e-9);
  assert.ok(Math.abs(s.falseAlarmRate - 2 / 90) < 1e-9);
  assert.deepEqual(confusionMatrix([{ condition: 'unlabeled', detectors: [] }], 'z-score'), { tp: 0, fp: 0, tn: 0, fn: 0 });
});

test('validación: null = sensor faltante, texto = error, hora inválida = hora del servidor', () => {
  const now = new Date('2026-12-11T16:00:00Z');
  const n = normalizeTelemetryPayload(
    { deviceId: 'bomba-01', runId: 'r1', timestamp: '1970-01-01T00:00:10Z', readings: { current: null, vibration: 0.04, temperature: 23.5, flow: 0 }, meta: { source: 'hardware', pumpPower: 0, condition: 'normal' } },
    now
  );
  assert.deepEqual(n.missing, ['current']);
  assert.equal(n.timeSource, 'server');
  assert.equal(n.source, 'hardware');
  assert.equal(n.units.flow, 'L/min');
  assert.throws(() => normalizeTelemetryPayload({ deviceId: 'b', runId: 'r', readings: { vibration: 'x' } }, now), /número o null/);
  assert.throws(() => normalizeTelemetryPayload({ deviceId: 'b', runId: 'r', readings: { current: null } }, now), /ninguna lectura/);
  assert.throws(() => normalizeTelemetryPayload({ deviceId: 'b', runId: 'r', readings: { temperature: 500 } }, now), /rango físico/);
});

test('la línea base no se congela: una variable que deriva lento no da falsas alarmas tras una anomalía en otra', () => {
  const t0 = Date.parse('2026-12-11T16:00:00Z');
  const series = Array.from({ length: 120 }, (_, i) => {
    const a = i >= 60 && i < 85;
    return {
      timestamp: new Date(t0 + i * 1000).toISOString(),
      pumpPower: 100,
      condition: a ? 'induced_anomaly' : 'normal',
      readings: { flow: (a ? 5 : 9) + Math.sin(i * 1.7) * 0.25, temperature: 24 + i * 0.01 },
    };
  });
  const z = evaluateAlgorithm(runDetectorsOnSeries(series), 'z-score');
  assert.equal(z.matrix.fp, 0);
  assert.equal(z.matrix.fn, 0);
});

test('EWMA: ignora un pico aislado pequeño y detecta un cambio sostenido', async () => {
  const { detectEwma } = await import('../server/modules/detection/ewma.detector.js');
  const cfg = DETECTORS_CONFIG.ewma;
  const base = Array.from({ length: 20 }, (_, i) => ({ flow: 9 + Math.sin(i) * 0.2 }));
  assert.equal(detectEwma({ flow: 9.1 }, base.slice(0, 3), base, cfg).warmingUp, true);
  assert.equal(detectEwma({ flow: 9.4 }, base, base, cfg).isAnomaly, false);
  const shifted = Array.from({ length: 6 }, () => ({ flow: 6 }));
  const r = detectEwma({ flow: 6 }, base, shifted, cfg);
  assert.equal(r.isAnomaly, true);
  assert.deepEqual(r.affectedVariables, ['flow']);
});

test('la serie completa incluye los cuatro detectores', () => {
  const t0 = Date.parse('2026-12-11T16:00:00Z');
  const series = Array.from({ length: 30 }, (_, i) => ({
    timestamp: new Date(t0 + i * 1000).toISOString(),
    pumpPower: 100,
    condition: 'normal',
    readings: { flow: 9 + Math.sin(i) * 0.2 },
  }));
  const last = runDetectorsOnSeries(series).at(-1);
  assert.deepEqual(last.detectors.map((d) => d.algorithm), ['threshold', 'z-score', 'ewma', 'mad']);
});
