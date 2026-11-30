/**
 * DeLo Production Auto-Edit Pipeline & Data-Driven Compositor (Bagian 2.3)
 *
 * Implements:
 * 1. Metadata rotation & Horizontal -> 9:16 smart subject reframing (or blurred backdrop)
 * 2. Word-boundary cutting (zero mid-word cuts) + silence/filler/stutter removal (restorable markers)
 * 3. Deterministic emphasis & keyword detection (RMS + pre-pause + TF-IDF stopwords)
 * 4. Alternating face-locked punch-in (100% -> 112-126%, upper-third eye lock)
 * 5. Two-mode captions + keyword cards strictly inside 9:16 Safe Zone with WCAG AA >= 4.5:1
 * 6. User B-roll matching by tag/filename (never fabricating fake images)
 * 7. Non-repeating transitions per preset (cut, zoom-blur, whip, flash, light-leak, glitch)
 * 8. Raw | Hasil side-by-side comparison mode
 */

import { detectSpeechSegments } from './audioEngine.js';
import {
  FONT_STACKS,
  computeContrastRatio,
  getEditPreset,
  getSafeZoneRect,
  parseHexRgb,
} from './editPresets.js';

const FILLER_WORDS = new Set(['eee', 'ee', 'emm', 'em', 'eh', 'ehh', 'anu', 'hmm', 'hm', 'umm', 'uh', 'uhh']);

const STOPWORDS_ID = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'dengan', 'pada', 'adalah', 'kita',
  'kami', 'saya', 'aku', 'kamu', 'anda', 'mereka', 'dia', 'ia', 'tidak', 'bukan', 'juga', 'atau',
  'akan', 'sudah', 'telah', 'bisa', 'dapat', 'harus', 'ada', 'karena', 'sebab', 'jika', 'kalau',
  'saat', 'ketika', 'dalam', 'atas', 'bawah', 'oleh', 'sebagai', 'seperti', 'agar', 'supaya',
  'bahwa', 'hanya', 'saja', 'lebih', 'sangat', 'sekali', 'pun', 'lah', 'kah', 'nya', 'di', 'para',
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have', 'has', 'to', 'of', 'in', 'a',
]);

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

function easeOutCubic(t) {
  return 1 - Math.pow(1 - clamp(t, 0, 1), 3);
}

/**
 * Sample RMS energy track at 50ms windows.
 */
export function computeRmsTrack(audioBuffer, winSec = 0.05) {
  if (!audioBuffer || !audioBuffer.length) return { rmsTrack: [], winSec };
  const data = audioBuffer.getChannelData(0);
  const sr = audioBuffer.sampleRate;
  const hop = Math.max(1, Math.floor(sr * winSec));
  const rmsTrack = [];
  for (let i = 0; i < data.length; i += hop) {
    const end = Math.min(data.length, i + hop);
    let sum = 0;
    for (let j = i; j < end; j++) sum += data[j] * data[j];
    rmsTrack.push(Math.sqrt(sum / Math.max(1, end - i)));
  }
  return { rmsTrack, winSec: hop / sr };
}

function getEnergyAt(rmsTrack, winSec, tSec) {
  if (!rmsTrack.length || winSec <= 0) return 0;
  const idx = clamp(Math.floor(tSec / winSec), 0, rmsTrack.length - 1);
  return rmsTrack[idx] || 0;
}

/**
 * Extract deterministic keyword scores using TF-IDF-like rarity + vocal energy + pre-pause.
 */
function scoreWordsForEmphasis(words, rmsTrack, winSec) {
  if (!words.length) return [];
  const freq = new Map();
  for (const w of words) {
    const k = String(w.word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (k) freq.set(k, (freq.get(k) || 0) + 1);
  }
  const meanRms = rmsTrack.length
    ? rmsTrack.reduce((a, b) => a + b, 0) / rmsTrack.length
    : 0.1;

  return words.map((w, idx) => {
    const clean = String(w.word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const isStop = !clean || clean.length < 4 || STOPWORDS_ID.has(clean);
    const mid = (w.start + w.end) * 0.5;
    const energy = getEnergyAt(rmsTrack, winSec, mid);
    const energyBoost = meanRms > 1e-4 ? clamp((energy / meanRms - 1.0) * 0.8, 0, 1.5) : 0;
    const prePause = idx > 0 ? Math.max(0, w.start - words[idx - 1].end) : 0.25;
    const pauseBoost = prePause >= 0.22 ? 0.65 : 0;
    const idfScore = isStop ? 0 : Math.log(1 + words.length / (freq.get(clean) || 1)) * 0.6;
    const numBoost = /\d/.test(w.word) ? 0.9 : 0;
    const totalScore = Number((idfScore + energyBoost + pauseBoost + numBoost).toFixed(3));

    return {
      ...w,
      clean,
      isKeyword: !isStop && totalScore >= 1.15,
      energyDbDelta: meanRms > 1e-4 && energy > 1e-5 ? Number((20 * Math.log10(energy / meanRms)).toFixed(1)) : 0,
      prePause: Number(prePause.toFixed(2)),
      score: totalScore,
    };
  });
}

/**
 * Map a source timestamp to timeline timestamp given active clips.
 */
export function sourceToTimelineTime(clips, srcTime) {
  let cursor = 0;
  for (const c of clips) {
    if (!c.active) continue;
    const speed = c.speed || 1;
    if (srcTime >= c.start && srcTime <= c.end) {
      return Number((cursor + (srcTime - c.start) / speed).toFixed(3));
    }
    cursor += (c.end - c.start) / speed;
  }
  return Number(cursor.toFixed(3));
}

/**
 * Map a timeline timestamp to { clip, clipIndex, sourceTime, clipLocalTime, clipDuration }.
 */
export function timelineToSourceTime(clips, timelineSec) {
  const activeClips = clips.filter((c) => c.active);
  if (!activeClips.length) return null;
  let cursor = 0;
  for (let i = 0; i < activeClips.length; i++) {
    const c = activeClips[i];
    const speed = c.speed || 1;
    const dur = Math.max(0.05, (c.end - c.start) / speed);
    if (timelineSec <= cursor + dur || i === activeClips.length - 1) {
      const local = clamp(timelineSec - cursor, 0, dur);
      return {
        clip: c,
        clipIndex: i,
        sourceTime: Number((c.start + local * speed).toFixed(4)),
        clipLocalTime: local,
        clipDuration: dur,
      };
    }
    cursor += dur;
  }
  return null;
}

export function getTimelineDuration(clips) {
  return Number(
    clips
      .filter((c) => c.active)
      .reduce((acc, c) => acc + Math.max(0.05, (c.end - c.start) / (c.speed || 1)), 0)
      .toFixed(3)
  );
}

/**
 * Build complete deterministic Auto-Edit plan (clips, restorable cuts, decisions, captions, transitions).
 */
export function buildAutoEditPlan({
  duration = 0,
  audioBuffer = null,
  words = [],
  presetId = 'podcast-kinetik',
  tightness = 0.35, // 0 = Ketat, 1 = Santai
  brollAssets = [],
  aspect = '9:16',
  videoMeta = { width: 1080, height: 1920, rotationDeg: 0 },
  customOptions = {},
} = {}) {
  const preset = getEditPreset(presetId);
  const t = clamp(tightness, 0, 1);

  const [minShot, maxShot] = preset.shotRangeSec;
  const targetShotSec = Number((minShot + (maxShot - minShot) * t).toFixed(2));
  const breathPadMs = customOptions.breathPadMs ?? Math.round(preset.breathPadMs * (0.75 + t * 0.5));
  const jlCutMs = customOptions.jlCutMs ?? preset.jlCutMs;
  const maxSilenceSec = customOptions.maxSilenceSec ?? (preset.preservePauses ? preset.maxSilenceSec : Math.min(0.46, 0.32 + t * 0.14));

  const { rmsTrack, winSec } = computeRmsTrack(audioBuffer, 0.05);
  const totalDur = duration || audioBuffer?.duration || 0;

  const clips = [];
  const decisions = [];
  let decCounter = 1;

  // --------------------------------------------------------------------------
  // STEP A: Build active clips + restorable cut decisions
  // --------------------------------------------------------------------------
  const cleanWords = [];
  if (words && words.length > 0) {
    // Filter filler & stutter words (logged as restorable cut-filler decisions)
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const norm = String(w.word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const prevNorm = i > 0 ? String(words[i - 1].word || '').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
      const isFiller = FILLER_WORDS.has(norm);
      const isStutter = norm.length > 0 && norm === prevNorm && w.start - words[i - 1].end < 0.35;

      if (isFiller || isStutter) {
        decisions.push({
          id: `dec-${decCounter++}`,
          type: 'cut-filler',
          start: w.start,
          end: w.end,
          timelineStart: w.start,
          label: isFiller ? `Filler "${w.word}"` : `Gagap "${w.word}"`,
          reason: isFiller ? `kata pengisi "${w.word}" dibuang` : `pengulangan kata "${w.word}" dibuang`,
          active: true,
        });
      } else {
        cleanWords.push(w);
      }
    }

    // Group cleanWords into clips splitting on silences > maxSilenceSec OR targetShotSec at word boundaries
    const padSec = breathPadMs / 1000;
    let groupStart = Math.max(0, cleanWords[0].start - padSec);
    let groupWords = [cleanWords[0]];

    const pushWordGroup = (gStart, gEnd) => {
      clips.push({
        id: `clip-${clips.length + 1}`,
        label: `SHOT ${String(clips.length + 1).padStart(2, '0')}`,
        start: Number(gStart.toFixed(3)),
        end: Number(Math.min(totalDur, gEnd).toFixed(3)),
        active: true,
        speed: 1.0,
        shotIndex: clips.length,
        punchScale: 1.0,
      });
    };

    for (let i = 1; i < cleanWords.length; i++) {
      const prev = cleanWords[i - 1];
      const cur = cleanWords[i];
      const gap = cur.start - prev.end;
      const curGroupDur = prev.end - groupStart;

      if (gap > maxSilenceSec) {
        // Cut dead air strictly at word boundary with safe breath pad that never touches cur.start
        const safeEnd = Math.min(prev.end + padSec, (prev.end + cur.start) * 0.5);
        pushWordGroup(groupStart, safeEnd);

        const prevRawEnd = Math.max(
          safeEnd,
          ...words.filter((rw) => rw.end <= cur.start + 0.005).map((rw) => rw.end)
        );
        const nextStart = Math.max(cur.start - padSec, prevRawEnd);
        if (nextStart - safeEnd > 0.05) {
          decisions.push({
            id: `dec-${decCounter++}`,
            type: 'cut-silence',
            start: Number(safeEnd.toFixed(3)),
            end: Number(nextStart.toFixed(3)),
            timelineStart: getTimelineDuration(clips),
            label: `Jeda ${gap.toFixed(2)} dtk`,
            reason: `jeda ${gap.toFixed(2).replace('.', ',')} dtk dibuang`,
            active: true,
          });
        }
        groupStart = nextStart;
        groupWords = [cur];
      } else if (curGroupDur >= targetShotSec && gap >= 0.02) {
        // Split at exact midpoint between words (zero mid-word cut!) to hit preset shot rhythm
        const boundary = Number(((prev.end + cur.start) * 0.5).toFixed(3));
        pushWordGroup(groupStart, boundary);
        groupStart = boundary;
        groupWords = [cur];
      } else {
        groupWords.push(cur);
      }
    }
    const lastW = groupWords[groupWords.length - 1];
    pushWordGroup(groupStart, Math.min(totalDur, lastW.end + padSec));
  } else if (audioBuffer) {
    // No word transcript -> use speech segment detection if audio has speech, else visual shot rhythm
    const speech = detectSpeechSegments(audioBuffer, {
      minSpeechMs: 220,
      minSilenceMs: Math.round(maxSilenceSec * 1000),
    });

    if (speech.segments.length > 0 && speech.totalSpeechSec > 0.4) {
      const padSec = breathPadMs / 1000;
      for (let i = 0; i < speech.segments.length; i++) {
        const s = speech.segments[i];
        const sStart = Math.max(0, s.start - padSec);
        const sEnd = Math.min(totalDur, s.end + padSec);
        if (i > 0) {
          const prevEnd = clips[clips.length - 1]?.end || 0;
          const gap = sStart - prevEnd;
          if (gap > 0.1) {
            decisions.push({
              id: `dec-${decCounter++}`,
              type: 'cut-silence',
              start: Number(prevEnd.toFixed(3)),
              end: Number(sStart.toFixed(3)),
              timelineStart: getTimelineDuration(clips),
              label: `Jeda ${gap.toFixed(2)} dtk`,
              reason: `jeda ${gap.toFixed(2).replace('.', ',')} dtk dibuang`,
              active: true,
            });
          }
        }
        // Subdivide long speech segment cleanly to stay within preset shot duration range
        const segDur = sEnd - sStart;
        const subCount = Math.max(1, Math.round(segDur / targetShotSec));
        const subLen = segDur / subCount;
        for (let k = 0; k < subCount; k++) {
          const cStart = sStart + k * subLen;
          const cEnd = k === subCount - 1 ? sEnd : sStart + (k + 1) * subLen;
          clips.push({
            id: `clip-${clips.length + 1}`,
            label: `SHOT ${String(clips.length + 1).padStart(2, '0')}`,
            start: Number(cStart.toFixed(3)),
            end: Number(cEnd.toFixed(3)),
            active: true,
            speed: 1.0,
            shotIndex: clips.length,
            punchScale: 1.0,
          });
        }
      }
    } else if (totalDur > 0) {
      // Silent / B-roll / Anime / Sinematik visual clip -> cut cleanly to preset shot duration
      const count = Math.max(1, Math.round(totalDur / targetShotSec));
      const step = totalDur / count;
      for (let i = 0; i < count; i++) {
        clips.push({
          id: `clip-${i + 1}`,
          label: `SHOT ${String(i + 1).padStart(2, '0')}`,
          start: Number((i * step).toFixed(3)),
          end: Number((i === count - 1 ? totalDur : (i + 1) * step).toFixed(3)),
          active: true,
          speed: 1.0,
          shotIndex: i,
          punchScale: 1.0,
        });
      }
    }
  } else if (totalDur > 0) {
    const count = Math.max(1, Math.round(totalDur / targetShotSec));
    const step = totalDur / count;
    for (let i = 0; i < count; i++) {
      clips.push({
        id: `clip-${i + 1}`,
        label: `SHOT ${String(i + 1).padStart(2, '0')}`,
        start: Number((i * step).toFixed(3)),
        end: Number((i === count - 1 ? totalDur : (i + 1) * step).toFixed(3)),
        active: true,
        speed: 1.0,
        shotIndex: i,
        punchScale: 1.0,
      });
    }
  }

  // --------------------------------------------------------------------------
  // STEP B: Map word timestamps into timeline space & detect emphasis/keywords
  // --------------------------------------------------------------------------
  const timelineWords = [];
  for (const w of cleanWords) {
    const owner = clips.find((c) => c.active && w.start >= c.start - 0.05 && w.end <= c.end + 0.05);
    if (!owner) continue;
    const tlStart = sourceToTimelineTime(clips, Math.max(owner.start, w.start));
    const tlEnd = sourceToTimelineTime(clips, Math.min(owner.end, w.end));
    if (tlEnd > tlStart) {
      timelineWords.push({ ...w, timelineStart: tlStart, timelineEnd: tlEnd });
    }
  }
  const scoredWords = scoreWordsForEmphasis(timelineWords, rmsTrack, winSec);

  // --------------------------------------------------------------------------
  // STEP C: Assign Punch-In, Keyword Cards / User B-Roll & Non-Repeating Transitions
  // Strictly enforce: MAX 1 primary effect per >= 3.0 seconds!
  // --------------------------------------------------------------------------
  const minEffectGap = Math.max(3.0, preset.maxEffectIntervalSec || 3.0);
  let lastPrimaryEffectT = -99;
  let lastNonCutTransition = '';
  const nonCutTransitions = preset.transitions.filter((tr) => tr !== 'cut');

  // 1. Transitions between clips (never repeating same transition twice in a row)
  let tlCursor = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const dur = (c.end - c.start) / (c.speed || 1);
    c.timelineStart = Number(tlCursor.toFixed(3));
    c.timelineEnd = Number((tlCursor + dur).toFixed(3));

    if (i > 0 && nonCutTransitions.length > 0 && (i % 2 === 1 || preset.id === 'anime-cepat')) {
      const candidates = nonCutTransitions.filter((tr) => tr !== lastNonCutTransition);
      const chosen = candidates.length
        ? candidates[i % candidates.length]
        : nonCutTransitions[0];
      lastNonCutTransition = chosen;

      decisions.push({
        id: `dec-${decCounter++}`,
        type: 'transition',
        transition: chosen,
        start: c.start,
        end: Number((c.start + 0.18).toFixed(3)),
        timelineStart: c.timelineStart,
        timelineEnd: Number((c.timelineStart + 0.18).toFixed(3)),
        sfxType: preset.sfx.transitionType,
        label: `Transisi ${chosen}`,
        reason: `transisi ritme shot (${preset.name})`,
        active: true,
      });
    }

    // Alternating Punch-In (capped by 3s primary effect spacing)
    if (preset.zoom.enabled && i % 2 === 1 && c.timelineStart - lastPrimaryEffectT >= minEffectGap) {
      const punchVal = Number((preset.zoom.min + (preset.zoom.max - preset.zoom.min) * (1 - t * 0.4)).toFixed(2));
      c.punchScale = punchVal;
      lastPrimaryEffectT = c.timelineStart;
      decisions.push({
        id: `dec-${decCounter++}`,
        type: 'punch-in',
        scale: punchVal,
        start: c.start,
        end: c.end,
        timelineStart: c.timelineStart,
        timelineEnd: c.timelineEnd,
        label: `Punch-in ${Math.round(punchVal * 100)}%`,
        reason: preset.zoom.mode === 'slow-push' ? 'push-in sinematik halus' : 'penekanan visual bergantian',
        active: true,
      });
    }

    tlCursor += dur;
  }

  // 2. Keyword Cards / User B-Roll triggered by deterministic emphasis score
  const overlays = [];
  if (preset.keywordCard && scoredWords.length > 0) {
    const candidates = scoredWords.filter((w) => w.isKeyword).sort((a, b) => a.timelineStart - b.timelineStart);
    for (const kw of candidates) {
      if (kw.timelineStart - lastPrimaryEffectT < minEffectGap) continue;
      lastPrimaryEffectT = kw.timelineStart;

      // Check if user uploaded a B-roll image/video matching keyword
      const matchedBroll = (brollAssets || []).find((asset) => {
        const hay = `${asset.name || ''} ${(asset.tags || []).join(' ')}`.toLowerCase();
        return kw.clean.length >= 3 && hay.includes(kw.clean);
      });

      const cardDur = Math.min(1.15, Math.max(0.65, kw.timelineEnd - kw.timelineStart + 0.35));
      const tlEnd = Number(Math.min(tlCursor, kw.timelineStart + cardDur).toFixed(3));

      if (matchedBroll) {
        decisions.push({
          id: `dec-${decCounter++}`,
          type: 'broll',
          assetId: matchedBroll.id,
          asset: matchedBroll,
          text: kw.word.toUpperCase(),
          start: kw.start,
          end: kw.end,
          timelineStart: kw.timelineStart,
          timelineEnd: tlEnd,
          label: `B-Roll: ${matchedBroll.name}`,
          reason: `cocok dengan kata kunci "${kw.word}"`,
          active: true,
        });
      } else {
        const cardOverlay = {
          id: `ov-${overlays.length + 1}`,
          text: kw.word.toUpperCase(),
          subtext: preset.statementBadge ? 'STATEMENT' : preset.name.toUpperCase(),
          start: kw.timelineStart,
          end: tlEnd,
          position: 'center',
          style: 'keyword-card',
          useAltPalette: overlays.length % 2 === 1,
        };
        overlays.push(cardOverlay);
        decisions.push({
          id: `dec-${decCounter++}`,
          type: 'keyword-card',
          overlayId: cardOverlay.id,
          text: cardOverlay.text,
          start: kw.start,
          end: kw.end,
          timelineStart: kw.timelineStart,
          timelineEnd: tlEnd,
          sfxType: preset.sfx.keywordType,
          label: `Kartu: ${cardOverlay.text}`,
          reason:
            kw.energyDbDelta > 2
              ? `kata kunci & penekanan (+${kw.energyDbDelta} dB)`
              : `kata kunci utama ("${kw.word}")`,
          active: true,
        });
      }
    }
  }

  decisions.sort((a, b) => (a.timelineStart ?? 0) - (b.timelineStart ?? 0));

  const timelineDuration = getTimelineDuration(clips);
  const avgShotSec = clips.length ? Number((timelineDuration / clips.length).toFixed(2)) : 0;

  return {
    presetId: preset.id,
    preset,
    aspect,
    tightness: t,
    sourceDuration: Number(totalDur.toFixed(3)),
    timelineDuration,
    avgShotSec,
    breathPadMs,
    jlCutMs,
    maxSilenceSec,
    videoMeta,
    clips,
    decisions,
    overlays,
    timelineWords: scoredWords,
    rmsTrack,
    winSec,
  };
}

/**
 * Lightweight upper-third subject/face center estimator for horizontal -> 9:16 reframing.
 * Returns normalized { cx, cy } in [0.25..0.75, 0.25..0.55].
 */
let probeCanvas = null;
export function estimateSubjectCenter(video) {
  if (!video || video.readyState < 2 || !video.videoWidth || typeof document === 'undefined') {
    return { cx: 0.5, cy: 0.35 };
  }
  if (!probeCanvas) {
    probeCanvas = document.createElement('canvas');
    probeCanvas.width = 48;
    probeCanvas.height = 27;
  }
  const pctx = probeCanvas.getContext('2d', { willReadFrequently: true });
  pctx.drawImage(video, 0, 0, 48, 27);
  const img = pctx.getImageData(0, 0, 48, 27).data;

  let wSum = 0;
  let xSum = 0;
  let ySum = 0;
  for (let y = 2; y < 20; y++) {
    for (let x = 4; x < 44; x++) {
      const idx = (y * 48 + x) * 4;
      const r = img[idx];
      const g = img[idx + 1];
      const b = img[idx + 2];
      // Favor skin-tone + foreground luminance contrast in upper 70% of frame
      const isSkin = r > 85 && g > 40 && b > 20 && r > g && r > b && Math.abs(r - g) > 12;
      const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const weight = (isSkin ? 3.5 : 0.4) * (lum > 0.18 && lum < 0.92 ? 1.0 : 0.2);
      wSum += weight;
      xSum += (x / 48) * weight;
      ySum += (y / 27) * weight;
    }
  }
  if (wSum < 1) return { cx: 0.5, cy: 0.35 };
  return {
    cx: clamp(xSum / wSum, 0.28, 0.72),
    cy: clamp(ySum / wSum, 0.25, 0.48),
  };
}

let cachedGrain = null;
function getGrainTile() {
  if (cachedGrain) return cachedGrain;
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(128, 128) : document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const gctx = c.getContext('2d');
  const img = gctx.createImageData(128, 128);
  let seed = 918273;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const v = (seed >>> 24) & 255;
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 32;
  }
  gctx.putImageData(img, 0, 0);
  cachedGrain = c;
  return cachedGrain;
}

/**
 * Draw video source with rotation metadata + horizontal-to-9:16 smart reframe (or blur backdrop) + face-locked zoom.
 */
function drawVideoLayer({ ctx, video, width, height, zoom = 1.0, subject = { cx: 0.5, cy: 0.35 }, rotationDeg = 0, reframeMode = 'smart-face' }) {
  if (!video || video.readyState < 2 || !video.videoWidth) return;
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const isRotated = rotationDeg === 90 || rotationDeg === 270;
  const effW = isRotated ? vh : vw;
  const effH = isRotated ? vw : vh;

  ctx.save();

  if (reframeMode === 'blur-bg' && effW / effH > width / height + 0.15) {
    // Optional blurred background + centered letterbox
    ctx.save();
    ctx.filter = 'blur(22px) brightness(0.55)';
    const coverScale = Math.max(width / effW, height / effH) * 1.1;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((rotationDeg * Math.PI) / 180);
    ctx.drawImage(video, (-vw * coverScale) / 2, (-vh * coverScale) / 2, vw * coverScale, vh * coverScale);
    ctx.restore();

    const fitScale = Math.min(width / effW, height / effH) * zoom;
    ctx.translate(width / 2, height / 2);
    ctx.rotate((rotationDeg * Math.PI) / 180);
    ctx.drawImage(video, (-vw * fitScale) / 2, (-vh * fitScale) / 2, vw * fitScale, vh * fitScale);
    ctx.restore();
    return;
  }

  // Default: Smart subject-tracking cover reframe with upper-third eye lock
  const coverScale = Math.max(width / effW, height / effH) * zoom;
  const drawW = effW * coverScale;
  const drawH = effH * coverScale;
  const maxPanX = Math.max(0, (drawW - width) / 2);
  const maxPanY = Math.max(0, (drawH - height) / 2);

  // Keep subject horizontally centered and eyes in upper third (~0.33h) without ever cropping head
  const panX = clamp((0.5 - subject.cx) * drawW, -maxPanX, maxPanX);
  const panY = clamp((0.33 - subject.cy) * drawH, -maxPanY, maxPanY);

  ctx.translate(width / 2 + panX, height / 2 + panY);
  if (rotationDeg) ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.drawImage(video, (-vw * coverScale) / 2, (-vh * coverScale) / 2, vw * coverScale, vh * coverScale);
  ctx.restore();
}

/**
 * Render a single production frame strictly driven by preset data + active decisions.
 * Also supports Raw | Hasil side-by-side preview mode (`splitCompare: true`).
 */
export function renderProductionFrame({
  ctx,
  video,
  width,
  height,
  plan,
  timelineTime = 0,
  gradeOverride = null,
  aspect = '9:16',
  reframeMode = 'smart-face',
  splitCompare = false,
  subjectCenter = { cx: 0.5, cy: 0.35 },
  showSafeZoneGuides = false,
}) {
  const preset = plan?.preset || getEditPreset('podcast-kinetik');
  const grade = { ...preset.grade, ...(gradeOverride || {}) };
  const rotationDeg = plan?.videoMeta?.rotationDeg || 0;
  const safeZone = getSafeZoneRect(width, height, aspect);

  ctx.save();
  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(0, 0, width, height);

  if (splitCompare) {
    // LEFT HALF: RAW (ungraded, no punch-in, no captions)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width / 2, height);
    ctx.clip();
    drawVideoLayer({ ctx, video, width, height, zoom: 1.0, subject: { cx: 0.5, cy: 0.35 }, rotationDeg, reframeMode });
    ctx.fillStyle = 'rgba(11, 12, 14, 0.85)';
    ctx.fillRect(14, 14, 72, 26);
    ctx.fillStyle = '#fdf5ee';
    ctx.font = `600 12px ${FONT_STACKS.mono}`;
    ctx.fillText('RAW', 34, 31);
    ctx.restore();

    // RIGHT HALF: HASIL (full production pipeline)
    ctx.save();
    ctx.beginPath();
    ctx.rect(width / 2, 0, width / 2, height);
    ctx.clip();
  }

  // 1. Compute active zoom (slow-push or alternating punch-in with ease-out)
  let activeZoom = grade.zoom || 1.0;
  const activeClipInfo = plan?.clips?.length ? timelineToSourceTime(plan.clips, timelineTime) : null;
  if (activeClipInfo && preset.zoom.enabled) {
    const clip = activeClipInfo.clip;
    const progress = activeClipInfo.clipLocalTime / Math.max(0.05, activeClipInfo.clipDuration);
    if (preset.zoom.mode === 'slow-push') {
      activeZoom *= preset.zoom.min + (preset.zoom.max - preset.zoom.min) * progress;
    } else if (clip.punchScale && clip.punchScale > 1.01) {
      const punchEase = easeOutCubic(Math.min(1, activeClipInfo.clipLocalTime / 0.22));
      activeZoom *= 1.0 + (clip.punchScale - 1.0) * punchEase;
    }
  }

  // 2. Check active transition at this frame (0.18s window)
  const activeTransition = (plan?.decisions || []).find(
    (d) => d.active && d.type === 'transition' && timelineTime >= d.timelineStart && timelineTime <= d.timelineEnd
  );
  let transProgress = 0;
  if (activeTransition) {
    transProgress = clamp(
      (timelineTime - activeTransition.timelineStart) / Math.max(0.05, activeTransition.timelineEnd - activeTransition.timelineStart),
      0,
      1
    );
    if (activeTransition.transition === 'zoom-blur') {
      activeZoom *= 1.0 + Math.sin(transProgress * Math.PI) * 0.14;
    }
  }

  // 3. Apply color grade via Canvas filter
  const sat = grade.monochrome ? 0 : grade.saturation;
  const sepia = clamp((grade.sepia || 0) + (grade.temperature > 0 ? grade.temperature * 0.006 : 0), 0, 0.65);
  const hue = grade.temperature < 0 ? grade.temperature * 0.45 : 0;
  const blurPx = activeTransition?.transition === 'zoom-blur' ? Math.sin(transProgress * Math.PI) * 4.5 : 0;
  ctx.filter = `brightness(${grade.exposure}%) contrast(${grade.contrast}%) saturate(${sat}%) sepia(${sepia}) hue-rotate(${hue}deg)${blurPx > 0.2 ? ` blur(${blurPx.toFixed(1)}px)` : ''}`;

  if (activeTransition?.transition === 'whip') {
    const shift = Math.sin(transProgress * Math.PI) * width * 0.08;
    ctx.save();
    ctx.translate(shift, 0);
    drawVideoLayer({ ctx, video, width, height, zoom: activeZoom, subject: subjectCenter, rotationDeg, reframeMode });
    ctx.restore();
  } else {
    drawVideoLayer({ ctx, video, width, height, zoom: activeZoom, subject: subjectCenter, rotationDeg, reframeMode });
  }
  ctx.filter = 'none';

  // 4. Transition overlays (flash, light-leak, glitch 3-6 frames)
  if (activeTransition) {
    const env = Math.sin(transProgress * Math.PI);
    if (activeTransition.transition === 'flash') {
      ctx.fillStyle = `rgba(255, 255, 255, ${(env * 0.55).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    } else if (activeTransition.transition === 'light-leak') {
      const grad = ctx.createLinearGradient(0, 0, width, height * 0.6);
      grad.addColorStop(0, `rgba(255, 165, 85, ${(env * 0.42).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(255, 102, 51, ${(env * 0.22).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 165, 85, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    } else if (activeTransition.transition === 'glitch') {
      const sliceH = Math.max(10, Math.round(height * 0.06));
      for (let s = 0; s < 3; s++) {
        const sy = Math.round(((s * 0.31 + transProgress) % 0.85) * height);
        ctx.fillStyle = s % 2 === 0 ? 'rgba(0, 230, 255, 0.24)' : 'rgba(255, 40, 95, 0.24)';
        ctx.fillRect(0, sy, width, sliceH);
      }
    }
  }

  // 5. Halation / Bloom & Lens Flare (e.g., Anime Cepat / Sinematik)
  if (grade.halation > 2) {
    const a = (grade.halation / 100) * 0.22;
    const halo = ctx.createRadialGradient(width * 0.5, height * 0.34, 8, width * 0.5, height * 0.34, width * 0.72);
    halo.addColorStop(0, `rgba(255, 196, 150, ${a.toFixed(3)})`);
    halo.addColorStop(1, 'rgba(255, 140, 90, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
  }
  if (grade.flare > 5) {
    const fa = (grade.flare / 100) * 0.22;
    const flare = ctx.createLinearGradient(0, height * 0.2, width, height * 0.32);
    flare.addColorStop(0, 'rgba(255, 220, 140, 0)');
    flare.addColorStop(0.5, `rgba(255, 235, 175, ${fa.toFixed(3)})`);
    flare.addColorStop(1, 'rgba(255, 220, 140, 0)');
    ctx.fillStyle = flare;
    ctx.fillRect(0, height * 0.16, width, height * 0.2);
  }

  // 6. Vignette
  if (grade.vignette > 2) {
    const va = (grade.vignette / 100) * 0.7;
    const vig = ctx.createRadialGradient(width / 2, height / 2, width * 0.24, width / 2, height / 2, width * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${va.toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
  }

  // 7. Film Grain
  if (grade.grain > 2) {
    const tile = getGrainTile();
    const ox = Math.floor((timelineTime * 67) % 48);
    const oy = Math.floor((timelineTime * 43) % 48);
    ctx.globalAlpha = (grade.grain / 100) * 0.55;
    for (let x = -ox; x < width; x += tile.width) {
      for (let y = -oy; y < height; y += tile.height) {
        ctx.drawImage(tile, x, y);
      }
    }
    ctx.globalAlpha = 1;
  }

  // 8. User-Uploaded B-Roll Overlay (only when matched to keyword; never invented)
  const activeBroll = (plan?.decisions || []).find(
    (d) => d.active && d.type === 'broll' && d.asset?.element && timelineTime >= d.timelineStart && timelineTime <= d.timelineEnd
  );
  if (activeBroll?.asset?.element) {
    const imgW = Math.round(safeZone.w * 0.86);
    const imgH = Math.round(imgW * 0.58);
    const bx = safeZone.x + Math.round((safeZone.w - imgW) / 2);
    const by = safeZone.y + 18;
    ctx.fillStyle = '#0d0d0d';
    ctx.fillRect(bx - 4, by - 4, imgW + 8, imgH + 8);
    ctx.drawImage(activeBroll.asset.element, bx, by, imgW, imgH);
  }

  // 9. Keyword Card / Statement Card (strictly inside safeZone, WCAG AA >= 4.5:1)
  const activeCard = (plan?.overlays || []).find(
    (ov) => ov.style === 'keyword-card' && timelineTime >= ov.start && timelineTime <= ov.end && ov.text.trim()
  );
  if (activeCard) {
    const bgHex = activeCard.useAltPalette ? preset.palette.cardAltBg : preset.palette.cardBg;
    const fgHex = activeCard.useAltPalette ? preset.palette.cardAltFg : preset.palette.cardFg;
    const ratio = computeContrastRatio(parseHexRgb(fgHex), parseHexRgb(bgHex));
    const safeFg = ratio >= 4.5 ? fgHex : '#ffffff';
    const safeBg = ratio >= 4.5 ? bgHex : '#0d0d0d';

    const cardW = Math.min(safeZone.w, Math.round(width * 0.82));
    const cardH = Math.round(height * 0.16);
    const cx = safeZone.x + Math.round((safeZone.w - cardW) / 2);
    const cy = safeZone.y + Math.round((safeZone.h - cardH) * 0.45);

    ctx.fillStyle = safeBg;
    ctx.fillRect(cx, cy, cardW, cardH);
    ctx.fillStyle = preset.palette.accentBar;
    ctx.fillRect(cx, cy, 6, cardH);

    if (activeCard.subtext) {
      ctx.fillStyle = safeFg;
      ctx.font = `600 ${Math.max(12, Math.round(width * 0.022))}px ${preset.typography.mono}`;
      ctx.textAlign = 'center';
      ctx.fillText(activeCard.subtext, cx + cardW / 2, cy + Math.round(cardH * 0.34));
    }

    ctx.fillStyle = safeFg;
    const titleSize = Math.max(24, Math.round(width * 0.068));
    ctx.font = `800 ${titleSize}px ${preset.typography.primary}`;
    ctx.textAlign = 'center';
    ctx.fillText(activeCard.text.slice(0, 22), cx + cardW / 2, cy + Math.round(cardH * 0.72), cardW - 32);
    ctx.textAlign = 'left';
  }

  // 10. Captions (Mode A: Bottom 1-2 line highlighted word | Mode B: Kinetic center mixed serif+sans)
  const words = plan?.timelineWords || [];
  if (preset.captionMode !== 'none' && words.length > 0 && !activeCard) {
    const curIdx = words.findIndex((w) => timelineTime >= w.timelineStart && timelineTime <= w.timelineEnd + 0.08);
    if (curIdx !== -1) {
      if (preset.captionMode === 'kinetic-center') {
        const w = words[curIdx];
        const useSerif = curIdx % 2 === 1;
        const fSize = Math.max(30, Math.round(width * 0.082));
        const plateH = Math.round(fSize * 1.55);
        const plateW = Math.min(safeZone.w, Math.round(width * 0.8));
        const px = safeZone.x + Math.round((safeZone.w - plateW) / 2);
        const py = safeZone.y + Math.round((safeZone.h - plateH) * 0.5);

        ctx.fillStyle = preset.palette.captionBg;
        ctx.fillRect(px, py, plateW, plateH);
        ctx.fillStyle = curIdx % 3 === 0 ? preset.palette.captionHighlight : preset.palette.captionFg;
        ctx.font = useSerif
          ? `italic 400 ${fSize}px ${preset.typography.accent}`
          : `800 ${fSize}px ${preset.typography.primary}`;
        ctx.textAlign = 'center';
        ctx.fillText(w.word.toUpperCase(), px + plateW / 2, py + Math.round(plateH * 0.68), plateW - 24);
        ctx.textAlign = 'left';
      } else {
        // Bottom 1-2 line caption strictly inside safeZone (never entering bottom 22% TikTok UI bar)
        const groupSize = 4;
        const gStart = Math.floor(curIdx / groupSize) * groupSize;
        const lineWords = words.slice(gStart, gStart + groupSize);
        const fSize = Math.max(18, Math.round(width * 0.042));
        const plateH = Math.round(fSize * 1.9);
        const plateW = safeZone.w;
        const px = safeZone.x;
        const py = safeZone.bottom - plateH - 8;

        ctx.fillStyle = preset.palette.captionBg;
        ctx.fillRect(px, py, plateW, plateH);

        ctx.font = `700 ${fSize}px ${FONT_STACKS.body}`;
        const widths = lineWords.map((w) => ctx.measureText(`${w.word} `).width);
        const totalW = widths.reduce((a, b) => a + b, 0);
        let drawX = px + Math.max(12, (plateW - totalW) / 2);
        const drawY = py + Math.round(plateH * 0.65);

        lineWords.forEach((w, idx) => {
          const isCur = gStart + idx === curIdx;
          ctx.fillStyle = isCur ? preset.palette.captionHighlight : preset.palette.captionFg;
          ctx.fillText(w.word, drawX, drawY);
          drawX += widths[idx];
        });
      }
    }
  }

  // Optional Safe Zone Guide overlay
  if (showSafeZoneGuides) {
    ctx.strokeStyle = 'rgba(198, 244, 50, 0.65)';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(safeZone.x, safeZone.y, safeZone.w, safeZone.h);
    ctx.setLineDash([]);
  }

  if (splitCompare) {
    ctx.fillStyle = 'rgba(11, 12, 14, 0.85)';
    ctx.fillRect(width - 96, 14, 82, 26);
    ctx.fillStyle = '#c6f432';
    ctx.font = `600 12px ${FONT_STACKS.mono}`;
    ctx.fillText('HASIL', width - 74, 31);
    ctx.restore();

    // Center divider line
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(width / 2 - 1, 0, 2, height);
  }

  ctx.restore();
}
