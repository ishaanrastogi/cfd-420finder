// =============================================================================
//  CFD-420Finder · SerialLinkTest
//
//  STEP 1 of the build: proves the Arduino <-> computer USB serial link on its
//  own, before any OBD hardware or the Chrome app is involved.
//
//  * Needs only the Arduino and a USB cable. Nothing else is connected.
//  * Produces NO vehicle data of any kind. Vehicle commands are refused with
//    "NOLINK", so nothing can be mistaken for a car.
//  * Speaks the same line protocol as the main firmware (115200 8N1, '\n'),
//    so the PC test tool and the web app's link test can check it:
//       python3 tools/serial_link_test.py --port <PORT>
//
//  Commands:  HELLO  PING  ECHO <text>  BURST <n>  STATS  DIAG
//  Licence: MIT · CFD CREW
// =============================================================================
#include <Arduino.h>

#define LINKTEST_VERSION "1.1.0"
#define HOST_BAUD        115200
#define LINE_MAX         96
#define BURST_MAX        2000

static char     s_line[LINE_MAX + 1];
static uint8_t  s_len = 0;
static bool     s_overflow = false;
static uint32_t s_rxLines = 0, s_rxOverflows = 0, s_rxBad = 0, s_rxBytes = 0;

static void printHexByte(uint8_t b) {
  static const char h[] = "0123456789ABCDEF";
  Serial.write(h[b >> 4]);
  Serial.write(h[b & 0x0F]);
}

// CRC-8, polynomial 0x07 (same as main firmware and tools/serial_link_test.py)
static uint8_t crc8(const uint8_t* d, uint8_t n) {
  uint8_t c = 0;
  for (uint8_t i = 0; i < n; i++) {
    c ^= d[i];
    for (uint8_t b = 0; b < 8; b++) c = (c & 0x80) ? (uint8_t)((c << 1) ^ 0x07) : (uint8_t)(c << 1);
  }
  return c;
}

static void cmdBurst(const char* args) {
  long n = atol(args);
  if (n < 1 || n > BURST_MAX) { Serial.print(F("E 0 BAD_BURST\n")); return; }
  uint32_t t0 = millis();
  uint8_t payload[16];
  for (long i = 0; i < n; i++) {
    for (uint8_t k = 0; k < sizeof(payload); k++) payload[k] = (uint8_t)(i * 31 + k * 7);
    Serial.print(F("B "));
    Serial.print(i);
    Serial.write(' ');
    printHexByte(crc8(payload, sizeof(payload)));
    Serial.write(' ');
    for (uint8_t k = 0; k < sizeof(payload); k++) printHexByte(payload[k]);
    Serial.write('\n');
  }
  Serial.print(F("BURST_END "));
  Serial.print(n);
  Serial.write(' ');
  Serial.print(millis() - t0);
  Serial.write('\n');
}

static void handleLine(char* line) {
  s_rxLines++;
  if (strncmp(line, "ECHO ", 5) == 0)  { Serial.print(line); Serial.write('\n'); return; }
  if (strncmp(line, "BURST ", 6) == 0) { cmdBurst(line + 6); return; }
  if (strncmp(line, "Q ", 2) == 0) {
    Serial.print(F("E "));
    Serial.print(strtoul(line + 2, nullptr, 10));
    Serial.print(F(" NOLINK\n"));
    return;
  }
  if (strcmp(line, "HELLO") == 0) { Serial.print(F("HELLO CFD420 " LINKTEST_VERSION " LINKTEST 1\n")); return; }
  if (strcmp(line, "PING") == 0)  { Serial.print(F("PONG ")); Serial.print(millis()); Serial.write('\n'); return; }
  if (strcmp(line, "INIT") == 0)  { Serial.print(F("LINK DOWN no_vehicle_interface_linktest_firmware\n")); return; }
  if (strcmp(line, "CLOSE") == 0) { Serial.print(F("LINK DOWN closed\n")); return; }
  if (strcmp(line, "VBAT") == 0)  { Serial.print(F("V NA\n")); return; }
  if (strcmp(line, "STATS") == 0) {
    Serial.print(F("STATS rx_lines=")); Serial.print(s_rxLines);
    Serial.print(F(" rx_bytes="));     Serial.print(s_rxBytes);
    Serial.print(F(" overflows="));    Serial.print(s_rxOverflows);
    Serial.print(F(" bad="));          Serial.print(s_rxBad);
    Serial.print(F(" uptime_ms="));    Serial.print(millis());
    Serial.print(F(" link=down\n"));
    return;
  }
  if (strcmp(line, "DIAG") == 0) {
    Serial.print(F("DIAG USB OK linktest_firmware_" LINKTEST_VERSION "\n"));
    Serial.print(F("DIAG MCU OK "));
#if defined(__AVR_ATmega2560__)
    Serial.print(F("ATmega2560"));
#elif defined(__AVR_ATmega328P__)
    Serial.print(F("ATmega328P"));
#elif defined(__AVR_ATmega32U4__)
    Serial.print(F("ATmega32U4"));
#else
    Serial.print(F("other"));
#endif
    Serial.write('\n');
    Serial.print(F("DIAG END\n"));
    return;
  }
  if (line[0] == 0) return;
  s_rxBad++;
  Serial.print(F("E 0 UNKNOWN_CMD\n"));
}

void setup() {
  pinMode(LED_BUILTIN, OUTPUT);
  Serial.begin(HOST_BAUD);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 2000) {}
  Serial.print(F("READY CFD420 " LINKTEST_VERSION " LINKTEST\n"));
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    s_rxBytes++;
    digitalWrite(LED_BUILTIN, HIGH);
    if (c == '\r') continue;
    if (c == '\n') {
      s_line[s_len] = 0;
      if (s_overflow) { s_rxOverflows++; Serial.print(F("E 0 LINE_TOO_LONG\n")); }
      else handleLine(s_line);
      s_len = 0;
      s_overflow = false;
      continue;
    }
    if (s_len < LINE_MAX) s_line[s_len++] = c;
    else s_overflow = true;
  }
  digitalWrite(LED_BUILTIN, LOW);
}
