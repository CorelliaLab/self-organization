import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Art-Directed Sunlit Oak-and-Brass Horology Workbench — Cart-Pole Inverted Pendulum
// ----------------------------------------------------------------------------------
// Visual Storytelling:
// - Warm sunlit studio workbench with oiled walnut/oak tabletop, soft plaster architectural
//   backdrop, and golden afternoon directional sunlight casting crisp soft shadows.
// - Twin machined steel linear guide rails on cast-iron & brass pedestals with engraved scale.
// - Machined aluminum-and-brass carriage with a live copper drive-force bar showing real-time
//   Lyapunov / LQR left-right motor acceleration pushes.
// - Tapered brass pendulum arm (scales live with Length) + turned solid brass bob head
//   (scales live with Bob Mass) with direct click-and-drag repositioning anywhere in 360°!
// - Calm, non-flickering brass/emerald pivot status halo showing Passive -> Lyapunov Pump -> LQR Lock.

const BENCH_Y = -2.75;
const RAIL_HALF_SPAN = 3.05;
const PIVOT_Z = 0.24;
const ARC_TRAIL_LEN = 44;

export class PendulumScene {
  constructor(containerEl, sim, callbacks = {}) {
    this.container = containerEl;
    this.sim = sim;
    this.onProbeMove = callbacks.onProbeMove || (() => {});
    this.onRockMove = callbacks.onRockMove || (() => {});
    this.onFirstInteract = callbacks.onFirstInteract || (() => {});

    // Shared controller compatibility coordinates
    this.probeGx = sim.nx * 0.5;
    this.probeGy = sim.ny * 0.5;

    this.time = 0;
    this.hasInteracted = false;
    this._disposed = false;
    this._textures = [];
    this.pulseRings = [];

    // Direct pointer dragging state (bob head or cart carriage)
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -PIVOT_Z);
    this.dragHit = new THREE.Vector3();
    this.dragTarget = null; // 'bob' | 'cart' | null
    this.hoverTarget = null;
    this._lastDragTheta = null;
    this._lastDragTime = 0;
    this._dragOmega = 0;

    // Smooth visual bob arc trail
    this._arcPos = new Float32Array(ARC_TRAIL_LEN * 3);
    this._arcCol = new Float32Array(ARC_TRAIL_LEN * 3);
    this._arcHead = 0;
    this._arcCount = 0;

    this._initRendererAndCamera();
    this._initLighting();
    this._initStudioAndWorkbench();
    this._initLinearRailFrame();
    this._initCarriageAndPendulum();
    this._initPointerEvents();

    this.primeStreamlines();
  }

  _trackTex(tex) {
    this._textures.push(tex);
    return tex;
  }

  _getSoftRingTexture() {
    if (this._softRingTex) return this._softRingTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 30, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.54, 'rgba(255,244,218,0)');
    g.addColorStop(0.75, 'rgba(255,232,184,0.95)');
    g.addColorStop(0.89, 'rgba(242,196,120,0.45)');
    g.addColorStop(1.0, 'rgba(232,180,104,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softRingTex;
  }

  _buildOakWoodTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    // Warm oiled honey-walnut oak drafting bench
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#9c714c');
    bg.addColorStop(0.5, '#8e6442');
    bg.addColorStop(1, '#7c5537');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle plank joints & fine organic wood grain fibers
    for (let p = 0; p < 6; p++) {
      const py = (p * h) / 6;
      ctx.fillStyle = p % 2 === 0 ? 'rgba(255, 232, 198, 0.04)' : 'rgba(54, 30, 14, 0.05)';
      ctx.fillRect(0, py, w, h / 6);
      ctx.fillStyle = 'rgba(42, 24, 12, 0.20)';
      ctx.fillRect(0, py, w, 1.5);
    }

    for (let i = 0; i < 420; i++) {
      const y = (i / 420) * h;
      const amp = 1.2 + Math.sin(i * 0.37) * 2.1;
      const freq = 0.004 + (i % 7) * 0.0012;
      const phase = i * 1.7;
      ctx.strokeStyle =
        i % 3 === 0 ? 'rgba(62, 36, 18, 0.14)' : 'rgba(235, 198, 152, 0.08)';
      ctx.lineWidth = 0.8 + (i % 3) * 0.4;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 24) {
        const yy = y + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.anisotropy = 4;
    return tex;
  }

  _buildStudioBackdropTexture() {
    const w = 1024;
    const h = 512;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    // Warm sunlit gallery plaster with soft angled window light beam
    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0.0, '#f4ecde');
    base.addColorStop(0.45, '#eadfcd');
    base.addColorStop(1.0, '#ddd0bc');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Subtle warm golden afternoon window sunlight patch across left-center plaster
    const sun = ctx.createRadialGradient(w * 0.28, h * 0.22, 30, w * 0.34, h * 0.38, w * 0.56);
    sun.addColorStop(0.0, 'rgba(255, 248, 228, 0.58)');
    sun.addColorStop(0.55, 'rgba(255, 236, 200, 0.22)');
    sun.addColorStop(1.0, 'rgba(255, 232, 194, 0.0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // Architectural wainscot chair-rail molding line for tactile studio scale
    ctx.fillStyle = 'rgba(138, 118, 96, 0.16)';
    ctx.fillRect(0, h * 0.72, w, 5);
    ctx.fillStyle = 'rgba(255, 250, 240, 0.38)';
    ctx.fillRect(0, h * 0.72 + 5, w, 3);

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _buildMetricScaleTexture() {
    const w = 1024;
    const h = 64;
    const can = document.createElement('canvas');
    can.width = w;
    can.height = h;
    const ctx = can.getContext('2d');

    ctx.fillStyle = '#c9a66b';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 245, 220, 0.25)';
    ctx.fillRect(0, 0, w, 6);

    ctx.strokeStyle = '#4a3820';
    ctx.fillStyle = '#3f2e18';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';

    const ticks = 60;
    for (let i = 0; i <= ticks; i++) {
      const x = 32 + (i / ticks) * (w - 64);
      const isMajor = i % 10 === 0;
      const isMid = i % 5 === 0;
      const tickH = isMajor ? 24 : isMid ? 16 : 10;
      ctx.lineWidth = isMajor ? 2.5 : 1.4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, tickH);
      ctx.stroke();

      if (isMajor) {
        const meters = ((i - ticks / 2) / 10).toFixed(0);
        const label = meters === '0' ? '0' : `${meters > 0 ? '+' : ''}${meters}`;
        ctx.fillText(label, x, 48);
      }
    }

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _buildProtractorTexture() {
    const s = 512;
    const can = document.createElement('canvas');
    can.width = s;
    can.height = s;
    const ctx = can.getContext('2d');
    const cx = s * 0.5;
    const cy = s * 0.5;

    ctx.clearRect(0, 0, s, s);

    // Outer & inner hairline brass protractor rings
    ctx.strokeStyle = 'rgba(130, 96, 52, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 226, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(130, 96, 52, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 198, 0, Math.PI * 2);
    ctx.stroke();

    // Degree ticks around full 360°, highlighting upright 0° in forest-emerald!
    for (let deg = 0; deg < 360; deg += 5) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const isCardinal = deg % 90 === 0;
      const isMajor = deg % 30 === 0;
      const rOut = 226;
      const rIn = isCardinal ? 188 : isMajor ? 198 : 210;

      ctx.strokeStyle =
        deg === 0
          ? 'rgba(38, 126, 94, 0.88)'
          : isCardinal
          ? 'rgba(116, 82, 42, 0.65)'
          : 'rgba(128, 94, 52, 0.34)';
      ctx.lineWidth = deg === 0 ? 4.5 : isCardinal ? 2.8 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * rIn, cy + Math.sin(rad) * rIn);
      ctx.lineTo(cx + Math.cos(rad) * rOut, cy + Math.sin(rad) * rOut);
      ctx.stroke();
    }

    // Upright 0° diamond notch marker
    ctx.fillStyle = 'rgba(38, 126, 94, 0.90)';
    ctx.beginPath();
    ctx.moveTo(cx, 16);
    ctx.lineTo(cx + 8, 28);
    ctx.lineTo(cx, 38);
    ctx.lineTo(cx - 8, 28);
    ctx.closePath();
    ctx.fill();

    const tex = this._trackTex(new THREE.CanvasTexture(can));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    const bgCol = new THREE.Color(0xeae1d2);
    this.scene.background = bgCol;
    this.scene.fog = new THREE.FogExp2(bgCol.getHex(), 0.022);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(37, w / h, 0.2, 120);
    // Offset slightly right in target so full rail & 2.2m pendulum sit cleanly left-center of the right glass cards!
    this.camera.position.set(0.95, 1.05, 11.4);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'default',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this._frameCount = 0;
    this._needsRender = true;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 5.5;
    this.controls.maxDistance = 22.0;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = Math.PI * 0.56;
    this.controls.target.set(1.15, -0.08, 0.0);
    this.controls.update();

    this.controls.addEventListener('change', () => {
      this._needsRender = true;
    });
    this.controls.addEventListener('start', () => {
      this._markInteracted();
      this.container.classList.add('is-grabbing');
    });
    this.controls.addEventListener('end', () => {
      this.container.classList.remove('is-grabbing');
    });
  }

  _initLighting() {
    // Warm sunlit gallery hemisphere bounce (sunlit ivory ceiling + warm oak floor bounce)
    const hemi = new THREE.HemisphereLight(0xfffaf0, 0x9c7b5a, 0.92);
    this.scene.add(hemi);

    // Golden afternoon studio key sunlight from upper front-left casting crisp bench shadows
    const sun = new THREE.DirectionalLight(0xfff0d4, 1.95);
    sun.position.set(-5.8, 9.2, 7.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1.0;
    sun.shadow.camera.far = 30.0;
    sun.shadow.camera.left = -6.5;
    sun.shadow.camera.right = 6.5;
    sun.shadow.camera.top = 6.5;
    sun.shadow.camera.bottom = -5.5;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);

    // Cool sky fill light from opposite side for brushed-steel & brass specular dimensionality
    const fill = new THREE.DirectionalLight(0xd4e4f2, 0.55);
    fill.position.set(7.5, 4.0, 5.0);
    this.scene.add(fill);

    // Subtle warm back-rim highlighting the tapered brass arm
    const rim = new THREE.DirectionalLight(0xffe0b2, 0.42);
    rim.position.set(0.5, 4.5, -6.5);
    this.scene.add(rim);
  }

  _initStudioAndWorkbench() {
    const oakTex = this._buildOakWoodTexture();
    const wallTex = this._buildStudioBackdropTexture();

    // Rich oiled oak drafting benchtop
    const topGeo = new THREE.BoxGeometry(18.0, 0.42, 7.2);
    const topMat = new THREE.MeshStandardMaterial({
      map: oakTex,
      roughness: 0.56,
      metalness: 0.04,
    });
    const benchTop = new THREE.Mesh(topGeo, topMat);
    benchTop.position.set(0.8, BENCH_Y - 0.21, -0.4);
    benchTop.receiveShadow = true;
    this.scene.add(benchTop);

    // Subtle brass bevel trim strip inlaid along the front edge of the oak workbench
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xc99c52,
      roughness: 0.34,
      metalness: 0.78,
    });
    const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(18.02, 0.05, 0.04), trimMat);
    frontTrim.position.set(0.8, BENCH_Y - 0.06, 3.21);
    this.scene.add(frontTrim);

    // Dark walnut lower workbench apron
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x5c3e28,
      roughness: 0.74,
      metalness: 0.04,
    });
    const apron = new THREE.Mesh(new THREE.BoxGeometry(16.8, 2.2, 6.2), apronMat);
    apron.position.set(0.8, BENCH_Y - 1.52, -0.5);
    this.scene.add(apron);

    // Soft sunlit plaster gallery studio wall behind the workbench
    const wallGeo = new THREE.PlaneGeometry(46, 24);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.94,
      metalness: 0.0,
    });
    const backWall = new THREE.Mesh(wallGeo, wallMat);
    backWall.position.set(1.0, 2.2, -5.8);
    backWall.receiveShadow = true;
    this.scene.add(backWall);
  }

  _initLinearRailFrame() {
    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x3b3e42,
      roughness: 0.52,
      metalness: 0.62,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0xcfd6dc,
      roughness: 0.24,
      metalness: 0.88,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4a454,
      roughness: 0.28,
      metalness: 0.84,
    });
    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x2b2928,
      roughness: 0.88,
      metalness: 0.05,
    });

    const frameGroup = new THREE.Group();
    const colH = Math.abs(BENCH_Y) + 0.14;

    // Sculpted left & right cast-iron horology pedestals anchoring the elevated rail
    for (const side of [-1, 1]) {
      const px = side * RAIL_HALF_SPAN;
      const ped = new THREE.Group();
      ped.position.set(px, 0, 0);

      // Wide machined cast-iron foot & brass mounting plate bolted to the oak bench
      const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.09, 1.38), brassMat);
      basePlate.position.y = BENCH_Y + 0.045;
      basePlate.castShadow = true;
      basePlate.receiveShadow = true;
      ped.add(basePlate);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.20, 1.12), ironMat);
      foot.position.y = BENCH_Y + 0.19;
      foot.castShadow = true;
      ped.add(foot);

      // Vertical fluted A-column rising from bench to rail height
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, colH, 0.42), ironMat);
      col.position.y = BENCH_Y + colH * 0.5 + 0.14;
      col.castShadow = true;
      col.receiveShadow = true;
      ped.add(col);

      // Subtle diagonal brace struts front & back for mechanical authenticity
      const braceGeo = new THREE.BoxGeometry(0.10, 0.82, 0.12);
      for (const zs of [-1, 1]) {
        const brace = new THREE.Mesh(braceGeo, ironMat);
        brace.position.set(0, BENCH_Y + 0.50, zs * 0.30);
        brace.rotation.x = zs * 0.38;
        brace.castShadow = true;
        ped.add(brace);
      }

      // Upper rail bearing housing block with brass finial cap
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.46, 0.50), ironMat);
      head.position.y = 0.0;
      head.castShadow = true;
      ped.add(head);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.06, 0.54), brassMat);
      cap.position.y = 0.25;
      ped.add(cap);

      // Soft rubber end-stop bumpers facing inward along the track
      const bumper = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.12, 12), rubberMat);
      bumper.rotation.z = Math.PI / 2;
      bumper.position.set(-side * 0.22, 0.0, 0.0);
      ped.add(bumper);

      frameGroup.add(ped);
    }

    // Twin precision ground brushed-steel cylindrical guide shafts
    const railLen = RAIL_HALF_SPAN * 2.0;
    const rodGeo = new THREE.CylinderGeometry(0.044, 0.044, railLen, 16);
    rodGeo.rotateZ(Math.PI / 2);
    const upperRod = new THREE.Mesh(rodGeo, steelMat);
    upperRod.position.set(0, 0.12, 0);
    upperRod.castShadow = true;
    frameGroup.add(upperRod);

    const lowerRod = new THREE.Mesh(rodGeo, steelMat);
    lowerRod.position.set(0, -0.12, 0);
    lowerRod.castShadow = true;
    frameGroup.add(lowerRod);

    // Engraved brass metric scale ruler bar mounted cleanly just behind the rails
    const scaleMat = new THREE.MeshStandardMaterial({
      map: this._buildMetricScaleTexture(),
      roughness: 0.36,
      metalness: 0.58,
    });
    const scaleBar = new THREE.Mesh(new THREE.BoxGeometry(railLen - 0.30, 0.20, 0.04), scaleMat);
    scaleBar.position.set(0, 0.0, -0.17);
    scaleBar.receiveShadow = true;
    frameGroup.add(scaleBar);

    // Subtle oak-bench centerline inlay below x = 0 so cart centering is immediately readable
    const centerInlay = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 1.8), brassMat);
    centerInlay.rotation.x = -Math.PI / 2;
    centerInlay.position.set(0, BENCH_Y + 0.006, 0.15);
    frameGroup.add(centerInlay);

    this.scene.add(frameGroup);
  }

  _initCarriageAndPendulum() {
    const aluMat = new THREE.MeshStandardMaterial({
      color: 0xd8dde2,
      roughness: 0.30,
      metalness: 0.78,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd9a954,
      roughness: 0.26,
      metalness: 0.86,
    });
    const bronzeMat = new THREE.MeshStandardMaterial({
      color: 0x8f6b3e,
      roughness: 0.38,
      metalness: 0.74,
    });

    // Sliding carriage group (moves along X)
    this.cartGroup = new THREE.Group();

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.44, 0.36), aluMat);
    body.castShadow = true;
    body.receiveShadow = true;
    this.cartGroup.add(body);

    // Chamfered brass front & top accent plates
    const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.03), brassMat);
    frontPlate.position.z = 0.185;
    this.cartGroup.add(frontPlate);

    const topPlate = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.035, 0.34), brassMat);
    topPlate.position.y = 0.23;
    this.cartGroup.add(topPlate);

    // 4 bronze linear bearing collars gripping the upper & lower guide rods
    const bushGeo = new THREE.CylinderGeometry(0.072, 0.072, 0.22, 14);
    bushGeo.rotateZ(Math.PI / 2);
    for (const bx of [-0.42, 0.42]) {
      for (const by of [-0.12, 0.12]) {
        const bush = new THREE.Mesh(bushGeo, bronzeMat);
        bush.position.set(bx, by, 0);
        bush.castShadow = true;
        this.cartGroup.add(bush);
      }
    }

    // Live copper-amber drive force indicator bar on the carriage bottom bezel
    // Smoothly grows left or right proportional to applied Lyapunov/LQR acceleration u!
    const slotBg = new THREE.Mesh(
      new THREE.BoxGeometry(0.54, 0.045, 0.02),
      new THREE.MeshBasicMaterial({ color: 0x362f28 })
    );
    slotBg.position.set(0, -0.135, 0.205);
    this.cartGroup.add(slotBg);

    this.driveBarMat = new THREE.MeshStandardMaterial({
      color: 0xeb8834,
      emissive: new THREE.Color(0xd96b1c),
      emissiveIntensity: 0.65,
      roughness: 0.3,
    });
    this.driveBar = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.036, 0.024), this.driveBarMat);
    this.driveBar.position.set(0, -0.135, 0.212);
    this.driveBar.scale.set(0.001, 1, 1);
    this.cartGroup.add(this.driveBar);

    // Subtle engraved brass protractor degree dial mounted around the pivot
    const dialGeo = new THREE.PlaneGeometry(1.08, 1.08);
    const dialMat = new THREE.MeshBasicMaterial({
      map: this._buildProtractorTexture(),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const dialMesh = new THREE.Mesh(dialGeo, dialMat);
    dialMesh.position.set(0, 0.0, 0.205);
    dialMesh.renderOrder = 2;
    this.cartGroup.add(dialMesh);

    // Calm non-flickering Lyapunov status halo ring around pivot hub
    const statusGeo = new THREE.RingGeometry(0.115, 0.155, 28);
    this.statusRingMat = new THREE.MeshBasicMaterial({
      color: 0xd8903c,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    this.statusRing = new THREE.Mesh(statusGeo, this.statusRingMat);
    this.statusRing.position.set(0, 0, PIVOT_Z - 0.015);
    this.cartGroup.add(this.statusRing);

    // Turned steel & brass pivot axle
    const pivotHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.095, 0.12, 18),
      bronzeMat
    );
    pivotHub.rotation.x = Math.PI / 2;
    pivotHub.position.set(0, 0, PIVOT_Z);
    pivotHub.castShadow = true;
    this.cartGroup.add(pivotHub);

    // Invisible carriage hitbox for dragging the cart horizontally if desired
    this.cartHitMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.60, 0.50),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.cartGroup.add(this.cartHitMesh);

    // Pendulum assembly rotating around pivot (theta = 0 straight up +Y, theta > 0 clockwise toward +X!)
    this.polePivot = new THREE.Group();
    this.polePivot.position.set(0, 0, PIVOT_Z);

    // Tapered solid brass rod (unit length 1 along +Y, scaled dynamically by sim.gridCount = Length!)
    const rodGeo = new THREE.CylinderGeometry(0.024, 0.040, 1.0, 14);
    rodGeo.translate(0, 0.5, 0);
    this.rodMesh = new THREE.Mesh(rodGeo, brassMat);
    this.rodMesh.castShadow = true;
    this.polePivot.add(this.rodMesh);

    // Turned solid brass pendulum head (clickable & draggable!)
    this.bobGroup = new THREE.Group();
    this.bobMat = new THREE.MeshStandardMaterial({
      color: 0xe3b152,
      emissive: new THREE.Color(0xc46b1a),
      emissiveIntensity: 0.06,
      roughness: 0.22,
      metalness: 0.88,
    });
    const bobSphere = new THREE.Mesh(new THREE.SphereGeometry(0.18, 24, 18), this.bobMat);
    bobSphere.castShadow = true;
    this.bobGroup.add(bobSphere);

    // Fine lathe-turned dark bronze equatorial accent band on the bob head
    const bobBand = new THREE.Mesh(new THREE.TorusGeometry(0.182, 0.016, 10, 28), bronzeMat);
    bobBand.rotation.x = Math.PI / 2;
    this.bobGroup.add(bobBand);

    // Subtle warm interactive grab halo around the pendulum head (whisper-quiet at rest, crisp on hover/drag!)
    const haloGeo = new THREE.PlaneGeometry(0.84, 0.84);
    this.bobHaloMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xd9842e,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    this.bobHalo = new THREE.Mesh(haloGeo, this.bobHaloMat);
    this.bobHalo.position.z = 0.02;
    this.bobHalo.renderOrder = 4;
    this.bobGroup.add(this.bobHalo);

    // Generous invisible drag sphere around the bob head so grabbing mid-swing is effortless!
    this.bobHitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.56, 12, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.bobGroup.add(this.bobHitMesh);

    this.polePivot.add(this.bobGroup);
    this.cartGroup.add(this.polePivot);
    this.scene.add(this.cartGroup);

    // Subtle glowing copper motion-arc trail following the swinging brass bob head
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(this._arcPos, 3));
    arcGeo.setAttribute('color', new THREE.BufferAttribute(this._arcCol, 3));
    const arcMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
    });
    this.arcLine = new THREE.Line(arcGeo, arcMat);
    this.arcLine.frustumCulled = false;
    this.scene.add(this.arcLine);
  }

  _clearArcTrail() {
    this._arcHead = 0;
    this._arcCount = 0;
    this.arcLine.geometry.setDrawRange(0, 0);
  }

  _pushArcPoint(wx, wy, wz) {
    // Store in ring buffer, then rebuild contiguous ordered vertex array for Line
    if (!this._arcRing) {
      this._arcRing = new Float32Array(ARC_TRAIL_LEN * 3);
    }
    const o = this._arcHead * 3;
    this._arcRing[o] = wx;
    this._arcRing[o + 1] = wy;
    this._arcRing[o + 2] = wz;
    this._arcHead = (this._arcHead + 1) % ARC_TRAIL_LEN;
    if (this._arcCount < ARC_TRAIL_LEN) this._arcCount++;

    const count = this._arcCount;
    const start = (this._arcHead - count + ARC_TRAIL_LEN) % ARC_TRAIL_LEN;
    const baseR = 0.90;
    const baseG = 0.56;
    const baseB = 0.24;
    const bgR = 0.92;
    const bgG = 0.88;
    const bgB = 0.82;

    for (let i = 0; i < count; i++) {
      const src = ((start + i) % ARC_TRAIL_LEN) * 3;
      const dst = i * 3;
      this._arcPos[dst] = this._arcRing[src];
      this._arcPos[dst + 1] = this._arcRing[src + 1];
      this._arcPos[dst + 2] = this._arcRing[src + 2];

      const age = i / Math.max(1, count - 1);
      const fade = age * age;
      this._arcCol[dst] = bgR + (baseR - bgR) * fade;
      this._arcCol[dst + 1] = bgG + (baseG - bgG) * fade;
      this._arcCol[dst + 2] = bgB + (baseB - bgB) * fade;
    }

    this.arcLine.geometry.attributes.position.needsUpdate = true;
    this.arcLine.geometry.attributes.color.needsUpdate = true;
    this.arcLine.geometry.setDrawRange(0, count);
  }

  _syncMechanism(recordArc = true) {
    const l = Math.max(0.5, this.sim.gridCount);
    const mass = Math.max(0.2, this.sim.rudderSpacing);
    const bobScale = 0.72 + Math.cbrt(mass) * 0.42;

    // Position sliding carriage along linear steel rail
    this.cartGroup.position.set(this.sim.x, 0.0, 0.0);

    // Rotate brass pendulum arm: theta = 0 upright (+Y), theta > 0 clockwise (+X -> rotation.z = -theta!)
    this.polePivot.rotation.z = -this.sim.theta;
    this.rodMesh.scale.set(1.0, l, 1.0);
    this.bobGroup.position.set(0, l, 0);
    this.bobGroup.scale.set(bobScale, bobScale, bobScale);

    // Smooth copper drive force bar showing Lyapunov / LQR push left vs right
    const uMax = Math.max(2.0, this.sim.flowAngle);
    const uNorm = Math.max(-1.0, Math.min(1.0, this.sim.controlAccel / uMax));
    const absU = Math.abs(uNorm);
    const barW = Math.max(0.001, absU * 0.25);
    this.driveBar.scale.set(barW, 1.0, 1.0);
    this.driveBar.position.x = uNorm * 0.125;
    this.driveBarMat.emissiveIntensity = 0.25 + absU * 0.85;

    // Calm, non-flickering pivot status halo color
    if (this.sim.controlMode === 'lqr') {
      // Serene emerald-gold when locked in upright balance!
      this.statusRingMat.color.setHex(0x2e8c68);
      this.statusRingMat.opacity = 0.85;
    } else if (this.sim.controlMode === 'lyapunov') {
      // Warm copper-amber brightening gently as Lyapunov energy climbs toward 0
      const prox = Math.max(0, Math.min(1, 1.0 - Math.abs(this.sim.energyNorm) * 0.5));
      this.statusRingMat.color.setHex(0xde822c);
      this.statusRingMat.opacity = 0.42 + prox * 0.46;
    } else {
      // Quiet brushed bronze in passive free-swing mode
      this.statusRingMat.color.setHex(0x8e7c66);
      this.statusRingMat.opacity = 0.28;
    }

    // Bob head hover/drag highlight
    const bobActive = this.dragTarget === 'bob' || this.hoverTarget === 'bob';
    this.bobMat.emissiveIntensity =
      this.dragTarget === 'bob' ? 0.44 : this.hoverTarget === 'bob' ? 0.22 : 0.04;
    this.bobHaloMat.opacity =
      this.dragTarget === 'bob' ? 0.78 : this.hoverTarget === 'bob' ? 0.50 : 0.13;
    const pulse = 1.0 + (bobActive ? 0.14 : Math.sin(this.time * 2.2) * 0.05);
    this.bobHalo.scale.set(pulse, pulse, 1);

    if (recordArc) {
      const bobX = this.sim.x + l * Math.sin(this.sim.theta);
      const bobY = l * Math.cos(this.sim.theta);
      this._pushArcPoint(bobX, bobY, PIVOT_Z - 0.02);
    }
  }

  _markInteracted() {
    if (!this.hasInteracted) {
      this.hasInteracted = true;
      this.onFirstInteract();
    }
  }

  // ---------------------------------------------------------------------------
  // DIRECT CLICK-AND-DRAG ON THE BRASS PENDULUM HEAD (OR CARRIAGE)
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
      if (this.raycaster.intersectObject(this.bobHitMesh, false).length > 0) {
        return 'bob';
      }
      if (this.raycaster.intersectObject(this.cartHitMesh, false).length > 0) {
        return 'cart';
      }
      return null;
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      updateNDC(e);
      const picked = pickInteractive();
      if (picked) {
        this.dragTarget = picked;
        this.controls.enabled = false;
        this.container.classList.add('is-probe-hover');
        this._markInteracted();
        if (picked === 'bob') {
          this.sim.isDraggingBob = true;
          this._lastDragTheta = this.sim.theta;
          this._lastDragTime = performance.now();
          this._dragOmega = 0;
        }
        this._syncMechanism(false);
        this.markDirty();
        e.stopPropagation();
      }
    };

    this._onPointerMove = (e) => {
      updateNDC(e);

      if (this.dragTarget) {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragHit)) {
          if (this.dragTarget === 'bob') {
            const dx = this.dragHit.x - this.sim.x;
            const dy = this.dragHit.y;
            if (Math.hypot(dx, dy) > 0.08) {
              const targetTheta = Math.atan2(dx, dy);
              const now = performance.now();
              const dtSec = Math.max(0.008, (now - this._lastDragTime) / 1000);
              // Compute shortest-arc angular delta for smooth flick velocity
              let dTh = targetTheta - (this._lastDragTheta ?? targetTheta);
              while (dTh > Math.PI) dTh -= 2 * Math.PI;
              while (dTh < -Math.PI) dTh += 2 * Math.PI;
              this._dragOmega = this._dragOmega * 0.65 + (dTh / dtSec) * 0.35;
              this._lastDragTheta = targetTheta;
              this._lastDragTime = now;

              this.sim.setDraggedState(targetTheta, 0);
              this._syncMechanism(true);
              this.markDirty();
            }
          } else if (this.dragTarget === 'cart') {
            const clampedX = Math.max(-2.45, Math.min(2.45, this.dragHit.x));
            this.sim.x = clampedX;
            this.sim.v = 0;
            this._syncMechanism(false);
            this.markDirty();
          }
        }
        return;
      }

      const hovered = pickInteractive();
      if (hovered !== this.hoverTarget) {
        this.hoverTarget = hovered;
        this.container.classList.toggle('is-probe-hover', hovered !== null);
        this._syncMechanism(false);
        this.markDirty();
      }
    };

    this._onEndDrag = () => {
      if (this.dragTarget) {
        const wasBob = this.dragTarget === 'bob';
        this.dragTarget = null;
        this.controls.enabled = true;
        if (wasBob) {
          // Gentle natural release velocity (clamped softly so releasing smoothly drops from rest!)
          const stale = performance.now() - this._lastDragTime > 80;
          const releaseOmega = stale ? 0 : Math.max(-5.5, Math.min(5.5, this._dragOmega * 0.45));
          this.sim.setDraggedState(this.sim.theta, releaseOmega);
          this.sim.isDraggingBob = false;
        }
        this._syncMechanism(false);
        this.markDirty();
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown, { capture: true });
    dom.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onEndDrag);
    window.addEventListener('pointercancel', this._onEndDrag);
  }

  // Compatibility hooks expected by shared main.js controller
  setProbeGridPos(gx, gy) {
    this.probeGx = gx;
    this.probeGy = gy;
  }

  syncRockFromSim() {
    this._syncMechanism(false);
    this.markDirty();
  }

  triggerRippleVisual() {
    const l = Math.max(0.5, this.sim.gridCount);
    const bobX = this.sim.x + l * Math.sin(this.sim.theta);
    const bobY = l * Math.cos(this.sim.theta);
    const geo = new THREE.PlaneGeometry(0.65, 0.65);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xf6b95c,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(bobX, bobY, PIVOT_Z + 0.08);
    mesh.renderOrder = 6;
    this.scene.add(mesh);
    this.pulseRings.push({ mesh, age: 0 });
    this.markDirty();
  }

  _updatePulseRings(dt) {
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      const p = this.pulseRings[i];
      p.age += dt;
      const t = p.age / 0.85;
      if (t >= 1.0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.pulseRings.splice(i, 1);
      } else {
        const s = 1.0 + t * 3.4;
        p.mesh.scale.set(s, s, 1);
        p.mesh.material.opacity = (1.0 - t) * (1.0 - t) * 0.82;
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
    this._clearArcTrail();
    this._syncMechanism(true);
    this.markDirty();
  }

  resize() {
    if (this._disposed) return;
    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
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
      this._syncMechanism(false);
      this.renderer.shadowMap.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this._frameCount++;
    this._syncMechanism(true);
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

    if (this.renderer) {
      this.renderer.dispose();
      if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
    }
  }
}
