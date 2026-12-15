// =============================================================================
//  CFD-420Finder - Backend S: bench simulator (NO VEHICLE)
//
//  Lets you test USB + Web Serial + the whole web app with just an Arduino on
//  your desk. It answers like an ISO 15765-4 11-bit/500k car with an engine
//  ECU (7E8) and transmission ECU (7E9). Values are synthetic. The HELLO
//  banner reports backend "SIM" and the web app shows a SIMULATED badge.
// =============================================================================
#include "config.h"
#if CFD_BACKEND == BACKEND_SIM
#include "backend.h"

const char* backendName() { return "SIM"; }
void backendSetup() {}
void backendClose() { g_link.up = false; }

bool backendInit() {
  g_link.up = true;
  g_link.family = FAM_CAN11;
  strncpy(g_link.protoName, "SIM-ISO15765-11/500", sizeof(g_link.protoName) - 1);
  return true;
}

// Segment a payload into ISO-TP frames and emit them.
static uint16_t emitIsoTp(uint16_t seq, const char* hdr, const uint8_t* p, uint8_t n) {
  uint8_t f[8];
  if (n <= 7) {
    memset(f, 0x55, 8); f[0] = n; memcpy(f + 1, p, n);
    hostFrame(seq, hdr, f, 8);
    return 1;
  }
  uint16_t frames = 0;
  memset(f, 0x55, 8);
  f[0] = 0x10 | ((n >> 8) & 0x0F); f[1] = n & 0xFF; memcpy(f + 2, p, 6);
  hostFrame(seq, hdr, f, 8); frames++;
  uint8_t idx = 1, off = 6;
  while (off < n) {
    memset(f, 0x55, 8);
    f[0] = 0x20 | (idx & 0x0F);
    uint8_t c = (n - off) > 7 ? 7 : (n - off);
    memcpy(f + 1, p + off, c);
    hostFrame(seq, hdr, f, 8); frames++;
    off += c; idx++;
  }
  return frames;
}

static uint8_t simPid(uint8_t pid, uint8_t* o) {
  uint32_t t = millis();
  float phase = (t % 20000) / 20000.0f;                     // 20 s drive cycle
  float rpm = 800 + 2200 * (phase < 0.5f ? phase * 2 : (1 - phase) * 2);
  uint8_t spd = (uint8_t)((rpm - 800) / 25);
  switch (pid) {
    case 0x00: o[0]=0xBE; o[1]=0x3F; o[2]=0xB8; o[3]=0x13; return 4;   // 01-20 support
    case 0x20: o[0]=0x80; o[1]=0x07; o[2]=0xB0; o[3]=0x11; return 4;   // 21,2E,2F,30,31,33,34,3C,40
    case 0x40: o[0]=0x7E; o[1]=0xD0; o[2]=0x00; o[3]=0x00; return 4;
    case 0x01: o[0]=0x01; o[1]=0x07; o[2]=0x65; o[3]=0x00; return 4;   // 1 DTC, MIL off
    case 0x03: o[0]=0x02; o[1]=0x00; return 2;                          // closed loop
    case 0x04: o[0]=(uint8_t)(20 + phase * 120); return 1;
    case 0x05: o[0]=(uint8_t)(40 + 90 * (t < 120000UL ? t / 120000.0f : 1)); return 1;
    case 0x06: o[0]=0x84; return 1;    // +3.1 %
    case 0x07: o[0]=0x88; return 1;    // +6.3 %
    case 0x0B: o[0]=(uint8_t)(30 + phase * 60); return 1;
    case 0x0C: { uint16_t r = (uint16_t)(rpm * 4); o[0]=r>>8; o[1]=r&0xFF; return 2; }
    case 0x0D: o[0]=spd; return 1;
    case 0x0E: o[0]=(uint8_t)(128 + 20); return 1;
    case 0x0F: o[0]=(uint8_t)(40 + 30); return 1;
    case 0x10: { uint16_t m = (uint16_t)(rpm * 1.2f); o[0]=m>>8; o[1]=m&0xFF; return 2; }
    case 0x11: o[0]=(uint8_t)(30 + phase * 150); return 1;
    case 0x13: o[0]=0x33; return 1;
    case 0x14: o[0]=(uint8_t)((t / 300) % 2 ? 160 : 30); o[1]=0x80; return 2;
    case 0x15: o[0]=0x90; o[1]=0xFF; return 2;
    case 0x1C: o[0]=0x06; return 1;    // EOBD
    case 0x1F: { uint16_t s = t / 1000; o[0]=s>>8; o[1]=s&0xFF; return 2; }
    case 0x21: o[0]=0; o[1]=0; return 2;
    case 0x2E: o[0]=0x20; return 1;
    case 0x2F: o[0]=0x99; return 1;
    case 0x30: o[0]=0x2A; return 1;
    case 0x31: o[0]=0x02; o[1]=0x9E; return 2;   // 670 km since clear
    case 0x33: o[0]=101; return 1;
    case 0x34: o[0]=0x80; o[1]=0x00; o[2]=0x80; o[3]=0x00; return 4;
    case 0x3C: o[0]=0x1F; o[1]=0x40; return 2;
    case 0x42: { long mv = analogVbatMv(); if (mv < 0) mv = 14100; o[0]=mv>>8; o[1]=mv&0xFF; return 2; }
    case 0x43: o[0]=0; o[1]=60; return 2;
    case 0x44: o[0]=0x80; o[1]=0x00; return 2;
    case 0x45: o[0]=20; return 1;
    case 0x46: o[0]=62; return 1;
    case 0x47: o[0]=50; return 1;
    case 0x49: o[0]=40; return 1;
    case 0x4C: o[0]=30; return 1;
    default: return 0;
  }
}

void backendRequest(uint16_t seq, const uint8_t* req, uint8_t n, uint32_t tx, uint32_t rx) {
  (void)rx;
  uint8_t out[40];
  uint8_t len = 0;
  uint16_t frames = 0;
  const char* ecu = (tx == 0x7E1) ? "7E9" : "7E8";

  switch (req[0]) {
    case 0x01: {
      out[len++] = 0x41;
      for (uint8_t i = 1; i < n; i++) {
        uint8_t v[4]; uint8_t c = simPid(req[i], v);
        if (!c) continue;
        out[len++] = req[i]; memcpy(out + len, v, c); len += c;
      }
      if (len == 1) { hostError(seq, F("NODATA")); return; }
      frames += emitIsoTp(seq, ecu, out, len);
      if (n == 2 && req[1] == 0x00 && tx == 0) {           // TCM also answers 0100
        const uint8_t tcm[] = {0x41, 0x00, 0x98, 0x18, 0x00, 0x01};
        frames += emitIsoTp(seq, "7E9", tcm, sizeof(tcm));
      }
      break;
    }
    case 0x03: { const uint8_t r[] = {0x43, 0x01, 0x01, 0x71}; frames += emitIsoTp(seq, ecu, r, sizeof(r)); break; } // P0171
    case 0x07: { const uint8_t r[] = {0x47, 0x01, 0x03, 0x02}; frames += emitIsoTp(seq, ecu, r, sizeof(r)); break; } // P0302
    case 0x0A: { const uint8_t r[] = {0x4A, 0x00};             frames += emitIsoTp(seq, ecu, r, sizeof(r)); break; }
    case 0x09: {
      if (req[1] == 0x02) {
        const char* vin = "SMULATED0CFD42000";
        out[len++] = 0x49; out[len++] = 0x02; out[len++] = 0x01;
        for (uint8_t i = 0; i < 17; i++) out[len++] = vin[i];
      } else if (req[1] == 0x00) {
        out[len++]=0x49; out[len++]=0x00; out[len++]=0x55; out[len++]=0x40; out[len++]=0x00; out[len++]=0x00;
      } else if (req[1] == 0x0A) {
        const char* nm = "ECM-EngineControl";
        out[len++]=0x49; out[len++]=0x0A; out[len++]=0x01;
        for (uint8_t i = 0; i < 17; i++) out[len++] = nm[i];
      } else { hostError(seq, F("NODATA")); return; }
      frames += emitIsoTp(seq, ecu, out, len);
      break;
    }
    case 0x22: {  // negative response: requestOutOfRange (no manufacturer data in the simulator)
      const uint8_t r[] = {0x7F, 0x22, 0x31};
      frames += emitIsoTp(seq, ecu, r, sizeof(r));
      break;
    }
    default: hostError(seq, F("NODATA")); return;
  }
  hostDone(seq, frames);
}

long backendVbatMv() { long mv = analogVbatMv(); return mv > 1000 ? mv : 12600; }

#endif  // BACKEND_SIM
