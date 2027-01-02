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
const short = (v: number) => +v.toPrecision(2), size = (f: LibraryItem) => { const [w, h, l] = f.size as number[]; return w > h * 1.5 && w > l ? `${short(w)} m wide` : l > h ? `${short(l)} m long` : `${short(h)} m high`; };
const moves = (f: LibraryItem) => (f.moves ? `, ${Object.entries(f.moves).filter(([m]) => m !== "idle").map(([m, v]) => (v ? `${m} ${short(v)}` : m)).join(", ")}` : "");

/** What can be chosen for a picture. Light and surfaces are few, so every writer hears of all of them. */
export const MODEL_NAMES = of("model").map(([n]) => SHOWN[n] ?? n);
const own = (shown: string) => Object.keys(SHOWN).find((n) => SHOWN[n] === shown) ?? shown;
/** Models whose name or description stands in the words: added to what the planner chose, so that nothing named is missed. */
const named = (words: string) => MODEL_NAMES.filter((n) => [...n.split(/[_\d]+/), ...ABOUT[own(n)].split(/\W+/)].some((w) => w.length > 2 && !SMALL_WORDS.has(w) && new RegExp(`\\b${w}(s|es)?\\b`, "i").test(words)));
const SMALL_WORDS = new Set(["and", "old", "low", "one", "open", "round", "small", "thick", "loose", "ball", "orange", "green", "brown", "black", "floors", "mouth", "style", "without", "upright", "blades"]);
/**
 * The library for one request: sizes and movements only of the models that can matter (`chosen` by the planner, or
 * used in the code), the others by name. Without a choice all of them are described.
 */
export function library3d(chosen?: string[], words = ""): string {
  const picked = new Set(chosen?.map((n) => SHOWN[n] ?? n)), some = chosen && [...named(words), ...MODEL_NAMES.filter((n) => picked.has(n))];
  const all = of("model").map(([n, f]) => ({ name: SHOWN[n] ?? n, text: `${SHOWN[n] ?? n} (${ABOUT[n] ? `${ABOUT[n]}, ` : ""}${size(f)}${moves(f)})` })), here = some ? all.filter((m) => some.includes(m.name)) : all, rest = all.filter((m) => !here.includes(m));
  const list = `${here.map((m) => m.text).join("; ")}${here.length && rest.length ? ". " : ""}${rest.length ? `${here.length ? "Also there" : "There are"}, in natural size: ${rest.map((m) => m.name).join(", ")}` : ""}`;
  return `LIB, the 4th parameter, is a built-in set of realistic light, surfaces and models. Use it for light, surfaces and the things in its list: it looks better and is less code. Build everything else yourself, and never show one of its models in place of a different thing. Scene, movement and camera are your own work. 1 unit = 1 metre.
- LIB.environment(scene, name): ${of("environment").map(([n]) => n).join(", ")}. ALWAYS start with it: background, reflections, thin haze far away and one sun with soft shadows. Add no other sun, sky light or scene.environment. The sun of "sunset" stands low, behind the scene on the left. "studio" is a plain background for a thing shown on its own. 3rd argument: { light: 1.2 } brighter, { background: false }, { fog: 60 } hides everything beyond 60 m: ONLY when the request asks for fog, mist or smoke.
- LIB.material(name, { color, size }): ${of("material").map(([n]) => `${SHOWN[n] ?? n}${FOR[n] ? ` (${FOR[n]})` : ""}`).join(", ")}, water (one large flat plane; its waves move by themselves). Fits any geometry. Options may be left out; color: the average colour, size: metres until the picture repeats. Ground: in nature soil, fallen leaves, grass, sand or rock, often two side by side; asphalt, concrete and brick only where people have built. Ground that moves in a loop must move by a multiple of 8 * size.
- LIB.model(name, { color, height }): a THREE.Group in its natural size (leave height out), standing on y = 0, front towards +z. Speeds are in m/s; people and animals also have "idle". ${list}. In update: model.animate("walk", t) moves the body on the spot; you move the group forward at that speed. Wheels: model.roll(metres driven, steering angle).
- Any model can carry your objects: tree.hang(thing, 0) under a branch, tree.sit(thing, 1) on top of one, table.sit(thing). 0 is seen best from the front (+z): film from there. tree.branches: [{ position, thickness, turn }] for long things that lie along them.
- LIB.copies(name, [{ x, y, z, size, turn }, ...]): the same model many times, fast even with hundreds. For plants and stones all around, also near the camera.
- Green leaves: take a library tree or bush. For branches and hedges you build yourself: LIB.copies("foliage", 20 to 60 overlapping places around the ends of the branches, size 1 to 2), never a solid, lumpy shape as a crown.
Example: LIB.environment(scene, "day"); const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), LIB.material("grass")); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;`;
}
/** Everything, for a request that nobody chose for. */
export const LIBRARY_3D = library3d();
