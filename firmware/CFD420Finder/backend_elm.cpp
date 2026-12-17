// =============================================================================
//  CFD-420Finder - Backend A: STN1110 / STN2120 / ELM327 interpreter (UART)
//
//  The interpreter chip handles the physical layers and protocol timing for
//  every OBD-II protocol. This file only:
//    * configures it for raw, header-on output (ATH1 ATS1),
//    * forwards validated hex requests,
//    * splits each response line into header + data and emits F lines.
//
//  Only AT commands that change *interpreter* settings are used. None of them
//  reach the vehicle except the requests already checked by safety.h.
// =============================================================================
#include "config.h"
#if CFD_BACKEND == BACKEND_ELM
#include "backend.h"

// Boards without a second hardware UART (Uno, Nano, Pro Mini) fall back to
// SoftwareSerial automatically; on those keep ELM_BAUD at 9600.
#if ELM_USE_SOFTSERIAL || !defined(HAVE_HWSERIAL1)
  #include <SoftwareSerial.h>
  static SoftwareSerial elm(ELM_SOFT_RX_PIN, ELM_SOFT_TX_PIN);
#else
  #define elm Serial1
#endif

#if defined(RAMEND) && RAMEND < 0x1000            // 2 KB / 2.5 KB RAM boards
static char     s_buf[380];      // one full interpreter reply (up to the '>' prompt)
#else
static char     s_buf[700];
#endif
static uint16_t s_bufLen;

const char* backendName() { return "STN-ELM"; }

// Sends a command and collects the reply until the '>' prompt. Returns false on timeout.
static bool elmCmd(const char* cmd, uint32_t timeoutMs = ELM_CMD_TIMEOUT_MS) {
  while (elm.available()) elm.read();          // flush stale bytes
  elm.print(cmd);
  elm.print('\r');
  s_bufLen = 0;
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    while (elm.available()) {
      char c = (char)elm.read();
      if (c == '>') { s_buf[s_bufLen] = 0; return true; }
      if (c == 0) continue;
      if (s_bufLen < sizeof(s_buf) - 1) s_buf[s_bufLen++] = c;
      t0 = millis();               // timeout counts from the last byte received
    }
  }
  s_buf[s_bufLen] = 0;
  return false;
}

static bool replyHas(const char* token) { return strstr(s_buf, token) != nullptr; }

void backendSetup() {
  elm.begin(ELM_BAUD);
#if !(ELM_USE_SOFTSERIAL || !defined(HAVE_HWSERIAL1))
  // The STN1110 UART TX is open-drain (datasheet: needs a pull-up). Breakout
  // boards normally fit one; enabling the AVR's internal pull-up on the RX1
  // pin as well keeps the line at a clean 5 V-logic HIGH. The USART still
  // owns the pin; only the pull-up bit is set. (SoftwareSerial does this itself.)
  #if defined(__AVR_ATmega2560__) || defined(__AVR_ATmega1280__)
  pinMode(19, INPUT_PULLUP);                       // Mega RX1
  #elif defined(__AVR_ATmega32U4__)
  pinMode(0, INPUT_PULLUP);                        // Leonardo / Micro RX1
  #endif
#endif
}

void backendClose() {
  // "Protocol close": the interpreter stops keep-alive messages. Sends nothing to the ECU.
  elmCmd("ATPC", 1000);
  g_link.up = false;
  g_link.family = FAM_NONE;
}

static void setProto(uint8_t dpn) {
  // ATDPN -> 1..9 (prefixed with 'A' when found by auto-search)
  g_link.family = FAM_LEGACY;
  const char* name = "UNKNOWN";
  switch (dpn) {
    case 1: name = "SAE-J1850-PWM"; break;
    case 2: name = "SAE-J1850-VPW"; break;
    case 3: name = "ISO9141-2"; break;
    case 4: name = "ISO14230-4-5BAUD"; break;
    case 5: name = "ISO14230-4-FAST"; break;
    case 6: name = "ISO15765-4-11/500"; g_link.family = FAM_CAN11; break;
    case 7: name = "ISO15765-4-29/500"; g_link.family = FAM_CAN29; break;
    case 8: name = "ISO15765-4-11/250"; g_link.family = FAM_CAN11; break;
    case 9: name = "ISO15765-4-29/250"; g_link.family = FAM_CAN29; break;
    default: g_link.family = FAM_NONE; break;
  }
  strncpy(g_link.protoName, name, sizeof(g_link.protoName) - 1);
}

bool backendInit() {
  g_link.up = false;
  // Reset interpreter (STN chips also accept ATZ). Not sent to the car.
  if (!elmCmd("ATZ", ELM_RESET_MS)) {
    // maybe it's sitting mid-command: try once more
    if (!elmCmd("ATZ", ELM_RESET_MS)) { hostInfo(F("interpreter_not_responding")); return false; }
  }
  elmCmd("ATE0", 1000);   // echo off
  elmCmd("ATL0", 1000);   // no linefeeds
  elmCmd("ATS1", 1000);   // spaces on (simplifies header split)
  elmCmd("ATH1", 1000);   // headers on (we need ECU addresses)
  elmCmd("ATCAF1", 1000); // CAN auto-formatting (interpreter does ISO-TP flow control)
  elmCmd("ATAT1", 1000);  // adaptive timing
  elmCmd("ATSP0", 1000);  // automatic protocol search

  // First request triggers protocol search (can take ~5-10 s on legacy buses)
  elmCmd("0100", 15000);
  if (replyHas("UNABLE") || replyHas("NO DATA") || replyHas("ERROR") || !replyHas("41")) {
    hostInfo(F("vehicle_not_responding_check_ignition"));
    return false;
  }
  if (!elmCmd("ATDPN", 1000)) return false;
  char* p = s_buf;
  while (*p == ' ' || *p == '\r' || *p == '\n' || *p == 'A') p++;
  uint8_t dpn = (*p >= '0' && *p <= '9') ? (*p - '0') : (*p == 'A' ? 10 : 0);
  setProto(dpn);
  if (g_link.family == FAM_NONE) { hostInfo(F("unsupported_protocol")); return false; }
  g_link.up = true;
  return true;
}

// Tokenises one reply line ("7E8 06 41 0C 1A F8 00 00") and emits an F line.
static bool emitLine(uint16_t seq, char* line) {
  char* tok[16];
  uint8_t nt = 0;
  for (char* t = strtok(line, " "); t && nt < 16; t = strtok(nullptr, " ")) tok[nt++] = t;
  if (nt == 0) return false;

  char hdr[12] = {0};
  uint8_t first;
  uint8_t data[12];
  uint8_t nd = 0;

  if (g_link.family == FAM_CAN11) {
    if (strlen(tok[0]) != 3) return false;
    strncpy(hdr, tok[0], 3);
    first = 1;
  } else if (g_link.family == FAM_CAN29) {
    if (nt < 5) return false;
    snprintf(hdr, sizeof(hdr), "%s%s%s%s", tok[0], tok[1], tok[2], tok[3]);
    first = 4;
  } else {
    if (nt < 5) return false;
    snprintf(hdr, sizeof(hdr), "%s%s%s", tok[0], tok[1], tok[2]);
    first = 3;
    nt--;                         // drop trailing checksum byte
  }
  for (uint8_t i = first; i < nt && nd < sizeof(data); i++) {
    if (strlen(tok[i]) != 2) return false;
    data[nd++] = (uint8_t)strtoul(tok[i], nullptr, 16);
  }
  if (nd == 0) return false;
  hostFrame(seq, hdr, data, nd);
  return true;
}

void backendRequest(uint16_t seq, const uint8_t* req, uint8_t n, uint32_t tx, uint32_t rx) {
  char cmd[24];
  char hex[3];

  // Physical addressing (CAN only): set header, receive filter and flow-control ID.
  if (tx) {
    if (g_link.family == FAM_CAN11) {
      if (!rx) rx = tx + 8;
      snprintf(cmd, sizeof(cmd), "ATSH%03lX", (unsigned long)tx);   elmCmd(cmd, 1000);
      snprintf(cmd, sizeof(cmd), "ATCRA%03lX", (unsigned long)rx);  elmCmd(cmd, 1000);
      snprintf(cmd, sizeof(cmd), "ATFCSH%03lX", (unsigned long)tx); elmCmd(cmd, 1000);
    } else {
      // 29-bit: tx like 18DA10F1 -> ATCP 18, ATSH DA10F1
      if (!rx) rx = 0x18DAF100UL | ((tx >> 8) & 0xFF);
      snprintf(cmd, sizeof(cmd), "ATCP%02lX", (unsigned long)((tx >> 24) & 0x1F)); elmCmd(cmd, 1000);
      snprintf(cmd, sizeof(cmd), "ATSH%06lX", (unsigned long)(tx & 0xFFFFFF));     elmCmd(cmd, 1000);
      snprintf(cmd, sizeof(cmd), "ATCRA%08lX", (unsigned long)rx);                 elmCmd(cmd, 1000);
      snprintf(cmd, sizeof(cmd), "ATFCSH%08lX", (unsigned long)tx);                elmCmd(cmd, 1000);
    }
    elmCmd("ATFCSD300000", 1000);
    elmCmd("ATFCSM1", 1000);
  }

  cmd[0] = 0;
  for (uint8_t i = 0; i < n; i++) { snprintf(hex, sizeof(hex), "%02X", req[i]); strcat(cmd, hex); }
  bool ok = elmCmd(cmd);

  // Always restore functional (broadcast) addressing.
  if (tx) {
    elmCmd("ATFCSM0", 1000);
    elmCmd("ATCRA", 1000);
    if (g_link.family == FAM_CAN29) { elmCmd("ATCP18", 1000); elmCmd("ATSHDB33F1", 1000); }
    else                            { elmCmd("ATSH7DF", 1000); }
  }

  if (!ok) { hostError(seq, F("TIMEOUT")); return; }

  // Interpret status words before frames
  if (strstr(s_buf, "NO DATA"))        { hostError(seq, F("NODATA")); return; }
  if (strstr(s_buf, "?"))              { hostError(seq, F("BADREQ")); return; }
  if (strstr(s_buf, "UNABLE TO CONNECT") || strstr(s_buf, "BUS ERROR") ||
      strstr(s_buf, "CAN ERROR") || strstr(s_buf, "BUS INIT: ...ERROR")) {
    g_link.up = false;
    hostError(seq, F("LINKLOST"));
    return;
  }
  if (strstr(s_buf, "BUFFER FULL"))    { hostError(seq, F("OVERFLOW")); return; }
  if (strstr(s_buf, "STOPPED"))        { hostError(seq, F("STOPPED")); return; }

  uint16_t frames = 0;
  char* save = s_buf;
  char* line;
  // split on CR
  while ((line = save) != nullptr) {
    char* cr = strchr(line, '\r');
    if (cr) { *cr = 0; save = cr + 1; } else save = nullptr;
    while (*line == ' ' || *line == '\n') line++;
    if (!*line || strncmp(line, "SEARCHING", 9) == 0 || strncmp(line, "BUS INIT", 8) == 0) continue;
    if (emitLine(seq, line)) frames++;
  }
  if (frames == 0) hostError(seq, F("NODATA"));
  else hostDone(seq, frames);
}

// Copies the reply into out as one line (CR/LF -> ' ', trimmed).
static void replyLine(char* out, uint8_t max) {
  uint8_t j = 0;
  for (uint16_t i = 0; i < s_bufLen && j < max - 1; i++) {
    char c = s_buf[i];
    if (c == '\r' || c == '\n') c = ' ';
    if (c == ' ' && (j == 0 || out[j - 1] == ' ')) continue;
    out[j++] = c;
  }
  while (j && out[j - 1] == ' ') j--;
  out[j] = 0;
}

void backendDiag() {
  char line[48];
  g_link.up = false;
  // 1) UART wiring: the interpreter must answer ATZ / ATI.
  bool ok = elmCmd("ATZ", ELM_RESET_MS) || elmCmd("ATZ", ELM_RESET_MS);
  if (!ok) {
    hostDiag(F("UART"), false, "no_reply_check_TX_RX_crossed_GND_and_ELM_BAUD");
    return;
  }
  elmCmd("ATE0", 1000);
  elmCmd("ATI", 1000);
  replyLine(line, sizeof(line));
  hostDiag(F("UART"), line[0] != 0, line);
  // 2) STN-specific ID (ELM327 clones answer '?')
  elmCmd("STI", 1000);
  replyLine(line, sizeof(line));
  hostDiag(F("STN_ID"), strchr(line, '?') == nullptr && line[0], line[0] ? line : "not_an_STN_chip");
  // 3) Supply voltage measured by the chip on OBD pin 16
  long mv = backendVbatMv();
  snprintf(line, sizeof(line), "%ld_mV", mv);
  hostDiag(F("VBAT"), mv > 9000, mv > 9000 ? line : "below_9V_not_plugged_into_car_or_pin16_fuse_blown");
  // 4) Protocol setting (does not contact the vehicle)
  elmCmd("ATDP", 1000);
  replyLine(line, sizeof(line));
  hostDiag(F("PROTOCOL_SETTING"), true, line);
}

long backendVbatMv() {
  // ATRV: interpreter measures OBD pin 16 itself (reply e.g. "12.6V")
  if (!elmCmd("ATRV", 1000)) return -1;
  char* p = s_buf;
  while (*p && (*p < '0' || *p > '9')) p++;
  if (!*p) return -1;
  float v = atof(p);
  return (long)(v * 1000.0f + 0.5f);
}

#endif  // BACKEND_ELM
