// =============================================================================
//  CFD-420Finder firmware  -  read-only OBD-II gateway for Chrome Web Serial
//  (c) CFD CREW. Licence: MIT (see README.md)
//
//  The Arduino is a thin, safe gateway:
//     Chrome web app  <--USB serial 115200, text lines-->  Arduino
//     Arduino         <--UART or SPI-->  OBD interpreter / CAN controller
//     interpreter     <--OBD-II pins 6/14 (CAN), 7/15 (K/L), 2/10 (J1850)--> car
//
//  Host commands (one per line, '\n' terminated):
//     HELLO                      -> HELLO CFD420 <fw> <backend> <proto>
//     INIT                       -> LINK UP <family> <protocol> | LINK DOWN <reason>
//     CLOSE                      -> LINK DOWN closed
//     Q <seq> <hex> [tx[:rx]]    -> F/D/E lines (see backend.h)
//     VBAT                       -> V <millivolts> | V NA
//     PING                       -> PONG <uptime-ms>
//  Full specification: docs/03-architecture.md
// =============================================================================
#include "config.h"
#include "safety.h"
#include "backend.h"

CfdLink g_link = { false, FAM_NONE, "" };

static char     s_line[HOST_LINE_MAX + 1];
static uint8_t  s_len = 0;
static bool     s_overflow = false;
static uint32_t s_lastHostMs = 0;

// ----------------------------------------------------------------------------
//  Output helpers
// ----------------------------------------------------------------------------
static void printHexByte(uint8_t b) {
  const char* h = "0123456789ABCDEF";
  Serial.write(h[b >> 4]);
  Serial.write(h[b & 0x0F]);
}

void hostFrame(uint16_t seq, const char* hdr, const uint8_t* d, uint8_t n) {
  Serial.print(F("F "));
  Serial.print(seq);
  Serial.write(' ');
  Serial.print(hdr);
  Serial.write(' ');
  for (uint8_t i = 0; i < n; i++) printHexByte(d[i]);
  Serial.write('\n');
}

void hostDone(uint16_t seq, uint16_t frames) {
  Serial.print(F("D "));
  Serial.print(seq);
  Serial.write(' ');
  Serial.println(frames);
}

void hostError(uint16_t seq, const __FlashStringHelper* code) {
  Serial.print(F("E "));
  Serial.print(seq);
  Serial.write(' ');
  Serial.println(code);
}

void hostInfo(const __FlashStringHelper* msg) {
  Serial.print(F("I "));
  Serial.println(msg);
}

static const char* familyName(CfdFamily f) {
  switch (f) {
    case FAM_CAN11:  return "CAN11";
    case FAM_CAN29:  return "CAN29";
    case FAM_LEGACY: return "LEGACY";
    default:         return "NONE";
  }
}

static void reportLink() {
  if (g_link.up) {
    Serial.print(F("LINK UP "));
    Serial.print(familyName(g_link.family));
    Serial.write(' ');
    Serial.println(g_link.protoName);
  } else {
    Serial.println(F("LINK DOWN no_response"));
  }
}

long analogVbatMv() {
#if VBAT_ENABLED
  // average 8 samples to suppress alternator ripple
  uint32_t acc = 0;
  for (uint8_t i = 0; i < 8; i++) acc += analogRead(VBAT_PIN);
  float vAdc = (acc / 8.0f) * (VBAT_ADC_REF / 1023.0f);
  float vBat = vAdc * (VBAT_R_TOP + VBAT_R_BOTTOM) / VBAT_R_BOTTOM;
  return (long)(vBat * 1000.0f + 0.5f);
#else
  return -1;
#endif
}

// ----------------------------------------------------------------------------
//  Parsing helpers
// ----------------------------------------------------------------------------
static int8_t hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

// Parses an even-length hex string into bytes. Returns byte count or -1.
static int parseHexBytes(const char* s, uint8_t* out, uint8_t maxOut) {
  uint8_t n = 0;
  while (*s && *s != ' ') {
    int8_t hi = hexNibble(s[0]);
    if (hi < 0 || !s[1]) return -1;
    int8_t lo = hexNibble(s[1]);
    if (lo < 0) return -1;
    if (n >= maxOut) return -1;
    out[n++] = (uint8_t)((hi << 4) | lo);
    s += 2;
  }
  return n;
}

static bool parseHexU32(const char* s, uint32_t& out, const char** end) {
  out = 0;
  uint8_t digits = 0;
  while (*s && *s != ' ' && *s != ':') {
    int8_t v = hexNibble(*s);
    if (v < 0 || digits >= 8) return false;
    out = (out << 4) | (uint8_t)v;
    s++;
    digits++;
  }
  *end = s;
  return digits > 0;
}

// ----------------------------------------------------------------------------
//  Command handlers
// ----------------------------------------------------------------------------
static void cmdQuery(char* args) {
  // args: "<seq> <hex> [tx[:rx]]"
  char* p = args;
  uint16_t seq = (uint16_t)strtoul(p, &p, 10);
  while (*p == ' ') p++;

  uint8_t req[8];
  int n = parseHexBytes(p, req, sizeof(req));
  if (n <= 0) { hostError(seq, F("BADREQ")); return; }
  while (*p && *p != ' ') p++;
  while (*p == ' ') p++;

  uint32_t tx = 0, rx = 0;
  if (*p) {
    const char* e;
    if (!parseHexU32(p, tx, &e)) { hostError(seq, F("BADADDR")); return; }
    if (*e == ':') {
      if (!parseHexU32(e + 1, rx, &e)) { hostError(seq, F("BADADDR")); return; }
    }
  }

  CfdVerdict v = cfdCheckRequest(req, (uint8_t)n, tx != 0);
  if (v != CFD_ALLOW) { hostError(seq, cfdVerdictText(v)); return; }
  if (!g_link.up)     { hostError(seq, F("NOLINK")); return; }
  if (tx != 0 && g_link.family == FAM_LEGACY) { hostError(seq, F("UNSUPPORTED_TARGET")); return; }

  digitalWrite(LED_PIN, HIGH);
  backendRequest(seq, req, (uint8_t)n, tx, rx);
  digitalWrite(LED_PIN, LOW);
}

static void handleLine(char* line) {
  // upper-case the command word only
  if (strncmp(line, "Q ", 2) == 0) { cmdQuery(line + 2); return; }
  if (strcmp(line, "HELLO") == 0) {
    Serial.print(F("HELLO CFD420 "));
    Serial.print(F(CFD_FW_VERSION));
    Serial.write(' ');
    Serial.print(backendName());
    Serial.write(' ');
    Serial.println(CFD_HOST_PROTO);
    return;
  }
  if (strcmp(line, "INIT") == 0)  { backendInit(); reportLink(); return; }
  if (strcmp(line, "CLOSE") == 0) { backendClose(); g_link.up = false; Serial.println(F("LINK DOWN closed")); return; }
  if (strcmp(line, "VBAT") == 0) {
    long mv = backendVbatMv();
    if (mv < 0) Serial.println(F("V NA"));
    else { Serial.print(F("V ")); Serial.println(mv); }
    return;
  }
  if (strcmp(line, "PING") == 0) { Serial.print(F("PONG ")); Serial.println(millis()); return; }
  if (line[0] == 0) return;
  Serial.println(F("E 0 UNKNOWN_CMD"));
}

// ----------------------------------------------------------------------------
void setup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(HOST_BAUD);
  // Leonardo/Micro: wait briefly for USB CDC, but never block forever
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 2000) {}
  backendSetup();
  Serial.print(F("READY CFD420 "));
  Serial.print(F(CFD_FW_VERSION));
  Serial.write(' ');
  Serial.println(backendName());
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    s_lastHostMs = millis();
    if (c == '\r') continue;
    if (c == '\n') {
      s_line[s_len] = 0;
      if (s_overflow) Serial.println(F("E 0 LINE_TOO_LONG"));
      else handleLine(s_line);
      s_len = 0;
      s_overflow = false;
      continue;
    }
    if (s_len < HOST_LINE_MAX) s_line[s_len++] = c;
    else s_overflow = true;
  }
  // heartbeat LED when idle and linked
  digitalWrite(LED_PIN, g_link.up && ((millis() >> 9) & 1));
}
