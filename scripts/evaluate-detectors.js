import fs from 'fs';
import { evaluateThreshold, DEFAULT_THRESHOLD_LIMITS } from '../server/modules/detection/threshold.detector.js';
import { MadWindowDetector } from '../server/modules/detection/mad.detector.js';
import { EwmaDetector, calibrateBaselineFromSamples } from '../server/modules/detection/ewma.detector.js';

function createRng(seed = 2026) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function normalSample(rng, driftTemp = 0, extraCurrent = 0, extraVib = 0) {
  const noise = () => (rng() + rng() + rng() - 1.5) * 0.8;
  return {
    current: Number((1.48 + noise() * 0.12 + extraCurrent).toFixed(3)),
    vibration: Number((0.36 + noise() * 0.06 + extraVib).toFixed(3)),
    temperature: Number((34.5 + noise() * 0.85 + driftTemp).toFixed(2)),
  };
}

function buildSoftwareBenchmark() {
  const rng = createRng(42);
  const sampleIntervalSec = 2;

  const calibrationNormal = Array.from({ length: 60 }, () => ({
    readings: normalSample(rng),
    truth: 0,
  }));

  const evalRuns = [
    {
      runId: 'sim-eval-normal-01',
      condition: 'C0 - Operación normal (falsas alarmas)',
      sampleIntervalSec,
      samples: Array.from({ length: 60 }, () => ({
        readings: normalSample(rng),
        truth: 0,
      })),
    },
    {
      runId: 'sim-eval-flujo-vib-02',
      condition: 'C1/C2 - Sobrecarga y vibración controlada',
      sampleIntervalSec,
      samples: Array.from({ length: 60 }, (_, i) => {
        const isAnom = i >= 25 && i < 37;
        return {
          readings: normalSample(rng, isAnom ? 6.5 : 0, isAnom ? 1.25 : 0, isAnom ? 0.72 : 0),
          truth: isAnom ? 1 : 0,
        };
      }),
    },
    {
      runId: 'sim-eval-deriva-temp-03',
      condition: 'C3 - Deriva térmica gradual (cambio sostenido)',
      sampleIntervalSec,
      samples: Array.from({ length: 60 }, (_, i) => {
        const isAnom = i >= 20 && i < 45;
        const step = isAnom ? (i - 19) * 0.35 : 0;
        return {
          readings: normalSample(rng, step, isAnom ? 0.25 : 0, isAnom ? 0.08 : 0),
          truth: isAnom ? 1 : 0,
        };
      }),
    },
  ];

  return {
    source: 'simulator_benchmark',
    calibrationNormal,
    evalRuns,
  };
}

function evaluateMethod(name, evalRuns, runDetectorFn) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  const latencies = [];

  for (const run of evalRuns) {
    const predictions = runDetectorFn(run);
    const firstTruthIdx = run.samples.findIndex((s) => s.truth === 1);
    let firstDetectedIdx = -1;

    run.samples.forEach((sample, idx) => {
      const pred = Boolean(predictions[idx]);
      if (sample.truth === 1 && pred) {
        tp++;
        if (firstDetectedIdx === -1) firstDetectedIdx = idx;
      } else if (sample.truth === 0 && pred) {
        fp++;
      } else if (sample.truth === 0 && !pred) {
        tn++;
      } else {
        fn++;
      }
    });

    if (firstTruthIdx !== -1 && firstDetectedIdx !== -1) {
      const interval = run.sampleIntervalSec ?? 2;
      latencies.push((firstDetectedIdx - firstTruthIdx) * interval);
    }
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const far = fp + tn > 0 ? fp / (fp + tn) : 0;
  const avgLatency = latencies.length > 0
    ? `${(latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2)} s`
    : 'N/D';

  return {
    Metodo: name,
    TP: tp,
    FP: fp,
    TN: tn,
    FN: fn,
    Precision: Number(precision.toFixed(4)),
    Recall: Number(recall.toFixed(4)),
    F1: Number(f1.toFixed(4)),
    FalsasAlarmas_FAR: `${(far * 100).toFixed(2)}% (${fp})`,
    LatenciaMedia: avgLatency,
  };
}

function main() {
  const fileFlagIdx = process.argv.indexOf('--file');
  let dataset;

  if (fileFlagIdx !== -1 && process.argv[fileFlagIdx + 1]) {
    const filePath = process.argv[fileFlagIdx + 1];
    dataset = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } else {
    dataset = buildSoftwareBenchmark();
  }

  const totalEvalObs = dataset.evalRuns.reduce((sum, r) => sum + r.samples.length, 0);
  console.log(`\n📌 Evaluación comparativa reproducible | Origen: ${dataset.source}`);
  console.log(`   Ajuste (normal independiente): ${dataset.calibrationNormal.length} obs.`);
  console.log(`   Evaluación (${dataset.evalRuns.length} corridas): ${totalEvalObs} obs.\n`);

  const ewmaBaseline = calibrateBaselineFromSamples(dataset.calibrationNormal);

  const results = [
    evaluateMethod('1. Umbrales fijos (base)', dataset.evalRuns, (run) =>
      run.samples.map((s) => evaluateThreshold(s.readings, DEFAULT_THRESHOLD_LIMITS).isAnomaly)
    ),
    evaluateMethod('2. Ventana Mediana-MAD (JS)', dataset.evalRuns, (run) => {
      const detector = new MadWindowDetector({ windowSize: 20, minSamples: 5, zThreshold: 3.5, freezeOnAnomaly: true });
      for (const ref of dataset.calibrationNormal.slice(-20)) {
        detector.evaluate(run.runId, ref.readings);
      }
      return run.samples.map((s) => detector.evaluate(run.runId, s.readings).isAnomaly);
    }),
    evaluateMethod('3. EWMA calibrado (JS)', dataset.evalRuns, (run) => {
      const detector = new EwmaDetector({ lambda: 0.25, limitL: 3.0, baseline: ewmaBaseline });
      return run.samples.map((s) => detector.evaluate(run.runId, s.readings).isAnomaly);
    }),
  ];

  console.table(results);
}

main();
