// One indexed draw per moving rig node. The same geometry, PBR material and
// repeating maintenance-wear textures are shared by every unit and its preview.
const mechPrefabCache = new WeakMap();
const mechRigCache = new WeakMap();

function makeMechFinish(THREE) {
  const size = 256;
  const height = new Float32Array(size * size);
  const chip = new Float32Array(height.length);
  let state = 0x7cb59238;
  function random() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  }
  const at = (x, y) => ((Math.floor(y) & 255) * size + (Math.floor(x) & 255));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      height[at(x, y)] = .45 + random() * .1;
    }
  }
  // Fine scored paint interspersed with the occasional short, deeper chip.
  for (let mark = 0; mark < 510; mark++) {
    const x = random() * size, y = random() * size;
    const angle = random() * Math.PI * 2;
    const length = 1.3 + Math.pow(random(), 3) * 29;
    const strength = .12 + random() * .63;
    const dx = Math.cos(angle) * .63, dy = Math.sin(angle) * .63;
    for (let step = 0; step < length; step++) {
      if (random() < .09) continue;
      const index = at(x + step * dx, y + step * dy);
      height[index] -= strength * .19;
      chip[index] = Math.max(chip[index], strength);
    }
  }
  function imageTexture(fill) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d');
    const picture = context.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const offset = (y * size + x) * 4;
        const pixel = fill(x, y);
        picture.data[offset] = pixel[0];
        picture.data[offset + 1] = pixel[1];
        picture.data[offset + 2] = pixel[2];
        picture.data[offset + 3] = 255;
      }
    }
    context.putImageData(picture, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    return texture;
  }
  const surface = imageTexture((x, y) => {
    const i = at(x, y);
    const stain = .48 + .13 * Math.sin((x + 2 * y) * Math.PI / 64)
      + .10 * Math.cos((2 * x - y) * Math.PI / 32);
    return [chip[i] * 255, (height[i] * .64 + stain * .36) * 255, stain * 255];
  });
  const normals = imageTexture((x, y) => [
    128 + (height[at(x - 1, y)] - height[at(x + 1, y)]) * 130,
    128 + (height[at(x, y - 1)] - height[at(x, y + 1)]) * 130, 254,
  ]);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 1, normalMap: normals,
    normalScale: new THREE.Vector2(.29, .29), envMapIntensity: 1.18,
  });
  material.name = 'Foundry enamel, worn steel and illuminated glass';
  material.userData.keepEnvIntensity = true;
  material.onBeforeCompile = shader => {
    shader.uniforms.mechWearMap = { value: surface };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 mechFinish; attribute float mechCavity; varying vec3 vMechFinish; varying vec2 vMechWearUv; varying float vMechCavity;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMechFinish=mechFinish; vMechWearUv=uv; vMechCavity=mechCavity;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D mechWearMap; varying vec3 vMechFinish; varying vec2 vMechWearUv; varying float vMechCavity;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 mechWear=texture2D(mechWearMap,vMechWearUv).rgb;
        float mechChip=mechWear.r * (1.-step(.001,vMechFinish.z));
        diffuseColor.rgb *= .93 + .14 * mechWear.b;
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.29,.30,.29),mechChip*.63);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor=clamp(vMechFinish.x+(mechWear.g-.48)*.29-mechChip*.12,.16,.94);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor=mix(vMechFinish.y,.85,mechChip*.7);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // The small baked harbor probe omits the dry-dock's cool light bank
        // and warm concrete bounce. Evaluate both through Three's metallic BRDF.
        // They are fixed in the world, so plates still darken when turned away.
        IncidentLight dockLight;
        dockLight.visible = true;
        dockLight.direction = normalize(mat3(viewMatrix)*vec3(-.84,.52,.28));
        dockLight.color = vec3(3.88,4.14,4.29)*mix(.28,1.,vMechCavity);
        RE_Direct(dockLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
        dockLight.direction = normalize(mat3(viewMatrix)*vec3(.18,.72,-.70));
        dockLight.color = vec3(1.48,1.29,1.1)*mix(.28,1.,vMechCavity);
        RE_Direct(dockLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vMechCavity;
        reflectedLight.indirectSpecular *= mix(.4,1.,vMechCavity);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * (4.0*vMechFinish.z);`);
  };
  material.customProgramCacheKey = () => 'saltline-hunter-pbr-v1';
  return material;
}

function decodeMechStream(text, Type) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Type(bytes.buffer);
}

function createMechModel(THREE, meshData) {
  const previous = mechPrefabCache.get(meshData);
  if (previous) return previous.clone();
  const root = new THREE.Group();
  const material = makeMechFinish(THREE);
  const palette = meshData.palette.map(value => new THREE.Color(value));
  const groups = new Map(), pivots = new Map();
  for (const part of meshData.parts) {
    const group = new THREE.Group();
    group.name = part.name;
    groups.set(part.name, group);
    pivots.set(part.name, part.pivot);
  }
  for (const part of meshData.parts) {
    const group = groups.get(part.name);
    const parent = groups.get(part.parent);
    group.position.fromArray(part.pivot);
    if (parent) group.position.sub(new THREE.Vector3().fromArray(pivots.get(part.parent)));
    (parent || root).add(group);
    const packed = decodeMechStream(part.p, Int16Array);
    const oct = decodeMechStream(part.n, Int8Array);
    const ids = decodeMechStream(part.c, Uint8Array);
    const cavityBytes = part.a ? decodeMechStream(part.a, Uint8Array) : null;
    const positions = new Float32Array(packed.length);
    const quantizer = part.q || meshData.scale;
    const normals = new Float32Array(packed.length);
    const colors = new Float32Array(packed.length);
    const finishes = new Float32Array(packed.length);
    const uv = new Float32Array(ids.length * 2);
    const cavities = new Float32Array(ids.length);
    for (let v = 0; v < ids.length; v++) {
      cavities[v] = cavityBytes ? cavityBytes[v] / 255 : 1;
      const i = v * 3, j = v * 2;
      const x = positions[i] = packed[i] / quantizer;
      const y = positions[i + 1] = packed[i + 1] / quantizer;
      const z = positions[i + 2] = packed[i + 2] / quantizer;
      let a = oct[j] / 127, b = oct[j + 1] / 127;
      const c = 1 - Math.abs(a) - Math.abs(b);
      if (c < 0) {
        const original = a;
        a = (1 - Math.abs(b)) * (original >= 0 ? 1 : -1);
        b = (1 - Math.abs(original)) * (b >= 0 ? 1 : -1);
      }
      const norm = 1 / Math.hypot(a, b, c);
      normals.set([a * norm, b * norm, c * norm], i);
      palette[ids[v]].toArray(colors, i);
      const finish = meshData.finishes[ids[v]];
      finishes.set([finish[0], finish[1], Math.min(1, finish[2] * .25)], i);
      const px = x + part.pivot[0], py = y + part.pivot[1], pz = z + part.pivot[2];
      // Continuous oblique projection keeps the small-scale wear attached to
      // curved castings and avoids UV seams across bevels.
      uv[j] = (px + pz * .65 + py * .14) * 2.45;
      uv[j + 1] = (py - pz * .42 + px * .21) * 2.45;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('mechFinish', new THREE.BufferAttribute(finishes, 3));
    geometry.setAttribute('mechCavity', new THREE.BufferAttribute(cavities, 1));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(decodeMechStream(part.i, Uint16Array), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    const major = /^(body|head|arm[LR]|leg[LR])$/.test(part.name) ? part.name
      : part.name.startsWith('knee') ? 'leg' + part.name.slice(-1) : 'arm' + part.name.slice(-1);
    mesh.userData.mechPart = group.userData.mechPart = major;
    mesh.name = part.name + ' casting';
    group.add(mesh);
  }
  const socket = new THREE.Object3D();
  socket.name = 'muzzleSocket';
  // The weapon mount is exported with the mesh, so changing barrel length or
  // elbow placement in Blender cannot leave shots floating behind the muzzle.
  const mount = meshData.sockets?.muzzle || { parent: 'elbowR', position: [1.317, 2.562, .849] };
  socket.position.fromArray(mount.position).sub(new THREE.Vector3().fromArray(pivots.get(mount.parent)));
  groups.get(mount.parent).add(socket);
  mechPrefabCache.set(meshData, root);
  return root.clone();
}

function animateMechRig(root, parameters) {
  let joints = mechRigCache.get(root);
  if (!joints) {
    joints = {};
    for (const name of ['elbowL', 'elbowR', 'kneeL', 'kneeR', 'handL']) joints[name] = root.getObjectByName(name);
    mechRigCache.set(root, joints);
  }
  const phase = parameters.stride || 0;
  const amplitude = Math.min(1, Math.max(0, parameters.amplitude || 0));
  const fire = Math.min(1, Math.max(0, parameters.fire || 0));
  const swing = Math.sin(phase);
  // Keep some tension in the stance. Knees lift only during the returning
  // step, while the gun arm remains a stable firing platform.
  joints.kneeL.rotation.x = .075 + amplitude * (.045 + .30 * Math.max(0, -swing));
  joints.kneeR.rotation.x = .085 + amplitude * (.045 + .30 * Math.max(0, swing));
  joints.elbowL.rotation.x = -.19 - amplitude * (.055 + .14 * Math.max(0, swing));
  joints.elbowL.rotation.z = -.045;
  joints.elbowR.rotation.x = -.055 - amplitude * .035 * Math.max(0, -swing) - fire * .04;
  joints.handL.rotation.x = -.055;
  joints.handL.rotation.z = .055 + amplitude * .018 * swing;
}
