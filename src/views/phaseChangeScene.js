import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MicroscopeLoupe } from './microscopeLoupe.js';

// Museum-Grade Laboratory Glass Thermal Chamber — Phase Change (Ice <-> Water <-> Steam)
// --------------------------------------------------------------------------------------
// Modeled directly after our lookdev renders (`phase_cell_lookdev` & `phase_ice_solid_lookdev`):
// - Moody cool architectural slate-blue gallery backdrop + honed dark charcoal slate bench
//   so translucent frosted ice, crystal water meniscus highlights, warm amber infrared light,
//   and backlit wispy volumetric steam clouds pop with studio-photography clarity.
// - Strictly mass-conserving 3-phase interior with explicit dynamic waterline:
//     * Cohesive, organically sculpted translucent Glacial Ice block with cloudy frozen core,
//       internal crystalline fracture planes, frozen micro-bubble trails & frosted top crust
//       (and strictly ZERO liquid water rendered when fully frozen!)
//     * Organic smooth translucent frost/ice sleeve encasing the copper Cryogenic Chill Rod
//     * Crystal-clear aqua-teal liquid water with gleaming meniscus, slosh physics, warm floor
//       hotspot glow, subtle convection streaks & fine sparkling boiling micro-bubble plumes
//       strictly constrained below the waterline
//     * Multi-octave wispy backlit volumetric steam plumes swirling through the upper headspace,
//       plus inner-lid condensation haze & falling condensation droplets during reversible cooling!
// - Three directly draggable 3D laboratory instruments:
//     1. Toggleable, draggable overhead Infrared Heat Lamp on brushed brass gantry rail
//     2. Insertable, draggable Cryogenic Copper Chill Rod
//     3. Draggable Optical Microscope Probe linked via SVG sightline to the precision
//        dark-field Molecular Microscope Loupe (Ice Ih / Liquid / Boiling / Steam / Air N2-O2)

const TANK_W = 7.4;
const TANK_H = 4.6;
const TANK_D = 2.6;
const TANK_BASE_Y = -2.0;
const TANK_TOP_Y = TANK_BASE_Y + TANK_H; // +2.6
const BENCH_Y = -2.30;

const N_STREAM_MOTES = 165;
const MOTE_TRAIL_PTS = 11;
const N_BUBBLES = 170;
const N_ICE_BUBBLES = 240;
const N_STEAM = 96;
const N_RAIN = 68;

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

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Smooth 2D value noise for procedural wispy steam textures
function hash2(ix, iy, seed) {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2D(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x, y, seed) {
  let v = 0;
  let amp = 0.52;
  let freq = 1.0;
  for (let o = 0; o < 4; o++) {
    v += amp * smoothNoise2D(x * freq, y * freq, seed + o * 19);
    freq *= 2.08;
    amp *= 0.48;
  }
  return v;
}

export class PhaseChangeScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.onProbeMove = callbacks.onProbeMove || (() => {});
    this.onRockMove = callbacks.onRockMove || (() => {});
    this.onFirstInteract = callbacks.onFirstInteract || (() => {});

    this.probeGx = sim.nx * 0.44;
    this.probeGy = sim.ny * 0.36;

    this.time = 0;
    this.hasInteracted = false;
    this._disposed = false;
    this._needsRender = true;
    this._frameCount = 0;
    this._textures = [];
    this.pulseRings = [];
    this._rng = mulberry32(2027);

    // Drag interaction state (probe, lamp, chill)
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.dragHit = new THREE.Vector3();
    this.dragTarget = null;
    this.hoverTarget = null;

    // Live 2D simulation DataTexture (R=tempNorm, G=solid, B=vapor/boil, A=speed)
    this._texData = new Uint8Array(sim.nx * sim.ny * 4);
    this.fieldTex = new THREE.DataTexture(
      this._texData,
      sim.nx,
      sim.ny,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.fieldTex.minFilter = THREE.LinearFilter;
    this.fieldTex.magFilter = THREE.LinearFilter;
    this.fieldTex.wrapS = THREE.ClampToEdgeWrapping;
    this.fieldTex.wrapT = THREE.ClampToEdgeWrapping;

    // 1D Column Ice profile DataTexture (nx x 1) for continuous GPU-sculpted melting glacial ice!
    this._colIceData = new Uint8Array(sim.nx * 4);
    this.colIceTex = new THREE.DataTexture(
      this._colIceData,
      sim.nx,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.colIceTex.minFilter = THREE.LinearFilter;
    this.colIceTex.magFilter = THREE.LinearFilter;
    this.colIceTex.wrapS = THREE.ClampToEdgeWrapping;
    this.colIceTex.wrapT = THREE.ClampToEdgeWrapping;

    this._projVec = new THREE.Vector3();
    this._dummy = new THREE.Object3D();

    this._initRendererAndCamera();
    this._initLightingAndStudio();
    this._initGlassChamber();
    this._initWaterAndIce();
    this._initConvectionStreaks();
    this._initBubblesSteamAndRain();
    this._initHeatLamp();
    this._initChillRod();
    this._initMicroscopeProbe();
    this._initPointerEvents();

    // Precision circular dark-field Molecular Microscope Loupe in parent viewport
    this.loupe = new MicroscopeLoupe(this.container.parentElement || this.container);

    this.primeStreamlines();
    this.resize();
  }

  _trackTex(tex) {
    this._textures.push(tex);
    return tex;
  }

  _gridToLocalX(gx) {
    return (gx / (this.sim.nx - 1) - 0.5) * (TANK_W - 0.24);
  }

  _gridToLocalY(gy) {
    return TANK_BASE_Y + 0.08 + (gy / (this.sim.ny - 1)) * (TANK_H - 0.16);
  }

  _localToGridX(lx) {
    return clamp((lx / (TANK_W - 0.24) + 0.5) * (this.sim.nx - 1), 2, this.sim.nx - 3);
  }

  _localToGridY(ly) {
    return clamp(((ly - (TANK_BASE_Y + 0.08)) / (TANK_H - 0.16)) * (this.sim.ny - 1), 1.5, this.sim.ny - 2.5);
  }

  _getSoftRingTexture() {
    if (this._softRingTex) return this._softRingTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 30, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.56, 'rgba(180,235,255,0)');
    g.addColorStop(0.76, 'rgba(104,214,245,0.95)');
    g.addColorStop(0.90, 'rgba(232,162,88,0.48)');
    g.addColorStop(1.0, 'rgba(104,214,245,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softRingTex;
  }

  // Generate 4 organic wispy curling fBM steam puff textures (zero cotton-ball round dots!)
  _getWispySteamTextures() {
    if (this._steamTextures) return this._steamTextures;
    this._steamTextures = [];
    for (let v = 0; v < 4; v++) {
      const sz = 128;
      const can = document.createElement('canvas');
      can.width = sz;
      can.height = sz;
      const ctx = can.getContext('2d');
      const img = ctx.createImageData(sz, sz);
      const data = img.data;
      const seed = 310 + v * 97;

      for (let y = 0; y < sz; y++) {
        const ny = (y / (sz - 1)) * 2 - 1;
        for (let x = 0; x < sz; x++) {
          const nx = (x / (sz - 1)) * 2 - 1;
          const r = Math.hypot(nx * 0.92, ny * 1.04);
          if (r >= 1.0) continue;

          // Domain-warped curl coordinates for authentic rising wispy vapor tendrils
          const wx = nx * 2.6 + (fbm2D(nx * 2.2 + 4.1, ny * 2.2 - 1.7, seed) - 0.5) * 1.5;
          const wy = ny * 2.6 + (fbm2D(nx * 2.2 - 3.3, ny * 2.2 + 2.9, seed + 13) - 0.5) * 1.5;
          const n = fbm2D(wx + 5.0, wy + 5.0, seed + 41);

          // Soft feathery radial falloff sculpted by curl noise
          const radial = Math.pow(Math.max(0, 1.0 - r * r), 1.55);
          const wisp = clamp((n - 0.24) * 1.78, 0.0, 1.0);
          const alpha = clamp(radial * wisp * 1.15, 0.0, 1.0);

          // Subtle top-lit warm ivory shading on cloud crests vs cool slate shadow underneath
          const lit = clamp(0.76 - ny * 0.20 + wisp * 0.16, 0.55, 1.0);
          const idx = (y * sz + x) * 4;
          data[idx] = Math.round(244 * lit + 11);
          data[idx + 1] = Math.round(247 * lit + 8);
          data[idx + 2] = Math.round(252 * lit + 3);
          data[idx + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = this._trackTex(new THREE.CanvasTexture(can));
      tex.colorSpace = THREE.SRGBColorSpace;
      this._steamTextures.push(tex);
    }
    return this._steamTextures;
  }

  // Moody architectural cool slate-blue studio gallery backdrop (matches both lookdev renders!)
  _buildStudioWallTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#445764');
    grad.addColorStop(0.48, '#3b4d5a');
    grad.addColorStop(1.0, '#27343e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Soft cool museum gallery key light pool behind the glass chamber
    const pool = ctx.createRadialGradient(w * 0.44, h * 0.34, 24, w * 0.46, h * 0.42, w * 0.50);
    pool.addColorStop(0.0, 'rgba(136, 166, 184, 0.34)');
    pool.addColorStop(0.50, 'rgba(92, 118, 134, 0.14)');
    pool.addColorStop(1.0, 'rgba(30, 42, 52, 0.0)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, w, h);

    // Subtle dark architectural vignette on edges so tank & translucent ice/steam take center stage
    const vig = ctx.createRadialGradient(w * 0.48, h * 0.48, w * 0.25, w * 0.48, h * 0.48, w * 0.65);
    vig.addColorStop(0.0, 'rgba(14, 22, 28, 0.0)');
    vig.addColorStop(1.0, 'rgba(12, 18, 24, 0.46)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // Honed dark charcoal slate laboratory benchtop with fine mineral veining (matches lookdev!)
  _buildSlateBenchTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#28333b');
    bg.addColorStop(0.5, '#1f282f');
    bg.addColorStop(1, '#161d22');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const rng = mulberry32(9911);
    for (let i = 0; i < 850; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const rw = 18 + rng() * 120;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(195,222,238,0.025)' : 'rgba(8,12,16,0.055)';
      ctx.fillRect(x, y, rw, 1.4);
    }

    // Subtle soft diagonal mineral quartz veins
    ctx.strokeStyle = 'rgba(176, 206, 222, 0.045)';
    ctx.lineWidth = 1.2;
    for (let v = 0; v < 18; v++) {
      const x0 = rng() * w;
      const y0 = rng() * h;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x0 + 80, y0 - 20 + rng() * 40, x0 + 180, y0 + (rng() - 0.5) * 60);
      ctx.stroke();
    }

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    return tex;
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x364753);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.25, 120);
    // Centered cleanly between Microscope Loupe on left & Analytics Rail on right
    this.camera.position.set(0.92, 1.32, 16.4);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0.92, 0.36, 0.0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 8.5;
    this.controls.maxDistance = 24.0;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.minPolarAngle = Math.PI * 0.24;
    this.controls.minAzimuthAngle = -Math.PI * 0.36;
    this.controls.maxAzimuthAngle = Math.PI * 0.36;
    this.controls.addEventListener('change', () => {
      this._needsRender = true;
    });
    this.controls.addEventListener('start', () => {
      if (!this.hasInteracted) {
        this.hasInteracted = true;
        this.onFirstInteract();
      }
      this.container.classList.add('is-grabbing');
    });
    this.controls.addEventListener('end', () => {
      this.container.classList.remove('is-grabbing');
    });
    this.controls.update();
  }

  _initLightingAndStudio() {
    const hemi = new THREE.HemisphereLight(0xdcecf6, 0x26323c, 0.92);
    this.scene.add(hemi);

    // Crisp studio gallery key light
    const key = new THREE.DirectionalLight(0xfff5e8, 2.20);
    key.position.set(-6.5, 11.5, 8.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2.0;
    key.shadow.camera.far = 28.0;
    key.shadow.camera.left = -8.5;
    key.shadow.camera.right = 8.5;
    key.shadow.camera.top = 7.5;
    key.shadow.camera.bottom = -5.5;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    // Crisp icy rim backlight making glass seams, ice edges & backlit steam glow!
    const coolRim = new THREE.DirectionalLight(0xc2e6ff, 1.15);
    coolRim.position.set(7.5, 6.2, -7.2);
    this.scene.add(coolRim);

    // Warm infrared point light attached dynamically to the Heat Lamp
    this.lampPointLight = new THREE.PointLight(0xff9448, 0.0, 10.5, 1.35);
    this.scene.add(this.lampPointLight);

    // Moody cool slate-blue studio gallery back wall
    const wallGeo = new THREE.PlaneGeometry(46, 24);
    const wallMat = new THREE.MeshStandardMaterial({
      map: this._buildStudioWallTexture(),
      roughness: 0.92,
      metalness: 0.02,
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.set(0.5, 2.2, -6.4);
    wall.receiveShadow = true;
    this.scene.add(wall);

    // Honed dark charcoal-slate laboratory benchtop + clean dark architectural apron
    const benchGeo = new THREE.BoxGeometry(28.0, 0.36, 11.0);
    const benchMat = new THREE.MeshStandardMaterial({
      map: this._buildSlateBenchTexture(),
      roughness: 0.56,
      metalness: 0.14,
    });
    const bench = new THREE.Mesh(benchGeo, benchMat);
    bench.position.set(0.5, BENCH_Y - 0.18, -0.8);
    bench.receiveShadow = true;
    this.scene.add(bench);

    // Subtle icy refractive caustic pool projected onto the honed slate bench beneath the tank!
    const causticCan = document.createElement('canvas');
    causticCan.width = 256;
    causticCan.height = 128;
    const cctx = causticCan.getContext('2d');
    const cg = cctx.createRadialGradient(128, 64, 18, 128, 64, 118);
    cg.addColorStop(0.0, 'rgba(148, 214, 232, 0.24)');
    cg.addColorStop(0.55, 'rgba(102, 178, 202, 0.10)');
    cg.addColorStop(1.0, 'rgba(102, 178, 202, 0.0)');
    cctx.fillStyle = cg;
    cctx.fillRect(0, 0, 256, 128);
    const causticTex = this._trackTex(new THREE.CanvasTexture(causticCan));
    this.benchCaustic = new THREE.Mesh(
      new THREE.PlaneGeometry(TANK_W * 1.45, TANK_D * 2.1),
      new THREE.MeshBasicMaterial({
        map: causticTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    this.benchCaustic.rotation.x = -Math.PI * 0.5;
    this.benchCaustic.position.set(0.2, BENCH_Y + 0.012, 0.45);
    this.scene.add(this.benchCaustic);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(28.0, 0.18, 0.20),
      new THREE.MeshStandardMaterial({ color: 0x35424c, roughness: 0.48, metalness: 0.35 })
    );
    trim.position.set(0.5, BENCH_Y - 0.12, 4.72);
    this.scene.add(trim);

    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(28.0, 3.4, 0.30),
      new THREE.MeshStandardMaterial({ color: 0x161d23, roughness: 0.85, metalness: 0.08 })
    );
    apron.position.set(0.5, BENCH_Y - 1.92, 4.55);
    this.scene.add(apron);
  }

  _initGlassChamber() {
    this.tankGroup = new THREE.Group();
    this.scene.add(this.tankGroup);

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x56646e,
      roughness: 0.32,
      metalness: 0.82,
    });
    const darkSlateMat = new THREE.MeshStandardMaterial({
      color: 0x1f2830,
      roughness: 0.42,
      metalness: 0.52,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc9a058,
      roughness: 0.26,
      metalness: 0.86,
    });
    // Authentic pale aqua-emerald borosilicate glass edge strips!
    const glassEdgeMat = new THREE.MeshPhysicalMaterial({
      color: 0x9bd6d8,
      emissive: 0x2e646c,
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.46,
      roughness: 0.08,
      metalness: 0.05,
    });

    // Low-profile dark-titanium lab base plinth + isolator feet
    const basePlinth = new THREE.Mesh(
      new THREE.BoxGeometry(TANK_W + 0.26, 0.22, TANK_D + 0.26),
      darkSlateMat
    );
    basePlinth.position.set(0, TANK_BASE_Y - 0.11, 0);
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    this.tankGroup.add(basePlinth);

    const footGeo = new THREE.CylinderGeometry(0.16, 0.20, 0.10, 16);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const foot = new THREE.Mesh(footGeo, steelMat);
        foot.position.set(sx * (TANK_W * 0.46), BENCH_Y + 0.05, sz * (TANK_D * 0.43));
        this.tankGroup.add(foot);
      }
    }

    // Internal honed dark glass floor plate
    const floorPlate = new THREE.Mesh(
      new THREE.BoxGeometry(TANK_W - 0.08, 0.05, TANK_D - 0.08),
      new THREE.MeshStandardMaterial({ color: 0x23303a, roughness: 0.34, metalness: 0.32 })
    );
    floorPlate.position.set(0, TANK_BASE_Y + 0.025, 0);
    this.tankGroup.add(floorPlate);

    // Glowing recessed radiant floor heater pad under the Heat Lamp (matches phase_cell_lookdev!)
    const padCan = document.createElement('canvas');
    padCan.width = 128;
    padCan.height = 128;
    const pctx = padCan.getContext('2d');
    const pg = pctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    pg.addColorStop(0.0, 'rgba(255, 226, 160, 0.95)');
    pg.addColorStop(0.38, 'rgba(255, 134, 48, 0.65)');
    pg.addColorStop(0.75, 'rgba(220, 78, 22, 0.20)');
    pg.addColorStop(1.0, 'rgba(220, 78, 22, 0.0)');
    pctx.fillStyle = pg;
    pctx.fillRect(0, 0, 128, 128);
    const padTex = this._trackTex(new THREE.CanvasTexture(padCan));
    this.floorGlowMat = new THREE.MeshBasicMaterial({
      map: padTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.floorGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.5), this.floorGlowMat);
    this.floorGlowMesh.rotation.x = -Math.PI * 0.5;
    this.floorGlowMesh.position.set(0, TANK_BASE_Y + 0.056, 0);
    this.floorGlowMesh.renderOrder = 2;
    this.tankGroup.add(this.floorGlowMesh);

    // 4 subtle machined steel corner clamp brackets + thick borosilicate glass corner seams!
    const glassEdgeGeoY = new THREE.BoxGeometry(0.065, TANK_H, 0.065);
    const clampGeo = new THREE.BoxGeometry(0.20, 0.22, 0.20);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (TANK_W * 0.5);
        const pz = sz * (TANK_D * 0.5);
        const seam = new THREE.Mesh(glassEdgeGeoY, glassEdgeMat);
        seam.position.set(px, TANK_BASE_Y + TANK_H * 0.5, pz);
        seam.renderOrder = 8;
        this.tankGroup.add(seam);

        const cBot = new THREE.Mesh(clampGeo, steelMat);
        cBot.position.set(px, TANK_BASE_Y + 0.06, pz);
        this.tankGroup.add(cBot);

        const cTop = new THREE.Mesh(clampGeo, steelMat);
        cTop.position.set(px, TANK_TOP_Y + 0.02, pz);
        this.tankGroup.add(cTop);
      }
    }

    // Thick sealed borosilicate glass lid plate (with authentic emerald-cyan thick glass rim!)
    const lidGlass = new THREE.Mesh(
      new THREE.BoxGeometry(TANK_W + 0.06, 0.08, TANK_D + 0.06),
      glassEdgeMat
    );
    lidGlass.position.set(0, TANK_TOP_Y + 0.04, 0);
    lidGlass.renderOrder = 8;
    this.tankGroup.add(lidGlass);

    // Slim brushed-steel top edge rails
    const rimBarX = new THREE.BoxGeometry(TANK_W + 0.14, 0.065, 0.07);
    const rimBarZ = new THREE.BoxGeometry(0.07, 0.065, TANK_D + 0.14);
    for (const sz of [-1, 1]) {
      const b = new THREE.Mesh(rimBarX, steelMat);
      b.position.set(0, TANK_TOP_Y - 0.02, sz * (TANK_D * 0.5 + 0.02));
      this.tankGroup.add(b);
    }
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(rimBarZ, steelMat);
      b.position.set(sx * (TANK_W * 0.5 + 0.02), TANK_TOP_Y - 0.02, 0);
      this.tankGroup.add(b);
    }

    // Overhead brushed-brass gantry rail carrying the draggable Heat Lamp
    const railPostGeo = new THREE.CylinderGeometry(0.036, 0.042, 1.44, 12);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(railPostGeo, brassMat);
      post.position.set(sx * (TANK_W * 0.5 + 0.04), TANK_TOP_Y + 0.74, 0);
      this.tankGroup.add(post);
    }
    const topRail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.034, 0.034, TANK_W + 0.34, 14),
      brassMat
    );
    topRail.rotation.z = Math.PI * 0.5;
    topRail.position.set(0, TANK_TOP_Y + 1.44, 0);
    this.tankGroup.add(topRail);

    // Vintage-precision brass Bourdon pressure gauge mounted vertically on top-right glass lid!
    const gaugeGroup = new THREE.Group();
    gaugeGroup.position.set(TANK_W * 0.5 - 0.68, TANK_TOP_Y + 0.52, 0.0);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 0.44, 12), brassMat);
    stem.position.y = -0.28;
    gaugeGroup.add(stem);
    const collarNut = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 6), brassMat);
    collarNut.position.y = -0.44;
    gaugeGroup.add(collarNut);
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.13, 24), brassMat);
    bezel.rotation.x = Math.PI * 0.5;
    gaugeGroup.add(bezel);
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.23, 24),
      new THREE.MeshBasicMaterial({ color: 0xf6f3ea })
    );
    dial.position.z = 0.068;
    gaugeGroup.add(dial);
    this.gaugeNeedle = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.175, 0.01),
      new THREE.MeshBasicMaterial({ color: 0xc24428 })
    );
    this.gaugeNeedle.position.set(0, 0.05, 0.075);
    this.gaugeNeedlePivot = new THREE.Group();
    this.gaugeNeedlePivot.add(this.gaugeNeedle);
    gaugeGroup.add(this.gaugeNeedlePivot);
    this.tankGroup.add(gaugeGroup);

    // Inner top-lid condensation haze plane (fogs subtly when steam is active or cooling!)
    const hazeCan = document.createElement('canvas');
    hazeCan.width = 256;
    hazeCan.height = 128;
    const hctx = hazeCan.getContext('2d');
    const hg = hctx.createRadialGradient(128, 64, 12, 128, 64, 126);
    hg.addColorStop(0.0, 'rgba(236, 246, 252, 0.65)');
    hg.addColorStop(0.65, 'rgba(218, 236, 246, 0.30)');
    hg.addColorStop(1.0, 'rgba(218, 236, 246, 0.0)');
    hctx.fillStyle = hg;
    hctx.fillRect(0, 0, 256, 128);
    const hazeTex = this._trackTex(new THREE.CanvasTexture(hazeCan));
    this.lidCondMat = new THREE.MeshBasicMaterial({
      map: hazeTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.lidCondMesh = new THREE.Mesh(new THREE.PlaneGeometry(TANK_W - 0.18, TANK_D - 0.18), this.lidCondMat);
    this.lidCondMesh.rotation.x = Math.PI * 0.5;
    this.lidCondMesh.position.set(0, TANK_TOP_Y - 0.02, 0);
    this.lidCondMesh.renderOrder = 7;
    this.tankGroup.add(this.lidCondMesh);

    // Crystal-clear Borosilicate Glass Walls + Crisp Refractive Edge Outline
    const glassGeo = new THREE.BoxGeometry(TANK_W, TANK_H, TANK_D);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff4f8,
      transparent: true,
      opacity: 0.11,
      roughness: 0.05,
      metalness: 0.04,
      reflectivity: 0.92,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const glassBox = new THREE.Mesh(glassGeo, glassMat);
    glassBox.position.set(0, TANK_BASE_Y + TANK_H * 0.5, 0);
    glassBox.renderOrder = 9;
    this.tankGroup.add(glassBox);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(glassGeo),
      new THREE.LineBasicMaterial({
        color: 0xdaf6fc,
        transparent: true,
        opacity: 0.52,
      })
    );
    edges.position.copy(glassBox.position);
    edges.renderOrder = 10;
    this.tankGroup.add(edges);
  }

  _initWaterAndIce() {
    const waterW = TANK_W - 0.12;
    const waterD = TANK_D - 0.12;
    this._waterW = waterW;
    this._waterD = waterD;

    // -------------------------------------------------------------------------
    // 1. CRYSTAL-CLEAR LIQUID WATER BODY (STRICTLY HIDDEN WHEN 100% SOLID ICE!)
    //    NO `discard` cutouts — continuous coherent liquid below waterSurfaceFrac!
    // -------------------------------------------------------------------------
    this.waterUniforms = {
      uFieldTex: { value: this.fieldTex },
      uTime: { value: 0 },
      uSlosh: { value: 0 },
      uWaterHeight: { value: TANK_H * 0.635 },
      uBoil: { value: 0.0 },
      uSalt: { value: 0.0 },
      uLampX: { value: 0.35 },
      uLampEff: { value: 0.5 },
    };

    const waterGeo = new THREE.BoxGeometry(waterW, 1.0, waterD, 48, 12, 12);
    // Unit-height box y ∈ [0, 1] scaled smoothly in vertex shader by uWaterHeight!
    waterGeo.translate(0, 0.5, 0);

    const waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.waterUniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uSlosh;
        uniform float uWaterHeight;
        uniform float uBoil;
        varying vec2 vFieldUV;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vTopMask;
        varying float vHNorm;
        varying float vXNorm;

        void main() {
          vec3 p = position;
          float hNorm = clamp(p.y, 0.0, 1.0);
          float xNorm = clamp(p.x / ${waterW.toFixed(3)} + 0.5, 0.0, 1.0);

          float curH = max(0.02, uWaterHeight);
          p.y *= curH;

          // Physical standing-wave slosh + gentle ripples + vigorous boiling surface effervescence!
          float sloshWave = (xNorm - 0.5) * uSlosh * 0.44 + sin(xNorm * 6.28318 + uTime * 3.8) * abs(uSlosh) * 0.07;
          float calmRip = sin(p.x * 2.5 + uTime * 2.1) * cos(p.z * 2.1 - uTime * 1.7) * 0.018;
          float boilRip = (
            sin(p.x * 8.5 + uTime * 9.5) * cos(p.z * 7.2 - uTime * 8.1) +
            sin(p.x * 14.0 - uTime * 13.0) * 0.5
          ) * 0.042 * uBoil;

          p.y += (sloshWave + calmRip + boilRip) * hNorm * hNorm;

          float surfaceFrac = clamp(curH / ${TANK_H.toFixed(3)}, 0.02, 0.72);
          vFieldUV = vec2(xNorm, hNorm * surfaceFrac);
          vTopMask = smoothstep(0.93, 1.0, hNorm);
          vHNorm = hNorm;
          vXNorm = xNorm;
          vNormalW = normalize(normalMatrix * normal);
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vViewPos = -mvPos.xyz;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uFieldTex;
        uniform float uSalt;
        uniform float uLampX;
        uniform float uLampEff;
        uniform float uBoil;
        uniform float uTime;
        varying vec2 vFieldUV;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vTopMask;
        varying float vHNorm;
        varying float vXNorm;

        void main() {
          vec4 field = texture2D(uFieldTex, vFieldUV);
          float tempN = field.r;
          float solidF = field.g;

          // Museum-grade borosilicate aqua-teal water (matching phase_cell_lookdev!)
          vec3 colDeep = vec3(0.11, 0.36, 0.45);
          vec3 colAqua = vec3(0.19, 0.54, 0.62);
          vec3 colWarm = vec3(0.76, 0.46, 0.28);

          vec3 col = mix(colDeep, colAqua, smoothstep(0.15, 0.85, vHNorm));
          // Subtle warm subsurface illumination directly in the infrared beam column!
          float dxLamp = abs(vXNorm - uLampX);
          float lampPool = exp(-dxLamp * dxLamp * 16.0) * uLampEff * (0.45 + 0.55 * (1.0 - vHNorm));
          col = mix(col, colWarm, clamp(lampPool * 0.62 + smoothstep(0.55, 0.88, tempN) * 0.28, 0.0, 0.75));
          // Pale brine mineral sheen when Salt > 0%
          col = mix(col, vec3(0.32, 0.62, 0.66), uSalt * 0.16);

          // Crisp optical Fresnel + gleaming bright meniscus waterline highlight!
          vec3 V = normalize(vViewPos);
          vec3 N = normalize(vNormalW);
          float fres = pow(1.0 - abs(dot(N, V)), 2.2);
          float meniscus = smoothstep(0.94, 0.995, vHNorm) * (1.0 - vTopMask * 0.4);
          col += vec3(0.58, 0.86, 0.92) * fres * 0.32;
          col += vec3(0.74, 0.94, 0.98) * (vTopMask * 0.38 + meniscus * 0.55);

          // Sparkling surface froth shimmer right under boiling bubbles
          if (uBoil > 0.08 && vTopMask > 0.2) {
            float spark = sin(vXNorm * 48.0 + uTime * 11.0) * sin(vXNorm * 79.0 - uTime * 15.0);
            col += vec3(0.95, 0.92, 0.84) * max(0.0, spark) * uBoil * vTopMask * 0.48;
          }

          // Smoothly yield opacity where solid sculpted ice occupies the same space
          float baseAlpha = 0.34 + fres * 0.22 + vTopMask * 0.22 + meniscus * 0.24;
          float alpha = baseAlpha * (1.0 - smoothstep(0.45, 0.92, solidF) * 0.82);

          gl_FragColor = vec4(col, clamp(alpha, 0.04, 0.82));
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.set(0, TANK_BASE_Y + 0.055, 0);
    this.waterMesh.renderOrder = 4;
    this.tankGroup.add(this.waterMesh);

    // -------------------------------------------------------------------------
    // 2. COHESIVE SCULPTED GLACIAL SOLID ICE BLOCK (ZERO SPIKY OCTAHEDRA!)
    //    Modeled directly after `phase_ice_solid_lookdev` & `phase_cell_lookdev`:
    //    - Translucent crystalline outer shell + cloudy milky-white frozen core
    //    - Sharp internal crystalline fracture sheen planes + frosted top crust
    //    - Morphs smoothly with spatial melting/freezing column profile!
    // -------------------------------------------------------------------------
    this.iceUniforms = {
      uColIceTex: { value: this.colIceTex },
      uMaxIceH: { value: TANK_H * 0.665 },
      uGlobalIce: { value: 0.0 },
      uTime: { value: 0.0 },
    };

    const iceGeo = new THREE.BoxGeometry(waterW - 0.02, 1.0, waterD - 0.02, 52, 18, 14);
    iceGeo.translate(0, 0.5, 0);

    const iceMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
      uniforms: this.iceUniforms,
      vertexShader: `
        uniform sampler2D uColIceTex;
        uniform float uMaxIceH;
        uniform float uGlobalIce;
        varying vec3 vObjPos;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vColIce;
        varying float vTopMask;
        varying float vHNorm;

        // Simple smooth organic displacement for natural frozen crust & melting contours
        float hash31(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }

        void main() {
          vec3 p = position;
          float hNorm = clamp(p.y, 0.0, 1.0);
          float xNorm = clamp(p.x / ${(waterW - 0.02).toFixed(3)} + 0.5, 0.0, 1.0);
          float zNorm = p.z / ${(waterD - 0.02).toFixed(3)};

          float colIce = texture2D(uColIceTex, vec2(xNorm, 0.5)).r;
          // Full solid lock uses smooth organic frozen surface; partial freeze tapers organically!
          float heightFactor = smoothstep(0.06, 0.72, colIce);
          float depthFactor = mix(0.65, 1.0, smoothstep(0.12, 0.85, colIce));

          p.y *= max(0.002, uMaxIceH * heightFactor);
          p.z *= depthFactor;

          // Subtle natural frozen top crust undulation + gently beveled shoulders (matches phase_ice_solid_lookdev!)
          float topWave =
            sin(p.x * 1.45 + p.z * 1.8) * 0.036 +
            cos(p.x * 3.1 - p.z * 2.6) * 0.018 +
            sin(p.x * 6.2 + p.z * 5.0) * 0.008;
          // Gentle glacial wall meniscus rise near glass edges
          float wallEdge = smoothstep(0.32, 0.50, abs(xNorm - 0.5)) + smoothstep(0.34, 0.50, abs(zNorm));
          p.y += (topWave + wallEdge * 0.045) * hNorm * heightFactor;

          // Soft organic corner rounding on vertical corners so ice looks sculpted, never razor-boxy
          float cornerRound = pow(abs(xNorm - 0.5) * 2.0, 4.0) * pow(abs(zNorm) * 2.0, 4.0);
          p.x *= 1.0 - cornerRound * 0.014;
          p.z *= 1.0 - cornerRound * 0.028;

          vObjPos = vec3(xNorm, hNorm, zNorm + 0.5);
          vColIce = colIce;
          vHNorm = hNorm;
          vTopMask = smoothstep(0.90, 1.0, hNorm);
          vNormalW = normalize(normalMatrix * normal);
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vViewPos = -mvPos.xyz;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uGlobalIce;
        varying vec3 vObjPos;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vColIce;
        varying float vTopMask;
        varying float vHNorm;

        float hash3(vec3 p) {
          p = fract(p * vec3(443.897, 441.423, 437.195));
          p += dot(p, p.yzx + 19.19);
          return fract((p.x + p.y) * p.z);
        }

        float noise3(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(hash3(i), hash3(i + vec3(1,0,0)), f.x),
                mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
                mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }

        float fbm3(vec3 p) {
          float v = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            v += a * noise3(p);
            p = p * 2.04 + vec3(11.3, 7.7, 17.9);
            a *= 0.48;
          }
          return v;
        }

        void main() {
          if (vColIce < 0.09) discard;

          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewPos);
          float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.3);

          // Parallax-shifted interior depth coordinates for authentic optical thickness inside solid ice
          vec3 pIn = vObjPos - V * 0.065;

          // 1. Billowing milky-white frozen trapped-air core (iconic signature of real clear-frozen ice!)
          float coreN1 = fbm3(pIn * vec3(5.2, 3.8, 3.0) + vec3(1.2, 0.4, 2.1));
          float coreN2 = fbm3(pIn * vec3(11.5, 7.2, 5.4) - vec3(2.4, 1.1, 0.7));
          float coreY = smoothstep(0.14, 0.44, vHNorm) * (1.0 - smoothstep(0.58, 0.90, vHNorm));
          float coreX = smoothstep(0.06, 0.20, vObjPos.x) * (1.0 - smoothstep(0.80, 0.94, vObjPos.x));
          // Two organic dense white cloudy blooms inside the clear ice core (just like phase_ice_solid_lookdev!)
          float bloomL = exp(-length((vObjPos.xy - vec2(0.30, 0.48)) * vec2(3.8, 4.4)));
          float bloomR = exp(-length((vObjPos.xy - vec2(0.68, 0.46)) * vec2(3.4, 4.6)));
          float coreMask = clamp((coreY * coreX * 0.85 + (bloomL + bloomR) * 0.72), 0.0, 1.0);
          float cloudyCore = smoothstep(0.36, 0.74, coreN1 * 0.72 + coreN2 * 0.28) * coreMask;

          // 2. Angular straight crystalline cleavage fracture sheets (feathered softly, ZERO wavy isolines!)
          vec3 pFrac = pIn - vec3(0.5, 0.5, 0.5);
          float sheet1 = exp(-abs(dot(pFrac, vec3(0.84, 0.54, 0.22)) + 0.06) * 28.0) * smoothstep(0.30, 0.75, coreN2);
          float sheet2 = exp(-abs(dot(pFrac, vec3(-0.76, 0.65, -0.18)) - 0.10) * 32.0) * smoothstep(0.28, 0.72, coreN1);
          float sheet3 = exp(-abs(dot(pFrac, vec3(0.42, 0.90, 0.15)) - 0.22) * 34.0) * smoothstep(0.35, 0.78, coreN2);
          float sheet4 = exp(-abs(dot(pFrac, vec3(-0.35, 0.94, -0.25)) + 0.18) * 30.0) * smoothstep(0.35, 0.76, coreN1);
          float fractureSheen = clamp((sheet1 + sheet2 + sheet3 + sheet4) * 0.72, 0.0, 0.95);

          // 3. Delicate vertical frozen outgassing micro-striations & frosty grain
          float vThreads = smoothstep(0.60, 0.88, noise3(vec3(pIn.x * 58.0, pIn.y * 4.5, pIn.z * 24.0))) * coreY;
          float fineFrost = fbm3(vObjPos * vec3(18.0, 12.0, 10.0));

          // 4. Studio gallery lighting + crisp crystal specular highlights
          vec3 L = normalize(vec3(-0.45, 0.84, 0.62));
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 54.0);
          float diff = max(dot(N, L), 0.0) * 0.34 + 0.66;

          // Deep clear glacial teal-glass at clear perimeter -> pale crystalline cyan -> snowy frosted white core
          vec3 colGlassClear = vec3(0.26, 0.49, 0.58);
          vec3 colIceCyan    = vec3(0.56, 0.79, 0.88);
          vec3 colSnowFrost  = vec3(0.93, 0.97, 1.00);

          vec3 col = mix(colGlassClear, colIceCyan, 0.28 + fres * 0.62 + fineFrost * 0.20);
          col = mix(col, colSnowFrost, clamp(cloudyCore * 0.88 + fractureSheen * 0.56 + vThreads * 0.34, 0.0, 0.96));
          // Natural frosted slightly crystalline top crust catching studio key light
          col = mix(col, vec3(0.88, 0.95, 0.99), vTopMask * (0.44 + fineFrost * 0.38));
          col *= diff;
          col += vec3(0.90, 0.97, 1.0) * (spec * 0.72 + fres * 0.26 + fractureSheen * 0.22);

          // Clear glossy edge contrast transitioning smoothly into opaque milky core!
          float edgeFade = smoothstep(0.09, 0.30, vColIce);
          float alpha = clamp(0.56 + cloudyCore * 0.36 + fres * 0.22 + fractureSheen * 0.16 + vTopMask * 0.16, 0.52, 0.96) * edgeFade;

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.iceBlockMesh = new THREE.Mesh(iceGeo, iceMat);
    this.iceBlockMesh.position.set(0, TANK_BASE_Y + 0.055, 0);
    this.iceBlockMesh.renderOrder = 5;
    this.tankGroup.add(this.iceBlockMesh);

    // -------------------------------------------------------------------------
    // 3. TRAPPED FROZEN MICRO-BUBBLE TRAILS INSIDE SOLID ICE (phase_ice_solid_lookdev!)
    // -------------------------------------------------------------------------
    const iceBubGeo = new THREE.SphereGeometry(0.022, 7, 6);
    const iceBubMat = new THREE.MeshBasicMaterial({
      color: 0xeaf8ff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.iceBubblesMesh = new THREE.InstancedMesh(iceBubGeo, iceBubMat, N_ICE_BUBBLES);
    this.iceBubblesMesh.renderOrder = 6;
    const rng = mulberry32(4141);
    this._iceBubbles = [];
    // Organize into vertical frozen outgassing trails just like real ice blocks!
    const nTrails = 34;
    for (let i = 0; i < N_ICE_BUBBLES; i++) {
      const trail = i % nTrails;
      const tSeed = mulberry32(800 + trail * 31);
      const baseX = (tSeed() - 0.5) * (waterW - 0.55);
      const baseZ = (tSeed() - 0.5) * (waterD - 0.55);
      const yFrac = 0.08 + rng() * 0.80;
      const lx = baseX + (rng() - 0.5) * 0.09;
      const lz = baseZ + (rng() - 0.5) * 0.09;
      this._iceBubbles.push({
        gx: clamp((lx / (waterW - 0.1) + 0.5) * (this.sim.nx - 1), 1, this.sim.nx - 2),
        yFrac,
        lx,
        lz,
        sx: 0.55 + rng() * 0.85,
        sy: 0.85 + rng() * 1.45, // Slightly vertically elongated trapped bubbles!
      });
    }
    this.tankGroup.add(this.iceBubblesMesh);
  }

  _initConvectionStreaks() {
    this._motes = [];
    for (let i = 0; i < N_STREAM_MOTES; i++) {
      const gx = 3 + this._rng() * (this.sim.nx - 6);
      const gy = 1.5 + this._rng() * (this.sim.ny * 0.55);
      const z = (this._rng() - 0.5) * (TANK_D - 0.65);
      const hist = new Float32Array(MOTE_TRAIL_PTS * 3);
      this._motes.push({ gx, gy, z, life: this._rng() * 3.5, hist, head: 0, count: 0 });
    }

    const segs = N_STREAM_MOTES * (MOTE_TRAIL_PTS - 1);
    this._streakPos = new Float32Array(segs * 2 * 3);
    this._streakCol = new Float32Array(segs * 2 * 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this._streakPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this._streakCol, 3).setUsage(THREE.DynamicDrawUsage));

    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.streakLines = new THREE.LineSegments(geo, mat);
    this.streakLines.frustumCulled = false;
    this.streakLines.renderOrder = 6;
    this.tankGroup.add(this.streakLines);
  }

  _initBubblesSteamAndRain() {
    // 1. Fine Sparkling Boiling Micro-Bubble Plumes (strictly constrained BELOW waterline!)
    const bubGeo = new THREE.SphereGeometry(0.052, 10, 8);
    const bubMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      emissive: 0xfff2d8,
      emissiveIntensity: 1.05,
      roughness: 0.04,
      metalness: 0.10,
      transparent: true,
      opacity: 0.94,
    });
    this.bubbleMesh = new THREE.InstancedMesh(bubGeo, bubMat, N_BUBBLES);
    this.bubbleMesh.renderOrder = 7;
    this._bubbles = [];
    for (let i = 0; i < N_BUBBLES; i++) {
      this._bubbles.push({
        gx: 4 + this._rng() * (this.sim.nx - 8),
        gy: 0.6 + this._rng() * 10,
        z: (this._rng() - 0.5) * (TANK_D - 0.85),
        speed: 0.8 + this._rng() * 1.15,
        size: 0.45 + this._rng() * 1.05,
        wobble: this._rng() * Math.PI * 2,
      });
    }
    this.tankGroup.add(this.bubbleMesh);

    // 2. Backlit Wispy Volumetric Steam Plumes (4 procedural fBM curling cloud textures!)
    const steamTextures = this._getWispySteamTextures();
    const steamGeo = new THREE.PlaneGeometry(1.38, 1.38);
    this.steamSprites = [];
    this.steamGroup = new THREE.Group();
    for (let i = 0; i < N_STEAM; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: steamTextures[i % steamTextures.length],
        color: 0xfffaf2,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const m = new THREE.Mesh(steamGeo, mat);
      m.renderOrder = 7;
      const sx = (this._rng() - 0.5) * (TANK_W - 1.5);
      const sy = TANK_BASE_Y + TANK_H * (0.48 + this._rng() * 0.42);
      const sz = (this._rng() - 0.5) * (TANK_D - 0.85);
      m.position.set(sx, sy, sz);
      this.steamGroup.add(m);
      this.steamSprites.push({
        mesh: m,
        baseScale: 0.72 + this._rng() * 0.88,
        phase: this._rng() * Math.PI * 2,
        rotSpeed: (this._rng() - 0.5) * 0.55,
        rotZ: this._rng() * Math.PI * 2,
        vy: 0.32 + this._rng() * 0.52,
        warmBias: this._rng(),
      });
    }
    this.tankGroup.add(this.steamGroup);

    // 3. Reversible Condensation Droplets & Rain falling back into the liquid pool!
    const dropGeo = new THREE.SphereGeometry(0.028, 8, 6);
    dropGeo.scale(0.85, 1.65, 0.85);
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0xd6f2ff,
      emissive: 0x6ac4e8,
      emissiveIntensity: 0.28,
      roughness: 0.08,
      transparent: true,
      opacity: 0.88,
    });
    this.rainMesh = new THREE.InstancedMesh(dropGeo, dropMat, N_RAIN);
    this.rainMesh.renderOrder = 7;
    this._rainDrops = [];
    for (let i = 0; i < N_RAIN; i++) {
      this._rainDrops.push({
        x: (this._rng() - 0.5) * (TANK_W - 0.6),
        y: TANK_TOP_Y - 0.12 - this._rng() * 2.2,
        z: (this._rng() - 0.5) * (TANK_D - 0.6),
        vy: 1.8 + this._rng() * 1.5,
      });
    }
    this.tankGroup.add(this.rainMesh);
  }

  _initHeatLamp() {
    this.lampGroup = new THREE.Group();
    this.lampGroup.position.set(0, TANK_TOP_Y + 1.44, 0);

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xcba158,
      roughness: 0.24,
      metalness: 0.86,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x2d343a,
      roughness: 0.42,
      metalness: 0.68,
    });

    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.18, 0.26), brassMat);
    this.lampGroup.add(carriage);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.36, 12), brassMat);
    neck.position.y = -0.24;
    this.lampGroup.add(neck);

    // Classic spun-brass studio reflector shade (matching phase_cell_lookdev & phase_ice_solid_lookdev!)
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.54, 0.44, 28, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xc29248,
        roughness: 0.24,
        metalness: 0.84,
        side: THREE.DoubleSide,
      })
    );
    shade.position.y = -0.58;
    shade.castShadow = true;
    this.lampGroup.add(shade);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.08, 20), darkMat);
    cap.position.y = -0.38;
    this.lampGroup.add(cap);

    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0x4a342a,
      emissive: 0xff782c,
      emissiveIntensity: 1.8,
      roughness: 0.16,
    });
    this.lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 14), this.lampBulbMat);
    this.lampBulb.position.y = -0.66;
    this.lampGroup.add(this.lampBulb);

    // Soft Feathered Volumetric Infrared Light Scatter (ZERO hard geometric cone edges!)
    const beamGeo = new THREE.CylinderGeometry(0.22, 1.85, 5.1, 32, 12, true);
    beamGeo.translate(0, -2.55, 0);
    this.lampBeamUniforms = {
      uOpacity: { value: 0.0 },
    };
    this.lampBeamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      uniforms: this.lampBeamUniforms,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vYNorm;
        void main() {
          vYNorm = clamp(-position.y / 5.1, 0.0, 1.0);
          vNormalW = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying float vYNorm;
        void main() {
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewPos);
          // Smooth radial edge feathering dissolves cylinder silhouette completely!
          float softEdge = pow(clamp(abs(dot(N, V)), 0.0, 1.0), 2.4);
          // Smooth intensity falloff from warm glowing tungsten bulb down to bench floor
          float vertFade = smoothstep(0.0, 0.10, vYNorm) * pow(1.0 - vYNorm, 1.35);
          vec3 col = mix(vec3(1.0, 0.84, 0.56), vec3(1.0, 0.58, 0.26), vYNorm);
          float alpha = softEdge * vertFade * uOpacity;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.lampBeam = new THREE.Mesh(beamGeo, this.lampBeamMat);
    this.lampBeam.position.y = -0.72;
    this.lampBeam.renderOrder = 8;
    this.lampGroup.add(this.lampBeam);

    this.lampHitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 12, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.lampHitMesh.position.y = -0.45;
    this.lampGroup.add(this.lampHitMesh);

    this.tankGroup.add(this.lampGroup);
  }

  _initChillRod() {
    this.chillGroup = new THREE.Group();
    this.chillGroup.position.set(0, TANK_TOP_Y + 0.08, 0);
    this.chillGroup.visible = false;

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x98b2c2,
      roughness: 0.24,
      metalness: 0.84,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xc4794e,
      roughness: 0.26,
      metalness: 0.88,
    });

    // Top cryo heatsink collar & cooling fins above the lid
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.24, 16), steelMat);
    collar.position.y = 0.14;
    this.chillGroup.add(collar);

    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.035, 18), steelMat);
      fin.position.y = 0.34 + f * 0.12;
      this.chillGroup.add(fin);
    }

    // Brushed vertical copper cryogenic cold-finger rod
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 3.72, 18), copperMat);
    shaft.position.y = -1.80;
    shaft.castShadow = true;
    this.chillGroup.add(shaft);

    // Organic Sculpted Glacial Ice Block + Slim Upper Frost Collar on Copper Chill Rod
    // (Modeled directly after `phase_cell_lookdev` — slim frost above waterline, rounded ice mass below!)
    const sleevePts = [
      new THREE.Vector2(0.01, -4.32),
      new THREE.Vector2(0.76, -4.28),
      new THREE.Vector2(0.88, -3.92),
      new THREE.Vector2(0.90, -3.15),
      new THREE.Vector2(0.86, -2.35),
      new THREE.Vector2(0.74, -1.86),
      new THREE.Vector2(0.46, -1.68),
      new THREE.Vector2(0.22, -1.52),
      new THREE.Vector2(0.18, -0.85),
      new THREE.Vector2(0.16, -0.22),
      new THREE.Vector2(0.12, 0.02),
    ];
    const sleeveGeo = new THREE.LatheGeometry(sleevePts, 32);
    // Subtle organic faceted glacial undulation on submerged ice mass
    const sPos = sleeveGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const x = sPos.getX(i);
      const y = sPos.getY(i);
      const z = sPos.getZ(i);
      const ang = Math.atan2(z, x);
      const subMask = y < -1.65 ? 1.0 : 0.25;
      const bulge =
        1.0 +
        (Math.sin(ang * 4.0 + y * 1.9) * 0.075 + Math.cos(ang * 3.0 - y * 2.8) * 0.05) * subMask;
      // Gently flatten front-to-back slightly so it sits richly inside tank depth without clipping glass
      sPos.setXYZ(i, x * bulge * 1.08, y, z * bulge * 0.92);
    }
    sleeveGeo.computeVertexNormals();

    this.chillIceUniforms = {
      uFrost: { value: 0.8 },
    };
    const sleeveMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.chillIceUniforms,
      vertexShader: `
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying vec3 vPos;
        void main() {
          vPos = position;
          vNormalW = normalize(normalMatrix * normal);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uFrost;
        varying vec3 vNormalW;
        varying vec3 vViewPos;
        varying vec3 vPos;
        void main() {
          if (uFrost < 0.04) discard;
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(vViewPos);
          float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.9);
          vec3 L = normalize(vec3(-0.45, 0.80, 0.65));
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 46.0);

          // Cloudy white frozen heart deep around the submerged copper core (matches phase_cell_lookdev!)
          float coreRad = length(vPos.xz);
          float subCore = smoothstep(-4.1, -3.2, vPos.y) * (1.0 - smoothstep(-2.3, -1.75, vPos.y));
          float cloudyHeart = exp(-coreRad * 1.45) * subCore;
          float frostNoise = 0.5 + 0.5 * sin(vPos.y * 6.5 + vPos.x * 8.0) * cos(vPos.z * 7.2 - vPos.y * 4.1);

          vec3 colClear = vec3(0.46, 0.72, 0.82);
          vec3 colFrost = vec3(0.93, 0.98, 1.00);
          vec3 colIce = mix(colClear, colFrost, clamp(cloudyHeart * 0.85 + fres * 0.58 + frostNoise * 0.22, 0.0, 0.96));
          colIce += vec3(0.95, 0.99, 1.0) * spec * 0.72;
          float alpha = clamp((0.40 + fres * 0.42 + cloudyHeart * 0.36) * uFrost, 0.0, 0.92);
          gl_FragColor = vec4(colIce, alpha);
        }
      `,
    });
    this.chillIceSleeve = new THREE.Mesh(sleeveGeo, sleeveMat);
    this.chillIceSleeve.renderOrder = 6;
    this.chillGroup.add(this.chillIceSleeve);

    this.chillRing = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 24),
      new THREE.MeshBasicMaterial({
        color: 0x6ccff0,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
      })
    );
    this.chillRing.rotation.x = -Math.PI * 0.5;
    this.chillRing.position.y = 0.03;
    this.chillGroup.add(this.chillRing);

    this.chillHitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.58, 0.58, 4.4, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.chillHitMesh.position.y = -1.5;
    this.chillGroup.add(this.chillHitMesh);

    this.tankGroup.add(this.chillGroup);
  }

  _initMicroscopeProbe() {
    this.probeGroup = new THREE.Group();
    this._probeSpinAngle = 0.0;
    this._probeArrowAngle = Math.PI * 0.5;
    this._probeArrowLen = 0.0;

    // 1. Sleek machined brass optical reticle bezel (sits on z=0 midplane with zero parallax!)
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.024, 12, 32),
      new THREE.MeshStandardMaterial({
        color: 0xd9b066,
        emissive: 0x5c4218,
        emissiveIntensity: 0.35,
        roughness: 0.22,
        metalness: 0.88,
        depthTest: false,
      })
    );
    ring.renderOrder = 12;
    this.probeGroup.add(ring);

    const lensCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.068, 14, 12),
      new THREE.MeshStandardMaterial({
        color: 0x62d2f4,
        emissive: 0x2ca2cc,
        emissiveIntensity: 0.72,
        roughness: 0.10,
        metalness: 0.12,
        depthTest: false,
      })
    );
    lensCore.renderOrder = 13;
    this.probeGroup.add(lensCore);

    // 2. Rotating Vorticity (Curl) Spin Ring: two opposing luminous arcs that visibly spin
    //    clockwise / counterclockwise at exact local eddy vorticity ω = ∂vy/∂x - ∂vx/∂y!
    this.probeSpinRing = new THREE.Group();
    this.probeSpinMat = new THREE.MeshBasicMaterial({
      color: 0x76e0ff,
      transparent: true,
      opacity: 0.0,
      depthTest: false,
      depthWrite: false,
    });
    const spinArcGeo = new THREE.TorusGeometry(0.305, 0.015, 8, 22, Math.PI * 0.44);
    const spinDotGeo = new THREE.SphereGeometry(0.028, 10, 8);
    for (let s = 0; s < 2; s++) {
      const baseAng = s * Math.PI;
      const arc = new THREE.Mesh(spinArcGeo, this.probeSpinMat);
      arc.rotation.z = baseAng;
      arc.renderOrder = 12;
      this.probeSpinRing.add(arc);

      const dotA = new THREE.Mesh(spinDotGeo, this.probeSpinMat);
      dotA.position.set(Math.cos(baseAng) * 0.305, Math.sin(baseAng) * 0.305, 0);
      dotA.renderOrder = 12;
      this.probeSpinRing.add(dotA);

      const dotB = new THREE.Mesh(spinDotGeo, this.probeSpinMat);
      const endAng = baseAng + Math.PI * 0.44;
      dotB.position.set(Math.cos(endAng) * 0.305, Math.sin(endAng) * 0.305, 0);
      dotB.renderOrder = 12;
      this.probeSpinRing.add(dotB);
    }
    this.probeGroup.add(this.probeSpinRing);

    // 3. Live 3D Velocity Vector Arrow: aligns directly along streamlines (vx, vy)
    //    and color-keys amber-gold (↑ rising) vs glacier-cyan (↓ sinking) to match the 2D trace!
    this.probeArrowPivot = new THREE.Group();
    this.probeArrowMat = new THREE.MeshBasicMaterial({
      color: 0xffb45c,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
    });
    // Unit-length shaft starting just outside lensCore (y=0.06..1.06), scaled cleanly in Y
    const shaftGeo = new THREE.CylinderGeometry(0.024, 0.024, 1.0, 12);
    shaftGeo.translate(0, 0.5, 0);
    this.probeArrowShaft = new THREE.Mesh(shaftGeo, this.probeArrowMat);
    this.probeArrowShaft.position.y = 0.06;
    this.probeArrowShaft.renderOrder = 14;
    this.probeArrowPivot.add(this.probeArrowShaft);

    // Crisp unstretched tapered arrowhead cone positioned dynamically at shaft tip
    const headGeo = new THREE.ConeGeometry(0.078, 0.21, 14);
    headGeo.translate(0, 0.105, 0);
    this.probeArrowHead = new THREE.Mesh(headGeo, this.probeArrowMat);
    this.probeArrowHead.renderOrder = 14;
    this.probeArrowPivot.add(this.probeArrowHead);

    this.probeArrowPivot.visible = false;
    this.probeGroup.add(this.probeArrowPivot);

    this.probeHalo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 0.84),
      new THREE.MeshBasicMaterial({
        map: this._getSoftRingTexture(),
        color: 0x76d6f6,
        transparent: true,
        opacity: 0.58,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NormalBlending,
      })
    );
    this.probeHalo.renderOrder = 11;
    this.probeGroup.add(this.probeHalo);

    this.probeHitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 12, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.probeGroup.add(this.probeHitMesh);

    this.tankGroup.add(this.probeGroup);
  }

  _initPointerEvents() {
    const dom = this.renderer.domElement;

    const updateNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickTarget = () => {
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const targets = [
        { name: 'probe', mesh: this.probeHitMesh },
        { name: 'lamp', mesh: this.lampHitMesh },
      ];
      if (this.sim.chillRodActive && this.chillGroup.visible) {
        targets.push({ name: 'chill', mesh: this.chillHitMesh });
      }
      const hits = this.raycaster.intersectObjects(
        targets.map((t) => t.mesh),
        false
      );
      if (hits.length === 0) return null;
      const hitMesh = hits[0].object;
      const found = targets.find((t) => t.mesh === hitMesh);
      return found ? found.name : null;
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      updateNDC(e);
      const target = pickTarget();
      if (target) {
        e.stopPropagation();
        this.dragTarget = target;
        this.controls.enabled = false;
        this.container.classList.add('is-grabbing');
        if (!this.hasInteracted) {
          this.hasInteracted = true;
          this.onFirstInteract();
        }
        this.markDirty();
      }
    };

    this._onPointerMove = (e) => {
      updateNDC(e);
      if (this.dragTarget) {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        this.dragPlane.set(new THREE.Vector3(0, 0, 1), 0);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragHit)) {
          const lx = this.dragHit.x - this.tankGroup.position.x;
          const ly = this.dragHit.y;
          if (this.dragTarget === 'probe') {
            this.probeGx = this._localToGridX(lx);
            this.probeGy = this._localToGridY(ly);
            this.onProbeMove(this.probeGx, this.probeGy);
          } else if (this.dragTarget === 'lamp') {
            const frac = clamp(lx / (TANK_W - 0.6) + 0.5, 0.14, 0.86);
            this.sim.setLampXFrac(frac);
            this.onRockMove();
          } else if (this.dragTarget === 'chill') {
            const frac = clamp(lx / (TANK_W - 0.6) + 0.5, 0.14, 0.86);
            this.sim.setChillXFrac(frac);
            this.onRockMove();
          }
          this._syncInstruments();
          this.markDirty();
        }
        return;
      }

      const nextHover = pickTarget();
      if (nextHover !== this.hoverTarget) {
        this.hoverTarget = nextHover;
        this.container.classList.toggle('is-probe-hover', nextHover !== null);
        this.probeHalo.material.opacity = nextHover === 'probe' ? 0.98 : 0.72;
        this.markDirty();
      }
    };

    this._onEndDrag = () => {
      if (this.dragTarget) {
        this.dragTarget = null;
        this.controls.enabled = true;
        this.container.classList.remove('is-grabbing');
        this.markDirty();
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    dom.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onEndDrag);
    window.addEventListener('pointercancel', this._onEndDrag);
  }

  _updateFieldTextures() {
    const { nx, ny, T, solid, vapor, vx, vy, colIce } = this.sim;
    const data = this._texData;
    for (let j = 0; j < ny; j++) {
      const row = j * nx;
      for (let i = 0; i < nx; i++) {
        const idx = row + i;
        const o = idx * 4;
        const tNorm = clamp((T[idx] + 22.0) / 155.0, 0.0, 1.0);
        const spd = clamp(Math.hypot(vx[idx], vy[idx]) * 1.4, 0.0, 1.0);
        data[o] = (tNorm * 255) | 0;
        data[o + 1] = (solid[idx] * 255) | 0;
        data[o + 2] = (vapor[idx] * 255) | 0;
        data[o + 3] = (spd * 255) | 0;
      }
    }
    this.fieldTex.needsUpdate = true;

    const cData = this._colIceData;
    const allSolid = this.sim.globalIceFrac >= 0.985;
    for (let i = 0; i < nx; i++) {
      const o = i * 4;
      const val = allSolid ? 1.0 : clamp(colIce[i], 0.0, 1.0);
      cData[o] = (val * 255) | 0;
      cData[o + 1] = cData[o];
      cData[o + 2] = cData[o];
      cData[o + 3] = 255;
    }
    this.colIceTex.needsUpdate = true;
  }

  _syncIceAndWater() {
    const sim = this.sim;
    const surfaceH = clamp(sim.waterSurfaceFrac * TANK_H, 0.0, TANK_H * 0.72);
    // When Chill Rod is active and freezing is localized solely around the rod (globalIceFrac < 0.35),
    // let the smooth organic chillIceSleeve represent that localized ice mass with zero overlapping fin!
    const rodOnlyIce = sim.chillRodActive && sim.globalIceFrac < 0.35;
    const hasIceBlock = sim.globalIceFrac > 0.025 && !rodOnlyIce;
    // STRICTLY ZERO LIQUID WATER rendered when tank is fully frozen solid!
    const hasLiquid = sim.globalLiquidFrac >= 0.015 && surfaceH > 0.08;

    this.waterMesh.visible = hasLiquid;
    this.iceBlockMesh.visible = hasIceBlock;

    this.iceUniforms.uMaxIceH.value = Math.max(0.1, surfaceH);
    this.iceUniforms.uGlobalIce.value = sim.globalIceFrac;
    this.iceUniforms.uTime.value = this.time;

    // Sync trapped frozen micro-bubbles strictly inside solid glacial ice block
    const dummy = this._dummy;
    if (!hasIceBlock) {
      this.iceBubblesMesh.visible = false;
    } else {
      this.iceBubblesMesh.visible = true;
      const allSolid = sim.globalIceFrac >= 0.985;
      for (let i = 0; i < this._iceBubbles.length; i++) {
        const b = this._iceBubbles[i];
        const colIdx = clamp(Math.round(b.gx), 0, sim.nx - 1);
        const colI = allSolid ? 1.0 : sim.colIce[colIdx];
        if (colI < 0.48) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0.001, 0.001, 0.001);
        } else {
          const localTop = surfaceH * Math.min(1.0, (colI - 0.06) / 0.66);
          const ly = TANK_BASE_Y + 0.12 + b.yFrac * Math.max(0.1, localTop - 0.16);
          dummy.position.set(b.lx, ly, b.lz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(b.sx, b.sy, b.sx);
        }
        dummy.updateMatrix();
        this.iceBubblesMesh.setMatrixAt(i, dummy.matrix);
      }
      this.iceBubblesMesh.instanceMatrix.needsUpdate = true;
    }

    // Sync Chill Rod smooth sculpted frost/ice block thickness with local cold-finger freezing!
    if (sim.chillRodActive) {
      const chillCol = clamp(Math.round(sim.chillXFrac * (sim.nx - 1)), 0, sim.nx - 1);
      const localIce = sim.colIce[chillCol];
      const chillCold = clamp((12.0 - sim.colTemp[chillCol]) / 26.0, 0.0, 1.0);
      const frostAmt = clamp(Math.max(localIce * 1.45, chillCold * 0.78), 0.22, 1.0);
      this.chillIceUniforms.uFrost.value = frostAmt;
      const radScale = 0.62 + frostAmt * 0.46;
      this.chillIceSleeve.scale.set(radScale, 1.0, radScale);
      this.chillIceSleeve.visible = true;
    } else {
      this.chillIceSleeve.visible = false;
    }
  }

  _syncConvectionStreaks(dt, advance) {
    const sim = this.sim;
    const hasLiquid = sim.globalLiquidFrac >= 0.02 && sim.waterSurfaceFrac > 0.05;
    this.streakLines.visible = hasLiquid;
    if (!hasLiquid) return;

    const maxGy = Math.max(2.5, sim.waterSurfaceFrac * (sim.ny - 1) - 0.6);

    let pOut = 0;
    let cOut = 0;

    for (let i = 0; i < N_STREAM_MOTES; i++) {
      const m = this._motes[i];
      if (advance) {
        const vx = sim._sampleBilinear(sim.vx, m.gx, m.gy);
        const vy = sim._sampleBilinear(sim.vy, m.gx, m.gy);
        const sol = sim._sampleBilinear(sim.solid, m.gx, m.gy);
        const spd = Math.hypot(vx, vy);

        m.life += dt;
        const respawn =
          m.life > 3.6 ||
          sol > 0.55 ||
          m.gx < 1.5 ||
          m.gx > sim.nx - 2.5 ||
          m.gy < 0.8 ||
          m.gy > maxGy;
        if (respawn) {
          m.gx = 3 + this._rng() * (sim.nx - 6);
          m.gy = 1.0 + this._rng() * Math.max(1.5, maxGy - 1.4);
          // Bias streamlines gently near z=0 midplane so they align dead-on with the midplane probe arrow!
          m.z = (this._rng() - 0.5) * (TANK_D - 1.25);
          m.life = 0;
          m.head = 0;
          m.count = 0;
        } else if (spd > 0.006) {
          m.gx += vx * dt * 26.0;
          m.gy += vy * dt * 26.0;
          const lx = this._gridToLocalX(m.gx);
          const ly = this._gridToLocalY(m.gy);
          const base = m.head * 3;
          m.hist[base] = lx;
          m.hist[base + 1] = ly;
          m.hist[base + 2] = m.z;
          m.head = (m.head + 1) % MOTE_TRAIL_PTS;
          if (m.count < MOTE_TRAIL_PTS) m.count++;
        }
      }

      const cnt = m.count;
      if (cnt < 2) continue;
      const start = (m.head - cnt + MOTE_TRAIL_PTS) % MOTE_TRAIL_PTS;
      const vyLocal = sim._sampleBilinear(sim.vy, m.gx, m.gy);
      const warmMix = clamp(0.5 + vyLocal * 2.8, 0.0, 1.0);
      const rCol = 0.34 + warmMix * 0.64;
      const gCol = 0.78 - Math.abs(warmMix - 0.5) * 0.14;
      const bCol = 0.94 - warmMix * 0.52;

      for (let k = 0; k < cnt - 1; k++) {
        const i0 = ((start + k) % MOTE_TRAIL_PTS) * 3;
        const i1 = ((start + k + 1) % MOTE_TRAIL_PTS) * 3;
        const x0 = m.hist[i0], y0 = m.hist[i0 + 1], z0 = m.hist[i0 + 2];
        const x1 = m.hist[i1], y1 = m.hist[i1 + 1], z1 = m.hist[i1 + 2];
        if ((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0) > 1.2) continue;
        const f0 = k / (cnt - 1);
        const f1 = (k + 1) / (cnt - 1);

        this._streakPos[pOut++] = x0;
        this._streakPos[pOut++] = y0;
        this._streakPos[pOut++] = z0;
        this._streakCol[cOut++] = rCol * (0.35 + 0.65 * f0);
        this._streakCol[cOut++] = gCol * (0.35 + 0.65 * f0);
        this._streakCol[cOut++] = bCol * (0.35 + 0.65 * f0);

        this._streakPos[pOut++] = x1;
        this._streakPos[pOut++] = y1;
        this._streakPos[pOut++] = z1;
        this._streakCol[cOut++] = rCol * (0.35 + 0.65 * f1);
        this._streakCol[cOut++] = gCol * (0.35 + 0.65 * f1);
        this._streakCol[cOut++] = bCol * (0.35 + 0.65 * f1);
      }
    }

    this.streakLines.geometry.attributes.position.needsUpdate = true;
    this.streakLines.geometry.attributes.color.needsUpdate = true;
    this.streakLines.geometry.setDrawRange(0, pOut / 3);
  }

  _syncBubblesSteamAndRain(dt, advance) {
    const sim = this.sim;
    const dummy = this._dummy;
    const surfaceH = clamp(sim.waterSurfaceFrac * TANK_H, 0.0, TANK_H * 0.72);
    const surfaceY = TANK_BASE_Y + 0.055 + surfaceH;
    const surfaceGy = sim.waterSurfaceFrac * (sim.ny - 1);

    // 1. Fine Sparkling Boiling Micro-Bubble Columns (STRICTLY inside submerged liquid!)
    const hasLiquid = sim.globalLiquidFrac >= 0.02 && surfaceH > 0.14;
    const Tb = sim.boilPoint;
    if (!hasLiquid) {
      this.bubbleMesh.visible = false;
    } else {
      this.bubbleMesh.visible = true;
      for (let i = 0; i < N_BUBBLES; i++) {
        const b = this._bubbles[i];
        const localT = sim._sampleBilinear(sim.T, b.gx, b.gy);
        const localBoil = sim._sampleBilinear(sim.eqVapor, b.gx, b.gy);
        const localSol = sim._sampleBilinear(sim.solid, b.gx, b.gy);
        const boilActivity =
          localSol > 0.25
            ? 0.0
            : clamp((localT - (Tb - 11.0)) / 14.0 + localBoil * 1.45, 0.0, 1.0);

        if (advance) {
          b.gy += dt * (4.0 + b.speed * 7.2) * (0.28 + boilActivity);
          b.wobble += dt * 8.5;
          const curY = this._gridToLocalY(b.gy);
          if (curY >= surfaceY - 0.05 || b.gy >= surfaceGy - 0.4) {
            const spread = sim.lampOn ? 4.8 + sim.flowAngle * 8.5 : sim.nx * 0.45;
            const center = sim.lampOn ? sim.lampXFrac * (sim.nx - 1) : sim.nx * 0.5;
            b.gx = clamp(center + (this._rng() - 0.5) * spread, 2.5, sim.nx - 3.5);
            b.gy = 0.4 + this._rng() * 1.8;
            b.z = (this._rng() - 0.5) * (TANK_D - 0.95);
          }
        }

        const ly = this._gridToLocalY(b.gy);
        if (boilActivity < 0.08 || ly >= surfaceY - 0.04 || ly < TANK_BASE_Y + 0.08) {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0.001, 0.001, 0.001);
        } else {
          const lx = this._gridToLocalX(b.gx) + Math.sin(b.wobble) * 0.04;
          const sc = b.size * (0.55 + boilActivity * 0.72);
          dummy.position.set(lx, ly, b.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(sc, sc, sc);
        }
        dummy.updateMatrix();
        this.bubbleMesh.setMatrixAt(i, dummy.matrix);
      }
      this.bubbleMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Backlit Wispy Volumetric Steam Plumes tightly SEALED inside the glass chamber!
    const steamAmt = clamp(sim.headspaceSteamFrac * 1.25 + sim.globalVaporFrac * 0.85, 0.0, 1.0);
    const lampWorldX = (sim.lampXFrac - 0.5) * (TANK_W - 0.6);
    const lampEff = sim.lampOn ? sim.gridCount / 100.0 : 0.0;
    const innerBoundX = TANK_W * 0.5 - 0.88;

    for (let i = 0; i < N_STEAM; i++) {
      const s = this.steamSprites[i];
      const m = s.mesh;
      if (steamAmt < 0.05) {
        m.visible = false;
        continue;
      }
      m.visible = true;

      const minY = Math.max(TANK_BASE_Y + 0.45, surfaceY + 0.28);
      const maxY = TANK_TOP_Y - 0.58;
      if (advance) {
        const gx = this._localToGridX(m.position.x);
        const gy = this._localToGridY(m.position.y);
        const vx = sim._sampleBilinear(sim.vx, gx, gy);
        const vy = sim._sampleBilinear(sim.vy, gx, gy);
        s.phase += dt * 1.45;
        s.rotZ += s.rotSpeed * dt;
        m.position.x += (vx * 2.0 + Math.sin(s.phase) * 0.18) * dt;
        m.position.y += (s.vy * 0.62 + vy * 1.40) * dt;
        if (m.position.y > maxY || m.position.y < minY - 0.25) {
          m.position.y = minY + this._rng() * Math.max(0.22, (maxY - minY) * 0.25);
          const spread = 2.4 + steamAmt * 3.4;
          m.position.x = clamp(
            lampWorldX + (this._rng() - 0.5) * spread,
            -innerBoundX,
            innerBoundX
          );
        }
        m.position.x = clamp(m.position.x, -innerBoundX, innerBoundX);
      } else {
        m.position.y = clamp(m.position.y, minY, maxY);
        m.position.x = clamp(m.position.x, -innerBoundX, innerBoundX);
      }

      m.quaternion.copy(this.camera.quaternion);
      m.rotateZ(s.rotZ);

      const heightNorm = clamp((m.position.y - minY) / Math.max(0.35, maxY - minY), 0.0, 1.0);
      // Gently contract wisps approaching side walls so ZERO puffs poke past the glass corners!
      const wallClear = clamp(1.0 - Math.abs(m.position.x) / (TANK_W * 0.5), 0.18, 1.0);
      const sc = s.baseScale * (0.68 + heightNorm * 0.48) * (0.68 + steamAmt * 0.42) * Math.min(1.0, wallClear * 1.65);
      m.scale.set(sc, sc * 0.85, 1);

      const nearLamp = Math.exp(-Math.pow(m.position.x - lampWorldX, 2) * 0.35) * lampEff;
      m.material.color.setRGB(
        0.96 + nearLamp * 0.04,
        0.96 - nearLamp * 0.04,
        0.98 - nearLamp * 0.14
      );
      const envFade = Math.sin(clamp(heightNorm, 0.04, 0.96) * Math.PI);
      m.material.opacity = steamAmt * (0.18 + envFade * 0.28) * Math.min(1.0, wallClear * 2.2);
    }

    // Inner-lid condensation mist haze
    this.lidCondMat.opacity = clamp(steamAmt * 0.42 + sim.condensationRate * 0.35, 0.0, 0.62);

    // 3. Reversible Condensation Droplets & Rain falling back into the pool!
    const condRate = sim.condensationRate;
    for (let i = 0; i < N_RAIN; i++) {
      const d = this._rainDrops[i];
      if (condRate < 0.05) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        if (advance) {
          d.y -= d.vy * dt * (0.65 + condRate * 0.75);
          if (d.y < surfaceY - 0.02) {
            d.y = TANK_TOP_Y - 0.10 - this._rng() * 0.35;
            if (sim.chillRodActive && i % 3 === 0) {
              d.x = (sim.chillXFrac - 0.5) * (TANK_W - 0.6) + (this._rng() - 0.5) * 0.9;
            } else {
              d.x = (this._rng() - 0.5) * (TANK_W - 0.6);
            }
            d.z = (this._rng() - 0.5) * (TANK_D - 0.6);
          }
        }
        const sc = 0.72 + condRate * 0.52;
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, sc);
      }
      dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
  }

  _syncInstruments(dt = 0.016, advance = false) {
    const sim = this.sim;

    // 1. Tank physical shake horizontal displacement
    this.tankGroup.position.x = sim.tankShakeX * 0.22;

    // 2. Heat Lamp position, filament glow, soft volumetric scatter & warm floor hotspot!
    const lampX = (sim.lampXFrac - 0.5) * (TANK_W - 0.6);
    this.lampGroup.position.x = lampX;
    const lampEff = sim.lampOn ? sim.gridCount / 100.0 : 0.0;
    this.lampBulbMat.emissiveIntensity = lampEff * 2.8;
    this.lampBulbMat.color.setHex(lampEff > 0.02 ? 0xffcb8c : 0x3f342e);
    this.lampBeam.visible = lampEff > 0.01;
    this.lampBeamUniforms.uOpacity.value = lampEff * 0.24;
    const beamScaleX = 0.56 + sim.flowAngle * 0.78;
    this.lampBeam.scale.set(beamScaleX, 1.0, 0.58);

    // Radiant floor hotspot directly below the active Heat Lamp (zero glow when fully frozen & lamp off!)
    this.floorGlowMesh.position.x = lampX;
    this.floorGlowMesh.scale.set(0.65 + sim.flowAngle * 0.75, 0.85, 1.0);
    this.floorGlowMat.opacity = lampEff * (0.28 + (1.0 - sim.globalIceFrac) * 0.48);

    this.lampPointLight.position.set(lampX + this.tankGroup.position.x, TANK_TOP_Y + 0.55, 0.25);
    this.lampPointLight.intensity = lampEff * 4.8;

    // 3. Copper Chill Rod visibility & horizontal position
    this.chillGroup.visible = Boolean(sim.chillRodActive);
    this.chillGroup.position.x = (sim.chillXFrac - 0.5) * (TANK_W - 0.6);

    // 4. Analog Pressure Gauge Needle
    const pNorm = clamp((sim.stiffness - 0.4) / 2.1, 0, 1);
    this.gaugeNeedlePivot.rotation.z = (0.5 - pNorm) * 2.35;

    // 5. Optical Microscope Probe on exact tank midplane (z = 0, zero parallax against streamlines!)
    const px = this._gridToLocalX(this.probeGx);
    const py = this._gridToLocalY(this.probeGy);
    this.probeGroup.position.set(px, py, 0.0);
    this.probeHalo.quaternion.copy(this.camera.quaternion);

    // Drive live 3D Velocity Vector Arrow & Rotating Vorticity Spin Ring directly from probe flow!
    const meta = sim.samplePhaseMeta(this.probeGx, this.probeGy);
    const vx = meta.localVx || 0.0;
    const vy = meta.localVy || 0.0;
    const curl = meta.localCurl || 0.0;
    const speed = Math.hypot(vx, vy);

    // Smooth velocity arrow orientation & non-distorting shaft length
    const targetLen = speed > 0.015 ? clamp((speed / 0.30) * 0.54, 0.14, 0.68) : 0.0;
    this._probeArrowLen += (targetLen - this._probeArrowLen) * (advance ? 0.30 : 1.0);

    if (this._probeArrowLen > 0.04) {
      this.probeArrowPivot.visible = true;
      // Arrow geometry points along +Y, so angle 0 = up (+Y), -PI/2 = right (+X), +PI/2 = left (-X)
      const targetAng = Math.atan2(vy, vx) - Math.PI * 0.5;
      let dAng = targetAng - this._probeArrowAngle;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      this._probeArrowAngle += dAng * (advance ? 0.32 : 1.0);
      this.probeArrowPivot.rotation.z = this._probeArrowAngle;

      const shaftLen = Math.max(0.06, this._probeArrowLen - 0.14);
      this.probeArrowShaft.scale.set(1.0, shaftLen, 1.0);
      this.probeArrowHead.position.y = 0.06 + shaftLen;

      // Color-code arrow smoothly by signed vertical component (amber ↑ / pearl → / cyan ↓)
      const vySign = clamp(vy / (speed + 1e-4), -1.0, 1.0);
      if (vySign >= 0) {
        this.probeArrowMat.color.setRGB(
          0.92 + vySign * 0.08,
          0.96 - vySign * 0.26,
          0.99 - vySign * 0.63
        );
      } else {
        const dn = -vySign;
        this.probeArrowMat.color.setRGB(
          0.92 - dn * 0.56,
          0.96 - dn * 0.12,
          0.99
        );
      }
      this.probeArrowMat.opacity = clamp(this._probeArrowLen * 4.5, 0.35, 0.96);
    } else {
      this.probeArrowPivot.visible = false;
    }

    // Rotate brass vorticity spin arcs at exact local curl ω (negative = clockwise, positive = CCW!)
    if (advance) {
      this._probeSpinAngle += curl * dt * 36.0;
    }
    this.probeSpinRing.rotation.z = this._probeSpinAngle;
    const curlVis = clamp((Math.abs(curl) - 0.008) * 26.0, 0.0, 0.90);
    this.probeSpinRing.visible = curlVis > 0.03;
    this.probeSpinMat.opacity = curlVis;

    // 6. Water shader uniforms
    this.waterUniforms.uTime.value = this.time;
    this.waterUniforms.uSlosh.value = sim.sloshAmp;
    this.waterUniforms.uWaterHeight.value = clamp(sim.waterSurfaceFrac * TANK_H, 0.02, TANK_H * 0.72);
    this.waterUniforms.uBoil.value = clamp(sim.globalVaporFrac * 1.9, 0.0, 1.0);
    this.waterUniforms.uSalt.value = clamp(sim.rudderSize / 100.0, 0, 1);
    this.waterUniforms.uLampX.value = sim.lampXFrac;
    this.waterUniforms.uLampEff.value = lampEff;

    // 7. Bench caustic subtle tinting (crisp icy cyan when frozen, aqua-amber when heated)
    this.benchCaustic.material.opacity = 0.42 + sim.globalIceFrac * 0.26 + lampEff * 0.14;

    // 8. Update SVG optical leader line connecting circular Microscope Loupe -> 3D Probe!
    if (this.loupe) {
      this.probeGroup.getWorldPosition(this._projVec);
      this._projVec.project(this.camera);
      const rect = this.renderer.domElement.getBoundingClientRect();
      const sx = (this._projVec.x * 0.5 + 0.5) * rect.width;
      const sy = (-this._projVec.y * 0.5 + 0.5) * rect.height;
      this.loupe.updateLeaderLine(sx, sy);
    }
  }

  setProbeGridPos(gx, gy) {
    this.probeGx = clamp(gx, 2, this.sim.nx - 3);
    this.probeGy = clamp(gy, 1.5, this.sim.ny - 2.5);
    this._syncInstruments(0.016, false);
    this.markDirty();
  }

  syncRockFromSim() {
    this._updateFieldTextures();
    this._syncIceAndWater();
    this._syncInstruments(0.016, false);
    if (this.loupe) {
      this.loupe.update(0.016, this.sim.samplePhaseMeta(this.probeGx, this.probeGy), true);
    }
    this.markDirty();
  }

  triggerRippleVisual() {
    const geo = new THREE.PlaneGeometry(1.1, 1.1);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0x76d6f6,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, TANK_BASE_Y + TANK_H * 0.45, TANK_D * 0.56);
    mesh.renderOrder = 12;
    this.tankGroup.add(mesh);
    this.pulseRings.push({ mesh, age: 0 });
    this.markDirty();
  }

  _updatePulseRings(dt) {
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      const p = this.pulseRings[i];
      p.age += dt;
      const t = p.age / 0.78;
      if (t >= 1.0) {
        this.tankGroup.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.pulseRings.splice(i, 1);
      } else {
        const s = 1.0 + t * 5.2;
        p.mesh.scale.set(s, s, 1);
        p.mesh.material.opacity = (1.0 - t) * (1.0 - t) * 0.80;
      }
    }
  }

  markDirty() {
    this._needsRender = true;
    if (this.renderer && this.renderer.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  primeStreamlines(steps = 12) {
    for (const m of this._motes) {
      m.head = 0;
      m.count = 0;
      m.life = this._rng() * 1.5;
    }
    for (let k = 0; k < steps; k++) {
      this._syncConvectionStreaks(0.032, true);
    }
    this._updateFieldTextures();
    this._syncIceAndWater();
    this._syncBubblesSteamAndRain(0.016, false);
    this._syncInstruments(0.016, false);
    if (this.loupe) {
      this.loupe.update(0.016, this.sim.samplePhaseMeta(this.probeGx, this.probeGy), false);
    }
    this.markDirty();
  }

  resize() {
    if (this._disposed) return;
    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this._syncInstruments(0.016, false);
    this.markDirty();
  }

  render(dt, isPaused) {
    if (this._disposed) return;
    this.controls.update();

    if (isPaused) {
      if (this.pulseRings.length > 0) {
        this._updatePulseRings(dt);
        this._needsRender = true;
      }
      if (!this._needsRender) return;
      this._needsRender = false;
      this._syncInstruments(0.016, false);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this._frameCount++;
    this._updateFieldTextures();
    this._syncIceAndWater();
    this._syncConvectionStreaks(dt, true);
    this._syncBubblesSteamAndRain(dt, true);
    this._syncInstruments(dt, true);
    this._updatePulseRings(dt);

    if (this.loupe) {
      this.loupe.update(dt, this.sim.samplePhaseMeta(this.probeGx, this.probeGy), false);
    }

    if ((this._frameCount & 1) === 0) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    const dom = this.renderer?.domElement;
    if (dom) {
      if (this._onPointerDown) dom.removeEventListener('pointerdown', this._onPointerDown, { capture: true });
      if (this._onPointerMove) dom.removeEventListener('pointermove', this._onPointerMove);
    }
    if (this._onEndDrag) {
      window.removeEventListener('pointerup', this._onEndDrag);
      window.removeEventListener('pointercancel', this._onEndDrag);
    }

    if (this.loupe) {
      this.loupe.dispose();
      this.loupe = null;
    }

    this.container.classList.remove('is-grabbing', 'is-probe-hover');
    if (this.controls) this.controls.dispose();

    if (this.scene) {
      this.scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }

    if (this.fieldTex) this.fieldTex.dispose();
    if (this.colIceTex) this.colIceTex.dispose();
    for (const tex of this._textures) tex.dispose();
    this._textures.length = 0;

    if (this.renderer) {
      this.renderer.dispose();
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
  }
}
