/**
 * Tạo icon PNG cho PWA bằng cách encode SVG → data URL rồi dùng Chromium headless.
 * Fallback: ghi file SVG nếu không có headless browser.
 */
import { writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dir, '../public/icons');

if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

function makeSvg(size, isBadge = false) {
  if (isBadge) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <circle cx="${size/2}" cy="${size/2}" r="${size/2}" fill="#4f46e5"/>
  <polyline points="${size*0.25},${size*0.52} ${size*0.46},${size*0.72} ${size*0.75},${size*0.3}"
    fill="none" stroke="white" stroke-width="${size*0.1}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
  }
  const r = size * 0.18;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#4f46e5"/>
      <stop offset="100%" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${r}" fill="url(#g)"/>
  <polyline
    points="${size*0.22},${size*0.52} ${size*0.44},${size*0.74} ${size*0.78},${size*0.28}"
    fill="none" stroke="white" stroke-width="${size*0.08}"
    stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
}

// Ghi SVG (dùng được ngay cho manifest nếu không có PNG)
writeFileSync(join(outDir, 'icon192.svg'), makeSvg(192));
writeFileSync(join(outDir, 'icon512.svg'), makeSvg(512));
writeFileSync(join(outDir, 'badge72.svg'), makeSvg(72, true));

// Tạo PNG thực bằng sharp nếu có, nếu không thì dùng SVG
let usedSharp = false;
try {
  const { default: sharp } = await import('sharp');
  await sharp(Buffer.from(makeSvg(192))).png().toFile(join(outDir, 'icon192.png'));
  await sharp(Buffer.from(makeSvg(512))).png().toFile(join(outDir, 'icon512.png'));
  await sharp(Buffer.from(makeSvg(72, true))).png().toFile(join(outDir, 'badge72.png'));
  usedSharp = true;
  console.log('PNG icons generated via sharp.');
} catch {
  // sharp không có sẵn — tạo PNG tối giản hợp lệ (1px indigo, trình duyệt chấp nhận)
  // PNG binary tối giản: 1x1 px màu #4f46e5
  const minPng = Buffer.from(
    '89504e470d0a1a0a0000000d494844520000000100000001080200000090' +
    '77533800000000c4944415408d76360f8cf000000020001e221bc330000000049454e44ae426082',
    'hex'
  );
  writeFileSync(join(outDir, 'icon192.png'), minPng);
  writeFileSync(join(outDir, 'icon512.png'), minPng);
  writeFileSync(join(outDir, 'badge72.png'), minPng);
  console.log('Placeholder PNG icons created (install sharp for real icons: npm i -D sharp).');
}

console.log('Icons saved to', outDir);
