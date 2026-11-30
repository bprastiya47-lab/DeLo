import './styles/main.css';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { CinematicIntro } from './scene/CinematicIntro.js';
import { TopographicSilkScene } from './scene/TopographicSilkScene.js';
import { initClock, initMagnetic, initTheme } from './shared/ui.js';

gsap.registerPlugin(ScrollTrigger);

// 1. 3D TOPOGRAPHIC SILK RIBBONS SCENE (SERENE PORCELAIN EXHIBITION)
const canvas = document.getElementById('silk-canvas');
let silkScene = null;
try {
  if (canvas) silkScene = new TopographicSilkScene(canvas);
} catch (err) {
  console.warn('WebGL unavailable:', err);
}

// 2. THEME, CLOCK, MAGNETIC
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
initTheme((isDark) => silkScene?.setTheme(isDark));
initClock();
initMagnetic(reducedMotion);

// 3. LENIS SMOOTH SCROLL (PAUSED DURING INTRO, ENABLED ON COMPLETE)
const lenis = new Lenis({
  lerp: reducedMotion ? 1 : 0.085,
  smoothWheel: !reducedMotion,
});

const curtain = document.getElementById('page-curtain');
if (curtain) {
  requestAnimationFrame(() => curtain.classList.add('is-revealed'));
}

// 4. CINEMATIC FINE-ART HTML5 CANVAS INTRO (4.0s FIRST VISIT + FOOTER REPLAY)
const introEl = document.getElementById('intro-preloader');
const introCanvas = document.getElementById('intro-canvas');
const introSkip = document.getElementById('intro-skip');
let cinematicIntro = null;

if (introEl && introCanvas) {
  cinematicIntro = new CinematicIntro({
    overlayEl: introEl,
    canvasEl: introCanvas,
    skipBtn: introSkip,
    onStart: () => lenis.stop(),
    onComplete: () => lenis.start(),
  });

  if (CinematicIntro.hasSeen() || reducedMotion) {
    cinematicIntro.finish();
  } else {
    cinematicIntro.play();
  }
}

document.getElementById('replay-intro-btn')?.addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: 'instant' });
  cinematicIntro?.play();
});

// 5. SILKY CURTAIN TRANSITION FOR / -> /studio NAVIGATION
function navigateWithCurtain(href) {
  if (!curtain || reducedMotion) {
    window.location.href = href;
    return;
  }
  curtain.classList.remove('is-revealed');
  curtain.classList.add('is-leaving');
  setTimeout(() => {
    window.location.href = href;
  }, 340);
}

document.querySelectorAll('[data-route]').forEach((link) => {
  link.addEventListener('click', (e) => {
    const href = link.getAttribute('data-route') || link.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    navigateWithCurtain(href);
  });
});

const progressEl = document.getElementById('scroll-progress');
const topbar = document.getElementById('topbar');

function updateGlobalScroll(scrollY, progress) {
  if (progressEl) progressEl.style.transform = `scaleX(${progress})`;
  if (topbar) topbar.classList.toggle('is-scrolled', scrollY > 36);
}

lenis.on('scroll', ({ scroll, progress }) => {
  ScrollTrigger.update();
  updateGlobalScroll(scroll, progress);
});

window.addEventListener(
  'scroll',
  () => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    updateGlobalScroll(window.scrollY, window.scrollY / max);
  },
  { passive: true }
);

gsap.ticker.add((time) => lenis.raf(time * 1000));
gsap.ticker.lagSmoothing(0);

// 6. GSAP SCROLLTRIGGER PINNING (4 CALM BEATS ON DESKTOP >= 1024px)
const chapters = Array.from(document.querySelectorAll('.ex-chapter'));
const railSteps = Array.from(document.querySelectorAll('.rail-step'));
const railFill = document.getElementById('rail-fill');

let activeIdx = 0;
function setActiveChapter(idx) {
  activeIdx = idx;
  chapters.forEach((ch, i) => ch.classList.toggle('is-active', i === idx));
  railSteps.forEach((btn, i) => btn.classList.toggle('is-active', i === idx));
}

let pinTrigger = null;
const mm = gsap.matchMedia();

mm.add('(min-width: 1024px)', () => {
  pinTrigger = ScrollTrigger.create({
    trigger: '#exhibition',
    start: 'top top',
    end: '+=320%',
    pin: true,
    scrub: 1.1,
    anticipatePin: 1,
    onUpdate: (self) => {
      const p = self.progress;
      silkScene?.setScrollProgress(p);
      if (railFill) railFill.style.transform = `scaleY(${p})`;
      const idx = p < 0.25 ? 0 : p < 0.52 ? 1 : p < 0.78 ? 2 : 3;
      if (idx !== activeIdx) setActiveChapter(idx);
    },
  });

  return () => {
    pinTrigger?.kill();
    pinTrigger = null;
  };
});

function jumpToChapter(idx) {
  setActiveChapter(idx);
  const p = idx / 3;
  silkScene?.setScrollProgress(p);
  if (pinTrigger) {
    const y = pinTrigger.start + (pinTrigger.end - pinTrigger.start) * (idx * 0.31);
    lenis.scrollTo(y, { duration: 0.95 });
  } else {
    const target = chapters[idx];
    if (target) lenis.scrollTo(target, { offset: -70, duration: 0.85 });
  }
}

railSteps.forEach((btn) => {
  btn.addEventListener('click', () => jumpToChapter(Number(btn.dataset.rail || 0)));
});

// 7. INDEX OVERLAY MENU
const menuBtn = document.getElementById('menu-trigger');
const overlay = document.getElementById('index-overlay');

function closeIndexMenu() {
  menuBtn?.setAttribute('aria-expanded', 'false');
  overlay?.classList.remove('is-open');
  overlay?.setAttribute('aria-hidden', 'true');
  lenis.start();
}

menuBtn?.addEventListener('click', () => {
  const open = menuBtn.getAttribute('aria-expanded') === 'true';
  if (open) closeIndexMenu();
  else {
    menuBtn.setAttribute('aria-expanded', 'true');
    overlay?.classList.add('is-open');
    overlay?.setAttribute('aria-hidden', 'false');
    lenis.stop();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeIndexMenu();
});

document.querySelectorAll('[data-jump-chapter]').forEach((el) => {
  el.addEventListener('click', (e) => {
    e.preventDefault();
    closeIndexMenu();
    jumpToChapter(Number(el.dataset.jumpChapter || 0));
  });
});
