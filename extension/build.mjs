import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import esbuild from 'esbuild';
import { uiCssPlugin } from './css.mjs';

const root = path.resolve(import.meta.dirname);
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');
const watchMode = process.argv.includes('--watch');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyPublicAssets() {
  ensureDir(distDir);
  for (const entry of fs.readdirSync(publicDir, { withFileTypes: true })) {
    const src = path.join(publicDir, entry.name);
    const dest = path.join(distDir, entry.name);
    if (entry.isDirectory()) {
      ensureDir(dest);
      fs.cpSync(src, dest, { recursive: true });
    } else {
      fs.copyFileSync(src, dest);
    }
  }
}

// --- Pure Node RGBA PNG icon generator (4x supersampled Ducky sunglasses badge) ---
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter none
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function renderIconSample(u, v) {
  // Normalized coordinates in [0, 1]
  // Dark rounded square badge
  const badgeDist = sdRoundedRect(u, v, 0.5, 0.5, 0.46, 0.46, 0.22);
  if (badgeDist > 0) return [0, 0, 0, 0];

  // Background color
  let r = 22;
  let g = 22;
  let b = 26;

  // Top yellow sphere head
  const headDist = Math.hypot(u - 0.5, v - 0.27) - 0.125;
  // Rotated rounded-diamond body
  const rx = (u - 0.5) * 0.7071 - (v - 0.62) * 0.7071;
  const ry = (u - 0.5) * 0.7071 + (v - 0.62) * 0.7071;
  const bodyDist = sdRoundedRect(rx, ry, 0, 0, 0.22, 0.22, 0.08);
  const mascotDist = Math.min(headDist, bodyDist);

  if (mascotDist <= 0) {
    // Warm golden gradient
    const shade = 1 - Math.min(1, Math.max(0, (v - 0.15) * 0.85 + (u - 0.35) * 0.25));
    r = Math.round(224 + 28 * shade);
    g = Math.round(154 + 54 * shade);
    b = Math.round(8 + 28 * shade);
  }

  // Sunglasses lenses + bridge
  const leftLens = sdRoundedRect(u, v, 0.39, 0.52, 0.095, 0.065, 0.035);
  const rightLens = sdRoundedRect(u, v, 0.61, 0.52, 0.095, 0.065, 0.035);
  const bridge = sdRoundedRect(u, v, 0.5, 0.5, 0.04, 0.022, 0.01);
  if (Math.min(leftLens, rightLens, bridge) <= 0) {
    r = 18;
    g = 18;
    b = 21;
  }

  return [r, g, b, 255];
}

function generateIcons() {
  const iconsDir = path.join(distDir, 'icons');
  ensureDir(iconsDir);
  const sizes = [16, 48, 128];
  const ss = 4;
  for (const size of sizes) {
    const rgba = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let ar = 0;
        let ag = 0;
        let ab = 0;
        let aa = 0;
        for (let sy = 0; sy < ss; sy++) {
          for (let sx = 0; sx < ss; sx++) {
            const u = (x + (sx + 0.5) / ss) / size;
            const v = (y + (sy + 0.5) / ss) / size;
            const [sr, sg, sb, sa] = renderIconSample(u, v);
            const alpha = sa / 255;
            ar += sr * alpha;
            ag += sg * alpha;
            ab += sb * alpha;
            aa += sa;
          }
        }
        const total = ss * ss;
        const outAlpha = aa / total;
        const idx = (y * size + x) * 4;
        if (outAlpha > 0) {
          rgba[idx] = Math.round(ar / (outAlpha / 255) / total);
          rgba[idx + 1] = Math.round(ag / (outAlpha / 255) / total);
          rgba[idx + 2] = Math.round(ab / (outAlpha / 255) / total);
          rgba[idx + 3] = Math.round(outAlpha);
        }
      }
    }
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), encodePng(size, size, rgba));
  }
}

const common = {
  bundle: true,
  sourcemap: true,
  jsx: 'automatic',
  target: ['chrome120'],
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': JSON.stringify(watchMode ? 'development' : 'production'),
  },
};

const builds = [
  {
    ...common,
    entryPoints: [path.join(root, 'src/page/page-bridge.ts')],
    outfile: path.join(distDir, 'page-bridge.js'),
    format: 'iife',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/content/index.tsx')],
    outfile: path.join(distDir, 'content.js'),
    plugins: [uiCssPlugin(distDir)],
    format: 'iife',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/background/background.ts')],
    outfile: path.join(distDir, 'background.js'),
    format: 'esm',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/offscreen/offscreen.ts')],
    outfile: path.join(distDir, 'offscreen.js'),
    format: 'esm',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/offscreen/pcm-capture-worklet.ts')],
    outfile: path.join(distDir, 'pcm-capture-worklet.js'),
    format: 'iife',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/offscreen/pcm-player-worklet.ts')],
    outfile: path.join(distDir, 'pcm-player-worklet.js'),
    format: 'iife',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/pages/mic-setup.ts')],
    outfile: path.join(distDir, 'mic-setup.js'),
    format: 'esm',
  },
  {
    ...common,
    entryPoints: [path.join(root, 'src/pages/popup.tsx')],
    outfile: path.join(distDir, 'popup.js'),
    format: 'esm',
  },
];

async function run() {
  copyPublicAssets();
  generateIcons();

  if (watchMode) {
    const contexts = await Promise.all(builds.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('[ducky-ext] watching for changes…');
  } else {
    await Promise.all(builds.map((cfg) => esbuild.build(cfg)));
    console.log('[ducky-ext] built extension into extension/dist');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
