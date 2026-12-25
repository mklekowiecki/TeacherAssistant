// mBot2 – model robota do widoku 3D (mbot-3d.js), złożony z brył w przeglądarce: bez plików z modelem i bez licencji.
// Wymiary te same co w symulatorze (mbot-layout.js): cm, początek na podłodze pod osią kół, x – przód, y – w górę, z – prawa.
// Części z tego samego materiału są sklejone w jedną siatkę, więc cała klasa robotów to kilkanaście wywołań rysowania.
import { THREE, smoothNormals } from "./chess-models.js";
import { ROBOT } from "./mbot-layout.js";

const TRACK = 11.5;                         // rozstaw kół – jak w mbot-run.py
const WHEEL_R = ROBOT.wheel / 2;
const DECK = 5;                             // wierzch blachy podwozia
const FACE = 7.9;                           // wierzch CyberPi
const SENSOR = { y: 4.9, z: 2.2 };          // „oczy” czujnika ultradźwiękowego
/** Na tej wysokości czujnik wysyła wiązkę (cm nad podłogą). */
export const BEAM_HEIGHT = SENSOR.y;
const QUAD_X = 6;                           // sondy pod spodem są 6 cm przed osią kół
const PROBE_Z = { L2: -2.4, L1: -0.8, R1: 0.8, R2: 2.4 };
const LED_Z = [-2.8, -1.4, 0, 1.4, 2.8];    // dioda 1 po lewej
const LED_OFF = 0x59606b, PROBE_OFF = 0xcfd3da;
const SHELL = { me: 0x2f6fdf, other: 0xe8892b, bump: 0xe53935 };      // te same kolory co w widoku z góry

const at = (geometry, x, y, z) => geometry.translate(x, y, z);

function roundedRect(w, h, r) {
  const x = w / 2, y = h / 2;
  const s = new THREE.Shape();
  s.moveTo(-x + r, -y);
  s.lineTo(x - r, -y); s.quadraticCurveTo(x, -y, x, -y + r);
  s.lineTo(x, y - r); s.quadraticCurveTo(x, y, x - r, y);
  s.lineTo(-x + r, y); s.quadraticCurveTo(-x, y, -x, y - r);
  s.lineTo(-x, -y + r); s.quadraticCurveTo(-x, -y, -x + r, -y);
  return s;
}

function extrude(shape, depth, bevel, curveSegments = 5) {
  return new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
    bevelOffset: -bevel, bevelSegments: 2, curveSegments });
}

/** Klocek leżący na wysokości 0: długość wzdłuż x, wysokość, szerokość wzdłuż z; zaokrąglone narożniki i krawędzie. */
export function block(length, height, width, radius, bevel) {
  const small = Math.min(length, width) / 2 * 0.98;
  const b = Math.min(bevel, small / 2, height / 3);
  return extrude(roundedRect(length, width, Math.min(radius, small)), height, b).rotateX(-Math.PI / 2).translate(0, b, 0);
}

/** Płytka stojąca przodem do kierunku jazdy: szerokość wzdłuż z, wysokość (środek w zerze), grubość od x = 0 do przodu. */
function plate(width, height, thickness, radius, bevel) {
  return extrude(roundedRect(width, height, radius), thickness, bevel).rotateY(Math.PI / 2).translate(bevel, 0, 0);
}

/** Walec z osią w kierunku jazdy (x) albo pionowy (y). */
const rod = (r, length, axis, segments = 28) => {
  const g = new THREE.CylinderGeometry(r, r, length, segments);
  return axis === "x" ? g.rotateZ(-Math.PI / 2) : g;
};

/** Skleja bryły w jedną siatkę i wygładza cieniowanie zaokrągleń (ostre krawędzie zostają ostre). */
function merge(parts) {
  const flat = parts.map(g => g.index ? g.toNonIndexed() : g);
  const position = new Float32Array(flat.reduce((n, g) => n + g.attributes.position.array.length, 0));
  let o = 0;
  for (const g of flat) { position.set(g.attributes.position.array, o); o += g.attributes.position.array.length; }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(position, 3));
  smoothNormals(merged);
  for (const g of [...parts, ...flat]) g.dispose();
  return merged;
}

/** Bok podwozia: blacha ścięta z przodu i z tyłu. */
function sidePlate(z) {
  const s = new THREE.Shape([[-5.3, 4.7], [-5.3, 3.2], [-3.9, 1.7], [4.4, 1.7], [7, 3.3], [7, 4.7]].map(p => new THREE.Vector2(...p)));
  return extrude(s, 0.3, 0.06).translate(0, 0, z - 0.09);
}

/** Bryły robota (bez kół) wg materiału; front – czujnik Quad RGB z przodu zamiast pod spodem. */
function bodyParts(front) {
  const shell = [at(block(13, 0.5, 9.4, 1.1, 0.1), 0.9, DECK - 0.5, 0), sidePlate(-4.45), sidePlate(4.45),
    at(plate(9, 2.8, 0.3, 0.4, 0.06), 7, 3.4, 0)];
  const white = [
    at(block(8, 2, 8.6, 1, 0.22), -1.5, DECK, 0),                          // moduł z akumulatorem pod CyberPi
    at(plate(8.8, 3.5, 1.2, 1.3, 0.2), 7.3, SENSOR.y, 0),                  // obudowa czujnika ultradźwiękowego
    at(rod(0.55, 0.35, "y"), -1.9, FACE + 0.1, 3), at(rod(0.55, 0.35, "y"), -0.1, FACE + 0.1, 3),    // przyciski A i B
    at(rod(0.42, 0.7, "y"), -1, FACE + 0.35, -3), at(new THREE.SphereGeometry(0.62, 20, 10, 0, 2 * Math.PI, 0, Math.PI / 2).scale(1, 0.55, 1), -1, FACE + 0.62, -3),
    ...Object.values(PROBE_Z).map(z => at(rod(0.62, 0.1, "y", 20), 6.1, DECK + 0.05, z)),
  ];
  const dark = [
    at(block(8.6, 2.8, 8.2, 0.6, 0.15), -0.4, 1.75, 0),                    // silniki
    at(block(6.6, 1, 8, 1, 0.16), -1.5, FACE - 1, 0),                      // CyberPi
    at(rod(0.95, 0.3, "y"), -1, FACE + 0.05, -3),
    at(rod(1.15, 1, "y"), 4.2, 1.5, 0),                                    // oprawa kulki podporowej
    front ? at(plate(7.6, 1.9, 1, 0.4, 0.12), 7.9, 1.95, 0) : at(block(2, 1, 7.4, 0.4, 0.1), QUAD_X, 0.75, 0),
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[1.8, 6, 2.9], [3, 6.5, 3.1], [5, 5.7, 3.3], [6.4, 6, 3], [7.5, 5.8, 2.7]]
      .map(p => new THREE.Vector3(...p))), 24, 0.17, 8),                   // przewód czujnika
  ];
  const metal = [at(new THREE.SphereGeometry(0.95, 20, 14), 4.2, 0.95, 0),
    ...[-3.9, 3.9].flatMap(z => [at(rod(0.38, 0.22, "y", 6), 3.5, DECK + 0.1, z), at(rod(0.38, 0.22, "y", 6), 6.6, DECK + 0.1, z)])];
  const lens = [-SENSOR.z, SENSOR.z].map(z => at(rod(1.3, 0.55, "x", 32), 8.65, SENSOR.y, z));
  if (front) lens.push(...Object.values(PROBE_Z).map(z => at(rod(0.55, 0.16, "x", 20), 8.92, 1.95, z)));
  const glow = [-SENSOR.z, SENSOR.z].map(z => at(new THREE.TorusGeometry(1.42, 0.13, 8, 36).rotateY(Math.PI / 2), 8.55, SENSOR.y, z));
  const arrow = new THREE.Shape([[5.2, 0], [3.2, 1.15], [3.7, 0], [3.2, -1.15]].map(p => new THREE.Vector2(...p)));
  const paint = [at(new THREE.ShapeGeometry(arrow).rotateX(-Math.PI / 2), 0, DECK + 0.02, 0)];     // strzałka: gdzie jest przód
  return Object.fromEntries(Object.entries({ shell, white, dark, metal, lens, glow, paint }).map(([k, parts]) => [k, merge(parts)]));
}

/** Koło z osią wzdłuż z: opona z bieżnikiem i felga z pięcioma szprychami (po nich widać, że się kręci). */
function wheelParts() {
  const profile = [[2.1, -0.72], [2.85, -0.75], [3.08, -0.62], [3.16, -0.35], [3.16, 0.35], [3.08, 0.62], [2.85, 0.75], [2.1, 0.72]];
  const tire = [new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 48).rotateX(Math.PI / 2)];
  for (let i = 0; i < 30; i++)
    tire.push(new THREE.BoxGeometry(0.12, 0.3, 1.2).translate(WHEEL_R - 0.06, 0, 0).rotateZ(i * Math.PI / 15));
  const rim = [[1.75, -0.55], [2.15, -0.6], [2.15, 0.6], [1.75, 0.55], [1.75, -0.55]];
  const hub = [new THREE.LatheGeometry(rim.map(p => new THREE.Vector2(...p)), 40).rotateX(Math.PI / 2),
    new THREE.CylinderGeometry(0.62, 0.62, 1.2, 24).rotateX(Math.PI / 2)];
  for (let i = 0; i < 5; i++)
    hub.push(new THREE.BoxGeometry(1.5, 0.5, 0.8).translate(1.15, 0, 0).rotateZ(i * 2 * Math.PI / 5));
  return { rubber: merge(tire), hub: merge(hub) };
}

let shared = null;       // bryły i materiały wspólne dla wszystkich robotów
function common() {
  if (shared) return shared;
  const plastic = (color, roughness, coat, extra = {}) =>
    new THREE.MeshPhysicalMaterial({ color, roughness, clearcoatRoughness: 0.25, userData: { coat }, ...extra });
  shared = {
    bodies: {},          // { bottom, front } – montaż czujnika Quad RGB
    wheel: wheelParts(),
    shell: color => plastic(color, 0.34, 0.55, { metalness: 0.3 }),
    materials: {
      white: plastic(0xe9ecf0, 0.48, 0.2), dark: plastic(0x262a31, 0.5, 0.35), lens: plastic(0x101317, 0.16, 0.9),
      metal: new THREE.MeshStandardMaterial({ color: 0xc3c8d0, metalness: 0.9, roughness: 0.32 }),
      glow: new THREE.MeshStandardMaterial({ color: 0x1b6fa8, emissive: 0x36b4ff, emissiveIntensity: 1.1, roughness: 0.4 }),
      paint: new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.86 }),
      hub: plastic(0xdfe3e9, 0.42, 0.3),
    },
  };
  return shared;
}
const bodyOf = mount => common().bodies[mount] ??= bodyParts(mount === "front");

/** Miękka plama pod robotem – tam dociera mało światła; bez niej robot „wisi” nad podłogą. */
function groundShadow() {
  const S = 256;
  const canvas = Object.assign(document.createElement("canvas"), { width: S, height: S });
  const ctx = canvas.getContext("2d");
  ctx.filter = "blur(14px)";
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.roundRect(S * 0.17, S * 0.17, S * 0.66, S * 0.66, 24);
  ctx.fill();
  const picture = Object.assign(document.createElement("canvas"), { width: S, height: S });
  const p = picture.getContext("2d");
  p.fillRect(0, 0, S, S);                   // alphaMap czyta jasność, więc tło musi być czarne, a nie przezroczyste
  p.drawImage(canvas, 0, 0);
  const geometry = new THREE.PlaneGeometry((ROBOT.front + ROBOT.back) / 0.72, ROBOT.width / 0.72).rotateX(-Math.PI / 2)
    .translate((ROBOT.front - ROBOT.back) / 2, 0.14, 0);
  return { geometry, material: new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: new THREE.CanvasTexture(picture), transparent: true,
    opacity: 0.6, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4 }) };
}

const setPose = (object, { x, y, heading }) => {
  object.position.set(x, 0, -y);
  object.rotation.set(0, heading * Math.PI / 180, 0);
};

/** Nasz robot: kręcące się koła, diody, ekran z tym, co pokazuje program, i sondy w kolorze, który widzą. */
export function createRobot(screen) {
  const { materials, shell, wheel } = common();
  const group = new THREE.Group();
  const add = (geometry, material, parent = group) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const paintwork = shell(SHELL.me);
  const body = {};
  for (const [part, geometry] of Object.entries(bodyOf("bottom"))) body[part] = add(geometry, part === "shell" ? paintwork : materials[part]);
  body.paint.castShadow = false;
  const wheels = [-1, 1].map(side => {
    const g = new THREE.Group();
    g.position.set(0, WHEEL_R, side * TRACK / 2);
    add(wheel.rubber, materials.rubber, g);
    add(wheel.hub, materials.hub, g);
    group.add(g);
    return g;
  });
  const ground = groundShadow();
  const spot = new THREE.Mesh(ground.geometry, ground.material);
  spot.renderOrder = 400;
  group.add(spot);

  // Ekran świeci sam, a na szybce odbija się pokój.
  let texture = null;
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x050608, roughness: 0.12, emissive: 0xffffff, emissiveIntensity: 1, userData: { coat: 0.6 } });
  const display = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), glass);
  display.position.set(-1, FACE + 0.03, 0);
  group.add(display);
  function screenDrawn() {
    if (!screen) return;
    if (texture && (texture.userData.size !== screen.width)) { texture.dispose(); texture = null; }     // inna gęstość pikseli ekranu
    if (!texture) {
      texture = new THREE.CanvasTexture(screen);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      texture.userData.size = screen.width;
      glass.emissiveMap = texture;
      glass.needsUpdate = true;
    }
    texture.needsUpdate = true;
  }
  if (screen) screenDrawn(); else glass.emissive.set(0x000000);

  const color = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const lights = (geometry, material, places) => {
    const mesh = new THREE.InstancedMesh(geometry, material, places.length);
    places.forEach((p, i) => { mesh.setMatrixAt(i, matrix.makeTranslation(...p)); mesh.setColorAt(i, color.set(0xffffff)); });
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const leds = lights(block(0.6, 0.3, 1, 0.12, 0.05), new THREE.MeshBasicMaterial({ toneMapped: false }), LED_Z.map(z => [-4.05, FACE - 0.08, z]));
  const flare = Object.assign(document.createElement("canvas"), { width: 64, height: 64 });
  const f = flare.getContext("2d");
  const shine = f.createRadialGradient(32, 32, 0, 32, 32, 32);
  shine.addColorStop(0, "rgba(255,255,255,.9)"); shine.addColorStop(0.35, "rgba(255,255,255,.28)"); shine.addColorStop(1, "rgba(255,255,255,0)");
  f.fillStyle = shine;
  f.fillRect(0, 0, 64, 64);
  const halos = lights(new THREE.PlaneGeometry(4.4, 4.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(flare),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), LED_Z.map(z => [-4.05, FACE + 0.4, z]));
  halos.renderOrder = 600;
  const probes = lights(rod(0.44, 0.12, "y", 20), new THREE.MeshStandardMaterial({ roughness: 0.4 }),
    Object.values(PROBE_Z).map(z => [6.1, DECK + 0.12, z]));

  function setLeds(list) {
    LED_Z.forEach((_, i) => {
      const rgb = list?.[i] ?? [0, 0, 0], on = rgb.some(v => v > 0);
      leds.setColorAt(i, on ? color.setRGB(...rgb.map(v => v / 255), THREE.SRGBColorSpace) : color.set(LED_OFF));
      halos.setColorAt(i, on ? color : color.set(0x000000));
    });
    leds.instanceColor.needsUpdate = halos.instanceColor.needsUpdate = true;
  }
  let mount = "bottom";
  return {
    group, setLeds, screenDrawn,
    setPose: pose => setPose(group, pose),
    setMount(next) {
      if (next === mount) return;
      mount = next;
      for (const [part, geometry] of Object.entries(bodyOf(mount))) body[part].geometry = geometry;
    },
    /** Droga każdego koła od ostatniego razu (cm, + do przodu); przy przeszkodzie koła buksują, choć robot stoi. */
    roll(left, right) {
      wheels[0].rotation.z -= left / WHEEL_R;
      wheels[1].rotation.z -= right / WHEEL_R;
    },
    /** seen – kolor (css) dla każdej sondy albo null. */
    setProbes(seen) {
      Object.keys(PROBE_Z).forEach((p, i) => probes.setColorAt(i, color.set(seen?.[p] ?? PROBE_OFF)));
      probes.instanceColor.needsUpdate = true;
    },
    setBump(on) {
      paintwork.color.setHex(on ? SHELL.bump : SHELL.me);
      paintwork.emissive.setHex(on ? 0x5a0d0a : 0x000000);
    },
  };
}

/** Roboty innych uczniów – wszystkie naraz (InstancedMesh), najwyżej capacity. */
export function createOthers(capacity = 40) {
  const { materials, shell, wheel } = common();
  const group = new THREE.Group();
  const add = (geometry, material, count) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  };
  const paintwork = shell(SHELL.other);
  const body = {};
  for (const [part, geometry] of Object.entries(bodyOf("bottom"))) body[part] = add(geometry, part === "shell" ? paintwork : materials[part], capacity);
  const glass = add(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2).translate(-1, FACE + 0.03, 0), materials.lens, capacity);
  const ground = groundShadow();
  const spots = add(ground.geometry, ground.material, capacity);
  spots.renderOrder = 400;
  body.paint.castShadow = spots.castShadow = spots.receiveShadow = false;
  const wheels = [add(wheel.rubber, materials.rubber, 2 * capacity), add(wheel.hub, materials.hub, 2 * capacity)];
  const robot = new THREE.Object3D(), axle = new THREE.Object3D(), matrix = new THREE.Matrix4();
  const last = new Map();                   // robot → poprzednia pozycja i obrót kół
  let mount = "bottom";
  return {
    group,
    setMount(next) {
      if (next === mount) return;
      mount = next;
      for (const [part, geometry] of Object.entries(bodyOf(mount))) body[part].geometry = geometry;
    },
    show(list) {
      const n = Math.min(list.length, capacity);
      for (let i = 0; i < n; i++) {
        const r = list[i], a = r.heading * Math.PI / 180;
        const was = last.get(r.id) ?? { x: r.x, y: r.y, a, turn: [0, 0] };
        const ahead = (r.x - was.x) * Math.cos(a) + (r.y - was.y) * Math.sin(a);
        const swing = Math.atan2(Math.sin(a - was.a), Math.cos(a - was.a)) * TRACK / 2;     // obrót w lewo: prawe koło jedzie do przodu
        if (Math.abs(ahead) < 20) was.turn = [was.turn[0] - (ahead - swing) / WHEEL_R, was.turn[1] - (ahead + swing) / WHEEL_R];
        last.set(r.id, { x: r.x, y: r.y, a, turn: was.turn });
        setPose(robot, r);
        robot.updateMatrix();
        for (const mesh of [...Object.values(body), glass, spots]) mesh.setMatrixAt(i, robot.matrix);
        for (const side of [0, 1]) {
          axle.position.set(0, WHEEL_R, (side ? 1 : -1) * TRACK / 2);
          axle.rotation.set(0, 0, was.turn[side]);
          axle.updateMatrix();
          matrix.multiplyMatrices(robot.matrix, axle.matrix);
          for (const mesh of wheels) mesh.setMatrixAt(2 * i + side, matrix);
        }
      }
      if (last.size > n) for (const id of [...last.keys()]) if (!list.some(r => r.id === id)) last.delete(id);
      for (const mesh of [...Object.values(body), glass, spots]) { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; }
      for (const mesh of wheels) { mesh.count = 2 * n; mesh.instanceMatrix.needsUpdate = true; }
    },
  };
}
