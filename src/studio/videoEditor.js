/**
 * DeLo Pro Video Editor Engine (Dual Mode: Auto-Edit + Full Manual Timeline Editor)
 * - 10 Curated Anti-Slop Cinema Themes rendered via real-time Canvas Compositor
 * - Manual Color & Film Grade (Exposure, Contrast, Saturation, Temp, Grain, Halation, Vignette, Zoom)
 * - Aspect Ratios: 16:9, 9:16, 1:1, 4:5
 * - Auto-Edit Pipeline (Human-Breathing Cut, J/L-Cut Lead, Auto-Chapters)
 * - CMX 3600 .EDL Exporter + Built-in Synthetic Demo Video Generator
 */

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

export const ASPECT_DIMS = {
  '16:9': { w: 960, h: 540 },
  '9:16': { w: 540, h: 960 },
  '1:1': { w: 720, h: 720 },
  '4:5': { w: 640, h: 800 },
};

export const ANTI_SLOP_THEMES = [
  { id: 'vox', label: 'VOX / HARRIS DOC', grain: 10, halation: 0, vignette: 38, contrast: 110, sat: 96, temp: 0 },
  { id: 'a24', label: 'A24 CINEMA', grain: 48, halation: 45, vignette: 30, contrast: 106, sat: 88, temp: 18 },
  { id: 'swiss', label: 'SWISS BRUTALIST', grain: 8, halation: 0, vignette: 10, contrast: 112, sat: 85, temp: -6 },
  { id: 'analog16', label: 'ANALOG 16MM / VHS', grain: 72, halation: 60, vignette: 48, contrast: 108, sat: 90, temp: 22 },
  { id: 'noir', label: 'NOIR MONOCHROME', grain: 35, halation: 12, vignette: 62, contrast: 132, sat: 0, temp: 0 },
  { id: 'tech', label: 'APPLE / MKBHD TECH', grain: 0, halation: 0, vignette: 12, contrast: 105, sat: 104, temp: -4 },
  { id: 'cyber', label: 'CYBER / ANIME KINETIC', grain: 15, halation: 35, vignette: 35, contrast: 120, sat: 118, temp: -14 },
  { id: 'vlog', label: 'EDITORIAL VLOG (CALM)', grain: 20, halation: 28, vignette: 18, contrast: 98, sat: 94, temp: 16 },
  { id: 'podcast', label: 'PODCAST / TALKING-HEAD', grain: 0, halation: 0, vignette: 16, contrast: 104, sat: 102, temp: 4 },
  { id: 'raw', label: 'RAW / CUSTOM', grain: 0, halation: 0, vignette: 0, contrast: 100, sat: 100, temp: 0 },
];

export function fmtTimecode(sec, fps = 30) {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ff = Math.floor((s - Math.floor(s)) * fps);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

export function analyzeVideoAudio(audioBuffer, { thresholdDb = -33, breathPadMs = 180, jlCutMs = 120 } = {}) {
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const dur = audioBuffer.duration;
  const hop = Math.floor(sr * 0.05);
  const winSec = hop / sr;
  const breathPadSec = breathPadMs / 1000;
  const minSilenceSec = 0.55;
  const thresh = Math.pow(10, thresholdDb / 20);

  const rmsTrack = [];
  const active = [];
  for (let i = 0; i < data.length; i += hop) {
    let sum = 0;
    const end = Math.min(data.length, i + hop);
    for (let j = i; j < end; j++) sum += data[j] * data[j];
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    rmsTrack.push(rms);
    active.push(rms >= thresh);
  }

  const rawClips = [];
  let inSpeech = false;
  let segStart = 0;

  for (let i = 0; i < active.length; i++) {
    const t = i * winSec;
    if (active[i] && !inSpeech) {
      inSpeech = true;
      segStart = Math.max(0, t - breathPadSec);
    } else if (!active[i] && inSpeech) {
      let silentCount = 0;
      const needed = Math.ceil(minSilenceSec / winSec);
      while (i + silentCount < active.length && !active[i + silentCount] && silentCount < needed) {
        silentCount++;
      }
      if (silentCount >= needed || i === active.length - 1) {
        inSpeech = false;
        rawClips.push({
          start: Number(segStart.toFixed(2)),
          end: Number(Math.min(dur, t + breathPadSec).toFixed(2)),
        });
      }
    }
  }
  if (inSpeech) {
    rawClips.push({ start: Number(segStart.toFixed(2)), end: Number(dur.toFixed(2)) });
  }
  if (!rawClips.length && dur > 0) {
    rawClips.push({ start: 0, end: Number(dur.toFixed(2)) });
  }

  // Merge overlapping breathing pads into clean editable clips
  const merged = [];
  for (const c of rawClips) {
    if (!merged.length || c.start > merged[merged.length - 1].end) {
      merged.push({ ...c });
    } else {
      merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, c.end);
    }
  }

  const clips = merged.map((c, idx) => ({
    id: `clip-${idx + 1}`,
    label: `CLIP ${String(idx + 1).padStart(2, '0')}`,
    start: c.start,
    end: c.end,
    active: true,
    speed: 1.0,
  }));

  // Auto-chapters as editable overlays
  const overlays = clips.slice(0, 3).map((c, idx) => ({
    id: `ov-${idx + 1}`,
    text: idx === 0 ? 'Opening Premise' : idx === 1 ? 'Precision Audio Craft' : 'Final Rhythm',
    subtext: `CH ${String(idx + 1).padStart(2, '0')} · DELO STUDIO`,
    start: c.start,
    end: Number(Math.min(c.end, c.start + 1.8).toFixed(2)),
    position: 'bottom',
    style: 'lower-third',
  }));

  return {
    duration: Number(dur.toFixed(2)),
    breathPadMs,
    jlCutMs,
    clips,
    overlays,
    rmsTrack,
    winSec,
  };
}

export function generateCMX3600EDL({ clips, overlays, jlCutMs = 120 }, title = 'DELO_PRO_EDIT') {
  const activeClips = clips.filter((c) => c.active);
  const lines = [`TITLE: ${title}`, 'FCM: NON-DROP FRAME', ''];
  let recCursor = 0;

  activeClips.forEach((clip, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const dur = Math.max(0.08, (clip.end - clip.start) / (clip.speed || 1));
    lines.push(
      `${num}  AX       AA/V  C        ${fmtTimecode(clip.start)} ${fmtTimecode(clip.end)} ${fmtTimecode(recCursor)} ${fmtTimecode(recCursor + dur)}`
    );
    if (jlCutMs > 0 && idx > 0) {
      lines.push(`* DELO J/L-CUT AUDIO LEAD: ${jlCutMs}MS`);
    }
    if (clip.speed && clip.speed !== 1) {
      lines.push(`* SPEED: ${clip.speed.toFixed(2)}X`);
    }
    recCursor += dur;
  });

  if (overlays?.length) {
    lines.push('', '* DELO TEXT & CHAPTER OVERLAYS');
    overlays.forEach((ov) => {
      lines.push(`* ${fmtTimecode(ov.start)} - ${fmtTimecode(ov.end)} [${ov.style.toUpperCase()}] ${ov.text}`);
    });
  }

  return lines.join('\n');
}

let grainCanvas = null;
function getGrainCanvas() {
  if (grainCanvas) return grainCanvas;
  grainCanvas = document.createElement('canvas');
  grainCanvas.width = 160;
  grainCanvas.height = 160;
  const gctx = grainCanvas.getContext('2d');
  const img = gctx.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(Math.random() * 255);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 36;
  }
  gctx.putImageData(img, 0, 0);
  return grainCanvas;
}

export function renderCompositedFrame({
  ctx,
  video,
  width,
  height,
  theme = 'vox',
  grade = {},
  overlays = [],
  rmsTrack = [],
  winSec = 0.05,
  currentTime = 0,
}) {
  const g = {
    exposure: 100,
    contrast: 105,
    saturation: 100,
    temperature: 0,
    grain: 0,
    halation: 0,
    vignette: 20,
    zoom: 1.0,
    ...grade,
  };

  ctx.save();
  ctx.fillStyle = '#090b0a';
  ctx.fillRect(0, 0, width, height);

  // Sample vocal peak for smart emphasis zoom (Cyber / Podcast / Swiss)
  let energy = 0;
  if (rmsTrack.length && winSec > 0) {
    const idx = Math.min(rmsTrack.length - 1, Math.max(0, Math.floor(currentTime / winSec)));
    energy = clamp(rmsTrack[idx] * 3.8, 0, 1);
  }

  let autoZoom = 1.0;
  if (theme === 'cyber') autoZoom = 1.0 + energy * 0.09;
  else if (theme === 'swiss') autoZoom = 1.0 + energy * 0.06;
  else if (theme === 'podcast') autoZoom = energy > 0.45 ? 1.06 : 1.0;
  else if (theme === 'vox') autoZoom = 1.0 + energy * 0.02;

  const totalZoom = g.zoom * autoZoom;

  // Analog 16mm gate weave
  const weaveX = theme === 'analog16' ? (Math.sin(currentTime * 27) * 2.2) : 0;
  const weaveY = theme === 'analog16' ? (Math.cos(currentTime * 19) * 1.8) : 0;

  // CSS Canvas filter string combining theme & manual grade
  const isNoir = theme === 'noir';
  const sat = isNoir ? 0 : g.saturation;
  const sepia = g.temperature > 0 ? Math.min(0.45, g.temperature * 0.008) : 0;
  const hueRot = g.temperature < 0 ? g.temperature * 0.55 : 0;
  ctx.filter = `brightness(${g.exposure}%) contrast(${g.contrast}%) saturate(${sat}%) sepia(${sepia}) hue-rotate(${hueRot}deg)`;

  if (video && video.readyState >= 2 && video.videoWidth > 0) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(width / vw, height / vh) * totalZoom;
    const dw = vw * scale;
    const dh = vh * scale;
    const dx = (width - dw) / 2 + weaveX;
    const dy = (height - dh) / 2 + weaveY;
    ctx.drawImage(video, dx, dy, dw, dh);
  }
  ctx.filter = 'none';

  // Theme split-tone / color wash
  if (theme === 'cyber') {
    const split = ctx.createLinearGradient(0, 0, width, height);
    split.addColorStop(0, 'rgba(0, 195, 210, 0.14)');
    split.addColorStop(1, 'rgba(200, 35, 51, 0.16)');
    ctx.fillStyle = split;
    ctx.fillRect(0, 0, width, height);
  } else if (theme === 'vlog') {
    ctx.fillStyle = 'rgba(255, 224, 194, 0.08)';
    ctx.fillRect(0, 0, width, height);
  }

  // Halation Bloom
  if (g.halation > 2) {
    const a = (g.halation / 100) * 0.24;
    const halo = ctx.createRadialGradient(width * 0.5, height * 0.36, 12, width * 0.5, height * 0.36, width * 0.68);
    halo.addColorStop(0, `rgba(255, 162, 118, ${a})`);
    halo.addColorStop(1, 'rgba(255, 120, 80, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  }

  // Vignette
  if (g.vignette > 2) {
    const va = (g.vignette / 100) * 0.72;
    const vig = ctx.createRadialGradient(width / 2, height / 2, width * 0.24, width / 2, height / 2, width * 0.74);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${va})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // Film Grain
  if (g.grain > 2) {
    const gc = getGrainCanvas();
    const ox = Math.floor(Math.random() * 48);
    const oy = Math.floor(Math.random() * 48);
    ctx.globalAlpha = (g.grain / 100) * 0.75;
    for (let x = -ox; x < width; x += gc.width) {
      for (let y = -oy; y < height; y += gc.height) {
        ctx.drawImage(gc, x, y);
      }
    }
    ctx.globalAlpha = 1;
  }

  // Theme-specific architectural framing
  const m = Math.round(Math.min(width, height) * 0.042);
  if (theme === 'swiss') {
    ctx.strokeStyle = 'rgba(253, 245, 238, 0.48)';
    ctx.lineWidth = 1;
    ctx.strokeRect(m, m, width - m * 2, height - m * 2);
    ctx.fillStyle = '#fdf5ee';
    ctx.font = `500 ${Math.max(10, Math.round(width * 0.013))}px "DM Mono", monospace`;
    ctx.fillText('DELO // SWISS BRUTALIST', m + 12, m + 20);
    ctx.fillText(fmtTimecode(currentTime), width - m - 98, m + 20);
  } else if (theme === 'analog16') {
    ctx.fillStyle = 'rgba(255, 232, 195, 0.82)';
    ctx.font = `500 ${Math.max(11, Math.round(width * 0.015))}px "DM Mono", monospace`;
    ctx.fillText(`16MM // ${fmtTimecode(currentTime, 24)}`, m, m + 18);
  } else if (theme === 'podcast') {
    ctx.fillStyle = 'rgba(11, 15, 12, 0.65)';
    ctx.fillRect(m, m, 148, 28);
    ctx.fillStyle = '#c6f432';
    ctx.fillRect(m + 10, m + 10, 7, 7);
    ctx.fillStyle = '#fdf5ee';
    ctx.font = '500 11px "DM Mono", monospace';
    ctx.fillText('DELO STUDIO MIC', m + 24, m + 18);
  }

  // Manual & Auto Text/Chapter Overlays
  const activeOverlays = overlays.filter((ov) => currentTime >= ov.start && currentTime <= ov.end && ov.text.trim());
  activeOverlays.forEach((ov) => {
    const pad = Math.round(width * 0.05);
    const yBase = ov.position === 'top' ? pad + 44 : ov.position === 'center' ? height * 0.5 : height - pad - 56;

    if (ov.style === 'title') {
      ctx.fillStyle = 'rgba(11, 15, 12, 0.58)';
      ctx.fillRect(0, yBase - 34, width, 74);
      ctx.fillStyle = '#fdf5ee';
      ctx.textAlign = 'center';
      ctx.font = `800 ${Math.max(18, Math.round(width * 0.032))}px "Syne", sans-serif`;
      ctx.fillText(ov.text, width / 2, yBase + 6);
      if (ov.subtext) {
        ctx.fillStyle = 'rgba(253, 245, 238, 0.72)';
        ctx.font = `500 ${Math.max(10, Math.round(width * 0.013))}px "DM Mono", monospace`;
        ctx.fillText(ov.subtext, width / 2, yBase + 26);
      }
      ctx.textAlign = 'left';
    } else if (ov.style === 'callout') {
      ctx.fillStyle = theme === 'noir' ? '#ffffff' : '#c82333';
      ctx.fillRect(pad, yBase, Math.min(width - pad * 2, 340), 40);
      ctx.fillStyle = theme === 'noir' ? '#0d0d0d' : '#fdf5ee';
      ctx.font = `700 ${Math.max(12, Math.round(width * 0.017))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(ov.text, pad + 14, yBase + 25);
    } else {
      // Editorial Lower-Third (Anti-Slop Vox / Harris style)
      ctx.fillStyle = 'rgba(11, 15, 12, 0.76)';
      ctx.fillRect(pad, yBase, Math.min(width - pad * 2, 430), 54);
      ctx.fillStyle = theme === 'cyber' ? '#c6f432' : '#c82333';
      ctx.fillRect(pad, yBase, 5, 54);
      ctx.fillStyle = '#fdf5ee';
      ctx.font = `700 ${Math.max(13, Math.round(width * 0.019))}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(ov.text, pad + 18, yBase + 24);
      ctx.fillStyle = 'rgba(253, 245, 238, 0.68)';
      ctx.font = `500 ${Math.max(10, Math.round(width * 0.013))}px "DM Mono", monospace`;
      ctx.fillText(ov.subtext || `DELO // ${theme.toUpperCase()}`, pad + 18, yBase + 42);
    }
  });

  ctx.restore();
}

export async function generateDemoVideo(audioCtx) {
  const sr = audioCtx.sampleRate;
  const recDuration = 2.8;
  const recSamples = Math.floor(sr * recDuration);
  const fastBuf = audioCtx.createBuffer(1, recSamples, sr);
  const fch = fastBuf.getChannelData(0);

  const phrases = [
    { start: 0.15, end: 0.95, f0: 155, label: '01 / OPENING HOOK' },
    { start: 1.75, end: 2.65, f0: 178, label: '02 / PRECISION STUDIO' },
  ];

  for (let i = 0; i < recSamples; i++) {
    const t = i / sr;
    let s = Math.sin(2 * Math.PI * 58 * t) * 0.014 + (Math.random() * 2 - 1) * 0.006;
    for (const p of phrases) {
      if (t >= p.start && t <= p.end) {
        const loc = t - p.start;
        const syll = Math.max(0, Math.sin(2 * Math.PI * 5 * loc));
        s += (Math.sin(2 * Math.PI * p.f0 * t) * 0.45 + Math.sin(2 * Math.PI * p.f0 * 2 * t) * 0.22) * syll * 0.58;
      }
    }
    fch[i] = clamp(s, -0.95, 0.95);
  }

  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 360;
  const ctx = c.getContext('2d');

  const stream = c.captureStream(24);
  const dest = audioCtx.createMediaStreamDestination();
  const src = audioCtx.createBufferSource();
  src.buffer = fastBuf;
  src.connect(dest);
  dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));

  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  return new Promise((resolve) => {
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      const elapsed = (performance.now() - t0) / 1000;
      const activeP = phrases.find((p) => elapsed >= p.start && elapsed <= p.end);

      const bg = ctx.createLinearGradient(0, 0, 640, 360);
      bg.addColorStop(0, '#161b18');
      bg.addColorStop(1, '#2b2420');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 640, 360);

      ctx.fillStyle = activeP ? 'rgba(232, 146, 130, 0.26)' : 'rgba(255,255,255,0.05)';
      ctx.beginPath();
      ctx.arc(320, 148, 116 + (activeP ? Math.sin(elapsed * 16) * 8 : 0), 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ece3da';
      ctx.beginPath();
      ctx.arc(320, 136, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(320, 275, 108, 92, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = activeP ? '#c82333' : 'rgba(255,255,255,0.22)';
      for (let b = 0; b < 18; b++) {
        const bh = activeP ? 12 + Math.abs(Math.sin(elapsed * 14 + b * 0.7)) * 36 : 4;
        ctx.fillRect(212 + b * 12, 310 - bh / 2, 6, bh);
      }

      ctx.fillStyle = 'rgba(253, 245, 238, 0.88)';
      ctx.font = '600 13px monospace';
      ctx.fillText(activeP ? `SPEAKING · ${activeP.label}` : 'DEAD AIR (SILENCE GAP)', 22, 32);
      ctx.fillText(`${Math.min(elapsed, recDuration).toFixed(2)}s / ${recDuration.toFixed(1)}s`, 505, 32);

      if (elapsed < recDuration) raf = requestAnimationFrame(step);
    };

    recorder.onstop = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((tr) => tr.stop());
      resolve({ blob: new Blob(chunks, { type: mime }), audioBuffer: fastBuf, filename: 'delo-demo-clip.webm' });
    };

    recorder.start(120);
    src.start(0);
    step();
    setTimeout(() => {
      try {
        src.stop();
      } catch {
        /* noop */
      }
      if (recorder.state !== 'inactive') recorder.stop();
    }, Math.round(recDuration * 1000) + 120);
  });
}
