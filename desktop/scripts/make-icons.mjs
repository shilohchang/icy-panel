#!/usr/bin/env node
/**
 * 生成应用图标（纯 Node 实现，无第三方依赖）
 *   node scripts/make-icons.mjs
 * 产出 src-tauri/icons/{32x32.png,128x128.png,icon.png,icon.ico}
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve(import.meta.dirname, '..', 'src-tauri', 'icons');
mkdirSync(OUT, { recursive: true });

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** 绘制图标像素：圆角蓝底 + 白色字母 I + 右上角高光 */
function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  const inRounded = (x, y) => {
    const r = radius;
    const cx = Math.min(Math.max(x, r), size - r);
    const cy = Math.min(Math.max(y, r), size - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  // 字母 I 的几何
  const barW = size * 0.155;
  const barH = size * 0.5;
  const cx = size / 2;
  const cy = size / 2;
  const left = cx - barW / 2;
  const top = cy - barH / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (!inRounded(x + 0.5, y + 0.5)) {
        pixels[i + 3] = 0;
        continue;
      }
      // 斜向渐变
      const t = (x / size) * 0.45 + (y / size) * 0.55;
      const r = Math.round(31 + (79 - 31) * t);
      const g = Math.round(111 + (155 - 111) * t);
      const b = Math.round(235 + (255 - 235) * t);
      let R = r;
      let G = g;
      let B = b;

      const inBar = x >= left && x <= left + barW && y >= top && y <= top + barH;
      const capW = size * 0.3;
      const capH = size * 0.075;
      const inCap =
        (x >= cx - capW / 2 && x <= cx + capW / 2 && y >= top - capH && y <= top + 0.5) ||
        (x >= cx - capW / 2 && x <= cx + capW / 2 && y >= top + barH - 0.5 && y <= top + barH + capH);
      if (inBar || inCap) {
        R = 255;
        G = 255;
        B = 255;
      }
      pixels[i] = R;
      pixels[i + 1] = G;
      pixels[i + 2] = B;
      pixels[i + 3] = 255;
    }
  }
  return pixels;
}

function encodePng(size) {
  const pixels = render(size);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + pngs.length * 16;
  const parts = [header];
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0;
    e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
    parts.push(data);
  }
  return Buffer.concat([parts[0], ...entries, ...pngs.map((p) => p.data)]);
}

const p32 = encodePng(32);
const p128 = encodePng(128);
const p256 = encodePng(256);
writeFileSync(path.join(OUT, '32x32.png'), p32);
writeFileSync(path.join(OUT, '128x128.png'), p128);
writeFileSync(path.join(OUT, 'icon.png'), p256);
writeFileSync(
  path.join(OUT, 'icon.ico'),
  encodeIco([
    { size: 32, data: p32 },
    { size: 128, data: p128 },
    { size: 256, data: p256 },
  ]),
);
writeFileSync(path.join(OUT, 'icon-256.png'), p256);
console.log('  图标已生成 →', OUT);
