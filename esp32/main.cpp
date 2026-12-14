#include <Arduino.h>

/*
  ESP32 collector: broker.emqx.io (MQTT) -> Supabase (HTTPS), runs 24/7.
  Same job as collector/collector.py, same database rows, duplicates ignored.

  Arduino IDE setup (once):
    1. File -> Preferences -> Additional boards manager URLs:
       https://espressif.github.io/arduino-esp32/package_esp32_index.json
    2. Tools -> Board -> Boards Manager -> install "esp32 by Espressif Systems"
    3. Tools -> Manage Libraries -> install "PubSubClient" (Nick O'Leary)
                                   and "ArduinoJson" (Benoit Blanchon, v7)
    4. Tools -> Board -> "ESP32 Dev Module" (or your board), pick the COM port
  Fill in the CONFIG block, Upload, open Serial Monitor at 115200 baud.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <deque>

// ============================ CONFIG ============================
const char* WIFI_SSID     = "YOUR_WIFI_NAME";        // 2.4 GHz only
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* SUPABASE_URL  = "https://engzgfhedemnalnbxkgc.supabase.co";   // ends at .supabase.co
const char* SUPABASE_KEY  = "sb_publishable_zgIO8QRE2Q1WeWl7dTNO9Q_Bs0Q5t_o";            // publishable / anon key only
const char* COLLECTOR     = "esp32";                 // shows in the 'collector' column
// ================================================================

const char* MQTT_HOST = "broker.emqx.io";
const uint16_t MQTT_PORT = 1883;

struct Topic { const char* name; const char* type; };
const Topic TOPICS[] = {
  {"WATER_QUALITY_EAB3",       "water"},
  {"Milesight_EM500_C02_2710", "co2"},
  {"Milesight_EM500_C02_2032", "co2"},
  {"Milesight_EM500_C02_1987", "co2"},
  {"VIBRATION_SENSOR_9A79",    "vibration"},
};
const size_t N_TOPICS = sizeof(TOPICS) / sizeof(TOPICS[0]);

const size_t   MAX_QUEUE        = 60;                    // rows waiting to upload
const size_t   BATCH_SIZE       = 10;                    // rows per HTTPS request
const uint32_t RESTART_AFTER_MS = 24UL * 60 * 60 * 1000; // daily restart keeps memory clean
const uint32_t WIFI_GIVEUP_MS   = 5UL * 60 * 1000;       // restart if no Wi-Fi for 5 min
const int      LED_PIN          = 2;                     // built-in LED on most dev boards

WiFiClient       mqttNet;
PubSubClient     mqtt(mqttNet);
std::deque<String> queue_;                               // JSON rows waiting for upload
uint32_t received = 0, saved = 0, dropped = 0;
uint32_t lastMqttTry = 0, retryAt = 0, wifiLostAt = 0, lastStatus = 0;

const char* typeOf(const char* topic) {
  for (size_t i = 0; i < N_TOPICS; i++)
    if (strcmp(topic, TOPICS[i].name) == 0) return TOPICS[i].type;
  return "unknown";
}

// ---------- MQTT message -> one database row (like to_row() in collector.py) ----------
void onMessage(char* topic, byte* payload, unsigned int length) {
  // keep only the fields we need, so a ~1.3 KB message fits in little memory
  JsonDocument filter;
  filter["deduplicationId"] = true;
  filter["time"] = true;
  filter["deviceInfo"]["deviceName"] = true;
  filter["fCnt"] = true;
  filter["object"] = true;
  filter["rxInfo"][0]["rssi"] = true;
  filter["rxInfo"][0]["snr"] = true;

  JsonDocument msg;
  DeserializationError err = deserializeJson(msg, payload, length, DeserializationOption::Filter(filter));
  if (err) { Serial.printf("! bad JSON on %s: %s\n", topic, err.c_str()); return; }

  JsonDocument row;
  row["dedup_id"]    = msg["deduplicationId"] | "";
  row["device"]      = msg["deviceInfo"]["deviceName"] | (const char*)topic;
  row["sensor_type"] = typeOf(topic);
  row["ts"]          = msg["time"];
  row["data"]        = msg["object"];
  row["rssi"]        = msg["rxInfo"][0]["rssi"];
  row["snr"]         = msg["rxInfo"][0]["snr"];
  row["f_cnt"]       = msg["fCnt"];
  row["collector"]   = COLLECTOR;
  if (strlen(row["dedup_id"] | "") == 0 || row["ts"].isNull()) { Serial.println("! missing id/time, skipped"); return; }

  String s;
  serializeJson(row, s);
  if (queue_.size() >= MAX_QUEUE) { queue_.pop_front(); dropped++; }   // keep newest if offline too long
  queue_.push_back(s);
  received++;
  digitalWrite(LED_PIN, HIGH);
  Serial.printf("%-26s %s\n", (const char*)(row["device"] | (const char*)topic), s.substring(0, 90).c_str());
}

// ---------- upload up to BATCH_SIZE rows in one HTTPS request ----------
// Not called inside onMessage: HTTPS takes ~1-2 s, so it runs from loop().
void uploadBatch() {
  if (queue_.empty() || millis() < retryAt || WiFi.status() != WL_CONNECTED) return;

  size_t n = std::min<size_t>(queue_.size(), BATCH_SIZE);
  String body = "[";
  for (size_t i = 0; i < n; i++) { if (i) body += ","; body += queue_[i]; }
  body += "]";

  WiFiClientSecure tls;
  tls.setInsecure();                      // class project: skip certificate check
  HTTPClient http;
  String url = String(SUPABASE_URL) + "/rest/v1/readings?on_conflict=dedup_id";
  if (!http.begin(tls, url)) { retryAt = millis() + 10000; return; }
  http.addHeader("apikey", SUPABASE_KEY);
  if (strncmp(SUPABASE_KEY, "eyJ", 3) == 0) http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Prefer", "resolution=ignore-duplicates,return=minimal");
  http.setTimeout(15000);

  int code = http.POST(body);
  if (code == 200 || code == 201 || code == 204) {
    for (size_t i = 0; i < n; i++) queue_.pop_front();
    saved += n;
  } else if (code == 400 || code == 409 || code == 422) {   // bad data: retrying won't help
    Serial.printf("! rejected (%d): %s\n", code, http.getString().substring(0, 150).c_str());
    for (size_t i = 0; i < n; i++) queue_.pop_front();
    dropped += n;
  } else {                                                   // network / auth problem: retry later
    Serial.printf("! upload failed (%d %s), retry in 10 s\n", code,
                  code < 0 ? http.errorToString(code).c_str() : http.getString().substring(0, 120).c_str());
    retryAt = millis() + 10000;
  }
  http.end();
  digitalWrite(LED_PIN, LOW);
}

// ---------- Wi-Fi + MQTT keep-alive ----------
void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED) { wifiLostAt = 0; return; }
  if (!wifiLostAt) { wifiLostAt = millis(); Serial.println("! Wi-Fi lost, reconnecting..."); WiFi.reconnect(); }
  if (millis() - wifiLostAt > WIFI_GIVEUP_MS) { Serial.println("! no Wi-Fi for 5 min, restarting"); ESP.restart(); }
}

void ensureMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastMqttTry < 5000) return;
  lastMqttTry = millis();
  String id = "iot-esp32-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.print("Connecting to MQTT... ");
  if (mqtt.connect(id.c_str())) {
    for (size_t i = 0; i < N_TOPICS; i++) mqtt.subscribe(TOPICS[i].name, 0);
    Serial.printf("connected, subscribed to %u topics\n", (unsigned)N_TOPICS);
  } else {
    Serial.printf("failed (state %d), retry in 5 s\n", mqtt.state());
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("\n=== ESP32 IoT collector ===");

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Wi-Fi");
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED) {
    delay(500); Serial.print(".");
    if (millis() - t0 > 30000) { Serial.println("\n! Wi-Fi failed, restarting"); ESP.restart(); }
  }
  Serial.printf("\nWi-Fi connected, IP %s, signal %d dBm\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(4096);   // messages are ~1.3 KB; the default 256 B would drop them silently
  mqtt.setKeepAlive(60);
  mqtt.setCallback(onMessage);
}

void loop() {
  ensureWifi();
  ensureMqtt();
  mqtt.loop();
  uploadBatch();

  if (millis() - lastStatus > 60000) {
    lastStatus = millis();
    Serial.printf("--- up %lu min | received %u | saved %u | waiting %u | dropped %u | free heap %u B\n",
                  (unsigned long)(millis() / 60000), (unsigned)received, (unsigned)saved,
                  (unsigned)queue_.size(), (unsigned)dropped, (unsigned)ESP.getFreeHeap());
  }
  if (millis() > RESTART_AFTER_MS && queue_.empty()) { Serial.println("Daily restart"); delay(200); ESP.restart(); }
}