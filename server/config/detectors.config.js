// Configuración de los detectores. Todo parámetro que cambie aquí queda
// guardado junto con cada medición (campo detectors[].config), así se puede
// rastrear qué configuración produjo cada alerta.
//
// IMPORTANTE: los límites de "threshold" son valores iniciales. Calíbralos con
// corridas normales usando:  node scripts/calibrate-thresholds.js --runs <ids>
// y pega aquí el resultado. No ajustes y evalúes con las mismas corridas.

export const DETECTORS_CONFIG = {
  // Detector cuyas alertas se muestran como principales en el panel.
  primary: 'zscore',

  // 1) Referencia base: umbrales fijos por variable y condición de operación.
  //    "pumpOn" aplica cuando la bomba tiene potencia > 0; "pumpOff" cuando está en 0.
  threshold: {
    version: 'threshold-v1',
    limits: {
      pumpOn: {
        current: { min: 0.05, max: 2.5 },
        vibration: { max: 0.25 },
        temperature: { max: 45 },
        flow: { min: 0.5, max: 30 },
      },
      pumpOff: {
        current: { max: 0.1 },
        vibration: { max: 0.15 },
        temperature: { max: 45 },
        flow: { max: 0.5 },
      },
    },
  },

  // 2) Puntuación estadística en ventana móvil (z-score clásico).
  zscore: {
    version: 'zscore-v1',
    windowSize: 20, // lecturas normales previas de la misma corrida y misma potencia
    minSamples: 8, // mínimo de muestras para empezar a evaluar
    readaptAfter: 60, // lecturas seguidas en alerta para aceptar un nuevo nivel
    warningThreshold: 3.0,
    criticalThreshold: 4.0,
    minStd: {
      // piso de desviación para evitar z enormes cuando la señal es casi constante
      current: 0.02,
      vibration: 0.005,
      temperature: 0.1,
      flow: 0.3,
    },
  },

  // 3) EWMA: detecta cambios sostenidos (adaptado de la rama dev)
  ewma: {
    version: 'ewma-v1',
    lambda: 0.25, // peso de la lectura más reciente (0.1 - 0.3)
    L: 3.0, // ancho de los límites de control en sigmas
    windowSize: 20,
    minSamples: 8,
    memory: 30, // lecturas recientes con las que se recalcula el EWMA
    readaptAfter: 60,
    minStd: {
      current: 0.02,
      vibration: 0.005,
      temperature: 0.1,
      flow: 0.3,
    },
  },

  // 4) Alternativa robusta: mediana y MAD (desviación absoluta mediana).
  mad: {
    version: 'mad-v1',
    windowSize: 20,
    minSamples: 8,
    readaptAfter: 60,
    warningThreshold: 3.5,
    criticalThreshold: 5.0,
    minMad: {
      current: 0.015,
      vibration: 0.004,
      temperature: 0.08,
      flow: 0.25,
    },
  },
};
