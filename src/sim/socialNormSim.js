// Social Norm Emergence & Conformity Simulator (Suit vs. Casual Office Courtyard)
// -----------------------------------------------------------------------------
// Implements a networked Ising / Bicchieri social-conformity dynamical system
// scaling smoothly from N = 1 (pure individual autonomy / flat potential bowl)
// to N = 36 (emergent cultural norm / deep Pitchfork-bifurcation double-well!).
//
// Core emergent insights:
// 1. Solo (N = 1): Total free will. Click the person to switch Suit <-> Casual;
//    they stay smiling (comfort = +1) either way on a flat manifold bowl.
// 2. Conformity (N = 28, high Peer Pressure): Two deep attractor basins emerge
//    (All-Suit vs. All-Casual). A lone latecomer wearing the opposite outfit gets
//    glanced at via glowing red floor tension links, frowns under social pressure,
//    and gets pulled down into the group's attractor basin.
// 3. Critical Mass / Tipping Point: Dropping a small coordinated wave of allies
//    can push the entire office over the central manifold ridge into the other norm!
// 4. Trend Cycle: With contrarian fashion-fatigue lag active, the group oscillates
//    rhythmically between Suit and Casual across both wells.

export const STAGE_RADIUS = 7.4;
const MAX_PEOPLE = 36;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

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

// Precomputed organic mingling positions across the circular travertine courtyard:
// Index 0 sits calmly near center (for N=1 Solo); indices 1..35 form natural
// architectural conversation clusters around the 3 café tables, leaving a clear
// sunlit arrival rim on the right (+X) for latecomers!
function buildCourtyardSlots() {
  const rng = mulberry32(202607);
  const slots = [
    // 0: Solo protagonist near courtyard heart
    { x: -0.35, z: 0.15, cluster: 0 },
    // Natural conversation rings around 3 café tables + central plaza
    { x: -1.85, z: -0.55, cluster: 1 },
    { x: -2.45, z: 0.85, cluster: 1 },
    { x: -0.95, z: 1.55, cluster: 1 },
    { x: 0.55, z: -1.25, cluster: 2 },
    { x: 1.65, z: -0.25, cluster: 2 },
    { x: 1.15, z: 1.25, cluster: 2 },
    { x: -3.55, z: -1.35, cluster: 1 },
    { x: -3.95, z: 0.25, cluster: 1 },
    { x: -3.15, z: 2.05, cluster: 1 },
    { x: -1.55, z: -2.35, cluster: 3 },
    { x: -0.15, z: -2.85, cluster: 3 },
    { x: 1.45, z: -2.65, cluster: 3 },
    { x: 2.85, z: -1.55, cluster: 2 },
    { x: 2.95, z: 0.55, cluster: 2 },
    { x: 2.25, z: 2.25, cluster: 2 },
    { x: 0.35, z: 2.85, cluster: 4 },
    { x: -1.35, z: 3.15, cluster: 4 },
    { x: -4.85, z: -0.65, cluster: 1 },
    { x: -4.45, z: 1.55, cluster: 1 },
    { x: -3.85, z: -2.75, cluster: 3 },
    { x: -2.45, z: -3.65, cluster: 3 },
    { x: -0.75, z: -4.15, cluster: 3 },
    { x: 1.05, z: -4.05, cluster: 3 },
    { x: 2.65, z: -3.25, cluster: 3 },
    { x: 3.95, z: -2.15, cluster: 2 },
    { x: 4.15, z: -0.35, cluster: 2 },
    { x: 3.65, z: 1.65, cluster: 2 },
    { x: 2.15, z: 3.65, cluster: 4 },
    { x: 0.45, z: 4.25, cluster: 4 },
    { x: -1.45, z: 4.35, cluster: 4 },
    { x: -3.15, z: 3.55, cluster: 4 },
    { x: -5.15, z: 0.65, cluster: 1 },
    { x: -4.85, z: -2.05, cluster: 1 },
    { x: 3.35, z: 3.05, cluster: 4 },
    { x: 5.25, z: 0.55, cluster: 5 }, // Iconic right-rim latecomer arrival spot (Concept C!)
  ];

  // Add tiny organic variation to gaze / skin / hair style
  return slots.map((s, idx) => ({
    ...s,
    skinIdx: idx % 5,
    hairIdx: Math.floor(rng() * 5),
    casualPaletteIdx: idx % 4,
    suitPaletteIdx: idx % 3,
    isFemaleHair: rng() > 0.52,
    personalBias: (rng() - 0.5) * 0.34,
    phase: rng() * Math.PI * 2,
  }));
}

const SLOTS = buildCourtyardSlots();

export class SocialNormSim {
  constructor() {
    // Grid compatibility for main.js probe convention
    this.nx = 72;
    this.ny = 36;

    // 6 slider-mapped parameters
    this.gridCount = 28;       // Group Size (1..36 people)
    this.rudderSpacing = 4;    // Connections (avg degree 2..8 floor graph links)
    this.rudderSize = 78;      // Peer Pressure (0..100%)
    this.stiffness = 18;       // Individuality / Stubbornness (0..100%)
    this.current = 0;          // Trend Drift / Fashion Fatigue (0..100%)
    this.flowAngle = 0.72;     // Shame Radius (0.30..1.00)

    // Visual toggle (secondary button)
    this.showGraph = true;

    this.dt = 0.032;
    this.time = 0;
    this._rng = mulberry32(99103);

    this.people = [];
    this.edges = []; // { a, b, weight, agree, tension, dir }

    // Collective macroscopic order variables
    this.consensus = 0.85;       // M(t) in [-1 (All-Casual), +1 (All-Suit)]
    this.consensusLag = 0.85;    // Slow fashion-memory lag for Trend Cycle
    this.meanComfort = 0.90;     // 0..100% smiling fraction
    this.suitPct = 95;
    this.dissentCount = 0;

    this._selectedPersonIdx = -1; // Optional clicked/probed person
    this._nextLatecomerSlot = 0;

    this.reset(true);
  }

  _makePerson(slotIdx, initOutfit = 1, isLatecomer = false) {
    const slot = SLOTS[slotIdx % SLOTS.length];
    return {
      id: slotIdx,
      homeX: slot.x,
      homeZ: slot.z,
      x: slot.x,
      z: slot.z,
      yaw: Math.atan2(-slot.x, -slot.z), // Naturally face inward toward cluster/courtyard center
      targetYaw: Math.atan2(-slot.x, -slot.z),
      outfit: initOutfit >= 0 ? 1 : -1,   // +1 = Suit, -1 = Casual
      attitude: initOutfit >= 0 ? 0.86 : -0.86,
      comfort: 1.0,                       // -1 (frowning/shamed) .. +1 (smiling/aligned)
      shameIntensity: 0.0,                // 0..1 red floor spotlight & ripple strength
      flipPop: 0.0,                       // 0..1 brief animation pop when changing outfit
      entryAlpha: isLatecomer ? 0.0 : 1.0, // Smooth walk-in animation for latecomers
      isLatecomer,
      latecomerGrace: isLatecomer ? 2.2 : 0.0, // Brief hold so user clearly sees them frown before conforming!
      skinIdx: slot.skinIdx,
      hairIdx: slot.hairIdx,
      casualPaletteIdx: slot.casualPaletteIdx,
      suitPaletteIdx: slot.suitPaletteIdx,
      isFemaleHair: slot.isFemaleHair,
      personalBias: slot.personalBias,
      phase: slot.phase,
    };
  }

  reset(clearHistory = true, initMode = 'suit') {
    this.time = 0;
    this._rng = mulberry32(99103);
    this.people = [];
    this._nextLatecomerSlot = 0;

    const count = clamp(Math.round(this.gridCount), 1, MAX_PEOPLE);

    for (let i = 0; i < count; i++) {
      let outfit = 1;
      if (initMode === 'mixed') {
        outfit = this._rng() > 0.5 ? 1 : -1;
      } else if (initMode === 'cliques') {
        // Left half suits, right half casual -> instant cultural friction
        outfit = SLOTS[i].x < 0.2 ? 1 : -1;
      } else if (initMode === 'casual') {
        outfit = -1;
      } else {
        outfit = 1;
      }
      const p = this._makePerson(i, outfit, false);
      if (initMode === 'mixed') {
        p.attitude = outfit * (0.28 + this._rng() * 0.45);
      }
      this.people.push(p);
    }

    this._rebuildGraph();
    this._recomputeComfortAndStats();

    if (clearHistory) {
      this.consensusLag = this.consensus;
    }
  }

  setParams(params = {}, resetState = false) {
    const prevCount = this.gridCount;
    const prevDegree = this.rudderSpacing;

    if (params.gridCount !== undefined) this.gridCount = clamp(Math.round(params.gridCount), 1, MAX_PEOPLE);
    if (params.rudderSpacing !== undefined) this.rudderSpacing = clamp(Math.round(params.rudderSpacing), 2, 8);
    if (params.rudderSize !== undefined) this.rudderSize = clamp(params.rudderSize, 0, 100);
    if (params.stiffness !== undefined) this.stiffness = clamp(params.stiffness, 0, 100);
    if (params.current !== undefined) this.current = clamp(params.current, 0, 100);
    if (params.flowAngle !== undefined) this.flowAngle = clamp(params.flowAngle, 0.30, 1.00);
    if (params.showGraph !== undefined) this.showGraph = Boolean(params.showGraph);

    if (resetState) {
      this.reset(true, params.initMode || 'suit');
      if (params.seedLatecomer && this.people.length >= 4) {
        // Place the iconic latecomer on the right rim wearing Casual against the Suit majority!
        this.spawnLatecomer(1, true);
      }
    } else {
      if (this.gridCount !== prevCount) {
        this._reconcileGroupSize();
      }
      if (this.rudderSpacing !== prevDegree) {
        this._rebuildGraph();
      }
    }
  }

  _reconcileGroupSize() {
    const target = clamp(Math.round(this.gridCount), 1, MAX_PEOPLE);
    const maj = this.consensus >= 0 ? 1 : -1;

    while (this.people.length > target) {
      this.people.pop();
    }
    while (this.people.length < target) {
      const idx = this.people.length;
      // New members joining via Group Size slider enter with slightly mixed or majority lean
      const outfit = target <= 3 ? (idx % 2 === 0 ? 1 : -1) : this._rng() < 0.78 ? maj : -maj;
      const p = this._makePerson(idx, outfit, false);
      p.entryAlpha = 0.0;
      this.people.push(p);
    }
    this._rebuildGraph();
    this._recomputeComfortAndStats();
  }

  // Build clean, legible floor social graph (k-nearest neighbors + light small-world cross-links)
  _rebuildGraph() {
    this.edges = [];
    const n = this.people.length;
    if (n <= 1) return;

    const k = clamp(Math.round(this.rudderSpacing), 2, Math.min(8, n - 1));
    const seen = new Set();
    const addEdge = (i, j, weight) => {
      if (i === j) return;
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      const key = a * 100 + b;
      if (seen.has(key)) return;
      seen.add(key);
      const agree = this.people[a].outfit === this.people[b].outfit;
      this.edges.push({
        a,
        b,
        weight,
        agree,
        tension: agree ? 0.0 : 1.0,
        dir: 1, // +1: a pressures b, -1: b pressures a
      });
    };

    for (let i = 0; i < n; i++) {
      const pi = this.people[i];
      const dists = [];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const pj = this.people[j];
        const d = Math.hypot(pi.homeX - pj.homeX, pi.homeZ - pj.homeZ);
        dists.push({ j, d });
      }
      dists.sort((u, v) => u.d - v.d);
      const neighbors = Math.min(k, dists.length);
      for (let m = 0; m < neighbors; m++) {
        const { j, d } = dists[m];
        const w = 1.0 / (0.65 + d * 0.28);
        addEdge(i, j, w);
      }
    }

    // Add 2-3 subtle cross-courtyard social ties when group is large (realistic small-world network)
    if (n >= 12 && k >= 4) {
      const bridges = Math.min(3, Math.floor(n / 10));
      for (let b = 0; b < bridges; b++) {
        const i = (b * 7 + 2) % n;
        const j = (i + Math.floor(n * 0.45)) % n;
        addEdge(i, j, 0.45);
      }
    }
  }

  toggleGraph() {
    this.showGraph = !this.showGraph;
  }

  // Click any person in the 3D scene to manually flip their outfit (Suit <-> Casual)!
  flipPerson(index) {
    if (index < 0 || index >= this.people.length) return;
    const p = this.people[index];
    p.outfit = -p.outfit;
    p.attitude = p.outfit * 0.92;
    p.flipPop = 1.0;
    p.latecomerGrace = 1.8; // Hold briefly so the user sees immediate peer reaction!
    this._selectedPersonIdx = index;
    this._recomputeComfortAndStats();
  }

  // Drop 1 latecomer (or a coordinated rebel wave of 5!) wearing the opposite outfit of the majority
  spawnLatecomer(count = 1, instantPlacement = false) {
    const maj = this.consensus >= 0 ? 1 : -1;
    const rebelOutfit = -maj;

    // Right-rim arrival coordinates (matching Concept C!)
    const rimSpots = [
      { x: 5.35, z: 0.45 },
      { x: 4.85, z: -1.15 },
      { x: 4.75, z: 1.95 },
      { x: 3.95, z: -2.35 },
      { x: 3.85, z: 2.85 },
    ];

    for (let k = 0; k < count; k++) {
      const spot = rimSpots[(this._nextLatecomerSlot + k) % rimSpots.length];

      // If already at max or placing into existing group, either add a person (up to 36)
      // or convert the rightmost/rim person into a fresh arriving latecomer!
      let targetPerson = null;
      if (this.people.length < MAX_PEOPLE && !instantPlacement) {
        const p = this._makePerson(this.people.length, rebelOutfit, true);
        p.homeX = spot.x + (k > 0 ? (this._rng() - 0.5) * 0.5 : 0);
        p.homeZ = spot.z + (k > 0 ? (this._rng() - 0.5) * 0.5 : 0);
        p.x = p.homeX + 1.4;
        p.z = p.homeZ;
        p.attitude = rebelOutfit * 0.96;
        p.flipPop = 1.0;
        p.latecomerGrace = count > 1 ? 3.2 : 2.6;
        this.people.push(p);
        this.gridCount = this.people.length;
        targetPerson = p;
      } else {
        // Convert the person closest to the arrival rim into the freshly arrived latecomer
        let bestIdx = this.people.length - 1;
        let bestDist = 1e9;
        for (let i = 0; i < this.people.length; i++) {
          const cand = this.people[i];
          if (cand.outfit === rebelOutfit && cand.latecomerGrace > 0.5) continue;
          const d = Math.hypot(cand.homeX - spot.x, cand.homeZ - spot.z);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
        const p = this.people[bestIdx];
        p.homeX = spot.x;
        p.homeZ = spot.z;
        p.x = instantPlacement ? spot.x : spot.x + 1.4;
        p.z = spot.z;
        p.outfit = rebelOutfit;
        p.attitude = rebelOutfit * 0.96;
        p.isLatecomer = true;
        p.entryAlpha = instantPlacement ? 1.0 : 0.0;
        p.flipPop = 1.0;
        p.latecomerGrace = instantPlacement ? 4.8 : count > 1 ? 3.2 : 3.4;
        targetPerson = p;
      }
      if (targetPerson) {
        targetPerson.yaw = Math.atan2(-targetPerson.homeX, -targetPerson.homeZ);
        targetPerson.targetYaw = targetPerson.yaw;
      }
    }

    this._nextLatecomerSlot = (this._nextLatecomerSlot + count) % rimSpots.length;
    this._rebuildGraph();
    this._recomputeComfortAndStats();
  }

  injectDisturbance() {
    this.spawnLatecomer(1, false);
  }

  step() {
    const dt = this.dt;
    this.time += dt;

    const n = this.people.length;
    if (n === 0) return;

    const peerPressure = this.rudderSize / 100.0;   // 0..1
    const individuality = this.stiffness / 100.0;   // 0..1
    const trendDrift = this.current / 100.0;        // 0..1
    const shameRadius = this.flowAngle;             // 0.30..1.00

    // Effective coupling strength J grows smoothly from 0 when Solo (N=1) up to full group gravity!
    const groupScale = n <= 1 ? 0.0 : clamp((n - 1) / 8.0, 0.25, 1.0);
    const J = peerPressure * groupScale * (1.15 + shameRadius * 0.75);

    // Build weighted neighbor pulls from graph edges
    const peerField = new Float32Array(n);
    const peerWeightSum = new Float32Array(n);
    const neighborAlignSum = new Float32Array(n);
    const nearestDissenterIdx = new Int16Array(n).fill(-1);
    const nearestDissenterDist = new Float32Array(n).fill(1e9);

    for (let eIdx = 0; eIdx < this.edges.length; eIdx++) {
      const e = this.edges[eIdx];
      const pa = this.people[e.a];
      const pb = this.people[e.b];
      const d = Math.hypot(pa.x - pb.x, pa.z - pb.z);
      const radFactor = d < 2.2 + shameRadius * 5.2 ? 1.0 : 0.35;
      const w = e.weight * radFactor;

      peerField[e.a] += w * pb.outfit;
      peerWeightSum[e.a] += w;
      peerField[e.b] += w * pa.outfit;
      peerWeightSum[e.b] += w;

      const agree = pa.outfit === pb.outfit;
      e.agree = agree;
      const targetTension = agree ? 0.0 : 1.0;
      e.tension += (targetTension - e.tension) * 0.16;

      neighborAlignSum[e.a] += w * (agree ? 1.0 : -1.0);
      neighborAlignSum[e.b] += w * (agree ? 1.0 : -1.0);

      if (!agree) {
        if (d < nearestDissenterDist[e.a]) {
          nearestDissenterDist[e.a] = d;
          nearestDissenterIdx[e.a] = e.b;
        }
        if (d < nearestDissenterDist[e.b]) {
          nearestDissenterDist[e.b] = d;
          nearestDissenterIdx[e.b] = e.a;
        }
      }
    }

    // Slow fashion-memory tracker for Trend Cycle (Suit -> Casual -> Suit oscillation!)
    const fashionTau = 3.2 - trendDrift * 1.2;
    this.consensusLag += ((this.consensus - this.consensusLag) / Math.max(0.85, fashionTau)) * dt;

    // Update each person's attitude, outfit, comfort (smiley/frowny!), walk-in & staring body language
    for (let i = 0; i < n; i++) {
      const p = this.people[i];

      // Smooth walk-in animation to courtyard position
      p.entryAlpha = Math.min(1.0, p.entryAlpha + dt * 1.45);
      p.x += (p.homeX - p.x) * 0.11;
      p.z += (p.homeZ - p.z) * 0.11;
      if (p.flipPop > 0) p.flipPop = Math.max(0, p.flipPop - dt * 2.6);
      if (p.latecomerGrace > 0) p.latecomerGrace = Math.max(0, p.latecomerGrace - dt);

      const wSum = peerWeightSum[i];
      const localPeer = wSum > 1e-4 ? peerField[i] / wSum : 0.0;
      const localAlign = wSum > 1e-4 ? neighborAlignSum[i] / wSum : 1.0;

      // Global subtle room-wide atmosphere (broader shame radius = you feel the whole room's gaze!)
      const globalPeer = n > 1 ? this.consensus * shameRadius * 0.52 : 0.0;
      const socialPull = J * (localPeer * 0.78 + globalPeer * 0.22);

      // Contrarian / Trend Fatigue push (only when Trend Drift > 0 and N > 1)
      const fashionPush = n > 1 ? -trendDrift * 3.15 * this.consensusLag : 0.0;

      // Personal stubbornness + gentle stochastic individuality
      const noiseAmp = individuality * (n === 1 ? 0.04 : 2.35);
      const noise = (this._rng() - 0.5) * 2.0 * noiseAmp;
      const personal = p.personalBias * (0.20 + individuality * 1.65);

      // Subtle double-well self-reinforcement keeps outfits crisp once chosen
      const selfCommit = 0.20 * p.attitude * (1.0 - p.attitude * p.attitude);

      // If latecomer is still in their brief visual grace window, keep their outfit locked while showing strong shame!
      const resistFactor = p.latecomerGrace > 0 ? 0.12 : 1.0;
      const dAtt = (socialPull + fashionPush + personal + selfCommit + noise) * resistFactor;

      if (n === 1 && peerPressure < 0.15) {
        // Solo free will: gently settle into whichever outfit they currently picked!
        p.attitude += (p.outfit * 0.88 - p.attitude) * 0.08;
      } else {
        p.attitude = clamp(p.attitude + dAtt * dt * 1.35, -1.0, 1.0);
      }

      // Hysteresis outfit switch (prevents frantic jitter, gives clear visible "give-in" flip!)
      if (p.latecomerGrace <= 0) {
        if (p.outfit === 1 && p.attitude < -0.16) {
          p.outfit = -1;
          p.flipPop = 1.0;
          p.isLatecomer = false;
        } else if (p.outfit === -1 && p.attitude > 0.16) {
          p.outfit = 1;
          p.flipPop = 1.0;
          p.isLatecomer = false;
        }
      }

      // Compute social comfort (drives 😊 Smiley vs. 😟 Frowny face + crimson shame spotlight!)
      let targetComfort = 1.0;
      if (n > 1 && peerPressure > 0.04 && wSum > 1e-4) {
        const combinedAlign = localAlign * 0.72 + (p.outfit * this.consensus) * 0.28;
        const pressureSensitivity = clamp(peerPressure * 1.45 * (1.08 - individuality * 0.25), 0.20, 1.35);
        if (combinedAlign < 0.12) {
          targetComfort = clamp((combinedAlign - 0.10) * pressureSensitivity * 1.45, -1.0, 0.20);
        } else {
          targetComfort = clamp(0.35 + combinedAlign * 0.65, 0.2, 1.0);
        }
      }
      p.comfort += (targetComfort - p.comfort) * 0.22;

      // Crimson floor shame spotlight turns on whenever comfort drops below -0.14!
      const targetShame = p.comfort < -0.14 ? clamp((-p.comfort - 0.10) / 0.64, 0, 1) : 0.0;
      p.shameIntensity += (targetShame - p.shameIntensity) * 0.22;

      // Living body language (Concept C!):
      // Majority neighbors smoothly pivot to STARE toward a nearby frowning dissenter!
      const dIdx = nearestDissenterIdx[i];
      if (n === 1) {
        // Solo protagonist faces warmly toward the camera so their smiling face is unmistakable!
        p.targetYaw = 0.12 + Math.sin(this.time * 0.6) * 0.14;
      } else if (dIdx >= 0 && peerPressure > 0.2 && this.people[dIdx].comfort < -0.14 && p.comfort > 0.05) {
        const diss = this.people[dIdx];
        p.targetYaw = Math.atan2(diss.x - p.x, diss.z - p.z);
      } else {
        // Calmly face inward toward their local conversation cluster / courtyard center
        p.targetYaw = Math.atan2(-p.homeX * 0.7, -p.homeZ * 0.7) + Math.sin(this.time * 0.45 + p.phase) * 0.14;
      }

      // Shortest-angle smooth yaw interpolation
      let dyaw = p.targetYaw - p.yaw;
      while (dyaw > Math.PI) dyaw -= Math.PI * 2;
      while (dyaw < -Math.PI) dyaw += Math.PI * 2;
      p.yaw += dyaw * 0.10;
    }

    // Update edge directional arrows (pressure flows from more-comfortable majority -> less-comfortable dissenter)
    for (let eIdx = 0; eIdx < this.edges.length; eIdx++) {
      const e = this.edges[eIdx];
      const pa = this.people[e.a];
      const pb = this.people[e.b];
      e.dir = pa.comfort >= pb.comfort ? 1 : -1;
    }

    this._recomputeComfortAndStats(false);
  }

  _recomputeComfortAndStats(snapComfort = true) {
    const n = this.people.length;
    if (n === 0) return;

    const peerPressure = this.rudderSize / 100.0;

    if (snapComfort && n > 1 && peerPressure > 0.04) {
      let rawAtt = 0;
      for (let i = 0; i < n; i++) rawAtt += this.people[i].attitude;
      const rawCons = rawAtt / n;
      const alignSum = new Float32Array(n);
      const wSum = new Float32Array(n);
      for (let eIdx = 0; eIdx < this.edges.length; eIdx++) {
        const e = this.edges[eIdx];
        const agree = this.people[e.a].outfit === this.people[e.b].outfit;
        e.agree = agree;
        e.tension = agree ? 0.0 : 1.0;
        const s = agree ? 1.0 : -1.0;
        alignSum[e.a] += e.weight * s;
        wSum[e.a] += e.weight;
        alignSum[e.b] += e.weight * s;
        wSum[e.b] += e.weight;
      }
      for (let i = 0; i < n; i++) {
        const p = this.people[i];
        const localAlign = wSum[i] > 1e-4 ? alignSum[i] / wSum[i] : 1.0;
        const combined = localAlign * 0.72 + (p.outfit * rawCons) * 0.28;
        p.comfort = combined < 0.12 ? clamp((combined - 0.10) * peerPressure * 1.6, -1.0, 0.2) : clamp(0.35 + combined * 0.65, 0.2, 1.0);
        p.shameIntensity = p.comfort < -0.14 ? clamp((-p.comfort - 0.10) / 0.64, 0, 1) : 0.0;
      }
    }

    let attSum = 0;
    let suitCount = 0;
    let comfortSum = 0;
    let dissenters = 0;

    for (let i = 0; i < n; i++) {
      const p = this.people[i];
      attSum += p.attitude;
      if (p.outfit > 0) suitCount++;
      comfortSum += (p.comfort + 1.0) * 0.5; // 0..1
      if (p.comfort < -0.14) dissenters++;
    }

    this.consensus = attSum / n;
    this.suitPct = Math.round((suitCount / n) * 100);
    this.meanComfort = comfortSum / n;
    this.dissentCount = dissenters;
  }

  // Feed true signed cultural consensus M(t) in [-1, +1] to the Double-Well Phase Manifold!
  sampleVy(_gx, _gy) {
    return this.consensus;
  }

  sampleTraceVy(_gx, _gy) {
    return this.consensus;
  }

  sampleSocialMeta() {
    const n = this.people.length;
    const peer = this.rudderSize / 100.0;
    const isSolo = n === 1 || peer < 0.14;
    const normLabel = isSolo
      ? this.consensus >= 0
        ? 'Free · Suit'
        : 'Free · Casual'
      : this.consensus > 0.35
        ? 'All-Suit'
        : this.consensus < -0.35
          ? 'All-Casual'
          : 'Split';

    return {
      consensus: this.consensus,          // -1 (Casual) .. +1 (Suit)
      comfortPct: Math.round(this.meanComfort * 100),
      suitPct: this.suitPct,
      dissentCount: this.dissentCount,
      groupSize: n,
      normLabel,
    };
  }

  // Tells ManifoldView how deeply to sculpt the Landau Double-Well Potential!
  getManifoldLandscape() {
    const n = this.people.length;
    const peer = this.rudderSize / 100.0;
    const indiv = this.stiffness / 100.0;
    const groupFactor = n <= 1 ? 0.0 : clamp((n - 1) / 8.0, 0.2, 1.0);
    // Double-well depth vanishes smoothly when Solo (N=1) or Peer Pressure is low!
    const depth = clamp(peer * groupFactor * (1.15 - indiv * 0.45), 0.0, 1.0);
    return {
      type: 'doubleWell',
      depth,
      isSolo: n === 1 || depth < 0.14,
      consensus: this.consensus,
    };
  }
}
