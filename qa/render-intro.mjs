import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const require = createRequire('C:\\Users\\Bayup\\.gemini\\antigravity\\scratch\\takt-promo\\package.json');
const { chromium } = require('playwright-core');
const ffmpegPath = require('ffmpeg-static');

const HTML = path.join(ROOT, 'intro-preview.html');
const OUT_WAV = path.join(__dirname, 'intro-sfx.wav');
const OUT_MP4 = path.join(ROOT, 'delo-intro-preview.mp4');
const W = 1280, H = 720, FPS = 30, DUR = 4.5;
const FRAMES = Math.floor(FPS * DUR);

const SHOTS = new Map([
  [12, 'v2-01-string.png'],    // 0.40s: Plucked acoustic string
  [38, 'v2-02-waves.png'],     // 1.26s: Topographic soundwave + SHAPE THE FRAME
  [68, 'v2-03-inversion.png'], // 2.26s: Porcelain iris inverting Obsidian -> Warm Porcelain!
  [99, 'v2-04-shutters.png'],  // 3.30s: 6 Staggered gallery shutters revealing Landing Page!
]);

// Synthesize 4.5s minimalist fine-art cinema audio signature (48kHz stereo 16-bit WAV)
function generateIntroWav(wavPath) {
  const SR = 48000;
  const N = Math.floor(SR * DUR);
  const L = new Float32Array(N);
  const R = new Float32Array(N);

  const add = (i, v, pan = 0) => {
    if (i < 0 || i >= N) return;
    L[i] += v * Math.cos(((pan + 1) * Math.PI) / 4);
    R[i] += v * Math.sin(((pan + 1) * Math.PI) / 4);
  };

  // 1. Plucked Low Acoustic String (0.08s) — warm F2 (87.3Hz) + harmonics
  for (let i = Math.floor(0.08 * SR); i < Math.floor(1.4 * SR); i++) {
    const t = i / SR - 0.08;
    const env = (1 - Math.exp(-t * 320)) * Math.exp(-t * 3.2);
    const v =
      (Math.sin(2 * Math.PI * 87.31 * t) * 0.55 +
        Math.sin(2 * Math.PI * 174.61 * t) * 0.30 * Math.exp(-t * 2) +
        Math.sin(2 * Math.PI * 261.63 * t) * 0.18 * Math.exp(-t * 4)) *
      env * 0.65;
    add(i, v, 0);
  }

  // 2. Shimmering Harmonic Swell across Topographic Waves (0.55s -> 2.1s)
  const chord = [174.61, 220.0, 261.63, 329.63, 523.25]; // Fmaj9
  chord.forEach((f, idx) => {
    const pan = (idx / (chord.length - 1) - 0.5) * 1.2;
    for (let i = Math.floor(0.55 * SR); i < Math.floor(3.6 * SR); i++) {
      const t = i / SR - 0.55;
      const swell = Math.min(1, t / 1.1) * Math.exp(-Math.max(0, t - 1.55) * 2.1);
      const v = Math.sin(2 * Math.PI * f * t + Math.sin(t * 2.5) * 0.15) * swell * 0.11;
      add(i, v, pan);
    }
  });

  // 3. Porcelain Inversion Sub-Bass Bloom (1.92s) — deep warm 110Hz -> 44Hz sweep + glass ping
  let ph = 0;
  for (let i = Math.floor(1.92 * SR); i < Math.floor(3.4 * SR); i++) {
    const t = i / SR - 1.92;
    const freq = 43.65 + 72 * Math.exp(-t * 14);
    ph += (2 * Math.PI * freq) / SR;
    const env = (1 - Math.exp(-t * 180)) * Math.exp(-t * 2.4);
    const sub = Math.tanh(Math.sin(ph) * 1.5) * env * 0.65;
    const chime = Math.sin(2 * Math.PI * 1046.5 * t) * Math.exp(-t * 4.5) * 0.14;
    add(i, sub + chime, 0);
  }

  // 4. Staggered Gallery Shutter Soft Whoosh (2.95s -> 3.85s)
  let lp = 0;
  let seed = 1337;
  for (let i = Math.floor(2.95 * SR); i < Math.floor(3.95 * SR); i++) {
    const p = (i / SR - 2.95) / 1.0;
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const n = (seed / 0xffffffff) * 2 - 1;
    const env = Math.sin(p * Math.PI);
    lp += (0.03 + env * 0.22) * (n - lp);
    add(i, lp * env * 0.22, (p - 0.5) * 0.8);
  }

  // Normalize & write 16-bit stereo WAV
  let peak = 0;
  for (let i = 0; i < N; i++) {
    L[i] = Math.tanh(L[i]);
    R[i] = Math.tanh(R[i]);
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const scale = peak > 0 ? 0.88 / peak : 1;
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  let off = 44;
  for (let i = 0; i < N; i++) {
    buf.writeInt16LE(Math.round(L[i] * scale * 32767), off);
    buf.writeInt16LE(Math.round(R[i] * scale * 32767), off + 2);
    off += 4;
  }
  fs.writeFileSync(wavPath, buf);
}

async function main() {
  generateIntroWav(OUT_WAV);

  const browser = await chromium.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu-sandbox', '--headless=new'],
  });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(pathToFileURL(HTML).href, { waitUntil: 'load' });
  await page.evaluate(({ w, h }) => window.enableRenderMode(w, h), { w: W, h: H });

  const ff = spawn(ffmpegPath, [
    '-y',
    '-f', 'image2pipe', '-vcodec', 'png', '-r', String(FPS), '-i', 'pipe:0',
    '-i', OUT_WAV,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-movflags', '+faststart', '-shortest',
    OUT_MP4,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });

  const done = new Promise((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg ${c}`)))));

  for (let f = 0; f < FRAMES; f++) {
    const t = f / FPS;
    const b64 = await page.evaluate((sec) => {
      window.renderAtTime(sec);
      return document.getElementById('c').toDataURL('image/png').slice('data:image/png;base64,'.length);
    }, t);
    const buf = Buffer.from(b64, 'base64');
    if (SHOTS.has(f)) fs.writeFileSync(path.join(__dirname, SHOTS.get(f)), buf);
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
  }

  ff.stdin.end();
  await done;
  await browser.close();
  console.log(`Rendered v2 ${OUT_MP4} (${(fs.statSync(OUT_MP4).size / 1024).toFixed(0)} KB)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
