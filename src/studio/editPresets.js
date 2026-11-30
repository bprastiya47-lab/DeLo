/**
 * DeLo Production Auto-Edit Presets (Bagian 2.2)
 * Single declarative data source derived from references R1–R7.
 * Zero scattered theme if-else branches.
 */

export const SAFE_ZONE_9_16 = {
  top: 0.12,    // 12% top clear (TikTok/Reels search & status)
  bottom: 0.22, // 22% bottom clear (caption/username/audio bar)
  right: 0.12,  // 12% right clear (like/comment/share buttons)
  left: 0.05,   // 5% left breathing margin
};

export const FONT_STACKS = {
  serif: '"Instrument Serif", Georgia, serif',
  sansBold: '"Syne", "Plus Jakarta Sans", sans-serif',
  body: '"Plus Jakarta Sans", sans-serif',
  script: '"Caveat", cursive',
  mono: '"DM Mono", monospace',
};

export const PRODUCTION_ASPECTS = {
  '9:16': { preview: { w: 540, h: 960 }, export: { w: 1080, h: 1920 } },
  '1:1': { preview: { w: 640, h: 640 }, export: { w: 1080, h: 1080 } },
  '16:9': { preview: { w: 960, h: 540 }, export: { w: 1920, h: 1080 } },
};

export const EDIT_PRESETS = [
  {
    id: 'podcast-kinetik',
    name: 'Podcast Kinetik',
    refCode: 'R1 · R2 · R3',
    description: 'Jump cut ketat, punch-in bergantian, kartu kata kunci layar penuh, dan caption sorot kata.',
    shotRangeSec: [1.5, 3.0],
    defaultShotSec: 2.1,
    preservePauses: false,
    maxSilenceSec: 0.45,
    breathPadMs: 120,
    jlCutMs: 90,
    maxEffectIntervalSec: 3.0,
    zoom: {
      enabled: true,
      mode: 'alternate-punch',
      min: 1.0,
      max: 1.24,
      faceLockUpperThird: true,
    },
    captionMode: 'bottom-highlight',
    keywordCard: true,
    statementBadge: true,
    typography: {
      primary: FONT_STACKS.sansBold,
      accent: FONT_STACKS.serif,
      script: FONT_STACKS.script,
      mono: FONT_STACKS.mono,
    },
    palette: {
      cardBg: '#121315',
      cardAltBg: '#f4c430',
      cardFg: '#fdf5ee',
      cardAltFg: '#0d0d0d',
      captionBg: 'rgba(12, 13, 15, 0.84)',
      captionFg: '#fdf5ee',
      captionHighlight: '#f4c430',
      accentBar: '#c82333',
    },
    grade: {
      exposure: 102,
      contrast: 108,
      saturation: 104,
      temperature: 4,
      sepia: 0,
      monochrome: false,
      grain: 8,
      halation: 0,
      vignette: 22,
      flare: 0,
    },
    transitions: ['cut', 'zoom-blur', 'whip'],
    sfx: {
      enabled: true,
      transitionType: 'whoosh',
      keywordType: 'hit',
      gainDb: -10,
    },
    audio: {
      targetLufs: -14.0,
      maxTruePeakDbtp: -1.0,
      bgmDuckDb: 10,
    },
  },
  {
    id: 'kutipan-tipografi',
    name: 'Kutipan Tipografi',
    refCode: 'R4',
    description: 'Satu kata/frasa per beat, campuran font serif miring + sans tebal, kontras tinggi.',
    shotRangeSec: [1.8, 2.8],
    defaultShotSec: 2.3,
    preservePauses: false,
    maxSilenceSec: 0.45,
    breathPadMs: 110,
    jlCutMs: 60,
    maxEffectIntervalSec: 3.0,
    zoom: {
      enabled: true,
      mode: 'beat-pulse',
      min: 1.0,
      max: 1.14,
      faceLockUpperThird: true,
    },
    captionMode: 'kinetic-center',
    keywordCard: true,
    statementBadge: false,
    typography: {
      primary: FONT_STACKS.sansBold,
      accent: FONT_STACKS.serif,
      script: FONT_STACKS.script,
      mono: FONT_STACKS.mono,
    },
    palette: {
      cardBg: '#0c0b0e',
      cardAltBg: '#0c0b0e',
      cardFg: '#ffffff',
      cardAltFg: '#ff2e93',
      captionBg: 'rgba(10, 10, 12, 0.82)',
      captionFg: '#ffffff',
      captionHighlight: '#ffe135',
      accentBar: '#ff2e93',
    },
    grade: {
      exposure: 98,
      contrast: 116,
      saturation: 106,
      temperature: -4,
      sepia: 0,
      monochrome: false,
      grain: 14,
      halation: 12,
      vignette: 34,
      flare: 0,
    },
    transitions: ['cut', 'flash', 'zoom-blur'],
    sfx: {
      enabled: true,
      transitionType: 'hit',
      keywordType: 'riser',
      gainDb: -11,
    },
    audio: {
      targetLufs: -14.0,
      maxTruePeakDbtp: -1.0,
      bgmDuckDb: 9,
    },
  },
  {
    id: 'sinematik-tenang',
    name: 'Sinematik Tenang',
    refCode: 'R6 · R7',
    description: 'Ritme tenang 2,0–2,6 dtk, grade hangat, grain film, push-in pelan, light leak hemat, tanpa teks.',
    shotRangeSec: [2.0, 2.6],
    defaultShotSec: 2.25,
    preservePauses: true,
    maxSilenceSec: 1.4,
    breathPadMs: 220,
    jlCutMs: 160,
    maxEffectIntervalSec: 3.5,
    zoom: {
      enabled: true,
      mode: 'slow-push',
      min: 1.0,
      max: 1.08,
      faceLockUpperThird: false,
    },
    captionMode: 'none',
    keywordCard: false,
    statementBadge: false,
    typography: {
      primary: FONT_STACKS.serif,
      accent: FONT_STACKS.serif,
      script: FONT_STACKS.script,
      mono: FONT_STACKS.mono,
    },
    palette: {
      cardBg: '#1c1814',
      cardAltBg: '#1c1814',
      cardFg: '#f5ece1',
      cardAltFg: '#e8c49a',
      captionBg: 'rgba(20, 16, 12, 0.82)',
      captionFg: '#f5ece1',
      captionHighlight: '#e8c49a',
      accentBar: '#d49a6a',
    },
    grade: {
      exposure: 101,
      contrast: 98,
      saturation: 92,
      temperature: 16,
      sepia: 0.08,
      monochrome: false,
      grain: 32,
      halation: 26,
      vignette: 26,
      flare: 0,
    },
    transitions: ['cut', 'light-leak'],
    sfx: {
      enabled: false,
      transitionType: 'whoosh',
      keywordType: 'whoosh',
      gainDb: -16,
    },
    audio: {
      targetLufs: -14.0,
      maxTruePeakDbtp: -1.0,
      bgmDuckDb: 8,
    },
  },
  {
    id: 'anime-cepat',
    name: 'Anime Cepat',
    refCode: 'R5',
    description: 'Potongan sangat cepat ~1,0 dtk per shot, warna jenuh, bloom, lens flare, tanpa teks.',
    shotRangeSec: [0.8, 1.2],
    defaultShotSec: 1.0,
    preservePauses: false,
    maxSilenceSec: 0.4,
    breathPadMs: 80,
    jlCutMs: 40,
    maxEffectIntervalSec: 3.0,
    zoom: {
      enabled: true,
      mode: 'snap-punch',
      min: 1.0,
      max: 1.18,
      faceLockUpperThird: false,
    },
    captionMode: 'none',
    keywordCard: false,
    statementBadge: false,
    typography: {
      primary: FONT_STACKS.sansBold,
      accent: FONT_STACKS.sansBold,
      script: FONT_STACKS.script,
      mono: FONT_STACKS.mono,
    },
    palette: {
      cardBg: '#0d0d12',
      cardAltBg: '#0d0d12',
      cardFg: '#ffffff',
      cardAltFg: '#ff5252',
      captionBg: 'rgba(10, 12, 18, 0.86)',
      captionFg: '#ffffff',
      captionHighlight: '#ffde59',
      accentBar: '#ff5252',
    },
    grade: {
      exposure: 104,
      contrast: 122,
      saturation: 136,
      temperature: -6,
      sepia: 0,
      monochrome: false,
      grain: 6,
      halation: 46,
      vignette: 20,
      flare: 40,
    },
    transitions: ['cut', 'flash', 'glitch', 'whip'],
    sfx: {
      enabled: true,
      transitionType: 'whoosh',
      keywordType: 'hit',
      gainDb: -9,
    },
    audio: {
      targetLufs: -14.0,
      maxTruePeakDbtp: -1.0,
      bgmDuckDb: 10,
    },
  },
  {
    id: 'sejarah-dokumenter',
    name: 'Sejarah Dokumenter',
    refCode: 'R3',
    description: 'Grade sepia, potret hitam-putih bervinyet gelap, judul tulisan tangan & tanggal besar, zoom blur.',
    shotRangeSec: [2.0, 3.2],
    defaultShotSec: 2.5,
    preservePauses: true,
    maxSilenceSec: 1.2,
    breathPadMs: 180,
    jlCutMs: 140,
    maxEffectIntervalSec: 3.0,
    zoom: {
      enabled: true,
      mode: 'slow-push',
      min: 1.0,
      max: 1.12,
      faceLockUpperThird: true,
    },
    captionMode: 'bottom-highlight',
    keywordCard: true,
    statementBadge: false,
    typography: {
      primary: FONT_STACKS.serif,
      accent: FONT_STACKS.sansBold,
      script: FONT_STACKS.script,
      mono: FONT_STACKS.mono,
    },
    palette: {
      cardBg: '#19140f',
      cardAltBg: '#231b13',
      cardFg: '#f5ead6',
      cardAltFg: '#e8c170',
      captionBg: 'rgba(20, 15, 10, 0.88)',
      captionFg: '#f5ead6',
      captionHighlight: '#f2c94c',
      accentBar: '#b8860b',
    },
    grade: {
      exposure: 97,
      contrast: 114,
      saturation: 45,
      temperature: 22,
      sepia: 0.42,
      monochrome: false,
      grain: 42,
      halation: 14,
      vignette: 54,
      flare: 0,
    },
    transitions: ['cut', 'zoom-blur', 'light-leak'],
    sfx: {
      enabled: true,
      transitionType: 'whoosh',
      keywordType: 'hit',
      gainDb: -12,
    },
    audio: {
      targetLufs: -14.0,
      maxTruePeakDbtp: -1.0,
      bgmDuckDb: 11,
    },
  },
];

export function getEditPreset(id) {
  return EDIT_PRESETS.find((p) => p.id === id) || EDIT_PRESETS[0];
}

// ============================================================================
// WCAG AA CONTRAST UTILITIES (>= 4.5:1)
// ============================================================================
export function parseHexRgb(hex) {
  const clean = String(hex || '#000000').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [0, 0, 0];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function relativeLuminance([r, g, b]) {
  const toLin = (c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function computeContrastRatio(fgRgb, bgRgb) {
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function getSafeZoneRect(width, height, aspect = '9:16') {
  if (aspect === '9:16') {
    const x = Math.round(width * SAFE_ZONE_9_16.left);
    const y = Math.round(height * SAFE_ZONE_9_16.top);
    const w = Math.round(width * (1 - SAFE_ZONE_9_16.left - SAFE_ZONE_9_16.right));
    const h = Math.round(height * (1 - SAFE_ZONE_9_16.top - SAFE_ZONE_9_16.bottom));
    return { x, y, w, h, right: x + w, bottom: y + h };
  }
  const padX = Math.round(width * 0.06);
  const padY = Math.round(height * 0.08);
  return { x: padX, y: padY, w: width - padX * 2, h: height - padY * 2, right: width - padX, bottom: height - padY };
}
