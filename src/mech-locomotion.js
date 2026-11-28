// A planted sole is a world-space constraint, independent of navigation.
// The two-segment legs solve to it; the ankle keeps the boot level while the
// knee bends. This is procedural locomotion, not a prerecorded/mocap clip.
function createMechLocomotion(T, meshData, scale, groundHeight) {
  const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
  const clamp = T.MathUtils.clamp, up = V(0, 1, 0), forward = V(0, 0, 1), right = V(1, 0, 0);
  const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
  const smooth = t => t * t * t * (t * (t * 6 - 15) + 10);
  const bind = Object.fromEntries(meshData.parts.map(p => [p.name, V(...p.pivot)]));
  const rigs = ['L', 'R'].map(side => {
    const thigh = bind['knee' + side].clone().sub(bind['leg' + side]);
    const shin = bind['foot' + side].clone().sub(bind['knee' + side]);
    return { side, hip: bind['leg' + side], thigh, shin, a: thigh.length(), b: shin.length(),
      thighBasis: basis(thigh, forward).invert(), shinBasis: basis(shin, forward).invert() };
  });
  // All scratch storage is local to this combat controller, never put in
  // Object3D.userData (Three clones that object through JSON).
  const rootQ = new T.Quaternion(), invRootQ = new T.Quaternion();
  const footQ = new T.Quaternion(), pitchQ = new T.Quaternion();
  const upperQ = new T.Quaternion(), lowerQ = new T.Quaternion();
  const ankle = V(), knee = V(), hip = V(), line = V(), pole = V(), segment = V(), local = V();
  const groundPoint = V();
  const axes = [V(), V(), V()], matrix = new T.Matrix4();

  function basis(direction, preferred) {
    const y = direction.clone().normalize();
    const z = preferred.clone().addScaledVector(y, -preferred.dot(y)).normalize();
    const x = V().crossVectors(y, z).normalize();
    return new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
  }

  function segmentRotation(out, direction, preferred, rest) {
    axes[1].copy(direction).normalize();
    axes[2].copy(preferred).addScaledVector(axes[1], -preferred.dot(axes[1])).normalize();
    axes[0].crossVectors(axes[1], axes[2]).normalize();
    return out.setFromRotationMatrix(matrix.makeBasis(...axes)).multiply(rest);
  }

  function create(root, bones) {
    const feet = rigs.map(rig => {
      const mesh = bones['foot' + rig.side].children.find(child => child.isMesh);
      const box = mesh.geometry.boundingBox;
      const sole = V((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
      // Measure only the actual outsole. The heel hoses and ankle armor can
      // extend beyond the contact patch, but must not change the IK target.
      const p = mesh.geometry.attributes.position;
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < p.count; i++) if (p.getY(i) <= box.min.y + .008) {
        minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i));
        minZ = Math.min(minZ, p.getZ(i)); maxZ = Math.max(maxZ, p.getZ(i));
      }
      sole.x = (minX + maxX) / 2; sole.z = (minZ + maxZ) / 2;
      const corners = [];
      for (const x of [minX, maxX]) for (const z of [minZ, maxZ]) corners.push(V(x - sole.x, 0, z - sole.z).multiplyScalar(scale));
      const stance = bind['foot' + rig.side].clone().add(sole).multiplyScalar(scale);
      stance.y = 0;
      return { rig, sole, stance, corners, halfLength: (maxZ - minZ) * scale / 2,
        anchor: V(), position: V(), start: V(), target: V(), ankle: V(), orientation: new T.Quaternion(),
        yaw: 0, startYaw: 0, targetYaw: 0, pitch: 0, swing: false, progress: 0, duration: .35, lift: .1 };
    });
    return { root, bones, feet, pelvis: V(), lastRoot: V(), last: 1, time: 0, rest: 0,
      initialized: false, impact: 0, steps: 0,
      motion: { forward: 0, side: 0, lean: 0, bank: 0, twist: 0, arm: 0, support: 0 } };
  }

  function soleGround(gait, foot, point) {
    const reference = gait.root.position.y + .35;
    let height = groundHeight(point.x, point.z, reference);
    footQ.setFromAxisAngle(up, foot.yaw);
    pitchQ.setFromAxisAngle(right, foot.pitch); footQ.multiply(pitchQ);
    // A boot can straddle the edge of a deck plate even when its center is
    // over low ground. Support the whole footprint, including heel and toe.
    for (const corner of foot.corners) {
      groundPoint.copy(corner).applyQuaternion(footQ).add(point);
      height = Math.max(height, groundHeight(groundPoint.x, groundPoint.z, reference));
    }
    return height;
  }

  function nominal(gait, foot, out, lead = 0, velocity = null, yawLead = 0) {
    const yaw = gait.root.rotation.y + yawLead, s = Math.sin(yaw), c = Math.cos(yaw);
    out.set(gait.root.position.x + foot.stance.x * c + foot.stance.z * s,
      gait.root.position.y, gait.root.position.z - foot.stance.x * s + foot.stance.z * c);
    if (velocity) out.addScaledVector(velocity, lead);
    return out;
  }

  function reset(gait) {
    for (const foot of gait.feet) {
      nominal(gait, foot, foot.anchor);
      foot.yaw = foot.startYaw = foot.targetYaw = gait.root.rotation.y;
      foot.swing = false; foot.progress = 0; foot.pitch = 0;
      foot.anchor.y = soleGround(gait, foot, foot.anchor);
      foot.position.copy(foot.anchor); foot.start.copy(foot.anchor); foot.target.copy(foot.anchor);
    }
    gait.lastRoot.copy(gait.root.position); gait.pelvis.set(0, -.025 / scale, 0);
    Object.assign(gait.motion, { forward: 0, side: 0, lean: 0, bank: 0, twist: 0, arm: 0, support: 0 });
    gait.time = 0; gait.rest = .08; gait.impact = 0; gait.steps = 0;
    gait.initialized = true;
  }

  function landing(gait, foot, out, remaining, velocity, acceleration, angularVelocity) {
    // Land ahead by half the next support interval. Include acceleration:
    // otherwise the very first foot lands behind an accelerating chassis.
    const lead = remaining + foot.duration * .52;
    nominal(gait, foot, out, lead, velocity, clamp(angularVelocity * remaining * .55, -.55, .55));
    const factor = .5 * lead * lead;
    const amount = Math.min(factor, .23 / Math.max(.001, acceleration.length()));
    out.addScaledVector(acceleration, amount);
  }

  function limitLanding(gait, foot, point, remaining, velocity, angularVelocity, radius) {
    const yaw = gait.root.rotation.y + clamp(angularVelocity * remaining, -.5, .5);
    rootQ.setFromAxisAngle(up, yaw);
    hip.copy(foot.rig.hip).add(gait.pelvis).multiplyScalar(scale).applyQuaternion(rootQ).add(gait.root.position);
    hip.addScaledVector(velocity, remaining);
    footQ.setFromAxisAngle(up, foot.yaw);
    pitchQ.setFromAxisAngle(right, foot.pitch); footQ.multiply(pitchQ);
    ankle.copy(foot.sole).multiplyScalar(scale).applyQuaternion(footQ);
    line.copy(point).sub(ankle).sub(hip); line.y = 0;
    const distance = line.length();
    if (distance > radius) point.addScaledVector(line, radius / distance - 1);
  }

  function update(gait, velocity, acceleration, angularVelocity, dt) {
    if (!gait.initialized || gait.root.position.distanceToSquared(gait.lastRoot) > 1.44) reset(gait);
    gait.lastRoot.copy(gait.root.position);
    if (dt <= 0) return;
    const yaw = gait.root.rotation.y, speed = velocity.length(), moving = speed > .12;
    const s = Math.sin(yaw), c = Math.cos(yaw), blend = 1 - Math.exp(-9 * dt);
    gait.time += dt; gait.rest -= dt; gait.impact *= Math.exp(-19 * dt);
    const m = gait.motion;
    m.forward += ((velocity.x * s + velocity.z * c) / 2.35 - m.forward) * blend;
    m.side += ((velocity.x * c - velocity.z * s) / 2.35 - m.side) * blend;
    m.lean += (clamp((acceleration.x * s + acceleration.z * c) * .012 + m.forward * .035, -.10, .13) - m.lean) * blend;
    m.bank += (clamp(-(acceleration.x * c - acceleration.z * s) * .009, -.075, .075) - m.bank) * blend;
    m.twist += (clamp(-angularVelocity * .045, -.15, .15) - m.twist) * blend;
    let active = gait.feet.find(foot => foot.swing);
    if (!active && gait.rest <= 0) {
      let chosen = null, score = -Infinity;
      for (let i = 0; i < 2; i++) {
        const foot = gait.feet[i]; nominal(gait, foot, local);
        const error = foot.anchor.distanceTo(local), angle = Math.abs(wrap(yaw - foot.yaw));
        const trail = moving ? ((local.x - foot.anchor.x) * velocity.x + (local.z - foot.anchor.z) * velocity.z) / speed : 0;
        const value = error + trail * .35 + angle * .16 + (i !== gait.last ? .055 : 0);
        if ((error > .12 || angle > .24 || speed > .58) && value > score) { chosen = i; score = value; }
      }
      if (chosen !== null) {
        active = gait.feet[chosen]; gait.last = chosen;
        active.swing = true; active.progress = 0; active.start.copy(active.anchor); active.startYaw = active.yaw;
        active.duration = clamp(.39 - speed * .043 - Math.abs(angularVelocity) * .025, .235, .39);
        active.lift = .075 + Math.min(speed, 3.2) * .021;
        landing(gait, active, active.target, active.duration, velocity, acceleration, angularVelocity);
        active.targetYaw = yaw + clamp(angularVelocity * active.duration * .65, -.65, .65);
      }
    }
    if (active) {
      const supportFoot = gait.feet[1 - gait.last];
      rootQ.setFromAxisAngle(up, yaw);
      hip.copy(supportFoot.rig.hip).add(gait.pelvis).multiplyScalar(scale).applyQuaternion(rootQ);
      const vx = velocity.x + angularVelocity * hip.z, vz = velocity.z - angularVelocity * hip.x;
      hip.add(gait.root.position);
      footQ.setFromAxisAngle(up, supportFoot.yaw);
      ankle.copy(supportFoot.sole).multiplyScalar(scale).applyQuaternion(footQ);
      ankle.subVectors(supportFoot.anchor, ankle);
      line.subVectors(hip, ankle); line.y = 0;
      const distance = Math.max(.001, line.length());
      const outward = Math.max(0, (vx * line.x + vz * line.z) / distance);
      const accelerating = Math.max(0, (acceleration.x * line.x + acceleration.z * line.z) / distance);
      const room = Math.max(.001, .57 - distance);
      const timeToLimit = 2 * room / Math.max(.001, outward + Math.sqrt(outward * outward + 2 * accelerating * room));
      // A hit can accelerate navigation during an existing step. Finish that
      // step before the support leg runs out of reach, leaving toe-off time
      // for the trailing foot. Never release or drag its world anchor.
      const rate = Math.min(5.8, Math.max(1 / active.duration, (1 - active.progress) / Math.max(dt, timeToLimit - .05)));
      active.progress = Math.min(1, active.progress + dt * rate);
      const p = active.progress;
      const remaining = (1 - p) / rate;
      // The landing point can adapt early to acceleration and corners. The
      // final approach is committed so the foot never chases a moving target.
      if (p < .64) {
        landing(gait, active, local, remaining, velocity, acceleration, angularVelocity);
        active.target.lerp(local, 1 - Math.exp(-18 * dt));
        active.targetYaw += wrap(yaw + clamp(angularVelocity * remaining * .65, -.65, .65) - active.targetYaw) * (1 - Math.exp(-16 * dt));
      }
      // Retiming a step changes where the chassis will actually be at contact.
      // Keep the intended ankle within a reachable circle around that future
      // hip, including late emergency turns after the normal target lock.
      limitLanding(gait, active, active.target, remaining, velocity, angularVelocity, .58);
      active.target.y = soleGround(gait, active, active.target);
      active.position.copy(active.start).lerp(active.target, p * p * (3 - 2 * p));
      active.yaw = active.startYaw + wrap(active.targetYaw - active.startYaw) * smooth(p);
      // Flat stance, toe-up clearance, then a quiet heel-first approach.
      active.pitch = -.15 * Math.sin(Math.PI * p) + .10 * Math.sin(2 * Math.PI * p);
      const clearance = active.lift * Math.sin(Math.PI * p) ** 2 + active.halfLength * Math.abs(Math.sin(active.pitch));
      active.position.y += clearance;
      limitLanding(gait, active, active.position, 0, velocity, angularVelocity, .60);
      // Sample the actual foot location, not the chassis. Harbor plates can
      // be a few centimeters higher than the ground under the other leg.
      active.position.y = Math.max(active.position.y,
        soleGround(gait, active, active.position) + clearance);
      if (p >= 1) {
        active.pitch = 0;
        active.position.y = soleGround(gait, active, active.position);
        active.anchor.copy(active.position); active.target.copy(active.anchor);
        active.swing = false; gait.rest = speed > .65 ? .012 : .065;
        gait.impact = .009 + Math.min(speed, 3) * .004; gait.steps++;
      }
    }
    for (const foot of gait.feet) if (!foot.swing) { foot.position.copy(foot.anchor); foot.pitch = 0; }
    const support = active?.swing ? (gait.last === 0 ? 1 : -1) * Math.sin(active.progress * Math.PI) : 0;
    m.support += (support - m.support) * (1 - Math.exp(-13 * dt));
    const drop = .025 + .085 * Math.min(speed / 2.35, 1.3) + gait.impact;
    gait.pelvis.x += ((.027 * m.support - .014 * m.side) / scale - gait.pelvis.x) * blend;
    gait.pelvis.z += ((.018 + .015 * m.forward) / scale - gait.pelvis.z) * blend;
    gait.pelvis.y += (-drop / scale - gait.pelvis.y) * (1 - Math.exp(-12 * dt));
    const left = gait.feet[0], right = gait.feet[1];
    const arm = ((left.position.x - right.position.x) * s + (left.position.z - right.position.z) * c) / .8;
    m.arm += (clamp(arm, -1, 1) - m.arm) * (1 - Math.exp(-14 * dt));
  }

  function solve(gait) {
    const { root, bones, pelvis, feet } = gait;
    rootQ.setFromAxisAngle(up, root.rotation.y); invRootQ.copy(rootQ).invert();
    let maxHipY = Infinity;
    for (const foot of feet) {
      foot.orientation.setFromAxisAngle(up, foot.yaw);
      pitchQ.setFromAxisAngle(right, foot.pitch);
      foot.orientation.multiply(pitchQ);
      ankle.copy(foot.sole).multiplyScalar(scale).applyQuaternion(foot.orientation);
      foot.ankle.copy(foot.position).sub(ankle).sub(root.position).applyQuaternion(invRootQ).multiplyScalar(1 / scale);
      hip.copy(foot.rig.hip).add(pelvis);
      const horizontal = (foot.ankle.x - hip.x) ** 2 + (foot.ankle.z - hip.z) ** 2;
      const reach = foot.rig.a + foot.rig.b - .018;
      maxHipY = Math.min(maxHipY, foot.ankle.y + Math.sqrt(Math.max(.05, reach * reach - horizontal)) - foot.rig.hip.y);
    }
    // Lower the load-bearing pelvis when needed instead of dragging a planted
    // foot or scaling a leg. The correction is normally already anticipated
    // by speed-dependent crouch; it matters at hard turns and sudden stops.
    pelvis.y = Math.min(pelvis.y, maxHipY);
    for (const foot of feet) {
      const rig = foot.rig, leg = bones['leg' + rig.side], calf = bones['knee' + rig.side], boot = bones['foot' + rig.side];
      hip.copy(rig.hip).add(pelvis); leg.position.copy(hip);
      line.subVectors(foot.ankle, hip);
      const distance = clamp(line.length(), .05, rig.a + rig.b - .0001);
      line.normalize();
      pole.set(Math.sin(wrap(foot.yaw - root.rotation.y)) * .35, 0, 1).normalize();
      pole.addScaledVector(line, -pole.dot(line)).normalize();
      const along = (distance * distance + rig.a * rig.a - rig.b * rig.b) / (2 * distance);
      const bend = Math.sqrt(Math.max(0, rig.a * rig.a - along * along));
      knee.copy(hip).addScaledVector(line, along).addScaledVector(pole, bend);
      segment.subVectors(knee, hip); segmentRotation(upperQ, segment, forward, rig.thighBasis);
      segment.subVectors(foot.ankle, knee); segmentRotation(lowerQ, segment, forward, rig.shinBasis);
      leg.quaternion.copy(upperQ);
      calf.quaternion.copy(upperQ).invert().multiply(lowerQ);
      footQ.copy(invRootQ).multiply(foot.orientation);
      boot.quaternion.copy(lowerQ).invert().multiply(footQ);
    }
  }

  const staticRigs = new WeakMap();
  function staticPose(root, bones) {
    let gait = staticRigs.get(root);
    if (!gait) { gait = create(root, bones); staticRigs.set(root, gait); }
    reset(gait); solve(gait);
    return gait;
  }
  return { create, reset, update, solve, staticPose };
}
