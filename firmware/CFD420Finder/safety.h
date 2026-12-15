// =============================================================================
//  CFD-420Finder - read-only request firewall
//
//  EVERY request that leaves this device for the vehicle passes through
//  cfdCheckRequest(). It is an allow-list: anything not explicitly listed is
//  refused. The web app enforces the same list (js/protocol/safety.js), so a
//  modified web app still cannot get a write/clear/actuate command past the
//  firmware.
//
//  Allowed (all read-only):
//    01  current data (PIDs)              06  on-board monitor test results
//    02  freeze-frame data                07  pending DTCs
//    03  stored (confirmed) DTCs          09  vehicle information (VIN, CALID...)
//    0A  permanent DTCs                   22  UDS ReadDataByIdentifier (optional)
//
//  Always refused (non-exhaustive):
//    04  clear DTCs / reset monitors      08  control of on-board system
//    10  diagnostic session control       11  ECU reset
//    14  clear diagnostic information     27  security access
//    28  communication control            2E  write data by identifier
//    2F  I/O control (actuator tests)     31  routine control
//    34-37 download/upload (flashing)     3B/3D write memory
//    85  control DTC setting              and every AT/ST interpreter command
// =============================================================================
#pragma once
#include <Arduino.h>
#include "config.h"

enum CfdVerdict : uint8_t {
  CFD_ALLOW = 0,
  CFD_BLOCK_SERVICE,     // service not on the allow-list
  CFD_BLOCK_LENGTH,      // malformed length for that service
  CFD_BLOCK_TARGET       // physical addressing not allowed for this service
};

inline CfdVerdict cfdCheckRequest(const uint8_t* b, uint8_t n, bool targeted) {
  if (n < 1 || n > 7) return CFD_BLOCK_LENGTH;
  switch (b[0]) {
    case 0x01: return (n >= 2 && n <= 7) ? CFD_ALLOW : CFD_BLOCK_LENGTH;  // up to 6 PIDs
    case 0x02: return (n == 2 || n == 3) ? CFD_ALLOW : CFD_BLOCK_LENGTH;  // PID [+frame]
    case 0x03:
    case 0x07:
    case 0x0A: return (n == 1) ? CFD_ALLOW : CFD_BLOCK_LENGTH;
    case 0x06: return (n == 2) ? CFD_ALLOW : CFD_BLOCK_LENGTH;
    case 0x09: return (n == 2) ? CFD_ALLOW : CFD_BLOCK_LENGTH;
#if ALLOW_UDS_READ_DID
    case 0x22: return (n == 3) ? CFD_ALLOW : CFD_BLOCK_LENGTH;            // exactly one DID
#endif
    default:   return CFD_BLOCK_SERVICE;
  }
  (void)targeted;
}

inline const __FlashStringHelper* cfdVerdictText(CfdVerdict v) {
  switch (v) {
    case CFD_BLOCK_SERVICE: return F("BLOCKED_SERVICE");
    case CFD_BLOCK_LENGTH:  return F("BLOCKED_LENGTH");
    case CFD_BLOCK_TARGET:  return F("BLOCKED_TARGET");
    default:                return F("OK");
  }
}
