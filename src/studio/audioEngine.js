/**
 * DeLo Pro Local Audio DSP Engine (100% In-Browser Web Audio API + Pure JS DSP)
 * - Parameterized High-Pass Rumble Cut, De-Noise Gate, Vocal Presence EQ, De-Esser, Warmth
 * - ITU-R BS.1770-4 K-weighted Integrated LUFS & True Peak Limiter (-1.0 dBTP)
 * - Speech Segment Detection (detectSpeechSegments) & Reference Voice Quality Gate
 * - Crossfade Segment Stitching (10-30ms equal-power, zero click)
 * - Acoustic Speaker Embedding (24-dim spectral/pitch proxy) + Cosine Similarity
 * - Real 16-bit PCM WAV Encoder
 */

export const REFERENCE_QUALITY_THRESHOLDS = {
  minSpeechSec: 5.0,
  maxOptimalSpeechSec: 30.0,
  minSnrDb: 15.0,
  maxClippingPct: 0.5,
  maxNoiseFloorDb: -35.0,
  maxPitchSpreadHz: 85.0,
};

export const AUDIO_PRESETS = {
  podcast: {
    rumble: true,
    highPassHz: 85,
    denoise: true,
    gateThresholdDb: -38,
    presence: true,
    presenceDb: 2.8,
    deEss: true,
    deEssDb: -3.5,
    warmthDb: 2.8,
    loudness: true,
    targetLufs: -14,
  },
  youtube: {
    rumble: true,
    highPassHz: 95,
    denoise: true,
    gateThresholdDb: -34,
    presence: true,
    presenceDb: 4.2,
    deEss: true,
    deEssDb: -4.2,
    warmthDb: 1.2,
    loudness: true,
    targetLufs: -14,
  },
  rescue: {
    rumble: true,
    highPassHz: 130,
    denoise: true,
    gateThresholdDb: -26,
    presence: true,
    presenceDb: 3.5,
    deEss: true,
    deEssDb: -5.0,
    warmthDb: 1.5,
    loudness: true,
    targetLufs: -14,
  },
  broadcast: {
    rumble: true,
    highPassHz: 75,
    denoise: true,
    gateThresholdDb: -40,
    presence: true,
    presenceDb: 3.8,
    deEss: true,
    deEssDb: -4.5,
    warmthDb: 3.6,
    loudness: true,
    targetLufs: -14,
  },
};

function createPortableAudioBuffer(numChannels, length, sampleRate) {
  if (typeof AudioBuffer !== 'undefined') {
    return new AudioBuffer({ numberOfChannels: numChannels, length, sampleRate });
  }
  const channels = Array.from({ length: numChannels }, () => new Float32Array(length));
  return {
    numberOfChannels: numChannels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: (c) => channels[c],
  };
}

export function encodeWavPCM16(audioBuffer) {
  const numCh = Math.min(2, audioBuffer.numberOfChannels);
  const sr = audioBuffer.sampleRate;
  const len = audioBuffer.length;
  const blockAlign = numCh * 2;
  const dataSize = len * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numCh, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numCh; c++) channels.push(audioBuffer.getChannelData(c));

  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Pure JS ITU-R BS.1770-4 K-weighted integrated loudness & true peak estimator.
 */
function applyBiquad(samples, b0, b1, b2, a1, a2) {
  const out = new Float32Array(samples.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
  }
  return out;
}

function kWeightFilter(samples, sr) {
  // Stage 1: High-shelf (+4 dB above ~1500 Hz)
  const f0 = 1681.974450955533;
  const G = 3.999843853973347;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sr);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0s = 1 + K / Q + K * K;
  const b0s = (Vh + (Vb * K) / Q + K * K) / a0s;
  const b1s = (2 * (K * K - Vh)) / a0s;
  const b2s = (Vh - (Vb * K) / Q + K * K) / a0s;
  const a1s = (2 * (K * K - 1)) / a0s;
  const a2s = (1 - K / Q + K * K) / a0s;

  const s1 = applyBiquad(samples, b0s, b1s, b2s, a1s, a2s);

  // Stage 2: High-pass (38.135 Hz)
  const f1 = 38.13547087602444;
  const Q1 = 0.5003270373238773;
  const K1 = Math.tan((Math.PI * f1) / sr);
  const a0h = 1 + K1 / Q1 + K1 * K1;
  const b0h = 1 / a0h;
  const b1h = -2 / a0h;
  const b2h = 1 / a0h;
  const a1h = (2 * (K1 * K1 - 1)) / a0h;
  const a2h = (1 - K1 / Q1 + K1 * K1) / a0h;

  return applyBiquad(s1, b0h, b1h, b2h, a1h, a2h);
}

export function measureLoudness(audioBuffer) {
  const numCh = Math.min(2, audioBuffer.numberOfChannels);
  const sr = audioBuffer.sampleRate;
  const len = audioBuffer.length;
  if (!len) {
    return { integratedLufs: -Infinity, truePeakDbtp: -Infinity, rmsDb: -Infinity, clippedSamples: 0, clippingPct: 0 };
  }

  let clippedSamples = 0;
  let maxPeak = 0;
  let sumSqAll = 0;
  const kChannels = [];

  for (let c = 0; c < numCh; c++) {
    const ch = audioBuffer.getChannelData(c);
    kChannels.push(kWeightFilter(ch, sr));
    for (let i = 0; i < len; i++) {
      const v = ch[i];
      const av = Math.abs(v);
      if (av >= 0.99) clippedSamples++;
      if (av > maxPeak) maxPeak = av;
      sumSqAll += v * v;
      // 2x mid-sample cubic interpolation peak check for inter-sample true peak
      if (i > 0 && i < len - 2) {
        const mid = 0.5625 * (ch[i] + ch[i + 1]) - 0.0625 * (ch[i - 1] + ch[i + 2]);
        const am = Math.abs(mid);
        if (am > maxPeak) maxPeak = am;
      }
    }
  }

  // 400ms blocks with 75% overlap (100ms hop) per BS.1770-4
  const blockLen = Math.max(1, Math.round(sr * 0.4));
  const hopLen = Math.max(1, Math.round(sr * 0.1));
  const blockEnergies = [];

  if (len < blockLen) {
    let e = 0;
    for (let c = 0; c < numCh; c++) {
      let s = 0;
      for (let i = 0; i < len; i++) s += kChannels[c][i] * kChannels[c][i];
      e += s / len;
    }
    blockEnergies.push(e);
  } else {
    for (let start = 0; start + blockLen <= len; start += hopLen) {
      let e = 0;
      for (let c = 0; c < numCh; c++) {
        let s = 0;
        const kc = kChannels[c];
        for (let i = start; i < start + blockLen; i++) s += kc[i] * kc[i];
        e += s / blockLen;
      }
      blockEnergies.push(e);
    }
  }

  // Absolute gate (-70 LKFS)
  const absGate = Math.pow(10, (-70 + 0.691) / 10);
  const aboveAbs = blockEnergies.filter((e) => e > absGate);
  let integratedLufs = -Infinity;

  if (aboveAbs.length > 0) {
    const meanAbs = aboveAbs.reduce((a, b) => a + b, 0) / aboveAbs.length;
    const relGate = meanAbs * Math.pow(10, -10 / 10); // -10 LU relative gate
    const aboveRel = aboveAbs.filter((e) => e > relGate);
    const finalMean = aboveRel.length > 0
      ? aboveRel.reduce((a, b) => a + b, 0) / aboveRel.length
      : meanAbs;
    integratedLufs = -0.691 + 10 * Math.log10(Math.max(1e-12, finalMean));
  }

  const rms = Math.sqrt(sumSqAll / Math.max(1, len * numCh));
  const rmsDb = rms > 1e-7 ? 20 * Math.log10(rms) : -Infinity;
  const truePeakDbtp = maxPeak > 1e-7 ? 20 * Math.log10(maxPeak) : -Infinity;
  const clippingPct = Number(((clippedSamples / Math.max(1, len * numCh)) * 100).toFixed(3));

  return {
    integratedLufs: Number.isFinite(integratedLufs) ? Number(integratedLufs.toFixed(2)) : -Infinity,
    truePeakDbtp: Number.isFinite(truePeakDbtp) ? Number(truePeakDbtp.toFixed(2)) : -Infinity,
    rmsDb: Number.isFinite(rmsDb) ? Number(rmsDb.toFixed(2)) : -Infinity,
    clippedSamples,
    clippingPct,
  };
}

/**
 * Normalize an AudioBuffer to target LUFS with soft true-peak ceiling (default -1.0 dBTP).
 */
export function normalizeBufferLoudness(audioBuffer, { targetLufs = -14.0, maxTruePeakDbtp = -1.0 } = {}) {
  const numCh = audioBuffer.numberOfChannels;
  const len = audioBuffer.length;
  const sr = audioBuffer.sampleRate;
  const out = createPortableAudioBuffer(numCh, len, sr);

  const m = measureLoudness(audioBuffer);
  let gainLinear = 1.0;
  if (Number.isFinite(m.integratedLufs) && m.integratedLufs > -65) {
    const deltaDb = Math.max(-24, Math.min(24, targetLufs - m.integratedLufs));
    gainLinear = Math.pow(10, deltaDb / 20);
  }

  const ceiling = Math.pow(10, maxTruePeakDbtp / 20); // ~0.891 for -1.0 dBTP

  for (let c = 0; c < numCh; c++) {
    const src = audioBuffer.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const v = src[i] * gainLinear;
      // Smooth soft-knee ceiling limiter that strictly respects maxTruePeakDbtp
      if (Math.abs(v) > ceiling * 0.85) {
        const sign = v < 0 ? -1 : 1;
        const kneeStart = ceiling * 0.85;
        const headroom = ceiling - kneeStart;
        const excess = Math.abs(v) - kneeStart;
        dst[i] = sign * (kneeStart + headroom * Math.tanh(excess / Math.max(1e-6, headroom)));
      } else {
        dst[i] = v;
      }
    }
  }

  // Second pass exact peak trim if inter-sample peak exceeded ceiling
  const after = measureLoudness(out);
  if (Number.isFinite(after.truePeakDbtp) && after.truePeakDbtp > maxTruePeakDbtp) {
    const trim = Math.pow(10, (maxTruePeakDbtp - after.truePeakDbtp - 0.05) / 20);
    for (let c = 0; c < numCh; c++) {
      const dst = out.getChannelData(c);
      for (let i = 0; i < len; i++) dst[i] *= trim;
    }
  }

  return out;
}

export function applySimpleNoiseGate(buffer, thresholdDb = -36) {
  const thresh = Math.pow(10, thresholdDb / 20);
  const out = createPortableAudioBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let env = 0;
    for (let i = 0; i < src.length; i++) {
      const a = Math.abs(src[i]);
      env = a > env ? env * 0.85 + a * 0.15 : env * 0.9992 + a * 0.0008;
      const gain = env < thresh ? Math.max(0.05, env / thresh) : 1.0;
      dst[i] = src[i] * gain;
    }
  }
  return out;
}

export function applyDeClickFades(buffer, fadeMs = 6) {
  const sr = buffer.sampleRate;
  const fadeSamples = Math.min(Math.floor((fadeMs / 1000) * sr), Math.floor(buffer.length / 4));
  if (fadeSamples <= 1) return buffer;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < fadeSamples; i++) {
      const g = i / fadeSamples;
      ch[i] *= g;
      ch[ch.length - 1 - i] *= g;
    }
  }
  return buffer;
}

export async function renderProcessedAudio(sourceBuffer, opts = {}) {
  const cfg = {
    rumble: true,
    highPassHz: 85,
    denoise: true,
    gateThresholdDb: -36,
    presence: true,
    presenceDb: 3.2,
    deEss: true,
    deEssDb: -3.8,
    warmthDb: 1.5,
    loudness: true,
    targetLufs: -14.0,
    maxTruePeakDbtp: -1.0,
    ...opts,
  };

  let working = sourceBuffer;
  if (cfg.denoise) {
    working = applySimpleNoiseGate(sourceBuffer, cfg.gateThresholdDb);
  }

  let rendered = working;
  if (typeof OfflineAudioContext !== 'undefined') {
    const offline = new OfflineAudioContext(
      working.numberOfChannels,
      working.length,
      working.sampleRate
    );

    const src = offline.createBufferSource();
    src.buffer = working;
    let node = src;

    if (cfg.rumble) {
      const hp = offline.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = cfg.highPassHz;
      hp.Q.value = 0.85;
      node.connect(hp);
      node = hp;
    }

    if (cfg.warmthDb > 0.05) {
      const warmth = offline.createBiquadFilter();
      warmth.type = 'peaking';
      warmth.frequency.value = 220;
      warmth.Q.value = 0.9;
      warmth.gain.value = cfg.warmthDb;
      node.connect(warmth);
      node = warmth;
    }

    if (cfg.presence && cfg.presenceDb > 0.05) {
      const eq = offline.createBiquadFilter();
      eq.type = 'peaking';
      eq.frequency.value = 3200;
      eq.Q.value = 1.1;
      eq.gain.value = cfg.presenceDb;
      node.connect(eq);
      node = eq;
    }

    if (cfg.deEss && cfg.deEssDb < -0.05) {
      const deEss = offline.createBiquadFilter();
      deEss.type = 'peaking';
      deEss.frequency.value = 7400;
      deEss.Q.value = 2.4;
      deEss.gain.value = cfg.deEssDb;
      node.connect(deEss);
      node = deEss;
    }

    if (cfg.loudness) {
      const comp = offline.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.knee.value = 14;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.005;
      comp.release.value = 0.16;
      node.connect(comp);
      node = comp;
    }

    node.connect(offline.destination);
    src.start(0);
    rendered = await offline.startRendering();
  }

  applyDeClickFades(rendered, 6);

  if (cfg.loudness) {
    rendered = normalizeBufferLoudness(rendered, {
      targetLufs: cfg.targetLufs,
      maxTruePeakDbtp: cfg.maxTruePeakDbtp,
    });
  }
  return rendered;
}

/**
 * Detect active speech segments and noise floor from any AudioBuffer.
 */
export function detectSpeechSegments(
  audioBuffer,
  { frameMs = 30, minSpeechMs = 200, minSilenceMs = 280, thresholdOffsetDb = 9 } = {}
) {
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const dur = audioBuffer.duration ?? data.length / sr;
  const hop = Math.max(1, Math.floor((sr * frameMs) / 1000));
  const frameSec = hop / sr;

  const frameDb = [];
  for (let i = 0; i < data.length; i += hop) {
    const end = Math.min(data.length, i + hop);
    let sum = 0;
    for (let j = i; j < end; j++) sum += data[j] * data[j];
    const rms = Math.sqrt(sum / Math.max(1, end - i));
    frameDb.push(rms > 1e-6 ? 20 * Math.log10(rms) : -90);
  }

  if (!frameDb.length) {
    return { segments: [], totalSpeechSec: 0, noiseFloorDb: -90, thresholdDb: -40 };
  }

  const sorted = [...frameDb].sort((a, b) => a - b);
  const noiseFloorDb = sorted[Math.floor(sorted.length * 0.15)] ?? -60;
  const peakFrameDb = sorted[Math.floor(sorted.length * 0.95)] ?? -12;
  const thresholdDb = Math.max(-44, Math.min(peakFrameDb - 8, noiseFloorDb + thresholdOffsetDb));

  const minSilenceFrames = Math.max(1, Math.ceil(minSilenceMs / frameMs));
  const minSpeechSec = minSpeechMs / 1000;

  const segments = [];
  let inSpeech = false;
  let segStartFrame = 0;
  let silentRun = 0;

  for (let i = 0; i < frameDb.length; i++) {
    const active = frameDb[i] >= thresholdDb;
    if (active) {
      if (!inSpeech) {
        inSpeech = true;
        segStartFrame = i;
      }
      silentRun = 0;
    } else if (inSpeech) {
      silentRun++;
      if (silentRun >= minSilenceFrames || i === frameDb.length - 1) {
        const endFrame = i - silentRun + 1;
        const start = Number((segStartFrame * frameSec).toFixed(3));
        const end = Number(Math.min(dur, endFrame * frameSec).toFixed(3));
        if (end - start >= minSpeechSec) {
          const segFrames = frameDb.slice(segStartFrame, Math.max(segStartFrame + 1, endFrame));
          const meanDb = segFrames.reduce((a, b) => a + b, 0) / segFrames.length;
          segments.push({
            start,
            end,
            duration: Number((end - start).toFixed(3)),
            rmsDb: Number(meanDb.toFixed(1)),
            snrDb: Number((meanDb - noiseFloorDb).toFixed(1)),
          });
        }
        inSpeech = false;
        silentRun = 0;
      }
    }
  }

  if (inSpeech) {
    const start = Number((segStartFrame * frameSec).toFixed(3));
    const end = Number(dur.toFixed(3));
    if (end - start >= minSpeechSec) {
      const segFrames = frameDb.slice(segStartFrame);
      const meanDb = segFrames.reduce((a, b) => a + b, 0) / segFrames.length;
      segments.push({
        start,
        end,
        duration: Number((end - start).toFixed(3)),
        rmsDb: Number(meanDb.toFixed(1)),
        snrDb: Number((meanDb - noiseFloorDb).toFixed(1)),
      });
    }
  }

  const totalSpeechSec = Number(segments.reduce((acc, s) => acc + s.duration, 0).toFixed(2));
  return {
    segments,
    totalSpeechSec,
    noiseFloorDb: Number(noiseFloorDb.toFixed(1)),
    thresholdDb: Number(thresholdDb.toFixed(1)),
  };
}

function estimatePitchHz(data, sr, startSample, size) {
  const safeSize = Math.min(size, data.length - startSample);
  if (safeSize < 512) return 0;
  let bestLag = 0;
  let bestCorr = 0;
  let energy = 0;
  for (let i = 0; i < safeSize; i += 2) energy += data[startSample + i] * data[startSample + i];
  if (energy < 1e-4) return 0;

  const minLag = Math.floor(sr / 340);
  const maxLag = Math.min(Math.floor(sr / 75), Math.floor(safeSize / 2));

  for (let lag = minLag; lag < maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < safeSize - lag; i += 2) {
      corr += data[startSample + i] * data[startSample + i + lag];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sr / bestLag : 0;
}

/**
 * Analyze reference voice quality, pitch, SNR, clipping, noise floor, and music/multi-speaker risks.
 */
export function analyzeReferenceVoice(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const dur = audioBuffer.duration ?? data.length / sr;

  const speechInfo = detectSpeechSegments(audioBuffer);
  const loudnessInfo = measureLoudness(audioBuffer);

  // Pitch samples across active speech segments
  const pitches = [];
  for (const seg of speechInfo.segments) {
    const mid = Math.floor(((seg.start + seg.end) * 0.5) * sr);
    const hz = estimatePitchHz(data, sr, Math.max(0, mid - 2048), 4096);
    if (hz >= 75 && hz <= 340) pitches.push(hz);
  }
  if (!pitches.length) {
    const fallbackHz = estimatePitchHz(data, sr, Math.floor(data.length * 0.2), 4096);
    if (fallbackHz > 0) pitches.push(fallbackHz);
  }

  const rawHz = pitches.length
    ? pitches.reduce((a, b) => a + b, 0) / pitches.length
    : 165;
  const minPitch = pitches.length ? Math.min(...pitches) : rawHz;
  const maxPitch = pitches.length ? Math.max(...pitches) : rawHz;
  const pitchSpreadHz = Number((maxPitch - minPitch).toFixed(1));

  // Estimate tonal brightness via zero-crossing rate
  const start = Math.floor(data.length * 0.2);
  const size = Math.min(4096, data.length - start);
  let crossings = 0;
  for (let i = 1; i < size; i++) {
    if ((data[start + i] >= 0 && data[start + i - 1] < 0) || (data[start + i] < 0 && data[start + i - 1] >= 0)) {
      crossings++;
    }
  }
  const zcrHz = size > 0 ? (crossings / (size / sr)) * 0.5 : 800;
  const brightnessPct = Math.round(Math.max(15, Math.min(95, (zcrHz / 2200) * 100)));

  // Speech SNR
  const avgSpeechDb = speechInfo.segments.length
    ? speechInfo.segments.reduce((a, s) => a + s.rmsDb, 0) / speechInfo.segments.length
    : loudnessInfo.rmsDb;
  const snrDb = Number.isFinite(avgSpeechDb)
    ? Number(Math.max(0, avgSpeechDb - speechInfo.noiseFloorDb).toFixed(1))
    : 0;

  // Music / multi-speaker heuristic
  const speechRatio = dur > 0 ? speechInfo.totalSpeechSec / dur : 0;
  const possibleMusic = speechInfo.noiseFloorDb > -32 && speechRatio > 0.88 && dur >= 4;
  const possibleMultiSpeaker = pitches.length >= 3 && pitchSpreadHz > REFERENCE_QUALITY_THRESHOLDS.maxPitchSpreadHz;
  const musicOrMultiSpeaker = possibleMusic || possibleMultiSpeaker;

  // Quality warnings (explicit, actionable Indonesian)
  const warnings = [];
  if (speechInfo.totalSpeechSec < REFERENCE_QUALITY_THRESHOLDS.minSpeechSec) {
    warnings.push({
      code: 'SHORT_SPEECH',
      message: `Referensi kurang: durasi bicara bersih hanya ${speechInfo.totalSpeechSec.toFixed(1)} dtk (minimum ${REFERENCE_QUALITY_THRESHOLDS.minSpeechSec} dtk).`,
      fix: 'Rekam atau unggah suara bicara jernih 5–30 detik tanpa jeda panjang.',
    });
  }
  if (snrDb < REFERENCE_QUALITY_THRESHOLDS.minSnrDb) {
    warnings.push({
      code: 'LOW_SNR',
      message: `Referensi kurang: SNR rendah (${snrDb} dB, ambang ${REFERENCE_QUALITY_THRESHOLDS.minSnrDb} dB).`,
      fix: 'Dekatkan mikrofon ke mulut, matikan kipas/AC, dan rekam di ruang lebih sunyi.',
    });
  }
  if (loudnessInfo.clippingPct > REFERENCE_QUALITY_THRESHOLDS.maxClippingPct) {
    warnings.push({
      code: 'CLIPPING',
      message: `Referensi kurang: terdeteksi clipping (${loudnessInfo.clippingPct}% sampel pecah, batas ${REFERENCE_QUALITY_THRESHOLDS.maxClippingPct}%).`,
      fix: 'Turunkan gain mikrofon atau jauhkan jarak bicara 15–20 cm.',
    });
  }
  if (speechInfo.noiseFloorDb > REFERENCE_QUALITY_THRESHOLDS.maxNoiseFloorDb) {
    warnings.push({
      code: 'HIGH_NOISE_FLOOR',
      message: `Referensi kurang: noise lantai tinggi (${speechInfo.noiseFloorDb} dBFS, batas ${REFERENCE_QUALITY_THRESHOLDS.maxNoiseFloorDb} dBFS).`,
      fix: 'Bersihkan rekaman di Modul 01 Voice Clean terlebih dahulu atau rekam ulang di tempat tenang.',
    });
  }
  if (possibleMusic) {
    warnings.push({
      code: 'BACKGROUND_MUSIC',
      message: 'Referensi kurang: terindikasi musik latar/bunyi kontinu di belakang suara.',
      fix: 'Gunakan rekaman suara kering (dry vocal) tanpa musik pengiring.',
    });
  }
  if (possibleMultiSpeaker) {
    warnings.push({
      code: 'MULTI_SPEAKER',
      message: `Referensi kurang: variasi pitch sangat lebar (${pitchSpreadHz} Hz), terindikasi lebih dari satu pembicara.`,
      fix: 'Potong klip agar hanya berisi satu pembicara tunggal.',
    });
  }

  const safeHz = Math.round(rawHz * 0.85 + 175 * 0.15);
  const pitchRatio = Math.max(0.75, Math.min(1.3, safeHz / 175));

  return {
    durationSec: Number(dur.toFixed(2)),
    cleanSpeechSec: speechInfo.totalSpeechSec,
    segments: speechInfo.segments,
    snrDb,
    noiseFloorDb: speechInfo.noiseFloorDb,
    clippedSamples: loudnessInfo.clippedSamples,
    clippingPct: loudnessInfo.clippingPct,
    integratedLufs: loudnessInfo.integratedLufs,
    truePeakDbtp: loudnessInfo.truePeakDbtp,
    musicOrMultiSpeaker,
    possibleMusic,
    possibleMultiSpeaker,
    pitchSpreadHz,
    qualityPass: warnings.length === 0,
    warnings,
    rawHz: Math.round(rawHz),
    safeHz,
    brightnessPct,
    pitchRatio,
    similarityCap: 85,
  };
}

/**
 * Select best clean speech segments (up to 30s), splice with de-click fades, and denoise/normalize.
 */
export async function prepareCleanReferenceAudio(audioBuffer, { maxDurationSec = 30 } = {}) {
  const analysis = analyzeReferenceVoice(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const numCh = audioBuffer.numberOfChannels;
  const bestSegs = [...analysis.segments].sort((a, b) => b.snrDb - a.snrDb);

  const chosen = [];
  let accum = 0;
  for (const s of bestSegs) {
    if (accum >= maxDurationSec) break;
    const take = Math.min(s.duration, maxDurationSec - accum);
    chosen.push({ start: s.start, end: s.start + take });
    accum += take;
  }
  chosen.sort((a, b) => a.start - b.start);

  let spliced = audioBuffer;
  if (chosen.length > 0) {
    const padSamples = Math.floor(0.02 * sr);
    const totalSamples = chosen.reduce((acc, s) => acc + Math.max(1, Math.floor((s.end - s.start) * sr)), 0);
    spliced = createPortableAudioBuffer(numCh, totalSamples, sr);
    let writePos = 0;
    for (const seg of chosen) {
      const s0 = Math.max(0, Math.floor(seg.start * sr));
      const s1 = Math.min(audioBuffer.length, Math.floor(seg.end * sr));
      const len = Math.max(1, s1 - s0);
      const fade = Math.min(padSamples, Math.floor(len / 4));
      for (let c = 0; c < numCh; c++) {
        const src = audioBuffer.getChannelData(c);
        const dst = spliced.getChannelData(c);
        for (let i = 0; i < len && writePos + i < totalSamples; i++) {
          let g = 1.0;
          if (i < fade) g = i / fade;
          else if (i > len - fade) g = (len - i) / fade;
          dst[writePos + i] = src[s0 + i] * g;
        }
      }
      writePos += len;
    }
  }

  const cleaned = await renderProcessedAudio(spliced, {
    rumble: true,
    highPassHz: 80,
    denoise: true,
    gateThresholdDb: Math.max(-46, Math.min(-24, analysis.noiseFloorDb + 6)),
    presence: false,
    deEss: true,
    deEssDb: -2.5,
    warmthDb: 0,
    loudness: true,
    targetLufs: -16.0,
    maxTruePeakDbtp: -1.0,
  });

  return {
    cleanedBuffer: cleaned,
    analysis,
    selectedSegments: chosen,
  };
}

/**
 * Concatenate audio segments with equal-power crossfade (10-30ms), punctuation pauses,
 * and per-segment LUFS leveling (default -16 LUFS for social voice).
 */
export function concatAudioSegments(
  buffers,
  { crossfadeMs = 20, pauseMsList = [], targetLufs = -16.0, maxTruePeakDbtp = -1.0 } = {}
) {
  if (!buffers.length) return null;
  const sr = buffers[0].sampleRate;
  const numCh = buffers[0].numberOfChannels;
  const cfSamples = Math.max(1, Math.floor((Math.max(10, Math.min(30, crossfadeMs)) / 1000) * sr));

  const leveled = buffers.map((b) => {
    const copy = normalizeBufferLoudness(b, { targetLufs, maxTruePeakDbtp });
    applyDeClickFades(copy, 5);
    return copy;
  });

  let totalLength = 0;
  const segmentOffsets = [];

  for (let i = 0; i < leveled.length; i++) {
    const pauseSamples = i < leveled.length - 1 ? Math.floor(((pauseMsList[i] ?? 220) / 1000) * sr) : 0;
    const overlap = i > 0 && pauseSamples === 0 ? Math.min(cfSamples, Math.floor(leveled[i].length / 4)) : 0;
    const startSample = Math.max(0, totalLength - overlap);
    segmentOffsets.push({
      startSec: Number((startSample / sr).toFixed(3)),
      endSec: Number(((startSample + leveled[i].length) / sr).toFixed(3)),
      startSample,
    });
    totalLength = startSample + leveled[i].length + pauseSamples;
  }

  const out = createPortableAudioBuffer(numCh, Math.max(1, totalLength), sr);

  for (let i = 0; i < leveled.length; i++) {
    const seg = leveled[i];
    const startSample = segmentOffsets[i].startSample;
    const overlap = i > 0 && (pauseMsList[i - 1] ?? 220) === 0
      ? Math.min(cfSamples, Math.floor(seg.length / 4))
      : 0;

    for (let c = 0; c < numCh; c++) {
      const src = seg.getChannelData(c);
      const dst = out.getChannelData(c);
      for (let j = 0; j < src.length && startSample + j < out.length; j++) {
        if (overlap > 0 && j < overlap) {
          const t = j / overlap;
          const fadeIn = Math.sin(t * Math.PI * 0.5);
          const fadeOut = Math.cos(t * Math.PI * 0.5);
          dst[startSample + j] = dst[startSample + j] * fadeOut + src[j] * fadeIn;
        } else {
          dst[startSample + j] += src[j];
        }
      }
    }
  }

  return {
    audioBuffer: normalizeBufferLoudness(out, { targetLufs, maxTruePeakDbtp }),
    segmentOffsets,
  };
}

/**
 * Lightweight 24-dim spectral/pitch acoustic speaker embedding proxy (pure JS, deterministic).
 * Used when neural ECAPA-TDNN ONNX is not loaded; clearly labeled in UI/report.
 */
export function extractSpeakerEmbedding(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const segs = detectSpeechSegments(audioBuffer).segments;
  const bands = 16;
  const bandEnergies = new Float64Array(bands);
  const minHz = 80;
  const maxHz = Math.min(6000, sr * 0.45);
  const bandFreqs = Array.from({ length: bands }, (_, b) =>
    minHz * Math.pow(maxHz / minHz, b / (bands - 1))
  );

  // Sample up to 16 windows across active speech
  const winLen = 512;
  const windows = [];
  if (segs.length) {
    for (const s of segs) {
      const mid = Math.floor(((s.start + s.end) * 0.5) * sr);
      if (mid + winLen < data.length) windows.push(mid);
    }
  }
  if (!windows.length) {
    for (let k = 0; k < 8; k++) {
      const pos = Math.floor((k / 8) * Math.max(1, data.length - winLen));
      if (pos + winLen <= data.length) windows.push(pos);
    }
  }

  let pitchSum = 0;
  let pitchCount = 0;
  let zcrSum = 0;

  for (const wStart of windows.slice(0, 16)) {
    // Goertzel-like DFT probe at 16 log-spaced frequencies
    for (let b = 0; b < bands; b++) {
      const omega = (2 * Math.PI * bandFreqs[b]) / sr;
      let re = 0;
      let im = 0;
      for (let n = 0; n < winLen; n++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (winLen - 1)));
        const sample = data[wStart + n] * w;
        re += sample * Math.cos(omega * n);
        im -= sample * Math.sin(omega * n);
      }
      bandEnergies[b] += Math.log1p(Math.sqrt(re * re + im * im));
    }

    const hz = estimatePitchHz(data, sr, wStart, Math.min(2048, data.length - wStart));
    if (hz > 0) {
      pitchSum += hz;
      pitchCount++;
    }

    let zc = 0;
    for (let n = 1; n < winLen; n++) {
      if ((data[wStart + n] >= 0) !== (data[wStart + n - 1] >= 0)) zc++;
    }
    zcrSum += zc / winLen;
  }

  const wCount = Math.max(1, Math.min(16, windows.length));
  const vec = new Float32Array(20);
  for (let b = 0; b < bands; b++) vec[b] = bandEnergies[b] / wCount;
  const meanPitch = pitchCount ? pitchSum / pitchCount : 165;
  vec[16] = meanPitch / 300;
  vec[17] = (zcrSum / wCount) * 4;
  vec[18] = (vec[0] + vec[1] + vec[2]) / 3;
  vec[19] = (vec[12] + vec[13] + vec[14] + vec[15]) / 4;

  // L2 normalize
  let norm = 0;
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vec.length; i++) vec[i] /= norm;

  return vec;
}

export function computeSpeakerSimilarity(embA, embB) {
  if (!embA || !embB || embA.length !== embB.length) return 0;
  let dot = 0;
  let nA = 0;
  let nB = 0;
  for (let i = 0; i < embA.length; i++) {
    dot += embA[i] * embB[i];
    nA += embA[i] * embA[i];
    nB += embB[i] * embB[i];
  }
  const denom = Math.sqrt(nA) * Math.sqrt(nB);
  if (denom < 1e-8) return 0;
  return Number(Math.max(0, Math.min(1, dot / denom)).toFixed(3));
}

export function createDemoNoisyVoiceBuffer(ctx, dur = 6.5) {
  const sr = ctx.sampleRate;
  const buf = ctx.createBuffer(1, Math.floor(sr * dur), sr);
  const data = buf.getChannelData(0);

  for (let i = 0; i < data.length; i++) {
    const t = i / sr;
    const fan = Math.sin(2 * Math.PI * 58 * t) * 0.015 + (Math.random() * 2 - 1) * 0.008;
    const phrase =
      (t > 0.3 && t < 2.2) ||
      (t > 2.5 && t < 4.5) ||
      (t > 4.8 && t < 6.2)
        ? 1
        : 0;
    const syll = Math.max(0, Math.sin(2 * Math.PI * 4.2 * t)) * phrase;
    const f0 = 155 + 22 * Math.sin(2 * Math.PI * 1.4 * t);
    const voice =
      (Math.sin(2 * Math.PI * f0 * t) * 0.45 +
        Math.sin(2 * Math.PI * f0 * 2 * t) * 0.25 +
        Math.sin(2 * Math.PI * f0 * 3 * t) * 0.12) *
      syll *
      0.55;
    data[i] = fan + voice;
  }
  return buf;
}
