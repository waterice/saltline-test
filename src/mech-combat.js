// Port B4 skirmish. The builder embeds the Blender export and binds this mode
// to the same player, weapon, world collision and input used by Saltline.
function createMechCombat(game, menus, startPlaying, changeState) {
  const T = game.THREE;
  const meshData = __JAEGER_MESH__;
  const rules = Object.freeze({
    enemies: 8, duration: 180, playerHP: 100, playerArmor: 100, enemyHP: 150, enemyArmor: 50,
    damage: 34, headMultiplier: 3, limbMultiplier: 0.75, armorFraction: 0.5,
    magazine: 30, reserve: 90, rpm: 600, reload: 2.3, enemyDamage: 12, windup: 0.26,
  });

  const menu = menus.root;
  const title = menu.querySelector('[data-s="title"]');
  const campaign = title.querySelector('[data-act="deploy"]');
  const pause = menu.querySelector('[data-s="paused"]');
  const restart = pause.querySelector('[data-act="restart"]');
  const originalRestart = restart.textContent;
  const originalWeapon = { damage: game.weapon.damage, rpm: game.weapon.rpm, name: game.weapon.name };
  const makeVector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const number = value => String(Math.max(0, Math.ceil(value)));
  const clock = seconds => {
    const s = Math.max(0, Math.ceil(seconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  title.querySelector('.m-tag').textContent = 'B4';
  title.querySelector('.m-eyebrow span:nth-child(2)').textContent = '泊位防卫队';
  title.querySelector('.m-word').innerHTML = '断潮<span class="m-subtitle">港区围歼</span>';
  title.querySelector('.m-premise').textContent = '八架重装机甲已侵入港区。利用集装箱掩护，在封锁前清空泊位。';
  title.querySelector('.m-note').remove();
  campaign.classList.remove('primary');
  campaign.textContent = '原版行动';
  campaign.insertAdjacentHTML('beforebegin',
    '<button class="btn primary" data-act="mechDeploy">开始围歼</button>');
  title.querySelector('.m-premise').insertAdjacentHTML('afterend', `
    <dl class="mc-brief"><div><dt>个人配置</dt><dd>${rules.playerHP} 生命 + ${rules.playerArmor} 护甲</dd></div>
      <div><dt>敌方编制</dt><dd>${rules.enemies} 架重装机甲</dd></div>
      <div><dt>回合时限</dt><dd>${rules.duration / 60} 分钟</dd></div></dl>`);
  title.querySelector('.m-actions').insertAdjacentHTML('afterend', `
    <details class="mc-rules"><summary>战斗规则</summary>
      <p>回合内击毁全部 ${rules.enemies} 架机甲即获胜。生命归零或超时即失败，生命不会自动恢复。</p>
      <p>每架机甲 ${rules.enemyHP} 生命、${rules.enemyArmor} 护甲。步枪基础伤害 ${rules.damage}，头部 ×${rules.headMultiplier}，四肢 ×${rules.limbMultiplier}。护甲可抵消一半伤害，腿部命中直接扣生命。</p>
      <p>弹匣 ${rules.magazine} 发，备用 ${rules.reserve} 发，射速 ${rules.rpm} 发/分，换弹 ${rules.reload} 秒。移动时散布增大，停步或蹲下提高精度。</p>
      <p>炮口亮起后机甲将连射，每发命中造成 ${rules.enemyDamage} 点基础伤害。墙壁和集装箱可挡住炮火。</p>
    </details>`);
  restart.insertAdjacentHTML('afterend', '<button class="btn" data-act="mechHome" hidden>返回主菜单</button>');
  const pauseHome = pause.querySelector('[data-act="mechHome"]');
  menu.insertAdjacentHTML('beforeend', `
    <section class="m-screen m-card mc-results" data-s="mechResult" aria-label="回合结算">
      <div class="m-k">四号泊位 · 作战报告</div><h2 class="m-h" data-mc="result"></h2>
      <p class="m-line" data-mc="result-detail"></p>
      <dl class="m-stats">
        <div><dt>击毁机甲</dt><dd data-mc="result-kills"></dd></div>
        <div><dt>行动用时</dt><dd data-mc="result-time"></dd></div>
        <div><dt>步枪命中率</dt><dd data-mc="result-accuracy"></dd></div>
      </dl><div class="m-actions col"><button class="btn primary" data-act="mechDeploy">重新围歼</button>
        <button class="btn" data-act="mechHome">返回主菜单</button></div></section>`);

  const hud = document.createElement('div');
  hud.className = 'mc-hud';
  hud.hidden = true;
  hud.innerHTML = `<div class="mc-round">
    <div class="mc-clock"><span class="mc-label">回合剩余</span><strong data-mc="time"></strong></div>
    <div class="mc-remaining"><span class="mc-label">敌机存活</span><strong data-mc="remaining"></strong></div></div>
    <div class="mc-enemies"></div><div class="mc-vitals">${['health','armor'].map((key, index) =>
      `<div class="mc-vital ${index ? 'mc-armor' : 'mc-hp'}"><span class="mc-label">${index ? '护甲' : '生命'}</span>
      <strong data-mc="${key}"></strong><span class="mc-track"><i></i></span></div>`).join('')}</div>`;
  game.hud.root.append(hud);
  const labels = hud.querySelector('.mc-enemies');
  const fields = Object.fromEntries([...hud.querySelectorAll('[data-mc]'), ...menu.querySelectorAll('[data-mc]')]
    .map(el => [el.dataset.mc, el]));
  const hpFill = hud.querySelector('.mc-hp .mc-track i');
  const armorFill = hud.querySelector('.mc-armor .mc-track i');
  const state = { active: false, phase: 'title', timeLeft: rules.duration, kills: 0, armor: rules.playerArmor, reason: null };
  const enemies = [];
  let elapsed = 0;
  let prepared = false;
  let titleTime = 0;
  let titleFade = 0;
  let preview, prefab, shadowTemplate, lanes;
  let hudTimer = 0;
  const radioContact = makeVector();
  let radioTime = -Infinity;
  const bodyPivotY = meshData.parts.find(part => part.name === 'body').pivot[1];
  const ray = new T.Raycaster();
  const aim = makeVector(), chest = makeVector(), muzzle = makeVector(), screen = makeVector();
  const velocity = makeVector(), endpoint = makeVector(), direction = makeVector(), nextPoint = makeVector();

  function buildModel() {
    return createMechModel(T, meshData);
  }

  function attachShadow(root) {
    // The harbor bakes static shadows; dynamic units add a soft contact shadow at their feet.
    if (!shadowTemplate) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(0,0,0,.84)');
      gradient.addColorStop(0.52, 'rgba(0,0,0,.50)');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
      const material = new T.MeshBasicMaterial({ map: new T.CanvasTexture(canvas), transparent: true,
        depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
      shadowTemplate = new T.Mesh(new T.PlaneGeometry(3.7, 2.4), material);
      shadowTemplate.rotation.x = -Math.PI / 2;
      shadowTemplate.position.y = 0.035;
    }
    const shadow = shadowTemplate.clone();
    shadow.name = 'contactShadow';
    shadow.raycast = () => {};
    root.add(shadow);
    return shadow;
  }

  function buildUnit(id) {
    const root = prefab.clone();
    const bones = Object.fromEntries(root.children.map(mesh => [mesh.name, mesh]));
    const warning = new T.Mesh(new T.SphereGeometry(0.13, 7, 5),
      new T.MeshBasicMaterial({ color: 0xff5d20, toneMapped: false }));
    warning.name = 'charge light';
    warning.visible = false;
    warning.raycast = () => {};
    root.getObjectByName('muzzleSocket').add(warning);
    const tag = document.createElement('div');
    tag.className = 'mc-enemy';
    tag.hidden = true;
    const callsign = '铸潮 ' + String(id + 1).padStart(2, '0');
    tag.innerHTML = `<div class="mc-enemy-top"><b class="mc-enemy-name">${callsign}</b><span class="mc-enemy-status"></span></div>
      <div class="mc-enemy-track hp"><i></i></div><div class="mc-enemy-track armor"><i></i></div>
      <span class="mc-enemy-readout"></span>`;
    labels.append(tag);
    const unit = {
      id, name: callsign, type: 'mech', root, pos: root.position, bones, warning, hp: 0, armor: 0,
      alive: false, mode: 'patrol', home: makeVector(), goal: makeVector(), aimPoint: makeVector(), lastContact: makeVector(),
      tag, hpBar: tag.querySelector('.hp i'), armorBar: tag.querySelector('.armor i'),
      readout: tag.querySelector('.mc-enemy-readout'), status: tag.querySelector('.mc-enemy-status'),
      path: [], waypoint: 0, repath: 0, step: 0, cooldown: 0, windup: 0, burst: 0, shotGap: 0,
      spotted: false, seesPlayer: false, distance: 0, sense: 0, wreckAge: 0,
      damage(amount, hit, dir, part) { return takeHit(unit, amount, part); },
    };
    unit.shadow = attachShadow(root);
    unit.stallOrigin = makeVector();
    root.visible = false;
    game.scene.add(root);
    return unit;
  }

  function prepare() {
    if (prepared) return;
    prefab = buildModel();
    preview = prefab.clone();
    preview.name = 'Breakwater title preview';
    attachShadow(preview);
    game.scene.add(preview);
    for (let i = 0; i < rules.enemies; i++) enemies.push(buildUnit(i));
    prepared = true;
  }

  function titleView(dt) {
    prepare();
    preview.visible = true;
    titleTime += dt;
    titleFade = Math.max(0, titleFade - dt * 2);
    preview.position.set(-23.3, 0, 6);
    preview.rotation.y = -2.13 + Math.sin(titleTime * 0.20) * 0.035;
    preview.getObjectByName('head').rotation.y = Math.sin(titleTime * 0.41) * 0.10;
    const c = game.camera;
    c.position.set(-30.6, 1.65 + Math.sin(titleTime * 0.18) * 0.06, 7.5);
    c.lookAt(-21, 2.1, 2.35);
    if (!game.params.fov && c.fov !== 55) { c.fov = 55; c.updateProjectionMatrix(); }
    game.render.post.fade = titleFade;
    return false;
  }

  function resetUnit(unit, pos) {
    unit.home.copy(pos);
    unit.pos.copy(pos);
    unit.goal.copy(pos);
    unit.stallOrigin.copy(pos);
    unit.lastContact.copy(pos);
    unit.stallCheck = 0.55;
    unit.root.rotation.set(0, Math.atan2(game.player.pos.x - pos.x, game.player.pos.z - pos.z), 0);
    for (const bone of Object.values(unit.bones)) bone.rotation.set(0, 0, 0);
    unit.bones.body.position.y = bodyPivotY;
    animateMechRig(unit.root, { stride: 0, amplitude: 0, fire: 0 });
    Object.assign(unit, { hp: rules.enemyHP, armor: rules.enemyArmor, alive: true, mode: 'patrol',
      path: [], waypoint: 0, repath: 0, step: unit.id * 0.6,
      cooldown: 0.14 + (unit.id % 5) * 0.065, windup: 0, burst: 0, shotGap: 0, spotted: false,
      seesPlayer: false, sense: 0, distance: 0, wreckAge: 0, contactTime: -Infinity,
      hitTime: -Infinity, searchUntil: 0, burstCount: 0, flank: unit.id % 2 ? -1 : 1, stepRate: 0, strideWeight: 0 });
    unit.root.visible = true;
    unit.shadow.visible = true;
    unit.status.textContent = '';
    unit.tag.dataset.mode = 'patrol';
    unit.warning.visible = false;
    unit.tag.hidden = true;
    unit.root.updateMatrixWorld(true);
    updateTagText(unit);
  }

  // Verify a full-height mech fits here; the original navigation grid only knows player width.
  function fits(x, z) {
    if (!game.physics.nav.isWalkable(x, z)) return false;
    for (const box of game.physics.boxes) {
      if (box.bulletOnly || box.max.y < 0.4 || box.min.y > 4.65) continue;
      const dx = x - Math.max(box.min.x, Math.min(x, box.max.x));
      const dz = z - Math.max(box.min.z, Math.min(z, box.max.z));
      if (dx * dx + dz * dz < 1.16 * 1.16) return false;
    }
    return true;
  }

  // Saltline's baked nav grid fits a narrow player. Filter those same cells to
  // a heavy capsule's width and height, so routes do not cut container corners.
  function createLanes() {
    const grid = game.physics.nav._grid();
    const { w, h, minX, minZ, cell } = grid;
    const size = w * h, valid = new Uint8Array(size);
    const parents = new Int32Array(size), queue = new Int32Array(size);
    const xAt = i => minX + (i % w + 0.5) * cell;
    const zAt = i => minZ + (Math.floor(i / w) + 0.5) * cell;
    for (let i = 0; i < size; i++) valid[i] = !grid.blocked[i] && fits(xAt(i), zAt(i)) ? 1 : 0;

    function nearest(pos) {
      let best = -1, distance = Infinity;
      const col = Math.floor((pos.x - minX) / cell), row = Math.floor((pos.z - minZ) / cell);
      for (let z = Math.max(0, row - 3); z <= Math.min(h - 1, row + 3); z++) {
        for (let x = Math.max(0, col - 3); x <= Math.min(w - 1, col + 3); x++) {
          const index = z * w + x;
          if (!valid[index]) continue;
          const d = (xAt(index) - pos.x) ** 2 + (zAt(index) - pos.z) ** 2;
          if (d < distance) { distance = d; best = index; }
        }
      }
      return best;
    }

    function path(start, end, completeOnly = false) {
      const first = nearest(start), target = nearest(end);
      if (first < 0) return [];
      parents.fill(-1);
      parents[first] = first;
      queue[0] = first;
      let read = 0, write = 1, closest = first, distance = Infinity;
      while (read < write) {
        const node = queue[read++];
        const d = (xAt(node) - end.x) ** 2 + (zAt(node) - end.z) ** 2;
        if (d < distance) { distance = d; closest = node; }
        if (node === target) { closest = node; break; }
        // The outside ring is blocked in the upstream grid.
        for (const n of [node - w, node + w, node - 1, node + 1]) {
          if (!valid[n] || parents[n] !== -1) continue;
          parents[n] = node;
          queue[write++] = n;
        }
      }
      if (completeOnly && closest !== target) return [];
      const route = [];
      for (let n = closest; n !== first; n = parents[n]) route.push(n);
      route.push(first);
      route.reverse();
      const points = [];
      for (let i = 0; i < route.length; i++) {
        const n = route[i];
        if (i > 0 && i < route.length - 1 && route[i + 1] - n === n - route[i - 1]) continue;
        points.push(makeVector(xAt(n), start.y, zAt(n)));
      }
      return points;
    }
    function maneuver(start, desired, target) {
      // Select a reachable firing position inside this unit's actual lane. In
      // narrow aisles where a broad sidestep is impossible, take a forward or
      // reverse step instead of leaving the unit motionless at the wall.
      const first = nearest(start);
      if (first < 0) return [];
      parents.fill(-1);
      parents[first] = first; queue[0] = first;
      let read = 0, write = 1, best = first, bestScore = -Infinity;
      const toX = desired.x - start.x, toZ = desired.z - start.z;
      const preferred = Math.max(0.01, Math.hypot(toX, toZ));
      while (read < write) {
        const node = queue[read++];
        const x = xAt(node), z = zAt(node);
        const dx = x - start.x, dz = z - start.z;
        const travel = Math.hypot(dx, dz);
        if (travel > 7.6) continue;
        if (travel >= 2.3 && Math.hypot(x - target.x, z - target.z) >= 4.2) {
          const progress = (dx * toX + dz * toZ) / preferred;
          const miss = Math.hypot(x - desired.x, z - desired.z);
          const score = progress - 0.72 * miss - 0.75 * Math.abs(travel - 5.2);
          if (score > bestScore) { bestScore = score; best = node; }
        }
        for (const n of [node - w, node + w, node - 1, node + 1]) {
          if (!valid[n] || parents[n] !== -1) continue;
          parents[n] = node; queue[write++] = n;
        }
      }
      return path(start, makeVector(xAt(best), start.y, zAt(best)));
    }
    return { path, maneuver };
  }

  function placement(seed, used) {
    for (let radius = 0; radius <= 10; radius++) {
      const samples = radius ? 24 : 1;
      for (let i = 0; i < samples; i++) {
        const angle = 2 * Math.PI * i / samples;
        const x = seed[0] + radius * Math.cos(angle), z = seed[1] + radius * Math.sin(angle);
        if (!fits(x, z) || used.some(p => Math.hypot(x - p.x, z - p.z) < 3.8)) continue;
        const p = makeVector(x, game.physics.groundHeight(x, z, 0.4), z);
        if (lanes.path(game.player.pos, p, true).length) return p;
      }
    }
    throw new Error('No walkable mech entrance near ' + seed);
  }

  function launch() {
    prepare();
    preview.visible = false;
    state.active = true;
    state.phase = 'playing';
    state.reason = null;
    state.kills = 0;
    state.armor = rules.playerArmor;
    state.timeLeft = rules.duration;
    elapsed = 0;
    radioTime = -Infinity;
    hudTimer = 0;
    game.audio.resume?.();
    game.input.requestLock();
    startPlaying();
    game.weapon.name = 'B4 制式步枪';
    game.weapon.magSize = game.weapon.ammo = rules.magazine;
    game.weapon.reserve = rules.reserve;
    game.weapon.damage = rules.damage;
    game.weapon.rpm = rules.rpm;
    game.hud.clearRadio();
    game.hud.setObjective('');
    game.hud.setMarkers([]);
    game.hud.setPrompt(null);
    lanes ??= createLanes();
    // Both entrances and the central lanes must connect at a heavy mech's full
    // width. The northern pockets behind the warehouse fit only the player.
    const seeds = [[-22.85, 7.2], [-14.65, 4.85], [-6, 17], [12, 16],
      [18.75, 9.75], [18.75, 18.75], [4.75, 25.25], [-14.75, 25.25]];
    const used = [];
    enemies.forEach((unit, i) => { const p = placement(seeds[i], used); used.push(p); resetUnit(unit, p); });
    const first = enemies[0];
    const p = game.player;
    p.yaw = Math.atan2(p.pos.z - first.pos.z, first.pos.x - p.pos.x) - Math.PI / 2;
    p.pitch = Math.atan2(first.pos.y + 2.85 - p.eye.y, Math.hypot(first.pos.x - p.pos.x, first.pos.z - p.pos.z));
    game.audio.setIntensity?.(0.6);
    game.hud.radio('装甲编队正逼近四号泊位。注意炮口预警，移动时利用掩体。', 3.0);
    restart.textContent = '重新围歼';
    pauseHome.hidden = false;
    title.querySelector('.mc-rules').open = false;
    document.body.classList.add('mech-round');
    hud.hidden = false;
    renderHud();
  }

  function reduceDamage(amount, armor, bypass) {
    return bypass ? 0 : Math.min(armor, amount * rules.armorFraction);
  }

  function absorbPlayer(amount) {
    const saved = reduceDamage(amount, state.armor, false);
    state.armor -= saved;
    return amount - saved;
  }

  function updateTagText(unit) {
    unit.hpBar.style.transform = 'scaleX(' + unit.hp / rules.enemyHP + ')';
    unit.armorBar.style.transform = 'scaleX(' + unit.armor / rules.enemyArmor + ')';
    unit.readout.textContent = '生命 ' + number(unit.hp) + ' · 护甲 ' + number(unit.armor);
  }

  function takeHit(unit, amount, part) {
    if (!unit.alive || state.phase !== 'playing') return false;
    const limb = part === 'arm' || part === 'leg';
    const raw = amount * (part === 'head' ? rules.headMultiplier : limb ? rules.limbMultiplier : 1);
    const saved = reduceDamage(raw, unit.armor, part === 'leg');
    unit.armor -= saved;
    unit.hp = Math.max(0, unit.hp - raw + saved);
    if (elapsed - unit.hitTime > 0.9) {
      unit.flank *= -1;
      unit.repath = 0;
      // A fresh hit interrupts the long burst recovery, never the visible windup.
      unit.cooldown = Math.min(unit.cooldown, 0.055);
    }
    unit.hitTime = elapsed;
    unit.sense = 0;
    remember(unit, game.player.pos, elapsed);
    updateTagText(unit);
    if (unit.hp > 0) return false;
    unit.alive = false;
    unit.shadow.visible = false;
    unit.mode = 'wreck';
    unit.warning.visible = false;
    unit.tag.hidden = true;
    state.kills++;
    const remaining = enemies.filter(other => other.alive);
    if (remaining.length === 1) {
      const last = remaining[0].pos;
      const zone = last.z < -8 ? '北侧仓库' : last.x > 17 ? '东侧码头' : last.z > 14 ? '南侧堆场' : '中央堆场';
      game.hud.radio('还剩一架，最后目击位置：' + zone + '。', 3.8);
    }
    const center = unit.pos.clone(); center.y += 2.5;
    game.fx.explosion?.(center, 1.05);
    game.events.emit('enemy:killed', { enemy: unit, pos: center, type: 'mech' });
    return true;
  }

  function raycast(origin, dir, maxDistance) {
    if (state.phase !== 'playing') return null;
    ray.set(origin, dir);
    ray.far = maxDistance;
    let closest = null, target = null;
    for (const unit of enemies) {
      if (!unit.alive) continue;
      const hit = ray.intersectObject(unit.root, true)[0];
      if (hit && (!closest || hit.distance < closest.distance)) { closest = hit; target = unit; }
    }
    if (!closest) return null;
    const bone = closest.object.userData.mechPart;
    const part = bone.startsWith('arm') ? 'arm' : bone.startsWith('leg') ? 'leg' : bone;
    return { point: closest.point, normal: closest.face.normal.clone().transformDirection(closest.object.matrixWorld),
      dist: closest.distance, enemy: target, part };
  }

  function fire(unit) {
    unit.warning.getWorldPosition(muzzle);
    const player = game.player;
    // Track against the current pose for each round. The small lead makes
    // continuous motion readable; direction changes and cover still evade fire.
    const lead = Math.min(0.12, unit.distance / 260);
    aim.copy(player.pos).addScaledVector(player.vel, lead);
    aim.y = player.pos.y + (player.crouching ? 0.72 : 1.10);
    unit.aimPoint.copy(aim);
    const spread = 0.91 + Math.max(0, unit.distance - 9) * 0.025 +
      Math.min(player.speed, 6) * 0.095 + unit.stepRate * 0.16;
    aim.x += (game.rng() - 0.5) * 2 * spread;
    aim.z += (game.rng() - 0.5) * 2 * spread;
    aim.y += (game.rng() - 0.5) * 1.85 * spread;
    direction.subVectors(aim, muzzle).normalize();
    const hit = game.combat.enemyShot(muzzle, direction, { damage: rules.enemyDamage, range: 70 });
    const wall = hit ? null : game.physics.raycast(muzzle, direction, 70);
    const distance = hit ? player.pos.distanceTo(muzzle) : wall ? wall.dist : 70;
    endpoint.copy(muzzle).addScaledVector(direction, distance);
    game.fx.tracer?.(muzzle, endpoint, { color: 0xff8239, width: 0.045, speed: 175 });
    game.fx.muzzleFlash?.(muzzle, direction, { scale: 1.35 });
    game.render.lightPool?.flash(muzzle, 0xff9b54, 28, 8, 0.08);
    game.events.emit('enemy:fire', { enemy: unit, pos: muzzle, dir: direction, type: 'hound' });
  }

  function turn(unit, heading, dt) {
    const yaw = unit.root.rotation.y;
    const diff = Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw));
    unit.root.rotation.y += Math.max(-4.2 * dt, Math.min(4.2 * dt, diff));
  }

  function setMode(unit, value) {
    if (unit.mode === value) return;
    unit.mode = value;
    unit.tag.dataset.mode = value;
    unit.status.textContent = value === 'charge' ? '蓄能' : value === 'burst' ? '开火' : '';
    unit.warning.visible = value === 'charge' || value === 'burst';
  }

  function remember(unit, point, timestamp) {
    if (!unit.spotted || unit.lastContact.distanceToSquared(point) > 20) {
      unit.repath = 0; unit.searchUntil = 0;
    }
    unit.spotted = true;
    unit.lastContact.copy(point);
    unit.contactTime = timestamp;
  }

  function sense(unit, dt) {
    unit.sense -= dt;
    if (unit.sense > 0) return;
    unit.sense = 0.07 + (unit.id % 3) * 0.008;
    chest.copy(unit.pos); chest.y += 2.9;
    unit.distance = chest.distanceTo(game.player.eye);
    const previouslyVisible = unit.seesPlayer;
    unit.seesPlayer = unit.distance < 57 && game.physics.lineOfSight(chest, game.player.eye);
    if (unit.seesPlayer) {
      remember(unit, game.player.pos, elapsed);
      radioContact.copy(game.player.pos); radioTime = elapsed;
      if (!previouslyVisible) {
        unit.cooldown = Math.min(unit.cooldown, 0.17 + (unit.id % 3) * 0.055);
        unit.repath = 0;
      }
    } else {
      if (previouslyVisible) unit.repath = 0;
      // Other units can share an observed position. Behind solid cover they
      // search that last report, never a continuously sampled hidden player.
      if (radioTime > unit.contactTime + 0.55 && elapsed - radioTime < 4) {
        remember(unit, radioContact, radioTime);
      } else if (elapsed - unit.contactTime > 13) unit.spotted = false;
    }
  }

  game.events.on('weapon:fire', event => {
    if (!state.active || state.phase !== 'playing') return;
    const origin = event.origin || game.player.pos;
    for (const unit of enemies) {
      if (unit.alive && !unit.seesPlayer && unit.pos.distanceToSquared(origin) < 23 ** 2) {
        remember(unit, origin, elapsed);
      }
    }
  });

  function patrolGoal(unit) {
    const center = unit.spotted ? unit.lastContact : unit.home;
    for (let i = 0; i < 10; i++) {
      const p = game.physics.nav.randomPoint(center, 7);
      if (fits(p.x, p.z) && p.distanceToSquared(unit.pos) > 3) return p;
    }
    return center;
  }

  function chooseRoute(unit) {
    if (unit.seesPlayer) {
      const target = unit.lastContact;
      let dx = target.x - unit.pos.x, dz = target.z - unit.pos.z;
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      dx /= dist; dz /= dist;
      const range = 6.2 + (unit.id % 3) * 2;
      const push = Math.max(-4, Math.min(5.5, (dist - range) * 0.92));
      const side = unit.flank * (elapsed - unit.hitTime < 1.3 ? 5.6 : 3.8);
      unit.goal.set(unit.pos.x + dx * push - dz * side, unit.pos.y, unit.pos.z + dz * push + dx * side);
      unit.path = lanes.maneuver(unit.pos, unit.goal, target);
      unit.flank *= -1;
      unit.repath = 1.95 + game.rng() * 0.7;
    } else {
      const investigate = unit.spotted && elapsed >= unit.searchUntil &&
        unit.pos.distanceToSquared(unit.lastContact) > 3.2 ** 2;
      if (investigate) {
        unit.goal.copy(unit.lastContact);
        // Offset approaches so the squad does not queue at a single doorway.
        if (unit.id % 3) {
          unit.goal.x += unit.flank * 2.7;
          unit.goal.z += (unit.id % 3 - 1) * 2.7;
        }
        unit.path = lanes.path(unit.pos, unit.goal);
        const end = unit.path[unit.path.length - 1];
        if (!end || (end.distanceToSquared(unit.goal) > 3.2 ** 2 && end.distanceToSquared(unit.pos) < 2.2 ** 2)) {
          // A player can slip into narrower gaps. Search neighboring clear
          // lanes for a sightline instead of repathing to the same dead end.
          unit.searchUntil = elapsed + 4 + game.rng() * 2;
        }
      }
      if (!investigate || elapsed < unit.searchUntil) {
        unit.goal.copy(patrolGoal(unit));
        unit.path = lanes.maneuver(unit.pos, unit.goal, unit.lastContact);
      }
      unit.repath = unit.spotted ? 1.5 + game.rng() * 0.5 : 2.8;
    }
    unit.waypoint = 0;
  }

  function walk(unit, dt) {
    unit.repath -= dt;
    if (unit.repath <= 0 || !unit.path.length) chooseRoute(unit);
    // At right-angle corners in the narrow pursuit lanes, reach the lane
    // center before turning. A wide arrival radius clips the inside wall.
    const arrival = unit.seesPlayer ? 0.38 : 0.10;
    while (unit.waypoint < unit.path.length &&
      unit.pos.distanceToSquared(unit.path[unit.waypoint]) < arrival * arrival) unit.waypoint++;
    const step = unit.path[unit.waypoint];
    if (!step) { unit.repath = 0; return 0; }
    velocity.subVectors(step, unit.pos); velocity.y = 0;
    if (velocity.lengthSq() < 0.001) return 0;
    const dodging = elapsed - unit.hitTime < 1.0;
    const speed = dodging ? 3.2 : unit.seesPlayer ? 2.35 : unit.spotted ? 2.65 : 1.55;
    velocity.clampLength(0, speed * dt).multiplyScalar(1 / Math.max(dt, 0.001));
    const routeX = velocity.x, routeZ = velocity.z;
    for (const neighbor of enemies) {
      if (neighbor === unit || !neighbor.alive) continue;
      // Give one unit right of way when several funnel into a narrow lane.
      // Mutual sidestepping otherwise pins the entire queue against the walls.
      if (!unit.seesPlayer && !neighbor.seesPlayer && unit.id < neighbor.id) continue;
      const dx = unit.pos.x - neighbor.pos.x, dz = unit.pos.z - neighbor.pos.z;
      const gap = Math.hypot(dx, dz);
      if (gap > 0.01 && gap < 2.8) {
        const force = (2.8 - gap) * 1.4 / gap;
        velocity.x += dx * force;
        velocity.z += dz * force;
      }
    }
    nextPoint.copy(unit.pos).addScaledVector(velocity, dt);
    if (!game.physics.nav.isWalkable(nextPoint.x, nextPoint.z)) {
      velocity.set(routeX, 0, routeZ);
      nextPoint.copy(unit.pos).addScaledVector(velocity, dt);
      if (!game.physics.nav.isWalkable(nextPoint.x, nextPoint.z)) { unit.repath = 0; return 0; }
    }
    if (!unit.seesPlayer) turn(unit, Math.atan2(velocity.x, velocity.z), dt);
    velocity.y = -2;
    const oldX = unit.pos.x, oldZ = unit.pos.z;
    game.physics.moveCapsule(unit.pos, velocity, dt, 1.1, 4.55, true);
    const moved = Math.hypot(unit.pos.x - oldX, unit.pos.z - oldZ);
    unit.step += moved * 2.8;
    unit.stallCheck -= dt;
    if (unit.stallCheck <= 0) {
      if (unit.stallOrigin.distanceToSquared(unit.pos) < 0.035) {
        unit.flank *= -1;
        unit.repath = 0;
      }
      unit.stallOrigin.copy(unit.pos); unit.stallCheck = 0.55;
    }
    return moved / Math.max(dt, 0.001);
  }

  function attack(unit, dt) {
    unit.cooldown -= dt;
    if (unit.seesPlayer) {
      turn(unit, Math.atan2(unit.lastContact.x - unit.pos.x, unit.lastContact.z - unit.pos.z), dt);
    }
    if (!unit.seesPlayer || unit.distance > 40) {
      unit.burst = 0;
      setMode(unit, unit.spotted ? 'chase' : 'patrol');
      return;
    }
    unit.warning.getWorldPosition(muzzle);
    const hitscanClear = () => game.physics.lineOfSight(muzzle, game.player.eye);
    if (unit.mode === 'burst') {
      unit.shotGap -= dt;
      if (unit.shotGap > 0) return;
      if (hitscanClear()) fire(unit);
      unit.shotGap = 0.15;
      if (--unit.burst <= 0) {
        setMode(unit, 'chase');
        unit.cooldown = 0.80 + game.rng() * 0.45;
      }
    } else if (unit.mode === 'charge') {
      unit.windup -= dt;
      unit.warning.scale.setScalar(1.4 + 0.55 * Math.cos(unit.windup * 28));
      if (unit.windup <= 0) {
        if (hitscanClear()) {
          fire(unit);
          setMode(unit, 'burst');
          unit.burst = unit.burstCount++ % 3 === 2 ? 2 : 1;
          unit.shotGap = 0.15;
        } else { setMode(unit, 'chase'); unit.cooldown = 0.10; }
      }
    } else if (unit.cooldown <= 0 && hitscanClear()) {
      unit.windup = rules.windup + (unit.id % 3) * 0.025;
      unit.aimPoint.copy(game.player.eye);
      unit.warning.scale.setScalar(1.7);
      setMode(unit, 'charge');
    } else setMode(unit, 'chase');
  }

  function moveUnit(unit, dt) {
    if (!unit.alive) {
      if (unit.root.visible) {
        unit.wreckAge += dt;
        unit.root.rotation.z = Math.min(1.43, unit.wreckAge * 1.9);
        unit.root.position.y = unit.home.y - Math.min(1.1, unit.wreckAge * 0.9);
        if (unit.wreckAge > 4) unit.root.visible = false;
      }
      return;
    }
    sense(unit, dt);
    unit.stepRate = walk(unit, dt);
    attack(unit, dt);
    unit.strideWeight += (Math.min(1, unit.stepRate / 2.35) - unit.strideWeight) * (1 - Math.exp(-12 * dt));
    const stride = Math.sin(unit.step);
    const motion = 0.38 * unit.strideWeight;
    unit.bones.legL.rotation.x = stride * motion;
    unit.bones.legR.rotation.x = -stride * motion;
    unit.bones.armL.rotation.x = -stride * motion * 0.65;
    const aiming = unit.mode === 'charge' || unit.mode === 'burst';
    const armPitch = aiming ? Math.atan2(unit.pos.y + 2.55 - unit.aimPoint.y, unit.distance) : 0.02 + stride * motion * 0.45;
    unit.bones.armR.rotation.x += (armPitch - unit.bones.armR.rotation.x) * (1 - Math.exp(-11 * dt));
    unit.bones.body.position.y = bodyPivotY + Math.abs(stride) * motion * 0.20;
    animateMechRig(unit.root, { stride: unit.step, amplitude: unit.strideWeight, fire: aiming ? 1 : 0 });
    unit.root.updateMatrixWorld(true);
  }

  function renderHud() {
    fields.time.textContent = clock(state.timeLeft);
    fields.remaining.textContent = (rules.enemies - state.kills) + ' / ' + rules.enemies;
    fields.health.textContent = number(game.player.health);
    fields.armor.textContent = number(state.armor);
    hpFill.style.transform = 'scaleX(' + game.player.health / rules.playerHP + ')';
    armorFill.style.transform = 'scaleX(' + state.armor / rules.playerArmor + ')';
    fields.time.parentElement.classList.toggle('urgent', state.timeLeft <= 30);
    fields.health.parentElement.classList.toggle('low', game.player.health <= 30);
    game.camera.updateMatrixWorld();
    for (const unit of enemies) {
      screen.copy(unit.pos); screen.y += 4.85;
      screen.project(game.camera);
      const visible = unit.alive && unit.seesPlayer && unit.distance <= 39 &&
        screen.z > -1 && screen.z < 1 && Math.abs(screen.x) <= 0.96 && Math.abs(screen.y) <= 0.94;
      unit.tag.hidden = !visible;
      if (visible) {
        unit.tag.style.left = (screen.x * 50 + 50) + '%';
        unit.tag.style.top = (50 - screen.y * 50) + '%';
      }
    }
  }

  function finish(reason) {
    if (state.phase !== 'playing') return;
    state.reason = reason;
    state.phase = 'result';
    changeState('mechResult');
    game.input.setGameplay(false); game.input.exitLock();
    game.player.enabled = false; game.weapon.setVisible(false);
    game.hud.clearRadio(); game.hud.show(false);
    hud.hidden = true;
    game.audio.setIntensity?.(0.15);
    fields.result.textContent = reason === 'win' ? '港区已肃清' : '围歼失败';
    fields['result-detail'].textContent = { win: '八架机甲已全部击毁。', dead: '生命耗尽，四号泊位失守。', timeout: '封锁已生效，作战时间耗尽。' }[reason];
    fields['result-kills'].textContent = state.kills + ' / ' + rules.enemies;
    fields['result-time'].textContent = clock(elapsed);
    const stats = game.combat.stats;
    fields['result-accuracy'].textContent = Math.round(100 * stats.hits / Math.max(1, stats.shots)) + '%';
    menus.show('mechResult');
  }

  function home() {
    state.active = false;
    state.phase = 'title';
    state.reason = null;
    document.body.classList.remove('mech-round');
    hud.hidden = true;
    for (const unit of enemies) { unit.root.visible = false; unit.tag.hidden = true; }
    pauseHome.hidden = true;
    restart.textContent = originalRestart;
    titleFade = 0.32;
    Object.assign(game.weapon, originalWeapon);
    game.player.reset(game.level.playerStart);
    game.render.post.flash = 0;
    changeState('title');
    game.input.setGameplay(false); game.input.exitLock();
    game.player.enabled = false; game.weapon.setVisible(false);
    game.hud.clearRadio(); game.hud.setMarkers([]); game.hud.show(false);
    game.fx.clear?.();
    game.audio.setPaused?.(false); game.audio.setIntensity?.(0.15);
    menus.show('title');
  }

  function update(dt) {
    if (state.phase !== 'playing') return false;
    if (state.kills === rules.enemies) { finish('win'); return false; }
    elapsed += dt;
    state.timeLeft = Math.max(0, rules.duration - elapsed);
    if (state.timeLeft <= 0) { finish('timeout'); return false; }
    for (const unit of enemies) {
      moveUnit(unit, dt);
      if (state.phase !== 'playing') return false;
    }
    hudTimer -= dt;
    if (hudTimer <= 0) { renderHud(); hudTimer = 0.04; }
    return true;
  }

  game.events.on('game:state', ({state: phase}) => {
    if (preview && phase !== 'title') preview.visible = false;
    if (state.active && phase === 'paused') state.phase = 'paused';
    if (state.active && phase === 'playing') state.phase = 'playing';
  });
  return { get active() { return state.active; }, state, rules, enemies,
    launch, home, update, raycast, absorbPlayer, finish, titleView };
}
