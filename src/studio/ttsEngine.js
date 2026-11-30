/**
 * DeLo Pluggable TTS Synthesis Engine
 * Single interface: synthesize({ text, referenceAudio, lang, seed, adapterId, providerConfig, onProgress })
 *
 * Adapters:
 * 1. local-onnx: In-browser ONNX via @huggingface/transformers (Xenova/mms-tts-ind, ~145MB).
 *    HONEST NOTE: MMS-TTS-IND is a single-speaker Indonesian VITS model, NOT true zero-shot cloning.
 * 2. external-provider: User-configured REST provider (OpenAI-compatible / ElevenLabs / Custom XTTS/F5-TTS).
 *    API key stored strictly in session memory (never persisted, never logged).
 * 3. local-dsp-preview: Deterministic offline DSP voice-cadence simulator for zero-download pipeline testing.
 *    Always marked isSimulation=true so the ASR verification gate NEVER silently passes it.
 */

import { encodeWavPCM16, normalizeBufferLoudness } from './audioEngine.js';

// Session-only in-memory credential store (never saved to disk/localStorage/console)
const sessionKeys = new Map();

export function setSessionApiKey(providerId, key) {
  if (!key) sessionKeys.delete(providerId);
  else sessionKeys.set(providerId, String(key).trim());
}

export function hasSessionApiKey(providerId) {
  return Boolean(sessionKeys.get(providerId));
}

export function clearSessionApiKeys() {
  sessionKeys.clear();
}

export function deriveSegmentSeed(baseSeed = 42, segmentIndex = 0, attempt = 0) {
  let h = (baseSeed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (segmentIndex + 1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (attempt + 1), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export const TTS_ADAPTER_META = {
  'local-onnx': {
    id: 'local-onnx',
    label: 'Lokal Browser ONNX (Xenova/mms-tts-ind)',
    modelId: 'Xenova/mms-tts-ind',
    downloadSizeMb: 145,
    supportsZeroShotCloning: false,
    honestNote:
      'Model lokal VITS bahasa Indonesia (~145 MB, cache browser). Single-speaker (bukan zero-shot cloning sejati); karakter pitch disesuaikan secara DSP.',
  },
  'external-provider': {
    id: 'external-provider',
    label: 'Provider Eksternal (Kunci Sesi Pengguna)',
    modelId: 'user-configured',
    downloadSizeMb: 0,
    supportsZeroShotCloning: true,
    honestNote:
      'Mendukung endpoint zero-shot (XTTS-v2 / F5-TTS / ElevenLabs / OpenAI-compatible). Kunci API hanya disimpan di memori sesi.',
  },
  'local-dsp-preview': {
    id: 'local-dsp-preview',
    label: 'Simulasi DSP Lokal (Tanpa Unduh Model)',
    modelId: 'delo-formant-sim-v1',
    downloadSizeMb: 0,
    supportsZeroShotCloning: false,
    honestNote:
      'Hanya untuk menguji alur segmentasi, loudness -16 LUFS, dan gerbang verifikasi. Tidak menghasilkan ucapan manusiawi dan akan ditandai GAGAL oleh gerbang ASR.',
  },
};

let cachedOnnxPipeline = null;

async function decodeBytesToAudioBuffer(arrayBuffer, targetSampleRate = 24000) {
  if (typeof AudioContext !== 'undefined' || typeof webkitAudioContext !== 'undefined') {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctor({ sampleRate: targetSampleRate });
    try {
      return await ctx.decodeAudioData(arrayBuffer.slice(0));
    } finally {
      ctx.close().catch(() => {});
    }
  }
  throw new Error('AudioContext tidak tersedia untuk mendekode audio provider.');
}

function createBufferFromFloat32(samples, sampleRate) {
  if (typeof AudioBuffer !== 'undefined') {
    const buf = new AudioBuffer({ numberOfChannels: 1, length: samples.length, sampleRate });
    buf.getChannelData(0).set(samples);
    return buf;
  }
  const copy = new Float32Array(samples);
  return {
    numberOfChannels: 1,
    length: copy.length,
    sampleRate,
    duration: copy.length / sampleRate,
    getChannelData: () => copy,
  };
}

/**
 * Deterministic offline formant/cadence preview synthesizer (for pipeline testing without 145MB download).
 */
function synthesizeLocalDspPreview({ text, referenceProfile = {}, seed = 42, sampleRate = 24000 }) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const wordCount = Math.max(1, words.length);
  const secPerWord = 0.34;
  const totalSec = Math.max(0.45, wordCount * secPerWord);
  const totalSamples = Math.floor(totalSec * sampleRate);
  const out = new Float32Array(totalSamples);

  const baseHz = referenceProfile.safeHz || 168;
  let rng = seed >>> 0 || 1337;
  const nextRand = () => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 0xffffffff;
  };

  let cursor = 0;
  for (let w = 0; w < wordCount; w++) {
    const wLen = Math.floor((0.26 + nextRand() * 0.14) * sampleRate);
    const gap = Math.floor(0.045 * sampleRate);
    const f0Base = baseHz * (0.94 + nextRand() * 0.14);
    for (let i = 0; i < wLen && cursor + i < totalSamples; i++) {
      const t = i / sampleRate;
      const env = Math.sin((i / wLen) * Math.PI);
      const f0 = f0Base * (1 + 0.04 * Math.sin(2 * Math.PI * 3.2 * t));
      const v =
        (Math.sin(2 * Math.PI * f0 * t) * 0.5 +
          Math.sin(2 * Math.PI * f0 * 2 * t) * 0.28 +
          Math.sin(2 * Math.PI * f0 * 3 * t) * 0.14) *
        env *
        0.48;
      out[cursor + i] = v;
    }
    cursor += wLen + gap;
  }

  const rawBuf = createBufferFromFloat32(out, sampleRate);
  return normalizeBufferLoudness(rawBuf, { targetLufs: -16.0, maxTruePeakDbtp: -1.0 });
}

/**
 * Local browser ONNX adapter using @huggingface/transformers dynamically (CDN/bundled).
 */
async function synthesizeLocalOnnx({ text, lang = 'id-ID', onProgress }) {
  if (!lang.toLowerCase().startsWith('id')) {
    throw new Error('Adapter lokal Xenova/mms-tts-ind hanya mendukung bahasa Indonesia (id-ID).');
  }
  if (!cachedOnnxPipeline) {
    onProgress?.({ stage: 'loading-model', pct: 5, message: 'Memuat runtime @huggingface/transformers...' });
    let transformers;
    try {
      const modName = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0';
      transformers = await import(/* @vite-ignore */ modName);
    } catch {
      throw new Error(
        'Gagal memuat @huggingface/transformers (butuh koneksi internet pertama kali untuk mengunduh model ~145 MB ke cache browser).'
      );
    }
    const { pipeline } = transformers;
    cachedOnnxPipeline = await pipeline('text-to-speech', 'Xenova/mms-tts-ind', {
      progress_callback: (info) => {
        if (info && typeof info.progress === 'number') {
          onProgress?.({
            stage: 'downloading',
            pct: Math.round(info.progress),
            message: `Mengunduh model lokal (${Math.round(info.progress)}%)...`,
          });
        }
      },
    });
  }

  onProgress?.({ stage: 'synthesizing', pct: 65, message: 'Mensintesis segmen secara lokal...' });
  const output = await cachedOnnxPipeline(text);
  const rawBuf = createBufferFromFloat32(output.audio, output.sampling_rate || 16000);
  return normalizeBufferLoudness(rawBuf, { targetLufs: -16.0, maxTruePeakDbtp: -1.0 });
}

/**
 * External user-configured TTS adapter (OpenAI-compatible / Custom zero-shot REST).
 */
async function synthesizeExternalProvider({ text, referenceAudio, lang = 'id-ID', seed = 42, providerConfig = {} }) {
  const providerId = providerConfig.providerId || 'custom';
  const apiKey = sessionKeys.get(providerId);
  const endpoint = providerConfig.endpoint?.trim();

  if (!endpoint) {
    throw new Error('Endpoint provider TTS belum diisi. Masukkan URL endpoint yang valid.');
  }
  if (!apiKey) {
    throw new Error('Kunci API provider belum dimasukkan di sesi ini.');
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
  };

  let response;
  if (providerConfig.mode === 'zero-shot-multipart' && referenceAudio) {
    const form = new FormData();
    form.append('text', text);
    form.append('language', lang);
    form.append('seed', String(seed));
    form.append('reference_audio', encodeWavPCM16(referenceAudio), 'reference.wav');
    response = await fetch(endpoint, { method: 'POST', headers, body: form });
  } else {
    headers['Content-Type'] = 'application/json';
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: providerConfig.model || 'tts-1',
        voice: providerConfig.voice || 'alloy',
        input: text,
        language: lang,
        seed,
        response_format: 'wav',
      }),
    });
  }

  if (!response.ok) {
    throw new Error(`Provider TTS mengembalikan galat HTTP ${response.status}. Periksa endpoint dan kunci API.`);
  }

  const bytes = await response.arrayBuffer();
  const decoded = await decodeBytesToAudioBuffer(bytes);
  return normalizeBufferLoudness(decoded, { targetLufs: -16.0, maxTruePeakDbtp: -1.0 });
}

/**
 * Unified synthesis entry point.
 */
export async function synthesize({
  text,
  referenceAudio = null,
  referenceProfile = {},
  lang = 'id-ID',
  seed = 42,
  adapterId = 'local-dsp-preview',
  providerConfig = {},
  onProgress = null,
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('Teks kosong tidak dapat disintesis.');
  }

  if (adapterId === 'local-onnx') {
    const audioBuffer = await synthesizeLocalOnnx({ text: cleanText, lang, onProgress });
    return {
      audioBuffer,
      sampleRate: audioBuffer.sampleRate,
      engine: 'local-onnx',
      modelId: 'Xenova/mms-tts-ind',
      isSimulation: false,
      seed,
    };
  }

  if (adapterId === 'external-provider') {
    const audioBuffer = await synthesizeExternalProvider({
      text: cleanText,
      referenceAudio,
      lang,
      seed,
      providerConfig,
    });
    return {
      audioBuffer,
      sampleRate: audioBuffer.sampleRate,
      engine: 'external-provider',
      modelId: providerConfig.model || 'external-custom',
      isSimulation: false,
      seed,
    };
  }

  // Default fallback: deterministic offline DSP cadence preview (explicitly marked simulation)
  const audioBuffer = synthesizeLocalDspPreview({
    text: cleanText,
    referenceProfile,
    seed,
  });
  return {
    audioBuffer,
    sampleRate: audioBuffer.sampleRate,
    engine: 'local-dsp-preview',
    modelId: 'delo-formant-sim-v1',
    isSimulation: true,
    seed,
  };
}
