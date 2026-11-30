/**
 * DeLo ASR Verification Gate & Forced-Alignment Exporter (Bagian 1.4 & 1.5)
 *
 * - Compares ASR transcript against target text using the EXACT SAME Indonesian normalizer.
 * - Computes exact WER, CER, and word-level diff (match / sub / del / ins).
 * - Acoustic sanity checks: duration per word, unexpected silence, clipping, loudness (-16 LUFS ±2 dB).
 * - Speaker similarity via cosine similarity of spectral embeddings (with warning below threshold).
 * - Retry policy: regenerate ONLY failing segment with deterministic seed (max 5 attempts),
 *   then fallback by splitting segment into shorter clauses. Still failing -> GAGAL (never hidden).
 * - Strict claim guard: "100% akurat" is ONLY allowed when ALL segments pass WER === 0.
 * - Exports word-timed JSON & SRT transcripts for direct handoff to Bagian 2 (Video Editor).
 */

import {
  computeSpeakerSimilarity,
  concatAudioSegments,
  detectSpeechSegments,
  extractSpeakerEmbedding,
  measureLoudness,
} from './audioEngine.js';
import { normalizeForComparison, normalizeIndonesianText } from './textNormalizerId.js';
import { deriveSegmentSeed, synthesize } from './ttsEngine.js';

export const VERIFICATION_THRESHOLDS = {
  maxWer: 0,
  minSecPerWord: 0.08,
  maxSecPerWord: 1.5,
  maxInternalSilenceSec: 1.2,
  targetLufs: -16.0,
  lufsToleranceDb: 2.5,
  maxTruePeakDbtp: -1.0,
  maxClippingPct: 0.1,
  minSpeakerSimilarity: 0.72,
  maxRetries: 5,
};

/**
 * Exact Levenshtein word alignment returning WER, CER, and detailed word diffs.
 */
export function computeWordErrorMetrics(targetText, hypothesisText, customLexicon = {}) {
  const refNorm = normalizeForComparison(targetText, customLexicon);
  const hypNorm = normalizeForComparison(hypothesisText, customLexicon);

  const refWords = refNorm ? refNorm.split(/\s+/) : [];
  const hypWords = hypNorm ? hypNorm.split(/\s+/) : [];

  const n = refWords.length;
  const m = hypWords.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = refWords[i - 1] === hypWords[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }

  // Backtrack word diff
  const diff = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && refWords[i - 1] === hypWords[j - 1]) {
      diff.push({ op: 'match', expected: refWords[i - 1], actual: hypWords[j - 1] });
      i--;
      j--;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      diff.push({ op: 'sub', expected: refWords[i - 1], actual: hypWords[j - 1] });
      i--;
      j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      diff.push({ op: 'del', expected: refWords[i - 1], actual: '' });
      i--;
    } else {
      diff.push({ op: 'ins', expected: '', actual: hypWords[j - 1] });
      j--;
    }
  }
  diff.reverse();

  const wordErrors = dp[n][m];
  const wer = n > 0 ? Number((wordErrors / n).toFixed(4)) : m > 0 ? 1 : 0;

  // Character Error Rate (CER)
  const rc = refNorm.replace(/\s+/g, '');
  const hc = hypNorm.replace(/\s+/g, '');
  const cn = rc.length;
  const cm = hc.length;
  const cdp = Array.from({ length: cn + 1 }, () => new Int32Array(cm + 1));
  for (let a = 0; a <= cn; a++) cdp[a][0] = a;
  for (let b = 0; b <= cm; b++) cdp[0][b] = b;
  for (let a = 1; a <= cn; a++) {
    for (let b = 1; b <= cm; b++) {
      const cost = rc[a - 1] === hc[b - 1] ? 0 : 1;
      cdp[a][b] = Math.min(cdp[a - 1][b] + 1, cdp[a][b - 1] + 1, cdp[a - 1][b - 1] + cost);
    }
  }
  const cer = cn > 0 ? Number((cdp[cn][cm] / cn).toFixed(4)) : cm > 0 ? 1 : 0;

  const mismatchedWords = diff.filter((d) => d.op !== 'match');
  return {
    refNorm,
    hypNorm,
    wer,
    cer,
    wordErrors,
    totalRefWords: n,
    diff,
    mismatchedWords,
  };
}

/**
 * Acoustic sanity checks for a synthesized segment.
 */
export function checkSegmentAcoustics(audioBuffer, wordCount) {
  const issues = [];
  const dur = audioBuffer.duration ?? audioBuffer.length / audioBuffer.sampleRate;
  const words = Math.max(1, wordCount);
  const secPerWord = dur / words;
  const loudness = measureLoudness(audioBuffer);
  const speech = detectSpeechSegments(audioBuffer, { minSilenceMs: 250 });

  if (secPerWord < VERIFICATION_THRESHOLDS.minSecPerWord) {
    issues.push(`Durasi per kata terlalu cepat (${secPerWord.toFixed(2)} dtk/kata — indikasi kata terpotong).`);
  }
  if (secPerWord > VERIFICATION_THRESHOLDS.maxSecPerWord) {
    issues.push(`Durasi per kata terlalu lambat (${secPerWord.toFixed(2)} dtk/kata — indikasi pengulangan/hening).`);
  }
  if (loudness.clippingPct > VERIFICATION_THRESHOLDS.maxClippingPct) {
    issues.push(`Terdeteksi clipping (${loudness.clippingPct}%).`);
  }
  if (
    Number.isFinite(loudness.integratedLufs) &&
    Math.abs(loudness.integratedLufs - VERIFICATION_THRESHOLDS.targetLufs) > VERIFICATION_THRESHOLDS.lufsToleranceDb
  ) {
    issues.push(
      `Loudness di luar rentang (${loudness.integratedLufs} LUFS, target ${VERIFICATION_THRESHOLDS.targetLufs} ±${VERIFICATION_THRESHOLDS.lufsToleranceDb} LUFS).`
    );
  }
  if (Number.isFinite(loudness.truePeakDbtp) && loudness.truePeakDbtp > VERIFICATION_THRESHOLDS.maxTruePeakDbtp + 0.15) {
    issues.push(`True peak melebihi batas (${loudness.truePeakDbtp} dBTP > ${VERIFICATION_THRESHOLDS.maxTruePeakDbtp} dBTP).`);
  }

  // Check unexpected long internal silence
  for (let i = 1; i < speech.segments.length; i++) {
    const gap = speech.segments[i].start - speech.segments[i - 1].end;
    if (gap > VERIFICATION_THRESHOLDS.maxInternalSilenceSec) {
      issues.push(`Keheningan internal tak terduga (${gap.toFixed(2)} dtk).`);
      break;
    }
  }

  return {
    pass: issues.length === 0,
    issues,
    secPerWord: Number(secPerWord.toFixed(3)),
    loudness,
  };
}

let cachedWhisperPipeline = null;

/**
 * Local Whisper ONNX ASR adapter (single engine in browser; explicitly reports engine count).
 */
export async function transcribeWithLocalWhisper(audioBuffer, { lang = 'indonesian', onProgress } = {}) {
  if (!cachedWhisperPipeline) {
    onProgress?.({ stage: 'loading-asr', pct: 10, message: 'Memuat model ASR lokal Xenova/whisper-tiny...' });
    let transformers;
    try {
      const modName = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0';
      transformers = await import(/* @vite-ignore */ modName);
    } catch {
      throw new Error('Gagal memuat runtime ASR lokal (@huggingface/transformers).');
    }
    cachedWhisperPipeline = await transformers.pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
      progress_callback: (info) => {
        if (info && typeof info.progress === 'number') {
          onProgress?.({
            stage: 'downloading-asr',
            pct: Math.round(info.progress),
            message: `Mengunduh ASR Whisper (${Math.round(info.progress)}%)...`,
          });
        }
      },
    });
  }

  // Resample mono to 16kHz for Whisper
  const src = audioBuffer.getChannelData(0);
  const ratio = audioBuffer.sampleRate / 16000;
  const outLen = Math.max(1, Math.floor(src.length / ratio));
  const mono16k = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    mono16k[i] = src[Math.min(src.length - 1, Math.floor(i * ratio))];
  }

  const res = await cachedWhisperPipeline(mono16k, {
    language: lang,
    task: 'transcribe',
    return_timestamps: 'word',
  });

  return {
    text: res.text || '',
    chunks: res.chunks || [],
    engine: 'Xenova/whisper-tiny',
    enginesUsed: 1,
  };
}

/**
 * Proportional forced alignment over active speech boundaries when ASR does not emit word timestamps.
 */
export function buildWordTimestamps(segmentText, audioBuffer, offsetSec = 0, customLexicon = {}, asrChunks = []) {
  const norm = normalizeIndonesianText(segmentText, customLexicon);
  const words = norm.words;
  const dur = audioBuffer.duration ?? audioBuffer.length / audioBuffer.sampleRate;
  if (!words.length) return [];

  // Use ASR word timestamps directly if count matches
  if (asrChunks.length === words.length) {
    return asrChunks.map((c, idx) => ({
      word: words[idx],
      start: Number((offsetSec + (c.timestamp?.[0] ?? 0)).toFixed(3)),
      end: Number((offsetSec + (c.timestamp?.[1] ?? dur)).toFixed(3)),
    }));
  }

  const speech = detectSpeechSegments(audioBuffer, { minSilenceMs: 200 });
  const activeStart = speech.segments.length ? speech.segments[0].start : 0.02;
  const activeEnd = speech.segments.length ? speech.segments[speech.segments.length - 1].end : Math.max(0.1, dur - 0.02);
  const span = Math.max(0.1, activeEnd - activeStart);

  // Weight duration by character length (syllable proxy)
  const weights = words.map((w) => Math.max(2, w.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let cursor = activeStart;
  return words.map((word, idx) => {
    const wDur = (weights[idx] / totalWeight) * span;
    const start = Number((offsetSec + cursor).toFixed(3));
    cursor += wDur;
    const end = Number((offsetSec + cursor).toFixed(3));
    return { word, start, end };
  });
}

function splitClauseShorter(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 4) return null;
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
}

/**
 * Synthesize + verify a single segment with up to 5 deterministic seed retries + shorter split fallback.
 */
export async function synthesizeAndVerifySegment({
  segment,
  segmentIndex,
  baseSeed = 42,
  referenceAudio = null,
  referenceEmbedding = null,
  referenceProfile = {},
  lang = 'id-ID',
  adapterId = 'local-dsp-preview',
  providerConfig = {},
  customLexicon = {},
  transcriber = null,
  synthesizeFn = synthesize,
  onAttemptUpdate = null,
}) {
  const maxRetries = VERIFICATION_THRESHOLDS.maxRetries;
  let lastResult = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const seed = deriveSegmentSeed(baseSeed, segmentIndex, attempt);
    onAttemptUpdate?.({ status: 'retrying', attempt, maxRetries, seed });

    const synth = await synthesizeFn({
      text: segment.spoken,
      referenceAudio,
      referenceProfile,
      lang,
      seed,
      adapterId,
      providerConfig,
    });

    const acoustics = checkSegmentAcoustics(synth.audioBuffer, segment.words.length);
    const synEmbedding = extractSpeakerEmbedding(synth.audioBuffer);
    const speakerSimilarity = referenceEmbedding
      ? computeSpeakerSimilarity(referenceEmbedding, synEmbedding)
      : null;

    let asrResult = { text: '', chunks: [], engine: 'none', enginesUsed: 0 };
    let werMetrics;

    if (synth.isSimulation) {
      // Honest rule A2 & A3: simulation mode NEVER passes verification
      werMetrics = computeWordErrorMetrics(segment.original, '', customLexicon);
      asrResult = {
        text: '',
        chunks: [],
        engine: 'simulasi-tanpa-ucapan (ASR ditolak)',
        enginesUsed: 0,
      };
    } else if (transcriber) {
      asrResult = await transcriber(synth.audioBuffer, { lang, segment });
      werMetrics = computeWordErrorMetrics(segment.original, asrResult.text, customLexicon);
    } else {
      // No ASR engine available -> cannot verify, must FAIL visibly (A3)
      werMetrics = computeWordErrorMetrics(segment.original, '', customLexicon);
      asrResult = {
        text: '',
        chunks: [],
        engine: 'ASR tidak tersedia',
        enginesUsed: 0,
      };
    }

    const passed = !synth.isSimulation && werMetrics.wer === 0 && acoustics.pass && asrResult.enginesUsed >= 1;
    const similarityWarning =
      speakerSimilarity !== null && speakerSimilarity < VERIFICATION_THRESHOLDS.minSpeakerSimilarity
        ? `Kemiripan suara rendah (${Math.round(speakerSimilarity * 100)}% < ${Math.round(VERIFICATION_THRESHOLDS.minSpeakerSimilarity * 100)}%).`
        : null;

    lastResult = {
      id: segment.id,
      original: segment.original,
      spoken: segment.spoken,
      status: passed ? 'LOLOS' : 'GAGAL',
      attempt,
      seed,
      engine: synth.engine,
      modelId: synth.modelId,
      isSimulation: synth.isSimulation,
      asrEngine: asrResult.engine,
      asrEnginesUsed: asrResult.enginesUsed,
      asrTranscript: asrResult.text,
      wer: werMetrics.wer,
      cer: werMetrics.cer,
      diff: werMetrics.diff,
      mismatchedWords: werMetrics.mismatchedWords,
      acoustics,
      speakerSimilarity,
      similarityWarning,
      audioBuffer: synth.audioBuffer,
      asrChunks: asrResult.chunks || [],
      pauseType: segment.pauseType,
    };

    if (passed) {
      return lastResult;
    }

    // No point retrying 5 times if simulation or no ASR
    if (synth.isSimulation || !transcriber) {
      return lastResult;
    }
  }

  // Fallback after 5 failed retries: split segment into 2 shorter clauses and try once
  const halves = splitClauseShorter(segment.original);
  if (halves && transcriber && !lastResult?.isSimulation) {
    const subResults = [];
    let allSubPassed = true;
    for (let hIdx = 0; hIdx < halves.length; hIdx++) {
      const subNorm = normalizeIndonesianText(halves[hIdx], customLexicon);
      const subSeed = deriveSegmentSeed(baseSeed, segmentIndex * 10 + hIdx + 1, 99);
      const synth = await synthesizeFn({
        text: subNorm.spoken,
        referenceAudio,
        referenceProfile,
        lang,
        seed: subSeed,
        adapterId,
        providerConfig,
      });
      const asr = await transcriber(synth.audioBuffer, { lang, segment: subNorm });
      const metrics = computeWordErrorMetrics(halves[hIdx], asr.text, customLexicon);
      const ac = checkSegmentAcoustics(synth.audioBuffer, subNorm.words.length);
      if (metrics.wer !== 0 || !ac.pass) allSubPassed = false;
      subResults.push({ synth, asr, metrics, ac });
    }

    if (allSubPassed && subResults.length === 2) {
      const stitched = concatAudioSegments(
        subResults.map((r) => r.synth.audioBuffer),
        { crossfadeMs: 20, pauseMsList: [80], targetLufs: VERIFICATION_THRESHOLDS.targetLufs }
      );
      const combinedAsr = subResults.map((r) => r.asr.text).join(' ');
      const metrics = computeWordErrorMetrics(segment.original, combinedAsr, customLexicon);
      const acoustics = checkSegmentAcoustics(stitched.audioBuffer, segment.words.length);
      const synEmbedding = extractSpeakerEmbedding(stitched.audioBuffer);
      const speakerSimilarity = referenceEmbedding
        ? computeSpeakerSimilarity(referenceEmbedding, synEmbedding)
        : null;

      return {
        ...lastResult,
        status: metrics.wer === 0 && acoustics.pass ? 'LOLOS' : 'GAGAL',
        attempt: maxRetries + 1,
        fallbackSplitUsed: true,
        asrTranscript: combinedAsr,
        wer: metrics.wer,
        cer: metrics.cer,
        diff: metrics.diff,
        mismatchedWords: metrics.mismatchedWords,
        acoustics,
        speakerSimilarity,
        audioBuffer: stitched.audioBuffer,
      };
    }
  }

  return lastResult;
}

/**
 * Format seconds to SRT timestamp (HH:MM:SS,mmm).
 */
export function formatSrtTime(sec) {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)},${pad(ms, 3)}`;
}

/**
 * Build word-timed JSON + SRT from stitched verified/synthesized segments.
 */
export function exportTimedTranscript(segmentResults, segmentOffsets, customLexicon = {}) {
  const allWords = [];
  const srtLines = [];

  segmentResults.forEach((seg, idx) => {
    const off = segmentOffsets[idx]?.startSec ?? 0;
    const words = buildWordTimestamps(seg.original, seg.audioBuffer, off, customLexicon, seg.asrChunks);
    allWords.push(...words);

    const start = words.length ? words[0].start : off;
    const end = words.length ? words[words.length - 1].end : segmentOffsets[idx]?.endSec ?? off + 0.5;
    srtLines.push(`${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${seg.original}\n`);
  });

  const verifiedCount = segmentResults.filter((r) => r.status === 'LOLOS').length;
  const totalCount = segmentResults.length;
  const allVerified = totalCount > 0 && verifiedCount === totalCount;

  return {
    summary: {
      verifiedCount,
      totalCount,
      allVerified,
      claim100Allowed: allVerified,
      label: allVerified
        ? `${verifiedCount} dari ${totalCount} kalimat terverifikasi (100% akurat pasca-normalisasi)`
        : `${verifiedCount} dari ${totalCount} kalimat terverifikasi (BELUM LOLOS VERIFIKASI PENUH)`,
    },
    words: allWords,
    srt: srtLines.join('\n'),
  };
}
