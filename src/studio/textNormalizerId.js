/**
 * DeLo Indonesian Text Normalizer (Pure, Deterministic, Testable)
 *
 * Aturan konsisten yang digunakan identik untuk:
 * 1. Masukan TTS (bentuk lisan + metadata jeda tanda baca)
 * 2. Pembanding ASR (huruf kecil, tanpa tanda baca, ejaan lisan seragam)
 *
 * Aturan terdokumentasi:
 * - Mata uang: "Rp1,5 juta" -> "satu koma lima juta rupiah"; "Rp250.000" -> "dua ratus lima puluh ribu rupiah"
 * - Tanggal: "17 Agustus 1945" -> "tujuh belas agustus seribu sembilan ratus empat puluh lima"
 * - Desimal: 1 digit dibaca bilangan ("1,5" -> "satu koma lima"); >=2 digit dibaca per digit ("3,14" -> "tiga koma satu empat")
 * - Persen: "85%" -> "delapan puluh lima persen"
 * - Satuan & Singkatan umum Indonesia diekspansi ke bentuk lisan
 * - Kamus fonetik kustom (nama orang, merek, istilah Inggris) dapat diedit pengguna
 */

const ONES = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];

const MONTHS_ID = [
  'januari', 'februari', 'maret', 'april', 'mei', 'juni',
  'juli', 'agustus', 'september', 'oktober', 'november', 'desember',
];

const ROMAN_MAP = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };

export const DEFAULT_CUSTOM_LEXICON = {
  DeLo: 'de lo',
  YouTube: 'yutub',
  TikTok: 'tik tok',
  CapCut: 'kep kat',
  WhatsApp: 'wats ap',
  Instagram: 'instagram',
  Podcast: 'podkes',
  Browser: 'broser',
};

const ABBREVIATIONS = new Map([
  ['dr.', 'dokter'],
  ['prof.', 'profesor'],
  ['ir.', 'insinyur'],
  ['jl.', 'jalan'],
  ['jln.', 'jalan'],
  ['no.', 'nomor'],
  ['dkk.', 'dan kawan kawan'],
  ['dll.', 'dan lain lain'],
  ['dsb.', 'dan sebagainya'],
  ['yth.', 'yang terhormat'],
  ['a.n.', 'atas nama'],
  ['s.d.', 'sampai dengan'],
  ['tgl.', 'tanggal'],
  ['hlm.', 'halaman'],
  ['hal.', 'halaman'],
  ['kab.', 'kabupaten'],
  ['kec.', 'kecamatan'],
  ['kel.', 'kelurahan'],
  ['rt', 'er te'],
  ['rw', 'er we'],
  ['wib', 'waktu indonesia barat'],
  ['wita', 'waktu indonesia tengah'],
  ['wit', 'waktu indonesia timur'],
  ['ri', 'republik indonesia'],
  ['smp', 'es em pe'],
  ['sma', 'es em a'],
  ['sd', 'es de'],
  ['umkm', 'u em ka em'],
  ['sdm', 'es de em'],
  ['ai', 'a i'],
  ['tv', 'ti vi'],
  ['hp', 'ha pe'],
  ['yg', 'yang'],
  ['dgn', 'dengan'],
  ['utk', 'untuk'],
  ['tdk', 'tidak'],
  ['dlm', 'dalam'],
  ['tsb', 'tersebut'],
]);

const UNITS_AFTER_NUMBER = new Map([
  ['km/jam', 'kilometer per jam'],
  ['m/s', 'meter per detik'],
  ['°c', 'derajat celcius'],
  ['°f', 'derajat fahrenheit'],
  ['khz', 'kilohertz'],
  ['mhz', 'megahertz'],
  ['ghz', 'gigahertz'],
  ['hz', 'hertz'],
  ['db', 'desibel'],
  ['dbtp', 'desibel true peak'],
  ['lufs', 'lufs'],
  ['fps', 'frame per detik'],
  ['ms', 'milidetik'],
  ['dtk', 'detik'],
  ['mnt', 'menit'],
  ['km', 'kilometer'],
  ['cm', 'sentimeter'],
  ['mm', 'milimeter'],
  ['kg', 'kilogram'],
  ['mg', 'miligram'],
  ['gr', 'gram'],
  ['ml', 'mililiter'],
  ['gb', 'gigabita'],
  ['mb', 'megabita'],
  ['kb', 'kilobita'],
  ['tb', 'terabita'],
  ['m', 'meter'],
  ['g', 'gram'],
  ['l', 'liter'],
]);

export function integerToWordsId(n) {
  if (!Number.isFinite(n)) return '';
  const num = Math.trunc(n);
  if (num === 0) return 'nol';
  if (num < 0) return `minus ${integerToWordsId(-num)}`;

  function underThousand(x) {
    const parts = [];
    const hundreds = Math.floor(x / 100);
    const rem = x % 100;

    if (hundreds === 1) parts.push('seratus');
    else if (hundreds > 1) parts.push(`${ONES[hundreds]} ratus`);

    if (rem >= 10 && rem <= 19) {
      if (rem === 10) parts.push('sepuluh');
      else if (rem === 11) parts.push('sebelas');
      else parts.push(`${ONES[rem - 10]} belas`);
    } else {
      const tens = Math.floor(rem / 10);
      const ones = rem % 10;
      if (tens > 0) parts.push(`${ONES[tens]} puluh`);
      if (ones > 0) parts.push(ONES[ones]);
    }
    return parts.join(' ');
  }

  const scales = [
    { value: 1_000_000_000_000, label: 'triliun' },
    { value: 1_000_000_000, label: 'miliar' },
    { value: 1_000_000, label: 'juta' },
    { value: 1_000, label: 'ribu' },
  ];

  let remaining = num;
  const result = [];

  for (const scale of scales) {
    if (remaining >= scale.value) {
      const chunk = Math.floor(remaining / scale.value);
      remaining %= scale.value;
      if (scale.value === 1_000 && chunk === 1) {
        result.push('seribu');
      } else {
        result.push(`${underThousand(chunk)} ${scale.label}`);
      }
    }
  }

  if (remaining > 0) {
    result.push(underThousand(remaining));
  }

  return result.join(' ').replace(/\s+/g, ' ').trim();
}

export function decimalToWordsId(rawStr) {
  const cleaned = String(rawStr).trim();
  const isNeg = cleaned.startsWith('-');
  const unsigned = isNeg ? cleaned.slice(1) : cleaned;

  // Indonesian thousands separator: 1.500.000 (dots with 3 digits)
  let intPart = unsigned;
  let fracPart = '';

  if (unsigned.includes(',')) {
    const [iPart, fPart] = unsigned.split(',');
    intPart = iPart.replace(/\./g, '');
    fracPart = fPart || '';
  } else if (/^\d{1,3}(\.\d{3})+$/.test(unsigned)) {
    intPart = unsigned.replace(/\./g, '');
  } else if (/^\d+\.\d+$/.test(unsigned)) {
    // Dot decimal (e.g. -14.0 or 1.5 in English technical text)
    const [iPart, fPart] = unsigned.split('.');
    intPart = iPart;
    fracPart = fPart;
  }

  const intVal = Number.parseInt(intPart, 10);
  if (Number.isNaN(intVal)) return rawStr;

  const prefix = isNeg ? 'minus ' : '';
  const intWords = integerToWordsId(intVal);
  if (!fracPart || /^0+$/.test(fracPart)) {
    return `${prefix}${intWords}`.trim();
  }

  // Documented rule: 1 decimal digit -> cardinal; 2+ digits -> digit-by-digit
  const fracWords =
    fracPart.length === 1
      ? integerToWordsId(Number.parseInt(fracPart, 10))
      : fracPart
          .split('')
          .map((d) => integerToWordsId(Number.parseInt(d, 10)))
          .join(' ');

  return `${prefix}${intWords} koma ${fracWords}`.trim();
}

export function romanToInt(str) {
  const upper = String(str).toUpperCase();
  if (!/^[IVXLCDM]+$/.test(upper)) return null;
  let total = 0;
  for (let i = 0; i < upper.length; i++) {
    const cur = ROMAN_MAP[upper[i]];
    const next = ROMAN_MAP[upper[i + 1]] || 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total <= 3999 ? total : null;
}

function normalizeLexiconMap(customLexicon = {}) {
  const merged = { ...DEFAULT_CUSTOM_LEXICON, ...customLexicon };
  const map = new Map();
  for (const [k, v] of Object.entries(merged)) {
    if (k && v) map.set(k.trim().toLowerCase(), v.trim().toLowerCase());
  }
  return map;
}

function expandMultiWordPatterns(text) {
  let out = String(text || '');

  // Normalize dashes & quotes
  out = out
    .replace(/[“”„]/g, '"')
    .replace(/[‘’`]/g, "'")
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // 1. Numeric dates DD/MM/YYYY or DD-MM-YYYY
  out = out.replace(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/g, (m, dStr, moStr, yStr) => {
    const d = Number.parseInt(dStr, 10);
    const mo = Number.parseInt(moStr, 10);
    const y = Number.parseInt(yStr, 10);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      return `${integerToWordsId(d)} ${MONTHS_ID[mo - 1]} ${integerToWordsId(y)}`;
    }
    return m;
  });

  // 2. Time HH:MM (e.g. 08:30 -> delapan tiga puluh, 14:00 -> empat belas nol nol)
  out = out.replace(/\b(\d{1,2}):(\d{2})\b/g, (m, hStr, mStr) => {
    const hh = Number.parseInt(hStr, 10);
    const mm = Number.parseInt(mStr, 10);
    if (hh <= 23 && mm <= 59) {
      const hWords = integerToWordsId(hh);
      if (mm === 0) return `${hWords} tepat`;
      const mWords = mm < 10 ? `nol ${integerToWordsId(mm)}` : integerToWordsId(mm);
      return `${hWords} ${mWords}`;
    }
    return m;
  });

  // 3. Rupiah with scale word: "Rp1,5 juta", "Rp 2,3 miliar", "Rp500 ribu"
  out = out.replace(
    /\bRp\.?\s*(-?\d+(?:\.\d{3})*(?:,\d+)?)\s*(ribu|juta|miliar|milyar|triliun)\b/gi,
    (_, num, scale) => {
      const normScale = scale.toLowerCase() === 'milyar' ? 'miliar' : scale.toLowerCase();
      return `${decimalToWordsId(num)} ${normScale} rupiah`;
    }
  );

  // 4. Rupiah plain: "Rp250.000", "Rp 50.000,00"
  out = out.replace(/\bRp\.?\s*(-?\d+(?:\.\d{3})*(?:,\d+)?)\b/gi, (_, num) => {
    return `${decimalToWordsId(num)} rupiah`;
  });

  // 5. USD / Dollar: "$100", "USD 50"
  out = out.replace(/(?:\$|USD\s*)(-?\d+(?:\.\d{3})*(?:,\d+)?)\b/gi, (_, num) => {
    return `${decimalToWordsId(num)} dolar`;
  });

  // 6. Contextual Roman numerals: "Bab IV", "Abad XXI", "Jilid II", "Pasal III"
  out = out.replace(/\b(bab|abad|jilid|pasal|bagian|tahap|kelas)\s+([IVXLCDM]+)\b/gi, (m, prefix, rom) => {
    const val = romanToInt(rom);
    return val ? `${prefix.toLowerCase()} ${integerToWordsId(val)}` : m;
  });

  // 7. Ordinals: "ke-1", "ke-2", "ke-17"
  out = out.replace(/\bke-(\d+)\b/gi, (_, numStr) => {
    const val = Number.parseInt(numStr, 10);
    return `ke${integerToWordsId(val)}`;
  });

  // 8. Multi-word abbreviations with periods ("a.n.", "s.d.")
  out = out.replace(/\ba\.n\.(?=\s|$)/gi, 'atas nama');
  out = out.replace(/\bs\.d\.(?=\s|$)/gi, 'sampai dengan');

  // 9. Percent attached to number: "85%", "12,5%"
  out = out.replace(/(-?\d+(?:\.\d{3})*(?:[,.]\d+)?)\s*%/g, (_, num) => {
    return `${decimalToWordsId(num)} persen`;
  });

  // 10. Number + unit (e.g., "100 km/jam", "37,5°C", "-14 LUFS", "2,5 kg")
  out = out.replace(
    /(-?\d+(?:\.\d{3})*(?:[,.]\d+)?)\s*(km\/jam|m\/s|°c|°f|khz|mhz|ghz|hz|dbtp|db|lufs|fps|ms|dtk|mnt|km|cm|mm|kg|mg|gr|ml|gb|mb|kb|tb|m|g|l)(?=\s|[.,!?;:]|$)/gi,
    (_, num, unit) => {
      const expanded = UNITS_AFTER_NUMBER.get(unit.toLowerCase()) || unit.toLowerCase();
      return `${decimalToWordsId(num)} ${expanded}`;
    }
  );

  // 11. Ranges like "5-30" or "2020-2025" -> "lima sampai tiga puluh"
  out = out.replace(/\b(\d+)\s*[-–—]\s*(\d+)\b/g, (_, a, b) => {
    return `${integerToWordsId(Number.parseInt(a, 10))} sampai ${integerToWordsId(Number.parseInt(b, 10))}`;
  });

  return out;
}

function normalizeSingleToken(rawToken, lexiconMap) {
  // Split leading/trailing punctuation while keeping internal periods for abbreviations like "Dr."
  const leadMatch = rawToken.match(/^([("'[\u00AB]*)(.*?)([)"'\]\u00BB,;:!?]*)$/);
  const lead = leadMatch ? leadMatch[1] : '';
  let core = leadMatch ? leadMatch[2] : rawToken;
  let trail = leadMatch ? leadMatch[3] : '';

  // Handle trailing period: keep if known abbreviation (e.g. "dr.", "jl.", "dkk."), else move to trail
  const lowerCore = core.toLowerCase();
  if (ABBREVIATIONS.has(lowerCore)) {
    return {
      lead,
      spoken: ABBREVIATIONS.get(lowerCore),
      trail,
      isCustom: false,
    };
  }
  if (core.endsWith('.') && !ABBREVIATIONS.has(lowerCore)) {
    core = core.slice(0, -1);
    trail = `.${trail}`;
  }

  const key = core.toLowerCase();

  // Custom phonetic lexicon takes highest priority
  if (lexiconMap.has(key)) {
    return {
      lead,
      spoken: lexiconMap.get(key),
      trail,
      isCustom: true,
    };
  }

  // Abbreviations without trailing dot (WIB, UMKM, SDM, AI, yg, dgn)
  if (ABBREVIATIONS.has(key)) {
    return {
      lead,
      spoken: ABBREVIATIONS.get(key),
      trail,
      isCustom: false,
    };
  }

  // Pure numeric token (cardinal, decimal, negative, thousands)
  if (/^-?\d+(?:\.\d{3})*(?:[,.]\d+)?$/.test(core)) {
    return {
      lead,
      spoken: decimalToWordsId(core),
      trail,
      isCustom: false,
    };
  }

  // Hyphenated Indonesian reduplication or compound ("masing-masing", "anak-anak", "se-Indonesia")
  if (core.includes('-') && /^[a-zA-Z\u00C0-\u024F0-9-]+$/.test(core)) {
    const parts = core.split('-').map((p) => {
      const pk = p.toLowerCase();
      if (lexiconMap.has(pk)) return lexiconMap.get(pk);
      if (/^\d+$/.test(p)) return integerToWordsId(Number.parseInt(p, 10));
      return pk;
    });
    return {
      lead,
      spoken: parts.join(' '),
      trail,
      isCustom: false,
    };
  }

  // Ampersand symbol
  if (core === '&') {
    return { lead, spoken: 'dan', trail, isCustom: false };
  }

  return {
    lead,
    spoken: key,
    trail,
    isCustom: false,
  };
}

/**
 * Normalize Indonesian text into spoken form + word mapping + comparison string.
 * @param {string} text
 * @param {Record<string, string>} [customLexicon]
 */
export function normalizeIndonesianText(text, customLexicon = {}) {
  const original = String(text || '').trim();
  if (!original) {
    return {
      original: '',
      spoken: '',
      comparisonText: '',
      words: [],
      tokens: [],
    };
  }

  const lexiconMap = normalizeLexiconMap(customLexicon);
  const preExpanded = expandMultiWordPatterns(original);
  const rawTokens = preExpanded.split(/\s+/).filter(Boolean);

  const tokens = [];
  const spokenPieces = [];
  const comparisonWords = [];

  for (const raw of rawTokens) {
    const norm = normalizeSingleToken(raw, lexiconMap);
    const spokenWithPunct = `${norm.spoken}${norm.trail}`.trim();
    spokenPieces.push(spokenWithPunct);

    const cleanWords = norm.spoken
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);

    const startWordIdx = comparisonWords.length;
    comparisonWords.push(...cleanWords);

    tokens.push({
      raw,
      spoken: norm.spoken,
      punctuation: norm.trail,
      startWordIdx,
      endWordIdx: comparisonWords.length,
      isCustom: norm.isCustom,
    });
  }

  return {
    original,
    spoken: spokenPieces.join(' ').replace(/\s+([,.;:!?])/g, '$1').trim(),
    comparisonText: comparisonWords.join(' '),
    words: comparisonWords,
    tokens,
  };
}

/**
 * Convenience helper used identically on TTS target and ASR hypothesis.
 */
export function normalizeForComparison(text, customLexicon = {}) {
  return normalizeIndonesianText(text, customLexicon).comparisonText;
}

/**
 * Split normalized/raw Indonesian text into TTS-friendly clauses (max ~15-25 words)
 * while preserving punctuation pause hints.
 */
export function splitIntoTtsSegments(text, { maxWords = 20, minWords = 4, customLexicon = {} } = {}) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return [];

  // Split by sentence-ending punctuation first
  const rawSentences = trimmed
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const segments = [];

  for (const sentence of rawSentences) {
    const norm = normalizeIndonesianText(sentence, customLexicon);
    if (norm.words.length <= maxWords) {
      const punct = sentence.match(/[.!?]$/)?.[0] || '.';
      segments.push({
        id: `seg-${segments.length + 1}`,
        original: sentence,
        spoken: norm.spoken,
        comparisonText: norm.comparisonText,
        words: norm.words,
        tokens: norm.tokens,
        pauseType: punct === '?' ? 'question' : punct === '!' ? 'exclaim' : 'period',
      });
      continue;
    }

    // Split long sentence by clause punctuation (, ; :) or word limit
    const clauses = sentence.split(/(?<=[,;:])\s+/).filter(Boolean);
    let buffer = '';

    const flushBuffer = (pauseType = 'comma') => {
      const clean = buffer.trim();
      if (!clean) return;
      const n = normalizeIndonesianText(clean, customLexicon);
      if (n.words.length <= maxWords) {
        segments.push({
          id: `seg-${segments.length + 1}`,
          original: clean,
          spoken: n.spoken,
          comparisonText: n.comparisonText,
          words: n.words,
          tokens: n.tokens,
          pauseType,
        });
      } else {
        // Hard-split by word count if a single clause exceeds maxWords
        const rawWords = clean.split(/\s+/);
        for (let i = 0; i < rawWords.length; i += maxWords) {
          const slice = rawWords.slice(i, i + maxWords).join(' ');
          const sn = normalizeIndonesianText(slice, customLexicon);
          segments.push({
            id: `seg-${segments.length + 1}`,
            original: slice,
            spoken: sn.spoken,
            comparisonText: sn.comparisonText,
            words: sn.words,
            tokens: sn.tokens,
            pauseType: i + maxWords >= rawWords.length ? pauseType : 'comma',
          });
        }
      }
      buffer = '';
    };

    for (let idx = 0; idx < clauses.length; idx++) {
      const candidate = buffer ? `${buffer} ${clauses[idx]}` : clauses[idx];
      const candWords = normalizeIndonesianText(candidate, customLexicon).words.length;
      const isLast = idx === clauses.length - 1;
      if (candWords > maxWords && buffer && normalizeIndonesianText(buffer, customLexicon).words.length >= minWords) {
        flushBuffer('comma');
        buffer = clauses[idx];
      } else {
        buffer = candidate;
      }
      if (isLast) {
        const endPunct = sentence.match(/[.!?]$/)?.[0] || '.';
        flushBuffer(endPunct === '?' ? 'question' : endPunct === '!' ? 'exclaim' : 'period');
      }
    }
  }

  return segments;
}
