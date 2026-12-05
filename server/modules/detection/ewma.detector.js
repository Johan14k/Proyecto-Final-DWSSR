export const EWMA_VERSION = '1.0.0';

// Referencia inicial (simulador bomba-01). Reemplazar con calibrateFromSamples() en corridas reales.
export const DEFAULT_EWMA_BASELINE = {
  current: { mean: 1.48, std: 0.12 },
  vibration: { mean: 0.39, std: 0.06 },
  temperature: { mean: 34.6, std: 1.1 }
};

export function calibrateBaselineFromSamples(samples, variables = ['current', 'vibration', 'temperature']) {
  const baseline = {};
  for (const v of variables) {
    const vals = samples
      .map((s) => s?.readings?.[v] ?? s?.[v])
      .filter((x) => typeof x === 'number' && !Number.isNaN(x));
    if (vals.length < 2) continue;

    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (vals.length - 1);
    baseline[v] = {
      mean: Number(mean.toFixed(4)),
      std: Number(Math.max(Math.sqrt(variance), 1e-4).toFixed(4))
    };
  }
  return baseline;
}

export class EwmaDetector {
  constructor(options = {}) {
    this.lambda = options.lambda ?? 0.25; // Peso de la muestra reciente (0.1 - 0.3)
    this.limitL = options.limitL ?? 3.0;  // Factor de límite de control ±L·σ_E
    this.baseline = options.baseline ?? DEFAULT_EWMA_BASELINE;
    this.state = new Map(); // deviceId -> { t, ewma: { var: number } }
  }

  setBaseline(newBaseline) {
    this.baseline = newBaseline;
    this.state.clear();
  }

  reset(deviceId) {
    if (deviceId) this.state.delete(deviceId);
    else this.state.clear();
  }

  _getDeviceState(deviceId) {
    if (!this.state.has(deviceId)) {
      const ewma = {};
      for (const [v, stats] of Object.entries(this.baseline)) {
        ewma[v] = stats.mean;
      }
      this.state.set(deviceId, { t: 0, ewma });
    }
    return this.state.get(deviceId);
  }

  evaluate(deviceId, readings) {
    const dev = this._getDeviceState(deviceId);
    dev.t += 1;

    const affectedVariables = [];
    const reasons = [];
    let maxScore = 0;

    // Factor de desviación exacta de EWMA en el instante t
    const factor = Math.sqrt((this.lambda / (2 - this.lambda)) * (1 - (1 - this.lambda) ** (2 * dev.t)));

    for (const [v, stats] of Object.entries(this.baseline)) {
      const value = readings?.[v];
      if (typeof value !== 'number' || Number.isNaN(value)) continue;

      const nextEwma = this.lambda * value + (1 - this.lambda) * dev.ewma[v];
      dev.ewma[v] = nextEwma;

      const sigmaE = Math.max(stats.std * factor, 1e-6);
      const score = Math.abs(nextEwma - stats.mean) / sigmaE;

      if (score > maxScore) maxScore = score;
      if (score > this.limitL) {
        affectedVariables.push(v);
        reasons.push(`${v}: EWMA=${nextEwma.toFixed(2)} (score=${score.toFixed(2)} > ${this.limitL})`);
      }
    }

    const isAnomaly = affectedVariables.length > 0;

    return {
      algorithm: 'ewma',
      version: EWMA_VERSION,
      isAnomaly,
      score: Number(maxScore.toFixed(4)),
      label: isAnomaly ? 'anomaly' : 'normal',
      affectedVariables,
      reason: isAnomaly ? reasons.join('; ') : 'Tendencia estable (EWMA)',
      parameters: {
        lambda: this.lambda,
        limitL: this.limitL,
        baseline: this.baseline
      }
    };
  }
}