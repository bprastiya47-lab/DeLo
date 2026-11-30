import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { launchBrowser } from './browserHelper.mjs';
import { computeContrastRatio, getEditPreset, getSafeZoneRect, parseHexRgb } from '../src/studio/editPresets.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const OUT_DIR = path.join(__dirname, 'outputs');
const FRAMES_DIR = path.join(__dirname, 'frames');
const ffprobePath = ffprobeStatic.path;

fs.mkdirSync(FIXTURES_DIR, { recursive: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(FRAMES_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
};

function startDistServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const cleanPath = (req.url || '/').split('?')[0];
      let file = path.join(DIST, cleanPath === '/' ? 'index.html' : cleanPath);
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        file = path.join(file, 'index.html');
      }
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
      } else {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

function writeSpeechWav(wavPath, durationSec, speechWindows, sr = 48000) {
  const N = Math.floor(durationSec * sr);
  const buf = Buffer.alloc(44 + N * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + N * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(N * 2, 40);

  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const inWin = speechWindows.find((w) => t >= w.start && t <= w.end);
    let s = Math.sin(2 * Math.PI * 55 * t) * 0.002;
    if (inWin) {
      const env = Math.max(0.2, Math.abs(Math.sin(2 * Math.PI * 3.8 * t)));
      const f0 = 155 + 24 * Math.sin(2 * Math.PI * 1.5 * t);
      s +=
        (Math.sin(2 * Math.PI * f0 * t) * 0.42 +
          Math.sin(2 * Math.PI * f0 * 2 * t) * 0.22 +
          Math.sin(2 * Math.PI * f0 * 3 * t) * 0.11) *
        env *
        0.55;
    }
    const clamped = Math.max(-0.98, Math.min(0.98, s));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(wavPath, buf);
}

function generateTestFixtures() {
  // 1. Talking-head 9:16 with two 0.9s dead-air gaps
  const v1Wav = path.join(FIXTURES_DIR, 'v1.wav');
  const v1Mp4 = path.join(FIXTURES_DIR, 'test-1-talking-9x16.mp4');
  writeSpeechWav(v1Wav, 9.0, [
    { start: 0.2, end: 2.6 },
    { start: 3.5, end: 5.9 },
    { start: 6.8, end: 8.8 },
  ]);
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=9',
    '-i', v1Wav,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-shortest',
    v1Mp4,
  ], { stdio: 'ignore' });

  // 2. Horizontal 16:9 with speech (for Sinematik Tenang + 16:9 -> 9:16 reframing)
  const v2Wav = path.join(FIXTURES_DIR, 'v2.wav');
  const v2Mp4 = path.join(FIXTURES_DIR, 'test-2-horizontal-16x9.mp4');
  writeSpeechWav(v2Wav, 7.2, [{ start: 0.1, end: 7.0 }]);
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'smptehdbars=size=1280x720:rate=30:duration=7.2,hue=H=2*PI*t/7',
    '-i', v2Wav,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-shortest',
    v2Mp4,
  ], { stdio: 'ignore' });

  // 3. Silent visual clip (no speech, for Anime Cepat ~1s cuts)
  const v3Mp4 = path.join(FIXTURES_DIR, 'test-3-silent-visual.mp4');
  execFileSync(ffmpegPath, [
    '-y',
    '-f', 'lavfi', '-i', 'mandelbrot=size=1280x720:rate=30:maxiter=40',
    '-t', '5.0',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-an',
    v3Mp4,
  ], { stdio: 'ignore' });

  return { v1Mp4, v2Mp4, v3Mp4 };
}

function probeMp4(mp4Path) {
  const out = execFileSync(ffprobePath, [
    '-v', 'error',
    '-show_format',
    '-show_streams',
    '-of', 'json',
    mp4Path,
  ], { encoding: 'utf8' });
  return JSON.parse(out);
}

function measureMp4LoudnessAndDefects(mp4Path, hasAudio) {
  let lufs = null;
  let truePeak = null;
  if (hasAudio) {
    try {
      const res = execFileSync(ffmpegPath, [
        '-i', mp4Path,
        '-af', 'ebur128=peak=true',
        '-f', 'null', '-',
      ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      void res;
    } catch (e) {
      // ffmpeg writes ebur128 summary to stderr even on success, or we capture stderr via spawnSync
      void e;
    }
    // Capture stderr cleanly using node:child_process execFileSync with redirect trick via stderr
  }

  // Use a small helper to capture stderr reliably on exit 0
  const runFfmpegStderr = (args) => {
    const out = execFileSync(ffmpegPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return out;
  };
  void runFfmpegStderr;

  return { lufs, truePeak };
}

import { spawnSync } from 'node:child_process';

function ffmpegStderr(args) {
  const r = spawnSync(ffmpegPath, args, { encoding: 'utf8' });
  return `${r.stdout || ''}\n${r.stderr || ''}`;
}

function inspectExportedVideo(mp4Path, expectedTimelineDur, hasAudio, casePrefix) {
  const probe = probeMp4(mp4Path);
  const vStream = probe.streams.find((s) => s.codec_type === 'video');
  const aStream = probe.streams.find((s) => s.codec_type === 'audio');

  const vDur = Number(vStream?.duration || probe.format?.duration || 0);
  const aDur = aStream ? Number(aStream.duration || vDur) : vDur;
  const avDriftMs = aStream ? Math.abs(vDur - aDur) * 1000 : 0;
  const durDiffMs = Math.abs(vDur - expectedTimelineDur) * 1000;

  let integratedLufs = null;
  let truePeakDbtp = null;
  if (aStream && hasAudio) {
    const log = ffmpegStderr(['-i', mp4Path, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
    const iMatches = [...log.matchAll(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/g)];
    const tpMatches = [...log.matchAll(/Peak:\s*(-?\d+(?:\.\d+)?)\s*dBFS/g)];
    if (iMatches.length) integratedLufs = Number(iMatches[iMatches.length - 1][1]);
    if (tpMatches.length) truePeakDbtp = Number(tpMatches[tpMatches.length - 1][1]);
  }

  // Check black frames (> 2 consecutive frames = > 0.07s at 30fps)
  const blackLog = ffmpegStderr(['-i', mp4Path, '-vf', 'blackdetect=d=0.07:pix_th=0.08', '-an', '-f', 'null', '-']);
  const blackEvents = [...blackLog.matchAll(/black_duration:(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));

  // Check frozen frames (> 2 consecutive identical frames = > 0.07s at 30fps)
  const freezeLog = ffmpegStderr(['-i', mp4Path, '-vf', 'freezedetect=n=-60dB:d=0.08', '-an', '-f', 'null', '-']);
  const freezeEvents = [...freezeLog.matchAll(/freeze_duration:(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));

  // Extract 5 sample frames across duration for visual audit
  const framePaths = [];
  for (let k = 1; k <= 5; k++) {
    const ts = Math.max(0.05, Math.min(vDur - 0.05, (vDur * k) / 6));
    const fPath = path.join(FRAMES_DIR, `${casePrefix}-frame-0${k}.png`);
    spawnSync(ffmpegPath, ['-y', '-ss', ts.toFixed(3), '-i', mp4Path, '-frames:v', '1', fPath], { stdio: 'ignore' });
    if (fs.existsSync(fPath)) framePaths.push(fPath);
  }

  return {
    ffprobeOk: Boolean(vStream && vStream.width > 0 && vStream.height > 0),
    width: vStream?.width || 0,
    height: vStream?.height || 0,
    vDur: Number(vDur.toFixed(3)),
    aDur: Number(aDur.toFixed(3)),
    avDriftMs: Number(avDriftMs.toFixed(1)),
    durDiffMs: Number(durDiffMs.toFixed(1)),
    integratedLufs,
    truePeakDbtp,
    blackEvents,
    freezeEvents,
    framePaths,
  };
}

function evaluatePlanGates(plan, words, presetId) {
  const preset = getEditPreset(presetId);

  // 1. No mid-word cuts
  let midWordCuts = 0;
  for (const c of plan.clips) {
    for (const w of words) {
      if (c.start > w.start + 0.03 && c.start < w.end - 0.03) midWordCuts++;
      if (c.end > w.start + 0.03 && c.end < w.end - 0.03) midWordCuts++;
    }
  }

  // 2. Remaining silence > 0.5s (for presets that do NOT preserve pauses)
  let remainingLongSilences = 0;
  if (!preset.preservePauses && words.length > 1) {
    const tlW = plan.timelineWords || [];
    for (let i = 1; i < tlW.length; i++) {
      const gap = tlW[i].timelineStart - tlW[i - 1].timelineEnd;
      if (gap > 0.52) remainingLongSilences++;
    }
  }

  // 3. Average shot duration in preset range
  const [minShot, maxShot] = preset.shotRangeSec;
  const shotInRange = plan.avgShotSec >= minShot - 0.05 && plan.avgShotSec <= maxShot + 0.05;

  // 4. Max 1 primary effect per 3s
  const primaryDecs = plan.decisions
    .filter((d) => d.active && ['punch-in', 'keyword-card', 'broll'].includes(d.type))
    .sort((a, b) => a.timelineStart - b.timelineStart);
  let effectSpacingViolations = 0;
  for (let i = 1; i < primaryDecs.length; i++) {
    if (primaryDecs[i].timelineStart - primaryDecs[i - 1].timelineStart < 2.95) {
      effectSpacingViolations++;
    }
  }

  // 5. Safe zone & WCAG AA contrast >= 4.5:1
  const safe = getSafeZoneRect(1080, 1920, '9:16');
  const safeZoneOk = safe.y >= 1920 * 0.12 - 1 && safe.bottom <= 1920 * 0.78 + 1 && safe.right <= 1080 * 0.88 + 1;
  const c1 = computeContrastRatio(parseHexRgb(preset.palette.cardFg), parseHexRgb(preset.palette.cardBg));
  const c2 = computeContrastRatio(parseHexRgb(preset.palette.cardAltFg), parseHexRgb(preset.palette.cardAltBg));
  const minContrast = Math.min(c1, c2);

  return {
    midWordCuts,
    remainingLongSilences,
    avgShotSec: plan.avgShotSec,
    shotRange: preset.shotRangeSec,
    shotInRange,
    effectSpacingViolations,
    safeZoneOk,
    minContrast,
  };
}

async function main() {
  const { v1Mp4, v2Mp4, v3Mp4 } = generateTestFixtures();
  const { srv, port } = await startDistServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await launchBrowser(['--enable-webgl', '--ignore-gpu-blocklist']);

  const TALKING_WORDS = [
    { word: 'selamat', start: 0.25, end: 0.65 },
    { word: 'datang', start: 0.70, end: 1.05 },
    { word: 'di', start: 1.10, end: 1.25 },
    { word: 'proklamasi', start: 1.30, end: 1.95 },
    { word: 'studio', start: 2.00, end: 2.55 },
    // 0.95s dead-air gap here (2.55 -> 3.50)
    { word: 'eee', start: 3.52, end: 3.72 }, // filler word
    { word: 'produksi', start: 3.78, end: 4.35 },
    { word: 'audio', start: 4.40, end: 4.85 },
    { word: 'terukur', start: 4.90, end: 5.85 },
    // 0.95s dead-air gap here (5.85 -> 6.80)
    { word: 'kualitas', start: 6.85, end: 7.45 },
    { word: 'sinematik', start: 7.50, end: 8.15 },
    { word: 'lokal', start: 8.20, end: 8.75 },
  ];

  const CASES = [
    {
      id: 'case1-podcast',
      label: 'Video 1: Bicara 9:16 (Podcast Kinetik)',
      videoPath: v1Mp4,
      presetId: 'podcast-kinetik',
      aspect: '9:16',
      words: TALKING_WORDS,
      expectAudio: true,
    },
    {
      id: 'case2-sinematik',
      label: 'Video 2: Horizontal 16:9 -> 9:16 (Sinematik Tenang)',
      videoPath: v2Mp4,
      presetId: 'sinematik-tenang',
      aspect: '9:16',
      words: [],
      expectAudio: true,
    },
    {
      id: 'case3-anime',
      label: 'Video 3: Tanpa Suara -> 9:16 (Anime Cepat)',
      videoPath: v3Mp4,
      presetId: 'anime-cepat',
      aspect: '9:16',
      words: [],
      expectAudio: false,
    },
  ];

  const report = [];
  let allPassed = true;

  for (const tc of CASES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${baseUrl}/studio/#editor`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__DELO_EDITOR__), null, { timeout: 10000 });

    await page.evaluate(({ presetId, aspect, words }) => {
      window.__DELO_EDITOR__.setPreset(presetId);
      window.__DELO_EDITOR__.setAspect(aspect);
      window.__DELO_EDITOR__.setWords(words);
    }, { presetId: tc.presetId, aspect: tc.aspect, words: tc.words });

    // Upload real MP4 fixture via file input
    await page.setInputFiles('#video-file-input', tc.videoPath);
    await page.waitForFunction(() => Boolean(window.__DELO_EDITOR__.getState().plan?.clips?.length), null, { timeout: 15000 });

    const plan = await page.evaluate(() => window.__DELO_EDITOR__.getState().plan);
    const planGates = evaluatePlanGates(plan, tc.words, tc.presetId);

    // Export real MP4 via WebCodecs + mp4-muxer
    const exportRes = await page.evaluate(async () => {
      const res = await window.__DELO_EDITOR__.exportMp4Blob();
      const arr = new Uint8Array(await res.blob.arrayBuffer());
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < arr.length; i += chunk) {
        bin += String.fromCharCode(...arr.subarray(i, i + chunk));
      }
      return {
        b64: btoa(bin),
        encoder: res.encoder,
        width: res.width,
        height: res.height,
        timelineDuration: res.timelineDuration,
        audioMetrics: res.audioMetrics,
      };
    });

    const outMp4 = path.join(OUT_DIR, `${tc.id}.mp4`);
    fs.writeFileSync(outMp4, Buffer.from(exportRes.b64, 'base64'));
    const mediaCheck = inspectExportedVideo(outMp4, exportRes.timelineDuration, tc.expectAudio, tc.id);

    const gates = {
      noMidWordCut: planGates.midWordCuts === 0,
      noLongSilence: planGates.remainingLongSilences === 0,
      shotDurationInRange: planGates.shotInRange,
      maxOneEffectPer3s: planGates.effectSpacingViolations === 0,
      safeZoneAndContrast: planGates.safeZoneOk && planGates.minContrast >= 4.5,
      loudnessAndPeak: tc.expectAudio
        ? mediaCheck.integratedLufs !== null &&
          Math.abs(mediaCheck.integratedLufs - -14.0) <= 1.2 &&
          mediaCheck.truePeakDbtp !== null &&
          mediaCheck.truePeakDbtp <= -0.9
        : true,
      avSyncAndDuration: mediaCheck.avDriftMs < 33.4 && mediaCheck.durDiffMs < 100,
      noBlackOrFreeze: mediaCheck.blackEvents.length === 0 && mediaCheck.freezeEvents.length === 0,
      ffprobeReadable: mediaCheck.ffprobeOk,
    };

    const casePass = Object.values(gates).every(Boolean);
    if (!casePass) allPassed = false;

    report.push({
      case: tc.label,
      encoder: exportRes.encoder,
      resolution: `${mediaCheck.width}x${mediaCheck.height}`,
      planGates,
      mediaCheck,
      gates,
      casePass,
    });

    await page.close();
  }

  await browser.close();
  srv.close();

  console.log('=== DELO QA:EDIT (BAGIAN 2.5 GERBANG KUALITAS OTOMATIS) ===');
  for (const r of report) {
    console.log(`\n[${r.casePass ? 'LOLOS' : 'GAGAL'}] ${r.case}`);
    console.log(`  Encoder / Resolusi : ${r.encoder} (${r.resolution})`);
    console.log(`  Potongan tengah kata: ${r.planGates.midWordCuts} (${r.gates.noMidWordCut ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Jeda > 0,5 dtk     : ${r.planGates.remainingLongSilences} (${r.gates.noLongSilence ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Durasi shot rata2  : ${r.planGates.avgShotSec} dtk (target ${r.planGates.shotRange[0]}–${r.planGates.shotRange[1]} dtk) (${r.gates.shotDurationInRange ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Efek maks 1/3 dtk  : pelanggaran=${r.planGates.effectSpacingViolations} (${r.gates.maxOneEffectPer3s ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Zona aman & WCAG AA: safe=${r.planGates.safeZoneOk}, kontras=${r.planGates.minContrast}:1 (${r.gates.safeZoneAndContrast ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Loudness / TruePeak: ${r.mediaCheck.integratedLufs ?? 'N/A (tanpa suara)'} LUFS / ${r.mediaCheck.truePeakDbtp ?? 'N/A'} dBTP (${r.gates.loudnessAndPeak ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  A/V drift & durasi : drift=${r.mediaCheck.avDriftMs} ms, selisih durasi=${r.mediaCheck.durDiffMs} ms (v=${r.mediaCheck.vDur}s, a=${r.mediaCheck.aDur}s) (${r.gates.avSyncAndDuration ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Frame hitam / beku : black=${r.mediaCheck.blackEvents.length}, freeze=${r.mediaCheck.freezeEvents.length} (${r.gates.noBlackOrFreeze ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  ffprobe MP4 valid  : ${r.mediaCheck.ffprobeOk} (${r.gates.ffprobeReadable ? 'LOLOS' : 'GAGAL'})`);
    console.log(`  Frame sampel       : ${r.mediaCheck.framePaths.length} PNG disimpan di qa/frames/`);
  }

  if (!allPassed) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
