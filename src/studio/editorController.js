/**
 * Module 03 Controller: Production Auto Video Editor (Bagian 2.3 & 2.4)
 * - 1-Click "Auto Edit" + 5 Data-Driven Presets + 1 "Ketat ↔ Santai" Slider
 * - Raw | Hasil side-by-side preview + Decision Scrubber Markers + "Lewati ke Keputusan Berikutnya"
 * - Inspectable/Editable/Restorable Decision Timeline with Indonesian ALASAN + Full Undo/Redo
 * - WebCodecs MP4 (1080x1920 / 1080x1080 / 1920x1080) + WebM fallback + CMX3600 EDL + SRT + JSON
 */

import {
  buildAutoEditPlan,
  estimateSubjectCenter,
  getTimelineDuration,
  renderProductionFrame,
  timelineToSourceTime,
} from './autoEditPipeline.js';
import { EDIT_PRESETS, PRODUCTION_ASPECTS, getEditPreset } from './editPresets.js';
import { downloadBlob, getAudioCtx } from './studioShared.js';
import { fmtTimecode, generateCMX3600EDL, generateDemoVideo } from './videoEditor.js';
import { exportTimelineToMp4, generateTimelineSrt } from './videoRenderer.js';

export function initVideoEditorModule() {
  const state = {
    presetId: 'podcast-kinetik',
    aspect: '9:16',
    tightness: 0.35,
    reframeMode: 'smart-face',
    rotationDeg: 0,
    splitCompare: false,
    showSafeZone: false,
    duration: 0,
    videoAudioBuffer: null,
    importedWords: [],
    brollAssets: [],
    bgmBuffer: null,
    plan: null,
    selectedClipIdx: 0,
    history: [],
    redoStack: [],
    zoomTimeline: 1,
    smartPlay: false,
    exporting: false,
    timelineCursor: 0,
    gradeOverride: null,
    subjectCenter: { cx: 0.5, cy: 0.35 },
  };

  const videoEl = document.getElementById('autocut-video');
  const compCanvas = document.getElementById('editor-compositor');
  const compCtx = compCanvas?.getContext('2d');
  const videoStage = document.getElementById('video-stage');
  const mtCanvas = document.getElementById('multitrack-canvas');
  const mtCtx = mtCanvas?.getContext('2d');
  const edStatus = document.getElementById('ed-status');
  const edTimecode = document.getElementById('ed-timecode');
  const edPlayBtn = document.getElementById('ed-play-btn');
  const autoEditBtn = document.getElementById('auto-edit-btn');
  const tightnessSlider = document.getElementById('ed-tightness');
  const tightnessLabel = document.getElementById('ed-tightness-val');
  const splitCompareBtn = document.getElementById('ed-split-compare-btn');
  const safeZoneBtn = document.getElementById('ed-safezone-btn');
  const nextDecisionBtn = document.getElementById('ed-next-decision-btn');
  const edExportMp4 = document.getElementById('ed-export-mp4');
  const edExportWebm = document.getElementById('ed-export-webm');
  const edExportEdl = document.getElementById('ed-export-edl');
  const edExportSrt = document.getElementById('ed-export-srt');
  const edExportJson = document.getElementById('ed-export-json');
  const exportProgressFill = document.getElementById('ed-export-progress');
  const tlSplitBtn = document.getElementById('tl-split-btn');
  const tlDelBtn = document.getElementById('tl-del-btn');
  const tlUndoBtn = document.getElementById('tl-undo-btn');
  const tlRedoBtn = document.getElementById('tl-redo-btn');
  const decisionListEl = document.getElementById('decision-list');
  const presetGrid = document.getElementById('preset-grid-5');
  const brollListEl = document.getElementById('broll-list');

  let compRaf = 0;
  let playAnchorPerf = 0;
  let playAnchorTimeline = 0;

  function snapshotState() {
    if (!state.plan) return null;
    return JSON.stringify({
      clips: state.plan.clips,
      decisions: state.plan.decisions,
      overlays: state.plan.overlays,
    });
  }

  function pushHistory() {
    const snap = snapshotState();
    if (!snap) return;
    state.history.push(snap);
    if (state.history.length > 40) state.history.shift();
    state.redoStack = [];
    if (tlUndoBtn) tlUndoBtn.disabled = false;
    if (tlRedoBtn) tlRedoBtn.disabled = true;
  }

  function undo() {
    if (!state.history.length || !state.plan) return;
    const cur = snapshotState();
    if (cur) state.redoStack.push(cur);
    const prev = JSON.parse(state.history.pop());
    state.plan.clips = prev.clips;
    state.plan.decisions = prev.decisions;
    state.plan.overlays = prev.overlays;
    state.plan.timelineDuration = getTimelineDuration(state.plan.clips);
    if (tlUndoBtn) tlUndoBtn.disabled = state.history.length === 0;
    if (tlRedoBtn) tlRedoBtn.disabled = state.redoStack.length === 0;
    renderDecisionList();
    drawMultiTrackTimeline();
    drawEditorFrame();
    edStatus.textContent = 'Undo diterapkan.';
  }

  function redo() {
    if (!state.redoStack.length || !state.plan) return;
    const cur = snapshotState();
    if (cur) state.history.push(cur);
    const next = JSON.parse(state.redoStack.pop());
    state.plan.clips = next.clips;
    state.plan.decisions = next.decisions;
    state.plan.overlays = next.overlays;
    state.plan.timelineDuration = getTimelineDuration(state.plan.clips);
    if (tlUndoBtn) tlUndoBtn.disabled = state.history.length === 0;
    if (tlRedoBtn) tlRedoBtn.disabled = state.redoStack.length === 0;
    renderDecisionList();
    drawMultiTrackTimeline();
    drawEditorFrame();
    edStatus.textContent = 'Redo diterapkan.';
  }

  // Build 5 Data-Driven Preset Cards
  if (presetGrid) {
    presetGrid.innerHTML = '';
    EDIT_PRESETS.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `theme-pill ${p.id === state.presetId ? 'is-active' : ''}`;
      btn.dataset.presetId = p.id;
      btn.setAttribute('aria-pressed', String(p.id === state.presetId));
      btn.innerHTML = `<strong>${p.name}</strong><small>${p.refCode} · ${p.shotRangeSec[0]}–${p.shotRangeSec[1]} dtk</small>`;
      btn.addEventListener('click', () => {
        state.presetId = p.id;
        state.gradeOverride = null;
        presetGrid.querySelectorAll('.theme-pill').forEach((b) => {
          const act = b === btn;
          b.classList.toggle('is-active', act);
          b.setAttribute('aria-pressed', String(act));
        });
        syncGradeSlidersFromPreset();
        if (state.duration > 0) runAutoEdit(true);
      });
      presetGrid.appendChild(btn);
    });
  }

  // Aspect Ratio Switcher (fast low-res preview canvas, full 1080p on export)
  function syncAspect() {
    const dims = (PRODUCTION_ASPECTS[state.aspect] || PRODUCTION_ASPECTS['9:16']).preview;
    if (compCanvas) {
      compCanvas.width = dims.w;
      compCanvas.height = dims.h;
    }
    if (videoStage) videoStage.dataset.aspect = state.aspect;
    drawEditorFrame();
  }
  syncAspect();

  document.querySelectorAll('.aspect-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.aspect = btn.dataset.aspect;
      document.querySelectorAll('.aspect-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      syncAspect();
    });
  });

  // Grade sliders inside collapsed Advanced panel
  const gradeBind = [
    ['g-exp', 'g-exp-v', 'exposure', (v) => `${v}%`],
    ['g-con', 'g-con-v', 'contrast', (v) => `${v}%`],
    ['g-sat', 'g-sat-v', 'saturation', (v) => `${v}%`],
    ['g-tmp', 'g-tmp-v', 'temperature', (v) => `${v}`],
    ['g-grn', 'g-grn-v', 'grain', (v) => `${v}%`],
    ['g-hal', 'g-hal-v', 'halation', (v) => `${v}%`],
    ['g-vig', 'g-vig-v', 'vignette', (v) => `${v}%`],
  ];

  function syncGradeSlidersFromPreset() {
    const g = getEditPreset(state.presetId).grade;
    gradeBind.forEach(([id, vid, key, fmt]) => {
      const el = document.getElementById(id);
      const vEl = document.getElementById(vid);
      if (el) el.value = g[key];
      if (vEl) vEl.textContent = fmt(g[key]);
    });
  }
  syncGradeSlidersFromPreset();

  gradeBind.forEach(([id, vid, key, fmt]) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      if (!state.gradeOverride) state.gradeOverride = { ...getEditPreset(state.presetId).grade };
      state.gradeOverride[key] = Number(e.target.value);
      const vEl = document.getElementById(vid);
      if (vEl) vEl.textContent = fmt(state.gradeOverride[key]);
      drawEditorFrame();
    });
  });

  tightnessSlider?.addEventListener('input', () => {
    state.tightness = Number(tightnessSlider.value);
    if (tightnessLabel) {
      tightnessLabel.textContent =
        state.tightness < 0.35 ? 'KETAT' : state.tightness > 0.65 ? 'SANTAI' : 'SEIMBANG';
    }
    if (state.duration > 0) runAutoEdit(false);
  });

  document.getElementById('ed-reframe-mode')?.addEventListener('change', (e) => {
    state.reframeMode = e.target.value;
    drawEditorFrame();
  });

  document.getElementById('ed-rotation')?.addEventListener('change', (e) => {
    state.rotationDeg = Number(e.target.value) || 0;
    if (state.plan) state.plan.videoMeta.rotationDeg = state.rotationDeg;
    drawEditorFrame();
  });

  splitCompareBtn?.addEventListener('click', () => {
    state.splitCompare = !state.splitCompare;
    splitCompareBtn.classList.toggle('is-active', state.splitCompare);
    splitCompareBtn.setAttribute('aria-pressed', String(state.splitCompare));
    drawEditorFrame();
  });

  safeZoneBtn?.addEventListener('click', () => {
    state.showSafeZone = !state.showSafeZone;
    safeZoneBtn.classList.toggle('is-active', state.showSafeZone);
    drawEditorFrame();
  });

  nextDecisionBtn?.addEventListener('click', () => {
    if (!state.plan?.decisions?.length) return;
    const activeDecs = state.plan.decisions.filter((d) => d.active);
    const next = activeDecs.find((d) => (d.timelineStart ?? 0) > state.timelineCursor + 0.05) || activeDecs[0];
    if (!next) return;
    seekTimeline(next.timelineStart ?? 0);
    edStatus.textContent = `Keputusan: ${next.label} — Alasan: ${next.reason}`;
  });

  // B-roll user upload slot
  document.getElementById('broll-file-input')?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await new Promise((r) => (img.onload = r));
      const baseName = file.name.replace(/\.[^.]+$/, '');
      state.brollAssets.push({
        id: `broll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        tags: baseName.split(/[\s_-]+/).filter(Boolean),
        element: img,
      });
    }
    if (brollListEl) {
      brollListEl.innerHTML = state.brollAssets.length
        ? state.brollAssets.map((b) => `<span class="chip-btn">${b.name}</span>`).join('')
        : '<span class="chapter-empty">Belum ada media B-roll.</span>';
    }
    if (state.duration > 0) runAutoEdit(true);
  });

  document.getElementById('bgm-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    document.getElementById('bgm-filename').textContent = file.name;
    try {
      state.bgmBuffer = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
    } catch {
      edStatus.textContent = 'GALAT: Berkas BGM tidak dapat didekode browser.';
    }
  });

  function drawEditorFrame() {
    if (!compCtx || !compCanvas) return;
    const activePlan = state.plan || {
      preset: getEditPreset(state.presetId),
      clips: [],
      decisions: [],
      overlays: [],
      timelineWords: [],
      videoMeta: { rotationDeg: state.rotationDeg },
    };
    renderProductionFrame({
      ctx: compCtx,
      video: videoEl,
      width: compCanvas.width,
      height: compCanvas.height,
      plan: activePlan,
      timelineTime: state.timelineCursor,
      gradeOverride: state.gradeOverride,
      aspect: state.aspect,
      reframeMode: state.reframeMode,
      splitCompare: state.splitCompare,
      subjectCenter: state.subjectCenter,
      showSafeZoneGuides: state.showSafeZone,
    });
    if (edTimecode) {
      const tlDur = state.plan ? getTimelineDuration(state.plan.clips) : state.duration;
      edTimecode.textContent = `${fmtTimecode(state.timelineCursor)} / ${fmtTimecode(tlDur)}`;
    }
  }

  function seekTimeline(tlSec) {
    const tlDur = state.plan ? getTimelineDuration(state.plan.clips) : state.duration;
    state.timelineCursor = Math.max(0, Math.min(tlDur || 0, tlSec));
    if (state.plan?.clips?.length && videoEl) {
      const map = timelineToSourceTime(state.plan.clips, state.timelineCursor);
      if (map) {
        videoEl.currentTime = map.sourceTime;
        state.selectedClipIdx = map.clipIndex;
      }
    } else if (videoEl) {
      videoEl.currentTime = state.timelineCursor;
    }
    drawEditorFrame();
    drawMultiTrackTimeline();
  }

  function drawMultiTrackTimeline() {
    if (!mtCtx || !mtCanvas) return;
    const baseW = 1080;
    mtCanvas.width = Math.round(baseW * state.zoomTimeline);
    const w = mtCanvas.width;
    const h = mtCanvas.height;
    mtCtx.clearRect(0, 0, w, h);

    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const accent = isDark ? '#c6f432' : '#c82333';
    const ink = isDark ? '#edebe3' : '#0d0d0d';
    const railBg = isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';

    const tracks = [
      { label: 'V1 SHOTS', y: 18, h: 36 },
      { label: 'A1 AUDIO', y: 60, h: 36 },
      { label: 'D1 KEPUTUSAN', y: 102, h: 34 },
    ];
    tracks.forEach((tr) => {
      mtCtx.fillStyle = railBg;
      mtCtx.fillRect(0, tr.y, w, tr.h);
      mtCtx.fillStyle = isDark ? 'rgba(237,235,227,0.45)' : 'rgba(13,13,13,0.45)';
      mtCtx.font = '500 10px "DM Mono", monospace';
      mtCtx.fillText(tr.label, 8, tr.y + 13);
    });

    const tlDur = state.plan ? getTimelineDuration(state.plan.clips) : state.duration;
    if (!tlDur) return;
    const toX = (sec) => (sec / tlDur) * w;

    // V1 Active Shots
    let cursor = 0;
    (state.plan?.clips || []).forEach((clip, idx) => {
      if (!clip.active) return;
      const dur = (clip.end - clip.start) / (clip.speed || 1);
      const x1 = toX(cursor);
      const cw = Math.max(4, toX(cursor + dur) - x1);
      mtCtx.fillStyle =
        idx === state.selectedClipIdx
          ? accent
          : isDark
            ? 'rgba(198,244,50,0.52)'
            : 'rgba(200,35,51,0.65)';
      mtCtx.fillRect(x1, 20, cw - 2, 32);
      mtCtx.fillStyle = isDark ? '#0b0f0c' : '#fdf5ee';
      mtCtx.font = '600 10px "DM Mono", monospace';
      mtCtx.fillText(clip.punchScale > 1.02 ? `${clip.label} Z` : clip.label, x1 + 6, 40);
      cursor += dur;
    });

    // A1 Waveform
    if (state.plan?.rmsTrack?.length) {
      mtCtx.fillStyle = isDark ? 'rgba(237,235,227,0.68)' : 'rgba(13,13,13,0.58)';
      const step = w / state.plan.rmsTrack.length;
      state.plan.rmsTrack.forEach((rms, i) => {
        const bh = Math.max(2, Math.min(30, rms * 105));
        mtCtx.fillRect(i * step, 78 - bh / 2, Math.max(1.5, step - 1), bh);
      });
    }

    // D1 Decision Markers
    (state.plan?.decisions || []).forEach((dec) => {
      if (!dec.active) return;
      const x1 = toX(dec.timelineStart ?? 0);
      const dw = Math.max(10, toX(dec.timelineEnd ?? (dec.timelineStart ?? 0) + 0.35) - x1);
      mtCtx.fillStyle =
        dec.type === 'keyword-card'
          ? '#f4c430'
          : dec.type === 'punch-in'
            ? '#38bdf8'
            : dec.type === 'transition'
              ? '#fb923c'
              : 'rgba(128,128,128,0.45)';
      mtCtx.fillRect(x1, 106, dw, 26);
      mtCtx.fillStyle = '#0d0d0d';
      mtCtx.font = '600 9px "DM Mono", monospace';
      mtCtx.fillText(dec.label.slice(0, 12), x1 + 4, 122);
    });

    // Playhead
    const px = toX(state.timelineCursor);
    mtCtx.fillStyle = accent;
    mtCtx.fillRect(px - 1, 0, 2, h);
    mtCtx.fillStyle = ink;
    mtCtx.beginPath();
    mtCtx.moveTo(px - 6, 0);
    mtCtx.lineTo(px + 6, 0);
    mtCtx.lineTo(px, 10);
    mtCtx.closePath();
    mtCtx.fill();
  }

  function renderDecisionList() {
    if (!decisionListEl) return;
    const decs = state.plan?.decisions || [];
    if (!decs.length) {
      decisionListEl.innerHTML = '<span class="chapter-empty">Belum ada keputusan otomatis. Klik "AUTO EDIT".</span>';
      return;
    }

    decisionListEl.innerHTML = '';
    decs.forEach((dec) => {
      const card = document.createElement('div');
      card.className = `dec-card ${dec.active ? '' : 'is-muted'}`;

      const top = document.createElement('div');
      top.className = 'dec-card-top';
      top.innerHTML = `
        <button type="button" class="chapter-jump">${(dec.timelineStart ?? 0).toFixed(2)} dtk · ${dec.label}</button>
        <span class="dec-reason">Alasan: ${dec.reason}</span>
      `;
      top.querySelector('.chapter-jump')?.addEventListener('click', () => seekTimeline(dec.timelineStart ?? 0));

      const actions = document.createElement('div');
      actions.className = 'dec-card-actions';

      if (dec.type === 'keyword-card' && dec.overlayId) {
        const ov = state.plan.overlays.find((o) => o.id === dec.overlayId);
        if (ov) {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.className = 'chapter-input';
          inp.value = ov.text;
          inp.setAttribute('aria-label', `Edit teks ${dec.label}`);
          inp.addEventListener('input', (e) => {
            ov.text = e.target.value;
            dec.label = `Kartu: ${e.target.value}`;
            drawEditorFrame();
          });
          actions.appendChild(inp);
        }
      }

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn-outline btn-compact';
      toggleBtn.textContent = dec.active ? 'HAPUS' : 'PULIHKAN';
      toggleBtn.addEventListener('click', () => {
        pushHistory();
        dec.active = !dec.active;
        if (dec.type === 'keyword-card' && dec.overlayId) {
          const ov = state.plan.overlays.find((o) => o.id === dec.overlayId);
          if (ov) ov.hidden = !dec.active;
        }
        renderDecisionList();
        drawMultiTrackTimeline();
        drawEditorFrame();
      });
      actions.appendChild(toggleBtn);

      card.append(top, actions);
      decisionListEl.appendChild(card);
    });
  }

  function enableEditorControls() {
    [
      edPlayBtn,
      autoEditBtn,
      edExportMp4,
      edExportWebm,
      edExportEdl,
      edExportSrt,
      edExportJson,
      tlSplitBtn,
      tlDelBtn,
      nextDecisionBtn,
    ].forEach((el) => {
      if (el) el.disabled = false;
    });
  }

  function runAutoEdit(saveHistory = true) {
    if (!state.duration && !state.videoAudioBuffer) return;
    if (saveHistory && state.plan) pushHistory();

    state.plan = buildAutoEditPlan({
      duration: state.duration || state.videoAudioBuffer?.duration || 0,
      audioBuffer: state.videoAudioBuffer,
      words: state.importedWords,
      presetId: state.presetId,
      tightness: state.tightness,
      brollAssets: state.brollAssets,
      aspect: state.aspect,
      videoMeta: {
        width: videoEl?.videoWidth || 1080,
        height: videoEl?.videoHeight || 1920,
        rotationDeg: state.rotationDeg,
      },
    });

    state.timelineCursor = 0;
    enableEditorControls();
    renderDecisionList();
    drawMultiTrackTimeline();
    drawEditorFrame();

    const p = state.plan;
    edStatus.textContent =
      `AUTO EDIT SELESAI (${p.preset.name}) · ${p.clips.length} shot (rata-rata ${p.avgShotSec} dtk) · ` +
      `${p.decisions.length} keputusan · Durasi ${p.sourceDuration} dtk → ${p.timelineDuration} dtk`;
  }

  autoEditBtn?.addEventListener('click', () => runAutoEdit(true));

  // Scrubbing on multi-track timeline
  let scrubbing = false;
  function scrubFromPointer(e) {
    if (!mtCanvas) return;
    const tlDur = state.plan ? getTimelineDuration(state.plan.clips) : state.duration;
    if (!tlDur) return;
    const rect = mtCanvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekTimeline(ratio * tlDur);
  }
  mtCanvas?.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    mtCanvas.setPointerCapture(e.pointerId);
    scrubFromPointer(e);
  });
  mtCanvas?.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubFromPointer(e);
  });
  mtCanvas?.addEventListener('pointerup', () => (scrubbing = false));

  document.getElementById('tl-zoom')?.addEventListener('input', (e) => {
    state.zoomTimeline = Number(e.target.value);
    drawMultiTrackTimeline();
  });

  function splitAtCursor() {
    if (!state.plan?.clips?.length) return;
    const map = timelineToSourceTime(state.plan.clips, state.timelineCursor);
    if (!map) return;
    const clip = map.clip;
    if (clip.end - clip.start < 0.24) return;
    const splitPt =
      map.sourceTime > clip.start + 0.1 && map.sourceTime < clip.end - 0.1
        ? map.sourceTime
        : Number(((clip.start + clip.end) / 2).toFixed(3));
    pushHistory();
    const right = { ...clip, id: `clip-${Date.now()}`, label: `${clip.label}B`, start: splitPt };
    clip.end = splitPt;
    const idx = state.plan.clips.indexOf(clip);
    state.plan.clips.splice(idx + 1, 0, right);
    drawMultiTrackTimeline();
    edStatus.textContent = `Shot di-split. Total ${state.plan.clips.length} shot.`;
  }

  function toggleSelectedClip() {
    const c = state.plan?.clips?.[state.selectedClipIdx];
    if (!c) return;
    pushHistory();
    c.active = !c.active;
    state.plan.timelineDuration = getTimelineDuration(state.plan.clips);
    drawMultiTrackTimeline();
    edStatus.textContent = c.active ? `${c.label} dipulihkan.` : `${c.label} dibuang (bisa dipulihkan via Undo).`;
  }

  tlSplitBtn?.addEventListener('click', splitAtCursor);
  tlDelBtn?.addEventListener('click', toggleSelectedClip);
  tlUndoBtn?.addEventListener('click', undo);
  tlRedoBtn?.addEventListener('click', redo);

  window.addEventListener('keydown', (e) => {
    if (document.getElementById('panel-editor')?.hidden) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      splitAtCursor();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      toggleSelectedClip();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    }
  });

  // Load user video
  document.getElementById('video-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    videoEl.pause();
    videoEl.src = URL.createObjectURL(file);
    videoStage?.classList.add('has-video');
    edStatus.textContent = `Memuat dan menganalisis ${file.name}...`;

    await new Promise((res) => {
      if (videoEl.readyState >= 1) return res();
      const timer = setTimeout(res, 2000);
      videoEl.addEventListener('loadedmetadata', () => {
        clearTimeout(timer);
        res();
      }, { once: true });
    });
    state.duration = videoEl.duration || 0;
    state.subjectCenter = estimateSubjectCenter(videoEl);

    try {
      state.videoAudioBuffer = await getAudioCtx().decodeAudioData(await file.arrayBuffer());
    } catch {
      state.videoAudioBuffer = null;
    }
    runAutoEdit(false);
  });

  // 1-Click Synthetic Demo Video
  const demoBtn = document.getElementById('video-demo-btn');
  demoBtn?.addEventListener('click', async () => {
    demoBtn.disabled = true;
    demoBtn.textContent = 'MEMBUAT DEMO...';
    edStatus.textContent = 'Membuat video demo lokal...';
    try {
      const { blob, audioBuffer } = await generateDemoVideo(getAudioCtx());
      state.videoAudioBuffer = audioBuffer;
      state.duration = audioBuffer.duration;
      if (blob && blob.size > 0) {
        videoEl.src = URL.createObjectURL(blob);
        videoStage?.classList.add('has-video');
        await new Promise((res) => {
          if (videoEl.readyState >= 2) return res();
          const timer = setTimeout(res, 1500);
          videoEl.addEventListener('loadeddata', () => {
            clearTimeout(timer);
            res();
          }, { once: true });
        });
      }
      runAutoEdit(false);
    } catch {
      edStatus.textContent = 'GALAT: Gagal membuat video demo di browser ini.';
    } finally {
      demoBtn.textContent = 'LOAD DEMO VIDEO';
      demoBtn.disabled = false;
    }
  });

  // Real-time Smart Playback Loop
  function stopPlayback() {
    cancelAnimationFrame(compRaf);
    state.smartPlay = false;
    if (videoEl && !videoEl.paused) videoEl.pause();
    if (edPlayBtn) edPlayBtn.textContent = 'SMART PLAY';
  }

  function playLoop() {
    if (!state.smartPlay || !state.plan) return;
    const tlDur = getTimelineDuration(state.plan.clips);
    const elapsed = (performance.now() - playAnchorPerf) / 1000;
    state.timelineCursor = playAnchorTimeline + elapsed;
    if (state.timelineCursor >= tlDur) {
      state.timelineCursor = 0;
      stopPlayback();
      drawEditorFrame();
      drawMultiTrackTimeline();
      return;
    }

    const map = timelineToSourceTime(state.plan.clips, state.timelineCursor);
    if (map && videoEl && Math.abs(videoEl.currentTime - map.sourceTime) > 0.14) {
      videoEl.currentTime = map.sourceTime;
    }
    drawEditorFrame();
    drawMultiTrackTimeline();
    compRaf = requestAnimationFrame(playLoop);
  }

  edPlayBtn?.addEventListener('click', async () => {
    if (!state.plan?.clips?.length) return;
    if (state.smartPlay) {
      stopPlayback();
      return;
    }
    state.smartPlay = true;
    playAnchorTimeline = state.timelineCursor >= getTimelineDuration(state.plan.clips) - 0.05 ? 0 : state.timelineCursor;
    playAnchorPerf = performance.now();
    const map = timelineToSourceTime(state.plan.clips, playAnchorTimeline);
    if (map && videoEl) videoEl.currentTime = map.sourceTime;
    try {
      await videoEl.play();
    } catch {
      /* headless autoplay fallback */
    }
    edPlayBtn.textContent = 'STOP';
    playLoop();
  });

  // Primary Export: Deterministic MP4 (1080p) via WebCodecs + mp4-muxer
  edExportMp4?.addEventListener('click', async () => {
    if (!state.plan || state.exporting) return;
    stopPlayback();
    state.exporting = true;
    edExportMp4.disabled = true;
    edExportMp4.textContent = 'MERENDER MP4...';
    if (exportProgressFill) exportProgressFill.style.transform = 'scaleX(0.05)';

    try {
      const res = await exportTimelineToMp4({
        video: videoEl,
        plan: state.plan,
        sourceAudioBuffer: state.videoAudioBuffer,
        bgmBuffer: state.bgmBuffer,
        bgmVolume: Number(document.getElementById('mix-bgm')?.value ?? 22) / 100,
        gradeOverride: state.gradeOverride,
        aspect: state.aspect,
        reframeMode: state.reframeMode,
        fps: 30,
        onProgress: ({ pct, etaSec, stage }) => {
          if (exportProgressFill) exportProgressFill.style.transform = `scaleX(${pct / 100})`;
          const eta = etaSec !== null ? ` · sisa ~${etaSec} dtk` : '';
          edStatus.textContent = `${stage} (${pct}%${eta})`;
        },
      });
      downloadBlob(res.blob, `DeLo-${state.presetId}-${state.aspect.replace(':', 'x')}.mp4`);
      edStatus.textContent = `EKSPOR MP4 SELESAI (${res.width}x${res.height} · ${res.encoder} · ${res.audioMetrics.integratedLufs} LUFS)`;
    } catch (err) {
      edStatus.textContent = `GALAT EKSPOR MP4: ${err.message} (Gunakan tombol .WEBM sebagai cadangan).`;
    } finally {
      state.exporting = false;
      edExportMp4.disabled = false;
      edExportMp4.textContent = 'EXPORT .MP4 (1080P) ↓';
    }
  });

  // Fallback WebM export
  edExportWebm?.addEventListener('click', async () => {
    if (!state.plan || state.exporting) return;
    stopPlayback();
    state.exporting = true;
    edExportWebm.disabled = true;
    try {
      const stream = compCanvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ? 'video/webm;codecs=vp8' : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime });
      const chunks = [];
      rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
      const done = new Promise((r) => {
        rec.onstop = () => {
          downloadBlob(new Blob(chunks, { type: mime }), `DeLo-${state.presetId}-${state.aspect.replace(':', 'x')}.webm`);
          r();
        };
      });
      rec.start(120);
      const tlDur = Math.min(30, getTimelineDuration(state.plan.clips));
      const frames = Math.max(1, Math.round(tlDur * 24));
      for (let f = 0; f < frames; f++) {
        seekTimeline(f / 24);
        await new Promise((r) => setTimeout(r, 42));
      }
      rec.stop();
      await done;
      edStatus.textContent = 'EKSPOR .WEBM SELESAI.';
    } catch {
      edStatus.textContent = 'GALAT: Ekspor .WEBM gagal di browser ini.';
    } finally {
      state.exporting = false;
      edExportWebm.disabled = false;
    }
  });

  edExportEdl?.addEventListener('click', () => {
    if (!state.plan) return;
    const edl = generateCMX3600EDL(
      { clips: state.plan.clips, overlays: state.plan.overlays, jlCutMs: state.plan.jlCutMs },
      `DELO_${state.presetId.toUpperCase()}`
    );
    downloadBlob(new Blob([edl], { type: 'text/plain' }), `DeLo-${state.presetId}.edl`);
    edStatus.textContent = 'CMX 3600 .EDL DIEKSPOR.';
  });

  edExportSrt?.addEventListener('click', () => {
    if (!state.plan) return;
    const srt = generateTimelineSrt(state.plan);
    downloadBlob(new Blob([srt || ''], { type: 'text/plain;charset=utf-8' }), `DeLo-${state.presetId}.srt`);
    edStatus.textContent = 'SUBTITLE .SRT DIEKSPOR.';
  });

  edExportJson?.addEventListener('click', () => {
    if (!state.plan) return;
    downloadBlob(
      new Blob([JSON.stringify(state.plan, null, 2)], { type: 'application/json' }),
      `DeLo-Project-${state.presetId}.json`
    );
    edStatus.textContent = 'PROYEK .JSON DIEKSPOR.';
  });

  // Expose programmatic hook for QA automation (qa/test-edit.mjs)
  window.__DELO_EDITOR__ = {
    getState: () => state,
    setWords: (words) => {
      state.importedWords = words || [];
    },
    setPreset: (id) => {
      state.presetId = id;
    },
    setAspect: (asp) => {
      state.aspect = asp;
      syncAspect();
    },
    setRotation: (deg) => {
      state.rotationDeg = deg;
    },
    runAutoEdit: () => runAutoEdit(false),
    exportMp4Blob: async () =>
      exportTimelineToMp4({
        video: videoEl,
        plan: state.plan,
        sourceAudioBuffer: state.videoAudioBuffer,
        bgmBuffer: state.bgmBuffer,
        gradeOverride: state.gradeOverride,
        aspect: state.aspect,
        reframeMode: state.reframeMode,
        fps: 30,
      }),
  };

  return {
    onThemeChange: () => {
      drawMultiTrackTimeline();
      drawEditorFrame();
    },
    receivePersonaTranscript: ({ audioBuffer, words }) => {
      state.importedWords = words || [];
      if (audioBuffer && !state.videoAudioBuffer) {
        state.videoAudioBuffer = audioBuffer;
        state.duration = audioBuffer.duration;
      }
      if (state.duration > 0) runAutoEdit(true);
    },
  };
}
