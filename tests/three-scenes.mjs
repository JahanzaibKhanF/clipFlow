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
