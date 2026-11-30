/**
 * DeLo Cinematic Fine-Art Preloader Intro (4.0s HTML5 Canvas)
 * Matches intro-preview.html exact visual polish & easing:
 * - Phase 1 (0.00s - 0.72s): Plucked Acoustic String splitting into 3 harmonics on Obsidian (#070807)
 * - Phase 2 (0.55s - 1.92s): 22 Topographic Soundwave Ribbons + "SILENCE THE NOISE." -> "SHAPE THE FRAME."
 * - Phase 3 (1.92s - 2.95s): Masked "DeLo" rise + Porcelain Inversion Iris (#FDF5EE / #0D0D0D + #C82333 rim)
 * - Phase 4 (2.95s - 4.00s): 6 Staggered Architectural Gallery Shutters lifting symmetrically to reveal live page
 */

const FONT_DISP = '"Syne", "Segoe UI Variable Display", system-ui, sans-serif';
const FONT_MONO = '"DM Mono", "Cascadia Mono", monospace';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const invLerp = (a, b, v) => clamp((v - a) / (b - a), 0, 1);
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOutQuart = (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2);
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

const STORAGE_KEY = 'delo_intro_seen';

export class CinematicIntro {
  constructor({ overlayEl, canvasEl, skipBtn, onStart, onComplete }) {
    this.overlay = overlayEl;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.skipBtn = skipBtn;
    this.onStart = onStart;
    this.onComplete = onComplete;

    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.DPR = Math.min(window.devicePixelRatio || 1, 2);
    this.rafId = 0;
    this.active = false;
    this.startTime = 0;

    // Offscreen buffer for crisp 6-column staggered shutter slicing
    this.introBuf = document.createElement('canvas');
    this.introCtx = this.introBuf.getContext('2d');

    // Pre-generated subtle organic 35mm film grain tile
    this.grainCanvas = document.createElement('canvas');
    this.grainCanvas.width = 160;
    this.grainCanvas.height = 160;
    const gctx = this.grainCanvas.getContext('2d');
    const gImg = gctx.createImageData(160, 160);
    for (let i = 0; i < gImg.data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
      gImg.data[i] = v;
      gImg.data[i + 1] = v;
      gImg.data[i + 2] = v;
      gImg.data[i + 3] = 15;
    }
    gctx.putImageData(gImg, 0, 0);

    this.onResize = () => this.resize();
    window.addEventListener('resize', this.onResize);
    this.skipBtn?.addEventListener('click', () => this.finish());
    this.resize();
  }

  static hasSeen() {
    try {
      return sessionStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  static markSeen() {
    try {
      sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      /* noop */
    }
  }

  resize() {
    this.W = Math.max(1, window.innerWidth);
    this.H = Math.max(1, window.innerHeight);
    this.DPR = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = this.W * this.DPR;
    this.canvas.height = this.H * this.DPR;
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.ctx.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);

    this.introBuf.width = this.W;
    this.introBuf.height = this.H;
  }

  drawFilmGrain(ctx, t) {
    ctx.save();
    ctx.globalAlpha = 0.65;
    const ox = Math.floor((Math.sin(t * 73) * 0.5 + 0.5) * 80);
    const oy = Math.floor((Math.cos(t * 59) * 0.5 + 0.5) * 80);
    const pat = ctx.createPattern(this.grainCanvas, 'repeat');
    ctx.translate(-ox, -oy);
    ctx.fillStyle = pat;
    ctx.fillRect(ox, oy, this.W + 160, this.H + 160);
    ctx.restore();
  }

  drawGridLines(ctx, color) {
    const padX = Math.max(24, this.W * 0.045);
    const cols = 12;
    const step = (this.W - padX * 2) / cols;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let i = 0; i <= cols; i++) {
      const x = padX + i * step;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.H);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawPorcelainAura(ctx, t, alpha = 1) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const cx = this.W * (0.52 + Math.sin(t * 0.65) * 0.04);
    const cy = this.H * (0.54 + Math.cos(t * 0.5) * 0.03);
    const r = Math.min(this.W, this.H) * 0.52;
    const g = ctx.createRadialGradient(cx, cy, r * 0.04, cx, cy, r);
    g.addColorStop(0, 'rgba(224, 102, 92, 0.44)');
    g.addColorStop(0.48, 'rgba(244, 184, 152, 0.30)');
    g.addColorStop(1, 'rgba(253, 245, 238, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  }

  drawTopographicWaves(ctx, t, intensity) {
    if (intensity <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = intensity;
    const lines = 22;
    for (let i = 0; i < lines; i++) {
      const frac = i / (lines - 1);
      const depth = (frac - 0.5) * 2;
      const baseY = this.H * 0.5 + depth * (this.H * 0.34);
      const amp = (28 + Math.sin(t * 2.8 + i * 0.45) * 24) * (1.15 - Math.abs(depth) * 0.65);

      ctx.beginPath();
      const steps = 64;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const x = u * this.W;
        const env = Math.sin(u * Math.PI);
        const wave =
          Math.sin(u * Math.PI * (3.2 + frac * 1.5) - t * 3.8 + i * 0.35) * amp * env +
          Math.cos(u * Math.PI * 6.0 + t * 2.2 - i * 0.2) * (amp * 0.28) * env;
        const y = baseY + wave;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      if (i === 10 || i === 11) {
        ctx.strokeStyle = 'rgba(200, 35, 51, 0.92)';
        ctx.lineWidth = 2.2;
      } else if (i % 4 === 0) {
        ctx.strokeStyle = 'rgba(244, 184, 152, 0.42)';
        ctx.lineWidth = 1.4;
      } else {
        ctx.strokeStyle = `rgba(253, 245, 238, ${0.08 + (1 - Math.abs(depth)) * 0.18})`;
        ctx.lineWidth = 1.0;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawIntroWordmark(ctx, t, color, accentColor) {
    const letters = ['D', 'e', 'L', 'o'];
    const wordSize = Math.min(196, Math.max(72, this.W * 0.145));
    ctx.font = `800 ${wordSize}px ${FONT_DISP}`;
    const totalW = ctx.measureText('DeLo').width;
    let curX = this.W / 2 - totalW / 2;
    const baseY = this.H / 2 + wordSize * 0.33;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, baseY - wordSize * 1.05, this.W, wordSize * 1.15);
    ctx.clip();

    letters.forEach((ch, idx) => {
      const lp = easeOutExpo(invLerp(1.62 + idx * 0.06, 2.18 + idx * 0.06, t));
      const yOff = (1 - lp) * (wordSize * 1.15);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(ch, curX, baseY + yOff);
      curX += ctx.measureText(ch).width;
    });
    ctx.restore();

    // Signature crimson bar locking under "Lo"
    const barP = easeOutExpo(invLerp(2.02, 2.48, t));
    ctx.fillStyle = accentColor;
    ctx.fillRect(this.W / 2 + totalW * 0.06, baseY + 18, totalW * 0.44 * barP, 5.5);

    const subP = easeOutCubic(invLerp(2.15, 2.55, t));
    ctx.save();
    ctx.globalAlpha = subP;
    ctx.fillStyle = color === '#0d0d0d' ? 'rgba(13,13,13,0.52)' : 'rgba(253,245,238,0.55)';
    const subSize = this.W < 520 ? 10 : 13;
    ctx.font = `500 ${subSize}px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText('PRECISION AUDIO · VOICE 85% · CINEMA AUTO-EDIT', this.W / 2, baseY + 56);
    ctx.restore();
  }

  drawIntroScene(ctx, t) {
    const { W, H } = this;

    // 1. Deep velvet obsidian background
    ctx.fillStyle = '#070807';
    ctx.fillRect(0, 0, W, H);
    this.drawGridLines(ctx, 'rgba(253, 245, 238, 0.045)');

    // Phase 1 (0.00s - 0.72s): Plucked Acoustic String splitting into 3 harmonics
    if (t < 0.85) {
      const pluckP = invLerp(0.08, 0.85, t);
      const decay = Math.exp(-pluckP * 4.2);
      const drawP = easeOutExpo(invLerp(0.0, 0.25, t));
      const layers = [
        { col: '#fdf5ee', freq: 2, amp: 58, w: 2.2 },
        { col: '#f2b8a8', freq: 3, amp: 40, w: 1.6 },
        { col: '#c82333', freq: 5, amp: 26, w: 1.8 },
      ];
      layers.forEach((ly, idx) => {
        ctx.beginPath();
        const xStart = W * 0.5 * (1 - drawP);
        const xEnd = W - xStart;
        for (let s = 0; s <= 80; s++) {
          const u = s / 80;
          const x = lerp(xStart, xEnd, u);
          const env = Math.sin(u * Math.PI);
          const y = H / 2 + Math.sin(u * Math.PI * ly.freq) * Math.cos(t * (42 + idx * 11)) * ly.amp * decay * env;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = ly.col;
        ctx.lineWidth = ly.w;
        ctx.stroke();
      });
    }

    // Phase 2 (0.55s - 1.92s): 22 Topographic Soundwave Ribbons + Flash Statements
    const waveIn = easeOutCubic(invLerp(0.5, 0.95, t));
    const waveOut = 1 - easeOutCubic(invLerp(1.85, 2.35, t));
    this.drawTopographicWaves(ctx, t, waveIn * waveOut);

    if (t >= 0.65 && t < 1.62) {
      const phrase = t < 1.15 ? 'SILENCE THE NOISE.' : 'SHAPE THE FRAME.';
      const localT = t < 1.15 ? invLerp(0.65, 0.85, t) : invLerp(1.15, 1.35, t);
      const p = easeOutExpo(localT);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = '#fdf5ee';
      ctx.font = `800 ${Math.min(72, Math.max(28, W * 0.056))}px ${FONT_DISP}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(phrase, W / 2, H / 2 + (1 - p) * 22);
      ctx.restore();
    }

    // Ivory "DeLo" before inversion iris
    if (t >= 1.6) {
      this.drawIntroWordmark(ctx, t, '#fdf5ee', '#c82333');
    }

    // Phase 3 (1.92s - 2.95s): The Porcelain Inversion Iris
    if (t >= 1.92) {
      const irisP = easeInOutQuart(invLerp(1.92, 2.72, t));
      const maxR = Math.hypot(W, H) * 0.62;
      const r = irisP * maxR;

      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2);
      ctx.clip();

      ctx.fillStyle = '#fdf5ee';
      ctx.fillRect(0, 0, W, H);
      this.drawPorcelainAura(ctx, t, 0.92);
      this.drawGridLines(ctx, 'rgba(13, 13, 13, 0.06)');
      this.drawIntroWordmark(ctx, t, '#0d0d0d', '#c82333');
      ctx.restore();

      if (irisP < 0.98) {
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(200, 35, 51, 0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Corner Precision Telemetry
    const padX = Math.max(22, W * 0.055);
    const darkUI = t < 2.25;
    ctx.save();
    ctx.font = `500 ${W < 520 ? 11 : 13}px ${FONT_MONO}`;
    ctx.fillStyle = darkUI ? 'rgba(253,245,238,0.48)' : 'rgba(13,13,13,0.48)';
    ctx.textAlign = 'left';
    ctx.fillText('DELO // FINE-ART STUDIO', padX, 46);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#c82333';
    const pct = Math.min(100, Math.round(easeInOutQuart(invLerp(0.0, 2.3, t)) * 100));
    ctx.fillText(`${String(pct).padStart(3, '0')}%`, W - padX, 46);
    ctx.restore();

    this.drawFilmGrain(ctx, t);
  }

  renderFrameAt(t) {
    const { W, H, ctx, introBuf, introCtx } = this;
    const shutterStart = 2.95;

    if (t < shutterStart) {
      this.drawIntroScene(ctx, t);
      return;
    }

    // Phase 4 (2.95s - 4.00s): 6 Staggered Architectural Gallery Shutters lifting over TRANSPARENT canvas
    // so the REAL live DeLo Studio Fine-Art Landing Page is revealed underneath!
    introCtx.setTransform(1, 0, 0, 1, 0, 0);
    introCtx.clearRect(0, 0, W, H);
    this.drawIntroScene(introCtx, t);

    ctx.clearRect(0, 0, W, H);

    const cols = 6;
    const colW = Math.ceil(W / cols);
    for (let i = 0; i < cols; i++) {
      const distCenter = Math.abs(i - 2.5);
      const delay = distCenter * 0.085;
      const p = easeInOutQuart(invLerp(shutterStart + delay, shutterStart + delay + 0.68, t));
      if (p >= 1) continue;
      const x = i * colW;
      const liftY = -H * p;
      ctx.drawImage(introBuf, x, 0, colW, H, x, liftY, colW, H);
      ctx.fillStyle = '#c82333';
      ctx.fillRect(x, H + liftY - 2, colW, 2);
    }
  }

  play() {
    if (!this.overlay) return;
    cancelAnimationFrame(this.rafId);
    this.active = true;
    this.overlay.classList.remove('is-done');
    this.overlay.style.display = 'block';
    if (this.skipBtn) this.skipBtn.style.opacity = '1';
    this.resize();
    this.onStart?.();
    this.startTime = performance.now();

    const tick = (now) => {
      if (!this.active) return;
      const elapsed = (now - this.startTime) / 1000;
      if (elapsed >= 2.95 && this.skipBtn) {
        this.skipBtn.style.opacity = '0';
      }
      if (elapsed >= 4.0) {
        this.finish();
        return;
      }
      this.renderFrameAt(elapsed);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  finish() {
    if (!this.active && this.overlay?.classList.contains('is-done')) return;
    this.active = false;
    cancelAnimationFrame(this.rafId);
    CinematicIntro.markSeen();
    if (this.overlay) {
      this.overlay.classList.add('is-done');
      this.overlay.style.display = 'none';
    }
    this.onComplete?.();
  }
}
