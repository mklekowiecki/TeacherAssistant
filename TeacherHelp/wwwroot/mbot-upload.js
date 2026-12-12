// Wgrywanie programu na CyberPi (mBot2) – kabel USB (Web Serial) albo Bluetooth (Web Bluetooth),
// protokół ramek F3…F4 jak w mBlock 5. Bluetooth to „przezroczysty UART”: te same bajty co po kablu.
// Opis protokołu: docs/mbot2-symulator.md, „Wgrywanie na robota”. Nieoficjalne – Makeblock go nie publikuje.
//
// Ramka:  F3, suma(F3, dł_lo, dł_hi) & FF, dł_lo, dł_hi, dane…, suma(dane) & FF, F4
// Tryb:   dane [0D, 00, 00] = tryb wgrywania (13 = WORKING_MODE)
// Plik:   nagłówek [01, 00, 5E, 01, n_lo, n_hi, 00, rozmiar(4 B, LE), xor(4 B), ścieżka ASCII]
//         treść    [01, 00, 5E, 02, n_lo, n_hi, przesunięcie(4 B, LE), do 80 B pliku]
// Robot potwierdza każdą ramkę pliku ramką zwrotną; bajt 9 ramki = 0 → OK.

export const FRAME_HEAD = 0xF3;
export const FRAME_END = 0xF4;
const PROTO_FILE = 1;
const PROTO_MODE = 13;
const FILE_HEAD = 1;
const FILE_BODY = 2;
const FILE_SERVICE = [0x00, 0x5E];
export const CHUNK = 80;
const BAUD = 115200;
const ACK_TIMEOUT_MS = 3000;
// Bluetooth (BLE) jak w mBlock 5: nazwa „Makeblock…”, usługa FFE1, zapis FFE3 (bez odpowiedzi), odbiór FFE2.
const BLE_NAME_PREFIX = "Makeblock";
const BLE_SERVICE = 0xFFE1;
const BLE_WRITE = 0xFFE3;
const BLE_NOTIFY = 0xFFE2;
const BLE_PACKET = 20;          // bezpieczny rozmiar zapisu przy domyślnym MTU

const sum8 = bytes => bytes.reduce((a, b) => a + b, 0) & 0xFF;
const le16 = n => [n & 0xFF, (n >> 8) & 0xFF];
const le32 = n => [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF];

export function frame(data) {
  const len = le16(data.length);
  return [FRAME_HEAD, sum8([FRAME_HEAD, ...len]), ...len, ...data, sum8(data), FRAME_END];
}

/** Suma kontrolna pliku: XOR kolejnych słów 4-bajtowych (brakujące bajty = 0). */
export function fileChecksum(bytes) {
  const x = [0, 0, 0, 0];
  for (let i = 0; i < bytes.length; i++) x[i % 4] ^= bytes[i];
  return x;
}

export const uploadModeFrame = () => frame([PROTO_MODE, 0x00, 0x00]);

/** Wszystkie ramki potrzebne do zapisania pliku (nagłówek + kawałki treści). */
export function fileFrames(path, bytes) {
  const head = [0x00, ...le32(bytes.length), ...fileChecksum(bytes), ...[...path].map(c => c.charCodeAt(0))];
  const frames = [frame([PROTO_FILE, ...FILE_SERVICE, FILE_HEAD, ...le16(head.length), ...head])];
  for (let off = 0; off < bytes.length; off += CHUNK) {
    const body = [...le32(off), ...bytes.slice(off, off + CHUNK)];
    frames.push(frame([PROTO_FILE, ...FILE_SERVICE, FILE_BODY, ...le16(body.length), ...body]));
  }
  return frames;
}

/** Wydziela z bajtów od robota pełne ramki F3…F4 (ze sprawdzeniem sum) i zwykły tekst (print). */
export class FrameParser {
  constructor() { this.buf = []; }

  push(bytes) {
    this.buf.push(...bytes);
    const frames = [];
    let text = [];
    for (;;) {
      const i = this.buf.indexOf(FRAME_HEAD);
      if (i < 0) { text.push(...this.buf); this.buf = []; break; }
      if (i > 0) { text.push(...this.buf.slice(0, i)); this.buf = this.buf.slice(i); }
      if (this.buf.length < 4) break;
      const len = this.buf[2] | (this.buf[3] << 8);
      if (sum8([FRAME_HEAD, this.buf[2], this.buf[3]]) !== this.buf[1]) {   // to nie początek ramki
        text.push(this.buf.shift());
        continue;
      }
      if (this.buf.length < len + 6) break;                                 // ramka jeszcze niepełna
      const f = this.buf.slice(0, len + 6);
      const data = f.slice(4, 4 + len);
      if (f[len + 5] === FRAME_END && f[len + 4] === sum8(data)) {
        frames.push(f);
        this.buf = this.buf.slice(len + 6);
      } else {
        text.push(this.buf.shift());
      }
    }
    return { frames, text };
  }
}

/** Kabel USB (albo dongle Bluetooth Makeblocka, który system widzi jako port szeregowy). */
class SerialTransport {
  async open(onBytes, onClose) {
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: BAUD });
    this.port = port;
    this.onClose = onClose;
    this.writer = port.writable.getWriter();
    navigator.serial.addEventListener("disconnect", this._onDisc = e => { if (e.target === port) this._closed(); });
    (async () => {
      while (port.readable && this.port === port) {
        this.reader = port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            onBytes([...value]);
          }
        } catch { break; } finally {          // odłączony kabel
          try { this.reader.releaseLock(); } catch { /* już zwolniony */ }
        }
      }
      if (this.port === port) this._closed();
    })();
  }

  write(bytes) { return this.writer.write(new Uint8Array(bytes)); }

  async close() {
    const port = this.port;
    if (!port) return;
    this.port = null;
    try { await this.reader?.cancel(); } catch { /* już zamknięty */ }
    try { this.writer?.releaseLock(); } catch { /* j.w. */ }
    try { await port.close(); } catch { /* j.w. */ }
    this._closed(true);
  }

  _closed(force = false) {
    if (this.port && !force) this.port = null;
    navigator.serial.removeEventListener("disconnect", this._onDisc);
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }
}

/** Bluetooth wbudowany w komputer → moduł BLE w CyberPi. */
class BleTransport {
  async open(onBytes, onClose) {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: BLE_NAME_PREFIX }], optionalServices: [BLE_SERVICE],
    });
    this.device = device;
    this.onClose = onClose;
    device.addEventListener("gattserverdisconnected", this._onDisc = () => this._closed());
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BLE_SERVICE);
    this.tx = await service.getCharacteristic(BLE_WRITE);
    const rx = await service.getCharacteristic(BLE_NOTIFY);
    rx.addEventListener("characteristicvaluechanged", e => {
      const v = e.target.value;
      onBytes([...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]);
    });
    await rx.startNotifications();
  }

  async write(bytes) {
    for (let i = 0; i < bytes.length; i += BLE_PACKET) {
      await this.tx.writeValueWithoutResponse(new Uint8Array(bytes.slice(i, i + BLE_PACKET)));
    }
  }

  async close() {
    try { this.device?.gatt.disconnect(); } catch { /* już rozłączony */ }
    this._closed();
  }

  _closed() {
    this.device?.removeEventListener("gattserverdisconnected", this._onDisc);
    this.device = null;
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }
}

/** Połączenie z CyberPi: via = "usb" (Web Serial) albo "ble" (Web Bluetooth). */
export class CyberPiLink {
  static supported(via = "usb") {
    return window.isSecureContext && (via === "ble" ? "bluetooth" in navigator : "serial" in navigator);
  }

  constructor({ onLog, onDisconnect } = {}) {
    this.onLog = onLog ?? (() => {});
    this.onDisconnect = onDisconnect ?? (() => {});
    this.transport = null;
    this.via = null;
    this.parser = new FrameParser();
    this.waiting = null;       // { resolve } – oczekiwanie na potwierdzenie ramki pliku
    this.textBuf = "";
    this.decoder = new TextDecoder();
  }

  get connected() { return !!this.transport; }

  async connect(via = "usb") {
    const t = via === "ble" ? new BleTransport() : new SerialTransport();
    this.parser = new FrameParser();
    await t.open(bytes => this._onBytes(bytes), () => this._closed(t));
    this.transport = t;
    this.via = via;
  }

  async disconnect() {
    await this.transport?.close();
  }

  _closed(t) {
    if (this.transport !== t) return;
    this.transport = null;
    this.waiting?.resolve(null);
    this.onDisconnect();
  }

  _onBytes(bytes) {
    const { frames, text } = this.parser.push(bytes);
    for (const f of frames) this._onFrame(f);
    if (text.length) this._onText(text);
  }

  _onFrame(f) {
    if (f[4] === PROTO_FILE && this.waiting) {
      const w = this.waiting;
      this.waiting = null;
      w.resolve(f);
    }
  }

  _onText(bytes) {
    this.textBuf += this.decoder.decode(new Uint8Array(bytes), { stream: true });
    const lines = this.textBuf.split(/\r?\n/);
    this.textBuf = lines.pop();
    for (const line of lines) if (line.trim()) this.onLog(line);
  }

  async _write(bytes) {
    await this.transport.write(bytes);
  }

  _sendAndWait(bytes) {
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.waiting = null; resolve(null); }, ACK_TIMEOUT_MS);
      this.waiting = { resolve: f => { clearTimeout(timer); resolve(f); } };
      this._write(bytes).catch(() => { clearTimeout(timer); this.waiting = null; resolve(null); });
    });
  }

  /** Wgrywa program jako /flash/main.py. onProgress(0…1). Rzuca Error z polskim opisem. */
  async upload(code, onProgress = () => {}) {
    if (!this.transport) throw new Error("Robot nie jest podłączony.");
    const bytes = [...new TextEncoder().encode(code.replace(/\r\n/g, "\n"))];
    await this._write(uploadModeFrame());
    await new Promise(r => setTimeout(r, 100));
    const frames = fileFrames("/flash/main.py", bytes);
    for (let i = 0; i < frames.length; i++) {
      let ack = await this._sendAndWait(frames[i]);
      if (!ack && i === 0) ack = await this._sendAndWait(frames[i]);   // nagłówek – druga próba (jak mBlock)
      if (!ack) throw new Error(this.via === "ble"
        ? "Robot nie odpowiada. Sprawdź, czy CyberPi jest włączony i blisko komputera."
        : "Robot nie odpowiada. Sprawdź kabel i czy CyberPi jest włączony.");
      const status = ack[9];
      if (status === 240) throw new Error("Robot odrzucił plik (błąd sumy kontrolnej). Spróbuj jeszcze raz.");
      if (status !== 0) throw new Error(`Robot zgłosił błąd zapisu (kod ${status}). Może trzeba zaktualizować oprogramowanie CyberPi w mBlocku.`);
      onProgress((i + 1) / frames.length);
    }
  }
}
