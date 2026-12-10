// Variables que el sistema sabe medir. Cada lectura puede traer un subconjunto:
// si un sensor falla, el dispositivo manda null y el backend lo registra como
// dato faltante (nunca se inventa un valor).
export const VARIABLES = {
  current: { label: 'Corriente', unit: 'A' },
  vibration: { label: 'Vibración', unit: 'g' },
  temperature: { label: 'Temperatura', unit: 'C' },
  flow: { label: 'Caudal', unit: 'L/min' },
};

export const VARIABLE_KEYS = Object.keys(VARIABLES);

export const EXPERIMENT_CONDITIONS = ['unlabeled', 'normal', 'induced_anomaly', 'real_fault'];

export const SOURCES = ['simulator', 'replay', 'hardware'];
