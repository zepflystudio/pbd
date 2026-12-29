// Generates the PWA icons (plain square mark: "PBD" on solid slate). Run once: node scripts/icons.mjs
import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)('sharp');
const svg = (size, pad) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#23384d"/><rect x="${pad}" y="${pad}" width="${size - 2 * pad}" height="${size - 2 * pad}" fill="none" stroke="#ffffff" stroke-width="${size / 40}"/><text x="50%" y="58%" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size * 0.3}" fill="#ffffff" text-anchor="middle">PBD</text></svg>`);
for (const [n, s, p] of [['icon-192', 192, 14], ['icon-512', 512, 36], ['maskable-512', 512, 90]]) await sharp(svg(s, p)).png().toFile(`public/icons/${n}.png`);
console.log('icons done');
