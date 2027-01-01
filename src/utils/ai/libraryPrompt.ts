/** What the 3D writers are told about the library: made from the generated list, so names and sizes are always true. */
import { LIBRARY_FILES, type LibraryItem } from "./libraryList";

/** What a model shows, in a few words. A new model needs a line here (tests/library.test.mjs). */
export const ABOUT: Record<string, string> = {
  car_1: "family car", car_2: "low sedan", tree_1: "round leafy tree", tree_2: "conifer", tree_3: "old tree with a wide crown",
  bush: "bush", fern: "fern", grass_tuft: "blades of grass", rock_1: "boulder", person: "man in shirt and trousers", horse: "horse", fish: "fish",
};
const of = (kind: LibraryItem["kind"]) => Object.entries(LIBRARY_FILES).filter(([, f]) => f.kind === kind);
const size = (f: LibraryItem) => { const [, h, l] = f.size as number[]; return l > h ? `${l} m long` : `${h} m high`; };
const moves = (f: LibraryItem) => (f.moves ? `; ${Object.entries(f.moves).map(([m, v]) => (v ? `${m} ${v} m/s` : m)).join(", ")}` : "");

export const LIBRARY_3D = `LIB, the 4th parameter, is a built-in set of realistic light, surfaces and models. Use it for light, for natural and common surfaces, and for the difficult or common things in its list: it looks better and is less code. Build everything else yourself, and never show one of its models in place of a different thing. The scene, the movement and the camera are always your own work. 1 unit = 1 metre.
- LIB.environment(scene, name) in build: ${of("environment").map(([n]) => n).join(", ")}. ALWAYS start with it. It makes the background, the reflections, a thin haze far away and one sun with soft shadows, so add no other sun, sky light or scene.environment. The sun of "sunset" stands low, behind the scene on the left. "studio" has a plain background, for a thing shown on its own. Options as 3rd argument: { light: 1.2 } brighter, { background: false }, { fog: 60 } haze that hides everything beyond 60 m: ONLY when the request asks for fog, mist or smoke.
- LIB.material(name, { color, size }): ${of("material").map(([n]) => n).join(", ")}. Fits any geometry without uv. Both options may be left out: color is the average colour, size the metres until the picture repeats. Take the ground that such a place really has: in nature soil, leaves, grass, sand or rock, often two of them side by side; asphalt, concrete and brick only where people have built. Ground that moves in a loop must move by a multiple of 8 * size.
- LIB.model(name, { color, height }): a THREE.Group that stands on y = 0, its front towards +z. ${of("model").map(([n, f]) => `${n} (${ABOUT[n] ?? n}, ${size(f)}${moves(f)})`).join(", ")}. In update: model.animate("walk", t) moves the body on the spot; you move the group forward, at the speed given here. With wheels: model.roll(metres driven, steering angle).
- LIB.copies(name, [{ x, z, size, turn }, ...]): the same model many times, fast even with hundreds; size 1 is normal. Use it for plants and stones all around, also near the camera.
Example: LIB.environment(scene, "day"); const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), LIB.material("grass")); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;`;
