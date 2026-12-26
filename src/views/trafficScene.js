import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ROAD_LEN, NUM_LANES, MERGE_X, RAMP_LEN } from '../sim/trafficSim.js';

// Stylized Miniature Aerial Helicopter View of the LA I-405 Freeway
// -----------------------------------------------------------------------------
// - Warm golden-hour coastal-sage faceted hillside & concrete sound walls
// - 4-lane asphalt freeway + curving right-side zipper-merge on-ramp
// - Instanced stylized low-poly cars with vivid glowing crimson brake lights & trails
// - Feathered diagonal Sun Glare beam, Lane-0 Fender Bender with hazard cones,
//   and draggable Overhead Speed Sensor Gantry probe synced to the Phase Manifold.

const HALF_ROAD = ROAD_LEN * 0.5;   // 36.0
const LANE_W = 1.68;
const ROAD_W = NUM_LANES * LANE_W + 1.1; // ~7.82
const MAX_CARS = 190;

// Map lane index (0 = top outer merge lane, 3 = bottom inner fast lane) to world Z
function laneToZ(lane) {
  return (lane - (NUM_LANES - 1) * 0.5) * LANE_W;
}

function simXToWorldX(sx) {
  return sx - HALF_ROAD;
}

// Evaluate smooth cubic Bezier curve for the curving LA on-ramp joining Lane 0 at MERGE_X
function sampleRampPose(s) {
  const t = Math.max(0, Math.min(1, s / RAMP_LEN));
  const mergeWorldX = simXToWorldX(MERGE_X);
  const lane0Z = laneToZ(0);

  // Ramp sweeps tangentially into the parallel acceleration apron right outside Lane 0 (z = lane0Z - 1.14)
  // matching the exact visualLane = -0.68 handoff with zero side-clipping while waiting to merge!
  const p0x = mergeWorldX - 18.0;
  const p0z = lane0Z - 16.5;
  const p1x = mergeWorldX - 13.5;
  const p1z = lane0Z - 6.8;
  const p2x = mergeWorldX - 6.8;
  const p2z = lane0Z - 1.95;
  const p3x = mergeWorldX;
  const p3z = lane0Z - 1.14;

  const u = 1 - t;
  const x = u * u * u * p0x + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * p3x;
  const z = u * u * u * p0z + 3 * u * u * t * p1z + 3 * u * t * t * p2z + t * t * t * p3z;

  const dx =
    3 * u * u * (p1x - p0x) +
    6 * u * t * (p2x - p1x) +
    3 * t * t * (p3x - p2x);
  const dz =
    3 * u * u * (p1z - p0z) +
    6 * u * t * (p2z - p1z) +
    3 * t * t * (p3z - p2z);

  const yaw = Math.atan2(-dz, dx);
  return { x, z, yaw };
}

// Refined architectural car body palette (warm LA golden-hour lookdev)
const CAR_PALETTE = [
  new THREE.Color('#e4dfd4'), // Warm pearl ivory
  new THREE.Color('#6b8896'), // Coastal slate blue
  new THREE.Color('#c87b54'), // Warm terracotta
  new THREE.Color('#d6b267'), // Golden ochre
  new THREE.Color('#5a6e64'), // Sage charcoal
  new THREE.Color('#8e9da6'), // Silver mist
  new THREE.Color('#b85d4d'), // Clay rust
  new THREE.Color('#465460'), // Deep graphite
];

const VAN_COLOR = new THREE.Color('#f2eee6');

function makeBrakeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  // Elongated soft red streak trailing behind the rear bumper
  const g = ctx.createRadialGradient(96, 32, 4, 68, 32, 60);
  g.addColorStop(0.0, 'rgba(255, 76, 56, 0.95)');
  g.addColorStop(0.32, 'rgba(245, 42, 32, 0.56)');
  g.addColorStop(0.70, 'rgba(215, 22, 22, 0.16)');
  g.addColorStop(1.0, 'rgba(180, 12, 12, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAsphaltTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');

  // Warm sun-baked LA asphalt base
  ctx.fillStyle = '#53585e';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle tire-wear longitudinal tracks along the 4 lanes
  for (let l = 0; l < NUM_LANES; l++) {
    const cy = ((l + 0.5) / NUM_LANES) * 256;
    const gr = ctx.createLinearGradient(0, cy - 26, 0, cy + 26);
    gr.addColorStop(0, 'rgba(28, 31, 35, 0.0)');
    gr.addColorStop(0.35, 'rgba(26, 29, 34, 0.14)');
    gr.addColorStop(0.5, 'rgba(34, 38, 43, 0.05)');
    gr.addColorStop(0.65, 'rgba(26, 29, 34, 0.14)');
    gr.addColorStop(1, 'rgba(28, 31, 35, 0.0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, cy - 26, 512, 52);
  }

  // Fine mineral grain
  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 256;
    const v = 72 + Math.floor(Math.random() * 34);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.16)`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Solid crisp white outer shoulder lines
  ctx.fillStyle = 'rgba(244, 240, 230, 0.88)';
  ctx.fillRect(0, 10, 512, 4);
  ctx.fillRect(0, 242, 512, 4);

  // Dashed lane dividers between lanes 0-1, 1-2, 2-3
  ctx.fillStyle = 'rgba(242, 238, 228, 0.82)';
  for (let l = 1; l < NUM_LANES; l++) {
    const y = Math.round((l / NUM_LANES) * 256) - 2;
    for (let x = 14; x < 512; x += 64) {
      ctx.fillRect(x, y, 26, 3.2);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(9, 1);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class TrafficScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.callbacks = callbacks;

    this.probeGx = sim.nx * 0.34;
    this.probeGy = sim.ny * 0.5;
    this._dirty = true;
    this._time = 0;

    this._dragTarget = null; // 'probe' | 'glare' | 'wreck' | null
    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._roadPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._hitPoint = new THREE.Vector3();

    this._dummy = new THREE.Object3D();
    this._colorTmp = new THREE.Color();

    this._initRendererAndCamera();
    this._initLighting();
    this._initTerrainAndFreeway();
    this._initCarInstancedMeshes();
    this._initSunGlare();
    this._initFenderBender();
    this._initProbeGantry();
    this._initShockwaveHighlight();
    this._initBrakeTapRing();
    this._initPointerHandlers();

    this.resize();
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#d6d2c0');
    // Crystal-clear California sunshine (gentle horizon fade only far beyond the entire 405!)
    this.scene.fog = new THREE.Fog('#d6d2c0', 145, 340);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 440);
    // Crisp aerial helicopter POV showing both the stop-and-go jam and wide-open road ahead,
    // with generous scroll zoom-out to inspect the entire 72-unit freeway at once!
    this.camera.position.set(-1.5, 34.0, 38.0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(5.2, 0.0, -0.6);
    this.controls.minDistance = 12;
    this.controls.maxDistance = 142;
    this.controls.maxPolarAngle = Math.PI * 0.45;
    this.controls.minPolarAngle = 0.16;
    this.controls.update();

    this.controls.addEventListener('change', () => {
      this._dirty = true;
    });
    this.controls.addEventListener('start', () => {
      if (this.callbacks.onFirstInteract) this.callbacks.onFirstInteract();
    });
  }

  _initLighting() {
    const hemi = new THREE.HemisphereLight('#fff7e8', '#7c856b', 1.05);
    this.scene.add(hemi);

    // Crisp sunlit late-afternoon California key light
    const sun = new THREE.DirectionalLight('#ffebd0', 1.72);
    sun.position.set(28, 36, -18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -46;
    sun.shadow.camera.right = 46;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 116;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight('#bdd6ea', 0.48);
    fill.position.set(-24, 16, 26);
    this.scene.add(fill);
  }

  _initTerrainAndFreeway() {
    // 1. Expansive faceted coastal-sage Sepulveda Pass hillside (stays seamless even zoomed way out!)
    const terrainGeo = new THREE.PlaneGeometry(280, 190, 56, 38);
    terrainGeo.rotateX(-Math.PI / 2);
    const pos = terrainGeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLow = new THREE.Color('#c4bc8e');
    const cMid = new THREE.Color('#b0b07a');
    const cHigh = new THREE.Color('#8a9a66');

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      // Keep a flat graded corridor for the 4-lane freeway + curved on-ramp!
      const roadClear = Math.max(0, Math.abs(vz) - (ROAD_W * 0.5 + 1.8));
      const rampRefX = simXToWorldX(MERGE_X) - 10.5;
      const rampClear =
        vz < -ROAD_W * 0.5 && vx > rampRefX - 10 && vx < simXToWorldX(MERGE_X) + 4
          ? Math.max(0, Math.hypot((vx - rampRefX) * 0.55, vz + 10.0) - 7.0)
          : 10.0;
      const flatFactor = Math.min(1.0, Math.min(roadClear / 5.5, rampClear / 4.5));

      const hill =
        (Math.sin(vx * 0.095 + vz * 0.08) * 2.6 +
          Math.cos(vx * 0.06 - vz * 0.12) * 2.3 +
          Math.sin(vx * 0.21 + vz * 0.18) * 0.72) *
        flatFactor;
      const y = -0.14 + Math.max(0, hill + flatFactor * 1.45);
      pos.setY(i, y);

      const tCol = Math.max(0, Math.min(1, y / 4.5));
      const col = cLow.clone().lerp(tCol > 0.52 ? cHigh : cMid, Math.min(1, tCol * 1.45));
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.0,
      flatShading: true,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.receiveShadow = true;
    this.scene.add(terrain);

    // 2. Main 4-lane asphalt freeway deck
    const asphaltTex = makeAsphaltTexture();
    const roadGeo = new THREE.PlaneGeometry(ROAD_LEN + 26, ROAD_W);
    roadGeo.rotateX(-Math.PI / 2);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: 0.84,
      metalness: 0.04,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.position.y = 0.01;
    roadMesh.receiveShadow = true;
    this.scene.add(roadMesh);

    // 3. Curved LA On-Ramp ribbon joining Lane 0 at MERGE_X
    const rampSegs = 32;
    const rampW = 2.05;
    const rVerts = [];
    const rIndices = [];
    for (let i = 0; i <= rampSegs; i++) {
      const s = (i / rampSegs) * RAMP_LEN;
      const p = sampleRampPose(s);
      const nx = Math.sin(p.yaw);
      const nz = Math.cos(p.yaw);
      const half = rampW * 0.5;
      rVerts.push(p.x - nx * half, 0.014, p.z - nz * half);
      rVerts.push(p.x + nx * half, 0.014, p.z + nz * half);
      if (i < rampSegs) {
        const a = i * 2;
        rIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const rampGeo = new THREE.BufferGeometry();
    rampGeo.setAttribute('position', new THREE.Float32BufferAttribute(rVerts, 3));
    rampGeo.setIndex(rIndices);
    rampGeo.computeVertexNormals();
    const rampMat = new THREE.MeshStandardMaterial({
      color: '#5a5f66',
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const rampMesh = new THREE.Mesh(rampGeo, rampMat);
    rampMesh.receiveShadow = true;
    this.scene.add(rampMesh);

    // Clean painted white merge nose tucked neatly on the upper shoulder (zero lane overlap!)
    const goreGeo = new THREE.PlaneGeometry(3.8, 0.14);
    goreGeo.rotateX(-Math.PI / 2);
    const goreMat = new THREE.MeshBasicMaterial({ color: '#ece8dc', transparent: true, opacity: 0.76 });
    const gore = new THREE.Mesh(goreGeo, goreMat);
    gore.position.set(simXToWorldX(MERGE_X) - 5.2, 0.022, -ROAD_W * 0.5 - 0.18);
    gore.rotation.y = 0.28;
    this.scene.add(gore);

    // 4. Architectural Concrete Sound Walls with vertical ribs along top & bottom freeway edges
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#cfc7b5',
      roughness: 0.88,
      metalness: 0.02,
    });
    const postMat = new THREE.MeshStandardMaterial({
      color: '#b4ac9b',
      roughness: 0.84,
      metalness: 0.04,
    });

    const addWallRun = (xStart, xEnd, zPos) => {
      const len = xEnd - xStart;
      if (len < 1) return;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(len, 0.92, 0.26), wallMat);
      wall.position.set((xStart + xEnd) * 0.5, 0.46, zPos);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);

      const posts = Math.floor(len / 4.2);
      const postGeo = new THREE.BoxGeometry(0.18, 0.98, 0.34);
      for (let i = 0; i <= posts; i++) {
        const px = xStart + (i / Math.max(1, posts)) * len;
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(px, 0.49, zPos);
        this.scene.add(post);
      }
    };

    const zTop = -ROAD_W * 0.5 - 0.18;
    const zBot = ROAD_W * 0.5 + 0.18;
    const mergeGapLeft = simXToWorldX(MERGE_X) - 7.8;
    const mergeGapRight = simXToWorldX(MERGE_X) + 5.2;

    // Paved acceleration apron strip along the merge opening so ramp cars glide onto Lane 0 cleanly
    const apronGeo = new THREE.PlaneGeometry(7.6, 1.85);
    apronGeo.rotateX(-Math.PI / 2);
    const apron = new THREE.Mesh(apronGeo, rampMat);
    apron.position.set(simXToWorldX(MERGE_X) + 1.6, 0.013, -ROAD_W * 0.5 - 0.52);
    apron.receiveShadow = true;
    this.scene.add(apron);

    addWallRun(-HALF_ROAD - 13, mergeGapLeft, zTop);
    addWallRun(mergeGapRight, HALF_ROAD + 13, zTop);
    addWallRun(-HALF_ROAD - 13, HALF_ROAD + 13, zBot);

    // Yellow crash-attenuator drum right at the on-ramp merge nose (iconic 405 detail!)
    const drum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.34, 0.62, 12),
      new THREE.MeshStandardMaterial({ color: '#e0b342', roughness: 0.55 })
    );
    drum.position.set(mergeGapLeft - 0.15, 0.31, zTop - 0.38);
    drum.castShadow = true;
    this.scene.add(drum);

    // 5. Minimal low-poly Southern California olive/cypress trees & scrub boulders on the hills
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a634c', roughness: 0.9 });
    const leafMat1 = new THREE.MeshStandardMaterial({ color: '#6e804e', roughness: 0.85, flatShading: true });
    const leafMat2 = new THREE.MeshStandardMaterial({ color: '#86925c', roughness: 0.85, flatShading: true });
    const treePositions = [
      [-26, -12.5, 1.25],
      [-21, -9.2, 1.05],
      [-16, -15.4, 1.02],
      [-11, -10.5, 0.88],
      [13, -10.2, 1.18],
      [19, -14.2, 1.12],
      [25, -8.8, 0.95],
      [-24, 10.4, 1.15],
      [-15, 13.5, 1.05],
      [-8, 9.8, 0.92],
      [2, 11.4, 1.22],
      [11, 13.8, 0.96],
      [18, 9.6, 1.08],
      [26, 12.2, 1.12],
      [-4, -17.5, 0.88],
      [8, -15.2, 0.82],
    ];
    const crownGeo = new THREE.IcosahedronGeometry(1.05, 0);
    const trunkGeo = new THREE.CylinderGeometry(0.11, 0.16, 1.0, 6);
    for (let i = 0; i < treePositions.length; i++) {
      const [tx, tz, sc] = treePositions[i];
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 0.5 * sc;
      trunk.scale.setScalar(sc);
      trunk.castShadow = true;
      const crown = new THREE.Mesh(crownGeo, i % 2 === 0 ? leafMat1 : leafMat2);
      crown.position.y = 1.48 * sc;
      crown.scale.set(sc * 0.95, sc * 1.12, sc * 0.95);
      crown.rotation.y = i * 1.1;
      crown.castShadow = true;
      g.add(trunk, crown);
      g.position.set(tx, 0.35, tz);
      this.scene.add(g);
    }
  }

  _initCarInstancedMeshes() {
    // 1. Car Lower Chassis (crisp stylized Mini-Motorways proportions, oriented along +X)
    const bodyGeo = new THREE.BoxGeometry(1.42, 0.34, 0.78);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.42,
      metalness: 0.14,
    });
    this.carBodies = new THREE.InstancedMesh(bodyGeo, bodyMat, MAX_CARS);
    this.carBodies.castShadow = true;
    this.carBodies.receiveShadow = true;
    this.scene.add(this.carBodies);

    // 2. Tinted Wrap-Around Windshield Cabin
    const cabinGeo = new THREE.BoxGeometry(0.86, 0.24, 0.68);
    const cabinMat = new THREE.MeshStandardMaterial({
      color: '#2e3c48',
      roughness: 0.22,
      metalness: 0.36,
    });
    this.carCabins = new THREE.InstancedMesh(cabinGeo, cabinMat, MAX_CARS);
    this.carCabins.castShadow = true;
    this.scene.add(this.carCabins);

    // 2b. Body-Colored Sculpted Roof Cap sitting atop the tinted greenhouse!
    const roofGeo = new THREE.BoxGeometry(0.62, 0.08, 0.64);
    const roofMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.38,
      metalness: 0.12,
    });
    this.carRoofs = new THREE.InstancedMesh(roofGeo, roofMat, MAX_CARS);
    this.scene.add(this.carRoofs);

    // 2c. Warm Front Headlights Bar (clearly marks forward +X travel direction!)
    const headGeo = new THREE.BoxGeometry(0.08, 0.11, 0.64);
    const headMat = new THREE.MeshBasicMaterial({ color: '#fff3d4' });
    this.carHeadlights = new THREE.InstancedMesh(headGeo, headMat, MAX_CARS);
    this.scene.add(this.carHeadlights);

    // 3. Vivid Crimson Rear Brake-Light Bar (lights up brightly during braking!)
    const brakeGeo = new THREE.BoxGeometry(0.10, 0.14, 0.68);
    const brakeMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.carBrakeBars = new THREE.InstancedMesh(brakeGeo, brakeMat, MAX_CARS);
    this.scene.add(this.carBrakeBars);

    // 4. Vivid Additive Crimson Brake-Light Trail Halo on the Asphalt behind every braking car!
    const glowTex = makeBrakeGlowTexture();
    const glowGeo = new THREE.PlaneGeometry(2.45, 1.18);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.carBrakeGlows = new THREE.InstancedMesh(glowGeo, glowMat, MAX_CARS);
    this.carBrakeGlows.renderOrder = 3;
    this.scene.add(this.carBrakeGlows);

    // Initialize instance color buffers
    for (let i = 0; i < MAX_CARS; i++) {
      this.carBodies.setColorAt(i, CAR_PALETTE[0]);
      this.carRoofs.setColorAt(i, CAR_PALETTE[0]);
      this.carBrakeBars.setColorAt(i, new THREE.Color('#2a1818'));
      this.carBrakeGlows.setColorAt(i, new THREE.Color('#000000'));
    }
  }

  _initSunGlare() {
    this.glareGroup = new THREE.Group();

    // Warm golden diagonal volumetric sunbeam washing across the freeway asphalt
    const beamGeo = new THREE.CylinderGeometry(3.2, 5.4, 14.0, 28, 1, true);
    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalView = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewDir;
        void main() {
          float edge = pow(abs(dot(vNormalView, vViewDir)), 1.45);
          float topFade = smoothstep(1.0, 0.65, vUv.y);
          float botFade = smoothstep(0.0, 0.25, vUv.y);
          float alpha = edge * topFade * botFade * 0.24;
          gl_FragColor = vec4(1.0, 0.84, 0.44, alpha);
        }
      `,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(2.4, 5.6, -2.6);
    beam.rotation.set(0.32, 0.0, 0.34);
    this.glareGroup.add(beam);
    this.glareBeamMat = beamMat;

    // Bright golden specular glare sheen directly across the highway surface
    const patchCanvas = document.createElement('canvas');
    patchCanvas.width = 128;
    patchCanvas.height = 128;
    const ctx = patchCanvas.getContext('2d');
    const gr = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    gr.addColorStop(0.0, 'rgba(255, 224, 134, 0.66)');
    gr.addColorStop(0.48, 'rgba(255, 198, 92, 0.30)');
    gr.addColorStop(1.0, 'rgba(255, 184, 72, 0.0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 128, 128);
    const patchTex = new THREE.CanvasTexture(patchCanvas);

    const patchGeo = new THREE.PlaneGeometry(11.6, ROAD_W * 1.05);
    patchGeo.rotateX(-Math.PI / 2);
    const patch = new THREE.Mesh(
      patchGeo,
      new THREE.MeshBasicMaterial({
        map: patchTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    patch.position.y = 0.04;
    this.glareGroup.add(patch);

    // Subtle draggable sun-disc marker floating gently at edge of glare beam
    const handle = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.08, 10, 24),
      new THREE.MeshStandardMaterial({
        color: '#f7c454',
        emissive: '#e89d24',
        emissiveIntensity: 0.65,
        roughness: 0.3,
      })
    );
    handle.rotation.x = Math.PI / 2;
    handle.position.set(0, 0.16, -ROAD_W * 0.5 - 1.15);
    this.glareHandle = handle;
    this.glareGroup.add(handle);

    this.glareGroup.visible = false;
    this.scene.add(this.glareGroup);
  }

  _initFenderBender() {
    this.wreckGroup = new THREE.Group();

    // Angled stalled vehicle in Lane 0
    const stalledBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 0.38, 0.80),
      new THREE.MeshStandardMaterial({ color: '#b84f40', roughness: 0.45 })
    );
    stalledBody.position.set(0, 0.24, 0);
    stalledBody.rotation.y = 0.28;
    stalledBody.castShadow = true;

    const stalledRoof = new THREE.Mesh(
      new THREE.BoxGeometry(0.84, 0.26, 0.68),
      new THREE.MeshStandardMaterial({ color: '#343e46', roughness: 0.3 })
    );
    stalledRoof.position.set(-0.08, 0.52, 0);
    stalledRoof.rotation.y = 0.28;

    // Pulsing amber emergency hazard beacon
    this.wreckBeaconMat = new THREE.MeshBasicMaterial({ color: '#ff9628' });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), this.wreckBeaconMat);
    beacon.position.set(0, 0.84, 0);

    // 4 safety traffic cones curving upstream to warn drivers
    const coneGeo = new THREE.ConeGeometry(0.14, 0.38, 8);
    const coneMat = new THREE.MeshStandardMaterial({ color: '#ff6d24', roughness: 0.5 });
    const coneOffsets = [
      [-1.4, -0.25],
      [-2.1, 0.02],
      [-2.8, 0.26],
      [1.15, 0.22],
    ];
    for (const [cx, cz] of coneOffsets) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(cx, 0.19, cz);
      cone.castShadow = true;
      this.wreckGroup.add(cone);
    }

    this.wreckGroup.add(stalledBody, stalledRoof, beacon);
    this.wreckGroup.visible = false;
    this.scene.add(this.wreckGroup);
  }

  _initProbeGantry() {
    // Iconic draggable Amber Speed Probe mounted on an architectural overhead freeway gantry
    // Matches the glowing amber orb + concentric target rings from Worlds 1-4 so drag affordance is instant!
    this.probeGroup = new THREE.Group();
    this._probeHovered = false;

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#46525c',
      roughness: 0.36,
      metalness: 0.52,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: '#e6a03c',
      emissive: '#c87018',
      emissiveIntensity: 0.45,
      roughness: 0.32,
      metalness: 0.35,
    });

    const spanZ = ROAD_W + 1.45;
    const postH = 3.25;

    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, postH, 10), steelMat);
    postL.position.set(0, postH * 0.5, -spanZ * 0.5);
    postL.castShadow = true;

    const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, postH, 10), steelMat);
    postR.position.set(0, postH * 0.5, spanZ * 0.5);
    postR.castShadow = true;

    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, spanZ + 0.34), steelMat);
    beam.position.set(0, postH - 0.14, 0);
    beam.castShadow = true;

    // Warm golden trim rail along the top of the gantry beam
    const topTrim = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.08, spanZ + 0.36), trimMat);
    topTrim.position.set(0, postH + 0.02, 0);

    // Bold Luminous Amber Probe Orb + Concentric Target Rings floating prominently at gantry center!
    this.probeOrbGroup = new THREE.Group();
    this.probeOrbGroup.position.set(0, postH + 0.62, 0);

    this.probeLightMat = new THREE.MeshStandardMaterial({
      color: '#f5a638',
      emissive: '#e67d1e',
      emissiveIntensity: 1.05,
      roughness: 0.20,
      metalness: 0.08,
    });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.54, 24, 18), this.probeLightMat);
    orb.castShadow = true;

    // Soft glowing sprite halo around the amber probe orb
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 96;
    haloCanvas.height = 96;
    const hCtx = haloCanvas.getContext('2d');
    const hGrad = hCtx.createRadialGradient(48, 48, 6, 48, 48, 46);
    hGrad.addColorStop(0.0, 'rgba(255, 196, 88, 0.85)');
    hGrad.addColorStop(0.45, 'rgba(244, 146, 44, 0.32)');
    hGrad.addColorStop(1.0, 'rgba(244, 146, 44, 0.0)');
    hCtx.fillStyle = hGrad;
    hCtx.fillRect(0, 0, 96, 96);
    this.probeHaloMat = new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(haloCanvas),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const haloSprite = new THREE.Sprite(this.probeHaloMat);
    haloSprite.scale.set(3.2, 3.2, 1);

    // Inner + outer horizontal concentric amber target rings around the orb
    this.probeRingInnerMat = new THREE.MeshBasicMaterial({
      color: '#ffbe52',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringInner = new THREE.Mesh(new THREE.RingGeometry(0.76, 0.92, 36), this.probeRingInnerMat);
    ringInner.rotation.x = -Math.PI / 2;

    this.probeRingOuterMat = new THREE.MeshBasicMaterial({
      color: '#f5a038',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.probeRingOuter = new THREE.Mesh(new THREE.RingGeometry(1.12, 1.26, 36), this.probeRingOuterMat);
    this.probeRingOuter.rotation.x = -Math.PI / 2;

    // Twin Left/Right glowing drag chevron cones flanking the orb (◀  ●  ▶)
    const arrowGeo = new THREE.ConeGeometry(0.24, 0.54, 12);
    const arrowMat = new THREE.MeshBasicMaterial({ color: '#ffca64' });
    const arrowLeft = new THREE.Mesh(arrowGeo, arrowMat);
    arrowLeft.rotation.z = Math.PI * 0.5;
    arrowLeft.position.set(-1.58, 0, 0);
    const arrowRight = new THREE.Mesh(arrowGeo, arrowMat);
    arrowRight.rotation.z = -Math.PI * 0.5;
    arrowRight.position.set(1.58, 0, 0);

    this.probeOrbGroup.add(orb, haloSprite, ringInner, this.probeRingOuter, arrowLeft, arrowRight);

    // Subtle glowing amber laser scan curtain dropping from gantry down to the asphalt
    this.probeCurtainMat = new THREE.MeshBasicMaterial({
      color: '#f5aa3c',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const curtain = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W - 0.2, postH - 0.2), this.probeCurtainMat);
    curtain.rotation.y = Math.PI * 0.5;
    curtain.position.set(0, (postH - 0.2) * 0.5, 0);

    // Crisp luminous amber scan stripe across all 4 asphalt lanes
    this.probeScanMat = new THREE.MeshBasicMaterial({
      color: '#ffb040',
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const scanStripe = new THREE.Mesh(new THREE.PlaneGeometry(1.15, ROAD_W - 0.2), this.probeScanMat);
    scanStripe.rotation.x = -Math.PI / 2;
    scanStripe.position.set(0, 0.036, 0);

    // Generous invisible 3D raycast grab box covering the orb, arrows, gantry & scan strip!
    this.probeHitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.8, postH + 2.2, spanZ + 1.2),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.probeHitMesh.position.set(0, (postH + 2.0) * 0.5, 0);

    this.probeGroup.add(postL, postR, beam, topTrim, this.probeOrbGroup, curtain, scanStripe, this.probeHitMesh);
    this.scene.add(this.probeGroup);
    this._syncProbePosition();
  }

  _initShockwaveHighlight() {
    // Soft feathered crimson optical glow that traces the crisp stop-and-go front organically
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0.0, 'rgba(255, 58, 40, 0.0)');
    g.addColorStop(0.45, 'rgba(255, 62, 42, 0.42)');
    g.addColorStop(0.60, 'rgba(255, 112, 74, 0.56)');
    g.addColorStop(1.0, 'rgba(255, 58, 40, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 128);
    const tex = new THREE.CanvasTexture(c);

    const geo = new THREE.PlaneGeometry(2.4, ROAD_W - 0.6);
    geo.rotateX(-Math.PI / 2);
    this.shockFrontMat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockFrontMesh = new THREE.Mesh(geo, this.shockFrontMat);
    this.shockFrontMesh.position.y = 0.044;
    this.shockFrontMesh.renderOrder = 4;
    this.scene.add(this.shockFrontMesh);
  }

  _initBrakeTapRing() {
    const geo = new THREE.RingGeometry(0.65, 0.92, 28);
    geo.rotateX(-Math.PI / 2);
    this.tapRingMat = new THREE.MeshBasicMaterial({
      color: '#ff5a36',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.tapRing = new THREE.Mesh(geo, this.tapRingMat);
    this.tapRing.position.y = 0.09;
    this.scene.add(this.tapRing);
  }

  _initPointerHandlers() {
    const dom = this.renderer.domElement;

    const getHitOnRoad = (ev) => {
      const rect = dom.getBoundingClientRect();
      this._pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      this._pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      this._raycaster.setFromCamera(this._pointerNdc, this.camera);
      return this._raycaster.ray.intersectPlane(this._roadPlane, this._hitPoint);
    };

    const pickDragHandle = (pt) => {
      // 1. Direct 3D raycast against the overhead glowing amber Probe orb & gantry box!
      if (this.probeHitMesh && this._raycaster.intersectObject(this.probeHitMesh, false).length > 0) {
        return 'probe';
      }
      if (!pt) return null;
      const probeWorldX = simXToWorldX((this.probeGx / this.sim.nx) * ROAD_LEN);
      if (Math.abs(pt.x - probeWorldX) < 3.0 && Math.abs(pt.z) < ROAD_W * 0.78) {
        return 'probe';
      }
      if (this.sim.wreckActive) {
        const wx = simXToWorldX(this.sim.wreckX);
        const wz = laneToZ(this.sim.wreckLane);
        if (Math.hypot(pt.x - wx, pt.z - wz) < 2.6) return 'wreck';
      }
      if (this.sim.glareOn) {
        const gx = simXToWorldX(this.sim.glareX);
        if (Math.abs(pt.x - gx) < 3.2 && Math.abs(pt.z) < ROAD_W * 0.90) return 'glare';
      }
      return null;
    };

    this._onPointerDown = (ev) => {
      if (ev.button !== 0) return;
      const pt = getHitOnRoad(ev);
      const hit = pickDragHandle(pt);
      if (hit) {
        this._dragTarget = hit;
        this.controls.enabled = false;
        this.container.classList.add('is-grabbing');
        if (this.callbacks.onFirstInteract) this.callbacks.onFirstInteract();
      }
    };

    this._onPointerMove = (ev) => {
      const pt = getHitOnRoad(ev);
      if (this._dragTarget && pt) {
        const clampedX = Math.max(-32, Math.min(32, pt.x));
        if (this._dragTarget === 'probe') {
          this.probeGx = ((clampedX + HALF_ROAD) / ROAD_LEN) * this.sim.nx;
          this._syncProbePosition();
          if (this.callbacks.onProbeMove) this.callbacks.onProbeMove(this.probeGx, this.probeGy);
        } else if (this._dragTarget === 'glare') {
          this.sim.setGlareX(clampedX);
          this.syncRockFromSim();
          if (this.callbacks.onRockMove) this.callbacks.onRockMove();
        } else if (this._dragTarget === 'wreck') {
          this.sim.setWreckX(clampedX);
          this.syncRockFromSim();
          if (this.callbacks.onRockMove) this.callbacks.onRockMove();
        }
        this._dirty = true;
      } else {
        const hover = pickDragHandle(pt);
        this._probeHovered = hover === 'probe';
        this.container.classList.toggle('is-probe-hover', Boolean(hover));
      }
    };

    this._onPointerUp = () => {
      if (this._dragTarget) {
        this._dragTarget = null;
        this.controls.enabled = true;
        this.container.classList.remove('is-grabbing');
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
  }

  _syncProbePosition() {
    const wx = simXToWorldX((this.probeGx / this.sim.nx) * ROAD_LEN);
    this.probeGroup.position.set(wx, 0, 0);
  }

  setProbeGridPos(gx, gy) {
    this.probeGx = gx;
    this.probeGy = gy;
    this._syncProbePosition();
    this._dirty = true;
  }

  syncRockFromSim() {
    this.glareGroup.visible = Boolean(this.sim.glareOn);
    this.glareGroup.position.set(simXToWorldX(this.sim.glareX), 0, 0);

    this.wreckGroup.visible = Boolean(this.sim.wreckActive);
    this.wreckGroup.position.set(simXToWorldX(this.sim.wreckX), 0, laneToZ(this.sim.wreckLane));
    this._dirty = true;
  }

  triggerRippleVisual() {
    this._dirty = true;
  }

  primeStreamlines() {
    this.syncRockFromSim();
    this._dirty = true;
  }

  markDirty() {
    this._dirty = true;
  }

  resize() {
    const w = Math.max(240, this.container.clientWidth || window.innerWidth);
    const h = Math.max(200, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this._dirty = true;
  }

  _updateCarsAndVisuals(dt) {
    const dummy = this._dummy;
    const cars = this.sim.cars;
    const rampCars = this.sim.rampCars;
    let count = 0;

    const placeVehicle = (wx, wz, yaw, brake, colorIdx, typeIdx) => {
      if (count >= MAX_CARS) return;
      const isVan = typeIdx === 2;
      const isSuv = typeIdx === 1;
      const bodyLen = isVan ? 1.15 : isSuv ? 1.04 : 0.96;
      const bodyH = isVan ? 1.34 : isSuv ? 1.08 : 0.95;
      const carColor = isVan ? VAN_COLOR : CAR_PALETTE[colorIdx % CAR_PALETTE.length];

      // 1. Chassis body
      dummy.position.set(wx, 0.20 * bodyH, wz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(bodyLen, bodyH, 1.0);
      dummy.updateMatrix();
      this.carBodies.setMatrixAt(count, dummy.matrix);
      this.carBodies.setColorAt(count, carColor);

      // 2. Tinted Wrap-Around Windshield Cabin
      const cabLen = isVan ? 1.24 : isSuv ? 1.10 : 0.94;
      const cabOffset = isVan ? 0.03 : -0.06;
      const cx = wx + Math.cos(yaw) * cabOffset;
      const cz = wz - Math.sin(yaw) * cabOffset;
      dummy.position.set(cx, 0.44 * bodyH, cz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(cabLen, isVan ? 1.15 : 1.0, 1.0);
      dummy.updateMatrix();
      this.carCabins.setMatrixAt(count, dummy.matrix);

      // 2b. Body-Colored Sculpted Roof Cap
      dummy.position.set(cx, 0.59 * bodyH, cz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(cabLen * 1.06, 1.0, 1.0);
      dummy.updateMatrix();
      this.carRoofs.setMatrixAt(count, dummy.matrix);
      this.carRoofs.setColorAt(count, carColor);

      // 2c. Warm Front Headlights Bar (+X nose)
      const frontDist = 0.72 * bodyLen;
      dummy.position.set(wx + Math.cos(yaw) * frontDist, 0.24 * bodyH, wz - Math.sin(yaw) * frontDist);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      this.carHeadlights.setMatrixAt(count, dummy.matrix);

      // 3. Rear brake-light bar (-X tail)
      const rearDist = 0.72 * bodyLen;
      const rx = wx - Math.cos(yaw) * rearDist;
      const rz = wz + Math.sin(yaw) * rearDist;
      dummy.position.set(rx, 0.24 * bodyH, rz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1.0, 1.0, 1.0);
      dummy.updateMatrix();
      this.carBrakeBars.setMatrixAt(count, dummy.matrix);

      if (brake > 0.12) {
        const bInt = Math.min(1.0, brake * 1.25);
        this._colorTmp.setRGB(0.32 + bInt * 0.68, 0.06 + bInt * 0.12, 0.05 + bInt * 0.06);
      } else {
        this._colorTmp.setRGB(0.22, 0.10, 0.10);
      }
      this.carBrakeBars.setColorAt(count, this._colorTmp);

      // 4. Vivid crimson brake-light ground reflection & trail smear when braking!
      if (brake > 0.15) {
        const glowX = wx - Math.cos(yaw) * (rearDist + 0.52);
        const glowZ = wz + Math.sin(yaw) * (rearDist + 0.52);
        const gScale = 0.72 + brake * 0.85;
        dummy.position.set(glowX, 0.04, glowZ);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(gScale, 1.0, 0.88 + brake * 0.35);
        dummy.updateMatrix();
        this.carBrakeGlows.setMatrixAt(count, dummy.matrix);
        this._colorTmp.setRGB(brake * 1.15, brake * 0.24, brake * 0.15);
        this.carBrakeGlows.setColorAt(count, this._colorTmp);
      } else {
        dummy.position.set(0, -10, 0);
        dummy.scale.set(0.001, 0.001, 0.001);
        dummy.updateMatrix();
        this.carBrakeGlows.setMatrixAt(count, dummy.matrix);
        this._colorTmp.setRGB(0, 0, 0);
        this.carBrakeGlows.setColorAt(count, this._colorTmp);
      }

      count++;
    };

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      if (c.x < -12.3 || c.x > ROAD_LEN + 12.3) continue;
      const wx = simXToWorldX(c.x);
      const wz = laneToZ(c.visualLane);
      placeVehicle(wx, wz, c.yaw || 0, c.brake, c.colorIdx, c.typeIdx);
    }

    for (let i = 0; i < rampCars.length; i++) {
      const rc = rampCars[i];
      const pose = sampleRampPose(rc.s);
      placeVehicle(pose.x, pose.z, pose.yaw, rc.brake, rc.colorIdx, rc.typeIdx);
    }

    this.carBodies.count = count;
    this.carCabins.count = count;
    this.carRoofs.count = count;
    this.carHeadlights.count = count;
    this.carBrakeBars.count = count;
    this.carBrakeGlows.count = count;

    this.carBodies.instanceMatrix.needsUpdate = true;
    this.carCabins.instanceMatrix.needsUpdate = true;
    this.carRoofs.instanceMatrix.needsUpdate = true;
    this.carHeadlights.instanceMatrix.needsUpdate = true;
    this.carBrakeBars.instanceMatrix.needsUpdate = true;
    this.carBrakeGlows.instanceMatrix.needsUpdate = true;
    if (this.carBodies.instanceColor) this.carBodies.instanceColor.needsUpdate = true;
    if (this.carRoofs.instanceColor) this.carRoofs.instanceColor.needsUpdate = true;
    if (this.carBrakeBars.instanceColor) this.carBrakeBars.instanceColor.needsUpdate = true;
    if (this.carBrakeGlows.instanceColor) this.carBrakeGlows.instanceColor.needsUpdate = true;

    // Update Probe orb, pulsing concentric amber rings & scan curtain (unmistakably draggable!)
    const jamRatio = Math.max(0, Math.min(1, 1.0 - this.sim.probeSpeedMph / Math.max(40, this.sim.current)));
    const hue = 0.095 - jamRatio * 0.075;
    this.probeLightMat.color.setHSL(hue, 0.88, 0.58);
    this.probeLightMat.emissive.setHSL(hue, 0.92, 0.46);
    this.probeScanMat.color.setHSL(hue, 0.90, 0.56);
    this.probeScanMat.opacity = 0.34 + jamRatio * 0.24;
    if (this.probeCurtainMat) {
      this.probeCurtainMat.color.setHSL(hue, 0.86, 0.56);
      this.probeCurtainMat.opacity = (this._probeHovered || this._dragTarget === 'probe') ? 0.26 : 0.14;
    }
    if (this.probeRingOuter) {
      const pulse = (this._time * 0.85) % 1.0;
      const rSc = 0.95 + pulse * 0.48;
      this.probeRingOuter.scale.set(rSc, rSc, 1);
      this.probeRingOuterMat.opacity = (1.0 - pulse) * 0.72;
    }
    if (this.probeOrbGroup) {
      const targetScale = this._dragTarget === 'probe' ? 1.24 : this._probeHovered ? 1.15 : 1.0;
      const curScale = this.probeOrbGroup.scale.x + (targetScale - this.probeOrbGroup.scale.x) * 0.18;
      this.probeOrbGroup.scale.setScalar(curScale);
    }

    // Detect sharpest discharge boundary (stopped jam behind -> free asphalt ahead!) strictly non-wrapping
    const bins = this.sim.speedBins;
    let bestJump = 0;
    let bestBin = -1;
    for (let b = 0; b < 34; b++) {
      const vHere = bins[b];
      const vAhead = bins[b + 2];
      const jump = vAhead - vHere;
      if (vHere < this.sim.current * 0.42 && jump > bestJump) {
        bestJump = jump;
        bestBin = b;
      }
    }
    if (bestBin >= 0 && bestJump > 20) {
      const targetX = simXToWorldX(((bestBin + 1.0) / 36) * ROAD_LEN);
      if (Math.abs(targetX - this.shockFrontMesh.position.x) > 12) {
        this.shockFrontMesh.position.x = targetX;
      } else {
        this.shockFrontMesh.position.x += (targetX - this.shockFrontMesh.position.x) * 0.22;
      }
      const targetOp = Math.min(0.42, ((bestJump - 20) / 32) * 0.40);
      this.shockFrontMat.opacity += (targetOp - this.shockFrontMat.opacity) * 0.18;
    } else {
      this.shockFrontMat.opacity *= 0.88;
    }

    // Pulse Fender Bender hazard light
    if (this.sim.wreckActive) {
      const blink = Math.sin(this._time * 8.5) > 0 ? 1.0 : 0.22;
      this.wreckBeaconMat.color.setRGB(1.0 * blink, 0.56 * blink, 0.14 * blink);
    }

    // Expanding crimson tap ring when user clicks "Tap Brakes"
    if (this.sim.brakeTapTimer > 0) {
      const p = 1.0 - this.sim.brakeTapTimer / 1.6;
      const sc = 0.8 + p * 3.8;
      this.tapRing.position.set(simXToWorldX(this.sim.brakeTapX), 0.09, laneToZ(1.5));
      this.tapRing.scale.set(sc, sc, 1);
      this.tapRingMat.opacity = (1.0 - p) * 0.82;
    } else {
      this.tapRingMat.opacity = 0;
    }

    if (this.glareBeamMat) {
      this.glareBeamMat.uniforms.uTime.value = this._time;
    }
  }

  render(dt, isPaused) {
    if (!isPaused) {
      this._time += dt;
    }
    this._updateCarsAndVisuals(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._dirty = false;
  }

  dispose() {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.container.classList.remove('is-grabbing', 'is-probe-hover');
    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
