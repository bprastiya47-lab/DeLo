import * as THREE from 'three';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => t * t * (3 - 2 * t);

function createRoundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export class DeloScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.scrollProgress = 0;
    this.targetScroll = 0;
    this.pointer = { x: 0, y: 0 };
    this.smoothPointer = { x: 0, y: 0 };
    this.audioEnergy = 0;
    this.isDark = false;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.disposed = false;
    this.rafId = 0;
    this.clock = new THREE.Clock();
    this.lastTexUpdate = 0;

    this.initRenderer();
    this.initEnvironment();
    this.initLights();
    this.initMaterials();
    this.initDynamicTextures();
    this.initModels();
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
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    this.camera.position.set(0, 0.15, 6.4);
  }

  initEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xf7eee6);

    const overhead = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 5),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    overhead.position.set(0, 7.5, 2);
    overhead.rotation.x = Math.PI / 2;
    envScene.add(overhead);

    const softLeft = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshBasicMaterial({ color: 0xf4b2a2 })
    );
    softLeft.position.set(-7.5, 1.5, 2.5);
    softLeft.rotation.y = Math.PI / 2;
    envScene.add(softLeft);

    const crispRight = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 12),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    crispRight.position.set(7.5, 2, -1.5);
    crispRight.rotation.y = -Math.PI / 2;
    envScene.add(crispRight);

    const studioFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({ color: 0x22201e })
    );
    studioFloor.position.set(0, -6, 0);
    studioFloor.rotation.x = -Math.PI / 2;
    envScene.add(studioFloor);

    this.envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();
  }

  initLights() {
    this.ambient = new THREE.AmbientLight(0xfff7f0, 0.8);
    this.scene.add(this.ambient);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.4);
    this.keyLight.position.set(4.5, 6.5, 5.5);
    this.scene.add(this.keyLight);

    this.warmLight = new THREE.PointLight(0xe67e73, 12, 20, 1.6);
    this.warmLight.position.set(-3.2, -1.5, 3.8);
    this.scene.add(this.warmLight);

    this.rimLight = new THREE.DirectionalLight(0xfff2e8, 1.6);
    this.rimLight.position.set(-4.5, 4, -5);
    this.scene.add(this.rimLight);
  }

  initMaterials() {
    this.matAnodized = new THREE.MeshStandardMaterial({
      color: 0x1b1d1c,
      metalness: 0.86,
      roughness: 0.24,
    });
    this.matAluminum = new THREE.MeshStandardMaterial({
      color: 0xe4dfd9,
      metalness: 0.82,
      roughness: 0.26,
    });
    this.matDarkSteel = new THREE.MeshStandardMaterial({
      color: 0x303331,
      metalness: 0.9,
      roughness: 0.22,
    });
    this.matGlassLens = new THREE.MeshPhysicalMaterial({
      color: 0xfff8f4,
      metalness: 0.0,
      roughness: 0.06,
      transmission: 0.85,
      ior: 1.48,
      thickness: 1.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    this.matAccent = new THREE.MeshStandardMaterial({
      color: 0xc82333,
      emissive: new THREE.Color(0x610a13),
      emissiveIntensity: 0.45,
      metalness: 0.3,
      roughness: 0.22,
    });
    this.matTrackGlass = new THREE.MeshPhysicalMaterial({
      color: 0xf4e8e1,
      metalness: 0.05,
      roughness: 0.16,
      transparent: true,
      opacity: 0.72,
      clearcoat: 0.8,
    });
  }

  initDynamicTextures() {
    // Console OLED live telemetry texture
    this.oledCanvas = document.createElement('canvas');
    this.oledCanvas.width = 512;
    this.oledCanvas.height = 192;
    this.oledCtx = this.oledCanvas.getContext('2d');
    this.oledTex = new THREE.CanvasTexture(this.oledCanvas);
    this.oledTex.colorSpace = THREE.SRGBColorSpace;

    // Cinema monitor live preview texture
    this.monCanvas = document.createElement('canvas');
    this.monCanvas.width = 512;
    this.monCanvas.height = 288;
    this.monCtx = this.monCanvas.getContext('2d');
    this.monTex = new THREE.CanvasTexture(this.monCanvas);
    this.monTex.colorSpace = THREE.SRGBColorSpace;
  }

  updateDynamicTextures(t) {
    const accent = this.isDark ? '#c6f432' : '#c82333';
    const energy = this.audioEnergy;

    // 1. Update OLED screen on Model 02
    if (this.consoleGroup?.visible && this.oledCtx) {
      const ctx = this.oledCtx;
      const w = 512;
      const h = 192;
      ctx.fillStyle = '#090b0a';
      ctx.fillRect(0, 0, w, h);

      // Grid lines
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (let x = 32; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 12);
        ctx.lineTo(x, h - 12);
        ctx.stroke();
      }

      // Live DSP waveform
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 18; x < w - 18; x += 4) {
        const nx = (x - 18) / (w - 36);
        const env = Math.sin(nx * Math.PI);
        const amp = (22 + energy * 38) * env;
        const y =
          h * 0.54 +
          Math.sin(nx * 24 + t * 5.2) * amp * 0.65 +
          Math.sin(nx * 54 - t * 8.1) * amp * 0.35;
        if (x === 18) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Telemetry text
      ctx.fillStyle = '#edebe3';
      ctx.font = '600 18px monospace';
      ctx.fillText('DELO DSP // -14.0 LUFS LOCK', 20, 34);
      ctx.fillStyle = accent;
      ctx.font = '600 16px monospace';
      ctx.fillText(`PEAK -1.0 dB · 85% SAFE`, 20, h - 18);
      this.oledTex.needsUpdate = true;
    }

    // 2. Update Cinema Monitor on Model 03
    if (this.cinemaGroup?.visible && this.monCtx) {
      const ctx = this.monCtx;
      const w = 512;
      const h = 288;
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#141715');
      grad.addColorStop(0.55, '#1e211e');
      grad.addColorStop(1, '#0d0f0e');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle Swiss rule-of-thirds overlay
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(20, 20, w - 40, h - 40);
      ctx.beginPath();
      ctx.moveTo(w / 3, 20);
      ctx.lineTo(w / 3, h - 20);
      ctx.moveTo((w * 2) / 3, 20);
      ctx.lineTo((w * 2) / 3, h - 20);
      ctx.stroke();

      // Animated horizon wave / talking-head silhouette abstraction
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.44, 42 + Math.sin(t * 2) * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.82, 95, 58, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Editorial lower-third bar
      ctx.fillStyle = accent;
      ctx.fillRect(36, h - 66, 6, 30);
      ctx.fillStyle = '#f5f2eb';
      ctx.font = '700 17px sans-serif';
      ctx.fillText('CH 02 // HUMAN-BREATHING CUT', 52, h - 46);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '500 13px monospace';
      const sec = (t % 60).toFixed(1).padStart(4, '0');
      ctx.fillText(`REC 24FPS · 00:01:${sec} · 180MS PAD`, 36, 44);

      this.monTex.needsUpdate = true;
    }
  }

  initModels() {
    this.root = new THREE.Group();
    this.scene.add(this.root);

    this.buildAcousticLens();
    this.buildAudioConsole();
    this.buildCinemaDeck();
  }

  // MODEL 01: DeLo Acoustic Lens (CNC-beveled housing + Physical Glass Lens + 4 Micro-Screws + Suspended Core)
  buildAcousticLens() {
    this.lensGroup = new THREE.Group();
    this.root.add(this.lensGroup);

    // Outer CNC-beveled anodized housing with circular cutout
    const bodyShape = createRoundedRectShape(2.45, 2.45, 0.34);
    const hole = new THREE.Path();
    hole.absarc(0, 0, 0.88, 0, Math.PI * 2, true);
    bodyShape.holes.push(hole);

    const housingGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.42,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.07,
      bevelSegments: 8,
      curveSegments: 40,
    });
    housingGeo.center();
    this.lensHousing = new THREE.Mesh(housingGeo, this.matAnodized);
    this.lensGroup.add(this.lensHousing);

    // Brushed aluminum stepped bezel ring
    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(0.92, 0.065, 28, 96),
      this.matAluminum
    );
    bezel.position.z = 0.24;
    this.lensGroup.add(bezel);

    // Inner graduated acoustic baffle ring
    const innerBaffle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.86, 0.72, 0.36, 64, 1, true),
      this.matDarkSteel
    );
    innerBaffle.rotation.x = Math.PI / 2;
    this.lensGroup.add(innerBaffle);

    // Recessed MeshPhysicalMaterial glass lens
    const glassGeo = new THREE.SphereGeometry(0.84, 64, 48);
    glassGeo.scale(1, 1, 0.34);
    this.lensGlass = new THREE.Mesh(glassGeo, this.matGlassLens);
    this.lensGlass.position.z = 0.12;
    this.lensGroup.add(this.lensGlass);

    // Suspended crimson/lime acoustic core + precision gimbal ring
    this.lensCore = new THREE.Mesh(new THREE.SphereGeometry(0.28, 48, 48), this.matAccent);
    this.lensCore.position.z = -0.02;
    this.lensGroup.add(this.lensCore);

    this.lensGimbal = new THREE.Mesh(
      new THREE.TorusGeometry(0.54, 0.022, 20, 96),
      this.matAluminum
    );
    this.lensGroup.add(this.lensGimbal);

    // 4 Precision corner micro-screws
    const screwOffsets = [
      [-0.96, 0.96],
      [0.96, 0.96],
      [-0.96, -0.96],
      [0.96, -0.96],
    ];
    const screwGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.08, 24);
    const slotGeo = new THREE.BoxGeometry(0.085, 0.015, 0.025);
    screwOffsets.forEach(([sx, sy]) => {
      const screw = new THREE.Group();
      const head = new THREE.Mesh(screwGeo, this.matAluminum);
      head.rotation.x = Math.PI / 2;
      const slot = new THREE.Mesh(slotGeo, this.matAnodized);
      slot.position.z = 0.04;
      slot.rotation.z = Math.PI * 0.25;
      screw.add(head, slot);
      screw.position.set(sx, sy, 0.27);
      this.lensGroup.add(screw);
    });
  }

  // MODEL 02: Teenage-Engineering-Style Studio Audio Console
  buildAudioConsole() {
    this.consoleGroup = new THREE.Group();
    this.consoleGroup.visible = false;
    this.root.add(this.consoleGroup);

    const chassisWrap = new THREE.Group();
    chassisWrap.rotation.x = 0.34;
    chassisWrap.rotation.y = -0.22;
    this.consoleGroup.add(chassisWrap);

    // Slanted matte-aluminum CNC chassis
    const bodyShape = createRoundedRectShape(3.1, 2.05, 0.14);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.035,
      bevelSegments: 6,
    });
    bodyGeo.center();
    const chassis = new THREE.Mesh(bodyGeo, this.matAluminum);
    chassisWrap.add(chassis);

    // Recessed OLED bezel + live screen
    const oledBezel = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.72, 0.05), this.matAnodized);
    oledBezel.position.set(0, 0.54, 0.13);
    chassisWrap.add(oledBezel);

    const oledScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(2.62, 0.62),
      new THREE.MeshBasicMaterial({ map: this.oledTex })
    );
    oledScreen.position.set(0, 0.54, 0.158);
    chassisWrap.add(oledScreen);

    // 3 Knurled metallic rotary encoders (24 machined ribs each)
    this.knobs = [];
    const ribGeo = new THREE.BoxGeometry(0.018, 0.16, 0.032);
    for (let k = 0; k < 3; k++) {
      const knob = new THREE.Group();
      knob.position.set(-1.02 + k * 0.62, -0.34, 0.2);
      knob.rotation.x = Math.PI / 2;

      knob.add(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.16, 36), this.matAnodized));
      for (let r = 0; r < 24; r++) {
        const a = (r / 24) * Math.PI * 2;
        const rib = new THREE.Mesh(ribGeo, this.matDarkSteel);
        rib.position.set(Math.cos(a) * 0.23, 0, Math.sin(a) * 0.23);
        rib.rotation.y = -a;
        knob.add(rib);
      }
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.18, 32), this.matAluminum);
      knob.add(cap);

      const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.19, 0.12), this.matAccent);
      indicator.position.set(0, 0.01, 0.11);
      knob.add(indicator);

      chassisWrap.add(knob);
      this.knobs.push(knob);
    }

    // 5 Physical illuminated fader rails
    this.faderCaps = [];
    for (let f = 0; f < 5; f++) {
      const fx = 0.52 + f * 0.21;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.78, 0.03), this.matAnodized);
      rail.position.set(fx, -0.34, 0.14);
      chassisWrap.add(rail);

      const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.72, 0.036), this.matAccent);
      glowStrip.position.set(fx, -0.34, 0.145);
      chassisWrap.add(glowStrip);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.11, 0.09), this.matAnodized);
      cap.position.set(fx, -0.34, 0.19);
      chassisWrap.add(cap);
      this.faderCaps.push({ mesh: cap, phase: f * 0.85 });
    }
  }

  // MODEL 03: Cinema Edit Deck & 3D Timeline Rig
  buildCinemaDeck() {
    this.cinemaGroup = new THREE.Group();
    this.cinemaGroup.visible = false;
    this.root.add(this.cinemaGroup);

    // Matte-obsidian cinema reference monitor
    const monBodyShape = createRoundedRectShape(2.7, 1.62, 0.09);
    const monGeo = new THREE.ExtrudeGeometry(monBodyShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.025,
      bevelSegments: 5,
    });
    monGeo.center();
    const monFrame = new THREE.Mesh(monGeo, this.matAnodized);
    monFrame.position.set(0, 0.42, -0.15);
    this.cinemaGroup.add(monFrame);

    const monScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(2.48, 1.4),
      new THREE.MeshBasicMaterial({ map: this.monTex })
    );
    monScreen.position.set(0, 0.42, -0.05);
    this.cinemaGroup.add(monScreen);

    // Precision aluminum stand bar
    const stand = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.16), this.matAluminum);
    stand.position.set(0, -0.44, -0.15);
    this.cinemaGroup.add(stand);

    // 3 Floating 3D translucent timeline tracks (Video Cuts, J/L Audio, Chapters)
    this.timelineTracks = [];
    const trackDefs = [
      { y: -0.78, z: 0.32, segs: [[-0.95, 0.72], [-0.08, 0.78], [0.85, 0.65]] },
      { y: -1.04, z: 0.42, segs: [[-0.85, 0.92], [0.22, 0.68], [0.95, 0.48]] },
      { y: -1.3, z: 0.52, segs: [[-0.7, 1.1], [0.58, 1.05]] },
    ];
    trackDefs.forEach((def, idx) => {
      const trackGroup = new THREE.Group();
      trackGroup.position.set(0, def.y, def.z);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.14, 0.05), this.matTrackGlass);
      trackGroup.add(rail);

      def.segs.forEach(([sx, sw]) => {
        const clip = new THREE.Mesh(
          new THREE.BoxGeometry(sw, 0.11, 0.075),
          idx === 0 ? this.matAccent : this.matAluminum
        );
        clip.position.set(sx, 0, 0.02);
        trackGroup.add(clip);
      });

      this.cinemaGroup.add(trackGroup);
      this.timelineTracks.push(trackGroup);
    });

    // Glowing sweeping crimson/lime playhead
    this.playhead = new THREE.Mesh(new THREE.BoxGeometry(0.045, 2.65, 0.08), this.matAccent);
    this.playhead.position.set(0, -0.18, 0.64);
    this.cinemaGroup.add(this.playhead);
  }

  setScrollProgress(p) {
    this.targetScroll = clamp(p, 0, 1);
  }

  setAudioEnergy(level) {
    this.audioEnergy = clamp(level, 0, 1);
  }

  setTheme(isDark) {
    this.isDark = isDark;
    if (isDark) {
      this.matAnodized.color.setHex(0x1f2822);
      this.matAluminum.color.setHex(0xd4dcd5);
      this.matDarkSteel.color.setHex(0x2c3830);
      this.matAccent.color.setHex(0xc6f432);
      this.matAccent.emissive.setHex(0x69910e);
      this.matAccent.emissiveIntensity = 0.65;
      this.matTrackGlass.color.setHex(0x27352b);
      this.warmLight.color.setHex(0xc6f432);
      this.warmLight.intensity = 15;
      this.ambient.intensity = 0.55;
    } else {
      this.matAnodized.color.setHex(0x1b1d1c);
      this.matAluminum.color.setHex(0xe4dfd9);
      this.matDarkSteel.color.setHex(0x303331);
      this.matAccent.color.setHex(0xc82333);
      this.matAccent.emissive.setHex(0x610a13);
      this.matAccent.emissiveIntensity = 0.45;
      this.matTrackGlass.color.setHex(0xf4e8e1);
      this.warmLight.color.setHex(0xe67e73);
      this.warmLight.intensity = 12;
      this.ambient.intensity = 0.8;
    }
  }

  bindEvents() {
    this.onPointerMove = (e) => {
      this.pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    };
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    const target = this.canvas.parentElement || document.documentElement;
    this.resizeObserver.observe(target);
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const h = Math.max(1, parent ? parent.clientHeight : window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.position.z = w < 520 ? 7.6 : 6.1;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  animate() {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(() => this.animate());

    const t = this.clock.getElapsedTime();
    const speed = this.reducedMotion ? 0.15 : 1.0;

    this.scrollProgress = lerp(this.scrollProgress, this.targetScroll, 0.085);
    this.smoothPointer.x = lerp(this.smoothPointer.x, this.pointer.x, 0.05);
    this.smoothPointer.y = lerp(this.smoothPointer.y, this.pointer.y, 0.05);

    const p = this.scrollProgress;

    // 3 Choreographed Pinned Chapters: 0.0 (Lens) -> 0.5 (Console) -> 1.0 (Cinema Deck)
    const chapters = [
      { g: this.lensGroup, center: 0.0, span: 0.42 },
      { g: this.consoleGroup, center: 0.5, span: 0.42 },
      { g: this.cinemaGroup, center: 1.0, span: 0.42 },
    ];

    chapters.forEach(({ g, center, span }) => {
      const dist = Math.abs(p - center);
      const w = smoothstep(clamp(1 - dist / span, 0, 1));
      g.visible = w > 0.01;
      if (g.visible) {
        const pulse = 1 + this.audioEnergy * 0.08;
        g.scale.setScalar((0.72 + w * 0.28) * pulse);
        g.position.y = (p - center) * 1.1;
      }
    });

    // Camera orbit + lighting sweep driven by scroll & pointer
    this.root.rotation.y = this.smoothPointer.x * 0.28 + Math.sin(p * Math.PI * 2) * 0.22;
    this.root.rotation.x = -this.smoothPointer.y * 0.16;
    this.keyLight.position.x = lerp(4.5, -4.5, p);

    // Model 01 animation
    if (this.lensGroup.visible) {
      this.lensGimbal.rotation.x = t * 0.45 * speed;
      this.lensGimbal.rotation.y = t * 0.35 * speed;
      this.lensCore.scale.setScalar(1 + Math.sin(t * 2.4 * speed) * 0.07 + this.audioEnergy * 0.25);
    }

    // Model 02 animation
    if (this.consoleGroup.visible) {
      this.knobs.forEach((k, i) => {
        k.rotation.y = Math.sin(t * (0.7 + i * 0.2) * speed) * 0.7 + this.audioEnergy * 0.8;
      });
      this.faderCaps.forEach((f) => {
        const base = Math.sin(t * 1.6 * speed + f.phase) * 0.22;
        const boost = this.audioEnergy * 0.25;
        f.mesh.position.y = clamp(-0.34 + base + boost, -0.66, -0.02);
      });
    }

    // Model 03 animation
    if (this.cinemaGroup.visible) {
      this.playhead.position.x = Math.sin(t * 1.15 * speed) * 1.18;
      this.timelineTracks.forEach((tr, i) => {
        tr.position.x = Math.sin(t * 0.7 * speed + i) * 0.05;
      });
    }

    // Update CanvasTextures at ~24fps to keep CPU/GPU smooth
    if (t - this.lastTexUpdate > 0.042) {
      this.lastTexUpdate = t;
      this.updateDynamicTextures(t);
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.resizeObserver?.disconnect();
    this.oledTex?.dispose();
    this.monTex?.dispose();
    this.envRT?.dispose();
    this.renderer?.dispose();
  }
}
