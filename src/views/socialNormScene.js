import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STAGE_RADIUS } from '../sim/socialNormSim.js';

// Stylized Miniature Office Atrium Courtyard & Under-Foot Social Graph (Concept C)
// -----------------------------------------------------------------------------
// - Circular sunlit travertine sandstone & brushed-brass multi-tiered stage
// - Glowing under-foot social network graph (teal agreement ties vs pulsing
//   coral-red peer-pressure tension links with traveling disapproval beads)
// - Cute matte-ceramic figurines in crisp Navy Suits vs vibrant Casual Hoodies
//   with live 😊 / 😐 / 😟 facial expressions, subtle staring body language,
//   crimson awkwardness floor ripples, and click-to-flip interaction!

const MAX_PEOPLE = 36;
const MAX_EDGES = 240;

const SKIN_COLORS = ['#f2cfb6', '#e0b391', '#c78f68', '#9b6747', '#f6dbc7'];
const HAIR_COLORS = ['#3b2a20', '#5c3f2b', '#221d1c', '#7c5c3c', '#6a6664'];
const SUIT_COLORS = ['#2f3f52', '#3a4654', '#263445'];
const TIE_COLORS = ['#a4463a', '#c99742', '#4c7296'];
const CASUAL_COLORS = ['#6aa05e', '#d67048', '#d9a43e', '#5890a8']; // Sage, coral, mustard, chambray

// Build crisp stylized marble-travertine sandstone floor texture
function makeTravertineTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  // Warm sunlit travertine cream
  const gr = ctx.createRadialGradient(256, 256, 30, 256, 256, 256);
  gr.addColorStop(0, '#ebe3d3');
  gr.addColorStop(0.75, '#e2d8c5');
  gr.addColorStop(1, '#d4c8b2');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle architectural stone-tile seams (radial + subtle grid)
  ctx.strokeStyle = 'rgba(138, 124, 102, 0.16)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i <= 8; i++) {
    const p = (i / 8) * 512;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  // Fine warm travertine mineral speckles
  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const bright = Math.random() > 0.5 ? 250 : 184;
    ctx.fillStyle = `rgba(${bright}, ${bright - 8}, ${bright - 18}, 0.12)`;
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Generate crisp transparent face canvas textures applied directly onto the ceramic figurine head
function makeFaceTexture(mood) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);

  // Face occupies the front center quadrant of equirectangular sphere UV (u ~ 0.5, v ~ 0.5)
  const cx = 128;
  const cy = 66;

  if (mood === 'smile') {
    // Warm rosy cheeks
    ctx.fillStyle = 'rgba(226, 120, 106, 0.30)';
    ctx.beginPath();
    ctx.ellipse(cx - 24, cy + 8, 8, 5, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 24, cy + 8, 8, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cheerful crisp dark eyes
    ctx.fillStyle = '#1f1b1a';
    ctx.beginPath();
    ctx.arc(cx - 15, cy - 4, 4.4, 0, Math.PI * 2);
    ctx.arc(cx + 15, cy - 4, 4.4, 0, Math.PI * 2);
    ctx.fill();

    // Tiny specular eye highlights
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx - 13.6, cy - 5.6, 1.5, 0, Math.PI * 2);
    ctx.arc(cx + 16.4, cy - 5.6, 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Warm friendly smile
    ctx.strokeStyle = '#241c1a';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + 4, 11.5, 0.16 * Math.PI, 0.84 * Math.PI);
    ctx.stroke();
  } else if (mood === 'frown') {
    // Flushed awkward coral-red cheeks
    ctx.fillStyle = 'rgba(232, 84, 68, 0.42)';
    ctx.beginPath();
    ctx.ellipse(cx - 23, cy + 7, 9, 5.5, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 23, cy + 7, 9, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Worried tilted eyebrows
    ctx.strokeStyle = '#2a1e1c';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy - 11);
    ctx.lineTo(cx - 10, cy - 15);
    ctx.moveTo(cx + 22, cy - 11);
    ctx.lineTo(cx + 10, cy - 15);
    ctx.stroke();

    // Eyes
    ctx.fillStyle = '#1f1b1a';
    ctx.beginPath();
    ctx.arc(cx - 15, cy - 3, 4.4, 0, Math.PI * 2);
    ctx.arc(cx + 15, cy - 3, 4.4, 0, Math.PI * 2);
    ctx.fill();

    // Clear sad/shamed downward frown!
    ctx.strokeStyle = '#261a18';
    ctx.lineWidth = 4.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + 20, 11.5, 1.18 * Math.PI, 1.82 * Math.PI);
    ctx.stroke();
  } else {
    // Neutral / wavering expression
    ctx.fillStyle = '#1f1b1a';
    ctx.beginPath();
    ctx.arc(cx - 15, cy - 4, 4.2, 0, Math.PI * 2);
    ctx.arc(cx + 15, cy - 4, 4.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#241c1a';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 8, cy + 11);
    ctx.lineTo(cx + 8, cy + 11);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Soft floating overhead emotion pill sprite (shown clearly above frowning dissenters so you
// ALWAYS see the frowny face immediately even if the figurine happens to be angled away!)
function makeMoodBadgeTexture(isFrown) {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 96;
  const ctx = c.getContext('2d');
  const cx = 48;
  const cy = 48;

  // Soft outer glow
  const glow = ctx.createRadialGradient(cx, cy, 12, cx, cy, 46);
  if (isFrown) {
    glow.addColorStop(0, 'rgba(246, 98, 76, 0.56)');
    glow.addColorStop(0.65, 'rgba(246, 98, 76, 0.18)');
    glow.addColorStop(1, 'rgba(246, 98, 76, 0)');
  } else {
    glow.addColorStop(0, 'rgba(132, 218, 184, 0.45)');
    glow.addColorStop(1, 'rgba(132, 218, 184, 0)');
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 96, 96);

  // Crisp round ceramic badge
  ctx.fillStyle = isFrown ? '#ffeae6' : '#ecf9f2';
  ctx.strokeStyle = isFrown ? '#e85a46' : '#58a888';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(cx, cy, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Crisp minimalist eyes + smile/frown
  ctx.fillStyle = isFrown ? '#9e2e22' : '#2a6b52';
  ctx.beginPath();
  ctx.arc(cx - 8.5, cy - 4, 3.2, 0, Math.PI * 2);
  ctx.arc(cx + 8.5, cy - 4, 3.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = isFrown ? '#9e2e22' : '#2a6b52';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (isFrown) {
    ctx.arc(cx, cy + 14.5, 8.8, 1.18 * Math.PI, 1.82 * Math.PI);
  } else {
    ctx.arc(cx, cy + 2.5, 8.8, 0.16 * Math.PI, 0.84 * Math.PI);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSpotlightRingTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(245, 92, 68, 0.44)');
  g.addColorStop(0.42, 'rgba(242, 76, 56, 0.28)');
  g.addColorStop(0.70, 'rgba(248, 114, 86, 0.48)');
  g.addColorStop(0.78, 'rgba(248, 114, 86, 0.10)');
  g.addColorStop(1.0, 'rgba(242, 76, 56, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SocialNormScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.callbacks = callbacks;

    this.probeGx = sim.nx * 0.5;
    this.probeGy = sim.ny * 0.5;
    this._time = 0;
    this._dirty = true;
    this._hoveredIdx = -1;

    this._raycaster = new THREE.Raycaster();
    this._pointerNdc = new THREE.Vector2();
    this._pointerDownPos = { x: 0, y: 0 };

    // Shared expression textures
    this._faceSmile = makeFaceTexture('smile');
    this._faceNeutral = makeFaceTexture('neutral');
    this._faceFrown = makeFaceTexture('frown');
    this._badgeFrown = makeMoodBadgeTexture(true);
    this._badgeSmile = makeMoodBadgeTexture(false);
    this._spotlightTex = makeSpotlightRingTexture();

    this._initRendererAndCamera();
    this._initLighting();
    this._initCourtyardStage();
    this._initFloorSocialGraph();
    this._initFigurinesPool();
    this._initPointerHandlers();

    this.resize();
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#20333c');
    this.scene.fog = new THREE.FogExp2('#20333c', 0.014);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(240, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(35, w / h, 0.4, 140);
    // Elevated three-quarter architectural diorama POV matching Concept C,
    // gently offset right in target so the circular stage centers cleanly left of the analytics cards!
    this.camera.position.set(1.2, 12.2, 16.4);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(2.2, 0.55, 0.15);
    this.controls.minDistance = 8.5;
    this.controls.maxDistance = 32;
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minPolarAngle = 0.25;
    this.controls.update();

    this.controls.addEventListener('change', () => {
      this._dirty = true;
    });
    this.controls.addEventListener('start', () => {
      if (this.callbacks.onFirstInteract) this.callbacks.onFirstInteract();
    });
  }

  _initLighting() {
    const hemi = new THREE.HemisphereLight('#fff5e6', '#28404b', 0.96);
    this.scene.add(hemi);

    // Warm gallery spotlight sculpting the travertine courtyard & ceramic figurines
    const key = new THREE.DirectionalLight('#fff2db', 1.55);
    key.position.set(9.5, 18.0, 10.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -12;
    key.shadow.camera.right = 12;
    key.shadow.camera.top = 12;
    key.shadow.camera.bottom = -12;
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 42;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    // Cool architectural rim light from back-left
    const rim = new THREE.DirectionalLight('#9bc4d8', 0.58);
    rim.position.set(-12, 9, -11);
    this.scene.add(rim);
  }

  _initCourtyardStage() {
    const travTex = makeTravertineTexture();
    const deckMat = new THREE.MeshStandardMaterial({
      map: travTex,
      roughness: 0.78,
      metalness: 0.02,
    });
    const stoneSideMat = new THREE.MeshStandardMaterial({
      color: '#d8ccb7',
      roughness: 0.84,
      metalness: 0.02,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#b89858',
      roughness: 0.34,
      metalness: 0.72,
    });

    // Subtle dark gallery floor under the circular plinth
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 110),
      new THREE.MeshStandardMaterial({ color: '#1b2c34', roughness: 0.92, metalness: 0.04 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.92;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Multi-tiered circular travertine plinth (3 graceful architectural steps, matching Concept C!)
    const topDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(STAGE_RADIUS, STAGE_RADIUS + 0.06, 0.32, 64),
      [stoneSideMat, deckMat, stoneSideMat]
    );
    topDeck.position.y = -0.16;
    topDeck.receiveShadow = true;
    topDeck.castShadow = true;
    this.scene.add(topDeck);

    const step1 = new THREE.Mesh(
      new THREE.CylinderGeometry(STAGE_RADIUS + 0.58, STAGE_RADIUS + 0.64, 0.30, 64),
      stoneSideMat
    );
    step1.position.y = -0.47;
    step1.receiveShadow = true;
    step1.castShadow = true;
    this.scene.add(step1);

    const step2 = new THREE.Mesh(
      new THREE.CylinderGeometry(STAGE_RADIUS + 1.15, STAGE_RADIUS + 1.22, 0.30, 64),
      new THREE.MeshStandardMaterial({ color: '#c6baa4', roughness: 0.88 })
    );
    step2.position.y = -0.77;
    step2.receiveShadow = true;
    this.scene.add(step2);

    // Two inlaid brushed-brass concentric architectural rings flush on the deck
    for (const r of [5.45, 6.85]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.045, r + 0.045, 72), brassMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.008;
      this.scene.add(ring);
    }

    // 3 minimalist courtyard café tables (placed safely between figurine slots!)
    const tableMat = new THREE.MeshStandardMaterial({ color: '#f3eee4', roughness: 0.55 });
    const legMat = new THREE.MeshStandardMaterial({ color: '#585c60', roughness: 0.45, metalness: 0.45 });
    const tableCoords = [
      [-2.85, 0.05],
      [0.45, -1.95],
      [1.75, 1.55],
    ];
    for (const [tx, tz] of tableCoords) {
      const tg = new THREE.Group();
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.05, 20), tableMat);
      top.position.y = 0.56;
      top.castShadow = true;
      top.receiveShadow = true;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.56, 10), legMat);
      stem.position.y = 0.28;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.04, 16), legMat);
      base.position.y = 0.02;
      // Tiny white ceramic espresso cup on the table
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.08, 10), tableMat);
      cup.position.set(0.14, 0.625, 0.06);
      tg.add(top, stem, base, cup);
      tg.position.set(tx, 0, tz);
      this.scene.add(tg);
    }

    // 2 warm walnut benches along the outer rim (top-right & bottom-left, Concept C!)
    const woodMat = new THREE.MeshStandardMaterial({ color: '#8f6949', roughness: 0.72 });
    const addBench = (angle) => {
      const bg = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.09, 0.42), woodMat);
      seat.position.y = 0.36;
      seat.castShadow = true;
      const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.34, 0.36), legMat);
      leg1.position.set(-0.56, 0.17, 0);
      const leg2 = leg1.clone();
      leg2.position.x = 0.56;
      bg.add(seat, leg1, leg2);
      const r = 6.25;
      bg.position.set(Math.cos(angle) * r, 0, Math.sin(angle) * r);
      bg.rotation.y = -angle + Math.PI * 0.5;
      this.scene.add(bg);
    };
    addBench(-0.62);
    addBench(2.42);

    // 4 slender brushed-brass courtyard bollard lamps
    const lampAngles = [-2.35, -1.35, 0.85, 2.85];
    const bulbMat = new THREE.MeshBasicMaterial({ color: '#ffebb8' });
    for (const ang of lampAngles) {
      const lg = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 1.35, 10), brassMat);
      post.position.y = 0.675;
      post.castShadow = true;
      const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.24, 10), bulbMat);
      bulb.position.y = 1.38;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10), brassMat);
      cap.position.y = 1.52;
      lg.add(post, bulb, cap);
      lg.position.set(Math.cos(ang) * 6.45, 0, Math.sin(ang) * 6.45);
      this.scene.add(lg);
    }

    // 3 architectural potted olive/ficus trees around the courtyard rim
    const potMat = new THREE.MeshStandardMaterial({ color: '#c4bcae', roughness: 0.78 });
    const leafMat = new THREE.MeshStandardMaterial({ color: '#58744c', roughness: 0.82, flatShading: true });
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6e523a', roughness: 0.88 });
    for (const ang of [-2.05, -0.35, 2.75]) {
      const pg = new THREE.Group();
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.42, 14), potMat);
      pot.position.y = 0.21;
      pot.castShadow = true;
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.72, 8), trunkMat);
      tr.position.y = 0.64;
      const f1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.46, 1), leafMat);
      f1.position.set(0, 1.18, 0);
      f1.scale.set(1.0, 1.12, 1.0);
      f1.castShadow = true;
      const f2 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), leafMat);
      f2.position.set(0.22, 0.98, 0.14);
      pg.add(pot, tr, f1, f2);
      pg.position.set(Math.cos(ang) * 6.38, 0, Math.sin(ang) * 6.38);
      this.scene.add(pg);
    }
  }

  // Under-foot Social Connection Graph (Crisp inlaid floor ribbons + animated peer-pressure pulse beads!)
  _initFloorSocialGraph() {
    this.graphGroup = new THREE.Group();

    // 1. Crisp architectural flat floor ribbons for ALL agreement connections (deep teal-slate
    //    inlay clearly visible against the warm travertine tiles at every zoom & DPI!)
    const agreeGeo = new THREE.PlaneGeometry(1, 0.044);
    agreeGeo.rotateX(-Math.PI / 2);
    const agreeMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.agreeRibbons = new THREE.InstancedMesh(agreeGeo, agreeMat, MAX_EDGES);
    this.agreeRibbons.count = 0;
    this.agreeRibbons.renderOrder = 2;
    this.graphGroup.add(this.agreeRibbons);

    // 2. Bold glowing coral-crimson ribbon quads for tense/disagreeing peer-pressure edges!
    const ribbonGeo = new THREE.PlaneGeometry(1, 0.095);
    ribbonGeo.rotateX(-Math.PI / 2);
    const ribbonMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.tensionRibbons = new THREE.InstancedMesh(ribbonGeo, ribbonMat, MAX_EDGES);
    this.tensionRibbons.count = 0;
    this.tensionRibbons.renderOrder = 3;
    this.graphGroup.add(this.tensionRibbons);

    // 3. Traveling peer-pressure pulse beads gliding along disagreeing edges toward the dissenter!
    const beadGeo = new THREE.SphereGeometry(0.072, 10, 8);
    const beadMat = new THREE.MeshBasicMaterial({ color: '#ff5d44' });
    this.pulseBeads = new THREE.InstancedMesh(beadGeo, beadMat, MAX_EDGES);
    this.pulseBeads.count = 0;
    this.pulseBeads.renderOrder = 4;
    this.graphGroup.add(this.pulseBeads);

    this.scene.add(this.graphGroup);
    this._dummy = new THREE.Object3D();
    this._tmpColor = new THREE.Color();
  }

  _buildFigurine(idx) {
    const root = new THREE.Group();
    root.userData.personIndex = idx;

    // 1. Under-foot social node ring (always connects cleanly to the floor graph!)
    const nodeRingMat = new THREE.MeshBasicMaterial({
      color: '#3e848d',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const nodeRing = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.41, 24), nodeRingMat);
    nodeRing.rotation.x = -Math.PI / 2;
    nodeRing.position.y = 0.022;
    root.add(nodeRing);

    // 2. Crimson awkwardness spotlight & expanding concentric ripple ring (Concept C!)
    const spotMat = new THREE.MeshBasicMaterial({
      map: this._spotlightTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const spotMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 2.15), spotMat);
    spotMesh.rotation.x = -Math.PI / 2;
    spotMesh.position.y = 0.018;
    root.add(spotMesh);

    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#f45e48',
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rippleMesh = new THREE.Mesh(new THREE.RingGeometry(0.48, 0.56, 32), rippleMat);
    rippleMesh.rotation.x = -Math.PI / 2;
    rippleMesh.position.y = 0.025;
    root.add(rippleMesh);

    // 3. Body root (pivots for smooth yaw, breathing sway, & outfit-flip hop!)
    const bodyRoot = new THREE.Group();
    root.add(bodyRoot);

    const skinColor = SKIN_COLORS[idx % SKIN_COLORS.length];
    const hairColor = HAIR_COLORS[idx % HAIR_COLORS.length];
    const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.52, metalness: 0.02 });
    const hairMat = new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.68 });

    // Cute generous Concept-C rounded ceramic head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 22, 18), skinMat);
    head.position.y = 1.09;
    head.castShadow = true;
    bodyRoot.add(head);

    // Expressive face decal overlay shell hugging the front of the head (+Z)
    const faceMat = new THREE.MeshBasicMaterial({
      map: this._faceSmile,
      transparent: true,
      depthWrite: false,
    });
    const faceShell = new THREE.Mesh(new THREE.SphereGeometry(0.266, 20, 16), faceMat);
    faceShell.position.y = 1.09;
    faceShell.rotation.y = -Math.PI * 0.5;
    bodyRoot.add(faceShell);

    // Stylized rounded hair cap angled slightly back so the full smiling/frowning face stays crisp!
    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.272, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.48),
      hairMat
    );
    hairCap.position.set(0, 1.12, -0.026);
    hairCap.rotation.x = -0.36;
    hairCap.castShadow = true;
    bodyRoot.add(hairCap);

    // 4. TAILORED SUIT OUTFIT GROUP (+1)
    const suitGroup = new THREE.Group();
    const suitMat = new THREE.MeshStandardMaterial({
      color: SUIT_COLORS[idx % SUIT_COLORS.length],
      roughness: 0.58,
    });
    const shirtMat = new THREE.MeshStandardMaterial({ color: '#f4f6f8', roughness: 0.45 });
    const tieMat = new THREE.MeshStandardMaterial({ color: TIE_COLORS[idx % TIE_COLORS.length], roughness: 0.42 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: '#242220', roughness: 0.42 });

    const jacket = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.50, 16), suitMat);
    jacket.position.y = 0.61;
    jacket.castShadow = true;
    // Crisp white V-collar shirt & tiny necktie on front (+Z)
    const collar = new THREE.Mesh(new THREE.ConeGeometry(0.10, 0.22, 3), shirtMat);
    collar.position.set(0, 0.74, 0.14);
    collar.rotation.x = Math.PI;
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.26, 0.04), tieMat);
    tie.position.set(0, 0.67, 0.195);
    // Arms & trousers
    const armGeo = new THREE.CapsuleGeometry(0.055, 0.26, 4, 8);
    const armL = new THREE.Mesh(armGeo, suitMat);
    armL.position.set(-0.23, 0.60, 0.02);
    armL.rotation.z = 0.14;
    const armR = new THREE.Mesh(armGeo, suitMat);
    armR.position.set(0.23, 0.60, 0.04);
    armR.rotation.z = -0.14;
    const legGeo = new THREE.CylinderGeometry(0.072, 0.062, 0.34, 10);
    const legL = new THREE.Mesh(legGeo, suitMat);
    legL.position.set(-0.095, 0.21, 0);
    const legR = new THREE.Mesh(legGeo, suitMat);
    legR.position.set(0.095, 0.21, 0);
    const shoeGeo = new THREE.BoxGeometry(0.12, 0.07, 0.20);
    const shoeL = new THREE.Mesh(shoeGeo, shoeMat);
    shoeL.position.set(-0.095, 0.045, 0.04);
    const shoeR = new THREE.Mesh(shoeGeo, shoeMat);
    shoeR.position.set(0.095, 0.045, 0.04);

    suitGroup.add(jacket, collar, tie, armL, armR, legL, legR, shoeL, shoeR);
    bodyRoot.add(suitGroup);

    // 5. CASUAL HOODIE / JACKET OUTFIT GROUP (-1) — bright warm contrast vs Suits!
    const casualGroup = new THREE.Group();
    const hoodieMat = new THREE.MeshStandardMaterial({
      color: CASUAL_COLORS[idx % CASUAL_COLORS.length],
      roughness: 0.66,
    });
    const teeMat = new THREE.MeshStandardMaterial({ color: '#f7f3ea', roughness: 0.72 });
    const jeansMat = new THREE.MeshStandardMaterial({ color: '#4d6682', roughness: 0.78 });
    const sneakerMat = new THREE.MeshStandardMaterial({ color: '#eef0f2', roughness: 0.6 });
    const packMat = new THREE.MeshStandardMaterial({ color: '#7a5c44', roughness: 0.78 });

    const hoodie = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.23, 0.49, 16), hoodieMat);
    hoodie.position.y = 0.61;
    hoodie.castShadow = true;
    const hoodRim = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.048, 8, 16), hoodieMat);
    hoodRim.rotation.x = Math.PI * 0.5;
    hoodRim.position.set(0, 0.84, -0.02);
    const teeStripe = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.44, 0.05), teeMat);
    teeStripe.position.set(0, 0.61, 0.185);
    const cArmL = new THREE.Mesh(armGeo, hoodieMat);
    cArmL.position.set(-0.24, 0.60, 0.02);
    cArmL.rotation.z = 0.16;
    const cArmR = new THREE.Mesh(armGeo, hoodieMat);
    cArmR.position.set(0.24, 0.60, 0.02);
    cArmR.rotation.z = -0.16;
    const cLegL = new THREE.Mesh(legGeo, jeansMat);
    cLegL.position.set(-0.095, 0.21, 0);
    const cLegR = new THREE.Mesh(legGeo, jeansMat);
    cLegR.position.set(0.095, 0.21, 0);
    const snkL = new THREE.Mesh(shoeGeo, sneakerMat);
    snkL.position.set(-0.095, 0.045, 0.04);
    const snkR = new THREE.Mesh(shoeGeo, sneakerMat);
    snkR.position.set(0.095, 0.045, 0.04);
    // Cute casual canvas backpack (iconic on the latecomer in Concept C!)
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.14), packMat);
    backpack.position.set(0, 0.63, -0.22);
    backpack.castShadow = true;

    casualGroup.add(hoodie, hoodRim, teeStripe, cArmL, cArmR, cLegL, cLegR, snkL, snkR, backpack);
    casualGroup.visible = false;
    bodyRoot.add(casualGroup);

    // 6. Floating subtle overhead frown badge (ONLY appears cleanly when shamed / frowning
    //    so you immediately spot dissenters from every camera angle!)
    const badgeMat = new THREE.SpriteMaterial({
      map: this._badgeFrown,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const badgeSprite = new THREE.Sprite(badgeMat);
    badgeSprite.position.set(0, 1.66, 0);
    badgeSprite.scale.set(0.56, 0.56, 1);
    badgeSprite.renderOrder = 6;
    root.add(badgeSprite);

    // Invisible click hit-target cylinder for effortless clicking to flip any person's outfit!
    const hitMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.40, 0.40, 1.45, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitMesh.position.y = 0.72;
    hitMesh.userData.personIndex = idx;
    root.add(hitMesh);

    root.visible = false;
    this.scene.add(root);

    return {
      root,
      bodyRoot,
      suitGroup,
      casualGroup,
      faceMat,
      nodeRingMat,
      spotMat,
      rippleMesh,
      rippleMat,
      badgeSprite,
      badgeMat,
      hitMesh,
      curMood: 'smile',
    };
  }

  _initFigurinesPool() {
    this.figurines = [];
    this.hitMeshes = [];
    for (let i = 0; i < MAX_PEOPLE; i++) {
      const fig = this._buildFigurine(i);
      this.figurines.push(fig);
      this.hitMeshes.push(fig.hitMesh);
    }
  }

  _initPointerHandlers() {
    const dom = this.renderer.domElement;

    const pickPersonIndex = (ev) => {
      const rect = dom.getBoundingClientRect();
      this._pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      this._pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
      this._raycaster.setFromCamera(this._pointerNdc, this.camera);
      const activeHits = this.hitMeshes.slice(0, this.sim.people.length);
      const hits = this._raycaster.intersectObjects(activeHits, false);
      if (hits.length > 0) {
        return hits[0].object.userData.personIndex;
      }
      return -1;
    };

    this._onPointerDown = (ev) => {
      this._pointerDownPos.x = ev.clientX;
      this._pointerDownPos.y = ev.clientY;
    };

    this._onPointerMove = (ev) => {
      const idx = pickPersonIndex(ev);
      this._hoveredIdx = idx;
      this.container.classList.toggle('is-probe-hover', idx >= 0);
    };

    this._onPointerUp = (ev) => {
      if (ev.button !== 0) return;
      const moved = Math.hypot(
        ev.clientX - this._pointerDownPos.x,
        ev.clientY - this._pointerDownPos.y
      );
      // Crisp click (not an orbit drag) flips that person's outfit immediately!
      if (moved < 6) {
        const idx = pickPersonIndex(ev);
        if (idx >= 0) {
          this.sim.flipPerson(idx);
          if (this.callbacks.onFirstInteract) this.callbacks.onFirstInteract();
          this._dirty = true;
        }
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerup', this._onPointerUp);
  }

  setProbeGridPos(gx, gy) {
    this.probeGx = gx;
    this.probeGy = gy;
    this._dirty = true;
  }

  syncRockFromSim() {
    this.graphGroup.visible = Boolean(this.sim.showGraph);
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

  _updateScene() {
    const people = this.sim.people;
    const edges = this.sim.edges;
    const n = people.length;
    const t = this._time;

    // 1. Update Figurines, Expressions, Staring Orientation & Awkwardness Ripples
    for (let i = 0; i < MAX_PEOPLE; i++) {
      const fig = this.figurines[i];
      if (i >= n) {
        fig.root.visible = false;
        continue;
      }

      const p = people[i];
      fig.root.visible = true;
      fig.root.position.set(p.x, 0, p.z);

      // Gentle entrance pop + outfit-change celebratory/reactive bounce
      const pop = Math.sin(p.flipPop * Math.PI) * 0.24;
      const enterSc = 0.2 + 0.8 * Math.min(1, p.entryAlpha * 1.4);
      const sway = Math.sin(t * 2.1 + p.phase) * 0.022;
      fig.bodyRoot.position.y = pop;
      fig.bodyRoot.scale.set(enterSc, enterSc * (1.0 + pop * 0.12), enterSc);
      fig.bodyRoot.rotation.set(0, p.yaw, sway);

      // Show Suit vs Casual outfit
      const isSuit = p.outfit > 0;
      fig.suitGroup.visible = isSuit;
      fig.casualGroup.visible = !isSuit;

      // Update ceramic head facial expression texture
      const nextMood = p.comfort < -0.14 ? 'frown' : p.comfort < 0.22 ? 'neutral' : 'smile';
      if (fig.curMood !== nextMood) {
        fig.curMood = nextMood;
        fig.faceMat.map =
          nextMood === 'frown'
            ? this._faceFrown
            : nextMood === 'neutral'
              ? this._faceNeutral
              : this._faceSmile;
        fig.faceMat.needsUpdate = true;
      }

      // Under-foot node ring & hover highlight
      const isHovered = i === this._hoveredIdx;
      if (p.shameIntensity > 0.12) {
        fig.nodeRingMat.color.set('#f45b46');
        fig.nodeRingMat.opacity = 0.88;
      } else if (isHovered) {
        fig.nodeRingMat.color.set('#e5a93c');
        fig.nodeRingMat.opacity = 0.94;
      } else {
        fig.nodeRingMat.color.set(isSuit ? '#3a7f8c' : '#c68236');
        fig.nodeRingMat.opacity = this.sim.showGraph ? 0.68 : 0.24;
      }

      // Pulsing coral-red awkwardness spotlight & expanding floor ripple under frowning dissenters!
      const sh = p.shameIntensity;
      if (sh > 0.04) {
        fig.spotMat.opacity = sh * (0.76 + 0.16 * Math.sin(t * 4.2 + p.phase));
        const rp = (t * 0.65 + p.phase * 0.2) % 1.0;
        const rScale = 0.9 + rp * 1.95;
        fig.rippleMesh.scale.set(rScale, rScale, 1);
        fig.rippleMat.opacity = sh * (1.0 - rp) * 0.74;

        // Crisp floating frown badge gently bobs above shamed dissenter's head
        fig.badgeMat.map = this._badgeFrown;
        fig.badgeMat.opacity = Math.min(0.96, sh * 1.15);
        fig.badgeSprite.position.y = 1.68 + Math.sin(t * 3.8 + p.phase) * 0.045;
      } else if (n === 1) {
        // Solo mode: display warm smiling badge so pure Free Will is unmistakable!
        fig.spotMat.opacity = 0;
        fig.rippleMat.opacity = 0;
        fig.badgeMat.map = this._badgeSmile;
        fig.badgeMat.opacity = 0.92;
        fig.badgeSprite.position.y = 1.66 + Math.sin(t * 2.2) * 0.03;
      } else {
        fig.spotMat.opacity = 0;
        fig.rippleMat.opacity = 0;
        fig.badgeMat.opacity = 0;
      }
    }

    // 2. Update Under-Foot Social Connection Graph!
    this.graphGroup.visible = Boolean(this.sim.showGraph);
    if (this.sim.showGraph) {
      const eCount = Math.min(edges.length, MAX_EDGES);
      let agreeCount = 0;
      let ribbonCount = 0;
      let beadCount = 0;
      const dummy = this._dummy;

      for (let i = 0; i < eCount; i++) {
        const e = edges[i];
        const pa = people[e.a];
        const pb = people[e.b];
        if (!pa || !pb) continue;

        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const len = Math.hypot(dx, dz);
        if (len < 0.25) continue;

        const ang = Math.atan2(-dz, dx);
        const midX = (pa.x + pb.x) * 0.5;
        const midZ = (pa.z + pb.z) * 0.5;
        const ten = e.tension; // 0 = agree, 1 = disagree/shame!

        if (ten > 0.20) {
          // Bold glowing flat coral ribbon + traveling peer-pressure pulse bead on disagreeing ties!
          dummy.position.set(midX, 0.031, midZ);
          dummy.rotation.set(0, ang, 0);
          dummy.scale.set(Math.max(0.1, len - 0.55), 1.0, 0.65 + ten * 0.65);
          dummy.updateMatrix();
          this.tensionRibbons.setMatrixAt(ribbonCount, dummy.matrix);
          this._tmpColor.setRGB(0.95, 0.30 + 0.14 * Math.sin(t * 5.0 + i), 0.22);
          this.tensionRibbons.setColorAt(ribbonCount, this._tmpColor);
          ribbonCount++;

          const fracRaw = (t * 0.72 + i * 0.37) % 1.0;
          const frac = e.dir >= 0 ? fracRaw : 1.0 - fracRaw;
          dummy.position.set(pa.x + dx * frac, 0.058, pa.z + dz * frac);
          dummy.rotation.set(0, 0, 0);
          const bSc = 0.78 + ten * 0.52;
          dummy.scale.set(bSc, bSc, bSc);
          dummy.updateMatrix();
          this.pulseBeads.setMatrixAt(beadCount, dummy.matrix);
          beadCount++;
        } else {
          // Crisp inlaid slate-teal / warm-ochre floor ribbon for agreeing social ties!
          dummy.position.set(midX, 0.025, midZ);
          dummy.rotation.set(0, ang, 0);
          dummy.scale.set(Math.max(0.1, len - 0.62), 1.0, 1.0);
          dummy.updateMatrix();
          this.agreeRibbons.setMatrixAt(agreeCount, dummy.matrix);
          if (pa.outfit > 0) {
            this._tmpColor.setHex(0x3a7f8a); // Suit-Suit calm architectural teal
          } else {
            this._tmpColor.setHex(0xb87e3a); // Casual-Casual warm terracotta-ochre
          }
          this.agreeRibbons.setColorAt(agreeCount, this._tmpColor);
          agreeCount++;
        }
      }

      this.agreeRibbons.count = agreeCount;
      this.agreeRibbons.instanceMatrix.needsUpdate = true;
      if (this.agreeRibbons.instanceColor) this.agreeRibbons.instanceColor.needsUpdate = true;

      this.tensionRibbons.count = ribbonCount;
      this.tensionRibbons.instanceMatrix.needsUpdate = true;
      if (this.tensionRibbons.instanceColor) this.tensionRibbons.instanceColor.needsUpdate = true;

      this.pulseBeads.count = beadCount;
      this.pulseBeads.instanceMatrix.needsUpdate = true;
    }
  }

  render(dt, isPaused) {
    if (!isPaused) {
      this._time += dt;
    }
    this._updateScene();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._dirty = false;
  }

  dispose() {
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    dom.removeEventListener('pointermove', this._onPointerMove);
    dom.removeEventListener('pointerup', this._onPointerUp);
    this.container.classList.remove('is-probe-hover');
    this.controls.dispose();
    this.renderer.dispose();
    if (dom.parentNode === this.container) {
      this.container.removeChild(dom);
    }
  }
}
