// =============================================================================
//  Web Serial transport (Chrome / Edge 89+, desktop, HTTPS or localhost).
//  - remembers ports the user has granted, and re-opens them automatically
//  - emits 'line' for every received text line and 'close' on unplug
// =============================================================================
import { Emitter } from '../core/emitter.js';

export const webSerialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator;

// USB vendor IDs of boards commonly used for this build (used only as a picker hint).
export const KNOWN_USB_FILTERS = [
  { usbVendorId: 0x2341 }, // Arduino SA
  { usbVendorId: 0x2A03 }, // Arduino.org
  { usbVendorId: 0x1A86 }, // WCH CH340 (clones)
  { usbVendorId: 0x0403 }, // FTDI
  { usbVendorId: 0x10C4 }, // Silicon Labs CP210x
];

export class WebSerialTransport extends Emitter {
  constructor({ baudRate = 115200 } = {}) {
    super();
    this.baudRate = baudRate;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.open_ = false;
    this.kind = 'serial';
    if (webSerialSupported()) {
      navigator.serial.addEventListener('disconnect', (e) => {
        if (e.target === this.port) this._teardown('unplugged');
      });
      navigator.serial.addEventListener('connect', (e) => this.emit('port-connected', e.target));
    }
  }

  get isOpen() { return this.open_; }

  /** Ports the user granted earlier (no prompt). */
  async grantedPorts() {
    if (!webSerialSupported()) return [];
    return navigator.serial.getPorts();
  }

  /** Shows Chrome's port picker. Must be called from a user gesture. */
  async requestPort({ anyDevice = false } = {}) {
    return navigator.serial.requestPort(anyDevice ? {} : { filters: KNOWN_USB_FILTERS });
  }

  async open(port) {
    if (this.open_) await this.close();
    this.port = port;
    await port.open({ baudRate: this.baudRate, dataBits: 8, stopBits: 1, parity: 'none', bufferSize: 4096 });
    // Most Arduinos reset when DTR toggles on open; give the bootloader time.
    try { await port.setSignals({ dataTerminalReady: true, requestToSend: true }); } catch { /* optional */ }
    this.writer = port.writable.getWriter();
    this.open_ = true;
    this._readLoop();
    const info = port.getInfo?.() ?? {};
    this.emit('open', info);
  }

  async _readLoop() {
    const decoder = new TextDecoder();
    let buf = '';
    while (this.open_ && this.port?.readable) {
      this.reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).replace(/\r$/, '');
            buf = buf.slice(nl + 1);
            this.emit('line', line);
          }
          if (buf.length > 4096) buf = ''; // garbage protection
        }
      } catch (e) {
        // framing/parity/buffer errors are recoverable; device loss is not
        this.emit('error', e);
        if (e.name === 'NetworkError' || e.name === 'NotFoundError') break;
      } finally {
        try { this.reader.releaseLock(); } catch { /* already released */ }
        this.reader = null;
      }
    }
    this._teardown('read-ended');
  }

  async write(line) {
    if (!this.open_ || !this.writer) throw new Error('Serial port is not open');
    await this.writer.write(new TextEncoder().encode(line + '\n'));
  }

  async close() {
    this.open_ = false;
    try { await this.reader?.cancel(); } catch { /* ignore */ }
    try { this.writer?.releaseLock(); } catch { /* ignore */ }
    try { await this.port?.close(); } catch { /* ignore */ }
    this._teardown('closed');
  }

  _teardown(reason) {
    const wasOpen = this.open_ || this.writer;
    this.open_ = false;
    this.writer = null;
    if (wasOpen) this.emit('close', reason);
  }
}
