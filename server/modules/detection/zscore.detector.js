// Puntuación estadística en ventana móvil.
//  - method "zscore": (x - media) / desviación estándar
//  - method "mad":    0.6745 * (x - mediana) / MAD   (z modificado, robusto a picos)
// La ventana se forma con lecturas previas de la misma corrida y la misma
// potencia de bomba que este detector NO marcó como anómalas.

export function mean(values) {
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function stdDev(values) {
  const m = mean(values);
  return Math.sqrt(values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length);
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function medianAbsoluteDeviation(values) {
  const med = median(values);
  return median(values.map((v) => Math.abs(v - med)));
}

function scoreVariable(method, current, past, config, key) {
  if (method === 'mad') {
    const med = median(past);
    const mad = Math.max(medianAbsoluteDeviation(past), config.minMad?.[key] ?? 1e-4);
    return { score: Math.abs((0.6745 * (current - med)) / mad), center: med };
  }
  const m = mean(past);
  const sd = Math.max(stdDev(past), config.minStd?.[key] ?? 1e-4);
  return { score: Math.abs((current - m) / sd), center: m };
}

export function detectWindowScore(readings, history, config, method = 'zscore') {
  const algorithm = method === 'mad' ? 'mad' : 'z-score';
  // Ventana POR VARIABLE: los últimos windowSize valores válidos de cada una
  const windowFor = (key) =>
    history
      .map((r) => r[key])
      .filter((v) => typeof v === 'number' && !Number.isNaN(v))
      .slice(0, config.windowSize);

  if (history.length < config.minSamples) {
    return {
      algorithm,
      config,
      isAnomaly: false,
      severity: null,
      score: 0,
      affectedVariables: [],
      warmingUp: true,
      reason: `Recopilando línea base (${history.length}/${config.minSamples} muestras)`,
    };
  }

  let maxScore = 0;
  const affectedVariables = [];
  const details = [];

  for (const [key, current] of Object.entries(readings)) {
    if (typeof current !== 'number') continue;
    const past = windowFor(key);
    if (past.length < config.minSamples) continue;

    const { score, center } = scoreVariable(method, current, past, config, key);
    maxScore = Math.max(maxScore, score);
    if (score >= config.warningThreshold) {
      affectedVariables.push(key);
      details.push(`${key}=${current} (centro=${center.toFixed(3)}, ${method}=${score.toFixed(2)})`);
    }
  }

  const isAnomaly = affectedVariables.length > 0;
  return {
    algorithm,
    config,
    isAnomaly,
    severity: !isAnomaly ? null : maxScore >= config.criticalThreshold ? 'critical' : 'warning',
    score: Number(maxScore.toFixed(2)),
    affectedVariables,
    warmingUp: false,
    reason: isAnomaly
      ? `Desviación respecto a la ventana: ${details.join(', ')}`
      : 'Lecturas dentro del comportamiento reciente',
  };
}

// Compatibilidad con el nombre anterior
export function detectStatisticalAnomaly(readings, history, config) {
  return detectWindowScore(readings, history, config, 'zscore');
}
