/** What the 3D writers are told about the library: made from the generated list, so names and sizes are always true. */
import { LIBRARY_FILES, type LibraryItem } from "./libraryList";

/** The name the writers get, where an item's own name could be misread. Both names work (OTHER_NAMES in libraryWorker.ts). */
export const SHOWN: Record<string, string> = { leaves: "fallen_leaves", person: "man" };
/** What a surface is for, where its name alone does not say it. */
const FOR: Record<string, string> = { leaves: "brown, lying on the ground ONLY, never on a plant", bark: "trunks and branches", metal: "bare steel" };
/** What a model shows, in a few words. A new model needs a line here (tests/library.test.mjs). */
export const ABOUT: Record<string, string> = {
  car_1: "family car", car_2: "low sedan", tree_1: "round leafy tree", tree_2: "conifer", tree_3: "old tree, thick open branches",
  bush: "", fern: "", grass_tuft: "blades of grass", rock_1: "boulder", person: "in shirt and trousers", horse: "", fish: "",
  cat: "", dog: "", cow: "", deer: "without antlers", fox: "", bird: "eagle", snake: "upright, mouth open", woman: "in shirt and trousers", house: "", tower: "brick, 6 floors", street_lamp: "old style",
  sailboat: "small, wooden", plane: "old biplane", bicycle: "", bus: "", table: "round, wooden", chair: "leather", flowers: "one plant, orange flowers", palm: "", foliage: "loose ball of green leaves",
};
const of = (kind: LibraryItem["kind"]) => Object.entries(LIBRARY_FILES).filter(([, f]) => f.kind === kind);
const short = (v: number) => +v.toPrecision(2), size = (f: LibraryItem) => { const [, h, l] = f.size as number[]; return l > h ? `${short(l)} m long` : `${short(h)} m high`; };
const moves = (f: LibraryItem) => (f.moves ? `, ${Object.entries(f.moves).filter(([m]) => m !== "idle").map(([m, v]) => (v ? `${m} ${short(v)}` : m)).join(", ")}` : "");

export const LIBRARY_3D = `LIB, the 4th parameter, is a built-in set of realistic light, surfaces and models. Use it for light, surfaces and the things in its list: it looks better and is less code. Build everything else yourself, and never show one of its models in place of a different thing. The scene, the movement and the camera are always your own work. 1 unit = 1 metre.
- LIB.environment(scene, name) in build: ${of("environment").map(([n]) => n).join(", ")}. ALWAYS start with it. It makes the background, the reflections, a thin haze far away and one sun with soft shadows, so add no other sun, sky light or scene.environment. The sun of "sunset" stands low, behind the scene on the left. "studio" has a plain background, for a thing shown on its own. Options as 3rd argument: { light: 1.2 } brighter, { background: false }, { fog: 60 } haze that hides everything beyond 60 m: ONLY when the request asks for fog, mist or smoke.
- LIB.material(name, { color, size }): ${of("material").map(([n]) => `${SHOWN[n] ?? n}${FOR[n] ? ` (${FOR[n]})` : ""}`).join(", ")}, water (one large flat plane; its waves move by themselves). Fits any geometry without uv. Both options may be left out; color: the average colour, size: metres until the picture repeats. Take the ground that such a place really has: in nature soil, fallen leaves, grass, sand or rock, often two of them side by side; asphalt, concrete and brick only where people have built. Ground that moves in a loop must move by a multiple of 8 * size.
- LIB.model(name, { color, height }): a THREE.Group that stands on y = 0, its front towards +z. Movements stand with their speed in m/s; people and animals also have "idle". ${of("model").map(([n, f]) => `${SHOWN[n] ?? n} (${ABOUT[n] ? `${ABOUT[n]}, ` : ""}${size(f)}${moves(f)})`).join("; ")}. In update: model.animate("walk", t) moves the body on the spot; you move the group forward at that speed. With wheels: model.roll(metres driven, steering angle).
- Any model can carry your objects: tree.hang(thing, 0) hangs one under a branch, tree.sit(thing, 1) sets it on top of one. The number picks the place; 0 is seen best from the front of the tree (+z): film from there. table.sit(thing) sets it on top. tree.branches: [{ position, thickness, turn }] for long things that lie along them.
- LIB.copies(name, [{ x, y, z, size, turn }, ...]): the same model many times, fast even with hundreds; size 1 is normal. Use it for plants and stones all around, also near the camera.
- Green leaves: take a library tree or bush. For branches and hedges you build yourself: LIB.copies("foliage", 20 to 60 overlapping places around the ends of the branches, size 1 to 2), never a solid, lumpy shape as a crown.
Example: LIB.environment(scene, "day"); const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), LIB.material("grass")); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;`;
