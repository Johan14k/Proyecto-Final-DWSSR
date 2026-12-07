/*
  ESP32: control de bomba + monitoreo IoT (Proyecto-Final-DWSSR)
  --------------------------------------------------------------
  Pines:
    GPIO27 -> señal YF-S201 (con divisor de voltaje)
    GPIO4  -> DS18B20 (con resistencia 4.7k a 3V3)
    GPIO18 -> PWM del módulo MOSFET (bomba)
    GPIO21 -> SDA (INA219 + MPU-6050)
    GPIO22 -> SCL (INA219 + MPU-6050)

  Uso: abre el Monitor Serie a 115200 baudios y escribe un número
  de 0 a 100 para cambiar la potencia de la bomba en vivo, o usa
  los botones del panel web.
*/

#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <Adafruit_INA219.h>
#include <time.h>
#include <math.h>

// ---------- 1. RED Y BROKER MQTT (CAMBIA SOLO TU WIFI AL CARGAR EN ARDUINO IDE) ----------
const char *WIFI_SSID = "TU_WIFI";
const char *WIFI_PASS = "TU_PASSWORD";
const char *MQTT_BROKER = "broker.emqx.io";
const int MQTT_PORT = 1883;

// ID único para evitar cruces en el broker público
const char *DEVICE_ID = "bomba-01-johan";
const char *TOPIC_TELEMETRY = "motor/bomba-01-johan/telemetria";
const char *TOPIC_STATUS = "motor/bomba-01-johan/estado";
const char *TOPIC_COMMAND = "motor/bomba-01-johan/comando";

// ---------- 2. PINES (TUS CONEXIONES ACTUALES) ----------
#define PIN_FLUJO 27
#define PIN_TEMP 4
#define PIN_PWM 18
#define PIN_SDA 21
#define PIN_SCL 22

// ---------- 3. CONFIGURACIÓN ----------
const int PWM_FREQ = 5000;                // Hz
const int PWM_RES = 8;                    // bits (0-255)
const float PULSOS_POR_LITRO = 450.0;     // YF-S201: ~7.5 pulsos/seg por L/min
const uint8_t MPU_ADDR = 0x68;            // AD0 a GND
const unsigned long INTERVALO_MS = 2000;  // Envío cada 2 s (igual que el dashboard)

// Ponlo en true cuando ya tengas agua circulando por el YF-S201
const bool PROTEGER_EN_SECO = false;
const unsigned long TIEMPO_SECO_MS = 8000;

// ---------- COMPATIBILIDAD PWM (core ESP32 2.x y 3.x) ----------
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
#define PWM_INIT() ledcAttach(PIN_PWM, PWM_FREQ, PWM_RES)
#define PWM_WRITE(d) ledcWrite(PIN_PWM, d)
#else
#define PWM_INIT() \
  { \
    ledcSetup(0, PWM_FREQ, PWM_RES); \
    ledcAttachPin(PIN_PWM, 0); \
  }
#define PWM_WRITE(d) ledcWrite(0, d)
#endif

// ---------- OBJETOS ----------
WiFiClient espClient;
PubSubClient mqtt(espClient);
OneWire oneWire(PIN_TEMP);
DallasTemperature sensorTemp(&oneWire);
Adafruit_INA219 ina219;

// ---------- VARIABLES ----------
volatile uint32_t pulsos = 0;
float litrosTotales = 0;
int potenciaPct = 0;
bool inaOk = false, mpuOk = false;
unsigned long tUltimo = 0, tBombaOn = 0, tReintentoMqtt = 0;
String runId = "run-esp32-real";

void IRAM_ATTR contarPulso() {
  pulsos++;
}

// ---------- BOMBA ----------
void setBomba(int pct) {
  potenciaPct = constrain(pct, 0, 100);
  PWM_WRITE(map(potenciaPct, 0, 100, 0, 255));
  tBombaOn = (potenciaPct > 0) ? millis() : 0;
  Serial.printf(">> Bomba al %d%%\n", potenciaPct);
}

// ---------- MPU-6050 (DIRECTO CON WIRE) ----------
bool mpuIniciar() {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B);  // PWR_MGMT_1
  Wire.write(0x00);  // despertar
  return Wire.endTransmission() == 0;
}

bool mpuLeer(float &ax, float &ay, float &az, float &gx, float &gy, float &gz) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, (uint8_t)14) != 14) return false;

  int16_t r[7];
  for (int i = 0; i < 7; i++) {
    r[i] = (Wire.read() << 8) | Wire.read();
  }
  ax = r[0] / 16384.0;
  ay = r[1] / 16384.0;
  az = r[2] / 16384.0;  // g
  gx = r[4] / 131.0;
  gy = r[5] / 131.0;
  gz = r[6] / 131.0;  // °/s
  return true;
}

// Calcula la vibración neta en g (restando 1g de la gravedad en reposo)
float leerVibracionG(float &axUlt, float &ayUlt, float &azUlt,
                     float &gxUlt, float &gyUlt, float &gzUlt) {
  if (!mpuOk) return 0.0;
  float suma = 0.0;
  int validas = 0;
  for (int i = 0; i < 10; i++) {
    float ax, ay, az, gx, gy, gz;
    if (mpuLeer(ax, ay, az, gx, gy, gz)) {
      float mag = sqrt(ax * ax + ay * ay + az * az);
      suma += fabs(mag - 1.0);
      axUlt = ax;
      ayUlt = ay;
      azUlt = az;
      gxUlt = gx;
      gyUlt = gy;
      gzUlt = gz;
      validas++;
    }
    delay(5);
  }
  return (validas > 0) ? (suma / validas) : 0.0;
}

// ---------- ESCANEO I2C ----------
void escanearI2C() {
  Serial.println("Escaneando I2C...");
  int n = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) {
      Serial.printf("  Dispositivo en 0x%02X", a);
      if (a == 0x40) Serial.print("  (INA219)");
      if (a == 0x68) Serial.print("  (MPU-6050)");
      Serial.println();
      n++;
    }
  }
  if (n == 0) Serial.println("  No se encontró nada: revisa SDA/SCL y alimentación.");
}

// ---------- WIFI, RELOJ UTC Y MQTT ----------
void conectarWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Conectando a WiFi");
  unsigned long inicio = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - inicio) < 12000) {
    delay(400);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\nWiFi OK | IP: %s\n", WiFi.localIP().toString().c_str());
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
    struct tm t;
    if (getLocalTime(&t, 4000)) {
      Serial.println("Hora UTC sincronizada.");
    }
  } else {
    Serial.println("\nWiFi no conectó (seguirá reintentando).");
  }
}

void callbackMQTT(char *topic, byte *payload, unsigned int length) {
  if (String(topic) != TOPIC_COMMAND) return;

  String msg = "";
  for (unsigned int i = 0; i < length; i++) {
    msg += (char)payload[i];
  }
  msg.trim();
  msg.toUpperCase();

  if (msg == "ON") {
    setBomba(100);
  } else if (msg == "OFF") {
    setBomba(0);
  } else {
    setBomba(msg.toInt());
  }
}

void intentarConectarMQTT() {
  if (WiFi.status() != WL_CONNECTED || mqtt.connected()) return;
  if (millis() - tReintentoMqtt < 3000) return;
  tReintentoMqtt = millis();

  String clientId = "esp32-johan-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("Conectando a MQTT...");
  // Last Will: si se apaga o pierde señal, el broker avisa "offline" solo
  if (mqtt.connect(clientId.c_str(), TOPIC_STATUS, 1, true, "offline")) {
    Serial.println(" OK");
    mqtt.publish(TOPIC_STATUS, "online", true);
    mqtt.subscribe(TOPIC_COMMAND);
    Serial.printf("Escuchando comandos en: %s\n", TOPIC_COMMAND);
  } else {
    Serial.printf(" fallo (rc=%d)\n", mqtt.state());
  }
}

String obtenerTimestampISO() {
  struct tm t;
  if (!getLocalTime(&t, 50)) {
    return "2026-12-07T19:00:00.000Z";
  }
  char buf[30];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%S.000Z", &t);
  return String(buf);
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== ESP32 control de bomba + MQTT ===");

  // PWM (bomba apagada al inicio)
  PWM_INIT();
  PWM_WRITE(0);

  // I2C
  Wire.begin(PIN_SDA, PIN_SCL);
  escanearI2C();

  inaOk = ina219.begin();
  Serial.println(inaOk ? "INA219 OK" : "INA219 NO encontrado");

  mpuOk = mpuIniciar();
  Serial.println(mpuOk ? "MPU-6050 OK" : "MPU-6050 NO encontrado");

  // Temperatura (sin bloquear)
  sensorTemp.begin();
  sensorTemp.setWaitForConversion(false);
  sensorTemp.requestTemperatures();
  Serial.printf("DS18B20 encontrados: %d\n", sensorTemp.getDeviceCount());

  // Flujo
  pinMode(PIN_FLUJO, INPUT);
  attachInterrupt(digitalPinToInterrupt(PIN_FLUJO), contarPulso, FALLING);

  // Red y MQTT
  conectarWiFi();
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setCallback(callbackMQTT);
  intentarConectarMQTT();

  Serial.println("Escribe 0-100 en el Monitor Serie para controlar la bomba.\n");
  tUltimo = millis();
}

void loop() {
  // Comandos por serial (siempre activos)
  if (Serial.available()) {
    String s = Serial.readStringUntil('\n');
    s.trim();
    if (s.length() > 0) setBomba(s.toInt());
  }

  // Mantener conexión MQTT sin congelar la bomba
  if (WiFi.status() == WL_CONNECTED) {
    if (!mqtt.connected()) intentarConectarMQTT();
    else mqtt.loop();
  }

  unsigned long ahora = millis();
  if (ahora - tUltimo < INTERVALO_MS) return;
  float dt = (ahora - tUltimo) / 1000.0;
  tUltimo = ahora;

  // 1. Flujo (YF-S201)
  noInterrupts();
  uint32_t p = pulsos;
  pulsos = 0;
  interrupts();
  float caudal = (p / dt) / 7.5;  // L/min
  litrosTotales += p / PULSOS_POR_LITRO;

  // 2. Temperatura (DS18B20)
  float tempLeida = sensorTemp.getTempCByIndex(0);
  sensorTemp.requestTemperatures();
  bool tempOk = (tempLeida != DEVICE_DISCONNECTED_C && tempLeida > -50 && tempLeida < 125);
  float tempEnviar = tempOk ? tempLeida : 0.0;

  // 3. Corriente (INA219 -> convertida de mA a Amperes para tu gráfica)
  float voltajeV = 0.0, corrienteA = 0.0, potenciaMW = 0.0;
  if (inaOk) {
    voltajeV = ina219.getBusVoltage_V();
    corrienteA = fabs(ina219.getCurrent_mA() / 1000.0);
    potenciaMW = ina219.getPower_mW();
  }

  // 4. Vibración (MPU-6050)
  float ax = 0, ay = 0, az = 0, gx = 0, gy = 0, gz = 0;
  float vibracionG = leerVibracionG(ax, ay, az, gx, gy, gz);

  // Protección contra marcha en seco
  if (PROTEGER_EN_SECO && potenciaPct > 0 && caudal < 0.1 && tBombaOn > 0 && (ahora - tBombaOn) > TIEMPO_SECO_MS) {
    Serial.println("!! Sin flujo: bomba apagada por seguridad");
    setBomba(0);
  }

  // Reporte en Monitor Serie
  Serial.println("-----------------------------");
  Serial.printf("Bomba: %d%% | Flujo: %.2f L/min (Total: %.3f L)\n", potenciaPct, caudal, litrosTotales);
  if (tempOk) Serial.printf("Temp: %.2f C\n", tempEnviar);
  else Serial.println("Temp: sensor no detectado (enviando 0.00)");
  if (inaOk) Serial.printf("Fuente: %.2f V | Corriente: %.3f A | Potencia: %.1f mW\n", voltajeV, corrienteA, potenciaMW);
  if (mpuOk) Serial.printf("Vibracion: %.3f g (Accel: %.2f %.2f %.2f)\n", vibracionG, ax, ay, az);

  // Envío por MQTT al servidor de Codespaces
  if (mqtt.connected()) {
    String payload = "{";
    payload += "\"deviceId\":\"" + String(DEVICE_ID) + "\",";
    payload += "\"runId\":\"" + runId + "\",";
    payload += "\"timestamp\":\"" + obtenerTimestampISO() + "\",";
    payload += "\"readings\":{";
    payload += "\"current\":" + String(corrienteA, 3) + ",";
    payload += "\"vibration\":" + String(vibracionG, 3) + ",";
    payload += "\"temperature\":" + String(tempEnviar, 2) + ",";
    payload += "\"flow\":" + String(caudal, 2) + ",";
    payload += "\"pwm\":" + String(potenciaPct);
    payload += "},";
    payload += "\"units\":{\"current\":\"A\",\"vibration\":\"g\",\"temperature\":\"C\",\"flow\":\"L/min\"},";
    payload += "\"meta\":{\"source\":\"hardware\"}";
    payload += "}";

    if (mqtt.publish(TOPIC_TELEMETRY, payload.c_str())) {
      Serial.println("MQTT -> Enviado OK");
    } else {
      Serial.println("MQTT -> Error al publicar");
    }
  }
}
