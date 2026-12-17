// =============================================================================
//  CFD-420Finder firmware v1.1  -  read-only OBD-II bridge (car ECU <-> computer)
//  (c) CFD CREW. MIT licence.
//
//  Signal path:
//     Chrome web app  <--USB CDC 115200 8N1, text lines-->  Arduino (this sketch)
//     Arduino         <--UART (Build A) or SPI (Build B)-->  OBD interface
//     OBD interface   <--OBD-II pins 6/14 (CAN), 7/15 (K/L), 2/10 (J1850)-->  ECUs
//
//  Files:
//     config.h        build options  (EDIT THIS: backend, pins, clock)
//     safety.h        read-only allow-list applied to every vehicle request
//     host.cpp/.h     USB line protocol, command parser, link-test commands
//     backend.h       interface every vehicle backend implements
//     backend_elm.cpp Build A: STN1110 / STN2120 / ELM327 interpreter on UART
//     backend_can.cpp Build B: MCP2515 CAN controller + transceiver on SPI
//
//  Host commands: HELLO  INIT  CLOSE  Q <seq> <hex> [tx[:rx]]  VBAT  DIAG
//                 PING  ECHO <text>  BURST <n>  STATS
//  Full specification: docs/03-architecture.md
//
//  Before flashing this sketch, verify the USB link on its own with
//  firmware/SerialLinkTest and tools/serial_link_test.py (docs/06-flashing-and-testing.md).
// =============================================================================
#include "config.h"
#include "host.h"

void setup() {
  hostSetup();
}

void loop() {
  hostPoll();
}
