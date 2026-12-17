// Minimal PC shim so safety.h (pure logic) compiles natively for unit tests.
#pragma once
#include <stdint.h>
class __FlashStringHelper;
#define F(s) reinterpret_cast<const __FlashStringHelper*>(s)
