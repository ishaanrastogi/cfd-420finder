// =============================================================================
//  CFD-420Finder firmware - build configuration
//  Edit this file (only) to match your hardware build. See docs/01-hardware.md.
// =============================================================================
#pragma once

#define CFD_FW_VERSION      "1.1.0"
#define CFD_HOST_PROTO      1          // version of the USB line protocol (docs/03-architecture.md)

// -----------------------------------------------------------------------------
//  1. Choose ONE vehicle-side backend
// -----------------------------------------------------------------------------
//  BACKEND_ELM : STN1110 / STN2120 / genuine ELM327 interpreter on a UART.
//                Supports ALL OBD-II protocols (CAN, KWP2000, ISO 9141-2,
//                J1850 PWM/VPW).  Recommended build (Build A).
//  BACKEND_CAN : MCP2515 CAN controller + CAN transceiver (SPI).
//                ISO 15765-4 CAN only (most 2008+ US cars, most 2004+ EU cars).
//                Cheapest build (Build B).
//
//  There is deliberately NO simulated backend. To test the USB link on its
//  own, flash firmware/SerialLinkTest first (see docs/06-flashing-and-testing.md).
#define BACKEND_ELM 1
#define BACKEND_CAN 2

#ifndef CFD_BACKEND
#define CFD_BACKEND BACKEND_ELM
#endif

// -----------------------------------------------------------------------------
//  2. USB serial link to the computer (Chrome Web Serial)
// -----------------------------------------------------------------------------
#define HOST_BAUD           115200
#define HOST_LINE_MAX       96         // longest host command we accept
#define BURST_MAX           2000       // max lines for the BURST link test

// -----------------------------------------------------------------------------
//  3. BACKEND_ELM settings
// -----------------------------------------------------------------------------
//  Arduino Mega 2560 / Leonardo / Micro have a spare hardware UART (Serial1)
//  and use it automatically. An Uno/Nano has only one UART (used by USB), so
//  the firmware switches to SoftwareSerial on pins 8/9 by itself; keep
//  ELM_BAUD at 9600 there. Set ELM_USE_SOFTSERIAL 1 to force SoftwareSerial.
#define ELM_USE_SOFTSERIAL  0
#define ELM_SOFT_RX_PIN     8          // Arduino RX  <- interpreter TX
#define ELM_SOFT_TX_PIN     9          // Arduino TX  -> interpreter RX
#define ELM_BAUD            9600       // SparkFun OBD-II UART default
#define ELM_RESET_MS        3000       // max time to wait for ATZ banner
#define ELM_CMD_TIMEOUT_MS  6000       // max time to wait for '>' prompt

// -----------------------------------------------------------------------------
//  4. BACKEND_CAN settings (MCP2515 module)
// -----------------------------------------------------------------------------
//  Library: "mcp_can" by coryjfowler (Arduino Library Manager: "mcp_can").
#define MCP_CS_PIN          10
#define MCP_INT_PIN         2
#define MCP_CLOCK           MCP_8MHZ   // 8 MHz crystal on most blue modules; MCP_16MHZ on Seeed/Keyestudio shields
#define CAN_P2_MS           60         // ISO 15765-4 P2CAN (50 ms) + margin
#define CAN_P2_EXT_MS       5000       // after NRC 0x78 "response pending"
#define CAN_MAX_WAIT_MS     1500       // whole-request ceiling

// -----------------------------------------------------------------------------
//  5. Battery voltage sense (BACKEND_CAN only; BACKEND_ELM uses the chip's ATRV)
// -----------------------------------------------------------------------------
//  OBD pin 16 -> 1A fuse -> 100k -> A0 -> 15k -> GND, 5V1 zener + 100nF on A0.
#define VBAT_ENABLED        1
#define VBAT_PIN            A0
#define VBAT_R_TOP          100000.0
#define VBAT_R_BOTTOM       15000.0
#define VBAT_ADC_REF        5.0        // 3.3 on 3.3 V boards

// -----------------------------------------------------------------------------
//  6. Safety policy (see docs/02-safety.md). Read-only services only.
// -----------------------------------------------------------------------------
//  Mode 0x22 (UDS ReadDataByIdentifier) lets the web app read manufacturer
//  data such as a cluster odometer. It is still read-only, but some ECUs
//  only answer it in an extended session, which this firmware will NEVER
//  open. Set to 0 to allow standard OBD-II modes only.
#define ALLOW_UDS_READ_DID  1

// Status LED (built-in LED on most boards)
#define LED_PIN             LED_BUILTIN

#if CFD_BACKEND != BACKEND_ELM && CFD_BACKEND != BACKEND_CAN
#error "config.h: set CFD_BACKEND to BACKEND_ELM or BACKEND_CAN"
#endif
