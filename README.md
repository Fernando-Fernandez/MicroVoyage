# MicroVoyage

A dependency-free browser game prototype about piloting a microscopic endovascular craft through the bloodstream to treat a cerebral aneurysm.

See [SPECIFICATION.md](SPECIFICATION.md) for the complete gameplay, presentation, balancing, technical, and acceptance requirements.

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
- **Steering:** line obstacles up vertically above the craft; the top 30% is restricted
- **Click / Space:** launch an ablation wave straight upward
- **X:** ultrasonic pulse
- **F:** deploy the flow-diverting stent at the aneurysm

Normal blood cells are hazards, not enemies. Damaging healthy cells or vessel walls costs points and vessel integrity.

Pathological targets move against the flow more slowly than healthy cells. Homing viral particles can adjust their course toward the craft, but their limited turn rate leaves room to evade them.

The craft carries momentum through vessel bends: curves push it toward their outside edge, requiring a small amount of counter-steering.

Physical impacts shove the craft away from obstacles. Weapon waves impart equal momentum to every target, pushing them across the vessel and backward into depth. Clots, emboli, and plaque survive multiple hits because of durability rather than knockback resistance.

Top-lane pathological targets pause briefly before rushing past. Healthy red cells, white cells, and platelets keep their continuous flow speed, as does all bottom-lane traffic.
