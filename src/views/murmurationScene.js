import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MAX_BIRDS } from '../sim/murmurationSim.js';

// Art-Directed Golden-Hour Sunset Meadow — 3D Emergent Starling Murmuration (Lookdev Pass 2)
// ------------------------------------------------------------------------------------------
// Visual Direction: Somerset Levels / Makoto Shinkai / WeedsJS golden-hour twilight clearing
// - 70% vast painterly dusk sky (calm twilight indigo zenith -> dusty rose-mauve -> luminous
//   apricot-gold horizon with a low setting sun glowing behind layered misty ridges).
// - 30% serene rolling golden-hour meadow foreground with softly swaying backlit wild grass
//   plumes and faint atmospheric distant hedgerows tucked far along the valley horizon.
// - Up to 360 sleek, crisp velvety-indigo starlings rendered via a single InstancedMesh with
//   GPU vertex wing-flapping and subtle sunlit copper-gold wing flashes on hard banks.
// - True-alpha gossamer sunset ribbons fading seamlessly into the sky behind 22 tracer birds.
// - Interactive draggable Peregrine Hawk (via "Send Hawk") with a camera-facing drag plane.

const TRACER_COUNT = 22;
const TRACER_LEN = 16;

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

function evalMeadowHeight(x, z) {
  // Low serene valley beneath the flock, rising gently into layered rolling sunset hills far back
  const r = Math.hypot(x * 0.85, z + 4.0);
  const valleyFade = Math.min(1.0, Math.max(0.0, (r - 12.0) / 42.0));
  const s = valleyFade * valleyFade * (3.0 - 2.0 * valleyFade);
  const roll =
    Math.sin(x * 0.042 + 0.7) * 1.9 +
    Math.cos(z * 0.036 - 0.9) * 1.5 +
    Math.sin((x - z) * 0.064) * 0.75;
  // Gentle distant horizon ridges (framed low so sky owns ~70% of the canvas!)
  const farRidge =
    z < -26.0
      ? Math.min(6.4, Math.pow((-26.0 - z) / 46.0, 1.35) * (4.6 + Math.sin(x * 0.055 + 1.1) * 1.9))
      : 0.0;
  // Soft low foreground meadow lip near the camera
  const foreHill =
    z > 12.0 ? Math.min(1.6, Math.pow((z - 12.0) / 18.0, 1.5) * (1.2 + Math.cos(x * 0.09) * 0.45)) : 0.0;
  const micro = Math.sin(x * 0.24 + z * 0.21) * 0.10;
  return -0.65 + s * (roll + 1.2) + farRidge + foreHill + micro;
}

function buildStarlingGeometry() {
  // Sleek, crisp European starling / swallow silhouette pointing along +Z (beak +Z, forked tail -Z)
  // Slender swept wings extend along +-X so |x| > 0.05 hinges gracefully in our GPU wing-flap shader!
  const positions = [];
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  const beak = [0.0, 0.008, 0.22];
  const crown = [0.0, 0.038, 0.075];
  const belly = [0.0, -0.032, 0.045];
  const tailRoot = [0.0, 0.006, -0.11];
  const tailL = [-0.055, 0.012, -0.22];
  const tailR = [0.055, 0.012, -0.22];
  const tailMid = [0.0, 0.006, -0.165];

  const shL = [-0.042, 0.014, 0.05];
  const shR = [0.042, 0.014, 0.05];
  const midLeadL = [-0.175, 0.028, 0.055];
  const midLeadR = [0.175, 0.028, 0.055];
  const midTrailL = [-0.145, 0.010, -0.048];
  const midTrailR = [0.145, 0.010, -0.048];
  const tipL = [-0.36, 0.036, -0.078];
  const tipR = [0.36, 0.036, -0.078];

  // Streamlined teardrop body
  pushTri(beak, shL, crown);
  pushTri(beak, crown, shR);
  pushTri(beak, belly, shL);
  pushTri(beak, shR, belly);
  pushTri(crown, shL, tailRoot);
  pushTri(crown, tailRoot, shR);
  pushTri(belly, tailRoot, shL);
  pushTri(belly, shR, tailRoot);

  // Forked tail
  pushTri(tailRoot, tailL, tailMid);
  pushTri(tailRoot, tailMid, tailR);
  pushTri(tailRoot, tailMid, tailL);
  pushTri(tailRoot, tailR, tailMid);

  // Pointed swept left wing (double-sided)
  pushTri(shL, midLeadL, midTrailL);
  pushTri(shL, midTrailL, tailRoot);
  pushTri(midLeadL, tipL, midTrailL);
  pushTri(shL, midTrailL, midLeadL);
  pushTri(shL, tailRoot, midTrailL);
  pushTri(midLeadL, midTrailL, tipL);

  // Pointed swept right wing (double-sided)
  pushTri(shR, midTrailR, midLeadR);
  pushTri(shR, tailRoot, midTrailR);
  pushTri(midLeadR, midTrailR, tipR);
  pushTri(shR, midLeadR, midTrailR);
  pushTri(shR, midTrailR, tailRoot);
  pushTri(midLeadR, tipR, midTrailR);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildHawkGeometry() {
  // Larger swept-crescent Peregrine Falcon silhouette (wingspan ~1.9 units — unmistakably distinct!)
  const positions = [];
  const pushTri = (a, b, c) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  const beak = [0.0, -0.02, 0.66];
  const crown = [0.0, 0.11, 0.20];
  const chest = [0.0, -0.11, 0.14];
  const tailRoot = [0.0, 0.02, -0.32];
  const tailL = [-0.17, 0.02, -0.70];
  const tailR = [0.17, 0.02, -0.70];

  const shL = [-0.12, 0.035, 0.16];
  const shR = [0.12, 0.035, 0.16];
  const elbowL = [-0.48, 0.085, 0.16];
  const elbowR = [0.48, 0.085, 0.16];
  const trailL = [-0.40, 0.015, -0.14];
  const trailR = [0.40, 0.015, -0.14];
  const tipL = [-1.02, 0.05, -0.32];
  const tipR = [1.02, 0.05, -0.32];

  pushTri(beak, shL, crown);
  pushTri(beak, crown, shR);
  pushTri(beak, chest, shL);
  pushTri(beak, shR, chest);
  pushTri(crown, shL, tailRoot);
  pushTri(crown, tailRoot, shR);
  pushTri(chest, tailRoot, shL);
  pushTri(chest, shR, tailRoot);

  pushTri(tailRoot, tailL, tailR);
  pushTri(tailRoot, tailR, tailL);

  pushTri(shL, elbowL, trailL);
  pushTri(shL, trailL, tailRoot);
  pushTri(elbowL, tipL, trailL);
  pushTri(shL, trailL, elbowL);
  pushTri(shL, tailRoot, trailL);
  pushTri(elbowL, trailL, tipL);

  pushTri(shR, trailR, elbowR);
  pushTri(shR, tailRoot, trailR);
  pushTri(elbowR, trailR, tipR);
  pushTri(shR, elbowR, trailR);
  pushTri(shR, trailR, tailRoot);
  pushTri(elbowR, tipR, trailR);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildMeadowBladeGeometry() {
  // Slender 3-segment curved wild meadow grass blade (WeedsJS golden-hour backlit silhouette)
  const positions = [
    // Lower segment
    -0.032, 0.0, 0.0,   0.032, 0.0, 0.0,   -0.022, 0.36, 0.03,
     0.032, 0.0, 0.0,   0.022, 0.36, 0.03, -0.022, 0.36, 0.03,
    // Mid segment
    -0.022, 0.36, 0.03, 0.022, 0.36, 0.03, -0.011, 0.74, 0.11,
     0.022, 0.36, 0.03, 0.011, 0.74, 0.11, -0.011, 0.74, 0.11,
    // Tapered arching tip
    -0.011, 0.74, 0.11, 0.011, 0.74, 0.11,  0.0,   1.08, 0.24,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

export class MurmurationScene {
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
    this._needsRender = true;
    this._textures = [];
    this.pulseRings = [];

    // Direct pointer dragging state for the Peregrine Hawk
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.dragPlane = new THREE.Plane();
    this.dragHit = new THREE.Vector3();
    this.dragTarget = null;
    this.hoverTarget = null;

    // Reusable math scratch objects (zero per-frame GC allocations!)
    this._fwd = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this._right = new THREE.Vector3();
    this._birdUp = new THREE.Vector3();
    this._rotMat = new THREE.Matrix4();
    this._colorTmp = new THREE.Color();
    // Crisp velvety twilight indigo-charcoal plumage -> subtle sunlit copper flash ONLY on sharp banks
    this._baseDark = new THREE.Color(0x161a26);
    this._baseSoft = new THREE.Color(0x23293a);
    this._flashCopper = new THREE.Color(0xd27a3e);
    this._flashGold = new THREE.Color(0xf2ae5e);
    this._camDir = new THREE.Vector3();
    this._hawkTargetPos = new THREE.Vector3();

    // Per-bird sleek starling scale & plumage variation
    const rng = mulberry32(8088);
    this._birdScale = new Float32Array(MAX_BIRDS);
    this._birdTint = new Float32Array(MAX_BIRDS);
    for (let i = 0; i < MAX_BIRDS; i++) {
      this._birdScale[i] = 0.56 + rng() * 0.19;
      this._birdTint[i] = rng();
    }

    // Gossamer motion ribbon history for 22 tracer starlings
    this._tracerHist = new Float32Array(TRACER_COUNT * TRACER_LEN * 3);
    this._tracerHead = 0;
    this._tracerCount = 0;

    this._initRendererAndCamera();
    this._initSkyAndLighting();
    this._initSunsetMeadow();
    this._initStarlingInstancing();
    this._initGossamerTrails();
    this._initPeregrineHawk();
    this._initPointerEvents();

    this.primeStreamlines();
    this.resize();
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
    const g = ctx.createRadialGradient(64, 64, 28, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(255,255,255,0)');
    g.addColorStop(0.56, 'rgba(255,232,192,0)');
    g.addColorStop(0.75, 'rgba(232,144,72,0.92)');
    g.addColorStop(0.89, 'rgba(204,102,48,0.42)');
    g.addColorStop(1.0, 'rgba(180,82,42,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softRingTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softRingTex;
  }

  _getSoftShadowTexture() {
    if (this._softShadowTex) return this._softShadowTex;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    g.addColorStop(0.0, 'rgba(46, 36, 48, 0.28)');
    g.addColorStop(0.52, 'rgba(56, 44, 54, 0.11)');
    g.addColorStop(1.0, 'rgba(56, 44, 54, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    this._softShadowTex = this._trackTex(new THREE.CanvasTexture(c));
    return this._softShadowTex;
  }

  _initRendererAndCamera() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xeab48b, 0.0082);

    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.25, 300);
    // Low meadow vantage looking gently upward into the vast sunset sky (~70% sky / 30% hills!)
    // Shifted slightly right so the murmuration frames squarely in the open left-center sky!
    this.camera.position.set(2.8, 3.2, 26.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(2.8, 7.8, 0.0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 12.0;
    this.controls.maxDistance = 46.0;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.minPolarAngle = Math.PI * 0.16;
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

  _initSkyAndLighting() {
    // Low golden-hour sun tucked warmly just above the distant left-center ridge
    // Keeps upper-left sky serene twilight mauve-indigo so white editorial typography pops cleanly!
    this.sunDir = new THREE.Vector3(-0.22, 0.11, -0.97).normalize();

    this.skyUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: this.sunDir.clone() },
    };

    const skyGeo = new THREE.SphereGeometry(175, 44, 30);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise2(p);
            p = p * 2.04 + vec2(17.1, 31.7);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float elev = clamp(dir.y, -0.15, 1.0);

          // Rich Somerset golden-hour palette: honey-apricot horizon -> coral-peach -> heather mauve -> calm twilight slate
          vec3 colHorizon = vec3(0.97, 0.74, 0.54);
          vec3 colPeach   = vec3(0.90, 0.59, 0.50);
          vec3 colMauve   = vec3(0.56, 0.48, 0.62);
          vec3 colZenith  = vec3(0.24, 0.30, 0.45);

          vec3 sky = mix(colHorizon, colPeach, smoothstep(0.00, 0.13, elev));
          sky = mix(sky, colMauve, smoothstep(0.11, 0.34, elev));
          sky = mix(sky, colZenith, smoothstep(0.30, 0.76, elev));

          // Warm low atmospheric Mie glow + soft sun disc just above distant ridge
          float sunDot = max(0.0, dot(dir, normalize(uSunDir)));
          sky += vec3(1.0, 0.64, 0.34) * pow(sunDot, 6.0) * 0.32;
          sky += vec3(1.0, 0.82, 0.58) * pow(sunDot, 42.0) * 0.44;
          sky += vec3(1.0, 0.95, 0.84) * smoothstep(0.9986, 0.9996, sunDot) * 0.78;

          // Feathery backlit twilight cirrus cloud ribbons catching coral-gold light
          if (dir.y > 0.03) {
            vec2 cloudUV = dir.xz / (dir.y + 0.22) * 1.15 + vec2(uTime * 0.005, -uTime * 0.0025);
            float wisp = fbm(cloudUV * vec2(1.2, 2.5));
            float cloudMask =
              smoothstep(0.51, 0.78, wisp) *
              smoothstep(0.03, 0.20, dir.y) *
              smoothstep(0.75, 0.24, dir.y);
            vec3 cloudCol = mix(vec3(0.68, 0.48, 0.54), vec3(1.0, 0.78, 0.58), pow(sunDot, 2.4) * 0.8 + 0.2);
            sky = mix(sky, cloudCol, cloudMask * 0.40);
          }

          // Warm misty horizon blend below y = 0
          sky = mix(sky, vec3(0.88, 0.68, 0.52), smoothstep(0.03, -0.08, elev));

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(skyGeo, skyMat);
    this.scene.add(this.skyDome);

    // Warm golden-hour directional sunlight + soft twilight lavender skylight fill
    const hemi = new THREE.HemisphereLight(0xb8a8cc, 0x7c6348, 0.88);
    this.scene.add(hemi);

    const keySun = new THREE.DirectionalLight(0xffc684, 2.3);
    keySun.position.copy(this.sunDir).multiplyScalar(70);
    this.scene.add(keySun);

    const rimFill = new THREE.DirectionalLight(0xa4a8cc, 0.52);
    rimFill.position.set(16, 22, 28);
    this.scene.add(rimFill);
  }

  _initSunsetMeadow() {
    // 1. Pure painterly rolling golden-sage hills (Andrew Wyeth / Studio Ghibli sunset downs)
    const size = 240;
    const segs = 92;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const colValley = new THREE.Color(0x5b673f);
    const colSunHay = new THREE.Color(0x9e884d);
    const colDuskRidge = new THREE.Color(0x5b5152);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = evalMeadowHeight(x, z);
      pos.setY(i, h);

      const sunMix = Math.max(0, Math.min(1, 0.44 + Math.sin(x * 0.055 + z * 0.04) * 0.34 + h * 0.07));
      tmpCol.copy(colValley).lerp(colSunHay, sunMix);
      if (z < -22) {
        const farT = Math.min(1, (-22 - z) / 52);
        tmpCol.lerp(colDuskRidge, farT * 0.78);
      }
      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.meadowMesh = new THREE.Mesh(geo, mat);
    this.scene.add(this.meadowMesh);

    // 2. Sunlit Backlit Foreground Meadow Grass & Wild Reed Plumes (WeedsJS golden-hour breeze!)
    const rng = mulberry32(5209);
    const dummy = new THREE.Object3D();
    const cTmp = new THREE.Color();
    const bladeGeo = buildMeadowBladeGeometry();
    const bladeCount = 680;
    this.grassUniforms = { uTime: { value: 0 } };
    const bladeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    bladeMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uTime;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float hNorm = clamp(position.y / 1.08, 0.0, 1.0);
          float worldSeed = instanceMatrix[3][0] * 0.45 + instanceMatrix[3][2] * 0.35;
          float sway = sin(uTime * 1.65 + worldSeed) * 0.24 + sin(uTime * 2.9 + worldSeed * 1.7) * 0.07;
          transformed.x += sway * hNorm * hNorm;`
        );
    };

    const grassMesh = new THREE.InstancedMesh(bladeGeo, bladeMat, bladeCount);
    const gBaseA = new THREE.Color(0x525c38);
    const gGoldB = new THREE.Color(0xc49850);
    const gAmberC = new THREE.Color(0xdfa95c);

    for (let i = 0; i < bladeCount; i++) {
      const gx = -18.0 + rng() * 44.0;
      const gz = 6.0 + rng() * 19.0;
      const gy = evalMeadowHeight(gx, gz);
      const sc = 0.85 + rng() * 1.45;

      dummy.position.set(gx, gy - 0.08, gz);
      dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      dummy.scale.set(sc * (0.85 + rng() * 0.45), sc * (1.0 + rng() * 0.72), sc);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(i, dummy.matrix);

      const pick = rng();
      cTmp.copy(gBaseA).lerp(pick > 0.64 ? gAmberC : gGoldB, 0.35 + rng() * 0.65);
      grassMesh.setColorAt(i, cTmp);
    }
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    this.scene.add(grassMesh);

    // 3. Soft drifting flock ground shadow pool (subtle 3D altitude cue on the sunlit valley below)
    const shadGeo = new THREE.PlaneGeometry(16.0, 16.0);
    shadGeo.rotateX(-Math.PI * 0.5);
    const shadMat = new THREE.MeshBasicMaterial({
      map: this._getSoftShadowTexture(),
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.flockShadow = new THREE.Mesh(shadGeo, shadMat);
    this.flockShadow.position.set(0, -0.5, 0);
    this.scene.add(this.flockShadow);
  }

  _initStarlingInstancing() {
    const birdGeo = buildStarlingGeometry();

    // Per-instance wing-flap phase attribute updated every frame from sim.wingPhase
    this._wingPhases = new Float32Array(MAX_BIRDS);
    this._wingAttr = new THREE.InstancedBufferAttribute(this._wingPhases, 1);
    this._wingAttr.setUsage(THREE.DynamicDrawUsage);
    birdGeo.setAttribute('aWingPhase', this._wingAttr);

    const birdMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.46,
      metalness: 0.18,
      side: THREE.DoubleSide,
    });

    // GPU vertex wing-flapping: smoothly bends slender outer wingtips with natural dihedral camber
    birdMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aWingPhase;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wingDist = max(0.0, abs(transformed.x) - 0.048);
          float flapWave = sin(aWingPhase);
          float flapLift = flapWave * wingDist * 0.78 + wingDist * wingDist * flapWave * 0.58;
          transformed.y += flapLift;
          transformed.z -= abs(flapWave) * wingDist * 0.09;`
        );
    };

    this.birdMesh = new THREE.InstancedMesh(birdGeo, birdMat, MAX_BIRDS);
    this.birdMesh.frustumCulled = false;

    for (let i = 0; i < MAX_BIRDS; i++) {
      this._colorTmp.copy(this._baseDark).lerp(this._baseSoft, this._birdTint[i]);
      this.birdMesh.setColorAt(i, this._colorTmp);
    }
    if (this.birdMesh.instanceColor) this.birdMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.birdMesh);
  }

  _initGossamerTrails() {
    // True-alpha fading sunset flight wisps (zero harsh grey streaks!)
    const segCount = TRACER_COUNT * (TRACER_LEN - 1);
    this._trailPos = new Float32Array(segCount * 2 * 3);
    this._trailAlpha = new Float32Array(segCount * 2);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this._trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this._trailAlpha, 1).setUsage(THREE.DynamicDrawUsage));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColorTail: { value: new THREE.Color(0xf4b686) },
        uColorHead: { value: new THREE.Color(0x4a3b52) },
      },
      vertexShader: `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColorTail;
        uniform vec3 uColorHead;
        varying float vAlpha;
        void main() {
          vec3 col = mix(uColorTail, uColorHead, clamp(vAlpha * 2.4, 0.0, 1.0));
          gl_FragColor = vec4(col, vAlpha * 0.28);
        }
      `,
    });

    this.trailLines = new THREE.LineSegments(geo, mat);
    this.trailLines.frustumCulled = false;
    this.scene.add(this.trailLines);
  }

  _initPeregrineHawk() {
    this.hawkGroup = new THREE.Group();
    this.hawkGroup.visible = false;

    const hawkGeo = buildHawkGeometry();
    const hawkMat = new THREE.MeshStandardMaterial({
      color: 0x6c3d24,
      emissive: 0x381a0c,
      emissiveIntensity: 0.25,
      roughness: 0.45,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    this.hawkMesh = new THREE.Mesh(hawkGeo, hawkMat);
    this.hawkGroup.add(this.hawkMesh);

    // Subtle warm amber grab ring (NormalBlending so it stays crisp over the bright sunset sky!)
    const ringGeo = new THREE.PlaneGeometry(2.5, 2.5);
    const ringMat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xe68c3e,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.hawkRing = new THREE.Mesh(ringGeo, ringMat);
    this.hawkRing.renderOrder = 4;
    this.hawkGroup.add(this.hawkRing);

    const hitGeo = new THREE.SphereGeometry(1.9, 12, 10);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    this.hawkHitMesh = new THREE.Mesh(hitGeo, hitMat);
    this.hawkGroup.add(this.hawkHitMesh);

    this.scene.add(this.hawkGroup);
  }

  _initPointerEvents() {
    const dom = this.renderer.domElement;

    const updateNDC = (e) => {
      const rect = dom.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickHawk = () => {
      if (!this.sim.hawkActive || !this.hawkGroup.visible) return false;
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const hits = this.raycaster.intersectObject(this.hawkHitMesh, false);
      return hits.length > 0;
    };

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      updateNDC(e);
      if (pickHawk()) {
        e.stopPropagation();
        this.dragTarget = 'hawk';
        this.sim.hawkManualDrag = true;
        this.controls.enabled = false;
        this.camera.getWorldDirection(this._camDir);
        this.dragPlane.setFromNormalAndCoplanarPoint(this._camDir, this.hawkGroup.position);
        this.container.classList.add('is-grabbing');
        if (!this.hasInteracted) {
          this.hasInteracted = true;
          this.onFirstInteract();
        }
        this.onRockMove();
        this.markDirty();
      }
    };

    this._onPointerMove = (e) => {
      updateNDC(e);
      if (this.dragTarget === 'hawk') {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        if (this.raycaster.ray.intersectPlane(this.dragPlane, this.dragHit)) {
          const prevX = this.sim.hawkX;
          const prevY = this.sim.hawkY;
          const prevZ = this.sim.hawkZ;
          this.sim.setHawkPos(this.dragHit.x, this.dragHit.y, this.dragHit.z);
          const dx = this.sim.hawkX - prevX;
          const dy = this.sim.hawkY - prevY;
          const dz = this.sim.hawkZ - prevZ;
          if (Math.hypot(dx, dy, dz) > 0.02) {
            this.sim.hawkVx = dx * 24.0;
            this.sim.hawkVy = dy * 24.0;
            this.sim.hawkVz = dz * 24.0;
          }
          this._syncHawkVisual();
          this.markDirty();
        }
        return;
      }

      const overHawk = pickHawk();
      const nextHover = overHawk ? 'hawk' : null;
      if (nextHover !== this.hoverTarget) {
        this.hoverTarget = nextHover;
        this.container.classList.toggle('is-probe-hover', nextHover !== null);
        this.hawkRing.material.opacity = nextHover ? 0.90 : 0.56;
        this.markDirty();
      }
    };

    this._onEndDrag = () => {
      if (this.dragTarget === 'hawk') {
        this.dragTarget = null;
        this.sim.hawkManualDrag = false;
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

  _syncBirdsFromSim(recordTrails = true) {
    const sim = this.sim;
    const N = Math.max(1, Math.min(MAX_BIRDS, Math.round(sim.gridCount)));
    this.birdMesh.count = N;

    const { px, py, pz, vx, vy, vz, _ax, _az, bankIntensity, wingPhase } = sim;
    const fwd = this._fwd;
    const right = this._right;
    const birdUp = this._birdUp;
    const rotMat = this._rotMat;

    for (let i = 0; i < N; i++) {
      const x = px[i];
      const y = py[i];
      const z = pz[i];

      fwd.set(vx[i], vy[i], vz[i]);
      const sp = fwd.length();
      if (sp > 1e-4) fwd.multiplyScalar(1.0 / sp);
      else fwd.set(1, 0, 0);

      right.crossVectors(this._up, fwd);
      if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
      else right.normalize();

      const latTurn = right.x * _ax[i] + right.z * _az[i];
      const bankAngle = Math.max(-0.95, Math.min(0.95, -latTurn * 0.045));

      birdUp.crossVectors(fwd, right).normalize();
      const cb = Math.cos(bankAngle);
      const sb = Math.sin(bankAngle);
      const rx = right.x * cb + birdUp.x * sb;
      const ry = right.y * cb + birdUp.y * sb;
      const rz = right.z * cb + birdUp.z * sb;
      const ux = birdUp.x * cb - right.x * sb;
      const uy = birdUp.y * cb - right.y * sb;
      const uz = birdUp.z * cb - right.z * sb;

      const s = this._birdScale[i];
      rotMat.set(
        rx * s, ux * s, fwd.x * s, x,
        ry * s, uy * s, fwd.y * s, y,
        rz * s, uz * s, fwd.z * s, z,
        0, 0, 0, 1
      );
      this.birdMesh.setMatrixAt(i, rotMat);

      this._wingPhases[i] = wingPhase[i];

      // Crisp velvety twilight indigo silhouette -> subtle warm sunlit copper catch ONLY on sharp banking turns!
      const bank = Math.max(0.0, Math.min(1.0, bankIntensity[i]));
      const flash = Math.max(0.0, (bank - 0.34) / 0.66);
      this._colorTmp.copy(this._baseDark).lerp(this._baseSoft, this._birdTint[i]);
      if (flash > 0.01) {
        this._colorTmp.lerp(flash > 0.62 ? this._flashGold : this._flashCopper, flash * flash * 0.72);
      }
      this.birdMesh.setColorAt(i, this._colorTmp);
    }

    this.birdMesh.instanceMatrix.needsUpdate = true;
    this._wingAttr.needsUpdate = true;
    if (this.birdMesh.instanceColor) this.birdMesh.instanceColor.needsUpdate = true;

    const cx = sim.centroidX;
    const cz = sim.centroidZ;
    const groundY = evalMeadowHeight(cx, cz) + 0.14;
    this.flockShadow.position.set(cx, groundY, cz);
    const shadowScale = 0.72 + Math.min(1.0, N / 260) * 0.68;
    this.flockShadow.scale.set(shadowScale, 1, shadowScale);
    this.flockShadow.material.opacity = 0.18 + sim.orderParam * 0.34;

    if (recordTrails) {
      this._updateGossamerTrails(N);
    }
  }

  _updateGossamerTrails(N) {
    const { px, py, pz } = this.sim;
    const stride = Math.max(1, Math.floor(N / TRACER_COUNT));
    const activeTracers = Math.min(TRACER_COUNT, N);

    for (let t = 0; t < activeTracers; t++) {
      const birdIdx = Math.min(N - 1, t * stride);
      const base = (t * TRACER_LEN + this._tracerHead) * 3;
      this._tracerHist[base] = px[birdIdx];
      this._tracerHist[base + 1] = py[birdIdx];
      this._tracerHist[base + 2] = pz[birdIdx];
    }

    this._tracerHead = (this._tracerHead + 1) % TRACER_LEN;
    if (this._tracerCount < TRACER_LEN) this._tracerCount++;

    const count = this._tracerCount;
    if (count < 2) {
      this.trailLines.geometry.setDrawRange(0, 0);
      return;
    }

    const posAttr = this._trailPos;
    const alphaAttr = this._trailAlpha;
    const startIdx = (this._tracerHead - count + TRACER_LEN) % TRACER_LEN;
    let pOut = 0;
    let aOut = 0;

    for (let t = 0; t < activeTracers; t++) {
      const tBase = t * TRACER_LEN;
      for (let k = 0; k < count - 1; k++) {
        const i0 = (tBase + ((startIdx + k) % TRACER_LEN)) * 3;
        const i1 = (tBase + ((startIdx + k + 1) % TRACER_LEN)) * 3;

        const x0 = this._tracerHist[i0], y0 = this._tracerHist[i0 + 1], z0 = this._tracerHist[i0 + 2];
        const x1 = this._tracerHist[i1], y1 = this._tracerHist[i1 + 1], z1 = this._tracerHist[i1 + 2];

        // Guard against any jump/reset streak (normal 2-substep motion is ~0.28 m)
        const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
        if (dx * dx + dy * dy + dz * dz > 2.8) continue;

        const f0 = k / (count - 1);
        const f1 = (k + 1) / (count - 1);

        posAttr[pOut++] = x0;
        posAttr[pOut++] = y0;
        posAttr[pOut++] = z0;
        alphaAttr[aOut++] = f0 * f0;

        posAttr[pOut++] = x1;
        posAttr[pOut++] = y1;
        posAttr[pOut++] = z1;
        alphaAttr[aOut++] = f1 * f1;
      }
    }

    this.trailLines.geometry.attributes.position.needsUpdate = true;
    this.trailLines.geometry.attributes.aAlpha.needsUpdate = true;
    this.trailLines.geometry.setDrawRange(0, aOut);
  }

  _syncHawkVisual() {
    const active = Boolean(this.sim.hawkActive);
    this.hawkGroup.visible = active;
    if (!active) return;

    this.hawkGroup.position.set(this.sim.hawkX, this.sim.hawkY, this.sim.hawkZ);

    this._fwd.set(this.sim.hawkVx, this.sim.hawkVy, this.sim.hawkVz);
    if (this._fwd.lengthSq() > 0.01) {
      this._fwd.normalize();
      this._hawkTargetPos.copy(this.hawkGroup.position).add(this._fwd);
      this.hawkMesh.lookAt(this._hawkTargetPos);
    }

    this.hawkRing.quaternion.copy(this.camera.quaternion);
    const pulse = 1.0 + Math.sin(this.time * 3.5) * 0.05;
    this.hawkRing.scale.set(pulse, pulse, 1);
  }

  // Compatibility hooks expected by shared main.js controller
  setProbeGridPos(gx, gy) {
    this.probeGx = gx;
    this.probeGy = gy;
  }

  syncRockFromSim() {
    this._syncHawkVisual();
    this._syncBirdsFromSim(false);
    this.markDirty();
  }

  triggerRippleVisual() {
    const geo = new THREE.PlaneGeometry(1.4, 1.4);
    const mat = new THREE.MeshBasicMaterial({
      map: this._getSoftRingTexture(),
      color: 0xf6b868,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(this.sim.centroidX, this.sim.centroidY, this.sim.centroidZ);
    mesh.quaternion.copy(this.camera.quaternion);
    mesh.renderOrder = 6;
    this.scene.add(mesh);
    this.pulseRings.push({ mesh, age: 0 });
    this.markDirty();
  }

  _updatePulseRings(dt) {
    for (let i = this.pulseRings.length - 1; i >= 0; i--) {
      const p = this.pulseRings[i];
      p.age += dt;
      const t = p.age / 0.95;
      if (t >= 1.0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.pulseRings.splice(i, 1);
      } else {
        const s = 1.0 + t * 8.5;
        p.mesh.scale.set(s, s, 1);
        p.mesh.quaternion.copy(this.camera.quaternion);
        p.mesh.material.opacity = (1.0 - t) * (1.0 - t) * 0.85;
      }
    }
  }

  markDirty() {
    this._needsRender = true;
  }

  primeStreamlines() {
    this._tracerHead = 0;
    this._tracerCount = 0;
    this.trailLines.geometry.setDrawRange(0, 0);
    this._syncBirdsFromSim(true);
    this._syncHawkVisual();
    this.markDirty();
  }

  resize() {
    if (this._disposed) return;
    const w = Math.max(300, this.container.clientWidth || window.innerWidth);
    const h = Math.max(300, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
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
      this._syncHawkVisual();
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.time += dt;
    this.skyUniforms.uTime.value = this.time;
    this.grassUniforms.uTime.value = this.time;
    this._syncBirdsFromSim(true);
    this._syncHawkVisual();
    this._updatePulseRings(dt);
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
