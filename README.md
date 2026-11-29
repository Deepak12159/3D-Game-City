# Turbo Whack City

A 3D low-poly arcade driving game built with **Three.js**, **cannon-es**, and **Vite**.

## Features
- **Arcade Car Physics**: `cannon-es` raycast vehicle with drifting (`Space` handbrake), turbo boost (`Shift`), smooth chase cam, and hood view (`C`).
- **Low-Poly Open City**: Instanced buildings, roads, crosswalks, sidewalks, trees, street lights, perimeter boundaries, and a dynamic Day/Sunset/Night cycle.
- **Ragdoll Pedestrians**: AI pedestrians walk sidewalks, cross streets, and flee from your car. Hit them to trigger multi-body ragdoll physics, `"WHACK!"` popups, camera shake, dust/smoke particles, and brief slow-motion on high-speed impacts.
- **Scoring & Audio**: Speed-scaled points, 5-second combo multiplier chain, 2-minute round timer, HUD speedometer, and procedural Web Audio synthesizer (engine pitch, tire screech, cartoon impacts).

## Run Instructions
```bash
npm install
npm run dev
```
Then open the local URL printed by Vite (default `http://localhost:5173`) in your browser.

## Controls
- **W / A / S / D** or **Arrow Keys**: Drive & steer
- **Space**: Handbrake / Drift
- **Shift**: Turbo Boost
- **C**: Toggle Chase / Hood camera
- **R**: Reset car upright
- **M**: Mute / Unmute sound
