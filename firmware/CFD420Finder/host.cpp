// =============================================================================
//  CFD-420Finder - USB host link (Arduino <-> computer)
//
//  Line protocol v1 (docs/03-architecture.md). Every command is one ASCII line
//  ending in '\n'. All handlers live here so the .ino stays tiny and the
//  Arduino prototype generator has nothing to guess.
// =============================================================================
#include "config.h"
#include "safety.h"
#include "backend.h"
#include "host.h"

CfdLink g_link = { false, FAM_NONE, "" };

static char     s_line[HOST_LINE_MAX + 1];
static uint8_t  s_len = 0;
static bool     s_overflow = false;
static uint32_t s_rxLines = 0, s_rxOverflows = 0, s_rxBad = 0;

// ----------------------------------------------------------------------------
//  Output helpers
// ----------------------------------------------------------------------------
static void printHexByte(uint8_t b) {
  static const char h[] = "0123456789ABCDEF";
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
  Serial.print(frames);
  Serial.write('\n');
}

void hostError(uint16_t seq, const __FlashStringHelper* code) {
  Serial.print(F("E "));
  Serial.print(seq);
  Serial.write(' ');
  Serial.print(code);
  Serial.write('\n');
}

void hostInfo(const __FlashStringHelper* msg) {
  Serial.print(F("I "));
  Serial.print(msg);
  Serial.write('\n');
}

void hostDiag(const __FlashStringHelper* item, bool ok, const char* detail) {
  Serial.print(F("DIAG "));
  Serial.print(item);
  Serial.print(ok ? F(" OK ") : F(" FAIL "));
  Serial.print(detail ? detail : "-");
  Serial.write('\n');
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
    Serial.print(g_link.protoName);
    Serial.write('\n');
  } else {
    Serial.print(F("LINK DOWN no_response\n"));
  }
}

long analogVbatMv() {
#if VBAT_ENABLED
  uint32_t acc = 0;
  for (uint8_t i = 0; i < 8; i++) acc += analogRead(VBAT_PIN);   // average out alternator ripple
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

// Even-length hex up to the next space -> bytes. Returns count or -1.
static int parseHexBytes(const char* s, uint8_t* out, uint8_t maxOut) {
  uint8_t n = 0;
  while (*s && *s != ' ') {
    int8_t hi = hexNibble(s[0]);
    if (hi < 0 || !s[1]) return -1;
    int8_t lo = hexNibble(s[1]);
    if (lo < 0 || n >= maxOut) return -1;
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

// CRC-8 (poly 0x07) used by the BURST link test; the PC tool recomputes it.
static uint8_t crc8(const uint8_t* d, uint8_t n) {
  uint8_t c = 0;
  for (uint8_t i = 0; i < n; i++) {
    c ^= d[i];
    for (uint8_t b = 0; b < 8; b++) c = (c & 0x80) ? (uint8_t)((c << 1) ^ 0x07) : (uint8_t)(c << 1);
  }
  return c;
}

// ----------------------------------------------------------------------------
//  Link-test commands (no vehicle involved): PING, ECHO, BURST, STATS
// ----------------------------------------------------------------------------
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

static void cmdStats() {
  Serial.print(F("STATS rx_lines=")); Serial.print(s_rxLines);
  Serial.print(F(" overflows="));     Serial.print(s_rxOverflows);
  Serial.print(F(" bad=")); Serial.print(s_rxBad);
  Serial.print(F(" uptime_ms=")); Serial.print(millis());
  Serial.print(F(" link=")); Serial.print(g_link.up ? F("up") : F("down"));
  Serial.write('\n');
}

// ----------------------------------------------------------------------------
//  Vehicle request
// ----------------------------------------------------------------------------
static void cmdQuery(char* args) {
  // args: "<seq> <hex> [tx[:rx]]"
  char* p = args;
  uint16_t seq = (uint16_t)strtoul(p, &p, 10);
  while (*p == ' ') p++;

  uint8_t req[8];
  int n = parseHexBytes(p, req, sizeof(req));
  if (n <= 0) { hostError(seq, F("BADREQ")); s_rxBad++; return; }
  while (*p && *p != ' ') p++;
  while (*p == ' ') p++;

  uint32_t tx = 0, rx = 0;
  if (*p) {
    const char* e;
    if (!parseHexU32(p, tx, &e)) { hostError(seq, F("BADADDR")); return; }
    if (*e == ':' && !parseHexU32(e + 1, rx, &e)) { hostError(seq, F("BADADDR")); return; }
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
  s_rxLines++;
  if (strncmp(line, "Q ", 2) == 0)     { cmdQuery(line + 2); return; }
  if (strncmp(line, "ECHO ", 5) == 0)  { Serial.print(line); Serial.write('\n'); return; }
  if (strncmp(line, "BURST ", 6) == 0) { cmdBurst(line + 6); return; }
  if (strcmp(line, "HELLO") == 0) {
    Serial.print(F("HELLO CFD420 " CFD_FW_VERSION " "));
    Serial.print(backendName());
    Serial.write(' ');
    Serial.print(CFD_HOST_PROTO);
    Serial.write('\n');
    return;
  }
  if (strcmp(line, "PING") == 0)  { Serial.print(F("PONG ")); Serial.print(millis()); Serial.write('\n'); return; }
  if (strcmp(line, "STATS") == 0) { cmdStats(); return; }
  if (strcmp(line, "DIAG") == 0)  { backendDiag(); Serial.print(F("DIAG END\n")); return; }
  if (strcmp(line, "INIT") == 0)  { backendInit(); reportLink(); return; }
  if (strcmp(line, "CLOSE") == 0) { backendClose(); g_link.up = false; Serial.print(F("LINK DOWN closed\n")); return; }
  if (strcmp(line, "VBAT") == 0) {
    long mv = backendVbatMv();
    if (mv < 0) Serial.print(F("V NA\n"));
    else { Serial.print(F("V ")); Serial.print(mv); Serial.write('\n'); }
    return;
  }
  if (line[0] == 0) return;
  s_rxBad++;
  Serial.print(F("E 0 UNKNOWN_CMD\n"));
}

// ----------------------------------------------------------------------------
void hostSetup() {
  pinMode(LED_PIN, OUTPUT);
  Serial.begin(HOST_BAUD);
  uint32_t t0 = millis();
  while (!Serial && millis() - t0 < 2000) {}   // native-USB boards: wait briefly for the port
  backendSetup();
  Serial.print(F("READY CFD420 " CFD_FW_VERSION " "));
  Serial.print(backendName());
  Serial.write('\n');
}

void hostPoll() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      s_line[s_len] = 0;
      if (s_overflow) { s_rxOverflows++; Serial.print(F("E 0 LINE_TOO_LONG\n")); }
      else handleLine(s_line);
      s_len = 0;
      s_overflow = false;
      continue;
    }
    if (s_len < HOST_LINE_MAX) s_line[s_len++] = c;
    else s_overflow = true;
  }
  digitalWrite(LED_PIN, g_link.up && ((millis() >> 9) & 1));   // heartbeat while linked
}
