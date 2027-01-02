// Three hand-written scenes, each with the library and the same scene without it. Only for tests and docs/library.
// No AI made them. Same camera, same layout, same movement in both versions.
const START = `const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(42,w/h,.1,400);
const add=(g,m,x,y,z,to)=>{const k=new THREE.Mesh(g,m);k.position.set(x,y,z);k.castShadow=k.receiveShadow=true;(to||scene).add(k);return k};
let s=7;const rnd=(a,b)=>{s=(s*16807)%2147483647;return a+(b-a)*s/2147483647};`;
const PLAIN_LIGHT = (sky) => `scene.background=new THREE.Color('${sky}');scene.fog=new THREE.Fog('${sky}',20,120);scene.add(new THREE.HemisphereLight('#dbe8ff','#5a5040',1.4));
const sun=new THREE.DirectionalLight('#fff1d8',2.6);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-25,right:25,top:25,bottom:-25,far:120});sun.shadow.normalBias=.05;scene.add(sun,sun.target);`;

// 1. A car in a jungle: the car drives 24 m in 3 s and the jungle repeats every 24 m, so the film is a loop.
const JUNGLE = (body) => `function build(THREE,w,h,LIB){${START}
const L=24,spots=(n,from,to,a,b)=>{const one=[];for(let i=0;i<n;i++)one.push({x:(i%2?1:-1)*rnd(from,to),z:rnd(0,L),size:rnd(a,b),turn:rnd(0,6)});const all=[];for(let k=-1;k<5;k++)for(const p of one)all.push({...p,z:p.z-k*L});return all};
const big=spots(9,7.2,24,1,1.6),wide=spots(8,6.4,20,.8,1.25),bushes=spots(12,4,13,.8,1.5),ferns=spots(24,2.9,8,.9,1.9),tufts=spots(50,2.2,7,.7,1.4);
${body}
return{scene,camera,update(t){const z=-t/3*L;car.position.set(Math.sin(t/3*Math.PI*2)*.25,0,z);car.rotation.y=Math.PI+Math.cos(t/3*Math.PI*2)*.06;roll(-z);follow(z);camera.position.set(3.1,1.75,z+7.6);camera.lookAt(-.3,1.35,z-3)}}}`;
export const JUNGLE_LIB = JUNGLE(`LIB.environment(scene,'day');
const floor=add(new THREE.PlaneGeometry(200,400),LIB.material('leaves',{color:'#4a4a24',size:1.5}),0,0,-60);floor.rotation.x=-Math.PI/2;const way=add(new THREE.PlaneGeometry(4.6,400),LIB.material('soil',{size:1.5}),0,.02,-60);way.rotation.x=-Math.PI/2;
scene.add(LIB.copies('tree_3',big),LIB.copies('tree_1',wide),LIB.copies('bush',bushes),LIB.copies('fern',ferns),LIB.copies('grass_tuft',tufts));
const car=LIB.model('car_1',{color:'#b81414'});scene.add(car);const roll=(m)=>car.roll(m),follow=()=>{};`);
export const JUNGLE_PLAIN = JUNGLE(`${PLAIN_LIGHT('#a9bf9a')}
const M=(c)=>new THREE.MeshStandardMaterial({color:c,roughness:.9}),floor=add(new THREE.PlaneGeometry(200,400),M('#3d4a22'),0,0,-60);floor.rotation.x=-Math.PI/2;const way=add(new THREE.PlaneGeometry(4.6,400),M('#6b5238'),0,.02,-60);way.rotation.x=-Math.PI/2;
const many=(g,c,list,y)=>{const k=new THREE.InstancedMesh(g,M(c),list.length),o=new THREE.Object3D();list.forEach((p,i)=>{o.position.set(p.x,y*p.size,p.z);o.scale.setScalar(p.size);o.rotation.y=p.turn;o.updateMatrix();k.setMatrixAt(i,o.matrix)});k.castShadow=k.receiveShadow=true;scene.add(k)};
many(new THREE.CylinderGeometry(.3,.5,6,8),'#5b4632',big,3);many(new THREE.IcosahedronGeometry(3,1),'#3f6b2a',big,8);many(new THREE.CylinderGeometry(.25,.4,4,8),'#5b4632',wide,2);many(new THREE.ConeGeometry(2.2,5,9),'#4f7a2a',wide,5.5);many(new THREE.IcosahedronGeometry(.8,1),'#466b22',bushes,.5);many(new THREE.ConeGeometry(.4,.5,6),'#5c8a33',ferns,.25);many(new THREE.ConeGeometry(.08,.4,4),'#6f9a3d',tufts,.2);
const car=new THREE.Group();scene.add(car);add(new THREE.BoxGeometry(1.9,.7,4.5),M('#b81414'),0,.75,0,car);add(new THREE.BoxGeometry(1.6,.6,2.4),M('#1a2028'),0,1.35,-.2,car);const wheels=[[-.9,1.4],[.9,1.4],[-.9,-1.4],[.9,-1.4]].map(([x,z])=>{const k=add(new THREE.CylinderGeometry(.36,.36,.25,20),M('#17181a'),x,.36,z,car);k.rotation.order='YXZ';k.rotation.z=Math.PI/2;return k});
const roll=(m)=>wheels.forEach((k)=>{k.rotation.x=m/.36}),follow=(z)=>{sun.target.position.set(0,0,z);sun.position.set(25,34,z+17)};`);

// 2. An animal walking over a meadow, 6 seconds, once.
const WALK = (body) => `// once: 6
function build(THREE,w,h,LIB){${START}
const grass=Array.from({length:420},()=>({x:rnd(-14,16),z:rnd(-16,4.2),size:rnd(.5,1.1),turn:rnd(0,6)})).filter((p)=>Math.abs(p.z)>.5),trees=Array.from({length:26},()=>({x:rnd(-45,50),z:rnd(-60,-14),size:rnd(.8,1.3),turn:rnd(0,6)})),stones=[{x:-2.2,z:-2.6,size:.6,turn:1},{x:4.5,z:-4,size:1,turn:3}];
${body}
return{scene,camera,update(t){const x=-2.6+t*speed;animal.position.x=x;animal.rotation.y=Math.PI/2;move(t);camera.position.set(x+1.9-t*.25,1.5,6.2);camera.lookAt(x+.2,1.02,0)}}}`;
export const WALK_LIB = WALK(`LIB.environment(scene,'day');const floor=add(new THREE.PlaneGeometry(400,400),LIB.material('grass'),0,0,-60);floor.rotation.x=-Math.PI/2;
scene.add(LIB.copies('grass_tuft',grass),LIB.copies('tree_1',trees.slice(0,16)),LIB.copies('tree_2',trees.slice(16)),LIB.copies('rock_1',stones));const animal=LIB.model('horse');scene.add(animal);const speed=animal.speeds.walk,move=(t)=>animal.animate('walk',t);`);
export const WALK_PLAIN = WALK(`${PLAIN_LIGHT('#b9d4ea')}sun.position.set(25,34,17);const M=(c)=>new THREE.MeshStandardMaterial({color:c,roughness:.9}),floor=add(new THREE.PlaneGeometry(400,400),M('#4f7a2e'),0,0,-60);floor.rotation.x=-Math.PI/2;
const many=(g,c,list,y)=>{const k=new THREE.InstancedMesh(g,M(c),list.length),o=new THREE.Object3D();list.forEach((p,i)=>{o.position.set(p.x,y*p.size,p.z);o.scale.setScalar(p.size);o.updateMatrix();k.setMatrixAt(i,o.matrix)});k.castShadow=k.receiveShadow=true;scene.add(k)};
many(new THREE.ConeGeometry(.05,.4,4),'#6f9a3d',grass,.2);many(new THREE.CylinderGeometry(.3,.45,4,8),'#5b4632',trees,2);many(new THREE.IcosahedronGeometry(2.4,1),'#3f6b2a',trees,5.4);many(new THREE.IcosahedronGeometry(.8,0),'#8d8579',stones,.5);
const coat=M('#6b3d22'),animal=new THREE.Group();scene.add(animal);const b=add(new THREE.CapsuleGeometry(.33,1.1,8,16),coat,0,1.15,0,animal);b.rotation.x=Math.PI/2;const n=add(new THREE.CapsuleGeometry(.16,.6,8,12),coat,0,1.55,.85,animal);n.rotation.x=.6;const d=add(new THREE.CapsuleGeometry(.13,.35,8,12),coat,0,1.85,1.15,animal);d.rotation.x=1.9;const tail=add(new THREE.CapsuleGeometry(.05,.5,6,8),M('#15110f'),0,1.05,-.95,animal);
const legs=[[-.2,.6,0],[.2,.6,Math.PI],[-.2,-.6,Math.PI],[.2,-.6,0]].map(([x,z,p])=>{const g=new THREE.Group();g.position.set(x,1,z);animal.add(g);add(new THREE.CylinderGeometry(.1,.06,1,10),coat,0,-.5,0,g);return[g,p]});const speed=.95,move=(t)=>legs.forEach(([g,p])=>{g.rotation.x=Math.sin(t*Math.PI*1.6+p)*.4});`);

// 3. A product on a table. The bottle is built by the code in both versions: the library only gives surfaces and light.
const PRODUCT = (body) => `function build(THREE,w,h,LIB){${START}camera.fov=28;
${body}
const g=new THREE.Group();scene.add(g);const P=(l)=>new THREE.LatheGeometry(l.map(([x,y])=>new THREE.Vector2(x,y)),96);
add(P([[0,0],[.3,0],[.345,.012],[.36,.05],[.36,.82],[.345,.9],[.28,.975],[.15,1.02],[.13,1.05],[.13,1.14],[0,1.14]]),glass,0,0,0,g);add(P([[.3625,.2],[.3625,.645]]),label,0,0,0,g);add(P([[0,0],[.155,0],[.165,.01],[.165,.3],[.155,.315],[0,.315]]),cap,0,1.1,0,g);
const c=new OffscreenCanvas(1024,256),x=c.getContext('2d');x.fillStyle='#f3ead8';x.fillRect(0,0,1024,256);x.fillStyle='#2b2018';x.font='600 74px Georgia, serif';x.textAlign='center';for(const q of[256,768]){x.fillText('AURELIA',q,126);x.font='30px Georgia, serif';x.fillText('EAU DE PARFUM',q,182);x.font='600 74px Georgia, serif'}label.map=new THREE.CanvasTexture(c);label.map.colorSpace=THREE.SRGBColorSpace;label.map.anisotropy=8;
return{scene,camera,update(t){const a=t/3*Math.PI*2;g.rotation.y=-Math.PI/2+Math.sin(a)*.35;camera.position.set(Math.sin(a)*.35,1.25+Math.cos(a)*.06,4.1);camera.lookAt(.12,.62,0)}}}`;
export const PRODUCT_LIB = PRODUCT(`LIB.environment(scene,'studio');scene.background=new THREE.Color('#a79c8e');scene.fog=new THREE.Fog('#a79c8e',7,13);
const table=add(new THREE.BoxGeometry(14,.12,9),LIB.material('wood',{size:2.4}),0,-.06,0);table.rotation.y=Math.PI/2;const cloth=add(new THREE.CylinderGeometry(.62,.62,.035,64),LIB.material('rock',{color:'#8f8a82',size:1}),0,.0175,0);
const glass=new THREE.MeshPhysicalMaterial({color:'#a8551a',roughness:.06,clearcoat:1,clearcoatRoughness:.03,metalness:.15}),label=new THREE.MeshStandardMaterial({roughness:.7}),cap=LIB.material('metal',{color:'#c9a45c',size:.5});const stones=LIB.copies('rock_1',[{x:.95,z:-.35,size:.2,turn:1},{x:1.3,z:-.05,size:.11,turn:3}]);scene.add(stones);`).replace("const g=new THREE.Group();scene.add(g)", "const g=new THREE.Group();g.position.y=.035;scene.add(g)");
export const PRODUCT_PLAIN = PRODUCT(`scene.background=new THREE.Color('#a79c8e');scene.add(new THREE.HemisphereLight('#ffffff','#6b6357',1.6));const sun=new THREE.DirectionalLight('#ffffff',2);sun.position.set(-3,3,4);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);Object.assign(sun.shadow.camera,{left:-3,right:3,top:3,bottom:-3});sun.shadow.normalBias=.02;scene.add(sun);
const M=(c,r,m)=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:m||0}),table=add(new THREE.BoxGeometry(14,.12,9),M('#8a5a34',.7),0,-.06,0);add(new THREE.CylinderGeometry(.62,.62,.035,64),M('#8f8a82',.8),0,.0175,0);const glass=M('#a8551a',.2),label=M('#ffffff',.7),cap=M('#c9a45c',.35,.8);add(new THREE.IcosahedronGeometry(.17,0),M('#8d8579',.9),.95,.1,-.35);add(new THREE.IcosahedronGeometry(.1,0),M('#8d8579',.9),1.3,.06,-.05);`).replace("const g=new THREE.Group();scene.add(g)", "const g=new THREE.Group();g.position.y=.035;scene.add(g)");
// A tree with a nest hanging from it and an animal on a branch. Without: the crown from lumps in the colour of old leaves, which an AI really built.
const treeScene = (withIt) => `// cycle: 3
function build(THREE, w, h, LIB) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(35, w / h, 0.1, 800), mesh = (g, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; return o; };
  const nest = mesh(new THREE.LatheGeometry(Array.from({ length: 41 }, (_, i) => { const a = i / 40 * Math.PI; return new THREE.Vector2(0.34 * Math.sin(a) * (1 + 0.06 * Math.cos(i * 1.57)), -0.46 * Math.cos(a)); }), 40), new THREE.MeshStandardMaterial({ color: '#c98b2d', roughness: 0.8 }));
  nest.add(mesh(new THREE.SphereGeometry(0.07, 20, 12), new THREE.MeshStandardMaterial({ color: '#1c0f06' }), 0, -0.1, 0.3));
  ${withIt ? `LIB.environment(scene, 'day'); const ground = mesh(new THREE.PlaneGeometry(400, 400), LIB.material('grass')); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const tree = LIB.model('tree_1', { height: 9 }); scene.add(tree); tree.hang(nest, 0); const snake = LIB.model('snake', { height: 0.8 }); tree.sit(snake, 1);
  // A tree of our own: bent branches with loose leaves around their ends.
  const own = new THREE.Group(), bark = LIB.material('bark'), limb = (a, b, r) => own.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(...a), new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.3, (a[2] + b[2]) / 2), new THREE.Vector3(...b)]), 24, r, 16), bark));
  limb([0, 0, 0], [0.2, 3.6, 0], 0.3); limb([0.1, 2.6, 0], [2.4, 4.1, 0.3], 0.13); limb([0.1, 2.8, 0], [-2.2, 4.4, 0], 0.13);
  own.add(LIB.copies('foliage', Array.from({ length: 40 }, (_, i) => { const a = i * 2.4, r = Math.sqrt(i / 40) * 2.5; return { x: Math.cos(a) * r, y: 5 + 0.9 * Math.sin(i * 1.7) - r * 0.2, z: Math.sin(a) * r, size: 1.7 }; }))); own.position.set(6.4, 0, -3); scene.add(own);`
  : `scene.background = new THREE.Color('#a9c4dc'); scene.add(new THREE.HemisphereLight('#dfeaf5', '#6b6357', 1.6)); const sun = new THREE.DirectionalLight('#fff3df', 2.6); sun.position.set(8, 12, 7); sun.castShadow = true; Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 }); scene.add(sun);
  const ground = mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: '#4d7a35', roughness: 1 })); ground.rotation.x = -Math.PI / 2; scene.add(ground); const snake = null;
  for (const [x, z, s] of [[0, 0, 1], [6.4, -3, 0.8]]) { const g = new THREE.Group(); g.scale.setScalar(s); g.position.set(x, 0, z); g.add(mesh(new THREE.CylinderGeometry(0.28, 0.5, 4.4, 24), new THREE.MeshStandardMaterial({ color: '#5b4632', roughness: 0.95 }), 0, 2.2)); for (let i = 0; i < 11; i++) g.add(mesh(new THREE.IcosahedronGeometry(1.35, 3), new THREE.MeshStandardMaterial({ color: '#8a6a45', roughness: 0.9 }), Math.cos(i * 2.4) * 1.5, 5.6 + Math.sin(i * 1.9) * 1.3, Math.sin(i * 2.4) * 1.5)); scene.add(g); if (!x) { nest.position.set(1.1, 3.7, 1.3); g.add(nest); } }`}
  camera.position.set(2.2, 2.6, 15); camera.lookAt(2.2, 4.1, 0);
  return { scene, camera, update(t) { nest.rotation.z = 0.05 * Math.sin(t * Math.PI * 2 / 3); if (snake) snake.animate('idle', t); } };
}`;
export const PROOF = { jungle: [JUNGLE_LIB, JUNGLE_PLAIN, 1], animal: [WALK_LIB, WALK_PLAIN, 3], product: [PRODUCT_LIB, PRODUCT_PLAIN, 0.4], tree: [treeScene(true), treeScene(false), 0.6] };
// An evening street with lamps: a woman walks along the pavement, cars stand at the kerb, windows and lamps shine. 6 seconds, once.
export const STREET = `// once: 6
function build(THREE,w,h,LIB){${START}camera.fov=36;
LIB.environment(scene,'night',{light:1.5});
const flat=(name,o,wide,x,y)=>{const m=add(new THREE.PlaneGeometry(wide,240),LIB.material(name,o),x,y,-60);m.rotation.x=-Math.PI/2;return m};flat('asphalt',{size:3},9,0,0);
for(const k of[-1,1]){const kerb=add(new THREE.BoxGeometry(4,.16,240),LIB.material('concrete',{size:2}),k*6.5,.06,-60);add(new THREE.PlaneGeometry(40,240),LIB.material('grass'),k*28.4,.02,-60).rotation.x=-Math.PI/2}
for(let i=0;i<9;i++)add(new THREE.BoxGeometry(.16,.02,2.4),new THREE.MeshStandardMaterial({color:'#c9c4b4',roughness:.9}),0,.01,2-i*6);
const wall=(x,z,turn,color)=>{const b=LIB.model('tower',color?{color}:{});b.position.set(x,0,z);b.rotation.y=turn;scene.add(b)};
wall(16,-14,-Math.PI/2);wall(-16,-26,Math.PI/2,'#8a7f74');for(const[x,z,t]of[[15,4,-1.57],[-15,-6,1.57],[15,-34,-1.57]]){const b=LIB.model('house');b.position.set(x,0,z);b.rotation.y=t;scene.add(b)}
const glow=new THREE.MeshStandardMaterial({color:'#ffcf8a',emissive:'#ffb45a',emissiveIntensity:5});
[[4.9,1],[-4.9,-7],[4.9,-15],[-4.9,-23],[4.9,-31]].forEach(([x,z],i)=>{const l=LIB.model('street_lamp');l.position.set(x,.14,z);l.rotation.y=x>0?-Math.PI/2:Math.PI/2;scene.add(l);const top=l.size.height*.9;add(new THREE.SphereGeometry(.13,20,14),glow,x,.14+top,z).castShadow=false;if(i<4){const p=new THREE.PointLight('#ffb469',90,22,1.8);p.position.set(x-Math.sign(x)*.35,.1+top,z);scene.add(p)}});
scene.add(LIB.copies('tree_1',[[10.5,-6],[-10.5,-14],[10.8,-24],[-11,1.5],[-10.5,-36]].map(([x,z],i)=>({x,z,size:.75+i%3*.08}))),LIB.copies('bush',Array.from({length:12},(_,i)=>({x:(i%2?1:-1)*rnd(9.4,11.5),z:rnd(-34,3),size:rnd(.6,1)}))));
const car=LIB.model('car_1',{color:'#8d1f1a'});car.position.set(3.2,0,-6.5);scene.add(car);const other=LIB.model('car_2',{color:'#2b4a6b'});other.position.set(-3.2,0,-15);other.rotation.y=Math.PI;scene.add(other);
const woman=LIB.model('woman');scene.add(woman);const speed=woman.speeds.walk;
return{scene,camera,update(t){const z=-1+t*speed;woman.position.set(6,.14,z);woman.animate('walk',t);camera.position.set(2.9-t*.1,1.65,z+5.4);camera.lookAt(5.1,1.25,z-1.5)}}}`;
/** Scenes for before and after pictures of the light: [code, moment]. */
export const REALISM = { jungle: [JUNGLE_LIB, 1], animal: [WALK_LIB, 3], product: [PRODUCT_LIB, 0.4], tree: [treeScene(true), 0.6], street: [STREET, 2.5] };
