// Copia este archivo como "secrets.h" (en esta misma carpeta) y pon tus datos.
// secrets.h está en .gitignore: NUNCA se sube al repositorio.
#pragma once

// Red WiFi (2.4 GHz). Con hotspot de iPhone activa "Maximizar compatibilidad".
#define WIFI_SSID "NOMBRE_DE_TU_RED"
#define WIFI_PASS "CONTRASENA_DE_TU_RED"

// Broker Mosquitto LOCAL: la IPv4 de la laptop que corre Mosquitto
// (en Windows: comando ipconfig -> Adaptador de LAN inalámbrica -> Dirección IPv4).
#define MQTT_HOST "192.168.1.100"
#define MQTT_PORT 1883
#define MQTT_USER "bomba"
#define MQTT_PASS "CONTRASENA_MQTT"
