import assert from 'node:assert/strict';
import {
  DEFAULT_CUSTOM_LEXICON,
  normalizeForComparison,
  normalizeIndonesianText,
  splitIntoTtsSegments,
} from '../src/studio/textNormalizerId.js';
import {
  analyzeReferenceVoice,
  computeSpeakerSimilarity,
  concatAudioSegments,
  detectSpeechSegments,
  extractSpeakerEmbedding,
  measureLoudness,
  normalizeBufferLoudness,
} from '../src/studio/audioEngine.js';
import {
  computeWordErrorMetrics,
  exportTimedTranscript,
  synthesizeAndVerifySegment,
} from '../src/studio/verificationGate.js';
import { deriveSegmentSeed, synthesize } from '../src/studio/ttsEngine.js';

function makeMockAudioBuffer(durationSec, sr = 24000, generator) {
  const len = Math.floor(durationSec * sr);
  const data = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    data[i] = generator(i / sr, i);
  }
  return {
    numberOfChannels: 1,
    length: len,
    sampleRate: sr,
    duration: durationSec,
    getChannelData: () => data,
  };
}

// ============================================================================
// 1.1 NORMALISASI TEKS INDONESIA (65 KALIMAT UJI)
// ============================================================================
const NORMALIZATION_CASES = [
  ['17 Agustus 1945', 'tujuh belas agustus seribu sembilan ratus empat puluh lima'],
  ['Tanggal 1 Januari 2000.', 'tanggal satu januari dua ribu'],
  ['Hari ini 05/08/2025.', 'hari ini lima agustus dua ribu dua puluh lima'],
  ['Proklamasi pada 17-08-1945!', 'proklamasi pada tujuh belas agustus seribu sembilan ratus empat puluh lima'],
  ['Tahun 1998 menjadi titik balik.', 'tahun seribu sembilan ratus sembilan puluh delapan menjadi titik balik'],
  ['Sejak 2020-2025 produksi meningkat.', 'sejak dua ribu dua puluh sampai dua ribu dua puluh lima produksi meningkat'],
  ['Pukul 08:30 WIB kita mulai.', 'pukul delapan tiga puluh waktu indonesia barat kita mulai'],
  ['Rapat selesai pukul 14:00 WITA.', 'rapat selesai pukul empat belas tepat waktu indonesia tengah'],
  ['Siaran langsung pukul 19:05 WIT.', 'siaran langsung pukul sembilan belas nol lima waktu indonesia timur'],
  ['Abad XXI penuh perubahan.', 'abad dua puluh satu penuh perubahan'],
  ['Rp1,5 juta', 'satu koma lima juta rupiah'],
  ['Harga tiket Rp250.000.', 'harga tiket dua ratus lima puluh ribu rupiah'],
  ['Anggaran mencapai Rp 2,3 miliar.', 'anggaran mencapai dua koma tiga miliar rupiah'],
  ['Modal awal Rp500 ribu saja.', 'modal awal lima ratus ribu rupiah saja'],
  ['Nilai ekspor Rp1,2 triliun.', 'nilai ekspor satu koma dua triliun rupiah'],
  ['Diskon Rp 50.000,00 hari ini.', 'diskon lima puluh ribu rupiah hari ini'],
  ['Biaya langganan $100 per tahun.', 'biaya langganan seratus dolar per tahun'],
  ['Harga perangkat USD 50.', 'harga perangkat lima puluh dolar'],
  ['Total belanja Rp1.500.000.', 'total belanja satu juta lima ratus ribu rupiah'],
  ['Sisa saldo Rp0.', 'sisa saldo nol rupiah'],
  ['Angka 0 sampai 11.', 'angka nol sampai sebelas'],
  ['Ada 100 peserta dan 1.000 penonton.', 'ada seratus peserta dan seribu penonton'],
  ['Juara ke-1 mendapat piala.', 'juara kesatu mendapat piala'],
  ['Ini percobaan ke-17 kami.', 'ini percobaan ketujuh belas kami'],
  ['Nilai pi sekitar 3,14.', 'nilai pi sekitar tiga koma satu empat'],
  ['Suhu ruang 24,5°C.', 'suhu ruang dua puluh empat koma lima derajat celcius'],
  ['Target audio -14 LUFS.', 'target audio minus empat belas lufs'],
  ['Puncak sinyal -1 dBTP.', 'puncak sinyal minus satu desibel true peak'],
  ['Bab IV membahas metodologi.', 'bab empat membahas metodologi'],
  ['Jilid II terbit besok.', 'jilid dua terbit besok'],
  ['Akurasi mencapai 85%.', 'akurasi mencapai delapan puluh lima persen'],
  ['Pertumbuhan 12,5% tahun ini.', 'pertumbuhan dua belas koma lima persen tahun ini'],
  ['Kecepatan angin 60 km/jam.', 'kecepatan angin enam puluh kilometer per jam'],
  ['Berat paket 2,5 kg.', 'berat paket dua koma lima kilogram'],
  ['Jarak tempuh 15 km dari pusat kota.', 'jarak tempuh lima belas kilometer dari pusat kota'],
  ['Frekuensi 48 kHz dan 85 Hz.', 'frekuensi empat puluh delapan kilohertz dan delapan puluh lima hertz'],
  ['Jeda napas 180 ms atau 0,2 dtk.', 'jeda napas seratus delapan puluh milidetik atau nol koma dua detik'],
  ['Video direkam pada 30 fps.', 'video direkam pada tiga puluh frame per detik'],
  ['Ukuran berkas 250 MB dan 2 GB.', 'ukuran berkas dua ratus lima puluh megabita dan dua gigabita'],
  ['Air minum 500 ml atau 1,5 L.', 'air minum lima ratus mililiter atau satu koma lima liter'],
  ['Dr. Budi dan Prof. Siti hadir.', 'dokter budi dan profesor siti hadir'],
  ['Alamat di Jl. Merdeka No. 10.', 'alamat di jalan merdeka nomor sepuluh'],
  ['Penelitian oleh Andi dkk. sangat rapi.', 'penelitian oleh andi dan kawan kawan sangat rapi'],
  ['Bawa kamera, tripod, dll.', 'bawa kamera tripod dan lain lain'],
  ['Yth. Bapak dan Ibu sekalian.', 'yang terhormat bapak dan ibu sekalian'],
  ['Ditandatangani a.n. pimpinan.', 'ditandatangani atas nama pimpinan'],
  ['Berlaku tgl. 1 s.d. 10 Mei.', 'berlaku tanggal satu sampai dengan sepuluh mei'],
  ['Lihat hlm. 42 untuk detail.', 'lihat halaman empat puluh dua untuk detail'],
  ['Masa SMP dan SMA penuh kenangan.', 'masa es em pe dan es em a penuh kenangan'],
  ['UMKM dan SDM digital terus tumbuh.', 'u em ka em dan es de em digital terus tumbuh'],
  ['Berita di TV dan HP menyebar cepat.', 'berita di ti vi dan ha pe menyebar cepat'],
  ['Saya yg membuat dgn alat utk hasil tdk bising.', 'saya yang membuat dengan alat untuk hasil tidak bising'],
  ['Selamat datang di DeLo Studio.', 'selamat datang di de lo studio'],
  ['Unggah video ke YouTube dan TikTok.', 'unggah video ke yutub dan tik tok'],
  ['Bandingkan hasil CapCut dengan lokal.', 'bandingkan hasil kep kat dengan lokal'],
  ['Kirim pesan lewat WhatsApp sekarang.', 'kirim pesan lewat wats ap sekarang'],
  ['Rekaman Podcast langsung di Browser.', 'rekaman podkes langsung di broser'],
  ['Masing-masing kita punya peran.', 'masing masing kita punya peran'],
  ['Pengalaman & prestasi anak-anak bangsa.', 'pengalaman dan prestasi anak anak bangsa'],
  ['Presiden RI menyampaikan pidato.', 'presiden republik indonesia menyampaikan pidato'],
  ['Halo!', 'halo'],
  ['Berarti.', 'berarti'],
  ['Satu dua tiga.', 'satu dua tiga'],
  [
    'Pada 17 Agustus 1945 pukul 10:00 WIB di Jl. Pegangsaan Timur No. 56, proklamasi kemerdekaan RI dibacakan dengan lantang.',
    'pada tujuh belas agustus seribu sembilan ratus empat puluh lima pukul sepuluh tepat waktu indonesia barat di jalan pegangsaan timur nomor lima puluh enam proklamasi kemerdekaan republik indonesia dibacakan dengan lantang',
  ],
  [
    'Dengan anggaran Rp1,5 juta, studio lokal bisa mencapai -14 LUFS, noise di bawah -35 dB, dan 100% bebas unggah server.',
    'dengan anggaran satu koma lima juta rupiah studio lokal bisa mencapai minus empat belas lufs noise di bawah minus tiga puluh lima desibel dan seratus persen bebas unggah server',
  ],
];

let passedNorm = 0;
for (let i = 0; i < NORMALIZATION_CASES.length; i++) {
  const [input, expected] = NORMALIZATION_CASES[i];
  const actual = normalizeForComparison(input);
  assert.equal(actual, expected, `Kasus #${i + 1} gagal: "${input}" -> "${actual}" (harap: "${expected}")`);
  passedNorm++;
}

const customRes = normalizeIndonesianText('Bapak Soekarno di Jogja pakai DeLo.', {
  Soekarno: 'sukarno',
  Jogja: 'yogyakarta',
});
assert.equal(customRes.comparisonText, 'bapak sukarno di yogyakarta pakai de lo');
assert.ok(customRes.tokens.some((t) => t.isCustom && t.spoken === 'sukarno'));

const longText =
  'Pada 17 Agustus 1945, bangsa Indonesia memproklamasikan kemerdekaannya di Jakarta, dan sejak saat itu, setiap generasi terus berjuang membangun negeri dengan penuh semangat dan karya nyata. Bagaimana kita melanjutkan perjuangan hari ini?';
const segs = splitIntoTtsSegments(longText, { maxWords: 18 });
assert.ok(segs.length >= 3);
for (const s of segs) assert.ok(s.words.length <= 18);

// ============================================================================
// 1.2 PERSIAPAN REFERENSI SUARA & DSP LOUDNESS
// ============================================================================
const cleanRefBuf = makeMockAudioBuffer(8.0, 24000, (t) => {
  const talking = (t > 0.3 && t < 3.4) || (t > 3.9 && t < 7.2);
  const noise = Math.sin(2 * Math.PI * 61 * t) * 0.002;
  if (!talking) return noise;
  return noise + (Math.sin(2 * Math.PI * 165 * t) * 0.32 + Math.sin(2 * Math.PI * 330 * t) * 0.14);
});
const refCleanAnalysis = analyzeReferenceVoice(cleanRefBuf);
assert.equal(refCleanAnalysis.qualityPass, true, `Clean ref should pass, warnings: ${JSON.stringify(refCleanAnalysis.warnings)}`);
assert.ok(refCleanAnalysis.cleanSpeechSec >= 5.0);
assert.ok(refCleanAnalysis.snrDb >= 15.0);

// Short & clipped noisy reference MUST fail quality gate with actionable Indonesian warnings
const badRefBuf = makeMockAudioBuffer(2.0, 24000, (t) => {
  return Math.max(-1, Math.min(1, Math.sin(2 * Math.PI * 190 * t) * 1.4));
});
const refBadAnalysis = analyzeReferenceVoice(badRefBuf);
assert.equal(refBadAnalysis.qualityPass, false);
assert.ok(refBadAnalysis.warnings.some((w) => w.code === 'SHORT_SPEECH'));
assert.ok(refBadAnalysis.warnings.some((w) => w.code === 'CLIPPING'));

// Loudness normalization (-16 LUFS & -14 LUFS) + true peak <= -1.0 dBTP
const norm16 = normalizeBufferLoudness(cleanRefBuf, { targetLufs: -16.0, maxTruePeakDbtp: -1.0 });
const m16 = measureLoudness(norm16);
assert.ok(Math.abs(m16.integratedLufs - -16.0) <= 1.0, `Expected ~-16 LUFS, got ${m16.integratedLufs}`);
assert.ok(m16.truePeakDbtp <= -0.95, `Expected <= -1.0 dBTP, got ${m16.truePeakDbtp}`);
assert.equal(m16.clippedSamples, 0);

// Speaker similarity: same voice high, different pitch/spectral profile lower
const embRef = extractSpeakerEmbedding(cleanRefBuf);
const embSame = extractSpeakerEmbedding(norm16);
const simSame = computeSpeakerSimilarity(embRef, embSame);
assert.ok(simSame >= 0.9, `Expected high self-similarity, got ${simSame}`);

// ============================================================================
// 1.3 & 1.4 SINTESIS + GERBANG VERIFIKASI (RETRY, SPLIT, ANTI-CLAIM PALSU)
// ============================================================================
assert.equal(deriveSegmentSeed(42, 0, 1), deriveSegmentSeed(42, 0, 1));
assert.notEqual(deriveSegmentSeed(42, 0, 1), deriveSegmentSeed(42, 0, 2));

// Exact WER & CER check
const werExact = computeWordErrorMetrics('Harga Rp1,5 juta pada 17 Agustus 1945.', 'harga satu koma lima juta rupiah pada tujuh belas agustus seribu sembilan ratus empat puluh lima');
assert.equal(werExact.wer, 0);
assert.equal(werExact.cer, 0);

const werMismatch = computeWordErrorMetrics('Selamat datang di DeLo Studio.', 'selamat datang di studio');
assert.ok(werMismatch.wer > 0);
assert.ok(werMismatch.mismatchedWords.length >= 2);

// Simulation mode MUST ALWAYS FAIL verification gate (Aturan A2 & A3)
const simSeg = splitIntoTtsSegments('Selamat datang di DeLo Studio.')[0];
const simRes = await synthesizeAndVerifySegment({
  segment: simSeg,
  segmentIndex: 0,
  adapterId: 'local-dsp-preview',
  referenceEmbedding: embRef,
});
assert.equal(simRes.status, 'GAGAL');
assert.equal(simRes.isSimulation, true);

// Retry policy test: mock neural synth that fails twice then succeeds on attempt 3
let mockAttempts = 0;
const retryRes = await synthesizeAndVerifySegment({
  segment: simSeg,
  segmentIndex: 0,
  referenceEmbedding: embRef,
  synthesizeFn: async ({ text, seed }) => {
    const base = await synthesize({ text, seed, adapterId: 'local-dsp-preview' });
    return { ...base, isSimulation: false, engine: 'mock-neural-tts', modelId: 'mock-v1' };
  },
  transcriber: async () => {
    mockAttempts++;
    return {
      text: mockAttempts < 3 ? 'selamat datang di studio' : 'selamat datang di de lo studio',
      chunks: [],
      engine: 'mock-asr',
      enginesUsed: 1,
    };
  },
});
assert.equal(retryRes.status, 'LOLOS');
assert.equal(retryRes.attempt, 3);
assert.equal(retryRes.wer, 0);

// Stitch + export JSON & SRT
const stitched = concatAudioSegments([retryRes.audioBuffer, simRes.audioBuffer], {
  crossfadeMs: 20,
  pauseMsList: [250],
  targetLufs: -16.0,
});
const exportedMixed = exportTimedTranscript([retryRes, simRes], stitched.segmentOffsets);
assert.equal(exportedMixed.summary.verifiedCount, 1);
assert.equal(exportedMixed.summary.totalCount, 2);
assert.equal(exportedMixed.summary.claim100Allowed, false, 'Must block 100% accuracy claim when any segment fails');
assert.ok(exportedMixed.srt.includes('-->'));
assert.ok(exportedMixed.words.length >= 6);

const exportedAllPass = exportTimedTranscript([retryRes], [stitched.segmentOffsets[0]]);
assert.equal(exportedAllPass.summary.claim100Allowed, true);

console.log('=== DELO QA:TEXT (BAGIAN 1.1 - 1.5 LENGKAP) ===');
console.log(`1.1 Normalisasi Indonesia : ${passedNorm}/${NORMALIZATION_CASES.length} LOLOS (Kamus default: ${Object.keys(DEFAULT_CUSTOM_LEXICON).length} entri)`);
console.log(`1.2 Referensi & Loudness  : Clean pass=${refCleanAnalysis.qualityPass} (SNR=${refCleanAnalysis.snrDb}dB), Bad warnings=${refBadAnalysis.warnings.length}, Norm=${m16.integratedLufs} LUFS / ${m16.truePeakDbtp} dBTP, Sim=${simSame}`);
console.log(`1.4 Gerbang Verifikasi    : Simulasi ditolak=${simRes.status}, Retry lolos di percobaan ke-${retryRes.attempt} (WER=${retryRes.wer}), Blokir klaim 100%=${!exportedMixed.summary.claim100Allowed}`);
console.log(`1.5 Keluaran Transkrip    : ${exportedMixed.words.length} kata berwaktu + SRT valid`);
console.log('STATUS: SEMUA UJI UNIT BAGIAN 1 LOLOS.');
