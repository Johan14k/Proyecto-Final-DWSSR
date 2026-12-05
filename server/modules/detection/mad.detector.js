export const MAD_VERSION = '1.0.0';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

export class MadWindowDetector {
  constructor(options = {}) {
    this.windowSize = options.windowSize ?? 20;
    this.minSamples = options.minSamples ?? 5;
    this.zThreshold = options.zThreshold ?? 3.5;
    this.freezeOnAnomaly = options.freezeOnAnomaly ?? true;
    this.variables = options.variables ?? ['current', 'vibration', 'temperature'];
    this.minMad = options.minMad ?? {
      current: 0.05,
      vibration: 0.03,
      temperature: 0.4
    };
    this.windows = new Map(); // deviceId -> { var: number[] }
  }

  _getDeviceWindow(deviceId) {
    if (!this.windows.has(deviceId)) {
      const init = {};
      for (const v of this.variables) init[v] = [];
      this.windows.set(deviceId, init);
    }
    return this.windows.get(deviceId);
  }

  reset(deviceId) {
    if (deviceId) this.windows.delete(deviceId);
    else this.windows.clear();
  }

  evaluate(deviceId, readings) {
    const win = this._getDeviceWindow(deviceId);
    const sampleCount = win[this.variables[0]].length;

    // Fase de calentamiento (acumular ventana inicial)
    if (sampleCount < this.minSamples) {
      this._pushReadings(win, readings);
      return {
        algorithm: 'mad_window',
        version: MAD_VERSION,
        isAnomaly: false,
        score: 0,
        label: 'warming_up',
        affectedVariables: [],
        reason: `Calentando ventana (${sampleCount + 1}/${this.minSamples})`,
        parameters: {
          windowSize: this.windowSize,
          minSamples: this.minSamples,
          zThreshold: this.zThreshold
        }
      };
    }

    const affectedVariables = [];
    const reasons = [];
    let maxZ = 0;

    for (const v of this.variables) {
      const value = readings?.[v];
      if (typeof value !== 'number' || Number.isNaN(value)) continue;

      const series = win[v];
      const med = median(series);
      const absDevs = series.map((x) => Math.abs(x - med));
      const rawMad = median(absDevs);
      const effectiveMad = Math.max(rawMad, this.minMad[v] ?? 1e-6);

      const zMod = (0.6745 * Math.abs(value - med)) / effectiveMad;
      if (zMod > maxZ) maxZ = zMod;

      if (zMod > this.zThreshold) {
        affectedVariables.push(v);
        reasons.push(`${v}: z_mod=${zMod.toFixed(2)} (med=${med.toFixed(2)}, MAD=${effectiveMad.toFixed(2)})`);
      }
    }

    const isAnomaly = affectedVariables.length > 0;

    if (!isAnomaly || !this.freezeOnAnomaly) {
      this._pushReadings(win, readings);
    }

    return {
      algorithm: 'mad_window',
      version: MAD_VERSION,
      isAnomaly,
      score: Number(maxZ.toFixed(4)),
      label: isAnomaly ? 'anomaly' : 'normal',
      affectedVariables,
      reason: isAnomaly ? reasons.join('; ') : 'Dentro de comportamiento reciente (MAD)',
      parameters: {
        windowSize: this.windowSize,
        minSamples: this.minSamples,
        zThreshold: this.zThreshold
      }
    };
  }

  _pushReadings(win, readings) {
    for (const v of this.variables) {
      const value = readings?.[v];
      if (typeof value === 'number' && !Number.isNaN(value)) {
        win[v].push(value);
        if (win[v].length > this.windowSize) win[v].shift();
      }
    }
  }
}