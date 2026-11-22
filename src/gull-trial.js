// Inlined beside the original campaign controller by tools/build_trial.py.
function createGullTrial(game, menus, startPlaying, changeState) {
  const THREE = game.THREE;
  const meshData = __GULL_MESH__;
  const flights = [
    { distance: 5.2, side: 0, rise: 1.05, sway: 0.10, speed: 0.62 },
    { distance: 7.0, side: 1.65, rise: 1.45, sway: 0.56, speed: 0.82 },
    { distance: 7.8, side: -1.8, rise: 1.8, sway: 0.78, speed: 1.1 },
  ];

  const menu = menus.root;
  const title = menu.querySelector('[data-s="title"]');
  const campaignButton = title.querySelector('[data-act="deploy"]');
  const pause = menu.querySelector('[data-s="paused"]');
  const restart = pause.querySelector('[data-act="restart"]');
  const previousRestartLabel = restart.textContent;
  const counterLabel = game.hud.root.querySelector('.h-relays span');
  const previousCounterLabel = counterLabel.textContent;

  title.querySelector('.m-tag').textContent = 'B4';
  title.querySelector('.m-eyebrow span:nth-child(2)').textContent = '港区试飞组';
  title.querySelector('.m-word').innerHTML = '橙翼<span class="m-subtitle">港区试飞</span>';
  title.querySelector('.m-premise').textContent = '三架橙翼靶机将在四号泊位试飞。瞄准机身，逐架完成标记。';
  title.querySelector('.m-note').textContent = '原版行动：切断港区三处中继，登船撤离。';
  campaignButton.classList.remove('primary');
  campaignButton.textContent = '原版行动';
  campaignButton.insertAdjacentHTML('beforebegin',
    '<button class="btn primary" data-act="gullTrial">试飞：橙翼</button>');
  restart.insertAdjacentHTML('afterend',
    '<button class="btn" data-act="gullHome" hidden>返回主菜单</button>');
  const pauseHome = pause.querySelector('[data-act="gullHome"]');

  menu.insertAdjacentHTML('beforeend', `
    <section class="m-screen m-card gull-results" data-s="gullComplete" aria-label="试飞结果">
      <div class="m-k">四号泊位 · 飞行记录</div>
      <h2 class="m-h">试飞完成</h2>
      <div class="m-rating"><span>已标记靶机</span><b>3 / 3</b></div>
      <dl class="m-stats">
        <div><dt>用时</dt><dd data-gull-time></dd></div>
        <div><dt>命中率</dt><dd data-gull-accuracy></dd></div>
      </dl>
      <div class="m-actions col">
        <button class="btn primary" data-act="gullTrial">再次试飞</button>
        <button class="btn" data-act="gullHome">返回主菜单</button>
      </div>
    </section>`);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const startingEye = new THREE.Vector3();
  const anchor = new THREE.Vector3();
  const marker = new THREE.Vector3();
  const inspector = new THREE.Raycaster();
  let craft;
  let wingLeft;
  let wingRight;
  let active = false;
  let tagged = 0;
  let flightTime = 0;
  let runTime = 0;
  let departure = 0;
  let facing = 0;

  function makeCraft() {
    const root = new THREE.Group();
    root.name = 'Orange Wing • training drone';
    const palette = meshData.palette.map(hex => new THREE.Color(hex));
    // A baked soft fill keeps safety paint and the lens readable against the harbor sunrise.
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide, toneMapped: false,
    });
    const fill = new THREE.Vector3(-0.4, 0.85, 0.55).normalize();
    for (const part of meshData.parts) {
      const points = [];
      const colors = [];
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (let i = 0; i < part.indices.length; i += 3) {
        a.fromArray(part.positions, part.indices[i] * 3);
        b.fromArray(part.positions, part.indices[i + 1] * 3);
        c.fromArray(part.positions, part.indices[i + 2] * 3);
        points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        const normal = b.sub(a).cross(c.sub(a)).normalize();
        const shade = 0.74 + 0.42 * Math.max(0, normal.dot(fill));
        const color = palette[part.materials[i / 3]];
        for (let corner = 0; corner < 3; corner++) {
          colors.push(color.r * shade, color.g * shade, color.b * shade);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      const piece = new THREE.Mesh(geometry, material);
      piece.name = part.name;
      piece.position.fromArray(part.pivot);
      root.add(piece);
    }
    wingLeft = root.getObjectByName('wingL');
    wingRight = root.getObjectByName('wingR');
    game.scene.add(root);
    return root;
  }

  function fly() {
    const f = flights[tagged];
    const t = flightTime;
    const cross = Math.sin(t * f.speed) * f.sway;
    craft.position.copy(anchor).addScaledVector(right, cross);
    craft.position.y += Math.sin(t * 1.55) * (tagged === 0 ? 0.035 : 0.12);
    craft.rotation.set(
      0.75 + Math.sin(t * 1.1) * 0.06,
      facing + 0.58 + 0.24 * Math.sin(t * 0.6),
      -0.20 + 0.14 * Math.sin(t * f.speed), 'YXZ',
    );
    const flap = 0.1 + Math.sin(t * 4.6) * 0.14;
    wingLeft.rotation.z = -flap;
    wingRight.rotation.z = flap;
    // The original HUD places its world marker 1.9 m above the supplied position.
    marker.copy(craft.position);
    marker.y -= 1.26;
    craft.updateMatrixWorld(true);
  }

  function launchNext() {
    const f = flights[tagged];
    anchor.copy(startingEye).addScaledVector(forward, f.distance).addScaledVector(right, f.side);
    anchor.y += f.rise;
    flightTime = 0;
    craft.visible = true;
    fly();
    game.hud.setMarkers([{
      id: 'orange-wing', short: '橙翼 ' + (tagged + 1), kind: 'gull', pos: marker,
    }]);
  }

  function launch() {
    active = true;
    tagged = 0;
    runTime = 0;
    departure = 0;
    game.audio.resume?.();
    game.input.requestLock();
    startPlaying(); // Reuses campaign spawn, weapon reset and normal controls.
    craft ??= makeCraft();
    const p = game.player;
    p.invulnerable = true;
    startingEye.copy(p.eye);
    forward.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
    right.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
    facing = Math.atan2(-forward.x, -forward.z);
    p.pitch = Math.atan2(flights[0].rise, flights[0].distance);
    game.hud.setObjective('瞄准橙翼靶机');
    counterLabel.textContent = '飞行标记';
    game.hud.setRelays(0, flights.length);
    game.hud.setPrompt(null);
    game.hud.radio(game.input.touch ? '拖动右侧转向，按开火键标记橙翼。' : '对准橙翼机身，左键开火。', 3.0);
    restart.textContent = '重新试飞';
    pauseHome.hidden = false;
    launchNext();
  }

  function finish() {
    changeState('gullComplete');
    game.input.setGameplay(false);
    game.input.exitLock();
    game.player.enabled = false;
    game.weapon.setVisible(false);
    game.hud.setMarkers([]);
    game.hud.clearRadio();
    game.hud.show(false);
    game.audio.setIntensity?.(0.15);
    const shots = game.combat.stats.shots;
    menu.querySelector('[data-gull-time]').textContent = runTime.toFixed(1) + ' 秒';
    menu.querySelector('[data-gull-accuracy]').textContent = Math.round(100 * tagged / Math.max(shots, 1)) + '%';
    menus.show('gullComplete');
  }

  function home() {
    active = false;
    if (craft) craft.visible = false;
    pauseHome.hidden = true;
    restart.textContent = previousRestartLabel;
    counterLabel.textContent = previousCounterLabel;
    changeState('title');
    game.input.setGameplay(false);
    game.input.exitLock();
    game.player.enabled = false;
    game.weapon.setVisible(false);
    game.hud.setMarkers([]);
    game.hud.clearRadio();
    game.hud.show(false);
    game.fx.clear?.();
    game.audio.setPaused?.(false);
    game.audio.setIntensity?.(0.15);
    menus.show('title');
  }

  // Called by the original weapon's playerShot. A wall nearer than the drone
  // limits the ray here before it reaches the Blender mesh.
  function raycast(origin, direction, maxDistance) {
    if (!craft?.visible || departure > 0) return null;
    inspector.set(origin, direction);
    inspector.far = maxDistance;
    const hit = inspector.intersectObject(craft, true)[0];
    if (!hit) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    return { point: hit.point, normal, dist: hit.distance, part: 'body', enemy: target };
  }

  const target = {
    type: 'gull',
    damage() {
      tagged++;
      departure = 0.58;
      game.hud.setRelays(tagged, flights.length);
      game.hud.feed('<b>橙翼 ' + tagged + '</b> 已标记');
      game.hud.setMarkers([]);
      if (tagged === flights.length) game.hud.setObjective('三架靶机标记完成');
      return false;
    },
  };

  function update(dt) {
    runTime += dt;
    if (departure > 0) {
      // A marked drone acknowledges the hit, then banks out of the flight lane.
      craft.position.addScaledVector(right, 3 * dt);
      craft.position.y += 3.4 * dt;
      craft.rotation.z -= dt * 1.4;
      departure -= dt;
      if (departure <= 0) {
        craft.visible = false;
        if (tagged === flights.length) finish();
        else launchNext();
      }
    } else {
      flightTime += dt;
      fly();
    }
    return true;
  }

  return { get active() { return active; }, launch, home, raycast, update };
}
