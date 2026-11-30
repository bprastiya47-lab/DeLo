import './styles/main.css';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { DeloScene } from './scene/DeloScene.js';
import {
  analyzeReferenceVoice,
  createDemoNoisyVoiceBuffer,
  detectSpeechSegments,
  encodeWavPCM16,
  renderProcessedAudio,
} from './studio/audioEngine.js';

gsap.registerPlugin(ScrollTrigger);

// ============================================================================
// 1. THREE.JS WEBGL2 STUDIO SCENE
// ============================================================================
const canvas = document.getElementById('delo-canvas');
let deloScene = null;
try {
  if (canvas) deloScene = new DeloScene(canvas);
} catch (err) {
  console.warn('WebGL unavailable:', err);
}

// ============================================================================
// 2. LENIS SMOOTH SCROLL + TOPBAR BLUR + QUICK DOCK SYNC
// ============================================================================
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const lenis = new Lenis({
  lerp: reducedMotion ? 1 : 0.085,
  smoothWheel: !reducedMotion,
});

const progressEl = document.getElementById('scroll-progress');
const topbar = document.getElementById('topbar');
const dockItems = Array.from(document.querySelectorAll('.dock-item'));
const sections = ['hero', 'clean', 'voice', 'autocut']
  .map((id) => document.getElementById(id))
  .filter(Boolean);

function updateScrollUI(scrollY, progress) {
  if (progressEl) progressEl.style.transform = `scaleX(${progress})`;
  if (topbar) topbar.classList.toggle('is-scrolled', scrollY > 36);
  deloScene?.setScrollProgress(progress);

  const probeY = scrollY + window.innerHeight * 0.42;
  let activeId = 'hero';
  for (const sec of sections) {
    if (probeY >= sec.offsetTop) activeId = sec.id;
  }
  dockItems.forEach((item) => {
    item.classList.toggle('is-active', item.dataset.dock === activeId);
  });
}

lenis.on('scroll', ({ scroll, progress }) => {
  ScrollTrigger.update();
  updateScrollUI(scroll, progress);
});

window.addEventListener('scroll', () => {
  const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  updateScrollUI(window.scrollY, window.scrollY / max);
}, { passive: true });

gsap.ticker.add((time) => lenis.raf(time * 1000));
gsap.ticker.lagSmoothing(0);

document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
  anchor.addEventListener('click', (e) => {
    const id = anchor.getAttribute('href');
    const target = id && document.querySelector(id);
    if (!target) return;
    e.preventDefault();
    closeIndexMenu();
    lenis.scrollTo(target, { offset: 0, duration: 1.15 });
  });
});

// ============================================================================
// 3. GSAP REVEALS & MAGNETIC BUTTONS
// ============================================================================
if (!reducedMotion) {
  gsap.from('.reveal-hero', {
    yPercent: 115,
    duration: 1.1,
    stagger: 0.12,
    ease: 'power4.out',
    delay: 0.1,
  });
  gsap.from('.hero .eyebrow, .hero-bottom', {
    opacity: 0,
    y: 16,
    duration: 0.85,
    stagger: 0.12,
    ease: 'power3.out',
    delay: 0.3,
  });

  document.querySelectorAll('.sector').forEach((sec) => {
    gsap.from(sec.querySelectorAll('.reveal-scroll'), {
      yPercent: 115,
      duration: 0.95,
      stagger: 0.1,
      ease: 'power4.out',
      scrollTrigger: { trigger: sec, start: 'top 82%', once: true },
    });
  });
}

if (!reducedMotion && window.matchMedia('(pointer: fine)').matches) {
  document.querySelectorAll('.magnetic').forEach((el) => {
    const xTo = gsap.quickTo(el, 'x', { duration: 0.45, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.45, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      xTo(Math.max(-7, Math.min(7, (e.clientX - (r.left + r.width / 2)) * 0.2)));
      yTo(Math.max(-7, Math.min(7, (e.clientY - (r.top + r.height / 2)) * 0.2)));
    });
    el.addEventListener('pointerleave', () => { xTo(0); yTo(0); });
  });
}

// ============================================================================
// 4. CLOCK, THEME TOGGLE & INDEX MENU
// ============================================================================
const clockEl = document.getElementById('live-clock');
function updateClock() {
  if (!clockEl) return;
  const now = new Date();
  clockEl.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} WIB`;
}
updateClock();
setInterval(updateClock, 15000);

document.getElementById('theme-toggle')?.addEventListener('click', () => {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const next = isDark ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  deloScene?.setTheme(next === 'dark');
  drawWaveform(currentBuffer);
});

const menuBtn = document.getElementById('menu-trigger');
const overlay = document.getElementById('index-overlay');
function closeIndexMenu() {
  menuBtn?.setAttribute('aria-expanded', 'false');
  overlay?.classList.remove('is-open');
  overlay?.setAttribute('aria-hidden', 'true');
  lenis.start();
}
menuBtn?.addEventListener('click', () => {
  const open = menuBtn.getAttribute('aria-expanded') === 'true';
  if (open) closeIndexMenu();
  else {
    menuBtn.setAttribute('aria-expanded', 'true');
    overlay?.classList.add('is-open');
    overlay?.setAttribute('aria-hidden', 'false');
    lenis.stop();
  }
});
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeIndexMenu(); });

// ============================================================================
// 5. WORKBENCH 01: REAL IN-BROWSER VOICE CLEAN & -14 LUFS DSP
// ============================================================================
let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

let rawBuffer = null;
let processedBuffer = null;
let currentBuffer = null;
let playingSource = null;
let useProcessed = true;
let activeRecorder = null;

const wfCanvas = document.getElementById('waveform-canvas');
const wfCtx = wfCanvas?.getContext('2d');
const cleanStatus = document.getElementById('clean-status');
const cleanFilename = document.getElementById('clean-filename');
const cleanDb = document.getElementById('clean-db');
const cleanPlayBtn = document.getElementById('clean-play-btn');
const cleanAbBtn = document.getElementById('clean-ab-btn');
const cleanExportBtn = document.getElementById('clean-export-btn');
const cleanRecordBtn = document.getElementById('clean-record-btn');

function getDspOpts() {
  return {
    rumble: document.getElementById('opt-rumble').checked,
    denoise: document.getElementById('opt-denoise').checked,
    presence: document.getElementById('opt-presence').checked,
    loudness: document.getElementById('opt-loudness').checked,
  };
}

function drawWaveform(buffer) {
  if (!wfCtx || !wfCanvas) return;
  const w = wfCanvas.width;
  const h = wfCanvas.height;
  wfCtx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const strokeMain = isDark ? '#c6f432' : '#c82333';
  const strokeOrig = isDark ? 'rgba(237,235,227,0.55)' : 'rgba(13,13,13,0.45)';

  // Center baseline
  wfCtx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
  wfCtx.beginPath();
  wfCtx.moveTo(0, h / 2);
  wfCtx.lineTo(w, h / 2);
  wfCtx.stroke();

  if (!buffer) return;
  const data = buffer.getChannelData(0);
  const bars = 120;
  const step = Math.max(1, Math.floor(data.length / bars));
  const bw = w / bars;

  wfCtx.fillStyle = useProcessed ? strokeMain : strokeOrig;
  for (let i = 0; i < bars; i++) {
    let max = 0;
    const start = i * step;
    for (let j = 0; j < step; j++) {
      const a = Math.abs(data[start + j] || 0);
      if (a > max) max = a;
    }
    const bh = Math.max(3, max * (h * 0.88));
    wfCtx.fillRect(i * bw + 1.5, (h - bh) / 2, Math.max(2, bw - 3), bh);
  }
}

async function rebuildProcessed() {
  if (!rawBuffer) return;
  cleanStatus.textContent = 'PROCESSING LOCAL DSP...';
  processedBuffer = await renderProcessedAudio(rawBuffer, getDspOpts());
  currentBuffer = useProcessed ? processedBuffer : rawBuffer;
  drawWaveform(currentBuffer);
  cleanStatus.textContent = `READY · ${rawBuffer.duration.toFixed(1)}S · LOCAL DSP`;
  cleanPlayBtn.disabled = false;
  cleanAbBtn.disabled = false;
  cleanExportBtn.disabled = false;
}

function stopPlayback() {
  if (playingSource) {
    try { playingSource.stop(); } catch { /* noop */ }
    playingSource = null;
  }
  cleanPlayBtn.textContent = 'PLAY';
  deloScene?.setAudioEnergy(0);
}

function startPlayback() {
  if (!currentBuffer) return;
  stopPlayback();
  const ctx = getAudioCtx();
  const src = ctx.createBufferSource();
  src.buffer = useProcessed ? processedBuffer : rawBuffer;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  src.connect(analyser);
  analyser.connect(ctx.destination);

  const bins = new Uint8Array(analyser.frequencyBinCount);
  let active = true;
  const meterLoop = () => {
    if (!active) return;
    analyser.getByteTimeDomainData(bins);
    let sum = 0;
    for (let i = 0; i < bins.length; i++) {
      const v = (bins[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / bins.length);
    const db = rms > 0.0005 ? (20 * Math.log10(rms)).toFixed(1) : '-∞';
    cleanDb.textContent = `${db} dB`;
    deloScene?.setAudioEnergy(Math.min(1, rms * 3.5));
    requestAnimationFrame(meterLoop);
  };
  meterLoop();

  src.onended = () => {
    active = false;
    playingSource = null;
    cleanPlayBtn.textContent = 'PLAY';
    cleanDb.textContent = '-∞ dB';
    deloScene?.setAudioEnergy(0);
  };

  src.start(0);
  playingSource = src;
  cleanPlayBtn.textContent = 'STOP';
}

document.getElementById('clean-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  stopPlayback();
  cleanFilename.textContent = file.name;
  cleanStatus.textContent = 'DECODING AUDIO...';
  const ctx = getAudioCtx();
  rawBuffer = await ctx.decodeAudioData(await file.arrayBuffer());
  await rebuildProcessed();
});

document.getElementById('clean-demo-btn')?.addEventListener('click', async () => {
  stopPlayback();
  const ctx = getAudioCtx();
  rawBuffer = createDemoNoisyVoiceBuffer(ctx);
  cleanFilename.textContent = 'demo-noisy-mic-5s.wav';
  await rebuildProcessed();
});

cleanRecordBtn?.addEventListener('click', async () => {
  if (activeRecorder && activeRecorder.state === 'recording') {
    activeRecorder.stop();
    cleanRecordBtn.textContent = 'REKAM MIC';
    cleanRecordBtn.classList.remove('is-active');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      cleanFilename.textContent = 'mic-recording.wav';
      const ctx = getAudioCtx();
      rawBuffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      await rebuildProcessed();
    };
    rec.start();
    activeRecorder = rec;
    cleanRecordBtn.textContent = 'STOP REKAM';
    cleanRecordBtn.classList.add('is-active');
    cleanStatus.textContent = 'RECORDING MIC...';
  } catch {
    cleanStatus.textContent = 'IZIN MIKROFON DITOLAK';
  }
});

['opt-rumble', 'opt-denoise', 'opt-presence', 'opt-loudness'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => rebuildProcessed());
});

cleanPlayBtn?.addEventListener('click', () => {
  if (playingSource) stopPlayback();
  else startPlayback();
});

cleanAbBtn?.addEventListener('click', () => {
  useProcessed = !useProcessed;
  cleanAbBtn.textContent = useProcessed ? 'MODE: DELO STUDIO' : 'MODE: ORIGINAL';
  cleanAbBtn.classList.toggle('is-active', useProcessed);
  currentBuffer = useProcessed ? processedBuffer : rawBuffer;
  drawWaveform(currentBuffer);
  if (playingSource) startPlayback();
});

cleanExportBtn?.addEventListener('click', () => {
  if (!processedBuffer) return;
  const blob = encodeWavPCM16(processedBuffer);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `DeLo-Studio-14LUFS.wav`;
  a.click();
});

drawWaveform(null);

// ============================================================================
// 6. WORKBENCH 02: VOICE 85% SAFE SYNTHESIS
// ============================================================================
let refProfile = { rawHz: 175, safeHz: 175, pitchRatio: 1.0, similarityCap: 85 };
const voiceRefInfo = document.getElementById('voice-ref-info');
const voiceRateInput = document.getElementById('voice-rate');
const voiceRateVal = document.getElementById('voice-rate-val');
const voiceStatus = document.getElementById('voice-status');

voiceRateInput?.addEventListener('input', () => {
  voiceRateVal.textContent = `${Number(voiceRateInput.value).toFixed(2)}x`;
});

document.getElementById('voice-ref-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const ctx = getAudioCtx();
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  refProfile = analyzeReferenceVoice(buf);
  voiceRefInfo.innerHTML = `Referensi: <strong>${file.name}</strong> · Pitch Asal ${refProfile.rawHz} Hz → <strong>85% Safe Blend: ${refProfile.safeHz} Hz</strong> (15% Studio Anchor)`;
});

document.getElementById('voice-speak-btn')?.addEventListener('click', () => {
  const text = document.getElementById('voice-script')?.value?.trim();
  const lang = document.getElementById('voice-lang')?.value || 'id-ID';
  if (!text || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.rate = Number(voiceRateInput?.value || 1.0);
  u.pitch = refProfile.pitchRatio;
  u.onstart = () => {
    voiceStatus.textContent = `SPEAKING (${lang}) · 85% SAFE LOCK`;
    deloScene?.setAudioEnergy(0.55);
  };
  u.onend = () => {
    voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85';
    deloScene?.setAudioEnergy(0);
  };
  window.speechSynthesis.speak(u);
});

document.getElementById('voice-stop-btn')?.addEventListener('click', () => {
  window.speechSynthesis?.cancel();
  voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85';
  deloScene?.setAudioEnergy(0);
});

// ============================================================================
// 7. WORKBENCH 03: AUTO VIDEO CUT (SHORT & LONG-FORM DEAD-AIR REMOVER)
// ============================================================================
let cutAnalysis = null;
let cutStyle = 'documentary';
let smartPlayActive = false;

const videoEl = document.getElementById('autocut-video');
const videoStage = document.getElementById('video-stage');
const tlCanvas = document.getElementById('timeline-canvas');
const tlCtx = tlCanvas?.getContext('2d');
const autoSummary = document.getElementById('autocut-summary');
const autoSaved = document.getElementById('autocut-saved');
const autoPlayBtn = document.getElementById('autocut-play-btn');
const autoExportBtn = document.getElementById('autocut-export-btn');

document.querySelectorAll('.style-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.style-btn').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    cutStyle = btn.dataset.style;
  });
});

function drawCutTimeline(analysis) {
  if (!tlCtx || !tlCanvas) return;
  const w = tlCanvas.width;
  const h = tlCanvas.height;
  tlCtx.clearRect(0, 0, w, h);
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

  tlCtx.fillStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
  tlCtx.fillRect(0, 0, w, h);

  if (!analysis || !analysis.duration) return;
  tlCtx.fillStyle = isDark ? '#c6f432' : '#c82333';
  for (const seg of analysis.segments) {
    const x = (seg.start / analysis.duration) * w;
    const sw = Math.max(2, ((seg.end - seg.start) / analysis.duration) * w);
    tlCtx.fillRect(x, 6, sw, h - 12);
  }
}

document.getElementById('video-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  videoEl.src = url;
  videoStage.classList.add('has-video');
  autoSummary.textContent = `Menganalisis audio ${file.name}...`;

  try {
    const ctx = getAudioCtx();
    const audioBuf = await ctx.decodeAudioData(await file.arrayBuffer());
    cutAnalysis = detectSpeechSegments(audioBuf);
    drawCutTimeline(cutAnalysis);
    const pct = cutAnalysis.duration > 0 ? Math.round((cutAnalysis.savedSec / cutAnalysis.duration) * 100) : 0;
    autoSummary.textContent = `${cutAnalysis.segments.length} segmen bicara · ${cutAnalysis.duration}s → ${cutAnalysis.keptDuration}s (180ms breathing pad)`;
    autoSaved.textContent = `-${pct}% DEAD AIR`;
    autoPlayBtn.disabled = false;
    autoExportBtn.disabled = false;
  } catch {
    autoSummary.textContent = 'Video dimuat (audio codec tidak didukung untuk analisis lokal).';
  }
});

videoEl?.addEventListener('timeupdate', () => {
  if (!smartPlayActive || !cutAnalysis || !cutAnalysis.segments.length) return;
  const t = videoEl.currentTime;
  const inSeg = cutAnalysis.segments.find((s) => t >= s.start - 0.05 && t <= s.end);
  if (!inSeg) {
    const next = cutAnalysis.segments.find((s) => s.start > t);
    if (next) videoEl.currentTime = next.start;
    else {
      videoEl.pause();
      smartPlayActive = false;
      autoPlayBtn.textContent = 'SMART PLAY (AUTO-SKIP DEAD AIR)';
    }
  }
});

autoPlayBtn?.addEventListener('click', () => {
  if (!cutAnalysis) return;
  smartPlayActive = true;
  if (cutAnalysis.segments.length) videoEl.currentTime = cutAnalysis.segments[0].start;
  videoEl.play();
  autoPlayBtn.textContent = 'SMART PLAY AKTIF...';
});

autoExportBtn?.addEventListener('click', () => {
  if (!cutAnalysis) return;
  const payload = {
    studio: 'DeLo Auto-Cut Engine',
    style: cutStyle,
    humanBreathingPadSec: 0.18,
    ...cutAnalysis,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `DeLo-AutoCut-${cutStyle}.json`;
  a.click();
});
