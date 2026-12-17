// Native (PC) unit test of the firmware's read-only allow-list, compiled
// directly from firmware/CFD420Finder/safety.h:
//   g++ -std=c++11 -I tests/firmware/shim -I firmware/CFD420Finder tests/firmware/test_safety.cpp -o /tmp/t && /tmp/t
#include "safety.h"
#include <cstdio>
static int fails = 0;
static void expect(bool c, const char* what) { if (!c) { std::printf("FAIL %s\n", what); fails++; } }
int main() {
  const uint8_t ok[][7] = {{0x01,0x0C},{0x03},{0x07},{0x0A},{0x09,0x02},{0x22,0xF1,0x90},{0x02,0x02,0x00}};
  const uint8_t okn[] = {2,1,1,1,2,3,3};
  for (int i = 0; i < 7; i++) expect(cfdCheckRequest(ok[i], okn[i], false) == CFD_ALLOW, "read service allowed");
  const uint8_t bad[] = {0x04,0x08,0x10,0x11,0x14,0x27,0x28,0x2E,0x2F,0x31,0x34,0x35,0x36,0x37,0x3B,0x3D,0x85,0x3E};
  for (uint8_t s : bad) { uint8_t r[3] = {s, 0x01, 0x02}; expect(cfdCheckRequest(r, 3, false) == CFD_BLOCK_SERVICE, "write/control service blocked"); }
  // every service byte that is not on the list is blocked
  for (int s = 0; s < 256; s++) { uint8_t r[3] = {(uint8_t)s, 0, 0}; for (uint8_t n = 1; n <= 3; n++) if (cfdCheckRequest(r, n, false) == CFD_ALLOW) { if (!(s==1||s==2||s==3||s==6||s==7||s==9||s==0x0A||s==0x22)) { std::printf("FAIL unexpected allow 0x%02X\n", s); fails++; } } }
  uint8_t l1[2] = {0x03, 0x00}; expect(cfdCheckRequest(l1, 2, false) == CFD_BLOCK_LENGTH, "03 with extra byte");
  uint8_t l2[8] = {1,1,2,3,4,5,6,7}; expect(cfdCheckRequest(l2, 8, false) == CFD_BLOCK_LENGTH, "8-byte request");
  std::printf(fails ? "%d firmware safety test(s) FAILED\n" : "firmware safety tests passed\n", fails);
  return fails ? 1 : 0;
}
