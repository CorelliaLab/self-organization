import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// 3D Phase-Space Manifold View:
// A softly lit, dynamically warping white gridded sheet that sinks into attractor basins
// and pushes up at unstable centers, with a glowing state dot and long fading trail.

const SHEET_SEG = 34;
const SHEET_SIZE = 3.2;
const FIELD_RES = 24;
const TRAIL_LEN = 420;
const DELAY_BUF_LEN = 128;

export class ManifoldView {
  constructor(containerEl, regimeEl) {
    this.container = containerEl;
    this.regimeEl = regimeEl;

    // Smoothed signal & derivatives for canonical phase portrait (v, dv/dt, d2v/dt2)
    this.prevRaw = 0;
    this.filtS = 0;
    this.filtDs = 0;
    this.filtD2s = 0;
    this.prevFiltS = 0;
    this.prevFiltDs = 0;
    this.sampleCount = 0;

    // Recent peak buffers for clean adaptive scaling with a physical laminar floor
    this.sBuf = new Float32Array(DELAY_BUF_LEN);
    this.dsBuf = new Float32Array(DELAY_BUF_LEN);
    this.d2Buf = new Float32Array(DELAY_BUF_LEN);
    this.bufHead = 0;
    this.bufCount = 0;

    this.minScaleS = 0.0045;
    this.minScaleDs = 0.00045;
    this.scaleS = 0.008;
    this.scaleDs = 0.0008;

    // Residence density field on [-1.35, 1.35]^2 for genuine attractor basin sculpting
    this.density = new Float32Array(FIELD_RES * FIELD_RES);
    this.heightSmooth = new Float32Array((SHEET_SEG + 1) * (SHEET_SEG + 1));

    // Trail history in world space (x, y, z) + phase coordinates (px, pz)
    this.trailPhaseX = new Float32Array(TRAIL_LEN);
    this.trailPhaseZ = new Float32Array(TRAIL_LEN);
    this.trailPhaseLift = new Float32Array(TRAIL_LEN);
    this.trailHead = 0;
    this.trailCount = 0;

    // Current dot state
    this.curX = 0;
    this.curZ = 0;
    this.curLift = 0;
    this.smoothX = 0;
    this.smoothZ = 0;
    this.smoothLift = 0;

    // Orbital statistics for basin repeller dome & live regime indicator
    this.avgRadius = 0;
    this.centerOccupancy = 1;
    this.radiusStatsBuf = new Float32Array(220);
    this.radiusStatsHead = 0;
    this.radiusStatsCount = 0;
    this.regimeFrameCounter = 0;

    // Optional explicit potential landscape override (e.g., Landau double-well)
    this.landscapeMode = null;

    // World-specific 3D phase-space axis labels (X = state, Z = rate, Y = attractor basin / curvature)
    this.axisLabels = {
      x: 'State s',
      z: 'Rate ds/dt',
      y: 'Basin · d²s',
    };
    this._projVec = new THREE.Vector3();

    this._initThree();
    this._initAxisLabels();
    this.resize();
  }

  setLandscapeMode(cfg = null) {
    this.landscapeMode = cfg;
  }

  setAxisLabels(labels = null) {
    if (!labels) return;
    this.axisLabels = {
      x: labels.x || 'State s',
      z: labels.z || 'Rate ds/dt',
      y: labels.y || 'Basin · d²s',
    };
    if (this.xLabelEl) this.xLabelEl.textContent = `${this.axisLabels.x} →`;
    if (this.zLabelEl) this.zLabelEl.textContent = `${this.axisLabels.z} →`;
    if (this.yLabelEl) this.yLabelEl.textContent = `↑ ${this.axisLabels.y}`;
    this._needsRender = true;
  }

  _initThree() {
    this.scene = new THREE.Scene();

    const w = Math.max(120, this.container.clientWidth || 300);
    const h = Math.max(120, this.container.clientHeight || 220);

    this.camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 40);
    this.camera.position.set(2.95, 3.15, 3.45);
    this.camera.lookAt(0, -0.08, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x000000, 0);
    this.container.appendChild(this.renderer.domElement);

    // Gentle interactive orbit so users can tilt the manifold to inspect the basin depth
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.minPolarAngle = 0.36;
    this.controls.maxPolarAngle = 1.24;
    this.controls.target.set(0, -0.10, 0);
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.38;

    this._needsRender = true;
    this.controls.addEventListener('change', () => {
      this._needsRender = true;
    });
    // Pause gentle auto-rotate while dragging
    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false;
      this._needsRender = true;
    });

    // Soft studio daylight lighting to sculpt the white sheet hills & valleys clearly
    const hemi = new THREE.HemisphereLight(0xffffff, 0xb8cbd6, 1.08);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffaf2, 1.18);
    keyLight.position.set(3.2, 5.4, 2.6);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcbe2ee, 0.58);
    rimLight.position.set(-3.5, 2.2, -2.8);
    this.scene.add(rimLight);

    // 1. White Sculpted Manifold Sheet
    const sheetGeo = new THREE.PlaneGeometry(SHEET_SIZE, SHEET_SIZE, SHEET_SEG, SHEET_SEG);
    sheetGeo.rotateX(-Math.PI / 2);

    // Vertex alpha / tint mask via subtle vertex colors so edges soften gracefully
    const vertCount = sheetGeo.attributes.position.count;
    const sheetColors = new Float32Array(vertCount * 3);
    const pos = sheetGeo.attributes.position;
    for (let i = 0; i < vertCount; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const r = Math.hypot(vx, vz) / (SHEET_SIZE * 0.5);
      const shade = 1.0 - Math.max(0, r - 0.65) * 0.07;
      sheetColors[i * 3] = shade;
      sheetColors[i * 3 + 1] = shade;
      sheetColors[i * 3 + 2] = Math.min(1.0, shade + 0.012);
    }
    sheetGeo.setAttribute('color', new THREE.BufferAttribute(sheetColors, 3));

    const sheetMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.64,
      metalness: 0.02,
      transparent: true,
      opacity: 0.90,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    this.sheetMesh = new THREE.Mesh(sheetGeo, sheetMat);
    this.sheetMesh.renderOrder = 1;
    this.scene.add(this.sheetMesh);

    // 2. Crisp Architectural Grid Lines Lying Directly on the Warped White Sheet
    this.gridStep = 2;
    const lineSegCount =
      (Math.floor(SHEET_SEG / this.gridStep) + 1) * SHEET_SEG * 2;
    this.gridPositions = new Float32Array(lineSegCount * 2 * 3);
    this.gridColors = new Float32Array(lineSegCount * 2 * 3);

    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.BufferAttribute(this.gridPositions, 3));
    gridGeo.setAttribute('color', new THREE.BufferAttribute(this.gridColors, 3));

    const gridMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.gridLines = new THREE.LineSegments(gridGeo, gridMat);
    this.gridLines.renderOrder = 2;
    this.scene.add(this.gridLines);

    // Subtle center crosshair axes right on the sheet (slightly stronger than grid)
    this.axisPositions = new Float32Array(SHEET_SEG * 2 * 2 * 3);
    const axisGeo = new THREE.BufferGeometry();
    axisGeo.setAttribute('position', new THREE.BufferAttribute(this.axisPositions, 3));
    const axisMat = new THREE.LineBasicMaterial({
      color: 0x3b6070,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.axisLines = new THREE.LineSegments(axisGeo, axisMat);
    this.axisLines.renderOrder = 2;
    this.scene.add(this.axisLines);

    // 2b. Crisp 3D Axis Arrowheads (+X state, +Z rate) + Corner Vertical Basin/Curvature Axis (+Y)
    const half = SHEET_SIZE * 0.5;
    const arrowGeo = new THREE.ConeGeometry(0.044, 0.13, 10);
    const arrowMatXZ = new THREE.MeshBasicMaterial({
      color: 0x2f5a6b,
      transparent: true,
      opacity: 0.78,
    });
    const arrowMatY = new THREE.MeshBasicMaterial({
      color: 0x8a5b32,
      transparent: true,
      opacity: 0.78,
    });

    this.xArrow = new THREE.Mesh(arrowGeo, arrowMatXZ);
    this.xArrow.rotation.z = -Math.PI * 0.5; // Points along +X
    this.xArrow.position.set(half + 0.05, 0.08, 0);
    this.xArrow.renderOrder = 4;
    this.scene.add(this.xArrow);

    this.zArrow = new THREE.Mesh(arrowGeo, arrowMatXZ);
    this.zArrow.rotation.x = Math.PI * 0.5; // Points along +Z
    this.zArrow.position.set(0, 0.08, half + 0.05);
    this.zArrow.renderOrder = 4;
    this.scene.add(this.zArrow);

    // Delicate vertical Y-axis indicator at corner (-half, y, -half) showing Basin Depth / d²s lift
    const yStemGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-half, -0.26, -half),
      new THREE.Vector3(-half, 0.54, -half),
    ]);
    const yStemMat = new THREE.LineBasicMaterial({
      color: 0x8a5b32,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    this.yAxisStem = new THREE.Line(yStemGeo, yStemMat);
    this.yAxisStem.renderOrder = 3;
    this.scene.add(this.yAxisStem);

    this.yArrow = new THREE.Mesh(arrowGeo, arrowMatY);
    this.yArrow.position.set(-half, 0.58, -half);
    this.yArrow.renderOrder = 4;
    this.scene.add(this.yArrow);

    // 3. Long Fading Trajectory Trail (Ribbon Mesh for crisp line thickness in WebGL)
    const ribbonVerts = TRAIL_LEN * 2;
    const ribbonPos = new Float32Array(ribbonVerts * 3);
    const ribbonCol = new Float32Array(ribbonVerts * 4); // RGBA for smooth fading tail
    const ribbonIdx = [];
    for (let i = 0; i < TRAIL_LEN - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      ribbonIdx.push(a, b, c, b, d, c);
    }
    const ribbonGeo = new THREE.BufferGeometry();
    ribbonGeo.setAttribute('position', new THREE.BufferAttribute(ribbonPos, 3));
    ribbonGeo.setAttribute('color', new THREE.BufferAttribute(ribbonCol, 4));
    ribbonGeo.setIndex(ribbonIdx);
    ribbonGeo.setDrawRange(0, 0);

    const ribbonMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        attribute vec4 color;
        varying vec4 vColor;
        void main() {
          vColor = color;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec4 vColor;
        void main() {
          if (vColor.a < 0.005) discard;
          gl_FragColor = vColor;
        }
      `,
    });
    this.trailMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.renderOrder = 4;
    this.scene.add(this.trailMesh);

    // Subtle soft shadow trace projected directly onto the white sheet
    this.shadowPos = new Float32Array(TRAIL_LEN * 3);
    const shadowGeo = new THREE.BufferGeometry();
    shadowGeo.setAttribute('position', new THREE.BufferAttribute(this.shadowPos, 3));
    shadowGeo.setDrawRange(0, 0);
    const shadowMat = new THREE.LineBasicMaterial({
      color: 0x3b5866,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    this.shadowLine = new THREE.Line(shadowGeo, shadowMat);
    this.shadowLine.frustumCulled = false;
    this.shadowLine.renderOrder = 3;
    this.scene.add(this.shadowLine);

    // 4. Glowing State Dot + Soft Halo
    const dotGeo = new THREE.SphereGeometry(0.060, 20, 16);
    const dotMat = new THREE.MeshStandardMaterial({
      color: 0xd4672f,
      emissive: 0xc85a24,
      emissiveIntensity: 0.45,
      roughness: 0.28,
      metalness: 0.1,
    });
    this.dotMesh = new THREE.Mesh(dotGeo, dotMat);
    this.dotMesh.renderOrder = 5;
    this.scene.add(this.dotMesh);

    // Subtle halo ring around the live dot
    const haloCanvas = document.createElement('canvas');
    haloCanvas.width = 64;
    haloCanvas.height = 64;
    const hCtx = haloCanvas.getContext('2d');
    const grad = hCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(216, 108, 48, 0.58)');
    grad.addColorStop(0.45, 'rgba(216, 108, 48, 0.18)');
    grad.addColorStop(1, 'rgba(216, 108, 48, 0.0)');
    hCtx.fillStyle = grad;
    hCtx.fillRect(0, 0, 64, 64);
    const haloTex = new THREE.CanvasTexture(haloCanvas);
    const haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      depthWrite: false,
    });
    this.dotHalo = new THREE.Sprite(haloMat);
    this.dotHalo.scale.set(0.34, 0.34, 1);
    this.dotHalo.renderOrder = 6;
    this.scene.add(this.dotHalo);

    this._updateSheetGeometry();
  }

  _initAxisLabels() {
    const layer = document.createElement('div');
    layer.className = 'manifold-axis-layer';
    layer.setAttribute('aria-hidden', 'true');

    const mk = (cls, text) => {
      const el = document.createElement('span');
      el.className = `manifold-axis-label ${cls}`;
      el.textContent = text;
      layer.appendChild(el);
      return el;
    };

    this.xLabelEl = mk('manifold-axis-label--x', `${this.axisLabels.x} →`);
    this.zLabelEl = mk('manifold-axis-label--z', `${this.axisLabels.z} →`);
    this.yLabelEl = mk('manifold-axis-label--y', `↑ ${this.axisLabels.y}`);

    this.container.appendChild(layer);
    this.axisLayerEl = layer;
  }

  _updateAxisLabels() {
    if (!this.xLabelEl || !this.zLabelEl || !this.yLabelEl) return;
    const w = this.container.clientWidth || 300;
    const h = this.container.clientHeight || 220;
    if (w < 60 || h < 60) return;

    this.camera.updateMatrixWorld();
    const half = SHEET_SIZE * 0.5;
    const v = this._projVec;

    const projectAnchor = (ax, ay, az, el) => {
      v.set(ax, ay, az).project(this.camera);
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;
      const halfW = Math.max(28, (el.offsetWidth || 64) * 0.5);
      const cx = Math.max(halfW + 6, Math.min(w - halfW - 6, sx));
      const cy = Math.max(11, Math.min(h - 11, sy));
      return { el, x: cx, y: cy };
    };

    const yEdgeX = this.xArrow ? this.xArrow.position.y : 0.08;
    const yEdgeZ = this.zArrow ? this.zArrow.position.y : 0.08;
    const yTop = this.yArrow ? this.yArrow.position.y + 0.14 : 0.72;

    const pts = [
      projectAnchor(half + 0.24, yEdgeX + 0.05, 0, this.xLabelEl),
      projectAnchor(0, yEdgeZ + 0.05, half + 0.24, this.zLabelEl),
      projectAnchor(-half, yTop, -half, this.yLabelEl),
    ];

    // Gentle de-overlap so rotating labels never stack on top of each other
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dx = Math.abs(pts[i].x - pts[j].x);
        const dy = pts[j].y - pts[i].y;
        if (dx < 68 && Math.abs(dy) < 17) {
          const push = (17 - Math.abs(dy)) * 0.55;
          if (dy >= 0) {
            pts[i].y = Math.max(11, pts[i].y - push);
            pts[j].y = Math.min(h - 11, pts[j].y + push);
          } else {
            pts[i].y = Math.min(h - 11, pts[i].y + push);
            pts[j].y = Math.max(11, pts[j].y - push);
          }
        }
      }
    }

    for (const p of pts) {
      p.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(120, Math.floor(rect.width));
    const h = Math.max(120, Math.floor(rect.height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this._updateAxisLabels();
  }

  clear() {
    this.sBuf.fill(0);
    this.dsBuf.fill(0);
    this.d2Buf.fill(0);
    this.bufHead = 0;
    this.bufCount = 0;
    this.sampleCount = 0;
    this.filtS = 0;
    this.filtDs = 0;
    this.filtD2s = 0;
    this.prevFiltS = 0;
    this.prevFiltDs = 0;
    this.density.fill(0);
    this.trailHead = 0;
    this.trailCount = 0;
    this.scaleS = 0.008;
    this.scaleDs = 0.0008;
    this.avgRadius = 0;
    this.centerOccupancy = 1;
    this.radiusStatsCount = 0;
    this.radiusStatsHead = 0;
    this.smoothX = 0;
    this.smoothZ = 0;
    this.smoothLift = 0;
    this.trailMesh.geometry.setDrawRange(0, 0);
    this.shadowLine.geometry.setDrawRange(0, 0);
  }

  // Feed one new live probe lateral velocity sample vy(t)
  push(vy) {
    this.sampleCount++;
    if (this.sampleCount === 1) {
      this.filtS = vy;
      this.prevFiltS = vy;
      this.filtDs = 0;
      this.prevFiltDs = 0;
      this.filtD2s = 0;
    } else {
      this.filtS += (vy - this.filtS) * 0.38;
      const rawDs = this.filtS - this.prevFiltS;
      this.prevFiltS = this.filtS;
      this.filtDs += (rawDs - this.filtDs) * 0.34;
      const rawD2 = this.filtDs - this.prevFiltDs;
      this.prevFiltDs = this.filtDs;
      this.filtD2s += (rawD2 - this.filtD2s) * 0.28;
    }

    this.sBuf[this.bufHead] = this.filtS;
    this.dsBuf[this.bufHead] = this.filtDs;
    this.d2Buf[this.bufHead] = this.filtD2s;
    this.bufHead = (this.bufHead + 1) % DELAY_BUF_LEN;
    if (this.bufCount < DELAY_BUF_LEN) this.bufCount++;

    // Adaptive scale with physical laminar floor so fixed points sit calmly at origin
    let peakS = this.minScaleS;
    let peakDs = this.minScaleDs;
    for (let i = 0; i < this.bufCount; i++) {
      const aS = Math.abs(this.sBuf[i]);
      const aDs = Math.abs(this.dsBuf[i]);
      if (aS > peakS) peakS = aS;
      if (aDs > peakDs) peakDs = aDs;
    }
    this.scaleS += (Math.max(this.minScaleS, peakS * 1.28) - this.scaleS) * 0.06;
    this.scaleDs += (Math.max(this.minScaleDs, peakDs * 1.28) - this.scaleDs) * 0.06;

    const worldLimit = SHEET_SIZE * 0.36;
    let px;
    let pz;
    let pLift;

    if (this.landscapeMode && this.landscapeMode.type === 'doubleWell') {
      // Direct consensus coordinate M in [-1 (Casual), +1 (Suit)] across the Landau double well!
      const wellX = SHEET_SIZE * 0.30;
      const mClamped = Math.max(-1.08, Math.min(1.08, this.filtS));
      px = mClamped * wellX;
      pz = Math.tanh((this.filtDs / 0.022) * 0.92) * (worldLimit * 0.72);
      pLift = Math.tanh((this.filtD2s / 0.008) * 0.75) * 0.09;
    } else {
      const s0 = this.filtS / this.scaleS;
      const s1 = this.filtDs / this.scaleDs;
      const s2 = this.filtD2s / (this.scaleDs * 0.35 + 1e-6);

      // Keep excursions gracefully framed within the white sheet even in wild chaotic spikes
      px = Math.tanh(s0 * 0.95) * worldLimit;
      pz = Math.tanh(s1 * 0.95) * worldLimit;
      pLift = Math.tanh(s2 * 0.85) * 0.13;
    }

    this.curX = px;
    this.curZ = pz;
    this.curLift = pLift;

    this.smoothX += (px - this.smoothX) * 0.45;
    this.smoothZ += (pz - this.smoothZ) * 0.45;
    this.smoothLift += (pLift - this.smoothLift) * 0.32;

    // Store in trail ring buffer
    this.trailPhaseX[this.trailHead] = this.smoothX;
    this.trailPhaseZ[this.trailHead] = this.smoothZ;
    this.trailPhaseLift[this.trailHead] = this.smoothLift;
    this.trailHead = (this.trailHead + 1) % TRAIL_LEN;
    if (this.trailCount < TRAIL_LEN) this.trailCount++;

    // Update orbital statistics
    const rNorm = Math.hypot(this.smoothX, this.smoothZ) / worldLimit;
    this.avgRadius += (rNorm - this.avgRadius) * 0.025;
    const isNearCenter = rNorm < 0.16 ? 1.0 : 0.0;
    this.centerOccupancy += (isNearCenter - this.centerOccupancy) * 0.02;

    this.radiusStatsBuf[this.radiusStatsHead] = rNorm;
    this.radiusStatsHead = (this.radiusStatsHead + 1) % this.radiusStatsBuf.length;
    if (this.radiusStatsCount < this.radiusStatsBuf.length) this.radiusStatsCount++;

    // Deposit real residence density onto the manifold basin field
    this._depositDensity(this.smoothX, this.smoothZ);

    // Periodically classify live regime label from the actual probe trajectory
    this.regimeFrameCounter++;
    if (this.regimeFrameCounter % 20 === 0) {
      this._updateRegimeIndicator();
    }
  }

  _depositDensity(wx, wz) {
    const half = SHEET_SIZE * 0.5;
    const invHalf = 1.0 / half;
    const gx = (wx * invHalf * 0.5 + 0.5) * (FIELD_RES - 1);
    const gz = (wz * invHalf * 0.5 + 0.5) * (FIELD_RES - 1);

    // Exponential fade so old attractors relax gracefully when sliders or probe move
    const decay = 0.992;
    for (let i = 0; i < this.density.length; i++) {
      this.density[i] *= decay;
    }

    const rad = 3.2;
    const inv2Sig2 = 1.0 / (2.0 * 1.35 * 1.35);
    const xMin = Math.max(0, Math.floor(gx - rad));
    const xMax = Math.min(FIELD_RES - 1, Math.ceil(gx + rad));
    const zMin = Math.max(0, Math.floor(gz - rad));
    const zMax = Math.min(FIELD_RES - 1, Math.ceil(gz + rad));

    for (let iz = zMin; iz <= zMax; iz++) {
      const dz = iz - gz;
      const row = iz * FIELD_RES;
      for (let ix = xMin; ix <= xMax; ix++) {
        const dx = ix - gx;
        const g = Math.exp(-(dx * dx + dz * dz) * inv2Sig2);
        this.density[row + ix] = Math.min(4.2, this.density[row + ix] + g * 0.075);
      }
    }
  }

  // Evaluate manifold surface elevation at world (wx, wz)
  _evalSheetHeight(wx, wz) {
    const half = SHEET_SIZE * 0.5;

    if (this.landscapeMode && this.landscapeMode.type === 'doubleWell') {
      // Exact Landau Pitchfork-Bifurcation Double-Well Potential!
      // depth = 0 -> gentle flat single valley (Solo / Free Will)
      // depth = 1 -> two deep cultural basins (-X Casual, +X Suit) separated by a central ridge!
      const depth = this.landscapeMode.depth ?? 0.8;
      const wellX = SHEET_SIZE * 0.30;
      const u = wx / wellX; // -1 = Casual basin, 0 = central hill, +1 = Suit basin
      const vz = wz / half;
      const r2 = (wx * wx + wz * wz) / (half * half);
      const edgeFade = Math.max(0, 1.0 - Math.pow(Math.min(1, Math.sqrt(r2)), 4.0) * 0.55);

      const wellLeft = Math.exp(-((wx + wellX) * (wx + wellX) + wz * wz * 1.15) / 0.52);
      const wellRight = Math.exp(-((wx - wellX) * (wx - wellX) + wz * wz * 1.15) / 0.52);
      const centerRidge = Math.exp(-(wx * wx * 2.2 + wz * wz * 0.85) / 0.55);

      const doubleWellY = depth * (-0.42 * (wellLeft + wellRight) + 0.30 * centerRidge);
      const flatSoloY = (1.0 - depth) * (-0.12 * Math.exp(-r2 * 1.6) + 0.07 * u * u);

      // Subtle live dimple under current state bead
      const dx = wx - this.smoothX;
      const dz = wz - this.smoothZ;
      const dotDimple = -0.055 * Math.exp(-(dx * dx + dz * dz) / 0.14);

      const zConfine = 0.14 * Math.min(1.2, vz * vz);
      const outerRim = 0.08 * Math.min(1.4, r2);
      return (doubleWellY + flatSoloY + dotDimple) * edgeFade + zConfine + outerRim;
    }

    const u = (wx / half) * 0.5 + 0.5;
    const v = (wz / half) * 0.5 + 0.5;
    const fx = Math.max(0, Math.min(FIELD_RES - 1.001, u * (FIELD_RES - 1)));
    const fz = Math.max(0, Math.min(FIELD_RES - 1.001, v * (FIELD_RES - 1)));
    const x0 = fx | 0;
    const z0 = fz | 0;
    const tx = fx - x0;
    const tz = fz - z0;
    const i00 = z0 * FIELD_RES + x0;

    const d =
      this.density[i00] * (1 - tx) * (1 - tz) +
      this.density[i00 + 1] * tx * (1 - tz) +
      this.density[i00 + FIELD_RES] * (1 - tx) * tz +
      this.density[i00 + FIELD_RES + 1] * tx * tz;

    // 1. Attractor basin depression: space sinks down where the trajectory stabilizes
    const basinSink = -0.38 * Math.tanh(d * 0.78);

    // 2. Unstable fixed-point repeller dome (Hopf / Mexican-hat push-up at origin
    //    when an orbit encircles the center without settling into it)
    const r2 = (wx * wx + wz * wz) / (half * half);
    const orbitStrength = Math.max(0, Math.min(1, (this.avgRadius - 0.14) * 2.5));
    const hollowCenter = Math.max(0, 1.0 - this.centerOccupancy * 2.0);
    const repellerPush = 0.34 * orbitStrength * hollowCenter * Math.exp(-r2 * 9.5);

    // 3. Subtle immediate gravity dimple beneath the live state dot
    const dx = wx - this.smoothX;
    const dz = wz - this.smoothZ;
    const dotDimple = -0.075 * Math.exp(-(dx * dx + dz * dz) / 0.14);

    // 4. Gentle outer rim lift (global confining potential bowl)
    const bowl = 0.09 * Math.min(1.4, r2);

    // Smooth taper at far boundary so sheet edges stay poised
    const edgeFade = Math.max(0, 1.0 - Math.pow(Math.min(1, Math.sqrt(r2)), 4.0) * 0.65);

    return (basinSink + repellerPush + dotDimple) * edgeFade + bowl;
  }

  _updateSheetGeometry() {
    const geo = this.sheetMesh.geometry;
    const pos = geo.attributes.position;
    const N = SHEET_SEG + 1;

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      const targetH = this._evalSheetHeight(vx, vz);
      this.heightSmooth[i] += (targetH - this.heightSmooth[i]) * 0.16;
      pos.setY(i, this.heightSmooth[i]);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();

    // Update grid lines to hug the warped white sheet with clean slate contrast
    const gPos = this.gridPositions;
    const gCol = this.gridColors;
    const step = this.gridStep;
    const half = SHEET_SIZE * 0.5;
    let ptr = 0;
    let cptr = 0;

    const writeVert = (ix, iz) => {
      const idx = iz * N + ix;
      const vx = pos.getX(idx);
      const vy = pos.getY(idx) + 0.006;
      const vz = pos.getZ(idx);
      gPos[ptr++] = vx;
      gPos[ptr++] = vy;
      gPos[ptr++] = vz;

      const rNorm = Math.min(1.0, Math.hypot(vx, vz) / (half * 1.15));
      const depthDarken = Math.max(0, -vy * 0.65);
      const baseShade = 0.44 + rNorm * 0.30 - depthDarken * 0.24;
      gCol[cptr++] = Math.max(0.18, Math.min(0.84, baseShade - 0.05));
      gCol[cptr++] = Math.max(0.26, Math.min(0.88, baseShade + 0.01));
      gCol[cptr++] = Math.max(0.32, Math.min(0.92, baseShade + 0.06));
    };

    // Lines parallel to X
    for (let iz = 0; iz <= SHEET_SEG; iz += step) {
      for (let ix = 0; ix < SHEET_SEG; ix++) {
        writeVert(ix, iz);
        writeVert(ix + 1, iz);
      }
    }
    // Lines parallel to Z
    for (let ix = 0; ix <= SHEET_SEG; ix += step) {
      for (let iz = 0; iz < SHEET_SEG; iz++) {
        writeVert(ix, iz);
        writeVert(ix, iz + 1);
      }
    }
    this.gridLines.geometry.attributes.position.needsUpdate = true;
    this.gridLines.geometry.attributes.color.needsUpdate = true;

    // Update center crosshair axes
    const mid = SHEET_SEG >> 1;
    let aptr = 0;
    for (let ix = 0; ix < SHEET_SEG; ix++) {
      const i0 = mid * N + ix;
      const i1 = i0 + 1;
      this.axisPositions[aptr++] = pos.getX(i0);
      this.axisPositions[aptr++] = pos.getY(i0) + 0.009;
      this.axisPositions[aptr++] = pos.getZ(i0);
      this.axisPositions[aptr++] = pos.getX(i1);
      this.axisPositions[aptr++] = pos.getY(i1) + 0.009;
      this.axisPositions[aptr++] = pos.getZ(i1);
    }
    for (let iz = 0; iz < SHEET_SEG; iz++) {
      const i0 = iz * N + mid;
      const i1 = (iz + 1) * N + mid;
      this.axisPositions[aptr++] = pos.getX(i0);
      this.axisPositions[aptr++] = pos.getY(i0) + 0.009;
      this.axisPositions[aptr++] = pos.getZ(i0);
      this.axisPositions[aptr++] = pos.getX(i1);
      this.axisPositions[aptr++] = pos.getY(i1) + 0.009;
      this.axisPositions[aptr++] = pos.getZ(i1);
    }
    this.axisLines.geometry.attributes.position.needsUpdate = true;

    // Keep +X and +Z arrowheads flush with the warped sheet edges
    if (this.xArrow) {
      const yx = pos.getY(mid * N + SHEET_SEG) + 0.012;
      this.xArrow.position.set(half + 0.055, yx, 0);
    }
    if (this.zArrow) {
      const yz = pos.getY(SHEET_SEG * N + mid) + 0.012;
      this.zArrow.position.set(0, yz, half + 0.055);
    }
  }

  _updateTrailAndDot() {
    const count = this.trailCount;
    if (count < 2) {
      const h0 = this._evalSheetHeight(this.smoothX, this.smoothZ);
      this.dotMesh.position.set(this.smoothX, h0 + 0.12, this.smoothZ);
      this.dotHalo.position.copy(this.dotMesh.position);
      return;
    }

    const rPos = this.trailMesh.geometry.attributes.position.array;
    const rCol = this.trailMesh.geometry.attributes.color.array;
    const sPos = this.shadowPos;

    const startIdx = (this.trailHead - count + TRAIL_LEN) % TRAIL_LEN;
    const liftAmp = Math.min(1.0, this.avgRadius * 1.45);

    let prevX = 0;
    let prevZ = 0;
    for (let i = 0; i < count; i++) {
      const idx = (startIdx + i) % TRAIL_LEN;
      const px = this.trailPhaseX[idx];
      const pz = this.trailPhaseZ[idx];
      const pl = this.trailPhaseLift[idx] * liftAmp;

      const sheetY = this._evalSheetHeight(px, pz);
      // Float clearly above even deep funnel basins so dot & trail are never occluded
      const py = sheetY + 0.11 + Math.abs(pl) * 0.24 + pl * 0.50;

      // Shadow right on the sheet
      sPos[i * 3] = px;
      sPos[i * 3 + 1] = sheetY + 0.012;
      sPos[i * 3 + 2] = pz;

      // Compute tangent perpendicular in XZ for crisp visible ribbon width
      const nextIdx = (startIdx + Math.min(count - 1, i + 1)) % TRAIL_LEN;
      const dx = i < count - 1 ? this.trailPhaseX[nextIdx] - px : px - prevX;
      const dz = i < count - 1 ? this.trailPhaseZ[nextIdx] - pz : pz - prevZ;
      const len = Math.hypot(dx, dz) || 1.0;
      const nx = -dz / len;
      const nz = dx / len;
      prevX = px;
      prevZ = pz;

      const frac = i / (count - 1); // 0 = oldest, 1 = head
      const halfW = 0.014 + Math.pow(frac, 1.2) * 0.030;

      const v0 = i * 2;
      const v1 = v0 + 1;
      rPos[v0 * 3] = px + nx * halfW;
      rPos[v0 * 3 + 1] = py;
      rPos[v0 * 3 + 2] = pz + nz * halfW;

      rPos[v1 * 3] = px - nx * halfW;
      rPos[v1 * 3 + 1] = py;
      rPos[v1 * 3 + 2] = pz - nz * halfW;

      // Rich deep ocean-teal tail transitioning smoothly into luminous warm amber at the head
      const warm = Math.pow(frac, 3.8);
      const r = 0.08 + warm * 0.78;
      const g = 0.34 + warm * 0.08;
      const b = 0.46 - warm * 0.30;
      const alpha = Math.pow(frac, 1.15) * 0.96;

      rCol[v0 * 4] = r; rCol[v0 * 4 + 1] = g; rCol[v0 * 4 + 2] = b; rCol[v0 * 4 + 3] = alpha;
      rCol[v1 * 4] = r; rCol[v1 * 4 + 1] = g; rCol[v1 * 4 + 2] = b; rCol[v1 * 4 + 3] = alpha;

      if (i === count - 1) {
        this.dotMesh.position.set(px, py + 0.015, pz);
        this.dotHalo.position.set(px, py + 0.015, pz);
      }
    }

    this.trailMesh.geometry.attributes.position.needsUpdate = true;
    this.trailMesh.geometry.attributes.color.needsUpdate = true;
    this.trailMesh.geometry.setDrawRange(0, (count - 1) * 6);

    this.shadowLine.geometry.attributes.position.needsUpdate = true;
    this.shadowLine.geometry.setDrawRange(0, count);
  }

  _updateRegimeIndicator() {
    if (!this.regimeEl) return;

    if (this.landscapeMode && this.landscapeMode.type === 'doubleWell') {
      if (this.landscapeMode.isSolo) {
        this.regimeEl.textContent = 'Free Will';
        return;
      }
      const nWin = Math.min(this.trailCount, 240);
      let minX = Infinity;
      let maxX = -Infinity;
      let signCrossings = 0;
      let prevSign = 0;
      const startIdx = (this.trailHead - nWin + TRAIL_LEN) % TRAIL_LEN;
      for (let i = 0; i < nWin; i++) {
        const vx = this.trailPhaseX[(startIdx + i) % TRAIL_LEN];
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        const s = vx > 0.08 ? 1 : vx < -0.08 ? -1 : 0;
        if (s !== 0) {
          if (prevSign !== 0 && s !== prevSign) signCrossings++;
          prevSign = s;
        }
      }
      const span = nWin >= 12 ? maxX - minX : 0;
      if (span > 0.85 && signCrossings >= 2) {
        this.regimeEl.textContent = 'Periodic Orbit';
      } else if (span > 0.42 && Math.abs(this.smoothX) < 0.45) {
        this.regimeEl.textContent = 'Chaotic Clash';
      } else if (this.smoothX > 0.28) {
        this.regimeEl.textContent = 'Suit Basin';
      } else if (this.smoothX < -0.28) {
        this.regimeEl.textContent = 'Casual Basin';
      } else {
        this.regimeEl.textContent = 'Split Ridge';
      }
      return;
    }

    // 1. Physical amplitude floor -> calm Fixed Point
    //    Check both raw excursion and rendered orbit radius so a clearly visible loop is never mislabeled Fixed Point!
    let recentMax = 0;
    const recentN = Math.min(this.bufCount, 80);
    for (let i = 0; i < recentN; i++) {
      const idx = (this.bufHead - 1 - i + DELAY_BUF_LEN) % DELAY_BUF_LEN;
      const a = Math.abs(this.sBuf[idx]);
      if (a > recentMax) recentMax = a;
    }
    if (recentMax < 0.00045 || (recentMax < 0.0018 && this.avgRadius < 0.085)) {
      this.regimeEl.textContent = 'Fixed Point';
      return;
    }

    // Use the full 420-sample trail window so slow multi-decade cycles (e.g. ~18-yr Kuznets waves)
    // and fast woodland stream vortex shedding are both resolved cleanly without skipping bin k=1.
    const nSpec = Math.min(this.trailCount, TRAIL_LEN);
    if (nSpec < 64) {
      this.regimeEl.textContent = 'Transient…';
      return;
    }

    const startIdx = (this.trailHead - nSpec + TRAIL_LEN) % TRAIL_LEN;
    const arr = new Float32Array(nSpec);
    let mean = 0;
    for (let i = 0; i < nSpec; i++) {
      const v = this.trailPhaseX[(startIdx + i) % TRAIL_LEN];
      arr[i] = v;
      mean += v;
    }
    mean /= nSpec;
    for (let i = 0; i < nSpec; i++) {
      arr[i] -= mean;
    }

    // 2. Poincaré section maxima: measure cycle-to-cycle peak height & return-period repeatability
    const maxAmps = [];
    const maxIdxs = [];
    for (let i = 2; i < nSpec - 2; i++) {
      const v = arr[i];
      if (v > 0.08 && v >= arr[i - 1] && v >= arr[i + 1] && v >= arr[i - 2] && v >= arr[i + 2]) {
        if (maxIdxs.length === 0 || i - maxIdxs[maxIdxs.length - 1] >= 6) {
          maxAmps.push(v);
          maxIdxs.push(i);
        }
      }
    }

    let ampCV = 0;
    if (maxAmps.length >= 2) {
      let aSum = 0;
      for (let i = 0; i < maxAmps.length; i++) aSum += maxAmps[i];
      const aMean = aSum / maxAmps.length;
      let aVar = 0;
      for (let i = 0; i < maxAmps.length; i++) {
        const d = maxAmps[i] - aMean;
        aVar += d * d;
      }
      ampCV = Math.sqrt(aVar / maxAmps.length) / (aMean + 1e-6);
    }

    let perCV = 0;
    if (maxIdxs.length >= 3) {
      const nPer = maxIdxs.length - 1;
      let pSum = 0;
      for (let i = 1; i < maxIdxs.length; i++) pSum += maxIdxs[i] - maxIdxs[i - 1];
      const pMean = pSum / nPer;
      let pVar = 0;
      for (let i = 1; i < maxIdxs.length; i++) {
        const d = maxIdxs[i] - maxIdxs[i - 1] - pMean;
        pVar += d * d;
      }
      perCV = Math.sqrt(pVar / nPer) / (pMean + 1e-6);
    }

    // 3. Orbital radius variation over recent phase trajectory
    const rN = Math.min(this.radiusStatsCount, 220);
    let rSum = 0;
    for (let i = 0; i < rN; i++) rSum += this.radiusStatsBuf[i];
    const rMean = rSum / Math.max(1, rN);
    let rVar = 0;
    for (let i = 0; i < rN; i++) {
      const d = this.radiusStatsBuf[i] - rMean;
      rVar += d * d;
    }
    const rCV = Math.sqrt(rVar / Math.max(1, rN)) / (rMean + 1e-6);

    // 4. Scale-invariant spectral perplexity (effective number of active frequency bins, including k=1)
    const maxBin = Math.min(64, nSpec >> 1);
    const powers = new Float32Array(maxBin);
    let totalPower = 0;
    for (let k = 1; k < maxBin; k++) {
      let re = 0;
      let im = 0;
      const freq = (2 * Math.PI * k) / nSpec;
      for (let i = 0; i < nSpec; i++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (nSpec - 1)));
        const val = arr[i] * w;
        const ang = freq * i;
        re += val * Math.cos(ang);
        im -= val * Math.sin(ang);
      }
      const p = re * re + im * im;
      powers[k] = p;
      totalPower += p;
    }

    if (totalPower < 1e-9) {
      this.regimeEl.textContent = 'Fixed Point';
      return;
    }

    let entropy = 0;
    for (let k = 1; k < maxBin; k++) {
      const pn = powers[k] / totalPower;
      if (pn > 1e-9) entropy -= pn * Math.log(pn);
    }
    const effBins = Math.exp(entropy);

    if (
      effBins > 6.8 ||
      (maxIdxs.length >= 3 && perCV > 0.30) ||
      rCV > 0.46 ||
      (maxAmps.length < 2 && nSpec >= 180 && rCV > 0.25)
    ) {
      this.regimeEl.textContent = 'Chaotic';
    } else if (
      maxAmps.length >= 2 &&
      effBins < 2.65 &&
      ampCV < 0.14 &&
      perCV < 0.05 &&
      rCV < 0.36
    ) {
      this.regimeEl.textContent = 'Periodic Orbit';
    } else {
      this.regimeEl.textContent = 'Quasi-Periodic';
    }
  }

  render() {
    this._updateSheetGeometry();
    this._updateTrailAndDot();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._updateAxisLabels();
    this._needsRender = false;
  }

  renderPaused() {
    const prevAuto = this.controls.autoRotate;
    this.controls.autoRotate = false;
    this.controls.update();
    this.controls.autoRotate = prevAuto;
    if (!this._needsRender) return;
    this._needsRender = false;
    this.renderer.render(this.scene, this.camera);
    this._updateAxisLabels();
  }
}
