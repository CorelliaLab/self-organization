import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Art-Directed Sunlit Coastal Island Metropolis 3D Scene
// -----------------------------------------------------------------------------
// Visual Storytelling:
// - Geography: Manhattan-inspired lush green island bordered by sparkling Hudson & East rivers
//   and rolling clustered-forest rural mainland shores, starting at Year 1820.
// - Bridges (Population & Commerce Flow — Draggable along the shoreline!):
//   * 1..3 Brooklyn-Bridge-inspired suspension spans connecting the foreground mainland to the island
//   * Bridge deck physically widens/narrows with Bridge Width (1..6 lanes), with moving commuters
//     that visibly back up in warm amber when a narrow bridge gets congested!
// - Harbor Docks & Cargo Boats (Resources Flow — Draggable along the coast!):
//   * 1..8 timber & stone waterfront piers lined along the island harbor
//   * Cargo barges sail along the rivers directly into each active dock to unload resources
// - Clean Civic Ground Origin Pin (no oversized cartoon factory!)
// - Strict Horizontal-First Morphology -> Vertical Skyscrapers -> Smooth Non-Flickering Lights:
//   * Woodland & rural farmsteads clear as cottages & brick rowhouses spread to the island bounds
//   * Once horizontal bounds saturate, limestone mid-rises & stepped Art-Deco skyscrapers rise
//   * Smooth low-pass filtered occupancy lighting dims windows during Glaeser-Gyourko Decay Lag
//     while durable structures remain standing before gradually shrinking!

export const WORLD_W = 38.0;
export const WORLD_D = 19.0;

const MAX_LOW_RISE = 880;
const MAX_MID_RISE = 700;
const MAX_TOWERS = 340;
const MAX_BRIDGES = 3;
const MAX_DOCKS = 8;
const N_BARGES = 20;
const N_BRIDGE_CARS = 54;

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

// Single-draw-call architectural box: base at y=0, height=1, top face mapped cleanly to
// rooftop parapet band (v in 0.89..0.98) and 4 walls mapped to window facades (v in 0.02..0.85)
function createArchitecturalBoxGeometry() {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ny = norm.getY(i);
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (ny > 0.5) {
      uv.setXY(i, 0.06 + u * 0.88, 0.89 + v * 0.09);
    } else if (ny < -0.5) {
      uv.setXY(i, 0.06 + u * 0.88, 0.90 + v * 0.06);
    } else {
      uv.setXY(i, u, 0.02 + v * 0.83);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

// Cozy pitched-roof cottage/farmhouse geometry for untouched rural island & mainland farmsteads
function createGabledCottageGeometry() {
  const positions = [
    -0.5, 0, 0.41, 0.5, 0, 0.41, 0.5, 0.58, 0.41,
    -0.5, 0, 0.41, 0.5, 0.58, 0.41, -0.5, 0.58, 0.41,
    0.5, 0, -0.41, -0.5, 0, -0.41, -0.5, 0.58, -0.41,
    0.5, 0, -0.41, -0.5, 0.58, -0.41, 0.5, 0.58, -0.41,
    -0.5, 0, -0.41, -0.5, 0, 0.41, -0.5, 0.58, 0.41,
    -0.5, 0, -0.41, -0.5, 0.58, 0.41, -0.5, 0.58, -0.41,
    -0.5, 0.58, -0.41, -0.5, 0.58, 0.41, -0.5, 0.96, 0.0,
    0.5, 0, 0.41, 0.5, 0, -0.41, 0.5, 0.58, -0.41,
    0.5, 0, 0.41, 0.5, 0.58, -0.41, 0.5, 0.58, 0.41,
    0.5, 0.58, 0.41, 0.5, 0.58, -0.41, 0.5, 0.96, 0.0,
    -0.54, 0.55, 0.46, 0.54, 0.55, 0.46, 0.54, 0.98, 0.0,
    -0.54, 0.55, 0.46, 0.54, 0.98, 0.0, -0.54, 0.98, 0.0,
    0.54, 0.55, -0.46, -0.54, 0.55, -0.46, -0.54, 0.98, 0.0,
    0.54, 0.55, -0.46, -0.54, 0.98, 0.0, 0.54, 0.98, 0.0,
  ];
  const colors = [];
  for (let t = 0; t < 10; t++) {
    for (let v = 0; v < 3; v++) colors.push(0.95, 0.91, 0.84);
  }
  for (let t = 0; t < 4; t++) {
    for (let v = 0; v < 3; v++) colors.push(0.76, 0.36, 0.24);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export class CityScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.onProbeMove = callbacks.onProbeMove || (() => {});
    this.onRockMove = callbacks.onRockMove || (() => {});
    this.onFirstInteract = callbacks.onFirstInteract || (() => {});

    this.time = 0;
    this.hasInteracted = false;
    this._disposed = false;

    // Live spatial data texture [built, rural, vacancyNorm, occupancy] for ground land-use shader
    this.texData = new Uint8Array(sim.nx * sim.ny * 4);
    this.cityTex = new THREE.DataTexture(
      this.texData,
      sim.nx,
      sim.ny,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.cityTex.minFilter = THREE.LinearFilter;
    this.cityTex.magFilter = THREE.LinearFilter;
    this.cityTex.wrapS = THREE.ClampToEdgeWrapping;
    this.cityTex.wrapT = THREE.ClampToEdgeWrapping;

    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.52, 0.30, -0.80).normalize() },
      // Warm late-afternoon golden coastal mist so warm lit windows & dimmed vacant blocks both read cleanly!
      uFogColor: { value: new THREE.Color(0xdccdb8) },
      uFogDensity: { value: 0.0085 },
    };

    this.probeGx = 22.0;
    this.probeGy = 18.0;

    this.dragTarget = null; // 'probe' | 'bridge' | 'docks'
    this.dragIdx = 0;
    this.hoverTarget = null;
    this.hoverIdx = -1;

    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.35);
    this.dragHitPoint = new THREE.Vector3();

    this.pulseRings = [];
    this._textures = [];

    this._initRendererAndCamera();
    this._initSkyAndLights();
    this._initIslandAndMainlandTerrain();
    this._initHarborWater();
    this._initWoodlandAndFarms();
    this._initUrbanBuildingTiers();
    this._initCivicOriginMarker();
    this._initBridgesAndTraffic();
    this._initHarborDocksAndBarges();
    this._initCensusProbe();
    this._initPointerEvents();
    this.resize();
  }

  _trackTex(tex) {
    this._textures.push(tex);
    return tex;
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

  _southMainlandShoreZ(wx) {
    return 8.9 + Math.cos(wx * 0.055 - 0.5) * 1.1;
  }

  _sampleTerrainHeight(wx, wz) {
    const gx = this.worldToGridX(wx);
    const gy = this.worldToGridY(wz);
    const { nx, ny, elevation } = this.sim;

    let h = -1.15;
    if (gx >= 0 && gx <= nx - 1 && gy >= 0 && gy <= ny - 1) {
      const x0 = Math.min(nx - 2, Math.max(0, Math.floor(gx)));
      const y0 = Math.min(ny - 2, Math.max(0, Math.floor(gy)));
      const tx = gx - x0;
      const ty = gy - y0;
      const i00 = y0 * nx + x0;
      h =
        elevation[i00] * (1 - tx) * (1 - ty) +
        elevation[i00 + 1] * tx * (1 - ty) +
        elevation[i00 + nx] * (1 - tx) * ty +
        elevation[i00 + nx + 1] * tx * ty;
    }

    const northShore = -9.6 + Math.sin(wx * 0.06 + 0.4) * 1.4;
    if (wz < northShore) {
      const d = northShore - wz;
      const bank = smoothstep(0, 4.2, d) * 1.85;
      const hills =
        Math.max(0, d - 3.0) * 0.10 +
        (Math.sin(wx * 0.085 + wz * 0.075) * 1.15 + Math.cos(wx * 0.14 - wz * 0.09) * 0.62) *
          smoothstep(1.5, 16.0, d);
      h = Math.max(h, -1.15 + bank + Math.max(0, hills));
    }

    const southShore = this._southMainlandShoreZ(wx);
    if (wz > southShore) {
      const d = wz - southShore;
      const bank = smoothstep(0, 2.8, d) * 1.65;
      const roll = Math.sin(wx * 0.09 - wz * 0.08) * 0.36 * smoothstep(2.0, 12.0, d);
      h = Math.max(h, -1.15 + bank + Math.max(0, roll));
    }

    const absX = Math.abs(wx);
    if (absX > 24.5 && wz < 4.5) {
      const dx = absX - 24.5;
      h = Math.max(h, -1.15 + smoothstep(0, 9.0, dx) * (1.8 + dx * 0.06));
    }

    return h;
  }

  setProbeGridPos(gx, gy) {
    const clamped = this.sim.clampToIsland(gx, gy);
    this.probeGx = clamped.x;
    this.probeGy = clamped.y;
    this._syncProbeMesh(0);
    this.markDirty();
  }

  syncRockFromSim() {
    this._syncOriginMarker();
    this._syncBridges();
    this._syncDocks();
    this.markDirty();
  }

  triggerRippleVisual(gx, gy) {
    const wx = this.gridToWorldX(gx);
    const wz = this.gridToWorldZ(gy);
    const wy = Math.max(0.12, this._sampleTerrainHeight(wx, wz));
    const geo = new THREE.PlaneGeometry(1.5, 1.5);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xffd27a,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(wx, wy + 0.14, wz);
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
    const g = ctx.createRadialGradient(64, 64, 28, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.50, 'rgba(255,244,214,0.0)');
    g.addColorStop(0.74, 'rgba(255,240,204,0.95)');
    g.addColorStop(0.88, 'rgba(255,212,148,0.45)');
    g.addColorStop(1.0, 'rgba(255,200,130,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softRingTex;
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    const fogColor = this.sharedUniforms.uFogColor.value;
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(fogColor.getHex(), this.sharedUniforms.uFogDensity.value);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(36, w / h, 0.2, 260);
    // Balanced golden-afternoon harbor composition framing the foreground mainland shore,
    // suspension bridge(s), foreground West Harbor docks & cargo boats, and full island!
    this.camera.position.set(-4.2, 11.4, 30.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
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
    this.controls.minDistance = 8.0;
    this.controls.maxDistance = 52.0;
    this.controls.maxPolarAngle = Math.PI * 0.472;
    this.controls.minPolarAngle = 0.20;
    this.controls.target.set(0.6, 0.45, -0.3);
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

  // ---------------------------------------------------------------------------
  // WARM LATE-GOLDEN-AFTERNOON SKY & SERENE LIGHTING (Warm windows pop calmly, zero dark gloom!)
  // ---------------------------------------------------------------------------
  _initSkyAndLights() {
    const skyGeo = new THREE.SphereGeometry(195, 28, 18);
    const sunDir = this.sharedUniforms.uSunDir.value;
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uHorizon: { value: new THREE.Color(0xf6d2a4) },
        uMidSky: { value: new THREE.Color(0xb4cde0) },
        uZenith: { value: new THREE.Color(0x4d7ca8) },
        uSunGlow: { value: new THREE.Color(0xffe4b2) },
        uSunCore: { value: new THREE.Color(0xfff9e8) },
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
          vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.22, h));
          col = mix(col, uZenith, smoothstep(0.18, 0.68, h));

          float cBand = smoothstep(0.06, 0.20, h) * smoothstep(0.55, 0.24, h);
          float c = sin(d.x * 9.0 + d.z * 3.5) * cos(d.x * 5.2 - d.y * 14.0)
                  + 0.45 * sin(d.x * 17.0 - d.z * 8.0);
          float cMask = smoothstep(0.28, 0.85, c) * cBand;
          col = mix(col, vec3(0.99, 0.94, 0.88), cMask * 0.34);

          float sunAmt = max(dot(d, uSunDir), 0.0);
          col = mix(col, uSunGlow, pow(sunAmt, 2.8) * 0.72);
          col += uSunCore * pow(sunAmt, 24.0) * 0.72;
          col = mix(col, uHorizon * 1.03, exp(-h * 9.0) * 0.44);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    const hemi = new THREE.HemisphereLight(0xc2dcf0, 0x3b4e44, 0.96);
    this.scene.add(hemi);

    // Warm golden late-afternoon sun giving crisp shadows and warm-vs-cool contrast
    const sun = new THREE.DirectionalLight(0xffd79b, 2.35);
    sun.position.set(-28, 19, -32);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 92;
    sun.shadow.camera.left = -24;
    sun.shadow.camera.right = 24;
    sun.shadow.camera.top = 18;
    sun.shadow.camera.bottom = -18;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 2.4;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0x7cb8cc, 0.46);
    fill.position.set(18, 9, 24);
    this.scene.add(fill);
  }

  // ---------------------------------------------------------------------------
  // PROCEDURAL RURAL MEADOWS, PAVED STONE AVENUES & WINDOW FACADES
  // ---------------------------------------------------------------------------
  _buildRuralMeadowTexture() {
    const size = 512;
    const can = document.createElement('canvas');
    can.width = size;
    can.height = size;
    const ctx = can.getContext('2d');
    const rand = mulberry32(1609);

    ctx.fillStyle = '#688c56';
    ctx.fillRect(0, 0, size, size);

    const fieldColors = ['#769a5a', '#658851', '#94a862', '#ae9f66', '#587b4c', '#849e5c'];
    for (let i = 0; i < 64; i++) {
      const fx = rand() * size;
      const fy = rand() * size;
      const fw = 38 + rand() * 86;
      const fh = 32 + rand() * 74;
      const col = fieldColors[Math.floor(rand() * fieldColors.length)];
      for (let ox = -size; ox <= size; ox += size) {
        for (let oy = -size; oy <= size; oy += size) {
          if (fx + ox > size + 90 || fx + ox + fw < -90 || fy + oy > size + 90 || fy + oy + fh < -90) continue;
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.42;
          ctx.fillRect(fx + ox, fy + oy, fw, fh);
          ctx.strokeStyle = 'rgba(72, 92, 52, 0.11)';
          ctx.lineWidth = 1;
          for (let s = 5; s < fh; s += 7) {
            ctx.beginPath();
            ctx.moveTo(fx + ox + 2, fy + oy + s);
            ctx.lineTo(fx + ox + fw - 2, fy + oy + s);
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(54, 76, 44, 0.16)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(fx + ox, fy + oy, fw, fh);
        }
      }
    }
    ctx.globalAlpha = 1.0;

    for (let i = 0; i < 2200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() < 0.5 ? 'rgba(235, 226, 178, 0.14)' : 'rgba(46, 72, 40, 0.15)';
      ctx.fillRect(x, y, 2.5, 2.5);
    }

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  _buildUrbanGridTexture() {
    const size = 512;
    const can = document.createElement('canvas');
    can.width = size;
    can.height = size;
    const ctx = can.getContext('2d');
    const rand = mulberry32(1811);

    ctx.fillStyle = '#979184';
    ctx.fillRect(0, 0, size, size);

    const step = 64;
    for (let gy = 0; gy < size; gy += step) {
      for (let gx = 0; gx < size; gx += step) {
        const isPocketPark = rand() < 0.12;
        const pad = 7;
        ctx.fillStyle = isPocketPark ? '#6e8d5d' : '#b2aba0';
        ctx.fillRect(gx + pad, gy + pad, step - pad * 2, step - pad * 2);
      }
    }

    ctx.strokeStyle = '#706d67';
    ctx.lineWidth = 9;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  _buildFacadeTextures(seed, style) {
    const size = 512;
    const albCan = document.createElement('canvas');
    albCan.width = size;
    albCan.height = size;
    const aCtx = albCan.getContext('2d');

    const emiCan = document.createElement('canvas');
    emiCan.width = size;
    emiCan.height = size;
    const eCtx = emiCan.getContext('2d');

    const rand = mulberry32(seed);

    const baseBg = style === 'brick' ? '#d49474' : style === 'mid' ? '#dfd3c0' : '#e6e1d7';
    const corniceCol = style === 'brick' ? '#ebd4be' : style === 'mid' ? '#f0e7d8' : '#f3efe6';
    const roofCol = style === 'brick' ? '#7a5c50' : style === 'mid' ? '#7c7b77' : '#6f7982';

    aCtx.fillStyle = baseBg;
    aCtx.fillRect(0, 0, size, size);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);

    // Subtle masonry coursing & sunlit stone warmth
    aCtx.fillStyle = style === 'brick' ? 'rgba(138, 68, 46, 0.10)' : 'rgba(110, 102, 92, 0.08)';
    for (let y = 72; y < size; y += 10) {
      aCtx.fillRect(0, y, size, 2);
    }

    // Crisp rooftop parapet & mechanical penthouse detail
    const roofH = 66;
    aCtx.fillStyle = roofCol;
    aCtx.fillRect(0, 0, size, roofH);
    aCtx.strokeStyle = corniceCol;
    aCtx.lineWidth = 10;
    aCtx.strokeRect(8, 8, size - 16, roofH - 16);
    aCtx.fillStyle = 'rgba(46, 52, 60, 0.34)';
    aCtx.fillRect(size * 0.28, 18, size * 0.44, roofH - 36);

    const floors = style === 'brick' ? 5 : style === 'mid' ? 9 : 14;
    const cols = style === 'brick' ? 5 : style === 'mid' ? 6 : 8;
    const facadeH = size - roofH - 22;
    const floorH = facadeH / floors;
    const colW = size / cols;

    // Ground-floor stone plinth & subtle warm shopfront doorway
    aCtx.fillStyle = style === 'brick' ? '#8c7262' : '#767a80';
    aCtx.fillRect(0, size - 24, size, 24);
    eCtx.fillStyle = '#e8c484';
    for (let c = 0; c < cols; c++) {
      if (rand() < 0.55) {
        const sw = colW * 0.42;
        const sx = c * colW + (colW - sw) * 0.5;
        eCtx.fillRect(sx, size - 18, sw, 11);
      }
    }

    const winWidthRatio = style === 'brick' ? 0.40 : style === 'mid' ? 0.46 : 0.50;
    const winHeightRatio = style === 'brick' ? 0.46 : style === 'mid' ? 0.50 : 0.54;
    const litChance = style === 'brick' ? 0.54 : style === 'mid' ? 0.58 : 0.62;

    for (let f = 0; f < floors; f++) {
      const fy = roofH + 10 + f * floorH;
      // Crisp stone cornice stringcourse
      aCtx.fillStyle = corniceCol;
      aCtx.fillRect(0, fy, size, Math.max(4, floorH * 0.14));
      aCtx.fillStyle = 'rgba(54, 46, 42, 0.14)';
      aCtx.fillRect(0, fy + floorH * 0.14, size, 2);

      for (let c = 0; c < cols; c++) {
        const ww = colW * winWidthRatio;
        const wh = floorH * winHeightRatio;
        const wx = c * colW + (colW - ww) * 0.5;
        const wy = fy + floorH * 0.28;

        // Cream stone lintel & sill framing each architectural window
        aCtx.fillStyle = corniceCol;
        aCtx.fillRect(wx - 2, wy - 3, ww + 4, 3);
        aCtx.fillRect(wx - 2, wy + wh, ww + 4, 3);

        // Deep muted slate glass (clean unlit architectural look when vacant!)
        aCtx.fillStyle = style === 'tower' ? '#495f74' : '#435260';
        aCtx.fillRect(wx, wy, ww, wh);
        // Subtle sky reflection highlight at top of pane
        aCtx.fillStyle = 'rgba(255, 248, 236, 0.24)';
        aCtx.fillRect(wx + 1, wy + 1, ww - 2, Math.max(2, wh * 0.14));

        // Delicate warm interior glow (only ~54-62% of panes, never overpowering daylight brick!)
        if (rand() < litChance) {
          const b = 0.52 + rand() * 0.48;
          eCtx.fillStyle = `rgb(${Math.floor(255 * b)},${Math.floor(224 * b)},${Math.floor(156 * b)})`;
          eCtx.fillRect(wx + 2, wy + 2, Math.max(2, ww - 4), Math.max(2, wh - 4));
        }
      }
    }

    // Subtle vertical pilasters
    aCtx.fillStyle = style === 'brick' ? 'rgba(182, 118, 92, 0.35)' : 'rgba(246, 240, 230, 0.45)';
    for (let c = 0; c <= cols; c++) {
      aCtx.fillRect(c * colW - 2, roofH, 4, size - roofH);
    }

    const albedoMap = this._trackTex(new THREE.CanvasTexture(albCan));
    albedoMap.colorSpace = THREE.SRGBColorSpace;
    albedoMap.anisotropy = 4;

    const emissiveMap = this._trackTex(new THREE.CanvasTexture(emiCan));
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.anisotropy = 4;

    return { albedoMap, emissiveMap };
  }

  // ---------------------------------------------------------------------------
  // SCULPTED ISLAND & MAINLAND TERRAIN WITH DYNAMIC URBAN CONVERSION
  // ---------------------------------------------------------------------------
  _initIslandAndMainlandTerrain() {
    const geo = new THREE.PlaneGeometry(185, 130, 144, 96);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, this._sampleTerrainHeight(x, z));
    }
    geo.computeVertexNormals();

    const ruralTex = this._buildRuralMeadowTexture();
    const urbanTex = this._buildUrbanGridTexture();

    const mat = new THREE.MeshStandardMaterial({
      map: ruralTex,
      roughness: 0.90,
      metalness: 0.02,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCityTex = { value: this.cityTex };
      shader.uniforms.uUrbanMap = { value: urbanTex };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vTerrainWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform sampler2D uCityTex;
           uniform sampler2D uUrbanMap;
           varying vec3 vTerrainWorldPos;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
           vec2 wpXZ = vTerrainWorldPos.xz;
           float hY = vTerrainWorldPos.y;

           vec3 ruralCol = texture2D(map, wpXZ * 0.085).rgb;
           vec3 urbanCol = texture2D(uUrbanMap, wpXZ * 0.24).rgb;

           vec2 simUv = vec2(wpXZ.x / ${WORLD_W.toFixed(1)} + 0.5, wpXZ.y / ${WORLD_D.toFixed(1)} + 0.5);
           float inIsland = step(0.01, simUv.x) * step(simUv.x, 0.99) * step(0.01, simUv.y) * step(simUv.y, 0.99);
           vec4 cdata = texture2D(uCityTex, clamp(simUv, 0.005, 0.995));
           float builtAmt = cdata.r * 3.4 * inIsland;
           float vacNorm = cdata.b * inIsland;

           float villageMix = smoothstep(0.06, 0.26, builtAmt);
           float cityMix = smoothstep(0.26, 0.68, builtAmt);
           vec3 villageEarth = mix(vec3(0.68, 0.62, 0.48), urbanCol * vec3(1.04, 0.98, 0.88), 0.48);

           vec3 landCol = mix(ruralCol, villageEarth, villageMix);
           landCol = mix(landCol, urbanCol, cityMix);

           // Quiet weathered pavement tint during durable Decay Lag vacancy
           float decayMask = smoothstep(0.25, 0.95, vacNorm) * villageMix;
           vec3 vacantCol = mix(vec3(0.54, 0.55, 0.52), vec3(0.45, 0.55, 0.42), 0.36);
           landCol = mix(landCol, vacantCol, decayMask * 0.62);

           float beachMask = smoothstep(0.24, 0.01, hY) * smoothstep(-0.85, -0.05, hY);
           landCol = mix(landCol, vec3(0.79, 0.72, 0.56), beachMask * (1.0 - cityMix * 0.55));

           float subMask = smoothstep(0.04, -0.52, hY);
           landCol = mix(landCol, vec3(0.20, 0.33, 0.36), subMask * 0.78);

           diffuseColor.rgb = landCol;`
        );
    };

    this.terrainMesh = new THREE.Mesh(geo, mat);
    this.terrainMesh.receiveShadow = true;
    this.scene.add(this.terrainMesh);
  }

  // ---------------------------------------------------------------------------
  // SPARKLING HARBOR & RIVER WATER
  // ---------------------------------------------------------------------------
  _initHarborWater() {
    const waterGeo = new THREE.PlaneGeometry(185, 110, 120, 72);
    waterGeo.rotateX(-Math.PI / 2);

    const pos = waterGeo.attributes.position;
    const depths = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      depths[i] = 0.0 - this._sampleTerrainHeight(wx, wz);
    }
    waterGeo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));

    this.waterUniforms = {
      uTime: this.sharedUniforms.uTime,
      uSunDir: this.sharedUniforms.uSunDir,
      uFogColor: this.sharedUniforms.uFogColor,
      uFogDensity: this.sharedUniforms.uFogDensity,
    };

    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        attribute float aDepth;
        varying vec3 vWorldPos;
        varying float vDepth;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vDepth = aDepth;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vWorldPos;
        varying float vDepth;

        void main() {
          if (vDepth <= 0.004) discard;
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec2 p = vWorldPos.xz;
          float rx = cos(p.x * 1.15 - uTime * 0.72 + p.y * 0.75) * 0.022
                   + sin(p.x * 2.65 - uTime * 1.35 - p.y * 1.85) * 0.012;
          float rz = sin(p.x * 0.95 + p.y * 1.95 - uTime * 0.85) * 0.024
                   + cos(p.x * 2.10 - p.y * 2.40 + uTime * 1.15) * 0.010;
          vec3 N = normalize(vec3(rx, 1.0, rz));

          float ndotv = clamp(dot(N, V), 0.0, 1.0);
          float fresnel = 0.08 + 0.84 * pow(1.0 - ndotv, 3.6);

          float depthT = 1.0 - exp(-vDepth * 1.65);
          vec3 body = mix(vec3(0.34, 0.68, 0.68), vec3(0.10, 0.34, 0.45), depthT);

          vec3 R = reflect(-V, N);
          float sunRefl = pow(max(dot(R, uSunDir), 0.0), 4.0);
          vec3 skyRefl = mix(vec3(0.76, 0.85, 0.90), vec3(1.0, 0.88, 0.70), sunRefl * 0.78);
          vec3 col = mix(body, skyRefl, clamp(fresnel * 0.76, 0.0, 0.84));

          float shoreWave = 0.5 + 0.5 * sin(p.x * 1.8 + p.y * 1.5 - uTime * 1.6);
          float foam = smoothstep(0.24, 0.02, vDepth) * (0.48 + shoreWave * 0.36);
          col = mix(col, vec3(0.95, 0.96, 0.92), foam * 0.74);

          vec3 H = normalize(uSunDir + V);
          col += vec3(1.0, 0.92, 0.74) * (pow(max(dot(N, H), 0.0), 48.0) * 0.25 + pow(max(dot(N, H), 0.0), 180.0) * 1.20);

          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
          col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

          float feather = smoothstep(0.004, 0.16, vDepth);
          float alpha = mix(0.45, 0.94, clamp(depthT * 0.55 + fresnel * 0.65 + foam * 0.5, 0.0, 1.0));
          gl_FragColor = vec4(col, alpha * feather);
        }
      `,
    });

    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.y = 0.0;
    this.waterMesh.renderOrder = 2;
    this.scene.add(this.waterMesh);
  }

  // ---------------------------------------------------------------------------
  // DYNAMIC ISLAND WOODLAND & CLUSTERED MAINLAND GROVES
  // ---------------------------------------------------------------------------
  _initWoodlandAndFarms() {
    const rand = mulberry32(4242);

    const trunkGeo = new THREE.CylinderGeometry(0.028, 0.048, 0.28, 5);
    trunkGeo.translate(0, 0.14, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c4738 });

    const crownGeo = new THREE.SphereGeometry(0.26, 8, 6);
    const pos = crownGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const n = 1.0 + Math.sin(x * 11.0 + y * 9.0) * 0.14 + Math.cos(z * 10.0 - y * 7.0) * 0.11;
      pos.setXYZ(i, x * n * 1.12, (y * 0.96 + 0.36) * n, z * n * 1.12);
    }
    crownGeo.computeVertexNormals();
    const crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

    this.islandTrees = [];
    this.staticTrees = [];

    const { nx, ny, landMask } = this.sim;
    for (let y = 2; y < ny - 2; y++) {
      for (let x = 3; x < nx - 3; x++) {
        const idx = y * nx + x;
        if (landMask[idx] < 0.55) continue;
        const groveNoise = Math.sin(x * 0.28 + y * 0.22) * 0.5 + 0.5;
        if (rand() < 0.36 + groveNoise * 0.34) {
          const wx = this.gridToWorldX(x + (rand() - 0.5) * 0.85);
          const wz = this.gridToWorldZ(y + (rand() - 0.5) * 0.85);
          const wy = this._sampleTerrainHeight(wx, wz);
          if (wy < 0.12) continue;
          this.islandTrees.push({
            idx,
            x: wx,
            y: wy - 0.02,
            z: wz,
            sx: 0.72 + rand() * 0.65,
            sy: 0.78 + rand() * 0.72,
            rot: rand() * Math.PI * 2,
            tone: rand(),
            curScale: 1.0,
          });
        }
      }
    }

    const mainlandGroves = [
      [-28, -14.5, 22], [-18, -13.2, 26], [-9, -15.5, 24], [-1, -13.0, 22],
      [7, -15.2, 24], [16, -13.4, 24], [26, -15.0, 22], [-22, -21.0, 18],
      [-5, -22.0, 18], [12, -21.5, 18], [24, -22.5, 16],
      [-24, 14.5, 14], [-13, 14.8, 12], [10, 15.0, 14], [24, 15.0, 12],
    ];
    for (const [gx, gz, cnt] of mainlandGroves) {
      for (let i = 0; i < cnt; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = Math.pow(rand(), 0.72) * 4.8;
        const wx = gx + Math.cos(ang) * rad;
        const wz = gz + Math.sin(ang) * rad * 0.72;
        const wy = this._sampleTerrainHeight(wx, wz);
        if (wy < 0.25) continue;
        this.staticTrees.push({
          x: wx,
          y: wy - 0.04,
          z: wz,
          sx: 0.95 + rand() * 1.25,
          sy: 1.05 + rand() * 1.35,
          rot: rand() * Math.PI * 2,
          tone: rand(),
        });
      }
    }

    const totalTrees = this.islandTrees.length + this.staticTrees.length;
    this.treeTrunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, totalTrees);
    this.treeCrownInst = new THREE.InstancedMesh(crownGeo, crownMat, totalTrees);

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const offset = this.islandTrees.length;
    for (let i = 0; i < this.staticTrees.length; i++) {
      const t = this.staticTrees[i];
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.sx, t.sy, t.sx);
      dummy.updateMatrix();
      this.treeTrunkInst.setMatrixAt(offset + i, dummy.matrix);
      this.treeCrownInst.setMatrixAt(offset + i, dummy.matrix);
      col.setHSL(0.26 + t.tone * 0.11, 0.36 + t.tone * 0.12, 0.30 + t.tone * 0.14);
      this.treeCrownInst.setColorAt(offset + i, col);
    }
    for (let i = 0; i < this.islandTrees.length; i++) {
      const t = this.islandTrees[i];
      col.setHSL(0.24 + t.tone * 0.12, 0.40 + t.tone * 0.14, 0.32 + t.tone * 0.15);
      this.treeCrownInst.setColorAt(i, col);
    }
    if (this.treeCrownInst.instanceColor) this.treeCrownInst.instanceColor.needsUpdate = true;
    this.scene.add(this.treeTrunkInst);
    this.scene.add(this.treeCrownInst);

    // Rural farmsteads scattered across untouched island & mainland
    const cottageGeo = createGabledCottageGeometry();
    const cottageMat = new THREE.MeshLambertMaterial({ vertexColors: true });

    this.islandFarms = [];
    this.mainlandFarms = [];
    for (let y = 4; y < ny - 4; y += 2) {
      for (let x = 6; x < nx - 6; x += 2) {
        const idx = y * nx + x;
        if (landMask[idx] < 0.72) continue;
        if (rand() < 0.22) {
          const wx = this.gridToWorldX(x + (rand() - 0.5) * 0.7);
          const wz = this.gridToWorldZ(y + (rand() - 0.5) * 0.7);
          const wy = this._sampleTerrainHeight(wx, wz);
          if (wy < 0.18) continue;
          this.islandFarms.push({
            idx,
            x: wx,
            y: wy - 0.01,
            z: wz,
            s: 0.22 + rand() * 0.10,
            rot: (rand() - 0.5) * 0.7,
            curScale: 1.0,
          });
        }
      }
    }
    for (let i = 0; i < 24; i++) {
      const wx = -26 + rand() * 52;
      const wz = -12.6 - rand() * 7.5;
      const wy = this._sampleTerrainHeight(wx, wz);
      if (wy < 0.35) continue;
      this.mainlandFarms.push({
        x: wx,
        y: wy - 0.01,
        z: wz,
        s: 0.28 + rand() * 0.12,
        rot: rand() * Math.PI,
      });
    }

    this.farmInst = new THREE.InstancedMesh(
      cottageGeo,
      cottageMat,
      this.islandFarms.length + this.mainlandFarms.length
    );
    const fOff = this.islandFarms.length;
    for (let i = 0; i < this.mainlandFarms.length; i++) {
      const f = this.mainlandFarms[i];
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(0, f.rot, 0);
      dummy.scale.set(f.s, f.s, f.s);
      dummy.updateMatrix();
      this.farmInst.setMatrixAt(fOff + i, dummy.matrix);
    }
    this.scene.add(this.farmInst);
  }

  // ---------------------------------------------------------------------------
  // 3-TIER EVOLVING URBAN ARCHITECTURE WITH CALM SMOOTH OCCUPANCY LIGHTING
  // ---------------------------------------------------------------------------
  _createOccupancyMaterial(baseProps) {
    const mat = new THREE.MeshStandardMaterial(baseProps);
    const warmLit = new THREE.Color(0xffdfa2);
    const dimOff = new THREE.Color(0x141d26);

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWarmLit = { value: warmLit };
      shader.uniforms.uDimOff = { value: dimOff };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           attribute float aOcc;
           varying float vOcc;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vOcc = aOcc;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uWarmLit;
           uniform vec3 uDimOff;
           varying float vOcc;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           // Smooth, calm occupancy lighting: tasteful warm interior glow when full,
           // smoothly darkening to unlit slate glass during Glaeser-Gyourko Decay Lag!
           float lit = smoothstep(0.36, 0.95, vOcc);
           vec3 winCol = mix(uDimOff, uWarmLit, lit);
           float winAmp = mix(0.0, 0.94, lit);
           totalEmissiveRadiance *= winCol * winAmp;`
        );
    };
    return mat;
  }

  _initUrbanBuildingTiers() {
    const brickTex = this._buildFacadeTextures(1825, 'brick');
    const midTex = this._buildFacadeTextures(1895, 'mid');
    const towerTex = this._buildFacadeTextures(1931, 'tower');

    const rand = mulberry32(1904);
    this.buildParcels = [];
    const { nx, ny, landMask } = this.sim;
    for (let y = 2; y < ny - 2; y++) {
      for (let x = 4; x < nx - 4; x++) {
        const idx = y * nx + x;
        if (landMask[idx] < 0.42) continue;
        const wx = this.gridToWorldX(x);
        const wz = this.gridToWorldZ(y);
        const wy = this._sampleTerrainHeight(wx, wz);
        if (wy < 0.08) continue;
        this.buildParcels.push({
          idx,
          x,
          y,
          wx,
          wy,
          wz,
          jx: (rand() - 0.5) * 0.16,
          jz: (rand() - 0.5) * 0.16,
          rot: (rand() - 0.5) * 0.12,
          seed: rand(),
          hueVar: rand(),
          aspect: 0.76 + rand() * 0.42,
        });
      }
    }

    // Tier 1: Horizontal-first outpost cottages & historic brick rowhouses
    const lowGeo = createArchitecturalBoxGeometry();
    this.lowOccArr = new Float32Array(MAX_LOW_RISE);
    this.lowOccAttr = new THREE.InstancedBufferAttribute(this.lowOccArr, 1);
    lowGeo.setAttribute('aOcc', this.lowOccAttr);
    const lowMat = this._createOccupancyMaterial({
      color: 0xffffff,
      map: brickTex.albedoMap,
      emissive: 0xffffff,
      emissiveMap: brickTex.emissiveMap,
      emissiveIntensity: 1.0,
      roughness: 0.76,
      metalness: 0.04,
    });
    this.lowRiseInst = new THREE.InstancedMesh(lowGeo, lowMat, MAX_LOW_RISE);
    this.lowRiseInst.castShadow = true;
    this.lowRiseInst.receiveShadow = true;
    this.scene.add(this.lowRiseInst);

    // Tier 2: Limestone & sandstone mid-rise blocks
    const midGeo = createArchitecturalBoxGeometry();
    this.midOccArr = new Float32Array(MAX_MID_RISE);
    this.midOccAttr = new THREE.InstancedBufferAttribute(this.midOccArr, 1);
    midGeo.setAttribute('aOcc', this.midOccAttr);
    const midMat = this._createOccupancyMaterial({
      color: 0xffffff,
      map: midTex.albedoMap,
      emissive: 0xffffff,
      emissiveMap: midTex.emissiveMap,
      emissiveIntensity: 1.0,
      roughness: 0.62,
      metalness: 0.08,
    });
    this.midRiseInst = new THREE.InstancedMesh(midGeo, midMat, MAX_MID_RISE);
    this.midRiseInst.castShadow = true;
    this.midRiseInst.receiveShadow = true;
    this.scene.add(this.midRiseInst);

    // Tier 3: Stepped Art-Deco vertical skyscrapers + penthouse crowns
    const towerGeo = createArchitecturalBoxGeometry();
    this.towerOccArr = new Float32Array(MAX_TOWERS);
    this.towerOccAttr = new THREE.InstancedBufferAttribute(this.towerOccArr, 1);
    towerGeo.setAttribute('aOcc', this.towerOccAttr);
    const towerMat = this._createOccupancyMaterial({
      color: 0xffffff,
      map: towerTex.albedoMap,
      emissive: 0xffffff,
      emissiveMap: towerTex.emissiveMap,
      emissiveIntensity: 1.0,
      roughness: 0.46,
      metalness: 0.20,
    });
    this.towerInst = new THREE.InstancedMesh(towerGeo, towerMat, MAX_TOWERS);
    this.towerInst.castShadow = true;
    this.towerInst.receiveShadow = true;
    this.scene.add(this.towerInst);

    const crownGeo = createArchitecturalBoxGeometry();
    this.crownOccArr = new Float32Array(MAX_TOWERS);
    this.crownOccAttr = new THREE.InstancedBufferAttribute(this.crownOccArr, 1);
    crownGeo.setAttribute('aOcc', this.crownOccAttr);
    this.crownInst = new THREE.InstancedMesh(crownGeo, towerMat, MAX_TOWERS);
    this.crownInst.castShadow = true;
    this.scene.add(this.crownInst);

    this._dummy = new THREE.Object3D();
    this._colTmp = new THREE.Color();
    this._colLitBrick = new THREE.Color(0xf8e6d4);
    this._colLitCream = new THREE.Color(0xf4ead8);
    this._colLitOchre = new THREE.Color(0xedd6b4);
    this._colDimBrick = new THREE.Color(0x7d8792);
    this._colLitTower = new THREE.Color(0xf8f0e4);
    this._colDimTower = new THREE.Color(0x73818f);
    this._colGlass = new THREE.Color(0xcbdce6);
  }

  // ---------------------------------------------------------------------------
  // SUBTLE CIVIC GROUND ORIGIN MARKER (Clean brass/stone plaza point — NO giant factory!)
  // ---------------------------------------------------------------------------
  _initCivicOriginMarker() {
    this.originGroup = new THREE.Group();

    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xd8cfc0,
      roughness: 0.80,
      metalness: 0.06,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a652,
      roughness: 0.34,
      metalness: 0.72,
    });

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, 0.06, 20), stoneMat);
    disc.position.y = 0.03;
    disc.receiveShadow = true;
    this.originGroup.add(disc);

    const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.39, 24), brassMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.065;
    this.originGroup.add(ring);

    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.14, 12), brassMat);
    pin.position.y = 0.10;
    this.originGroup.add(pin);

    this.scene.add(this.originGroup);
    this._syncOriginMarker();
  }

  _syncOriginMarker() {
    const wx = this.gridToWorldX(this.sim.originX);
    const wz = this.gridToWorldZ(this.sim.originY);
    const wy = Math.max(0.10, this._sampleTerrainHeight(wx, wz));
    this.originGroup.position.set(wx, wy - 0.01, wz);
  }

  // ---------------------------------------------------------------------------
  // DRAGGABLE SUSPENSION BRIDGES (Population & Commerce Flow across South River!)
  // ---------------------------------------------------------------------------
  _createBridgeVisual() {
    const group = new THREE.Group();

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x5d646d,
      roughness: 0.80,
      metalness: 0.14,
    });
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xd4c8b6,
      roughness: 0.70,
      metalness: 0.08,
      emissive: new THREE.Color(0x5a3e18),
      emissiveIntensity: 0.0,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x8e99a4,
      roughness: 0.42,
      metalness: 0.58,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0xb7a78e,
      roughness: 0.36,
      metalness: 0.65,
    });

    // Main roadway span (unit length 1 along Z, scaled dynamically to span river & width = lanes!)
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.10, 1.0), deckMat);
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    // Subtle warm-gold center road divider stripe
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0xf0d48c });
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.045, 0.96), stripeMat);
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.y = 0.055;
    group.add(stripe);

    // Twin Brooklyn-Bridge-inspired stone suspension portals (scaled in X with Bridge Width!)
    const towerGeo = new THREE.BoxGeometry(0.16, 1.55, 0.24);
    const capGeo = new THREE.BoxGeometry(0.22, 0.10, 0.30);
    const makeTower = () => {
      const tL = new THREE.Mesh(towerGeo, stoneMat);
      const tR = new THREE.Mesh(towerGeo, stoneMat);
      const tCapL = new THREE.Mesh(capGeo, stoneMat);
      const tCapR = new THREE.Mesh(capGeo, stoneMat);
      const tBar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.16, 0.22), stoneMat);
      tL.castShadow = true;
      tR.castShadow = true;
      tBar.castShadow = true;
      const g = new THREE.Group();
      g.add(tL, tR, tCapL, tCapR, tBar);
      return { g, tL, tR, tCapL, tCapR, tBar };
    };
    const tw1 = makeTower();
    const tw2 = makeTower();
    group.add(tw1.g, tw2.g);

    // Sleek steel side truss railings
    const railGeo = new THREE.BoxGeometry(0.04, 0.13, 1.0);
    const railL = new THREE.Mesh(railGeo, steelMat);
    const railR = new THREE.Mesh(railGeo, steelMat);
    group.add(railL, railR);

    // Twin graceful parabolic catenary suspension cables (unit span Z in -0.5..+0.5, scaled by spanLen!)
    const cablePts = [
      new THREE.Vector3(0, 0.56, -0.50),
      new THREE.Vector3(0, 0.88, -0.36),
      new THREE.Vector3(0, 1.44, -0.22), // Tower 1 crest (28% along span)
      new THREE.Vector3(0, 0.96, -0.10),
      new THREE.Vector3(0, 0.74, 0.00),  // Mid-channel catenary sag
      new THREE.Vector3(0, 0.96, 0.10),
      new THREE.Vector3(0, 1.44, 0.22),  // Tower 2 crest (72% along span)
      new THREE.Vector3(0, 0.88, 0.36),
      new THREE.Vector3(0, 0.56, 0.50),
    ];
    const cableCurve = new THREE.CatmullRomCurve3(cablePts);
    const cableGeo = new THREE.TubeGeometry(cableCurve, 28, 0.024, 5, false);
    const cableL = new THREE.Mesh(cableGeo, cableMat);
    const cableR = new THREE.Mesh(cableGeo, cableMat);
    group.add(cableL, cableR);

    // Subtle interactive brass grab ring at the island landing end
    const ringGeo = new THREE.PlaneGeometry(2.1, 2.1);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xeeb856,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const landingRing = new THREE.Mesh(ringGeo, ringMat);
    landingRing.renderOrder = 4;
    group.add(landingRing);

    // Invisible drag hitbox covering the bridge span & landing
    const hitGeo = new THREE.BoxGeometry(2.2, 2.0, 1.0);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    group.add(hitMesh);

    return {
      group,
      deck,
      stripe,
      tw1,
      tw2,
      railL,
      railR,
      cableL,
      cableR,
      landingRing,
      ringMat,
      stoneMat,
      hitMesh,
      spanStartZ: 3.5,
      spanEndZ: 11.2,
      deckWidth: 0.8,
      wx: 0,
    };
  }

  _initBridgesAndTraffic() {
    this.bridgeVisuals = [];
    for (let i = 0; i < MAX_BRIDGES; i++) {
      const bv = this._createBridgeVisual();
      bv.hitMesh.userData.bridgeIdx = i;
      bv.group.visible = false;
      this.scene.add(bv.group);
      this.bridgeVisuals.push(bv);
    }

    // Moving commuters/vehicles crossing the bridges (shows flow rate & bridge congestion!)
    const carGeo = new THREE.BoxGeometry(0.09, 0.06, 0.14);
    carGeo.translate(0, 0.03, 0);
    const carMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.bridgeTrafficInst = new THREE.InstancedMesh(carGeo, carMat, N_BRIDGE_CARS);
    this.scene.add(this.bridgeTrafficInst);

    const rand = mulberry32(1883);
    this.bridgeCars = [];
    for (let i = 0; i < N_BRIDGE_CARS; i++) {
      this.bridgeCars.push({
        t: rand(),
        dir: i % 2 === 0 ? -1 : 1, // -1 inbound to island, +1 outbound to mainland
        laneFrac: (rand() - 0.5) * 0.72,
        speed: 0.12 + rand() * 0.10,
        bridgeIdx: i,
      });
    }

    this._syncBridges();
  }

  _syncBridges() {
    const bridges = this.sim.bridges || [];
    const lanes = Math.max(1.0, Math.min(6.0, this.sim.rudderSpacing || 4.0));
    const deckW = 0.28 + lanes * 0.16; // Visually widens cleanly from 0.44 (1 lane) -> 1.24 (6 lanes)!

    for (let i = 0; i < MAX_BRIDGES; i++) {
      const bv = this.bridgeVisuals[i];
      if (i < bridges.length) {
        const br = bridges[i];
        const wx = this.gridToWorldX(br.x);
        const zIsland = this.gridToWorldZ(br.yShore) - 0.45;
        const zMainland = this._southMainlandShoreZ(wx) + 3.4;
        const spanLen = Math.max(4.5, zMainland - zIsland);
        const midZ = (zIsland + zMainland) * 0.5;
        const deckY = 0.46;

        bv.group.visible = true;
        bv.group.position.set(wx, 0, 0);
        bv.wx = wx;
        bv.spanStartZ = zIsland;
        bv.spanEndZ = zMainland;
        bv.deckWidth = deckW;

        bv.deck.position.set(0, deckY, midZ);
        bv.deck.scale.set(deckW, 1.0, spanLen);
        bv.stripe.position.set(0, deckY + 0.056, midZ);
        bv.stripe.scale.set(1.0, spanLen, 1.0);

        const halfW = deckW * 0.5;
        bv.railL.position.set(-halfW + 0.03, deckY + 0.08, midZ);
        bv.railL.scale.set(1.0, 1.0, spanLen);
        bv.railR.position.set(halfW - 0.03, deckY + 0.08, midZ);
        bv.railR.scale.set(1.0, 1.0, spanLen);

        bv.cableL.position.set(-halfW - 0.03, 0, midZ);
        bv.cableL.scale.set(1.0, 1.0, spanLen);
        bv.cableR.position.set(halfW + 0.03, 0, midZ);
        bv.cableR.scale.set(1.0, 1.0, spanLen);

        // Position twin Brooklyn-style stone towers cleanly at 28% and 72% across the water
        const placeTower = (tw, zPos) => {
          tw.g.position.set(0, 0.66, zPos);
          tw.tL.position.set(-halfW - 0.04, 0, 0);
          tw.tR.position.set(halfW + 0.04, 0, 0);
          tw.tCapL.position.set(-halfW - 0.04, 0.80, 0);
          tw.tCapR.position.set(halfW + 0.04, 0.80, 0);
          tw.tBar.position.set(0, 0.58, 0);
          tw.tBar.scale.set(deckW + 0.24, 1.0, 1.0);
        };
        placeTower(bv.tw1, zIsland + spanLen * 0.28);
        placeTower(bv.tw2, zIsland + spanLen * 0.72);

        const landY = Math.max(0.15, this._sampleTerrainHeight(wx, zIsland));
        bv.landingRing.position.set(0, landY + 0.08, zIsland + 0.15);

        bv.hitMesh.position.set(0, deckY + 0.35, midZ);
        bv.hitMesh.scale.set(Math.max(1.2, deckW * 1.4), 1.0, spanLen);

        const isHover = this.hoverTarget === 'bridge' && this.hoverIdx === i;
        const isDrag = this.dragTarget === 'bridge' && this.dragIdx === i;
        bv.stoneMat.emissiveIntensity = isDrag ? 0.36 : isHover ? 0.20 : 0.0;
        bv.ringMat.opacity = isDrag ? 0.85 : isHover ? 0.68 : 0.36;
        bv.ringMat.color.setHex(this.sim.bridgeClosed ? 0xe05844 : 0xeeb856);
      } else {
        bv.group.visible = false;
      }
    }
  }

  _updateBridgeTraffic(dt) {
    const bridges = this.sim.bridges || [];
    const dummy = this._dummy;
    const colTmp = this._colTmp;
    const lanes = Math.max(1.0, Math.min(6.0, this.sim.rudderSpacing || 4.0));
    const activeCount = this.sim.bridgeClosed
      ? 6
      : Math.max(8, Math.min(N_BRIDGE_CARS, Math.round(6 + lanes * 7.5 * bridges.length * 0.6)));

    const freeCol = new THREE.Color(0xfaf0d2);
    const jamCol = new THREE.Color(0xe86c36);

    for (let i = 0; i < N_BRIDGE_CARS; i++) {
      if (i >= activeCount || bridges.length === 0) {
        dummy.scale.set(0.0001, 0.0001, 0.0001);
        dummy.updateMatrix();
        this.bridgeTrafficInst.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const c = this.bridgeCars[i];
      const bIdx = c.bridgeIdx % bridges.length;
      const br = bridges[bIdx];
      const bv = this.bridgeVisuals[bIdx];

      // Slow down traffic visibly when narrow bridge congests or closes!
      const speedMul = this.sim.bridgeClosed ? 0.08 : 1.0 - br.congestionLevel * 0.68;
      c.t = (c.t + dt * c.speed * speedMul * (0.45 + this.sim.pace * 0.75) * c.dir + 1.0) % 1.0;

      const wz = bv.spanStartZ + (bv.spanEndZ - bv.spanStartZ) * c.t;
      const laneSide = c.dir < 0 ? 0.24 : -0.24;
      const wx = bv.wx + (laneSide + c.laneFrac * 0.22) * bv.deckWidth;

      dummy.position.set(wx, 0.52, wz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      this.bridgeTrafficInst.setMatrixAt(i, dummy.matrix);

      colTmp.copy(freeCol).lerp(jamCol, this.sim.bridgeClosed ? 0.9 : br.congestionLevel);
      this.bridgeTrafficInst.setColorAt(i, colTmp);
    }

    this.bridgeTrafficInst.instanceMatrix.needsUpdate = true;
    if (this.bridgeTrafficInst.instanceColor) this.bridgeTrafficInst.instanceColor.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // DRAGGABLE HARBOR DOCKS & INCOMING CARGO BOATS (Resources Supply!)
  // ---------------------------------------------------------------------------
  _initHarborDocksAndBarges() {
    // Timber & stone finger-piers (1..8 active piers reflecting Docks slider!)
    const pierGeo = new THREE.BoxGeometry(0.38, 0.14, 1.95);
    pierGeo.translate(0, 0.10, 0);
    const pierMat = new THREE.MeshStandardMaterial({
      color: 0xa6835c,
      roughness: 0.84,
      metalness: 0.04,
      emissive: new THREE.Color(0x5c3c12),
      emissiveIntensity: 0.0,
    });
    this.pierMat = pierMat;
    this.dockPierInst = new THREE.InstancedMesh(pierGeo, pierMat, MAX_DOCKS);
    this.dockPierInst.castShadow = true;
    this.dockPierInst.receiveShadow = true;
    this.scene.add(this.dockPierInst);

    // Timber pier pilings extending cleanly down into the shallow coastal water
    const pilingGeo = new THREE.BoxGeometry(0.32, 0.45, 0.14);
    pilingGeo.translate(0, -0.14, 0);
    const pilingMat = new THREE.MeshLambertMaterial({ color: 0x5d4a39 });
    this.dockPilingInst = new THREE.InstancedMesh(pilingGeo, pilingMat, MAX_DOCKS * 2);
    this.scene.add(this.dockPilingInst);

    // Warm terracotta harbor cargo warehouses at the head of each dock
    const shedGeo = new THREE.BoxGeometry(0.34, 0.26, 0.44);
    shedGeo.translate(0, 0.26, 0);
    const shedMat = new THREE.MeshStandardMaterial({
      color: 0xc97352,
      roughness: 0.78,
      metalness: 0.04,
    });
    this.dockShedInst = new THREE.InstancedMesh(shedGeo, shedMat, MAX_DOCKS);
    this.dockShedInst.castShadow = true;
    this.scene.add(this.dockShedInst);

    // Subtle seafoam maritime mooring ring & hitbox for dragging the Harbor Dock Cluster along the shore!
    this.dockDragGroup = new THREE.Group();
    const ringGeo = new THREE.PlaneGeometry(3.2, 2.8);
    ringGeo.rotateX(-Math.PI / 2);
    this.dockRingMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0x8adbc8,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dockRing = new THREE.Mesh(ringGeo, this.dockRingMat);
    this.dockRing.position.y = 0.09;
    this.dockRing.renderOrder = 4;
    this.dockDragGroup.add(this.dockRing);

    const hitGeo = new THREE.BoxGeometry(4.8, 1.5, 2.8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.dockHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.dockHitMesh.position.y = 0.4;
    this.dockDragGroup.add(this.dockHitMesh);
    this.scene.add(this.dockDragGroup);

    // Coastal cargo vessels sailing directly into each active foreground harbor dock!
    const hullGeo = new THREE.BoxGeometry(0.68, 0.12, 0.25);
    hullGeo.translate(0, 0.06, 0);
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xf4eee2, roughness: 0.65 });
    this.bargeHullInst = new THREE.InstancedMesh(hullGeo, hullMat, N_BARGES);
    this.bargeHullInst.castShadow = true;
    this.scene.add(this.bargeHullInst);

    const cargoGeo = new THREE.BoxGeometry(0.36, 0.14, 0.18);
    cargoGeo.translate(-0.08, 0.16, 0);
    const cargoMat = new THREE.MeshLambertMaterial({ color: 0xd06844 });
    this.bargeCargoInst = new THREE.InstancedMesh(cargoGeo, cargoMat, N_BARGES);
    this.scene.add(this.bargeCargoInst);

    const cabinGeo = new THREE.BoxGeometry(0.14, 0.16, 0.16);
    cabinGeo.translate(0.20, 0.17, 0);
    const cabinMat = new THREE.MeshLambertMaterial({ color: 0xfff8ec });
    this.bargeCabinInst = new THREE.InstancedMesh(cabinGeo, cabinMat, N_BARGES);
    this.scene.add(this.bargeCabinInst);

    const rand = mulberry32(1825);
    this.barges = [];
    for (let i = 0; i < N_BARGES; i++) {
      this.barges.push({
        t: rand(),
        speed: 0.040 + rand() * 0.036,
        dockIdx: i,
        inbound: i % 2 === 0,
        laneOffset: (rand() - 0.5) * 0.9,
      });
    }

    this._syncDocks();
  }

  _syncDocks() {
    const docks = this.sim.docks || [];
    const dummy = this._dummy;
    const count = Math.min(MAX_DOCKS, docks.length);

    let avgX = 0;
    let avgZ = 0;
    for (let i = 0; i < count; i++) {
      const dk = docks[i];
      const wx = this.gridToWorldX(dk.x);
      const wzShore = this.gridToWorldZ(dk.yShore);
      const wzPier = wzShore + dk.side * 0.78;
      avgX += wx;
      avgZ += wzPier;

      dummy.position.set(wx, 0.06, wzPier);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      this.dockPierInst.setMatrixAt(i, dummy.matrix);

      // Pair of pilings under outer & mid pier
      dummy.position.set(wx, 0.06, wzPier + dk.side * 0.75);
      dummy.updateMatrix();
      this.dockPilingInst.setMatrixAt(i * 2, dummy.matrix);
      dummy.position.set(wx, 0.06, wzPier - dk.side * 0.20);
      dummy.updateMatrix();
      this.dockPilingInst.setMatrixAt(i * 2 + 1, dummy.matrix);

      dummy.position.set(wx, 0.06, wzShore - dk.side * 0.02);
      dummy.updateMatrix();
      this.dockShedInst.setMatrixAt(i, dummy.matrix);
    }

    this.dockPierInst.count = count;
    this.dockPilingInst.count = count * 2;
    this.dockShedInst.count = count;
    this.dockPierInst.instanceMatrix.needsUpdate = true;
    this.dockPilingInst.instanceMatrix.needsUpdate = true;
    this.dockShedInst.instanceMatrix.needsUpdate = true;

    if (count > 0) {
      this.dockDragGroup.visible = true;
      this.dockDragGroup.position.set(avgX / count, 0.04, avgZ / count);
      const spanW = Math.max(2.6, count * 0.85);
      this.dockHitMesh.scale.set(spanW / 4.8, 1.0, 1.0);
      this.dockRing.scale.set(Math.min(1.65, 0.8 + count * 0.10), 1.0, 0.95);
    } else {
      this.dockDragGroup.visible = false;
    }

    const isHover = this.hoverTarget === 'docks';
    const isDrag = this.dragTarget === 'docks';
    this.pierMat.emissiveIntensity = isDrag ? 0.42 : isHover ? 0.24 : 0.0;
    this.dockRingMat.opacity = isDrag ? 0.85 : isHover ? 0.68 : 0.36;
  }

  _updateBarges(dt) {
    const docks = this.sim.docks || [];
    const dummy = this._dummy;
    // Physically scale number of active cargo boats right alongside the number of Docks!
    const activeBoats = Math.min(N_BARGES, Math.max(2, docks.length * 2 + 2));
    const firstBridgeX = this.sim.bridges && this.sim.bridges.length > 0 ? this.sim.bridges[0].x : 27.5;

    for (let i = 0; i < N_BARGES; i++) {
      if (i >= activeBoats || docks.length === 0) {
        dummy.scale.set(0.0001, 0.0001, 0.0001);
        dummy.updateMatrix();
        this.bargeHullInst.setMatrixAt(i, dummy.matrix);
        this.bargeCargoInst.setMatrixAt(i, dummy.matrix);
        this.bargeCabinInst.setMatrixAt(i, dummy.matrix);
        continue;
      }

      const b = this.barges[i];
      const dk = docks[b.dockIdx % docks.length];
      b.t = (b.t + dt * b.speed * (0.45 + this.sim.pace * 0.70)) % 1.0;

      const u = b.inbound ? b.t : 1.0 - b.t;
      // Approach cleanly from open water on the same side of the nearest bridge (never clipping bridge piers!)
      const fromWest = dk.side > 0 ? dk.x <= firstBridgeX + 1.5 : i % 3 !== 0;
      const startX = fromWest ? -23.5 : 23.5;
      const targetX = this.gridToWorldX(dk.x);
      const targetZ = this.gridToWorldZ(dk.yShore) + dk.side * 1.98;
      const channelZ = targetZ + dk.side * (1.85 + b.laneOffset);

      // Smooth S-curve harbor approach directly to the pier nose!
      const curve = Math.pow(u, 0.84);
      const wx = startX + (targetX - startX) * curve;
      const wz = channelZ + (targetZ - channelZ) * Math.pow(u, 1.9);

      const uNext = Math.min(1.0, u + 0.02);
      const nWx = startX + (targetX - startX) * Math.pow(uNext, 0.84);
      const nWz = channelZ + (targetZ - channelZ) * Math.pow(uNext, 1.9);
      const yaw = Math.atan2(-(nWz - wz), nWx - wx) + (b.inbound ? 0 : Math.PI);

      const fade = Math.sin(b.t * Math.PI);
      const sc = 0.62 + 0.38 * Math.min(1.0, fade * 3.2);

      dummy.position.set(wx, 0.02 + Math.sin(this.time * 2.2 + i) * 0.012, wz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      this.bargeHullInst.setMatrixAt(i, dummy.matrix);
      this.bargeCargoInst.setMatrixAt(i, dummy.matrix);
      this.bargeCabinInst.setMatrixAt(i, dummy.matrix);
    }

    this.bargeHullInst.instanceMatrix.needsUpdate = true;
    this.bargeCargoInst.instanceMatrix.needsUpdate = true;
    this.bargeCabinInst.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // DRAGGABLE AMBER CENSUS PROBE
  // ---------------------------------------------------------------------------
  _initCensusProbe() {
    this.probeGroup = new THREE.Group();

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4a254,
      roughness: 0.28,
      metalness: 0.78,
    });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.12, 12), brassMat);
    base.position.y = 0.06;
    base.castShadow = true;
    this.probeGroup.add(base);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.046, 2.35, 10), brassMat);
    mast.position.y = 1.24;
    mast.castShadow = true;
    this.probeGroup.add(mast);

    this.probeOrbMat = new THREE.MeshStandardMaterial({
      color: 0xf06d2e,
      emissive: new THREE.Color(0xd94f14),
      emissiveIntensity: 0.55,
      roughness: 0.24,
      metalness: 0.16,
    });
    this.probeOrb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 12), this.probeOrbMat);
    this.probeOrb.position.y = 2.46;
    this.probeGroup.add(this.probeOrb);

    const ringGeo = new THREE.PlaneGeometry(1.55, 1.55);
    ringGeo.rotateX(-Math.PI / 2);
    this.probeRingMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xff9448,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.probeRing = new THREE.Mesh(ringGeo, this.probeRingMat);
    this.probeRing.position.y = 0.08;
    this.probeRing.renderOrder = 5;
    this.probeGroup.add(this.probeRing);

    const needleGeo = new THREE.ConeGeometry(0.06, 0.46, 10);
    needleGeo.rotateZ(-Math.PI / 2);
    needleGeo.translate(0.36, 0.36, 0);
    const needleMat = new THREE.MeshStandardMaterial({
      color: 0xe66426,
      roughness: 0.30,
      metalness: 0.14,
    });
    this.probeNeedle = new THREE.Mesh(needleGeo, needleMat);
    this.probeGroup.add(this.probeNeedle);

    const hitGeo = new THREE.CylinderGeometry(1.0, 1.0, 3.0, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.probeHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.probeHitMesh.position.y = 1.1;
    this.probeGroup.add(this.probeHitMesh);

    this.scene.add(this.probeGroup);
    this._syncProbeMesh(0);
  }

  _syncProbeMesh(localGrowth) {
    const wx = this.gridToWorldX(this.probeGx);
    const wz = this.gridToWorldZ(this.probeGy);
    const wy = Math.max(0.10, this._sampleTerrainHeight(wx, wz));
    this.probeGroup.position.set(wx, wy, wz);

    const targetAng = Math.max(-1.25, Math.min(1.25, localGrowth * 14.0));
    this.probeNeedle.rotation.y += (targetAng - this.probeNeedle.rotation.y) * 0.18;

    const s = 1.0 + Math.sin(this.time * 2.4) * 0.14;
    this.probeRing.scale.set(s, 1, s);
  }

  _markInteracted() {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.onFirstInteract();
    }
  }

  // ---------------------------------------------------------------------------
  // OPTION A INTERACTION: DRAG AMBER PROBE, ANY BRIDGE, OR THE HARBOR DOCK CLUSTER!
  // ---------------------------------------------------------------------------
  _initPointerEvents() {
    const dom = this.renderer.domElement;

    const updateNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickInteractive = () => {
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      if (this.raycaster.intersectObject(this.probeHitMesh, false).length > 0) {
        return { type: 'probe', idx: -1 };
      }
      const activeBridgeHits = this.bridgeVisuals
        .filter((bv) => bv.group.visible)
        .map((bv) => bv.hitMesh);
      const bHits = this.raycaster.intersectObjects(activeBridgeHits, false);
      if (bHits.length > 0) {
        return { type: 'bridge', idx: bHits[0].object.userData.bridgeIdx ?? 0 };
      }
      if (
        this.dockDragGroup.visible &&
        this.raycaster.intersectObject(this.dockHitMesh, false).length > 0
      ) {
        return { type: 'docks', idx: 0 };
      }
      return null;
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      updateNDC(e);
      const picked = pickInteractive();
      if (picked) {
        this.dragTarget = picked.type;
        this.dragIdx = picked.idx;
        this.controls.enabled = false;
        if (picked.type === 'probe') this.probeOrbMat.emissiveIntensity = 1.05;
        this.container.classList.add('is-probe-hover');
        this._markInteracted();
        this._syncBridges();
        this._syncDocks();
        this.markDirty();
        e.stopPropagation();
      }
    };

    this._onPointerMove = (e) => {
      updateNDC(e);

      if (this.dragTarget) {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        if (this.raycaster.ray.intersectPlane(this.groundPlane, this.dragHitPoint)) {
          const gx = this.worldToGridX(this.dragHitPoint.x);
          const gy = this.worldToGridY(this.dragHitPoint.z);
          if (this.dragTarget === 'probe') {
            this.setProbeGridPos(gx, gy);
            this.onProbeMove(this.probeGx, this.probeGy);
          } else if (this.dragTarget === 'bridge') {
            this.sim.setBridgePos(this.dragIdx, gx);
            this._syncOriginMarker();
            this._syncBridges();
            this.onRockMove(this.sim.rockX, this.sim.rockY);
            this.markDirty();
          } else if (this.dragTarget === 'docks') {
            this.sim.setDockAnchorPos(gx, gy);
            this._syncDocks();
            this.onRockMove(this.sim.dockAnchorX, gy);
            this.markDirty();
          }
        }
        return;
      }

      const hovered = pickInteractive();
      const hType = hovered ? hovered.type : null;
      const hIdx = hovered ? hovered.idx : -1;
      if (hType !== this.hoverTarget || hIdx !== this.hoverIdx) {
        this.hoverTarget = hType;
        this.hoverIdx = hIdx;
        this.container.classList.toggle('is-probe-hover', hType !== null);
        this.probeOrbMat.emissiveIntensity = hType === 'probe' ? 0.85 : 0.55;
        this._syncBridges();
        this._syncDocks();
        this.markDirty();
      }
    };

    this._onEndDrag = () => {
      if (this.dragTarget) {
        this.dragTarget = null;
        this.controls.enabled = true;
        this.probeOrbMat.emissiveIntensity = this.hoverTarget === 'probe' ? 0.85 : 0.55;
        this._syncBridges();
        this._syncDocks();
        this.markDirty();
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    dom.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onEndDrag);
    window.addEventListener('pointercancel', this._onEndDrag);
  }

  resize() {
    if (this._disposed) return;
    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _updateCityTexture() {
    const { size, built, rural, vacancyYears, occupancy } = this.sim;
    const decayLag = Math.max(2.0, this.sim.current || 10.0);
    const data = this.texData;
    for (let i = 0; i < size; i++) {
      const o = i * 4;
      data[o] = Math.max(0, Math.min(255, (built[i] / 3.4) * 255));
      data[o + 1] = Math.max(0, Math.min(255, rural[i] * 255));
      data[o + 2] = Math.max(0, Math.min(255, (vacancyYears[i] / decayLag) * 255));
      data[o + 3] = Math.max(0, Math.min(255, occupancy[i] * 200));
    }
    this.cityTex.needsUpdate = true;
  }

  _updateWoodlandAndFarms() {
    const { built, bridges } = this.sim;
    const dummy = this._dummy;

    for (let i = 0; i < this.islandTrees.length; i++) {
      const t = this.islandTrees[i];
      let clear = smoothstep(0.18, 0.04, built[t.idx]);
      for (let bIdx = 0; bIdx < bridges.length; bIdx++) {
        const bx = this.gridToWorldX(bridges[bIdx].x);
        const bz = this.gridToWorldZ(bridges[bIdx].y);
        const d = Math.hypot(t.x - bx, t.z - bz);
        if (d < 1.1) clear *= smoothstep(0.65, 1.1, d);
      }
      t.curScale += (clear - t.curScale) * 0.10;
      const sc = t.curScale > 0.02 ? t.curScale : 0.0001;
      dummy.position.set(t.x, t.y, t.z);
      dummy.rotation.set(0, t.rot, 0);
      dummy.scale.set(t.sx * sc, t.sy * sc, t.sx * sc);
      dummy.updateMatrix();
      this.treeTrunkInst.setMatrixAt(i, dummy.matrix);
      this.treeCrownInst.setMatrixAt(i, dummy.matrix);
    }
    this.treeTrunkInst.instanceMatrix.needsUpdate = true;
    this.treeCrownInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.islandFarms.length; i++) {
      const f = this.islandFarms[i];
      const clear = smoothstep(0.22, 0.06, built[f.idx]);
      f.curScale += (clear - f.curScale) * 0.10;
      const sc = f.curScale > 0.02 ? f.s * f.curScale : 0.0001;
      dummy.position.set(f.x, f.y, f.z);
      dummy.rotation.set(0, f.rot, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      this.farmInst.setMatrixAt(i, dummy.matrix);
    }
    this.farmInst.instanceMatrix.needsUpdate = true;
  }

  _updateUrbanBuildings() {
    const { built, occupancy } = this.sim;
    const parcels = this.buildParcels;
    const dummy = this._dummy;
    const colTmp = this._colTmp;

    let lowCount = 0;
    let midCount = 0;
    let towerCount = 0;

    for (let i = 0; i < parcels.length; i++) {
      const p = parcels[i];
      const b = built[p.idx];
      if (b < 0.08) continue;

      // Crisp sunlit Manhattan boulevards & occasional leafy neighborhood squares
      if (p.x % 7 === 0 && p.seed < 0.78) continue;
      if (p.seed > 0.91 && b < 1.30) continue;

      // Keep subtle tiny circle right around the ground origin pin clear
      const dOrig2 = (p.x - this.sim.originX) ** 2 + (p.y - this.sim.originY) ** 2;
      if (dOrig2 < 1.35) continue;

      // Smooth low-pass filtered occupancy (0 = darkened vacant shell during Decay Lag, 1 = warmly lit!)
      const occ = Math.max(0.0, Math.min(1.15, occupancy[p.idx]));
      const litNorm = smoothstep(0.36, 0.95, occ);

      const wx = p.wx + p.jx * 0.85;
      const wz = p.wz + p.jz * 0.85;

      if (b < 0.68 && lowCount < MAX_LOW_RISE) {
        // Tier 1: Horizontal-first cottages & historic brick/brownstone rowhouses with natural height diversity!
        const t = smoothstep(0.08, 0.68, b);
        const w = 0.21 + t * (0.14 + p.hueVar * 0.06);
        const d = w * p.aspect;
        const h = 0.13 + t * (0.20 + p.seed * 0.34);

        dummy.position.set(wx, p.wy - 0.02, wz);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        this.lowRiseInst.setMatrixAt(lowCount, dummy.matrix);

        // Warm historic neighborhood palette (terracotta, ochre brownstone, warm cream) calming to cool stone when vacant
        const litTone =
          p.hueVar < 0.36 ? this._colLitBrick : p.hueVar < 0.72 ? this._colLitOchre : this._colLitCream;
        colTmp.copy(this._colDimBrick).lerp(litTone, litNorm);
        this.lowRiseInst.setColorAt(lowCount, colTmp);
        this.lowOccArr[lowCount] = occ;
        lowCount++;
      } else if (b < 1.04 && midCount < MAX_MID_RISE) {
        // Tier 2: Limestone & sandstone mid-rise shoulders (emerging once horizontal bounds fill!)
        const t = smoothstep(0.62, 1.04, b);
        const w = 0.30 + t * 0.09;
        const d = w * (0.82 + p.seed * 0.26);
        const h = 0.44 + t * 0.54 * (0.68 + p.seed * 0.58);

        dummy.position.set(wx, p.wy - 0.02, wz);
        dummy.rotation.set(0, p.rot * 0.28, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        this.midRiseInst.setMatrixAt(midCount, dummy.matrix);

        colTmp.copy(this._colDimTower).lerp(this._colLitTower, litNorm);
        if (p.seed < 0.28) colTmp.offsetHSL(-0.04, 0.07, -0.04);
        this.midRiseInst.setColorAt(midCount, colTmp);
        this.midOccArr[midCount] = occ;
        midCount++;
      } else if (towerCount < MAX_TOWERS) {
        // Tier 3: Soaring stepped Art-Deco vertical skyscrapers (iconic Manhattan peak silhouette!)
        const t = Math.min(1.0, (b - 1.00) / 0.98);
        const isLandmark = p.seed > 0.68;
        const w = 0.31 + t * 0.09;
        const d = w * (0.84 + p.seed * 0.22);
        const peakGain = isLandmark ? 2.55 + p.seed * 1.45 : 1.10 + p.seed * 1.15;
        const h = 0.96 + Math.pow(t, 1.15) * peakGain;

        dummy.position.set(wx, p.wy - 0.02, wz);
        dummy.rotation.set(0, p.rot * 0.14, 0);
        dummy.scale.set(w, h, d);
        dummy.updateMatrix();
        this.towerInst.setMatrixAt(towerCount, dummy.matrix);

        colTmp.copy(this._colDimTower).lerp(this._colLitTower, litNorm);
        if (p.seed > 0.62 && litNorm > 0.45) colTmp.lerp(this._colGlass, 0.28);
        this.towerInst.setColorAt(towerCount, colTmp);
        this.towerOccArr[towerCount] = occ;

        const crownH = h * (isLandmark ? 0.30 + p.seed * 0.14 : 0.22 + p.seed * 0.10) * smoothstep(0.08, 0.42, t);
        const hasCrown = crownH > 0.05;
        dummy.position.set(wx, p.wy - 0.03 + h, wz);
        dummy.scale.set(hasCrown ? w * 0.54 : 0.001, hasCrown ? crownH : 0.001, hasCrown ? d * 0.54 : 0.001);
        dummy.updateMatrix();
        this.crownInst.setMatrixAt(towerCount, dummy.matrix);
        this.crownInst.setColorAt(towerCount, colTmp);
        this.crownOccArr[towerCount] = occ;

        towerCount++;
      }
    }

    this.lowRiseInst.count = lowCount;
    this.midRiseInst.count = midCount;
    this.towerInst.count = towerCount;
    this.crownInst.count = towerCount;

    this.lowRiseInst.instanceMatrix.needsUpdate = true;
    this.midRiseInst.instanceMatrix.needsUpdate = true;
    this.towerInst.instanceMatrix.needsUpdate = true;
    this.crownInst.instanceMatrix.needsUpdate = true;

    if (this.lowRiseInst.instanceColor) this.lowRiseInst.instanceColor.needsUpdate = true;
    if (this.midRiseInst.instanceColor) this.midRiseInst.instanceColor.needsUpdate = true;
    if (this.towerInst.instanceColor) this.towerInst.instanceColor.needsUpdate = true;
    if (this.crownInst.instanceColor) this.crownInst.instanceColor.needsUpdate = true;

    this.lowOccAttr.needsUpdate = true;
    this.midOccAttr.needsUpdate = true;
    this.towerOccAttr.needsUpdate = true;
    this.crownOccAttr.needsUpdate = true;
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

  primeStreamlines() {
    this._updateCityTexture();
    this._updateWoodlandAndFarms();
    this._updateUrbanBuildings();
    this._syncOriginMarker();
    this._syncBridges();
    this._syncDocks();
    this._updateBridgeTraffic(0.016);
    this._updateBarges(0.016);
    this.markDirty();
  }

  render(dt, isPaused, probeVy) {
    if (this._disposed) return;
    this.controls.update();

    if (isPaused) {
      if (this.pulseRings.length > 0) {
        this._updatePulseRings(dt);
        this._needsRender = true;
      }
      if (!this._needsRender) return;
      this._needsRender = false;
      this._updateCityTexture();
      this._updateWoodlandAndFarms();
      this._updateUrbanBuildings();
      this._syncOriginMarker();
      this._syncBridges();
      this._syncDocks();
      this._syncProbeMesh(probeVy);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this._frameCount++;
    this.sharedUniforms.uTime.value = this.time;

    this._updateCityTexture();
    this._updateWoodlandAndFarms();
    this._updateUrbanBuildings();
    this._syncOriginMarker();
    this._syncBridges();
    this._syncDocks();
    this._updateBridgeTraffic(dt);
    this._updateBarges(dt);
    this._syncProbeMesh(probeVy);
    this._updatePulseRings(dt);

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

    for (const tex of this._textures) tex.dispose();
    this._textures.length = 0;
    if (this.cityTex) this.cityTex.dispose();

    if (this.renderer) {
      this.renderer.dispose();
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
  }
}
