import './styles/main.css';
import { initTheme } from './shared/ui.js';
import {
  AUDIO_PRESETS,
  analyzeReferenceVoice,
  createDemoNoisyVoiceBuffer,
  encodeWavPCM16,
  renderProcessedAudio,
} from './studio/audioEngine.js';
import {
  ANTI_SLOP_THEMES,
  ASPECT_DIMS,
  analyzeVideoAudio,
  fmtTimecode,
  generateCMX3600EDL,
  generateDemoVideo,
  renderCompositedFrame,
} from './studio/videoEditor.js';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ============================================================================
// 0. CURTAIN TRANSITION, THEME & MODE SWITCHER
// ============================================================================
const curtain = document.getElementById('page-curtain');
if (curtain) requestAnimationFrame(() => curtain.classList.add('is-revealed'));

document.querySelectorAll('[data-route]').forEach((link) => {
  link.addEventListener('click', (e) => {
    const href = link.getAttribute('data-route') || link.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    curtain?.classList.remove('is-revealed');
    curtain?.classList.add('is-leaving');
    setTimeout(() => {
      window.location.href = href;
    }, 320);
  });
});

let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

const VALID_TABS = ['clean', 'voice', 'editor'];
const modeButtons = Array.from(document.querySelectorAll('[data-tab]'));
const modePanels = Array.from(document.querySelectorAll('[data-panel]'));

function activateMode(id, updateHash = true) {
  const target = VALID_TABS.includes(id) ? id : 'clean';
  modeButtons.forEach((b) => {
    const act = b.dataset.tab === target;
    b.classList.toggle('is-active', act);
    b.setAttribute('aria-selected', String(act));
  });
  modePanels.forEach((p) => {
    const act = p.dataset.panel === target;
    p.classList.toggle('is-active', act);
    p.hidden = !act;
  });
  if (updateHash && window.location.hash !== `#${target}`) {
    history.replaceState(null, '', `#${target}`);
  }
}

modeButtons.forEach((b) => b.addEventListener('click', () => activateMode(b.dataset.tab)));
window.addEventListener('hashchange', () => {
  const h = window.location.hash.replace('#', '');
  if (VALID_TABS.includes(h)) activateMode(h, false);
});
const initHash = window.location.hash.replace('#', '');
activateMode(VALID_TABS.includes(initHash) ? initHash : 'clean', false);

// ============================================================================
// 1. MODULE 01: VOICE CLEAN (LOCAL ZERO-UPLOAD AUDIO STUDIO)
// ============================================================================
let rawAudio = null;
let procAudio = null;
let useProcessed = true;
let playSrc = null;
let playStartAt = 0;
let playOffset = 0;
let playRaf = 0;
let micRec = null;

const wfCanvas = document.getElementById('waveform-canvas');
const wfCtx = wfCanvas?.getContext('2d');
const cleanStatus = document.getElementById('clean-status');
const cleanFilename = document.getElementById('clean-filename');
const cleanDb = document.getElementById('clean-db');
const cleanMeterFill = document.getElementById('clean-meter-fill');
const cleanPlayBtn = document.getElementById('clean-play-btn');
const cleanAbBtn = document.getElementById('clean-ab-btn');
const cleanExportBtn = document.getElementById('clean-export-btn');
const cleanRecBtn = document.getElementById('clean-record-btn');

const dspInputs = {
  rumble: document.getElementById('opt-rumble'),
  hp: document.getElementById('rng-hp'),
  denoise: document.getElementById('opt-denoise'),
  gate: document.getElementById('rng-gate'),
  presence: document.getElementById('opt-presence'),
  pres: document.getElementById('rng-pres'),
  deEss: document.getElementById('opt-deess'),
  deessRng: document.getElementById('rng-deess'),
  warmth: document.getElementById('rng-warmth'),
  loudness: document.getElementById('opt-loudness'),
};

function syncDspLabels() {
  document.getElementById('val-hp').textContent = `${dspInputs.hp.value} Hz`;
  document.getElementById('val-gate').textContent = `${dspInputs.gate.value} dB`;
  document.getElementById('val-pres').textContent = `+${Number(dspInputs.pres.value).toFixed(1)} dB`;
  document.getElementById('val-deess').textContent = `${Number(dspInputs.deessRng.value).toFixed(1)} dB`;
  document.getElementById('val-warmth').textContent = `+${Number(dspInputs.warmth.value).toFixed(1)} dB`;
}
syncDspLabels();

function getDspConfig() {
  return {
    rumble: dspInputs.rumble.checked,
    highPassHz: Number(dspInputs.hp.value),
    denoise: dspInputs.denoise.checked,
    gateThresholdDb: Number(dspInputs.gate.value),
    presence: dspInputs.presence.checked,
    presenceDb: Number(dspInputs.pres.value),
    deEss: dspInputs.deEss.checked,
    deEssDb: Number(dspInputs.deessRng.value),
    warmthDb: Number(dspInputs.warmth.value),
    loudness: dspInputs.loudness.checked,
  };
}

function drawWaveform(progress = 0) {
  if (!wfCtx || !wfCanvas) return;
  const buf = useProcessed ? procAudio : rawAudio;
  const w = wfCanvas.width;
  const h = wfCanvas.height;
  wfCtx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const mainCol = isDark ? '#c6f432' : '#c82333';
  const origCol = isDark ? 'rgba(237,235,227,0.5)' : 'rgba(13,13,13,0.42)';

  wfCtx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
  wfCtx.beginPath();
  wfCtx.moveTo(0, h / 2);
  wfCtx.lineTo(w, h / 2);
  wfCtx.stroke();

  if (!buf) return;
  const data = buf.getChannelData(0);
  const bars = 140;
  const step = Math.max(1, Math.floor(data.length / bars));
  const bw = w / bars;

  wfCtx.fillStyle = useProcessed ? mainCol : origCol;
  for (let i = 0; i < bars; i++) {
    let max = 0;
    const start = i * step;
    for (let j = 0; j < step; j++) {
      const a = Math.abs(data[start + j] || 0);
      if (a > max) max = a;
    }
    const bh = Math.max(3, max * (h * 0.86));
    wfCtx.fillRect(i * bw + 1, (h - bh) / 2, Math.max(2, bw - 2.5), bh);
  }

  // Seek playhead
  const px = Math.max(0, Math.min(w, progress * w));
  wfCtx.fillStyle = isDark ? '#ffffff' : '#0d0d0d';
  wfCtx.fillRect(px, 0, 2, h);
}

async function rebuildAudioDsp() {
  if (!rawAudio) return;
  cleanStatus.textContent = 'PROCESSING DSP...';
  procAudio = await renderProcessedAudio(rawAudio, getDspConfig());
  drawWaveform(rawAudio.duration ? playOffset / rawAudio.duration : 0);
  cleanStatus.textContent = `READY · ${rawAudio.duration.toFixed(1)}S · -14 LUFS`;
  cleanPlayBtn.disabled = false;
  cleanAbBtn.disabled = false;
  cleanExportBtn.disabled = false;
}

function stopAudioPlayback() {
  cancelAnimationFrame(playRaf);
  if (playSrc) {
    try {
      playSrc.stop();
    } catch {
      /* noop */
    }
    playSrc = null;
  }
  cleanPlayBtn.textContent = 'PLAY';
  if (cleanMeterFill) cleanMeterFill.style.transform = 'scaleX(0)';
}

function startAudioPlayback(offsetSec = playOffset) {
  const buf = useProcessed ? procAudio : rawAudio;
  if (!buf) return;
  stopAudioPlayback();

  const ctx = getAudioCtx();
  const src = ctx.createBufferSource();
  src.buffer = buf;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  src.connect(analyser);
  analyser.connect(ctx.destination);

  const safeOffset = Math.max(0, Math.min(buf.duration - 0.02, offsetSec));
  playOffset = safeOffset;
  playStartAt = ctx.currentTime - safeOffset;

  const bins = new Uint8Array(analyser.frequencyBinCount);
  const loop = () => {
    if (!playSrc) return;
    const elapsed = ctx.currentTime - playStartAt;
    if (elapsed >= buf.duration) {
      playOffset = 0;
      stopAudioPlayback();
      drawWaveform(0);
      return;
    }
    playOffset = elapsed;
    analyser.getByteTimeDomainData(bins);
    let sum = 0;
    for (let i = 0; i < bins.length; i++) {
      const v = (bins[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / bins.length);
    const db = rms > 0.0005 ? (20 * Math.log10(rms)).toFixed(1) : '-∞';
    const lufs = rms > 0.0005 ? (20 * Math.log10(rms) - 0.69).toFixed(1) : '-∞';
    cleanDb.textContent = `${db} dB · ${lufs} LUFS`;
    if (cleanMeterFill) cleanMeterFill.style.transform = `scaleX(${Math.min(1, rms * 2.4)})`;
    drawWaveform(elapsed / buf.duration);
    playRaf = requestAnimationFrame(loop);
  };

  src.onended = () => {
    if (playSrc === src) {
      playOffset = 0;
      stopAudioPlayback();
      drawWaveform(0);
    }
  };

  src.start(0, safeOffset);
  playSrc = src;
  cleanPlayBtn.textContent = 'PAUSE';
  loop();
}

wfCanvas?.addEventListener('click', (e) => {
  if (!rawAudio) return;
  const r = wfCanvas.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  playOffset = ratio * rawAudio.duration;
  drawWaveform(ratio);
  if (playSrc) startAudioPlayback(playOffset);
});

document.getElementById('clean-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  stopAudioPlayback();
  playOffset = 0;
  cleanFilename.textContent = file.name;
  cleanStatus.textContent = 'DECODING...';
  const ctx = getAudioCtx();
  rawAudio = await ctx.decodeAudioData(await file.arrayBuffer());
  await rebuildAudioDsp();
});

document.getElementById('clean-demo-btn')?.addEventListener('click', async () => {
  stopAudioPlayback();
  playOffset = 0;
  const ctx = getAudioCtx();
  rawAudio = createDemoNoisyVoiceBuffer(ctx);
  cleanFilename.textContent = 'demo-noisy-mic-5s.wav';
  await rebuildAudioDsp();
});

cleanRecBtn?.addEventListener('click', async () => {
  if (micRec && micRec.state === 'recording') {
    micRec.stop();
    cleanRecBtn.textContent = 'RECORD MIC';
    cleanRecBtn.classList.remove('is-active');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      cleanFilename.textContent = 'mic-recording.wav';
      playOffset = 0;
      rawAudio = await getAudioCtx().decodeAudioData(await blob.arrayBuffer());
      await rebuildAudioDsp();
    };
    rec.start();
    micRec = rec;
    cleanRecBtn.textContent = 'STOP REC';
    cleanRecBtn.classList.add('is-active');
    cleanStatus.textContent = 'RECORDING MIC...';
  } catch {
    cleanStatus.textContent = 'IZIN MIKROFON DITOLAK';
  }
});

Object.values(dspInputs).forEach((el) => {
  el?.addEventListener('input', () => syncDspLabels());
  el?.addEventListener('change', () => {
    syncDspLabels();
    rebuildAudioDsp();
  });
});

document.querySelectorAll('[data-audio-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const p = AUDIO_PRESETS[btn.dataset.audioPreset];
    if (!p) return;
    document.querySelectorAll('[data-audio-preset]').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    dspInputs.rumble.checked = p.rumble;
    dspInputs.hp.value = p.highPassHz;
    dspInputs.denoise.checked = p.denoise;
    dspInputs.gate.value = p.gateThresholdDb;
    dspInputs.presence.checked = p.presence;
    dspInputs.pres.value = p.presenceDb;
    dspInputs.deEss.checked = p.deEss;
    dspInputs.deessRng.value = p.deEssDb;
    dspInputs.warmth.value = p.warmthDb;
    dspInputs.loudness.checked = p.loudness;
    syncDspLabels();
    rebuildAudioDsp();
  });
});

cleanPlayBtn?.addEventListener('click', () => {
  if (playSrc) stopAudioPlayback();
  else startAudioPlayback(playOffset);
});

cleanAbBtn?.addEventListener('click', () => {
  useProcessed = !useProcessed;
  cleanAbBtn.textContent = useProcessed ? 'MODE: DELO STUDIO' : 'MODE: ORIGINAL';
  cleanAbBtn.classList.toggle('is-active', useProcessed);
  drawWaveform(rawAudio?.duration ? playOffset / rawAudio.duration : 0);
  if (playSrc) startAudioPlayback(playOffset);
});

cleanExportBtn?.addEventListener('click', () => {
  if (!procAudio) return;
  downloadBlob(encodeWavPCM16(procAudio), 'DeLo-VoiceClean-14LUFS.wav');
});

drawWaveform(0);

// ============================================================================
// 2. MODULE 02: VOICE 85% (SAFE VOICE PERSONA STUDIO)
// ============================================================================
let refProfile = { rawHz: 175, safeHz: 175, brightnessPct: 48, pitchRatio: 1.0, source: 'Default Studio Anchor' };
let voiceStyle = 'narrator';
let voiceRec = null;

const voiceRefInfo = document.getElementById('voice-ref-info');
const voiceScript = document.getElementById('voice-script');
const voiceStats = document.getElementById('voice-script-stats');
const voiceRate = document.getElementById('voice-rate');
const voicePitch = document.getElementById('voice-pitch');
const voicePause = document.getElementById('voice-pause');
const voiceStatus = document.getElementById('voice-status');
const voiceRecBtn = document.getElementById('voice-record-btn');

function updateScriptStats() {
  const txt = voiceScript?.value?.trim() || '';
  const words = txt ? txt.split(/\s+/).length : 0;
  const estSec = Math.round((words / 2.4) / Number(voiceRate?.value || 1));
  if (voiceStats) voiceStats.textContent = `${txt.length} chars · ~${estSec}s`;
}
updateScriptStats();
voiceScript?.addEventListener('input', updateScriptStats);

voiceRate?.addEventListener('input', () => {
  document.getElementById('voice-rate-val').textContent = `${Number(voiceRate.value).toFixed(2)}x`;
  updateScriptStats();
});
voicePitch?.addEventListener('input', () => {
  const v = Number(voicePitch.value);
  document.getElementById('voice-pitch-val').textContent = v > 0 ? `+${v}%` : `${v}%`;
});
voicePause?.addEventListener('input', () => {
  document.getElementById('voice-pause-val').textContent = `${voicePause.value}ms`;
});

const VOICE_STYLE_MAP = {
  narrator: { rate: 0.96, pitch: 0 },
  documentary: { rate: 0.92, pitch: -4 },
  conversational: { rate: 1.06, pitch: 4 },
  calm: { rate: 0.86, pitch: -6 },
};

document.querySelectorAll('[data-voice-style]').forEach((btn) => {
  btn.addEventListener('click', () => {
    voiceStyle = btn.dataset.voiceStyle;
    document.querySelectorAll('[data-voice-style]').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    const st = VOICE_STYLE_MAP[voiceStyle];
    if (st) {
      voiceRate.value = st.rate;
      voicePitch.value = st.pitch;
      document.getElementById('voice-rate-val').textContent = `${st.rate.toFixed(2)}x`;
      document.getElementById('voice-pitch-val').textContent = st.pitch > 0 ? `+${st.pitch}%` : `${st.pitch}%`;
      updateScriptStats();
    }
  });
});

async function applyRefBuffer(buf, name) {
  refProfile = { ...analyzeReferenceVoice(buf), source: name };
  voiceRefInfo.innerHTML = `Referensi: <strong>${name}</strong> · Pitch Asal ${refProfile.rawHz} Hz → <strong>85% Safe Blend: ${refProfile.safeHz} Hz</strong> · Brightness: <strong>${refProfile.brightnessPct}%</strong>`;
}

document.getElementById('voice-ref-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const buf = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
  await applyRefBuffer(buf, file.name);
});

voiceRecBtn?.addEventListener('click', async () => {
  if (voiceRec && voiceRec.state === 'recording') {
    voiceRec.stop();
    voiceRecBtn.textContent = 'RECORD REFERENCE (3–15S)';
    voiceRecBtn.classList.remove('is-active');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (ev) => {
      if (ev.data.size) chunks.push(ev.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const buf = await getAudioCtx().decodeAudioData(await blob.arrayBuffer());
      await applyRefBuffer(buf, 'mic-reference.wav');
      voiceStatus.textContent = 'ANALYZED · DELO-SAFE-85';
    };
    rec.start();
    voiceRec = rec;
    voiceRecBtn.textContent = 'STOP REC';
    voiceRecBtn.classList.add('is-active');
    voiceStatus.textContent = 'RECORDING REFERENCE...';
  } catch {
    voiceStatus.textContent = 'IZIN MIKROFON DITOLAK';
  }
});

document.getElementById('voice-speak-btn')?.addEventListener('click', () => {
  const txt = voiceScript?.value?.trim();
  const lang = document.getElementById('voice-lang')?.value || 'id-ID';
  if (!txt || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(txt);
  u.lang = lang;
  u.rate = Number(voiceRate.value || 1.0);
  const fine = Number(voicePitch.value || 0) * 0.008;
  u.pitch = Math.max(0.75, Math.min(1.3, refProfile.pitchRatio + fine));
  u.onstart = () => (voiceStatus.textContent = `SPEAKING (${lang}) · 85% SAFE`);
  u.onend = () => (voiceStatus.textContent = 'READY · DELO-SAFE-85');
  window.speechSynthesis.speak(u);
  voiceStatus.textContent = `PREVIEW (${lang}) · DELO-SAFE-85`;
});

document.getElementById('voice-stop-btn')?.addEventListener('click', () => {
  window.speechSynthesis?.cancel();
  voiceStatus.textContent = 'STOPPED · DELO-SAFE-85';
});

document.getElementById('voice-export-btn')?.addEventListener('click', () => {
  const cfg = {
    studio: 'DeLo Voice 85% Safe Persona',
    watermark: 'DELO-SAFE-85',
    similarityCapPercent: 85,
    reference: refProfile,
    language: document.getElementById('voice-lang')?.value || 'id-ID',
    style: voiceStyle,
    rate: Number(voiceRate.value),
    pitchFineTunePct: Number(voicePitch.value),
    pauseRhythmMs: Number(voicePause.value),
    script: voiceScript.value,
  };
  downloadBlob(new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' }), 'DeLo-Voice85-Persona.json');
  voiceStatus.textContent = 'CONFIG .JSON EXPORTED';
});

// ============================================================================
// 3. MODULE 03: DUAL-MODE AUTO & MANUAL VIDEO EDITOR
// ============================================================================
const edState = {
  duration: 0,
  videoAudioBuffer: null,
  rmsTrack: [],
  winSec: 0.05,
  clips: [],
  overlays: [],
  selectedClipIdx: 0,
  history: [],
  theme: 'vox',
  aspect: '16:9',
  zoomTimeline: 1,
  smartPlay: false,
  exporting: false,
  grade: {
    exposure: 100,
    contrast: 110,
    saturation: 96,
    temperature: 0,
    grain: 10,
    halation: 0,
    vignette: 38,
    zoom: 1.0,
  },
};

const videoEl = document.getElementById('autocut-video');
const compCanvas = document.getElementById('editor-compositor');
const compCtx = compCanvas?.getContext('2d');
const videoStage = document.getElementById('video-stage');
const mtCanvas = document.getElementById('multitrack-canvas');
const mtCtx = mtCanvas?.getContext('2d');
const edStatus = document.getElementById('ed-status');
const edTimecode = document.getElementById('ed-timecode');
const edPlayBtn = document.getElementById('ed-play-btn');
const autoCutBtn = document.getElementById('auto-cut-btn');
const edExportWebm = document.getElementById('ed-export-webm');
const edExportEdl = document.getElementById('ed-export-edl');
const edExportJson = document.getElementById('ed-export-json');
const tlSplitBtn = document.getElementById('tl-split-btn');
const tlTrimInBtn = document.getElementById('tl-trim-in-btn');
const tlTrimOutBtn = document.getElementById('tl-trim-out-btn');
const tlDelBtn = document.getElementById('tl-del-btn');
const tlUndoBtn = document.getElementById('tl-undo-btn');
const tlSpeedSel = document.getElementById('tl-speed-select');
const overlayListEl = document.getElementById('overlay-list');

// Web Audio Video + BGM Mixer Routing
let vidMediaSrc = null;
let vidDryGain = null;
let vidWetGain = null;
let vidMasterGain = null;
let vidExportDest = null;
let bgmBuffer = null;
let bgmSource = null;
let bgmGainNode = null;
let compRaf = 0;

function pushHistory() {
  edState.history.push(JSON.stringify({ clips: edState.clips, overlays: edState.overlays }));
  if (edState.history.length > 30) edState.history.shift();
  tlUndoBtn.disabled = false;
}

function ensureVideoAudioMixer() {
  if (!videoEl || vidMediaSrc) return;
  const ctx = getAudioCtx();
  vidMediaSrc = ctx.createMediaElementSource(videoEl);

  vidDryGain = ctx.createGain();
  vidWetGain = ctx.createGain();
  vidMasterGain = ctx.createGain();
  vidExportDest = ctx.createMediaStreamDestination();

  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 85;
  const eq = ctx.createBiquadFilter();
  eq.type = 'peaking';
  eq.frequency.value = 3200;
  eq.gain.value = 2.8;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 4;

  vidMediaSrc.connect(vidDryGain);
  vidDryGain.connect(vidMasterGain);

  vidMediaSrc.connect(hp);
  hp.connect(eq);
  eq.connect(comp);
  comp.connect(vidWetGain);
  vidWetGain.connect(vidMasterGain);

  vidMasterGain.connect(ctx.destination);
  vidMasterGain.connect(vidExportDest);

  bgmGainNode = ctx.createGain();
  bgmGainNode.connect(ctx.destination);
  bgmGainNode.connect(vidExportDest);

  updateMixerGains();
}

function updateMixerGains() {
  if (!vidDryGain || !vidWetGain || !vidMasterGain) return;
  const polish = document.getElementById('ed-audio-polish')?.checked ?? true;
  const vol = Number(document.getElementById('mix-vid')?.value ?? 100) / 100;
  vidDryGain.gain.value = polish ? 0 : 1;
  vidWetGain.gain.value = polish ? 1.25 : 0;
  vidMasterGain.gain.value = vol;
  if (bgmGainNode) {
    bgmGainNode.gain.value = Number(document.getElementById('mix-bgm')?.value ?? 25) / 100;
  }
}

function startBgmPlayback() {
  stopBgmPlayback();
  if (!bgmBuffer || !bgmGainNode) return;
  const ctx = getAudioCtx();
  const s = ctx.createBufferSource();
  s.buffer = bgmBuffer;
  s.loop = true;
  s.connect(bgmGainNode);
  s.start(0);
  bgmSource = s;
}

function stopBgmPlayback() {
  if (bgmSource) {
    try {
      bgmSource.stop();
    } catch {
      /* noop */
    }
    bgmSource = null;
  }
}

// Build 10 Anti-Slop Theme Buttons
const themeGrid = document.getElementById('theme-grid-10');
if (themeGrid) {
  ANTI_SLOP_THEMES.forEach((th) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `theme-pill ${th.id === edState.theme ? 'is-active' : ''}`;
    btn.dataset.themeId = th.id;
    btn.textContent = th.label;
    btn.addEventListener('click', () => {
      edState.theme = th.id;
      themeGrid.querySelectorAll('.theme-pill').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      // Apply theme grade defaults to sliders
      edState.grade.contrast = th.contrast;
      edState.grade.saturation = th.sat;
      edState.grade.temperature = th.temp;
      edState.grade.grain = th.grain;
      edState.grade.halation = th.halation;
      edState.grade.vignette = th.vignette;
      syncGradeSlidersFromState();
      drawEditorFrame();
    });
    themeGrid.appendChild(btn);
  });
}

// Inspector Tabs
document.querySelectorAll('[data-insp]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.insp;
    document.querySelectorAll('[data-insp]').forEach((b) => b.classList.toggle('is-active', b === btn));
    document.querySelectorAll('[data-insp-pane]').forEach((p) => {
      const act = p.dataset.inspPane === target;
      p.classList.toggle('is-active', act);
      p.hidden = !act;
    });
  });
});

// Grade Sliders
const gradeBind = [
  ['g-exp', 'g-exp-v', 'exposure', (v) => `${v}%`],
  ['g-con', 'g-con-v', 'contrast', (v) => `${v}%`],
  ['g-sat', 'g-sat-v', 'saturation', (v) => `${v}%`],
  ['g-tmp', 'g-tmp-v', 'temperature', (v) => `${v}`],
  ['g-grn', 'g-grn-v', 'grain', (v) => `${v}%`],
  ['g-hal', 'g-hal-v', 'halation', (v) => `${v}%`],
  ['g-vig', 'g-vig-v', 'vignette', (v) => `${v}%`],
  ['g-zom', 'g-zom-v', 'zoom', (v) => `${Number(v).toFixed(2)}x`],
];

function syncGradeSlidersFromState() {
  gradeBind.forEach(([id, vid, key, fmt]) => {
    const el = document.getElementById(id);
    const valEl = document.getElementById(vid);
    if (el) el.value = edState.grade[key];
    if (valEl) valEl.textContent = fmt(edState.grade[key]);
  });
}

gradeBind.forEach(([id, vid, key, fmt]) => {
  document.getElementById(id)?.addEventListener('input', (e) => {
    edState.grade[key] = Number(e.target.value);
    document.getElementById(vid).textContent = fmt(edState.grade[key]);
    drawEditorFrame();
  });
});

// Aspect Ratio Switcher
function syncAspect() {
  const dims = ASPECT_DIMS[edState.aspect] || ASPECT_DIMS['16:9'];
  compCanvas.width = dims.w;
  compCanvas.height = dims.h;
  videoStage.dataset.aspect = edState.aspect;
  drawEditorFrame();
}

document.querySelectorAll('.aspect-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    edState.aspect = btn.dataset.aspect;
    document.querySelectorAll('.aspect-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
    syncAspect();
  });
});

function drawEditorFrame() {
  if (!compCtx || !compCanvas) return;
  renderCompositedFrame({
    ctx: compCtx,
    video: videoEl,
    width: compCanvas.width,
    height: compCanvas.height,
    theme: edState.theme,
    grade: edState.grade,
    overlays: edState.overlays,
    rmsTrack: edState.rmsTrack,
    winSec: edState.winSec,
    currentTime: videoEl?.currentTime || 0,
  });
  if (edTimecode) {
    edTimecode.textContent = `${fmtTimecode(videoEl?.currentTime || 0)} / ${fmtTimecode(edState.duration)}`;
  }
}

// Multi-Track Visual Timeline Renderer (Video Clips + Audio Waveform + Text/Chapter Overlays)
function drawMultiTrackTimeline() {
  if (!mtCtx || !mtCanvas) return;
  const baseW = 1080;
  mtCanvas.width = Math.round(baseW * edState.zoomTimeline);
  const w = mtCanvas.width;
  const h = mtCanvas.height;
  mtCtx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const accent = isDark ? '#c6f432' : '#c82333';
  const ink = isDark ? '#edebe3' : '#0d0d0d';
  const railBg = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';

  // 3 Track Backgrounds
  const tracks = [
    { label: 'V1 CLIPS', y: 18, h: 36 },
    { label: 'A1 AUDIO', y: 60, h: 36 },
    { label: 'T1 TEXT/CH', y: 102, h: 34 },
  ];
  tracks.forEach((tr) => {
    mtCtx.fillStyle = railBg;
    mtCtx.fillRect(0, tr.y, w, tr.h);
    mtCtx.fillStyle = isDark ? 'rgba(237,235,227,0.45)' : 'rgba(13,13,13,0.45)';
    mtCtx.font = '500 10px "DM Mono", monospace';
    mtCtx.fillText(tr.label, 8, tr.y + 13);
  });

  if (!edState.duration) return;
  const toX = (sec) => (sec / edState.duration) * w;

  // Track 1: Video Clips
  edState.clips.forEach((clip, idx) => {
    const x1 = toX(clip.start);
    const cw = Math.max(4, toX(clip.end) - x1);
    mtCtx.fillStyle = clip.active
      ? idx === edState.selectedClipIdx
        ? accent
        : isDark
          ? 'rgba(198,244,50,0.55)'
          : 'rgba(200,35,51,0.65)'
      : 'rgba(128,128,128,0.25)';
    mtCtx.fillRect(x1, 20, cw - 2, 32);
    mtCtx.strokeStyle = idx === edState.selectedClipIdx ? ink : 'transparent';
    mtCtx.lineWidth = 2;
    mtCtx.strokeRect(x1, 20, cw - 2, 32);

    mtCtx.fillStyle = clip.active ? (isDark ? '#0b0f0c' : '#fdf5ee') : ink;
    mtCtx.font = '600 10px "DM Mono", monospace';
    mtCtx.fillText(clip.active ? `${clip.label} (${clip.speed}x)` : 'CUT', x1 + 6, 40);
  });

  // Track 2: Audio Waveform
  if (edState.rmsTrack.length) {
    mtCtx.fillStyle = isDark ? 'rgba(237,235,227,0.72)' : 'rgba(13,13,13,0.62)';
    const step = w / edState.rmsTrack.length;
    edState.rmsTrack.forEach((rms, i) => {
      const bh = Math.max(2, Math.min(30, rms * 105));
      mtCtx.fillRect(i * step, 78 - bh / 2, Math.max(1.5, step - 1), bh);
    });
  }

  // Track 3: Text/Chapter Overlays
  edState.overlays.forEach((ov) => {
    const x1 = toX(ov.start);
    const ow = Math.max(24, toX(ov.end) - x1);
    mtCtx.fillStyle = isDark ? 'rgba(237,235,227,0.22)' : 'rgba(13,13,13,0.16)';
    mtCtx.fillRect(x1, 105, ow, 28);
    mtCtx.fillStyle = ink;
    mtCtx.font = '500 10px "DM Mono", monospace';
    mtCtx.fillText(ov.text.slice(0, 18), x1 + 6, 123);
  });

  // Playhead Scrubber
  const px = toX(videoEl?.currentTime || 0);
  mtCtx.fillStyle = accent;
  mtCtx.fillRect(px - 1, 0, 2, h);
  mtCtx.beginPath();
  mtCtx.moveTo(px - 6, 0);
  mtCtx.lineTo(px + 6, 0);
  mtCtx.lineTo(px, 10);
  mtCtx.closePath();
  mtCtx.fill();
}

// Draggable Playhead Scrubbing + Click Clip Selection
let isScrubbing = false;
function scrubTimelineFromEvent(e, selectClip = false) {
  if (!edState.duration || !mtCanvas) return;
  const rect = mtCanvas.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const t = ratio * edState.duration;
  videoEl.currentTime = t;

  if (selectClip) {
    const idx = edState.clips.findIndex((c) => t >= c.start && t <= c.end);
    if (idx !== -1) {
      edState.selectedClipIdx = idx;
      tlSpeedSel.value = String(edState.clips[idx].speed || 1);
    }
  }
  drawEditorFrame();
  drawMultiTrackTimeline();
}

mtCanvas?.addEventListener('pointerdown', (e) => {
  isScrubbing = true;
  mtCanvas.setPointerCapture(e.pointerId);
  scrubTimelineFromEvent(e, true);
});
mtCanvas?.addEventListener('pointermove', (e) => {
  if (isScrubbing) scrubTimelineFromEvent(e, false);
});
mtCanvas?.addEventListener('pointerup', () => (isScrubbing = false));

document.getElementById('tl-zoom')?.addEventListener('input', (e) => {
  edState.zoomTimeline = Number(e.target.value);
  drawMultiTrackTimeline();
});

// Direct Manual Clip Editing Tools: Split, Trim In/Out, Delete/Restore, Undo, Speed
function splitClipAtPlayhead() {
  if (!edState.clips.length) return;
  const t = Number((videoEl?.currentTime || 0).toFixed(2));
  let idx = edState.clips.findIndex((c) => t > c.start + 0.08 && t < c.end - 0.08);
  if (idx === -1) {
    // Fallback: split selected clip cleanly in half
    idx = Math.min(edState.selectedClipIdx, edState.clips.length - 1);
    const c = edState.clips[idx];
    if (!c || c.end - c.start < 0.2) return;
    const mid = Number(((c.start + c.end) / 2).toFixed(2));
    pushHistory();
    const right = { ...c, id: `clip-${Date.now()}`, label: `${c.label}B`, start: mid };
    c.end = mid;
    edState.clips.splice(idx + 1, 0, right);
  } else {
    const c = edState.clips[idx];
    pushHistory();
    const right = { ...c, id: `clip-${Date.now()}`, label: `${c.label}B`, start: t };
    c.end = t;
    edState.clips.splice(idx + 1, 0, right);
  }
  edStatus.textContent = `Clip di-split! Total ${edState.clips.length} klip di timeline.`;
  drawMultiTrackTimeline();
}

function toggleDeleteSelectedClip() {
  const c = edState.clips[edState.selectedClipIdx];
  if (!c) return;
  pushHistory();
  c.active = !c.active;
  edStatus.textContent = c.active ? `${c.label} dipulihkan.` : `${c.label} ditandai CUT (dilewati saat play/export).`;
  drawMultiTrackTimeline();
}

function undoTimeline() {
  if (!edState.history.length) return;
  const prev = JSON.parse(edState.history.pop());
  edState.clips = prev.clips;
  edState.overlays = prev.overlays;
  tlUndoBtn.disabled = edState.history.length === 0;
  renderOverlayEditors();
  drawMultiTrackTimeline();
  drawEditorFrame();
  edStatus.textContent = 'Undo berhasil diterapkan.';
}

tlSplitBtn?.addEventListener('click', splitClipAtPlayhead);
tlDelBtn?.addEventListener('click', toggleDeleteSelectedClip);
tlUndoBtn?.addEventListener('click', undoTimeline);

tlTrimInBtn?.addEventListener('click', () => {
  const c = edState.clips[edState.selectedClipIdx];
  if (!c || c.end - c.start <= 0.25) return;
  pushHistory();
  c.start = Number((c.start + 0.1).toFixed(2));
  drawMultiTrackTimeline();
});

tlTrimOutBtn?.addEventListener('click', () => {
  const c = edState.clips[edState.selectedClipIdx];
  if (!c || c.end - c.start <= 0.25) return;
  pushHistory();
  c.end = Number((c.end - 0.1).toFixed(2));
  drawMultiTrackTimeline();
});

tlSpeedSel?.addEventListener('change', (e) => {
  const c = edState.clips[edState.selectedClipIdx];
  if (!c) return;
  pushHistory();
  c.speed = Number(e.target.value);
  videoEl.playbackRate = c.speed;
  drawMultiTrackTimeline();
});

// Keyboard Shortcuts in Video Editor (S = Split, Del = Cut/Restore, Ctrl+Z = Undo)
window.addEventListener('keydown', (e) => {
  if (document.getElementById('panel-editor')?.hidden) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.key.toLowerCase() === 's') {
    e.preventDefault();
    splitClipAtPlayhead();
  } else if (e.key === 'Delete') {
    e.preventDefault();
    toggleDeleteSelectedClip();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undoTimeline();
  }
});

// Manual Text / Chapter Overlay Editor
function renderOverlayEditors() {
  if (!overlayListEl) return;
  overlayListEl.innerHTML = '';
  if (!edState.overlays.length) {
    overlayListEl.innerHTML = '<span class="chapter-empty">Belum ada overlay teks. Klik "+ ADD TEXT OVERLAY".</span>';
    return;
  }

  edState.overlays.forEach((ov, idx) => {
    const card = document.createElement('div');
    card.className = 'ov-card';

    const txtInput = document.createElement('input');
    txtInput.type = 'text';
    txtInput.className = 'chapter-input';
    txtInput.value = ov.text;
    txtInput.placeholder = 'Teks overlay...';
    txtInput.addEventListener('input', (e) => {
      ov.text = e.target.value;
      drawEditorFrame();
      drawMultiTrackTimeline();
    });

    const row = document.createElement('div');
    row.className = 'ov-meta-row';

    const posSel = document.createElement('select');
    ['top', 'center', 'bottom'].forEach((p) => {
      const o = document.createElement('option');
      o.value = p;
      o.textContent = p.toUpperCase();
      if (ov.position === p) o.selected = true;
      posSel.appendChild(o);
    });
    posSel.addEventListener('change', () => {
      ov.position = posSel.value;
      drawEditorFrame();
    });

    const styleSel = document.createElement('select');
    ['lower-third', 'title', 'callout'].forEach((st) => {
      const o = document.createElement('option');
      o.value = st;
      o.textContent = st.toUpperCase();
      if (ov.style === st) o.selected = true;
      styleSel.appendChild(o);
    });
    styleSel.addEventListener('change', () => {
      ov.style = styleSel.value;
      drawEditorFrame();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-ghost';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', () => {
      pushHistory();
      edState.overlays.splice(idx, 1);
      renderOverlayEditors();
      drawMultiTrackTimeline();
      drawEditorFrame();
    });

    row.append(posSel, styleSel, delBtn);
    card.append(txtInput, row);
    overlayListEl.appendChild(card);
  });
}

document.getElementById('add-overlay-btn')?.addEventListener('click', () => {
  pushHistory();
  const t = Number((videoEl?.currentTime || 0).toFixed(2));
  const end = Number(Math.min(edState.duration || t + 2, t + 2.0).toFixed(2));
  edState.overlays.push({
    id: `ov-${Date.now()}`,
    text: 'New Studio Callout',
    subtext: 'DELO EDITORIAL',
    start: t,
    end: Math.max(t + 0.5, end),
    position: 'bottom',
    style: 'lower-third',
  });
  renderOverlayEditors();
  drawMultiTrackTimeline();
  drawEditorFrame();
  edStatus.textContent = `Text overlay ditambahkan (${t}s – ${end}s).`;
});

// Audio Mixer & Auto-Edit Settings Listeners
['ed-audio-polish', 'mix-vid', 'mix-bgm'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', () => {
    document.getElementById('mix-vid-v').textContent = `${document.getElementById('mix-vid').value}%`;
    document.getElementById('mix-bgm-v').textContent = `${document.getElementById('mix-bgm').value}%`;
    updateMixerGains();
  });
});

['ed-thresh', 'ed-pad', 'ed-jl'].forEach((id) => {
  document.getElementById(id)?.addEventListener('input', () => {
    document.getElementById('ed-thresh-v').textContent = `${document.getElementById('ed-thresh').value} dB`;
    document.getElementById('ed-pad-v').textContent = `${document.getElementById('ed-pad').value}ms`;
    document.getElementById('ed-jl-v').textContent = `${document.getElementById('ed-jl').value}ms`;
  });
});

document.getElementById('bgm-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  document.getElementById('bgm-filename').textContent = file.name;
  bgmBuffer = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
});

function enableEditorTools() {
  edPlayBtn.disabled = false;
  autoCutBtn.disabled = false;
  edExportWebm.disabled = false;
  edExportEdl.disabled = false;
  edExportJson.disabled = false;
  tlSplitBtn.disabled = false;
  tlTrimInBtn.disabled = false;
  tlTrimOutBtn.disabled = false;
  tlDelBtn.disabled = false;
  tlSpeedSel.disabled = false;
}

function runAutoCutAnalysis() {
  if (!edState.videoAudioBuffer) return;
  const thresholdDb = Number(document.getElementById('ed-thresh')?.value ?? -33);
  const breathPadMs = Number(document.getElementById('ed-pad')?.value ?? 180);
  const jlCutMs = Number(document.getElementById('ed-jl')?.value ?? 120);

  const res = analyzeVideoAudio(edState.videoAudioBuffer, { thresholdDb, breathPadMs, jlCutMs });
  edState.duration = res.duration;
  edState.rmsTrack = res.rmsTrack;
  edState.winSec = res.winSec;
  edState.clips = res.clips;
  edState.overlays = res.overlays;
  edState.selectedClipIdx = 0;

  enableEditorTools();
  renderOverlayEditors();
  drawMultiTrackTimeline();
  drawEditorFrame();

  const kept = res.clips.reduce((acc, c) => acc + (c.end - c.start), 0);
  const pct = res.duration > 0 ? Math.round(((res.duration - kept) / res.duration) * 100) : 0;
  edStatus.textContent = `AUTO-EDIT SIAP · ${res.clips.length} klip aktif · -${pct}% dead air (${breathPadMs}ms pad · ${jlCutMs}ms J/L)`;
}

autoCutBtn?.addEventListener('click', () => {
  pushHistory();
  runAutoCutAnalysis();
});

// Load User Video
document.getElementById('video-file-input')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  videoEl.pause();
  videoEl.src = URL.createObjectURL(file);
  videoStage.classList.add('has-video');
  edStatus.textContent = `Menganalisis ${file.name}...`;
  try {
    edState.videoAudioBuffer = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
    runAutoCutAnalysis();
  } catch {
    edStatus.textContent = 'Video dimuat (audio codec tidak didukung untuk auto-cut lokal).';
  }
});

// 1-Click Load Synthetic Demo Video
const demoBtn = document.getElementById('video-demo-btn');
demoBtn?.addEventListener('click', async () => {
  demoBtn.disabled = true;
  demoBtn.textContent = 'GENERATING DEMO...';
  edStatus.textContent = 'Membuat demo video lokal (2.8s + speech & dead-air)...';
  try {
    const { blob, audioBuffer } = await generateDemoVideo(getAudioCtx());
    edState.videoAudioBuffer = audioBuffer;
    if (blob && blob.size > 0) {
      videoEl.src = URL.createObjectURL(blob);
      videoStage.classList.add('has-video');
      await new Promise((res) => {
        if (videoEl.readyState >= 2) return res();
        const timer = setTimeout(res, 1200);
        videoEl.addEventListener(
          'loadeddata',
          () => {
            clearTimeout(timer);
            res();
          },
          { once: true }
        );
      });
    } else {
      videoStage.classList.add('has-video');
    }
    runAutoCutAnalysis();
  } catch (err) {
    console.error(err);
    edStatus.textContent = 'Gagal membuat demo video.';
  } finally {
    demoBtn.textContent = 'LOAD DEMO VIDEO';
    demoBtn.disabled = false;
  }
});

// Smart Play + Auto-Ducking Loop
function editorLoop() {
  if (!videoEl || videoEl.paused || videoEl.ended) {
    cancelAnimationFrame(compRaf);
    stopBgmPlayback();
    return;
  }

  const activeClips = edState.clips.filter((c) => c.active);
  if (edState.smartPlay && activeClips.length) {
    const t = videoEl.currentTime;
    const cur = activeClips.find((c) => t >= c.start - 0.06 && t <= c.end);
    if (!cur) {
      const next = activeClips.find((c) => c.start > t);
      if (next) {
        videoEl.currentTime = next.start;
        videoEl.playbackRate = next.speed || 1;
      } else {
        videoEl.pause();
        edState.smartPlay = false;
        if (!edState.exporting) edPlayBtn.textContent = 'SMART PLAY';
        return;
      }
    } else {
      if (videoEl.playbackRate !== (cur.speed || 1)) videoEl.playbackRate = cur.speed || 1;
    }
  }

  // BGM Auto-Ducking based on vocal RMS
  if (bgmGainNode && document.getElementById('mix-duck')?.checked && edState.rmsTrack.length) {
    const baseBgm = Number(document.getElementById('mix-bgm')?.value ?? 25) / 100;
    const idx = Math.min(edState.rmsTrack.length - 1, Math.floor((videoEl.currentTime || 0) / edState.winSec));
    const talking = (edState.rmsTrack[idx] || 0) > 0.03;
    bgmGainNode.gain.setTargetAtTime(talking ? baseBgm * 0.28 : baseBgm, getAudioCtx().currentTime, 0.08);
  }

  drawEditorFrame();
  drawMultiTrackTimeline();
  compRaf = requestAnimationFrame(editorLoop);
}

videoEl?.addEventListener('play', () => {
  ensureVideoAudioMixer();
  startBgmPlayback();
  editorLoop();
});
videoEl?.addEventListener('pause', () => {
  cancelAnimationFrame(compRaf);
  stopBgmPlayback();
  if (!edState.exporting) {
    edState.smartPlay = false;
    edPlayBtn.textContent = 'SMART PLAY';
  }
});

edPlayBtn?.addEventListener('click', async () => {
  if (!edState.clips.length) return;
  if (!videoEl.paused && edState.smartPlay) {
    videoEl.pause();
    return;
  }
  ensureVideoAudioMixer();
  updateMixerGains();
  edState.smartPlay = true;
  const first = edState.clips.find((c) => c.active);
  if (first) {
    videoEl.currentTime = first.start;
    videoEl.playbackRate = first.speed || 1;
  }
  await videoEl.play();
  edPlayBtn.textContent = 'STOP';
});

// Export Real Edited Video (.WEBM)
edExportWebm?.addEventListener('click', async () => {
  if (!edState.clips.length || edState.exporting) return;
  edState.exporting = true;
  edExportWebm.disabled = true;
  edExportWebm.textContent = 'RENDERING...';

  try {
    ensureVideoAudioMixer();
    updateMixerGains();
    const cStream = compCanvas.captureStream(30);
    const outStream = new MediaStream(cStream.getVideoTracks());
    if (vidExportDest?.stream) {
      vidExportDest.stream.getAudioTracks().forEach((tr) => outStream.addTrack(tr));
    }

    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
      ? 'video/webm;codecs=vp8,opus'
      : 'video/webm';
    const rec = new MediaRecorder(outStream, { mimeType: mime });
    const chunks = [];
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    const done = new Promise((res) => {
      rec.onstop = () => {
        downloadBlob(new Blob(chunks, { type: mime }), `DeLo-Edit-${edState.theme}-${edState.aspect.replace(':', 'x')}.webm`);
        res();
      };
    });

    edState.smartPlay = true;
    const first = edState.clips.find((c) => c.active);
    if (first) videoEl.currentTime = first.start;
    rec.start(150);
    await videoEl.play();

    await new Promise((res) => {
      const poll = () => {
        if (!edState.smartPlay || videoEl.paused || videoEl.ended) res();
        else setTimeout(poll, 120);
      };
      setTimeout(poll, 200);
      setTimeout(res, 45000);
    });

    videoEl.pause();
    if (rec.state !== 'inactive') rec.stop();
    await done;
    edStatus.textContent = 'EXPORT .WEBM SELESAI!';
  } catch (err) {
    console.error(err);
    edStatus.textContent = 'Gagal export .WEBM.';
  } finally {
    edState.exporting = false;
    edState.smartPlay = false;
    edExportWebm.disabled = false;
    edExportWebm.textContent = 'EXPORT .WEBM ↓';
    edPlayBtn.textContent = 'SMART PLAY';
  }
});

// Export CMX 3600 .EDL
edExportEdl?.addEventListener('click', () => {
  if (!edState.clips.length) return;
  const edl = generateCMX3600EDL(
    {
      clips: edState.clips,
      overlays: edState.overlays,
      jlCutMs: Number(document.getElementById('ed-jl')?.value ?? 120),
    },
    `DELO_${edState.theme.toUpperCase()}`
  );
  downloadBlob(new Blob([edl], { type: 'text/plain' }), `DeLo-Timeline-${edState.theme}.edl`);
  edStatus.textContent = 'CMX 3600 .EDL DIEKSPOR!';
});

// Export Project .JSON
edExportJson?.addEventListener('click', () => {
  if (!edState.clips.length) return;
  const project = {
    studio: 'DeLo Pro Video Editor',
    theme: edState.theme,
    aspectRatio: edState.aspect,
    grade: edState.grade,
    clips: edState.clips,
    overlays: edState.overlays,
  };
  downloadBlob(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }), `DeLo-Project-${edState.theme}.json`);
  edStatus.textContent = 'PROJECT .JSON DIEKSPOR!';
});

// Theme Sync
initTheme(() => {
  drawWaveform(rawAudio?.duration ? playOffset / rawAudio.duration : 0);
  drawMultiTrackTimeline();
  drawEditorFrame();
});
