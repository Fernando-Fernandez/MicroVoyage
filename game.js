(function () {
  "use strict";

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const ui = Object.fromEntries([
    "startScreen", "startButton", "endScreen", "restartButton", "audioButton",
    "integrityValue", "integrityBar", "scoreValue", "speedValue", "depthValue",
    "routeBar", "routeMarker", "distanceValue", "targetPanel", "targetName",
    "targetHint", "targetRange", "reticle", "damageVignette", "toast",
    "objectiveText", "objectiveSub", "endKicker", "endTitle", "endCopy",
    "endScore", "endIntegrity", "endThreats"
  ].map(id => [id, document.getElementById(id)]));

  const TAU = Math.PI * 2;
  const SHIP_DAMAGE_MULTIPLIER = 2;
  const keys = new Set();
  let W = 0, H = 0, DPR = 1, last = 0, audio = null, muted = false;
  let game;

  const TYPES = {
    rbc: { label: "ERYTHROCYTE", healthy: true, penalty: -10, color: "#df4540", radius: .09 },
    wbc: { label: "LEUKOCYTE", healthy: true, penalty: -35, color: "#e8d7c9", radius: .14 },
    platelet: { label: "PLATELET", healthy: true, penalty: -15, color: "#e6a573", radius: .045 },
    clot: { label: "PATHOLOGICAL THROMBUS", score: 100, hp: 2, color: "#8e331f", radius: .18 },
    embolus: { label: "FAT EMBOLUS", score: 250, hp: 3, color: "#e4bd65", radius: .15 },
    fibrin: { label: "FIBRIN OBSTRUCTION", score: 75, hp: 1, color: "#e7c5a2", radius: .24 },
    plaque: { label: "VESSEL PLAQUE", healthy: false, score: 40, hp: 3, color: "#d79a58", radius: .25 },
    virus: { label: "VIRAL PARTICLE", healthy: false, score: 175, hp: 1, color: "#d86df2", radius: .105 }
  };

  class Sound {
    constructor() { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); }
    tone(freq, duration, type = "sine", gain = .025, slide = 0) {
      if (muted) return;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, this.ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), this.ctx.currentTime + duration);
      g.gain.setValueAtTime(gain, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(.0001, this.ctx.currentTime + duration);
      o.connect(g).connect(this.ctx.destination); o.start(); o.stop(this.ctx.currentTime + duration);
    }
    alarm() {
      if (muted) return;
      [0, .11, .22].forEach((delay, i) => {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        const start = this.ctx.currentTime + delay;
        o.type = "square";
        o.frequency.setValueAtTime(i % 2 ? 610 : 820, start);
        o.frequency.exponentialRampToValueAtTime(i % 2 ? 470 : 640, start + .095);
        g.gain.setValueAtTime(.0001, start);
        g.gain.exponentialRampToValueAtTime(.038, start + .012);
        g.gain.exponentialRampToValueAtTime(.0001, start + .105);
        o.connect(g).connect(this.ctx.destination); o.start(start); o.stop(start + .11);
      });
    }
  }

  function reset() {
    game = {
      running: false, ended: false, time: 0, distance: 0, routeLength: 1480,
      integrity: 100, score: 0, threats: 0, speed: .48,
      player: { x: 0, y: .18, vx: 0, vy: 0, bank: 0, inertiaX: 0, inertiaY: 0 },
      entities: [], particles: [], shots: [], shipImpacts: [], deathFragments: [], rings: [], spawnClock: 0,
      shake: 0, flash: 0, toastTimer: 0, branch: null, deviceWindow: false,
      aneurysm: false, deployed: false, pulseCooldown: 0, laserCooldown: 0,
      dying: false, deathTimer: 0, deathDuration: 1.75
    };
    for (let i = 0; i < 22; i++) game.rings.push({ z: i / 22, seed: Math.random() * 30 });
    // Keep the first seconds readable while the pilot learns the flow.
    for (let i = 0; i < 22; i++) spawnEntity(Math.random() < .82 ? "rbc" : "platelet", .45 + Math.random() * .55);
    updateHUD();
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }

  function curveAt(z) {
    const distance = game ? game.distance : 0;
    // Sample the route ahead relative to the craft. This keeps the ship centered while
    // the vanishing point continually sweeps through new bends and counter-bends.
    const ahead = distance + z * 330;
    const pathX = d => Math.sin(d * .0061) * .20 + Math.sin(d * .0137 + 1.4) * .065;
    const pathY = d => Math.sin(d * .0047 + 2.1) * .15 + Math.sin(d * .0113 + .2) * .052;
    const entrance = Math.min(1, .46 + distance / 260);
    return {
      x: (pathX(ahead) - pathX(distance)) * W * .62 * entrance,
      y: (pathY(ahead) - pathY(distance)) * H * .58 * entrance
    };
  }

  function project(x, y, z) {
    const p = Math.pow(Math.max(0, Math.min(1, 1 - z)), 1.7);
    const c = curveAt(z);
    const radius = Math.min(W, H) * (.07 + p * .62);
    return { x: W / 2 + c.x + x * radius, y: H / 2 + c.y + y * radius, scale: .08 + p * 1.35, radius, p };
  }

  function randomInVessel(edge = .78) {
    const a = Math.random() * TAU, r = Math.sqrt(Math.random()) * edge;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  }

  function spawnEntity(type, z = 1.05, forced) {
    const p = forced || randomInVessel(type === "plaque" ? .9 : .78);
    const info = TYPES[type];
    game.entities.push({
      type, x: p.x, y: p.y, z, radius: info.radius * (.75 + Math.random() * .5),
      rot: Math.random() * TAU, spin: (Math.random() - .5) * 2, hp: info.hp || 1,
      wobble: Math.random() * TAU, hit: 0, dead: false, kickX: 0, kickY: 0, kickZ: 0,
      entrySide: p.y < 0 ? "top" : "bottom", motionPhase: "normal"
    });
  }

  function spawnWave() {
    const d = game.distance;
    const roll = Math.random();
    if (roll < .53) spawnEntity("rbc");
    else if (roll < .64) spawnEntity("platelet");
    else if (roll < .69) spawnEntity("wbc");
    else if (roll < .77 && d > 180) spawnEntity("fibrin");
    else if (roll < .85 && d > 300) spawnEntity("clot");
    else if (roll < .91 && d > 520) spawnEntity("embolus");
    else if (roll < .97 && d > 250) spawnEntity("virus");
    else if (d > 400) spawnEntity("plaque", 1.05, { x: (Math.random() < .5 ? -1 : 1) * .72, y: (Math.random() - .5) * .65 });
    else spawnEntity("rbc");
  }

  function notify(title, sub, bad = false) {
    ui.toast.querySelector("strong").textContent = title;
    ui.toast.querySelector("strong").style.color = bad ? "#ff7168" : "#ffca80";
    ui.toast.querySelector("span").textContent = sub;
    ui.toast.classList.add("show");
    game.toastTimer = 1.7;
  }

  function damage(amount, text) {
    if (game.dying) return;
    amount *= SHIP_DAMAGE_MULTIPLIER;
    game.integrity = Math.max(0, game.integrity - amount);
    game.shake = Math.max(game.shake, amount * .5);
    game.flash = .55;
    if (text) notify("INTEGRITY WARNING", text, true);
    sound(82, .22, "sawtooth", .045, -20);
    if (game.integrity <= 0) beginDisintegration();
  }

  function sound(...args) { if (audio) audio.tone(...args); }

  function beginDisintegration() {
    if (game.dying) return;
    game.dying = true; game.deathTimer = game.deathDuration; game.integrity = 0;
    game.shake = 18; game.flash = .8; game.shots.length = 0;
    const ship = project(game.player.x, game.player.y, 0);
    for (let i = 0; i < 52; i++) {
      const a = Math.random() * TAU, speed = 35 + Math.random() * 150;
      game.deathFragments.push({
        x: ship.x + (Math.random() - .5) * 28, y: ship.y + (Math.random() - .5) * 35,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 18,
        rotation: Math.random() * TAU, spin: (Math.random() - .5) * 12,
        size: 2 + Math.random() * 7, delay: Math.random() * .42,
        life: .8 + Math.random() * .8, max: 1.6,
        color: Math.random() < .58 ? "#8fffe2" : Math.random() < .6 ? "#d9eee7" : "#ff9b74"
      });
    }
    notify("CATHETER FAILURE", "STRUCTURAL DISINTEGRATION DETECTED", true);
    sound(250, 1.2, "sawtooth", .055, -190);
  }

  function updateDisintegration(dt) {
    game.deathTimer -= dt;
    game.speed += (.1 - game.speed) * dt * 2.4;
    for (const fragment of game.deathFragments) {
      fragment.delay -= dt;
      if (fragment.delay > 0) continue;
      fragment.life -= dt; fragment.x += fragment.vx * dt; fragment.y += fragment.vy * dt;
      fragment.vx *= Math.pow(.3, dt); fragment.vy = fragment.vy * Math.pow(.38, dt) + 22 * dt;
      fragment.rotation += fragment.spin * dt;
    }
    game.deathFragments = game.deathFragments.filter(fragment => fragment.life > 0);
    if (game.deathTimer <= 0) endGame(false, "MICROVESSEL LOST", "Catheter integrity failed before reaching the target.");
  }

  function fireLaser() {
    if (!game.running || game.dying || game.laserCooldown > 0) return;
    game.laserCooldown = .16;
    launchWave(false);
    sound(440, .09, "sawtooth", .025, 420);
  }

  function ultrasonicPulse() {
    if (!game.running || game.dying || game.pulseCooldown > 0) return;
    game.pulseCooldown = 2.5;
    launchWave(true);
    sound(110, .45, "sine", .045, 260);
  }

  function launchWave(pulse) {
    const ship = project(game.player.x, game.player.y, 0);
    const direction = -1;
    const targetY = H * .08;
    const speed = pulse ? 260 : 360;
    const totalDistance = Math.max(1, Math.abs(targetY - ship.y));
    const lifetime = totalDistance / speed + .12;
    game.shots.push({
      x: ship.x, y: ship.y, originY: ship.y, direction, targetY,
      totalDistance, speed, pulse, life: lifetime, max: lifetime, hits: new Set()
    });
  }

  function strikeEntity(e, power, impulse) {
    const info = TYPES[e.type];
    if (impulse) {
      const force = impulse.pulse ? .72 : .5;
      e.kickY += impulse.direction * force;
      e.kickX += (Math.random() - .5) * force * .48;
      // Positive Z sends the target back up-vessel, visibly shrinking it into depth.
      e.z = Math.min(1.06, e.z + (impulse.pulse ? .085 : .055));
      e.kickZ += impulse.pulse ? .46 : .32;
      e.spin += (Math.random() - .5) * force * 9;
    }
    e.hit = .18; e.hp -= power;
    burst(e, info.color, 8);
    if (e.hp <= 0) {
      e.dead = true;
      if (info.healthy) {
        game.score += info.penalty;
        damage(e.type === "wbc" ? 4 : 1.2, `${info.label} DAMAGED  ${info.penalty}`);
      } else {
        game.score += info.score; game.threats++;
        notify(`+${info.score}  THREAT CLEARED`, info.label);
        sound(180, .16, "triangle", .04, 200);
      }
    }
  }

  function burst(e, color, count) {
    for (let i = 0; i < count; i++) game.particles.push({
      x: e.x, y: e.y, z: e.z, vx: (Math.random() - .5) * .5, vy: (Math.random() - .5) * .5,
      life: .5 + Math.random() * .4, color, size: 1 + Math.random() * 3
    });
  }

  function shipCollisionEffect(e) {
    const contact = project(e.x, e.y, Math.max(0, e.z));
    game.shipImpacts.push({
      x: contact.x, y: contact.y, life: .68, max: .68,
      angle: Math.atan2(contact.y - H / 2, contact.x - W / 2),
      color: TYPES[e.type].healthy ? "#ff8a75" : "#ffcb76"
    });
    if (audio) audio.alarm();
  }

  function deploy() {
    if (!game.running || game.dying) return;
    if (game.deviceWindow) {
      game.deployed = true; game.score += 500; game.threats++;
      notify("DEVICE DEPLOYED  +500", "FLOW-DIVERTING STENT EXPANDED");
      sound(230, .55, "sine", .05, 440);
      setTimeout(() => endGame(true), 1600);
    } else notify("NO DEPLOYMENT TARGET", "CONTINUE TO THE ANEURYSM", true);
  }

  function update(dt) {
    if (!game || !game.running) return;
    game.time += dt;
    game.laserCooldown -= dt; game.pulseCooldown -= dt; game.toastTimer -= dt;
    game.flash = Math.max(0, game.flash - dt * 2.8); game.shake *= Math.pow(.05, dt);
    if (game.toastTimer <= 0) ui.toast.classList.remove("show");
    if (game.dying) {
      updateDisintegration(dt); updateHUD(); return;
    }

    const p = game.player;
    const steer = 2.35, damping = Math.pow(.06, dt);
    const left = keys.has("a") || keys.has("arrowleft"), right = keys.has("d") || keys.has("arrowright");
    const up = keys.has("w") || keys.has("arrowup"), down = keys.has("s") || keys.has("arrowdown");
    if (left) p.vx -= steer * dt; if (right) p.vx += steer * dt;
    if (up) p.vy -= steer * dt; if (down) p.vy += steer * dt;

    // Centrifugal drift: the route ahead pushes the free-moving craft toward the
    // outside of the bend. The force is smoothed so direction changes carry momentum.
    const upcomingCurve = curveAt(.68);
    const targetInertiaX = -(upcomingCurve.x / Math.max(1, W)) * 2.8;
    const targetInertiaY = -(upcomingCurve.y / Math.max(1, H)) * 2.45;
    const inertiaBlend = Math.min(1, dt * 2.4);
    p.inertiaX += (targetInertiaX - p.inertiaX) * inertiaBlend;
    p.inertiaY += (targetInertiaY - p.inertiaY) * inertiaBlend;
    p.vx += p.inertiaX * dt; p.vy += p.inertiaY * dt;
    p.vx *= damping; p.vy *= damping; p.x += p.vx * dt; p.y += p.vy * dt;
    const edge = Math.hypot(p.x, p.y);
    if (edge > .76) { p.x *= .76 / edge; p.y *= .76 / edge; damage(dt * 8, null); }
    const shipScreen = project(p.x, p.y, 0);
    const topBoundary = H * .3;
    if (shipScreen.y < topBoundary) {
      p.y += (topBoundary - shipScreen.y) / Math.max(1, shipScreen.radius);
      p.vy = Math.max(0, p.vy);
      const constrainedEdge = Math.hypot(p.x, p.y);
      if (constrainedEdge > .76) { p.x *= .76 / constrainedEdge; p.y *= .76 / constrainedEdge; }
    }
    const lowerShipScreen = project(p.x, p.y, 0);
    const bottomBoundary = H * .86;
    if (lowerShipScreen.y > bottomBoundary) {
      p.y -= (lowerShipScreen.y - bottomBoundary) / Math.max(1, lowerShipScreen.radius);
      p.vy = Math.min(0, p.vy);
    }
    const manualBank = (keys.has("q") ? -1 : 0) + (keys.has("e") ? 1 : 0);
    p.bank += ((manualBank * .5 - p.vx * .55 + p.inertiaX * .46) - p.bank) * Math.min(1, dt * 5);

    const targetSpeed = keys.has("shift") ? .76 : keys.has("control") ? .24 : .48;
    game.speed += (targetSpeed - game.speed) * dt * 3;
    if (!game.deviceWindow) game.distance += game.speed * dt * 45;

    game.spawnClock -= dt;
    if (game.spawnClock <= 0 && !game.deviceWindow) { spawnWave(); game.spawnClock = .24 + Math.random() * .34; }

    if (game.distance > 710 && game.distance < 730 && !game.branch) {
      game.branch = { time: 3.8 };
      notify("BIFURCATION AHEAD", "FOLLOW THE ILLUMINATED CEREBRAL ROUTE");
    }
    if (game.branch) { game.branch.time -= dt; if (game.branch.time < 0) game.branch = null; }

    if (game.distance >= game.routeLength && !game.aneurysm) {
      game.aneurysm = true; game.deviceWindow = true; game.speed = .12;
      ui.objectiveText.textContent = "Deploy flow-diverting stent";
      ui.objectiveSub.textContent = "Target acquired · Press F to deploy";
      notify("ANEURYSM SITE REACHED", "PRESS F TO DEPLOY FLOW DIVERTER");
    }

    for (const e of game.entities) {
      let travelFactor = TYPES[e.type].healthy ? (e.type === "rbc" ? .92 : 1) : (e.type === "plaque" ? .48 : .64);
      e.motionPhase = "normal";
      if (e.entrySide === "top" && !TYPES[e.type].healthy && e.z <= .56) {
        if (e.z > .24) {
          travelFactor *= .17;
          e.motionPhase = "hold";
        } else {
          travelFactor *= 2.75;
          e.motionPhase = "rush";
        }
      }
      e.z -= game.speed * dt * travelFactor;
      e.z += e.kickZ * dt;
      e.rot += e.spin * dt; e.wobble += dt * 2;
      e.x += Math.sin(e.wobble) * dt * .012 + e.kickX * dt;
      e.y += e.kickY * dt;
      const kickDamping = Math.pow(.14, dt);
      e.kickX *= kickDamping; e.kickY *= kickDamping; e.kickZ *= kickDamping;
      if (e.type === "virus" && e.z < .88) {
        const dx = p.x - e.x, dy = p.y - e.y;
        const homing = .2 + (1 - e.z) * .34;
        e.x += Math.max(-.5, Math.min(.5, dx)) * homing * dt;
        e.y += Math.max(-.5, Math.min(.5, dy)) * homing * dt;
      }
      // The craft's repulsion field parts most healthy cells without making them harmless.
      if (e.z < .24 && TYPES[e.type].healthy) {
        const rx = e.x - p.x, ry = e.y - p.y, rd = Math.hypot(rx, ry);
        if (rd > .001 && rd < .25) {
          const repel = (1 - rd / .25) * dt * .42;
          e.x += rx / rd * repel; e.y += ry / rd * repel;
        }
      }
      e.hit = Math.max(0, e.hit - dt);
      if (e.z < .075 && !e.dead) {
        const dist = Math.hypot(e.x - p.x, e.y - p.y);
        if (dist < e.radius + .085) {
          let pushX = p.x - e.x, pushY = p.y - e.y;
          const pushLength = Math.hypot(pushX, pushY) || 1;
          pushX /= pushLength; pushY /= pushLength;
          const impactForce = TYPES[e.type].healthy ? .52 : .78;
          p.vx += pushX * impactForce; p.vy += pushY * impactForce;
          p.x += pushX * .025; p.y += pushY * .025;
          shipCollisionEffect(e);
          e.dead = true;
          if (e.type === "rbc" || e.type === "platelet") damage(1.2, `${TYPES[e.type].label} IMPACT`);
          else if (e.type === "wbc") damage(6, "LEUKOCYTE IMPACT");
          else damage(e.type === "plaque" ? 18 : 11, `${TYPES[e.type].label} COLLISION`);
        }
      }
    }
    game.entities = game.entities.filter(e => e.z > -.1 && (!e.dead || e.z > .02));
    for (const s of game.shots) {
      const previousY = s.y;
      s.y += s.direction * s.speed * dt;
      s.life -= dt;
      const progress = Math.min(1, Math.abs(s.y - s.originY) / s.totalDistance);
      const waveWidth = (s.pulse ? 27 : 13) * (1 - progress * .58);
      const minY = Math.min(previousY, s.y), maxY = Math.max(previousY, s.y);
      const crossed = game.entities.filter(e => {
        if (e.dead || s.hits.has(e) || e.z <= 0 || e.z >= 1) return false;
        const visible = project(e.x, e.y, e.z);
        const visibleRadius = Math.max(3, e.radius * visible.radius * 1.22);
        return visible.y + visibleRadius >= minY && visible.y - visibleRadius <= maxY
          && Math.abs(visible.x - s.x) <= visibleRadius + waveWidth;
      });
      for (const e of crossed) {
        s.hits.add(e); strikeEntity(e, 1, { direction: s.direction, pulse: s.pulse });
        if (!s.pulse) { s.life = 0; break; }
      }
      const reachedTarget = s.direction < 0 ? s.y <= s.targetY : s.y >= s.targetY;
      if (reachedTarget) s.life = 0;
    }
    game.shots = game.shots.filter(s => s.life > 0);
    for (const q of game.particles) { q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z -= game.speed * dt; }
    game.particles = game.particles.filter(q => q.life > 0 && q.z > 0);
    for (const impact of game.shipImpacts) impact.life -= dt;
    game.shipImpacts = game.shipImpacts.filter(impact => impact.life > 0);
    updateHUD();
  }

  function updateHUD() {
    if (!game) return;
    ui.integrityValue.textContent = `${Math.ceil(game.integrity)}%`;
    ui.integrityBar.style.width = `${game.integrity}%`;
    ui.integrityBar.style.background = game.integrity < 35 ? "#ff7168" : "#57edcf";
    ui.scoreValue.textContent = Math.max(0, game.score).toString().padStart(6, "0");
    ui.speedValue.textContent = (game.speed * 3.25).toFixed(1);
    ui.depthValue.textContent = Math.floor(game.distance).toLocaleString();
    const prog = Math.min(100, game.distance / game.routeLength * 100);
    ui.routeBar.style.width = `${prog}%`; ui.routeMarker.style.left = `${prog}%`;
    ui.distanceValue.textContent = `${Math.max(0, Math.ceil(game.routeLength - game.distance)).toLocaleString()} MM`;
    ui.damageVignette.style.opacity = game.flash;

    const shipScreen = project(game.player.x, game.player.y, 0);
    ui.reticle.style.left = `${shipScreen.x}px`;
    ui.reticle.style.top = `${Math.max(H * .12, shipScreen.y - 110)}px`;
    const pathEndY = H * .08;
    const pathMinY = Math.min(shipScreen.y, pathEndY), pathMaxY = Math.max(shipScreen.y, pathEndY);
    const target = game.entities.filter(e => !e.dead && !TYPES[e.type].healthy && e.z < .75 && e.z > .1)
      .map(e => {
        const visible = project(e.x, e.y, e.z);
        const radius = Math.max(3, e.radius * visible.radius * 1.22);
        return { e, visible, radius };
      })
      .filter(v => v.visible.y + v.radius >= pathMinY && v.visible.y - v.radius <= pathMaxY
        && Math.abs(v.visible.x - shipScreen.x) <= v.radius + 13)
      .sort((a,b) => Math.abs(a.visible.y - shipScreen.y) - Math.abs(b.visible.y - shipScreen.y))[0];
    if (game.deviceWindow) {
      ui.targetPanel.classList.add("locked"); ui.targetName.textContent = "CEREBRAL ANEURYSM";
      ui.targetHint.textContent = "DEPLOYMENT WINDOW OPEN"; ui.targetRange.textContent = "12 MM";
    } else if (target) {
      ui.targetPanel.classList.add("locked"); ui.targetName.textContent = TYPES[target.e.type].label;
      ui.targetHint.textContent = target.e.hp > 1 ? `${target.e.hp} IMPACTS REQUIRED` : "ABLATION AUTHORIZED";
      ui.targetRange.textContent = `${Math.ceil(target.e.z * 220)} MM`;
    } else {
      ui.targetPanel.classList.remove("locked"); ui.targetName.textContent = "NO TARGET";
      ui.targetHint.textContent = "PATH CLEAR"; ui.targetRange.textContent = "—";
    }
  }

  function draw() {
    ctx.save();
    const sx = game ? (Math.random() - .5) * game.shake : 0, sy = game ? (Math.random() - .5) * game.shake : 0;
    ctx.translate(sx, sy);
    drawBackground();
    if (game) {
      drawTunnel(); drawEntities(); drawParticles(); drawShots(); drawShipImpacts(); drawSub(); drawDeathFragments();
      if (game.deviceWindow) drawAneurysm();
    }
    ctx.restore();
  }

  function drawBackground() {
    const grad = ctx.createRadialGradient(W*.5,H*.48,0,W*.5,H*.5,Math.max(W,H)*.7);
    grad.addColorStop(0,"#32100f"); grad.addColorStop(.42,"#1c0909"); grad.addColorStop(1,"#080707");
    ctx.fillStyle = grad; ctx.fillRect(0,0,W,H);
  }

  function drawTunnel() {
    const tissueOffset = game.distance * .0155 + game.time * .08;
    const sorted = game.rings.map(r => {
      const rawDepth = r.z - tissueOffset;
      return { ...r, drawZ: ((rawDepth % 1) + 1) % 1 };
    })
      .sort((a,b) => b.drawZ - a.drawZ);

    // Broad, overlapping irregular folds make the wall read as soft tissue rather
    // than a transparent navigational grid.
    for (const ring of sorted) {
      const p = project(0, 0, ring.drawZ);
      const thickness = 2.5 + p.p * Math.min(W,H) * .115;
      traceVesselRing(p, ring.seed, ring.drawZ);
      ctx.strokeStyle = `rgba(89, 19, 23, ${.76 + p.p * .18})`;
      ctx.lineWidth = thickness;
      ctx.stroke();

      traceVesselRing(p, ring.seed + .4, ring.drawZ);
      ctx.strokeStyle = `rgba(224, 75, 68, ${.18 + p.p * .18})`;
      ctx.lineWidth = Math.max(1, thickness * .12);
      ctx.stroke();

      // Occasional raised endothelial pads break up the circular silhouette.
      if (ring.seed % 1 > .32) {
        const a = ring.seed * 2.17;
        const ripple = 1 + Math.sin(a * 3 + ring.seed) * .055 + Math.sin(a * 7 - ring.seed) * .025;
        const px = p.x + Math.cos(a) * p.radius * ripple;
        const py = p.y + Math.sin(a) * p.radius * .77 * ripple;
        ctx.save(); ctx.translate(px, py); ctx.rotate(a + Math.PI / 2);
        ctx.fillStyle = `rgba(181, 55, 52, ${.16 + p.p * .28})`;
        ctx.beginPath(); ctx.ellipse(0, 0, thickness * .36, thickness * .12, 0, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }

    if (game.branch) drawBranch();
  }

  function traceVesselRing(p, seed, z) {
    ctx.beginPath();
    const breathing = Math.sin(game.time * 2.2 + seed) * .014 * (1 - z);
    for (let i = 0; i <= 64; i++) {
      const a = i / 64 * TAU;
      const irregular = 1 + breathing
        + Math.sin(a * 3 + seed) * .047
        + Math.sin(a * 7 - seed * 1.7) * .022
        + Math.sin(a * 11 + seed * .6) * .011;
      const x = p.x + Math.cos(a) * p.radius * irregular;
      const y = p.y + Math.sin(a) * p.radius * .77 * irregular;
      i ? ctx.lineTo(x,y) : ctx.moveTo(x,y);
    }
    ctx.closePath();
  }

  function drawBranch() {
    const t = Math.max(0, game.branch.time / 3.8), p = project(0,0,.82 - (1-t)*.45);
    const size = p.radius * .38;
    ctx.save(); ctx.globalAlpha = Math.min(1, game.branch.time);
    for (const side of [-1,1]) {
      ctx.beginPath(); ctx.ellipse(p.x + side*size*.65,p.y,size,size*.72,side*.3,0,TAU);
      ctx.strokeStyle = side === 1 ? "rgba(88,255,204,.7)" : "rgba(218,79,69,.45)";
      ctx.lineWidth=5; ctx.stroke();
    }
    ctx.fillStyle="#9fffe0"; ctx.font="9px DM Mono"; ctx.textAlign="center";
    ctx.fillText("CEREBRAL ROUTE  →",p.x+size,p.y-size);
    ctx.restore();
  }

  function drawEntities() {
    const ents = [...game.entities].filter(e=>e.z>0 && !e.dead).sort((a,b)=>b.z-a.z);
    for (const e of ents) {
      const p=project(e.x,e.y,e.z), size=Math.max(1,e.radius*p.radius*1.22);
      ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(e.rot); ctx.globalAlpha=Math.min(1,(1-e.z)*5);
      if (e.hit) { ctx.shadowBlur=18; ctx.shadowColor="#fff"; }
      if (e.type==="rbc") drawRBC(size);
      else if (e.type==="platelet") drawPlatelet(size);
      else if (e.type==="wbc") drawWBC(size);
      else if (e.type==="fibrin") drawFibrin(size,e.wobble);
      else if (e.type==="clot") drawClot(size,false);
      else if (e.type==="embolus") drawClot(size,true);
      else if (e.type==="virus") drawVirus(size,e.wobble);
      else drawPlaque(size);
      if (e.motionPhase === "rush") {
        ctx.strokeStyle="rgba(255,116,92,.48)";ctx.lineWidth=Math.max(1,2*p.scale);
        for(let j=-1;j<=1;j++){ctx.beginPath();ctx.moveTo(j*size*.45,size*.8);ctx.lineTo(j*size*.55,size*1.9);ctx.stroke();}
      }
      ctx.restore();
    }
  }

  function drawRBC(s) {
    ctx.scale(1,.58); const g=ctx.createRadialGradient(-s*.2,-s*.2,s*.05,0,0,s);
    g.addColorStop(0,"#f7796b"); g.addColorStop(.48,"#b52c29"); g.addColorStop(.72,"#6f1718"); g.addColorStop(1,"#d43e37");
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(0,0,s,0,TAU); ctx.fill();
    ctx.fillStyle="rgba(65,4,7,.55)"; ctx.beginPath(); ctx.ellipse(0,0,s*.42,s*.32,0,0,TAU); ctx.fill();
  }
  function drawPlatelet(s) { ctx.fillStyle="#e8a874"; ctx.beginPath(); for(let i=0;i<8;i++){const a=i/8*TAU,r=s*(i%2?.65:1);ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);}ctx.closePath();ctx.fill(); }
  function drawWBC(s) { const g=ctx.createRadialGradient(-s*.3,-s*.3,0,0,0,s);g.addColorStop(0,"#fff5df");g.addColorStop(1,"#9e968a");ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,s,0,TAU);ctx.fill();ctx.fillStyle="rgba(95,54,102,.55)";for(let i=0;i<4;i++){ctx.beginPath();ctx.arc(Math.cos(i*1.8)*s*.3,Math.sin(i*1.8)*s*.28,s*.22,0,TAU);ctx.fill();} }
  function drawFibrin(s,w) { ctx.strokeStyle="#e6c3a4";ctx.lineWidth=Math.max(1,s*.07);ctx.shadowColor="#ffae75";ctx.shadowBlur=6;for(let i=0;i<7;i++){ctx.beginPath();for(let j=0;j<5;j++){const x=-s+j*s*.5,y=Math.sin(j*2+i+w)*s*.34+(i-3)*s*.18;j?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.stroke();} }
  function drawClot(s,fat) { ctx.fillStyle=fat?"#e5bd66":"#8d291f";ctx.strokeStyle=fat?"#fff0a7":"#e96b52";ctx.lineWidth=Math.max(1,s*.05);ctx.beginPath();for(let i=0;i<14;i++){const a=i/14*TAU,r=s*(.7+Math.sin(i*3.7)*.22);ctx.lineTo(Math.cos(a)*r,Math.sin(a)*r);}ctx.closePath();ctx.fill();ctx.stroke();ctx.fillStyle=fat?"rgba(255,250,189,.5)":"rgba(45,2,3,.5)";for(let i=0;i<5;i++){ctx.beginPath();ctx.arc(Math.cos(i*2.4)*s*.35,Math.sin(i*1.8)*s*.35,s*.1,0,TAU);ctx.fill();} }
  function drawPlaque(s) { ctx.fillStyle="#d18d4d";ctx.beginPath();ctx.ellipse(0,0,s*1.4,s*.55,0,0,TAU);ctx.fill();ctx.fillStyle="#f0be77";ctx.beginPath();ctx.ellipse(-s*.25,-s*.1,s*.5,s*.16,0,0,TAU);ctx.fill(); }
  function drawVirus(s,w) {
    ctx.strokeStyle="#eaa0ff";ctx.fillStyle="#cb5fe8";ctx.lineWidth=Math.max(1,s*.065);
    for(let i=0;i<11;i++){
      const a=i/11*TAU+w*.08,r1=s*.72,r2=s*1.18;
      ctx.beginPath();ctx.moveTo(Math.cos(a)*r1,Math.sin(a)*r1);ctx.lineTo(Math.cos(a)*r2,Math.sin(a)*r2);ctx.stroke();
      ctx.beginPath();ctx.arc(Math.cos(a)*r2,Math.sin(a)*r2,s*.095,0,TAU);ctx.fill();
    }
    const g=ctx.createRadialGradient(-s*.24,-s*.25,0,0,0,s);g.addColorStop(0,"#f5b4ff");g.addColorStop(.48,"#a339c3");g.addColorStop(1,"#48185f");
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,s*.76,0,TAU);ctx.fill();
    ctx.fillStyle="rgba(255,210,255,.34)";for(let i=0;i<5;i++){const a=i*2.1+w*.03;ctx.beginPath();ctx.arc(Math.cos(a)*s*.38,Math.sin(a)*s*.35,s*.09,0,TAU);ctx.fill();}
  }

  function drawParticles() { for(const q of game.particles){const p=project(q.x,q.y,q.z);ctx.globalAlpha=Math.max(0,q.life);ctx.fillStyle=q.color;ctx.beginPath();ctx.arc(p.x,p.y,q.size*p.scale,0,TAU);ctx.fill();}ctx.globalAlpha=1; }
  function drawShots() {
    for(const s of game.shots){
      drawWavefront(s);
    }
  }

  function drawShipImpacts() {
    for (const impact of game.shipImpacts) {
      const progress = 1 - impact.life / impact.max;
      const alpha = Math.max(0, 1 - progress);
      ctx.save(); ctx.translate(impact.x, impact.y); ctx.rotate(impact.angle);
      ctx.globalAlpha = alpha; ctx.strokeStyle = impact.color; ctx.shadowColor = impact.color; ctx.shadowBlur = 16;
      ctx.lineWidth = 3 - progress * 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 8 + progress * 44, 0, TAU); ctx.stroke();
      ctx.globalAlpha = alpha * .65; ctx.beginPath(); ctx.arc(0, 0, 4 + progress * 66, -.8, .8); ctx.stroke();
      ctx.fillStyle = impact.color; ctx.globalAlpha = alpha;
      for (let i = 0; i < 9; i++) {
        const a = i / 9 * TAU, distance = 8 + progress * (26 + (i % 3) * 7);
        ctx.beginPath(); ctx.arc(Math.cos(a) * distance, Math.sin(a) * distance, 2.4 - progress * 1.4, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawWavefront(s) {
    ctx.save(); ctx.translate(s.x, s.y);
    if (s.direction > 0) ctx.rotate(Math.PI);
    ctx.strokeStyle = s.pulse ? "rgba(91, 232, 255, .92)" : "rgba(157, 255, 230, .96)";
    ctx.fillStyle = s.pulse ? "#b9f7ff" : "#edfff9";
    ctx.shadowColor = s.pulse ? "#42dff5" : "#6effdc"; ctx.shadowBlur = 14;
    ctx.lineCap = "round";
    const progress = Math.min(1, Math.abs(s.y - s.originY) / s.totalDistance);
    const distanceScale = 1 - progress * .62;
    const scale = (s.pulse ? 1.45 : 1) * distanceScale;
    for (let i = 1; i <= 3; i++) {
      const radius = i * 8 * scale;
      ctx.globalAlpha = 1 - i * .18;
      ctx.lineWidth = (s.pulse ? 3.2 : 2.8) * (.7 + distanceScale * .3);
      ctx.beginPath();
      ctx.arc(0, 4, radius, Math.PI * 1.18, Math.PI * 1.82);
      ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(0, 0, (s.pulse ? 3.2 : 2.3) * distanceScale, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawSub() {
    const p=project(game.player.x,game.player.y,0), s=Math.min(W,H)*.052;
    const enginePulse=1.05+game.speed*.45+Math.sin(game.time*22)*.08;
    const deathProgress=game.dying?1-game.deathTimer/game.deathDuration:0;
    ctx.save();ctx.globalAlpha=Math.max(0,1-deathProgress*1.55);ctx.translate(p.x,p.y+s*.28+Math.sin(game.time*8)*s*.018);ctx.rotate(game.player.bank+deathProgress*.24);ctx.scale(1-deathProgress*.18,1-deathProgress*.18);
    // Exhaust plumes sit closest to camera, making the craft read clearly from behind.
    ctx.shadowColor="#62ffdb";ctx.shadowBlur=20;ctx.fillStyle="rgba(76,255,216,.42)";
    for(const x of [-.29,.29]){ctx.beginPath();ctx.moveTo(x*s-s*.09,s*.47);ctx.lineTo(x*s,s*.88*enginePulse);ctx.lineTo(x*s+s*.09,s*.47);ctx.fill();}
    ctx.shadowBlur=0;
    ctx.fillStyle="#203b38";ctx.beginPath();ctx.moveTo(0,-s*.94);ctx.quadraticCurveTo(s*.38,-s*.42,s*.5,s*.32);ctx.lineTo(s*.36,s*.58);ctx.lineTo(-s*.36,s*.58);ctx.lineTo(-s*.5,s*.32);ctx.quadraticCurveTo(-s*.38,-s*.42,0,-s*.94);ctx.fill();
    const g=ctx.createLinearGradient(-s,0,s,0);g.addColorStop(0,"#284944");g.addColorStop(.5,"#d7ede5");g.addColorStop(1,"#284944");
    ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(0,-s*.86);ctx.quadraticCurveTo(s*.31,-s*.25,s*.36,s*.35);ctx.quadraticCurveTo(0,s*.5,-s*.36,s*.35);ctx.quadraticCurveTo(-s*.31,-s*.25,0,-s*.86);ctx.fill();
    // Rear deck and twin engine nozzles.
    ctx.fillStyle="#102421";ctx.strokeStyle="#91c9ba";ctx.lineWidth=1.5;ctx.beginPath();ctx.ellipse(0,s*.37,s*.39,s*.2,0,0,TAU);ctx.fill();ctx.stroke();
    ctx.fillStyle="#071311";for(const x of [-.25,.25]){ctx.beginPath();ctx.arc(x*s,s*.4,s*.135,0,TAU);ctx.fill();ctx.stroke();}
    ctx.shadowColor="#55f8d3";ctx.shadowBlur=13;ctx.fillStyle="#78ffe0";for(const x of [-.25,.25]){ctx.beginPath();ctx.arc(x*s,s*.4,s*.065,0,TAU);ctx.fill();}
    ctx.shadowBlur=0;ctx.fillStyle="#4e7770";ctx.beginPath();ctx.moveTo(-s*.42,s*.12);ctx.lineTo(-s*.86,s*.56);ctx.lineTo(-s*.38,s*.44);ctx.fill();ctx.beginPath();ctx.moveTo(s*.42,s*.12);ctx.lineTo(s*.86,s*.56);ctx.lineTo(s*.38,s*.44);ctx.fill();
    ctx.restore();
  }

  function drawDeathFragments() {
    if (!game.dying) return;
    const ship = project(game.player.x, game.player.y, 0);
    const progress = 1 - game.deathTimer / game.deathDuration;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = `rgba(111,255,220,${Math.max(0, .85-progress)})`;
    ctx.lineWidth = 3; ctx.shadowColor = "#65ffdc"; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(ship.x, ship.y, 18 + progress * 105, 0, TAU); ctx.stroke();
    ctx.strokeStyle = `rgba(255,137,103,${Math.max(0, .58-progress*.7)})`;
    ctx.beginPath(); ctx.arc(ship.x, ship.y, 7 + progress * 62, 0, TAU); ctx.stroke();
    for (const fragment of game.deathFragments) {
      if (fragment.delay > 0) continue;
      const alpha = Math.max(0, Math.min(1, fragment.life / .65));
      ctx.save(); ctx.translate(fragment.x, fragment.y); ctx.rotate(fragment.rotation);
      ctx.globalAlpha = alpha; ctx.fillStyle = fragment.color; ctx.shadowColor = fragment.color; ctx.shadowBlur = 9;
      ctx.beginPath(); ctx.moveTo(0,-fragment.size);ctx.lineTo(fragment.size*.75,fragment.size*.65);ctx.lineTo(-fragment.size*.7,fragment.size*.4);ctx.closePath();ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawAneurysm() {
    const pulse=1+Math.sin(game.time*2.5)*.035, p=project(0,-.08,.45), r=Math.min(W,H)*.16*pulse;
    ctx.save();ctx.globalAlpha=.82;const g=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);g.addColorStop(0,"rgba(71,12,13,.1)");g.addColorStop(.7,"rgba(172,49,42,.28)");g.addColorStop(1,"rgba(255,112,90,.72)");ctx.fillStyle=g;ctx.beginPath();ctx.arc(p.x,p.y,r,0,TAU);ctx.fill();ctx.strokeStyle="rgba(255,170,140,.6)";ctx.setLineDash([7,8]);ctx.beginPath();ctx.arc(p.x,p.y,r*1.13,0,TAU);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle="#d8fff0";ctx.font="10px DM Mono";ctx.textAlign="center";ctx.fillText("DEPLOYMENT ZONE",p.x,p.y-r*1.35);ctx.restore();
  }

  function startGame() {
    if (!audio) audio = new Sound(); audio.ctx.resume(); reset(); game.running=true;
    ui.startScreen.classList.add("hidden"); ui.endScreen.classList.remove("visible");
    sound(180,.35,"sine",.04,260);
    notify("STEER TO AIM", "ALL WAVES FIRE UPWARD · ALIGN WITH THE FLIGHT MARKER");
  }

  function endGame(success, title, copy) {
    if(game.ended) return; game.ended=true; game.running=false;
    ui.endKicker.textContent=success?"PROCEDURE COMPLETE":"PROCEDURE ABORTED";
    ui.endTitle.innerHTML=(title || "ANEURYSM SECURED").replace(" ","<br/>");
    ui.endCopy.textContent=copy || "Flow restored. Healthy tissue preserved.";
    ui.endScore.textContent=Math.max(0,game.score).toString().padStart(6,"0");
    ui.endIntegrity.textContent=`${Math.ceil(game.integrity)}%`;ui.endThreats.textContent=game.threats;
    setTimeout(()=>ui.endScreen.classList.add("visible"),300);
  }

  function loop(now) {
    const dt=Math.min(.033,(now-last)/1000||0);last=now;update(dt);draw();requestAnimationFrame(loop);
  }

  window.addEventListener("resize",resize);
  window.addEventListener("keydown",e=>{
    const k=e.key.toLowerCase();keys.add(k);
    if([" ","arrowup","arrowdown","arrowleft","arrowright"].includes(k))e.preventDefault();
    if(k===" ")fireLaser();if(k==="x")ultrasonicPulse();if(k==="f")deploy();
  });
  window.addEventListener("keyup",e=>keys.delete(e.key.toLowerCase()));
  canvas.addEventListener("pointerdown",e=>{if(e.button===0)fireLaser();});
  ui.startButton.addEventListener("click",startGame);ui.restartButton.addEventListener("click",startGame);
  ui.audioButton.addEventListener("click",()=>{muted=!muted;ui.audioButton.classList.toggle("muted",muted);});
  resize();reset();requestAnimationFrame(loop);
})();
