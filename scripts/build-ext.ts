import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { build as esbuild } from 'esbuild';
import { build as viteBuild } from 'vite';

// Minimal pure-Node PNG encoder for clean Spidy extension icons
function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const len = data.length;
  const out = new Uint8Array(12 + len);
  const view = new DataView(out.buffer);
  view.setUint32(0, len, false);
  out.set(Buffer.from(type, 'ascii'), 4);
  out.set(data, 8);
  view.setUint32(8 + len, crc32(out.subarray(4, 8 + len)), false);
  return out;
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderSpidyIcon(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const s = size;
  const rad = s * 0.22;

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    const idx = (y * s + x) * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    rgba[idx] = Math.round(rgba[idx] * inv + r * alpha);
    rgba[idx + 1] = Math.round(rgba[idx + 1] * inv + g * alpha);
    rgba[idx + 2] = Math.round(rgba[idx + 2] * inv + b * alpha);
    rgba[idx + 3] = Math.min(255, Math.round(rgba[idx + 3] + a * (1 - rgba[idx + 3] / 255)));
  };

  // Rounded oatmeal tile with brown border + minimalist spider silhouette
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Signed distance to rounded rect [1, s-1]
      const half = s * 0.5 - 0.5;
      const qx = Math.abs(px - s * 0.5) - (half - rad);
      const qy = Math.abs(py - s * 0.5) - (half - rad);
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;

      if (sdf <= 0.5) {
        const tileAlpha = Math.max(0, Math.min(1, 0.5 - sdf)) * 255;
        // Oatmeal bg #ebe3d3 with brown border #6f4a30
        const borderWidth = Math.max(1.2, s * 0.08);
        if (sdf > -borderWidth) {
          setPixel(x, y, 111, 74, 48, tileAlpha);
        } else {
          setPixel(x, y, 252, 249, 242, tileAlpha);
        }
      }

      // Silk thread from top to abdomen
      const threadDist = distToSegment(px, py, s * 0.5, s * 0.08, s * 0.5, s * 0.42);
      const threadStroke = Math.max(0.55, s * 0.025);
      if (threadDist < threadStroke + 0.5) {
        const a = Math.max(0, Math.min(1, threadStroke + 0.5 - threadDist)) * 160;
        setPixel(x, y, 40, 36, 32, a);
      }

      // 8 legs (2 segments each)
      const cx = s * 0.5;
      const cy = s * 0.54;
      const legs: Array<[number, number, number, number, number, number]> = [
        [cx - s * 0.04, cy - s * 0.03, cx - s * 0.22, cy - s * 0.24, cx - s * 0.34, cy - s * 0.14],
        [cx - s * 0.05, cy - s * 0.01, cx - s * 0.28, cy - s * 0.08, cx - s * 0.37, cy + s * 0.03],
        [cx - s * 0.05, cy + s * 0.02, cx - s * 0.27, cy + s * 0.10, cx - s * 0.35, cy + s * 0.22],
        [cx - s * 0.04, cy + s * 0.04, cx - s * 0.20, cy + s * 0.24, cx - s * 0.28, cy + s * 0.34],
        [cx + s * 0.04, cy - s * 0.03, cx + s * 0.22, cy - s * 0.24, cx + s * 0.34, cy - s * 0.14],
        [cx + s * 0.05, cy - s * 0.01, cx + s * 0.28, cy - s * 0.08, cx + s * 0.37, cy + s * 0.03],
        [cx + s * 0.05, cy + s * 0.02, cx + s * 0.27, cy + s * 0.10, cx + s * 0.35, cy + s * 0.22],
        [cx + s * 0.04, cy + s * 0.04, cx + s * 0.20, cy + s * 0.24, cx + s * 0.28, cy + s * 0.34],
      ];

      let minLeg = Infinity;
      for (const [hx, hy, kx, ky, fx, fy] of legs) {
        minLeg = Math.min(
          minLeg,
          distToSegment(px, py, hx, hy, kx, ky),
          distToSegment(px, py, kx, ky, fx, fy),
        );
      }
      const legStroke = Math.max(0.7, s * 0.028);
      if (minLeg < legStroke + 0.5) {
        const a = Math.max(0, Math.min(1, legStroke + 0.5 - minLeg)) * 235;
        setPixel(x, y, 75, 72, 68, a);
      }

      // Abdomen + Head
      const abdDist = Math.hypot((px - cx) / (s * 0.09), (py - (cy - s * 0.13)) / (s * 0.13));
      const headDist = Math.hypot((px - cx) / (s * 0.06), (py - (cy + s * 0.03)) / (s * 0.055));
      const bodyDist = Math.min(abdDist, headDist);
      if (bodyDist < 1.12) {
        const a = Math.max(0, Math.min(1, (1.12 - bodyDist) * 5)) * 255;
        setPixel(x, y, 22, 21, 20, a);
      }
    }
  }

  // Encode RGBA PNG
  const raw = new Uint8Array(s * (1 + s * 4));
  for (let y = 0; y < s; y++) {
    const rowStart = y * (1 + s * 4);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * s * 4, (y + 1) * s * 4), rowStart + 1);
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, s, false);
  ihdrView.setUint32(4, s, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', new Uint8Array(0))]);
}

async function main(): Promise<void> {
  const root = process.cwd();
  const outDir = path.join(root, 'dist-ext');
  const iconsSrc = path.join(root, 'extension', 'icons');
  const iconsOut = path.join(outDir, 'icons');

  // 1. Build React app into dist-ext/
  await viteBuild({ configFile: path.join(root, 'vite.ext.config.ts') });

  // 2. Bundle service worker and content script as standalone files
  await esbuild({
    entryPoints: [path.join(root, 'src', 'ext', 'background.ts')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'chrome116',
    outfile: path.join(outDir, 'background.js'),
  });

  await esbuild({
    entryPoints: [path.join(root, 'src', 'ext', 'arxivButton.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome116',
    outfile: path.join(outDir, 'arxiv-button.js'),
  });

  // 3. Ensure icons exist in extension/icons and copy manifest + icons into dist-ext/
  await fs.mkdir(iconsSrc, { recursive: true });
  await fs.mkdir(iconsOut, { recursive: true });
  for (const size of [16, 48, 128]) {
    const png = renderSpidyIcon(size);
    await fs.writeFile(path.join(iconsSrc, `icon-${size}.png`), png);
    await fs.writeFile(path.join(iconsOut, `icon-${size}.png`), png);
  }

  await fs.copyFile(
    path.join(root, 'extension', 'manifest.json'),
    path.join(outDir, 'manifest.json'),
  );

  console.log('Chrome Extension built cleanly into dist-ext/');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
