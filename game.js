import * as THREE from 'three';

// ---------------------------------------------------------------- constants
const PHYS_HZ = 120;                 // fixed physics rate (high-refresh safe)
const STEP = 1 / PHYS_HZ;
const GRAVITY = 26;
const MOVE_SPEED = 8;
const AIR_CONTROL = 0.85;
const JUMP_V = 10;
const POGO_V_MIN = 9.5;   // enough to clear the first platform ledges
const POGO_V_HELD = 14.5;
const COYOTE_TIME = 0.12;
const JUMP_BUFFER = 0.12;
const DEATH_Y = -25;
const PLAYER_HALF = new THREE.Vector3(0.38, 0.85, 0.38);

// ---------------------------------------------------------------- renderer
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a0a2a);
scene.fog = new THREE.Fog(0x4a1a22, 55, 170);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 500);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ---------------------------------------------------------------- lights
scene.add(new THREE.HemisphereLight(0x8888ff, 0x883322, 0.75));
const sun = new THREE.DirectionalLight(0xffeecc, 1.6);
sun.position.set(40, 60, 25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
sun.shadow.camera.far = 200;
scene.add(sun);

// ---------------------------------------------------------------- sky
{
  const starGeo = new THREE.BufferGeometry();
  const pos = [];
  for (let i = 0; i < 900; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(300);
    if (v.y > -20) pos.push(v.x, v.y, v.z);
  }
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({
    color: 0xffffff, size: 1.6, sizeAttenuation: false, fog: false,
  })));
  // Earth, hanging in the sky — the way home
  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(9, 24, 24),
    new THREE.MeshBasicMaterial({ color: 0x3366ff, fog: false }));
  earth.position.set(-120, 90, -220);
  scene.add(earth);
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(2.4, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xbbbbbb, fog: false }));
  moon.position.set(-102, 96, -215);
  scene.add(moon);
  // Phobos, tumbling potato moon
  const phobos = new THREE.Mesh(new THREE.SphereGeometry(3.5, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0x99786a, fog: false }));
  phobos.scale.set(1, 0.78, 0.88);
  phobos.position.set(150, 105, -175);
  scene.add(phobos);
  // sky dome: black space above fading to dusty martian glow at the horizon
  const skyCan = document.createElement('canvas');
  skyCan.width = 4; skyCan.height = 256;
  const sc = skyCan.getContext('2d');
  const grad = sc.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#040210');
  grad.addColorStop(0.55, '#140620');
  grad.addColorStop(0.82, '#4a1626');
  grad.addColorStop(1, '#8a3822');
  sc.fillStyle = grad; sc.fillRect(0, 0, 4, 256);
  const skyTex = new THREE.CanvasTexture(skyCan);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  scene.add(new THREE.Mesh(
    new THREE.SphereGeometry(360, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false })));
}

// drifting red dust in the air
const dust = (() => {
  const geo = new THREE.BufferGeometry();
  const pos = [];
  for (let i = 0; i < 240; i++)
    pos.push((Math.random() - 0.5) * 160, 0.5 + Math.random() * 12, (Math.random() - 0.5) * 160);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const p = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xcc8855, size: 0.09, transparent: true, opacity: 0.55 }));
  scene.add(p);
  return p;
})();

// ---------------------------------------------------------------- platforms
// Each platform: axis-aligned box {cx, cy, cz, sx, sy, sz} (center + full size)
const platforms = [];
const thrustFlames = [];   // animated exhaust flames under the platforms
const platGroup = new THREE.Group();
scene.add(platGroup);

function addPlatform(cx, cy, cz, sx, sy, sz, color = 0x30a030, opts = {}) {
  const p = { base: new THREE.Vector3(cx, cy, cz), c: new THREE.Vector3(cx, cy, cz),
              prev: new THREE.Vector3(cx, cy, cz), s: new THREE.Vector3(sx, sy, sz),
              move: opts.move || null };
  let mesh;
  if (opts.plain) {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz),
      new THREE.MeshLambertMaterial({ color }));
    mesh.castShadow = mesh.receiveShadow = true;
  } else {
    // hover-platform look: coloured top plate on a metal hull, held up by
    // thrusters — like the lifter platforms in the old games
    mesh = new THREE.Group();
    const capH = Math.min(0.34, sy * 0.45);
    const capM = new THREE.MeshLambertMaterial({ color });
    if (opts.move) capM.emissive = new THREE.Color(color).multiplyScalar(0.22);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(sx, capH, sz), capM);
    cap.position.y = sy / 2 - capH / 2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.82, sy - capH, sz * 0.82),
      new THREE.MeshLambertMaterial({ color: 0x4d4d58 }));
    body.position.y = -capH / 2;
    cap.castShadow = cap.receiveShadow = true;
    body.castShadow = body.receiveShadow = true;
    mesh.add(cap, body);
    const nozM = new THREE.MeshLambertMaterial({ color: 0x33333c });
    const spots = Math.min(sx, sz) >= 4
      ? [[-sx * 0.3, -sz * 0.3], [sx * 0.3, -sz * 0.3], [-sx * 0.3, sz * 0.3], [sx * 0.3, sz * 0.3]]
      : [[-sx * 0.25, 0], [sx * 0.25, 0]];
    for (const [tx, tz] of spots) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.23, 0.28, 10), nozM);
      noz.position.set(tx, -sy / 2 - 0.1, tz);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.6, 8),
        new THREE.MeshBasicMaterial({ color: 0xffaa33, transparent: true, opacity: 0.85 }));
      flame.rotation.x = Math.PI;   // point the exhaust downward
      flame.position.set(tx, -sy / 2 - 0.5, tz);
      flame.userData.ph = Math.random() * Math.PI * 2;
      thrustFlames.push(flame);
      mesh.add(noz, flame);
    }
  }
  mesh.position.copy(p.c);
  platGroup.add(mesh);
  p.mesh = mesh;
  platforms.push(p);
  return p;
}

// ground — cratered, mottled martian surface (painted onto a canvas)
{
  const ground = addPlatform(0, -1, 0, 170, 2, 170, 0xa04020, { plain: true });
  const can = document.createElement('canvas');
  can.width = can.height = 512;
  const c = can.getContext('2d');
  c.fillStyle = '#a84424'; c.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 900; i++) {          // rusty mottling
    c.fillStyle = `rgba(${120 + Math.random() * 80 | 0},${38 + Math.random() * 32 | 0},${16 + Math.random() * 22 | 0},0.35)`;
    c.beginPath();
    c.arc(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 13, 0, 7);
    c.fill();
  }
  for (let i = 0; i < 15; i++) {           // impact craters with lit rims
    const x = Math.random() * 512, y = Math.random() * 512, r = 7 + Math.random() * 20;
    c.fillStyle = 'rgba(55,18,8,0.55)';
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.strokeStyle = 'rgba(235,145,90,0.5)'; c.lineWidth = 3;
    c.beginPath(); c.arc(x, y, r + 2, Math.PI * 1.05, Math.PI * 1.95); c.stroke();
  }
  const gTex = new THREE.CanvasTexture(can);
  gTex.colorSpace = THREE.SRGBColorSpace;
  gTex.wrapS = gTex.wrapT = THREE.RepeatWrapping;
  gTex.repeat.set(3, 3);
  ground.mesh.material = new THREE.MeshLambertMaterial({ map: gTex });
}

// solid decor the camera must not clip through (see updateVisuals)
const camBlockers = [];

// scattered martian boulders
{
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockCols = [0x8a3a1e, 0x9c4a26, 0x6e2f18, 0x7d685a];
  for (let i = 0; i < 26; i++) {
    const m = new THREE.Mesh(rockGeo, new THREE.MeshLambertMaterial({ color: rockCols[i % 4] }));
    const a = Math.random() * Math.PI * 2, r = 12 + Math.random() * 68;
    const s = 0.35 + Math.random() * 1.2;
    m.position.set(Math.cos(a) * r, s * 0.2, Math.sin(a) * r);
    m.scale.set(s * (0.7 + Math.random() * 0.6), s * (0.5 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.6));
    m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    camBlockers.push(m);
  }
}

// jagged mountain silhouettes ringing the horizon
{
  const mountM = new THREE.MeshLambertMaterial({ color: 0x5a2418 });
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * Math.PI * 2 + ((i * 7) % 5) * 0.13;
    const h = 14 + (i * 13) % 24, r = 24 + (i * 11) % 18;
    const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), mountM);
    m.position.set(Math.cos(a) * (116 + (i * 29) % 32), h / 2 - 2, Math.sin(a) * (116 + (i * 29) % 32));
    m.rotation.y = i * 1.7;
    scene.add(m);
    camBlockers.push(m);
  }
}

// the edge of Mars: a line of rim boulders so you can SEE where the world
// ends before you walk off it, plus a dark cliff face below the rim
{
  const rimM = new THREE.MeshLambertMaterial({ color: 0x7a3018 });
  const rimGeo = new THREE.DodecahedronGeometry(1, 0);
  for (let i = -80; i <= 80; i += 8) {
    for (const [x, z] of [[i, 83], [i, -83], [83, i], [-83, i]]) {
      const m = new THREE.Mesh(rimGeo, rimM);
      const s = 0.9 + (Math.abs(i * 31 + x) % 7) * 0.22;
      m.position.set(x + i % 3, s * 0.45, z + x % 3);
      m.scale.set(s, s * 0.8, s);
      m.rotation.set(i, x, z);
      m.castShadow = true;
      scene.add(m);
      camBlockers.push(m);
    }
  }
  const cliffM = new THREE.MeshLambertMaterial({ color: 0x3a170c });
  for (const [x, z, sx, sz] of [[0, 86, 176, 4], [0, -86, 176, 4], [86, 0, 4, 170], [-86, 0, 4, 170]]) {
    const w = new THREE.Mesh(new THREE.BoxGeometry(sx, 16, sz), cliffM);
    w.position.set(x, -9.5, z);
    scene.add(w);
    camBlockers.push(w);
  }
}

// scattered martian rocks & green mars-trees (decor, some are platforms)
function marsTree(x, z, s = 1) {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.25 * s, 0.35 * s, 2.4 * s, 8),
    new THREE.MeshLambertMaterial({ color: 0x707030 }));
  trunk.position.y = 1.2 * s;
  trunk.castShadow = true;
  g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const blob = new THREE.Mesh(new THREE.SphereGeometry((0.9 - i * 0.22) * s, 10, 8),
      new THREE.MeshLambertMaterial({ color: 0x30b030 }));
    blob.position.y = (2.2 + i * 0.9) * s;
    blob.castShadow = true;
    g.add(blob);
  }
  g.position.set(x, 0, z);
  scene.add(g);
  camBlockers.push(g);
}
const treeSpots = [[14, 6], [-12, 10], [18, -14], [-20, -8], [8, 22], [-6, -24],
                   [30, 18], [-28, 20], [24, 30], [-16, 34], [34, -6], [-34, -18]];
for (const [x, z] of treeSpots) marsTree(x, z, 0.8 + ((x * z) % 5 + 5) % 5 * 0.12);

// ---- Chain N (north, -z): easy hops -> JOYSTICK
addPlatform(0, 1.0, -14, 5, 1, 5, 0x30a030);
addPlatform(0, 2.2, -21, 4, 1, 4, 0x2f9f4f);
addPlatform(4, 3.4, -27, 4, 1, 4, 0x30a030);
addPlatform(9, 4.6, -32, 4, 1, 4, 0x2f9f4f);
addPlatform(9, 5.8, -39, 4, 1, 4, 0x30a030);
addPlatform(4, 7.0, -44, 5, 1, 5, 0x2f9f4f);
addPlatform(-2, 8.2, -48, 6, 1, 6, 0xd0d040);       // part pedestal

// ---- Chain E (east, +x): moving platforms -> BATTERY
addPlatform(14, 1.2, 2, 5, 1, 5, 0x3090c0);
addPlatform(21, 2.4, 5, 4, 1, 4, 0x3090c0);
addPlatform(28, 3.2, 5, 3.5, 1, 3.5, 0x50b0e0, { move: { axis: 'z', amp: 5, speed: 1.0 } });
addPlatform(35, 4.0, 0, 3.5, 1, 3.5, 0x50b0e0, { move: { axis: 'z', amp: 5, speed: 1.3, phase: 2 } });
addPlatform(42, 4.8, -3, 4, 1, 4, 0x3090c0);
addPlatform(48, 5.6, 2, 5, 1, 5, 0xd0d040);          // part pedestal

// ---- Chain S (south, +z): pogo tower -> VACUUM (big vertical steps, needs pogo)
addPlatform(-2, 1.0, 16, 5, 1, 5, 0xc07030);
addPlatform(3, 3.6, 21, 4, 1, 4, 0xc07030);
addPlatform(-2, 6.4, 25, 4, 1, 4, 0xd08040);
addPlatform(-8, 9.2, 21, 4, 1, 4, 0xc07030);
addPlatform(-8, 12.0, 14, 4, 1, 4, 0xd08040);
addPlatform(-2, 14.2, 12, 6, 1, 6, 0xd0d040);        // part pedestal

// ---- Chain W (west, -x): long jumps over a chasm -> FUEL FLASK
addPlatform(-14, 1.2, -2, 5, 1, 5, 0x9040b0);
addPlatform(-21, 1.8, -6, 4, 1, 4, 0x9040b0);
addPlatform(-27, 2.4, -1, 3.5, 1, 3.5, 0xb060d0, { move: { axis: 'x', amp: 4, speed: 1.2 } });
addPlatform(-34, 3.2, 4, 4, 1, 4, 0x9040b0);
addPlatform(-41, 4.2, 0, 4, 1, 4, 0xb060d0);
addPlatform(-47, 5.0, -6, 5, 1, 5, 0xd0d040);        // part pedestal

// ---------------------------------------------------------------- the ship
const ship = new THREE.Group();
{
  const grey = new THREE.MeshLambertMaterial({ color: 0xb0b0c0 });
  const red = new THREE.MeshLambertMaterial({ color: 0xcc2222 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.8, 5, 14), grey);
  body.position.y = 3.2; body.castShadow = true;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.6, 14), red);
  nose.position.y = 7.0; nose.castShadow = true;
  ship.add(body, nose);
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.6, 1.6), red);
    const a = i / 3 * Math.PI * 2;
    fin.position.set(Math.cos(a) * 1.9, 1.4, Math.sin(a) * 1.9);
    fin.rotation.y = -a + Math.PI / 2;
    fin.castShadow = true;
    ship.add(fin);
  }
  const window_ = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 12),
    new THREE.MeshLambertMaterial({ color: 0x66ddff, emissive: 0x224466 }));
  window_.position.set(0, 4.6, 1.45);
  ship.add(window_);
  // flame (hidden until liftoff)
  const flame = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3.4, 12),
    new THREE.MeshBasicMaterial({ color: 0xffaa22 }));
  flame.rotation.x = Math.PI;
  flame.position.y = -1.2;
  flame.visible = false;
  ship.flame = flame;
  ship.add(flame);
  ship.position.set(0, 0, 0);
  scene.add(ship);
}
// invisible collider so you can't walk through the rocket
{
  const col = addPlatform(0, 4, 0, 3.2, 8, 3.2, 0x000000, { plain: true });
  col.mesh.visible = false;
}
camBlockers.push(platGroup, ship);

// ---------------------------------------------------------------- pickups
const pickups = [];   // { mesh, kind, r, taken, spin }
const PART_NAMES = ['JOYSTICK', 'BATTERY', 'VACUUM', 'FUEL FLASK'];

function addPickup(kind, x, y, z, extra = {}) {
  let mesh;
  if (kind === 'candy') {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5),
      new THREE.MeshLambertMaterial({ color: [0xff4444, 0xffee44, 0x44aaff][pickups.length % 3], emissive: 0x331111 }));
  } else if (kind === 'ammo') {
    mesh = new THREE.Group();
    const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.7, 10),
      new THREE.MeshLambertMaterial({ color: 0xdddddd }));
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.15, 8),
      new THREE.MeshLambertMaterial({ color: 0xffcc00 }));
    tip.position.y = 0.42;
    mesh.add(cell, tip);
  } else { // part
    mesh = buildPartMesh(extra.part);
  }
  mesh.position.set(x, y, z);
  mesh.traverse(o => { if (o.isMesh) o.castShadow = true; });
  scene.add(mesh);
  pickups.push({ mesh, kind, part: extra.part, r: kind === 'part' ? 1.3 : 0.9,
                 taken: false, baseY: y });
}

function buildPartMesh(idx) {
  const g = new THREE.Group();
  const add = (geo, color, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color }));
    m.position.set(x, y, z); g.add(m); return m;
  };
  if (idx === 0) {          // joystick
    add(new THREE.BoxGeometry(0.9, 0.35, 0.9), 0x222222);
    add(new THREE.CylinderGeometry(0.09, 0.09, 0.8, 8), 0x888888, 0, 0.5);
    add(new THREE.SphereGeometry(0.24, 10, 10), 0xdd2222, 0, 0.95);
  } else if (idx === 1) {   // battery
    add(new THREE.CylinderGeometry(0.42, 0.42, 1.1, 12), 0x2266dd);
    add(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 8), 0xcccccc, 0, 0.62);
  } else if (idx === 2) {   // vacuum cleaner
    add(new THREE.SphereGeometry(0.55, 12, 10), 0xbb44bb);
    add(new THREE.CylinderGeometry(0.09, 0.09, 1.0, 8), 0x999999, 0.45, 0.45).rotation.z = -0.8;
    add(new THREE.BoxGeometry(0.5, 0.2, 0.3), 0x777777, 0.9, 0.9);
  } else {                  // fuel flask
    add(new THREE.CylinderGeometry(0.34, 0.44, 0.9, 10), 0x22aa66);
    add(new THREE.CylinderGeometry(0.12, 0.12, 0.4, 8), 0x116633, 0, 0.6);
    add(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 8), 0xddaa22, 0, 0.84);
  }
  return g;
}

// parts on the yellow pedestals
addPickup('part', -2, 9.7, -48, { part: 0 });
addPickup('part', 48, 7.1, 2,  { part: 1 });
addPickup('part', -2, 15.7, 12, { part: 2 });
addPickup('part', -47, 6.5, -6, { part: 3 });

// candy trails along each chain + a few on the ground
const candySpots = [
  [0, 2.2, -14], [0, 3.4, -21], [4, 4.6, -27], [9, 5.8, -32], [9, 7.0, -39], [4, 8.2, -44],
  [14, 2.4, 2], [21, 3.6, 5], [42, 6.0, -3],
  [-2, 2.2, 16], [3, 4.8, 21], [-2, 7.6, 25], [-8, 10.4, 21], [-8, 13.2, 14],
  [-14, 2.4, -2], [-21, 3.0, -6], [-34, 4.4, 4], [-41, 5.4, 0],
  [6, 1.0, 6], [-6, 1.0, 6], [6, 1.0, -6], [-6, 1.0, -6], [12, 1.0, -10], [-12, 1.0, 12],
];
for (const [x, y, z] of candySpots) addPickup('candy', x, y, z);
for (const [x, y, z] of [[10, 1.0, 14], [-16, 1.0, -14], [24, 4.4, 5], [-27, 3.6, -1],
                         [20, 1.0, -24], [-24, 1.0, 26], [32, 1.0, 32], [-32, 1.0, -32],
                         [0, 1.0, 34], [43, 6.0, -4.2], [-8, 13.2, 15]])
  addPickup('ammo', x, y, z);

// ---------------------------------------------------------------- keen model
function buildKeen() {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  const mk = (geo, m, x, y, z, parent = g) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z); mesh.castShadow = true;
    parent.add(mesh); return mesh;
  };
  // legs (pivot groups at hip so they swing)
  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(0.18, 0.75, 0); legR.position.set(-0.18, 0.75, 0);
  mk(new THREE.BoxGeometry(0.26, 0.75, 0.28), mat(0x3355cc), 0, -0.375, 0, legL); // jeans
  mk(new THREE.BoxGeometry(0.26, 0.75, 0.28), mat(0x3355cc), 0, -0.375, 0, legR);
  mk(new THREE.BoxGeometry(0.3, 0.18, 0.48), mat(0xdd2222), 0, -0.78, 0.08, legL); // red sneakers
  mk(new THREE.BoxGeometry(0.3, 0.18, 0.48), mat(0xdd2222), 0, -0.78, 0.08, legR);
  g.add(legL, legR);
  // torso — red shirt
  mk(new THREE.BoxGeometry(0.62, 0.66, 0.4), mat(0xcc4796), 0, 1.1, 0);
  // arms
  const armL = new THREE.Group(), armR = new THREE.Group();
  armL.position.set(0.4, 1.38, 0); armR.position.set(-0.4, 1.38, 0);
  mk(new THREE.BoxGeometry(0.18, 0.6, 0.2), mat(0xcc4796), 0, -0.25, 0, armL);
  mk(new THREE.BoxGeometry(0.18, 0.6, 0.2), mat(0xcc4796), 0, -0.25, 0, armR);
  mk(new THREE.BoxGeometry(0.16, 0.16, 0.16), mat(0xffcc99), 0, -0.6, 0, armL); // hands
  mk(new THREE.BoxGeometry(0.16, 0.16, 0.16), mat(0xffcc99), 0, -0.6, 0, armR);
  // the famous Keen 4 wrist computer, on the left wrist
  mk(new THREE.BoxGeometry(0.22, 0.1, 0.24), mat(0x333340), 0, -0.46, 0, armL); // band
  const wScreen = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.13, 0.17),
    new THREE.MeshLambertMaterial({ color: 0x55eebb, emissive: 0x0d4433 }));
  wScreen.position.set(0.12, -0.46, 0);
  armL.add(wScreen);
  g.add(armL, armR);
  // head with simple face
  mk(new THREE.BoxGeometry(0.42, 0.4, 0.4), mat(0xffcc99), 0, 1.66, 0.02);
  mk(new THREE.BoxGeometry(0.06, 0.07, 0.02), mat(0x223366), 0.09, 1.7, 0.225);   // eyes
  mk(new THREE.BoxGeometry(0.06, 0.07, 0.02), mat(0x223366), -0.09, 1.7, 0.225);
  mk(new THREE.BoxGeometry(0.16, 0.03, 0.02), mat(0xaa5544), 0, 1.55, 0.225);     // mouth
  // -- yellow football helmet, painted like the Keen box art --
  // One sphere, poles rotated onto the ears. Latitude bands of the texture
  // then become rings running front -> crown -> back, so the green-white-green
  // stripe and the ear holes are simply painted straight onto a canvas.
  const HR = 0.36, HC = new THREE.Vector3(0, 1.68, -0.02);
  const hCan = document.createElement('canvas');
  hCan.width = 32; hCan.height = 256;          // x: around, y: ear-to-ear
  const hCtx = hCan.getContext('2d');
  hCtx.fillStyle = '#f2c91d'; hCtx.fillRect(0, 0, 32, 256);          // yellow shell
  hCtx.fillStyle = '#1ea53c'; hCtx.fillRect(0, 128 - 30, 32, 60);    // green stripe
  hCtx.fillStyle = '#f6f6ee'; hCtx.fillRect(0, 128 - 14, 32, 28);    // white core
  hCtx.fillStyle = '#41360f'; hCtx.fillRect(0, 0, 32, 13);           // ear holes
  hCtx.fillRect(0, 243, 32, 13);
  const hTex = new THREE.CanvasTexture(hCan);
  hTex.colorSpace = THREE.SRGBColorSpace;
  const GAP = 1.95;                            // face opening angle
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(HR, 48, 32, Math.PI / 2 + GAP / 2, Math.PI * 2 - GAP),
    new THREE.MeshLambertMaterial({ map: hTex, side: THREE.DoubleSide }));
  helmet.rotation.z = -Math.PI / 2;            // poles -> ears
  helmet.position.copy(HC);
  helmet.castShadow = true;
  g.add(helmet);
  // brown hair framing the face under the helmet rim
  const hairM = mat(0x9a5b28);
  mk(new THREE.BoxGeometry(0.4, 0.09, 0.05), hairM, 0, 1.83, 0.2).castShadow = false;
  for (const s of [-1, 1])
    mk(new THREE.BoxGeometry(0.06, 0.24, 0.07), hairM, 0.2 * s, 1.62, 0.15).castShadow = false;
  // ray gun in right hand
  const gun = new THREE.Group();
  gun.position.set(0, -0.6, 0.14);
  const gunBody = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 0.4), mat(0x555566));
  const gunTip = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 8), mat(0xffee44));
  gunTip.rotation.x = Math.PI / 2; gunTip.position.z = 0.26;
  gun.add(gunBody, gunTip);
  armR.add(gun);
  // pogo stick (hidden unless riding; group origin = tip that hits the ground)
  const pogo = new THREE.Group();
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.1, 8), mat(0x222222));
  tip.position.y = 0.05;
  const spring = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.35, 8), mat(0x999999));
  spring.position.y = 0.28;
  const pegs = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.14), mat(0x777777));
  pegs.position.y = 0.48;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.85, 8), mat(0xbb2222));
  pole.position.y = 0.87;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.06), mat(0x777777));
  bar.position.y = 1.28;
  const gripL = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 8), mat(0xbb2222));
  gripL.rotation.z = Math.PI / 2; gripL.position.set(0.24, 1.28, 0);
  const gripR = gripL.clone(); gripR.position.x = -0.24;
  pogo.add(tip, spring, pegs, pole, bar, gripL, gripR);
  pogo.traverse(o => { if (o.isMesh) o.castShadow = true; });
  pogo.position.set(0, -0.42, 0.16);
  pogo.visible = false;
  g.add(pogo);
  g.userData = { legL, legR, armL, armR, pogo, pogoSpring: spring, helmet };
  return g;
}

const keen = buildKeen();
keen.rotation.order = 'YXZ'; // yaw to face, then pitch for the pogo lean
scene.add(keen);

// ---------------------------------------------------------------- enemies
const enemies = [];
function buildYorp() {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  // pear-shaped body with a lighter belly
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 14), mat(0x3ec93e));
  body.scale.set(1, 1.3, 0.95); body.position.y = 0.85; body.castShadow = true;
  g.add(body);
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 12), mat(0x93e393));
  belly.scale.set(0.72, 1.02, 0.5); belly.position.set(0, 0.72, 0.3);
  g.add(belly);
  // the one huge eye, with a heavy green eyelid
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 12), mat(0xf6f6f0));
  eye.position.set(0, 1.52, 0.18); eye.castShadow = true;
  const iris = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), mat(0x2a8fd0));
  iris.position.set(0, 1.52, 0.41);
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), mat(0x101010));
  pupil.position.set(0, 1.52, 0.475);
  const lid = new THREE.Mesh(
    new THREE.SphereGeometry(0.315, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.38), mat(0x2fae3e));
  lid.position.set(0, 1.53, 0.18);
  g.add(eye, iris, pupil, lid);
  // dopey grin
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.06), mat(0x1a4d1a));
  mouth.position.set(0, 0.64, 0.56); mouth.rotation.x = 0.2;
  g.add(mouth);
  for (const s of [-1, 1]) {
    // antennae with yellow knobs
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 0.55, 6), mat(0x2f8f2f));
    ant.position.set(0.26 * s, 1.9, 0); ant.rotation.z = -0.55 * s;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), mat(0xffee44));
    knob.position.set(0.42 * s, 2.12, 0);
    g.add(ant, knob);
    // big three-toed feet
    const foot = new THREE.Group();
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), mat(0x2f8f2f));
    pad.scale.set(1.1, 0.55, 1.5); pad.castShadow = true;
    foot.add(pad);
    for (const tt of [-1, 0, 1]) {
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 5), mat(0x93e393));
      toe.position.set(tt * 0.1, 0, 0.24);
      foot.add(toe);
    }
    foot.position.set(0.27 * s, 0.09, 0.05);
    g.add(foot);
    g.userData['foot' + (s > 0 ? 'R' : 'L')] = foot;
  }
  return g;
}
function buildGarg() {
  const g = new THREE.Group();
  const mat = c => new THREE.MeshLambertMaterial({ color: c });
  // hunched, rounded body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.68, 16, 14), mat(0xd23a24));
  body.scale.set(0.95, 0.92, 1.25); body.position.y = 1.0; body.castShadow = true;
  g.add(body);
  // spiky ridge down the back
  for (let i = 0; i < 4; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 6), mat(0x7a1508));
    spike.position.set(0, 1.56 - i * 0.14, -0.02 - i * 0.24);
    spike.rotation.x = -0.55;
    g.add(spike);
  }
  // snout with an open, teeth-filled maw
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 10), mat(0xc23018));
  snout.scale.set(1.15, 0.75, 0.9); snout.position.set(0, 0.88, 0.72);
  snout.castShadow = true;
  g.add(snout);
  const maw = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.18, 0.2), mat(0x40080a));
  maw.position.set(0, 0.72, 0.8);
  g.add(maw);
  for (const s of [-1.5, -0.5, 0.5, 1.5]) {
    const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 5), mat(0xfff8e8));
    tooth.position.set(s * 0.14, 0.71, 0.89);
    tooth.rotation.x = Math.PI;
    g.add(tooth);
  }
  for (const s of [-1, 1]) {
    // bulging yellow eyes under heavy angry brows
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), mat(0xffdd33));
    eye.position.set(0.26 * s, 1.36, 0.5);
    const pup = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 6), mat(0x111111));
    pup.position.set(0.26 * s, 1.36, 0.63);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.14), mat(0x6e1206));
    brow.position.set(0.24 * s, 1.52, 0.54); brow.rotation.z = 0.5 * s;
    g.add(eye, pup, brow);
    // four chunky legs with stubby feet
    for (const f of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.55, 8), mat(0x9c1f10));
      leg.position.set(0.34 * s, 0.28, 0.38 * f); leg.castShadow = true;
      const foot = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), mat(0x7a1508));
      foot.scale.set(1.1, 0.5, 1.3); foot.position.set(0.34 * s, 0.06, 0.42 * f);
      g.add(leg, foot);
    }
  }
  return g;
}

function addEnemy(kind, x, z, homeR = 8) {
  const mesh = kind === 'yorp' ? buildYorp() : buildGarg();
  mesh.position.set(x, 0, z);
  scene.add(mesh);
  enemies.push({
    kind, mesh, home: new THREE.Vector2(x, z), homeR,
    pos: new THREE.Vector3(x, 0, z), prev: new THREE.Vector3(x, 0, z),
    dir: Math.random() * Math.PI * 2, timer: Math.random() * 3,
    stunned: false, speed: kind === 'yorp' ? 1.6 : 2.2, anim: Math.random() * 10,
  });
}
addEnemy('yorp', 8, -8); addEnemy('yorp', -10, 18); addEnemy('yorp', 16, 12);
addEnemy('yorp', -18, -16); addEnemy('yorp', 26, -12, 10); addEnemy('yorp', -30, 8, 10);
addEnemy('garg', 20, 20, 12); addEnemy('garg', -24, -24, 12); addEnemy('garg', -8, -30, 12);
addEnemy('garg', 34, 8, 10);

// ---------------------------------------------------------------- audio
let actx = null;
let muted = false;
function audio() { if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)(); return actx; }
function beep(freq, dur = 0.1, type = 'square', vol = 0.15, slideTo = null, when = 0) {
  if (muted) return;
  const ctx = audio();
  const t0 = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.linearRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
const sfx = {
  jump:   () => beep(220, 0.18, 'square', 0.12, 480),
  pogo:   () => beep(160, 0.22, 'sine', 0.2, 620),
  zap:    () => beep(1400, 0.14, 'sawtooth', 0.12, 180),
  candy:  () => { beep(880, 0.07, 'square', 0.12); beep(1175, 0.09, 'square', 0.12, null, 0.07); },
  ammo:   () => { beep(523, 0.07, 'square', 0.12); beep(784, 0.1, 'square', 0.12, null, 0.07); },
  part:   () => [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.14, 'square', 0.14, null, i * 0.12)),
  hurt:   () => beep(220, 0.3, 'sawtooth', 0.2, 60),
  stun:   () => beep(600, 0.2, 'triangle', 0.15, 100),
  win:    () => [392, 523, 659, 784, 1047, 1319].forEach((f, i) => beep(f, 0.2, 'square', 0.14, null, i * 0.15)),
};

// ---------------------------------------------------------------- state
const input = { f: 0, b: 0, l: 0, r: 0, jump: false, jumpHeld: false };
const state = {
  running: false, over: false, won: false, paused: false,
  score: 0, lives: 3, ammo: 5, parts: [false, false, false, false],
  pogo: false, yaw: 0, pitch: -0.25,
  pos: new THREE.Vector3(0, 1.5, 8), prev: new THREE.Vector3(0, 1.5, 8),
  vel: new THREE.Vector3(), grounded: false, groundPlat: null,
  coyote: 0, jumpBuf: 0, invuln: 0, anim: 0, facing: 0, pogoT: 9,
  spawn: new THREE.Vector3(0, 1.5, 8), liftoff: 0,
};
const zaps = []; // { mesh, vel, life }

// ---------------------------------------------------------------- hud
const $ = id => document.getElementById(id);
function updateHUD() {
  $('score').textContent = state.score;
  $('lives').textContent = state.lives;
  $('ammo').textContent = state.ammo;
  $('pogoTag').textContent = 'POGO: ' + (state.pogo ? 'ON' : 'OFF');
  $('pogoTag').style.color = state.pogo ? '#55ff55' : '#ff5555';
  for (let i = 0; i < 4; i++) {
    const el = $('p' + i);
    el.className = state.parts[i] ? 'got' : 'missing';
    el.textContent = (state.parts[i] ? '[X] ' : '[ ] ') + PART_NAMES[i];
  }
}
let msgTimer = null;
function showMsg(text, ms = 2600) {
  const el = $('msg');
  el.textContent = text;
  el.style.opacity = 1;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => el.style.opacity = 0, ms);
}
updateHUD();

// ------------------------------------------- wrist computer (pause menu)
const watchEl = $('watch'), watchList = $('watchList');
let watchOpen = false, watchSel = 0, watchHelp = false;
const watchItems = [
  { label: () => 'RESUME MISSION', act: () => closeWatch() },
  { label: () => 'HOW TO PLAY', act: () => { watchHelp = true; renderWatch(); } },
  { label: () => 'SOUND: ' + (muted ? 'OFF' : 'ON'), act: () => { muted = !muted; renderWatch(); } },
  { label: () => 'RESTART GAME', act: () => location.reload() },
];
function renderWatch() {
  if (watchHelp) {
    watchList.innerHTML =
      '<div class="watchHelp">WASD move &middot; SPACE jump<br>' +
      'Q pogo stick (hold SPACE = high bounce)<br>' +
      'CLICK fire &middot; MOUSE / drag to look<br>' +
      'Find the 4 ship parts, return to the ship.<br>' +
      'Yorps shove. Gargs hurt. Don\'t fall off Mars.<br><br>' +
      '<span class="sel">&gt; BACK</span></div>';
    return;
  }
  watchList.innerHTML = watchItems.map((it, i) =>
    `<div class="${i === watchSel ? 'sel' : ''}">${i === watchSel ? '&gt; ' : '&nbsp;&nbsp;'}${it.label()}</div>`).join('');
}
function openWatch() {
  watchOpen = true; state.paused = true; watchHelp = false; watchSel = 0;
  watchEl.classList.remove('hidden');
  renderWatch();
  beep(880, 0.06, 'square', 0.1); beep(1175, 0.08, 'square', 0.1, null, 0.06);
}
function closeWatch() {
  watchOpen = false; state.paused = false;
  watchEl.classList.add('hidden');
  beep(1175, 0.06, 'square', 0.1); beep(880, 0.08, 'square', 0.1, null, 0.06);
}

// ---------------------------------------------------------------- controls
addEventListener('keydown', e => {
  if (e.repeat) return;
  if (watchOpen) {
    if (e.code === 'KeyP' || e.code === 'Escape') closeWatch();
    else if (watchHelp && ['Enter', 'Space', 'KeyE'].includes(e.code)) { watchHelp = false; renderWatch(); }
    else if (!watchHelp && (e.code === 'KeyW' || e.code === 'ArrowUp')) {
      watchSel = (watchSel + watchItems.length - 1) % watchItems.length;
      renderWatch(); beep(520, 0.04, 'square', 0.08);
    } else if (!watchHelp && (e.code === 'KeyS' || e.code === 'ArrowDown')) {
      watchSel = (watchSel + 1) % watchItems.length;
      renderWatch(); beep(520, 0.04, 'square', 0.08);
    } else if (!watchHelp && ['Enter', 'Space', 'KeyE'].includes(e.code)) {
      watchItems[watchSel].act();
    }
    e.preventDefault();
    return;
  }
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': input.f = 1; break;
    case 'KeyS': case 'ArrowDown': input.b = 1; break;
    case 'KeyA': case 'ArrowLeft': input.l = 1; break;
    case 'KeyD': case 'ArrowRight': input.r = 1; break;
    case 'Space': input.jump = true; input.jumpHeld = true; e.preventDefault(); break;
    case 'KeyQ':
      state.pogo = !state.pogo;
      keen.userData.pogo.visible = state.pogo;
      if (state.pogo) sfx.pogo();
      updateHUD();
      break;
    case 'Enter': if (!state.running) startGame(); break;
    case 'KeyP': if (state.running && !state.over) openWatch(); break;
  }
});
addEventListener('keyup', e => {
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': input.f = 0; break;
    case 'KeyS': case 'ArrowDown': input.b = 0; break;
    case 'KeyA': case 'ArrowLeft': input.l = 0; break;
    case 'KeyD': case 'ArrowRight': input.r = 0; break;
    case 'Space': input.jumpHeld = false; break;
  }
});

const overlay = $('overlay');
const IN_IFRAME = (() => { try { return window.self !== window.top; } catch { return true; } })();
let lockBroken = false; // once pointer lock fails, stop trying — drag-look still works

function tryPointerLock() {
  // pointer lock hard-freezes the renderer in embedded/automated previews —
  // skip it there (drag-look covers those); real browser tabs get full mouse look
  if (IN_IFRAME || navigator.webdriver || lockBroken) return;
  try {
    const p = renderer.domElement.requestPointerLock();
    p?.catch?.(() => { lockBroken = true; });
  } catch { lockBroken = true; }
}
document.addEventListener('pointerlockerror', () => { lockBroken = true; });

function startGame() {
  if (state.over) { location.reload(); return; }
  if (state.running) return;
  overlay.classList.add('hidden');
  state.running = true;
  try { audio().resume?.(); } catch {}
  tryPointerLock();
}
overlay.addEventListener('click', startGame);
overlay.addEventListener('pointerdown', startGame);

// mouse: pointer-locked = free look, click to fire.
// unlocked (embedded preview / lock unavailable) = hold & drag to look, quick click to fire.
let dragging = false, dragDist = 0;
renderer.domElement.addEventListener('mousedown', e => {
  if (!state.running) return;
  if (document.pointerLockElement === renderer.domElement) {
    if (e.button === 0) fireZap();
  } else {
    tryPointerLock();
    dragging = true; dragDist = 0;
  }
});
addEventListener('mouseup', e => {
  if (dragging && dragDist < 8 && e.button === 0 && state.running && !state.over) fireZap();
  dragging = false;
});
addEventListener('mousemove', e => {
  const locked = document.pointerLockElement === renderer.domElement;
  if (!locked && !dragging) return;
  dragDist += Math.abs(e.movementX) + Math.abs(e.movementY);
  state.yaw -= e.movementX * 0.0026;
  state.pitch = Math.max(-1.2, Math.min(0.5, state.pitch - e.movementY * 0.0022));
});

function fireZap() {
  if (state.paused) return; // no shooting from inside the wrist computer
  if (state.ammo <= 0 || state.over) { beep(90, 0.08, 'square', 0.08); return; }
  state.ammo--;
  updateHUD();
  sfx.zap();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.7),
    new THREE.MeshBasicMaterial({ color: 0xffff88 }));
  const dir = new THREE.Vector3(-Math.sin(state.yaw), 0, -Math.cos(state.yaw));
  state.facing = Math.atan2(dir.x, dir.z); // turn Keen toward the shot
  mesh.position.copy(state.pos).add(new THREE.Vector3(0, 0.5, 0)).addScaledVector(dir, 0.8);
  mesh.lookAt(mesh.position.clone().add(dir));
  scene.add(mesh);
  zaps.push({ mesh, vel: dir.multiplyScalar(28), life: 1.2 });
}

// ---------------------------------------------------------------- physics
function aabbOverlap(pos, half, p) {
  // resolveAxis pushes the player out to the exact touching distance, and
  // float rounding can then read that contact back as a ~1e-15 "overlap"
  // that gets resolved along the wrong axis. Real penetrations are >1e-3
  // per step, so demand more than an epsilon of overlap on every axis.
  const EPS = 1e-6;
  return Math.abs(pos.x - p.c.x) < half.x + p.s.x / 2 - EPS &&
         Math.abs(pos.y - p.c.y) < half.y + p.s.y / 2 - EPS &&
         Math.abs(pos.z - p.c.z) < half.z + p.s.z / 2 - EPS;
}

function resolveAxis(axis) {
  for (const p of platforms) {
    if (!aabbOverlap(state.pos, PLAYER_HALF, p)) continue;
    const overlap = (PLAYER_HALF[axis] + p.s[axis] / 2) - Math.abs(state.pos[axis] - p.c[axis]);
    if (overlap <= 0) continue;
    const sign = state.pos[axis] >= p.c[axis] ? 1 : -1;
    if (axis !== 'y') {
      // standing exactly on top can register as a hair of vertical overlap
      // (float rounding) — that's not a side hit, so never shove sideways
      const vpen = (PLAYER_HALF.y + p.s.y / 2) - Math.abs(state.pos.y - p.c.y);
      if (vpen < 0.001) continue;
      // ledge forgiveness: if we only clipped the lip of a platform while
      // falling, step up onto the top instead of being shoved off the side
      const lip = (p.c.y + p.s.y / 2) - (state.pos.y - PLAYER_HALF.y);
      if (state.vel.y <= 0 && lip > 0 && lip < 0.35) {
        state.pos.y = p.c.y + p.s.y / 2 + PLAYER_HALF.y;
        state.vel.y = 0;
        state.grounded = true;
        state.groundPlat = p;
        continue;
      }
      state.pos[axis] += overlap * sign;
      state.vel[axis] = 0;
    } else {
      state.pos[axis] += overlap * sign;
      if (sign > 0) { // landed on top
        state.grounded = true;
        state.groundPlat = p;
        if (state.vel.y < 0) state.vel.y = 0;
      } else if (state.vel.y > 0) state.vel.y = 0; // bonked head
    }
  }
}

function physicsStep(t) {
  // moving platforms
  for (const p of platforms) {
    p.prev.copy(p.c);
    if (p.move) {
      const m = p.move;
      p.c[m.axis] = p.base[m.axis] + Math.sin(t * m.speed + (m.phase || 0)) * m.amp;
      p.mesh.position.copy(p.c);
    }
  }
  // ride the platform you're standing on
  if (state.grounded && state.groundPlat && state.groundPlat.move) {
    const p = state.groundPlat;
    state.pos.x += p.c.x - p.prev.x;
    state.pos.z += p.c.z - p.prev.z;
  }

  state.prev.copy(state.pos);

  // liftoff animation — runs after the win, when the rest of physics is off
  if (state.won) {
    state.liftoff += STEP;
    ship.position.y += state.liftoff * 8 * STEP;
    ship.flame.visible = true;
    ship.flame.scale.setScalar(0.8 + Math.random() * 0.5);
  }
  if (state.over) return;

  // -- input -> desired velocity (camera relative)
  const ix = input.r - input.l, iz = input.b - input.f;
  let wish = new THREE.Vector3();
  if (ix || iz) {
    wish.set(ix, 0, iz).normalize();
    wish.applyAxisAngle(new THREE.Vector3(0, 1, 0), state.yaw);
    state.facing = Math.atan2(wish.x, wish.z);
  }
  const accel = state.grounded ? 60 : 60 * AIR_CONTROL;
  const target = wish.multiplyScalar(MOVE_SPEED);
  state.vel.x += Math.max(-accel * STEP, Math.min(accel * STEP, target.x - state.vel.x));
  state.vel.z += Math.max(-accel * STEP, Math.min(accel * STEP, target.z - state.vel.z));

  // -- jumping
  if (input.jump) { state.jumpBuf = JUMP_BUFFER; input.jump = false; }
  else state.jumpBuf = Math.max(0, state.jumpBuf - STEP);
  state.coyote = state.grounded ? COYOTE_TIME : Math.max(0, state.coyote - STEP);

  state.pogoT += STEP;
  if (state.pogo) {
    if (state.grounded) { // automatic bounce
      // high bounce if SPACE is held OR was tapped just before landing
      state.vel.y = (input.jumpHeld || state.jumpBuf > 0) ? POGO_V_HELD : POGO_V_MIN;
      state.jumpBuf = 0;
      state.grounded = false;
      state.pogoT = 0;
      sfx.pogo();
    }
  } else if (state.jumpBuf > 0 && state.coyote > 0) {
    state.vel.y = JUMP_V;
    state.jumpBuf = 0; state.coyote = 0;
    state.grounded = false;
    sfx.jump();
  }

  // -- gravity + integrate, axis by axis
  state.vel.y -= GRAVITY * STEP;
  state.vel.y = Math.max(state.vel.y, -30);

  state.grounded = false;
  const wasPlat = state.groundPlat;
  state.groundPlat = null;
  state.pos.x += state.vel.x * STEP; resolveAxis('x');
  state.pos.z += state.vel.z * STEP; resolveAxis('z');
  state.pos.y += state.vel.y * STEP; resolveAxis('y');
  if (!state.groundPlat && state.grounded) state.groundPlat = wasPlat;

  // -- fell off mars
  if (state.pos.y < DEATH_Y) hurt(true);

  // -- timers
  state.invuln = Math.max(0, state.invuln - STEP);
  state.anim += STEP * (Math.hypot(state.vel.x, state.vel.z) > 0.5 ? Math.hypot(state.vel.x, state.vel.z) : 0);

  // -- pickups
  for (const pk of pickups) {
    if (pk.taken) continue;
    if (state.pos.distanceTo(pk.mesh.position) < pk.r + 0.6) {
      pk.taken = true;
      pk.mesh.visible = false;
      if (pk.kind === 'candy') { state.score += 100; sfx.candy(); }
      else if (pk.kind === 'ammo') { state.ammo += 5; sfx.ammo(); }
      else {
        state.parts[pk.part] = true;
        state.score += 2000;
        sfx.part();
        const left = state.parts.filter(x => !x).length;
        showMsg(left ? `GOT THE ${PART_NAMES[pk.part]}! ${left} PART${left > 1 ? 'S' : ''} LEFT` :
                       'ALL PARTS FOUND! GET BACK TO THE SHIP!');
      }
      updateHUD();
    }
  }

  // -- enemies
  for (const en of enemies) {
    en.prev.copy(en.pos);
    if (!en.stunned) {
      en.timer -= STEP;
      const toPlayer = new THREE.Vector2(state.pos.x - en.pos.x, state.pos.z - en.pos.z);
      const dist = toPlayer.length();
      let chasing = false;
      if (en.kind === 'garg' && dist < 11 && Math.abs(state.pos.y - en.pos.y) < 2 && !state.over) {
        en.dir = Math.atan2(toPlayer.x, toPlayer.y);
        chasing = true;
      } else if (en.timer <= 0) {
        en.timer = 1.5 + Math.random() * 2.5;
        en.dir = Math.random() * Math.PI * 2;
      }
      // keep near home
      const fromHome = new THREE.Vector2(en.pos.x - en.home.x, en.pos.z - en.home.y);
      if (!chasing && fromHome.length() > en.homeR)
        en.dir = Math.atan2(-fromHome.x, -fromHome.y);
      const sp = en.speed * (chasing ? 2.2 : 1);
      en.pos.x += Math.sin(en.dir) * sp * STEP;
      en.pos.z += Math.cos(en.dir) * sp * STEP;
      en.anim += STEP * sp;
      // stay solid: don't wade through Keen…
      const pdx = en.pos.x - state.pos.x, pdz = en.pos.z - state.pos.z;
      const pd = Math.hypot(pdx, pdz);
      if (pd > 1e-4 && pd < 0.95 && Math.abs(state.pos.y - en.pos.y - 0.8) < 1.6) {
        en.pos.x = state.pos.x + pdx / pd * 0.95;
        en.pos.z = state.pos.z + pdz / pd * 0.95;
      }
      // …or through low platform hulls and the ship (slide along the wall)
      for (const p of platforms) {
        const pTop = p.c.y + p.s.y / 2, pBot = p.c.y - p.s.y / 2;
        if (pTop <= 0.05 || pBot > 1.7) continue; // the ground itself / high overhead
        const dx = en.pos.x - p.c.x, dz = en.pos.z - p.c.z;
        const ox = p.s.x / 2 + 0.55 - Math.abs(dx);
        const oz = p.s.z / 2 + 0.55 - Math.abs(dz);
        if (ox <= 0 || oz <= 0) continue;
        if (ox < oz) en.pos.x += dx >= 0 ? ox : -ox;
        else en.pos.z += dz >= 0 ? oz : -oz;
      }
      // touch player
      const d3 = state.pos.distanceTo(new THREE.Vector3(en.pos.x, state.pos.y, en.pos.z));
      const dy = Math.abs(state.pos.y - en.pos.y - 0.8);
      if (d3 < 1.1 && dy < 1.4 && !state.over) {
        if (en.kind === 'yorp') {
          // yorps just shove you
          const push = new THREE.Vector3(state.pos.x - en.pos.x, 0, state.pos.z - en.pos.z)
            .normalize().multiplyScalar(7);
          state.vel.x = push.x; state.vel.z = push.z; state.vel.y = Math.max(state.vel.y, 3);
          beep(140, 0.12, 'triangle', 0.12);
        } else if (state.invuln <= 0) {
          hurt(false);
        }
      }
    }
  }

  // -- zaps
  for (let i = zaps.length - 1; i >= 0; i--) {
    const z = zaps[i];
    z.life -= STEP;
    z.mesh.position.addScaledVector(z.vel, STEP);
    let dead = z.life <= 0;
    for (const en of enemies) {
      if (en.stunned) continue;
      if (z.mesh.position.distanceTo(new THREE.Vector3(en.pos.x, en.pos.y + 0.9, en.pos.z)) < 1.0) {
        en.stunned = true;
        stunVisual(en);
        state.score += 250;
        sfx.stun();
        updateHUD();
        dead = true;
        break;
      }
    }
    for (const p of platforms) {
      if (aabbOverlap(z.mesh.position, new THREE.Vector3(0.1, 0.1, 0.1), p)) { dead = true; break; }
    }
    if (dead) { scene.remove(z.mesh); zaps.splice(i, 1); }
  }

  // -- win check
  const allParts = state.parts.every(Boolean);
  if (allParts && !state.won &&
      Math.hypot(state.pos.x - ship.position.x, state.pos.z - ship.position.z) < 3.4 &&
      state.pos.y < 4) {
    winGame();
  }

}

function stunVisual(en) {
  en.mesh.traverse(o => {
    if (o.isMesh && o.material.color) o.material = o.material.clone();
  });
  en.mesh.traverse(o => {
    if (o.isMesh) o.material.color.multiplyScalar(0.45);
  });
  en.mesh.rotation.x = en.kind === 'yorp' ? 0 : 0.15;
  const stars = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.12),
      new THREE.MeshBasicMaterial({ color: 0xffff66 }));
    s.position.set(Math.cos(i * 2.1) * 0.5, 2.0, Math.sin(i * 2.1) * 0.5);
    stars.add(s);
  }
  stars.name = 'stars';
  en.mesh.add(stars);
}

function hurt(fell) {
  if (state.over) return;
  state.lives--;
  sfx.hurt();
  updateHUD();
  if (state.lives <= 0) {
    gameOver(false);
    return;
  }
  showMsg(fell ? 'OOF! WATCH YOUR STEP, KEEN!' : 'OUCH! GARG ATTACK!');
  state.pos.copy(state.spawn);
  state.prev.copy(state.spawn);
  state.vel.set(0, 0, 0);
  state.invuln = 2;
}

function winGame() {
  state.won = true;
  state.over = true;
  state.score += 10000;
  updateHUD();
  sfx.win();
  showMsg('BLAST OFF!', 4000);
  setTimeout(() => gameOver(true), 4200);
}

function gameOver(won) {
  state.over = true;
  state.running = false;
  document.exitPointerLock?.();
  overlay.classList.remove('hidden');
  overlay.querySelector('h1').textContent = won ? 'YOU MADE IT HOME!' : 'GAME OVER';
  overlay.querySelector('h2').textContent = won
    ? `The Megarocket roars back to Earth — score ${state.score}!`
    : 'Mars claims another explorer...';
  overlay.querySelector('.story').textContent = won
    ? 'Billy sneaks back into bed just before his parents check on him. Another world saved, and nobody suspects a thing. Good work, Commander!'
    : 'The Vorticons win this round. Click to try again!';
  overlay.querySelector('.controls').textContent = '';
  overlay.querySelector('.blink').textContent = '— CLICK TO PLAY AGAIN —';
}

// ---------------------------------------------------------------- visuals
const lerpV = new THREE.Vector3();
const camRay = new THREE.Raycaster();
const camPos = new THREE.Vector3(), camTgt = new THREE.Vector3(), camDir = new THREE.Vector3();
function updateVisuals(alpha, t) {
  // keen
  lerpV.copy(state.prev).lerp(state.pos, alpha);
  keen.position.set(lerpV.x, lerpV.y - PLAYER_HALF.y, lerpV.z);
  keen.rotation.y = state.facing;
  if (state.invuln > 0) keen.visible = Math.floor(t * 12) % 2 === 0;
  else keen.visible = true;

  const u = keen.userData;
  const speed = Math.hypot(state.vel.x, state.vel.z);
  keen.rotation.x = 0;
  if (state.pogo) {
    // riding the stick: raised on the pegs, knees bent, hands on the bar
    const RIDE = 0.42;
    const squash = Math.max(0, 1 - state.pogoT * 7); // spring compresses right after a bounce
    keen.position.y += RIDE - squash * 0.16;
    u.pogo.position.set(0, -RIDE + squash * 0.14, 0.16);
    u.pogoSpring.scale.y = 1 - squash * 0.45;
    u.legL.rotation.x = u.legR.rotation.x = -0.3;
    u.armL.rotation.x = u.armR.rotation.x = -0.45;
    keen.rotation.x = -Math.min(0.2, speed * 0.024); // lean into the bounce
  } else if (!state.grounded) {
    u.legL.rotation.x = -0.5; u.legR.rotation.x = 0.3;
    u.armL.rotation.x = -2.8; u.armR.rotation.x = -1.2;
  } else if (speed > 0.5) {
    const sw = Math.sin(state.anim * 1.6);
    u.legL.rotation.x = sw * 0.9; u.legR.rotation.x = -sw * 0.9;
    u.armL.rotation.x = -sw * 0.7; u.armR.rotation.x = sw * 0.7;
  } else {
    u.legL.rotation.x = u.legR.rotation.x = 0;
    u.armL.rotation.x = u.armR.rotation.x = 0;
  }

  // camera: orbit behind keen — but never inside scenery. Cast a ray from
  // the head toward the wanted spot and stop short of whatever is in the way.
  const camDist = 8.5, camH = 2.2;
  const cx = lerpV.x + Math.sin(state.yaw) * camDist * Math.cos(state.pitch);
  const cz = lerpV.z + Math.cos(state.yaw) * camDist * Math.cos(state.pitch);
  const cy = lerpV.y + camH - Math.sin(state.pitch) * camDist;
  camTgt.set(lerpV.x, lerpV.y + 1.2, lerpV.z);
  camPos.set(cx, Math.max(cy, 0.4), cz);
  camDir.copy(camPos).sub(camTgt);
  const camWant = camDir.length();
  camDir.divideScalar(camWant);
  camRay.set(camTgt, camDir);
  camRay.far = camWant;
  const camHit = camRay.intersectObjects(camBlockers, true)[0];
  if (camHit) camPos.copy(camTgt).addScaledVector(camDir, Math.max(1.4, camHit.distance - 0.35));
  camera.position.copy(camPos);
  camera.lookAt(camTgt);
  sun.target.position.copy(lerpV);
  sun.target.updateMatrixWorld();

  // dust drifts slowly around the planet
  dust.rotation.y = t * 0.012;

  // thruster flames flicker
  for (const f of thrustFlames)
    f.scale.set(1, 0.75 + Math.sin(t * 13 + f.userData.ph) * 0.25, 1);

  // pickups spin & bob
  for (const pk of pickups) {
    if (pk.taken) continue;
    pk.mesh.rotation.y = t * 2;
    pk.mesh.position.y = pk.baseY + Math.sin(t * 2.5 + pk.baseY) * 0.15;
  }

  // enemies
  for (const en of enemies) {
    en.mesh.position.set(
      en.prev.x + (en.pos.x - en.prev.x) * alpha,
      en.pos.y,
      en.prev.z + (en.pos.z - en.prev.z) * alpha);
    if (!en.stunned) {
      en.mesh.rotation.y = en.dir;
      const wob = Math.sin(en.anim * 6) * 0.08;
      en.mesh.rotation.z = wob;
      if (en.kind === 'yorp') {
        en.mesh.userData.footL.position.y = 0.07 + Math.max(0, Math.sin(en.anim * 6)) * 0.12;
        en.mesh.userData.footR.position.y = 0.07 + Math.max(0, -Math.sin(en.anim * 6)) * 0.12;
      }
    } else {
      const stars = en.mesh.getObjectByName('stars');
      if (stars) stars.rotation.y = t * 3;
    }
  }
}

// debug handle (harmless in normal play).
window.KEEN = { state, fireZap, enemies, pickups, renderer, scene, camera,
  frame: (...a) => frame(...a),
  step(n) { for (let i = 0; i < n; i++) { simT += STEP; physicsStep(simT); } } };

// ---------------------------------------------------------------- main loop
let last = performance.now() / 1000;
let acc = 0;
let simT = 0;
let lastFrameAt = 0;

function frame() {
  lastFrameAt = performance.now();
  const now = performance.now() / 1000;
  let dt = now - last;
  last = now;
  if (dt > 0.25) dt = 0.25; // tab was hidden — don't spiral

  if ((state.running || state.won) && !state.paused) {
    acc += dt;
    while (acc >= STEP) {
      simT += STEP;
      physicsStep(simT);
      acc -= STEP;
    }
  }
  updateVisuals(acc / STEP, now);
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);
// watchdog: some embedded previews throttle requestAnimationFrame to a halt —
// keep the game alive from a timer if no frame has run recently
setInterval(() => { if (performance.now() - lastFrameAt > 250) frame(); }, 100);
