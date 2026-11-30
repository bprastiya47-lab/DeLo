import * as THREE from 'three';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

const SILK_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SILK_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uScroll;
  uniform float uDark;
  uniform vec2 uResolution;
  uniform vec2 uPointer;
  uniform float uVelocity;

  // Classic 2D Simplex Noise
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }

  float snoise(vec2 v) {
    const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
    vec2 i = floor(v + dot(v, C.yy));
    vec2 x0 = v - i + dot(i, C.xx);
    vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    vec4 x12 = x0.xyxy + C.xxzz;
    x12.xy -= i1;
    i = mod289(i);
    vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
    vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
    m = m * m;
    m = m * m;
    vec3 x = 2.0 * fract(p * C.www) - 1.0;
    vec3 h = abs(x) - 0.5;
    vec3 ox = floor(x + 0.5);
    vec3 a0 = x - ox;
    m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
    vec3 g;
    g.x = a0.x * x0.x + h.x * x0.y;
    g.yz = a0.yz * x12.xz + h.yz * x12.yw;
    return 130.0 * dot(m, g);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * snoise(p);
      p = rot * p * 2.02;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = vUv;
    float aspect = uResolution.x / max(1.0, uResolution.y);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

    // Mouse velocity fluid ripple impulse
    vec2 mPos = (uPointer - 0.5) * vec2(aspect, 1.0);
    float dist = length(p - mPos);
    float ripple = exp(-dist * 3.2) * sin(dist * 14.0 - uTime * 3.5) * uVelocity * 0.24;

    float t = uTime * 0.14 + uScroll * 1.4;
    vec2 q = vec2(
      fbm(p * 1.35 + vec2(t * 0.6, -t * 0.4)),
      fbm(p * 1.35 + vec2(-t * 0.5, t * 0.55) + 4.2)
    );
    vec2 r = vec2(
      fbm(p * 1.6 + 1.8 * q + vec2(1.7, 9.2) + t * 0.25 + ripple),
      fbm(p * 1.6 + 1.8 * q + vec2(8.3, 2.8) - t * 0.22 - ripple)
    );
    float f = fbm(p * 1.2 + 1.45 * r + uScroll * 0.65);

    // Light Mode Palette: Warm porcelain, terracotta blush, champagne silk, whisper ink veins
    vec3 lBase = vec3(0.992, 0.961, 0.933);     // #FDF5EE
    vec3 lChampagne = vec3(0.965, 0.824, 0.741); // #F6D2BD
    vec3 lBlush = vec3(0.910, 0.573, 0.510);     // #E89282
    vec3 lInk = vec3(0.18, 0.16, 0.15);

    float silkMask = smoothstep(-0.25, 0.65, f);
    float blushMask = smoothstep(0.15, 0.88, length(r) * 0.85 + f * 0.35);
    float veinMask = smoothstep(0.018, 0.0, abs(f - 0.12)) * 0.11;

    vec3 lightCol = mix(lBase, lChampagne, silkMask * 0.62);
    lightCol = mix(lightCol, lBlush, blushMask * 0.34);
    lightCol = mix(lightCol, lInk, veinMask);

    // Dark Mode Palette: Deep obsidian, liquid mercury, subtle chartreuse silk currents
    vec3 dBase = vec3(0.035, 0.047, 0.039);      // #090C0A
    vec3 dMercury = vec3(0.110, 0.145, 0.125);   // #1C2520
    vec3 dLime = vec3(0.776, 0.957, 0.196);      // #C6F432

    float dSilk = smoothstep(-0.2, 0.72, f);
    float dCurrent = smoothstep(0.025, 0.0, abs(f - 0.22)) * 0.28 + smoothstep(0.55, 1.05, length(q)) * 0.12;

    vec3 darkCol = mix(dBase, dMercury, dSilk * 0.85);
    darkCol = mix(darkCol, dLime, clamp(dCurrent, 0.0, 0.35));

    vec3 col = mix(lightCol, darkCol, uDark);

    // Subtle micro film grain
    float grain = fract(sin(dot(uv * uResolution.xy + fract(uTime), vec2(12.9898, 78.233))) * 43758.5453);
    col += (grain - 0.5) * 0.022;

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Fine-Art WebGL2 Exhibition Canvas (Landing Page ONLY)
 * - Layer A: Full-bleed domain-warped GLSL liquid-silk shader with mouse velocity ripples
 * - Layer B: High-res vertex-displaced Iridescent Liquid-Glass & Porcelain Sculpture
 */
export class FineArtScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.scrollProgress = 0;
    this.targetScroll = 0;
    this.pointer = { x: 0.5, y: 0.5 };
    this.smoothPointer = { x: 0.5, y: 0.5 };
    this.pointerVel = 0;
    this.isDark = false;
    this.darkLerp = 0;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.disposed = false;
    this.rafId = 0;
    this.clock = new THREE.Clock();

    this.initRenderer();
    this.initBackgroundLayer();
    this.initGalleryEnvironment();
    this.initLights();
    this.initSculpture();
    this.bindEvents();
    this.resize();
    this.animate();
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.1, 100);
    this.camera.position.set(0, 0, 6.2);
  }

  initBackgroundLayer() {
    this.bgScene = new THREE.Scene();
    this.bgCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.bgUniforms = {
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uDark: { value: 0 },
      uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
      uPointer: { value: new THREE.Vector2(0.5, 0.5) },
      uVelocity: { value: 0 },
    };

    const bgMat = new THREE.ShaderMaterial({
      vertexShader: SILK_VERTEX,
      fragmentShader: SILK_FRAGMENT,
      uniforms: this.bgUniforms,
      depthTest: false,
      depthWrite: false,
    });
    this.bgQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    this.bgScene.add(this.bgQuad);
  }

  initGalleryEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0xf9efe8);

    const topBox = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    topBox.position.set(0, 8, 2);
    topBox.rotation.x = Math.PI / 2;
    envScene.add(topBox);

    const warmBox = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshBasicMaterial({ color: 0xf4a896 })
    );
    warmBox.position.set(-8, 1.5, 2.5);
    warmBox.rotation.y = Math.PI / 2;
    envScene.add(warmBox);

    const coolBox = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 12),
      new THREE.MeshBasicMaterial({ color: 0xfff8f2 })
    );
    coolBox.position.set(8, 2, -2);
    coolBox.rotation.y = -Math.PI / 2;
    envScene.add(coolBox);

    const darkFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshBasicMaterial({ color: 0x241f1d })
    );
    darkFloor.position.set(0, -6.5, 0);
    darkFloor.rotation.x = -Math.PI / 2;
    envScene.add(darkFloor);

    this.envRT = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();
  }

  initLights() {
    this.ambient = new THREE.AmbientLight(0xfff5ee, 0.75);
    this.scene.add(this.ambient);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 2.3);
    this.keyLight.position.set(4.5, 6.0, 5.0);
    this.scene.add(this.keyLight);

    this.accentLight = new THREE.PointLight(0xe89282, 14, 22, 1.5);
    this.accentLight.position.set(-3.2, -1.8, 3.8);
    this.scene.add(this.accentLight);

    this.rimLight = new THREE.DirectionalLight(0xfff1e6, 1.7);
    this.rimLight.position.set(-5.0, 4.0, -4.5);
    this.scene.add(this.rimLight);
  }

  initSculpture() {
    // High-resolution ethereal liquid-glass & porcelain sculpture
    this.sculptureUniforms = {
      uTime: { value: 0 },
      uMorph: { value: 0 },
      uAmp: { value: 0.24 },
      uFreq: { value: 1.85 },
    };

    const geo = new THREE.IcosahedronGeometry(1.12, 64);

    this.sculptureMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xfcf2ec),
      metalness: 0.02,
      roughness: 0.08,
      transmission: 0.92,
      ior: 1.45,
      thickness: 1.6,
      iridescence: 1.0,
      iridescenceIOR: 1.32,
      iridescenceThicknessRange: [120, 460],
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      attenuationColor: new THREE.Color(0xe89282),
      attenuationDistance: 2.2,
    });

    this.sculptureMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sculptureUniforms.uTime;
      shader.uniforms.uMorph = this.sculptureUniforms.uMorph;
      shader.uniforms.uAmp = this.sculptureUniforms.uAmp;
      shader.uniforms.uFreq = this.sculptureUniforms.uFreq;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uMorph;
        uniform float uAmp;
        uniform float uFreq;

        float deloHarmonic(vec3 p, float t, float freq, float morph) {
          float w1 = sin(p.x * freq + t * 0.9) * cos(p.y * (freq * 1.15) - t * 0.7) * sin(p.z * freq + t * 0.6);
          float w2 = sin(length(p.xy) * (2.6 + morph * 2.2) - t * 1.15) * 0.45;
          float w3 = cos(p.z * (3.2 + morph * 1.8) + p.y * 2.1 + t * 0.8) * 0.32;
          return (w1 + w2 * (0.4 + morph * 0.6) + w3 * morph);
        }
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        #include <beginnormal_vertex>
        float eps = 0.02;
        vec3 p0 = position;
        float d0 = deloHarmonic(p0, uTime, uFreq, uMorph) * uAmp;
        float dx = deloHarmonic(p0 + vec3(eps, 0.0, 0.0), uTime, uFreq, uMorph) * uAmp;
        float dy = deloHarmonic(p0 + vec3(0.0, eps, 0.0), uTime, uFreq, uMorph) * uAmp;
        float dz = deloHarmonic(p0 + vec3(0.0, 0.0, eps), uTime, uFreq, uMorph) * uAmp;
        vec3 grad = vec3(dx - d0, dy - d0, dz - d0) / eps;
        objectNormal = normalize(normal - grad * 0.55);
        `
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        transformed += normal * d0;
        `
      );
    };

    this.sculpture = new THREE.Mesh(geo, this.sculptureMat);
    this.scene.add(this.sculpture);
  }

  setScrollProgress(p) {
    this.targetScroll = clamp(p, 0, 1);
  }

  setTheme(isDark) {
    this.isDark = isDark;
    if (isDark) {
      this.sculptureMat.color.setHex(0xdff5c8);
      this.sculptureMat.attenuationColor.setHex(0xc6f432);
      this.accentLight.color.setHex(0xc6f432);
      this.accentLight.intensity = 16;
      this.ambient.intensity = 0.5;
    } else {
      this.sculptureMat.color.setHex(0xfcf2ec);
      this.sculptureMat.attenuationColor.setHex(0xe89282);
      this.accentLight.color.setHex(0xe89282);
      this.accentLight.intensity = 14;
      this.ambient.intensity = 0.75;
    }
  }

  bindEvents() {
    this.onPointerMove = (e) => {
      const nx = e.clientX / Math.max(1, window.innerWidth);
      const ny = 1.0 - e.clientY / Math.max(1, window.innerHeight);
      const dx = nx - this.pointer.x;
      const dy = ny - this.pointer.y;
      this.pointerVel = clamp(this.pointerVel + Math.hypot(dx, dy) * 7.5, 0, 2.2);
      this.pointer.x = nx;
      this.pointer.y = ny;
    };
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(document.documentElement);
  }

  resize() {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.position.z = w < 768 ? 8.2 : 6.1;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.bgUniforms.uResolution.value.set(w, h);
  }

  animate() {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(() => this.animate());

    const t = this.clock.getElapsedTime();
    const speed = this.reducedMotion ? 0.15 : 1.0;

    this.scrollProgress = lerp(this.scrollProgress, this.targetScroll, 0.075);
    this.darkLerp = lerp(this.darkLerp, this.isDark ? 1 : 0, 0.08);
    this.smoothPointer.x = lerp(this.smoothPointer.x, this.pointer.x, 0.055);
    this.smoothPointer.y = lerp(this.smoothPointer.y, this.pointer.y, 0.055);
    this.pointerVel = lerp(this.pointerVel, 0, 0.06);

    const p = this.scrollProgress;
    const isDesktop = window.innerWidth >= 1024;

    // Update Layer A (Liquid Silk GLSL Shader)
    this.bgUniforms.uTime.value = t * speed;
    this.bgUniforms.uScroll.value = p;
    this.bgUniforms.uDark.value = this.darkLerp;
    this.bgUniforms.uPointer.value.set(this.smoothPointer.x, this.smoothPointer.y);
    this.bgUniforms.uVelocity.value = this.pointerVel;

    // Update Layer B (Iridescent Liquid-Glass Sculpture morphing across 4 chapters)
    this.sculptureUniforms.uTime.value = t * speed;
    this.sculptureUniforms.uMorph.value = p;
    this.sculptureUniforms.uFreq.value = lerp(1.65, 3.1, p);
    this.sculptureUniforms.uAmp.value = lerp(0.22, 0.34, Math.sin(p * Math.PI));

    // Clean gallery framing on desktop right bay so it NEVER overlaps left-aligned or bottom-right typography
    const targetX = isDesktop ? lerp(1.55, 1.85, clamp(p * 1.4, 0, 1)) : 0;
    const targetY = isDesktop ? lerp(0.32, 0.0, clamp(p * 2.5, 0, 1)) + Math.sin(p * Math.PI * 2) * 0.16 : 0.75;
    this.sculpture.position.x = lerp(
      this.sculpture.position.x,
      targetX + (this.smoothPointer.x - 0.5) * 0.45,
      0.06
    );
    this.sculpture.position.y = lerp(
      this.sculpture.position.y,
      targetY + (this.smoothPointer.y - 0.5) * 0.35,
      0.06
    );
    this.sculpture.rotation.y = t * 0.22 * speed + p * Math.PI * 1.6;
    this.sculpture.rotation.x = t * 0.14 * speed + (this.smoothPointer.y - 0.5) * 0.4;

    // Gallery lighting sweeps smoothly across chapters
    this.keyLight.position.x = lerp(4.5, -4.5, p);
    this.accentLight.position.y = lerp(-1.8, 2.4, p);

    this.renderer.clear();
    this.renderer.render(this.bgScene, this.bgCamera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('pointermove', this.onPointerMove);
    this.resizeObserver?.disconnect();
    this.envRT?.dispose();
    this.renderer?.dispose();
  }
}
