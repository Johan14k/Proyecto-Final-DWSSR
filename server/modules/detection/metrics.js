// Métricas de evaluación por muestra y por evento.
// Verdad de referencia: condition === 'induced_anomaly' (o 'real_fault') => positivo.
// Las muestras 'unlabeled' se ignoran.

export function isPositiveLabel(condition) {
  return condition === 'induced_anomaly' || condition === 'real_fault';
}

export function confusionMatrix(samples, algorithm) {
  const m = { tp: 0, fp: 0, tn: 0, fn: 0 };
  for (const s of samples) {
    if (!s.condition || s.condition === 'unlabeled') continue;
    const d = (s.detectors || []).find((x) => x.algorithm === algorithm);
    if (!d || d.warmingUp) continue; // sin decisión válida todavía
    const actual = isPositiveLabel(s.condition);
    const predicted = Boolean(d.isAnomaly);
    if (actual && predicted) m.tp++;
    else if (!actual && predicted) m.fp++;
    else if (!actual && !predicted) m.tn++;
    else m.fn++;
  }
  return m;
}

export function scores({ tp, fp, tn, fn }) {
  const safe = (a, b) => (b === 0 ? null : a / b);
  const precision = safe(tp, tp + fp);
  const recall = safe(tp, tp + fn);
  const f1 = precision === null || recall === null || precision + recall === 0
    ? null
    : (2 * precision * recall) / (precision + recall);
  return {
    precision,
    recall,
    f1,
    falseAlarmRate: safe(fp, fp + tn), // falsas alarmas sobre muestras normales
    accuracy: safe(tp + tn, tp + tn + fp + fn),
  };
}

// Segmentos contiguos de anomalía inducida dentro de una corrida (ordenada por tiempo).
export function anomalySegments(samples) {
  const segments = [];
  let current = null;
  for (const s of samples) {
    if (isPositiveLabel(s.condition)) {
      if (!current) current = { start: s, samples: [] };
      current.samples.push(s);
    } else if (current) {
      segments.push(current);
      current = null;
    }
  }
  if (current) segments.push(current);
  return segments;
}

// Latencia: tiempo desde el inicio del segmento inducido hasta la primera alerta.
export function detectionLatencies(samples, algorithm) {
  return anomalySegments(samples).map((seg) => {
    const startMs = new Date(seg.start.timestamp).getTime();
    const hit = seg.samples.find((s) => (s.detectors || []).find((d) => d.algorithm === algorithm)?.isAnomaly);
    return {
      segmentStart: seg.start.timestamp,
      segmentSamples: seg.samples.length,
      detected: Boolean(hit),
      latencySeconds: hit ? (new Date(hit.timestamp).getTime() - startMs) / 1000 : null,
    };
  });
}

export function evaluateAlgorithm(samples, algorithm) {
  const matrix = confusionMatrix(samples, algorithm);
  const latencies = detectionLatencies(samples, algorithm);
  const detected = latencies.filter((l) => l.detected);
  return {
    algorithm,
    matrix,
    ...scores(matrix),
    events: latencies.length,
    eventsDetected: detected.length,
    meanLatencySeconds: detected.length
      ? detected.reduce((a, l) => a + l.latencySeconds, 0) / detected.length
      : null,
    latencies,
  };
}
