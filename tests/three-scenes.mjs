// Three hand-written 3D scenes. They exist only for the tests; the product has no ready-made scenes.
/** A camera that circles three solid shapes on a floor: another side in every quarter of the loop. */
export const CAMERA = `function build(THREE, w, h) {
  const P = Math.PI * 2 / 3;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#20304a');
  const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#cfe4ff', '#554433', 1.6));
  const sun = new THREE.DirectionalLight('#ffffff', 2.5); sun.position.set(4, 7, 3); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); scene.add(sun);
  const add = (g, c, x, z) => { const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 })); m.position.set(x, 0.75, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  add(new THREE.BoxGeometry(1.5, 1.5, 1.5), '#ff2a2a', 2, 0);
  add(new THREE.SphereGeometry(0.75, 48, 32), '#2aff4a', -2, 0);
  add(new THREE.TorusGeometry(0.6, 0.22, 24, 64), '#3a6aff', 0, 2);
  const c = new OffscreenCanvas(256, 256), x = c.getContext('2d');
  for (let i = 0; i < 64; i++) { x.fillStyle = (i + (i >> 3)) % 2 ? '#8892a0' : '#5c6675'; x.fillRect((i % 8) * 32, (i >> 3) * 32, 32, 32); }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(5, 64), new THREE.MeshStandardMaterial({ map })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  return { scene, camera, update(t) { camera.position.set(Math.cos(t * P) * 7, 3, Math.sin(t * P) * 7); camera.lookAt(0, 0.6, 0); } };
}`;

/** A lamp that circles a post on a pale floor: the shadow must turn with it. */
export const LIGHT = `function build(THREE, w, h) {
  const P = Math.PI * 2 / 3;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#101014');
  const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100); camera.position.set(0, 8, 6); camera.lookAt(0, 0, 0);
  scene.add(new THREE.AmbientLight('#8899ff', 0.4));
  const lamp = new THREE.SpotLight('#ffe0b0', 160, 0, 0.8, 0.5); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.radius = 4; scene.add(lamp, lamp.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: '#e8e4dc' })); floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 2, 32), new THREE.MeshStandardMaterial({ color: '#c04020', metalness: 0.2, roughness: 0.4 })); post.position.y = 1; post.castShadow = post.receiveShadow = true; scene.add(post);
  return { scene, camera, update(t) { lamp.position.set(Math.cos(t * P) * 4, 5, Math.sin(t * P) * 4); } };
}`;

/** No background: only a turning shape, everything around it stays see-through. */
export const CLEAR = `function build(THREE, w, h) {
  const P = Math.PI * 2 / 3;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100); camera.position.z = 6;
  scene.add(new THREE.AmbientLight('#ffffff', 1)); const key = new THREE.DirectionalLight('#ffffff', 3); key.position.set(2, 3, 4); scene.add(key);
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: '#ff9a1a' })); scene.add(box);
  return { scene, camera, update(t) { box.rotation.set(0.5, t * P, 0); } };
}`;

/** A heavy but normal scene, like the ones the AI writes: a road through many trees, a thing that drives, soft shadows, a camera that travels with it. */
export const FOREST = `// cycle: 3
function build(THREE, w, h) {
  const P = Math.PI * 2 / 3, SPAN = 24;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#9fc7b0'); scene.fog = new THREE.Fog('#9fc7b0', 14, 46);
  const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 120);
  scene.add(new THREE.HemisphereLight('#dff3ff', '#38502c', 1.1));
  const sun = new THREE.DirectionalLight('#fff1d0', 3); sun.position.set(9, 16, 6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 6; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 50 }); scene.add(sun);
  const paint = (size, f) => { const c = new OffscreenCanvas(size, size), x = c.getContext('2d'); f(x, size); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const soil = paint(1024, (x, s) => { x.fillStyle = '#4c6b35'; x.fillRect(0, 0, s, s); for (let i = 0; i < 9000; i++) { x.fillStyle = ['#3d5a2a', '#5f7f40', '#6a5a3a'][i % 3]; x.fillRect(Math.random() * s, Math.random() * s, 4, 4); } });
  soil.colorSpace = THREE.SRGBColorSpace; soil.repeat.set(12, 12);
  const sky = paint(512, (x, s) => { const g = x.createLinearGradient(0, 0, 0, s); g.addColorStop(0, '#eaf7ff'); g.addColorStop(0.5, '#a9c9b6'); g.addColorStop(1, '#2c3a22'); x.fillStyle = g; x.fillRect(0, 0, s, s); });
  sky.mapping = THREE.EquirectangularReflectionMapping; sky.colorSpace = THREE.SRGBColorSpace; scene.environment = sky; scene.environmentIntensity = 0.5;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140, 60, 60), new THREE.MeshStandardMaterial({ map: soil, bumpMap: soil, roughness: 0.95 })); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(5, 140), new THREE.MeshStandardMaterial({ color: '#6b5138', roughness: 1 })); road.rotation.x = -Math.PI / 2; road.position.y = 0.01; road.receiveShadow = true; scene.add(road);
  const many = (geometry, material, count, place) => { const m = new THREE.InstancedMesh(geometry, material, count), o = new THREE.Object3D(); for (let i = 0; i < count; i++) { place(o, i); o.updateMatrix(); m.setMatrixAt(i, o.matrix); } m.castShadow = m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; };
  const at = Array.from({ length: 160 }, (_, i) => ({ x: (i % 2 ? 1 : -1) * (4 + Math.random() * 15), z: Math.floor(i / 2) % 20 * 6 - 60 + Math.random() * 3, s: 0.8 + Math.random() * 0.7 }));
  many(new THREE.CylinderGeometry(0.16, 0.3, 4, 16, 4), new THREE.MeshStandardMaterial({ color: '#5a3d26', roughness: 0.9 }), 160, (o, i) => { o.position.set(at[i].x, 2 * at[i].s, at[i].z); o.scale.setScalar(at[i].s); });
  many(new THREE.IcosahedronGeometry(1.5, 4), new THREE.MeshStandardMaterial({ color: '#2f6a2c', roughness: 0.8, flatShading: true }), 160, (o, i) => { o.position.set(at[i].x, 4.6 * at[i].s, at[i].z); o.scale.set(at[i].s, at[i].s * 0.8, at[i].s); });
  many(new THREE.ConeGeometry(0.35, 0.9, 8, 2), new THREE.MeshStandardMaterial({ color: '#4f9040', roughness: 0.8 }), 900, (o, i) => { o.position.set((i % 2 ? 1 : -1) * (2.9 + Math.random() * 12), 0.4, Math.random() * 120 - 60); o.scale.setScalar(0.5 + Math.random()); });
  const car = new THREE.Group(), body = new THREE.MeshPhysicalMaterial({ color: '#c01818', roughness: 0.25, metalness: 0.3, clearcoat: 1 }), dark = new THREE.MeshStandardMaterial({ color: '#15181c', roughness: 0.1, metalness: 0.6 });
  const part = (g, m, x, y, z) => { const p = new THREE.Mesh(g, m); p.position.set(x, y, z); p.castShadow = p.receiveShadow = true; car.add(p); return p; };
  part(new THREE.BoxGeometry(1.7, 0.55, 3.6, 8, 4, 12), body, 0, 0.65, 0); part(new THREE.BoxGeometry(1.45, 0.5, 1.8, 8, 4, 8), dark, 0, 1.15, 0.1);
  const wheels = [[-0.85, -1.15], [0.85, -1.15], [-0.85, 1.15], [0.85, 1.15]].map(([x, z]) => { const m = part(new THREE.TorusGeometry(0.28, 0.13, 20, 48), dark, x, 0.41, z); m.rotation.y = Math.PI / 2; return m; });
  scene.add(car);
  return { scene, camera, update(t) {
    const go = t / 3 * SPAN; car.position.set(Math.sin(t * P) * 0.4, Math.sin(t * P * 4) * 0.02, 12 - go); for (const m of wheels) m.rotation.z = t * P * 6;
    const turn = t * P; camera.position.set(car.position.x + Math.sin(turn) * 7, 2.6, car.position.z + Math.cos(turn) * 7.5); camera.lookAt(car.position.x, 0.8, car.position.z);
    sun.position.set(9, 16, 6 + car.position.z); sun.target.position.set(0, 0, car.position.z); sun.target.updateMatrixWorld();
  } };
}`;

// Scenes with mistakes that an AI really makes. Each must still give a picture, the same one every time.
const withMistake = (body, update = "box.rotation.y = t;", before = "") => `${before}
function build(THREE, w, h, LIB) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#204060');
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100); camera.position.set(0, 1, 6);
  scene.add(new THREE.HemisphereLight('#ffffff', '#445566', 3));
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: '#ff9a1a' })); scene.add(box);
  ${body}
  return { scene, camera, update(t) { ${update} } };
}`;
export const MISTAKES = {
  'one broken line': withMistake("const decoration = makeThing(3);\n  decoration.position.y = 2; scene.add(decoration);"),
  'broken only late': withMistake("", "box.rotation.y = t; if (t > 0.9) box.nothing.x = 1;"),
  'a helper that fails': withMistake("const parts = [1, 2, 3].map((i) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.3), new THREE.MeshStandardMaterial()); m.position.x = i - 2; m.position.y = 1.5; m.geometry.scaleAll(2); return m; });\n  scene.add(...parts);"),
  'a shader that fails': withMistake("const glow = new THREE.Mesh(new THREE.SphereGeometry(0.5), new THREE.ShaderMaterial({ fragmentShader: 'void main() { nonsense; }' })); scene.add(glow);"),
  'a material by name': withMistake("scene.add(new THREE.Mesh(new THREE.BoxGeometry(), 'wood'));"),
  'the network': withMistake("fetch('/api/x').then((r) => r.json());"),
  'many lights': withMistake("for (let i = 0; i < 14; i++) { const l = new THREE.PointLight('#ffffff', 2); l.castShadow = true; l.position.set(i - 7, 2, 3); scene.add(l); }"),
  'played in steps': withMistake("let last = 0, fall = 0;", "const dt = t - last; last = t; fall += dt * 0.3; box.rotation.y += 0.03; box.position.y = -fall; box.position.x += (Math.random() - 0.5) * 0.02;"),
  'steps and a mistake': withMistake("const clock = new THREE.Clock();", "box.rotation.y += clock.getDelta(); box.nothing.x = 1;"),
  'things made while it moves': withMistake("const drops = [];", "if (drops.length < 40) { const d = new THREE.Mesh(new THREE.SphereGeometry(0.1), new THREE.MeshBasicMaterial()); d.position.set(Math.random() * 4 - 2, 2, 1); drops.push(d); scene.add(d); } for (const d of drops) d.position.y -= 0.02;"),
};
/** Adds to earlier values and creates objects while it moves: only playing it in equal steps gives one picture per moment. */
export const STEPS = MISTAKES['things made while it moves'].replace("for (const d of drops) d.position.y -= 0.02;", "box.rotation.y += 0.012; for (const d of drops) d.position.y -= 0.006;");
