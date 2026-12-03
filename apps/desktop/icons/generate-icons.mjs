/**
 * Generates the desktop icon set from code.
 *
 * Kept in the repo because binary assets nobody can regenerate are a maintenance
 * liability: an icon that only exists as a checked-in blob cannot be resized,
 * recoloured or restyled without hunting for the original design file. This
 * script draws the same mark the web app uses in its rail — three lines of
 * decreasing length — and writes the sizes Tauri's bundler expects.
 *
 * Usage: node apps/desktop/icons/generate-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));
const TARGET = join(OUT, '..', 'src-tauri', 'icons');

const BACKGROUND = [15, 17, 21];
const FOREGROUND = [232, 234, 237];
const ACCENT = [122, 162, 247];

// Bars are described in a 512-unit square and scaled to whatever size we draw,
// so every icon size is the same mark rather than a separate drawing.
const BARS = [
  { y: 168, from: 120, to: 392, color: FOREGROUND },
  { y: 244, from: 120, to: 316, color: ACCENT },
  { y: 320, from: 120, to: 240, color: FOREGROUND },
];
const BAR_HEIGHT = 40;
const CORNER_RADIUS = 112;

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** Draws the mark into an RGBA buffer of `size` × `size`. */
function render(size) {
  const scale = size / 512;
  const pixels = Buffer.alloc(size * size * 4);

  // Rounded-corner coverage with a 1px feather, so small sizes do not look
  // chewed even though we are not supersampling.
  const radius = CORNER_RADIUS * scale;
  const inside = (x, y) => {
    const cx = Math.min(Math.max(x, radius), size - radius);
    const cy = Math.min(Math.max(y, radius), size - radius);
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= radius * radius;
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const covered = inside(x + 0.5, y + 0.5);
      const bars = BARS.find((bar) => {
        const top = bar.y * scale;
        const bottom = (bar.y + BAR_HEIGHT) * scale;
        const left = bar.from * scale;
        const right = bar.to * scale;
        return y + 0.5 >= top && y + 0.5 < bottom && x + 0.5 >= left && x + 0.5 < right;
      });

      if (!covered) {
        pixels[index + 3] = 0;
        continue;
      }
      const [r, g, b] = bars ? bars.color : BACKGROUND;
      pixels[index] = r;
      pixels[index + 1] = g;
      pixels[index + 2] = b;
      pixels[index + 3] = 255;
    }
  }
  return pixels;
}

function encodePng(size) {
  const raw = render(size);
  // Filter type 0 (none) per scanline: the image is flat colour, so filtering
  // would cost more than it saves.
  const stride = size * 4;
  const filtered = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) {
    filtered[y * (stride + 1)] = 0;
    raw.copy(filtered, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(filtered, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** ICO container with a single PNG-compressed 256px entry (Vista and later). */
function encodeIco(png, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one image

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size;
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0; // palette
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // colour planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset: header + one directory entry

  return Buffer.concat([header, entry, png]);
}

const sizes = [
  [32, '32x32.png'],
  [128, '128x128.png'],
  [256, '128x128@2x.png'],
  [512, 'icon.png'],
];

for (const [size, name] of sizes) {
  writeFileSync(join(TARGET, name), encodePng(size));
  console.info(`${name.padEnd(16)} ${size}px`);
}

const icoPng = encodePng(256);
writeFileSync(join(TARGET, 'icon.ico'), encodeIco(icoPng, 256));
console.info(`icon.ico         256px (single PNG entry, ${icoPng.length} bytes)`);
