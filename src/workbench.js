import './styles/main.css';
import { DeloScene } from './scene/DeloScene.js';
import { initClock, initMagnetic, initTheme } from './shared/ui.js';
import { initWorkbench } from './studio/workbenchController.js';

const canvas = document.getElementById('delo-canvas');
let deloScene = null;
try {
  if (canvas) deloScene = new DeloScene(canvas);
} catch (err) {
  console.warn('WebGL unavailable:', err);
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const workbench = initWorkbench({ deloScene, syncHash: true });

initTheme((isDark) => {
  deloScene?.setTheme(isDark);
  workbench.onThemeChange();
});
initClock();
initMagnetic(reducedMotion);
