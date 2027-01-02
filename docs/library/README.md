# The hidden library of 3D drawings

48 small CC0 files (8.4 MB in `public/library`, at most 25) and calculated water that help the AI with light, surfaces and difficult things. Users never see it.
Licenses: [LICENSES.md](LICENSES.md).

## With and without

Left with the library, right the same scene without it: same layout, camera and movement. **Written by hand, not by an AI.**
The right side shows what simple shapes look like; a strong AI can do better than that without the library.

Since 2027-01-02 the haze of an outdoor place is thin by default and has the colour of the sky behind it.

![A car in a jungle](jungle.jpg)
![An animal walking](animal.jpg)
![A product on a table](product.jpg)

The next one shows on the right a fault that a real AI made: a tree top from lumps in the colour of fallen leaves. Left: a library tree with a nest and a snake
on its places, and behind it a tree of our own with `foliage`.

![Trees](tree.jpg)

## Light and air

Since 2027-01-02 our own code finishes each 3D picture that uses the library. Left before, right after, as in an exported video. **All scenes written by hand, not by an AI.** The last one shows solid bodies with a leaf surface, as an AI
likes to build them, and what becomes of them (both sides with the new light).

![An evening street with lamps](realism/street.jpg)
![A car in a jungle](realism/jungle.jpg)
![An animal walking](realism/animal.jpg)
![A product on a table](realism/product.jpg)
![Trees](realism/tree.jpg)
![Solid bodies get real leaves](realism/lumps.jpg)

## Places on models

`tree.hang(thing, 0)` and `tree.sit(thing, 1)` put an object of the AI under or on top of a branch. `build.mjs` measures the places on the finished trees: real
branches that are seen from the front, otherwise the lower edge of the crown. They stand in `libraryList.ts` (`spots`). Other models carry things on their top.

## Speed on the home laptop (Intel HD 520, Simple view, 1366x600)

Pictures per second while playing, goal 24, the preview shows at most 30. First round and repeat, with light and air:

| Scene | First round | Repeat | Load, once |
| --- | --- | --- | --- |
| Jungle | 27 to 29 | 30 | about 2 s |
| Animal | 28 to 30 | 29 to 30 | about 1.5 s |
| Product | 30 | 30 | about 1.5 s |
| Tree | 30 | 30 | about 1.5 s |
| Evening street, 6 s | 30 | 30 | about 2.5 s |

While a scene plays, the preview makes its frames smaller (540 to 818 px wide); a paused frame and the export are full size. An export takes about twice as long as without light and air
(1280x720: street, 6 s of film, 95 s; jungle, 3 s, 28 to 43 s).

## Commands

```sh
# pictures above (dev server running, real graphics card)
ONLY=proof OUT_DIR=docs/library node tests/ai-three.browser.mjs
# light and air
ONLY=film node tests/ai-three.browser.mjs
# speed
ONLY=library MIN_FPS=24 node tests/ai-preview-speed.browser.mjs
# every model, water and the places on branches
ONLY=models node tests/ai-three.browser.mjs
# add or change a file: list of items in the script; originals are not in the repository
node scripts/library/build.mjs <folder with the originals> <node_modules with meshoptimizer> [names]
```

A new item needs: an entry in `scripts/library/build.mjs`, its CC0 source in `LICENSES.md`, and for a model a few words in `ABOUT`
(`src/utils/ai/libraryPrompt.ts`; empty if the name says it all). `branches` as a name measures the places again. A name that can be misread gets a clear one in `SHOWN`
and `OTHER_NAMES` (`libraryWorker.ts`): `leaves` is told to the AI as `fallen_leaves`, both work. Keep old files as long as saved projects may use their names: a name that is gone falls back to a similar or a simple shape.

## Limits

- Trees and plants have a slightly painted look, the cars are simple models. There is one person, one four-legged animal and one fish.
- Trees change to a lighter version far away; in a fast camera movement this can be seen.
- Without a graphics card (software drawing) such scenes can take too long to load.
