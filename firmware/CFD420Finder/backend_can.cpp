// =============================================================================
//  CFD-420Finder - Backend B: MCP2515 CAN controller (ISO 15765-4 only)
//
//  Library: "mcp_can" by coryjfowler  (Library Manager -> search "mcp_can")
//
//  Link detection follows ISO 15765-4 order: 500k/11-bit, 500k/29-bit,
//  250k/11-bit, 250k/29-bit. Before transmitting at a bit rate we first
//  LISTEN for 150 ms: if the bus is busy and we see clean frames we know the
//  rate is right; if we see none we try the request (the standard method).
//
//  ISO-TP: requests are always single frames (<= 7 bytes, enforced by
//  safety.h). For multi-frame replies we send the Flow Control frame
//  (30 00 00 = "send everything, no delay"), which is part of the read
//  protocol and changes nothing in the ECU. Reassembly happens in the web app.
// =============================================================================
#include "config.h"
#if CFD_BACKEND == BACKEND_CAN
#include "backend.h"
#include <SPI.h>
#include <mcp_can.h>

static MCP_CAN CAN0(MCP_CS_PIN);
static uint8_t s_rate = 0;          // CAN_500KBPS / CAN_250KBPS

const char* backendName() { return "MCP2515"; }

void backendSetup() {
  pinMode(MCP_INT_PIN, INPUT);
#if VBAT_ENABLED
  pinMode(VBAT_PIN, INPUT);
#endif
}

void backendClose() {
  CAN0.setMode(MCP_LISTENONLY);     // stop acknowledging frames; fully passive
  g_link.up = false;
  g_link.family = FAM_NONE;
}

static bool startController(uint8_t rate, uint8_t mode) {
  if (CAN0.begin(MCP_ANY, rate, MCP_CLOCK) != CAN_OK) return false;
  CAN0.setMode(mode);
  return true;
}

static void sendSingleFrame(uint32_t id, bool ext, const uint8_t* d, uint8_t n) {
  uint8_t f[8] = {0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55};  // ISO 15765-4 padding
  f[0] = n;
  memcpy(f + 1, d, n);
  CAN0.sendMsgBuf(id, ext ? 1 : 0, 8, f);
}

static bool isResponseId(uint32_t id, bool ext, uint32_t wantRx) {
  if (wantRx) return id == wantRx;
  if (!ext) return id >= 0x7E8 && id <= 0x7EF;
  return (id & 0x1FFFFF00UL) == 0x18DAF100UL;
}

// Flow-control target for an ECU's response id
static uint32_t fcIdFor(uint32_t rxId, bool ext, uint32_t tx) {
  if (tx) return tx;
  if (!ext) return rxId - 8;
  return 0x18DA00F1UL | ((rxId & 0xFF) << 8);
}

// Sends a request and streams every response frame to the host.
static uint16_t transact(uint16_t seq, const uint8_t* req, uint8_t n,
                         uint32_t tx, uint32_t rx, bool emit, bool* sawPositive) {
  bool ext = (g_link.family == FAM_CAN29);
  uint32_t reqId = tx ? tx : (ext ? 0x18DB33F1UL : 0x7DF);
  if (tx && !rx) rx = ext ? (0x18DAF100UL | ((tx >> 8) & 0xFF)) : tx + 8;

  // drain stale frames
  unsigned long id; uint8_t len; uint8_t buf[8];
  while (CAN0.checkReceive() == CAN_MSGAVAIL) CAN0.readMsgBuf(&id, &len, buf);

  sendSingleFrame(reqId, ext, req, n);
  uint32_t t0 = millis(), last = millis();
  uint32_t window = CAN_P2_MS;
  uint32_t cap = CAN_MAX_WAIT_MS;
  uint16_t frames = 0;

  while (millis() - last < window && millis() - t0 < cap) {
    if (CAN0.checkReceive() != CAN_MSGAVAIL) continue;
    CAN0.readMsgBuf(&id, &len, buf);
    bool idExt = (id & 0x80000000UL) != 0;
    uint32_t cid = id & 0x1FFFFFFFUL;
    if (idExt != ext || !isResponseId(cid, ext, rx) || len < 1) continue;

    last = millis();
    uint8_t pci = buf[0] >> 4;
    if (pci == 0x1) {                       // First Frame -> send Flow Control
      uint8_t fc[8] = {0x30, 0x00, 0x00, 0x55, 0x55, 0x55, 0x55, 0x55};
      CAN0.sendMsgBuf(fcIdFor(cid, ext, tx), ext ? 1 : 0, 8, fc);
    }
    // NRC 0x78 "response pending": stretch the window
    if (pci == 0x0 && len >= 4 && buf[1] == 0x7F && buf[3] == 0x78) { window = CAN_P2_EXT_MS; cap += CAN_P2_EXT_MS; }
    else if (pci == 0x0 || pci == 0x1 || pci == 0x2) { if (window == CAN_P2_EXT_MS) window = CAN_P2_MS; }
    if (pci == 0x0 && buf[1] == (uint8_t)(req[0] + 0x40) && sawPositive) *sawPositive = true;

    if (emit) {
      char hdr[10];
      if (ext) snprintf(hdr, sizeof(hdr), "%08lX", (unsigned long)cid);
      else     snprintf(hdr, sizeof(hdr), "%03lX", (unsigned long)cid);
      hostFrame(seq, hdr, buf, len);
    }
    frames++;
  }
  return frames;
}

bool backendInit() {
  struct Try { uint8_t rate; CfdFamily fam; const char* name; };
  static const Try tries[] = {
    { CAN_500KBPS, FAM_CAN11, "ISO15765-4-11/500" },
    { CAN_500KBPS, FAM_CAN29, "ISO15765-4-29/500" },
    { CAN_250KBPS, FAM_CAN11, "ISO15765-4-11/250" },
    { CAN_250KBPS, FAM_CAN29, "ISO15765-4-29/250" },
  };
  g_link.up = false;
  const uint8_t probe[] = { 0x01, 0x00 };

  for (uint8_t i = 0; i < sizeof(tries) / sizeof(tries[0]); i++) {
    // 1) passive listen: if this rate produces error-free frames, it is right
    if (!startController(tries[i].rate, MCP_LISTENONLY)) { hostInfo(F("mcp2515_not_found_check_wiring")); return false; }
    uint32_t t0 = millis(); uint16_t seen = 0;
    unsigned long id; uint8_t len; uint8_t buf[8];
    while (millis() - t0 < 150) {
      if (CAN0.checkReceive() == CAN_MSGAVAIL) { CAN0.readMsgBuf(&id, &len, buf); seen++; }
    }
    bool errors = CAN0.checkError() == CAN_CTRLERROR;
    if (seen == 0 && errors) continue;     // traffic exists but at a different rate

    // 2) active probe with 01 00 (standard ISO 15765-4 initialisation request)
    startController(tries[i].rate, MCP_NORMAL);
    g_link.family = tries[i].fam;
    bool positive = false;
    transact(0, probe, sizeof(probe), 0, 0, false, &positive);
    if (positive) {
      s_rate = tries[i].rate;
      strncpy(g_link.protoName, tries[i].name, sizeof(g_link.protoName) - 1);
      g_link.up = true;
      return true;
    }
  }
  backendClose();
  hostInfo(F("no_iso15765_response_vehicle_may_use_legacy_protocol"));
  return false;
}

void backendRequest(uint16_t seq, const uint8_t* req, uint8_t n, uint32_t tx, uint32_t rx) {
  if (CAN0.checkError() == CAN_CTRLERROR) {
    uint8_t tec = CAN0.errorCountTX();
    if (tec > 127) { g_link.up = false; hostError(seq, F("LINKLOST")); return; }
  }
  uint16_t frames = transact(seq, req, n, tx, rx, true, nullptr);
  if (frames == 0) hostError(seq, F("NODATA"));
  else hostDone(seq, frames);
}

long backendVbatMv() { return analogVbatMv(); }

#endif  // BACKEND_CAN
