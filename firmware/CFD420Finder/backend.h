// =============================================================================
//  CFD-420Finder - backend interface
//
//  A backend owns the vehicle side (interpreter chip or CAN controller). It
//  never decodes OBD data; it only moves raw frames. Decoding happens in the
//  web app, where it is easier to update and test.
//
//  Output to the host (see docs/03-architecture.md):
//    F <seq> <header-hex> <data-hex>   one raw frame (CAN: PCI byte included,
//                                      legacy: header + data, checksum removed)
//    D <seq> <frameCount>              request finished
//    E <seq> <code>                    request failed
// =============================================================================
#pragma once
#include <Arduino.h>
#include "config.h"

// Link families reported to the host so it knows how to reassemble frames.
enum CfdFamily : uint8_t { FAM_NONE = 0, FAM_CAN11, FAM_CAN29, FAM_LEGACY };

struct CfdLink {
  bool      up;
  CfdFamily family;
  char      protoName[24];   // e.g. "ISO15765-11/500", "ISO14230-FAST"
};

extern CfdLink g_link;

// ---- implemented by exactly one backend_*.cpp ------------------------------
void        backendSetup();
const char* backendName();
// Try to establish communication with the vehicle. Fills g_link.
bool        backendInit();
// Drop the vehicle link (passive: stops talking, sends nothing to the car).
void        backendClose();
// Send one already-validated request. txId/rxId are 0 for functional (broadcast)
// addressing. Emits F/D/E lines itself.
void        backendRequest(uint16_t seq, const uint8_t* req, uint8_t n,
                           uint32_t txId, uint32_t rxId);
// Battery / OBD pin-16 voltage in millivolts, or -1 if unavailable.
long        backendVbatMv();
// Hardware self-test of the Arduino <-> interface wiring. Must NOT transmit
// anything onto the vehicle bus. Prints "DIAG <item> <result> ..." lines.
void        backendDiag();

// ---- helpers shared by backends (CFD420Finder.ino) -------------------------
void hostFrame(uint16_t seq, const char* hdr, const uint8_t* d, uint8_t n);
void hostDone(uint16_t seq, uint16_t frames);
void hostError(uint16_t seq, const __FlashStringHelper* code);
void hostInfo(const __FlashStringHelper* msg);
void hostDiag(const __FlashStringHelper* item, bool ok, const char* detail);
long analogVbatMv();
