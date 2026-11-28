// The eleven imported castings, wear textures and shader program are shared by
// the whole squad. Each kit adds one small combined mesh per equipped joint.
const mechPrefabCache = new WeakMap();
const mechRigCache = new WeakMap();

const MECH_VARIANTS = [
  { name: '潮矛', color: '#426f9b', edge: '#a6b8bf', lamp: '#75ddff', shoulders: [1, .95, 1], torso: 1.00, barrel: 1.00 },
  { name: '壁垒', color: '#d8d0b1', edge: '#806a4c', lamp: '#ffcb57', shoulders: [1.12, .87, 1.12], torso: 1.07, barrel: .71 },
  { name: '铁砧', color: '#667179', edge: '#a4a8a7', lamp: '#ff6f42', shoulders: [1.04, .81, 1.12], torso: 1.12, barrel: .45 },
  { name: '赤刃', color: '#a23f42', edge: '#d69882', lamp: '#ffa139', shoulders: [.77, .77, .81], torso: .88, barrel: .69 },
  { name: '夜鹭', color: '#677e54', edge: '#afb18a', lamp: '#91ffc1', shoulders: [.62, .68, .68], torso: .84, barrel: .77 },
  { name: '砂钳', color: '#bf9652', edge: '#ece0a7', lamp: '#7be1ef', shoulders: [.84, .74, .94], torso: 1.02, barrel: .63 },
  { name: '熔炉', color: '#454a50', edge: '#e58a3d', lamp: '#ff913b', shoulders: [1.02, .83, 1.06], torso: 1.09, barrel: .46 },
  { name: '白棘', color: '#c4d2d7', edge: '#45647e', lamp: '#7bd4ff', shoulders: [.78, .82, .83], torso: .92, barrel: .80 },
];

function addMechWeathering(T, geometry, pivot) {
  // Neutral assembly coordinates keep lubricant around moving bearings and
  // road grime near the feet as the individual rig parts articulate.
  const p = geometry.attributes.position;
  const coat = geometry.attributes.mechCoat, finish = geometry.attributes.mechFinish;
  const values = new Float32Array(p.count * 3);
  const bearings = [[0, 2.50, .10, .64, .33, .52], [0, 3.99, .03, .37, .26, .35]];
  for (const s of [-1, 1]) bearings.push(
    [s * 1.37, 3.63, .01, .37, .43, .43], [s * 1.50, 2.84, .10, .36, .32, .46],
    [s * .57, 1.16, .08, .31, .30, .40], [s * .57, .38, .06, .34, .23, .43]);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + pivot[0], y = p.getY(i) + pivot[1], z = p.getZ(i) + pivot[2];
    let oil = 0;
    for (const [a, b, c, sx, sy, sz] of bearings) {
      const d = ((x - a) / sx) ** 2 + ((y - b) / sy) ** 2 + ((z - c) / sz) ** 2;
      if (d < 7) oil = Math.max(oil, Math.exp(-d * .9));
    }
    const paint = coat.getX(i), lit = finish.getZ(i) > .001;
    values[i * 3] = lit ? 0 : oil * (paint < .5 ? .88 : paint < 1.5 ? .27 : .11);
    values[i * 3 + 1] = paint > 3.5 && paint < 4.5 ? .90 : paint < 1.5 ? .60 : .33;
    values[i * 3 + 2] = Math.max(0, y);
  }
  geometry.setAttribute('mechWeather', new T.BufferAttribute(values, 3));
}

function makeMechTextures(THREE) {
  const size = 256;
  const height = new Float32Array(size * size);
  const chip = new Float32Array(height.length);
  const streak = new Float32Array(height.length);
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
      height[at(x, y)] = .45 + random() * .065;
    }
  }
  // Fine scored paint interspersed with the occasional short, deeper chip.
  for (let mark = 0; mark < 360; mark++) {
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
  // Sparse drainage trails and low-frequency deposits avoid a uniform noisy
  // surface. These channels modulate roughness as well as the visible paint.
  for (let mark = 0; mark < 34; mark++) {
    const x = random() * size, y = random() * size, length = 18 + random() * 85;
    const width = 1.5 + random() * 3, strength = .18 + random() * .64;
    for (let step = 0; step < length; step++) {
      const fade = strength * Math.sin(Math.PI * step / length);
      for (let dx = -Math.ceil(width); dx <= Math.ceil(width); dx++) {
        const index = at(x + dx + Math.sin(step * .035) * 1.4, y + step);
        streak[index] = Math.max(streak[index], fade * Math.max(0, 1 - Math.abs(dx) / width));
      }
    }
  }
  function imageTexture(fill) {
    // Raw channels preserve drainage data in alpha without Canvas's
    // premultiplied-alpha conversion erasing the RGB channels of dry pixels.
    const pixels = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const offset = (y * size + x) * 4;
        const pixel = fill(x, y);
        for (let channel = 0; channel < 4; channel++) {
          pixels[offset + channel] = Math.max(0, Math.min(255, Math.round(pixel[channel] ?? 255)));
        }
      }
    }
    const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return texture;
  }
  const surface = imageTexture((x, y) => {
    const i = at(x, y);
    const stain = .48 + .13 * Math.sin((x + 2 * y) * Math.PI / 64)
      + .10 * Math.cos((2 * x - y) * Math.PI / 32);
    return [chip[i] * 255, (height[i] * .64 + stain * .36) * 255, stain * 255, streak[i] * 255];
  });
  const normals = imageTexture((x, y) => [
    128 + (height[at(x - 1, y)] - height[at(x + 1, y)]) * 130,
    128 + (height[at(x, y - 1)] - height[at(x, y + 1)]) * 130, 254,
  ]);
  return { normals, surface };
}

function makeMechFinish(THREE, textures, variant) {
  const { normals, surface } = textures;
  const paint = new THREE.Color(variant.color), edge = new THREE.Color(variant.edge);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, metalness: 1, normalMap: normals,
    normalScale: new THREE.Vector2(.20, .20), envMapIntensity: 1.18,
  });
  material.name = 'Foundry enamel, worn steel and illuminated glass';
  material.userData.keepEnvIntensity = true;
  material.onBeforeCompile = shader => {
    shader.uniforms.mechWearMap = { value: surface };
    shader.uniforms.mechPaint = { value: paint };
    shader.uniforms.mechTrim = { value: edge };
    shader.uniforms.mechLamp = { value: new THREE.Color(variant.lamp) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 mechFinish; attribute vec3 mechWeather; attribute float mechCavity; attribute float mechCoat; uniform vec3 mechPaint, mechTrim, mechLamp; varying vec3 vMechFinish; varying vec3 vMechWeather; varying vec2 vMechWearUv; varying float vMechCavity; varying float vMechCoat;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        if (mechCoat > 0.5) {
          if (mechCoat < 1.5) vColor.xyz = mechPaint * .47;
          else if (mechCoat < 2.5) vColor.xyz = mechPaint;
          else if (mechCoat < 3.5) vColor.xyz = mix(mechPaint, vec3(.90), .12);
          else if (mechCoat < 4.5) vColor.xyz = mechTrim;
          else vColor.xyz = mechLamp;
        }`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMechFinish=mechFinish; vMechWeather=mechWeather; vMechWearUv=uv; vMechCavity=mechCavity; vMechCoat=mechCoat;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D mechWearMap; varying vec3 vMechFinish; varying vec3 vMechWeather; varying vec2 vMechWearUv; varying float vMechCavity; varying float vMechCoat;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 mechWear=texture2D(mechWearMap,vMechWearUv);
        float mechUnlit=1.-step(.001,vMechFinish.z);
        float mechPainted=step(.5,vMechCoat)*(1.-step(4.5,vMechCoat))*mechUnlit;
        float mechChip=smoothstep(.18,.68,mechWear.r)*vMechWeather.y*mechPainted;
        float mechOil=vMechWeather.x*(.52+.65*mechWear.b)*mechUnlit;
        float mechDust=(1.-smoothstep(.12,.85,vMechWeather.z))*(.10+.10*mechWear.b)*mechUnlit;
        float mechResidue=(clamp((.95-vMechCavity)*.32,0.,.18)+mechWear.a*.095)*mechUnlit;
        diffuseColor.rgb *= 1.-mechResidue-mechOil*.23;
        diffuseColor.rgb *= .92+.16*mechWear.b;
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.20,.22,.23),mechChip*.82);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.09,.071,.045),mechDust);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor=clamp(vMechFinish.x+mechPainted*.15+(mechWear.g-.48)*.48
          +mechDust*.65+mechResidue*.35-mechChip*.16-mechOil*.27,.16,.94);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        // Intact paint is dielectric; a worn patch exposes the conductive
        // steel underneath. Pistons retain their independently exported finish.
        metalnessFactor=mix(vMechFinish.y,.08,mechPainted);
        metalnessFactor=mix(metalnessFactor,.88,mechChip);
        metalnessFactor*=1.-mechDust*.50;`)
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
  material.customProgramCacheKey = () => 'saltline-squad-pbr-v3';
  return material;
}

function decodeMechStream(text, Type) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Type(bytes.buffer);
}

function makeMechChassis(THREE, meshData) {
  const root = new THREE.Group();
  const palette = meshData.palette.map(value => new THREE.Color(value));
  // Classify only the factory coatings. Replacement Blender materials retain
  // their exported color, and the pistons, exhaust and exposed steel stay bare.
  const factoryCoats = { '#304855': 1, '#546b77': 2, '#69818d': 3, '#afa99a': 4, '#cdc7ad': 4, '#7ee6df': 5 };
  const coats = meshData.palette.map(color => factoryCoats[color.toLowerCase()] || 0);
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
    const paint = new Uint8Array(ids.length);
    for (let v = 0; v < ids.length; v++) {
      paint[v] = coats[ids[v]];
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
    geometry.setAttribute('mechCoat', new THREE.BufferAttribute(paint, 1));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(decodeMechStream(part.i, Uint16Array), 1));
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    addMechWeathering(THREE, geometry, part.pivot);
    const mesh = new THREE.Mesh(geometry);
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
  return root;
}

// Build the field equipment in neutral model coordinates. A kit is converted
// to joint-local positions when written, so it follows all imported pivots.
function makeMechKit(T, meshData, root, material) {
  const parts = new Map(), pivots = new Map(meshData.parts.map(p => [p.name, p.pivot]));
  // Palette entries and physical finishes are the ones used by the castings.
  const surfaces = { shade: [3, 1], paint: [4, 2], lit: [16, 3], trim: [6, 4], lamp: [12, 5],
    steel: [2, 0], metal: [1, 0], black: [0, 0], rubber: [13, 0], brass: [14, 0], amber: [10, 0] };
  const colors = meshData.palette.map(value => new T.Color(value));
  function triangle(node, a, b, c, surface) {
    let data = parts.get(node);
    if (!data) {
      data = { position: [], color: [], finish: [], coat: [], uv: [], cavity: [] };
      parts.set(node, data);
    }
    const [index, coat] = surfaces[surface], pivot = pivots.get(node);
    const color = colors[index], finish = meshData.finishes[index];
    for (const [x, y, z] of [a, b, c]) {
      data.position.push(x - pivot[0], y - pivot[1], z - pivot[2]);
      data.uv.push((x + z * .65 + y * .14) * 2.45, (y - z * .42 + x * .21) * 2.45);
      data.color.push(color.r, color.g, color.b);
      data.finish.push(finish[0], finish[1], Math.min(1, finish[2] * .25));
      data.coat.push(coat);
      data.cavity.push(surface === 'black' ? .74 : .95);
    }
  }
  function bridge(node, back, front, surface) {
    for (let i = 0; i < back.length; i++) {
      const j = (i + 1) % back.length;
      triangle(node, back[i], back[j], front[j], surface);
      triangle(node, back[i], front[j], front[i], surface);
    }
  }
  function cap(node, ring, center, surface, reverse = false) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      triangle(node, center, reverse ? b : a, reverse ? a : b, surface);
    }
  }
  // Mark the actual bevel quad, following its rake, at selected contact points.
  function wornLip(node, a, b, c, d, start, end, side = 0) {
    function point(t,k,lift) {
      const u=start+(end-start)*t;
      return a.map((v,i)=>(v+(b[i]-v)*u)*(1-k)+(d[i]+(c[i]-d[i])*u)*k+
        (side?(i===0?side*lift:0):(i===2?lift:0)));
    }
    const shape=[[0,.40],[.15,.22],[.36,.30],[.57,.14],[1,.20],[.81,.50],[.46,.63],[.29,.79]];
    const edge=shape.map(p=>point(...p,.0034));
    cap(node,edge,point(.45,.44,.0034),'metal');
    triangle(node,point(.16,.29,.0045),point(.57,.21,.0045),point(.42,.47,.0045),'steel');
  }
  // Chamfer the front and back edges of an armor plate. Optional rake tips
  // the plate fore or aft without changing the cut of its front silhouette.
  function plate(node, outline, back, front, face = 'paint', rim = 'shade', rake = 0, side = 0, wear) {
    let area = 0, cx = 0, cy = 0;
    for (let i = 0; i < outline.length; i++) {
      const [x, y] = outline[i], [u, v] = outline[(i + 1) % outline.length];
      area += x * v - u * y; cx += x; cy += y;
    }
    cx /= outline.length; cy /= outline.length;
    const shape = area < 0 ? outline.slice().reverse() : outline;
    // Rotation about Y allows a hatch to sit on a flank or a front face.
    const point=(x,y,z)=>side?[side*z,y,-side*x]:[x,y,z];
    function ring(z, k) {
      return shape.map(([x, y]) => point(cx + (x - cx) * k, cy + (y - cy) * k, z + (y - cy) * rake * k));
    }
    const zBevel = Math.min(.055, (front - back) * .27);
    const rear = ring(back, .90), outside = ring(back + zBevel, 1);
    const bevel = ring(front - zBevel, 1), inset = ring(front, .87);
    cap(node, rear, point(cx,cy,back), rim, true);
    bridge(node, rear, outside, rim); bridge(node, outside, bevel, rim);
    bridge(node, bevel, inset, face === 'lamp' ? face : rim);
    cap(node, inset, point(cx,cy,front), face);
    if(wear) for(const [i,start,end] of wear) {
      const j=(i+1)%bevel.length;
      wornLip(node,bevel[i],bevel[j],inset[j],inset[i],start,end,side);
    }
  }
  function mirror(shape, sign) { return shape.map(([x,y]) => [sign*x, y]); }
  function box(node, x, y, z, w, h, depth, face = 'paint', rim = 'shade') {
    const a=w/2, b=h/2, cut=Math.min(a,b)*.32;
    plate(node, [[x-a+cut,y-b],[x+a-cut,y-b],[x+a,y-b+cut],[x+a,y+b-cut],
      [x+a-cut,y+b],[x-a+cut,y+b],[x-a,y+b-cut],[x-a,y-b+cut]], z-depth/2, z+depth/2, face, rim);
  }
  // Each [distance, radius, finish] describes a ring and the band following
  // it. Reversing the axial distance at the lip produces a genuine open bore.
  function lathe(node, from, to, profile, sides = 10) {
    const origin = new T.Vector3(...from), axis = new T.Vector3(...to).sub(origin).normalize();
    const across = new T.Vector3().crossVectors(Math.abs(axis.y) < .9 ? new T.Vector3(0,1,0) : new T.Vector3(0,0,1), axis).normalize();
    const up = new T.Vector3().crossVectors(axis, across);
    const rings = profile.map(([distance, radius]) => {
      const center = origin.clone().addScaledVector(axis, distance);
      return Array.from({length: sides}, (_, i) => {
        const angle = 2 * Math.PI * i / sides;
        return center.clone().addScaledVector(across, radius*Math.cos(angle)).addScaledVector(up, radius*Math.sin(angle)).toArray();
      });
    });
    const centerAt = (i) => origin.clone().addScaledVector(axis, profile[i][0]).toArray();
    cap(node, rings[0], centerAt(0), profile[0][2], true);
    for (let i=0; i<rings.length-1; i++) bridge(node, rings[i], rings[i+1], profile[i][2]);
    const last = rings.length-1;
    cap(node, rings[last], centerAt(last), profile[last][2]);
  }
  function rod(node, from, to, radius, surface = 'metal', sides = 8) {
    const length = Math.hypot(...to.map((v, i) => v - from[i]));
    lathe(node, from, to, [[0,radius*.82,surface],[length*.08,radius,surface],
      [length*.92,radius,surface],[length,radius*.82,surface]], sides);
  }
  // Captive hex head inside a recessed washer. The center is countersunk.
  function fastener(node, x, y, z, r = .052) {
    lathe(node,[x,y,z],[x,y,z+1],[[0,r,'black'],[r*.18,r,'metal'],
      [r*.24,r*.85,'steel'],[r*.24,r*.58,'black'],[r*.43,r*.55,'steel'],
      [r*.43,r*.23,'black'],[r*.21,r*.20,'black']],6);
  }
  function flank(node, sign, x, y, z, w, h, face = 'paint') {
    const outline=[[-.50,-.19],[-.38,-.50],[.29,-.50],[.50,-.20],
      [.50,.29],[.31,.50],[-.32,.50],[-.50,.24]];
    for(const [k,back,front,surface,rim] of [[1,x-.045,x+.018,'black','metal'],[.82,x+.014,x+.053,face,'metal']]) {
      const shape=outline.map(([u,v])=>[-sign*(z+u*w*k),y+v*h*k]);
      plate(node,shape,back,front,surface,rim,0,sign);
    }
  }
  function bearing(node, from, to, r) {
    const d=Math.hypot(...to.map((v,i)=>v-from[i]));
    lathe(node,from,to,[[0,r*.91,'metal'],[d*.20,r,'shade'],[d*.41,r,'steel'],
      [d*.45,r*.81,'black'],[d*.58,r*.72,'rubber'],[d*.62,r*.64,'steel'],
      [d*.80,r*.62,'metal'],[d*.80,r*.39,'black']],12);
    const axis=new T.Vector3(...to).sub(new T.Vector3(...from)).normalize();
    const center=new T.Vector3(...from).addScaledVector(axis,d*.77).toArray();
    lathe(node,center,to,[[0,r*.33,'black'],[d*.21,r*.31,'steel'],[d*.23,r*.13,'black']],6);
  }
  // A vent cassette has a dark opening behind sloping, individually cast blades.
  function vent(node, x, y, z, w, h, count = 3) {
    box(node,x,y,z,w,h,.064,'black','metal');
    const pitch=h*.68/count, left=x-w*.37, right=x+w*.37;
    for(let i=0;i<count;i++) {
      const iy=y+(i-(count-1)/2)*pitch;
      plate(node,[[left,iy-pitch*.19],[right,iy-pitch*.19],
        [right-w*.045,iy+pitch*.24],[left+w*.045,iy+pitch*.24]],z+.029,z+.059,'metal','steel',-.42);
    }
  }
  // A single continuous tube avoids capped joints where a flexible line bends.
  function hose(node, route, radius) {
    const path=route.map(p=>new T.Vector3(...p));
    let normal;
    const rings=path.map((point,i)=>{
      const tangent=path[Math.min(path.length-1,i+1)].clone().sub(path[Math.max(0,i-1)]).normalize();
      if(!normal) normal=Math.abs(tangent.z)<.9?new T.Vector3(0,0,1):new T.Vector3(0,1,0);
      normal.addScaledVector(tangent,-normal.dot(tangent)).normalize();
      const binormal=new T.Vector3().crossVectors(tangent,normal);
      return Array.from({length:6},(_,j)=>{
        const angle=j*Math.PI/3;
        return point.clone().addScaledVector(normal,radius*Math.cos(angle))
          .addScaledVector(binormal,radius*Math.sin(angle)).toArray();
      });
    });
    cap(node,rings[0],route[0],'rubber',true);
    for(let i=1;i<rings.length;i++) bridge(node,rings[i-1],rings[i],'rubber');
    cap(node,rings[rings.length-1],route[route.length-1],'rubber');
  }
  function actuator(node, from, to, r) {
    const l=Math.hypot(...to.map((v,i)=>v-from[i]));
    lathe(node,from,to,[[0,r*.78,'metal'],[l*.10,r,'shade'],[l*.49,r,'metal'],
      [l*.50,r*1.10,'brass'],[l*.58,r*1.10,'black'],[l*.61,r*.53,'steel'],
      [l*.91,r*.53,'steel'],[l*.93,r*.72,'metal'],[l,r*.72,'metal']],8);
  }
  // Three bolted shoes with gaps between the castings leave the interior visible.
  function collar(node, x, y, z, r, depth, width, surface = 'paint', lip = 'steel') {
    for(let i=0;i<3;i++) {
      const mid=Math.PI/2+i*Math.PI*2/3, half=Math.PI*.286;
      const profile=[[-depth/2,r-width,'metal'],[-depth/2,r-.018,'metal'],
        [-depth*.31,r,surface],[depth*.30,r,surface],[depth/2,r-.018,lip],
        [depth/2,r-width*.87,'metal'],[depth/2,r-width,'metal']];
      const arcs=profile.map(([dz,rr])=>Array.from({length:7},(_,j)=>{
        const a=mid-half+j*half/3;
        return [x+rr*Math.cos(a),y+rr*Math.sin(a),z+dz];
      }));
      for(let j=0;j<arcs.length;j++) {
        const a=arcs[j], b=arcs[(j+1)%arcs.length];
        for(let k=0;k<a.length-1;k++) {
          triangle(node,a[k],a[k+1],b[k+1],profile[j][2]);
          triangle(node,a[k],b[k+1],b[k],profile[j][2]);
        }
      }
      for(const k of [0,6]) {
        const end=arcs.map(a=>a[k]);
        for(let j=1;j<end.length-1;j++)
          triangle(node,end[0],end[k===0?j:j+1],end[k===0?j+1:j],'metal');
      }
      if(i!==0) wornLip(node,arcs[3][2],arcs[3][3],arcs[4][3],arcs[4][2],.03,i===1?.93:.55);
      fastener(node,x+(r-width*.53)*Math.cos(mid),y+(r-width*.53)*Math.sin(mid),z+depth/2-.003,width*.40);
    }
  }
  function gun(node, x, y, start, end, r, jacket = 'paint') {
    const l=end-start, d=Math.min(l*.15,r*.50);
    lathe(node,[x,y,start],[x,y,end],[[0,r*.78,'metal'],[l*.08,r,jacket],
      [l*.30,r,jacket],[l*.33,r*.75,'metal'],[l*.70,r*.68,'metal'],
      [l*.76,r*.98,jacket],[l-d*.45,r*.98,'steel'],[l,r*.87,'metal'],
      [l,r*.60,'black'],[l-d,r*.56,'black'],[l-d,r*.25,'lamp']],12);
  }
  function optic(node, x, y, z, radius) {
    const d=Math.min(.13,radius*.90);
    lathe(node,[x,y,z],[x,y,z+1],[[0,radius*.92,'black'],[d*.20,radius,'metal'],
      [d*.40,radius,'steel'],[d*.44,radius*.83,'black'],[d*.62,radius*.84,'metal'],
      [d*.86,radius*.90,'trim'],[d,radius*.79,'steel'],[d,radius*.65,'black'],
      [d*.76,radius*.57,'shade'],[d*.83,radius*.40,'lamp'],[d*.90,radius*.24,'lamp']],12);
  }
  function finish() {
    for (const [node, data] of parts) {
      const group = root.getObjectByName(node), geo = new T.BufferGeometry();
      geo.setAttribute('position',new T.Float32BufferAttribute(data.position,3));
      geo.setAttribute('color',new T.Float32BufferAttribute(data.color,3));
      geo.setAttribute('normal',new T.Float32BufferAttribute(data.position.length,3));
      geo.setAttribute('uv',new T.Float32BufferAttribute(data.uv,2));
      geo.setAttribute('mechFinish',new T.Float32BufferAttribute(data.finish,3));
      geo.setAttribute('mechCavity',new T.Float32BufferAttribute(data.cavity,1));
      geo.setAttribute('mechCoat',new T.Uint8BufferAttribute(data.coat,1));
      geo.computeVertexNormals();
      addMechWeathering(T,geo,pivots.get(node),node);
      geo.computeBoundingBox(); geo.computeBoundingSphere();
      const mesh = new T.Mesh(geo,material);
      mesh.name = node + ' field kit'; mesh.userData.mechPart = group.userData.mechPart;
      mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
    }
  }
  return { plate, box, rod, gun, optic, fastener, flank, bearing, vent, hose, actuator, collar, mirror, finish };
}

function fitMechVariant(T, meshData, root, variantId, material) {
  const variant = MECH_VARIANTS[variantId];
  const { plate, box, rod, gun, optic, fastener, flank, bearing, vent, hose, actuator, collar, mirror, finish } = makeMechKit(T, meshData, root, material);
  root.traverse(object => { if (object.isMesh) object.material = material; });
  root.getObjectByName('body casting').scale.x = variant.torso;
  for (const node of ['armL', 'armR']) root.getObjectByName(node + ' casting').scale.fromArray(variant.shoulders);
  const socket = root.getObjectByName('muzzleSocket'), elbow = 'elbowR';
  const mount = meshData.parts.find(p => p.name === socket.parent.name).pivot;
  root.getObjectByName(elbow + ' casting').scale.z = variant.barrel;
  socket.position.z *= variant.barrel;
  // Added barrels start inside the transformed Blender muzzle or its receiver.
  const x = socket.position.x + mount[0], y = socket.position.y + mount[1], z = socket.position.z + mount[2];
  function activeBarrel(dx, dy, start, end, radius, jacket) {
    gun(elbow, x+dx, y+dy, z+start, z+end, radius, jacket);
    socket.position.set(x+dx-mount[0], y+dy-mount[1], z+end-mount[2]);
  }
  function shoulder(sign, outline, back, front, face, rim, rake, wear) {
    plate(sign < 0 ? 'armL' : 'armR', mirror(outline,sign), back,front,face,rim,rake,0,wear);
  }
  function faceplate(outline, back, front, face, rim, wear) {
    plate('head',outline,back,front,face,rim,0,0,wear);
  }
  function visor(points, z = .647) { faceplate(points,z-.025,z,'lamp','black'); }
  if (variantId === 0) {
    // Breakwater assault. Peaked brow, split shoulder fins, extended lance with a front sight.
    faceplate([[-.30,4.36],[-.17,4.49],[.14,4.49],[.31,4.35],[.13,4.24],[-.13,4.24]],.31,.603,'paint','shade',[[2,.22,.85],[4,.05,.27]]);
    visor([[-.24,4.35],[.24,4.35],[.16,4.31],[-.16,4.31]],.615);
    for(const s of [-1,1]) {
      shoulder(s,[[1.03,4.23],[1.55,4.53],[1.83,4.54],[1.61,4.10],[1.26,3.98]],-.31,.19,'paint','metal',-.32,[[s<0?2:1,.17,.42]]);
      const node=s<0?'armL':'armR';
      shoulder(s,[[1.17,4.22],[1.55,4.42],[1.71,4.45],[1.53,4.17],[1.32,4.075]],.17,.23,'shade','black',-.32);
      shoulder(s,[[1.27,4.22],[1.60,4.40],[1.66,4.40],[1.46,4.18],[1.32,4.13]],.211,.256,'lit','metal',-.32);
      rod(node,[s*1.13,4.18,.25],[s*1.28,4.08,.307],.041,'steel');
      fastener(node,s*1.30,4.15,.282,.043);
      faceplate(mirror([[.035,4.31],[.22,4.32],[.27,4.29],[.15,4.21],[.06,4.22]],s),.59,.637,'shade','metal');
      fastener('head',s*.167,4.266,.637,.032);
      box(elbow,x+s*.125,y+.04,z+.12,.083,.15,.39,'shade','metal');
      hose(elbow,[[x+s*.16,y+.07,z+.21],[x+s*.18,y+.10,z+.32],[x+s*.145,y+.09,z+.43],[x+s*.10,y+.05,z+.46]],.022);
    }
    activeBarrel(0,0,-.17,.77,.145,'shade');
    collar(elbow,x,y,z+.51,.15,.077,.037,'shade');
    box(elbow,x,y+.14,z+.30,.065,.09,.43,'trim','metal');
  } else if (variantId === 1) {
    // A broad blast visor and layered tower shield extending below the knuckles.
    faceplate([[-.38,4.14],[-.39,4.40],[-.27,4.51],[.27,4.51],[.39,4.40],[.38,4.14],[0,4.045]],.20,.62,'paint','metal',[[3,.05,.45],[5,.48,.92]]);
    box('head',0,4.32,.633,.54,.092,.055,'black','metal');
    visor([[-.20,4.34],[.20,4.34],[.18,4.30],[-.18,4.30]],.671);
    shoulder(-1,[[.92,4.13],[1.10,4.48],[1.78,4.53],[2.05,4.24],[1.93,3.69],[1.30,3.56]],-.36,.52,'paint','shade',0,[[2,.53,.85],[3,.02,.23]]);
    plate('elbowL',[[-2.25,3.01],[-2.02,3.32],[-1.40,3.39],[-1.12,3.17],[-1.18,2.38],[-1.53,1.66],[-1.92,1.87],[-2.16,2.36]],.23,.67,'paint','metal',.12,0,[[0,.40,.64],[5,.74,.98],[6,.02,.36]]);
    plate('elbowL',[[-2.09,2.94],[-1.96,3.19],[-1.79,3.22],[-1.70,2.13],[-1.56,1.90],[-1.73,1.98],[-1.96,2.47]],.658,.74,'trim','metal',.12);
    // The upper bolted cover and the replaceable lower pad have independent seams.
    plate('elbowL',[[-1.77,3.20],[-1.43,3.27],[-1.24,3.10],[-1.29,2.78],[-1.59,2.64],[-1.72,2.70]],.703,.790,'shade','black',.12);
    plate('elbowL',[[-1.73,3.15],[-1.44,3.20],[-1.31,3.08],[-1.35,2.83],[-1.59,2.71],[-1.67,2.76]],.782,.818,'paint','metal',.12,0,[[2,.08,.51]]);
    vent('elbowL',-1.52,2.99,.832,.25,.13,2);
    plate('elbowL',[[-1.63,2.56],[-1.30,2.71],[-1.33,2.42],[-1.54,1.90],[-1.66,2.08]],.648,.737,'shade','black',.12);
    plate('elbowL',[[-1.59,2.49],[-1.37,2.59],[-1.40,2.39],[-1.54,2.03],[-1.60,2.15]],.728,.769,'lit','metal',.12);
    for(const [xx,yy,zz] of [[-1.68,3.10,.840],[-1.37,3.085,.836],[-1.58,2.78,.803],[-1.52,2.25,.765],[-1.94,3.01,.780]])
      fastener('elbowL',xx,yy,zz,.049);
    for(const [xx,yy] of [[-1.84,2.96],[-1.55,2.31]]) {
      box('elbowL',xx,yy,.17,.22,.21,.23,'shade','metal');
      actuator('elbowL',[-1.52,2.61,-.04],[xx,yy,.20],.077);
    }
    shoulder(-1,[[1.11,4.17],[1.20,4.43],[1.69,4.45],[1.92,4.22],[1.81,3.99],[1.38,3.96]],.49,.564,'shade','black');
    shoulder(-1,[[1.16,4.18],[1.26,4.37],[1.66,4.39],[1.82,4.23],[1.74,4.15],[1.38,4.09]],.558,.606,'paint','metal');
    vent('armL',-1.54,3.99,.569,.37,.15,2);
    fastener('armL',-1.31,4.25,.607,.045); fastener('armL',-1.73,4.25,.607,.045);
    for(const s of [-1,1]){
      flank('head',s,.375,4.32,.42,.29,.21,'shade');
      faceplate(mirror([[.035,4.22],[.30,4.26],[.32,4.19],[.13,4.105],[.045,4.13]],s),.606,.650,'shade','metal');
      fastener('head',s*.275,4.38,.620,.037);
    }
  } else if (variantId === 2) {
    // Flat casemate, heavy shoulder bins and a side-by-side gun cradle.
    box('head',0,4.33,.31,.89,.34,.64,'shade','metal');
    for(const s of [-1,1]) {
      optic('head',s*.235,4.36,.62,.094);
      const node=s<0?'armL':'armR';
      box(node,s*1.50,4.10,-.18,.88,.79,.96,'paint','metal');
      box(node,s*1.50,4.12,.315,.76,.62,.089,'shade','black');
      vent(node,s*1.49,4.06,.369,.56,.34,4);
      box(node,s*1.50,4.34,.365,.54,.083,.079,'lit','metal');
      for(const h of [3.88,4.34]) fastener(node,s*1.81,h,.369,.044);
      flank(node,s,1.935,4.09,-.13,.77,.57,'shade');
      bearing(node,[s*1.970,4.12,-.14],[s*2.016,4.12,-.14],.10);
    }
    box(elbow,x-.05,y,z+.08,.83,.44,.60,'shade','metal');
    activeBarrel(-.22,0,-.16,1.05,.192,'paint');
    gun(elbow,x+.22,y,z-.16,z+1.05,.192,'paint');
    for(const s of [-1,1]){
      box(elbow,x+s*.22,y+.162,z+.29,.25,.14,.53,'shade','metal');
      actuator(elbow,[x+s*.22,y+.20,z+.31],[x+s*.22,y+.13,z+.66],.062);
      fastener(elbow,x+s*.37,y+.119,z+.380,.05);
    }
    box('elbowL',-1.69,2.67,.08,.54,.79,.71,'shade','metal');
    vent('elbowL',-1.69,2.67,.444,.37,.44,4);
    flank('elbowL',-1,1.95,2.67,.03,.53,.53);
    for(const s of [-1,1]) {fastener('head',s*.35,4.25,.635,.037);fastener('head',s*.35,4.41,.635,.037);}
  } else if (variantId === 3) {
    // Split red mask, swept shoulders and a long asymmetric forearm cutter.
    faceplate([[-.34,4.47],[-.12,4.42],[0,4.37],[.12,4.42],[.34,4.47],[.23,4.20],[0,4.06],[-.23,4.20]],.26,.62,'shade','metal');
    for(const s of [-1,1]) {
      visor(mirror([[.045,4.31],[.29,4.40],[.24,4.33],[.09,4.27]],s),.638);
      shoulder(s,[[.91,4.06],[1.08,4.23],[1.90,4.51],[1.62,4.10],[1.35,3.89]],-.31,.34,'paint','metal',-.25,[[s<0?2:1,.04,.32]]);
      shoulder(s,[[1.03,4.095],[1.20,4.23],[1.76,4.43],[1.57,4.20],[1.30,4.015]],.324,.380,'shade','black',-.25);
      shoulder(s,[[1.14,4.15],[1.30,4.23],[1.66,4.36],[1.50,4.22],[1.25,4.09]],.367,.409,'paint','metal',-.25);
      const node=s<0?'armL':'armR';
      fastener(node,s*1.25,4.14,.424,.044);fastener(node,s*1.46,4.24,.405,.037);
      faceplate(mirror([[.05,4.23],[.25,4.28],[.21,4.20],[.085,4.14]],s),.611,.649,'paint','metal');
      fastener('head',s*.145,4.214,.65,.033);
    }
    plate('elbowL',[[-1.42,2.83],[-1.62,3.00],[-1.82,2.78],[-2.21,1.68],[-2.30,1.29],[-1.88,1.69],[-1.51,2.32]],.14,.42,'steel','metal',-.35);
    plate('elbowL',[[-1.51,2.81],[-1.66,2.85],[-1.81,2.49],[-2.13,1.67],[-1.76,2.16]],.39,.455,'paint','shade',-.35);
    plate('elbowL',[[-1.24,2.74],[-1.44,2.90],[-1.61,2.73],[-1.54,2.48],[-1.32,2.42]],.31,.53,'shade','metal');
    bearing('elbowL',[-1.54,2.70,.47],[-1.54,2.70,.63],.173);
    actuator('elbowL',[-1.31,2.84,.475],[-1.61,2.55,.515],.063);
    hose('elbowL',[[-1.31,2.81,.42],[-1.29,2.93,.48],[-1.41,3.00,.47],[-1.62,2.89,.46],[-1.66,2.74,.47]],.033);
    for(const [xx,yy,zz] of [[-1.72,2.58,.372],[-1.87,2.19,.507],[-2.02,1.84,.642]])
      fastener('elbowL',xx,yy,zz,.048);
    plate('elbowL',[[-1.81,2.48],[-1.88,2.42],[-2.16,1.69],[-2.03,1.88]],.40,.480,'shade','metal',-.35);
  } else if (variantId === 4) {
    // Offset rangefinder, single whip, reduced shoulder castings and side aerial.
    box('head',-.03,4.33,.37,.70,.31,.48,'shade','metal');
    optic('head',-.15,4.33,.61,.173); optic('head',.14,4.36,.61,.068);
    box('head',-.12,4.49,.53,.42,.072,.44,'paint','metal');
    flank('head',-1,.37,4.31,.39,.33,.23,'shade');
    bearing('head',[-.396,4.31,.39],[-.440,4.31,.39],.071);
    hose('head',[[-.29,4.23,.57],[-.36,4.205,.54],[-.395,4.205,.38],[-.38,4.26,.21],[-.31,4.30,.16]],.035);
    for(const xx of [.082,.19]) fastener('head',xx,4.26,.615,.033);
    rod('head',[.21,4.39,.02],[.39,4.72,-.09],.029,'metal');
    actuator('head',[.20,4.385,.024],[.31,4.58,-.039],.057);
    rod('head',[.375,4.69,-.08],[.43,4.80,-.10],.015,'trim');
    shoulder(-1,[[1.01,3.91],[1.07,4.22],[1.35,4.32],[1.63,4.12],[1.48,3.91]],-.16,.24,'shade','metal');
    box('armL',-1.44,4.28,.055,.68,.26,.38,'paint','metal');
    optic('armL',-1.61,4.28,.25,.085);
    box('armL',-1.44,4.425,.065,.66,.05,.43,'shade','metal');
    vent('armL',-1.32,4.29,.257,.27,.15,3);
    flank('armL',-1,1.77,4.28,.04,.32,.18,'shade');
    hose('armL',[[-1.56,4.17,.15],[-1.59,4.09,.205],[-1.46,4.015,.247],[-1.32,4.015,.21],[-1.27,4.11,.04]],.035);
    for(const xx of [-1.70,-1.20]) fastener('armL',xx,4.37,.246,.035);
    rod('armR',[1.27,4.11,-.22],[1.58,4.55,-.39],.035,'metal');
    actuator('armR',[1.27,4.11,-.22],[1.45,4.36,-.315],.063);
    box(elbow,x,y+.19,z-.17,.13,.15,.61,'shade','metal');
    optic(elbow,x,y+.19,z+.129,.065);
    hose(elbow,[[x-.06,y+.22,z-.32],[x-.13,y+.22,z-.30],[x-.17,y+.175,z-.19],[x-.15,y+.06,z-.15]],.023);
  } else if (variantId === 5) {
    // Caged cab, winch drum and two excavator jaws with a clear opening.
    box('head',0,4.32,.36,.78,.42,.49,'paint','shade');
    box('head',0,4.33,.62,.61,.20,.068,'black','metal');
    for(const i of [-1,0,1]) box('head',i*.187,4.34,.66,.126,.099,.034,'lamp','metal');
    box('head',0,4.48,.57,.67,.07,.29,'shade','metal');
    for(const s of [-1,1]){
      flank('head',s,.382,4.31,.37,.36,.25,'shade');
      rod('head',[s*.27,4.21,.648],[s*.30,4.42,.651],.026,'steel',6);
      fastener('head',s*.29,4.47,.665,.035);
    }
    box('armR',1.45,4.03,-.08,.72,.54,.82,'paint','shade');
    vent('armR',1.46,4.04,.343,.53,.31,3);
    flank('armR',1,1.80,4.03,-.07,.59,.35,'shade');
    rod('armL',[-1.80,4.02,-.10],[-1.11,4.02,-.10],.31,'metal',12);
    for(const xx of [-1.76,-1.18]) rod('armL',[xx-.045,4.02,-.10],[xx+.045,4.02,-.10],.365,'trim',12);
    bearing('armL',[-1.80,4.02,-.10],[-1.885,4.02,-.10],.242);
    for(const xx of [-1.65,-1.53,-1.41,-1.29]) rod('armL',[xx-.025,4.02,-.10],[xx+.025,4.02,-.10],.325,'rubber',12);
    box('handL',-1.50,2.12,.33,.74,.36,.52,'paint','metal');
    plate('handL',[[-1.67,2.19],[-1.92,2.19],[-2.12,1.79],[-2.00,1.41],[-1.77,1.32],[-1.86,1.66],[-1.68,1.88]],.25,.61,'paint','metal');
    plate('handL',[[-1.33,2.18],[-1.12,2.11],[-1.00,1.75],[-1.12,1.49],[-1.36,1.33],[-1.24,1.69],[-1.36,1.90]],.25,.61,'paint','metal');
    // The clevis pins carry each jaw, leaving the polished sliding links independent.
    for(const [s,pin] of [[-1,-1.785],[1,-1.225]]){
      bearing('handL',[pin,2.075,.57],[pin,2.075,.698],.119);
      const heel=-1.52+s*.47;
      actuator('handL',[-1.51+s*.09,2.235,.585],[heel,1.82,.625],.069);
      bearing('handL',[heel,1.82,.598],[heel,1.82,.684],.077);
      hose('handL',[[-1.52+s*.02,2.245,.51],[-1.51+s*.14,2.34,.56],
        [-1.51+s*.30,2.34,.52],[-1.51+s*.38,2.21,.50],[pin,2.09,.435]],.037);
      const contact=s<0?[[-2.045,1.69],[-1.99,1.475],[-1.82,1.365],[-1.90,1.58]]:
        [[-1.058,1.69],[-1.16,1.50],[-1.32,1.38],[-1.22,1.60]];
      plate('handL',contact,.55,.633,'steel','metal');
    }
    box('handL',-1.51,2.145,.604,.22,.14,.08,'shade','metal');
    fastener('handL',-1.51,2.145,.644,.043);
  } else if (variantId === 6) {
    // Armored furnace mask, orange shoulder bumpers and a five-bore rotary cage.
    faceplate([[-.34,4.37],[-.19,4.53],[.19,4.53],[.34,4.37],[.27,4.13],[.13,4.055],[-.13,4.055],[-.27,4.13]],.19,.64,'shade','metal',[[4,.27,.68]]);
    for(const xx of [-.16,0,.16]) box('head',xx,4.295,.655,.065,.193,.05,'lamp','black');
    faceplate([[-.24,4.41],[-.13,4.49],[.15,4.49],[.24,4.41],[.18,4.389],[-.18,4.389]],.63,.697,'paint','metal');
    for(const s of [-1,1]){
      faceplate(mirror([[.095,4.15],[.28,4.23],[.25,4.14],[.13,4.095]],s),.631,.689,'metal','black');
      fastener('head',s*.25,4.365,.645,.041);
    }
    for(const s of [-1,1]) {
      shoulder(s,[[.99,4.13],[1.18,4.43],[1.66,4.44],[1.94,4.15],[1.84,3.89],[1.40,3.79]],-.32,.45,'shade','metal');
      shoulder(s,[[1.44,4.41],[1.61,4.41],[1.86,4.17],[1.82,4.05],[1.73,4.10]],.442,.492,'trim','metal',0,[[s<0?1:2,.12,.58]]);
      const node=s<0?'armL':'armR';
      shoulder(s,[[1.14,4.16],[1.26,4.34],[1.47,4.34],[1.65,4.12],[1.60,3.98],[1.35,3.95]],.44,.489,'paint','black');
      vent(node,s*1.41,4.12,.501,.375,.235,3);
      for(const [xx,yy] of [[1.24,4.28],[1.58,4.025],[1.77,4.15]]) fastener(node,s*xx,yy,.494,.044);
      shoulder(s,[[1.44,3.91],[1.52,3.94],[1.72,3.99],[1.69,3.93],[1.52,3.87]],.447,.495,'steel','metal');
    }
    rod(elbow,[x,y,z-.23],[x,y,z+.43],.417,'metal',12);
    collar(elbow,x,y,z+.543,.402,.145,.130,'trim','trim');
    for(let i=0;i<3;i++){
      const angle=Math.PI/2+i*Math.PI*2/3, dx=Math.cos(angle)*.351, dy=Math.sin(angle)*.351;
      actuator(elbow,[x+dx,y+dy,z+.31],[x+dx,y+dy,z+.566],.067);
    }
    for(let i=0;i<5;i++){
      const angle=Math.PI/2 + i*Math.PI*2/5, dx=.23*Math.cos(angle), dy=.23*Math.sin(angle);
      if(i===0) activeBarrel(dx,dy,-.06,.94,.119,'metal');
      else gun(elbow,x+dx,y+dy,z-.06,z+.94,.119,'metal');
    }
  } else {
    // Faceted wedge helmet and paired dorsal vanes sweep up behind the shoulders.
    faceplate([[-.37,4.36],[0,4.63],[.37,4.36],[.16,4.18],[0,4.09],[-.16,4.18]],.23,.66,'paint','shade',[[2,.11,.44],[3,.77,.94]]);
    for(const s of [-1,1]){
      visor(mirror([[.025,4.28],[.29,4.37],[.21,4.29],[.055,4.24]],s),.684);
      plate('body',mirror([[.42,3.81],[.52,4.18],[1.02,4.70],[.89,4.18],[.73,3.86]],s),-.48,-.17,'trim','metal',-.64);
      plate('body',mirror([[.54,4.05],[.62,4.24],[.97,4.61],[.80,4.23],[.65,4.035]],s),-.202,-.133,'shade','metal',-.64);
      plate('body',mirror([[.49,3.93],[.55,4.14],[.75,4.22],[.72,4.025],[.62,3.91]],s),-.122,.015,'paint','metal');
      bearing('body',[s*.632,4.063,-.012],[s*.632,4.063,.09],.086);
      shoulder(s,[[.94,4.15],[1.17,4.37],[1.86,4.20],[1.55,4.01],[1.33,3.92]],-.27,.34,'lit','shade');
      shoulder(s,[[1.24,4.32],[1.59,4.24],[1.61,4.21],[1.32,4.25]],.327,.357,'trim','metal');
      shoulder(s,[[1.02,4.15],[1.18,4.29],[1.71,4.18],[1.49,4.045],[1.33,3.99]],.337,.383,'shade','metal');
      shoulder(s,[[1.09,4.15],[1.195,4.25],[1.61,4.17],[1.46,4.085],[1.32,4.045]],.375,.412,'lit','metal');
      const node=s<0?'armL':'armR';
      fastener(node,s*1.22,4.17,.414,.042);fastener(node,s*1.48,4.16,.414,.035);
      faceplate(mirror([[.07,4.24],[.25,4.29],[.18,4.22],[.06,4.15]],s),.648,.689,'shade','metal');
      fastener('head',s*.15,4.225,.691,.029);
    }
    activeBarrel(0,0,-.16,.52,.133,'shade');
    for(const s of [-1,1]){
      rod(elbow,[x+s*.21,y,z-.25],[x+s*.14,y,z+.41],.052,'trim');
      box(elbow,x+s*.16,y+.053,z+.025,.112,.14,.42,'lit','metal');
      fastener(elbow,x+s*.16,y+.06,z+.236,.041);
    }
  }
  finish();
  root.userData.variantId = variantId;
}

function createMechModel(T, meshData, variantId = 0) {
  let cache = mechPrefabCache.get(meshData);
  if (!cache) {
    cache = { chassis: makeMechChassis(T,meshData), textures: makeMechTextures(T), prefabs: new Map() };
    mechPrefabCache.set(meshData,cache);
  }
  if (!Number.isInteger(variantId) || !MECH_VARIANTS[variantId]) variantId = 0;
  if (!cache.prefabs.has(variantId)) {
    const prefab = cache.chassis.clone();
    const material = makeMechFinish(T,cache.textures,MECH_VARIANTS[variantId]);
    fitMechVariant(T,meshData,prefab,variantId,material);
    cache.prefabs.set(variantId,prefab);
  }
  return cache.prefabs.get(variantId).clone();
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
