#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <ArduinoJson.h>

// --- CONFIGURACIÓN WI-FI, SERVIDOR Y SEGURIDAD ---

const char* WIFI_SSID = "BUITRAGO";
const char* WIFI_PASSWORD = "80764838";

// Endpoint completo en Railway (HTTPS)
const char* SERVER_URL = "https://proyectoiot-production-a3c27445.up.railway.app/api/verificar-acceso";

const char* API_KEY = "Gabb0340";

// --- DEFINICIÓN DE PINES ---
#define RST_PIN     4
#define SS_PIN      5
#define BUZZER_PIN  25
#define RELAY_PIN   26

MFRC522 mfrc522(SS_PIN, RST_PIN);
LiquidCrystal_I2C lcd(0x27, 16, 2);

// Helper para escribir hasta 16 caracteres por fila sin desbordes
void escribirLCD(const char* fila0, const char* fila1) {
  char buf0[17];
  char buf1[17];
  snprintf(buf0, sizeof(buf0), "%-16.16s", fila0 ? fila0 : "");
  snprintf(buf1, sizeof(buf1), "%-16.16s", fila1 ? fila1 : "");

  lcd.setCursor(0, 0);
  lcd.print(buf0);
  lcd.setCursor(0, 1);
  lcd.print(buf1);
}

void sonarBuzzer(int duracionMs) {
  digitalWrite(BUZZER_PIN, LOW);  // Lógica invertida: LOW enciende
  delay(duracionMs);
  digitalWrite(BUZZER_PIN, HIGH); // HIGH apaga
}

bool conectarWiFi() {
  lcd.clear();
  escribirLCD("Conectando WiFi", WIFI_SSID);
  Serial.print("Conectando a Wi-Fi: ");
  Serial.println(WIFI_SSID);

  WiFi.disconnect();
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  unsigned long inicio = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - inicio < 15000) {
    delay(500);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    String ipStr = WiFi.localIP().toString();
    Serial.println("\nWi-Fi conectado!");
    Serial.print("IP del ESP32: ");
    Serial.println(ipStr);

    lcd.clear();
    escribirLCD("WiFi Conectado!", ipStr.c_str());
    delay(2500);
    lcd.clear();
    return true;
  }

  Serial.println("\nNo se pudo conectar al Wi-Fi");
  lcd.clear();
  escribirLCD("Sin Conexion WiFi", "Reintente luego");
  delay(1500);
  return false;
}

void consultarServidor(String uid) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi desconectado, reintentando...");
    if (!conectarWiFi()) {
      return;
    }
  }

  lcd.clear();
  escribirLCD("Validando UID...", uid.c_str());

  WiFiClientSecure client;
  client.setInsecure(); // Permite conexión HTTPS sin incrustar certificado raíz

  HTTPClient http;
  http.setTimeout(8000); // 8 segundos para cubrir latencia de red o despertar de contenedor

  if (!http.begin(client, SERVER_URL)) {
    Serial.println("No se pudo iniciar la conexión HTTP/HTTPS");
    lcd.clear();
    escribirLCD("Error HTTPClient", "Reintente");
    delay(1500);
    return;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-api-key", API_KEY);

  // Armar JSON: {"uid":"XXXXXXXX"}
  JsonDocument docEnvio;
  docEnvio["uid"] = uid;
  String payload;
  serializeJson(docEnvio, payload);

  Serial.print("Enviando POST a ");
  Serial.print(SERVER_URL);
  Serial.print(" -> ");
  Serial.println(payload);

  int httpResponseCode = http.POST(payload);

  if (httpResponseCode > 0) {
    String respuesta = http.getString();
    Serial.print("Codigo HTTP: ");
    Serial.println(httpResponseCode);
    Serial.print("Respuesta servidor: ");
    Serial.println(respuesta);

    if (httpResponseCode == 429) {
      lcd.clear();
      escribirLCD("Limite Excedido", "Espere 1 min");
      for (int i = 0; i < 2; i++) {
        sonarBuzzer(100);
        delay(100);
      }
      delay(1500);
    } else if (httpResponseCode == 401) {
      lcd.clear();
      escribirLCD("Error Clave API", "No Autorizado");
      for (int i = 0; i < 2; i++) {
        sonarBuzzer(100);
        delay(100);
      }
      delay(1500);
    } else {
      JsonDocument docResp;
      DeserializationError error = deserializeJson(docResp, respuesta);

      if (!error) {
        bool acceso = docResp["acceso"] | false;
        const char* mensaje = docResp["mensaje"] | "Sin mensaje";
        const char* nombre = docResp["nombre"] | "";

        if (acceso) {
          const char* textoFila1 = (strlen(nombre) > 0) ? nombre : mensaje;
          lcd.clear();
          escribirLCD("Acceso Concedido", textoFila1);

          sonarBuzzer(150);

          digitalWrite(RELAY_PIN, HIGH);
          delay(3000);
          digitalWrite(RELAY_PIN, LOW);
        } else {
          lcd.clear();
          escribirLCD("Acceso Denegado", mensaje);

          for (int i = 0; i < 2; i++) {
            sonarBuzzer(100);
            delay(100);
          }
          delay(1500);
        }
      } else {
        Serial.print("Error al parsear JSON: ");
        Serial.println(error.c_str());
        lcd.clear();
        escribirLCD("Error de JSON", error.c_str());
        delay(1500);
      }
    }
  } else {
    Serial.print("Error en peticion HTTP: ");
    Serial.println(http.errorToString(httpResponseCode));
    char errBuf[17];
    snprintf(errBuf, sizeof(errBuf), "Codigo: %d", httpResponseCode);
    lcd.clear();
    escribirLCD("Error Red/API", errBuf);
    delay(2000);
  }

  http.end();
}

void setup() {
  Serial.begin(115200);
  while (!Serial);

  SPI.begin();
  mfrc522.PCD_Init();

  lcd.init();
  lcd.backlight();

  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(RELAY_PIN, OUTPUT);

  digitalWrite(BUZZER_PIN, HIGH); // Apagado inicial (lógica invertida)
  digitalWrite(RELAY_PIN, LOW);   // Relé apagado inicial

  lcd.clear();
  escribirLCD("Sistema IoT", "Iniciando...");
  Serial.println("Sistema IoT Iniciando...");

  sonarBuzzer(200);
  delay(1200);

  conectarWiFi();
}

void loop() {
  escribirLCD("Acercar Tarjeta", "");

  if (!mfrc522.PICC_IsNewCardPresent()) {
    return;
  }

  if (!mfrc522.PICC_ReadCardSerial()) {
    return;
  }

  String uidString = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    uidString += String(mfrc522.uid.uidByte[i] < 0x10 ? "0" : "");
    uidString += String(mfrc522.uid.uidByte[i], HEX);
  }
  uidString.toUpperCase();

  Serial.print("UID Detectado: ");
  Serial.println(uidString);

  consultarServidor(uidString);

  mfrc522.PICC_HaltA();
  mfrc522.PCD_StopCrypto1();

  delay(800);
  lcd.clear();
}