/**
 * Generate the selected brand trial using the installed Tauri CLI. Keep the
 * designer's optical sizes byte-for-byte when assembling the Windows ICO.
 *
 * Usage: npm run desktop:icons --workspace @stream/desktop -- b1 (or c1).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP_DIR, REPO_ROOT } from '../scripts/paths.mjs';

const candidate = process.argv[2] ?? 'b1';
if (!['b1', 'c1'].includes(candidate)) throw new Error('Choose b1 or c1');

const source = join(DESKTOP_DIR, 'icons', 'sources');
const generated = join(REPO_ROOT, 'build', 'brand-icons', candidate);
const target = join(DESKTOP_DIR, 'src-tauri', 'icons');
const web = join(REPO_ROOT, 'apps', 'web', 'public');

mkdirSync(generated, { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    join(REPO_ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js'),
    'icon',
    join(source, 'drafts', `stream-${candidate}-1024.png`),
    '--output',
    generated,
  ],
  { cwd: DESKTOP_DIR, stdio: 'inherit' },
);
if (result.status !== 0) throw result.error ?? new Error('Tauri icon generation failed');

// Tauri generates the image payloads; only the existing ICO directory entries
// need new offsets when the designer's frames replace the generated frames.
function frames(path) {
  const data = readFileSync(path);
  if (data.readUInt16LE(0) !== 0 || data.readUInt16LE(2) !== 1) {
    throw new Error(`Invalid ICO: ${path}`);
  }
  return Array.from({ length: data.readUInt16LE(4) }, (_, index) => {
    const entry = Buffer.from(data.subarray(6 + index * 16, 22 + index * 16));
    const size = entry[0] || 256;
    const offset = entry.readUInt32LE(12);
    const bytes = data.subarray(offset, offset + entry.readUInt32LE(8));
    if (
      (entry[1] || 256) !== size ||
      entry.readUInt16LE(6) !== 32 ||
      bytes.length !== entry.readUInt32LE(8)
    ) {
      throw new Error(`Invalid ICO frame: ${path}, ${size}px`);
    }
    return { size, entry, bytes };
  });
}

const optical = frames(join(source, 'desktop-kit', `stream-${candidate}-desktop-preview.ico`));
const standard = frames(join(generated, 'icon.ico'));
const selected = [16, 24, 32, 48, 64, 256].map((size) => {
  const images = [16, 32, 48].includes(size) ? optical : standard;
  const frame = images.find((image) => image.size === size);
  if (!frame) throw new Error(`Missing ${size}px frame`);
  return frame;
});
const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(selected.length, 4);
let offset = header.length + 16 * selected.length;
for (const { entry, bytes } of selected) {
  entry.writeUInt32LE(offset, 12);
  offset += bytes.length;
}
writeFileSync(
  join(target, 'icon.ico'),
  Buffer.concat([header, ...selected.map((f) => f.entry), ...selected.map((f) => f.bytes)]),
);
writeFileSync(join(target, '32x32.png'), optical.find((f) => f.size === 32).bytes);
for (const name of ['128x128.png', '128x128@2x.png', 'icon.png']) {
  copyFileSync(join(generated, name), join(target, name));
}
copyFileSync(
  join(source, 'desktop-kit', `stream-${candidate}-16px-grid.svg`),
  join(web, 'favicon.svg'),
);
copyFileSync(
  join(source, 'drafts', `stream-${candidate}-master.svg`),
  join(web, 'stream-brand.svg'),
);
console.info(`Installed ${candidate.toUpperCase()} trial assets (16/24/32/48/64/256 ICO)`);
