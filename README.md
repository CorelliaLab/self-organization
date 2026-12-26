# Self-Organization — Emergent Flow & Phase Manifolds

An interactive 3D self-organization exhibit built with Three.js and Vite that connects three distinct dynamical worlds onto the same live 2D sensor trace and 3D phase-space attractor manifold.

**Live Demo:** https://corellialab.github.io/self-organization/

## Worlds

1. **Woodland Stream** — A coupled grid of passive rudders in a sunlit woodland stream. Adjust rudder count, spacing, size, stiffness, current speed, flow angle, or drag the mossy boulder and amber probe to watch the system self-organize into fixed points, periodic limit cycles, quasi-periodic tori, and chaos.
2. **Living City** — A coastal island urbanization simulation grounded in historical Manhattan logistics, Simon Kuznets ~18-year building cycles, and Glaeser & Gyourko (2005) durable housing decay lag. Starts in Year 1820 on a green island with a tiny bridgehead outpost, spreads horizontally to the river bounds before rising vertically into stepped Art-Deco skyscrapers, and smoothly dims window lights while structures hold during under-occupancy Decay Lag. Control bridges, bridge width, harbor docks & cargo boats, build lag, decay lag, congestion, and historical pace (`1.0×` to `⅛×`).
3. **Pendulum** — A cart-pole inverted pendulum on a sunlit oak-and-brass workbench with RK4 nonlinear dynamics, Åström–Furuta Lyapunov energy-shaping swing-up, upright LQR stabilization, feedback delay (**Control Lag**), click-and-drag repositioning of the brass pendulum head, and an **`Angle` | `Energy`** 2D trace toggle.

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
