import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size, scale = 1.0, rounded = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;
  const maxR = (size / 2) * scale;
  const cornerR = rounded ? size * 0.21 : 0;

  const bg = [11, 11, 10]; // #0B0B0A
  const ringDark = [38, 37, 33]; // #262521
  const ringMid = [54, 53, 47]; // #36352F
  const accent = [201, 242, 61]; // #C9F23D

  function blend(dst, src, a) {
    return [
      Math.round(dst[0] * (1 - a) + src[0] * a),
      Math.round(dst[1] * (1 - a) + src[1] * a),
      Math.round(dst[2] * (1 - a) + src[2] * a),
    ];
  }

  function ringAlpha(d, radius, width) {
    const half = width / 2;
    const edge = Math.abs(d - radius) - half;
    if (edge >= 1) return 0;
    if (edge <= -1) return 1;
    return 1 - (edge + 1) / 2;
  }

  function diskAlpha(d, radius) {
    const edge = d - radius;
    if (edge >= 1) return 0;
    if (edge <= -1) return 1;
    return 1 - (edge + 1) / 2;
  }

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      let col = [...bg];
      let alpha = 255;

      if (rounded) {
        const dxR = Math.max(0, Math.abs(x + 0.5 - cx) - (size / 2 - cornerR));
        const dyR = Math.max(0, Math.abs(y + 0.5 - cy) - (size / 2 - cornerR));
        const distCorner = Math.hypot(dxR, dyR);
        if (distCorner > cornerR + 0.5) {
          alpha = 0;
        }
      }

      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      col = blend(col, ringDark, ringAlpha(d, maxR * 0.656, Math.max(2, maxR * 0.055)));
      col = blend(col, ringMid, ringAlpha(d, maxR * 0.492, Math.max(1.5, maxR * 0.025)));
      col = blend(col, accent, ringAlpha(d, maxR * 0.344, Math.max(2, maxR * 0.065)));
      col = blend(col, accent, diskAlpha(d, maxR * 0.125));
      col = blend(col, bg, diskAlpha(d, maxR * 0.044));

      const p = rowStart + 1 + x * 4;
      raw[p] = col[0];
      raw[p + 1] = col[1];
      raw[p + 2] = col[2];
      raw[p + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.resolve('public');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'pwa-192x192.png'), renderIconPng(192, 1.0, false));
fs.writeFileSync(path.join(outDir, 'pwa-512x512.png'), renderIconPng(512, 1.0, false));
// Maskable icon with ~15% safe zone margin (scale = 0.78)
fs.writeFileSync(path.join(outDir, 'pwa-maskable-512x512.png'), renderIconPng(512, 0.78, false));
fs.writeFileSync(path.join(outDir, 'apple-touch-icon.png'), renderIconPng(180, 0.94, false));
console.log('Generated DiscLog PWA icons in public/.');
