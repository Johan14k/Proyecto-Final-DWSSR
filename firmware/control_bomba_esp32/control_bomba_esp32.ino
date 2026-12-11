/*
  Proyecto Final DWSSR - Nodo de adquisición (ESP32 DevKit V1)

  Pines:
    GPIO27 -> señal YF-S201 (con divisor de voltaje)
    GPIO4  -> DS18B20 (con resistencia 4.7k a 3V3)
    GPIO18 -> PWM del módulo MOSFET XY-MOS (bomba)
    GPIO21 -> SDA (INA219 + MPU-6050)
    GPIO22 -> SCL (INA219 + MPU-6050)

  MQTT (broker Mosquitto local con usuario y contraseña):
    publica   motor/bomba-01/telemetria   (JSON, 1 Hz)
    publica   motor/bomba-01/estado       (online/offline, retenido, con Last Will)
    escucha   motor/bomba-01/comando      {"cmd":"pump","power":0-100}
                                          {"cmd":"run","runId":"...","condition":"normal"}
                                          {"cmd":"label","condition":"induced_anomaly"}

  Monitor Serie (115200, "Both NL & CR"):
    0..100              -> potencia de la bomba en %
    run normal          -> nueva corrida etiquetada como normal
    run anomalia        -> nueva corrida etiquetada como anomalía inducida
    label normal | label anomalia | label none -> cambia la etiqueta sin cambiar de corrida
    status              -> imprime el estado de conexión y sensores

  Librerías: PubSubClient (Nick O'Leary), OneWire, DallasTemperature, Adafruit INA219.
  Credenciales: copia secrets.example.h como secrets.h y llénalo.
*/

#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <Adafruit_INA219.h>
#include <time.h>
#include <sys/time.h>
#include <math.h>
#include "esp_arduino_version.h"
#include <esp_system.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#error "Falta secrets.h: copia secrets.example.h como secrets.h y pon tu WiFi y el usuario MQTT"
#endif

// ---------------- Configuración ----------------
const char *DEVICE_ID = "bomba-01";
const char *TOPIC_TELEMETRY = "motor/bomba-01/telemetria";
const char *TOPIC_STATUS = "motor/bomba-01/estado";
const char *TOPIC_COMMAND = "motor/bomba-01/comando";

const uint8_t PIN_FLOW = 27;
const uint8_t PIN_DS18B20 = 4;
const uint8_t PIN_PWM = 18;
const uint8_t PIN_SDA = 21;
const uint8_t PIN_SCL = 22;

const uint32_t SAMPLE_PERIOD_MS = 1000;   // 1 Hz de telemetría
const uint32_t VIB_PERIOD_MS = 10;        // muestreo del acelerómetro a 100 Hz
const float FLOW_PULSES_PER_LPM = 7.5f;   // YF-S201: f(Hz) = 7.5 * Q(L/min)
const float FLOW_PULSES_PER_LITER = 450.0f;
const uint32_t FLOW_DEBOUNCE_US = 2500;   // ignora pulsos más rápidos que esto (ruido)

const uint32_t PWM_FREQ = 1000;
const uint8_t PWM_RES = 8;                // 0..255
const uint8_t PWM_CH = 0;                 // solo para core 2.x

const uint8_t MPU_ADDR = 0x68;

// Protección contra marcha en seco: si la bomba está encendida y no hay caudal
// durante DRY_RUN_MS, se apaga sola. Ponlo en true cuando ya circule agua por el YF-S201.
const bool PROTECT_DRY_RUN = false;
const uint32_t DRY_RUN_MS = 8000;
const float DRY_RUN_MIN_LPM = 0.1f;

// ---------------- Objetos ----------------
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
OneWire oneWire(PIN_DS18B20);
DallasTemperature ds18b20(&oneWire);
Adafruit_INA219 ina219;

// ---------------- Estado ----------------
int pumpPower = 0;
uint32_t pumpOnSinceMs = 0;
char runId[64];
char condition[20] = "unlabeled";

bool inaOk = false;
bool mpuOk = false;
uint8_t dsCount = 0;
uint8_t dsFailures = 0;

volatile uint32_t flowPulses = 0;
volatile uint32_t lastFlowPulseUs = 0;
double totalLiters = 0;

double vibSum = 0, vibSumSq = 0;
uint32_t vibN = 0;
float lastAx = 0, lastAy = 0, lastAz = 0;

uint32_t lastSampleMs = 0, lastVibMs = 0, lastWifiTryMs = 0, lastMqttTryMs = 0;
uint32_t lastInaRetryMs = 0, lastDsRetryMs = 0, lastMpuRetryMs = 0;
uint16_t mpuFailStreak = 0;
String serialLine;

// ---------------- Utilidades ----------------
void IRAM_ATTR onFlowPulse() {
  uint32_t now = micros();
  if (now - lastFlowPulseUs >= FLOW_DEBOUNCE_US) {
    flowPulses++;
    lastFlowPulseUs = now;
  }
}

void setPump(int power) {
  int prev = pumpPower;
  pumpPower = constrain(power, 0, 100);
  if (pumpPower > 0 && prev == 0) pumpOnSinceMs = millis();
  if (pumpPower == 0) pumpOnSinceMs = 0;
  uint32_t duty = map(pumpPower, 0, 100, 0, (1 << PWM_RES) - 1);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_PWM, duty);
#else
  ledcWrite(PWM_CH, duty);
#endif
  Serial.printf("Bomba -> %d%%\n", pumpPower);
}

void newRun(const char *id, const char *cond) {
  if (id && strlen(id) > 0) {
    strncpy(runId, id, sizeof(runId) - 1);
    runId[sizeof(runId) - 1] = '\0';
  } else {
    snprintf(runId, sizeof(runId), "run-esp32-%08lx", (unsigned long)esp_random());
  }
  if (cond) {
    strncpy(condition, cond, sizeof(condition) - 1);
    condition[sizeof(condition) - 1] = '\0';
  }
  Serial.printf("Nueva corrida: %s (%s)\n", runId, condition);
}

const char *conditionFromWord(const String &w) {
  if (w.startsWith("anom") || w == "induced_anomaly") return "induced_anomaly";
  if (w == "normal") return "normal";
  if (w == "real_fault" || w == "falla") return "real_fault";
  return "unlabeled";
}

// Busca "key":"valor" o "key":numero en un JSON plano (suficiente para los comandos)
bool jsonValue(const char *json, const char *key, char *out, size_t outLen) {
  char pattern[32];
  snprintf(pattern, sizeof(pattern), "\"%s\"", key);
  const char *p = strstr(json, pattern);
  if (!p) return false;
  p = strchr(p + strlen(pattern), ':');
  if (!p) return false;
  p++;
  while (*p == ' ') p++;
  bool quoted = (*p == '"');
  if (quoted) p++;
  size_t i = 0;
  while (*p && i < outLen - 1) {
    if (quoted && *p == '"') break;
    if (!quoted && (*p == ',' || *p == '}' || *p == ' ')) break;
    out[i++] = *p++;
  }
  out[i] = '\0';
  return i > 0;
}

bool timeIsValid() {
  return time(nullptr) > 1704067200;  // 2024-01-01
}

void isoTimestamp(char *out, size_t len) {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  struct tm t;
  gmtime_r(&tv.tv_sec, &t);
  char base[24];
  strftime(base, sizeof(base), "%Y-%m-%dT%H:%M:%S", &t);
  snprintf(out, len, "%s.%03ldZ", base, (long)(tv.tv_usec / 1000));
}

void appendNumber(char *buf, size_t len, const char *key, bool ok, float value, int decimals, bool comma) {
  size_t used = strlen(buf);
  if (ok) snprintf(buf + used, len - used, "\"%s\":%.*f%s", key, decimals, value, comma ? "," : "");
  else snprintf(buf + used, len - used, "\"%s\":null%s", key, comma ? "," : "");
}

// ---------------- Sensores ----------------
bool mpuWrite(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(val);
  return Wire.endTransmission() == 0;
}

bool mpuInit() {
  if (!mpuWrite(0x6B, 0x00)) return false;  // despertar
  mpuWrite(0x1C, 0x00);                      // acelerómetro ±2 g (16384 LSB/g)
  mpuWrite(0x1A, 0x03);                      // filtro pasa bajas ~44 Hz
  return true;
}

bool mpuReadAccel(float &ax, float &ay, float &az) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)MPU_ADDR, 6) != 6) return false;
  int16_t x = (Wire.read() << 8) | Wire.read();
  int16_t y = (Wire.read() << 8) | Wire.read();
  int16_t z = (Wire.read() << 8) | Wire.read();
  ax = x / 16384.0f;
  ay = y / 16384.0f;
  az = z / 16384.0f;
  return true;
}

void sampleVibration() {
  float ax, ay, az;
  if (!mpuOk) return;
  if (!mpuReadAccel(ax, ay, az)) {
    if (mpuFailStreak < 65535) mpuFailStreak++;
    return;
  }
  mpuFailStreak = 0;
  float mag = sqrtf(ax * ax + ay * ay + az * az);
  vibSum += mag;
  vibSumSq += (double)mag * mag;
  vibN++;
  lastAx = ax; lastAy = ay; lastAz = az;
}

void scanI2C() {
  Serial.println("Escaneando I2C...");
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) Serial.printf("  Dispositivo en 0x%02X\n", a);
  }
}

void i2cBegin() {
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(50000);   // 50 kHz: más tolerante a cables largos y ruido en protoboard
  Wire.setTimeOut(20);    // ms: que una lectura trabada no congele el loop
}

void initSensors() {
  i2cBegin();
  scanI2C();

  inaOk = ina219.begin();
  Serial.println(inaOk ? "INA219 OK" : "INA219 NO encontrado (se enviará current=null)");

  mpuOk = mpuInit();
  Serial.println(mpuOk ? "MPU-6050 OK" : "MPU-6050 NO encontrado (se enviará vibration=null)");

  ds18b20.begin();
  ds18b20.setResolution(11);            // 0.125 °C, conversión ~375 ms
  ds18b20.setWaitForConversion(false);  // no bloquear el loop
  dsCount = ds18b20.getDeviceCount();
  Serial.printf("DS18B20 encontrados: %d\n", dsCount);
  ds18b20.requestTemperatures();

  pinMode(PIN_FLOW, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW), onFlowPulse, FALLING);
}

// ---------------- Red ----------------
const char *resetReasonText() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "encendido normal";
    case ESP_RST_SW: return "reinicio por software";
    case ESP_RST_PANIC: return "error del programa (panic)";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog (se trabó)";
    case ESP_RST_BROWNOUT: return "BAJÓN DE VOLTAJE (brownout): revisa alimentación/ruido de la bomba";
    case ESP_RST_EXT: return "botón EN";
    default: return "otro";
  }
}

void onWifiEvent(WiFiEvent_t event, WiFiEventInfo_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
    Serial.printf("!! WiFi desconectado (motivo %d)\n", info.wifi_sta_disconnected.reason);
  } else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) {
    Serial.printf("WiFi conectado: IP %s, señal %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
  }
}

void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  if (lastWifiTryMs != 0 && millis() - lastWifiTryMs < 15000) return;
  lastWifiTryMs = millis();
  Serial.printf("Conectando a WiFi \"%s\"...\n", WIFI_SSID);
  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

void publishStatus(const char *status) {
  char buf[200];
  snprintf(buf, sizeof(buf),
           "{\"deviceId\":\"%s\",\"status\":\"%s\",\"source\":\"hardware\",\"pumpPower\":%d,\"runId\":\"%s\"}",
           DEVICE_ID, status, pumpPower, runId);
  mqtt.publish(TOPIC_STATUS, buf, true);
}

void onMqttMessage(char *topic, byte *payload, unsigned int length) {
  char msg[256];
  size_t n = min((size_t)length, sizeof(msg) - 1);
  memcpy(msg, payload, n);
  msg[n] = '\0';
  Serial.printf("Comando recibido: %s\n", msg);

  char cmd[16], val[64];
  if (!jsonValue(msg, "cmd", cmd, sizeof(cmd))) return;

  if (strcmp(cmd, "pump") == 0 && jsonValue(msg, "power", val, sizeof(val))) {
    setPump(atoi(val));
  } else if (strcmp(cmd, "run") == 0) {
    char cond[20] = "normal";
    jsonValue(msg, "condition", cond, sizeof(cond));
    bool hasId = jsonValue(msg, "runId", val, sizeof(val));
    newRun(hasId ? val : nullptr, conditionFromWord(String(cond)));
    totalLiters = 0;
  } else if (strcmp(cmd, "label") == 0 && jsonValue(msg, "condition", val, sizeof(val))) {
    strncpy(condition, conditionFromWord(String(val)), sizeof(condition) - 1);
    Serial.printf("Etiqueta -> %s\n", condition);
  }
  publishStatus("online");
}

void ensureMqtt() {
  if (WiFi.status() != WL_CONNECTED || mqtt.connected()) return;
  if (millis() - lastMqttTryMs < 3000) return;
  lastMqttTryMs = millis();

  char clientId[32];
  snprintf(clientId, sizeof(clientId), "esp32-%s-%04x", DEVICE_ID, (unsigned)(esp_random() & 0xffff));
  char will[160];
  snprintf(will, sizeof(will), "{\"deviceId\":\"%s\",\"status\":\"offline\",\"source\":\"hardware\"}", DEVICE_ID);

  Serial.printf("Conectando a MQTT %s:%d ...\n", MQTT_HOST, MQTT_PORT);
  if (mqtt.connect(clientId, MQTT_USER, MQTT_PASS, TOPIC_STATUS, 1, true, will)) {
    Serial.println("MQTT conectado");
    mqtt.subscribe(TOPIC_COMMAND, 1);
    publishStatus("online");
  } else {
    // -4 timeout, -2 sin conexión TCP (IP o firewall), 4 usuario/contraseña, 5 no autorizado
    Serial.printf("MQTT falló, estado=%d (reintento en 3 s)\n", mqtt.state());
  }
}

// ---------------- Telemetría ----------------
void sampleAndPublish(uint32_t dtMs) {
  // Caudal
  noInterrupts();
  uint32_t pulses = flowPulses;
  flowPulses = 0;
  interrupts();
  float seconds = dtMs / 1000.0f;
  float flowLpm = (pulses / seconds) / FLOW_PULSES_PER_LPM;
  totalLiters += pulses / FLOW_PULSES_PER_LITER;

  if (PROTECT_DRY_RUN && pumpPower > 0 && flowLpm < DRY_RUN_MIN_LPM && pumpOnSinceMs > 0 &&
      millis() - pumpOnSinceMs > DRY_RUN_MS) {
    Serial.println("!! Sin caudal: bomba apagada por seguridad (marcha en seco)");
    setPump(0);
  }

  // Vibración: desviación estándar de |a| en la ventana (g)
  bool vibOk = mpuOk && vibN >= 10;
  float vibration = 0;
  if (vibOk) {
    double m = vibSum / vibN;
    vibration = sqrt(max(0.0, vibSumSq / vibN - m * m));
  }
  vibSum = vibSumSq = 0;
  vibN = 0;

  // Temperatura (se pidió la conversión en el ciclo anterior)
  bool tempOk = false;
  float temperature = 0;
  if (dsCount > 0) {
    temperature = ds18b20.getTempCByIndex(0);
    tempOk = temperature != DEVICE_DISCONNECTED_C && temperature != 85.0f && temperature > -55;
    dsFailures = tempOk ? 0 : dsFailures + 1;
    if (dsFailures >= 5) {  // 5 lecturas seguidas fallidas: volver a buscar el sensor
      dsCount = 0;
      dsFailures = 0;
    }
  }
  if (dsCount > 0) ds18b20.requestTemperatures();

  // Corriente
  bool curOk = false;
  float current = 0;
  if (inaOk) {
    current = ina219.getCurrent_mA() / 1000.0f;
    curOk = !isnan(current);
  }

  char ts[32] = "";
  bool hasTime = timeIsValid();
  if (hasTime) isoTimestamp(ts, sizeof(ts));

  char buf[640];
  snprintf(buf, sizeof(buf), "{\"deviceId\":\"%s\",\"runId\":\"%s\",", DEVICE_ID, runId);
  if (hasTime) snprintf(buf + strlen(buf), sizeof(buf) - strlen(buf), "\"timestamp\":\"%s\",", ts);
  strncat(buf, "\"readings\":{", sizeof(buf) - strlen(buf) - 1);
  appendNumber(buf, sizeof(buf), "current", curOk, current, 3, true);
  appendNumber(buf, sizeof(buf), "vibration", vibOk, vibration, 4, true);
  appendNumber(buf, sizeof(buf), "temperature", tempOk, temperature, 2, true);
  appendNumber(buf, sizeof(buf), "flow", true, flowLpm, 2, false);
  snprintf(buf + strlen(buf), sizeof(buf) - strlen(buf),
           "},\"units\":{\"current\":\"A\",\"vibration\":\"g\",\"temperature\":\"C\",\"flow\":\"L/min\"},"
           "\"meta\":{\"source\":\"hardware\",\"samplingHz\":1,\"pumpPower\":%d,\"condition\":\"%s\",\"totalLiters\":%.3f}}",
           pumpPower, condition, totalLiters);

  bool sent = mqtt.connected() && mqtt.publish(TOPIC_TELEMETRY, buf);

  Serial.println("----------------------------");
  Serial.printf("Bomba: %d%% | Flujo: %.2f L/min (Total: %.3f L) | Corrida: %s [%s]\n",
                pumpPower, flowLpm, totalLiters, runId, condition);
  if (tempOk) Serial.printf("Temp: %.2f C\n", temperature);
  else Serial.println("Temp: sensor no detectado (null)");
  if (vibOk) Serial.printf("Vibracion: %.4f g (Accel: %.2f %.2f %.2f)\n", vibration, lastAx, lastAy, lastAz);
  else Serial.println("Vibracion: sin MPU-6050 (null)");
  if (curOk) Serial.printf("Corriente: %.3f A\n", current);
  else Serial.println("Corriente: sin INA219 (null)");
  Serial.println(sent ? "MQTT: enviado" : "MQTT: sin conexión, lectura no enviada");
}

void retrySensors() {
  uint32_t now = millis();

  // MPU-6050: si 50 lecturas seguidas fallan (~0.5 s), reiniciar el bus I2C y el sensor.
  // También reintenta si no se detectó al arrancar.
  if ((mpuFailStreak >= 50 || !mpuOk) && now - lastMpuRetryMs > 1000) {
    lastMpuRetryMs = now;
    if (mpuFailStreak >= 50) {
      Wire.end();
      delay(2);
      i2cBegin();
      if (inaOk) inaOk = ina219.begin();  // el INA comparte el bus
    }
    bool ok = mpuInit();
    if (ok && (!mpuOk || mpuFailStreak >= 50)) Serial.println("MPU-6050 recuperado");
    mpuOk = ok;
    mpuFailStreak = 0;
  }

  if (!inaOk && now - lastInaRetryMs > 10000) {
    lastInaRetryMs = now;
    inaOk = ina219.begin();
    if (inaOk) Serial.println("INA219 detectado");
  }
  if (dsCount == 0 && now - lastDsRetryMs > 5000) {
    lastDsRetryMs = now;
    ds18b20.begin();
    dsCount = ds18b20.getDeviceCount();
    if (dsCount > 0) {
      ds18b20.setResolution(11);
      ds18b20.setWaitForConversion(false);
      ds18b20.requestTemperatures();
      Serial.println("DS18B20 detectado");
    }
  }
}

void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      serialLine.trim();
      if (serialLine.length() == 0) continue;
      String line = serialLine;
      serialLine = "";
      line.toLowerCase();

      if (isDigit(line[0])) {
        setPump(line.toInt());
      } else if (line.startsWith("run")) {
        String w = line.substring(3);
        w.trim();
        newRun(nullptr, conditionFromWord(w.length() ? w : String("normal")));
        totalLiters = 0;
      } else if (line.startsWith("label")) {
        String w = line.substring(5);
        w.trim();
        strncpy(condition, conditionFromWord(w), sizeof(condition) - 1);
        Serial.printf("Etiqueta -> %s\n", condition);
      } else if (line == "status") {
        Serial.printf("WiFi: %s (%s, %d dBm) | MQTT: %s | IP broker: %s\n",
                      WiFi.status() == WL_CONNECTED ? "OK" : "NO", WiFi.localIP().toString().c_str(),
                      WiFi.RSSI(), mqtt.connected() ? "OK" : "NO", MQTT_HOST);
        Serial.printf("INA219: %s | MPU: %s | DS18B20: %d | Hora: %s\n", inaOk ? "OK" : "NO",
                      mpuOk ? "OK" : "NO", dsCount, timeIsValid() ? "OK" : "sin NTP (la pone el servidor)");
      } else {
        Serial.println("Comandos: 0-100 | run normal | run anomalia | label normal|anomalia|none | status");
      }
      if (mqtt.connected()) publishStatus("online");
    } else {
      serialLine += c;
    }
  }
}

// ---------------- Setup / Loop ----------------
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println();
  Serial.println("=== ESP32 control de bomba + MQTT ===");
  Serial.printf("Motivo del último reinicio: %s\n", resetReasonText());

#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_PWM, PWM_FREQ, PWM_RES);
#else
  ledcSetup(PWM_CH, PWM_FREQ, PWM_RES);
  ledcAttachPin(PIN_PWM, PWM_CH);
#endif
  setPump(0);

  newRun(nullptr, "unlabeled");
  initSensors();

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);         // sin ahorro de energía: conexión más estable
  WiFi.setAutoReconnect(true);
  WiFi.onEvent(onWifiEvent);
  ensureWifi();
  configTime(0, 0, "pool.ntp.org", "time.google.com");  // si no hay internet, la hora la pone el servidor

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(768);  // el JSON de telemetría no cabe en los 256 bytes por defecto
  mqtt.setKeepAlive(15);
  mqtt.setSocketTimeout(3);  // no quedarse trabado más de 3 s esperando al broker

  Serial.println("Escribe 0-100 en el Monitor Serie para controlar la bomba (o 'status').");
  lastSampleMs = millis();
}

void loop() {
  uint32_t now = millis();

  ensureWifi();
  ensureMqtt();
  mqtt.loop();
  handleSerial();
  retrySensors();

  if (now - lastVibMs >= VIB_PERIOD_MS) {
    lastVibMs = now;
    sampleVibration();
  }

  if (now - lastSampleMs >= SAMPLE_PERIOD_MS) {
    uint32_t dt = now - lastSampleMs;
    lastSampleMs = now;
    sampleAndPublish(dt);
  }
}
