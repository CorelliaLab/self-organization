import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MicroscopeLoupe } from './microscopeLoupe.js';

// Art-Directed Sunlit Laboratory Glass Thermal Chamber — Phase Change (Ice <-> Water <-> Steam)
// ---------------------------------------------------------------------------------------------
// Visual Storytelling:
// - Bright sunlit Nordic-scientific glass laboratory (cool ivory architectural backdrop + oiled
//   dark charcoal-slate physics bench) casting crisp soft shadows beneath a museum-grade sealed
//   borosilicate glass thermal chamber.
// - Strictly mass-conserving 3-phase interior:
//     * Gleaming hexagonal faceted crystalline ice blocks (melt & re-freeze spatially from the grid)
//     * Crystal-clear sloshing liquid water with custom GLSL thermal-plume shading & convection streaks
//     * Shimmering rising nucleation bubbles, swirling volumetric upper-chamber steam eddies,
//       and glistening reversible condensation rain droplets trickling down cool glass & Chill Rod!
// - Three directly draggable 3D laboratory instruments:
//     1. Toggleable, draggable overhead Infrared Heat Lamp on a machined brass gantry rail
//     2. Insertable, draggable Cryogenic Copper Chill Rod (saps heat locally!)
//     3. Draggable Optical Microscope Probe linked via a subtle SVG sightline to the floating
//        circular brass-rimmed Molecular Microscope Loupe (showing real-time 104.5° H2O + NaCl)!
// - Physical "Shake" button jolts the entire glass tank horizontally and excites dramatic liquid slosh!

const TANK_W = 7.4;
const TANK_H = 4.6;
const TANK_D = 2.6;
const TANK_BASE_Y = -2.0;
const TANK_TOP_Y = TANK_BASE_Y + TANK_H; // +2.6
const BENCH_Y = -2.30;

const N_STREAM_MOTES = 190;
const MOTE_TRAIL_PTS = 11;
const N_BUBBLES = 120;
const N_STEAM = 84;
const N_RAIN = 64;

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

export class PhaseChangeScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.onProbeMove = callbacks.onProbeMove || (() => {});
    this.onRockMove = callbacks.onRockMove || (() => {});
    this.onFirstInteract = callbacks.onFirstInteract || (() => {});

    this.probeGx = sim.nx * 0.44;
    this.probeGy = sim.ny * 0.50;

    this.time = 0;
    this.hasInteracted = false;
    this._disposed = false;
    this._needsRender = true;
    this._frameCount = 0;
    this._textures = [];
    this.pulseRings = [];
    this._rng = mulberry32(2027);

    // Drag interaction state (probe, lamp, chillRod)
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.dragHit = new THREE.Vector3();
    this.dragTarget = null; // 'probe' | 'lamp' | 'chill' | null
    this.hoverTarget = null;

    // Live 2D simulation DataTexture (R=tempNorm, G=solid, B=vapor, A=speed)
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

    // Reusable scratch vectors
    this._projVec = new THREE.Vector3();
    this._dummy = new THREE.Object3D();
    this._colTmp = new THREE.Color();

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

    // Create floating circular brass-rimmed Molecular Microscope Loupe in parent viewport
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
    return TANK_BASE_Y + 0.12 + (gy / (this.sim.ny - 1)) * (TANK_H - 0.24);
  }

  _localToGridX(lx) {
    return clamp((lx / (TANK_W - 0.24) + 0.5) * (this.sim.nx - 1), 2, this.sim.nx - 3);
  }

  _localToGridY(ly) {
    return clamp(((ly - (TANK_BASE_Y + 0.12)) / (TANK_H - 0.24)) * (this.sim.ny - 1), 2, this.sim.ny - 3);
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
    g.addColorStop(0.76, 'rgba(52,162,202,0.95)');
    g.addColorStop(0.90, 'rgba(218,136,64,0.48)');
    g.addColorStop(1.0, 'rgba(52,162,202,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softRingTex;
  }

  _getSoftMistTexture() {
    if (this._softMistTex) return this._softMistTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255, 252, 248, 0.85)');
    g.addColorStop(0.45, 'rgba(244, 248, 252, 0.42)');
    g.addColorStop(0.78, 'rgba(232, 240, 248, 0.12)');
    g.addColorStop(1.0, 'rgba(232, 240, 248, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softMistTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softMistTex;
  }

  _buildStudioWallTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    // Crisp airy Nordic laboratory limestone-ivory architectural backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#e3eaef');
    grad.addColorStop(0.55, '#edf1f4');
    grad.addColorStop(1.0, '#d8e0e6');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle soft sunlit window glow from upper left
    const sun = ctx.createRadialGradient(w * 0.26, h * 0.20, 20, w * 0.34, h * 0.35, w * 0.56);
    sun.addColorStop(0.0, 'rgba(255, 252, 242, 0.65)');
    sun.addColorStop(0.55, 'rgba(246, 250, 255, 0.20)');
    sun.addColorStop(1.0, 'rgba(246, 250, 255, 0.0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // Subtle brushed architectural wainscot horizon line
    ctx.fillStyle = 'rgba(110, 132, 148, 0.12)';
    ctx.fillRect(0, h * 0.72, w, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.fillRect(0, h * 0.72 + 3, w, 2);

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildSlateBenchTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    // Oiled architectural dark charcoal-slate laboratory benchtop
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#445059');
    bg.addColorStop(0.5, '#3b464f');
    bg.addColorStop(1, '#2f3941');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Fine mineral slate micro-grain
    const rng = mulberry32(9911);
    for (let i = 0; i < 600; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const rw = 16 + rng() * 90;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(12,18,24,0.04)';
      ctx.fillRect(x, y, rw, 1.5);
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
    this.scene.background = new THREE.Color(0xe5ecf0);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.25, 120);
    // Framed cleanly in the spacious open center stage clear of BOTH Microscope Loupe & right analytics rail!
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
    this.renderer.toneMappingExposure = 1.04;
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
    const hemi = new THREE.HemisphereLight(0xf6fbff, 0x8e9aa3, 0.96);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e6, 2.05);
    sun.position.set(-6.5, 11.5, 8.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2.0;
    sun.shadow.camera.far = 28.0;
    sun.shadow.camera.left = -8.5;
    sun.shadow.camera.right = 8.5;
    sun.shadow.camera.top = 7.5;
    sun.shadow.camera.bottom = -5.5;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const coolRim = new THREE.DirectionalLight(0xc2e2f8, 0.72);
    coolRim.position.set(8.0, 5.0, -7.0);
    this.scene.add(coolRim);

    // Local infrared warm point light attached dynamically to the Heat Lamp
    this.lampPointLight = new THREE.PointLight(0xff8e42, 0.0, 9.5, 1.4);
    this.scene.add(this.lampPointLight);

    // Architectural studio back wall
    const wallGeo = new THREE.PlaneGeometry(46, 24);
    const wallMat = new THREE.MeshStandardMaterial({
      map: this._buildStudioWallTexture(),
      roughness: 0.94,
      metalness: 0.0,
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.set(0.5, 2.2, -6.4);
    wall.receiveShadow = true;
    this.scene.add(wall);

    // Oiled charcoal-slate laboratory benchtop + solid oak front fascia extending cleanly to bottom edge
    const benchGeo = new THREE.BoxGeometry(28.0, 0.36, 11.0);
    const benchMat = new THREE.MeshStandardMaterial({
      map: this._buildSlateBenchTexture(),
      roughness: 0.72,
      metalness: 0.08,
    });
    const bench = new THREE.Mesh(benchGeo, benchMat);
    bench.position.set(0.5, BENCH_Y - 0.18, -0.8);
    bench.receiveShadow = true;
    this.scene.add(bench);

    const trimGeo = new THREE.BoxGeometry(28.0, 0.28, 0.22);
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x9b724d,
      roughness: 0.52,
      metalness: 0.05,
    });
    const trim = new THREE.Mesh(trimGeo, trimMat);
    trim.position.set(0.5, BENCH_Y - 0.18, 4.74);
    this.scene.add(trim);

    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(28.0, 3.2, 0.30),
      new THREE.MeshStandardMaterial({ color: 0x2c363e, roughness: 0.85, metalness: 0.06 })
    );
    apron.position.set(0.5, BENCH_Y - 1.90, 4.55);
    this.scene.add(apron);
  }

  _initGlassChamber() {
    // Everything physically mounted on the glass thermal chamber lives in tankGroup (shakes on "Shake"!)
    this.tankGroup = new THREE.Group();
    this.scene.add(this.tankGroup);

    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x2d3740,
      roughness: 0.36,
      metalness: 0.76,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc59a54,
      roughness: 0.28,
      metalness: 0.82,
    });

    // Machined dark-titanium laboratory base plinth + 4 rubber isolator feet
    const basePlinth = new THREE.Mesh(
      new THREE.BoxGeometry(TANK_W + 0.44, 0.28, TANK_D + 0.44),
      metalMat
    );
    basePlinth.position.set(0, TANK_BASE_Y - 0.14, 0);
    basePlinth.castShadow = true;
    basePlinth.receiveShadow = true;
    this.tankGroup.add(basePlinth);

    const footGeo = new THREE.CylinderGeometry(0.20, 0.24, 0.12, 16);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const foot = new THREE.Mesh(footGeo, metalMat);
        foot.position.set(sx * (TANK_W * 0.45), BENCH_Y + 0.06, sz * (TANK_D * 0.42));
        this.tankGroup.add(foot);
      }
    }

    // Subtle glowing ceramic thermal baseplate inside floor (warms visually under Heat Lamp!)
    const floorPlate = new THREE.Mesh(
      new THREE.BoxGeometry(TANK_W - 0.10, 0.06, TANK_D - 0.10),
      new THREE.MeshStandardMaterial({ color: 0x3b4852, roughness: 0.42, metalness: 0.35 })
    );
    floorPlate.position.set(0, TANK_BASE_Y + 0.03, 0);
    this.tankGroup.add(floorPlate);

    // 4 slender brushed-titanium corner stanchions + brass top/bottom collar rings
    const pillarGeo = new THREE.CylinderGeometry(0.055, 0.055, TANK_H + 0.16, 12);
    const collarGeo = new THREE.CylinderGeometry(0.082, 0.082, 0.12, 14);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (TANK_W * 0.5 + 0.04);
        const pz = sz * (TANK_D * 0.5 + 0.04);
        const pillar = new THREE.Mesh(pillarGeo, metalMat);
        pillar.position.set(px, TANK_BASE_Y + TANK_H * 0.5, pz);
        pillar.castShadow = true;
        this.tankGroup.add(pillar);

        const cBot = new THREE.Mesh(collarGeo, brassMat);
        cBot.position.set(px, TANK_BASE_Y + 0.05, pz);
        this.tankGroup.add(cBot);

        const cTop = new THREE.Mesh(collarGeo, brassMat);
        cTop.position.set(px, TANK_TOP_Y + 0.04, pz);
        this.tankGroup.add(cTop);
      }
    }

    // Sealed chamber top rim frame (borosilicate glass lid keeps steam 100% conserved & reversible!)
    const rimBarX = new THREE.BoxGeometry(TANK_W + 0.26, 0.11, 0.12);
    const rimBarZ = new THREE.BoxGeometry(0.12, 0.11, TANK_D + 0.26);
    for (const sz of [-1, 1]) {
      const b = new THREE.Mesh(rimBarX, metalMat);
      b.position.set(0, TANK_TOP_Y + 0.06, sz * (TANK_D * 0.5 + 0.04));
      this.tankGroup.add(b);
    }
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(rimBarZ, metalMat);
      b.position.set(sx * (TANK_W * 0.5 + 0.04), TANK_TOP_Y + 0.06, 0);
      this.tankGroup.add(b);
    }

    // Overhead brushed-brass horizontal gantry rail carrying the draggable Heat Lamp & Chill Rod
    const railPostGeo = new THREE.CylinderGeometry(0.042, 0.048, 1.38, 12);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(railPostGeo, brassMat);
      post.position.set(sx * (TANK_W * 0.5 + 0.04), TANK_TOP_Y + 0.74, 0);
      this.tankGroup.add(post);
    }
    const topRail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, TANK_W + 0.34, 14),
      brassMat
    );
    topRail.rotation.z = Math.PI * 0.5;
    topRail.position.set(0, TANK_TOP_Y + 1.38, 0);
    this.tankGroup.add(topRail);

    // Compact analog brass pressure gauge mounted on the right corner of the sealed chamber!
    const gaugeGroup = new THREE.Group();
    gaugeGroup.position.set(TANK_W * 0.5 + 0.34, TANK_TOP_Y - 0.18, 0.0);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.42, 10), brassMat);
    stem.rotation.z = Math.PI * 0.5;
    stem.position.x = -0.18;
    gaugeGroup.add(stem);
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 24), brassMat);
    bezel.rotation.x = Math.PI * 0.5;
    gaugeGroup.add(bezel);
    const dial = new THREE.Mesh(
      new THREE.CircleGeometry(0.23, 24),
      new THREE.MeshBasicMaterial({ color: 0xf9f6ee })
    );
    dial.position.z = 0.065;
    gaugeGroup.add(dial);
    this.gaugeNeedle = new THREE.Mesh(
      new THREE.BoxGeometry(0.024, 0.18, 0.01),
      new THREE.MeshBasicMaterial({ color: 0xc2482c })
    );
    this.gaugeNeedle.position.set(0, 0.05, 0.072);
    this.gaugeNeedlePivot = new THREE.Group();
    this.gaugeNeedlePivot.add(this.gaugeNeedle);
    gaugeGroup.add(this.gaugeNeedlePivot);
    this.tankGroup.add(gaugeGroup);

    // Crystal-clear Borosilicate Glass Walls + Crisp Refractive Edge Outline
    const glassGeo = new THREE.BoxGeometry(TANK_W, TANK_H, TANK_D);
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xeaf6fc,
      transparent: true,
      opacity: 0.13,
      roughness: 0.06,
      metalness: 0.02,
      reflectivity: 0.85,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const glassBox = new THREE.Mesh(glassGeo, glassMat);
    glassBox.position.set(0, TANK_BASE_Y + TANK_H * 0.5, 0);
    glassBox.renderOrder = 8;
    this.tankGroup.add(glassBox);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(glassGeo),
      new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.46,
      })
    );
    edges.position.copy(glassBox.position);
    edges.renderOrder = 9;
    this.tankGroup.add(edges);
  }

  _initWaterAndIce() {
    // 1. Living Thermal Liquid Water Body (custom shader reading real 2D Enthalpy/Temp/Phase fieldTex!)
    const waterW = TANK_W - 0.16;
    const waterH = TANK_H * 0.64; // 100% liquid fills lower ~64% of sealed chamber, leaving headspace for steam!
    const waterD = TANK_D - 0.16;
    this._maxWaterH = waterH;

    this.waterUniforms = {
      uFieldTex: { value: this.fieldTex },
      uTime: { value: 0 },
      uSlosh: { value: 0 },
      uWaterLevel: { value: 1.0 },
      uSalt: { value: 0.0 },
    };

    const waterGeo = new THREE.BoxGeometry(waterW, waterH, waterD, 40, 14, 10);
    // Shift origin so bottom sits cleanly at y = 0 (scales upward from tank floor!)
    waterGeo.translate(0, waterH * 0.5, 0);

    const waterMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.waterUniforms,
      vertexShader: `
        uniform float uTime;
        uniform float uSlosh;
        uniform float uWaterLevel;
        varying vec2 vFieldUV;
        varying vec3 vNormalW;
        varying float vTopMask;
        varying float vDepthNorm;

        void main() {
          vec3 p = position;
          float hNorm = clamp(p.y / ${waterH.toFixed(3)}, 0.0, 1.0);
          float xNorm = clamp(p.x / ${waterW.toFixed(3)} + 0.5, 0.0, 1.0);

          // Scale liquid volume smoothly with conserved non-vapor water fraction!
          float curH = max(0.02, uWaterLevel);
          p.y *= curH;

          // Real sloshing standing wave + thermal surface ripples along the free surface
          float sloshWave = (xNorm - 0.5) * uSlosh * 0.52 + sin(xNorm * 6.28318 + uTime * 3.8) * abs(uSlosh) * 0.08;
          float ripple = sin(p.x * 2.6 + uTime * 2.4) * cos(p.z * 2.2 - uTime * 1.9) * 0.026 * curH;
          p.y += (sloshWave + ripple) * hNorm * hNorm;

          vFieldUV = vec2(xNorm, hNorm * 0.85);
          vTopMask = smoothstep(0.92, 1.0, hNorm);
          vDepthNorm = hNorm;
          vNormalW = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uFieldTex;
        uniform float uSalt;
        varying vec2 vFieldUV;
        varying vec3 vNormalW;
        varying float vTopMask;
        varying float vDepthNorm;

        void main() {
          vec4 field = texture2D(uFieldTex, vFieldUV);
          float tempN = field.r;    // 0 = -20°C .. 1 = +130°C
          float solidF = field.g;   // 1 = crystalline ice
          float vaporF = field.b;   // 1 = steam

          // Crystal-clear sapphire-aqua cool water -> luminous warm coral-amber in buoyant heated plumes!
          vec3 colCold   = vec3(0.24, 0.62, 0.80);
          vec3 colMid    = vec3(0.15, 0.54, 0.68);
          vec3 colWarm   = vec3(0.84, 0.48, 0.28);
          vec3 colIce    = vec3(0.74, 0.90, 0.98);

          vec3 col = mix(colCold, colMid, smoothstep(0.14, 0.42, tempN));
          col = mix(col, colWarm, smoothstep(0.46, 0.82, tempN) * 0.72);
          // Subtle pale mineral tint when high salt concentration is dissolved
          col = mix(col, vec3(0.42, 0.72, 0.76), uSalt * 0.16);
          col = mix(col, colIce, solidF * 0.82);

          // Crisp sunlit meniscus highlight along the free top water surface
          float rim = pow(1.0 - abs(vNormalW.z), 2.0);
          col += vec3(0.42, 0.62, 0.72) * vTopMask * 0.34;
          col += vec3(0.55, 0.78, 0.90) * rim * 0.20;

          // Liquid fades cleanly where water has boiled completely into vapor
          float baseAlpha = mix(0.44, 0.62, solidF) + vTopMask * 0.18;
          float alpha = baseAlpha * (1.0 - smoothstep(0.55, 0.98, vaporF));
          if (alpha < 0.02) discard;

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.set(0, TANK_BASE_Y + 0.06, 0);
    this.waterMesh.renderOrder = 3;
    this.tankGroup.add(this.waterMesh);

    // 2. Sculpted Faceted Glacier-Cyan Ice Crystal Shards (InstancedMesh driven by sim.solid[idx]!)
    this._iceCols = 22;
    this._iceRows = 9;
    this._iceLayers = 2;
    const totalIce = this._iceCols * this._iceRows * this._iceLayers;

    const crystalGeo = new THREE.OctahedronGeometry(0.24, 0);
    crystalGeo.scale(0.95, 1.32, 0.92);
    const crystalMat = new THREE.MeshPhysicalMaterial({
      color: 0xc2ecff,
      emissive: 0x3ea8df,
      emissiveIntensity: 0.24,
      roughness: 0.10,
      metalness: 0.04,
      transparent: true,
      opacity: 0.74,
      flatShading: true,
    });
    this.iceMesh = new THREE.InstancedMesh(crystalGeo, crystalMat, totalIce);
    this.iceMesh.renderOrder = 4;

    // Pre-generate deterministic crystal micro-offsets & tilts for authentic sparkling glacier facets
    const rng = mulberry32(6012);
    this._iceMeta = [];
    for (let k = 0; k < this._iceLayers; k++) {
      for (let r = 0; r < this._iceRows; r++) {
        for (let c = 0; c < this._iceCols; c++) {
          this._iceMeta.push({
            gx: ((c + 0.5) / this._iceCols) * (this.sim.nx - 1),
            gy: ((r + 0.5) / this._iceRows) * (this.sim.ny * 0.66),
            lx: ((c + 0.5) / this._iceCols - 0.5) * (waterW - 0.18) + (rng() - 0.5) * 0.06,
            ly: TANK_BASE_Y + 0.22 + ((r + 0.5) / this._iceRows) * (waterH - 0.24) + (rng() - 0.5) * 0.05,
            lz: (k === 0 ? -0.52 : 0.52) + (rng() - 0.5) * 0.36,
            rx: (rng() - 0.5) * 0.48,
            ry: rng() * Math.PI * 2,
            rz: (rng() - 0.5) * 0.48,
            sx: 0.92 + rng() * 0.45,
            sy: 0.95 + rng() * 0.48,
          });
        }
      }
    }
    this.tankGroup.add(this.iceMesh);
  }

  _initConvectionStreaks() {
    // 190 silky advected thermal convection ribbons revealing single rolls, double eddies & boiling churn!
    this._motes = [];
    for (let i = 0; i < N_STREAM_MOTES; i++) {
      const gx = 3 + this._rng() * (this.sim.nx - 6);
      const gy = 2 + this._rng() * (this.sim.ny * 0.64);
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
      opacity: 0.84,
      depthWrite: false,
    });
    this.streakLines = new THREE.LineSegments(geo, mat);
    this.streakLines.frustumCulled = false;
    this.streakLines.renderOrder = 5;
    this.tankGroup.add(this.streakLines);
  }

  _initBubblesSteamAndRain() {
    // 1. Shimmering Boiling Nucleation Bubbles
    const bubGeo = new THREE.SphereGeometry(0.055, 10, 8);
    const bubMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xaad8ee,
      emissiveIntensity: 0.35,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.78,
    });
    this.bubbleMesh = new THREE.InstancedMesh(bubGeo, bubMat, N_BUBBLES);
    this.bubbleMesh.renderOrder = 6;
    this._bubbles = [];
    for (let i = 0; i < N_BUBBLES; i++) {
      this._bubbles.push({
        gx: 4 + this._rng() * (this.sim.nx - 8),
        gy: 1 + this._rng() * 14,
        z: (this._rng() - 0.5) * (TANK_D - 0.55),
        speed: 0.7 + this._rng() * 0.9,
        size: 0.65 + this._rng() * 0.85,
        wobble: this._rng() * Math.PI * 2,
      });
    }
    this.tankGroup.add(this.bubbleMesh);

    // 2. Swirling Volumetric Steam Plumes (fill upper sealed headspace as water boils!)
    const steamGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const steamMat = new THREE.MeshBasicMaterial({
      map: this._getSoftMistTexture(),
      color: 0xfff8f2,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.steamSprites = [];
    this.steamGroup = new THREE.Group();
    for (let i = 0; i < N_STEAM; i++) {
      const m = new THREE.Mesh(steamGeo, steamMat.clone());
      m.renderOrder = 7;
      const sx = (this._rng() - 0.5) * (TANK_W - 0.9);
      const sy = TANK_BASE_Y + TANK_H * (0.45 + this._rng() * 0.48);
      const sz = (this._rng() - 0.5) * (TANK_D - 0.75);
      m.position.set(sx, sy, sz);
      this.steamGroup.add(m);
      this.steamSprites.push({
        mesh: m,
        baseScale: 0.75 + this._rng() * 0.95,
        phase: this._rng() * Math.PI * 2,
        vx: (this._rng() - 0.5) * 0.5,
        vy: 0.35 + this._rng() * 0.55,
      });
    }
    this.tankGroup.add(this.steamGroup);

    // 3. Reversible Condensation Droplets & Rain (trickle down from cool ceiling & Chill Rod!)
    const dropGeo = new THREE.SphereGeometry(0.036, 8, 6);
    dropGeo.scale(0.85, 1.55, 0.85);
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0xbce6ff,
      emissive: 0x5aaad4,
      emissiveIntensity: 0.25,
      roughness: 0.12,
      transparent: true,
      opacity: 0.85,
    });
    this.rainMesh = new THREE.InstancedMesh(dropGeo, dropMat, N_RAIN);
    this.rainMesh.renderOrder = 6;
    this._rainDrops = [];
    for (let i = 0; i < N_RAIN; i++) {
      this._rainDrops.push({
        x: (this._rng() - 0.5) * (TANK_W - 0.6),
        y: TANK_TOP_Y - 0.12 - this._rng() * 2.2,
        z: (this._rng() - 0.5) * (TANK_D - 0.6),
        vy: 1.8 + this._rng() * 1.4,
      });
    }
    this.tankGroup.add(this.rainMesh);
  }

  _initHeatLamp() {
    this.lampGroup = new THREE.Group();
    this.lampGroup.position.set(0, TANK_TOP_Y + 1.38, 0);

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc89c52,
      roughness: 0.26,
      metalness: 0.84,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x353c42,
      roughness: 0.42,
      metalness: 0.65,
    });

    // Sliding rail carriage
    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.20, 0.28), brassMat);
    this.lampGroup.add(carriage);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.36, 12), brassMat);
    neck.position.y = -0.24;
    this.lampGroup.add(neck);

    // Bell-shaped spun-brass infrared reflector shade
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.52, 0.44, 24, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xb9823c,
        roughness: 0.28,
        metalness: 0.80,
        side: THREE.DoubleSide,
      })
    );
    shade.position.y = -0.58;
    shade.castShadow = true;
    this.lampGroup.add(shade);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.08, 20), darkMat);
    cap.position.y = -0.38;
    this.lampGroup.add(cap);

    // Glowing infrared tungsten bulb
    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0x4a2a1c,
      emissive: 0xff6220,
      emissiveIntensity: 1.6,
      roughness: 0.20,
    });
    this.lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.20, 16, 14), this.lampBulbMat);
    this.lampBulb.position.y = -0.66;
    this.lampGroup.add(this.lampBulb);

    // Translucent warm infrared heat beam cone projecting down into the chamber (scales with Lamp Focus!)
    const beamGeo = new THREE.ConeGeometry(1.55, 4.9, 28, 1, true);
    beamGeo.translate(0, -2.45, 0);
    this.lampBeamMat = new THREE.MeshBasicMaterial({
      color: 0xff9848,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    this.lampBeam = new THREE.Mesh(beamGeo, this.lampBeamMat);
    this.lampBeam.position.y = -0.78;
    this.lampBeam.renderOrder = 7;
    this.lampGroup.add(this.lampBeam);

    // Generous invisible drag pick sphere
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
      color: 0x9ab4c4,
      roughness: 0.25,
      metalness: 0.82,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xc2784e,
      roughness: 0.28,
      metalness: 0.85,
    });
    const frostMat = new THREE.MeshStandardMaterial({
      color: 0xcbf0ff,
      emissive: 0x4caae0,
      emissiveIntensity: 0.28,
      roughness: 0.24,
      metalness: 0.08,
    });

    // Top cryo heatsink fins above lid
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.24, 16), steelMat);
    collar.position.y = 0.14;
    this.chillGroup.add(collar);

    for (let f = 0; f < 4; f++) {
      const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.30, 0.035, 18), steelMat);
      fin.position.y = 0.34 + f * 0.12;
      this.chillGroup.add(fin);
    }

    // Submerged copper cold-finger shaft + frosted lower cryo jacket
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 3.65, 16), copperMat);
    shaft.position.y = -1.78;
    shaft.castShadow = true;
    this.chillGroup.add(shaft);

    const frostTip = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.135, 2.35, 14), frostMat);
    frostTip.position.y = -2.35;
    this.chillGroup.add(frostTip);

    // Subtle icy glow ring on top handle so users know it's draggable
    this.chillRing = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.36, 24),
      new THREE.MeshBasicMaterial({
        color: 0x44b0e0,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      })
    );
    this.chillRing.rotation.x = -Math.PI * 0.5;
    this.chillRing.position.y = 0.03;
    this.chillGroup.add(this.chillRing);

    this.chillHitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.55, 4.4, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.chillHitMesh.position.y = -1.5;
    this.chillGroup.add(this.chillHitMesh);

    this.tankGroup.add(this.chillGroup);
  }

  _initMicroscopeProbe() {
    this.probeGroup = new THREE.Group();

    // Sleek brass-and-sapphire optical probe bead inside the front-center plane of the chamber
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.028, 12, 28),
      new THREE.MeshStandardMaterial({
        color: 0xc89a50,
        roughness: 0.25,
        metalness: 0.85,
      })
    );
    this.probeGroup.add(ring);

    const lensCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 14, 12),
      new THREE.MeshStandardMaterial({
        color: 0x3eb4dc,
        emissive: 0x2084aa,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.15,
      })
    );
    this.probeGroup.add(lensCore);

    // Subtle crisp focus halo (NormalBlending so it never clips pure white!)
    this.probeHalo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.88, 0.88),
      new THREE.MeshBasicMaterial({
        map: this._getSoftRingTexture(),
        color: 0x3aa8d4,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
        blending: THREE.NormalBlending,
      })
    );
    this.probeHalo.renderOrder = 10;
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
        // Drag cleanly in tank Z = 0 plane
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
        this.probeHalo.material.opacity = nextHover === 'probe' ? 0.96 : 0.68;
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

  _updateFieldTexture() {
    const { nx, ny, T, solid, vapor, vx, vy } = this.sim;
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
  }

  _syncIceBlocks() {
    const sim = this.sim;
    const dummy = this._dummy;
    const meta = this._iceMeta;

    for (let i = 0; i < meta.length; i++) {
      const m = meta[i];
      const sFrac = sim._sampleBilinear(sim.solid, m.gx, m.gy);
      if (sFrac < 0.08) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        const growth = Math.pow(sFrac, 0.65);
        dummy.position.set(m.lx, m.ly, m.lz);
        dummy.rotation.set(m.rx, m.ry, m.rz);
        dummy.scale.set(m.sx * growth, m.sy * growth, m.sx * growth);
      }
      dummy.updateMatrix();
      this.iceMesh.setMatrixAt(i, dummy.matrix);
    }
    this.iceMesh.instanceMatrix.needsUpdate = true;
  }

  _syncConvectionStreaks(dt, advance) {
    const sim = this.sim;
    const waterLevelFrac = clamp(sim.globalLiquidFrac + sim.globalIceFrac * 0.96, 0.0, 1.0);
    const maxGy = Math.max(4, sim.ny * 0.64 * waterLevelFrac + sim.globalVaporFrac * sim.ny * 0.34);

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
        const respawn = m.life > 3.6 || sol > 0.72 || m.gx < 1.5 || m.gx > sim.nx - 2.5 || m.gy < 1.0 || m.gy > maxGy;
        if (respawn) {
          m.gx = 3 + this._rng() * (sim.nx - 6);
          m.gy = 1.5 + this._rng() * Math.max(2.0, maxGy - 2.0);
          m.z = (this._rng() - 0.5) * (TANK_D - 0.65);
          m.life = 0;
          m.head = 0;
          m.count = 0;
        } else if (spd > 0.005) {
          m.gx += vx * dt * 28.0;
          m.gy += vy * dt * 28.0;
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
      // Cool sinking cyan-blue -> warm rising amber-coral!
      const rCol = 0.25 + warmMix * 0.72;
      const gCol = 0.72 - Math.abs(warmMix - 0.5) * 0.14;
      const bCol = 0.92 - warmMix * 0.62;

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
        this._streakCol[cOut++] = rCol * (0.4 + 0.6 * f0);
        this._streakCol[cOut++] = gCol * (0.4 + 0.6 * f0);
        this._streakCol[cOut++] = bCol * (0.4 + 0.6 * f0);

        this._streakPos[pOut++] = x1;
        this._streakPos[pOut++] = y1;
        this._streakPos[pOut++] = z1;
        this._streakCol[cOut++] = rCol * (0.4 + 0.6 * f1);
        this._streakCol[cOut++] = gCol * (0.4 + 0.6 * f1);
        this._streakCol[cOut++] = bCol * (0.4 + 0.6 * f1);
      }
    }

    this.streakLines.geometry.attributes.position.needsUpdate = true;
    this.streakLines.geometry.attributes.color.needsUpdate = true;
    this.streakLines.geometry.setDrawRange(0, pOut / 3);
  }

  _syncBubblesSteamAndRain(dt, advance) {
    const sim = this.sim;
    const dummy = this._dummy;
    const waterLevelFrac = clamp(sim.globalLiquidFrac + sim.globalIceFrac * 0.96, 0.0, 1.0);
    const surfaceY = TANK_BASE_Y + 0.06 + this._maxWaterH * waterLevelFrac;

    // 1. Boiling Nucleation Bubbles
    const Tb = sim.boilPoint;
    for (let i = 0; i < N_BUBBLES; i++) {
      const b = this._bubbles[i];
      const localT = sim._sampleBilinear(sim.T, b.gx, b.gy);
      const localVap = sim._sampleBilinear(sim.vapor, b.gx, b.gy);
      const boilActivity = clamp((localT - (Tb - 14.0)) / 18.0 + localVap * 1.4, 0.0, 1.0);

      if (advance) {
        b.gy += dt * (4.5 + b.speed * 7.5) * (0.3 + boilActivity);
        b.wobble += dt * 7.0;
        const curY = this._gridToLocalY(b.gy);
        if (curY >= surfaceY - 0.06 || b.gy > sim.ny * 0.66) {
          // Respawn preferentially near the hot lamp zone!
          b.gx = clamp(sim.lampXFrac * (sim.nx - 1) + (this._rng() - 0.5) * 18.0, 3, sim.nx - 4);
          b.gy = 1.0 + this._rng() * 3.5;
          b.z = (this._rng() - 0.5) * (TANK_D - 0.55);
        }
      }

      const ly = this._gridToLocalY(b.gy);
      if (boilActivity < 0.08 || ly > surfaceY || sim.globalIceFrac > 0.85) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        const lx = this._gridToLocalX(b.gx) + Math.sin(b.wobble) * 0.05;
        const sc = b.size * (0.55 + boilActivity * 0.75);
        dummy.position.set(lx, ly, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, sc);
      }
      dummy.updateMatrix();
      this.bubbleMesh.setMatrixAt(i, dummy.matrix);
    }
    this.bubbleMesh.instanceMatrix.needsUpdate = true;

    // 2. Swirling Volumetric Steam Plumes in the Sealed Headspace
    const vapFrac = sim.globalVaporFrac;
    const steamVis = clamp(vapFrac * 1.85, 0.0, 1.0);
    for (let i = 0; i < N_STEAM; i++) {
      const s = this.steamSprites[i];
      const m = s.mesh;
      if (steamVis < 0.02) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      if (advance) {
        const gx = this._localToGridX(m.position.x);
        const gy = this._localToGridY(m.position.y);
        const vx = sim._sampleBilinear(sim.vx, gx, gy);
        const vy = sim._sampleBilinear(sim.vy, gx, gy);
        s.phase += dt * 1.6;
        m.position.x += (vx * 2.4 + Math.sin(s.phase) * 0.25) * dt;
        m.position.y += (s.vy * 0.85 + vy * 1.8) * dt;
        if (m.position.y > TANK_TOP_Y - 0.35) {
          m.position.y = Math.max(TANK_BASE_Y + 0.4, surfaceY - 0.15);
          m.position.x = clamp(
            (sim.lampXFrac - 0.5) * (TANK_W - 1.4) + (this._rng() - 0.5) * 3.8,
            -TANK_W * 0.44,
            TANK_W * 0.44
          );
        }
        m.position.x = clamp(m.position.x, -TANK_W * 0.44, TANK_W * 0.44);
      }
      m.quaternion.copy(this.camera.quaternion);
      const sc = s.baseScale * (0.75 + steamVis * 0.65);
      m.scale.set(sc, sc, 1);
      m.material.opacity = steamVis * 0.34;
    }

    // 3. Reversible Condensation Droplets & Rain falling back into the liquid pool!
    const condRate = sim.condensationRate;
    for (let i = 0; i < N_RAIN; i++) {
      const d = this._rainDrops[i];
      if (condRate < 0.05) {
        dummy.position.set(0, -100, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
      } else {
        if (advance) {
          d.y -= d.vy * dt * (0.65 + condRate * 0.75);
          if (d.y < surfaceY - 0.05) {
            d.y = TANK_TOP_Y - 0.12 - this._rng() * 0.35;
            // Cluster some condensation droplets around the cool Chill Rod when active!
            if (sim.chillRodActive && i % 3 === 0) {
              d.x = (sim.chillXFrac - 0.5) * (TANK_W - 0.6) + (this._rng() - 0.5) * 0.9;
            } else {
              d.x = (this._rng() - 0.5) * (TANK_W - 0.6);
            }
            d.z = (this._rng() - 0.5) * (TANK_D - 0.6);
          }
        }
        const sc = 0.75 + condRate * 0.55;
        dummy.position.set(d.x, d.y, d.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(sc, sc, sc);
      }
      dummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, dummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
  }

  _syncInstruments() {
    const sim = this.sim;

    // 1. Tank physical shake horizontal displacement
    this.tankGroup.position.x = sim.tankShakeX * 0.22;

    // 2. Heat Lamp position, filament glow & infrared beam width
    const lampX = (sim.lampXFrac - 0.5) * (TANK_W - 0.6);
    this.lampGroup.position.x = lampX;
    const lampEff = sim.lampOn ? sim.gridCount / 100.0 : 0.0;
    this.lampBulbMat.emissiveIntensity = lampEff * 2.4;
    this.lampBulbMat.color.setHex(lampEff > 0.02 ? 0xffb878 : 0x4a3b34);
    this.lampBeam.visible = lampEff > 0.01;
    this.lampBeamMat.opacity = lampEff * 0.18;
    const beamScaleX = 0.52 + sim.flowAngle * 0.95;
    this.lampBeam.scale.set(beamScaleX, 1.0, 0.62);

    this.lampPointLight.position.set(lampX + this.tankGroup.position.x, TANK_TOP_Y + 0.55, 0.2);
    this.lampPointLight.intensity = lampEff * 4.2;

    // 3. Copper Chill Rod visibility & position
    this.chillGroup.visible = Boolean(sim.chillRodActive);
    this.chillGroup.position.x = (sim.chillXFrac - 0.5) * (TANK_W - 0.6);

    // 4. Analog Pressure Gauge Needle (0.4 atm -> left, 1.0 atm -> upright, 2.5 atm -> right!)
    const pNorm = clamp((sim.stiffness - 0.4) / 2.1, 0, 1);
    this.gaugeNeedlePivot.rotation.z = (0.5 - pNorm) * 2.35;

    // 5. Optical Microscope Probe position & camera-facing halo
    const px = this._gridToLocalX(this.probeGx);
    const py = this._gridToLocalY(this.probeGy);
    this.probeGroup.position.set(px, py, TANK_D * 0.22);
    this.probeHalo.quaternion.copy(this.camera.quaternion);

    // 6. Water shader uniforms
    this.waterUniforms.uTime.value = this.time;
    this.waterUniforms.uSlosh.value = sim.sloshAmp;
    this.waterUniforms.uWaterLevel.value = clamp(sim.globalLiquidFrac + sim.globalIceFrac * 0.96, 0.02, 1.0);
    this.waterUniforms.uSalt.value = clamp(sim.rudderSize / 100.0, 0, 1);

    // 7. Update SVG optical leader line connecting circular Microscope Loupe -> 3D Probe!
    if (this.loupe) {
      this.probeGroup.getWorldPosition(this._projVec);
      this._projVec.project(this.camera);
      const rect = this.renderer.domElement.getBoundingClientRect();
      const sx = (this._projVec.x * 0.5 + 0.5) * rect.width;
      const sy = (-this._projVec.y * 0.5 + 0.5) * rect.height;
      this.loupe.updateLeaderLine(sx, sy);
    }
  }

  // Compatibility hooks expected by shared main.js controller
  setProbeGridPos(gx, gy) {
    this.probeGx = clamp(gx, 2, this.sim.nx - 3);
    this.probeGy = clamp(gy, 2, this.sim.ny - 3);
    this._syncInstruments();
    this.markDirty();
  }

  syncRockFromSim() {
    this._updateFieldTexture();
    this._syncIceBlocks();
    this._syncInstruments();
    if (this.loupe) {
      this.loupe.update(0.016, this.sim.samplePhaseMeta(this.probeGx, this.probeGy), true);
    }
    this.markDirty();
  }

  triggerRippleVisual() {
    const geo = new THREE.PlaneGeometry(1.1, 1.1);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0x52c0e6,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, TANK_BASE_Y + TANK_H * 0.45, TANK_D * 0.56);
    mesh.renderOrder = 11;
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
    this._updateFieldTexture();
    this._syncIceBlocks();
    this._syncBubblesSteamAndRain(0.016, false);
    this._syncInstruments();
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
    this._syncInstruments();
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
      this._syncInstruments();
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this._frameCount++;
    this._updateFieldTexture();
    this._syncIceBlocks();
    this._syncConvectionStreaks(dt, true);
    this._syncBubblesSteamAndRain(dt, true);
    this._syncInstruments();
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
    for (const tex of this._textures) tex.dispose();
    this._textures.length = 0;

    if (this.renderer) {
      this.renderer.dispose();
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
  }
}
