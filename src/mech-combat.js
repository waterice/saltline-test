// Port B4 skirmish. The builder embeds the Blender export and binds this mode
// to the same player, weapon, world collision and input used by Saltline.
function createMechCombat(game, menus, startPlaying, changeState) {
  const T = game.THREE;
  const meshData = __JAEGER_MESH__;
  const hitZones = Object.freeze({
    head:    { label: '头部', multiplier: 3, armored: true },
    body:    { label: '胸甲', multiplier: 1, armored: true },
    waist:   { label: '腰腹', multiplier: 1.25, armored: true },
    plating: { label: '外装甲', multiplier: .4, armored: true },
    arm:     { label: '手臂', multiplier: .65, armored: true },
    hand:    { label: '手掌', multiplier: .55, armored: false },
    leg:     { label: '腿部', multiplier: .8, armored: false },
    foot:    { label: '脚靴', multiplier: .5, armored: false },
  });
  for (const zone of Object.values(hitZones)) Object.freeze(zone);
  const rules = Object.freeze({
    enemies: 8, duration: 180, playerHP: 100, playerArmor: 100, enemyHP: 150, enemyArmor: 50,
    damage: 34, hitZones, armorFraction: 0.5,
    magazine: 30, reserve: 240, killAmmo: 15, rpm: 600, reload: 2.3, enemyDamage: 12, windup: 0.26,
    mechScale: 0.50,
  });
  const dimensions = { scale: rules.mechScale, height: 4.569 * rules.mechScale,
    radius: 1.1 * rules.mechScale, laneRadius: 1.16 * rules.mechScale, senseHeight: 2.9 * rules.mechScale };
  const locomotion = createMechLocomotion(T, meshData, dimensions.scale,
    (x, z, y) => game.physics.groundHeight(x, z, y));

  const menu = menus.root;
  const title = menu.querySelector('[data-s="title"]');
  const campaign = title.querySelector('[data-act="deploy"]');
  const pause = menu.querySelector('[data-s="paused"]');
  const restart = pause.querySelector('[data-act="restart"]');
  const originalRestart = restart.textContent;
  const originalWeapon = { damage: game.weapon.damage, rpm: game.weapon.rpm, name: game.weapon.name };
  const makeVector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const number = value => String(Math.max(0, Math.ceil(value)));
  const points = value => String(Math.round(value * 100) / 100);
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
      <p>每架机甲 ${rules.enemyHP} 生命、${rules.enemyArmor} 护甲。步枪基础伤害 ${rules.damage}。护甲吸收命中伤害的 ${rules.armorFraction * 100}%，直至耗尽。命中${Object.values(hitZones).filter(z => !z.armored).map(z => z.label).join('、')}直接扣生命。</p>
      <p class="mc-hit-caption">命中倍率与单发伤害（护甲吸收前）</p>
      <dl class="mc-hit-rules" aria-label="各部位倍率与单发伤害，护甲吸收前">${Object.values(hitZones).map(zone =>
        `<div><dt>${zone.label}</dt><dd>×${zone.multiplier} · ${points(rules.damage * zone.multiplier)}</dd></div>`).join('')}</dl>
      <p>弹匣 ${rules.magazine} 发，备用 ${rules.reserve} 发；每击毁一台机甲，补给 ${rules.killAmmo} 发备用弹。射速 ${rules.rpm} 发/分，换弹 ${rules.reload} 秒。移动时散布增大，停步或蹲下提高精度。</p>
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
    <div class="mc-enemies"></div><div class="mc-hit" hidden><strong data-mc="hit-zone"></strong><span data-mc="hit-loss"></span></div>
    <div class="mc-vitals">${['health','armor'].map((key, index) =>
      `<div class="mc-vital ${index ? 'mc-armor' : 'mc-hp'}"><span class="mc-label">${index ? '护甲' : '生命'}</span>
      <strong data-mc="${key}"></strong><span class="mc-track"><i></i></span></div>`).join('')}</div>`;
  game.hud.root.append(hud);
  const labels = hud.querySelector('.mc-enemies');
  const hitNotice = hud.querySelector('.mc-hit');
  const fields = Object.fromEntries([...hud.querySelectorAll('[data-mc]'), ...menu.querySelectorAll('[data-mc]')]
    .map(el => [el.dataset.mc, el]));
  const hpFill = hud.querySelector('.mc-hp .mc-track i');
  const armorFill = hud.querySelector('.mc-armor .mc-track i');
  const state = { active: false, phase: 'title', timeLeft: rules.duration, kills: 0, armor: rules.playerArmor, reason: null };
  const enemies = [];
  let elapsed = 0, hitNoticeUntil = 0;
  let prepared = false;
  let titleTime = 0;
  let titleFade = 0;
  let preview, previewRig, shadowTemplate, lanes, previewIndex = -1;
  const prefabs = [], previews = [], previewRigs = [], profiles = [];
  let hudTimer = 0, nextFocusCheck = 0, focusedUnit = null;
  const onscreen = [];
  const radioContact = makeVector();
  let radioTime = -Infinity;
  const bind = Object.fromEntries(meshData.parts.map(part => [part.name, makeVector(...part.pivot)]));
  const hip = bind.legL.clone().lerp(bind.legR, 0.5);
  const neutralPose = { stride: 0, amplitude: 0, forward: 0, side: 0, turn: 0, fire: 0, pitch: 0, gunYaw: 0, look: 0 };
  const titlePose = { ...neutralPose, fire: 0.78, pitch: -0.10, gunYaw: 0.075 };
  const torsoEuler = new T.Euler(0, 0, 0, 'YXZ'), torsoRotation = new T.Quaternion();
  const weightShift = makeVector();
  const upperParts = ['body', 'armL', 'armR', 'head'];
  const ray = new T.Raycaster();
  const aim = makeVector(), chest = makeVector(), muzzle = makeVector(), screen = makeVector();
  const focusOrigin = makeVector(), focusDirection = makeVector(), weaponMount = makeVector();
  const velocity = makeVector(), endpoint = makeVector(), direction = makeVector(), nextPoint = makeVector();

  function buildModel(variantId) {
    const root = createMechModel(T, meshData, variantId);
    root.scale.setScalar(dimensions.scale);
    return root;
  }

  function collectRig(root) {
    const bones = Object.fromEntries(root.children.map(group => [group.name, group]));
    for (const side of ['L', 'R']) for (const joint of ['knee', 'foot']) bones[joint + side] = root.getObjectByName(joint + side);
    return bones;
  }

  function poseMech(root, bones, pose, gait = null) {
    if (gait) locomotion.solve(gait);
    else gait = locomotion.staticPose(root, bones);
    const m = gait.motion, advance = m.arm;
    pose.armSwing = advance;
    const tilt = .055 + m.lean + .014 * pose.fire;
    const twist = -.06 + m.twist + .035 * advance;
    const roll = -.012 + m.bank - .015 * m.support;
    torsoRotation.setFromEuler(torsoEuler.set(tilt, twist, roll, 'YXZ'));
    weightShift.copy(gait.pelvis);
    // The exported upper groups are siblings. Rotate their shoulder and neck
    // sockets around the same hip pivot to keep the armor assembled as it turns.
    for (const name of upperParts) {
      bones[name].position.copy(bind[name]).sub(hip).applyQuaternion(torsoRotation).add(hip).add(weightShift);
    }
    bones.body.quaternion.copy(torsoRotation);
    bones.head.rotation.set(.05 + pose.pitch * pose.fire * .35 - tilt * .78,
      .06 + pose.look - m.twist * .7, .012 - roll * .85, 'YXZ');
    bones.armL.rotation.set(-.15 + .25 * advance, -.09 + .035 * m.side, -.09 - .02 * m.support, 'YXZ');
    const gunPitch = -.23 - .065 * advance;
    bones.armR.rotation.set(gunPitch + (pose.pitch - gunPitch - tilt) * pose.fire,
      -0.045 + (pose.gunYaw - twist + 0.045) * pose.fire, 0.055 - roll * pose.fire, 'YXZ');
    bones.head.quaternion.premultiply(torsoRotation);
    bones.armL.quaternion.premultiply(torsoRotation);
    bones.armR.quaternion.premultiply(torsoRotation);
    animateMechRig(root, pose);
    root.updateMatrixWorld(true);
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
    const root = prefabs[id].clone();
    const variant = MECH_VARIANTS[id];
    const bones = collectRig(root);
    const warning = new T.Mesh(new T.SphereGeometry(0.13, 7, 5),
      new T.MeshBasicMaterial({ color: 0xff5d20, toneMapped: false }));
    warning.name = 'charge light';
    warning.visible = false;
    warning.raycast = () => {};
    root.getObjectByName('muzzleSocket').add(warning);
    const tag = document.createElement('div');
    tag.className = 'mc-enemy';
    tag.hidden = true;
    const callsign = variant.name + ' ' + String(id + 1).padStart(2, '0');
    tag.innerHTML = `<div class="mc-enemy-top"><b class="mc-enemy-name">${callsign}</b><span class="mc-enemy-status"></span></div>
      <div class="mc-enemy-track hp"><i></i></div><div class="mc-enemy-track armor"><i></i></div>
      <span class="mc-enemy-readout"></span>`;
    labels.append(tag);
    const unit = {
      id, variantId: id, name: callsign, type: 'mech', root, pos: root.position, bones, pose: { ...neutralPose }, warning, hp: 0, armor: 0,
      alive: false, mode: 'patrol', home: makeVector(), goal: makeVector(), aimPoint: makeVector(), lastContact: makeVector(),
      velocity: makeVector(), acceleration: makeVector(), angularVelocity: 0,
      tag, marker: {}, profile: profiles[id], hpBar: tag.querySelector('.hp i'), armorBar: tag.querySelector('.armor i'),
      readout: tag.querySelector('.mc-enemy-readout'), status: tag.querySelector('.mc-enemy-status'),
      path: [], waypoint: 0, repath: 0, step: 0, cooldown: 0, windup: 0, burst: 0, shotGap: 0,
      spotted: false, seesPlayer: false, distance: 0, sense: 0, wreckAge: 0,
      damage(amount, hit, dir, part) { return takeHit(unit, amount, part); },
    };
    unit.shadow = attachShadow(root);
    unit.gait = locomotion.create(root, bones);
    unit.stallOrigin = makeVector();
    root.visible = false;
    game.scene.add(root);
    return unit;
  }

  function prepare() {
    if (prepared) return;
    for (let i = 0; i < rules.enemies; i++) {
      const prefab = buildModel(i);
      const bounds = new T.Box3().setFromObject(prefab);
      const tagHeight = bounds.max.y + 0.14;
      const muzzleOffset = prefab.getObjectByName('muzzleSocket').getWorldPosition(makeVector());
      profiles.push({ tagHeight, muzzleOffset,
        upperWidthRatio: 0.45 * (bounds.max.x - bounds.min.x) / (tagHeight * 0.52) });
      dimensions.height = Math.max(dimensions.height, bounds.max.y);
      prefabs.push(prefab);
      const model = prefab.clone();
      model.name = 'Breakwater title preview ' + i;
      model.visible = false;
      attachShadow(model);
      previews.push(model);
      previewRigs.push(collectRig(model));
      game.scene.add(model);
    }
    Object.freeze(dimensions);
    for (let i = 0; i < rules.enemies; i++) enemies.push(buildUnit(i));
    prepared = true;
  }

  function titleView(dt) {
    prepare();
    titleTime += dt;
    const index = Math.floor(titleTime / 5) % previews.length;
    if (index !== previewIndex) {
      if (preview) preview.visible = false;
      previewIndex = index;
      preview = previews[index];
      previewRig = previewRigs[index];
      title.querySelector('.m-eyebrow span:nth-child(2)').textContent = '敌机档案 · ' + MECH_VARIANTS[index].name;
    }
    preview.visible = true;
    titleFade = Math.max(0, titleFade - dt * 2);
    preview.position.set(-23.3, 0, 6);
    preview.rotation.y = -1.76 + Math.sin(titleTime * 0.20) * 0.035;
    titlePose.look = -0.12 + Math.sin(titleTime * 0.41) * 0.055;
    poseMech(preview, previewRig, titlePose);
    const c = game.camera;
    const aspect = Math.max(0.35, c.aspect);
    const portrait = T.MathUtils.clamp((1.35 - aspect) / 0.45, 0, 1);
    const fitDistance = 7.45 * Math.max(1, 1.14 / aspect);
    const distance = Math.min(11.75, fitDistance), back = distance - 7.45;
    // Keep the camera inside the entrance and widen the title lens once the
    // portrait window reaches the limit of that clear camera track.
    const lens = 2 * Math.atan(Math.tan(55 * Math.PI / 360) * fitDistance / distance) * 180 / Math.PI;
    if (!game.params.fov && Math.abs(c.fov - lens) > 0.001) { c.fov = lens; c.updateProjectionMatrix(); }
    // In a narrow panel the briefing occupies the upper half. Shift the
    // title projection down into its clear lower area without enlarging a unit.
    const viewY = -350 * portrait;
    if (portrait > 0) {
      if (!c.view?.enabled || Math.abs(c.view.offsetY - viewY) > 0.01 || Math.abs(c.view.fullWidth - aspect * 1000) > 0.01) {
        c.setViewOffset(aspect * 1000, 1000, 0, viewY, aspect * 1000, 1000);
      }
    } else if (c.view?.enabled) c.clearViewOffset();
    c.position.set(-30.6 - 0.98 * back, 1.65 + Math.sin(titleTime * 0.18) * 0.06, 7.5 + 0.20 * back);
    const offset = 0.48 * aspect * distance * Math.tan(c.fov * Math.PI / 360);
    c.lookAt(T.MathUtils.lerp(-21, preview.position.x - 0.20 * offset, portrait),
      T.MathUtils.lerp(2.1, 2.0, portrait) * dimensions.scale,
      T.MathUtils.lerp(2.35, preview.position.z - 0.98 * offset, portrait));
    game.render.post.fade = titleFade;
    return false;
  }

  function resetUnit(unit, pos) {
    unit.home.copy(pos);
    unit.pos.copy(pos);
    unit.velocity.set(0, 0, 0);
    unit.acceleration.set(0, 0, 0);
    unit.angularVelocity = 0;
    unit.goal.copy(pos);
    unit.stallOrigin.copy(pos);
    unit.lastContact.copy(pos);
    unit.stallCheck = 0.55;
    unit.root.rotation.set(0, Math.atan2(game.player.pos.x - pos.x, game.player.pos.z - pos.z), 0);
    Object.assign(unit, { hp: rules.enemyHP, armor: rules.enemyArmor, alive: true, mode: 'patrol',
      path: [], waypoint: 0, repath: 0, step: unit.id * 0.6,
      cooldown: 0.14 + (unit.id % 5) * 0.065, windup: 0, burst: 0, shotGap: 0, spotted: false,
      seesPlayer: false, sense: 0, distance: 0, wreckAge: 0, contactTime: -Infinity,
      hitTime: -Infinity, searchUntil: 0, burstCount: 0, flank: unit.id % 2 ? -1 : 1, stepRate: 0, strideWeight: 0 });
    unit.root.visible = true;
    unit.shadow.visible = true;
    unit.status.textContent = '';
    unit.tag.dataset.mode = 'patrol';
    unit.tag.removeAttribute('data-detail');
    unit.warning.visible = false;
    unit.tag.hidden = true;
    Object.assign(unit.pose, neutralPose, { stride: unit.step });
    locomotion.reset(unit.gait);
    poseMech(unit.root, unit.bones, unit.pose, unit.gait);
    updateTagText(unit);
  }

  // Verify a full-height mech fits here; the original navigation grid only knows player width.
  function fits(x, z) {
    if (!game.physics.nav.isWalkable(x, z)) return false;
    for (const box of game.physics.boxes) {
      if (box.bulletOnly || box.max.y < 0.4 || box.min.y > dimensions.height) continue;
      const dx = x - Math.max(box.min.x, Math.min(x, box.max.x));
      const dz = z - Math.max(box.min.z, Math.min(z, box.max.z));
      if (dx * dx + dz * dz < dimensions.laneRadius * dimensions.laneRadius) return false;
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
    const traffic = new Uint8Array(size), posts = [];
    const postEye = makeVector(), contactEye = makeVector(), postMuzzle = makeVector(), destination = makeVector();
    const neighbors = [-w, w, -1, 1];
    const ranges = [13, 19, 17, 24, 27, 29, 32, 34];
    const sectors = [0.17, 0.08, 1.38, -1.18, 0.92, -0.75, 0.33, -1.62];
    const xAt = i => minX + (i % w + 0.5) * cell;
    const zAt = i => minZ + (Math.floor(i / w) + 0.5) * cell;
    for (let i = 0; i < size; i++) valid[i] = !grid.blocked[i] && fits(xAt(i), zAt(i)) ? 1 : 0;
    const connected = new Uint8Array(size), entrance = nearest(game.player.pos);
    if (entrance >= 0) {
      connected[entrance] = 1; queue[0] = entrance;
      let read = 0, write = 1;
      while (read < write) {
        const node = queue[read++];
        for (const offset of neighbors) {
          const n = node + offset;
          if (!valid[n] || connected[n]) continue;
          connected[n] = 1; queue[write++] = n;
        }
      }
    }
    for (let row = 1; row < h - 1; row += 2) {
      for (let col = 1 + (row % 4 === 1 ? 0 : 1); col < w - 1; col += 2) {
        const i = row * w + col;
        if (connected[i]) posts.push({ x: xAt(i), z: zAt(i) });
      }
    }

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

    function markTraffic(x, z, radius) {
      const col = Math.floor((x - minX) / cell), row = Math.floor((z - minZ) / cell);
      const reach = Math.ceil(radius / cell);
      for (let rz = Math.max(0, row - reach); rz <= Math.min(h - 1, row + reach); rz++) {
        for (let cx = Math.max(0, col - reach); cx <= Math.min(w - 1, col + reach); cx++) {
          const i = rz * w + cx;
          if ((xAt(i) - x) ** 2 + (zAt(i) - z) ** 2 <= radius * radius) traffic[i] = 1;
        }
      }
    }

    function path(start, end, completeOnly = false, unit = null) {
      const first = nearest(start), target = nearest(end);
      if (first < 0) return [];
      if (unit) {
        traffic.fill(0);
        for (const other of enemies) {
          if (other === unit || !other.alive) continue;
          markTraffic(other.pos.x, other.pos.z, 1.85);
          const step = other.path[other.waypoint];
          if (step) {
            const dx = step.x - other.pos.x, dz = step.z - other.pos.z;
            const t = Math.min(1, 2.8 / Math.max(0.01, Math.hypot(dx, dz)));
            markTraffic(other.pos.x + dx * t, other.pos.z + dz * t, 1.25);
          }
        }
      }
      // Prefer a route around traffic. A single-width aisle falls back to its
      // physical path and the followers yield instead of taking the same space.
      let closest = first;
      for (let avoid = unit ? 1 : 0; avoid >= 0; avoid--) {
        parents.fill(-1); parents[first] = first; queue[0] = first;
        let read = 0, write = 1, distance = Infinity;
        while (read < write) {
          const node = queue[read++];
          const d = (xAt(node) - end.x) ** 2 + (zAt(node) - end.z) ** 2;
          if (d < distance) { distance = d; closest = node; }
          if (node === target) { closest = node; break; }
          for (const offset of neighbors) {
            const n = node + offset;
            if (!valid[n] || parents[n] !== -1 || (avoid && traffic[n] && n !== target)) continue;
            parents[n] = node; queue[write++] = n;
          }
        }
        if (closest === target) break;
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
    function clearMuzzle(x, y, z, fx, fz, offset, from, to) {
      postMuzzle.set(x + fz * offset.x + fx * offset.z, y + offset.y, z - fx * offset.x + fz * offset.z);
      return game.physics.lineOfSight(from, postMuzzle) && game.physics.lineOfSight(postMuzzle, to);
    }

    function post(unit) {
      const target = unit.lastContact;
      const rank = enemies.reduce((n, other) => n + (other.alive && other.id < unit.id ? 1 : 0), 0);
      const range = ranges[rank], minimum = rank < 2 ? 8.5 : rank === 2 ? 13 : 20;
      const toX = minX + w * cell * 0.5 - target.x, toZ = minZ + h * cell * 0.5 - target.z;
      const fromCenter = Math.hypot(toX, toZ);
      const bearing = fromCenter > 7 ? Math.atan2(toZ, toX) + sectors[unit.id] :
        Math.atan2(unit.home.z - target.z, unit.home.x - target.x);
      const maneuvering = unit.seesPlayer || unit.pos.distanceToSquared(unit.goal) < 25;
      const side = maneuvering ? unit.flank * (elapsed - unit.hitTime < 1.3 ? 5.4 : 3.9) : 0;
      const aimX = target.x + Math.cos(bearing) * range - Math.sin(bearing) * side;
      const aimZ = target.z + Math.sin(bearing) * range + Math.cos(bearing) * side;
      contactEye.copy(target); contactEye.y += 1.62;
      let best = null, bestCost = Infinity;
      for (const point of posts) {
        const d = Math.hypot(point.x - target.x, point.z - target.z);
        if (d < minimum || d > 38.5) continue;
        const travel = Math.hypot(point.x - unit.pos.x, point.z - unit.pos.z);
        let cost = Math.hypot(point.x - aimX, point.z - aimZ) + 0.85 * Math.abs(d - range) + 0.10 * travel;
        if (maneuvering) cost += 3.4 * Math.max(0, 3.0 - travel);
        if (cost >= bestCost) continue;
        for (const other of enemies) {
          if (!other.alive || other === unit) continue;
          const goalGap = Math.hypot(point.x - other.goal.x, point.z - other.goal.z);
          const bodyGap = Math.hypot(point.x - other.pos.x, point.z - other.pos.z);
          cost += 3.1 * Math.max(0, 7.5 - goalGap) + 2.3 * Math.max(0, 6.0 - bodyGap);
        }
        if (cost >= bestCost) continue;
        postEye.set(point.x, unit.pos.y + dimensions.senseHeight, point.z);
        const fx = (target.x - point.x) / d, fz = (target.z - point.z) / d;
        if (!game.physics.lineOfSight(postEye, contactEye) || !clearMuzzle(point.x, unit.pos.y, point.z,
          fx, fz, unit.profile.muzzleOffset, postEye, contactEye)) cost += rank < 3 || unit.seesPlayer ? 25 : 9;
        if (cost < bestCost) { best = point; bestCost = cost; }
      }
      if (!best) return [];
      destination.set(best.x, unit.pos.y, best.z);
      return path(unit.pos, destination, false, unit);
    }
    // Sample the connected grid once. Opening contacts need a clear view of
    // the entrance. The six other regions stage their units behind the stacks.
    const near = [], far = [], regions = Array.from({ length: 6 }, () => []);
    const start = game.player.pos;
    const openingMount = makeVector();
    const openers = enemies.slice(0, 2).map(unit => {
      // These roots are still at the origin. Read the actual gun and shoulder
      // in the ready pose used by resetUnit, including each kit's attachments.
      poseMech(unit.root, unit.bones, neutralPose);
      const shoulder = unit.bones.armR.getWorldPosition(makeVector());
      shoulder.x *= 0.5; shoulder.z *= 0.5;
      return { shoulder, muzzle: unit.warning.getWorldPosition(makeVector()) };
    });
    for (const point of posts) {
      const { x, z } = point, dx = x - start.x, dz = z - start.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 10) continue;
      const y = game.physics.groundHeight(x, z, 0.4);
      if (y < -0.5) continue;
      const spawn = { x, y, z, distance };
      postEye.set(x, y + dimensions.senseHeight, z);
      if (game.physics.lineOfSight(postEye, game.player.eye)) {
        if (distance > 26) continue;
        const fx = -dx / distance, fz = -dz / distance;
        for (let id = 0; id < 2; id++) {
          if (id === 0 ? distance > 16 : distance < 16) continue;
          const { shoulder, muzzle } = openers[id];
          openingMount.set(x + fz * shoulder.x + fx * shoulder.z, y + shoulder.y,
            z - fx * shoulder.x + fz * shoulder.z);
          if (clearMuzzle(x, y, z, fx, fz, muzzle, openingMount, game.player.eye)) {
            (id === 0 ? near : far).push(spawn);
          }
        }
      } else if (distance >= 20) {
        let region;
        if (z >= 11) region = x < -3 ? 0 : 1;
        else if (z <= -9) region = x < -3 ? 2 : 3;
        else region = x >= 12 ? 4 : 5;
        regions[region].push(spawn);
      }
    }
    // Keep a deployment sequence independent of effects, frame timing and
    // the upstream game's fixed default seed. An explicit seed replays it.
    const explicitSeed = Number(game.params.seed);
    let deploySeed = game.params.seed != null && Number.isFinite(explicitSeed)
      ? explicitSeed >>> 0 : Math.floor(Math.random() * 4294967296);
    function shuffle(items) {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        deploySeed = (Math.imul(deploySeed, 1664525) + 1013904223) >>> 0;
        const j = Math.floor((deploySeed / 4294967296) * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
    return { path, post, near, far, regions, shuffle };
  }

  function placement() {
    const { near, far, regions, shuffle } = lanes;
    const pools = [near, far, ...shuffle(regions)].map(shuffle);
    const chosen = [], start = game.player.pos;
    const minDot = Math.cos(27 * Math.PI / 180), maxDot = Math.cos(8 * Math.PI / 180);
    function choose(index) {
      if (index === pools.length) return true;
      for (const p of pools[index]) {
        if (chosen.some(q => (q.x - p.x) ** 2 + (q.z - p.z) ** 2 < 8 ** 2)) continue;
        if (index === 1) {
          const first = chosen[0];
          const dot = ((first.x - start.x) * (p.x - start.x) + (first.z - start.z) * (p.z - start.z))
            / (first.distance * p.distance);
          if (dot < minDot || dot > maxDot) continue;
        }
        chosen.push(p);
        if (choose(index + 1)) return true;
        chosen.pop();
      }
      return false;
    }
    if (!pools.every(pool => pool.length) || !choose(0)) throw new Error('No connected deployment fits the port');
    return chosen.map(p => makeVector(p.x, p.y, p.z));
  }

  function launch() {
    prepare();
    if (preview) preview.visible = false;
    state.active = true;
    state.phase = 'playing';
    state.reason = null;
    state.kills = 0;
    state.armor = rules.playerArmor;
    state.timeLeft = rules.duration;
    elapsed = 0;
    hitNotice.hidden = true;
    radioTime = -Infinity;
    hudTimer = 0;
    nextFocusCheck = 0;
    focusedUnit = null;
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
    const spawns = placement();
    enemies.forEach((unit, i) => resetUnit(unit, spawns[i]));
    const first = enemies[0];
    const p = game.player;
    p.yaw = Math.atan2(p.pos.z - first.pos.z, first.pos.x - p.pos.x) - Math.PI / 2;
    p.pitch = Math.atan2(first.pos.y + 2.85 * dimensions.scale - p.eye.y, Math.hypot(first.pos.x - p.pos.x, first.pos.z - p.pos.z));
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
    const zone = Object.hasOwn(hitZones, part) ? hitZones[part] : hitZones.body;
    const raw = amount * zone.multiplier;
    const saved = reduceDamage(raw, unit.armor, !zone.armored);
    const lost = Math.min(unit.hp, raw - saved);
    unit.armor -= saved;
    unit.hp -= lost;
    fields['hit-zone'].textContent = zone.label;
    fields['hit-loss'].textContent = '生命 −' + points(lost) + ' · 护甲 −' + points(saved);
    hitNoticeUntil = elapsed + .85;
    hitNotice.hidden = false;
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
    game.weapon.reserve += rules.killAmmo;
    const remaining = enemies.filter(other => other.alive);
    if (remaining.length === 1) {
      const last = remaining[0].pos;
      const zone = last.z < -8 ? '北侧仓库' : last.x > 17 ? '东侧码头' : last.z > 14 ? '南侧堆场' : '中央堆场';
      game.hud.radio('还剩一架，最后目击位置：' + zone + '。', 3.8);
    } else if (remaining.length > 1) {
      game.hud.radio('目标击毁，补给 ' + rules.killAmmo + ' 发备用弹。', 1.8);
    }
    const center = unit.pos.clone(); center.y += 2.5 * dimensions.scale;
    game.fx.explosion?.(center, 1.05 * dimensions.scale);
    game.events.emit('enemy:killed', { enemy: unit, pos: center, type: 'mech' });
    return true;
  }

  const jointHitPoint = makeVector();
  function hitZone(hit, unit) {
    // Both imported castings and kit meshes are direct children of their
    // owning joint. Invert the mesh transform to undo pose AND variant scaling.
    const mesh = hit.object, joint = mesh.parent.name;
    if (joint === 'body' || joint === 'armL' || joint === 'armR' || joint === 'elbowR') {
      mesh.worldToLocal(jointHitPoint.copy(hit.point)).add(bind[joint]);
      if (joint === 'body') return jointHitPoint.y < 3.30 ? 'waist' : 'body';
      if (joint === 'elbowR') return mesh.name.endsWith('field kit') || jointHitPoint.z > .30 ? 'plating' : 'arm';
      return jointHitPoint.y >= 3.76 && Math.abs(jointHitPoint.x) >= 1.03 ? 'plating' : 'arm';
    }
    if (joint === 'head') return 'head';
    if (joint === 'handL') return 'hand';
    if (joint === 'footL' || joint === 'footR') return 'foot';
    if (joint === 'elbowL') {
      // These two kits consist of a tower shield or an external forearm cutter.
      if (mesh.name.endsWith('field kit') && (unit.variantId === 1 || unit.variantId === 3)) return 'plating';
      return 'arm';
    }
    if (joint === 'legL' || joint === 'legR' || joint === 'kneeL' || joint === 'kneeR') return 'leg';
    return 'body';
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
    const part = hitZone(closest, target);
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
    game.fx.muzzleFlash?.(muzzle, direction, { scale: 1.35 * dimensions.scale });
    game.render.lightPool?.flash(muzzle, 0xff9b54, 28, 8, 0.08);
    game.events.emit('enemy:fire', { enemy: unit, pos: muzzle, dir: direction, type: 'hound' });
  }

  function turn(unit, heading, dt) {
    if (dt <= 0) return;
    const yaw = unit.root.rotation.y;
    if (unit.seesPlayer) {
      // Let the hips lead a strafe slightly while the upper rig tracks the contact.
      const sideSpeed = unit.velocity.x * Math.cos(heading) - unit.velocity.z * Math.sin(heading);
      heading += T.MathUtils.clamp(sideSpeed * 0.18, -0.34, 0.34);
    }
    const diff = Math.atan2(Math.sin(heading - yaw), Math.cos(heading - yaw));
    const maxRate = unit.seesPlayer ? 3.65 : 2.85, response = unit.seesPlayer ? 16 : 12;
    const desired = T.MathUtils.clamp(diff * 5.8, -maxRate, maxRate);
    const rate = unit.angularVelocity + T.MathUtils.clamp(desired - unit.angularVelocity, -response * dt, response * dt);
    let change = rate * dt;
    if (change * diff > 0 && Math.abs(change) > Math.abs(diff)) change = diff;
    unit.root.rotation.y += change;
    unit.angularVelocity = change / dt;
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
    chest.copy(unit.pos); chest.y += dimensions.senseHeight;
    unit.distance = chest.distanceTo(game.player.eye);
    const previouslyVisible = unit.seesPlayer;
    unit.seesPlayer = unit.distance < 57 && game.physics.lineOfSight(chest, game.player.eye);
    if (unit.seesPlayer) {
      remember(unit, game.player.pos, elapsed);
      radioContact.copy(game.player.pos); radioTime = elapsed;
      if (!previouslyVisible) {
        unit.cooldown = Math.min(unit.cooldown, 0.17 + (unit.id % 3) * 0.055);
        if (unit.pos.distanceToSquared(unit.goal) < 25) unit.repath = 0;
      }
    } else {
      // Crossing the edge of a sightline must not repeatedly reverse a trip
      // down a longer route to the unit's already reserved post.
      // Other units can share an observed position. Behind solid cover they
      // search that last report, never a continuously sampled hidden player.
      if (elapsed >= 0.7 * unit.id && radioTime > unit.contactTime + 0.55 && elapsed - radioTime < 4) {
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
    for (let i = 0; i < 10; i++) {
      const p = game.physics.nav.randomPoint(unit.home, 6);
      if (fits(p.x, p.z) && p.distanceToSquared(unit.pos) > 5 &&
        !enemies.some(other => other !== unit && other.alive && other.goal.distanceToSquared(p) < 20)) return p;
    }
    return unit.home;
  }

  function chooseRoute(unit) {
    if (unit.spotted) {
      const atPost = unit.pos.distanceToSquared(unit.goal) < 25;
      unit.path = lanes.post(unit);
      if (unit.seesPlayer || atPost) unit.flank *= -1;
      unit.repath = (unit.seesPlayer ? 2.5 : 3.8) + game.rng() * 0.75;
    } else {
      unit.path = lanes.path(unit.pos, patrolGoal(unit), false, unit);
      unit.repath = 3.0 + game.rng() * 1.2;
    }
    const end = unit.path[unit.path.length - 1];
    unit.goal.copy(end || unit.pos);
    unit.waypoint = 0;
  }

  function respectSpacing(unit, v) {
    for (const neighbor of enemies) {
      if (neighbor === unit || !neighbor.alive) continue;
      const dx = unit.pos.x - neighbor.pos.x, dz = unit.pos.z - neighbor.pos.z;
      const gap = Math.hypot(dx, dz);
      if (gap <= 0.01 || gap >= 4.1) continue;
      const closing = -(v.x * dx + v.z * dz) / gap;
      const excess = closing - Math.max(0, (gap - 2.2) * 1.8);
      if (excess > 0) { v.x += dx * excess / gap; v.z += dz * excess / gap; }
    }
  }

  function walk(unit, dt) {
    if (dt <= 0) return unit.velocity.length();
    unit.repath -= dt;
    if (unit.repath <= 0) {
      chooseRoute(unit);
      const [first, second] = unit.path;
      if (second) {
        // A replan starts at the nearest grid center, sometimes behind a unit
        // already on that same corridor. Don't make it retrace the last step.
        const ax = second.x - first.x, az = second.z - first.z;
        const px = unit.pos.x - first.x, pz = unit.pos.z - first.z;
        if (px * ax + pz * az >= 0 && Math.abs(px * az - pz * ax) < .14 * Math.hypot(ax, az)) unit.waypoint++;
      }
    }
    let step = unit.path[unit.waypoint];
    while (step && Math.hypot(step.x - unit.pos.x, step.z - unit.pos.z) < .10) step = unit.path[++unit.waypoint];
    const dodging = elapsed - unit.hitTime < 1.0;
    const braking = 7.8;
    let routeX = 0, routeZ = 0, speed = 0;
    if (step) {
      const dx = step.x - unit.pos.x, dz = step.z - unit.pos.z, distance = Math.hypot(dx, dz);
      routeX = dx / distance; routeZ = dz / distance;
      const yaw = unit.root.rotation.y, forward = routeX * Math.sin(yaw) + routeZ * Math.cos(yaw);
      speed = dodging ? 3.2 : unit.seesPlayer ? 2.35 : unit.spotted ? 2.65 : 1.55;
      // A loaded hip covers less ground sideways and backwards than forwards.
      const lateral = 1 - Math.abs(forward);
      speed *= 1 - lateral * (dodging ? .18 : .31) - Math.max(0, -forward) * .28;
      const next = unit.path[unit.waypoint + 1];
      let exitSpeed = 0;
      if (next) {
        const nx = next.x - step.x, nz = next.z - step.z;
        const alignment = (routeX * nx + routeZ * nz) / Math.max(.001, Math.hypot(nx, nz));
        exitSpeed = speed * Math.max(0, .28 + .72 * alignment);
      }
      // Budget braking distance before the intersection, including the final post.
      speed = Math.min(speed, Math.sqrt(exitSpeed * exitSpeed + 2 * braking * Math.max(0, distance - .055)));
    }
    const previous = unit.velocity;
    velocity.set(routeX * speed, 0, routeZ * speed).sub(previous);
    const acceleration = velocity.dot(previous) < 0 ? braking : dodging ? 7.4 : 4.8;
    velocity.clampLength(0, acceleration * dt).add(previous);
    respectSpacing(unit, velocity);
    if (velocity.lengthSq() > 0) {
      nextPoint.copy(unit.pos).addScaledVector(velocity, dt);
      if (!fits(nextPoint.x, nextPoint.z)) {
        // Adjacent valid grid centers can still graze a bollard between them.
        // Project along the obstacle with the existing swept capsule solver.
        nextPoint.copy(unit.pos);
        game.physics.moveCapsule(nextPoint, velocity, dt, dimensions.laneRadius + .0003, dimensions.height, true);
        velocity.set((nextPoint.x - unit.pos.x) / dt, 0, (nextPoint.z - unit.pos.z) / dt);
        respectSpacing(unit, velocity);
        nextPoint.copy(unit.pos).addScaledVector(velocity, dt);
        if (!fits(nextPoint.x, nextPoint.z)) {
          // A baked grid edge can also forbid empty space: fall back to the lane.
          const along = Math.max(0, Math.min(speed, velocity.x * routeX + velocity.z * routeZ));
          velocity.set(routeX * along, 0, routeZ * along);
          respectSpacing(unit, velocity);
          nextPoint.copy(unit.pos).addScaledVector(velocity, dt);
          if (!fits(nextPoint.x, nextPoint.z)) { velocity.set(0, 0, 0); unit.repath = Math.min(unit.repath, .20); }
        }
      }
    }
    velocity.y = -2;
    const oldX = unit.pos.x, oldZ = unit.pos.z;
    game.physics.moveCapsule(unit.pos, velocity, dt, dimensions.radius, dimensions.height, true);
    // Measure the resolved root. A wall or another unit can absorb part of the intent.
    velocity.set((unit.pos.x - oldX) / dt, 0, (unit.pos.z - oldZ) / dt);
    unit.acceleration.subVectors(velocity, previous).multiplyScalar(1 / dt);
    previous.copy(velocity);
    const actualSpeed = previous.length();
    if (!unit.seesPlayer) turn(unit, step ? Math.atan2(routeX, routeZ) : unit.root.rotation.y, dt);
    unit.step += actualSpeed * dt * 2.8;
    if (step) unit.stallCheck -= dt;
    if (step && unit.stallCheck <= 0) {
      if (unit.stallOrigin.distanceToSquared(unit.pos) < 0.035) {
        unit.flank *= -1;
        unit.repath = 0;
      }
      unit.stallOrigin.copy(unit.pos); unit.stallCheck = 0.55;
    }
    return actualSpeed;
  }

  function attack(unit, dt) {
    unit.cooldown -= dt;
    if (!unit.seesPlayer || unit.distance > 40) {
      unit.burst = 0;
      setMode(unit, unit.spotted ? 'chase' : 'patrol');
      return;
    }
    unit.warning.getWorldPosition(muzzle);
    const hitscanClear = () => {
      // Start inside the chassis. A barrel poking through a crate must not
      // fire even when its tip has a clear line out on the opposite side.
      unit.bones.armR.getWorldPosition(weaponMount);
      weaponMount.x = (weaponMount.x + unit.pos.x) * 0.5;
      weaponMount.z = (weaponMount.z + unit.pos.z) * 0.5;
      return game.physics.lineOfSight(weaponMount, muzzle) && game.physics.lineOfSight(muzzle, game.player.eye);
    };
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
        unit.root.position.y = unit.home.y - Math.min(1.1, unit.wreckAge * 0.9) * dimensions.scale;
        if (unit.wreckAge > 4) unit.root.visible = false;
      }
      return;
    }
    const fromX = unit.pos.x, fromZ = unit.pos.z, fromYaw = unit.root.rotation.y;
    sense(unit, dt);
    unit.stepRate = walk(unit, dt);
    if (unit.seesPlayer) turn(unit, Math.atan2(unit.lastContact.x - unit.pos.x, unit.lastContact.z - unit.pos.z), dt);
    unit.strideWeight += (Math.min(1, unit.stepRate / 2.35) - unit.strideWeight) * (1 - Math.exp(-12 * dt));
    const pose = unit.pose, yaw = unit.root.rotation.y;
    const speedScale = 1 / Math.max(dt * 2.35, 0.001), blend = 1 - Math.exp(-9 * dt);
    const dx = (unit.pos.x - fromX) * speedScale, dz = (unit.pos.z - fromZ) * speedScale;
    const clamp = T.MathUtils.clamp;
    pose.stride = unit.step;
    pose.amplitude = unit.strideWeight;
    pose.forward += (clamp(dx * Math.sin(yaw) + dz * Math.cos(yaw), -1, 1) - pose.forward) * blend;
    pose.side += (clamp(dx * Math.cos(yaw) - dz * Math.sin(yaw), -1, 1) - pose.side) * blend;
    pose.turn += (clamp((yaw - fromYaw) / Math.max(4.2 * dt, 0.001), -1, 1) - pose.turn) * blend;
    const aiming = unit.mode === 'charge' || unit.mode === 'burst';
    pose.fire += ((aiming ? 1 : unit.seesPlayer ? 0.48 : 0) - pose.fire) * (1 - Math.exp(-13 * dt));
    if (unit.seesPlayer) {
      unit.warning.getWorldPosition(muzzle);
      const target = aiming ? unit.aimPoint : game.player.eye;
      const x = target.x - muzzle.x, z = target.z - muzzle.z;
      const angle = Math.atan2(x, z) - yaw;
      pose.gunYaw = clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -0.5, 0.5);
      pose.pitch = clamp(Math.atan2(muzzle.y - target.y, Math.hypot(x, z)), -0.4, 0.45);
    }
    locomotion.update(unit.gait, unit.velocity, unit.acceleration, unit.angularVelocity, dt);
    poseMech(unit.root, unit.bones, pose, unit.gait);
    // Shoot from the pose drawn this frame, after the torso/arm inertia and
    // collision-aware turn have moved the muzzle into its final position.
    attack(unit, dt);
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
    if (elapsed >= nextFocusCheck) {
      nextFocusCheck = elapsed + 0.12;
      game.camera.getWorldPosition(focusOrigin);
      game.camera.getWorldDirection(focusDirection);
      const wall = game.physics.raycast(focusOrigin, focusDirection, 39);
      focusedUnit = raycast(focusOrigin, focusDirection, wall ? wall.dist : 39)?.enemy;
    }
    onscreen.length = 0;
    const width = hud.clientWidth, height = hud.clientHeight;
    for (const unit of enemies) {
      const { tagHeight, upperWidthRatio } = unit.profile;
      screen.copy(unit.pos); screen.y += tagHeight;
      screen.project(game.camera);
      const visible = unit.alive && unit.seesPlayer && unit.distance <= 39 &&
        screen.z > -1 && screen.z < 1 && Math.abs(screen.x) <= 0.96 && Math.abs(screen.y) <= 0.94;
      unit.tag.hidden = !visible;
      if (visible) {
        const m = unit.marker;
        m.x = (0.5 + screen.x * 0.5) * width;
        m.top = (0.5 - screen.y * 0.5) * height;
        m.depth = screen.z;
        m.detail = unit === focusedUnit || elapsed - unit.hitTime < 1.25;
        screen.copy(unit.pos); screen.y += tagHeight * 0.48;
        screen.project(game.camera);
        m.bottom = (0.5 - screen.y * 0.5) * height;
        m.halfBody = Math.abs(m.bottom - m.top) * upperWidthRatio;
        onscreen.push(unit);
      }
    }
    onscreen.sort((a, b) => a.marker.depth - b.marker.depth);
    for (let i = 0; i < onscreen.length; i++) {
      const unit = onscreen[i], m = unit.marker;
      let anchorY = m.top;
      const labelHalf = m.detail ? 44 : 34, labelHeight = m.detail ? 32 : 18;
      for (let j = 0; j < i; j++) {
        const near = onscreen[j], n = near.marker, dx = Math.abs(m.x - n.x);
        const behindBody = dx < labelHalf + n.halfBody && anchorY - 5 > n.top && anchorY - 5 - labelHeight < n.bottom;
        const overLabel = !near.tag.hidden && dx < labelHalf + (n.detail ? 44 : 34) &&
          anchorY - 5 > n.labelTop && anchorY - 5 - labelHeight < n.labelBottom;
        if (!behindBody && !overLabel) continue;
        if (!m.detail) { unit.tag.hidden = true; break; }
        anchorY = Math.min(anchorY, near.tag.hidden ? n.top : n.labelTop);
      }
      if (unit.tag.hidden) continue;
      m.labelBottom = anchorY - 5; m.labelTop = m.labelBottom - labelHeight;
      unit.tag.toggleAttribute('data-detail', m.detail);
      unit.tag.style.left = m.x + 'px'; unit.tag.style.top = anchorY + 'px';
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
    if (!hitNotice.hidden && elapsed >= hitNoticeUntil) hitNotice.hidden = true;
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
    if (phase !== 'title' && game.camera.view?.enabled) game.camera.clearViewOffset();
    if (state.active && phase === 'paused') state.phase = 'paused';
    if (state.active && phase === 'playing') state.phase = 'playing';
  });
  return { get active() { return state.active; }, state, rules, enemies,
    launch, home, update, raycast, absorbPlayer, finish, titleView };
}
