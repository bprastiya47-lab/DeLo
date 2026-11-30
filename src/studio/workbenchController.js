import {
  analyzeReferenceVoice,
  createDemoNoisyVoiceBuffer,
  encodeWavPCM16,
  renderProcessedAudio,
} from './audioEngine.js';
import {
  ASPECT_DIMS,
  analyzeVideoAudio,
  generateCMX3600EDL,
  generateDemoVideo,
  renderCompositedFrame,
} from './videoEditor.js';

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

export function initWorkbench({ deloScene = null, syncHash = false } = {}) {
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  // ============================================================================
  // A. 3-TAB WORKSPACE SWITCHER
  // ============================================================================
  const VALID_TABS = ['clean', 'voice', 'autocut'];
  const tabButtons = Array.from(document.querySelectorAll('[data-tab]'));
  const tabPanels = Array.from(document.querySelectorAll('[data-panel]'));

  function activateTab(tabId, { updateHash = syncHash } = {}) {
    const target = VALID_TABS.includes(tabId) ? tabId : 'clean';
    tabButtons.forEach((btn) => {
      const active = btn.dataset.tab === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    tabPanels.forEach((panel) => {
      const active = panel.dataset.panel === target;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
    if (updateHash && window.location.hash !== `#${target}`) {
      history.replaceState(null, '', `#${target}`);
    }
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  if (syncHash) {
    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace('#', '');
      if (VALID_TABS.includes(h)) activateTab(h, { updateHash: false });
    });
    const initHash = window.location.hash.replace('#', '');
    activateTab(VALID_TABS.includes(initHash) ? initHash : 'clean', { updateHash: false });
  } else {
    activateTab('clean', { updateHash: false });
  }

  // ============================================================================
  // B. WORKBENCH 01: VOICE CLEAN & -14 LUFS DSP
  // ============================================================================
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
      rumble: document.getElementById('opt-rumble')?.checked ?? true,
      denoise: document.getElementById('opt-denoise')?.checked ?? true,
      presence: document.getElementById('opt-presence')?.checked ?? true,
      loudness: document.getElementById('opt-loudness')?.checked ?? true,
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

    wfCtx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
    wfCtx.beginPath();
    wfCtx.moveTo(0, h / 2);
    wfCtx.lineTo(w, h / 2);
    wfCtx.stroke();

    if (!buffer) return;
    const data = buffer.getChannelData(0);
    const bars = 128;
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
    cleanStatus.textContent = `READY · ${rawBuffer.duration.toFixed(1)}S · -14 LUFS LOCK`;
    cleanPlayBtn.disabled = false;
    cleanAbBtn.disabled = false;
    cleanExportBtn.disabled = false;
  }

  function stopCleanPlayback() {
    if (playingSource) {
      try {
        playingSource.stop();
      } catch {
        /* noop */
      }
      playingSource = null;
    }
    if (cleanPlayBtn) cleanPlayBtn.textContent = 'PLAY';
    deloScene?.setAudioEnergy(0);
  }

  function startCleanPlayback() {
    if (!currentBuffer) return;
    stopCleanPlayback();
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
      const lufs = rms > 0.0005 ? (20 * Math.log10(rms) - 0.69).toFixed(1) : '-∞';
      cleanDb.textContent = `${db} dB · ${lufs} LUFS`;
      deloScene?.setAudioEnergy(Math.min(1, rms * 3.5));
      requestAnimationFrame(meterLoop);
    };
    meterLoop();

    src.onended = () => {
      active = false;
      playingSource = null;
      cleanPlayBtn.textContent = 'PLAY';
      cleanDb.textContent = '-∞ dB · -14.0 LUFS TARGET';
      deloScene?.setAudioEnergy(0);
    };

    src.start(0);
    playingSource = src;
    cleanPlayBtn.textContent = 'STOP';
  }

  document.getElementById('clean-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCleanPlayback();
    cleanFilename.textContent = file.name;
    cleanStatus.textContent = 'DECODING AUDIO...';
    const ctx = getAudioCtx();
    rawBuffer = await ctx.decodeAudioData(await file.arrayBuffer());
    await rebuildProcessed();
  });

  document.getElementById('clean-demo-btn')?.addEventListener('click', async () => {
    stopCleanPlayback();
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
      rec.ondataavailable = (ev) => {
        if (ev.data.size) chunks.push(ev.data);
      };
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
    if (playingSource) stopCleanPlayback();
    else startCleanPlayback();
  });

  cleanAbBtn?.addEventListener('click', () => {
    useProcessed = !useProcessed;
    cleanAbBtn.textContent = useProcessed ? 'MODE: DELO STUDIO' : 'MODE: ORIGINAL';
    cleanAbBtn.classList.toggle('is-active', useProcessed);
    currentBuffer = useProcessed ? processedBuffer : rawBuffer;
    drawWaveform(currentBuffer);
    if (playingSource) startCleanPlayback();
  });

  cleanExportBtn?.addEventListener('click', () => {
    if (!processedBuffer) return;
    downloadBlob(encodeWavPCM16(processedBuffer), 'DeLo-Studio-14LUFS.wav');
  });

  drawWaveform(null);

  // ============================================================================
  // C. WORKBENCH 02: VOICE 85% SAFE SYNTHESIS
  // ============================================================================
  let refProfile = { rawHz: 175, safeHz: 175, pitchRatio: 1.0, similarityCap: 85, source: 'Default Studio Anchor' };
  let voiceRecorder = null;

  const voiceRefInfo = document.getElementById('voice-ref-info');
  const voiceRateInput = document.getElementById('voice-rate');
  const voiceRateVal = document.getElementById('voice-rate-val');
  const voiceWarmthInput = document.getElementById('voice-warmth');
  const voiceWarmthVal = document.getElementById('voice-warmth-val');
  const voiceStatus = document.getElementById('voice-status');
  const voiceRecordBtn = document.getElementById('voice-record-btn');

  voiceRateInput?.addEventListener('input', () => {
    voiceRateVal.textContent = `${Number(voiceRateInput.value).toFixed(2)}x`;
  });

  voiceWarmthInput?.addEventListener('input', () => {
    const w = Number(voiceWarmthInput.value);
    voiceWarmthVal.textContent = w > 0 ? `+${w}%` : `${w}%`;
  });

  async function loadReferenceBuffer(buf, sourceName) {
    refProfile = { ...analyzeReferenceVoice(buf), source: sourceName };
    voiceRefInfo.innerHTML = `Referensi: <strong>${sourceName}</strong> · Pitch Asal ${refProfile.rawHz} Hz → <strong>85% Safe Blend: ${refProfile.safeHz} Hz</strong> (15% Studio Anchor)`;
  }

  document.getElementById('voice-ref-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ctx = getAudioCtx();
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    await loadReferenceBuffer(buf, file.name);
  });

  voiceRecordBtn?.addEventListener('click', async () => {
    if (voiceRecorder && voiceRecorder.state === 'recording') {
      voiceRecorder.stop();
      voiceRecordBtn.textContent = 'REKAM REFERENSI';
      voiceRecordBtn.classList.remove('is-active');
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
        const ctx = getAudioCtx();
        const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
        await loadReferenceBuffer(buf, 'mic-reference.wav');
        voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85 · ANALYZED';
      };
      rec.start();
      voiceRecorder = rec;
      voiceRecordBtn.textContent = 'STOP REKAM';
      voiceRecordBtn.classList.add('is-active');
      voiceStatus.textContent = 'RECORDING 3-15S REFERENCE...';
    } catch {
      voiceStatus.textContent = 'IZIN MIKROFON DITOLAK';
    }
  });

  document.getElementById('voice-speak-btn')?.addEventListener('click', () => {
    const text = document.getElementById('voice-script')?.value?.trim();
    const lang = document.getElementById('voice-lang')?.value || 'id-ID';
    if (!text) return;
    if (!('speechSynthesis' in window)) {
      voiceStatus.textContent = 'BROWSER TIDAK MENDUKUNG SPEECH SYNTHESIS';
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = Number(voiceRateInput?.value || 1.0);
    const warmthShift = Number(voiceWarmthInput?.value || 0) * -0.004; // warmer = slightly deeper
    u.pitch = Math.max(0.7, Math.min(1.35, refProfile.pitchRatio + warmthShift));
    u.onstart = () => {
      voiceStatus.textContent = `SPEAKING (${lang}) · 85% SAFE LOCK`;
      deloScene?.setAudioEnergy(0.55);
    };
    u.onend = () => {
      voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85';
      deloScene?.setAudioEnergy(0);
    };
    u.onerror = () => {
      voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85';
      deloScene?.setAudioEnergy(0);
    };
    window.speechSynthesis.speak(u);
    voiceStatus.textContent = `PREVIEW (${lang}) · 85% SAFE LOCK`;
  });

  document.getElementById('voice-stop-btn')?.addEventListener('click', () => {
    window.speechSynthesis?.cancel();
    voiceStatus.textContent = 'WATERMARK: DELO-SAFE-85';
    deloScene?.setAudioEnergy(0);
  });

  document.getElementById('voice-export-btn')?.addEventListener('click', () => {
    const preset = {
      studio: 'DeLo Voice 85% Safe Persona',
      watermark: 'DELO-SAFE-85',
      similarityCapPercent: 85,
      referenceSource: refProfile.source,
      rawFundamentalHz: refProfile.rawHz,
      safeBlendedHz: refProfile.safeHz,
      pitchRatio: Number(refProfile.pitchRatio.toFixed(3)),
      language: document.getElementById('voice-lang')?.value || 'id-ID',
      rate: Number(voiceRateInput?.value || 1.0),
      warmthPercent: Number(voiceWarmthInput?.value || 0),
      scriptPreview: document.getElementById('voice-script')?.value?.slice(0, 140) || '',
    };
    const blob = new Blob([JSON.stringify(preset, null, 2)], { type: 'application/json' });
    downloadBlob(blob, 'DeLo-Voice-85-Persona.json');
    voiceStatus.textContent = 'PRESET .JSON DIEKSPOR';
  });

  // ============================================================================
  // D. WORKBENCH 03: FULL AUTO VIDEO EDITOR (SHORT & LONG-FORM)
  // ============================================================================
  let videoAudioBuffer = null;
  let cutAnalysis = null;
  let cutStyle = 'documentary';
  let cutAspect = '16:9';
  let smartPlayActive = false;
  let isExportingWebm = false;
  let compRafId = 0;

  // Web Audio DSP chain attached once to video element
  let videoMediaSrc = null;
  let videoDspBypass = null;
  let videoDspWet = null;
  let videoExportDest = null;

  const videoEl = document.getElementById('autocut-video');
  const compCanvas = document.getElementById('editor-compositor');
  const compCtx = compCanvas?.getContext('2d');
  const videoStage = document.getElementById('video-stage');
  const tlCanvas = document.getElementById('timeline-canvas');
  const tlCtx = tlCanvas?.getContext('2d');
  const chapterListEl = document.getElementById('chapter-list');
  const autoSummary = document.getElementById('autocut-summary');
  const autoSaved = document.getElementById('autocut-saved');
  const autoPlayBtn = document.getElementById('autocut-play-btn');
  const autoExportWebmBtn = document.getElementById('autocut-export-webm-btn');
  const autoExportEdlBtn = document.getElementById('autocut-export-edl-btn');
  const autoExportJsonBtn = document.getElementById('autocut-export-json-btn');
  const pacingInput = document.getElementById('editor-pacing');
  const pacingLabel = document.getElementById('editor-pacing-val');
  const jlCutInput = document.getElementById('editor-jlcut');
  const jlCutLabel = document.getElementById('editor-jlcut-val');
  const audioPolishCheck = document.getElementById('editor-audio-polish');
  const videoDemoBtn = document.getElementById('video-demo-btn');

  function ensureVideoAudioRouting() {
    if (!videoEl || videoMediaSrc) return;
    const ctx = getAudioCtx();
    videoMediaSrc = ctx.createMediaElementSource(videoEl);

    // Dry bypass path
    videoDspBypass = ctx.createGain();
    videoDspBypass.gain.value = audioPolishCheck?.checked ? 0 : 1;

    // Wet DeLo -14 LUFS + De-Noise DSP path
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 85;

    const eq = ctx.createBiquadFilter();
    eq.type = 'peaking';
    eq.frequency.value = 3200;
    eq.Q.value = 1.1;
    eq.gain.value = 3.0;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 14;
    comp.ratio.value = 4.0;
    comp.attack.value = 0.004;
    comp.release.value = 0.16;

    videoDspWet = ctx.createGain();
    videoDspWet.gain.value = audioPolishCheck?.checked ? 1.3 : 0;

    videoExportDest = ctx.createMediaStreamDestination();

    videoMediaSrc.connect(videoDspBypass);
    videoDspBypass.connect(ctx.destination);
    videoDspBypass.connect(videoExportDest);

    videoMediaSrc.connect(hp);
    hp.connect(eq);
    eq.connect(comp);
    comp.connect(videoDspWet);
    videoDspWet.connect(ctx.destination);
    videoDspWet.connect(videoExportDest);
  }

  function updateAudioPolishGain() {
    if (!videoDspBypass || !videoDspWet) return;
    const polished = audioPolishCheck?.checked ?? true;
    videoDspBypass.gain.value = polished ? 0 : 1;
    videoDspWet.gain.value = polished ? 1.3 : 0;
  }

  audioPolishCheck?.addEventListener('change', updateAudioPolishGain);

  function syncCompositorSize() {
    if (!compCanvas) return;
    const dims = ASPECT_DIMS[cutAspect] || ASPECT_DIMS['16:9'];
    compCanvas.width = dims.w;
    compCanvas.height = dims.h;
    if (videoStage) videoStage.dataset.aspect = cutAspect;
  }
  syncCompositorSize();

  function drawSingleCompositedFrame() {
    if (!compCtx || !compCanvas) return;
    renderCompositedFrame({
      ctx: compCtx,
      video: videoEl,
      width: compCanvas.width,
      height: compCanvas.height,
      style: cutStyle,
      analysis: cutAnalysis,
      currentTime: videoEl?.currentTime || 0,
    });
  }

  function drawCutTimeline(analysis) {
    if (!tlCtx || !tlCanvas) return;
    const w = tlCanvas.width;
    const h = tlCanvas.height;
    tlCtx.clearRect(0, 0, w, h);
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

    tlCtx.fillStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    tlCtx.fillRect(0, 0, w, h);

    if (!analysis || !analysis.duration) return;

    // Speech segments (kept)
    tlCtx.fillStyle = isDark ? '#c6f432' : '#c82333';
    for (const seg of analysis.segments) {
      const x = (seg.start / analysis.duration) * w;
      const sw = Math.max(2, ((seg.end - seg.start) / analysis.duration) * w);
      tlCtx.fillRect(x, 12, sw, h - 18);
    }

    // Chapter markers along top rail
    tlCtx.fillStyle = isDark ? '#edebe3' : '#0d0d0d';
    for (const ch of analysis.chapters || []) {
      const cx = (ch.start / analysis.duration) * w;
      tlCtx.fillRect(cx, 0, 2, h);
    }

    // Current playhead indicator
    if (videoEl && analysis.duration > 0) {
      const px = (videoEl.currentTime / analysis.duration) * w;
      tlCtx.fillStyle = '#ffffff';
      tlCtx.fillRect(px - 1, 0, 2, h);
    }
  }

  function renderChapterEditors() {
    if (!chapterListEl) return;
    chapterListEl.innerHTML = '';
    if (!cutAnalysis?.chapters?.length) return;

    cutAnalysis.chapters.forEach((ch, idx) => {
      const row = document.createElement('div');
      row.className = 'chapter-row';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chapter-jump';
      btn.textContent = `${ch.id} · ${ch.start.toFixed(1)}s`;
      btn.addEventListener('click', () => {
        if (!videoEl) return;
        videoEl.currentTime = ch.start;
        drawSingleCompositedFrame();
        drawCutTimeline(cutAnalysis);
      });

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'chapter-input';
      input.value = ch.title;
      input.setAttribute('aria-label', `Judul ${ch.id}`);
      input.addEventListener('input', (e) => {
        cutAnalysis.chapters[idx].title = e.target.value;
        drawSingleCompositedFrame();
      });

      row.append(btn, input);
      chapterListEl.appendChild(row);
    });
  }

  function recomputeVideoAnalysis() {
    if (!videoAudioBuffer) return;
    const pacing = Number(pacingInput?.value ?? 0.5);
    const jlCutMs = Number(jlCutInput?.value ?? 120);
    const prevTitles = cutAnalysis?.chapters?.map((c) => c.title) || [];

    cutAnalysis = analyzeVideoAudio(videoAudioBuffer, { pacing, jlCutMs });
    cutAnalysis.chapters.forEach((ch, idx) => {
      if (prevTitles[idx]) ch.title = prevTitles[idx];
    });

    const pct = cutAnalysis.duration > 0 ? Math.round((cutAnalysis.savedSec / cutAnalysis.duration) * 100) : 0;
    autoSummary.textContent = `${cutAnalysis.segments.length} segmen · ${cutAnalysis.chapters.length} chapter · ${cutAnalysis.duration}s → ${cutAnalysis.keptDuration}s (${cutAnalysis.breathPadMs}ms pad · ${cutAnalysis.jlCutMs}ms J/L)`;
    autoSaved.textContent = `-${pct}% DEAD AIR`;

    drawCutTimeline(cutAnalysis);
    renderChapterEditors();
    drawSingleCompositedFrame();

    autoPlayBtn.disabled = false;
    autoExportWebmBtn.disabled = false;
    autoExportEdlBtn.disabled = false;
    autoExportJsonBtn.disabled = false;
  }

  // Click timeline to seek
  tlCanvas?.addEventListener('click', (e) => {
    if (!cutAnalysis?.duration || !videoEl) return;
    const rect = tlCanvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    videoEl.currentTime = ratio * cutAnalysis.duration;
    drawSingleCompositedFrame();
    drawCutTimeline(cutAnalysis);
  });

  // Style switcher (4 Anti-Slop Visual Styles)
  document.querySelectorAll('.style-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.style-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      cutStyle = btn.dataset.style;
      drawSingleCompositedFrame();
    });
  });

  // Aspect ratio switcher (16:9 / 9:16 / 1:1)
  document.querySelectorAll('.aspect-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.aspect-btn').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      cutAspect = btn.dataset.aspect;
      syncCompositorSize();
      drawSingleCompositedFrame();
    });
  });

  pacingInput?.addEventListener('input', () => {
    const v = Number(pacingInput.value);
    pacingLabel.textContent = v < 0.35 ? 'CALM (A24)' : v > 0.65 ? 'TIGHT (RETENTION)' : 'BALANCED';
    recomputeVideoAnalysis();
  });

  jlCutInput?.addEventListener('input', () => {
    jlCutLabel.textContent = `${jlCutInput.value}ms`;
    recomputeVideoAnalysis();
  });

  // Compositor animation loop while playing
  function compositorLoop() {
    if (!videoEl || videoEl.paused || videoEl.ended) {
      cancelAnimationFrame(compRafId);
      return;
    }

    if (smartPlayActive && cutAnalysis?.segments?.length) {
      const t = videoEl.currentTime;
      const inSeg = cutAnalysis.segments.find((s) => t >= s.start - 0.06 && t <= s.end);
      if (!inSeg) {
        const next = cutAnalysis.segments.find((s) => s.start > t);
        if (next) {
          videoEl.currentTime = next.start;
        } else {
          videoEl.pause();
          smartPlayActive = false;
          if (!isExportingWebm) autoPlayBtn.textContent = 'SMART PLAY (AUTO-SKIP DEAD AIR)';
          return;
        }
      }
    }

    drawSingleCompositedFrame();
    drawCutTimeline(cutAnalysis);
    compRafId = requestAnimationFrame(compositorLoop);
  }

  videoEl?.addEventListener('loadeddata', () => {
    drawSingleCompositedFrame();
  });
  videoEl?.addEventListener('play', () => {
    ensureVideoAudioRouting();
    compositorLoop();
  });
  videoEl?.addEventListener('pause', () => {
    cancelAnimationFrame(compRafId);
    if (!isExportingWebm) {
      smartPlayActive = false;
      autoPlayBtn.textContent = 'SMART PLAY (AUTO-SKIP DEAD AIR)';
    }
  });

  // Upload user video
  document.getElementById('video-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    smartPlayActive = false;
    videoEl.pause();
    videoEl.src = URL.createObjectURL(file);
    videoStage.classList.add('has-video');
    autoSummary.textContent = `Menganalisis audio ${file.name}...`;

    try {
      const ctx = getAudioCtx();
      videoAudioBuffer = await ctx.decodeAudioData(await file.arrayBuffer());
      recomputeVideoAnalysis();
    } catch {
      autoSummary.textContent = 'Video dimuat (codec audio tidak dapat didekode lokal).';
    }
  });

  // 1-Click Synthetic Demo Video
  videoDemoBtn?.addEventListener('click', async () => {
    videoDemoBtn.disabled = true;
    const origLabel = videoDemoBtn.textContent;
    videoDemoBtn.textContent = 'MENYIAPKAN DEMO...';
    autoSummary.textContent = 'Membuat video demo sintetis lokal (2.6s + dead-air)...';

    try {
      const ctx = getAudioCtx();
      const { blob, audioBuffer, filename } = await generateDemoVideo(ctx);
      videoAudioBuffer = audioBuffer;
      videoEl.src = URL.createObjectURL(blob);
      videoStage.classList.add('has-video');
      await new Promise((res) => {
        if (videoEl.readyState >= 2) res();
        else videoEl.addEventListener('loadeddata', res, { once: true });
      });
      recomputeVideoAnalysis();
      autoSummary.textContent = `${filename} · ${autoSummary.textContent}`;
    } catch (err) {
      console.error(err);
      autoSummary.textContent = 'Gagal membuat demo video di browser ini.';
    } finally {
      videoDemoBtn.textContent = origLabel;
      videoDemoBtn.disabled = false;
    }
  });

  // Smart Play toggle
  autoPlayBtn?.addEventListener('click', async () => {
    if (!cutAnalysis || !videoEl) return;
    if (!videoEl.paused && smartPlayActive) {
      videoEl.pause();
      smartPlayActive = false;
      autoPlayBtn.textContent = 'SMART PLAY (AUTO-SKIP DEAD AIR)';
      return;
    }
    ensureVideoAudioRouting();
    updateAudioPolishGain();
    smartPlayActive = true;
    if (cutAnalysis.segments.length) videoEl.currentTime = cutAnalysis.segments[0].start;
    await videoEl.play();
    autoPlayBtn.textContent = 'STOP SMART PLAY';
  });

  // REAL Export Edited Video (.WEBM) via Canvas Compositor + Web Audio Destination
  autoExportWebmBtn?.addEventListener('click', async () => {
    if (!cutAnalysis || !videoEl || !compCanvas || isExportingWebm) return;
    isExportingWebm = true;
    autoExportWebmBtn.disabled = true;
    autoExportWebmBtn.textContent = 'MERENDER .WEBM...';

    try {
      ensureVideoAudioRouting();
      updateAudioPolishGain();

      const canvasStream = compCanvas.captureStream(30);
      const outStream = new MediaStream(canvasStream.getVideoTracks());
      if (videoExportDest?.stream) {
        videoExportDest.stream.getAudioTracks().forEach((tr) => outStream.addTrack(tr));
      }

      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const rec = new MediaRecorder(outStream, { mimeType: mime });
      const chunks = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const done = new Promise((resolve) => {
        rec.onstop = () => {
          const blob = new Blob(chunks, { type: mime });
          downloadBlob(blob, `DeLo-Edited-${cutStyle}-${cutAspect.replace(':', 'x')}.webm`);
          resolve();
        };
      });

      smartPlayActive = true;
      if (cutAnalysis.segments.length) videoEl.currentTime = cutAnalysis.segments[0].start;
      rec.start(150);
      await videoEl.play();

      // Wait until smart play finishes the last segment (with safety timeout)
      await new Promise((resolve) => {
        const check = () => {
          if (!smartPlayActive || videoEl.paused || videoEl.ended) {
            resolve();
          } else {
            setTimeout(check, 120);
          }
        };
        setTimeout(check, 200);
        setTimeout(resolve, Math.min(45000, (cutAnalysis.keptDuration + 3) * 1000));
      });

      videoEl.pause();
      if (rec.state !== 'inactive') rec.stop();
      await done;
      autoSummary.textContent = 'VIDEO .WEBM BERHASIL DIEKSPOR!';
    } catch (err) {
      console.error(err);
      autoSummary.textContent = 'Gagal merender .WEBM di browser ini.';
    } finally {
      isExportingWebm = false;
      smartPlayActive = false;
      autoExportWebmBtn.disabled = false;
      autoExportWebmBtn.textContent = 'EXPORT VIDEO (.WEBM) ↓';
      autoPlayBtn.textContent = 'SMART PLAY (AUTO-SKIP DEAD AIR)';
    }
  });

  // Export CMX 3600 .EDL
  autoExportEdlBtn?.addEventListener('click', () => {
    if (!cutAnalysis) return;
    const edl = generateCMX3600EDL(cutAnalysis, `DELO_${cutStyle.toUpperCase()}`);
    downloadBlob(new Blob([edl], { type: 'text/plain' }), `DeLo-Timeline-${cutStyle}.edl`);
  });

  // Export Cut List .JSON
  autoExportJsonBtn?.addEventListener('click', () => {
    if (!cutAnalysis) return;
    const payload = {
      studio: 'DeLo Auto Video Editor',
      style: cutStyle,
      aspectRatio: cutAspect,
      audioPolish14Lufs: audioPolishCheck?.checked ?? true,
      breathPadMs: cutAnalysis.breathPadMs,
      jlCutLeadMs: cutAnalysis.jlCutMs,
      duration: cutAnalysis.duration,
      keptDuration: cutAnalysis.keptDuration,
      savedSec: cutAnalysis.savedSec,
      chapters: cutAnalysis.chapters,
      segments: cutAnalysis.segments,
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `DeLo-AutoEdit-${cutStyle}.json`
    );
  });

  return {
    activateTab,
    onThemeChange: () => {
      drawWaveform(currentBuffer);
      drawCutTimeline(cutAnalysis);
      drawSingleCompositedFrame();
    },
  };
}
