import gsap from 'gsap';

const THEME_KEY = 'delo-theme';

export function initTheme(onChange) {
  const saved = localStorage.getItem(THEME_KEY);
  const initial = saved === 'dark' || saved === 'light' ? saved : 'light';
  document.documentElement.setAttribute('data-theme', initial);
  onChange?.(initial === 'dark');

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
    onChange?.(next === 'dark');
  });
}

export function initClock() {
  const clockEl = document.getElementById('live-clock');
  if (!clockEl) return;
  const update = () => {
    const now = new Date();
    clockEl.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} WIB`;
  };
  update();
  setInterval(update, 15000);
}

export function initMagnetic(reducedMotion = false) {
  if (reducedMotion || !window.matchMedia('(pointer: fine)').matches) return;
  document.querySelectorAll('.magnetic').forEach((el) => {
    const xTo = gsap.quickTo(el, 'x', { duration: 0.45, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.45, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      xTo(Math.max(-7, Math.min(7, (e.clientX - (r.left + r.width / 2)) * 0.2)));
      yTo(Math.max(-7, Math.min(7, (e.clientY - (r.top + r.height / 2)) * 0.2)));
    });
    el.addEventListener('pointerleave', () => {
      xTo(0);
      yTo(0);
    });
  });
}
