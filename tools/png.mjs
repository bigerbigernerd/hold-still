// A minimal PNG writer (greyscale or RGB, 8 bit) so the tools need no package.
import { deflateSync, crc32 } from 'node:zlib';

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return out;
}

export function encodePng(width, height, pixels, channels = 3) {
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0; y < height; y++) {
    Buffer.from(pixels.buffer, pixels.byteOffset + y * width * channels, width * channels)
      .copy(raw, y * (width * channels + 1) + 1);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = channels === 1 ? 0 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A plain RGB canvas with just enough drawing for contact sheets and strips. */
export class Sheet {
  constructor(width, height, background = [12, 13, 15]) {
    this.width = width; this.height = height;
    this.pixels = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) this.pixels.set(background, i * 3);
  }
  set(x, y, colour) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.pixels.set(colour, (y * this.width + x) * 3);
  }
  rect(x, y, w, h, colour) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.set(x + i, y + j, colour);
  }
  line(x0, y0, x1, y1, colour) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
    for (let i = 0; i <= n; i++) this.set(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, colour);
  }
  /** Draw an RGBA buffer of size n x n, enlarged by a whole number. */
  image(rgba, n, x0, y0, scale = 1) {
    for (let y = 0; y < n * scale; y++) for (let x = 0; x < n * scale; x++) {
      const i = (Math.floor(y / scale) * n + Math.floor(x / scale)) * 4;
      this.set(x0 + x, y0 + y, [rgba[i], rgba[i + 1], rgba[i + 2]]);
    }
  }
  png() { return encodePng(this.width, this.height, this.pixels, 3); }
}
