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

function renderSpidyIcon(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const s = size;
  const rad = s * 0.22;

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    const idx = (y * s + x) * 4;
    const alpha = Math.max(0, Math.min(1, a / 255));
    const inv = 1 - alpha;
    rgba[idx] = Math.round(rgba[idx] * inv + r * alpha);
    rgba[idx + 1] = Math.round(rgba[idx + 1] * inv + g * alpha);
    rgba[idx + 2] = Math.round(rgba[idx + 2] * inv + b * alpha);
    rgba[idx + 3] = Math.min(255, Math.round(rgba[idx + 3] + a * (1 - rgba[idx + 3] / 255)));
  };

  const cx = s * 0.5;
  const cy = s * 0.51;
  const headRx = s * 0.32;
  const headRy = s * 0.35;
  const noseX = cx;
  const noseY = cy + s * 0.03;

  // Helper for rotated eye SDF
  const eyeDist = (px: number, py: number, ex: number, ey: number, angle: number, rx: number, ry: number) => {
    const dx = px - ex;
    const dy = py - ey;
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    const lx = dx * c + dy * sn;
    const ly = -dx * sn + dy * c;
    // Slight teardrop pinch toward inner corner
    const pinch = lx < 0 ? 1 - 0.18 * (-lx / rx) : 1;
    return Math.hypot(lx / rx, ly / (ry * pinch));
  };

  const aa = Math.max(0.03, 1.2 / s);

  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // 1. Rounded badge background (#fcf9f2) with brown border (#6f4a30)
      const half = s * 0.5 - 0.5;
      const qx = Math.abs(px - s * 0.5) - (half - rad);
      const qy = Math.abs(py - s * 0.5) - (half - rad);
      const tileSdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;

      if (tileSdf <= 0.5) {
        const tileAlpha = Math.max(0, Math.min(1, 0.5 - tileSdf)) * 255;
        const borderWidth = Math.max(1.2, s * 0.075);
        if (tileSdf > -borderWidth) {
          setPixel(x, y, 111, 74, 48, tileAlpha);
        } else {
          setPixel(x, y, 252, 249, 242, tileAlpha);
        }
      }

      // 2. Spider-Man head silhouette (tapers slightly toward chin)
      const normY = (py - cy) / headRy;
      const taper = normY > 0 ? 1 - 0.16 * normY : 1;
      const headD = Math.hypot((px - cx) / (headRx * taper), normY);

      if (headD <= 1 + aa) {
        const headAlpha = Math.max(0, Math.min(1, (1 + aa - headD) / aa)) * 255;
        const outlineThresh = 1 - Math.max(0.09, 1.6 / s);

        if (headD > outlineThresh) {
          // Bold comic black outline
          setPixel(x, y, 20, 20, 24, headAlpha);
        } else {
          // Red suit base with subtle shading
          const shade = clamp01((px - cx) / headRx * 0.25 + normY * 0.25 + 0.35);
          let rr = Math.round(226 - shade * 32);
          let rg = Math.round(36 - shade * 10);
          let rb = Math.round(36 - shade * 10);

          // Subtle web lines on mask
          const dxN = px - noseX;
          const dyN = py - noseY;
          const rN = Math.hypot(dxN, dyN);
          const angN = Math.atan2(dyN, dxN);

          // 8 radial web spokes from nose bridge
          const spokeStep = Math.PI / 4;
          const nearestSpoke = Math.round(angN / spokeStep) * spokeStep;
          const spokeDist = Math.abs(angN - nearestSpoke) * rN;

          // Concentric web arcs
          const arc1 = Math.abs(rN - s * 0.13);
          const arc2 = Math.abs(rN - s * 0.23);
          const webStroke = Math.max(0.55, s * 0.016);
          const webDist = Math.min(spokeDist, arc1, arc2);

          if (webDist < webStroke) {
            const wBlend = Math.max(0, Math.min(1, (webStroke - webDist) / Math.max(0.5, webStroke))) * 0.72;
            rr = Math.round(rr * (1 - wBlend) + 22 * wBlend);
            rg = Math.round(rg * (1 - wBlend) + 20 * wBlend);
            rb = Math.round(rb * (1 - wBlend) + 24 * wBlend);
          }

          setPixel(x, y, rr, rg, rb, headAlpha);
        }

        // 3. Left & Right comic eyes (thick black rim + crisp white inner eye)
        const eyeXOff = s * 0.135;
        const eyeYPos = cy + s * 0.015;
        const outerRx = s * 0.125;
        const outerRy = s * 0.088;
        const innerRx = s * 0.082;
        const innerRy = s * 0.052;

        const dOuterL = eyeDist(px, py, cx - eyeXOff, eyeYPos, 0.42, outerRx, outerRy);
        const dInnerL = eyeDist(px, py, cx - eyeXOff + s * 0.008, eyeYPos + s * 0.004, 0.42, innerRx, innerRy);

        const dOuterR = eyeDist(px, py, cx + eyeXOff, eyeYPos, -0.42, outerRx, outerRy);
        const dInnerR = eyeDist(px, py, cx + eyeXOff - s * 0.008, eyeYPos + s * 0.004, -0.42, innerRx, innerRy);

        const dOuter = Math.min(dOuterL, dOuterR);
        const dInner = Math.min(dInnerL, dInnerR);

        if (dOuter <= 1 + aa * 2) {
          const rimA = Math.max(0, Math.min(1, (1 + aa * 2 - dOuter) / (aa * 2))) * 255;
          setPixel(x, y, 18, 18, 24, rimA);
        }
        if (dInner <= 1 + aa * 2) {
          const whiteA = Math.max(0, Math.min(1, (1 + aa * 2 - dInner) / (aa * 2))) * 255;
          setPixel(x, y, 255, 255, 255, whiteA);
        }
      }
    }
  }

  function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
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
    if (size === 48) {
      await fs.writeFile(path.join(root, 'public', 'favicon.png'), png);
    }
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
