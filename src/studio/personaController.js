/**
 * Module 02 Controller: Audio Persona — Teks ke Suara dengan Gerbang Verifikasi Terukur
 */

import {
  analyzeReferenceVoice,
  concatAudioSegments,
  encodeWavPCM16,
  extractSpeakerEmbedding,
  prepareCleanReferenceAudio,
} from './audioEngine.js';
import { createMicRecorder, downloadBlob, getAudioCtx } from './studioShared.js';
import {
  DEFAULT_CUSTOM_LEXICON,
  normalizeIndonesianText,
  splitIntoTtsSegments,
} from './textNormalizerId.js';
import {
  TTS_ADAPTER_META,
  setSessionApiKey,
} from './ttsEngine.js';
import {
  exportTimedTranscript,
  synthesizeAndVerifySegment,
  transcribeWithLocalWhisper,
} from './verificationGate.js';

function parseLexiconText(text) {
  const map = {};
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (k && v) map[k] = v;
    }
  }
  return map;
}

export function initPersonaModule({ onSendToVideoEditor } = {}) {
  let refRawBuffer = null;
  let refCleanBuffer = null;
  let refEmbedding = null;
  let refProfile = {
    rawHz: 175,
    safeHz: 175,
    brightnessPct: 48,
    pitchRatio: 1.0,
    source: 'Default Studio Anchor',
    qualityPass: false,
    warnings: [],
  };

  let segmentResults = [];
  let stitchedAudio = null;
  let stitchedOffsets = [];
  let exportedTranscript = null;
  let activePlayback = null;
  let baseSeed = 42;
  let voiceStyle = 'narrator';

  const voiceRefInfo = document.getElementById('voice-ref-info');
  const voiceRefWarnings = document.getElementById('voice-ref-warnings');
  const voiceScript = document.getElementById('voice-script');
  const voiceNormPreview = document.getElementById('voice-norm-preview');
  const voiceLexiconInput = document.getElementById('voice-lexicon');
  const voiceStats = document.getElementById('voice-script-stats');
  const voiceRate = document.getElementById('voice-rate');
  const voicePitch = document.getElementById('voice-pitch');
  const voicePause = document.getElementById('voice-pause');
  const voiceStatus = document.getElementById('voice-status');
  const voiceRecBtn = document.getElementById('voice-record-btn');
  const adapterSelect = document.getElementById('voice-adapter-select');
  const adapterNote = document.getElementById('voice-adapter-note');
  const providerFields = document.getElementById('voice-provider-fields');
  const providerEndpoint = document.getElementById('voice-provider-endpoint');
  const providerKey = document.getElementById('voice-provider-key');
  const providerModel = document.getElementById('voice-provider-model');
  const synthesizeBtn = document.getElementById('voice-synthesize-btn');
  const progressBar = document.getElementById('voice-progress-fill');
  const verifySummary = document.getElementById('voice-verify-summary');
  const segmentListEl = document.getElementById('voice-segment-list');
  const exportWavBtn = document.getElementById('voice-export-wav-btn');
  const exportSrtBtn = document.getElementById('voice-export-srt-btn');
  const exportJsonBtn = document.getElementById('voice-export-btn');
  const sendToEditorBtn = document.getElementById('voice-send-editor-btn');

  // Seed default lexicon text
  if (voiceLexiconInput && !voiceLexiconInput.value.trim()) {
    voiceLexiconInput.value = Object.entries(DEFAULT_CUSTOM_LEXICON)
      .map(([k, v]) => `${k} = ${v}`)
      .join('\n');
  }

  function getCustomLexicon() {
    return parseLexiconText(voiceLexiconInput?.value || '');
  }

  function updateScriptAndNormalization() {
    const txt = voiceScript?.value?.trim() || '';
    const norm = normalizeIndonesianText(txt, getCustomLexicon());
    const words = norm.words.length;
    const estSec = Math.round((words / 2.4) / Number(voiceRate?.value || 1));
    if (voiceStats) voiceStats.textContent = `${txt.length} karakter · ${words} kata lisan · ~${estSec} dtk`;
    if (voiceNormPreview) {
      voiceNormPreview.textContent = norm.spoken || 'Bentuk lisan hasil normalisasi akan tampil di sini.';
    }
  }

  updateScriptAndNormalization();
  voiceScript?.addEventListener('input', updateScriptAndNormalization);
  voiceLexiconInput?.addEventListener('input', updateScriptAndNormalization);

  voiceRate?.addEventListener('input', () => {
    document.getElementById('voice-rate-val').textContent = `${Number(voiceRate.value).toFixed(2)}x`;
    updateScriptAndNormalization();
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
      if (st && voiceRate && voicePitch) {
        voiceRate.value = st.rate;
        voicePitch.value = st.pitch;
        document.getElementById('voice-rate-val').textContent = `${st.rate.toFixed(2)}x`;
        document.getElementById('voice-pitch-val').textContent = st.pitch > 0 ? `+${st.pitch}%` : `${st.pitch}%`;
        updateScriptAndNormalization();
      }
    });
  });

  function syncAdapterUI() {
    const id = adapterSelect?.value || 'local-dsp-preview';
    const meta = TTS_ADAPTER_META[id];
    if (adapterNote && meta) adapterNote.textContent = meta.honestNote;
    if (providerFields) providerFields.hidden = id !== 'external-provider';
  }
  syncAdapterUI();
  adapterSelect?.addEventListener('change', syncAdapterUI);

  providerKey?.addEventListener('input', () => {
    // Strictly session-memory only (Aturan A1)
    setSessionApiKey('custom', providerKey.value);
  });

  async function applyRefBuffer(buf, name) {
    refRawBuffer = buf;
    voiceStatus.textContent = 'MENGANALISIS & MEMBERSIHKAN REFERENSI...';
    const prep = await prepareCleanReferenceAudio(buf, { maxDurationSec: 30 });
    refCleanBuffer = prep.cleanedBuffer;
    refProfile = { ...prep.analysis, source: name };
    refEmbedding = extractSpeakerEmbedding(refCleanBuffer);

    if (voiceRefInfo) {
      voiceRefInfo.innerHTML =
        `Referensi: <strong>${name}</strong> · Bicara bersih: <strong>${refProfile.cleanSpeechSec} dtk</strong> · ` +
        `SNR: <strong>${refProfile.snrDb} dB</strong> · Clipping: <strong>${refProfile.clippingPct}%</strong> · ` +
        `Noise lantai: <strong>${refProfile.noiseFloorDb} dBFS</strong> · Pitch: <strong>${refProfile.rawHz} Hz → ${refProfile.safeHz} Hz (85%)</strong>`;
    }

    if (voiceRefWarnings) {
      if (refProfile.warnings.length) {
        voiceRefWarnings.hidden = false;
        voiceRefWarnings.innerHTML = refProfile.warnings
          .map((w) => `<div class="ref-warn-item"><strong>${w.message}</strong><span>${w.fix}</span></div>`)
          .join('');
      } else {
        voiceRefWarnings.hidden = false;
        voiceRefWarnings.innerHTML =
          '<div class="ref-ok-item">Referensi memenuhi ambang kualitas (bicara bersih >= 5 dtk, SNR >= 15 dB, bebas clipping).</div>';
      }
    }
    voiceStatus.textContent = refProfile.qualityPass
      ? 'REFERENSI SIAP · DELO-SAFE-85'
      : 'REFERENSI PERLU PERBAIKAN (LIHAT PERINGATAN)';
  }

  document.getElementById('voice-ref-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
      await applyRefBuffer(buf, file.name);
    } catch {
      voiceStatus.textContent = 'GALAT: Berkas audio referensi tidak dapat didekode browser.';
    }
  });

  const voiceMicController = createMicRecorder({
    onStart: () => {
      voiceRecBtn.textContent = 'STOP REC';
      voiceRecBtn.classList.add('is-active');
      voiceStatus.textContent = 'MEREKAM REFERENSI (5–30 DTK)...';
    },
    onStop: async (blob) => {
      voiceRecBtn.textContent = 'RECORD REFERENCE (5–30S)';
      voiceRecBtn.classList.remove('is-active');
      try {
        const buf = await getAudioCtx().decodeAudioData(await blob.arrayBuffer());
        await applyRefBuffer(buf, 'mic-reference.wav');
      } catch {
        voiceStatus.textContent = 'GALAT: Rekaman mikrofon gagal didekode.';
      }
    },
    onError: () => {
      voiceStatus.textContent = 'IZIN MIKROFON DITOLAK';
    },
  });
  voiceRecBtn?.addEventListener('click', () => voiceMicController.toggle());

  function stopBufferPlayback() {
    if (activePlayback) {
      try {
        activePlayback.stop();
      } catch {
        /* noop */
      }
      activePlayback = null;
    }
  }

  function playAudioBuffer(buf) {
    if (!buf) return;
    stopBufferPlayback();
    const ctx = getAudioCtx();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (activePlayback === src) activePlayback = null;
    };
    src.start(0);
    activePlayback = src;
  }

  function rebuildStitchedOutputs() {
    if (!segmentResults.length) return;
    const basePause = Number(voicePause?.value || 220);
    const pauseList = segmentResults.map((r) => {
      if (r.pauseType === 'comma') return Math.round(basePause * 0.7);
      if (r.pauseType === 'question' || r.pauseType === 'exclaim') return Math.round(basePause * 1.25);
      return basePause;
    });
    const stitched = concatAudioSegments(
      segmentResults.map((r) => r.audioBuffer),
      { crossfadeMs: 20, pauseMsList: pauseList, targetLufs: -16.0, maxTruePeakDbtp: -1.0 }
    );
    stitchedAudio = stitched.audioBuffer;
    stitchedOffsets = stitched.segmentOffsets;
    exportedTranscript = exportTimedTranscript(segmentResults, stitchedOffsets, getCustomLexicon());

    if (verifySummary) {
      const s = exportedTranscript.summary;
      verifySummary.textContent = s.label;
      verifySummary.className = `verify-summary ${s.allVerified ? 'is-pass' : 'is-fail'}`;
    }
    if (exportWavBtn) exportWavBtn.disabled = false;
    if (exportSrtBtn) exportSrtBtn.disabled = false;
    if (sendToEditorBtn) sendToEditorBtn.disabled = false;
  }

  function renderSegmentList() {
    if (!segmentListEl) return;
    if (!segmentResults.length) {
      segmentListEl.innerHTML = '<span class="chapter-empty">Belum ada segmen disintesis. Tekan "SINTESIS & VERIFIKASI".</span>';
      return;
    }

    segmentListEl.innerHTML = '';
    segmentResults.forEach((seg, idx) => {
      const row = document.createElement('div');
      row.className = `seg-verify-row ${seg.status === 'LOLOS' ? 'is-pass' : 'is-fail'}`;

      const badge = seg.status === 'LOLOS' ? 'LOLOS' : seg.status === 'COBA' ? `COBA KE-${seg.attempt}` : 'GAGAL';
      const simText = seg.speakerSimilarity !== null ? ` · Kemiripan: ${Math.round(seg.speakerSimilarity * 100)}%` : '';
      const diffHtml = seg.mismatchedWords?.length
        ? `<div class="seg-diff">Kata beda: ${seg.mismatchedWords
            .map((d) => `<code>${d.expected || '∅'} → ${d.actual || '∅'}</code>`)
            .join(' ')}</div>`
        : '';
      const acHtml = seg.acoustics?.issues?.length
        ? `<div class="seg-diff">Akustik: ${seg.acoustics.issues.join(' ')}</div>`
        : '';
      const warnHtml = seg.similarityWarning ? `<div class="seg-diff">${seg.similarityWarning}</div>` : '';

      row.innerHTML = `
        <div class="seg-verify-top">
          <span class="seg-badge ${seg.status === 'LOLOS' ? 'is-pass' : 'is-fail'}">${badge}</span>
          <span class="seg-meta">#${idx + 1} · WER ${(seg.wer * 100).toFixed(1)}% · CER ${(seg.cer * 100).toFixed(1)}% · ${seg.acoustics?.loudness?.integratedLufs ?? '--'} LUFS${simText}</span>
        </div>
        <div class="seg-text">${seg.original}</div>
        <div class="seg-spoken">Lisan: ${seg.spoken}</div>
        ${diffHtml}${acHtml}${warnHtml}
        <div class="seg-actions">
          <button type="button" class="btn-outline btn-compact" data-seg-play="${idx}">PUTAR</button>
          <button type="button" class="btn-outline btn-compact" data-seg-retry="${idx}">BUAT ULANG SEGMEN</button>
        </div>
      `;

      row.querySelector('[data-seg-play]')?.addEventListener('click', () => playAudioBuffer(seg.audioBuffer));
      row.querySelector('[data-seg-retry]')?.addEventListener('click', () => regenerateSingleSegment(idx));
      segmentListEl.appendChild(row);
    });
  }

  async function runSegmentSynthesis(seg, idx, seedBase) {
    const adapterId = adapterSelect?.value || 'local-dsp-preview';
    const lang = document.getElementById('voice-lang')?.value || 'id-ID';
    const providerConfig = {
      providerId: 'custom',
      endpoint: providerEndpoint?.value || '',
      model: providerModel?.value || 'tts-1',
    };

    const transcriber =
      adapterId === 'local-dsp-preview'
        ? null
        : async (audioBuf) =>
            transcribeWithLocalWhisper(audioBuf, {
              lang: lang.startsWith('id') ? 'indonesian' : 'english',
            });

    return synthesizeAndVerifySegment({
      segment: seg,
      segmentIndex: idx,
      baseSeed: seedBase,
      referenceAudio: refCleanBuffer || refRawBuffer,
      referenceEmbedding: refEmbedding,
      referenceProfile: refProfile,
      lang,
      adapterId,
      providerConfig,
      customLexicon: getCustomLexicon(),
      transcriber,
      onAttemptUpdate: ({ attempt }) => {
        if (voiceStatus) voiceStatus.textContent = `SEGMEN #${idx + 1}: SEDANG DICOBA KE-${attempt}...`;
      },
    });
  }

  async function regenerateSingleSegment(idx) {
    const old = segmentResults[idx];
    if (!old) return;
    baseSeed += 7;
    const segs = splitIntoTtsSegments(old.original, { maxWords: 20, customLexicon: getCustomLexicon() });
    if (!segs.length) return;
    try {
      segmentResults[idx] = await runSegmentSynthesis(segs[0], idx, baseSeed);
      rebuildStitchedOutputs();
      renderSegmentList();
      voiceStatus.textContent = `SEGMEN #${idx + 1} SELESAI (${segmentResults[idx].status})`;
    } catch (err) {
      voiceStatus.textContent = `GALAT SEGMEN #${idx + 1}: ${err.message}`;
    }
  }

  synthesizeBtn?.addEventListener('click', async () => {
    const txt = voiceScript?.value?.trim();
    if (!txt) {
      voiceStatus.textContent = 'GALAT: Tulis naskah terlebih dahulu.';
      return;
    }
    synthesizeBtn.disabled = true;
    segmentResults = [];
    const segs = splitIntoTtsSegments(txt, { maxWords: 20, customLexicon: getCustomLexicon() });
    if (progressBar) progressBar.style.transform = 'scaleX(0.05)';

    try {
      for (let i = 0; i < segs.length; i++) {
        const res = await runSegmentSynthesis(segs[i], i, baseSeed);
        segmentResults.push(res);
        if (progressBar) progressBar.style.transform = `scaleX(${(i + 1) / segs.length})`;
        renderSegmentList();
      }
      rebuildStitchedOutputs();
      const s = exportedTranscript.summary;
      voiceStatus.textContent = s.allVerified
        ? `TERVERIFIKASI PENUH (${s.verifiedCount}/${s.totalCount})`
        : `SELESAI DENGAN PERINGATAN (${s.verifiedCount}/${s.totalCount} LOLOS)`;
    } catch (err) {
      voiceStatus.textContent = `GALAT SINTESIS: ${err.message}`;
    } finally {
      synthesizeBtn.disabled = false;
    }
  });

  // Quick OS preview button (kept compatible with existing QA)
  document.getElementById('voice-speak-btn')?.addEventListener('click', () => {
    if (stitchedAudio) {
      playAudioBuffer(stitchedAudio);
      voiceStatus.textContent = 'MEMUTAR HASIL SINTESIS (-16 LUFS)';
      return;
    }
    const txt = voiceScript?.value?.trim();
    const lang = document.getElementById('voice-lang')?.value || 'id-ID';
    if (!txt || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const norm = normalizeIndonesianText(txt, getCustomLexicon());
    const u = new SpeechSynthesisUtterance(norm.spoken);
    u.lang = lang;
    u.rate = Number(voiceRate?.value || 1.0);
    const fine = Number(voicePitch?.value || 0) * 0.008;
    u.pitch = Math.max(0.75, Math.min(1.3, refProfile.pitchRatio + fine));
    u.onstart = () => (voiceStatus.textContent = `SPEAKING (${lang}) · 85% SAFE`);
    u.onend = () => (voiceStatus.textContent = 'READY · DELO-SAFE-85');
    window.speechSynthesis.speak(u);
    voiceStatus.textContent = `PREVIEW (${lang}) · DELO-SAFE-85`;
  });

  document.getElementById('voice-stop-btn')?.addEventListener('click', () => {
    stopBufferPlayback();
    window.speechSynthesis?.cancel();
    voiceStatus.textContent = 'STOPPED · DELO-SAFE-85';
  });

  exportWavBtn?.addEventListener('click', () => {
    if (!stitchedAudio) return;
    const tag = exportedTranscript?.summary?.allVerified ? 'VERIFIED' : 'UNVERIFIED';
    downloadBlob(encodeWavPCM16(stitchedAudio), `DeLo-Persona-${tag}-16LUFS.wav`);
  });

  exportSrtBtn?.addEventListener('click', () => {
    if (!exportedTranscript?.srt) return;
    downloadBlob(new Blob([exportedTranscript.srt], { type: 'text/plain;charset=utf-8' }), 'DeLo-Persona-Transcript.srt');
  });

  exportJsonBtn?.addEventListener('click', () => {
    const cfg = {
      studio: 'DeLo Audio Persona',
      watermark: 'DELO-SAFE-85',
      similarityCapPercent: 85,
      reference: refProfile,
      language: document.getElementById('voice-lang')?.value || 'id-ID',
      style: voiceStyle,
      verificationSummary: exportedTranscript?.summary || { verifiedCount: 0, totalCount: 0, allVerified: false },
      words: exportedTranscript?.words || [],
      script: voiceScript?.value || '',
      normalizedSpoken: normalizeIndonesianText(voiceScript?.value || '', getCustomLexicon()).spoken,
    };
    downloadBlob(new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' }), 'DeLo-Persona-Transcript.json');
    voiceStatus.textContent = 'TRANSKRIP & KONFIG .JSON DIEKSPOR';
  });

  sendToEditorBtn?.addEventListener('click', () => {
    if (!stitchedAudio || !exportedTranscript) return;
    onSendToVideoEditor?.({
      audioBuffer: stitchedAudio,
      words: exportedTranscript.words,
      srt: exportedTranscript.srt,
      summary: exportedTranscript.summary,
    });
  });

  return {
    getLatestTranscript: () => exportedTranscript,
    getLatestAudio: () => stitchedAudio,
  };
}
