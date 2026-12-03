const VARIABLES = ['current', 'vibration', 'temperature'];

const DEFAULT_CONFIG = {
  windowSize: 20,
  minSamples: 5,
  warningThreshold: 2.5,
  criticalThreshold: 3.5,
};

function calculateMeanAndStd(values) {
  const n = values.length;
  const mean = values.reduce((acc, v) => acc + v, 0) / n;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);
  return { mean, stdDev };
}

export function detectStatisticalAnomaly(readings, historyMeasurements, userConfig = {}) {
  const config = { ...DEFAULT_CONFIG, ...userConfig };

  if (historyMeasurements.length < config.minSamples) {
    return {
      algorithm: 'z-score',
      config,
      isAnomaly: false,
      severity: null,
      score: 0,
      affectedVariables: [],
      reason: `Recopilando línea base (${historyMeasurements.length}/${config.minSamples} muestras)`,
    };
  }

  let maxZScore = 0;
  const affectedVariables = [];
  const details = [];

  for (const key of VARIABLES) {
    const currentVal = readings[key];
    const pastValues = historyMeasurements
      .map((m) => (m.readings instanceof Map ? m.readings.get(key) : m.readings?.[key]))
      .filter((v) => typeof v === 'number' && !Number.isNaN(v));

    if (pastValues.length < config.minSamples) continue;

    const { mean, stdDev } = calculateMeanAndStd(pastValues);
    const safeStd = stdDev < 0.0001 ? 0.0001 : stdDev;
    const zScore = Math.abs((currentVal - mean) / safeStd);

    if (zScore > maxZScore) {
      maxZScore = zScore;
    }

    if (zScore >= config.warningThreshold) {
      affectedVariables.push(key);
      details.push(`${key}=${currentVal} (μ=${mean.toFixed(2)}, z=${zScore.toFixed(2)})`);
    }
  }

  const roundedScore = Number(maxZScore.toFixed(2));
  const isAnomaly = affectedVariables.length > 0;

  let severity = null;
  if (maxZScore >= config.criticalThreshold) {
    severity = 'critical';
  } else if (maxZScore >= config.warningThreshold) {
    severity = 'warning';
  }

  return {
    algorithm: 'z-score',
    config,
    isAnomaly,
    severity,
    score: roundedScore,
    affectedVariables,
    reason: isAnomaly
      ? `Desviación estadística detectada en: ${details.join(', ')}`
      : 'Lecturas dentro del rango estadístico normal',
  };
}