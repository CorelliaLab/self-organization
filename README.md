# Self-Organization — Emergent Flow & Phase Manifolds

An interactive 3D self-organization exhibit built with Three.js and Vite that connects five distinct dynamical worlds onto the same live 2D sensor trace and 3D phase-space attractor manifold.

**Live Demo:** https://corellialab.github.io/self-organization/

## Worlds

1. **Woodland Stream** — A coupled grid of passive rudders in a sunlit woodland stream. Adjust rudder count, spacing, size, stiffness, current speed, flow angle, or drag the mossy boulder and amber probe to watch the system self-organize into fixed points, periodic limit cycles, quasi-periodic tori, and chaos.
2. **Living City** — A coastal island urbanization simulation grounded in historical Manhattan logistics, Simon Kuznets ~18-year building cycles, and Glaeser & Gyourko (2005) durable housing decay lag. Starts in Year 1820 on a green island with a tiny bridgehead outpost, spreads horizontally to the river bounds before rising vertically into stepped Art-Deco skyscrapers, and smoothly dims window lights while structures hold during under-occupancy Decay Lag. Control bridges, bridge width, harbor docks & cargo boats, build lag, decay lag, congestion, and historical pace (`1.0×` to `⅛×`).
3. **Pendulum** — A cart-pole inverted pendulum on a sunlit oak-and-brass workbench with RK4 nonlinear dynamics, Åström–Furuta Lyapunov energy-shaping swing-up, upright LQR stabilization, feedback delay (**Control Lag**), click-and-drag repositioning of the brass pendulum head, and an **`Angle` | `Energy`** 2D trace toggle.
4. **Phase Change** — A sealed sunlit laboratory glass thermal chamber demonstrating reversible `Ice ↔ Liquid Water ↔ Steam` phase transitions paired simultaneously with a live circular **Molecular Microscope Loupe** (with spin-lock toggle and scroll-wheel zoom) showing real-time $104.5^\circ$ $\text{H}_2\text{O}$ molecules, glowing hexagonal hydrogen bonds, and dissolved $\text{Na}^+/\text{Cl}^-$ salt ions. Toggle and drag the overhead **Heat Lamp**, insert and drag the **Chill Rod**, adjust **Salt (NaCl)**, **Ambient Temp**, **Pressure**, **Viscosity**, and **Lamp Focus**, hit **Shake** to jolt and slosh the tank, and toggle the 2D trace between **`Flow`** and **`Temp`**.
5. **405 Freeway** — An open-boundary aerial helicopter simulation of the LA I-405 demonstrating phantom stop-and-go waves, delayed human reaction lag, zipper vs. aggressive merges, blinding late-afternoon sun glare, and fender-bender bottlenecks with Control Barrier Function (CBF) zero-clipping safety and forward-only Ackermann lane-change kinematics. Drag the overhead speed sensor gantry, sun glare, or stalled wreck, or click **Tap Brakes** to launch a backward-propagating wave while downstream traffic accelerates cleanly to free flow.

## Archived Studies

- **`archive/v1-woodland-stream`** (tag `v1-woodland-stream`) — Original standalone Woodland Stream single-world build.
- **`archive/v4-murmuration`** (tag `v4-murmuration`) — Early 3D Starling Murmuration Vicsek-flocking prototype.
- **`archive/v6-social-norms`** (tag `v6-social-norms`) — Suit vs. Casual office courtyard conformity & under-foot social graph study with Landau double-well manifold.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
npm run preview
```
