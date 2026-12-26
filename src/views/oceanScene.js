import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Art-Directed Sunlit Woodland Stream 3D Scene (Lookdev Pass 2 — Studio Polish)
// -----------------------------------------------------------------------------
// Visual Direction: Studio Ghibli / Pixar / WeedsJS sunlit woodland clearing
// - Color Script: Warm golden-hour afternoon key light vs. rich cool emerald-teal shadows
// - Depth Planes: Sunlit pebble foreground -> Hero rudder & boulder clearing -> Lush layered woodland
//   undergrowth, organic branching trees, volumetric golden god-rays & luminous misty clearing horizon
// - Water Shader: Vertex-evaluated analytical depth & canopy gobo, Beer-Lambert crystal-to-jade absorption,
//   mirrored canopy reflections along far bank, downstream-advected boulder rapids & sparkling sun glints
// - Foliage Lookdev: Upward-blended translucent grass normals (zero dark/black blades!), backlit golden SSS,
//   layered mossy undergrowth blanketing slopes, feathered fern rosettes, stemmed oxeye daisies & dianthus
// - Hero Props: Smooth-shaded stratified mossy granite river boulder (indexed sphere mesh), hinoki-cedar
//   & brushed-brass rudders, artisans' brass-and-vermilion hydro-probe, Gaussian liquid-silk streamlines

export const WORLD_W = 36.0;
export const WORLD_D = 21.0;
const CREEK_BED_Y = -1.55;
const MAX_RUDDERS = 100;

const N_FILAMENTS = 270;
const TRAIL_PTS = 16;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Shared GLSL terrain height (evaluated per-vertex -> silky smooth & blazingly fast!)
const GLSL_TERRAIN_HEIGHT = `
float creekTerrainHeight(vec2 p) {
  float meander = sin(p.x * 0.058 + 0.35) * 0.95 + cos(p.x * 0.028 - 0.6) * 0.55;
  float zRel = p.y - meander;
  float absZ = abs(zRel);

  float h = ${CREEK_BED_Y.toFixed(3)};
  h += sin(p.x * 0.21 + p.y * 0.16) * 0.13 + cos(p.x * 0.13 - p.y * 0.26) * 0.10;
  vec2 dL = p - vec2(-10.5, 6.2);
  h += exp(-dot(dL, dL) * 0.025) * 0.42;

  if (zRel < -7.9) {
    float d = -7.9 - zRel;
    float s = clamp(d / 4.8, 0.0, 1.0);
    float bankRise = s * s * (3.0 - 2.0 * s) * 2.15;
    // Gentle rolling woodland valley floor opening toward the sunlit horizon clearing (no awkward bald hump!)
    float clearingDip = exp(-pow((p.x + 2.5) * 0.055, 2.0));
    float slopeMul = mix(1.0, 0.22, clearingDip);
    float hill = max(0.0, d - 3.6) * 0.09 * slopeMul
      + sin(p.x * 0.095 + zRel * 0.085) * 0.48 * min(1.0, d / 7.5)
      + cos(p.x * 0.17 - zRel * 0.11) * 0.24 * min(1.0, d / 6.0);
    h += bankRise + hill;
  } else if (zRel > 8.3) {
    float d = zRel - 8.3;
    float s = clamp(d / 5.2, 0.0, 1.0);
    float bankRise = s * s * (3.0 - 2.0 * s) * 1.90;
    float roll = sin(p.x * 0.12 - zRel * 0.10) * 0.22 * min(1.0, d / 7.0);
    h += bankRise + roll;
  } else if (absZ > 6.2) {
    float t = (absZ - 6.2) / 2.1;
    h += t * t * 0.42;
  }
  return h;
}
`;

// Shared GLSL animated dappled woodland canopy gobo (strong sunlit clearing vs. cool lush forest shade!)
const GLSL_CANOPY_GOBO = `
float canopySunlight(vec2 p, float t) {
  // Golden sun clearing illuminating the hero rudder array, boulder wake & probe
  float heroPool = exp(-pow((p.x + 1.2) * 0.068, 2.0) - pow((p.y - 0.2) * 0.115, 2.0));
  // Secondary golden sunlit glade streaming down onto the far meadow edge
  float meadowPool = exp(-pow((p.x + 3.5) * 0.085, 2.0) - pow((p.y + 11.2) * 0.105, 2.0)) * 0.90;
  vec2 q = p * 0.34 + vec2(sin(t * 0.40) * 0.20, cos(t * 0.34) * 0.16);
  float d1 = sin(q.x * 1.45 + sin(q.y * 1.15)) * cos(q.y * 1.35 - cos(q.x * 0.95));
  float d2 = sin(q.x * 2.5 - q.y * 1.9 + t * 0.24) * 0.5;
  float leafBreakup = smoothstep(-0.24, 0.54, d1 * 0.65 + d2 * 0.35);
  // Deepen woodland canopy shadow under flanks/back so golden sun pools pop dramatically!
  float baseSun = mix(0.14, 0.98, clamp(heroPool * 1.06 + meadowPool * 0.78, 0.0, 1.0));
  return clamp(mix(baseSun * 0.38, 1.0, leafBreakup * 0.70 + heroPool * 0.52), 0.14, 1.0);
}
`;

export class OceanScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.onProbeMove = callbacks.onProbeMove || (() => {});
    this.onRockMove = callbacks.onRockMove || (() => {});
    this.onFirstInteract = callbacks.onFirstInteract || (() => {});

    this.time = 0;
    this.hasInteracted = false;

    this.texData = new Uint8Array(sim.nx * sim.ny * 4);
    this.fluidTex = new THREE.DataTexture(
      this.texData,
      sim.nx,
      sim.ny,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.fluidTex.minFilter = THREE.LinearFilter;
    this.fluidTex.magFilter = THREE.LinearFilter;
    this.fluidTex.wrapS = THREE.ClampToEdgeWrapping;
    this.fluidTex.wrapT = THREE.ClampToEdgeWrapping;

    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.46, 0.38, -0.80).normalize() },
      uFlowDir: { value: new THREE.Vector2(1, 0) },
      uCurrentSpeed: { value: 0.5 },
      uRockPos: { value: new THREE.Vector3(-9.5, -8.9, 0.0) },
      uFogColor: { value: new THREE.Color(0xe9e1c7) },
      uFogDensity: { value: 0.0124 },
    };

    this.probeGx = sim.nx * 0.52;
    this.probeGy = sim.ny * 0.50;

    this.dragTarget = null;
    this.hoverTarget = null;
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.waterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.dragHitPoint = new THREE.Vector3();

    this.pulseRings = [];

    this._initRendererAndCamera();
    this._initSkyAndLights();
    this._initCreekValleyAndPebbleBed();
    this._initWaterSurface();
    this._initRiversideNature();
    this._initSunbeamsAndMotes();
    this._initRudderInstancing();
    this._initStreamlines();
    this._initDraggableBoulder();
    this._initProbe();
    this._initPointerEvents();
    this.resize();
  }

  gridToWorldX(gx) {
    return (gx / (this.sim.nx - 1) - 0.5) * WORLD_W;
  }

  gridToWorldZ(gy) {
    return (gy / (this.sim.ny - 1) - 0.5) * WORLD_D;
  }

  worldToGridX(wx) {
    return (wx / WORLD_W + 0.5) * (this.sim.nx - 1);
  }

  worldToGridY(wz) {
    return (wz / WORLD_D + 0.5) * (this.sim.ny - 1);
  }

  _terrainHeight(wx, wz) {
    const meander = Math.sin(wx * 0.058 + 0.35) * 0.95 + Math.cos(wx * 0.028 - 0.6) * 0.55;
    const zRel = wz - meander;
    const absZ = Math.abs(zRel);

    let h = CREEK_BED_Y;
    h += Math.sin(wx * 0.21 + wz * 0.16) * 0.13 + Math.cos(wx * 0.13 - wz * 0.26) * 0.10;
    const dxL = wx + 10.5;
    const dzL = wz - 6.2;
    h += Math.exp(-(dxL * dxL + dzL * dzL) * 0.025) * 0.42;

    if (zRel < -7.9) {
      const d = -7.9 - zRel;
      const s = Math.min(1.0, d / 4.8);
      const bankRise = s * s * (3.0 - 2.0 * s) * 2.15;
      const cd = (wx + 2.5) * 0.055;
      const clearingDip = Math.exp(-(cd * cd));
      const slopeMul = 1.0 * (1.0 - clearingDip) + 0.22 * clearingDip;
      const hill =
        Math.max(0, d - 3.6) * 0.09 * slopeMul +
        Math.sin(wx * 0.095 + zRel * 0.085) * 0.48 * Math.min(1, d / 7.5) +
        Math.cos(wx * 0.17 - zRel * 0.11) * 0.24 * Math.min(1, d / 6.0);
      h += bankRise + hill;
    } else if (zRel > 8.3) {
      const d = zRel - 8.3;
      const s = Math.min(1.0, d / 5.2);
      const bankRise = s * s * (3.0 - 2.0 * s) * 1.90;
      const roll = Math.sin(wx * 0.12 - zRel * 0.10) * 0.22 * Math.min(1, d / 7.0);
      h += bankRise + roll;
    } else if (absZ > 6.2) {
      const t = (absZ - 6.2) / 2.1;
      h += t * t * 0.42;
    }
    return h;
  }

  setProbeGridPos(gx, gy) {
    this.probeGx = Math.max(8, Math.min(this.sim.nx - 8, gx));
    this.probeGy = Math.max(6, Math.min(this.sim.ny - 6, gy));
    this._syncProbeMesh(0);
    this.markDirty();
  }

  syncRockFromSim() {
    this._syncBoulderMesh();
    this.markDirty();
  }

  triggerRippleVisual(gx, gy) {
    const wx = this.gridToWorldX(gx);
    const wz = this.gridToWorldZ(gy);
    const geo = new THREE.PlaneGeometry(1.1, 1.1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xfffaf0,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, 0.05, wz);
    mesh.renderOrder = 6;
    this.scene.add(mesh);
    this.pulseRings.push({ mesh, age: 0 });
    this.markDirty();
  }

  _getSoftRingTexture() {
    if (this._softRingTex) return this._softRingTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 30, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.45, 'rgba(255,252,240,0.0)');
    g.addColorStop(0.72, 'rgba(255,252,240,0.95)');
    g.addColorStop(0.86, 'rgba(255,248,225,0.45)');
    g.addColorStop(1.0, 'rgba(255,248,225,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = new THREE.CanvasTexture(c);
    return this._softRingTex;
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    const fogColor = this.sharedUniforms.uFogColor.value;
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(fogColor.getHex(), this.sharedUniforms.uFogDensity.value);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(39, w / h, 0.2, 260);
    this.camera.position.set(-7.6, 8.7, 23.0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.07;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this._frameCount = 0;
    this._needsRender = true;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.055;
    this.controls.minDistance = 7.5;
    this.controls.maxDistance = 46.0;
    this.controls.maxPolarAngle = Math.PI * 0.472;
    this.controls.minPolarAngle = 0.16;
    this.controls.target.set(0.8, 0.35, -1.8);
    this.controls.update();

    this.controls.addEventListener('change', () => {
      this._needsRender = true;
    });
    this.controls.addEventListener('start', () => {
      this._markInteracted();
      this._needsRender = true;
      this.container.classList.add('is-grabbing');
    });
    this.controls.addEventListener('end', () => {
      this.container.classList.remove('is-grabbing');
    });
  }

  _initSkyAndLights() {
    const skyGeo = new THREE.SphereGeometry(190, 24, 16);
    const sunDir = this.sharedUniforms.uSunDir.value;
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uHorizon: { value: new THREE.Color(0xf4e4bf) },
        uMidSky: { value: new THREE.Color(0xcce4da) },
        uZenith: { value: new THREE.Color(0x7cb3c6) },
        uSunGlow: { value: new THREE.Color(0xfff0b5) },
        uSunCore: { value: new THREE.Color(0xfffce8) },
        uSunDir: { value: sunDir },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uHorizon;
        uniform vec3 uMidSky;
        uniform vec3 uZenith;
        uniform vec3 uSunGlow;
        uniform vec3 uSunCore;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.20, h));
          col = mix(col, uZenith, smoothstep(0.16, 0.68, h));
          float sunAmt = max(dot(d, uSunDir), 0.0);
          col = mix(col, uSunGlow, pow(sunAmt, 2.8) * 0.74);
          col += uSunCore * pow(sunAmt, 22.0) * 0.68;
          col = mix(col, uHorizon * 1.05, exp(-h * 8.5) * 0.48);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Luminous sky-cyan fill over rich cool emerald-forest bounce
    const hemi = new THREE.HemisphereLight(0xdff3f7, 0x224a3a, 0.94);
    this.scene.add(hemi);

    // Warm golden late-afternoon sun casting crisp soft shadows across pebbles, rudders & boulders
    const sun = new THREE.DirectionalLight(0xffe1a0, 2.65);
    sun.position.set(-25, 22, -33);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 8;
    sun.shadow.camera.far = 84;
    sun.shadow.camera.left = -22;
    sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 16;
    sun.shadow.camera.bottom = -16;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 2.6;
    this.scene.add(sun);

    // Cool sparkling turquoise-emerald water-bounce fill from foreground
    const fill = new THREE.DirectionalLight(0x90cfc6, 0.48);
    fill.position.set(18, 9, 22);
    this.scene.add(fill);
  }

  // ---------------------------------------------------------------------------
  // PROCEDURAL PAINTERLY TEXTURES
  // ---------------------------------------------------------------------------

  _buildPebbleBedTexture() {
    const size = 512;
    const albedoCan = document.createElement('canvas');
    albedoCan.width = size;
    albedoCan.height = size;
    const ctx = albedoCan.getContext('2d');
    const rand = mulberry32(4219);

    ctx.fillStyle = '#a89b7e';
    ctx.fillRect(0, 0, size, size);

    const palette = [
      [216, 188, 138], // sunlit honey sandstone
      [198, 152, 108], // warm river ochre
      [188, 126, 94],  // river terracotta quartz
      [228, 218, 196], // ivory limestone pebble
      [134, 152, 148], // cool wet river slate
      [148, 168, 136], // jadeite sage stone
      [172, 158, 134], // smooth river granite
      [114, 128, 122], // deep blue-gray cobble
      [208, 178, 124], // golden siltstone
    ];

    for (let i = 0; i < 2400; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.9 + rand() * 2.1;
      const c = palette[Math.floor(rand() * palette.length)];
      const k = 0.78 + rand() * 0.30;
      ctx.fillStyle = `rgb(${Math.min(255, (c[0] * k) | 0)},${Math.min(255, (c[1] * k) | 0)},${Math.min(255, (c[2] * k) | 0)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < 820; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const rx = 4.2 + Math.pow(rand(), 1.5) * 14.5;
      const ry = rx * (0.56 + rand() * 0.38);
      const ang = rand() * Math.PI;
      const base = palette[Math.floor(rand() * palette.length)];
      const bright = 0.80 + rand() * 0.32;
      const r0 = Math.min(255, (base[0] * bright) | 0);
      const g0 = Math.min(255, (base[1] * bright) | 0);
      const b0 = Math.min(255, (base[2] * bright) | 0);

      for (let ox = -size; ox <= size; ox += size) {
        for (let oy = -size; oy <= size; oy += size) {
          const px = cx + ox;
          const py = cy + oy;
          if (px < -24 || px > size + 24 || py < -24 || py > size + 24) continue;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);

          ctx.fillStyle = 'rgba(28, 44, 42, 0.38)';
          ctx.beginPath();
          ctx.ellipse(1.1, 1.3, rx + 0.9, ry + 0.9, 0, 0, Math.PI * 2);
          ctx.fill();

          const grad = ctx.createRadialGradient(-rx * 0.28, -ry * 0.28, rx * 0.08, 0, 0, rx * 1.08);
          grad.addColorStop(0, `rgb(${Math.min(255, r0 + 38)},${Math.min(255, g0 + 35)},${Math.min(255, b0 + 26)})`);
          grad.addColorStop(0.68, `rgb(${r0},${g0},${b0})`);
          grad.addColorStop(1, `rgb(${(r0 * 0.62) | 0},${(g0 * 0.65) | 0},${(b0 * 0.68) | 0})`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    const map = new THREE.CanvasTexture(albedoCan);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(22, 22);
    map.anisotropy = 4;
    return map;
  }

  _buildMossyBankTexture() {
    const size = 256;
    const can = document.createElement('canvas');
    can.width = size;
    can.height = size;
    const ctx = can.getContext('2d');
    const rand = mulberry32(9917);

    // Rich woodland emerald moss & leaf-litter carpet (more organic texture detail so slopes never look like plastic!)
    ctx.fillStyle = '#366634';
    ctx.fillRect(0, 0, size, size);

    const greens = [
      [48, 96, 46],
      [66, 118, 48],
      [96, 142, 54],
      [34, 74, 44],
      [118, 156, 60],
      [62, 82, 48],
      [92, 84, 56], // warm woodland leaf-litter accents
    ];

    for (let i = 0; i < 1800; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 2.5 + rand() * 10;
      const g = greens[Math.floor(rand() * greens.length)];
      ctx.fillStyle = `rgba(${g[0]},${g[1]},${g[2]},${0.22 + rand() * 0.28})`;
      for (let ox = -size; ox <= size; ox += size) {
        for (let oy = -size; oy <= size; oy += size) {
          const px = x + ox;
          const py = y + oy;
          if (px < -14 || px > size + 14 || py < -14 || py > size + 14) continue;
          ctx.beginPath();
          ctx.ellipse(px, py, r, r * (0.5 + rand() * 0.45), rand() * Math.PI, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Crisp micro grass/clover & fallen twig detail
    for (let i = 0; i < 900; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const ang = rand() * Math.PI * 2;
      const len = 3 + rand() * 6;
      ctx.strokeStyle = rand() > 0.38 ? 'rgba(146, 184, 74, 0.30)' : 'rgba(26, 56, 38, 0.35)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    return tex;
  }

  _buildGraniteRockTextures() {
    const size = 256;
    const can = document.createElement('canvas');
    can.width = size;
    can.height = size;
    const ctx = can.getContext('2d');

    const bCan = document.createElement('canvas');
    bCan.width = size;
    bCan.height = size;
    const bCtx = bCan.getContext('2d');

    const rand = mulberry32(7331);

    // Sunlit warm-cool speckled river granite (lifted so boulders read as natural river stone, never charcoal!)
    ctx.fillStyle = '#9b9e96';
    ctx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 360; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = 12 + rand() * 44;
      const h = 3 + rand() * 12;
      const v = 116 + Math.floor(rand() * 72);
      const warm = Math.floor((rand() - 0.42) * 20);
      ctx.fillStyle = `rgba(${Math.min(255, v + warm)}, ${Math.min(255, v + 3)}, ${Math.min(255, v - warm * 0.3)}, 0.28)`;
      ctx.fillRect(x - w * 0.5, y - h * 0.5, w, h);

      const bv = 72 + Math.floor(rand() * 110);
      bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.34)`;
      bCtx.fillRect(x - w * 0.5, y - h * 0.5, w, h);
    }

    // Stratified mineral fissures & crevices
    for (let i = 0; i < 65; i++) {
      let x = rand() * size;
      let y = rand() * size;
      ctx.strokeStyle = 'rgba(46, 54, 56, 0.40)';
      ctx.lineWidth = 0.8 + rand() * 1.4;
      bCtx.strokeStyle = 'rgba(18, 18, 18, 0.72)';
      bCtx.lineWidth = 1.4 + rand() * 2.2;
      ctx.beginPath();
      bCtx.beginPath();
      ctx.moveTo(x, y);
      bCtx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += (rand() - 0.3) * 20;
        y += (rand() - 0.5) * 8;
        ctx.lineTo(x, y);
        bCtx.lineTo(x, y);
      }
      ctx.stroke();
      bCtx.stroke();
    }

    // Fine quartz & sage-mint river lichen speckles
    for (let i = 0; i < 2000; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.6 + rand() * 1.5;
      const roll = rand();
      if (roll < 0.45) ctx.fillStyle = 'rgba(236, 232, 220, 0.32)';
      else if (roll < 0.80) ctx.fillStyle = 'rgba(56, 62, 64, 0.26)';
      else ctx.fillStyle = 'rgba(166, 192, 152, 0.36)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const map = new THREE.CanvasTexture(can);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(2, 2);

    const bumpMap = new THREE.CanvasTexture(bCan);
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(2, 2);

    return { map, bumpMap };
  }

  _buildWoodGrainTexture() {
    const can = document.createElement('canvas');
    can.width = 256;
    can.height = 256;
    const ctx = can.getContext('2d');
    const rand = mulberry32(5521);

    const grad = ctx.createLinearGradient(0, 0, 256, 0);
    grad.addColorStop(0, '#c89b66');
    grad.addColorStop(0.5, '#e2bc85');
    grad.addColorStop(1, '#ca9c66');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 140; i++) {
      const y = rand() * 256;
      const dark = rand() > 0.4;
      ctx.strokeStyle = dark
        ? `rgba(124, 82, 42, ${0.08 + rand() * 0.16})`
        : `rgba(255, 238, 204, ${0.08 + rand() * 0.14})`;
      ctx.lineWidth = 0.8 + rand() * 2.0;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 256; x += 32) {
        ctx.lineTo(x, y + Math.sin(x * 0.03 + i) * 3.2);
      }
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  _buildBarkTexture() {
    const can = document.createElement('canvas');
    can.width = 128;
    can.height = 256;
    const ctx = can.getContext('2d');
    const rand = mulberry32(3109);

    ctx.fillStyle = '#5a4f44';
    ctx.fillRect(0, 0, 128, 256);

    for (let i = 0; i < 200; i++) {
      const x = rand() * 128;
      const y = rand() * 256;
      const h = 14 + rand() * 54;
      const w = 1.5 + rand() * 4.5;
      const tone = rand();
      if (tone < 0.42) ctx.fillStyle = 'rgba(34, 32, 30, 0.44)';
      else if (tone < 0.78) ctx.fillStyle = 'rgba(130, 122, 106, 0.34)';
      else ctx.fillStyle = 'rgba(94, 134, 72, 0.30)';
      ctx.fillRect(x, y, w, h);
    }

    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3);
    return tex;
  }

  _buildLeafClusterTexture() {
    const size = 256;
    const can = document.createElement('canvas');
    can.width = size;
    can.height = size;
    const ctx = can.getContext('2d');
    const rand = mulberry32(6143);

    ctx.clearRect(0, 0, size, size);

    // Subtle shadowed inner foliage mass for organic Ghibli volume (prevents see-through plane seams)
    const coreG = ctx.createRadialGradient(128, 138, 12, 128, 134, 72);
    coreG.addColorStop(0, 'rgba(92, 132, 82, 0.92)');
    coreG.addColorStop(0.65, 'rgba(110, 152, 92, 0.72)');
    coreG.addColorStop(1, 'rgba(110, 152, 92, 0.0)');
    ctx.fillStyle = coreG;
    ctx.beginPath();
    ctx.arc(128, 134, 72, 0, Math.PI * 2);
    ctx.fill();

    // 145 lush overlapping painterly leaves: cool shaded undersides -> warm sunlit golden crowns!
    for (let i = 0; i < 145; i++) {
      const a = rand() * Math.PI * 2;
      const rad = Math.pow(rand(), 0.68) * 102;
      const lx = 128 + Math.cos(a) * rad;
      const ly = 128 + Math.sin(a) * rad * 0.90;
      const leafLen = 17 + rand() * 21;
      const leafWid = leafLen * (0.52 + rand() * 0.16);
      const rot = a + (rand() - 0.5) * 1.05;

      const sunLift = Math.max(0, Math.min(1, (192 - ly) / 172)) * 0.72 + (rad / 104) * 0.28;
      const r = Math.floor(118 + sunLift * 124);
      const g = Math.floor(164 + sunLift * 86);
      const b = Math.floor(96 + sunLift * 44);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.fillStyle = `rgb(${Math.min(255, r)}, ${Math.min(255, g)}, ${Math.min(255, b)})`;
      ctx.beginPath();
      ctx.moveTo(-leafLen * 0.5, 0);
      ctx.quadraticCurveTo(0, -leafWid, leafLen * 0.55, 0);
      ctx.quadraticCurveTo(0, leafWid, -leafLen * 0.5, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    const tex = new THREE.CanvasTexture(can);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildWildflowerTextures() {
    const dCan = document.createElement('canvas');
    dCan.width = 128;
    dCan.height = 128;
    const dCtx = dCan.getContext('2d');
    dCtx.clearRect(0, 0, 128, 128);
    const nPetals = 15;
    for (let i = 0; i < nPetals; i++) {
      const a = (i / nPetals) * Math.PI * 2;
      dCtx.save();
      dCtx.translate(64, 64);
      dCtx.rotate(a);
      const pg = dCtx.createLinearGradient(8, 0, 56, 0);
      pg.addColorStop(0, '#ebe2c5');
      pg.addColorStop(0.4, '#fffdf6');
      pg.addColorStop(1, '#ffffff');
      dCtx.fillStyle = pg;
      dCtx.beginPath();
      dCtx.moveTo(10, -3.5);
      dCtx.quadraticCurveTo(38, -8.5, 57, 0);
      dCtx.quadraticCurveTo(38, 8.5, 10, 3.5);
      dCtx.closePath();
      dCtx.fill();
      dCtx.restore();
    }
    const cg = dCtx.createRadialGradient(61, 61, 3, 64, 64, 17);
    cg.addColorStop(0, '#ffe368');
    cg.addColorStop(0.65, '#e8a825');
    cg.addColorStop(1, '#b57214');
    dCtx.fillStyle = cg;
    dCtx.beginPath();
    dCtx.arc(64, 64, 16, 0, Math.PI * 2);
    dCtx.fill();
    const daisyTex = new THREE.CanvasTexture(dCan);
    daisyTex.colorSpace = THREE.SRGBColorSpace;

    const rCan = document.createElement('canvas');
    rCan.width = 128;
    rCan.height = 128;
    const rCtx = rCan.getContext('2d');
    rCtx.clearRect(0, 0, 128, 128);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.25;
      rCtx.save();
      rCtx.translate(64, 64);
      rCtx.rotate(a);
      const pg = rCtx.createRadialGradient(12, 0, 4, 34, 0, 38);
      pg.addColorStop(0, '#a61c3d');
      pg.addColorStop(0.45, '#e24f76');
      pg.addColorStop(0.85, '#fca7be');
      pg.addColorStop(1, '#ffe0e8');
      rCtx.fillStyle = pg;
      rCtx.beginPath();
      rCtx.moveTo(6, 0);
      rCtx.lineTo(44, -18);
      rCtx.lineTo(54, -9);
      rCtx.lineTo(49, 0);
      rCtx.lineTo(54, 9);
      rCtx.lineTo(44, 18);
      rCtx.closePath();
      rCtx.fill();
      rCtx.restore();
    }
    rCtx.fillStyle = '#fff3cf';
    rCtx.beginPath();
    rCtx.arc(64, 64, 7.5, 0, Math.PI * 2);
    rCtx.fill();
    const dianthusTex = new THREE.CanvasTexture(rCan);
    dianthusTex.colorSpace = THREE.SRGBColorSpace;

    return { daisyTex, dianthusTex };
  }

  // ---------------------------------------------------------------------------
  // CREEK VALLEY TERRAIN: VERTEX-GOBO + TRI-BLEND + BRIGHT CAUSTICS + WET SHORE
  // ---------------------------------------------------------------------------
  _initCreekValleyAndPebbleBed() {
    const bedGeo = new THREE.PlaneGeometry(210, 210, 96, 96);
    bedGeo.rotateX(-Math.PI / 2);

    const pos = bedGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this._terrainHeight(x, z));
    }
    bedGeo.computeVertexNormals();

    const pebbleTex = this._buildPebbleBedTexture();
    const mossTex = this._buildMossyBankTexture();

    const bedMat = new THREE.MeshStandardMaterial({
      map: pebbleTex,
      roughness: 0.86,
      metalness: 0.02,
    });

    bedMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.uniforms.uFlowDir = this.sharedUniforms.uFlowDir;
      shader.uniforms.uRockPos = this.sharedUniforms.uRockPos;
      shader.uniforms.uMossMap = { value: mossTex };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           varying vec3 vTerrainWorldPos;
           varying float vSunGobo;
           ${GLSL_CANOPY_GOBO}`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
           vSunGobo = canopySunlight(vTerrainWorldPos.xz, uTime);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;
           uniform vec2 uFlowDir;
           uniform vec3 uRockPos;
           uniform sampler2D uMossMap;
           varying vec3 vTerrainWorldPos;
           varying float vSunGobo;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           float hY = vTerrainWorldPos.y;
           vec2 wpXZ = vTerrainWorldPos.xz;
           vec3 mossCol = texture2D(uMossMap, wpXZ * 0.16).rgb;

           float shoreNoise = sin(wpXZ.x * 0.55 + wpXZ.y * 0.42) * 0.12 + cos(wpXZ.x * 0.25 - wpXZ.y * 0.58) * 0.08;
           float mossBlend = smoothstep(-0.08, 0.34, hY + shoreNoise);
           float meadowPatch = 0.5 + 0.5 * sin(wpXZ.x * 0.16 + wpXZ.y * 0.13);
           vec3 lushMoss = mix(mossCol * vec3(0.74, 1.04, 0.80), mossCol * vec3(1.14, 1.18, 0.72), meadowPatch * 0.58);
           diffuseColor.rgb = mix(diffuseColor.rgb * vec3(1.08, 1.05, 0.96), lushMoss, mossBlend);

           // Wet shoreline darkening right at water's edge
           float wetBand = smoothstep(0.42, 0.02, hY) * smoothstep(-1.45, -0.10, hY);
           diffuseColor.rgb *= mix(1.0, 0.74, wetBand * 0.78);

           // Soft analytical contact AO under the draggable boulder
           float dRock = length(wpXZ - uRockPos.xy);
           diffuseColor.rgb *= mix(0.48, 1.0, smoothstep(0.75, 2.35, dRock));

           // Rich dappled woodland canopy sunlight & cool emerald forest shadows
           vec3 goboTint = mix(vec3(0.38, 0.58, 0.56), vec3(1.22, 1.14, 0.94), vSunGobo);
           diffuseColor.rgb *= goboTint;

           // Luminous animated sunlight caustics dancing on submerged creek pebbles!
           float subMask = smoothstep(0.02, -0.22, hY) * smoothstep(-2.4, -0.55, hY);
           if (subMask > 0.01) {
             vec2 cp = (wpXZ - uFlowDir * (uTime * 0.72)) * 0.95;
             float c1 = abs(sin(cp.x + sin(cp.y * 1.25 + uTime * 0.65)) * cos(cp.y + cos(cp.x * 1.15 - uTime * 0.55)));
             float caust = pow(clamp(1.0 - c1, 0.0, 1.0), 3.1) * subMask * vSunGobo;
             diffuseColor.rgb += vec3(0.58, 0.54, 0.34) * caust * 1.05;
           }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float wetGloss = smoothstep(0.38, 0.02, vTerrainWorldPos.y) * smoothstep(-0.35, 0.04, vTerrainWorldPos.y);
           roughnessFactor = mix(roughnessFactor, 0.24, wetGloss);`
        );
    };

    this.seabed = new THREE.Mesh(bedGeo, bedMat);
    this.seabed.receiveShadow = true;
    this.scene.add(this.seabed);
  }

  // ---------------------------------------------------------------------------
  // JEWEL-LIKE WOODLAND CREEK WATER SHADER (Streaming Boulder Rapids + Mirror Pools + Sparkles)
  // ---------------------------------------------------------------------------
  _initWaterSurface() {
    const innerX = 76;
    const innerZ = 48;
    const pad = 7;
    const segX = innerX + pad * 2;
    const segZ = innerZ + pad * 2;

    const vertsX = segX + 1;
    const vertsZ = segZ + 1;
    const positions = new Float32Array(vertsX * vertsZ * 3);
    const uvs = new Float32Array(vertsX * vertsZ * 2);

    const mapCoord = (i, inner, totalPad, halfActive, halfFar) => {
      if (i < totalPad) {
        const t = 1.0 - i / totalPad;
        return -halfActive - (halfFar - halfActive) * (t * t);
      } else if (i > totalPad + inner) {
        const t = (i - (totalPad + inner)) / totalPad;
        return halfActive + (halfFar - halfActive) * (t * t);
      }
      const f = (i - totalPad) / inner;
      return (f - 0.5) * halfActive * 2.0;
    };

    const halfW = WORLD_W * 0.5;
    const halfD = WORLD_D * 0.5;
    const farX = 104.0;
    const farZ = 22.0;

    let pIdx = 0;
    let uIdx = 0;
    for (let iz = 0; iz <= segZ; iz++) {
      const wz = mapCoord(iz, innerZ, pad, halfD, farZ);
      const simV = wz / WORLD_D + 0.5;
      for (let ix = 0; ix <= segX; ix++) {
        const wx = mapCoord(ix, innerX, pad, halfW, farX);
        const simU = wx / WORLD_W + 0.5;
        positions[pIdx++] = wx;
        positions[pIdx++] = 0;
        positions[pIdx++] = wz;
        uvs[uIdx++] = simU;
        uvs[uIdx++] = simV;
      }
    }

    const indices = [];
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * vertsX + ix;
        const b = a + 1;
        const c = a + vertsX;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const waterGeo = new THREE.BufferGeometry();
    waterGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    waterGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    waterGeo.setIndex(indices);

    this.waterUniforms = {
      uTime: this.sharedUniforms.uTime,
      uFluidTex: { value: this.fluidTex },
      uTexel: { value: new THREE.Vector2(1 / this.sim.nx, 1 / this.sim.ny) },
      uSunDir: this.sharedUniforms.uSunDir,
      uFogColor: this.sharedUniforms.uFogColor,
      uFogDensity: this.sharedUniforms.uFogDensity,
      uRockPos: this.sharedUniforms.uRockPos,
      uCurrentSpeed: this.sharedUniforms.uCurrentSpeed,
      uFlowDir: this.sharedUniforms.uFlowDir,
      // Translucent sunlit crystal-aquamarine shallows -> rich jewel woodland emerald-teal center!
      uShallowColor: { value: new THREE.Color(0x5abfb0) },
      uDeepColor: { value: new THREE.Color(0x0e4f58) },
      uSkyReflect: { value: new THREE.Color(0xf0f1df) },
      uCanopyReflect: { value: new THREE.Color(0x1b543b) },
      uSunColor: { value: new THREE.Color(0xfff5cb) },
    };

    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        uniform float uTime;
        uniform sampler2D uFluidTex;
        uniform float uCurrentSpeed;
        uniform vec2 uFlowDir;
        varying vec3 vWorldPos;
        varying vec2 vSimUv;
        varying float vVort;
        varying float vDepth;
        varying float vSunGobo;
        varying float vDomainMask;

        ${GLSL_TERRAIN_HEIGHT}
        ${GLSL_CANOPY_GOBO}

        float ambientWave(vec2 p, float t) {
          float drift = t * (0.55 + uCurrentSpeed * 0.65);
          float along = dot(p, uFlowDir);
          float across = p.x * (-uFlowDir.y) + p.y * uFlowDir.x;
          return sin(along * 0.42 - drift * 1.15 + across * 0.18) * 0.028
               + cos(along * 0.24 - drift * 0.72 - across * 0.36) * 0.020
               + sin(along * 0.88 - drift * 1.55 + across * 0.54) * 0.009;
        }

        void main() {
          vec3 pos = position;
          vSimUv = uv;

          vec2 edge = smoothstep(0.0, 0.08, uv) * smoothstep(1.0, 0.92, uv);
          float mask = edge.x * edge.y;
          vDomainMask = mask;

          vec4 fdata = texture2D(uFluidTex, clamp(uv, 0.005, 0.995));
          float pressure = (fdata.r - 0.5) * 2.0;
          float vort = (fdata.g - 0.5) * 2.0;
          vVort = vort * mask;

          float h = ambientWave(pos.xz, uTime) + (pressure * 0.11 - abs(vort) * 0.036) * mask;
          pos.y += h;

          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vWorldPos = wp.xyz;
          vDepth = wp.y - creekTerrainHeight(wp.xz);
          vSunGobo = canopySunlight(wp.xz, uTime);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform sampler2D uFluidTex;
        uniform vec2 uTexel;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        uniform vec3 uRockPos;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uSkyReflect;
        uniform vec3 uCanopyReflect;
        uniform vec3 uSunColor;
        uniform float uCurrentSpeed;
        uniform vec2 uFlowDir;

        varying vec3 vWorldPos;
        varying vec2 vSimUv;
        varying float vVort;
        varying float vDepth;
        varying float vSunGobo;
        varying float vDomainMask;

        void main() {
          if (vDepth <= 0.002) discard;

          vec3 V = normalize(cameraPosition - vWorldPos);
          vec2 p = vWorldPos.xz;
          float drift = uTime * (0.55 + uCurrentSpeed * 0.65);
          float along = dot(p, uFlowDir);
          float across = p.x * (-uFlowDir.y) + p.y * uFlowDir.x;

          // Analytic ripple derivatives + fine sunlit micro-facets for glittering brook sparkles!
          float dAlong =
              cos(along * 0.42 - drift * 1.15 + across * 0.18) * 0.012
            - sin(along * 0.24 - drift * 0.72 - across * 0.36) * 0.005
            + cos(along * 0.88 - drift * 1.55 + across * 0.54) * 0.008
            + cos(along * 2.35 - drift * 2.65 + across * 1.85) * 0.013
            + cos(along * 4.40 - drift * 3.80 - across * 3.20) * 0.006;
          float dAcross =
              cos(along * 0.42 - drift * 1.15 + across * 0.18) * 0.005
            + sin(along * 0.24 - drift * 0.72 - across * 0.36) * 0.007
            + cos(along * 2.35 - drift * 2.65 + across * 1.85) * 0.009
            + sin(along * 3.60 - drift * 3.10 - across * 2.60) * 0.008;

          vec2 flowPerp = vec2(-uFlowDir.y, uFlowDir.x);
          vec2 grad = uFlowDir * dAlong + flowPerp * dAcross;

          vec2 uvC = clamp(vSimUv, 0.01, 0.99);
          vec4 fR = texture2D(uFluidTex, clamp(uvC + vec2(uTexel.x * 2.0, 0.0), 0.01, 0.99));
          vec4 fL = texture2D(uFluidTex, clamp(uvC - vec2(uTexel.x * 2.0, 0.0), 0.01, 0.99));
          vec4 fU = texture2D(uFluidTex, clamp(uvC + vec2(0.0, uTexel.y * 2.0), 0.01, 0.99));
          vec4 fD = texture2D(uFluidTex, clamp(uvC - vec2(0.0, uTexel.y * 2.0), 0.01, 0.99));
          float fluidDx = ((fR.r - fL.r) * 0.30 + (abs(fL.g - 0.5) - abs(fR.g - 0.5)) * 0.26) * vDomainMask;
          float fluidDz = ((fU.r - fD.r) * 0.30 + (abs(fD.g - 0.5) - abs(fU.g - 0.5)) * 0.26) * vDomainMask;

          // Natural stream-swept rapids around the immersed river boulder (NO circular bullseye rings!)
          vec2 toRock = p - uRockPos.xy;
          float rDist = length(toRock);
          float rockImm = uRockPos.z;
          float rockAlong = dot(toRock, uFlowDir);
          float rockAcross = abs(dot(toRock, flowPerp));
          // Stretched downstream chevron wake turbulence
          float wakeDist = abs(rockAcross - (0.88 + max(0.0, rockAlong) * 0.28));
          float vWake = smoothstep(0.62, 0.05, wakeDist) * smoothstep(-0.35, 0.75, rockAlong) * smoothstep(5.8, 1.3, rockAlong);
          float bowCrest = smoothstep(1.65, 1.02, rDist) * smoothstep(-1.75, -0.35, rockAlong) * smoothstep(0.65, -0.45, rockAlong);
          vec2 wakeRipple = (vWake + bowCrest) * rockImm * 0.16 * vec2(sin(along * 4.5 - drift * 4.0), cos(across * 4.5));

          vec3 N = normalize(vec3(-grad.x * 2.6 - fluidDx * 0.65 + wakeRipple.x, 1.0, -grad.y * 2.6 - fluidDz * 0.65 + wakeRipple.y));

          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.05 + 0.86 * pow(1.0 - ndotv, 3.8);

          // Rich jewel emerald-teal Beer-Lambert depth tint (clear warm gravel bars -> deep jade pool!)
          float depthT = 1.0 - exp(-vDepth * 1.05);
          vec3 waterBody = mix(uShallowColor, uDeepColor, clamp(depthT * 0.90 + (1.0 - ndotv) * 0.26, 0.0, 1.0));
          waterBody *= mix(0.60, 1.18, vSunGobo);

          // Lush green canopy mirror reflection along the far shaded bank (signature look of image_2!)
          float farBankRefl = smoothstep(-3.2, -7.8, p.y) * smoothstep(0.05, 0.55, vDepth);
          float bankMask = clamp(smoothstep(1.25, 0.25, vDepth) * 0.55 + farBankRefl * 0.72, 0.0, 1.0);
          vec3 R = reflect(-V, N);
          float skySunRefl = pow(max(dot(R, uSunDir), 0.0), 4.5);
          vec3 skyEnv = mix(uSkyReflect, uSunColor, skySunRefl * 0.76);
          vec3 reflCol = mix(skyEnv, uCanopyReflect * mix(0.65, 1.18, vSunGobo), bankMask * 0.74);

          // Downstream-stretched frothy water noise (looks genuinely liquid and aerated!)
          vec2 stretchedP = vec2(along * 1.15 - uTime * (1.25 + uCurrentSpeed * 0.95), across * 2.35);
          float lacy = 0.5 + 0.28 * sin(stretchedP.x * 1.8 + sin(stretchedP.y * 1.5)) * cos(stretchedP.y * 1.7 - stretchedP.x * 0.7)
                           + 0.22 * sin(stretchedP.x * 3.4 - stretchedP.y * 2.9 + uTime * 1.1);

          // Soft lacy shoreline foam
          float shoreEdge = smoothstep(0.25, 0.03, vDepth);
          float shoreFoam = smoothstep(0.50, 0.76, lacy + shoreEdge * 0.34) * shoreEdge * 0.46;

          // Natural aerated boulder bow-collar & flowing V-wake whitewater (no flat rings!)
          float rockCollar = smoothstep(1.52, 1.02, rDist) * smoothstep(0.75, 1.00, rDist);
          float upstreamBias = smoothstep(0.85, -0.85, rockAlong) * 0.55 + 0.45;
          float rockFoam = (
            smoothstep(0.40, 0.76, lacy * 0.85 + rockCollar * 0.50) * rockCollar * upstreamBias * 0.84
            + smoothstep(0.48, 0.82, lacy + vWake * 0.38) * vWake * 0.62
          ) * rockImm;

          float eddyFoam = smoothstep(0.26, 0.86, abs(vVort)) * smoothstep(0.42, 0.76, lacy) * 0.32;
          float totalFoam = clamp(shoreFoam + rockFoam + eddyFoam, 0.0, 0.88);

          vec3 col = mix(waterBody, reflCol, clamp(fresnel * 0.80 + farBankRefl * 0.28, 0.0, 0.88));
          vec3 foamCol = mix(vec3(0.86, 0.94, 0.92), vec3(1.0, 0.99, 0.94), vSunGobo);
          col = mix(col, foamCol, totalFoam);

          // Crisp sunlit brook sparkles dancing along sunlit ripples (image_3 magic!)
          vec3 H = normalize(uSunDir + V);
          float specSoft = pow(max(dot(N, H), 0.0), 32.0) * 0.28 * vSunGobo;
          float specGlint = pow(max(dot(N, H), 0.0), 175.0) * 1.55 * vSunGobo;
          col += uSunColor * (specSoft + specGlint);

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          float shoreFeather = smoothstep(0.002, 0.24, vDepth);
          float bodyAlpha = mix(0.26, 0.88, clamp(depthT * 0.48 + fresnel * 0.74 + fogFactor * 0.52 + totalFoam * 0.55 + farBankRefl * 0.16, 0.0, 1.0));
          gl_FragColor = vec4(col, bodyAlpha * shoreFeather);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.renderOrder = 2;
    this.scene.add(this.waterMesh);
  }

  // ---------------------------------------------------------------------------
  // SMOOTH-SHADED SCULPTED GRANITE BOULDER BUILDER (Indexed Sphere -> ZERO flat low-poly facets!)
  // ---------------------------------------------------------------------------
  _createSculptedRiverRockGeometry(radius, wSegs, hSegs, seedOffset = 0) {
    // SphereGeometry is indexed -> shared vertices -> silky smooth organic river-worn rock shading!
    const geo = new THREE.SphereGeometry(radius, wSegs, hSegs);
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const len = Math.hypot(x, y, z) || 1;
      const nx = x / len;
      const ny = y / len;
      const nz = z / len;

      // Smooth multi-frequency stratified river-worn shelves & sculptural granite shoulders
      const s1 = Math.sin(nx * 2.5 + seedOffset) * Math.cos(nz * 2.2 - seedOffset * 0.7) * 0.15;
      const s2 = Math.cos(nx * 3.8 - ny * 3.1 + nz * 2.7 + seedOffset * 1.4) * 0.075;
      const s3 = Math.sin(ny * 6.5 + nx * 2.4 + seedOffset) * 0.030;
      const disp = 1.0 + s1 + s2 + s3;

      x = nx * radius * disp * 1.22;
      const yScale = ny < 0 ? 0.54 : 0.72;
      y = ny * radius * disp * yScale;
      z = nz * radius * disp * 0.94;

      pos.setXYZ(i, x, y, z);
    }

    geo.computeVertexNormals();
    const norm = geo.attributes.normal;

    // Warm river granite + mint lichen + sunlit velvety moss cap ONLY on top ledges + dark wet waterline base!
    const cWetBase = new THREE.Color(0x525d5a);
    const cGranite = new THREE.Color(0xc8c7be);
    const cLichen = new THREE.Color(0xb4c7a8);
    const cMossDark = new THREE.Color(0x467830);
    const cMossSun = new THREE.Color(0x88b844);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = norm.getY(i);

      const patch = 0.5 + 0.5 * Math.sin(x * 3.6 + z * 3.2 + seedOffset) * Math.cos(z * 3.9 - x * 2.9);
      const mossMask = smoothstep(0.54, 0.84, ny + (patch - 0.5) * 0.32) * smoothstep(0.0, 0.25, y / radius);
      const lichenMask = smoothstep(0.45, 0.78, patch) * smoothstep(0.08, 0.48, ny) * (1.0 - mossMask);
      const wetMask = smoothstep(0.06, -0.24, y / radius);

      tmp.copy(cGranite);
      tmp.lerp(cLichen, lichenMask * 0.36);
      const mossShade = cMossDark.clone().lerp(cMossSun, smoothstep(0.40, 0.85, y / radius + patch * 0.28));
      tmp.lerp(mossShade, mossMask * 0.88);
      tmp.lerp(cWetBase, wetMask * 0.65);

      cols[i * 3] = tmp.r;
      cols[i * 3 + 1] = tmp.g;
      cols[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  }

  // ---------------------------------------------------------------------------
  // ORGANIC WOODLAND FLORA: UPWARD-NORMAL SUNLIT GRASS, LUSH UNDERGROWTH & TREES
  // ---------------------------------------------------------------------------
  _initRiversideNature() {
    const rand = mulberry32(8831);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    this.graniteTextures = this._buildGraniteRockTextures();
    const barkTex = this._buildBarkTexture();
    const leafClusterTex = this._buildLeafClusterTexture();
    const { daisyTex, dianthusTex } = this._buildWildflowerTextures();

    // 1. BIG-MEDIUM-SMALL Smooth Sculpted Shoreline Granite Clusters (14x10 indexed -> silky smooth & super fast!)
    const shoreRockGeo = this._createSculptedRiverRockGeometry(1.0, 14, 10, 1.7);
    const shoreRockMat = new THREE.MeshStandardMaterial({
      map: this.graniteTextures.map,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.04,
    });
    shoreRockMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vRockGobo;\n${GLSL_CANOPY_GOBO}`)
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec3 rw = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
           vRockGobo = canopySunlight(rw.xz, uTime);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vRockGobo;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           diffuseColor.rgb *= mix(vec3(0.58, 0.74, 0.72), vec3(1.16, 1.10, 0.98), vRockGobo);`
        );
    };

    const stoneTransforms = [];
    const clusterAnchors = [];
    const N_CLUSTERS = 12;

    for (let c = 0; c < N_CLUSTERS; c++) {
      const farBank = c < 9;
      const tNorm = farBank ? (c / 8) : ((c - 9) / 2);
      const wx = farBank
        ? -23.0 + tNorm * 49.0 + (rand() - 0.5) * 3.0
        : -18.0 + tNorm * 24.0 + (rand() - 0.5) * 3.0;
      const meander = Math.sin(wx * 0.058 + 0.35) * 0.95 + Math.cos(wx * 0.028 - 0.6) * 0.55;
      const wz = farBank
        ? meander - (8.8 + rand() * 3.4)
        : meander + (9.3 + rand() * 2.5);

      clusterAnchors.push({ wx, wz, farBank });

      const bigS = 0.72 + rand() * 0.52;
      stoneTransforms.push({
        x: wx,
        z: wz,
        sx: bigS * (0.95 + rand() * 0.42),
        sy: bigS * (0.60 + rand() * 0.34),
        sz: bigS * (0.85 + rand() * 0.38),
        rx: (rand() - 0.5) * 0.20,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.20,
        tint: 0.92 + rand() * 0.20,
      });

      for (let m = 0; m < 2; m++) {
        const ang = rand() * Math.PI * 2;
        const dist = bigS * (0.78 + rand() * 0.80);
        const ms = bigS * (0.40 + rand() * 0.24);
        stoneTransforms.push({
          x: wx + Math.cos(ang) * dist,
          z: wz + Math.sin(ang) * dist * 0.75,
          sx: ms * (0.9 + rand() * 0.45),
          sy: ms * (0.55 + rand() * 0.32),
          sz: ms * (0.85 + rand() * 0.45),
          rx: (rand() - 0.5) * 0.28,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.28,
          tint: 0.86 + rand() * 0.24,
        });
      }

      for (let s = 0; s < 3; s++) {
        const ang = rand() * Math.PI * 2;
        const dist = bigS * (1.0 + rand() * 1.55);
        const ss = 0.18 + rand() * 0.20;
        const sx = wx + Math.cos(ang) * dist;
        const sz = wz + Math.sin(ang) * dist * 0.85 + (farBank ? 0.55 : -0.45);
        stoneTransforms.push({
          x: sx,
          z: sz,
          sx: ss * (0.9 + rand() * 0.48),
          sy: ss * (0.48 + rand() * 0.30),
          sz: ss * (0.85 + rand() * 0.42),
          rx: (rand() - 0.5) * 0.35,
          ry: rand() * Math.PI * 2,
          rz: (rand() - 0.5) * 0.35,
          tint: 0.88 + rand() * 0.22,
        });
      }
    }

    const stoneInst = new THREE.InstancedMesh(shoreRockGeo, shoreRockMat, stoneTransforms.length);
    stoneInst.castShadow = true;
    stoneInst.receiveShadow = true;
    for (let i = 0; i < stoneTransforms.length; i++) {
      const st = stoneTransforms[i];
      const wy = this._terrainHeight(st.x, st.z);
      dummy.position.set(st.x, wy + st.sy * 0.26, st.z);
      dummy.rotation.set(st.rx, st.ry, st.rz);
      dummy.scale.set(st.sx, st.sy, st.sz);
      dummy.updateMatrix();
      stoneInst.setMatrixAt(i, dummy.matrix);
      color.setRGB(st.tint, st.tint * (0.98 + rand() * 0.04), st.tint * (0.95 + rand() * 0.06));
      stoneInst.setColorAt(i, color);
    }
    stoneInst.instanceMatrix.needsUpdate = true;
    stoneInst.instanceColor.needsUpdate = true;
    this.scene.add(stoneInst);

    // 2. Mossy Weathered Fallen Stream Logs
    const buildMossyLog = (x, z, yaw, len, rad) => {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-len * 0.5, 0.0, 0.0),
        new THREE.Vector3(-len * 0.15, 0.09, 0.12),
        new THREE.Vector3(len * 0.22, 0.05, -0.08),
        new THREE.Vector3(len * 0.5, -0.10, 0.04),
      ]);
      const geo = new THREE.TubeGeometry(curve, 12, rad, 8, false);
      const pos = geo.attributes.position;
      const nrm = geo.attributes.normal;
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const ny = nrm.getY(i);
        const moss = smoothstep(0.45, 0.82, ny);
        const c = new THREE.Color(0x7c6d5a).lerp(new THREE.Color(0x629438), moss * 0.82);
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mat = new THREE.MeshLambertMaterial({
        map: barkTex,
        vertexColors: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const wy = this._terrainHeight(x, z);
      mesh.position.set(x, wy + rad * 0.55, z);
      mesh.rotation.set(0.04, yaw, -0.05);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    buildMossyLog(-13.8, -10.2, 0.42, 4.8, 0.24);
    buildMossyLog(8.6, -11.4, -0.36, 4.4, 0.21);

    // 3. LUSH BACKLIT MEADOW GRASS & ARCHING REEDS (UPWARD NORMALS + FAST LAMBERT SHADING = ZERO BLACK STICKS!)
    const bladeGeo = new THREE.PlaneGeometry(0.16, 1.50, 1, 3);
    const bPos = bladeGeo.attributes.position;
    const bNorm = bladeGeo.attributes.normal;
    const bUvY = new Float32Array(bPos.count);
    for (let i = 0; i < bPos.count; i++) {
      const x = bPos.getX(i);
      const y = bPos.getY(i) + 0.75;
      const t = y / 1.50;
      bUvY[i] = t;
      const widthScale = Math.pow(1.0 - t, 0.76) * (0.85 + Math.sin(t * Math.PI) * 0.30);
      const arch = Math.pow(t, 1.75) * 0.48;
      bPos.setXYZ(i, x * widthScale, y, arch);
      // Upward-biased translucent blade normals -> luminous sunlit blades from every angle!
      bNorm.setXYZ(i, x * 0.3, 0.95, 0.25);
    }
    bladeGeo.setAttribute('aBladeT', new THREE.BufferAttribute(bUvY, 1));

    const grassMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.uniforms.uSunDir = this.sharedUniforms.uSunDir;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aBladeT;
           uniform float uTime;
           uniform vec3 uSunDir;
           varying float vBladeT;
           varying float vGrassGobo;
           varying float vBackLit;
           ${GLSL_CANOPY_GOBO}`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vBladeT = aBladeT;
           vec3 instO = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           float sway = (sin(uTime * 1.55 + instO.x * 0.28 + instO.z * 0.22) * 0.17
                       + cos(uTime * 2.55 + instO.x * 0.58) * 0.06) * aBladeT * aBladeT;
           transformed.x += sway;
           transformed.z += sway * 0.42;
           vGrassGobo = canopySunlight(instO.xz, uTime);
           vec3 viewD = normalize(cameraPosition - instO);
           vBackLit = pow(max(dot(-viewD, uSunDir), 0.0), 2.0);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying float vBladeT;
           varying float vGrassGobo;
           varying float vBackLit;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float rootAO = mix(0.62, 1.14, smoothstep(0.0, 0.72, vBladeT));
           vec3 tipWarm = mix(vec3(0.76, 0.98, 0.80), vec3(1.24, 1.22, 0.74), smoothstep(0.30, 1.0, vBladeT) * vGrassGobo);
           diffuseColor.rgb *= rootAO * tipWarm * mix(0.68, 1.12, vGrassGobo);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += vec3(0.24, 0.36, 0.09) * (0.24 + vBackLit * 0.76) * smoothstep(0.18, 1.0, vBladeT) * (0.35 + vGrassGobo * 0.65);`
        );
    };

    const N_GRASS = 1080;
    const grassInst = new THREE.InstancedMesh(bladeGeo, grassMat, N_GRASS);

    const grassPalette = [
      new THREE.Color(0x4b8a39),
      new THREE.Color(0x62a43f),
      new THREE.Color(0x7cb847),
      new THREE.Color(0x9ac452),
      new THREE.Color(0x3f7b44),
    ];

    const tuftCenters = [];
    for (const ca of clusterAnchors) {
      for (let k = 0; k < 4; k++) {
        tuftCenters.push({
          x: ca.wx + (rand() - 0.5) * 3.4,
          z: ca.wz + (ca.farBank ? -(0.6 + rand() * 2.8) : (0.7 + rand() * 2.2)),
          farBank: ca.farBank,
          tall: k < 2,
        });
      }
    }
    for (let k = 0; k < 76; k++) {
      const farBank = k < 64;
      const wx = farBank ? (rand() - 0.48) * 60.0 : -22.0 + rand() * 30.0;
      const meander = Math.sin(wx * 0.058 + 0.35) * 0.95 + Math.cos(wx * 0.028 - 0.6) * 0.55;
      const wz = farBank
        ? meander - (9.6 + Math.pow(rand(), 0.72) * 18.0)
        : meander + (10.6 + Math.pow(rand(), 1.1) * 6.0);
      tuftCenters.push({ x: wx, z: wz, farBank, tall: rand() < 0.32 });
    }

    for (let i = 0; i < N_GRASS; i++) {
      const tc = tuftCenters[i % tuftCenters.length];
      const ang = rand() * Math.PI * 2;
      const rad = Math.pow(rand(), 0.65) * (tc.tall ? 0.68 : 1.45);
      const wx = tc.x + Math.cos(ang) * rad;
      let wz = tc.z + Math.sin(ang) * rad;
      let wy = this._terrainHeight(wx, wz);

      if (wy < 0.04) {
        wz += tc.farBank ? -2.0 : 2.0;
        wy = this._terrainHeight(wx, wz);
      }

      const hScale = tc.farBank
        ? (tc.tall ? 1.05 + rand() * 0.90 : 0.68 + rand() * 0.92)
        : (0.42 + rand() * 0.50);

      dummy.position.set(wx, wy - 0.06, wz);
      dummy.rotation.set((rand() - 0.5) * 0.24, rand() * Math.PI * 2, (rand() - 0.5) * 0.24);
      dummy.scale.set(0.92 + rand() * 0.65, hScale, 0.92 + rand() * 0.65);
      dummy.updateMatrix();
      grassInst.setMatrixAt(i, dummy.matrix);

      const baseC = grassPalette[Math.floor(rand() * grassPalette.length)];
      color.copy(baseC).offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.07, (rand() - 0.5) * 0.06);
      grassInst.setColorAt(i, color);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    grassInst.instanceColor.needsUpdate = true;
    this.scene.add(grassInst);

    // 4. Lush Feathery Woodland Fern Rosettes (Painterly Lambert + Upward Normals!)
    const fCan = document.createElement('canvas');
    fCan.width = 128;
    fCan.height = 256;
    const fCtx = fCan.getContext('2d');
    fCtx.clearRect(0, 0, 128, 256);
    fCtx.strokeStyle = '#d4eb9e';
    fCtx.lineWidth = 3.5;
    fCtx.beginPath();
    fCtx.moveTo(64, 252);
    fCtx.lineTo(64, 12);
    fCtx.stroke();
    for (let p = 0; p < 18; p++) {
      const t = p / 17;
      const y = 236 - t * 214;
      const span = Math.sin(Math.pow(t, 0.66) * Math.PI) * 54 + 5;
      const wLeaf = (1.0 - t * 0.54) * 8.5;
      const lum = Math.floor(192 + t * 58);
      fCtx.fillStyle = `rgb(${Math.floor(lum * 0.78)}, ${lum}, ${Math.floor(lum * 0.45)})`;
      for (const side of [-1, 1]) {
        fCtx.beginPath();
        fCtx.moveTo(64, y);
        fCtx.quadraticCurveTo(64 + side * span * 0.52, y - wLeaf * 1.2, 64 + side * span, y - wLeaf * 0.65);
        fCtx.quadraticCurveTo(64 + side * span * 0.56, y + wLeaf * 0.55, 64, y + wLeaf * 0.40);
        fCtx.closePath();
        fCtx.fill();
      }
    }
    const fernTex = new THREE.CanvasTexture(fCan);
    fernTex.colorSpace = THREE.SRGBColorSpace;

    const fernGeo = new THREE.PlaneGeometry(1.18, 2.08, 2, 4);
    const fPos = fernGeo.attributes.position;
    const fNorm = fernGeo.attributes.normal;
    for (let i = 0; i < fPos.count; i++) {
      const x = fPos.getX(i);
      const y = fPos.getY(i) + 1.04;
      const t = y / 2.08;
      const droop = Math.pow(t, 1.85) * 1.05;
      const cup = Math.abs(x) * 0.16;
      fPos.setXYZ(i, x, y * (1.0 - t * 0.28), droop + cup);
      fNorm.setXYZ(i, x * 0.2, 0.94, 0.28);
    }

    const fernMat = new THREE.MeshLambertMaterial({
      map: fernTex,
      alphaTest: 0.40,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    fernMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;\nvarying float vFernGobo;\n${GLSL_CANOPY_GOBO}`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float fT = clamp(position.y / 1.6, 0.0, 1.0);
           vec3 fo = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           transformed.x += sin(uTime * 1.2 + fo.x * 0.3 + fo.z * 0.2) * 0.09 * fT * fT;
           vFernGobo = canopySunlight(fo.xz, uTime);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vFernGobo;')
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += vec3(0.22, 0.34, 0.09) * (0.26 + vFernGobo * 0.74) * 0.50;`
        );
    };

    const N_FERN_CLUSTERS = 30;
    const FRONDS_PER = 6;
    const fernInst = new THREE.InstancedMesh(fernGeo, fernMat, N_FERN_CLUSTERS * FRONDS_PER);
    let fIdx = 0;
    for (let c = 0; c < N_FERN_CLUSTERS; c++) {
      let cx, cz, farBank;
      if (c < clusterAnchors.length) {
        const ca = clusterAnchors[c];
        farBank = ca.farBank;
        cx = ca.wx + (rand() - 0.5) * 1.8;
        cz = ca.wz + (farBank ? -(0.6 + rand() * 1.4) : (0.9 + rand() * 1.2));
      } else {
        farBank = c < 26;
        cx = farBank ? (rand() - 0.48) * 58.0 : -19.0 + rand() * 20.0;
        const meander = Math.sin(cx * 0.058 + 0.35) * 0.95 + Math.cos(cx * 0.028 - 0.6) * 0.55;
        cz = farBank ? meander - (10.2 + rand() * 12.5) : meander + (11.2 + rand() * 3.8);
      }
      const cy = this._terrainHeight(cx, cz);
      const clScale = farBank ? (0.95 + rand() * 0.78) : (0.54 + rand() * 0.30);
      for (let k = 0; k < FRONDS_PER; k++) {
        const yaw = (k / FRONDS_PER) * Math.PI * 2 + (rand() - 0.5) * 0.42;
        dummy.position.set(cx, cy - 0.04, cz);
        dummy.rotation.set(0.26 + rand() * 0.32, yaw, 0);
        dummy.scale.set(clScale, clScale * (0.82 + rand() * 0.32), clScale);
        dummy.updateMatrix();
        fernInst.setMatrixAt(fIdx, dummy.matrix);
        color.setHSL(0.27 + (rand() - 0.5) * 0.035, 0.52, 0.44 + rand() * 0.16);
        fernInst.setColorAt(fIdx, color);
        fIdx++;
      }
    }
    fernInst.instanceMatrix.needsUpdate = true;
    fernInst.instanceColor.needsUpdate = true;
    this.scene.add(fernInst);

    // 5. Stemmed Botanical Wildflowers (Fast Lambert Oxeye Daisies + Creek Dianthus Drifts!)
    const stemGeo = new THREE.CylinderGeometry(0.013, 0.019, 1.0, 4);
    stemGeo.translate(0, 0.5, 0);
    const stemMat = new THREE.MeshLambertMaterial({ color: 0x52883c });

    const bloomGeo = new THREE.PlaneGeometry(0.42, 0.42, 1, 1);
    bloomGeo.rotateX(-Math.PI * 0.36);

    const daisyMat = new THREE.MeshLambertMaterial({
      map: daisyTex,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
    });
    const dianthusMat = new THREE.MeshLambertMaterial({
      map: dianthusTex,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
    });

    const daisyList = [];
    const dianthusList = [];
    const N_PATCHES = 18;
    for (let p = 0; p < N_PATCHES; p++) {
      const farBank = p < 14;
      const isDaisy = p % 2 === 0;
      const px = farBank ? -22.0 + (p / 13) * 46.0 + (rand() - 0.5) * 2.8 : -16.0 + (p - 14) * 9.5;
      const meander = Math.sin(px * 0.058 + 0.35) * 0.95 + Math.cos(px * 0.028 - 0.6) * 0.55;
      const pz = farBank ? meander - (9.8 + rand() * 7.5) : meander + (10.5 + rand() * 3.0);
      const nBlooms = 7 + Math.floor(rand() * 4);

      for (let b = 0; b < nBlooms; b++) {
        const ba = rand() * Math.PI * 2;
        const br = Math.pow(rand(), 0.7) * 1.75;
        const fx = px + Math.cos(ba) * br;
        const fz = pz + Math.sin(ba) * br * 0.75;
        const fy = this._terrainHeight(fx, fz);
        if (fy < 0.05) continue;
        const h = farBank ? (0.62 + rand() * 0.72) : (0.36 + rand() * 0.38);
        const sc = (isDaisy ? 1.05 : 0.95) + rand() * 0.55;
        const item = { x: fx, y: fy, z: fz, h, sc, yaw: rand() * Math.PI * 2, leanX: (rand() - 0.5) * 0.22, leanZ: (rand() - 0.5) * 0.22 };
        if (isDaisy) daisyList.push(item);
        else dianthusList.push(item);
      }
    }

    const totalStems = daisyList.length + dianthusList.length;
    const stemInst = new THREE.InstancedMesh(stemGeo, stemMat, totalStems);
    const daisyInst = new THREE.InstancedMesh(bloomGeo, daisyMat, daisyList.length);
    const dianthusInst = new THREE.InstancedMesh(bloomGeo, dianthusMat, dianthusList.length);

    let sIdx = 0;
    const populateFlowers = (list, bloomInst) => {
      for (let i = 0; i < list.length; i++) {
        const fl = list[i];
        dummy.position.set(fl.x, fl.y - 0.04, fl.z);
        dummy.rotation.set(fl.leanX, fl.yaw, fl.leanZ);
        dummy.scale.set(1, fl.h, 1);
        dummy.updateMatrix();
        stemInst.setMatrixAt(sIdx++, dummy.matrix);

        const tipX = fl.x + Math.sin(fl.leanZ) * fl.h * -0.4;
        const tipZ = fl.z + Math.sin(fl.leanX) * fl.h * 0.4;
        dummy.position.set(tipX, fl.y + fl.h - 0.04, tipZ);
        dummy.rotation.set((rand() - 0.5) * 0.26, fl.yaw, (rand() - 0.5) * 0.26);
        dummy.scale.set(fl.sc, fl.sc, fl.sc);
        dummy.updateMatrix();
        bloomInst.setMatrixAt(i, dummy.matrix);
      }
      bloomInst.instanceMatrix.needsUpdate = true;
      this.scene.add(bloomInst);
    };
    populateFlowers(daisyList, daisyInst);
    populateFlowers(dianthusList, dianthusInst);
    stemInst.instanceMatrix.needsUpdate = true;
    this.scene.add(stemInst);

    // 6. ORGANIC WOODLAND GROVE: Tapered Branching Trunks + Fast Painterly Lambert Leaf Canopies!
    const buildOrganicTreeTrunkGeo = () => {
      const geometries = [];
      const addTaperedLimb = (pts, rBot, rTop, segs = 8, radSegs = 6) => {
        const curve = new THREE.CatmullRomCurve3(pts);
        const geo = new THREE.TubeGeometry(curve, segs, 1.0, radSegs, false);
        const p = geo.attributes.position;
        for (let i = 0; i <= segs; i++) {
          const t = i / segs;
          const center = curve.getPointAt(t);
          const flare = t < 0.16 ? 1.0 + Math.pow(1.0 - t / 0.16, 2.0) * 0.55 : 1.0;
          const rad = (rBot * (1.0 - t) + rTop * t) * flare;
          for (let j = 0; j <= radSegs; j++) {
            const idx = i * (radSegs + 1) + j;
            p.setXYZ(
              idx,
              center.x + (p.getX(idx) - center.x) * rad,
              center.y + (p.getY(idx) - center.y) * rad,
              center.z + (p.getZ(idx) - center.z) * rad
            );
          }
        }
        geo.computeVertexNormals();
        geometries.push(geo);
      };

      addTaperedLimb(
        [
          new THREE.Vector3(0, -0.5, 0),
          new THREE.Vector3(0.16, 2.0, 0.08),
          new THREE.Vector3(-0.10, 4.4, -0.10),
          new THREE.Vector3(0.16, 6.8, 0.12),
        ],
        0.34,
        0.09,
        9,
        6
      );
      addTaperedLimb(
        [
          new THREE.Vector3(-0.02, 3.3, -0.04),
          new THREE.Vector3(-1.25, 4.6, 0.42),
          new THREE.Vector3(-2.55, 5.7, 0.72),
        ],
        0.15,
        0.04,
        5,
        5
      );
      addTaperedLimb(
        [
          new THREE.Vector3(0.06, 4.0, 0.02),
          new THREE.Vector3(1.30, 5.2, -0.55),
          new THREE.Vector3(2.55, 6.3, -0.85),
        ],
        0.13,
        0.04,
        5,
        5
      );

      let totalVerts = 0;
      let totalIdx = 0;
      for (const g of geometries) {
        totalVerts += g.attributes.position.count;
        totalIdx += g.index.count;
      }
      const posArr = new Float32Array(totalVerts * 3);
      const normArr = new Float32Array(totalVerts * 3);
      const uvArr = new Float32Array(totalVerts * 2);
      const idxArr = new Uint16Array(totalIdx);

      let vOff = 0;
      let iOff = 0;
      for (const g of geometries) {
        posArr.set(g.attributes.position.array, vOff * 3);
        normArr.set(g.attributes.normal.array, vOff * 3);
        uvArr.set(g.attributes.uv.array, vOff * 2);
        const gi = g.index.array;
        for (let k = 0; k < gi.length; k++) idxArr[iOff + k] = gi[k] + vOff;
        vOff += g.attributes.position.count;
        iOff += gi.length;
        g.dispose();
      }
      const merged = new THREE.BufferGeometry();
      merged.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      merged.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
      merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      merged.setIndex(new THREE.BufferAttribute(idxArr, 1));
      return merged;
    };

    const trunkGeo = buildOrganicTreeTrunkGeo();
    const trunkMat = new THREE.MeshLambertMaterial({
      map: barkTex,
      color: 0x867e72,
    });

    const buildLeafCardClusterGeo = () => {
      const planes = [];
      const angles = [
        [0.14, 0, 0.05],
        [-0.14, Math.PI * 0.5, -0.05],
      ];
      for (const [rx, ry, rz] of angles) {
        const g = new THREE.PlaneGeometry(3.25, 3.25);
        g.rotateX(rx);
        g.rotateY(ry);
        g.rotateZ(rz);
        const p = g.attributes.position;
        const n = g.attributes.normal;
        for (let i = 0; i < p.count; i++) {
          const v = new THREE.Vector3(p.getX(i), p.getY(i) + 1.0, p.getZ(i)).normalize();
          n.setXYZ(i, v.x, v.y, v.z);
        }
        planes.push(g);
      }
      const posA = new Float32Array(8 * 3);
      const norA = new Float32Array(8 * 3);
      const uvA = new Float32Array(8 * 2);
      const indA = new Uint16Array(12);
      let vo = 0, io = 0;
      for (const g of planes) {
        posA.set(g.attributes.position.array, vo * 3);
        norA.set(g.attributes.normal.array, vo * 3);
        uvA.set(g.attributes.uv.array, vo * 2);
        for (let k = 0; k < g.index.count; k++) indA[io + k] = g.index.array[k] + vo;
        vo += g.attributes.position.count;
        io += g.index.count;
        g.dispose();
      }
      const out = new THREE.BufferGeometry();
      out.setAttribute('position', new THREE.BufferAttribute(posA, 3));
      out.setAttribute('normal', new THREE.BufferAttribute(norA, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
      out.setIndex(new THREE.BufferAttribute(indA, 1));
      return out;
    };

    const leafClusterGeo = buildLeafCardClusterGeo();
    const leafClusterMat = new THREE.MeshLambertMaterial({
      map: leafClusterTex,
      alphaTest: 0.42,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    leafClusterMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.uniforms.uSunDir = this.sharedUniforms.uSunDir;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uSunDir;\nvarying float vLeafSSS;\nvarying float vPuffY;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vPuffY = clamp(position.y / 3.25 + 0.5, 0.0, 1.0);
           vec3 lo = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
           float flut = sin(uTime * 1.4 + lo.x * 0.4 + position.y * 1.2) * 0.08;
           transformed.x += flut;
           vec3 vDir = normalize(cameraPosition - lo);
           float sss = pow(max(dot(-vDir, uSunDir), 0.0), 2.1);
           float crownLift = smoothstep(2.5, 9.5, lo.y);
           vLeafSSS = (0.12 + sss * 0.72) * (0.42 + crownLift * 0.58);`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vLeafSSS;\nvarying float vPuffY;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           // Painterly top-to-bottom foliage puff volume (cool shaded undersides -> warm sunlit tops!)
           vec3 puffGrad = mix(vec3(0.58, 0.74, 0.72), vec3(1.16, 1.14, 0.90), smoothstep(0.08, 0.92, vPuffY));
           diffuseColor.rgb *= puffGrad;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           totalEmissiveRadiance += vec3(0.28, 0.42, 0.12) * vLeafSSS * (0.45 + vPuffY * 0.55);`
        );
    };

    const treePlacements = [
      // Left framing grove
      { x: -25.0, z: -15.0, s: 1.25 },
      { x: -19.5, z: -16.8, s: 1.18 },
      { x: -14.8, z: -18.0, s: 1.08 },
      { x: -27.5, z: -22.5, s: 1.36 },
      { x: -20.5, z: -24.5, s: 1.26 },
      { x: -12.8, z: -26.5, s: 1.18 },
      // Soft misty distant grove framing the sunlit golden sky clearing
      { x: -8.2, z: -34.5, s: 1.32 },
      { x: -2.2, z: -40.0, s: 1.40 },
      { x: 4.0, z: -37.0, s: 1.34 },
      { x: -15.0, z: -36.5, s: 1.36 },
      { x: 10.2, z: -34.5, s: 1.30 },
      // Right woodland bank
      { x: 9.6, z: -19.0, s: 1.12 },
      { x: 15.2, z: -16.8, s: 1.24 },
      { x: 21.2, z: -16.2, s: 1.28 },
      { x: 27.0, z: -19.2, s: 1.34 },
      { x: 14.0, z: -25.5, s: 1.22 },
      { x: 20.5, z: -25.0, s: 1.28 },
      // Outer orbit wings
      { x: -33.0, z: -17.0, s: 1.26 },
      { x: 33.5, z: -17.5, s: 1.24 },
    ];

    const N_TREES = treePlacements.length;
    const PUFFS_PER_TREE = 6;
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, N_TREES);
    const canopyInst = new THREE.InstancedMesh(leafClusterGeo, leafClusterMat, N_TREES * PUFFS_PER_TREE);

    const crownPalette = [
      new THREE.Color(0x215233),
      new THREE.Color(0x326c3a),
      new THREE.Color(0x4c8a3d),
      new THREE.Color(0x78ad42),
      new THREE.Color(0x265e3d),
    ];

    let cIdx = 0;
    for (let t = 0; t < N_TREES; t++) {
      const tp = treePlacements[t];
      const ty = this._terrainHeight(tp.x, tp.z);
      const yaw = rand() * Math.PI * 2;
      const sc = tp.s;

      dummy.position.set(tp.x, ty - 0.25, tp.z);
      dummy.rotation.set((rand() - 0.5) * 0.06, yaw, (rand() - 0.5) * 0.06);
      dummy.scale.set(sc * (0.9 + rand() * 0.2), sc * (0.92 + rand() * 0.22), sc * (0.9 + rand() * 0.2));
      dummy.updateMatrix();
      trunkInst.setMatrixAt(t, dummy.matrix);

      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      for (let k = 0; k < PUFFS_PER_TREE; k++) {
        const phi = (k / PUFFS_PER_TREE) * Math.PI * 2 + (rand() - 0.5) * 0.55;
        const ringR = (k < 2 ? 0.9 : 1.9 + rand() * 1.6) * sc;
        const lx = Math.cos(phi) * ringR;
        const lz = Math.sin(phi) * ringR;
        const rx = lx * cosY - lz * sinY;
        const rz = lx * sinY + lz * cosY;
        const ly = (k < 2 ? 6.3 + rand() * 1.5 : 4.2 + rand() * 2.4) * sc;
        const cr = (1.12 + rand() * 0.56) * sc;

        dummy.position.set(tp.x + rx, ty + ly, tp.z + rz);
        dummy.rotation.set((rand() - 0.5) * 0.35, rand() * Math.PI * 2, (rand() - 0.5) * 0.35);
        dummy.scale.set(cr * 1.18, cr * 0.88, cr * 1.18);
        dummy.updateMatrix();
        canopyInst.setMatrixAt(cIdx, dummy.matrix);

        const isTopLeftFraming = tp.x < -14 && tp.z > -25;
        const upperBias = ly / (7.6 * sc);
        const sunSide = (-rx - rz) / (4.8 * sc);
        const palIdx = isTopLeftFraming
          ? (k % 2 === 0 ? 0 : 1)
          : (upperBias + sunSide * 0.3 > 0.72
            ? (rand() > 0.32 ? 3 : 2)
            : (upperBias < 0.62 ? 0 : Math.floor(rand() * 3)));
        color.copy(crownPalette[palIdx]).offsetHSL((rand() - 0.5) * 0.02, 0, (upperBias - 0.65) * 0.07);
        canopyInst.setColorAt(cIdx, color);
        cIdx++;
      }
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceMatrix.needsUpdate = true;
    canopyInst.instanceColor.needsUpdate = true;
    this.scene.add(trunkInst);
    this.scene.add(canopyInst);

    // 7. LUSH WOODLAND UNDERGROWTH & SUNLIT SHRUBBERY (34 curated bushes blanketing mid-slope & tree bases!)
    const bushPositions = [];
    for (let t = 0; t < N_TREES; t++) {
      const tp = treePlacements[t];
      if (tp.z < -30 || tp.x < -28 || tp.x > 26) continue;
      bushPositions.push({
        x: tp.x + (rand() - 0.5) * 1.6,
        z: tp.z + 0.7 + rand() * 1.2,
        sc: 0.78 + rand() * 0.62,
        sun: rand() > 0.45,
      });
    }
    for (let i = 0; i < 24; i++) {
      const wx = -24.0 + (i / 23) * 48.0 + (rand() - 0.5) * 3.0;
      const meander = Math.sin(wx * 0.058 + 0.35) * 0.95 + Math.cos(wx * 0.028 - 0.6) * 0.55;
      const wz = meander - (12.4 + rand() * 16.5);
      bushPositions.push({
        x: wx,
        z: wz,
        sc: 0.85 + rand() * 0.95,
        sun: Math.abs(wx + 2.5) < 11.0 || rand() > 0.48,
      });
    }

    const bushInst = new THREE.InstancedMesh(leafClusterGeo, leafClusterMat, bushPositions.length);
    for (let i = 0; i < bushPositions.length; i++) {
      const bp = bushPositions[i];
      const wy = this._terrainHeight(bp.x, bp.z);
      dummy.position.set(bp.x, wy + bp.sc * 0.68, bp.z);
      dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
      dummy.scale.set(bp.sc * 1.38, bp.sc * 0.72, bp.sc * 1.28);
      dummy.updateMatrix();
      bushInst.setMatrixAt(i, dummy.matrix);
      const palI = bp.sun ? (rand() > 0.42 ? 2 : 3) : (rand() > 0.5 ? 0 : 1);
      color.copy(crownPalette[palI]).offsetHSL((rand() - 0.5) * 0.025, 0.04, 0.02);
      bushInst.setColorAt(i, color);
    }
    bushInst.instanceMatrix.needsUpdate = true;
    bushInst.instanceColor.needsUpdate = true;
    this.scene.add(bushInst);
  }

  // ---------------------------------------------------------------------------
  // LUMINOUS VOLUMETRIC GOLDEN SUNBEAMS (GOD-RAYS) + DRIFTING SUN-MOTES
  // ---------------------------------------------------------------------------
  _initSunbeamsAndMotes() {
    const rand = mulberry32(2049);

    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: this.sharedUniforms.uTime,
        uColor: { value: new THREE.Color(0xfff1ba) },
      },
      vertexShader: `
        varying vec2 vUv;
        varying float vViewFade;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec3 N = normalize(mat3(modelMatrix) * normal);
          vec3 V = normalize(cameraPosition - wp.xyz);
          vViewFade = pow(abs(dot(N, V)), 0.65);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying float vViewFade;
        void main() {
          float across = sin(vUv.x * 3.14159265);
          float core = pow(max(0.0, across), 2.1);
          float stripe = 0.65 + 0.35 * sin(vUv.x * 16.0 + uTime * 0.30);
          float vertFade = smoothstep(0.0, 0.38, vUv.y) * smoothstep(1.0, 0.16, vUv.y);
          float alpha = core * stripe * vertFade * vViewFade * 0.22;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    const beamSpecs = [
      { x: -11.5, y: 7.4, z: -17.5, w: 4.8, h: 19.5, ry: 0.14 },
      { x: -6.0, y: 7.6, z: -18.5, w: 6.2, h: 21.0, ry: 0.08 },
      { x: -1.0, y: 7.2, z: -16.5, w: 4.8, h: 19.0, ry: -0.04 },
      { x: 3.4, y: 7.3, z: -18.8, w: 4.5, h: 19.0, ry: -0.10 },
    ];
    for (const bs of beamSpecs) {
      const geo = new THREE.PlaneGeometry(bs.w, bs.h);
      const mesh = new THREE.Mesh(geo, beamMat);
      mesh.position.set(bs.x, bs.y, bs.z);
      mesh.rotation.set(0.22, bs.ry, -0.42);
      mesh.renderOrder = 7;
      this.scene.add(mesh);
    }

    const N_MOTES = 72;
    const motePos = new Float32Array(N_MOTES * 3);
    this.moteSeeds = new Float32Array(N_MOTES * 3);
    for (let i = 0; i < N_MOTES; i++) {
      motePos[i * 3] = (rand() - 0.5) * 40.0;
      motePos[i * 3 + 1] = 0.45 + rand() * 7.2;
      motePos[i * 3 + 2] = (rand() - 0.55) * 26.0;
      this.moteSeeds[i * 3] = rand() * Math.PI * 2;
      this.moteSeeds[i * 3 + 1] = 0.35 + rand() * 0.75;
      this.moteSeeds[i * 3 + 2] = 0.22 + rand() * 0.50;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));

    const moteCanvas = document.createElement('canvas');
    moteCanvas.width = 32;
    moteCanvas.height = 32;
    const mCtx = moteCanvas.getContext('2d');
    const mg = mCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
    mg.addColorStop(0, 'rgba(255, 250, 218, 1.0)');
    mg.addColorStop(0.45, 'rgba(255, 240, 180, 0.44)');
    mg.addColorStop(1, 'rgba(255, 240, 180, 0.0)');
    mCtx.fillStyle = mg;
    mCtx.fillRect(0, 0, 32, 32);

    const moteMat = new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(moteCanvas),
      size: 0.25,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.motes = new THREE.Points(moteGeo, moteMat);
    this.motes.renderOrder = 8;
    this.scene.add(this.motes);
  }

  // ---------------------------------------------------------------------------
  // HANDCRAFTED ARCHITECTURAL HINOKI-CEDAR & AGED-BRASS RUDDERS
  // ---------------------------------------------------------------------------
  _initRudderInstancing() {
    const woodTex = this._buildWoodGrainTexture();

    const poleH = 2.40;
    const poleGeo = new THREE.CylinderGeometry(0.044, 0.062, poleH, 12);
    poleGeo.translate(0, -1.78 + poleH * 0.5, 0);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x2a3b38,
      roughness: 0.44,
      metalness: 0.48,
    });
    this.poleInst = new THREE.InstancedMesh(poleGeo, poleMat, MAX_RUDDERS);
    this.poleInst.castShadow = true;
    this.poleInst.receiveShadow = true;
    this.poleInst.count = 0;
    this.scene.add(this.poleInst);

    const shape = new THREE.Shape();
    shape.moveTo(0.0, 0.068);
    shape.quadraticCurveTo(0.30, 0.088, 1.0, 0.014);
    shape.lineTo(1.0, -0.014);
    shape.quadraticCurveTo(0.30, -0.088, 0.0, -0.068);
    shape.closePath();

    const bladeDepth = 1.16;
    const bladeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: bladeDepth,
      bevelEnabled: true,
      bevelThickness: 0.016,
      bevelSize: 0.012,
      bevelSegments: 2,
    });
    bladeGeo.rotateX(-Math.PI / 2);
    bladeGeo.translate(0, -0.90, 0);

    const bp = bladeGeo.attributes.position;
    const bCols = new Float32Array(bp.count * 3);
    const cDryCedar = new THREE.Color(0xfff5e4);
    const cWetCedar = new THREE.Color(0x7c5e42);
    const cTmp = new THREE.Color();
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i);
      let y = bp.getY(i);
      if (y > 0.08) {
        const archDrop = Math.pow(Math.max(0, x), 1.65) * 0.095;
        y -= archDrop;
        bp.setY(i, y);
      }
      const wetT = smoothstep(0.14, -0.22, y);
      cTmp.copy(cDryCedar).lerp(cWetCedar, wetT * 0.72);
      bCols[i * 3] = cTmp.r;
      bCols[i * 3 + 1] = cTmp.g;
      bCols[i * 3 + 2] = cTmp.b;
    }
    bladeGeo.setAttribute('color', new THREE.BufferAttribute(bCols, 3));
    bladeGeo.computeVertexNormals();

    const bladeMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.06,
    });
    this.bladeInst = new THREE.InstancedMesh(bladeGeo, bladeMat, MAX_RUDDERS);
    this.bladeInst.castShadow = true;
    this.bladeInst.receiveShadow = true;
    this.bladeInst.count = 0;
    this.scene.add(this.bladeInst);

    const collarGeo = new THREE.CylinderGeometry(0.082, 0.086, 0.085, 12);
    collarGeo.translate(0, 0.255, 0);
    const capGeo = new THREE.BoxGeometry(0.92, 0.022, 0.032);
    capGeo.translate(0.47, 0.255, 0);
    const cp = capGeo.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i);
      const y = cp.getY(i);
      cp.setY(i, y - Math.pow(Math.max(0, x), 1.65) * 0.095);
    }
    capGeo.computeVertexNormals();

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd0a75e,
      roughness: 0.26,
      metalness: 0.76,
    });
    const inlayMat = new THREE.MeshStandardMaterial({
      color: 0x1e4a42,
      roughness: 0.34,
      metalness: 0.38,
    });

    this.collarInst = new THREE.InstancedMesh(collarGeo, brassMat, MAX_RUDDERS);
    this.collarInst.count = 0;
    this.scene.add(this.collarInst);

    this.finInst = new THREE.InstancedMesh(capGeo, inlayMat, MAX_RUDDERS);
    this.finInst.count = 0;
    this.scene.add(this.finInst);

    this._dummy = new THREE.Object3D();
    this._dummy2 = new THREE.Object3D();
  }

  // ---------------------------------------------------------------------------
  // LUMINOUS LIQUID-SILK FLOW STREAMLINES
  // ---------------------------------------------------------------------------
  _initStreamlines() {
    this.filaments = [];
    for (let i = 0; i < N_FILAMENTS; i++) {
      const f = {
        gx: 0,
        gy: 0,
        age: 0,
        maxAge: 145 + Math.floor(Math.random() * 145),
        ptsX: new Float32Array(TRAIL_PTS),
        ptsZ: new Float32Array(TRAIL_PTS),
        ptsCurl: new Float32Array(TRAIL_PTS),
        filled: 0,
      };
      this._respawnFilament(f, true);
      f.age = Math.floor(Math.random() * f.maxAge);
      this.filaments.push(f);
    }

    const vertsPerFil = TRAIL_PTS * 2;
    const totalVerts = N_FILAMENTS * vertsPerFil;
    this.streamPos = new Float32Array(totalVerts * 3);
    this.streamCol = new Float32Array(totalVerts * 4);
    const streamAcross = new Float32Array(totalVerts);

    const indices = [];
    for (let f = 0; f < N_FILAMENTS; f++) {
      const base = f * vertsPerFil;
      for (let i = 0; i < TRAIL_PTS; i++) {
        streamAcross[base + i * 2] = -1.0;
        streamAcross[base + i * 2 + 1] = 1.0;
      }
      for (let i = 0; i < TRAIL_PTS - 1; i++) {
        const a = base + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.streamPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.streamCol, 4));
    geo.setAttribute('aAcross', new THREE.BufferAttribute(streamAcross, 1));
    geo.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uFogColor: this.sharedUniforms.uFogColor,
        uFogDensity: this.sharedUniforms.uFogDensity,
      },
      vertexShader: `
        attribute vec4 color;
        attribute float aAcross;
        varying vec4 vColor;
        varying float vAcross;
        varying float vDist;
        void main() {
          vColor = color;
          vAcross = aAcross;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vDist = length(mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec4 vColor;
        varying float vAcross;
        varying float vDist;
        void main() {
          if (vColor.a < 0.006) discard;
          float silkProfile = exp(-vAcross * vAcross * 2.0);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
          vec3 col = mix(vColor.rgb, uFogColor, clamp(fogFactor * 0.80, 0.0, 1.0));
          float alpha = vColor.a * silkProfile * (1.0 - fogFactor * 0.62);
          if (alpha < 0.006) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.streamMesh = new THREE.Mesh(geo, mat);
    this.streamMesh.frustumCulled = false;
    this.streamMesh.renderOrder = 4;
    this.scene.add(this.streamMesh);
  }

  _respawnFilament(f, anywhere = false) {
    const { nx, ny } = this.sim;
    const ang = this.sim.flowAngle || 0;
    if (anywhere) {
      f.gx = 2 + Math.random() * (nx - 6);
      f.gy = 4.5 + Math.random() * (ny - 9.0);
    } else {
      const r = Math.random();
      if (Math.abs(ang) > 0.08 && r < 0.30) {
        f.gx = 2 + Math.random() * (nx * 0.72);
        f.gy = ang > 0 ? 4.5 + Math.random() * 6.0 : ny - 4.5 - Math.random() * 6.0;
      } else if (r < 0.60) {
        f.gx = 2 + Math.random() * (nx * 0.22);
        f.gy = 4.5 + Math.random() * (ny - 9.0);
      } else {
        f.gx = 2 + Math.random() * (nx * 0.74);
        f.gy = 4.5 + Math.random() * (ny - 9.0);
      }
    }
    f.age = 0;
    f.maxAge = 150 + Math.floor(Math.random() * 145);
    f.filled = 1;
    const wx = this.gridToWorldX(f.gx);
    const wz = this.gridToWorldZ(f.gy);
    for (let i = 0; i < TRAIL_PTS; i++) {
      f.ptsX[i] = wx;
      f.ptsZ[i] = wz;
      f.ptsCurl[i] = 0;
    }
  }

  // ---------------------------------------------------------------------------
  // SMOOTH-SHADED SCULPTED DRAGGABLE MOSSY GRANITE RIVER BOULDER
  // ---------------------------------------------------------------------------
  _initDraggableBoulder() {
    this.boulderGroup = new THREE.Group();

    const rockGeo = this._createSculptedRiverRockGeometry(1.16, 32, 24, 4.1);
    this.boulderMat = new THREE.MeshStandardMaterial({
      map: this.graniteTextures.map,
      bumpMap: this.graniteTextures.bumpMap,
      bumpScale: 0.075,
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.05,
      emissive: new THREE.Color(0x526b36),
      emissiveIntensity: 0.0,
    });
    this.boulderMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vBoulderWorldY;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvBoulderWorldY = (modelMatrix * vec4(transformed, 1.0)).y;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vBoulderWorldY;')
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float bWet = smoothstep(0.32, 0.02, vBoulderWorldY);
           roughnessFactor = mix(roughnessFactor, 0.22, bWet);`
        );
    };

    const rockMesh = new THREE.Mesh(rockGeo, this.boulderMat);
    rockMesh.position.y = -0.06;
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    this.boulderGroup.add(rockMesh);

    const shoulderGeo = this._createSculptedRiverRockGeometry(0.62, 22, 16, 9.4);
    const shoulderMesh = new THREE.Mesh(shoulderGeo, this.boulderMat);
    shoulderMesh.position.set(0.62, -0.24, 0.42);
    shoulderMesh.rotation.set(0.15, 0.85, -0.1);
    shoulderMesh.castShadow = true;
    shoulderMesh.receiveShadow = true;
    this.boulderGroup.add(shoulderMesh);

    // Tiny sunlit moss-sedge tuft tucked into the upper granite crevice (with upward normals!)
    const sprigGeo = new THREE.PlaneGeometry(0.08, 0.46, 1, 3);
    const sp = sprigGeo.attributes.position;
    const sn = sprigGeo.attributes.normal;
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i);
      const y = sp.getY(i) + 0.23;
      const t = y / 0.46;
      sp.setXYZ(i, x * (1.0 - t * 0.85), y, t * t * 0.16);
      sn.setXYZ(i, 0, 0.96, 0.26);
    }
    const sprigMat = new THREE.MeshStandardMaterial({
      color: 0x7cb844,
      roughness: 0.62,
      side: THREE.DoubleSide,
    });
    for (let k = 0; k < 5; k++) {
      const m = new THREE.Mesh(sprigGeo, sprigMat);
      m.position.set(-0.22 + (k - 2) * 0.08, 0.62, -0.10 + (k % 2) * 0.09);
      m.rotation.set(0.15 + k * 0.05, k * 1.25, (k - 2) * 0.14);
      this.boulderGroup.add(m);
    }

    const hitGeo = new THREE.SphereGeometry(1.58, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.boulderHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.boulderHitMesh.position.y = 0.12;
    this.boulderGroup.add(this.boulderHitMesh);

    this.scene.add(this.boulderGroup);
    this._syncBoulderMesh();
  }

  _syncBoulderMesh() {
    const wx = this.gridToWorldX(this.sim.rockX);
    const wz = this.gridToWorldZ(this.sim.rockY);
    const groundY = this._terrainHeight(wx, wz);
    const rockY = Math.max(-0.02, groundY + 0.40);
    this.boulderGroup.position.set(wx, rockY, wz);

    const bankDist = Math.min(this.sim.rockY, this.sim.ny - 1 - this.sim.rockY);
    const imm = Math.max(0, Math.min(1, (bankDist - 5.5) / 5.0));
    this.sharedUniforms.uRockPos.value.set(wx, wz, imm);
  }

  // ---------------------------------------------------------------------------
  // ARTISANAL BRUSHED-BRASS & VERMILION-AMBER HYDRO-PROBE
  // ---------------------------------------------------------------------------
  _initProbe() {
    this.probeGroup = new THREE.Group();

    const rodGeo = new THREE.CylinderGeometry(0.032, 0.038, 2.25, 14);
    const rodMat = new THREE.MeshStandardMaterial({
      color: 0xc59d57,
      roughness: 0.24,
      metalness: 0.80,
    });
    const rod = new THREE.Mesh(rodGeo, rodMat);
    rod.position.y = 0.08;
    rod.castShadow = true;
    this.probeGroup.add(rod);

    const collarGeo = new THREE.TorusGeometry(0.22, 0.068, 14, 28);
    collarGeo.rotateX(Math.PI / 2);
    this.probeCollarMat = new THREE.MeshStandardMaterial({
      color: 0xdc5a22,
      emissive: 0xc24312,
      emissiveIntensity: 0.26,
      roughness: 0.24,
      metalness: 0.10,
    });
    const collar = new THREE.Mesh(collarGeo, this.probeCollarMat);
    collar.position.y = 0.04;
    collar.castShadow = true;
    this.probeGroup.add(collar);

    const trimGeo = new THREE.TorusGeometry(0.225, 0.018, 8, 24);
    trimGeo.rotateX(Math.PI / 2);
    const trim = new THREE.Mesh(trimGeo, rodMat);
    trim.position.y = 0.095;
    this.probeGroup.add(trim);

    const finialGeo = new THREE.SphereGeometry(0.085, 14, 12);
    const finial = new THREE.Mesh(finialGeo, this.probeCollarMat);
    finial.position.y = 1.22;
    this.probeGroup.add(finial);

    const ringGeo = new THREE.PlaneGeometry(1.05, 1.05);
    ringGeo.rotateX(-Math.PI / 2);
    this.probeRingMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xffa463,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.probeRing = new THREE.Mesh(ringGeo, this.probeRingMat);
    this.probeRing.position.y = 0.045;
    this.probeRing.renderOrder = 5;
    this.probeGroup.add(this.probeRing);

    const needleGeo = new THREE.ConeGeometry(0.052, 0.44, 10);
    needleGeo.rotateZ(-Math.PI / 2);
    needleGeo.translate(0.35, 0.14, 0);
    const needleMat = new THREE.MeshStandardMaterial({
      color: 0xe66528,
      roughness: 0.28,
      metalness: 0.14,
    });
    this.probeNeedle = new THREE.Mesh(needleGeo, needleMat);
    this.probeGroup.add(this.probeNeedle);

    const hitGeo = new THREE.CylinderGeometry(0.95, 0.95, 2.6, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.probeHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.probeHitMesh.position.y = 0.4;
    this.probeGroup.add(this.probeHitMesh);

    this.scene.add(this.probeGroup);
    this._syncProbeMesh(0);
  }

  _syncProbeMesh(localVy) {
    const wx = this.gridToWorldX(this.probeGx);
    const wz = this.gridToWorldZ(this.probeGy);
    const bob = Math.sin(this.time * 1.9 + wx * 0.4) * 0.026;
    this.probeGroup.position.set(wx, bob, wz);

    const u0 = this.sim.flowSpeed || 0.07;
    const ang = Math.atan2(-localVy, Math.max(0.02, u0 * Math.cos(this.sim.flowAngle || 0)));
    this.probeNeedle.rotation.y += (ang - this.probeNeedle.rotation.y) * 0.22;

    const s = 1.0 + Math.sin(this.time * 2.4) * 0.14;
    this.probeRing.scale.set(s, 1, s);
  }

  _markInteracted() {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.onFirstInteract();
    }
  }

  _initPointerEvents() {
    const dom = this.renderer.domElement;

    const updateNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickInteractive = () => {
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const probeHits = this.raycaster.intersectObject(this.probeHitMesh, false);
      if (probeHits.length > 0) return 'probe';
      const rockHits = this.raycaster.intersectObject(this.boulderHitMesh, false);
      if (rockHits.length > 0) return 'rock';
      return null;
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      updateNDC(e);
      const picked = pickInteractive();
      if (picked) {
        this.dragTarget = picked;
        this.controls.enabled = false;
        if (picked === 'probe') this.probeCollarMat.emissiveIntensity = 0.58;
        if (picked === 'rock') this.boulderMat.emissiveIntensity = 0.24;
        this.container.classList.add('is-probe-hover');
        this._markInteracted();
        e.stopPropagation();
      }
    };

    this._onPointerMove = (e) => {
      updateNDC(e);

      if (this.dragTarget) {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        if (this.raycaster.ray.intersectPlane(this.waterPlane, this.dragHitPoint)) {
          const gx = this.worldToGridX(this.dragHitPoint.x);
          const gy = this.worldToGridY(this.dragHitPoint.z);
          if (this.dragTarget === 'probe') {
            this.setProbeGridPos(gx, gy);
            this.onProbeMove(this.probeGx, this.probeGy);
          } else if (this.dragTarget === 'rock') {
            this.sim.setRockPos(gx, gy);
            this._syncBoulderMesh();
            this.onRockMove(this.sim.rockX, this.sim.rockY);
          }
        }
        return;
      }

      const hovered = pickInteractive();
      if (hovered !== this.hoverTarget) {
        this.hoverTarget = hovered;
        this.container.classList.toggle('is-probe-hover', hovered !== null);
        this.probeCollarMat.emissiveIntensity = hovered === 'probe' ? 0.48 : 0.26;
        this.boulderMat.emissiveIntensity = hovered === 'rock' ? 0.14 : 0.0;
      }
    };

    this._onEndDrag = () => {
      if (this.dragTarget) {
        this.dragTarget = null;
        this.controls.enabled = true;
        this.probeCollarMat.emissiveIntensity = this.hoverTarget === 'probe' ? 0.48 : 0.26;
        this.boulderMat.emissiveIntensity = this.hoverTarget === 'rock' ? 0.14 : 0.0;
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    dom.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onEndDrag);
    window.addEventListener('pointercancel', this._onEndDrag);
  }

  resize() {
    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _updateFluidTexture() {
    const { nx, ny, rho, ux, uy } = this.sim;
    const data = this.texData;

    for (let y = 0; y < ny; y++) {
      const ym = y > 0 ? y - 1 : 0;
      const yp = y < ny - 1 ? y + 1 : ny - 1;
      const row = y * nx;
      const rowM = ym * nx;
      const rowP = yp * nx;
      for (let x = 0; x < nx; x++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < nx - 1 ? x + 1 : nx - 1;
        const idx = row + x;

        const rAvg =
          rho[idx] * 0.4 +
          (rho[row + xm] + rho[row + xp] + rho[rowM + x] + rho[rowP + x]) * 0.15;
        const p = Math.max(-1, Math.min(1, (rAvg - 1.0) * 15.0));

        const curl = (uy[row + xp] - uy[row + xm]) - (ux[rowP + x] - ux[rowM + x]);
        const cNorm = Math.max(-1, Math.min(1, curl * 13.0));
        const spd = Math.min(1, Math.hypot(ux[idx], uy[idx]) * 5.0);
        const lat = Math.max(-1, Math.min(1, uy[idx] * 14.0));

        const o = idx * 4;
        data[o] = (p * 0.5 + 0.5) * 255;
        data[o + 1] = (cNorm * 0.5 + 0.5) * 255;
        data[o + 2] = spd * 255;
        data[o + 3] = (lat * 0.5 + 0.5) * 255;
      }
    }
    this.fluidTex.needsUpdate = true;
  }

  _updateRudders() {
    const rudders = this.sim.rudders;
    const count = Math.min(MAX_RUDDERS, rudders.length);
    const rSize = this.sim.rudderSize;
    const latLen = this.sim.bladeLength || (1.0 + rSize * 2.2);
    const maxNonOverlap = this.sim.gridCount > 1 && this.sim.spacing ? this.sim.spacing * 0.84 : latLen;
    const worldBladeLen = (Math.min(latLen, maxNonOverlap) / (this.sim.nx - 1)) * WORLD_W;
    const thicknessScale = 0.65 + rSize * 0.72;

    const dummy = this._dummy;
    const dummy2 = this._dummy2;

    for (let i = 0; i < count; i++) {
      const r = rudders[i];
      const wx = this.gridToWorldX(r.x);
      const wz = this.gridToWorldZ(r.y);
      const pres = r.presence !== undefined ? r.presence : 1.0;
      const riseY = -(1.0 - pres) * 1.45;

      dummy.position.set(wx, riseY, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(0.85 + rSize * 0.35, 1.0, 0.85 + rSize * 0.35);
      dummy.updateMatrix();
      this.poleInst.setMatrixAt(i, dummy.matrix);
      this.collarInst.setMatrixAt(i, dummy.matrix);

      dummy2.position.set(wx, riseY, wz);
      dummy2.rotation.set(0, -r.theta, 0);
      dummy2.scale.set(worldBladeLen * pres, 1.0, thicknessScale * pres);
      dummy2.updateMatrix();
      this.bladeInst.setMatrixAt(i, dummy2.matrix);
      this.finInst.setMatrixAt(i, dummy2.matrix);
    }

    this.poleInst.count = count;
    this.collarInst.count = count;
    this.bladeInst.count = count;
    this.finInst.count = count;
    this.poleInst.instanceMatrix.needsUpdate = true;
    this.collarInst.instanceMatrix.needsUpdate = true;
    this.bladeInst.instanceMatrix.needsUpdate = true;
    this.finInst.instanceMatrix.needsUpdate = true;
  }

  _updateStreamlines(dtScale, isPaused) {
    const { nx, ny, ux, uy } = this.sim;
    const pos = this.streamPos;
    const col = this.streamCol;
    const advectScale = 3.35 * dtScale;
    const cosA = Math.cos(this.sim.flowAngle || 0);
    const sinA = Math.sin(this.sim.flowAngle || 0);
    const rPos = this.sharedUniforms.uRockPos.value;

    for (let fi = 0; fi < N_FILAMENTS; fi++) {
      const f = this.filaments[fi];

      if (!isPaused) {
        const gx = Math.max(1, Math.min(nx - 2.001, f.gx));
        const gy = Math.max(1, Math.min(ny - 2.001, f.gy));
        const x0 = gx | 0;
        const y0 = gy | 0;
        const tx = gx - x0;
        const ty = gy - y0;
        const i00 = y0 * nx + x0;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const vx = ux[i00] * w00 + ux[i00 + 1] * w10 + ux[i00 + nx] * w01 + ux[i00 + nx + 1] * w11;
        const vy = uy[i00] * w00 + uy[i00 + 1] * w10 + uy[i00 + nx] * w01 + uy[i00 + nx + 1] * w11;

        const mx = Math.max(1, Math.min(nx - 2.001, f.gx + vx * advectScale * 0.5));
        const my = Math.max(1, Math.min(ny - 2.001, f.gy + vy * advectScale * 0.5));
        const mx0 = mx | 0;
        const my0 = my | 0;
        const mtx = mx - mx0;
        const mty = my - my0;
        const mi00 = my0 * nx + mx0;
        const mvx =
          ux[mi00] * (1 - mtx) * (1 - mty) +
          ux[mi00 + 1] * mtx * (1 - mty) +
          ux[mi00 + nx] * (1 - mtx) * mty +
          ux[mi00 + nx + 1] * mtx * mty;
        const mvy =
          uy[mi00] * (1 - mtx) * (1 - mty) +
          uy[mi00 + 1] * mtx * (1 - mty) +
          uy[mi00 + nx] * (1 - mtx) * mty +
          uy[mi00 + nx + 1] * mtx * mty;

        f.gx += mvx * advectScale;
        f.gy += mvy * advectScale;
        f.age++;

        const speedMag = Math.hypot(mvx, mvy);
        if (
          f.gx >= nx - 2.5 ||
          f.gx <= 1.2 ||
          f.gy <= 3.2 ||
          f.gy >= ny - 3.2 ||
          f.age >= f.maxAge ||
          speedMag < 0.004
        ) {
          this._respawnFilament(f, false);
        } else {
          for (let k = TRAIL_PTS - 1; k > 0; k--) {
            f.ptsX[k] = f.ptsX[k - 1];
            f.ptsZ[k] = f.ptsZ[k - 1];
            f.ptsCurl[k] = f.ptsCurl[k - 1];
          }
          f.ptsX[0] = this.gridToWorldX(f.gx);
          f.ptsZ[0] = this.gridToWorldZ(f.gy);
          const perp = -mvx * sinA + mvy * cosA;
          f.ptsCurl[0] = Math.min(1.0, Math.abs(perp) * 28.0);
          if (f.filled < TRAIL_PTS) f.filled++;
        }
      }

      const lifeNorm = f.age / f.maxAge;
      const lifeAlpha = Math.min(1.0, f.age / 24.0) * Math.min(1.0, (1.0 - lifeNorm) * 4.5);

      const edgeFadeX = Math.min(1.0, Math.min(f.gx / 9.0, (nx - 1 - f.gx) / 11.0));
      const edgeFadeY = Math.min(1.0, Math.min((f.gy - 3.2) / 6.5, (ny - 4.2 - f.gy) / 6.5));
      const baseAlpha = lifeAlpha * Math.max(0, edgeFadeX) * Math.max(0, edgeFadeY);

      const vertsPerFil = TRAIL_PTS * 2;
      const vBase = fi * vertsPerFil;
      const drift = this.time * (0.55 + this.sim.current * 0.65);

      for (let i = 0; i < TRAIL_PTS; i++) {
        const px = f.ptsX[i];
        const pz = f.ptsZ[i];
        const nextI = Math.min(TRAIL_PTS - 1, i + 1);
        const prevI = Math.max(0, i - 1);
        const dx = f.ptsX[prevI] - f.ptsX[nextI];
        const dz = f.ptsZ[prevI] - f.ptsZ[nextI];
        const len = Math.hypot(dx, dz) || 1.0;
        const nxP = -dz / len;
        const nzP = dx / len;

        const along = px * cosA + pz * sinA;
        const across = -px * sinA + pz * cosA;
        const waveY =
          Math.sin(along * 0.42 - drift * 1.15 + across * 0.18) * 0.028 +
          Math.cos(along * 0.24 - drift * 0.72 - across * 0.36) * 0.020 +
          0.036;

        const frac = i / (TRAIL_PTS - 1);
        const taper = Math.sin(frac * Math.PI);
        const hw = (0.022 + taper * 0.044) * (i < f.filled ? 1.0 : 0.0);

        const v0 = vBase + i * 2;
        const v1 = v0 + 1;
        pos[v0 * 3] = px + nxP * hw;
        pos[v0 * 3 + 1] = waveY;
        pos[v0 * 3 + 2] = pz + nzP * hw;

        pos[v1 * 3] = px - nxP * hw;
        pos[v1 * 3 + 1] = waveY;
        pos[v1 * 3 + 2] = pz - nzP * hw;

        const dRock = Math.hypot(px - rPos.x, pz - rPos.y);
        const rockClear = rPos.z > 0.05 ? smoothstep(1.05, 1.55, dRock) : 1.0;
        const bedDepth = -this._terrainHeight(px, pz);
        const depthClear = smoothstep(0.28, 0.85, bedDepth);

        // Luminous pearl-aqua silk in calm flow -> sunlit champagne-ivory bloom in curling vortices!
        const bend = f.ptsCurl[i];
        const r = 0.89 + bend * 0.11;
        const g = 0.97 + bend * 0.02;
        const b = 0.95 - bend * 0.08;
        const a = baseAlpha * taper * rockClear * depthClear * (0.29 + bend * 0.48) * (i < f.filled ? 1.0 : 0.0);

        col[v0 * 4] = r;
        col[v0 * 4 + 1] = g;
        col[v0 * 4 + 2] = b;
        col[v0 * 4 + 3] = a;
        col[v1 * 4] = r;
        col[v1 * 4 + 1] = g;
        col[v1 * 4 + 2] = b;
        col[v1 * 4 + 3] = a;
      }
    }

    this.streamMesh.geometry.attributes.position.needsUpdate = true;
    this.streamMesh.geometry.attributes.color.needsUpdate = true;
  }

  _updateMotes(dt) {
    const pos = this.motes.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const ph = this.moteSeeds[i * 3];
      const spd = this.moteSeeds[i * 3 + 1];
      const amp = this.moteSeeds[i * 3 + 2];
      let x = pos.getX(i) + dt * 0.42 * spd;
      let y = pos.getY(i) + Math.sin(this.time * spd + ph) * dt * 0.16 * amp;
      const z = pos.getZ(i) + Math.cos(this.time * spd * 0.8 + ph) * dt * 0.12 * amp;
      if (x > 21) x = -21;
      if (y < 0.45) y = 0.45;
      if (y > 7.6) y = 7.6;
      pos.setXYZ(i, x, y, z);
    }
    pos.needsUpdate = true;
  }

  _updatePulseRings(dt) {
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      const p = this.pulseRings[i];
      p.age += dt;
      const t = p.age / 1.45;
      if (t >= 1.0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.pulseRings.splice(i, 1);
      } else {
        const s = 1.0 + t * 9.5;
        p.mesh.scale.set(s, 1, s);
        p.mesh.material.opacity = (1.0 - t) * (1.0 - t) * 0.72;
      }
    }
  }

  markDirty() {
    this._needsRender = true;
    if (this.renderer && this.renderer.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  primeStreamlines(steps = 26) {
    for (let i = 0; i < N_FILAMENTS; i++) {
      this._respawnFilament(this.filaments[i], true);
      this.filaments[i].age = Math.floor(Math.random() * (this.filaments[i].maxAge * 0.6));
    }
    for (let s = 0; s < steps; s++) {
      this._updateStreamlines(1.0, false);
    }
    this.markDirty();
  }

  render(dt, isPaused, probeVy) {
    this.controls.update();

    if (isPaused) {
      if (this.pulseRings.length > 0) {
        this._updatePulseRings(dt);
        this._needsRender = true;
      }
      if (!this._needsRender) return;
      this._needsRender = false;
      this._updateRudders();
      this._syncBoulderMesh();
      this._syncProbeMesh(probeVy);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this._frameCount++;
    this._updateMotes(dt);

    this.sharedUniforms.uTime.value = this.time;
    this.sharedUniforms.uCurrentSpeed.value = this.sim.current;
    this.sharedUniforms.uFlowDir.value.set(
      Math.cos(this.sim.flowAngle || 0),
      Math.sin(this.sim.flowAngle || 0)
    );

    this._updateFluidTexture();
    this._updateRudders();
    this._syncBoulderMesh();
    this._updateStreamlines(Math.min(1.6, dt * 60), false);
    this._syncProbeMesh(probeVy);
    this._updatePulseRings(dt);

    if ((this._frameCount & 1) === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    const dom = this.renderer?.domElement;
    if (dom) {
      if (this._onPointerDown) dom.removeEventListener('pointerdown', this._onPointerDown, { capture: true });
      if (this._onPointerMove) dom.removeEventListener('pointermove', this._onPointerMove);
    }
    if (this._onEndDrag) {
      window.removeEventListener('pointerup', this._onEndDrag);
      window.removeEventListener('pointercancel', this._onEndDrag);
    }

    this.container.classList.remove('is-grabbing', 'is-probe-hover');

    if (this.controls) {
      this.controls.dispose();
    }

    if (this.scene) {
      this.scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m.map) m.map.dispose();
            if (m.normalMap) m.normalMap.dispose();
            if (m.roughnessMap) m.roughnessMap.dispose();
            if (m.emissiveMap) m.emissiveMap.dispose();
            m.dispose();
          }
        }
      });
    }

    if (this.fluidTex) this.fluidTex.dispose();
    if (this._softRingTex) this._softRingTex.dispose();

    if (this.renderer) {
      this.renderer.dispose();
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
  }
}
