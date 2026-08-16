# MicroVoyage

A dependency-free browser game prototype about piloting a microscopic endovascular craft through the bloodstream to treat a cerebral aneurysm.

## Run

Open `index.html` directly, or serve the folder with any static server:

```sh
python3 -m http.server 4173
```

Then open `http://localhost:4173`.

## Controls

- **WASD / arrow keys:** steer
- **Q / E:** bank
- **Shift:** boost with the blood flow
- **Control:** decelerate
- **Steering:** line obstacles up vertically above the craft
- **Click / Space:** launch an ablation wave straight upward
- **X:** ultrasonic pulse
- **F:** deploy the flow-diverting stent at the aneurysm

Normal blood cells are hazards, not enemies. Damaging healthy cells or vessel walls costs points and vessel integrity.

Pathological targets move against the flow more slowly than healthy cells. Homing viral particles can adjust their course toward the craft, but their limited turn rate leaves room to evade them.
