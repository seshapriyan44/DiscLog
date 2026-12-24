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

function encodePng(width, height, rgbaBuffer) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    rgbaBuffer.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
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

function blendRgb(dst, src, a) {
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

function renderDiscPng(width, height, discRadius, opts = {}) {
  const { transparentBg = false, circleClip = false } = opts;
  const rgba = Buffer.alloc(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;

  const bg = [11, 11, 10]; // #0B0B0A
  const discBase = [20, 20, 18]; // #141412
  const ringDark = [38, 37, 33]; // #262521
  const ringMid = [58, 56, 50]; // #3A3832
  const accent = [201, 242, 61]; // #C9F23D

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      let col = [...bg];
      let alpha = transparentBg ? 0 : 255;

      if (circleClip) {
        const clipA = diskAlpha(d, Math.min(width, height) / 2 - 1);
        alpha = Math.round(clipA * 255);
      }

      if (transparentBg) {
        // Draw vinyl body + grooves + chartreuse center on transparent adaptive foreground
        const bodyA = diskAlpha(d, discRadius * 0.84);
        const r1 = ringAlpha(d, discRadius * 0.68, Math.max(1.5, discRadius * 0.055));
        const r2 = ringAlpha(d, discRadius * 0.50, Math.max(1.5, discRadius * 0.03));
        const r3 = ringAlpha(d, discRadius * 0.35, Math.max(2, discRadius * 0.07));
        const centerA = diskAlpha(d, discRadius * 0.14);
        const holeA = diskAlpha(d, discRadius * 0.055);

        let fg = [...discBase];
        fg = blendRgb(fg, ringDark, r1);
        fg = blendRgb(fg, ringMid, r2);
        fg = blendRgb(fg, accent, r3);
        fg = blendRgb(fg, accent, centerA);
        fg = blendRgb(fg, bg, holeA);

        const outA = Math.max(bodyA, r1, r2, r3, centerA);
        col = fg;
        alpha = Math.round(outA * 255);
      } else {
        col = blendRgb(col, discBase, diskAlpha(d, discRadius * 0.84));
        col = blendRgb(col, ringDark, ringAlpha(d, discRadius * 0.68, Math.max(1.5, discRadius * 0.055)));
        col = blendRgb(col, ringMid, ringAlpha(d, discRadius * 0.50, Math.max(1.5, discRadius * 0.03)));
        col = blendRgb(col, accent, ringAlpha(d, discRadius * 0.35, Math.max(2, discRadius * 0.07)));
        col = blendRgb(col, accent, diskAlpha(d, discRadius * 0.14));
        col = blendRgb(col, bg, diskAlpha(d, discRadius * 0.055));
      }

      const p = (y * width + x) * 4;
      rgba[p] = col[0];
      rgba[p + 1] = col[1];
      rgba[p + 2] = col[2];
      rgba[p + 3] = alpha;
    }
  }

  return encodePng(width, height, rgba);
}

const resRoot = path.resolve('android/app/src/main/res');
if (!fs.existsSync(resRoot)) {
  console.error('Android res directory not found. Run `npx cap add android` first.');
  process.exit(1);
}

const mipmaps = [
  { dir: 'mipmap-mdpi', legacy: 48, adaptive: 108 },
  { dir: 'mipmap-hdpi', legacy: 72, adaptive: 162 },
  { dir: 'mipmap-xhdpi', legacy: 96, adaptive: 216 },
  { dir: 'mipmap-xxhdpi', legacy: 144, adaptive: 324 },
  { dir: 'mipmap-xxxhdpi', legacy: 192, adaptive: 432 },
];

for (const { dir, legacy, adaptive } of mipmaps) {
  const out = path.join(resRoot, dir);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    path.join(out, 'ic_launcher.png'),
    renderDiscPng(legacy, legacy, legacy * 0.44),
  );
  fs.writeFileSync(
    path.join(out, 'ic_launcher_round.png'),
    renderDiscPng(legacy, legacy, legacy * 0.44, { circleClip: true }),
  );
  fs.writeFileSync(
    path.join(out, 'ic_launcher_foreground.png'),
    renderDiscPng(adaptive, adaptive, adaptive * 0.31, { transparentBg: true }),
  );
}

// Adaptive icon background color matching DiscLog ink (#0B0B0A)
const valuesDir = path.join(resRoot, 'values');
fs.mkdirSync(valuesDir, { recursive: true });
fs.writeFileSync(
  path.join(valuesDir, 'ic_launcher_background.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#0B0B0A</color>
</resources>
`,
);

// Splash screens (#0B0B0A matte canvas + centered DiscLog vinyl mark)
const splashes = [
  { dir: 'drawable', w: 480, h: 800, r: 96 },
  { dir: 'drawable-port-mdpi', w: 320, h: 480, r: 64 },
  { dir: 'drawable-port-hdpi', w: 480, h: 800, r: 96 },
  { dir: 'drawable-port-xhdpi', w: 720, h: 1280, r: 140 },
  { dir: 'drawable-port-xxhdpi', w: 960, h: 1600, r: 185 },
  { dir: 'drawable-port-xxxhdpi', w: 1280, h: 1920, r: 220 },
  { dir: 'drawable-land-mdpi', w: 480, h: 320, r: 64 },
  { dir: 'drawable-land-hdpi', w: 800, h: 480, r: 96 },
  { dir: 'drawable-land-xhdpi', w: 1280, h: 720, r: 140 },
  { dir: 'drawable-land-xxhdpi', w: 1600, h: 960, r: 185 },
  { dir: 'drawable-land-xxxhdpi', w: 1920, h: 1280, r: 220 },
];

for (const { dir, w, h, r } of splashes) {
  const out = path.join(resRoot, dir);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'splash.png'), renderDiscPng(w, h, r));
}

console.log('Generated DiscLog Android launcher icons and splash screens.');
