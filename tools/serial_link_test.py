#!/usr/bin/env python3
"""
CFD-420Finder · serial link test (PC side)

Tests the Arduino <-> computer USB serial link on real hardware, independently
of the Chrome web app. Works with both sketches:
  * firmware/SerialLinkTest  (step 1: Arduino + USB cable only)
  * firmware/CFD420Finder    (step 2: with the OBD interface attached)

    pip install pyserial
    python3 tools/serial_link_test.py --list
    python3 tools/serial_link_test.py --port COM5            # Windows
    python3 tools/serial_link_test.py --port /dev/ttyACM0    # Linux
    python3 tools/serial_link_test.py --port /dev/cu.usbmodem14101   # macOS
    python3 tools/serial_link_test.py --port COM5 --vehicle  # step 3: + read-only car test

Exit code 0 = every test passed.
"""
import argparse
import json
import random
import statistics
import string
import sys
import time

try:
    import serial
    import serial.tools.list_ports
except ImportError:
    sys.exit("pyserial is missing: run  pip install pyserial")

BAUD = 115200


def crc8(data: bytes) -> int:
    c = 0
    for b in data:
        c ^= b
        for _ in range(8):
            c = ((c << 1) ^ 0x07) & 0xFF if c & 0x80 else (c << 1) & 0xFF
    return c


def burst_payload(i: int) -> bytes:
    return bytes(((i * 31 + k * 7) & 0xFF) for k in range(16))


class Link:
    def __init__(self, port: str, verbose: bool):
        self.verbose = verbose
        # Opening the port toggles DTR, which resets most Arduinos.
        self.s = serial.Serial(port, BAUD, timeout=0.05, write_timeout=2)
        self.buf = b""

    def send(self, line: str):
        if self.verbose:
            print(f"  → {line}")
        self.s.write((line + "\n").encode("ascii"))
        self.s.flush()

    def read_line(self, timeout: float):
        end = time.monotonic() + timeout
        while True:
            nl = self.buf.find(b"\n")
            if nl >= 0:
                line = self.buf[:nl].rstrip(b"\r").decode("ascii", errors="replace")
                self.buf = self.buf[nl + 1:]
                if self.verbose:
                    print(f"  ← {line}")
                return line
            if time.monotonic() > end:
                return None
            chunk = self.s.read(4096)
            if chunk:
                self.buf += chunk

    def expect(self, prefix: str, timeout: float = 2.0):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            line = self.read_line(end - time.monotonic())
            if line is None:
                break
            if line.startswith(prefix):
                return line
        return None

    def drain(self, quiet=0.3):
        while self.read_line(quiet) is not None:
            pass


class Report:
    def __init__(self):
        self.results = []

    def check(self, name, ok, detail=""):
        self.results.append({"test": name, "pass": bool(ok), "detail": detail})
        print(f"  [{'PASS' if ok else 'FAIL'}] {name}" + (f": {detail}" if detail else ""))
        return ok

    @property
    def ok(self):
        return all(r["pass"] for r in self.results)


def main():
    ap = argparse.ArgumentParser(description="CFD-420Finder serial link test")
    ap.add_argument("--port", help="serial port (see --list)")
    ap.add_argument("--list", action="store_true", help="list serial ports and exit")
    ap.add_argument("--pings", type=int, default=50)
    ap.add_argument("--echoes", type=int, default=100)
    ap.add_argument("--burst", type=int, default=500)
    ap.add_argument("--vehicle", action="store_true", help="also run read-only vehicle tests (INIT, 0100, VIN)")
    ap.add_argument("--json", help="write the report to this file")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()

    if a.list or not a.port:
        print("Serial ports:")
        for p in serial.tools.list_ports.comports():
            vid = f"{p.vid:04X}:{p.pid:04X}" if p.vid is not None else "----:----"
            print(f"  {p.device:<24} {vid}  {p.description}")
        if not a.port:
            print("\nRun again with --port <PORT>.")
        return 0

    rep = Report()
    print(f"Opening {a.port} at {BAUD} 8N1 …")
    try:
        link = Link(a.port, a.verbose)
    except serial.SerialException as e:
        print(f"Cannot open port: {e}\nClose the Arduino IDE Serial Monitor / Chrome tab that owns it.")
        return 2

    print("\n1) Boot banner")
    ready = link.expect("READY", timeout=4.0)
    if ready is not None:
        rep.check("READY banner after reset", True, ready)
    else:
        # Boards without auto-reset (Leonardo/Micro, some clones) send READY
        # before the port is opened. Not an error: HELLO below decides.
        print("  [INFO] no READY banner (board did not reset on open); continuing")
    link.drain()

    print("\n2) Identification")
    link.send("HELLO")
    hello = link.expect("HELLO", 2.0)
    if not rep.check("HELLO answered", hello and hello.startswith("HELLO CFD420"), hello or "no answer"):
        print("\nNo CFD-420Finder firmware answered. Check: correct port, sketch uploaded, 115200 baud.")
        return finish(rep, a)
    _, _, fw, backend, proto = hello.split()[:5]
    print(f"     firmware {fw}, backend {backend}, protocol v{proto}")

    print("\n3) Latency (PING)")
    lat = []
    for _ in range(a.pings):
        t0 = time.perf_counter()
        link.send("PING")
        if link.expect("PONG", 1.0):
            lat.append((time.perf_counter() - t0) * 1000)
    if lat:
        lat.sort()
        p95 = lat[int(len(lat) * 0.95) - 1]
        detail = f"{len(lat)}/{a.pings} replies, min {lat[0]:.1f} ms, avg {statistics.mean(lat):.1f} ms, p95 {p95:.1f} ms, max {lat[-1]:.1f} ms"
    else:
        detail = "no replies"
    rep.check("PING round trips", len(lat) == a.pings and lat[-1] < 200, detail)

    print("\n4) Data integrity (ECHO)")
    rnd = random.Random(420)
    bad = 0
    for i in range(a.echoes):
        text = "".join(rnd.choice(string.ascii_letters + string.digits + " -_:.") for _ in range(rnd.randint(1, 80))).strip() or "x"
        link.send(f"ECHO {text}")
        if link.expect("ECHO", 1.0) != f"ECHO {text}":
            bad += 1
    rep.check("ECHO strings returned intact", bad == 0, f"{a.echoes - bad}/{a.echoes} intact")

    print("\n5) Throughput (BURST)")
    link.send(f"BURST {a.burst}")
    t0 = time.perf_counter()
    got, errors, nbytes, expected = 0, 0, 0, 0
    end_line = None
    while True:
        line = link.read_line(3.0)
        if line is None:
            break
        if line.startswith("BURST_END"):
            end_line = line
            break
        if not line.startswith("B "):
            continue
        nbytes += len(line) + 1
        try:
            _, idx, crc, hexp = line.split()
            idx = int(idx)
            payload = bytes.fromhex(hexp)
            ok = idx == expected and int(crc, 16) == crc8(payload) and payload == burst_payload(idx)
        except ValueError:
            ok = False
        errors += 0 if ok else 1
        expected += 1
        got += 1
    dt = time.perf_counter() - t0
    kbps = nbytes / dt / 1024 if dt > 0 else 0
    rep.check("BURST lines complete, in order, CRC valid", got == a.burst and errors == 0 and end_line is not None,
              f"{got}/{a.burst} lines, {errors} errors, {kbps:.1f} KiB/s (115200 baud max ≈ 11.2 KiB/s)")

    print("\n6) Robustness")
    link.send("X" * 150)
    rep.check("Over-long line rejected", link.expect("E 0 LINE_TOO_LONG", 1.0) is not None)
    link.send("PING")
    rep.check("Recovers after over-long line", link.expect("PONG", 1.0) is not None)
    link.send("NOT_A_COMMAND")
    rep.check("Unknown command rejected", link.expect("E 0 UNKNOWN_CMD", 1.0) is not None)

    print("\n7) Read-only firewall (sent to the Arduino, never reaches a car)")
    blocked_ok = True
    for svc, name in (("04", "clear DTCs"), ("14", "clear diagnostic info"), ("2E1234AA", "write data"), ("2F", "actuator control"), ("1101", "ECU reset")):
        link.send(f"Q 9 {svc}")
        r = link.expect("E 9", 1.0)
        expect = "NOLINK" if backend == "LINKTEST" else "BLOCKED_"
        ok = r is not None and expect in r
        blocked_ok &= ok
        print(f"     {svc:<10} {name:<24} → {r}")
    rep.check("Write/clear/actuate requests refused", blocked_ok,
              "LINKTEST firmware has no vehicle path" if backend == "LINKTEST" else "")

    print("\n8) Adapter self-test (DIAG)")
    link.send("DIAG")
    diag = []
    while True:
        line = link.expect("DIAG", 8.0)
        if line is None or line == "DIAG END":
            break
        diag.append(line)
        print(f"     {line}")
    rep.check("DIAG completed", line == "DIAG END", f"{len(diag)} items")
    bad = [d for d in diag if " FAIL" in d]
    if bad:
        # DIAG reports the OBD interface hardware. Its failures don't fail the
        # USB link test, but they must be fixed before connecting to a car.
        print(f"  [WARN] {len(bad)} hardware check(s) failed: fix wiring before the vehicle test "
              "(docs/06-flashing-and-testing.md, troubleshooting)")
    link.send("STATS")
    stats = link.expect("STATS", 1.0)
    print(f"     {stats}")

    if a.vehicle:
        print("\n9) Vehicle (read-only): ignition must be ON")
        if backend == "LINKTEST":
            rep.check("Vehicle test", False, "flash firmware/CFD420Finder first")
        else:
            link.send("VBAT")
            print(f"     battery: {link.expect('V', 2.0)}")
            link.send("INIT")
            l = link.expect("LINK", 25.0)
            if rep.check("Vehicle link established", l and l.startswith("LINK UP"), l or "timeout"):
                for seq, req, label in ((1, "0100", "supported PIDs 01-20"), (2, "010C", "engine RPM"), (3, "0902", "VIN")):
                    link.send(f"Q {seq} {req}")
                    frames = []
                    while True:
                        r = link.read_line(10.0)
                        if r is None or r.startswith(f"D {seq}") or r.startswith(f"E {seq}"):
                            break
                        if r.startswith(f"F {seq}"):
                            frames.append(r)
                    print(f"     {req} ({label}): {len(frames)} frame(s), end={r}")
                    for f in frames:
                        print(f"        {f}")
                    rep.check(f"Request {req} answered", r is not None and r.startswith(f"D {seq}") or (r or "").endswith("NODATA"), r or "timeout")
                link.send("CLOSE")
                link.expect("LINK", 3.0)

    link.s.close()
    return finish(rep, a)


def finish(rep, a):
    passed = sum(r["pass"] for r in rep.results)
    print(f"\n{'ALL TESTS PASSED' if rep.ok else 'SOME TESTS FAILED'}: {passed}/{len(rep.results)}")
    if a.json:
        with open(a.json, "w") as f:
            json.dump({"port": a.port, "time": time.strftime("%Y-%m-%d %H:%M:%S"), "results": rep.results}, f, indent=2)
        print(f"Report written to {a.json}")
    return 0 if rep.ok else 1


if __name__ == "__main__":
    sys.exit(main())
