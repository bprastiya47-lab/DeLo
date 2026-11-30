/**
 * Shared Studio Utilities (used across DeLo Studio modules)
 */

let sharedAudioCtx = null;

export function getAudioCtx() {
  if (!sharedAudioCtx) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    sharedAudioCtx = new AudioContextCtor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function initTabSwitcher({ validTabs, defaultTab = 'clean', syncHash = true, onChange } = {}) {
  const buttons = Array.from(document.querySelectorAll('[data-tab]'));
  const panels = Array.from(document.querySelectorAll('[data-panel]'));

  function activate(id, updateHash = syncHash) {
    const target = validTabs.includes(id) ? id : defaultTab;
    buttons.forEach((btn) => {
      const act = btn.dataset.tab === target;
      btn.classList.toggle('is-active', act);
      btn.setAttribute('aria-selected', String(act));
    });
    panels.forEach((panel) => {
      const act = panel.dataset.panel === target;
      panel.classList.toggle('is-active', act);
      panel.hidden = !act;
    });
    if (updateHash && window.location.hash !== `#${target}`) {
      history.replaceState(null, '', `#${target}`);
    }
    onChange?.(target);
  }

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => activate(btn.dataset.tab));
  });

  if (syncHash) {
    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace('#', '');
      if (validTabs.includes(h)) activate(h, false);
    });
    const initHash = window.location.hash.replace('#', '');
    activate(validTabs.includes(initHash) ? initHash : defaultTab, false);
  } else {
    activate(defaultTab, false);
  }

  return { activate };
}

export function drawWaveformCanvas(canvas, audioBuffer, { useProcessed = true, progress = 0, bars = 140 } = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  const mainCol = isDark ? '#c6f432' : '#c82333';
  const origCol = isDark ? 'rgba(237,235,227,0.5)' : 'rgba(13,13,13,0.42)';

  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  if (!audioBuffer) return;
  const data = audioBuffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / bars));
  const bw = w / bars;

  ctx.fillStyle = useProcessed ? mainCol : origCol;
  for (let i = 0; i < bars; i++) {
    let max = 0;
    const start = i * step;
    for (let j = 0; j < step; j++) {
      const a = Math.abs(data[start + j] || 0);
      if (a > max) max = a;
    }
    const bh = Math.max(3, max * (h * 0.86));
    ctx.fillRect(i * bw + 1, (h - bh) / 2, Math.max(2, bw - 2.5), bh);
  }

  if (progress > 0) {
    const px = Math.max(0, Math.min(w, progress * w));
    ctx.fillStyle = isDark ? '#ffffff' : '#0d0d0d';
    ctx.fillRect(px, 0, 2, h);
  }
}

export function createMicRecorder({ onStart, onStop, onError } = {}) {
  let recorder = null;

  return {
    isRecording() {
      return Boolean(recorder && recorder.state === 'recording');
    },
    async toggle() {
      if (recorder && recorder.state === 'recording') {
        recorder.stop();
        return false;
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
          recorder = null;
          await onStop?.(blob);
        };
        rec.start();
        recorder = rec;
        onStart?.();
        return true;
      } catch (err) {
        onError?.(err);
        return false;
      }
    },
  };
}
