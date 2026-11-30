import * as THREE from 'three';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * Serene Museum-Grade 3D Topographic Silk Ribbons (Landing Page ONLY)
 * - Clean transparent WebGL2 canvas over pure Warm Porcelain (#FDF5EE) / Obsidian (#0B0F0C)
 * - 32 precision 3D contour silk ribbons flowing across the right gallery bay
 * - Morphs gracefully across 4 pinned chapters (00 Hero -> 01 Clean -> 02 Voice 85% -> 03 Video)
 * - Zero marbled noise, zero blobby primitives, silky 60fps
 */
export class TopographicSilkScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.scrollProgress = 0;
    this.targetScroll = 0;
    this.pointer = { x: 0, y: 0 };
    this.smoothPointer = { x: 0, y: 0 };
    this.isDark = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.disposed = false;
    this.rafId = 0;
    this.clock = new THREE.Clock();

    this.initRenderer();
    this.initRibbons();
    this.bindEvents();
    this.resize();
    this.animate();
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.1, 100);
    this.camera.position.set(0, 0.2, 8.6);
  }

  initRibbons() {
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.ribbonCount = 30;
    this.segments = 96;
    this.ribbons = [];

    this.matPrimary = new THREE.LineBasicMaterial({
      color: 0x1b1a19,
      transparent: true,
      opacity: 0.24,
    });
    this.matBlush = new THREE.LineBasicMaterial({
      color: 0xd98070,
      transparent: true,
      opacity: 0.48,
    });
    this.matAccent = new THREE.LineBasicMaterial({
      color: 0xc82333,
      transparent: true,
      opacity: 0.85,
    });

    // Subtle translucent silk plane under the topographic threads
    const planeGeo = new THREE.PlaneGeometry(7.2, 4.8, 64, 32);
    this.silkPlaneMat = new THREE.MeshBasicMaterial({
      color: 0xf2c5b6,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      wireframe: false,
    });
    this.silkPlane = new THREE.Mesh(planeGeo, this.silkPlaneMat);
    this.silkPlane.position.z = -0.18;
    this.root.add(this.silkPlane);

    for (let i = 0; i < this.ribbonCount; i++) {
      const u = i / (this.ribbonCount - 1); // 0..1
      const positions = new Float32Array((this.segments + 1) * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

      const isAccent = i === 14 || i === 15;
      const isBlush = !isAccent && i % 3 === 0;
      const mat = isAccent ? this.matAccent : isBlush ? this.matBlush : this.matPrimary;

      const line = new THREE.Line(geo, mat);
      this.root.add(line);
      this.ribbons.push({ line, geo, positions, u, index: i });
    }
  }

  setScrollProgress(p) {
    this.targetScroll = clamp(p, 0, 1);
  }

  setTheme(isDark) {
    this.isDark = isDark;
    if (isDark) {
      this.matPrimary.color.setHex(0xedebe3);
      this.matPrimary.opacity = 0.2;
      this.matBlush.color.setHex(0x6e8c74);
      this.matBlush.opacity = 0.42;
      this.matAccent.color.setHex(0xc6f432);
      this.matAccent.opacity = 0.92;
      this.silkPlaneMat.color.setHex(0x283a2d);
      this.silkPlaneMat.opacity = 0.22;
    } else {
      this.matPrimary.color.setHex(0x1b1a19);
      this.matPrimary.opacity = 0.22;
      this.matBlush.color.setHex(0xd98070);
      this.matBlush.opacity = 0.48;
      this.matAccent.color.setHex(0xc82333);
      this.matAccent.opacity = 0.85;
      this.silkPlaneMat.color.setHex(0xf2c5b6);
      this.silkPlaneMat.opacity = 0.14;
    }
  }

  bindEvents() {
    this.onPointerMove = (e) => {
      this.pointer.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      this.pointer.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    };
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(document.documentElement);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.position.z = w < 768 ? 10.6 : 8.4;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  computeHeight(x, yNorm, t, p) {
    // Smooth architectural topographic contour equations morphing across 4 chapters
    const freqX = lerp(1.05, 1.95, p);
    const wave1 = Math.sin(x * freqX + t * 0.55 + yNorm * 3.6) * 0.46;
    const wave2 = Math.cos(x * 0.65 - t * 0.38 - yNorm * 4.8) * (0.28 + p * 0.18);
    const crest = Math.exp(-Math.pow((x - Math.sin(t * 0.35) * 1.1) * 0.55, 2)) * Math.sin(yNorm * Math.PI) * 0.72;
    const stepStrata = Math.sin(x * 3.2 + yNorm * 2.0) * 0.12 * clamp((p - 0.55) / 0.45, 0, 1);
    return wave1 + wave2 + crest + stepStrata;
  }

  animate() {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(() => this.animate());

    const t = this.clock.getElapsedTime() * (this.reducedMotion ? 0.18 : 1.0);
    this.scrollProgress = lerp(this.scrollProgress, this.targetScroll, 0.075);
    this.smoothPointer.x = lerp(this.smoothPointer.x, this.pointer.x, 0.05);
    this.smoothPointer.y = lerp(this.smoothPointer.y, this.pointer.y, 0.05);

    const p = this.scrollProgress;
    const isDesktop = window.innerWidth >= 1024;
    const widthSpan = 6.8;
    const heightSpan = 4.5;

    // Update each 3D topographic silk ribbon
    for (let r = 0; r < this.ribbons.length; r++) {
      const { positions, geo, u } = this.ribbons[r];
      const baseY = (u - 0.5) * heightSpan;
      const baseZ = (u - 0.5) * 1.35;

      for (let s = 0; s <= this.segments; s++) {
        const v = s / this.segments;
        const x = (v - 0.5) * widthSpan;
        const h = this.computeHeight(x, u, t, p);
        const idx = s * 3;
        positions[idx] = x;
        positions[idx + 1] = baseY + h * 0.52;
        positions[idx + 2] = baseZ + h * 0.72;
      }
      geo.attributes.position.needsUpdate = true;
    }

    // Sync translucent silk under-sheet
    const pAttr = this.silkPlane.geometry.attributes.position;
    for (let i = 0; i < pAttr.count; i++) {
      const px = pAttr.getX(i);
      const py = pAttr.getY(i);
      const u = clamp(py / 4.8 + 0.5, 0, 1);
      const h = this.computeHeight(px, u, t, p);
      pAttr.setZ(i, (u - 0.5) * 1.35 + h * 0.65 - 0.16);
    }
    pAttr.needsUpdate = true;

    // Frame gracefully on the right side on desktop so left editorial copy stays serene & crisp
    const targetX = isDesktop ? lerp(1.75, 2.05, p) : 0.2;
    const targetY = isDesktop ? lerp(0.18, -0.1, p) : 0.4;
    this.root.position.x = lerp(this.root.position.x, targetX + this.smoothPointer.x * 0.3, 0.05);
    this.root.position.y = lerp(this.root.position.y, targetY + this.smoothPointer.y * 0.22, 0.05);

    this.root.rotation.x = lerp(-0.32, -0.12, p) - this.smoothPointer.y * 0.12;
    this.root.rotation.y = lerp(-0.28, 0.22, p) + this.smoothPointer.x * 0.18;
    this.root.rotation.z = lerp(-0.08, 0.06, p);

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.resizeObserver?.disconnect();
    this.renderer?.dispose();
  }
}
