import './styles/main.css';
import { initTheme } from './shared/ui.js';
import {
  createMicRecorder,
  downloadBlob,
  drawWaveformCanvas,
  getAudioCtx,
  initTabSwitcher,
} from './studio/studioShared.js';
import {
  AUDIO_PRESETS,
  createDemoNoisyVoiceBuffer,
  encodeWavPCM16,
  renderProcessedAudio,
} from './studio/audioEngine.js';
import { initPersonaModule } from './studio/personaController.js';
import { initVideoEditorModule } from './studio/editorController.js';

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

const studioTabs = initTabSwitcher({ validTabs: ['clean', 'voice', 'editor'], defaultTab: 'clean', syncHash: true });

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

const wfCanvas = document.getElementById('waveform-canvas');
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
  const buf = useProcessed ? procAudio : rawAudio;
  drawWaveformCanvas(wfCanvas, buf, { useProcessed, progress, bars: 140 });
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
  cleanFilename.textContent = 'demo-noisy-mic-6.5s.wav';
  await rebuildAudioDsp();
});

const cleanMicController = createMicRecorder({
  onStart: () => {
    cleanRecBtn.textContent = 'STOP REC';
    cleanRecBtn.classList.add('is-active');
    cleanStatus.textContent = 'RECORDING MIC...';
  },
  onStop: async (blob) => {
    cleanRecBtn.textContent = 'RECORD MIC';
    cleanRecBtn.classList.remove('is-active');
    cleanFilename.textContent = 'mic-recording.wav';
    playOffset = 0;
    rawAudio = await getAudioCtx().decodeAudioData(await blob.arrayBuffer());
    await rebuildAudioDsp();
  },
  onError: () => {
    cleanStatus.textContent = 'IZIN MIKROFON DITOLAK';
  },
});
cleanRecBtn?.addEventListener('click', () => cleanMicController.toggle());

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
// 2 & 3. MODULE 02 (AUDIO PERSONA) + MODULE 03 (AUTO VIDEO EDITOR)
// ============================================================================
const videoEditor = initVideoEditorModule();

initPersonaModule({
  onSendToVideoEditor: (payload) => {
    studioTabs.activate('editor');
    videoEditor.receivePersonaTranscript(payload);
    const st = document.getElementById('ed-status');
    if (st) {
      st.textContent = `Transkrip Audio Persona diterima (${payload.words.length} kata berwaktu). Siap Auto Edit.`;
    }
  },
});

initTheme(() => {
  drawWaveform(rawAudio?.duration ? playOffset / rawAudio.duration : 0);
  videoEditor.onThemeChange();
});
